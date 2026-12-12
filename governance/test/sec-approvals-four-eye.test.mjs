// Human 技术项 2：四眼审批（listing / grant requiredApproverCount=2）。
// 验收口径：两名**不同真实主体**各投一票才通过；同一人第二票与申请人自批必须拒绝；
//          第一票不激活（activation=N/A），第二票才进入 ACTIVATION_PENDING；历史 count=1 行仍按一票读取。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import {
  APPROVAL_KINDS, approvalPayloadHash, createApproval, SEC_APPROVAL_APPROVER_ROLES, SEC_APPROVAL_FOUR_EYES_COUNT,
} from '../src/sec-approvals.ts';
import {
  authzRows, createGrantHttp, grantPayload, grantRef, listingPayload, makeApp, nonceFor, startDb, svc, user,
} from './sec-approvals-fixture.mjs';

let env; let pool; let app;
before(async () => { env = await startDb('four-eye'); pool = env.pool; app = await makeApp(pool); });
after(async () => { await app?.close(); await env?.stop(); });

const GRANT_A = user('u.approver.a', SEC_APPROVAL_APPROVER_ROLES.grant);
const GRANT_B = user('u.approver.b', SEC_APPROVAL_APPROVER_ROLES.grant);
const LISTING_A = user('u.reviewer.a', SEC_APPROVAL_APPROVER_ROLES.listing);
const LISTING_B = user('u.reviewer.b', SEC_APPROVAL_APPROVER_ROLES.listing);

const decide = (id, headers, payload) => app.inject({ method: 'POST', url: `/api/v1/approvals/${id}/decide`, headers, payload });
const row = async (id) => (await pool.query('SELECT * FROM approvals WHERE id=$1', [id])).rows[0];
const decisionRows = async (id) => (await pool.query('SELECT * FROM approval_decisions WHERE approval_id=$1 ORDER BY decided_at, id', [id])).rows;
const openNonces = async (id) => (await pool.query('SELECT count(*)::int AS n FROM approval_nonce WHERE approval_id=$1 AND consumed_at IS NULL', [id])).rows[0].n;

let seq = 0;
async function createGrant() {
  const res = await createGrantHttp(app);
  assert.equal(res.statusCode, 201, res.body);
  return res.json();
}

async function createListing() {
  const listingId = `lst_four_eye_${++seq}`;
  const payload = listingPayload({ listingId });
  const res = await app.inject({
    method: 'POST', url: '/api/v1/approvals', headers: svc,
    payload: {
      kind: 'market-listing-review', tenantId: 'tenant-a', subjectType: 'LISTING', subjectRef: listingId,
      payload, payloadHash: approvalPayloadHash(payload),
    },
  });
  assert.equal(res.statusCode, 201, res.body);
  return res.json();
}

async function approve(approvalId, expectedPayloadHash, headers) {
  const nonceResponse = await nonceFor(app, approvalId, headers);
  assert.equal(nonceResponse.statusCode, 200, nonceResponse.body);
  return decide(approvalId, headers, { decision: 'APPROVE', expectedPayloadHash, nonce: nonceResponse.json().nonce });
}

/** 申请人 = u.requester 的真实进程内创建（HTTP 创建只放行 sec 服务身份）。 */
async function createGrantAsRequester() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await createApproval(client, { principalId: 'u.requester', tenantIds: ['tenant-a'], auditPool: pool }, {
      kind: 'market-agent-grant', tenantId: 'tenant-a', subjectType: 'USAGE_GRANT', subjectRef: grantRef(), payload: grantPayload(),
    });
    await client.query('COMMIT');
    return out;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}

test('配置：listing / grant 为四眼（2），订阅仍单票（历史契约不变）', () => {
  assert.equal(SEC_APPROVAL_FOUR_EYES_COUNT, 2);
  assert.equal(APPROVAL_KINDS['market-agent-grant'].requiredApproverCount, 2);
  assert.equal(APPROVAL_KINDS['market-listing-review'].requiredApproverCount, 2);
  assert.equal(APPROVAL_KINDS['package-release-approve'].requiredApproverCount, 2);
  assert.equal(APPROVAL_KINDS['market-automation-subscribe'].requiredApproverCount, 1);
});

