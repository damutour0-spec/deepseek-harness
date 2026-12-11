// TC-P1-IMPL-SEC-01：读（GET 不写库，E-11）、撤回、invalidate、过期 sweep（Q-09 / E-11）。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { APPROVAL_SWEEP_ROLES, SEC_APPROVAL_SWEEP_BATCH_LIMIT, SEC_APPROVAL_SWEEP_PATH, consumeApproval, createApproval, invalidateApproval, getApprovalForSubject, sweepExpiredApprovals } from '../src/sec-approvals.ts';
import { authzRows, createGrantHttp, grantPayload, grantRef, makeApp, nonceFor, startDb, user } from './sec-approvals-fixture.mjs';

let env; let pool; let app;
before(async () => { env = await startDb('lifecycle'); pool = env.pool; app = await makeApp(pool); });
after(async () => { await app?.close(); await env?.stop(); });

const reader = user('u.reader', 'mkt-listing-reviewer');
async function fresh() { const r = await createGrantHttp(app); assert.equal(r.statusCode, 201, r.body); return r.json(); }
const status = async (id) => (await pool.query('SELECT status FROM approvals WHERE id=$1', [id])).rows[0].status;
const expire = (id) => pool.query("UPDATE approvals SET expires_at = now() - interval '1 second' WHERE id=$1", [id]);
/** 进程内创建一条“申请人记为人”的审批（HTTP 创建只放行 sec 服务身份，见 Q-04）。 */
async function freshFor(requester) {
  const payload = grantPayload();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const created = await createApproval(client, { principalId: requester, tenantIds: ['tenant-a'], requestId: 'delegation-test' }, {
      kind: 'market-agent-grant', tenantId: 'tenant-a', subjectType: 'USAGE_GRANT', subjectRef: grantRef(), payload,
    });
    await client.query('COMMIT');
    return created;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}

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
    assert.equal(ok.json().status, 'REVOKED');
    const again = await app.inject({ method: 'POST', url: `/api/v1/approvals/${a.approvalId}/withdraw`, headers: { 'x-service': 'sec' } });
    assert.equal(again.json().idempotentReplay, true);
  } finally { delete process.env.SEC_APPROVAL_WITHDRAW_ENABLED; }
  assert.equal(await status(a.approvalId), 'REVOKED');
});

