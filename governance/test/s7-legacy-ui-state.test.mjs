// EAAGP-003 S7：分域旧写禁用（legacy write guard）与共享 UI 状态投影。
// 覆盖：
//   1) 旧写口登记：模板匹配只认已登记 method+path，`/api/v1/*` 新路由不受影响；registry 自检；
//   2) 模式：默认 warn（登记但放行）、enforce 返回 410 + replacement、off 完全不参与；
//   3) 内部 Connector 直调：不允许绕过旧写口登记；
//   4) 共享状态：Decision／Approval／Execution／Lease／AuditExport 的 UNKNOWN／CONSUME_PENDING／
//      PENDING_ANCHOR／R3 一律不得显示成功。
// 使用 Fastify inject，不连真实 PostgreSQL。
import assert from 'node:assert/strict';
import test, { afterEach, beforeEach } from 'node:test';
import Fastify from 'fastify';
import {
  LEGACY_WRITE_DISABLED_CODE, LEGACY_WRITE_GUARD_MODE_ENV, LEGACY_WRITE_NOT_FOUND_CODE, LEGACY_WRITE_ROUTES,
  legacyInternalCallDecision, legacyWriteDenial, legacyWriteMode, legacyWriteRegistryProblems,
  matchLegacyWriteRoute, registerLegacyWriteGuard,
} from '../src/legacy-write-guard.ts';
import {
  approvalStateView, auditExportStateView, decisionView, executionStateView, leaseStateView,
} from '../src/ui-state.ts';

const previousMode = process.env[LEGACY_WRITE_GUARD_MODE_ENV];

beforeEach(() => { delete process.env[LEGACY_WRITE_GUARD_MODE_ENV]; });
afterEach(() => {
  if (previousMode === undefined) delete process.env[LEGACY_WRITE_GUARD_MODE_ENV];
  else process.env[LEGACY_WRITE_GUARD_MODE_ENV] = previousMode;
});

// ============================== 旧写守卫 ==============================

test('旧写登记：registry 自检通过；模板匹配只命中已登记旧写口', () => {
  assert.deepEqual(legacyWriteRegistryProblems(), []);
  assert.deepEqual(legacyWriteRegistryProblems([...LEGACY_WRITE_ROUTES, LEGACY_WRITE_ROUTES[0]]), ['duplicate legacy write route POST /assets']);

  assert.equal(matchLegacyWriteRoute('POST', '/assets')?.route.family, 'assets');
  assert.equal(matchLegacyWriteRoute('POST', '/assets?tenantId=t1')?.route.path, '/assets', 'query 不影响模板匹配');
  assert.equal(matchLegacyWriteRoute('POST', '/approvals/ap-1/decide')?.route.replacement, '/api/v1/approvals/:approvalId/decide');
  assert.equal(matchLegacyWriteRoute('POST', '/connectors/warehouse/heartbeat')?.route.family, 'connectors');
  assert.equal(matchLegacyWriteRoute('GET', '/assets'), null, '只登记写方法');
  assert.equal(matchLegacyWriteRoute('POST', '/api/v1/assets'), null, '新路由不受旧写守卫影响');
  assert.equal(matchLegacyWriteRoute('POST', '/assets/extra/segment'), null);
  assert.equal(matchLegacyWriteRoute('POST', '/unknown'), null);
});