test('grant 第一票：仍 PENDING / activation=N/A，进度 1/2，审计与 outbox 明确 SECOND_APPROVER_REQUIRED', async () => {
  const a = await createGrant();
  const before = await row(a.approvalId);
  assert.equal(before.required_approver_count, 2);
  assert.equal(before.approvals_received, 0);
  assert.equal(before.activation_state, 'N/A');

  const res = await approve(a.approvalId, a.payloadHash, GRANT_A);
  assert.equal(res.statusCode, 200, res.body);
  const body = res.json();
  assert.equal(body.status, 'PENDING');
  assert.equal(body.activationState, 'N/A');
  assert.equal(body.approvalsReceived, 1);
  assert.equal(body.requiredApproverCount, 2);
  assert.equal(body.approvalsRemaining, 1);
  assert.equal(body.distinctApprovers, 1);
  assert.equal(body.secondApproverRequired, true);
  assert.equal(body.pendingCode, 'APPROVAL_SECOND_APPROVER_REQUIRED');

  const afterFirst = await row(a.approvalId);
  assert.equal(afterFirst.status, 'PENDING');
  assert.equal(afterFirst.approvals_received, 1);
  assert.equal(afterFirst.activation_state, 'N/A');
  assert.equal(afterFirst.decided_at, null);
  assert.equal((await decisionRows(a.approvalId)).length, 1);

  const audits = await authzRows(pool, `approval:${a.approvalId}`);
  const partial = audits.find((x) => x.allowed && x.scope.reason === 'APPROVAL_PARTIALLY_APPROVED');
  assert.ok(partial, '第一票必须写 APPROVAL_PARTIALLY_APPROVED 审计');
  assert.equal(partial.scope.dataScope.requiredApproverCount, 2);
  assert.equal(partial.scope.dataScope.approvalsReceived, 1);
  assert.equal(partial.scope.dataScope.distinctApprovers, 1);
  assert.equal(partial.scope.dataScope.approvalsRemaining, 1);
  assert.equal(partial.scope.dataScope.pendingCode, 'APPROVAL_SECOND_APPROVER_REQUIRED');

  const events = (await pool.query("SELECT payload FROM outbox_events WHERE aggregate_id=$1 AND event_type='approval.decided.v1'", [a.approvalId])).rows.map((e) => e.payload);
  assert.equal(events.length, 1);
  assert.equal(events[0].status, 'PENDING');
  assert.equal(events[0].pendingCode, 'APPROVAL_SECOND_APPROVER_REQUIRED');
  assert.equal(events[0].requiredApproverCount, 2);
  assert.equal(events[0].approvalsReceived, 1);

  // 详情进度 + 能力：已投票者 canDecide=false，另一名审批角色可投。
  const detail = (await app.inject({ method: 'GET', url: `/api/v1/approvals/${a.approvalId}`, headers: GRANT_A })).json();
  assert.equal(detail.status, 'PENDING');
  assert.equal(detail.approvalsReceived, 1);
  assert.equal(detail.requiredApproverCount, 2);
  assert.equal(detail.approvalsRemaining, 1);
  assert.equal(detail.distinctApproverCount, 1);
  assert.equal(detail.secondApproverRequired, true);
  assert.equal(detail.capabilities.canDecide, false);
  const other = (await app.inject({ method: 'GET', url: `/api/v1/approvals/${a.approvalId}`, headers: GRANT_B })).json();
  assert.equal(other.capabilities.canDecide, true);
});

