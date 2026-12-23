// EAAGP-C2-LEASE / C2-7：完成/结果上报路径的 lease + generation 门禁。
//
// 真实性边界：
//   - 使用 embedded-postgres 真实实例，按 governance/db/migrations.mjs 全量迁移（含 v50 的 market_lease
//     新列与 task_run_lease_binding）；
//   - Fastify 真实路由（registerFleetV1 + registerTaskRunReview），身份用 HTTP 头注入（生产为 SSO/mTLS）；
//   - market_session / market_lease 为直接写入的测试夹具（lease JSONB 为占位原文，不代表生产签发）；
//   - 清扫场景直接调用 C2-5 的 sweepLeaseExpiry（部署方按间隔调端点，与 lease-sweep.test.mjs 同口径）。
//
// 覆盖（C2-7 任务项 / AC-9 / AC-11）：
//   1) 有效 lease → POST /complete 成功 COMPLETED，result 落库；
//   2) 有效 lease → POST /result（ALLOW）成功 COMPLETED 并写投递台账；
//   3) 有效 lease → POST /result（高危目标）正常进入 AWAITING_REVIEW；
//   4) 过期 lease → POST /complete 409 LEASE_EXPIRED，状态保持 RUNNING（不落 COMPLETED）；
//   5) 过期 lease → POST /result 409 LEASE_EXPIRED，不投递、不建复核；
//   6) 过期 lease → POST /result（高危目标）409 LEASE_EXPIRED，不进入 AWAITING_REVIEW；
//   7) C2-5 清扫后（lease EXPIRED + generation+1 + binding REVOKED）→ /complete 409，终态不变；
//   8) binding 非 ACTIVE（REVOKED，lease 仍 ACTIVE）→ /complete、/result 均 409 LEASE_NOT_ACTIVE；
//   9) generation 不符 → /complete、/result 均 409 LEASE_GENERATION_STALE；
//  10) 无 binding（历史任务）→ 门禁记录 warn 后放行，/complete 保持既有行为；
//  11) 竞态：另一连接持 lease 排他锁时 /complete 阻塞，提交后按新状态拒绝（LEASE_EXPIRED）；
//  12) 复核通过（AWAITING_REVIEW → COMPLETED）同样受门禁约束：复核期间 lease 过期 → 409，不投递。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import EmbeddedPostgres, { freePort } from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { insertGrantRow } from './gapc-p0-05-fixture.mjs';
import { assertCompletionLeaseGate, registerFleetV1 } from '../src/fleet-v1.ts';
import { LEGACY_TASK_DEFINITION_VERSION_ID, seedAssembledTaskDefinitionFixture } from './task-definition-fixture.mjs';
import { registerTaskRunReview } from '../src/task-run-review.ts';
import { sweepLeaseExpiry } from '../src/lease-sweep.ts';

const DB_USER = 'mfg';
const DB_PASS = 'mfg';
const TENANT = 'tenant-a';
const NODE_ID = 'node-a';
const INSTANCE_ID = 'dsh-a';

const minute = 60_000;
const D = (char) => `sha256:${char.repeat(64)}`;

// 每个场景独立 session/lease，避免用例间互相污染（ACTIVE lease 每 session 唯一）。
const OK_COMPLETE = { sessionId: 'ses.c27.ok.complete', leaseId: 'lease.c27.ok.complete' };
const OK_RESULT = { sessionId: 'ses.c27.ok.result', leaseId: 'lease.c27.ok.result' };
const OK_REVIEW = { sessionId: 'ses.c27.ok.review', leaseId: 'lease.c27.ok.review' };
const SWEPT = { sessionId: 'ses.c27.swept', leaseId: 'lease.c27.swept' };
const EXPIRED_COMPLETE = { sessionId: 'ses.c27.expired.complete', leaseId: 'lease.c27.expired.complete' };
const EXPIRED_RESULT = { sessionId: 'ses.c27.expired.result', leaseId: 'lease.c27.expired.result' };
const EXPIRED_REVIEW = { sessionId: 'ses.c27.expired.review', leaseId: 'lease.c27.expired.review' };
const BINDING_REVOKED = { sessionId: 'ses.c27.binding.revoked', leaseId: 'lease.c27.binding.revoked' };
const STALE_COMPLETE = { sessionId: 'ses.c27.stale.complete', leaseId: 'lease.c27.stale.complete' };
const STALE_RESULT = { sessionId: 'ses.c27.stale.result', leaseId: 'lease.c27.stale.result' };
const RACE = { sessionId: 'ses.c27.race', leaseId: 'lease.c27.race' };
const REVIEW_EXPIRE = { sessionId: 'ses.c27.review.expire', leaseId: 'lease.c27.review.expire' };

