import type { StoryTurn } from './types.js';
import type { StoryTableDatabaseState, TableDatabaseConfig, TableDbRunLogEntry, TableSheet, TableTemplateDocument } from './table-db-types.js';
export declare function isChronicleSheetName(name: string): boolean;
export declare function isOutlineSheetName(name: string): boolean;
export declare function cloneSheetContent(content: ReadonlyArray<ReadonlyArray<string>>): string[][];
export declare function createStoryTableDatabaseState(storyKey: string, cardId: string, template: TableTemplateDocument, templateName?: string): StoryTableDatabaseState;
export declare function getOrderedSheets(state: StoryTableDatabaseState): TableSheet[];
/**
 * Computes the effective processed AI floor ordinal of the database, used for the RUBY
 * summaryProvider boundary replacement.
 * Prioritizes chronicle/summary sheet frontier when > 0, else max frontier across all sheets.
 */
export declare function getEffectiveDbBoundaryOrdinal(state: StoryTableDatabaseState | null | undefined): number;
export declare function hasAnyDbDataRows(state: StoryTableDatabaseState | null | undefined): boolean;
export interface TableUpdatePlanGroup {
    groupId: number;
    sheetKeys: string[];
    sheetNames: string[];
    startOrdinal: number;
    endOrdinal: number;
    batchSize: number;
    contextDepth: number;
}
/**
 * Schedules due sheets using shujuku-compatible per-sheet frontiers:
 * - `-1` inherits global config
 * - `updateFrequency === 0` disables automatic updates (manual only)
 * - Groups due sheets by `(groupId, startOrdinal, endOrdinal, batchSize)` into batched LLM calls
 */
export declare function planTableDatabaseUpdates(state: StoryTableDatabaseState, totalOrdinals: number, cfg: TableDatabaseConfig, options?: {
    manual?: boolean;
    targetSheetKeys?: string[];
}): TableUpdatePlanGroup[];
/**
 * Strips SQL examples (`SQL示例: ...`, `INSERT INTO ...`, `UPDATE ...`, `DELETE FROM ...`)
 * from community shujuku 2.x sheet notes/nodes so native JSON/DSL mode never confuses the model.
 */
export declare function stripSqlExamplesForNativeMode(text: string | undefined): string;
export declare function formatSheetForPrompt(sheet: TableSheet, tableIndex: number, lockedRowIds: ReadonlySet<string>): string;
export declare function formatStoryFloorRangeText(params: {
    openingGreeting: string;
    turns: ReadonlyArray<StoryTurn>;
    startOrdinal: number;
    endOrdinal: number;
    charName: string;
    userName: string;
}): string;
export interface TableUpdatePromptBundle {
    systemPrompt: string;
    userPrompt: string;
    targetSheetKeys: string[];
    floorsLabel: string;
}
export declare function buildTableUpdatePrompt(params: {
    state: StoryTableDatabaseState;
    group: TableUpdatePlanGroup;
    openingGreeting: string;
    turns: ReadonlyArray<StoryTurn>;
    charName: string;
    userName: string;
    cardSummary?: string;
}): TableUpdatePromptBundle;
export type TableEditCommand = {
    op: 'insertRow';
    tableIdx: number;
    values: Record<string, string>;
} | {
    op: 'updateRow';
    tableIdx: number;
    rowIdx: number;
    values: Record<string, string>;
} | {
    op: 'deleteRow';
    tableIdx: number;
    rowIdx: number;
};
export declare function stripThinkingBlocks(raw: string): string;
export declare function sanitizeJsonStringEscapes(jsonText: string): string;
/**
 * Scans balanced `insertRow(...)`, `updateRow(...)`, `deleteRow(...)` calls
 * safely across multi-line JSON arguments and truncated tails.
 */
export declare function parseTableEditResponse(rawText: string): {
    foundBlock: boolean;
    salvaged: boolean;
    commands: TableEditCommand[];
    warnings: string[];
};
export interface ApplyTableEditsResult {
    appliedCount: number;
    blockedByLockCount: number;
    warnings: string[];
}
export declare function applyTableEditCommands(state: StoryTableDatabaseState, targetSheetKeys: ReadonlyArray<string>, commands: ReadonlyArray<TableEditCommand>, options?: {
    specialIndexLockEnabled?: boolean;
}): ApplyTableEditsResult;
export declare function captureTableFloorSnapshot(state: StoryTableDatabaseState, ordinal: number): void;
/**
 * Atomically syncs TableDB state when story turns are rolled back, deleted, or replaced.
 * Restores the latest snapshot `<= maxValidOrdinal`, or cleanly resets all sheets to header-only.
 */
export declare function rollbackTableDatabaseStateToOrdinal(state: StoryTableDatabaseState, maxValidOrdinal: number): {
    restoredOrdinal: number;
    clearedToEmpty: boolean;
};
export declare function appendTableDbLog(state: StoryTableDatabaseState, entry: TableDbRunLogEntry): void;
