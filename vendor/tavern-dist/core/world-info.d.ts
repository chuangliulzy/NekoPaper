import type { Lorebook, LorebookEntry } from './types.js';
export type WorldInfoDocument = Record<string, unknown> & {
    entries: Record<string, Record<string, unknown>>;
};
export declare function worldInfoEntryKey(entry: LorebookEntry): string;
export declare function nativeWorldInfo(book: Lorebook): WorldInfoDocument;
export declare function nativeWorldInfoEntry(entry: LorebookEntry): WorldInfoDocument;
export declare function worldInfoRevision(json: string): string;
export declare function applyNativeWorldInfo(book: Lorebook, data: WorldInfoDocument): {
    name: string;
    importedAt: string;
    id: string;
    nativeFields?: Record<string, unknown>;
    description?: string;
    scanDepth: number;
    tokenBudget: number;
    recursiveScanning: boolean;
    maxRecursionSteps: number;
    entries: LorebookEntry[];
};
export declare function applyNativeWorldInfoEntry(book: Lorebook, current: LorebookEntry, data: WorldInfoDocument): LorebookEntry;
