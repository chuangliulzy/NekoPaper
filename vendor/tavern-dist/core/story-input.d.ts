import type { CharacterCard, StoryTurn, TavernConfig } from './types.js';
export declare function cleanAssistantHistory(text: string): string;
export declare function choiceNumber(input: string): number | undefined;
/** Resolve against the immediately preceding assistant only, never a stale session.latestOptions. */
export declare function withSelectedAction(input: string, previous?: StoryTurn, opening?: string): string;
export declare function recentStoryMessages(turns: readonly StoryTurn[], limit?: number): string[];
export declare function buildStoryInput(turns: StoryTurn[], input: string, config: TavernConfig, card: CharacterCard | null, storyKey: string): {
    userInput: string;
    history: StoryTurn[];
    scanMessages: string[];
};
