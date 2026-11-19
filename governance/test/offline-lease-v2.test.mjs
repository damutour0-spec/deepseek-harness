// EAAGP-003 S5：离线租约 lease-v2（Ed25519 / 绑定 / 配额 / epoch）与 LeaseUsage 对账。
// 覆盖：
//   1) 签发：完整绑定、显式 dataScope、quota=maxRuns、usedRuns=0、ed25519 签名；
//   2) R3 永不离线：riskCeiling=R3 与 R3 动作都被拒绝；通配 action/scope、未注册动作、超 TTL 拒绝；
//   3) 校验：签名／可信 keyId／时钟窗口／TTL／绑定／动作风险／撤销 epoch；
//   4) 使用：sequence 连续、nonce／execution 去重不重复扣减、缺口与超配额显式失败、quarantine 阻断；
//   5) 对账：缺口／重复／超配额清单与 nextSequence；状态可序列化（节点重启后不丢）。
// 纯逻辑测试，不连真实 PostgreSQL。
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LEASE_DEFAULT_MAX_TTL_SECONDS, LeaseError, consumeLeaseUsage, emptyUsageState, generateLeaseKeyPair,
  issueOfflineLease, leaseUsageView, quarantineUsageState, reconcileLeaseUsages, verifyOfflineLease,
} from '../src/offline-lease.ts';

const KEYS = generateLeaseKeyPair();
const OTHER = generateLeaseKeyPair();
const HASH = 'sha256:' + 'a'.repeat(64);
const NOW = new Date('2026-11-19T00:00:00.000Z');
const TRUSTED = [{ keyId: KEYS.keyId, publicKeyPem: KEYS.publicKeyPem }];

const leaseInput = (overrides = {}) => ({
  leaseId: 'lease-1',
  keyId: KEYS.keyId,
  tenantId: 't1',
  nodeId: 'node-1',
  runtimeInstanceId: 'ri-1',
  assignmentId: 'assign-1',
  artifactId: 'artifact-1',
  contentDigest: HASH,
  allowedActions: ['kcx.knowledge.search', 'mkt.listing.read'],
  dataScope: ['scope-a'],
  environment: 'test',
  riskCeiling: 'R1',
  policyVersion: 'pol_1',
  policyDigest: HASH,
  revocationEpoch: 3,
  notBefore: NOW.toISOString(),
  maxTtlSeconds: 600,
  ttlSeconds: 300,
  quota: { maxRuns: 2, maxToolCalls: 2, maxBytes: 1024 },
  maxRuns: 2,
  payloadConstraints: { maxPayloadBytes: 512 },
  issuerDecisionId: 'dec_1',
  ...overrides,
});

const issue = (overrides = {}) => issueOfflineLease(leaseInput(overrides), KEYS.privateKeyPem, { now: NOW });

const usageOf = (overrides = {}) => ({
  schemaVersion: 'lease-usage-v1',
  leaseId: 'lease-1',
  nodeId: 'node-1',
  assignmentId: 'assign-1',
  sequence: 1,
  executionId: 'exec-1',
  action: 'kcx.knowledge.search',
  payloadHash: HASH,
  nonceHash: 'sha256:' + 'b'.repeat(64),
  quotaDelta: { runs: 1, toolCalls: 1, bytes: 10 },
  occurredAt: NOW.toISOString(),
  resultDigest: null,
  businessReceiptDigest: null,
  ...overrides,
});

// ============================== 签发 ==============================

test('签发：完整绑定、quota 与 maxRuns 一致、usedRuns=0、ed25519 签名可验证', () => {
  const lease = issue();
  assert.equal(lease.leaseVersion, 'lease-v2');
  assert.equal(lease.usedRuns, 0);
  assert.equal(lease.maxRuns, 2);
  assert.equal(lease.quota.maxRuns, 2);
  assert.equal(lease.dataScope.includes('*'), false);
  assert.ok(lease.signature.startsWith('ed25519:'));
  assert.equal(Date.parse(lease.expiresAt) - Date.parse(lease.issuedAt), 300 * 1000);
  assert.equal(verifyOfflineLease(lease, {
    trustedKeys: TRUSTED, now: NOW,
    expected: { tenantId: 't1', nodeId: 'node-1', assignmentId: 'assign-1', artifactId: 'artifact-1', contentDigest: HASH, action: 'kcx.knowledge.search', revocationEpoch: 3 },
  }).leaseId, 'lease-1');
});

