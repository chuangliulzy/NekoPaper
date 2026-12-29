import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILTIN_WRITING_PRESETS,
  GEMINI_SKILL_LIMITS,
  buildSingleSkillMd,
  buildSkillPackage,
  computeSkillHash,
} from '../src/skills/skill-packager.mjs';
import {
  createZipBuffer,
  listZipEntries,
  readZipEntry,
} from '../src/skills/zip-writer.mjs';

/**
 * Strict YAML frontmatter parser for Gemini SKILL.md validation.
 * Verifies LF-only, no BOM, plain clean single-line scalars, zero `<`/`>` in description.
 * @param {string} markdown
 */
function parseFrontmatter(markdown) {
  assert.equal(markdown.startsWith('\uFEFF'), false, 'SKILL.md must not include UTF-8 BOM');
  assert.equal(markdown.includes('\r'), false, 'SKILL.md must use LF line endings only');

  const match = markdown.match(/^---\n([\s\S]*?)\n---\n/);
  assert.ok(match, 'SKILL.md must begin with YAML frontmatter fenced by ---');
  const raw = match[1];
  const data = {};
  for (const line of raw.split('\n')) {
    const sep = line.indexOf(':');
    assert.ok(sep > 0, `Invalid frontmatter line: ${line}`);
    const key = line.slice(0, sep).trim();
    const value = line.slice(sep + 1).trim();
    data[key] = value;
  }
  return data;
}

test('BUILTIN_WRITING_PRESETS includes all expected SillyTavern creative presets with flat 1-level filenames', () => {
  assert.ok(Array.isArray(BUILTIN_WRITING_PRESETS));
  const expectedIds = [
    'narrative-craft',
    'character-agency',
    'dialogue-subtext',
    'scene-pacing',
    'pov-literary',
    'light-novel',
    'output-contract',
    'folder-protocol-desktop',
  ];
  const actualIds = BUILTIN_WRITING_PRESETS.map((p) => p.id);
  for (const id of expectedIds) {
    assert.ok(actualIds.includes(id), `Missing preset: ${id}`);
  }
  for (const p of BUILTIN_WRITING_PRESETS) {
    assert.ok(p.title && typeof p.title === 'string');
    assert.ok(p.category && typeof p.category === 'string');
    assert.ok(p.description && typeof p.description === 'string');
    assert.equal(typeof p.defaultEnabled, 'boolean');
    assert.match(p.filename, /^references\/[a-z0-9-]+\.md$/, `Preset ${p.id} must use flat 1-level references/*.md`);
    assert.ok(p.coreSummary.length > 40, `Preset ${p.id} coreSummary should be substantive`);
    assert.ok(p.content.length > 200, `Preset ${p.id} content should be rich and practical`);
  }
  const folderPreset = BUILTIN_WRITING_PRESETS.find((p) => p.id === 'folder-protocol-desktop');
  assert.equal(folderPreset.defaultEnabled, false, 'Desktop folder protocol must be opt-in (default OFF)');
});

