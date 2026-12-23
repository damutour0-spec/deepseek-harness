// EAAGP-C2-LEASE / C2-6（task-17）：Lease 与授权正交反例测试（N-1～N-7）。
//
// 真实性边界：
//   - embedded-postgres 真实实例 + governance/db/migrations.mjs 全量迁移（含 v50 binding/generation）；
//   - 真实 Fastify 路由（registerFleetV1、registerTaskRunReview、registerDeliverySessions）与真实 PEP/PDP
//     函数（evaluateRoutePep / denialFromPep / recordRouteDecision / evaluateDecision）读写真实 policy、
//     authorization_decisions 表；
//   - 节点身份用 HTTP 头注入（等价于生产 mTLS peer certificate 的测试替身），与 C2-2/C2-7 同口径；
//   - market_session / market_lease / market_grant / flt_dsh_resource 为直接写入的测试夹具，
//     不代表生产签发或企业 CA；未验证真机 node-agent 进程。
//
// 覆盖（对照 docs/contracts/lease-vs-authz.md §3/§4）：
//   N-1 Lease 有效 ≠ 授权通过：RUNNING 任务 + ACTIVE 未过期 lease，同一岗位对只读工具 PERMIT、
//       对敏感工具 DENY → PEP 403 ACTION_DENIED；lease 状态不变。
//   N-2 授权通过 ≠ 可绕过 Lease：已完成授权链（create/dispatch/start 均非 403）后 lease 过期，
//       /complete 与 /result 均 409 LEASE_EXPIRED，终态非 COMPLETED。
//   N-3 generation 陈旧 ≠ 授权：lease generation+1 后旧 binding 回传 /complete、/result 均
//       409 LEASE_GENERATION_STALE，不落成功。
//   N-4（任务卡口径）Lease 有效但 tenant/session 不符 → 409 LEASE_SESSION_MISMATCH /
//       403 LEASE_TENANT_MISMATCH：授权/Lease 有效不替代绑定校验。
//       契约 §4 N-4 字面「ToolGrant 已撤销」在本文件 NOT RUN（tool_grant 尚未实现，见报告/映射表）。
//   N-5 授权/Lease 有效但资源门禁失败 → SHR_RESOURCE_SUSPENDED / SHR_ATTESTATION_EXPIRED，allowed=false。
//   N-6 Lease 不得被当作 capability：PEP/PDP 源码静态回归，不得读取 lease。
//   N-7 授权不能延长 Lease：节点身份通过仍不能续租 EXPIRED/REVOKED lease，generation/sequence 不变。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import EmbeddedPostgres, { freePort } from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { insertGrantRow } from './gapc-p0-05-fixture.mjs';
import { registerFleetV1 } from '../src/fleet-v1.ts';
import { LEGACY_TASK_DEFINITION_VERSION_ID, seedAssembledTaskDefinitionFixture } from './task-definition-fixture.mjs';
import { registerTaskRunReview } from '../src/task-run-review.ts';
import { registerDeliverySessions } from '../src/delivery/session-api.ts';
import { denialFromPep, evaluateRoutePep, recordRouteDecision } from '../src/pep.ts';
import { evaluateDshResourceGate } from '../src/flt-dsh-resource.ts';

const DB_USER = 'mfg';
const DB_PASS = 'mfg';
const TENANT = 'tenant-a';
const TENANT_B = 'tenant-b';
const NODE_ID = 'node-c26';
const INSTANCE_ID = 'dsh-a';
const RESOURCE_ID = 'dshres.c26';
const GRANT_ID = 'grant.c26';
const minute = 60_000;

const D = (char) => `sha256:${char.repeat(64)}`;

