import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { readUserPersonas } from './user-personas.js';
import { addCardMediaOrigins, extractOriginsFromText, extractTavernHelperScripts, mergeTavernHelperScripts, } from './card-parser.js';
import { createDefaultConfig, createDefaultState, } from './types.js';
export const DEFAULT_PLUGIN_DATA_DIR = path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'tavern-in-agy');
const LEGACY_INSTALL_DATA_DIR = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'tavern-in-agy', 'data');
// Stored OUTSIDE the installed program directory so atomic directory-swap updates never strand it.
const RUNTIME_DATA_DIR_POINTER = path.join(DEFAULT_PLUGIN_DATA_DIR, '.runtime-data-dir');
const LEGACY_INSTALL_DIR_POINTER = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'tavern-in-agy', '.runtime-data-dir');
function hasLegacyStoreData(dir) {
    try {
        if (!fs.existsSync(dir))
            return false;
        return (fs.existsSync(path.join(dir, 'config.json')) ||
            fs.existsSync(path.join(dir, 'cards')) ||
            fs.existsSync(path.join(dir, 'stories')));
    }
    catch {
        return false;
    }
}
export function resolveDataDir(override) {
    if (override)
        return path.resolve(override);
    if (process.env.TAVERN_DATA_DIR)
        return path.resolve(process.env.TAVERN_DATA_DIR);
    if (process.env.PLUGIN_DATA)
        return path.resolve(process.env.PLUGIN_DATA);
    if (!process.env.VITEST) {
        for (const pointerPath of [RUNTIME_DATA_DIR_POINTER, LEGACY_INSTALL_DIR_POINTER]) {
            if (!fs.existsSync(pointerPath))
                continue;
            try {
                const pointed = fs.readFileSync(pointerPath, 'utf8').trim();
                if (pointed) {
                    ensureDir(pointed);
                    return path.resolve(pointed);
                }
            }
            catch {
                // try next pointer candidate
            }
        }
    }
    // Continue using legacy install-dir data only when it already holds real user data
    // (the lifecycle installer migrates it to DEFAULT_PLUGIN_DATA_DIR before swapping).
    if (!process.env.VITEST && hasLegacyStoreData(LEGACY_INSTALL_DATA_DIR)) {
        return path.resolve(LEGACY_INSTALL_DATA_DIR);
    }
    return path.resolve(DEFAULT_PLUGIN_DATA_DIR);
}
/**
 * Publishes the active plugin data directory path so detached plugin sidecars
 * (which do not always inherit PLUGIN_DATA) resolve the exact same store as MCP & hooks.
 */
export function publishRuntimeDataDirPointer(dataDir) {
    if (process.env.VITEST)
        return;
    try {
        const resolved = path.resolve(dataDir);
        for (const pointerPath of [RUNTIME_DATA_DIR_POINTER, LEGACY_INSTALL_DIR_POINTER]) {
            try {
                if (fs.existsSync(pointerPath) && fs.readFileSync(pointerPath, 'utf8').trim() === resolved)
                    continue;
                ensureDir(path.dirname(pointerPath));
                const tmp = `${pointerPath}.${process.pid}.${Date.now()}.tmp`;
                fs.writeFileSync(tmp, resolved + '\n', 'utf8');
                renameWithRetry(tmp, pointerPath);
            }
            catch {
                // best-effort for individual pointer location
            }
        }
    }
    catch {
        // non-fatal best-effort hint for sidecar discovery
    }
}
function ensureDir(dir) {
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
}
function sleepSync(ms) {
    if (ms <= 0)
        return;
    try {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    }
    catch {
        const end = Date.now() + ms;
        while (Date.now() < end) {
            // fallback spin for environments without SharedArrayBuffer
        }
    }
}
/**
 * Windows-safe atomic rename with brief retry backoff on transient EPERM/EACCES/EBUSY
 * caused by concurrent MCP/hook processes or antivirus/indexer locks, plus guaranteed `.tmp` cleanup.
 */
