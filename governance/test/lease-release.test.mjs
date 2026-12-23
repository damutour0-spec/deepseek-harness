// EAAGP-C2-LEASE / C2-4（task-15）：任务结束释放占用 + Session 不提前释放。
//
// 真实性边界：
//   - embedded-postgres 真实实例 + governance/db/migrations.mjs 全量真实迁移（含 v50 的
//     market_lease 新列与 task_run_lease_binding）；
//   - Fastify 真实路由（registerFleetV1），身份经 HTTP 头注入（生产为 SSO/mTLS），与
//     task-run-lease-gate / task-run-completion-lease-gate / lease-sweep 测试同口径；
//   - market_session / market_lease 为直接写入的测试夹具（lease JSONB 为占位原文，不代表生产签发）；
//   - C2-5 清扫用例调用真实 `sweepLeaseExpiry`（同一模块，非 mock），用于证明「清扫已 REVOKED 时释放幂等跳过」；
//   - 终止链用例用直接 SQL 把任务置 TERMINATED（模拟不经 fleet-v1 的终止链收口），再验证释放函数。
//
// 覆盖（本卡任务项 / AC-8）：
//   1) 完成任务 → binding RELEASED + released_at 非空 + TASK_COMPLETED + 不删行 + 审计带计数变化；
//   2) AC-8：同一 lease 两个任务，结束其一 → Session 仍 READY、lease 仍 ACTIVE、另一 binding 仍 ACTIVE，
//      占用未清空时 Session 释放被拒；两者都结束且 lease 已结算 → 才允许释放 Session；
//   3) 两者都结束但 lease 仍有效 → 仍不得释放（LEASE_STILL_ACTIVE），显式释放请求是唯一例外；
//   4) 失败 / 取消路径同样释放；归档不覆盖首次 release_reason；
//   5) 重复释放幂等（helper ×2 + API 再次 complete）：首次 released_at/release_reason 不变、审计不重复；
//   6) 与 C2-5 清扫不冲突：清扫已 REVOKED → 释放返回 REVOKED_BY_LEASE_EVENT，不改写、不新增审计；
//   7) 与 C2-7 完成门禁不冲突：过期 lease → 409 LEASE_EXPIRED，且被拒的完成不释放占用；
//   8) 终止链 TERMINATED 释放（TASK_TERMINATED）；非终态任务拒绝释放（不许提前放弃占用）。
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
import { sweepLeaseExpiry } from '../src/lease-sweep.ts';
import {
  LEASE_RELEASE_AUDIT_ACTION,
  LEASE_RELEASE_SESSION_AUDIT_ACTION,
  SESSION_RELEASABLE_STATUSES,
  TASK_TERMINAL_RELEASE_REASONS,
  releaseSessionLeaseIfUnoccupied,
  releaseTaskRunLeaseBinding,
} from '../src/delivery/lease-occupancy.ts';

const DB_USER = 'mfg';
const DB_PASS = 'mfg';
const TENANT = 'tenant-a';
const NODE_ID = 'node-a';
const INSTANCE_ID = 'dsh-a';

const D = (char) => `sha256:${char.repeat(64)}`;
const owner = { 'x-principal': 'u.owner', 'x-roles': 'admin', 'x-tenant': TENANT };
const node = { 'x-node-id': NODE_ID };

// 每个场景独立 session/lease，避免跨用例干扰（本文件不调用租户级清扫收口别的夹具）。
const COMPLETE = { sessionId: 'ses.c24.complete', leaseId: 'lease.c24.complete', generation: 1 };
const SHARED = { sessionId: 'ses.c24.shared', leaseId: 'lease.c24.shared', generation: 2 };
const EXPLICIT = { sessionId: 'ses.c24.explicit', leaseId: 'lease.c24.explicit', generation: 1 };
const FAILED = { sessionId: 'ses.c24.failed', leaseId: 'lease.c24.failed', generation: 1 };
const CANCELLED = { sessionId: 'ses.c24.cancelled', leaseId: 'lease.c24.cancelled', generation: 3 };
const IDEMPOTENT = { sessionId: 'ses.c24.idempotent', leaseId: 'lease.c24.idempotent', generation: 1 };
const SWEPT = { sessionId: 'ses.c24.swept', leaseId: 'lease.c24.swept', generation: 2 };
const GATED = { sessionId: 'ses.c24.gated', leaseId: 'lease.c24.gated', generation: 1 };
const TERMINATED = { sessionId: 'ses.c24.terminated', leaseId: 'lease.c24.terminated', generation: 1 };