// 每个场景独立 session/lease，避免用例间互相污染（ACTIVE lease 每 session 唯一）。
const N1 = { sessionId: 'ses.c26.n1', leaseId: 'lease.c26.n1' };
const N2 = { sessionId: 'ses.c26.n2', leaseId: 'lease.c26.n2' };
const N3 = { sessionId: 'ses.c26.n3', leaseId: 'lease.c26.n3' };
const N4_SESSION_SRC = { sessionId: 'ses.c26.n4.session', leaseId: 'lease.c26.n4.session' };
const N4_SIBLING = { sessionId: 'ses.c26.n4.sibling', leaseId: 'lease.c26.n4.sibling' };
const N4_TENANT_SRC = { sessionId: 'ses.c26.n4.tenant', leaseId: 'lease.c26.n4.tenant' };
const N4_TENANT_B = { sessionId: 'ses.c26.n4.tenantb', leaseId: 'lease.c26.n4.tenantb' };
const N7_EXPIRED = { sessionId: 'ses.c26.n7.expired', leaseId: 'lease.c26.n7.expired' };
const N7_REVOKED = { sessionId: 'ses.c26.n7.revoked', leaseId: 'lease.c26.n7.revoked' };

const RESOURCE_SUSPENDED = 'dshres.c26.suspended';
const RESOURCE_EXPIRED = 'dshres.c26.expired';

const keyPair = generateKeyPairSync('ed25519');
const leasePrivatePem = keyPair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

const OPERATOR_AUTH = { userId: 'u.operator', roles: ['operator'], tenantIds: [TENANT], defaultTenantId: TENANT };

/** 授权门入口：governance 未暴露 tool-execution 路由（工具执行由 node PEP 强制），
 *  这里用已注册 Action `run.tool.invoke` 构造 RouteSecurityEntry，走与生产相同的 PEP/PDP 代码路径。 */
const TOOL_INVOKE_ROUTE = {
  id: 'test.run.tool.invoke',
  method: 'POST',
  path: '/api/v1/tools/:tool/invoke',
  security: { principal: 'any', caller: 'authenticated', tenantScope: 'caller', audit: 'sensitive', action: 'run.tool.invoke' },
};

let epg;
let pool;
let app;
let dataDir;
let database;
let port;
let runSeq = 0;



function nextRunId(label) {
  runSeq += 1;
  return `run.c26.${label}.${runSeq}`;
}

async function insertSessionAndLease(client, {
  sessionId, leaseId, tenantId = TENANT, sessionStatus = 'READY',
  leaseStatus = 'ACTIVE', generation = 1, sequence = 1,
  expiresAt = new Date(Date.now() + 10 * minute),
  renewAfter = new Date(Date.now() - minute),
  resourceId = RESOURCE_ID, grantId = GRANT_ID,
}) {
  await client.query(
    `INSERT INTO market_session
       (session_id,tenant_id,status,principal_user_id,org_position_id,listing_id,grant_id,release_id,
        release_manifest_id,release_manifest_digest,resolved_version,runtime_requirements,resource_id,
        resource_tenant_id,attestation_digest,purpose,idempotency_key,create_request_digest,
        session_manifest_id,manifest_digest,lease_id,revocation_epoch)
     VALUES ($1,$2,$3,'u.owner','pos.c26',NULL,$4,'rel.a','rm.c26',$5,'{}'::jsonb,'{}'::jsonb,
        $6,$2,$7,'C2-6 fixture',$8,$9,'sm.c26',$10,$11,1)`,
    [sessionId, tenantId, sessionStatus, grantId, D('4'), resourceId, D('5'), `idem.${sessionId}`, D('6'), D('7'), leaseId],
  );
  await client.query(
    `INSERT INTO market_lease
       (lease_id,tenant_id,session_id,session_manifest_digest,resource_id,sequence,nonce,status,
        revocation_epoch,ttl_seconds,issued_at,expires_at,renew_after,signing_key_id,lease,
        lease_generation,last_renewed_at,renewal_grace_until)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,1,300,now(),$9,$10,'key.session-lease-test',
        '{"schemaVersion":"eaagp.session-lease/v1","fixture":true}'::jsonb,$11,NULL,NULL)`,
    [leaseId, tenantId, sessionId, D('7'), resourceId, sequence, `nonce.${sessionId}`, leaseStatus, expiresAt, renewAfter, generation],
  );
}

