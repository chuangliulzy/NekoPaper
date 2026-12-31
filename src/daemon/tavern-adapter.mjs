import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { TAVERN_VENDOR_DIST_ROOT } from './config.mjs';

const DEFAULT_MODE_C_COMPANION_PORT = 19877;
const FORBIDDEN_MODE_C_COMPANION_PORTS = new Set([18765, 19876]);

const DEFAULT_SESSION_ID = 'default';
const SESSION_STATE_BOUND_VERSION = 2;
const MAX_PENDING_UPLOADS = 16;
const MAX_UPLOAD_TOTAL_BYTES = 64 * 1024 * 1024;
const UPLOAD_TTL_MS = 10 * 60_000;
const CARD_AVATAR_RESPONSE_BUDGET = 2 * 1024 * 1024;

export const DEFAULT_AGY_SOURCE_DATA_DIR = path.join(
  os.homedir(),
  '.gemini',
  'antigravity',
  'plugin_data',
  'tavern-in-agy',
);

/**
 * Load compiled core modules from NekoPaper's standalone vendor/tavern-dist/core/.
 * Hard isolation: zero runtime dependency on external directories; runtime storage
 * always points to Tavern-Gemini-Desktop/data/tavern/.
 */
async function loadCoreModules() {
  const distCore = path.join(TAVERN_VENDOR_DIST_ROOT, 'core');
  const imp = (file) => import(pathToFileURL(path.join(distCore, file)).href);

  const [
    storageMod,
    storyLogMod,
    mvuMod,
    mvuDataMod,
    regexMod,
    regexParserMod,
    memoryMod,
    cardParserMod,
    presetParserMod,
    lorebookMod,
    worldInfoMod,
    macroMod,
    personasMod,
    helperMod,
    compatMod,
    stChatMod,
    bopomofoMod,
    paddingMod,
    rewriteMod,
    tableDbEngineMod,
    tableDbTemplateMod,
    chunkerMod,
    typesMod,
  ] = await Promise.all([
    imp('storage.js'),
    imp('story-log.js'),
    imp('mvu-engine.js'),
    imp('mvu-data.js'),
    imp('regex-engine.js'),
    imp('regex-parser.js'),
    imp('memory-engine.js'),
    imp('card-parser.js'),
    imp('preset-parser.js'),
    imp('lorebook-engine.js'),
    imp('world-info.js'),
    imp('macro-engine.js'),
    imp('user-personas.js'),
    imp('helper-scripts.js'),
    imp('tavern-helper-compat.js'),
    imp('st-chat-importer.js'),
    imp('bopomofo-filter.js'),
    imp('prompt-padding.js'),
    imp('rewrite-engine.js'),
    imp('table-db-engine.js'),
    imp('table-db-template.js'),
    imp('mcp-response-chunker.js'),
    imp('types.js'),
  ]);

  return {
    TavernStorage: storageMod.TavernStorage,
    StoryLogStore: storyLogMod.StoryLogStore,
    resolveStoryKey: storyLogMod.resolveStoryKey,
    storyTurnText: storyLogMod.storyTurnText,
    estimateContextTokens: storyLogMod.estimateContextTokens,
    applyMvuUpdates: mvuMod.applyMvuUpdates,
    computeMvuBlockSignature: mvuMod.computeMvuBlockSignature,
    extractInitVarFromLorebooks: mvuMod.extractInitVarFromLorebooks,
    extractInitVarFromText: mvuMod.extractInitVarFromText,
    mergeInitVarDefaults: mvuMod.mergeInitVarDefaults,
    readableMvuData: mvuDataMod.readableMvuData,
    applyRegexScripts: regexMod.applyRegexScripts,
    closeDanglingCotTags: regexMod.closeDanglingCotTags,
    resolveRegexScripts: regexMod.resolveRegexScripts,
    stripPromptOptionBlocks: regexMod.stripPromptOptionBlocks,
    isRegexSection: regexParserMod.isRegexSection,
    parseRegexImportJson: regexParserMod.parseRegexImportJson,
    extractMemorySummary: memoryMod.extractMemorySummary,
    stripMemorySummaryTags: memoryMod.stripMemorySummaryTags,
    buildFallbackSummary: memoryMod.buildFallbackSummary,
    countStoryFloors: memoryMod.countStoryFloors,
    resolveMemoryPluginConfig: memoryMod.resolveMemoryPluginConfig,
    splitTurnsByRecentFloors: memoryMod.splitTurnsByRecentFloors,
    parseCharacterCardJson: cardParserMod.parseCharacterCardJson,
    parseCharacterCardPng: cardParserMod.parseCharacterCardPng,
    parsePresetJson: presetParserMod.parsePresetJson,
    parseLorebookJson: lorebookMod.parseLorebookJson,
    scanLorebooks: lorebookMod.scanLorebooks,
    LORE_SCAN_RECENT_TURNS: lorebookMod.LORE_SCAN_RECENT_TURNS,
    applyNativeWorldInfo: worldInfoMod.applyNativeWorldInfo,
    nativeWorldInfo: worldInfoMod.nativeWorldInfo,
    nativeWorldInfoEntry: worldInfoMod.nativeWorldInfoEntry,
    worldInfoEntryKey: worldInfoMod.worldInfoEntryKey,
    worldInfoRevision: worldInfoMod.worldInfoRevision,
    evaluateMacros: macroMod.evaluateMacros,
    readUserPersonas: personasMod.readUserPersonas,
    personaRevision: personasMod.personaRevision,
    changeUserPersona: personasMod.changeUserPersona,
    withHelperScriptIds: helperMod.withHelperScriptIds,
    toTavernRegex: compatMod.toTavernRegex,
    fromTavernRegex: compatMod.fromTavernRegex,
    parseHelperScriptImportJson: compatMod.parseHelperScriptImportJson,
    parseSillyTavernChatJsonl: stChatMod.parseSillyTavernChatJsonl,
    filterSensitiveWordsToBopomofo: bopomofoMod.filterSensitiveWordsToBopomofo,
    resolveSensitiveWordFilterConfig: bopomofoMod.resolveSensitiveWordFilterConfig,
    buildPromptPaddingBlock: paddingMod.buildPromptPaddingBlock,
    resolvePromptPaddingConfig: paddingMod.resolvePromptPaddingConfig,
    normalizeRewriteDocument: rewriteMod.normalizeRewriteDocument,
    summarizeRewriteDocument: rewriteMod.summarizeRewriteDocument,
    createStoryTableDatabaseState: tableDbEngineMod.createStoryTableDatabaseState,
    parseShujukuTemplateJson: tableDbTemplateMod.parseShujukuTemplateJson,
    exportShujukuTemplateObject: tableDbTemplateMod.exportShujukuTemplateObject,
    resolveEffectiveTableTemplate: tableDbTemplateMod.resolveEffectiveTableTemplate,
    sliceBootstrapStoryTurns: chunkerMod.sliceBootstrapStoryTurns,
    MCP_REQUEST_CHUNK_ACTION: chunkerMod.MCP_REQUEST_CHUNK_ACTION,
    isChunkedRequestEnvelope: chunkerMod.isChunkedRequestEnvelope,
    McpRequestReassembler: chunkerMod.McpRequestReassembler,
    createDefaultConfig: typesMod.createDefaultConfig,
    createDefaultState: typesMod.createDefaultState,
    resolveTableDatabaseConfig: typesMod.resolveTableDatabaseConfig,
    resolvePeriodicAnalyzerConfig: typesMod.resolvePeriodicAnalyzerConfig,
    resolveCompanionWebConfig: typesMod.resolveCompanionWebConfig,
    CompanionWebManager: (await import(pathToFileURL(path.join(TAVERN_VENDOR_DIST_ROOT, 'agy', 'companion-web.js')).href)).CompanionWebManager,
  };
}

let cachedCorePromise = null;
function getCore() {
  if (!cachedCorePromise) {
    cachedCorePromise = loadCoreModules();
  }
  return cachedCorePromise;
}

function summarizeRegexScript(r, index, isSection = false) {
  return {
    index,
    id: r.id,
    scriptName: r.scriptName,
    disabled: Boolean(r.disabled),
    markdownOnly: Boolean(r.markdownOnly),
    promptOnly: Boolean(r.promptOnly),
    runOnEdit: Boolean(r.runOnEdit),
    placement: r.placement,
    minDepth: r.minDepth ?? null,
    maxDepth: r.maxDepth ?? null,
    isSectionHeader: Boolean(isSection),
  };
}

function helperContentHash(content) {
  return crypto.createHash('sha256').update(String(content ?? '')).digest('hex');
}

function summarizeHelperScript(s, index) {
  const content = String(s?.content ?? '');
  return {
    index,
    id: s.id,
    name: s.name,
    enabled: Boolean(s.enabled),
    button: s.button,
    info: s.info,
    charLength: content.length,
    contentHash: helperContentHash(content),
  };
}

function textHash(text) {
  return crypto.createHash('sha1').update(String(text || '')).digest('hex').slice(0, 12);
}

function extractWaveOptions(text) {
  if (!text || typeof text !== 'string') return [];
  const options = [];
  const blockMatch = /<wave_options>([\s\S]*?)<\/wave_options>/i.exec(text);
  if (!blockMatch) return options;
  const lines = blockMatch[1]
    .trim()
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)、])\s*/, '').trim())
    .filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    const parts = lines[i].split(/[：:]\s*/, 2);
    if (parts.length === 2 && parts[0].length <= 12) {
      options.push({ label: parts[0].trim(), category: parts[0].trim(), text: parts[1].trim() });
    } else {
      options.push({ label: `选项 ${i + 1}`, category: '行动', text: lines[i] });
    }
  }
  return options;
}

function isHtmlBeautifyRegex(replaceString) {
  return typeof replaceString === 'string' && /<!doctype|<html|<style|<div\b[^>]*style=/i.test(replaceString);
}

function countJsonFiles(dir) {
  try {
    if (!fs.existsSync(dir)) return 0;
    return fs.readdirSync(dir).filter((f) => !f.startsWith('.') && /\.(json|jsonl|png)$/i.test(f)).length;
  } catch {
    return 0;
  }
}

function copyDirReadOnly(srcDir, dstDir) {
  if (!fs.existsSync(srcDir)) return 0;
  fs.mkdirSync(dstDir, { recursive: true });
  let copied = 0;
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copied += copyDirReadOnly(srcPath, dstPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
      copied += 1;
    }
  }
  return copied;
}

function worldbookPage(serialized, offset = 0, expectedRevision) {
  if (expectedRevision !== undefined && expectedRevision !== serialized.revision) {
    throw new Error('读取期间世界书已变更，请重新读取');
  }
  const start = Math.max(0, Number(offset) || 0);
  const next = Math.min(start + 96 * 1024, serialized.json.length);
  return {
    found: true,
    revision: serialized.revision,
    chunk: serialized.json.slice(start, next),
    next: next < serialized.json.length ? next : null,
  };
}

function sanitizeJsonSafe(raw) {
  if (typeof raw === 'string') return JSON.parse(raw);
  return raw;
}

/**
 * Check whether original Antigravity plugin_data exists for strictly read-only import.
 */
export function checkAgyImportAvailable(sourceDir = DEFAULT_AGY_SOURCE_DATA_DIR) {
  const resolved = path.resolve(sourceDir);
  if (!fs.existsSync(resolved)) {
    return { available: false, sourceDir: resolved, counts: { cards: 0, presets: 0, lorebooks: 0, stories: 0 } };
  }
  const counts = {
    cards: countJsonFiles(path.join(resolved, 'cards')),
    presets: countJsonFiles(path.join(resolved, 'presets')),
    lorebooks: countJsonFiles(path.join(resolved, 'lorebooks')),
    stories: countJsonFiles(path.join(resolved, 'stories')),
  };
  const available = counts.cards > 0 || counts.presets > 0 || counts.lorebooks > 0 || counts.stories > 0;
  return { available, sourceDir: resolved, counts };
}

/**
 * Standalone NekoPaper adapter wrapping vendor/tavern-dist/core/.
 * Guarantees 100% separate data storage inside Tavern-Gemini-Desktop/data/tavern/.
 */
export class TavernAdapter {
  constructor({ tavernDataDir }) {
    this.tavernDataDir = path.resolve(tavernDataDir);
    this.core = null;
    this.storage = null;
    this.storyLog = null;
    this.stagedSubmissions = new Map();
    this.canceledSubmissions = new Set();
    this.pendingUploads = new Map();
    this.companionWeb = null;
    this.mobileNotifier = null;
    this.requestReassembler = null;
  }

  attachMobileNotifier(notifier) {
    this.mobileNotifier = notifier || null;
  }

  _normalizeModeCCompanionConfig(raw) {
    const base = this.core.resolveCompanionWebConfig(raw);
    const port =
      Number.isInteger(base.port) &&
      base.port >= 1024 &&
      base.port <= 65535 &&
      !FORBIDDEN_MODE_C_COMPANION_PORTS.has(base.port)
        ? base.port
        : DEFAULT_MODE_C_COMPANION_PORT;
    return {
      ...base,
      port,
      // Keep Mode C isolated from AGY public tunnel downloads by default
      publicTunnelEnabled: false,
    };
  }

  getCompanionWebStatus() {
    if (this.companionWeb) {
      return {
        ...this.companionWeb.getStatus(),
        modeCRuntime: true,
        isolatedPortDefault: DEFAULT_MODE_C_COMPANION_PORT,
      };
    }
    const cfg = this.storage ? this._normalizeModeCCompanionConfig(this.storage.getConfig().companionWeb) : null;
    return {
      enabled: Boolean(cfg?.enabled),
      running: false,
      bindMode: cfg?.bindMode || 'loopback',
      host: cfg?.bindMode === 'lan' ? '0.0.0.0' : '127.0.0.1',
      port: cfg?.port || DEFAULT_MODE_C_COMPANION_PORT,
      lanUrls: [],
      localUrl: `http://127.0.0.1:${cfg?.port || DEFAULT_MODE_C_COMPANION_PORT}`,
      pairUrl: null,
      pairCode: null,
      qrSvg: null,
      connectedClients: 0,
      desktopRelayOnline: true,
      publicTunnelEnabled: false,
      tunnelState: 'stopped',
      tunnelUrl: null,
      tunnelBinaryReady: false,
      modeCRuntime: true,
      isolatedPortDefault: DEFAULT_MODE_C_COMPANION_PORT,
    };
  }

  async attachCompanionWeb({ loadAppHtml, loadIconSvg, runtimeVersion = '0.1.0' }) {
    this._ensureInit();
    if (this.companionWeb) return this.getCompanionWebStatus();
    this.companionWeb = new this.core.CompanionWebManager({
      storage: this.storage,
      getRuntimeVersion: () => runtimeVersion,
      loadAppHtml,
      loadIconSvg,
      dispatchAppAction: async (action, params) => this.handleAppAction(action, params),
      getStoryRevision: () => String(this.getStoryRevision().revision || '0'),
    });
    this.companionWeb.recordDesktopRelayHeartbeat();
    const cfg = this._normalizeModeCCompanionConfig(this.storage.getConfig().companionWeb);
    if (cfg.enabled) {
      await this.companionWeb.syncFromConfig(cfg);
    }
    return this.getCompanionWebStatus();
  }

  async stopCompanionWeb() {
    if (!this.companionWeb) return;
    await this.companionWeb.stop();
    this.companionWeb = null;
  }

  async init() {
    if (this.storage) return this;
    this.core = await getCore();
    this.storage = new this.core.TavernStorage(this.tavernDataDir);
    this.storyLog = new this.core.StoryLogStore(this.tavernDataDir);
    this.requestReassembler = new this.core.McpRequestReassembler();
    this._ensureSessionSynced();
    return this;
  }

  _ensureInit() {
    if (!this.storage || !this.core) {
      throw new Error('TavernAdapter is not initialized. Call await adapter.init() first.');
    }
  }

  _resetStorageInstance() {
    this.storage = new this.core.TavernStorage(this.tavernDataDir);
    this.storyLog = new this.core.StoryLogStore(this.tavernDataDir);
  }