test('E-12-4a 方案 B：同租户 mkt.*.manage 代申请人撤回，审计记录操作人与申请人', async () => {
  process.env.SEC_APPROVAL_WITHDRAW_ENABLED = 'true';
  const withPerm = (headers, permissions) => ({ ...headers, 'x-permissions': permissions });
  try {
    const a = await freshFor('u.applicant');
    // 能力投影：代撤人在详情里能看到 canWithdraw（默认角色可读审批）。
    const detail = await app.inject({ method: 'GET', url: `/api/v1/approvals/${a.approvalId}`, headers: withPerm(user('u.manager'), 'mkt.grant.manage') });
    assert.equal(detail.statusCode, 200, detail.body);
    assert.equal(detail.json().capabilities.canWithdraw, true);

    // 同租户但只有读权限（mkt.grant.read）→ 403，审批保持 PENDING。
    const denied = await app.inject({
      method: 'POST', url: `/api/v1/approvals/${a.approvalId}/withdraw`,
      headers: withPerm(user('u.other', 'viewer'), 'mkt.grant.read'), payload: { reason: '越权尝试' },
    });
    assert.equal(denied.statusCode, 403, denied.body);
    assert.equal(denied.json().error.code, 'AUTHZ_DENIED');
    assert.equal(await status(a.approvalId), 'PENDING');

    // 跨租户即使持有 mkt.*.manage → 404（preRead 防枚举）。
    const cross = await app.inject({
      method: 'POST', url: `/api/v1/approvals/${a.approvalId}/withdraw`,
      headers: withPerm(user('u.other', 'mkt-grant-approver', 'tenant-b'), 'mkt.automation.manage'), payload: { reason: '跨租户' },
    });
    assert.equal(cross.statusCode, 404, cross.body);

    // 同租户持 mkt.automation.manage（任意 mkt.<domain>.manage 均可）→ 代撤成功。
    const ok = await app.inject({
      method: 'POST', url: `/api/v1/approvals/${a.approvalId}/withdraw`,
      headers: withPerm(user('u.manager'), 'mkt.automation.manage'), payload: { reason: '申请人已离职' },
    });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.equal(ok.json().status, 'REVOKED');
    assert.equal(ok.json().withdrawnBy, 'u.manager');
    assert.equal(ok.json().onBehalfOf, 'u.applicant');
    assert.equal(ok.json().withdrawMode, 'DELEGATED');
    assert.equal(await status(a.approvalId), 'REVOKED');

    // 审计：user_id 是操作人，data_scope.onBehalfOf 是申请人。状态词表已迁移（REVOKED），
    // 审计 reason 保留 'APPROVAL_WITHDRAWN'（审计标签不在 D-02 拍板范围，事件类型同）。
    const audit = (await authzRows(pool, `approval:${a.approvalId}`)).find((r) => r.allowed && r.scope.reason === 'APPROVAL_WITHDRAWN');
    assert.ok(audit, 'withdrawal audit row must exist');
    assert.equal(audit.user_id, 'u.manager');
    assert.equal(audit.scope.dataScope.onBehalfOf, 'u.applicant');
    assert.equal(audit.scope.dataScope.withdrawMode, 'DELEGATED');
    assert.equal(audit.scope.dataScope.delegatePermission, 'mkt.automation.manage');
    assert.equal(audit.scope.dataScope.kind, 'market-agent-grant');
    const event = (await pool.query("SELECT payload FROM outbox_events WHERE aggregate_id=$1 AND event_type='approval.withdrawn.v1'", [a.approvalId])).rows[0];
    assert.equal(event.payload.actor, 'u.manager');
    assert.equal(event.payload.onBehalfOf, 'u.applicant');
    assert.equal(event.payload.withdrawMode, 'DELEGATED');

    // 同一代撤人重复调用 → 幂等回放（鉴权先于状态判断）。
    const again = await app.inject({ method: 'POST', url: `/api/v1/approvals/${a.approvalId}/withdraw`, headers: withPerm(user('u.manager'), 'mkt.grant.manage') });
    assert.equal(again.statusCode, 200, again.body);
    assert.equal(again.json().idempotentReplay, true);

    // 申请人本人撤回保持原行为，响应标 SELF。
    const b = await freshFor('u.applicant');
    const self = await app.inject({ method: 'POST', url: `/api/v1/approvals/${b.approvalId}/withdraw`, headers: user('u.applicant', 'viewer'), payload: { reason: '本人撤回' } });
    assert.equal(self.statusCode, 200, self.body);
    assert.equal(self.json().withdrawMode, 'SELF');
    assert.equal(self.json().withdrawnBy, 'u.applicant');
    assert.equal(self.json().onBehalfOf, 'u.applicant');
  } finally { delete process.env.SEC_APPROVAL_WITHDRAW_ENABLED; }
});

