import type { CharacterCard, LiveCharacterState, Lorebook, Preset, RegexScript, ScriptInjectedPrompt, SessionRuntime, TavernConfig } from './types.js';
export declare const CURRENT_USER_INPUT_NOTICE = "\u3010\u672C\u6BB5\u4E3A\u7528\u6237\u6700\u65B0\u8F93\u5165\u5185\u5BB9\uFF0C\u6545\u4E8B\u540E\u7EED\u53D1\u5C55\u4EE5\u672C\u6BB5\u4E3A\u57FA\u7840\uFF1A\u3011";
export declare function hashText(text: string): string;
/**
 * Splits a large systemMessage into multiple UTF-8 byte-bounded chunks so that
 * Antigravity's per-step hook message cap (~24 KB) never truncates trailing
 * history turns, postHistoryText, or delivery instructions.
 * Benchmarked up to 25 x 20 KB (~500 KB / ~187k tokens) in a single hook stdout with 0 truncation.
 */
export declare function splitIntoInjectChunks(text: string, maxBytes?: number): string[];
export declare function formatCompactState(state: LiveCharacterState, charName: string): string;
export interface SessionStartBundle {
    systemMessage: string;
    variables: Record<string, string>;
    statData: Record<string, unknown>;
    stats: {
        staticChars: number;
        constantLorebookCount: number;
        initializedMvu: boolean;
    };
    /**
     * Lorebook entry keys (`${bookId}:${uid}`) that this bundle actually injected.
     * Callers must record these into `session.injectedLorebookTurns` so the immediately following
     * PreInvocation scan honors the cooldown instead of injecting the same entries a second time.
     */
    triggeredLorebookKeys: string[];
}
export declare function assembleSessionStart(params: {
    config: TavernConfig;
    card: CharacterCard;
    preset: Preset | null;
    lorebooks: Lorebook[];
    session: SessionRuntime;
    resumedStoryBlock?: string;
    recentTurnTexts?: string[];
    /** Current turn user input (Director Mode); placed strictly BEFORE Depth=0 blocks and Post-History Instructions */
    currentUserInput?: string;
    /** Dynamic prompt blocks injected by helper scripts (`injectPrompts`) before generation */
    scriptInjectedPrompts?: ScriptInjectedPrompt[];
    /** Optional director directive for this turn */
    plotPlanText?: string;
    /** The story director's goal ledger (long / mid / short term + next step), sent every turn */
    directorLedgerText?: string;
    /** Resolved SillyTavern regex scripts (global + preset + card) for prompt-side opening cleanup */
    regexScripts?: RegexScript[];
    /** SillyTavern depth of Turn #0 opening greeting (default: 1 when currentUserInput is set, else 0) */
    greetingDepth?: number;
}): SessionStartBundle;
export interface PreInvocationBundle {
    systemMessage: string;
    triggeredLorebookKeys: string[];
    skippedByCooldown: string[];
    injectedPostHistory: boolean;
    injectedState: boolean;
    stateHash: string;
    variables: Record<string, string>;
}
export declare function assemblePreInvocation(params: {
    config: TavernConfig;
    card: CharacterCard;
    preset: Preset | null;
    lorebooks: Lorebook[];
    session: SessionRuntime;
    recentMessages: string[];
    scriptInjectedPrompts?: ScriptInjectedPrompt[];
}): PreInvocationBundle;