test('R3 永不离线：riskCeiling=R3 与 R3 动作拒绝；R0/R1/R2 上限可签', () => {
  assert.throws(() => issue({ riskCeiling: 'R3' }), (error) => error.code === 'LEASE_R3_OFFLINE_FORBIDDEN');
  assert.throws(() => issue({ allowedActions: ['run.tool.invoke'] }), (error) => error.code === 'LEASE_R3_OFFLINE_FORBIDDEN', 'R3 动作不得进入离线租约');
  assert.throws(() => issue({ allowedActions: ['sec.audit.export'] }), (error) => error.code === 'LEASE_R3_OFFLINE_FORBIDDEN');
  // R2 上限 + R1 动作可签；R2 动作在 R1 上限下拒绝。
  assert.doesNotThrow(() => issue({ riskCeiling: 'R2', allowedActions: ['kcx.snapshot.read'] }));
  assert.throws(() => issue({ riskCeiling: 'R1', allowedActions: ['kcx.snapshot.read'] }), (error) => error.code === 'LEASE_R3_OFFLINE_FORBIDDEN');
});

test('签发：通配／未注册动作、空 scope、未注册动作、超 TTL 与配额不一致均拒绝', () => {
  assert.throws(() => issue({ allowedActions: ['*'] }), (error) => error.code === 'LEASE_INVALID');
  assert.throws(() => issue({ allowedActions: [] }), (error) => error.code === 'LEASE_INVALID');
  assert.throws(() => issue({ allowedActions: ['kcx.not.registered'] }), (error) => error.code === 'LEASE_INVALID');
  assert.throws(() => issue({ dataScope: ['*'] }), (error) => error.code === 'LEASE_INVALID');
  assert.throws(() => issue({ dataScope: [] }), (error) => error.code === 'LEASE_INVALID');
  assert.throws(() => issue({ ttlSeconds: 601 }), (error) => error.code === 'LEASE_INVALID', 'TTL 不得超过 maxTtlSeconds');
  assert.throws(() => issue({ quota: { maxRuns: 5, maxToolCalls: 0, maxBytes: 0 } }), (error) => error.code === 'LEASE_INVALID', 'quota.maxRuns 必须等于 maxRuns');
  assert.throws(() => issue({ maxTtlSeconds: 86400 + 1 }), (error) => error.code === 'LEASE_INVALID');
  assert.doesNotThrow(() => issue({ maxTtlSeconds: LEASE_DEFAULT_MAX_TTL_SECONDS }));
});

// ============================== 校验 ==============================

test('校验：篡改、未知 keyId、过期、未生效、绑定不一致、动作越权、撤销 epoch 均拒绝', () => {
  const lease = issue();
  const verify = (mutate, options = {}) => {
    const candidate = mutate ? { ...lease, ...mutate } : lease;
    return () => verifyOfflineLease(candidate, { trustedKeys: TRUSTED, now: NOW, ...options });
  };

  assert.throws(verify({ dataScope: ['scope-b'] }), /signature is invalid/, '篡改 dataScope 必须签名失败');
  assert.throws(verify({ signature: OTHER.keyId.startsWith('x') ? lease.signature : `ed25519:${Buffer.alloc(64).toString('base64')}` }), /signature is invalid/);
  assert.throws(verify(null, { trustedKeys: [{ keyId: 'unknown', publicKeyPem: OTHER.publicKeyPem }] }), /keyId is not in the node trusted/);
  assert.throws(verify(null, { now: new Date(NOW.getTime() + 300 * 1000) }), /has expired/);
  assert.throws(verify(null, { now: new Date(NOW.getTime() - 10_000) }), /not valid yet/);
  assert.throws(verify(null, { expected: { tenantId: 't2' } }), /tenantId does not match/);
  assert.throws(verify(null, { expected: { contentDigest: 'sha256:' + 'c'.repeat(64) } }), /contentDigest does not match/);
  assert.throws(verify(null, { expected: { action: 'kcx.source.manage' } }), /is not allowed by this offline lease/);
  assert.throws(verify(null, { expected: { revocationEpoch: 4 } }), (error) => error.code === 'LEASE_REVOKED');
  assert.doesNotThrow(verify(null, { expected: { revocationEpoch: 3 } }));
});

