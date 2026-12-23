// EAAGP-P1E305-OBSERVABILITY / OBS-2（task-21）：会话 ↔ DSH Runtime Session 关联（迁移 v51）。
//
// 真实性边界：
//   - 使用 embedded-postgres 真实实例，按 governance/db/migrations.mjs 全量迁移（含 v51 的 4 个新列与
//     (session_id, created_at DESC) 索引）；
//   - Fastify 真实路由（registerFleetV1 + registerTaskRunReview），身份用 HTTP 头注入（生产为 SSO/mTLS），
//     与既有 run-*/lease-* 测试同口径；
//   - market_session / market_lease 为直接写入的测试夹具（lease JSONB 为占位原文，不代表生产签发）；
//   - **不**伪造 DSH runtime session：测试中的 `runtimeSessionRef` 只是节点上报值，本轮不跑真机 DSH（NOT RUN）。
//
// 覆盖（task-21 卡 §4）：
//   1) 迁移 v51 应用成功：4 列存在、类型正确、索引存在、可重入（重复执行不报错、不重复建索引）；
//   2) /start 带 runtimeSessionRef → 写入列；不带 → null 且不影响任务状态；
//   3) /complete 带 ref → runtime_ended_at 写入；重复上报不覆盖已有非空 ref（首次非空为准）；
//   4) /result 带 ref → 持久化（ALLOW 与 AWAITING_REVIEW 两条分支）；
//   5) **禁止推断**：payload.events[*].sessionId（= taskId）不得被当成 runtime session；
//   6) 历史任务（无 ref）→ 可读、四列为 null。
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
import { registerTaskRunReview } from '../src/task-run-review.ts';

const DB_USER = 'mfg';
const DB_PASS = 'mfg';
const TENANT = 'tenant-a';
const NODE_ID = 'node-a';
const INSTANCE_ID = 'dsh-a';

const minute = 60_000;
const D = (char) => `sha256:${char.repeat(64)}`;
const HIGH_RISK_TARGET = { type: 'WEBHOOK', uri: 'https://example.test/c21-hook', dataScope: 'QMS-READ' };

let epg;
let pool;
let app;
let dataDir;
let database;
let port;
let runSeq = 0;



function nextRunId(label) {
  runSeq += 1;
  return `run.c21.${label}.${runSeq}`;
}

/** 每个用例独立的 session + ACTIVE lease，避免互相污染（按 label 确定性命名，与 seed 一致）。 */
function binding(label) {
  return { sessionId: `ses.c21.${label}`, leaseId: `lease.c21.${label}` };
}

async function insertSessionAndLease(client, { sessionId, leaseId }) {
  await client.query(
    `INSERT INTO market_session
       (session_id,tenant_id,status,principal_user_id,org_position_id,listing_id,grant_id,release_id,
        release_manifest_id,release_manifest_digest,resolved_version,runtime_requirements,resource_id,
        resource_tenant_id,attestation_digest,purpose,idempotency_key,create_request_digest,
        session_manifest_id,manifest_digest,lease_id,revocation_epoch)
     VALUES ($1,$2,'READY','u.owner','pos.c21',NULL,'grant.c21','rel.a','rm.c21',$3,'{}'::jsonb,'{}'::jsonb,
        'dshres.c21',$2,$4,'C2-1 fixture',$5,$6,'sm.c21',$7,$8,1)`,
    [sessionId, TENANT, D('4'), D('5'), `idem.${sessionId}`, D('6'), D('7'), leaseId],
  );
  await client.query(
    `INSERT INTO market_lease
       (lease_id,tenant_id,session_id,session_manifest_digest,resource_id,sequence,nonce,status,
        revocation_epoch,ttl_seconds,issued_at,expires_at,renew_after,signing_key_id,lease,lease_generation)
     VALUES ($1,$2,$3,$4,'dshres.c21',1,$5,'ACTIVE',1,300,now(),$6,now(),
        'key.session-lease-test','{"schemaVersion":"eaagp.session-lease/v1","fixture":true}'::jsonb,1)`,
    [leaseId, TENANT, sessionId, D('7'), `nonce.${sessionId}`, new Date(Date.now() + 10 * minute)],
  );
}

