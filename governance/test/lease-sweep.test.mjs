// EAAGP-C2-LEASE / C2-5（task-16）：Lease 过期清扫 + 禁止新任务 + 不得误判成功。
//
// 真实性边界：
//   - 使用 embedded-postgres 真实实例，按 governance/db/migrations.mjs 全量迁移（含 v50 的
//     market_lease 新列与 task_run_lease_binding）；
//   - Fastify 真实路由（registerFleetV1 + registerLeaseSweep），身份用 HTTP 头注入（生产为 SSO/mTLS），
//     与 task-run-lease-gate / task-run-lease-binding 测试同口径；
//   - market_session / market_lease 为直接写入的测试夹具（lease JSONB 为占位原文，不代表生产签发）；
//   - 清扫器在进程外由测试直接调用（部署方按间隔调端点），与 offline sweep 同口径。
//
// 覆盖（AC-9 / AC-10 与本卡任务项）：
//   1) 过期 ACTIVE lease → EXPIRED、generation+1、审计事件；重复 sweep 幂等（不重复 +1 / 不重复审计）；
//   2) 过期期间完成 → 非 COMPLETED（TERMINATED + LEASE_EXPIRED），/complete 被拒且不改写历史 COMPLETED；
//   3) 卡在 DISPATCHING（方案 b）：保持 DISPATCHING + 超时审计 + retryable/cancellable + error.code=LEASE_EXPIRED，
//      start 仍被门禁拒绝、complete 不可能成功；超时后经终止链取消；
//   4) 孤立 Session 回收（无未终态任务、无有效 lease）；有有效 lease / 有未终态任务不回收；
//   5) 锁序/并发：与 RUNNING 门禁并发不死锁（task_run → binding → lease 同序）；
//   6) 过期后创建/启动被拒（回收后的 session 创建 409 SESSION_TERMINATED；门禁复用 LEASE_EXPIRED）。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import EmbeddedPostgres, { freePort } from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { insertGrantRow } from './gapc-p0-05-fixture.mjs';
import { registerFleetV1 } from '../src/fleet-v1.ts';
import { LEGACY_TASK_DEFINITION_VERSION_ID, seedAssembledTaskDefinitionFixture } from './task-definition-fixture.mjs';
import {
  LEASE_RENEW_ACTION,
  LEASE_RENEW_FAILED,
  LEASE_RENEW_GRACE_SOURCE,
  LEASE_RENEW_TASK_AUDIT_ACTION,
} from '../src/delivery/lease-renewal.ts';
import {
  LEASE_SWEEP_AUDIT_ACTION,
  LEASE_SWEEP_PATH,
  LEASE_SWEEP_SESSION_AUDIT_ACTION,
  LEASE_SWEEP_SOURCE,
  registerLeaseSweep,
  sweepLeaseExpiry,
} from '../src/lease-sweep.ts';

const DB_USER = 'mfg';
const DB_PASS = 'mfg';
const TENANT = 'tenant-a';
const TENANT_B = 'tenant-b';
const NODE_ID = 'node-a';
const INSTANCE_ID = 'dsh-a';

const D = (char) => `sha256:${char.repeat(64)}`;
const owner = { 'x-principal': 'u.owner', 'x-roles': 'admin', 'x-tenant': TENANT };
const node = { 'x-node-id': NODE_ID };
const reviewer = { 'x-principal': 'u.reviewer', 'x-roles': 'reviewer', 'x-tenant': TENANT };

// 场景夹具（每个场景独立 session/lease；各用例在开始时按需创建，避免租户级 sweep 提前收口别的夹具）。
const EXPIRE = { sessionId: 'ses.c25.expire', leaseId: 'lease.c25.expire', generation: 1 };
const DONE = { sessionId: 'ses.c25.done', leaseId: 'lease.c25.done', generation: 3 };
const DISPATCH = { sessionId: 'ses.c25.dispatch', leaseId: 'lease.c25.dispatch', generation: 1 };
const ORPHAN = { sessionId: 'ses.c25.orphan', leaseId: 'lease.c25.orphan', generation: 1 };
const HEALTHY = { sessionId: 'ses.c25.healthy', leaseId: 'lease.c25.healthy', generation: 2 };
const BUSY = { sessionId: 'ses.c25.busy', leaseId: 'lease.c25.busy', generation: 1 };
const CONCURRENT = { sessionId: 'ses.c25.concurrent', leaseId: 'lease.c25.concurrent', generation: 2 };
const REVIEW = { sessionId: 'ses.c25.review', leaseId: 'lease.c25.review', generation: 1 };
// C2-8（task-28）：续租宽限到期主动收口夹具。
const GRACE_FUTURE = { sessionId: 'ses.c28.grace-future', leaseId: 'lease.c28.grace-future', generation: 1 };
const GRACE_TASK = { sessionId: 'ses.c28.grace-task', leaseId: 'lease.c28.grace-task', generation: 2 };
const GRACE_COEXIST = { sessionId: 'ses.c28.grace-coexist', leaseId: 'lease.c28.grace-coexist', generation: 3 };
const GRACE_NOBINDING = { sessionId: 'ses.c28.grace-nobinding', leaseId: 'lease.c28.grace-nobinding', generation: 4 };

let epg;
let pool;
let app;
let dataDir;
let database;
let port;
let runSeq = 0;



function nextRunId(label) {
  runSeq += 1;
  return `run.c25.${label}.${runSeq}`;
}

