/*!
 * NekoPaper · Mode C Companion Shim & Overlay UI (V2)
 * Zero-build-step vanilla ES script injected at serve-time over NekoPaper
 * dist/ui/index.html (or loaded by mode-c-standalone.html).
 * Standalone UI & runtime.
 */
(function () {
  'use strict';

  if (window.__TAVERN_MODE_C_LOADED__) return;
  window.__TAVERN_MODE_C_LOADED__ = true;

  var TOKEN_STORAGE_KEY = 'mc_bearer_token_v1';
  var CHECKLIST_STORAGE_KEY = 'mc_onboarding_steps_v1';
  var SKILL_PREFS_STORAGE_KEY = 'mc_skill_export_prefs_v1';
  var GEMINI_SKILLS_URL = 'https://gemini.google.com/customize/skills';

  var PIPELINE_LABELS = {
    idle: '就绪',
    preparing: '准备中',
    writing: '写入中',
    writing_file: '写入中',
    focusing: '发送中',
    dispatching: '发送中',
    waiting_reply: '生成中',
    reading_reply: '同步中',
    committing: '保存中',
    done: '已同步',
    canceled: '已取消',
    error: '出错',
  };

  var ACTIVE_STAGES = {
    preparing: true,
    writing: true,
    writing_file: true,
    focusing: true,
    dispatching: true,
    waiting_reply: true,
    reading_reply: true,
    committing: true,
  };

  var TRANSPORT_OPTIONS = [
    { id: 'desktop_folder', label: '桌面端文件夹（当前使用）', desc: '读写 relay-folder，并自动触发 @tavern-rp-writer' },
    { id: 'manual', label: '纯手动兜底', desc: '复制提示词 + 手动粘贴或拖入回复' },
  ];

  var DOCK_OPTIONS = [
    { action: 'dock', label: '磁性贴靠' },
    { action: 'free', label: '自由窗' },
  ];

  var ONBOARDING_STEPS = [
    { id: 'skill', label: '1. 在「Skill」导出文件夹（推荐）或单文件 SKILL.md，拖入 Gemini 启用' },
    { id: 'transport', label: '2. 在「传输」选择运行通道（手动兜底 / 桌面端 UIA / 网页端 MV3）' },
    { id: 'folder', label: '3.（仅桌面端可选）如需文件协议，挂载非云盘目录并同步勾选协议块' },
    { id: 'window', label: '4. 在「停靠」列出窗口绑定 Gemini 主窗，并执行下方 UIA 控件探测' },
    { id: 'first_turn', label: '5. 发送首轮 RP 演绎，确认回复回读、MVU 提交与备份快照正常' },
  ];

  var HOTKEY_WARNINGS = [
    { key: 'Alt+Space', note: 'Gemini 快捷浮窗 / 系统菜单热键，浮窗会被自动排除在停靠列表外' },
    { key: 'Alt+G', note: 'Gemini 迷你对话热键，请勿将迷你窗当作主对话窗口绑定' },
    { key: 'Alt+Shift+G', note: '常见全局唤醒组合，若发生抢焦请在系统或 Gemini 设置中调整' },
  ];

  var AGY_STALE_PATTERNS = [
    'addedResourceOrigins',
    'AGY 子智能体',
    'plugin_data/tavern-in-agy',
    'sidecars/im-bridge/sidecar.json',
  ];

  // ---------------- Bootstrap & Token ----------------
  function consumeHashToken() {
    try {
      var hash = window.location.hash || '';
      var m = hash.match(/(?:^#|&)token=([A-Za-z0-9._~-]+)/);
      if (!m) return '';
      var token = decodeURIComponent(m[1]);
      var rest = hash
        .replace(/^#/, '')
        .split('&')
        .filter(function (part) {
          return part && part.indexOf('token=') !== 0;
        })
        .join('&');
      var nextUrl = window.location.pathname + window.location.search + (rest ? '#' + rest : '');
      try {
        window.history.replaceState(null, '', nextUrl);
      } catch (_err) {}
      return token;
    } catch (_e) {
      return '';
    }
  }

  function safeStorageGet(store, key, fallback) {
    try {
      var val = store.getItem(key);
      return val === null ? fallback : val;
    } catch (_e) {
      return fallback;
    }
  }

  function safeStorageSet(store, key, value) {
    try {
      store.setItem(key, value);
    } catch (_e) {}
  }

  function loadJsonStorage(key, fallback) {
    try {
      var raw = safeStorageGet(window.localStorage, key, '');
      return raw ? JSON.parse(raw) : fallback;
    } catch (_e) {
      return fallback;
    }
  }

  var boot = window.__TAVERN_MODE_C_BOOTSTRAP__ || {};
  var hashToken = consumeHashToken();
  var storedToken = safeStorageGet(window.sessionStorage, TOKEN_STORAGE_KEY, '');
  var currentToken = boot.token || hashToken || storedToken || '';
  if (currentToken) {
    safeStorageSet(window.sessionStorage, TOKEN_STORAGE_KEY, currentToken);
  }

  var currentPort = boot.port || window.location.port || '19876';
  var isStandalonePage = Boolean(
    window.__TAVERN_MODE_C_STANDALONE__ ||
      (document.body && document.body.classList.contains('mc-standalone-page')) ||
      /mode-c-standalone/i.test(window.location.pathname || '')
  );

  // ---------------- MCP App JSON-RPC 2.0 Loopback Bridge ----------------
  // Keep window.__TAVERN_COMPANION__ UNSET so NekoPaper React UI uses
  // postMessage MCP transport (instead of ChaCha20 E2E CompanionAppClient).
  var nativePostMessage = window.postMessage.bind(window);

  function emitHostMessage(payload) {
    // Keep payload 100% pure JSON-RPC 2.0 (Zod .strict() rejects extra keys!)
    nativePostMessage(payload, '*');
  }

  function notifyHostBootstrap() {
    if (isStandalonePage || window.parent !== window || window.__TAVERN_COMPANION__) return;
    api('/api/rpc', {
      method: 'POST',
      body: { action: 'story_app_bootstrap', params: {} },
    })
      .then(function (res) {
        if (res && res.structuredContent) {
          emitHostMessage({
            jsonrpc: '2.0',
            method: 'ui/notifications/tool-result',
            params: {
              content: Array.isArray(res.content) ? res.content : [{ type: 'text', text: 'bootstrap_refreshed' }],
              structuredContent: res.structuredContent,
            },
          });
        }
      })
      .catch(function (err) {
        console.warn('[Mode C] bootstrap refresh failed:', err && err.message ? err.message : err);
      });
  }

  // Capture real text typed in TavernInAGY's bottom composer before App.tsx swaps it
  // for a placeholder like "第 #1 楼 · 开始演绎 [uuid]" during AGY hook dispatch.
  var lastComposerText = '';
  function snapshotComposer() {
    var box = document.querySelector('#send_textarea') || document.querySelector('textarea:not(.mc-textarea)');
    if (box && !box.closest('#mc-root')) {
      var val = (box.value || '').trim();
      if (val) lastComposerText = val;
    }
  }
  document.addEventListener('input', snapshotComposer, true);
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter' && !ev.shiftKey) snapshotComposer();
  }, true);
  document.addEventListener('click', function (ev) {
    var target = ev.target;
    if (target && !target.closest('#mc-root')) snapshotComposer();
  }, true);

  // CRITICAL SELF-WINDOW FIX: When window.parent === window, @modelcontextprotocol/ext-apps'
  // PostMessageTransport posts outbound requests to `window` AND listens on `window`.
  // Without intercepting window.postMessage, the App receives its own outbound `tools/call`
  // request and immediately replies `-32601: Method not found` to itself before our async
  // fetch('/api/rpc') resolves! Intercepting outbound requests prevents self-echo completely.
  function installMcpLoopbackBridge() {
    if (isStandalonePage || window.parent !== window || window.__TAVERN_COMPANION__) return;
    if (window.__TAVERN_MODE_C_MCP_BRIDGE__) return;
    window.__TAVERN_MODE_C_MCP_BRIDGE__ = true;

    function replyRpc(id, result) {
      if (id === undefined || id === null) return;
      emitHostMessage({ jsonrpc: '2.0', id: id, result: result });
    }

    function replyRpcError(id, code, message) {
      if (id === undefined || id === null) return;
      emitHostMessage({
        jsonrpc: '2.0',
        id: id,
        error: { code: code || -32000, message: String(message || 'RPC error') },
      });
    }

    function handleAppRequest(msg) {
      if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
        return false;
      }

      var method = msg.method;
      var params = msg.params && typeof msg.params === 'object' ? msg.params : {};
      var id = msg.id;
      // Swallow outbound notifications so App never echoes -32601 to itself
      if (id === undefined || id === null) return true;

      if (method === 'ui/initialize') {
        replyRpc(id, {
          protocolVersion: params.protocolVersion || '2025-11-21',
          hostInfo: { name: 'TavernGeminiModeC', version: boot.version || '2.0.0' },
          hostCapabilities: { message: {}, openLinks: {}, serverTools: {} },
          hostContext: {
            theme: document.documentElement.getAttribute('data-theme') === 'muji-white' ? 'light' : 'dark',
            displayMode: 'inline',
          },
        });
        return true;
      }

      if (method === 'ui/open-link') {
        var url = typeof params.url === 'string' ? params.url : '';
        if (/^https?:\/\//i.test(url)) {
          window.open(url, '_blank', 'noopener,noreferrer');
          replyRpc(id, { isError: false });
        } else {
          replyRpc(id, { isError: true });
        }
        return true;
      }

      if (method === 'ui/request-display-mode') {
        replyRpc(id, { mode: params.mode || 'inline' });
        return true;
      }

      if (method === 'ui/update-model-context' || method === 'ui/size-changed' || method === 'ui/notifications/size-changed') {
        replyRpc(id, {});
        return true;
      }

      if (method === 'tools/list') {
        replyRpc(id, { tools: [] });
        return true;
      }

      if (method === 'tools/call') {
        var toolName = typeof params.name === 'string' ? params.name : '';
        var rawArgs = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
        var action =
          toolName === 'story_app_call' && typeof rawArgs.action === 'string' ? rawArgs.action : toolName;
        var actionParams =
          toolName === 'story_app_call' && rawArgs.params && typeof rawArgs.params === 'object'
            ? rawArgs.params
            : rawArgs;

        api('/api/rpc', {
          method: 'POST',
          body: { action: action, params: actionParams },
        })
          .then(function (res) {
            if (res && res.isError) {
              console.warn('[Mode C] tools/call returned error:', action, res.content);
            }
            replyRpc(id, {
              content: Array.isArray(res.content) ? res.content : [{ type: 'text', text: 'ok' }],
              ...(res.structuredContent !== undefined ? { structuredContent: res.structuredContent } : {}),
              ...(res.isError ? { isError: true } : {}),
            });
          })
          .catch(function (err) {
            console.warn('[Mode C] tools/call failed:', action, err && err.message ? err.message : err);
            replyRpc(id, {
              content: [{ type: 'text', text: err.message || String(err) }],
              isError: true,
            });
          });
        return true;
      }

      if (method === 'ui/message') {
        var parts = Array.isArray(params.content) ? params.content : [];
        var text = parts
          .map(function (p) {
            return p && p.type === 'text' && typeof p.text === 'string' ? p.text : '';
          })
          .join('\n')
          .trim();
        if (!text) {
          replyRpc(id, { isError: true });
          return true;
        }
        // Replace AGY-style placeholder ("第 #1 楼 · 开始演绎 [uuid]") with actual user input
        if (/^第\s*#\d+\s*楼\s*·\s*开始演绎\s*\[[^\]]+\]$/.test(text) && lastComposerText) {
          text = lastComposerText;
          lastComposerText = '';
        }
        actionSend(text, 'send')
          .then(function () {
            replyRpc(id, { isError: false });
          })
          .catch(function () {
            replyRpc(id, { isError: true });
          });
        return true;
      }

      console.warn('[Mode C] unsupported MCP UI method:', method);
      replyRpcError(id, -32601, 'Unsupported MCP UI method in Mode C bridge: ' + method);
      return true;
    }

    // Intercept outbound JSON-RPC requests posted by App -> window.parent (=== window)
    // so they are handled locally and NEVER echoed back into App's own listener.
    window.postMessage = function (message, targetOrigin, transfer) {
      if (
        message &&
        typeof message === 'object' &&
        message.jsonrpc === '2.0' &&
        typeof message.method === 'string'
      ) {
        if (handleAppRequest(message)) {
          return;
        }
      }
      return nativePostMessage(message, targetOrigin, transfer);
    };
  }

  installMcpLoopbackBridge();

  // ---------------- Reactive Local State ----------------
  var appState = {
    connected: false,
    authRequired: !currentToken,
    activeDrawer: null, // ALWAYS default closed so NekoPaper UI shines immediately!
    pillMode: false,
    data: normalizeState(boot.initialState || {}),
    windows: [],
    selectedHwnd: '',
    dockSide: 'right',
    probeResult: null,
    skillPresets: null,
    skillStatus: null,
    lastExportResult: null, // { folderPath, singleMdPath, zipPath, skillHash }
    agyImportInfo: null, // { available, sourceDir, counts? }
    skillPrefs: loadJsonStorage(SKILL_PREFS_STORAGE_KEY, {
      selectedIds: null,
      includeFolderProtocol: false,
      includeMvuContract: true,
      skillName: 'tavern-rp-writer',
      customNotes: '',
    }),
    onboarding: loadJsonStorage(CHECKLIST_STORAGE_KEY, {}),
    timerStartedAt: 0,
    timerLastElapsedMs: 0,
    busy: {},
    manualPromptDraft: '',
    manualReplyDraft: '',
    manualNonceDraft: '',
    sendDraft: '',
    folderPathDraft: '',
    folderEnabledDraft: false,
    folderRequireProofDraft: false,
  };

  function normalizeState(raw) {
    if (!raw || typeof raw !== 'object') raw = {};
    var pipeline = raw.pipeline || {};
    var stage = pipeline.stage || raw.stage || 'idle';
    return Object.assign({}, raw, {
      stage: stage,
      pipeline: Object.assign(
        { stage: stage, detail: '', message: '', startedAt: null, error: '' },
        pipeline,
        { stage: stage }
      ),
      mode: raw.mode === 'ooc' ? 'ooc' : 'rp',
      transport: raw.transport || 'manual',
      chatDirty: Boolean(raw.chatDirty),
      desync: raw.desync && raw.desync.active !== false ? raw.desync : null,
      dock: raw.dock || { mode: 'free', side: 'right', targetHwnd: '' },
      folder: raw.folder || raw.folderChannel || { enabled: false, path: '', requireReadProof: false, cloudWarning: '' },
      tokenEstimate: typeof raw.tokenEstimate === 'number' ? raw.tokenEstimate : 0,
      rotationThreshold: typeof raw.rotationThreshold === 'number' ? raw.rotationThreshold : 0,
      lastCompiledPrompt: raw.lastCompiledPrompt || (raw.inFlightTurn && raw.inFlightTurn.compiledPrompt) || '',
      lastTurnNonce:
        raw.lastTurnNonce || (raw.inFlightTurn && (raw.inFlightTurn.turnNonce || raw.inFlightTurn.nonce)) || '',
      storyTurns: Array.isArray(raw.storyTurns) ? raw.storyTurns : [],
      backupsCount: typeof raw.backupsCount === 'number' ? raw.backupsCount : 0,
      extOnline: Boolean(
        raw.extOnline ||
          (raw.bridge && (raw.bridge.extOnline || (raw.bridge.webExtension && raw.bridge.webExtension.connected)))
      ),
      winBridgeAvailable: Boolean(
        raw.winBridgeAvailable ||
          (raw.bridge && (raw.bridge.winBridgeAvailable || (raw.bridge.winBridge && raw.bridge.winBridge.available)))
      ),
      skillStatus: raw.skillStatus || null,
      pendingUnverifiedReply: raw.pendingUnverifiedReply || null,
    });
  }

  function applyIncomingState(patch, replaceFull) {
    var prevStage = appState.data.stage;
    var next = replaceFull
      ? normalizeState(patch)
      : normalizeState(Object.assign({}, appState.data, patch || {}));
    appState.data = next;

    if (!appState.folderPathDraft) {
      if (next.folder && next.folder.path) {
        appState.folderPathDraft = next.folder.path;
      } else if (next.defaultRelayFolderPath) {
        appState.folderPathDraft = next.defaultRelayFolderPath;
      }
    }
    if (next.folder && typeof next.folder.enabled === 'boolean' && appState.activeDrawer !== 'transport') {
      appState.folderEnabledDraft = next.folder.enabled;
    }
    if (next.folder && typeof next.folder.requireReadProof === 'boolean' && appState.activeDrawer !== 'transport') {
      appState.folderRequireProofDraft = next.folder.requireReadProof;
    }
    if (next.lastTurnNonce && !appState.manualNonceDraft) {
      appState.manualNonceDraft = next.lastTurnNonce;
    }
    if (next.lastCompiledPrompt) {
      appState.manualPromptDraft = next.lastCompiledPrompt;
    }
    if (next.skillStatus) {
      appState.skillStatus = next.skillStatus;
    }
    if (next.dock && next.dock.targetHwnd && !appState.selectedHwnd) {
      appState.selectedHwnd = String(next.dock.targetHwnd);
    }
    if (next.dock && next.dock.side) {
      appState.dockSide = next.dock.side;
    }

    var isActiveNow = Boolean(ACTIVE_STAGES[next.stage]);
    var wasActive = Boolean(ACTIVE_STAGES[prevStage]);
    if (isActiveNow) {
      if (!wasActive || !appState.timerStartedAt) {
        var serverStart = next.pipeline && next.pipeline.startedAt ? Date.parse(next.pipeline.startedAt) : NaN;
        appState.timerStartedAt = Number.isFinite(serverStart) ? serverStart : Date.now();
      }
    } else if (wasActive) {
      appState.timerLastElapsedMs = appState.timerStartedAt ? Date.now() - appState.timerStartedAt : 0;
      appState.timerStartedAt = 0;
    } else if (next.stage === 'idle') {
      appState.timerStartedAt = 0;
      appState.timerLastElapsedMs = 0;
    }

    emitStateEvent();
    render();
  }

  function emitStateEvent() {
    try {
      window.dispatchEvent(
        new CustomEvent('mode-c:state', { detail: { state: appState.data, connected: appState.connected } })
      );
    } catch (_e) {}
  }

  // ---------------- DOM Helpers ----------------
  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        var val = attrs[key];
        if (val === undefined || val === null || val === false) return;
        if (key === 'className') {
          node.className = val;
        } else if (key === 'textContent') {
          node.textContent = String(val);
        } else if (key.indexOf('on') === 0 && typeof val === 'function') {
          node.addEventListener(key.slice(2).toLowerCase(), val);
        } else if (key === 'checked' || key === 'disabled' || key === 'selected' || key === 'open') {
          node[key] = Boolean(val);
        } else if (key === 'value') {
          node.value = String(val);
        } else {
          node.setAttribute(key, val === true ? '' : String(val));
        }
      });
    }
    if (children) {
      (Array.isArray(children) ? children : [children]).forEach(function (child) {
        if (child === null || child === undefined || child === false) return;
        node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
      });
    }
    return node;
  }

  function formatElapsed(ms) {
    var totalSec = Math.max(0, Math.floor((ms || 0) / 1000));
    return String(Math.floor(totalSec / 60)).padStart(2, '0') + ':' + String(totalSec % 60).padStart(2, '0');
  }

  function currentElapsedMs() {
    if (ACTIVE_STAGES[appState.data.stage] && appState.timerStartedAt) {
      return Date.now() - appState.timerStartedAt;
    }
    return appState.timerLastElapsedMs || 0;
  }

  function copyText(text) {
    if (!text) return Promise.resolve(false);
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      return navigator.clipboard.writeText(text).then(
        function () { return true; },
        function () { return fallbackCopyText(text); }
      );
    }
    return Promise.resolve(fallbackCopyText(text));
  }

  function fallbackCopyText(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return Boolean(ok);
    } catch (_e) {
      return false;
    }
  }

  function saveBlobDownload(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename || 'SKILL.md';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 800);
  }

  // ---------------- Toasts ----------------
  var toastContainer = null;
  function toast(message, kind) {
    if (!toastContainer) {
      toastContainer = el('div', { className: 'mc-toasts', id: 'mc-toasts' });
      document.body.appendChild(toastContainer);
    }
    var item = el('div', { className: 'mc-toast ' + (kind || 'info'), textContent: message });
    toastContainer.appendChild(item);
    setTimeout(function () {
      if (item.parentNode) item.parentNode.removeChild(item);
    }, kind === 'error' ? 5500 : 3200);
  }

  // ---------------- HTTP & SSE Client ----------------
  function api(path, opts) {
    opts = opts || {};
    var headers = Object.assign({}, opts.headers || {});
    if (currentToken) headers['Authorization'] = 'Bearer ' + currentToken;
    if (opts.body !== undefined && typeof opts.body !== 'string' && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    return fetch(path, {
      method: opts.method || 'GET',
      headers: headers,
      body:
        opts.body !== undefined && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body,
    }).then(function (res) {
      if (res.status === 401) {
        appState.authRequired = true;
        appState.connected = false;
        render();
        throw new Error('鉴权失败 (401)：请填写有效的 Bearer Token');
      }
      if (opts.raw) return res;
      return res.text().then(function (txt) {
        var json = null;
        try { json = txt ? JSON.parse(txt) : {}; } catch (_e) { json = { ok: res.ok, raw: txt }; }
        if (!res.ok) throw new Error((json && (json.error || json.message)) || 'HTTP ' + res.status);
        return json;
      });
    });
  }

  var sse = null;
  var sseRetryTimer = null;
  var sseRetryDelay = 1200;

  function connectSse() {
    if (!currentToken || typeof EventSource === 'undefined') return;
    if (sse) {
      try { sse.close(); } catch (_e) {}
      sse = null;
    }
    if (sseRetryTimer) {
      clearTimeout(sseRetryTimer);
      sseRetryTimer = null;
    }

    var es = new EventSource('/api/events?token=' + encodeURIComponent(currentToken));
    sse = es;

    es.onopen = function () {
      appState.connected = true;
      appState.authRequired = false;
      sseRetryDelay = 1200;
      render();
    };

    function handleNamedEvent(eventName, payload) {
      if (!payload || typeof payload !== 'object') return;
      if (eventName === 'mode_c_state') {
        applyIncomingState(payload.state || payload, true);
      } else if (eventName === 'pipeline') {
        var p = payload.pipeline || payload;
        applyIncomingState({ stage: p.stage || appState.data.stage, pipeline: p }, false);
        if (
          !isStandalonePage &&
          window.parent === window &&
          !window.__TAVERN_COMPANION__ &&
          (p.stage === 'error' || p.stage === 'canceled' || p.stage === 'idle')
        ) {
          emitHostMessage({
            jsonrpc: '2.0',
            method: 'ui/notifications/tool-result',
            params: {
              content: [{ type: 'text', text: p.detail || p.stage }],
              structuredContent: { delta: true },
            },
          });
        }
      } else if (eventName === 'desync') {
        var d = payload.desync === undefined ? payload : payload.desync;
        applyIncomingState({ desync: d && d.active !== false ? d : null }, false);
        if (d && d.active !== false) toast('检测到外部对话偏离（Desync），请决定导入或重置', 'warn');
      } else if (eventName === 'skill_status') {
        appState.skillStatus = payload.status || payload;
        applyIncomingState({ skillStatus: appState.skillStatus }, false);
      } else if (eventName === 'dock_state') {
        applyIncomingState({ dock: payload.dock || payload }, false);
      } else if (eventName === 'folder_event') {
        if (payload.message) toast('目录通道：' + payload.message, payload.level || 'info');
        if (payload.folder) applyIncomingState({ folder: payload.folder }, false);
      } else if (eventName === 'story_updated') {
        if (payload.state) applyIncomingState(payload.state, true);
        else void refreshState();
        if (!isStandalonePage && window.parent === window && !window.__TAVERN_COMPANION__ && payload.turn) {
          emitHostMessage({
            jsonrpc: '2.0',
            method: 'ui/notifications/tool-result',
            params: {
              content: [{ type: 'text', text: 'story_updated' }],
              structuredContent: { delta: true, committedTurn: payload.turn },
            },
          });
        }
        if (payload.turn) toast('已同步新楼层', 'ok');
      }
    }

    ['mode_c_state', 'pipeline', 'desync', 'skill_status', 'dock_state', 'folder_event', 'story_updated'].forEach(
      function (name) {
        es.addEventListener(name, function (ev) {
          try { handleNamedEvent(name, JSON.parse(ev.data)); } catch (_e) {}
        });
      }
    );

    es.onmessage = function (ev) {
      try {
        var msg = JSON.parse(ev.data);
        if (msg && msg.type) handleNamedEvent(msg.type, msg.payload || msg.data || msg);
      } catch (_e) {}
    };

    es.onerror = function () {
      appState.connected = false;
      render();
      try { es.close(); } catch (_e) {}
      if (sse === es) sse = null;
      sseRetryTimer = setTimeout(function () {
        if (currentToken) connectSse();
      }, sseRetryDelay);
      sseRetryDelay = Math.min(10000, Math.round(sseRetryDelay * 1.6));
    };
  }

  // ---------------- Daemon Actions ----------------
  function withBusy(key, fn) {
    appState.busy[key] = true;
    render();
    return Promise.resolve()
      .then(fn)
      .finally(function () {
        appState.busy[key] = false;
        render();
      });
  }

  function refreshState() {
    if (!currentToken) return Promise.resolve();
    return api('/api/mode-c/state')
      .then(function (res) {
        appState.connected = true;
        appState.authRequired = false;
        applyIncomingState(res.state || res, true);
      })
      .catch(function (err) {
        toast('拉取状态失败：' + err.message, 'error');
      });
  }

  function refreshAgyImportInfo() {
    if (!currentToken) return Promise.resolve();
    return api('/api/mode-c/agy-import-available')
      .then(function (res) {
        appState.agyImportInfo = res;
        render();
      })
      .catch(function () {
        appState.agyImportInfo = { available: false };
      });
  }

  function actionImportFromAgy() {
    return withBusy('agy_import', function () {
      return api('/api/mode-c/import-from-agy', { method: 'POST', body: {} })
        .then(function (res) {
          var summary = res.summary || res.counts || {};
          var parts = [];
          if (summary.cards !== undefined) parts.push('角色卡 ' + summary.cards);
          if (summary.presets !== undefined) parts.push('预设 ' + summary.presets);
          if (summary.lorebooks !== undefined) parts.push('世界书 ' + summary.lorebooks);
          if (summary.personas !== undefined) parts.push('人设 ' + summary.personas);
          toast('已只读导入原 AGY 数据' + (parts.length ? '：' + parts.join(' / ') : ''), 'ok');
          void refreshState();
          void refreshSkillInfo();
          notifyHostBootstrap();
        })
        .catch(function (err) {
          toast('导入原 AGY 数据失败：' + err.message, 'error');
        });
    });
  }

  function extractBuiltins(presetsPayload) {
    if (!presetsPayload) return [];
    if (Array.isArray(presetsPayload)) return presetsPayload;
    return (
      presetsPayload.builtinPresets ||
      presetsPayload.builtins ||
      presetsPayload.presets ||
      presetsPayload.writingPresets ||
      []
    );
  }

  function extractStaticBlocks(presetsPayload) {
    if (!presetsPayload || Array.isArray(presetsPayload)) return [];
    return (
      presetsPayload.tavernStaticBlocks ||
      presetsPayload.staticBlocks ||
      presetsPayload.userStaticBlocks ||
      []
    );
  }

  function refreshSkillInfo() {
    if (!currentToken) return Promise.resolve();
    return Promise.all([
      api('/api/skill/presets').catch(function () { return null; }),
      api('/api/skill/status').catch(function () { return null; }),
    ]).then(function (pair) {
      if (pair[0]) {
        appState.skillPresets = pair[0];
        if (!Array.isArray(appState.skillPrefs.selectedIds)) {
          appState.skillPrefs.selectedIds = extractBuiltins(pair[0])
            .filter(function (p) { return p.defaultEnabled !== false && p.id !== 'folder-protocol-desktop'; })
            .map(function (p) { return p.id; });
        }
      }
      if (pair[1]) {
        appState.skillStatus = pair[1].status || pair[1];
      }
      render();
    });
  }

  function persistSkillPrefs() {
    safeStorageSet(window.localStorage, SKILL_PREFS_STORAGE_KEY, JSON.stringify(appState.skillPrefs));
  }

  var ALLOWED_BUILTIN_PRESET_IDS = {
    'output-contract': true,
    'folder-protocol-desktop': true,
    'story-writer-enhanced': true,
  };

  function buildSkillPayload() {
    persistSkillPrefs();
    var rawIds = Array.isArray(appState.skillPrefs.selectedIds)
      ? appState.skillPrefs.selectedIds.filter(function (id) { return Boolean(ALLOWED_BUILTIN_PRESET_IDS[id]) && id !== 'folder-protocol-desktop'; })
      : ['output-contract', 'story-writer-enhanced'];
    return {
      skillName: (appState.skillPrefs.skillName || 'tavern-rp-writer').trim(),
      selectedPresetIds: rawIds,
      includeFolderProtocol: Boolean(appState.skillPrefs.includeFolderProtocol),
      includeMvuContract: Boolean(appState.skillPrefs.includeMvuContract),
      customNotes: appState.skillPrefs.customNotes || '',
    };
  }

  function actionExportSkillFolder() {
    var body = buildSkillPayload();
    return withBusy('skill_folder', function () {
      return api('/api/skill/export-folder', { method: 'POST', body: body })
        .then(function (res) {
          appState.lastExportResult = {
            folderPath: res.folderPath || '',
            singleMdPath: res.singleMdPath || '',
            zipPath: res.zipPath || '',
            skillHash: res.skillHash || '',
          };
          toast('已导出 Skill 文件夹！可直接拖入 Gemini 桌面端 Upload skill', 'ok');
          return refreshSkillInfo();
        })
        .catch(function (err) {
          toast('导出文件夹失败：' + err.message, 'error');
        });
    });
  }

  function actionOpenSkillFolder() {
    var target = (appState.lastExportResult && appState.lastExportResult.folderPath) || '';
    return withBusy('skill_open', function () {
      return api('/api/skill/open-folder', {
        method: 'POST',
        body: { folderPath: target || undefined, skillName: (appState.skillPrefs.skillName || 'tavern-rp-writer').trim() },
      })
        .then(function () {
          toast('已在资源管理器中打开 Skill 导出目录', 'info');
        })
        .catch(function (err) {
          toast('打开文件夹失败：' + err.message, 'error');
        });
    });
  }

  function actionExportSkillSingle() {
    var body = buildSkillPayload();
    return withBusy('skill_single', function () {
      return api('/api/skill/export-single', { method: 'POST', body: body, raw: true })
        .then(function (res) {
          if (!res.ok) {
            return res.text().then(function (t) { throw new Error(t || 'HTTP ' + res.status); });
          }
          return res.blob().then(function (blob) {
            saveBlobDownload(blob, 'SKILL.md');
            toast('已下载单文件 SKILL.md，可直接拖入 Gemini Upload skill', 'ok');
            return refreshSkillInfo();
          });
        })
        .catch(function (err) {
          toast('导出单文件 SKILL.md 失败：' + err.message, 'error');
        });
    });
  }

  function actionExportSkillZip() {
    var body = buildSkillPayload();
    return withBusy('skill_zip', function () {
      return api('/api/skill/export', { method: 'POST', body: body, raw: true })
        .then(function (res) {
          var ct = (res.headers.get('content-type') || '').toLowerCase();
          var cd = res.headers.get('content-disposition') || '';
          var fnMatch = cd.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i);
          var filename = fnMatch ? decodeURIComponent(fnMatch[1]) : body.skillName + '.zip';
          if (ct.indexOf('application/json') !== -1) {
            return res.json().then(function (json) {
              if (!res.ok) throw new Error(json.error || '导出失败');
              if (json.zipBase64) {
                var bin = atob(json.zipBase64);
                var bytes = new Uint8Array(bin.length);
                for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                saveBlobDownload(new Blob([bytes], { type: 'application/zip' }), json.filename || filename);
              }
              if (json.status) appState.skillStatus = json.status;
              toast('已下载备份 ZIP：' + (json.filename || filename), 'ok');
              return refreshSkillInfo();
            });
          }
          if (!res.ok) return res.text().then(function (t) { throw new Error(t || 'HTTP ' + res.status); });
          return res.blob().then(function (blob) {
            saveBlobDownload(blob, filename);
            toast('已下载备份 ZIP（提示：Gemini 桌面端请用「导出文件夹」或「SKILL.md」）', 'info');
            return refreshSkillInfo();
          });
        })
        .catch(function (err) {
          toast('导出 ZIP 失败：' + err.message, 'error');
        });
    });
  }

  function actionSend(text, trigger) {
    var payloadText = typeof text === 'string' ? text : appState.sendDraft;
    if (trigger !== 'reroll' && !payloadText.trim()) {
      toast('请先输入本轮行动或对话内容', 'warn');
      return;
    }
    return withBusy('send', function () {
      return api('/api/mode-c/send', {
        method: 'POST',
        body: { text: payloadText, mode: appState.data.mode || 'rp', trigger: trigger || 'send' },
      })
        .then(function (res) {
          if (res.compiledPrompt) appState.manualPromptDraft = res.compiledPrompt;
          if (res.turnNonce) appState.manualNonceDraft = res.turnNonce;
          if (res.state) applyIncomingState(res.state, true);
          else void refreshState();
          if (trigger !== 'reroll') appState.sendDraft = '';
          if (res.autoSendError) {
            toast('已发送，但提示：' + res.autoSendError, 'warn');
          } else {
            toast(trigger === 'reroll' ? '已发起重摇请求' : '已发起本轮发送流程', 'ok');
          }
        })
        .catch(function (err) {
          toast('发送失败：' + err.message, 'error');
        });
    });
  }

  function actionCancel() {
    var active = Boolean(ACTIVE_STAGES[appState.data.stage]);
    if (!active) {
      applyIncomingState({ stage: 'idle', pipeline: { stage: 'idle', detail: '', message: '', error: '', startedAt: null } }, false);
      toast('状态已复位为空闲', 'info');
      return;
    }
    return withBusy('cancel', function () {
      return api('/api/mode-c/cancel', { method: 'POST', body: {} })
        .then(function (res) {
          if (res.state) applyIncomingState(res.state, true);
          else applyIncomingState({ stage: 'canceled', pipeline: { stage: 'canceled', detail: '已取消' } }, false);
          toast('已取消当前回合（本轮 turn_nonce 已隔离防串回）', 'warn');
        })
        .catch(function (err) {
          toast('取消失败：' + err.message, 'error');
        });
    });
  }

  function actionToggleMode(mode) {
    if (mode === appState.data.mode) return;
    return api('/api/mode-c/mode', { method: 'POST', body: { mode: mode } })
      .then(function (res) {
        if (res.state) applyIncomingState(res.state, true);
        else applyIncomingState({ mode: mode }, false);
        toast(mode === 'ooc' ? '已切换至 OOC 场外讨论' : '已切换至 RP 正式演绎', 'info');
      })
      .catch(function (err) {
        toast('切换模式失败：' + err.message, 'error');
      });
  }

  function actionRotate(reason) {
    return withBusy('rotate', function () {
      return api('/api/mode-c/rotate', { method: 'POST', body: { reason: reason || 'manual_rotate' } })
        .then(function (res) {
          var rp = res.promptText || res.resumePrompt || res.bootstrapPrompt || res.prompt || '';
          if (rp) {
            appState.manualPromptDraft = rp;
            void copyText(rp);
          }
          if (res.state) applyIncomingState(res.state, true);
          else void refreshState();
          toast('已编译换新对话续写提示词（并尝试复制）', 'ok');
        })
        .catch(function (err) {
          toast('换新对话失败：' + err.message, 'error');
        });
    });
  }

  function actionCommitManual() {
    var replyText = (appState.manualReplyDraft || '').trim();
    if (!replyText) {
      toast('请先粘贴回复内容或拖入回复文件', 'warn');
      return;
    }
    var body = { replyText: replyText };
    if (appState.manualNonceDraft && appState.manualNonceDraft.trim()) {
      body.turnNonce = appState.manualNonceDraft.trim();
    }
    return withBusy('commit', function () {
      return api('/api/mode-c/commit-manual', { method: 'POST', body: body })
        .then(function (res) {
          appState.manualReplyDraft = '';
          if (res.state) applyIncomingState(res.state, true);
          else void refreshState();
          toast(res.duplicate ? '该 turn_nonce 已提交过（幂等跳过）' : '已手动提交回复并更新楼层', 'ok');
        })
        .catch(function (err) {
          toast('提交失败：' + err.message, 'error');
        });
    });
  }

  function actionDesync(kind) {
    var path = kind === 'import' ? '/api/mode-c/desync/import' : '/api/mode-c/desync/dismiss';
    return withBusy('desync', function () {
      return api(path, { method: 'POST', body: {} })
        .then(function (res) {
          if (res.state) applyIncomingState(res.state, true);
          else applyIncomingState({ desync: null }, false);
          toast(kind === 'import' ? '已导入最新回复' : '已忽略本次偏离提示', 'ok');
        })
        .catch(function (err) {
          toast('操作失败：' + err.message, 'error');
        });
    });
  }

  function actionFolderProof(kind) {
    var path = kind === 'accept' ? '/api/mode-c/folder-proof/accept' : '/api/mode-c/folder-proof/retry';
    return withBusy('proof', function () {
      return api(path, { method: 'POST', body: {} })
        .then(function (res) {
          if (res && res.instruction) {
            appState.manualPromptDraft = res.instruction;
          }
          if (res && res.state) applyIncomingState(res.state, true);
          else void refreshState();
          if (kind === 'accept') {
            toast('已强制采用该回复并入库', 'ok');
          } else {
            toast(res && res.autoSent ? '已向 Gemini 重发补读指令' : '已生成补读指令，可复制发送至 Gemini', 'info');
          }
        })
        .catch(function (err) {
          toast('操作失败：' + err.message, 'error');
        });
    });
  }

  function transportLabel(id) {
    for (var i = 0; i < TRANSPORT_OPTIONS.length; i++) {
      if (TRANSPORT_OPTIONS[i].id === id) return TRANSPORT_OPTIONS[i].label;
    }
    return id || '手动兜底';
  }

  function actionSetTransport(transport) {
    return withBusy('transport', function () {
      return api('/api/mode-c/transport', { method: 'POST', body: { transport: transport } })
        .then(function (res) {
          if (res.state) applyIncomingState(res.state, true);
          else applyIncomingState({ transport: transport }, false);
          toast('传输通道已切换为：' + transportLabel(transport), 'ok');
        })
        .catch(function (err) {
          toast('切换传输失败：' + err.message, 'error');
        });
    });
  }

  function actionSaveFolder(explicitPath, customMsg) {
    return withBusy('folder', function () {
      var st = appState.data || {};
      var rawPath =
        typeof explicitPath === 'string'
          ? explicitPath
          : (appState.folderPathDraft || (st.folder && st.folder.path) || st.defaultRelayFolderPath || '');
      var normalizedPath = String(rawPath || '').trim();
      appState.folderPathDraft = normalizedPath;
      return api('/api/mode-c/folder/config', {
        method: 'POST',
        body: {
          enabled: Boolean(appState.folderEnabledDraft),
          path: normalizedPath,
          requireReadProof: Boolean(appState.folderRequireProofDraft),
        },
      })
        .then(function (res) {
          if (res.state) applyIncomingState(res.state, true);
          else if (res.folder) applyIncomingState({ folder: res.folder }, false);
          var warn = (res.folder && (res.folder.cloudWarning || res.folder.cloudSyncWarning)) || res.warning;
          if (warn) toast(warn, 'warn');
          else toast(customMsg || '桌面端目录协议配置已保存', 'ok');
        })
        .catch(function (err) {
          toast('保存目录配置失败：' + err.message, 'error');
        });
    });
  }

  function actionDock(action) {
    if (action === 'pill') {
      appState.pillMode = !appState.pillMode;
      appState.activeDrawer = null;
      syncRootClasses();
    }
    var body = { action: action, side: appState.dockSide };
    if (appState.selectedHwnd) body.targetHwnd = appState.selectedHwnd;
    return withBusy('dock_' + action, function () {
      return api('/api/mode-c/dock', { method: 'POST', body: body })
        .then(function (res) {
          if (action === 'list') {
            appState.windows = Array.isArray(res.windows) ? res.windows : [];
            if (!appState.selectedHwnd && appState.windows.length > 0) {
              var preferred = appState.windows.find(function (w) { return w.isLikelyMainGemini; }) || appState.windows[0];
              appState.selectedHwnd = String(preferred.hwnd);
            }
            toast('已扫描到 ' + appState.windows.length + ' 个候选窗口', 'info');
          } else {
            if (res.dock) applyIncomingState({ dock: res.dock }, false);
            if (res.state) applyIncomingState(res.state, true);
            var dockErr = res.bridgeResult && res.bridgeResult.ok === false ? res.bridgeResult.error : '';
            if (dockErr) toast('停靠提示：' + dockErr, 'warn');
            else toast('窗口动作已执行：' + action, res.warning ? 'warn' : 'ok');
          }
        })
        .catch(function (err) {
          toast(action === 'list' ? '列出窗口失败：' + err.message : '停靠操作失败：' + err.message, action === 'list' ? 'error' : 'warn');
        });
    });
  }

  function actionProbeBridge() {
    return withBusy('probe', function () {
      return api('/api/mode-c/bridge/probe', { method: 'POST', body: { targetHwnd: appState.selectedHwnd || undefined } })
        .then(function (res) {
          var wb = res.winBridge || res.probe || res;
          appState.probeResult = Object.assign({}, wb, {
            webExtensionConnected: Boolean(res.webExtensionConnected),
            lastExtProbe: res.lastExtProbe || null,
          });
          toast('已完成 UIA 控件健康探测', wb && wb.ok !== false && res.available !== false ? 'ok' : 'warn');
        })
        .catch(function (err) {
          appState.probeResult = { ok: false, error: err.message };
          toast('探测失败：' + err.message, 'error');
        });
    });
  }

  function handleReplyFile(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      var raw = String(reader.result || '');
      var extracted = raw;
      if (/\.json$/i.test(file.name)) {
        try {
          var obj = JSON.parse(raw);
          extracted = obj.replyText || obj.reply || obj.content || obj.text || raw;
          if ((obj.turnNonce || obj.turn_nonce) && !appState.manualNonceDraft) {
            appState.manualNonceDraft = String(obj.turnNonce || obj.turn_nonce);
          }
        } catch (_e) {}
      }
      appState.manualReplyDraft = extracted;
      toast('已载入回复文件：' + file.name, 'ok');
      render();
    };
    reader.readAsText(file, 'utf-8');
  }

  // ---------------- Theme Mirror & Polite AGY Notice Observer ----------------
  function syncTheme() {
    if (!rootEl) return;
    var htmlTheme = document.documentElement.getAttribute('data-theme');
    var bodyTheme = document.body && document.body.getAttribute('data-theme');
    var shell = document.querySelector('.app-shell');
    var shellTheme = shell && shell.getAttribute('data-theme');
    var activeTheme = shellTheme || bodyTheme || htmlTheme || 'muji-white';
    var targetTitleColor = activeTheme === 'muji-white' ? '#f5f2eb' : '#141210';
    var themeMeta = document.getElementById('mc-theme-color') || document.querySelector('meta[name="theme-color"]');
    if (themeMeta && themeMeta.getAttribute('content') !== targetTitleColor) {
      themeMeta.setAttribute('content', targetTitleColor);
    }
    if (activeTheme === 'muji-white') {
      if (rootEl.getAttribute('data-theme') !== 'muji-white') {
        rootEl.setAttribute('data-theme', 'muji-white');
      }
    } else if (rootEl.hasAttribute('data-theme')) {
      rootEl.removeAttribute('data-theme');
    }
  }

  function hideNonLanConnectControls() {
    if (isStandalonePage) return;
    // 1. Hide unused settings sub-tabs: "文本处理" (bopomofo/padding are always-on built-in) and "扩展与插件" (AGY host only)
    var buttons = document.querySelectorAll('button');
    for (var b = 0; b < buttons.length; b++) {
      var btn = buttons[b];
      if (!btn || (rootEl && rootEl.contains(btn))) continue;
      if (btn.classList.contains('mc-hidden-connect-item')) continue;
      var btxt = (btn.textContent || '').trim();
      if (
        btxt === '文本处理' ||
        btxt.indexOf('文本处理') !== -1 ||
        btxt.indexOf('扩展与插件') !== -1
      ) {
        if (btn.classList.contains('btn-xs') || (btn.closest && btn.closest('.subtab-bar, .settings-subtabs, .row'))) {
          btn.classList.add('mc-hidden-connect-item');
        }
      }
    }

    // 2. Hide unused cards across settings / memory / cards tabs
    var cards = document.querySelectorAll('.card-box');
    for (var i = 0; i < cards.length; i++) {
      var card = cards[i];
      if (!card || (rootEl && rootEl.contains(card))) continue;
      if (card.classList.contains('mc-hidden-connect-item')) continue;
      if (card.classList.contains('companion-settings-card')) {
        var rows = card.querySelectorAll('.companion-settings-body > .row, .companion-url-row, .row');
        for (var j = 0; j < rows.length; j++) {
          var row = rows[j];
          if (row.classList.contains('mc-hidden-connect-item')) continue;
          var rtxt = (row.textContent || '');
          if (rtxt.indexOf('公网免防火墙 HTTPS 隧道') !== -1 || rtxt.indexOf('真 HTTPS (Tailscale)') !== -1 || rtxt.indexOf('tailscale serve') !== -1) {
            row.classList.add('mc-hidden-connect-item');
          }
        }
        continue;
      }
      var ctxt = (card.textContent || '');
      if (
        ctxt.indexOf('允许卡片脚本转发自定义外部模型 API') !== -1 ||
        ctxt.indexOf('外部 IM 双向通道') !== -1 ||
        ctxt.indexOf('运行架构（单窗口导演模式）') !== -1 ||
        ctxt.indexOf('扩展与宿主挂载总开关') !== -1 ||
        ctxt.indexOf("Author's Note") !== -1 ||
        ctxt.indexOf('作者注释') !== -1 ||
        ctxt.indexOf('敏感词注音过滤') !== -1 ||
        ctxt.indexOf('提示词前缀填充') !== -1 ||
        ctxt.indexOf('后台周期档案分析') !== -1 ||
        ctxt.indexOf('结构化记忆表') !== -1 ||
        ctxt.indexOf('检测到插件配置与已编译产物版本不一致') !== -1
      ) {
        card.classList.add('mc-hidden-connect-item');
      }
    }
  }

  function scanStaleAgyNotices() {
    hideNonLanConnectControls();
    if (isStandalonePage) return;
    var candidates = document.querySelectorAll('div, p, span, section, aside, small');
    for (var i = 0; i < candidates.length; i++) {
      var node = candidates[i];
      if (!node || (rootEl && rootEl.contains(node))) continue;
      if (node.classList && (node.classList.contains('mc-hidden-agy-notice') || node.classList.contains('mc-dimmed-agy-notice') || node.classList.contains('mc-hidden-connect-item'))) continue;
      if (node.children && node.children.length > 3) continue;
      var txt = (node.textContent || '').trim();
      if (!txt || txt.length > 260) continue;
      for (var p = 0; p < AGY_STALE_PATTERNS.length; p++) {
        if (txt.indexOf(AGY_STALE_PATTERNS[p]) !== -1) {
          node.classList.add('mc-hidden-connect-item');
          break;
        }
      }
    }
  }

  var observerTimer = null;
  function startDomObserver() {
    if (typeof MutationObserver === 'undefined' || !document.body) return;
    var obs = new MutationObserver(function () {
      syncTheme();
      if (observerTimer) return;
      observerTimer = setTimeout(function () {
        observerTimer = null;
        scanStaleAgyNotices();
      }, 450);
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-theme'] });
    syncTheme();
    scanStaleAgyNotices();
  }

  // ---------------- UI Rendering ----------------
  var rootEl = null;
  var topbarTimerEl = null;
  var pillTimerEl = null;

  function syncRootClasses() {
    if (!rootEl) return;
    rootEl.classList.toggle('mc-pill-mode', Boolean(appState.pillMode));
    document.body.classList.add('mc-overlay-active');
    document.body.classList.toggle('mc-is-pill', Boolean(appState.pillMode));
    requestAnimationFrame(updateTopbarOffset);
  }

  function updateTopbarOffset() {
    if (!rootEl) return;
    if (appState.pillMode) {
      document.documentElement.style.setProperty('--mc-topbar-offset', '0px');
      return;
    }
    var bar = rootEl.querySelector('.mc-topbar');
    var desync = rootEl.querySelector('.mc-desync-banner');
    var auth = rootEl.querySelector('.mc-auth-bar');
    var h = (bar ? bar.offsetHeight : 34) + (desync ? desync.offsetHeight : 0) + (auth ? auth.offsetHeight : 0);
    document.documentElement.style.setProperty('--mc-topbar-offset', Math.max(34, h) + 'px');
  }

  function openDrawer(name) {
    appState.pillMode = false;
    appState.activeDrawer = appState.activeDrawer === name ? null : name;
    if (appState.activeDrawer === 'skill' && !appState.skillPresets) void refreshSkillInfo();
    if ((appState.activeDrawer === 'more' || appState.activeDrawer === 'guide') && !appState.agyImportInfo) {
      void refreshAgyImportInfo();
    }
    render(true);
  }

  function closeDrawer() {
    if (!appState.activeDrawer) return;
    appState.activeDrawer = null;
    render(true);
  }

  function renderAuthBar() {
    if (!appState.authRequired) return null;
    var input = el('input', {
      className: 'mc-input mono',
      type: 'password',
      placeholder: '粘贴 Bearer Token...',
      value: currentToken,
      style: 'max-width:190px; height:22px; padding:0 6px;',
    });
    return el('div', { className: 'mc-auth-bar' }, [
      el('span', { textContent: '鉴权' }),
      input,
      el('button', {
        className: 'mc-btn primary mc-btn-sm',
        textContent: '连接',
        onClick: function () {
          currentToken = (input.value || '').trim();
          if (!currentToken) return;
          safeStorageSet(window.sessionStorage, TOKEN_STORAGE_KEY, currentToken);
          appState.authRequired = false;
          connectSse();
          void refreshState();
          void refreshSkillInfo();
          void refreshAgyImportInfo();
        },
      }),
    ]);
  }

  // Razor-clean 34px strip guaranteed to fit 340–420px with ZERO clipping!
  function renderTopbar() {
    var st = appState.data;
    var stage = st.stage || 'idle';
    var stageLabel = PIPELINE_LABELS[stage] || stage;
    var isActive = Boolean(ACTIVE_STAGES[stage]);
    var timerText = isActive ? formatElapsed(currentElapsedMs()) : '';
    topbarTimerEl = el('span', { className: 'mc-timer', textContent: timerText });

    return el('div', { className: 'mc-topbar' }, [
      el('div', { className: 'mc-bar-group mc-bar-left' }, [
        el('button', {
          type: 'button',
          className: 'mc-status-pill',
          'data-stage': stage,
          title: (st.pipeline && (st.pipeline.error || st.pipeline.detail || st.pipeline.message)) || stageLabel,
          onClick: function () { openDrawer('send'); },
        }, [
          el('span', { className: 'mc-status-dot' + (appState.connected ? '' : ' offline') }),
          el('span', { textContent: stageLabel }),
          isActive ? topbarTimerEl : null,
        ]),
        el('span', { className: 'mc-mode-toggle', title: 'RP 正式演绎 / OOC 场外讨论' }, [
          el('button', {
            type: 'button',
            className: st.mode === 'rp' ? 'active' : '',
            textContent: 'RP',
            onClick: function () { void actionToggleMode('rp'); },
          }),
          el('button', {
            type: 'button',
            className: 'ooc' + (st.mode === 'ooc' ? ' active' : ''),
            textContent: 'OOC',
            onClick: function () { void actionToggleMode('ooc'); },
          }),
        ]),
      ]),

      el('div', { className: 'mc-bar-group' }, [
        el('button', {
          type: 'button',
          className: 'mc-btn mc-btn-sm' + (appState.activeDrawer === 'skill' ? ' active' : ''),
          textContent: 'Skill',
          title: '导出 Gemini Skill 文件夹或单文件 SKILL.md',
          onClick: function () { openDrawer('skill'); },
        }),
        el('button', {
          type: 'button',
          className: 'mc-btn mc-btn-sm' + (st.chatDirty ? ' warn' : ''),
          title: st.chatDirty ? '上下文已修改/回滚，建议开新对话续写' : '开启新对话并编译续写引导词',
          disabled: Boolean(appState.busy.rotate),
          onClick: function () { void actionRotate(st.chatDirty ? 'chat_dirty' : 'manual_rotate'); },
        }, [
          el('span', { textContent: '新窗' }),
          st.chatDirty ? el('span', { className: 'mc-dirty-dot' }) : null,
        ]),
        el('button', {
          type: 'button',
          className: 'mc-btn mc-btn-sm mc-btn-icon' + (['more', 'send', 'transport', 'dock'].indexOf(appState.activeDrawer) !== -1 ? ' active' : ''),
          textContent: '⋯',
          title: '更多：抓回兜底 / 传输目录 / 贴靠设置 / 复位',
          onClick: function () { openDrawer('more'); },
        }),
      ]),
    ]);
  }

  function renderPillCapsule() {
    var st = appState.data;
    var stage = st.stage || 'idle';
    pillTimerEl = el('span', { className: 'mc-timer', textContent: formatElapsed(currentElapsedMs()) });
    return el('div', {
      className: 'mc-pill-capsule',
      title: '点击展开 Mode C 控制条',
      onClick: function () {
        appState.pillMode = false;
        render();
      },
    }, [
      el('span', { className: 'mc-status-dot' + (appState.connected ? '' : ' offline') }),
      el('span', { textContent: PIPELINE_LABELS[stage] || stage }),
      pillTimerEl,
      el('span', { className: 'mc-muted', textContent: '展开' }),
    ]);
  }

  function renderDesyncBanner() {
    var d = appState.data.desync;
    if (!d) return null;
    return el('div', { className: 'mc-desync-banner' }, [
      el('div', { className: 'mc-desync-text' }, [
        el('strong', { textContent: '状态偏离：' }),
        el('span', { textContent: d.message || d.reason || '检测到你在 Gemini 窗直接发了消息。' }),
      ]),
      el('div', { className: 'mc-desync-actions' }, [
        el('button', {
          type: 'button',
          className: 'mc-btn mc-btn-sm ok',
          textContent: '导入最新',
          disabled: Boolean(appState.busy.desync),
          onClick: function () { void actionDesync('import'); },
        }),
        el('button', {
          type: 'button',
          className: 'mc-btn mc-btn-sm',
          textContent: '忽略',
          disabled: Boolean(appState.busy.desync),
          onClick: function () { void actionDesync('dismiss'); },
        }),
        el('button', {
          type: 'button',
          className: 'mc-btn mc-btn-sm warn',
          textContent: '开新窗',
          disabled: Boolean(appState.busy.rotate),
          onClick: function () { void actionRotate('desync_reset'); },
        }),
      ]),
    ]);
  }

  function renderProofAlertBanner() {
    var p = appState.data.pendingUnverifiedReply;
    if (!p) return null;
    var missingList = Array.isArray(p.missingParts) ? p.missingParts : [];
    var missingNames = missingList.map(function (m) {
      var fp = String((m && m.partFile) || '');
      var idx = fp.lastIndexOf('/');
      return idx >= 0 ? fp.slice(idx + 1) : fp;
    }).join('、');
    return el('div', { className: 'mc-desync-banner' }, [
      el('div', { className: 'mc-desync-text' }, [
        el('strong', { textContent: '全读核验未通过：' }),
        el('span', { textContent: '仅核验 ' + p.matchedCount + '/' + p.expectedCount + ' 份（漏读 ' + (missingNames || '未知分片') + '），已拦截入库。' }),
      ]),
      el('div', { className: 'mc-desync-actions' }, [
        el('button', {
          type: 'button',
          className: 'mc-btn mc-btn-sm warn',
          textContent: '补读重试',
          disabled: Boolean(appState.busy.proof),
          onClick: function () { void actionFolderProof('retry'); },
        }),
        el('button', {
          type: 'button',
          className: 'mc-btn mc-btn-sm ok',
          textContent: '仍采用此回复',
          disabled: Boolean(appState.busy.proof),
          onClick: function () { void actionFolderProof('accept'); },
        }),
      ]),
    ]);
  }

  function renderDrawerHeader(title, badge) {
    return el('div', { className: 'mc-drawer-header' }, [
      el('div', { className: 'mc-drawer-title' }, [el('span', { textContent: title }), badge || null]),
      el('button', { type: 'button', className: 'mc-btn mc-btn-sm', textContent: '收起', onClick: closeDrawer }),
    ]);
  }

  function renderMoreDrawer() {
    var st = appState.data;
    var isActive = Boolean(ACTIVE_STAGES[st.stage]);
    return el('div', { className: 'mc-drawer' }, [
      renderDrawerHeader('快捷菜单', el('span', { className: 'mc-badge', textContent: transportLabel(st.transport) })),
      el('div', { className: 'mc-menu-grid' }, [
        el('button', { type: 'button', className: 'mc-menu-tile', onClick: function () { appState.activeDrawer = 'send'; render(); } }, [
          el('div', { className: 'mc-menu-tile-title', textContent: '抓回 / 兜底' }),
          el('div', { className: 'mc-menu-tile-desc', textContent: '一键抓回回复 / 手动粘贴提交' }),
        ]),
        el('button', { type: 'button', className: 'mc-menu-tile', onClick: function () { appState.activeDrawer = 'transport'; render(); } }, [
          el('div', { className: 'mc-menu-tile-title', textContent: '传输与目录' }),
          el('div', { className: 'mc-menu-tile-desc', textContent: 'relay-folder 路径 / 手动切换' }),
        ]),
        el('button', { type: 'button', className: 'mc-menu-tile', onClick: function () { appState.activeDrawer = 'dock'; render(); } }, [
          el('div', { className: 'mc-menu-tile-title', textContent: '贴靠设置' }),
          el('div', { className: 'mc-menu-tile-desc', textContent: '贴靠 Gemini / 选窗 / 控件探测' }),
        ]),
        el('button', {
          type: 'button',
          className: 'mc-menu-tile',
          disabled: Boolean(appState.busy.cancel),
          onClick: function () { void actionCancel(); },
        }, [
          el('div', { className: 'mc-menu-tile-title', textContent: isActive ? '取消当前回合' : '复位状态灯' }),
          el('div', { className: 'mc-menu-tile-desc', textContent: isActive ? '中断并隔离 turn_nonce' : '重置为就绪状态' }),
        ]),
      ]),
    ]);
  }

  function renderSendDrawer() {
    var st = appState.data;
    var nonceInput = el('input', {
      className: 'mc-input mono',
      placeholder: 'turn_nonce（可选，防重复提交）',
      value: appState.manualNonceDraft,
      onInput: function (e) { appState.manualNonceDraft = e.target.value; },
    });
    var replyTa = el('textarea', {
      className: 'mc-textarea',
      placeholder: '将 Gemini 回复粘贴到这里，或拖入下方 .md/.txt/.json 文件...',
      value: appState.manualReplyDraft,
      onInput: function (e) { appState.manualReplyDraft = e.target.value; },
    });
    var fileInput = el('input', {
      type: 'file',
      accept: '.md,.txt,.json',
      style: 'display:none',
      onChange: function (e) {
        var f = e.target.files && e.target.files[0];
        handleReplyFile(f);
        e.target.value = '';
      },
    });
    var dropzone = el('div', {
      className: 'mc-dropzone',
      textContent: '拖入回复文件（.md / .txt / .json），或点击选择文件',
      onClick: function () { fileInput.click(); },
      onDragover: function (e) { e.preventDefault(); dropzone.classList.add('dragover'); },
      onDragleave: function () { dropzone.classList.remove('dragover'); },
      onDrop: function (e) {
        e.preventDefault();
        dropzone.classList.remove('dragover');
        handleReplyFile(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]);
      },
    });

    return el('div', { className: 'mc-drawer' }, [
      renderDrawerHeader('抓回 / 手动兜底', el('span', { className: 'mc-badge info', textContent: st.mode.toUpperCase() })),
      el('div', { className: 'mc-section' }, [
        el('div', { className: 'mc-row' }, [
          el('button', {
            type: 'button',
            className: 'mc-btn primary',
            textContent: appState.busy.readReply ? '抓取中...' : '从桌面端抓回回复',
            disabled: Boolean(appState.busy.readReply),
            onClick: function () {
              withBusy('readReply', function () {
                return api('/api/mode-c/bridge/read-reply', {
                  method: 'POST',
                  body: {
                    targetHwnd: appState.selectedHwnd || undefined,
                    turnNonce: appState.manualNonceDraft.trim() || undefined,
                    commit: true,
                  },
                })
                  .then(function (res) {
                    if (res && res.text) appState.manualReplyDraft = res.text;
                    toast(res && res.ok ? '已抓回并提交本轮回复' : '抓取完成', 'ok');
                    return refreshState();
                  })
                  .catch(function (err) {
                    toast('抓取失败：' + err.message, 'warn');
                  });
              });
            },
          }),
          el('button', {
            type: 'button',
            className: 'mc-btn',
            textContent: '复制提示词',
            onClick: function () {
              var txt = appState.manualPromptDraft || st.lastCompiledPrompt || '';
              if (!txt) { toast('暂无已编译提示词', 'warn'); return; }
              void copyText(txt).then(function (ok) { toast(ok ? '已复制本轮提示词' : '复制失败', ok ? 'ok' : 'error'); });
            },
          }),
          ACTIVE_STAGES[st.stage] || st.stage === 'error'
            ? el('button', {
                type: 'button',
                className: 'mc-btn ' + (st.stage === 'error' ? 'warn' : 'danger'),
                textContent: st.stage === 'error' ? '复位红灯' : '取消',
                onClick: actionCancel,
              })
            : null,
        ]),
        st.stage === 'error' && (st.pipeline && (st.pipeline.error || st.pipeline.detail))
          ? el('div', { className: 'mc-note danger', style: 'margin-top:6px;', textContent: '上次状态：' + (st.pipeline.error || st.pipeline.detail) })
          : null,
      ]),
      el('div', { className: 'mc-section' }, [
        el('div', { className: 'mc-section-title' }, [
          el('span', { textContent: '手动粘贴 / 拖入回传' }),
          st.backupsCount ? el('span', { className: 'mc-badge', textContent: '备份 ' + st.backupsCount }) : null,
        ]),
        nonceInput,
        el('div', { style: 'margin-top:6px;' }, replyTa),
        el('div', { style: 'margin-top:6px;' }, [dropzone, fileInput]),
        el('div', { className: 'mc-row', style: 'margin-top:6px;' }, [
          el('button', { type: 'button', className: 'mc-btn ok', textContent: '提交回传回复', disabled: Boolean(appState.busy.commit), onClick: actionCommitManual }),
          el('button', { type: 'button', className: 'mc-btn', textContent: '清空', onClick: function () { appState.manualReplyDraft = ''; render(); } }),
        ]),
      ]),
    ]);
  }

  function renderTransportDrawer() {
    var st = appState.data;
    var defaultRelayPath = st.defaultRelayFolderPath || '';
    var initialFolderPath = appState.folderPathDraft || (st.folder && st.folder.path) || defaultRelayPath;
    var folderPathInput = el('input', {
      className: 'mc-input mono',
      placeholder: defaultRelayPath || 'D:\\NekoPaper\\relay-folder',
      value: initialFolderPath,
      onInput: function (e) { appState.folderPathDraft = e.target.value; },
      onChange: function (e) { appState.folderPathDraft = e.target.value; },
    });
    var folderToggle = el('input', {
      type: 'checkbox',
      checked: Boolean(appState.folderEnabledDraft),
      onChange: function (e) { appState.folderEnabledDraft = e.target.checked; },
    });
    var proofToggle = el('input', {
      type: 'checkbox',
      checked: Boolean(appState.folderRequireProofDraft),
      onChange: function (e) {
        var next = e.target.checked;
        appState.folderRequireProofDraft = next;
        void actionSaveFolder(
          folderPathInput.value,
          next ? '已开启分片全读核验码（下一轮生效）' : '已关闭分片全读核验码（下一轮生效）'
        );
      },
    });

    return el('div', { className: 'mc-drawer' }, [
      renderDrawerHeader('传输与挂载目录', el('span', { className: 'mc-badge', textContent: transportLabel(st.transport) })),
      el('div', { className: 'mc-section' }, [
        el('div', { className: 'mc-preset-list', style: 'max-height:none;' },
          TRANSPORT_OPTIONS.map(function (opt) {
            var active = st.transport === opt.id;
            return el('label', {
              className: 'mc-preset-item',
              style: active ? 'border-color: var(--mc-accent); background: var(--mc-accent-soft);' : '',
            }, [
              el('input', { type: 'radio', name: 'mc-transport', checked: active, onChange: function () { void actionSetTransport(opt.id); } }),
              el('div', { className: 'mc-preset-meta' }, [
                el('div', { className: 'mc-preset-title', textContent: opt.label }),
                el('div', { className: 'mc-preset-desc', textContent: opt.desc }),
              ]),
            ]);
          })
        ),
      ]),
      el('div', { className: 'mc-section' }, [
        el('div', { className: 'mc-section-title' }, [
          el('span', { textContent: 'relay-folder 挂载目录' }),
          el('span', { className: 'mc-badge warn', textContent: '仅限桌面端' }),
        ]),
        el('label', { className: 'mc-row', style: 'cursor:pointer; margin-bottom:6px;' }, [folderToggle, el('span', { textContent: '启用桌面端文件夹通道' })]),
        el('label', { className: 'mc-row', style: 'cursor:pointer; margin-bottom:4px;' }, [proofToggle, el('span', { textContent: '开启分片全读核验码（2 位短码，默认关闭）' })]),
        el('div', {
          className: 'mc-note',
          style: 'margin-bottom:8px;',
          textContent: '关闭时按顺序逐份读完直接写作，省去「整理验证码」耗时；开启后每片末尾附 2 位短码强制校验防漏读。',
        }),
        folderPathInput,
        st.folder && (st.folder.cloudWarning || st.folder.cloudSyncWarning)
          ? el('div', { className: 'mc-note danger', style: 'margin-top:6px;', textContent: st.folder.cloudWarning || st.folder.cloudSyncWarning })
          : null,
        el('div', { className: 'mc-row', style: 'margin-top:6px;' }, [
          el('button', {
            type: 'button',
            className: 'mc-btn primary mc-btn-sm',
            textContent: '保存目录配置',
            disabled: Boolean(appState.busy.folder),
            onClick: function () { void actionSaveFolder(folderPathInput.value); },
          }),
          el('button', {
            type: 'button',
            className: 'mc-btn mc-btn-sm',
            textContent: '复制路径',
            title: '复制目录路径，方便粘贴到 Gemini Desktop 的 Connected folders 窗口',
            onClick: function () {
              var p = (folderPathInput.value || defaultRelayPath || '').trim();
              if (!p) { toast('当前没有可复制的路径', 'warn'); return; }
              void copyText(p).then(function (ok) {
                toast(ok ? '已复制目录路径，可直接粘贴到 Gemini 挂载' : '复制失败，请手动选中复制', ok ? 'ok' : 'warn');
              });
            },
          }),
        ]),
      ]),
    ]);
  }

  function renderDockDrawer() {
    var st = appState.data;
    var probe = appState.probeResult;
    var probeChecks = [
      { key: 'inputFound', label: '输入框' },
      { key: 'sendFound', label: '发送' },
      { key: 'stopFound', label: '停止' },
      { key: 'copyFound', label: '复制' },
      { key: 'newChatFound', label: '新对话' },
    ];
    var winSelect = el('select', { className: 'mc-select', onChange: function (e) { appState.selectedHwnd = e.target.value; } }, [
      el('option', { value: '', textContent: appState.windows.length ? '选择目标窗口...' : '请先点击「列出窗口」扫描' }),
    ].concat(
      appState.windows.map(function (w) {
        return el('option', {
          value: String(w.hwnd),
          textContent: (w.isLikelyMainGemini ? '★ ' : '') + '[' + (w.processName || 'win') + '] ' + (w.title || '(无标题)'),
          selected: String(w.hwnd) === String(appState.selectedHwnd),
        });
      })
    ));

    return el('div', { className: 'mc-drawer' }, [
      renderDrawerHeader('贴靠设置', el('span', { className: 'mc-badge', textContent: (st.dock && st.dock.mode) || 'free' })),
      el('div', { className: 'mc-section' }, [
        el('div', { className: 'mc-grid-2' },
          DOCK_OPTIONS.map(function (opt) {
            var isCurrent = st.dock && st.dock.mode === opt.action;
            return el('button', {
              type: 'button',
              className: 'mc-btn' + (isCurrent ? ' active' : ''),
              textContent: opt.label,
              disabled: Boolean(appState.busy['dock_' + opt.action]),
              onClick: function () { void actionDock(opt.action); },
            });
          })
        ),
        el('div', { className: 'mc-row', style: 'margin-top:8px;' }, [
          el('button', { type: 'button', className: 'mc-btn mc-btn-sm', textContent: '列出窗口', disabled: Boolean(appState.busy.dock_list), onClick: function () { void actionDock('list'); } }),
          el('button', { type: 'button', className: 'mc-btn mc-btn-sm' + (appState.dockSide === 'left' ? ' active' : ''), textContent: '贴左侧', onClick: function () { appState.dockSide = 'left'; render(); } }),
          el('button', { type: 'button', className: 'mc-btn mc-btn-sm' + (appState.dockSide === 'right' ? ' active' : ''), textContent: '贴右侧', onClick: function () { appState.dockSide = 'right'; render(); } }),
          el('button', {
            type: 'button',
            className: 'mc-btn mc-btn-sm primary',
            textContent: appState.busy.probe ? '探测中...' : '探测控件',
            disabled: Boolean(appState.busy.probe),
            onClick: actionProbeBridge,
          }),
        ]),
        el('div', { style: 'margin-top:6px;' }, winSelect),
        probe
          ? el('div', { style: 'margin-top:6px;' }, [
              probe.error
                ? el('div', { className: 'mc-note danger', textContent: '探测异常：' + probe.error })
                : el('div', { className: 'mc-probe-grid' },
                    probeChecks.map(function (c) {
                      var ok = Boolean(probe[c.key]);
                      return el('span', { className: 'mc-badge ' + (ok ? 'ok' : 'warn'), textContent: (ok ? '✓ ' : '✗ ') + c.label });
                    })
                  ),
            ])
          : null,
      ]),
    ]);
  }

  function renderSkillDrawer() {
    var status = appState.skillStatus || {};
    var synced = Boolean(status.inSync !== undefined ? status.inSync : status.synced);
    var shortHash = String(status.currentHash || status.hash || '待计算').slice(0, 12);
    var builtins = extractBuiltins(appState.skillPresets).filter(function (p) {
      return Boolean(p && ALLOWED_BUILTIN_PRESET_IDS[p.id]);
    });
    var staticBlocks = extractStaticBlocks(appState.skillPresets);
    var selectedSet = {};
    if (Array.isArray(appState.skillPrefs.selectedIds)) {
      appState.skillPrefs.selectedIds.forEach(function (id) {
        if (ALLOWED_BUILTIN_PRESET_IDS[id] && id !== 'folder-protocol-desktop') selectedSet[id] = true;
      });
    } else {
      builtins.forEach(function (p) {
        if (ALLOWED_BUILTIN_PRESET_IDS[p.id] && p.id !== 'folder-protocol-desktop') selectedSet[p.id] = true;
      });
    }

    function togglePreset(id, checked) {
      var next = {};
      builtins.forEach(function (p) { if (selectedSet[p.id]) next[p.id] = true; });
      if (checked) next[id] = true;
      else delete next[id];
      appState.skillPrefs.selectedIds = Object.keys(next);
      persistSkillPrefs();
      render();
    }

    var badge = el('span', { className: 'mc-badge ' + (synced ? 'ok' : 'warn'), textContent: (synced ? '已同步 ' : '需重导 ') + shortHash });

    return el('div', { className: 'mc-drawer' }, [
      renderDrawerHeader('Skill 写作预设导出中心', badge),

      // Explicit Screenshot 2 guidance!
      el('div', { className: 'mc-note info', style: 'margin-bottom:8px;' }, [
        el('strong', { textContent: 'Gemini 桌面端上传要求：' }),
        el('span', { textContent: 'Upload skill 仅接受「文件夹」或「单个 .md 文件」（不接受 .zip）。请优先使用下方「导出文件夹（推荐）」直接拖入！' }),
      ]),

      el('div', { className: 'mc-section' }, [
        el('div', { className: 'mc-row', style: 'justify-content:space-between; margin-bottom:6px;' }, [
          el('span', { className: 'mc-muted', textContent: 'kebab-case 技能目录名：' }),
          el('a', { className: 'mc-link', href: GEMINI_SKILLS_URL, target: '_blank', rel: 'noopener noreferrer', textContent: '打开 Gemini Skills ↗' }),
        ]),
        el('input', {
          className: 'mc-input mono',
          placeholder: 'tavern-rp-writer',
          value: appState.skillPrefs.skillName || 'tavern-rp-writer',
          onInput: function (e) { appState.skillPrefs.skillName = e.target.value; persistSkillPrefs(); },
        }),
        el('div', { className: 'mc-row', style: 'margin-top:8px;' }, [
          el('button', {
            type: 'button',
            className: 'mc-btn primary mc-btn-lg',
            textContent: appState.busy.skill_folder ? '正在导出...' : '导出文件夹（推荐）',
            disabled: Boolean(appState.busy.skill_folder),
            onClick: actionExportSkillFolder,
          }),
          el('button', {
            type: 'button',
            className: 'mc-btn mc-btn-lg',
            textContent: '打开文件夹位置',
            disabled: Boolean(appState.busy.skill_open),
            onClick: actionOpenSkillFolder,
          }),
        ]),
        el('div', { className: 'mc-row', style: 'margin-top:6px;' }, [
          el('button', {
            type: 'button',
            className: 'mc-btn ok',
            textContent: appState.busy.skill_single ? '生成中...' : '下载单文件 SKILL.md',
            disabled: Boolean(appState.busy.skill_single),
            onClick: actionExportSkillSingle,
          }),
        ]),
        appState.lastExportResult && appState.lastExportResult.folderPath
          ? el('div', { className: 'mc-path-box', textContent: '已导出目录：' + appState.lastExportResult.folderPath })
          : null,
        status.lastExportedAt
          ? el('div', { className: 'mc-muted', style: 'margin-top:4px;', textContent: '上次导出：' + status.lastExportedAt })
          : null,
      ]),

      el('div', { className: 'mc-section' }, [
        el('div', { className: 'mc-section-title' }, [
          el('span', { textContent: '酒馆常用写作预设（内置）' }),
          el('button', { type: 'button', className: 'mc-btn mc-btn-sm', textContent: '刷新', onClick: function () { void refreshSkillInfo(); } }),
        ]),
        builtins.length === 0
          ? el('div', { className: 'mc-muted', textContent: '正在加载预设列表...' })
          : el('div', { className: 'mc-preset-list' },
              builtins.map(function (p) {
                var isFolder = p.id === 'folder-protocol-desktop';
                var checked = isFolder ? Boolean(appState.skillPrefs.includeFolderProtocol) : Boolean(selectedSet[p.id]);
                return el('label', { className: 'mc-preset-item' }, [
                  el('input', {
                    type: 'checkbox',
                    checked: checked,
                    onChange: function (e) {
                      if (isFolder) {
                        appState.skillPrefs.includeFolderProtocol = e.target.checked;
                        persistSkillPrefs();
                        render();
                      } else {
                        togglePreset(p.id, e.target.checked);
                      }
                    },
                  }),
                  el('div', { className: 'mc-preset-meta' }, [
                    el('div', { className: 'mc-preset-title' }, [
                      el('span', { textContent: p.title || p.id }),
                      p.category ? el('span', { className: 'mc-badge', textContent: p.category }) : null,
                      isFolder ? el('span', { className: 'mc-badge warn', textContent: '仅限桌面端' }) : null,
                    ]),
                    el('div', { className: 'mc-preset-desc', textContent: p.description || '' }),
                  ]),
                ]);
              })
            ),
      ]),

      el('div', { className: 'mc-section' }, [
        el('div', { className: 'mc-section-title', textContent: '酒馆预设静态块' }),
        el('div', { className: 'mc-note info', textContent: '已默认不再打包进 Skill（每轮输入分片 to_gemini/turn_<nonce>_part01..N.md 已动态包含完整预设，避免重复吃 Token 与未展开宏干扰）。' }),
      ]),

      el('div', { className: 'mc-section' }, [
        el('label', { className: 'mc-row', style: 'cursor:pointer;' }, [
          el('input', { type: 'checkbox', checked: Boolean(appState.skillPrefs.includeMvuContract), onChange: function (e) { appState.skillPrefs.includeMvuContract = e.target.checked; persistSkillPrefs(); } }),
          el('span', { textContent: '包含 MVU 状态变量增量契约说明（<update>）' }),
        ]),
        el('textarea', {
          className: 'mc-textarea',
          style: 'min-height:50px; margin-top:6px;',
          placeholder: '可选：补充个人文风备注...',
          value: appState.skillPrefs.customNotes || '',
          onInput: function (e) { appState.skillPrefs.customNotes = e.target.value; persistSkillPrefs(); },
        }),
      ]),
    ]);
  }

  function renderGuideDrawer() {
    var probe = appState.probeResult;
    var agyInfo = appState.agyImportInfo;
    var probeChecks = [
      { key: 'inputFound', label: '输入框' },
      { key: 'sendFound', label: '发送' },
      { key: 'stopFound', label: '停止' },
      { key: 'copyFound', label: '复制' },
      { key: 'newChatFound', label: '新对话' },
    ];

    return el('div', { className: 'mc-drawer' }, [
      renderDrawerHeader('向导、导入与 UIA 探测', el('span', { className: 'mc-badge info', textContent: 'Mode C' })),

      el('div', { className: 'mc-section' }, [
        el('div', { className: 'mc-section-title' }, [
          el('span', { textContent: '从原 Tavern-In-AGY 只读导入数据' }),
          agyInfo && agyInfo.available
            ? el('span', { className: 'mc-badge ok', textContent: '已检测到原数据' })
            : el('span', { className: 'mc-badge', textContent: '未检测到或未扫描' }),
        ]),
        el('div', { className: 'mc-muted', style: 'margin-bottom:6px;', textContent: '严格只读复制角色卡、预设、世界书与玩家人设至 Tavern-Gemini-Desktop/data/tavern/，绝不修改原目录。' }),
        el('div', { className: 'mc-row' }, [
          el('button', {
            type: 'button',
            className: 'mc-btn primary',
            textContent: appState.busy.agy_import ? '正在导入...' : '一键从原 AGY 只读导入',
            disabled: Boolean(appState.busy.agy_import) || (agyInfo && agyInfo.available === false),
            onClick: actionImportFromAgy,
          }),
          el('button', { type: 'button', className: 'mc-btn mc-btn-sm', textContent: '重新检测', onClick: function () { void refreshAgyImportInfo(); } }),
        ]),
      ]),

      el('div', { className: 'mc-section' }, [
        el('div', { className: 'mc-section-title' }, [
          el('span', { textContent: 'UIA 控件健康探测' }),
          el('button', {
            type: 'button',
            className: 'mc-btn primary mc-btn-sm',
            textContent: appState.busy.probe ? '探测中...' : '立即探测',
            disabled: Boolean(appState.busy.probe),
            onClick: actionProbeBridge,
          }),
        ]),
        probe
          ? el('div', {}, [
              probe.error
                ? el('div', { className: 'mc-note danger', textContent: '探测异常：' + probe.error })
                : el('div', { className: 'mc-probe-grid' },
                    probeChecks.map(function (c) {
                      var ok = Boolean(probe[c.key]);
                      return el('span', { className: 'mc-badge ' + (ok ? 'ok' : 'warn'), textContent: (ok ? '✓ ' : '✗ ') + c.label });
                    })
                  ),
              el('div', { className: 'mc-row', style: 'margin-top:5px;' }, [
                el('span', { className: 'mc-badge ' + (probe.webExtensionConnected ? 'ok' : ''), textContent: probe.webExtensionConnected ? 'MV3 扩展在线' : 'MV3 扩展未连接' }),
                probe.lastExtProbe ? el('span', { className: 'mc-muted mono', textContent: '扩展探测：' + JSON.stringify(probe.lastExtProbe).slice(0, 100) }) : null,
              ]),
              probe.matchedLabels && typeof probe.matchedLabels === 'object'
                ? el('div', { className: 'mc-muted mono', style: 'margin-top:4px;', textContent: JSON.stringify(probe.matchedLabels) })
                : null,
            ])
          : el('div', { className: 'mc-muted', textContent: '点击「立即探测」检测 Gemini 桌面端 UIA 控件可用性（无副作用）。' }),
      ]),

      el('div', { className: 'mc-section' }, [
        el('div', { className: 'mc-section-title', textContent: '5步上手检查清单' }),
        el('div', { className: 'mc-checklist' },
          ONBOARDING_STEPS.map(function (step) {
            var checked = Boolean(appState.onboarding[step.id]);
            return el('label', { className: 'mc-check-item' + (checked ? ' done' : '') }, [
              el('input', {
                type: 'checkbox',
                checked: checked,
                onChange: function (e) {
                  appState.onboarding[step.id] = e.target.checked;
                  safeStorageSet(window.localStorage, CHECKLIST_STORAGE_KEY, JSON.stringify(appState.onboarding));
                  render();
                },
              }),
              el('span', { textContent: step.label }),
            ]);
          })
        ),
      ]),

      el('div', { className: 'mc-section' }, [
        el('div', { className: 'mc-section-title', textContent: '快捷键冲突提醒' }),
        el('div', { className: 'mc-note warn' },
          HOTKEY_WARNINGS.map(function (h, i) {
            return el('div', { style: i ? 'margin-top:3px;' : '' }, [
              el('strong', { className: 'mono', textContent: h.key }),
              el('span', { textContent: ' — ' + h.note }),
            ]);
          })
        ),
      ]),
    ]);
  }

  var isPointerDownInRoot = false;
  var pendingDeferredRender = false;
  var pointerGuardTimer = null;

  function flushDeferredRender() {
    if (!pendingDeferredRender || isPointerDownInRoot) return;
    pendingDeferredRender = false;
    render();
  }

  function render(forceImmediate) {
    if (!rootEl) return;
    // Never wipe #mc-root DOM mid-click (between pointerdown and pointerup/click)
    // when background SSE or dock_state arrives, otherwise Edge/Chrome drops the click!
    if (!forceImmediate && isPointerDownInRoot) {
      pendingDeferredRender = true;
      return;
    }
    var activeEl = document.activeElement;
    var isTextInput =
      activeEl &&
      rootEl.contains(activeEl) &&
      (activeEl.tagName === 'TEXTAREA' ||
        (activeEl.tagName === 'INPUT' &&
          activeEl.type !== 'checkbox' &&
          activeEl.type !== 'radio' &&
          activeEl.type !== 'button' &&
          activeEl.type !== 'submit' &&
          activeEl.type !== 'range'));
    if (!forceImmediate && isTextInput) {
      pendingDeferredRender = true;
      return;
    }
    pendingDeferredRender = false;
    rootEl.innerHTML = '';
    var authBar = renderAuthBar();
    if (authBar) rootEl.appendChild(authBar);
    rootEl.appendChild(renderTopbar());
    rootEl.appendChild(renderPillCapsule());
    var desyncBanner = renderDesyncBanner();
    if (desyncBanner) rootEl.appendChild(desyncBanner);
    var proofBanner = renderProofAlertBanner();
    if (proofBanner) rootEl.appendChild(proofBanner);

    if (appState.activeDrawer && !appState.pillMode) {
      rootEl.appendChild(el('div', { className: 'mc-sheet-backdrop', onClick: closeDrawer }));
      if (appState.activeDrawer === 'more') rootEl.appendChild(renderMoreDrawer());
      else if (appState.activeDrawer === 'send') rootEl.appendChild(renderSendDrawer());
      else if (appState.activeDrawer === 'transport') rootEl.appendChild(renderTransportDrawer());
      else if (appState.activeDrawer === 'dock') rootEl.appendChild(renderDockDrawer());
      else if (appState.activeDrawer === 'skill') rootEl.appendChild(renderSkillDrawer());
      else rootEl.appendChild(renderMoreDrawer());
    }

    syncRootClasses();
    syncTheme();
  }

  function mount() {
    if (rootEl) return;
    rootEl = el('div', { id: 'mc-root' });
    rootEl.addEventListener('pointerdown', function () {
      isPointerDownInRoot = true;
      if (pointerGuardTimer) clearTimeout(pointerGuardTimer);
      pointerGuardTimer = setTimeout(function () {
        isPointerDownInRoot = false;
        flushDeferredRender();
      }, 1500);
    }, true);
    var releasePointerGuard = function () {
      if (!isPointerDownInRoot) return;
      isPointerDownInRoot = false;
      if (pointerGuardTimer) {
        clearTimeout(pointerGuardTimer);
        pointerGuardTimer = null;
      }
      setTimeout(flushDeferredRender, 0);
    };
    window.addEventListener('pointerup', releasePointerGuard, true);
    window.addEventListener('pointercancel', releasePointerGuard, true);
    rootEl.addEventListener('focusout', function () {
      setTimeout(flushDeferredRender, 50);
    }, true);
    document.body.insertBefore(rootEl, document.body.firstChild);
    render(true);
    startDomObserver();

    window.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && appState.activeDrawer) {
        closeDrawer();
      }
    });

    setInterval(function () {
      if (!ACTIVE_STAGES[appState.data.stage] || !appState.timerStartedAt) return;
      var txt = formatElapsed(Date.now() - appState.timerStartedAt);
      if (topbarTimerEl) topbarTimerEl.textContent = txt;
      if (pillTimerEl) pillTimerEl.textContent = txt;
    }, 500);

    window.addEventListener('resize', updateTopbarOffset);

    if (currentToken) {
      connectSse();
      void refreshState();
      void refreshSkillInfo();
      void refreshAgyImportInfo();
    }
  }

  window.__TAVERN_MODE_C__ = {
    getState: function () { return appState.data; },
    getToken: function () { return currentToken; },
    openDrawer: function (name) {
      appState.pillMode = false;
      appState.activeDrawer = name;
      if (name === 'skill' && !appState.skillPresets) void refreshSkillInfo();
      if ((name === 'more' || name === 'guide') && !appState.agyImportInfo) void refreshAgyImportInfo();
      render();
    },
    closeDrawer: closeDrawer,
    send: actionSend,
    cancel: actionCancel,
    rotate: actionRotate,
    setMode: actionToggleMode,
    importFromAgy: actionImportFromAgy,
    refresh: refreshState,
    toast: toast,
    api: api,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount, { once: true });
  } else {
    mount();
  }
})();
