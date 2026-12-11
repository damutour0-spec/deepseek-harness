// TC-P1-IMPL-SEC-01：决策 / nonce（契约勘误 E-1、E-10 17 步判定顺序；Q-01 / Q-01b / Q-05 / Q-06）。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createApproval, approvalPayloadHash, SEC_APPROVAL_APPROVER_ROLES } from '../src/sec-approvals.ts';
import { authzRows, createGrantHttp, grantPayload, grantRef, makeApp, nonceFor, startDb, subscriptionPayload, svc, user } from './sec-approvals-fixture.mjs';

let env; let pool; let app;
before(async () => { env = await startDb('decide'); pool = env.pool; app = await makeApp(pool); });
after(async () => { await app?.close(); await env?.stop(); });

const approver = user('u.approver');
const decide = (id, headers, payload) => app.inject({ method: 'POST', url: `/api/v1/approvals/${id}/decide`, headers, payload });
async function fresh() {
  const res = await createGrantHttp(app);
  assert.equal(res.statusCode, 201, res.body);
  return res.json();
}
/** 一票通过的 kind（订阅仍为单票）；用于保留 E-10 单票判定顺序的回归覆盖。 */
async function freshSingleVote() {
  const payload = subscriptionPayload();
  const res = await app.inject({
    method: 'POST', url: '/api/v1/approvals', headers: svc,
    payload: {
      kind: 'market-automation-subscribe', tenantId: 'tenant-a', subjectType: 'AUTOMATION_SUBSCRIPTION',
      subjectRef: `sub.${grantRef().slice(4)}`, payload, payloadHash: approvalPayloadHash(payload),
    },
  });
  assert.equal(res.statusCode, 201, res.body);
  return res.json();
}
async function row(id) { return (await pool.query('SELECT * FROM approvals WHERE id=$1', [id])).rows[0]; }

test('E-10 1/2/3：节点与服务 403 HUMAN_ONLY；未认证 401；无审批角色 403（读行之前，存在与否同一响应）', async () => {
  const a = await fresh();
  const body = { decision: 'APPROVE', expectedPayloadHash: a.payloadHash, nonce: 'x' };
  assert.equal((await decide(a.approvalId, { 'x-node': 'n1' }, body)).json().error.code, 'APPROVAL_DECIDE_HUMAN_ONLY');
  assert.equal((await decide(a.approvalId, { 'x-service': 'sec' }, body)).json().error.code, 'APPROVAL_DECIDE_HUMAN_ONLY');
  const unauth = await decide(a.approvalId, { 'x-noauth': '1' }, body);
  assert.equal(unauth.statusCode, 401);
  assert.equal(unauth.json().error.code, 'HUMAN_IDENTITY_REQUIRED');
  const noRole = user('u.viewer', 'viewer');
  const existing = await decide(a.approvalId, noRole, body);
  const missing = await decide('apr.does-not-exist', noRole, body);
  assert.equal(existing.statusCode, 403);
  assert.equal(missing.statusCode, 403);
  assert.equal(existing.json().error.code, 'AUTHZ_DENIED');
  assert.equal(missing.json().error.code, 'AUTHZ_DENIED');
  const audits = await authzRows(pool, `approval:${a.approvalId}`);
  assert.ok(audits.some((r) => r.allowed === false && r.scope.reason === 'AUTHZ_DENIED'));
});

test('E-10 4：不存在 404；跨租户 404，拒绝审计记 TENANT_ACCESS_DENIED（Q-01b 对 admin 同样生效）', async () => {
  const a = await fresh();
  const body = { decision: 'APPROVE', expectedPayloadHash: a.payloadHash, nonce: 'x' };
  assert.equal((await decide('apr.none', approver, body)).statusCode, 404);
  const other = await decide(a.approvalId, user('u.admin-b', 'admin', 'tenant-b'), body);
  assert.equal(other.statusCode, 404);
  assert.equal(other.json().error.code, 'APPROVAL_NOT_FOUND');
  const audits = await authzRows(pool, `approval:${a.approvalId}`);
  assert.ok(audits.some((r) => r.allowed === false && r.user_id === 'u.admin-b' && r.scope.reason === 'TENANT_ACCESS_DENIED'));
});

