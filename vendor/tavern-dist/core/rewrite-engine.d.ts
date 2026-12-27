export declare const VERIDIS_REWRITE_COMPAT_VERSION = "3.6.3";
export type RewriteScopeTagMode = 'protect' | 'cleanse-inside';
export interface RewriteScopeTagGroup {
    id: string;
    name?: string;
    enabled?: boolean;
}
export interface RewriteScopeTag {
    id?: string;
    startTag: string;
    endTag?: string;
    label?: string;
    enabled?: boolean;
    groupId?: string;
    builtinKey?: string;
    builtin?: boolean;
}
export interface RewriteSubRule {
    enabled?: boolean;
    mode?: 'text' | 'simple' | 'regex' | string;
    rewriteMode?: 'program' | 'ai' | string;
    remark?: string;
    targets?: string[];
    replacements?: string[];
    aiPromptTemplate?: string;
}
export interface RewriteRuleGroup {
    name: string;
    enabled?: boolean;
    subRules?: RewriteSubRule[];
}
export interface RewritePresetData {
    rules?: RewriteRuleGroup[];
    scopeTagMode?: 'protect' | 'cleanse-inside' | 'only' | string;
    scopeTags?: RewriteScopeTag[];
    scopeTagGroups?: RewriteScopeTagGroup[];
    aiRewrite?: {
        protectXmlComments?: boolean;
        [key: string]: unknown;
    };
    [key: string]: unknown;
}
export interface RewriteDocument {
    activePreset?: string;
    defaultPreset?: string;
    presets?: Record<string, RewritePresetData | RewriteRuleGroup[]>;
    rules?: RewriteRuleGroup[];
    scopeTagMode?: 'protect' | 'cleanse-inside' | 'only' | string;
    scopeTags?: RewriteScopeTag[];
    scopeTagGroups?: RewriteScopeTagGroup[];
    scopeTagBuiltinDismissed?: string[];
    skipUserMessages?: boolean;
    aiRewrite?: {
        protectXmlComments?: boolean;
        [key: string]: unknown;
    };
    [key: string]: unknown;
}
interface TextTargetEntry {
    target: string;
    replacements: string[];
    pattern: string;
}
interface CompiledProcessor {
    kind: 'text' | 'simple' | 'regex';
    regex: RegExp;
    replacements?: string[];
    replacerMap?: Record<string, string[]>;
    targetEntries?: TextTargetEntry[];
}
interface NormalizedScopeTag {
    id: string;
    startTag: string;
    endTag: string;
    label?: string;
    enabled: boolean;
    groupId: string;
    builtinKey?: string;
    builtin?: boolean;
}
export interface CompiledRewritePlan {
    compatVersion: string;
    presetName: string;
    processors: CompiledProcessor[];
    scopeTagMode: RewriteScopeTagMode;
    scopeTags: NormalizedScopeTag[];
    protectXmlComments: boolean;
    ruleGroupCount: number;
    subRuleCount: number;
    textTargetCount: number;
    simpleCount: number;
    regexCount: number;
}
/**
 * Veridis-Rewrite v3.6.3 compatible simple-mode pattern compiler:
 * - `*`: bounded non-punctuation wildcard (`[^,，。.!?！？；;\n]{0,15}?`)
 * - `?`: optional quantifier for preceding atom (literal `\?` when following `*`, `?`, or at start)
 * - `{a,b}` / `{a，b}`: escaped alternation group (metacharacters inside alternatives stay literal)
 * - all other characters are escaped literally.
 */
export declare function buildSimpleTargetPattern(target: string): string;
/**
 * Expands SillyTavern / Veridis-Rewrite v3.6+ `{{random::a::b::c}}` macros
 * independently within a replacement string.
 */
export declare function expandRandomMacros(text: string, rng?: () => number): string;
export declare function normalizeScopeTagMode(raw: unknown): RewriteScopeTagMode;
/**
 * Normalizes either a full Veridis-Rewrite v3.6.3 settings document OR a standalone
 * preset export (`RuleGroup[]`, `{ __content__ }`, `{ content }`, numeric-keyed map)
 * into a canonical `RewriteDocument`.
 */
export declare function normalizeRewriteDocument(raw: unknown, opts?: {
    existing?: RewriteDocument | null;
    presetName?: string;
}): RewriteDocument;
export declare function listRewritePresetNames(doc: RewriteDocument | null | undefined): string[];
export declare function resolveRewriteRulesForPreset(doc: RewriteDocument | null | undefined, presetOverride?: string): {
    presetName: string;
    rules: RewriteRuleGroup[];
    scopeTagMode: RewriteScopeTagMode;
    scopeTags: NormalizedScopeTag[];
    protectXmlComments: boolean;
};
export declare function compileRewritePlan(doc: RewriteDocument | null | undefined, opts?: {
    presetName?: string;
    includeAiFallback?: boolean;
}): CompiledRewritePlan;
/**
 * Deterministic PRNG (Mulberry32) so paired narrative/displayNarrative rewrites
 * on the same floor draw the exact same random replacement sequence.
 */
export declare function createDeterministicRewriteRng(seed: number): () => number;
export declare function applyRewriteText(input: string, plan: CompiledRewritePlan, opts?: {
    rng?: () => number;
}): {
    text: string;
    replacements: number;
};
export declare function summarizeRewriteDocument(doc: RewriteDocument | null | undefined, activePresetOverride?: string): {
    compatVersion: string;
    hasDocument: boolean;
    activePreset: string;
    presets: string[];
    scopeTagMode: RewriteScopeTagMode;
    scopeTagCount: number;
    protectXmlComments: boolean;
    ruleGroupCount: number;
    subRuleCount: number;
    processorCount: number;
    textTargetCount: number;
    simpleCount: number;
    regexCount: number;
};
export {};
