import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { detectCloudSyncPath } from './config.mjs';
import {
  buildBopomofoFilterHint,
  filterSensitiveWordsToBopomofo,
} from './bopomofo-filter.mjs';
import { buildPromptPaddingBlock } from './prompt-padding.mjs';

const DEFAULT_POLL_INTERVAL_MS = 1200;

function writeFileAtomic(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, content, 'utf8');
  try {
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

function parseFrontmatterNonce(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.replace(/^\uFEFF/, '');
  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(trimmed);
  if (!fmMatch) return null;
  const nonceMatch = /^turn_nonce\s*:\s*["']?([A-Za-z0-9._-]+)["']?\s*$/m.exec(fmMatch[1]);
  return nonceMatch ? nonceMatch[1] : null;
}

function stripFrontmatter(text) {
  const trimmed = String(text || '').replace(/^\uFEFF/, '');
  return trimmed.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
}

/**
 * Extract turn_nonce and reply text from an immutable out_<nonce>.md or out_<nonce>.json file.
 */
export function parseReplyEnvelope(filename, rawContent) {
  const base = path.basename(filename);
  const nameMatch = /^out_([A-Za-z0-9._-]+)\.(md|json)$/i.exec(base);
  const filenameNonce = nameMatch ? nameMatch[1] : null;
  const ext = nameMatch ? nameMatch[2].toLowerCase() : path.extname(base).toLowerCase().slice(1);

  if (ext === 'json') {
    const parsed = JSON.parse(rawContent);
    const bodyNonce =
      typeof parsed.turn_nonce === 'string'
        ? parsed.turn_nonce
        : typeof parsed.turnNonce === 'string'
          ? parsed.turnNonce
          : null;
    const turnNonce = bodyNonce || filenameNonce;
    const replyText =
      typeof parsed.reply === 'string'
        ? parsed.reply
        : typeof parsed.narrative === 'string'
          ? parsed.narrative
          : typeof parsed.content === 'string'
            ? parsed.content
            : '';
    return {
      turnNonce,
      replyText,
      format: 'json',
      metadata: parsed,
    };
  }

  const fmNonce = parseFrontmatterNonce(rawContent);
  return {
    turnNonce: fmNonce || filenameNonce,
    replyText: stripFrontmatter(rawContent).trim(),
    format: 'md',
    metadata: null,
  };
}

/**
 * Desktop-Only Optional Folder Projection channel (OFF by default in Mode C baseline).
 *
 * Guarantees:
 * - Canonical Tavern data directory stays OUTSIDE the mounted folder.
 * - Daemon writes atomically to <mounted>/to_gemini/turn_bundle.md with YAML turn_nonce frontmatter.
 * - Watches/polls ONLY immutable <mounted>/from_gemini/out_<nonce>.md or .json files.
 * - ZERO deletes: processed files are moved to <mounted>/archive/ (never deleted).
 * - Rejects cloud-synced directories (OneDrive/Google Drive/iCloud/Dropbox/Nutstore) with clear warning.
 */
export class FolderChannel extends EventEmitter {
  constructor(options = {}) {
    super();
    this.canonicalDataDir = options.canonicalDataDir ? path.resolve(options.canonicalDataDir) : null;
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.enabled = false;
    this.mountedPath = '';
    this.pollTimer = null;
    this.inFlightScan = false;
    this.seenFiles = new Set();
  }

  validatePath(rawPath) {
    if (!rawPath || typeof rawPath !== 'string' || !rawPath.trim()) {
      return { ok: false, error: '请提供有效的本地挂载目录路径（仅限 Gemini 桌面端支持）。' };
    }
    const resolved = path.resolve(rawPath.trim());
    const cloud = detectCloudSyncPath(resolved);
    if (cloud.isCloudSynced) {
      return {
        ok: false,
        cloudWarning: cloud.warning,
        error: cloud.warning,
      };
    }
    if (this.canonicalDataDir) {
      const canonLower = this.canonicalDataDir.toLowerCase();
      const targetLower = resolved.toLowerCase();
      if (
        targetLower === canonLower ||
        canonLower.startsWith(targetLower + path.sep) ||
        targetLower.startsWith(canonLower + path.sep)
      ) {
        return {
          ok: false,
          error: `为防止 LLM 误改写主数据库，挂载目录不得包含或位于主数据目录 (${this.canonicalDataDir}) 内，请指定独立的空目录。`,
        };
      }
    }
    return { ok: true, resolved, cloudWarning: null };
  }

  getSubdirs() {
    if (!this.mountedPath) return null;
    return {
      root: this.mountedPath,
      toGemini: path.join(this.mountedPath, 'to_gemini'),
      fromGemini: path.join(this.mountedPath, 'from_gemini'),
      archive: path.join(this.mountedPath, 'archive'),
    };
  }

  configure({ enabled, path: rawPath }) {
    this.stop();
    if (!enabled) {
      this.enabled = false;
      this.mountedPath = rawPath ? path.resolve(String(rawPath).trim()) : this.mountedPath;
      return { ok: true, enabled: false, path: this.mountedPath, cloudWarning: null };
    }

    const check = this.validatePath(rawPath);
    if (!check.ok) {
      this.enabled = false;
      return {
        ok: false,
        enabled: false,
        path: String(rawPath || ''),
        error: check.error,
        cloudWarning: check.cloudWarning || null,
      };
    }

    this.mountedPath = check.resolved;
    const dirs = this.getSubdirs();
    fs.mkdirSync(dirs.toGemini, { recursive: true });
    fs.mkdirSync(dirs.fromGemini, { recursive: true });
    fs.mkdirSync(dirs.archive, { recursive: true });

    // Drop a concise read-only guide for Gemini Desktop users
    const readmePath = path.join(dirs.root, 'README_MODE_C.txt');
    if (!fs.existsSync(readmePath)) {
      writeFileAtomic(
        readmePath,
        [
          'Tavern-Gemini-Desktop 可选挂载目录协议（仅限 Gemini 桌面端 Task -> Connected folders）',
          '1. 只读读取: to_gemini/turn_bundle.md（内含 YAML turn_nonce）',
          '2. 一次性写入不可变回传文件: from_gemini/out_<turn_nonce>.md（或 .json）',
          '3. 聊天窗口仅回复一行短回执: 已写入 out_<turn_nonce>.md',
          '4. 禁止删除或修改本目录内其他文件；已处理文件会被守护进程归档到 archive/。',
        ].join('\n') + '\n',
      );
    }

    this.enabled = true;
    this.start();
    return {
      ok: true,
      enabled: true,
      path: this.mountedPath,
      dirs,
      cloudWarning: null,
    };
  }

  /**
   * Atomically write the compiled turn bundle to <mounted>/to_gemini/turn_bundle.md.
   */
  writeTurnBundle({ turnNonce, mode = 'rp', promptText, meta = {}, skillName = '' }) {
    if (!this.enabled || !this.mountedPath) {
      throw new Error('桌面端文件夹投影通道未启用。');
    }
    const dirs = this.getSubdirs();
    fs.mkdirSync(dirs.toGemini, { recursive: true });
    const nowIso = new Date().toISOString();
    const expectedOutFile = `from_gemini/out_${turnNonce}.md`;
    const cleanSkill = typeof skillName === 'string'
      ? skillName.trim().replace(/^\/+/, '').replace(/[^a-zA-Z0-9_-]/g, '')
      : '';
    const frontmatterLines = [
      '---',
      `turn_nonce: "${turnNonce}"`,
      `mode: "${mode}"`,
      `created_at: "${nowIso}"`,
      `expected_reply_file: "${expectedOutFile}"`,
      ...(cleanSkill ? [`skill: "${cleanSkill}"`] : []),
      ...(meta.cardName ? [`card: "${String(meta.cardName).replace(/"/g, '\\"')}"`] : []),
      ...(meta.floorIndex !== undefined ? [`last_floor: ${Number(meta.floorIndex)}`] : []),
      '---',
    ];
    const receiptInstruction = [
      '## 桌面端挂载目录回传协议（单次写入 + 一行回执）',
      `- 请先核对上方 \`turn_nonce: "${turnNonce}"\`。`,
      `- 将本轮完整回复（正文及 \`<wave_options>\` / \`<memory_summary>\` / 可选 \`<update>\`）一次性写入不可变文件 \`${expectedOutFile}\`（保留 YAML \`turn_nonce\` 或直接使用该文件名）。`,
      `- 聊天窗口只需回复一行短回执：\`已写入 out_${turnNonce}.md\``,
      '- 请勿删除、覆盖或修改目录中的其他文件。',
    ].join('\n');

    const rawPrompt = String(promptText || '');
    const filtered = filterSensitiveWordsToBopomofo(rawPrompt);
    const bopoHint = filtered.hitCount > 0 ? buildBopomofoFilterHint() : '';
    const paddingBlock = buildPromptPaddingBlock().block;
    const bodyParts = [
      paddingBlock,
      filtered.text,
      bopoHint,
    ].filter((part) => Boolean(part && part.trim()));
    const bundle = `${frontmatterLines.join('\n')}\n\n${receiptInstruction}\n\n---\n\n${bodyParts.join('\n\n')}\n`;
    const bundlePath = path.join(dirs.toGemini, 'turn_bundle.md');
    writeFileAtomic(bundlePath, bundle);

    // Also archive a copy with nonce so debugging never loses history (zero deletes!)
    const archiveBundlePath = path.join(dirs.archive, `sent_${turnNonce}.md`);
    writeFileAtomic(archiveBundlePath, bundle);

    const skillPrefix = cleanSkill ? `@${cleanSkill} ` : '';
    const instruction =
      `${skillPrefix}请从头到尾完整重新读取最新的 to_gemini/turn_bundle.md（turn_nonce: ${turnNonce}，若截断请续读至末尾），` +
      `直接生成本轮完整回复并一次性写入 ${expectedOutFile}；` +
      `聊天框只需回复一行：已写入 out_${turnNonce}.md`;

    this.emit('exported', { turnNonce, bundlePath, expectedOutFile, createdAt: nowIso });
    return {
      bundlePath,
      expectedOutFile,
      instruction,
    };
  }

  start() {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      void this.scanNow();
    }, this.pollIntervalMs);
    this.pollTimer.unref?.();
  }

  stop() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  /**
   * Poll <mounted>/from_gemini/ for immutable out_<nonce>.md or .json files.
   * Moves processed files into <mounted>/archive/ (zero deletes!).
   */
  async scanNow() {
    if (!this.enabled || !this.mountedPath || this.inFlightScan) return [];
    this.inFlightScan = true;
    const found = [];
    try {
      const dirs = this.getSubdirs();
      if (!fs.existsSync(dirs.fromGemini)) return [];
      const entries = fs.readdirSync(dirs.fromGemini, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const name = entry.name;
        if (!/^out_[A-Za-z0-9._-]+\.(md|json)$/i.test(name)) continue;
        const fullPath = path.join(dirs.fromGemini, name);
        if (this.seenFiles.has(fullPath)) continue;

        let raw;
        try {
          raw = fs.readFileSync(fullPath, 'utf8');
        } catch {
          // File may still be flushing by Gemini Desktop; retry next tick
          continue;
        }
        if (!raw || !raw.trim()) continue;

        let parsed;
        try {
          parsed = parseReplyEnvelope(name, raw);
        } catch (err) {
          this.emit('error', { file: name, error: `解析回传文件失败: ${err.message}` });
          continue;
        }
        if (!parsed.turnNonce) continue;

        this.seenFiles.add(fullPath);
        const archivedPath = this._archiveFile(dirs.archive, name, fullPath);
        const payload = {
          ...parsed,
          filename: name,
          archivedPath,
          receivedAt: new Date().toISOString(),
        };
        found.push(payload);
        this.emit('reply', payload);
      }
    } finally {
      this.inFlightScan = false;
    }
    return found;
  }

  _archiveFile(archiveDir, filename, sourcePath) {
    fs.mkdirSync(archiveDir, { recursive: true });
    let destPath = path.join(archiveDir, filename);
    if (fs.existsSync(destPath)) {
      const ext = path.extname(filename);
      const base = path.basename(filename, ext);
      destPath = path.join(archiveDir, `${base}_${Date.now()}${ext}`);
    }
    try {
      fs.renameSync(sourcePath, destPath);
    } catch {
      // Cross-device fallback: copy instead of deleting
      fs.copyFileSync(sourcePath, destPath);
    }
    return destPath;
  }
}
