import type { DirectorGoalSet, StoryDirectorState } from './types.js';
/**
 * Story director (阶段目标生成器) core: scheduling, output parsing and the goal ledger.
 *
 * The director replaces the old per-turn QRF scene planner. Like RUBY's director it runs on a cycle
 * (fixed interval in committed floors, or an adaptive interval the model picks itself) and keeps a
 * persistent product: the goal ledger (long / mid / short term + next step) and the latest directive.
 */
/** Same default cycle as RUBY's director (`cycleLength: 20`). */
export declare const DEFAULT_DIRECTOR_INTERVAL = 20;
/** Same upper bound as RUBY's aggressive interval range (2..60). */
export declare const DEFAULT_DIRECTOR_MAX_INTERVAL = 60;
/** Same retry count as RUBY's `retryLimit`. */
export declare const DEFAULT_DIRECTOR_RETRY_LIMIT = 2;
/** Same default as RUBY's `minSpacing` (0 = no minimum spacing). */
export declare const DEFAULT_DIRECTOR_MIN_SPACING = 0;
/** Short-term goal stall threshold (floors) before a rewrite is required. */
export declare const DEFAULT_DIRECTOR_STALL_FLOORS = 40;
/** Lower bound a `minSpacing` setting imposes on the gap between two director runs (0 = none). */
export declare function directorSpacingFloor(minSpacing: unknown): number;
/** Normalized goal text for "was it rewritten?" comparisons (case / whitespace / punctuation blind). */
export declare function normalizeGoalText(text: unknown): string;
/** How stale the ledger's short-term goal is at a given floor (see `stallFloors`). */
export interface DirectorStallInfo {
    /** Floors since the short-term goal was set / last rewritten. */
    age: number;
    /** Threshold in floors (0 = stall detection off). */
    threshold: number;
    /** True when the goal has gone `threshold` floors without a rewrite. */
    stalled: boolean;
    /** Writer receipts since the short-term goal was set. */
    receipts: number;
    /** The short-term goal currently in the ledger (what a rewrite is compared against). */
    prevShort: string;
    /** Floor at which the current short-term goal was set. */
    goalSetFloor?: number;
}
export declare function computeDirectorStall(state: StoryDirectorState, floors: number, stallFloors: unknown): DirectorStallInfo;
export interface ParsedDirectorOutput {
    ok: boolean;
    /** Failure that a retry may fix (missing block / fields, or a stalled short-term goal not rewritten). */
    retryable: boolean;
    reason?: string;
    phase?: string;
    goals?: DirectorGoalSet;
    /** The directive block handed to the writer this turn (advance + foreshadow + forbid). */
    directive: string;
    /** Adaptive next interval, already clamped to [max(2, minSpacing), maxInterval]. */
    nextRefresh?: number;
    /** Non-fatal rule violations recorded for this run (e.g. a 下次刷新 below minSpacing was raised). */
    warnings: string[];
    recalledCodes: string[];
    promotedLoreCodes: string[];
}
export declare function createDirectorState(floors: number): StoryDirectorState;
export declare function ensureDirectorState(state: StoryDirectorState | null, floors: number): StoryDirectorState;
/** True when the director should run at this committed-floor count (and has not run for it yet). */
export declare function isDirectorDue(state: StoryDirectorState, floors: number): boolean;
export declare function clampDirectorInterval(value: unknown, maxInterval: number, minSpacing?: number): number | undefined;
export declare function applyDirectorSuccess(state: StoryDirectorState, params: {
    runFloor: number;
    goals?: DirectorGoalSet;
    directive: string;
    nextRefresh?: number;
    interval: number;
    adaptive: boolean;
    maxInterval: number;
    minSpacing?: number;
    warnings?: string[];
}): StoryDirectorState;
/**
 * A failed director run: remember the floor so the same floor is not retried in a loop, and keep the
 * schedule untouched — the next floor is due again, which gives the parse failure a natural retry.
 */
export declare function applyDirectorFailure(state: StoryDirectorState, params: {
    runFloor: number;
    reason: string;
}): StoryDirectorState;
/** Records a writer receipt ("what did this floor advance?"). */
export declare function appendDirectorReceipt(state: StoryDirectorState, params: {
    floor: number;
    note: string;
}): StoryDirectorState;
/**
 * Floor-shift rule copied from RUBY's director: a deleted floor only shifts a target when it lies
 * before it and no longer exists after the deletion (re-generating the last floor keeps indexes).
 */
export declare function directorFloorShift(deletedOldIndexes: ReadonlyArray<number>, floor: number, floorsAfter: number): number;
/** Shifts the whole director state after story turns were deleted (rollback). */
export declare function shiftDirectorStateOnRollback(state: StoryDirectorState, deletedOldIndexes: ReadonlyArray<number>, floorsAfter: number): StoryDirectorState;
/** Text block injected into the writer's context every turn (from the ledger the director keeps). */
export declare function formatDirectorLedgerText(state: StoryDirectorState | null | undefined): string;
/**
 * Parses the director output. A `<director>…</director>` block is preferred; a legacy `<plot>…</plot>`
 * block (or plain key: value text) is accepted so older prompts and custom prompts keep working.
 */
export declare function parseDirectorOutput(rawText: string, opts: {
    enableChronicleRecall: boolean;
    adaptive?: boolean;
    maxInterval?: number;
    /** RUBY-style minimum spacing between two director runs (raises the adaptive lower bound). */
    minSpacing?: number;
    /** Stall view of the ledger at this run (see computeDirectorStall). */
    stall?: DirectorStallInfo;
}): ParsedDirectorOutput;