test('buildSkillPackage default pure Mode C package uses flat references/, clean YAML, LF-only, no HTML comments', () => {
  const pkg = buildSkillPackage({
    skillName: 'tavern-rp-writer',
    skillDescription: '测试描述 <wave_options> "quotes" : 带冒号与尖括号 <!-- comment -->',
    includeFolderProtocol: false,
    includeMvuContract: true,
  });

  const skillMd = pkg.files.find((f) => f.path === 'SKILL.md');
  assert.ok(skillMd, 'SKILL.md must be present at archive root');

  const fm = parseFrontmatter(skillMd.content);
  assert.match(fm.name, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  assert.ok(fm.name.length <= GEMINI_SKILL_LIMITS.maxNameChars);
  assert.ok(fm.description.length > 10 && fm.description.length <= GEMINI_SKILL_LIMITS.maxDescriptionChars);
  assert.equal(/[<>]/.test(fm.description), false, 'YAML description must contain zero raw < or >');
  assert.equal(/["'`]/.test(fm.description), false, 'YAML description must contain zero tricky quotes');
  assert.equal(fm.description.includes('<!--'), false);

  // Zero HTML comments in SKILL.md
  assert.equal(skillMd.content.includes('<!--'), false, 'SKILL.md must contain zero HTML comments');

  assert.ok(pkg.stats.skillMdChars <= GEMINI_SKILL_LIMITS.maxSkillMdChars);
  assert.ok(pkg.stats.fileCount <= GEMINI_SKILL_LIMITS.maxFileCount);
  assert.ok(pkg.stats.totalBytes < GEMINI_SKILL_LIMITS.maxTotalBytes);
  assert.equal(pkg.stats.fileCount, pkg.files.length);

  // Core writing presets MUST appear directly in SKILL.md (not just references/)
  assert.match(skillMd.content, /展示而非告知/);
  assert.match(skillMd.content, /反抢话/);
  assert.match(skillMd.content, /潜台词/);
  assert.match(skillMd.content, /时空|连续性|延续/);
  assert.match(skillMd.content, /<wave_options>/);
  assert.match(skillMd.content, /<memory_summary>/);
  assert.match(skillMd.content, /<update>/);

  // Platform clarity note must explicitly distinguish Desktop App vs Web/pure Mode C
  assert.match(skillMd.content, /Gemini Desktop App/);
  assert.match(skillMd.content, /Connected folders/);
  assert.match(skillMd.content, /Gemini Web/);

  // Pure Mode C default MUST exclude desktop folder protocol reference
  assert.equal(
    pkg.files.some((f) => f.path === 'references/folder-protocol.md'),
    false,
    'Pure Mode C should not include folder-protocol.md',
  );

  // Flat 1-level references/ ONLY, LF-only, no BOM, zero .ts files
  for (const f of pkg.files) {
    assert.equal(/\.ts$/i.test(f.path), false);
    assert.equal(f.content.startsWith('\uFEFF'), false, `BOM found in ${f.path}`);
    assert.equal(f.content.includes('\r'), false, `CRLF found in ${f.path}`);
    assert.ok(f.path.split('/').length <= 2, `Nested path disallowed: ${f.path}`);
    if (f.path !== 'SKILL.md') {
      assert.match(f.path, /^references\/[a-z0-9-]+\.md$/, `Unexpected ref path: ${f.path}`);
    }
    assert.equal(f.path.includes('references/presets/'), false);
  }
});

test('buildSingleSkillMd produces valid self-contained single-file SKILL.md matching buildSkillPackage().singleSkillMd', () => {
  const opts = {
    skillName: 'tavern-rp-writer',
    includeFolderProtocol: false,
    includeMvuContract: true,
    cardSummary: '角色：苏青禾，旧书馆修复师。',
    customNotes: '保持安静舒缓的叙事步调。',
  };

  const single = buildSingleSkillMd(opts);
  const pkg = buildSkillPackage(opts);
  assert.equal(pkg.singleSkillMd, single);

  const fm = parseFrontmatter(single);
  assert.equal(fm.name, 'tavern-rp-writer');
  assert.equal(/[<>]/.test(fm.description), false);
  assert.equal(single.includes('<!--'), false);
  assert.equal(single.includes('\r'), false);
  assert.equal(single.startsWith('\uFEFF'), false);

  // Contains full expanded preset examples, not only concise summaries
  assert.match(single, /参考对照/);
  assert.match(single, /专属语言指纹/);
  assert.match(single, /Action Beats/);
  assert.match(single, /时空与状态连续性锚点/);
  assert.match(single, /<wave_options>/);
  assert.match(single, /<memory_summary>/);
  assert.match(single, /<update>/);
  assert.equal(single.includes('苏青禾'), false, 'single SKILL.md must never include personal card summary');
  assert.equal(single.includes('当前剧目与角色摘要'), false);
  assert.equal(pkg.files.some((f) => f.path === 'references/card-summary.md'), false, 'must never emit references/card-summary.md');
  const rootSkillMd = pkg.files.find((f) => f.path === 'SKILL.md').content;
  assert.equal(rootSkillMd.includes('苏青禾'), false);
  assert.equal(rootSkillMd.includes('card-summary.md'), false);
  assert.equal(rootSkillMd.includes('当前剧目'), false);
  assert.match(single, /保持安静舒缓的叙事步调/);
  assert.ok(single.length <= GEMINI_SKILL_LIMITS.maxSkillMdChars);
});

test('buildSkillPackage desktop-optional variant includes flat folder protocol and respects includeMvuContract=false', () => {
  const pkg = buildSkillPackage({
    skillName: 'My Cool Tavern Skill!!',
    includeFolderProtocol: true,
    includeMvuContract: false,
  });

  const skillMd = pkg.files.find((f) => f.path === 'SKILL.md');
  const fm = parseFrontmatter(skillMd.content);
  assert.equal(fm.name, 'my-cool-tavern-skill');
  assert.ok(pkg.stats.warnings.some((w) => w.includes('kebab-case')));

  const folderRef = pkg.files.find((f) => f.path === 'references/folder-protocol.md');
  assert.ok(folderRef, 'Desktop variant must include references/folder-protocol.md');
  assert.match(folderRef.content, /turn_<turn_nonce>_part01\.md/);
  assert.match(folderRef.content, /from_gemini\/out_<turn_nonce>\.md/);
  assert.match(folderRef.content, /parts_read/);
  assert.match(folderRef.content, /turn_nonce/);
  assert.match(folderRef.content, /仅限 Gemini Desktop App/);
  assert.match(skillMd.content, /to_gemini\/turn_<turn_nonce>_part01\.md/);
  assert.match(skillMd.content, /parts_read/);
  assert.match(skillMd.content, /grep\/findstr/);
  assert.match(folderRef.content, /按顺序逐份完整读取/);
  assert.match(folderRef.content, /严禁跳读/);
  assert.match(pkg.singleSkillMd, /按顺序逐份完整读取/);
  assert.match(pkg.singleSkillMd, /parts_read/);

  const outputRef = pkg.files.find((f) => f.path === 'references/output-contract.md');
  assert.ok(outputRef);
  assert.equal(outputRef.content.includes('MVU 状态变量增量规范'), false);
  assert.equal(outputRef.content.includes('<UpdateVariable>'), false);
});

test('ZIP archive roundtrip preserves UTF-8 filenames/content and sets UTF-8 flag 0x0800', () => {
  const pkg = buildSkillPackage({
    skillName: 'tavern-rp-writer',
    includeFolderProtocol: true,
    cardSummary: '角色：林晚照，旧书店店主，说话轻缓而带留白。',
  });

  const entries = listZipEntries(pkg.zipBuffer);
  assert.equal(entries.length, pkg.files.length);
  assert.deepEqual(
    entries.map((e) => e.path),
    pkg.files.map((f) => f.path),
  );

  assert.equal(entries.some((e) => e.path === 'references/card-summary.md'), false);

  for (const entry of entries) {
    assert.equal(entry.flags & 0x0800, 0x0800, `UTF-8 flag missing for ${entry.path}`);
    const extracted = readZipEntry(pkg.zipBuffer, entry.path).toString('utf8');
    const original = pkg.files.find((f) => f.path === entry.path).content;
    assert.equal(extracted, original, `Roundtrip content mismatch for ${entry.path}`);
    assert.equal(extracted.includes('林晚照'), false, `Personal card summary leaked into ${entry.path}`);
  }
});

test('computeSkillHash is deterministic and changes on any meaningful configuration edit', () => {
  const base = {
    selectedPresetIds: ['narrative-craft', 'character-agency', 'output-contract'],
    staticBlocks: [{ name: '世界观', content: '雾港常年多雨。' }],
    includeFolderProtocol: false,
    includeMvuContract: true,
    customNotes: '保持克制。',
  };

  const h1 = computeSkillHash(base);
  const h2 = computeSkillHash({ ...base });
  assert.equal(h1, h2);
  assert.match(h1, /^[0-9a-f]{64}$/);

  assert.notEqual(h1, computeSkillHash({ ...base, selectedPresetIds: ['narrative-craft', 'output-contract'] }));
  assert.notEqual(h1, computeSkillHash({ ...base, includeFolderProtocol: true }));
  assert.notEqual(h1, computeSkillHash({ ...base, includeMvuContract: false }));
  assert.notEqual(h1, computeSkillHash({ ...base, customNotes: '节奏再轻快一点。' }));
  assert.notEqual(h1, computeSkillHash({ ...base, staticBlocks: [{ name: '世界观', content: '雾港终年晴朗。' }] }));
});

test('buildSkillPackage filters .ts/network scripts and emits dynamic EJS/@D0/macro warnings', () => {
  const pkg = buildSkillPackage({
    skillName: 'tavern-rp-writer',
    staticBlocks: [
      { name: 'helper.ts', content: 'export const x = 1;' },
      {
        name: '网络脚本块',
        content: '说明：\n```js\nawait fetch("https://example.com/api");\n```',
      },
      {
        name: '动态世界书规则',
        content: '当前心情：{{getvar::mood}}\n<% if (isNight) { %>夜晚触发<% } %>\n@D0 强调保持低语。',
      },
    ],
  });

  // Zero .ts files packaged
  assert.equal(pkg.files.some((f) => /\.ts$/i.test(f.path)), false);

  const staticRef = pkg.files.find((f) => f.path === 'references/static-blocks.md');
  assert.ok(staticRef);
  assert.equal(staticRef.content.includes('export const x = 1'), false);
  assert.equal(staticRef.content.includes('fetch("https://example.com/api")'), false);
  assert.match(staticRef.content, /动态世界书规则/);

  const joinedWarnings = pkg.stats.warnings.join('\n');
  assert.match(joinedWarnings, /helper\.ts/);
  assert.match(joinedWarnings, /联网脚本/);
  assert.match(joinedWarnings, /getvar|动态变量/);
  assert.match(joinedWarnings, /EJS/);
  assert.match(joinedWarnings, /@D0/);
});

test('zip-writer rejects path traversal and absolute paths', () => {
  assert.throws(() => createZipBuffer([{ path: '../evil.md', content: 'nope' }]), /traversal/i);
  assert.throws(() => createZipBuffer([{ path: '/etc/passwd', content: 'nope' }]), /relative/i);
  assert.throws(() => createZipBuffer([{ path: 'C:\\temp\\a.md', content: 'nope' }]), /relative/i);
  assert.throws(
    () => createZipBuffer([
      { path: 'SKILL.md', content: 'a' },
      { path: 'SKILL.md', content: 'b' },
    ]),
    /Duplicate/i,
  );
});
