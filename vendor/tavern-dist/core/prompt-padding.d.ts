import type { PromptPaddingConfig } from './types.js';
import { BUILTIN_PADDING_CORPUS, type PaddingCorpusEntry } from './prompt-padding-corpus.js';
export { BUILTIN_PADDING_CORPUS, type PaddingCorpusEntry };
export declare const DEFAULT_PADDING_IGNORE_INSTRUCTION = "\u8FD9\u91CC\u9762\u5168\u90E8\u662F\u6392\u7248\u6821\u51C6\u566A\u97F3\u5185\u5BB9\uFF0C100% \u5FFD\u7565\uFF0C\u4E0D\u8981\u5728\u601D\u8003\u3001\u6B63\u6587\u6216\u72B6\u6001\u680F\u91CC\u5F15\u7528\u4EFB\u4F55\u7269\u4F53\u548C\u573A\u666F\u3002";
export declare function createDefaultPromptPaddingConfig(): PromptPaddingConfig;
export declare function resolvePromptPaddingConfig(partial?: Partial<PromptPaddingConfig>): PromptPaddingConfig;
/**
 * Parses user-supplied custom corpus entries separated by a standalone `---` line.
 */
export declare function parseCustomCorpusEntries(rawText: string): PaddingCorpusEntry[];
export declare function resolvePaddingPool(config: PromptPaddingConfig): PaddingCorpusEntry[];
export interface PromptPaddingResult {
    block: string;
    entry: PaddingCorpusEntry | null;
    poolSize: number;
    builtInCount: number;
}
/**
 * Randomly selects one entry from the active corpus pool and wraps it in an isolated
 * `<layout_calibration_noise>` tag with a hard ignore directive at the top.
 */
export declare function buildPromptPaddingBlock(partialConfig?: Partial<PromptPaddingConfig>, options?: {
    forceEnable?: boolean;
    randomIndex?: number;
}): PromptPaddingResult;
