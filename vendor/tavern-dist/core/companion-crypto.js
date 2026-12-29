import nodeCrypto from 'node:crypto';

/**
 * Node-accelerated RFC 8439 ChaCha20-Poly1305 AEAD + SHA-256 / HMAC-SHA256
 * (wire-compatible with src/core/companion-crypto.ts browser implementation).
 */

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

export function sha256(data) {
    return new Uint8Array(nodeCrypto.createHash('sha256').update(data).digest());
}

export function hmacSha256(key, message) {
    return new Uint8Array(nodeCrypto.createHmac('sha256', key).update(message).digest());
}

export function chacha20Poly1305Seal(key, nonce, plaintext, aad = new Uint8Array(0)) {
    if (key.length !== 32)
        throw new Error('ChaCha20-Poly1305 key must be 32 bytes');
    if (nonce.length !== 12)
        throw new Error('ChaCha20-Poly1305 nonce must be 12 bytes');
    const cipher = nodeCrypto.createCipheriv('chacha20-poly1305', key, nonce, { authTagLength: 16 });
    if (aad && aad.length > 0) {
        cipher.setAAD(aad);
    }
    const c1 = cipher.update(plaintext);
    const c2 = cipher.final();
    const ciphertext = new Uint8Array(Buffer.concat([c1, c2]));
    const tag = new Uint8Array(cipher.getAuthTag());
    return { ciphertext, tag };
}

export function chacha20Poly1305Open(key, nonce, ciphertext, tag, aad = new Uint8Array(0)) {
    if (key.length !== 32 || nonce.length !== 12 || tag.length !== 16)
        return null;
    try {
        const decipher = nodeCrypto.createDecipheriv('chacha20-poly1305', key, nonce, { authTagLength: 16 });
        if (aad && aad.length > 0) {
            decipher.setAAD(aad);
        }
        decipher.setAuthTag(tag);
        const p1 = decipher.update(ciphertext);
        const p2 = decipher.final();
        return new Uint8Array(Buffer.concat([p1, p2]));
    }
    catch {
        return null;
    }
}

// --- High-level Companion Protocol Helpers ---
export function bytesToHex(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i++) {
        out += bytes[i].toString(16).padStart(2, '0');
    }
    return out;
}

export function hexToBytes(hex) {
    const clean = hex.trim();
    if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean))
        return null;
    const out = new Uint8Array(clean.length / 2);
    for (let i = 0; i < out.length; i++) {
        out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
}

export function bytesToBase64(bytes) {
    return Buffer.from(bytes).toString('base64');
}

export function base64ToBytes(b64) {
    try {
        return new Uint8Array(Buffer.from(b64, 'base64'));
    }
    catch {
        return null;
    }
}

export function randomBytes12() {
    return new Uint8Array(nodeCrypto.randomBytes(12));
}

export function normalizeCompanionPairCode(raw) {
    return raw.replace(/[\s-]+/g, '').toUpperCase();
}

export function formatCompanionPairCode(code) {
    const norm = normalizeCompanionPairCode(code);
    return norm.replace(/(.{4})(?=.)/g, '$1-');
}

const KDF_ITERATIONS = 4096;

function stretchKey(domain, normalizedCode) {
    let state = sha256(TEXT_ENCODER.encode(`${domain}:${normalizedCode}`));
    const suffix = TEXT_ENCODER.encode(`:${normalizedCode}`);
    const buf = new Uint8Array(32 + suffix.length);
    buf.set(suffix, 32);
    for (let i = 0; i < KDF_ITERATIONS; i++) {
        buf.set(state, 0);
        state = sha256(buf);
    }
    return state;
}

export function deriveCompanionKeys(pairCode) {
    const norm = normalizeCompanionPairCode(pairCode);
    return {
        authKey: stretchKey('tavern-companion-auth-v2', norm),
        encKey: stretchKey('tavern-companion-e2e-v2', norm),
    };
}

export function computeCompanionAuthProofWithKey(authKey, challengeNonce) {
    return bytesToHex(hmacSha256(authKey, TEXT_ENCODER.encode(challengeNonce)));
}

export function computeCompanionAuthProof(pairCode, challengeNonce) {
    const { authKey } = deriveCompanionKeys(pairCode);
    return computeCompanionAuthProofWithKey(authKey, challengeNonce);
}

export function encryptCompanionBytes(encKey, plaintext, aadText) {
    const nonce = randomBytes12();
    const aad = TEXT_ENCODER.encode(aadText);
    const { ciphertext, tag } = chacha20Poly1305Seal(encKey, nonce, plaintext, aad);
    const packed = new Uint8Array(12 + ciphertext.length + 16);
    packed.set(nonce, 0);
    packed.set(ciphertext, 12);
    packed.set(tag, 12 + ciphertext.length);
    return bytesToBase64(packed);
}

export function decryptCompanionBytes(encKey, envelopeB64, aadText) {
    const packed = base64ToBytes(envelopeB64);
    if (!packed || packed.length < 28)
        return null;
    const nonce = packed.subarray(0, 12);
    const tag = packed.subarray(packed.length - 16);
    const ciphertext = packed.subarray(12, packed.length - 16);
    const aad = TEXT_ENCODER.encode(aadText);
    return chacha20Poly1305Open(encKey, nonce, ciphertext, tag, aad);
}

export function encryptCompanionJson(encKey, value, aadText) {
    return encryptCompanionBytes(encKey, TEXT_ENCODER.encode(JSON.stringify(value)), aadText);
}

export function decryptCompanionJson(encKey, envelopeB64, aadText) {
    const plain = decryptCompanionBytes(encKey, envelopeB64, aadText);
    if (!plain)
        return null;
    try {
        return JSON.parse(TEXT_DECODER.decode(plain));
    }
    catch {
        return null;
    }
}
//# sourceMappingURL=companion-crypto.js.map
