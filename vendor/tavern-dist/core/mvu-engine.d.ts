import type { Lorebook, MvuCommand } from './types.js';
import { type TextSpan } from './text-ranges.js';
export declare function cloneDeep<T>(value: T): T;
/**
 * Strips any keys starting with `$` (JS-Slash-Runner / MVU metadata convention).
 */
export declare function stripHiddenDollarKeys(value: unknown): unknown;
/**
 * Parses lodash-style property paths supporting dot notation, numeric indices,
 * and quoted bracket keys: `a.b[0].c`, `时间[0]`, `角色['a.b'].属性`.
 */
export declare function parseLodashPath(path: string): string[];
export declare function getByDotPath(obj: unknown, dotPath: string): unknown;
export declare function setByDotPath(obj: Record<string, unknown>, dotPath: string, value: unknown): Record<string, unknown>;
export declare function unsetByDotPath(obj: Record<string, unknown>, dotPath: string): boolean;
export declare const lodashShim: {
    get: (obj: unknown, path: string, defaultValue?: unknown) => unknown;
    set: (obj: Record<string, unknown>, path: string, value: unknown) => Record<string, unknown>;
    unset: (obj: Record<string, unknown>, path: string) => boolean;
    assign: (target: Record<string, unknown>, ...sources: Array<Record<string, unknown>>) => Record<string, unknown>;
    cloneDeep: typeof cloneDeep;
};
/**
 * Extracts and deep-merges initial MVU `stat_data` JSON from all `[initvar]` / `[InitVar]*`
 * entries (e.g. `[InitVar]`, `[InitVar]1st`, `[InitVar]2nd`, commonly marked disabled in ST).
 */
export declare function extractInitVarFromLorebooks(lorebooks: {
    entries: Pick<Lorebook['entries'][number], 'keys' | 'comment' | 'order' | 'content'>[];
}[], userName?: string, charName?: string): Record<string, unknown> | null;
/**
 * Extracts and deep-merges initial MVU `stat_data` from `<initvar>...</initvar>` tags
 * embedded inside opening greetings (`firstMessage` / `alternateGreetings`) or card text.
 * Supports both JSON and YAML payloads and unwraps accidental double-nested `stat_data`.
 */
export declare function extractInitVarFromText(text: string, userName?: string, charName?: string): Record<string, unknown> | null;
/**
 * Non-destructively backfills missing initial MVU keys from `baseInit` into `current`
 * while preserving all existing runtime updates in `current`.
 */
export declare function mergeInitVarDefaults(baseInit: Record<string, unknown>, current: Record<string, unknown>): Record<string, unknown>;
export interface MvuUpdateResult {
    statData: Record<string, unknown>;
    appliedCount: number;
    rejectedPaths: string[];
    cleanedText: string;
    displayText?: string;
}
/** Locate executable update blocks without pairing literal tags across protected text. */
export declare function findMvuBlocks(text: string): Array<TextSpan & {
    bodyStart: number;
    bodyEnd: number;
}>;
/** Retain the source only when stripping MVU markup would lose display-regex input. */
export declare function splitMvuNarrative(text: string, blocks?: TextSpan[]): Pick<MvuUpdateResult, 'cleanedText' | 'displayText'>;
/**
 * Stable signature of every executable `<update>` / `<UpdateVariable>` block in `text`.
 *
 * `story_commit_turn` and the PreInvocation fallback both call `applyMvuUpdates` on text that may
 * describe the SAME payload. Signing only the update blocks (ignoring surrounding prose) lets both
 * paths agree on "this payload was already applied" even when the transcript copy has extra wrapper
 * text. Returns `''` when the text contains no closed MVU block, so callers can fail open.
 */
export declare function computeMvuBlockSignature(text: string): string;
export interface MvuUpdateOptions {
    userName?: string;
    charName?: string;
    onCommand?: (command: MvuCommand) => void;
}
/**
 * Parses `<update>...</update>` and `<UpdateVariable>...</UpdateVariable>` blocks
 * containing RFC 6902 JSON Patch arrays or `_.set` / `_.add` / `_.unset` / `_.assign` / `_.insert` / `_.remove` statements,
 * applies them to `stat_data` with `_` readonly protection, and returns cleaned narrative prose.
 */
export declare function applyMvuUpdates(currentStatData: Record<string, unknown>, text: string, options?: MvuUpdateOptions): MvuUpdateResult;