test('旧写守卫：默认 warn 放行并登记；enforce 返回 410 + 替代路由；off 不参与', async () => {
  assert.equal(legacyWriteMode(), 'warn');
  process.env[LEGACY_WRITE_GUARD_MODE_ENV] = 'ENFORCE-typo';
  assert.equal(legacyWriteMode(), 'warn', '非法值回退 warn，不能静默开启 410');

  const app = Fastify({ logger: false });
  registerLegacyWriteGuard(app);
  app.post('/assets', async (req) => ({ ok: true, legacy: (req).legacyWrite ?? null }));
  app.post('/api/v1/assets', async () => ({ ok: true }));
  await app.ready();
  try {
    const warn = await app.inject({ method: 'POST', url: '/assets', payload: {} });
    assert.equal(warn.statusCode, 200, warn.body);
    assert.equal(JSON.parse(warn.body).legacy.family, 'assets');
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/assets', payload: {} })).statusCode, 200);
  } finally {
    await app.close();
  }

  process.env[LEGACY_WRITE_GUARD_MODE_ENV] = 'enforce';
  const enforced = Fastify({ logger: false });
  registerLegacyWriteGuard(enforced);
  enforced.post('/assets', async () => ({ ok: true }));
  enforced.post('/approvals/:id/decide', async () => ({ ok: true }));
  enforced.post('/api/v1/assets', async () => ({ ok: true }));
  await enforced.ready();
  try {
    const denied = await enforced.inject({ method: 'POST', url: '/assets', payload: {} });
    assert.equal(denied.statusCode, 410);
    assert.equal(JSON.parse(denied.body).error.code, LEGACY_WRITE_DISABLED_CODE);
    assert.equal(JSON.parse(denied.body).error.replacement, '/api/v1/assets');
    const decide = await enforced.inject({ method: 'POST', url: '/approvals/ap-1/decide', payload: {} });
    assert.equal(decide.statusCode, 410);
    assert.equal((await enforced.inject({ method: 'POST', url: '/api/v1/assets', payload: {} })).statusCode, 200);
  } finally {
    await enforced.close();
  }

  process.env[LEGACY_WRITE_GUARD_MODE_ENV] = 'off';
  const off = Fastify({ logger: false });
  registerLegacyWriteGuard(off);
  off.post('/assets', async (req) => ({ legacy: (req).legacyWrite ?? null }));
  await off.ready();
  try {
    const res = await off.inject({ method: 'POST', url: '/assets', payload: {} });
    assert.equal(res.statusCode, 200);
    assert.equal(JSON.parse(res.body).legacy, null, 'off 模式不登记');
  } finally {
    await off.close();
  }
});

test('旧写守卫：404 处置与内部 Connector 直调均不可绕过', () => {
  const match = { route: { ...LEGACY_WRITE_ROUTES[0], status: 404 }, reason: 'removed' };
  const denial = legacyWriteDenial(match, { id: 'req-1' });
  assert.equal(denial.status, 404);
  assert.equal(denial.body.error.code, LEGACY_WRITE_NOT_FOUND_CODE);
  assert.equal(denial.body.error.requestId, 'req-1');

  assert.deepEqual(legacyInternalCallDecision({ family: 'ledger', operation: 'append' }), {
    allowed: false, reasonCode: LEGACY_WRITE_DISABLED_CODE, replacement: null,
  });
  assert.equal(legacyInternalCallDecision({ family: 'assets', operation: 'create' }).replacement, '/api/v1/assets');
});

// ============================== 共享 UI 状态 ==============================

test('DecisionView：PERMIT／需审批／DENY 的 tone 与动作分离', () => {
  const permit = decisionView({ effect: 'PERMIT', requestId: 'req-1', cacheHit: true });
  assert.equal(permit.tone, 'success');
  assert.equal(permit.actionable, true);
  assert.equal(permit.cacheHit, true);
  assert.equal(permit.rawHidden, true, '未显式允许 raw 时 UI 不显示正文');

  const approval = decisionView({ effect: 'PERMIT', approvalsRequired: true });
  assert.equal(approval.tone, 'warning');
  assert.equal(approval.actionable, false);
  assert.equal(approval.needsApproval, true);

  const deny = decisionView({ effect: 'DENY', reasonCode: 'NO_ROLE_ASSIGNMENT' });
  assert.equal(deny.tone, 'danger');
  assert.equal(deny.actionable, false);
  assert.equal(deny.terminal, true);
  assert.equal(deny.reasonCode, 'NO_ROLE_ASSIGNMENT');
});

test('ApprovalState：CONSUMED 只有回执核实后才算成功；UNKNOWN 需要对账；STALE 需新轮次', () => {
  assert.equal(approvalStateView({ status: 'PENDING' }).tone, 'warning');
  assert.equal(approvalStateView({ status: 'APPROVED' }).tone, 'success');

  const consumedWithoutExecution = approvalStateView({ status: 'CONSUMED' });
  assert.equal(consumedWithoutExecution.status, 'CONSUME_PENDING');
  assert.equal(consumedWithoutExecution.consumed, false, '没有 Execution 不能显示审批已消费成功');

  const pendingReceipt = approvalStateView({ status: 'CONSUMED', execution: { state: 'SUCCEEDED', reconciliationState: 'NOT_REQUIRED', businessReceiptDigest: null } });
  assert.equal(pendingReceipt.status, 'CONSUME_PENDING');
  assert.equal(pendingReceipt.consumed, false);

  const verified = approvalStateView({ status: 'CONSUMED', execution: { state: 'SUCCEEDED', reconciliationState: 'RECONCILED_SUCCEEDED', businessReceiptDigest: 'sha256:' + 'a'.repeat(64) } });
  assert.equal(verified.status, 'CONSUMED');
  assert.equal(verified.tone, 'success');
  assert.equal(verified.consumed, true);

  assert.equal(approvalStateView({ status: 'STALE' }).needsNewRound, true);
  const unknown = approvalStateView({ status: 'UNKNOWN' });
  assert.equal(unknown.tone, 'unknown');
  assert.equal(unknown.reconcileRequired, true);
  assert.equal(unknown.label, '状态未知（隔离）');
});

