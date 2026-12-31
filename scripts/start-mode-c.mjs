#!/usr/bin/env node
/**
 * Tavern-Gemini-Desktop · Mode C One-Click Windows Launcher
 * 1. Builds bin/gemini-win-bridge.exe if missing (graceful fallback if unavailable).
 * 2. Spawns src/daemon/server.mjs with isolated data dir.
 * 3. Waits for loopback HTTP readiness and launches Edge/Chrome in --app mode
 *    with an isolated --user-data-dir (falls back to default browser).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  resolveCompanionWindow,
  resolveGeminiTargetWindow,
} from '../src/daemon/bridge-client.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const PROFILE_DIR = path.join(DATA_DIR, 'browser-profile');
const BRIDGE_EXE = path.join(ROOT_DIR, 'bin', 'gemini-win-bridge.exe');
const BUILD_BRIDGE_PS1 = path.join(ROOT_DIR, 'scripts', 'build-win-bridge.ps1');
const SERVER_ENTRY = path.join(ROOT_DIR, 'src', 'daemon', 'server.mjs');

const args = new Set(process.argv.slice(2));
const NO_BROWSER = args.has('--no-browser');
const SKIP_BUILD = args.has('--skip-bridge-build');
const PREFER_EDGE = args.has('--edge');
const PREFER_CHROME = args.has('--chrome');
const DEFAULT_PORT = Number(process.env.MODE_C_PORT || 19876);
function resolveStableToken() {
  if (process.env.MODE_C_TOKEN && process.env.MODE_C_TOKEN.trim()) return process.env.MODE_C_TOKEN.trim();
  const tokenFile = path.join(DATA_DIR, '.mode-c-token');
  try {
    if (fs.existsSync(tokenFile)) {
      const saved = fs.readFileSync(tokenFile, 'utf8').trim();
      if (saved.length >= 16) return saved;
    }
  } catch {
    // ignore
  }
  const fresh = crypto.randomBytes(24).toString('base64url');
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(tokenFile, fresh + '\n', { encoding: 'utf8', mode: 0o600 });
  } catch {
    // ignore
  }
  return fresh;
}
const DEFAULT_TOKEN = resolveStableToken();

function exists(filePath) {
  try {
    return fs.existsSync(filePath);
  } catch {
    return false;
  }
}

function runProcess(command, commandArgs, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, commandArgs, { stdio: 'inherit', ...options });
    child.on('error', (err) => resolve({ code: -1, error: err }));
    child.on('exit', (code) => resolve({ code: code ?? -1 }));
  });
}

async function ensureWinBridge() {
  if (SKIP_BUILD || process.platform !== 'win32') return;
  if (exists(BRIDGE_EXE)) return;
  if (!exists(BUILD_BRIDGE_PS1)) {
    console.warn('[启动器] 未找到 scripts/build-win-bridge.ps1，跳过原生桥接编译（仍可使用手动/网页模式）。');
    return;
  }
  console.log('[启动器] 未检测到 bin/gemini-win-bridge.exe，正在尝试编译 Windows 原生桥接...');
  const res = await runProcess(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', BUILD_BRIDGE_PS1],
    { cwd: ROOT_DIR },
  );
  if (res.code === 0 && exists(BRIDGE_EXE)) {
    console.log('[启动器] Windows 原生桥接编译完成。');
  } else {
    console.warn('[启动器] 原生桥接编译未成功，将继续以手动兜底 / 网页端 MV3 模式启动。');
  }
}

function waitForServer(port, token, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const probe = () => {
      if (Date.now() > deadline) {
        resolve(false);
        return;
      }
      const req = http.get(
        {
          hostname: '127.0.0.1',
          port,
          path: '/healthz',
          timeout: 800,
        },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (c) => { body += c; });
          res.on('end', () => {
            try {
              const json = JSON.parse(body);
              if (res.statusCode === 200 && json && json.ok === true && json.mode === 'mode-c') {
                resolve(true);
                return;
              }
            } catch {
              // wrong server or not ready yet
            }
            setTimeout(probe, 250);
          });
        },
      );
      req.on('error', () => setTimeout(probe, 250));
      req.on('timeout', () => {
        req.destroy();
        setTimeout(probe, 250);
      });
    };
    probe();
  });
}

function findBrowserCandidates() {
  if (process.platform !== 'win32') return [];
  const localAppData = process.env.LOCALAPPDATA || '';
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const chromeList = [
    { name: 'Google Chrome', bin: path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe') },
    { name: 'Google Chrome', bin: path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe') },
    { name: 'Google Chrome', bin: path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe') },
  ];
  const edgeList = [
    { name: 'Microsoft Edge', bin: path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe') },
    { name: 'Microsoft Edge', bin: path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe') },
  ];
  const ordered = PREFER_EDGE && !PREFER_CHROME
    ? [...edgeList, ...chromeList]
    : [...chromeList, ...edgeList];
  return ordered.filter((c) => exists(c.bin));
}

function ensureChromiumWarmTheme(profileDir, isEdge = false) {
  try {
    const defaultDir = path.join(profileDir, 'Default');
    fs.mkdirSync(defaultDir, { recursive: true });
    const prefsPath = path.join(defaultDir, 'Preferences');
    let prefs = {};
    if (fs.existsSync(prefsPath)) {
      try {
        prefs = JSON.parse(fs.readFileSync(prefsPath, 'utf8'));
      } catch {
        prefs = {};
      }
    }
    if (!prefs.browser || typeof prefs.browser !== 'object') prefs.browser = {};
    // Warm MUJI paper (#f5f2eb) using Chromium Material You light neutral palette
    // BrowserColorScheme: 0=kSystem, 1=kLight, 2=kDark
    // BrowserColorVariant: 1=kTonalSpot, 2=kNeutral, 3=kVibrant, 4=kExpressive
    prefs.browser.theme = {
      ...(prefs.browser.theme || {}),
      color_scheme: 1,
      color_scheme2: 1,
      color_variant2: 2, // kNeutral -> warm paper neutral instead of blue/charcoal
      user_color2: -658709, // 0xFFF5F2EB (#f5f2eb)
      follows_system_colors: false,
      is_grayscale2: false,
    };
    if (!prefs.autogenerated || typeof prefs.autogenerated !== 'object') prefs.autogenerated = {};
    prefs.autogenerated.theme = {
      ...(prefs.autogenerated.theme || {}),
      color: -658709, // 0xFFF5F2EB (#f5f2eb)
    };
    if (!prefs.extensions || typeof prefs.extensions !== 'object') prefs.extensions = {};
    if (!prefs.extensions.theme || typeof prefs.extensions.theme !== 'object') prefs.extensions.theme = {};
    prefs.extensions.theme.id = 'user_color_theme_id';

    if (isEdge) {
      // Keep Edge app window quiet: disable auto sign-in/sync, sidebar hover strips, and first-run prompts
      if (!prefs.signin || typeof prefs.signin !== 'object') prefs.signin = {};
      prefs.signin.allowed = false;
      prefs.signin.allowed_on_next_startup = false;
      if (!prefs.sync || typeof prefs.sync !== 'object') prefs.sync = {};
      prefs.sync.requested = false;
      if (!prefs.edge || typeof prefs.edge !== 'object') prefs.edge = {};
      prefs.edge.sidebar_shown = false;
      prefs.edge.hub_apps_sidebar_enabled = false;
      prefs.edge.show_hub_apps_tower = false;
      prefs.edge.first_run_complete = true;
    }

    fs.writeFileSync(prefsPath, JSON.stringify(prefs), 'utf8');
  } catch {
    // non-fatal
  }
}

function readSavedDockWidth() {
  try {
    const statePath = path.join(DATA_DIR, 'state.json');
    if (!exists(statePath)) return null;
    const saved = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    const w = Number(saved?.dock?.sidebarWidth);
    if (Number.isFinite(w) && w >= 220 && w <= 3200) return Math.round(w);
  } catch {
    // ignore corrupt or unreadable state.json
  }
  return null;
}

function openAppWindow(url) {
  if (NO_BROWSER) {
    return { info: '已按 --no-browser 跳过自动打开浏览器', pid: null, processName: null, isEdge: false };
  }
  const candidates = findBrowserCandidates();
  if (candidates.length > 0) {
    const chosen = candidates[0];
    const isEdge = chosen.name === 'Microsoft Edge';
    const profileDir = isEdge
      ? path.join(DATA_DIR, 'browser-profile-edge')
      : path.join(DATA_DIR, 'browser-profile-chrome');
    fs.mkdirSync(profileDir, { recursive: true });
    ensureChromiumWarmTheme(profileDir, isEdge);
    const savedWidth = readSavedDockWidth();
    const browserArgs = [
      `--app=${url}`,
      `--user-data-dir=${profileDir}`,
      `--window-size=${savedWidth || 430},860`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-component-extensions-with-background-pages',
      '--disable-default-apps',
      '--disable-sync',
    ];
    if (isEdge) {
      browserArgs.push(
        '--disable-features=msImplicitSignIn,msEdgeAccountConsistency,msEdgeSidebarV2,msEdgeMiniMenu,msEdgeVisualSearch,msEdgeShoppingAssist',
      );
    }
    const child = spawn(chosen.bin, browserArgs, { detached: true, stdio: 'ignore' });
    child.unref();
    return {
      info: `${chosen.name} 应用窗口（独立配置目录）`,
      pid: child.pid ?? null,
      processName: isEdge ? 'msedge' : 'chrome',
      isEdge,
    };
  }
  if (process.platform === 'win32') {
    const child = spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' });
    child.unref();
    return { info: '系统默认浏览器', pid: null, processName: null, isEdge: false };
  }
  return { info: '请手动打开浏览器访问上述地址', pid: null, processName: null, isEdge: false };
}

function parseUrlFromOutput(text) {
  const m = text.match(/http:\/\/127\.0\.0\.1:(\d+)\/?(?:#token=([A-Za-z0-9._~-]+))?/i);
  if (!m) return null;
  return { port: Number(m[1]), token: m[2] || '' };
}

function printSummary({ port, token, url, browserInfo }) {
  console.log('');
  console.log('============================================================');
  console.log('  Tavern-Gemini-Desktop · Mode C 已启动');
  console.log('============================================================');
  console.log(`  伴侣面板地址 : ${url}`);
  console.log(`  监听端口     : 127.0.0.1:${port}`);
  console.log(`  Bearer Token : ${token}`);
  console.log('                 （可复制到 Chrome/Edge MV3 扩展弹窗完成配对）');
  console.log(`  窗口载体     : ${browserInfo}`);
  console.log(`  隔离数据目录 : ${DATA_DIR}`);
  console.log(`  原生桥接EXE  : ${exists(BRIDGE_EXE) ? '已就绪' : '未编译（手动/网页模式仍可用）'}`);
  console.log('------------------------------------------------------------');
  console.log('  提示：仅限 Gemini 桌面端支持 Task → Connected folders 挂载文件夹；');
  console.log('        网页端请使用纯对话 / MV3 扩展。');
  console.log('  热键：注意 Alt+Space / Alt+G / Alt+Shift+G 可能与快捷浮窗冲突。');
  console.log('  按 Ctrl+C 可安全关闭守护进程。');
  console.log('============================================================');
  console.log('');
}

function postJson(port, token, reqPath, payload) {
  return new Promise((resolve) => {
    const body = JSON.stringify(payload || {});
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          Authorization: `Bearer ${token}`,
        },
        timeout: 4000,
      },
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { data += c; });
        res.on('end', () => {
          try {
            resolve(JSON.parse(data));
          } catch {
            resolve({ ok: false });
          }
        });
      },
    );
    req.on('error', () => resolve({ ok: false }));
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false });
    });
    req.write(body);
    req.end();
  });
}

function applyDwmCaptionTint(hwnd, { isEdge = false, captionBgr = 0x00EBF2F5, textBgr = 0x00333333, borderBgr = 0x00DCD7CE } = {}) {
  if (process.platform !== 'win32' || !hwnd) return Promise.resolve(false);
  const psLines = [
    'Add-Type -TypeDefinition @"',
    'using System;',
    'using System.Runtime.InteropServices;',
    'public static class DwmTint {',
    '  [DllImport("dwmapi.dll")]',
    '  public static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);',
    '  [DllImport("user32.dll")]',
    '  public static extern bool SetWindowPos(IntPtr hwnd, IntPtr insertAfter, int x, int y, int cx, int cy, uint flags);',
    '}',
    '"@',
    `$h = [IntPtr]::new([long]${Number(hwnd)})`,
    '$dark = [int]0',
    `$c = [int]${captionBgr}`,
    `$t = [int]${textBgr}`,
    `$b = [int]${borderBgr}`,
    '[void][DwmTint]::DwmSetWindowAttribute($h, 20, [ref]$dark, 4)',
  ];
  // Avoid overriding DWMWA_SYSTEMBACKDROP_TYPE (38) on Edge app windows so Windows 11
  // Edge non-client frame and wide-window hit-testing stay intact.
  if (!isEdge) {
    psLines.push('$noBackdrop = [int]1');
    psLines.push('[void][DwmTint]::DwmSetWindowAttribute($h, 38, [ref]$noBackdrop, 4)');
  }
  psLines.push(
    '[void][DwmTint]::DwmSetWindowAttribute($h, 35, [ref]$c, 4)',
    '[void][DwmTint]::DwmSetWindowAttribute($h, 36, [ref]$t, 4)',
    '[void][DwmTint]::DwmSetWindowAttribute($h, 34, [ref]$b, 4)',
    // 0x0037 = SWP_NOSIZE | SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED
    '[void][DwmTint]::SetWindowPos($h, [IntPtr]::Zero, 0, 0, 0, 0, 0x0037)',
  );
  const psScript = psLines.join('\n');
  return new Promise((resolve) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], { stdio: 'ignore' });
    child.on('error', () => resolve(false));
    child.on('exit', (code) => resolve(code === 0));
  });
}

async function autoDockToGemini(port, token, launchMeta = {}) {
  if (process.platform !== 'win32' || NO_BROWSER || !exists(BRIDGE_EXE)) return;
  const preExistingHwnds = launchMeta.preExistingHwnds instanceof Set ? launchMeta.preExistingHwnds : new Set();
  const maxAttempts = 12;
  for (let i = 0; i < maxAttempts; i++) {
    await new Promise((r) => setTimeout(r, i === 0 ? 1200 : 700));
    const listRes = await postJson(port, token, '/api/mode-c/dock', { action: 'list' });
    const wins = Array.isArray(listRes?.windows) ? listRes.windows : [];
    if (wins.length === 0) continue;

    const gemWin = resolveGeminiTargetWindow(wins);
    const selfWin = resolveCompanionWindow(wins, {
      preferredPid: launchMeta.pid,
      preferredProcess: launchMeta.processName,
      excludeHwnds: preExistingHwnds,
      targetHwnd: gemWin?.hwnd,
    });

    if (!selfWin) continue;
    const isEdgeWin = String(selfWin.processName || '').toLowerCase() === 'msedge';
    await applyDwmCaptionTint(selfWin.hwnd, { isEdge: isEdgeWin });

    if (!gemWin) {
      console.log('[启动器] 未检测到 Gemini 客户端窗口，跳过自动磁吸（可稍后在「⋯ → 贴靠设置」手动开启）。');
      return;
    }

    const dockRes = await postJson(port, token, '/api/mode-c/dock', {
      action: 'dock',
      targetHwnd: gemWin.hwnd,
      companionHwnd: selfWin.hwnd,
      useSavedWidth: true,
    });
    if (dockRes?.bridgeResult?.ok) {
      console.log(`[启动器] 已自动磁吸贴靠到 Gemini 窗口：${gemWin.title || gemWin.hwnd}（伴侣载体：${selfWin.processName}）`);
    } else {
      console.log('[启动器] 自动磁吸未生效，可稍后在「⋯ → 贴靠设置」手动贴靠。');
    }
    return;
  }
}

async function main() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  await ensureWinBridge();

  if (!exists(SERVER_ENTRY)) {
    console.error(`[启动器] 未找到守护进程入口：${SERVER_ENTRY}`);
    process.exit(1);
  }

  let activePort = DEFAULT_PORT;
  let activeToken = DEFAULT_TOKEN;
  let summaryPrinted = false;

  const server = spawn(process.execPath, [SERVER_ENTRY], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      MODE_C_PORT: String(DEFAULT_PORT),
      MODE_C_TOKEN: DEFAULT_TOKEN,
      PORT: String(DEFAULT_PORT),
    },
    stdio: ['inherit', 'pipe', 'pipe'],
  });

  const handleChunk = (chunk, isErr) => {
    const text = chunk.toString('utf8');
    (isErr ? process.stderr : process.stdout).write(text);
    const detected = parseUrlFromOutput(text);
    if (detected) {
      activePort = detected.port || activePort;
      if (detected.token) activeToken = detected.token;
    }
  };

  server.stdout.on('data', (c) => handleChunk(c, false));
  server.stderr.on('data', (c) => handleChunk(c, true));

  const shutdown = (signal) => {
    if (!server.killed) {
      try {
        server.kill(signal || 'SIGTERM');
      } catch {
        // ignore
      }
    }
  };

  process.on('SIGINT', () => {
    console.log('\n[启动器] 正在关闭 Mode C 守护进程...');
    shutdown('SIGTERM');
    setTimeout(() => process.exit(0), 600);
  });
  process.on('SIGTERM', () => {
    shutdown('SIGTERM');
    process.exit(0);
  });

  server.on('exit', (code) => {
    if (!summaryPrinted) {
      console.error(`[启动器] 守护进程提前退出（退出码 ${code ?? 'unknown'}）。`);
    }
    process.exit(code ?? 0);
  });

  const ready = await waitForServer(activePort, activeToken);
  const url = `http://127.0.0.1:${activePort}/#token=${encodeURIComponent(activeToken)}`;
  // Snapshot existing browser window HWNDs BEFORE spawning our standalone app window
  // so daily Chrome/Edge windows can never be mistaken for our new NekoPaper window.
  const preExistingHwnds = new Set();
  if (ready && !NO_BROWSER && process.platform === 'win32' && exists(BRIDGE_EXE)) {
    const preList = await postJson(activePort, activeToken, '/api/mode-c/dock', { action: 'list' });
    for (const w of Array.isArray(preList?.windows) ? preList.windows : []) {
      if (w?.hwnd) preExistingHwnds.add(Number(w.hwnd));
    }
  }
  const launch = ready
    ? openAppWindow(url)
    : { info: '等待服务超时，未自动弹窗（请查看上方日志）', pid: null, processName: null, isEdge: false };
  summaryPrinted = true;
  printSummary({ port: activePort, token: activeToken, url, browserInfo: launch.info });
  if (ready && !NO_BROWSER) {
    void autoDockToGemini(activePort, activeToken, { ...launch, preExistingHwnds });
  }
}

main().catch((err) => {
  console.error('[启动器] 启动异常：', err);
  process.exit(1);
});
