import type { RegexScript } from './types.js';
export declare function isRegexImportJson(raw: unknown): boolean;
export declare function isRegexSection(script: Pick<RegexScript, 'findRegex'>): boolean;
export declare function parseRegexImportJson(raw: unknown): RegexScript[];