test('同一人第二票：decide / 再取 nonce 均 409 APPROVAL_SECOND_APPROVER_REQUIRED；不同主体仍可补第二票', async () => {
  const a = await createGrant();
  const n1 = (await nonceFor(app, a.approvalId, GRANT_A)).json().nonce;
  const n2 = (await nonceFor(app, a.approvalId, GRANT_A)).json().nonce;
  const first = await decide(a.approvalId, GRANT_A, { decision: 'APPROVE', expectedPayloadHash: a.payloadHash, nonce: n1 });
  assert.equal(first.statusCode, 200, first.body);
  assert.equal(first.json().status, 'PENDING');

  const duplicate = await decide(a.approvalId, GRANT_A, { decision: 'APPROVE', expectedPayloadHash: a.payloadHash, nonce: n2 });
  assert.equal(duplicate.statusCode, 409, duplicate.body);
  assert.equal(duplicate.json().error.code, 'APPROVAL_SECOND_APPROVER_REQUIRED');
  assert.equal(duplicate.json().error.details.requiredApproverCount, 2);
  assert.equal(duplicate.json().error.details.reason, 'SAME_APPROVER');
  assert.equal((await row(a.approvalId)).status, 'PENDING');
  assert.equal((await decisionRows(a.approvalId)).length, 1);
  assert.equal(await openNonces(a.approvalId), 1, '被拒绝的第二票不得消费 nonce');

  // 大小写 + 首尾空格归一后仍是同一主体；nonce 下发阶段也拒绝。
  const variant = user(' U.Approver.A ', SEC_APPROVAL_APPROVER_ROLES.grant);
  const reissue = await nonceFor(app, a.approvalId, variant);
  assert.equal(reissue.statusCode, 409);
  assert.equal(reissue.json().error.code, 'APPROVAL_SECOND_APPROVER_REQUIRED');

  const second = await approve(a.approvalId, a.payloadHash, GRANT_B);
  assert.equal(second.statusCode, 200, second.body);
  assert.equal(second.json().status, 'APPROVED');
  const decisions = await decisionRows(a.approvalId);
  assert.equal(decisions.length, 2);
  assert.deepEqual(decisions.map((d) => d.approver_id).sort(), ['u.approver.a', 'u.approver.b']);
});

test('两名不同主体各一票：2/2 通过、activation=ACTIVATION_PENDING，审计/outbox 记录两名主体', async () => {
  const a = await createGrant();
  const first = await approve(a.approvalId, a.payloadHash, GRANT_A);
  assert.equal(first.json().status, 'PENDING');
  const second = await approve(a.approvalId, a.payloadHash, GRANT_B);
  assert.equal(second.statusCode, 200, second.body);
  const body = second.json();
  assert.equal(body.status, 'APPROVED');
  assert.equal(body.activationState, 'ACTIVATION_PENDING');
  assert.equal(body.approvalsReceived, 2);
  assert.equal(body.requiredApproverCount, 2);
  assert.equal(body.approvalsRemaining, 0);
  assert.equal(body.distinctApprovers, 2);
  assert.equal(body.secondApproverRequired, false);
  assert.equal(body.pendingCode, undefined);

  const stored = await row(a.approvalId);
  assert.equal(stored.status, 'APPROVED');
  assert.equal(stored.approvals_received, 2);
  assert.equal(stored.activation_state, 'ACTIVATION_PENDING');
  assert.ok(stored.decided_at);
  assert.equal(stored.payload_hash_result, 'MATCH');
  const decisions = await decisionRows(a.approvalId);
  assert.equal(decisions.length, 2);
  assert.equal(new Set(decisions.map((d) => d.approver_id.trim().toLowerCase())).size, 2);

  const audits = await authzRows(pool, `approval:${a.approvalId}`);
  const decided = audits.find((x) => x.allowed && x.scope.reason === 'APPROVAL_DECIDED');
  assert.ok(decided, '第二票必须写 APPROVAL_DECIDED 审计');
  assert.equal(decided.scope.dataScope.requiredApproverCount, 2);
  assert.equal(decided.scope.dataScope.distinctApprovers, 2);
  assert.equal(decided.scope.dataScope.approvalsRemaining, 0);

  const events = (await pool.query("SELECT payload FROM outbox_events WHERE aggregate_id=$1 AND event_type='approval.decided.v1'", [a.approvalId])).rows.map((e) => e.payload);
  assert.equal(events.length, 2);
  assert.ok(events.some((e) => e.status === 'PENDING' && e.pendingCode === 'APPROVAL_SECOND_APPROVER_REQUIRED' && e.approver === 'u.approver.a'));
  assert.ok(events.some((e) => e.status === 'APPROVED' && e.approver === 'u.approver.b' && e.activationState === 'ACTIVATION_PENDING'));

  const detail = (await app.inject({ method: 'GET', url: `/api/v1/approvals/${a.approvalId}`, headers: GRANT_A })).json();
  assert.equal(detail.status, 'APPROVED');
  assert.equal(detail.distinctApproverCount, 2);
  assert.equal(detail.decisions.length, 2);
  assert.equal(detail.capabilities.canDecide, false);

  // 通过后第三人（含已投者）不能再投票。
  const late = await nonceFor(app, a.approvalId, user('u.approver.c'));
  assert.equal(late.statusCode, 409);
  assert.equal(late.json().error.code, 'APPROVAL_NOT_PENDING');
});