const HIGH_RISK_TARGET = { type: 'WEBHOOK', uri: 'https://example.test/c27-hook', dataScope: 'QMS-READ' };

let epg;
let pool;
let app;
let dataDir;
let database;
let port;
let runSeq = 0;



function nextRunId(label) {
  runSeq += 1;
  return `run.c27.${label}.${runSeq}`;
}

async function insertSessionAndLease(client, {
  sessionId, leaseId, tenantId = TENANT, sessionStatus = 'READY',
  leaseStatus = 'ACTIVE', generation = 1, expiresAt = new Date(Date.now() + 10 * minute),
}) {
  await client.query(
    `INSERT INTO market_session
       (session_id,tenant_id,status,principal_user_id,org_position_id,listing_id,grant_id,release_id,
        release_manifest_id,release_manifest_digest,resolved_version,runtime_requirements,resource_id,
        resource_tenant_id,attestation_digest,purpose,idempotency_key,create_request_digest,
        session_manifest_id,manifest_digest,lease_id,revocation_epoch)
     VALUES ($1,$2,$3,'u.owner','pos.c27',NULL,'grant.c27','rel.a','rm.c27',$4,'{}'::jsonb,'{}'::jsonb,
        'dshres.c27',$2,$5,'C2-7 fixture',$6,$7,'sm.c27',$8,$9,1)`,
    [sessionId, tenantId, sessionStatus, D('4'), D('5'), `idem.${sessionId}`, D('6'), D('7'), leaseId],
  );
  await client.query(
    `INSERT INTO market_lease
       (lease_id,tenant_id,session_id,session_manifest_digest,resource_id,sequence,nonce,status,
        revocation_epoch,ttl_seconds,issued_at,expires_at,renew_after,signing_key_id,lease,lease_generation)
     VALUES ($1,$2,$3,$4,'dshres.c27',1,$5,$6,1,300,now(),$7,now(),
        'key.session-lease-test','{"schemaVersion":"eaagp.session-lease/v1","fixture":true}'::jsonb,$8)`,
    [leaseId, tenantId, sessionId, D('7'), `nonce.${sessionId}`, leaseStatus, expiresAt, generation],
  );
}

