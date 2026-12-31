import fs from 'node:fs';
import path from 'node:path';

const CONFIG_FILENAME = 'notify-config.json';
const MAX_SENT_KEYS = 64;
const DEFAULT_TIMEOUT_MS = 10_000;

const VALID_PROVIDERS = new Set(['bark', 'ntfy', 'webhook']);
const VALID_TRIGGER_SCOPES = new Set(['companion', 'all']);
const VALID_BARK_LEVELS = new Set(['timeSensitive', 'active', 'passive']);

const BARK_PLACEHOLDERS = new Set([
  '这里改成你自己的推送内容',
  '推送内容',
  'title',
  'body',
  'your_content',
]);

function createDefaultConfig() {
  return {
    enabled: false,
    provider: 'bark',
    endpointUrl: '',
    authToken: '',
    triggerScope: 'companion',
    notifyOnError: true,
    privacyMode: true,
    clickUrlOverride: '',
    barkLevel: 'timeSensitive',
    barkSound: '',
    barkGroup: 'NekoPaper',
  };
}

function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function sanitizeHttpUrl(raw, { stripHash = true } = {}) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`无效的 URL：${trimmed}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('仅支持 http:// 或 https:// 协议的地址。');
  }
  if (stripHash) {
    parsed.hash = '';
  }
  return parsed.toString();
}

export function normalizeBarkEndpointUrl(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`无效的 Bark 推送地址：${trimmed}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Bark 推送地址仅支持 http:// 或 https:// 协议。');
  }
  parsed.hash = '';
  parsed.search = '';
  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length >= 2 && segments[0].toLowerCase() !== 'push') {
    let secondDecoded = segments[1];
    try {
      secondDecoded = decodeURIComponent(segments[1]);
    } catch {
      // keep raw segment
    }
    const normalizedSecond = secondDecoded.trim().toLowerCase();
    if (
      BARK_PLACEHOLDERS.has(secondDecoded.trim()) ||
      BARK_PLACEHOLDERS.has(normalizedSecond) ||
      secondDecoded.includes('这里改成你自己的推送内容')
    ) {
      return `${parsed.origin}/${segments[0]}`;
    }
  }
  const cleanPath = segments.length > 0 ? `/${segments.join('/')}` : '';
  return `${parsed.origin}${cleanPath}`;
}

export function resolveSafeReturnUrl(companionStatus, clickUrlOverride = '') {
  const candidates = [
    clickUrlOverride,
    companionStatus?.lastClientUrl,
    companionStatus?.tunnelUrl,
    Array.isArray(companionStatus?.lanUrls) ? companionStatus.lanUrls[0] : '',
  ];
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'string') continue;
    try {
      const clean = sanitizeHttpUrl(candidate, { stripHash: true });
      if (clean) return clean;
    } catch {
      // ignore invalid candidate and fall through
    }
  }
  return '';
}

export function encodeRfc2047Header(text) {
  const str = String(text ?? '');
  if (/^[\x20-\x7E]*$/.test(str)) return str;
  return `=?UTF-8?B?${Buffer.from(str, 'utf8').toString('base64')}?=`;
}

export function sanitizeExcerpt(raw, maxLen = 60) {
  let text = String(raw ?? '');
  text = text
    .replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, '')
    .replace(/<thinking\b[^>]*>[\s\S]*?<\/thinking>/gi, '')
    .replace(/<update\b[^>]*>[\s\S]*?<\/update>/gi, '')
    .replace(/<updatevariable\b[^>]*>[\s\S]*?<\/updatevariable>/gi, '')
    .replace(/<memory_summary\b[^>]*>[\s\S]*?<\/memory_summary>/gi, '')
    .replace(/<wave_options\b[^>]*>[\s\S]*?<\/wave_options>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';
  const chars = Array.from(text);
  if (chars.length <= maxLen) return text;
  return `${chars.slice(0, maxLen).join('')}…`;
}

export class MobileNotifier {
  constructor({ dataDir, fetchImpl = globalThis.fetch } = {}) {
    if (!dataDir) {
      throw new Error('MobileNotifier requires dataDir.');
    }
    this.dataDir = path.resolve(dataDir);
    this.configPath = path.join(this.dataDir, CONFIG_FILENAME);
    this.fetchImpl = fetchImpl;
    this.config = this._loadConfig();
    this.sentKeys = new Set();
    this.lastSentAt = null;
    this.lastError = null;
    this.lastResult = null;
  }

