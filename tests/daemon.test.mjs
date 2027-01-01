import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { detectCloudSyncPath, resolveIsolatedDataDir, TAVERN_IN_AGY_ROOT } from '../src/daemon/config.mjs';
import { ModeCStateMachine } from '../src/daemon/state-machine.mjs';
import { FolderChannel, parseReplyEnvelope, splitContentIntoParts } from '../src/daemon/folder-channel.mjs';
import { createModeCDaemon, injectModeCIntoHtml } from '../src/daemon/server.mjs';
import { TavernAdapter } from '../src/daemon/tavern-adapter.mjs';
import { MobileNotifier, normalizeBarkEndpointUrl, encodeRfc2047Header, resolveSafeReturnUrl } from '../src/daemon/notifier.mjs';
import { BLOCKED_COMPANION_ACTIONS } from '../vendor/tavern-dist/agy/companion-web.js';
import {
  BridgeClient,
  isRegularBrowserWindowTitle,
  isStandaloneCompanionWindow,
  resolveCompanionWindow,
  resolveGeminiTargetWindow,
} from '../src/daemon/bridge-client.mjs';

function makeTempDir(prefix = 'tavern-mode-c-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function cleanup(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore cleanup error on Windows
  }
}

test('turn_nonce idempotency and double-commit prevention', () => {
  const dir = makeTempDir();
  try {
    const sm = new ModeCStateMachine({ dataDir: dir });
    const turn = sm.startTurn({ userInput: '推开酒馆木门', mode: 'rp', trigger: 'send' });
    assert.ok(turn.turnNonce.startsWith('tn_'));
    assert.equal(sm.isBusy(), true);

    const check1 = sm.validateCommitNonce(turn.turnNonce);
    assert.equal(check1.allowed, true);
    sm.markCommitted(turn.turnNonce, { mode: 'rp', receipt: 'floor #1', addedTokens: 120 });
    assert.equal(sm.isBusy(), false);
    assert.equal(sm.hasCommittedNonce(turn.turnNonce), true);

    // Second commit with same nonce MUST be blocked
    const check2 = sm.validateCommitNonce(turn.turnNonce);
    assert.equal(check2.allowed, false);
    assert.equal(check2.code, 'duplicate_nonce');

    // Restarting turn with already committed nonce MUST throw
    assert.throws(() => sm.startTurn({ userInput: 'retry', turnNonce: turn.turnNonce }));
  } finally {
    cleanup(dir);
  }
});

test('canceled-turn quarantine blocks delayed replies', () => {
  const dir = makeTempDir();
  try {
    const sm = new ModeCStateMachine({ dataDir: dir });
    const turn = sm.startTurn({ userInput: '拔出长剑', mode: 'rp' });
    const { canceledNonce } = sm.cancelActiveTurn('用户点击取消');
    assert.equal(canceledNonce, turn.turnNonce);
    assert.equal(sm.state.pipeline.stage, 'canceled');
    assert.equal(sm.isTurnCanceled(turn.turnNonce), true);

    const late = sm.validateCommitNonce(turn.turnNonce);
    assert.equal(late.allowed, false);
    assert.equal(late.code, 'canceled_nonce');
  } finally {
    cleanup(dir);
  }
});

test('WAL crash recovery surfaces stale in-flight turn without silent auto-resend', () => {
  const dir = makeTempDir();
  try {
    const sm1 = new ModeCStateMachine({ dataDir: dir });
    const turn = sm1.startTurn({ userInput: '未完成的消息', mode: 'rp' });
    sm1.advanceStage('waiting_reply', '等待回复');

    // Simulate process restart reading persisted WAL
    const sm2 = new ModeCStateMachine({ dataDir: dir });
    assert.ok(sm2.recoveredStaleTurn);
    assert.equal(sm2.recoveredStaleTurn.turnNonce, turn.turnNonce);
    assert.equal(sm2.state.inFlightTurn.staleRecovered, true);
    assert.equal(sm2.state.pipeline.stage, 'error');
    // Must not stay permanently stuck as busy
    assert.equal(sm2.isBusy(), false);
  } finally {
    cleanup(dir);
  }
});

test('rolling .backups/ keeps at most 10 snapshots', () => {
  const dir = makeTempDir();
  try {
    const sm = new ModeCStateMachine({ dataDir: dir });
    for (let i = 0; i < 14; i++) {
      sm.createBackup(`snap-${i}`);
    }
    const backups = sm.listBackups();
    assert.equal(backups.length, 10);
    assert.equal(sm.state.backupCount, 10);
  } finally {
    cleanup(dir);
  }
});

test('cloud-sync path detector and isolation guard', () => {
  assert.equal(detectCloudSyncPath('C:\\Users\\Alice\\OneDrive\\Tavern').isCloudSynced, true);
  assert.equal(detectCloudSyncPath('C:\\Users\\Alice\\Google Drive\\RP').isCloudSynced, true);
  assert.equal(detectCloudSyncPath('/Users/alice/Dropbox/share').isCloudSynced, true);
  assert.equal(detectCloudSyncPath('C:\\Users\\alice\\iCloud Drive\\notes').isCloudSynced, true);
  assert.equal(detectCloudSyncPath('D:\\LocalData\\TavernShare').isCloudSynced, false);

  assert.throws(() => resolveIsolatedDataDir(path.join(TAVERN_IN_AGY_ROOT, 'forbidden-data')));
});

