'use strict';

const EXT_VERSION = '0.1.0';
const KEEPALIVE_ALARM = 'tavern-mode-c-keepalive';
const DEFAULT_CONFIG = {
  port: 19876,
  token: '',
  enabled: false
};

const BASE_POLL_MS = 1200;
const MAX_BACKOFF_MS = 15000;
const GEMINI_URL_PATTERN = 'https://gemini.google.com/*';

let runtimeState = {
  status: 'disconnected', // disconnected | connecting | connected | auth_error | error
  lastError: '',
  lastAlert: null,
  lastPollAt: null,
  lastEventAt: null,
  backoffMs: BASE_POLL_MS,
  consecutiveFailures: 0,
  activeTabId: null,
  activeTabUrl: ''
};

let pollTimer = null;
let pollInFlight = false;

function clampPort(raw) {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) return DEFAULT_CONFIG.port;
  return n;
}

async function getConfig() {
  const stored = await chrome.storage.local.get(['port', 'token', 'enabled']);
  return {
    port: clampPort(stored.port ?? DEFAULT_CONFIG.port),
    token: typeof stored.token === 'string' ? stored.token.trim() : '',
    enabled: Boolean(stored.enabled)
  };
}

async function saveConfig(patch) {
  const current = await getConfig();
  const next = {
    port: patch.port !== undefined ? clampPort(patch.port) : current.port,
    token: patch.token !== undefined ? String(patch.token).trim() : current.token,
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : current.enabled
  };
  await chrome.storage.local.set(next);
  return next;
}

async function persistState(patch = {}) {
  runtimeState = { ...runtimeState, ...patch };
  await chrome.storage.local.set({ runtimeState });
  return runtimeState;
}

async function restoreState() {
  const data = await chrome.storage.local.get(['runtimeState']);
  if (data.runtimeState && typeof data.runtimeState === 'object') {
    runtimeState = { ...runtimeState, ...data.runtimeState };
  }
}

function daemonUrl(port, path) {
  return `http://127.0.0.1:${clampPort(port)}${path}`;
}

function authHeaders(token, extra = {}) {
  const headers = {
    'X-Tavern-Ext-Version': EXT_VERSION,
    ...extra
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
}

async function findGeminiTab() {
  try {
    const activeTabs = await chrome.tabs.query({
      url: GEMINI_URL_PATTERN,
      active: true,
      lastFocusedWindow: true
    });
    if (activeTabs.length > 0) return activeTabs[0];

    const anyActive = await chrome.tabs.query({ url: GEMINI_URL_PATTERN, active: true });
    if (anyActive.length > 0) return anyActive[0];

    const allTabs = await chrome.tabs.query({ url: GEMINI_URL_PATTERN });
    return allTabs.length > 0 ? allTabs[0] : null;
  } catch {
    return null;
  }
}

async function sendToGeminiTab(message) {
  const tab = await findGeminiTab();
  if (!tab || typeof tab.id !== 'number') {
    await persistState({ activeTabId: null, activeTabUrl: '' });
    return {
      ok: false,
      error: 'no_gemini_tab',
      message: '未找到打开的 https://gemini.google.com/ 标签页。'
    };
  }

  await persistState({ activeTabId: tab.id, activeTabUrl: tab.url || '' });

  try {
    const response = await chrome.tabs.sendMessage(tab.id, message);
    return {
      ok: Boolean(response?.ok),
      tabId: tab.id,
      tabUrl: tab.url || '',
      ...response
    };
  } catch (err) {
    const text = String(err?.message || err);
    if (text.includes('Receiving end does not exist') || text.includes('Could not establish connection')) {
      return {
        ok: false,
        error: 'content_script_missing',
        tabId: tab.id,
        tabUrl: tab.url || '',
        message: 'Gemini 标签页尚未加载扩展脚本，请刷新该页面后重试。'
      };
    }
    return { ok: false, error: 'tab_message_failed', message: text, tabId: tab.id };
  }
}

async function postEventToDaemon(event, payload = {}, explicitConfig = null) {
  const config = explicitConfig || (await getConfig());
  if (!config.token) {
    return { ok: false, error: 'missing_token' };
  }

  const body = {
    event,
    source: 'web_ext',
    extVersion: EXT_VERSION,
    timestamp: new Date().toISOString(),
    ...payload
  };

  try {
    const res = await fetch(daemonUrl(config.port, '/api/ext/event'), {
      method: 'POST',
      headers: authHeaders(config.token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(body)
    });

    if (res.status === 401 || res.status === 403) {
      await persistState({
        status: 'auth_error',
        lastError: `鉴权失败 (HTTP ${res.status})，请检查 Bearer Token。`
      });
      return { ok: false, status: res.status, error: 'auth_error' };
    }

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return { ok: false, status: res.status, error: text || `HTTP ${res.status}` };
    }

    await persistState({ lastEventAt: new Date().toISOString() });
    const data = await res.json().catch(() => ({ ok: true }));
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

function normalizeCommand(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const cmd = raw.command || raw.type || raw.action || raw.cmd;
  if (!cmd || typeof cmd !== 'string') return null;
  const payload = raw.payload && typeof raw.payload === 'object' ? raw.payload : {};
  return {
    id: raw.id || raw.commandId || payload.commandId || null,
    type: cmd,
    turnNonce: raw.turnNonce || payload.turnNonce || null,
    text: raw.text ?? payload.text ?? raw.prompt ?? payload.prompt ?? '',
    prompt: raw.prompt ?? payload.prompt ?? raw.text ?? payload.text ?? '',
    timeoutMs: raw.timeoutMs ?? payload.timeoutMs,
    selectors: raw.selectors ?? payload.selectors ?? null,
    emit: raw.emit ?? payload.emit ?? false
  };
}

async function dispatchDaemonCommand(rawCommand, config) {
  const cmd = normalizeCommand(rawCommand);
  if (!cmd) return;

  const result = await sendToGeminiTab({
    command: cmd.type,
    commandId: cmd.id,
    turnNonce: cmd.turnNonce,
    prompt: cmd.prompt,
    text: cmd.text,
    timeoutMs: cmd.timeoutMs,
    selectors: cmd.selectors,
    emit: cmd.emit
  });

  if (result.ok) {
    await postEventToDaemon(
      'command_result',
      {
        commandId: cmd.id,
        command: cmd.type,
        turnNonce: cmd.turnNonce,
        result
      },
      config
    );
  } else {
    await postEventToDaemon(
      'command_error',
      {
        commandId: cmd.id,
        command: cmd.type,
        turnNonce: cmd.turnNonce,
        error: result.error || 'command_failed',
        message: result.message || result.error || 'command_failed',
        result
      },
      config
    );
  }
}

function scheduleNextPoll(ms) {
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
  pollTimer = setTimeout(() => {
    void pollOnce();
  }, ms);
}

function ensureAlarm() {
  try {
    chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.5 });
  } catch {
    try {
      chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 1 });
    } catch {
      // Ignore if alarms unavailable.
    }
  }
}