test('E-10 5：持有别的 kind 审批角色但不含本 kind → 403 AUTHZ_DENIED', async () => {
  const a = await fresh();
  const res = await decide(a.approvalId, user('u.auto', SEC_APPROVAL_APPROVER_ROLES.automation), { decision: 'APPROVE', expectedPayloadHash: a.payloadHash, nonce: 'x' });
  assert.equal(res.statusCode, 403);
  assert.equal(res.json().error.code, 'AUTHZ_DENIED');
});

test('E-10 6：参数校验（decision / expectedPayloadHash / nonce / REJECT reason）', async () => {
  const a = await fresh();
  const cases = [
    [{ decision: 'MAYBE', expectedPayloadHash: a.payloadHash, nonce: 'x' }, 'APPROVAL_DECISION_INVALID'],
    [{ decision: 'APPROVE', nonce: 'x' }, 'APPROVAL_PAYLOAD_HASH_REQUIRED'],
    [{ decision: 'APPROVE', expectedPayloadHash: a.payloadHash }, 'APPROVAL_NONCE_REQUIRED'],
    [{ decision: 'REJECT', expectedPayloadHash: a.payloadHash, nonce: 'x', reason: 'no' }, 'APPROVAL_DECISION_INVALID'],
  ];
  for (const [body, code] of cases) {
    const res = await decide(a.approvalId, approver, body);
    assert.equal(res.statusCode, 400, JSON.stringify(body));
    assert.equal(res.json().error.code, code);
  }
});

test('正常批准（单票 kind）：ACTIVATION_PENDING、nonce 消费、审计与 outbox 同事务；重复 nonce 先于状态检查返回首次结果 200（E-10 9）', async () => {
  const a = await freshSingleVote();
  const automationApprover = user('u.approver', SEC_APPROVAL_APPROVER_ROLES.automation);
  const n = (await nonceFor(app, a.approvalId, automationApprover)).json();
  assert.ok(n.nonce);
  const ok = await decide(a.approvalId, automationApprover, { decision: 'APPROVE', expectedPayloadHash: a.payloadHash, nonce: n.nonce });
  assert.equal(ok.statusCode, 200, ok.body);
  assert.equal(ok.json().status, 'APPROVED');
  assert.equal(ok.json().activationState, 'ACTIVATION_PENDING');
  const r = await row(a.approvalId);
  assert.equal(r.status, 'APPROVED');
  assert.equal(r.payload_hash_result, 'MATCH');
  const nonceRow = (await pool.query('SELECT consumed_at FROM approval_nonce WHERE approval_id=$1', [a.approvalId])).rows[0];
  assert.ok(nonceRow.consumed_at);
  const replay = await decide(a.approvalId, automationApprover, { decision: 'APPROVE', expectedPayloadHash: a.payloadHash, nonce: n.nonce });
  assert.equal(replay.statusCode, 200, replay.body);
  assert.equal(replay.json().idempotentReplay, true);
  assert.equal(replay.json().status, 'APPROVED');
  const again = await decide(a.approvalId, automationApprover, { decision: 'APPROVE', expectedPayloadHash: a.payloadHash, nonce: 'another' });
  assert.equal(again.statusCode, 409);
  assert.equal(again.json().error.code, 'APPROVAL_NOT_PENDING');
  const events = (await pool.query('SELECT event_type FROM outbox_events WHERE aggregate_id=$1', [a.approvalId])).rows.map((e) => e.event_type).sort();
  assert.deepEqual(events, ['approval.created.v1', 'approval.decided.v1']);
  const audits = await authzRows(pool, `approval:${a.approvalId}`);
  assert.ok(audits.some((x) => x.allowed && x.scope.reason === 'APPROVAL_DECIDED' && x.action === 'sec.approval.decide'));
});

test('admin 也能审批（Q-01）；REJECT 需理由', async () => {
  const a = await fresh();
  const admin = user('u.admin', 'admin');
  const n = (await nonceFor(app, a.approvalId, admin)).json();
  const res = await decide(a.approvalId, admin, { decision: 'REJECT', expectedPayloadHash: a.payloadHash, nonce: n.nonce, reason: '能力范围过大' });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().status, 'REJECTED');
  assert.equal((await row(a.approvalId)).activation_state, 'N/A');
});