export function renameWithRetry(tmpPath, filePath, maxAttempts = 6) {
    let lastErr;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
            fs.renameSync(tmpPath, filePath);
            return;
        }
        catch (err) {
            lastErr = err;
            const code = err?.code;
            if (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY') {
                sleepSync(12 * (attempt + 1));
                continue;
            }
            break;
        }
    }
    try {
        if (fs.existsSync(tmpPath))
            fs.unlinkSync(tmpPath);
    }
    catch {
        // ignore cleanup failure
    }
    throw lastErr;
}
function writeJsonAtomic(filePath, data) {
    ensureDir(path.dirname(filePath));
    const nonce = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}`;
    const tmpPath = `${filePath}.${nonce}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    renameWithRetry(tmpPath, filePath);
}
function readJsonSafe(filePath) {
    if (!fs.existsSync(filePath))
        return null;
    for (let attempt = 0; attempt < 4; attempt++) {
        try {
            return JSON.parse(fs.readFileSync(filePath, 'utf8'));
        }
        catch (err) {
            const code = err?.code;
            if (attempt < 3 && (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY' || err instanceof SyntaxError)) {
                sleepSync(10 * (attempt + 1));
                continue;
            }
            return null;
        }
    }
    return null;
}
function safeId(id) {
    return id.replace(/[^a-zA-Z0-9_\-\u4e00-\u9fa5]/g, '_');
}
function hydrateLegacyCardHelperScripts(card) {
    const ext = card.customExtensions;
    if (!ext || typeof ext !== 'object')
        return card;
    const legacyKeys = ['TavernHelper', 'TavernHelper_scripts', 'tavern_helper_scripts'];
    const legacyRaw = legacyKeys
        .map((key) => ext[key])
        .filter((entry) => entry !== undefined);
    if (legacyRaw.length === 0)
        return card;
    const extraOrigins = new Set(card.resourceOrigins ?? []);
    const extracted = legacyRaw.flatMap((entry) => extractTavernHelperScripts(entry, extraOrigins));
    const cleanedEntries = Object.entries(ext).filter(([key]) => key !== 'TavernHelper' &&
        key !== 'TavernHelper_scripts' &&
        key !== 'tavern_helper_scripts');
    const nextCustomExtensions = cleanedEntries.length > 0 ? Object.fromEntries(cleanedEntries) : undefined;
    const mergedScripts = extracted.length > 0
        ? mergeTavernHelperScripts(card.tavernHelperScripts, extracted)
        : card.tavernHelperScripts;
    const nextOrigins = extraOrigins.size > 0 ? Array.from(extraOrigins) : card.resourceOrigins;
    return {
        ...card,
        tavernHelperScripts: mergedScripts && mergedScripts.length > 0 ? mergedScripts : card.tavernHelperScripts,
        customExtensions: nextCustomExtensions,
        ...(nextOrigins ? { resourceOrigins: nextOrigins } : {}),
    };
}
const CARD_INDEX_VERSION = 1;
const CARD_INDEX_FILENAME = '.card-index.json';
const LOREBOOK_INDEX_VERSION = 1;
const LOREBOOK_INDEX_FILENAME = '.lorebook-index.json';
function buildLorebookSummaryRecord(book) {
    const entries = Array.isArray(book.entries) ? book.entries : [];
    return {
        id: book.id,
        name: book.name,
        entryCount: entries.length,
        constantCount: entries.filter((e) => e && e.constant && e.enabled).length,
        scanDepth: book.scanDepth,
        tokenBudget: book.tokenBudget,
        importedAt: book.importedAt,
    };
}
function addValidatedOriginToSet(rawOrigin, origins) {
    if (!rawOrigin || rawOrigin.includes('..'))
        return;
    try {
        const u = new URL(rawOrigin);
        if ((u.protocol === 'https:' || u.protocol === 'http:') && u.hostname.includes('.') && !/^\.|\.$/.test(u.hostname)) {
            origins.add(u.origin);
        }
    }
    catch {
        // skip invalid origin
    }
}
function buildCardSummaryRecord(card) {
    const origins = new Set();
    if (Array.isArray(card.resourceOrigins)) {
        if (card.customExtensions) {
            addCardMediaOrigins(undefined, card.customExtensions, origins);
        }
        for (const o of card.resourceOrigins) {
            addValidatedOriginToSet(o, origins);
        }
    }
    else {
        addCardMediaOrigins(card.embeddedLorebook, card.customExtensions, origins);
        for (const script of card.regexScripts ?? []) {
            if (script.replaceString)
                extractOriginsFromText(script.replaceString, origins);
        }
    }
    for (const helper of card.tavernHelperScripts ?? []) {
        if (helper.content)
            extractOriginsFromText(helper.content, origins);
    }
    return {
        id: card.id,
        name: card.name,
        scenarioPreview: typeof card.scenario === 'string' ? card.scenario.slice(0, 120) : '',
        tags: Array.isArray(card.tags) ? card.tags : [],
        avatar: card.avatar,
        avatarSize: typeof card.avatarDataUrl === 'string' ? card.avatarDataUrl.length : 0,
        hasEmbeddedLorebook: Boolean(card.embeddedLorebook),
        embeddedLorebookName: card.embeddedLorebook?.name,
        charWorldbookName: (typeof card.customExtensions?.world === 'string' && card.customExtensions.world) ||
            card.embeddedLorebook?.name,
        embeddedLorebookCount: Array.isArray(card.embeddedLorebook?.entries) ? card.embeddedLorebook.entries.length : 0,
        hasFrontendHtml: Boolean(card.regexScripts?.some((r) => !r.disabled && typeof r.replaceString === 'string' && /<!doctype|<html|<style|<div|<script/i.test(r.replaceString))),
        hasHelperScripts: Boolean(card.tavernHelperScripts?.some((s) => s.enabled)),
        importedAt: card.importedAt,
        allResourceOrigins: Array.from(origins),
    };
}
export class TavernStorage {
    rootDir;
    jsonCache = new Map();
    constructor(dataDir) {
        this.rootDir = resolveDataDir(dataDir);
        ensureDir(this.rootDir);
    }
    subPath(...parts) {
        return path.join(this.rootDir, ...parts);
    }
    /**
     * Stat-validated in-memory JSON cache: avoids re-reading & re-parsing large card/preset
     * JSON files on every UI poll while automatically invalidating whenever mtimeMs or size changes.
     */
    readJsonCached(filePath) {
        try {
            const st = fs.statSync(filePath);
            const hit = this.jsonCache.get(filePath);
            if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
                return hit.data;
            }
            const parsed = readJsonSafe(filePath);
            if (parsed !== null) {
                this.jsonCache.set(filePath, { mtimeMs: st.mtimeMs, size: st.size, data: parsed });
            }
            else {
                this.jsonCache.delete(filePath);
            }
            return parsed;
        }
        catch {
            this.jsonCache.delete(filePath);
            return null;
        }
    }
    invalidateCache(filePath) {
        this.jsonCache.delete(filePath);
    }
    // --- Config ---
    getConfig() {
        const saved = readJsonSafe(this.subPath('config.json'));
        return { ...createDefaultConfig(), ...(saved ?? {}) };
    }
    saveConfig(patch) {
        const merged = { ...this.getConfig(), ...patch };
        if (merged.userPersonas && !patch.userPersonas && (patch.userName !== undefined || patch.userPersona !== undefined)) {
            // A legacy caller updated only the scalar projection; keep its selected profile in sync.
            merged.userPersonas = readUserPersonas(merged);
        }
        writeJsonAtomic(this.subPath('config.json'), merged);
        return merged;
    }
    // --- Global Regex Scripts ---
    getGlobalRegexScripts() {
        const scripts = this.readJsonCached(this.subPath('global-regex.json'));
        return Array.isArray(scripts) ? [...scripts] : [];
    }
    saveGlobalRegexScripts(scripts) {
        const filePath = this.subPath('global-regex.json');
        try {
            writeJsonAtomic(filePath, scripts);
        }
        finally {
            this.invalidateCache(filePath);
        }
    }
    // --- Global TavernHelper Scripts ---
    getGlobalHelperScripts() {
        const scripts = this.readJsonCached(this.subPath('global-helper-scripts.json'));
        return Array.isArray(scripts) ? [...scripts] : [];
    }
    saveGlobalHelperScripts(scripts) {
        const filePath = this.subPath('global-helper-scripts.json');
        try {
            writeJsonAtomic(filePath, scripts);
        }
        finally {
            this.invalidateCache(filePath);
        }
    }
    // --- Character Cards ---
    loadCardIndexEntries() {
        const indexPath = this.subPath(CARD_INDEX_FILENAME);
        const disk = this.readJsonCached(indexPath);
        if (disk && disk.version === CARD_INDEX_VERSION && disk.entries && typeof disk.entries === 'object') {
            return { ...disk.entries };
        }
        return {};
    }
    persistCardIndexEntries(entries) {
        const indexPath = this.subPath(CARD_INDEX_FILENAME);
        try {
            const payload = { version: CARD_INDEX_VERSION, entries };
            writeJsonAtomic(indexPath, payload);
        }
        catch {
            // Best-effort cache write; never fail reads on read-only or transient disk errors.
        }
        finally {
            this.invalidateCache(indexPath);
        }
    }
    /**
     * Returns lightweight metadata + CSP origins for every card using a stat-validated disk index
     * (`.card-index.json`). Unchanged multi-MB card JSON files are skipped on cold start; any file
     * whose `mtimeMs` or `size` differs transparently falls back to full JSON parsing.
     */
    listCardSummaries() {
        const dir = this.subPath('cards');
        if (!fs.existsSync(dir))
            return [];
        const indexEntries = this.loadCardIndexEntries();
        const nextEntries = {};
        const results = [];
        let dirty = false;
        for (const file of fs.readdirSync(dir)) {
            if (!file.endsWith('.json'))
                continue;
            const filePath = path.join(dir, file);
            let st;
            try {
                st = fs.statSync(filePath);
            }
            catch {
                continue;
            }
            if (!st.isFile())
                continue;
            const hit = indexEntries[file];
            if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size && hit.summary?.id) {
                nextEntries[file] = hit;
                results.push(hit.summary);
                continue;
            }
            const raw = this.readJsonCached(filePath);
            if (!raw)
                continue;
            const card = hydrateLegacyCardHelperScripts(raw);
            const summary = buildCardSummaryRecord(card);
            nextEntries[file] = { mtimeMs: st.mtimeMs, size: st.size, summary };
            results.push(summary);
            dirty = true;
        }
        if (!dirty && Object.keys(indexEntries).length !== Object.keys(nextEntries).length) {
            dirty = true;
        }
        if (dirty) {
            this.persistCardIndexEntries(nextEntries);
        }
        return results;
    }
    listCards() {
        return this.listCollection('cards').map(hydrateLegacyCardHelperScripts);
    }
    getCard(id) {
        const card = this.readJsonCached(this.subPath('cards', `${safeId(id)}.json`));
        return card ? hydrateLegacyCardHelperScripts(card) : null;
    }
    saveCard(card) {
        const file = `${safeId(card.id)}.json`;
        const p = this.subPath('cards', file);
        try {
            writeJsonAtomic(p, card);
        }
        finally {
            this.invalidateCache(p);
        }
        try {
            const st = fs.statSync(p);
            const hydrated = hydrateLegacyCardHelperScripts(card);
            const entries = { ...this.loadCardIndexEntries() };
            entries[file] = {
                mtimeMs: st.mtimeMs,
                size: st.size,
                summary: buildCardSummaryRecord(hydrated),
            };
            this.persistCardIndexEntries(entries);
        }
        catch {
            // ignore index refresh failure; next listCardSummaries() will stat-validate and rebuild
        }
        return card;
    }
    readCardFavoriteIds() {
        const stored = this.readJsonCached(this.subPath('card-favorites.json'));
        return Array.isArray(stored)
            ? [...new Set(stored.filter((item) => typeof item === 'string'))]
            : [];
    }
    writeCardFavoriteIds(ids) {
        const p = this.subPath('card-favorites.json');
        try {
            writeJsonAtomic(p, ids);
        }
        finally {
            this.invalidateCache(p);
        }
    }
    listCardFavoriteIds() {
        return this.readCardFavoriteIds().filter((id) => this.getCard(id)?.id === id);
    }
    setCardFavorite(id, favorite) {
        if (this.getCard(id)?.id !== id)
            throw new Error('该角色卡已不存在');
        const ids = this.listCardFavoriteIds();
        if (ids.includes(id) === favorite)
            return ids;
        const next = favorite ? [...ids, id] : ids.filter((entry) => entry !== id);
        this.writeCardFavoriteIds(next);
        return next;
    }
    deleteCard(id) {
        const file = `${safeId(id)}.json`;
        const p = this.subPath('cards', file);
        if (!fs.existsSync(p))
            return false;
        try {
            fs.unlinkSync(p);
        }
        finally {
            this.invalidateCache(p);
        }
        const entries = this.loadCardIndexEntries();
        if (file in entries) {
            const next = { ...entries };
            delete next[file];
            this.persistCardIndexEntries(next);
        }
        const cfg = this.getConfig();
        const cfgPatch = {};
        if (cfg.activeCardId === id) {
            cfgPatch.activeCardId = null;
        }
        if (cfg.activeChatSlots && id in cfg.activeChatSlots) {
            const nextSlots = { ...cfg.activeChatSlots };
            delete nextSlots[id];
            cfgPatch.activeChatSlots = nextSlots;
        }
        if (Object.keys(cfgPatch).length > 0) {
            this.saveConfig(cfgPatch);
        }
        const favorites = this.readCardFavoriteIds();
        if (favorites.includes(id)) {
            try {
                this.writeCardFavoriteIds(favorites.filter((entry) => entry !== id));
            }
            catch {
                // A deleted card is excluded from the shelf even if its preference cannot be cleared yet.
            }
        }
        const pendingFork = this.peekPendingFork();
        if (pendingFork?.cardId === id) {
            this.consumePendingFork();
        }
        // Cascade-remove all per-playthrough artifacts belonging to this card (default + extra slots).
        this.deleteCardScopedFiles('stories', '.jsonl', id);
        this.deleteCardScopedFiles('chat-lorebooks', '.json', id);
        this.deleteCardScopedFiles('analyzer-state', '.json', id);
        this.deleteCardScopedFiles('director', '.json', id);
        this.deleteCardScopedFiles('table-db', '.json', id);
        this.pruneCardSessionData(id);
        return true;
    }
    matchesCardStoryKey(storyKey, cardId) {
        return storyKey === cardId || storyKey.startsWith(`${cardId}__slot_`);
    }
    deleteCardScopedFiles(folder, ext, cardId) {
        const dir = this.subPath(folder);
        if (!fs.existsSync(dir))
            return 0;
        const safeCard = safeId(cardId);
        const exactName = `${safeCard}${ext}`;
        const slotPrefix = `${safeCard}__slot_`;
        let removed = 0;
        for (const file of fs.readdirSync(dir)) {
            if (file !== exactName && !(file.startsWith(slotPrefix) && file.endsWith(ext)))
                continue;
            const fp = path.join(dir, file);
            try {
                if (fs.statSync(fp).isFile()) {
                    fs.unlinkSync(fp);
                    removed += 1;
                }
            }
            finally {
                this.invalidateCache(fp);
            }
        }
        return removed;
    }
    pruneCardSessionData(cardId) {
        const sessionPath = this.subPath('sessions', 'default.json');
        if (!fs.existsSync(sessionPath))
            return;
        const session = this.getSession('default');
        let dirty = false;
        const scoped = session.scopedVariables;
        if (scoped) {
            if (scoped.characterByCardId && cardId in scoped.characterByCardId) {
                delete scoped.characterByCardId[cardId];
                dirty = true;
            }
            for (const bucket of [scoped.chatByStoryKey, scoped.scriptByStoryKey]) {
                if (!bucket)
                    continue;
                for (const key of Object.keys(bucket)) {
                    if (this.matchesCardStoryKey(key, cardId)) {
                        delete bucket[key];
                        dirty = true;
                    }
                }
            }
        }
        if (session.writerLease?.storyKey && this.matchesCardStoryKey(session.writerLease.storyKey, cardId)) {
            session.writerLease = undefined;
            dirty = true;
        }
        if (session.plannerLease?.storyKey && this.matchesCardStoryKey(session.plannerLease.storyKey, cardId)) {
            session.plannerLease = undefined;
            dirty = true;
        }
        if (Array.isArray(session.pendingAnalyzerQueue) && session.pendingAnalyzerQueue.length > 0) {
            const kept = session.pendingAnalyzerQueue.filter((job) => job.cardId !== cardId);
            if (kept.length !== session.pendingAnalyzerQueue.length) {
                session.pendingAnalyzerQueue = kept;
                dirty = true;
            }
        }
        if (dirty) {
            this.saveSession(session);
        }
    }
    // --- Presets ---
    listPresets() {
        return this.listCollection('presets');
    }
    getPreset(id) {
        return this.readJsonCached(this.subPath('presets', `${safeId(id)}.json`));
    }
    savePreset(preset) {
        const p = this.subPath('presets', `${safeId(preset.id)}.json`);
        try {
            writeJsonAtomic(p, preset);
        }
        finally {
            this.invalidateCache(p);
        }
        return preset;
    }
    deletePreset(id) {
        const p = this.subPath('presets', `${safeId(id)}.json`);
        if (!fs.existsSync(p))
            return false;
        try {
            fs.unlinkSync(p);
        }
        finally {
            this.invalidateCache(p);
        }
        const cfg = this.getConfig();
        if (cfg.activePresetId === id) {
            this.saveConfig({ activePresetId: null });
        }
        return true;
    }
    // --- Lorebooks ---
    loadLorebookIndexEntries() {
        const indexPath = this.subPath(LOREBOOK_INDEX_FILENAME);
        const disk = this.readJsonCached(indexPath);
        if (disk && disk.version === LOREBOOK_INDEX_VERSION && disk.entries && typeof disk.entries === 'object') {
            return { ...disk.entries };
        }
        return {};
    }
    persistLorebookIndexEntries(entries) {
        const indexPath = this.subPath(LOREBOOK_INDEX_FILENAME);
        try {
            const payload = { version: LOREBOOK_INDEX_VERSION, entries };
            writeJsonAtomic(indexPath, payload);
        }
        catch {
            // Best-effort cache write; never fail reads on read-only or transient disk errors.
        }
        finally {
            this.invalidateCache(indexPath);
        }
    }
    /**
     * Returns lightweight metadata for every lorebook using a stat-validated disk index
     * (`.lorebook-index.json`). Unchanged multi-MB worldbook JSON files are skipped on cold start.
     */
    listLorebookSummaries() {
        const dir = this.subPath('lorebooks');
        if (!fs.existsSync(dir))
            return [];
        const indexEntries = this.loadLorebookIndexEntries();
        const nextEntries = {};
        const results = [];
        let dirty = false;
        for (const file of fs.readdirSync(dir)) {
            if (!file.endsWith('.json'))
                continue;
            const filePath = path.join(dir, file);
            let st;
            try {
                st = fs.statSync(filePath);
            }
            catch {
                continue;
            }
            if (!st.isFile())
                continue;
            const hit = indexEntries[file];
            if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size && hit.summary?.id) {
                nextEntries[file] = hit;
                results.push(hit.summary);
                continue;
            }
            const book = this.readJsonCached(filePath);
            if (!book)
                continue;
            const summary = buildLorebookSummaryRecord(book);
            nextEntries[file] = { mtimeMs: st.mtimeMs, size: st.size, summary };
            results.push(summary);
            dirty = true;
        }
        if (!dirty && Object.keys(indexEntries).length !== Object.keys(nextEntries).length) {
            dirty = true;
        }
        if (dirty) {
            this.persistLorebookIndexEntries(nextEntries);
        }
        return results;
    }
    listLorebooks() {
        return this.listCollection('lorebooks');
    }
    getLorebook(id) {
        return this.readJsonCached(this.subPath('lorebooks', `${safeId(id)}.json`));
    }
    saveLorebook(book) {
        const file = `${safeId(book.id)}.json`;
        const p = this.subPath('lorebooks', file);
        try {
            writeJsonAtomic(p, book);
        }
        finally {
            this.invalidateCache(p);
        }
        try {
            const st = fs.statSync(p);
            const entries = { ...this.loadLorebookIndexEntries() };
            entries[file] = {
                mtimeMs: st.mtimeMs,
                size: st.size,
                summary: buildLorebookSummaryRecord(book),
            };
            this.persistLorebookIndexEntries(entries);
        }
        catch {
            // ignore index refresh failure; next listLorebookSummaries() will stat-validate and rebuild
        }
        return book;
    }
    deleteLorebook(id) {
        const file = `${safeId(id)}.json`;
        const p = this.subPath('lorebooks', file);
        if (!fs.existsSync(p))
            return false;
        try {
            fs.unlinkSync(p);
        }
        finally {
            this.invalidateCache(p);
        }
        try {
            const entries = { ...this.loadLorebookIndexEntries() };
            if (file in entries) {
                delete entries[file];
                this.persistLorebookIndexEntries(entries);
            }
        }
        catch {
            // ignore index refresh failure
        }
        const cfg = this.getConfig();
        if (cfg.activeLorebookIds.includes(id)) {
            this.saveConfig({
                activeLorebookIds: cfg.activeLorebookIds.filter((x) => x !== id),
            });
        }
        return true;
    }
    // --- Session Runtime ---
    getSession(conversationId) {
        const p = this.subPath('sessions', `${safeId(conversationId)}.json`);
        const existing = readJsonSafe(p);
        if (existing) {
            return {
                ...existing,
                statData: existing.statData ?? {},
                state: { ...createDefaultState(), ...(existing.state ?? {}) },
            };
        }
        return {
            conversationId,
            turnCount: 0,
            lastUserInputHash: '',
            injectedLorebookTurns: {},
            lastStateInjectedHash: '',
            lastPostHistoryTurn: 0,
            recentMessages: [],
            variables: {},
            statData: {},
            state: createDefaultState(),
            latestOptions: [],
        };
    }
    saveSession(session) {
        writeJsonAtomic(this.subPath('sessions', `${safeId(session.conversationId)}.json`), session);
        return session;
    }
    // --- Snapshots ---
    listSnapshots() {
        return this.listCollection('snapshots');
    }
    saveSnapshot(snapshot) {
        writeJsonAtomic(this.subPath('snapshots', `${safeId(snapshot.id)}.json`), snapshot);
        return snapshot;
    }
    // --- Pending Branch Fork (consumed once on next SessionStart) ---
    setPendingFork(fork) {
        writeJsonAtomic(this.subPath('pending-fork.json'), fork);
    }
    peekPendingFork() {
        return readJsonSafe(this.subPath('pending-fork.json'));
    }
    consumePendingFork() {
        const p = this.subPath('pending-fork.json');
        const data = readJsonSafe(p);
        if (data && fs.existsSync(p)) {
            try {
                fs.unlinkSync(p);
            }
            catch {
                // ignore
            }
        }
        return data;
    }
    // --- External IM Secrets (isolated from config.json & UI bootstrap payloads) ---
    getImSecrets() {
        const saved = readJsonSafe(this.subPath('im-secrets.json'));
        return saved && typeof saved === 'object' ? saved : {};
    }
    saveImSecrets(patch) {
        const current = this.getImSecrets();
        const merged = { ...current };
        if ('telegramBotToken' in patch) {
            const v = (patch.telegramBotToken ?? '').trim();
            if (v)
                merged.telegramBotToken = v;
            else
                delete merged.telegramBotToken;
        }
        if ('feishuAppSecret' in patch) {
            const v = (patch.feishuAppSecret ?? '').trim();
            if (v)
                merged.feishuAppSecret = v;
            else
                delete merged.feishuAppSecret;
        }
        if ('discordBotToken' in patch) {
            const v = (patch.discordBotToken ?? '').trim();
            if (v)
                merged.discordBotToken = v;
            else
                delete merged.discordBotToken;
        }
        if ('matrixAccessToken' in patch) {
            const v = (patch.matrixAccessToken ?? '').trim();
            if (v)
                merged.matrixAccessToken = v;
            else
                delete merged.matrixAccessToken;
        }
        const target = this.subPath('im-secrets.json');
        writeJsonAtomic(target, merged);
        try {
            fs.chmodSync(target, 0o600);
        }
        catch {
            // chmod is best-effort on Windows
        }
        return merged;
    }
    // --- External IM Runtime State (heartbeats, dedupe, queue, delivery receipts) ---
    getImRuntime() {
        const saved = readJsonSafe(this.subPath('im-runtime.json'));
        return saved && typeof saved === 'object' ? saved : {};
    }
    updateImRuntime(updater) {
        const next = updater(this.getImRuntime());
        writeJsonAtomic(this.subPath('im-runtime.json'), next);
        return next;
    }
    // --- Periodic Analyzer Secrets (isolated from config.json & UI bootstrap payloads) ---
    getAnalyzerSecrets() {
        const saved = readJsonSafe(this.subPath('analyzer-secrets.json'));
        return saved && typeof saved === 'object' ? saved : {};
    }
    saveAnalyzerSecrets(patch) {
        const current = this.getAnalyzerSecrets();
        const merged = { ...current };
        if ('externalApiKey' in patch) {
            const v = (patch.externalApiKey ?? '').trim();
            if (v)
                merged.externalApiKey = v;
            else
                delete merged.externalApiKey;
        }
        const target = this.subPath('analyzer-secrets.json');
        writeJsonAtomic(target, merged);
        try {
            fs.chmodSync(target, 0o600);
        }
        catch {
            // chmod is best-effort on Windows
        }
        return merged;
    }
    // --- Per-Playthrough Dynamic Analysis Lorebook (`chat-lorebooks/<storyKey>.json`) ---
    getChatAnalysisLorebook(storyKey) {
        return this.readJsonCached(this.subPath('chat-lorebooks', `${safeId(storyKey)}.json`));
    }
    saveChatAnalysisLorebook(storyKey, lorebook) {
        const p = this.subPath('chat-lorebooks', `${safeId(storyKey)}.json`);
        try {
            writeJsonAtomic(p, lorebook);
        }
        finally {
            this.invalidateCache(p);
        }
        return lorebook;
    }
    deleteChatAnalysisLorebook(storyKey) {
        const p = this.subPath('chat-lorebooks', `${safeId(storyKey)}.json`);
        if (!fs.existsSync(p))
            return;
        try {
            fs.unlinkSync(p);
        }
        finally {
            this.invalidateCache(p);
        }
    }
    // --- Per-Playthrough Analyzer Bookmarks, Snapshots & Logs (`analyzer-state/<storyKey>.json`) ---
    getStoryAnalyzerState(storyKey) {
        return this.readJsonCached(this.subPath('analyzer-state', `${safeId(storyKey)}.json`));
    }
    saveStoryAnalyzerState(storyKey, state) {
        const p = this.subPath('analyzer-state', `${safeId(storyKey)}.json`);
        try {
            writeJsonAtomic(p, state);
        }
        finally {
            this.invalidateCache(p);
        }
        return state;
    }
    deleteStoryAnalyzerState(storyKey) {
        const p = this.subPath('analyzer-state', `${safeId(storyKey)}.json`);
        if (!fs.existsSync(p))
            return;
        try {
            fs.unlinkSync(p);
        }
        finally {
            this.invalidateCache(p);
        }
    }
    // --- Per-Playthrough Story Director state (`director/<storyKey>.json`) ---
    getStoryDirectorState(storyKey) {
        return this.readJsonCached(this.subPath('director', `${safeId(storyKey)}.json`));
    }
    saveStoryDirectorState(storyKey, state) {
        const p = this.subPath('director', `${safeId(storyKey)}.json`);
        try {
            writeJsonAtomic(p, state);
        }
        finally {
            this.invalidateCache(p);
        }
        return state;
    }
    deleteStoryDirectorState(storyKey) {
        const p = this.subPath('director', `${safeId(storyKey)}.json`);
        if (!fs.existsSync(p))
            return;
        try {
            fs.unlinkSync(p);
        }
        finally {
            this.invalidateCache(p);
        }
    }
    // --- Per-Playthrough Structured Memory Database (`table-db/<storyKey>.json`) ---
    getStoryTableDatabase(storyKey) {
        return this.readJsonCached(this.subPath('table-db', `${safeId(storyKey)}.json`));
    }
    saveStoryTableDatabase(storyKey, state) {
        const p = this.subPath('table-db', `${safeId(storyKey)}.json`);
        try {
            writeJsonAtomic(p, state);
        }
        finally {
            this.invalidateCache(p);
        }
        return state;
    }
    deleteStoryTableDatabase(storyKey) {
        const p = this.subPath('table-db', `${safeId(storyKey)}.json`);
        if (!fs.existsSync(p))
            return;
        try {
            fs.unlinkSync(p);
        }
        finally {
            this.invalidateCache(p);
        }
    }
    // --- Persistent SillyTavern-compatible Extension Settings (`extension-settings.json`) ---
    getExtensionSettings() {
        const saved = this.readJsonCached(this.subPath('extension-settings.json'));
        return saved && typeof saved === 'object' && !Array.isArray(saved) ? { ...saved } : {};
    }
    saveExtensionSettings(patch, replace = false) {
        const filePath = this.subPath('extension-settings.json');
        const base = replace ? {} : this.getExtensionSettings();
        const next = { ...base };
        for (const [k, v] of Object.entries(patch)) {
            if (k === '__proto__' || k === 'constructor' || k === 'prototype')
                continue;
            if (v === undefined)
                delete next[k];
            else
                next[k] = v;
        }
        try {
            writeJsonAtomic(filePath, next);
        }
        finally {
            this.invalidateCache(filePath);
        }
        return next;
    }
    // --- Veridis-Rewrite Rules Document (`rewrite-rules.json`) ---
    getRewriteDocument() {
        const doc = this.readJsonCached(this.subPath('rewrite-rules.json'));
        return doc && typeof doc === 'object' && !Array.isArray(doc) ? doc : null;
    }
    saveRewriteDocument(doc) {
        const filePath = this.subPath('rewrite-rules.json');
        try {
            writeJsonAtomic(filePath, doc);
        }
        finally {
            this.invalidateCache(filePath);
        }
        return doc;
    }
    // --- Sandboxed User Media Storage (`user-media/<subdir>/<file>`) for ST /api/files & /api/images ---
    resolveMediaPath(subdir, filename, ensure = true) {
        const safeSub = String(subdir || '').replace(/[^a-zA-Z0-9_\-]/g, '_') || 'files';
        const baseName = path
            .basename(String(filename || '').replace(/\\/g, '/'))
            .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
            .trim();
        if (!baseName || baseName === '.' || baseName === '..') {
            throw new Error('无效的文件名');
        }
        const dir = this.subPath('user-media', safeSub);
        if (ensure) {
            ensureDir(dir);
        }
        return path.join(dir, baseName.slice(0, 140));
    }
    saveUserMedia(subdir, filename, content) {
        const fullPath = this.resolveMediaPath(subdir, filename, true);
        const tmpPath = `${fullPath}.${process.pid}.${Date.now()}.tmp`;
        fs.writeFileSync(tmpPath, content);
        renameWithRetry(tmpPath, fullPath);
        const safeSub = String(subdir || '').replace(/[^a-zA-Z0-9_\-]/g, '_') || 'files';
        return {
            relativePath: `user/media/${safeSub}/${path.basename(fullPath)}`,
            fullPath,
            bytes: content.byteLength,
        };
    }
    deleteUserMedia(subdir, filename) {
        const fullPath = this.resolveMediaPath(subdir, filename, false);
        if (!fs.existsSync(fullPath))
            return false;
        fs.unlinkSync(fullPath);
        return true;
    }
    listUserMedia(subdir) {
        const safeSub = String(subdir || '').replace(/[^a-zA-Z0-9_\-]/g, '_') || 'files';
        const dir = this.subPath('user-media', safeSub);
        if (!fs.existsSync(dir))
            return [];
        let entries;
        try {
            entries = fs.readdirSync(dir).sort();
        }
        catch {
            return [];
        }
        const resolvedDir = path.resolve(dir);
        const out = [];
        for (const entry of entries) {
            if (!entry || entry === '.' || entry === '..' || entry.endsWith('.tmp'))
                continue;
            let fullPath;
            try {
                fullPath = this.resolveMediaPath(safeSub, entry, false);
            }
            catch {
                continue;
            }
            if (path.basename(fullPath) !== entry)
                continue;
            if (!path.resolve(fullPath).startsWith(resolvedDir + path.sep))
                continue;
            try {
                const st = fs.statSync(fullPath);
                if (!st.isFile())
                    continue;
                out.push({
                    name: entry,
                    relativePath: `user/media/${safeSub}/${entry}`,
                    sizeBytes: st.size,
                    updatedAt: st.mtime.toISOString(),
                });
            }
            catch {
                // skip concurrently removed or unreadable entry
            }
        }
        return out;
    }
    readUserMedia(subdir, filename) {
        const raw = String(filename ?? '').trim();
        if (!raw ||
            raw === '.' ||
            raw === '..' ||
            raw.includes('/') ||
            raw.includes('\\') ||
            /[\x00-\x1f]/.test(raw)) {
            throw new Error('无效的文件名');
        }
        const safeSub = String(subdir || '').replace(/[^a-zA-Z0-9_\-]/g, '_') || 'files';
        const resolvedDir = path.resolve(this.subPath('user-media', safeSub));
        const fullPath = this.resolveMediaPath(safeSub, raw, false);
        if (!path.resolve(fullPath).startsWith(resolvedDir + path.sep)) {
            throw new Error('无效的文件名');
        }
        if (!fs.existsSync(fullPath))
            return null;
        try {
            const st = fs.statSync(fullPath);
            if (!st.isFile())
                return null;
            return {
                buffer: fs.readFileSync(fullPath),
                filename: path.basename(fullPath),
            };
        }
        catch (err) {
            if (err.code === 'ENOENT')
                return null;
            throw err;
        }
    }
    /**
     * Computes a fast, deterministic stat-only fingerprint across root JSON configs,
     * `cards/`, `presets/`, `lorebooks/`, and `managed-extensions/` (including nested files)
     * using strictly `existsSync` + `readdirSync` + `statSync` (zero `readFileSync`, zero `JSON.parse`).
     */
    getAssetsFingerprint() {
        const parts = [];
        if (fs.existsSync(this.rootDir)) {
            try {
                for (const file of fs.readdirSync(this.rootDir).sort()) {
                    if (!file.endsWith('.json') || file === 'im-runtime.json' || file === CARD_INDEX_FILENAME)
                        continue;
                    try {
                        const st = fs.statSync(path.join(this.rootDir, file));
                        if (st.isFile()) {
                            parts.push(`root/${file}:${st.size}:${st.mtimeMs}`);
                        }
                    }
                    catch {
                        // ignore transient stat race
                    }
                }
            }
            catch {
                // ignore unreadable rootDir
            }
        }
        for (const folder of ['cards', 'presets', 'lorebooks']) {
            const dir = this.subPath(folder);
            if (!fs.existsSync(dir))
                continue;
            let files;
            try {
                files = fs.readdirSync(dir).sort();
            }
            catch {
                continue;
            }
            for (const file of files) {
                if (!file.endsWith('.json'))
                    continue;
                try {
                    const st = fs.statSync(path.join(dir, file));
                    if (st.isFile()) {
                        parts.push(`${folder}/${file}:${st.size}:${st.mtimeMs}`);
                    }
                }
                catch {
                    // ignore transient stat race
                }
            }
        }
        const walkManagedExtDir = (absDir, relPrefix, depth) => {
            if (depth > 6 || !fs.existsSync(absDir))
                return;
            let names;
            try {
                names = fs.readdirSync(absDir).sort();
            }
            catch {
                return;
            }
            for (const name of names) {
                if (!name || name === '.' || name === '..' || name === '.git' || name === 'node_modules' || name.endsWith('.tmp')) {
                    continue;
                }
                const childAbs = path.join(absDir, name);
                const childRel = `${relPrefix}/${name}`;
                try {
                    const st = fs.statSync(childAbs);
                    if (st.isDirectory()) {
                        walkManagedExtDir(childAbs, childRel, depth + 1);
                    }
                    else if (st.isFile()) {
                        parts.push(`${childRel}:${st.size}:${st.mtimeMs}`);
                    }
                }
                catch {
                    // ignore transient stat race
                }
            }
        };
        walkManagedExtDir(this.subPath('managed-extensions'), 'managed-extensions', 0);
        return parts.join('|');
    }
    // --- Managed Native SillyTavern Third-Party Extensions (`managed-extensions/<id>/`) ---
    static isPathInsideDir(baseDir, targetPath) {
        const resolvedBase = path.resolve(baseDir);
        const resolvedTarget = path.resolve(targetPath);
        const rel = path.relative(resolvedBase, resolvedTarget);
        return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
    }
    listManagedExtensions() {
        const baseDir = this.subPath('managed-extensions');
        if (!fs.existsSync(baseDir))
            return [];
        const cfgMap = this.getConfig().managedExtensions ?? {};
        const out = [];
        for (const entry of fs.readdirSync(baseDir).sort()) {
            if (!entry || entry === '.' || entry === '..')
                continue;
            const dir = path.join(baseDir, entry);
            if (!TavernStorage.isPathInsideDir(baseDir, dir))
                continue;
            if (!fs.statSync(dir).isDirectory())
                continue;
            const manifest = readJsonSafe(path.join(dir, 'manifest.json'));
            if (!manifest || typeof manifest.js !== 'string')
                continue;
            const jsClean = manifest.js.split('?')[0];
            const jsPath = path.resolve(dir, jsClean);
            if (!TavernStorage.isPathInsideDir(dir, jsPath) || !fs.existsSync(jsPath) || !fs.statSync(jsPath).isFile()) {
                continue;
            }
            const cssClean = typeof manifest.css === 'string' ? manifest.css.split('?')[0] : undefined;
            const cssPath = cssClean ? path.resolve(dir, cssClean) : undefined;
            const validCss = cssPath &&
                TavernStorage.isPathInsideDir(dir, cssPath) &&
                fs.existsSync(cssPath) &&
                fs.statSync(cssPath).isFile()
                ? cssClean
                : undefined;
            const sizeBytes = fs.statSync(jsPath).size + (validCss && cssPath ? fs.statSync(cssPath).size : 0);
            out.push({
                id: entry,
                displayName: String(manifest.display_name || entry),
                version: String(manifest.version || '1.0.0'),
                author: typeof manifest.author === 'string' ? manifest.author : undefined,
                description: typeof manifest.description === 'string' ? manifest.description : undefined,
                jsFile: jsClean,
                cssFile: validCss,
                enabled: Boolean(cfgMap[entry]?.enabled),
                sizeBytes,
            });
        }
        return out;
    }
    getManagedExtensionAssets(id) {
        const safeExtId = id.replace(/[^a-zA-Z0-9_\-\.]/g, '');
        if (!safeExtId || safeExtId.includes('..'))
            return null;
        const info = this.listManagedExtensions().find((item) => item.id === safeExtId);
        if (!info)
            return null;
        const dir = this.subPath('managed-extensions', safeExtId);
        const jsPath = path.resolve(dir, info.jsFile);
        if (!TavernStorage.isPathInsideDir(dir, jsPath))
            return null;
        const js = fs.readFileSync(jsPath, 'utf8');
        let css = '';
        if (info.cssFile) {
            const cssPath = path.resolve(dir, info.cssFile);
            if (!TavernStorage.isPathInsideDir(dir, cssPath))
                return null;
            css = fs.readFileSync(cssPath, 'utf8');
        }
        return { info, js, css };
    }
    sanitizeManagedExtId(raw) {
        const cleaned = String(raw || '')
            .replace(/\.(?:zip|js|mjs|css|json)$/i, '')
            .replace(/[^a-zA-Z0-9_\-\.]+/g, '-')
            .replace(/\.{2,}/g, '-')
            .replace(/^[-._]+|[-._]+$/g, '')
            .slice(0, 64);
        return cleaned || `st-ext-${Date.now()}`;
    }
    /**
     * Minimal pure-Node ZIP reader supporting Store (method 0) and Deflate (method 8)
     * with strict path-traversal and 30 MB total decompressed size limits.
     */
    extractZipEntriesSafe(zipBuf) {
        const MAX_TOTAL_BYTES = 30 * 1024 * 1024;
        const MAX_FILES = 600;
        let eocdOffset = -1;
        const minOffset = Math.max(0, zipBuf.length - 65557);
        for (let i = zipBuf.length - 22; i >= minOffset; i -= 1) {
            if (zipBuf.readUInt32LE(i) === 0x06054b50) {
                eocdOffset = i;
                break;
            }
        }
        if (eocdOffset < 0) {
            throw new Error('无效的 ZIP 扩展压缩包（未找到目录尾）');
        }
        const cdSize = zipBuf.readUInt32LE(eocdOffset + 12);
        const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);
        if (cdOffset + cdSize > zipBuf.length) {
            throw new Error('ZIP 目录索引越界');
        }
        const entries = [];
        let cursor = cdOffset;
        let totalBytes = 0;
        while (cursor < cdOffset + cdSize) {
            if (cursor + 46 > zipBuf.length || zipBuf.readUInt32LE(cursor) !== 0x02014b50)
                break;
            const compression = zipBuf.readUInt16LE(cursor + 10);
            const compSize = zipBuf.readUInt32LE(cursor + 20);
            const uncompSize = zipBuf.readUInt32LE(cursor + 24);
            const nameLen = zipBuf.readUInt16LE(cursor + 28);
            const extraLen = zipBuf.readUInt16LE(cursor + 30);
            const commentLen = zipBuf.readUInt16LE(cursor + 32);
            const localHeaderOffset = zipBuf.readUInt32LE(cursor + 42);
            const rawName = zipBuf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8').replace(/\\/g, '/');
            cursor += 46 + nameLen + extraLen + commentLen;
            if (!rawName || rawName.endsWith('/'))
                continue;
            const parts = rawName.split('/').filter(Boolean);
            if (rawName.startsWith('/') ||
                /^[A-Za-z]:/.test(rawName) ||
                parts.some((p) => p === '.' || p === '..' || p === '__MACOSX' || p === '.git')) {
                continue;
            }
            if (entries.length >= MAX_FILES) {
                throw new Error(`ZIP 扩展包文件数量超过上限 (${MAX_FILES})`);
            }
            if (compSize === 0xffffffff ||
                uncompSize === 0xffffffff ||
                localHeaderOffset === 0xffffffff) {
                throw new Error(`暂不支持 ZIP64 扩展条目: ${rawName}`);
            }
            if (uncompSize > MAX_TOTAL_BYTES || totalBytes + uncompSize > MAX_TOTAL_BYTES) {
                throw new Error('ZIP 扩展包解压体积超过 30 MB 安全上限');
            }
            if (localHeaderOffset + 30 > zipBuf.length || zipBuf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
                throw new Error(`ZIP 条目损坏: ${rawName}`);
            }
            const lhNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
            const lhExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
            const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
            if (dataStart > zipBuf.length || dataStart + compSize > zipBuf.length) {
                throw new Error(`ZIP 条目数据区越界: ${rawName}`);
            }
            const compSlice = zipBuf.subarray(dataStart, dataStart + compSize);
            let data;
            if (compression === 0) {
                data = Buffer.from(compSlice);
            }
            else if (compression === 8) {
                data = zlib.inflateRawSync(compSlice, { maxOutputLength: MAX_TOTAL_BYTES - totalBytes + 1 });
            }
            else {
                throw new Error(`暂不支持的 ZIP 压缩算法 (${compression}): ${rawName}`);
            }
            totalBytes += data.byteLength;
            if (totalBytes > MAX_TOTAL_BYTES) {
                throw new Error('ZIP 扩展包解压体积超过 30 MB 安全上限');
            }
            entries.push({ relPath: parts.join('/'), data });
        }
        return entries;
    }
    installManagedExtensionZip(zipBase64, filename = 'extension.zip') {
        const cleanB64 = String(zipBase64 || '').replace(/^data:[^;]+;base64,/, '');
        const zipBuf = Buffer.from(cleanB64, 'base64');
        if (zipBuf.byteLength === 0)
            throw new Error('扩展压缩包内容为空');
        if (zipBuf.byteLength > 25 * 1024 * 1024)
            throw new Error('扩展压缩包超过 25 MB 上限');
        const rawEntries = this.extractZipEntriesSafe(zipBuf);
        if (rawEntries.length === 0)
            throw new Error('压缩包中未发现可安装的扩展文件');
        const manifestCandidates = rawEntries
            .filter((e) => e.relPath === 'manifest.json' || e.relPath.endsWith('/manifest.json'))
            .sort((a, b) => a.relPath.split('/').length - b.relPath.split('/').length);
        let rootPrefix = '';
        if (manifestCandidates.length > 0) {
            const mRel = manifestCandidates[0].relPath;
            rootPrefix = mRel === 'manifest.json' ? '' : mRel.slice(0, mRel.length - 'manifest.json'.length);
        }
        else {
            const firstSegs = new Set(rawEntries.map((e) => e.relPath.split('/')[0]));
            if (firstSegs.size === 1 && rawEntries.every((e) => e.relPath.includes('/'))) {
                rootPrefix = `${[...firstSegs][0]}/`;
            }
        }
        const scopedFiles = [];
        for (const e of rawEntries) {
            if (rootPrefix && !e.relPath.startsWith(rootPrefix))
                continue;
            const stripped = rootPrefix ? e.relPath.slice(rootPrefix.length) : e.relPath;
            if (!stripped)
                continue;
            scopedFiles.push({ relPath: stripped, data: e.data });
        }
        return this.writeManagedExtensionBundle(scopedFiles, filename);
    }
    installManagedExtensionFiles(files, fallbackName = 'custom-extension') {
        const MAX_TOTAL_BYTES = 30 * 1024 * 1024;
        const MAX_FILES = 600;
        if (!Array.isArray(files) || files.length === 0) {
            throw new Error('请选择至少一个扩展文件（.js / manifest.json / .css）');
        }
        if (files.length > MAX_FILES) {
            throw new Error(`扩展文件数量超过上限 (${MAX_FILES})`);
        }
        const scopedFiles = [];
        let totalBytes = 0;
        for (const f of files) {
            const rawName = String(f.name || '').replace(/\\/g, '/').trim();
            if (!rawName || /^[A-Za-z]:/.test(rawName))
                continue;
            const cleanRel = rawName
                .split('/')
                .filter((p) => p && p !== '.' && p !== '..' && !/^[A-Za-z]:$/.test(p))
                .join('/');
            if (!cleanRel)
                continue;
            const data = f.encoding === 'base64'
                ? Buffer.from(String(f.content || '').replace(/^data:[^;]+;base64,/, ''), 'base64')
                : Buffer.from(String(f.content || ''), 'utf8');
            totalBytes += data.byteLength;
            if (totalBytes > MAX_TOTAL_BYTES) {
                throw new Error('扩展文件总体积超过 30 MB 安全上限');
            }
            scopedFiles.push({ relPath: cleanRel, data });
        }
        if (scopedFiles.length === 0) {
            throw new Error('未发现有效的扩展文件');
        }
        return this.writeManagedExtensionBundle(scopedFiles, fallbackName);
    }
    writeManagedExtensionBundle(files, fallbackName) {
        const manifestEntry = files.find((f) => f.relPath === 'manifest.json');
        let manifest = null;
        if (manifestEntry) {
            try {
                manifest = JSON.parse(manifestEntry.data.toString('utf8'));
            }
            catch {
                throw new Error('manifest.json 解析失败，请检查 JSON 语法');
            }
        }
        if (!manifest) {
            const jsFile = files.find((f) => /\.(?:js|mjs)$/i.test(f.relPath));
            if (!jsFile)
                throw new Error('扩展包缺少 manifest.json 且未找到 .js 入口脚本');
            const cssFile = files.find((f) => /\.css$/i.test(f.relPath));
            const baseName = fallbackName.replace(/\.(?:zip|js|mjs|json)$/i, '') || 'Imported Extension';
            manifest = {
                display_name: baseName,
                version: '1.0.0',
                js: jsFile.relPath,
                ...(cssFile ? { css: cssFile.relPath } : {}),
            };
            files.push({ relPath: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') });
        }
        const jsClean = typeof manifest.js === 'string' ? manifest.js.split('?')[0].replace(/^(?:\.\/|\/)+/, '') : '';
        if (!jsClean || !files.some((f) => f.relPath === jsClean)) {
            throw new Error(`manifest.json 指定的入口脚本不存在: ${jsClean || '(空)'}`);
        }
        const baseIdHint = (typeof manifest.id === 'string' && manifest.id.trim()) ||
            fallbackName.replace(/\.(?:zip|js|mjs|json)$/i, '') ||
            String(manifest.display_name || 'st-extension');
        const extId = this.sanitizeManagedExtId(baseIdHint);
        const baseDir = this.subPath('managed-extensions');
        fs.mkdirSync(baseDir, { recursive: true });
        const targetDir = path.resolve(baseDir, extId);
        if (!TavernStorage.isPathInsideDir(baseDir, targetDir)) {
            throw new Error('非法的扩展 ID');
        }
        const stagingDir = path.resolve(baseDir, `.tmp-${extId}-${Date.now()}`);
        fs.mkdirSync(stagingDir, { recursive: true });
        try {
            for (const f of files) {
                const dest = path.resolve(stagingDir, f.relPath);
                if (!TavernStorage.isPathInsideDir(stagingDir, dest))
                    continue;
                fs.mkdirSync(path.dirname(dest), { recursive: true });
                fs.writeFileSync(dest, f.data);
            }
            if (fs.existsSync(targetDir)) {
                fs.rmSync(targetDir, { recursive: true, force: true });
            }
            renameWithRetry(stagingDir, targetDir);
        }
        catch (err) {
            try {
                fs.rmSync(stagingDir, { recursive: true, force: true });
            }
            catch { /* ignore */ }
            throw err;
        }
        const cfgMap = this.getConfig().managedExtensions ?? {};
        if (!(extId in cfgMap)) {
            this.saveConfig({ managedExtensions: { ...cfgMap, [extId]: { enabled: false } } });
        }
        const info = this.listManagedExtensions().find((item) => item.id === extId);
        if (!info)
            throw new Error('扩展写入完成但校验失败');
        const entryJsText = fs.readFileSync(path.resolve(targetDir, info.jsFile), 'utf8');
        const hasLocalRelativeImports = /(?:from\s+|import\s*\(\s*)['"]\.\/(?!scripts\/|script\.js)[^'"]+\.(?:js|mjs)['"]/i.test(entryJsText);
        const warning = hasLocalRelativeImports
            ? '该扩展为多文件未打包源码，侧栏内直接加载可能存在相对子模块限制；建议使用单文件 bundle 构建版。'
            : undefined;
        return { info, warning };
    }
    deleteManagedExtension(id) {
        const safeExtId = id.replace(/[^a-zA-Z0-9_\-\.]/g, '');
        if (!safeExtId || safeExtId.includes('..'))
            return false;
        const baseDir = path.resolve(this.subPath('managed-extensions'));
        const targetDir = path.resolve(baseDir, safeExtId);
        if (!TavernStorage.isPathInsideDir(baseDir, targetDir))
            return false;
        let deleted = false;
        if (fs.existsSync(targetDir)) {
            fs.rmSync(targetDir, { recursive: true, force: true });
            deleted = true;
        }
        const cfgMap = { ...(this.getConfig().managedExtensions ?? {}) };
        if (safeExtId in cfgMap) {
            delete cfgMap[safeExtId];
            this.saveConfig({ managedExtensions: cfgMap });
            deleted = true;
        }
        return deleted;
    }
    listCollection(folder) {
        const dir = this.subPath(folder);
        if (!fs.existsSync(dir))
            return [];
        const results = [];
        for (const file of fs.readdirSync(dir)) {
            if (!file.endsWith('.json'))
                continue;
            const item = this.readJsonCached(path.join(dir, file));
            if (item)
                results.push(item);
        }
        return results;
    }
}
//# sourceMappingURL=storage.js.map