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
const DEFAULT_SETTLE_MS = 350;
const DEFAULT_MAX_PART_BYTES = 44 * 1024;
const DEFAULT_MAX_PART_LINES = 780;
const DEFAULT_OTHER_PART_RESERVE_BYTES = 512;
const DEFAULT_OTHER_PART_RESERVE_LINES = 15;
const LOOKBACK_WINDOW_RATIO = 0.15;
const PROOF_CODE_LENGTH = 2;
const PROOF_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_EXPECTED_PROOFS = 50;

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

export function generateReadProofCode(len = PROOF_CODE_LENGTH) {
  const bytes = crypto.randomBytes(len);
  let code = '';
  for (let i = 0; i < len; i++) {
    code += PROOF_ALPHABET[bytes[i] % PROOF_ALPHABET.length];
  }
  return code;
}

export function parseReadProofTokens(raw) {
  if (!raw) return [];
  const joined = Array.isArray(raw) ? raw.map((x) => String(x ?? '')).join(' ') : String(raw);
  return joined
    .split(/[^A-Za-z0-9]+/)
    .map((t) => t.trim().toUpperCase())
    .filter(Boolean);
}

function sliceLineByUtf8Bytes(line, maxBytes) {
  const pieces = [];
  let current = '';
  let currentBytes = 0;
  for (const ch of Array.from(line)) {
    const chBytes = Buffer.byteLength(ch, 'utf8');
    if (current && currentBytes + chBytes > maxBytes) {
      pieces.push(current);
      current = ch;
      currentBytes = chBytes;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }
  if (current) pieces.push(current);
  return pieces.length > 0 ? pieces : [''];
}

function normalizeNonFenceWhitespace(rawText) {
  const lines = String(rawText ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const out = [];
  let inFence = false;
  let prevBlank = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      out.push(line);
      inFence = !inFence;
      prevBlank = false;
      continue;
    }
    if (inFence) {
      out.push(line);
      prevBlank = false;
      continue;
    }
    const trimmedRight = line.replace(/[ \t]+$/, '');
    if (trimmedRight === '') {
      if (prevBlank) continue;
      prevBlank = true;
      out.push('');
    } else {
      prevBlank = false;
      out.push(trimmedRight);
    }
  }
  return out;
}

function trimBlankEdges(lines) {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start].trim() === '') start++;
  while (end > start && lines[end - 1].trim() === '') end--;
  return lines.slice(start, end);
}

function buildReceiptInstruction({ partCount, partFiles, expectedOutFile, turnNonce, enforceProof }) {
  const lastPartTag = `part${String(partCount).padStart(2, '0')}`;
  if (enforceProof) {
    return [
      '## 桌面端挂载目录回传协议（顺序全读 + 2 位核验码 + 单次写入）',
      `- 本轮完整上下文已拆分为 **${partCount} 份**不可变分片：${partFiles.map((f) => `\`${f}\``).join('、')}。`,
      `- **必须按 \`part01\` 至 \`${lastPartTag}\` 顺序逐份完整读取全部 ${partCount} 份文件**（不要并行或乱序读取，严禁跳读，严禁使用 grep/findstr/tail/head 或脚本抽取）。`,
      `- 每份文件最末尾都有一个本轮一次性 2 位核验码；写入 \`${expectedOutFile}\` 时，**必须在顶部 YAML frontmatter 回填 \`parts_read: "${Array.from({ length: partCount }, () => 'XX').join('-')}"\`（替换为各分片真实核验码，用 \`-\` 按序连接）**。`,
      '- 守护进程会做硬核验：漏读或核验码不匹配将被直接拒绝入库并打回补读。',
      `- 聊天窗口只需回复一行短回执：\`已写入 out_${turnNonce}.md\``,
      '- 请勿删除、覆盖或修改目录中的其他文件。',
    ].join('\n');
  }
  return [
    '## 桌面端挂载目录回传协议（顺序全读 + 单次写入）',
    `- 本轮完整上下文已拆分为 **${partCount} 份**不可变分片：${partFiles.map((f) => `\`${f}\``).join('、')}。`,
    `- **必须按 \`part01\` 至 \`${lastPartTag}\` 顺序逐份完整读取全部 ${partCount} 份文件**（不要并行或乱序读取，严禁跳读，严禁使用 grep/findstr/tail/head 或脚本抽取）。`,
    `- 本轮未启用核验码，无需寻找、填写或编造 \`parts_read\`，顺序读完全部分片后直接创作并一次性写入 \`${expectedOutFile}\`（顶部仅保留 \`turn_nonce: "${turnNonce}"\` 即可）。`,
    `- 聊天窗口只需回复一行短回执：\`已写入 out_${turnNonce}.md\``,
    '- 请勿删除、覆盖或修改目录中的其他文件。',
  ].join('\n');
}

