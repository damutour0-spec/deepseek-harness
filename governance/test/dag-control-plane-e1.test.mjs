// PR-A Phase 2 真实 embedded-Postgres E1 集成测试（F4 / L0-1 / L0-2 / F6 / F10）：
// 真实 PostgreSQL（embedded-postgres 全量迁移 v0..v82）+ 真实 Fastify HTTP 路由（fleet-v1 / flt-tool-events /
// dag-control-plane）+ 真实 DB policy PDP 求值 + 真实 authz_log / task_run / task_run_lease_binding /
// flt_resource_tool_event 读写验证（纯离线，不连外部数据库或生产宿主机）。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { after, before } from 'node:test';
import Fastify from 'fastify';
import { Client, Pool } from 'pg';

import { bootEmbeddedPostgres, embeddedDataDir, freePort } from './embedded-pg-lifecycle.mjs';
import { insertGrantRow, revokeGrantFixture } from './gapc-p0-05-fixture.mjs';
import { seedAssembledTaskDefinitionFixture } from './task-definition-fixture.mjs';
import { digestContent } from '../src/compiler.ts';
import { registerDagControlPlaneRoutes } from '../src/dag-control-plane.ts';
import { registerFleetV1 } from '../src/fleet-v1.ts';
import { registerFltToolEvents } from '../src/flt-tool-events.ts';
import { DAG_PLAN_SCHEMA_VERSION } from '../../node-agent/dag-schema.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB_USER = 'mfg';
const DB_PASS = 'mfg';
const TENANT_A = 'tenant-cp-e1-a';
const TENANT_B = 'tenant-cp-e1-b';
const D = (c) => `sha256:${c.repeat(64)}`;

const SAVED_ENV = {
  AUTH_DISABLED: process.env.AUTH_DISABLED,
  LEASE_ENFORCEMENT: process.env.LEASE_ENFORCEMENT,
  DAG_CONTROL_PLANE_ENABLED: process.env.DAG_CONTROL_PLANE_ENABLED,
  DAG_SCHEDULER_ENABLED: process.env.DAG_SCHEDULER_ENABLED,
};

let epg = null;
let pool = null;
let app = null;
let cpHandle = null;
let envState = {
  DAG_CONTROL_PLANE_ENABLED: 'false',
  DAG_SCHEDULER_ENABLED: 'false',
  DAG_EXECUTION_POOL_MAX_SLOTS: '8',
};

const seeded = {};

function makeInventoryDagPlan() {
  return {
    schemaVersion: DAG_PLAN_SCHEMA_VERSION,
    dagId: 'mfg.erp.inventory-availability-lookup',
    dagVersion: '1.0.0',
    executionMode: 'DAG_DETERMINISTIC',
    fallbackPolicy: 'FAIL_CLOSED',
    budgets: { timeoutMs: 15000, maxStepConcurrency: 1, maxRemoteCalls: 4 },
    steps: [
      {
        stepId: 'query_inventory',
        nodeType: 'MCP_TOOL_CALL',
        dependsOn: [],
        timeoutMs: 8000,
        mcpTool: {
          server: 'erp',
          tool: 'erp.query_inventory_availability',
          accessMode: 'READ_ONLY',
          arguments: { materialCodes: { $ref: 'input.materialCodes' } },
        },
      },
    ],
    outputBinding: { sourceStepId: 'query_inventory' },
  };
}

async function runMigrations(client) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations, ensureEaagpAppRole } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const stmt of sql.split(';').map((s) => s.trim()).filter(Boolean)) {
      await client.query(stmt);
    }
  }
}

