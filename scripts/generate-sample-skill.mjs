import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSkillPackage } from '../src/skills/skill-packager.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const OUT_ROOT = path.join(PROJECT_ROOT, 'generated-skills');
const SAMPLE_DIR = path.join(OUT_ROOT, 'tavern-rp-writer');
const SINGLE_DIR = path.join(OUT_ROOT, 'tavern-rp-writer-single');

async function writeUnpackedDir(targetDir, files) {
  // Always wipe stale files/nested subdirectories (e.g. old references/presets/)
  await fs.rm(targetDir, { recursive: true, force: true });
  await fs.mkdir(targetDir, { recursive: true });
  for (const file of files) {
    const dest = path.join(targetDir, ...file.path.split('/'));
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, file.content, { encoding: 'utf8' });
  }
}

async function main() {
  await fs.mkdir(OUT_ROOT, { recursive: true });

  // 1. Default NekoPaper Desktop Skill (flat folder PRIMARY + single-file fallback + backup ZIP)
  // Intentionally clean of any personal character card summary or dynamic tavern preset blocks.
  const modeCPkg = buildSkillPackage({
    skillName: 'tavern-rp-writer',
    selectedPresetIds: ['story-writer-enhanced', 'output-contract'],
    includeFolderProtocol: true,
    includeMvuContract: true,
    staticBlocks: [],
    customNotes: '',
  });

  await writeUnpackedDir(SAMPLE_DIR, modeCPkg.files);

  await fs.rm(SINGLE_DIR, { recursive: true, force: true });
  await fs.mkdir(SINGLE_DIR, { recursive: true });
  const singleMdPath = path.join(SINGLE_DIR, 'SKILL.md');
  await fs.writeFile(singleMdPath, modeCPkg.singleSkillMd, { encoding: 'utf8' });

  const modeCZipPath = path.join(OUT_ROOT, 'tavern-rp-writer.zip');
  await fs.writeFile(modeCZipPath, modeCPkg.zipBuffer);

  // 2. Desktop-optional variant (backup ZIP with Task -> Connected folders protocol)
  const desktopPkg = buildSkillPackage({
    skillName: 'tavern-rp-writer-desktop',
    skillDescription:
      '用于沉浸式中文互动小说与角色扮演的酒馆写作预设技能包，并附带仅限 Gemini Desktop App 桌面端 Task 和 Connected folders 可选使用的单向文件读写协议。纯聊天模式下零挂载运行。',
    includeFolderProtocol: true,
    includeMvuContract: true,
    customNotes: '桌面端开启 Connected folders 时按 to_gemini/turn_<turn_nonce>_part01..N.md -> from_gemini/out_<nonce>.md（带 parts_read 核验）协作；Web 版请直接使用聊天输出。',
  });

  const desktopZipPath = path.join(OUT_ROOT, 'tavern-rp-writer-desktop-folder.zip');
  await fs.writeFile(desktopZipPath, desktopPkg.zipBuffer);

  console.log('Generated sample Gemini Skills successfully:\n');
  console.log(`1) Flat Folder (PRIMARY - Drag into Gemini Desktop):`);
  console.log(`   ${SAMPLE_DIR}`);
  console.log(`   Files: ${modeCPkg.files.map((f) => f.path).join(', ')}`);
  console.log(`   Hash : ${modeCPkg.skillHash}`);
  console.log(`   Stats: files=${modeCPkg.stats.fileCount}, totalBytes=${modeCPkg.stats.totalBytes}, skillMdChars=${modeCPkg.stats.skillMdChars}, warnings=${modeCPkg.stats.warnings.length}`);
  console.log('');
  console.log(`2) Single-File Fallback (1-File Guaranteed Upload):`);
  console.log(`   ${singleMdPath}`);
  console.log(`   Chars: ${modeCPkg.stats.singleSkillMdChars}`);
  console.log('');
  console.log(`3) Backup ZIP (Mode C): ${modeCZipPath} (${modeCPkg.zipBuffer.length} bytes)`);
  console.log(`4) Backup ZIP (Desktop Folder Opt-in): ${desktopZipPath} (${desktopPkg.zipBuffer.length} bytes, hash=${desktopPkg.skillHash})`);

  if (modeCPkg.stats.warnings.length || desktopPkg.stats.warnings.length) {
    console.log('\nWarnings:', [...modeCPkg.stats.warnings, ...desktopPkg.stats.warnings]);
  }
}

main().catch((err) => {
  console.error('Failed to generate sample skills:', err);
  process.exitCode = 1;
});