function clearAlarm() {
  try {
    chrome.alarms.clear(KEEPALIVE_ALARM);
  } catch {
    // Ignore.
  }
}

async function pollOnce() {
  if (pollInFlight) return;
  const config = await getConfig();
  if (!config.enabled) {
    await persistState({ status: 'disconnected', backoffMs: BASE_POLL_MS, consecutiveFailures: 0 });
    return;
  }
  if (!config.token) {
    await persistState({ status: 'auth_error', lastError: '请填写 Bearer Token 后再连接。' });
    return;
  }

  pollInFlight = true;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    let res;
    try {
      res = await fetch(daemonUrl(config.port, '/api/ext/poll'), {
        method: 'GET',
        headers: authHeaders(config.token),
        signal: controller.signal,
        cache: 'no-store'
      });
    } finally {
      clearTimeout(timer);
    }

    if (res.status === 401 || res.status === 403) {
      await persistState({
        status: 'auth_error',
        lastError: `Daemon 拒绝访问 (HTTP ${res.status})，请检查 Bearer Token。`,
        consecutiveFailures: runtimeState.consecutiveFailures + 1,
        backoffMs: MAX_BACKOFF_MS
      });
      scheduleNextPoll(MAX_BACKOFF_MS);
      return;
    }

    if (!res.ok && res.status !== 204) {
      throw new Error(`HTTP ${res.status}`);
    }

    const tab = await findGeminiTab();
    await persistState({
      status: 'connected',
      lastError: '',
      lastPollAt: new Date().toISOString(),
      consecutiveFailures: 0,
      backoffMs: BASE_POLL_MS,
      activeTabId: tab?.id ?? null,
      activeTabUrl: tab?.url || ''
    });

    if (res.status !== 204) {
      const data = await res.json().catch(() => null);
      if (data) {
        const list = [];
        if (Array.isArray(data.commands)) list.push(...data.commands);
        else if (data.command) list.push(data.command);
        else if (data.type || data.action || data.cmd) list.push(data);

        for (const cmd of list) {
          await dispatchDaemonCommand(cmd, config);
        }
      }
    }

    scheduleNextPoll(BASE_POLL_MS);
  } catch (err) {
    const failures = runtimeState.consecutiveFailures + 1;
    const nextBackoff = Math.min(MAX_BACKOFF_MS, BASE_POLL_MS * Math.pow(2, Math.min(failures, 4)));
    await persistState({
      status: 'error',
      lastError: `无法连接 127.0.0.1:${config.port} (${String(err?.message || err)})`,
      consecutiveFailures: failures,
      backoffMs: nextBackoff
    });
    scheduleNextPoll(nextBackoff);
  } finally {
    pollInFlight = false;
  }
}

