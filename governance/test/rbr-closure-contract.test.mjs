// EAAGP-002 B 阶段：C-06／AST 闭包 **E0 契约测试**（DESIGN-E0，不是 E1，不是生产冻结）。
//
// 覆盖：
//   1. 文档 §5.4 的可复算向量（dependencyDigest／closureSnapshotId／closureDigest）逐位一致；
//   2. mock 闭包字段集、确定性、D-S0-03 版本 ID 形态；
//   3. 消费端失败关闭规则（partial／truncated／deprecated／不兼容／DENY／digest 不符／未知 schema）；
//   4. 附录 A 消费映射（nodes→assets）且**不产生** packageDigest／frozen／frozenPayload；
//   5. canonical JSON 的 Unicode code point key 排序。
//
// 明确不做：不连数据库、不创建闭包快照、不调用 resolveRoleClosure、不冻结 RolePackage。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  ALGORITHM_VERSION,
  CLOSURE_SCHEMA_VERSION,
  DOCUMENTED_VECTOR,
  MOCK_CLOSURE_MARKER,
  MOCK_VERSION_IDS,
  buildDocumentedVectorSnapshot,
  buildMockClosure,
  canonicalizeJson,
  closureDigestOf,
  closureFreezeBlockers,
  closureSnapshotIdOf,
  dependencyDigestOf,
  evaluationDigestOf,
  projectConsumerBindings,
  ROLE_PACKAGE_FREEZE_FIELDS,
} from './fixtures/rbr-mock-closure.mjs';

const C06_CONSUMER_FIELDS = [
  'closureSnapshotId', 'closureSchemaVersion', 'resolvedAt', 'dependencyDigest', 'ownerVersionId',
  'closureDigest', 'nodes', 'edges', 'knowledgeSnapshots', 'compatibilityResults', 'aclDecisions',
  'evaluationEvidence', 'algorithmVersion', 'partial', 'truncated', 'consumeDecisions', 'allowed',
];

test('E0 documented vector: dependencyDigest / closureSnapshotId / closureDigest are reproducible', () => {
  const snapshot = buildDocumentedVectorSnapshot();
  assert.equal(dependencyDigestOf(snapshot), DOCUMENTED_VECTOR.dependencyDigest);
  assert.equal(closureSnapshotIdOf(DOCUMENTED_VECTOR.dependencyDigest), DOCUMENTED_VECTOR.closureSnapshotId);
  assert.equal(closureDigestOf(snapshot), DOCUMENTED_VECTOR.closureDigest);
  // 向量只证明 canonical/排序/截断；不证明真实 AST 生产端。
  assert.equal(closureFreezeBlockers(snapshot).includes('CLOSURE_DIGEST_MISMATCH'), false);
});

test('E0 mock closure: required C-06 consumer fields, determinism and D-S0-03 versionId form', () => {
  const snapshot = buildMockClosure();
  for (const field of C06_CONSUMER_FIELDS) {
    assert.ok(Object.hasOwn(snapshot, field), `missing C-06 field ${field}`);
  }
  assert.equal(snapshot.closureSchemaVersion, CLOSURE_SCHEMA_VERSION);
  assert.equal(snapshot.algorithmVersion, ALGORITHM_VERSION);
  assert.equal(snapshot.partial, false);
  assert.equal(snapshot.truncated, false);
  assert.equal(snapshot.mockMarker, MOCK_CLOSURE_MARKER);
  assert.equal(snapshot.allowed, true);
  assert.match(snapshot.dependencyDigest, /^sha256:[0-9a-f]{64}$/);
  assert.match(snapshot.closureSnapshotId, /^dcs_[0-9a-f]{16}$/);
  assert.deepEqual(closureFreezeBlockers(snapshot), []);

  // 确定性：同输入两次构造 digest 完全一致。
  assert.equal(buildMockClosure().dependencyDigest, snapshot.dependencyDigest);
  assert.equal(buildMockClosure().closureSnapshotId, snapshot.closureSnapshotId);

  // D-S0-03：versionId = `${assetId}@${version}`（不是契约示例的 av_*）。
  const versionIds = snapshot.nodes.map((node) => node.versionId);
  assert.deepEqual([...versionIds].sort(), [...MOCK_VERSION_IDS].sort());
  for (const versionId of versionIds) assert.match(versionId, /^[^@\s]+@[^@\s]+$/);
  assert.equal(snapshot.ownerVersionId, 'asset_skill_rca_01@3.0.0');
});

