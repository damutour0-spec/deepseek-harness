// EAAGP-C2-LEASE / C2-1：TaskRun ↔ SessionLease 绑定（真实迁移 + embedded PostgreSQL + Fastify app.inject）。
//
// 真实性边界：
//   - 使用 embedded-postgres 真实实例，按 governance/db/migrations.mjs 全量迁移（含 v50 新表/新列）；
//   - Fastify 真实路由（registerFleetV1）；身份用 HTTP 头注入（生产为 SSO/mTLS），与 task-run-review.test.mjs 同口径；
//   - market_session / market_lease 为直接写入的测试夹具（测试签名 lease 原文字段为占位 JSON），
//     不代表生产签发；本卡只验证绑定关系与校验顺序，不验证签名与续租。
//
// 覆盖：AC-1 无 leaseId → 400；AC-2 跨租户 → 403 / 跨 session → 409；AC-3 成功写 ACTIVE binding + generation 快照；
//       历史无绑定任务 dispatch/start → 409（只读可查）；ACTIVE 部分唯一索引；
//       强制模式默认值 = enforce（不设 LEASE_ENFORCEMENT）回归防护；显式 shadow 仅作为回滚路径仍可降级。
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

const SES_A = 'ses.c21.a';
const SES_OTHER = 'ses.c21.other';
const SES_B = 'ses.c21.b';
const SES_TERM = 'ses.c21.terminated';
const LEASE_A = 'lease.c21.a';
const LEASE_OTHER = 'lease.c21.other';
const LEASE_B = 'lease.c21.b';
const LEASE_TERM = 'lease.c21.terminated';

const D = (char) => `sha256:${char.repeat(64)}`;

let epg;
let pool;
let app;
let dataDir;
let database;
let runSeq = 0;



async function insertSessionAndLease(client, { sessionId, tenantId, status, leaseId, generation }) {
  await client.query(
    `INSERT INTO market_session
       (session_id,tenant_id,status,principal_user_id,org_position_id,listing_id,grant_id,release_id,
        release_manifest_id,release_manifest_digest,resolved_version,runtime_requirements,resource_id,
        resource_tenant_id,attestation_digest,purpose,idempotency_key,create_request_digest,
        session_manifest_id,manifest_digest,lease_id,revocation_epoch)
     VALUES ($1,$2,$3,'u.owner','pos.c21',NULL,'grant.c21','rel.a','rm.c21',$4,'{}'::jsonb,'{}'::jsonb,
        'dshres.c21',$2,$5,'C2-1 fixture',$6,$7,'sm.c21',$8,$9,1)`,
    [sessionId, tenantId, status, D('4'), D('5'), `idem.${sessionId}`, D('6'), D('7'), leaseId],
  );
  await client.query(
    `INSERT INTO market_lease
       (lease_id,tenant_id,session_id,session_manifest_digest,resource_id,sequence,nonce,status,
        revocation_epoch,ttl_seconds,issued_at,expires_at,renew_after,signing_key_id,lease,lease_generation)
     VALUES ($1,$2,$3,$4,'dshres.c21',1,$5,'ACTIVE',1,300,now(),now() + interval '10 minutes',now(),
        'key.session-lease-test','{"schemaVersion":"eaagp.session-lease/v1","fixture":true}'::jsonb,$6)`,
    [leaseId, tenantId, sessionId, D('7'), `nonce.${sessionId}`, generation],
  );
}

async function startDb() {
  let port = await freePort();
  dataDir = `.pgdata-test-task-run-lease-${process.pid}-${randomUUID().slice(0, 8)}`;
  database = `mfg_c21_lease_${randomUUID().slice(0, 8)}`;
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
  return { client, port };
}

async function seed(client) {
  // 最小 Release/Assignment 链（与 task-run-review.test.mjs 同口径的测试夹具）。
  await client.query(`INSERT INTO node (id, name, tenant_id, status) VALUES ($1,$1,$2,'registered')`, [NODE_ID, TENANT]);
  await client.query(`INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks) VALUES ($1,$2,'ready',true)`, [INSTANCE_ID, NODE_ID]);
  await client.query(`INSERT INTO role_definition (id, name, tenant_id, status) VALUES ('role.a','c21-role',$1,'active')`, [TENANT]);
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

  // 四个会话：正常 / 其他会话（同租户）/ 跨租户 / 已终止。
  await insertSessionAndLease(client, { sessionId: SES_A, tenantId: TENANT, status: 'READY', leaseId: LEASE_A, generation: 3 });
  await insertSessionAndLease(client, { sessionId: SES_OTHER, tenantId: TENANT, status: 'READY', leaseId: LEASE_OTHER, generation: 1 });
  await insertSessionAndLease(client, { sessionId: SES_B, tenantId: TENANT_B, status: 'READY', leaseId: LEASE_B, generation: 5 });
  await insertSessionAndLease(client, { sessionId: SES_TERM, tenantId: TENANT, status: 'TERMINATED', leaseId: LEASE_TERM, generation: 2 });
  await seedAssembledTaskDefinitionFixture(client, { assignmentId: 'asg.a' });
}