  _loadConfig() {
    const def = createDefaultConfig();
    if (!fs.existsSync(this.configPath)) return def;
    try {
      const raw = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
      if (!raw || typeof raw !== 'object') return def;
      const provider = VALID_PROVIDERS.has(raw.provider) ? raw.provider : def.provider;
      const triggerScope = VALID_TRIGGER_SCOPES.has(raw.triggerScope) ? raw.triggerScope : def.triggerScope;
      const barkLevel = VALID_BARK_LEVELS.has(raw.barkLevel) ? raw.barkLevel : def.barkLevel;
      return {
        ...def,
        enabled: Boolean(raw.enabled),
        provider,
        endpointUrl: typeof raw.endpointUrl === 'string' ? raw.endpointUrl : '',
        authToken: typeof raw.authToken === 'string' ? raw.authToken : '',
        triggerScope,
        notifyOnError: raw.notifyOnError !== false,
        privacyMode: raw.privacyMode !== false,
        clickUrlOverride: typeof raw.clickUrlOverride === 'string' ? raw.clickUrlOverride : '',
        barkLevel,
        barkSound: typeof raw.barkSound === 'string' ? raw.barkSound : '',
        barkGroup: typeof raw.barkGroup === 'string' && raw.barkGroup.trim() ? raw.barkGroup.trim() : def.barkGroup,
      };
    } catch {
      return def;
    }
  }

  _saveConfig() {
    writeJsonAtomic(this.configPath, this.config);
  }

  _recordSentKey(key) {
    if (!key) return true;
    if (this.sentKeys.has(key)) return false;
    this.sentKeys.add(key);
    if (this.sentKeys.size > MAX_SENT_KEYS) {
      const first = this.sentKeys.values().next().value;
      if (first !== undefined) this.sentKeys.delete(first);
    }
    return true;
  }

  getConfig() {
    return { ...this.config };
  }

  getClientConfig(companionStatus = null) {
    const cfg = this.config;
    return {
      enabled: Boolean(cfg.enabled),
      provider: cfg.provider,
      endpointUrl: cfg.endpointUrl,
      hasAuthToken: Boolean(cfg.authToken),
      triggerScope: cfg.triggerScope,
      notifyOnError: Boolean(cfg.notifyOnError),
      privacyMode: Boolean(cfg.privacyMode),
      clickUrlOverride: cfg.clickUrlOverride,
      autoReturnUrl: resolveSafeReturnUrl(companionStatus, ''),
      barkLevel: cfg.barkLevel,
      barkSound: cfg.barkSound,
      barkGroup: cfg.barkGroup,
      lastSentAt: this.lastSentAt,
      lastError: this.lastError,
      lastResult: this.lastResult,
    };
  }

