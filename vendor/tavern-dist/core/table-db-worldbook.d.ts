import type { StoryTableDatabaseState, TableDatabaseConfig } from './table-db-types.js';
import type { Lorebook } from './types.js';
export declare const SHUJUKU_MAX_SUMMARY_CHARS = 60000;
/**
 * Projects a StoryTableDatabaseState into a shujuku-compatible virtual Lorebook
 * using exact `TavernDB-ACU-*` comment naming so both:
 * 1) `story-writer` receives blue-light core tables, blue-light extra indexes,
 *    recent chronicle blue-light rows, QRF-recalled blue-light rows, and green-light split rows;
 * 2) RUBY `summaryProvider = 'shujuku'` reads the exact same canonical entries.
 */
export declare function buildTableDatabaseLorebook(state: StoryTableDatabaseState, cfg: TableDatabaseConfig, options?: {
    recalledCodes?: ReadonlyArray<string>;
}): Lorebook | null;
export interface ShujukuSummaryPayload {
    boundaryOrdinal: number;
    text: string;
    label: string;
}
/**
 * Extracts a RUBY-compatible condensed summary from any list of Lorebooks containing
 * `TavernDB-ACU-*` / `总结条目N` / `重要人物条目N` entries, matching RUBY `reader.js`
 * (including 60,000-char oldest-row pruning from the largest row pool).
 */
export declare function buildShujukuSummaryFromLorebooks(books: ReadonlyArray<Lorebook | null | undefined>, boundaryOrdinal: number): ShujukuSummaryPayload | null;
export declare function buildShujukuSummaryFromDbState(state: StoryTableDatabaseState | null | undefined, cfg: TableDatabaseConfig): ShujukuSummaryPayload | null;
/**
 * Builds a concise context digest (current state tables + chronicle index) for QRF Plot Planner.
 */
export declare function buildTableDbOverviewForPlanner(state: StoryTableDatabaseState | null | undefined): {
    overviewText: string;
    hasChronicleCodes: boolean;
    sections: string[];
};