async function insertResource(client, {
  resourceId, nodeId = NODE_ID, instanceId = INSTANCE_ID, registrationStatus = 'REGISTERED',
  attestationExpiresAt = new Date(Date.now() + 60 * minute),
}) {
  await client.query(
    `INSERT INTO flt_dsh_resource
       (resource_id,tenant_id,node_id,runtime_instance_id,display_name,registration_status,tenant_binding,
        node_public_key,certificate_fingerprint,attestation_digest,attested_at,attestation_expires_at,
        attestation_version,attestation_state)
     VALUES ($1,$2,$3,$4,'C2-6 资源',$5,$2,$6,NULL,$7,now(),$8,1,'VALID')`,
    [resourceId, TENANT, nodeId, instanceId, registrationStatus, `test-node-public-key-${resourceId}`, D('a'), attestationExpiresAt],
  );
}

async function startDb() {
  port = await freePort();
  dataDir = `.pgdata-test-lease-authz-${process.pid}-${randomUUID().slice(0, 8)}`;
  database = `mfg_c26_lease_authz_${randomUUID().slice(0, 8)}`;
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
  await client.query(`INSERT INTO role_definition (id, name, tenant_id, status) VALUES ('role.a','c26-role',$1,'active')`, [TENANT]);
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

  // 资源门禁夹具：正常 / suspended / attestation 过期（tenant 内 (node, instance) 唯一）。
  await insertResource(client, { resourceId: RESOURCE_ID });
  await insertResource(client, { resourceId: RESOURCE_SUSPENDED, instanceId: 'dsh-c26-suspended', registrationStatus: 'SUSPENDED' });
  await insertResource(client, {
    resourceId: RESOURCE_EXPIRED, instanceId: 'dsh-c26-expired',
    attestationExpiresAt: new Date(Date.now() - 5 * minute),
  });

  // 续租夹具：market_grant（节点身份 + 资源门禁通过），仅用于 N-7 的对照。
  await client.query(
    `INSERT INTO market_grant
       (grant_id,tenant_id,status,subject_type,subject_json,subject_digest,listing_id,listing_status_at_grant,
        revision_no,revision_digest,role_package_id,package_digest,release_id,release_content_digest,
        allowed_capabilities,capability_digest,environment_constraints,expires_at,revocation_epoch,
        approval_id,approval_payload_hash,requested_by,purpose,idempotency_key,create_request_digest,revision)
     VALUES ($1,$2,'ACTIVE','ORG_POSITION',$3,$4,'lst.c26','PUBLISHED','1',$5,
        'rpkg.c26',$6,'rel.a',$7,$8,$9,'{}'::jsonb,NULL,0,'apv.c26',$10,$11,'C2-6 fixture',$12,$13,1)`,
    [
      GRANT_ID, TENANT,
      JSON.stringify({ type: 'ORG_POSITION', orgPositionIds: ['pos.c26'] }), D('1'), D('2'), D('3'), D('4'),
      JSON.stringify({ skills: [], tools: [], contexts: [], dataScopes: [] }), D('5'), D('7'),
      JSON.stringify({ userId: 'u.owner', orgPositionIds: ['pos.c26'] }), `grant-fixture.${GRANT_ID}`, D('6'),
    ],
  );

  for (const binding of [N1, N2, N3, N4_SESSION_SRC, N4_SIBLING, N4_TENANT_SRC]) {
    await insertSessionAndLease(client, { ...binding });
  }
  await insertSessionAndLease(client, { ...N4_TENANT_B, tenantId: TENANT_B });
  await insertSessionAndLease(client, {
    ...N7_EXPIRED, leaseStatus: 'EXPIRED', generation: 2, sequence: 1,
    expiresAt: new Date(Date.now() - 5 * minute),
  });
  await insertSessionAndLease(client, { ...N7_REVOKED, leaseStatus: 'REVOKED' });
  await seedAssembledTaskDefinitionFixture(client, { assignmentId: 'asg.a' });
}

