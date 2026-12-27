import type { TavernHelperScriptButton } from './types.js';
export declare function normalizeScriptButtons(value: unknown): TavernHelperScriptButton[];
/** Imported cards, presets and older saved scripts share a single iframe namespace. */
export declare function withHelperScriptIds<T extends {
    id?: string;
}>(scripts: T[]): Array<T & {
    id: string;
}>;
