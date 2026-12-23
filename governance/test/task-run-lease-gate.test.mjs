// EAAGP-C2-LEASE / C2-2（task-13）：RUNNING 前 Lease 有效性与 generation 门禁。
//
// 真实性边界：
//   - 使用 embedded-postgres 真实实例，按 governance/db/migrations.mjs 全量迁移（含 v50 的 market_lease
//     新列与 task_run_lease_binding）；
//   - Fastify 真实路由（registerFleetV1），身份用 HTTP 头注入（生产为 SSO/mTLS），与既有 run-* 测试同口径；
//   - market_session / market_lease 为直接写入的测试夹具（lease JSONB 为占位原文，不代表生产签发）；
//   - 本卡只验证 RUNNING 门禁（契约 lease-generation.md §3.3/§4.4/§5），不验证签名、续租或清扫。
//
// 覆盖（AC-4 / AC-5）：
//   * 有效 lease → dispatch 后 start 成功 RUNNING；
//   * 过期 lease（ACTIVE 但 expires_at < now）→ 409 LEASE_EXPIRED，任务保持 DISPATCHING；
//   * 已清扫（status=EXPIRED）→ 409 LEASE_EXPIRED；
//   * status 非 ACTIVE（REVOKED）→ 409 LEASE_NOT_ACTIVE；
//   * 跨 session → 409 LEASE_SESSION_MISMATCH；跨租户 → 403 LEASE_TENANT_MISMATCH；
//   * binding 快照 generation ≠ 当前 lease generation → 409 LEASE_GENERATION_STALE；
//   * 无 ACTIVE binding（历史 session_id IS NULL / 无 binding / 已释放）→ 409 TASK_LEASE_BINDING_REQUIRED；
//   * 竞态 1：dispatch 后把 expires_at 置过去 → start 409 LEASE_EXPIRED；
//   * 竞态 2：并发事务持有 lease 行排他锁并写入过期时间，start 在 FOR SHARE 上阻塞，提交后必须判过期
//     （证明「校验后过期」不可绕过，且校验-迁移同事务）。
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

const DB_USER = 'mfg';
const DB_PASS = 'mfg';
const TENANT = 'tenant-a';
const TENANT_B = 'tenant-b';
const NODE_ID = 'node-a';
const INSTANCE_ID = 'dsh-a';

const minute = 60_000;

// 每个场景独立 session/lease，避免用例间互相污染（ACTIVE lease 每 session 唯一）。
const OK = { sessionId: 'ses.c22.ok', leaseId: 'lease.c22.ok' };
const EXPIRED = { sessionId: 'ses.c22.expired', leaseId: 'lease.c22.expired' };
const SWEPT = { sessionId: 'ses.c22.swept', leaseId: 'lease.c22.swept' };
const REVOKED = { sessionId: 'ses.c22.revoked', leaseId: 'lease.c22.revoked' };
const GENERATION = { sessionId: 'ses.c22.gen', leaseId: 'lease.c22.gen' };
const SESSION = { sessionId: 'ses.c22.session', leaseId: 'lease.c22.session' };
const SIBLING = { sessionId: 'ses.c22.sibling', leaseId: 'lease.c22.sibling' };
const TENANT_A_SIDE = { sessionId: 'ses.c22.tenant', leaseId: 'lease.c22.tenant' };
const TENANT_B_SIDE = { sessionId: 'ses.c22.tenantb', leaseId: 'lease.c22.tenantb' };
const RELEASED = { sessionId: 'ses.c22.released', leaseId: 'lease.c22.released' };
const RACE_AFTER_DISPATCH = { sessionId: 'ses.c22.race1', leaseId: 'lease.c22.race1' };
const RACE_LOCKED = { sessionId: 'ses.c22.race2', leaseId: 'lease.c22.race2' };

const D = (char) => `sha256:${char.repeat(64)}`;

let epg;
let pool;
let app;
let dataDir;
let database;
let port;
let runSeq = 0;



