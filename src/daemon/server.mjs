import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  PROJECT_ROOT,
  constantTimeTokenMatch,
  detectCloudSyncPath,
  loadDaemonConfig,
} from './config.mjs';
import { ModeCStateMachine } from './state-machine.mjs';
import {
  DEFAULT_AGY_SOURCE_DATA_DIR,
  TavernAdapter,
  checkAgyImportAvailable,
} from './tavern-adapter.mjs';
import { FolderChannel } from './folder-channel.mjs';
import { BridgeClient } from './bridge-client.mjs';
import { MobileNotifier } from './notifier.mjs';
import {
  BUILTIN_WRITING_PRESETS,
  buildSingleSkillMd,
  buildSkillPackage,
  computeSkillHash,
  normalizeSkillName,
} from '../skills/skill-packager.mjs';

const GENERATED_SKILLS_DIR = path.join(PROJECT_ROOT, 'generated-skills');

const MAX_BODY_BYTES = 8 * 1024 * 1024;
const MAX_SSE_CLIENTS = 16;

const MIME_TYPES = {
  '.js': 'application/javascript; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const DIRTY_ACTIONS = new Set([
  'story_app_rollback_turn',
  'story_app_edit_turn',
  'story_app_switch_character_by_name',
  'story_app_switch_chat_slot',
  'story_app_new_chat_slot',
  'story_app_select_greeting',
]);

/**
 * Inject bootstrap + stylesheet + shim immediately before the first <script> inside <head>.
 * Never matches naive `</head>` across single-file Vite bundles (which contain `"</head>"` in JS strings).
 */
export function injectModeCIntoHtml(html, bootstrapObject) {
  // tavern:prepareGeneration is now short-circuited directly in src/ui/MvuZodRuntimeHost.tsx.
  const patchedHtml = html;

  const safeJson = JSON.stringify(bootstrapObject).replace(/</g, '\\u003c');
  const tags = [
    '<meta name="theme-color" content="#f5f2eb" id="mc-theme-color" />',
    '<link rel="icon" type="image/jpeg" href="/__mode_c__/nekopaper-icon.jpg" />',
    `<script>window.__TAVERN_MODE_C_BOOTSTRAP__ = ${safeJson};</script>`,
    '<link rel="stylesheet" href="/__mode_c__/mode-c-panel.css" />',
    '<script src="/__mode_c__/mode-c-shim.js"></script>',
  ].join('\n');

  const headOpenMatch = /<head\b[^>]*>/i.exec(patchedHtml);
  if (headOpenMatch) {
    const headStart = headOpenMatch.index + headOpenMatch[0].length;
    const afterHead = patchedHtml.slice(headStart);
    const firstScriptRel = afterHead.search(/<script\b/i);
    const firstHeadCloseRel = afterHead.search(/<\/head>/i);
    let insertOffset;
    if (firstScriptRel >= 0 && (firstHeadCloseRel < 0 || firstScriptRel < firstHeadCloseRel)) {
      insertOffset = headStart + firstScriptRel;
    } else if (firstHeadCloseRel >= 0) {
      insertOffset = headStart + firstHeadCloseRel;
    } else {
      insertOffset = headStart;
    }
    return `${patchedHtml.slice(0, insertOffset)}\n${tags}\n${patchedHtml.slice(insertOffset)}`;
  }
  return `${tags}\n${patchedHtml}`;
}

function isAllowedOrigin(origin) {
  if (!origin) return true; // curl / native / same-origin non-CORS
  if (/^(?:chrome|edge)-extension:\/\//i.test(origin)) return true;
  try {
    const parsed = new URL(origin);
    return parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '[::1]';
  } catch {
    return false;
  }
}

function extractBearerToken(req, parsedUrl) {
  const auth = req.headers.authorization || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  const qToken = parsedUrl.searchParams.get('token');
  if (qToken) return qToken.trim();
  return '';
}

async function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error('Request body too large');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    const err = new Error('Invalid JSON body');
    err.statusCode = 400;
    throw err;
  }
}

function defaultSelectedPresetIds() {
  return BUILTIN_WRITING_PRESETS.filter((p) => p.defaultEnabled).map((p) => p.id);
}

/**
 * Create an isolated Mode C Daemon instance (usable in CLI and in node:test!).
 */