test('申请人自批：含 admin 角色也 403 APPROVAL_SOD_VIOLATION，不产生 decision、不占四眼名额', async () => {
  const created = await createGrantAsRequester();
  const self = user(' U.Requester ', 'admin');
  const nonce = await nonceFor(app, created.approvalId, self);
  assert.equal(nonce.statusCode, 403);
  assert.equal(nonce.json().error.code, 'APPROVAL_SOD_VIOLATION');
  for (const decision of ['APPROVE', 'REJECT']) {
    const res = await decide(created.approvalId, self, { decision, expectedPayloadHash: created.payloadHash, nonce: 'whatever', reason: '自己审自己' });
    assert.equal(res.statusCode, 403, decision);
    assert.equal(res.json().error.code, 'APPROVAL_SOD_VIOLATION');
  }
  assert.equal((await decisionRows(created.approvalId)).length, 0);
  assert.equal((await row(created.approvalId)).status, 'PENDING');
  assert.equal((await row(created.approvalId)).approvals_received, 0);

  // 第一票之后，申请人仍不能作为第二票补位。
  const first = await approve(created.approvalId, created.payloadHash, GRANT_A);
  assert.equal(first.json().status, 'PENDING');
  const selfSecond = await decide(created.approvalId, self, { decision: 'APPROVE', expectedPayloadHash: created.payloadHash, nonce: 'whatever' });
  assert.equal(selfSecond.statusCode, 403);
  assert.equal(selfSecond.json().error.code, 'APPROVAL_SOD_VIOLATION');
  assert.equal((await decisionRows(created.approvalId)).length, 1);
  assert.equal((await row(created.approvalId)).status, 'PENDING');
});

test('payloadHash：第二票 expected 不符 → 409、仍 PENDING/1 票、nonce 不消费；修正后可完成第二票', async () => {
  const a = await createGrant();
  assert.equal((await approve(a.approvalId, a.payloadHash, GRANT_A)).json().status, 'PENDING');
  const nonce = (await nonceFor(app, a.approvalId, GRANT_B)).json().nonce;
  const mismatch = await decide(a.approvalId, GRANT_B, { decision: 'APPROVE', expectedPayloadHash: 'sha256:' + '0'.repeat(64), nonce });
  assert.equal(mismatch.statusCode, 409);
  assert.equal(mismatch.json().error.code, 'GRANT_APPROVAL_PAYLOAD_MISMATCH');
  const pending = await row(a.approvalId);
  assert.equal(pending.status, 'PENDING');
  assert.equal(pending.approvals_received, 1);
  assert.equal(pending.payload_hash_result, 'MATCH');
  assert.equal((await decisionRows(a.approvalId)).length, 1);
  assert.equal(await openNonces(a.approvalId), 1, 'hash 不符不得消费 nonce');

  // 同一 nonce 用正确 hash 重试 → 成功完成第二票。
  const ok = await decide(a.approvalId, GRANT_B, { decision: 'APPROVE', expectedPayloadHash: a.payloadHash, nonce });
  assert.equal(ok.statusCode, 200, ok.body);
  assert.equal(ok.json().status, 'APPROVED');
  assert.equal(ok.json().activationState, 'ACTIVATION_PENDING');
});

test('payload 被篡改：第二票前审批转 STALE、不激活、不产生第二票', async () => {
  const a = await createGrant();
  assert.equal((await approve(a.approvalId, a.payloadHash, GRANT_A)).json().status, 'PENDING');
  await pool.query(`UPDATE approvals SET payload = jsonb_set(payload, '{purpose}', '"被篡改"') WHERE id=$1`, [a.approvalId]);
  const nonce = (await nonceFor(app, a.approvalId, GRANT_B)).json().nonce;
  const res = await decide(a.approvalId, GRANT_B, { decision: 'APPROVE', expectedPayloadHash: a.payloadHash, nonce });
  assert.equal(res.statusCode, 409);
  assert.equal(res.json().error.code, 'GRANT_APPROVAL_PAYLOAD_MISMATCH');
  assert.equal(res.json().error.details.status, 'STALE');
  const stored = await row(a.approvalId);
  assert.equal(stored.status, 'STALE');
  assert.equal(stored.activation_state, 'N/A');
  assert.equal(stored.invalid_reason, 'PAYLOAD_TAMPERED');
  assert.equal((await decisionRows(a.approvalId)).length, 1);
});

