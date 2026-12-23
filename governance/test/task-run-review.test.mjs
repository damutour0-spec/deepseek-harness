// TC-RUN-03：结果投递闸门 + ReviewHold（真实 PostgreSQL）
// 覆盖验收：复核前无任何结果投递入口 / 释放槽位后可重新调度 / 通过后按 payloadHash exactly-once /
//           驳回与订阅停止按 D3 进终止链 / 人工终止原因白名单。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import EmbeddedPostgres, { freePort } from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { insertGrantRow } from './gapc-p0-05-fixture.mjs';
import { registerFleetV1 } from '../src/fleet-v1.ts';
import { LEGACY_TASK_DEFINITION_VERSION_ID, seedAssembledTaskDefinitionFixture } from './task-definition-fixture.mjs';
import { registerLeaseV1 } from '../src/lease-v1.ts';
import { registerTaskRunReview } from '../src/task-run-review.ts';
import { evaluateResultDelivery } from '../src/result-delivery-pdp.ts';
import { canTransition } from '../src/task-run-state.ts';

let PORT = Number(process.env.TEST_PG_PORT_RUN_REVIEW ?? 0);
const DB = 'mfg_run_review_test';
const USER = 'mfg';
const PASS = 'mfg';
const TENANT = 'tenant-a';

let epg;
let pool;
let app;

const owner = { 'x-principal': 'u.owner', 'x-roles': 'admin', 'x-tenant': TENANT };
const reviewer = { 'x-principal': 'u.reviewer', 'x-roles': 'automation-reviewer' };
const systemOperator = { 'x-principal': 'u.scheduler', 'x-roles': 'admin' };
const node = { 'x-node-id': 'node-a' };

// C2（task-19）：默认 enforce 下创建 TaskRun 必须绑定真实的 market_session + market_lease。
// 本文件只补测试夹具（占位签名 lease 原文，不代表生产签发），不改变任何既有断言。
const SESSION_ID = 'ses.run.review';
const MARKET_LEASE_ID = 'lease.run.review';
const fixtureDigest = (char) => `sha256:${char.repeat(64)}`;

async function insertSessionAndLease(client) {
  await client.query(
    `INSERT INTO market_session
       (session_id,tenant_id,status,principal_user_id,org_position_id,listing_id,grant_id,release_id,
        release_manifest_id,release_manifest_digest,resolved_version,runtime_requirements,resource_id,
        resource_tenant_id,attestation_digest,purpose,idempotency_key,create_request_digest,
        session_manifest_id,manifest_digest,lease_id,revocation_epoch)
     VALUES ($1,$2,'READY','u.owner','pos.fixture',NULL,'grant.fixture','rel.a','rm.fixture',$3,'{}'::jsonb,'{}'::jsonb,
        'dshres.fixture',$2,$4,'task-19 fixture',$5,$6,'sm.fixture',$7,$8,1)`,
    [SESSION_ID, TENANT, fixtureDigest('4'), fixtureDigest('5'), `idem.${SESSION_ID}`, fixtureDigest('6'), fixtureDigest('7'), MARKET_LEASE_ID],
  );
  await client.query(
    `INSERT INTO market_lease
       (lease_id,tenant_id,session_id,session_manifest_digest,resource_id,sequence,nonce,status,
        revocation_epoch,ttl_seconds,issued_at,expires_at,renew_after,signing_key_id,lease,lease_generation)
     VALUES ($1,$2,$3,$4,'dshres.fixture',1,$5,'ACTIVE',1,300,now(),now() + interval '10 minutes',now(),
        'key.session-lease-test','{"schemaVersion":"eaagp.session-lease/v1","fixture":true}'::jsonb,1)`,
    [MARKET_LEASE_ID, TENANT, SESSION_ID, fixtureDigest('7'), `nonce.${SESSION_ID}`],
  );
}