async function insertSessionAndLease(client, {
  sessionId, leaseId, tenantId = TENANT, sessionStatus = 'READY',
  leaseStatus = 'ACTIVE', generation = 1, expiresAt = new Date(Date.now() + 10 * 60_000),
  renewalGraceUntil = null,
}) {
  await client.query(
    `INSERT INTO market_session
       (session_id,tenant_id,status,principal_user_id,org_position_id,listing_id,grant_id,release_id,
        release_manifest_id,release_manifest_digest,resolved_version,runtime_requirements,resource_id,
        resource_tenant_id,attestation_digest,purpose,idempotency_key,create_request_digest,
        session_manifest_id,manifest_digest,lease_id,revocation_epoch)
     VALUES ($1,$2,$3,'u.owner','pos.c25',NULL,'grant.c25','rel.a','rm.c25',$4,'{}'::jsonb,'{}'::jsonb,
        'dshres.c25',$2,$5,'C2-5 fixture',$6,$7,'sm.c25',$8,$9,1)`,
    [sessionId, tenantId, sessionStatus, D('4'), D('5'), `idem.${sessionId}`, D('6'), D('7'), leaseId],
  );
  await client.query(
    `INSERT INTO market_lease
       (lease_id,tenant_id,session_id,session_manifest_digest,resource_id,sequence,nonce,status,
        revocation_epoch,ttl_seconds,issued_at,expires_at,renew_after,signing_key_id,lease,lease_generation,
        renewal_grace_until)
     VALUES ($1,$2,$3,$4,'dshres.c25',1,$5,$6,1,300,now(),$7,now(),
        'key.session-lease-test','{"schemaVersion":"eaagp.session-lease/v1","fixture":true}'::jsonb,$8,$9)`,
    [leaseId, tenantId, sessionId, D('7'), `nonce.${sessionId}`, leaseStatus, expiresAt, generation, renewalGraceUntil],
  );
}

async function startDb() {
  port = await freePort();
  dataDir = `.pgdata-test-lease-sweep-${process.pid}-${randomUUID().slice(0, 8)}`;
  database = `mfg_c25_lease_sweep_${randomUUID().slice(0, 8)}`;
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
  await client.query(`INSERT INTO node (id, name, tenant_id, status) VALUES ($1,$1,$2,'registered')`, [NODE_ID, TENANT]);
  await client.query(`INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks) VALUES ($1,$2,'ready',true)`, [INSTANCE_ID, NODE_ID]);
  await client.query(`INSERT INTO role_definition (id, name, tenant_id, status) VALUES ('role.a','c25-role',$1,'active')`, [TENANT]);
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
  await seedAssembledTaskDefinitionFixture(client, { assignmentId: 'asg.a' });
}

/** 按需创建一组 session + lease 夹具（租户级 sweep 下避免提前收口其它用例的夹具）。 */
async function addFixture(binding, options = {}) {
  await insertSessionAndLease(pool, { ...binding, ...options });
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
  registerLeaseSweep(instance, instancePool);
  return instance;
}

function errorCodeOf(response) {
  return response.json()?.error?.code ?? null;
}

async function createRun(id, binding, options = {}) {
  return app.inject({
    method: 'POST', url: '/api/v1/task-runs', headers: owner,
    payload: { id, assignmentId: 'asg.a', taskDefinitionVersionId: LEGACY_TASK_DEFINITION_VERSION_ID, marketSessionId: binding.sessionId, leaseId: binding.leaseId, input: { prompt: id }, ...options },
  });
}

async function bindAndDispatch(id, binding) {
  const created = await createRun(id, binding);
  assert.equal(created.statusCode, 200, created.body);
  const dispatched = await app.inject({ method: 'POST', url: `/api/v1/task-runs/${id}/dispatch`, headers: owner });
  assert.equal(dispatched.statusCode, 200, dispatched.body);
  assert.equal(dispatched.json().status, 'DISPATCHING');
  return created.json();
}

async function startedRun(id, binding) {
  await bindAndDispatch(id, binding);
  const started = await app.inject({ method: 'POST', url: `/api/v1/task-runs/${id}/start`, headers: node });
  assert.equal(started.statusCode, 200, started.body);
  assert.equal(started.json().status, 'RUNNING');
}

const startRun = (id) => app.inject({ method: 'POST', url: `/api/v1/task-runs/${id}/start`, headers: node });
const completeRun = (id) => app.inject({ method: 'POST', url: `/api/v1/task-runs/${id}/complete`, headers: node });

async function rowOf(sql, params) {
  return (await pool.query(sql, params)).rows[0] ?? null;
}

async function taskRow(id) {
  return rowOf('SELECT * FROM task_run WHERE id=$1', [id]);
}

async function leaseRow(leaseId) {
  return rowOf('SELECT * FROM market_lease WHERE lease_id=$1', [leaseId]);
}

async function bindingRow(taskRunId) {
  return rowOf("SELECT * FROM task_run_lease_binding WHERE task_run_id=$1 AND status='ACTIVE'", [taskRunId]);
}

async function sessions(ids) {
  const { rows } = await pool.query('SELECT session_id,status,revocation_epoch FROM market_session WHERE session_id = ANY($1::text[]) ORDER BY session_id', [ids]);
  return rows;
}

