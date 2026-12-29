// EAAGP-PHASE2-P1 / P1-7：PEP 接入（HTTP 级）——RIT 下发 + MCP 网关 + ERP 工具门 + 审计。
//
// 覆盖契约验收：
//   RI-02/03/04/05/06/08/09/12 + 签发/公钥/撤销端点 + 过渡开关（默认 deny legacy）。
//   - PEP 时序：scope 预检先于 PDP（被拒时不产生 authorization_decisions / erp_audit_event）；
//   - admin JWT 在运行侧默认 401 RUNTIME_LEGACY_JWT_FORBIDDEN 并留拒绝审计；
//   - 成功工具调用写 runtime_audit_event / erp_audit_event / authorization_decisions.environment。
//
// 测试密钥为进程内 Ed25519 测试密钥（**非**生产密钥）；ERP 使用 mock 适配器（非真机）。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { bootEmbeddedPostgres, embeddedDataDir, freePort } from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import Fastify from 'fastify';
import { migrations } from '../db/migrations.mjs';
import { registerGateway } from '../src/gateway.ts';
import { normalizePolicy } from '../src/gateway-policy.ts';
import {
  ERP_SESSION_ID_HEADER,
  ERP_TASK_ID_HEADER,
  registerErpMcpRoutes,
} from '../src/integrations/erp-mcp-http.ts';
import { ERP_MOCK_FIXTURE_IDS } from '../src/integrations/erp-fixtures.ts';
import { ERP_TOOL_ACTION } from '../src/integrations/erp-decisions.ts';
import { insertGrantRow } from './gapc-p0-05-fixture.mjs';
import {
  registerRuntimeIdentityRoutes,
  RUNTIME_IDENTITY_TOKEN_PATH,
  RUNTIME_IDENTITY_KEYS_PATH,
  RUNTIME_IDENTITY_REVOKE_PATH,
  issueRuntimeIdentity,
  loadRuntimeIdentityKeyring,
  signRuntimeIdentityToken,
  decodeRuntimeIdentityToken,
} from '../src/runtime-identity/index.ts';
import { issueToken as issueHumanToken } from '../src/auth-tokens.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_p17_runtime_identity_pep_test';
const USER = 'mfg';
const PASS = 'mfg';
const ERP_PATH = '/api/v1/integrations/erp/mcp';
const P17_SESSION_ID = 'ses.p17.erp.001';
const P17_TASK_ID = 'run.p17.erp.001';
const P17_GRANT_ID = 'agr.p17.erp.001';
const P17_DELEGATED_BY = 'u.p17.owner';
const P17_ORG_POSITION = 'pos.p17.erp';
const P17_MANIFEST_DIGEST = `sha256:${'a'.repeat(64)}`;
const P17_ERP_CONTEXT_HEADERS = Object.freeze({
  [ERP_SESSION_ID_HEADER]: P17_SESSION_ID,
  [ERP_TASK_ID_HEADER]: P17_TASK_ID,
});

const KEY = generateKeyPairSync('ed25519');
const PRIVATE_PEM = KEY.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const PUBLIC_PEM = KEY.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const JWT_SECRET = 'p17-pep-test-secret-'.padEnd(32, 'x');

const RUNTIME_ENV_KEYS = [
  'RUNTIME_IDENTITY_PRIVATE_KEY', 'RUNTIME_IDENTITY_PUBLIC_KEY', 'RUNTIME_IDENTITY_KEY_PURPOSE',
  'RUNTIME_IDENTITY_MODE', 'RUNTIME_IDENTITY_LEGACY_JWT', 'RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE',
  'RUNTIME_IDENTITY_VERIFICATION_KEYS', 'AUTH_DISABLED', 'JWT_SECRET', 'ERP_ADAPTER_MODE', 'NODE_ENV',
];
const savedEnv = Object.fromEntries(RUNTIME_ENV_KEYS.map((key) => [key, process.env[key]]));

const gatewayPolicy = normalizePolicy({ mcp: { default: 'deny', allow: ['erp:*'] } });

let epg;
let client;
let pool;



async function applyFiles(db, files) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  for (const file of files) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(db, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await db.query(statement);
    }
  }
}

function setRuntimeEnv(overrides = {}) {
  process.env.AUTH_DISABLED = 'false';
  process.env.JWT_SECRET = JWT_SECRET;
  process.env.NODE_ENV = 'test';
  process.env.ERP_ADAPTER_MODE = 'mock';
  process.env.RUNTIME_IDENTITY_PRIVATE_KEY = PRIVATE_PEM;
  process.env.RUNTIME_IDENTITY_KEY_PURPOSE = 'runtime-identity';
  process.env.RUNTIME_IDENTITY_MODE = 'enforce';
  process.env.RUNTIME_IDENTITY_LEGACY_JWT = 'deny';
  delete process.env.RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE;
  delete process.env.RUNTIME_IDENTITY_VERIFICATION_KEYS;
  Object.assign(process.env, overrides);
}

