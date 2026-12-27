// GAPA-M1-6.2：legacy connector（无 draftId）与 modeling/sessions 的授权边界。
// 真实 PostgreSQL（embedded-postgres）+ 全量迁移；AUTH_DISABLED=false。
// 本文件只证明本卡接入的 Action/PDP/Decision/审计与租户边界，不宣称 M1 通过。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import Fastify from 'fastify';
import EmbeddedPostgres, { freePort } from './embedded-pg-lifecycle.mjs';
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
// 有 ast.draft.read、没有 ast.draft.update，也不是资产 owner：同租户默认只有 VIEW。
const readerA = { userId: 'u.reader-a', roles: ['viewer'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };

const MODELING_BODY = (name) => ({
  name,
  source: { connectionRef: 'conn.erp', secretRef: 'secretref.erp' },
  facts: { tables: [{ name: 'work_orders', columns: [{ name: 'id', type: 'text' }] }] },
});

let epg;
let pool;
let app;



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
  let port = await freePort();
  epg = new EmbeddedPostgres({
    databaseDir: PG_DIR, user: USER, password: PASS, port, persistent: false,
    // 本机 Windows 默认 locale 为 Chinese_China.936，initdb 会据此选非 UTF8 编码；
    // 固定 C locale + UTF8，与 CI/Linux 口径一致。
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
  });
  await epg.initialise();
  await epg.start();
  port = epg.options.port;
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

async function ensurePolicy(subject, resource, action) {
  await pool.query(
    `INSERT INTO policy (subject, resource, action, data_scope, effect)
     SELECT $1, $2, $3, NULL, 'allow'
      WHERE NOT EXISTS (
        SELECT 1 FROM policy WHERE subject = $1 AND resource = $2 AND action = $3 AND effect = 'allow'
      )`,
    [subject, resource, action],
  );
}

async function seedConnectorDraft({ assetId, draftId, tenantId, owner, name }) {
  await pool.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind)
     VALUES ($1, 'connector', $2, $3, $4, 'draft', 'connector')`,
    [assetId, name, owner, tenantId],
  );
  await pool.query(
    `INSERT INTO asset_drafts (id, asset_id, content, revision, updated_by)
     VALUES ($1, $2, $3::jsonb, 1, $4)`,
    [draftId, assetId, JSON.stringify({ schema: { type: 'database' } }), owner],
  );
}

test('health-check/test-connection：草稿绑定的读授权调用方仍被写门拒绝，同租户 EDIT 对照可写且拒绝响应不带 secret', async () => {
  // 契约边界：draft_id 为空的 legacy 行，读和 health-check 都是同一动作 ast.connector.manage，
  // 因此「能读 legacy 行」的主体也能跑 health-check。读/写分离在草稿绑定路径：
  // 读走 ast.draft.read + VIEW，health-check/test-connection 走 ast.draft.update + EDIT。
  await ensurePolicy('viewer', 'asset-draft:*', 'ast.draft.read');
  await ensurePolicy('operator', 'asset-draft:*', 'ast.draft.read');
  await ensurePolicy('operator', 'asset-draft:*', 'ast.draft.update');

  const assetId = 'asset.m162.health';
  const draftId = 'draft.m162.health';
  const connectorId = 'connector.m162.health';
  const secret = 'secretref.m162.health-only';
  await seedConnectorDraft({
    assetId, draftId, tenantId: 'tenant-a', owner: operatorA.userId, name: 'Health reader fixture',
  });
  await pool.query(
    `INSERT INTO connector
       (id, name, type, endpoint, status, database_config, auth_type, secret_ref, description, tenant_id, draft_id)
     VALUES ($1, $2, 'postgresql', 'http://health-a.internal', 'unknown', $3::jsonb, 'none', $4, 'tenant a health', 'tenant-a', $5)`,
    [connectorId, 'conn.m162.health', JSON.stringify({ host: 'health-a-db' }), secret, draftId],
  );

  const readPath = `/api/v1/connectors/${encodeURIComponent(connectorId)}`;
  const historyPath = `${readPath}/health-history`;
  const healthPath = `${readPath}/health-check`;
  const testPath = `${readPath}/test-connection`;
  const read = await call('GET', readPath, { auth: readerA });
  assert.equal(read.status, 200, JSON.stringify(read.body));
  assert.equal(read.body.id, connectorId);
  assert.equal(read.body.tenant_id, 'tenant-a');
  assert.equal(read.body.draft_id, draftId);
  assert.equal(read.body.secret_ref, secret, '读授权必须真正读到本租户行，而不是空 200');

  const history = await call('GET', historyPath, { auth: readerA });
  assert.equal(history.status, 200, JSON.stringify(history.body));
  assert.equal(history.body.connectorId, connectorId);
  assert.deepEqual(history.body.items, []);

  const readPermitsBefore = await count(
    `SELECT count(*)::int AS n FROM authorization_decisions
      WHERE action = 'ast.draft.read' AND decision = 'PERMIT' AND subject = $1`,
    [readerA.userId],
  );
  assert.ok(readPermitsBefore >= 1, '读路由必须已经留下 ast.draft.read PERMIT');

  const snapshotsBefore = await count(
    'SELECT count(*)::int AS n FROM connector_health_snapshots WHERE connector_id = $1',
    [connectorId],
  );
  const rowBefore = (await pool.query(
    'SELECT status, secret_ref, draft_id, endpoint FROM connector WHERE id = $1',
    [connectorId],
  )).rows[0];

  for (const path of [healthPath, testPath]) {
    const denied = await call('POST', path, { auth: readerA });
    assert.equal(denied.status, 403, `${path}: ${JSON.stringify(denied.body)}`);
    assert.equal(denied.body.error.code, 'ACTION_DENIED');
    assert.match(denied.body.error.decisionId, /^dec_/);
    const serialized = JSON.stringify(denied.body);
    assert.equal(serialized.includes(secret), false, serialized);
    assert.equal(serialized.includes(connectorId), false, serialized);
    assert.equal(denied.body.secret_ref, undefined);
    assert.equal(denied.body.id, undefined);
  }
  assert.equal(await count(
    'SELECT count(*)::int AS n FROM connector_health_snapshots WHERE connector_id = $1',
    [connectorId],
  ), snapshotsBefore);
  const rowAfterDeny = (await pool.query(
    'SELECT status, secret_ref, draft_id, endpoint FROM connector WHERE id = $1',
    [connectorId],
  )).rows[0];
  assert.deepEqual(rowAfterDeny, rowBefore);
  assert.ok(await count(
    `SELECT count(*)::int AS n FROM authorization_decisions
      WHERE action = 'ast.draft.update' AND decision = 'DENY' AND subject = $1`,
    [readerA.userId],
  ) >= 2);
  assert.ok(await count(
    `SELECT count(*)::int AS n FROM asset_audit_event
      WHERE action = 'ast.draft.update' AND outcome = 'DENY' AND resource_id = $1`,
    [draftId],
  ) >= 2);

  // 同一读者补上写动作策略后仍只有 VIEW：写门改由资产权限拒绝，读路由继续允许。
  await ensurePolicy('viewer', 'asset-draft:*', 'ast.draft.update');
  const stillReads = await call('GET', historyPath, { auth: readerA });
  assert.equal(stillReads.status, 200, JSON.stringify(stillReads.body));
  const viewOnly = await call('POST', healthPath, { auth: readerA });
  assert.equal(viewOnly.status, 403, JSON.stringify(viewOnly.body));
  assert.equal(viewOnly.body.error.code, 'ASSET_PERMISSION_DENIED');
  assert.match(viewOnly.body.error.decisionId, /^dec_/);
  assert.equal(JSON.stringify(viewOnly.body).includes(secret), false);
  assert.equal(await count(
    'SELECT count(*)::int AS n FROM connector_health_snapshots WHERE connector_id = $1',
    [connectorId],
  ), snapshotsBefore);
  assert.equal((await pool.query('SELECT status FROM connector WHERE id = $1', [connectorId])).rows[0].status, 'unknown');

  const allowed = await call('POST', healthPath, { auth: operatorA });
  assert.equal(allowed.status, 200, JSON.stringify(allowed.body));
  assert.equal(allowed.body.connector_id, connectorId);
  assert.equal(allowed.body.status, 'healthy');
  assert.equal(await count(
    'SELECT count(*)::int AS n FROM connector_health_snapshots WHERE connector_id = $1',
    [connectorId],
  ), snapshotsBefore + 1);
  assert.equal((await pool.query('SELECT status FROM connector WHERE id = $1', [connectorId])).rows[0].status, 'up');
  assert.equal((await pool.query('SELECT secret_ref FROM connector WHERE id = $1', [connectorId])).rows[0].secret_ref, secret);
});

test('draftId：跨租户不能读、改或用同名草稿接管另一租户的连接，同租户对照可以绑定自己的 draftId', async () => {
  await ensurePolicy('operator', 'asset-draft:*', 'ast.draft.read');
  await ensurePolicy('operator', 'asset-draft:*', 'ast.draft.update');

  const name = 'conn.m162.takeover';
  const secret = 'secretref.m162.takeover-a';
  const draftA = 'draft.m162.takeA';
  const draftB = 'draft.m162.takeB';
  await seedConnectorDraft({
    assetId: 'asset.m162.takeA', draftId: draftA, tenantId: 'tenant-a', owner: operatorA.userId, name: 'Takeover A',
  });
  await seedConnectorDraft({
    assetId: 'asset.m162.takeB', draftId: draftB, tenantId: 'tenant-b', owner: operatorB.userId, name: 'Takeover B',
  });

  const created = await call('POST', '/api/v1/connectors', {
    auth: operatorA,
    body: {
      name,
      draftId: draftA,
      type: 'postgresql',
      endpoint: 'http://takeover-a.internal',
      databaseConfig: { host: 'takeover-a-db' },
      secretRef: secret,
    },
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.tenant_id, 'tenant-a');
  assert.equal(created.body.draft_id, draftA);
  assert.equal(created.body.secret_ref, secret);
  const connectorId = created.body.id;

  const rowSql = `SELECT id, tenant_id, draft_id, secret_ref, endpoint, status, database_config
                    FROM connector WHERE name = $1`;
  const owned = (await pool.query(rowSql, [name])).rows[0];
  assert.equal(owned.id, connectorId);

  // 同租户再次用自己的 draftId：幂等返回本行，不改 secret。
  const sameTenant = await call('POST', '/api/v1/connectors', {
    auth: operatorA,
    body: { name, draftId: draftA, type: 'postgresql', endpoint: 'http://takeover-a-replay.internal', secretRef: 'secretref.m162.replay' },
  });
  assert.equal(sameTenant.status, 200, JSON.stringify(sameTenant.body));
  assert.equal(sameTenant.body.id, connectorId);
  assert.equal(sameTenant.body.draft_id, draftA);
  assert.equal(sameTenant.body.secret_ref, secret);
  assert.equal(sameTenant.body.endpoint, 'http://takeover-a.internal');

  const missingDraft = await call('POST', '/api/v1/connectors', {
    auth: operatorB,
    body: { name, draftId: 'draft.m162.missing', type: 'postgresql' },
  });
  const foreignDraft = await call('POST', '/api/v1/connectors', {
    auth: operatorB,
    body: { name, draftId: draftA, type: 'postgresql', endpoint: 'http://attacker.internal', secretRef: 'secretref.m162.attacker' },
  });
  assert.equal(foreignDraft.status, 404, JSON.stringify(foreignDraft.body));
  assert.equal(foreignDraft.body.error.code, 'DRAFT_NOT_FOUND');
  assert.equal(foreignDraft.body.error.decisionId, undefined);
  assert.deepEqual(foreignDraft.body, missingDraft.body);
  assert.equal(JSON.stringify(foreignDraft.body).includes(secret), false);
  assert.equal(JSON.stringify(foreignDraft.body).includes(connectorId), false);

  const claimByOwnDraft = await call('POST', '/api/v1/connectors', {
    auth: operatorB,
    body: {
      name,
      draftId: draftB,
      type: 'postgresql',
      endpoint: 'http://attacker.internal',
      databaseConfig: { host: 'attacker-db' },
      secretRef: 'secretref.m162.attacker',
    },
  });
  assert.equal(claimByOwnDraft.status, 409, JSON.stringify(claimByOwnDraft.body));
  assert.equal(claimByOwnDraft.body.error.code, 'CONNECTOR_NAME_CONFLICT');
  const claimText = JSON.stringify(claimByOwnDraft.body);
  assert.equal(claimText.includes(secret), false, claimText);
  assert.equal(claimText.includes(connectorId), false, claimText);
  assert.equal(claimByOwnDraft.body.secret_ref, undefined);
  assert.equal(claimByOwnDraft.body.id, undefined);
  assert.equal(claimByOwnDraft.body.tenant_id, undefined);

  const foreignRead = await call('GET', `/api/v1/connectors/${encodeURIComponent(connectorId)}`, { auth: operatorB });
  const foreignByDraft = await call('GET', `/api/v1/connectors/${encodeURIComponent(draftA)}`, { auth: operatorB });
  for (const res of [foreignRead, foreignByDraft]) {
    assert.equal(res.status, 404, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'DRAFT_NOT_FOUND');
    assert.equal(res.body.error.decisionId, undefined);
    assert.equal(JSON.stringify(res.body).includes(secret), false);
    assert.equal(JSON.stringify(res.body).includes(connectorId), false);
  }
  const missingConnector = await call('GET', '/api/v1/connectors/connector.m162.missing', { auth: operatorB });
  assert.equal(missingConnector.status, 404, JSON.stringify(missingConnector.body));
  assert.equal(missingConnector.body.error.code, 'CONNECTOR_NOT_FOUND');

  const beforeWrite = (await pool.query(rowSql, [name])).rows[0];
  const foreignPut = await call('PUT', `/api/v1/connectors/${encodeURIComponent(connectorId)}`, {
    auth: operatorB,
    body: { endpoint: 'http://attacker.internal', secretRef: 'secretref.m162.attacker' },
  });
  const foreignHealth = await call('POST', `/api/v1/connectors/${encodeURIComponent(connectorId)}/health-check`, { auth: operatorB });
  for (const res of [foreignPut, foreignHealth]) {
    assert.equal(res.status, 404, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'DRAFT_NOT_FOUND');
    assert.equal(res.body.error.decisionId, undefined);
    assert.equal(JSON.stringify(res.body).includes(secret), false);
  }
  assert.equal(await count('SELECT count(*)::int AS n FROM connector_health_snapshots WHERE connector_id = $1', [connectorId]), 0);
  const afterWrite = (await pool.query(rowSql, [name])).rows[0];
  assert.deepEqual(afterWrite, beforeWrite);
  assert.equal(await count('SELECT count(*)::int AS n FROM connector WHERE name = $1', [name]), 1);

  const ownerRead = await call('GET', `/api/v1/connectors/${encodeURIComponent(connectorId)}`, { auth: operatorA });
  assert.equal(ownerRead.status, 200, JSON.stringify(ownerRead.body));
  assert.equal(ownerRead.body.secret_ref, secret);
  assert.equal(ownerRead.body.draft_id, draftA);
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
