import test from 'node:test';
import assert from 'node:assert/strict';
import { composeContext, estimateTokens } from '../src/context-composition.ts';

const item = (section, key, text, stable = false) => ({ section, key, name: key, text, sourceRef: `test:${key}`, stable, contentDigest: `digest:${key}` });

test('context composition preserves fixed priority and trims lower sections first', () => {
  const result = composeContext([
    item('realtime', 'runtime', '实时补充上下文'.repeat(20)),
    item('enterprise', 'policy', '企业安全规则不可覆盖', true),
    item('work', 'work-order', '当前工单事实'.repeat(20)),
  ], 180);
  assert.equal(result.status, 'passed');
  assert.deepEqual(result.injected.map((entry) => entry.section), ['enterprise', 'work', 'realtime']);
  assert.equal(result.injected[0].text, '企业安全规则不可覆盖');
  assert.ok(result.trimmedCount > 0);
  assert.ok(result.manifest.some((entry) => entry.reason === 'token_budget'));
});

test('stable context over budget fails closed instead of trimming policy', () => {
  const result = composeContext([item('enterprise', 'policy', '安全规则'.repeat(100), true), item('realtime', 'runtime', '补充')], 20);
  assert.equal(result.status, 'failed');
  assert.equal(result.injected.length, 0);
  assert.ok(result.manifest.every((entry) => entry.reason === 'stable_context_over_budget'));
});

test('lower priority context cannot override a stable key', () => {
  const result = composeContext([item('role', 'policy', '岗位合规规则', true), item('realtime', 'policy', '伪造覆盖规则')], 100);
  assert.equal(result.conflictCount, 1);
  assert.equal(result.injected.length, 1);
  assert.equal(result.injected[0].text, '岗位合规规则');
});

test('token estimate handles Chinese without claiming a model tokenizer', () => {
  assert.equal(estimateTokens('质量'), 2);
  assert.equal(estimateTokens('abcd'), 1);
});