async function makeApp(pool) {
  const instance = Fastify({ logger: false });
  instance.addHook('onRequest', async (req) => {
    const nodeId = req.headers['x-node-id'];
    if (nodeId) {
      req.auth = { nodeId: String(nodeId), tenantId: TENANT };
      return;
    }
    req.auth = {
      userId: String(req.headers['x-principal'] ?? 'u.owner'),
      roles: String(req.headers['x-roles'] ?? 'admin').split(',').filter(Boolean),
      tenantIds: [TENANT],
      defaultTenantId: TENANT,
    };
  });
  registerFleetV1(instance, pool);
  registerLeaseV1(instance, pool);
  registerTaskRunReview(instance, pool);
  await instance.ready();
  return instance;
}

before(async () => {
  if (!PORT) PORT = await freePort();
  epg = new EmbeddedPostgres({ databaseDir: `.pgdata-test-run-review-${process.pid}`, user: USER, password: PASS, port: PORT, persistent: false });
  await epg.initialise();
  await epg.start();
  PORT = epg.options.port;
  await epg.createDatabase(DB);

  const client = new Client({ host: 'localhost', port: PORT, user: USER, password: PASS, database: DB });
  await client.connect();
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await client.query(statement);
    }
  }
  // 最小 Release/Assignment 链（测试夹具，不连接任何外部系统）
  await client.query(`INSERT INTO node (id, name, tenant_id, status) VALUES ('node-a','review-test-node',$1,'registered')`, [TENANT]);
  await client.query(`INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks) VALUES ('dsh-a','node-a','ready',true)`);
  await client.query(`INSERT INTO role_definition (id, name, tenant_id, status) VALUES ('role.a','review-test-role',$1,'active')`, [TENANT]);
  await client.query(`INSERT INTO role_package (id, role_id, version_label, assets, policies) VALUES ('rp.a','role.a','1.0.0','{}'::jsonb,'{}'::jsonb)`);
  await client.query(`INSERT INTO build_artifact (id, role_package_id, runtime_type, runtime_version, content_digest) VALUES ('ba.a','rp.a','dsh','0.2.1-test','sha256:artifact')`);
  await client.query(`INSERT INTO package_release (id, artifact_id, content_digest, status) VALUES ('rel.a','ba.a','sha256:artifact','APPROVED')`);
  await client.query(
    `INSERT INTO runtime_assignments
       (id, runtime_instance_id, role_id, desired_release_id, observed_artifact_id, observed_digest, state, accept_new_tasks, observed_accept_new_tasks,
        grant_id, grant_revision_at_create, grant_epoch_at_create, release_id, release_content_digest, tenant_id,
        subject_type, subject_id, subject_digest, scope_digest, observed_grant_status, observed_grant_epoch)
     VALUES ('asg.a','dsh-a','role.a','rel.a','ba.a','sha256:artifact','ready',true,true,
        'grant.fx.asg.a',1,1,'rel.a','sha256:artifact','${TENANT}',
        'ORG_POSITION','pos.fx.a','sha256:${'9'.repeat(64)}','sha256:${'8'.repeat(64)}','ACTIVE',1)`,
  );
  await insertGrantRow(client, {
    grant_id: 'grant.fx.asg.a', tenant_id: TENANT, status: 'ACTIVE',
    subject_json: { type: 'ORG_POSITION', orgPositionIds: ['pos.fx.a'] },
    subject_digest: `sha256:${'9'.repeat(64)}`,
    role_package_id: 'rp.a', package_digest: `sha256:${'e'.repeat(64)}`,
    release_id: 'rel.a', release_content_digest: 'sha256:artifact',
    allowed_capabilities: { skills: [], tools: [], contexts: [], dataScopes: [] },
    capability_digest: `sha256:${'5'.repeat(64)}`,
  });
  // C2（task-19）：合法的会话 + 租约夹具，供 createRun 绑定。
  await insertSessionAndLease(client);
  await seedAssembledTaskDefinitionFixture(client, { assignmentId: 'asg.a' });
  await client.end();

  pool = new Pool({ host: 'localhost', port: PORT, user: USER, password: PASS, database: DB, max: 4 });
  app = await makeApp(pool);
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
});