test('ExecutionState：UNKNOWN 永不显示成功且必须对账；SUCCEEDED 缺 receipt 为 warning', () => {
  const unknown = executionStateView({ state: 'UNKNOWN' });
  assert.equal(unknown.showSuccess, false);
  assert.equal(unknown.reconcileRequired, true);
  assert.equal(unknown.actionable, false);

  const noReceipt = executionStateView({ state: 'SUCCEEDED', businessReceiptDigest: null });
  assert.equal(noReceipt.showSuccess, false);
  assert.equal(noReceipt.tone, 'warning');
  assert.equal(noReceipt.reconcileRequired, true);

  const receipted = executionStateView({ state: 'SUCCEEDED', reconciliationState: 'RECONCILED_SUCCEEDED', businessReceiptDigest: 'sha256:' + 'b'.repeat(64) });
  assert.equal(receipted.showSuccess, true);
  assert.equal(receipted.tone, 'success');

  assert.equal(executionStateView({ state: 'FAILED' }).showSuccess, false);
  assert.equal(executionStateView({ state: 'ACCEPTED' }).terminal, false);
});

test('LeaseState：R3 永不离线；过期／撤销／隔离／v1 历史均不可离线执行', () => {
  const now = new Date('2026-11-19T00:00:00.000Z');
  const active = leaseStateView({ leaseVersion: 'lease-v2', risk: 'R1', expiresAt: new Date(now.getTime() + 60_000).toISOString(), now });
  assert.equal(active.status, 'ACTIVE');
  assert.equal(active.offlineAllowed, true);
  assert.equal(active.remainingMs, 60_000);

  assert.equal(leaseStateView({ leaseVersion: 'lease-v2', risk: 'R3', expiresAt: new Date(now.getTime() + 60_000).toISOString(), now }).offlineAllowed, false);
  assert.equal(leaseStateView({ leaseVersion: 'lease-v2', risk: 'R1', expiresAt: new Date(now.getTime() - 1).toISOString(), now }).status, 'EXPIRED');
  assert.equal(leaseStateView({ leaseVersion: 'lease-v2', risk: 'R1', revoked: true, now }).offlineAllowed, false);
  assert.equal(leaseStateView({ leaseVersion: 'lease-v2', risk: 'R1', quarantineReason: 'SEQUENCE_GAP', now }).reconcileRequired, true);
  assert.equal(leaseStateView({ leaseVersion: 'lease-v1', risk: 'R1', now }).status, 'LEASE_V1_HISTORY');
  const notYet = leaseStateView({ leaseVersion: 'lease-v2', risk: 'R1', notBefore: new Date(now.getTime() + 60_000).toISOString(), expiresAt: new Date(now.getTime() + 120_000).toISOString(), now });
  assert.equal(notYet.status, 'NOT_YET_VALID');
  assert.equal(notYet.offlineAllowed, false);
});

test('AuditExportState：READY 才可下载；撤权／过期不可下载；缺锚点不得 VERIFIED', () => {
  const ready = auditExportStateView({ status: 'READY' });
  assert.equal(ready.downloadable, true);
  assert.equal(ready.actionable, true);

  assert.equal(auditExportStateView({ status: 'REVOKED' }).downloadable, false);
  assert.equal(auditExportStateView({ status: 'EXPIRED' }).downloadable, false);
  assert.equal(auditExportStateView({ status: 'DENIED' }).actionable, false);
  assert.equal(auditExportStateView({ status: 'READY', expiresAt: new Date(Date.now() - 1000).toISOString() }).status, 'EXPIRED');
  assert.equal(auditExportStateView({ status: 'READY', includesRaw: true }).label.includes('含原文'), true);

  const deliveredNoAnchor = auditExportStateView({ status: 'DELIVERED', verificationState: 'PENDING' });
  assert.equal(deliveredNoAnchor.verified, false, '缺锚点不得显示 VERIFIED');
  const deliveredVerified = auditExportStateView({ status: 'DELIVERED', verificationState: 'VERIFIED', externalAnchorRef: 'worm://bucket/1' });
  assert.equal(deliveredVerified.verified, true);
  const deliveredNoRef = auditExportStateView({ status: 'DELIVERED', verificationState: 'VERIFIED' });
  assert.equal(deliveredNoRef.verified, false, '没有锚点引用也不得 VERIFIED');
});