  updateConfig(patch = {}) {
    if (!patch || typeof patch !== 'object') {
      throw new Error('无效的推送配置参数。');
    }
    const next = { ...this.config };

    if (patch.provider !== undefined) {
      const p = String(patch.provider).trim();
      if (!VALID_PROVIDERS.has(p)) {
        throw new Error(`不支持的推送通道：${p}`);
      }
      next.provider = p;
    }

    if (patch.enabled !== undefined) {
      next.enabled = Boolean(patch.enabled);
    }

    if (patch.triggerScope !== undefined) {
      const s = String(patch.triggerScope).trim();
      if (!VALID_TRIGGER_SCOPES.has(s)) {
        throw new Error(`不支持的触发范围：${s}`);
      }
      next.triggerScope = s;
    }

    if (patch.notifyOnError !== undefined) {
      next.notifyOnError = Boolean(patch.notifyOnError);
    }

    if (patch.privacyMode !== undefined) {
      next.privacyMode = Boolean(patch.privacyMode);
    }

    if (patch.barkLevel !== undefined) {
      const lvl = String(patch.barkLevel).trim();
      if (!VALID_BARK_LEVELS.has(lvl)) {
        throw new Error(`不支持的 Bark 提醒级别：${lvl}`);
      }
      next.barkLevel = lvl;
    }

    if (patch.barkSound !== undefined) {
      next.barkSound = String(patch.barkSound ?? '').trim().slice(0, 64);
    }

    if (patch.barkGroup !== undefined) {
      const grp = String(patch.barkGroup ?? '').trim().slice(0, 64);
      next.barkGroup = grp || 'NekoPaper';
    }

    if (patch.endpointUrl !== undefined) {
      const rawUrl = String(patch.endpointUrl ?? '').trim();
      if (!rawUrl) {
        next.endpointUrl = '';
      } else if (next.provider === 'bark') {
        next.endpointUrl = normalizeBarkEndpointUrl(rawUrl);
      } else {
        next.endpointUrl = sanitizeHttpUrl(rawUrl, { stripHash: true });
      }
    } else if (patch.provider === 'bark' && next.endpointUrl) {
      next.endpointUrl = normalizeBarkEndpointUrl(next.endpointUrl);
    }

    if (patch.clickUrlOverride !== undefined) {
      const rawClick = String(patch.clickUrlOverride ?? '').trim();
      next.clickUrlOverride = rawClick ? sanitizeHttpUrl(rawClick, { stripHash: true }) : '';
    }

    if (patch.clearAuthToken === true) {
      next.authToken = '';
    } else if (typeof patch.authToken === 'string' && patch.authToken.trim()) {
      next.authToken = patch.authToken.trim();
    }

    this.config = next;
    this._saveConfig();
    return this.getConfig();
  }

  shouldNotify({ trigger, isError = false } = {}) {
    const cfg = this.config;
    if (!cfg.enabled || !cfg.endpointUrl) return false;
    if (isError && !cfg.notifyOnError) return false;
    if (cfg.triggerScope === 'companion' && trigger !== 'companion') return false;
    return true;
  }

  async sendNotification({
    title,
    body,
    eventType = 'turn_completed',
    cardName = null,
    floorIndex = null,
    trigger = null,
    clickUrl = '',
    timeoutMs = DEFAULT_TIMEOUT_MS,
  }) {
    const cfg = this.config;
    if (!cfg.endpointUrl) {
      const res = { ok: false, status: 0, provider: cfg.provider, error: '尚未填写推送地址（URL）。', clickUrl };
      this.lastError = res.error;
      this.lastResult = { ok: false, status: 0, provider: cfg.provider };
      return res;
    }

    const safeTitle = String(title || 'NekoPaper');
    const safeBody = String(body || '');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();

    try {
      let headers = {};
      let payload;

      if (cfg.provider === 'bark') {
        headers = { 'Content-Type': 'application/json; charset=utf-8' };
        if (cfg.authToken) headers.Authorization = `Bearer ${cfg.authToken}`;
        const barkBody = {
          title: safeTitle,
          body: safeBody,
          group: cfg.barkGroup || 'NekoPaper',
          level: cfg.barkLevel || 'timeSensitive',
          ...(cfg.barkSound ? { sound: cfg.barkSound } : {}),
          ...(clickUrl ? { url: clickUrl } : {}),
        };
        payload = JSON.stringify(barkBody);
      } else if (cfg.provider === 'ntfy') {
        headers = {
          'Content-Type': 'text/plain; charset=utf-8',
          Title: encodeRfc2047Header(safeTitle),
          Priority: eventType === 'turn_error' ? 'high' : 'default',
          Tags: eventType === 'turn_error' ? 'warning' : 'book',
          ...(clickUrl ? { Click: clickUrl } : {}),
          ...(cfg.authToken ? { Authorization: `Bearer ${cfg.authToken}` } : {}),
        };
        payload = safeBody;
      } else {
        headers = { 'Content-Type': 'application/json; charset=utf-8' };
        if (cfg.authToken) headers.Authorization = `Bearer ${cfg.authToken}`;
        payload = JSON.stringify({
          event: eventType,
          app: 'NekoPaper',
          title: safeTitle,
          body: safeBody,
          text: `${safeTitle}\n${safeBody}`,
          content: `${safeTitle}\n${safeBody}`,
          cardName: cardName || null,
          floorIndex: floorIndex ?? null,
          trigger: trigger || null,
          clickUrl: clickUrl || null,
          timestamp: new Date().toISOString(),
        });
      }

      const response = await this.fetchImpl(cfg.endpointUrl, {
        method: 'POST',
        headers,
        body: payload,
        signal: controller.signal,
      });

      const status = response.status;
      if (response.ok) {
        this.lastSentAt = new Date().toISOString();
        this.lastError = null;
        this.lastResult = { ok: true, status, provider: cfg.provider };
        return { ok: true, status, provider: cfg.provider, error: null, clickUrl };
      }

      let snippet = '';
      try {
        snippet = (await response.text()).replace(/\s+/g, ' ').trim().slice(0, 140);
      } catch {
        // ignore body read errors
      }
      const errMsg = `推送服务返回 HTTP ${status}${snippet ? `：${snippet}` : ''}`;
      this.lastError = errMsg;
      this.lastResult = { ok: false, status, provider: cfg.provider };
      return { ok: false, status, provider: cfg.provider, error: errMsg, clickUrl };
    } catch (err) {
      const msg =
        err && err.name === 'AbortError'
          ? `推送请求超时（>${Math.round(timeoutMs / 1000)}s）`
          : `推送请求失败：${err instanceof Error ? err.message : String(err)}`;
      this.lastError = msg;
      this.lastResult = { ok: false, status: 0, provider: cfg.provider };
      return { ok: false, status: 0, provider: cfg.provider, error: msg, clickUrl };
    } finally {
      clearTimeout(timer);
    }
  }