const inject = (options) => app.inject(options);

const HIGH_RISK_TARGET = { type: 'WEBHOOK', uri: 'https://example.test/hook', dataScope: 'QMS-READ' };

async function createRun(id, outputTarget) {
  // 夹具：每个 TaskRun 绑定同一个合法 market_session/market_lease（默认 enforce）。
  const payload = { id, assignmentId: 'asg.a', taskDefinitionVersionId: LEGACY_TASK_DEFINITION_VERSION_ID, marketSessionId: SESSION_ID, leaseId: MARKET_LEASE_ID, input: { prompt: `TC-RUN-03 ${id}` } };
  if (outputTarget !== undefined) payload.outputTarget = outputTarget;
  const response = await inject({ method: 'POST', url: '/api/v1/task-runs', headers: owner, payload });
  assert.equal(response.statusCode, 200, response.body);
  return response.json();
}

async function startRun(id) {
  const dispatched = await inject({ method: 'POST', url: `/api/v1/task-runs/${id}/dispatch`, headers: owner });
  assert.equal(dispatched.statusCode, 200, dispatched.body);
  const started = await inject({ method: 'POST', url: `/api/v1/task-runs/${id}/start`, headers: node });
  assert.equal(started.statusCode, 200, started.body);
}

async function submitResult(id, result, headers = node) {
  return inject({ method: 'POST', url: `/api/v1/task-runs/${id}/result`, headers, payload: { payload: result } });
}

async function issueRunLease(id) {
  const response = await inject({
    method: 'POST', url: '/api/v1/leases', headers: node,
    payload: { runtimeInstanceId: 'dsh-a', taskRunId: id, action: 'tool.mes.write', ttlSeconds: 600 },
  });
  assert.equal(response.statusCode, 200, response.body);
  return response.json();
}

async function countDeliveries(id) {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM task_run_output_delivery WHERE task_run_id=$1', [id]);
  return rows[0].n;
}

async function loadRun(id) {
  const { rows } = await pool.query('SELECT * FROM task_run WHERE id=$1', [id]);
  return rows[0];
}

test('PDP: low-risk internal result is not gated; high-risk external target requires review', () => {
  const low = evaluateResultDelivery({ tenantId: TENANT, taskRunId: 'run.pdp.1', outputTarget: { type: 'SESSION_ARTIFACT' }, payload: { ok: true } });
  assert.equal(low.decision, 'ALLOW');
  assert.equal(low.riskClass, 'LOW');
  const high = evaluateResultDelivery({ tenantId: TENANT, taskRunId: 'run.pdp.2', outputTarget: HIGH_RISK_TARGET, payload: { ok: true } });
  assert.equal(high.decision, 'REVIEW');
  assert.equal(high.riskClass, 'HIGH');
  assert.equal(high.reason, 'PDP_HIGH_RISK');
  const forced = evaluateResultDelivery({ tenantId: TENANT, taskRunId: 'run.pdp.3', outputTarget: { type: 'INTERNAL' }, payload: {}, reviewPolicy: { mode: 'ALWAYS' } });
  assert.equal(forced.decision, 'REVIEW');
  assert.equal(forced.reason, 'POLICY_ALWAYS');
  const unknown = evaluateResultDelivery({ tenantId: TENANT, taskRunId: 'run.pdp.4', outputTarget: { type: 'SOMETHING_NEW' }, payload: {} });
  assert.equal(unknown.decision, 'REVIEW', 'unknown output target must fail safe to review');
  assert.equal(unknown.reason, 'OUTPUT_TARGET_UNKNOWN');
});

