import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import readline from 'node:readline';

const REGULAR_BROWSER_TITLE_RE =
  /(?:-\s*(?:Google\s*Chrome|Microsoft[\s\u200b\u200c\u200d\ufeff]*Edge)\b|和另外\s*\d+\s*个页面|and\s+\d+\s+more\s+pages|GitHub|chuangliulzy\/NekoPaper)/i;

const STANDALONE_COMPANION_TITLE_RE =
  /^(?:NekoPaper|TavernInAGY|Tavern Mode C|Tavern-Gemini)(?:\s*[·\-—]\s*(?:Mode C|Standalone|伴侣面板))?$/i;

const COMPANION_OR_REPO_NOISE_RE =
  /NekoPaper|TavernInAGY|Tavern Mode C|Tavern-Gemini|GitHub/i;

export function isRegularBrowserWindowTitle(title) {
  return REGULAR_BROWSER_TITLE_RE.test(String(title || '').trim());
}

/**
 * Matches ONLY our standalone `--app` window (supports BOTH Google Chrome & Microsoft Edge),
 * and strictly rejects normal multi-tab Chrome/Edge browser windows (even when viewing
 * github.com/chuangliulzy/NekoPaper or any tab whose title contains "NekoPaper").
 */
export function isStandaloneCompanionWindow(win) {
  if (!win || typeof win !== 'object') return false;
  const title = String(win.title || '').trim();
  if (!title) return false;
  if (isRegularBrowserWindowTitle(title)) return false;
  const proc = String(win.processName || '').toLowerCase();
  const isChromiumApp = Boolean(win.isBrowser) || proc === 'chrome' || proc === 'msedge';
  if (!isChromiumApp) return false;
  return STANDALONE_COMPANION_TITLE_RE.test(title);
}

/**
 * Resolves our standalone NekoPaper companion window across Chrome and Edge.
 * Priority: exact launched PID -> newly spawned matching browser process -> any standalone app window.
 */
export function resolveCompanionWindow(wins, { preferredHwnd, preferredPid, preferredProcess, excludeHwnds, targetHwnd } = {}) {
  const list = Array.isArray(wins) ? wins : [];
  const excluded = excludeHwnds instanceof Set ? excludeHwnds : new Set(excludeHwnds || []);
  const targetNum = Number(targetHwnd) || 0;
  const prefHwndNum = Number(preferredHwnd) || 0;
  const prefPidNum = Number(preferredPid) || 0;
  const prefProc = String(preferredProcess || '').toLowerCase();

  const candidates = list.filter((w) => {
    const h = Number(w?.hwnd) || 0;
    if (!h || h === targetNum) return false;
    return isStandaloneCompanionWindow(w);
  });
  if (candidates.length === 0) return null;

  if (prefHwndNum) {
    const exactHwnd = candidates.find((w) => Number(w.hwnd) === prefHwndNum);
    if (exactHwnd) return exactHwnd;
  }
  if (prefPidNum) {
    const exactPid = candidates.find((w) => Number(w.pid) === prefPidNum);
    if (exactPid) return exactPid;
  }
  const fresh = candidates.filter((w) => !excluded.has(Number(w.hwnd)));
  if (prefProc) {
    const freshSameProc = fresh.find((w) => String(w.processName || '').toLowerCase() === prefProc);
    if (freshSameProc) return freshSameProc;
    const anySameProc = candidates.find((w) => String(w.processName || '').toLowerCase() === prefProc);
    if (anySameProc) return anySameProc;
  }
  return fresh[0] || candidates[0] || null;
}

/**
 * Resolves the target Gemini window strictly:
 * 1. Native Gemini Desktop process (highest priority, never a regular browser).
 * 2. Fallback: browser Gemini web window ONLY if title is genuinely Gemini and NOT NekoPaper/GitHub.
 */
export function resolveGeminiTargetWindow(wins) {
  const list = Array.isArray(wins) ? wins : [];
  const nativeGemini =
    list.find((w) => w && w.isGeminiProcess && w.isLikelyMainGemini) ||
    list.find((w) => w && w.isGeminiProcess && !w.isToolWindow);
  if (nativeGemini) return nativeGemini;

  return (
    list.find((w) => {
      if (!w || !w.isLikelyMainGemini) return false;
      if (isStandaloneCompanionWindow(w)) return false;
      const title = String(w.title || '');
      if (COMPANION_OR_REPO_NOISE_RE.test(title)) return false;
      return /\bGemini\b/i.test(title);
    }) || null
  );
}

const DEFAULT_CMD_TIMEOUT_MS = 12_000;
const EXT_HEARTBEAT_TTL_MS = 25_000;

/**
 * Unified transport bridge manager:
 * 1. Optional native Windows bridge (`bin/gemini-win-bridge.exe`) talking JSON-lines over stdin/stdout.
 *    Gracefully degrades to `unavailable` when exe is absent so daemon works in manual/web mode.
 * 2. Optional Chrome/Edge MV3 Web Extension HTTP long-poll/queue relay state (`/api/ext/*`).
 */
