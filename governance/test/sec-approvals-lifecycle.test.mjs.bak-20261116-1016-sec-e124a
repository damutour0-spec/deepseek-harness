// TC-P1-IMPL-SEC-01：读（GET 不写库，E-11）、撤回、invalidate、过期 sweep（Q-09 / E-11）。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { APPROVAL_SWEEP_ROLES, SEC_APPROVAL_SWEEP_BATCH_LIMIT, SEC_APPROVAL_SWEEP_PATH, invalidateApproval, getApprovalForSubject, sweepExpiredApprovals } from '../src/sec-approvals.ts';
import { authzRows, createGrantHttp, makeApp, nonceFor, startDb, user } from './sec-approvals-fixture.mjs';

let env; let pool; let app;
before(async () => { env = await startDb('lifecycle'); pool = env.pool; app = await makeApp(pool); });
after(async () => { await app?.close(); await env?.stop(); });

const reader = user('u.reader', 'mkt-listing-reviewer');
async function fresh() { const r = await createGrantHttp(app); assert.equal(r.statusCode, 201, r.body); return r.json(); }
const status = async (id) => (await pool.query('SELECT status FROM approvals WHERE id=$1', [id])).rows[0].status;
const expire = (id) => pool.query("UPDATE approvals SET expires_at = now() - interval '1 second' WHERE id=$1", [id]);

test('APPROVAL_SWEEP_ROLES 暂定 admin / automation-operator（li 待确认，改动只改常量）', () => {
  assert.deepEqual([...APPROVAL_SWEEP_ROLES], ['admin', 'automation-operator']);
  assert.equal(SEC_APPROVAL_SWEEP_PATH, '/api/v1/approvals/expiry/sweep');
  assert.equal(SEC_APPROVAL_SWEEP_BATCH_LIMIT, 200);
});

test('GET 列表 / 详情：超期 PENDING 投影为 EXPIRED、canDecide=false，库里仍是 PENDING；status=PENDING 筛选排除超期', async () => {
  const a = await fresh();
  const b = await fresh();
  await expire(a.approvalId);
  const detail = await app.inject({ method: 'GET', url: `/api/v1/approvals/${a.approvalId}`, headers: user('u.approver') });
  assert.equal(detail.statusCode, 200, detail.body);
  assert.equal(detail.json().status, 'EXPIRED');
  assert.equal(detail.json().capabilities.canDecide, false);
  assert.equal(detail.json().payloadHashResult, 'MATCH');
  assert.equal(await status(a.approvalId), 'PENDING');
  const pending = (await app.inject({ method: 'GET', url: '/api/v1/approvals?status=PENDING&limit=200', headers: reader })).json().items.map((i) => i.approvalId);
  assert.ok(!pending.includes(a.approvalId));
  assert.ok(pending.includes(b.approvalId));
  const expired = (await app.inject({ method: 'GET', url: '/api/v1/approvals?status=EXPIRED&limit=200', headers: reader })).json().items.map((i) => i.approvalId);
  assert.ok(expired.includes(a.approvalId));
  assert.equal(await status(a.approvalId), 'PENDING');
  const bDetail = (await app.inject({ method: 'GET', url: `/api/v1/approvals/${b.approvalId}`, headers: user('u.approver') })).json();
  assert.equal(bDetail.capabilities.canDecide, true);
});