async function startDb() {
  port = await freePort();
  dataDir = `.pgdata-test-task-run-runtime-session-${process.pid}-${randomUUID().slice(0, 8)}`;
  database = `mfg_c21_runtime_session_${randomUUID().slice(0, 8)}`;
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

const runRow = async (id) => (await pool.query('SELECT * FROM task_run WHERE id=$1', [id])).rows[0] ?? null;
const statusOf = async (id) => (await runRow(id))?.status ?? null;

/** 通过真实 API 创建 TaskRun（默认 enforce，必须带 marketSessionId + leaseId）。 */
async function createRunApi(id, bound, options = {}) {
  const response = await app.inject({
    method: 'POST', url: '/api/v1/task-runs', headers: owner,
    payload: {
      id, assignmentId: 'asg.a', taskDefinitionVersionId: LEGACY_TASK_DEFINITION_VERSION_ID,
      marketSessionId: bound.sessionId, leaseId: bound.leaseId,
      input: { prompt: id }, ...options,
    },
  });
  assert.equal(response.statusCode, 200, response.body);
  return response.json();
}

async function dispatch(id) {
  const response = await app.inject({ method: 'POST', url: `/api/v1/task-runs/${id}/dispatch`, headers: owner });
  assert.equal(response.statusCode, 200, response.body);
  return response.json();
}

async function startRun(id, payload = {}) {
  return app.inject({ method: 'POST', url: `/api/v1/task-runs/${id}/start`, headers: node, payload });
}

const completeRun = (id, payload = {}) => app.inject({
  method: 'POST', url: `/api/v1/task-runs/${id}/complete`, headers: node, payload,
});

const submitResult = (id, payload) => app.inject({
  method: 'POST', url: `/api/v1/task-runs/${id}/result`, headers: node, payload,
});

before(async () => {
  process.env.LEASE_ENFORCEMENT = 'enforce';
  delete process.env.AUTH_DISABLED;

  const client = await startDb();
  try {
    await seed(client);
    // 预置若干用例所需的 session/lease（其余用例按需在 test 内插入）。
    for (const label of ['start-ref', 'start-plain', 'complete-repeat', 'complete-ref', 'result-ref',
      'result-noinfer', 'result-review', 'legacy']) {
      await insertSessionAndLease(client, binding(label));
    }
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
      console.warn(`[c21-runtime-session] could not remove ${dataDir}: ${error?.code ?? error}`);
    }
  }
});

test('迁移 v51：4 列存在且类型正确、索引存在、可重入', async (t) => {
  const expected = {
    runtime_session_ref: 'text',
    runtime_session_status: 'text',
    runtime_started_at: 'timestamp with time zone',
    runtime_ended_at: 'timestamp with time zone',
  };
  const { rows } = await pool.query(
    `SELECT column_name, data_type, is_nullable FROM information_schema.columns
      WHERE table_name='task_run' AND column_name = ANY($1::text[])`,
    [Object.keys(expected)],
  );
  const byName = Object.fromEntries(rows.map((row) => [row.column_name, row]));
  for (const [name, type] of Object.entries(expected)) {
    assert.ok(byName[name], `v51 必须新增列 ${name}`);
    assert.equal(byName[name].data_type, type, `${name} 类型必须是 ${type}`);
    assert.equal(byName[name].is_nullable, 'YES', `${name} 必须允许 NULL（历史不回填）`);
  }

  const idx = await pool.query(
    "SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND tablename='task_run' AND indexname='idx_task_run_session_created'",
  );
  assert.equal(idx.rows.length, 1, 'idx_task_run_session_created 必须存在');
  assert.match(idx.rows[0].indexdef, /\(session_id, created_at DESC\)/);

  // market_ready_evidence(session_id) 索引已由 v32 建立：v51 不重复创建（同名索引仍只有一条）。
  const readyIdx = await pool.query(
    "SELECT count(*)::int AS n FROM pg_indexes WHERE schemaname='public' AND tablename='market_ready_evidence' AND indexname='idx_market_ready_evidence_session'",
  );
  assert.equal(readyIdx.rows[0].n, 1);

  // 可重入：再次执行 v51 全部语句必须成功（IF NOT EXISTS），且不重复建索引。
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const sql = readFileSync(`${dbDir}migration-v51-runtime-session-link.sql`, 'utf8').replace(/--[^\n]*/g, '');
  for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
    await pool.query(statement);
  }
  const replayed = await pool.query(
    "SELECT count(*)::int AS n FROM pg_indexes WHERE schemaname='public' AND tablename='task_run' AND indexname='idx_task_run_session_created'",
  );
  assert.equal(replayed.rows[0].n, 1, '重放后索引不得重复创建');
  t.diagnostic(`v51 columns=${JSON.stringify(rows)}; index=${idx.rows[0].indexdef}`);
});