test('listing 同样四眼：第一票 PENDING/N/A，第二票 APPROVED/ACTIVATION_PENDING', async () => {
  const a = await createListing();
  const before = await row(a.approvalId);
  assert.equal(before.approval_type, 'market-listing-review');
  assert.equal(before.required_approver_count, 2);

  const first = await approve(a.approvalId, a.payloadHash, LISTING_A);
  assert.equal(first.statusCode, 200, first.body);
  assert.equal(first.json().status, 'PENDING');
  assert.equal(first.json().activationState, 'N/A');
  assert.equal(first.json().pendingCode, 'APPROVAL_SECOND_APPROVER_REQUIRED');
  assert.equal((await row(a.approvalId)).activation_state, 'N/A');

  const second = await approve(a.approvalId, a.payloadHash, LISTING_B);
  assert.equal(second.statusCode, 200, second.body);
  assert.equal(second.json().status, 'APPROVED');
  assert.equal(second.json().activationState, 'ACTIVATION_PENDING');
  assert.equal(second.json().distinctApprovers, 2);

  const detail = (await app.inject({ method: 'GET', url: `/api/v1/approvals/${a.approvalId}`, headers: LISTING_A })).json();
  assert.equal(detail.decisions.length, 2);
  assert.equal(detail.distinctApproverCount, 2);
});

test('兼容历史 count=1：新配置不追溯，库内 1 的行一票即通过；读取投影保持 1', async () => {
  const a = await createGrant();
  await pool.query('UPDATE approvals SET required_approver_count=1 WHERE id=$1', [a.approvalId]);
  const res = await approve(a.approvalId, a.payloadHash, GRANT_A);
  assert.equal(res.statusCode, 200, res.body);
  const body = res.json();
  assert.equal(body.status, 'APPROVED');
  assert.equal(body.activationState, 'ACTIVATION_PENDING');
  assert.equal(body.approvalsReceived, 1);
  assert.equal(body.requiredApproverCount, 1);
  assert.equal(body.approvalsRemaining, 0);
  assert.equal(body.secondApproverRequired, false);
  assert.equal(body.pendingCode, undefined);

  const stored = await row(a.approvalId);
  assert.equal(stored.status, 'APPROVED');
  assert.equal(stored.required_approver_count, 1);
  const detail = (await app.inject({ method: 'GET', url: `/api/v1/approvals/${a.approvalId}`, headers: GRANT_A })).json();
  assert.equal(detail.requiredApproverCount, 1);
  assert.equal(detail.approvalsRemaining, 0);
  assert.equal(detail.secondApproverRequired, false);
  const listed = (await app.inject({ method: 'GET', url: '/api/v1/approvals?status=APPROVED&limit=200', headers: user('u.reader', SEC_APPROVAL_APPROVER_ROLES.listing) })).json().items;
  const item = listed.find((x) => x.approvalId === a.approvalId);
  assert.equal(item.requiredApproverCount, 1);

  // 已是 APPROVED 的历史行不再接受额外票（不会因新配置变成“需要第二票”）。
  const late = await nonceFor(app, a.approvalId, GRANT_B);
  assert.equal(late.statusCode, 409);
  assert.equal(late.json().error.code, 'APPROVAL_NOT_PENDING');
});

test('DB 唯一性：同一 (approval_id, approver_id) 重复 INSERT 被唯一索引拒绝（23505）', async () => {
  const a = await createGrant();
  assert.equal((await approve(a.approvalId, a.payloadHash, GRANT_A)).json().status, 'PENDING');
  await assert.rejects(
    pool.query(
      `INSERT INTO approval_decisions (id, approval_id, approver_id, decision, decision_source, requester_principal_id)
       VALUES ('ad.dup-four-eye', $1, 'u.approver.a', 'APPROVE', 'API', 'service:sec')`,
      [a.approvalId],
    ),
    (error) => error.code === '23505',
  );
  assert.equal((await decisionRows(a.approvalId)).length, 1);
});
