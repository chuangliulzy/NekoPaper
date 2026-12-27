import type { SensitiveWordFilterConfig } from './types.js';
/**
 * Compact built-in lexicon focused on explicit NSFW terms:
 * - High-signal single characters
 * - Minimal two-character terms not covered by single characters
 * Users can toggle this list on/off, add custom rules (`word` or `word=bopomofo`),
 * import `.txt` wordlists, or exempt specific words via `excludeWordsText`.
 */
export declare const BUILTIN_SENSITIVE_WORDS: readonly string[];
/**
 * Converts a single Hanyu Pinyin syllable with numeric tone (e.g. `ce4`, `lv4`, `zhuan1`, `de0`)
 * into standard Taiwan Mandarin Bopomofo (國語注音符號第一式).
 *
 * Tone conventions (ROC Ministry of Education standard):
 * - Tone 1 (陰平): unmarked
 * - Tone 2 (陽平): `ˊ` (U+02CA) appended
 * - Tone 3 (上聲): `ˇ` (U+02C7) appended
 * - Tone 4 (去聲): `ˋ` (U+02CB) appended
 * - Tone 5 / 0 (輕聲): `˙` (U+02D9) prepended
 */
export declare function pinyinSyllableToBopomofo(rawSyllable: string): string;
/**
 * Converts a Chinese word or phrase to standard Taiwan Bopomofo using `pinyin-pro`
 * for context-aware polyphone (多音字) disambiguation.
 * Multi-character words separate syllables with a single space (`ㄘㄜˋ ㄕˋ`) to avoid
 * any ambiguity between adjacent syllables (e.g. `西安` `ㄒㄧ ㄢ` vs `先` `ㄒㄧㄢ`).
 * Non-Chinese tokens inside mixed words (e.g. `ai高潮`) stay intact instead of being
 * mis-converted as toneless pinyin.
 */
export declare function chineseWordToBopomofo(word: string): string;
export declare function createDefaultSensitiveWordFilterConfig(): SensitiveWordFilterConfig;
export declare function resolveSensitiveWordFilterConfig(partial?: Partial<SensitiveWordFilterConfig>): SensitiveWordFilterConfig;
interface CompiledFilter {
    cacheKey: string;
    regex: RegExp | null;
    replacements: Map<string, string>;
    wordCount: number;
}
export declare function compileSensitiveWordFilter(config: SensitiveWordFilterConfig): CompiledFilter;
export interface SensitiveFilterResult {
    text: string;
    hitCount: number;
    matchedWords: string[];
    activeWordCount: number;
}
/**
 * Replaces all configured sensitive words in `text` with Taiwan Bopomofo symbols,
 * while preserving MVU `<update>` blocks, `<style>`/`<script>` blocks, and HTML/XML tags.
 */
export declare function filterSensitiveWordsToBopomofo(text: string, partialConfig?: Partial<SensitiveWordFilterConfig>, options?: {
    forceEnable?: boolean;
}): SensitiveFilterResult;
/**
 * Brief system hint appended only when sensitive-word filtering is enabled and actually replaced terms,
 * helping the model seamlessly read Bopomofo tokens as their intended Chinese words in context.
 */
export declare function buildBopomofoFilterHint(partialConfig?: Partial<SensitiveWordFilterConfig>): string;
export {};
