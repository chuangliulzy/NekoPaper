import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { computeCompanionAuthProof, decryptCompanionJson, deriveCompanionKeys, encryptCompanionBytes, encryptCompanionJson, formatCompanionPairCode, normalizeCompanionPairCode, } from '../core/companion-crypto.js';
import { MCP_REQUEST_CHUNK_ACTION, MCP_RESPONSE_CHUNK_ACTION } from '../core/mcp-response-chunker.js';
import { renderQrSvg } from '../core/qr-svg.js';
import { resolveCompanionWebConfig, } from '../core/types.js';
import { CloudflareQuickTunnelManager } from './companion-tunnel.js';
import { isDirectorBusy } from './im-dispatcher.js';
export const COMPANION_RELAY_HEARTBEAT_TTL_MS = 20_000;
export const COMPANION_SEND_MIN_INTERVAL_MS = 2_500;
const SESSION_COOKIE_NAME = 'tavern_companion_session';
const SESSION_MAX_AGE_SEC = 30 * 24 * 60 * 60;
const CHALLENGE_TTL_MS = 60_000;
const MAX_ACTIVE_CHALLENGES = 200;
const AUTH_WINDOW_MS = 5 * 60_000;
const AUTH_MAX_FAILURES_PER_IP = 10;
const AUTH_MAX_FAILURES_GLOBAL = 30;
const MAX_RPC_BODY_BYTES = 16 * 1024 * 1024;
const MAX_SEND_BODY_BYTES = 128 * 1024;
const MAX_AUTH_BODY_BYTES = 4 * 1024;
const MAX_SSE_CLIENTS = 16;
const PAIR_ALPHABET = '0123456789';
/** Actions blocked on the remote companion RPC endpoint to prevent remote config/secret/filesystem tampering. */
export const BLOCKED_COMPANION_ACTIONS = new Set([
    'story_app_update_companion_web',
    'story_app_rotate_companion_secret',
    'story_app_companion_poll_inbox',
    'story_app_companion_report_result',
    'story_app_update_im_bridge',
    'story_app_im_test_send',
    'story_app_im_poll_inbox',
    'story_app_stage_director_input',
    'story_app_cancel_submission',
    'story_app_save_export',
    'story_app_managed_extension',
    'story_app_st_media',
    'story_app_save_extension_settings',
    'story_app_merge_card_attributes',
]);
/** Sensitive top-level config fields that cannot be modified from a remote Companion client. */
const RESTRICTED_CONFIG_KEYS = new Set([
    'allowExternalApiProxy',
    'allowHostDomHelperMount',
    'companionWeb',
    'imBridge',
    'managedExtensions',
]);
function generatePairCode(length = 8) {
    const bytes = crypto.randomBytes(length);
    let out = '';
    for (let i = 0; i < length; i++) {
        out += PAIR_ALPHABET[bytes[i] % PAIR_ALPHABET.length];
    }
    return out;
}
function constantTimeEquals(a, b) {
    const ab = Buffer.from(a, 'utf8');
    const bb = Buffer.from(b, 'utf8');
    if (ab.length !== bb.length)
        return false;
    return crypto.timingSafeEqual(ab, bb);
}
function isFakeIpTunAddress(address) {
    // RFC 2544 benchmark range 198.18.0.0/15 is used by Clash/Mihomo/sing-box fake-IP TUN adapters.
    return /^198\.(18|19)\./.test(address);
}
function isVirtualAdapterName(name) {
    return /(vethernet|wsl|docker|virtualbox|vmware|hyper-v|loopback|mihomo|clash|sing-box|meta|utun|tun\d|tap\d|zerotier)/i.test(name);
}
function scoreIpv4Interface(name, address) {
    const lower = name.toLowerCase();
    let score = 0;
    if (address.startsWith('192.168.'))
        score += 45;
    else if (address.startsWith('10.'))
        score += 30;
    else if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(address))
        score += 20;
    else if (address.startsWith('100.'))
        score += 18; // Tailscale CGNAT
    if (isVirtualAdapterName(lower))
        score -= 45;
    if (/(wi-fi|wifi|wlan|ethernet|en0|en1|eth0|以太网|无线)/i.test(lower))
        score += 15;
    return score;
}
export function discoverLanIpv4Addresses() {
    const ifaces = os.networkInterfaces();
    const physical = [];
    const fallback = [];
    const seen = new Set();
    for (const [name, entries] of Object.entries(ifaces)) {
        if (!entries)
            continue;
        for (const info of entries) {
            if (!info || info.internal)
                continue;
            const isV4 = info.family === 'IPv4' || info.family === 4;
            if (!isV4 || !info.address)
                continue;
            if (info.address.startsWith('169.254.') || isFakeIpTunAddress(info.address))
                continue;
            if (seen.has(info.address))
                continue;
            seen.add(info.address);
            const item = { address: info.address, score: scoreIpv4Interface(name, info.address) };
            if (isVirtualAdapterName(name) && !info.address.startsWith('100.')) {
                fallback.push(item);
            }
            else {
                physical.push(item);
            }
        }
    }
    const chosen = physical.length > 0 ? physical : fallback;
    chosen.sort((a, b) => b.score - a.score || a.address.localeCompare(b.address));
    return chosen.map((c) => c.address);
}
function parseCookies(cookieHeader) {
    const out = {};
    if (!cookieHeader)
        return out;
    for (const part of cookieHeader.split(';')) {
        const eq = part.indexOf('=');
        if (eq <= 0)
            continue;
        const key = part.slice(0, eq).trim();
        const val = part.slice(eq + 1).trim();
        if (key) {
            try {
                out[key] = decodeURIComponent(val);
            }
            catch {
                out[key] = val;
            }
        }
    }
    return out;
}
function isSameOriginPost(req, allowedTunnelUrl) {
    const origin = req.headers.origin;
    if (!origin)
        return true;
    const host = req.headers.host;
    if (!host)
        return false;
    try {
        const parsedHost = new URL(origin).host.toLowerCase();
        if (parsedHost === host.toLowerCase())
            return true;
        const remote = req.socket.remoteAddress ?? '';
        const isLoopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
        if (isLoopback) {
            const fwdHostRaw = req.headers['x-forwarded-host'];
            const fwdHost = typeof fwdHostRaw === 'string' ? fwdHostRaw.split(',')[0]?.trim().toLowerCase() : '';
            if (fwdHost && parsedHost === fwdHost)
                return true;
            if (allowedTunnelUrl) {
                try {
                    if (parsedHost === new URL(allowedTunnelUrl).host.toLowerCase())
                        return true;
                }
                catch {
                    // ignore malformed tunnel url
                }
            }
        }
        return false;
    }
    catch {
        return false;
    }
}
async function readBodyLimited(req, maxBytes) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let total = 0;
        let settled = false;
        req.on('data', (chunk) => {
            if (settled)
                return;
            total += chunk.length;
            if (total > maxBytes) {
                settled = true;
                reject(Object.assign(new Error('Request body too large'), { statusCode: 413 }));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            if (settled)
                return;
            settled = true;
            resolve(Buffer.concat(chunks).toString('utf8'));
        });
        req.on('error', (err) => {
            if (settled)
                return;
            settled = true;
            reject(err);
        });
    });
}
export function injectCompanionBootIntoHtml(html, bootstrapJson) {
    const viewportMeta = '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover" />';
    const extraTags = [
        '<meta name="apple-mobile-web-app-capable" content="yes" />',
        '<meta name="apple-mobile-web-app-status-bar-style" content="default" />',
        '<meta name="apple-mobile-web-app-title" content="TavernInAGY" />',
        '<meta name="theme-color" content="#f5efe6" />',
        '<link rel="manifest" href="/manifest.webmanifest" />',
        '<link rel="icon" type="image/svg+xml" href="/icon.svg" />',
        `<script>window.__TAVERN_COMPANION__ = ${bootstrapJson};</script>`,
    ].join('\n');
    // Never search for `</head>` across the whole Vite single-file HTML bundle:
    // inline `<script type="module">` contains literal `"</head>"` strings inside JS code,
    // so naive `</head>` matching injects `</script>` mid-bundle and breaks HTML parsing.
    const headOpenMatch = /<head\b[^>]*>/i.exec(html);
    if (headOpenMatch) {
        const headStart = headOpenMatch.index + headOpenMatch[0].length;
        const afterHead = html.slice(headStart);
        const firstScriptRel = afterHead.search(/<script\b/i);
        const firstHeadCloseRel = afterHead.search(/<\/head>/i);
        let insertOffset;
        if (firstScriptRel >= 0 && (firstHeadCloseRel < 0 || firstScriptRel < firstHeadCloseRel)) {
            insertOffset = headStart + firstScriptRel;
        }
        else if (firstHeadCloseRel >= 0) {
            insertOffset = headStart + firstHeadCloseRel;
        }
        else {
            insertOffset = headStart;
        }
        const before = html.slice(0, insertOffset);
        const after = html.slice(insertOffset);
        const hasViewport = /<meta\b[^>]*name\s*=\s*["']viewport["'][^>]*>/i.test(before);
        const updatedBefore = hasViewport
            ? before.replace(/<meta\b[^>]*name\s*=\s*["']viewport["'][^>]*>/i, viewportMeta)
            : before;
        const injection = hasViewport ? extraTags : `${viewportMeta}\n${extraTags}`;
        return `${updatedBefore}\n${injection}\n${after}`;
    }
    return `${viewportMeta}\n${extraTags}\n${html}`;
}
export function sanitizeBootstrapForCompanion(structuredContent) {
    if (!structuredContent)
        return structuredContent;
    const rawStatus = structuredContent.companionWebStatus;
    if (!rawStatus || typeof rawStatus !== 'object')
        return structuredContent;
    const st = rawStatus;
    return {
        ...structuredContent,
        companionWebStatus: {
            ...st,
            pairCode: null,
            pairUrl: null,
            qrSvg: null,
        },
    };
}
export class CompanionWebManager {
    opts;
    server = null;
    runningConfig = null;
    actualPort = null;
    lastError;
    desktopRelayHeartbeatAt = 0;
    pendingInput = null;
    lastSendAcceptedAt = 0;
    sseClients = new Set();
    challenges = new Map();
    authFailuresByIp = new Map();
    authFailuresGlobal = [];
    tunnel;
    watchTimer = null;
    pingTimer = null;
    lastBroadcastRevision = '';
    lastBroadcastRelayOnline = false;
    cachedQrKey = '';
    cachedQrSvg = null;
    cachedKeysCode = '';
    cachedEncKey = null;
    cachedHtmlKey = '';
    cachedHtmlPlain = null;
    cachedHtmlGzip = null;
    lastClientUrl = null;
    constructor(opts) {
        this.opts = opts;
        this.tunnel = new CloudflareQuickTunnelManager(opts.storage.rootDir, () => {
            this.cachedQrKey = '';
            this.cachedQrSvg = null;
        });
    }
    secretFilePath() {
        return path.join(this.opts.storage.rootDir, 'companion-secret.json');
    }
    ensureSecrets() {
        const file = this.secretFilePath();
        try {
            if (fs.existsSync(file)) {
                const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
                if (typeof parsed.pairCode === 'string' &&
                    /^\d{8}$/.test(normalizeCompanionPairCode(parsed.pairCode)) &&
                    typeof parsed.sessionSecret === 'string' &&
                    parsed.sessionSecret.length >= 32) {
                    return {
                        pairCode: normalizeCompanionPairCode(parsed.pairCode),
                        sessionSecret: parsed.sessionSecret,
                        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
                    };
                }
            }
        }
        catch {
            // Regenerate below
        }
        return this.writeFreshSecrets();
    }
    writeFreshSecrets() {
        const record = {
            pairCode: generatePairCode(8),
            sessionSecret: crypto.randomBytes(32).toString('hex'),
            updatedAt: new Date().toISOString(),
        };
        const file = this.secretFilePath();
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const tmp = `${file}.tmp.${process.pid}.${Date.now()}`;
        fs.writeFileSync(tmp, JSON.stringify(record, null, 2), { encoding: 'utf8', mode: 0o600 });
        fs.renameSync(tmp, file);
        this.cachedQrKey = '';
        this.cachedQrSvg = null;
        return record;
    }
    getEncKey() {
        const code = this.ensureSecrets().pairCode;
        if (this.cachedKeysCode === code && this.cachedEncKey) {
            return this.cachedEncKey;
        }
        const { encKey } = deriveCompanionKeys(code);
        this.cachedKeysCode = code;
        this.cachedEncKey = encKey;
        return encKey;
    }
    rotateSecret() {
        this.writeFreshSecrets();
        this.challenges.clear();
        for (const res of this.sseClients) {
            try {
                res.write(`data: ${JSON.stringify({ type: 'logout' })}\n\n`);
                res.end();
            }
            catch {
                // ignore
            }
        }
        this.sseClients.clear();
        return this.getStatus();
    }
    recordDesktopRelayHeartbeat(now = Date.now()) {
        const wasOnline = this.isDesktopRelayOnline(now);
        this.desktopRelayHeartbeatAt = now;
        if (!wasOnline) {
            this.broadcastEncryptedEvent({
                type: 'status',
                desktopRelayOnline: true,
                connectedClients: this.sseClients.size,
            });
        }
    }
    isDesktopRelayOnline(now = Date.now()) {
        return this.desktopRelayHeartbeatAt > 0 && now - this.desktopRelayHeartbeatAt <= COMPANION_RELAY_HEARTBEAT_TTL_MS;
    }
    popNextPendingInput() {
        if (!this.pendingInput)
            return null;
        const next = this.pendingInput;
        this.pendingInput = null;
        return next;
    }
    reportDesktopSendOutcome(id, ok, error) {
        if (ok)
            return;
        this.broadcastEncryptedEvent({
            type: 'send_failed',
            id,
            error: error || '电脑端未能成功发起本轮演绎，请检查电脑侧边栏状态后重试。',
        });
    }
    notifyStateChanged() {
        if (this.sseClients.size === 0)
            return;
        const rev = this.safeGetRevision();
        this.lastBroadcastRevision = rev;
        this.lastBroadcastRelayOnline = this.isDesktopRelayOnline();
        this.broadcastEncryptedEvent({
            type: 'revision',
            storyRevision: rev,
            desktopRelayOnline: this.lastBroadcastRelayOnline,
            connectedClients: this.sseClients.size,
        });
    }
    safeGetRevision() {
        try {
            return this.opts.getStoryRevision();
        }
        catch {
            return '';
        }
    }
    issueChallenge(now = Date.now()) {
        for (const [k, exp] of this.challenges) {
            if (exp <= now)
                this.challenges.delete(k);
        }
        if (this.challenges.size >= MAX_ACTIVE_CHALLENGES) {
            const oldest = this.challenges.keys().next().value;
            if (oldest)
                this.challenges.delete(oldest);
        }
        const nonce = crypto.randomBytes(16).toString('hex');
        this.challenges.set(nonce, now + CHALLENGE_TTL_MS);
        return nonce;
    }
    consumeChallenge(nonce, now = Date.now()) {
        const exp = this.challenges.get(nonce);
        if (!exp)
            return false;
        this.challenges.delete(nonce);
        return exp > now;
    }
    clientIpKey(req) {
        const remote = req.socket.remoteAddress ?? 'unknown';
        const isLoopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
        if (isLoopback) {
            const cfIp = req.headers['cf-connecting-ip'];
            if (typeof cfIp === 'string' && cfIp.trim()) {
                return `cf:${cfIp.trim()}`;
            }
        }
        return remote;
    }
    checkAuthRateLimit(ip, now = Date.now()) {
        this.authFailuresGlobal = this.authFailuresGlobal.filter((ts) => now - ts < AUTH_WINDOW_MS);
        if (this.authFailuresGlobal.length >= AUTH_MAX_FAILURES_GLOBAL) {
            const retryAfterSec = Math.max(1, Math.ceil((AUTH_WINDOW_MS - (now - this.authFailuresGlobal[0])) / 1000));
            return { allowed: false, retryAfterSec };
        }
        const arr = (this.authFailuresByIp.get(ip) ?? []).filter((ts) => now - ts < AUTH_WINDOW_MS);
        if (arr.length === 0) {
            this.authFailuresByIp.delete(ip);
            return { allowed: true, retryAfterSec: 0 };
        }
        this.authFailuresByIp.set(ip, arr);
        if (arr.length >= AUTH_MAX_FAILURES_PER_IP) {
            const retryAfterSec = Math.max(1, Math.ceil((AUTH_WINDOW_MS - (now - arr[0])) / 1000));
            return { allowed: false, retryAfterSec };
        }
        return { allowed: true, retryAfterSec: 0 };
    }
    recordAuthFailure(ip, now = Date.now()) {
        this.authFailuresGlobal = this.authFailuresGlobal.filter((ts) => now - ts < AUTH_WINDOW_MS);
        this.authFailuresGlobal.push(now);
        const arr = (this.authFailuresByIp.get(ip) ?? []).filter((ts) => now - ts < AUTH_WINDOW_MS);
        arr.push(now);
        this.authFailuresByIp.set(ip, arr);
    }
    clearAuthFailures(ip) {
        this.authFailuresByIp.delete(ip);
    }
    signSessionCookie(secret, expiresAtMs) {
        const payload = `${expiresAtMs}.${crypto.randomBytes(12).toString('hex')}`;
        const sig = crypto.createHmac('sha256', secret).update(payload).digest('hex');
        return `${payload}.${sig}`;
    }
    parseSessionCookieExpiry(token, secret, now = Date.now()) {
        if (!token)
            return null;
        const parts = token.split('.');
        if (parts.length !== 3)
            return null;
        const [expRaw, nonce, sig] = parts;
        const exp = Number(expRaw);
        if (!Number.isFinite(exp) || exp <= now || !nonce || !sig)
            return null;
        const expected = crypto.createHmac('sha256', secret).update(`${expRaw}.${nonce}`).digest('hex');
        return constantTimeEquals(sig, expected) ? exp : null;
    }
    verifySessionCookie(token, secret, now = Date.now()) {
        return this.parseSessionCookieExpiry(token, secret, now) !== null;
    }
    setSessionCookie(res, req, secrets) {
        const exp = Date.now() + SESSION_MAX_AGE_SEC * 1000;
        const cookieVal = this.signSessionCookie(secrets.sessionSecret, exp);
        const isHttps = String(req.headers['x-forwarded-proto'] ?? '').toLowerCase() === 'https';
        res.setHeader('Set-Cookie', `${SESSION_COOKIE_NAME}=${encodeURIComponent(cookieVal)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_MAX_AGE_SEC}; Expires=${new Date(exp).toUTCString()}${isHttps ? '; Secure' : ''}`);
    }
    maybeRefreshSessionCookie(req, res) {
        const cookies = parseCookies(req.headers.cookie);
        const secrets = this.ensureSecrets();
        const exp = this.parseSessionCookieExpiry(cookies[SESSION_COOKIE_NAME], secrets.sessionSecret);
        if (exp !== null && exp - Date.now() < 25 * 24 * 60 * 60 * 1000) {
            this.setSessionCookie(res, req, secrets);
        }
    }
    isAuthenticated(req) {
        const cookies = parseCookies(req.headers.cookie);
        const secret = this.ensureSecrets().sessionSecret;
        return this.verifySessionCookie(cookies[SESSION_COOKIE_NAME], secret);
    }
    broadcastEncryptedEvent(payload) {
        if (this.sseClients.size === 0)
            return;
        const e2e = encryptCompanionJson(this.getEncKey(), payload, 'sse:event');
        const frame = `data: ${JSON.stringify({ e2e })}\n\n`;
        for (const res of Array.from(this.sseClients)) {
            try {
                res.write(frame);
            }
            catch {
                this.sseClients.delete(res);
                try {
                    res.end();
                }
                catch {
                    // ignore
                }
            }
        }
    }
    ensureTimers() {
        if (!this.watchTimer && this.sseClients.size > 0) {
            this.lastBroadcastRevision = this.safeGetRevision();
            this.lastBroadcastRelayOnline = this.isDesktopRelayOnline();
            this.watchTimer = setInterval(() => {
                if (this.sseClients.size === 0) {
                    this.clearTimers();
                    return;
                }
                const rev = this.safeGetRevision();
                const relayOnline = this.isDesktopRelayOnline();
                if (rev !== this.lastBroadcastRevision || relayOnline !== this.lastBroadcastRelayOnline) {
                    this.lastBroadcastRevision = rev;
                    this.lastBroadcastRelayOnline = relayOnline;
                    this.broadcastEncryptedEvent({
                        type: 'revision',
                        storyRevision: rev,
                        desktopRelayOnline: relayOnline,
                        connectedClients: this.sseClients.size,
                    });
                }
            }, 1500);
            this.watchTimer.unref();
        }
        if (!this.pingTimer && this.sseClients.size > 0) {
            this.pingTimer = setInterval(() => {
                if (this.sseClients.size === 0) {
                    this.clearTimers();
                    return;
                }
                for (const res of Array.from(this.sseClients)) {
                    try {
                        res.write(': ping\n\n');
                    }
                    catch {
                        this.sseClients.delete(res);
                    }
                }
            }, 25_000);
            this.pingTimer.unref();
        }
    }
    clearTimers() {
        if (this.watchTimer) {
            clearInterval(this.watchTimer);
            this.watchTimer = null;
        }
        if (this.pingTimer) {
            clearInterval(this.pingTimer);
            this.pingTimer = null;
        }
    }
    applySecurityHeaders(res, contentType) {
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('X-Frame-Options', 'DENY');
        res.setHeader('Referrer-Policy', 'no-referrer');
    }
    sendJson(res, status, body) {
        this.applySecurityHeaders(res, 'application/json; charset=utf-8');
        res.statusCode = status;
        res.end(JSON.stringify(body));
    }
    sendEncryptedJson(res, status, body, aad, req = null) {
        const plainBuf = Buffer.from(JSON.stringify(body), 'utf8');
        const acceptGz = Boolean(req && String(req.headers['x-companion-accept-gzip'] ?? '') === '1');
        if (acceptGz && plainBuf.length >= 1024) {
            const gzBuf = zlib.gzipSync(plainBuf, { level: 5 });
            const e2e = encryptCompanionBytes(this.getEncKey(), gzBuf, aad);
            this.sendJson(res, status, { e2e, gz: 1 });
            return;
        }
        const e2e = encryptCompanionBytes(this.getEncKey(), plainBuf, aad);
        this.sendJson(res, status, { e2e });
    }
    getRenderedHtmlBuffers(authenticated, desktopRelayOnline) {
        const rawHtml = this.opts.loadAppHtml();
        const version = this.opts.getRuntimeVersion();
        const cacheKey = `${version}:${authenticated ? '1' : '0'}:${desktopRelayOnline ? '1' : '0'}:${rawHtml.length}`;
        if (this.cachedHtmlKey === cacheKey && this.cachedHtmlPlain && this.cachedHtmlGzip && this.cachedHtmlEtag) {
            return { plain: this.cachedHtmlPlain, gzip: this.cachedHtmlGzip, etag: this.cachedHtmlEtag };
        }
        const bootPayload = JSON.stringify({
            version,
            authenticated,
            desktopRelayOnline,
            e2e: true,
        });
        const rendered = injectCompanionBootIntoHtml(rawHtml, bootPayload);
        const plain = Buffer.from(rendered, 'utf8');
        const gzip = zlib.gzipSync(plain, { level: 6 });
        const etag = `"${crypto.createHash('sha1').update(gzip).digest('hex').slice(0, 16)}"`;
        this.cachedHtmlKey = cacheKey;
        this.cachedHtmlPlain = plain;
        this.cachedHtmlGzip = gzip;
        this.cachedHtmlEtag = etag;
        return { plain, gzip, etag };
    }
    async handleRequest(req, res) {
        const method = (req.method ?? 'GET').toUpperCase();
        const rawUrl = req.url ?? '/';
        const parsedUrl = new URL(rawUrl, `http://${req.headers.host ?? '127.0.0.1'}`);
        const pathname = parsedUrl.pathname;
        // Static public PWA assets
        if (method === 'GET' && pathname === '/icon.svg') {
            res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
            res.setHeader('Cache-Control', 'public, max-age=3600');
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.statusCode = 200;
            res.end(this.opts.loadIconSvg());
            return;
        }
        if (method === 'GET' && pathname === '/manifest.webmanifest') {
            const manifest = {
                name: 'TavernInAGY · 暖墨书卷',
                short_name: 'TavernInAGY',
                description: 'TavernInAGY 移动端伴侣阅读器',
                start_url: '/',
                scope: '/',
                display: 'standalone',
                background_color: '#f5efe6',
                theme_color: '#f5efe6',
                icons: [
                    {
                        src: '/icon.svg',
                        sizes: 'any',
                        type: 'image/svg+xml',
                        purpose: 'any maskable',
                    },
                ],
            };
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache');
            res.statusCode = 200;
            res.end(JSON.stringify(manifest));
            return;
        }
        // Legacy /pair redirect safely moves to / without ever putting code in server response
        if (method === 'GET' && pathname === '/pair') {
            res.setHeader('Cache-Control', 'no-store');
            res.statusCode = 302;
            res.setHeader('Location', '/');
            res.end();
            return;
        }
        // Challenge-response auth (never transmits pairCode or encryption key in cleartext)
        if (method === 'GET' && pathname === '/api/challenge') {
            const ip = this.clientIpKey(req);
            const limit = this.checkAuthRateLimit(ip);
            if (!limit.allowed) {
                this.sendJson(res, 429, {
                    error: `尝试次数过多，请 ${limit.retryAfterSec} 秒后再试。`,
                    retryAfterSec: limit.retryAfterSec,
                });
                return;
            }
            const nonce = this.issueChallenge();
            this.sendJson(res, 200, { nonce });
            return;
        }
        if (method === 'POST' && pathname === '/api/auth') {
            if (!isSameOriginPost(req, this.tunnel.getSnapshot(Boolean(this.runningConfig?.publicTunnel)).url)) {
                this.sendJson(res, 403, { error: 'Cross-origin requests are not allowed' });
                return;
            }
            const ip = this.clientIpKey(req);
            const limit = this.checkAuthRateLimit(ip);
            if (!limit.allowed) {
                this.sendJson(res, 429, {
                    error: `配对失败次数过多，请 ${limit.retryAfterSec} 秒后再试。`,
                    retryAfterSec: limit.retryAfterSec,
                });
                return;
            }
            let bodyRaw = '';
            try {
                bodyRaw = await readBodyLimited(req, MAX_AUTH_BODY_BYTES);
            }
            catch (err) {
                const code = err.statusCode ?? 400;
                this.sendJson(res, code, { error: err instanceof Error ? err.message : String(err) });
                return;
            }
            let parsed;
            try {
                parsed = JSON.parse(bodyRaw || '{}');
            }
            catch {
                this.sendJson(res, 400, { error: 'Invalid JSON body' });
                return;
            }
            const nonce = typeof parsed.nonce === 'string' ? parsed.nonce.trim() : '';
            const proof = typeof parsed.proof === 'string' ? parsed.proof.trim().toLowerCase() : '';
            if (!nonce || !proof || !this.consumeChallenge(nonce)) {
                this.recordAuthFailure(ip);
                this.sendJson(res, 403, { error: '配对挑战已过期，请重试。' });
                return;
            }
            const secrets = this.ensureSecrets();
            const expected = computeCompanionAuthProof(secrets.pairCode, nonce);
            if (!constantTimeEquals(proof, expected)) {
                this.recordAuthFailure(ip);
                this.sendJson(res, 403, { error: '配对密钥不正确或已重置，请重新扫码或核对电脑端密钥。' });
                return;
            }
            this.clearAuthFailures(ip);
            this.setSessionCookie(res, req, secrets);
            this.sendJson(res, 200, { ok: true, desktopRelayOnline: this.isDesktopRelayOnline() });
            return;
        }
        if (method === 'POST' && pathname === '/api/logout') {
            if (!isSameOriginPost(req, this.tunnel.getSnapshot(Boolean(this.runningConfig?.publicTunnel)).url)) {
                this.sendJson(res, 403, { error: 'Cross-origin requests are not allowed' });
                return;
            }
            res.setHeader('Set-Cookie', `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
            this.sendJson(res, 200, { ok: true });
            return;
        }
        // Root HTML serves the gzip-compressed SPA with ETag 304 revalidation (no user data inside; pairs cleanly via #pair= fragment)
        if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
            this.applySecurityHeaders(res, 'text/html; charset=utf-8');
            const authed = this.isAuthenticated(req);
            if (authed) {
                this.maybeRefreshSessionCookie(req, res);
            }
            const { plain, gzip, etag } = this.getRenderedHtmlBuffers(authed, this.isDesktopRelayOnline());
            res.setHeader('Cache-Control', 'private, no-cache');
            res.setHeader('ETag', etag);
            res.setHeader('Vary', 'Accept-Encoding, Cookie');
            if (String(req.headers['if-none-match'] ?? '').trim() === etag) {
                res.statusCode = 304;
                res.end();
                return;
            }
            const acceptEncoding = String(req.headers['accept-encoding'] ?? '');
            res.statusCode = 200;
            if (acceptEncoding.includes('gzip')) {
                res.setHeader('Content-Encoding', 'gzip');
                res.end(gzip);
            }
            else {
                res.end(plain);
            }
            return;
        }
        // All remaining /api/* endpoints require valid session cookie + ChaCha20-Poly1305 E2E encryption
        if (pathname.startsWith('/api/')) {
            if (!this.isAuthenticated(req)) {
                this.sendJson(res, 401, { error: 'Unauthorized: please pair your device first' });
                return;
            }
            this.recordClientBaseUrl(req);
            if (method === 'GET' && pathname === '/api/status') {
                this.maybeRefreshSessionCookie(req, res);
                this.sendEncryptedJson(res, 200, {
                    ok: true,
                    desktopRelayOnline: this.isDesktopRelayOnline(),
                    storyRevision: this.safeGetRevision(),
                    connectedClients: this.sseClients.size,
                }, 'status:res');
                return;
            }
            if (method === 'GET' && pathname === '/api/events') {
                if (this.sseClients.size >= MAX_SSE_CLIENTS) {
                    this.sendJson(res, 503, { error: 'Too many active companion clients' });
                    return;
                }
                res.statusCode = 200;
                res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
                res.setHeader('Cache-Control', 'no-cache, no-transform');
                res.setHeader('Connection', 'keep-alive');
                res.setHeader('X-Accel-Buffering', 'no');
                res.flushHeaders?.();
                this.sseClients.add(res);
                this.ensureTimers();
                const initialE2e = encryptCompanionJson(this.getEncKey(), {
                    type: 'status',
                    storyRevision: this.safeGetRevision(),
                    desktopRelayOnline: this.isDesktopRelayOnline(),
                    connectedClients: this.sseClients.size,
                }, 'sse:event');
                res.write(`data: ${JSON.stringify({ e2e: initialE2e })}\n\n`);
                const cleanup = () => {
                    this.sseClients.delete(res);
                    if (this.sseClients.size === 0)
                        this.clearTimers();
                };
                req.on('close', cleanup);
                req.on('error', cleanup);
                return;
            }
            if (method === 'POST' && pathname === '/api/rpc') {
                if (!isSameOriginPost(req, this.tunnel.getSnapshot(Boolean(this.runningConfig?.publicTunnel)).url)) {
                    this.sendJson(res, 403, { error: 'Cross-origin requests are not allowed' });
                    return;
                }
                let bodyRaw = '';
                try {
                    bodyRaw = await readBodyLimited(req, MAX_RPC_BODY_BYTES);
                }
                catch (err) {
                    const code = err.statusCode ?? 400;
                    this.sendJson(res, code, { error: err instanceof Error ? err.message : String(err) });
                    return;
                }
                let envelope;
                try {
                    envelope = JSON.parse(bodyRaw || '{}');
                }
                catch {
                    this.sendJson(res, 400, { error: 'Invalid JSON body' });
                    return;
                }
                if (typeof envelope.e2e !== 'string') {
                    this.sendJson(res, 400, { error: 'Encrypted E2E envelope required' });
                    return;
                }
                const parsed = decryptCompanionJson(this.getEncKey(), envelope.e2e, 'rpc:req');
                if (!parsed) {
                    this.sendJson(res, 401, { error: 'E2E decryption failed: please re-pair your device' });
                    return;
                }
                const action = typeof parsed.action === 'string' ? parsed.action.trim() : '';
                if (!action.startsWith('story_app_')) {
                    this.sendEncryptedJson(res, 403, { error: `Action "${action}" is not allowed on Companion Web` }, 'rpc:res');
                    return;
                }
                if (BLOCKED_COMPANION_ACTIONS.has(action)) {
                    this.sendEncryptedJson(res, 403, { error: `Action "${action}" is restricted to desktop Antigravity` }, 'rpc:res');
                    return;
                }
                const rawParams = parsed.params && typeof parsed.params === 'object' && !Array.isArray(parsed.params)
                    ? parsed.params
                    : {};
                // Strip desktop-only security switches if story_app_update_config is called remotely
                let params = rawParams;
                if (action === 'story_app_update_config') {
                    const filtered = {};
                    for (const [k, v] of Object.entries(rawParams)) {
                        if (!RESTRICTED_CONFIG_KEYS.has(k)) {
                            filtered[k] = v;
                        }
                    }
                    params = filtered;
                }
                const abortController = new AbortController();
                const onClose = () => abortController.abort();
                req.on('close', onClose);
                try {
                    const result = await this.opts.dispatchAppAction(action, params, abortController.signal);
                    const sanitized = sanitizeBootstrapForCompanion(result.structuredContent);
                    this.sendEncryptedJson(res, 200, {
                        content: result.content,
                        ...(sanitized !== undefined ? { structuredContent: sanitized } : {}),
                        ...(result.isError ? { isError: true } : {}),
                    }, 'rpc:res', req);
                    if (action !== 'story_app_bootstrap' &&
                        action !== 'story_app_card_avatars' &&
                        action !== MCP_REQUEST_CHUNK_ACTION &&
                        action !== MCP_RESPONSE_CHUNK_ACTION &&
                        action !== 'story_app_upload_chunk') {
                        this.notifyStateChanged();
                    }
                }
                catch (err) {
                    this.sendEncryptedJson(res, 200, {
                        content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
                        isError: true,
                    }, 'rpc:res');
                }
                finally {
                    req.off('close', onClose);
                }
                return;
            }
            if (method === 'POST' && pathname === '/api/send') {
                if (!isSameOriginPost(req, this.tunnel.getSnapshot(Boolean(this.runningConfig?.publicTunnel)).url)) {
                    this.sendJson(res, 403, { error: 'Cross-origin requests are not allowed' });
                    return;
                }
                let bodyRaw = '';
                try {
                    bodyRaw = await readBodyLimited(req, MAX_SEND_BODY_BYTES);
                }
                catch (err) {
                    const code = err.statusCode ?? 400;
                    this.sendJson(res, code, { error: err instanceof Error ? err.message : String(err) });
                    return;
                }
                let envelope;
                try {
                    envelope = JSON.parse(bodyRaw || '{}');
                }
                catch {
                    this.sendJson(res, 400, { error: 'Invalid JSON body' });
                    return;
                }
                if (typeof envelope.e2e !== 'string') {
                    this.sendJson(res, 400, { error: 'Encrypted E2E envelope required' });
                    return;
                }
                const parsed = decryptCompanionJson(this.getEncKey(), envelope.e2e, 'send:req');
                if (!parsed) {
                    this.sendJson(res, 401, { error: 'E2E decryption failed: please re-pair your device' });
                    return;
                }
                const text = typeof parsed.text === 'string' ? parsed.text.trim() : '';
                if (!text) {
                    this.sendEncryptedJson(res, 400, { error: '请输入要发送的内容' }, 'send:res');
                    return;
                }
                const now = Date.now();
                if (!this.isDesktopRelayOnline(now)) {
                    this.sendEncryptedJson(res, 503, { error: '电脑端 Antigravity 侧边栏未在线，请先在电脑上打开 TavernInAGY 侧边栏。' }, 'send:res');
                    return;
                }
                if (this.pendingInput || isDirectorBusy(this.opts.storage, now)) {
                    this.sendEncryptedJson(res, 409, { error: '上一轮正在生成中，请等待本轮落笔完成后再发送。' }, 'send:res');
                    return;
                }
                if (now - this.lastSendAcceptedAt < COMPANION_SEND_MIN_INTERVAL_MS) {
                    this.sendEncryptedJson(res, 429, { error: '发送过于频繁，请稍候两秒再试。' }, 'send:res');
                    return;
                }
                const item = {
                    id: crypto.randomUUID(),
                    text,
                    createdAt: now,
                };
                this.pendingInput = item;
                this.lastSendAcceptedAt = now;
                this.sendEncryptedJson(res, 200, { ok: true, id: item.id }, 'send:res');
                return;
            }
        }
        this.sendJson(res, 404, { error: 'Not found' });
    }
    async syncFromConfig(overrideConfig) {
        const cfg = resolveCompanionWebConfig(overrideConfig ?? this.opts.storage.getConfig().companionWeb);
        if (!cfg.enabled) {
            await this.stop();
            this.lastError = undefined;
            return this.getStatus();
        }
        const sameRunning = this.server &&
            this.runningConfig &&
            this.runningConfig.bindMode === cfg.bindMode &&
            this.runningConfig.port === cfg.port;
        if (!sameRunning) {
            await this.stop();
            await this.start(cfg);
        }
        else if (this.runningConfig) {
            this.runningConfig = { ...cfg };
        }
        if (this.server && this.actualPort) {
            if (cfg.publicTunnel) {
                await this.tunnel.start(this.actualPort);
            }
            else {
                await this.tunnel.stop();
            }
        }
        return this.getStatus();
    }
    async start(cfg) {
        this.ensureSecrets();
        const host = cfg.bindMode === 'loopback' ? '127.0.0.1' : '0.0.0.0';
        const srv = http.createServer((req, res) => {
            void this.handleRequest(req, res).catch((err) => {
                if (!res.headersSent) {
                    this.sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
                }
                else {
                    try {
                        res.end();
                    }
                    catch {
                        // ignore
                    }
                }
            });
        });
        try {
            await new Promise((resolve, reject) => {
                const onError = (err) => {
                    srv.off('listening', onListening);
                    reject(err);
                };
                const onListening = () => {
                    srv.off('error', onError);
                    resolve();
                };
                srv.once('error', onError);
                srv.once('listening', onListening);
                srv.listen(cfg.port, host);
            });
            const addr = srv.address();
            this.server = srv;
            this.runningConfig = { ...cfg };
            this.actualPort = addr && typeof addr === 'object' ? addr.port : cfg.port;
            this.lastError = undefined;
        }
        catch (err) {
            try {
                srv.close();
            }
            catch {
                // ignore
            }
            this.server = null;
            this.runningConfig = null;
            this.actualPort = null;
            const code = err?.code;
            this.lastError =
                code === 'EADDRINUSE'
                    ? `端口 ${cfg.port} 已被其他程序占用，请在下方更换端口后重试。`
                    : err instanceof Error
                        ? err.message
                        : String(err);
        }
    }
    async stop() {
        await this.tunnel.stop();
        this.clearTimers();
        for (const res of this.sseClients) {
            try {
                res.end();
            }
            catch {
                // ignore
            }
        }
        this.sseClients.clear();
        this.challenges.clear();
        this.pendingInput = null;
        const srv = this.server;
        this.server = null;
        this.runningConfig = null;
        this.actualPort = null;
        if (!srv)
            return;
        await new Promise((resolve) => {
            srv.close(() => resolve());
        });
    }
    recordClientBaseUrl(req) {
        try {
            const fwdHost = String(req.headers['x-forwarded-host'] ?? '').split(',')[0].trim();
            const rawHost = fwdHost || String(req.headers.host ?? '').trim();
            if (!rawHost || /[\s/\\@]/.test(rawHost))
                return;
            const proto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim().toLowerCase() === 'https'
                ? 'https'
                : 'http';
            const parsed = new URL(`${proto}://${rawHost}/`);
            const hostLower = parsed.hostname.toLowerCase();
            if (hostLower === '127.0.0.1' || hostLower === 'localhost' || hostLower === '::1' || hostLower === '[::1]') {
                return;
            }
            this.lastClientUrl = `${parsed.origin}/`;
        }
        catch {
            // ignore malformed Host headers
        }
    }
    getStatus() {
        const cfg = resolveCompanionWebConfig(this.opts.storage.getConfig().companionWeb);
        const running = Boolean(this.server && this.runningConfig);
        const port = this.actualPort ?? cfg.port;
        const bindMode = this.runningConfig?.bindMode ?? cfg.bindMode;
        const host = bindMode === 'loopback' ? '127.0.0.1' : '0.0.0.0';
        const localUrl = `http://127.0.0.1:${port}`;
        if (!cfg.enabled && !running) {
            return {
                enabled: false,
                running: false,
                bindMode,
                host,
                port,
                lanUrls: [],
                localUrl,
                pairUrl: null,
                pairCode: null,
                qrSvg: null,
                connectedClients: 0,
                desktopRelayOnline: false,
                lastClientUrl: this.lastClientUrl,
                publicTunnelEnabled: Boolean(cfg.publicTunnel),
                tunnelState: 'off',
                tunnelUrl: null,
                tunnelBinaryReady: false,
                ...(this.lastError ? { lastError: this.lastError } : {}),
            };
        }
        const lanIps = bindMode === 'lan' ? discoverLanIpv4Addresses() : [];
        const lanUrls = lanIps.map((ip) => `http://${ip}:${port}`);
        const secrets = cfg.enabled || running ? this.ensureSecrets() : null;
        const tunnelSnap = this.tunnel.getSnapshot(Boolean(cfg.publicTunnel));
        const primaryBase = tunnelSnap.url ?? lanUrls[0] ?? localUrl;
        // Key stays strictly inside the URL #fragment so it is NEVER transmitted over HTTP/Cloudflare!
        const pairUrl = running && secrets ? `${primaryBase}/#pair=${secrets.pairCode}` : null;
        let qrSvg = null;
        if (pairUrl) {
            if (this.cachedQrKey !== pairUrl) {
                try {
                    this.cachedQrSvg = renderQrSvg(pairUrl, { quietZone: 3 });
                    this.cachedQrKey = pairUrl;
                }
                catch {
                    this.cachedQrSvg = null;
                }
            }
            qrSvg = this.cachedQrSvg;
        }
        return {
            enabled: cfg.enabled,
            running,
            bindMode,
            host,
            port,
            lanUrls,
            localUrl,
            pairUrl,
            pairCode: secrets ? formatCompanionPairCode(secrets.pairCode) : null,
            qrSvg,
            connectedClients: this.sseClients.size,
            desktopRelayOnline: this.isDesktopRelayOnline(),
            lastClientUrl: this.lastClientUrl,
            publicTunnelEnabled: Boolean(cfg.publicTunnel),
            tunnelState: tunnelSnap.state,
            tunnelUrl: tunnelSnap.url,
            tunnelBinaryReady: tunnelSnap.binaryReady,
            ...(tunnelSnap.error ? { tunnelError: tunnelSnap.error } : {}),
            ...(this.lastError ? { lastError: this.lastError } : {}),
        };
    }
}
//# sourceMappingURL=companion-web.js.map