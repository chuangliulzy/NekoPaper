'use strict';

const els = {
  statusPill: document.getElementById('statusPill'),
  statusText: document.getElementById('statusText'),
  portInput: document.getElementById('portInput'),
  tokenInput: document.getElementById('tokenInput'),
  toggleTokenBtn: document.getElementById('toggleTokenBtn'),
  connectBtn: document.getElementById('connectBtn'),
  saveBtn: document.getElementById('saveBtn'),
  probeBtn: document.getElementById('probeBtn'),
  importBtn: document.getElementById('importBtn'),
  testBtn: document.getElementById('testBtn'),
  tabInfo: document.getElementById('tabInfo'),
  pollInfo: document.getElementById('pollInfo'),
  alertCard: document.getElementById('alertCard'),
  alertTitle: document.getElementById('alertTitle'),
  alertBody: document.getElementById('alertBody'),
  clearLogBtn: document.getElementById('clearLogBtn'),
  logOutput: document.getElementById('logOutput')
};

let currentConfig = { port: 19876, token: '', enabled: false };
let refreshTimer = null;

const STATUS_LABELS = {
  disconnected: '未连接',
  connecting: '连接中...',
  connected: '已连接',
  auth_error: '鉴权异常',
  error: '连接断开'
};

function sendBg(payload) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(payload, (response) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message });
        return;
      }
      resolve(response || { ok: false, error: 'empty_response' });
    });
  });
}

function formatTime(iso) {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString('zh-CN', { hour12: false });
  } catch {
    return '—';
  }
}

function setLog(text) {
  els.logOutput.textContent = text;
}

function renderState(config, state) {
  currentConfig = config || currentConfig;

  const status = state?.status || 'disconnected';
  els.statusPill.dataset.state = status;
  els.statusText.textContent = STATUS_LABELS[status] || status;

  if (config?.enabled) {
    els.connectBtn.textContent = '断开连接';
    els.connectBtn.classList.add('is-connected');
  } else {
    els.connectBtn.textContent = '连接';
    els.connectBtn.classList.remove('is-connected');
  }

  if (state?.activeTabId) {
    els.tabInfo.textContent = `Gemini 标签页：已就绪 (#${state.activeTabId})`;
  } else {
    els.tabInfo.textContent = 'Gemini 标签页：未打开';
  }

  els.pollInfo.textContent = `轮询：${formatTime(state?.lastPollAt)}`;

  if (state?.lastAlert) {
    els.alertCard.classList.remove('hidden');
    els.alertCard.classList.toggle('is-error', state.lastAlert.kind === 'auth_or_check_required');
    els.alertTitle.textContent = state.lastAlert.title || '提示';
    els.alertBody.textContent = state.lastAlert.body || '';
  } else if (state?.lastError) {
    els.alertCard.classList.remove('hidden');
    els.alertCard.classList.add('is-error');
    els.alertTitle.textContent = '连接提示';
    els.alertBody.textContent = state.lastError;
  } else {
    els.alertCard.classList.add('hidden');
  }
}

async function refresh(syncInputs = false) {
  const res = await sendBg({ type: 'get_state' });
  if (!res.ok) return;
  if (syncInputs) {
    els.portInput.value = String(res.config.port ?? 19876);
    els.tokenInput.value = res.config.token || '';
  }
  renderState(res.config, res.state);
}

function readFormConfig() {
  const port = Number(els.portInput.value);
  const token = els.tokenInput.value.trim();
  return { port, token };
}

function validatePort(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    setLog('端口无效：请输入 1 到 65535 之间的整数（默认 19876）。');
    return false;
  }
  return true;
}

async function withBusy(btn, fn) {
  btn.disabled = true;
  try {
    await fn();
  } finally {
    btn.disabled = false;
  }
}

els.toggleTokenBtn.addEventListener('click', () => {
  const isPwd = els.tokenInput.type === 'password';
  els.tokenInput.type = isPwd ? 'text' : 'password';
  els.toggleTokenBtn.textContent = isPwd ? '隐藏' : '显示';
});

els.saveBtn.addEventListener('click', () =>
  withBusy(els.saveBtn, async () => {
    const { port, token } = readFormConfig();
    if (!validatePort(port)) return;
    const res = await sendBg({ type: 'save_config', port, token });
    if (res.ok) {
      renderState(res.config, res.state);
      setLog(`配置已保存：127.0.0.1:${res.config.port}（Token ${token ? '已设置' : '为空'}）。`);
    } else {
      setLog(`保存失败：${res.error || 'unknown_error'}`);
    }
  })
);

