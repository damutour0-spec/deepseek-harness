// GAPA-R3-01.INTERRUPT：发布事务在提交前中断。
//
// 中断是测试注入，不是把治理进程杀掉再复现崩溃：
//   1) outbox_events 上的测试触发器在发布行插入后、COMMIT 前调用 pg_terminate_backend；
//   2) 另一条用例在 recordLifecycleEvent 之后销毁数据库连接，不发送 COMMIT。
//
// 注入中断后，投影、生命周期事件、业务审计、Outbox 都不留下。
// 这条生命周期发布路由成功时也不写 package_release，也不写 release.CONSUMABLE 指针；
// 正向对照把这个预期断言出来。同一生命周期幂等键再试只产生一份发布事实。
// onSend 用写全的六段 scope 跑完 completeIdempotency，只更新幂等记录，不补发布事实。
//
// 证据运行把 R301_INTERRUPT_DATABASE_URL 指到一次性 postgres:16（127.0.0.1，非 5432）。
// 未设置时才回退 embedded-postgres，供 Linux CI 使用。两种路径都拒绝生产库。
// 本文件不是生产准入。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import Fastify from 'fastify';
import { Client, Pool } from 'pg';
import { registerAssets } from '../src/assets.ts';
import { registerV1 } from '../src/v1.ts';
import { registerAssetProduction } from '../src/asset-production.ts';
import { registerAssetIdentityRoutes } from '../src/assets/routes.ts';
import { canonicalRequestHash } from '../src/canonical-request.ts';
import { assetIdempotencyOnSend, beginIdempotency } from '../src/idempotency.ts';
import { recordLifecycleEvent } from '../src/asset-lifecycle.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const USER = 'mfg';
const PASS = 'mfg';
const EXTERNAL = process.env.R301_INTERRUPT_DATABASE_URL || '';
const PG_DIR = process.env.R301_INTERRUPT_PGDATA || join(HERE, `../.pgdata-test-r301-interrupt-${process.pid}`);
const previousAuthDisabled = process.env.AUTH_DISABLED;

const KILL_ASSET = 'asset.r301int.kill';
const DROP_ASSET = 'asset.r301int.drop';
const OK_ASSET = 'asset.r301int.ok';
const killVersionId = `${KILL_ASSET}@1.0.0`;
const dropVersionId = `${DROP_ASSET}@1.0.0`;
const okVersionId = `${OK_ASSET}@1.0.0`;
const PUBLISH_ROUTE = '/api/v1/assets/:id/versions/:version/publish';

let epg;
let pool;
let admin;
let maintenanceUrl = '';
let databaseName = '';
let app;
let baseUrl;
let serverVersion = '';

const encode = (value) => encodeURIComponent(value);

function refuseProductionUrl(raw) {
  const url = new URL(raw);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host !== '127.0.0.1' && host !== 'localhost') {
    throw new Error(`refusing non-local database host ${host}`);
  }
  if (!url.port || url.port === '5432') throw new Error('refusing default PostgreSQL port 5432');
  return url;
}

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

const freeze = (assetId) => call('POST', `/api/v1/assets/${encode(assetId)}/versions`, {
  body: { version: '1.0.0', schema: { name: assetId }, deps: [], acl: {}, source: { origin: 'r301-interrupt' } },
});
const evaluate = (assetVersionId) => call('POST', '/api/v1/asset-evaluation-runs', {
  body: { assetVersionId, datasetVersion: 'ds.r301int', gateVersion: 'gate.r301int', id: `aer.${assetVersionId}` },
});
const publish = (assetId) => call('POST', `/api/v1/assets/${encode(assetId)}/versions/${encode('1.0.0')}/publish`, {});

async function setGate(mode) {
  await admin.query('UPDATE r301_interrupt_gate SET mode=$1 WHERE id=1', [mode]);
}