function makeApp(pool) {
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
  return instance;
}

const owner = { 'x-principal': 'u.owner', 'x-roles': 'admin', 'x-tenant': TENANT };
const node = { 'x-node-id': NODE_ID };

function nextRunId(label) {
  runSeq += 1;
  return `run.c21.${label}.${runSeq}`;
}

function createBody(overrides = {}) {
  return { assignmentId: 'asg.a', taskDefinitionVersionId: LEGACY_TASK_DEFINITION_VERSION_ID, input: { prompt: 'C2-1 lease binding' }, ...overrides };
}

function errorCodeOf(response) {
  return response.json()?.error?.code ?? null;
}

async function createRun(payload) {
  return app.inject({ method: 'POST', url: '/api/v1/task-runs', headers: owner, payload });
}

before(async () => {
  // 默认已是 enforce（task-order §9.1）；文件内仍显式声明，避免本文件其余用例受外部环境影响。
  process.env.LEASE_ENFORCEMENT = 'enforce';
  delete process.env.AUTH_DISABLED;

  const { client, port } = await startDb();
  try {
    await seed(client);
  } finally {
    await client.end();
  }
  pool = new Pool({ host: 'localhost', port, user: DB_USER, password: DB_PASS, database, max: 4 });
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
      console.warn(`[c2-1-lease] could not remove ${dataDir}: ${error?.code ?? error}`);
    }
  }
});

test('AC-1：缺少 leaseId → 400 TASK_LEASE_BINDING_REQUIRED（带 marketSessionId 也不放行）', async () => {
  const response = await createRun(createBody({ id: nextRunId('no-lease'), marketSessionId: SES_A }));
  assert.equal(response.statusCode, 400, response.body);
  assert.equal(errorCodeOf(response), 'TASK_LEASE_BINDING_REQUIRED');
  const rows = await pool.query("SELECT 1 FROM task_run WHERE id LIKE 'run.c21.no-lease.%'");
  assert.equal(rows.rowCount, 0, 'rejected creation must not persist a task_run');
});

test('AC-1：缺少 marketSessionId → 400 TASK_LEASE_BINDING_REQUIRED', async () => {
  const response = await createRun(createBody({ id: nextRunId('no-session'), leaseId: LEASE_A }));
  assert.equal(response.statusCode, 400, response.body);
  assert.equal(errorCodeOf(response), 'TASK_LEASE_BINDING_REQUIRED');
});

test('AC-1：两个字段都缺失 → 400 TASK_LEASE_BINDING_REQUIRED', async () => {
  const response = await createRun(createBody({ id: nextRunId('no-binding') }));
  assert.equal(response.statusCode, 400, response.body);
  assert.equal(errorCodeOf(response), 'TASK_LEASE_BINDING_REQUIRED');
});

// task-19 回归防护（task-order §9.1 Manager 裁定）：默认值必须是 enforce，不得再被悄悄改回 shadow。
// 不设 LEASE_ENFORCEMENT（以及空值）时，创建无绑定任务必须被拒。
test('默认模式（未设置 LEASE_ENFORCEMENT）= enforce：无绑定创建 → 400 TASK_LEASE_BINDING_REQUIRED', async () => {
  const saved = process.env.LEASE_ENFORCEMENT;
  try {
    for (const [label, apply] of [
      ['unset', () => { delete process.env.LEASE_ENFORCEMENT; }],
      ['empty', () => { process.env.LEASE_ENFORCEMENT = ''; }],
    ]) {
      apply();
      const id = nextRunId(`default-${label}`);
      const response = await createRun(createBody({ id }));
      assert.equal(response.statusCode, 400, `${label} ${response.body}`);
      assert.equal(errorCodeOf(response), 'TASK_LEASE_BINDING_REQUIRED', label);
      assert.equal(
        (await pool.query('SELECT 1 FROM task_run WHERE id=$1', [id])).rowCount, 0,
        `${label}: rejected creation must not persist a task_run`,
      );
    }
  } finally {
    if (saved === undefined) delete process.env.LEASE_ENFORCEMENT;
    else process.env.LEASE_ENFORCEMENT = saved;
  }
});