test('E-10 12 SoD：申请人（含 admin）不得批准或拒绝；订阅 owner.userId 不得审批', async () => {
  const client = await pool.connect();
  let grantId; let subId;
  try {
    await client.query('BEGIN');
    const ctx = { principalId: 'u.requester', tenantIds: ['tenant-a'], auditPool: pool };
    const p = grantPayload();
    grantId = (await createApproval(client, ctx, { kind: 'market-agent-grant', tenantId: 'tenant-a', subjectType: 'USAGE_GRANT', subjectRef: grantRef(), payload: p })).approvalId;
    const sp = subscriptionPayload();
    subId = (await createApproval(client, ctx, { kind: 'market-automation-subscribe', tenantId: 'tenant-a', subjectType: 'AUTOMATION_SUBSCRIPTION', subjectRef: `sub.${grantRef().slice(4)}`, payload: sp, payloadHash: approvalPayloadHash(sp) })).approvalId;
    await client.query('COMMIT');
  } finally { client.release(); }
  const self = user(' U.Requester ', 'admin');
  const n1 = await nonceFor(app, grantId, self);
  assert.equal(n1.statusCode, 403);
  assert.equal(n1.json().error.code, 'APPROVAL_SOD_VIOLATION');
  for (const decision of ['APPROVE', 'REJECT']) {
    const r = await decide(grantId, self, { decision, expectedPayloadHash: 'sha256:x', nonce: 'whatever', reason: '自己审自己' });
    assert.equal(r.statusCode, 403, decision);
    assert.equal(r.json().error.code, 'APPROVAL_SOD_VIOLATION');
  }
  const owner = user('u.owner', SEC_APPROVAL_APPROVER_ROLES.automation);
  const n2 = await nonceFor(app, subId, owner);
  assert.equal(n2.statusCode, 403);
  assert.equal(n2.json().error.code, 'APPROVAL_SOD_VIOLATION');
});

test('E-10 13 nonce：别人的 nonce / 不存在 → INVALID；过期 → EXPIRED；最多 3 个未消费', async () => {
  const a = await fresh();
  const other = user('u.other');
  const theirs = (await nonceFor(app, a.approvalId, other)).json().nonce;
  const r1 = await decide(a.approvalId, approver, { decision: 'APPROVE', expectedPayloadHash: a.payloadHash, nonce: theirs });
  assert.equal(r1.json().error.code, 'APPROVAL_NONCE_INVALID');
  const r2 = await decide(a.approvalId, approver, { decision: 'APPROVE', expectedPayloadHash: a.payloadHash, nonce: 'nope' });
  assert.equal(r2.json().error.code, 'APPROVAL_NONCE_INVALID');
  const mine = (await nonceFor(app, a.approvalId, approver)).json().nonce;
  await pool.query("UPDATE approval_nonce SET expires_at = now() - interval '1 second' WHERE approval_id=$1 AND approver_principal_id='u.approver'", [a.approvalId]);
  const r3 = await decide(a.approvalId, approver, { decision: 'APPROVE', expectedPayloadHash: a.payloadHash, nonce: mine });
  assert.equal(r3.json().error.code, 'APPROVAL_NONCE_EXPIRED');
  for (let i = 0; i < 5; i += 1) assert.equal((await nonceFor(app, a.approvalId, approver)).statusCode, 200);
  const open = (await pool.query("SELECT count(*)::int AS n FROM approval_nonce WHERE approval_id=$1 AND approver_principal_id='u.approver' AND consumed_at IS NULL", [a.approvalId])).rows[0].n;
  assert.equal(open, 3);
  const plain = (await pool.query('SELECT nonce_hash FROM approval_nonce WHERE approval_id=$1', [a.approvalId])).rows;
  assert.ok(plain.every((x) => /^[0-9a-f]{64}$/.test(x.nonce_hash)));
});

test('E-1 (b)：expectedPayloadHash 不符 → 409，状态仍 PENDING、无 decision 行、nonce 未消费、拒绝审计 payloadHashResult=MISMATCH', async () => {
  const a = await fresh();
  const n = (await nonceFor(app, a.approvalId, approver)).json().nonce;
  const res = await decide(a.approvalId, approver, { decision: 'APPROVE', expectedPayloadHash: 'sha256:' + '0'.repeat(64), nonce: n });
  assert.equal(res.statusCode, 409);
  assert.equal(res.json().error.code, 'GRANT_APPROVAL_PAYLOAD_MISMATCH');
  assert.equal((await row(a.approvalId)).status, 'PENDING');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM approval_decisions WHERE approval_id=$1', [a.approvalId])).rows[0].n, 0);
  assert.equal((await pool.query('SELECT consumed_at FROM approval_nonce WHERE approval_id=$1', [a.approvalId])).rows[0].consumed_at, null);
  const audits = await authzRows(pool, `approval:${a.approvalId}`);
  assert.ok(audits.some((x) => !x.allowed && x.scope.dataScope.payloadHashResult === 'MISMATCH'));
});

