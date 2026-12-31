import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_ROTATION_TOKEN_THRESHOLD, MAX_BACKUP_SNAPSHOTS } from './config.mjs';

export const PIPELINE_STAGES = Object.freeze([
  'idle',
  'preparing',
  'dispatching',
  'waiting_reply',
  'reading_reply',
  'committing',
  'done',
  'error',
  'canceled',
]);

export const VALID_TRANSPORTS = Object.freeze([
  'manual',
  'desktop_uia',
  'web_ext',
  'desktop_folder',
]);

export const VALID_MODES = Object.freeze(['rp', 'ooc']);

const ACTIVE_PIPELINE_STAGES = new Set([
  'preparing',
  'dispatching',
  'waiting_reply',
  'reading_reply',
  'committing',
]);

const MAX_COMMITTED_NONCES = 500;
const MAX_CANCELED_TURNS = 500;

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  try {
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

export function generateTurnNonce() {
  return `tn_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
}

export function estimateTokens(text) {
  if (!text || typeof text !== 'string') return 0;
  let cjk = 0;
  let other = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjk += 1;
    } else {
      other += 1;
    }
  }
  return Math.ceil(cjk * 1.1 + other / 3.8);
}

/**
 * Mode C resilience state machine:
 * - Explicit pipeline stages with elapsed timer metadata
 * - Idempotent turn_nonce tracking + committedNonces + canceledTurnIds quarantine
 * - WAL persistence for inFlightTurn with stale crash-recovery on boot
 * - chatDirty flag for rollback/edit/switch requiring new-chat rotation
 * - Explicit rp|ooc mode gate
 * - Desync detection state
 * - Rolling .backups/ (last 10 snapshots)
 */
export class ModeCStateMachine extends EventEmitter {
  constructor(options) {
    super();
    this.dataDir = options.dataDir;
    this.stateFile = options.stateFile || path.join(this.dataDir, 'mode-c-state.json');
    this.walFile = options.walFile || path.join(this.dataDir, 'mode-c-wal.json');
    this.backupsDir = options.backupsDir || path.join(this.dataDir, '.backups');
    this.rotationTokenThreshold =
      Number.isFinite(options.rotationTokenThreshold) && options.rotationTokenThreshold > 0
        ? options.rotationTokenThreshold
        : DEFAULT_ROTATION_TOKEN_THRESHOLD;

    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.backupsDir, { recursive: true });

    this.state = this._createDefaultState();
    this.recoveredStaleTurn = null;
    this._loadFromDisk();
    this._recoverWalOnBoot();
  }

  _createDefaultState() {
    return {
      version: 1,
      mode: 'rp',
      transport: 'manual',
      dock: {
        mode: 'detached',
        targetHwnd: null,
        side: 'right',
        targetTitle: null,
        sidebarWidth: null,
      },
      pipeline: {
        stage: 'idle',
        turnNonce: null,
        trigger: null,
        mode: 'rp',
        transport: 'manual',
        startedAt: null,
        updatedAt: Date.now(),
        detail: '就绪',
        error: null,
      },
      inFlightTurn: null,
      committedNonces: [],
      canceledTurnIds: [],
      lastCompiledPrompt: null,
      lastTurnNonce: null,
      lastReceipt: null,
      chatDirty: false,
      chatDirtyReason: null,
      estimatedTokens: 0,
      rotationTokenThreshold: this.rotationTokenThreshold,
      rotationCount: 0,
      lastRotatedAt: null,
      desync: null,
      folder: {
        enabled: false,
        path: '',
        requireReadProof: false,
        lastExportedNonce: null,
        lastImportedNonce: null,
        lastVerifiedParts: null,
        lastError: null,
        cloudWarning: null,
      },
      skill: {
        lastExportedHash: null,
        lastExportedAt: null,
        selectedPresetIds: [],
        includeFolderProtocol: false,
        includeMvuContract: true,
        customNotes: '',
        skillName: 'tavern-rp-writer',
      },
      backupCount: 0,
    };
  }

  _loadFromDisk() {
    const saved = readJsonSafe(this.stateFile, null);
    if (!saved || typeof saved !== 'object') return;
    const def = this._createDefaultState();
    this.state = {
      ...def,
      ...saved,
      dock: { ...def.dock, ...(saved.dock || {}) },
      pipeline: { ...def.pipeline, ...(saved.pipeline || {}) },
      folder: { ...def.folder, ...(saved.folder || {}) },
      skill: { ...def.skill, ...(saved.skill || {}) },
      committedNonces: Array.isArray(saved.committedNonces)
        ? saved.committedNonces.slice(-MAX_COMMITTED_NONCES)
        : [],
      canceledTurnIds: Array.isArray(saved.canceledTurnIds)
        ? saved.canceledTurnIds.slice(-MAX_CANCELED_TURNS)
        : [],
      rotationTokenThreshold: this.rotationTokenThreshold,
    };
    this.state.backupCount = this.listBackups().length;
  }

  _persistState() {
    writeJsonAtomic(this.stateFile, this.state);
  }

  _persistWal() {
    const wal = {
      updatedAt: Date.now(),
      inFlightTurn: this.state.inFlightTurn,
      pipeline: this.state.pipeline,
    };
    writeJsonAtomic(this.walFile, wal);
  }

  _recoverWalOnBoot() {
    const wal = readJsonSafe(this.walFile, null);
    const candidate = wal?.inFlightTurn || this.state.inFlightTurn;
    if (!candidate || typeof candidate !== 'object' || !candidate.turnNonce) {
      if (ACTIVE_PIPELINE_STAGES.has(this.state.pipeline?.stage)) {
        this.state.pipeline = {
          ...this.state.pipeline,
          stage: 'error',
          updatedAt: Date.now(),
          detail: '检测到上次进程异常退出，流程已安全复位',
          error: 'Daemon restarted while pipeline was active',
        };
        this._persistState();
      }
      return;
    }

    const nonce = String(candidate.turnNonce);
    if (this.hasCommittedNonce(nonce) || this.isTurnCanceled(nonce)) {
      this.state.inFlightTurn = null;
      this.state.pipeline = {
        ...this.state.pipeline,
        stage: this.hasCommittedNonce(nonce) ? 'done' : 'canceled',
        turnNonce: nonce,
        updatedAt: Date.now(),
        detail: this.hasCommittedNonce(nonce) ? 'WAL 恢复：该回合已提交' : 'WAL 恢复：该回合已取消隔离',
        error: null,
      };
      this._persistWal();
      this._persistState();
      return;
    }

    // Stale un-committed in-flight turn from crash: keep it recoverable for manual commit/cancel
    // instead of blindly re-sending or dropping user text.
    this.recoveredStaleTurn = {
      ...candidate,
      recoveredAt: Date.now(),
    };
    this.state.inFlightTurn = {
      ...candidate,
      staleRecovered: true,
      recoveredAt: Date.now(),
    };
    this.state.pipeline = {
      ...this.state.pipeline,
      stage: 'error',
      turnNonce: nonce,
      trigger: candidate.trigger || 'send',
      mode: candidate.mode || this.state.mode,
      transport: candidate.transport || this.state.transport,
      startedAt: candidate.startedAt || Date.now(),
      updatedAt: Date.now(),
      detail: `发现未完成回合 (${nonce})：请手动补交回复或点击取消复位`,
      error: '检测到上次未完成的在途回合（WAL 已恢复），已阻止自动重发以防重复提交',
    };
    this._persistWal();
    this._persistState();
  }

  _emitState(extraEventType = null, extraPayload = null) {
    const snapshot = this.getPublicState();
    this.emit('state', snapshot);
    if (extraEventType) {
      this.emit(extraEventType, extraPayload ?? snapshot);
    }
  }

  getPublicState() {
    const now = Date.now();
    const pipeline = this.state.pipeline;
    const elapsedMs =
      pipeline.startedAt && ACTIVE_PIPELINE_STAGES.has(pipeline.stage)
        ? Math.max(0, now - pipeline.startedAt)
        : pipeline.startedAt && pipeline.updatedAt
          ? Math.max(0, pipeline.updatedAt - pipeline.startedAt)
          : 0;
    const tokenRatio =
      this.state.rotationTokenThreshold > 0
        ? Math.min(1.5, this.state.estimatedTokens / this.state.rotationTokenThreshold)
        : 0;
    return {
      mode: this.state.mode,
      transport: this.state.transport,
      dock: { ...this.state.dock },
      pipeline: { ...pipeline, elapsedMs },
      inFlightTurn: this.state.inFlightTurn ? { ...this.state.inFlightTurn } : null,
      committedCount: this.state.committedNonces.length,
      canceledCount: this.state.canceledTurnIds.length,
      lastCompiledPrompt: this.state.lastCompiledPrompt,
      lastTurnNonce: this.state.lastTurnNonce,
      lastReceipt: this.state.lastReceipt,
      chatDirty: this.state.chatDirty,
      chatDirtyReason: this.state.chatDirtyReason,
      estimatedTokens: this.state.estimatedTokens,
      rotationTokenThreshold: this.state.rotationTokenThreshold,
      rotationRecommended: this.state.estimatedTokens >= this.state.rotationTokenThreshold,
      tokenRatio,
      rotationCount: this.state.rotationCount,
      lastRotatedAt: this.state.lastRotatedAt,
      desync: this.state.desync ? { ...this.state.desync } : null,
      folder: { ...this.state.folder },
      skill: { ...this.state.skill },
      backupCount: this.state.backupCount,
      hasStaleRecovery: Boolean(this.state.inFlightTurn?.staleRecovered),
    };
  }

  isBusy() {
    return (
      Boolean(this.state.inFlightTurn) &&
      !this.state.inFlightTurn.staleRecovered &&
      ACTIVE_PIPELINE_STAGES.has(this.state.pipeline.stage)
    );
  }

  hasCommittedNonce(nonce) {
    if (!nonce) return false;
    return this.state.committedNonces.includes(String(nonce));
  }

  isTurnCanceled(nonce) {
    if (!nonce) return false;
    return this.state.canceledTurnIds.includes(String(nonce));
  }

  /**
   * Snapshot current state + optional extra payload into rolling .backups/ (keeps last 10).
   */
  createBackup(reason = 'auto', extra = null) {
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const safeReason = String(reason).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32) || 'auto';
    const filename = `backup-${ts}-${safeReason}-${crypto.randomBytes(2).toString('hex')}.json`;
    const filePath = path.join(this.backupsDir, filename);
    const payload = {
      createdAt: new Date().toISOString(),
      reason,
      state: this.state,
      ...(extra ? { extra } : {}),
    };
    writeJsonAtomic(filePath, payload);
    this._pruneBackups();
    this.state.backupCount = this.listBackups().length;
    this._persistState();
    return { filename, filePath };
  }

  listBackups() {
    try {
      return fs
        .readdirSync(this.backupsDir)
        .filter((f) => f.startsWith('backup-') && f.endsWith('.json'))
        .sort()
        .reverse();
    } catch {
      return [];
    }
  }

  _pruneBackups() {
    const files = this.listBackups();
    for (let i = MAX_BACKUP_SNAPSHOTS; i < files.length; i++) {
      try {
        fs.unlinkSync(path.join(this.backupsDir, files[i]));
      } catch {
        // ignore prune failure
      }
    }
  }

  setMode(mode) {
    if (!VALID_MODES.includes(mode)) {
      throw new Error(`Invalid mode "${mode}". Expected one of: ${VALID_MODES.join(', ')}`);
    }
    this.state.mode = mode;
    this._persistState();
    this._emitState('mode_c_state');
    return this.getPublicState();
  }

  setTransport(transport) {
    if (!VALID_TRANSPORTS.includes(transport)) {
      throw new Error(`Invalid transport "${transport}". Expected one of: ${VALID_TRANSPORTS.join(', ')}`);
    }
    this.state.transport = transport;
    this._persistState();
    this._emitState('mode_c_state');
    return this.getPublicState();
  }

  updateDock(patch) {
    this.state.dock = { ...this.state.dock, ...patch };
    this._persistState();
    this._emitState('dock_state', this.state.dock);
    return { ...this.state.dock };
  }

  updateFolderState(patch) {
    this.state.folder = { ...this.state.folder, ...patch };
    this._persistState();
    this._emitState('folder_event', this.state.folder);
    return { ...this.state.folder };
  }

  updateSkillState(patch) {
    this.state.skill = { ...this.state.skill, ...patch };
    this._persistState();
    this._emitState('skill_status', this.state.skill);
    return { ...this.state.skill };
  }

  markChatDirty(reason = 'history_modified') {
    this.state.chatDirty = true;
    this.state.chatDirtyReason = String(reason);
    this._persistState();
    this._emitState('mode_c_state');
    return this.getPublicState();
  }

  clearChatDirty(options = {}) {
    this.state.chatDirty = false;
    this.state.chatDirtyReason = null;
    if (options.rotated) {
      this.state.rotationCount += 1;
      this.state.lastRotatedAt = new Date().toISOString();
      this.state.estimatedTokens = options.initialTokens ?? 0;
    }
    this._persistState();
    this._emitState('mode_c_state');
    return this.getPublicState();
  }

  setEstimatedTokens(tokens) {
    const val = Math.max(0, Math.floor(Number(tokens) || 0));
    this.state.estimatedTokens = val;
    this._persistState();
    this._emitState('mode_c_state');
  }

  addEstimatedTokens(delta) {
    this.setEstimatedTokens(this.state.estimatedTokens + Math.max(0, Math.floor(Number(delta) || 0)));
  }

  setDesync(desync) {
    this.state.desync = desync
      ? {
          detectedAt: new Date().toISOString(),
          type: desync.type || 'external_change',
          source: desync.source || 'unknown',
          message: desync.message || '检测到外部窗口状态与 Tavern 不一致',
          replyPreview: desync.replyPreview || null,
          rawReply: desync.rawReply || null,
        }
      : null;
    this._persistState();
    this._emitState('desync', this.state.desync);
    return this.state.desync;
  }

  dismissDesync() {
    return this.setDesync(null);
  }

  /**
   * Begin a new turn pipeline. Returns { ok: true, turn } or throws if busy.
   * For explicit OOC mode, records mode='ooc' so callers know NOT to pollute RP story log.
   */
  startTurn({ userInput, mode, trigger = 'send', transport, turnNonce } = {}) {
    if (this.isBusy()) {
      const err = new Error('当前已有正在执行的回合，请等待完成或先点击取消。');
      err.statusCode = 409;
      throw err;
    }
    const effectiveMode = VALID_MODES.includes(mode) ? mode : this.state.mode;
    const effectiveTransport = VALID_TRANSPORTS.includes(transport) ? transport : this.state.transport;
    const nonce = turnNonce || generateTurnNonce();
    if (this.hasCommittedNonce(nonce)) {
      const err = new Error(`重复的 turn_nonce (${nonce})：该回合已提交。`);
      err.statusCode = 409;
      throw err;
    }
    if (this.isTurnCanceled(nonce)) {
      const err = new Error(`已取消隔离的 turn_nonce (${nonce})：拒绝重启。`);
      err.statusCode = 409;
      throw err;
    }

    const now = Date.now();
    this.state.mode = effectiveMode;
    this.state.transport = effectiveTransport;
    this.state.inFlightTurn = {
      turnNonce: nonce,
      userInput: String(userInput ?? ''),
      mode: effectiveMode,
      trigger: trigger === 'reroll' ? 'reroll' : 'send',
      transport: effectiveTransport,
      startedAt: now,
      compiledPrompt: null,
      staleRecovered: false,
    };
    this.state.lastTurnNonce = nonce;
    this.state.pipeline = {
      stage: 'preparing',
      turnNonce: nonce,
      trigger: this.state.inFlightTurn.trigger,
      mode: effectiveMode,
      transport: effectiveTransport,
      startedAt: now,
      updatedAt: now,
      detail: effectiveMode === 'ooc' ? '准备 OOC 场外提示词' : '正在编译提示词与世界书',
      error: null,
    };
    this._persistWal();
    this._persistState();
    this._emitState('pipeline', this.getPublicState().pipeline);
    return { ...this.state.inFlightTurn };
  }

  setCompiledPrompt(nonce, promptText) {
    if (this.state.inFlightTurn && this.state.inFlightTurn.turnNonce === nonce) {
      this.state.inFlightTurn.compiledPrompt = promptText;
    }
    this.state.lastCompiledPrompt = promptText;
    this.state.lastTurnNonce = nonce;
    this._persistWal();
    this._persistState();
    this._emitState('mode_c_state');
  }

  advanceStage(stage, detail = null, error = null) {
    if (!PIPELINE_STAGES.includes(stage)) {
      throw new Error(`Invalid pipeline stage "${stage}"`);
    }
    const now = Date.now();
    this.state.pipeline = {
      ...this.state.pipeline,
      stage,
      updatedAt: now,
      detail: detail ?? this.state.pipeline.detail,
      error: error ?? (stage === 'error' ? this.state.pipeline.error : null),
    };
    if (stage === 'error' && this.state.inFlightTurn) {
      this.state.inFlightTurn.lastError = error || detail || 'Unknown error';
    }
    this._persistWal();
    this._persistState();
    this._emitState('pipeline', this.getPublicState().pipeline);
    return this.getPublicState().pipeline;
  }

  /**
   * Cancel active or recovered in-flight turn and quarantine its nonce
   * so delayed replies arriving later can NEVER commit into the story log.
   */
  cancelActiveTurn(reason = '用户取消') {
    const nonce = this.state.inFlightTurn?.turnNonce || this.state.pipeline.turnNonce;
    if (nonce && !this.state.canceledTurnIds.includes(nonce) && !this.hasCommittedNonce(nonce)) {
      this.state.canceledTurnIds.push(nonce);
      if (this.state.canceledTurnIds.length > MAX_CANCELED_TURNS) {
        this.state.canceledTurnIds = this.state.canceledTurnIds.slice(-MAX_CANCELED_TURNS);
      }
    }
    this.state.inFlightTurn = null;
    this.state.pipeline = {
      ...this.state.pipeline,
      stage: 'canceled',
      turnNonce: nonce || null,
      updatedAt: Date.now(),
      detail: `已取消并隔离${nonce ? ` (${nonce})` : ''}：${reason}`,
      error: null,
    };
    this._persistWal();
    this._persistState();
    this._emitState('pipeline', this.getPublicState().pipeline);
    return { canceledNonce: nonce || null, state: this.getPublicState() };
  }

  /**
   * Idempotency gate for committing a reply by nonce.
   * Returns { allowed: true, nonce, mode, trigger, userInput } or { allowed: false, reason, code }.
   */
  validateCommitNonce(rawNonce) {
    const nonce = rawNonce ? String(rawNonce).trim() : (this.state.inFlightTurn?.turnNonce || '');
    if (!nonce) {
      return { allowed: true, nonce: generateTurnNonce(), mode: this.state.mode, trigger: 'manual', userInput: '' };
    }
    if (this.hasCommittedNonce(nonce)) {
      return {
        allowed: false,
        code: 'duplicate_nonce',
        reason: `回合 ${nonce} 已提交过（幂等拦截，防止重复落楼与 MVU 重复叠加）。`,
      };
    }
    if (this.isTurnCanceled(nonce)) {
      return {
        allowed: false,
        code: 'canceled_nonce',
        reason: `回合 ${nonce} 已被取消隔离，迟到回复已被拒绝入库。`,
      };
    }
    const matchesInFlight = this.state.inFlightTurn?.turnNonce === nonce;
    return {
      allowed: true,
      nonce,
      mode: matchesInFlight ? this.state.inFlightTurn.mode : this.state.mode,
      trigger: matchesInFlight ? this.state.inFlightTurn.trigger : 'manual',
      userInput: matchesInFlight ? this.state.inFlightTurn.userInput : '',
    };
  }

  markCommitted(nonce, { mode, receipt = null, addedTokens = 0, detail = null } = {}) {
    if (nonce && !this.state.committedNonces.includes(nonce)) {
      this.state.committedNonces.push(nonce);
      if (this.state.committedNonces.length > MAX_COMMITTED_NONCES) {
        this.state.committedNonces = this.state.committedNonces.slice(-MAX_COMMITTED_NONCES);
      }
    }
    if (this.state.inFlightTurn?.turnNonce === nonce) {
      this.state.inFlightTurn = null;
    } else if (this.state.inFlightTurn?.staleRecovered && !nonce) {
      this.state.inFlightTurn = null;
    }
    this.state.lastReceipt = receipt;
    if (addedTokens > 0) {
      this.state.estimatedTokens += Math.floor(addedTokens);
    }
    this.state.pipeline = {
      ...this.state.pipeline,
      stage: 'done',
      turnNonce: nonce || this.state.pipeline.turnNonce,
      mode: mode || this.state.pipeline.mode,
      updatedAt: Date.now(),
      detail: detail || (mode === 'ooc' ? 'OOC 场外回复已收到（未写入 RP 楼层）' : `回合已安全入库 (${nonce || 'manual'})`),
      error: null,
    };
    this._persistWal();
    this._persistState();
    this._emitState('pipeline', this.getPublicState().pipeline);
    return this.getPublicState();
  }
}
