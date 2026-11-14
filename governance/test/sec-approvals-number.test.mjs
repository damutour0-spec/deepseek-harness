// TC-P1-IMPL-SEC-01 第 3 步追加：QA N1（架构师改判版，Manager 转达）。
// 接受有限小数（订阅 failurePolicy.alert.onFailureRate=0.2，automation-subscription-contract.md:88）；
// 保留：非有限数、超出安全范围的整数 → 400；新增：-0 在顶层和任何嵌套位置 → 400 APPROVAL_PAYLOAD_INVALID。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { approvalPayloadHash, createApproval, isApprovalError, normalizeApprovalPayload } from '../src/sec-approvals.ts';
import { grantPayload, grantRef, listingPayload, makeApp, nonceFor, startDb, subscriptionPayload, svc, user } from './sec-approvals-fixture.mjs';

let env; let pool; let app;
before(async () => { env = await startDb('number'); pool = env.pool; app = await makeApp(pool); });
after(async () => { await app?.close(); await env?.stop(); });

const ctx = { principalId: 'u.requester', tenantIds: ['tenant-a'], auditPool: pool };
async function create(input) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await createApproval(client, ctx, input);
    await client.query('COMMIT');
    return out;
  } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
}
const grant = (payload) => ({ kind: 'market-agent-grant', tenantId: 'tenant-a', subjectType: 'USAGE_GRANT', subjectRef: grantRef(), payload });
const sub = (payload) => ({ kind: 'market-automation-subscribe', tenantId: 'tenant-a', subjectType: 'AUTOMATION_SUBSCRIPTION', subjectRef: `sub.${grantRef().slice(4)}`, payload });
let lst = 0;
const listing = (payload) => ({ kind: 'market-listing-review', tenantId: 'tenant-a', subjectType: 'LISTING', subjectRef: `lst_num${++lst}`, payload });
const rejectedAt = (path, why = 'must not be -0') => (e) => isApprovalError(e) && e.status === 400 && e.code === 'APPROVAL_PAYLOAD_INVALID' && e.message.includes(path) && e.message.includes(why);
const withRate = (rate) => { const sp = subscriptionPayload(); return { ...sp, failurePolicy: { ...sp.failurePolicy, alert: { channels: ['console', 'wecom'], onFailureRate: rate, window: 10 } } }; };

test('QA N1 (a) onFailureRate:0.2 的订阅 payload 经真实 PG JSONB 写入再读出，复算 hash 与写入时一致，且可正常批准（不被判篡改）', async () => {
  const out = await create(sub(withRate(0.2)));
  assert.equal(out.status, 'PENDING');
  const row = (await pool.query('SELECT payload, payload_hash, payload::text AS raw FROM approvals WHERE id=$1', [out.approvalId])).rows[0];
  assert.equal(row.payload.failurePolicy.alert.onFailureRate, 0.2);
  assert.match(row.raw, /"onFailureRate": 0\.2[,}]/);
  assert.equal(row.payload_hash, out.payloadHash);
  assert.equal(approvalPayloadHash(row.payload), row.payload_hash);
  assert.equal(approvalPayloadHash(withRate(0.2)), row.payload_hash);
  // 决策路径会对存储 payload 复算 hash（E-1(a)），不一致会 INVALIDATED；这里必须正常 APPROVED。
  const approver = user('u.auto-approver', 'mkt-automation-approver');
  const { nonce } = (await nonceFor(app, out.approvalId, approver)).json();
  const res = await app.inject({ method: 'POST', url: `/api/v1/approvals/${out.approvalId}/decide`, headers: approver, payload: { decision: 'APPROVE', expectedPayloadHash: out.payloadHash, nonce } });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().status, 'APPROVED');
});

test('QA N1 (a) 补充：其他有限小数（0.1、1e-7、0.30000000000000004、123.456、-2.5、5e-324）经 JSONB 往返 hash 不变', async () => {
  for (const rate of [0.1, 1e-7, 0.1 + 0.2, 123.456, -2.5, 5e-324]) {
    const out = await create(sub(withRate(rate)));
    const row = (await pool.query('SELECT payload, payload_hash FROM approvals WHERE id=$1', [out.approvalId])).rows[0];
    assert.equal(row.payload.failurePolicy.alert.onFailureRate, rate, String(rate));
    assert.equal(approvalPayloadHash(row.payload), row.payload_hash, String(rate));
  }
});