function estimateFirstPartEnvelope({
  turnNonce,
  mode,
  nowIso,
  expectedOutFile,
  skillName,
  meta,
  enforceProof,
  estimatedParts,
}) {
  const partCount = Math.max(12, Math.floor(estimatedParts || 1) + 2);
  const partFiles = Array.from(
    { length: partCount },
    (_, idx) => `to_gemini/turn_${turnNonce}_part${String(idx + 1).padStart(2, '0')}.md`,
  );
  const fmLines = [
    '---',
    `turn_nonce: "${turnNonce}"`,
    `mode: "${mode}"`,
    `created_at: "${nowIso}"`,
    `expected_reply_file: "${expectedOutFile}"`,
    `part: "1/${partCount}"`,
    `total_parts: ${partCount}`,
    'part_files:',
    ...partFiles.map((f) => `  - "${f}"`),
    ...(skillName ? [`skill: "${skillName}"`] : []),
    ...(meta?.cardName ? [`card: "${String(meta.cardName).replace(/"/g, '\\"')}"`] : []),
    ...(meta?.floorIndex !== undefined ? [`last_floor: ${Number(meta.floorIndex)}`] : []),
    '---',
  ];
  const instruction = buildReceiptInstruction({
    partCount,
    partFiles,
    expectedOutFile,
    turnNonce,
    enforceProof,
  });
  const footer = enforceProof
    ? `\n\n---\n本分片（第 1/${partCount} 份）完整内容结束，核验码：XX\n`
    : `\n\n---\n本分片（第 1/${partCount} 份）完整内容结束。\n`;
  const envelope = `${fmLines.join('\n')}\n\n${instruction}\n\n---\n\n${footer}`;
  return {
    bytes: Buffer.byteLength(envelope, 'utf8') + 256,
    lines: envelope.split('\n').length + 8,
  };
}

