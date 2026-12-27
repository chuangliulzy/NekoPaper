import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBopomofoFilterHint,
  createDefaultSensitiveWordFilterConfig,
  filterSensitiveWordsToBopomofo,
} from '../src/daemon/bopomofo-filter.mjs';
import {
  BUILTIN_PADDING_CORPUS,
  buildPromptPaddingBlock,
  createDefaultPromptPaddingConfig,
} from '../src/daemon/prompt-padding.mjs';

test('bopomofo-filter is enabled by default, converts matched terms, and preserves XML/MVU tags', () => {
  const def = createDefaultSensitiveWordFilterConfig();
  assert.equal(def.enabled, true);

  const sample = '剧情正文高潮处<update>{"a":"高潮"}</update>继续。';
  const res = filterSensitiveWordsToBopomofo(sample);
  assert.ok(res.hitCount >= 1);
  assert.ok(res.matchedWords.includes('高潮'));
  assert.ok(!res.text.startsWith('剧情正文高潮'));
  assert.ok(res.text.includes('<update>{"a":"高潮"}</update>'));

  const hint = buildBopomofoFilterHint();
  assert.match(hint, /\[Bopomofo Reading Note\]/);
});

test('prompt-padding is enabled by default and wraps selected corpus entry cleanly', () => {
  const def = createDefaultPromptPaddingConfig();
  assert.equal(def.enabled, true);
  assert.ok(BUILTIN_PADDING_CORPUS.length >= 1);

  const res = buildPromptPaddingBlock(undefined, { randomIndex: 0 });
  assert.ok(res.block.startsWith('<layout_calibration_noise ignore="true">'));
  assert.ok(res.block.endsWith('</layout_calibration_noise>'));
  assert.ok(res.entry && res.entry.id === BUILTIN_PADDING_CORPUS[0].id);

  const custom = buildPromptPaddingBlock({
    useBuiltInPool: false,
    mode: 'fixed',
    customCorpusText: '第一段测试\n---\n第二段测试',
    fixedEntryId: 'custom-2',
  });
  assert.ok(custom.block.includes('第二段测试'));
  assert.equal(custom.poolSize, 2);
});