test('AC-3：/start 带 runtimeSessionRef → 写入列；不带 → 列为 NULL 且任务仍进入 RUNNING', async (t) => {
  const withRef = nextRunId('start-ref');
  await createRunApi(withRef, binding('start-ref'));
  await dispatch(withRef);
  const started = await startRun(withRef, {
    runtimeSessionRef: 'dsh.runtime.ses.c21.1', runtimeSessionStatus: 'RUNNING',
  });
  assert.equal(started.statusCode, 200, started.body);
  assert.equal(started.json().status, 'RUNNING');
  const row = await runRow(withRef);
  assert.equal(row.runtime_session_ref, 'dsh.runtime.ses.c21.1');
  assert.equal(row.runtime_session_status, 'RUNNING');
  assert.ok(row.runtime_started_at instanceof Date, '/start 必须首次写入 runtime_started_at');
  assert.equal(row.runtime_ended_at, null, '/start 不得写 runtime_ended_at');

  const plain = nextRunId('start-plain');
  await createRunApi(plain, binding('start-plain'));
  await dispatch(plain);
  const startedPlain = await startRun(plain, {});
  assert.equal(startedPlain.statusCode, 200, startedPlain.body);
  assert.equal(startedPlain.json().status, 'RUNNING');
  const plainRow = await runRow(plain);
  assert.equal(plainRow.runtime_session_ref, null);
  assert.equal(plainRow.runtime_session_status, null);
  assert.equal(plainRow.runtime_started_at, null);
  assert.equal(plainRow.runtime_ended_at, null);
  t.diagnostic(`withRef=${JSON.stringify({ ref: row.runtime_session_ref, startedAt: row.runtime_started_at })}; plain=${JSON.stringify({ ref: plainRow.runtime_session_ref })}`);
});

test('AC-3：/complete 带 ref → runtime_ended_at 写入；重复上报不覆盖首次非空 ref', async (t) => {
  const id = nextRunId('complete-repeat');
  await createRunApi(id, binding('complete-repeat'));
  await dispatch(id);
  // 首次上报（start）与后续上报（complete）冲突时，以首次非空 ref 为准。
  const first = await startRun(id, { runtimeSessionRef: 'dsh.runtime.ses.c21.first' });
  assert.equal(first.statusCode, 200, first.body);
  const completed = await completeRun(id, {
    result: { messageId: 'msg.c21' },
    runtimeSessionRef: 'dsh.runtime.ses.c21.second',
    runtimeSessionStatus: 'COMPLETED',
    runtimeStartedAt: '2026-11-23T00:00:00.000Z',
  });
  assert.equal(completed.statusCode, 200, completed.body);
  assert.equal(completed.json().status, 'COMPLETED');
  const row = await runRow(id);
  assert.equal(row.runtime_session_ref, 'dsh.runtime.ses.c21.first', '不得覆盖已有非空 ref');
  assert.equal(row.runtime_session_status, 'COMPLETED', '状态允许由后续上报更新');
  assert.ok(row.runtime_ended_at instanceof Date, '/complete 在终态写入 runtime_ended_at');
  assert.ok(row.runtime_started_at instanceof Date, 'start 已上报的 runtime_started_at 保留');

  // 第二个用例：ref 首次在 /complete 上报（start 未传）→ ref 与 ended_at 均落地。
  const id2 = nextRunId('complete-ref');
  await createRunApi(id2, binding('complete-ref'));
  await dispatch(id2);
  assert.equal((await startRun(id2, {})).statusCode, 200);
  const completed2 = await completeRun(id2, { runtimeSessionRef: 'dsh.runtime.ses.c21.complete-only', runtimeSessionStatus: 'COMPLETED' });
  assert.equal(completed2.statusCode, 200, completed2.body);
  const row2 = await runRow(id2);
  assert.equal(row2.runtime_session_ref, 'dsh.runtime.ses.c21.complete-only');
  assert.ok(row2.runtime_ended_at instanceof Date);
  assert.equal(row2.runtime_started_at, null, 'start 未上报时不得伪造开始时间');
  t.diagnostic(`repeat=${JSON.stringify({ ref: row.runtime_session_ref, status: row.runtime_session_status, endedAt: row.runtime_ended_at })}; completeOnly=${JSON.stringify({ ref: row2.runtime_session_ref, startedAt: row2.runtime_started_at })}`);
});

