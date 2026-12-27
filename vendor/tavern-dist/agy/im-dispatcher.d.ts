import type { TavernStorage } from '../core/storage.js';
import { type ImBridgeConfig, type ImBridgeRuntimeState, type ImBridgeSecrets, type ImQueuedInboundMessage, type ImTargetRef, type StoryTurn } from '../core/types.js';
import { type ImSendResult } from './im-channels.js';
import { type ImProcessBackgroundCounts } from './im-progress.js';
export declare function hasImProviderCredentials(config: ImBridgeConfig, secrets: ImBridgeSecrets): boolean;
export declare function resolveDefaultImTarget(config: ImBridgeConfig): ImTargetRef | null;
export declare const SIDECAR_HEARTBEAT_TTL_MS = 18000;
export declare const RELAY_HEARTBEAT_TTL_MS = 20000;
export declare const DIRECTOR_DISPATCH_STALE_MS = 300000;
export declare function isSidecarAlive(runtime: ImBridgeRuntimeState, now?: number): boolean;
export declare function isRelayAlive(runtime: ImBridgeRuntimeState, now?: number): boolean;
export declare function isDirectorBusy(storage: TavernStorage, now?: number): boolean;
export declare function enqueueInboundImMessage(storage: TavernStorage, msg: ImQueuedInboundMessage): {
    accepted: boolean;
    reason?: string;
};
export declare function popNextReadyInboundMessage(storage: TavernStorage, now?: number): ImQueuedInboundMessage | null;
export declare function stageImInboundTurn(storage: TavernStorage, msg: ImQueuedInboundMessage, nextFloorNumber: number): string;
export declare function buildSanitizedImBridgeStatus(storage: TavernStorage): {
    hasTelegramToken: boolean;
    hasFeishuSecret: boolean;
    hasDiscordToken: boolean;
    hasMatrixToken: boolean;
    activeRpConversationId: string | null;
    sidecarOnline: boolean;
    relayOnline: boolean;
    effectiveOwner: "none" | "sidecar" | "relay";
    pendingQueueLength: number;
    connectionState: "idle" | "connecting" | "connected" | "error";
    connectionError: string | undefined;
    lastInboundAt: number | undefined;
    lastInboundPreview: string | undefined;
    lastOutboundAt: number | undefined;
    lastOutboundStatus: "error" | "ok" | "skipped" | undefined;
    lastOutboundDetail: string | undefined;
    lastOutboundTurnId: string | undefined;
    lastOutboundChunks: number | undefined;
};
export declare function dispatchImTurnOutput(storage: TavernStorage, params: {
    turn: Pick<StoryTurn, 'turnId' | 'index' | 'userMessage' | 'narrative' | 'displayNarrative' | 'thought' | 'memorySummary' | 'statsSnapshot' | 'statData' | 'options' | 'createdAt'>;
    charName?: string;
    userName?: string;
    avatarDataUrl?: string;
    turnSource?: 'im' | 'ui' | 'chat';
    turnImTarget?: ImTargetRef;
    forceSend?: boolean;
    /** Post-commit background work queued for this turn → keeps the progress line alive until it drains. */
    backgroundPending?: ImProcessBackgroundCounts;
}, fetchImpl?: typeof fetch): Promise<ImSendResult & {
    skipped?: boolean;
}>;
export declare function sendImTestMessage(storage: TavernStorage, fetchImpl?: typeof fetch): Promise<ImSendResult>;
/**
 * Manages the in-process IM inbound listener inside mcp-server.ts as the Sidebar Relay fallback.
 * Automatically yields to the external Sidecar whenever a fresh sidecar heartbeat is detected in `auto` mode.
 */
export declare class ImRelayManager {
    private readonly storage;
    private readonly listener;
    private syncTimer;
    constructor(storage: TavernStorage);
    startWatchLoop(): void;
    stop(): void;
    syncNow(): void;
}
