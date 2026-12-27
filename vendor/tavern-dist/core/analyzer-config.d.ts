import type { CharacterCard } from './types.js';
export interface AnalyzerReferenceItem {
    entryKey: string;
    varName: string;
    label: string;
}
export interface AnalyzerTaskConfig {
    id: number;
    enabled: boolean;
    manualOnly: boolean;
    displayName: string;
    cyclePositions: number[];
    promptKey: string;
    outputKey: string;
    extraKeys: string;
    outputVarName: string;
    enableJailbreak: boolean;
    outputConstant: boolean;
    outputDisable: boolean;
    selective: boolean;
    selectiveKeysEnabled: boolean;
    selectiveKeys: string[];
    noRecursion: boolean;
    position: number;
    depth: number;
    order: number;
    useReferences: string[];
    useOutputs: string[];
    keywordScanEnabled: boolean;
    keywordScanKeywords: string[];
    readTagMode: '' | 'include' | 'exclude';
    readTagList: string[];
    readChatVars: boolean;
}
export interface AnalyzerPresetConfig {
    id: string;
    name: string;
    description: string;
    referencePool: AnalyzerReferenceItem[];
    startupTask: AnalyzerTaskConfig;
    tasks: AnalyzerTaskConfig[];
}
export interface AnalyzerFramingItem {
    id: string;
    enabled: boolean;
    position: 'beforeUser' | 'afterUser' | 'tail';
    role: 'system' | 'user' | 'assistant';
    content: string;
}
export interface AnalyzerGenParams {
    enabled?: boolean;
    temperature?: number;
    top_p?: number;
    top_k?: number;
    presence_penalty?: number;
    frequency_penalty?: number;
    max_tokens?: number;
    reasoning_effort?: 'low' | 'medium' | 'high';
}
export interface NormalizedCardAnalyzerConfig {
    charName: string;
    customContentTags: string[];
    summaryProvider: '' | 'littlewhitebox' | 'shujuku' | 'yuzuki' | 'baibaibook';
    unlimitedInputChars: boolean;
    presets: AnalyzerPresetConfig[];
    activePresetId: string;
    framingItems: AnalyzerFramingItem[];
    gen: AnalyzerGenParams;
}
export declare function sanitizeAnalyzerGenParams(raw: unknown): AnalyzerGenParams;
/**
 * Clean-room normalizer supporting v1 (top-level tasks), v2 (triggerFloor presets),
 * and v3 (cyclePositions presets) card-embedded analyzer configurations.
 */
export declare function normalizeAnalyzerConfigData(raw: unknown): NormalizedCardAnalyzerConfig | null;
/**
 * Extracts normalized periodic-analyzer config from a CharacterCard's customExtensions.
 */
export declare function extractCardAnalyzerConfig(card: CharacterCard | null | undefined): NormalizedCardAnalyzerConfig | null;
export declare function resolveActiveAnalyzerPreset(cfg: NormalizedCardAnalyzerConfig, overridePresetId?: string): AnalyzerPresetConfig;