test('C3 state table: review edges exist and external stop cannot jump AWAITING_REVIEW -> TERMINATED', () => {
  assert.equal(canTransition('RUNNING', 'AWAITING_REVIEW'), true);
  assert.equal(canTransition('AWAITING_REVIEW', 'RUNNING'), true);
  assert.equal(canTransition('AWAITING_REVIEW', 'TERMINATION_REQUESTED'), true);
  assert.equal(canTransition('AWAITING_REVIEW', 'TERMINATED'), true, 'direct edge reserved for review verdict reasons');
  assert.equal(canTransition('TERMINATION_REQUESTED', 'TERMINATING'), true);
  assert.equal(canTransition('TERMINATING', 'TERMINATED'), true);
  assert.equal(canTransition('TERMINATING', 'TERMINATED_UNCERTAIN'), true);
  assert.equal(canTransition('AWAITING_REVIEW', 'COMPLETED'), false, 'completion must resume through RUNNING');
});

test('high-risk result is held before delivery, ReviewHold releases slot and lease, no delivery entry exists', async () => {
  const run = await createRun('run.t1', HIGH_RISK_TARGET);
  const lease = await issueRunLease('run.t1');
  await startRun('run.t1');

  const submitted = await submitResult('run.t1', { output: 'work-order written', amount: 42 });
  assert.equal(submitted.statusCode, 202, submitted.body);
  const body = submitted.json();
  assert.equal(body.status, 'AWAITING_REVIEW');
  assert.equal(body.delivered, false);
  assert.equal(body.releasedSlot, true);
  assert.match(body.payloadHash, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(body.releasedLeaseIds, [lease.id]);
  assert.match(body.reviewTaskId, /^rvt\./);
  assert.equal(body.workload.activeRunsBefore, 1);
  assert.equal(body.workload.activeRunsAfter, 0);
  assert.equal(run.output_target.type, 'WEBHOOK');

  // 复核前：没有任何投递记录（结果投递台账为空）
  assert.equal(await countDeliveries('run.t1'), 0);

  const stored = await loadRun('run.t1');
  assert.equal(stored.status, 'AWAITING_REVIEW');
  assert.equal(stored.output_status, 'GATED');
  assert.equal(stored.review_state, 'PENDING');
  assert.equal(stored.review_task_id, body.reviewTaskId);

  const gate = (await pool.query('SELECT * FROM review_gate WHERE task_run_id=$1', ['run.t1'])).rows[0];
  assert.equal(gate.status, 'AWAITING_DECISION');
  assert.equal(gate.gate_point, 'OUTPUT_DELIVERY');
  assert.equal(gate.payload_hash, body.payloadHash);

  const task = (await pool.query('SELECT * FROM review_task WHERE task_run_id=$1', ['run.t1'])).rows[0];
  assert.equal(task.status, 'PENDING');
  assert.equal(task.expires_at instanceof Date, true);

  const hold = (await pool.query('SELECT * FROM review_hold WHERE task_run_id=$1', ['run.t1'])).rows[0];
  assert.equal(hold.status, 'HELD');
  assert.equal(hold.released_slot, true);
  assert.equal(hold.released_lease, true);
  assert.deepEqual(hold.released_lease_ids, [lease.id]);
  assert.equal(hold.workload_snapshot.activeRunsAfter, 0);

  const verifiedLease = await inject({ method: 'GET', url: `/api/v1/leases/${lease.id}/verify`, headers: owner });
  assert.equal(verifiedLease.json().valid, false, 'review hold must release the run lease');
  assert.equal(verifiedLease.json().revoked, true);

  const gateEvent = (await pool.query(
    "SELECT * FROM outbox_events WHERE aggregate_id=$1 AND event_type LIKE '%REVIEW_GATE_OPENED'", ['run.t1'],
  )).rows[0];
  assert.ok(gateEvent, 'REVIEW_GATE_OPENED must be written in the same transaction');
  assert.equal(gateEvent.payload.gateId, body.gateId);
  assert.equal(gateEvent.payload.effectKey, body.payloadHash);
  assert.equal(gateEvent.payload.releasedSlot, true);

  // 复核前没有任何结果投递入口：/complete 被闸门拒绝
  const bypass = await inject({ method: 'POST', url: '/api/v1/task-runs/run.t1/complete', headers: node, payload: { result: { output: 'bypass' } } });
  assert.equal(bypass.statusCode, 409, bypass.body);
  assert.equal(bypass.json().error.code, 'RESULT_DELIVERY_REQUIRED');
  assert.equal(await countDeliveries('run.t1'), 0);

  // 重复提交同一载荷幂等，不重复建闸门
  const again = await submitResult('run.t1', { output: 'work-order written', amount: 42 });
  assert.equal(again.statusCode, 202, again.body);
  assert.equal(again.json().idempotent, true);
  assert.equal(again.json().reviewTaskId, body.reviewTaskId);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM review_task WHERE task_run_id=$1', ['run.t1'])).rows[0].n, 1);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM review_hold WHERE task_run_id=$1', ['run.t1'])).rows[0].n, 1);

  const snapshot = await inject({ method: 'GET', url: '/api/v1/task-runs/run.t1/review', headers: owner });
  assert.equal(snapshot.statusCode, 200, snapshot.body);
  assert.equal(snapshot.json().deliveryCount, 0);
  assert.equal(snapshot.json().reviewTask.status, 'PENDING');
});

