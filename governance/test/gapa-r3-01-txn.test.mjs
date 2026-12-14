// GAPA-R3-01.TXN：冻结/评估/发布的四类事实同一数据库事务（真实 PostgreSQL，embedded-postgres，非持久）。
//
// 覆盖：
//   1) 成功：投影（lifecycle_state）+ 生命周期事件（asset_lifecycle_event）+
//      业务审计（asset_audit_event）+ Outbox 行（outbox_events）同时存在；
//   2) 中途回滚：Outbox 写入失败时，整笔事务回滚，四类事实都不存在（无半成品）；
//   3) 既有显式生命周期 API 仍在一笔事务内写事件/投影/审计/Outbox，幂等回放不重复记账；
//   4) 静态：原 onSend 观察器退役，不再在响应之后补事实。
//
// 证据为一次性 embedded-postgres 隔离库，不代表生产验收。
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
const DB = 'mfg_r301_txn_test';
const USER = 'mfg';
const PASS = 'mfg';
// Windows 非 ASCII 用户目录下 initdb 会把路径按本地编码传给集群；允许用 ASCII 路径覆盖，
// CI/Linux 保持测试目录下的隔离数据目录。
const PG_DIR = process.env.R301_TXN_PGDATA || join(HERE, `../.pgdata-test-r301-txn-${process.pid}`);
const previousAuthDisabled = process.env.AUTH_DISABLED;

const OK_ASSET = 'asset.r301ok';
const FREEZE_ROLLBACK_ASSET = 'asset.r301block.freeze';
const EVAL_ROLLBACK_ASSET = 'asset.r301block.eval';
const EXPLICIT_ASSET = 'asset.r301explicit';

let epg;
let pool;
let client;
let app;
let baseUrl;

const encode = (value) => encodeURIComponent(value);
const okVersionId = `${OK_ASSET}@1.0.0`;
const freezeRollbackVersionId = `${FREEZE_ROLLBACK_ASSET}@1.0.0`;
const evalRollbackVersionId = `${EVAL_ROLLBACK_ASSET}@1.0.0`;
const explicitVersionId = `${EXPLICIT_ASSET}@1.0.0`;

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
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
}

const freeze = (assetId, version = '1.0.0') =>
  call('POST', `/api/v1/assets/${encode(assetId)}/versions`, {
    body: { version, schema: { name: `${assetId}-${version}` }, deps: [], acl: {}, source: { origin: 'r301' } },
  });
const evaluate = (assetVersionId, extra = {}) =>
  call('POST', '/api/v1/asset-evaluation-runs', {
    body: { assetVersionId, datasetVersion: 'ds.r301', gateVersion: 'gate.r301', ...extra },
  });
const publish = (assetId, version = '1.0.0') =>
  call('POST', `/api/v1/assets/${encode(assetId)}/versions/${encode(version)}/publish`, {});
const transition = (versionId, body) =>
  call('POST', `/api/v1/asset-versions/${encode(versionId)}/lifecycle`, { body });

async function outboxRows(versionId, eventType) {
  return (await pool.query(
    'SELECT * FROM outbox_events WHERE aggregate_type=$1 AND aggregate_id=$2 AND event_type=$3 ORDER BY available_at, id',
    ['asset_version', versionId, eventType],
  )).rows;
}

async function eventRows(versionId, toState) {
  const args = [versionId];
  let where = 'asset_version_id=$1';
  if (toState) { args.push(toState); where += ' AND to_state=$2'; }
  return (await pool.query(`SELECT * FROM asset_lifecycle_event WHERE ${where}`, args)).rows;
}

async function auditRows(action, versionId) {
  return (await pool.query(
    "SELECT * FROM asset_audit_event WHERE action=$1 AND outcome='SUCCEEDED' AND resource_id=$2",
    [action, versionId],
  )).rows;
}

