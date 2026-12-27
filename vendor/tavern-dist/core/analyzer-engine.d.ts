import { type AnalyzerPresetConfig, type AnalyzerTaskConfig, type NormalizedCardAnalyzerConfig } from './analyzer-config.js';
import type { ShujukuSummaryPayload } from './table-db-worldbook.js';
import type { CharacterCard, Lorebook, LorebookEntry, PeriodicAnalyzerExecutor, StoryTurn } from './types.js';
export declare const ANALYZER_MAX_READ_FLOORS = 20;
export declare const ANALYZER_MAX_INPUT_CHARS = 200000;
export interface AnalyzerOutputSnapshot {
    outputKey: string;
    taskName: string;
    content: string;
    at: number;
}
export interface AnalyzerRunLogEntry {
    at: number;
    taskKey: string;
    displayName: string;
    ok: boolean;
    executor: PeriodicAnalyzerExecutor;
    outputKey?: string;
    reason?: string;
    floorsRead?: string;
    sanitizedSummary?: string;
}
export interface StoryAnalyzerState {
    storyKey: string;
    cardId: string;
    baselineOrdinal: number;
    bookmarks: Record<string, number>;
    triggeredKeys: string[];
    lastSnapshot?: AnalyzerOutputSnapshot;
    logs: AnalyzerRunLogEntry[];
    updatedAt: string;
}
export declare function createDefaultStoryAnalyzerState(storyKey: string, cardId: string): StoryAnalyzerState;
export declare function createEmptyChatAnalysisLorebook(storyKey: string, cardName: string): Lorebook;
/**
 * Resolves the active opening greeting text for a card + storyKey.
 */
export declare function resolveActiveOpeningGreeting(card: CharacterCard, greetingIndex?: number): string;
/**
 * Matches SillyTavern ordinal counting:
 * - Opening greeting (`#0`) counts as ordinal 1 when present.
 * - Committed story turns (`#1..#N`) count as ordinals `2..N+1` (or `1..N` if no opening greeting).
 */
export declare function countStoryOrdinals(turns: ReadonlyArray<StoryTurn>, openingGreeting: string): number;
export declare function extractAnalyzerBodyContent(raw: string, customTags?: string[]): string;
export declare function cleanAnalyzerBodyText(raw: string): string;
export declare function applyTaskTagFilter(text: string, task: AnalyzerTaskConfig): string;
export interface IncrementalReadResult {
    /** Unmodified incremental text for keyword scanning (before summary replacement / truncation) */
    rawText: string;
    /** Prepared body text after optional memorySummary replacement, tag filtering, and char cap */
    text: string;
    startFloor: number;
    endFloor: number;
    count: number;
    truncatedChars: number;
    summaryApplied: boolean;
}
export declare function buildIncrementalRead(params: {
    openingGreeting: string;
    turns: ReadonlyArray<StoryTurn>;
    charName: string;
    userName: string;
    bookmark: number;
    customTags: string[];
    task: AnalyzerTaskConfig;
    useMemorySummary: boolean;
    unlimitedInputChars: boolean;
    /** Optional shujuku / TableDB condensed summary + processed boundary ordinal (RUBY parity) */
    shujukuSummary?: ShujukuSummaryPayload | null;
}): IncrementalReadResult;
/**
 * Exact-key lookup across a prioritized list of lorebooks (including disabled entries,
 * because card analyzer prompt & reference entries are intentionally disabled for normal chat).
 */
export declare function findLorebookEntryByKey(books: ReadonlyArray<Lorebook | null | undefined>, exactKey: string): {
    book: Lorebook;
    entry: LorebookEntry;
} | null;
export interface AssembledAnalyzerMessage {
    role: 'system' | 'user' | 'assistant';
    content: string;
}
export interface AssembledAnalyzerPrompt {
    taskKey: string;
    displayName: string;
    outputKey: string;
    messages: AssembledAnalyzerMessage[];
    /** Unified single-block prompt for subagent SessionStart injection */
    subagentSystemPrompt: string;
    startFloor: number;
    endFloor: number;
    floorsCount: number;
}
/**
 * Builds the exact analysis prompt and message list for one scheduled/manual task,
 * resolving references, prior outputs (`useOutputs`), constraint library, and card framing rules.
 */
export declare function assembleAnalyzerTaskPrompt(params: {
    card: CharacterCard;
    cardConfig: NormalizedCardAnalyzerConfig;
    preset: AnalyzerPresetConfig;
    taskKey: string;
    task: AnalyzerTaskConfig;
    chatLorebook: Lorebook | null;
    externalLorebooks: Lorebook[];
    incremental: IncrementalReadResult;
    userName: string;
    respectCardFraming: boolean;
    chatVariables?: Record<string, unknown>;
}): AssembledAnalyzerPrompt | {
    error: string;
};
export interface ApplyAnalyzerOutputResult {
    ok: boolean;
    reason?: string;
    sanitizedSummary: string;
    cleanedContent: string;
    createdEntry: boolean;
}
/**
 * Post-processes (optional clean-room mechanical sanitizer) and writes an analyzer task output
 * into the per-playthrough dynamic lorebook while capturing a 1-slot pre-overwrite rollback snapshot.
 */
export declare function applyAnalyzerOutputToLorebook(params: {
    lorebook: Lorebook;
    state: StoryAnalyzerState;
    task: AnalyzerTaskConfig;
    taskKey: string;
    rawOutput: string;
    endOrdinal: number;
    enableSanitizer: boolean;
}): ApplyAnalyzerOutputResult;
/**
 * Restores the single-slot pre-overwrite snapshot into the per-playthrough dynamic lorebook.
 */
export declare function restoreAnalyzerSnapshot(lorebook: Lorebook, state: StoryAnalyzerState): {
    ok: boolean;
    outputKey?: string;
    reason?: string;
};
/**
 * Merges a per-playthrough dynamic analysis lorebook with card embedded + external lorebooks.
 * Any enabled entry in the dynamic lorebook shadows matching primary-key entries in
 * `card.embeddedLorebook` (non-mutating), matching RUBY's `disableCharEntry` behavior
 * while keeping multiple playthroughs completely isolated.
 */
export declare function mergeChatAnalysisLorebooks(embeddedLorebook: Lorebook | undefined, externalLorebooks: Lorebook[], chatLorebook: Lorebook | null | undefined): {
    embeddedLorebook: Lorebook | undefined;
    lorebooks: Lorebook[];
};
/**
 * Resyncs analyzer bookmarks, baselineOrdinal, and idempotency keys after turns are deleted or rolled back.
 */
export declare function resyncAnalyzerStateAfterRollback(state: StoryAnalyzerState, newTotalOrdinals: number, cycleLength: number): boolean;