async function issueNodeRit(overrides = {}) {
  return issueRuntimeIdentity(pool, {
    kind: 'node',
    nodeId: 'node-001',
    resourceId: 'dsh-a1',
    requestedScope: ['erp.tool.invoke', 'knowledge.retrieve', 'context.resolve'],
    ttlSeconds: 300,
    env: process.env,
    ...overrides,
  });
}

function buildApp(targetPool) {
  // genReqId 用 randomUUID：与生产装配一致；否则 Fastify 默认 req-1 会让内容寻址的
  // runtime_audit_event.event_id 在不同用例间去重（同 action/resource/outcome 只落首行）。
  const app = Fastify({ logger: false, genReqId: () => randomUUID() });
  // 模拟 index.ts 的 onRequest：mTLS 节点身份（测试用受信头注入，不走真实证书）。
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string' && raw) req.auth = JSON.parse(raw);
  });
  registerGateway(app, targetPool, { policy: gatewayPolicy });
  registerErpMcpRoutes(app, targetPool, { env: { ...process.env, ERP_ADAPTER_MODE: 'mock' }, nodeEnv: 'test' });
  registerRuntimeIdentityRoutes(app, targetPool, { env: process.env });
  return app;
}

async function jsonRpc(app, body, headers = {}) {
  return app.inject({ method: 'POST', url: ERP_PATH, payload: body, headers: { 'content-type': 'application/json', ...headers } });
}

function toolCall(workOrderNo) {
  return {
    jsonrpc: '2.0',
    id: 17,
    method: 'tools/call',
    params: { name: 'erp.query_work_order', arguments: { workOrderNo } },
  };
}

before(async () => {
  const port = await freePort();
  epg = await bootEmbeddedPostgres({
    databaseDir: embeddedDataDir(HERE, 'p17-rit-pep'),
    user: USER,
    password: PASS,
    port,
    persistent: false,
  });
  await epg.createDatabase(DB);
  client = epg.track(new Client({ host: 'localhost', port: epg.options.port, user: USER, password: PASS, database: DB }));
  await client.connect();
  await applyFiles(client, migrations);
  await client.query(`
    INSERT INTO node (id, name, tenant_id, status, enrollment_status, revocation_epoch) VALUES
      ('node-001','node one','tenant-a','active','enrolled',1),
      ('node-b','node b','tenant-b','active','enrolled',1)
  `);
  await client.query(
    `INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks)
     VALUES ('dsh-inst-p17', 'node-001', 'ready', true)`,
  );
  await insertGrantRow(client, {
    grant_id: P17_GRANT_ID,
    tenant_id: 'tenant-a',
    status: 'ACTIVE',
    subject_type: 'ORG_POSITION',
    subject_json: { orgPositionIds: [P17_ORG_POSITION] },
    revocation_epoch: 1,
    revision: 1,
  });
  await client.query(
    `INSERT INTO market_session
       (session_id, tenant_id, status, principal_user_id, org_position_id, listing_id, grant_id, release_id,
        release_manifest_id, release_manifest_digest, resolved_version, runtime_requirements, resource_id,
        resource_tenant_id, attestation_digest, purpose, idempotency_key, create_request_digest,
        session_manifest_id, manifest_digest, lease_id, revocation_epoch, expires_at)
     VALUES ($1,'tenant-a','READY',$2,$3,NULL,$4,'rel.p17','rm.p17',$5,'{}'::jsonb,'{}'::jsonb,
             'dsh-a1','tenant-a',$6,'p17 erp rit test','idem.p17.erp',$7,'sman.p17.erp',$8,'lease.p17.erp',1,
             now() + interval '1 hour')`,
    [
      P17_SESSION_ID,
      P17_DELEGATED_BY,
      P17_ORG_POSITION,
      P17_GRANT_ID,
      `sha256:${'1'.repeat(64)}`,
      `sha256:${'2'.repeat(64)}`,
      `sha256:${'3'.repeat(64)}`,
      P17_MANIFEST_DIGEST,
    ],
  );
  const p17Manifest = {
    schemaVersion: 'eaagp.session-manifest/v1',
    sessionManifestId: 'sman.p17.erp',
    sessionId: P17_SESSION_ID,
    tenantId: 'tenant-a',
    principal: { userId: P17_DELEGATED_BY, orgPositionIds: [P17_ORG_POSITION], subjectType: 'ORG_POSITION' },
    resource: { resourceId: 'dsh-a1' },
    authorization: { grantId: P17_GRANT_ID },
    revocationEpoch: 1,
  };
  await client.query(
    `INSERT INTO market_session_manifest
       (session_manifest_id, tenant_id, session_id, digest, schema_version, status, manifest, signing_key_id, issued_at)
     VALUES ('sman.p17.erp','tenant-a',$1,$2,'eaagp.session-manifest/v1','ACTIVE',$3::jsonb,'key.p17.test',now())`,
    [P17_SESSION_ID, P17_MANIFEST_DIGEST, JSON.stringify(p17Manifest)],
  );
  await client.query(
    `INSERT INTO market_lease
       (lease_id, tenant_id, session_id, session_manifest_digest, resource_id, sequence, nonce, status,
        revocation_epoch, ttl_seconds, issued_at, expires_at, renew_after, signing_key_id, lease)
     VALUES ('lease.p17.erp','tenant-a',$1,$2,'dsh-a1',1,'nonce.p17.erp','ACTIVE',1,300,
             now(),now() + interval '1 hour',now(),'key.p17.test','{"schemaVersion":"eaagp.session-lease/v1"}'::jsonb)`,
    [P17_SESSION_ID, P17_MANIFEST_DIGEST],
  );
  await client.query(
    `INSERT INTO task_run (id, runtime_instance_id, status, session_id)
     VALUES ($1, 'dsh-inst-p17', 'running', $2)`,
    [P17_TASK_ID, P17_SESSION_ID],
  );
  // P1-7：运行身份策略直接指向 runtime identity subject（RIT 不得自带 roles）。
  await client.query(
    `INSERT INTO policy (subject, resource, action, data_scope, effect)
     VALUES ('runtime:node:node-001','erp-tool:*','erp.tool.invoke',NULL,'allow')`,
  );
  // M4-B2：写工具（RIT 写路径）需要写门 allow + 非自审审批单。
  await client.query(
    `INSERT INTO policy (subject, resource, action, data_scope, effect)
     VALUES ('runtime:node:node-001','erp.work-order:*','erp.update_work_order_status',NULL,'allow')`,
  );
  await client.query(
    `INSERT INTO approval (id, requester, tool, reason, status, decided_by, decided_at)
     VALUES (904, 'node-001', 'erp.update_work_order_status', 'p17 RI-09b seed', 'approved', 'u-p17-approver', now())`,
  );
  pool = epg.track(new Pool({ host: 'localhost', port: epg.options.port, user: USER, password: PASS, database: DB }));
  setRuntimeEnv();
});