export class BridgeClient extends EventEmitter {
  constructor(options = {}) {
    super();
    this.exePath = options.exePath;
    this.selectorsPath = options.selectorsPath;
    this.proc = null;
    this.rl = null;
    this.nextId = 1;
    this.pending = new Map();
    this.lastError = null;
    this.started = false;

    // MV3 Extension relay state
    this.extLastSeenAt = 0;
    this.extMeta = null;
    this.extCommandQueue = [];
    this.extWaiters = [];
  }

  isExePresent() {
    return Boolean(this.exePath && fs.existsSync(this.exePath));
  }

  getStatus() {
    const extConnected = this.isExtensionConnected();
    return {
      winBridge: {
        available: this.isExePresent(),
        running: Boolean(this.proc && !this.proc.killed),
        exePath: this.exePath || null,
        lastError: this.lastError,
      },
      webExtension: {
        connected: extConnected,
        lastSeenAt: this.extLastSeenAt || null,
        queuedCommands: this.extCommandQueue.length,
        meta: this.extMeta,
      },
    };
  }

  ensureStarted() {
    if (this.proc && !this.proc.killed) return true;
    if (!this.isExePresent()) {
      this.lastError = 'bin/gemini-win-bridge.exe 尚未构建，桌面端 UIA/停靠自动降级为不可用（可运行 npm run build:win-bridge 或使用手动/网页扩展模式）。';
      return false;
    }

    const args = [];
    if (this.selectorsPath && fs.existsSync(this.selectorsPath)) {
      args.push('--selectors', this.selectorsPath);
    }

    try {
      const child = spawn(this.exePath, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
      this.proc = child;
      this.started = true;
      this.lastError = null;

      this.rl = readline.createInterface({ input: child.stdout });
      this.rl.on('line', (line) => this._handleStdoutLine(line));

      child.stderr.on('data', (chunk) => {
        const msg = chunk.toString('utf8').trim();
        if (msg) {
          this.lastError = msg.slice(0, 400);
          this.emit('bridge_stderr', msg);
        }
      });

      child.on('exit', (code, signal) => {
        this.proc = null;
        this.rl?.close();
        this.rl = null;
        const reason = `gemini-win-bridge exited (code=${code}, signal=${signal})`;
        for (const [, waiter] of this.pending) {
          clearTimeout(waiter.timer);
          waiter.reject(new Error(reason));
        }
        this.pending.clear();
        this.emit('bridge_exit', { code, signal });
      });

      child.on('error', (err) => {
        this.lastError = err.message;
        this.proc = null;
      });
      return true;
    } catch (err) {
      this.lastError = err.message;
      this.proc = null;
      return false;
    }
  }

  _handleStdoutLine(line) {
    const trimmed = String(line || '').trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      this.emit('bridge_log', trimmed);
      return;
    }

    if (msg.id !== undefined && this.pending.has(msg.id)) {
      const waiter = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      clearTimeout(waiter.timer);
      if (msg.ok === false || msg.error) {
        waiter.reject(new Error(String(msg.error || 'Bridge command failed')));
      } else {
        waiter.resolve(msg);
      }
      return;
    }

    if (msg.event) {
      this.emit('bridge_event', msg);
    }
  }

