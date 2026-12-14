// GAPA-R3-03：冻结事务内再查一次 hard 环，失败则整笔回滚，不写生命周期事件/投影/审计/Outbox。
//
// 覆盖（真实 PostgreSQL，embedded-postgres，一次性隔离库，非持久）：
//   1) 依赖闭包含 hard 环（历史直接写入的 A↔B）→ freeze 路由失败，版本/边/事件/审计/Outbox 都不留；
//   2) 正常（无环）版本 freeze 成功，四类生命周期事实齐全；
//   3) Weak 环不被当成 Hard 环阻断；
//   4) Derived 环不被当成 Hard 环阻断；
//   5) 只有 weak 边的混合环（hard + weak）不按 Hard 阻断；
//   6) 复查只针对本次冻结版本的 hard 依赖闭包，无关的历史 hard 环不把正常 freeze 变成全局失败。
//
// 证据为一次性隔离库，不代表生产验收。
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

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_r303_hard_cycle';
const USER = 'mfg';
const PASS = 'mfg';
// Windows 中文用户目录会让 initdb 把路径按 GBK 写进 UTF8 集群；允许用 ASCII 路径覆盖，
// CI/Linux 保持测试目录下的隔离数据目录。
const PG_DIR = process.env.R303_PGDATA || join(HERE, `../.pgdata-test-r303-${process.pid}`);
const previousAuthDisabled = process.env.AUTH_DISABLED;

// 冻结目标
const HARD_TARGET = 'asset.r303.hard';
const NORMAL_TARGET = 'asset.r303.normal';
const WEAK_TARGET = 'asset.r303.weak';
const DERIVED_TARGET = 'asset.r303.derived';
const MIXED_TARGET = 'asset.r303.mixed';
const UNRELATED_TARGET = 'asset.r303.unrelated';

// 预置依赖版本
const HARD_A = 'asset.r303.hard.a';
const HARD_B = 'asset.r303.hard.b';
const NORMAL_DEP = 'asset.r303.normal.dep';
const WEAK_A = 'asset.r303.weak.a';
const WEAK_B = 'asset.r303.weak.b';
const DERIVED_A = 'asset.r303.derived.a';
const DERIVED_B = 'asset.r303.derived.b';
const MIXED_A = 'asset.r303.mixed.a';
const MIXED_B = 'asset.r303.mixed.b';

const ASSETS = [
  HARD_TARGET, HARD_A, HARD_B,
  NORMAL_TARGET, NORMAL_DEP,
  WEAK_TARGET, WEAK_A, WEAK_B,
  DERIVED_TARGET, DERIVED_A, DERIVED_B,
  MIXED_TARGET, MIXED_A, MIXED_B,
  UNRELATED_TARGET,
];
const SEEDED_VERSIONS = [HARD_A, HARD_B, NORMAL_DEP, WEAK_A, WEAK_B, DERIVED_A, DERIVED_B, MIXED_A, MIXED_B];

let epg;
let pool;
let app;
let baseUrl;

const encode = (value) => encodeURIComponent(value);
const versionId = (assetId, version = '1.0.0') => `${assetId}@${version}`;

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

async function runMigrations(dbClient) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations, ensureEaagpAppRole } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await ensureEaagpAppRole(dbClient, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await dbClient.query(statement);
  }
}