after(async () => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await pool?.end().catch(() => {});
  try { await client?.end(); } catch { /* ignore */ }
  await epg?.stop().catch(() => {});
});

test('POST /runtime/identity/token issues a RIT for the enrolled node and audits it', async () => {
  const app = buildApp(pool);
  try {
    const response = await app.inject({
      method: 'POST',
      url: RUNTIME_IDENTITY_TOKEN_PATH,
      payload: { nodeId: 'node-001', resourceId: 'dsh-a1', requestedScope: ['erp.tool.invoke'], ttlSeconds: 60 },
      headers: { 'x-test-auth': JSON.stringify({ nodeId: 'node-001', tenantId: 'tenant-a' }) },
    });
    assert.equal(response.statusCode, 200, response.body);
    const body = response.json();
    assert.ok(body.token);
    assert.equal(body.kid, loadRuntimeIdentityKeyring({ env: process.env }).active.kid);
    assert.equal(body.scope.length, 1);
    assert.equal(body.tenantId, 'tenant-a');
    const decoded = decodeRuntimeIdentityToken(body.token);
    assert.equal(decoded.payload.kind, 'node');
    assert.equal(decoded.payload.exp - decoded.payload.iat, 60);
    assert.equal(response.headers['cache-control'], 'no-store');

    const audit = (await pool.query(
      "SELECT * FROM runtime_audit_event WHERE action='runtime.identity.issue' ORDER BY occurred_at DESC LIMIT 1",
    )).rows[0];
    assert.ok(audit, 'issuance must be audited');
    assert.equal(audit.runtime_identity, 'runtime:node:node-001');
    assert.equal(audit.tenant_id, 'tenant-a');
    assert.equal(audit.outcome, 'PERMIT');
    assert.equal(audit.details.jti, body.jti);
    // 审计不含 token 明文
    assert.equal(JSON.stringify(audit.details).includes(body.token), false);
  } finally {
    await app.close();
  }
});