async function snapshot(versionId) {
  const version = (await admin.query('SELECT lifecycle_state, status, content_digest FROM asset_version WHERE id=$1', [versionId])).rows[0];
  const definition = version
    ? (await admin.query('SELECT status, current_version FROM asset_definition WHERE id=$1', [versionId.split('@')[0]])).rows[0]
    : null;
  const publishedEvents = (await admin.query(
    "SELECT idempotency_key FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state='PUBLISHED' ORDER BY event_id",
    [versionId],
  )).rows;
  const publishAudits = Number((await admin.query(
    "SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.version.publish' AND resource_id=$1",
    [versionId],
  )).rows[0].n);
  const publishedOutbox = Number((await admin.query(
    "SELECT count(*)::int AS n FROM outbox_events WHERE aggregate_type='asset_version' AND aggregate_id=$1 AND event_type='asset.version.published.v1'",
    [versionId],
  )).rows[0].n);
  const packageRelease = Number((await admin.query('SELECT count(*)::int AS n FROM package_release')).rows[0].n);
  const consumablePointers = Number((await admin.query(
    "SELECT count(*)::int AS n FROM artifact_release_pointer WHERE release_state='release.CONSUMABLE'",
  )).rows[0].n);
  const idempotencyRecords = Number((await admin.query('SELECT count(*)::int AS n FROM idempotency_record')).rows[0].n);
  const legacyIdempotency = Number((await admin.query('SELECT count(*)::int AS n FROM request_idempotency')).rows[0].n);
  return {
    lifecycleState: version?.lifecycle_state ?? null,
    versionStatus: version?.status ?? null,
    contentDigest: version?.content_digest ?? null,
    definitionStatus: definition?.status ?? null,
    publishedEvents: publishedEvents.length,
    publishKey: publishedEvents[0]?.idempotency_key ?? null,
    publishAudits,
    publishedOutbox,
    packageRelease,
    consumablePointers,
    idempotencyRecords,
    legacyIdempotency,
  };
}

function assertAbsent(label, shot) {
  assert.equal(shot.publishedEvents, 0, `${label}: published lifecycle event must be absent`);
  assert.equal(shot.publishAudits, 0, `${label}: publish audit must be absent`);
  assert.equal(shot.publishedOutbox, 0, `${label}: published outbox row must be absent`);
  assert.equal(shot.packageRelease, 0, `${label}: package_release must stay empty`);
  assert.equal(shot.consumablePointers, 0, `${label}: consumable pointer must stay empty`);
  assert.notEqual(shot.lifecycleState, 'PUBLISHED', `${label}: projection must not become PUBLISHED`);
  assert.equal(shot.definitionStatus, 'draft', `${label}: definition must not become active`);
  assert.equal(shot.legacyIdempotency, 0, `${label}: legacy onSend must not store a response`);
}

// 成功的生命周期发布只提交四类事实。package_release 与 release.CONSUMABLE 不是这条路由的产物，成功时也必须保持 0。
function assertLifecyclePublishOutcome(label, shot) {
  assert.equal(shot.lifecycleState, 'PUBLISHED', `${label}: projection must be PUBLISHED`);
  assert.equal(shot.definitionStatus, 'active', `${label}: definition compatibility projection must become active`);
  assert.equal(shot.publishedEvents, 1, `${label}: exactly one published lifecycle event`);
  assert.equal(shot.publishAudits, 1, `${label}: exactly one publish audit`);
  assert.equal(shot.publishedOutbox, 1, `${label}: exactly one published outbox row`);
  assert.equal(shot.packageRelease, 0, `${label}: successful lifecycle publish must not insert package_release`);
  assert.equal(shot.consumablePointers, 0, `${label}: successful lifecycle publish must not write release.CONSUMABLE`);
}

function onSendProbeScope() {
  return {
    tenantId: 'tenant-a',
    actorKind: 'human',
    actorId: 'dev',
    method: 'POST',
    routeTemplate: PUBLISH_ROUTE,
    idempotencyKey: 'r301-interrupt-onsend-probe',
    requestHash: canonicalRequestHash({
      method: 'POST',
      routeTemplate: PUBLISH_ROUTE,
      pathParameters: { id: KILL_ASSET, version: '1.0.0' },
      query: {},
      body: {},
    }),
  };
}

function evidence(phase, payload) {
  console.log(`R301_INTERRUPT ${phase} ${JSON.stringify(payload)}`);
}