export async function createModeCDaemon(overrides = {}) {
  const config = loadDaemonConfig(overrides);
  const stateMachine = new ModeCStateMachine({
    dataDir: config.dataDir,
    stateFile: config.stateFile,
    walFile: config.walFile,
    backupsDir: config.backupsDir,
    rotationTokenThreshold: config.rotationTokenThreshold,
  });

  const tavern = new TavernAdapter({ tavernDataDir: config.tavernDataDir });
  await tavern.init();

  const notifier = new MobileNotifier({ dataDir: config.dataDir });
  tavern.attachMobileNotifier(notifier);

  const folder = new FolderChannel({
    canonicalDataDir: config.dataDir,
    requireReadProof: Boolean(stateMachine.state.folder?.requireReadProof),
  });
  const bridge = new BridgeClient({
    exePath: config.winBridgeExePath,
    selectorsPath: config.winBridgeSelectorsPath,
  });

  // Restore saved folder projection ONLY if previously enabled and path passes safety checks
  if (stateMachine.state.folder?.enabled && stateMachine.state.folder?.path) {
    const res = folder.configure({
      enabled: true,
      path: stateMachine.state.folder.path,
      requireReadProof: Boolean(stateMachine.state.folder?.requireReadProof),
    });
    if (!res.ok) {
      stateMachine.updateFolderState({
        enabled: false,
        lastError: res.error || null,
        cloudWarning: res.cloudWarning || null,
      });
    }
  }

  // Initialize default skill preset selection if unset
  if (!Array.isArray(stateMachine.state.skill.selectedPresetIds) || stateMachine.state.skill.selectedPresetIds.length === 0) {
    stateMachine.updateSkillState({ selectedPresetIds: defaultSelectedPresetIds() });
  }

  // Sync estimated token count from isolated story log on boot
  stateMachine.setEstimatedTokens(tavern.estimateCurrentConversationTokens());

  const sseClients = new Set();
  const MAX_PROOF_AUTO_RETRIES = 1;
  let lastExtProbe = null;
  let lastWinProbe = null;
  let autoReadbackTimer = null;
  let pendingUnverifiedReply = null;
  let proofRetryInFlight = false;
  let server = null;
  let actualPort = config.port;
  let companionInboxTimer = null;
  let companionDispatchBusy = false;
  let registeredCompanionHwnd = null;

  function serializePendingUnverifiedReply() {
    if (!pendingUnverifiedReply) return null;
    return {
      turnNonce: pendingUnverifiedReply.turnNonce,
      filename: pendingUnverifiedReply.filename,
      expectedCount: pendingUnverifiedReply.expectedCount,
      matchedCount: pendingUnverifiedReply.matchedCount,
      missingParts: pendingUnverifiedReply.missingParts,
      receivedAt: pendingUnverifiedReply.receivedAt,
      retryCount: pendingUnverifiedReply.retryCount,
      replyPreview: String(pendingUnverifiedReply.replyText || '').slice(0, 160),
    };
  }

  function stopAutoReadback() {
    if (autoReadbackTimer) {
      clearInterval(autoReadbackTimer);
      autoReadbackTimer = null;
    }
  }

  function startAutoReadback({ turnNonce, targetHwnd, baselineCopyCount = 0, folderFallback = false }) {
    stopAutoReadback();
    if (!bridge.isExePresent()) return;
    const startedAt = Date.now();
    const MAX_WAIT_MS = 360_000;
    const MAX_READBACK_ATTEMPTS = 3;
    const MIN_READBACK_COOLDOWN_MS = 6000;
    let sawBusy = false;
    let busyCheck = false;
    let effectiveBaselineCopyCount = Math.max(0, Number(baselineCopyCount) || 0);
    let lastReadAt = 0;
    let readAttempts = 0;
    let lastSkippedText = '';

    autoReadbackTimer = setInterval(async () => {
      if (busyCheck) return;
      const pipe = stateMachine.state.pipeline;
      if (!pipe || pipe.stage !== 'waiting_reply' || pipe.turnNonce !== turnNonce) {
        stopAutoReadback();
        return;
      }
      const elapsedMs = Date.now() - startedAt;
      if (elapsedMs > MAX_WAIT_MS) {
        stopAutoReadback();
        stateMachine.advanceStage('waiting_reply', '自动回读超时（6 分钟），可手动点「从桌面端抓回回复」或粘贴提交');
        return;
      }

      busyCheck = true;
      try {
        // In desktop_folder mode, give FolderChannel priority on every tick
        if (folderFallback && folder.enabled) {
          await folder.scanNow();
          if (stateMachine.state.pipeline?.turnNonce !== turnNonce || stateMachine.state.pipeline?.stage !== 'waiting_reply') {
            stopAutoReadback();
            return;
          }
        }

        const probe = await bridge.probeUi(targetHwnd);
        if (!probe || !probe.ok) return;

        if (probe.stopFound) {
          sawBusy = true;
          return;
        }

        const copyCount = Number(probe.matchedCounts?.copy ?? (probe.copyFound ? 1 : 0));
        const looksFinished =
          probe.copyFound &&
          elapsedMs >= 3000 &&
          (copyCount > effectiveBaselineCopyCount || (sawBusy && elapsedMs >= 4000));

        if (!looksFinished) return;
        if (readAttempts >= MAX_READBACK_ATTEMPTS) return;
        if (lastReadAt > 0 && Date.now() - lastReadAt < MIN_READBACK_COOLDOWN_MS) return;

        // Brief settle debounce before invoking Copy button
        await new Promise((r) => setTimeout(r, 900));
        if (stateMachine.state.pipeline?.turnNonce !== turnNonce || stateMachine.state.pipeline?.stage !== 'waiting_reply') {
          stopAutoReadback();
          return;
        }

        readAttempts += 1;
        lastReadAt = Date.now();
        const replyRes = await bridge.readReply(targetHwnd);
        const extracted = String(replyRes.text || replyRes.reply || replyRes.content || '').trim();
        if (!replyRes.ok || !extracted) {
          effectiveBaselineCopyCount = Math.max(effectiveBaselineCopyCount, copyCount);
          sawBusy = false;
          return;
        }

        if (lastSkippedText && extracted === lastSkippedText) {
          effectiveBaselineCopyCount = Math.max(effectiveBaselineCopyCount, copyCount);
          sawBusy = false;
          return;
        }

        // In folder mode, skip short receipt lines or file-read error/refusal notices (never pollute story log!)
        const folderReadErrRe = /未能读取\s*to_gemini\/turn_[A-Za-z0-9._-]+\.md|尚未生成\s*from_gemini\/out_/i;
        if (
          folderFallback &&
          (/已写入\s*(?:from_gemini\/)?out_/i.test(extracted) ||
            folderReadErrRe.test(extracted) ||
            extracted.length < 80)
        ) {
          if (folderReadErrRe.test(extracted)) {
            stopAutoReadback();
            stateMachine.advanceStage('error', 'Gemini 未能读取或写入文件（请检查左侧提示并调整内容后重试）', extracted.slice(0, 180));
            void notifier.notifyTurnError({
              turnNonce,
              trigger: stateMachine.state.inFlightTurn?.trigger,
              reason: 'Gemini 未能读取或写入回复文件',
              cardName: tavern.getActiveCard()?.name || null,
              companionStatus: tavern.getCompanionWebStatus(),
            });
            return;
          }
          // Advance baseline so we never re-click Copy & churn the clipboard on the same old receipt
          effectiveBaselineCopyCount = Math.max(effectiveBaselineCopyCount, copyCount);
          sawBusy = false;
          lastSkippedText = extracted;
          if (folder.enabled && extracted.includes(turnNonce)) {
            await folder.scanNow();
          }
          return;
        }

        stopAutoReadback();
        commitReplyWithGuard({
          replyText: extracted,
          turnNonce,
          source: folderFallback ? 'desktop_folder_chat_fallback' : 'desktop_uia',
        });
      } catch {
        // Ignore transient probe/read errors while Gemini is still rendering
      } finally {
        busyCheck = false;
      }
    }, 2200);
    autoReadbackTimer.unref?.();
  }

  function broadcastSse(event, data) {
    if (sseClients.size === 0) return;
    const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of Array.from(sseClients)) {
      try {
        res.write(frame);
      } catch {
        sseClients.delete(res);
        try {
          res.end();
        } catch {
          // ignore
        }
      }
    }
  }

  function applyCorsHeaders(req, res) {
    const origin = req.headers.origin;
    if (origin && isAllowedOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    }
  }

  function sendJson(req, res, status, body) {
    applyCorsHeaders(req, res);
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.end(JSON.stringify(body));
  }

  function computeCurrentSkillStatus() {
    const { staticBlocks, presetName } = tavern.getStaticBlocksForSkill();
    const skillCfg = stateMachine.state.skill;
    const selectedPresetIds =
      Array.isArray(skillCfg.selectedPresetIds) && skillCfg.selectedPresetIds.length > 0
        ? skillCfg.selectedPresetIds
        : defaultSelectedPresetIds();
    const includeFolderProtocol = Boolean(skillCfg.includeFolderProtocol);
    const includeMvuContract = skillCfg.includeMvuContract !== false;
    const customNotes = String(skillCfg.customNotes || '');

    const currentHash = computeSkillHash({
      selectedPresetIds,
      staticBlocks: [],
      includeFolderProtocol,
      includeMvuContract,
      customNotes,
    });
    const lastHash = skillCfg.lastExportedHash || null;
    return {
      skillName: skillCfg.skillName || 'tavern-rp-writer',
      selectedPresetIds,
      includeFolderProtocol,
      includeMvuContract,
      customNotes,
      presetName,
      staticBlockCount: staticBlocks.length,
      currentHash,
      lastExportedHash: lastHash,
      lastExportedAt: skillCfg.lastExportedAt || null,
      inSync: Boolean(lastHash && lastHash === currentHash),
      needsReexport: !lastHash || lastHash !== currentHash,
    };
  }

  function getFullState() {
    return {
      ...stateMachine.getPublicState(),
      version: config.version,
      port: actualPort,
      dataDir: config.dataDir,
      defaultRelayFolderPath: path.join(PROJECT_ROOT, 'relay-folder'),
      hotkeyConflicts: config.hotkeyConflicts,
      dataDirCloudWarning: config.cloudSyncWarning,
      bridge: bridge.getStatus(),
      lastExtProbe,
      lastWinProbe,
      skillStatus: computeCurrentSkillStatus(),
      pendingUnverifiedReply: serializePendingUnverifiedReply(),
      storyRevision: tavern.getStoryRevision().revision,
      floorCount: tavern.getStoryRevision().floorCount,
    };
  }

  function commitReplyWithGuard({ replyText, turnNonce, userInput, mode, trigger, source = 'manual', detail = null }) {
    const guard = stateMachine.validateCommitNonce(turnNonce);
    if (!guard.allowed) {
      return {
        ok: false,
        status: 409,
        code: guard.code,
        error: guard.reason,
      };
    }

    const effectiveMode = mode || guard.mode || stateMachine.state.mode;
    const effectiveInput = userInput !== undefined ? userInput : guard.userInput;
    const effectiveTrigger = trigger || guard.trigger;

    stateMachine.advanceStage('committing', '正在解析正文、记忆摘要与 MVU 增量');
    stateMachine.createBackup(`pre-commit-${guard.nonce}`);

    const res = tavern.commitReply({
      replyText,
      userInput: effectiveInput,
      mode: effectiveMode,
      trigger: effectiveTrigger,
      turnNonce: guard.nonce,
    });

    if (!res.ok) {
      stateMachine.advanceStage('error', res.errorMessage, res.errorMessage);
      return { ok: false, status: 400, error: res.errorMessage };
    }

    const nextState = stateMachine.markCommitted(guard.nonce, {
      mode: effectiveMode,
      receipt: res.receipt,
      addedTokens: res.addedTokens || 0,
      detail,
    });
    pendingUnverifiedReply = null;
    folder.clearExpectedProofs(guard.nonce);
    stopAutoReadback();
    tavern.companionWeb?.notifyStateChanged();

    void notifier.notifyTurnCompleted({
      turnNonce: guard.nonce,
      trigger: effectiveTrigger,
      mode: effectiveMode,
      cardName: tavern.getActiveCard()?.name || null,
      floorIndex: res.turn?.index ?? tavern.getStoryRevision().floorCount,
      narrative: res.turn?.narrative || res.replyText || '',
      companionStatus: tavern.getCompanionWebStatus(),
    });

    broadcastSse('story_updated', {
      source,
      mode: effectiveMode,
      turnNonce: guard.nonce,
      receipt: res.receipt,
      skippedStoryLog: Boolean(res.skippedStoryLog),
      storyRevision: tavern.getStoryRevision().revision,
      floorCount: tavern.getStoryRevision().floorCount,
      mvuAppliedCount: res.mvuAppliedCount || 0,
      turn: res.turn || null,
    });

    return {
      ok: true,
      status: 200,
      result: res,
      state: nextState,
    };
  }

  // Forward state machine events to SSE
  stateMachine.on('state', (snap) => broadcastSse('mode_c_state', snap));
  stateMachine.on('pipeline', (p) => broadcastSse('pipeline', p));
  stateMachine.on('desync', (d) => broadcastSse('desync', d));
  stateMachine.on('dock_state', (d) => broadcastSse('dock_state', d));
  stateMachine.on('folder_event', (f) => broadcastSse('folder_event', f));
  stateMachine.on('skill_status', () => broadcastSse('skill_status', computeCurrentSkillStatus()));

  // Forward folder channel replies into idempotent commit guard
  folder.on('reply', (payload) => {
    pendingUnverifiedReply = null;
    const reqProof = Boolean(payload.verification?.required);
    const verifiedTag = reqProof
      ? `（已核验 ${payload.verification.matchedCount}/${payload.verification.expectedCount} 分片全读）`
      : '';
    stateMachine.updateFolderState({
      lastImportedNonce: payload.turnNonce,
      lastVerifiedParts: reqProof
        ? {
            matched: payload.verification.matchedCount,
            expected: payload.verification.expectedCount,
            turnNonce: payload.turnNonce,
          }
        : null,
      lastError: null,
    });
    stateMachine.advanceStage('reading_reply', `读取到挂载目录回传: ${payload.filename}${verifiedTag}`);
    commitReplyWithGuard({
      replyText: payload.replyText,
      turnNonce: payload.turnNonce,
      source: 'desktop_folder',
      detail: reqProof
        ? `回合已安全入库（已核验 ${payload.verification.matchedCount}/${payload.verification.expectedCount} 分片全读）`
        : null,
    });
  });

  folder.on('reply_rejected', async (payload) => {
    const turnNonce = payload.turnNonce;
    if (stateMachine.hasCommittedNonce(turnNonce) || stateMachine.isTurnCanceled(turnNonce)) {
      return;
    }
    if (stateMachine.state.inFlightTurn?.turnNonce && stateMachine.state.inFlightTurn.turnNonce !== turnNonce) {
      return;
    }
    stopAutoReadback();

    const verification = payload.verification || { expectedCount: 0, matchedCount: 0, missingParts: [] };
    const missingNames = (verification.missingParts || []).map((m) => path.basename(m.partFile)).join('、') || '未知分片';
    const expected = folder.getExpectedProofs(turnNonce);
    const currentRetryCount = expected?.retryCount ?? 0;

    if (!proofRetryInFlight && expected && currentRetryCount < MAX_PROOF_AUTO_RETRIES && bridge.isExePresent()) {
      proofRetryInFlight = true;
      try {
        const activeSkillName = stateMachine.state.skill?.skillName || 'tavern-rp-writer';
        const retry = folder.buildRetryInstruction({
          turnNonce,
          missingParts: verification.missingParts,
          skillName: activeSkillName,
        });
        if (retry) {
          stateMachine.advanceStage(
            'dispatching',
            `分片全读核验未通过（漏读 ${missingNames}），正在自动打回补读并重写 ${retry.retryOutFile}`,
          );
          let targetHwnd = stateMachine.state.dock.targetHwnd;
          if (!targetHwnd) {
            try {
              const listRes = await bridge.listWindows();
              const found = (listRes?.windows || []).find((w) => w.isLikelyMainGemini || w.isGeminiProcess);
              if (found?.hwnd) {
                targetHwnd = found.hwnd;
                stateMachine.updateDock({ targetHwnd });
              }
            } catch {
              // non-fatal
            }
          }
          let baselineCopyCount = 0;
          try {
            const preProbe = await bridge.probeUi(targetHwnd);
            baselineCopyCount = Number(preProbe?.matchedCounts?.copy ?? 0);
          } catch {
            baselineCopyCount = 0;
          }
          const sendRes = await bridge.sendText(retry.instruction, targetHwnd);
          if (sendRes?.ok) {
            if (typeof sendRes.copyCountBeforeSubmit === 'number' && Number.isFinite(sendRes.copyCountBeforeSubmit)) {
              baselineCopyCount = Math.max(baselineCopyCount, sendRes.copyCountBeforeSubmit);
            }
            stateMachine.advanceStage(
              'waiting_reply',
              `已自动打回补读缺失分片（${missingNames}），等待 ${retry.retryOutFile}`,
            );
            startAutoReadback({ turnNonce, targetHwnd, baselineCopyCount, folderFallback: true });
            return;
          }
        }
      } finally {
        proofRetryInFlight = false;
      }
    }

    pendingUnverifiedReply = {
      turnNonce,
      replyText: payload.replyText,
      filename: payload.filename,
      archivedPath: payload.archivedPath,
      missingParts: verification.missingParts || [],
      expectedCount: verification.expectedCount || 0,
      matchedCount: verification.matchedCount || 0,
      receivedAt: payload.receivedAt,
      retryCount: folder.getExpectedProofs(turnNonce)?.retryCount ?? currentRetryCount,
    };
    const errMsg = `分片全读核验未通过（仅核验 ${verification.matchedCount}/${verification.expectedCount} 份，漏读：${missingNames}）。已拦截入库，请点「补读重试」或「仍采用此回复」。`;
    stateMachine.updateFolderState({ lastError: errMsg });
    stateMachine.advanceStage('error', errMsg, errMsg);
    void notifier.notifyTurnError({
      turnNonce,
      trigger: stateMachine.state.inFlightTurn?.trigger,
      reason: '分片核验未通过，需人工确认',
      cardName: tavern.getActiveCard()?.name || null,
      companionStatus: tavern.getCompanionWebStatus(),
    });
    broadcastSse('mode_c_state', getFullState());
  });

  folder.on('error', (err) => {
    stateMachine.updateFolderState({ lastError: err.error });
  });

  // Forward native Windows bridge events
  bridge.on('bridge_event', (evt) => {
    if (evt.event === 'dock-state') {
      const nextWidth = Number(evt.sidebarWidth);
      const validWidth = Number.isFinite(nextWidth) && nextWidth >= 220 && nextWidth <= 3200
        ? Math.round(nextWidth)
        : undefined;
      stateMachine.updateDock({
        mode: evt.mode || stateMachine.state.dock.mode,
        side: evt.side || stateMachine.state.dock.side,
        targetHwnd: evt.targetHwnd ?? stateMachine.state.dock.targetHwnd,
        ...(validWidth !== undefined ? { sidebarWidth: validWidth } : {}),
      });
    } else if (evt.event === 'target-lost') {
      stateMachine.updateDock({ mode: 'detached', targetHwnd: null });
    }
    broadcastSse('dock_state', { ...stateMachine.state.dock, raw: evt });
  });

  async function dispatchSend({ text, mode, trigger = 'send', transport }) {
    const resolvedText =
      typeof tavern.resolveStagedSubmissionText === 'function'
        ? tavern.resolveStagedSubmissionText(text)
        : text;
    const effectiveMode = mode || stateMachine.state.mode;
    const effectiveTransport = transport || stateMachine.state.transport;
    const turn = stateMachine.startTurn({
      userInput: resolvedText,
      mode: effectiveMode,
      trigger,
      transport: effectiveTransport,
    });

    const compiled = tavern.prepareCompiledTurn({
      userInput: resolvedText,
      mode: effectiveMode,
      trigger,
      turnNonce: turn.turnNonce,
    });
    stateMachine.setCompiledPrompt(turn.turnNonce, compiled.promptText);

    if (effectiveTransport === 'desktop_folder') {
      if (!folder.enabled) {
        // Auto-mount the built-in isolated relay-folder if it exists so first click works smoothly
        const defaultRelay = path.join(PROJECT_ROOT, 'relay-folder');
        const autoRes = folder.configure({
          enabled: true,
          path: stateMachine.state.folder?.path || defaultRelay,
          requireReadProof: Boolean(stateMachine.state.folder?.requireReadProof),
        });
        if (autoRes.ok) {
          stateMachine.updateFolderState({ enabled: true, path: autoRes.path, lastError: null, cloudWarning: null });
        } else {
          const msg = autoRes.error || '桌面端挂载目录未启用（仅限 Gemini 桌面端支持）。请先在「⋯ → 传输通道」填写非云盘本地目录并保存，再在 Gemini 桌面端 Task → Folder 挂载同一目录。';
          stateMachine.advanceStage('error', msg, msg);
          return { ok: false, status: 400, error: msg, compiledPrompt: compiled.promptText, turnNonce: turn.turnNonce };
        }
      }
      pendingUnverifiedReply = null;
      const pendingRelPath = `to_gemini/turn_${turn.turnNonce}_part01.md`;
      stateMachine.advanceStage('dispatching', `正在分片写入 ${pendingRelPath}`);
      const activeSkillName = stateMachine.state.skill?.skillName || 'tavern-rp-writer';
      const written = folder.writeTurnBundle({
        turnNonce: turn.turnNonce,
        mode: effectiveMode,
        promptText: compiled.promptText,
        skillName: activeSkillName,
        requireReadProof: Boolean(stateMachine.state.folder?.requireReadProof),
        meta: { cardName: compiled.cardName, floorIndex: compiled.floorIndex },
      });
      const bundleRelPath = written.bundleRelPath || pendingRelPath;
      const writtenLabel = written.partCount > 1
        ? `${written.partCount} 份分片 (${written.partFiles[0]}..)`
        : bundleRelPath;
      stateMachine.updateFolderState({ lastExportedNonce: turn.turnNonce, lastError: null });

      // Automatically send the SHORT 1-line trigger into Gemini Desktop if WinBridge is available
      let autoSent = false;
      let autoSendError = null;
      let sendMode = null;
      let bgPostMsgReason = null;
      let bgUiaReason = null;
      let stayedMinimized = null;
      let baselineCopyCount = 0;
      let targetHwnd = stateMachine.state.dock.targetHwnd;
      if (bridge.isExePresent()) {
        if (!targetHwnd) {
          try {
            const listRes = await bridge.listWindows();
            const found = (listRes?.windows || []).find((w) => w.isLikelyMainGemini || w.isGeminiProcess);
            if (found?.hwnd) {
              targetHwnd = found.hwnd;
              stateMachine.updateDock({ targetHwnd });
            }
          } catch {
            // non-fatal
          }
        }
        try {
          const preProbe = await bridge.probeUi(targetHwnd);
          baselineCopyCount = Number(preProbe?.matchedCounts?.copy ?? 0);
        } catch {
          baselineCopyCount = 0;
        }
        stateMachine.advanceStage('dispatching', `已写入 ${writtenLabel}，正在向 Gemini 桌面端发送短触发词`);
        let sendRes = await bridge.sendText(written.instruction, targetHwnd);
        if (!sendRes.ok && /Invalid targetHwnd|not found/i.test(String(sendRes.error || ''))) {
          try {
            const listRes = await bridge.listWindows();
            const found = (listRes?.windows || []).find((w) => w.isLikelyMainGemini || w.isGeminiProcess);
            if (found?.hwnd && found.hwnd !== targetHwnd) {
              targetHwnd = found.hwnd;
              stateMachine.updateDock({ targetHwnd });
              sendRes = await bridge.sendText(written.instruction, targetHwnd);
            }
          } catch {
            // keep original sendRes
          }
        }
        autoSent = Boolean(sendRes.ok);
        sendMode = sendRes?.sendMode || null;
        bgPostMsgReason = sendRes?.bgPostMsgReason || null;
        bgUiaReason = sendRes?.bgUiaReason || null;
        stayedMinimized = typeof sendRes?.stayedMinimized === 'boolean' ? sendRes.stayedMinimized : null;
        if (!sendRes.ok) autoSendError = sendRes.error || null;
        else {
          if (sendMode && !String(sendMode).startsWith('background-')) {
            console.warn('[ModeC] send fell back from background:', { sendMode, bgPostMsgReason, bgUiaReason });
          }
          if (typeof sendRes.copyCountBeforeSubmit === 'number' && Number.isFinite(sendRes.copyCountBeforeSubmit)) {
            baselineCopyCount = Math.max(baselineCopyCount, sendRes.copyCountBeforeSubmit);
          }
          if (sendRes.skillChipTriggered === false && !String(sendMode || '').startsWith('background-')) {
            autoSendError = `未能自动选中 @${activeSkillName} 技能标签（请确认 Gemini 桌面端已上传并启用该 Skill）`;
          }
        }
      }

      const modeHint = String(sendMode || '').startsWith('background-') ? '后台静默触发' : '触发';
      stateMachine.advanceStage(
        'waiting_reply',
        autoSent
          ? autoSendError
            ? `已发送，但 ${autoSendError}`
            : `已${modeHint} @${activeSkillName} 全读 ${writtenLabel}，等待 from_gemini/out_${turn.turnNonce}.md`
          : autoSendError
            ? `未能自动发送到 Gemini 桌面端：${autoSendError}（已写入 ${writtenLabel}）`
            : `已写入 ${writtenLabel}，请发送短触发词（等待 out_${turn.turnNonce}.md）`,
      );
      if (autoSent) {
        startAutoReadback({ turnNonce: turn.turnNonce, targetHwnd, baselineCopyCount, folderFallback: true });
      }
      return {
        ok: true,
        status: 200,
        turnNonce: turn.turnNonce,
        transport: 'desktop_folder',
        autoSent,
        sendMode,
        bgPostMsgReason,
        bgUiaReason,
        stayedMinimized,
        autoSendError,
        compiledPrompt: written.instruction,
        fullBundlePrompt: compiled.promptText,
        folderInstruction: written.instruction,
        expectedOutFile: written.expectedOutFile,
        partCount: written.partCount,
        partFiles: written.partFiles,
        state: getFullState(),
      };
    }

    if (effectiveTransport === 'desktop_uia') {
      const targetHwnd = stateMachine.state.dock.targetHwnd;
      let baselineCopyCount = 0;
      try {
        const preProbe = await bridge.probeUi(targetHwnd);
        baselineCopyCount = Number(preProbe?.matchedCounts?.copy ?? 0);
      } catch {
        baselineCopyCount = 0;
      }
      stateMachine.advanceStage('dispatching', '正在通过 UIA+剪贴板发送至 Gemini 桌面端');
      const sendRes = await bridge.sendText(compiled.promptText, targetHwnd);
      if (!sendRes.ok) {
        const errMsg = sendRes.error || 'Windows UIA 发送失败，可展开手动兜底抽屉复制发送。';
        stateMachine.advanceStage('error', errMsg, errMsg);
        return {
          ok: false,
          status: sendRes.unavailable ? 503 : 502,
          error: errMsg,
          turnNonce: turn.turnNonce,
          compiledPrompt: compiled.promptText,
          state: getFullState(),
        };
      }
      if (typeof sendRes.copyCountBeforeSubmit === 'number' && Number.isFinite(sendRes.copyCountBeforeSubmit)) {
        baselineCopyCount = Math.max(baselineCopyCount, sendRes.copyCountBeforeSubmit);
      }
      const sendMode = sendRes?.sendMode || null;
      const bgPostMsgReason = sendRes?.bgPostMsgReason || null;
      const bgUiaReason = sendRes?.bgUiaReason || null;
      const stayedMinimized = typeof sendRes?.stayedMinimized === 'boolean' ? sendRes.stayedMinimized : null;
      if (sendMode && !String(sendMode).startsWith('background-')) {
        console.warn('[ModeC] send fell back from background:', { sendMode, bgPostMsgReason, bgUiaReason });
      }
      stateMachine.advanceStage('waiting_reply', '已发送，正在自动监听 Gemini 桌面端生成完成并抓回回复');
      startAutoReadback({ turnNonce: turn.turnNonce, targetHwnd, baselineCopyCount, folderFallback: false });
      return {
        ok: true,
        status: 200,
        turnNonce: turn.turnNonce,
        transport: 'desktop_uia',
        sendMode,
        bgPostMsgReason,
        bgUiaReason,
        stayedMinimized,
        compiledPrompt: compiled.promptText,
        state: getFullState(),
      };
    }

    if (effectiveTransport === 'web_ext') {
      stateMachine.advanceStage('dispatching', '已推送指令到 MV3 网页扩展队列');
      const cmd = bridge.enqueueExtensionCommand({
        type: 'send_prompt',
        action: 'send_prompt',
        turnNonce: turn.turnNonce,
        text: compiled.promptText,
      });
      stateMachine.advanceStage('waiting_reply', '等待 Gemini 网页端完成回复（MV3 扩展监听中）');
      return {
        ok: true,
        status: 200,
        turnNonce: turn.turnNonce,
        transport: 'web_ext',
        commandId: cmd.id,
        compiledPrompt: compiled.promptText,
        extConnected: bridge.isExtensionConnected(),
        state: getFullState(),
      };
    }

    // Manual baseline transport: compile cleanly and wait for manual paste/drop commit
    stateMachine.advanceStage('waiting_reply', '提示词已编译就绪：请复制发送到 Gemini 并回填回复');
    return {
      ok: true,
      status: 200,
      turnNonce: turn.turnNonce,
      transport: 'manual',
      compiledPrompt: compiled.promptText,
      state: getFullState(),
    };
  }

  function loadHostHtml(useStandalone = false) {
    const standalonePath = path.join(config.uiHostDir, 'mode-c-standalone.html');
    const sourcePath =
      !useStandalone && fs.existsSync(config.tavernUiHtmlPath)
        ? config.tavernUiHtmlPath
        : fs.existsSync(standalonePath)
          ? standalonePath
          : null;

    if (!sourcePath) {
      return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>Tavern Mode C</title></head><body><main id="mode-c-fallback">Tavern-Gemini-Desktop daemon is running.</main></body></html>';
    }
    return fs.readFileSync(sourcePath, 'utf8');
  }

  async function handleRequest(req, res) {
    const method = (req.method || 'GET').toUpperCase();
    const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = parsedUrl.pathname;

    if (method === 'OPTIONS') {
      if (!isAllowedOrigin(req.headers.origin)) {
        res.statusCode = 403;
        res.end();
        return;
      }
      applyCorsHeaders(req, res);
      res.statusCode = 204;
      res.end();
      return;
    }

    // Serve UI host static assets from src/ui-host/
    if (method === 'GET' && pathname.startsWith('/__mode_c__/')) {
      const rel = pathname.slice('/__mode_c__/'.length);
      if (!rel || rel.includes('..') || rel.includes('\\') || rel.startsWith('/')) {
        res.statusCode = 403;
        res.end('Forbidden');
        return;
      }
      const filePath = path.join(config.uiHostDir, rel);
      const resolved = path.resolve(filePath);
      const rootResolved = path.resolve(config.uiHostDir);
      if (!resolved.startsWith(rootResolved + path.sep) || !fs.existsSync(resolved)) {
        res.statusCode = 404;
        res.end('Not found');
        return;
      }
      const ext = path.extname(resolved).toLowerCase();
      res.statusCode = 200;
      res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.end(fs.readFileSync(resolved));
      return;
    }

    // Serve HTML entry (reads standalone NekoPaper dist/ui/index.html, injects Mode C shim in-memory)
    if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
      const useStandalone = parsedUrl.searchParams.get('view') === 'standalone';
      const rawHtml = loadHostHtml(useStandalone);
      const bootstrap = {
        token: config.token,
        port: actualPort,
        version: config.version,
        initialState: getFullState(),
      };
      const html = injectModeCIntoHtml(rawHtml, bootstrap);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.end(html);
      return;
    }

    // Public minimal liveness ping (no secrets, no data)
    if (method === 'GET' && pathname === '/healthz') {
      sendJson(req, res, 200, { ok: true, version: config.version, mode: 'mode-c' });
      return;
    }

    // Strict Origin + Bearer token enforcement for ALL /api/* routes
    if (pathname.startsWith('/api/')) {
      if (!isAllowedOrigin(req.headers.origin)) {
        sendJson(req, res, 403, { error: 'Forbidden origin' });
        return;
      }
      const provided = extractBearerToken(req, parsedUrl);
      if (!constantTimeTokenMatch(provided, config.token)) {
        sendJson(req, res, 401, { error: 'Unauthorized: missing or invalid Bearer token' });
        return;
      }
    }

    // --- SSE Event Stream ---
    if (method === 'GET' && pathname === '/api/events') {
      if (sseClients.size >= MAX_SSE_CLIENTS) {
        sendJson(req, res, 503, { error: 'Too many SSE clients' });
        return;
      }
      applyCorsHeaders(req, res);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      sseClients.add(res);
      res.write(`event: mode_c_state\ndata: ${JSON.stringify(getFullState())}\n\n`);
      const keepAlive = setInterval(() => {
        try {
          res.write(': ping\n\n');
        } catch {
          clearInterval(keepAlive);
          sseClients.delete(res);
        }
      }, 20_000);
      keepAlive.unref?.();

      const cleanup = () => {
        clearInterval(keepAlive);
        sseClients.delete(res);
      };
      req.on('close', cleanup);
      req.on('error', cleanup);
      return;
    }

    // --- Plain JSON RPC for standalone NekoPaper React UI ---
    if (method === 'POST' && pathname === '/api/rpc') {
      const body = await readJsonBody(req);
      const action = typeof body.action === 'string' ? body.action.trim() : '';
      const params = body.params && typeof body.params === 'object' ? body.params : {};
      if (!action.startsWith('story_app_')) {
        sendJson(req, res, 403, { error: `Disallowed RPC action: ${action}` });
        return;
      }
      const result = await tavern.handleAppAction(action, params);
      if (!result.isError && DIRTY_ACTIONS.has(action)) {
        stateMachine.markChatDirty(action);
        stateMachine.setEstimatedTokens(tavern.estimateCurrentConversationTokens());
      }
      if (!result.isError && action !== 'story_app_bootstrap' && action !== 'story_app_card_avatars') {
        broadcastSse('story_updated', {
          source: 'rpc',
          action,
          storyRevision: tavern.getStoryRevision().revision,
          floorCount: tavern.getStoryRevision().floorCount,
        });
      }
      sendJson(req, res, 200, result);
      return;
    }

    // --- Mode C State & Pipeline ---
    if (method === 'GET' && pathname === '/api/mode-c/state') {
      sendJson(req, res, 200, getFullState());
      return;
    }

    if (method === 'POST' && pathname === '/api/mode-c/send') {
      const body = await readJsonBody(req);
      try {
        const out = await dispatchSend({
          text: body.text,
          mode: body.mode,
          trigger: body.trigger || 'send',
          transport: body.transport,
        });
        sendJson(req, res, out.status, out);
      } catch (err) {
        sendJson(req, res, err.statusCode || 500, { ok: false, error: err.message });
      }
      return;
    }

    if (method === 'POST' && pathname === '/api/mode-c/cancel') {
      const body = await readJsonBody(req);
      stopAutoReadback();
      const out = stateMachine.cancelActiveTurn(body.reason || '用户手动取消');
      pendingUnverifiedReply = null;
      if (out.canceledNonce) folder.clearExpectedProofs(out.canceledNonce);
      if (stateMachine.state.transport === 'desktop_uia') {
        void bridge.stopGeneration(stateMachine.state.dock.targetHwnd);
      } else if (stateMachine.state.transport === 'web_ext') {
        bridge.enqueueExtensionCommand({ type: 'stop_generation', action: 'stop_generation' });
      }
      sendJson(req, res, 200, { ok: true, ...out, state: getFullState() });
      return;
    }

    if (method === 'POST' && pathname === '/api/mode-c/commit-manual') {
      const body = await readJsonBody(req);
      const out = commitReplyWithGuard({
        replyText: body.replyText,
        turnNonce: body.turnNonce,
        userInput: body.userInput,
        mode: body.mode,
        source: 'manual',
      });
      sendJson(req, res, out.status, { ...out, state: getFullState() });
      return;
    }

    if (method === 'POST' && pathname === '/api/mode-c/rotate') {
      const body = await readJsonBody(req);
      const reason = String(body.reason || 'manual_rotate');
      if (stateMachine.state.inFlightTurn && !stateMachine.isBusy()) {
        const canceled = stateMachine.cancelActiveTurn('换新对话自动复位旧异常回合');
        if (canceled.canceledNonce) folder.clearExpectedProofs(canceled.canceledNonce);
      }
      pendingUnverifiedReply = null;
      const resume = tavern.buildRotateResumePrompt({ reason });
      stateMachine.createBackup(`pre-rotate-${reason}`);
      stateMachine.clearChatDirty({ rotated: true, initialTokens: resume.estimatedTokens });
      stateMachine.setCompiledPrompt(stateMachine.state.lastTurnNonce || 'rotate', resume.promptText);

      if (stateMachine.state.transport === 'desktop_uia') {
        void bridge.newChat(stateMachine.state.dock.targetHwnd);
      } else if (stateMachine.state.transport === 'web_ext') {
        bridge.enqueueExtensionCommand({ type: 'new_chat', action: 'new_chat' });
      }
      sendJson(req, res, 200, {
        ok: true,
        ...resume,
        state: getFullState(),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/mode-c/mode') {
      const body = await readJsonBody(req);
      try {
        stateMachine.setMode(body.mode);
        sendJson(req, res, 200, { ok: true, mode: stateMachine.state.mode, state: getFullState() });
      } catch (err) {
        sendJson(req, res, 400, { ok: false, error: err.message });
      }
      return;
    }

    if (method === 'POST' && pathname === '/api/mode-c/transport') {
      const body = await readJsonBody(req);
      try {
        stateMachine.setTransport(body.transport);
        sendJson(req, res, 200, { ok: true, transport: stateMachine.state.transport, state: getFullState() });
      } catch (err) {
        sendJson(req, res, 400, { ok: false, error: err.message });
      }
      return;
    }

    if (method === 'POST' && pathname === '/api/mode-c/desync/dismiss') {
      stateMachine.dismissDesync();
      sendJson(req, res, 200, { ok: true, state: getFullState() });
      return;
    }

    if (method === 'POST' && pathname === '/api/mode-c/desync/import') {
      const body = await readJsonBody(req);
      const replyText = String(body.replyText || stateMachine.state.desync?.rawReply || stateMachine.state.desync?.replyPreview || '').trim();
      if (!replyText) {
        if (stateMachine.state.transport === 'web_ext') {
          bridge.enqueueExtensionCommand({ type: 'get_latest_reply', action: 'get_latest_reply' });
          sendJson(req, res, 202, { ok: true, pending: true, message: '已请求 MV3 扩展读取最新回复' });
          return;
        }
        sendJson(req, res, 400, { ok: false, error: '没有可导入的回复内容' });
        return;
      }
      const out = commitReplyWithGuard({
        replyText,
        mode: 'rp',
        source: 'desync_import',
      });
      if (out.ok) stateMachine.dismissDesync();
      sendJson(req, res, out.status, { ...out, state: getFullState() });
      return;
    }

    // --- Docking & Native Windows Bridge ---
    if (method === 'POST' && pathname === '/api/mode-c/dock') {
      const body = await readJsonBody(req);
      const action = String(body.action || 'dock');
      if (action === 'list') {
        const listRes = await bridge.listWindows();
        sendJson(req, res, 200, { ...listRes, state: getFullState() });
        return;
      }
      if (body.companionHwnd) {
        registeredCompanionHwnd = body.companionHwnd;
      }
      const nextDock = {
        mode: action === 'free' || action === 'undock' ? 'detached' : action === 'pill' ? 'pill' : 'dock',
        ...(body.targetHwnd !== undefined ? { targetHwnd: body.targetHwnd } : {}),
        ...(body.side ? { side: body.side } : {}),
      };
      stateMachine.updateDock(nextDock);
      const bodyWidth = Number(body.sidebarWidth);
      const savedWidth = Number(stateMachine.state.dock.sidebarWidth);
      const requestedWidth = Number.isFinite(bodyWidth) && bodyWidth >= 220 && bodyWidth <= 3200
        ? Math.round(bodyWidth)
        : (body.useSavedWidth === true && Number.isFinite(savedWidth) && savedWidth >= 220 && savedWidth <= 3200
          ? Math.round(savedWidth)
          : undefined);
      const resBridge = await bridge.dockControl({
        action,
        targetHwnd: body.targetHwnd ?? stateMachine.state.dock.targetHwnd,
        companionHwnd: body.companionHwnd ?? registeredCompanionHwnd,
        side: body.side ?? stateMachine.state.dock.side,
        sidebarWidth: requestedWidth,
      });
      sendJson(req, res, 200, { ok: true, bridgeResult: resBridge, state: getFullState() });
      return;
    }

    if (method === 'GET' && pathname === '/api/mode-c/bridge/status') {
      sendJson(req, res, 200, { ok: true, ...bridge.getStatus(), lastExtProbe, lastWinProbe });
      return;
    }

    if (method === 'POST' && pathname === '/api/mode-c/bridge/list-windows') {
      const listRes = await bridge.listWindows();
      sendJson(req, res, 200, listRes);
      return;
    }

    if (method === 'POST' && pathname === '/api/mode-c/bridge/read-reply') {
      const body = await readJsonBody(req);
      const target = body.targetHwnd ?? stateMachine.state.dock.targetHwnd;
      stateMachine.advanceStage('reading_reply', '正在通过 UIA 复制按钮从 Gemini 桌面端回读最新回复');
      const replyRes = await bridge.readReply(target);
      const extracted = String(replyRes.text || replyRes.reply || replyRes.content || '').trim();
      if (!replyRes.ok || !extracted) {
        const errMsg = replyRes.error || '未能抓回回复正文，请手动复制后在下方粘贴提交。';
        stateMachine.advanceStage('error', errMsg, errMsg);
        sendJson(req, res, replyRes.unavailable ? 503 : 502, { ok: false, error: errMsg, bridgeResult: replyRes, state: getFullState() });
        return;
      }
      if (body.commit === false) {
        sendJson(req, res, 200, { ok: true, text: extracted, bridgeResult: replyRes, state: getFullState() });
        return;
      }
      const committed = commitReplyWithGuard({
        replyText: extracted,
        turnNonce: body.turnNonce || stateMachine.state.pipeline?.turnNonce || undefined,
        source: 'desktop_uia',
      });
      sendJson(req, res, committed.status || 200, { ...committed, text: extracted, state: getFullState() });
      return;
    }

    if (method === 'POST' && pathname === '/api/mode-c/bridge/probe') {
      const body = await readJsonBody(req);
      const winProbe = await bridge.probeUi(body.targetHwnd ?? stateMachine.state.dock.targetHwnd);
      lastWinProbe = { ...winProbe, checkedAt: new Date().toISOString() };
      if (bridge.isExtensionConnected()) {
        bridge.enqueueExtensionCommand({ type: 'probe', action: 'probe' });
      }
      sendJson(req, res, 200, {
        ok: true,
        winBridge: lastWinProbe,
        webExtensionConnected: bridge.isExtensionConnected(),
        lastExtProbe,
      });
      return;
    }

    // --- Desktop-Only Optional Folder Projection ---
    if (method === 'GET' && pathname === '/api/mode-c/folder/status') {
      sendJson(req, res, 200, {
        ok: true,
        desktopOnly: true,
        ...stateMachine.state.folder,
        enabled: folder.enabled,
        dirs: folder.getSubdirs(),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/mode-c/folder/config') {
      const body = await readJsonBody(req);
      const nextEnabled = typeof body.enabled === 'boolean'
        ? body.enabled
        : Boolean(stateMachine.state.folder?.enabled);
      const nextPath = body.path !== undefined
        ? body.path
        : (stateMachine.state.folder?.path || '');
      const nextRequireProof = typeof body.requireReadProof === 'boolean'
        ? body.requireReadProof
        : Boolean(stateMachine.state.folder?.requireReadProof);
      const result = folder.configure({
        enabled: nextEnabled,
        path: nextPath,
        requireReadProof: nextRequireProof,
      });
      const cloudCheck = nextPath ? detectCloudSyncPath(String(nextPath)) : { warning: null };
      stateMachine.updateFolderState({
        enabled: result.enabled,
        path: result.path || '',
        requireReadProof: nextRequireProof,
        lastError: result.error || null,
        cloudWarning: result.cloudWarning || cloudCheck.warning || null,
      });
      sendJson(req, res, result.ok ? 200 : 400, {
        ...result,
        desktopOnly: true,
        state: getFullState(),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/mode-c/folder/scan') {
      const found = await folder.scanNow();
      sendJson(req, res, 200, { ok: true, count: found.length, found });
      return;
    }

    if (method === 'POST' && pathname === '/api/mode-c/folder-proof/accept') {
      if (!pendingUnverifiedReply) {
        sendJson(req, res, 404, { ok: false, error: '当前没有待处理的未核验回复' });
        return;
      }
      const pending = pendingUnverifiedReply;
      pendingUnverifiedReply = null;
      folder.clearExpectedProofs(pending.turnNonce);
      const committed = commitReplyWithGuard({
        replyText: pending.replyText,
        turnNonce: pending.turnNonce,
        source: 'desktop_folder_forced',
        detail: `已人工强制采用未完整核验回复（${pending.matchedCount}/${pending.expectedCount} 分片）`,
      });
      sendJson(req, res, committed.status || 200, { ...committed, state: getFullState() });
      return;
    }

    if (method === 'POST' && pathname === '/api/mode-c/folder-proof/retry') {
      if (!pendingUnverifiedReply) {
        sendJson(req, res, 404, { ok: false, error: '当前没有可重试的未核验回合' });
        return;
      }
      const pending = pendingUnverifiedReply;
      const activeSkillName = stateMachine.state.skill?.skillName || 'tavern-rp-writer';
      const retry = folder.buildRetryInstruction({
        turnNonce: pending.turnNonce,
        missingParts: pending.missingParts,
        skillName: activeSkillName,
      });
      if (!retry) {
        sendJson(req, res, 409, { ok: false, error: '本轮分片核验上下文已过期，请直接重新发送' });
        return;
      }
      pendingUnverifiedReply = null;
      stateMachine.updateFolderState({ lastError: null });
      let autoSent = false;
      let autoSendError = null;
      let baselineCopyCount = 0;
      let targetHwnd = stateMachine.state.dock.targetHwnd;
      if (bridge.isExePresent()) {
        try {
          const preProbe = await bridge.probeUi(targetHwnd);
          baselineCopyCount = Number(preProbe?.matchedCounts?.copy ?? 0);
        } catch {
          baselineCopyCount = 0;
        }
        const sendRes = await bridge.sendText(retry.instruction, targetHwnd);
        autoSent = Boolean(sendRes?.ok);
        if (!sendRes?.ok) {
          autoSendError = sendRes?.error || '自动发送失败';
        } else if (typeof sendRes.copyCountBeforeSubmit === 'number' && Number.isFinite(sendRes.copyCountBeforeSubmit)) {
          baselineCopyCount = Math.max(baselineCopyCount, sendRes.copyCountBeforeSubmit);
        }
      }
      stateMachine.advanceStage(
        'waiting_reply',
        autoSent
          ? `已重发补读指令，等待 ${retry.retryOutFile}`
          : `已生成补读指令，请手动发送至 Gemini 桌面端（等待 ${retry.retryOutFile}）`,
      );
      if (autoSent) {
        startAutoReadback({ turnNonce: pending.turnNonce, targetHwnd, baselineCopyCount, folderFallback: true });
      }
      sendJson(req, res, 200, {
        ok: true,
        autoSent,
        autoSendError,
        retryOutFile: retry.retryOutFile,
        instruction: retry.instruction,
        state: getFullState(),
      });
      return;
    }

    // --- MV3 Chrome/Edge Web Extension Relay ---
    if (method === 'GET' && pathname === '/api/ext/poll') {
      const waitMs = Math.min(20_000, Math.max(0, Number(parsedUrl.searchParams.get('waitMs') || 0)));
      const commands = await bridge.pollExtensionCommands(waitMs);
      sendJson(req, res, 200, { ok: true, commands });
      return;
    }

    if (method === 'POST' && pathname === '/api/ext/event') {
      const body = await readJsonBody(req);
      bridge.recordExtensionHeartbeat(body.meta || { source: body.source || 'web_ext' });
      const eventName = String(body.event || body.type || '').trim();

      if (eventName === 'reply_ready' || eventName === 'latest_reply') {
        const replyText = String(body.text || body.reply || body.markdown || body.replyText || '').trim();
        if (replyText) {
          const out = commitReplyWithGuard({
            replyText,
            turnNonce: body.turnNonce,
            source: 'web_ext',
          });
          sendJson(req, res, out.status, out);
          return;
        }
      } else if (eventName === 'reply_progress') {
        stateMachine.advanceStage('waiting_reply', '网页端正在流式生成中...');
      } else if (eventName === 'desync') {
        stateMachine.setDesync({
          type: body.desyncType || body.reason || 'user_bypassed_companion',
          source: 'web_ext',
          message: body.message || '检测到用户在 Gemini 网页端直接发送了消息，状态可能已不同步。',
          replyPreview: body.replyPreview || null,
          rawReply: body.rawReply || null,
        });
      } else if (eventName === 'auth_or_check_required') {
        const msg = body.message || 'Gemini 网页端需要登录、安全验证或显示错误横幅，已立即暂停自动操作。';
        stateMachine.advanceStage('error', msg, msg);
        broadcastSse('desync', {
          type: 'auth_or_check_required',
          source: 'web_ext',
          message: msg,
        });
      } else if (eventName === 'probe_result' || eventName === 'test_check') {
        lastExtProbe = { ...body, event: eventName, checkedAt: new Date().toISOString() };
        broadcastSse('mode_c_state', getFullState());
      } else if (eventName === 'reply_canceled') {
        const msg = body.message || body.reason || 'MV3 网页扩展已取消当前生成';
        stateMachine.cancelActiveTurn(msg);
      } else if (eventName === 'reply_error' || eventName === 'command_error' || eventName === 'error') {
        const msg = body.error || body.message || 'MV3 网页扩展报告错误';
        stateMachine.advanceStage('error', msg, msg);
      }

      sendJson(req, res, 200, { ok: true, received: eventName || 'heartbeat' });
      return;
    }

    // --- Read-Only Import from Original AGY Plugin Data ---
    if (method === 'GET' && pathname === '/api/mode-c/agy-import-available') {
      const sourceDir = config.agySourceDataDir || DEFAULT_AGY_SOURCE_DATA_DIR;
      sendJson(req, res, 200, { ok: true, ...checkAgyImportAvailable(sourceDir) });
      return;
    }

    if (method === 'POST' && pathname === '/api/mode-c/import-from-agy') {
      const body = await readJsonBody(req);
      const sourceDir =
        typeof body.sourceDir === 'string' && body.sourceDir.trim()
          ? body.sourceDir.trim()
          : config.agySourceDataDir || DEFAULT_AGY_SOURCE_DATA_DIR;
      stateMachine.createBackup('pre-import-agy');
      const result = tavern.importFromAgyReadOnly(sourceDir);
      if (!result.ok) {
        sendJson(req, res, 404, result);
        return;
      }
      stateMachine.setEstimatedTokens(tavern.estimateCurrentConversationTokens());
      broadcastSse('story_updated', {
        source: 'agy_import',
        storyRevision: tavern.getStoryRevision().revision,
        floorCount: tavern.getStoryRevision().floorCount,
      });
      broadcastSse('mode_c_state', getFullState());
      sendJson(req, res, 200, { ...result, state: getFullState() });
      return;
    }

    // --- Skill Presets & Export Center ---
    if (method === 'GET' && pathname === '/api/skill/presets') {
      const { staticBlocks, presetName } = tavern.getStaticBlocksForSkill();
      sendJson(req, res, 200, {
        ok: true,
        builtinPresets: BUILTIN_WRITING_PRESETS,
        tavernStaticBlocks: staticBlocks.map((b) => ({
          id: b.id,
          title: b.title,
          role: b.role,
          charLength: b.content.length,
        })),
        activePresetName: presetName,
        status: computeCurrentSkillStatus(),
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/skill/status') {
      sendJson(req, res, 200, { ok: true, ...computeCurrentSkillStatus() });
      return;
    }

    if (method === 'POST' && pathname === '/api/skill/export') {
      const body = await readJsonBody(req);
      const { staticBlocks } = tavern.getStaticBlocksForSkill();
      const selectedPresetIds = Array.isArray(body.selectedPresetIds)
        ? body.selectedPresetIds.map(String)
        : stateMachine.state.skill.selectedPresetIds?.length
          ? stateMachine.state.skill.selectedPresetIds
          : defaultSelectedPresetIds();
      const includeFolderProtocol = Boolean(body.includeFolderProtocol);
      const includeMvuContract = body.includeMvuContract !== false;
      const customNotes = String(body.customNotes || '');
      const skillName = String(body.skillName || stateMachine.state.skill.skillName || 'tavern-rp-writer');
      const skillDescription =
        typeof body.skillDescription === 'string' && body.skillDescription.trim()
          ? body.skillDescription.trim()
          : undefined;

      const pkg = buildSkillPackage({
        skillName,
        ...(skillDescription ? { skillDescription } : {}),
        selectedPresetIds,
        staticBlocks: body.includeTavernStaticBlocks === true ? staticBlocks : [],
        includeFolderProtocol,
        includeMvuContract,
        customNotes,
      });

      stateMachine.updateSkillState({
        skillName,
        selectedPresetIds,
        includeFolderProtocol,
        includeMvuContract,
        customNotes,
        lastExportedHash: pkg.skillHash,
        lastExportedAt: new Date().toISOString(),
      });

      if (parsedUrl.searchParams.get('format') === 'json') {
        sendJson(req, res, 200, {
          ok: true,
          skillHash: pkg.skillHash,
          stats: pkg.stats,
          fileList: pkg.files.map((f) => f.path),
          status: computeCurrentSkillStatus(),
        });
        return;
      }

      applyCorsHeaders(req, res);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${skillName.replace(/[^a-z0-9-]/gi, '-')}.zip"`);
      res.setHeader('X-Skill-Hash', pkg.skillHash);
      res.setHeader('X-Skill-Files', String(pkg.stats.fileCount));
      res.setHeader('Cache-Control', 'no-store');
      res.end(pkg.zipBuffer);
      return;
    }

    if (method === 'POST' && pathname === '/api/skill/export-folder') {
      const body = await readJsonBody(req);
      const { staticBlocks } = tavern.getStaticBlocksForSkill();
      const selectedPresetIds = Array.isArray(body.selectedPresetIds)
        ? body.selectedPresetIds.map(String)
        : stateMachine.state.skill.selectedPresetIds?.length
          ? stateMachine.state.skill.selectedPresetIds
          : defaultSelectedPresetIds();
      const includeFolderProtocol = Boolean(body.includeFolderProtocol);
      const includeMvuContract = body.includeMvuContract !== false;
      const customNotes = String(body.customNotes || '');
      const skillName = normalizeSkillName(body.skillName || stateMachine.state.skill.skillName || 'tavern-rp-writer');
      const skillDescription =
        typeof body.skillDescription === 'string' && body.skillDescription.trim()
          ? body.skillDescription.trim()
          : undefined;

      const pkg = buildSkillPackage({
        skillName,
        ...(skillDescription ? { skillDescription } : {}),
        selectedPresetIds,
        staticBlocks: body.includeTavernStaticBlocks === true ? staticBlocks : [],
        includeFolderProtocol,
        includeMvuContract,
        customNotes,
      });

      const outBase = config.generatedSkillsDir || GENERATED_SKILLS_DIR;
      const folderPath = path.join(outBase, skillName);
      const singleDir = path.join(outBase, `${skillName}-single`);
      const singleMdPath = path.join(singleDir, 'SKILL.md');
      const zipPath = path.join(outBase, `${skillName}.zip`);

      // Wipe stale folder (removes any old nested references/presets/ dirs!)
      fs.rmSync(folderPath, { recursive: true, force: true });
      fs.mkdirSync(folderPath, { recursive: true });
      for (const file of pkg.files) {
        const rel = file.path.replace(/^\/+/, '');
        const dest = path.resolve(folderPath, rel);
        if (!dest.startsWith(path.resolve(folderPath) + path.sep)) continue;
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, file.content, 'utf8');
      }

      fs.mkdirSync(singleDir, { recursive: true });
      const singleContent =
        typeof pkg.singleSkillMd === 'string'
          ? pkg.singleSkillMd
          : buildSingleSkillMd({
              skillName,
              ...(skillDescription ? { skillDescription } : {}),
              selectedPresetIds,
              staticBlocks: body.includeTavernStaticBlocks === true ? staticBlocks : [],
              includeFolderProtocol,
              includeMvuContract,
              customNotes,
            });
      fs.writeFileSync(singleMdPath, singleContent, 'utf8');
      fs.writeFileSync(zipPath, pkg.zipBuffer);

      stateMachine.updateSkillState({
        skillName,
        selectedPresetIds,
        includeFolderProtocol,
        includeMvuContract,
        customNotes,
        lastExportedHash: pkg.skillHash,
        lastExportedAt: new Date().toISOString(),
      });

      sendJson(req, res, 200, {
        ok: true,
        skillName,
        folderPath,
        singleMdPath,
        zipPath,
        skillHash: pkg.skillHash,
        stats: pkg.stats,
        fileList: pkg.files.map((f) => f.path),
        status: computeCurrentSkillStatus(),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/skill/open-folder') {
      const body = await readJsonBody(req);
      const outBase = path.resolve(config.generatedSkillsDir || GENERATED_SKILLS_DIR);
      fs.mkdirSync(outBase, { recursive: true });
      const requested =
        typeof body.folderPath === 'string' && body.folderPath.trim()
          ? path.resolve(body.folderPath.trim())
          : path.join(outBase, normalizeSkillName(stateMachine.state.skill.skillName || 'tavern-rp-writer'));

      if (requested !== outBase && !requested.startsWith(outBase + path.sep)) {
        sendJson(req, res, 403, { ok: false, error: '只允许打开 generated-skills 目录内的路径' });
        return;
      }
      const target = fs.existsSync(requested) ? requested : outBase;
      if (process.platform === 'win32') {
        const args = fs.existsSync(requested) && requested !== outBase ? [`/select,${target}`] : [target];
        const child = spawn('explorer.exe', args, { detached: true, stdio: 'ignore' });
        child.unref();
      }
      sendJson(req, res, 200, { ok: true, openedPath: target });
      return;
    }

    if (method === 'POST' && pathname === '/api/skill/export-single') {
      const body = await readJsonBody(req);
      const { staticBlocks } = tavern.getStaticBlocksForSkill();
      const selectedPresetIds = Array.isArray(body.selectedPresetIds)
        ? body.selectedPresetIds.map(String)
        : stateMachine.state.skill.selectedPresetIds?.length
          ? stateMachine.state.skill.selectedPresetIds
          : defaultSelectedPresetIds();
      const includeFolderProtocol = Boolean(body.includeFolderProtocol);
      const includeMvuContract = body.includeMvuContract !== false;
      const customNotes = String(body.customNotes || '');
      const skillName = normalizeSkillName(body.skillName || stateMachine.state.skill.skillName || 'tavern-rp-writer');
      const skillDescription =
        typeof body.skillDescription === 'string' && body.skillDescription.trim()
          ? body.skillDescription.trim()
          : undefined;

      const singleMd = buildSingleSkillMd({
        skillName,
        ...(skillDescription ? { skillDescription } : {}),
        selectedPresetIds,
        staticBlocks: body.includeTavernStaticBlocks === true ? staticBlocks : [],
        includeFolderProtocol,
        includeMvuContract,
        customNotes,
      });
      const skillHash = computeSkillHash({
        selectedPresetIds,
        staticBlocks: body.includeTavernStaticBlocks === true ? staticBlocks : [],
        includeFolderProtocol,
        includeMvuContract,
        customNotes,
      });

      stateMachine.updateSkillState({
        skillName,
        selectedPresetIds,
        includeFolderProtocol,
        includeMvuContract,
        customNotes,
        lastExportedHash: skillHash,
        lastExportedAt: new Date().toISOString(),
      });

      applyCorsHeaders(req, res);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="SKILL.md"');
      res.setHeader('X-Skill-Hash', skillHash);
      res.setHeader('Cache-Control', 'no-store');
      res.end(singleMd);
      return;
    }

    sendJson(req, res, 404, { error: `Not found: ${method} ${pathname}` });
  }

  async function start() {
    server = http.createServer((req, res) => {
      void handleRequest(req, res).catch((err) => {
        if (!res.headersSent) {
          sendJson(req, res, err.statusCode || 500, { error: err.message || String(err) });
        } else {
          try {
            res.end();
          } catch {
            // ignore
          }
        }
      });
    });

    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(config.port, config.host, () => {
        const addr = server.address();
        actualPort = addr && typeof addr === 'object' ? addr.port : config.port;
        resolve();
      });
    });

    await tavern.attachCompanionWeb({
      loadAppHtml: () => loadHostHtml(false),
      loadIconSvg: () => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#f5f2eb"/><text x="32" y="42" text-anchor="middle" font-size="30" fill="#7f7464" font-family="Georgia,serif">T</text></svg>',
      runtimeVersion: config.version,
    });

    if (companionInboxTimer) clearInterval(companionInboxTimer);
    companionInboxTimer = setInterval(() => {
      const cw = tavern.companionWeb;
      if (!cw) return;
      cw.recordDesktopRelayHeartbeat();
      if (companionDispatchBusy || stateMachine.isBusy()) return;
      const next = cw.popNextPendingInput();
      if (!next || !next.text) return;
      if (stateMachine.state.inFlightTurn) {
        // Auto-clear stale WAL-recovered or errored turn remnant so mobile companion never deadlocks
        stateMachine.cancelActiveTurn('手机伴侣发起新回合，自动复位旧异常状态');
      }
      companionDispatchBusy = true;
      void dispatchSend({
        text: next.text,
        mode: stateMachine.state.mode || 'rp',
        trigger: 'companion',
      })
        .then((res) => {
          const bridgeAutoFailed =
            res &&
            res.ok &&
            res.transport === 'desktop_folder' &&
            bridge.isExePresent() &&
            res.autoSent === false;
          if (bridgeAutoFailed) {
            const failedNonce = stateMachine.state.inFlightTurn?.turnNonce || next.id;
            stateMachine.cancelActiveTurn('手机伴侣自动发送至 Gemini 桌面端失败，已复位');
            const errReason = res.autoSendError || '未能自动发送到 Gemini 桌面端，请确认 Gemini 窗口状态后重试。';
            cw.reportDesktopSendOutcome(next.id, false, errReason);
            void notifier.notifyTurnError({
              turnNonce: failedNonce,
              trigger: 'companion',
              reason: errReason,
              cardName: tavern.getActiveCard()?.name || null,
              companionStatus: tavern.getCompanionWebStatus(),
            });
          } else if (res && res.ok) {
            cw.reportDesktopSendOutcome(next.id, true);
          } else {
            const errReason = res?.error || '电脑端发起演绎失败';
            cw.reportDesktopSendOutcome(next.id, false, errReason);
            void notifier.notifyTurnError({
              turnNonce: stateMachine.state.inFlightTurn?.turnNonce || next.id,
              trigger: 'companion',
              reason: errReason,
              cardName: tavern.getActiveCard()?.name || null,
              companionStatus: tavern.getCompanionWebStatus(),
            });
          }
        })
        .catch((err) => {
          cw.reportDesktopSendOutcome(next.id, false, err?.message || String(err));
        })
        .finally(() => {
          companionDispatchBusy = false;
        });
    }, 1200);
    companionInboxTimer.unref?.();

    const url = `http://${config.host}:${actualPort}`;
    const appUrl = `${url}/#token=${config.token}`;
    return { url, appUrl, port: actualPort, token: config.token, dataDir: config.dataDir };
  }

  async function stop() {
    if (companionInboxTimer) {
      clearInterval(companionInboxTimer);
      companionInboxTimer = null;
    }
    stopAutoReadback();
    await tavern.stopCompanionWeb();
    folder.stop();
    bridge.stop();
    for (const res of sseClients) {
      try {
        res.end();
      } catch {
        // ignore
      }
    }
    sseClients.clear();
    if (!server) return;
    await new Promise((resolve) => server.close(() => resolve()));
    server = null;
  }

  return {
    config,
    stateMachine,
    tavern,
    folder,
    bridge,
    notifier,
    start,
    stop,
    getFullState,
    commitReplyWithGuard,
    dispatchSend,
  };
}

// CLI entrypoint
const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const daemon = await createModeCDaemon();
  const info = await daemon.start();
  console.log(`[Tavern-Gemini-Desktop Mode C Daemon v${daemon.config.version}]`);
  console.log(`Listening: ${info.url}`);
  console.log(`App URL:   ${info.appUrl}`);
  console.log(`Token:     ${info.token}`);
  console.log(`Data Dir:  ${info.dataDir}`);
  if (daemon.config.cloudSyncWarning) {
    console.warn(`[WARNING] ${daemon.config.cloudSyncWarning}`);
  }
  if (daemon.stateMachine.recoveredStaleTurn) {
    console.warn(`[WAL] Recovered stale in-flight turn: ${daemon.stateMachine.recoveredStaleTurn.turnNonce}`);
  }
  const shutdown = async () => {
    await daemon.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
