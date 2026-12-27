import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
export const WORKSPACE_ROOT = path.resolve(PROJECT_ROOT, '..');
export const TAVERN_IN_AGY_ROOT = path.join(WORKSPACE_ROOT, 'Tavern-In-AGY');
export const TAVERN_VENDOR_DIST_ROOT = path.join(PROJECT_ROOT, 'vendor', 'tavern-dist');
export const TAVERN_UI_HTML_PATH = path.join(PROJECT_ROOT, 'dist', 'ui', 'index.html');
export const UI_HOST_DIR = path.join(PROJECT_ROOT, 'src', 'ui-host');
export const BIN_DIR = path.join(PROJECT_ROOT, 'bin');
export const WIN_BRIDGE_EXE_PATH = path.join(BIN_DIR, 'gemini-win-bridge.exe');
export const WIN_BRIDGE_SELECTORS_PATH = path.join(PROJECT_ROOT, 'native', 'selectors.default.json');

export const DAEMON_VERSION = '0.1.0';
export const DEFAULT_PORT = 19876;
export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_ROTATION_TOKEN_THRESHOLD = 120_000;
export const MAX_BACKUP_SNAPSHOTS = 10;

export const HOTKEY_CONFLICTS = Object.freeze([
  {
    combo: 'Alt+Space',
    owner: 'Gemini Desktop App（快捷浮窗）',
    severity: 'high',
    advice: '避免将伴侣唤起快捷键绑定为 Alt+Space，以免触发 Gemini 临时迷你浮窗导致 UIA 误聚焦。',
  },
  {
    combo: 'Alt+G',
    owner: 'Gemini Desktop App（快速召唤）',
    severity: 'high',
    advice: '若安装了 Gemini 桌面版或 Chrome Gemini 快捷入口，Alt+G 会劫持全局焦点。',
  },
  {
    combo: 'Alt+Shift+G',
    owner: 'Gemini / 浏览器扩展常用热键',
    severity: 'medium',
    advice: '建议伴侣自定义快捷键使用 Ctrl+Alt+T 等低冲突组合。',
  },
]);

export const CLOUD_SYNC_PATTERNS = Object.freeze([
  { provider: 'OneDrive', regex: /(?:^|[\\/])onedrive(?:\s*-\s*[^\\/]+)?(?:[\\/]|$)/i },
  { provider: 'Google Drive', regex: /(?:^|[\\/])(?:google\s*drive|my\s*drive|gdrive|shared\s*drives|我的云端硬盘)(?:[\\/]|$)/i },
  { provider: 'iCloud Drive', regex: /(?:^|[\\/])(?:icloud\s*drive|icloud~|mobile\s*documents)(?:[\\/]|$)/i },
  { provider: 'Dropbox', regex: /(?:^|[\\/])dropbox(?:[\\/]|$)/i },
  { provider: 'Nutstore', regex: /(?:^|[\\/])(?:nutstore|坚果云)(?:[\\/]|$)/i },
]);

const FORBIDDEN_TAVERN_AGY_DIR = path.resolve(TAVERN_IN_AGY_ROOT).toLowerCase();

/**
 * Resolve and validate the isolated Mode C data directory.
 * Always keeps data inside Tavern-Gemini-Desktop/data (unless explicitly overridden
 * for isolated tests via TAVERN_MODE_C_DATA_DIR), and refuses Tavern-In-AGY paths.
 */
export function resolveIsolatedDataDir(override) {
  const raw = override || process.env.TAVERN_MODE_C_DATA_DIR || path.join(PROJECT_ROOT, 'data');
  const resolved = path.resolve(raw);
  const lower = resolved.toLowerCase();
  if (lower === FORBIDDEN_TAVERN_AGY_DIR || lower.startsWith(FORBIDDEN_TAVERN_AGY_DIR + path.sep)) {
    throw new Error(`Refusing to store Mode C runtime data inside read-only Tavern-In-AGY directory: ${resolved}`);
  }
  const agyPluginData = path.resolve(
    process.env.USERPROFILE || process.env.HOME || '',
    '.gemini',
    'antigravity',
    'plugin_data',
    'tavern-in-agy',
  ).toLowerCase();
  if (agyPluginData && (lower === agyPluginData || lower.startsWith(agyPluginData + path.sep))) {
    throw new Error(`Refusing to store Mode C runtime data inside Antigravity plugin_data: ${resolved}`);
  }
  fs.mkdirSync(resolved, { recursive: true });
  return resolved;
}

