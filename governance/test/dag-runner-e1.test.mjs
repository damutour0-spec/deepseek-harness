// PR-A Phase 1 MVP 真实 E1 端到端集成测试（真实 embedded-postgres 全量迁移 + 真实 Fastify HTTP 服务 +
// 真实 Ed25519 RIT + 真实 Session/Lease/Generation + 真实 node-agent executeTask/dag-router/transportRequest/WAL）。
//
// 真实性边界（严格按 AGENTS.md 与 Owner item 289 披露）：
// - 真实隔离 PostgreSQL（embedded-postgres 全迁移 v0..v82，可选 DAG_RUNNER_E1_PG_URL 覆盖）+
//   真实 Fastify TCP HTTP 监听（127.0.0.1:0）+ 真实 node-agent/transport.mjs HTTP 传输 +
//   进程内 Ed25519 测试密钥 + mock ERP/QMS adapter（不连真实 Oracle/MySQL/生产/宿主机 10.0.6.185）；
// - 不代表生产验收、M4 PASS、生产准入、D1 或真实商用 LLM 验收；OD-04 触发编排归 Phase 2（P2-02 NOT RUN）。
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { after, before } from 'node:test';
import Fastify from 'fastify';
import { Client, Pool } from 'pg';

import { bootEmbeddedPostgres, embeddedDataDir, freePort } from './embedded-pg-lifecycle.mjs';
import { insertGrantRow } from './gapc-p0-05-fixture.mjs';
import { seedAssembledTaskDefinitionFixture } from './task-definition-fixture.mjs';
import { digestContent } from '../src/compiler.ts';
import { registerFleetV1 } from '../src/fleet-v1.ts';
import { registerFltToolEvents } from '../src/flt-tool-events.ts';
import { registerGateway } from '../src/gateway.ts';
import { createDbErpAuditSink } from '../src/integrations/erp-audit.ts';
import { ERP_TOOL_ACTION } from '../src/integrations/erp-decisions.ts';
import { ERP_MOCK_FIXTURE_IDS } from '../src/integrations/erp-fixtures.ts';
import { ERP_MCP_HTTP_PATH, createErpMcpRuntime, registerErpMcpRoutes } from '../src/integrations/erp-mcp-http.ts';
import { QMS_MCP_HTTP_PATH, createQmsMcpRuntime, registerQmsMcpRoutes } from '../src/integrations/qms-mcp-http.ts';
import {
  QMS_PERMISSION_REF,
  QMS_TOOL_ID,
  QMS_TOOL_NAME,
  buildQmsToolV2Content,
  createMockQmsAdapter,
} from '../src/integrations/qms-tool-adapter.ts';
import {
  RUNTIME_IDENTITY_GATEWAY_AUDIENCE,
  RUNTIME_IDENTITY_RESOLVE_AUDIENCE,
  issueRuntimeIdentity,
} from '../src/runtime-identity/index.ts';
import { DAG_ERROR_CODES, DAG_PLAN_SCHEMA_VERSION } from '../../node-agent/dag-schema.mjs';
import { resolveDagRoute } from '../../node-agent/dag-router.mjs';
import { executeDagTask } from '../../node-agent/dag-runner.mjs';
import { createToolEventReporter } from '../../node-agent/tool-events.mjs';
import { transportRequest } from '../../node-agent/transport.mjs';
import {
  cancellation,
  clearTaskStopFlag,
  dagKillSwitch,
  setTaskStopFlag,
  stopFlagPath,
  taskExecution,
} from '../../node-agent/node-agent.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB_USER = 'mfg';
const DB_PASS = 'mfg';
const TENANT = 'tenant-dag-e1';
const NODE_ID = 'node-dag-e1';
const INSTANCE_ID = 'dsh-dag-e1';
const ROLE_ID = 'role.dag.e1';
const ASSIGNMENT_ID = 'asg.dag.e1';
const GRANT_ID = 'agr.dag.e1.001';
const DELEGATED_BY = 'u.dag.e1.owner';
const ORG_POSITION = 'pos.dag.e1.ops';

const QMS_TOOL_CONTENT = buildQmsToolV2Content();
const QMS_TOOL_DIGEST = digestContent(QMS_TOOL_CONTENT);
const QMS_TOOL_VERSION = '1.0.1';
const QMS_TOOL_VERSION_ID = `${QMS_TOOL_ID}@${QMS_TOOL_VERSION}`;

const D = (c) => `sha256:${c.repeat(64)}`;
const KEY = generateKeyPairSync('ed25519');
const PRIVATE_PEM = KEY.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

const ENV_KEYS = [
  'AUTH_DISABLED',
  'NODE_ENV',
  'ERP_ADAPTER_MODE',
  'LEASE_ENFORCEMENT',
  'RUNTIME_IDENTITY_PRIVATE_KEY',
  'RUNTIME_IDENTITY_KEY_PURPOSE',
  'RUNTIME_IDENTITY_MODE',
  'RUNTIME_IDENTITY_LEGACY_JWT',
];
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

let epg = null;
let pool = null;
let app = null;
let baseUrl = '';
let sessionSeq = 0;
let runSeq = 0;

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

function makeErpTwoStepPlan() {
  return {
    schemaVersion: DAG_PLAN_SCHEMA_VERSION,
    dagId: 'mfg.e1.erp-two-step',
    dagVersion: '1.0.0',
    executionMode: 'DAG_DETERMINISTIC',
    fallbackPolicy: 'FAIL_CLOSED',
    budgets: { timeoutMs: 15000, maxStepConcurrency: 1, maxRemoteCalls: 4 },
    steps: [
      {
        stepId: 'wo_1',
        nodeType: 'MCP_TOOL_CALL',
        dependsOn: [],
        timeoutMs: 8000,
        mcpTool: { server: 'erp', tool: 'erp.query_work_order', accessMode: 'READ_ONLY', arguments: { workOrderNo: { $ref: 'input.workOrderNo' } } },
      },
      {
        stepId: 'wo_2',
        nodeType: 'MCP_TOOL_CALL',
        dependsOn: ['wo_1'],
        timeoutMs: 8000,
        mcpTool: { server: 'erp', tool: 'erp.query_work_order', accessMode: 'READ_ONLY', arguments: { workOrderNo: { $ref: 'input.workOrderNo' } } },
      },
    ],
    outputBinding: { sourceStepId: 'wo_2' },
  };
}