async function startPolling() {
  ensureAlarm();
  await persistState({ status: 'connecting', lastError: '', backoffMs: BASE_POLL_MS, consecutiveFailures: 0 });
  void pollOnce();
}

async function stopPolling() {
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
  clearAlarm();
  await persistState({ status: 'disconnected', lastError: '', backoffMs: BASE_POLL_MS, consecutiveFailures: 0 });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === KEEPALIVE_ALARM) {
    void pollOnce();
  }
});

chrome.runtime.onInstalled.addListener(async () => {
  await restoreState();
  const config = await getConfig();
  if (config.enabled) {
    ensureAlarm();
    void pollOnce();
  }
});

chrome.runtime.onStartup.addListener(async () => {
  await restoreState();
  const config = await getConfig();
  if (config.enabled) {
    ensureAlarm();
    void pollOnce();
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== 'object') return false;

  const handle = async () => {
    if (message.type === 'ext_event') {
      const event = message.event || 'unknown';
      const payload = {
        ...(message.payload || {}),
        tabId: sender?.tab?.id ?? null,
        tabUrl: sender?.tab?.url || ''
      };

      if (event === 'auth_or_check_required') {
        await persistState({
          lastAlert: {
            kind: 'auth_or_check_required',
            title: '需要人工验证或登录',
            body: payload.detail || payload.reason || 'Gemini 页面出现登录、验证码或异常提示，已立即停止自动操作。',
            at: new Date().toISOString()
          }
        });
      } else if (event === 'desync') {
        await persistState({
          lastAlert: {
            kind: 'desync',
            title: '检测到页面绕过操作（Desync）',
            body: `Gemini 网页内新增了 ${payload.currentCount - payload.previousCount} 条用户消息，请核对是否需要导入或开新窗。`,
            at: new Date().toISOString()
          }
        });
      }

      return postEventToDaemon(event, payload);
    }

    switch (message.type) {
      case 'get_state': {
        await restoreState();
        const config = await getConfig();
        const tab = await findGeminiTab();
        return {
          ok: true,
          config,
          state: {
            ...runtimeState,
            activeTabId: tab?.id ?? null,
            activeTabUrl: tab?.url || ''
          }
        };
      }
      case 'save_config': {
        const config = await saveConfig({ port: message.port, token: message.token });
        return { ok: true, config, state: runtimeState };
      }
      case 'connect': {
        const config = await saveConfig({
          port: message.port,
          token: message.token,
          enabled: true
        });
        if (!config.token) {
          await saveConfig({ enabled: false });
          await persistState({ status: 'auth_error', lastError: '请先填写 Bearer Token。' });
          return { ok: false, error: 'missing_token', state: runtimeState };
        }
        await persistState({ lastAlert: null });
        await startPolling();
        return { ok: true, config, state: runtimeState };
      }
      case 'disconnect': {
        const config = await saveConfig({ enabled: false });
        await stopPolling();
        return { ok: true, config, state: runtimeState };
      }
      case 'probe_dom': {
        return sendToGeminiTab({ command: 'probe' });
      }
      case 'import_latest_reply': {
        const res = await sendToGeminiTab({ command: 'get_latest_reply', emit: false });
        if (!res.ok) return res;
        const postRes = await postEventToDaemon('latest_reply', {
          source: 'manual_import',
          replyText: res.replyText,
          rawText: res.rawText,
          responseCount: res.responseCount,
          tabId: res.tabId,
          tabUrl: res.tabUrl
        });
        return { ...res, forwarded: postRes.ok, forwardError: postRes.ok ? null : postRes.error };
      }
      case 'send_test_check': {
        const config = await getConfig();
        const tabRes = await sendToGeminiTab({ command: 'test_check' });
        const pingRes = await postEventToDaemon(
          'test_check',
          {
            dom: tabRes
          },
          config
        );
        return {
          ok: tabRes.ok && pingRes.ok,
          dom: tabRes,
          daemon: pingRes
        };
      }
      default:
        return { ok: false, error: `unknown_message:${String(message.type)}` };
    }
  };

  handle()
    .then((res) => sendResponse(res))
    .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));

  return true;
});

void restoreState().then(async () => {
  const config = await getConfig();
  if (config.enabled) {
    ensureAlarm();
    void pollOnce();
  }
});
