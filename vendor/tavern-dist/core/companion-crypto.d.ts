/**
 * Zero-dependency RFC 8439 ChaCha20-Poly1305 AEAD + SHA-256 / HMAC-SHA256
 * shared by both the Node.js Companion server and the mobile browser PWA.
 *
 * Designed to work identically in non-HTTPS LAN contexts where browsers disable
 * `window.crypto.subtle`, providing authenticated application-layer encryption
 * for all Companion RPC, send, and SSE payloads.
 */
export declare function sha256(data: Uint8Array): Uint8Array;
export declare function hmacSha256(key: Uint8Array, message: Uint8Array): Uint8Array;
export declare function chacha20Poly1305Seal(key: Uint8Array, nonce: Uint8Array, plaintext: Uint8Array, aad?: Uint8Array): {
    ciphertext: Uint8Array;
    tag: Uint8Array;
};
export declare function chacha20Poly1305Open(key: Uint8Array, nonce: Uint8Array, ciphertext: Uint8Array, tag: Uint8Array, aad?: Uint8Array): Uint8Array | null;
export declare function bytesToHex(bytes: Uint8Array): string;
export declare function hexToBytes(hex: string): Uint8Array | null;
export declare function bytesToBase64(bytes: Uint8Array): string;
export declare function base64ToBytes(b64: string): Uint8Array | null;
export declare function randomBytes12(): Uint8Array;
export declare function normalizeCompanionPairCode(raw: string): string;
export declare function formatCompanionPairCode(code: string): string;
export declare function deriveCompanionKeys(pairCode: string): {
    authKey: Uint8Array;
    encKey: Uint8Array;
};
export declare function computeCompanionAuthProof(pairCode: string, challengeNonce: string): string;
export declare function encryptCompanionJson(encKey: Uint8Array, value: unknown, aadText: string): string;
export declare function decryptCompanionJson<T = unknown>(encKey: Uint8Array, envelopeB64: string, aadText: string): T | null;