test('QA N1 保留规则：非有限数、超出安全范围的整数仍 400；有限小数与安全整数接受', () => {
  for (const v of [Infinity, -Infinity, NaN]) assert.throws(() => normalizeApprovalPayload({ a: [{ v }] }), rejectedAt('$.a[0].v', 'must be a finite number'));
  for (const v of [2 ** 53, -(2 ** 53)]) assert.throws(() => normalizeApprovalPayload({ a: { v } }), rejectedAt('$.a.v', 'exceeds the safe integer range'));
  const ok = { r: 0.2, neg: -2.5, z: 0, max: Number.MAX_SAFE_INTEGER, arr: [1.5, { x: -0.001 }] };
  assert.deepEqual(normalizeApprovalPayload(ok), ok);
});

test('QA N1 (b) -0 在顶层、对象内、数组内（含多层）都 400 并报出路径；+0 照常接受', () => {
  assert.throws(() => normalizeApprovalPayload({ n: -0 }), rejectedAt('$.n'));
  assert.throws(() => normalizeApprovalPayload({ a: { b: { c: -0 } } }), rejectedAt('$.a.b.c'));
  assert.throws(() => normalizeApprovalPayload({ arr: [1, [2, -0]] }), rejectedAt('$.arr[1][1]'));
  assert.throws(() => normalizeApprovalPayload({ arr: [{ x: -0 }] }), rejectedAt('$.arr[0].x'));
  assert.throws(() => approvalPayloadHash({ a: [{ b: -0 }] }), rejectedAt('$.a[0].b'));
  assert.deepEqual(normalizeApprovalPayload({ n: 0, a: [0] }), { n: 0, a: [0] });
});

test('QA N1 (b) 三类 kind 经 createApproval：顶层、对象内、数组内的 -0 均 400，不写库', async () => {
  const before = Number((await pool.query('SELECT count(*) FROM approvals')).rows[0].count);
  const gp = grantPayload();
  await assert.rejects(create(grant({ ...gp, revisionNo: -0 })), rejectedAt('$.revisionNo'));
  await assert.rejects(create(grant({ ...gp, owner: { ...gp.owner, weight: -0 } })), rejectedAt('$.owner.weight'));
  await assert.rejects(create(grant({ ...gp, subject: { ...gp.subject, orgPositionIds: ['pos.a', -0] } })), rejectedAt('$.subject.orgPositionIds[1]'));
  await assert.rejects(create(sub(withRate(-0))), rejectedAt('$.failurePolicy.alert.onFailureRate'));
  const sp = subscriptionPayload();
  const skills = [{ ...sp.allowedCapabilities.skills[0], score: -0 }];
  await assert.rejects(create(sub({ ...sp, allowedCapabilities: { ...sp.allowedCapabilities, skills } })), rejectedAt('$.allowedCapabilities.skills[0].score'));
  await assert.rejects(create(listing(listingPayload({ revisionNo: -0 }))), rejectedAt('$.revisionNo'));
  await assert.rejects(create(listing(listingPayload({ tags: ['a', { w: -0 }] }))), rejectedAt('$.tags[1].w'));
  assert.equal(Number((await pool.query('SELECT count(*) FROM approvals')).rows[0].count), before);
});

test('QA N1 (b) HTTP 原始 JSON 中嵌套的 -0 / -0.0 → 400；0.2 → 201', async () => {
  const gp = grantPayload();
  const send = (raw) => app.inject({ method: 'POST', url: '/api/v1/approvals', headers: { ...svc, 'content-type': 'application/json' },
    payload: JSON.stringify({ kind: 'market-agent-grant', tenantId: 'tenant-a', subjectType: 'USAGE_GRANT', subjectRef: grantRef(), payload: { ...gp, extra: { list: ['__N__'] } } }).replace('"__N__"', raw) });
  for (const raw of ['-0', '-0.0', '-0e5']) {
    const res = await send(raw);
    assert.equal(res.statusCode, 400, `${raw}: ${res.body}`);
    assert.equal(res.json().error.code, 'APPROVAL_PAYLOAD_INVALID', raw);
    assert.match(res.json().error.message, /\$\.extra\.list\[0\] must not be -0/, raw);
  }
  assert.equal((await send('0.2')).statusCode, 201);
});
