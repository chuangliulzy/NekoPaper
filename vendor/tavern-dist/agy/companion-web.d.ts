import type { TavernStorage } from '../core/storage.js';
import { type CompanionWebConfig, type CompanionWebStatusSummary } from '../core/types.js';
export declare const COMPANION_RELAY_HEARTBEAT_TTL_MS = 20000;
export declare const COMPANION_SEND_MIN_INTERVAL_MS = 2500;
/** Actions blocked on the remote companion RPC endpoint to prevent remote config/secret/filesystem tampering. */
export declare const BLOCKED_COMPANION_ACTIONS: Set<string>;
export interface CompanionQueuedInput {
    id: string;
    text: string;
    createdAt: number;
}
export interface CompanionActionResult {
    content: Array<{
        type: string;
        text: string;
    }>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
}
export interface CompanionWebManagerOptions {
    storage: TavernStorage;
    getRuntimeVersion: () => string;
    loadAppHtml: () => string;
    loadIconSvg: () => string;
    dispatchAppAction: (action: string, params: Record<string, unknown>, signal: AbortSignal) => Promise<CompanionActionResult>;
    getStoryRevision: () => string;
}
export declare function discoverLanIpv4Addresses(): string[];
export declare function injectCompanionBootIntoHtml(html: string, bootstrapJson: string): string;
export declare function sanitizeBootstrapForCompanion(structuredContent: Record<string, unknown> | undefined): Record<string, unknown> | undefined;
export declare class CompanionWebManager {
    private readonly opts;
    private server;
    private runningConfig;
    private actualPort;
    private lastError;
    private desktopRelayHeartbeatAt;
    private pendingInput;
    private lastSendAcceptedAt;
    private readonly sseClients;
    private readonly challenges;
    private readonly authFailuresByIp;
    private authFailuresGlobal;
    private readonly tunnel;
    private watchTimer;
    private pingTimer;
    private lastBroadcastRevision;
    private lastBroadcastRelayOnline;
    private cachedQrKey;
    private cachedQrSvg;
    private cachedKeysCode;
    private cachedEncKey;
    private cachedHtmlKey;
    private cachedHtmlPlain;
    private cachedHtmlGzip;
    constructor(opts: CompanionWebManagerOptions);
    private secretFilePath;
    private ensureSecrets;
    private writeFreshSecrets;
    private getEncKey;
    rotateSecret(): CompanionWebStatusSummary;
    recordDesktopRelayHeartbeat(now?: number): void;
    isDesktopRelayOnline(now?: number): boolean;
    popNextPendingInput(): CompanionQueuedInput | null;
    reportDesktopSendOutcome(id: string, ok: boolean, error?: string): void;
    notifyStateChanged(): void;
    private safeGetRevision;
    private issueChallenge;
    private consumeChallenge;
    private clientIpKey;
    private checkAuthRateLimit;
    private recordAuthFailure;
    private clearAuthFailures;
    private signSessionCookie;
    private verifySessionCookie;
    private isAuthenticated;
    private broadcastEncryptedEvent;
    private ensureTimers;
    private clearTimers;
    private applySecurityHeaders;
    private sendJson;
    private sendEncryptedJson;
    private getRenderedHtmlBuffers;
    private handleRequest;
    syncFromConfig(overrideConfig?: CompanionWebConfig): Promise<CompanionWebStatusSummary>;
    private start;
    stop(): Promise<void>;
    getStatus(): CompanionWebStatusSummary;
}
