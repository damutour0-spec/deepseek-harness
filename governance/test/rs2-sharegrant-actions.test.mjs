// RS-2：锁住 ShareGrant 只读口径（A-1）。
// UI 预览文案与契约枚举只允许 ast.version.read / ast.content.read。
// 直接提交 consume、export 或旧 asset.* 必须被现有接口拒绝，且不写 share_grant。
// 本文件不改 share-grant 写入点、schema、pdp.ts 或 route-security.ts。
// 数据库：设置 RS2_DATABASE_URL 时使用该一次性库（Windows 上用 Docker Postgres 16）；
// 未设置时使用 embedded-postgres，供 Linux CI。不连接生产库。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerAssets } from '../src/assets.ts';
import { registerV1 } from '../src/v1.ts';
import { registerAssetProduction } from '../src/asset-production.ts';
import { registerAssetIdentityRoutes } from '../src/assets/routes.ts';
import { SHAREABLE_ACTIONS } from '../src/assets/access.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '../..');
const UI_PREVIEW = join(ROOT, '.tasks/review/EAAGP-001/ui-preview.md');
const SCHEMA = join(ROOT, '.tasks/review/EAAGP-001/data-contracts.schema.json');
const DB = 'mfg_rs2_share';
const USER = 'mfg';
const PASS = 'mfg';
const VERSION_ID = 'asset_a_skill@1.0.0';
const previousAuthDisabled = process.env.AUTH_DISABLED;

let epg;
let rawPool;
let app;
let baseUrl;

const ownerA = { userId: 'u.rs2.owner', roles: ['operator'], tenantIds: ['tenant_a'], defaultTenantId: 'tenant_a' };

const DAY = 24 * 60 * 60 * 1000;
const SHARE_EXPIRY = new Date(Date.now() + 7 * DAY).toISOString();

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
  let parsed = null;
  if (text) {
    try { parsed = JSON.parse(text); } catch { parsed = { raw: text }; }
  }
  return { status: res.status, headers: res.headers, body: parsed };
}

function shareBody(actions) {
  return {
    versionId: VERSION_ID,
    granteeTenantId: 'tenant_b',
    actions,
    expiresAt: SHARE_EXPIRY,
  };
}

async function grantCount() {
  return (await rawPool.query('SELECT count(*)::int AS n FROM share_grant WHERE version_id=$1', [VERSION_ID])).rows[0].n;
}

before(async () => {
  process.env.AUTH_DISABLED = 'false';
  const external = process.env.RS2_DATABASE_URL;
  if (external) {
    rawPool = new Pool({ connectionString: external, max: 6 });
    const client = await rawPool.connect();
    try { await runMigrations(client); } finally { client.release(); }
  } else {
    const port = await freePort();
    const dataDir = join(HERE, `../.pgdata-test-rs2-${process.pid}`);
    epg = new EmbeddedPostgres({ databaseDir: dataDir, user: USER, password: PASS, port, persistent: false });
    await epg.initialise();
    await epg.start();
    await epg.createDatabase(DB);
    const client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
    await client.connect();
    await runMigrations(client);
    await client.end();
    rawPool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 6 });
  }

  const owner = await rawPool.connect();
  try {
    // GAPA-R2-02: asset_version cleanup stays on the session owner. eaagp_app cannot DELETE.
    await owner.query('RESET ROLE');
    await owner.query('DELETE FROM share_grant WHERE version_id=$1', [VERSION_ID]);
    await owner.query('DELETE FROM asset_version WHERE id=$1', [VERSION_ID]);
    await owner.query("DELETE FROM asset_definition WHERE id='asset_a_skill'");
  } finally {
    owner.release();
  }
  await rawPool.query(`INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, tags, source, license)
    VALUES ('asset_a_skill','Skill','Alpha Skill','u.rs2.owner','tenant_a','active','skill','["safety"]','{}','MIT')`);
  await rawPool.query(`INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by)
    VALUES ($1,'asset_a_skill','1.0.0',$2,'{"name":"alpha"}','[]','{}','passed','u.rs2.owner')`,
    [VERSION_ID, `sha256:${'a'.repeat(64)}`]);

  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  registerAssets(app, rawPool);
  registerV1(app, rawPool);
  registerAssetProduction(app, rawPool);
  registerAssetIdentityRoutes(app, rawPool);
  await app.listen({ port: 0, host: '127.0.0.1' });
  baseUrl = `http://127.0.0.1:${app.server.address().port}`;
}, { timeout: 300_000 });

after(async () => {
  await app?.close().catch(() => {});
  await rawPool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
  try { rmSync(join(HERE, `../.pgdata-test-rs2-${process.pid}`), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* external DB or Windows handle */ }
});

test('A-1 文案与枚举：预览只展示两个 read，契约枚举不放宽', () => {
  const lines = readFileSync(UI_PREVIEW, 'utf8').split(/\r?\n/);
  assert.match(lines[90], /仅 ast\.version\.read \/ ast\.content\.read/);
  assert.doesNotMatch(lines[90], /read\/readContent\/consume\/export/);
  assert.match(lines[118], /只能选择 ast\.version\.read 与 ast\.content\.read/);
  assert.doesNotMatch(lines[118], /四个动作/);
  assert.match(lines[120], /canonical `ast\.\*`/);
  assert.doesNotMatch(lines[120], /asset\.<noun>\.<verb>/);

  const schema = JSON.parse(readFileSync(SCHEMA, 'utf8'));
  assert.deepEqual(schema.$defs.shareGrant.properties.actions.items.enum, ['ast.version.read', 'ast.content.read']);
  assert.deepEqual([...SHAREABLE_ACTIONS], ['ast.version.read', 'ast.content.read']);
});

test('A-1 负向：直接提交 consume、export 与旧 asset.* 被拒绝且不写 share_grant', async () => {
  const beforeCount = await grantCount();
  assert.equal(beforeCount, 0);
  const cases = [
    ['ast.version.consume'],
    ['ast.version.export'],
    ['consume'],
    ['export'],
    ['read'],
    ['readContent'],
    ['asset.version.consume'],
    ['asset.version.export'],
    ['asset.version.read'],
    ['asset.consume'],
    ['ast.version.read', 'ast.version.consume'],
    ['ast.version.read', 'ast.version.export'],
  ];
  for (const actions of cases) {
    const response = await call('POST', '/api/v1/asset-shares', { body: shareBody(actions) });
    assert.equal(response.status, 422, `${JSON.stringify(actions)} -> ${response.status} ${JSON.stringify(response.body)}`);
    assert.equal(response.body.error.code, 'SHARE_ACTION_NOT_ALLOWED', JSON.stringify(response.body));
    assert.deepEqual(response.body.error.details.allowed, ['ast.version.read', 'ast.content.read']);
    assert.deepEqual(response.body.error.details.forbidden, actions.filter((action) => action !== 'ast.version.read' && action !== 'ast.content.read'));
    assert.equal(await grantCount(), beforeCount, `${JSON.stringify(actions)} must not insert share_grant`);
  }
});

test('A-1 对照：两个 read 动作仍可创建一条 ShareGrant', async () => {
  const response = await call('POST', '/api/v1/asset-shares', {
    body: shareBody(['ast.version.read', 'ast.content.read']),
  });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.deepEqual([...response.body.actions].sort(), ['ast.content.read', 'ast.version.read']);
  assert.equal(await grantCount(), 1);
});