let epg;
let pool;
let app;
let dataDir;
let database;
let port;
let runSeq = 0;



function nextRunId(label) {
  runSeq += 1;
  return `run.c24.${label}.${runSeq}`;
}

async function insertSessionAndLease(db, {
  sessionId, leaseId, tenantId = TENANT, sessionStatus = 'READY',
  leaseStatus = 'ACTIVE', generation = 1, expiresAt = new Date(Date.now() + 10 * 60_000),
}) {
  await db.query(
    `INSERT INTO market_session
       (session_id,tenant_id,status,principal_user_id,org_position_id,listing_id,grant_id,release_id,
        release_manifest_id,release_manifest_digest,resolved_version,runtime_requirements,resource_id,
        resource_tenant_id,attestation_digest,purpose,idempotency_key,create_request_digest,
        session_manifest_id,manifest_digest,lease_id,revocation_epoch)
     VALUES ($1,$2,$3,'u.owner','pos.c24',NULL,'grant.c24','rel.a','rm.c24',$4,'{}'::jsonb,'{}'::jsonb,
        'dshres.c24',$2,$5,'C2-4 fixture',$6,$7,'sm.c24',$8,$9,1)`,
    [sessionId, tenantId, sessionStatus, D('4'), D('5'), `idem.${sessionId}`, D('6'), D('7'), leaseId],
  );
  await db.query(
    `INSERT INTO market_lease
       (lease_id,tenant_id,session_id,session_manifest_digest,resource_id,sequence,nonce,status,
        revocation_epoch,ttl_seconds,issued_at,expires_at,renew_after,signing_key_id,lease,lease_generation)
     VALUES ($1,$2,$3,$4,'dshres.c24',1,$5,$6,1,300,now(),$7,now(),
        'key.session-lease-test','{"schemaVersion":"eaagp.session-lease/v1","fixture":true}'::jsonb,$8)`,
    [leaseId, tenantId, sessionId, D('7'), `nonce.${sessionId}`, leaseStatus, expiresAt, generation],
  );
}

async function startDb() {
  port = await freePort();
  dataDir = `.pgdata-test-lease-release-${process.pid}-${randomUUID().slice(0, 8)}`;
  database = `mfg_c24_lease_release_${randomUUID().slice(0, 8)}`;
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
  await client.query(`INSERT INTO role_definition (id, name, tenant_id, status) VALUES ('role.a','c24-role',$1,'active')`, [TENANT]);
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
  return instance;
}

function errorCodeOf(response) {
  return response.json()?.error?.code ?? null;
}

async function addFixture(binding, options = {}) {
  await insertSessionAndLease(pool, { ...binding, ...options });
}

async function createRun(id, binding) {
  return app.inject({
    method: 'POST', url: '/api/v1/task-runs', headers: owner,
    payload: { id, assignmentId: 'asg.a', taskDefinitionVersionId: LEGACY_TASK_DEFINITION_VERSION_ID, marketSessionId: binding.sessionId, leaseId: binding.leaseId, input: { prompt: id } },
  });
}

async function bindAndDispatch(id, binding) {
  const created = await createRun(id, binding);
  assert.equal(created.statusCode, 200, created.body);
  const dispatched = await app.inject({ method: 'POST', url: `/api/v1/task-runs/${id}/dispatch`, headers: owner });
  assert.equal(dispatched.statusCode, 200, dispatched.body);
  assert.equal(dispatched.json().status, 'DISPATCHING');
}

async function startedRun(id, binding) {
  await bindAndDispatch(id, binding);
  const started = await app.inject({ method: 'POST', url: `/api/v1/task-runs/${id}/start`, headers: node });
  assert.equal(started.statusCode, 200, started.body);
  assert.equal(started.json().status, 'RUNNING');
}