async function waitForSleepingPublish(timeoutMs = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const rows = (await admin.query(
      `SELECT pid, backend_xid::text AS txid, state, wait_event_type, wait_event
         FROM pg_stat_activity
        WHERE datname = current_database()
          AND pid <> pg_backend_pid()
          AND backend_xid IS NOT NULL
          AND wait_event = 'PgSleep'`,
    )).rows;
    if (rows[0]) return rows[0];
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error('timed out waiting for the publish transaction to sleep before commit');
}

async function prepareEvaluated(assetId, versionId) {
  const frozen = await freeze(assetId);
  assert.equal(frozen.status, 200, JSON.stringify(frozen.body));
  const evaluated = await evaluate(versionId);
  assert.equal(evaluated.status, 200, JSON.stringify(evaluated.body));
  const shot = await snapshot(versionId);
  assert.equal(shot.lifecycleState, 'EVALUATED');
  assert.equal(shot.definitionStatus, 'draft');
  assertAbsent('before interrupt', shot);
  return shot;
}

before(async () => {
  process.env.AUTH_DISABLED = 'true';
  let connection;
  if (EXTERNAL) {
    const url = refuseProductionUrl(EXTERNAL);
    maintenanceUrl = url.toString();
    const maint = new Client({ connectionString: maintenanceUrl });
    await maint.connect();
    const version = (await maint.query('SELECT version() AS version, current_setting(\'server_version\') AS server_version')).rows[0];
    serverVersion = version.version;
    if (!String(version.server_version).startsWith('16.')) {
      await maint.end();
      throw new Error(`R301_INTERRUPT_DATABASE_URL must be PostgreSQL 16, got ${version.server_version}`);
    }
    databaseName = `mfg_r301_interrupt_${process.pid}`;
    await maint.query(`CREATE DATABASE ${databaseName}`);
    await maint.end();
    const target = new URL(maintenanceUrl);
    target.pathname = `/${databaseName}`;
    connection = { connectionString: target.toString() };
  } else {
    const port = await freePort();
    const { default: EmbeddedPostgres } = await import('./embedded-pg-lifecycle.mjs');
    epg = new EmbeddedPostgres({
      databaseDir: PG_DIR, user: USER, password: PASS, port, persistent: false,
      initdbFlags: ['--locale=C', '--encoding=UTF8'],
    });
    await epg.initialise();
    await epg.start();
    databaseName = `mfg_r301_interrupt_${process.pid}`;
    await epg.createDatabase(databaseName);
    connection = { host: '127.0.0.1', port, user: USER, password: PASS, database: databaseName };
    const probe = new Client(connection);
    await probe.connect();
    serverVersion = (await probe.query('SELECT version() AS version')).rows[0].version;
    await probe.end();
  }

  const migrator = new Client(connection);
  await migrator.connect();
  await runMigrations(migrator);
  await migrator.query('CREATE TABLE r301_interrupt_gate (id integer PRIMARY KEY, mode text NOT NULL)');
  await migrator.query("INSERT INTO r301_interrupt_gate (id, mode) VALUES (1, 'off')");
  await migrator.query(`
    CREATE FUNCTION r301_interrupt_publish() RETURNS trigger
    LANGUAGE plpgsql AS $fn$
    DECLARE
      mode text;
    BEGIN
      IF NEW.event_type IS DISTINCT FROM 'asset.version.published.v1' THEN
        RETURN NEW;
      END IF;
      SELECT g.mode INTO mode FROM r301_interrupt_gate g WHERE g.id = 1;
      IF mode IS DISTINCT FROM 'terminate' THEN
        RETURN NEW;
      END IF;
      LOOP
        PERFORM pg_sleep(0.05);
        SELECT g.mode INTO mode FROM r301_interrupt_gate g WHERE g.id = 1;
        EXIT WHEN mode = 'kill';
      END LOOP;
      PERFORM pg_terminate_backend(pg_backend_pid());
      RAISE EXCEPTION 'r301 pre-commit interrupt';
    END;
    $fn$
  `);
  await migrator.query(
    'CREATE TRIGGER r301_interrupt_publish AFTER INSERT ON outbox_events FOR EACH ROW EXECUTE FUNCTION r301_interrupt_publish()',
  );
  for (const assetId of [KILL_ASSET, DROP_ASSET, OK_ASSET]) {
    await migrator.query(
      `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind)
       VALUES ($1,'Tool',$1,'u.owner-a','tenant-a','draft','tool')`,
      [assetId],
    );
  }
  await migrator.end();

  admin = new Client(connection);
  admin.on('error', () => {});
  await admin.connect();
  pool = new Pool({ ...connection, max: 4 });
  pool.on('error', () => {});
  pool.on('connect', (client) => { client.on('error', () => {}); });
  app = Fastify({ logger: false });
  registerAssets(app, pool);
  registerV1(app, pool);
  registerAssetProduction(app, pool);
  registerAssetIdentityRoutes(app, pool);
  await app.listen({ port: 0, host: '127.0.0.1' });
  baseUrl = `http://127.0.0.1:${app.server.address().port}`;
  evidence('engine', { serverVersion, databaseName, external: Boolean(EXTERNAL) });
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await admin?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
  if (epg) {
    try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
  }
  if (maintenanceUrl && databaseName) {
    const maint = new Client({ connectionString: maintenanceUrl });
    try {
      await maint.connect();
      await maint.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid <> pg_backend_pid()', [databaseName]);
      await maint.query(`DROP DATABASE IF EXISTS ${databaseName}`);
    } catch (error) {
      console.log(`R301_INTERRUPT cleanup ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      await maint.end().catch(() => {});
    }
  }
});

test('静态：生命周期与发布路径没有 onSend 补写', () => {
  const lifecycle = readFileSync(fileURLToPath(new URL('../src/asset-lifecycle.ts', import.meta.url)), 'utf8');
  const production = readFileSync(fileURLToPath(new URL('../src/asset-production.ts', import.meta.url)), 'utf8');
  const routes = readFileSync(fileURLToPath(new URL('../src/v1.ts', import.meta.url)), 'utf8');
  const idempotency = readFileSync(fileURLToPath(new URL('../src/idempotency.ts', import.meta.url)), 'utf8');
  assert.equal(lifecycle.includes("addHook('onSend'"), false);
  assert.equal(lifecycle.includes('installAssetVersionLifecycleObserver'), false);
  assert.equal(production.includes("addHook('onSend'"), false);
  assert.equal(production.includes('asset_lifecycle_event'), false);
  const legacyOnSendAt = routes.indexOf("app.addHook('onSend'");
  const legacyOnSend = routes.slice(legacyOnSendAt, routes.indexOf("app.addHook('onSend'", legacyOnSendAt + 1));
  assert.match(legacyOnSend, /isAssetRoute\(req\)\) return payload/);
  assert.equal(legacyOnSend.includes('asset_lifecycle_event'), false);
  assert.equal(legacyOnSend.includes('outbox_events'), false);
  assert.equal(legacyOnSend.includes('package_release'), false);
  const hook = idempotency.slice(idempotency.indexOf('export function assetIdempotencyOnSend'));
  assert.equal(hook.includes('asset_lifecycle_event'), false);
  assert.equal(hook.includes('outbox_events'), false);
  assert.equal(hook.includes('package_release'), false);
  assert.equal(hook.includes('artifact_release_pointer'), false);
  assert.equal(routes.includes('startOutboxRelay'), false);
  assert.equal(routes.includes('startOutboxDelivery'), false);
});

test('提交前终止后端：无 Release、无可消费半成品，同键重试只有一份', async () => {
  const prepared = await prepareEvaluated(KILL_ASSET, killVersionId);
  evidence('kill_before', { versionId: killVersionId, ...prepared });

  await setGate('terminate');
  const pending = publish(KILL_ASSET);
  let holding;
  let sawSleep = false;
  const finishedTooSoon = pending.then((res) => {
    if (sawSleep) return res;
    throw new Error(`publish returned before the pre-commit interrupt: ${res.status} ${JSON.stringify(res.body)}`);
  });
  try {
    holding = await Promise.race([
      waitForSleepingPublish(),
      finishedTooSoon,
    ]);
    sawSleep = true;
    const during = await snapshot(killVersionId);
    evidence('kill_holding', { pid: holding.pid, txid: holding.txid, during });
    assert.ok(holding.txid, 'the open transaction must have an xid before commit');
    assertAbsent('during open publish transaction', during);

    await setGate('kill');
    const failed = await pending;
    assert.equal(failed.status >= 500, true, JSON.stringify(failed.body));
    const afterKill = await snapshot(killVersionId);
    evidence('kill_after', { httpStatus: failed.status, txid: holding.txid, afterKill });
    assertAbsent('after backend terminate', afterKill);

    await new Promise((resolve) => setTimeout(resolve, 400));
    const scope = onSendProbeScope();
    const begun = await beginIdempotency(admin, scope);
    assert.equal(begun.outcome, 'NEW', 'the onSend probe must open a full six-part idempotency scope');
    const hook = assetIdempotencyOnSend(admin);
    const probeBody = { id: killVersionId, lifecycle_state: 'PUBLISHED' };
    await hook(
      {
        method: 'POST',
        url: `/api/v1/assets/${KILL_ASSET}/versions/1.0.0/publish`,
        headers: { 'idempotency-key': scope.idempotencyKey },
        assetIdempotency: { scope, handled: false },
      },
      { statusCode: 200, raw: { statusCode: 200 } },
      JSON.stringify(probeBody),
    );
    const afterHook = await snapshot(killVersionId);
    const idempotencyRow = (await admin.query(
      `SELECT state, response_status FROM idempotency_record
        WHERE tenant_id=$1 AND actor_kind=$2 AND actor_id=$3 AND method=$4 AND route_template=$5 AND idempotency_key=$6`,
      [scope.tenantId, scope.actorKind, scope.actorId, scope.method, scope.routeTemplate, scope.idempotencyKey],
    )).rows[0];
    evidence('kill_after_onsend', {
      txid: holding.txid,
      scope: {
        tenantId: scope.tenantId,
        actorKind: scope.actorKind,
        actorId: scope.actorId,
        method: scope.method,
        routeTemplate: scope.routeTemplate,
        idempotencyKey: scope.idempotencyKey,
        requestHash: scope.requestHash,
      },
      idempotencyState: idempotencyRow?.state ?? null,
      afterHook,
    });
    assert.equal(afterHook.lifecycleState, 'EVALUATED', 'onSend must not publish the projection');
    assert.equal(afterHook.definitionStatus, 'draft', 'onSend must not activate the definition');
    assert.equal(afterHook.publishedEvents, 0, 'onSend must not insert a lifecycle event');
    assert.equal(afterHook.publishAudits, 0, 'onSend must not insert a publish audit');
    assert.equal(afterHook.publishedOutbox, 0, 'onSend must not insert an outbox row');
    assert.equal(afterHook.packageRelease, 0, 'onSend must not insert package_release');
    assert.equal(afterHook.consumablePointers, 0, 'onSend must not write release.CONSUMABLE');
    assert.equal(afterHook.legacyIdempotency, 0, 'the asset route must not use the legacy onSend store');
    assert.equal(idempotencyRow?.state, 'SUCCEEDED', 'a complete six-part scope must let onSend finish the idempotency record only');
    assert.equal(Number(idempotencyRow?.response_status), 200);
  } finally {
    await setGate('kill');
    await pending.catch(() => {});
    await setGate('off');
  }

  const first = await publish(KILL_ASSET);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const committed = await snapshot(killVersionId);
  const expectedKey = `asset-lifecycle:publish:${killVersionId}:${committed.contentDigest}`;
  evidence('kill_retry', { txid: holding.txid, expectedKey, committed });
  assertLifecyclePublishOutcome('retry after injected backend terminate', committed);
  assert.equal(committed.publishKey, expectedKey);

  const second = await publish(KILL_ASSET);
  assert.equal(second.status, 200, JSON.stringify(second.body));
  const replayed = await snapshot(killVersionId);
  evidence('kill_replay', { txid: holding.txid, replayed });
  assertLifecyclePublishOutcome('second retry after injected backend terminate', replayed);
  assert.equal(replayed.publishKey, expectedKey, 'the same publish idempotency key must not write a second release');
});

test('提交前断开连接：事务内可见的发布事实对外不可见，同键重试只有一份', async () => {
  const prepared = await prepareEvaluated(DROP_ASSET, dropVersionId);
  evidence('drop_before', { versionId: dropVersionId, ...prepared });

  const victim = new Client(admin.connectionParameters);
  victim.on('error', () => {});
  await victim.connect();
  let txid = '';
  try {
    await victim.query('BEGIN');
    txid = (await victim.query("SELECT pg_current_xact_id()::text AS txid, pg_backend_pid() AS pid")).rows[0].txid;
    const insideWrite = await recordLifecycleEvent(victim, {
      assetId: DROP_ASSET,
      versionId: dropVersionId,
      toState: 'PUBLISHED',
      fromState: 'EVALUATED',
      actorType: 'human',
      actorId: 'dev',
      requestId: 'r301-interrupt-disconnect',
      tenantId: 'tenant-a',
      reason: 'pre-commit disconnect probe',
      contentDigest: prepared.contentDigest,
      idempotencyKey: `asset-lifecycle:publish:${dropVersionId}:${prepared.contentDigest}`,
      safeReasonCode: 'ASSET_VERSION_PUBLISHED',
    });
    assert.equal(insideWrite.replayed, false);
    const inside = Number((await victim.query(
      "SELECT count(*)::int AS n FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state='PUBLISHED'",
      [dropVersionId],
    )).rows[0].n);
    assert.equal(inside, 1, 'the interrupted transaction itself must be able to see its unpublished write');
    const outside = await snapshot(dropVersionId);
    evidence('drop_open', { txid, inside, outside });
    assertAbsent('while the publish transaction is open', outside);
    const stream = victim.connection.stream;
    stream.on('error', () => {});
    stream.destroy();
  } finally {
    await victim.end().catch(() => {});
  }

  await new Promise((resolve) => setTimeout(resolve, 200));
  const afterDrop = await snapshot(dropVersionId);
  evidence('drop_after', { txid, afterDrop });
  assertAbsent('after disconnect', afterDrop);
  assert.equal(afterDrop.lifecycleState, 'EVALUATED');

  const first = await publish(DROP_ASSET);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const committed = await snapshot(dropVersionId);
  const expectedKey = `asset-lifecycle:publish:${dropVersionId}:${prepared.contentDigest}`;
  evidence('drop_retry', { txid, expectedKey, committed });
  assertLifecyclePublishOutcome('retry after injected disconnect', committed);
  assert.equal(committed.publishKey, expectedKey);

  const second = await publish(DROP_ASSET);
  assert.equal(second.status, 200, JSON.stringify(second.body));
  const replayed = await snapshot(dropVersionId);
  evidence('drop_replay', { txid, replayed });
  assertLifecyclePublishOutcome('second retry after injected disconnect', replayed);
  assert.equal(replayed.publishKey, expectedKey);
});

test('成功发布对照：生命周期发布不写 package_release 或 release.CONSUMABLE', async () => {
  const prepared = await prepareEvaluated(OK_ASSET, okVersionId);
  const res = await publish(OK_ASSET);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const committed = await snapshot(okVersionId);
  const expectedKey = `asset-lifecycle:publish:${okVersionId}:${prepared.contentDigest}`;
  evidence('success_control', { versionId: okVersionId, expectedKey, committed });
  assertLifecyclePublishOutcome('successful lifecycle publish', committed);
  assert.equal(committed.publishKey, expectedKey);

  const again = await publish(OK_ASSET);
  assert.equal(again.status, 200, JSON.stringify(again.body));
  const replayed = await snapshot(okVersionId);
  evidence('success_replay', { expectedKey, replayed });
  assertLifecyclePublishOutcome('replay of successful lifecycle publish', replayed);
  assert.equal(replayed.publishKey, expectedKey);
});