test('校验：非 lease-v2（历史 v1 HMAC）不接受', () => {
  const lease = issue();
  assert.throws(
    () => verifyOfflineLease({ ...lease, leaseVersion: 'lease-v1' }, { trustedKeys: TRUSTED, now: NOW }),
    (error) => error.code === 'LEASE_INVALID' && /lease-v2/.test(error.message),
  );
});

// ============================== 使用 / 配额 ==============================

test('使用：sequence 连续、nonce／execution 去重不重复扣减', () => {
  const lease = issue();
  let state = emptyUsageState(lease);
  const first = consumeLeaseUsage(lease, state, usageOf({ sequence: 1 }));
  assert.equal(first.outcome, 'CONSUMED');
  state = first.state;
  assert.equal(state.usedRuns, 1);
  assert.equal(state.lastSequence, 1);

  const duplicate = consumeLeaseUsage(lease, state, usageOf({ sequence: 1 }));
  assert.equal(duplicate.outcome, 'DUPLICATE');
  assert.deepEqual(duplicate.state, state, '重复 usage 不得改变配额或 sequence');

  const second = consumeLeaseUsage(lease, state, usageOf({ sequence: 2, executionId: 'exec-2', nonceHash: 'sha256:' + 'd'.repeat(64), quotaDelta: { runs: 1 } }));
  assert.equal(second.outcome, 'CONSUMED');
  state = second.state;
  assert.equal(state.usedRuns, 2);
  assert.equal(state.usedToolCalls, 1);
});

test('配额：超 maxRuns／toolCalls／perAction 一律 LEASE_QUOTA_EXCEEDED，不静默通过', () => {
  const lease = issue();
  let state = emptyUsageState(lease);
  state = consumeLeaseUsage(lease, state, usageOf({ sequence: 1 })).state;
  state = consumeLeaseUsage(lease, state, usageOf({ sequence: 2, executionId: 'exec-2', nonceHash: 'sha256:' + 'd'.repeat(64) })).state;
  assert.throws(
    () => consumeLeaseUsage(lease, state, usageOf({ sequence: 3, executionId: 'exec-3', nonceHash: 'sha256:' + 'e'.repeat(64), quotaDelta: { runs: 1 } })),
    (error) => error instanceof LeaseError && error.code === 'LEASE_QUOTA_EXCEEDED',
  );
  const toolCallLimited = issue({ allowedActions: ['kcx.knowledge.search'], quota: { maxRuns: 5, maxToolCalls: 1, maxBytes: 0 }, maxRuns: 5 });
  const after = consumeLeaseUsage(toolCallLimited, emptyUsageState(toolCallLimited), usageOf({ quotaDelta: { runs: 1, toolCalls: 1 } })).state;
  assert.throws(
    () => consumeLeaseUsage(toolCallLimited, after, usageOf({ sequence: 2, executionId: 'e2', nonceHash: 'sha256:' + 'f'.repeat(64), quotaDelta: { runs: 1, toolCalls: 1 } })),
    (error) => error.code === 'LEASE_QUOTA_EXCEEDED',
  );
  const perAction = issue({ allowedActions: ['kcx.knowledge.search'], quota: { maxRuns: 5, maxToolCalls: 0, maxBytes: 0, perActionLimits: { 'kcx.knowledge.search': 1 } }, maxRuns: 5 });
  const consumed = consumeLeaseUsage(perAction, emptyUsageState(perAction), usageOf({ quotaDelta: { runs: 1, perAction: { 'kcx.knowledge.search': 1 } } })).state;
  assert.throws(
    () => consumeLeaseUsage(perAction, consumed, usageOf({ sequence: 2, executionId: 'e2', nonceHash: 'sha256:' + 'f'.repeat(64), quotaDelta: { runs: 1, perAction: { 'kcx.knowledge.search': 1 } } })),
    (error) => error.code === 'LEASE_QUOTA_EXCEEDED',
  );
});