test('E0 consumer failure-close rules block partial/truncated/deprecated/incompatible/DENY/digest tamper', () => {
  const base = buildMockClosure();
  const cases = [
    ['partial', { partial: true }, 'CLOSURE_INCOMPLETE'],
    ['truncated', { truncated: true }, 'CLOSURE_INCOMPLETE'],
    ['unknown closure version', { closureSchemaVersion: 'closure-v2' }, 'CLOSURE_SCHEMA_UNSUPPORTED'],
    ['unknown algorithm version', { algorithmVersion: 'closure-v2' }, 'CLOSURE_ALGORITHM_UNSUPPORTED'],
    ['incompatible dependency', {
      compatibilityResults: [{ subjectVersionId: 'asset_tool_qms_01@2.1.0', validationId: 'sval_bad', result: 'incompatible', validatorVersion: 'v1' }],
    }, 'INCOMPATIBLE_RUNTIME'],
    ['unknown compatibility', {
      compatibilityResults: [{ subjectVersionId: 'asset_tool_qms_01@2.1.0', validationId: 'sval_unknown', result: 'unknown', validatorVersion: 'v1' }],
    }, 'INCOMPATIBLE_RUNTIME'],
    ['consume DENY', {
      consumeDecisions: base.consumeDecisions.map((decision, index) => index === 0 ? { ...decision, effect: 'DENY' } : decision),
    }, 'ASSET_CONSUME_DENIED'],
    ['read DENY', {
      aclDecisions: base.aclDecisions.map((decision, index) => index === 2 ? { ...decision, effect: 'DENY' } : decision),
    }, 'DEPENDENCY_NOT_CLOSED'],
    ['deprecated node', {
      nodes: base.nodes.map((node, index) => index === 3 ? { ...node, lifecycleStatus: 'DEPRECATED' } : node),
    }, 'DEPRECATED_VERSION'],
  ];
  for (const [label, overrides, expected] of cases) {
    const snapshot = buildMockClosure(overrides);
    // 多数 overrides 会改变 digest；重建 digest 以只检验业务规则本身。
    snapshot.dependencyDigest = dependencyDigestOf(snapshot);
    snapshot.closureSnapshotId = closureSnapshotIdOf(snapshot.dependencyDigest);
    snapshot.closureDigest = closureDigestOf(snapshot);
    assert.ok(closureFreezeBlockers(snapshot).includes(expected), `${label} should be blocked by ${expected}`);
  }

  // digest 篡改（不重算）必须失败关闭。
  const tampered = buildMockClosure();
  tampered.dependencyDigest = 'sha256:' + '0'.repeat(64);
  assert.ok(closureFreezeBlockers(tampered).includes('CLOSURE_DIGEST_MISMATCH'));
  assert.ok(closureFreezeBlockers(tampered).includes('CLOSURE_SNAPSHOT_ID_MISMATCH'));

  // consume decision 缺失也必须失败关闭。
  assert.ok(closureFreezeBlockers(buildMockClosure({ consumeDecisions: [] })).includes('CONSUME_DECISION_MISSING'));
});