test('AC-3：/result 带 ref → 持久化（ALLOW 分支）', async (t) => {
  const id = nextRunId('result-ref');
  await createRunApi(id, binding('result-ref'));
  await dispatch(id);
  assert.equal((await startRun(id, {})).statusCode, 200);
  const submitted = await submitResult(id, {
    payload: { output: 'internal artifact', rows: 2 },
    runtimeSessionRef: 'dsh.runtime.ses.c21.result',
    runtimeSessionStatus: 'COMPLETED',
  });
  assert.equal(submitted.statusCode, 200, submitted.body);
  const row = await runRow(id);
  assert.equal(row.status, 'COMPLETED');
  assert.equal(row.runtime_session_ref, 'dsh.runtime.ses.c21.result');
  assert.equal(row.runtime_session_status, 'COMPLETED');
  assert.ok(row.runtime_ended_at instanceof Date, '/result 上报执行结束必须写 runtime_ended_at');
  t.diagnostic(`result ALLOW ${submitted.statusCode} ${submitted.body}; row=${JSON.stringify({ ref: row.runtime_session_ref, endedAt: row.runtime_ended_at })}`);
});

test('AC-3：/result（AWAITING_REVIEW 分支）带 ref → 同样持久化', async (t) => {
  const id = nextRunId('result-review');
  await createRunApi(id, binding('result-review'), { outputTarget: HIGH_RISK_TARGET });
  await dispatch(id);
  assert.equal((await startRun(id, {})).statusCode, 200);
  const submitted = await submitResult(id, {
    payload: { output: 'external side effect' },
    runtimeSessionRef: 'dsh.runtime.ses.c21.review',
    runtimeSessionStatus: 'COMPLETED',
  });
  assert.equal(submitted.statusCode, 202, submitted.body);
  const row = await runRow(id);
  assert.equal(row.status, 'AWAITING_REVIEW');
  assert.equal(row.runtime_session_ref, 'dsh.runtime.ses.c21.review');
  assert.ok(row.runtime_ended_at instanceof Date);
  t.diagnostic(`result REVIEW ${submitted.statusCode}; ref=${row.runtime_session_ref}`);
});

test('硬约束：不得从 payload.events[*].sessionId 推断 runtime session（该值是 taskId）', async (t) => {
  const id = nextRunId('result-noinfer');
  await createRunApi(id, binding('result-noinfer'));
  await dispatch(id);
  assert.equal((await startRun(id, {})).statusCode, 200);
  const submitted = await submitResult(id, {
    payload: {
      output: 'internal artifact',
      events: [
        { sessionId: id, event: { type: 'assistant/message', data: { text: 'ok' } } },
        { sessionId: id, event: { type: 'turn/end', data: { reason: { kind: 'completed' } } } },
      ],
    },
  });
  assert.equal(submitted.statusCode, 200, submitted.body);
  const row = await runRow(id);
  assert.equal(row.status, 'COMPLETED');
  assert.equal(row.runtime_session_ref, null, 'events.sessionId（=taskId）不得被写成 runtime session');
  assert.equal(row.runtime_started_at, null);
  assert.equal(row.runtime_ended_at, null, '无显式 ref 时不得伪造结束时间');
  t.diagnostic(`no-inference ref=${row.runtime_session_ref} (events.sessionId=${id})`);
});

test('历史任务（无 ref）→ 可读、四列为 NULL，且不改变既有状态语义', async (t) => {
  const id = nextRunId('legacy');
  await createRunApi(id, binding('legacy'));
  await dispatch(id);
  assert.equal((await startRun(id, {})).statusCode, 200);
  const completed = await completeRun(id, { result: { messageId: 'msg.legacy' } });
  assert.equal(completed.statusCode, 200, completed.body);
  assert.equal(await statusOf(id), 'COMPLETED');

  const row = await runRow(id);
  assert.equal(row.runtime_session_ref, null);
  assert.equal(row.runtime_session_status, null);
  assert.equal(row.runtime_started_at, null);
  assert.equal(row.runtime_ended_at, null);

  // 读侧（真实 GET）同样可读，历史行不报错。
  const list = await app.inject({ method: 'GET', url: '/api/v1/task-runs?runtimeInstanceId=dsh-a', headers: owner });
  assert.equal(list.statusCode, 200, list.body);
  const item = list.json().items.find((entry) => entry.id === id);
  assert.ok(item, '历史任务必须可读');
  assert.equal(item.runtime_session_ref, null);
  t.diagnostic(`legacy status=${row.status}; readable=${Boolean(item)}; ref=${item.runtime_session_ref}`);
});