test('folder-channel to_gemini/from_gemini atomic roundtrip and cloud rejection', async () => {
  const root = makeTempDir('tavern-folder-test-');
  const dataDir = path.join(root, 'canonical-data');
  const mountDir = path.join(root, 'mounted-share');
  fs.mkdirSync(dataDir, { recursive: true });
  try {
    const fc = new FolderChannel({ canonicalDataDir: dataDir, pollIntervalMs: 60_000, settleMs: 180 });

    // Reject cloud sync paths
    const badCloud = fc.configure({ enabled: true, path: 'C:\\Users\\Test\\OneDrive\\TavernShare' });
    assert.equal(badCloud.ok, false);
    assert.ok(badCloud.cloudWarning);

    // Reject canonical data dir overlap
    const badOverlap = fc.configure({ enabled: true, path: dataDir });
    assert.equal(badOverlap.ok, false);

    // Valid isolated folder
    const okCfg = fc.configure({ enabled: true, path: mountDir });
    assert.equal(okCfg.ok, true);
    assert.equal(okCfg.dirs.archive, path.join(dataDir, 'relay-archive'));
    assert.equal(fs.existsSync(path.join(mountDir, 'archive')), false);

    const written = fc.writeTurnBundle({
      turnNonce: 'tn_roundtrip_01',
      mode: 'rp',
      promptText: '你走进了雨夜中的旧书店。',
      meta: { cardName: '林晚', floorIndex: 0 },
    });
    assert.equal(written.bundleRelPath, 'to_gemini/turn_tn_roundtrip_01_part01.md');
    assert.equal(written.partCount, 1);
    assert.equal(written.requireReadProof, false);
    assert.deepEqual(written.readProofTokens, []);
    assert.ok(written.instruction.includes('to_gemini/turn_tn_roundtrip_01_part01.md'));
    assert.equal(written.instruction.includes('parts_read'), false);
    assert.equal(fs.existsSync(written.bundlePath), true);
    const bundleContent = fs.readFileSync(written.bundlePath, 'utf8');
    assert.ok(bundleContent.includes('turn_nonce: "tn_roundtrip_01"'));
    assert.equal(bundleContent.includes('核验码：'), false);

    // Writing a second turn creates distinct immutable part files and rotates the first out of to_gemini/
    const written2 = fc.writeTurnBundle({
      turnNonce: 'tn_roundtrip_02',
      mode: 'rp',
      promptText: '书店灯光微暗。',
      meta: { cardName: '林晚', floorIndex: 1 },
    });
    assert.equal(written2.bundleRelPath, 'to_gemini/turn_tn_roundtrip_02_part01.md');
    assert.equal(fs.existsSync(written2.bundlePath), true);
    assert.equal(fs.existsSync(written.bundlePath), false);
    assert.equal(fs.existsSync(path.join(dataDir, 'relay-archive', 'turn_tn_roundtrip_01_part01.md')), true);
    assert.equal(fs.existsSync(path.join(mountDir, 'archive')), false);

    // Multi-part sharding test with small byte/line caps + opt-in 2-char proof tokens + sequential-only wording
    const fcSharded = new FolderChannel({
      canonicalDataDir: dataDir,
      pollIntervalMs: 60_000,
      settleMs: 10,
      maxPartBytes: 1200,
      maxPartLines: 25,
      requireReadProof: true,
    });
    fcSharded.configure({ enabled: true, path: mountDir });
    const longPrompt = Array.from({ length: 12 }, (_, i) => `## 段落 ${i + 1}\n` + '这是一段用来触发自动无截断分片的中文正文内容。\n'.repeat(4)).join('\n');
    const sharded = fcSharded.writeTurnBundle({
      turnNonce: 'tn_shard_01',
      mode: 'rp',
      promptText: longPrompt,
      meta: { cardName: '林晚', floorIndex: 2 },
    });
    assert.ok(sharded.partCount >= 3, `Expected >= 3 shards, got ${sharded.partCount}`);
    assert.equal(sharded.requireReadProof, true);
    assert.equal(sharded.readProofTokens.length, sharded.partCount);
    assert.ok(sharded.instruction.includes('按顺序逐份'));
    assert.ok(sharded.instruction.includes('不要并行'));
    assert.ok(sharded.instruction.includes('parts_read'));
    assert.equal(fs.existsSync(written2.bundlePath), false);
    for (let i = 0; i < sharded.partCount; i++) {
      assert.match(sharded.readProofTokens[i], /^[A-HJ-NP-Z2-9]{2}$/);
      const partText = fs.readFileSync(sharded.partPaths[i], 'utf8');
      assert.ok(partText.includes(`核验码：${sharded.readProofTokens[i]}`));
      assert.ok(partText.includes(`part: "${i + 1}/${sharded.partCount}"`));
    }
    const splitTest = splitContentIntoParts('line\n'.repeat(10), { maxBytes: 1024, maxLines: 100 });
    assert.equal(splitTest.length, 1);

    // Default safe ceiling test: <= 44 KB & <= 780 lines (strictly below 46 KB / 800 lines)
    const bigLine = 'a'.repeat(400);
    const bigText = Array.from({ length: 160 }, () => bigLine).join('\n');
    const bigParts = splitContentIntoParts(bigText);
    assert.ok(bigParts.length >= 2);
    for (const part of bigParts) {
      assert.ok(Buffer.byteLength(part, 'utf8') <= 44 * 1024);
      assert.ok(part.split('\n').length <= 780);
    }
    const tinyTail = splitContentIntoParts(`${'x'.repeat(39 * 1024)}\n\n## 尾\n短短一行`);
    assert.equal(tinyTail.length, 1, 'Small tail shard should coalesce into previous chunk when within hard limit');

    // Adjacent coalescing beyond legacy 4 KB cap: 30 KB + 9 KB stays in 1 part
    const coalesce30Plus9 = splitContentIntoParts(`${'中'.repeat(10 * 1024)}\n\n## 第二段\n${'文'.repeat(3 * 1024)}`);
    assert.equal(coalesce30Plus9.length, 1, '30 KB + 9 KB heading-separated input should coalesce into 1 part');

    // Fenced code block protection: whitespace preserved verbatim inside fences, collapsed outside fences
    const fencedInput = [
      '段落一   ',
      '',
      '',
      '',
      '```json',
      '{  ',
      '',
      '',
      '  "a": 1   ',
      '}',
      '```',
      '',
      '',
      '',
      '段落二   ',
    ].join('\n');
    const fencedParts = splitContentIntoParts(fencedInput);
    assert.equal(fencedParts.length, 1);
    assert.ok(fencedParts[0].includes('段落一\n\n```json'), 'Triple blanks & trailing spaces outside fence should normalize');
    assert.ok(fencedParts[0].includes('{  \n\n\n  "a": 1   \n}'), 'Whitespace inside fenced code block must stay verbatim');
    assert.ok(fencedParts[0].endsWith('\n\n段落二'), 'Trailing whitespace outside fence should be stripped');

    // Real-world ~158 KB heading-heavy Markdown corpus packs into 4 parts (not 7) with strict on-disk envelope invariant
    const fcDefault = new FolderChannel({
      canonicalDataDir: dataDir,
      pollIntervalMs: 60_000,
      settleMs: 10,
      requireReadProof: true,
    });
    fcDefault.configure({ enabled: true, path: mountDir });
    const paraA = '馆长林砚把黄铜台灯往桌角挪了半寸，让暖黄的光圈恰好覆住摊开的航海日志。纸页边缘因年代久远微微卷起，淡淡的松烟墨味与海风带来的咸湿气息交织在安静的阅览室里。他抬起左手轻轻按住翻动的书角，用指腹逐行核对铅笔写下的页边批注，确保每一处潮汐修正值都与当年观测站的原始电报抄件一一对应。';
    const paraB = '窗外的木质百叶被晚风吹得轻响，远处码头的汽笛声低沉地滚过水面。负责整理气象年鉴的年轻学徒周明抱着一摞用麻绳捆扎的旧册子走上楼梯，鞋底在木阶上发出规律的轻响。他把册子稳稳放在长桌右侧的毡垫上，又小心翼翼地解开绳结，生怕脆化的纸背在用力拉扯时裂开新的折痕。';
    const heavySections = [];
    for (let i = 1; i <= 80; i++) {
      heavySections.push([
        `${i % 5 === 0 ? '##' : '###'} 条目 ${String(i).padStart(2, '0')}：档案编目摘录`,
        '',
        paraA,
        '',
        paraB,
        '',
        paraA,
        '',
        paraB,
        '',
        '',
        '',
        ...(i % 2 === 0 ? [paraB] : []),
      ].join('\n'));
    }
    const heavyCorpus = heavySections.join('\n\n');
    const heavyRes = fcDefault.writeTurnBundle({
      turnNonce: 'tn_heavy_pack_01',
      mode: 'rp',
      promptText: heavyCorpus,
      meta: { cardName: '北岚港', floorIndex: 12 },
      requireReadProof: true,
    });
    assert.equal(heavyRes.partCount, 4, `Expected ~158 KB heading-heavy bundle to pack into 4 parts, got ${heavyRes.partCount}`);
    const seenHeadings = [];
    for (let i = 0; i < heavyRes.partCount; i++) {
      const diskText = fs.readFileSync(heavyRes.partPaths[i], 'utf8');
      const diskBytes = Buffer.byteLength(diskText, 'utf8');
      const diskLines = diskText.split('\n').length;
      assert.ok(diskBytes <= 44 * 1024, `part${i + 1} exceeded 44 KiB on disk: ${diskBytes} B`);
      assert.ok(diskLines <= 780, `part${i + 1} exceeded 780 lines on disk: ${diskLines} lines`);
      for (const line of diskText.split('\n')) {
        if (/^#{2,3}\s+条目\s+\d+/.test(line)) seenHeadings.push(line);
      }
    }
    assert.equal(seenHeadings.length, 80, 'All 80 section headings must be preserved losslessly across shards');

    const received = [];
    fc.on('reply', (payload) => received.push(payload));

    // Write-stability check: file appended during settle window must NOT be archived early (no parts_read needed when OFF)
    const outFile = path.join(mountDir, 'from_gemini', 'out_tn_roundtrip_01.md');
    fs.writeFileSync(
      outFile,
      '---\nturn_nonce: "tn_roundtrip_01"\n---\n门上的',
      'utf8',
    );
    const scanPromise = fc.scanNow();
    await new Promise((r) => setTimeout(r, 60));
    fs.appendFileSync(outFile, '铜铃轻轻晃动了一声。\n', 'utf8');
    const earlyFound = await scanPromise;
    assert.equal(earlyFound.length, 0);
    assert.equal(fs.existsSync(outFile), true);

    // Wait past settle window; subsequent scan reads the full content and archives outside mountDir
    await new Promise((r) => setTimeout(r, 240));
    const found = await fc.scanNow();
    assert.equal(found.length, 1);
    assert.equal(received.length, 1);
    assert.equal(received[0].turnNonce, 'tn_roundtrip_01');
    assert.equal(received[0].verification.required, false);
    assert.equal(received[0].verification.verified, true);
    assert.ok(received[0].replyText.includes('门上的铜铃轻轻晃动了一声'));

    // Zero deletes: original moved into private canonicalDataDir/relay-archive/
    assert.equal(fs.existsSync(outFile), false);
    assert.equal(fs.existsSync(received[0].archivedPath), true);
    assert.equal(path.dirname(received[0].archivedPath), path.join(dataDir, 'relay-archive'));

    // Envelope parsing check: JSON, retry suffix _r1, and YAML list parts_read
    const env = parseReplyEnvelope(
      'out_tn_json_2.json',
      JSON.stringify({ turn_nonce: 'tn_json_2', parts_read: ['AB12', 'CD34'], reply: '你好' }),
    );
    assert.equal(env.turnNonce, 'tn_json_2');
    assert.deepEqual(env.partsRead, ['AB12', 'CD34']);
    assert.equal(env.replyText, '你好');

    const retryEnv = parseReplyEnvelope(
      'out_tn_retry_99_r1.md',
      '---\nturn_nonce: "tn_retry_99_r1"\nparts_read:\n  - K7M2\n  - P9Q4\n---\n重试回复',
    );
    assert.equal(retryEnv.turnNonce, 'tn_retry_99');
    assert.equal(retryEnv.retryAttempt, 1);
    assert.deepEqual(retryEnv.partsRead, ['K7M2', 'P9Q4']);
    assert.equal(retryEnv.replyText, '重试回复');
    fcSharded.stop();
  } finally {
    cleanup(root);
  }
});

test('injectModeCIntoHtml inserts before first script in head even when bundle contains "</head>" literal', () => {
  const sampleHtml = '<!doctype html><html><head><title>App</title><script type="module">const x="</head>";</script></head><body></body></html>';
  const out = injectModeCIntoHtml(sampleHtml, { token: 'abc', port: 18765, version: '0.1.0' });
  const shimPos = out.indexOf('mode-c-shim.js');
  const modulePos = out.indexOf('<script type="module">');
  assert.ok(shimPos > 0 && shimPos < modulePos);
  assert.ok(out.includes('const x="</head>"'));
});

test('HTTP server enforces Bearer 401, Origin 403, RP/OOC gate, chatDirty on rollback, and Skill export', async () => {
  const dir = makeTempDir('tavern-server-test-');
  const daemon = await createModeCDaemon({ dataDir: dir, port: 0, token: 'secret-test-token-123' });
  const info = await daemon.start();
  const base = info.url;
  const authHeaders = {
    Authorization: `Bearer ${info.token}`,
    'Content-Type': 'application/json',
  };

  try {
    // Unauthenticated API call -> 401
    const unauth = await fetch(`${base}/api/mode-c/state`);
    assert.equal(unauth.status, 401);

    // Wrong token -> 401
    const badTok = await fetch(`${base}/api/mode-c/state`, {
      headers: { Authorization: 'Bearer wrong' },
    });
    assert.equal(badTok.status, 401);

    // Disallowed Origin -> 403
    const badOrigin = await fetch(`${base}/api/mode-c/state`, {
      headers: { Authorization: `Bearer ${info.token}`, Origin: 'https://evil.example' },
    });
    assert.equal(badOrigin.status, 403);

    // Valid auth -> 200
    const stateRes = await fetch(`${base}/api/mode-c/state`, { headers: authHeaders });
    assert.equal(stateRes.status, 200);
    const stateJson = await stateRes.json();
    assert.equal(stateJson.mode, 'rp');
    assert.equal(stateJson.transport, 'manual');

    // Explicit OOC mode gate: reply does NOT pollute RP story log
    const oocSend = await fetch(`${base}/api/mode-c/send`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ text: '帮我总结一下当前设定', mode: 'ooc' }),
    });
    assert.equal(oocSend.status, 200);
    const oocSendJson = await oocSend.json();
    assert.ok(oocSendJson.compiledPrompt.includes('OOC'));

    const oocCommit = await fetch(`${base}/api/mode-c/commit-manual`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ replyText: '好的，这是场外解释。', turnNonce: oocSendJson.turnNonce, mode: 'ooc' }),
    });
    assert.equal(oocCommit.status, 200);
    const oocCommitJson = await oocCommit.json();
    assert.equal(oocCommitJson.result.skippedStoryLog, true);
    assert.equal(oocCommitJson.state.floorCount, 0);

    // RP turn commit + duplicate nonce rejection
    const rpSend = await fetch(`${base}/api/mode-c/send`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ text: '推开门走进酒馆', mode: 'rp' }),
    });
    const rpSendJson = await rpSend.json();
    assert.equal(rpSend.status, 200);

    const rpCommit = await fetch(`${base}/api/mode-c/commit-manual`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        replyText: '柜台后的少女抬起头。\n<memory_summary>玩家推门进入酒馆。</memory_summary>\n<wave_options>\n- 问候：上前打招呼\n</wave_options>',
        turnNonce: rpSendJson.turnNonce,
        mode: 'rp',
      }),
    });
    assert.equal(rpCommit.status, 200);
    const rpCommitJson = await rpCommit.json();
    assert.equal(rpCommitJson.result.skippedStoryLog, false);
    assert.equal(rpCommitJson.state.floorCount, 1);

    // Double commit same nonce -> 409
    const dupCommit = await fetch(`${base}/api/mode-c/commit-manual`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ replyText: '重复提交', turnNonce: rpSendJson.turnNonce, mode: 'rp' }),
    });
    assert.equal(dupCommit.status, 409);

    // Rollback via /api/rpc marks chatDirty = true
    const rbRes = await fetch(`${base}/api/rpc`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'story_app_rollback_turn', params: { keepCount: 0 } }),
    });
    assert.equal(rbRes.status, 200);
    const afterRb = await (await fetch(`${base}/api/mode-c/state`, { headers: authHeaders })).json();
    assert.equal(afterRb.chatDirty, true);

    // Rotate clears chatDirty and returns resume prompt
    const rotRes = await fetch(`${base}/api/mode-c/rotate`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ reason: 'test_rotate' }),
    });
    assert.equal(rotRes.status, 200);
    const rotJson = await rotRes.json();
    assert.equal(rotJson.state.chatDirty, false);
    assert.ok(rotJson.promptText.includes('续写引导'));

    // Skill presets & ZIP export
    const presetsRes = await fetch(`${base}/api/skill/presets`, { headers: authHeaders });
    assert.equal(presetsRes.status, 200);
    const presetsJson = await presetsRes.json();
    assert.ok(presetsJson.builtinPresets.length >= 6);

    const exportRes = await fetch(`${base}/api/skill/export`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ skillName: 'tavern-rp-writer' }),
    });
    assert.equal(exportRes.status, 200);
    assert.equal(exportRes.headers.get('content-type'), 'application/zip');
    assert.ok((exportRes.headers.get('x-skill-hash') || '').length >= 16);
    const zipBuf = Buffer.from(await exportRes.arrayBuffer());
    assert.ok(zipBuf.length > 500);
    // ZIP magic bytes PK\x03\x04
    assert.equal(zipBuf[0], 0x50);
    assert.equal(zipBuf[1], 0x4b);

    // MV3 extension poll & desync event
    const extEvt = await fetch(`${base}/api/ext/event`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ event: 'desync', message: '用户在网页直接输入' }),
    });
    assert.equal(extEvt.status, 200);
    const afterDesync = await (await fetch(`${base}/api/mode-c/state`, { headers: authHeaders })).json();
    assert.ok(afterDesync.desync);
    assert.equal(afterDesync.bridge.webExtension.connected, true);

    await fetch(`${base}/api/mode-c/desync/dismiss`, { method: 'POST', headers: authHeaders, body: '{}' });
    const afterDismiss = await (await fetch(`${base}/api/mode-c/state`, { headers: authHeaders })).json();
    assert.equal(afterDismiss.desync, null);
  } finally {
    await daemon.stop();
    cleanup(dir);
  }
});

test('regression (#1, #2, #9): stage/cancel director input, rollbackToTurn by turnId+inclusive, and ext error/cancel/test_check events', async () => {
  const dir = makeTempDir('tavern-reg-test-');
  const daemon = await createModeCDaemon({ dataDir: dir, port: 0, token: 'reg-token-456' });
  const info = await daemon.start();
  const base = info.url;
  const authHeaders = {
    Authorization: `Bearer ${info.token}`,
    'Content-Type': 'application/json',
  };

  try {
    // Commit 3 RP floors
    const turnIds = [];
    for (let i = 1; i <= 3; i++) {
      const s = await (await fetch(`${base}/api/mode-c/send`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ text: `行动 ${i}`, mode: 'rp' }),
      })).json();
      const c = await (await fetch(`${base}/api/mode-c/commit-manual`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ replyText: `回复 ${i}`, turnNonce: s.turnNonce, mode: 'rp' }),
      })).json();
      assert.equal(c.ok, true);
      turnIds.push(c.result.turn.turnId);
    }

    // #1: story_app_stage_director_input & story_app_cancel_submission
    const stageRes = await (await fetch(`${base}/api/rpc`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        action: 'story_app_stage_director_input',
        params: { text: '测试输入', submissionId: 'sub_001', source: 'ui' },
      }),
    })).json();
    assert.ok(!stageRes.isError);
    assert.equal(stageRes.structuredContent.ok, true);
    assert.equal(stageRes.structuredContent.nextTurnIndex, 4);
    assert.equal(stageRes.structuredContent.submissionId, 'sub_001');

    const cancelRes = await (await fetch(`${base}/api/rpc`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        action: 'story_app_cancel_submission',
        params: { submissionId: 'sub_001' },
      }),
    })).json();
    assert.ok(!cancelRes.isError);
    assert.equal(cancelRes.structuredContent.canceled, true);

    // Re-staging canceled submissionId must be rejected
    const restageRes = await (await fetch(`${base}/api/rpc`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        action: 'story_app_stage_director_input',
        params: { text: '迟到提交', submissionId: 'sub_001', source: 'ui' },
      }),
    })).json();
    assert.equal(restageRes.isError, true);

    // #2: story_app_rollback_turn with { turnId, inclusive: false } deletes turnId and everything after
    const rbRes = await (await fetch(`${base}/api/rpc`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        action: 'story_app_rollback_turn',
        params: { turnId: turnIds[1], inclusive: false },
      }),
    })).json();
    assert.ok(!rbRes.isError);
    assert.equal(rbRes.structuredContent.storyTurns.length, 1);
    assert.equal(rbRes.structuredContent.storyTurns[0].turnId, turnIds[0]);

    const afterRbState = await (await fetch(`${base}/api/mode-c/state`, { headers: authHeaders })).json();
    assert.equal(afterRbState.chatDirty, true);

    // #9: /api/ext/event handles reply_error, command_error, reply_canceled, and test_check
    const tcRes = await fetch(`${base}/api/ext/event`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ event: 'test_check', ok: true, url: 'https://gemini.google.com/app' }),
    });
    assert.equal(tcRes.status, 200);
    const sAfterTc = await (await fetch(`${base}/api/mode-c/state`, { headers: authHeaders })).json();
    assert.equal(sAfterTc.lastExtProbe?.event, 'test_check');
    assert.equal(sAfterTc.lastExtProbe?.ok, true);

    // Start web_ext turn then cancel via reply_canceled
    const wSend1 = await (await fetch(`${base}/api/mode-c/send`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ text: '网页测试1', mode: 'rp', transport: 'web_ext' }),
    })).json();
    assert.equal(wSend1.ok, true);
    await fetch(`${base}/api/ext/event`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ event: 'reply_canceled', reason: '用户中断生成' }),
    });
    const sAfterCancel = await (await fetch(`${base}/api/mode-c/state`, { headers: authHeaders })).json();
    assert.equal(sAfterCancel.pipeline.stage, 'canceled');

    // Start web_ext turn then fail via reply_error
    await fetch(`${base}/api/mode-c/send`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ text: '网页测试2', mode: 'rp', transport: 'web_ext' }),
    });
    await fetch(`${base}/api/ext/event`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ event: 'reply_error', error: 'DOM 节点超时' }),
    });
    const sAfterErr = await (await fetch(`${base}/api/mode-c/state`, { headers: authHeaders })).json();
    assert.equal(sAfterErr.pipeline.stage, 'error');
    assert.equal(sAfterErr.pipeline.error, 'DOM 节点超时');

    // command_error also moves pipeline to error
    await fetch(`${base}/api/ext/event`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ event: 'command_error', message: '未找到输入框' }),
    });
    const sAfterCmdErr = await (await fetch(`${base}/api/mode-c/state`, { headers: authHeaders })).json();
    assert.equal(sAfterCmdErr.pipeline.stage, 'error');
    assert.equal(sAfterCmdErr.pipeline.error, '未找到输入框');
  } finally {
    await daemon.stop();
    cleanup(dir);
  }
});