function makeScanKittingQmsPlan() {
  return {
    schemaVersion: DAG_PLAN_SCHEMA_VERSION,
    dagId: 'mfg.station.scan-kitting-and-qms-rework',
    dagVersion: '1.0.0',
    executionMode: 'DAG_DETERMINISTIC',
    fallbackPolicy: 'FAIL_CLOSED',
    budgets: { timeoutMs: 15000, maxStepConcurrency: 3, maxRemoteCalls: 6 },
    steps: [
      {
        stepId: 'erp_wo',
        nodeType: 'MCP_TOOL_CALL',
        dependsOn: [],
        timeoutMs: 8000,
        mcpTool: { server: 'erp', tool: 'erp.query_work_order', accessMode: 'READ_ONLY', arguments: { workOrderNo: { $ref: 'input.workOrderNo' } } },
      },
      {
        stepId: 'erp_materials',
        nodeType: 'MCP_TOOL_CALL',
        dependsOn: [],
        timeoutMs: 8000,
        mcpTool: { server: 'erp', tool: 'erp.query_work_order_materials', accessMode: 'READ_ONLY', arguments: { workOrderNo: { $ref: 'input.workOrderNo' } } },
      },
      {
        stepId: 'qms_rework',
        nodeType: 'MCP_TOOL_CALL',
        dependsOn: [],
        timeoutMs: 8000,
        mcpTool: { server: 'qms', tool: 'qms.search_quality_records', accessMode: 'READ_ONLY', arguments: { productNo: { $ref: 'input.productNo' } } },
      },
      {
        stepId: 'merge_station_view',
        nodeType: 'BUILTIN_TRANSFORM',
        dependsOn: ['erp_wo', 'erp_materials', 'qms_rework'],
        timeoutMs: 500,
        transform: {
          operator: 'json.merge',
          inputs: {
            workOrder: { $ref: 'steps.erp_wo.output' },
            materials: { $ref: 'steps.erp_materials.output' },
            qualityRecords: { $ref: 'steps.qms_rework.output' },
          },
        },
      },
    ],
    outputBinding: { sourceStepId: 'merge_station_view' },
  };
}