test('released slot is reschedulable: another run can dispatch while the first awaits review', async () => {
  process.env.TASK_RUN_MAX_CONCURRENT_PER_INSTANCE = '1';
  try {
    // run.t1 is AWAITING_REVIEW (does not occupy a slot); run.t2a will take the only slot.
    await createRun('run.t2a', HIGH_RISK_TARGET);
    await startRun('run.t2a');

    await createRun('run.t2b', HIGH_RISK_TARGET);
    const blocked = await inject({ method: 'POST', url: '/api/v1/task-runs/run.t2b/dispatch', headers: owner });
    assert.equal(blocked.statusCode, 409, blocked.body);
    assert.equal(blocked.json().error.code, 'TASK_RUN_CAPACITY_EXHAUSTED');

    const held = await submitResult('run.t2a', { output: 'high risk result' });
    assert.equal(held.statusCode, 202, held.body);
    assert.equal(held.json().workload.activeRunsBefore, 1);
    assert.equal(held.json().workload.activeRunsAfter, 0);

    const retried = await inject({ method: 'POST', url: '/api/v1/task-runs/run.t2b/dispatch', headers: owner });
    assert.equal(retried.statusCode, 200, retried.body);
    assert.equal(retried.json().status, 'DISPATCHING');
  } finally {
    delete process.env.TASK_RUN_MAX_CONCURRENT_PER_INSTANCE;
  }
});