/** authz_log.data_scope 是 TEXT；按 JSON 取值过滤。 */
async function auditsOf(event, action = LEASE_SWEEP_AUDIT_ACTION) {
  const { rows } = await pool.query(
    "SELECT * FROM authz_log WHERE action=$1 AND data_scope::jsonb->>'event'=$2 ORDER BY id",
    [action, event],
  );
  return rows.map((row) => ({ ...row, scope: JSON.parse(row.data_scope) }));
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} did not settle within ${ms}ms (possible deadlock)`)), ms);
    timer.unref?.();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

before(async () => {
  process.env.LEASE_ENFORCEMENT = 'enforce';
  delete process.env.AUTH_DISABLED;
  delete process.env.LEASE_DISPATCH_TIMEOUT_SECONDS;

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
  delete process.env.LEASE_DISPATCH_TIMEOUT_SECONDS;
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  if (dataDir) {
    try {
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    } catch (error) {
      console.warn(`[c2-5-lease-sweep] could not remove ${dataDir}: ${error?.code ?? error}`);
    }
  }
});

test('AC-10：过期 ACTIVE lease → EXPIRED、generation+1、审计事件；重复 sweep 幂等', async (t) => {
  await addFixture(EXPIRE, { expiresAt: new Date(Date.now() - 5 * 60_000) });
  const before = await leaseRow(EXPIRE.leaseId);
  assert.equal(before.status, 'ACTIVE');
  assert.equal(before.lease_generation, EXPIRE.generation);

  const now = new Date();
  const first = await sweepLeaseExpiry(pool, { tenantId: TENANT, actor: 'u.sweeper', now });
  const observed = first.expiredLeases.find((item) => item.leaseId === EXPIRE.leaseId);
  t.diagnostic(`sweep#1 expiredLeases=${JSON.stringify(first.expiredLeases)}`);

  const after = await leaseRow(EXPIRE.leaseId);
  assert.equal(after.status, 'EXPIRED', 'expired ACTIVE lease must be marked EXPIRED');
  assert.equal(after.lease_generation, EXPIRE.generation + 1, 'expiry sweep must bump lease_generation by exactly 1');
  assert.equal(observed?.generationBefore, EXPIRE.generation);
  assert.equal(observed?.generationAfter, EXPIRE.generation + 1);
  const expiredAudits = (await auditsOf('LEASE_EXPIRED')).filter((row) => row.scope.leaseId === EXPIRE.leaseId);
  assert.equal(expiredAudits.length, 1, 'one LEASE_EXPIRED audit event per expiry');
  assert.equal(expiredAudits[0].scope.generationAfter, EXPIRE.generation + 1);

  // 幂等：同一 now 再跑一次，不重复 +1、不重复审计。
  const second = await sweepLeaseExpiry(pool, { tenantId: TENANT, actor: 'u.sweeper', now });
  assert.equal(second.expiredLeases.some((item) => item.leaseId === EXPIRE.leaseId), false);
  assert.equal((await leaseRow(EXPIRE.leaseId)).lease_generation, EXPIRE.generation + 1);
  const expiredAuditsAgain = (await auditsOf('LEASE_EXPIRED')).filter((row) => row.scope.leaseId === EXPIRE.leaseId);
  assert.equal(expiredAuditsAgain.length, 1, 're-running the sweep must not duplicate the expiry audit');
});

test('AC-9：过期期间完成 → 非 COMPLETED（LEASE_EXPIRED），且历史 COMPLETED 不被改写', async (t) => {
  await addFixture(DONE);
  const binding = DONE;
  const completedId = nextRunId('done-history');
  await startedRun(completedId, binding);
  const completed = await completeRun(completedId);
  assert.equal(completed.statusCode, 200, completed.body);
  const historyBefore = await taskRow(completedId);
  assert.equal(historyBefore.status, 'COMPLETED');
  const historyUpdatedAt = new Date(historyBefore.updated_at).toISOString();
  const historyResult = JSON.stringify(historyBefore.result ?? null);

  const runningId = nextRunId('done-running');
  await startedRun(runningId, binding);
  assert.equal((await taskRow(runningId)).status, 'RUNNING');

  // lease 在任务执行期间过期（task-14 续租未覆盖的场景）。
  await pool.query("UPDATE market_lease SET expires_at=now() - interval '5 minutes' WHERE lease_id=$1", [binding.leaseId]);
  const now = new Date();
  const result = await sweepLeaseExpiry(pool, { tenantId: TENANT, actor: 'u.sweeper', now });
  t.diagnostic(`AC-9 sweep=${JSON.stringify({ terminated: result.terminatedTasks, expired: result.expiredLeases })}`);

  const terminated = await taskRow(runningId);
  assert.equal(terminated.status, 'TERMINATED', 'a TaskRun bound to an expired lease must not stay RUNNING');
  assert.notEqual(terminated.status, 'COMPLETED');
  assert.equal(terminated.termination?.reason, 'LEASE_EXPIRED');
  assert.equal(terminated.termination?.error?.code, 'LEASE_EXPIRED');
  assert.equal(terminated.termination?.source, LEASE_SWEEP_SOURCE);
  const released = await rowOf(
    'SELECT * FROM task_run_lease_binding WHERE task_run_id=$1 AND status=$2',
    [runningId, 'REVOKED'],
  );
  assert.ok(released, 'binding must not stay ACTIVE after the lease expired');
  assert.equal(released.release_reason, 'LEASE_EXPIRED');
  assert.equal((await leaseRow(binding.leaseId)).lease_generation, binding.generation + 1);

  // 终态不得被清理流程改写：COMPLETED 历史记录保持原样（status/updated_at/result）。
  const historyAfter = await taskRow(completedId);
  assert.equal(historyAfter.status, 'COMPLETED');
  assert.equal(new Date(historyAfter.updated_at).toISOString(), historyUpdatedAt);
  assert.equal(JSON.stringify(historyAfter.result ?? null), historyResult);

  // 过期期间/之后的“完成上报”不得被判成功：已被终止链收口，/complete 返回 409 且状态不变。
  const lateComplete = await completeRun(runningId);
  t.diagnostic(`AC-9 late complete ${lateComplete.statusCode} ${lateComplete.body}`);
  assert.equal(lateComplete.statusCode, 409, lateComplete.body);
  assert.equal(errorCodeOf(lateComplete), 'RUN_INVALID_TRANSITION');
  assert.equal((await taskRow(runningId)).status, 'TERMINATED', 'late complete must not rewrite the aborted run');
  assert.notEqual((await taskRow(runningId)).status, 'COMPLETED');

  const abortAudits = (await auditsOf('LEASE_EXPIRED_TASK_TERMINATED')).filter((row) => row.scope.taskRunId === runningId);
  assert.equal(abortAudits.length, 1, 'lease-expired termination must be audited');
  assert.equal(abortAudits[0].scope.reason, 'LEASE_EXPIRED');
  assert.deepEqual(abortAudits[0].scope.chain, ['RUNNING', 'TERMINATION_REQUESTED', 'TERMINATING', 'TERMINATED']);

  // 幂等：再跑一次 sweep 不改写终态。
  await sweepLeaseExpiry(pool, { tenantId: TENANT, actor: 'u.sweeper', now });
  assert.equal((await taskRow(runningId)).status, 'TERMINATED');
});