const completeRun = (id) => app.inject({ method: 'POST', url: `/api/v1/task-runs/${id}/complete`, headers: node, payload: { result: { ok: true } } });
const failRun = (id) => app.inject({ method: 'POST', url: `/api/v1/task-runs/${id}/fail`, headers: node, payload: { result: { error: 'boom' } } });
const cancelRun = (id) => app.inject({ method: 'POST', url: `/api/v1/task-runs/${id}/cancel`, headers: owner, payload: { reason: 'MANUAL' } });
const markCancelled = (id) => app.inject({ method: 'POST', url: `/api/v1/task-runs/${id}/cancelled`, headers: node });
const archiveRun = (id) => app.inject({ method: 'POST', url: `/api/v1/task-runs/${id}/archive`, headers: owner });

async function rowOf(sql, params) {
  return (await pool.query(sql, params)).rows[0] ?? null;
}

const taskRow = (id) => rowOf('SELECT * FROM task_run WHERE id=$1', [id]);
const leaseRow = (leaseId) => rowOf('SELECT * FROM market_lease WHERE lease_id=$1', [leaseId]);
const sessionRow = (sessionId) => rowOf('SELECT * FROM market_session WHERE session_id=$1', [sessionId]);
const activeBindingOf = (id) => rowOf("SELECT * FROM task_run_lease_binding WHERE task_run_id=$1 AND status='ACTIVE'", [id]);
const latestBindingOf = (id) => rowOf('SELECT * FROM task_run_lease_binding WHERE task_run_id=$1 ORDER BY bound_at DESC, binding_id DESC LIMIT 1', [id]);
const bindingRowsOf = async (id) => (await pool.query('SELECT * FROM task_run_lease_binding WHERE task_run_id=$1', [id])).rows;

/** authz_log.data_scope 是 TEXT；按 JSON 取值过滤。 */
async function auditsOf(event, action = LEASE_RELEASE_AUDIT_ACTION) {
  const { rows } = await pool.query(
    "SELECT * FROM authz_log WHERE action=$1 AND data_scope::jsonb->>'event'=$2 ORDER BY id",
    [action, event],
  );
  return rows.map((row) => ({ ...row, scope: JSON.parse(row.data_scope) }));
}

async function releaseAuditsOf(taskRunId) {
  return (await auditsOf('TASK_LEASE_BINDING_RELEASED')).filter((row) => row.scope.taskRunId === taskRunId);
}

async function sessionReleaseAuditsOf(sessionId) {
  return (await auditsOf('SESSION_RELEASED', LEASE_RELEASE_SESSION_AUDIT_ACTION))
    .filter((row) => row.scope.sessionId === sessionId);
}

/** 按 C2-5 清扫相同的语义把 lease 结算为 EXPIRED（generation+1），用于 Session 释放判定。 */
async function settleLeaseAsExpired(leaseId) {
  await pool.query(
    `UPDATE market_lease
        SET status='EXPIRED', lease_generation=lease_generation+1, expires_at=now() - interval '1 minute', updated_at=now()
      WHERE lease_id=$1`,
    [leaseId],
  );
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
      console.warn(`[c2-4-lease-release] could not remove ${dataDir}: ${error?.code ?? error}`);
    }
  }
});

// 契约 §3.1 的终态 → release_reason 映射必须覆盖 task-run-state 的全部终态。
test('终态 → release_reason 映射覆盖 task-run-state 的 6 个终态（含 TERMINATED/TERMINATED_UNCERTAIN）', () => {
  assert.deepEqual({ ...TASK_TERMINAL_RELEASE_REASONS }, {
    COMPLETED: 'TASK_COMPLETED',
    FAILED: 'TASK_FAILED',
    CANCELLED: 'TASK_CANCELLED',
    TERMINATED: 'TASK_TERMINATED',
    TERMINATED_UNCERTAIN: 'TASK_TERMINATED_UNCERTAIN',
    ARCHIVED: 'TASK_ARCHIVED',
  });
  // 非终态不得出现在释放映射里（否则可提前放弃占用）。
  for (const status of ['PENDING', 'DISPATCHING', 'RUNNING', 'AWAITING_REVIEW', 'CANCEL_REQUESTED', 'TERMINATION_REQUESTED', 'TERMINATING']) {
    assert.equal(TASK_TERMINAL_RELEASE_REASONS[status], undefined, `${status} must not release lease occupancy`);
  }
});