  /**
   * Strictly READ-ONLY copy from AGY plugin_data into isolated Tavern-Gemini-Desktop/data/tavern/.
   * NEVER writes, modifies, renames, or deletes anything inside sourceDir.
   */
  importFromAgyReadOnly(sourceDir = DEFAULT_AGY_SOURCE_DATA_DIR) {
    this._ensureInit();
    const resolvedSrc = path.resolve(sourceDir);
    const resolvedDst = path.resolve(this.tavernDataDir);
    if (resolvedSrc.toLowerCase() === resolvedDst.toLowerCase()) {
      throw new Error('源目录与目标隔离目录相同，拒绝导入。');
    }
    if (!fs.existsSync(resolvedSrc)) {
      return { ok: false, error: `未找到原 AGY 数据目录: ${resolvedSrc}` };
    }

    const counts = {
      cards: copyDirReadOnly(path.join(resolvedSrc, 'cards'), path.join(resolvedDst, 'cards')),
      presets: copyDirReadOnly(path.join(resolvedSrc, 'presets'), path.join(resolvedDst, 'presets')),
      lorebooks: copyDirReadOnly(path.join(resolvedSrc, 'lorebooks'), path.join(resolvedDst, 'lorebooks')),
      stories: copyDirReadOnly(path.join(resolvedSrc, 'stories'), path.join(resolvedDst, 'stories')),
      sessions: copyDirReadOnly(path.join(resolvedSrc, 'sessions'), path.join(resolvedDst, 'sessions')),
    };

    // Safely import user-facing config fields (strip AGY-specific daemon/security toggles)
    const srcConfigPath = path.join(resolvedSrc, 'config.json');
    let importedConfig = false;
    if (fs.existsSync(srcConfigPath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(srcConfigPath, 'utf8'));
        if (raw && typeof raw === 'object') {
          const cur = this.storage.getConfig();
          const merged = {
            ...cur,
            activeCardId: raw.activeCardId ?? cur.activeCardId,
            activePresetId: raw.activePresetId ?? cur.activePresetId,
            activeLorebookIds: Array.isArray(raw.activeLorebookIds) ? raw.activeLorebookIds : cur.activeLorebookIds,
            chatLorebookIdsByStoryKey: raw.chatLorebookIdsByStoryKey ?? cur.chatLorebookIdsByStoryKey,
            activeChatSlots: raw.activeChatSlots ?? cur.activeChatSlots,
            activeGreetingIndices: raw.activeGreetingIndices ?? cur.activeGreetingIndices,
            userName: raw.userName ?? cur.userName,
            userPersonas: raw.userPersonas ?? cur.userPersonas,
            activePersonaId: raw.activePersonaId ?? cur.activePersonaId,
            lorebookScanDepth: raw.lorebookScanDepth ?? cur.lorebookScanDepth,
            lorebookTokenBudget: raw.lorebookTokenBudget ?? cur.lorebookTokenBudget,
            uiTheme: raw.uiTheme ?? cur.uiTheme,
          };
          this.storage.saveConfig(merged);
          importedConfig = true;
        }
      } catch {
        // Non-fatal if source config is unreadable
      }
    }

    // Drop stale index caches in destination so TavernStorage rebuilds them cleanly
    for (const idxFile of ['.card-index.json', '.lorebook-index.json']) {
      const p = path.join(resolvedDst, idxFile);
      try {
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {
        // ignore
      }
    }
    this._resetStorageInstance();
    this._syncSessionToStoryKey(this.storage.getConfig());

    return {
      ok: true,
      readOnlySource: true,
      sourceDir: resolvedSrc,
      targetDir: resolvedDst,
      counts,
      importedConfig,
      cardCount: this.storage.listCardSummaries().length,
      presetCount: this.storage.listPresets().length,
      lorebookCount: this.storage.listLorebookSummaries().length,
    };
  }

  getActiveStoryKey(config = this.storage.getConfig()) {
    const cardId = config.activeCardId || 'default';
    const slotId = config.activeChatSlots?.[cardId] || 'default';
    return this.core.resolveStoryKey(cardId, slotId);
  }

  getStoryRevision(config = this.storage.getConfig()) {
    const storyKey = this.getActiveStoryKey(config);
    const turns = this.storyLog.readTurns(storyKey);
    const lastTurn = turns[turns.length - 1];
    const session = this.storage.getSession(DEFAULT_SESSION_ID);
    return {
      key: storyKey,
      floorCount: turns.length,
      revision: textHash(
        `${storyKey}:${turns.length}:${lastTurn?.turnId ?? ''}:${lastTurn?.narrative?.length ?? 0}:${session.state?.updatedAt ?? ''}:${session.storyContextEpoch ?? 0}:${config.activeCardId ?? ''}:${config.activePresetId ?? ''}`,
      ),
    };
  }

  _collectExtraLorebooksForStory(config, card, storyKey) {
    const seen = new Set();
    if (card?.embeddedLorebook?.id) seen.add(card.embeddedLorebook.id);
    const books = [];
    const pushBookById = (id) => {
      if (!id || seen.has(id)) return;
      const book = this.storage.getLorebook(id);
      if (book?.entries?.length) {
        seen.add(book.id);
        books.push(book);
      }
    };
    const boundWorldName = typeof card?.customExtensions?.world === 'string'
      ? card.customExtensions.world.trim()
      : '';
    if (boundWorldName) {
      const summaries = this.storage.listLorebookSummaries();
      const matched = summaries.find((b) => b.id === boundWorldName || b.name === boundWorldName);
      if (matched) pushBookById(matched.id);
    }
    const chatBookId = config.chatLorebookIdsByStoryKey?.[storyKey];
    if (chatBookId) pushBookById(chatBookId);
    for (const id of config.activeLorebookIds || []) {
      pushBookById(id);
    }
    return books;
  }

  _resolveCardBaseInitVar(card, userName, greetingIndex = 0, extraLorebooks = []) {
    const books = [...(card.embeddedLorebook ? [card.embeddedLorebook] : []), ...extraLorebooks];
    const fromBooks = this.core.extractInitVarFromLorebooks(books, userName, card.name);
    const allGreetings = [card.firstMessage, ...(card.alternateGreetings ?? [])];
    const clamped = Math.max(0, Math.min(Math.max(0, allGreetings.length - 1), greetingIndex));
    const selectedGreeting = allGreetings[clamped] ?? '';
    const fromGreeting = selectedGreeting
      ? this.core.extractInitVarFromText(selectedGreeting, userName, card.name)
      : null;
    const base =
      fromBooks && fromGreeting
        ? this.core.mergeInitVarDefaults(fromBooks, fromGreeting)
        : (fromBooks ?? fromGreeting ?? {});
    return { base, selectedGreeting };
  }

  _initCardMvuIfEmpty(card, userName, greetingIndex = 0, extraLorebooks = []) {
    const { base, selectedGreeting } = this._resolveCardBaseInitVar(
      card,
      userName,
      greetingIndex,
      extraLorebooks,
    );
    return this.core.applyMvuUpdates(base, selectedGreeting, { userName, charName: card.name }).statData;
  }

  _syncSessionToStoryKey(
    config = this.storage.getConfig(),
    storyKey = this.getActiveStoryKey(config),
    options = {},
  ) {
    const session = this.storage.getSession(DEFAULT_SESSION_ID);
    const turns = this.storyLog.readTurns(storyKey);
    if (options.clearOpeningCache && session.openingStatDataByStoryKey && storyKey in session.openingStatDataByStoryKey) {
      delete session.openingStatDataByStoryKey[storyKey];
    }
    const lastTurn = turns[turns.length - 1];
    const lastState = [...turns].reverse().find((t) => t.statsSnapshot)?.statsSnapshot;
    const latestTurnSummary =
      [...turns]
        .reverse()
        .find((t) => typeof t.memorySummary === 'string' && t.memorySummary.trim())
        ?.memorySummary.trim() || '';
    const lastTurnWithStat = [...turns]
      .reverse()
      .find((t) => t.statData && (t.statDataReplaced || Object.keys(t.statData).length > 0));

    if (lastTurnWithStat?.statData) {
      session.statData = lastTurnWithStat.statData;
      if (config.activeCardId && !lastTurnWithStat.statDataReplaced) {
        const card = this.storage.getCard(config.activeCardId);
        if (card) {
          const greetingIdx = config.activeGreetingIndices?.[storyKey] ?? 0;
          const extraLorebooks = this._collectExtraLorebooksForStory(config, card, storyKey);
          const { base } = this._resolveCardBaseInitVar(card, config.userName || 'User', greetingIdx, extraLorebooks);
          if (Object.keys(base).some((k) => !(k in (session.statData ?? {})))) {
            session.statData = this.core.mergeInitVarDefaults(base, session.statData ?? {});
          }
        }
      }
    } else if (config.activeCardId) {
      const card = this.storage.getCard(config.activeCardId);
      const allGreetingsLen = card ? 1 + (card.alternateGreetings?.length ?? 0) : 1;
      const greetingIdx = Math.max(
        0,
        Math.min(Math.max(0, allGreetingsLen - 1), config.activeGreetingIndices?.[storyKey] ?? 0),
      );
      const cachedOpening =
        !options.clearOpeningCache && turns.length === 0
          ? session.openingStatDataByStoryKey?.[storyKey]
          : undefined;
      if (
        cachedOpening &&
        cachedOpening.greetingIndex === greetingIdx &&
        cachedOpening.statData &&
        typeof cachedOpening.statData === 'object'
      ) {
        session.statData = cachedOpening.statData;
      } else if (card) {
        const extraLorebooks = this._collectExtraLorebooksForStory(config, card, storyKey);
        session.statData = this._initCardMvuIfEmpty(card, config.userName || 'User', greetingIdx, extraLorebooks);
      } else {
        session.statData = {};
      }
    } else {
      session.statData = {};
    }

    session.statDataStoryKey = storyKey;
    session.state = {
      ...this.core.createDefaultState(),
      ...(lastState || {}),
      summary: latestTurnSummary,
    };
    session.sessionStateBoundVersion = SESSION_STATE_BOUND_VERSION;
    session.latestOptions = lastTurn?.options ?? [];
    session.turnCount = turns.length;
    session.storyContextEpoch = (session.storyContextEpoch ?? 0) + 1;
    this.storage.saveSession(session);
    return session;
  }

  _ensureSessionSynced(config = this.storage.getConfig()) {
    const storyKey = this.getActiveStoryKey(config);
    const session = this.storage.getSession(DEFAULT_SESSION_ID);
    if (
      session.statDataStoryKey !== storyKey ||
      session.sessionStateBoundVersion !== SESSION_STATE_BOUND_VERSION
    ) {
      return this._syncSessionToStoryKey(config, storyKey);
    }
    return session;
  }

  getActiveCard(config = this.storage.getConfig()) {
    if (!config.activeCardId) return null;
    return this.storage.getCard(config.activeCardId) ?? null;
  }

  getActivePreset(config = this.storage.getConfig()) {
    if (!config.activePresetId) return null;
    return this.storage.listPresets().find((p) => p.id === config.activePresetId) ?? null;
  }

  estimateCurrentConversationTokens() {
    this._ensureInit();
    const config = this.storage.getConfig();
    const storyKey = this.getActiveStoryKey(config);
    const turns = this.storyLog.readTurns(storyKey);
    const activeCard = this.getActiveCard(config);
    const activePreset = this.getActivePreset(config);
    const baseParts = [
      activeCard?.description || '',
      activeCard?.personality || '',
      activeCard?.scenario || '',
      ...(activePreset?.prompts || []).filter((p) => p.enabled && !p.marker).map((p) => p.content || ''),
    ];
    let total = this.core.estimateContextTokens(baseParts.join('\n'));
    for (const t of turns) {
      total += this.core.estimateContextTokens(`${t.userMessage || ''}\n${t.narrative || ''}`);
    }
    return total;
  }

  _cleanupUploads() {
    const now = Date.now();
    for (const [id, rec] of this.pendingUploads) {
      if (now - rec.createdAt > UPLOAD_TTL_MS) this.pendingUploads.delete(id);
    }
  }

  _consumeUpload(uploadId) {
    if (!uploadId) return null;
    const rec = this.pendingUploads.get(String(uploadId));
    if (!rec) return null;
    this.pendingUploads.delete(String(uploadId));
    return rec.chunks.join('');
  }

  _resolvePayloadText(params, field = 'jsonText') {
    if (typeof params.uploadId === 'string' && params.uploadId.trim()) {
      const uploaded = this._consumeUpload(params.uploadId.trim());
      if (uploaded === null) throw new Error(`上传分片已过期或不存在: ${params.uploadId}`);
      return uploaded;
    }
    if (typeof params[field] === 'string') return params[field];
    if (typeof params.jsonText === 'string') return params.jsonText;
    if (typeof params.text === 'string') return params.text;
    if (typeof params.json === 'string') return params.json;
    if (params.json && typeof params.json === 'object') return JSON.stringify(params.json);
    if (params.data && typeof params.data === 'object') return JSON.stringify(params.data);
    return null;
  }

  _resolveWorldbookWithOwner(params) {
    const byCardId = params?.embeddedCardId || params?.cardId;
    if (byCardId) {
      const card = this._resolveCard(byCardId);
      if (card?.embeddedLorebook) {
        return { book: card.embeddedLorebook, ownerCard: card };
      }
    }
    const byId = params?.bookId || params?.worldbookId || params?.id;
    const rawName = String(params?.bookName || params?.name || '').trim();
    if (byId) {
      const idStr = String(byId);
      const direct = this.storage.getLorebook(idStr);
      if (direct) return { book: direct, ownerCard: null };
    }
    if (rawName) {
      const byName = this.storage.listLorebooks().find((b) => b.name === rawName || b.id === rawName);
      if (byName) return { book: byName, ownerCard: null };
    }

    // Fallback: search character cards' embedded lorebooks (active card first)
    const cards = this.storage.listCards();
    const activeCardId = this.storage.getConfig().activeCardId;
    const orderedCards = activeCardId
      ? [...cards.filter((c) => c.id === activeCardId), ...cards.filter((c) => c.id !== activeCardId)]
      : cards;
    for (const card of orderedCards) {
      const emb = card?.embeddedLorebook;
      if (!emb) continue;
      if (
        (byId && (emb.id === String(byId) || card.id === String(byId) || `embedded:${card.id}` === String(byId))) ||
        (rawName && (emb.name === rawName || emb.id === rawName || card.name === rawName))
      ) {
        return { book: emb, ownerCard: card };
      }
    }
    return null;
  }

  _resolveWorldbook(params) {
    return this._resolveWorldbookWithOwner(params)?.book ?? null;
  }

  _saveResolvedWorldbook(resolved, nextBook) {
    if (resolved?.ownerCard) {
      resolved.ownerCard.embeddedLorebook = nextBook;
      this.storage.saveCard(resolved.ownerCard);
    } else {
      this.storage.saveLorebook(nextBook);
    }
  }

  _resolvePreset(target) {
    const presets = this.storage.listPresets();
    const cfg = this.storage.getConfig();
    if (!target || target === 'in_use' || target === 'current') {
      return cfg.activePresetId ? presets.find((p) => p.id === cfg.activePresetId) ?? null : null;
    }
    const key = String(target).trim();
    return presets.find((p) => p.id === key || p.name === key) ?? null;
  }

  _resolveCard(target) {
    const cfg = this.storage.getConfig();
    if (!target || target === 'current') {
      return cfg.activeCardId ? this.storage.getCard(cfg.activeCardId) ?? null : null;
    }
    const key = String(target).trim();
    return (
      this.storage.getCard(key) ??
      this.storage.listCards().find((c) => c.name === key || c.avatar === key || `${c.name}.png` === key) ??
      null
    );
  }

  _resolveRegexBucket(scope, params = {}) {
    const s = scope || 'global';
    if (s === 'global') {
      const list = [...this.storage.getGlobalRegexScripts()];
      return {
        scope: 'global',
        list,
        revision: textHash(JSON.stringify(list)),
        save: (next) => this.storage.saveGlobalRegexScripts(next),
      };
    }
    if (s === 'preset') {
      const key = params.targetId || params.presetId || params.targetName || 'in_use';
      const preset = this._resolvePreset(key);
      if (!preset) return null;
      const list = [...(preset.regexScripts || [])];
      return {
        scope: 'preset',
        target: preset,
        list,
        revision: textHash(JSON.stringify(list)),
        save: (next) => {
          preset.regexScripts = next;
          this.storage.savePreset(preset);
        },
      };
    }
    const key = params.targetId || params.cardId || params.targetName || 'current';
    const card = this._resolveCard(key);
    if (!card) return null;
    const list = [...(card.regexScripts || [])];
    return {
      scope: 'card',
      target: card,
      list,
      revision: textHash(JSON.stringify(list)),
      save: (next) => {
        card.regexScripts = next;
        this.storage.saveCard(card);
      },
    };
  }

  _resolveRegexIndex(list, params = {}) {
    if (typeof params.index === 'number' && Number.isInteger(params.index) && params.index >= 0 && params.index < list.length) {
      return params.index;
    }
    const idKey = params.id || params.regexId || params.regex?.id;
    if (idKey) {
      const byId = list.findIndex((r) => r.id === idKey);
      if (byId >= 0) return byId;
    }
    const nameKey = params.name || params.scriptName;
    if (nameKey) {
      const byName = list.findIndex((r) => r.scriptName === nameKey);
      if (byName >= 0) return byName;
    }
    return -1;
  }