test('AC-2：跨租户 lease → 403 LEASE_TENANT_MISMATCH，且不写 binding', async () => {
  const id = nextRunId('tenant');
  const response = await createRun(createBody({ id, marketSessionId: SES_B, leaseId: LEASE_B }));
  assert.equal(response.statusCode, 403, response.body);
  assert.equal(errorCodeOf(response), 'LEASE_TENANT_MISMATCH');
  assert.equal((await pool.query('SELECT 1 FROM task_run WHERE id=$1', [id])).rowCount, 0);
  assert.equal((await pool.query('SELECT 1 FROM task_run_lease_binding WHERE task_run_id=$1', [id])).rowCount, 0);
});

test('AC-2：lease 不属于所请求 session → 409 LEASE_SESSION_MISMATCH', async () => {
  const id = nextRunId('session');
  const response = await createRun(createBody({ id, marketSessionId: SES_A, leaseId: LEASE_OTHER }));
  assert.equal(response.statusCode, 409, response.body);
  assert.equal(errorCodeOf(response), 'LEASE_SESSION_MISMATCH');
  assert.equal((await pool.query('SELECT 1 FROM task_run WHERE id=$1', [id])).rowCount, 0);
});

test('AC-2：会话已终止 → 409 SESSION_TERMINATED', async () => {
  const id = nextRunId('terminated');
  const response = await createRun(createBody({ id, marketSessionId: SES_TERM, leaseId: LEASE_TERM }));
  assert.equal(response.statusCode, 409, response.body);
  assert.equal(errorCodeOf(response), 'SESSION_TERMINATED');
  assert.equal((await pool.query('SELECT 1 FROM task_run WHERE id=$1', [id])).rowCount, 0);
});

test('不存在 lease → 404 LEASE_NOT_FOUND', async () => {
  const response = await createRun(createBody({ id: nextRunId('missing'), marketSessionId: SES_A, leaseId: 'lease.c21.absent' }));
  assert.equal(response.statusCode, 404, response.body);
  assert.equal(errorCodeOf(response), 'LEASE_NOT_FOUND');
});

test('AC-3：创建成功写入 ACTIVE binding，lease_generation 为创建时快照', async (t) => {
  const id = nextRunId('ok');
  const response = await createRun(createBody({ id, marketSessionId: SES_A, leaseId: LEASE_A }));
  assert.equal(response.statusCode, 200, response.body);
  const task = response.json();
  assert.equal(task.id, id);
  assert.equal(task.status, 'PENDING');
  assert.equal(task.session_id, SES_A, 'task_run.session_id must be the bound market session (projection)');

  const { rows } = await pool.query('SELECT * FROM task_run_lease_binding WHERE task_run_id=$1', [id]);
  assert.equal(rows.length, 1, 'exactly one binding row');
  const row = rows[0];
  t.diagnostic(`task_run_lease_binding row: ${JSON.stringify(row)}`);
  assert.match(row.binding_id, /^trlb\./);
  assert.equal(row.task_run_id, id);
  assert.equal(row.lease_id, LEASE_A);
  assert.equal(row.tenant_id, TENANT);
  assert.equal(row.session_id, SES_A);
  assert.equal(row.lease_generation, 3, 'binding snapshots the current market_lease.lease_generation');
  assert.equal(row.status, 'ACTIVE');
  assert.equal(row.released_at, null);
  assert.equal(row.release_reason, null);
  assert.ok(row.bound_at);

  // 绑定后正常 dispatch/start 不被误伤（进入执行前的绑定门禁对本卡绑定的任务是放行的）。
  const dispatched = await app.inject({ method: 'POST', url: `/api/v1/task-runs/${id}/dispatch`, headers: owner });
  assert.equal(dispatched.statusCode, 200, dispatched.body);
  assert.equal(dispatched.json().status, 'DISPATCHING');
  const started = await app.inject({ method: 'POST', url: `/api/v1/task-runs/${id}/start`, headers: node });
  assert.equal(started.statusCode, 200, started.body);
  assert.equal(started.json().status, 'RUNNING');
});

test('AC-3：同一 task_run 不允许第二条 ACTIVE binding（部分唯一索引）', async () => {
  const id = nextRunId('unique');
  const created = await createRun(createBody({ id, marketSessionId: SES_OTHER, leaseId: LEASE_OTHER }));
  assert.equal(created.statusCode, 200, created.body);
  await assert.rejects(
    pool.query(
      `INSERT INTO task_run_lease_binding
         (binding_id,task_run_id,lease_id,tenant_id,session_id,lease_generation,status)
       VALUES ('trlb.duplicate',$1,$2,$3,$4,1,'ACTIVE')`,
      [id, LEASE_OTHER, TENANT, SES_OTHER],
    ),
    (error) => error?.code === '23505',
  );
  // RELEASED 行不占用唯一槽位（同一任务可留下历史释放记录）。
  await pool.query(
    `INSERT INTO task_run_lease_binding
       (binding_id,task_run_id,lease_id,tenant_id,session_id,lease_generation,status,released_at,release_reason)
     VALUES ('trlb.released',$1,$2,$3,$4,1,'RELEASED',now(),'TASK_FAILED')`,
    [id, LEASE_OTHER, TENANT, SES_OTHER],
  );
});

