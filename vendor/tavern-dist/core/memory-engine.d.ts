import type { MemoryPluginConfig, StoryTurn } from './types.js';
export declare const DEFAULT_MEMORY_PLUGIN_CONFIG: MemoryPluginConfig;
export declare function resolveMemoryPluginConfig(raw?: Partial<MemoryPluginConfig> | null): MemoryPluginConfig;
/**
 * Builds the concise prompt contract instructing the model to append a ~200-char
 * per-turn summary inside `<memory_summary>...</memory_summary>`.
 * Layer 1 (this contract) and layer 2 (the structured database) are independent switches:
 * the writer always produces the per-turn summary while this plugin is enabled.
 */
export declare function buildMemoryPromptInstruction(raw?: Partial<MemoryPluginConfig> | null): string;
export interface ExtractedMemorySummary {
    summary: string;
    /** Narrative with `<memory_summary>` removed only when `stripOwnTag` is true; compat tags are never stripped */
    strippedText: string;
    matchedTag: string | null;
}
/**
 * Extracts a turn's concise summary from `<memory_summary>` (preferred) or compatible
 * preset tags (`<wave_summary>`, `<summary>`), ignoring literal tag mentions in CoT or code spans
 * and ignoring HTML `<details><summary>...</summary></details>` at any nesting depth.
 */
export declare function extractMemorySummary(text: string): ExtractedMemorySummary;
/**
 * Removes `<memory_summary>...</memory_summary>` from a narrative before feeding it
 * as full prose in the recent window so the model does not read duplicated summaries.
 */
export declare function stripMemorySummaryTags(text: string): string;
/**
 * Generates a lightweight fallback excerpt for legacy turns created before the
 * memory plugin was enabled (when `turn.memorySummary` is absent).
 */
export declare function buildFallbackSummary(turn: StoryTurn, maxChars?: number): string;
export interface FloorWindowSplit<T = StoryTurn> {
    /** Older turns whose full prose is replaced by concise summaries */
    summarizedTurns: T[];
    /** Recent turns kept in full prose (boundary turn may keep AI prose only when recentFullFloors is odd) */
    fullEntries: Array<{
        turn: T;
        includeUserFull: boolean;
    }>;
    totalFloors: number;
    fullFloorCount: number;
    summarizedFloorCount: number;
}
export declare function countStoryFloors(turns: ReadonlyArray<{
    userMessage?: string;
    userOnly?: true;
}>): number;
/**
 * Splits story turns by exact floor count (each userMessage = 1 floor, each narrative = 1 floor).
 * For example, `recentFullFloors = 10` keeps the latest 5 complete turns (5 user + 5 assistant floors);
 * `recentFullFloors = 7` keeps the latest 3 complete turns (6 floors) + the 4th-from-last assistant floor (1 floor).
 */
export declare function splitTurnsByRecentFloors<T extends {
    userMessage?: string;
    userOnly?: true;
}>(turns: T[], recentFullFloors: number): FloorWindowSplit<T>;