test('V2 parity: full bootstrap shape, CRUD actions, flat Skill folder/single export, and read-only AGY import', async () => {
  const root = makeTempDir('tavern-v2-test-');
  const dataDir = path.join(root, 'data');
  const fakeSkillsDir = path.join(root, 'generated-skills');
  const fakeAgyDir = path.join(root, 'fake-agy');
  fs.mkdirSync(path.join(fakeAgyDir, 'cards'), { recursive: true });
  fs.mkdirSync(path.join(fakeAgyDir, 'presets'), { recursive: true });
  fs.writeFileSync(
    path.join(fakeAgyDir, 'config.json'),
    JSON.stringify({ enabled: true, userName: '林深', activeCardId: 'card-demo' }),
    'utf8',
  );
  const srcCardPath = path.join(fakeAgyDir, 'cards', 'card-demo.json');
  const srcCardJson = JSON.stringify({
    id: 'card-demo',
    name: '测试角色',
    description: '一位冷静的图书管理员',
    personality: '温柔而克制',
    scenario: '深夜旧书店',
    firstMessage: '你来了。',
    tags: ['日常'],
    importedAt: new Date().toISOString(),
  });
  fs.writeFileSync(srcCardPath, srcCardJson, 'utf8');
  const srcMtimeBefore = fs.statSync(srcCardPath).mtimeMs;

  const daemon = await createModeCDaemon({
    dataDir,
    generatedSkillsDir: fakeSkillsDir,
    agySourceDataDir: fakeAgyDir,
    port: 0,
    token: 'v2-token-789',
  });
  const info = await daemon.start();
  const base = info.url;
  const authHeaders = {
    Authorization: `Bearer ${info.token}`,
    'Content-Type': 'application/json',
  };

  try {
    // 1. Full bootstrap shape
    const bootRes = await (await fetch(`${base}/api/rpc`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'story_app_bootstrap', params: {} }),
    })).json();
    assert.ok(!bootRes.isError);
    const b = bootRes.structuredContent;
    for (const key of [
      'config',
      'cards',
      'presets',
      'lorebooks',
      'snapshots',
      'sessionState',
      'statData',
      'scopedVariables',
      'latestOptions',
      'storyTurns',
      'chatSlots',
      'activeChatSlot',
      'chatVariables',
      'activeDisplayRegexScripts',
      'globalRegexScripts',
      'globalHelperScripts',
      'tableDbStatus',
      'analyzerStatus',
      'companionWebStatus',
      'imBridgeStatus',
      'managedExtensions',
      'globalWorldbookNames',
    ]) {
      assert.ok(key in b, `bootstrap missing key: ${key}`);
    }

    // 2. Read-only AGY import availability & execution
    const avail = await (await fetch(`${base}/api/mode-c/agy-import-available`, { headers: authHeaders })).json();
    assert.equal(avail.available, true);
    assert.equal(avail.counts.cards, 1);

    const impRes = await (await fetch(`${base}/api/mode-c/import-from-agy`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({}),
    })).json();
    assert.equal(impRes.ok, true);
    assert.equal(impRes.readOnlySource, true);
    assert.equal(impRes.cardCount, 1);
    // Verify source file was NOT modified
    assert.equal(fs.statSync(srcCardPath).mtimeMs, srcMtimeBefore);
    assert.equal(fs.readFileSync(srcCardPath, 'utf8'), srcCardJson);

    // 3. Worldbook CRUD
    const wbCreate = await (await fetch(`${base}/api/rpc`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'story_app_create_worldbook', params: { name: '城市设定' } }),
    })).json();
    assert.ok(!wbCreate.isError);
    const wbId = wbCreate.structuredContent.createdBook.id;

    const wbReplace = await (await fetch(`${base}/api/rpc`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        action: 'story_app_replace_worldbook',
        params: {
          bookId: wbId,
          entries: [{ uid: '1', comment: '钟楼', keys: ['钟楼'], content: '午夜敲响十三下', enabled: true, constant: false, order: 100 }],
        },
      }),
    })).json();
    assert.ok(!wbReplace.isError);

    const wbGet = await (await fetch(`${base}/api/rpc`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'story_app_get_worldbook', params: { bookId: wbId } }),
    })).json();
    assert.equal(wbGet.structuredContent.found, true);
    assert.equal(wbGet.structuredContent.entries.length, 1);

    // 4. Regex CRUD & Upload Chunk & Preview & Fork
    const rxImp = await (await fetch(`${base}/api/rpc`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        action: 'story_app_import_regex',
        params: {
          scope: 'global',
          json: JSON.stringify([{ scriptName: '测试正则', findRegex: '/foo/g', replaceString: 'bar', placement: [2] }]),
        },
      }),
    })).json();
    assert.ok(!rxImp.isError);

    const rxList = await (await fetch(`${base}/api/rpc`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'story_app_get_regexes', params: { scope: 'global' } }),
    })).json();
    assert.equal(rxList.structuredContent.regexes.length, 1);

    const chunkRes = await (await fetch(`${base}/api/rpc`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        action: 'story_app_upload_chunk',
        params: { uploadId: 'up1', chunkIndex: 0, totalChunks: 1, data: '{"ok":true}' },
      }),
    })).json();
    assert.equal(chunkRes.structuredContent.complete, true);

    const forkRes = await (await fetch(`${base}/api/rpc`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'story_app_prepare_fork', params: { reason: 'test' } }),
    })).json();
    assert.ok(forkRes.structuredContent.promptText.includes('续写引导'));

    const cardFe = await (await fetch(`${base}/api/rpc`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'story_app_get_card_frontend', params: { cardId: 'card-demo' } }),
    })).json();
    assert.equal(cardFe.structuredContent.found, true);

    const padRes = await (await fetch(`${base}/api/rpc`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'story_app_preview_prompt_padding', params: {} }),
    })).json();
    assert.equal(padRes.structuredContent.ok, true);

    // 5. Flat Skill folder export & single SKILL.md export (must never leak active card info)
    const skillPresetsJson = await (await fetch(`${base}/api/skill/presets`, { headers: authHeaders })).json();
    assert.equal(JSON.stringify(skillPresetsJson).includes('测试角色'), false);
    assert.equal(skillPresetsJson.cardSummary, undefined);

    const skillStatusJson = await (await fetch(`${base}/api/skill/status`, { headers: authHeaders })).json();
    assert.equal(JSON.stringify(skillStatusJson).includes('测试角色'), false);
    assert.equal(skillStatusJson.cardSummary, undefined);

    const folderExp = await (await fetch(`${base}/api/skill/export-folder`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ skillName: 'tavern-rp-writer' }),
    })).json();
    assert.equal(folderExp.ok, true);
    assert.equal(fs.existsSync(path.join(folderExp.folderPath, 'SKILL.md')), true);
    assert.equal(fs.existsSync(path.join(folderExp.folderPath, 'references', 'card-summary.md')), false);
    assert.equal(folderExp.fileList.includes('references/card-summary.md'), false);
    const exportedSkillMd = fs.readFileSync(path.join(folderExp.folderPath, 'SKILL.md'), 'utf8');
    assert.equal(exportedSkillMd.includes('测试角色'), false);
    assert.equal(exportedSkillMd.includes('card-summary.md'), false);
    assert.equal(exportedSkillMd.includes('当前剧目 / 角色摘要'), false);
    assert.equal(fs.existsSync(folderExp.singleMdPath), true);
    const exportedSingleFile = fs.readFileSync(folderExp.singleMdPath, 'utf8');
    assert.equal(exportedSingleFile.includes('测试角色'), false);
    assert.equal(exportedSingleFile.includes('当前剧目与角色摘要'), false);
    assert.equal(fs.existsSync(folderExp.zipPath), true);
    // Must be flat 1-level references/ only (no references/presets/)
    assert.equal(fs.existsSync(path.join(folderExp.folderPath, 'references', 'presets')), false);

    const singleExp = await fetch(`${base}/api/skill/export-single`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ skillName: 'tavern-rp-writer' }),
    });
    assert.equal(singleExp.status, 200);
    assert.ok((singleExp.headers.get('content-type') || '').includes('text/markdown'));
    const singleText = await singleExp.text();
    assert.ok(singleText.startsWith('---\nname: tavern-rp-writer\n'));
    assert.equal(singleText.includes('\r'), false);
    assert.equal(singleText.includes('<!-- skill-hash'), false);
    assert.equal(singleText.includes('测试角色'), false);
    assert.equal(singleText.includes('当前剧目与角色摘要'), false);

    const expJson = await (await fetch(`${base}/api/skill/export?format=json`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ skillName: 'tavern-rp-writer' }),
    })).json();
    assert.equal(expJson.ok, true);
    assert.equal(expJson.fileList.includes('references/card-summary.md'), false);

    // open-folder security check: rejects path traversal outside generated-skills/
    const badOpen = await fetch(`${base}/api/skill/open-folder`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ folderPath: 'C:\\Windows\\System32' }),
    });
    assert.equal(badOpen.status, 403);
  } finally {
    await daemon.stop();
    cleanup(root);
  }
});

test('companion inbox auto-recovers stale WAL/error turn instead of deadlocking, and rotate clears error state', async () => {
  const root = makeTempDir();
  const dataDir = path.join(root, 'data');
  // Seed a stale WAL in-flight turn so boot recovers into stage=error + staleRecovered=true
  const smSeed = new ModeCStateMachine({ dataDir });
  smSeed.startTurn({ userInput: 'stuck turn', mode: 'rp', transport: 'manual' });
  const staleNonce = smSeed.state.inFlightTurn.turnNonce;

  const daemon = await createModeCDaemon({
    dataDir,
    port: 0,
    token: 'companion-recover-token',
    winBridgeExePath: path.join(root, 'missing-bridge.exe'),
  });
  const started = await daemon.start();
  const base = started.url;
  const authHeaders = {
    Authorization: 'Bearer companion-recover-token',
    'Content-Type': 'application/json',
  };

  try {
    // 1. Confirm boot entered staleRecovered error state with non-null inFlightTurn
    const bootState = await (await fetch(`${base}/api/mode-c/state`, { headers: authHeaders })).json();
    assert.equal(bootState.pipeline.stage, 'error');
    assert.equal(bootState.inFlightTurn.staleRecovered, true);
    assert.equal(bootState.inFlightTurn.turnNonce, staleNonce);

    // 2. Simulate mobile companion queuing a new message while stale error sits in inFlightTurn
    daemon.tavern.companionWeb.pendingInput = {
      id: 'mobile-msg-1',
      text: '手机端测试消息',
      createdAt: Date.now(),
    };

    // Wait up to 3s for companionInboxTimer (1.2s) to drain, clear stale turn, and dispatch fresh turn
    let nextState = bootState;
    for (let i = 0; i < 15; i++) {
      await new Promise((r) => setTimeout(r, 250));
      nextState = await (await fetch(`${base}/api/mode-c/state`, { headers: authHeaders })).json();
      if (nextState.inFlightTurn && nextState.inFlightTurn.turnNonce !== staleNonce) break;
    }

    assert.notEqual(nextState.inFlightTurn?.turnNonce, staleNonce);
    assert.equal(nextState.inFlightTurn?.userInput, '手机端测试消息');
    assert.equal(nextState.pipeline.stage, 'waiting_reply');
    assert.equal(daemon.tavern.companionWeb.pendingInput, null);

    // 3. Force error state and confirm /api/mode-c/rotate auto-clears non-busy error remnant
    daemon.stateMachine.advanceStage('error', 'simulated failure', 'simulated failure');
    const rot = await (await fetch(`${base}/api/mode-c/rotate`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ reason: 'manual_rotate' }),
    })).json();
    assert.equal(rot.ok, true);
    assert.equal(rot.state.inFlightTurn, null);
    assert.notEqual(rot.state.pipeline.stage, 'error');
  } finally {
    await daemon.stop();
    cleanup(root);
  }
});

