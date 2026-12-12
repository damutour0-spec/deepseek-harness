// TC-P1-IMPL-SEC-01：创建审批（进程内 createApproval 主路径 + HTTP 只放行 serviceId==='sec'，Q-04）；kind 注册表（Q-02 / Q-03）；payloadHash（E-5）。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import {
  APPROVAL_KINDS, approvalPayloadHash, createApproval, isApprovalError, SEC_APPROVAL_APPROVER_ROLES, SEC_APPROVAL_DEFAULT_EXPIRY_MS,
} from '../src/sec-approvals.ts';
import { digestContent } from '../src/compiler.ts';
import { authzRows, createGrantHttp, grantPayload, grantRef, listingPayload, makeApp, startDb, subscriptionPayload, svc, user } from './sec-approvals-fixture.mjs';

let env; let pool; let app;
before(async () => { env = await startDb('create'); pool = env.pool; app = await makeApp(pool); });
after(async () => { await app?.close(); await env?.stop(); });

const ctx = (over = {}) => ({ principalId: 'u.requester', tenantIds: ['tenant-a'], auditPool: pool, ...over });
async function inTx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally { client.release(); }
}
const code = (c) => (e) => isApprovalError(e) && e.code === c;

test('注册表：三类 MKT kind REGISTERED，bulk PROPOSED_NOT_REGISTERED，market-install DEPRECATED；审批角色（Q-01）', () => {
  assert.equal(APPROVAL_KINDS['market-agent-grant'].status, 'REGISTERED');
  assert.equal(APPROVAL_KINDS['market-automation-subscribe'].status, 'REGISTERED');
  assert.equal(APPROVAL_KINDS['market-listing-review'].status, 'REGISTERED');
  assert.equal(APPROVAL_KINDS['market-grant-bulk-revoke'].status, 'PROPOSED_NOT_REGISTERED');
  assert.equal(APPROVAL_KINDS['market-install'].status, 'DEPRECATED');
  assert.equal(APPROVAL_KINDS['package-release-approve'].status, 'REGISTERED');
  assert.equal(APPROVAL_KINDS['package-release-approve'].requiredApproverCount, 2);
  assert.equal(APPROVAL_KINDS['package-release-approve'].activationOnApprove, 'N/A');
  assert.equal(APPROVAL_KINDS['package-release-approve'].decideAction, 'rbr.release.approval.decide');
  assert.equal(APPROVAL_KINDS['package-release-approve'].subjectType, 'PACKAGE_RELEASE');
  assert.deepEqual(APPROVAL_KINDS['package-release-approve'].approverRoles, [SEC_APPROVAL_APPROVER_ROLES.packageRelease]);
  assert.equal(SEC_APPROVAL_APPROVER_ROLES.packageRelease, 'rbr-release-approver');
  assert.deepEqual(APPROVAL_KINDS['market-agent-grant'].approverRoles, [SEC_APPROVAL_APPROVER_ROLES.grant]);
  assert.equal(SEC_APPROVAL_APPROVER_ROLES.grant, 'mkt-grant-approver');
  assert.equal(SEC_APPROVAL_APPROVER_ROLES.automation, 'mkt-automation-approver');
  assert.equal(SEC_APPROVAL_APPROVER_ROLES.listing, 'mkt-listing-reviewer');
  assert.equal(APPROVAL_KINDS['market-automation-subscribe'].schemaVersion, 'eaagp.subscription-proposal/v1.1');
});

test('E-5：approvalPayloadHash = 去排除字段 + NFC + digestContent；不改 canonicalJson', () => {
  const nfd = grantPayload({ purpose: 'Cafe\u0301' });
  const nfc = grantPayload({ purpose: 'Caf\u00e9' });
  assert.equal(approvalPayloadHash(nfd), approvalPayloadHash(nfc));
  assert.notEqual(digestContent(nfd), digestContent(nfc));
  assert.equal(approvalPayloadHash({ ...nfc, requestId: 'r1', submittedAt: 'x', signature: 's', payloadHash: 'h' }), approvalPayloadHash(nfc));
  assert.equal(approvalPayloadHash(nfc), digestContent(nfc));
  assert.notEqual(approvalPayloadHash({ ...nfc, expiresAt: null }), approvalPayloadHash((({ expiresAt, ...rest }) => rest)(nfc)));
});