test('GET 读权限：无审批角色 403；节点 403；未认证 401；跨租户详情 404、列表不可见；分页游标；非法筛选 400', async () => {
  const a = await fresh();
  assert.equal((await app.inject({ method: 'GET', url: '/api/v1/approvals', headers: user('u.v', 'viewer') })).statusCode, 403);
  assert.equal((await app.inject({ method: 'GET', url: '/api/v1/approvals', headers: { 'x-node': 'n1' } })).statusCode, 403);
  assert.equal((await app.inject({ method: 'GET', url: '/api/v1/approvals', headers: { 'x-noauth': '1' } })).statusCode, 401);
  assert.equal((await app.inject({ method: 'GET', url: '/api/v1/approvals', headers: user('u.p', 'viewer') })).statusCode, 403);
  const permitted = await app.inject({ method: 'GET', url: '/api/v1/approvals', headers: { ...user('u.p', 'viewer'), 'x-permissions': 'sec.approval.read' } });
  assert.equal(permitted.statusCode, 200);
  const cross = await app.inject({ method: 'GET', url: `/api/v1/approvals/${a.approvalId}`, headers: user('u.b', 'admin', 'tenant-b') });
  assert.equal(cross.statusCode, 404);
  const listB = (await app.inject({ method: 'GET', url: '/api/v1/approvals', headers: user('u.b', 'admin', 'tenant-b') })).json();
  assert.equal(listB.items.length, 0);
  assert.equal((await app.inject({ method: 'GET', url: '/api/v1/approvals?tenantId=tenant-b', headers: reader })).statusCode, 403);
  assert.equal((await app.inject({ method: 'GET', url: '/api/v1/approvals?status=pending', headers: reader })).json().error.code, 'APPROVAL_QUERY_INVALID');
  assert.equal((await app.inject({ method: 'GET', url: '/api/v1/approvals?limit=201', headers: reader })).statusCode, 400);
  await fresh();
  const p1 = (await app.inject({ method: 'GET', url: '/api/v1/approvals?limit=1', headers: reader })).json();
  assert.equal(p1.items.length, 1);
  assert.ok(p1.nextCursor);
  const p2 = (await app.inject({ method: 'GET', url: `/api/v1/approvals?limit=1&cursor=${p1.nextCursor}`, headers: reader })).json();
  assert.notEqual(p2.items[0].approvalId, p1.items[0].approvalId);
  const sec = await app.inject({ method: 'GET', url: '/api/v1/approvals', headers: { 'x-service': 'sec' } });
  assert.equal(sec.statusCode, 200);
});

test('nonce 下发遇到已过期 → 先提交 EXPIRED 再 409（E-11 写路径惰性过期）', async () => {
  const a = await fresh();
  await expire(a.approvalId);
  const res = await nonceFor(app, a.approvalId, user('u.approver'));
  assert.equal(res.statusCode, 409);
  assert.equal(res.json().error.code, 'APPROVAL_EXPIRED');
  assert.equal(await status(a.approvalId), 'EXPIRED');
});

test('撤回：开关默认关 409；打开后只有申请人能撤回，幂等', async () => {
  const a = await fresh();
  const off = await app.inject({ method: 'POST', url: `/api/v1/approvals/${a.approvalId}/withdraw`, headers: { 'x-service': 'sec' } });
  assert.equal(off.statusCode, 409);
  assert.equal(off.json().error.code, 'APPROVAL_WITHDRAWAL_DISABLED');
  process.env.SEC_APPROVAL_WITHDRAW_ENABLED = 'true';
  try {
    const notMine = await app.inject({ method: 'POST', url: `/api/v1/approvals/${a.approvalId}/withdraw`, headers: user('u.approver') });
    assert.equal(notMine.statusCode, 403);
    const ok = await app.inject({ method: 'POST', url: `/api/v1/approvals/${a.approvalId}/withdraw`, headers: { 'x-service': 'sec' }, payload: { reason: '申请人撤回' } });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.equal(ok.json().status, 'WITHDRAWN');
    const again = await app.inject({ method: 'POST', url: `/api/v1/approvals/${a.approvalId}/withdraw`, headers: { 'x-service': 'sec' } });
    assert.equal(again.json().idempotentReplay, true);
  } finally { delete process.env.SEC_APPROVAL_WITHDRAW_ENABLED; }
  assert.equal(await status(a.approvalId), 'WITHDRAWN');
});