function nextRunId(label) {
  runSeq += 1;
  return `run.c22.${label}.${runSeq}`;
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
     VALUES ($1,$2,$3,'u.owner','pos.c22',NULL,'grant.c22','rel.a','rm.c22',$4,'{}'::jsonb,'{}'::jsonb,
        'dshres.c22',$2,$5,'C2-2 fixture',$6,$7,'sm.c22',$8,$9,1)`,
    [sessionId, tenantId, sessionStatus, D('4'), D('5'), `idem.${sessionId}`, D('6'), D('7'), leaseId],
  );
  await client.query(
    `INSERT INTO market_lease
       (lease_id,tenant_id,session_id,session_manifest_digest,resource_id,sequence,nonce,status,
        revocation_epoch,ttl_seconds,issued_at,expires_at,renew_after,signing_key_id,lease,lease_generation)
     VALUES ($1,$2,$3,$4,'dshres.c22',1,$5,$6,1,300,now(),$7,now(),
        'key.session-lease-test','{"schemaVersion":"eaagp.session-lease/v1","fixture":true}'::jsonb,$8)`,
    [leaseId, tenantId, sessionId, D('7'), `nonce.${sessionId}`, leaseStatus, expiresAt, generation],
  );
}

async function startDb() {
  port = await freePort();
  dataDir = `.pgdata-test-task-run-lease-gate-${process.pid}-${randomUUID().slice(0, 8)}`;
  database = `mfg_c22_lease_gate_${randomUUID().slice(0, 8)}`;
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
  // 最小 Release/Assignment 链（与 task-run-lease-binding.test.mjs 同口径的测试夹具）。
  await client.query(`INSERT INTO node (id, name, tenant_id, status) VALUES ($1,$1,$2,'registered')`, [NODE_ID, TENANT]);
  await client.query(`INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks) VALUES ($1,$2,'ready',true)`, [INSTANCE_ID, NODE_ID]);
  await client.query(`INSERT INTO role_definition (id, name, tenant_id, status) VALUES ('role.a','c22-role',$1,'active')`, [TENANT]);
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

  await insertSessionAndLease(client, { ...OK });
  await insertSessionAndLease(client, { ...EXPIRED, expiresAt: new Date(Date.now() - 5 * minute) });
  await insertSessionAndLease(client, { ...SWEPT, leaseStatus: 'EXPIRED', generation: 2, expiresAt: new Date(Date.now() - 5 * minute) });
  await insertSessionAndLease(client, { ...REVOKED, leaseStatus: 'REVOKED' });
  await insertSessionAndLease(client, { ...GENERATION, generation: 5 });
  await insertSessionAndLease(client, { ...SESSION });
  await insertSessionAndLease(client, { ...SIBLING });
  await insertSessionAndLease(client, { ...TENANT_A_SIDE });
  await insertSessionAndLease(client, { ...TENANT_B_SIDE, tenantId: TENANT_B });
  await insertSessionAndLease(client, { ...RELEASED });
  await insertSessionAndLease(client, { ...RACE_AFTER_DISPATCH });
  await insertSessionAndLease(client, { ...RACE_LOCKED });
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

const owner = { 'x-principal': 'u.owner', 'x-roles': 'admin', 'x-tenant': TENANT };
const node = { 'x-node-id': NODE_ID };

function errorCodeOf(response) {
  return response.json()?.error?.code ?? null;
}

function errorDetailsOf(response) {
  return response.json()?.error?.details ?? null;
}

/** 通过真实 API 创建 TaskRun（默认 enforce，必须带 marketSessionId + leaseId）。 */
async function createRun(id, binding) {
  const response = await app.inject({
    method: 'POST', url: '/api/v1/task-runs', headers: owner,
    payload: { id, assignmentId: 'asg.a', taskDefinitionVersionId: LEGACY_TASK_DEFINITION_VERSION_ID, marketSessionId: binding.sessionId, leaseId: binding.leaseId, input: { prompt: id } },
  });
  assert.equal(response.statusCode, 200, response.body);
  return response.json();
}

async function bindAndDispatch(id, binding) {
  const created = await createRun(id, binding);
  const dispatched = await app.inject({ method: 'POST', url: `/api/v1/task-runs/${id}/dispatch`, headers: owner });
  assert.equal(dispatched.statusCode, 200, dispatched.body);
  assert.equal(dispatched.json().status, 'DISPATCHING');
  return created;
}

function startRun(id) {
  return app.inject({ method: 'POST', url: `/api/v1/task-runs/${id}/start`, headers: node });
}

async function statusOf(id) {
  return (await pool.query('SELECT status FROM task_run WHERE id=$1', [id])).rows[0]?.status;
}

async function bindingOf(id) {
  return (await pool.query('SELECT * FROM task_run_lease_binding WHERE task_run_id=$1', [id])).rows[0] ?? null;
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
      console.warn(`[c2-2-lease-gate] could not remove ${dataDir}: ${error?.code ?? error}`);
    }
  }
});

test('AC-5：有效 lease → dispatch 后 start 成功进入 RUNNING（binding 保持 ACTIVE）', async (t) => {
  const id = nextRunId('ok');
  const created = await bindAndDispatch(id, OK);

  const response = await startRun(id);
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.json().status, 'RUNNING');
  assert.equal(await statusOf(id), 'RUNNING');

  const binding = await bindingOf(id);
  t.diagnostic(`AC-5 start ${response.statusCode} ${response.body}; task.status=${await statusOf(id)}; binding=${JSON.stringify(binding)}`);
  assert.equal(binding.status, 'ACTIVE', 'a valid lease must not release the binding');
  assert.equal(binding.lease_id, OK.leaseId);
  assert.equal(binding.lease_generation, 1);
  assert.equal(binding.session_id, OK.sessionId);
  // task_run.session_id 是绑定 session 的可查询投影。
  assert.equal(created.session_id, OK.sessionId);
});

test('AC-4：lease 已过期（ACTIVE 但 expires_at < now）→ start 409 LEASE_EXPIRED，任务保持 DISPATCHING', async (t) => {
  const id = nextRunId('expired');
  // 创建/派发不校验 lease 有效期（C2-1 范围），门禁在 RUNNING 前拦截（本卡范围）。
  await bindAndDispatch(id, EXPIRED);

  const response = await startRun(id);
  t.diagnostic(`AC-4 start ${response.statusCode} ${response.body}; task.status=${await statusOf(id)}; lease.expires_at=${(await pool.query('SELECT expires_at FROM market_lease WHERE lease_id=$1', [EXPIRED.leaseId])).rows[0].expires_at.toISOString()}`);
  assert.equal(response.statusCode, 409, response.body);
  assert.equal(errorCodeOf(response), 'LEASE_EXPIRED');
  assert.equal(await statusOf(id), 'DISPATCHING', 'expired lease must never reach RUNNING');
  assert.equal((await bindingOf(id)).status, 'ACTIVE');
});

test('AC-4：lease 已被清扫（status=EXPIRED）→ start 409 LEASE_EXPIRED（契约 §5「含清扫后」）', async () => {
  const id = nextRunId('swept');
  await bindAndDispatch(id, SWEPT);

  const response = await startRun(id);
  assert.equal(response.statusCode, 409, response.body);
  assert.equal(errorCodeOf(response), 'LEASE_EXPIRED');
  assert.equal(await statusOf(id), 'DISPATCHING');
});

test('lease 非 ACTIVE（REVOKED）→ start 409 LEASE_NOT_ACTIVE，任务保持 DISPATCHING', async () => {
  const id = nextRunId('revoked');
  await bindAndDispatch(id, REVOKED);

  const response = await startRun(id);
  assert.equal(response.statusCode, 409, response.body);
  assert.equal(errorCodeOf(response), 'LEASE_NOT_ACTIVE');
  assert.equal(await statusOf(id), 'DISPATCHING');
});

test('跨 session（binding 指向同租户其他会话的 lease）→ 409 LEASE_SESSION_MISMATCH', async () => {
  const id = nextRunId('session');
  await bindAndDispatch(id, SESSION);
  // 模拟占用关系被错误地指到另一会话的 lease（binding 与 lease 的 session 不一致）。
  await pool.query('UPDATE task_run_lease_binding SET lease_id=$2 WHERE task_run_id=$1', [id, SIBLING.leaseId]);

  const response = await startRun(id);
  assert.equal(response.statusCode, 409, response.body);
  assert.equal(errorCodeOf(response), 'LEASE_SESSION_MISMATCH');
  assert.equal(await statusOf(id), 'DISPATCHING');
});

test('跨租户（binding 指向另一租户的 lease）→ 403 LEASE_TENANT_MISMATCH', async () => {
  const id = nextRunId('tenant');
  await bindAndDispatch(id, TENANT_A_SIDE);
  await pool.query('UPDATE task_run_lease_binding SET lease_id=$2 WHERE task_run_id=$1', [id, TENANT_B_SIDE.leaseId]);

  const response = await startRun(id);
  assert.equal(response.statusCode, 403, response.body);
  assert.equal(errorCodeOf(response), 'LEASE_TENANT_MISMATCH');
  assert.equal(await statusOf(id), 'DISPATCHING');
});

test('generation 不匹配（清扫 +1 后）→ 409 LEASE_GENERATION_STALE，任务保持 DISPATCHING', async (t) => {
  const id = nextRunId('generation');
  await bindAndDispatch(id, GENERATION);
  assert.equal((await bindingOf(id)).lease_generation, 5, 'binding snapshots generation at creation time');
  // 模拟 task-16 清扫：同一行 generation +1，旧 generation 的执行者必须被拒（契约 §4.2/§4.4）。
  await pool.query('UPDATE market_lease SET lease_generation=lease_generation+1 WHERE lease_id=$1', [GENERATION.leaseId]);

  const response = await startRun(id);
  t.diagnostic(`generation start ${response.statusCode} ${response.body}; task.status=${await statusOf(id)}`);
  assert.equal(response.statusCode, 409, response.body);
  assert.equal(errorCodeOf(response), 'LEASE_GENERATION_STALE');
  assert.deepEqual(errorDetailsOf(response), {
    leaseId: GENERATION.leaseId, bindingGeneration: 5, currentGeneration: 6,
  });
  assert.equal(await statusOf(id), 'DISPATCHING');
});

test('无 binding：历史 session_id IS NULL 的任务 → 409 TASK_LEASE_BINDING_REQUIRED，不进入 RUNNING', async () => {
  const id = nextRunId('legacy-null-session');
  await pool.query("INSERT INTO task_run (id,runtime_instance_id,status,session_id) VALUES ($1,'dsh-a','DISPATCHING',NULL)", [id]);

  const response = await startRun(id);
  assert.equal(response.statusCode, 409, response.body);
  assert.equal(errorCodeOf(response), 'TASK_LEASE_BINDING_REQUIRED');
  assert.equal(await statusOf(id), 'DISPATCHING');
});

test('无 binding：session_id 有值但没有 ACTIVE binding 的任务 → 409 TASK_LEASE_BINDING_REQUIRED', async () => {
  const id = nextRunId('no-binding');
  await pool.query("INSERT INTO task_run (id,runtime_instance_id,status,session_id) VALUES ($1,'dsh-a','DISPATCHING',$2)", [id, OK.sessionId]);

  const response = await startRun(id);
  assert.equal(response.statusCode, 409, response.body);
  assert.equal(errorCodeOf(response), 'TASK_LEASE_BINDING_REQUIRED');
  assert.equal(await statusOf(id), 'DISPATCHING');
});

test('binding 已释放（RELEASED ≠ ACTIVE）→ 409 TASK_LEASE_BINDING_REQUIRED', async () => {
  const id = nextRunId('released');
  await bindAndDispatch(id, RELEASED);
  await pool.query(
    "UPDATE task_run_lease_binding SET status='RELEASED',released_at=now(),release_reason='TASK_FAILED' WHERE task_run_id=$1",
    [id],
  );

  const response = await startRun(id);
  assert.equal(response.statusCode, 409, response.body);
  assert.equal(errorCodeOf(response), 'TASK_LEASE_BINDING_REQUIRED');
  assert.equal(await statusOf(id), 'DISPATCHING');
});

test('竞态 1：dispatch 后把 expires_at 置过去 → start 409 LEASE_EXPIRED，不得 RUNNING', async (t) => {
  const id = nextRunId('race-after-dispatch');
  await bindAndDispatch(id, RACE_AFTER_DISPATCH);
  // 派发时 lease 有效；start 之前（另一连接已提交）过期。
  await pool.query("UPDATE market_lease SET expires_at=now() - interval '1 minute' WHERE lease_id=$1", [RACE_AFTER_DISPATCH.leaseId]);

  const response = await startRun(id);
  t.diagnostic(`race-1 start ${response.statusCode} ${response.body}; task.status=${await statusOf(id)}`);
  assert.equal(response.statusCode, 409, response.body);
  assert.equal(errorCodeOf(response), 'LEASE_EXPIRED');
  assert.equal(await statusOf(id), 'DISPATCHING');
});

test('竞态 2（事务内复核）：并发写者持锁置过期时 start 阻塞在 FOR SHARE，提交后判定 LEASE_EXPIRED', async (t) => {
  const id = nextRunId('race-locked');
  await bindAndDispatch(id, RACE_LOCKED);

  // 另一连接开启事务并持有该 lease 行的排他锁（未提交），模拟清扫/续租失败把 lease 置过期。
  const writer = new Client({ host: 'localhost', port, user: DB_USER, password: DB_PASS, database });
  await writer.connect();
  let committed = false;
  try {
    await writer.query('BEGIN');
    await writer.query("UPDATE market_lease SET expires_at=now() - interval '1 minute' WHERE lease_id=$1", [RACE_LOCKED.leaseId]);

    const pending = startRun(id);
    // 门禁对 lease 行加 FOR SHARE：必须等待写者提交，而不是读到旧值就放行。
    const settled = await Promise.race([
      pending.then((response) => ({ raced: true, response })),
      sleep(400).then(() => ({ raced: false })),
    ]);
    assert.equal(settled.raced, false, 'start must block on the lease row lock held by the concurrent expiry writer');

    await writer.query('COMMIT');
    committed = true;
    const response = await pending;
    t.diagnostic(`race-2 start ${response.statusCode} ${response.body}; blocked_before_commit=${!settled.raced}; task.status=${await statusOf(id)}`);
    assert.equal(response.statusCode, 409, response.body);
    assert.equal(errorCodeOf(response), 'LEASE_EXPIRED');
    assert.equal(await statusOf(id), 'DISPATCHING', 'the blocked gate must re-read the expired row and reject');
  } finally {
    if (!committed) await writer.query('ROLLBACK').catch(() => {});
    await writer.end().catch(() => {});
  }
});