function makeQmsTwoStepPlan() {
  return {
    schemaVersion: DAG_PLAN_SCHEMA_VERSION,
    dagId: 'mfg.e1.qms-two-step',
    dagVersion: '1.0.0',
    executionMode: 'DAG_DETERMINISTIC',
    fallbackPolicy: 'FAIL_CLOSED',
    budgets: { timeoutMs: 15000, maxStepConcurrency: 1, maxRemoteCalls: 4 },
    steps: [
      {
        stepId: 'qms_1',
        nodeType: 'MCP_TOOL_CALL',
        dependsOn: [],
        timeoutMs: 8000,
        mcpTool: { server: 'qms', tool: 'qms.search_quality_records', accessMode: 'READ_ONLY', arguments: { productNo: { $ref: 'input.productNo' } } },
      },
      {
        stepId: 'qms_2',
        nodeType: 'MCP_TOOL_CALL',
        dependsOn: ['qms_1'],
        timeoutMs: 8000,
        mcpTool: { server: 'qms', tool: 'qms.search_quality_records', accessMode: 'READ_ONLY', arguments: { productNo: { $ref: 'input.productNo' } } },
      },
    ],
    outputBinding: { sourceStepId: 'qms_2' },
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

async function createSessionAndLease(client, {
  grantId = GRANT_ID,
  leaseStatus = 'ACTIVE',
  generation = 1,
  expiresAt = new Date(Date.now() + 10 * 60_000),
} = {}) {
  sessionSeq += 1;
  const sessionId = `ses.dag.e1.${sessionSeq}`;
  const leaseId = `lease.dag.e1.${sessionSeq}`;
  const manifestId = `sman.dag.e1.${sessionSeq}`;
  const qmsEntry = {
    type: 'TOOL',
    ref: QMS_TOOL_ID,
    version: QMS_TOOL_VERSION,
    digest: QMS_TOOL_DIGEST,
    delivery: 'GATEWAY',
    mandatory: true,
    metadata: { runtimeToolName: QMS_TOOL_NAME, namespace: 'qms', executionMode: 'gateway', riskClass: 'READ' },
  };
  const manifest = {
    schemaVersion: 'eaagp.session-manifest/v1',
    sessionManifestId: manifestId,
    sessionId,
    tenantId: TENANT,
    principal: { userId: DELEGATED_BY, orgPositionIds: [ORG_POSITION], subjectType: 'ORG_POSITION' },
    resource: { resourceId: INSTANCE_ID },
    entries: [qmsEntry],
    authorization: {
      grantId,
      allowedCapabilities: {
        skills: [],
        tools: [
          'erp.query_work_order',
          'erp.query_work_order_materials',
          'erp.query_inventory_availability',
          'eaagp.check_kitting',
          QMS_TOOL_VERSION_ID,
        ],
        contexts: [],
        dataScopes: ['ERP-READ', 'qms.quality.read'],
      },
    },
    revocationEpoch: 1,
  };
  const manifestDigest = digestContent(manifest);

  await client.query(
    `INSERT INTO market_session
       (session_id,tenant_id,status,principal_user_id,org_position_id,listing_id,grant_id,release_id,
        release_manifest_id,release_manifest_digest,resolved_version,runtime_requirements,resource_id,
        resource_tenant_id,attestation_digest,purpose,idempotency_key,create_request_digest,
        session_manifest_id,manifest_digest,lease_id,revocation_epoch)
     VALUES ($1,$2,'READY',$3,$4,NULL,$5,'rel.dag.e1','rm.dag.e1',$6,'{}'::jsonb,'{}'::jsonb,
        $7,$2,$8,'PR-A E1 test',$9,$10,$11,$12,$13,1)`,
    [
      sessionId, TENANT, DELEGATED_BY, ORG_POSITION, grantId, D('4'),
      INSTANCE_ID, D('5'), `idem.${sessionId}`, D('6'), manifestId, manifestDigest, leaseId,
    ],
  );
  await client.query(
    `INSERT INTO market_session_manifest
       (session_manifest_id,tenant_id,session_id,digest,schema_version,status,manifest,signing_key_id,issued_at)
     VALUES ($1,$2,$3,$4,'eaagp.session-manifest/v1','ACTIVE',$5::jsonb,'key.dag.e1',now())`,
    [manifestId, TENANT, sessionId, manifestDigest, JSON.stringify(manifest)],
  );
  await client.query(
    `INSERT INTO market_lease
       (lease_id,tenant_id,session_id,session_manifest_digest,resource_id,sequence,nonce,status,
        revocation_epoch,ttl_seconds,issued_at,expires_at,renew_after,signing_key_id,lease,lease_generation)
     VALUES ($1,$2,$3,$4,$5,1,$6,$7,1,300,now(),$8,now(),'key.dag.e1',$9::jsonb,$10)`,
    [
      leaseId, TENANT, sessionId, manifestDigest, INSTANCE_ID, `nonce.${sessionId}`, leaseStatus,
      expiresAt, JSON.stringify({ schemaVersion: 'eaagp.session-lease/v1', leaseId, sessionManifestDigest: manifestDigest, status: leaseStatus, sequence: 1 }),
      generation,
    ],
  );
  return { sessionId, leaseId, manifestId, manifestDigest, generation };
}

async function seedDatabase(client) {
  await client.query(
    `INSERT INTO node (id, name, tenant_id, status, enrollment_status, revocation_epoch)
     VALUES ($1,$1,$2,'registered','enrolled',1)`,
    [NODE_ID, TENANT],
  );
  await client.query(
    `INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks)
     VALUES ($1,$2,'ready',true)`,
    [INSTANCE_ID, NODE_ID],
  );
  await client.query(
    `INSERT INTO role_definition (id, name, tenant_id, status)
     VALUES ($1,'dag-e1-role',$2,'active')`,
    [ROLE_ID, TENANT],
  );
  await client.query(
    `INSERT INTO role_package (id, role_id, version_label, assets, policies)
     VALUES ('rp.dag.e1',$1,'1.0.0','{}'::jsonb,'{}'::jsonb)`,
    [ROLE_ID],
  );
  await client.query(
    `INSERT INTO build_artifact (id, role_package_id, runtime_type, runtime_version, content_digest)
     VALUES ('ba.dag.e1','rp.dag.e1','dsh','0.2.2-rc.1',$1)`,
    [D('a')],
  );
  await client.query(
    `INSERT INTO package_release (id, artifact_id, content_digest, status)
     VALUES ('rel.dag.e1','ba.dag.e1',$1,'APPROVED')`,
    [D('a')],
  );
  await client.query(
    `INSERT INTO runtime_assignments
       (id, runtime_instance_id, role_id, desired_release_id, observed_artifact_id, observed_digest, state, accept_new_tasks, observed_accept_new_tasks,
        grant_id, grant_revision_at_create, grant_epoch_at_create, release_id, release_content_digest, tenant_id,
        subject_type, subject_id, subject_digest, scope_digest, observed_grant_status, observed_grant_epoch)
     VALUES ($1,$2,$3,'rel.dag.e1','ba.dag.e1',$4,'ready',true,true,
        $5,1,1,'rel.dag.e1',$4,$6,
        'ORG_POSITION',$7,$8,$9,'ACTIVE',1)`,
    [ASSIGNMENT_ID, INSTANCE_ID, ROLE_ID, D('a'), GRANT_ID, TENANT, ORG_POSITION, D('9'), D('8')],
  );
  await insertGrantRow(client, {
    grant_id: GRANT_ID,
    tenant_id: TENANT,
    status: 'ACTIVE',
    subject_json: { type: 'ORG_POSITION', orgPositionIds: [ORG_POSITION] },
    subject_digest: D('9'),
    role_package_id: 'rp.dag.e1',
    package_digest: D('e'),
    release_id: 'rel.dag.e1',
    release_content_digest: D('a'),
    allowed_capabilities: { skills: [], tools: [QMS_TOOL_VERSION_ID], contexts: [], dataScopes: ['ERP-READ', 'qms.quality.read'] },
    capability_digest: D('5'),
  });

  // QMS Tool 资产定义与冻结版本（v1.0.1）
  await client.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code)
     VALUES ($1,'Tool','QMS quality search','u.owner',$2,'active','tool','tool')
     ON CONFLICT (id) DO NOTHING`,
    [QMS_TOOL_ID, TENANT],
  );
  await client.query(
    `INSERT INTO asset_version
       (id, asset_id, version, content_digest, compiled_digest, schema, deps, acl, eval_status, created_by, status, lifecycle_state, approval_id, asset_type_code, type_schema_version)
     VALUES ($1,$2,$3,$4,$4,$5::jsonb,'[]','{}','passed','u.owner','ACTIVE','PUBLISHED','apr.qms.e1','tool','eaagp.tool/v2')
     ON CONFLICT (id) DO NOTHING`,
    [QMS_TOOL_VERSION_ID, QMS_TOOL_ID, QMS_TOOL_VERSION, QMS_TOOL_DIGEST, JSON.stringify(QMS_TOOL_CONTENT)],
  );

  // PDP 策略：允许运行身份 node-dag-e1 调用 ERP/QMS 只读工具
  await client.query(
    `INSERT INTO policy (subject, resource, action, data_scope, effect)
     VALUES
       ($1, 'erp-tool:*', $2, NULL, 'allow'),
       ($1, 'qms-tool:*', $3, NULL, 'allow')`,
    [`runtime:node:${NODE_ID}`, ERP_TOOL_ACTION, QMS_PERMISSION_REF],
  );
}

async function nodeApi(path, method = 'GET', body = undefined) {
  const res = await transportRequest(`${baseUrl}/api/v1${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-node': NODE_ID },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, {});
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(`${res.status} ${text.slice(0, 200)}`);
    err.status = res.status;
    err.body = text;
    throw err;
  }
  return text ? JSON.parse(text) : null;
}

async function adminApi(path, method = 'GET', body = undefined) {
  const res = await transportRequest(`${baseUrl}/api/v1${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-admin': 'u.admin' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, {});
  const text = await res.text();
  return { ok: res.ok, status: res.status, body: text ? JSON.parse(text) : null };
}

async function createDispatchedTaskRun({ taskDefinitionVersionId, session, input }) {
  runSeq += 1;
  const created = await adminApi('/task-runs', 'POST', {
    id: `run.dag.e1.${runSeq}`,
    assignmentId: ASSIGNMENT_ID,
    taskDefinitionVersionId,
    input,
    leaseId: session.leaseId,
    marketSessionId: session.sessionId,
  });
  assert.equal(created.status, 200, `POST /task-runs failed: ${JSON.stringify(created.body)}`);
  const taskId = created.body.id;
  await pool.query(`UPDATE task_run SET status='DISPATCHING' WHERE id=$1`, [taskId]);
  const listed = await nodeApi(`/task-runs?assignmentId=${encodeURIComponent(ASSIGNMENT_ID)}&status=DISPATCHING`);
  const task = (listed.items ?? []).find((item) => item.id === taskId);
  assert.ok(task, `GET /api/v1/task-runs did not return ${taskId}`);
  return task;
}

async function issueNodeRit({
  audience = RUNTIME_IDENTITY_GATEWAY_AUDIENCE,
  requestedScope = ['erp.tool.invoke', 'qms.tool.invoke'],
} = {}) {
  const issued = await issueRuntimeIdentity(pool, {
    kind: 'node',
    nodeId: NODE_ID,
    resourceId: INSTANCE_ID,
    requestedScope,
    audience,
    ttlSeconds: 300,
    env: process.env,
  });
  return issued.token;
}

function assertSixFieldRuntimeActor(actor, { sessionId, taskId, grantId = GRANT_ID }) {
  assert.ok(actor, 'runtimeActor must be present');
  assert.equal(actor.runtimeIdentity, `runtime:node:${NODE_ID}`);
  assert.equal(actor.tenantId, TENANT);
  assert.equal(actor.sessionId, sessionId);
  assert.equal(actor.taskId, taskId);
  assert.equal(actor.grantId, grantId);
  assert.equal(actor.delegatedBy, DELEGATED_BY);
}

before(async () => {
  process.env.AUTH_DISABLED = 'false';
  process.env.NODE_ENV = 'test';
  process.env.ERP_ADAPTER_MODE = 'mock';
  process.env.LEASE_ENFORCEMENT = 'enforce';
  process.env.RUNTIME_IDENTITY_PRIVATE_KEY = PRIVATE_PEM;
  process.env.RUNTIME_IDENTITY_KEY_PURPOSE = 'runtime-identity';
  process.env.RUNTIME_IDENTITY_MODE = 'enforce';
  process.env.RUNTIME_IDENTITY_LEGACY_JWT = 'deny';

  if (process.env.DAG_RUNNER_E1_PG_URL) {
    const client = new Client({ connectionString: process.env.DAG_RUNNER_E1_PG_URL });
    await client.connect();
    await runMigrations(client);
    await seedDatabase(client);
    await client.end();
    pool = new Pool({ connectionString: process.env.DAG_RUNNER_E1_PG_URL, max: 6 });
  } else {
    const port = await freePort();
    const database = `mfg_dag_e1_${randomUUID().slice(0, 8)}`;
    const pgDir = process.env.DAG_RUNNER_E1_PGDATA_DIR || embeddedDataDir(HERE, 'dag-runner-e1');
    epg = await bootEmbeddedPostgres({ databaseDir: pgDir, user: DB_USER, password: DB_PASS, port, persistent: false });
    await epg.createDatabase(database);
    const client = new Client({ host: 'localhost', port: epg.options.port, user: DB_USER, password: DB_PASS, database });
    await client.connect();
    await runMigrations(client);
    await seedDatabase(client);
    await client.end();
    pool = epg.track(new Pool({ host: 'localhost', port: epg.options.port, user: DB_USER, password: DB_PASS, database, max: 6 }));
  }

  app = Fastify({ logger: false, genReqId: () => randomUUID() });
  app.addHook('onRequest', async (req) => {
    if (req.headers['x-node']) {
      req.auth = { nodeId: String(req.headers['x-node']), tenantId: TENANT, tenantIds: [TENANT] };
    } else if (req.headers['x-admin']) {
      req.auth = { userId: String(req.headers['x-admin']), roles: ['admin'], tenantIds: [TENANT], defaultTenantId: TENANT };
      req.tenantScope = [TENANT];
    }
  });
  registerFleetV1(app, pool);
  registerFltToolEvents(app, pool);
  registerGateway(app, pool, {
    policy: {
      egress: { default: 'deny', allow: [], deny: [], allowPrivateNetwork: false },
      mcp: {
        default: 'deny',
        allow: [
          'erp:erp.query_work_order',
          'erp:erp.query_work_order_materials',
          'erp:erp.query_inventory_availability',
          'erp:eaagp.check_kitting',
          'qms:qms.search_quality_records',
        ],
        deny: [],
      },
    },
  });
  registerErpMcpRoutes(app, pool, {
    env: { ...process.env, ERP_ADAPTER_MODE: 'mock', NODE_ENV: 'test' },
    nodeEnv: 'test',
    createRuntime: () => createErpMcpRuntime({
      db: pool,
      env: { ...process.env, ERP_ADAPTER_MODE: 'mock', NODE_ENV: 'test' },
      nodeEnv: 'test',
      auditSink: createDbErpAuditSink(pool),
    }),
  });
  registerQmsMcpRoutes(app, pool, {
    createRuntime: () => createQmsMcpRuntime({
      db: pool,
      env: { ...process.env, QMS_DB_MODE: 'mock' },
      adapter: createMockQmsAdapter(),
    }),
  });

  const addr = await app.listen({ host: '127.0.0.1', port: 0 });
  baseUrl = addr.replace(/\/+$/, '');
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

test('E1 P0-1 / OD-01 / OD-07(C+A) / RT-06: 真实 GET /api/v1/task-runs 投递冻结 task_spec 信封 → node-agent 0 DSH / 0 Token 直跑并 COMPLETED 落库', async () => {
  const rit = await issueNodeRit();
  let dshSpawns = 0;

  // 1) 场景 C：单步只读查库存（OD-07 首发样板）
  const tdInv = await seedAssembledTaskDefinitionFixture(pool, {
    taskDefinitionId: 'td.e1.inv',
    versionLabel: 'v1',
    assignmentId: ASSIGNMENT_ID,
    taskSpec: { executionMode: 'DAG_DETERMINISTIC', dag: makeInventoryDagPlan() },
  });
  const sInv = await createSessionAndLease(pool);
  const tInv = await createDispatchedTaskRun({
    taskDefinitionVersionId: tdInv,
    session: sInv,
    input: { materialCodes: ['MAT-1001'] },
  });
  assert.equal(tInv.frozen_task_spec_verified, true);
  assert.equal(tInv.task_definition_id, 'td.e1.inv');
  await taskExecution.run(tInv, {
    env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.e1.inv' },
    integrations: { erp: { state: 'registered' } },
    gatewayBaseUrl: baseUrl,
    erpEndpoint: `${baseUrl}${ERP_MCP_HTTP_PATH}`,
    api: nodeApi,
    reportEvent: async () => {},
    ensureDsh: async () => { dshSpawns += 1; throw new Error('DSH must not be spawned'); },
    getGatewayRit: async () => ({ ok: true, token: rit, remainingSeconds: 300 }),
    toolEvents: { recordDirectToolEvent: () => null },
    request: (url, opts) => transportRequest(url, opts, {}),
  });
  const invRow = (await pool.query('SELECT status, result FROM task_run WHERE id=$1', [tInv.id])).rows[0];
  assert.equal(invRow.status, 'COMPLETED');
  assert.equal(invRow.result.dagSummary.dshSpawned, false);
  assert.equal(invRow.result.dagSummary.usage.totalTokens, 0);

  // 2) 场景 A：扫码并行查 ERP + QMS + 内存合并
  const tdScan = await seedAssembledTaskDefinitionFixture(pool, {
    taskDefinitionId: 'td.e1.scan',
    versionLabel: 'v1',
    assignmentId: ASSIGNMENT_ID,
    taskSpec: { executionMode: 'DAG_DETERMINISTIC', dag: makeScanKittingQmsPlan() },
  });
  const session = await createSessionAndLease(pool);
  const task = await createDispatchedTaskRun({
    taskDefinitionVersionId: tdScan,
    session,
    input: { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED, productNo: 'P-1001' },
  });

  // 验证真实 GET /api/v1/task-runs 投递了服务端校验过的 task_spec + task_definition_id + 信封
  assert.equal(task.frozen_task_spec_verified, true);
  assert.equal(task.task_definition_id, 'td.e1.scan');
  assert.equal(task.frozen_task_spec_envelope.taskRunId, task.id);
  assert.equal(task.frozen_task_spec_envelope.assemblyDigest, task.assembly_digest);

  const walDir = mkdtempSync(join(tmpdir(), 'dag-e1-scan-wal-'));
  try {
    const reporter = createToolEventReporter({
      directory: walDir,
      send: (event) => nodeApi('/market/dsh/tool-events', 'POST', event),
      instanceId: INSTANCE_ID,
      nodeId: NODE_ID,
    });
    await taskExecution.run(task, {
      env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.e1.scan' },
      integrations: { erp: { state: 'registered' }, qms: { state: 'registered' } },
      gatewayBaseUrl: baseUrl,
      erpEndpoint: `${baseUrl}${ERP_MCP_HTTP_PATH}`,
      qmsEndpoint: `${baseUrl}${QMS_MCP_HTTP_PATH}`,
      api: nodeApi,
      reportEvent: async () => {},
      ensureDsh: async () => { dshSpawns += 1; throw new Error('DSH must not be spawned'); },
      getGatewayRit: async () => ({ ok: true, token: rit, remainingSeconds: 300 }),
      toolEvents: reporter,
      request: (url, opts) => transportRequest(url, opts, {}),
    });
    await reporter.flush();

    assert.equal(dshSpawns, 0);
    const row = (await pool.query('SELECT status, result FROM task_run WHERE id=$1', [task.id])).rows[0];
    assert.equal(row.status, 'COMPLETED');
    assert.equal(row.result.dagSummary.dshSpawned, false);
    assert.equal(row.result.dagSummary.usage.totalTokens, 0);
    assert.ok(row.result.output.workOrder);
    assert.ok(row.result.output.materials);
    assert.ok(row.result.output.qualityRecords);
  } finally {
    rmSync(walDir, { recursive: true, force: true });
  }
});

test('E1 P0-1 / P1-3 / P1-4: 篡改 task_spec 与 task.input.__dagPlan 在真实 PG + GET /task-runs 下均 fail-closed FAILED（0 DSH）', async () => {
  // 1) 库内篡改 task_spec 破坏 assembly_digest → GET /task-runs 拒投 task_spec → node 报 FAILED DAG_SNAPSHOT_TAMPERED
  const tdTamper = await seedAssembledTaskDefinitionFixture(pool, {
    taskDefinitionId: 'td.e1.tamper',
    versionLabel: 'v1',
    assignmentId: ASSIGNMENT_ID,
    taskSpec: { executionMode: 'DAG_DETERMINISTIC', dag: makeInventoryDagPlan() },
  });
  const s1 = await createSessionAndLease(pool);
  const task1 = await createDispatchedTaskRun({
    taskDefinitionVersionId: tdTamper,
    session: s1,
    input: { materialCodes: ['MAT-1001'] },
  });
  await pool.query(
    `UPDATE task_definition_version SET task_spec = jsonb_set(task_spec, '{dag,dagVersion}', '"9.9.9"') WHERE id=$1`,
    [tdTamper],
  );
  const listedTampered = await nodeApi(`/task-runs?assignmentId=${encodeURIComponent(ASSIGNMENT_ID)}&status=DISPATCHING`);
  const tamperedTask = listedTampered.items.find((item) => item.id === task1.id);
  assert.equal(tamperedTask.frozen_task_spec_verified, false);
  assert.equal(tamperedTask.task_spec, undefined);
  assert.equal(tamperedTask.task_definition_id, null, 'Obs 3: tampered projection must not leak task_definition_id');
  assert.equal(tamperedTask.frozen_task_spec_envelope.taskDefinitionId, null, 'Obs 3: tampered envelope must not leak taskDefinitionId');
  // 节点侧路由亦直接 REJECTED（绝不静默回退 DSH，含未命中 allowlist 边缘分支 Obs 2）
  const routeTampered = resolveDagRoute({
    env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: '' },
    task: tamperedTask,
  });
  assert.equal(routeTampered.route, 'REJECTED');
  assert.equal(routeTampered.reasonCode, DAG_ERROR_CODES.DAG_SNAPSHOT_TAMPERED);

  // 服务端 /start 门禁同样以 409 TASK_DEFINITION_NOT_ASSEMBLED 拦截，任务保持 DISPATCHING、0 DSH spawn
  await taskExecution.run(tamperedTask, {
    env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: tdTamper },
    api: nodeApi,
    reportEvent: async () => {},
    ensureDsh: async () => { throw new Error('must NOT fallback to DSH on tampered task_spec'); },
  });
  const row1 = (await pool.query('SELECT status FROM task_run WHERE id=$1', [task1.id])).rows[0];
  assert.equal(row1.status, 'DISPATCHING');

  // 1b) 传输层篡改信封内 task_spec.dag（库内完整允许 /start）→ 节点侧校验信封失败报 FAILED DAG_SNAPSHOT_TAMPERED
  const tdTransit = await seedAssembledTaskDefinitionFixture(pool, {
    taskDefinitionId: 'td.e1.transit',
    versionLabel: 'v1',
    assignmentId: ASSIGNMENT_ID,
    taskSpec: { executionMode: 'DAG_DETERMINISTIC', dag: makeInventoryDagPlan() },
  });
  const sTransit = await createSessionAndLease(pool);
  const taskTransit = await createDispatchedTaskRun({
    taskDefinitionVersionId: tdTransit,
    session: sTransit,
    input: { materialCodes: ['MAT-1001'] },
  });
  const tamperedInTransit = structuredClone(taskTransit);
  tamperedInTransit.task_spec.dag.dagVersion = '8.8.8';
  await taskExecution.run(tamperedInTransit, {
    env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: tdTransit },
    api: nodeApi,
    reportEvent: async () => {},
    ensureDsh: async () => { throw new Error('must NOT fallback to DSH on in-transit tamper'); },
  });
  const rowTransit = (await pool.query('SELECT status, result FROM task_run WHERE id=$1', [taskTransit.id])).rows[0];
  assert.equal(rowTransit.status, 'FAILED');
  assert.equal(rowTransit.result.code, DAG_ERROR_CODES.DAG_SNAPSHOT_TAMPERED);

  // 2) 生产 task.input.__dagPlan 注入 → fail-closed DAG_INPUT_DAGPLAN_FORBIDDEN（0 DSH）
  const tdPlain = await seedAssembledTaskDefinitionFixture(pool, {
    taskDefinitionId: 'td.e1.plain',
    versionLabel: 'v1',
    assignmentId: ASSIGNMENT_ID,
    taskSpec: { businessGoal: 'ordinary' },
  });
  const s2 = await createSessionAndLease(pool);
  const task2 = await createDispatchedTaskRun({
    taskDefinitionVersionId: tdPlain,
    session: s2,
    input: { __dagPlan: makeInventoryDagPlan() },
  });
  await taskExecution.run(task2, {
    env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: tdPlain },
    api: nodeApi,
    reportEvent: async () => {},
    ensureDsh: async () => { throw new Error('must NOT spawn DSH on __dagPlan'); },
  });
  const row2 = (await pool.query('SELECT status, result FROM task_run WHERE id=$1', [task2.id])).rows[0];
  assert.equal(row2.status, 'FAILED');
  assert.equal(row2.result.code, DAG_ERROR_CODES.DAG_INPUT_DAGPLAN_FORBIDDEN);
  assert.equal(row2.result.routingDecision.forbiddenInputDagPlan, true);
});

test('E1 SC-01 / SC-01b / SC-12: 真实 PG 四表审计快照（ERP/QMS 各自 2 条独立 authorization_decisions + 非空六字段 + Gateway claimedSessionId 分层）', async () => {
  // ERP 2 步
  const tdErp = await seedAssembledTaskDefinitionFixture(pool, {
    taskDefinitionId: 'td.e1.erp2',
    versionLabel: 'v1',
    assignmentId: ASSIGNMENT_ID,
    taskSpec: { executionMode: 'DAG_DETERMINISTIC', dag: makeErpTwoStepPlan() },
  });
  const sErp = await createSessionAndLease(pool);
  const tErp = await createDispatchedTaskRun({
    taskDefinitionVersionId: tdErp,
    session: sErp,
    input: { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED },
  });
  const rit = await issueNodeRit();
  await taskExecution.run(tErp, {
    env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: tdErp },
    integrations: { erp: { state: 'registered' } },
    gatewayBaseUrl: baseUrl,
    erpEndpoint: `${baseUrl}${ERP_MCP_HTTP_PATH}`,
    api: nodeApi,
    reportEvent: async () => {},
    ensureDsh: async () => { throw new Error('no DSH'); },
    getGatewayRit: async () => ({ ok: true, token: rit, remainingSeconds: 300 }),
    toolEvents: { recordDirectToolEvent: () => null },
    request: (url, opts) => transportRequest(url, opts, {}),
  });

  const erpDecs = (await pool.query(
    `SELECT id, decision, environment FROM authorization_decisions WHERE environment->'runtimeActor'->>'taskId'=$1 ORDER BY decided_at ASC`,
    [tErp.id],
  )).rows;
  assert.equal(erpDecs.length, 2);
  assert.notEqual(erpDecs[0].id, erpDecs[1].id);
  assertSixFieldRuntimeActor(erpDecs[0].environment.runtimeActor, { sessionId: sErp.sessionId, taskId: tErp.id });
  assertSixFieldRuntimeActor(erpDecs[1].environment.runtimeActor, { sessionId: sErp.sessionId, taskId: tErp.id });

  const erpAudits = (await pool.query('SELECT * FROM erp_audit_event WHERE task_id=$1', [tErp.id])).rows;
  assert.equal(erpAudits.length, 2);
  assert.equal(erpAudits[0].delegated_by, DELEGATED_BY);
  assert.equal(erpAudits[1].delegated_by, DELEGATED_BY);

  // SC-12：Gateway 层 claimedSessionId / sessionVerified=false
  const gwAudits = (await pool.query(
    `SELECT * FROM runtime_audit_event WHERE action='gateway.mcp' AND details->>'claimedSessionId'=$1`,
    [sErp.sessionId],
  )).rows;
  assert.equal(gwAudits.length, 2);

  // QMS 2 步（SC-01b）
  const tdQms = await seedAssembledTaskDefinitionFixture(pool, {
    taskDefinitionId: 'td.e1.qms2',
    versionLabel: 'v1',
    assignmentId: ASSIGNMENT_ID,
    taskSpec: { executionMode: 'DAG_DETERMINISTIC', dag: makeQmsTwoStepPlan() },
  });
  const sQms = await createSessionAndLease(pool);
  const tQms = await createDispatchedTaskRun({
    taskDefinitionVersionId: tdQms,
    session: sQms,
    input: { productNo: 'P-1001' },
  });
  await taskExecution.run(tQms, {
    env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: tdQms },
    integrations: { qms: { state: 'registered' } },
    gatewayBaseUrl: baseUrl,
    qmsEndpoint: `${baseUrl}${QMS_MCP_HTTP_PATH}`,
    api: nodeApi,
    reportEvent: async () => {},
    ensureDsh: async () => { throw new Error('no DSH'); },
    getGatewayRit: async () => ({ ok: true, token: rit, remainingSeconds: 300 }),
    toolEvents: { recordDirectToolEvent: () => null },
    request: (url, opts) => transportRequest(url, opts, {}),
  });

  const qmsDecs = (await pool.query(
    `SELECT id, decision, environment FROM authorization_decisions WHERE environment->'runtimeActor'->>'taskId'=$1 ORDER BY decided_at ASC`,
    [tQms.id],
  )).rows;
  assert.equal(qmsDecs.length, 2);
  assert.notEqual(qmsDecs[0].id, qmsDecs[1].id);
  assertSixFieldRuntimeActor(qmsDecs[0].environment.runtimeActor, { sessionId: sQms.sessionId, taskId: tQms.id });
  assertSixFieldRuntimeActor(qmsDecs[1].environment.runtimeActor, { sessionId: sQms.sessionId, taskId: tQms.id });
  const qmsInv = (await pool.query('SELECT * FROM tool_invocations WHERE task_run_id=$1', [tQms.id])).rows;
  assert.equal(qmsInv.length, 2);
  const qmsAudits = (await pool.query(`SELECT * FROM runtime_audit_event WHERE task_id=$1 AND action=$2 AND outcome='PERMIT'`, [tQms.id, QMS_PERMISSION_REF])).rows;
  assert.equal(qmsAudits.length, 2);
});

test('E1 SC-02 / SC-03 / SC-04 / SC-06 / SC-08: 跨步动态撤权、Epoch 推进、Lease/Generation 正交拒绝与受众隔离', async () => {
  const rit = await issueNodeRit();

  // SC-02：步 1 PERMIT 后在真实 PG 撤销 Grant → 步 2 实时 DENY（无 ALLOW 缓存）
  const sRevoke = await createSessionAndLease(pool);
  const tdRevoke = await seedAssembledTaskDefinitionFixture(pool, {
    taskDefinitionId: 'td.e1.rev',
    versionLabel: 'v1',
    assignmentId: ASSIGNMENT_ID,
    taskSpec: { executionMode: 'DAG_DETERMINISTIC', dag: makeErpTwoStepPlan() },
  });
  const tRevoke = await createDispatchedTaskRun({
    taskDefinitionVersionId: tdRevoke,
    session: sRevoke,
    input: { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED },
  });
  let erpReqCount = 0;
  const revRes = await executeDagTask({
    task: tRevoke,
    plan: makeErpTwoStepPlan(),
    sessionContext: { sessionId: sRevoke.sessionId, leaseId: sRevoke.leaseId, leaseGeneration: sRevoke.generation },
    deps: {
      gatewayBaseUrl: baseUrl,
      erpEndpoint: `${baseUrl}${ERP_MCP_HTTP_PATH}`,
      getGatewayRit: async () => ({ ok: true, token: rit, remainingSeconds: 300 }),
      request: async (url, opts) => {
        if (url.endsWith(ERP_MCP_HTTP_PATH)) {
          erpReqCount += 1;
          if (erpReqCount === 2) {
            await pool.query(`UPDATE market_grant SET status='REVOKED', revoked_at=now() WHERE grant_id=$1`, [GRANT_ID]);
          }
        }
        return transportRequest(url, opts, {});
      },
    },
  });
  // 恢复 Grant 给后续用例
  await pool.query(`UPDATE market_grant SET status='ACTIVE', revoked_at=NULL WHERE grant_id=$1`, [GRANT_ID]);
  assert.equal(revRes.ok, false);
  assert.equal(revRes.errorCode, DAG_ERROR_CODES.DAG_REVOCATION_ABORTED);
  const revDecs = (await pool.query(
    `SELECT decision FROM authorization_decisions WHERE environment->'runtimeActor'->>'taskId'=$1 ORDER BY decided_at ASC`,
    [tRevoke.id],
  )).rows;
  assert.deepEqual(revDecs.map((r) => r.decision), ['PERMIT', 'DENY']);

  // SC-03：真实 PG 推进 node.revocation_epoch → 401 RUNTIME_IDENTITY_EPOCH_STALE
  await pool.query(`UPDATE node SET revocation_epoch=2 WHERE id=$1`, [NODE_ID]);
  const resEpoch = await executeDagTask({
    task: { ...tRevoke, input: { materialCodes: ['MAT-1001'] } },
    plan: makeInventoryDagPlan(),
    sessionContext: { sessionId: sRevoke.sessionId },
    deps: {
      gatewayBaseUrl: baseUrl,
      erpEndpoint: `${baseUrl}${ERP_MCP_HTTP_PATH}`,
      getGatewayRit: async () => ({ ok: true, token: rit, remainingSeconds: 300 }),
      request: (url, opts) => transportRequest(url, opts, {}),
    },
  });
  await pool.query(`UPDATE node SET revocation_epoch=1 WHERE id=$1`, [NODE_ID]);
  assert.equal(resEpoch.ok, false);
  assert.equal(resEpoch.errorCode, DAG_ERROR_CODES.DAG_REVOCATION_ABORTED);

  // SC-06：错误受众 aud=eaagp-runtime-resolve → 401 RUNTIME_IDENTITY_AUDIENCE_MISMATCH
  const wrongAudRit = await issueNodeRit({ audience: RUNTIME_IDENTITY_RESOLVE_AUDIENCE, requestedScope: ['knowledge.retrieve'] });
  const resAud = await executeDagTask({
    task: { ...tRevoke, input: { materialCodes: ['MAT-1001'] } },
    plan: makeInventoryDagPlan(),
    sessionContext: { sessionId: sRevoke.sessionId },
    deps: {
      gatewayBaseUrl: baseUrl,
      erpEndpoint: `${baseUrl}${ERP_MCP_HTTP_PATH}`,
      getGatewayRit: async () => ({ ok: true, token: wrongAudRit, remainingSeconds: 300 }),
      request: (url, opts) => transportRequest(url, opts, {}),
    },
  });
  assert.equal(resAud.ok, false);
  assert.equal(resAud.errorCode, DAG_ERROR_CODES.DAG_REVOCATION_ABORTED);

  // SC-04：真实 PG Lease Generation 陈旧 → /complete 返回 409 LEASE_GENERATION_STALE（终态不落 COMPLETED）
  const sGen = await createSessionAndLease(pool, { generation: 1 });
  const tdGen = await seedAssembledTaskDefinitionFixture(pool, {
    taskDefinitionId: 'td.e1.gen',
    versionLabel: 'v1',
    assignmentId: ASSIGNMENT_ID,
    taskSpec: { executionMode: 'DAG_DETERMINISTIC', dag: makeInventoryDagPlan() },
  });
  const tGen = await createDispatchedTaskRun({
    taskDefinitionVersionId: tdGen,
    session: sGen,
    input: { materialCodes: ['MAT-1001'] },
  });
  await nodeApi(`/task-runs/${tGen.id}/start`, 'POST', {});
  await pool.query(`UPDATE market_lease SET lease_generation=2 WHERE lease_id=$1`, [sGen.leaseId]);
  const staleRes = await transportRequest(`${baseUrl}/api/v1/task-runs/${tGen.id}/complete`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-node': NODE_ID },
    body: JSON.stringify({ result: { ok: true } }),
  }, {});
  assert.equal(staleRes.status, 409);
  const staleBody = await staleRes.json();
  assert.equal(staleBody.error.code, 'LEASE_GENERATION_STALE');
  const genRow = (await pool.query('SELECT status FROM task_run WHERE id=$1', [tGen.id])).rows[0];
  assert.equal(genRow.status, 'RUNNING');

  // SC-04b：真实 PG Lease 过期 → /complete 返回 409 LEASE_EXPIRED（终态不落 COMPLETED）
  const sExp = await createSessionAndLease(pool, { generation: 1 });
  const tExp = await createDispatchedTaskRun({
    taskDefinitionVersionId: tdGen,
    session: sExp,
    input: { materialCodes: ['MAT-1001'] },
  });
  await nodeApi(`/task-runs/${tExp.id}/start`, 'POST', {});
  await pool.query(`UPDATE market_lease SET expires_at=now() - interval '5 minutes' WHERE lease_id=$1`, [sExp.leaseId]);
  const expRes = await transportRequest(`${baseUrl}/api/v1/task-runs/${tExp.id}/complete`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-node': NODE_ID },
    body: JSON.stringify({ result: { ok: true } }),
  }, {});
  assert.equal(expRes.status, 409);
  const expBody = await expRes.json();
  assert.equal(expBody.error.code, 'LEASE_EXPIRED');
  const expRow = (await pool.query('SELECT status FROM task_run WHERE id=$1', [tExp.id])).rows[0];
  assert.equal(expRow.status, 'RUNNING');

  // SC-05：真实 PG + HTTP 下 SP1 停止标志安全点中止第 2 步并上报 /cancelled 落库 CANCELLED
  const sSp1 = await createSessionAndLease(pool);
  const tdSp1 = await seedAssembledTaskDefinitionFixture(pool, {
    taskDefinitionId: 'td.e1.sp1',
    versionLabel: 'v1',
    assignmentId: ASSIGNMENT_ID,
    taskSpec: { executionMode: 'DAG_DETERMINISTIC', dag: makeErpTwoStepPlan() },
  });
  const tSp1 = await createDispatchedTaskRun({
    taskDefinitionVersionId: tdSp1,
    session: sSp1,
    input: { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED },
  });
  let sp1ErpCalls = 0;
  clearTaskStopFlag(tSp1.id);
  await taskExecution.run(tSp1, {
    env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: tdSp1 },
    integrations: { erp: { state: 'registered' } },
    gatewayBaseUrl: baseUrl,
    erpEndpoint: `${baseUrl}${ERP_MCP_HTTP_PATH}`,
    api: nodeApi,
    reportEvent: async () => {},
    ensureDsh: async () => { throw new Error('no DSH'); },
    getGatewayRit: async () => ({ ok: true, token: rit, remainingSeconds: 300 }),
    toolEvents: { recordDirectToolEvent: () => null },
    request: async (url, opts) => {
      const resp = await transportRequest(url, opts, {});
      if (url.endsWith(ERP_MCP_HTTP_PATH)) {
        sp1ErpCalls += 1;
        const cancelRes = await adminApi(`/task-runs/${tSp1.id}/cancel`, 'POST', { reason: 'MANUAL' });
        assert.equal(cancelRes.status, 200, `POST /task-runs/${tSp1.id}/cancel failed: ${JSON.stringify(cancelRes.body)}`);
        setTaskStopFlag(tSp1.id);
        await cancellation.request(tSp1.id, 50);
      }
      return resp;
    },
  });
  assert.equal(sp1ErpCalls, 1, 'step 2 must be blocked at SP1 safepoint');
  const sp1Row = (await pool.query('SELECT status FROM task_run WHERE id=$1', [tSp1.id])).rows[0];
  assert.equal(sp1Row.status, 'CANCELLED');
  assert.equal(existsSync(stopFlagPath(tSp1.id)), false);
  assert.equal(cancellation.controllers.has(tSp1.id), false);

  // SC-08：缺 sessionId → DAG_SESSION_CONTEXT_REQUIRED
  const resNoSes = await executeDagTask({
    task: { ...tRevoke, input: { materialCodes: ['MAT-1001'] } },
    plan: makeInventoryDagPlan(),
    sessionContext: { sessionId: null },
    deps: {
      gatewayBaseUrl: baseUrl,
      erpEndpoint: `${baseUrl}${ERP_MCP_HTTP_PATH}`,
      getGatewayRit: async () => ({ ok: true, token: rit, remainingSeconds: 300 }),
      request: (url, opts) => transportRequest(url, opts, {}),
    },
  });
  assert.equal(resNoSes.ok, false);
  assert.equal(resNoSes.errorCode, DAG_ERROR_CODES.DAG_SESSION_CONTEXT_REQUIRED);
});

test('E1 EX-08 + A/C Obs + P1-5 + CM-03: 真实 PG WAL 纯哈希幂等与 market_trigger_dispatch tool_state 抑制 + Kill-Switch + Flag OFF 零回归', async () => {
  const sWal = await createSessionAndLease(pool);
  const tdWal = await seedAssembledTaskDefinitionFixture(pool, {
    taskDefinitionId: 'td.e1.wal',
    versionLabel: 'v1',
    assignmentId: ASSIGNMENT_ID,
    taskSpec: { executionMode: 'DAG_DETERMINISTIC', dag: makeInventoryDagPlan() },
  });
  const tDag = await createDispatchedTaskRun({
    taskDefinitionVersionId: tdWal,
    session: sWal,
    input: { materialCodes: ['MAT-WAL-SECRET'] },
  });
  const tDsh = await createDispatchedTaskRun({
    taskDefinitionVersionId: tdWal,
    session: sWal,
    input: { materialCodes: ['MAT-DSH'] },
  });

  // 在真实 PG market_trigger_dispatch 插入与 tDag / tDsh 绑定的两行派发记录
  await pool.query(
    `INSERT INTO market_trigger_dispatch
       (dispatch_key, tenant_id, subscription_id, subscription_revision, trigger_type, status, task_id, run_id, tool_state)
     VALUES
       ('dk_dag_e1', $1, 'sub.e1', 1, 'SCHEDULE', 'DISPATCHED', $2, $2, 'NOT_INVOKED'),
       ('dk_dsh_e1', $1, 'sub.e1', 1, 'SCHEDULE', 'DISPATCHED', $3, $3, 'NOT_INVOKED')`,
    [TENANT, tDag.id, tDsh.id],
  );

  const walDir = mkdtempSync(join(tmpdir(), 'dag-e1-wal-real-'));
  try {
    const reporter = createToolEventReporter({
      directory: walDir,
      send: (event) => nodeApi('/market/dsh/tool-events', 'POST', event),
      instanceId: INSTANCE_ID,
      nodeId: NODE_ID,
    });
    const argsHash = digestContent({ materialCode: 'MAT-WAL-SECRET' });
    const resHash = digestContent({ availableQty: 99 });
    const e1 = reporter.recordDirectToolEvent({
      taskRunId: tDag.id,
      sessionId: sWal.sessionId,
      toolCallId: 'query_inventory.a1',
      toolId: 'erp.query_inventory_availability',
      runtimeToolName: 'mcp__erp__erp_query_inventory_availability',
      phase: 'STARTED',
      argsHash,
    });
    const e2 = reporter.recordDirectToolEvent({
      taskRunId: tDag.id,
      sessionId: sWal.sessionId,
      toolCallId: 'query_inventory.a1',
      toolId: 'erp.query_inventory_availability',
      runtimeToolName: 'mcp__erp__erp_query_inventory_availability',
      phase: 'FINISHED',
      resultCode: 'SUCCESS',
      resultHash: resHash,
    });
    await e1.flushed;
    await e2.flushed;

    // 重放幂等验证
    const replay = await nodeApi('/market/dsh/tool-events', 'POST', e1.event);
    assert.equal(replay.accepted, true);
    assert.equal(replay.duplicate, true);

    const stored = (await pool.query('SELECT * FROM flt_resource_tool_event WHERE task_run_id=$1 ORDER BY sequence ASC', [tDag.id])).rows;
    assert.equal(stored.length, 2);
    assert.equal(stored[0].execution_mode, 'DAG_DETERMINISTIC');
    assert.equal(JSON.stringify(stored).includes('MAT-WAL-SECRET'), false);

    // A/C Obs 真实 PG 断言：DAG_DETERMINISTIC 不修改 market_trigger_dispatch.tool_state
    const dagDisp = (await pool.query(`SELECT tool_state FROM market_trigger_dispatch WHERE dispatch_key='dk_dag_e1'`)).rows[0];
    assert.equal(dagDisp.tool_state, 'NOT_INVOKED');

    // 对照：传统 DSH capture() 事件仍正常同步 market_trigger_dispatch.tool_state
    const dshCap = reporter.capture({ event: { type: 'tool/call', data: { callId: 'c1', name: 'read', arguments: { f: 'x' } } } }, tDsh.id);
    await dshCap.flushed;
    const dshDisp = (await pool.query(`SELECT tool_state FROM market_trigger_dispatch WHERE dispatch_key='dk_dsh_e1'`)).rows[0];
    assert.equal(dshDisp.tool_state, 'INVOKED_RESULT_UNKNOWN');

    // P1-5：独立运行时 Kill-Switch 文件哨兵立即拒绝新 DAG（无需重启）
    const ksFile = join(walDir, 'dag-runner.kill');
    writeFileSync(ksFile, 'kill-e1');
    await taskExecution.run(tDag, {
      env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: tdWal, DAG_RUNNER_KILL_SWITCH_FILE: ksFile },
      api: nodeApi,
      reportEvent: async () => {},
      ensureDsh: async () => { throw new Error('no DSH'); },
    });
    const ksRow = (await pool.query('SELECT status, result FROM task_run WHERE id=$1', [tDag.id])).rows[0];
    assert.equal(ksRow.status, 'FAILED');
    assert.equal(ksRow.result.code, DAG_ERROR_CODES.DAG_KILL_SWITCH_ACTIVE);

    // CM-03：Flag OFF 真实 node-agent 零 DSH 回归（使用真实 GET /task-runs 载荷）
    let dshExecuted = false;
    await taskExecution.run(tDsh, {
      env: { DAG_RUNNER_ENABLED: 'false', DAG_RUNNER_ALLOWLIST_TASK_DEFS: tdWal },
      api: nodeApi,
      reportEvent: async () => {},
      ensureDsh: async () => {
        dshExecuted = true;
        return { beginEvents: () => {}, request: async () => ({ messageId: 'm-e1' }), takeEvents: () => [], discardEvents: () => {}, close: async () => {} };
      },
    });
    assert.equal(dshExecuted, true);
    const dshRow = (await pool.query('SELECT status FROM task_run WHERE id=$1', [tDsh.id])).rows[0];
    assert.equal(dshRow.status, 'COMPLETED');
  } finally {
    rmSync(walDir, { recursive: true, force: true });
    clearTaskStopFlag(tDag.id);
    dagKillSwitch.disengage();
    void cancellation;
    void setTaskStopFlag;
    void stopFlagPath;
    void existsSync;
  }
});
