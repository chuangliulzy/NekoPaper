/**
 * Clean-room post-filter & fallback writing-constraint reference for periodic character analysis.
 * Applied strictly to analyzer outputs (never story prose), ensuring idempotent cleanup of
 * overused AI cliché phrasing while keeping YAML structure and indentation intact.
 */
export interface SanitizeHit {
    category: string;
    count: number;
}
export interface SanitizeResult {
    text: string;
    removed: SanitizeHit[];
}
export declare function sanitizeAnalyzerOutput(text: string): SanitizeResult;
export declare function formatSanitizeSummary(removed: SanitizeHit[]): string;
/**
 * Clean-room fallback writing-constraint guide used only when a task references
 * `constraintLibrary` and the active character/chat lorebook does not define its own `约束库` entry.
 */
export declare const FALLBACK_CONSTRAINT_GUIDELINE: string;
