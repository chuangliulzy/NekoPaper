import {
  bytesToHex,
  computeCompanionAuthProofWithKey,
  decryptCompanionBytes,
  decryptCompanionJson,
  deriveCompanionKeys,
  encryptCompanionJson,
  hexToBytes,
  normalizeCompanionPairCode,
} from '../core/companion-crypto';
import type { AppCallOptions, AppRpcClient, AppToolResult } from './app-rpc';

const E2E_STORAGE_KEY = 'tavern_companion_e2e_key_v1';

export interface CompanionBootMeta {
  version: string;
  authenticated: boolean;
  desktopRelayOnline: boolean;
  e2e?: boolean;
}

export interface CompanionSseEvent {
  type: 'status' | 'revision' | 'send_failed' | 'logout';
  storyRevision?: string;
  desktopRelayOnline?: boolean;
  connectedClients?: number;
  id?: string;
  error?: string;
}

declare global {
  interface Window {
    __TAVERN_COMPANION__?: CompanionBootMeta;
  }
}

export function getCompanionBootMeta(): CompanionBootMeta | null {
  if (typeof window === 'undefined') return null;
  const meta = window.__TAVERN_COMPANION__;
  return meta && typeof meta === 'object' ? meta : null;
}

export function isCompanionWebMode(): boolean {
  return getCompanionBootMeta() !== null;
}

