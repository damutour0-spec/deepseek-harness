// GAPA-R3-01.DELIVER：Outbox 投递进程与消费幂等的隔离库证据（embedded-postgres，一次性）。
//
// 覆盖：
//   1) 消费者关闭时，冻结/评估/发布已提交的投影、生命周期事件、业务审计、Outbox 行仍在；
//   2) relay 能发布资产事件（asset.version.*），收到 ack 才标记 sent，失败保留 pending + 退避；
//   3) 投递进程只读 Outbox：成功才写消费回执，同一条事实再次投递不产生第二份 Release 副作用；
//   4) 投递失败不写回执、不标记送达、不回滚已提交事实，下一轮重试成功。
//
// 证据为一次性 embedded-postgres 隔离库；不代表生产验收，也不把本文件当全量回归。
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
import { relayOutboxOnce, enqueueOutbox } from '../src/outbox.ts';
import { ASSET_RELEASE_NOTIFICATION_EVENT_TYPES, createAssetReleaseNotificationDelivery, deliverOutboxEvent, deliverOutboxOnce, outboxDeliveryKey } from '../src/outbox-delivery.ts';
import { OUTBOX_STREAM_SUBJECTS } from '../src/nats.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_r301_deliver_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = process.env.R301_DELIVER_PGDATA || join(HERE, `../.pgdata-test-r301-deliver-${process.pid}`);
const previousAuthDisabled = process.env.AUTH_DISABLED;

const OK_ASSET = 'asset.r301d.ok';
const RETRY_ASSET = 'asset.r301d.retry';
const okVersionId = `${OK_ASSET}@1.0.0`;
const retryVersionId = `${RETRY_ASSET}@1.0.0`;

let epg;
let pool;
let client;
let app;
let baseUrl;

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
    body: { version, schema: { name: `${assetId}-${version}` }, deps: [], acl: {}, source: { origin: 'r301d' } },
  });
const evaluate = (assetVersionId, extra = {}) =>
  call('POST', '/api/v1/asset-evaluation-runs', {
    body: { assetVersionId, datasetVersion: 'ds.r301d', gateVersion: 'gate.r301d', ...extra },
  });
const publish = (assetId, version = '1.0.0') =>
  call('POST', `/api/v1/assets/${encode(assetId)}/versions/${encode(version)}/publish`, {});

async function outboxRows(versionId, eventType) {
  return (await pool.query(
    'SELECT * FROM outbox_events WHERE aggregate_type=$1 AND aggregate_id=$2 AND event_type=$3 ORDER BY available_at, id',
    ['asset_version', versionId, eventType],
  )).rows;
}

async function eventRows(versionId, toState) {
  return (await pool.query(
    'SELECT * FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state=$2',
    [versionId, toState],
  )).rows;
}

async function auditRows(action, versionId) {
  return (await pool.query(
    "SELECT * FROM asset_audit_event WHERE action=$1 AND outcome='SUCCEEDED' AND resource_id=$2",
    [action, versionId],
  )).rows;
}

async function noticeCount(deliveryKey, consumer = 'release-projection') {
  return (await pool.query(
    'SELECT count(*)::int AS n FROM r301d_release_notices WHERE consumer=$1 AND delivery_key=$2',
    [consumer, deliveryKey],
  )).rows[0].n;
}

// 下游 Release 投影的替身：以 business idempotency key 为主键，重复投递不会产生第二份。
const releaseConsumer = {
  name: 'release-projection',
  eventTypes: ['asset.version.published.v1'],
  async deliver(event, tx) {
    await tx.query(
      `INSERT INTO r301d_release_notices (delivery_key, consumer, outbox_event_id, event_type, asset_version_id)
       VALUES ($1,$2,$3,$4,$5)`,
      [outboxDeliveryKey(event), 'release-projection', event.id, event.event_type, event.aggregate_id],
    );
  },
};

// Windows 中文用户名下 embedded-postgres 的 initdb 会把非 ASCII 的安装/share 路径按本地编码
// 传给单用户后端，UTF8 集群起不来。CI/Linux 用 embedded 默认路径；本机可用
// R301_DELIVER_DATABASE_URL 指向一次性 postgres:16 实例（仍是一次性隔离库）。
const EXTERNAL_DATABASE_URL = process.env.R301_DELIVER_DATABASE_URL;

