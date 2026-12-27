export interface MacroContext {
    char: string;
    user: string;
    persona?: string;
    scenario?: string;
    vars: Record<string, string>;
    globalVars?: Record<string, string>;
    statData?: Record<string, unknown>;
    lastUserMessage?: string;
    lastCharMessage?: string;
    lastMessage?: string;
    lastMessageId?: number;
    original?: string;
    now?: Date;
    rng?: () => number;
}
/**
 * O(N) stack-based innermost-first SillyTavern macro evaluator.
 * Supports multi-line values, nested macros, local/global vars, inc/dec/add,
 * random/pick/roll, scoped MVU variables, context macros, comments, and standard slots.
 */
export declare function evaluateMacros(input: string, ctx: MacroContext): string;
