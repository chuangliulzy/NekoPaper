import type { AnalyzerPresetConfig, AnalyzerTaskConfig } from './analyzer-config.js';
export interface ScheduledAnalyzerTask {
    taskKey: string;
    config: AnalyzerTaskConfig;
    displayName: string;
    triggeredPosition: number;
    sourceOrdinal: number;
    idempotencyKey: string;
    source: 'auto' | 'manual';
}
export declare function taskPositions(task: AnalyzerTaskConfig | null | undefined): number[];
export declare function startupPositions(startupTask: AnalyzerTaskConfig | null | undefined): number[];
export declare function computeCycleLength(startupTask: AnalyzerTaskConfig | null | undefined, tasks: AnalyzerTaskConfig[]): number;
/**
 * 1-based cyclic position matching SillyTavern RUBY formula:
 * `((aiOrdinal - 1) % cycleLength) + 1`.
 */
export declare function computeCyclePosition(aiOrdinal: number, cycleLen: number): number;
export declare function collectTasksAtPosition(startupTask: AnalyzerTaskConfig | null | undefined, tasks: AnalyzerTaskConfig[], position: number, sourceOrdinal: number, cycleLen: number): ScheduledAnalyzerTask[];
/**
 * Collects all due tasks across missed/new ordinals `(baselineOrdinal + 1 .. currentOrdinal)`
 * while honoring idempotency keys so re-evaluating the same ordinal never double-fires.
 */
export declare function collectDueTasks(params: {
    preset: AnalyzerPresetConfig;
    baselineOrdinal: number;
    currentOrdinal: number;
    triggeredKeys: ReadonlySet<string>;
}): {
    cycleLength: number;
    due: ScheduledAnalyzerTask[];
};
export interface KeywordScanVerdict {
    run: boolean;
    keywords: string[];
    matched: string[];
}
/**
 * Case-insensitive keyword scan executed on raw incremental text
 * before summary replacement, tag filtering, or character truncation.
 */
export declare function checkKeywordScan(task: AnalyzerTaskConfig, rawScanText: string): KeywordScanVerdict;
export declare function resolveTaskBySpec(preset: AnalyzerPresetConfig, spec: string): {
    taskKey: string;
    config: AnalyzerTaskConfig;
} | null;
export declare function listAllEnabledTasks(preset: AnalyzerPresetConfig): Array<{
    taskKey: string;
    config: AnalyzerTaskConfig;
}>;