before(async () => {
  process.env.AUTH_DISABLED = 'true';
  let embeddedPort = 0;
  if (EXTERNAL_DATABASE_URL) {
    client = new Client({ connectionString: EXTERNAL_DATABASE_URL });
  } else {
    embeddedPort = await freePort();
    epg = new EmbeddedPostgres({
      databaseDir: PG_DIR, user: USER, password: PASS, port: embeddedPort, persistent: false,
      initdbFlags: ['--locale=C', '--encoding=UTF8'],
    });
    await epg.initialise();
    await epg.start();
    await epg.createDatabase(DB);
    client = new Client({ host: 'localhost', port: embeddedPort, user: USER, password: PASS, database: DB });
  }
  await client.connect();
  await runMigrations(client);
  for (const assetId of [OK_ASSET, RETRY_ASSET]) {
    await client.query(
      `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind)
       VALUES ($1,'Tool',$1,'u.owner-a','tenant-a','draft','tool')`,
      [assetId],
    );
  }
  await client.query(`
    CREATE TABLE r301d_release_notices (
      consumer         TEXT NOT NULL,
      delivery_key     TEXT NOT NULL,
      outbox_event_id  TEXT NOT NULL,
      event_type       TEXT NOT NULL,
      asset_version_id TEXT NOT NULL,
      created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (consumer, delivery_key)
    )
  `);
  await client.end();
  client = undefined;

  pool = EXTERNAL_DATABASE_URL
    ? new Pool({ connectionString: EXTERNAL_DATABASE_URL, max: 8 })
    : new Pool({ host: 'localhost', port: embeddedPort, user: USER, password: PASS, database: DB, max: 8 });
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

test('NATS 流覆盖资产事件主题，relay 不会因无匹配 stream 永远 pending', () => {
  assert.equal(OUTBOX_STREAM_SUBJECTS.includes('asset.>'), true);
  assert.equal(OUTBOX_STREAM_SUBJECTS.includes('releases.>'), true);
  assert.equal(OUTBOX_STREAM_SUBJECTS.includes('events.>'), true);
});

test('幂等键优先取业务键，不把同一 Release 的后续事件合并', () => {
  assert.equal(outboxDeliveryKey({ id: 'evt.row1', payload: { idempotencyKey: 'idem.a', eventId: 'evt.event', id: 'rel.1' } }), 'idem.a');
  assert.equal(outboxDeliveryKey({ id: 'evt.row2', payload: { eventId: 'evt.event' } }), 'evt.event');
  assert.equal(outboxDeliveryKey({ id: 'evt.row3', payload: { id: 'rel.1' } }), 'evt.row3');
  assert.deepEqual(ASSET_RELEASE_NOTIFICATION_EVENT_TYPES.includes('releases.approved'), true);
  const notifier = createAssetReleaseNotificationDelivery(async () => {});
  assert.equal(notifier.name, 'asset-release-notifier');
  assert.deepEqual([...notifier.eventTypes], [...ASSET_RELEASE_NOTIFICATION_EVENT_TYPES]);
});

test('消费者关闭：冻结/评估/发布提交的四类事实仍在，且没有投递回执', async () => {
  const frozen = await freeze(OK_ASSET);
  assert.equal(frozen.status, 200, JSON.stringify(frozen.body));
  const evaluated = await evaluate(okVersionId, { id: 'aer.r301d.ok' });
  assert.equal(evaluated.status, 200, JSON.stringify(evaluated.body));
  const published = await publish(OK_ASSET);
  assert.equal(published.status, 200, JSON.stringify(published.body));

  const version = (await pool.query('SELECT lifecycle_state FROM asset_version WHERE id=$1', [okVersionId])).rows[0];
  assert.equal(version.lifecycle_state, 'PUBLISHED');
  assert.equal((await eventRows(okVersionId, 'PUBLISHED')).length, 1);
  assert.equal((await auditRows('ast.version.publish', okVersionId)).length, 1);
  const outbox = await outboxRows(okVersionId, 'asset.version.published.v1');
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].status, 'pending', 'consumer never ran; outbox rows stay pending');

  const receipts = (await pool.query('SELECT count(*)::int AS n FROM outbox_deliveries')).rows[0].n;
  assert.equal(receipts, 0, 'closing the consumer must not write delivery receipts');
});