  _resolveHelperScriptIndex(scripts, { id, scriptId, index }, withIds) {
    const list = Array.isArray(scripts) ? scripts : [];
    const targetId =
      typeof scriptId === 'string' && scriptId.trim()
        ? scriptId
        : typeof id === 'string' && id.trim()
          ? id
          : undefined;
    const hasIndex = typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < list.length;

    if (targetId !== undefined) {
      if (hasIndex && (list[index]?.id === targetId || withIds?.[index]?.id === targetId)) {
        return index;
      }
      const directIdx = list.findIndex((s) => s && s.id === targetId);
      if (directIdx >= 0) return directIdx;
      if (Array.isArray(withIds)) {
        if (hasIndex && !list[index]?.id && /^script-\d+(?:#\d+)?$/.test(targetId)) {
          return index;
        }
        const synthIdx = withIds.findIndex((s) => s && s.id === targetId);
        if (synthIdx >= 0) return synthIdx;
      }
      return -1;
    }

    return hasIndex ? index : -1;
  }

  _extractScopedVariables(session, storyKey, cardId, presetId, cardVars) {
    const sv = session.scopedVariables || {};
    return {
      global: sv.global || {},
      preset: sv.presetById?.[presetId] || {},
      character: sv.charByCardId?.[cardId] || cardVars || {},
      chat: sv.chatByStoryKey?.[storyKey] || {},
      script: sv.scriptByStoryKey?.[storyKey] || {},
    };
  }

  _getTableDbSnapshot() {
    const cfg = this.storage.getConfig();
    const tdCfg = this.core.resolveTableDatabaseConfig(cfg.tableDatabase);
    const aCfg = this.core.resolvePeriodicAnalyzerConfig(cfg.periodicAnalyzer);
    const storyKey = this.getActiveStoryKey(cfg);
    const state = tdCfg.enabled ? this.storage.getStoryTableDatabase(storyKey) : null;
    const tpl = this.core.resolveEffectiveTableTemplate(tdCfg.customTemplateJson || tdCfg.templateJson);
    const rawSheets = state?.sheets || tpl?.sheets || [];
    const sheets = Array.isArray(rawSheets) ? rawSheets : Object.values(rawSheets || {});
    return {
      config: tdCfg,
      plotPlanner: cfg.plotPlanner || { enabled: false },
      plotPlannerEffectivelyActive: Boolean(cfg.plotPlanner?.enabled && cfg.directorMode !== false),
      directorMode: cfg.directorMode !== false,
      sharedExecutor: aCfg.executor || 'external_api',
      sharedSubagentModel: aCfg.subagentModel || 'flash',
      sharedExternalApi: aCfg.externalApi || {},
      hasExternalApiKey: false,
      storyKey,
      templateName: state?.templateName || tdCfg.customTemplateName || '默认 8 表记忆模板',
      effectiveBoundaryOrdinal: 0,
      hasDataRows: false,
      sheets,
      lastProcessedOrdinalBySheet: state?.lastProcessedOrdinalBySheet || {},
      lockedRowsBySheet: state?.lockedRowsBySheet || {},
      snapshotOrdinals: state?.floorSnapshots
        ? Object.keys(state.floorSnapshots).map(Number).filter(Number.isFinite).sort((a, b) => b - a)
        : [],
      logs: state?.logs || [],
      pendingTableDbJobs: 0,
      enabled: Boolean(tdCfg.enabled),
      modeCRuntime: true,
    };
  }

  _getAnalyzerSnapshot() {
    const cfg = this.storage.getConfig();
    const aCfg = this.core.resolvePeriodicAnalyzerConfig(cfg.periodicAnalyzer);
    const tdCfg = this.core.resolveTableDatabaseConfig(cfg.tableDatabase);
    const storyKey = this.getActiveStoryKey(cfg);
    const state = this.storage.getStoryAnalyzerState(storyKey);
    const book = this.storage.getChatAnalysisLorebook(storyKey);
    const entries = (book?.entries ?? []).map((e) => ({
      uid: e.uid,
      comment: e.comment,
      keys: e.keys,
      constant: e.constant,
      enabled: e.enabled,
      position: e.position,
      depth: e.depth,
      order: e.order,
      content: e.content,
    }));
    return {
      config: aCfg,
      hasExternalApiKey: false,
      hasCardConfig: false,
      tableDbEnabled: Boolean(tdCfg.enabled),
      cardSummaryProvider: '',
      storyKey,
      activePresetId: '',
      presets: [],
      cycleLength: 0,
      currentOrdinal: 0,
      currentPosition: 0,
      pendingQueueCount: 0,
      tasks: [],
      entries,
      entryCount: entries.length,
      lastSnapshot: state?.lastSnapshot || null,
      enabled: Boolean(aCfg.enabled),
      running: false,
      lastAnalyzedFloor: state?.lastAnalyzedFloor ?? 0,
      modeCRuntime: true,
      note: 'Mode C 独立运行时默认不自动调用外部 AGY 后台分析器',
    };
  }

  /**
   * Build the exact BootstrapData shape expected by NekoPaper's dist/ui/index.html.
   */
  buildBootstrapPayload(options = {}) {
    this._ensureInit();
    const { userPersonas: _omitPersonas, ...config } = this.storage.getConfig();
    const cardSummaries = this.storage.listCardSummaries();
    const presets = this.storage.listPresets();
    const globalScripts = this.storage.getGlobalRegexScripts();
    const lorebooks = this.storage.listLorebookSummaries();
    const snapshots = this.storage.listSnapshots();
    const session = this._ensureSessionSynced(config);

    const cardId = config.activeCardId || 'default';
    const configuredSlot = config.activeChatSlots?.[cardId] || 'default';
    const chatSlots = config.activeCardId ? this.storyLog.listSlots(config.activeCardId, configuredSlot) : [];
    const activeChatSlot =
      configuredSlot === 'default' || chatSlots.some((s) => s.slotId === configuredSlot)
        ? configuredSlot
        : 'default';
    const storyKey = this.core.resolveStoryKey(cardId, activeChatSlot);
    const allTurns = this.storyLog.readTurns(storyKey);
    const { keptTurns: bootstrapStoryTurns, earlierTurns: bootstrapEarlierTurns } =
      this.core.sliceBootstrapStoryTurns(allTurns);

    let activeCardObj = config.activeCardId ? this.storage.getCard(config.activeCardId) ?? undefined : undefined;
    if (!activeCardObj && config.activeCardId && cardSummaries.some((s) => s.id === config.activeCardId)) {
      activeCardObj = this.storage.listCards().find((c) => c.id === config.activeCardId);
    }
    const activePresetObj = config.activePresetId ? presets.find((p) => p.id === config.activePresetId) : undefined;
    const globalHelpers = this.storage.getGlobalHelperScripts();
    const presetHelpers = activePresetObj?.tavernHelperScripts ?? [];
    const activeHelpers = this.core.withHelperScriptIds([
      ...globalHelpers,
      ...presetHelpers,
      ...(activeCardObj?.tavernHelperScripts ?? []),
    ]);
    const resolvedAllRegex = this.core.resolveRegexScripts(globalScripts, activePresetObj, activeCardObj);
    const activeDisplayRegexScripts = resolvedAllRegex.filter(
      (r) => !r.disabled && !this.core.isRegexSection(r) && (r.markdownOnly || !r.promptOnly),
    );
    const activeHtmlTemplates = resolvedAllRegex
      .filter((r) => !r.disabled && !this.core.isRegexSection(r) && isHtmlBeautifyRegex(r.replaceString))
      .map((r) => ({ name: r.scriptName || '', findRegex: r.findRegex || '', html: r.replaceString || '' }));
    const htmlTemplatesHash = activeHtmlTemplates.length > 0 ? textHash(JSON.stringify(activeHtmlTemplates)) : '';
    const displayRegexHash = textHash(JSON.stringify(activeDisplayRegexScripts));
    const skipDisplayRegex =
      Boolean(options.knownDisplayRegexHash) && options.knownDisplayRegexHash === displayRegexHash;

    const observed = this.getStoryRevision(config);

    return {
      config,
      cards: cardSummaries.map((summary) => {
        if (!activeCardObj || summary.id !== activeCardObj.id) {
          return {
            id: summary.id,
            name: summary.name,
            description: '',
            personality: '',
            scenario: summary.scenarioPreview,
            firstMessage: '',
            activeGreetingIndex: 0,
            tags: summary.tags,
            avatar: summary.avatar,
            avatarSize: summary.avatarSize,
            hasEmbeddedLorebook: summary.hasEmbeddedLorebook,
            embeddedLorebookName: summary.embeddedLorebookName,
            charWorldbookName: summary.charWorldbookName,
            embeddedLorebookCount: summary.embeddedLorebookCount,
            hasFrontendHtml: summary.hasFrontendHtml,
            hasHelperScripts: summary.hasHelperScripts,
            importedAt: summary.importedAt,
          };
        }
        const c = activeCardObj;
        const avatarSize = c.avatarDataUrl?.length ?? 0;
        const allGreetings = [c.firstMessage, ...(c.alternateGreetings ?? [])];
        const rawGreetingIdx = config.activeGreetingIndices?.[storyKey] ?? 0;
        const activeGreetingIndex = Math.max(0, Math.min(allGreetings.length - 1, rawGreetingIdx));
        return {
          id: c.id,
          name: c.name,
          description: '',
          personality: '',
          scenario: (c.scenario || '').slice(0, 120),
          firstMessage: c.firstMessage || '',
          allGreetings,
          activeGreetingIndex,
          tags: c.tags || [],
          avatar: c.avatar,
          charData: {
            name: c.name,
            description: c.description,
            personality: c.personality,
            scenario: c.scenario,
            first_mes: c.firstMessage,
            tags: c.tags,
          },
          avatarDataUrl: avatarSize <= CARD_AVATAR_RESPONSE_BUDGET ? c.avatarDataUrl : undefined,
          avatarSize,
          hasEmbeddedLorebook: Boolean(c.embeddedLorebook),
          embeddedLorebookName: c.embeddedLorebook?.name,
          charWorldbookName:
            (typeof c.customExtensions?.world === 'string' && c.customExtensions.world) ||
            c.embeddedLorebook?.name,
          embeddedLorebookCount: c.embeddedLorebook?.entries?.length ?? 0,
          embeddedLorebookEntries: (c.embeddedLorebook?.entries ?? []).map((e) => ({
            uid: e.uid,
            entryKey: this.core.worldInfoEntryKey(e),
            comment: e.comment,
            keys: e.keys,
            constant: e.constant,
            enabled: e.enabled,
            order: e.order,
          })),
          hasFrontendHtml: Boolean(c.regexScripts?.some((r) => !r.disabled && isHtmlBeautifyRegex(r.replaceString))),
          hasHelperScripts: Boolean(c.tavernHelperScripts?.some((s) => s.enabled)),
          regexScripts: (c.regexScripts ?? []).map((r, idx) => summarizeRegexScript(r, idx, this.core.isRegexSection(r))),
          regexRevision: textHash(JSON.stringify(c.regexScripts ?? [])),
          helperScripts: activeHelpers.slice(globalHelpers.length + presetHelpers.length).map(summarizeHelperScript),
          importedAt: c.importedAt,
        };
      }),
      presets: presets.map((p) => ({
        id: p.id,
        name: p.name,
        regexCount: p.regexScripts?.length ?? 0,
        samplingMeta: p.samplingMeta,
        prompts: (p.prompts ?? []).map((item) => {
          const content = String(item.content ?? '');
          const hasRandom = content.includes('{{random::');
          const effectiveChars = hasRandom
            ? Math.max(100, Math.round(content.length / 80))
            : content.length;
          return {
            identifier: item.identifier,
            name: item.name,
            role: item.role,
            enabled: item.enabled,
            marker: item.marker,
            isSectionHeader: item.isSectionHeader,
            charLength: effectiveChars,
          };
        }),
        regexScripts: (p.regexScripts ?? []).map((r, idx) => summarizeRegexScript(r, idx, this.core.isRegexSection(r))),
        regexRevision: textHash(JSON.stringify(p.regexScripts ?? [])),
        helperScripts: (p.id === config.activePresetId
          ? activeHelpers.slice(globalHelpers.length, globalHelpers.length + presetHelpers.length)
          : this.core.withHelperScriptIds(p.tavernHelperScripts ?? [])).map(summarizeHelperScript),
        importedAt: p.importedAt,
      })),
      globalRegexScripts: globalScripts.map((r, idx) => summarizeRegexScript(r, idx, this.core.isRegexSection(r))),
      globalRegexRevision: textHash(JSON.stringify(globalScripts)),
      globalHelperScripts: activeHelpers.slice(0, globalHelpers.length).map(summarizeHelperScript),
      activeDisplayRegexScripts: skipDisplayRegex ? undefined : activeDisplayRegexScripts,
      displayRegexHash,
      htmlTemplatesHash,
      lorebooks: lorebooks.map((b) => ({
        id: b.id,
        name: b.name,
        entryCount: b.entryCount,
        constantCount: b.constantCount,
        scanDepth: b.scanDepth,
        tokenBudget: b.tokenBudget,
        importedAt: b.importedAt,
      })),
      snapshots,
      sessionState: session.state,
      statData: this.core.readableMvuData(session.statData ?? {}),
      scopedVariables: this._extractScopedVariables(
        session,
        storyKey,
        cardId,
        config.activePresetId || 'default',
        activeCardObj?.tavernHelperVariables,
      ),
      latestOptions: session.latestOptions ?? [],
      earlierFloorCount: this.core.countStoryFloors(bootstrapEarlierTurns),
      storyTurns: bootstrapStoryTurns,
      chatSlots,
      activeChatSlot,
      storyRevision: observed.revision,
      chatVariables: session.scopedVariables?.chatByStoryKey?.[storyKey] ?? {},
      imBridgeStatus: {
        enabled: false,
        running: false,
        sidecarActive: false,
        relayOnline: false,
        channels: [],
        configuredChannels: [],
        activeChannelCount: 0,
        lastError: null,
        modeCRuntime: true,
      },
      companionWebStatus: this.getCompanionWebStatus(),
      analyzerStatus: this._getAnalyzerSnapshot(),
      tableDbStatus: this._getTableDbSnapshot(),
      rewriteSummary: this.core.summarizeRewriteDocument(
        this.storage.getRewriteDocument(),
        config.rewriteEngine?.activePreset,
      ),
      managedExtensions: this.storage.listManagedExtensions(),
      globalWorldbookNames: (config.activeLorebookIds || [])
        .map((id) => lorebooks.find((b) => b.id === id)?.name)
        .filter(Boolean),
      chatWorldbookName: (() => {
        const boundId = config.chatLorebookIdsByStoryKey?.[storyKey];
        return boundId ? lorebooks.find((b) => b.id === boundId || b.name === boundId)?.name ?? null : null;
      })(),
      modeCRuntime: true,
    };
  }

  getStaticBlocksForSkill() {
    this._ensureInit();
    const config = this.storage.getConfig();
    const activePreset = this.getActivePreset(config);
    const staticBlocks = [];
    if (activePreset) {
      for (const p of activePreset.prompts || []) {
        if (!p.enabled || p.marker || !p.content?.trim()) continue;
        staticBlocks.push({
          source: 'preset',
          id: p.identifier,
          title: p.name || p.identifier,
          role: p.role || 'system',
          content: p.content,
          injectionDepth: p.injectionDepth,
          injectionPosition: p.injectionPosition,
        });
      }
    }
    return { staticBlocks, cardSummary: '', presetName: activePreset?.name || null };
  }

  _selectTriggeredLoreEntries(config, activeCard, recentTurns, userInput) {
    const books = [];
    const bookNames = new Map();
    if (activeCard?.embeddedLorebook?.entries?.length) {
      books.push(activeCard.embeddedLorebook);
      bookNames.set(
        activeCard.embeddedLorebook.id,
        activeCard.embeddedLorebook.name || activeCard.name,
      );
    }
    const lorebookIds = new Set(config.activeLorebookIds || []);
    const storyKey = this.getActiveStoryKey(config);
    const chatBookId = config.chatLorebookIdsByStoryKey?.[storyKey];
    if (chatBookId) lorebookIds.add(chatBookId);
    for (const id of lorebookIds) {
      const book = this.storage.getLorebook(id);
      if (book?.entries?.length) {
        books.push(book);
        bookNames.set(book.id, book.name || id);
      }
    }
    if (books.length === 0) return [];

    const scanLimit = this.core.LORE_SCAN_RECENT_TURNS || 6;
    const recentMessages = [
      ...recentTurns.slice(-scanLimit).flatMap((t) => [t.userMessage || '', t.narrative || '']),
      String(userInput || ''),
    ].filter((m) => m && m.trim());

    const result = this.core.scanLorebooks(books, {
      recentMessages,
      currentTurn: recentTurns.length + 1,
      cooldownTurns: 0,
      injectedLorebookTurns: {},
    });

    const combined = [
      ...(result.constantBefore || []),
      ...(result.triggered || []),
      ...(result.constantAfter || []),
    ];
    return combined
      .filter((item) => item?.entry?.content?.trim())
      .map((item) => ({
        book: bookNames.get(item.bookId) || item.bookId,
        title: item.entry.comment || (item.entry.keys || []).join('/') || '世界书条目',
        content: item.entry.content.trim(),
        order: Number(item.entry.order ?? 100),
      }));
  }

  resolveStagedSubmissionText(rawText) {
    const str = String(rawText ?? '');
    const m = /^第\s*#\d+\s*楼\s*·\s*开始演绎\s*\[([^\]]+)\]$/.exec(str.trim());
    if (!m) return str;
    const subId = m[1].trim();
    const staged = this.stagedSubmissions.get(subId);
    if (staged && typeof staged.text === 'string' && staged.text.trim()) {
      this.stagedSubmissions.delete(subId);
      return staged.text;
    }
    return str;
  }

  prepareCompiledTurn({ userInput, mode = 'rp', trigger = 'send', turnNonce }) {
    this._ensureInit();
    const config = this.storage.getConfig();
    const session = this._ensureSessionSynced(config);
    const storyKey = this.getActiveStoryKey(config);
    const allTurns = this.storyLog.readTurns(storyKey);
    const activeCard = this.getActiveCard(config);
    const activePreset = this.getActivePreset(config);
    const userName = config.userName || 'User';
    const userPersona = typeof config.userPersona === 'string' ? config.userPersona.trim() : '';
    const charName = activeCard?.name || 'Character';
    const readableStat = this.core.readableMvuData(session.statData ?? {});
    const macroCtx = {
      char: charName,
      user: userName,
      persona: userPersona,
      scenario: activeCard?.scenario || '',
      vars: {},
      statData: readableStat,
    };

    if (mode === 'ooc') {
      const oocPrompt = [
        `[MODE: OOC 场外讨论 | turn_nonce: ${turnNonce}]`,
        '本轮为场外沟通（OOC）。请直接回答用户问题，不要推进剧情，不要输出 <update> 或 <wave_options>，也不要改写角色状态。',
        activeCard ? `当前角色卡：${activeCard.name}` : '',
        `当前楼层数：${allTurns.length}`,
        '',
        `用户消息：\n${String(userInput || '').trim()}`,
      ]
        .filter(Boolean)
        .join('\n');
      return {
        turnNonce,
        mode: 'ooc',
        trigger,
        cardName: activeCard?.name || null,
        floorIndex: allTurns.length,
        promptText: oocPrompt,
        estimatedTokens: this.core.estimateContextTokens(oocPrompt),
      };
    }

    const memCfg = this.core.resolveMemoryPluginConfig(config.memoryPlugin);
    const windowSplit = this.core.splitTurnsByRecentFloors(
      allTurns,
      memCfg.enabled ? memCfg.recentFullFloors : Math.max(10, memCfg.recentFullFloors),
    );
    const earlierTurns = windowSplit.summarizedTurns;
    const recentFullEntries = windowSplit.fullEntries;
    const recentTurns = recentFullEntries.map((entry) => entry.turn);
    const loreEntries = this._selectTriggeredLoreEntries(config, activeCard, allTurns, userInput);

    const sections = [];
    sections.push(`[TAVERN MODE C TURN | turn_nonce: ${turnNonce} | trigger: ${trigger}]`);
    sections.push(
      `请遵循当前激活的 Tavern 写作 Skill 规则继续互动演绎；保持角色独立性，将玩家角色（${userName}）的言行与内心留白给用户。`,
    );

    if (activeCard) {
      sections.push(
        [
          `## 角色卡：${activeCard.name}`,
          activeCard.description ? `### 设定\n${this.core.evaluateMacros(activeCard.description, macroCtx)}` : '',
          activeCard.personality ? `### 性格\n${this.core.evaluateMacros(activeCard.personality, macroCtx)}` : '',
          activeCard.scenario ? `### 场景\n${this.core.evaluateMacros(activeCard.scenario, macroCtx)}` : '',
        ]
          .filter(Boolean)
          .join('\n\n'),
      );
    }

    if (userPersona) {
      sections.push(`## 玩家人设（${userName}）\n${this.core.evaluateMacros(userPersona, macroCtx)}`);
    }

    if (activePreset) {
      const dynamicPrompts = [];
      let presetChars = 0;
      const MAX_PRESET_CHARS = 150_000;
      for (const p of activePreset.prompts || []) {
        if (!p.enabled || p.marker || !p.content?.trim()) continue;
        const block = `### ${p.name || p.identifier}\n${this.core.evaluateMacros(p.content.trim(), macroCtx)}`;
        if (dynamicPrompts.length > 0 && presetChars + block.length > MAX_PRESET_CHARS) break;
        dynamicPrompts.push(block);
        presetChars += block.length;
      }
      if (dynamicPrompts.length > 0) {
        sections.push(`## 预设提示词片段（${activePreset.name}）\n\n${dynamicPrompts.join('\n\n')}`);
      }
    }

    if (loreEntries.length > 0) {
      sections.push(
        `## 触发的世界书条目\n\n${loreEntries
          .map((e) => `### [${e.book}] ${e.title}\n${this.core.evaluateMacros(e.content, macroCtx)}`)
          .join('\n\n')}`,
      );
    }

    if (readableStat && Object.keys(readableStat).length > 0) {
      sections.push(`## 当前状态变量（MVU 快照）\n\`\`\`json\n${JSON.stringify(readableStat, null, 2)}\n\`\`\``);
    }

    if (earlierTurns.length > 0) {
      const summaries = earlierTurns
        .map((t) => {
          const sum = t.memorySummary || this.core.buildFallbackSummary?.(t, memCfg.summaryLengthHint) || '';
          return sum ? `- 第 #${t.index} 楼：${sum}` : '';
        })
        .filter(Boolean);
      if (summaries.length > 0) sections.push(`## 前情摘要\n${summaries.join('\n')}`);
    }

    if (recentFullEntries.length > 0) {
      const hist = recentFullEntries
        .map(({ turn: t, includeUserFull }) => {
          const lines = [`### 第 #${t.index} 楼`];
          if (includeUserFull && t.userMessage) lines.push(`${t.userName || userName}：${t.userMessage}`);
          if (t.narrative) lines.push(`${charName}：${this.core.stripMemorySummaryTags(t.narrative)}`);
          return lines.join('\n');
        })
        .join('\n\n');
      sections.push(`## 最近楼层正文\n\n${hist}`);
    } else if (activeCard?.firstMessage) {
      const allGreetings = [activeCard.firstMessage, ...(activeCard.alternateGreetings ?? [])];
      const idx = Math.max(0, Math.min(allGreetings.length - 1, config.activeGreetingIndices?.[storyKey] ?? 0));
      sections.push(`## 开场白\n${this.core.evaluateMacros(allGreetings[idx] || '', macroCtx)}`);
    }

    sections.push(
      `${trigger === 'reroll' ? '## 本轮指令（重骰 / 重新演绎上一轮）' : `## 本轮玩家输入（${userName}）`}\n${String(userInput || '').trim() || '（继续推进当前剧情）'}`,
    );

    sections.push(
      [
        '## 输出结构提示',
        '- 先输出本轮完整剧情正文。',
        '- 可选附加 `<wave_options>...</wave_options>`（3 条下一步行动建议）。',
        '- 可选附加 `<memory_summary>...</memory_summary>`（1-3 句本轮关键事件摘要）。',
        '- 如状态变量发生变化，可选附加 `<update>...</update>` JSONPatch / _.set 增量块。',
      ].join('\n'),
    );

    const promptText = sections.join('\n\n---\n\n');
    return {
      turnNonce,
      mode: 'rp',
      trigger,
      cardName: activeCard?.name || null,
      floorIndex: allTurns.length,
      promptText,
      estimatedTokens: this.core.estimateContextTokens(promptText),
    };
  }

  buildRotateResumePrompt({ reason = 'manual_rotate' } = {}) {
    this._ensureInit();
    const config = this.storage.getConfig();
    const session = this._ensureSessionSynced(config);
    const storyKey = this.getActiveStoryKey(config);
    const turns = this.storyLog.readTurns(storyKey);
    const activeCard = this.getActiveCard(config);
    const readableStat = this.core.readableMvuData(session.statData ?? {});
    const userName = config.userName || 'User';
    const charName = activeCard?.name || 'Character';

    const sections = [
      `[TAVERN MODE C 换新对话续写引导 | 原因: ${reason}]`,
      '请先启用对应的酒馆写作 Skill（如 `@tavern-rp-writer`），然后依据下方权威存档状态无缝衔接剧情。',
    ];
    if (activeCard) {
      sections.push(
        [
          `## 当前角色卡：${activeCard.name}`,
          activeCard.description ? `### 设定\n${activeCard.description}` : '',
          activeCard.personality ? `### 性格\n${activeCard.personality}` : '',
          activeCard.scenario ? `### 场景\n${activeCard.scenario}` : '',
        ]
          .filter(Boolean)
          .join('\n\n'),
      );
    }
    if (readableStat && Object.keys(readableStat).length > 0) {
      sections.push(`## 当前状态变量快照（MVU）\n\`\`\`json\n${JSON.stringify(readableStat, null, 2)}\n\`\`\``);
    }
    if (turns.length > 0) {
      const memCfg = this.core.resolveMemoryPluginConfig(config.memoryPlugin);
      const split = this.core.splitTurnsByRecentFloors(
        turns,
        memCfg.enabled ? memCfg.recentFullFloors : Math.max(10, memCfg.recentFullFloors),
      );
      const summaries = split.summarizedTurns
        .map((t) => {
          const sum = t.memorySummary || this.core.buildFallbackSummary?.(t, memCfg.summaryLengthHint) || '';
          return sum ? `- #${t.index}: ${sum}` : '';
        })
        .filter(Boolean);
      if (summaries.length > 0) sections.push(`## 历史摘要\n${summaries.join('\n')}`);
      const recent = split.fullEntries.map(({ turn: t, includeUserFull }) => {
        const lines = [`### 第 #${t.index} 楼`];
        if (includeUserFull && t.userMessage) lines.push(`${t.userName || userName}：${t.userMessage}`);
        if (t.narrative) lines.push(`${charName}：${t.narrative}`);
        return lines.join('\n');
      });
      sections.push(`## 最近楼层全文\n\n${recent.join('\n\n')}`);
    }
    sections.push('请仅回复一行「已载入续写存档，准备继续」，等待我的下一条行动输入。');

    const promptText = sections.join('\n\n---\n\n');
    return {
      promptText,
      floorCount: turns.length,
      cardName: activeCard?.name || null,
      estimatedTokens: this.core.estimateContextTokens(promptText),
    };
  }

  commitReply({ replyText, userInput, mode = 'rp', trigger = 'send', turnNonce }) {
    this._ensureInit();
    const cleanedInput = String(replyText ?? '').trim();
    if (!cleanedInput) return { ok: false, errorMessage: '回复内容为空，未执行提交。' };

    if (mode === 'ooc') {
      return {
        ok: true,
        skippedStoryLog: true,
        mode: 'ooc',
        turnNonce,
        replyText: cleanedInput,
        addedTokens: this.core.estimateContextTokens(cleanedInput),
        receipt: `OOC 回复已接收（未写入 RP 楼层，nonce=${turnNonce}）`,
      };
    }

    const config = this.storage.getConfig();
    const session = this._ensureSessionSynced(config);
    const storyKey = this.getActiveStoryKey(config);
    const activeCard = this.getActiveCard(config);
    const userName = config.userName || 'User';

    const healed = this.core.closeDanglingCotTags(cleanedInput);
    const mvuCommands = [];
    const mvuRes = this.core.applyMvuUpdates(session.statData ?? {}, healed, {
      userName,
      charName: activeCard?.name,
      onCommand: (cmd) => mvuCommands.push(cmd),
    });
    session.statData = mvuRes.statData;
    session.statDataStoryKey = storyKey;
    if (session.openingStatDataByStoryKey && storyKey in session.openingStatDataByStoryKey) {
      delete session.openingStatDataByStoryKey[storyKey];
    }
    session.lastCommittedMvuSignature = `${activeCard?.id ?? 'none'}#${
      config.activeChatSlots?.[config.activeCardId ?? ''] || 'default'
    }|${this.core.computeMvuBlockSignature(healed)}`;

    const extractedOptions = extractWaveOptions(cleanedInput);
    const strippedForTurn = this.core.stripPromptOptionBlocks(mvuRes.cleanedText);
    const strippedDisplay =
      mvuRes.displayText !== undefined ? this.core.stripPromptOptionBlocks(mvuRes.displayText) : undefined;
    const text = this.core.storyTurnText(strippedForTurn, strippedDisplay);

    session.state = {
      ...this.core.createDefaultState(),
      ...(session.state || {}),
      updatedAt: new Date().toISOString(),
      ...(text.memorySummary ? { summary: text.memorySummary } : {}),
    };
    session.sessionStateBoundVersion = SESSION_STATE_BOUND_VERSION;

    const turn = this.storyLog.appendTurn(storyKey, {
      userMessage: userInput ? String(userInput).trim() : undefined,
      userName,
      ...text,
      ...(mvuCommands.length ? { mvuCommands } : {}),
      memorySummary: text.memorySummary || undefined,
      statsSnapshot: { ...session.state },
      statData: session.statData,
      options: extractedOptions.length > 0 ? extractedOptions : undefined,
    });

    session.turnCount = this.storyLog.readTurns(storyKey).length;
    if (extractedOptions.length > 0) session.latestOptions = extractedOptions;
    this.storage.saveSession(session);

    const addedTokens = this.core.estimateContextTokens(`${userInput || ''}\n${cleanedInput}`);
    return {
      ok: true,
      skippedStoryLog: false,
      mode: 'rp',
      trigger,
      turnNonce,
      turn,
      mvuAppliedCount: mvuCommands.length,
      statData: this.core.readableMvuData(session.statData ?? {}),
      latestOptions: session.latestOptions ?? [],
      addedTokens,
      receipt: `已落库第 #${turn.index} 楼（MVU 变更 ${mvuCommands.length} 条，nonce=${turnNonce}）`,
    };
  }

  /**
   * Handle ALL concrete `story_app_*` RPC calls from the NekoPaper React UI.
   */
  async handleAppAction(action, rawParams = {}) {
    this._ensureInit();
    let params = rawParams && typeof rawParams === 'object' ? rawParams : {};
    const ok = (structuredContent = {}, text = 'ok') => ({
      content: [{ type: 'text', text }],
      structuredContent,
    });
    const fail = (message) => ({
      content: [{ type: 'text', text: String(message) }],
      isError: true,
    });

    if (action === 'story_app_call' && typeof params.action === 'string') {
      return this.handleAppAction(params.action, params.params || {});
    }

    if (action === this.core.MCP_REQUEST_CHUNK_ACTION) {
      const status = this.requestReassembler.writeChunk(params);
      return ok({ ok: true, ...status });
    }

    const reqEnv = this.core.isChunkedRequestEnvelope(params);
    if (reqEnv) {
      params = this.requestReassembler.consumeReassembled(reqEnv);
    }

    try {
      switch (action) {
        // --- Core Bootstrap / Config / Avatars / Favorites ---
        case 'story_app_bootstrap': {
          if (
            params.knownStoryRevision &&
            params.knownStoryRevision === this.getStoryRevision(this.storage.getConfig()).revision
          ) {
            return ok({ storyUnchanged: true });
          }
          return ok(this.buildBootstrapPayload({
            knownDisplayRegexHash: typeof params.knownDisplayRegexHash === 'string' ? params.knownDisplayRegexHash : '',
          }));
        }

        case 'story_app_card_avatars': {
          const ids = Array.isArray(params.ids) ? params.ids : [];
          const avatars = [];
          let remaining = CARD_AVATAR_RESPONSE_BUDGET;
          for (const id of new Set(ids)) {
            const card = this.storage.getCard(String(id));
            const dataUrl = card?.avatarDataUrl;
            if (
              card?.id !== id ||
              !dataUrl ||
              dataUrl.length > remaining ||
              !/^data:image\/(?:jpeg|png|webp|gif);base64,/i.test(dataUrl)
            ) {
              continue;
            }
            avatars.push({ id, dataUrl });
            remaining -= dataUrl.length;
          }
          return ok({ avatars });
        }

        case 'story_app_card_favorites': {
          const change = params.change;
          const favoriteIds = change?.id
            ? this.storage.setCardFavorite(String(change.id), Boolean(change.favorite))
            : this.storage.listCardFavoriteIds();
          return ok({ favoriteIds });
        }

        case 'story_app_update_config': {
          const current = this.storage.getConfig();
          const next = { ...current, ...params };
          this.storage.saveConfig(next);
          const cardChanged = 'activeCardId' in params && next.activeCardId !== current.activeCardId;
          const storyKeyChanged = this.getActiveStoryKey(next) !== this.getActiveStoryKey(current);
          const lorebooksChanged = 'activeLorebookIds' in params;
          if (cardChanged || storyKeyChanged) {
            this._syncSessionToStoryKey(next, this.getActiveStoryKey(next));
            this.companionWeb?.notifyStateChanged();
          } else if (lorebooksChanged && this.storyLog.readTurns(this.getActiveStoryKey(next)).length === 0) {
            this._syncSessionToStoryKey(next, this.getActiveStoryKey(next), { clearOpeningCache: true });
            this.companionWeb?.notifyStateChanged();
          }
          return ok(this.buildBootstrapPayload());
        }

        // --- Chunked Uploads ---
        case 'story_app_upload_chunk': {
          this._cleanupUploads();
          const uploadId = String(params.uploadId || '').trim();
          const chunkIndex = Number(params.chunkIndex ?? 0);
          const totalChunks = Number(params.totalChunks ?? 1);
          const data = String(params.data ?? '');
          if (!uploadId) return fail('uploadId 不能为空');
          if (chunkIndex < 0 || chunkIndex >= totalChunks) return fail('非法分片索引');
          let rec = this.pendingUploads.get(uploadId);
          if (!rec && this.pendingUploads.size >= MAX_PENDING_UPLOADS) {
            return fail('同时进行的上传任务过多');
          }
          if (!rec || rec.total !== totalChunks) {
            rec = { chunks: new Array(totalChunks), total: totalChunks, totalBytes: 0, createdAt: Date.now() };
            this.pendingUploads.set(uploadId, rec);
          }
          const incoming = Buffer.byteLength(data, 'utf8');
          const old = rec.chunks[chunkIndex] ? Buffer.byteLength(rec.chunks[chunkIndex], 'utf8') : 0;
          rec.totalBytes = rec.totalBytes - old + incoming;
          if (rec.totalBytes > MAX_UPLOAD_TOTAL_BYTES) {
            this.pendingUploads.delete(uploadId);
            return fail('上传体积超过 64MB 限制');
          }
          rec.chunks[chunkIndex] = data;
          const received = rec.chunks.filter((c) => typeof c === 'string').length;
          return ok({ ok: true, uploadId, chunkIndex, received, totalChunks, complete: received === totalChunks });
        }

        // --- Cards ---
        case 'story_app_get_card_frontend': {
          const cfg = this.storage.getConfig();
          const explicitCardParam = params.cardId ?? params.id;
          const hasExplicitCard =
            explicitCardParam !== undefined &&
            explicitCardParam !== null &&
            String(explicitCardParam).trim() !== '';
          const card = hasExplicitCard
            ? this._resolveCard(explicitCardParam)
            : (cfg.activeCardId ? this.storage.getCard(cfg.activeCardId) ?? null : null);
          const activePreset = this.getActivePreset(cfg);
          const globalHelpers = this.storage.getGlobalHelperScripts();
          const presetHelpers = activePreset?.tavernHelperScripts ?? [];

          if (!card && (hasExplicitCard || Boolean(cfg.activeCardId) || (!activePreset && globalHelpers.length === 0))) {
            return ok({
              found: false,
              cardId: '',
              presetId: null,
              cardName: '',
              htmlTemplates: [],
              helperScripts: [],
              regexScripts: [],
              customExtensions: {},
              worldbooks: [],
              worldbookNames: [],
              globalWorldbookNames: [],
              chatWorldbookName: null,
              charWorldbookName: null,
            });
          }

          const regexScripts = this.core.resolveRegexScripts(
            this.storage.getGlobalRegexScripts(),
            activePreset,
            card ?? undefined,
          );
          const htmlTemplates = regexScripts
            .filter((r) => !r.disabled && !this.core.isRegexSection(r) && isHtmlBeautifyRegex(r.replaceString))
            .map((r) => ({
              name: r.scriptName || 'HTML 模板',
              findRegex: r.findRegex || '',
              html: r.replaceString || '',
            }));
          const skipSet = new Set(Array.isArray(params.skipScriptIds) ? params.skipScriptIds : []);
          const skipHashes =
            params.skipScriptHashes &&
            typeof params.skipScriptHashes === 'object' &&
            !Array.isArray(params.skipScriptHashes)
              ? params.skipScriptHashes
              : null;
          // Assign deterministic IDs across the full list BEFORE filtering enabled scripts so
          // synthetic/deduplicated IDs remain identical to buildBootstrapPayload().
          const helperScripts = this.core
            .withHelperScriptIds([
              ...globalHelpers.map((s) => ({ ...s, source: 'global' })),
              ...presetHelpers.map((s) => ({ ...s, source: 'preset' })),
              ...(card?.tavernHelperScripts || []).map((s) => ({ ...s, source: 'card' })),
            ])
            .filter((script) => Boolean(script && script.enabled))
            .map((script) => {
              const content = String(script.content ?? '');
              const contentHash = helperContentHash(content);
              const shouldOmit = skipHashes
                ? skipHashes[script.id] === contentHash
                : skipSet.has(script.id);
              return shouldOmit
                ? { ...script, content: '', omittedContent: true, contentHash }
                : { ...script, content, contentHash };
            });

          return ok({
            found: Boolean(card),
            cardId: card?.id || '',
            presetId: activePreset?.id || null,
            cardName: card?.name || '',
            name: card?.name || '',
            htmlTemplates,
            customExtensions: card?.customExtensions || {},
            regexScripts: card?.regexScripts || [],
            helperScripts,
            worldbooks: [],
            worldbookNames: [],
            globalWorldbookNames: [],
            chatWorldbookName: null,
            charWorldbookName:
              (typeof card?.customExtensions?.world === 'string' && card.customExtensions.world) ||
              card?.embeddedLorebook?.name ||
              null,
            charData: card
              ? {
                  name: card.name,
                  description: card.description,
                  personality: card.personality,
                  scenario: card.scenario,
                  first_mes: card.firstMessage,
                  tags: card.tags || [],
                }
              : undefined,
            resourceOrigins: card?.resourceOrigins || [],
            tavernHelperVariables: card?.tavernHelperVariables || {},
          });
        }

        case 'story_app_merge_card_attributes': {
          const card = this._resolveCard(params.cardId || params.id);
          if (!card) return fail('角色卡不存在');
          const attrs = params.attributes && typeof params.attributes === 'object' ? params.attributes : params;
          const next = {
            ...card,
            ...(typeof attrs.description === 'string' ? { description: attrs.description } : {}),
            ...(typeof attrs.personality === 'string' ? { personality: attrs.personality } : {}),
            ...(typeof attrs.scenario === 'string' ? { scenario: attrs.scenario } : {}),
            ...(typeof attrs.firstMessage === 'string' ? { firstMessage: attrs.firstMessage } : {}),
            ...(Array.isArray(attrs.tags) ? { tags: attrs.tags.map(String) } : {}),
          };
          this.storage.saveCard(next);
          return ok(this.buildBootstrapPayload(), `已更新角色卡: ${next.name}`);
        }

        case 'story_app_switch_character_by_name': {
          const nameOrId = String(params.nameOrId || params.id || params.name || '').trim();
          const match = this.storage.listCards().find((c) => c.id === nameOrId || c.name === nameOrId);
          if (!match) return fail(`未找到角色卡: ${nameOrId}`);
          const cfg = this.storage.getConfig();
          cfg.activeCardId = match.id;
          this.storage.saveConfig(cfg);
          this._syncSessionToStoryKey(cfg);
          this.companionWeb?.notifyStateChanged();
          return ok(this.buildBootstrapPayload(), `已切换到角色卡: ${match.name}`);
        }

        case 'story_app_import_card': {
          let card;
          const rawB64 = params.pngBase64 || params.base64;
          const payloadText = this._resolvePayloadText(params, 'json');
          if (rawB64) {
            card = this.core.parseCharacterCardPng(Buffer.from(String(rawB64), 'base64'), {
              filename: params.filename,
            });
          } else if (payloadText) {
            const trimmed = payloadText.trim();
            if (trimmed.startsWith('data:image/') || (/^[A-Za-z0-9+/=\r\n]+$/.test(trimmed) && params.isPng)) {
              const b64 = trimmed.includes(',') ? trimmed.split(',', 2)[1] : trimmed;
              card = this.core.parseCharacterCardPng(Buffer.from(b64, 'base64'), { filename: params.filename });
            } else {
              card = this.core.parseCharacterCardJson(JSON.parse(trimmed), { name: params.name });
            }
          } else {
            return fail('缺少 pngBase64 或 json 负载');
          }
          this.storage.saveCard(card);
          const cfg = this.storage.getConfig();
          cfg.activeCardId = card.id;
          this.storage.saveConfig(cfg);
          this._syncSessionToStoryKey(cfg);
          this.companionWeb?.notifyStateChanged();
          return ok(this.buildBootstrapPayload(), `已导入角色卡: ${card.name}`);
        }

        case 'story_app_delete_asset': {
          const kind = String(params.kind || params.type || '').toLowerCase();
          const id = String(params.id || '').trim();
          if (!id) return fail('缺少资源 ID');
          const cfg = this.storage.getConfig();
          const prevCardId = cfg.activeCardId;
          if (kind === 'card') {
            this.storage.deleteCard(id);
            const session = this.storage.getSession(DEFAULT_SESSION_ID);
            if (session.openingStatDataByStoryKey) {
              let changed = false;
              for (const k of Object.keys(session.openingStatDataByStoryKey)) {
                if (k === id || k.startsWith(`${id}__`)) {
                  delete session.openingStatDataByStoryKey[k];
                  changed = true;
                }
              }
              if (changed) this.storage.saveSession(session);
            }
            if (prevCardId === id) {
              cfg.activeCardId = this.storage.listCardSummaries()[0]?.id ?? null;
              this.storage.saveConfig(cfg);
              this._syncSessionToStoryKey(cfg);
              this.companionWeb?.notifyStateChanged();
            }
          } else if (kind === 'preset') {
            this.storage.deletePreset(id);
            if (cfg.activePresetId === id) {
              cfg.activePresetId = this.storage.listPresets()[0]?.id;
              this.storage.saveConfig(cfg);
            }
          } else if (kind === 'lorebook' || kind === 'worldbook') {
            this.storage.deleteLorebook(id);
            cfg.activeLorebookIds = (cfg.activeLorebookIds || []).filter((x) => x !== id);
            this.storage.saveConfig(cfg);
            if (this.storyLog.readTurns(this.getActiveStoryKey(cfg)).length === 0) {
              this._syncSessionToStoryKey(cfg, this.getActiveStoryKey(cfg), { clearOpeningCache: true });
            }
          } else {
            return fail(`不支持删除的资源类型: ${kind}`);
          }
          return ok(this.buildBootstrapPayload(), `已删除 ${kind}: ${id}`);
        }

        // --- Presets ---
        case 'story_app_import_preset': {
          const text = this._resolvePayloadText(params, 'json');
          if (!text) return fail('缺少预设 JSON');
          const raw = JSON.parse(text.replace(/^\uFEFF/, ''));
          const fallbackName =
            typeof params.filename === 'string' && params.filename.trim()
              ? params.filename.trim().replace(/\.json$/i, '')
              : params.name;
          const preset = this.core.parsePresetJson(raw, { name: fallbackName });
          this.storage.savePreset(preset);
          if (params.setActive !== false) {
            const cfg = this.storage.getConfig();
            cfg.activePresetId = preset.id;
            this.storage.saveConfig(cfg);
          }
          return ok(this.buildBootstrapPayload(), `已导入预设: ${preset.name}`);
        }

        case 'story_app_load_preset_by_name': {
          const match = this._resolvePreset(params.nameOrId || params.id || params.name);
          if (!match) return fail('预设不存在');
          const cfg = this.storage.getConfig();
          cfg.activePresetId = match.id;
          this.storage.saveConfig(cfg);
          return ok(this.buildBootstrapPayload(), `已启用预设: ${match.name}`);
        }

        case 'story_app_delete_preset_by_name': {
          const match = this._resolvePreset(params.nameOrId || params.id || params.name);
          if (!match) return fail('预设不存在');
          this.storage.deletePreset(match.id);
          const cfg = this.storage.getConfig();
          if (cfg.activePresetId === match.id) {
            cfg.activePresetId = undefined;
            this.storage.saveConfig(cfg);
          }
          return ok(this.buildBootstrapPayload(), `已删除预设: ${match.name}`);
        }

        case 'story_app_rename_preset': {
          const preset = this._resolvePreset(params.presetId || params.id || params.oldName || params.name);
          if (!preset) return fail('预设不存在');
          const newName = String(params.newName || params.name || '').trim();
          if (!newName) return fail('新预设名不能为空');
          preset.name = newName;
          this.storage.savePreset(preset);
          return ok(this.buildBootstrapPayload(), `已重命名预设为: ${newName}`);
        }

        case 'story_app_replace_preset': {
          const target = this._resolvePreset(params.presetId || params.id || params.name || 'in_use');
          const text = this._resolvePayloadText(params, 'preset');
          if (!text) return fail('缺少替换预设内容');
          const parsed = this.core.parsePresetJson(JSON.parse(text), {
            id: target?.id,
            name: params.name || target?.name,
          });
          this.storage.savePreset(parsed);
          return ok(this.buildBootstrapPayload(), `已更新预设: ${parsed.name}`);
        }

        case 'story_app_get_preset_full': {
          const preset = this._resolvePreset(params.presetId || params.id || params.name || 'in_use');
          if (!preset) return ok({ found: false });
          return ok({
            found: true,
            presetId: preset.id,
            name: preset.name,
            preset,
          });
        }

        case 'story_app_get_preset_prompt': {
          const preset = this._resolvePreset(params.presetId || params.id || 'in_use');
          if (!preset) return fail('预设不存在');
          const item = (preset.prompts || []).find((p) => p.identifier === params.identifier);
          if (!item) return fail('预设条目不存在');
          return ok({ presetId: preset.id, item, prompt: item });
        }

        case 'story_app_toggle_preset_prompt': {
          const preset = this._resolvePreset(params.presetId || params.id || 'in_use');
          if (!preset) return fail('预设不存在');
          const item = (preset.prompts || []).find((p) => p.identifier === params.identifier);
          if (!item) return fail('预设条目不存在');
          item.enabled = params.enabled !== undefined ? Boolean(params.enabled) : !item.enabled;
          this.storage.savePreset(preset);
          return ok(this.buildBootstrapPayload());
        }

        case 'story_app_edit_preset_prompt': {
          const preset = this._resolvePreset(params.presetId || params.id || 'in_use');
          if (!preset) return fail('预设不存在');
          const item = (preset.prompts || []).find((p) => p.identifier === params.identifier);
          if (!item) return fail('预设条目不存在');
          if (typeof params.content === 'string') item.content = params.content;
          if (typeof params.name === 'string') item.name = params.name;
          if (typeof params.role === 'string') item.role = params.role;
          if (typeof params.enabled === 'boolean') item.enabled = params.enabled;
          this.storage.savePreset(preset);
          return ok(this.buildBootstrapPayload());
        }

        case 'story_app_toggle_preset_regex': {
          const preset = this._resolvePreset(params.presetId || params.id || 'in_use');
          if (!preset) return fail('预设不存在');
          const r = (preset.regexScripts || []).find((s) => s.id === params.regexId || s.id === params.id);
          if (!r) return fail('正则条目不存在');
          r.disabled = params.enabled !== undefined ? !params.enabled : !r.disabled;
          this.storage.savePreset(preset);
          this.companionWeb?.notifyStateChanged();
          return ok(this.buildBootstrapPayload());
        }

        case 'story_app_toggle_preset_helper': {
          const presetTarget =
            params.presetId || (params.scriptId !== undefined ? params.id : undefined) || 'in_use';
          const preset = this._resolvePreset(presetTarget);
          if (!preset) return fail('预设不存在');
          const cfg = this.storage.getConfig();
          const list = preset.tavernHelperScripts || [];
          const globalHelpers = this.storage.getGlobalHelperScripts();
          const activeCard = cfg.activeCardId ? this.storage.getCard(cfg.activeCardId) : null;
          const withIds =
            preset.id === cfg.activePresetId
              ? this.core
                  .withHelperScriptIds([
                    ...globalHelpers,
                    ...list,
                    ...(activeCard?.tavernHelperScripts ?? []),
                  ])
                  .slice(globalHelpers.length, globalHelpers.length + list.length)
              : this.core.withHelperScriptIds(list);
          const idx = this._resolveHelperScriptIndex(
            list,
            {
              scriptId: params.scriptId,
              id: params.presetId ? params.id : undefined,
              index: params.index,
            },
            withIds,
          );
          if (idx < 0) return fail('脚本不存在');
          const nextHelpers = list.map((h, i) =>
            i === idx ? { ...h, enabled: params.enabled !== undefined ? Boolean(params.enabled) : !h.enabled } : h,
          );
          this.storage.savePreset({ ...preset, tavernHelperScripts: nextHelpers });
          return ok(this.buildBootstrapPayload());
        }

        // --- Worldbooks / Lorebooks ---
        case 'story_app_get_worldbook': {
          const book = this._resolveWorldbook(params);
          if (!book) return ok({ found: false, bookName: params.bookName, bookId: params.bookId, entries: [] });
          const format = params.format === 'native' ? 'native' : 'helper';
          let value = format === 'native' ? this.core.nativeWorldInfo(book) : book.entries;
          if (format === 'native' && params.entryKey !== undefined && value && value.entries && typeof value.entries === 'object') {
            const key = String(params.entryKey);
            if (!Object.prototype.hasOwnProperty.call(value.entries, key)) {
              return ok({ found: false, bookName: book.name, bookId: book.id, entries: [] });
            }
            value = { ...value, entries: { [key]: value.entries[key] } };
          }
          if (params.offset !== undefined) {
            const json = JSON.stringify(value);
            const rev = textHash(json);
            return ok(worldbookPage({ json, revision: rev }, params.offset, params.revision));
          }
          return ok({ found: true, bookId: book.id, bookName: book.name, entries: value });
        }

        case 'story_app_create_worldbook': {
          const name = String(params.name || params.bookName || '').trim();
          if (!name) return fail('世界书名称不能为空');
          const book = {
            id: `wb-${textHash(name + Date.now())}`,
            name,
            entries: [],
            scanDepth: Number(params.scanDepth ?? 4),
            tokenBudget: Number(params.tokenBudget ?? 2048),
            importedAt: new Date().toISOString(),
          };
          this.storage.saveLorebook(book);
          return ok({ ...this.buildBootstrapPayload(), createdBook: { id: book.id, name: book.name } });
        }

        case 'story_app_import_lorebook': {
          const text = this._resolvePayloadText(params, 'json');
          if (!text) return fail('缺少世界书 JSON');
          const book = this.core.parseLorebookJson(JSON.parse(text), { name: params.name });
          this.storage.saveLorebook(book);
          const cfg = this.storage.getConfig();
          if (!cfg.activeLorebookIds?.includes(book.id)) {
            cfg.activeLorebookIds = [...(cfg.activeLorebookIds || []), book.id];
            this.storage.saveConfig(cfg);
          }
          if (this.storyLog.readTurns(this.getActiveStoryKey(cfg)).length === 0) {
            this._syncSessionToStoryKey(cfg, this.getActiveStoryKey(cfg), { clearOpeningCache: true });
          }
          return ok(this.buildBootstrapPayload(), `已导入世界书: ${book.name}`);
        }

        case 'story_app_delete_worldbook': {
          const book = this._resolveWorldbook(params);
          if (!book) return fail('世界书不存在');
          this.storage.deleteLorebook(book.id);
          const cfg = this.storage.getConfig();
          cfg.activeLorebookIds = (cfg.activeLorebookIds || []).filter((id) => id !== book.id);
          this.storage.saveConfig(cfg);
          if (this.storyLog.readTurns(this.getActiveStoryKey(cfg)).length === 0) {
            this._syncSessionToStoryKey(cfg, this.getActiveStoryKey(cfg), { clearOpeningCache: true });
          }
          return ok(this.buildBootstrapPayload(), `已删除世界书: ${book.name}`);
        }

        case 'story_app_save_worldinfo': {
          const resolved = this._resolveWorldbookWithOwner(params);
          const book = resolved?.book;
          const text = this._resolvePayloadText(params, 'jsonText');
          if (!book || !text) return fail('世界书不存在或缺少保存内容');
          const parsed = JSON.parse(text);
          let payloadToApply = parsed;
          if (params.entryKey !== undefined && parsed && parsed.entries && typeof parsed.entries === 'object') {
            const key = String(params.entryKey);
            const fullNative = this.core.nativeWorldInfo(book);
            payloadToApply = {
              ...fullNative,
              entries: {
                ...fullNative.entries,
                ...(Object.prototype.hasOwnProperty.call(parsed.entries, key)
                  ? { [key]: parsed.entries[key] }
                  : {}),
              },
            };
          }
          const next = this.core.applyNativeWorldInfo ? this.core.applyNativeWorldInfo(book, payloadToApply) : { ...book, ...payloadToApply };
          this._saveResolvedWorldbook(resolved, next);
          const cfgAfterSave = this.storage.getConfig();
          if (this.storyLog.readTurns(this.getActiveStoryKey(cfgAfterSave)).length === 0) {
            this._syncSessionToStoryKey(cfgAfterSave, this.getActiveStoryKey(cfgAfterSave), { clearOpeningCache: true });
          }
          const rev =
            params.entryKey !== undefined
              ? textHash(
                  JSON.stringify({
                    ...this.core.nativeWorldInfo(next),
                    entries: { [String(params.entryKey)]: this.core.nativeWorldInfo(next).entries[String(params.entryKey)] },
                  }),
                )
              : textHash(JSON.stringify(this.core.nativeWorldInfo(next)));
          return ok({ ok: true, saved: true, bookId: next.id, bookName: next.name, revision: rev, bootstrap: this.buildBootstrapPayload() });
        }

        case 'story_app_replace_worldbook': {
          const resolved = this._resolveWorldbookWithOwner(params);
          const book = resolved?.book;
          const text = this._resolvePayloadText(params, 'entries');
          if (!book) return fail('世界书不存在');
          const parsed = text ? JSON.parse(text) : params.entries;
          if (Array.isArray(parsed)) {
            book.entries = parsed;
          } else if (parsed && Array.isArray(parsed.entries)) {
            book.entries = parsed.entries;
          }
          this._saveResolvedWorldbook(resolved, book);
          const cfgAfterReplace = this.storage.getConfig();
          if (this.storyLog.readTurns(this.getActiveStoryKey(cfgAfterReplace)).length === 0) {
            this._syncSessionToStoryKey(cfgAfterReplace, this.getActiveStoryKey(cfgAfterReplace), { clearOpeningCache: true });
          }
          return ok({ ok: true, bookId: book.id, bookName: book.name });
        }

        case 'story_app_rebind_char_worldbooks': {
          const cfg = this.storage.getConfig();
          const card = this._resolveCard(params.cardId);
          if (!card) return fail('角色卡不存在');
          const names = Array.isArray(params.worldbooks) ? params.worldbooks : [];
          card.customExtensions = { ...(card.customExtensions || {}), world: names[0] || '' };
          this.storage.saveCard(card);
          if (this.storyLog.readTurns(this.getActiveStoryKey(cfg)).length === 0) {
            this._syncSessionToStoryKey(cfg, this.getActiveStoryKey(cfg), { clearOpeningCache: true });
          }
          return ok(this.buildBootstrapPayload());
        }

        case 'story_app_rebind_global_worldbooks': {
          const cfg = this.storage.getConfig();
          const list = Array.isArray(params.worldbookIds || params.ids || params.names)
            ? (params.worldbookIds || params.ids || params.names)
            : [];
          const all = this.storage.listLorebookSummaries();
          cfg.activeLorebookIds = list
            .map((x) => all.find((b) => b.id === x || b.name === x)?.id)
            .filter(Boolean);
          this.storage.saveConfig(cfg);
          if (this.storyLog.readTurns(this.getActiveStoryKey(cfg)).length === 0) {
            this._syncSessionToStoryKey(cfg, this.getActiveStoryKey(cfg), { clearOpeningCache: true });
          }
          return ok(this.buildBootstrapPayload());
        }

        case 'story_app_chat_worldbook': {
          const cfg = this.storage.getConfig();
          const storyKey = this.getActiveStoryKey(cfg);
          cfg.chatLorebookIdsByStoryKey = { ...(cfg.chatLorebookIdsByStoryKey || {}) };
          if (params.action === 'unbind' || params.bookId === null || params.worldbookId === null) {
            delete cfg.chatLorebookIdsByStoryKey[storyKey];
          } else {
            const book = this._resolveWorldbook(params);
            if (!book) return fail('世界书不存在');
            cfg.chatLorebookIdsByStoryKey[storyKey] = book.id;
          }
          this.storage.saveConfig(cfg);
          if (this.storyLog.readTurns(storyKey).length === 0) {
            this._syncSessionToStoryKey(cfg, storyKey, { clearOpeningCache: true });
          }
          return ok(this.buildBootstrapPayload());
        }

        case 'story_app_set_lorebook_settings': {
          const cfg = this.storage.getConfig();
          if (typeof params.scanDepth === 'number') cfg.lorebookScanDepth = params.scanDepth;
          if (typeof params.tokenBudget === 'number') cfg.lorebookTokenBudget = params.tokenBudget;
          if (Array.isArray(params.activeLorebookIds)) cfg.activeLorebookIds = params.activeLorebookIds;
          this.storage.saveConfig(cfg);
          return ok(this.buildBootstrapPayload());
        }

        case 'story_app_toggle_card_lore_entry': {
          const card = this._resolveCard(params.cardId);
          if (!card?.embeddedLorebook?.entries) return fail('角色卡无内嵌世界书');
          const entry = card.embeddedLorebook.entries.find(
            (e) => String(e.uid) === String(params.uid) || this.core.worldInfoEntryKey(e) === params.entryKey,
          );
          if (!entry) return fail('条目不存在');
          entry.enabled = params.enabled !== undefined ? Boolean(params.enabled) : !entry.enabled;
          this.storage.saveCard(card);
          return ok(this.buildBootstrapPayload());
        }

        // --- Regex Scripts ---
        case 'story_app_get_regex': {
          const bucket = this._resolveRegexBucket(params.scope, params);
          if (!bucket) return fail(params.scope === 'preset' ? '预设不存在' : '角色卡不存在');
          if (params.revision && params.revision !== bucket.revision) {
            return fail('正则列表已经变更，请刷新后重试');
          }
          const idx = this._resolveRegexIndex(bucket.list, params);
          if (idx < 0) return fail('正则条目不存在');
          if (typeof params.offset === 'number') {
            const json = JSON.stringify(bucket.list[idx]);
            const start = Math.max(0, Math.floor(params.offset));
            const chunkSize = 48_000;
            const end = Math.min(json.length, start + chunkSize);
            return ok({
              chunk: json.slice(start, end),
              next: end < json.length ? end : null,
            });
          }
          return ok({ regex: bucket.list[idx], scope: bucket.scope });
        }

        case 'story_app_get_regexes': {
          const scope = params.scope || 'global';
          if (scope === 'global') {
            return ok({
              found: true,
              scope,
              regexes: this.storage.getGlobalRegexScripts().map((r, i) => this.core.toTavernRegex(r, i)),
            });
          }
          if (scope === 'preset') {
            const preset = this._resolvePreset(params.targetName || 'in_use');
            if (!preset) return ok({ found: false, scope, regexes: [] });
            return ok({
              found: true,
              scope,
              name: preset.name,
              regexes: (preset.regexScripts || []).map((r, i) => this.core.toTavernRegex(r, i)),
            });
          }
          const card = this._resolveCard(params.targetName || 'current');
          if (!card) return ok({ found: false, scope, regexes: [] });
          return ok({
            found: true,
            scope,
            name: card.name,
            regexes: (card.regexScripts || []).map((r, i) => this.core.toTavernRegex(r, i)),
          });
        }

        case 'story_app_import_regex': {
          const bucket = this._resolveRegexBucket(params.scope, params);
          if (!bucket) return fail(params.scope === 'preset' ? '预设不存在' : '角色卡不存在');
          if (params.revision && params.revision !== bucket.revision) {
            return fail('正则列表已经变更，请刷新后重试');
          }
          const text = this._resolvePayloadText(params, 'json');
          if (!text) return fail('缺少正则 JSON');
          const parsed = this.core.parseRegexImportJson(JSON.parse(text));
          const list = Array.isArray(parsed) ? parsed : [parsed];
          const next = params.mode === 'replace' ? [...list] : [...bucket.list, ...list];
          bucket.save(next);
          this.companionWeb?.notifyStateChanged();
          return ok(this.buildBootstrapPayload(), `已导入 ${list.length} 条正则`);
        }

        case 'story_app_edit_regex': {
          const bucket = this._resolveRegexBucket(params.scope, params);
          if (!bucket) return fail(params.scope === 'preset' ? '预设不存在' : '角色卡不存在');
          if (params.revision && params.revision !== bucket.revision) {
            return fail('正则列表已经变更，请刷新后重试');
          }
          const idx = this._resolveRegexIndex(bucket.list, params);
          if (idx < 0) return fail('正则条目不存在');
          const stagedPatch = this._resolvePayloadText(params, 'patch');
          const patch = stagedPatch ? JSON.parse(stagedPatch) : (params.regex || params);
          const next = [...bucket.list];
          next[idx] = { ...next[idx], ...patch, id: next[idx].id };
          bucket.save(next);
          this.companionWeb?.notifyStateChanged();
          return ok(this.buildBootstrapPayload());
        }

        case 'story_app_manage_regex': {
          const bucket = this._resolveRegexBucket(params.scope, params);
          if (!bucket) return fail(params.scope === 'preset' ? '预设不存在' : '角色卡不存在');
          if (params.revision && params.revision !== bucket.revision) {
            return fail('正则列表已经变更，请刷新后重试');
          }
          const op = String(params.action || params.operation || 'toggle');
          const next = [...bucket.list];
          if (op === 'clear') {
            next.length = 0;
          } else {
            const idx = this._resolveRegexIndex(next, params);
            if (idx < 0) return fail('正则条目不存在');
            if (op === 'delete') {
              next.splice(idx, 1);
            } else if (op === 'toggle') {
              const targetDisabled =
                typeof params.disabled === 'boolean'
                  ? params.disabled
                  : typeof params.enabled === 'boolean'
                    ? !params.enabled
                    : !next[idx].disabled;
              next[idx] = { ...next[idx], disabled: targetDisabled };
            } else if (op === 'move_up' && idx > 0) {
              [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
            } else if (op === 'move_down' && idx < next.length - 1) {
              [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
            }
          }
          bucket.save(next);
          this.companionWeb?.notifyStateChanged();
          return ok(this.buildBootstrapPayload());
        }

        case 'story_app_batch_toggle_regex': {
          const scope = String(params.scope || 'all');
          const targetDisabled =
            typeof params.disabled === 'boolean'
              ? params.disabled
              : typeof params.enabled === 'boolean'
                ? !params.enabled
                : null;
          if (targetDisabled === null) return fail('缺少 disabled/enabled 布尔参数');

          const applyBatch = (bucket) => {
            if (!bucket) return 0;
            let changed = 0;
            const next = bucket.list.map((r) => {
              if (this.core.isRegexSection(r)) return r;
              if (Boolean(r.disabled) === targetDisabled) return r;
              changed += 1;
              return { ...r, disabled: targetDisabled };
            });
            if (changed > 0) bucket.save(next);
            return changed;
          };

          let totalChanged = 0;
          if (scope === 'all') {
            totalChanged += applyBatch(this._resolveRegexBucket('global', params));
            totalChanged += applyBatch(this._resolveRegexBucket('preset', { targetId: params.presetId || 'in_use' }));
            totalChanged += applyBatch(this._resolveRegexBucket('card', { targetId: params.cardId || 'current' }));
          } else {
            const bucket = this._resolveRegexBucket(scope, params);
            if (!bucket) return fail(scope === 'preset' ? '预设不存在' : '角色卡不存在');
            totalChanged += applyBatch(bucket);
          }
          if (totalChanged > 0) this.companionWeb?.notifyStateChanged();
          const scopeLabel = scope === 'all' ? '全部生效正则' : scope === 'global' ? '全局正则' : scope === 'preset' ? '预设正则' : '角色卡正则';
          return ok(
            this.buildBootstrapPayload(),
            `已${targetDisabled ? '关闭' : '开启'}${scopeLabel}（变更 ${totalChanged} 条）`,
          );
        }

        case 'story_app_replace_regexes': {
          const scope = params.scope || 'global';
          const raw = Array.isArray(params.regexes) ? params.regexes : [];
          const converted = raw.map((r) => (this.core.fromTavernRegex ? this.core.fromTavernRegex(r) : r));
          if (scope === 'global') {
            this.storage.saveGlobalRegexScripts(converted);
          } else if (scope === 'preset') {
            const preset = this._resolvePreset(params.targetId || params.targetName || 'in_use');
            if (!preset) return fail('预设不存在');
            preset.regexScripts = converted;
            this.storage.savePreset(preset);
          } else {
            const card = this._resolveCard(params.targetId || params.targetName || 'current');
            if (!card) return fail('角色卡不存在');
            card.regexScripts = converted;
            this.storage.saveCard(card);
          }
          this.companionWeb?.notifyStateChanged();
          return ok({ ok: true, count: converted.length });
        }

        case 'story_app_toggle_card_regex': {
          const card = this._resolveCard(params.cardId || 'current');
          if (!card) return fail('角色卡不存在');
          const r = (card.regexScripts || []).find((s) => s.id === params.regexId || s.id === params.id);
          if (!r) return fail('正则条目不存在');
          r.disabled = params.enabled !== undefined ? !params.enabled : !r.disabled;
          this.storage.saveCard(card);
          this.companionWeb?.notifyStateChanged();
          return ok(this.buildBootstrapPayload());
        }

        // --- Helper Scripts ---
        case 'story_app_import_helper_script': {
          const text = this._resolvePayloadText(params, 'json');
          if (!text) return fail('缺少脚本 JSON');
          const raw = JSON.parse(String(text).replace(/^\uFEFF/, ''));
          const fallbackName =
            typeof params.filename === 'string' && params.filename.trim()
              ? params.filename.trim().replace(/\.json$/i, '')
              : 'Unnamed Script';
          const scripts = this.core.parseHelperScriptImportJson(raw, fallbackName, { preserveMissingId: true });
          const list = Array.isArray(scripts) ? scripts : [scripts];
          const scope = params.scope || 'global';
          if (scope === 'card') {
            const card = this._resolveCard(params.targetId || 'current');
            if (!card) return fail('角色卡不存在');
            card.tavernHelperScripts = [...(card.tavernHelperScripts || []), ...list];
            this.storage.saveCard(card);
          } else if (scope === 'preset') {
            const preset = this._resolvePreset(params.targetId || 'in_use');
            if (!preset) return fail('预设不存在');
            preset.tavernHelperScripts = [...(preset.tavernHelperScripts || []), ...list];
            this.storage.savePreset(preset);
          } else {
            const existing = params.mode === 'replace' ? [] : this.storage.getGlobalHelperScripts();
            const merged = [...existing];
            const preExistingCount = existing.length;
            const replacedIndices = new Set();
            const batchTs = Date.now();
            let batchSeq = 0;
            for (const script of list) {
              const seq = batchSeq++;
              const hasExplicitId = Boolean(script.id);
              let idx = hasExplicitId ? merged.findIndex((cur) => cur.id && cur.id === script.id) : -1;
              if (!hasExplicitId && script.name) {
                idx = merged.findIndex(
                  (cur, i) => i < preExistingCount && !replacedIndices.has(i) && cur.name === script.name,
                );
              }
              const resolvedScript = hasExplicitId
                ? script
                : {
                    ...script,
                    id: (idx >= 0 && merged[idx].id) ? merged[idx].id : `global-script-${batchTs}-${seq}`,
                  };
              if (idx >= 0) {
                merged[idx] = resolvedScript;
                replacedIndices.add(idx);
              } else {
                merged.push(resolvedScript);
              }
            }
            this.storage.saveGlobalHelperScripts(merged);
          }
          return ok(this.buildBootstrapPayload(), `已导入 ${list.length} 个脚本`);
        }

        case 'story_app_toggle_card_helper': {
          const card = this._resolveCard(params.cardId || 'current');
          if (!card) return fail('角色卡不存在');
          const cfg = this.storage.getConfig();
          const list = card.tavernHelperScripts || [];
          const globalHelpers = this.storage.getGlobalHelperScripts();
          const activePreset = this.getActivePreset(cfg);
          const presetHelpers = activePreset?.tavernHelperScripts ?? [];
          const withIds = this.core
            .withHelperScriptIds([...globalHelpers, ...presetHelpers, ...list])
            .slice(globalHelpers.length + presetHelpers.length);
          const idx = this._resolveHelperScriptIndex(
            list,
            { scriptId: params.scriptId, id: params.id, index: params.index },
            withIds,
          );
          if (idx < 0) return fail('脚本不存在');
          const nextHelpers = list.map((s, i) =>
            i === idx ? { ...s, enabled: params.enabled !== undefined ? Boolean(params.enabled) : !s.enabled } : s,
          );
          this.storage.saveCard({ ...card, tavernHelperScripts: nextHelpers });
          return ok(this.buildBootstrapPayload());
        }

        case 'story_app_toggle_global_helper': {
          const cfg = this.storage.getConfig();
          const list = this.storage.getGlobalHelperScripts();
          const activePreset = this.getActivePreset(cfg);
          const activeCard = cfg.activeCardId ? this.storage.getCard(cfg.activeCardId) : null;
          const withIds = this.core
            .withHelperScriptIds([
              ...list,
              ...(activePreset?.tavernHelperScripts ?? []),
              ...(activeCard?.tavernHelperScripts ?? []),
            ])
            .slice(0, list.length);
          const idx = this._resolveHelperScriptIndex(
            list,
            { scriptId: params.scriptId, id: params.id, index: params.index },
            withIds,
          );
          if (idx < 0) return fail('全局脚本不存在');
          const next = list.map((s, i) =>
            i === idx ? { ...s, enabled: params.enabled !== undefined ? Boolean(params.enabled) : !s.enabled } : s,
          );
          this.storage.saveGlobalHelperScripts(next);
          return ok(this.buildBootstrapPayload());
        }

        case 'story_app_delete_global_helper': {
          const cfg = this.storage.getConfig();
          const list = this.storage.getGlobalHelperScripts();
          const activePreset = this.getActivePreset(cfg);
          const activeCard = cfg.activeCardId ? this.storage.getCard(cfg.activeCardId) : null;
          const withIds = this.core
            .withHelperScriptIds([
              ...list,
              ...(activePreset?.tavernHelperScripts ?? []),
              ...(activeCard?.tavernHelperScripts ?? []),
            ])
            .slice(0, list.length);
          const idx = this._resolveHelperScriptIndex(
            list,
            { scriptId: params.scriptId, id: params.id, index: params.index },
            withIds,
          );
          if (idx < 0) return fail('全局脚本不存在');
          const next = list.filter((_, i) => i !== idx);
          this.storage.saveGlobalHelperScripts(next);
          return ok(this.buildBootstrapPayload());
        }

        // --- Chat Slots & Turns ---
        case 'story_app_new_chat_slot': {
          const cfg = this.storage.getConfig();
          if (!cfg.activeCardId) return fail('请先选择角色卡');
          const created = this.storyLog.createSlot(cfg.activeCardId);
          cfg.activeChatSlots = { ...(cfg.activeChatSlots || {}), [cfg.activeCardId]: created.slotId };
          this.storage.saveConfig(cfg);
          this._syncSessionToStoryKey(cfg, created.storyKey, { clearOpeningCache: true });
          this.companionWeb?.notifyStateChanged();
          return ok(this.buildBootstrapPayload(), '已创建新存档位');
        }

        case 'story_app_switch_chat_slot': {
          const cfg = this.storage.getConfig();
          if (!cfg.activeCardId) return fail('请先选择角色卡');
          cfg.activeChatSlots = { ...(cfg.activeChatSlots || {}), [cfg.activeCardId]: String(params.slotId || 'default') };
          this.storage.saveConfig(cfg);
          this._syncSessionToStoryKey(cfg);
          this.companionWeb?.notifyStateChanged();
          return ok(this.buildBootstrapPayload());
        }

        case 'story_app_delete_chat_slot': {
          const cfg = this.storage.getConfig();
          if (!cfg.activeCardId) return fail('请先选择角色卡');
          const slotId = String(params.slotId || '');
          if (!slotId || slotId === 'default') return fail('默认存档位不可删除');
          const targetStoryKey = this.core.resolveStoryKey(cfg.activeCardId, slotId);
          this.storyLog.deleteSlot(targetStoryKey);
          const sessionForCleanup = this.storage.getSession(DEFAULT_SESSION_ID);
          let cleaned = false;
          if (sessionForCleanup.scopedVariables?.chatByStoryKey && targetStoryKey in sessionForCleanup.scopedVariables.chatByStoryKey) {
            delete sessionForCleanup.scopedVariables.chatByStoryKey[targetStoryKey];
            cleaned = true;
          }
          if (sessionForCleanup.scopedVariables?.scriptByStoryKey && targetStoryKey in sessionForCleanup.scopedVariables.scriptByStoryKey) {
            delete sessionForCleanup.scopedVariables.scriptByStoryKey[targetStoryKey];
            cleaned = true;
          }
          if (sessionForCleanup.openingStatDataByStoryKey && targetStoryKey in sessionForCleanup.openingStatDataByStoryKey) {
            delete sessionForCleanup.openingStatDataByStoryKey[targetStoryKey];
            cleaned = true;
          }
          if (cleaned) this.storage.saveSession(sessionForCleanup);
          if (cfg.activeChatSlots?.[cfg.activeCardId] === slotId) {
            cfg.activeChatSlots = { ...(cfg.activeChatSlots || {}), [cfg.activeCardId]: 'default' };
            this.storage.saveConfig(cfg);
            this._syncSessionToStoryKey(cfg);
            this.companionWeb?.notifyStateChanged();
          }
          return ok(this.buildBootstrapPayload());
        }

        case 'story_app_import_chat_history': {
          const text = this._resolvePayloadText(params, 'jsonl');
          if (!text) return fail('缺少聊天记录 JSONL 内容');
          const cfg = this.storage.getConfig();
          if (!cfg.activeCardId) return fail('请先选择角色卡');
          const card = this.storage.getCard(cfg.activeCardId);
          const greetings = card ? [card.firstMessage, ...(card.alternateGreetings ?? [])] : undefined;
          const parsed = this.core.parseSillyTavernChatJsonl(text, {
            greetings,
            fallbackUserName: cfg.userName || 'User',
          });
          const storyKey = this.getActiveStoryKey(cfg);
          if (Array.isArray(parsed?.turns) && parsed.turns.length > 0) {
            this.storyLog.replaceTurns(storyKey, parsed.turns);
            if (parsed.greetingIndex !== undefined) {
              cfg.activeGreetingIndices = {
                ...(cfg.activeGreetingIndices || {}),
                [storyKey]: parsed.greetingIndex,
              };
              this.storage.saveConfig(cfg);
            }
            this._syncSessionToStoryKey(cfg, storyKey, { clearOpeningCache: true });
            this.companionWeb?.notifyStateChanged();
            return ok(this.buildBootstrapPayload(), `已导入 ${parsed.turns.length} 楼历史对话`);
          }
          return fail('未解析到有效楼层');
        }

        case 'story_app_append_turn': {
          const res = this.commitReply({
            replyText: String(params.narrative || params.content || ''),
            userInput: params.userMessage,
            mode: 'rp',
            trigger: 'append',
            turnNonce: `append_${Date.now()}`,
          });
          if (!res.ok) return fail(res.errorMessage);
          return ok(this.buildBootstrapPayload(), `已追加第 #${res.turn.index} 楼`);
        }

        case 'story_app_edit_turn': {
          const cfg = this.storage.getConfig();
          const storyKey = this.getActiveStoryKey(cfg);
          const turns = this.storyLog.readTurns(storyKey);
          const idx = turns.findIndex(
            (t) =>
              (params.turnId && t.turnId === params.turnId) ||
              (params.index !== undefined && t.index === Number(params.index)),
          );
          if (idx < 0) return fail('未找到目标楼层');
          if (typeof params.narrative === 'string') turns[idx].narrative = params.narrative;
          if (typeof params.userMessage === 'string') turns[idx].userMessage = params.userMessage;
          this.storyLog.replaceTurns(storyKey, turns);
          return ok({ ...this.buildBootstrapPayload(), _modeCDirtyReason: 'edit_turn' }, `已更新第 #${turns[idx].index} 楼`);
        }

        case 'story_app_edit_turn_summary': {
          const cfg = this.storage.getConfig();
          const storyKey = this.getActiveStoryKey(cfg);
          const turns = this.storyLog.readTurns(storyKey);
          const idx = turns.findIndex(
            (t) =>
              (params.turnId && t.turnId === params.turnId) ||
              (params.index !== undefined && t.index === Number(params.index)),
          );
          if (idx < 0) return fail('未找到目标楼层');
          const nextSummary = typeof params.summary === 'string' ? params.summary : '';
          turns[idx].memorySummary = nextSummary;
          if (turns[idx].statsSnapshot && typeof turns[idx].statsSnapshot === 'object') {
            turns[idx].statsSnapshot = { ...turns[idx].statsSnapshot, summary: nextSummary };
          }
          this.storyLog.replaceTurns(storyKey, turns);
          this._syncSessionToStoryKey(cfg, storyKey);
          this.companionWeb?.notifyStateChanged();
          return ok(this.buildBootstrapPayload());
        }

        case 'story_app_rollback_turn': {
          const cfg = this.storage.getConfig();
          const storyKey = this.getActiveStoryKey(cfg);
          const turns = this.storyLog.readTurns(storyKey);
          let kept;
          if (typeof params.turnId === 'string' && params.turnId.trim()) {
            kept = this.storyLog.rollbackToTurn(storyKey, params.turnId.trim(), Boolean(params.inclusive));
          } else {
            const keepCount =
              typeof params.keepCount === 'number'
                ? Math.max(0, params.keepCount)
                : typeof params.targetFloor === 'number'
                  ? Math.max(0, params.targetFloor)
                  : Math.max(0, turns.length - 1);
            kept = turns.slice(0, keepCount);
            this.storyLog.replaceTurns(storyKey, kept);
          }
          this._syncSessionToStoryKey(cfg, storyKey, { clearOpeningCache: kept.length === 0 });
          this.companionWeb?.notifyStateChanged();
          return ok({ ...this.buildBootstrapPayload(), _modeCDirtyReason: 'rollback_turn' }, `已回滚至第 #${kept.length} 楼`);
        }

        case 'story_app_prepare_fork': {
          const resume = this.buildRotateResumePrompt({ reason: params.reason || 'ui_fork' });
          this.storage.setPendingFork({ createdAt: new Date().toISOString(), reason: params.reason || 'ui_fork' });
          return ok({ ok: true, resumePrompt: resume.promptText, promptText: resume.promptText, floorCount: resume.floorCount });
        }

        case 'story_app_get_earlier_turns': {
          const cfg = this.storage.getConfig();
          const storyKey = this.getActiveStoryKey(cfg);
          const allTurns = this.storyLog.readTurns(storyKey);
          const limit = Math.max(1, Math.min(200, Number(params.limit || 50)));
          const offset = Math.max(0, Number(params.offset || 0));
          const earlier = allTurns.slice(0, Math.max(0, allTurns.length - 200));
          const slice = earlier.slice(Math.max(0, earlier.length - offset - limit), earlier.length - offset);
          return ok({ turns: slice, totalEarlier: earlier.length, earlierFloorCount: this.core.countStoryFloors(earlier) });
        }

        case 'story_app_get_turn_stat_data': {
          const cfg = this.storage.getConfig();
          const storyKey = this.getActiveStoryKey(cfg);
          const ids = Array.isArray(params.turnIds) ? params.turnIds : params.turnId ? [params.turnId] : [];
          const activeCardId = cfg.activeCardId || 'default';
          const activeSlot = cfg.activeChatSlots?.[activeCardId] || 'default';
          const scopeMatches =
            (params.cardId === undefined || String(params.cardId) === activeCardId) &&
            (params.chatSlot === undefined || String(params.chatSlot) === activeSlot);
          const byId = scopeMatches ? this.storyLog.readSnapshots(storyKey, ids) : undefined;
          if (Array.isArray(params.turnIds)) {
            const snapshots = {};
            for (const id of params.turnIds) {
              const raw = byId?.get(id);
              snapshots[id] = raw == null ? null : this.core.readableMvuData(raw);
            }
            return ok({ snapshots });
          }
          const statData = byId?.get(params.turnId);
          return ok(
            statData === undefined
              ? { found: false }
              : { found: true, statData: this.core.readableMvuData(statData) },
          );
        }

        // --- Variables & Greetings & Personas ---
        case 'story_app_set_stat_data': {
          if (!params.statData || typeof params.statData !== 'object' || Array.isArray(params.statData)) {
            return fail('无效的 statData 参数');
          }
          const expected = params.expected && typeof params.expected === 'object' ? params.expected : null;
          const messageVariables = Boolean(params.messageVariables);
          const receiptOnly = Boolean(params.receiptOnly);
          if (messageVariables && !expected) {
            return fail('Message writes require the active card, slot and turn.');
          }
          const cfg = this.storage.getConfig();
          const cardId = cfg.activeCardId || 'default';
          const chatSlot = cfg.activeChatSlots?.[cardId] || 'default';
          const storyKey = this.getActiveStoryKey(cfg);
          const card = cfg.activeCardId ? this.storage.getCard(cfg.activeCardId) : null;
          const greetingIndex = Math.max(
            0,
            Math.min(card?.alternateGreetings?.length ?? 0, cfg.activeGreetingIndices?.[storyKey] ?? 0),
          );
          if (expected) {
            if (
              cardId !== expected.cardId ||
              chatSlot !== expected.chatSlot ||
              greetingIndex !== expected.greetingIndex ||
              !this.storyLog.checkLatestSnapshot(
                storyKey,
                expected.turnId ?? null,
                messageVariables ? params.statData : undefined,
              )
            ) {
              return fail('楼层或存档已切换，已取消过期的变量写入');
            }
          }
          const session = this.storage.getSession(DEFAULT_SESSION_ID);
          session.statData = params.statData;
          session.statDataStoryKey = storyKey;
          if (this.storyLog.readTurns(storyKey).length === 0) {
            session.openingStatDataByStoryKey = {
              ...(session.openingStatDataByStoryKey || {}),
              [storyKey]: { greetingIndex, statData: params.statData },
            };
          } else if (session.openingStatDataByStoryKey && storyKey in session.openingStatDataByStoryKey) {
            delete session.openingStatDataByStoryKey[storyKey];
          }
          this.storage.saveSession(session);
          this.companionWeb?.notifyStateChanged();
          return ok(
            receiptOnly
              ? { statData: this.core.readableMvuData(session.statData ?? {}) }
              : this.buildBootstrapPayload(),
          );
        }

        case 'story_app_reset_stat_data': {
          const cfg = this.storage.getConfig();
          const storyKey = this.getActiveStoryKey(cfg);
          const card = cfg.activeCardId ? this.storage.getCard(cfg.activeCardId) : null;
          const mode = params.mode === 'clear' ? 'clear' : 'reinit';
          const greetingIdx = Math.max(
            0,
            Math.min(card?.alternateGreetings?.length ?? 0, cfg.activeGreetingIndices?.[storyKey] ?? 0),
          );
          const extraLorebooks = card ? this._collectExtraLorebooksForStory(cfg, card, storyKey) : [];
          const nextStatData =
            mode === 'reinit' && card
              ? this._initCardMvuIfEmpty(card, cfg.userName || 'User', greetingIdx, extraLorebooks)
              : {};
          const session = this.storage.getSession(DEFAULT_SESSION_ID);
          if (session.openingStatDataByStoryKey && storyKey in session.openingStatDataByStoryKey) {
            delete session.openingStatDataByStoryKey[storyKey];
          }
          session.statData = nextStatData;
          session.statDataStoryKey = storyKey;
          session.storyContextEpoch = (session.storyContextEpoch ?? 0) + 1;
          this.storage.saveSession(session);
          const turns = this.storyLog.readTurns(storyKey);
          if (turns.length > 0) {
            this.storyLog.checkLatestSnapshot(storyKey, turns[turns.length - 1].turnId, nextStatData);
          }
          this.companionWeb?.notifyStateChanged();
          return ok(
            this.buildBootstrapPayload(),
            Object.keys(nextStatData).length > 0 ? '已重置为当前角色卡初始 MVU 变量' : '已清空当前角色卡 MVU 变量',
          );
        }

        case 'story_app_reset_session_state': {
          const cfg = this.storage.getConfig();
          const storyKey = this.getActiveStoryKey(cfg);
          const turns = this.storyLog.readTurns(storyKey);
          if (turns.length > 0) {
            const cleanedTurns = turns.map((turn) => {
              if (!turn || typeof turn !== 'object' || !('statsSnapshot' in turn)) return turn;
              const { statsSnapshot: _omitted, ...rest } = turn;
              return rest;
            });
            this.storyLog.replaceTurns(storyKey, cleanedTurns);
          }
          this._syncSessionToStoryKey(cfg, storyKey);
          this.companionWeb?.notifyStateChanged();
          return ok(this.buildBootstrapPayload(), '已重置当前角色卡基础状态栏');
        }

        case 'story_app_set_chat_variables': {
          const cfg = this.storage.getConfig();
          const storyKey = this.getActiveStoryKey(cfg);
          const session = this.storage.getSession(DEFAULT_SESSION_ID);
          session.scopedVariables = session.scopedVariables || {};
          session.scopedVariables.chatByStoryKey = session.scopedVariables.chatByStoryKey || {};
          session.scopedVariables.chatByStoryKey[storyKey] =
            params.variables && typeof params.variables === 'object' ? params.variables : {};
          this.storage.saveSession(session);
          return ok({ ok: true, chatVariables: session.scopedVariables.chatByStoryKey[storyKey] });
        }

        case 'story_app_set_scoped_vars': {
          const cfg = this.storage.getConfig();
          const storyKey = this.getActiveStoryKey(cfg);
          const cardId = cfg.activeCardId || 'default';
          const presetId = cfg.activePresetId || 'default';
          const session = this.storage.getSession(DEFAULT_SESSION_ID);
          session.scopedVariables = session.scopedVariables || {};
          const sv = session.scopedVariables;
          const data = params.data && typeof params.data === 'object' ? params.data : {};
          if (params.scope === 'global') sv.global = data;
          else if (params.scope === 'preset') sv.presetById = { ...(sv.presetById || {}), [presetId]: data };
          else if (params.scope === 'character') sv.charByCardId = { ...(sv.charByCardId || {}), [cardId]: data };
          else if (params.scope === 'script') sv.scriptByStoryKey = { ...(sv.scriptByStoryKey || {}), [storyKey]: data };
          else sv.chatByStoryKey = { ...(sv.chatByStoryKey || {}), [storyKey]: data };
          this.storage.saveSession(session);
          return ok({ ok: true, scope: params.scope || 'chat', data });
        }

        case 'story_app_select_greeting': {
          const cfg = this.storage.getConfig();
          const storyKey = this.getActiveStoryKey(cfg);
          const card = cfg.activeCardId ? this.storage.getCard(cfg.activeCardId) : null;
          const total = card ? 1 + (card.alternateGreetings?.length ?? 0) : 1;
          const clamped = Math.max(0, Math.min(total - 1, Number(params.index ?? 0)));
          cfg.activeGreetingIndices = {
            ...(cfg.activeGreetingIndices || {}),
            [storyKey]: clamped,
          };
          this.storage.saveConfig(cfg);
          if (this.storyLog.readTurns(storyKey).length === 0) {
            this._syncSessionToStoryKey(cfg, storyKey, { clearOpeningCache: true });
            this.companionWeb?.notifyStateChanged();
          }
          return ok(this.buildBootstrapPayload());
        }

        case 'story_app_edit_greeting': {
          const cfg = this.storage.getConfig();
          const card = cfg.activeCardId ? this.storage.getCard(cfg.activeCardId) : null;
          if (!card) return fail('请先选择角色卡');
          const idx = Math.max(0, Number(params.index ?? 0));
          const text = String(params.text ?? params.content ?? '');
          if (idx === 0) card.firstMessage = text;
          else {
            card.alternateGreetings = [...(card.alternateGreetings || [])];
            card.alternateGreetings[idx - 1] = text;
          }
          this.storage.saveCard(card);
          const storyKey = this.getActiveStoryKey(cfg);
          if (this.storyLog.readTurns(storyKey).length === 0 && (cfg.activeGreetingIndices?.[storyKey] ?? 0) === idx) {
            this._syncSessionToStoryKey(cfg, storyKey, { clearOpeningCache: true });
          }
          return ok(this.buildBootstrapPayload());
        }

        case 'story_app_user_personas': {
          let config = this.storage.getConfig();
          if (params.change && typeof params.change === 'object') {
            const patch = this.core.changeUserPersona(config, params.change, params.revision);
            config = { ...config, ...patch };
            this.storage.saveConfig(config);
            this.companionWeb?.notifyStateChanged();
          }
          const library = this.core.readUserPersonas(config);
          return ok({
            ...library,
            revision: this.core.personaRevision(library),
            ...(config.legacyUserName ? { legacyUserName: config.legacyUserName } : {}),
          });
        }

        // --- Director Input Quarantine ---
        case 'story_app_stage_director_input': {
          const cfg = this.storage.getConfig();
          const storyKey = this.getActiveStoryKey(cfg);
          const submissionId = typeof params.submissionId === 'string' ? params.submissionId.trim() : '';
          if (submissionId && this.canceledSubmissions.has(submissionId)) {
            return fail(`该提交已取消隔离: ${submissionId}`);
          }
          if (submissionId) {
            this.stagedSubmissions.set(submissionId, {
              submissionId,
              text: typeof params.text === 'string' ? params.text : '',
              source: typeof params.source === 'string' ? params.source : 'ui',
              imTarget: params.imTarget,
              injectedPrompts: Array.isArray(params.injectedPrompts) ? params.injectedPrompts : [],
              promptsOnly: Boolean(params.promptsOnly),
              stagedAt: Date.now(),
            });
          }
          return ok({ ok: true, nextTurnIndex: this.storyLog.readTurns(storyKey).length + 1, submissionId: submissionId || null });
        }

        case 'story_app_cancel_submission': {
          const submissionId = typeof params.submissionId === 'string' ? params.submissionId.trim() : '';
          if (submissionId) {
            this.stagedSubmissions.delete(submissionId);
            this.canceledSubmissions.add(submissionId);
            if (this.canceledSubmissions.size > 500) {
              const first = this.canceledSubmissions.values().next().value;
              if (first !== undefined) this.canceledSubmissions.delete(first);
            }
          } else {
            this.stagedSubmissions.clear();
          }
          return ok({ ok: true, canceled: true, submissionId: submissionId || null });
        }

        // --- Exports & Previews & Rewrite ---
        case 'story_app_save_export': {
          const exportsDir = path.join(this.tavernDataDir, 'exports');
          fs.mkdirSync(exportsDir, { recursive: true });
          const rawName = path.basename(String(params.filename || `export-${Date.now()}.json`)).replace(/[^a-zA-Z0-9._\-\u4e00-\u9fa5]/g, '_');
          const outPath = path.join(exportsDir, rawName);
          const content =
            params.base64
              ? Buffer.from(String(params.base64), 'base64')
              : String(params.content ?? params.data ?? '');
          fs.writeFileSync(outPath, content);
          return ok({ ok: true, path: outPath, filename: rawName });
        }

        case 'story_app_preview_sensitive_filter': {
          const cfg = this.storage.getConfig();
          const fCfg = this.core.resolveSensitiveWordFilterConfig(params.config || cfg.sensitiveWordFilter);
          const sample = String(params.text || '示例敏感词测试文本');
          const filtered = this.core.filterSensitiveWordsToBopomofo(sample, fCfg);
          return ok({ ok: true, output: filtered, result: filtered });
        }

        case 'story_app_preview_prompt_padding': {
          const cfg = this.storage.getConfig();
          const pCfg = this.core.resolvePromptPaddingConfig(params.config || cfg.promptPadding);
          const block = this.core.buildPromptPaddingBlock(pCfg, { seed: Number(params.seed || 1) });
          return ok({ ok: true, preview: block || '', charCount: (block || '').length });
        }

        case 'story_app_rewrite_control': {
          const op = String(params.operation || params.action || 'get');
          if (op === 'get' || op === 'status') {
            const doc = this.storage.getRewriteDocument();
            return ok({ ok: true, document: doc, summary: this.core.summarizeRewriteDocument(doc) });
          }
          if (op === 'import' || op === 'save') {
            const text = this._resolvePayloadText(params, 'document');
            if (!text) return fail('缺少改写规则文档');
            const norm = this.core.normalizeRewriteDocument(JSON.parse(text));
            this.storage.saveRewriteDocument(norm);
            return ok({ ok: true, summary: this.core.summarizeRewriteDocument(norm) });
          }
          return ok({ ok: true, summary: this.core.summarizeRewriteDocument(this.storage.getRewriteDocument()) });
        }

        // --- Table DB (Isolated Config + Template Support) ---
        case 'story_app_get_table_db_status': {
          return ok(this._getTableDbSnapshot());
        }

        case 'story_app_update_table_db_config': {
          const cfg = this.storage.getConfig();
          cfg.tableDatabase = { ...(cfg.tableDatabase || {}), ...params };
          this.storage.saveConfig(cfg);
          return ok(this._getTableDbSnapshot());
        }

        case 'story_app_import_table_db_template': {
          const text = this._resolvePayloadText(params, 'template');
          if (!text) return fail('缺少表格模板 JSON');
          const tpl = this.core.parseShujukuTemplateJson(JSON.parse(text));
          const cfg = this.storage.getConfig();
          cfg.tableDatabase = { ...(cfg.tableDatabase || {}), templateJson: tpl };
          this.storage.saveConfig(cfg);
          return ok(this._getTableDbSnapshot(), '已导入表格模板');
        }

        case 'story_app_export_table_db_template': {
          const cfg = this.storage.getConfig();
          const tdCfg = this.core.resolveTableDatabaseConfig(cfg.tableDatabase);
          const obj = this.core.exportShujukuTemplateObject(tdCfg.templateJson);
          return ok({ ok: true, template: obj, json: JSON.stringify(obj, null, 2) });
        }

        case 'story_app_export_table_db': {
          return ok({ ok: true, data: this._getTableDbSnapshot() });
        }

        case 'story_app_mutate_table_db_row': {
          const cfg = this.storage.getConfig();
          const storyKey = this.getActiveStoryKey(cfg);
          const state = this.storage.getStoryTableDatabase(storyKey) || this.core.createStoryTableDatabaseState();
          this.storage.saveStoryTableDatabase(storyKey, state);
          return ok(this._getTableDbSnapshot());
        }

        case 'story_app_run_table_db': {
          return ok({ ...this._getTableDbSnapshot(), skipped: true, note: 'Mode C 独立模式不自动触发外部后台模型填表' });
        }

        // --- Analyzer (Isolated Safe Status & Config) ---
        case 'story_app_get_analyzer_status': {
          return ok(this._getAnalyzerSnapshot());
        }

        case 'story_app_update_analyzer_config': {
          const cfg = this.storage.getConfig();
          cfg.periodicAnalyzer = { ...(cfg.periodicAnalyzer || {}), ...params };
          this.storage.saveConfig(cfg);
          return ok(this._getAnalyzerSnapshot());
        }

        case 'story_app_update_analyzer_entry': {
          const cfg = this.storage.getConfig();
          const storyKey = this.getActiveStoryKey(cfg);
          const book = this.storage.getChatAnalysisLorebook(storyKey) || { id: `ana-${storyKey}`, name: 'Analyzer', entries: [] };
          const idx = (book.entries || []).findIndex((e) => String(e.uid) === String(params.uid));
          if (idx >= 0) {
            book.entries[idx] = { ...book.entries[idx], ...(params.patch || params) };
            this.storage.saveChatAnalysisLorebook(storyKey, book);
          }
          return ok(this._getAnalyzerSnapshot());
        }

        case 'story_app_run_analyzer':
        case 'story_app_rollback_analyzer':
        case 'story_app_fetch_analyzer_models': {
          return ok({ ...this._getAnalyzerSnapshot(), models: [], skipped: true });
        }

        // --- Extensions / Media / Settings ---
        case 'story_app_get_extension_settings': {
          const settings = this.storage.getExtensionSettings(params.extId || params.name || 'default');
          return ok({ settings: settings || {} });
        }

        case 'story_app_save_extension_settings': {
          this.storage.saveExtensionSettings(
            String(params.extId || params.name || 'default'),
            params.settings && typeof params.settings === 'object' ? params.settings : {},
          );
          return ok({ ok: true });
        }

        case 'story_app_managed_extension': {
          const op = String(params.action || params.operation || 'list');
          if (op === 'delete' && params.id) {
            this.storage.deleteManagedExtension(String(params.id));
          }
          return ok({ ok: true, extensions: this.storage.listManagedExtensions() });
        }

        case 'story_app_st_media': {
          const op = String(params.action || params.operation || 'list');
          if (op === 'list') return ok({ ok: true, items: this.storage.listUserMedia() });
          if (op === 'delete' && params.name) {
            this.storage.deleteUserMedia(String(params.name));
            return ok({ ok: true, items: this.storage.listUserMedia() });
          }
          return ok({ ok: true, items: this.storage.listUserMedia() });
        }

        // --- Host-Isolated Safe Stubs (So Settings Tabs Never Crash) ---
        case 'story_app_proxy_chat_api': {
          return ok({ enabled: false, modeCRuntime: true, note: 'Mode C 独立守护进程不启用外部 API 代理' });
        }

        case 'story_app_update_companion_web': {
          const currentCfg = this.storage.getConfig();
          const prevComp = this._normalizeModeCCompanionConfig(currentCfg.companionWeb);
          const patch = params && typeof params === 'object' ? params : {};
          const rawPort = patch.port !== undefined ? Number(patch.port) : prevComp.port;
          if (!Number.isInteger(rawPort) || rawPort < 1024 || rawPort > 65535) {
            return fail('手机伴侣端口必须是 1024–65535 之间的整数。');
          }
          if (FORBIDDEN_MODE_C_COMPANION_PORTS.has(rawPort)) {
            return fail(`端口 ${rawPort} 已被保留（18765 属于原版 Tavern-In-AGY，19876 属于 Mode C 主服务），请改用 ${DEFAULT_MODE_C_COMPANION_PORT} 或其他空闲端口。`);
          }
          const nextComp = this._normalizeModeCCompanionConfig({
            ...prevComp,
            ...(typeof patch.enabled === 'boolean' ? { enabled: patch.enabled } : {}),
            ...(patch.bindMode === 'lan' || patch.bindMode === 'loopback' ? { bindMode: patch.bindMode } : {}),
            port: rawPort,
          });
          this.storage.saveConfig({ ...currentCfg, companionWeb: nextComp });
          if (this.companionWeb) {
            await this.companionWeb.syncFromConfig(nextComp);
          }
          return ok(this.buildBootstrapPayload());
        }

        case 'story_app_rotate_companion_secret': {
          if (!this.companionWeb) {
            return fail('手机伴侣管理器尚未初始化。');
          }
          const nextStatus = this.companionWeb.rotateSecret();
          return ok({
            companionWebStatus: {
              ...nextStatus,
              modeCRuntime: true,
              isolatedPortDefault: DEFAULT_MODE_C_COMPANION_PORT,
            },
          });
        }

        case 'story_app_companion_poll_inbox': {
          if (this.companionWeb) {
            this.companionWeb.recordDesktopRelayHeartbeat();
          }
          // In Mode C, server.mjs directly drains the companion inbox into dispatchSend()
          // so desktop UI never double-dispatches or gets stuck on field shape mismatches.
          return ok({
            message: null,
            companionWebStatus: this.getCompanionWebStatus(),
          });
        }

        case 'story_app_companion_report_result': {
          if (this.companionWeb && params && typeof params.id === 'string') {
            this.companionWeb.reportDesktopSendOutcome(params.id, Boolean(params.ok), params.error ? String(params.error) : undefined);
          }
          return ok({ ok: true });
        }

        case 'story_app_get_mobile_push': {
          if (!this.mobileNotifier) {
            return ok({ supported: false });
          }
          return ok({
            supported: true,
            config: this.mobileNotifier.getClientConfig(this.getCompanionWebStatus()),
          });
        }

        case 'story_app_update_mobile_push': {
          if (!this.mobileNotifier) {
            return fail('推送模块尚未初始化');
          }
          try {
            this.mobileNotifier.updateConfig(params && typeof params === 'object' ? params : {});
            return ok(
              {
                supported: true,
                config: this.mobileNotifier.getClientConfig(this.getCompanionWebStatus()),
              },
              '手机后台推送配置已保存',
            );
          } catch (err) {
            return fail(err instanceof Error ? err.message : String(err));
          }
        }

        case 'story_app_test_mobile_push': {
          if (!this.mobileNotifier) {
            return fail('推送模块尚未初始化');
          }
          const testRes = await this.mobileNotifier.sendTest({
            companionStatus: this.getCompanionWebStatus(),
          });
          if (!testRes.ok) {
            return fail(testRes.error || '测试推送发送失败');
          }
          return ok(
            {
              ok: true,
              result: testRes,
              config: this.mobileNotifier.getClientConfig(this.getCompanionWebStatus()),
            },
            '测试推送已发送',
          );
        }

        case 'story_app_update_im_bridge':
        case 'story_app_im_test_send': {
          return ok({ enabled: false, running: false, modeCRuntime: true, note: '此项为原 AGY 专属设置，Mode C 模式下已安全隔离' });
        }

        case 'story_app_im_poll_inbox': {
          return ok({ items: [] });
        }

        default: {
          return fail(`Mode C 独立守护进程暂不支持该动作: ${action}`);
        }
      }
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err));
    }
  }
}