test('方案 b：卡在 DISPATCHING → 保持 DISPATCHING + 超时审计 + 可重试/可取消；超时后经终止链取消', async (t) => {
  await addFixture(DISPATCH);
  const binding = DISPATCH;
  const id = nextRunId('dispatch');
  await bindAndDispatch(id, binding);
  await pool.query("UPDATE market_lease SET expires_at=now() - interval '5 minutes' WHERE lease_id=$1", [binding.leaseId]);

  const t0 = new Date();
  const timeoutMs = 10 * 60_000;
  const first = await sweepLeaseExpiry(pool, { tenantId: TENANT, actor: 'u.sweeper', now: t0, dispatchTimeoutMs: timeoutMs });
  t.diagnostic(`scheme-b first sweep=${JSON.stringify({ timeouts: first.dispatchTimeouts, terminated: first.terminatedTasks })}`);

  const marked = await taskRow(id);
  assert.equal(marked.status, 'DISPATCHING', 'scheme b: the stuck DISPATCHING run stays DISPATCHING in the first pass');
  assert.equal(marked.termination?.source, LEASE_SWEEP_SOURCE);
  assert.equal(marked.termination?.phase, 'DISPATCH_EXPIRED');
  assert.equal(marked.termination?.error?.code, 'LEASE_EXPIRED');
  assert.equal(marked.termination?.retryable, true, 'scheme b must declare explicit retry semantics');
  assert.equal(marked.termination?.cancellable, true, 'scheme b must declare explicit cancel semantics');
  assert.ok(marked.termination?.cancellableAt, 'scheme b must publish when the sweep will cancel the run');
  assert.equal((await bindingRow(id))?.status, 'ACTIVE', 'binding stays ACTIVE so the gate keeps returning LEASE_EXPIRED');
  assert.equal(first.dispatchTimeouts.includes(id), true);
  const timeoutAudits = (await auditsOf('LEASE_EXPIRED_DISPATCH_TIMEOUT')).filter((row) => row.scope.taskRunId === id);
  assert.equal(timeoutAudits.length, 1, 'scheme b must emit a dispatch-timeout audit event');
  assert.equal(timeoutAudits[0].scope.error?.code, 'LEASE_EXPIRED');

  // 门禁复用（task-13）：过期 lease 的 DISPATCHING 任务无法进入 RUNNING。
  const startAttempt = await startRun(id);
  t.diagnostic(`scheme-b start ${startAttempt.statusCode} ${startAttempt.body}`);
  assert.equal(startAttempt.statusCode, 409, startAttempt.body);
  assert.equal(errorCodeOf(startAttempt), 'LEASE_EXPIRED');
  assert.equal((await taskRow(id)).status, 'DISPATCHING');

  // 不伪造成功：DISPATCHING → COMPLETED 不是合法边，complete 必失败且状态不变。
  const completeAttempt = await completeRun(id);
  assert.equal(completeAttempt.statusCode, 409, completeAttempt.body);
  assert.equal((await taskRow(id)).status, 'DISPATCHING');

  // 超时后由后续 sweep 经合法终止链取消（DISPATCHING → TERMINATION_REQUESTED 是既有边，不扩展状态机）。
  const later = new Date(t0.getTime() + timeoutMs + 1_000);
  const second = await sweepLeaseExpiry(pool, { tenantId: TENANT, actor: 'u.sweeper', now: later, dispatchTimeoutMs: timeoutMs });
  t.diagnostic(`scheme-b cancel sweep=${JSON.stringify({ cancelled: second.cancelledDispatches, terminated: second.terminatedTasks })}`);
  assert.equal(second.cancelledDispatches.includes(id), true);
  const cancelled = await taskRow(id);
  assert.equal(cancelled.status, 'TERMINATED');
  assert.equal(cancelled.termination?.reason, 'LEASE_EXPIRED');
  assert.deepEqual(cancelled.termination?.chain, ['DISPATCHING', 'TERMINATION_REQUESTED', 'TERMINATING', 'TERMINATED']);
  assert.equal(cancelled.termination?.error?.code, 'LEASE_EXPIRED');
  assert.ok(await rowOf('SELECT 1 FROM task_run_lease_binding WHERE task_run_id=$1 AND status=$2', [id, 'REVOKED']));

  // 幂等：超时取消只发生一次。
  const third = await sweepLeaseExpiry(pool, { tenantId: TENANT, actor: 'u.sweeper', now: later, dispatchTimeoutMs: timeoutMs });
  assert.equal(third.cancelledDispatches.includes(id), false);
  const cancelAudits = (await auditsOf('LEASE_EXPIRED_TASK_TERMINATED')).filter((row) => row.scope.taskRunId === id);
  assert.equal(cancelAudits.length, 1);
});

