import type { Preset } from './types.js';
import { type MacroContext } from './macro-engine.js';
export declare function parsePresetJson(raw: unknown, opts?: {
    name?: string;
    id?: string;
}): Preset;
export interface PresetSlots {
    worldInfoBefore?: string;
    personaDescription?: string;
    charDescription?: string;
    charPersonality?: string;
    scenario?: string;
    worldInfoAfter?: string;
    dialogueExamples?: string;
}
export interface CompilePresetOptions {
    /** Optional EJS template renderer executed before macro evaluation on every prompt block */
    ejsRender?: (raw: string) => string;
}
export interface PositionedPromptBlock {
    text: string;
    depth: number;
    role: 'system' | 'user' | 'assistant';
    order: number;
    seq: number;
}
/**
 * SillyTavern official in-chat depth sorting rule:
 * 1. `depth` descending (deeper blocks first; depth 1 before user input, depth 0 after user input)
 * 2. Hard role grouping at the same depth: `user` -> `assistant` -> `system`
 * 3. `order` (`injection_order`) ascending within the same role
 * 4. Original insertion sequence ascending for stability
 */
export declare function compareInChatDepthBlocks(a: PositionedPromptBlock, b: PositionedPromptBlock): number;
export interface CompiledPreset {
    staticText: string;
    postHistoryText: string;
    /** Structured In-Chat (`injection_position === 1`) blocks sorted by official ST depth/role/order rules */
    depthBlocks: PositionedPromptBlock[];
    /** Relative (`injection_position === 0`) blocks positioned after `chatHistory` (PHI / JB / Prefill) */
    trailingPostBlocks: string[];
    variables: Record<string, string>;
    stats: {
        enabledCount: number;
        staticBlockCount: number;
        postHistoryBlockCount: number;
        prefillCount: number;
        staticChars: number;
        postHistoryChars: number;
    };
}
/**
 * Evaluates a parsed Preset in strict prompt_order sequence:
 * - Items before `chatHistory` (and injectionPosition === 0) compile into `staticText` (L1 SessionStart)
 * - Items with `injectionPosition === 1` compile into `depthBlocks`, ordered by `depth` desc,
 *   role (`user` -> `assistant` -> `system`), and `injectionOrder` asc.
 * - Relative items after `chatHistory` compile into `trailingPostBlocks` (placed AFTER depth 0 blocks).
 * - Enabled `role: "assistant"` items after `chatHistory` are bridged as structured continuation anchors.
 * - `setvar` / `getvar` state and optional EJS rendering flow seamlessly from top to bottom.
 */
export declare function compilePreset(preset: Preset, ctx: MacroContext, slots?: PresetSlots, options?: CompilePresetOptions): CompiledPreset;
