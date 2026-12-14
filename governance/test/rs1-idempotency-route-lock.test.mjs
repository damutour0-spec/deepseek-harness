// RS-1：锁住已经对齐的幂等与路由行为（U-01、U-02、U-05 L1、U-07）。
// 本文件不改产品钩子。断言以 rebase §3.3 / §4 为准。
// 数据库：设置 RS1_DATABASE_URL 时使用该一次性库（Windows 上用 Docker Postgres 16）；
// 未设置时使用 embedded-postgres，供 Linux CI。不连接生产库。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerAssets } from '../src/assets.ts';
import { registerV1 } from '../src/v1.ts';
import { registerAssetProduction } from '../src/asset-production.ts';
import { registerAssetIdentityRoutes } from '../src/assets/routes.ts';
import { registerApprovals } from '../src/approvals.ts';
import { registerSecApprovals } from '../src/sec-approvals.ts';
import { ASSET_IDEMPOTENCY_PREFIXES, IDEMPOTENCY_RECORD_TABLE, isAssetRoute } from '../src/idempotency.ts';
import { canonicalRequestHash } from '../src/canonical-request.ts';
import { createGrantHttp, user } from './sec-approvals-fixture.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = dirname(dirname(HERE));
const DB = 'mfg_rs1_lock';
const USER = 'mfg';
const PASS = 'mfg';
const RUN = randomUUID().slice(0, 8);
const previousAuthDisabled = process.env.AUTH_DISABLED;

let epg;
let rawPool;
let app;
let baseUrl;

const ownerA = { userId: 'u.rs1.owner', roles: ['operator'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
const ownerB = { userId: 'u.rs1.other', roles: ['operator'], tenantIds: ['tenant-b'], defaultTenantId: 'tenant-b' };
const noTenant = { userId: 'u.rs1.none', roles: ['operator'], tenantIds: [], defaultTenantId: null };
const auditorA = { userId: 'u.rs1.auditor', roles: ['auditor'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };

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

const idemRows = (key) => rawPool.query('SELECT * FROM idempotency_record WHERE idempotency_key=$1 ORDER BY tenant_id, actor_id', [key]).then((r) => r.rows);
const legacyRows = (key) => rawPool.query('SELECT * FROM request_idempotency WHERE key=$1', [key]).then((r) => r.rows);

function walk(dir, predicate, acc = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path, predicate, acc);
    else if (predicate(entry.name)) acc.push(path);
  }
  return acc;
}

function sqlWithoutLineComments(text) {
  return text.replace(/--[^\n]*/g, '');
}

before(async () => {
  process.env.AUTH_DISABLED = 'false';
  const external = process.env.RS1_DATABASE_URL;
  if (external) {
    rawPool = new Pool({ connectionString: external, max: 6 });
    const client = await rawPool.connect();
    try { await runMigrations(client); } finally { client.release(); }
  } else {
    const port = await freePort();
    const dataDir = join(HERE, `../.pgdata-test-rs1-${process.pid}`);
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

  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') {
      req.auth = JSON.parse(raw);
      return;
    }
    if (req.headers['x-noauth']) { req.auth = undefined; return; }
    if (req.headers['x-node']) {
      req.auth = { nodeId: String(req.headers['x-node']), tenantId: String(req.headers['x-node-tenant'] ?? 'tenant-a') };
      return;
    }
    if (req.headers['x-service']) {
      req.auth = { serviceId: String(req.headers['x-service']), serviceTenantId: String(req.headers['x-service-tenant'] ?? 'tenant-a') };
      return;
    }
    if (req.headers['x-principal']) {
      const tenantIds = String(req.headers['x-tenants'] ?? 'tenant-a').split(',').map((item) => item.trim()).filter(Boolean);
      req.auth = {
        userId: String(req.headers['x-principal']),
        roles: String(req.headers['x-roles'] ?? 'mkt-grant-approver').split(',').map((item) => item.trim()).filter(Boolean),
        tenantIds,
        defaultTenantId: tenantIds[0] ?? null,
      };
    }
  });
  await rawPool.query(`INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES
    ('operator','asset-version:*','ast.version.freeze',NULL,'allow')`);
  registerAssets(app, rawPool);
  registerV1(app, rawPool);
  registerAssetProduction(app, rawPool);
  registerAssetIdentityRoutes(app, rawPool);
  registerApprovals(app, rawPool);
  registerSecApprovals(app, rawPool);
  await app.listen({ port: 0, host: '127.0.0.1' });
  baseUrl = `http://127.0.0.1:${app.server.address().port}`;
}, { timeout: 300_000 });

