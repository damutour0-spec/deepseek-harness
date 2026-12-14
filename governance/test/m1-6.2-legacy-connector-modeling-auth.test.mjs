// GAPA-M1-6.2：legacy connector（无 draftId）与 modeling/sessions 的授权边界。
// 真实 PostgreSQL（embedded-postgres）+ 全量迁移；AUTH_DISABLED=false。
// 本文件只证明本卡接入的 Action/PDP/Decision/审计与租户边界，不宣称 M1 通过。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerConnectorStudio } from '../src/connector-studio.ts';
import { registerDomainStudios } from '../src/domain-studios.ts';
import { assertRegisteredSubresourceAction } from '../src/assets/subresource-boundary.ts';
import { resolveAction } from '../src/action-registry.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_m1_62_auth_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = join(HERE, `../.pgdata-test-m1-62-${process.pid}`);
const previousAuthDisabled = process.env.AUTH_DISABLED;

const operatorA = { userId: 'u.op-a', roles: ['operator'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const operatorB = { userId: 'u.op-b', roles: ['operator'], tenantIds: ['tenant-b'], defaultTenantId: 'tenant-b' };
const observerA = { userId: 'u.obs-a', roles: ['observer'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };

const MODELING_BODY = (name) => ({
  name,
  source: { connectionRef: 'conn.erp', secretRef: 'secretref.erp' },
  facts: { tables: [{ name: 'work_orders', columns: [{ name: 'id', type: 'text' }] }] },
});

let epg;
let pool;
let app;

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

async function call(method, path, options = {}) {
  const { auth, body } = options;
  const headers = {};
  if (auth !== undefined) headers['x-test-auth'] = JSON.stringify(auth);
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await app.inject({ method, url: path, headers, ...(body === undefined ? {} : { payload: body }) });
  const text = res.body;
  return { status: res.statusCode, body: text ? JSON.parse(text) : null };
}

const count = async (sql, params = []) => Number((await pool.query(sql, params)).rows[0].n);

before(async () => {
  process.env.AUTH_DISABLED = 'false';
  const port = await freePort();
  epg = new EmbeddedPostgres({
    databaseDir: PG_DIR, user: USER, password: PASS, port, persistent: false,
    // 本机 Windows 默认 locale 为 Chinese_China.936，initdb 会据此选非 UTF8 编码；
    // 固定 C locale + UTF8，与 CI/Linux 口径一致。
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
  });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);

  const client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  await client.connect();
  await runMigrations(client);
  await client.query(`INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES
    ('operator','connector:*','ast.connector.manage',NULL,'allow'),
    ('operator','modeling-session:*','ast.modeling.manage',NULL,'allow')`);
  await client.end();

  pool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 8 });
  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  registerConnectorStudio(app, pool);
  registerDomainStudios(app, pool);
  await app.ready();
}, { timeout: 180_000 });

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
  try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
});

test('未认证：connector 与 modeling 的读写都在读取/写入之前 401', async () => {
  const connectorWrite = await call('POST', '/api/v1/connectors', { body: { name: 'conn.anon' } });
  const connectorRead = await call('GET', '/api/v1/connectors/conn.anon');
  const connectorList = await call('GET', '/api/v1/connectors');
  const modelingWrite = await call('POST', '/api/v1/modeling/sessions', { body: MODELING_BODY('model.anon') });
  const modelingRead = await call('GET', '/api/v1/modeling/sessions/model.anon');
  const modelingList = await call('GET', '/api/v1/modeling/sessions');
  for (const res of [connectorWrite, connectorRead, connectorList, modelingWrite, modelingRead, modelingList]) {
    assert.equal(res.status, 401, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'HUMAN_IDENTITY_REQUIRED');
  }
  assert.equal(await count(`SELECT count(*)::int AS n FROM connector WHERE name='conn.anon'`), 0);
  assert.equal(await count(`SELECT count(*)::int AS n FROM modeling_sessions WHERE name='model.anon'`), 0);
});

