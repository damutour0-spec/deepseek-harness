// Connector Studio「Connector not found」回归：
//   新建 Connector 只创建 AssetDraft 时，连接配置页 GET /api/v1/connectors/{draftId} 会 404；
//   修复后 POST /api/v1/connectors（带 draftId）创建实体，并以 draft_id 解析同一实体。
// 覆盖：404 前置状态 → 自动创建字段 → 按 draftId 读取/更新/测试连接 →
//       重复创建幂等 → 同一资产新草稿复用 → 校验通过后可冻结版本 → 跨资产同名拒绝。
// 真实 PostgreSQL（embedded-postgres）+ 全量迁移；测试夹具不代表生产连接验收。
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
import { registerAssetProduction } from '../src/asset-production.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_connector_studio_test';
const USER = 'mfg';
const PASS = 'mfg';
const DATA_DIR = join(HERE, `../.pgdata-test-connector-${process.pid}`);
const previousAuthDisabled = process.env.AUTH_DISABLED;

const ASSET_ID = 'connector.erp';
const ASSET_NAME = 'ERP数据库';
const DRAFT_A = 'draft.1794983043935';
const DRAFT_B = 'draft.1794983044000';

const connectorContent = () => ({
  schema: {
    type: 'database',
    host: '',
    port: 5432,
    database: '',
    username: '',
    password: '',
    displayName: 'erp',
    owner: '',
    tags: [],
  },
  deps: [],
  acl: {},
  source: { studio: 'connector', studioValidationRequired: true },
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

async function call(method, path, body) {
  const response = await app.inject({
    method,
    url: path,
    ...(body === undefined ? {} : { payload: body }),
  });
  const text = response.body;
  return { status: response.statusCode, body: text ? JSON.parse(text) : null };
}

async function seedDraft(draftId) {
  await pool.query(
    `INSERT INTO asset_drafts (id, asset_id, content, revision, updated_by)
     VALUES ($1,$2,$3,1,'dev')`,
    [draftId, ASSET_ID, JSON.stringify(connectorContent())],
  );
}

before(async () => {
  process.env.AUTH_DISABLED = 'true';
  const port = await freePort();
  epg = new EmbeddedPostgres({ databaseDir: DATA_DIR, user: USER, password: PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);

  const client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  await client.connect();
  await runMigrations(client);
  await client.end();

  pool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  await pool.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status)
     VALUES ($1,'connector',$2,'dev','default','draft')`,
    [ASSET_ID, ASSET_NAME],
  );
  await seedDraft(DRAFT_A);

  app = Fastify();
  registerConnectorStudio(app, pool);
  registerDomainStudios(app, pool);
  registerAssetProduction(app, pool);
  await app.ready();
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  rmSync(DATA_DIR, { recursive: true, force: true });
  if (previousAuthDisabled === undefined) delete process.env.AUTH_DISABLED;
  else process.env.AUTH_DISABLED = previousAuthDisabled;
});

test('新建 Connector 草稿时实体 404，POST 后以 draftId 可读、可改、可测连接', async () => {
  const missing = await call('GET', `/api/v1/connectors/${DRAFT_A}`);
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error.code, 'CONNECTOR_NOT_FOUND');

  const created = await call('POST', '/api/v1/connectors', {
    name: ASSET_NAME,
    draftId: DRAFT_A,
    type: 'postgresql',
    authType: 'none',
    description: '',
    databaseConfig: { host: '', port: 5432, database: '', username: '', ssl: false },
    config: {},
  });
  assert.equal(created.status, 200);
  assert.equal(created.body.name, ASSET_NAME);
  assert.equal(created.body.draft_id, DRAFT_A);
  assert.equal(created.body.database_config.port, 5432);
  const connectorId = created.body.id;

  const loaded = await call('GET', `/api/v1/connectors/${DRAFT_A}`);
  assert.equal(loaded.status, 200);
  assert.equal(loaded.body.id, connectorId);
  assert.deepEqual(loaded.body.recentSnapshots, []);

  const updated = await call('PUT', `/api/v1/connectors/${DRAFT_A}`, {
    databaseConfig: { host: '10.20.30.40', port: 5432, database: 'mes_production', username: 'reader', ssl: false },
    description: 'ERP 主库',
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.database_config.host, '10.20.30.40');
  assert.equal(updated.body.description, 'ERP 主库');

  const tested = await call('POST', `/api/v1/connectors/${DRAFT_A}/test-connection`);
  assert.equal(tested.status, 200);
  assert.equal(tested.body.status, 'ok');
  assert.equal(tested.body.connectorId, connectorId);

  const health = await call('GET', `/api/v1/connectors/${DRAFT_A}/health-history`);
  assert.equal(health.status, 200);
  assert.equal(health.body.connectorId, connectorId);
  assert.ok(health.body.items.length >= 1);
});

test('重复 POST 保持幂等，同一资产的新草稿复用同一连接实体', async () => {
  const first = await call('GET', `/api/v1/connectors/${DRAFT_A}`);
  const again = await call('POST', '/api/v1/connectors', {
    name: ASSET_NAME,
    draftId: DRAFT_A,
    type: 'postgresql',
    databaseConfig: { host: '', port: 5432, database: '', username: '', ssl: false },
  });
  assert.equal(again.status, 200);
  assert.equal(again.body.id, first.body.id);

  const rows = await pool.query('SELECT count(*)::int AS count FROM connector WHERE name = $1', [ASSET_NAME]);
  assert.equal(rows.rows[0].count, 1);

  await seedDraft(DRAFT_B);
  const reused = await call('POST', '/api/v1/connectors', {
    name: ASSET_NAME,
    draftId: DRAFT_B,
    type: 'postgresql',
    databaseConfig: { host: '', port: 5432, database: '', username: '', ssl: false },
  });
  assert.equal(reused.status, 200);
  assert.equal(reused.body.id, first.body.id);
  assert.equal(reused.body.draft_id, DRAFT_B);
  // 复用不能覆盖已有连接配置。
  assert.equal(reused.body.database_config.host, '10.20.30.40');

  const byDraftB = await call('GET', `/api/v1/connectors/${DRAFT_B}`);
  assert.equal(byDraftB.status, 200);
  assert.equal(byDraftB.body.id, first.body.id);
});

test('Connector 草稿保存后可校验并冻结版本', async () => {
  const saved = await call('PUT', `/api/v1/assets/${ASSET_ID}/drafts/${DRAFT_B}`, {
    revision: 1,
    content: connectorContent(),
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.revision, 2);

  const validation = await call('POST', `/api/v1/studio/drafts/${DRAFT_B}/validate`, { createdBy: 'dev' });
  assert.equal(validation.status, 200);
  assert.equal(validation.body.status, 'passed');
  assert.equal(validation.body.draft_revision, 2);

  const frozen = await call('POST', `/api/v1/studio/drafts/${DRAFT_B}/freeze`, {
    revision: 2,
    version: '1.0.0',
    createdBy: 'dev',
  });
  assert.equal(frozen.status, 200);
  assert.equal(frozen.body.id, `${ASSET_ID}@1.0.0`);
});

test('不同资产复用同名 Connector 时拒绝接管', async () => {
  await pool.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status)
     VALUES ('connector.other','connector',$1,'dev','default','draft')`,
    [ASSET_NAME],
  );
  await pool.query(
    `INSERT INTO asset_drafts (id, asset_id, content, revision, updated_by)
     VALUES ('draft.other',$1,$2,1,'dev')`,
    ['connector.other', JSON.stringify(connectorContent())],
  );

  const conflict = await call('POST', '/api/v1/connectors', {
    name: ASSET_NAME,
    draftId: 'draft.other',
    type: 'postgresql',
    databaseConfig: { host: '', port: 5432, database: '', username: '', ssl: false },
  });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.error.code, 'CONNECTOR_NAME_CONFLICT');
});

test('名称被已删除草稿占用时允许接管，避免同名死锁', async () => {
  const orphanName = 'orphan-connector-name';
  await pool.query(
    `INSERT INTO connector (id, name, type, status, database_config, auth_type, tenant_id, connector_version, config, draft_id)
     VALUES ('connector.orphan',$1,'postgresql','unknown','{}','none','default','0.0.0','{}','draft.gone')`,
    [orphanName],
  );
  await pool.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status)
     VALUES ('connector.takeover','connector','Takeover','dev','default','draft')`,
  );
  await pool.query(
    `INSERT INTO asset_drafts (id, asset_id, content, revision, updated_by)
     VALUES ('draft.takeover','connector.takeover',$1,1,'dev')`,
    [JSON.stringify(connectorContent())],
  );

  const reused = await call('POST', '/api/v1/connectors', {
    name: orphanName,
    draftId: 'draft.takeover',
    type: 'postgresql',
    databaseConfig: { host: '', port: 5432, database: '', username: '', ssl: false },
  });
  assert.equal(reused.status, 200, JSON.stringify(reused.body));
  assert.equal(reused.body.draft_id, 'draft.takeover');
  assert.equal(reused.body.name, orphanName);
});