test('window resolution supports both Chrome and Edge standalone apps and never docks daily browser tabs', () => {
  const dailyEdgeGitHub = {
    hwnd: 1001,
    pid: 20580,
    title: 'chuangliulzy/NekoPaper: Standalone MUJI-paper Gemini Desktop companion 和另外 13 个页面 - 个人 - Microsoft\u200b Edge',
    processName: 'msedge',
    isBrowser: true,
    isGeminiProcess: false,
    isLikelyMainGemini: true, // Note: native bridge sets this true because title contains "Gemini"
  };
  const dailyChromeTab = {
    hwnd: 1002,
    pid: 21000,
    title: 'NekoPaper - Google Chrome',
    processName: 'chrome',
    isBrowser: true,
    isGeminiProcess: false,
    isLikelyMainGemini: false,
  };
  const nativeGemini = {
    hwnd: 2001,
    pid: 4056,
    title: 'Gemini',
    processName: 'Gemini',
    isBrowser: false,
    isGeminiProcess: true,
    isLikelyMainGemini: true,
  };
  const chromeApp = {
    hwnd: 3001,
    pid: 24868,
    title: 'NekoPaper',
    processName: 'chrome',
    isBrowser: true,
    isGeminiProcess: false,
    isLikelyMainGemini: false,
  };
  const edgeApp = {
    hwnd: 3002,
    pid: 16404,
    title: 'NekoPaper',
    processName: 'msedge',
    isBrowser: true,
    isGeminiProcess: false,
    isLikelyMainGemini: false,
  };

  // Daily Chrome/Edge tabs must NEVER be treated as standalone NekoPaper app windows
  assert.equal(isRegularBrowserWindowTitle(dailyEdgeGitHub.title), true);
  assert.equal(isRegularBrowserWindowTitle(dailyChromeTab.title), true);
  assert.equal(isStandaloneCompanionWindow(dailyEdgeGitHub), false);
  assert.equal(isStandaloneCompanionWindow(dailyChromeTab), false);

  // Both Chrome --app and Edge --app standalone windows MUST be recognized cleanly
  assert.equal(isStandaloneCompanionWindow(chromeApp), true);
  assert.equal(isStandaloneCompanionWindow(edgeApp), true);

  // Scenario 1: Daily Edge is open on GitHub NekoPaper + Chrome app launched
  const winsChromeLaunch = [dailyEdgeGitHub, dailyChromeTab, nativeGemini, chromeApp];
  assert.equal(resolveGeminiTargetWindow(winsChromeLaunch)?.hwnd, nativeGemini.hwnd);
  assert.equal(
    resolveCompanionWindow(winsChromeLaunch, {
      preferredPid: chromeApp.pid,
      preferredProcess: 'chrome',
      excludeHwnds: new Set([dailyEdgeGitHub.hwnd, dailyChromeTab.hwnd]),
    })?.hwnd,
    chromeApp.hwnd,
  );

  // Scenario 2: Daily Edge is open on GitHub NekoPaper + Edge --app launched
  const winsEdgeLaunch = [dailyEdgeGitHub, nativeGemini, edgeApp];
  assert.equal(resolveGeminiTargetWindow(winsEdgeLaunch)?.hwnd, nativeGemini.hwnd);
  assert.equal(
    resolveCompanionWindow(winsEdgeLaunch, {
      preferredPid: edgeApp.pid,
      preferredProcess: 'msedge',
      excludeHwnds: new Set([dailyEdgeGitHub.hwnd]),
    })?.hwnd,
    edgeApp.hwnd,
  );

  // Scenario 3: Both Chrome app and Edge app open; preferredProcess/PID selects the exact launched one
  const winsBoth = [dailyEdgeGitHub, nativeGemini, chromeApp, edgeApp];
  assert.equal(resolveCompanionWindow(winsBoth, { preferredProcess: 'msedge' })?.hwnd, edgeApp.hwnd);
  assert.equal(resolveCompanionWindow(winsBoth, { preferredProcess: 'chrome' })?.hwnd, chromeApp.hwnd);

  // Scenario 4: Native Gemini is closed, only daily Edge showing GitHub NekoPaper (contains "Gemini") is open
  // Must NOT mistakenly treat GitHub NekoPaper browser tab as Gemini target or NekoPaper companion!
  const winsNoGemini = [dailyEdgeGitHub, dailyChromeTab, edgeApp];
  assert.equal(resolveGeminiTargetWindow(winsNoGemini), null);
  assert.equal(resolveCompanionWindow([dailyEdgeGitHub, dailyChromeTab]), null);
});

test('story_app_user_personas supports reading, editing name/description, creating, switching, deleting, and prompt injection', async () => {
  const root = makeTempDir();
  const dataDir = path.join(root, 'data');
  const daemon = await createModeCDaemon({
    dataDir,
    port: 0,
    token: 'persona-test-token',
    winBridgeExePath: path.join(root, 'missing-bridge.exe'),
  });
  const started = await daemon.start();
  const base = started.url;
  const authHeaders = {
    Authorization: 'Bearer persona-test-token',
    'Content-Type': 'application/json',
  };

  async function callPersona(params = {}) {
    const res = await fetch(`${base}/api/rpc`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'story_app_user_personas', params }),
    });
    assert.equal(res.status, 200);
    return res.json();
  }

  try {
    // 1. Read default persona snapshot with revision
    const initial = await callPersona();
    assert.ok(!initial.isError);
    const snap1 = initial.structuredContent;
    assert.equal(snap1.activeId, 'original');
    assert.equal(snap1.profiles[0].name, 'User');
    assert.ok(typeof snap1.revision === 'string' && snap1.revision.length > 10);

    // 2. Edit default persona name & description
    const edited = await callPersona({
      change: { type: 'edit', id: 'original', name: '林川', description: '大二转学生，性格温和但嘴硬。' },
      revision: snap1.revision,
    });
    assert.ok(!edited.isError);
    const snap2 = edited.structuredContent;
    assert.equal(snap2.profiles[0].name, '林川');
    assert.equal(snap2.profiles[0].description, '大二转学生，性格温和但嘴硬。');
    assert.notEqual(snap2.revision, snap1.revision);

    // 3. Create a second persona (auto-activates) and confirm prompt compiler uses new name & persona
    const created = await callPersona({
      change: { type: 'create', name: '阿猫', description: '爱喝冰美式的夜行程序员。' },
      revision: snap2.revision,
    });
    assert.ok(!created.isError);
    const snap3 = created.structuredContent;
    assert.equal(snap3.profiles.length, 2);
    const activeProfile = snap3.profiles.find((p) => p.id === snap3.activeId);
    assert.equal(activeProfile.name, '阿猫');

    const compiled = daemon.tavern.prepareCompiledTurn({
      userInput: '测试打招呼',
      mode: 'rp',
      trigger: 'send',
      turnNonce: 'tn_persona_check',
    });
    assert.ok(compiled.promptText.includes('阿猫'));
    assert.ok(compiled.promptText.includes('爱喝冰美式的夜行程序员'));

    // 4. Switch back to original and delete second persona
    const switched = await callPersona({
      change: { type: 'activate', id: 'original' },
      revision: snap3.revision,
    });
    assert.equal(switched.structuredContent.activeId, 'original');

    const deleted = await callPersona({
      change: { type: 'delete', id: activeProfile.id },
      revision: switched.structuredContent.revision,
    });
    assert.equal(deleted.structuredContent.profiles.length, 1);
    assert.equal(deleted.structuredContent.profiles[0].name, '林川');
  } finally {
    await daemon.stop();
    cleanup(root);
  }
});

test('helper scripts filter disabled entries, preserve synthetic IDs, cache via skipScriptHashes, and support index/id toggles & deletion', async () => {
  const root = makeTempDir();
  const dataDir = path.join(root, 'data');
  const daemon = await createModeCDaemon({
    dataDir,
    port: 0,
    token: 'helper-test-token',
    winBridgeExePath: path.join(root, 'missing-bridge.exe'),
  });
  const started = await daemon.start();
  const base = started.url;
  const authHeaders = {
    Authorization: 'Bearer helper-test-token',
    'Content-Type': 'application/json',
  };

  async function rpc(action, params = {}) {
    const res = await fetch(`${base}/api/rpc`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action, params }),
    });
    assert.equal(res.status, 200);
    return res.json();
  }

  try {
    // Seed global, preset, and card helper scripts (including disabled scripts and missing/duplicate IDs)
    daemon.tavern.storage.saveGlobalHelperScripts([
      { name: 'DisabledNoIdOverlay', content: 'window.__BAD_OVERLAY__ = 1;', enabled: false },
      { id: 'dup-id', name: 'GlobalEnabled', content: 'window.__GLOBAL_OK__ = 1;', enabled: true },
    ]);
    daemon.tavern.storage.savePreset({
      id: 'preset-helper-test',
      name: 'PresetHelperTest',
      prompts: [],
      regexScripts: [],
      samplingMeta: {},
      tavernHelperScripts: [
        { id: 'preset-disabled', name: 'PresetDisabled', content: 'window.__PRESET_OFF__ = 1;', enabled: false },
        { id: 'dup-id', name: 'PresetEnabledDup', content: 'window.__PRESET_OK__ = 1;', enabled: true },
      ],
      importedAt: new Date().toISOString(),
    });
    daemon.tavern.storage.saveCard({
      id: 'card-helper-test',
      name: 'CardHelperTest',
      description: '',
      personality: '',
      scenario: '',
      firstMessage: 'hi',
      alternateGreetings: [],
      tags: [],
      regexScripts: [],
      tavernHelperScripts: [
        { name: 'CardDisabledNoId', content: 'window.__CARD_OFF__ = 1;', enabled: false },
        { id: 'card-enabled', name: 'CardEnabled', content: 'window.__CARD_OK__ = 1;', enabled: true },
      ],
      importedAt: new Date().toISOString(),
    });
    const cfg = daemon.tavern.storage.getConfig();
    cfg.activeCardId = 'card-helper-test';
    cfg.activePresetId = 'preset-helper-test';
    daemon.tavern.storage.saveConfig(cfg);

    // 1. Bootstrap summaries must include index, charLength, and contentHash
    const boot1 = (await rpc('story_app_bootstrap')).structuredContent;
    assert.equal(boot1.globalHelperScripts.length, 2);
    assert.equal(boot1.globalHelperScripts[0].index, 0);
    assert.equal(boot1.globalHelperScripts[0].id, 'script-0');
    assert.equal(boot1.globalHelperScripts[0].enabled, false);
    assert.equal(boot1.globalHelperScripts[0].charLength, 'window.__BAD_OVERLAY__ = 1;'.length);
    assert.ok(typeof boot1.globalHelperScripts[0].contentHash === 'string' && boot1.globalHelperScripts[0].contentHash.length === 64);

    const activePresetBoot = boot1.presets.find((p) => p.id === 'preset-helper-test');
    assert.equal(activePresetBoot.helperScripts[1].index, 1);
    assert.equal(activePresetBoot.helperScripts[1].id, 'dup-id#2');
    const activeCardBoot = boot1.cards.find((c) => c.id === 'card-helper-test');
    assert.equal(activeCardBoot.helperScripts[0].index, 0);
    assert.equal(activeCardBoot.helperScripts[0].id, 'script-4');
    assert.equal(activeCardBoot.helperScripts[1].index, 1);

    // 2. story_app_get_card_frontend MUST exclude all disabled scripts while preserving exact bootstrap IDs
    const fe1 = (await rpc('story_app_get_card_frontend', { cardId: 'card-helper-test' })).structuredContent;
    assert.equal(fe1.found, true);
    assert.deepEqual(
      fe1.helperScripts.map((s) => ({ id: s.id, name: s.name, source: s.source, enabled: s.enabled })),
      [
        { id: 'dup-id', name: 'GlobalEnabled', source: 'global', enabled: true },
        { id: 'dup-id#2', name: 'PresetEnabledDup', source: 'preset', enabled: true },
        { id: 'card-enabled', name: 'CardEnabled', source: 'card', enabled: true },
      ],
    );
    assert.ok(fe1.helperScripts.every((s) => typeof s.contentHash === 'string' && s.contentHash.length === 64));

    // 3. skipScriptHashes omits matching content while returning changed scripts in full
    const hashMap = Object.fromEntries(fe1.helperScripts.map((s) => [s.id, s.contentHash]));
    hashMap['card-enabled'] = 'stale-hash';
    const feCached = (
      await rpc('story_app_get_card_frontend', { cardId: 'card-helper-test', skipScriptHashes: hashMap })
    ).structuredContent;
    const cachedGlobal = feCached.helperScripts.find((s) => s.id === 'dup-id');
    const refreshedCard = feCached.helperScripts.find((s) => s.id === 'card-enabled');
    assert.equal(cachedGlobal.omittedContent, true);
    assert.equal(cachedGlobal.content, '');
    assert.equal(refreshedCard.omittedContent, undefined);
    assert.equal(refreshedCard.content, 'window.__CARD_OK__ = 1;');

    // 4. Card & preset helper toggles work with UI { index, enabled } payloads
    const toggleCardRes = await rpc('story_app_toggle_card_helper', {
      cardId: 'card-helper-test',
      index: 1,
      enabled: false,
    });
    assert.ok(!toggleCardRes.isError);
    assert.equal(
      toggleCardRes.structuredContent.cards.find((c) => c.id === 'card-helper-test').helperScripts[1].enabled,
      false,
    );

    const togglePresetRes = await rpc('story_app_toggle_preset_helper', {
      presetId: 'preset-helper-test',
      index: 1,
      enabled: false,
    });
    assert.ok(!togglePresetRes.isError);
    assert.equal(
      togglePresetRes.structuredContent.presets.find((p) => p.id === 'preset-helper-test').helperScripts[1].enabled,
      false,
    );

    const feAfterDisables = (await rpc('story_app_get_card_frontend', { cardId: 'card-helper-test' })).structuredContent;
    assert.deepEqual(feAfterDisables.helperScripts.map((s) => s.name), ['GlobalEnabled']);

    // 5. Global helper toggle & delete work on scripts with synthetic IDs (no stored id)
    const toggleGlobalRes = await rpc('story_app_toggle_global_helper', {
      id: 'script-0',
      index: 0,
      enabled: true,
    });
    assert.ok(!toggleGlobalRes.isError);
    assert.equal(toggleGlobalRes.structuredContent.globalHelperScripts[0].enabled, true);

    const deleteGlobalRes = await rpc('story_app_delete_global_helper', {
      id: 'script-0',
      index: 0,
    });
    assert.ok(!deleteGlobalRes.isError);
    assert.equal(deleteGlobalRes.structuredContent.globalHelperScripts.length, 1);
    assert.equal(deleteGlobalRes.structuredContent.globalHelperScripts[0].id, 'dup-id');

    // 6. Re-importing same-ID global script deduplicates in place & respects enabled: false
    const imp1 = await rpc('story_app_import_helper_script', {
      filename: 'status-bar.json',
      mode: 'append',
      jsonText: JSON.stringify([{ id: 'dup-id', name: 'GlobalUpdated', content: 'window.__UPDATED__ = 1;', enabled: false }]),
    });
    assert.ok(!imp1.isError);
    assert.equal(imp1.structuredContent.globalHelperScripts.length, 1);
    assert.equal(imp1.structuredContent.globalHelperScripts[0].name, 'GlobalUpdated');
    assert.equal(imp1.structuredContent.globalHelperScripts[0].enabled, false);

    // 7. Without an active card, story_app_get_card_frontend still returns enabled preset/global helpers
    await rpc('story_app_toggle_preset_helper', { presetId: 'preset-helper-test', index: 1, enabled: true });
    await rpc('story_app_update_config', { activeCardId: null });
    const feNoCard = (await rpc('story_app_get_card_frontend', {})).structuredContent;
    assert.equal(feNoCard.cardId, '');
    assert.equal(feNoCard.presetId, 'preset-helper-test');
    assert.deepEqual(feNoCard.helperScripts.map((s) => s.name), ['PresetEnabledDup']);
  } finally {
    await daemon.stop();
    cleanup(root);
  }
});