after(async () => {
  await app?.close().catch(() => {});
  await rawPool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
  try { rmSync(join(HERE, `../.pgdata-test-rs1-${process.pid}`), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* external DB or Windows handle */ }
});

test('U-02 静态：六段键前缀与表名保持唯一权威', () => {
  assert.equal(IDEMPOTENCY_RECORD_TABLE, 'idempotency_record');
  assert.deepEqual([...ASSET_IDEMPOTENCY_PREFIXES], [
    '/api/v1/assets',
    '/api/v1/asset-shares',
    '/api/v1/asset-versions',
    '/api/v1/knowledge',
  ]);
  assert.equal(isAssetRoute({ url: '/api/v1/assets/asset.rs1/versions' }), true);
  assert.equal(isAssetRoute({ url: '/api/v1/asset-shares' }), true);
  assert.equal(isAssetRoute({ url: '/api/v1/asset-audit-events' }), false);
  assert.equal(isAssetRoute({ url: '/api/v1/roles' }), false);
  assert.equal(isAssetRoute({ url: '/assets' }), false);

  const tables = [];
  for (const file of walk(join(REPO, 'governance', 'db'), (name) => name.endsWith('.sql'))) {
    const sql = sqlWithoutLineComments(readFileSync(file, 'utf8'));
    for (const match of sql.matchAll(/CREATE TABLE(?: IF NOT EXISTS)?\s+(\w*idempotency\w*)/gi)) tables.push(match[1]);
    assert.doesNotMatch(sql, /CREATE\s+TRIGGER\b/i, file);
    assert.doesNotMatch(sql, /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\b/i, file);
  }
  assert.deepEqual(tables.sort(), ['erp_write_idempotency', 'idempotency_record', 'request_idempotency']);

  const v1 = readFileSync(join(REPO, 'governance', 'src', 'v1.ts'), 'utf8');
  assert.match(v1, /SELECT response FROM request_idempotency WHERE key=\$1/);
  assert.match(v1, /if \(isAssetRoute\(req\)\) return;/);
  assert.doesNotMatch(v1, /app\.(?:get|post|patch|put|delete)\(\s*['"`]\/assets/);
});

test('U-05 文档与目录：只承诺 API 层 L1，迁移里没有数据库不可变约束', () => {
  const lifecycle = readFileSync(join(REPO, 'governance', 'docs', 'asset-version-lifecycle.md'), 'utf8');
  assert.match(lifecycle, /不可变 UPDATE\/DELETE 触发器/);
  assert.match(lifecycle, /未交付/);
  assert.doesNotMatch(lifecycle, /数据库层不可变/);
  assert.doesNotMatch(lifecycle, /数据库已经不可变/);
  for (const file of walk(join(REPO, 'governance', 'docs'), (name) => name.endsWith('.md'))) {
    const text = readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /数据库层不可变/, file);
    assert.doesNotMatch(text, /数据库已经不可变/, file);
  }
  const create = readFileSync(join(REPO, 'governance', 'db', 'migration-v31.sql'), 'utf8');
  assert.match(create, /CREATE TABLE IF NOT EXISTS asset_version \([\s\S]*?content_digest\s+TEXT,/);
  assert.doesNotMatch(create, /content_digest\s+TEXT\s+NOT NULL/);
});

test('U-07 静态：SEC 审批权威在 sec-approvals 与 kinds，legacy approvals.ts 不写 SEC 表', () => {
  const allowed = new Set(['sec-approvals.ts', 'sec-approval-kinds.ts', 'action-execution.ts']);
  const writeRe = /\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?|ALTER\s+TABLE)\s+(approvals|approval_decisions|approval_nonce)\b/i;
  const offenders = [];
  for (const file of walk(join(REPO, 'governance', 'src'), (name) => name.endsWith('.ts') || name.endsWith('.mjs'))) {
    const rel = file.slice(join(REPO, 'governance', 'src').length + 1).replaceAll('\\', '/');
    if (allowed.has(rel)) continue;
    const text = readFileSync(file, 'utf8');
    if (writeRe.test(text)) offenders.push(rel);
  }
  assert.deepEqual(offenders, []);
  const sec = readFileSync(join(REPO, 'governance', 'src', 'sec-approvals.ts'), 'utf8');
  const kinds = readFileSync(join(REPO, 'governance', 'src', 'sec-approval-kinds.ts'), 'utf8');
  const legacy = readFileSync(join(REPO, 'governance', 'src', 'approvals.ts'), 'utf8');
  const index = readFileSync(join(REPO, 'governance', 'src', 'index.ts'), 'utf8');
  const v1 = readFileSync(join(REPO, 'governance', 'src', 'v1.ts'), 'utf8');
  assert.match(sec, /from '\.\/sec-approval-kinds\.js'/);
  assert.match(kinds, /SEC_APPROVAL_APPROVER_ROLES/);
  assert.doesNotMatch(kinds, /\b(INSERT|UPDATE|DELETE)\b/);
  assert.match(sec, /\$\{SEC_APPROVALS_PATH\}\/:approvalId\/decide/);
  assert.doesNotMatch(legacy, writeRe);
  assert.doesNotMatch(v1, /app\.(get|post)\('\/api\/v1\/approvals/);
  assert.match(index, /registerApprovals\(app, pool\)/);
  assert.match(index, /registerSecApprovals\(app, pool\)/);
});

test('U-02：同键同体回放带 x-idempotency-replayed，且不写旧表', async () => {
  const key = `rs1-replay-${RUN}`;
  const body = { id: `tool.rs1.replay.${RUN}`, kind: 'tool', name: 'RS1 replay' };
  const first = await call('POST', '/api/v1/assets', { headers: { 'idempotency-key': key }, body });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const second = await call('POST', '/api/v1/assets', { headers: { 'idempotency-key': key }, body });
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.equal(second.headers.get('x-idempotency-replayed'), 'true');
  assert.deepEqual(second.body, first.body);
  const rows = await idemRows(key);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].state, 'SUCCEEDED');
  assert.equal(rows[0].tenant_id, 'tenant-a');
  assert.equal(rows[0].route_template, '/api/v1/assets');
  assert.deepEqual(await legacyRows(key), []);
});

test('U-02：同键异体 409 IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD', async () => {
  const key = `rs1-diff-${RUN}`;
  const first = await call('POST', '/api/v1/assets', {
    headers: { 'idempotency-key': key },
    body: { id: `tool.rs1.diff.a.${RUN}`, kind: 'tool', name: 'A' },
  });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const second = await call('POST', '/api/v1/assets', {
    headers: { 'idempotency-key': key },
    body: { id: `tool.rs1.diff.b.${RUN}`, kind: 'tool', name: 'B' },
  });
  assert.equal(second.status, 409);
  assert.equal(second.body.error.code, 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD');
  const count = (await rawPool.query('SELECT count(*)::int AS n FROM asset_definition WHERE id=$1', [`tool.rs1.diff.b.${RUN}`])).rows[0].n;
  assert.equal(count, 0);
  assert.equal((await idemRows(key)).length, 1);
});

test('U-02：IN_PROGRESS 为 409 IDEMPOTENCY_IN_PROGRESS', async () => {
  const key = `rs1-progress-${RUN}`;
  const body = { id: `tool.rs1.progress.${RUN}`, kind: 'tool', name: 'In progress' };
  const requestHash = canonicalRequestHash({ method: 'POST', routeTemplate: '/api/v1/assets', pathParameters: {}, query: {}, body });
  await rawPool.query(
    `INSERT INTO idempotency_record
       (tenant_id, actor_kind, actor_id, method, route_template, idempotency_key, request_hash, state, legacy_state, expires_at)
     VALUES ('tenant-a','human','u.rs1.owner','POST','/api/v1/assets',$1,$2,'IN_PROGRESS','NOT_LEGACY', now() + interval '1 hour')`,
    [key, requestHash],
  );
  const res = await call('POST', '/api/v1/assets', { headers: { 'idempotency-key': key }, body });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'IDEMPOTENCY_IN_PROGRESS');
  const count = (await rawPool.query('SELECT count(*)::int AS n FROM asset_definition WHERE id=$1', [body.id])).rows[0].n;
  assert.equal(count, 0);
});

test('U-02：他租户同键读不到本租户响应', async () => {
  const key = `rs1-tenant-${RUN}`;
  const bodyA = { id: `tool.rs1.tenant.a.${RUN}`, kind: 'tool', name: 'Tenant A' };
  const bodyB = { id: `tool.rs1.tenant.b.${RUN}`, kind: 'tool', name: 'Tenant B' };
  const first = await call('POST', '/api/v1/assets', { auth: ownerA, headers: { 'idempotency-key': key }, body: bodyA });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const other = await call('POST', '/api/v1/assets', { auth: ownerB, headers: { 'idempotency-key': key }, body: bodyB });
  assert.equal(other.status, 200, JSON.stringify(other.body));
  assert.equal(other.headers.get('x-idempotency-replayed'), null);
  assert.equal(other.body.id, bodyB.id);
  assert.notDeepEqual(other.body, first.body);
  const rows = await idemRows(key);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((row) => row.tenant_id).sort(), ['tenant-a', 'tenant-b']);
  const storedA = rows.find((row) => row.tenant_id === 'tenant-a').response_body;
  assert.notDeepEqual(other.body, storedA);
});

test('U-02：旧 request_idempotency 键不回放', async () => {
  const key = `rs1-legacy-${RUN}`;
  await rawPool.query('INSERT INTO request_idempotency (key, response) VALUES ($1, $2)', [key, { status: 200, body: { legacy: true, id: 'must-not-replay' } }]);
  const res = await call('POST', '/api/v1/assets', {
    headers: { 'idempotency-key': key },
    body: { id: `tool.rs1.legacy.${RUN}`, kind: 'tool', name: 'Legacy' },
  });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD');
  assert.equal(res.body.error.legacyState, 'LEGACY_QUARANTINED');
  assert.notEqual(res.body.legacy, true);
  assert.notEqual(res.body.id, 'must-not-replay');
  const rows = await idemRows(key);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].state, 'FAILED_FINAL');
  assert.equal(rows[0].legacy_state, 'LEGACY_QUARANTINED');
  const count = (await rawPool.query('SELECT count(*)::int AS n FROM asset_definition WHERE id=$1', [`tool.rs1.legacy.${RUN}`])).rows[0].n;
  assert.equal(count, 0);
});