test('进程内创建：PENDING / N/A、默认 24h、存 NFC payload、审计 sec.approval.request 与 outbox 同事务', async () => {
  const ref = grantRef();
  const now = new Date();
  const out = await inTx((c) => createApproval(c, ctx({ now }), { kind: 'market-agent-grant', tenantId: 'tenant-a', subjectType: 'USAGE_GRANT', subjectRef: ref, payload: grantPayload({ purpose: 'Cafe\u0301' }) }));
  assert.equal(out.status, 'PENDING');
  assert.equal(out.activationState, 'N/A');
  assert.equal(new Date(out.expiresAt).getTime(), now.getTime() + SEC_APPROVAL_DEFAULT_EXPIRY_MS);
  const row = (await pool.query('SELECT * FROM approvals WHERE id=$1', [out.approvalId])).rows[0];
  assert.equal(row.payload.purpose, 'Caf\u00e9');
  assert.equal(row.requester_principal_id, 'u.requester');
  assert.equal(row.subject_type, 'USAGE_GRANT');
  assert.equal(approvalPayloadHash(row.payload), row.payload_hash);
  const audits = await authzRows(pool, `approval:${out.approvalId}`);
  assert.ok(audits.some((a) => a.allowed && a.action === 'sec.approval.request' && a.scope.reason === 'APPROVAL_CREATED'));
  const ev = (await pool.query('SELECT event_type FROM outbox_events WHERE aggregate_id=$1', [out.approvalId])).rows;
  assert.deepEqual(ev.map((e) => e.event_type), ['approval.created.v1']);
});

test('调用方事务回滚 → 审批、审计、outbox 一起消失（不悬挂）', async () => {
  const ref = grantRef();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await createApproval(client, ctx(), { kind: 'market-agent-grant', tenantId: 'tenant-a', subjectType: 'USAGE_GRANT', subjectRef: ref, payload: grantPayload() });
    await client.query('ROLLBACK');
  } finally { client.release(); }
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM approvals WHERE subject_ref=$1', [ref])).rows[0].n, 0);
});