test('AC-10：回收孤立 Session（无未终态任务、无有效 lease）；有有效 lease / 未终态任务不回收', async (t) => {
  await addFixture(ORPHAN, { expiresAt: new Date(Date.now() - 5 * 60_000) });
  await addFixture(HEALTHY);
  await addFixture(BUSY);
  const busyId = nextRunId('busy');
  await bindAndDispatch(busyId, BUSY);
  await pool.query("UPDATE market_lease SET expires_at=now() - interval '5 minutes' WHERE lease_id=$1", [BUSY.leaseId]);
  const orphanBefore = await rowOf('SELECT status,revocation_epoch FROM market_session WHERE session_id=$1', [ORPHAN.sessionId]);
  assert.equal(orphanBefore.status, 'READY');

  const now = new Date();
  const result = await sweepLeaseExpiry(pool, { tenantId: TENANT, actor: 'u.sweeper', now, dispatchTimeoutMs: 10 * 60_000 });
  t.diagnostic(`AC-10 reclaimed=${JSON.stringify(result.reclaimedSessions)}`);
  assert.equal(result.reclaimedSessions.includes(ORPHAN.sessionId), true, 'orphan session must be reclaimed');

  const [orphanAfter] = await sessions([ORPHAN.sessionId]);
  assert.equal(orphanAfter.status, 'TERMINATED');
  assert.equal(orphanAfter.revocation_epoch, orphanBefore.revocation_epoch + 1);
  const reclaimAudits = (await auditsOf('SESSION_RECLAIMED', LEASE_SWEEP_SESSION_AUDIT_ACTION))
    .filter((row) => row.scope.sessionId === ORPHAN.sessionId);
  assert.equal(reclaimAudits.length, 1, 'session reclamation must be audited');

  const [healthyAfter] = await sessions([HEALTHY.sessionId]);
  assert.equal(healthyAfter.status, 'READY', 'a session with a valid ACTIVE lease must not be reclaimed');
  assert.equal((await leaseRow(HEALTHY.leaseId)).status, 'ACTIVE');

  // 有过期 lease 但仍有未终态（DISPATCHING，方案 b 保留）任务 → 不回收。
  const [busyAfter] = await sessions([BUSY.sessionId]);
  assert.equal(busyAfter.status, 'READY');
  assert.equal((await taskRow(busyId)).status, 'DISPATCHING');
  assert.equal(result.reclaimedSessions.includes(BUSY.sessionId), false);
});

// ==================== C2-8（task-28）：宽限到期主动收口 ====================
// C2-3 只在续租请求上惰性执行 enforceLeaseRenewalGrace；本卡把同一处置接入周期 sweep：
// 节点在宽限内死亡/停止续租时，宽限到期必须被主动收口（LEASE_RENEW_FAILED），不再是语义空窗。

test('C2-8：宽限未到 → sweep 不动 lease / 任务 / generation', async (t) => {
  await addFixture(GRACE_FUTURE, {
    expiresAt: new Date(Date.now() + 10 * 60_000),
    renewalGraceUntil: new Date(Date.now() + 5 * 60_000),
  });
  const id = nextRunId('grace-future');
  await startedRun(id, GRACE_FUTURE);

  const result = await sweepLeaseExpiry(pool, { tenantId: TENANT, actor: 'u.sweeper', now: new Date() });
  t.diagnostic(`grace future sweep=${JSON.stringify({ checkedGrace: result.checkedGraceLeases, grace: result.graceExpiredLeases })}`);
  assert.equal(result.graceExpiredLeases.some((item) => item.leaseId === GRACE_FUTURE.leaseId), false,
    'a lease whose grace window is still open must not be closed by the sweep');
  assert.equal(result.graceTerminatedTasks.includes(id), false);
  assert.equal(result.expiredLeases.some((item) => item.leaseId === GRACE_FUTURE.leaseId), false);

  const lease = await leaseRow(GRACE_FUTURE.leaseId);
  assert.equal(lease.status, 'ACTIVE', 'grace not reached: the lease stays ACTIVE');
  assert.equal(lease.lease_generation, GRACE_FUTURE.generation, 'grace not reached: generation must not move');
  assert.equal((await taskRow(id)).status, 'RUNNING');
  assert.equal((await bindingRow(id))?.status, 'ACTIVE');
  const leaseAudits = (await auditsOf('LEASE_EXPIRED', LEASE_RENEW_ACTION))
    .filter((row) => row.scope.leaseId === GRACE_FUTURE.leaseId);
  assert.equal(leaseAudits.length, 0, 'grace not reached: no expiry audit');
});

test('C2-8：宽限已过且节点未再续租 → 任务终止、lease EXPIRED + generation+1、LEASE_RENEW_FAILED', async (t) => {
  await addFixture(GRACE_TASK, {
    expiresAt: new Date(Date.now() + 10 * 60_000),
    renewalGraceUntil: new Date(Date.now() - 60_000),
  });
  const id = nextRunId('grace-task');
  await startedRun(id, GRACE_TASK);

  const now = new Date();
  const result = await sweepLeaseExpiry(pool, { tenantId: TENANT, actor: 'u.sweeper', now });
  t.diagnostic(`grace task sweep=${JSON.stringify({
    checkedGrace: result.checkedGraceLeases,
    grace: result.graceExpiredLeases,
    terminated: result.graceTerminatedTasks,
  })}`);

  const event = result.graceExpiredLeases.find((item) => item.leaseId === GRACE_TASK.leaseId);
  assert.ok(event, 'the grace-expired lease must be reported as graceExpired');
  assert.equal(event.generationBefore, GRACE_TASK.generation);
  assert.equal(event.generationAfter, GRACE_TASK.generation + 1);
  assert.equal(result.expiredLeases.some((item) => item.leaseId === GRACE_TASK.leaseId), false,
    'grace expiry must be counted separately from expires_at expiry (leaseExpired)');
  assert.equal(result.graceTerminatedTasks.includes(id), true, 'the bound TaskRun must be terminated by the grace sweep');
  assert.equal(result.terminatedTasks.includes(id), false, 'grace termination must be counted separately');

  const lease = await leaseRow(GRACE_TASK.leaseId);
  assert.equal(lease.status, 'EXPIRED', 'grace exhaustion must mark the lease EXPIRED even before expires_at');
  assert.equal(lease.lease_generation, GRACE_TASK.generation + 1, 'grace exhaustion must bump lease_generation by exactly 1');

  const run = await taskRow(id);
  assert.equal(run.status, 'TERMINATED', 'a TaskRun bound to a grace-expired lease must not stay RUNNING');
  assert.equal(run.termination?.reason, LEASE_RENEW_FAILED);
  assert.equal(run.termination?.error?.code, LEASE_RENEW_FAILED, 'grace exhaustion must be distinguishable from LEASE_EXPIRED');
  assert.equal(run.termination?.source, LEASE_RENEW_GRACE_SOURCE);
  assert.deepEqual(run.termination?.chain, ['RUNNING', 'TERMINATION_REQUESTED', 'TERMINATING', 'TERMINATED']);
  assert.equal(run.termination?.leaseGenerationBefore, GRACE_TASK.generation);
  assert.equal(run.termination?.leaseGenerationAfter, GRACE_TASK.generation + 1);

  assert.equal(await bindingRow(id), null, 'binding must not stay ACTIVE');
  const revoked = await rowOf("SELECT * FROM task_run_lease_binding WHERE task_run_id=$1 AND status='REVOKED'", [id]);
  assert.ok(revoked, 'binding must be REVOKED by the grace termination chain');
  assert.equal(revoked.release_reason, LEASE_RENEW_FAILED);

  const leaseAudits = (await auditsOf('LEASE_EXPIRED', LEASE_RENEW_ACTION))
    .filter((row) => row.scope.leaseId === GRACE_TASK.leaseId);
  assert.equal(leaseAudits.length, 1, 'grace exhaustion must write exactly one LEASE_EXPIRED audit');
  assert.equal(leaseAudits[0].scope.reason, LEASE_RENEW_FAILED);
  assert.equal(leaseAudits[0].scope.source, LEASE_RENEW_GRACE_SOURCE);
  const taskAudits = (await auditsOf('LEASE_RENEW_FAILED_TASK_TERMINATED', LEASE_RENEW_TASK_AUDIT_ACTION))
    .filter((row) => row.scope.taskRunId === id);
  assert.equal(taskAudits.length, 1, 'the termination chain must be audited exactly once');
  assert.equal((await auditsOf('LEASE_EXPIRED')).filter((row) => row.scope.leaseId === GRACE_TASK.leaseId).length, 0,
    'the expires_at sweep must not also expire a lease already closed by the grace sweep');

  // 不得误判成功：已收口的任务再上报完成必须被拒，且状态不被改写。
  const lateComplete = await completeRun(id);
  t.diagnostic(`grace task late complete ${lateComplete.statusCode} ${lateComplete.body}`);
  assert.equal(lateComplete.statusCode, 409, lateComplete.body);
  assert.equal((await taskRow(id)).status, 'TERMINATED');
  assert.notEqual((await taskRow(id)).status, 'COMPLETED');
});

