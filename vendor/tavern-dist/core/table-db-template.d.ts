import type { TableSheet, TableTemplateDocument } from './table-db-types.js';
/**
 * Parses a community shujuku template JSON (plain object, JSON string, or
 * double-encoded JSON string `"{ ... }"` as produced by shujuku).
 */
export declare function parseShujukuTemplateJson(raw: unknown): TableTemplateDocument;
/**
 * Exports a template/sheet set back into standard shujuku-compatible JSON object
 * (`{ sheet_xxx: {...}, mate: {...} }`), optionally clearing data rows to export schema only.
 */
export declare function exportShujukuTemplateObject(sheets: ReadonlyArray<TableSheet>, options?: {
    includeDataRows?: boolean;
    mate?: Record<string, unknown>;
}): Record<string, unknown>;
export declare function resolveEffectiveTableTemplate(customTemplateJson?: string): TableTemplateDocument;