test('relay 接入资产事件：ack 后才 sent，失败保留 pending 并退避', async () => {
  const published = await outboxRows(okVersionId, 'asset.version.published.v1');
  assert.equal(published.length, 1);

  const failing = async () => { throw new Error('NATS unavailable'); };
  const failedSent = await relayOutboxOnce(pool, failing);
  assert.equal(failedSent, 0);
  const afterFailure = (await pool.query('SELECT status, retry_count, last_error FROM outbox_events WHERE id=$1', [published[0].id])).rows[0];
  assert.equal(afterFailure.status, 'pending', 'failed relay must not mark the event sent');
  assert.equal(afterFailure.retry_count, 1);
  assert.equal(afterFailure.last_error, 'NATS unavailable');

  // 恢复成功后（index.ts 用 OUTBOX_STREAM_SUBJECTS 覆盖 asset.>），再投递才标记 sent。
  // 失败行按指数退避延后 1s，等待 available_at 到期后再模拟下一轮 relay。
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const subjects = [];
  const sent = await relayOutboxOnce(pool, async (subject) => { subjects.push(subject); });
  assert.equal(sent >= 1, true);
  assert.equal(subjects.includes('asset.version.published.v1'), true);
  const afterAck = (await pool.query('SELECT status, sent_at, last_error FROM outbox_events WHERE id=$1', [published[0].id])).rows[0];
  assert.equal(afterAck.status, 'sent');
  assert.ok(afterAck.sent_at);
  assert.equal(afterAck.last_error, null);
});

test('投递进程幂等：同一事实再次投递不产生第二份 Release 副作用', async () => {
  const report = await deliverOutboxOnce(pool, [releaseConsumer]);
  assert.equal(report.delivered, 1, JSON.stringify(report));
  assert.equal(report.failed, 0);
  const rows = (await pool.query('SELECT * FROM r301d_release_notices')).rows;
  assert.equal(rows.length, 1, 'one delivered fact must produce one downstream Release notice');
  assert.equal(rows[0].asset_version_id, okVersionId);

  const second = await deliverOutboxOnce(pool, [releaseConsumer]);
  assert.equal(second.delivered, 0);
  assert.equal(second.failed, 0);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM r301d_release_notices')).rows[0].n, 1);

  // 模拟“回执提交前进程崩溃 / relay 重发”的重复投递：回执主键挡住，副作用不再执行。
  const event = (await outboxRows(okVersionId, 'asset.version.published.v1'))[0];
  const replay = await deliverOutboxEvent(pool, releaseConsumer, event);
  assert.equal(replay, 'duplicate');
  assert.equal(await noticeCount(outboxDeliveryKey(event)), 1);

  // 投递不改 Outbox 业务行，也不产生第二份生命周期事件/审计。
  const outboxAfter = (await pool.query('SELECT status FROM outbox_events WHERE id=$1', [event.id])).rows[0];
  assert.equal(outboxAfter.status, event.status);
  assert.equal((await eventRows(okVersionId, 'PUBLISHED')).length, 1);
  assert.equal((await auditRows('ast.version.publish', okVersionId)).length, 1);
});

