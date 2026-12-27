import type { CompanionTunnelState } from '../core/types.js';
export interface TunnelSnapshot {
    state: CompanionTunnelState;
    url: string | null;
    binaryReady: boolean;
    error?: string;
}
interface DownloadAssetSpec {
    url: string;
    isTarGz: boolean;
    binaryName: string;
}
export declare function resolveCloudflaredDownloadSpec(platform?: NodeJS.Platform, arch?: string): DownloadAssetSpec | null;
export declare function extractTryCloudflareUrl(text: string): string | null;
export declare function findCloudflaredBinary(dataDir: string): string | null;
export declare function ensureCloudflaredBinary(dataDir: string): Promise<string>;
export declare class CloudflareQuickTunnelManager {
    private readonly dataDir;
    private readonly onChange?;
    private child;
    private activePort;
    private state;
    private tunnelUrl;
    private lastError;
    private startSeq;
    private cachedBinaryPath;
    constructor(dataDir: string, onChange?: () => void);
    getSnapshot(checkBinary?: boolean): TunnelSnapshot;
    start(localPort: number, waitQuickMs?: number): Promise<TunnelSnapshot>;
    private killChild;
    stop(): Promise<void>;
}
export {};
