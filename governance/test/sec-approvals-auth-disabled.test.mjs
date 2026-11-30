// TC-P1-IMPL-SEC-01 第 3 步：AUTH_DISABLED=true 用例（ARC-04 §1.3 (a)–(d)；先例 decision-log-2026-11-13.md:388 SEC-06）。
// 本文件独立进程运行（node --test 默认按文件隔离），只在本文件内设置 AUTH_DISABLED=true。
// 钩子按 index.ts:74 注入 dev admin（无 tenantIds）。行为保持现状：跳过调用者租户成员资格比较；存在性、payload.tenantId、SoD、nonce、payloadHash、过期照常。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { approvalPayloadHash, createApproval } from '../src/sec-approvals.ts';
import { grantPayload, grantRef, makeApp, startDb, subscriptionPayload } from './sec-approvals-fixture.mjs';

process.env.AUTH_DISABLED = 'true';
let env; let pool; let app;
before(async () => { env = await startDb('authdisabled'); pool = env.pool; app = await makeApp(pool, { devAuth: true }); });
after(async () => { await app?.close(); await env?.stop(); delete process.env.AUTH_DISABLED; });

/** 非 dev 的申请人在指定租户建一条 grant 审批（进程内，模拟 MKT）。 */
async function seed(tenantId, payloadOver = {}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await createApproval(client, { principalId: 'u.requester', tenantIds: 'ANY', auditPool: pool }, {
      kind: 'market-agent-grant', tenantId, subjectType: 'USAGE_GRANT', subjectRef: grantRef(), payload: grantPayload({ tenantId, ...payloadOver }),
    });
    await client.query('COMMIT');
    return out;
  } finally { client.release(); }
}
/** 非 dev 的申请人在指定租户建一条单票订阅审批（AUTH_DISABLED 下只有一个 dev 身份，四眼 kind 无法凑齐两人）。 */
async function seedSubscription(tenantId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await createApproval(client, { principalId: 'u.requester', tenantIds: 'ANY', auditPool: pool }, {
      kind: 'market-automation-subscribe', tenantId, subjectType: 'AUTOMATION_SUBSCRIPTION',
      subjectRef: `sub.${grantRef().slice(4)}`, payload: subscriptionPayload({ tenantId }),
    });
    await client.query('COMMIT');
    return out;
  } finally { client.release(); }
}
const post = (url, payload) => app.inject({ method: 'POST', url, payload });
const get = (url) => app.inject({ method: 'GET', url });
const nonce = async (id) => (await post(`/api/v1/approvals/${id}/decision-nonce`)).json().nonce;

test('(a) 不带 tenantId 选择器可读取并决策非 default 租户的审批；带选择器只返回该租户', async () => {
  const a = await seedSubscription('tenant-x');
  const b = await seed('tenant-y');
  const all = (await get('/api/v1/approvals?limit=200')).json().items.map((i) => i.approvalId);
  assert.ok(all.includes(a.approvalId) && all.includes(b.approvalId));
  const onlyX = (await get('/api/v1/approvals?tenantId=tenant-x&limit=200')).json().items;
  assert.ok(onlyX.length >= 1 && onlyX.every((i) => i.tenantId === 'tenant-x'));
  const detail = await get(`/api/v1/approvals/${a.approvalId}`);
  assert.equal(detail.statusCode, 200);
  assert.equal(detail.json().capabilities.canDecide, true);
  assert.equal((await get('/api/v1/approvals/apr.not-there')).statusCode, 404);
  const n = await nonce(a.approvalId);
  const res = await post(`/api/v1/approvals/${a.approvalId}/decide`, { decision: 'APPROVE', expectedPayloadHash: a.payloadHash, nonce: n });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().status, 'APPROVED');
  const row = (await pool.query('SELECT approver_id FROM approval_decisions WHERE approval_id=$1', [a.approvalId])).rows[0];
  assert.equal(row.approver_id, 'dev');
});