test('kind / subject / payload 校验错误码', async () => {
  const base = { tenantId: 'tenant-a', subjectType: 'USAGE_GRANT', subjectRef: grantRef(), payload: grantPayload() };
  await assert.rejects(inTx((c) => createApproval(c, ctx(), { ...base, kind: 'nope' })), code('APPROVAL_KIND_UNKNOWN'));
  await assert.rejects(inTx((c) => createApproval(c, ctx(), { ...base, kind: 'action' })), code('APPROVAL_KIND_UNKNOWN'));
  await assert.rejects(inTx((c) => createApproval(c, ctx(), { ...base, kind: 'market-install', subjectType: 'TOOL_ACTION' })), code('APPROVAL_KIND_DEPRECATED'));
  await assert.rejects(inTx((c) => createApproval(c, ctx(), { ...base, kind: 'market-grant-bulk-revoke', subjectType: 'BULK_REVOCATION' })), code('ACTION_NOT_REGISTERED'));
  await assert.rejects(inTx((c) => createApproval(c, ctx(), { ...base, kind: 'market-agent-grant', subjectType: 'LISTING' })), code('APPROVAL_SUBJECT_INVALID'));
  // E-2：只认 agr. 前缀，不接受 agr_。
  await assert.rejects(inTx((c) => createApproval(c, ctx(), { ...base, kind: 'market-agent-grant', subjectRef: 'agr_001' })), code('APPROVAL_SUBJECT_INVALID'));
  // E-3：evaluationRunId / evaluationDigest 必含键（值可 null）。
  const { evaluationRunId, ...noEval } = grantPayload();
  await assert.rejects(inTx((c) => createApproval(c, ctx(), { ...base, kind: 'market-agent-grant', payload: noEval })), code('APPROVAL_PAYLOAD_INVALID'));
  await inTx((c) => createApproval(c, ctx(), { ...base, kind: 'market-agent-grant', subjectRef: grantRef(), payload: grantPayload({ evaluationRunId: null, evaluationDigest: null }) }));
  // Q-08：allowedCapabilities.skills 是对象数组。
  const badCaps = grantPayload();
  badCaps.allowedCapabilities = { ...badCaps.allowedCapabilities, skills: ['skill.quality'] };
  await assert.rejects(inTx((c) => createApproval(c, ctx(), { ...base, kind: 'market-agent-grant', payload: badCaps })), code('APPROVAL_PAYLOAD_INVALID'));
  await assert.rejects(inTx((c) => createApproval(c, ctx(), { ...base, kind: 'market-agent-grant', payload: grantPayload({ tenantId: 'tenant-b' }) })), code('APPROVAL_PAYLOAD_INVALID'));
  await assert.rejects(inTx((c) => createApproval(c, ctx(), { ...base, kind: 'market-agent-grant', payloadHash: 'sha256:' + '0'.repeat(64) })), code('APPROVAL_PAYLOAD_HASH_MISMATCH'));
  await assert.rejects(inTx((c) => createApproval(c, ctx(), { ...base, kind: 'market-agent-grant', expiresAt: new Date(Date.now() + 30_000).toISOString() })), code('APPROVAL_EXPIRED_WINDOW'));
  await assert.rejects(inTx((c) => createApproval(c, ctx({ tenantIds: ['tenant-b'] }), { ...base, kind: 'market-agent-grant' })), code('TENANT_ACCESS_DENIED'));
  await assert.rejects(inTx((c) => createApproval(c, ctx(), { ...base, kind: 'market-agent-grant', requester: { principalId: 'u.someone-else' } })), code('AUTHZ_DENIED'));
  await assert.rejects(inTx((c) => createApproval(c, ctx({ principalId: '' }), { ...base, kind: 'market-agent-grant' })), code('HUMAN_IDENTITY_REQUIRED'));
});

test('订阅 v1.1：P0 拒绝；listing：evaluationStatus 非 PASSED → 409', async () => {
  const sub = { kind: 'market-automation-subscribe', tenantId: 'tenant-a', subjectType: 'AUTOMATION_SUBSCRIPTION', subjectRef: `sub.${grantRef().slice(4)}` };
  await assert.rejects(inTx((c) => createApproval(c, ctx(), { ...sub, payload: subscriptionPayload({ priorityClass: 'P0' }) })), code('SUB_PRIORITY_NOT_ALLOWED'));
  await assert.rejects(inTx((c) => createApproval(c, ctx(), { ...sub, payload: subscriptionPayload({ schemaVersion: 'eaagp.subscription-proposal/v1' }) })), code('APPROVAL_PAYLOAD_INVALID'));
  await inTx((c) => createApproval(c, ctx(), { ...sub, payload: subscriptionPayload() }));
  const lst = { kind: 'market-listing-review', tenantId: 'tenant-a', subjectType: 'LISTING', subjectRef: 'lst_001' };
  const failing = listingPayload();
  failing.source = { ...failing.source, evaluationStatus: 'FAILED' };
  await assert.rejects(inTx((c) => createApproval(c, ctx(), { ...lst, payload: failing })), code('LISTING_EVALUATION_NOT_CURRENT'));
  const ok = await inTx((c) => createApproval(c, ctx(), { ...lst, payload: listingPayload() }));
  assert.equal(ok.kind, 'market-listing-review');
});

