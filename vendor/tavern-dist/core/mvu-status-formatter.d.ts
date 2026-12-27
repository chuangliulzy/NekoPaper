export interface MvuStatusSection {
    title: string;
    lines: string[];
}
export interface MvuFormatOptions {
    userName?: string;
    charName?: string;
    useCodeTicks?: boolean;
    maxDepth?: number;
}
export declare function formatMvuScalar(value: unknown): string;
/**
 * Cleans an MVU `statData` object for user-facing display:
 * - Strips `$meta` / `$__META_EXTENSIBLE__$` / `_` internal keys via `readableMvuData`
 * - Deduplicates stale unreplaced `{{user}}` / `{{char}}` template keys when the resolved
 *   `userName` / `charName` sibling already exists, or renames them cleanly when no sibling exists.
 */
export declare function sanitizeMvuStatDataForDisplay(rawStatData: Record<string, unknown> | undefined | null, opts?: {
    userName?: string;
    charName?: string;
}): Record<string, unknown>;
/**
 * Folds short sibling scalar metrics into a single compact badge strip,
 * automatically pairing `*_本次`/`*_累计`, `*_当前`/`*_最大`, and `*_current`/`*_max` keys.
 */
export declare function foldShortScalarBadges(entries: Array<[string, unknown]>, useCodeTicks?: boolean): string;
/**
 * Converts any card's MVU `statData` tree into clean, scannable top-level sections
 * suitable for Discord Status Embed fields, Discord prose mode, or plain-text IM channels.
 */
export declare function buildMvuStatusSections(rawStatData: Record<string, unknown> | undefined | null, opts?: MvuFormatOptions): MvuStatusSection[];
/**
 * Renders MVU status sections as Markdown unordered-list blocks for Discord prose mode or plain IMs.
 */
export declare function formatMvuSectionsAsMarkdown(sections: MvuStatusSection[], opts?: {
    heading?: string;
}): string;