test('完成任务 → binding RELEASED + released_at 非空 + TASK_COMPLETED；不删行；审计记录占用计数变化', async (t) => {
  await addFixture(COMPLETE);
  const id = nextRunId('complete');
  await startedRun(id, COMPLETE);
  const boundAt = (await latestBindingOf(id)).bound_at;

  const response = await completeRun(id);
  t.diagnostic(`complete ${response.statusCode} ${response.body}`);
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.json().status, 'COMPLETED');

  const binding = await latestBindingOf(id);
  assert.equal(binding.status, 'RELEASED');
  assert.equal(binding.release_reason, 'TASK_COMPLETED');
  assert.ok(binding.released_at, 'released_at must be written on release');
  assert.equal(new Date(binding.bound_at).toISOString(), new Date(boundAt).toISOString(), 'release must not rewrite bound_at');
  assert.equal(binding.lease_generation, COMPLETE.generation, 'release must not rewrite the binding generation snapshot');
  assert.equal(await activeBindingOf(id), null, 'no ACTIVE binding may remain after a terminal state');
  assert.equal((await bindingRowsOf(id)).length, 1, 'release must not delete the binding row');

  // 租约本身不被 RUN 侧改动（释放的是占用，不是 lease）。
  const lease = await leaseRow(COMPLETE.leaseId);
  assert.equal(lease.status, 'ACTIVE');
  assert.equal(lease.lease_generation, COMPLETE.generation);
  assert.equal((await sessionRow(COMPLETE.sessionId)).status, 'READY', 'releasing occupancy must not terminate the Session');

  const audits = await releaseAuditsOf(id);
  assert.equal(audits.length, 1, 'the release must be audited exactly once');
  assert.equal(audits[0].action, 'run.task.control', 'C2-4 must reuse an already-registered audit action');
  assert.equal(audits[0].scope.releaseReason, 'TASK_COMPLETED');
  assert.equal(audits[0].scope.activeBindingsBefore, 1);
  assert.equal(audits[0].scope.activeBindingsAfter, 0);
  assert.equal(audits[0].scope.occupancy, 'IDLE');
  assert.equal(audits[0].scope.leaseGeneration, COMPLETE.generation);
});