function makeApp(instancePool) {
  const instance = Fastify({ logger: false });
  instance.addHook('onRequest', async (req) => {
    const nodeId = req.headers['x-node-id'] ?? req.headers['x-node'];
    if (nodeId) {
      req.auth = { nodeId: String(nodeId), tenantId: TENANT };
      return;
    }
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') {
      req.auth = JSON.parse(raw);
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
  registerDeliverySessions(instance, instancePool);
  return instance;
}

const owner = { 'x-principal': 'u.owner', 'x-roles': 'admin', 'x-tenant': TENANT };
const node = { 'x-node-id': NODE_ID };
const nodeHeaders = { 'x-node': NODE_ID, 'x-tenant': TENANT, 'content-type': 'application/json' };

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

/** 创建 → dispatch → start（RUNNING）：建立“授权链已通过”的运行中任务。 */
async function startedRun(id, binding) {
  await bindAndDispatch(id, binding);
  const started = await app.inject({ method: 'POST', url: `/api/v1/task-runs/${id}/start`, headers: node });
  assert.equal(started.statusCode, 200, started.body);
  assert.equal(started.json().status, 'RUNNING');
}

const startRun = (id) => app.inject({ method: 'POST', url: `/api/v1/task-runs/${id}/start`, headers: node });
const completeRun = (id, payload = {}) => app.inject({ method: 'POST', url: `/api/v1/task-runs/${id}/complete`, headers: node, payload });
const submitResult = (id, payload = { output: 'x' }) => app.inject({
  method: 'POST', url: `/api/v1/task-runs/${id}/result`, headers: node, payload: { payload },
});
const renew = (sessionId, payload, key = `idem.${randomUUID()}`) => app.inject({
  method: 'POST',
  url: `/api/v1/market/sessions/${encodeURIComponent(sessionId)}/lease/renew`,
  headers: { ...nodeHeaders, 'idempotency-key': key },
  payload,
});

const runRow = async (id) => (await pool.query('SELECT * FROM task_run WHERE id=$1', [id])).rows[0] ?? null;
const statusOf = async (id) => (await runRow(id))?.status ?? null;
const leaseRow = async (leaseId) => (await pool.query('SELECT * FROM market_lease WHERE lease_id=$1', [leaseId])).rows[0] ?? null;
const bindingOf = async (id) => (await pool.query('SELECT * FROM task_run_lease_binding WHERE task_run_id=$1', [id])).rows[0] ?? null;
const deliveryCount = async (id) => Number((await pool.query('SELECT count(*)::int AS n FROM task_run_output_delivery WHERE task_run_id=$1', [id])).rows[0].n);

/** 构造一次“工具调用”的 PEP 求值请求；resource 用 tool:<name> 表示本次要执行的具体工具。 */
function toolRequest(tool) {
  return {
    method: 'POST',
    url: '/api/v1/tools/invoke',
    params: {},
    query: {},
    body: { tool },
    routeOptions: { url: '/api/v1/tools/:tool/invoke' },
    id: `req.c26.${tool}`,
    auth: OPERATOR_AUTH,
  };
}

async function evaluateTool(tool) {
  const req = toolRequest(tool);
  const result = await evaluateRoutePep(pool, TOOL_INVOKE_ROUTE, req, {
    mode: 'enforce',
    resource: `tool:${tool}`,
  });
  return { req, result };
}

before(async () => {
  process.env.LEASE_ENFORCEMENT = 'enforce';
  process.env.DELIV_SESSION_LEASE_PRIVATE_KEY = leasePrivatePem;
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
  delete process.env.DELIV_SESSION_LEASE_PRIVATE_KEY;
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  if (dataDir) {
    try {
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    } catch (error) {
      console.warn(`[c2-6-lease-authz] could not remove ${dataDir}: ${error?.code ?? error}`);
    }
  }
});

// ============================== N-1 ==============================

test('N-1：Lease 有效且任务 RUNNING，未授权敏感工具仍被 PEP/PDP 拒绝（403 ACTION_DENIED）', async (t) => {
  const id = nextRunId('n1');
  await startedRun(id, N1);

  // 同一岗位对只读工具显式允许（证明授权门在工作，而不是整体不可用）。
  await pool.query(
    "INSERT INTO policy (subject,resource,action,data_scope,effect) VALUES ('operator','tool:qms.read_workorder','run.tool.invoke',NULL,'allow')",
  );

  const before = await leaseRow(N1.leaseId);
  assert.equal(before.status, 'ACTIVE');
  assert.ok(new Date(before.expires_at).getTime() > Date.now(), 'N-1 precondition: lease must be unexpired');

  const allowedTool = await evaluateTool('qms.read_workorder');
  assert.equal(allowedTool.result.decision?.effect, 'PERMIT', JSON.stringify(allowedTool.result.decision));
  assert.equal(allowedTool.result.failure, null);

  const deniedTool = await evaluateTool('qms.write_anomaly');
  assert.equal(deniedTool.result.decision?.effect, 'DENY', JSON.stringify(deniedTool.result.decision));
  assert.equal(deniedTool.result.decision?.reasonCode, 'NO_MATCHING_POLICY');
  const denial = denialFromPep(deniedTool.result);
  assert.equal(denial.status, 403);
  assert.equal(denial.code, 'ACTION_DENIED');
  await recordRouteDecision(pool, deniedTool.req, deniedTool.result);

  const persisted = (await pool.query(
    "SELECT decision,reason FROM authorization_decisions WHERE id=$1",
    [deniedTool.result.decision.decisionId],
  )).rows[0];
  assert.deepEqual(persisted, { decision: 'DENY', reason: 'NO_MATCHING_POLICY' });

  t.diagnostic(`N-1 allowed=${allowedTool.result.decision.effect} denied=${denial.code} lease.status=${before.status} lease.expires_at=${before.expires_at.toISOString()}`);

  // Lease 门与任务状态都没有被这次拒绝改变（证明两道门独立）。
  const after = await leaseRow(N1.leaseId);
  assert.equal(after.status, 'ACTIVE');
  assert.equal(after.lease_generation, before.lease_generation);
  assert.equal(new Date(after.expires_at).toISOString(), new Date(before.expires_at).toISOString());
  assert.equal(await statusOf(id), 'RUNNING');
});

// ============================== N-2 ==============================

test('N-2：工具授权链通过但 Lease 过期 → /complete、/result 均 409 LEASE_EXPIRED，不得成功', async (t) => {
  const id = nextRunId('n2');
  await startedRun(id, N2);
  assert.equal((await bindingOf(id)).status, 'ACTIVE');

  // 执行期间 lease 过期（续租未覆盖的窗口），执行者此前已通过 create/dispatch/start 的授权链。
  await pool.query("UPDATE market_lease SET expires_at=now() - interval '1 minute' WHERE lease_id=$1", [N2.leaseId]);

  const completed = await completeRun(id, { result: { mustNotLand: true } });
  const submitted = await submitResult(id, { output: 'must not land' });
  t.diagnostic(`N-2 complete=${completed.statusCode} ${completed.body}; result=${submitted.statusCode} ${submitted.body}`);

  assert.equal(completed.statusCode, 409, completed.body);
  assert.equal(errorCodeOf(completed), 'LEASE_EXPIRED');
  assert.equal(submitted.statusCode, 409, submitted.body);
  assert.equal(errorCodeOf(submitted), 'LEASE_EXPIRED');
  assert.equal(await statusOf(id), 'RUNNING', 'an expired lease must never yield COMPLETED');
  assert.equal((await runRow(id)).result, null);
  assert.equal(await deliveryCount(id), 0);
});

// ============================== N-3 ==============================

test('N-3：binding generation 陈旧（授权链通过）→ /complete、/result 均 409 LEASE_GENERATION_STALE', async (t) => {
  const id = nextRunId('n3');
  await startedRun(id, N3);
  assert.equal((await bindingOf(id)).lease_generation, 1);
  // 模拟清扫/重签推进代际：旧 generation 的执行者必须被拒（契约 §4.4）。
  await pool.query('UPDATE market_lease SET lease_generation=lease_generation+1 WHERE lease_id=$1', [N3.leaseId]);
  const stale = await leaseRow(N3.leaseId);
  assert.equal(stale.status, 'ACTIVE', 'generation stale must be judged while the lease is otherwise valid');

  const completed = await completeRun(id, { result: { mustNotLand: true } });
  const submitted = await submitResult(id, { output: 'must not land' });
  t.diagnostic(`N-3 complete=${completed.statusCode} ${completed.body}; result=${submitted.statusCode} ${submitted.body}`);

  assert.equal(completed.statusCode, 409, completed.body);
  assert.equal(errorCodeOf(completed), 'LEASE_GENERATION_STALE');
  assert.deepEqual(errorDetailsOf(completed), { leaseId: N3.leaseId, bindingGeneration: 1, currentGeneration: 2 });
  assert.equal(submitted.statusCode, 409, submitted.body);
  assert.equal(errorCodeOf(submitted), 'LEASE_GENERATION_STALE');
  assert.equal(await statusOf(id), 'RUNNING');
  assert.equal((await runRow(id)).result, null);
  assert.equal(await deliveryCount(id), 0);
});

// ============================== N-4（任务卡口径：绑定校验） ==============================

test('N-4：Lease 有效但绑定跨 session → 409 LEASE_SESSION_MISMATCH（授权不替代绑定校验）', async (t) => {
  const id = nextRunId('n4-session');
  await bindAndDispatch(id, N4_SESSION_SRC);
  // 两个 lease 都 ACTIVE 且未过期；仅把权威绑定指向同租户另一会话。
  await pool.query('UPDATE task_run_lease_binding SET lease_id=$2 WHERE task_run_id=$1', [id, N4_SIBLING.leaseId]);

  const response = await startRun(id);
  t.diagnostic(`N-4 session start ${response.statusCode} ${response.body}`);
  assert.equal(response.statusCode, 409, response.body);
  assert.equal(errorCodeOf(response), 'LEASE_SESSION_MISMATCH');
  assert.equal(await statusOf(id), 'DISPATCHING');

  const [a, b] = await Promise.all([leaseRow(N4_SESSION_SRC.leaseId), leaseRow(N4_SIBLING.leaseId)]);
  assert.equal(a.status, 'ACTIVE');
  assert.equal(b.status, 'ACTIVE');
});

test('N-4：Lease 有效但绑定跨租户 → 403 LEASE_TENANT_MISMATCH（授权不替代绑定校验）', async (t) => {
  const id = nextRunId('n4-tenant');
  await bindAndDispatch(id, N4_TENANT_SRC);
  await pool.query('UPDATE task_run_lease_binding SET lease_id=$2 WHERE task_run_id=$1', [id, N4_TENANT_B.leaseId]);

  const response = await startRun(id);
  t.diagnostic(`N-4 tenant start ${response.statusCode} ${response.body}`);
  assert.equal(response.statusCode, 403, response.body);
  assert.equal(errorCodeOf(response), 'LEASE_TENANT_MISMATCH');
  assert.equal(await statusOf(id), 'DISPATCHING');
  assert.equal((await leaseRow(N4_TENANT_B.leaseId)).status, 'ACTIVE');
});

// ============================== N-5 ==============================

test('N-5：Lease 有效 + 授权放行，但资源门禁失败 → SHR_RESOURCE_SUSPENDED / SHR_ATTESTATION_EXPIRED', async (t) => {
  const lease = await leaseRow(N1.leaseId);
  assert.equal(lease.status, 'ACTIVE');
  assert.ok(new Date(lease.expires_at).getTime() > Date.now());

  const identity = { resourceId: RESOURCE_SUSPENDED, nodeId: NODE_ID, tenantId: TENANT };
  const suspended = await evaluateDshResourceGate(pool, identity, { mode: 'ACTION' });
  assert.equal(suspended.allowed, false);
  assert.equal(suspended.decision, 'DENY');
  assert.equal(suspended.reasonCode, 'SHR_RESOURCE_SUSPENDED');
  assert.equal(suspended.httpStatus, 403);

  const expired = await evaluateDshResourceGate(pool, { ...identity, resourceId: RESOURCE_EXPIRED }, { mode: 'ACTION' });
  t.diagnostic(`N-5 suspended=${suspended.reasonCode} expired=${expired.reasonCode} retryable=${expired.retryable}`);
  assert.equal(expired.allowed, false);
  assert.equal(expired.reasonCode, 'SHR_ATTESTATION_EXPIRED');
  assert.equal(expired.retryable, true);

  // 资源门禁拒绝不改变 Lease 事实（四道门互不替代）。
  const after = await leaseRow(N1.leaseId);
  assert.equal(after.status, 'ACTIVE');
  assert.equal(after.lease_generation, lease.lease_generation);
});

// ============================== N-6 ==============================

test('N-6：Lease 不得被当作 capability —— PEP/PDP 源码不得读取 lease', () => {
  for (const file of [
    '../../bundles/permission-pep/index.js',
    '../../bundles/permission-pep/mcp-gateway-guard.js',
    '../src/pep.ts',
    '../src/pdp.ts',
  ]) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /\blease\b/i, `${file} must not reference lease`);
    assert.doesNotMatch(source, /market_lease|leaseGeneration|lease_id/, `${file} must not use lease fields`);
  }
  // 反向确认：Lease 门禁实现存在且只读 lifecycle 字段，不产出授权结论。
  const leaseGate = readFileSync(new URL('../src/delivery/lease-renewal.ts', import.meta.url), 'utf8');
  assert.match(leaseGate, /LEASE_EXPIRED/);
  assert.doesNotMatch(leaseGate, /ACTION_DENIED/, 'lease gate must not emit authorization codes');
});

