import { type CharacterCard, type ImBridgeRuntimeState, type ImBridgeSecrets, type Lorebook, type ManagedExtensionInfo, type PendingForkContext, type PeriodicAnalyzerSecrets, type Preset, type RegexScript, type SessionRuntime, type SessionSnapshot, type StoryDirectorState, type TavernConfig, type TavernHelperScript } from './types.js';
import type { StoryAnalyzerState } from './analyzer-engine.js';
import type { RewriteDocument } from './rewrite-engine.js';
import type { StoryTableDatabaseState } from './table-db-types.js';
export declare const DEFAULT_PLUGIN_DATA_DIR: string;
export declare function resolveDataDir(override?: string): string;
/**
 * Publishes the active plugin data directory path so detached plugin sidecars
 * (which do not always inherit PLUGIN_DATA) resolve the exact same store as MCP & hooks.
 */
export declare function publishRuntimeDataDirPointer(dataDir: string): void;
/**
 * Windows-safe atomic rename with brief retry backoff on transient EPERM/EACCES/EBUSY
 * caused by concurrent MCP/hook processes or antivirus/indexer locks, plus guaranteed `.tmp` cleanup.
 */
export declare function renameWithRetry(tmpPath: string, filePath: string, maxAttempts?: number): void;
export interface LorebookSummaryRecord {
    id: string;
    name: string;
    entryCount: number;
    constantCount: number;
    scanDepth: number;
    tokenBudget: number;
    importedAt: string;
}
export interface CardSummaryRecord {
    id: string;
    name: string;
    scenarioPreview: string;
    tags: string[];
    avatar?: string;
    avatarSize: number;
    hasEmbeddedLorebook: boolean;
    embeddedLorebookName?: string;
    charWorldbookName?: string;
    embeddedLorebookCount: number;
    hasFrontendHtml: boolean;
    hasHelperScripts: boolean;
    importedAt: string;
    /** Complete deduplicated CSP resource origins derived identically to collectDynamicResourceDomains(). */
    allResourceOrigins: string[];
}
export declare class TavernStorage {
    readonly rootDir: string;
    private readonly jsonCache;
    constructor(dataDir?: string);
    private subPath;
    /**
     * Stat-validated in-memory JSON cache: avoids re-reading & re-parsing large card/preset
     * JSON files on every UI poll while automatically invalidating whenever mtimeMs or size changes.
     */
    private readJsonCached;
    private invalidateCache;
    getConfig(): TavernConfig;
    saveConfig(patch: Partial<TavernConfig>): TavernConfig;
    getGlobalRegexScripts(): RegexScript[];
    saveGlobalRegexScripts(scripts: RegexScript[]): void;
    getGlobalHelperScripts(): TavernHelperScript[];
    saveGlobalHelperScripts(scripts: TavernHelperScript[]): void;
    private loadCardIndexEntries;
    private persistCardIndexEntries;
    /**
     * Returns lightweight metadata + CSP origins for every card using a stat-validated disk index
     * (`.card-index.json`). Unchanged multi-MB card JSON files are skipped on cold start; any file
     * whose `mtimeMs` or `size` differs transparently falls back to full JSON parsing.
     */
    listCardSummaries(): CardSummaryRecord[];
    listCards(): CharacterCard[];
    getCard(id: string): CharacterCard | null;
    saveCard(card: CharacterCard): CharacterCard;
    private readCardFavoriteIds;
    private writeCardFavoriteIds;
    listCardFavoriteIds(): string[];
    setCardFavorite(id: string, favorite: boolean): string[];
    deleteCard(id: string): boolean;
    private matchesCardStoryKey;
    private deleteCardScopedFiles;
    private pruneCardSessionData;
    listPresets(): Preset[];
    getPreset(id: string): Preset | null;
    savePreset(preset: Preset): Preset;
    deletePreset(id: string): boolean;
    private loadLorebookIndexEntries;
    private persistLorebookIndexEntries;
    /**
     * Returns lightweight metadata for every lorebook using a stat-validated disk index
     * (`.lorebook-index.json`). Unchanged multi-MB worldbook JSON files are skipped on cold start.
     */
    listLorebookSummaries(): LorebookSummaryRecord[];
    listLorebooks(): Lorebook[];
    getLorebook(id: string): Lorebook | null;
    saveLorebook(book: Lorebook): Lorebook;
    deleteLorebook(id: string): boolean;
    getSession(conversationId: string): SessionRuntime;
    saveSession(session: SessionRuntime): SessionRuntime;
    listSnapshots(): SessionSnapshot[];
    saveSnapshot(snapshot: SessionSnapshot): SessionSnapshot;
    setPendingFork(fork: PendingForkContext): void;
    peekPendingFork(): PendingForkContext | null;
    consumePendingFork(): PendingForkContext | null;
    getImSecrets(): ImBridgeSecrets;
    saveImSecrets(patch: Partial<ImBridgeSecrets>): ImBridgeSecrets;
    getImRuntime(): ImBridgeRuntimeState;
    updateImRuntime(updater: (current: ImBridgeRuntimeState) => ImBridgeRuntimeState): ImBridgeRuntimeState;
    getAnalyzerSecrets(): PeriodicAnalyzerSecrets;
    saveAnalyzerSecrets(patch: Partial<PeriodicAnalyzerSecrets>): PeriodicAnalyzerSecrets;
    getChatAnalysisLorebook(storyKey: string): Lorebook | null;
    saveChatAnalysisLorebook(storyKey: string, lorebook: Lorebook): Lorebook;
    deleteChatAnalysisLorebook(storyKey: string): void;
    getStoryAnalyzerState(storyKey: string): StoryAnalyzerState | null;
    saveStoryAnalyzerState(storyKey: string, state: StoryAnalyzerState): StoryAnalyzerState;
    deleteStoryAnalyzerState(storyKey: string): void;
    getStoryDirectorState(storyKey: string): StoryDirectorState | null;
    saveStoryDirectorState(storyKey: string, state: StoryDirectorState): StoryDirectorState;
    deleteStoryDirectorState(storyKey: string): void;
    getStoryTableDatabase(storyKey: string): StoryTableDatabaseState | null;
    saveStoryTableDatabase(storyKey: string, state: StoryTableDatabaseState): StoryTableDatabaseState;
    deleteStoryTableDatabase(storyKey: string): void;
    getExtensionSettings(): Record<string, unknown>;
    saveExtensionSettings(patch: Record<string, unknown>, replace?: boolean): Record<string, unknown>;
    getRewriteDocument(): RewriteDocument | null;
    saveRewriteDocument(doc: RewriteDocument): RewriteDocument;
    private resolveMediaPath;
    saveUserMedia(subdir: string, filename: string, content: Buffer): {
        relativePath: string;
        fullPath: string;
        bytes: number;
    };
    deleteUserMedia(subdir: string, filename: string): boolean;
    listUserMedia(subdir: string): Array<{
        name: string;
        relativePath: string;
        sizeBytes: number;
        updatedAt: string;
    }>;
    readUserMedia(subdir: string, filename: string): {
        buffer: Buffer;
        filename: string;
    } | null;
    /**
     * Computes a fast, deterministic stat-only fingerprint across root JSON configs,
     * `cards/`, `presets/`, `lorebooks/`, and `managed-extensions/` (including nested files)
     * using strictly `existsSync` + `readdirSync` + `statSync` (zero `readFileSync`, zero `JSON.parse`).
     */
    getAssetsFingerprint(): string;
    private static isPathInsideDir;
    listManagedExtensions(): ManagedExtensionInfo[];
    getManagedExtensionAssets(id: string): {
        info: ManagedExtensionInfo;
        js: string;
        css: string;
    } | null;
    private sanitizeManagedExtId;
    /**
     * Minimal pure-Node ZIP reader supporting Store (method 0) and Deflate (method 8)
     * with strict path-traversal and 30 MB total decompressed size limits.
     */
    private extractZipEntriesSafe;
    installManagedExtensionZip(zipBase64: string, filename?: string): {
        info: ManagedExtensionInfo;
        warning?: string;
    };
    installManagedExtensionFiles(files: Array<{
        name: string;
        content: string;
        encoding?: 'utf8' | 'base64';
    }>, fallbackName?: string): {
        info: ManagedExtensionInfo;
        warning?: string;
    };
    private writeManagedExtensionBundle;
    deleteManagedExtension(id: string): boolean;
    private listCollection;
}
