// TC-P1-IMPL-SEC-01 第 3 步：ARC-04 裁定（/workspace/impl-sec01/arc-04-ruling.md）第 3、4、8 条的回归用例。
// §3.2 超期未扫 PENDING 原样再提交 → 惰性过期后新建；§4.2 revisionNo 整数或非空字符串；§8 poolSelector 规则。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { approvalPayloadHash, createApproval, isApprovalError } from '../src/sec-approvals.ts';
import { authzRows, grantPayload, grantRef, listingPayload, makeApp, startDb, subscriptionPayload, svc } from './sec-approvals-fixture.mjs';

let env; let pool; let app;
before(async () => { env = await startDb('arc04'); pool = env.pool; app = await makeApp(pool); });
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
const code = (c) => (e) => isApprovalError(e) && e.code === c && /payload|revisionNo|poolSelector|fleetTags/.test(JSON.stringify(e.details ?? e.message));
const subRef = () => `sub.${grantRef().slice(4)}`;
const subInput = (payload) => ({ kind: 'market-automation-subscribe', tenantId: 'tenant-a', subjectType: 'AUTOMATION_SUBSCRIPTION', subjectRef: subRef(), payload });

test('§3.2 超期未扫的 PENDING 原样再提交（HTTP）：201 新审批；旧行 EXPIRED，带审计与 outbox（source=LAZY_CREATE）', async () => {
  const payload = grantPayload();
  const body = { kind: 'market-agent-grant', tenantId: 'tenant-a', subjectType: 'USAGE_GRANT', subjectRef: grantRef(), payload, payloadHash: approvalPayloadHash(payload) };
  const first = await app.inject({ method: 'POST', url: '/api/v1/approvals', headers: svc, payload: body });
  assert.equal(first.statusCode, 201, first.body);
  const oldId = first.json().approvalId;
  await pool.query("UPDATE approvals SET expires_at = now() - interval '1 second' WHERE id=$1", [oldId]);
  const second = await app.inject({ method: 'POST', url: '/api/v1/approvals', headers: svc, payload: body });
  assert.equal(second.statusCode, 201, second.body);
  assert.notEqual(second.json().approvalId, oldId);
  assert.equal(second.json().status, 'PENDING');
  assert.equal(second.headers['idempotent-replay'], undefined);
  assert.equal((await pool.query('SELECT status FROM approvals WHERE id=$1', [oldId])).rows[0].status, 'EXPIRED');
  const ev = (await pool.query("SELECT payload FROM outbox_events WHERE aggregate_id=$1 AND event_type='approval.expired.v1'", [oldId])).rows;
  assert.equal(ev.length, 1);
  assert.equal(ev[0].payload.source, 'LAZY_CREATE');
  const audits = await authzRows(pool, `approval:${oldId}`);
  assert.ok(audits.some((a) => a.allowed && a.scope.reason === 'APPROVAL_EXPIRED' && a.scope.dataScope.source === 'LAZY_CREATE'));
  // 新审批再原样提交一次 → 正常重放首个新审批。
  const third = await app.inject({ method: 'POST', url: '/api/v1/approvals', headers: svc, payload: body });
  assert.equal(third.statusCode, 200);
  assert.equal(third.json().approvalId, second.json().approvalId);
});

test('§3.2 同一 Idempotency-Key 命中超期未扫的 PENDING：旧行置 EXPIRED，重放响应 status 走投影（EXPIRED），不以 PENDING 返回', async () => {
  const ref = grantRef();
  const input = { kind: 'market-agent-grant', tenantId: 'tenant-a', subjectType: 'USAGE_GRANT', subjectRef: ref, payload: grantPayload(), idempotencyKey: `grant-submit:${ref}:1` };
  const first = await inTx((c) => createApproval(c, ctx(), input));
  await pool.query("UPDATE approvals SET expires_at = now() - interval '1 second' WHERE id=$1", [first.approvalId]);
  const again = await inTx((c) => createApproval(c, ctx(), input));
  assert.equal(again.approvalId, first.approvalId);
  assert.equal(again.idempotentReplay, true);
  assert.equal(again.status, 'EXPIRED');
  assert.equal((await pool.query('SELECT status FROM approvals WHERE id=$1', [first.approvalId])).rows[0].status, 'EXPIRED');
});