async function call(method, path, options = {}) {
  const { body, headers = {} } = options;
  const requestHeaders = { ...headers };
  if (body !== undefined) requestHeaders['content-type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: requestHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

function freeze(assetId, deps = [], version = '1.0.0') {
  return call('POST', `/api/v1/assets/${encode(assetId)}/versions`, {
    body: { version, schema: { name: `${assetId}-${version}` }, deps, acl: {}, source: { origin: 'r303' } },
  });
}

async function insertEdge(sourceVersionId, targetVersionId, relationType) {
  await pool.query(
    `INSERT INTO asset_dependencies
       (dependency_id, tenant_id, source_version_id, target_version_id, relation_type, required, review_status, edge_source)
     VALUES ($1,'tenant-a',$2,$3,$4,true,'confirmed','r303')`,
    [`dep.r303.${sourceVersionId}.${targetVersionId}.${relationType}`, sourceVersionId, targetVersionId, relationType],
  );
}

async function edgeRows(sourceVersionId) {
  return (await pool.query('SELECT * FROM asset_dependencies WHERE source_version_id=$1 ORDER BY target_version_id', [sourceVersionId])).rows;
}

async function lifecycleEvents(assetVersionId) {
  return (await pool.query('SELECT * FROM asset_lifecycle_event WHERE asset_version_id=$1', [assetVersionId])).rows;
}

async function freezeAudits(assetVersionId) {
  return (await pool.query(
    "SELECT * FROM asset_audit_event WHERE action='ast.version.freeze' AND outcome='SUCCEEDED' AND resource_id=$1",
    [assetVersionId],
  )).rows;
}

async function outboxRows(assetVersionId) {
  return (await pool.query(
    "SELECT * FROM outbox_events WHERE aggregate_type='asset_version' AND aggregate_id=$1 AND event_type='asset.version.frozen.v1'",
    [assetVersionId],
  )).rows;
}

before(async () => {
  // 隔离库只验证事务边界，不验证生产身份/权限。
  process.env.AUTH_DISABLED = 'true';
  const port = await freePort();
  epg = new EmbeddedPostgres({
    databaseDir: PG_DIR, user: USER, password: PASS, port, persistent: false,
    initdbFlags: ['--locale=C', '--encoding=UTF8'],
  });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);
  const client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  await client.connect();
  await runMigrations(client);
  for (const assetId of ASSETS) {
    await client.query(
      `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind)
       VALUES ($1,'Tool',$2,'u.r303','tenant-a','draft','tool')`,
      [assetId, `R303 ${assetId}`],
    );
  }
  for (const assetId of SEEDED_VERSIONS) {
    await client.query(
      `INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by)
       VALUES ($1,$2,'1.0.0',$3,'{}','[]','{}','unevaluated','u.r303')`,
      [versionId(assetId), assetId, `sha256:${assetId.replace(/[^a-z0-9]/gi, '').padEnd(64, 'x').slice(0, 64)}`],
    );
  }
  await client.end();

  pool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 8 });
  app = Fastify({ logger: false });
  registerAssets(app, pool);
  registerV1(app, pool);
  registerAssetProduction(app, pool);
  registerAssetIdentityRoutes(app, pool);
  await app.listen({ port: 0, host: '127.0.0.1' });
  baseUrl = `http://127.0.0.1:${app.server.address().port}`;
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
  try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
});

test('GAPA-R3-03 含 hard 环的版本冻结失败，且版本/依赖边/事件/审计/Outbox 都不留', { timeout: 180000 }, async () => {
  // 历史/写入锁之外的 hard 环：直接写库，模拟 R3-02 上线前留下的边。
  await insertEdge(versionId(HARD_A), versionId(HARD_B), 'hard');
  await insertEdge(versionId(HARD_B), versionId(HARD_A), 'hard');
  const targetVersionId = versionId(HARD_TARGET);

  // 目标版本冻结时依赖 A，A↔B 的 hard 环进入其依赖闭包。
  const res = await freeze(HARD_TARGET, [{ versionId: versionId(HARD_A), relationType: 'hard' }]);
  assert.equal(res.status, 422, JSON.stringify(res.body));
  assert.equal(res.body.error.code, 'DEPENDENCY_HARD_CYCLE');

  assert.equal((await pool.query('SELECT 1 FROM asset_version WHERE id=$1', [targetVersionId])).rows.length, 0, '冻结版本行必须回滚');
  assert.equal((await edgeRows(targetVersionId)).length, 0, '本次冻结插入的依赖边必须回滚');
  assert.equal((await lifecycleEvents(targetVersionId)).length, 0, '不得留下生命周期事件');
  assert.equal((await freezeAudits(targetVersionId)).length, 0, '不得留下冻结业务审计');
  assert.equal((await outboxRows(targetVersionId)).length, 0, '不得留下 Outbox 行');
  const definition = (await pool.query('SELECT current_version FROM asset_definition WHERE id=$1', [HARD_TARGET])).rows[0];
  assert.equal(definition.current_version, null, 'asset_definition.current_version 不得被部分写入');

  // 兜底复查只读：预置的 hard 环边保持原样，不删边、不改类型。
  assert.equal((await edgeRows(versionId(HARD_A))).filter((row) => row.relation_type === 'hard').length, 1);
  assert.equal((await edgeRows(versionId(HARD_B))).filter((row) => row.relation_type === 'hard').length, 1);
});

