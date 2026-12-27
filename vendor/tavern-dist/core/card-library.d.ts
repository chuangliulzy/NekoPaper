export declare const CARD_LIBRARY_PAGE_SIZE = 20;
export declare const CARD_AVATAR_RESPONSE_BUDGET = 1200000;
export declare function parseCardLibraryPageInput(raw: string, pageCount: number): number | null;
export interface CardLibraryEntry {
    id: string;
    name: string;
    tags?: string[];
    importedAt?: string;
}
export interface ReplaceableCharacterCard {
    id: string;
    importedAt: string;
    avatar?: string;
    avatarDataUrl?: string;
}
/**
 * In-place character card replacement (aligned with SillyTavern's `preserved_name` import flow):
 * keeps the original card `id` and `importedAt` so all chats, multi-slot saves, MVU history,
 * favorites, and dynamic archives remain intact, while preserving the old portrait when updating
 * from an imageless JSON card.
 */
export declare function mergeReplacedCharacterCard<T extends ReplaceableCharacterCard>(existing: T, incoming: T): T;
export declare function indexCardLibrary<T extends CardLibraryEntry>(cards: readonly T[], activeId?: string | null): {
    card: T;
    searchText: string;
}[];
export declare function getCardLibraryPage<T extends CardLibraryEntry>(index: ReadonlyArray<{
    card: T;
    searchText: string;
}>, query: string, requestedPage: number, favoriteIds?: ReadonlySet<string>): {
    cards: T[];
    count: number;
    firstId: string;
    page: number;
    pageCount: number;
};
export declare function batchCardAvatars(entries: ReadonlyArray<{
    id: string;
    size: number;
}>): string[][];
export declare class CardAvatarCache {
    private readonly entries;
    private chars;
    get(id: string, size: number): string | undefined;
    set(id: string, value: string): void;
    retain(ids: ReadonlySet<string>): void;
    clear(): void;
    private delete;
}