test('§3.2 调用方事务回滚 → 惰性过期与新建一起回滚', async () => {
  const ref = grantRef();
  const input = { kind: 'market-agent-grant', tenantId: 'tenant-a', subjectType: 'USAGE_GRANT', subjectRef: ref, payload: grantPayload() };
  const first = await inTx((c) => createApproval(c, ctx(), input));
  await pool.query("UPDATE approvals SET expires_at = now() - interval '1 second' WHERE id=$1", [first.approvalId]);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await createApproval(client, ctx(), input);
    assert.notEqual(out.approvalId, first.approvalId);
    await client.query('ROLLBACK');
  } finally { client.release(); }
  const rows = (await pool.query('SELECT status FROM approvals WHERE subject_ref=$1', [ref])).rows;
  assert.deepEqual(rows.map((r) => r.status), ['PENDING']);
});

test('§4.2 revisionNo：grant / 订阅 listingRef / listing 都接受非空字符串并原样透传；空串与对象拒绝', async () => {
  const g = await inTx((c) => createApproval(c, ctx(), { kind: 'market-agent-grant', tenantId: 'tenant-a', subjectType: 'USAGE_GRANT', subjectRef: grantRef(), payload: grantPayload({ revisionNo: 'lrev_002' }) }));
  assert.equal((await pool.query('SELECT payload FROM approvals WHERE id=$1', [g.approvalId])).rows[0].payload.revisionNo, 'lrev_002');
  const sp = subscriptionPayload();
  sp.listingRef = { ...sp.listingRef, revisionNo: 'lrev_002' };
  const s = await inTx((c) => createApproval(c, ctx(), subInput(sp)));
  assert.equal((await pool.query('SELECT payload FROM approvals WHERE id=$1', [s.approvalId])).rows[0].payload.listingRef.revisionNo, 'lrev_002');
  await inTx((c) => createApproval(c, ctx(), { kind: 'market-listing-review', tenantId: 'tenant-a', subjectType: 'LISTING', subjectRef: 'lst_s3', payload: listingPayload({ revisionNo: 'lrev_002' }) }));
  // 整数与字符串得到不同 payloadHash（JSON 类型敏感，契约 E-12-3）。
  assert.notEqual(approvalPayloadHash(grantPayload({ revisionNo: 3 })), approvalPayloadHash(grantPayload({ revisionNo: '3' })));
  for (const bad of ['', '  ', { n: 1 }, 1.5]) {
    await assert.rejects(inTx((c) => createApproval(c, ctx(), { kind: 'market-agent-grant', tenantId: 'tenant-a', subjectType: 'USAGE_GRANT', subjectRef: grantRef(), payload: grantPayload({ revisionNo: bad }) })), code('APPROVAL_PAYLOAD_INVALID'), JSON.stringify(bad));
    const bs = subscriptionPayload();
    bs.listingRef = { ...bs.listingRef, revisionNo: bad };
    await assert.rejects(inTx((c) => createApproval(c, ctx(), subInput(bs))), code('APPROVAL_PAYLOAD_INVALID'), JSON.stringify(bad));
  }
});

test('§8 poolSelector：任何模式 poolId 必填；mode 只能 POOL/TAGS；TAGS 要求非空 fleetTags', async () => {
  const bad = [
    { mode: 'TAGS', fleetTags: ['plant-shanghai'] },
    { mode: 'POOL' },
    { mode: 'POOL', poolId: '' },
    { mode: 'ANY', poolId: 'pool.quality' },
    { poolId: 'pool.quality' },
    { mode: 'TAGS', poolId: 'pool.quality' },
    { mode: 'TAGS', poolId: 'pool.quality', fleetTags: [] },
    { mode: 'TAGS', poolId: 'pool.quality', fleetTags: [''] },
  ];
  for (const poolSelector of bad) {
    await assert.rejects(inTx((c) => createApproval(c, ctx(), subInput(subscriptionPayload({ poolSelector })))), code('APPROVAL_PAYLOAD_INVALID'), JSON.stringify(poolSelector));
  }
  await inTx((c) => createApproval(c, ctx(), subInput(subscriptionPayload({ poolSelector: { mode: 'POOL', poolId: 'pool.quality' } }))));
  await inTx((c) => createApproval(c, ctx(), subInput(subscriptionPayload({ poolSelector: { mode: 'TAGS', poolId: 'pool.quality', fleetTags: ['plant-shanghai'] } }))));
});