test('approval delivers exactly once under the frozen payloadHash; wrong hash is rejected', async () => {
  await createRun('run.t3', HIGH_RISK_TARGET);
  await startRun('run.t3');
  const submitted = await submitResult('run.t3', { output: 'approved result', rows: 3 });
  assert.equal(submitted.statusCode, 202, submitted.body);
  const { reviewTaskId, payloadHash } = submitted.json();

  const wrong = await inject({
    method: 'POST', url: `/api/v1/review-tasks/${reviewTaskId}/decide`, headers: reviewer,
    payload: { decision: 'APPROVE', expectedPayloadHash: 'sha256:deadbeef' },
  });
  assert.equal(wrong.statusCode, 409, wrong.body);
  assert.equal(wrong.json().error.code, 'REVIEW_PAYLOAD_HASH_MISMATCH');
  assert.equal(await countDeliveries('run.t3'), 0);
  assert.equal((await loadRun('run.t3')).status, 'AWAITING_REVIEW');

  const approved = await inject({
    method: 'POST', url: `/api/v1/review-tasks/${reviewTaskId}/decide`, headers: reviewer,
    payload: { decision: 'APPROVE', expectedPayloadHash: payloadHash, reason: '载荷与审批一致' },
  });
  assert.equal(approved.statusCode, 200, approved.body);
  const approvedBody = approved.json();
  assert.equal(approvedBody.taskRunStatus, 'COMPLETED');
  assert.equal(approvedBody.delivered, true);
  assert.equal(approvedBody.payloadHash, payloadHash);
  assert.equal(approvedBody.outputStatus, 'DELIVERED');

  const deliveries = await pool.query('SELECT * FROM task_run_output_delivery WHERE task_run_id=$1', ['run.t3']);
  assert.equal(deliveries.rowCount, 1);
  assert.equal(deliveries.rows[0].effect_key, payloadHash);
  assert.equal(deliveries.rows[0].status, 'DELIVERED');
  assert.equal(deliveries.rows[0].review_task_id, reviewTaskId);

  const stored = await loadRun('run.t3');
  assert.equal(stored.status, 'COMPLETED');
  assert.equal(stored.output_status, 'DELIVERED');
  assert.equal(stored.review_state, 'APPROVED');
  assert.equal(stored.payload_hash, payloadHash);

  const hold = (await pool.query('SELECT * FROM review_hold WHERE task_run_id=$1', ['run.t3'])).rows[0];
  assert.equal(hold.status, 'RELEASED');
  assert.equal(hold.release_reason, 'APPROVED');
  const outbox = (await pool.query("SELECT event_type FROM outbox_events WHERE aggregate_id=$1", ['run.t3'])).rows.map((row) => row.event_type);
  assert.ok(outbox.some((type) => type.endsWith('REVIEW_APPROVED')), 'approval audit event expected');
  assert.ok(outbox.some((type) => type.endsWith('OUTPUT_DELIVERED')), 'delivery audit event expected');
  const gate = (await pool.query('SELECT * FROM review_gate WHERE task_run_id=$1', ['run.t3'])).rows[0];
  assert.equal(gate.status, 'RESUMED');
  assert.equal(gate.resume_count, 1);

  // 重复 approve 不得二次投递
  const again = await inject({
    method: 'POST', url: `/api/v1/review-tasks/${reviewTaskId}/decide`, headers: reviewer,
    payload: { decision: 'APPROVE', expectedPayloadHash: payloadHash },
  });
  assert.equal(again.statusCode, 409, again.body);
  assert.equal(again.json().error.code, 'REVIEW_TASK_NOT_PENDING');
  assert.equal(await countDeliveries('run.t3'), 1);
});

test('rejection terminates the run through the review verdict edge and never delivers', async () => {
  await createRun('run.t4', HIGH_RISK_TARGET);
  await startRun('run.t4');
  const submitted = await submitResult('run.t4', { output: 'should not be delivered' });
  assert.equal(submitted.statusCode, 202, submitted.body);
  const { reviewTaskId } = submitted.json();

  const rejected = await inject({
    method: 'POST', url: `/api/v1/review-tasks/${reviewTaskId}/decide`, headers: reviewer,
    payload: { decision: 'REJECT', reason: '副作用不可接受' },
  });
  assert.equal(rejected.statusCode, 200, rejected.body);
  assert.equal(rejected.json().taskRunStatus, 'TERMINATED');
  assert.equal(rejected.json().reason, 'REVIEW_REJECTED');
  assert.equal(rejected.json().delivered, false);
  assert.equal(await countDeliveries('run.t4'), 0);

  const stored = await loadRun('run.t4');
  assert.equal(stored.status, 'TERMINATED');
  assert.equal(stored.output_status, 'DENIED');
  assert.equal(stored.review_state, 'REJECTED');
  assert.equal(stored.termination.reason, 'REVIEW_REJECTED');
  assert.deepEqual(stored.termination.chain, ['AWAITING_REVIEW', 'TERMINATED']);
  assert.equal(stored.termination.status, 'TERMINATED');

  const task = (await pool.query('SELECT * FROM review_task WHERE task_run_id=$1', ['run.t4'])).rows[0];
  assert.equal(task.status, 'REJECTED');
  const gate = (await pool.query('SELECT * FROM review_gate WHERE task_run_id=$1', ['run.t4'])).rows[0];
  assert.equal(gate.status, 'DENIED');
  const hold = (await pool.query('SELECT * FROM review_hold WHERE task_run_id=$1', ['run.t4'])).rows[0];
  assert.equal(hold.status, 'RELEASED');
  assert.equal(hold.release_reason, 'REVIEW_REJECTED');
});

