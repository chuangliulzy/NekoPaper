import type { PlotPlannerConfig } from './table-db-types.js';
import type { CharacterCard, LiveCharacterState, Lorebook, StoryDirectorState, StoryTurn } from './types.js';
import type { DirectorStallInfo } from './story-director.js';
/** One world-book entry whose full text is shown to the planner this turn. */
export interface PlannerMatchedLoreEntry {
    /** World-book index id shown to the planner (`L001` …). */
    id: string;
    /** Rendered block (`### L001 标题\n正文`). */
    text: string;
    /** `${bookId}:${uid}#${content digest}` — identifies the entry text for cross-turn dedupe. */
    token: string;
}
/** What a reused planner already holds from its previous task prompt. */
export interface PlannerIncrementalState {
    /** Section digests the planner has already received (e.g. `index`). */
    digests: Record<string, string>;
    /** Entry / row tokens the planner has already read. */
    seenEntries: ReadonlyArray<string>;
    /** Last story turn index the planner has already seen. */
    lastTurnIndex: number;
}
/** State after this prompt was delivered; stored on the planner lease when the plan is committed. */
export interface PlannerPromptState {
    digests: Record<string, string>;
    seenEntries: string[];
    lastTurnIndex: number;
}
export interface PlotPlannerPromptBundle {
    systemPrompt: string;
    userPrompt: string;
    /** Cross-turn bookkeeping for a reused planner's incremental tasks. */
    state: PlannerPromptState;
}
export interface ParsedPlotPlanOutput {
    planText: string;
    recalledCodes: string[];
    /** World-book index ids the planner asked to hand to the writer (`<lore>L001, L003</lore>`) */
    promotedLoreCodes: string[];
}
/** The planner names at most this many world-book entries per turn. */
export declare const PLANNER_LORE_MAX_PROMOTIONS = 6;
export declare function extractRecalledChronicleCodes(text: string): string[];
/**
 * Ids named inside `<lore>...</lore>` only. Unlike chronicle codes, an id is never taken from the
 * plan prose: the planner has not read those entries, so a stray "L003" in a sentence is not a request.
 */
export declare function extractPromotedLoreCodes(text: string): string[];
export declare function parsePlotPlanOutput(rawText: string, enableChronicleRecall?: boolean): ParsedPlotPlanOutput;
export interface PlannerLoreEntry {
    id: string;
    bookId: string;
    uid: string;
    comment: string;
}
export interface PlannerLoreIndex {
    /** Title-and-keyword lines only; empty when there is no enabled entry. */
    indexText: string;
    entries: Map<string, PlannerLoreEntry>;
    total: number;
    listed: number;
}
/**
 * Lists every enabled world-book entry as `id | 常驻/触发 | title | keywords`, without any body text.
 * Ids are assigned in book order and are only stable for as long as the books are unchanged;
 * they are resolved back to `bookId + uid` at commit time, so an unknown id is simply dropped.
 */
export declare function buildPlannerLoreIndex(books: ReadonlyArray<Lorebook | null | undefined>): PlannerLoreIndex;
/**
 * Structured full-text blocks for the entries the same keyword scan the writer uses would activate
 * for these messages (constants plus matches), capped per entry and in total.
 */
export declare function buildPlannerMatchedLoreEntries(books: ReadonlyArray<Lorebook | null | undefined>, scanMessages: ReadonlyArray<string>, index: PlannerLoreIndex): {
    entries: PlannerMatchedLoreEntry[];
    skipped: number;
};
/** Joins matched-lore blocks into the text a full (fresh planner) task prompt shows. */
export declare function formatPlannerMatchedLoreBlocks(entries: ReadonlyArray<PlannerMatchedLoreEntry>, skipped?: number): string;
/**
 * Full text of the entries the same keyword scan the writer uses would activate for these messages
 * (constants plus matches), capped per entry and in total. Everything else stays index-only.
 */
export declare function buildPlannerMatchedLoreText(books: ReadonlyArray<Lorebook | null | undefined>, scanMessages: ReadonlyArray<string>, index: PlannerLoreIndex): string;
/** Maps ids the planner named back to entries; unknown ids and duplicates are dropped. */
export declare function resolvePromotedLoreFromEntries(codes: ReadonlyArray<string>, entries: Iterable<PlannerLoreEntry>, max?: number): Array<{
    bookId: string;
    uid: string;
    comment: string;
}>;
/** Director (阶段目标生成器) context fed into the task prompt. */
export interface DirectorPromptContext {
    /** Committed floors (story turns) at the moment this run is dispatched. */
    floors: number;
    state?: StoryDirectorState;
    interval: number;
    adaptive: boolean;
    maxInterval: number;
    /** Minimum floors between two director runs (0 = no limit, RUBY's minSpacing). */
    minSpacing?: number;
    /** Stall threshold in floors (0 = off). */
    stallFloors?: number;
    /** Pre-computed stall view of the ledger for this run (see computeDirectorStall). */
    stall?: DirectorStallInfo;
}
export declare function buildPlotPlannerPrompt(params: {
    config: PlotPlannerConfig;
    userInput: string;
    card: CharacterCard | null;
    userName: string;
    turns: ReadonlyArray<StoryTurn>;
    liveState?: LiveCharacterState;
    tableDbOverview?: string;
    hasChronicleCodes?: boolean;
    rubyArchiveLorebook?: Lorebook | null;
    /** Title-and-keyword lines for every enabled world-book entry (see `buildPlannerLoreIndex`) */
    loreIndexText?: string;
    /** Full text of the entries this turn's keyword scan already activates */
    loreMatchedText?: string;
    /** Structured matched-lore blocks (enables cross-turn dedupe for a reused planner) */
    matchedLoreEntries?: PlannerMatchedLoreEntry[];
    /** TableDB overview split into its 【…】 sections (enables row-level dedupe) */
    tableDbSections?: string[];
    /** Set for a reused planner: render only what changed since its previous task */
    incremental?: PlannerIncrementalState;
    /** Story director goal ledger + schedule context. */
    director?: DirectorPromptContext;
}): PlotPlannerPromptBundle;
