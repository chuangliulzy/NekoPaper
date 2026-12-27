/**
 * Transparent bidirectional auto-chunking for oversized MCP `story_app_call`
 * requests and responses.
 *
 * Host MCP stdio transports (such as Antigravity's Go language_server) enforce a
 * hard maximum line length on each inbound/outbound newline-delimited JSON-RPC frame.
 * Heavy SillyTavern assets (15+ MB character cards/frontend payloads, 14+ MB chat
 * logs, 6+ MB presets, 2+ MB managed extension bundles) would otherwise exceed the
 * line limit and forcibly close the MCP server connection.
 *
 * When a `story_app_call` payload exceeds `thresholdBytes`, its UTF-8 JSON bytes are
 * split into base64 slices of `chunkRawBytes` (a multiple of 3 so every slice is
 * valid base64 with bounded ASCII length <= 320 KiB, keeping every JSON-RPC frame
 * strictly <= 350 KiB) and exchanged via a tiny envelope.
 */
export declare const MCP_RESPONSE_CHUNK_ACTION = "story_app_read_response_chunk";
export declare const MCP_RESPONSE_CHUNK_THRESHOLD_BYTES: number;
/** 240 KiB raw -> exactly 320 KiB base64 ASCII, keeping every JSON-RPC frame strictly <= 350 KiB. */
export declare const MCP_RESPONSE_CHUNK_RAW_BYTES: number;
export declare const MCP_RESPONSE_CHUNK_TTL_MS = 120000;
export declare const MCP_RESPONSE_CHUNK_MAX_ENTRIES = 24;
export declare const MCP_REQUEST_CHUNK_ACTION = "story_app_write_request_chunk";
export declare const MCP_REQUEST_CHUNK_THRESHOLD_BYTES: number;
export declare const MCP_REQUEST_CHUNK_RAW_BYTES: number;
export declare const MCP_REQUEST_CHUNK_TTL_MS = 120000;
export declare const MCP_REQUEST_CHUNK_MAX_ENTRIES = 32;
export interface ChunkedResponseEnvelope {
    __tavernChunkedResponse: true;
    chunkId: string;
    totalChunks: number;
    totalBytes: number;
    encoding: 'base64-utf8';
    [key: string]: unknown;
}
export interface ChunkReadPayload {
    chunkId: string;
    index: number;
    totalChunks: number;
    data: string;
    [key: string]: unknown;
}
export interface ChunkedRequestEnvelope {
    __tavernChunkedRequest: true;
    requestChunkId: string;
    totalChunks: number;
    totalBytes: number;
    encoding: 'base64-utf8';
    [key: string]: unknown;
}
export interface RequestChunkWriteParams {
    requestChunkId: string;
    index: number;
    totalChunks: number;
    totalBytes: number;
    data: string;
}
interface GenericToolResult {
    content?: Array<{
        type: string;
        text?: string;
        [key: string]: unknown;
    }>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
    [key: string]: unknown;
}
export declare function isChunkedResponseEnvelope(result: unknown): ChunkedResponseEnvelope | null;
export interface McpResponseChunkerOptions {
    thresholdBytes?: number;
    chunkRawBytes?: number;
    ttlMs?: number;
    maxEntries?: number;
}
export declare class McpResponseChunker {
    private readonly thresholdBytes;
    private readonly chunkRawBytes;
    private readonly ttlMs;
    private readonly maxEntries;
    private readonly store;
    private seq;
    constructor(opts?: McpResponseChunkerOptions);
    private pruneExpired;
    maybeChunk<T extends GenericToolResult>(result: T): T | {
        content: Array<{
            type: 'text';
            text: string;
        }>;
        structuredContent: ChunkedResponseEnvelope;
    };
    readChunk(chunkId: string, index: number): ChunkReadPayload;
    get activeEntryCount(): number;
}
export declare function reassembleChunkedResponse<T>(envelope: ChunkedResponseEnvelope, fetchChunk: (chunkId: string, index: number) => Promise<ChunkReadPayload>, opts?: {
    concurrency?: number;
    signal?: AbortSignal;
}): Promise<T>;
export declare function isChunkedRequestEnvelope(params: unknown): ChunkedRequestEnvelope | null;
export declare function splitParamsIntoRequestChunks(params: Record<string, unknown>, opts?: {
    thresholdBytes?: number;
    chunkRawBytes?: number;
}): {
    envelope: ChunkedRequestEnvelope;
    chunks: RequestChunkWriteParams[];
} | null;
export declare class McpRequestReassembler {
    private readonly ttlMs;
    private readonly maxEntries;
    private readonly store;
    constructor(opts?: {
        ttlMs?: number;
        maxEntries?: number;
    });
    private pruneExpired;
    writeChunk(part: RequestChunkWriteParams): {
        received: number;
        complete: boolean;
    };
    consumeReassembled<T = Record<string, unknown>>(envelope: ChunkedRequestEnvelope): T;
    get activeEntryCount(): number;
}
export declare const BOOTSTRAP_STORY_TURNS_MAX_COUNT = 200;
export declare const BOOTSTRAP_STORY_TURNS_MAX_BYTES: number;
export declare function sliceBootstrapStoryTurns<T extends {
    turnId: string;
    statData?: unknown;
    mvuCommands?: unknown;
}>(storyTurns: T[], maxTurns?: number, maxBytes?: number): {
    keptTurns: Array<Omit<T, 'statData' | 'mvuCommands'> & {
        mvuCommands?: T['mvuCommands'];
    }>;
    earlierTurns: T[];
};
export {};