test('legacy connector：租户取自 Principal，body 租户不能越权，允许/拒绝都有 Decision 与审计', async () => {
  const escape = await call('POST', '/api/v1/connectors', {
    auth: operatorA,
    body: { name: 'conn.legacy.a', tenantId: 'tenant-b' },
  });
  assert.equal(escape.status, 403, JSON.stringify(escape.body));
  assert.equal(escape.body.error.code, 'TENANT_ACCESS_DENIED');
  assert.equal(await count(`SELECT count(*)::int AS n FROM connector WHERE name='conn.legacy.a'`), 0);

  const created = await call('POST', '/api/v1/connectors', {
    auth: operatorA,
    body: { name: 'conn.legacy.a', type: 'postgresql', endpoint: 'http://a.internal', databaseConfig: { host: 'a-db' } },
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.tenant_id, 'tenant-a');
  assert.equal(created.body.draft_id, null);

  const paired = (await pool.query(
    `SELECT d.id, d.decision, d.tenant_id AS decision_tenant, e.outcome, e.tenant_id AS audit_tenant, e.decision_id
       FROM authorization_decisions d JOIN asset_audit_event e ON e.decision_id = d.id
      WHERE d.action='ast.connector.manage' AND d.subject=$1 AND d.resource=$2
      ORDER BY d.decided_at DESC, d.id DESC LIMIT 1`,
    [operatorA.userId, `connector:${created.body.id}`],
  )).rows[0];
  assert.ok(paired, 'expected a paired Decision/audit row');
  assert.equal(paired.decision, 'PERMIT');
  assert.equal(paired.outcome, 'SUCCEEDED');
  assert.equal(paired.decision_tenant, 'tenant-a');
  assert.equal(paired.audit_tenant, 'tenant-a');
  assert.equal(paired.decision_id, paired.id);

  const denied = await call('POST', '/api/v1/connectors', { auth: observerA, body: { name: 'conn.denied' } });
  assert.equal(denied.status, 403, JSON.stringify(denied.body));
  assert.equal(denied.body.error.code, 'ACTION_DENIED');
  assert.match(denied.body.error.decisionId, /^dec_/);
  assert.equal(await count(`SELECT count(*)::int AS n FROM connector WHERE name='conn.denied'`), 0);
  assert.ok(await count(
    `SELECT count(*)::int AS n FROM authorization_decisions WHERE action='ast.connector.manage' AND decision='DENY' AND subject=$1`,
    [observerA.userId],
  ) >= 1);
  assert.ok(await count(
    `SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.connector.manage' AND outcome='DENY'`,
  ) >= 1);
});

test('legacy connector：跨租户读/写/删都 404 且无副作用，列表按 Principal 租户下推', async () => {
  const createdA = (await pool.query(`SELECT id FROM connector WHERE name='conn.legacy.a'`)).rows[0];
  assert.ok(createdA, 'conn.legacy.a must exist from the previous allow test');
  const idA = createdA.id;

  const createdB = await call('POST', '/api/v1/connectors', {
    auth: operatorB,
    body: { name: 'conn.legacy.b', type: 'postgresql', endpoint: 'http://b.internal' },
  });
  assert.equal(createdB.status, 200, JSON.stringify(createdB.body));
  assert.equal(createdB.body.tenant_id, 'tenant-b');

  const foreign = await call('GET', `/api/v1/connectors/${encodeURIComponent(idA)}`, { auth: operatorB });
  const missing = await call('GET', '/api/v1/connectors/conn.no.such', { auth: operatorB });
  assert.equal(foreign.status, 404, JSON.stringify(foreign.body));
  assert.equal(missing.status, 404, JSON.stringify(missing.body));
  assert.deepEqual(foreign.body, missing.body);
  assert.equal(foreign.body.error.code, 'CONNECTOR_NOT_FOUND');
  assert.equal(foreign.body.error.decisionId, undefined);

  const before = (await pool.query(`SELECT endpoint, database_config FROM connector WHERE id=$1`, [idA])).rows[0];
  const write = await call('PUT', `/api/v1/connectors/${encodeURIComponent(idA)}`, {
    auth: operatorB,
    body: { endpoint: 'http://attacker', databaseConfig: { host: 'attacker-db' } },
  });
  assert.equal(write.status, 404, JSON.stringify(write.body));
  const remove = await call('DELETE', `/api/v1/connectors/${encodeURIComponent(idA)}`, { auth: operatorB });
  assert.equal(remove.status, 404, JSON.stringify(remove.body));
  const after = (await pool.query(`SELECT endpoint, database_config FROM connector WHERE id=$1`, [idA])).rows[0];
  assert.deepEqual(after, before);
  assert.ok(await count(
    `SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.connector.manage' AND outcome='DENY' AND safe_reason_code='CROSS_TENANT_WRITE_DENIED'`,
  ) >= 1);

  const listB = await call('GET', '/api/v1/connectors', { auth: operatorB });
  assert.equal(listB.status, 200, JSON.stringify(listB.body));
  const namesB = listB.body.items.map((item) => item.name);
  assert.ok(namesB.includes('conn.legacy.b'));
  assert.equal(namesB.includes('conn.legacy.a'), false);
  const listA = await call('GET', '/api/v1/connectors', { auth: operatorA });
  assert.ok(listA.body.items.every((item) => item.tenant_id === 'tenant-a'));
});

test('legacy connector：跨租户同名无 draftId upsert 409 fail-closed，不覆盖也不泄露对方行', async () => {
  const name = 'conn.shared-name';
  const createdA = await call('POST', '/api/v1/connectors', {
    auth: operatorA,
    body: {
      name,
      type: 'postgresql',
      endpoint: 'http://a-shared.internal',
      databaseConfig: { host: 'a-shared-db' },
      secretRef: 'secretref.tenant-a-only',
      description: 'tenant a owned',
    },
  });
  assert.equal(createdA.status, 200, JSON.stringify(createdA.body));
  assert.equal(createdA.body.tenant_id, 'tenant-a');
  assert.equal(createdA.body.secret_ref, 'secretref.tenant-a-only');

  const rowSql = `SELECT id, tenant_id, endpoint, database_config, secret_ref, description, draft_id, status
                    FROM connector WHERE name = $1`;
  const before = (await pool.query(rowSql, [name])).rows[0];
  assert.ok(before, 'tenant A row must exist');

  // 租户 B 用同名 POST：必须被拒，且响应不得包含 A 的行字段（尤其 secret_ref/id）。
  const crossTenant = await call('POST', '/api/v1/connectors', {
    auth: operatorB,
    body: {
      name,
      type: 'postgresql',
      endpoint: 'http://b-attacker.internal',
      databaseConfig: { host: 'b-attacker-db' },
      secretRef: 'secretref.tenant-b-attacker',
      description: 'attacker takeover',
    },
  });
  assert.equal(crossTenant.status, 409, JSON.stringify(crossTenant.body));
  assert.equal(crossTenant.body.error.code, 'CONNECTOR_NAME_TENANT_CONFLICT');
  const serialized = JSON.stringify(crossTenant.body);
  assert.equal(serialized.includes('secretref.tenant-a-only'), false);
  assert.equal(serialized.includes(before.id), false);
  assert.equal(crossTenant.body.secret_ref, undefined);
  assert.equal(crossTenant.body.tenant_id, undefined);
  assert.equal(crossTenant.body.id, undefined);

  // A 行必须逐字段不变（含 secret_ref/endpoint/database_config/status），且全局仍只有一行。
  const after = (await pool.query(rowSql, [name])).rows[0];
  assert.deepEqual(after, before);
  assert.equal(after.tenant_id, 'tenant-a');
  assert.equal(await count('SELECT count(*)::int AS n FROM connector WHERE name=$1', [name]), 1);

  // 同租户同名 upsert 保留原更新语义，跨租户防护不得误伤。
  const sameTenant = await call('POST', '/api/v1/connectors', {
    auth: operatorA,
    body: { name, type: 'postgresql', endpoint: 'http://a-shared-v2.internal', databaseConfig: { host: 'a-shared-v2' } },
  });
  assert.equal(sameTenant.status, 200, JSON.stringify(sameTenant.body));
  assert.equal(sameTenant.body.id, before.id);
  assert.equal(sameTenant.body.tenant_id, 'tenant-a');
  assert.equal(sameTenant.body.endpoint, 'http://a-shared-v2.internal');
  assert.equal(sameTenant.body.secret_ref, 'secretref.tenant-a-only');
  assert.equal(sameTenant.body.draft_id, null);
});

test('test-connection/health-check 是变更动作：VIEW 主体 403 且无健康快照/状态副作用', async () => {
  const row = (await pool.query(`SELECT id, status FROM connector WHERE name='conn.legacy.a'`)).rows[0];
  assert.ok(row, 'conn.legacy.a must exist from the previous allow test');

  for (const path of [`/api/v1/connectors/${encodeURIComponent(row.id)}/test-connection`,
    `/api/v1/connectors/${encodeURIComponent(row.id)}/health-check`]) {
    const snapshotBefore = await count(
      'SELECT count(*)::int AS n FROM connector_health_snapshots WHERE connector_id=$1', [row.id],
    );
    const denied = await call('POST', path, { auth: observerA });
    assert.equal(denied.status, 403, `${path}: ${JSON.stringify(denied.body)}`);
    assert.equal(denied.body.error.code, 'ACTION_DENIED');
    assert.match(denied.body.error.decisionId, /^dec_/);
    assert.equal(await count(
      'SELECT count(*)::int AS n FROM connector_health_snapshots WHERE connector_id=$1', [row.id],
    ), snapshotBefore);
    const current = (await pool.query('SELECT status, last_seen FROM connector WHERE id=$1', [row.id])).rows[0];
    assert.equal(current.status, row.status);
  }

  const allowed = await call('POST', `/api/v1/connectors/${encodeURIComponent(row.id)}/test-connection`, { auth: operatorA });
  assert.equal(allowed.status, 200, JSON.stringify(allowed.body));
  assert.ok(await count(
    'SELECT count(*)::int AS n FROM connector_health_snapshots WHERE connector_id=$1', [row.id],
  ) >= 1);
});

test('modeling sessions：租户取自 Principal，跨租户 404，允许/拒绝都有 Decision 与审计', async () => {
  const escape = await call('POST', '/api/v1/modeling/sessions', {
    auth: operatorA,
    body: { ...MODELING_BODY('model.escape'), tenantId: 'tenant-b' },
  });
  assert.equal(escape.status, 403, JSON.stringify(escape.body));
  assert.equal(escape.body.error.code, 'TENANT_ACCESS_DENIED');
  assert.equal(await count(`SELECT count(*)::int AS n FROM modeling_sessions WHERE name='model.escape'`), 0);

  const created = await call('POST', '/api/v1/modeling/sessions', { auth: operatorA, body: MODELING_BODY('model.a1') });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.tenant_id, 'tenant-a');
  const sessionId = created.body.id;

  const generated = await call('POST', `/api/v1/modeling/sessions/${sessionId}/generate`, {
    auth: operatorA,
    body: { revision: created.body.revision },
  });
  assert.equal(generated.status, 200, JSON.stringify(generated.body));
  assert.ok(await count(
    `SELECT count(*)::int AS n FROM authorization_decisions WHERE action='ast.modeling.manage' AND decision='PERMIT' AND subject=$1`,
    [operatorA.userId],
  ) >= 1);
  assert.ok(await count(
    `SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.modeling.manage' AND outcome='SUCCEEDED'`,
  ) >= 1);

  const denied = await call('POST', '/api/v1/modeling/sessions', { auth: observerA, body: MODELING_BODY('model.denied') });
  assert.equal(denied.status, 403, JSON.stringify(denied.body));
  assert.equal(denied.body.error.code, 'ACTION_DENIED');
  assert.match(denied.body.error.decisionId, /^dec_/);
  assert.equal(await count(`SELECT count(*)::int AS n FROM modeling_sessions WHERE name='model.denied'`), 0);

  const foreignRead = await call('GET', `/api/v1/modeling/sessions/${sessionId}`, { auth: operatorB });
  const foreignGenerate = await call('POST', `/api/v1/modeling/sessions/${sessionId}/generate`, { auth: operatorB, body: { revision: generated.body.revision } });
  for (const res of [foreignRead, foreignGenerate]) {
    assert.equal(res.status, 404, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'MODELING_SESSION_NOT_FOUND');
    assert.equal(res.body.error.decisionId, undefined);
  }

  const listA = await call('GET', '/api/v1/modeling/sessions', { auth: operatorA });
  assert.equal(listA.status, 200, JSON.stringify(listA.body));
  assert.ok(listA.body.items.some((item) => item.id === sessionId));
  const listB = await call('GET', '/api/v1/modeling/sessions', { auth: operatorB });
  assert.equal(listB.status, 200, JSON.stringify(listB.body));
  assert.deepEqual(listB.body.items, []);
});