test('subscription stop during review cancels the review task and follows the termination chain (D3)', async () => {
  await createRun('run.t5', HIGH_RISK_TARGET);
  await startRun('run.t5');
  const submitted = await submitResult('run.t5', { output: 'subscription stopped later' });
  const { reviewTaskId } = submitted.json();

  const stopped = await inject({
    method: 'POST', url: '/api/v1/task-runs/run.t5/termination-request', headers: systemOperator,
    payload: { reason: 'SUBSCRIPTION_STOPPED', reasonRef: 'sub.001' },
  });
  assert.equal(stopped.statusCode, 200, stopped.body);
  assert.equal(stopped.json().status, 'TERMINATED');
  assert.equal(stopped.json().reason, 'SUBSCRIPTION_STOPPED');
  assert.deepEqual(stopped.json().chain, ['AWAITING_REVIEW', 'TERMINATION_REQUESTED', 'TERMINATING', 'TERMINATED']);
  assert.equal(stopped.json().cancelledReviewTaskId, reviewTaskId);
  assert.equal(await countDeliveries('run.t5'), 0);

  const stored = await loadRun('run.t5');
  assert.equal(stored.status, 'TERMINATED');
  assert.equal(stored.review_state, 'CANCELLED');
  assert.equal(stored.output_status, 'DENIED');
  assert.equal(stored.termination.reason, 'SUBSCRIPTION_STOPPED');
  assert.deepEqual(stored.termination.chain, ['AWAITING_REVIEW', 'TERMINATION_REQUESTED', 'TERMINATING', 'TERMINATED']);

  const task = (await pool.query('SELECT * FROM review_task WHERE task_run_id=$1', ['run.t5'])).rows[0];
  assert.equal(task.status, 'CANCELLED', 'source stop must not fabricate a reviewer rejection');
  assert.equal(task.decision_note, 'source stopped; result not effective (D3)');
  const gate = (await pool.query('SELECT * FROM review_gate WHERE task_run_id=$1', ['run.t5'])).rows[0];
  assert.equal(gate.status, 'VOID');
  const hold = (await pool.query('SELECT * FROM review_hold WHERE task_run_id=$1', ['run.t5'])).rows[0];
  assert.equal(hold.status, 'VOID');

  const replay = await inject({
    method: 'POST', url: '/api/v1/task-runs/run.t5/termination-request', headers: systemOperator,
    payload: { reason: 'SUBSCRIPTION_STOPPED' },
  });
  assert.equal(replay.statusCode, 200, replay.body);
  assert.equal(replay.json().idempotent, true);
});

test('human termination reason whitelist: system reasons are rejected; MANUAL follows the chain', async () => {
  await createRun('run.t6', HIGH_RISK_TARGET);
  await startRun('run.t6');
  await submitResult('run.t6', { output: 'manual termination target' });

  const forbidden = await inject({
    method: 'POST', url: '/api/v1/task-runs/run.t6/terminate', headers: owner,
    payload: { reason: 'GRANT_REVOKED' },
  });
  assert.equal(forbidden.statusCode, 400, forbidden.body);
  assert.equal(forbidden.json().error.code, 'TERMINATION_REASON_NOT_ALLOWED');
  assert.equal((await loadRun('run.t6')).status, 'AWAITING_REVIEW');

  const manual = await inject({
    method: 'POST', url: '/api/v1/task-runs/run.t6/terminate', headers: owner,
    payload: { reason: 'MANUAL', reasonRef: 'operator-note' },
  });
  assert.equal(manual.statusCode, 200, manual.body);
  assert.equal(manual.json().status, 'TERMINATED');
  assert.equal(manual.json().reason, 'MANUAL');
  assert.deepEqual(manual.json().chain, ['AWAITING_REVIEW', 'TERMINATION_REQUESTED', 'TERMINATING', 'TERMINATED']);
  assert.equal(await countDeliveries('run.t6'), 0);
});