before(async () => {
  // 隔离库使用开发身份；本卡只验证事务边界，不验证生产身份/权限。
  process.env.AUTH_DISABLED = 'true';
  const port = await freePort();
  // 显式 C locale + UTF8：Windows 中文系统默认 locale（936/GBK）会让 initdb 在 bootstrap 阶段
  // 把本地编码字节写进 UTF8 集群，隔离库直接起不来。
  epg = new EmbeddedPostgres({
    databaseDir: PG_DIR, user: USER, password: PASS, port, persistent: false,
    initdbFlags: ['--locale=C', '--encoding=UTF8'],
  });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);
  client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  await client.connect();
  await runMigrations(client);
  for (const assetId of [OK_ASSET, FREEZE_ROLLBACK_ASSET, EVAL_ROLLBACK_ASSET, EXPLICIT_ASSET]) {
    await client.query(
      `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind)
       VALUES ($1,'Tool',$1,'u.owner-a','tenant-a','draft','tool')`,
      [assetId],
    );
  }
  // 仅测试用：给指定 aggregate_id 的 Outbox 写入加失败注入，用来证明“中途回滚四类都不在”。
  await client.query('CREATE TABLE r301_outbox_block (aggregate_id TEXT PRIMARY KEY)');
  await client.query(`
    CREATE FUNCTION r301_fail_outbox() RETURNS trigger
    LANGUAGE plpgsql AS $fn$
    BEGIN
      IF EXISTS (SELECT 1 FROM r301_outbox_block WHERE aggregate_id = NEW.aggregate_id) THEN
        RAISE EXCEPTION 'r301 injected outbox failure';
      END IF;
      RETURN NEW;
    END;
    $fn$
  `);
  await client.query('CREATE TRIGGER r301_fail_outbox BEFORE INSERT ON outbox_events FOR EACH ROW EXECUTE FUNCTION r301_fail_outbox()');
  await client.end();
  client = undefined;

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

test('静态：onSend 观察器退役，不再在响应之后补写生命周期事实', () => {
  const lifecycle = readFileSync(fileURLToPath(new URL('../src/asset-lifecycle.ts', import.meta.url)), 'utf8');
  const assetV2 = readFileSync(fileURLToPath(new URL('../src/asset-v2.ts', import.meta.url)), 'utf8');
  assert.equal(lifecycle.includes("addHook('onSend'"), false, 'asset-lifecycle must not register an onSend hook');
  assert.equal(lifecycle.includes('installAssetVersionLifecycleObserver'), false, 'observer installer must be gone');
  assert.equal(assetV2.includes('installAssetVersionLifecycleObserver'), false, 'asset-v2 must not install the observer');
  assert.equal(assetV2.includes("addHook('onSend'"), false, 'asset-v2 must not register an onSend hook');
});

test('冻结成功：投影 + 生命周期事件 + 业务审计 + Outbox 四类事实都在，且同一次提交', async () => {
  const res = await freeze(OK_ASSET);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.id, okVersionId);

  const version = (await pool.query('SELECT lifecycle_state, status FROM asset_version WHERE id=$1', [okVersionId])).rows[0];
  assert.equal(version.lifecycle_state, 'FROZEN', 'projection must be committed with the freeze');
  assert.equal(version.status, 'ACTIVE', 'lifecycle vocabulary must not be written into legacy status');

  const events = await eventRows(okVersionId, 'FROZEN');
  assert.equal(events.length, 1);
  assert.equal(events[0].event_type, 'ASSET_VERSION_FROZEN');
  assert.equal(events[0].from_state, null);

  const audits = await auditRows('ast.version.freeze', okVersionId);
  assert.equal(audits.length, 1);

  const outbox = await outboxRows(okVersionId, 'asset.version.frozen.v1');
  assert.equal(outbox.length, 1, 'freeze must enqueue exactly one outbox row in the same transaction');
  assert.equal(outbox[0].status, 'pending');
  assert.equal(outbox[0].aggregate_type, 'asset_version');
  assert.equal(outbox[0].payload.eventId, events[0].event_id);
  assert.equal(outbox[0].payload.toState, 'FROZEN');
});

test('评估成功：EVALUATED 投影 + 事件 + 审计 + Outbox 都在', async () => {
  const res = await evaluate(okVersionId, { id: 'aer.r301.ok' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.status, 'passed');

  const version = (await pool.query('SELECT lifecycle_state, eval_status FROM asset_version WHERE id=$1', [okVersionId])).rows[0];
  assert.equal(version.eval_status, 'passed');
  assert.equal(version.lifecycle_state, 'EVALUATED');

  const events = await eventRows(okVersionId, 'EVALUATED');
  assert.equal(events.length, 1);
  assert.equal(events[0].from_state, 'FROZEN');
  assert.equal(events[0].event_type, 'ASSET_VERSION_EVALUATED');

  assert.equal((await auditRows('ast.version.evaluate', okVersionId)).length >= 1, true);
  const outbox = await outboxRows(okVersionId, 'asset.version.evaluated.v1');
  assert.equal(outbox.length, 1, 'evaluation must enqueue its outbox row in the same transaction');
});

test('发布成功：PUBLISHED 投影 + 事件 + 审计 + Outbox 都在，definition 兼容投影同步', async () => {
  const res = await publish(OK_ASSET);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.evaluation_run_id, 'aer.r301.ok');

  const version = (await pool.query('SELECT lifecycle_state FROM asset_version WHERE id=$1', [okVersionId])).rows[0];
  assert.equal(version.lifecycle_state, 'PUBLISHED');
  const definition = (await pool.query('SELECT status, current_version FROM asset_definition WHERE id=$1', [OK_ASSET])).rows[0];
  assert.equal(definition.status, 'active');
  assert.equal(definition.current_version, '1.0.0');

  const events = await eventRows(okVersionId, 'PUBLISHED');
  assert.equal(events.length, 1);
  assert.equal(events[0].event_type, 'ASSET_VERSION_PUBLISHED');
  assert.equal((await auditRows('ast.version.publish', okVersionId)).length, 1);
  const outbox = await outboxRows(okVersionId, 'asset.version.published.v1');
  assert.equal(outbox.length, 1, 'publish must enqueue its outbox row in the same transaction');
});