test('modeling materialize：跨租户不创建资产，同租户只在会话租户下创建 asset_definition/asset_drafts', async () => {
  await pool.query(
    `INSERT INTO modeling_sessions
       (id,name,source,facts,fact_snapshot_id,fact_digest,parser_version,artifacts,candidates,validation,materialized,revision,created_by,tenant_id)
     VALUES ('model.m1.seed','Seeded','{}', $1::jsonb, 'dbfs.seed', 'sha256:${'a'.repeat(64)}', 'v1', $2::jsonb, $3::jsonb, $4::jsonb, '[]', 1, 'u.op-a', 'tenant-a')`,
    [
      JSON.stringify({ tables: [{ name: 'work_orders', columns: [{ name: 'id', type: 'text' }] }] }),
      JSON.stringify({ jsonSchema: { type: 'object' }, ontology: {}, shacl: { constraints: [] }, r2rml: { mappings: [] } }),
      JSON.stringify([{ id: 'c1', decision: 'confirmed' }]),
      JSON.stringify({ status: 'passed', revision: 1 }),
    ],
  );

  const cross = await call('POST', '/api/v1/modeling/sessions/model.m1.seed/materialize', {
    auth: operatorB,
    body: { assetPrefix: 'model.m1.seed' },
  });
  assert.equal(cross.status, 404, JSON.stringify(cross.body));
  assert.equal(cross.body.error.code, 'MODELING_SESSION_NOT_FOUND');
  assert.equal(await count(`SELECT count(*)::int AS n FROM asset_definition WHERE id LIKE 'model.m1.seed%'`), 0);

  const allowed = await call('POST', '/api/v1/modeling/sessions/model.m1.seed/materialize', {
    auth: operatorA,
    body: { assetPrefix: 'model.m1.seed' },
  });
  assert.equal(allowed.status, 200, JSON.stringify(allowed.body));
  assert.equal(allowed.body.items.length, 6);
  assert.ok(allowed.body.items.every((item) => item.status === 'draft'));
  assert.equal(await count(`SELECT count(*)::int AS n FROM asset_definition WHERE id LIKE 'model.m1.seed%'`), 6);
  assert.equal(await count(`SELECT count(*)::int AS n FROM asset_definition WHERE id LIKE 'model.m1.seed%' AND tenant_id='tenant-a'`), 6);
  assert.equal(await count(`SELECT count(*)::int AS n FROM asset_drafts d JOIN asset_definition a ON a.id=d.asset_id WHERE a.id LIKE 'model.m1.seed%'`), 6);

  const replay = await call('POST', '/api/v1/modeling/sessions/model.m1.seed/materialize', {
    auth: operatorA,
    body: { assetPrefix: 'model.m1.seed' },
  });
  assert.equal(replay.status, 409, JSON.stringify(replay.body));
  assert.equal(replay.body.error.code, 'MODELING_ALREADY_MATERIALIZED');
});