test('AC-8 两任务共用 lease：结束其一 → Session 仍 READY 且另一 binding 仍 ACTIVE；两者结束且 lease 结算后才释放 Session', async (t) => {
  await addFixture(SHARED);
  const runA = nextRunId('shared-a');
  const runB = nextRunId('shared-b');
  await startedRun(runA, SHARED);
  await startedRun(runB, SHARED);

  // 结束其一。
  const first = await completeRun(runA);
  assert.equal(first.statusCode, 200, first.body);
  assert.equal((await latestBindingOf(runA)).status, 'RELEASED');
  assert.equal((await latestBindingOf(runA)).release_reason, 'TASK_COMPLETED');

  // 另一任务的占用必须还在；Session / lease 不得被提前释放。
  const survivor = await activeBindingOf(runB);
  assert.ok(survivor, 'the other TaskRun must keep its ACTIVE binding');
  assert.equal(survivor.lease_id, SHARED.leaseId);
  assert.equal((await taskRow(runB)).status, 'RUNNING');
  assert.equal((await sessionRow(SHARED.sessionId)).status, 'READY', 'a shared lease still in use must not release the Session');
  assert.equal((await leaseRow(SHARED.leaseId)).status, 'ACTIVE');

  // 计数变化：2 → 1。
  const firstAudit = await releaseAuditsOf(runA);
  assert.equal(firstAudit.length, 1);
  assert.equal(firstAudit[0].scope.activeBindingsBefore, 2);
  assert.equal(firstAudit[0].scope.activeBindingsAfter, 1);
  assert.equal(firstAudit[0].scope.occupancy, 'IN_USE');

  // 仍有 ACTIVE 占用 → 即使 lease 已过期也不得释放 Session。
  const deniedByOccupancy = await releaseSessionLeaseIfUnoccupied(pool, { sessionId: SHARED.sessionId, actor: 'u.releaser' });
  t.diagnostic(`session release while shared=${JSON.stringify(deniedByOccupancy)}`);
  assert.equal(deniedByOccupancy.released, false);
  assert.equal(deniedByOccupancy.reason, 'ACTIVE_BINDINGS_REMAIN');
  assert.equal(deniedByOccupancy.activeBindings, 1);
  assert.deepEqual(deniedByOccupancy.activeTaskRunIds, [runB]);
  assert.equal((await sessionRow(SHARED.sessionId)).status, 'READY');

  // 两者都结束：占用清空（1 → 0）。
  const second = await completeRun(runB);
  assert.equal(second.statusCode, 200, second.body);
  assert.equal((await activeBindingOf(runB)), null);
  const secondAudit = await releaseAuditsOf(runB);
  assert.equal(secondAudit.length, 1);
  assert.equal(secondAudit[0].scope.activeBindingsBefore, 1);
  assert.equal(secondAudit[0].scope.activeBindingsAfter, 0);

  // 占用虽为 0，但 lease 仍有效 → 仍不得释放 Session（提前释放的另一半防线）。
  const deniedByLease = await releaseSessionLeaseIfUnoccupied(pool, { sessionId: SHARED.sessionId, actor: 'u.releaser' });
  t.diagnostic(`session release with valid lease=${JSON.stringify(deniedByLease)}`);
  assert.equal(deniedByLease.released, false);
  assert.equal(deniedByLease.reason, 'LEASE_STILL_ACTIVE');
  assert.equal((await sessionRow(SHARED.sessionId)).status, 'READY');

  // lease 结算（C2-5 清扫语义：EXPIRED + generation+1）后 → 才允许释放 Session。
  await settleLeaseAsExpired(SHARED.leaseId);
  const released = await releaseSessionLeaseIfUnoccupied(pool, { sessionId: SHARED.sessionId, actor: 'u.releaser' });
  t.diagnostic(`session release after settlement=${JSON.stringify(released)}`);
  assert.equal(released.released, true);
  assert.equal(released.reason, 'RELEASED');
  assert.equal(released.via, 'LEASE_SETTLED');
  assert.equal(released.activeBindings, 0);
  assert.equal(released.sessionStatusBefore, 'READY');
  assert.equal(released.sessionStatusAfter, 'TERMINATED');
  const session = await sessionRow(SHARED.sessionId);
  assert.equal(session.status, 'TERMINATED');
  assert.equal(session.revocation_epoch, 2);
  const sessionAudits = await sessionReleaseAuditsOf(SHARED.sessionId);
  assert.equal(sessionAudits.length, 1, 'session release must be audited exactly once');
  assert.equal(sessionAudits[0].scope.via, 'LEASE_SETTLED');
  assert.equal(sessionAudits[0].scope.activeBindings, 0);
  assert.equal(sessionAudits[0].scope.fromStatus, 'READY');

  // 幂等：已 TERMINATED 的会话不再重复终止/重复计数。
  const again = await releaseSessionLeaseIfUnoccupied(pool, { sessionId: SHARED.sessionId, actor: 'u.releaser' });
  assert.equal(again.released, false);
  assert.equal(again.reason, 'SESSION_NOT_RELEASABLE');
  assert.equal((await sessionRow(SHARED.sessionId)).revocation_epoch, 2);
  assert.equal((await sessionReleaseAuditsOf(SHARED.sessionId)).length, 1);
});