  async notifyTurnCompleted({
    turnNonce,
    trigger,
    mode = 'rp',
    cardName = null,
    floorIndex = null,
    narrative = '',
    companionStatus = null,
  } = {}) {
    if (!this.shouldNotify({ trigger, isError: false })) {
      return { ok: false, skipped: true };
    }
    const dedupeKey = turnNonce ? `${turnNonce}:completed` : '';
    if (dedupeKey && !this._recordSentKey(dedupeKey)) {
      return { ok: false, skipped: true, duplicate: true };
    }

    const title = cardName ? `NekoPaper · ${cardName}` : 'NekoPaper';
    let body;
    if (mode === 'ooc') {
      body = 'OOC 回复已收到，点击返回查看。';
    } else if (this.config.privacyMode) {
      body = floorIndex ? `第 #${floorIndex} 楼已生成完成，点击返回阅读。` : '本轮正文已生成完成，点击返回阅读。';
    } else {
      const excerpt = sanitizeExcerpt(narrative, 60);
      const prefix = floorIndex ? `第 #${floorIndex} 楼已生成` : '本轮已生成';
      body = excerpt ? `${prefix}：${excerpt}` : `${prefix}，点击返回阅读。`;
    }

    const clickUrl = resolveSafeReturnUrl(companionStatus, this.config.clickUrlOverride);
    return this.sendNotification({
      title,
      body,
      eventType: 'turn_completed',
      cardName,
      floorIndex,
      trigger,
      clickUrl,
    });
  }

  async notifyTurnError({
    turnNonce,
    trigger,
    reason = '本轮生成遇到异常',
    cardName = null,
    companionStatus = null,
  } = {}) {
    if (!this.shouldNotify({ trigger, isError: true })) {
      return { ok: false, skipped: true };
    }
    const dedupeKey = turnNonce ? `${turnNonce}:error` : '';
    if (dedupeKey && !this._recordSentKey(dedupeKey)) {
      return { ok: false, skipped: true, duplicate: true };
    }

    const title = cardName ? `NekoPaper 提醒 · ${cardName}` : 'NekoPaper 提醒';
    const body = `${String(reason || '本轮生成遇到异常').trim().slice(0, 120)}，请返回查看。`;
    const clickUrl = resolveSafeReturnUrl(companionStatus, this.config.clickUrlOverride);
    return this.sendNotification({
      title,
      body,
      eventType: 'turn_error',
      cardName,
      trigger,
      clickUrl,
    });
  }

  async sendTest({ companionStatus = null } = {}) {
    const clickUrl = resolveSafeReturnUrl(companionStatus, this.config.clickUrlOverride);
    return this.sendNotification({
      title: 'NekoPaper 测试通知',
      body: '手机后台推送已连通！之后发送消息可切去其他 App，写完将弹窗提醒。',
      eventType: 'test',
      trigger: 'test',
      clickUrl,
    });
  }
}