/**
 * Detect whether a filesystem path sits inside a cloud-synced folder
 * (OneDrive, Google Drive, iCloud, Dropbox, Nutstore).
 */
export function detectCloudSyncPath(targetPath) {
  if (!targetPath || typeof targetPath !== 'string') {
    return { isCloudSynced: false, provider: null, warning: null };
  }
  const resolved = path.resolve(targetPath);
  for (const item of CLOUD_SYNC_PATTERNS) {
    if (item.regex.test(resolved)) {
      return {
        isCloudSynced: true,
        provider: item.provider,
        warning: `检测到云同步目录（${item.provider}）：${resolved}。云盘异步锁定/冲突副本会破坏原子写入与 turn_nonce 幂等校验，请改用纯本地目录（如 D:\\TavernShare 或本机非同步目录）。`,
      };
    }
  }
  // Check env-configured OneDrive roots explicitly
  const envRoots = [
    { provider: 'OneDrive', value: process.env.OneDrive },
    { provider: 'OneDrive', value: process.env.OneDriveConsumer },
    { provider: 'OneDrive', value: process.env.OneDriveCommercial },
  ];
  const lower = resolved.toLowerCase();
  for (const envRoot of envRoots) {
    if (!envRoot.value) continue;
    const rootLower = path.resolve(envRoot.value).toLowerCase();
    if (lower === rootLower || lower.startsWith(rootLower + path.sep)) {
      return {
        isCloudSynced: true,
        provider: envRoot.provider,
        warning: `检测到 ${envRoot.provider} 同步根目录下的路径：${resolved}。请改用纯本地目录，避免同步冲突与文件锁错误。`,
      };
    }
  }
  return { isCloudSynced: false, provider: null, warning: null };
}

export function generateAuthToken() {
  return crypto.randomBytes(24).toString('base64url');
}

export function constantTimeTokenMatch(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function loadOrCreatePersistedToken(dataDir) {
  const tokenFile = path.join(dataDir, '.mode-c-token');
  try {
    if (fs.existsSync(tokenFile)) {
      const saved = fs.readFileSync(tokenFile, 'utf8').trim();
      if (saved.length >= 16) return saved;
    }
  } catch {
    // ignore read error and regenerate
  }
  const fresh = generateAuthToken();
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(tokenFile, fresh + '\n', { encoding: 'utf8', mode: 0o600 });
  } catch {
    // non-fatal; still returns in-memory token
  }
  return fresh;
}

export function loadDaemonConfig(overrides = {}) {
  const dataDir = resolveIsolatedDataDir(overrides.dataDir);
  const envPort = Number(process.env.TAVERN_MODE_C_PORT ?? process.env.MODE_C_PORT);
  const port = Number.isInteger(overrides.port)
    ? overrides.port
    : Number.isInteger(envPort) && envPort >= 0 && envPort <= 65535
      ? envPort
      : DEFAULT_PORT;
  const envToken = process.env.TAVERN_MODE_C_TOKEN || process.env.MODE_C_TOKEN;
  const token =
    typeof overrides.token === 'string' && overrides.token.trim()
      ? overrides.token.trim()
      : envToken && envToken.trim()
        ? envToken.trim()
        : loadOrCreatePersistedToken(dataDir);

  return {
    host: DEFAULT_HOST,
    port,
    token,
    version: DAEMON_VERSION,
    dataDir,
    stateFile: path.join(dataDir, 'mode-c-state.json'),
    walFile: path.join(dataDir, 'mode-c-wal.json'),
    backupsDir: path.join(dataDir, '.backups'),
    tavernDataDir: path.join(dataDir, 'tavern'),
    tavernUiHtmlPath: overrides.tavernUiHtmlPath || TAVERN_UI_HTML_PATH,
    uiHostDir: overrides.uiHostDir || UI_HOST_DIR,
    winBridgeExePath: overrides.winBridgeExePath || WIN_BRIDGE_EXE_PATH,
    winBridgeSelectorsPath: overrides.winBridgeSelectorsPath || WIN_BRIDGE_SELECTORS_PATH,
    generatedSkillsDir: overrides.generatedSkillsDir || null,
    agySourceDataDir: overrides.agySourceDataDir || null,
    rotationTokenThreshold:
      Number.isFinite(overrides.rotationTokenThreshold) && overrides.rotationTokenThreshold > 0
        ? overrides.rotationTokenThreshold
        : DEFAULT_ROTATION_TOKEN_THRESHOLD,
    hotkeyConflicts: HOTKEY_CONFLICTS,
    cloudSyncWarning: detectCloudSyncPath(dataDir).warning,
  };
}