async function startDb() {
  port = await freePort();
  dataDir = `.pgdata-test-completion-lease-gate-${process.pid}-${randomUUID().slice(0, 8)}`;
  database = `mfg_c27_completion_gate_${randomUUID().slice(0, 8)}`;
  epg = new EmbeddedPostgres({ databaseDir: dataDir, user: DB_USER, password: DB_PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  port = epg.options.port;
  await epg.createDatabase(database);
  const client = new Client({ host: 'localhost', port, user: DB_USER, password: DB_PASS, database });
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
  return client;
}

async function seed(client) {
  // 最小 Release/Assignment 链（与 task-run-lease-gate.test.mjs 同口径的测试夹具）。
  await client.query(`INSERT INTO node (id, name, tenant_id, status) VALUES ($1,$1,$2,'registered')`, [NODE_ID, TENANT]);
  await client.query(`INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks) VALUES ($1,$2,'ready',true)`, [INSTANCE_ID, NODE_ID]);
  await client.query(`INSERT INTO role_definition (id, name, tenant_id, status) VALUES ('role.a','c27-role',$1,'active')`, [TENANT]);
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

  for (const binding of [
    OK_COMPLETE, OK_RESULT, OK_REVIEW, SWEPT, EXPIRED_COMPLETE, EXPIRED_RESULT,
    EXPIRED_REVIEW, BINDING_REVOKED, STALE_COMPLETE, STALE_RESULT, RACE, REVIEW_EXPIRE,
  ]) {
    await insertSessionAndLease(client, binding);
  }
  await seedAssembledTaskDefinitionFixture(client, { assignmentId: 'asg.a' });
}

function makeApp(instancePool) {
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
  registerFleetV1(instance, instancePool);
  registerTaskRunReview(instance, instancePool);
  return instance;
}

const owner = { 'x-principal': 'u.owner', 'x-roles': 'admin', 'x-tenant': TENANT };
const node = { 'x-node-id': NODE_ID };
const reviewer = { 'x-principal': 'u.reviewer', 'x-roles': 'reviewer', 'x-tenant': TENANT };

function errorCodeOf(response) {
  return response.json()?.error?.code ?? null;
}

function errorDetailsOf(response) {
  return response.json()?.error?.details ?? null;
}

async function createRun(id, binding, options = {}) {
  const response = await app.inject({
    method: 'POST', url: '/api/v1/task-runs', headers: owner,
    payload: {
      id, assignmentId: 'asg.a', taskDefinitionVersionId: LEGACY_TASK_DEFINITION_VERSION_ID,
      marketSessionId: binding.sessionId, leaseId: binding.leaseId,
      input: { prompt: id }, ...options,
    },
  });
  assert.equal(response.statusCode, 200, response.body);
  return response.json();
}

/** 创建 → dispatch → start（RUNNING）：用于在“过期”发生前建立合法的运行中任务。 */
async function startedRun(id, binding, options = {}) {
  const created = await createRun(id, binding, options);
  const dispatched = await app.inject({ method: 'POST', url: `/api/v1/task-runs/${id}/dispatch`, headers: owner });
  assert.equal(dispatched.statusCode, 200, dispatched.body);
  const started = await app.inject({ method: 'POST', url: `/api/v1/task-runs/${id}/start`, headers: node });
  assert.equal(started.statusCode, 200, started.body);
  assert.equal(started.json().status, 'RUNNING');
  return created;
}

const completeRun = (id, payload = {}) => app.inject({
  method: 'POST', url: `/api/v1/task-runs/${id}/complete`, headers: node, payload,
});

const submitResult = (id, payload = { output: 'x' }) => app.inject({
  method: 'POST', url: `/api/v1/task-runs/${id}/result`, headers: node, payload: { payload },
});

async function rowOf(sql, params) {
  return (await pool.query(sql, params)).rows[0] ?? null;
}

const runRow = (id) => rowOf('SELECT * FROM task_run WHERE id=$1', [id]);
const activeBindingOf = (id) => rowOf("SELECT * FROM task_run_lease_binding WHERE task_run_id=$1 AND status='ACTIVE'", [id]);
const latestBindingOf = (id) => rowOf('SELECT * FROM task_run_lease_binding WHERE task_run_id=$1 ORDER BY bound_at DESC, binding_id DESC LIMIT 1', [id]);
const leaseRow = (leaseId) => rowOf('SELECT * FROM market_lease WHERE lease_id=$1', [leaseId]);
const statusOf = async (id) => (await runRow(id))?.status ?? null;

async function deliveryCount(id) {
  return Number((await pool.query('SELECT count(*)::int AS n FROM task_run_output_delivery WHERE task_run_id=$1', [id])).rows[0].n);
}

async function gateCount(id) {
  return Number((await pool.query('SELECT count(*)::int AS n FROM review_gate WHERE task_run_id=$1', [id])).rows[0].n);
}

async function reviewTaskCount(id) {
  return Number((await pool.query('SELECT count(*)::int AS n FROM review_task WHERE task_run_id=$1', [id])).rows[0].n);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

before(async () => {
  process.env.LEASE_ENFORCEMENT = 'enforce';
  delete process.env.AUTH_DISABLED;

  const client = await startDb();
  try {
    await seed(client);
  } finally {
    await client.end();
  }
  pool = new Pool({ host: 'localhost', port, user: DB_USER, password: DB_PASS, database, max: 8 });
  app = makeApp(pool);
  await app.ready();
});

after(async () => {
  delete process.env.LEASE_ENFORCEMENT;
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  if (dataDir) {
    try {
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    } catch (error) {
      console.warn(`[c2-7-completion-lease-gate] could not remove ${dataDir}: ${error?.code ?? error}`);
    }
  }
});

test('有效 lease → POST /complete 成功 COMPLETED，result 落库，binding 释放为 RELEASED（C2-4）', async (t) => {
  const id = nextRunId('ok-complete');
  await startedRun(id, OK_COMPLETE);

  const response = await completeRun(id, { result: { ok: true, marker: 'c2-7-complete' } });
  t.diagnostic(`valid complete ${response.statusCode} ${response.body}`);
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.json().status, 'COMPLETED');

  const row = await runRow(id);
  assert.equal(row.status, 'COMPLETED');
  assert.deepEqual(row.result, { ok: true, marker: 'c2-7-complete' });
  // C2-4（task-15）取代 C2-7 当时的「binding 保持 ACTIVE」断言：任务终态必须同一事务内释放占用
  // （契约 lease-generation.md §3.3：RELEASED + released_at，不删行）。
  const settled = await latestBindingOf(id);
  assert.equal(settled.status, 'RELEASED', 'completion must release the occupancy binding');
  assert.equal(settled.release_reason, 'TASK_COMPLETED');
  assert.ok(settled.released_at, 'released_at must be written on release');
  assert.equal(await activeBindingOf(id), null, 'no ACTIVE binding may remain after a successful completion');
  const lease = await leaseRow(OK_COMPLETE.leaseId);
  assert.equal(lease.status, 'ACTIVE');
  assert.equal(lease.lease_generation, 1);
});

test('有效 lease → POST /result（ALLOW）成功 COMPLETED 并写投递台账', async (t) => {
  const id = nextRunId('ok-result');
  await startedRun(id, OK_RESULT);

  const response = await submitResult(id, { output: 'internal artifact', rows: 2 });
  t.diagnostic(`valid result ${response.statusCode} ${response.body}`);
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.json().status, 'COMPLETED');
  assert.equal(response.json().delivered, true);
  assert.equal(await statusOf(id), 'COMPLETED');
  assert.equal(await deliveryCount(id), 1);
});

test('有效 lease → POST /result（高危目标）正常进入 AWAITING_REVIEW（门禁放行，不误伤复核路径）', async (t) => {
  const id = nextRunId('ok-review');
  await startedRun(id, OK_REVIEW, { outputTarget: HIGH_RISK_TARGET });

  const response = await submitResult(id, { output: 'external side effect', amount: 1 });
  t.diagnostic(`valid result → review ${response.statusCode} ${response.body}`);
  assert.equal(response.statusCode, 202, response.body);
  assert.equal(response.json().status, 'AWAITING_REVIEW');
  assert.match(String(response.json().reviewTaskId), /^rvt\./);
  assert.equal(await statusOf(id), 'AWAITING_REVIEW');
  assert.equal(await deliveryCount(id), 0);
  assert.equal(await gateCount(id), 1);
});

test('C2-5 清扫后（binding REVOKED + lease EXPIRED/generation+1）→ /complete 409，终态非 COMPLETED', async (t) => {
  const id = nextRunId('swept');
  await startedRun(id, SWEPT);
  await pool.query("UPDATE market_lease SET expires_at=now() - interval '5 minutes' WHERE lease_id=$1", [SWEPT.leaseId]);
  const before = await leaseRow(SWEPT.leaseId);

  const swept = await sweepLeaseExpiry(pool, { tenantId: TENANT, actor: 'u.sweeper', now: new Date() });
  t.diagnostic(`sweep=${JSON.stringify({ terminated: swept.terminatedTasks.filter((x) => x === id), expired: swept.expiredLeases.filter((x) => x.leaseId === SWEPT.leaseId) })}`);
  const aborted = await runRow(id);
  assert.equal(aborted.status, 'TERMINATED');
  assert.notEqual(aborted.status, 'COMPLETED');
  assert.equal(aborted.termination?.reason, 'LEASE_EXPIRED');
  const binding = await latestBindingOf(id);
  assert.equal(binding.status, 'REVOKED');
  assert.equal(binding.release_reason, 'LEASE_EXPIRED');
  const lease = await leaseRow(SWEPT.leaseId);
  assert.equal(lease.status, 'EXPIRED');
  assert.equal(lease.lease_generation, before.lease_generation + 1);
  assert.equal(await deliveryCount(id), 0);

  const late = await completeRun(id, { result: { mustNotLand: true } });
  t.diagnostic(`swept complete ${late.statusCode} ${late.body}`);
  assert.equal(late.statusCode, 409, late.body);
  assert.notEqual(await statusOf(id), 'COMPLETED');
  assert.equal(await deliveryCount(id), 0);
});

test('过期 lease（ACTIVE 但 expires_at < now）→ /complete 409 LEASE_EXPIRED，状态保持 RUNNING 且不写结果', async (t) => {
  const id = nextRunId('expired-complete');
  await startedRun(id, EXPIRED_COMPLETE);
  // 任务已进入 RUNNING；执行期间 lease 过期（task-14 续租未覆盖的场景）。
  await pool.query("UPDATE market_lease SET expires_at=now() - interval '1 minute' WHERE lease_id=$1", [EXPIRED_COMPLETE.leaseId]);
  const before = await runRow(id);

  const response = await completeRun(id, { result: { mustNotLand: true } });
  t.diagnostic(`expired complete ${response.statusCode} ${response.body}; task.status=${await statusOf(id)}`);
  assert.equal(response.statusCode, 409, response.body);
  assert.equal(errorCodeOf(response), 'LEASE_EXPIRED');
  assert.equal(errorDetailsOf(response)?.leaseId, EXPIRED_COMPLETE.leaseId);
  const after = await runRow(id);
  assert.equal(after.status, 'RUNNING', 'an expired lease must never be reported as COMPLETED');
  assert.equal(after.result, null, 'the gate must run in the same transaction as the result write (no partial write)');
  assert.equal(new Date(after.updated_at).toISOString(), new Date(before.updated_at).toISOString());
  assert.equal((await activeBindingOf(id)).status, 'ACTIVE', 'a refused completion must not mutate the binding');
});

test('过期 lease → POST /result 409 LEASE_EXPIRED，不投递、不落 COMPLETED', async (t) => {
  const id = nextRunId('expired-result');
  await startedRun(id, EXPIRED_RESULT);
  await pool.query("UPDATE market_lease SET expires_at=now() - interval '1 minute' WHERE lease_id=$1", [EXPIRED_RESULT.leaseId]);

  const response = await submitResult(id, { output: 'must not land' });
  t.diagnostic(`expired result ${response.statusCode} ${response.body}`);
  assert.equal(response.statusCode, 409, response.body);
  assert.equal(errorCodeOf(response), 'LEASE_EXPIRED');
  assert.equal(await statusOf(id), 'RUNNING');
  assert.equal(await deliveryCount(id), 0, 'gate failure must leave no delivery record');
  assert.equal((await runRow(id)).result, null);
});

test('过期 lease → POST /result（高危目标）409 LEASE_EXPIRED，不进入 AWAITING_REVIEW、不建复核闸门', async (t) => {
  const id = nextRunId('expired-review');
  await startedRun(id, EXPIRED_REVIEW, { outputTarget: HIGH_RISK_TARGET });
  await pool.query("UPDATE market_lease SET expires_at=now() - interval '1 minute' WHERE lease_id=$1", [EXPIRED_REVIEW.leaseId]);

  const response = await submitResult(id, { output: 'external side effect' });
  t.diagnostic(`expired → review ${response.statusCode} ${response.body}; task.status=${await statusOf(id)}`);
  assert.equal(response.statusCode, 409, response.body);
  assert.equal(errorCodeOf(response), 'LEASE_EXPIRED');
  assert.equal(await statusOf(id), 'RUNNING', 'an expired lease must not open a review gate that could later complete');
  assert.equal(await gateCount(id), 0);
  assert.equal(await reviewTaskCount(id), 0);
  assert.equal(await deliveryCount(id), 0);
});

test('binding 非 ACTIVE（REVOKED，lease 仍 ACTIVE）→ /complete、/result 均 409 LEASE_NOT_ACTIVE', async (t) => {
  const completeId = nextRunId('binding-revoked-complete');
  await startedRun(completeId, BINDING_REVOKED);
  const resultId = nextRunId('binding-revoked-result');
  await startedRun(resultId, BINDING_REVOKED);
  // 模拟清扫/生命周期已把占用关系收口，但任务状态尚未被收口（部分失败/并发窗口）。
  await pool.query(
    "UPDATE task_run_lease_binding SET status='REVOKED',released_at=now(),release_reason='LEASE_EXPIRED' WHERE task_run_id=$1 AND status='ACTIVE'",
    [completeId],
  );
  await pool.query(
    "UPDATE task_run_lease_binding SET status='REVOKED',released_at=now(),release_reason='LEASE_EXPIRED' WHERE task_run_id=$1 AND status='ACTIVE'",
    [resultId],
  );

  const completed = await completeRun(completeId, { result: { mustNotLand: true } });
  t.diagnostic(`revoked-binding complete ${completed.statusCode} ${completed.body}`);
  assert.equal(completed.statusCode, 409, completed.body);
  assert.equal(errorCodeOf(completed), 'LEASE_NOT_ACTIVE');
  assert.equal(errorDetailsOf(completed)?.bindingStatus, 'REVOKED');
  assert.equal(await statusOf(completeId), 'RUNNING');
  assert.equal((await runRow(completeId)).result, null);

  const submitted = await submitResult(resultId, { output: 'must not land' });
  t.diagnostic(`revoked-binding result ${submitted.statusCode} ${submitted.body}`);
  assert.equal(submitted.statusCode, 409, submitted.body);
  assert.equal(errorCodeOf(submitted), 'LEASE_NOT_ACTIVE');
  assert.equal(await statusOf(resultId), 'RUNNING');
  assert.equal(await deliveryCount(resultId), 0);
});

test('generation 不符（binding 快照 < 当前 lease generation）→ /complete、/result 均 409 LEASE_GENERATION_STALE', async (t) => {
  const completeId = nextRunId('stale-complete');
  await startedRun(completeId, STALE_COMPLETE);
  const resultId = nextRunId('stale-result');
  await startedRun(resultId, STALE_RESULT);
  assert.equal((await activeBindingOf(completeId)).lease_generation, 1);
  assert.equal((await activeBindingOf(resultId)).lease_generation, 1);
  // 模拟清扫/重签推进代际：同一行 generation+1，旧执行者（binding 快照）必须被拒（契约 §4.2/§4.4）。
  await pool.query('UPDATE market_lease SET lease_generation=lease_generation+1 WHERE lease_id=$1', [STALE_COMPLETE.leaseId]);
  await pool.query('UPDATE market_lease SET lease_generation=lease_generation+1 WHERE lease_id=$1', [STALE_RESULT.leaseId]);

  const completed = await completeRun(completeId, { result: { mustNotLand: true } });
  t.diagnostic(`stale-generation complete ${completed.statusCode} ${completed.body}`);
  assert.equal(completed.statusCode, 409, completed.body);
  assert.equal(errorCodeOf(completed), 'LEASE_GENERATION_STALE');
  assert.deepEqual(errorDetailsOf(completed), { leaseId: STALE_COMPLETE.leaseId, bindingGeneration: 1, currentGeneration: 2 });
  assert.equal(await statusOf(completeId), 'RUNNING');
  assert.equal((await runRow(completeId)).result, null);

  const submitted = await submitResult(resultId, { output: 'must not land' });
  t.diagnostic(`stale-generation result ${submitted.statusCode} ${submitted.body}`);
  assert.equal(submitted.statusCode, 409, submitted.body);
  assert.equal(errorCodeOf(submitted), 'LEASE_GENERATION_STALE');
  assert.equal(await statusOf(resultId), 'RUNNING');
  assert.equal(await deliveryCount(resultId), 0);
});

test('无 binding（历史任务）→ 门禁记录 warn 后放行，/complete 保持既有行为（不凭空 409）', async (t) => {
  const legacyId = nextRunId('legacy');
  await pool.query("INSERT INTO task_run (id,runtime_instance_id,status) VALUES ($1,'dsh-a','RUNNING')", [legacyId]);

  const warnings = [];
  const outcome = await assertCompletionLeaseGate(
    pool,
    { id: legacyId, session_id: null },
    { warn: (info, message) => warnings.push({ info, message }) },
  );
  assert.equal(outcome, 'SKIPPED_NO_BINDING');
  assert.equal(warnings.length, 1, 'historical no-binding completion must be recorded');
  assert.equal(warnings[0].info.taskRunId, legacyId);
  assert.equal(warnings[0].info.reason, 'NO_LEASE_BINDING');

  const response = await completeRun(legacyId, { result: { legacy: true } });
  t.diagnostic(`legacy complete ${response.statusCode} ${response.body}; warnings=${JSON.stringify(warnings)}`);
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.json().status, 'COMPLETED');
  assert.deepEqual((await runRow(legacyId)).result, { legacy: true });
});

