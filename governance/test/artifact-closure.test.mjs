// E3-7 #2：结构化资产闭包（纯函数）。
// 目标：闭包必须固定「精确版本 + 摘要 + 资产评估 id」，并校验「声明数量 == 引用行数」。
// 背景：旧实现只存 {id, passed}，无法证明「被引用的资产确实过评、且与声明一致」。
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAssetEvaluationClosure, declaredAssetTotal } from '../src/asset-production.ts';

const DIGEST = `sha256:${'a'.repeat(64)}`;
const ref = (overrides = {}) => ({
  assetVersionId: 'av.1',
  usageType: 'skills',
  assetId: 'skill.x',
  version: '1.0.0',
  contentDigest: DIGEST,
  evalStatus: 'passed',
  evaluationId: 'aer.1',
  ...overrides,
});
const build = (refs = [ref()], declaredTotal = refs.length) => buildAssetEvaluationClosure({
  declaredTotal,
  artifactDigest: DIGEST,
  evaluatedAt: '2026-11-23T00:00:00.000Z',
  refs,
});

test('闭包：声明与引用一致且资产过评 → passed，且逐项含版本/摘要/评估 id', () => {
  const { closure, failures } = build();
  assert.equal(failures.length, 0);
  assert.equal(closure.status, 'passed');
  assert.equal(closure.passed, true);
  assert.equal(closure.declaredTotal, 1);
  assert.equal(closure.referencedTotal, 1);
  const [asset] = closure.assets;
  assert.equal(asset.assetVersionId, 'av.1');
  assert.equal(asset.version, '1.0.0');
  assert.equal(asset.contentDigest, DIGEST);
  assert.equal(asset.evaluationId, 'aer.1');
  assert.equal(asset.evaluationStatus, 'passed');
});

test('闭包：资产未过评 → failed + CLOSURE_ASSET_EVALUATION_MISSING', () => {
  const { closure, failures } = build([ref({ evalStatus: 'unevaluated', evaluationId: null })]);
  assert.deepEqual(failures, ['CLOSURE_ASSET_EVALUATION_MISSING']);
  assert.equal(closure.status, 'failed');
  assert.equal(closure.passed, false);
});

test('闭包：缺版本或摘要 → CLOSURE_ASSET_UNRESOLVED', () => {
  const { failures } = build([ref({ version: null, contentDigest: null })]);
  assert.ok(failures.includes('CLOSURE_ASSET_UNRESOLVED'));
});

test('闭包：声明资产数 ≠ 引用行数（少引用）→ CLOSURE_DECLARED_ASSETS_MISMATCH', () => {
  const { closure, failures } = build([ref()], 3);
  assert.deepEqual(failures, ['CLOSURE_DECLARED_ASSETS_MISMATCH']);
  assert.equal(closure.declaredTotal, 3);
  assert.equal(closure.referencedTotal, 1);
  assert.equal(closure.status, 'failed');
});

test('闭包：无资产岗位（声明 0 / 引用 0）→ passed 且 assets 为空（合法，不算缺陷）', () => {
  const { closure, failures } = build([], 0);
  assert.deepEqual(failures, []);
  assert.equal(closure.status, 'passed');
  assert.deepEqual(closure.assets, []);
});

test('闭包：多个失败原因去重后一并返回', () => {
  const { failures } = build([
    ref({ evalStatus: 'failed', evaluationId: null }),
    ref({ assetVersionId: 'av.2', version: null, contentDigest: null }),
  ], 5);
  assert.equal(new Set(failures).size, failures.length, 'failures 必须去重');
  assert.ok(failures.includes('CLOSURE_ASSET_EVALUATION_MISSING'));
  assert.ok(failures.includes('CLOSURE_ASSET_UNRESOLVED'));
  assert.ok(failures.includes('CLOSURE_DECLARED_ASSETS_MISMATCH'));
});

test('declaredAssetTotal：只统计四个已知数组，忽略多余字段与非法值', () => {
  assert.equal(declaredAssetTotal({ skills: [1], tools: [1, 2], contexts: [], knowledge: [1] }), 4);
  assert.equal(declaredAssetTotal({}), 0);
  assert.equal(declaredAssetTotal(null), 0);
  assert.equal(declaredAssetTotal({ skills: 'not-an-array', extra: [1, 2, 3] }), 0);
});