test('C2-8：与 expires_at 清扫共存 → 同一 lease 只收口一次、generation 只 +1、不重复审计', async (t) => {
  // 先在有效期内启动任务，再把 expires_at 与 renewal_grace_until 同时推进到过去：
  // 这是一条同时满足两个候选条件（graceExpired 与 leaseExpired）的 lease。
  await addFixture(GRACE_COEXIST);
  const id = nextRunId('grace-coexist');
  await startedRun(id, GRACE_COEXIST);
  await pool.query(
    `UPDATE market_lease
        SET expires_at=now() - interval '5 minutes',
            renewal_grace_until=now() - interval '2 minutes'
      WHERE lease_id=$1`,
    [GRACE_COEXIST.leaseId],
  );

  const now = new Date();
  const first = await sweepLeaseExpiry(pool, { tenantId: TENANT, actor: 'u.sweeper', now });
  t.diagnostic(`grace coexist sweep#1=${JSON.stringify({
    grace: first.graceExpiredLeases,
    expired: first.expiredLeases,
    graceTerminated: first.graceTerminatedTasks,
    terminated: first.terminatedTasks,
  })}`);
  assert.equal(first.graceExpiredLeases.filter((item) => item.leaseId === GRACE_COEXIST.leaseId).length, 1,
    'a lease that is due by both grace and expires_at must be closed exactly once');
  assert.equal(first.expiredLeases.some((item) => item.leaseId === GRACE_COEXIST.leaseId), false,
    'the grace stage must win before the expires_at stage');
  assert.equal(first.graceTerminatedTasks.filter((taskRunId) => taskRunId === id).length, 1);
  assert.equal(first.terminatedTasks.includes(id), false);

  const afterFirst = await leaseRow(GRACE_COEXIST.leaseId);
  assert.equal(afterFirst.status, 'EXPIRED');
  assert.equal(afterFirst.lease_generation, GRACE_COEXIST.generation + 1, 'generation must move exactly once');
  const runFirst = await taskRow(id);
  assert.equal(runFirst.status, 'TERMINATED');
  assert.equal(runFirst.termination?.reason, LEASE_RENEW_FAILED);
  assert.equal(runFirst.termination?.error?.code, LEASE_RENEW_FAILED);

  const leaseAudits = (await auditsOf('LEASE_EXPIRED', LEASE_RENEW_ACTION))
    .filter((row) => row.scope.leaseId === GRACE_COEXIST.leaseId);
  assert.equal(leaseAudits.length, 1);
  assert.equal((await auditsOf('LEASE_EXPIRED')).filter((row) => row.scope.leaseId === GRACE_COEXIST.leaseId).length, 0,
    'the expires_at sweep must not double-expire the same lease');

  // 幂等/可重入：再跑一次 sweep 不重复 +1、不重复终止、不重复审计。
  // 同一 now（不前移时钟）避免顺带推进其它 DISPATCHING 夹具的取消超时。
  const second = await sweepLeaseExpiry(pool, { tenantId: TENANT, actor: 'u.sweeper', now });
  t.diagnostic(`grace coexist sweep#2=${JSON.stringify({ grace: second.graceExpiredLeases, expired: second.expiredLeases })}`);
  assert.equal(second.graceExpiredLeases.some((item) => item.leaseId === GRACE_COEXIST.leaseId), false);
  assert.equal(second.expiredLeases.some((item) => item.leaseId === GRACE_COEXIST.leaseId), false);
  assert.equal(second.graceTerminatedTasks.includes(id), false);
  assert.equal((await leaseRow(GRACE_COEXIST.leaseId)).lease_generation, GRACE_COEXIST.generation + 1);
  assert.equal((await taskRow(id)).status, 'TERMINATED');
  assert.equal((await auditsOf('LEASE_EXPIRED', LEASE_RENEW_ACTION))
    .filter((row) => row.scope.leaseId === GRACE_COEXIST.leaseId).length, 1,
  're-running the sweep must not duplicate the grace expiry audit');
  assert.equal((await auditsOf('LEASE_RENEW_FAILED_TASK_TERMINATED', LEASE_RENEW_TASK_AUDIT_ACTION))
    .filter((row) => row.scope.taskRunId === id).length, 1);
});