test('invalidateApproval：PENDING → INVALIDATED；APPROVED+ACTIVATION_PENDING → INVALIDATED+PARAM_CHANGED；getApprovalForSubject', async () => {
  const a = await fresh();
  const b = await fresh();
  const approver = user('u.approver');
  const n = (await nonceFor(app, b.approvalId, approver)).json().nonce;
  const d = await app.inject({ method: 'POST', url: `/api/v1/approvals/${b.approvalId}/decide`, headers: approver, payload: { decision: 'APPROVE', expectedPayloadHash: b.payloadHash, nonce: n } });
  assert.equal(d.statusCode, 200, d.body);
  const ctx = { principalId: 'service:mkt-inproc', tenantIds: ['tenant-a'] };
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const r1 = await invalidateApproval(client, ctx, { approvalId: a.approvalId, reason: 'PARAM_CHANGED' });
    const r2 = await invalidateApproval(client, ctx, { approvalId: b.approvalId, reason: 'PARAM_CHANGED' });
    const r3 = await invalidateApproval(client, ctx, { approvalId: a.approvalId, reason: 'PARAM_CHANGED' });
    await client.query('COMMIT');
    assert.equal(r1.status, 'INVALIDATED');
    assert.equal(r2.activationState, 'PARAM_CHANGED');
    assert.equal(r3.idempotentReplay, true);
  } finally { client.release(); }
  const row = (await pool.query('SELECT subject_ref FROM approvals WHERE id=$1', [b.approvalId])).rows[0];
  const s = await getApprovalForSubject(pool, 'tenant-a', 'market-agent-grant', row.subject_ref);
  assert.equal(s.approvalId, b.approvalId);
  assert.equal(s.status, 'INVALIDATED');
});

test('sweep 鉴权（N2 / RUN-01）：节点、服务 403；未认证 401；非 APPROVAL_SWEEP_ROLES 403；拒绝均写审计', async () => {
  const cases = [[{ 'x-node': 'n1' }, 403], [{ 'x-service': 'sec' }, 403], [{ 'x-noauth': '1' }, 401], [user('u.approver', 'mkt-grant-approver'), 403]];
  for (const [headers, code] of cases) {
    const res = await app.inject({ method: 'POST', url: SEC_APPROVAL_SWEEP_PATH, headers });
    assert.equal(res.statusCode, code, JSON.stringify(headers));
  }
  const denies = (await authzRows(pool, 'approval:*')).filter((r) => !r.allowed);
  assert.ok(denies.length >= 4);
  for (const role of APPROVAL_SWEEP_ROLES) {
    const res = await app.inject({ method: 'POST', url: SEC_APPROVAL_SWEEP_PATH, headers: user('u.ops', role) });
    assert.equal(res.statusCode, 200, `${role} ${res.body}`);
  }
});

test('sweep：只收超期 PENDING，同事务审计 + outbox；忽略请求体 now；每批 ≤200，剩余下次继续', async () => {
  const a = await fresh();
  const b = await fresh();
  await expire(a.approvalId);
  const res = await app.inject({ method: 'POST', url: SEC_APPROVAL_SWEEP_PATH, headers: user('u.ops', 'admin'), payload: { now: '2999-01-01T00:00:00Z' } });
  assert.equal(res.statusCode, 200, res.body);
  assert.ok(res.json().expired.includes(a.approvalId));
  assert.ok(!res.json().expired.includes(b.approvalId));
  assert.equal(await status(a.approvalId), 'EXPIRED');
  assert.equal(await status(b.approvalId), 'PENDING');
  const ev = (await pool.query("SELECT count(*)::int AS n FROM outbox_events WHERE aggregate_id=$1 AND event_type='approval.expired.v1'", [a.approvalId])).rows[0].n;
  assert.equal(ev, 1);
  const audit = await authzRows(pool, `approval:${a.approvalId}`);
  assert.ok(audit.some((r) => r.allowed && r.scope.reason === 'APPROVAL_EXPIRED' && r.scope.dataScope.source === 'SWEEP'));
  // 批量上限：直接插 205 条超期 PENDING（测试夹具写表，非生产路径）。
  const values = [];
  for (let i = 0; i < 205; i += 1) values.push(`('apr.bulk.${i}','tenant-a','market-agent-grant','agr.bulk${i}','PENDING', now() - interval '1 minute')`);
  await pool.query(`INSERT INTO approvals (id, tenant_id, approval_type, subject_ref, status, expires_at) VALUES ${values.join(',')}`);
  const first = await sweepExpiredApprovals(pool, { tenantId: 'tenant-a', actor: 'u.ops', requestId: 't' });
  assert.equal(first.count, 200);
  const second = await sweepExpiredApprovals(pool, { tenantId: 'tenant-a', actor: 'u.ops', requestId: 't' });
  assert.equal(second.count, 5);
  const other = await sweepExpiredApprovals(pool, { tenantId: 'tenant-b', actor: 'u.ops', requestId: 't' });
  assert.equal(other.count, 0);
});
