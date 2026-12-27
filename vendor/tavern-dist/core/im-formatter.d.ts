import { type ImOutputFormatConfig, type StoryTurn } from './types.js';
export interface FormatImTurnInput {
    turn: Pick<StoryTurn, 'index' | 'userMessage' | 'narrative' | 'displayNarrative' | 'thought' | 'memorySummary' | 'statsSnapshot' | 'statData' | 'options'>;
    charName?: string;
    userName?: string;
    format?: Partial<ImOutputFormatConfig>;
}
export interface FormattedImTurnOutput {
    text: string;
    chunks: string[];
    thinkingExtracted: string[];
}
export interface ExtractedTurnOption {
    label: string;
    category: string;
    text: string;
}
export declare function extractTurnOptions(turn: Pick<StoryTurn, 'options' | 'narrative' | 'displayNarrative'>): ExtractedTurnOption[];
export declare function extractThinkingBlocks(rawText: string): {
    thinking: string[];
    stripped: string;
};
export declare function stripHtmlWidgetsFromText(rawText: string): string;
export declare function stripCustomXmlTags(rawText: string): string;
export declare function splitImMessageChunks(text: string, maxChunkChars?: number, maxUtf8Bytes?: number): string[];
export declare function formatImTurnOutput(input: FormatImTurnInput): FormattedImTurnOutput;