test('C2-8：无绑定任务的宽限到期 → EXPIRED + generation+1，重复 sweep 幂等', async (t) => {
  await addFixture(GRACE_NOBINDING, {
    expiresAt: new Date(Date.now() - 5 * 60_000),
    renewalGraceUntil: new Date(Date.now() - 60_000),
  });
  const before = await leaseRow(GRACE_NOBINDING.leaseId);
  assert.equal(before.status, 'ACTIVE');

  const now = new Date();
  const first = await sweepLeaseExpiry(pool, { tenantId: TENANT, actor: 'u.sweeper', now });
  const event = first.graceExpiredLeases.find((item) => item.leaseId === GRACE_NOBINDING.leaseId);
  t.diagnostic(`grace no-binding sweep#1=${JSON.stringify({ grace: first.graceExpiredLeases })}`);
  assert.ok(event, 'a grace-expired lease without bound TaskRuns must still be closed');
  assert.equal(event.generationBefore, GRACE_NOBINDING.generation);
  assert.equal(event.generationAfter, GRACE_NOBINDING.generation + 1);
  assert.equal(first.expiredLeases.some((item) => item.leaseId === GRACE_NOBINDING.leaseId), false);

  const after = await leaseRow(GRACE_NOBINDING.leaseId);
  assert.equal(after.status, 'EXPIRED');
  assert.equal(after.lease_generation, GRACE_NOBINDING.generation + 1);
  assert.equal((await auditsOf('LEASE_EXPIRED', LEASE_RENEW_ACTION))
    .filter((row) => row.scope.leaseId === GRACE_NOBINDING.leaseId).length, 1);
  assert.equal((await auditsOf('LEASE_EXPIRED')).filter((row) => row.scope.leaseId === GRACE_NOBINDING.leaseId).length, 0);

  // 幂等：同一 lease 再被扫描也不重复 +1 / 不重复审计（同一 now，避免影响其它夹具的超时窗口）。
  const second = await sweepLeaseExpiry(pool, { tenantId: TENANT, actor: 'u.sweeper', now });
  assert.equal(second.graceExpiredLeases.some((item) => item.leaseId === GRACE_NOBINDING.leaseId), false);
  assert.equal((await leaseRow(GRACE_NOBINDING.leaseId)).lease_generation, GRACE_NOBINDING.generation + 1);
  assert.equal((await auditsOf('LEASE_EXPIRED', LEASE_RENEW_ACTION))
    .filter((row) => row.scope.leaseId === GRACE_NOBINDING.leaseId).length, 1);
});

test('锁序/并发：清扫与 RUNNING 门禁并发不死锁（task_run → binding → lease 同序）', async (t) => {
  await addFixture(CONCURRENT);
  const binding = CONCURRENT;
  const runningId = nextRunId('concurrent-running');
  const dispatchId = nextRunId('concurrent-dispatch');
  await startedRun(runningId, binding);
  await bindAndDispatch(dispatchId, binding);
  await pool.query("UPDATE market_lease SET expires_at=now() - interval '5 minutes' WHERE lease_id=$1", [binding.leaseId]);

  // 定向：外部事务先锁两个 task_run 行（模拟门禁已持有 task 行），再让 sweep 与 start 竞争；
  // 两者都必须按 task_run → binding → lease 的顺序等待，不得形成环。
  const holder = new Client({ host: 'localhost', port, user: DB_USER, password: DB_PASS, database });
  await holder.connect();
  let holderCommitted = false;
  try {
    await holder.query('BEGIN');
    await holder.query('SELECT * FROM task_run WHERE id=$1 FOR UPDATE', [runningId]);
    await holder.query('SELECT * FROM task_run WHERE id=$1 FOR UPDATE', [dispatchId]);

    const startPending = startRun(dispatchId);
    const sweepPending = sweepLeaseExpiry(pool, { tenantId: TENANT, actor: 'u.sweeper', now: new Date(), dispatchTimeoutMs: 10 * 60_000 });
    const early = await Promise.race([
      Promise.allSettled([startPending, sweepPending]).then(() => ({ settled: true })),
      new Promise((resolve) => setTimeout(() => resolve({ settled: false }), 400)),
    ]);
    assert.equal(early.settled, false, 'both the gate and the sweep must wait on the externally locked task_run rows');
    await holder.query('COMMIT');
    holderCommitted = true;

    const [startResult, sweepResult] = await withTimeout(Promise.all([startPending, sweepPending]), 8_000, 'gate+sweep');
    t.diagnostic(`concurrency start=${startResult.statusCode} ${startResult.body}`);
    assert.equal(startResult.statusCode, 409, startResult.body);
    assert.ok(['LEASE_EXPIRED', 'RUN_INVALID_TRANSITION'].includes(errorCodeOf(startResult)), startResult.body);
    assert.equal(sweepResult.terminatedTasks.includes(runningId), true);
    assert.equal((await taskRow(runningId)).status, 'TERMINATED');
    assert.equal((await taskRow(dispatchId)).status, 'DISPATCHING');
  } finally {
    if (!holderCommitted) await holder.query('ROLLBACK').catch(() => {});
    await holder.end().catch(() => {});
  }

  // 真实并发：sweep 与多个门禁调用同时跑，全部必须在时限内落地，且不出现 500/死锁。
  const burst = await withTimeout(Promise.all([
    sweepLeaseExpiry(pool, { tenantId: TENANT, actor: 'u.sweeper', now: new Date(), dispatchTimeoutMs: 10 * 60_000 }),
    startRun(runningId),
    startRun(dispatchId),
    completeRun(runningId),
  ]), 8_000, 'concurrent burst');
  const statuses = [burst[1].statusCode, burst[2].statusCode, burst[3].statusCode];
  t.diagnostic(`concurrency burst statuses=${JSON.stringify(statuses)}`);
  assert.ok(statuses.every((code) => code === 409), `all concurrent gate calls must be rejected, got ${statuses}`);
  assert.equal((await taskRow(runningId)).status, 'TERMINATED');
  assert.notEqual((await taskRow(runningId)).status, 'COMPLETED');
  assert.equal((await taskRow(dispatchId)).status, 'DISPATCHING');
});