test('fresh daemon defaults uiTheme to muji-white and allows switching to warm-ink', async () => {
  const root = makeTempDir();
  const dataDir = path.join(root, 'data');
  const daemon = await createModeCDaemon({
    dataDir,
    port: 0,
    token: 'theme-test-token',
    winBridgeExePath: path.join(root, 'missing-bridge.exe'),
  });
  const started = await daemon.start();
  const base = started.url;
  const authHeaders = {
    Authorization: 'Bearer theme-test-token',
    'Content-Type': 'application/json',
  };

  async function rpc(action, params = {}) {
    const res = await fetch(`${base}/api/rpc`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action, params }),
    });
    assert.equal(res.status, 200);
    return res.json();
  }

  try {
    const boot = (await rpc('story_app_bootstrap')).structuredContent;
    assert.equal(boot.config.uiTheme, 'muji-white');

    const toDark = (await rpc('story_app_update_config', { uiTheme: 'warm-ink' })).structuredContent;
    assert.equal(toDark.config.uiTheme, 'warm-ink');

    const toLight = (await rpc('story_app_update_config', { uiTheme: 'muji-white' })).structuredContent;
    assert.equal(toLight.config.uiTheme, 'muji-white');
  } finally {
    await daemon.stop();
    cleanup(root);
  }
});

test('auto-readback respects post-reload copyCountBeforeSubmit, skips old short receipts once, and never starts on failed sendText', async () => {
  const root = makeTempDir();
  const dataDir = path.join(root, 'data');
  const relayDir = path.join(root, 'relay');
  fs.mkdirSync(path.join(relayDir, 'to_gemini'), { recursive: true });
  fs.mkdirSync(path.join(relayDir, 'from_gemini'), { recursive: true });

  const daemon = await createModeCDaemon({
    dataDir,
    port: 0,
    token: 'readback-guard-token',
    winBridgeExePath: path.join(root, 'missing-bridge.exe'),
  });
  await daemon.start();

  try {
    daemon.folder.configure({ enabled: true, path: relayDir });
    daemon.stateMachine.updateFolderState({ enabled: true, path: relayDir, lastError: null, cloudWarning: null });
    daemon.stateMachine.setTransport('desktop_folder');
    daemon.stateMachine.updateDock({ targetHwnd: 123456 });

    // Pretend native bridge is present and stub its IPC calls deterministically
    daemon.bridge.isExePresent = () => true;

    // 1. Failed sendText (e.g. idle page reload swallowed input) -> autoSent: false, autoSendError set, readReply NEVER called
    let readReplyCalls = 0;
    let probeCalls = 0;
    daemon.bridge.probeUi = async () => {
      probeCalls += 1;
      return { ok: true, copyFound: true, stopFound: false, matchedCounts: { copy: 5 } };
    };
    daemon.bridge.sendText = async () => ({
      ok: false,
      pageReloaded: true,
      error: 'Gemini 页面可能刚刷新导致输入未写入输入框，已中止自动发送以避免误操作，请确认页面就绪后重试。',
    });
    daemon.bridge.readReply = async () => {
      readReplyCalls += 1;
      return { ok: true, text: 'should never be read' };
    };

    const failedOut = await daemon.dispatchSend({
      text: '测试失败不启动回读',
      mode: 'rp',
      trigger: 'send',
      transport: 'desktop_folder',
    });
    assert.equal(failedOut.ok, true);
    assert.equal(failedOut.autoSent, false);
    assert.ok(String(failedOut.autoSendError).includes('已中止自动发送'));
    const callsAfterFailedSend = probeCalls;
    await new Promise((r) => setTimeout(r, 3400));
    assert.equal(probeCalls, callsAfterFailedSend);
    assert.equal(readReplyCalls, 0);

    // 2. Idle reload bumped copyCount from 0 (preProbe) -> 5 (copyCountBeforeSubmit).
    //    Subsequent probeUi reporting copyCount: 5 MUST NOT trigger readReply!
    daemon.stateMachine.cancelActiveTurn('reset for case 2');
    readReplyCalls = 0;
    let currentProbeCopyCount = 0;
    daemon.bridge.probeUi = async () => ({
      ok: true,
      copyFound: currentProbeCopyCount > 0,
      stopFound: false,
      matchedCounts: { copy: currentProbeCopyCount },
    });
    daemon.bridge.sendText = async () => {
      currentProbeCopyCount = 5;
      return { ok: true, pageReloaded: true, copyCountBeforeSubmit: 5, skillChipTriggered: true };
    };
    daemon.bridge.readReply = async () => {
      readReplyCalls += 1;
      return { ok: true, text: '已写入 out_old_turn.md' };
    };

    const reloadOut = await daemon.dispatchSend({
      text: '测试刷新后抬高基线',
      mode: 'rp',
      trigger: 'send',
      transport: 'desktop_folder',
    });
    assert.equal(reloadOut.autoSent, true);
    await new Promise((r) => setTimeout(r, 5200));
    assert.equal(readReplyCalls, 0);

    // 3. When copyCount later rises to 6 and readReply returns a short folder receipt ("已写入 out_old_turn.md"),
    //    baseline must advance so readReply is called AT MOST ONCE across repeated ticks!
    currentProbeCopyCount = 6;
    await new Promise((r) => setTimeout(r, 9500));
    assert.equal(readReplyCalls, 1);
  } finally {
    await daemon.stop();
    cleanup(root);
  }
});

test('desktop_folder enforces sharded parts_read proof verification, auto-retries missing parts once, and exposes manual accept/retry endpoints', async () => {
  const root = makeTempDir('tavern-proof-test-');
  const dataDir = path.join(root, 'data');
  const relayDir = path.join(root, 'relay');
  fs.mkdirSync(path.join(relayDir, 'to_gemini'), { recursive: true });
  fs.mkdirSync(path.join(relayDir, 'from_gemini'), { recursive: true });

  const daemon = await createModeCDaemon({
    dataDir,
    port: 0,
    token: 'proof-gate-token',
    winBridgeExePath: path.join(root, 'missing-bridge.exe'),
  });
  const started = await daemon.start();
  const base = started.url;
  const authHeaders = {
    Authorization: 'Bearer proof-gate-token',
    'Content-Type': 'application/json',
  };

  try {
    daemon.folder.maxPartBytes = 1200;
    daemon.folder.maxPartLines = 25;
    daemon.folder.settleMs = 0;
    // Default must be OFF
    assert.equal(daemon.getFullState().folder.requireReadProof, false);

    // Enable requireReadProof via HTTP API
    const cfgOn = await (await fetch(`${base}/api/mode-c/folder/config`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ enabled: true, path: relayDir, requireReadProof: true }),
    })).json();
    assert.equal(cfgOn.ok, true);
    assert.equal(cfgOn.requireReadProof, true);
    assert.equal(cfgOn.state.folder.requireReadProof, true);

    daemon.stateMachine.setTransport('desktop_folder');
    daemon.stateMachine.updateDock({ targetHwnd: 654321 });

    const sentInstructions = [];
    let fakeBridgePresent = true;
    daemon.bridge.isExePresent = () => fakeBridgePresent;
    daemon.bridge.probeUi = async () => ({ ok: true, copyFound: false, stopFound: false, matchedCounts: { copy: 0 } });
    daemon.bridge.sendText = async (text) => {
      sentInstructions.push(text);
      return { ok: true, copyCountBeforeSubmit: 0, skillChipTriggered: true };
    };

    // Case 1: Missing part 2 proof -> rejected, archived, auto-retried once with _r1.md, then verified commit succeeds
    const send1 = await daemon.dispatchSend({
      text: '第 1 轮测试：缺片拦截并自动打回补读',
      mode: 'rp',
      trigger: 'send',
      transport: 'desktop_folder',
    });
    assert.equal(send1.ok, true);
    assert.ok(send1.partCount >= 2);
    const nonce1 = send1.turnNonce;
    const expected1 = daemon.folder.getExpectedProofs(nonce1);
    assert.ok(expected1);
    assert.equal(sentInstructions.length, 1);

    const partialTokens = expected1.tokens.filter((_, i) => i !== 1);
    const badOut1 = path.join(relayDir, 'from_gemini', `out_${nonce1}.md`);
    fs.writeFileSync(
      badOut1,
      `---\nturn_nonce: "${nonce1}"\nparts_read: "${partialTokens.join('-')}"\n---\n缺少分片二的草稿回复。\n`,
      'utf8',
    );
    await daemon.folder.scanNow();
    await new Promise((r) => setTimeout(r, 80));

    assert.equal(daemon.stateMachine.hasCommittedNonce(nonce1), false);
    assert.equal(fs.existsSync(path.join(dataDir, 'relay-archive', `rejected_out_${nonce1}.md`)), true);
    assert.equal(sentInstructions.length, 2, 'Should auto-send exactly 1 corrective retry');
    assert.ok(sentInstructions[1].includes(`turn_${nonce1}_part02.md`));
    assert.ok(sentInstructions[1].includes(`out_${nonce1}_r1.md`));

    // Retry reply with ALL proofs commits cleanly
    const goodOut1 = path.join(relayDir, 'from_gemini', `out_${nonce1}_r1.md`);
    fs.writeFileSync(
      goodOut1,
      `---\nturn_nonce: "${nonce1}"\nparts_read: "${expected1.tokens.join('-')}"\n---\n补读全部通过的完整回复。\n`,
      'utf8',
    );
    await daemon.folder.scanNow();
    assert.equal(daemon.stateMachine.hasCommittedNonce(nonce1), true);
    const fullAfter1 = daemon.getFullState();
    assert.equal(fullAfter1.pendingUnverifiedReply, null);
    assert.equal(fullAfter1.folder.lastVerifiedParts.matched, send1.partCount);
    assert.equal(fullAfter1.folder.lastVerifiedParts.expected, send1.partCount);

    // Case 2: Both initial and _r1 fail -> NO 2nd auto-retry; surfaces pendingUnverifiedReply; manual accept commits
    const send2 = await daemon.dispatchSend({
      text: '第 2 轮测试：超过重试上限转人工确认',
      mode: 'rp',
      trigger: 'send',
      transport: 'desktop_folder',
    });
    const nonce2 = send2.turnNonce;
    const countBefore2 = sentInstructions.length;
    fs.writeFileSync(
      path.join(relayDir, 'from_gemini', `out_${nonce2}.md`),
      `---\nturn_nonce: "${nonce2}"\nparts_read: "ZZ"\n---\n初次漏读。\n`,
      'utf8',
    );
    await daemon.folder.scanNow();
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(sentInstructions.length, countBefore2 + 1);

    fs.writeFileSync(
      path.join(relayDir, 'from_gemini', `out_${nonce2}_r1.md`),
      `---\nturn_nonce: "${nonce2}"\nparts_read: "YY"\n---\n重试依然漏读但用户选择仍采用。\n`,
      'utf8',
    );
    await daemon.folder.scanNow();
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(sentInstructions.length, countBefore2 + 1, 'Must NOT auto-retry more than once');

    const fullPending2 = daemon.getFullState();
    assert.equal(fullPending2.pipeline.stage, 'error');
    assert.ok(fullPending2.pendingUnverifiedReply);
    assert.equal(fullPending2.pendingUnverifiedReply.turnNonce, nonce2);
    assert.equal(daemon.stateMachine.hasCommittedNonce(nonce2), false);

    const acceptRes = await (await fetch(`${base}/api/mode-c/folder-proof/accept`, {
      method: 'POST',
      headers: authHeaders,
      body: '{}',
    })).json();
    assert.equal(acceptRes.ok, true);
    assert.equal(daemon.stateMachine.hasCommittedNonce(nonce2), true);
    assert.equal(acceptRes.state.pendingUnverifiedReply, null);

    // Case 3: Manual retry endpoint when bridge is unavailable
    fakeBridgePresent = false;
    const send3 = await daemon.dispatchSend({
      text: '第 3 轮测试：无桥接转人工补读重试接口',
      mode: 'rp',
      trigger: 'send',
      transport: 'desktop_folder',
    });
    const nonce3 = send3.turnNonce;
    fs.writeFileSync(
      path.join(relayDir, 'from_gemini', `out_${nonce3}.md`),
      `---\nturn_nonce: "${nonce3}"\nparts_read: "B1"\n---\n缺码回复。\n`,
      'utf8',
    );
    await daemon.folder.scanNow();
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(daemon.getFullState().pendingUnverifiedReply.turnNonce, nonce3);

    const retryRes = await (await fetch(`${base}/api/mode-c/folder-proof/retry`, {
      method: 'POST',
      headers: authHeaders,
      body: '{}',
    })).json();
    assert.equal(retryRes.ok, true);
    assert.equal(retryRes.retryOutFile, `from_gemini/out_${nonce3}_r1.md`);
    assert.equal(retryRes.state.pendingUnverifiedReply, null);
    assert.equal(retryRes.state.pipeline.stage, 'waiting_reply');

    // Finish turn 3 cleanly via manual accept/cancel before starting turn 4
    await fetch(`${base}/api/mode-c/cancel`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ turnNonce: nonce3 }),
    });

    // Case 4: Toggle requireReadProof OFF via HTTP API -> commits immediately without parts_read
    const cfgOff = await (await fetch(`${base}/api/mode-c/folder/config`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ enabled: true, path: relayDir, requireReadProof: false }),
    })).json();
    assert.equal(cfgOff.ok, true);
    assert.equal(cfgOff.requireReadProof, false);
    assert.equal(cfgOff.state.folder.requireReadProof, false);

    const send4 = await daemon.dispatchSend({
      text: '第 4 轮测试：关闭核验码后无需 parts_read 直接入库',
      mode: 'rp',
      trigger: 'send',
      transport: 'desktop_folder',
    });
    assert.equal(send4.ok, true);
    const nonce4 = send4.turnNonce;
    assert.equal(daemon.folder.getExpectedProofs(nonce4), null);
    assert.equal(send4.compiledPrompt.includes('parts_read'), false);

    fs.writeFileSync(
      path.join(relayDir, 'from_gemini', `out_${nonce4}.md`),
      `---\nturn_nonce: "${nonce4}"\n---\n无验证码极速直出回复。\n`,
      'utf8',
    );
    await daemon.folder.scanNow();
    assert.equal(daemon.stateMachine.hasCommittedNonce(nonce4), true);
    assert.equal(daemon.getFullState().pendingUnverifiedReply, null);
  } finally {
    await daemon.stop();
    cleanup(root);
  }
});