test('GAPA-R3-03 正常版本 freeze 成功，投影/事件/审计/Outbox 齐全', async () => {
  const targetVersionId = versionId(NORMAL_TARGET);
  const res = await freeze(NORMAL_TARGET, [{ versionId: versionId(NORMAL_DEP), relationType: 'hard' }]);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.id, targetVersionId);

  const version = (await pool.query('SELECT lifecycle_state FROM asset_version WHERE id=$1', [targetVersionId])).rows[0];
  assert.equal(version.lifecycle_state, 'FROZEN');
  assert.equal((await lifecycleEvents(targetVersionId)).length, 1);
  assert.equal((await freezeAudits(targetVersionId)).length, 1);
  assert.equal((await outboxRows(targetVersionId)).length, 1);
});

test('GAPA-R3-03 Weak 环不按 Hard 阻断：冻结成功并写入生命周期事实', async () => {
  await insertEdge(versionId(WEAK_A), versionId(WEAK_B), 'weak');
  await insertEdge(versionId(WEAK_B), versionId(WEAK_A), 'weak');
  const targetVersionId = versionId(WEAK_TARGET);

  const res = await freeze(WEAK_TARGET, [{ versionId: versionId(WEAK_A), relationType: 'weak' }]);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal((await lifecycleEvents(targetVersionId)).length, 1);
  assert.equal((await freezeAudits(targetVersionId)).length, 1);
});

test('GAPA-R3-03 Derived 环不按 Hard 阻断：冻结成功并写入生命周期事实', async () => {
  await insertEdge(versionId(DERIVED_A), versionId(DERIVED_B), 'derived');
  await insertEdge(versionId(DERIVED_B), versionId(DERIVED_A), 'derived');
  const targetVersionId = versionId(DERIVED_TARGET);

  const res = await freeze(DERIVED_TARGET, [{ versionId: versionId(DERIVED_A), relationType: 'derived' }]);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal((await lifecycleEvents(targetVersionId)).length, 1);
});

test('GAPA-R3-03 混合环只要有一条不是 hard 边，就不按 Hard 阻断', async () => {
  await insertEdge(versionId(MIXED_A), versionId(MIXED_B), 'hard');
  await insertEdge(versionId(MIXED_B), versionId(MIXED_A), 'weak');
  const targetVersionId = versionId(MIXED_TARGET);

  const res = await freeze(MIXED_TARGET, [{ versionId: versionId(MIXED_A), relationType: 'hard' }]);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal((await lifecycleEvents(targetVersionId)).length, 1);
});

test('GAPA-R3-03 无关历史 hard 环不把正常 freeze 变成全局失败', async () => {
  // A↔B 的 hard 环仍在库里，但不在本版本的依赖闭包里。
  const targetVersionId = versionId(UNRELATED_TARGET);
  const res = await freeze(UNRELATED_TARGET, []);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal((await lifecycleEvents(targetVersionId)).length, 1);
});