test('E0 D-S0-05: evaluation evidence has an independent digest and invalid evidence blocks freeze', () => {
  const snapshot = buildMockClosure();
  assert.match(snapshot.evaluationDigest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(evaluationDigestOf(snapshot), snapshot.evaluationDigest);
  assert.equal(evaluationDigestOf(buildMockClosure()), snapshot.evaluationDigest);

  const invalidEvidence = buildMockClosure({
    evaluationEvidence: [{ versionId: 'asset_skill_rca_01@3.0.0', evaluationId: 'eval_bad', status: 'INVALID', digest: 'sha256:' + '0'.repeat(64) }],
  });
  assert.ok(closureFreezeBlockers(invalidEvidence).includes('EVALUATION_INVALID'));

  const tamperedDigest = buildMockClosure();
  tamperedDigest.evaluationDigest = 'sha256:' + '1'.repeat(64);
  assert.ok(closureFreezeBlockers(tamperedDigest).includes('EVALUATION_DIGEST_MISMATCH'));
});

test('E0 appendix A projection: nodes→assets, usageType/sequence from RoleDefinition only, no freeze fields', () => {
  const snapshot = buildMockClosure();
  const assetRequirements = [
    { requirementKey: 'in', assetVersionId: 'asset_input_schema_01@1.0.0', usageType: 'inputSchema', required: true, sequence: 1 },
    { requirementKey: 'out', assetVersionId: 'asset_output_schema_01@1.0.0', usageType: 'outputSchema', required: true, sequence: 2 },
    { requirementKey: 'tool', assetVersionId: 'asset_tool_qms_01@2.1.0', usageType: 'tools', required: true, sequence: 3 },
    { requirementKey: 'skill', assetVersionId: 'asset_skill_rca_01@3.0.0', usageType: 'skills', required: true, sequence: 0 },
  ];
  const binding = projectConsumerBindings(snapshot, assetRequirements);
  assert.equal(binding.dependencyClosureSnapshotId, snapshot.closureSnapshotId);
  assert.equal(binding.dependencyDigest, snapshot.dependencyDigest);
  assert.equal(binding.closureSchemaVersion, CLOSURE_SCHEMA_VERSION);
  assert.equal(binding.assets.length, snapshot.nodes.length);
  const byId = new Map(binding.assets.map((asset) => [asset.assetVersionId, asset]));
  assert.deepEqual(byId.get('asset_input_schema_01@1.0.0'), {
    assetVersionId: 'asset_input_schema_01@1.0.0',
    contentDigest: snapshot.nodes.find((node) => node.versionId === 'asset_input_schema_01@1.0.0').contentDigest,
    usageType: 'inputSchema',
    sequence: 1,
  });
  // 未在 RoleDefinition assetRequirements 中声明的节点不得由请求体补 usageType/sequence。
  assert.equal(byId.get('asset_context_sop_01@1.2.0').usageType, null);
  assert.equal(byId.get('asset_context_sop_01@1.2.0').sequence, null);
  assert.deepEqual(binding.knowledgeSnapshots, snapshot.knowledgeSnapshots);

  for (const field of ROLE_PACKAGE_FREEZE_FIELDS) {
    assert.equal(Object.hasOwn(binding, field), false, `B-stage projection must not contain ${field}`);
  }
  assert.deepEqual(Object.keys(binding).sort(), [
    'assets', 'closureSchemaVersion', 'dependencyClosureSnapshotId', 'dependencyDigest', 'knowledgeSnapshots',
  ]);
});

test('E0 canonical JSON: UTF-8 object keys sort by Unicode code point, arrays keep order', () => {
  assert.equal(canonicalizeJson({ b: 1, a: 2 }), '{"a":2,"b":1}');
  assert.equal(canonicalizeJson({ z: { b: 1, a: [3, 2, 1] }, a: null }), '{"a":null,"z":{"a":[3,2,1],"b":1}}');
  // U+FFFF (65535) < U+1F600 (128512) by code point；UTF-16 code-unit 排序会得到相反顺序。
  const astral = '\u{1F600}';
  const bmp = '\uFFFF';
  assert.equal(canonicalizeJson({ [astral]: 1, [bmp]: 2 }), `{${JSON.stringify(bmp)}:2,${JSON.stringify(astral)}:1}`);
  assert.throws(() => canonicalizeJson({ bad: Number.NaN }), /non-finite/);
});

test('E0 mock closure stays test-only: production module does not import or call the closure producer', () => {
  const source = readFileSync(new URL('../src/role-definitions.ts', import.meta.url), 'utf8');
  assert.equal(/from\s+['"][^'"]*mock-closure/.test(source), false, 'production module must not import the mock closure fixture');
  assert.equal(/resolveRoleClosure\s*\(/.test(source), false, 'B phase must not call resolveRoleClosure');
  assert.equal(/batch-consume-check/.test(source), false, 'B phase must not call the AST closure endpoint');
  assert.equal(/frozen_payload|package_digest|closure_snapshot/i.test(source), false, 'B phase must not persist closure/freeze columns');
});