test('冻结中途回滚：Outbox 写入失败 → 版本/事件/审计/Outbox 都不存在（无半成品）', async () => {
  await pool.query('INSERT INTO r301_outbox_block (aggregate_id) VALUES ($1)', [freezeRollbackVersionId]);
  let res;
  try {
    res = await freeze(FREEZE_ROLLBACK_ASSET);
  } finally {
    await pool.query('DELETE FROM r301_outbox_block WHERE aggregate_id=$1', [freezeRollbackVersionId]);
  }
  assert.equal(res.status >= 500, true, `freeze must fail when the outbox insert fails: ${JSON.stringify(res.body)}`);

  const version = (await pool.query('SELECT 1 FROM asset_version WHERE id=$1', [freezeRollbackVersionId])).rows[0];
  assert.equal(version, undefined, 'the frozen version row must roll back');
  assert.equal((await eventRows(freezeRollbackVersionId)).length, 0, 'no lifecycle event may survive');
  assert.equal((await auditRows('ast.version.freeze', freezeRollbackVersionId)).length, 0, 'no business audit may survive');
  assert.equal((await outboxRows(freezeRollbackVersionId, 'asset.version.frozen.v1')).length, 0, 'no outbox row may survive');
});

test('评估中途回滚：Outbox 写入失败 → 评估行/eval_status/事件/审计/Outbox 都回滚', async () => {
  const frozen = await freeze(EVAL_ROLLBACK_ASSET);
  assert.equal(frozen.status, 200, JSON.stringify(frozen.body));
  const before = (await pool.query('SELECT eval_status, lifecycle_state FROM asset_version WHERE id=$1', [evalRollbackVersionId])).rows[0];
  assert.equal(before.lifecycle_state, 'FROZEN');

  await pool.query('INSERT INTO r301_outbox_block (aggregate_id) VALUES ($1)', [evalRollbackVersionId]);
  let res;
  try {
    res = await evaluate(evalRollbackVersionId, { id: 'aer.r301.blocked.eval' });
  } finally {
    await pool.query('DELETE FROM r301_outbox_block WHERE aggregate_id=$1', [evalRollbackVersionId]);
  }
  assert.equal(res.status >= 500, true, `evaluation must fail when the outbox insert fails: ${JSON.stringify(res.body)}`);

  const afterRow = (await pool.query('SELECT eval_status, lifecycle_state FROM asset_version WHERE id=$1', [evalRollbackVersionId])).rows[0];
  assert.equal(afterRow.eval_status, 'unevaluated', 'eval_status update must roll back');
  assert.equal(afterRow.lifecycle_state, 'FROZEN', 'lifecycle projection must roll back to FROZEN');
  assert.equal((await pool.query('SELECT 1 FROM asset_evaluation_runs WHERE id=$1', ['aer.r301.blocked.eval'])).rows.length, 0);
  assert.equal((await eventRows(evalRollbackVersionId, 'EVALUATED')).length, 0);
  assert.equal((await auditRows('ast.version.evaluate', evalRollbackVersionId)).length, 0);
  assert.equal((await outboxRows(evalRollbackVersionId, 'asset.version.evaluated.v1')).length, 0);
});

test('既有显式生命周期事务不变：事件/投影/审计/Outbox 同笔写入，幂等回放不重复记账', async () => {
  const frozen = await freeze(EXPLICIT_ASSET);
  assert.equal(frozen.status, 200, JSON.stringify(frozen.body));

  const first = await transition(explicitVersionId, { to: 'DEPRECATED', reason: 'r301 explicit lifecycle' });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.state, 'DEPRECATED');
  assert.equal(first.body.idempotentReplay, false);

  const version = (await pool.query('SELECT lifecycle_state, status FROM asset_version WHERE id=$1', [explicitVersionId])).rows[0];
  assert.equal(version.lifecycle_state, 'DEPRECATED');
  assert.equal(version.status, 'DEPRECATED');
  assert.equal((await eventRows(explicitVersionId, 'DEPRECATED')).length, 1);
  assert.equal((await auditRows('ast.version.deprecate', explicitVersionId)).length, 1);
  assert.equal((await outboxRows(explicitVersionId, 'asset.version.deprecated.v1')).length, 1);

  const replay = await transition(explicitVersionId, { to: 'DEPRECATED', reason: 'r301 explicit lifecycle' });
  assert.equal(replay.status, 200, JSON.stringify(replay.body));
  assert.equal(replay.body.idempotentReplay, true);
  assert.equal((await eventRows(explicitVersionId, 'DEPRECATED')).length, 1, 'idempotent replay must not write a second event');
  assert.equal((await auditRows('ast.version.deprecate', explicitVersionId)).length, 1, 'idempotent replay must not write a second audit');
  assert.equal((await outboxRows(explicitVersionId, 'asset.version.deprecated.v1')).length, 1, 'idempotent replay must not write a second outbox row');
});
