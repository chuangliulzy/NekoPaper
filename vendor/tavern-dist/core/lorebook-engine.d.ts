import type { Lorebook, LorebookEntry } from './types.js';
/**
 * Parses both standalone SillyTavern World Info JSON (`entries` object or array)
 * and Character Card V2/V3 `character_book`.
 */
export declare function parseLorebookJson(raw: unknown, fallbackName?: string, id?: string): Lorebook;
/**
 * How many latest story turns (user input + narrative, 2 messages per turn) feed the keyword scan
 * for both the writer and the pre-generation plot planner. Both sides must use the same buffer:
 * the planner is shown the entries this scan activates, and names the others for promotion.
 */
export declare const LORE_SCAN_RECENT_TURNS = 6;
export interface LorebookScanOptions {
    recentMessages: string[];
    currentTurn: number;
    cooldownTurns: number;
    injectedLorebookTurns: Record<string, number>;
    tokenBudgetOverride?: number;
}
export interface TriggeredLorebookEntry {
    bookId: string;
    entryKey: string;
    entry: LorebookEntry;
}
export interface LorebookScanResult {
    constantBefore: TriggeredLorebookEntry[];
    constantAfter: TriggeredLorebookEntry[];
    triggered: TriggeredLorebookEntry[];
    skippedByCooldown: string[];
    estimatedTokens: number;
}
/**
 * SillyTavern-compatible World Info scanner with Antigravity cooldown deduplication.
 */
export declare function scanLorebooks(lorebooks: Lorebook[], options: LorebookScanOptions): LorebookScanResult;
