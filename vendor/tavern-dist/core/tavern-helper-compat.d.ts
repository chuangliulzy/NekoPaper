import type { Preset, PresetPromptItem, RegexScript, TavernHelperScript } from './types.js';
export declare const SYSTEM_PROMPT_IDS: Set<string>;
export declare const PLACEHOLDER_PROMPT_IDS: Set<string>;
export interface TavernRegex {
    id: string;
    script_name: string;
    enabled: boolean;
    scope?: 'global' | 'character';
    find_regex: string;
    replace_string: string;
    trim_strings: string[];
    source: {
        user_input: boolean;
        ai_output: boolean;
        slash_command: boolean;
        world_info: boolean;
        reasoning: boolean;
    };
    destination: {
        display: boolean;
        prompt: boolean;
    };
    run_on_edit: boolean;
    min_depth: number | null;
    max_depth: number | null;
}
export interface TavernPresetPrompt {
    id: string;
    name: string;
    enabled: boolean;
    position?: {
        type: 'relative';
        depth?: never;
        order?: never;
    } | {
        type: 'in_chat';
        depth: number;
        order: number;
    };
    role: 'system' | 'user' | 'assistant';
    content?: string;
    extra?: Record<string, unknown>;
}
export interface TavernPresetSettings {
    max_context: number;
    max_completion_tokens: number;
    reply_count: number;
    should_stream: boolean;
    temperature: number;
    frequency_penalty: number;
    presence_penalty: number;
    repetition_penalty: number;
    top_p: number;
    min_p: number;
    top_k: number;
    top_a: number;
    seed: number;
    squash_system_messages: boolean;
    reasoning_effort: string;
    request_thoughts: boolean;
    request_images: boolean;
    enable_function_calling: boolean;
    enable_web_search: boolean;
    allow_sending_images: string;
    allow_sending_videos: boolean;
    character_name_prefix: string;
    wrap_user_messages_in_quotes: boolean;
    [extra: string]: unknown;
}
export interface TavernPreset {
    settings: TavernPresetSettings;
    prompts: TavernPresetPrompt[];
    prompts_unused: TavernPresetPrompt[];
    extensions: {
        regex_scripts?: TavernRegex[];
        tavern_helper?: {
            scripts: Record<string, unknown>[];
            variables: Record<string, unknown>;
        };
        [other: string]: unknown;
    };
}
export declare function isPresetSystemPrompt(prompt: {
    id?: string;
}): boolean;
export declare function isPresetPlaceholderPrompt(prompt: {
    id?: string;
}): boolean;
export declare function isPresetNormalPrompt(prompt: {
    id?: string;
}): boolean;
export declare function toTavernRegex(script: RegexScript, index?: number): TavernRegex;
export declare function parseRegexPlacement(raw: unknown): number[];
export declare function fromTavernRegex(raw: Partial<TavernRegex> & Record<string, unknown>, fallback?: RegexScript): RegexScript;
export declare function convertTavernRegexList(rawList: readonly unknown[], existing?: readonly RegexScript[]): RegexScript[];
export declare function defaultTavernPresetSettings(meta?: Record<string, unknown>): TavernPresetSettings;
export declare const DEFAULT_TAVERN_PRESET: TavernPreset;
export declare function toTavernPresetPrompt(item: PresetPromptItem): TavernPresetPrompt;
export declare function fromTavernPresetPrompt(raw: Partial<TavernPresetPrompt> & Record<string, unknown>, fallback?: PresetPromptItem, unused?: boolean): PresetPromptItem;
export declare function toTavernPreset(preset: Preset, opts?: {
    includeHelperScriptContents?: boolean;
}): TavernPreset;
export declare function fromTavernPreset(raw: Partial<TavernPreset> & Record<string, unknown>, base?: Preset, opts?: {
    id?: string;
    name?: string;
    fallbackHelperScripts?: TavernHelperScript[];
}): Preset;
export declare function isHelperScriptImportJson(raw: unknown): boolean;
export declare function parseHelperScriptImportJson(raw: unknown, fallbackName?: string, opts?: {
    allowEmptyContent?: boolean;
    preserveMissingId?: boolean;
}): TavernHelperScript[];
