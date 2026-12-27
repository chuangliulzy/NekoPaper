import crypto from 'node:crypto';
import {
  BUILTIN_WRITING_PRESETS,
  getDefaultPresetIds,
  getPresetById,
} from './default-presets.mjs';
import { createZipBuffer, normalizeZipPath } from './zip-writer.mjs';

export { BUILTIN_WRITING_PRESETS, getDefaultPresetIds, getPresetById };

export const GEMINI_SKILL_LIMITS = Object.freeze({
  maxNameChars: 64,
  maxDescriptionChars: 1024,
  maxSkillMdChars: 500_000,
  maxFileCount: 100,
  maxTotalBytes: 100 * 1024 * 1024,
  maxDirectoryDepth: 2, // Strict flat layout: SKILL.md + references/*.md
});

const DEFAULT_SKILL_NAME = 'tavern-rp-writer';
const DEFAULT_SKILL_DESCRIPTION =
  '用于沉浸式中文互动小说、角色扮演与酒馆风格创作的写作规范与预设技能包。当用户开始角色扮演、续写故事剧情、演绎角色对话，或要求遵循酒馆输出结构（正文、选项建议、记忆摘要与状态变量更新）时自动启用。支持纯聊天 Mode C 与可选桌面端 Connected folders 协作。';