test('序列缺口／乱序：显式失败并要求对账；quarantine 后拒绝继续执行', () => {
  const lease = issue();
  const state = consumeLeaseUsage(lease, emptyUsageState(lease), usageOf({ sequence: 1 })).state;
  assert.throws(
    () => consumeLeaseUsage(lease, state, usageOf({ sequence: 3, executionId: 'exec-3', nonceHash: 'sha256:' + 'e'.repeat(64) })),
    (error) => error.code === 'LEASE_RECONCILIATION_REQUIRED' && /gap/.test(error.message),
  );
  assert.throws(
    () => consumeLeaseUsage(lease, state, usageOf({ sequence: 1, executionId: 'exec-x', nonceHash: 'sha256:' + '9'.repeat(64) })),
    (error) => error.code === 'LEASE_RECONCILIATION_REQUIRED',
  );
  const quarantined = quarantineUsageState(state, 'SEQUENCE_GAP');
  assert.equal(quarantined.status, 'QUARANTINED');
  assert.throws(
    () => consumeLeaseUsage(lease, quarantined, usageOf({ sequence: 2, executionId: 'exec-2', nonceHash: 'sha256:' + 'd'.repeat(64) })),
    (error) => error.code === 'LEASE_RECONCILIATION_REQUIRED',
  );
});

test('节点重启：状态可 JSON 序列化恢复，sequence／nonce 去重仍生效', () => {
  const lease = issue();
  const state = consumeLeaseUsage(lease, emptyUsageState(lease), usageOf({ sequence: 1 })).state;
  const restored = JSON.parse(JSON.stringify(state));
  assert.equal(restored.lastSequence, 1);
  assert.equal(restored.usedRuns, 1);
  const duplicate = consumeLeaseUsage(lease, restored, usageOf({ sequence: 1 }));
  assert.equal(duplicate.outcome, 'DUPLICATE');
  const next = consumeLeaseUsage(lease, restored, usageOf({ sequence: 2, executionId: 'exec-2', nonceHash: 'sha256:' + 'd'.repeat(64), quotaDelta: { runs: 1 } }));
  assert.equal(next.outcome, 'CONSUMED');
});

// ============================== 中心对账 ==============================

test('对账：缺口／重复 nonce／超配额给出清单与 nextSequence；ok=false 即 quarantine', () => {
  const lease = issue({ quota: { maxRuns: 1, maxToolCalls: 0, maxBytes: 0 }, maxRuns: 1 });
  const usages = [
    usageOf({ sequence: 1, quotaDelta: { runs: 1 } }),
    usageOf({ sequence: 3, executionId: 'exec-3', nonceHash: 'sha256:' + 'e'.repeat(64), quotaDelta: { runs: 1 } }),
    usageOf({ sequence: 3, executionId: 'exec-3b', nonceHash: 'sha256:' + 'e'.repeat(64), quotaDelta: { runs: 1 } }),
  ];
  const finding = reconcileLeaseUsages(lease, usages);
  assert.equal(finding.ok, false);
  assert.equal(finding.quarantined, true);
  assert.deepEqual(finding.gaps, [2]);
  assert.deepEqual(finding.overQuota, ['maxRuns']);
  assert.ok(finding.duplicates.some((item) => item.startsWith('nonce:')));
  assert.ok(finding.duplicates.some((item) => item.startsWith('sequence:')));
  assert.equal(finding.nextSequence, 4);

  const clean = reconcileLeaseUsages(issue(), [usageOf({ sequence: 1 }), usageOf({ sequence: 2, executionId: 'exec-2', nonceHash: 'sha256:' + 'd'.repeat(64), quotaDelta: { runs: 1 } })]);
  assert.equal(clean.ok, true);
  assert.deepEqual(clean.gaps, []);
  assert.equal(clean.nextSequence, 3);
});

test('usage 视图：字段与 $defs.leaseUsage 对齐，无签名字段', () => {
  const view = leaseUsageView(usageOf());
  assert.equal(view.schemaVersion, 'lease-usage-v1');
  for (const field of ['leaseId', 'nodeId', 'assignmentId', 'sequence', 'executionId', 'action', 'payloadHash', 'nonceHash', 'quotaDelta', 'occurredAt', 'resultDigest', 'businessReceiptDigest']) {
    assert.ok(field in view, `usage 视图缺字段 ${field}`);
  }
  assert.equal('signature' in view, false);
});