export function consumeHashPairCode(): string | null {
  if (typeof window === 'undefined') return null;
  const hash = window.location.hash || '';
  const match = hash.match(/(?:^#|&)pair=([A-Za-z0-9-]+)/);
  if (!match) return null;
  const code = normalizeCompanionPairCode(match[1]);
  try {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  } catch {
    window.location.hash = '';
  }
  return code || null;
}

function loadStoredEncKey(): Uint8Array | null {
  try {
    const raw = window.localStorage.getItem(E2E_STORAGE_KEY);
    if (!raw) return null;
    const bytes = hexToBytes(raw);
    return bytes && bytes.length === 32 ? bytes : null;
  } catch {
    return null;
  }
}

function saveStoredEncKey(key: Uint8Array): void {
  try {
    window.localStorage.setItem(E2E_STORAGE_KEY, bytesToHex(key));
  } catch {
    // ignore private-browsing quota issues
  }
}

function clearStoredEncKey(): void {
  try {
    window.localStorage.removeItem(E2E_STORAGE_KEY);
  } catch {
    // ignore
  }
}

const TEXT_DECODER = new TextDecoder();

function supportsGzipStream(): boolean {
  return typeof DecompressionStream === 'function' && typeof Response === 'function' && typeof Blob === 'function';
}

async function gunzipBytesToString(gzBytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(gzBytes.byteLength);
  copy.set(gzBytes);
  const ds = new DecompressionStream('gzip');
  const stream = new Blob([copy]).stream().pipeThrough(ds);
  return new Response(stream).text();
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      window.clearTimeout(timer);
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (timedOut) {
      throw new Error('连接超时，请检查电脑是否在线并点击重试');
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * Companion transport for running the TavernInAGY React UI in a mobile browser / PWA
 * over ChaCha20-Poly1305 encrypted HTTP + SSE with zero-wire-key `#pair=` authentication.
 */
export class CompanionAppClient implements AppRpcClient {
  public onRemoteEvent: ((ev: CompanionSseEvent) => void) | null = null;
  public onAuthLost: ((reason?: string) => void) | null = null;

  private encKey: Uint8Array | null = loadStoredEncKey();
  private eventSource: EventSource | null = null;
  private visibilityListener: (() => void) | null = null;
  private pageShowListener: ((ev: PageTransitionEvent) => void) | null = null;
  private hiddenAt = 0;
  private closed = false;

  public hasReadyCredentials(): boolean {
    const boot = getCompanionBootMeta();
    return Boolean(boot?.authenticated && this.encKey);
  }

  public async pairWithCode(rawCode: string): Promise<{ ok: boolean; error?: string; desktopRelayOnline?: boolean }> {
    const code = normalizeCompanionPairCode(rawCode);
    if (!/^\d{8}$/.test(code)) {
      return { ok: false, error: '请输入完整的 8 位数字配对码（支持带连字符或空格）。' };
    }
    const chalRes = await fetchWithTimeout('/api/challenge', { credentials: 'same-origin' }, 15_000);
    const chalJson = (await chalRes.json().catch(() => ({}))) as { nonce?: string; error?: string };
    if (!chalRes.ok || !chalJson.nonce) {
      return { ok: false, error: chalJson.error ?? `获取配对挑战失败 (HTTP ${chalRes.status})` };
    }

    const { authKey, encKey } = deriveCompanionKeys(code);
    const proof = computeCompanionAuthProofWithKey(authKey, chalJson.nonce);
    const authRes = await fetchWithTimeout(
      '/api/auth',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ nonce: chalJson.nonce, proof }),
      },
      15_000,
    );
    const authJson = (await authRes.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      desktopRelayOnline?: boolean;
    };
    if (!authRes.ok || !authJson.ok) {
      return { ok: false, error: authJson.error ?? `配对失败 (HTTP ${authRes.status})` };
    }

    this.encKey = encKey;
    saveStoredEncKey(encKey);
    if (window.__TAVERN_COMPANION__) {
      window.__TAVERN_COMPANION__.authenticated = true;
    }
    return { ok: true, desktopRelayOnline: authJson.desktopRelayOnline };
  }

  private openSse(): void {
    if (this.closed || !this.encKey || typeof EventSource === 'undefined') return;
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
    const es = new EventSource('/api/events');
    this.eventSource = es;
    es.onmessage = (evt) => {
      if (this.closed) return;
      try {
        const raw = JSON.parse(evt.data) as { type?: string; e2e?: string };
        if (raw.type === 'logout') {
          this.handleUnauthorized('电脑端已重置配对密钥，请重新扫码配对。');
          return;
        }
        if (typeof raw.e2e === 'string' && this.encKey) {
          const decoded = decryptCompanionJson<CompanionSseEvent>(this.encKey, raw.e2e, 'sse:event');
          if (decoded) {
            this.onRemoteEvent?.(decoded);
          } else {
            this.handleUnauthorized('端到端密钥已失效，请重新扫码配对。');
          }
        }
      } catch {
        // ignore malformed frames
      }
    };
  }

  private handleUnauthorized(reason: string): void {
    this.encKey = null;
    clearStoredEncKey();
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
    if (window.__TAVERN_COMPANION__) {
      window.__TAVERN_COMPANION__.authenticated = false;
    }
    this.onAuthLost?.(reason);
  }

  public async connect(): Promise<void> {
    if (this.closed) return;
    this.openSse();
    if (!this.visibilityListener && typeof document !== 'undefined') {
      this.visibilityListener = () => {
        if (this.closed) return;
        if (document.visibilityState === 'hidden') {
          this.hiddenAt = Date.now();
          return;
        }
        if (document.visibilityState !== 'visible' || !this.encKey) return;
        const hiddenMs = this.hiddenAt ? Date.now() - this.hiddenAt : 0;
        this.hiddenAt = 0;
        if (!this.eventSource || this.eventSource.readyState !== EventSource.OPEN || hiddenMs >= 3000) {
          this.openSse();
        }
        // Pull fresh state after returning from lock screen or background
        this.onRemoteEvent?.({ type: 'revision' });
      };
      document.addEventListener('visibilitychange', this.visibilityListener);
    }
    if (!this.pageShowListener && typeof window !== 'undefined') {
      this.pageShowListener = (ev: PageTransitionEvent) => {
        if (this.closed || !ev.persisted || !this.encKey) return;
        this.openSse();
        this.onRemoteEvent?.({ type: 'revision' });
      };
      window.addEventListener('pageshow', this.pageShowListener);
    }
  }

  public async close(): Promise<void> {
    this.closed = true;
    if (this.visibilityListener && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityListener);
      this.visibilityListener = null;
    }
    if (this.pageShowListener && typeof window !== 'undefined') {
      window.removeEventListener('pageshow', this.pageShowListener);
      this.pageShowListener = null;
    }
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
  }

  public getHostCapabilities(): { message?: Record<string, unknown> } {
    return { message: {} };
  }

  public getHostContext(): Record<string, unknown> {
    return {};
  }

  public async sendSizeChanged(_size: { height?: number; width?: number }): Promise<void> {
    // No-op in standalone browser / PWA
  }

  public async callServerTool(
    params: { name: string; arguments?: Record<string, unknown> },
    options?: AppCallOptions,
  ): Promise<AppToolResult> {
    if (!this.encKey) {
      this.handleUnauthorized('请先扫码或输入配对密钥连接电脑。');
      throw new Error('未配对');
    }
    const action =
      params.name === 'story_app_call' && typeof params.arguments?.action === 'string'
        ? params.arguments.action
        : params.name;
    const actionParams =
      params.name === 'story_app_call' &&
      params.arguments?.params &&
      typeof params.arguments.params === 'object'
        ? (params.arguments.params as Record<string, unknown>)
        : (params.arguments ?? {});

    const e2e = encryptCompanionJson(this.encKey, { action, params: actionParams }, 'rpc:req');
    const acceptGz = supportsGzipStream();
    const res = await fetchWithTimeout(
      '/api/rpc',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(acceptGz ? { 'X-Companion-Accept-Gzip': '1' } : {}),
        },
        credentials: 'same-origin',
        body: JSON.stringify({ e2e }),
      },
      20_000,
      options?.signal,
    );

    if (res.status === 401) {
      this.handleUnauthorized('登录会话或端到端密钥已失效，请重新配对。');
      throw new Error('登录已失效，请重新配对');
    }

    const outer = (await res.json().catch(() => ({}))) as { e2e?: string; gz?: number; error?: string };
    let payload: {
      content?: Array<{ type: 'text'; text: string }>;
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      error?: string;
    };
    if (typeof outer.e2e === 'string') {
      let dec: typeof payload | null = null;
      if (outer.gz === 1 && acceptGz) {
        const rawBytes = decryptCompanionBytes(this.encKey, outer.e2e, 'rpc:res');
        if (rawBytes) {
          try {
            const jsonText = await gunzipBytesToString(rawBytes);
            dec = JSON.parse(jsonText) as typeof payload;
          } catch {
            try {
              dec = JSON.parse(TEXT_DECODER.decode(rawBytes)) as typeof payload;
            } catch {
              dec = null;
            }
          }
        }
      } else {
        dec = decryptCompanionJson<typeof payload>(this.encKey, outer.e2e, 'rpc:res');
      }
      if (!dec) {
        this.handleUnauthorized('响应解密失败，请重新配对。');
        throw new Error('响应解密失败');
      }
      payload = dec;
    } else {
      payload = { error: outer.error };
    }

    if (!res.ok) {
      return {
        content: [{ type: 'text', text: payload.error ?? `HTTP ${res.status}` }],
        isError: true,
      } as AppToolResult;
    }
    return {
      content: payload.content ?? [{ type: 'text', text: 'ok' }],
      ...(payload.structuredContent !== undefined ? { structuredContent: payload.structuredContent } : {}),
      ...(payload.isError ? { isError: true } : {}),
    } as AppToolResult;
  }

  public async sendMessage(payload: {
    role?: string;
    content?: Array<{ type?: string; text?: string }>;
  }): Promise<{ isError?: boolean; error?: string }> {
    const text = (payload.content ?? [])
      .map((part) => (part?.type === 'text' && typeof part.text === 'string' ? part.text : ''))
      .join('\n')
      .trim();
    if (!text) return { isError: true, error: '消息内容为空' };
    const res = await this.sendCompanionInput(text);
    return res.ok ? { isError: false } : { isError: true, error: res.error };
  }

  public async sendCompanionInput(text: string): Promise<{ ok: boolean; id?: string; error?: string }> {
    if (!this.encKey) {
      this.handleUnauthorized('请先扫码或输入配对密钥连接电脑。');
      return { ok: false, error: '未配对' };
    }
    const e2e = encryptCompanionJson(this.encKey, { text }, 'send:req');
    const res = await fetchWithTimeout(
      '/api/send',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ e2e }),
      },
      15_000,
    );
    if (res.status === 401) {
      this.handleUnauthorized('登录已失效，请重新配对。');
      return { ok: false, error: '登录已失效，请重新配对' };
    }
    const outer = (await res.json().catch(() => ({}))) as { e2e?: string; error?: string };
    let decoded: { ok?: boolean; id?: string; error?: string } = { error: outer.error };
    if (typeof outer.e2e === 'string') {
      const dec = decryptCompanionJson<typeof decoded>(this.encKey, outer.e2e, 'send:res');
      if (dec) decoded = dec;
    }
    if (!res.ok || !decoded.ok) {
      return { ok: false, error: decoded.error ?? `发送失败 (HTTP ${res.status})` };
    }
    return { ok: true, id: decoded.id };
  }

  public async logout(): Promise<void> {
    clearStoredEncKey();
    this.encKey = null;
    await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => undefined);
    this.handleUnauthorized('已退出登录。');
  }
}