const FORBIDDEN_SCRIPT_EXT_RE = /\.(ts|tsx|mts|cts|js|mjs|cjs|jsx|exe|dll|bat|cmd|ps1|sh|py|vbs)$/i;
const NETWORK_SCRIPT_RE = /\b(?:fetch\s*\(|XMLHttpRequest\b|WebSocket\b|axios\.|curl\s+|wget\s+|Invoke-WebRequest\b|urllib\b|requests\.(?:get|post)\b)/i;

/**
 * Strip UTF-8 BOM and normalize line endings strictly to LF (\n).
 * @param {string} text
 * @returns {string}
 */
function normalizeLf(text) {
  return String(text ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
}

/**
 * Strip HTML comments so SKILL.md stays ultra-clean pure Markdown.
 * @param {string} text
 * @returns {string}
 */
function stripHtmlComments(text) {
  return String(text ?? '').replace(/<!--[\s\S]*?-->/g, '').trim();
}

/**
 * Normalize any user input into a valid Gemini Skill ASCII kebab-case name (<= 64 chars).
 * @param {string} [rawName]
 * @returns {string}
 */
export function normalizeSkillName(rawName) {
  const input = String(rawName ?? '').trim().toLowerCase();
  let slug = input
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, GEMINI_SKILL_LIMITS.maxNameChars)
    .replace(/-+$/g, '');
  if (!slug) {
    slug = DEFAULT_SKILL_NAME;
  }
  return slug;
}

/**
 * Normalize Skill description into a safe single-line plain YAML scalar (<= 1024 chars):
 * - strips UTF-8 BOM, HTML comments, raw `<` / `>` tags
 * - removes tricky ASCII quotes and YAML flow chars (`[`, `]`, `{`, `}`, `#`, `: `)
 * - preserves crisp Chinese & English readability for unquoted YAML frontmatter
 *
 * @param {string} [rawDesc]
 * @returns {string}
 */
export function normalizeSkillDescription(rawDesc) {
  let clean = normalizeLf(rawDesc ?? '').trim() || DEFAULT_SKILL_DESCRIPTION;
  clean = clean
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/?[a-zA-Z0-9_:-]+(?:\s[^>]*)?>/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/["'`]/g, '')
    .replace(/:\s+/g, '：')
    .replace(/^[#\-*&!|>{%@\[\],?]+\s*/g, '')
    .replace(/\s+#(?=\s|$)/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!clean) {
    clean = DEFAULT_SKILL_DESCRIPTION;
  }
  if (clean.length <= GEMINI_SKILL_LIMITS.maxDescriptionChars) {
    return clean;
  }
  return `${clean.slice(0, GEMINI_SKILL_LIMITS.maxDescriptionChars - 1)}…`;
}

/**
 * Detect dynamic SillyTavern macros, EJS templates, or depth-0 anchors that cannot be
 * statically baked into a Gemini Skill and should remain in per-turn prompts.
 * @param {string} text
 * @returns {string[]}
 */
export function detectDynamicMarkers(text) {
  const source = normalizeLf(text ?? '');
  if (!source) return [];
  const found = [];

  if (/\{\{\s*(getvar|setvar|addvar|incvar|decvar|getglobalvar|setglobalvar|random|roll|pick)\b/i.test(source)) {
    found.push('ST 动态变量/随机宏（如 {{getvar}} / {{setvar}} / {{random}}）');
  }
  if (/<%[\s\S]*?%>/.test(source)) {
    found.push('EJS 动态模板标签（<% ... %>）');
  }
  if (/(^|[\s([,;])@D0\b|depth\s*[:=]\s*0\b|in_chat_depth\s*[:=]\s*0\b/i.test(source)) {
    found.push('深度 0 动态注入标记（@D0 / depth 0）');
  }
  return found;
}

/**
 * Normalize staticBlocks input into clean, uniform objects while filtering unsafe scripts.
 * @param {unknown} rawBlocks
 * @returns {{ keptBlocks: Array<{ name: string, content: string, category: string }>, warnings: string[] }}
 */
function sanitizeStaticBlocks(rawBlocks) {
  const keptBlocks = [];
  const warnings = [];
  if (!rawBlocks) return { keptBlocks, warnings };

  const list = Array.isArray(rawBlocks)
    ? rawBlocks
    : typeof rawBlocks === 'string'
      ? [{ name: '静态补充预设', content: rawBlocks }]
      : [];

  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (item == null) continue;

    let name = `静态区块 ${i + 1}`;
    let filename = '';
    let content = '';
    let kind = 'markdown';
    let category = '静态预设';

    if (typeof item === 'string') {
      content = item;
    } else if (typeof item === 'object') {
      const obj = /** @type {Record<string, unknown>} */ (item);
      name = String(obj.name ?? obj.title ?? obj.label ?? obj.identifier ?? name).trim() || name;
      filename = String(obj.filename ?? obj.path ?? '').trim();
      content = normalizeLf(String(obj.content ?? obj.text ?? ''));
      kind = String(obj.kind ?? obj.type ?? 'markdown').trim().toLowerCase();
      category = String(obj.category ?? '静态预设').trim() || '静态预设';
    } else {
      continue;
    }

    const trimmedContent = content.trim();
    if (!trimmedContent) continue;

    // Filter TypeScript / executable script files strictly
    if (
      (filename && FORBIDDEN_SCRIPT_EXT_RE.test(filename)) ||
      FORBIDDEN_SCRIPT_EXT_RE.test(name) ||
      kind === 'ts' ||
      kind === 'typescript' ||
      kind === 'script'
    ) {
      warnings.push(
        `已过滤脚本/非纯文档区块「${filename || name}」：Gemini Skills 包仅打包纯 Markdown/静态规则，不含 .ts 或可执行脚本。`,
      );
      continue;
    }

    // Filter fenced code blocks that look like internet-dependent scripts
    const codeBlockMatches = trimmedContent.match(/```(?:ts|typescript|js|javascript|sh|bash|ps1|powershell|python|py)\b[\s\S]*?```/gi) ?? [];
    if (codeBlockMatches.some((block) => NETWORK_SCRIPT_RE.test(block))) {
      warnings.push(
        `已过滤含联网脚本片段的区块「${name}」：Gemini Skills 禁止打包依赖外网请求的脚本内容。`,
      );
      continue;
    }

    const dynamicMarkers = detectDynamicMarkers(trimmedContent);
    if (dynamicMarkers.length > 0) {
      warnings.push(
        `区块「${name}」检测到 ${dynamicMarkers.join('、')}：这些动态逻辑无法在静态 Skill 中实时求值，请继续保留在每轮提示词中由本地端编译。`,
      );
    }

    keptBlocks.push({ name, content: trimmedContent, category });
  }

  return { keptBlocks, warnings };
}

/**
 * Resolve final ordered presets according to explicit selection and includeFolderProtocol toggle.
 * @param {{ selectedPresetIds?: string[], includeFolderProtocol?: boolean }} params
 */
function resolveSelectedPresets({ selectedPresetIds, includeFolderProtocol }) {
  const baseIds = Array.isArray(selectedPresetIds)
    ? selectedPresetIds.map(String)
    : getDefaultPresetIds();

  const idSet = new Set(baseIds);
  if (includeFolderProtocol === true) {
    idSet.add('folder-protocol-desktop');
  } else if (includeFolderProtocol === false) {
    idSet.delete('folder-protocol-desktop');
  }

  const ordered = [];
  for (const preset of BUILTIN_WRITING_PRESETS) {
    if (idSet.has(preset.id)) {
      ordered.push(preset);
    }
  }
  return ordered;
}

/**
 * Filter MVU `<update>` references out of output-contract content when includeMvuContract === false.
 * @param {string} text
 * @param {boolean} includeMvuContract
 * @returns {string}
 */
function adaptOutputContractText(text, includeMvuContract) {
  const clean = normalizeLf(text);
  if (includeMvuContract) return clean;
  return clean
    .replace(/\n4\. \*\*`?<update>`?\*\*[^\n]*/g, '')
    .replace(/\n## `<update>` MVU 状态变量增量规范[\s\S]*?(?=\n## 兼容说明)/g, '\n')
    .replace(/及 `<UpdateVariable>`/g, '')
    .replace(/、`<update>`/g, '')
    .trim();
}

/**
 * Canonical JSON payload used for deterministic SHA-256 skill hashing.
 */
function buildHashPayload({
  selectedPresetIds,
  staticBlocks,
  includeFolderProtocol,
  includeMvuContract,
  customNotes,
}) {
  const presets = resolveSelectedPresets({ selectedPresetIds, includeFolderProtocol });
  const mvuEnabled = includeMvuContract !== false;
  const folderEnabled = presets.some((p) => p.id === 'folder-protocol-desktop');
  const { keptBlocks } = sanitizeStaticBlocks(staticBlocks);

  return {
    schemaVersion: 2,
    includeFolderProtocol: folderEnabled,
    includeMvuContract: mvuEnabled,
    presets: presets.map((p) => ({
      id: p.id,
      filename: p.filename,
      content: p.id === 'output-contract' ? adaptOutputContractText(p.content, mvuEnabled) : normalizeLf(p.content),
    })),
    staticBlocks: keptBlocks.map((b) => ({
      name: b.name,
      category: b.category,
      content: b.content,
    })),
    customNotes: normalizeLf(customNotes ?? '').trim(),
  };
}

/**
 * Compute deterministic SHA-256 hex digest representing the active Skill contents.
 * Any change to selected presets, preset contents, staticBlocks, flags, or customNotes
 * produces a new hash so the Companion UI can warn when a re-upload is needed.
 *
 * @param {{
 *   selectedPresetIds?: string[],
 *   staticBlocks?: Array<Record<string, unknown> | string>,
 *   includeFolderProtocol?: boolean,
 *   includeMvuContract?: boolean,
 *   customNotes?: string
 * }} params
 * @returns {string} 64-character lowercase SHA-256 hex string
 */
export function computeSkillHash(params = {}) {
  const payload = buildHashPayload(params);
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(payload), 'utf8')
    .digest('hex');
}

/**
 * Build clean YAML frontmatter (plain single-line scalars, LF-only, no BOM, no `<`/`>`).
 * @param {string} skillName
 * @param {string} skillDescription
 * @returns {string[]}
 */
function buildFrontmatterLines(skillName, skillDescription) {
  return [
    '---',
    `name: ${skillName}`,
    `description: ${skillDescription}`,
    '---',
    '',
  ];
}

/**
 * Render the root SKILL.md document for the multi-file flat Skill folder.
 * Contains clean frontmatter, core writing presets inline (effective without lazy reads),
 * output contract, platform clarity note, and flat references/*.md index.
 * Contains zero HTML comments, LF-only line endings, no BOM.
 */
function renderSkillMd({
  skillName,
  skillDescription,
  presets,
  includeFolderProtocol,
  includeMvuContract,
  keptBlocks,
  customNotes,
  cardSummary,
  referenceFiles,
}) {
  const writingPresets = presets.filter(
    (p) => p.id !== 'output-contract' && p.id !== 'folder-protocol-desktop',
  );
  const outputPreset = presets.find((p) => p.id === 'output-contract') ?? null;
  const folderPreset = presets.find((p) => p.id === 'folder-protocol-desktop') ?? null;

  const lines = [
    ...buildFrontmatterLines(skillName, skillDescription),
    `# ${skillName} — 酒馆沉浸式写作预设技能包`,
    '',
    '> 本技能包内置酒馆常用中文互动小说与角色扮演写作预设。即使不额外展开 `references/` 子文件，下方核心写作守则与输出契约亦已直接生效；需要更详细示例时可按需查阅对应参考文档。',
    '',
    '## 1. 运行平台与挂载说明',
    '',
    '- **Gemini Web 浏览器版 / 纯聊天 Mode C（默认）**：完全在聊天窗口中运行，**无需也不支持挂载本地文件夹**；请直接输出完整回复供 Companion 同步。',
    '- **Gemini Desktop App（Windows / macOS）**：**仅桌面端**支持 `Task` → `Connected folders` 可选目录挂载。',
  ];

  if (includeFolderProtocol && folderPreset) {
    lines.push(
      '- **当前技能包已开启桌面端可选目录协议**：当且仅当用户通过 Gemini 桌面端 `Connected folders` 发起且本轮消息指向 `to_gemini/turn_bundle.md` 时，执行桌面端单向读写协议；否则仍按纯聊天 Mode C 直接回复。',
    );
  } else {
    lines.push(
      '- **当前技能包模式**：纯聊天 Mode C（零目录挂载、零文件读写依赖）。',
    );
  }
  lines.push('');

  if (writingPresets.length > 0) {
    lines.push('## 2. 核心写作预设守则（直接生效）');
    lines.push('');
    for (const preset of writingPresets) {
      lines.push(`### ${preset.title}（${preset.category}）`);
      lines.push('');
      const bodyText = preset.category === '增强模板' ? preset.content : preset.coreSummary;
      lines.push(stripHtmlComments(normalizeLf(bodyText)));
      lines.push('');
    }
  }

  lines.push('## 3. 输出结构契约');
  lines.push('');
  if (outputPreset) {
    const summaryText = includeMvuContract
      ? outputPreset.coreSummary
      : outputPreset.coreSummary
          .split('\n')
          .filter((line) => !line.includes('<update>'))
          .join('\n');
    lines.push(stripHtmlComments(normalizeLf(summaryText)));
    lines.push('');
    lines.push('标准区块顺序：');
    lines.push('1. 完整互动小说正文');
    lines.push('2. 可选 `<wave_options>...</wave_options>`（3–4 条简短行动建议）');
    lines.push('3. `<memory_summary>...</memory_summary>`（约 150–220 字客观剧情摘要）');
    if (includeMvuContract) {
      lines.push('4. 可选 `<update><json_patch>[...]</json_patch></update>`（仅在本轮提示词启用 MVU 状态变量时输出增量变更）');
    }
  } else {
    lines.push('直接输出完整、自然的互动小说正文；如本轮提示词指定了额外结构标签，以本轮提示词要求为准。');
  }
  lines.push('');

  if (cardSummary) {
    lines.push('## 4. 当前剧目 / 角色摘要');
    lines.push('');
    lines.push(stripHtmlComments(cardSummary));
    lines.push('');
  }

  const nextSec = cardSummary ? 5 : 4;
  if (includeFolderProtocol && folderPreset) {
    lines.push(`## ${nextSec}. 桌面端可选挂载目录协议（Desktop-Only Opt-in）`);
    lines.push('');
    lines.push(stripHtmlComments(normalizeLf(folderPreset.coreSummary)));
    lines.push('');
  }

  if (keptBlocks.length > 0) {
    const staticSec = nextSec + (includeFolderProtocol && folderPreset ? 1 : 0);
    lines.push(`## ${staticSec}. 附带静态预设摘要`);
    lines.push('');
    for (const block of keptBlocks) {
      const cleaned = stripHtmlComments(block.content);
      const preview = cleaned.length > 260
        ? `${cleaned.slice(0, 260).replace(/\s+/g, ' ')}…（完整内容见 \`references/static-blocks.md\`）`
        : cleaned.replace(/\n+/g, ' ');
      lines.push(`- **${block.name}**（${block.category}）：${preview}`);
    }
    lines.push('');
  }

  if (customNotes) {
    lines.push('## 自定义补充说明');
    lines.push('');
    lines.push(stripHtmlComments(customNotes));
    lines.push('');
  }

  lines.push('## 参考文档索引');
  lines.push('');
  for (const refPath of referenceFiles) {
    lines.push(`- \`${refPath}\``);
  }
  lines.push('');

  return normalizeLf(lines.join('\n')).replace(/\n{3,}/g, '\n\n');
}

/**
 * Build a SINGLE completely self-contained SKILL.md string containing the clean YAML
 * frontmatter, core summaries, AND full expanded writing presets, output contract,
 * optional Desktop folder protocol, card summary, static blocks, and custom notes.
 * Guaranteed 1-file upload fallback for Gemini Desktop / Web `Upload skill`.
 *
 * @param {{
 *   skillName?: string,
 *   skillDescription?: string,
 *   selectedPresetIds?: string[],
 *   staticBlocks?: Array<Record<string, unknown> | string>,
 *   includeFolderProtocol?: boolean,
 *   includeMvuContract?: boolean,
 *   customNotes?: string,
 *   cardSummary?: string
 * }} [options]
 * @returns {string}
 */
export function buildSingleSkillMd(options = {}) {
  const skillName = normalizeSkillName(options.skillName);
  const skillDescription = normalizeSkillDescription(options.skillDescription);
  const includeMvuContract = options.includeMvuContract !== false;
  const presets = resolveSelectedPresets({
    selectedPresetIds: options.selectedPresetIds,
    includeFolderProtocol: options.includeFolderProtocol,
  });
  const includeFolderProtocol = presets.some((p) => p.id === 'folder-protocol-desktop');
  const customNotes = stripHtmlComments(normalizeLf(options.customNotes ?? '').trim());
  const cardSummary = stripHtmlComments(normalizeLf(options.cardSummary ?? '').trim());
  const { keptBlocks } = sanitizeStaticBlocks(options.staticBlocks);

  const writingPresets = presets.filter(
    (p) => p.id !== 'output-contract' && p.id !== 'folder-protocol-desktop',
  );
  const outputPreset = presets.find((p) => p.id === 'output-contract') ?? null;
  const folderPreset = presets.find((p) => p.id === 'folder-protocol-desktop') ?? null;

  const lines = [
    ...buildFrontmatterLines(skillName, skillDescription),
    `# ${skillName} — 酒馆沉浸式写作预设技能包（单文件完整版）`,
    '',
    '> 本文件为单文件完整自包含版，已完整收录所有已选酒馆写作预设、细则与示例，可直接作为唯一文件上传至 Gemini Skills，无需附加任何子文件夹。',
    '',
    '## 运行平台与挂载说明',
    '',
    '- **Gemini Web 浏览器版 / 纯聊天 Mode C（默认）**：完全在聊天窗口中运行，**无需也不支持挂载本地文件夹**；请直接输出完整回复供 Companion 同步。',
    '- **Gemini Desktop App（Windows / macOS）**：**仅桌面端**支持 `Task` → `Connected folders` 可选目录挂载。',
    includeFolderProtocol && folderPreset
      ? '- **当前模式**：已包含桌面端可选目录协议（仅在 Gemini Desktop App 开启 `Connected folders` 且指向 `to_gemini/turn_bundle.md` 时启用）。'
      : '- **当前模式**：纯聊天 Mode C（零目录挂载、零文件读写依赖）。',
    '',
  ];

  if (writingPresets.length > 0) {
    lines.push('## 核心写作预设守则（完整细则）');
    lines.push('');
    for (const preset of writingPresets) {
      lines.push(stripHtmlComments(normalizeLf(preset.content)));
      lines.push('');
    }
    lines.push('### 落笔前 4 项快速自检');
    lines.push('');
    lines.push('1. 感官与动作是否具体，情绪是否通过细节「展示」出来而非笼统概括？');
    lines.push('2. 玩家的台词、动作决定与内心活动是否留白给用户本人？');
    lines.push('3. 本轮时间、地点、天气、衣着伤势与关键物品归属是否和上一轮严密衔接？');
    lines.push('4. 结尾是否自然停在当下画面与互动钩子上，避免总结说教或仓促跳场？');
    lines.push('');
  }

  lines.push('## 输出结构契约');
  lines.push('');
  if (outputPreset) {
    const body = adaptOutputContractText(outputPreset.content, includeMvuContract);
    lines.push(stripHtmlComments(body));
  } else {
    lines.push('直接输出完整、自然的互动小说正文；如本轮提示词指定了额外结构标签，以本轮提示词要求为准。');
  }
  lines.push('');

  if (cardSummary) {
    lines.push('## 当前剧目与角色摘要');
    lines.push('');
    lines.push(cardSummary);
    lines.push('');
  }

  if (includeFolderProtocol && folderPreset) {
    lines.push('## 桌面端可选挂载目录协议');
    lines.push('');
    lines.push(stripHtmlComments(normalizeLf(folderPreset.content)));
    lines.push('');
  }

  if (keptBlocks.length > 0) {
    lines.push('## 附带静态预设补充区块');
    lines.push('');
    for (const block of keptBlocks) {
      lines.push(`### ${block.name}（${block.category}）`);
      lines.push('');
      lines.push(stripHtmlComments(block.content));
      lines.push('');
    }
  }

  if (customNotes) {
    lines.push('## 自定义补充说明');
    lines.push('');
    lines.push(customNotes);
    lines.push('');
  }

  const singleMd = normalizeLf(lines.join('\n')).replace(/\n{3,}/g, '\n\n');
  if (singleMd.length > GEMINI_SKILL_LIMITS.maxSkillMdChars) {
    throw new Error(`单文件 SKILL.md 字符数超出上限（${singleMd.length} > ${GEMINI_SKILL_LIMITS.maxSkillMdChars}）`);
  }
  return singleMd;
}

function renderUsageGuide({ includeFolderProtocol, skillName, skillHash }) {
  return normalizeLf(`# 使用与平台说明（${skillName}）

## 上传方式说明（Gemini Desktop / Web）

- Gemini Desktop 的 **Upload skill** 窗口接收**文件夹（含根目录 \`SKILL.md\` 与纯 \`.md\` 参考文件）**或**单个 \`SKILL.md\` 文件**，不直接接收 \`.zip\` 压缩包。
- **推荐上传方式 1（文件夹）**：直接拖入导出的 \`${skillName}/\` 文件夹（本包采用扁平一级 \`references/*.md\` 结构，无多余嵌套子目录）。
- **推荐上传方式 2（单文件兜底）**：如拖拽文件夹遇到校验波动，直接上传 \`${skillName}-single/SKILL.md\` 即可包含全部已选写作预设与输出契约。
- **\`.zip\` 文件**：仅用于本地备份或传输存档，上传前请解压后拖入文件夹。

## 平台能力对比

| 平台 | 是否支持 \`SKILL.md\` | 是否支持 \`Connected folders\` 本地目录挂载 | 推荐运行模式 |
| --- | --- | --- | --- |
| **Gemini Web 浏览器版** | 支持 | **不支持** | 纯聊天 Mode C（零挂载） |
| **Gemini Desktop App（Windows / macOS）** | 支持 | **支持（仅桌面端 \`Task\` → \`Connected folders\`）** | 纯聊天 Mode C 或可选目录投影模式 |

## 当前包配置

- **技能包标识**：\`${skillName}\`
- **内容哈希（前 16 位）**：\`${skillHash.slice(0, 16)}\`
- **桌面端可选目录协议**：${includeFolderProtocol ? '已启用（仅桌面端 `Task` → `Connected folders` 时生效）' : '未启用（纯聊天 Mode C）'}

## 更新与重新上传提示

- 每当你修改写作预设勾选、角色卡摘要、自定义补充说明或切换目录协议开关时，技能包的内容哈希会随之变化。
- Companion 侧边栏会提示哈希不一致；此时重新导出文件夹或单文件 \`SKILL.md\` 并上传覆盖即可。
- 涉及 \`{{getvar}}\`、\`<% ... %>\` EJS 或 \`@D0\` 等每轮动态计算的逻辑，仍由本地 Companion 端编译进当轮提示词，无需重复上传 Skill。
`);
}

/**
 * Package selected writing presets, static blocks, and platform protocol into:
 * - flat Gemini Apps Skill compliant files (`SKILL.md` + 1-level `references/*.md`)
 * - self-contained single-file `singleSkillMd`
 * - backup UTF-8 `zipBuffer`
 *
 * @param {{
 *   skillName?: string,
 *   skillDescription?: string,
 *   selectedPresetIds?: string[],
 *   staticBlocks?: Array<Record<string, unknown> | string>,
 *   includeFolderProtocol?: boolean,
 *   includeMvuContract?: boolean,
 *   customNotes?: string,
 *   cardSummary?: string
 * }} [options]
 * @returns {{
 *   files: Array<{ path: string, content: string }>,
 *   zipBuffer: Buffer,
 *   singleSkillMd: string,
 *   skillHash: string,
 *   stats: {
 *     fileCount: number,
 *     totalBytes: number,
 *     skillMdChars: number,
 *     singleSkillMdChars: number,
 *     warnings: string[]
 *   }
 * }}
 */
export function buildSkillPackage(options = {}) {
  const skillName = normalizeSkillName(options.skillName);
  const skillDescription = normalizeSkillDescription(options.skillDescription);
  const includeMvuContract = options.includeMvuContract !== false;
  const presets = resolveSelectedPresets({
    selectedPresetIds: options.selectedPresetIds,
    includeFolderProtocol: options.includeFolderProtocol,
  });
  const includeFolderProtocol = presets.some((p) => p.id === 'folder-protocol-desktop');
  const customNotes = normalizeLf(options.customNotes ?? '').trim();
  const cardSummary = normalizeLf(options.cardSummary ?? '').trim();

  const { keptBlocks, warnings } = sanitizeStaticBlocks(options.staticBlocks);

  const noteMarkers = detectDynamicMarkers(customNotes);
  if (noteMarkers.length > 0) {
    warnings.push(
      `自定义补充说明检测到 ${noteMarkers.join('、')}：这些动态逻辑请保留在每轮提示词中实时求值。`,
    );
  }
  const cardMarkers = detectDynamicMarkers(cardSummary);
  if (cardMarkers.length > 0) {
    warnings.push(
      `角色摘要检测到 ${cardMarkers.join('、')}：这些动态逻辑请保留在每轮提示词中实时求值。`,
    );
  }

  if (options.skillName && normalizeSkillName(options.skillName) !== String(options.skillName).trim()) {
    warnings.push(`技能名称已规范化为 kebab-case：「${skillName}」。`);
  }

  const skillHash = computeSkillHash({
    selectedPresetIds: options.selectedPresetIds,
    staticBlocks: options.staticBlocks,
    includeFolderProtocol: options.includeFolderProtocol,
    includeMvuContract,
    customNotes,
  });

  /** @type {Array<{ path: string, content: string }>} */
  const refEntries = [];

  for (const preset of presets) {
    const rawBody = preset.id === 'output-contract'
      ? adaptOutputContractText(preset.content, includeMvuContract)
      : normalizeLf(preset.content);
    const flatPath = normalizeZipPath(preset.filename);
    refEntries.push({
      path: flatPath,
      content: `${rawBody.trim()}\n`,
    });
  }

  if (cardSummary) {
    refEntries.push({
      path: 'references/card-summary.md',
      content: normalizeLf(`# 当前剧目与角色摘要\n\n${cardSummary}\n`),
    });
  }

  if (keptBlocks.length > 0) {
    const blockMd = [
      '# 静态预设补充区块',
      '',
      '> 本文件汇总来自酒馆预设/世界书的静态纯文本写作规则；动态宏、EJS 与 `.ts` 脚本已被自动分离或过滤。',
      '',
      ...keptBlocks.flatMap((block) => [
        `## ${block.name}`,
        '',
        `- 分类：${block.category}`,
        '',
        block.content,
        '',
      ]),
    ].join('\n');
    refEntries.push({
      path: 'references/static-blocks.md',
      content: normalizeLf(blockMd),
    });
  }

  refEntries.push({
    path: 'references/usage-guide.md',
    content: renderUsageGuide({ includeFolderProtocol, skillName, skillHash }),
  });

  const referenceFiles = refEntries.map((f) => f.path);

  const skillMdContent = renderSkillMd({
    skillName,
    skillDescription,
    presets,
    includeFolderProtocol,
    includeMvuContract,
    keptBlocks,
    customNotes,
    cardSummary,
    referenceFiles,
  });

  const singleSkillMd = buildSingleSkillMd(options);

  const files = [
    { path: 'SKILL.md', content: skillMdContent },
    ...refEntries,
  ];

  // Validate Gemini Apps Skill hard specs & flat 1-level references/
  for (const f of files) {
    const depth = f.path.split('/').length;
    if (depth > GEMINI_SKILL_LIMITS.maxDirectoryDepth) {
      throw new Error(`文件目录层级超出扁平化限制（>${GEMINI_SKILL_LIMITS.maxDirectoryDepth}）：${f.path}`);
    }
    if (FORBIDDEN_SCRIPT_EXT_RE.test(f.path)) {
      throw new Error(`禁止将脚本文件打入 Skill 包：${f.path}`);
    }
  }

  const skillMdChars = skillMdContent.length;
  if (skillMdChars > GEMINI_SKILL_LIMITS.maxSkillMdChars) {
    throw new Error(`SKILL.md 字符数超出上限（${skillMdChars} > ${GEMINI_SKILL_LIMITS.maxSkillMdChars}）`);
  }
  if (files.length > GEMINI_SKILL_LIMITS.maxFileCount) {
    throw new Error(`Skill 包文件数超出上限（${files.length} > ${GEMINI_SKILL_LIMITS.maxFileCount}）`);
  }

  const totalBytes = files.reduce((sum, f) => sum + Buffer.byteLength(f.content, 'utf8'), 0);
  if (totalBytes >= GEMINI_SKILL_LIMITS.maxTotalBytes) {
    throw new Error(`Skill 包总大小超出上限（${totalBytes} >= ${GEMINI_SKILL_LIMITS.maxTotalBytes}）`);
  }

  const zipBuffer = createZipBuffer(files);

  return {
    files,
    zipBuffer,
    singleSkillMd,
    skillHash,
    stats: {
      fileCount: files.length,
      totalBytes,
      skillMdChars,
      singleSkillMdChars: singleSkillMd.length,
      warnings,
    },
  };
}