test('invalidateApproval（D-02）：PENDING → STALE；APPROVED+ACTIVATION_PENDING → STALE+PARAM_CHANGED；getApprovalForSubject', async () => {
  const a = await fresh();
  const b = await fresh();
  const approver = user('u.approver');
  const n = (await nonceFor(app, b.approvalId, approver)).json().nonce;
  const d = await app.inject({ method: 'POST', url: `/api/v1/approvals/${b.approvalId}/decide`, headers: approver, payload: { decision: 'APPROVE', expectedPayloadHash: b.payloadHash, nonce: n } });
  assert.equal(d.statusCode, 200, d.body);
  // 四眼：grant 需第二名不同审批人；只有两票后才是 APPROVED + ACTIVATION_PENDING。
  const approver2 = user('u.approver2');
  const n2 = (await nonceFor(app, b.approvalId, approver2)).json().nonce;
  const d2 = await app.inject({ method: 'POST', url: `/api/v1/approvals/${b.approvalId}/decide`, headers: approver2, payload: { decision: 'APPROVE', expectedPayloadHash: b.payloadHash, nonce: n2 } });
  assert.equal(d2.statusCode, 200, d2.body);
  assert.equal(d2.json().status, 'APPROVED');
  assert.equal(d2.json().activationState, 'ACTIVATION_PENDING');
  const ctx = { principalId: 'service:mkt-inproc', tenantIds: ['tenant-a'] };
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const r1 = await invalidateApproval(client, ctx, { approvalId: a.approvalId, reason: 'PARAM_CHANGED' });
    const r2 = await invalidateApproval(client, ctx, { approvalId: b.approvalId, reason: 'PARAM_CHANGED' });
    const r3 = await invalidateApproval(client, ctx, { approvalId: a.approvalId, reason: 'PARAM_CHANGED' });
    await client.query('COMMIT');
    assert.equal(r1.status, 'STALE');
    assert.equal(r2.activationState, 'PARAM_CHANGED');
    assert.equal(r3.idempotentReplay, true);
  } finally { client.release(); }
  const row = (await pool.query('SELECT subject_ref FROM approvals WHERE id=$1', [b.approvalId])).rows[0];
  const s = await getApprovalForSubject(pool, 'tenant-a', 'market-agent-grant', row.subject_ref);
  assert.equal(s.approvalId, b.approvalId);
  assert.equal(s.status, 'STALE');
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

test('consumeApproval（D-02 CONSUMED）：APPROVED→CONSUMED 幂等、换 executionId 409、审计写 canonical sec.approval.consume', async () => {
  const a = await fresh();
  const ctx = { principalId: 'service:sec', tenantIds: ['tenant-a'], requestId: 'consume-test' };
  // PENDING 不可消费（S4：只有 APPROVED 的审批能被 ActionExecution 原子消费）。
  const pending = await pool.connect();
  try {
    await assert.rejects((async () => {
      await pending.query('BEGIN');
      try { await consumeApproval(pending, ctx, { approvalId: a.approvalId, actionExecutionId: 'axe.early' }); } finally { await pending.query('ROLLBACK'); }
    })(), (error) => error.code === 'APPROVAL_NOT_PENDING');
  } finally { pending.release(); }

  const approver = user('u.approver');
  const nonce = (await nonceFor(app, a.approvalId, approver)).json().nonce;
  const decided = await app.inject({
    method: 'POST', url: `/api/v1/approvals/${a.approvalId}/decide`, headers: approver,
    payload: { decision: 'APPROVE', expectedPayloadHash: a.payloadHash, nonce },
  });
  assert.equal(decided.statusCode, 200, decided.body);
  // 四眼：grant 第一票后仍 PENDING；第二票由另一名审批人完成后才可消费。
  const approver2 = user('u.approver2');
  const nonce2 = (await nonceFor(app, a.approvalId, approver2)).json().nonce;
  const decided2 = await app.inject({
    method: 'POST', url: `/api/v1/approvals/${a.approvalId}/decide`, headers: approver2,
    payload: { decision: 'APPROVE', expectedPayloadHash: a.payloadHash, nonce: nonce2 },
  });
  assert.equal(decided2.statusCode, 200, decided2.body);
  assert.equal(decided2.json().status, 'APPROVED');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const first = await consumeApproval(client, ctx, { approvalId: a.approvalId, actionExecutionId: 'axe.1' });
    const again = await consumeApproval(client, ctx, { approvalId: a.approvalId, actionExecutionId: 'axe.1' });
    await client.query('COMMIT');
    assert.equal(first.status, 'CONSUMED');
    assert.equal(first.idempotentReplay, false);
    assert.equal(again.idempotentReplay, true);
    assert.equal(again.actionExecutionId, 'axe.1');
  } finally { client.release(); }

  const row = (await pool.query('SELECT status, consumed_at, action_execution_id FROM approvals WHERE id=$1', [a.approvalId])).rows[0];
  assert.equal(row.status, 'CONSUMED');
  assert.ok(row.consumed_at);
  assert.equal(row.action_execution_id, 'axe.1');
  const audits = await authzRows(pool, `approval:${a.approvalId}`);
  assert.ok(audits.some((r) => r.allowed && r.action === 'sec.approval.consume'), 'consume audit must use the canonical action');
  const event = (await pool.query("SELECT payload FROM outbox_events WHERE aggregate_id=$1 AND event_type='approval.consumed.v1'", [a.approvalId])).rows[0];
  assert.equal(event.payload.actionExecutionId, 'axe.1');

  // 换一个 actionExecutionId 重消费 → 409 APPROVAL_ALREADY_CONSUMED（一个 ActorExecution 只能消费一次）。
  const other = await pool.connect();
  try {
    await assert.rejects((async () => {
      await other.query('BEGIN');
      try { await consumeApproval(other, ctx, { approvalId: a.approvalId, actionExecutionId: 'axe.2' }); } finally { await other.query('ROLLBACK'); }
    })(), (error) => error.code === 'APPROVAL_ALREADY_CONSUMED');
  } finally { other.release(); }
});