async function seedTenant(client, suffix, tenantId) {
  const nodeId = `node-cp-${suffix}`;
  const instanceId = `dsh-cp-${suffix}`;
  const roleId = `role.cp.${suffix}`;
  const rolePackageId = `rp.cp.${suffix}`;
  const artifactId = `ba.cp.${suffix}`;
  const releaseId = `rel.cp.${suffix}`;
  const assignmentId = `asg.cp.${suffix}`;
  const grantId = `agr.cp.${suffix}`;
  const orgPos = `pos.cp.${suffix}`;
  const sessionId = `ses.cp.${suffix}`;
  const leaseId = `lease.cp.${suffix}`;
  const manifestId = `sman.cp.${suffix}`;

  await client.query(
    `INSERT INTO node (id, name, tenant_id, status, enrollment_status, revocation_epoch)
     VALUES ($1,$1,$2,'registered','enrolled',1)`,
    [nodeId, tenantId],
  );
  await client.query(
    `INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks)
     VALUES ($1,$2,'ready',true)`,
    [instanceId, nodeId],
  );
  await client.query(
    `INSERT INTO role_definition (id, name, tenant_id, status)
     VALUES ($1,$2,$3,'active')`,
    [roleId, `cp-role-${suffix}`, tenantId],
  );
  await client.query(
    `INSERT INTO role_package (id, role_id, version_label, assets, policies)
     VALUES ($1,$2,'1.0.0','{}'::jsonb,'{}'::jsonb)`,
    [rolePackageId, roleId],
  );
  await client.query(
    `INSERT INTO build_artifact (id, role_package_id, runtime_type, runtime_version, content_digest)
     VALUES ($1,$2,'dsh','0.2.2-rc.1',$3)`,
    [artifactId, rolePackageId, D('a')],
  );
  await client.query(
    `INSERT INTO package_release (id, artifact_id, content_digest, status)
     VALUES ($1,$2,$3,'APPROVED')`,
    [releaseId, artifactId, D('a')],
  );
  await client.query(
    `INSERT INTO runtime_assignments
       (id, runtime_instance_id, role_id, desired_release_id, observed_artifact_id, observed_digest, state, accept_new_tasks, observed_accept_new_tasks,
        grant_id, grant_revision_at_create, grant_epoch_at_create, release_id, release_content_digest, tenant_id,
        subject_type, subject_id, subject_digest, scope_digest, observed_grant_status, observed_grant_epoch)
     VALUES ($1,$2,$3,$4,$5,$6,'ready',true,true,
        $7,1,1,$4,$6,$8,
        'ORG_POSITION',$9,$10,$11,'ACTIVE',1)`,
    [assignmentId, instanceId, roleId, releaseId, artifactId, D('a'), grantId, tenantId, orgPos, D('9'), D('8')],
  );
  await insertGrantRow(client, {
    grant_id: grantId,
    tenant_id: tenantId,
    status: 'ACTIVE',
    subject_json: { type: 'ORG_POSITION', orgPositionIds: [orgPos] },
    subject_digest: D('9'),
    role_package_id: rolePackageId,
    package_digest: D('e'),
    release_id: releaseId,
    release_content_digest: D('a'),
    allowed_capabilities: { skills: [], tools: [], contexts: [], dataScopes: ['ERP-READ'] },
    capability_digest: D('5'),
  });

  const manifest = {
    schemaVersion: 'eaagp.session-manifest/v1',
    sessionManifestId: manifestId,
    sessionId,
    tenantId,
    principal: { userId: `u.owner.${suffix}`, orgPositionIds: [orgPos], subjectType: 'ORG_POSITION' },
    resource: { resourceId: instanceId },
    entries: [],
    authorization: { grantId, allowedCapabilities: { skills: [], tools: [], contexts: [], dataScopes: ['ERP-READ'] } },
    revocationEpoch: 1,
  };
  const manifestDigest = digestContent(manifest);
  await client.query(
    `INSERT INTO market_session
       (session_id,tenant_id,status,principal_user_id,org_position_id,listing_id,grant_id,release_id,
        release_manifest_id,release_manifest_digest,resolved_version,runtime_requirements,resource_id,
        resource_tenant_id,attestation_digest,purpose,idempotency_key,create_request_digest,
        session_manifest_id,manifest_digest,lease_id,revocation_epoch)
     VALUES ($1,$2,'READY',$3,$4,NULL,$5,$6,$7,$8,'{}'::jsonb,'{}'::jsonb,
        $9,$2,$10,'PR-A Phase2 E1',$11,$12,$13,$14,$15,1)`,
    [
      sessionId, tenantId, `u.owner.${suffix}`, orgPos, grantId, releaseId, `rm.${suffix}`, D('4'),
      instanceId, D('5'), `idem.${sessionId}`, D('6'), manifestId, manifestDigest, leaseId,
    ],
  );
  await client.query(
    `INSERT INTO market_session_manifest
       (session_manifest_id,tenant_id,session_id,digest,schema_version,status,manifest,signing_key_id,issued_at)
     VALUES ($1,$2,$3,$4,'eaagp.session-manifest/v1','ACTIVE',$5::jsonb,'key.cp.e1',now())`,
    [manifestId, tenantId, sessionId, manifestDigest, JSON.stringify(manifest)],
  );
  await client.query(
    `INSERT INTO market_lease
       (lease_id,tenant_id,session_id,session_manifest_digest,resource_id,sequence,nonce,status,
        revocation_epoch,ttl_seconds,issued_at,expires_at,renew_after,signing_key_id,lease,lease_generation)
     VALUES ($1,$2,$3,$4,$5,1,$6,'ACTIVE',1,600,now(),now() + interval '10 minutes',now(),'key.cp.e1',$7::jsonb,1)`,
    [
      leaseId, tenantId, sessionId, manifestDigest, instanceId, `nonce.${sessionId}`,
      JSON.stringify({ schemaVersion: 'eaagp.session-lease/v1', leaseId, sessionManifestDigest: manifestDigest, status: 'ACTIVE', sequence: 1 }),
    ],
  );

  const tdVersionId = await seedAssembledTaskDefinitionFixture(client, {
    taskDefinitionId: `td.cp.inv.${suffix}`,
    versionLabel: 'v1',
    assignmentId,
    taskSpec: { executionMode: 'DAG_DETERMINISTIC', dag: makeInventoryDagPlan() },
  });

  return { nodeId, instanceId, assignmentId, grantId, sessionId, leaseId, tdVersionId, tenantId };
}