test('两者都结束但 lease 仍有效 → 显式释放请求才允许终止 Session（不新增错误码/不改 lease）', async (t) => {
  await addFixture(EXPLICIT);
  const denied = await releaseSessionLeaseIfUnoccupied(pool, { sessionId: EXPLICIT.sessionId, actor: 'u.owner' });
  assert.equal(denied.released, false);
  assert.equal(denied.reason, 'LEASE_STILL_ACTIVE');
  assert.equal((await sessionRow(EXPLICIT.sessionId)).status, 'READY');

  const explicit = await releaseSessionLeaseIfUnoccupied(pool, {
    sessionId: EXPLICIT.sessionId, actor: 'u.owner', explicitRelease: true,
  });
  t.diagnostic(`explicit session release=${JSON.stringify(explicit)}`);
  assert.equal(explicit.released, true);
  assert.equal(explicit.via, 'EXPLICIT_RELEASE_REQUEST');
  assert.equal((await sessionRow(EXPLICIT.sessionId)).status, 'TERMINATED');
  const audits = await sessionReleaseAuditsOf(EXPLICIT.sessionId);
  assert.equal(audits.length, 1);
  assert.equal(audits[0].scope.via, 'EXPLICIT_RELEASE_REQUEST');
  // RUN 侧不写 market_lease（DELIV 单一写入方）：显式释放不伪造 lease 撤销。
  assert.equal((await leaseRow(EXPLICIT.leaseId)).status, 'ACTIVE');
});

test('失败路径同样释放（TASK_FAILED）；Session 保持 READY', async (t) => {
  await addFixture(FAILED);
  const id = nextRunId('failed');
  await startedRun(id, FAILED);

  const response = await failRun(id);
  t.diagnostic(`fail ${response.statusCode} ${response.body}`);
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.json().status, 'FAILED');

  const binding = await latestBindingOf(id);
  assert.equal(binding.status, 'RELEASED');
  assert.equal(binding.release_reason, 'TASK_FAILED');
  assert.ok(binding.released_at);
  assert.equal(await activeBindingOf(id), null);
  assert.equal((await sessionRow(FAILED.sessionId)).status, 'READY');
  assert.equal((await releaseAuditsOf(id))[0].scope.releaseReason, 'TASK_FAILED');
});

test('取消路径同样释放（TASK_CANCELLED）；随后归档不覆盖首次 release_reason、不重复审计', async (t) => {
  await addFixture(CANCELLED);
  const id = nextRunId('cancelled');
  await startedRun(id, CANCELLED);

  const requested = await cancelRun(id);
  assert.equal(requested.statusCode, 200, requested.body);
  assert.equal(requested.json().status, 'CANCEL_REQUESTED');
  // CANCEL_REQUESTED 不是终态：占用必须保持，直到任务真正 CANCELLED。
  assert.equal((await activeBindingOf(id))?.status, 'ACTIVE');

  const cancelled = await markCancelled(id);
  t.diagnostic(`cancelled ${cancelled.statusCode} ${cancelled.body}`);
  assert.equal(cancelled.statusCode, 200, cancelled.body);
  assert.equal(cancelled.json().status, 'CANCELLED');
  const released = await latestBindingOf(id);
  assert.equal(released.status, 'RELEASED');
  assert.equal(released.release_reason, 'TASK_CANCELLED');
  const firstReleasedAt = new Date(released.released_at).toISOString();

  const archived = await archiveRun(id);
  t.diagnostic(`archived ${archived.statusCode} ${archived.body}`);
  assert.equal(archived.statusCode, 200, archived.body);
  assert.equal(archived.json().status, 'ARCHIVED');
  const afterArchive = await latestBindingOf(id);
  assert.equal(afterArchive.status, 'RELEASED');
  assert.equal(afterArchive.release_reason, 'TASK_CANCELLED', 'a later terminal state must not overwrite the first release_reason');
  assert.equal(new Date(afterArchive.released_at).toISOString(), firstReleasedAt, 'a later terminal state must not overwrite released_at');
  assert.equal((await releaseAuditsOf(id)).length, 1, 'the archive after a release must not duplicate the audit');
});