test('U-02：资产前缀以外的 POST 仍走旧全局钩子，且不比较载荷', async () => {
  const key = `rs1-role-${RUN}`;
  const firstBody = { id: `role.rs1.a.${RUN}`, name: 'RS1 role A' };
  const headers = { 'idempotency-key': key };
  const first = await call('POST', '/api/v1/roles', { headers, body: firstBody });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.headers.get('x-idempotency-replayed'), null);
  const second = await call('POST', '/api/v1/roles', {
    headers,
    body: { id: `role.rs1.b.${RUN}`, name: 'RS1 role B' },
  });
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.equal(second.headers.get('x-idempotency-replayed'), null);
  assert.equal(second.body.id, firstBody.id);
  assert.equal((await legacyRows(key)).length, 1);
  assert.deepEqual(await idemRows(key), []);
  const created = (await rawPool.query('SELECT count(*)::int AS n FROM role_definition WHERE id=$1', [`role.rs1.b.${RUN}`])).rows[0].n;
  assert.equal(created, 0);
});

test('U-01：legacy /assets 与 /api/v1 资产、共享、审计同时就绪，且 v1 不注册无前缀 /assets', async () => {
  const isolated = Fastify({ logger: false });
  registerV1(isolated, rawPool);
  registerAssetIdentityRoutes(isolated, rawPool);
  await isolated.ready();
  try {
    assert.equal(isolated.hasRoute({ method: 'GET', url: '/assets' }), false);
    assert.equal(isolated.hasRoute({ method: 'POST', url: '/assets' }), false);
    assert.equal(isolated.hasRoute({ method: 'GET', url: '/api/v1/assets' }), true);
    assert.equal(isolated.hasRoute({ method: 'POST', url: '/api/v1/assets' }), true);
    assert.equal(isolated.hasRoute({ method: 'POST', url: '/api/v1/asset-shares' }), true);
    assert.equal(isolated.hasRoute({ method: 'GET', url: '/api/v1/asset-audit-events' }), true);
  } finally {
    await isolated.close();
  }
  assert.equal(app.hasRoute({ method: 'GET', url: '/assets' }), true);
  assert.equal(app.hasRoute({ method: 'POST', url: '/assets' }), true);
  assert.equal(app.hasRoute({ method: 'GET', url: '/api/v1/assets' }), true);
  assert.equal(app.hasRoute({ method: 'POST', url: '/api/v1/asset-shares' }), true);
  assert.equal(app.hasRoute({ method: 'GET', url: '/api/v1/asset-audit-events' }), true);

  const legacy = await call('GET', '/assets');
  assert.equal(legacy.status, 200, JSON.stringify(legacy.body));
  assert.ok(Array.isArray(legacy.body));
  const catalog = await call('GET', '/api/v1/assets');
  assert.equal(catalog.status, 200, JSON.stringify(catalog.body));
  const shares = await call('GET', '/api/v1/asset-shares');
  assert.equal(shares.status, 200, JSON.stringify(shares.body));
  const audit = await call('GET', '/api/v1/asset-audit-events', { auth: auditorA });
  assert.equal(audit.status, 200, JSON.stringify(audit.body));
});

