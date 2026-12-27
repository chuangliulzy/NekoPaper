import type { CharacterCard, Lorebook, Preset } from './types.js';
export interface EjsTemplateContext {
    statData: Record<string, unknown>;
    vars: Record<string, string>;
    /** Structured non-string scoped variables (chat/character/preset/global) for getvar(..., { scope }) */
    scopedVariables?: {
        chat?: Record<string, unknown>;
        character?: Record<string, unknown>;
        preset?: Record<string, unknown>;
        global?: Record<string, unknown>;
    };
    card?: CharacterCard | null;
    lorebooks?: Lorebook[];
    userName?: string;
}
export declare function hasEjsTemplate(text?: string | null): boolean;
export declare function hasEjsInAssets(card?: CharacterCard | null, preset?: Preset | null, lorebooks?: Lorebook[]): boolean;
export declare function isEjsSandboxReady(): boolean;
export declare function disposeEjsSandbox(interrupted?: boolean): void;
/**
 * Asynchronously initializes the QuickJS WASM sandbox for EJS rendering.
 * Idempotent and concurrency-safe. Call before synchronous `renderEjsTemplate()`
 * whenever a card/preset/lorebook may contain `<%` templates.
 */
export declare function initEjsSandbox(): Promise<void>;
/**
 * Generic ST-Prompt-Template (EJS) renderer executed inside an isolated QuickJS WASM sandbox.
 * Supports `<% ... %>`, `<%- ... %>`, `<%_ ... _%>`, `print(...)`, `@@preprocessing`,
 * `getvar(key, { defaults })`, `setvar(key, val)`, `getwi(title)`, `getchar()`, and `_` (lodash).
 *
 * Security invariants:
 * - Zero host function bridges or host object references exposed to templates.
 * - Strict 200ms execution deadline, 16MB memory limit, and 128KB stack limit.
 * - Never falls back to host `ejs.render` / `new Function` if uninitialized.
 */
export declare function renderEjsTemplate(template: string, ctx: EjsTemplateContext): string;