test('sessionId 作为 marketSessionId 的别名同样创建 binding', async () => {
  const id = nextRunId('alias');
  const response = await createRun(createBody({ id, sessionId: SES_A, leaseId: LEASE_A }));
  assert.equal(response.statusCode, 200, response.body);
  const binding = (await pool.query('SELECT * FROM task_run_lease_binding WHERE task_run_id=$1', [id])).rows[0];
  assert.equal(binding.session_id, SES_A);
  assert.equal(binding.status, 'ACTIVE');
});

test('历史兼容：session_id IS NULL 的旧任务只读可查，dispatch → 409 TASK_LEASE_BINDING_REQUIRED', async () => {
  const id = 'run.c21.legacy.pending';
  await pool.query("INSERT INTO task_run (id,runtime_instance_id,status,session_id) VALUES ($1,'dsh-a','PENDING',NULL)", [id]);

  // 只读可查：GET /api/v1/task-runs 能列出历史任务（不回填、不改写）。
  const listed = await app.inject({ method: 'GET', url: '/api/v1/task-runs', headers: owner });
  assert.equal(listed.statusCode, 200, listed.body);
  const old = listed.json().items.find((item) => item.id === id);
  assert.ok(old, 'legacy task must remain readable');
  assert.equal(old.session_id, null);

  const dispatched = await app.inject({ method: 'POST', url: `/api/v1/task-runs/${id}/dispatch`, headers: owner });
  assert.equal(dispatched.statusCode, 409, dispatched.body);
  assert.equal(errorCodeOf(dispatched), 'TASK_LEASE_BINDING_REQUIRED');
  const afterStatus = (await pool.query('SELECT status FROM task_run WHERE id=$1', [id])).rows[0].status;
  assert.equal(afterStatus, 'PENDING', 'rejected dispatch must not change status');

  // 不得进入 RUNNING：历史卡在 DISPATCHING 的无绑定任务同样被 start 拒绝。
  const legacyDispatching = 'run.c21.legacy.dispatching';
  await pool.query("INSERT INTO task_run (id,runtime_instance_id,status,session_id) VALUES ($1,'dsh-a','DISPATCHING',NULL)", [legacyDispatching]);
  const started = await app.inject({ method: 'POST', url: `/api/v1/task-runs/${legacyDispatching}/start`, headers: node });
  assert.equal(started.statusCode, 409, started.body);
  assert.equal(errorCodeOf(started), 'TASK_LEASE_BINDING_REQUIRED');
  const stillDispatching = (await pool.query('SELECT status FROM task_run WHERE id=$1', [legacyDispatching])).rows[0].status;
  assert.equal(stillDispatching, 'DISPATCHING');
});

test('释放后的 binding 不再满足执行门禁（RELEASED ≠ ACTIVE）', async () => {
  const id = nextRunId('released');
  const created = await createRun(createBody({ id, marketSessionId: SES_A, leaseId: LEASE_A }));
  assert.equal(created.statusCode, 200, created.body);
  await pool.query("UPDATE task_run_lease_binding SET status='RELEASED',released_at=now(),release_reason='TASK_FAILED' WHERE task_run_id=$1", [id]);
  const dispatched = await app.inject({ method: 'POST', url: `/api/v1/task-runs/${id}/dispatch`, headers: owner });
  assert.equal(dispatched.statusCode, 409, dispatched.body);
  assert.equal(errorCodeOf(dispatched), 'TASK_LEASE_BINDING_REQUIRED');
});

test('显式 shadow（运维回滚路径）：不强制绑定，既有 task-run 链路零回归', async () => {
  process.env.LEASE_ENFORCEMENT = 'shadow';
  try {
    const id = nextRunId('shadow');
    const created = await createRun(createBody({ id }));
    assert.equal(created.statusCode, 200, created.body, 'shadow mode must keep legacy creation working');
    assert.equal(created.json().session_id, null);
    assert.equal((await pool.query('SELECT 1 FROM task_run_lease_binding WHERE task_run_id=$1', [id])).rowCount, 0, 'shadow must not write an unvalidated binding');

    const dispatched = await app.inject({ method: 'POST', url: `/api/v1/task-runs/${id}/dispatch`, headers: owner });
    assert.equal(dispatched.statusCode, 200, dispatched.body);
    const started = await app.inject({ method: 'POST', url: `/api/v1/task-runs/${id}/start`, headers: node });
    assert.equal(started.statusCode, 200, started.body);
    assert.equal(started.json().status, 'RUNNING');
  } finally {
    process.env.LEASE_ENFORCEMENT = 'enforce';
  }
});