test('companion-web removes blocking Google Fonts, supports ETag 304 caching, and fast Poly1305 matches Node native ChaCha20-Poly1305', async () => {
  const { injectCompanionBootIntoHtml, CompanionWebManager } = await import('../vendor/tavern-dist/agy/companion-web.js');
  const nativeCrypto = await import('../vendor/tavern-dist/core/companion-crypto.js');
  const browserCrypto = await import('../src/core/companion-crypto.ts');

  // 1. No render-blocking Google Fonts tags
  const injected = injectCompanionBootIntoHtml(
    '<!doctype html><html><head><title>Test</title></head><body></body></html>',
    JSON.stringify({ version: 'test', authenticated: false, desktopRelayOnline: true, e2e: true }),
  );
  assert.equal(injected.includes('fonts.googleapis.com'), false);
  assert.equal(injected.includes('fonts.gstatic.com'), false);

  // 2. Official RFC 8439 Section 2.8.2 vector + cross-implementation roundtrip + tamper rejection
  const key = nativeCrypto.hexToBytes('808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f');
  const nonce = nativeCrypto.hexToBytes('070000004041424344454647');
  const aad = nativeCrypto.hexToBytes('50515253c0c1c2c3c4c5c6c7');
  const pt = new Uint8Array(Buffer.from("Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it."));
  const bSealed = browserCrypto.chacha20Poly1305Seal(key, nonce, pt, aad);
  const nSealed = nativeCrypto.chacha20Poly1305Seal(key, nonce, pt, aad);
  assert.equal(nativeCrypto.bytesToHex(bSealed.tag), '1ae10b594f09e26a7e902ecbd0600691');
  assert.equal(nativeCrypto.bytesToHex(nSealed.tag), '1ae10b594f09e26a7e902ecbd0600691');

  const badTag = new Uint8Array(bSealed.tag);
  badTag[0] ^= 0x01;
  assert.equal(browserCrypto.chacha20Poly1305Open(key, nonce, bSealed.ciphertext, badTag, aad), null);
  assert.equal(nativeCrypto.chacha20Poly1305Open(key, nonce, nSealed.ciphertext, badTag, aad), null);

  const keys = nativeCrypto.deriveCompanionKeys('1234-5678');
  assert.equal(
    browserCrypto.computeCompanionAuthProofWithKey(keys.authKey, 'chal-1'),
    nativeCrypto.computeCompanionAuthProof('1234-5678', 'chal-1'),
  );
  const envFromBrowser = browserCrypto.encryptCompanionJson(keys.encKey, { hello: '手机伴侣' }, 'rpc:req');
  assert.deepEqual(nativeCrypto.decryptCompanionJson(keys.encKey, envFromBrowser, 'rpc:req'), { hello: '手机伴侣' });

  // 3. ETag + 304 Not Modified on GET /
  const root = makeTempDir('tavern-companion-etag-');
  const cw = new CompanionWebManager({
    storage: {
      rootDir: root,
      getConfig: () => ({}),
    },
    getRuntimeVersion: () => '0.1.0-test',
    loadAppHtml: () => '<!doctype html><html><head><title>App</title></head><body>ok</body></html>',
    loadIconSvg: () => '<svg/>',
    dispatchAppAction: async () => ({ content: [{ type: 'text', text: 'ok' }] }),
    getStoryRevision: () => 'rev-1',
  });
  try {
    const st = await cw.syncFromConfig({
      enabled: true,
      bindMode: 'local',
      port: 29877,
      publicTunnel: false,
      publicTunnelEnabled: false,
    });
    const base = st.localUrl || `http://127.0.0.1:${st.port}`;
    const res1 = await fetch(`${base}/`);
    assert.equal(res1.status, 200);
    const etag = res1.headers.get('etag');
    assert.ok(etag && etag.length >= 8);
    assert.equal(res1.headers.get('cache-control'), 'private, no-cache');
    assert.equal(res1.headers.get('vary'), 'Accept-Encoding, Cookie');
    const html1 = await res1.text();
    assert.equal(html1.includes('fonts.googleapis.com'), false);

    const res2 = await fetch(`${base}/`, { headers: { 'If-None-Match': etag } });
    assert.equal(res2.status, 304);

    // 4. Gzip-before-encrypt RPC response shrinks payload, Set-Cookie includes Max-Age + Expires,
    // malformed sibling cookie never breaks auth, and silent authKey re-auth recovers lost cookies.
    const { default: zlib } = await import('node:zlib');
    const chal = await (await fetch(`${base}/api/challenge`)).json();
    const cwKeys = nativeCrypto.deriveCompanionKeys(cw.ensureSecrets().pairCode);
    const proof = browserCrypto.computeCompanionAuthProofWithKey(cwKeys.authKey, chal.nonce);
    const authRes = await fetch(`${base}/api/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nonce: chal.nonce, proof }),
    });
    assert.equal(authRes.status, 200);
    const setCookieHeader = authRes.headers.get('set-cookie') || '';
    assert.ok(setCookieHeader.includes('Max-Age=2592000'), `Expected Max-Age=2592000 in Set-Cookie: ${setCookieHeader}`);
    assert.ok(setCookieHeader.includes('Expires='), `Expected Expires= in Set-Cookie: ${setCookieHeader}`);
    const cookie = setCookieHeader.split(';')[0];

    // Authenticated GET / also sends Vary: Accept-Encoding, Cookie
    const resAuthedHtml = await fetch(`${base}/`, { headers: { Cookie: cookie } });
    assert.equal(resAuthedHtml.status, 200);
    assert.equal(resAuthedHtml.headers.get('vary'), 'Accept-Encoding, Cookie');

    // Malformed unrelated sibling cookie must not break valid session auth
    const statusWithBadCookie = await fetch(`${base}/api/status`, {
      headers: { Cookie: `bad=%ZZ; ${cookie}` },
    });
    assert.equal(statusWithBadCookie.status, 200);

    // Lost cookie returns 401 -> silent re-auth with stored authKey mints a new valid cookie
    const reqE2e = browserCrypto.encryptCompanionJson(cwKeys.encKey, { action: 'story_app_bootstrap', params: {} }, 'rpc:req');
    const noCookieRpc = await fetch(`${base}/api/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ e2e: reqE2e }),
    });
    assert.equal(noCookieRpc.status, 401);

    const chal2 = await (await fetch(`${base}/api/challenge`)).json();
    const proof2 = browserCrypto.computeCompanionAuthProofWithKey(cwKeys.authKey, chal2.nonce);
    const reauthRes = await fetch(`${base}/api/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nonce: chal2.nonce, proof: proof2 }),
    });
    assert.equal(reauthRes.status, 200);
    const freshCookie = (reauthRes.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(freshCookie.startsWith('tavern_companion_session='));

    const cwBig = new CompanionWebManager({
      storage: { rootDir: root, getConfig: () => ({}) },
      getRuntimeVersion: () => '0.1.0-test',
      loadAppHtml: () => '<!doctype html><html><head><title>App</title></head><body>ok</body></html>',
      loadIconSvg: () => '<svg/>',
      dispatchAppAction: async () => ({
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: { big: '重复的中文小说文本内容。'.repeat(200) },
      }),
      getStoryRevision: () => 'rev-2',
    });
    try {
      const stBig = await cwBig.syncFromConfig({ enabled: true, bindMode: 'local', port: 29878, publicTunnel: false, publicTunnelEnabled: false });
      const baseBig = stBig.localUrl || `http://127.0.0.1:${stBig.port}`;
      const rpcGz = await (await fetch(`${baseBig}/api/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: freshCookie, 'X-Companion-Accept-Gzip': '1' },
        body: JSON.stringify({ e2e: reqE2e }),
      })).json();
      assert.equal(rpcGz.gz, 1);
      const rawGz = browserCrypto.decryptCompanionBytes(cwKeys.encKey, rpcGz.e2e, 'rpc:res');
      assert.ok(rawGz && rawGz.length > 0);
      const parsedGz = JSON.parse(zlib.gunzipSync(rawGz).toString('utf8'));
      assert.equal(parsedGz.structuredContent.big.length, '重复的中文小说文本内容。'.length * 200);
      assert.ok(rpcGz.e2e.length < 600, `Expected gzipped ciphertext << uncompressed JSON, got ${rpcGz.e2e.length}`);
    } finally {
      await cwBig.stop();
    }

    // Rotating secret invalidates the old authKey with HTTP 403
    cw.rotateSecret();
    const chal3 = await (await fetch(`${base}/api/challenge`)).json();
    const staleProof = browserCrypto.computeCompanionAuthProofWithKey(cwKeys.authKey, chal3.nonce);
    const staleReauthRes = await fetch(`${base}/api/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nonce: chal3.nonce, proof: staleProof }),
    });
    assert.equal(staleReauthRes.status, 403);
  } finally {
    await cw.stop();
    cleanup(root);
  }
});

test('regex RPCs support index/targetId/revision/pagination and atomic batch toggling across global, preset, and card scopes', async () => {
  const root = makeTempDir('tavern-regex-batch-test-');
  const daemon = await createModeCDaemon({
    dataDir: path.join(root, 'data'),
    port: 0,
    token: 'regex-batch-token',
    winBridgeExePath: path.join(root, 'missing-bridge.exe'),
  });
  const started = await daemon.start();
  try {
    const rpc = async (action, params = {}) => {
      const res = await fetch(`${started.url}/api/rpc`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer regex-batch-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action, params }),
      });
      return res.json();
    };

    // Seed preset & card
    const cardRes = await rpc('story_app_import_card', {
      json: JSON.stringify({
        spec: 'chara_card_v2',
        data: {
          name: '测试卡正则',
          description: 'desc',
          first_mes: 'hello',
          extensions: {
            regex_scripts: [
              { id: 'c-sec', scriptName: '=== 卡内分组 ===', findRegex: '', replaceString: '', disabled: false, markdownOnly: true, promptOnly: false },
              { id: 'c-r1', scriptName: '卡内 HTML 美化', findRegex: '/foo/g', replaceString: '<div style="color:red">bar</div>', disabled: false, markdownOnly: true, promptOnly: false },
              { id: 'c-r2', scriptName: '卡内注入清洗', findRegex: '/baz/g', replaceString: '', disabled: false, markdownOnly: false, promptOnly: true },
            ],
          },
        },
      }),
    });
    assert.ok(!cardRes.isError);
    const cardId = cardRes.structuredContent.config.activeCardId;

    const presetRes = await rpc('story_app_import_preset', {
      name: '测试预设正则',
      json: JSON.stringify({
        prompts: [{ identifier: 'p1', name: 'P1', role: 'system', content: 'rule', enabled: true }],
        prompt_order: [{ character_id: 100001, order: [{ identifier: 'p1', enabled: true }] }],
        extensions: {
          regex_scripts: [
            { id: 'p-r1', scriptName: '预设显示规则', findRegex: '/aaa/g', replaceString: 'AAA', disabled: false, markdownOnly: true, promptOnly: false },
          ],
        },
      }),
    });
    assert.ok(!presetRes.isError);
    const presetId = presetRes.structuredContent.config.activePresetId;

    const gImp = await rpc('story_app_import_regex', {
      scope: 'global',
      mode: 'replace',
      json: JSON.stringify([
        { id: 'g-r1', scriptName: '全局规则1', findRegex: '/ggg/g', replaceString: 'GGG', disabled: false, markdownOnly: true, promptOnly: false },
      ]),
    });
    assert.ok(!gImp.isError);

    const boot = (await rpc('story_app_bootstrap')).structuredContent;
    const gRule = boot.globalRegexScripts[0];
    assert.equal(gRule.index, 0);
    assert.equal(gRule.isSectionHeader, false);
    const activeCard = boot.cards.find((c) => c.id === cardId);
    assert.equal(activeCard.regexScripts[0].index, 0);
    assert.equal(activeCard.regexScripts[0].isSectionHeader, true);
    assert.equal(activeCard.regexScripts[1].index, 1);
    assert.ok(boot.htmlTemplatesHash.length > 0);
    const initDisplayHash = boot.displayRegexHash;

    // Paginated get + edit by index & targetId
    const page = await rpc('story_app_get_regex', {
      scope: 'card',
      targetId: cardId,
      revision: activeCard.regexRevision,
      index: 1,
      offset: 0,
    });
    assert.ok(!page.isError);
    assert.equal(page.structuredContent.next, null);
    assert.equal(JSON.parse(page.structuredContent.chunk).scriptName, '卡内 HTML 美化');

    const edited = await rpc('story_app_edit_regex', {
      scope: 'card',
      targetId: cardId,
      revision: activeCard.regexRevision,
      index: 1,
      patch: JSON.stringify({ scriptName: '卡内 HTML 美化 v2' }),
    });
    assert.ok(!edited.isError);
    const afterEditCard = edited.structuredContent.cards.find((c) => c.id === cardId);
    assert.equal(afterEditCard.regexScripts[1].scriptName, '卡内 HTML 美化 v2');

    // Stale revision rejected
    const staleRes = await rpc('story_app_manage_regex', {
      scope: 'card',
      targetId: cardId,
      revision: 'stale-rev',
      action: 'toggle',
      index: 1,
      disabled: true,
    });
    assert.equal(staleRes.isError, true);

    // Single toggle via index + disabled
    const toggledOne = await rpc('story_app_manage_regex', {
      scope: 'preset',
      targetId: presetId,
      revision: edited.structuredContent.presets.find((p) => p.id === presetId).regexRevision,
      action: 'toggle',
      index: 0,
      disabled: true,
    });
    assert.ok(!toggledOne.isError);
    assert.equal(toggledOne.structuredContent.presets.find((p) => p.id === presetId).regexScripts[0].disabled, true);

    // Batch toggle ONLY card scope OFF -> skips section header, leaves global ON
    const batchCardOff = await rpc('story_app_batch_toggle_regex', {
      scope: 'card',
      targetId: cardId,
      disabled: true,
    });
    assert.ok(!batchCardOff.isError);
    const cardAfterBatch = batchCardOff.structuredContent.cards.find((c) => c.id === cardId);
    assert.equal(cardAfterBatch.regexScripts[0].disabled, false, 'Section header must be skipped');
    assert.equal(cardAfterBatch.regexScripts[1].disabled, true);
    assert.equal(cardAfterBatch.regexScripts[2].disabled, true);
    assert.equal(batchCardOff.structuredContent.globalRegexScripts[0].disabled, false);
    assert.equal(batchCardOff.structuredContent.htmlTemplatesHash, '', 'HTML template hash must clear when disabled');
    assert.notEqual(batchCardOff.structuredContent.displayRegexHash, initDisplayHash);

    // Batch toggle ALL ON -> restores global + preset + card non-section rules in one call
    const batchAllOn = await rpc('story_app_batch_toggle_regex', {
      scope: 'all',
      disabled: false,
    });
    assert.ok(!batchAllOn.isError);
    assert.equal(batchAllOn.structuredContent.globalRegexScripts[0].disabled, false);
    assert.equal(batchAllOn.structuredContent.presets.find((p) => p.id === presetId).regexScripts[0].disabled, false);
    assert.equal(batchAllOn.structuredContent.cards.find((c) => c.id === cardId).regexScripts[1].disabled, false);
    assert.equal(batchAllOn.structuredContent.cards.find((c) => c.id === cardId).regexScripts[2].disabled, false);
    assert.ok(batchAllOn.structuredContent.htmlTemplatesHash.length > 0);
  } finally {
    await daemon.stop();
    cleanup(root);
  }
});