// ============================== N-7 ==============================

test('N-7：节点身份（授权）通过不能延长 Lease —— EXPIRED/REVOKED 续租被拒，generation/sequence 不变', async (t) => {
  const beforeExpired = await leaseRow(N7_EXPIRED.leaseId);
  assert.equal(beforeExpired.status, 'EXPIRED');

  const expired = await renew(N7_EXPIRED.sessionId, {
    leaseId: N7_EXPIRED.leaseId,
    presentedSequence: Number(beforeExpired.sequence),
    leaseGeneration: Number(beforeExpired.lease_generation),
  });
  t.diagnostic(`N-7 expired renew ${expired.statusCode} ${expired.body}`);
  assert.equal(expired.statusCode, 409, expired.body);
  assert.equal(errorCodeOf(expired), 'LEASE_EXPIRED');
  assert.notEqual(errorCodeOf(expired), 'ACTION_DENIED');
  assert.notEqual(errorCodeOf(expired), 'NODE_IDENTITY_REQUIRED', 'the node identity itself is authorized');

  const afterExpired = await leaseRow(N7_EXPIRED.leaseId);
  assert.equal(afterExpired.status, 'EXPIRED', 'authorization must not revive an expired lease');
  assert.equal(Number(afterExpired.lease_generation), Number(beforeExpired.lease_generation));
  assert.equal(afterExpired.sequence, beforeExpired.sequence);
  assert.equal(afterExpired.last_renewed_at, null);
  assert.equal(new Date(afterExpired.expires_at).toISOString(), new Date(beforeExpired.expires_at).toISOString());

  const beforeRevoked = await leaseRow(N7_REVOKED.leaseId);
  const revoked = await renew(N7_REVOKED.sessionId, {
    leaseId: N7_REVOKED.leaseId,
    presentedSequence: Number(beforeRevoked.sequence),
    leaseGeneration: Number(beforeRevoked.lease_generation),
  });
  assert.equal(revoked.statusCode, 409, revoked.body);
  assert.equal(errorCodeOf(revoked), 'LEASE_NOT_ACTIVE');
  const afterRevoked = await leaseRow(N7_REVOKED.leaseId);
  assert.equal(afterRevoked.status, 'REVOKED');
  assert.equal(Number(afterRevoked.lease_generation), Number(beforeRevoked.lease_generation));
  assert.equal(afterRevoked.sequence, beforeRevoked.sequence);
});
