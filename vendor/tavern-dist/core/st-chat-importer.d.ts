import type { StoryTurn } from './types.js';
export interface StChatImportOptions {
    /** Opening greetings of the target card (`[firstMessage, ...alternateGreetings]`) for #0 deduplication */
    greetings?: string[];
    /** Name to use only when neither a message nor the file header specifies one. */
    fallbackUserName?: string;
    /** Hard UTF-8 byte cap for raw JSONL input (default: 20 MiB) */
    maxBytes?: number;
}
export interface ImportedStChatResult {
    turns: StoryTurn[];
    greetingIndex?: number;
    skippedSystemCount: number;
    skippedInvalidLines: number;
    statDataTurnCount: number;
    characterName?: string;
    userName?: string;
    /** Optional chat-level variables recovered from the SillyTavern chat_metadata header */
    chatVariables?: Record<string, unknown>;
}
/**
 * Parses a SillyTavern `.jsonl` chat export into TavernInAGY `StoryTurn[]`,
 * deduplicating the opening greeting (#0) when it matches the active card's greetings
 * and preserving per-floor MVU `stat_data` snapshots and native reasoning blocks.
 */
export declare function parseSillyTavernChatJsonl(rawText: string, options?: StChatImportOptions): ImportedStChatResult;