test('重复释放幂等：helper ×2 + API 再次 complete，首次 released_at/release_reason 不变、审计不重复', async (t) => {
  await addFixture(IDEMPOTENT);
  const id = nextRunId('idempotent');
  await startedRun(id, IDEMPOTENT);
  assert.equal((await completeRun(id)).statusCode, 200);

  const first = await latestBindingOf(id);
  const firstReleasedAt = new Date(first.released_at).toISOString();
  assert.equal(first.release_reason, 'TASK_COMPLETED');
  const auditCount = (await releaseAuditsOf(id)).length;
  assert.equal(auditCount, 1);

  const repeat = await releaseTaskRunLeaseBinding(pool, id, 'TASK_COMPLETED');
  t.diagnostic(`repeat release #1=${JSON.stringify(repeat)}`);
  assert.equal(repeat.action, 'ALREADY_RELEASED');
  assert.equal(repeat.releaseReason, 'TASK_COMPLETED');
  assert.equal(repeat.releasedAt, firstReleasedAt);
  assert.equal(repeat.auditWritten, false);
  assert.equal(repeat.activeBindingsAfter, 0);

  // 换一个 reason 再释放：不得改写首次原因（契约 §3.1 幂等）。
  const repeatAgain = await releaseTaskRunLeaseBinding(pool, id, 'TASK_ARCHIVED');
  assert.equal(repeatAgain.action, 'ALREADY_RELEASED');
  assert.equal(repeatAgain.releaseReason, 'TASK_COMPLETED');

  // API 再次 complete：终态不允许重复迁移，占用状态不被打扰。
  const late = await completeRun(id);
  assert.equal(late.statusCode, 409, late.body);
  assert.equal(errorCodeOf(late), 'RUN_INVALID_TRANSITION');
  const settled = await latestBindingOf(id);
  assert.equal(settled.status, 'RELEASED');
  assert.equal(settled.release_reason, 'TASK_COMPLETED');
  assert.equal(new Date(settled.released_at).toISOString(), firstReleasedAt);
  assert.equal((await releaseAuditsOf(id)).length, 1, 'repeated release must not write a second audit event');
});

test('终止链 TERMINATED 释放（TASK_TERMINATED）；非终态任务拒绝释放（不得提前放弃占用）', async (t) => {
  await addFixture(TERMINATED);
  const chainRun = nextRunId('terminated');
  await startedRun(chainRun, TERMINATED);
  // 模拟不经 fleet-v1 的终止链收口（C2-5/C2-3 各自把 binding 置 REVOKED；此处验证通用释放函数可从 TERMINATED 收口）。
  await pool.query("UPDATE task_run SET status='TERMINATED' WHERE id=$1", [chainRun]);
  const released = await releaseTaskRunLeaseBinding(pool, chainRun, 'TASK_TERMINATED');
  t.diagnostic(`termination chain release=${JSON.stringify(released)}`);
  assert.equal(released.action, 'RELEASED');
  assert.equal(released.releaseReason, 'TASK_TERMINATED');
  assert.equal((await latestBindingOf(chainRun)).status, 'RELEASED');
  assert.equal(await activeBindingOf(chainRun), null);

  // 非终态：释放必须被拒（否则等于提前让出占用，Session 可能被误判为可释放）。
  const runningRun = nextRunId('refuse-running');
  await startedRun(runningRun, TERMINATED);
  await assert.rejects(
    () => releaseTaskRunLeaseBinding(pool, runningRun, 'TASK_FAILED'),
    (error) => {
      assert.equal(error.status, 409);
      assert.equal(error.code, 'RUN_INVALID_TRANSITION');
      return true;
    },
  );
  assert.equal((await activeBindingOf(runningRun))?.status, 'ACTIVE', 'a refused release must not mutate the binding');
  assert.equal((await releaseAuditsOf(runningRun)).length, 0);
});