test('竞态：另一连接持 lease 排他锁时 /complete 阻塞，提交后按新状态拒绝（LEASE_EXPIRED）', async (t) => {
  const id = nextRunId('race');
  await startedRun(id, RACE);

  const writer = new Client({ host: 'localhost', port, user: DB_USER, password: DB_PASS, database });
  await writer.connect();
  let committed = false;
  try {
    await writer.query('BEGIN');
    await writer.query("UPDATE market_lease SET expires_at=now() - interval '1 minute' WHERE lease_id=$1", [RACE.leaseId]);

    const pending = completeRun(id, { result: { mustNotLand: true } });
    // 门禁对 lease 行加 FOR SHARE：必须等待写者提交，而不是读到旧值就放行。
    const settled = await Promise.race([
      pending.then((response) => ({ raced: true, response })),
      sleep(400).then(() => ({ raced: false })),
    ]);
    assert.equal(settled.raced, false, 'complete must block on the lease row lock held by the concurrent expiry writer');

    await writer.query('COMMIT');
    committed = true;
    const response = await pending;
    t.diagnostic(`race complete ${response.statusCode} ${response.body}; blocked_before_commit=${!settled.raced}; task.status=${await statusOf(id)}`);
    assert.equal(response.statusCode, 409, response.body);
    assert.equal(errorCodeOf(response), 'LEASE_EXPIRED');
    assert.equal(await statusOf(id), 'RUNNING', 'the blocked gate must re-read the expired row and reject');
    assert.equal((await runRow(id)).result, null);
  } finally {
    if (!committed) await writer.query('ROLLBACK').catch(() => {});
    await writer.end().catch(() => {});
  }
});

