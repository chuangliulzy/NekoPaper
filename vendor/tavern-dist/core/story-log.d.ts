import type { ChatSlotSummary, MemoryPluginConfig, RegexScript, StoryTurn } from './types.js';
export declare function storyTurnText(cleanedText: string, displayText?: string): {
    narrative: string;
    displayNarrative: string | undefined;
    memorySummary: string | undefined;
};
export declare function resolveStoryKey(cardId: string, slotId?: string): string;
export declare function estimateContextTokens(text: string): number;
export interface ResumeBudgetOptions {
    /** Max estimated context tokens for resumed history (default: 150_000). */
    maxContextTokens?: number;
    /** Hard UTF-8 byte safety ceiling for resumed history (default: 480_000). */
    maxContextBytes?: number;
    /** Optional explicit turn cap; 0 or omitted means unlimited (bounded only by context budget). */
    maxTurns?: number;
    /** Optional memory plugin config; when enabled, only recentFullFloors are sent in full prose and earlier turns are condensed to memorySummary. */
    memoryPlugin?: Partial<MemoryPluginConfig>;
    /**
     * Starting SillyTavern message depth for the most recent historical message (default: 0).
     * Pass `1` when a new current-turn user input follows the history so the previous AI floor
     * receives `depth = 1` and `minDepth: 1` promptOnly cleanup regexes match as in SillyTavern.
     */
    depthOffset?: number;
}
/**
 * Counts how many SillyTavern chat messages (user + assistant) are represented by `turns`,
 * used to compute the accurate depth of Turn #0 (opening greeting) before `turns`.
 */
export declare function countHistoryMessages(turns: readonly StoryTurn[]): number;
export declare class StoryLogStore {
    private readonly storiesDir;
    private readonly turnsCache;
    private snapshotCache?;
    constructor(dataDir: string);
    private filePath;
    private invalidateStoryCache;
    getFileRevision(storyKey: string): {
        revision: string;
        exists: boolean;
        size: number;
    } | null;
    /**
     * Lists all playthrough chat slots for a given card (backward-compatible with legacy `<cardId>.jsonl` as `'default'`).
     */
    listSlots(cardId: string, activeSlotId?: string): ChatSlotSummary[];
    createSlot(cardId: string): {
        slotId: string;
        storyKey: string;
    };
    deleteSlot(storyKey: string): void;
    readTurns(storyKey: string): StoryTurn[];
    readSnapshots(storyKey: string, turnIds: string[]): Map<string, StoryTurn['statData']>;
    appendTurn(storyKey: string, input: Omit<StoryTurn, 'turnId' | 'index' | 'createdAt'>): StoryTurn;
    /** Verify the version of the active floor before applying an iframe's queued write. */
    checkLatestSnapshot(storyKey: string, expectedTurnId: string | null, next?: Record<string, unknown>): boolean;
    editTurn(storyKey: string, turnId: string, narrative: string): StoryTurn[];
    editTurnUserMessage(storyKey: string, turnId: string, userMessage: string): StoryTurn[];
    editTurnSummary(storyKey: string, turnId: string, memorySummary: string): StoryTurn[];
    /**
     * Counts non-empty JSONL turn lines by scanning raw UTF-8 bytes directly without JSON.parse.
     */
    countTurns(storyKey: string): number;
    /**
     * Rolls back the JSONL story log:
     * - inclusive=true: keeps turns up to and including `turnId` (drops everything after)
     * - inclusive=false: deletes `turnId` and everything after (for re-rolling that turn)
     */
    rollbackToTurn(storyKey: string, turnId: string, inclusive: boolean): StoryTurn[];
    formatForForkResume(turns: StoryTurn[], charName: string, userName: string, budgetOrMaxTurns?: number | ResumeBudgetOptions, regexScripts?: RegexScript[]): string;
    replaceTurns(storyKey: string, turns: StoryTurn[]): StoryTurn[];
    private rewrite;
    private replaceLogFile;
}
