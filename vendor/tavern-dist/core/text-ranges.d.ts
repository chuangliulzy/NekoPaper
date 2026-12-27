/**
 * Span-based read-only scanner for locating protected regions (CoT blocks,
 * fenced/inline code, HTML/SVG documents) and removing non-overlapping spans
 * without magic sentinel placeholders.
 */
export interface TextSpan {
    start: number;
    end: number;
}
export interface ProtectedScanOptions {
    cotBlocks?: boolean;
    fencedCode?: boolean;
    inlineCode?: boolean;
    htmlDocs?: boolean;
    svgBlocks?: boolean;
    /** Optional predicate: when a fenced code block matches, do NOT mark it protected. */
    allowFencedIf?: (blockText: string) => boolean;
}
/**
 * Merges unsorted or overlapping half-open intervals `[start, end)` into
 * ascending, disjoint spans.
 */
export declare function mergeSpans(spans: TextSpan[]): TextSpan[];
/**
 * Binary-searches merged disjoint spans to check whether `offset` falls inside any span.
 */
export declare function isOffsetInSpans(offset: number, merged: TextSpan[]): boolean;
/**
 * Removes all given spans from `text` in a single linear pass.
 */
export declare function removeSpans(text: string, spans: TextSpan[]): string;
/**
 * Replaces every protected span with spaces of identical length so downstream
 * regexes preserve 1:1 character offsets with the original string.
 */
export declare function blankSpans(text: string, spans: TextSpan[]): string;
/**
 * Finds all protected `[start, end)` intervals in `text` according to `opts`.
 */
export declare function findProtectedSpans(text: string, opts: ProtectedScanOptions): TextSpan[];
/**
 * Locates all top-level spans of an arbitrarily nested tag pair (e.g. `<details>...</details>`)
 * using a linear depth counter instead of fixed-round regex passes.
 */
export declare function findNestedTagSpans(text: string, tagName: string): TextSpan[];
