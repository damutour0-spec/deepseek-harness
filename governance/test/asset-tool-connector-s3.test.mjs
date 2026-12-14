// EAAGP-001 S3（Tool／Connector 来源、秘密引用、发现建议与重评）E0 测试。
//   - Connector secretRef 只返回掩码，秘密原文/密钥形状请求被拒；
//   - Tool runtimeBinding 固定到精确版本；HIGH 风险要求管理员审批；
//   - 发现只生成 ChangeProposal；采纳只创建普通 Draft，不创建 AssetVersion；
//   - 风险提升使旧评估失效并进入重评；重评需要新的 PASSED 评估；
//   - 分层健康无证据时 runtime=UNKNOWN，固定夹具标 externalSystemCalled=false / E0；
//   - 跨租户 404 + 拒绝审计。
// 真实 PostgreSQL（embedded-postgres）+ 全量迁移；固定夹具 E0，不代表真实 Connector／DSH 验收。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerToolConnectorRoutes } from '../src/tools/routes.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_asset_s3_tool_connector_test';
const USER = 'mfg';
const PASS = 'mfg';
const previousAuthDisabled = process.env.AUTH_DISABLED;

let epg;
let rawPool;
let app;
let baseUrl;

const ownerA = { userId: 'u.owner-a', roles: ['operator'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a', permissions: ['ast.evaluation.read'] };
const adminA = { userId: 'u.admin-a', roles: ['admin'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a', permissions: ['ast.highrisk.approve'] };
const memberB = { userId: 'u.member-b', roles: ['operator'], tenantIds: ['tenant-b'], defaultTenantId: 'tenant-b' };

const encode = (value) => encodeURIComponent(value);

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

async function runMigrations(client) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await client.query(statement);
  }
}

function authHeaders(auth) {
  return { 'x-test-auth': JSON.stringify(auth) };
}

async function call(method, path, options = {}) {
  const { auth = ownerA, body, headers = {} } = options;
  const requestHeaders = { ...authHeaders(auth), ...headers };
  if (body !== undefined) requestHeaders['content-type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: requestHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
}

before(async () => {
  process.env.AUTH_DISABLED = 'false';
  const port = await freePort();
  epg = new EmbeddedPostgres({ databaseDir: join(HERE, `../.pgdata-test-asset-s3-${process.pid}`), user: USER, password: PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);
  const client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  await client.connect();
  await runMigrations(client);

  await client.query(`INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, tags, source, license)
    VALUES
      ('tool.s3.a','Tool','Tool A','u.owner-a','tenant-a','active','tool','[]','{}',NULL),
      ('tool.s3.b','Tool','Tool B','u.owner-a','tenant-a','active','tool','[]','{}',NULL),
      ('schema.s3.a','Schema','Schema A','u.owner-a','tenant-a','active','schema','[]','{}',NULL),
      ('schema.s3.b','Schema','Schema B','u.owner-b','tenant-b','active','schema','[]','{}',NULL)`);
  await client.query(`INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by)
    VALUES
      ('tool.s3.a@1.0.0','tool.s3.a','1.0.0','sha256:${'a'.repeat(64)}','{"name":"tool-a"}','[]','{}','passed','u.owner-a'),
      ('tool.s3.b@1.0.0','tool.s3.b','1.0.0','sha256:${'b'.repeat(64)}','{"name":"tool-b"}','[]','{}','passed','u.owner-a'),
      ('schema.s3.a@1.0.0','schema.s3.a','1.0.0','sha256:${'c'.repeat(64)}','{"type":"object"}','[]','{}','passed','u.owner-a'),
      ('schema.s3.b@1.0.0','schema.s3.b','1.0.0','sha256:${'d'.repeat(64)}','{"type":"object"}','[]','{}','passed','u.owner-b')`);
  await client.query(`UPDATE asset_definition SET current_version='1.0.0' WHERE id IN ('tool.s3.a','tool.s3.b','schema.s3.a','schema.s3.b')`);
  await client.query(`INSERT INTO connector (id, name, type, tenant_id, secret_ref, endpoint_ref, data_scope, risk_level)
    VALUES
      ('conn.s3.a','Conn A','mcp','tenant-a','vault://secrets/dsh-token','endpoint-ref-a','{"tables":["orders"]}','LOW'),
      ('conn.s3.disco','Conn Disco','mcp','tenant-a','secret://conn/disco','endpoint-ref-d','{"tables":["orders"]}','LOW'),
      ('conn.s3.prop','Conn Proposal','mcp','tenant-a','secret://conn/prop','endpoint-ref-p','{"tables":["orders"]}','LOW'),
      ('conn.s3.b','Conn B','mcp','tenant-b','vault://secrets/b-token','endpoint-ref-b','{}','LOW')`);
  await client.end();

  rawPool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 6 });
  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  registerToolConnectorRoutes(app, rawPool);
  await app.listen({ port: 0, host: '127.0.0.1' });
  baseUrl = `http://127.0.0.1:${app.server.address().port}`;
});

after(async () => {
  await app?.close().catch(() => {});
  await rawPool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
  try { rmSync(join(HERE, `../.pgdata-test-asset-s3-${process.pid}`), { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
});

test('S3 Connector：无独立动作时不返回 secretRef 与 endpointRef；有动作时只返回掩码引用', async () => {
  const hidden = await call('GET', '/api/v1/connectors/conn.s3.a/details');
  assert.equal(hidden.status, 200, JSON.stringify(hidden.body));
  assert.equal(hidden.body.secretRef, null);
  assert.equal(hidden.body.secretRefVisible, false);
  assert.equal(hidden.body.endpointRef, null);
  assert.equal(hidden.body.endpointRedacted, true);
  assert.ok(!JSON.stringify(hidden.body).includes('vault://secrets/dsh-token'));
  assert.ok(!JSON.stringify(hidden.body).includes('endpoint-ref-a'));

  const secretReader = await call('GET', '/api/v1/connectors/conn.s3.a/details', {
    auth: { ...ownerA, permissions: ['sec.secretref.read'] },
  });
  assert.equal(secretReader.status, 200, JSON.stringify(secretReader.body));
  assert.equal(secretReader.body.secretRef, 'vault://****/dsh-token');
  assert.equal(secretReader.body.secretRefMasked, true);
  assert.equal(secretReader.body.secretRefVisible, true);
  assert.equal(secretReader.body.endpointRef, null);
  assert.ok(!JSON.stringify(secretReader.body).includes('vault://secrets/dsh-token'), 'raw secretRef must never be returned');

  const endpointReader = await call('GET', '/api/v1/connectors/conn.s3.a/details', {
    auth: { ...ownerA, permissions: ['ast.connector.readendpoint'] },
  });
  assert.equal(endpointReader.status, 200, JSON.stringify(endpointReader.body));
  assert.equal(endpointReader.body.endpointRef, 'endpoint-ref-a');
  assert.equal(endpointReader.body.endpointRedacted, false);
  assert.equal(endpointReader.body.secretRef, null);
});

test('S3 Connector：秘密原文与密钥形状请求被拒；跨租户 404 + 拒绝审计', async () => {
  const rawSecret = await call('PUT', '/api/v1/connectors/conn.s3.a/details', {
    body: { revision: 1, secretRef: 'sk-live-0123456789abcdef' },
  });
  assert.equal(rawSecret.status, 422, JSON.stringify(rawSecret.body));
  assert.equal(rawSecret.body.error.code, 'SECRET_MATERIAL_FORBIDDEN');

  const plaintextField = await call('PUT', '/api/v1/connectors/conn.s3.a/details', {
    body: { revision: 1, secretValue: 'top-secret-value' },
  });
  assert.equal(plaintextField.status, 422);
  assert.equal(plaintextField.body.error.code, 'SECRET_MATERIAL_FORBIDDEN');

  const crossTenant = await call('GET', '/api/v1/connectors/conn.s3.a/details', { auth: memberB });
  assert.equal(crossTenant.status, 404, JSON.stringify(crossTenant.body));
  assert.equal(crossTenant.body.error.decisionId, undefined, 'hidden 404 must not project a decision id');
  const denial = (await rawPool.query(
    "SELECT * FROM asset_audit_event WHERE action='ast.asset.read' AND outcome='DENY' AND resource_type='connector' AND tenant_id='tenant-a' ORDER BY occurred_at DESC LIMIT 1",
  )).rows[0];
  assert.ok(denial, 'cross-tenant connector read must write a denial audit');
});

test('S3 Tool：runtimeBinding 固定精确版本；HIGH 风险需要管理员审批', async () => {
  const low = await call('POST', '/api/v1/tools/tool.s3.a/bindings', {
    body: { connectorId: 'conn.s3.a', toolVersionId: 'tool.s3.a@1.0.0', schemaVersionId: 'schema.s3.a@1.0.0', runtimeBinding: { schemaVersionId: 'schema.s3.a@1.0.0' } },
  });
  assert.equal(low.status, 200, JSON.stringify(low.body));
  assert.equal(low.body.riskLevel, 'LOW');
  assert.equal(low.body.evaluationStatus, 'PENDING');
  assert.equal(low.body.inputDigest.startsWith('sha256:'), true);

  const replay = await call('POST', '/api/v1/tools/tool.s3.a/bindings', {
    body: { connectorId: 'conn.s3.a', toolVersionId: 'tool.s3.a@1.0.0', schemaVersionId: 'schema.s3.a@1.0.0', runtimeBinding: { schemaVersionId: 'schema.s3.a@1.0.0' } },
  });
  assert.equal(replay.status, 200);
  assert.equal(replay.body.idempotentReplay, true);

  const highDenied = await call('POST', '/api/v1/tools/tool.s3.b/bindings', {
    body: { connectorId: 'conn.s3.a', toolVersionId: 'tool.s3.b@1.0.0', schemaVersionId: 'schema.s3.a@1.0.0', riskLevel: 'HIGH' },
  });
  assert.equal(highDenied.status, 403, JSON.stringify(highDenied.body));
  assert.equal(highDenied.body.error.code, 'HIGH_RISK_APPROVAL_REQUIRED');

  const roleOnly = await call('POST', '/api/v1/tools/tool.s3.b/bindings', {
    auth: { ...adminA, permissions: [] },
    body: { connectorId: 'conn.s3.a', toolVersionId: 'tool.s3.b@1.0.0', schemaVersionId: 'schema.s3.a@1.0.0', riskLevel: 'HIGH' },
  });
  assert.equal(roleOnly.status, 403, JSON.stringify(roleOnly.body));
  assert.equal(roleOnly.body.error.code, 'HIGH_RISK_APPROVAL_REQUIRED');

  const highApproved = await call('POST', '/api/v1/tools/tool.s3.b/bindings', {
    auth: adminA,
    body: { connectorId: 'conn.s3.a', toolVersionId: 'tool.s3.b@1.0.0', schemaVersionId: 'schema.s3.a@1.0.0', riskLevel: 'HIGH' },
  });
  assert.equal(highApproved.status, 200, JSON.stringify(highApproved.body));
  assert.equal(highApproved.body.riskLevel, 'HIGH');
  assert.equal(highApproved.body.highRiskApprover, 'u.admin-a');

  const crossTenantSchema = await call('POST', '/api/v1/tools/tool.s3.a/bindings', {
    body: { connectorId: 'conn.s3.a', toolVersionId: 'tool.s3.a@1.0.0', schemaVersionId: 'schema.s3.b@1.0.0' },
  });
  assert.equal(crossTenantSchema.status, 404, 'cross-tenant schema without share must project 404');
});

test('S3 Discovery：固定夹具生成建议；第二次运行识别字段删除并提升风险', async () => {
  const first = await call('POST', '/api/v1/connectors/conn.s3.disco/discovery-runs', {
    body: {
      mode: 'fixture',
      snapshot: { tables: [{ name: 'orders', columns: [{ name: 'id', type: 'uuid', nullable: false }, { name: 'amount', type: 'numeric', nullable: false }] }] },
    },
  });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.status, 'COMPLETED');
  assert.equal(first.body.externalSystemCalled, false);
  assert.equal(first.body.environmentClass, 'E0');
  assert.equal(first.body.diff.added, 2);
  assert.equal(first.body.proposals.length, 1);
  const proposal = first.body.proposals[0];
  assert.equal(proposal.status, 'pending');
  assert.equal(proposal.riskLevel, 'MEDIUM');
  assert.equal(proposal.suggestedAction, 'CREATE_NEW_DRAFT');
  assert.equal(proposal.discoveryRunId, first.body.discoveryRunId);

  const second = await call('POST', '/api/v1/connectors/conn.s3.disco/discovery-runs', {
    body: {
      mode: 'fixture',
      snapshot: { tables: [{ name: 'orders', columns: [{ name: 'id', type: 'uuid', nullable: false }, { name: 'note', type: 'text', nullable: true }] }] },
    },
  });
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.equal(second.body.diff.removed, 1);
  assert.equal(second.body.diff.added, 1);
  const highProposal = second.body.proposals[0];
  assert.equal(highProposal.riskLevel, 'HIGH');
  assert.equal(highProposal.riskDelta, 'INCREASED');

  const live = await call('POST', '/api/v1/connectors/conn.s3.disco/discovery-runs', { body: { mode: 'live' } });
  assert.equal(live.status, 501);
  assert.equal(live.body.error.code, 'DISCOVERY_EXTERNAL_NOT_CONFIGURED');
});

test('S3 Proposal：采纳只创建 Draft；HIGH 风险需管理员；重复采纳幂等', async () => {
  // 独立连接器：先建基线快照（id, note），第二次发现删除 note 并新增字段 → HIGH risk。
  const baseline = await call('POST', '/api/v1/connectors/conn.s3.prop/discovery-runs', {
    body: { mode: 'fixture', snapshot: { tables: [{ name: 'orders', columns: [{ name: 'id', type: 'uuid', nullable: false }, { name: 'note', type: 'text', nullable: true }] }] } },
  });
  assert.equal(baseline.status, 200, JSON.stringify(baseline.body));
  const run = await call('POST', '/api/v1/connectors/conn.s3.prop/discovery-runs', {
    body: {
      mode: 'fixture',
      snapshot: { tables: [{ name: 'orders', columns: [{ name: 'id', type: 'uuid', nullable: false }, { name: 'amount', type: 'numeric', nullable: false }, { name: 'memo', type: 'text', nullable: true }] }] },
    },
  });
  assert.equal(run.status, 200, JSON.stringify(run.body));
  assert.equal(run.body.diff.removed, 1);
  const proposalId = run.body.proposals[0].proposalId;
  assert.equal(run.body.proposals[0].riskLevel, 'HIGH');

  const denied = await call('POST', `/api/v1/proposals/${encode(proposalId)}/accept`, { body: { assetId: 'tool.s3.b' } });
  assert.equal(denied.status, 403, JSON.stringify(denied.body));
  assert.equal(denied.body.error.code, 'HIGH_RISK_APPROVAL_REQUIRED');

  const accepted = await call('POST', `/api/v1/proposals/${encode(proposalId)}/accept`, { auth: adminA, body: { assetId: 'tool.s3.b', draftId: 'draft.s3.adopted' } });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  assert.equal(accepted.body.status, 'accepted');
  assert.equal(accepted.body.draftId, 'draft.s3.adopted');
  assert.equal(accepted.body.frozenVersionCreated, false);
  assert.equal((await rawPool.query("SELECT count(*)::int AS n FROM asset_version WHERE asset_id='tool.s3.b'")).rows[0].n, 1, 'proposal adoption must not create a frozen version');

  const replay = await call('POST', `/api/v1/proposals/${encode(proposalId)}/accept`, { auth: adminA, body: { assetId: 'tool.s3.b', draftId: 'draft.s3.other' } });
  assert.equal(replay.status, 200);
  assert.equal(replay.body.idempotentReplay, true);
  assert.equal(replay.body.draftId, 'draft.s3.adopted');
  assert.equal((await rawPool.query("SELECT count(*)::int AS n FROM asset_drafts WHERE asset_id='tool.s3.b'")).rows[0].n, 1);
});

test('S3 Reevaluation：风险失效→重评；只有匹配 inputDigest 的 PASSED 评估恢复 CURRENT', async () => {
  const details = await call('GET', '/api/v1/tools/tool.s3.a/details');
  const binding = details.body.bindings[0];
  const reevaluate = await call('POST', '/api/v1/tools/tool.s3.a/reevaluate', { body: { reasonCode: 'RISK_LEVEL_INCREASED' } });
  assert.equal(reevaluate.status, 200, JSON.stringify(reevaluate.body));
  assert.equal(reevaluate.body.state, 'REEVALUATION_REQUIRED');
  assert.ok(reevaluate.body.eventIds.length >= 1);

  const afterReeval = await call('GET', '/api/v1/tools/tool.s3.a/reevaluations');
  assert.equal(afterReeval.status, 200);
  assert.ok(afterReeval.body.invalidated.some((item) => item.bindingId === binding.bindingId));

  const mismatch = await call('POST', '/api/v1/tools/tool.s3.a/evaluations', {
    body: { evaluationId: 'eval.s3.bad', inputDigest: `sha256:${'e'.repeat(64)}`, result: 'PASSED' },
  });
  assert.equal(mismatch.status, 422);
  assert.equal(mismatch.body.error.code, 'TOOL_EVALUATION_BINDING_MISMATCH');

  const fresh = await call('GET', '/api/v1/tools/tool.s3.a/details');
  const current = fresh.body.bindings.find((item) => item.bindingId === binding.bindingId);
  const passed = await call('POST', '/api/v1/tools/tool.s3.a/evaluations', {
    body: { evaluationId: 'eval.s3.pass', inputDigest: current.inputDigest, result: 'PASSED', revision: current.revision },
  });
  assert.equal(passed.status, 200, JSON.stringify(passed.body));
  assert.equal(passed.body.evaluationStatus, 'CURRENT');
  assert.equal(passed.body.lastEvaluationId, 'eval.s3.pass');
});

test('S3 Health：分层健康聚合；无执行证据的 runtime=UNKNOWN；E0 标签', async () => {
  const recorded = await call('POST', '/api/v1/tools/tool.s3.a/health-checks', {
    body: { layers: [{ layer: 'config', status: 'HEALTHY' }, { layer: 'connectivity', status: 'DEGRADED', reason: 'timeout in fixture' }] },
  });
  assert.equal(recorded.status, 200, JSON.stringify(recorded.body));
  assert.equal(recorded.body.externalSystemCalled, false);
  assert.equal(recorded.body.environmentClass, 'E0');

  await rawPool.query(
    `INSERT INTO asset_health_snapshots (id, tenant_id, subject_type, subject_id, layer, status, reason, environment_class, external_system_called)
     VALUES ('ahs.s3.conn','tenant-a','connector','conn.s3.a','connectivity','HEALTHY',NULL,'E0',false)`,
  );
  const health = await call('GET', '/api/v1/tools/tool.s3.a/health');
  assert.equal(health.status, 200, JSON.stringify(health.body));
  assert.equal(health.body.tool.status, 'DEGRADED');
  assert.equal(health.body.connector.status, 'HEALTHY');
  assert.equal(health.body.runtime.status, 'UNKNOWN');
  assert.equal(health.body.runtime.reason, 'no recent execution');
  assert.equal(health.body.environmentClass, 'E0');
  assert.equal(health.body.externalSystemCalled, false);

  const live = await call('POST', '/api/v1/tools/tool.s3.a/health-checks', { body: { mode: 'live', layers: [{ layer: 'runtime', status: 'HEALTHY' }] } });
  assert.equal(live.status, 501);
  assert.equal(live.body.error.code, 'HEALTH_EXTERNAL_NOT_CONFIGURED');
});
