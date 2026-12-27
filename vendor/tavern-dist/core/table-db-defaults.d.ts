import type { TableSheet, TableTemplateDocument } from './table-db-types.js';
/**
 * Clean-room default 8-sheet structured memory template compatible with
 * community shujuku 1.3.x / 2.x conventions (`sheet_*`, `row_id` col 0,
 * `sourceData`, `updateConfig`, `exportConfig`).
 */
export declare function buildDefaultTableSheets(): TableSheet[];
export declare function buildDefaultTableTemplate(): TableTemplateDocument;