test('投递失败不写回执、不算送达、不回滚已提交事实；重试成功后只产生一份', async () => {
  const frozen = await freeze(RETRY_ASSET);
  assert.equal(frozen.status, 200, JSON.stringify(frozen.body));
  const evaluated = await evaluate(retryVersionId, { id: 'aer.r301d.retry' });
  assert.equal(evaluated.status, 200, JSON.stringify(evaluated.body));
  const published = await publish(RETRY_ASSET);
  assert.equal(published.status, 200, JSON.stringify(published.body));
  const pending = (await outboxRows(retryVersionId, 'asset.version.published.v1'))[0];
  assert.equal(pending.status, 'pending');

  const flaky = {
    name: 'flaky-notifier',
    eventTypes: ['asset.version.published.v1'],
    async deliver(event) {
      if (event.aggregate_id !== retryVersionId) return; // 其它资产事实与本用例无关
      throw new Error('downstream sink down');
    },
  };
  const failed = await deliverOutboxOnce(pool, [flaky]);
  assert.equal(failed.failed, 1);
  assert.equal(failed.delivered, 1, 'the already-known OK fact is a no-op for this consumer');
  assert.equal(
    (await pool.query('SELECT count(*)::int AS n FROM outbox_deliveries WHERE consumer=$1 AND outbox_event_id=$2', ['flaky-notifier', pending.id])).rows[0].n,
    0,
  );
  const afterFailure = (await pool.query('SELECT status, retry_count, last_error FROM outbox_events WHERE id=$1', [pending.id])).rows[0];
  assert.equal(afterFailure.status, 'pending', 'delivery failure must not mark the outbox row sent');
  assert.equal(afterFailure.retry_count, 0, 'delivery process must not consume relay retry metadata');
  assert.equal(afterFailure.last_error, null);

  // 已提交的四类事实不因投递失败回滚。
  assert.equal((await pool.query('SELECT lifecycle_state FROM asset_version WHERE id=$1', [retryVersionId])).rows[0].lifecycle_state, 'PUBLISHED');
  assert.equal((await eventRows(retryVersionId, 'PUBLISHED')).length, 1);
  assert.equal((await auditRows('ast.version.publish', retryVersionId)).length, 1);
  assert.equal((await outboxRows(retryVersionId, 'asset.version.published.v1')).length, 1);

  // 下一轮换成可用的同一消费者：只投递一次。
  const good = {
    name: 'flaky-notifier',
    eventTypes: ['asset.version.published.v1'],
    async deliver(event, tx) {
      if (event.aggregate_id !== retryVersionId) return;
      await tx.query(
        `INSERT INTO r301d_release_notices (delivery_key, consumer, outbox_event_id, event_type, asset_version_id)
         VALUES ($1,$2,$3,$4,$5)`,
        [outboxDeliveryKey(event), 'flaky-notifier', event.id, event.event_type, event.aggregate_id],
      );
    },
  };
  const retried = await deliverOutboxOnce(pool, [good]);
  assert.equal(retried.delivered, 1, JSON.stringify(retried));
  assert.equal(await noticeCount(outboxDeliveryKey(pending), 'flaky-notifier'), 1);
  assert.equal((await deliverOutboxOnce(pool, [good])).delivered, 0);
});

test('同一幂等键的两条 Outbox 行不会产生第二份 Release', async () => {
  // 先排空上一个用例留给同一消费者的待投递事实，使本用例只观察两条同键 Outbox 行。
  await deliverOutboxOnce(pool, [releaseConsumer]);
  const payload = { idempotencyKey: 'asset-lifecycle:publish:asset.r301d.dup@1.0.0:digest', eventId: 'evt.r301d.dup', toState: 'PUBLISHED' };
  await enqueueOutbox(pool, 'asset_version', 'asset.r301d.dup@1.0.0', 'asset.version.published.v1', payload);
  await enqueueOutbox(pool, 'asset_version', 'asset.r301d.dup@1.0.0', 'asset.version.published.v1', payload);
  const report = await deliverOutboxOnce(pool, [releaseConsumer]);
  assert.equal(report.delivered, 1);
  assert.equal(report.duplicates, 1, 'the second row with the same idempotency key must be skipped');
  assert.equal(await noticeCount(payload.idempotencyKey), 1);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM outbox_deliveries WHERE consumer='release-projection' AND delivery_key=$1", [payload.idempotencyKey])).rows[0].n, 1);
});

test('v73 迁移可重跑：重复应用不改变回执表结构与已有回执', async () => {
  const migration = readFileSync(new URL('../db/migration-v73-outbox-delivery.sql', import.meta.url), 'utf8').replace(/--[^\n]*/g, '');
  const statements = migration.split(';').map((part) => part.trim()).filter(Boolean);
  const before = (await pool.query('SELECT count(*)::int AS n FROM outbox_deliveries')).rows[0].n;
  for (let round = 0; round < 2; round += 1) {
    for (const statement of statements) await pool.query(statement);
  }
  const after = (await pool.query('SELECT count(*)::int AS n FROM outbox_deliveries')).rows[0].n;
  assert.equal(after, before, 'replaying v73 must not drop existing delivery receipts');
  const indexes = (await pool.query("SELECT indexname FROM pg_indexes WHERE tablename='outbox_deliveries'")).rows.map((row) => row.indexname);
  assert.ok(indexes.includes('outbox_deliveries_pkey'));
  assert.ok(indexes.includes('uq_outbox_deliveries_delivery_key'));
  assert.ok(indexes.includes('idx_outbox_deliveries_event'));
});