test('MVU stat_data is strictly bound per character card and chat slot across switches, slots, greetings, rollbacks, startup healing, and reset', async () => {
  const root = makeTempDir('tavern-mvu-card-bind-test-');
  const dataDir = path.join(root, 'data');
  const daemon = await createModeCDaemon({
    dataDir,
    port: 0,
    token: 'mvu-bind-token',
    winBridgeExePath: path.join(root, 'missing-bridge.exe'),
  });
  const started = await daemon.start();
  try {
    const rpc = async (action, params = {}) => {
      const res = await fetch(`${started.url}/api/rpc`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer mvu-bind-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action, params }),
      });
      return res.json();
    };

    // 1. Import Card A (MVU) with embedded [InitVar] and alternate greeting containing <update>
    const cardARes = await rpc('story_app_import_card', {
      json: JSON.stringify({
        spec: 'chara_card_v2',
        data: {
          name: '测试MVU卡',
          description: 'MVU card',
          first_mes: '欢迎来到学院。',
          alternate_greetings: ["欢迎。<update>_.set('world.place', '图书馆');</update>"],
          character_book: {
            name: 'MVU内嵌书',
            entries: [
              {
                id: 1,
                keys: [],
                comment: '[InitVar]',
                enabled: false,
                content: '```json\n{ "hp": 100, "world": { "place": "学院" } }\n```',
              },
            ],
          },
        },
      }),
    });
    assert.ok(!cardARes.isError);
    const cardAId = cardARes.structuredContent.config.activeCardId;
    assert.equal(cardARes.structuredContent.statData.hp, 100);
    assert.equal(cardARes.structuredContent.statData.world.place, '学院');

    // 2. Greeting switch on 0-turn Card A re-initializes statData
    const greet1 = await rpc('story_app_select_greeting', { index: 1 });
    assert.ok(!greet1.isError);
    assert.equal(greet1.structuredContent.statData.world.place, '图书馆');
    const greet0 = await rpc('story_app_select_greeting', { index: 0 });
    assert.ok(!greet0.isError);
    assert.equal(greet0.structuredContent.statData.world.place, '学院');

    // 3. Persist a 0-turn helper edit on Card A
    const edit0 = await rpc('story_app_set_stat_data', {
      statData: { hp: 88, world: { place: '宿舍' } },
      expected: { cardId: cardAId, chatSlot: 'default', turnId: null, greetingIndex: 0 },
      receiptOnly: true,
    });
    assert.ok(!edit0.isError);
    assert.equal(edit0.structuredContent.statData.hp, 88);

    // 4. Import Card B (Non-MVU) -> statData must immediately become {} and prompt must not leak Card A
    const cardBRes = await rpc('story_app_import_card', {
      json: JSON.stringify({
        spec: 'chara_card_v2',
        data: {
          name: '普通无MVU卡',
          description: 'Plain card without MVU',
          first_mes: '你好，我是普通角色。',
        },
      }),
    });
    assert.ok(!cardBRes.isError);
    const cardBId = cardBRes.structuredContent.config.activeCardId;
    assert.deepEqual(cardBRes.structuredContent.statData, {});
    const promptB = daemon.tavern.prepareCompiledTurn({ userInput: '你好', turnNonce: 'tn_b1' }).promptText;
    assert.equal(promptB.includes('当前状态变量（MVU 快照）'), false);
    assert.equal(promptB.includes('宿舍'), false);

    // 5. Stale write carrying Card A's expected.cardId while Card B is active MUST be rejected
    const staleWrite = await rpc('story_app_set_stat_data', {
      statData: { hp: 1, world: { place: '污染' } },
      expected: { cardId: cardAId, chatSlot: 'default', turnId: null, greetingIndex: 0 },
      receiptOnly: true,
    });
    assert.equal(staleWrite.isError, true);
    const bootBAfterStale = await rpc('story_app_bootstrap', {});
    assert.deepEqual(bootBAfterStale.structuredContent.statData, {});

    // 6. Switch back to Card A -> 0-turn edit (hp: 88, place: '宿舍') is preserved
    const backToA0 = await rpc('story_app_update_config', { activeCardId: cardAId });
    assert.ok(!backToA0.isError);
    assert.equal(backToA0.structuredContent.statData.hp, 88);
    assert.equal(backToA0.structuredContent.statData.world.place, '宿舍');

    // 7. Commit Turn #1 on Card A updating hp -> 55
    const commitA1 = daemon.tavern.commitReply({
      userInput: '进入战斗',
      replyText: "你躲过了攻击。<update>_.set('hp', 55);</update>",
      turnNonce: 'tn_a1',
    });
    assert.equal(commitA1.ok, true);
    assert.equal(commitA1.statData.hp, 55);

    // 8. Switch Card A -> Card B ({}) -> Card A (55)
    const toB1 = await rpc('story_app_update_config', { activeCardId: cardBId });
    assert.deepEqual(toB1.structuredContent.statData, {});
    const toA1 = await rpc('story_app_update_config', { activeCardId: cardAId });
    assert.equal(toA1.structuredContent.statData.hp, 55);

    // 9. New chat slot resets to [InitVar]; switch back restores 55; delete removes new slot only
    const newSlotRes = await rpc('story_app_new_chat_slot', {});
    assert.ok(!newSlotRes.isError);
    const newSlotId = newSlotRes.structuredContent.activeChatSlot;
    assert.notEqual(newSlotId, 'default');
    assert.equal(newSlotRes.structuredContent.statData.hp, 100);
    assert.equal(newSlotRes.structuredContent.statData.world.place, '学院');

    const backDef = await rpc('story_app_switch_chat_slot', { slotId: 'default' });
    assert.equal(backDef.structuredContent.statData.hp, 55);

    await rpc('story_app_switch_chat_slot', { slotId: newSlotId });
    const delNew = await rpc('story_app_delete_chat_slot', { slotId: newSlotId });
    assert.ok(!delNew.isError);
    assert.equal(delNew.structuredContent.activeChatSlot, 'default');
    assert.equal(delNew.structuredContent.statData.hp, 55);
    assert.equal(
      delNew.structuredContent.chatSlots.some((s) => s.slotId === newSlotId),
      false,
    );

    // 10. Roll back Turn #1 on Card A -> resets back to [InitVar] (hp: 100)
    const rolledA = await rpc('story_app_rollback_turn', { keepCount: 0 });
    assert.ok(!rolledA.isError);
    assert.equal(rolledA.structuredContent.statData.hp, 100);
    assert.equal(rolledA.structuredContent.statData.world.place, '学院');

    // 11. Startup self-healing + story_app_reset_stat_data clearing pre-fix contaminated turn
    await rpc('story_app_update_config', { activeCardId: cardBId });
    const sessionPath = path.join(daemon.tavern.tavernDataDir, 'sessions', 'default.json');
    const staleSession = JSON.parse(fs.readFileSync(sessionPath, 'utf8'));
    staleSession.statData = { leaked: 1 };
    delete staleSession.statDataStoryKey;
    fs.writeFileSync(sessionPath, JSON.stringify(staleSession, null, 2), 'utf8');

    // Fresh adapter init() self-heals non-contaminated 0-turn Card B back to {}
    const freshAdapter = new TavernAdapter({ tavernDataDir: daemon.tavern.tavernDataDir });
    await freshAdapter.init();
    const healedBoot = freshAdapter.buildBootstrapPayload();
    assert.deepEqual(healedBoot.statData, {});

    // Now simulate a pre-fix contaminated Turn #1 on Card B
    const commitB1 = daemon.tavern.commitReply({
      userInput: '开局',
      replyText: '普通开局回复。',
      turnNonce: 'tn_b_contam',
    });
    assert.equal(commitB1.ok, true);
    const storyKeyB = daemon.tavern.getActiveStoryKey();
    const turnsB = daemon.tavern.storyLog.readTurns(storyKeyB);
    turnsB[0].statData = { leaked: 1 };
    daemon.tavern.storyLog.replaceTurns(storyKeyB, turnsB);
    const contamSession = daemon.tavern.storage.getSession('default');
    contamSession.statData = { leaked: 1 };
    daemon.tavern.storage.saveSession(contamSession);

    const resetB = await rpc('story_app_reset_stat_data', { mode: 'reinit' });
    assert.ok(!resetB.isError);
    assert.deepEqual(resetB.structuredContent.statData, {});

    // Switching Card B -> Card A -> Card B must NOT resurrect { leaked: 1 } (statDataReplaced: true)
    await rpc('story_app_update_config', { activeCardId: cardAId });
    const backToB = await rpc('story_app_update_config', { activeCardId: cardBId });
    assert.deepEqual(backToB.structuredContent.statData, {});
  } finally {
    await daemon.stop();
    cleanup(root);
  }
});

test('magnetic dock persists user-resized sidebarWidth across restarts and preserves live width on manual re-dock', async () => {
  const root = makeTempDir('tavern-dock-width-test-');
  const dataDir = path.join(root, 'data');
  const daemon = await createModeCDaemon({
    dataDir,
    port: 0,
    token: 'dock-width-token',
    winBridgeExePath: path.join(root, 'missing-bridge.exe'),
  });
  const started = await daemon.start();
  try {
    // 1. Emit dock-state with user-resized width -> persisted in stateMachine and survives reload
    daemon.bridge.emit('bridge_event', {
      event: 'dock-state',
      mode: 'dock',
      side: 'right',
      targetHwnd: 1234,
      sidebarWidth: 860,
    });
    assert.equal(daemon.stateMachine.state.dock.sidebarWidth, 860);

    const reloaded = new ModeCStateMachine({ dataDir });
    assert.equal(reloaded.state.dock.sidebarWidth, 860);

    // 2. Intercept bridge.dockControl to verify manual dock omits sidebarWidth (keeps live width)
    const calls = [];
    daemon.bridge.dockControl = async (opts) => {
      calls.push(opts);
      return { ok: true };
    };

    const dockPost = async (body) => {
      const res = await fetch(`${started.url}/api/mode-c/dock`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer dock-width-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
      return res.json();
    };

    await dockPost({ action: 'dock', targetHwnd: 1234, companionHwnd: 5678 });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].sidebarWidth, undefined);

    // 3. Startup auto-dock with useSavedWidth: true forwards persisted sidebarWidth
    await dockPost({ action: 'dock', targetHwnd: 1234, companionHwnd: 5678, useSavedWidth: true });
    assert.equal(calls.length, 2);
    assert.equal(calls[1].sidebarWidth, 860);

    // 4. BridgeClient.dockControl forwards sidebarWidth when provided and omits it when absent
    const client = new BridgeClient({ exePath: path.join(root, 'missing-bridge.exe') });
    const sent = [];
    client.listWindows = async () => ({
      ok: true,
      windows: [
        { hwnd: 5678, processName: 'chrome', className: 'Chrome_WidgetWin_1', title: 'NekoPaper', isLikelyMainGemini: false },
      ],
    });
    client.sendCommand = async (cmd, params) => {
      sent.push({ cmd, params });
      return { ok: true };
    };

    await client.dockControl({ action: 'dock', targetHwnd: 1234, companionHwnd: 5678, side: 'right', sidebarWidth: 860 });
    await client.dockControl({ action: 'dock', targetHwnd: 1234, companionHwnd: 5678, side: 'right' });
    assert.equal(sent.length, 2);
    assert.equal(sent[0].cmd, 'dock');
    assert.equal(sent[0].params.sidebarWidth, 860);
    assert.equal(Object.prototype.hasOwnProperty.call(sent[1].params, 'sidebarWidth'), false);
  } finally {
    await daemon.stop();
    cleanup(root);
  }
});

