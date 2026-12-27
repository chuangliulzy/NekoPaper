import type { CharacterCard, Preset, RegexScript } from './types.js';
import { type MacroContext } from './macro-engine.js';
export declare function resolveRegexScripts(globalScripts: readonly RegexScript[], preset?: Pick<Preset, 'regexScripts'> | null, card?: Pick<CharacterCard, 'regexScripts'> | null): RegexScript[];
export interface RegexRunOptions {
    /** SillyTavern regex placement id (1 = User Input, 2 = AI Output, etc.) */
    placement: number;
    /** 'display' = side-pane reader; 'prompt' = model context / fork resume compression */
    target: 'display' | 'prompt';
    /** 0 = latest message, 1 = previous message, etc. */
    depth: number;
    macroCtx?: MacroContext;
    /** Supply the conventional status anchor on a committed assistant floor when its renderer consumes it. */
    supplyMissingStatusPlaceholder?: boolean;
}
/**
 * Closes a dangling top-level reasoning/CoT tag (e.g. unclosed `<think_nya>`) right before
 * a prose container boundary (`<game>`, `<content>`, `<text>`, etc.) so downstream MVU and
 * display-regex passes treat the reasoning section and narrative prose separately.
 * Properly ignores CoT/prose tag mentions inside fenced or inline code and handles replies
 * where an earlier CoT block closed normally before a subsequent unclosed CoT tag.
 */
export declare function closeDanglingCotTags(input: string): string;
/** Only a single unambiguous menu can be the target of a numbered reply. */
export declare function promptOptionBody(input: string): string;
/**
 * Strips non-narrative action-option blocks (e.g. `<wave_options>`, `<options>`, `<choices>`)
 * from historical assistant prose before sending it back into the model prompt or lorebook scanner,
 * while ignoring literal tag mentions inside fenced/inline code blocks and never mutating stored floors.
 */
export declare function stripPromptOptionBlocks(input: string): string;
/**
 * Strips `<initvar>...</initvar>` initialization blocks from opening scenes before injecting them
 * into the model prompt (their data has already been extracted into `statData`).
 */
export declare function stripInitVarBlocks(input: string): string;
export type FloorSegment = {
    kind: 'text';
    content: string;
} | {
    kind: 'html';
    html: string;
} | {
    kind: 'widget';
    html: string;
    title?: string;
};
/**
 * Parses a SillyTavern regex string (either `/pattern/flags` or bare `pattern`).
 */
export declare function parseStRegex(rawPattern: string): RegExp | null;
/**
 * Executes a list of SillyTavern regex scripts in order, honoring placement,
 * markdownOnly/promptOnly, minDepth/maxDepth, trimStrings, {{match}}, and substituteRegex.
 */
export declare function applyRegexScripts(input: string, scripts: RegexScript[], opts: RegexRunOptions): string;
/**
 * Generic post-regex fallback for ANY unknown custom XML tags (from unseen presets or cards).
 * - Protects fenced code blocks and full HTML documents from modification.
 * - Unwraps generic prose container tags (e.g. `<content>`, `<narrative>`, `<story>`).
 * - Strips leftover self-closing custom placeholder tags (e.g. `<StatusPlaceHolderImpl/>`) if no regex consumed them.
 * - Folds all other non-HTML paired custom tags (`<foo_bar>...</foo_bar>`) into native zero-script `<details>` drawers
 *   so unknown preset/card metadata NEVER leaks raw into narrative prose.
 */
export declare function foldUnknownCustomTags(input: string, mode?: 'fold' | 'keep' | 'hide', hideUnmatchedUpdates?: boolean): string;
export declare function sanitizeStaticHtml(html: string): string;
/**
 * Deterministic 3-way splitter for post-regex AI floor output:
 * 1. `widget`: Fenced ```html / bare HTML ``` blocks, full HTML documents, or any HTML containing `<style>`/`<script>`/event handlers -> sandbox iframe host
 * 2. `html`: Static lightweight HTML blocks (e.g., `<details>...</details>`) without styles/scripts -> native inline HTML
 * 3. `text`: Plain narrative / Markdown paragraphs -> Warm Ink Serif reader
 */
export declare function splitFloorSegments(input: string): FloorSegment[];