  async sendCommand(cmd, params = {}, timeoutMs = DEFAULT_CMD_TIMEOUT_MS) {
    if (!this.ensureStarted()) {
      return {
        ok: false,
        unavailable: true,
        error: this.lastError || 'Windows bridge unavailable',
      };
    }

    const id = this.nextId++;
    const payload = JSON.stringify({ id, cmd, ...params }) + '\n';

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, timeout: true, error: `Bridge command "${cmd}" timed out after ${timeoutMs}ms` });
      }, timeoutMs);
      this.pending.set(id, {
        timer,
        resolve: (data) => resolve({ ok: true, ...data }),
        reject: (err) => resolve({ ok: false, error: err.message }),
      });
      try {
        this.proc.stdin.write(payload);
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        resolve({ ok: false, error: err.message });
      }
    });
  }

  async listWindows() {
    return this.sendCommand('list-windows');
  }

  async probeUi(targetHwnd) {
    return this.sendCommand('probe-ui', targetHwnd ? { targetHwnd } : {});
  }

  async dockControl({ action, targetHwnd, companionHwnd, side, sidebarWidth }) {
    if (action === 'list') return this.listWindows();
    if (action === 'free' || action === 'undock') return this.sendCommand('undock');
    if (action === 'pill') return this.sendCommand('set-mode', { mode: 'pill' });

    const toNum = (v) => {
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v;
      if (typeof v === 'string' && v.trim()) {
        const parsed = v.trim().startsWith('0x') || v.trim().startsWith('0X')
          ? parseInt(v.trim(), 16)
          : Number(v.trim());
        if (Number.isFinite(parsed) && parsed > 0) return parsed;
      }
      return null;
    };

    let resolvedTarget = toNum(targetHwnd);
    let resolvedCompanion = toNum(companionHwnd);

    // Auto-resolve target Gemini main window & our own NekoPaper standalone app window (Chrome or Edge)
    if (!resolvedTarget || !resolvedCompanion) {
      const listRes = await this.listWindows();
      const wins = Array.isArray(listRes?.windows) ? listRes.windows : [];
      if (!resolvedTarget && wins.length > 0) {
        const gemWin = resolveGeminiTargetWindow(wins);
        if (gemWin) resolvedTarget = toNum(gemWin.hwnd);
      }
      if (!resolvedCompanion && wins.length > 0) {
        const selfWin = resolveCompanionWindow(wins, { targetHwnd: resolvedTarget });
        if (selfWin) resolvedCompanion = toNum(selfWin.hwnd);
      }
    } else if (resolvedCompanion) {
      // Safety guard: refuse to dock a normal daily Chrome/Edge browser window by mistake
      const listRes = await this.listWindows();
      const wins = Array.isArray(listRes?.windows) ? listRes.windows : [];
      const matched = wins.find((w) => toNum(w.hwnd) === resolvedCompanion);
      if (matched && !isStandaloneCompanionWindow(matched)) {
        const safeSelf = resolveCompanionWindow(wins, { targetHwnd: resolvedTarget });
        resolvedCompanion = safeSelf ? toNum(safeSelf.hwnd) : null;
      }
    }

    if (!resolvedTarget) {
      return { ok: false, error: '未找到 Gemini 主窗口。请先打开 Gemini 桌面端，再点击「列出窗口」。' };
    }
    if (!resolvedCompanion) {
      return { ok: false, error: '未识别到独立的 NekoPaper 应用窗口（已自动忽略日常 Chrome/Edge 浏览窗口），请确认通过 npm start 启动独立窗口。' };
    }

    if (action === 'snap') {
      return this.sendCommand('snap-together', {
        targetHwnd: resolvedTarget,
        companionHwnd: resolvedCompanion,
        side: side || 'right',
        sidebarWidth: sidebarWidth || 430,
      });
    }
    const dockParams = {
      targetHwnd: resolvedTarget,
      companionHwnd: resolvedCompanion,
      side: side || 'right',
    };
    if (Number.isFinite(Number(sidebarWidth)) && Number(sidebarWidth) >= 220) {
      dockParams.sidebarWidth = Math.round(Number(sidebarWidth));
    }
    return this.sendCommand('dock', dockParams);
  }

  async sendText(text, targetHwnd) {
    return this.sendCommand('send-text', { text, ...(targetHwnd ? { targetHwnd } : {}) }, 35_000);
  }

  async readReply(targetHwnd) {
    return this.sendCommand('read-reply', targetHwnd ? { targetHwnd } : {}, 25_000);
  }

  async stopGeneration(targetHwnd) {
    return this.sendCommand('stop-generation', targetHwnd ? { targetHwnd } : {});
  }

  async newChat(targetHwnd) {
    return this.sendCommand('new-chat', targetHwnd ? { targetHwnd } : {});
  }

  // --- MV3 Web Extension Relay ---

  recordExtensionHeartbeat(meta = null) {
    this.extLastSeenAt = Date.now();
    if (meta && typeof meta === 'object') {
      this.extMeta = meta;
    }
  }

  isExtensionConnected() {
    return this.extLastSeenAt > 0 && Date.now() - this.extLastSeenAt <= EXT_HEARTBEAT_TTL_MS;
  }

  enqueueExtensionCommand(command) {
    const item = {
      id: command.id || `ext_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      createdAt: new Date().toISOString(),
      ...command,
    };
    if (this.extWaiters.length > 0) {
      const waiter = this.extWaiters.shift();
      clearTimeout(waiter.timer);
      waiter.resolve([item]);
    } else {
      this.extCommandQueue.push(item);
      if (this.extCommandQueue.length > 50) {
        this.extCommandQueue.shift();
      }
    }
    this.emit('ext_command_queued', item);
    return item;
  }

  pollExtensionCommands(timeoutMs = 0) {
    this.recordExtensionHeartbeat();
    if (this.extCommandQueue.length > 0) {
      const batch = this.extCommandQueue.splice(0, this.extCommandQueue.length);
      return Promise.resolve(batch);
    }
    if (!timeoutMs || timeoutMs <= 0) {
      return Promise.resolve([]);
    }
    return new Promise((resolve) => {
      const waiter = {
        timer: null,
        resolve: (items) => {
          const idx = this.extWaiters.indexOf(waiter);
          if (idx >= 0) this.extWaiters.splice(idx, 1);
          resolve(items);
        },
      };
      waiter.timer = setTimeout(() => waiter.resolve([]), Math.min(timeoutMs, 20_000));
      this.extWaiters.push(waiter);
    });
  }

  stop() {
    for (const waiter of this.extWaiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.resolve([]);
    }
    if (this.proc) {
      try {
        this.proc.stdin.end();
        this.proc.kill();
      } catch {
        // ignore
      }
      this.proc = null;
    }
    this.rl?.close();
    this.rl = null;
  }
}