els.connectBtn.addEventListener('click', () =>
  withBusy(els.connectBtn, async () => {
    if (currentConfig.enabled) {
      const res = await sendBg({ type: 'disconnect' });
      renderState(res.config, res.state);
      setLog('已断开与本地 Mode C Daemon 的轮询连接。');
      return;
    }

    const { port, token } = readFormConfig();
    if (!validatePort(port)) return;
    if (!token) {
      setLog('请先输入启动台打印的 Bearer Token。');
      return;
    }
    const res = await sendBg({ type: 'connect', port, token });
    if (res.ok) {
      renderState(res.config, res.state);
      setLog(`正在连接 http://127.0.0.1:${port}/api/ext/poll ...`);
      setTimeout(() => void refresh(false), 600);
    } else {
      renderState(currentConfig, res.state);
      setLog(`连接失败：${res.error || 'unknown_error'}`);
    }
  })
);

els.probeBtn.addEventListener('click', () =>
  withBusy(els.probeBtn, async () => {
    setLog('正在探测 Gemini 网页 DOM 选择器...');
    const res = await sendBg({ type: 'probe_dom' });
    if (!res.ok) {
      setLog(`探测失败：${res.message || res.error || 'unknown_error'}`);
      return;
    }
    const el = res.elements || {};
    const cnt = res.counts || {};
    const lines = [
      `探测器版本: ${res.selectorVersion || '—'}`,
      `输入框: ${el.editor ? 'OK' : '未找到'}`,
      `发送按钮: ${el.sendButton ? (el.sendButtonEnabled ? 'OK (可用)' : '找到 (当前禁用)') : '未找到'}`,
      `停止按钮: ${el.stopButton ? '可见 (生成中)' : '空闲'}`,
      `新对话按钮: ${el.newChatButton ? 'OK' : '未找到'}`,
      `复制按钮: ${el.copyButton ? 'OK' : '未找到 (有回复后出现)'}`,
      `消息计数: 用户 ${cnt.userMessages ?? 0} / 回复 ${cnt.responses ?? 0}`,
      `验证/异常横幅: ${res.authOrCheck?.triggered ? `警告 (${res.authOrCheck.reason})` : '无'}`
    ];
    setLog(lines.join('\n'));
  })
);

els.importBtn.addEventListener('click', () =>
  withBusy(els.importBtn, async () => {
    setLog('正在提取最新一条 Gemini 回复并回传至 Daemon...');
    const res = await sendBg({ type: 'import_latest_reply' });
    if (!res.ok) {
      setLog(`导入失败：${res.message || res.error || 'unknown_error'}`);
      return;
    }
    const preview = (res.replyText || '').slice(0, 140).replace(/\n+/g, ' ');
    const lines = [
      `提取成功: ${res.replyText?.length ?? 0} 字符 (共 ${res.responseCount ?? 0} 条回复)`,
      `回传 Daemon: ${res.forwarded ? 'OK' : `失败 (${res.forwardError || '未连接'})`}`,
      `预览: ${preview}${(res.replyText?.length ?? 0) > 140 ? '...' : ''}`
    ];
    setLog(lines.join('\n'));
  })
);

els.testBtn.addEventListener('click', () =>
  withBusy(els.testBtn, async () => {
    setLog('正在执行连通检查 (DOM + Daemon)...');
    const res = await sendBg({ type: 'send_test_check' });
    const lines = [
      `Gemini 页面: ${res.dom?.ok ? 'OK' : `异常 (${res.dom?.message || res.dom?.error || 'fail'})`}`,
      `输入框就绪: ${res.dom?.editorFound ? '是' : '否'}`,
      `Daemon /api/ext/event: ${res.daemon?.ok ? 'OK' : `异常 (${res.daemon?.error || 'fail'})`}`
    ];
    setLog(lines.join('\n'));
  })
);

els.clearLogBtn.addEventListener('click', () => {
  setLog('日志已清空。');
});

void refresh(true);
refreshTimer = setInterval(() => void refresh(false), 2000);
window.addEventListener('unload', () => {
  if (refreshTimer) clearInterval(refreshTimer);
});