test('human admin cannot mint a RIT by default (admin JWT is not a runtime identity)', async () => {
  const app = buildApp(pool);
  try {
    const response = await app.inject({
      method: 'POST',
      url: RUNTIME_IDENTITY_TOKEN_PATH,
      payload: { nodeId: 'node-001', resourceId: 'dsh-a1', requestedScope: ['erp.tool.invoke'] },
      headers: {
        authorization: `Bearer ${issueHumanToken('00002018', { env: { JWT_SECRET }, now: Date.now() })}`,
        'x-test-auth': JSON.stringify({ userId: '00002018', roles: ['admin'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' }),
      },
    });
    assert.equal(response.statusCode, 403, response.body);
    assert.equal(response.json().error.code, 'RUNTIME_IDENTITY_NOT_NODE');
  } finally {
    await app.close();
  }
});

test('GET /runtime/identity/keys publishes public keys only', async () => {
  const app = buildApp(pool);
  try {
    const response = await app.inject({
      method: 'GET',
      url: RUNTIME_IDENTITY_KEYS_PATH,
      headers: { 'x-test-auth': JSON.stringify({ nodeId: 'node-001', tenantId: 'tenant-a' }) },
    });
    assert.equal(response.statusCode, 200, response.body);
    const body = response.json();
    assert.ok(Array.isArray(body.keys) && body.keys.length >= 1);
    assert.equal(body.keys[0].alg, 'EdDSA');
    assert.equal(body.keys[0].purpose, 'runtime-identity');
    assert.equal(JSON.stringify(body).includes('PRIVATE'), false);
    assert.equal(JSON.stringify(body).includes(PUBLIC_PEM), false); // 只输出 base64url DER，不回显 PEM
  } finally {
    await app.close();
  }
});

test('RI-08: admin JWT on the runtime tool gate is 401 RUNTIME_LEGACY_JWT_FORBIDDEN (default deny)', async () => {
  const app = buildApp(pool);
  try {
    const adminJwt = issueHumanToken('00002018', { env: { JWT_SECRET }, now: Date.now() });
    const response = await jsonRpc(app, toolCall(ERP_MOCK_FIXTURE_IDS.KITTED), {
      authorization: `Bearer ${adminJwt}`,
      'x-test-auth': JSON.stringify({ userId: '00002018', roles: ['admin'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' }),
    });
    assert.equal(response.statusCode, 401, response.body);
    const body = response.json();
    assert.equal(body.error.data.code, 'RUNTIME_LEGACY_JWT_FORBIDDEN');

    const audit = (await pool.query(
      "SELECT * FROM runtime_audit_event WHERE reason_code='RUNTIME_LEGACY_JWT_FORBIDDEN' ORDER BY occurred_at DESC LIMIT 1",
    )).rows[0];
    assert.ok(audit, 'legacy JWT attempt must be audited');
    assert.match(audit.runtime_identity, /^legacy-human-jwt:/);
    assert.equal(audit.outcome, 'DENY');
  } finally {
    await app.close();
  }
});

test('RI-06: RIT without erp.tool.invoke scope is 403 and never reaches PDP/audit writes', async () => {
  const app = buildApp(pool);
  try {
    const rit = (await issueNodeRit({ requestedScope: ['knowledge.retrieve'] })).token;
    const decisionsBefore = Number((await pool.query('SELECT count(*)::int AS n FROM authorization_decisions')).rows[0].n);
    const erpAuditBefore = Number((await pool.query('SELECT count(*)::int AS n FROM erp_audit_event')).rows[0].n);

    const response = await jsonRpc(app, toolCall(ERP_MOCK_FIXTURE_IDS.KITTED), {
      authorization: `Bearer ${rit}`,
      ...P17_ERP_CONTEXT_HEADERS,
    });
    assert.equal(response.statusCode, 403, response.body);
    assert.equal(response.json().error.data.code, 'RUNTIME_IDENTITY_SCOPE_DENIED');

    assert.equal(Number((await pool.query('SELECT count(*)::int AS n FROM authorization_decisions')).rows[0].n), decisionsBefore,
      'scope precheck must run before PDP (no decision row)');
    assert.equal(Number((await pool.query('SELECT count(*)::int AS n FROM erp_audit_event')).rows[0].n), erpAuditBefore,
      'scope precheck must run before tool execution (no ERP audit row)');
    // 拒绝本身仍留运行侧审计
    const denial = (await pool.query(
      "SELECT * FROM runtime_audit_event WHERE reason_code='RUNTIME_IDENTITY_SCOPE_DENIED' ORDER BY occurred_at DESC LIMIT 1",
    )).rows[0];
    assert.ok(denial);
    assert.equal(denial.runtime_identity, 'runtime:node:node-001');
  } finally {
    await app.close();
  }
});

test('RI-09: authorized RIT tool call writes the six audit fields into decisions + erp_audit_event', async () => {
  const app = buildApp(pool);
  try {
    const rit = (await issueNodeRit()).token;
    const response = await jsonRpc(app, toolCall(ERP_MOCK_FIXTURE_IDS.KITTED), {
      authorization: `Bearer ${rit}`,
      ...P17_ERP_CONTEXT_HEADERS,
    });
    assert.equal(response.statusCode, 200, response.body);
    const body = response.json();
    assert.equal(body.result.isError, false, JSON.stringify(body));
    assert.equal(body.result.structuredContent.workOrder.workOrderNo, ERP_MOCK_FIXTURE_IDS.KITTED);

    const decision = (await pool.query(
      `SELECT * FROM authorization_decisions
       WHERE subject='node-001' AND action='erp.tool.invoke' AND resource LIKE 'erp-tool:%'
       ORDER BY decided_at DESC LIMIT 1`,
    )).rows[0];
    assert.ok(decision, 'tool gate decision must be recorded');
    assert.equal(decision.decision, 'PERMIT');
    assert.equal(decision.subject_kind, 'node');
    const environment = typeof decision.environment === 'string' ? JSON.parse(decision.environment) : decision.environment;
    assert.ok(environment.requestId);
    assert.deepEqual(environment.runtimeActor, {
      runtimeIdentity: 'runtime:node:node-001',
      tenantId: 'tenant-a',
      sessionId: P17_SESSION_ID,
      taskId: P17_TASK_ID,
      grantId: P17_GRANT_ID,
      delegatedBy: P17_DELEGATED_BY,
    });

    const audit = (await pool.query(
      "SELECT * FROM erp_audit_event WHERE event_type='erp.query_work_order' AND work_order_no=$1 ORDER BY sequence DESC LIMIT 1",
      [ERP_MOCK_FIXTURE_IDS.KITTED],
    )).rows[0];
    assert.ok(audit, 'ERP audit event must be persisted');
    assert.equal(audit.runtime_identity, 'runtime:node:node-001');
    assert.equal(audit.tenant_id, 'tenant-a');
    assert.equal(audit.session_id, P17_SESSION_ID);
    assert.equal(audit.task_id, P17_TASK_ID);
    assert.equal(audit.grant_id, P17_GRANT_ID);
    assert.equal(audit.delegated_by, P17_DELEGATED_BY);
    // 工具门 Decision 与 ERP 审计交叉可追溯（契约 §14.4）
    assert.match(String(audit.decision_id), /^dec_/);
    assert.equal(audit.decision_id, environment.pdpDecisionId);
  } finally {
    await app.close();
  }
});

test('RI-09 (W4B-F7): ERP tools/call without x-eaagp-session-id / x-eaagp-task-id fails closed (401)', async () => {
  const app = buildApp(pool);
  try {
    const rit = (await issueNodeRit()).token;
    const decisionsBefore = Number((await pool.query('SELECT count(*)::int AS n FROM authorization_decisions')).rows[0].n);
    const erpAuditBefore = Number((await pool.query('SELECT count(*)::int AS n FROM erp_audit_event')).rows[0].n);

    const response = await jsonRpc(app, toolCall(ERP_MOCK_FIXTURE_IDS.KITTED), { authorization: `Bearer ${rit}` });
    assert.equal(response.statusCode, 401, response.body);
    assert.equal(response.json().error.data.code, 'RUNTIME_IDENTITY_INVALID');
    assert.equal(response.json().error.data.details.reasonCode, 'RUNTIME_SESSION_REQUIRED');
    assert.equal(Number((await pool.query('SELECT count(*)::int AS n FROM authorization_decisions')).rows[0].n), decisionsBefore);
    assert.equal(Number((await pool.query('SELECT count(*)::int AS n FROM erp_audit_event')).rows[0].n), erpAuditBefore);
  } finally {
    await app.close();
  }
});

test('RI-09b (ERP, M4-B2): RIT write tool writes the same server-derived runtimeActor into tool-gate + write-gate decisions and erp_audit_event', async () => {
  const app = buildApp(pool);
  try {
    const rit = (await issueNodeRit()).token;
    const response = await jsonRpc(app, {
      jsonrpc: '2.0',
      id: 18,
      method: 'tools/call',
      params: {
        name: 'erp.update_work_order_status',
        arguments: {
          workOrderNo: ERP_MOCK_FIXTURE_IDS.SHORTAGE,
          targetStatus: '4',
          idempotencyKey: `p17-write-rit-${Date.now()}`,
          approvalId: '904',
          // 请求体自报的 delegatedBy / grantId 不得进入决策/审计（只能由服务端 SessionManifest 派生）。
          delegatedBy: 'u-forged',
          grantId: 'agr-forged',
        },
      },
    }, { authorization: `Bearer ${rit}`, ...P17_ERP_CONTEXT_HEADERS });
    assert.equal(response.statusCode, 200, response.body);
    const body = response.json();
    assert.equal(body.result.isError, false, JSON.stringify(body));
    assert.equal(body.result.structuredContent.changed, true);

    const writeRow = (await pool.query(
      `SELECT * FROM authorization_decisions
        WHERE subject='node-001' AND action='erp.update_work_order_status' AND resource LIKE 'erp.work-order:%'
        ORDER BY decided_at DESC LIMIT 1`,
    )).rows[0];
    assert.ok(writeRow, 'write-gate decision must be recorded');
    const rows = (await pool.query(
      `SELECT * FROM authorization_decisions WHERE request_id=$1 ORDER BY action`,
      [writeRow.request_id],
    )).rows;
    assert.equal(rows.length, 2, '工具门 + 写门两行同 request_id');
    const toolRow = rows.find((row) => row.action === ERP_TOOL_ACTION);
    const gate = rows.find((row) => row.action === 'erp.update_work_order_status');
    assert.ok(toolRow && gate);
    assert.notEqual(toolRow.environment.pdpDecisionId, gate.environment.pdpDecisionId);

    const expectedActor = {
      runtimeIdentity: 'runtime:node:node-001',
      tenantId: 'tenant-a',
      sessionId: P17_SESSION_ID,
      taskId: P17_TASK_ID,
      grantId: P17_GRANT_ID,
      delegatedBy: P17_DELEGATED_BY,
    };
    for (const row of [toolRow, gate]) {
      assert.deepEqual(row.environment.runtimeActor, expectedActor);
      assert.equal(row.environment.sessionId, P17_SESSION_ID);
      assert.equal(row.environment.taskRunId, P17_TASK_ID);
    }
    assert.equal(gate.environment.decisionSource, 'write');
    assert.equal(gate.resource, `erp.work-order:${ERP_MOCK_FIXTURE_IDS.SHORTAGE}`);

    const auditRows = (await pool.query(
      `SELECT * FROM erp_audit_event
        WHERE request_id=$1 AND event_type='erp.work_order.status_change' ORDER BY sequence`,
      [writeRow.request_id],
    )).rows;
    assert.ok(auditRows.length >= 2, 'ATTEMPTED + SUCCEEDED 审计事件');
    for (const audit of auditRows) {
      assert.equal(audit.runtime_identity, expectedActor.runtimeIdentity);
      assert.equal(audit.tenant_id, expectedActor.tenantId);
      assert.equal(audit.session_id, P17_SESSION_ID);
      assert.equal(audit.task_id, P17_TASK_ID);
      assert.equal(audit.grant_id, P17_GRANT_ID);
      assert.equal(audit.delegated_by, P17_DELEGATED_BY);
      assert.equal(audit.decision_id, gate.environment.pdpDecisionId);
      assert.notEqual(audit.decision_id, toolRow.environment.pdpDecisionId);
    }
    const joined = await pool.query(
      `SELECT d.action FROM erp_audit_event e
         JOIN authorization_decisions d ON d.environment->>'pdpDecisionId' = e.decision_id
        WHERE e.request_id=$1 AND d.request_id=$1`,
      [writeRow.request_id],
    );
    assert.ok(joined.rows.length > 0);
    assert.ok(joined.rows.every((row) => row.action === 'erp.update_work_order_status'));
  } finally {
    await app.close();
  }
});

test('RI-12: runtime audit storage unavailable fails the gateway check closed (503)', async () => {
  const failingPool = {
    query: async (text, values) => {
      if (/INSERT INTO runtime_audit_event/.test(String(text))) throw new Error('audit store down');
      return pool.query(text, values);
    },
  };
  const app = buildApp(failingPool);
  try {
    const rit = (await issueNodeRit()).token;
    const response = await app.inject({
      method: 'POST',
      url: '/gateway/mcp/check',
      payload: { server: 'erp', tool: 'query_work_order', sessionId: 'ses-x' },
      headers: { authorization: `Bearer ${rit}` },
    });
    assert.equal(response.statusCode, 503, response.body);
    assert.equal(response.json().error.code, 'RUNTIME_AUDIT_UNAVAILABLE');
  } finally {
    await app.close();
  }
});

test('gateway MCP check accepts a valid RIT and writes runtime_audit_event', async () => {
  const app = buildApp(pool);
  try {
    const rit = (await issueNodeRit()).token;
    const response = await app.inject({
      method: 'POST',
      url: '/gateway/mcp/check',
      payload: { server: 'erp', tool: 'query_work_order', sessionId: 'ses-p17' },
      headers: { authorization: `Bearer ${rit}` },
    });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.json().allowed, true);
    const audit = (await pool.query(
      "SELECT * FROM runtime_audit_event WHERE action='gateway.mcp' AND outcome='PERMIT' ORDER BY occurred_at DESC LIMIT 1",
    )).rows[0];
    assert.ok(audit);
    assert.equal(audit.runtime_identity, 'runtime:node:node-001');
    assert.equal(audit.tenant_id, 'tenant-a');
    assert.equal(audit.session_id, null);
    assert.equal(audit.grant_id, null);
    assert.equal(audit.delegated_by, null);
  } finally {
    await app.close();
  }
});

test('RI-04: a tenant-b RIT cannot select tenant-a on the gateway check', async () => {
  const app = buildApp(pool);
  try {
    const rit = (await issueNodeRit({ nodeId: 'node-b', resourceId: 'dsh-b1' })).token;
    const response = await app.inject({
      method: 'POST',
      url: '/gateway/mcp/check',
      payload: { server: 'erp', tool: 'query_work_order', tenantId: 'tenant-a' },
      headers: { authorization: `Bearer ${rit}` },
    });
    assert.equal(response.statusCode, 403, response.body);
    assert.equal(response.json().error.code, 'RUNTIME_IDENTITY_TENANT_MISMATCH');
    const denial = (await pool.query(
      "SELECT * FROM runtime_audit_event WHERE reason_code='RUNTIME_IDENTITY_TENANT_MISMATCH' ORDER BY occurred_at DESC LIMIT 1",
    )).rows[0];
    assert.ok(denial, 'cross-tenant rejection must be audited');
  } finally {
    await app.close();
  }
});

test('RI-03: a runtime-resolve token replayed at the gateway is rejected (audience mismatch)', async () => {
  const app = buildApp(pool);
  try {
    const keyring = loadRuntimeIdentityKeyring({ env: process.env });
    const now = Math.floor(Date.now() / 1000);
    const resolveToken = signRuntimeIdentityToken({
      iss: 'eaagp-governance', sub: 'runtime:node:node-001', aud: 'eaagp-runtime-resolve',
      iat: now, nbf: now, exp: now + 300, jti: `rit_resolveOnly_${now}`,
      tenantId: 'tenant-a', nodeId: 'node-001', resourceId: 'dsh-a1', kind: 'node',
      scope: ['erp.tool.invoke'], revocationEpoch: 1,
    }, { keyring }).token;
    const response = await app.inject({
      method: 'POST',
      url: '/gateway/mcp/check',
      payload: { server: 'erp', tool: 'query_work_order' },
      headers: { authorization: `Bearer ${resolveToken}` },
    });
    assert.equal(response.statusCode, 401, response.body);
    assert.equal(response.json().error.code, 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH');
  } finally {
    await app.close();
  }
});

test('RI-03b (ERP, G1-B): a runtime-resolve audience token replayed at the ERP tool gate is rejected and audited', async () => {
  const app = buildApp(pool);
  try {
    const resolveToken = (await issueNodeRit({ audience: 'eaagp-runtime-resolve' })).token;
    const response = await jsonRpc(app, toolCall('WO-1001'), { authorization: `Bearer ${resolveToken}` });
    assert.equal(response.statusCode, 401, response.body);
    // ERP 传输层错误形状：jsonrpc error.data.code。
    assert.equal(response.json().error.data.code, 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH');
    const denial = (await pool.query(
      `SELECT runtime_identity, tenant_id, outcome, action, details FROM runtime_audit_event
       WHERE reason_code='RUNTIME_IDENTITY_AUDIENCE_MISMATCH' AND action='erp.tool.invoke'
       ORDER BY occurred_at DESC LIMIT 1`,
    )).rows[0];
    assert.ok(denial, 'ERP audience denial must be audited');
    assert.equal(denial.outcome, 'DENY');
    assert.equal(denial.runtime_identity, 'runtime:node:node-001');
    assert.equal(denial.tenant_id, 'tenant-a');
    // G1-OL / L3 + O-1（真实 PostgreSQL）：tokenAudience 取自已验签 payload（不是错误详情），
    // 未声明的会话关联不伪造，requestId 以非明文 tag 可关联。
    const denialDetails = typeof denial.details === 'string' ? JSON.parse(denial.details) : denial.details;
    assert.equal(denialDetails.tokenAudience, 'eaagp-runtime-resolve');
    assert.equal(denialDetails.tokenAudienceRegistered, true);
    assert.match(String(denialDetails.tokenJti ?? ''), /^rit_/);
    assert.match(String(denialDetails.requestIdTag ?? ''), /^rid_[0-9a-f]{32}$/);
    assert.equal(denialDetails.correlationRequested, false);
    assert.equal(denialDetails.correlationVerified, false);
    assert.equal(denialDetails.correlationReason, null);
  } finally {
    await app.close();
  }
});

test('RI-05: revoked jti and stale epoch are rejected on the gateway check', async () => {
  const app = buildApp(pool);
  try {
    const issued = await issueNodeRit({ jti: `rit_pepRevoke_${Date.now()}` });
    await pool.query(
      `INSERT INTO runtime_identity_revocation (jti, tenant_id, node_id, subject, reason, revoked_by, expires_at)
       VALUES ($1,'tenant-a','node-001',$2,'pep test','tester', now() + interval '10 minutes')`,
      [issued.jti, issued.claims.sub],
    );
    const revoked = await app.inject({
      method: 'POST',
      url: '/gateway/mcp/check',
      payload: { server: 'erp', tool: 'query_work_order' },
      headers: { authorization: `Bearer ${issued.token}` },
    });
    assert.equal(revoked.statusCode, 401, revoked.body);
    assert.equal(revoked.json().error.code, 'RUNTIME_IDENTITY_REVOKED');

    // 整节点撤销：epoch+1 → 旧 token 401 EPOCH_STALE（测试后恢复 epoch，避免影响其他用例）
    const before = Number((await pool.query("SELECT revocation_epoch FROM node WHERE id='node-001'")).rows[0].revocation_epoch);
    const rit = (await issueNodeRit({ jti: `rit_pepEpoch_${Date.now()}` })).token;
    await pool.query("UPDATE node SET revocation_epoch=$1 WHERE id='node-001'", [before + 1]);
    try {
      const stale = await app.inject({
        method: 'POST',
        url: '/gateway/mcp/check',
        payload: { server: 'erp', tool: 'query_work_order' },
        headers: { authorization: `Bearer ${rit}` },
      });
      assert.equal(stale.statusCode, 401, stale.body);
      assert.equal(stale.json().error.code, 'RUNTIME_IDENTITY_EPOCH_STALE');
    } finally {
      await pool.query("UPDATE node SET revocation_epoch=$1 WHERE id='node-001'", [before]);
    }
  } finally {
    await app.close();
  }
});

test('enforce mode without any runtime identity is 401 RUNTIME_IDENTITY_REQUIRED', async () => {
  const app = buildApp(pool);
  try {
    const response = await app.inject({
      method: 'POST',
      url: '/gateway/mcp/check',
      payload: { server: 'erp', tool: 'query_work_order' },
      headers: { 'x-test-auth': JSON.stringify({ nodeId: 'node-001', tenantId: 'tenant-a' }) },
    });
    assert.equal(response.statusCode, 401, response.body);
    assert.equal(response.json().error.code, 'RUNTIME_IDENTITY_REQUIRED');
  } finally {
    await app.close();
  }
});

test('POST /runtime/identity/revoke: admin revokes a jti and a whole node (epoch+1)', async () => {
  const app = buildApp(pool);
  const adminAuth = JSON.stringify({ userId: '00002018', roles: ['admin'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' });
  try {
    const issued = await issueNodeRit({ jti: `rit_httpRevoke_${Date.now()}` });
    const byJti = await app.inject({
      method: 'POST',
      url: RUNTIME_IDENTITY_REVOKE_PATH,
      payload: { jti: issued.jti, tenantId: 'tenant-a', reason: 'operator revoke' },
      headers: { 'x-test-auth': adminAuth },
    });
    assert.equal(byJti.statusCode, 200, byJti.body);
    assert.equal(byJti.json().revoked, true);
    const row = (await pool.query('SELECT * FROM runtime_identity_revocation WHERE jti=$1', [issued.jti])).rows[0];
    assert.ok(row);
    assert.equal(row.reason, 'operator revoke');
    assert.equal(row.revoked_by, '00002018');

    const epochBefore = Number((await pool.query("SELECT revocation_epoch FROM node WHERE id='node-b'")).rows[0].revocation_epoch);
    const byNode = await app.inject({
      method: 'POST',
      url: RUNTIME_IDENTITY_REVOKE_PATH,
      payload: { nodeId: 'node-b', reason: 'node compromised' },
      headers: { 'x-test-auth': adminAuth },
    });
    assert.equal(byNode.statusCode, 200, byNode.body);
    assert.equal(byNode.json().revocationEpoch, epochBefore + 1);
    const audit = (await pool.query(
      "SELECT * FROM runtime_audit_event WHERE action='runtime.identity.revoke' ORDER BY occurred_at DESC LIMIT 2",
    )).rows;
    assert.equal(audit.length, 2);
    assert.ok(audit.every((event) => event.outcome === 'PERMIT'));
  } finally {
    await app.close();
  }
});

test('non-admin cannot revoke; tenant admin is limited to its own tenant', async () => {
  const app = buildApp(pool);
  try {
    const humanAuth = JSON.stringify({ userId: 'u-plain', roles: ['viewer'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' });
    const denied = await app.inject({
      method: 'POST',
      url: RUNTIME_IDENTITY_REVOKE_PATH,
      payload: { jti: 'rit_nonAdmin0000001' },
      headers: { 'x-test-auth': humanAuth },
    });
    assert.equal(denied.statusCode, 403, denied.body);

    const tenantAdminA = JSON.stringify({ userId: 'u-ta', roles: ['tenant-admin'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' });
    const crossTenant = await app.inject({
      method: 'POST',
      url: RUNTIME_IDENTITY_REVOKE_PATH,
      payload: { nodeId: 'node-b' },
      headers: { 'x-test-auth': tenantAdminA },
    });
    assert.equal(crossTenant.statusCode, 403, crossTenant.body);
    assert.equal(crossTenant.json().error.code, 'RUNTIME_IDENTITY_TENANT_MISMATCH');
  } finally {
    await app.close();
  }
});