test('U-01 负向：无租户成员资格创建 share 为 403，且不写 share_grant', async () => {
  const assetId = `tool.rs1.share.none.${RUN}`;
  const created = await call('POST', '/api/v1/assets', { body: { id: assetId, kind: 'tool', name: 'Share none' } });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const frozen = await call('POST', `/api/v1/assets/${encodeURIComponent(assetId)}/versions`, {
    body: { version: '1.0.0', schema: { name: 'share-none' }, deps: [], acl: {}, source: {} },
  });
  assert.equal(frozen.status, 200, JSON.stringify(frozen.body));
  const denied = await call('POST', '/api/v1/asset-shares', {
    auth: noTenant,
    body: {
      versionId: `${assetId}@1.0.0`,
      granteeTenantId: 'tenant-b',
      actions: ['ast.version.read'],
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    },
  });
  assert.equal(denied.status, 403, JSON.stringify(denied.body));
  assert.equal(denied.body.error.code, 'TENANT_MEMBERSHIP_REQUIRED');
  const grants = (await rawPool.query('SELECT count(*)::int AS n FROM share_grant WHERE version_id=$1', [`${assetId}@1.0.0`])).rows[0].n;
  assert.equal(grants, 0);
});

test('U-01 负向：他租户创建 share 读不到本租户版本，且不写 share_grant', async () => {
  const assetId = `tool.rs1.share.foreign.${RUN}`;
  const created = await call('POST', '/api/v1/assets', { body: { id: assetId, kind: 'tool', name: 'Share foreign' } });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const frozen = await call('POST', `/api/v1/assets/${encodeURIComponent(assetId)}/versions`, {
    body: { version: '1.0.0', schema: { name: 'share-foreign' }, deps: [], acl: {}, source: {} },
  });
  assert.equal(frozen.status, 200, JSON.stringify(frozen.body));
  const denied = await call('POST', '/api/v1/asset-shares', {
    auth: ownerB,
    body: {
      versionId: `${assetId}@1.0.0`,
      granteeTenantId: 'tenant-b',
      actions: ['ast.version.read'],
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    },
  });
  assert.equal(denied.status, 404, JSON.stringify(denied.body));
  assert.equal(denied.body.error.code, 'ASSET_VERSION_NOT_FOUND');
  const grants = (await rawPool.query('SELECT count(*)::int AS n FROM share_grant WHERE version_id=$1', [`${assetId}@1.0.0`])).rows[0].n;
  assert.equal(grants, 0);
});

