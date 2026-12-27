import { type ExtractedTurnOption } from './im-formatter.js';
import { type MvuStatusSection } from './mvu-status-formatter.js';
import { type ImDiscordConfig, type ImDiscordDisplayStyle, type ImOutputFormatConfig, type LiveCharacterState, type StoryTurn } from './types.js';
export interface DiscordEmbedField {
    name: string;
    value: string;
    inline?: boolean;
}
export interface DiscordEmbed {
    title?: string;
    description?: string;
    color?: number;
    fields?: DiscordEmbedField[];
    thumbnail?: {
        url: string;
    };
    footer?: {
        text: string;
    };
    timestamp?: string;
}
export interface DiscordButtonComponent {
    type: 2;
    style: 1 | 2 | 3 | 4;
    label: string;
    custom_id: string;
}
export interface DiscordActionRow {
    type: 1;
    components: DiscordButtonComponent[];
}
export interface DiscordAttachment {
    filename: string;
    bytes: Buffer;
    mimeType: string;
}
export interface DiscordOutboundPayload {
    content?: string;
    embeds?: DiscordEmbed[];
    components?: DiscordActionRow[];
    attachment?: DiscordAttachment;
}
export interface BuildDiscordTurnInput {
    turn: Pick<StoryTurn, 'turnId' | 'index' | 'userMessage' | 'narrative' | 'displayNarrative' | 'thought' | 'memorySummary' | 'statsSnapshot' | 'statData' | 'options' | 'createdAt'>;
    charName?: string;
    userName?: string;
    avatarDataUrl?: string;
    format?: Partial<ImOutputFormatConfig>;
    discord?: Partial<ImDiscordConfig>;
}
export declare function decodeAvatarDataUrl(dataUrl?: string): DiscordAttachment | undefined;
/**
 * Formats story prose for Discord Markdown while strictly preserving fenced code blocks.
 * When `quoteDialogue` is enabled, standalone dialogue paragraphs (「...」/『...』/“...”)
 * are prefixed with `> ` for clear novel-style visual hierarchy.
 */
export declare function formatProseForDiscord(text: string, opts?: {
    quoteDialogue?: boolean;
}): string;
export declare function formatThinkingAsDiscordSpoiler(thinkingBlocks: string[], maxChars?: number): string;
export declare function buildDiscordStatsFields(turn: BuildDiscordTurnInput['turn']): DiscordEmbedField[];
export declare function buildDiscordTurnComponents(params: {
    turn: BuildDiscordTurnInput['turn'];
    options?: ExtractedTurnOption[];
    includeOptions: boolean;
    hasThinking: boolean;
}): DiscordActionRow[];
export declare function resolveDiscordDisplayStyle(discord?: Partial<ImDiscordConfig>): ImDiscordDisplayStyle;
export declare function extractAllThinkingFromTurn(turn: BuildDiscordTurnInput['turn']): string[];
export declare function buildDiscordTurnPayloads(input: BuildDiscordTurnInput): DiscordOutboundPayload[];
export declare function buildDiscordMvuFields(sections: MvuStatusSection[]): DiscordEmbedField[];
export declare function formatMvuAsBulletList(data: Record<string, unknown>, depth?: number, maxDepth?: number): string[];
export declare function buildDiscordMvuEmbed(params: {
    charName?: string;
    userName?: string;
    turnIndex?: number;
    sessionState: LiveCharacterState;
    statData: Record<string, unknown>;
    embedColor?: number;
}): DiscordEmbed;
export declare function buildDiscordThinkingEmbed(params: {
    charName?: string;
    turnIndex: number;
    thinkingBlocks: string[];
    embedColor?: number;
}): DiscordEmbed;