test('low-risk internal result completes immediately through the delivery ledger (no review)', async () => {
  await createRun('run.t7', { type: 'SESSION_ARTIFACT', uri: 'space:demo' });
  await startRun('run.t7');
  const submitted = await submitResult('run.t7', { output: 'internal artifact', note: 'no external effect' });
  assert.equal(submitted.statusCode, 200, submitted.body);
  const body = submitted.json();
  assert.equal(body.status, 'COMPLETED');
  assert.equal(body.decision, 'ALLOW');
  assert.equal(body.delivered, true);
  assert.match(body.payloadHash, /^sha256:[0-9a-f]{64}$/);
  assert.equal(await countDeliveries('run.t7'), 1);

  const stored = await loadRun('run.t7');
  assert.equal(stored.status, 'COMPLETED');
  assert.equal(stored.output_status, 'DELIVERED');
  assert.equal(stored.review_state, 'NOT_REQUIRED');
  const reviewCount = (await pool.query('SELECT count(*)::int AS n FROM review_task WHERE task_run_id=$1', ['run.t7'])).rows[0].n;
  assert.equal(reviewCount, 0, 'low-risk delivery must not create a review gate');
});

test('review expiry never auto-approves: gate EXPIRED -> TERMINATED(REVIEW_EXPIRED_NOT_EFFECTIVE)', async () => {
  await createRun('run.t8', HIGH_RISK_TARGET);
  await startRun('run.t8');
  const submitted = await submitResult('run.t8', { output: 'expired review target' });
  assert.equal(submitted.statusCode, 202, submitted.body);
  const { reviewTaskId } = submitted.json();
  await pool.query("UPDATE review_task SET expires_at=now()-interval '1 minute' WHERE id=$1", [reviewTaskId]);

  const expired = await inject({
    method: 'POST', url: `/api/v1/review-tasks/${reviewTaskId}/decide`, headers: reviewer,
    payload: { decision: 'APPROVE' },
  });
  assert.equal(expired.statusCode, 410, expired.body);
  assert.equal(expired.json().error.code, 'REVIEW_GATE_EXPIRED');
  assert.equal(await countDeliveries('run.t8'), 0);

  const stored = await loadRun('run.t8');
  assert.equal(stored.status, 'TERMINATED', 'expiry must not auto-approve');
  assert.equal(stored.termination.reason, 'REVIEW_EXPIRED_NOT_EFFECTIVE');
  assert.deepEqual(stored.termination.chain, ['AWAITING_REVIEW', 'TERMINATED']);
  const task = (await pool.query('SELECT * FROM review_task WHERE task_run_id=$1', ['run.t8'])).rows[0];
  assert.equal(task.status, 'EXPIRED');
  const gate = (await pool.query('SELECT * FROM review_gate WHERE task_run_id=$1', ['run.t8'])).rows[0];
  assert.equal(gate.status, 'EXPIRED');
  const hold = (await pool.query('SELECT * FROM review_hold WHERE task_run_id=$1', ['run.t8'])).rows[0];
  assert.equal(hold.status, 'EXPIRED');
});

test('review queue and review holds expose pending work for the console', async () => {
  const queue = await inject({ method: 'GET', url: '/api/v1/review-tasks?status=PENDING', headers: reviewer });
  assert.equal(queue.statusCode, 200, queue.body);
  assert.ok(Array.isArray(queue.json().items));
  assert.ok(queue.json().items.every((item) => item.status === 'PENDING'));
  assert.ok(queue.json().pendingCount >= 1);

  const holds = await inject({ method: 'GET', url: '/api/v1/review-holds?status=HELD', headers: reviewer });
  assert.equal(holds.statusCode, 200, holds.body);
  assert.ok(holds.json().items.some((item) => item.taskRunId === 'run.t2a'));
});
