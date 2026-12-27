import type { CharacterCard, Lorebook, TavernHelperScript } from './types.js';
export declare function extractOriginsFromText(text: string, out: Set<string>): void;
export declare function addCardMediaOrigins(lorebook: Lorebook | undefined, extensions: Record<string, unknown> | undefined, origins: Set<string>): void;
export declare function extractTavernHelperScripts(rawHelper: unknown, origins?: Set<string>): TavernHelperScript[];
export declare function mergeTavernHelperScripts(...groups: Array<TavernHelperScript[] | undefined>): TavernHelperScript[];
export declare function extractTavernHelperVariables(rawHelper: unknown): Record<string, unknown> | undefined;
export declare function extractExtensionTavernHelperScripts(ext: Record<string, unknown> | undefined, origins?: Set<string>): TavernHelperScript[];
/**
 * Extracts SillyTavern Chara Card V2 (`chara`) or V3 (`ccv3`) metadata from PNG tEXt chunks.
 */
export declare function parseCharacterCardPng(buffer: Buffer, fallbackName?: string): CharacterCard;
export declare function parseCharacterCardJson(raw: unknown, opts?: {
    avatarDataUrl?: string;
    fallbackName?: string;
    id?: string;
}): CharacterCard;