test('幂等：同键同载荷返回首个（idempotentReplay）；同 Idempotency-Key 异载荷 409 IDEMPOTENT_CONFLICT', async () => {
  const ref = grantRef();
  const input = { kind: 'market-agent-grant', tenantId: 'tenant-a', subjectType: 'USAGE_GRANT', subjectRef: ref, payload: grantPayload(), idempotencyKey: `grant-submit:${ref}:1` };
  const first = await inTx((c) => createApproval(c, ctx(), input));
  const second = await inTx((c) => createApproval(c, ctx(), { ...input, idempotencyKey: null }));
  assert.equal(second.approvalId, first.approvalId);
  assert.equal(second.idempotentReplay, true);
  await assert.rejects(inTx((c) => createApproval(c, ctx(), { ...input, payload: grantPayload({ purpose: '别的' }) })), code('IDEMPOTENT_CONFLICT'));
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM approvals WHERE subject_ref=$1', [ref])).rows[0].n, 1);
});

test('拒绝审计写在调用方事务外（回滚后仍在）', async () => {
  const ref = grantRef();
  await assert.rejects(inTx((c) => createApproval(c, ctx(), { kind: 'market-agent-grant', tenantId: 'tenant-a', subjectType: 'USAGE_GRANT', subjectRef: ref, payload: { schemaVersion: 'x' } })));
  const audits = await authzRows(pool, `approval:market-agent-grant:${ref}`);
  assert.ok(audits.some((a) => !a.allowed && a.scope.reason === 'APPROVAL_PAYLOAD_INVALID'));
});

test('HTTP POST /api/v1/approvals：只放行 serviceId===sec；201 / 重放 200 + Idempotent-Replay；头体 key 不一致 400', async () => {
  const created = await createGrantHttp(app);
  assert.equal(created.statusCode, 201, created.body);
  assert.equal(created.json().status, 'PENDING');
  const body = { kind: 'market-agent-grant', tenantId: 'tenant-a', subjectType: 'USAGE_GRANT', subjectRef: grantRef(), payload: grantPayload() };
  for (const headers of [user('u.admin', 'admin'), { 'x-service': 'flt' }, { 'x-node': 'n1' }]) {
    const res = await app.inject({ method: 'POST', url: '/api/v1/approvals', headers, payload: body });
    assert.equal(res.statusCode, 403, JSON.stringify(headers));
    assert.equal(res.json().error.code, 'AUTHZ_DENIED');
  }
  const unauth = await app.inject({ method: 'POST', url: '/api/v1/approvals', headers: { 'x-noauth': '1' }, payload: body });
  assert.equal(unauth.statusCode, 401);
  const key = `k-${body.subjectRef}`;
  const a = await app.inject({ method: 'POST', url: '/api/v1/approvals', headers: { ...svc, 'idempotency-key': key }, payload: body });
  const b = await app.inject({ method: 'POST', url: '/api/v1/approvals', headers: { ...svc, 'idempotency-key': key }, payload: body });
  assert.equal(a.statusCode, 201);
  assert.equal(b.statusCode, 200);
  assert.equal(b.headers['idempotent-replay'], 'true');
  assert.equal(b.json().approvalId, a.json().approvalId);
  const conflict = await app.inject({ method: 'POST', url: '/api/v1/approvals', headers: { ...svc, 'idempotency-key': 'h1' }, payload: { ...body, idempotencyKey: 'b1' } });
  assert.equal(conflict.statusCode, 400);
  assert.equal(conflict.json().error.code, 'IDEMPOTENCY_KEY_CONFLICT');
  const otherTenant = await app.inject({ method: 'POST', url: '/api/v1/approvals', headers: svc, payload: { ...body, tenantId: 'tenant-b' } });
  assert.equal(otherTenant.statusCode, 403);
  assert.equal(otherTenant.json().error.code, 'TENANT_ACCESS_DENIED');
});