before(async () => {
  process.env.AUTH_DISABLED = 'false';
  process.env.LEASE_ENFORCEMENT = 'enforce';
  process.env.DAG_CONTROL_PLANE_ENABLED = 'false';
  process.env.DAG_SCHEDULER_ENABLED = 'false';

  const port = await freePort();
  const database = `mfg_dag_cp_e1_${randomUUID().slice(0, 8)}`;
  const pgDir = embeddedDataDir(HERE, 'dag-cp-e1');
  epg = await bootEmbeddedPostgres({ databaseDir: pgDir, user: DB_USER, password: DB_PASS, port, persistent: false });
  await epg.createDatabase(database);
  const client = new Client({ host: 'localhost', port: epg.options.port, user: DB_USER, password: DB_PASS, database });
  await client.connect();
  await runMigrations(client);
  seeded.a = await seedTenant(client, 'a', TENANT_A);
  seeded.b = await seedTenant(client, 'b', TENANT_B);

  // 真实 DB PDP policy：
  // - op-a：仅对 TENANT_A 具备 trigger / kill-switch / schedule / observability 权限（非 admin）
  // - multi-op：属于 [TENANT_A, TENANT_B]，但 PDP 仅放行 TENANT_A（不放行 TENANT_B）
  await client.query(
    `INSERT INTO policy (subject, resource, action, data_scope, effect)
     VALUES
       ('op-a', $1, 'run.task.create', $2, 'allow'),
       ('op-a', $3, 'run.task.control', $2, 'allow'),
       ('op-a', 'dag-kill-switch:global', 'run.task.control', NULL, 'allow'),
       ('op-a', $4, 'run.task.read', $2, 'allow'),
       ('op-a', $5, 'run.evidence.read', $2, 'allow'),
       ('multi-op', $4, 'run.task.read', $2, 'allow'),
       ('multi-op', $5, 'run.evidence.read', $2, 'allow')`,
    [
      `dag-trigger:${TENANT_A}`,
      TENANT_A,
      `dag-kill-switch:${TENANT_A}`,
      `dag-schedule:${TENANT_A}`,
      `dag-observability:${TENANT_A}`,
    ],
  );
  await client.end();

  pool = epg.track(new Pool({ host: 'localhost', port: epg.options.port, user: DB_USER, password: DB_PASS, database, max: 6 }));
  app = Fastify({ logger: false, genReqId: () => randomUUID() });
  app.addHook('onRequest', async (req) => {
    if (req.headers['x-node']) {
      const nodeId = String(req.headers['x-node']);
      const tid = nodeId === seeded.a.nodeId ? TENANT_A : TENANT_B;
      req.auth = { nodeId, tenantId: tid, tenantIds: [tid] };
    } else if (req.headers['x-user']) {
      const roles = String(req.headers['x-roles'] ?? 'admin').split(',').filter(Boolean);
      const tenants = String(req.headers['x-tenants'] ?? TENANT_A).split(',').filter(Boolean);
      req.auth = { userId: String(req.headers['x-user']), roles, tenantIds: tenants, defaultTenantId: tenants[0] ?? null };
      req.tenantScope = tenants;
    }
  });
  registerFleetV1(app, pool);
  registerFltToolEvents(app, pool);
  cpHandle = registerDagControlPlaneRoutes(app, pool, { env: envState });
  await app.ready();
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  for (const [k, v] of Object.entries(SAVED_ENV)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

test('E1 F4 & L0-1 & O5: Flags OFF 时已授权调用者访问全部 8 条 Phase 2 路由均返回 503 且零 DB 写入', async () => {
  const adminA = { 'x-user': 'u.admin.a', 'x-roles': 'admin', 'x-tenants': TENANT_A };
  assert.equal(cpHandle.scheduler.activeTimerCount(), 0);

  const triggerPayload = {
    assignmentId: seeded.a.assignmentId,
    taskDefinitionVersionId: seeded.a.tdVersionId,
    leaseId: seeded.a.leaseId,
    marketSessionId: seeded.a.sessionId,
    input: { materialCodes: ['MAT-1'] },
  };

  // 全部 8 条 /api/v1/dag/* 路由逐一断言 503 DAG_CONTROL_PLANE_DISABLED
  const r1 = await app.inject({ method: 'POST', url: '/api/v1/dag/triggers', headers: adminA, payload: triggerPayload });
  assert.equal(r1.statusCode, 503);
  assert.equal(r1.json().error.code, 'DAG_CONTROL_PLANE_DISABLED');

  const r2 = await app.inject({ method: 'GET', url: '/api/v1/dag/schedules', headers: adminA });
  assert.equal(r2.statusCode, 503);
  assert.equal(r2.json().error.code, 'DAG_CONTROL_PLANE_DISABLED');

  const r3 = await app.inject({
    method: 'POST',
    url: '/api/v1/dag/schedules',
    headers: adminA,
    payload: { ...triggerPayload, scheduleId: 'sched.off.1', intervalMs: 60_000, startTimer: false },
  });
  assert.equal(r3.statusCode, 503);
  assert.equal(r3.json().error.code, 'DAG_CONTROL_PLANE_DISABLED');

  const r4 = await app.inject({ method: 'POST', url: '/api/v1/dag/schedules/sched.off.1/pause', headers: adminA });
  assert.equal(r4.statusCode, 503);
  assert.equal(r4.json().error.code, 'DAG_CONTROL_PLANE_DISABLED');

  const r5 = await app.inject({ method: 'POST', url: '/api/v1/dag/schedules/sched.off.1/resume', headers: adminA });
  assert.equal(r5.statusCode, 503);
  assert.equal(r5.json().error.code, 'DAG_CONTROL_PLANE_DISABLED');

  const r6 = await app.inject({ method: 'POST', url: '/api/v1/dag/schedules/sched.off.1/fire', headers: adminA });
  assert.equal(r6.statusCode, 503);
  assert.equal(r6.json().error.code, 'DAG_CONTROL_PLANE_DISABLED');

  const r7Tenant = await app.inject({ method: 'POST', url: '/api/v1/dag/kill-switch', headers: adminA, payload: { action: 'engage' } });
  assert.equal(r7Tenant.statusCode, 503);
  assert.equal(r7Tenant.json().error.code, 'DAG_CONTROL_PLANE_DISABLED');

  const r7Global = await app.inject({ method: 'POST', url: '/api/v1/dag/kill-switch', headers: adminA, payload: { action: 'engage', scope: 'global' } });
  assert.equal(r7Global.statusCode, 503);
  assert.equal(r7Global.json().error.code, 'DAG_CONTROL_PLANE_DISABLED');

  const r8 = await app.inject({ method: 'GET', url: '/api/v1/dag/observability', headers: adminA });
  assert.equal(r8.statusCode, 503);
  assert.equal(r8.json().error.code, 'DAG_CONTROL_PLANE_DISABLED');

  const count = Number((await pool.query('SELECT count(*)::int AS n FROM task_run')).rows[0].n);
  assert.equal(count, 0);
});

test('E1 F4 & L0-2 & F10(2): 真实 PG 控制面触发落库 + 单次 authz_log 拒绝无双写 + fleet-v1 __dagPlan 拦截', async () => {
  envState.DAG_CONTROL_PLANE_ENABLED = 'true';
  envState.DAG_SCHEDULER_ENABLED = 'true';
  process.env.DAG_CONTROL_PLANE_ENABLED = 'true';

  const adminA = { 'x-user': 'u.admin.a', 'x-roles': 'admin', 'x-tenants': TENANT_A };

  // 1) 真实 PG ASSIGNMENT_NOT_FOUND 拒绝：严格 1 条 authz_log + 1 条观测事件（L0-2 零双写）
  const beforeAuthz = Number((await pool.query('SELECT count(*)::int AS n FROM authz_log')).rows[0].n);
  const missRes = await app.inject({
    method: 'POST',
    url: '/api/v1/dag/triggers',
    headers: adminA,
    payload: {
      assignmentId: 'asg.nonexistent.pg',
      taskDefinitionVersionId: seeded.a.tdVersionId,
      leaseId: seeded.a.leaseId,
      marketSessionId: seeded.a.sessionId,
      input: { materialCodes: ['MAT-MISS'] },
    },
  });
  assert.equal(missRes.statusCode, 404);
  assert.equal(missRes.json().error.code, 'ASSIGNMENT_NOT_FOUND');
  const afterAuthz = Number((await pool.query('SELECT count(*)::int AS n FROM authz_log')).rows[0].n);
  assert.equal(afterAuthz - beforeAuthz, 1, 'L0-2: real PG rejection must insert exactly 1 authz_log row');
  const snapAfterMiss = cpHandle.observability.snapshotForTenants([TENANT_A]);
  assert.equal(snapAfterMiss.metrics.triggers_total, 1);
  assert.equal(snapAfterMiss.metrics.triggers_rejected, 1);
  assert.equal(snapAfterMiss.recentEvents.length, 1);

  // 2) 真实 PG 成功触发 + 幂等去重 + GET /api/v1/task-runs 返回可信冻结信封与 trigger_source
  const trigRes = await app.inject({
    method: 'POST',
    url: '/api/v1/dag/triggers',
    headers: { ...adminA, 'idempotency-key': 'idem.pg.e1.001' },
    payload: {
      assignmentId: seeded.a.assignmentId,
      taskDefinitionVersionId: seeded.a.tdVersionId,
      leaseId: seeded.a.leaseId,
      marketSessionId: seeded.a.sessionId,
      input: { materialCodes: ['MAT-PG-1'] },
    },
  });
  assert.equal(trigRes.statusCode, 200, `trigger failed: ${trigRes.body}`);
  const trigBody = trigRes.json();
  assert.equal(trigBody.ok, true);
  assert.equal(trigBody.deduplicated, false);
  assert.equal(trigBody.status, 'DISPATCHING');
  assert.equal(trigBody.taskDefinitionId, 'td.cp.inv.a');

  const taskRow = (await pool.query('SELECT id, status, session_id, task_definition_version_id FROM task_run WHERE id=$1', [trigBody.taskRunId])).rows[0];
  assert.ok(taskRow);
  assert.equal(taskRow.status, 'DISPATCHING');
  assert.equal(taskRow.session_id, seeded.a.sessionId);

  const bindingRow = (await pool.query('SELECT lease_id, status FROM task_run_lease_binding WHERE task_run_id=$1', [trigBody.taskRunId])).rows[0];
  assert.ok(bindingRow);
  assert.equal(bindingRow.lease_id, seeded.a.leaseId);
  assert.equal(bindingRow.status, 'ACTIVE');

  // 重复同一 Idempotency-Key 不产生新行
  const dupRes = await app.inject({
    method: 'POST',
    url: '/api/v1/dag/triggers',
    headers: { ...adminA, 'idempotency-key': 'idem.pg.e1.001' },
    payload: {
      assignmentId: seeded.a.assignmentId,
      taskDefinitionVersionId: seeded.a.tdVersionId,
      leaseId: seeded.a.leaseId,
      marketSessionId: seeded.a.sessionId,
      input: { materialCodes: ['MAT-PG-1'] },
    },
  });
  assert.equal(dupRes.statusCode, 200);
  assert.equal(dupRes.json().deduplicated, true);
  assert.equal(dupRes.json().taskRunId, trigBody.taskRunId);

  // GET /api/v1/task-runs 附带只读 dag_trigger_meta 与 verified task_spec
  const listed = await app.inject({
    method: 'GET',
    url: `/api/v1/task-runs?assignmentId=${encodeURIComponent(seeded.a.assignmentId)}&status=DISPATCHING`,
    headers: { 'x-node': seeded.a.nodeId },
  });
  assert.equal(listed.statusCode, 200);
  const found = listed.json().items.find((i) => i.id === trigBody.taskRunId);
  assert.ok(found);
  assert.equal(found.frozen_task_spec_verified, true);
  assert.equal(found.dag_trigger_meta.trigger_source, 'control_manual');

  // 3) F10(2)：fleet-v1 POST /api/v1/task-runs 在 DAG_CONTROL_PLANE_ENABLED=true 时拒绝 input.__dagPlan 并写 authz_log
  const beforeInj = Number((await pool.query('SELECT count(*)::int AS n FROM authz_log')).rows[0].n);
  const injRes = await app.inject({
    method: 'POST',
    url: '/api/v1/task-runs',
    headers: adminA,
    payload: {
      assignmentId: seeded.a.assignmentId,
      taskDefinitionVersionId: seeded.a.tdVersionId,
      leaseId: seeded.a.leaseId,
      marketSessionId: seeded.a.sessionId,
      input: { materialCodes: ['MAT-X'], __dagPlan: makeInventoryDagPlan() },
    },
  });
  assert.equal(injRes.statusCode, 400);
  assert.equal(injRes.json().error.code, 'DAG_INPUT_DAGPLAN_FORBIDDEN');
  const afterInj = Number((await pool.query('SELECT count(*)::int AS n FROM authz_log')).rows[0].n);
  assert.equal(afterInj - beforeInj, 1);
});

test('E1 F4 & L0-1 & F6: 真实 PG 定时触发去重 + Observability SQL 聚合 + 逐租户 PDP 过滤 + 租户/全局 Kill-Switch 隔离', async () => {
  envState.DAG_CONTROL_PLANE_ENABLED = 'true';
  envState.DAG_SCHEDULER_ENABLED = 'true';
  const adminA = { 'x-user': 'u.admin.a', 'x-roles': 'admin', 'x-tenants': TENANT_A };
  const adminB = { 'x-user': 'u.admin.b', 'x-roles': 'admin', 'x-tenants': TENANT_B };
  const opA = { 'x-user': 'u.op.a', 'x-roles': 'op-a', 'x-tenants': TENANT_A };
  const multiOp = { 'x-user': 'u.multi', 'x-roles': 'multi-op', 'x-tenants': `${TENANT_A},${TENANT_B}` };

  // 1) 为租户 A 和租户 B 各注册 1 个确定性调度并真实触发租户 A 调度（+ 同桶去重）
  const regA = await app.inject({
    method: 'POST',
    url: '/api/v1/dag/schedules',
    headers: adminA,
    payload: {
      scheduleId: 'sched.pg.a',
      assignmentId: seeded.a.assignmentId,
      taskDefinitionVersionId: seeded.a.tdVersionId,
      leaseId: seeded.a.leaseId,
      marketSessionId: seeded.a.sessionId,
      intervalMs: 60_000,
      input: { materialCodes: ['MAT-SCHED-A'] },
      startTimer: false,
    },
  });
  assert.equal(regA.statusCode, 200);
  const regB = await app.inject({
    method: 'POST',
    url: '/api/v1/dag/schedules',
    headers: adminB,
    payload: {
      scheduleId: 'sched.pg.b',
      assignmentId: seeded.b.assignmentId,
      taskDefinitionVersionId: seeded.b.tdVersionId,
      leaseId: seeded.b.leaseId,
      marketSessionId: seeded.b.sessionId,
      intervalMs: 60_000,
      input: { materialCodes: ['MAT-SCHED-B'] },
      startTimer: false,
    },
  });
  assert.equal(regB.statusCode, 200);

  const fire1 = await app.inject({ method: 'POST', url: '/api/v1/dag/schedules/sched.pg.a/fire', headers: adminA });
  assert.equal(fire1.statusCode, 200);
  assert.equal(fire1.json().fired, true);
  const schedRunId = fire1.json().result.taskRunId;
  const schedRow = (await pool.query('SELECT status FROM task_run WHERE id=$1', [schedRunId])).rows[0];
  assert.equal(schedRow.status, 'DISPATCHING');

  const fireDup = await app.inject({ method: 'POST', url: '/api/v1/dag/schedules/sched.pg.a/fire', headers: adminA });
  assert.equal(fireDup.statusCode, 200);
  assert.equal(fireDup.json().deduplicated, true);

  // 2) 写入真实 PG flt_resource_tool_event（租户 A 1 条 SUCCESS，租户 B 1 条 FAILED），验证 Observability SQL 聚合与 F6 逐租户 PDP 过滤
  await pool.query(
    `INSERT INTO flt_resource_tool_event
       (event_id,schema_version,tenant_id,node_id,runtime_instance_id,task_run_id,session_id,tool_call_id,tool_id,
        runtime_tool_name,execution_mode,phase,result_code,sequence,prev_event_hash,args_hash,result_hash,reported_via,occurred_at,raw)
     VALUES
       ('tev.cp.a.1','eaagp.resource-tool-event/v1',$1,$2,$3,$4,$5,'c1','erp.query_inventory_availability','mcp__erp__q','DAG_DETERMINISTIC','FINISHED','SUCCESS',1,NULL,NULL,$6,'REALTIME',now(),'{}'::jsonb),
       ('tev.cp.b.1','eaagp.resource-tool-event/v1',$7,$8,$9,NULL,$10,'c1','erp.query_inventory_availability','mcp__erp__q','DAG_DETERMINISTIC','FINISHED','FAILED',1,NULL,NULL,$6,'REALTIME',now(),'{}'::jsonb)`,
    [TENANT_A, seeded.a.nodeId, seeded.a.instanceId, schedRunId, seeded.a.sessionId, D('7'), TENANT_B, seeded.b.nodeId, seeded.b.instanceId, seeded.b.sessionId],
  );

  // F6：multi-op 属于 [A, B]，但 DB policy 仅允许 A → 两个 GET 均只返回 A 的数据（0 租户 B 泄漏）
  const multiSched = await app.inject({ method: 'GET', url: '/api/v1/dag/schedules', headers: multiOp });
  assert.equal(multiSched.statusCode, 200);
  assert.deepEqual(multiSched.json().items.map((i) => i.scheduleId), ['sched.pg.a']);

  const multiObs = await app.inject({ method: 'GET', url: '/api/v1/dag/observability', headers: multiOp });
  assert.equal(multiObs.statusCode, 200);
  const obsData = multiObs.json();
  assert.deepEqual(obsData.permittedTenants, [TENANT_A]);
  assert.equal(obsData.pool.pool_slots_active, 2); // 1 manual + 1 scheduled in TENANT_A
  assert.equal(obsData.toolEvents.total, 1);
  assert.equal(obsData.toolEvents.succeeded, 1);
  assert.equal(obsData.toolEvents.failed, 0); // TENANT_B's FAILED event must NOT appear!

  // 3) L0-1 真实 PG Kill-Switch 隔离：
  // 3a) 非 admin（op-a，有 PDP run.task.control）请求 scope='global' → 403
  const deniedGlobal = await app.inject({
    method: 'POST',
    url: '/api/v1/dag/kill-switch',
    headers: opA,
    payload: { action: 'engage', scope: 'global' },
  });
  assert.equal(deniedGlobal.statusCode, 403);

  // 3b) op-a 仅对本租户 A 开启 Kill-Switch → 暂停租户 A schedule，阻断租户 A trigger，但租户 B trigger 仍 200 落库！
  const tenantAKs = await app.inject({
    method: 'POST',
    url: '/api/v1/dag/kill-switch',
    headers: opA,
    payload: { action: 'engage' },
  });
  assert.equal(tenantAKs.statusCode, 200);
  assert.equal(tenantAKs.json().scope, 'tenant');
  assert.equal(tenantAKs.json().pausedSchedules, 1);

  const blockedA = await app.inject({
    method: 'POST',
    url: '/api/v1/dag/triggers',
    headers: opA,
    payload: {
      assignmentId: seeded.a.assignmentId,
      taskDefinitionVersionId: seeded.a.tdVersionId,
      leaseId: seeded.a.leaseId,
      marketSessionId: seeded.a.sessionId,
      input: { materialCodes: ['MAT-BLOCKED'] },
    },
  });
  assert.equal(blockedA.statusCode, 503);

  const okB = await app.inject({
    method: 'POST',
    url: '/api/v1/dag/triggers',
    headers: adminB,
    payload: {
      assignmentId: seeded.b.assignmentId,
      taskDefinitionVersionId: seeded.b.tdVersionId,
      leaseId: seeded.b.leaseId,
      marketSessionId: seeded.b.sessionId,
      input: { materialCodes: ['MAT-B-OK'] },
    },
  });
  assert.equal(okB.statusCode, 200, `Tenant B must remain unaffected by Tenant A kill-switch: ${okB.body}`);

  // 3c) platform-admin 开启全局 Kill-Switch → 暂停剩余全部租户并阻断租户 B
  const globalKs = await app.inject({
    method: 'POST',
    url: '/api/v1/dag/kill-switch',
    headers: adminA,
    payload: { action: 'engage', scope: 'global', reason: 'pg-e1-global' },
  });
  assert.equal(globalKs.statusCode, 200);
  assert.equal(globalKs.json().scope, 'global');
  assert.equal(globalKs.json().pausedSchedules, 1); // sched.pg.b (sched.pg.a was already paused)

  const blockedB = await app.inject({
    method: 'POST',
    url: '/api/v1/dag/triggers',
    headers: adminB,
    payload: {
      assignmentId: seeded.b.assignmentId,
      taskDefinitionVersionId: seeded.b.tdVersionId,
      leaseId: seeded.b.leaseId,
      marketSessionId: seeded.b.sessionId,
      input: { materialCodes: ['MAT-B-BLOCKED'] },
    },
  });
  assert.equal(blockedB.statusCode, 503);
});

test('E1 O5: 真实 PG 过期 Lease 与撤权 Grant 负向校验（确定性 409 拒绝 + 精确单条 authz_log + 零新 task_run）', async () => {
  envState.DAG_CONTROL_PLANE_ENABLED = 'true';
  envState.DAG_SCHEDULER_ENABLED = 'true';
  cpHandle.killSwitch.disengageGlobal();
  cpHandle.killSwitch.disengageTenant(TENANT_A);
  cpHandle.killSwitch.disengageTenant(TENANT_B);

  const adminA = { 'x-user': 'u.admin.a', 'x-roles': 'admin', 'x-tenants': TENANT_A };
  const adminB = { 'x-user': 'u.admin.b', 'x-roles': 'admin', 'x-tenants': TENANT_B };

  // 1) 真实 PG 过期 Lease（保持 status='ACTIVE' 但更新 expires_at <= now()）→ 确定性 409 LEASE_EXPIRED + 精确 1 条 authz_log + 0 新 task_run
  await pool.query(
    `UPDATE market_lease SET expires_at = now() - interval '5 minutes' WHERE lease_id = $1`,
    [seeded.a.leaseId],
  );

  const beforeExpAuthz = Number((await pool.query('SELECT count(*)::int AS n FROM authz_log')).rows[0].n);
  const beforeExpRuns = Number((await pool.query('SELECT count(*)::int AS n FROM task_run')).rows[0].n);
  const expRes = await app.inject({
    method: 'POST',
    url: '/api/v1/dag/triggers',
    headers: adminA,
    payload: {
      assignmentId: seeded.a.assignmentId,
      taskDefinitionVersionId: seeded.a.tdVersionId,
      leaseId: seeded.a.leaseId,
      marketSessionId: seeded.a.sessionId,
      input: { materialCodes: ['MAT-EXP-LEASE'] },
    },
  });
  assert.equal(expRes.statusCode, 409, `expected 409 LEASE_EXPIRED, got ${expRes.statusCode}: ${expRes.body}`);
  assert.equal(expRes.json().error.code, 'LEASE_EXPIRED');
  const afterExpAuthz = Number((await pool.query('SELECT count(*)::int AS n FROM authz_log')).rows[0].n);
  const afterExpRuns = Number((await pool.query('SELECT count(*)::int AS n FROM task_run')).rows[0].n);
  assert.equal(afterExpAuthz - beforeExpAuthz, 1, 'O5: real PG expired lease must insert exactly 1 authz_log row');
  assert.equal(afterExpRuns, beforeExpRuns, 'O5: real PG expired lease must not insert any new task_run');

  // 2) 真实 PG 撤权 Grant（market_grant.status='REVOKED'）→ 确定性 409 ASSIGNMENT_GRANT_REVOKED + 精确 1 条 authz_log + 0 新 task_run + Assignment 置 draining
  const revoked = await revokeGrantFixture(pool, {
    tenantId: TENANT_B,
    grantId: seeded.b.grantId,
    reason: 'e1 o5 grant revoke test',
    actor: 'c.e1.o5',
  });
  assert.equal(revoked?.status, 'REVOKED');

  const beforeRevAuthz = Number((await pool.query('SELECT count(*)::int AS n FROM authz_log')).rows[0].n);
  const beforeRevRuns = Number((await pool.query('SELECT count(*)::int AS n FROM task_run')).rows[0].n);
  const revRes = await app.inject({
    method: 'POST',
    url: '/api/v1/dag/triggers',
    headers: adminB,
    payload: {
      assignmentId: seeded.b.assignmentId,
      taskDefinitionVersionId: seeded.b.tdVersionId,
      leaseId: seeded.b.leaseId,
      marketSessionId: seeded.b.sessionId,
      input: { materialCodes: ['MAT-REV-GRANT'] },
    },
  });
  assert.equal(revRes.statusCode, 409, `expected 409 ASSIGNMENT_GRANT_REVOKED, got ${revRes.statusCode}: ${revRes.body}`);
  assert.equal(revRes.json().error.code, 'ASSIGNMENT_GRANT_REVOKED');
  const afterRevAuthz = Number((await pool.query('SELECT count(*)::int AS n FROM authz_log')).rows[0].n);
  const afterRevRuns = Number((await pool.query('SELECT count(*)::int AS n FROM task_run')).rows[0].n);
  assert.equal(afterRevAuthz - beforeRevAuthz, 1, 'O5: real PG revoked grant must insert exactly 1 authz_log row');
  assert.equal(afterRevRuns, beforeRevRuns, 'O5: real PG revoked grant must not insert any new task_run');

  const asgRow = (await pool.query('SELECT state FROM runtime_assignments WHERE id=$1', [seeded.b.assignmentId])).rows[0];
  assert.equal(asgRow?.state, 'draining', 'O5: revoked grant must drain the real PG runtime_assignment');
});