test('sessionState (基础状态栏) is strictly bound per card/slot, captures same-turn summary, self-heals stale statsSnapshot.summary, and supports reset', async () => {
  const root = makeTempDir('tavern-session-state-bind-test-');
  const dataDir = path.join(root, 'data');
  const daemon = await createModeCDaemon({
    dataDir,
    port: 0,
    token: 'session-state-token',
    winBridgeExePath: path.join(root, 'missing-bridge.exe'),
  });
  const started = await daemon.start();
  try {
    const rpc = async (action, params = {}) => {
      const res = await fetch(`${started.url}/api/rpc`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer session-state-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action, params }),
      });
      return res.json();
    };

    const cardARes = await rpc('story_app_import_card', {
      json: JSON.stringify({
        spec: 'chara_card_v2',
        data: { name: '状态测试卡A', description: 'A', first_mes: 'A开场' },
      }),
    });
    const cardAId = cardARes.structuredContent.config.activeCardId;

    // 1. Commit Turn #1 on Card A with <memory_summary> -> same-turn snapshot captures summary (no 1-turn lag)
    const commitA1 = daemon.tavern.commitReply({
      userInput: '推进剧情',
      replyText: '正文内容A。<memory_summary>A卡第一楼摘要</memory_summary>',
      turnNonce: 'tn_ss_a1',
    });
    assert.equal(commitA1.ok, true);
    assert.equal(commitA1.turn.statsSnapshot.summary, 'A卡第一楼摘要');
    const bootA1 = await rpc('story_app_bootstrap', {});
    assert.equal(bootA1.structuredContent.sessionState.summary, 'A卡第一楼摘要');

    // 2. Import Card B (0 turns) -> sessionState.summary clears to ''
    const cardBRes = await rpc('story_app_import_card', {
      json: JSON.stringify({
        spec: 'chara_card_v2',
        data: { name: '状态测试卡B', description: 'B', first_mes: 'B开场' },
      }),
    });
    const cardBId = cardBRes.structuredContent.config.activeCardId;
    assert.equal(cardBRes.structuredContent.sessionState.summary, '');

    // 3. Switch back to Card A -> restores 'A卡第一楼摘要'
    const backA = await rpc('story_app_update_config', { activeCardId: cardAId });
    assert.equal(backA.structuredContent.sessionState.summary, 'A卡第一楼摘要');

    // 4. Editing Turn #1 summary immediately updates sessionState.summary
    const edited = await rpc('story_app_edit_turn_summary', {
      turnId: commitA1.turn.turnId,
      summary: 'A卡第一楼摘要（已编辑）',
    });
    assert.ok(!edited.isError);
    assert.equal(edited.structuredContent.sessionState.summary, 'A卡第一楼摘要（已编辑）');

    // 5. Simulate pre-fix contamination on Card B: Turn #1 has no memorySummary, but statsSnapshot has leaked fields
    await rpc('story_app_update_config', { activeCardId: cardBId });
    const commitB1 = daemon.tavern.commitReply({
      userInput: 'B开局',
      replyText: 'B卡正文，不含摘要标签。',
      turnNonce: 'tn_ss_b1',
    });
    assert.equal(commitB1.ok, true);

    const storyKeyB = daemon.tavern.getActiveStoryKey();
    const turnsB = daemon.tavern.storyLog.readTurns(storyKeyB);
    turnsB[0].statsSnapshot = { location: '污染地点', summary: '来自A卡的串台摘要' };
    daemon.tavern.storyLog.replaceTurns(storyKeyB, turnsB);

    const sessionPath = path.join(daemon.tavern.tavernDataDir, 'sessions', 'default.json');
    const rawSession = JSON.parse(fs.readFileSync(sessionPath, 'utf8'));
    rawSession.statDataStoryKey = storyKeyB;
    rawSession.state = { ...(rawSession.state || {}), location: '污染地点', summary: '来自A卡的串台摘要' };
    delete rawSession.sessionStateBoundVersion;
    fs.writeFileSync(sessionPath, JSON.stringify(rawSession, null, 2), 'utf8');

    // Fresh adapter init() scrubs leaked summary automatically
    const freshAdapter = new TavernAdapter({ tavernDataDir: daemon.tavern.tavernDataDir });
    await freshAdapter.init();
    const healedB = freshAdapter.buildBootstrapPayload();
    assert.equal(healedB.sessionState.summary, '');

    // Reset basic state clears contaminated location and prevents resurrection across switches
    const resetB = await rpc('story_app_reset_session_state', {});
    assert.ok(!resetB.isError);
    assert.equal(resetB.structuredContent.sessionState.location, '');
    assert.equal(resetB.structuredContent.sessionState.summary, '');
    assert.equal(resetB.structuredContent.storyTurns[0].narrative, 'B卡正文，不含摘要标签。');

    await rpc('story_app_update_config', { activeCardId: cardAId });
    const backB = await rpc('story_app_update_config', { activeCardId: cardBId });
    assert.equal(backB.structuredContent.sessionState.location, '');
    assert.equal(backB.structuredContent.sessionState.summary, '');
    assert.equal(backB.structuredContent.storyTurns[0].narrative, 'B卡正文，不含摘要标签。');
  } finally {
    await daemon.stop();
    cleanup(root);
  }
});

test('mobile push notifier supports Bark/ntfy/webhook, privacy mode, triggerScope, deduplication, and never leaks E2EE hash', async () => {
  // 1. Authenticated mobile companion can configure push alerts, while companion server/secret actions stay blocked
  assert.equal(BLOCKED_COMPANION_ACTIONS.has('story_app_get_mobile_push'), false);
  assert.equal(BLOCKED_COMPANION_ACTIONS.has('story_app_update_mobile_push'), false);
  assert.equal(BLOCKED_COMPANION_ACTIONS.has('story_app_test_mobile_push'), false);
  assert.equal(BLOCKED_COMPANION_ACTIONS.has('story_app_update_companion_web'), true);
  assert.equal(BLOCKED_COMPANION_ACTIONS.has('story_app_rotate_companion_secret'), true);

  // 2. Bark URL normalization & safe return URL hash stripping
  assert.equal(
    normalizeBarkEndpointUrl('https://api.day.app/myKey/这里改成你自己的推送内容/'),
    'https://api.day.app/myKey',
  );
  assert.equal(
    resolveSafeReturnUrl({ lanUrls: ['http://10.0.0.5:19877/#k=SECRET'], pairUrl: 'http://10.0.0.5:19877/#k=SECRET' }, ''),
    'http://10.0.0.5:19877/',
  );
  assert.equal(
    resolveSafeReturnUrl(
      {
        lastClientUrl: 'http://192.168.10.22:19877/#k=SECRET',
        lanUrls: ['http://10.0.0.5:19877/'],
      },
      '',
    ),
    'http://192.168.10.22:19877/',
  );
  assert.equal(
    resolveSafeReturnUrl(
      {
        lastClientUrl: 'http://192.168.10.22:19877/',
        lanUrls: ['http://10.0.0.5:19877/'],
      },
      'https://custom.example.com/#k=SECRET',
    ),
    'https://custom.example.com/',
  );
  assert.ok(encodeRfc2047Header('NekoPaper · 测试角色').startsWith('=?UTF-8?B?'));

  // 3. Spin up local mock receiver (zero external network traffic)
  const received = [];
  const mockServer = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      received.push({ method: req.method, url: req.url, headers: req.headers, body });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"code":200}');
    });
  });
  await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
  const mockPort = mockServer.address().port;

  const root = makeTempDir('tavern-mobile-push-test-');
  const dataDir = path.join(root, 'data');
  const daemon = await createModeCDaemon({
    dataDir,
    port: 0,
    token: 'push-test-token',
    winBridgeExePath: path.join(root, 'missing-bridge.exe'),
  });
  const started = await daemon.start();
  try {
    const rpc = async (action, params = {}) => {
      const res = await fetch(`${started.url}/api/rpc`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer push-test-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action, params }),
      });
      return res.json();
    };

    // Save Bark config with placeholder tail -> auto-normalized & persisted
    const saveBark = await rpc('story_app_update_mobile_push', {
      enabled: true,
      provider: 'bark',
      endpointUrl: `http://127.0.0.1:${mockPort}/myKey/这里改成你自己的推送内容`,
      triggerScope: 'companion',
      privacyMode: true,
      clickUrlOverride: 'http://10.0.0.8:19877/#k=NEVER_LEAK',
    });
    assert.ok(!saveBark.isError);
    assert.equal(saveBark.structuredContent.config.endpointUrl, `http://127.0.0.1:${mockPort}/myKey`);
    assert.equal(saveBark.structuredContent.config.clickUrlOverride, 'http://10.0.0.8:19877/');

    // Reload notifier from disk to verify persistence
    const reloaded = new MobileNotifier({ dataDir });
    assert.equal(reloaded.getConfig().endpointUrl, `http://127.0.0.1:${mockPort}/myKey`);
    assert.equal(reloaded.getConfig().enabled, true);

    // Send test notification
    const testBark = await rpc('story_app_test_mobile_push', {});
    assert.ok(!testBark.isError);
    assert.equal(received.length, 1);
    assert.equal(received[0].url, '/myKey');
    const barkJson = JSON.parse(received[0].body);
    assert.equal(barkJson.group, 'NekoPaper');
    assert.equal(barkJson.level, 'timeSensitive');
    assert.equal(barkJson.url, 'http://10.0.0.8:19877/');
    assert.equal(barkJson.url.includes('#k='), false);

    // triggerScope: 'companion' skips desktop turn ('send') and fires for 'companion'
    const desktopSkip = await daemon.notifier.notifyTurnCompleted({
      turnNonce: 'tn_desk_1',
      trigger: 'send',
      cardName: '测试角色',
      floorIndex: 1,
      narrative: '秘密剧情正文',
    });
    assert.equal(desktopSkip.skipped, true);
    assert.equal(received.length, 1);

    const mobileOk = await daemon.notifier.notifyTurnCompleted({
      turnNonce: 'tn_mob_1',
      trigger: 'companion',
      cardName: '测试角色',
      floorIndex: 2,
      narrative: '秘密剧情正文',
    });
    assert.equal(mobileOk.ok, true);
    assert.equal(received.length, 2);
    const mobJson = JSON.parse(received[1].body);
    assert.equal(mobJson.body.includes('秘密剧情正文'), false);
    assert.equal(mobJson.body.includes('#2'), true);

    // Deduplicate same turnNonce
    const mobileDup = await daemon.notifier.notifyTurnCompleted({
      turnNonce: 'tn_mob_1',
      trigger: 'companion',
      cardName: '测试角色',
      floorIndex: 2,
      narrative: '秘密剧情正文',
    });
    assert.equal(mobileDup.duplicate, true);
    assert.equal(received.length, 2);

    // Non-privacy mode includes sanitized excerpt
    daemon.notifier.updateConfig({ privacyMode: false, triggerScope: 'all' });
    await daemon.notifier.notifyTurnCompleted({
      turnNonce: 'tn_all_1',
      trigger: 'send',
      cardName: '测试角色',
      floorIndex: 3,
      narrative: '<think>思考</think>雨夜推开了木门。<memory_summary>摘要</memory_summary>',
    });
    const nonPriv = JSON.parse(received[2].body);
    assert.equal(nonPriv.body.includes('雨夜推开了木门'), true);
    assert.equal(nonPriv.body.includes('思考'), false);

    // ntfy encodes Chinese title with RFC 2047 and passes Bearer + Click
    daemon.notifier.updateConfig({
      provider: 'ntfy',
      endpointUrl: `http://127.0.0.1:${mockPort}/my-topic`,
      authToken: 'secret-ntfy-tok',
      privacyMode: true,
    });
    const ntfyRes = await daemon.notifier.notifyTurnCompleted({
      turnNonce: 'tn_ntfy_1',
      trigger: 'companion',
      cardName: '中文角色',
      floorIndex: 4,
      narrative: '正文',
    });
    assert.equal(ntfyRes.ok, true);
    const getNtfy = await rpc('story_app_get_mobile_push', {});
    assert.equal(getNtfy.structuredContent.config.hasAuthToken, true);
    assert.equal(Object.prototype.hasOwnProperty.call(getNtfy.structuredContent.config, 'authToken'), false);
    assert.equal(received[3].url, '/my-topic');
    assert.ok(received[3].headers.title.startsWith('=?UTF-8?B?'));
    assert.equal(received[3].headers.authorization, 'Bearer secret-ntfy-tok');
    assert.equal(received[3].headers.click, 'http://10.0.0.8:19877/');

    // webhook sends structured JSON payload
    daemon.notifier.updateConfig({
      provider: 'webhook',
      endpointUrl: `http://127.0.0.1:${mockPort}/hook`,
    });
    const hookRes = await daemon.notifier.notifyTurnCompleted({
      turnNonce: 'tn_hook_1',
      trigger: 'companion',
      cardName: '测试角色',
      floorIndex: 5,
      narrative: '正文',
    });
    assert.equal(hookRes.ok, true);
    const hookJson = JSON.parse(received[4].body);
    assert.equal(hookJson.event, 'turn_completed');
    assert.equal(hookJson.floorIndex, 5);
    assert.equal(hookJson.app, 'NekoPaper');
    assert.ok(hookJson.text && hookJson.content);
  } finally {
    await daemon.stop();
    await new Promise((resolve) => mockServer.close(resolve));
    cleanup(root);
  }
});