test('AC-9 补充：AWAITING_REVIEW 的过期结果不得经复核落成 COMPLETED（void 复核链）', async (t) => {
  await addFixture(REVIEW);
  const id = nextRunId('review');
  await startedRun(id, REVIEW);
  // 直接构造复核闸门夹具（与 task-run-review 的持久化结构一致；不代表真实策略判定）。
  await pool.query(
    "UPDATE task_run SET status='AWAITING_REVIEW', output_status='GATED', review_state='PENDING' WHERE id=$1",
    [id],
  );
  await pool.query(
    `INSERT INTO review_gate
       (id,tenant_id,task_run_id,gate_point,status,payload_hash,risk_class,review_required_reason,policy_version,output_target,suspended)
     VALUES ('rgate.c25','tenant-a',$1,'OUTPUT_DELIVERY','AWAITING_DECISION','sha256:c25','R2','c25 fixture','pv.1','{}'::jsonb,'{}'::jsonb)`,
    [id],
  );
  await pool.query(
    `INSERT INTO review_task
       (id,tenant_id,task_run_id,gate_id,status,gate_point,payload_hash,review_required_reason,policy_version,reviewer_role,expires_at)
     VALUES ('rvt.c25','tenant-a',$1,'rgate.c25','PENDING','OUTPUT_DELIVERY','sha256:c25','c25 fixture','pv.1','reviewer',now() + interval '1 hour')`,
    [id],
  );
  await pool.query(
    `INSERT INTO review_hold
       (id,tenant_id,task_run_id,review_task_id,runtime_instance_id,status,payload_hash,expires_at)
     VALUES ('rhold.c25','tenant-a',$1,'rvt.c25','dsh-a','HELD','sha256:c25',now() + interval '1 hour')`,
    [id],
  );
  await pool.query("UPDATE market_lease SET expires_at=now() - interval '5 minutes' WHERE lease_id=$1", [REVIEW.leaseId]);

  const result = await sweepLeaseExpiry(pool, { tenantId: TENANT, actor: 'u.sweeper', now: new Date(), dispatchTimeoutMs: 10 * 60_000 });
  t.diagnostic(`review sweep=${JSON.stringify({ terminated: result.terminatedTasks })}`);
  const run = await taskRow(id);
  assert.equal(run.status, 'TERMINATED');
  assert.equal(run.termination?.reason, 'LEASE_EXPIRED');
  assert.equal(run.termination?.error?.code, 'LEASE_EXPIRED');

  const reviewTask = await rowOf('SELECT status FROM review_task WHERE task_run_id=$1', [id]);
  const reviewGate = await rowOf('SELECT status FROM review_gate WHERE task_run_id=$1', [id]);
  const reviewHold = await rowOf('SELECT status FROM review_hold WHERE task_run_id=$1', [id]);
  assert.equal(reviewTask.status, 'CANCELLED', 'the pending review must be cancelled so a later approve cannot complete the expired run');
  assert.equal(reviewGate.status, 'VOID');
  assert.equal(reviewHold.status, 'VOID');
});

test('过期后：回收 session 上创建新任务被拒；过期 lease 上 start 仍被门禁拒绝', async (t) => {
  // 回收后的 session：创建新 TaskRun → 409 SESSION_TERMINATED（工作项 3：过期后禁止新任务启动）。
  const rejected = await createRun(nextRunId('post-expiry-create'), ORPHAN);
  t.diagnostic(`post-expiry create ${rejected.statusCode} ${rejected.body}`);
  assert.equal(rejected.statusCode, 409, rejected.body);
  assert.equal(errorCodeOf(rejected), 'SESSION_TERMINATED');

  // 仍有未终态任务的 session（方案 b 保留 DISPATCHING）：start 复用 task-13 门禁 → 409 LEASE_EXPIRED。
  const busy = await rowOf('SELECT id FROM task_run WHERE session_id=$1 AND status=$2', [BUSY.sessionId, 'DISPATCHING']);
  assert.ok(busy, 'busy scenario must still hold a DISPATCHING run');
  const startAttempt = await startRun(busy.id);
  assert.equal(startAttempt.statusCode, 409, startAttempt.body);
  assert.equal(errorCodeOf(startAttempt), 'LEASE_EXPIRED');
  assert.equal((await taskRow(busy.id)).status, 'DISPATCHING');
});

test('sweep 端点：仅 admin / automation-operator 可调用（节点/服务/无权限角色拒绝）', async () => {
  const deniedNode = await app.inject({ method: 'POST', url: LEASE_SWEEP_PATH, headers: node });
  assert.equal(deniedNode.statusCode, 403, deniedNode.body);
  assert.equal(errorCodeOf(deniedNode), 'RUN_SWEEP_HUMAN_ONLY');

  const deniedReviewer = await app.inject({ method: 'POST', url: LEASE_SWEEP_PATH, headers: reviewer });
  assert.equal(deniedReviewer.statusCode, 403, deniedReviewer.body);
  assert.equal(errorCodeOf(deniedReviewer), 'RUN_SWEEP_FORBIDDEN');

  const allowed = await app.inject({ method: 'POST', url: LEASE_SWEEP_PATH, headers: owner });
  assert.equal(allowed.statusCode, 200, allowed.body);
  assert.equal(typeof allowed.json().checkedLeases, 'number');
});