test('U-05 L1：属主改写已冻结内容返回 409，跨租户改写 404 且不泄露，digest 不变', async () => {
  const assetId = `tool.rs1.freeze.${RUN}`;
  const created = await call('POST', '/api/v1/assets', { body: { id: assetId, kind: 'tool', name: 'Freeze lock' } });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const first = await call('POST', `/api/v1/assets/${encodeURIComponent(assetId)}/versions`, {
    body: { version: '1.0.0', schema: { name: 'original' }, deps: [], acl: {}, source: {} },
  });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const before = (await rawPool.query('SELECT content_digest, schema FROM asset_version WHERE id=$1', [`${assetId}@1.0.0`])).rows[0];
  assert.ok(before.content_digest);

  const ownerRewrite = await call('POST', `/api/v1/assets/${encodeURIComponent(assetId)}/versions`, {
    body: { version: '1.0.0', schema: { name: 'owner-rewrite' }, deps: [], acl: {}, source: {} },
  });
  assert.equal(ownerRewrite.status, 409, JSON.stringify(ownerRewrite.body));
  assert.equal(ownerRewrite.body.error.code, 'ASSET_VERSION_ALREADY_EXISTS');

  const foreignRewrite = await call('POST', `/api/v1/assets/${encodeURIComponent(assetId)}/versions`, {
    auth: ownerB,
    body: { version: '1.0.0', schema: { name: 'foreign-rewrite' }, deps: [], acl: {}, source: {} },
  });
  assert.equal(foreignRewrite.status, 404, JSON.stringify(foreignRewrite.body));
  assert.equal(foreignRewrite.body.error.code, 'ASSET_NOT_FOUND');
  assert.equal(foreignRewrite.body.error.decisionId, undefined);

  const after = (await rawPool.query('SELECT content_digest, schema FROM asset_version WHERE id=$1', [`${assetId}@1.0.0`])).rows[0];
  assert.equal(after.content_digest, before.content_digest);
  assert.deepEqual(after.schema, before.schema);
});