test('E-1 (a)：存储 payload 被篡改 → STALE（D-02，原 INVALIDATED）先提交再 409，outbox approval.invalidated.v1', async () => {
  const a = await fresh();
  const n = (await nonceFor(app, a.approvalId, approver)).json().nonce;
  await pool.query(`UPDATE approvals SET payload = jsonb_set(payload, '{purpose}', '"被篡改"') WHERE id=$1`, [a.approvalId]);
  const res = await decide(a.approvalId, approver, { decision: 'APPROVE', expectedPayloadHash: a.payloadHash, nonce: n });
  assert.equal(res.statusCode, 409);
  assert.equal(res.json().error.code, 'GRANT_APPROVAL_PAYLOAD_MISMATCH');
  assert.equal(res.json().error.details?.status, 'STALE');
  const r = await row(a.approvalId);
  assert.equal(r.status, 'STALE');
  assert.equal(r.status_raw, null, '新写路径不需要把 STALE 记成历史原值');
  assert.equal(r.invalid_reason, 'PAYLOAD_TAMPERED');
  assert.equal(r.payload_hash_result, 'MISMATCH');
  const events = (await pool.query('SELECT event_type FROM outbox_events WHERE aggregate_id=$1', [a.approvalId])).rows.map((e) => e.event_type);
  assert.ok(events.includes('approval.invalidated.v1'));
});

test('E-10 11 / E-11：决策时已过期 → 先提交 EXPIRED（含 outbox）再 409 APPROVAL_EXPIRED', async () => {
  const a = await fresh();
  const n = (await nonceFor(app, a.approvalId, approver)).json().nonce;
  await pool.query("UPDATE approvals SET expires_at = now() - interval '1 second' WHERE id=$1", [a.approvalId]);
  const res = await decide(a.approvalId, approver, { decision: 'APPROVE', expectedPayloadHash: a.payloadHash, nonce: n });
  assert.equal(res.statusCode, 409);
  assert.equal(res.json().error.code, 'APPROVAL_EXPIRED');
  assert.equal((await row(a.approvalId)).status, 'EXPIRED');
  const events = (await pool.query('SELECT event_type FROM outbox_events WHERE aggregate_id=$1', [a.approvalId])).rows.map((e) => e.event_type);
  assert.ok(events.includes('approval.expired.v1'));
});

test('DB 兜底：approval_decisions 申请人 = 审批人被 CHECK 拒绝', async () => {
  const a = await fresh();
  await assert.rejects(
    pool.query("INSERT INTO approval_decisions (id, approval_id, approver_id, decision, requester_principal_id) VALUES ('ad.t', $1, 'Service:Sec ', 'APPROVE', 'service:sec')", [a.approvalId]),
    (e) => e.code === '23514',
  );
});

test('审计写失败 → 503 AUTHZ_AUDIT_UNAVAILABLE，整体回滚（状态不变、nonce 未消费）', async () => {
  const a = await fresh();
  const n = (await nonceFor(app, a.approvalId, approver)).json().nonce;
  await pool.query('ALTER TABLE authz_log RENAME TO authz_log_off');
  try {
    const res = await decide(a.approvalId, approver, { decision: 'APPROVE', expectedPayloadHash: a.payloadHash, nonce: n });
    assert.equal(res.statusCode, 503);
    assert.equal(res.json().error.code, 'AUTHZ_AUDIT_UNAVAILABLE');
  } finally {
    await pool.query('ALTER TABLE authz_log_off RENAME TO authz_log');
  }
  assert.equal((await row(a.approvalId)).status, 'PENDING');
  assert.equal((await pool.query('SELECT consumed_at FROM approval_nonce WHERE approval_id=$1', [a.approvalId])).rows[0].consumed_at, null);
});