test('与 C2-7 完成门禁不冲突：过期 lease → 409 LEASE_EXPIRED，被拒的完成不释放占用', async (t) => {
  await addFixture(GATED);
  const id = nextRunId('gated');
  await startedRun(id, GATED);
  await pool.query("UPDATE market_lease SET expires_at=now() - interval '1 minute' WHERE lease_id=$1", [GATED.leaseId]);

  const response = await completeRun(id);
  t.diagnostic(`gated complete ${response.statusCode} ${response.body}`);
  assert.equal(response.statusCode, 409, response.body);
  assert.equal(errorCodeOf(response), 'LEASE_EXPIRED');
  assert.equal((await taskRow(id)).status, 'RUNNING');
  assert.equal((await activeBindingOf(id))?.status, 'ACTIVE', 'a refused completion must not release the occupancy');
  assert.equal((await releaseAuditsOf(id)).length, 0);

  // 占用仍在 → Session 释放被拒（不会因为一次失败的完成而提前释放）。
  const denied = await releaseSessionLeaseIfUnoccupied(pool, { sessionId: GATED.sessionId, actor: 'u.releaser' });
  assert.equal(denied.released, false);
  assert.equal(denied.reason, 'ACTIVE_BINDINGS_REMAIN');
  assert.deepEqual(denied.activeTaskRunIds, [id]);
});

test('与 C2-5 清扫不冲突：清扫已 REVOKED 时释放幂等跳过，不改写、不新增审计', async (t) => {
  await addFixture(SWEPT);
  const id = nextRunId('swept');
  await startedRun(id, SWEPT);
  await pool.query("UPDATE market_lease SET expires_at=now() - interval '5 minutes' WHERE lease_id=$1", [SWEPT.leaseId]);

  const swept = await sweepLeaseExpiry(pool, { tenantId: TENANT, actor: 'u.sweeper', now: new Date() });
  t.diagnostic(`sweep=${JSON.stringify({ terminated: swept.terminatedTasks.filter((x) => x === id) })}`);
  assert.equal(swept.terminatedTasks.includes(id), true, 'C2-5 sweep must terminate the run bound to an expired lease');
  assert.equal((await taskRow(id)).status, 'TERMINATED');
  const revoked = await rowOf("SELECT * FROM task_run_lease_binding WHERE task_run_id=$1 AND status='REVOKED'", [id]);
  assert.ok(revoked, 'C2-5 sweep must settle the binding as REVOKED');
  assert.equal(revoked.release_reason, 'LEASE_EXPIRED');
  const revokedAt = new Date(revoked.released_at).toISOString();

  // 清扫已收口 → 释放必须幂等跳过（不把 REVOKED 改写成 RELEASED、不覆盖 reason、不新增审计）。
  const skip = await releaseTaskRunLeaseBinding(pool, id, 'TASK_TERMINATED');
  t.diagnostic(`release after sweep=${JSON.stringify(skip)}`);
  assert.equal(skip.action, 'REVOKED_BY_LEASE_EVENT');
  assert.equal(skip.status, 'REVOKED');
  assert.equal(skip.releaseReason, 'LEASE_EXPIRED');
  assert.equal(skip.releasedAt, revokedAt);
  assert.equal(skip.auditWritten, false);
  assert.equal(await activeBindingOf(id), null);

  const after = await rowOf('SELECT * FROM task_run_lease_binding WHERE task_run_id=$1', [id]);
  assert.equal(after.status, 'REVOKED', 'release must not rewrite a sweep-settled binding');
  assert.equal(after.release_reason, 'LEASE_EXPIRED');
  assert.equal(new Date(after.released_at).toISOString(), revokedAt);
  assert.equal((await releaseAuditsOf(id)).length, 0, 'a skipped release must not write an audit event');

  // 重复调用仍幂等。
  const skipAgain = await releaseTaskRunLeaseBinding(pool, id, 'TASK_TERMINATED');
  assert.equal(skipAgain.action, 'REVOKED_BY_LEASE_EVENT');
  assert.equal((await releaseAuditsOf(id)).length, 0);
});

test('Session 释放判定使用与清扫一致的可回收状态集合（EXPORT 常量自检）', () => {
  for (const status of ['READY', 'ACTIVE', 'DEGRADED_READY', 'OFFLINE_HALTED', 'SESSION_CREATING', 'MANIFEST_READY', 'LOADING', 'LOAD_FAILED']) {
    assert.ok(SESSION_RELEASABLE_STATUSES.includes(status), `${status} must be releasable`);
  }
  for (const status of ['TERMINATION_REQUESTED', 'TERMINATING', 'TERMINATED']) {
    assert.equal(SESSION_RELEASABLE_STATUSES.includes(status), false, `${status} must not be released again`);
  }
});