export function splitContentIntoParts(
  fullText,
  {
    maxBytes = DEFAULT_MAX_PART_BYTES,
    maxLines = DEFAULT_MAX_PART_LINES,
    firstPartMaxBytes,
    firstPartMaxLines,
  } = {},
) {
  const lines = trimBlankEdges(normalizeNonFenceWhitespace(fullText));
  if (lines.length === 0) return [''];
  const joinedAll = lines.join('\n');

  const getLimits = (chunkIdx) => {
    if (chunkIdx === 0) {
      return {
        maxB: typeof firstPartMaxBytes === 'number' && firstPartMaxBytes >= 512 ? Math.floor(firstPartMaxBytes) : maxBytes,
        maxL: typeof firstPartMaxLines === 'number' && firstPartMaxLines >= 10 ? Math.floor(firstPartMaxLines) : maxLines,
      };
    }
    return { maxB: maxBytes, maxL: maxLines };
  };

  const lim0 = getLimits(0);
  if (Buffer.byteLength(joinedAll, 'utf8') <= lim0.maxB && lines.length <= lim0.maxL) {
    return [joinedAll];
  }

  const chunks = [];
  let curLines = [];
  let curSafeBefore = [];
  let curBytes = 0;
  let inFence = false;

  const flushLines = (arr) => {
    const trimmed = trimBlankEdges(arr);
    if (trimmed.length === 0) return;
    chunks.push(trimmed.join('\n'));
  };

  const resetCurrentWith = (remainderLines, remainderSafe) => {
    curLines = [];
    curSafeBefore = [];
    curBytes = 0;
    for (let j = 0; j < remainderLines.length; j++) {
      const l = remainderLines[j];
      const lb = Buffer.byteLength(l, 'utf8');
      curLines.push(l);
      curSafeBefore.push(remainderSafe[j]);
      curBytes += curLines.length === 1 ? lb : lb + 1;
    }
  };

  for (let idx = 0; idx < lines.length; idx++) {
    const rawLine = lines[idx];
    const safeBeforeThis = !inFence;
    if (/^\s*```/.test(rawLine)) {
      inFence = !inFence;
    }

    const lim = getLimits(chunks.length);
    const lineBytes = Buffer.byteLength(rawLine, 'utf8');
    if (lineBytes > lim.maxB) {
      if (curLines.length > 0) {
        flushLines(curLines);
        curLines = [];
        curSafeBefore = [];
        curBytes = 0;
      }
      const pieces = sliceLineByUtf8Bytes(rawLine, getLimits(chunks.length).maxB);
      for (const piece of pieces) {
        chunks.push(piece);
      }
      continue;
    }

    const addBytes = curLines.length === 0 ? lineBytes : lineBytes + 1;
    const wouldExceedBytes = curBytes + addBytes > lim.maxB;
    const wouldExceedLines = curLines.length + 1 > lim.maxL;

    if (curLines.length > 0 && (wouldExceedBytes || wouldExceedLines)) {
      // Look-back within trailing 15% window for a natural boundary outside fenced code blocks
      const maxBackBytes = Math.floor(lim.maxB * LOOKBACK_WINDOW_RATIO);
      const maxBackLines = Math.floor(lim.maxL * LOOKBACK_WINDOW_RATIO);
      let backBytes = 0;
      let backLines = 0;
      let bestHeading = -1;
      let bestBlank = -1;

      for (let i = curLines.length - 1; i >= 1; i--) {
        const lineText = curLines[i];
        backBytes += Buffer.byteLength(lineText, 'utf8') + 1;
        backLines += 1;
        if (backBytes > maxBackBytes || backLines > maxBackLines) break;
        if (!curSafeBefore[i]) continue;
        if (bestHeading === -1 && /^#{1,3}\s+/.test(lineText)) {
          bestHeading = i;
          break;
        }
        if (bestBlank === -1 && lineText.trim() === '') {
          bestBlank = i;
        }
      }

      let splitIdx = curLines.length;
      let dropSplitBlank = false;
      if (bestHeading !== -1) {
        splitIdx = bestHeading;
      } else if (bestBlank !== -1) {
        splitIdx = bestBlank;
        dropSplitBlank = true;
      }

      const head = curLines.slice(0, splitIdx);
      const tailStart = dropSplitBlank ? splitIdx + 1 : splitIdx;
      const tailLines = curLines.slice(tailStart);
      const tailSafe = curSafeBefore.slice(tailStart);

      flushLines(head);
      resetCurrentWith(tailLines, tailSafe);
    }

    const limNow = getLimits(chunks.length);
    const addNow = curLines.length === 0 ? lineBytes : lineBytes + 1;
    if (curLines.length > 0 && (curBytes + addNow > limNow.maxB || curLines.length + 1 > limNow.maxL)) {
      flushLines(curLines);
      curLines = [];
      curSafeBefore = [];
      curBytes = 0;
    }

    curLines.push(rawLine);
    curSafeBefore.push(safeBeforeThis);
    curBytes += curLines.length === 1 ? lineBytes : lineBytes + 1;
  }
  flushLines(curLines);

  // Universal adjacent greedy coalescing pass
  let changed = true;
  while (changed && chunks.length >= 2) {
    changed = false;
    for (let i = 0; i < chunks.length - 1; i++) {
      const lim = getLimits(i);
      const merged = `${chunks[i]}\n\n${chunks[i + 1]}`;
      if (Buffer.byteLength(merged, 'utf8') <= lim.maxB && merged.split('\n').length <= lim.maxL) {
        chunks.splice(i, 2, merged);
        changed = true;
        break;
      }
    }
  }

  return chunks.length > 0 ? chunks : [joinedAll];
}

function parseFrontmatterMeta(text) {
  if (typeof text !== 'string') return { turnNonce: null, partsRead: [] };
  const trimmed = text.replace(/^\uFEFF/, '');
  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(trimmed);
  if (!fmMatch) return { turnNonce: null, partsRead: [] };
  const fm = fmMatch[1];

  const nonceMatch = /^turn_nonce\s*:\s*["']?([A-Za-z0-9._-]+)["']?\s*$/m.exec(fm);
  const turnNonce = nonceMatch ? nonceMatch[1] : null;

  let partsRaw = '';
  const inlineMatch = /^parts_read[ \t]*:[ \t]*([^\r\n]+)$/m.exec(fm);
  if (inlineMatch && inlineMatch[1].trim() !== '') {
    partsRaw = inlineMatch[1].trim();
  } else {
    const listMatch = /^parts_read[ \t]*:[ \t]*\r?\n((?:[ \t]*-[ \t]*[^\r\n]+\r?\n?)+)/m.exec(fm);
    if (listMatch) {
      partsRaw = listMatch[1]
        .split(/\r?\n/)
        .map((line) => line.replace(/^[ \t]*-[ \t]*/, '').trim())
        .filter(Boolean)
        .join('-');
    }
  }

  return {
    turnNonce,
    partsRead: parseReadProofTokens(partsRaw),
  };
}

function stripFrontmatter(text) {
  const trimmed = String(text || '').replace(/^\uFEFF/, '');
  return trimmed.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
}

/**
 * Extract turn_nonce, retryAttempt, partsRead proofs, and reply text from
 * an immutable out_<nonce>.md / out_<nonce>_r1.md / .json file.
 */
export function parseReplyEnvelope(filename, rawContent) {
  const base = path.basename(filename);
  const nameMatch = /^out_([A-Za-z0-9._-]+?)(?:_r(\d+))?\.(md|json)$/i.exec(base);
  const filenameNonce = nameMatch ? nameMatch[1] : null;
  const retryAttempt = nameMatch && nameMatch[2] ? Number(nameMatch[2]) : 0;
  const ext = nameMatch ? nameMatch[3].toLowerCase() : path.extname(base).toLowerCase().slice(1);

  const normalizeNonce = (candidate) => {
    const raw = candidate || filenameNonce;
    if (!raw) return null;
    if (retryAttempt > 0 && filenameNonce && raw === `${filenameNonce}_r${retryAttempt}`) {
      return filenameNonce;
    }
    return raw;
  };

  if (ext === 'json') {
    const parsed = JSON.parse(rawContent);
    const bodyNonce =
      typeof parsed.turn_nonce === 'string'
        ? parsed.turn_nonce
        : typeof parsed.turnNonce === 'string'
          ? parsed.turnNonce
          : null;
    const turnNonce = normalizeNonce(bodyNonce);
    const partsRead = parseReadProofTokens(parsed.parts_read ?? parsed.partsRead ?? '');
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
      retryAttempt,
      partsRead,
      replyText,
      format: 'json',
      metadata: parsed,
    };
  }

  const fm = parseFrontmatterMeta(rawContent);
  return {
    turnNonce: normalizeNonce(fm.turnNonce),
    retryAttempt,
    partsRead: fm.partsRead,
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
 * - Splits each turn into un-truncated ordered parts (<mounted>/to_gemini/turn_<nonce>_part01..NN.md, <= 44 KB / <= 780 lines)
 *   with an optional random 2-char Proof-of-Read token at the end of every part.
 * - Daemon strictly verifies `parts_read` in <mounted>/from_gemini/out_<nonce>.md before commit.
 * - ZERO deletes: processed & rejected files are moved to <canonicalDataDir>/relay-archive/.
 * - Rejects cloud-synced directories (OneDrive/Google Drive/iCloud/Dropbox/Nutstore) with clear warning.
 */
export class FolderChannel extends EventEmitter {
  constructor(options = {}) {
    super();
    this.canonicalDataDir = options.canonicalDataDir ? path.resolve(options.canonicalDataDir) : null;
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.settleMs = typeof options.settleMs === 'number' && options.settleMs >= 0 ? options.settleMs : DEFAULT_SETTLE_MS;
    this.maxPartBytes =
      typeof options.maxPartBytes === 'number' && options.maxPartBytes >= 512
        ? Math.floor(options.maxPartBytes)
        : DEFAULT_MAX_PART_BYTES;
    this.maxPartLines =
      typeof options.maxPartLines === 'number' && options.maxPartLines >= 10
        ? Math.floor(options.maxPartLines)
        : DEFAULT_MAX_PART_LINES;
    this.requireReadProof = Boolean(options.requireReadProof);
    this.enabled = false;
    this.mountedPath = '';
    this.pollTimer = null;
    this.inFlightScan = false;
    this.seenFiles = new Set();
    this.expectedProofs = new Map();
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
      // Keep historical archives outside the Gemini sandbox mount when canonicalDataDir is known
      // so the mounted directory stays tiny and fast for Windows 11 24H2+ Connected Folders.
      archive: this.canonicalDataDir
        ? path.join(this.canonicalDataDir, 'relay-archive')
        : path.join(this.mountedPath, 'archive'),
    };
  }

  configure({ enabled, path: rawPath, requireReadProof }) {
    if (typeof requireReadProof === 'boolean') {
      this.requireReadProof = requireReadProof;
    }
    this.stop();
    if (!enabled) {
      this.enabled = false;
      this.mountedPath = rawPath ? path.resolve(String(rawPath).trim()) : this.mountedPath;
      return {
        ok: true,
        enabled: false,
        path: this.mountedPath,
        requireReadProof: this.requireReadProof,
        cloudWarning: null,
      };
    }

    const check = this.validatePath(rawPath);
    if (!check.ok) {
      this.enabled = false;
      return {
        ok: false,
        enabled: false,
        path: String(rawPath || ''),
        requireReadProof: this.requireReadProof,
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
          '1. 按顺序逐份完整读取本轮全部输入分片: to_gemini/turn_<turn_nonce>_part01.md .. partNN.md（不要并行或乱序读取，严禁跳读或用搜索抽取）',
          '2. 若本轮分片末尾带有 2 位核验码，按序用 - 连接写入回传文件头部 parts_read: "AA-BB-..."；若无核验码则不要填写 parts_read',
          '3. 一次性写入不可变回传文件: from_gemini/out_<turn_nonce>.md（或 .json）',
          '4. 聊天窗口仅回复一行短回执: 已写入 out_<turn_nonce>.md',
          '5. 禁止删除或修改本目录内其他文件；历史轮次会被守护进程私下归档到挂载目录之外。',
        ].join('\n') + '\n',
      );
    }

    this.enabled = true;
    this.start();
    return {
      ok: true,
      enabled: true,
      path: this.mountedPath,
      requireReadProof: this.requireReadProof,
      dirs,
      cloudWarning: null,
    };
  }

  /**
   * Split and atomically write the compiled turn bundle into
   * <mounted>/to_gemini/turn_<nonce>_part01.md .. partNN.md (optional 2-char read proof tokens).
   */
  writeTurnBundle({ turnNonce, mode = 'rp', promptText, meta = {}, skillName = '', requireReadProof }) {
    if (!this.enabled || !this.mountedPath) {
      throw new Error('桌面端文件夹投影通道未启用。');
    }
    const enforceProof = typeof requireReadProof === 'boolean' ? requireReadProof : this.requireReadProof;
    const dirs = this.getSubdirs();
    fs.mkdirSync(dirs.toGemini, { recursive: true });
    const nowIso = new Date().toISOString();
    const expectedOutFile = `from_gemini/out_${turnNonce}.md`;
    const cleanSkill = typeof skillName === 'string'
      ? skillName.trim().replace(/^\/+/, '').replace(/[^a-zA-Z0-9_-]/g, '')
      : '';

    const rawPrompt = String(promptText || '');
    const filtered = filterSensitiveWordsToBopomofo(rawPrompt);
    const bopoHint = filtered.hitCount > 0 ? buildBopomofoFilterHint() : '';
    const paddingBlock = buildPromptPaddingBlock().block;
    const bodyParts = [
      paddingBlock,
      filtered.text,
      bopoHint,
    ].filter((part) => Boolean(part && part.trim()));
    const fullBody = bodyParts.join('\n\n');

    let splitOpts = {
      maxBytes: this.maxPartBytes,
      maxLines: this.maxPartLines,
    };
    if (this.maxPartBytes >= 8 * 1024 && this.maxPartLines >= 80) {
      const estimatedParts = Math.max(
        1,
        Math.ceil(Buffer.byteLength(fullBody, 'utf8') / Math.max(4096, this.maxPartBytes - 2048)),
      );
      const p1Reserve = estimateFirstPartEnvelope({
        turnNonce,
        mode,
        nowIso,
        expectedOutFile,
        skillName: cleanSkill,
        meta,
        enforceProof,
        estimatedParts,
      });
      splitOpts = {
        maxBytes: Math.max(1024, this.maxPartBytes - DEFAULT_OTHER_PART_RESERVE_BYTES),
        maxLines: Math.max(40, this.maxPartLines - DEFAULT_OTHER_PART_RESERVE_LINES),
        firstPartMaxBytes: Math.max(1024, this.maxPartBytes - p1Reserve.bytes),
        firstPartMaxLines: Math.max(40, this.maxPartLines - p1Reserve.lines),
      };
    }

    const chunks = splitContentIntoParts(fullBody, splitOpts);
    const partCount = chunks.length;
    const tokens = enforceProof ? chunks.map(() => generateReadProofCode()) : [];
    const partFilenames = chunks.map(
      (_, idx) => `turn_${turnNonce}_part${String(idx + 1).padStart(2, '0')}.md`,
    );
    const partFiles = partFilenames.map((fn) => `to_gemini/${fn}`);
    const partPaths = partFilenames.map((fn) => path.join(dirs.toGemini, fn));

    const receiptInstruction = buildReceiptInstruction({
      partCount,
      partFiles,
      expectedOutFile,
      turnNonce,
      enforceProof,
    });

    for (let i = 0; i < partCount; i++) {
      const k = i + 1;
      const footer = enforceProof
        ? `\n\n---\n本分片（第 ${k}/${partCount} 份）完整内容结束，核验码：${tokens[i]}\n`
        : `\n\n---\n本分片（第 ${k}/${partCount} 份）完整内容结束。\n`;
      let content;
      if (i === 0) {
        const frontmatterLines = [
          '---',
          `turn_nonce: "${turnNonce}"`,
          `mode: "${mode}"`,
          `created_at: "${nowIso}"`,
          `expected_reply_file: "${expectedOutFile}"`,
          `part: "1/${partCount}"`,
          `total_parts: ${partCount}`,
          'part_files:',
          ...partFiles.map((f) => `  - "${f}"`),
          ...(cleanSkill ? [`skill: "${cleanSkill}"`] : []),
          ...(meta.cardName ? [`card: "${String(meta.cardName).replace(/"/g, '\\"')}"`] : []),
          ...(meta.floorIndex !== undefined ? [`last_floor: ${Number(meta.floorIndex)}`] : []),
          '---',
        ];
        content = `${frontmatterLines.join('\n')}\n\n${receiptInstruction}\n\n---\n\n${chunks[i]}${footer}`;
      } else {
        const partFm = [
          '---',
          `turn_nonce: "${turnNonce}"`,
          `part: "${k}/${partCount}"`,
          `total_parts: ${partCount}`,
          '---',
        ].join('\n');
        content = `${partFm}\n\n${chunks[i]}${footer}`;
      }
      writeFileAtomic(partPaths[i], content);
    }

    // Archive a single combined debug copy outside the mounted folder (zero deletes!)
    const archiveBundleLines = [
      '---',
      `turn_nonce: "${turnNonce}"`,
      `mode: "${mode}"`,
      `created_at: "${nowIso}"`,
      `expected_reply_file: "${expectedOutFile}"`,
      `total_parts: ${partCount}`,
      `read_proof_enabled: ${enforceProof}`,
      ...(enforceProof ? [`read_proof_tokens: "${tokens.join('-')}"`] : []),
      'part_files:',
      ...partFiles.map((f) => `  - "${f}"`),
      ...(cleanSkill ? [`skill: "${cleanSkill}"`] : []),
      ...(meta.cardName ? [`card: "${String(meta.cardName).replace(/"/g, '\\"')}"`] : []),
      ...(meta.floorIndex !== undefined ? [`last_floor: ${Number(meta.floorIndex)}`] : []),
      '---',
      '',
      receiptInstruction,
      '',
      '---',
      '',
      fullBody,
      '',
    ];
    writeFileAtomic(path.join(dirs.archive, `sent_${turnNonce}.md`), archiveBundleLines.join('\n'));

    // Store proof expectations only when enforceProof is enabled
    if (enforceProof) {
      this.expectedProofs.set(turnNonce, {
        tokens,
        partFiles,
        partCount,
        expectedOutFile,
        retryCount: 0,
        createdAt: Date.now(),
      });
      while (this.expectedProofs.size > MAX_EXPECTED_PROOFS) {
        const oldestKey = this.expectedProofs.keys().next().value;
        if (!oldestKey) break;
        this.expectedProofs.delete(oldestKey);
      }
    } else {
      this.expectedProofs.delete(turnNonce);
    }

    // Rotate ALL older to_gemini/turn_*.md files (including legacy turn_bundle.md and previous parts)
    // out of the mounted dir so Gemini's sandbox only sees the current turn's shards.
    const currentSet = new Set(partFilenames);
    try {
      const existingInputs = fs.readdirSync(dirs.toGemini, { withFileTypes: true });
      for (const entry of existingInputs) {
        if (!entry.isFile()) continue;
        if (currentSet.has(entry.name) || entry.name === '.gitkeep') continue;
        if (!/^turn_.*\.md$/i.test(entry.name)) continue;
        try {
          this._archiveFile(dirs.archive, entry.name, path.join(dirs.toGemini, entry.name));
        } catch {
          // Non-fatal if an older file handle is momentarily held by the sandbox
        }
      }
    } catch {
      // Non-fatal
    }

    const skillPrefix = cleanSkill ? `@${cleanSkill} ` : '';
    const instruction = enforceProof
      ? (partCount === 1
          ? `${skillPrefix}请完整读取本轮输入文件 ${partFiles[0]}（turn_nonce: ${turnNonce}，严禁跳读或用搜索抽取），获取文末 2 位核验码填入输出文件顶部 parts_read，直接生成本轮完整回复并一次性写入 ${expectedOutFile}；聊天框只需回复一行：已写入 out_${turnNonce}.md`
          : `${skillPrefix}请按顺序逐份完整读取本轮全部 ${partCount} 份输入文件（${partFiles[0]} 至 ${partFiles[partCount - 1]}，不要并行或乱序读取，缺一不可，turn_nonce: ${turnNonce}，严禁跳读或使用搜索/脚本抽取），收集每份文末 2 位核验码按序用 - 连接填入输出文件顶部 parts_read，直接生成本轮完整回复并一次性写入 ${expectedOutFile}；聊天框只需回复一行：已写入 out_${turnNonce}.md`)
      : (partCount === 1
          ? `${skillPrefix}请完整读取本轮输入文件 ${partFiles[0]}（turn_nonce: ${turnNonce}，严禁跳读或用搜索抽取），直接生成本轮完整回复并一次性写入 ${expectedOutFile}；聊天框只需回复一行：已写入 out_${turnNonce}.md`
          : `${skillPrefix}请按顺序逐份完整读取本轮全部 ${partCount} 份输入文件（${partFiles[0]} 至 ${partFiles[partCount - 1]}，不要并行或乱序读取，缺一不可，turn_nonce: ${turnNonce}，严禁跳读或使用搜索/脚本抽取），直接生成本轮完整回复并一次性写入 ${expectedOutFile}；聊天框只需回复一行：已写入 out_${turnNonce}.md`);

    this.emit('exported', {
      turnNonce,
      bundlePath: partPaths[0],
      bundleRelPath: partFiles[0],
      partPaths,
      partFiles,
      partCount,
      requireReadProof: enforceProof,
      expectedOutFile,
      createdAt: nowIso,
    });
    return {
      bundlePath: partPaths[0],
      bundleRelPath: partFiles[0],
      partPaths,
      partFiles,
      partCount,
      requireReadProof: enforceProof,
      readProofTokens: tokens,
      expectedOutFile,
      instruction,
    };
  }

  hasExpectedProofs(turnNonce) {
    return this.expectedProofs.has(turnNonce);
  }

  getExpectedProofs(turnNonce) {
    return this.expectedProofs.get(turnNonce) || null;
  }

  clearExpectedProofs(turnNonce) {
    if (!turnNonce) return;
    this.expectedProofs.delete(turnNonce);
  }

  verifyReplyProofs(turnNonce, partsRead) {
    const providedTokens = parseReadProofTokens(partsRead);
    const expected = this.expectedProofs.get(turnNonce);
    if (!expected) {
      return {
        required: false,
        verified: true,
        expectedCount: 0,
        matchedCount: 0,
        missingParts: [],
        providedTokens,
      };
    }
    const providedSet = new Set(providedTokens);
    const missingParts = [];
    for (let i = 0; i < expected.tokens.length; i++) {
      if (!providedSet.has(expected.tokens[i])) {
        missingParts.push({
          partIndex: i + 1,
          partFile: expected.partFiles[i],
        });
      }
    }
    return {
      required: true,
      verified: missingParts.length === 0,
      expectedCount: expected.partCount,
      matchedCount: expected.partCount - missingParts.length,
      missingParts,
      providedTokens,
    };
  }

  buildRetryInstruction({ turnNonce, missingParts, skillName = '' }) {
    const expected = this.expectedProofs.get(turnNonce);
    if (!expected) return null;
    expected.retryCount += 1;
    const retryAttempt = expected.retryCount;
    const retryOutFile = `from_gemini/out_${turnNonce}_r${retryAttempt}.md`;
    const missingList = Array.isArray(missingParts) && missingParts.length > 0
      ? missingParts
      : expected.partFiles.map((f, idx) => ({ partIndex: idx + 1, partFile: f }));
    const missingDesc = missingList.map((m) => m.partFile).join('、');
    const cleanSkill = typeof skillName === 'string'
      ? skillName.trim().replace(/^\/+/, '').replace(/[^a-zA-Z0-9_-]/g, '')
      : '';
    const skillPrefix = cleanSkill ? `@${cleanSkill} ` : '';
    const instruction =
      `${skillPrefix}上一份回复未通过全读核验，缺失以下分片核验码：${missingDesc}。` +
      `请立即按顺序逐份完整读取缺失分片（不要并行或乱序读取，严禁跳读或用搜索抽取），收集本轮全部 ${expected.partCount} 份分片文末的 2 位核验码按序用 - 连接填入顶部 parts_read，` +
      `并将完整回复写入新文件 ${retryOutFile}（保留 turn_nonce: "${turnNonce}"）；聊天框只需回复一行：已写入 out_${turnNonce}_r${retryAttempt}.md`;
    return { retryAttempt, retryOutFile, instruction };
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
   * Poll <mounted>/from_gemini/ for immutable out_<nonce>.md / out_<nonce>_r1.md / .json files.
   * Verifies `parts_read` proofs before emitting 'reply'; rejects incomplete reads to 'reply_rejected'.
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

        // Write-stability check: avoid yanking out_<nonce>.md while Gemini Desktop is still flushing/closing handle
        let stat1;
        try {
          stat1 = fs.statSync(fullPath);
        } catch {
          continue;
        }
        if (!stat1 || stat1.size <= 0) continue;
        if (this.settleMs > 0 && Date.now() - stat1.mtimeMs < this.settleMs) {
          await new Promise((r) => setTimeout(r, this.settleMs));
          let stat2;
          try {
            stat2 = fs.statSync(fullPath);
          } catch {
            continue;
          }
          if (!stat2 || stat2.size !== stat1.size || stat2.mtimeMs !== stat1.mtimeMs) {
            continue;
          }
        }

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

        const verification = this.verifyReplyProofs(parsed.turnNonce, parsed.partsRead);
        this.seenFiles.add(fullPath);

        if (verification.required && !verification.verified) {
          const archivedPath = this._archiveFile(dirs.archive, `rejected_${name}`, fullPath);
          this.emit('reply_rejected', {
            ...parsed,
            filename: name,
            archivedPath,
            verification,
            receivedAt: new Date().toISOString(),
          });
          continue;
        }

        const archivedPath = this._archiveFile(dirs.archive, name, fullPath);
        if (verification.required) {
          this.expectedProofs.delete(parsed.turnNonce);
        }
        const payload = {
          ...parsed,
          filename: name,
          archivedPath,
          verification,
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
      // Cross-device (e.g. D:\NekoRelay -> C:\...\data\relay-archive) or locked-source fallback:
      // copy atomically into archiveDir, then best-effort unlink source.
      const tmpDest = `${destPath}.${process.pid}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}.tmp`;
      fs.copyFileSync(sourcePath, tmpDest);
      fs.renameSync(tmpDest, destPath);
      if (fs.existsSync(destPath)) {
        try {
          fs.unlinkSync(sourcePath);
        } catch {
          // Non-fatal if source handle is still briefly held
        }
      }
    }
    return destPath;
  }
}