test('复核通过（AWAITING_REVIEW → COMPLETED）同样受门禁约束：复核期间 lease 过期 → 409，不投递', async (t) => {
  const id = nextRunId('review-expire');
  await startedRun(id, REVIEW_EXPIRE, { outputTarget: HIGH_RISK_TARGET });
  const submitted = await submitResult(id, { output: 'gated external side effect' });
  assert.equal(submitted.statusCode, 202, submitted.body);
  const reviewTaskId = submitted.json().reviewTaskId;
  assert.equal(await statusOf(id), 'AWAITING_REVIEW');

  // 复核期间 lease 过期（续租失败/清扫尚未落地的窗口）。
  await pool.query("UPDATE market_lease SET expires_at=now() - interval '1 minute' WHERE lease_id=$1", [REVIEW_EXPIRE.leaseId]);

  const decided = await app.inject({
    method: 'POST', url: `/api/v1/review-tasks/${reviewTaskId}/decide`, headers: reviewer,
    payload: { decision: 'APPROVE' },
  });
  t.diagnostic(`review approve with expired lease ${decided.statusCode} ${decided.body}; task.status=${await statusOf(id)}`);
  assert.equal(decided.statusCode, 409, decided.body);
  assert.equal(errorCodeOf(decided), 'LEASE_EXPIRED');
  assert.equal(await statusOf(id), 'AWAITING_REVIEW', 'a stale lease must not be completed through review approval');
  assert.equal(await deliveryCount(id), 0);
  assert.equal((await runRow(id)).output_status, 'GATED');
  assert.equal((await rowOf('SELECT status FROM review_task WHERE id=$1', [reviewTaskId]))?.status, 'PENDING');
});