test('(b) dev 经 HTTP 创建后，dev 自己下发 nonce 或决策 → 403 APPROVAL_SOD_VIOLATION；直接 INSERT 被 DB CHECK 拒绝（23514）', async () => {
  const payload = grantPayload({ tenantId: 'tenant-x' });
  const created = await post('/api/v1/approvals', { kind: 'market-agent-grant', tenantId: 'tenant-x', subjectType: 'USAGE_GRANT', subjectRef: grantRef(), payload, payloadHash: approvalPayloadHash(payload) });
  assert.equal(created.statusCode, 201, created.body);
  const id = created.json().approvalId;
  assert.equal((await pool.query('SELECT requester_principal_id FROM approvals WHERE id=$1', [id])).rows[0].requester_principal_id, 'dev');
  const n = await post(`/api/v1/approvals/${id}/decision-nonce`);
  assert.equal(n.statusCode, 403);
  assert.equal(n.json().error.code, 'APPROVAL_SOD_VIOLATION');
  for (const decision of ['APPROVE', 'REJECT']) {
    const d = await post(`/api/v1/approvals/${id}/decide`, { decision, expectedPayloadHash: created.json().payloadHash, nonce: 'x', reason: '自审自批' });
    assert.equal(d.statusCode, 403, decision);
    assert.equal(d.json().error.code, 'APPROVAL_SOD_VIOLATION');
  }
  await assert.rejects(
    pool.query("INSERT INTO approval_decisions (id, approval_id, approver_id, decision, decision_source, requester_principal_id) VALUES ('ad.dev', $1, 'dev', 'APPROVE', 'API', ' DEV ')", [id]),
    (e) => e.code === '23514',
  );
  assert.equal((await pool.query('SELECT status FROM approvals WHERE id=$1', [id])).rows[0].status, 'PENDING');
});

test('(c) nonce、payloadHash、过期在 AUTH_DISABLED 下照常生效', async () => {
  const a = await seed('tenant-x');
  const bad = await post(`/api/v1/approvals/${a.approvalId}/decide`, { decision: 'APPROVE', expectedPayloadHash: a.payloadHash, nonce: 'not-issued' });
  assert.equal(bad.statusCode, 409);
  assert.equal(bad.json().error.code, 'APPROVAL_NONCE_INVALID');
  const n = await nonce(a.approvalId);
  const mismatch = await post(`/api/v1/approvals/${a.approvalId}/decide`, { decision: 'APPROVE', expectedPayloadHash: 'sha256:' + '0'.repeat(64), nonce: n });
  assert.equal(mismatch.statusCode, 409);
  assert.equal(mismatch.json().error.code, 'GRANT_APPROVAL_PAYLOAD_MISMATCH');
  assert.equal((await pool.query('SELECT status FROM approvals WHERE id=$1', [a.approvalId])).rows[0].status, 'PENDING');
  await pool.query("UPDATE approvals SET expires_at = now() - interval '1 second' WHERE id=$1", [a.approvalId]);
  const expired = await post(`/api/v1/approvals/${a.approvalId}/decide`, { decision: 'APPROVE', expectedPayloadHash: a.payloadHash, nonce: n });
  assert.equal(expired.statusCode, 409);
  assert.equal(expired.json().error.code, 'APPROVAL_EXPIRED');
  assert.equal((await pool.query('SELECT status FROM approvals WHERE id=$1', [a.approvalId])).rows[0].status, 'EXPIRED');
});

test('(d) HTTP 创建时 payload.tenantId ≠ tenantId 仍 400 APPROVAL_PAYLOAD_INVALID', async () => {
  const payload = grantPayload({ tenantId: 'tenant-y' });
  const res = await post('/api/v1/approvals', { kind: 'market-agent-grant', tenantId: 'tenant-x', subjectType: 'USAGE_GRANT', subjectRef: grantRef(), payload });
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().error.code, 'APPROVAL_PAYLOAD_INVALID');
});