test('PDP 不可达：connector 与 modeling 都 503，且不新增 Decision/审计或业务行', async () => {
  const beforeDecisions = await count('SELECT count(*)::int AS n FROM authorization_decisions');
  const beforeAudits = await count('SELECT count(*)::int AS n FROM asset_audit_event');
  const beforeConnectors = await count('SELECT count(*)::int AS n FROM connector');
  const beforeSessions = await count('SELECT count(*)::int AS n FROM modeling_sessions');
  await pool.query('ALTER TABLE policy RENAME TO policy_m1_62_unavailable');
  try {
    const connector = await call('POST', '/api/v1/connectors', { auth: operatorA, body: { name: 'conn.pdp-down' } });
    assert.equal(connector.status, 503, JSON.stringify(connector.body));
    assert.equal(connector.body.error.code, 'AUTHORIZATION_UNAVAILABLE');
    assert.equal(connector.body.error.decisionId, undefined);

    const session = await call('POST', '/api/v1/modeling/sessions', { auth: operatorA, body: MODELING_BODY('model.pdp-down') });
    assert.equal(session.status, 503, JSON.stringify(session.body));
    assert.equal(session.body.error.code, 'AUTHORIZATION_UNAVAILABLE');
    assert.equal(session.body.error.decisionId, undefined);

    const list = await call('GET', '/api/v1/modeling/sessions', { auth: operatorA });
    assert.equal(list.status, 503, JSON.stringify(list.body));
    assert.equal(list.body.error.code, 'AUTHORIZATION_UNAVAILABLE');
  } finally {
    await pool.query('ALTER TABLE policy_m1_62_unavailable RENAME TO policy');
  }
  assert.equal(await count('SELECT count(*)::int AS n FROM authorization_decisions'), beforeDecisions);
  assert.equal(await count('SELECT count(*)::int AS n FROM asset_audit_event'), beforeAudits);
  assert.equal(await count('SELECT count(*)::int AS n FROM connector'), beforeConnectors);
  assert.equal(await count('SELECT count(*)::int AS n FROM modeling_sessions'), beforeSessions);
});

test('未注册 Action 在求值前 403，不写 Decision；注册的新 Action 为 active canonical', async () => {
  for (const action of ['ast.connector.manage', 'ast.modeling.manage']) {
    const resolved = resolveAction(action);
    assert.equal(resolved.kind, 'canonical', action);
    assert.equal(resolved.entry.status, 'active', action);
  }
  for (const action of ['ast.connector.create', 'ast.modeling.propose']) {
    assert.equal(resolveAction(action).kind, 'unregistered', action);
    assert.throws(
      () => assertRegisteredSubresourceAction(action),
      (error) => error.status === 403 && error.code === 'ACTION_NOT_REGISTERED',
    );
    assert.equal(await count(`SELECT count(*)::int AS n FROM authorization_decisions WHERE action=$1`, [action]), 0);
  }
});