test('U-05 L1：数据库接受对 content_digest 的 UPDATE，本片不把它写成数据库层约束', async () => {
  const assetId = `tool.rs1.dbopen.${RUN}`;
  const created = await call('POST', '/api/v1/assets', { body: { id: assetId, kind: 'tool', name: 'DB open' } });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const frozen = await call('POST', `/api/v1/assets/${encodeURIComponent(assetId)}/versions`, {
    body: { version: '1.0.0', schema: { name: 'db-open' }, deps: [], acl: {}, source: {} },
  });
  assert.equal(frozen.status, 200, JSON.stringify(frozen.body));
  const versionId = `${assetId}@1.0.0`;
  const before = (await rawPool.query('SELECT content_digest FROM asset_version WHERE id=$1', [versionId])).rows[0].content_digest;
  const replacement = `sha256:${'ab'.repeat(32)}`;
  assert.notEqual(replacement, before);
  const updated = await rawPool.query('UPDATE asset_version SET content_digest=$2 WHERE id=$1', [versionId, replacement]);
  assert.equal(updated.rowCount, 1);
  const after = (await rawPool.query('SELECT content_digest FROM asset_version WHERE id=$1', [versionId])).rows[0].content_digest;
  assert.equal(after, replacement);
  const triggers = await rawPool.query(
    `SELECT t.tgname FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
     WHERE c.relname = 'asset_version' AND NOT t.tgisinternal`,
  );
  assert.deepEqual(triggers.rows, []);
});

test('U-07 负向：非审批人 decide 为 403 AUTHZ_DENIED', async () => {
  const created = await createGrantHttp(app);
  assert.equal(created.statusCode, 201, created.body);
  const approval = created.json();
  const denied = await app.inject({
    method: 'POST',
    url: `/api/v1/approvals/${approval.approvalId}/decide`,
    headers: user('u.rs1.viewer', 'viewer'),
    payload: { decision: 'APPROVE', expectedPayloadHash: approval.payloadHash, nonce: 'rs1-nonce' },
  });
  assert.equal(denied.statusCode, 403, denied.body);
  assert.equal(denied.json().error.code, 'AUTHZ_DENIED');
});
