// Item 111 child process. The parent SIGKILLs this OS process.
// publish-server: the asset publish routes used by the governance API.
// deliver-*: deliverOutboxEvent / createAssetReleaseNotificationDelivery.
// Schema is created by the parent test. This process only stops when the parent kills it or the delivery call finishes.
import Fastify from 'fastify';
import { Pool } from 'pg';
import { registerAssets } from '../src/assets.ts';
import { registerV1 } from '../src/v1.ts';
import { registerAssetProduction } from '../src/asset-production.ts';
import { registerAssetIdentityRoutes } from '../src/assets/routes.ts';
import { createAssetReleaseNotificationDelivery, deliverOutboxEvent, outboxDeliveryKey } from '../src/outbox-delivery.ts';

const role = process.env.ITEM111_ROLE || '';
const connectionString = process.env.ITEM111_DATABASE_URL || '';
const applicationName = process.env.ITEM111_APPLICATION_NAME || `item111-${role || 'child'}`;

function fail(message, code = 1) {
  console.error(message);
  process.exit(code);
}

if (!connectionString) fail('ITEM111_DATABASE_URL is required', 2);

const pool = new Pool({ connectionString, max: 8, application_name: applicationName });
pool.on('error', () => {});
pool.on('connect', (client) => { client.on('error', () => {}); });

async function armSession(client) {
  if (!client || client.__item111) return;
  client.__item111 = true;
  // 运行中的查询靠 client_connection_check 发现死客户端。
  // 空闲事务靠短 TCP keepalive，避免父进程 SIGKILL 后会话一直占着未提交回执。
  await client.query("SET client_connection_check_interval = '500ms'").catch(() => {});
  await client.query('SET tcp_keepalives_idle = 1').catch(() => {});
  await client.query('SET tcp_keepalives_interval = 1').catch(() => {});
  await client.query('SET tcp_keepalives_count = 2').catch(() => {});
}

const rawConnect = pool.connect.bind(pool);
pool.connect = async (...args) => {
  if (typeof args[0] === 'function') {
    const userCb = args[0];
    return rawConnect(async (err, client, release) => {
      if (!err) await armSession(client);
      userCb(err, client, release);
    });
  }
  const client = await rawConnect();
  await armSession(client);
  return client;
};

async function holdWhile(tx, modeName) {
  for (;;) {
    const mode = (await tx.query('SELECT mode FROM item111_gate WHERE id=1')).rows[0]?.mode;
    if (mode !== modeName) return;
    await tx.query('SELECT pg_sleep(0.05)');
  }
}

async function targetEvent() {
  const aggregateId = process.env.ITEM111_AGGREGATE_ID || '';
  if (!aggregateId) fail('ITEM111_AGGREGATE_ID is required', 2);
  const row = (await pool.query(
    `SELECT * FROM outbox_events
      WHERE aggregate_type='asset_version' AND aggregate_id=$1 AND event_type='asset.version.published.v1'
      ORDER BY available_at, id
      LIMIT 1`,
    [aggregateId],
  )).rows[0];
  if (!row) fail('ITEM111_NO_EVENT', 3);
  return row;
}

async function runPublishServer() {
  const port = Number(process.env.PORT);
  if (!Number.isInteger(port) || port <= 0) fail('PORT is required', 2);
  const app = Fastify({ logger: false });
  registerAssets(app, pool);
  registerV1(app, pool);
  registerAssetProduction(app, pool);
  registerAssetIdentityRoutes(app, pool);
  await app.listen({ port, host: '127.0.0.1' });
  console.log(`ITEM111_READY port=${port}`);
}

async function runDeliverHold() {
  const consumer = process.env.ITEM111_CONSUMER || 'item111-txn';
  const holdMode = process.env.ITEM111_HOLD_MODE || '';
  const event = await targetEvent();
  const delivery = {
    name: consumer,
    eventTypes: ['asset.version.published.v1'],
    async deliver(row, tx) {
      await tx.query(
        `INSERT INTO item111_effect (consumer, delivery_key, outbox_event_id) VALUES ($1,$2,$3)`,
        [consumer, outboxDeliveryKey(row), row.id],
      );
      if (holdMode) await holdWhile(tx, holdMode);
    },
  };
  const outcome = await deliverOutboxEvent(pool, delivery, event);
  console.log(`ITEM111_DELIVER_DONE ${JSON.stringify({ outcome, consumer, eventId: event.id })}`);
  await pool.end();
}

async function runDeliverNotify() {
  const consumer = process.env.ITEM111_CONSUMER || 'item111-notify';
  const holdMode = process.env.ITEM111_HOLD_MODE || '';
  const dedupe = process.env.ITEM111_DEDUPE === '1';
  const event = await targetEvent();
  const external = new Pool({ connectionString, max: 2, application_name: `${applicationName}-external` });
  external.on('error', () => {});
  const delivery = createAssetReleaseNotificationDelivery(async (row, deliveryKey) => {
    await external.query(
      `INSERT INTO item111_external_attempt (consumer, delivery_key, outbox_event_id) VALUES ($1,$2,$3)`,
      [consumer, deliveryKey, row.id],
    );
    if (dedupe) {
      await external.query(
        `INSERT INTO item111_external_effect (consumer, delivery_key, outbox_event_id) VALUES ($1,$2,$3)
         ON CONFLICT (consumer, delivery_key) DO NOTHING`,
        [consumer, deliveryKey, row.id],
      );
    }
    if (holdMode) {
      const client = await pool.connect();
      try {
        await holdWhile(client, holdMode);
      } finally {
        client.release();
      }
    }
  }, consumer);
  const outcome = await deliverOutboxEvent(pool, delivery, event);
  console.log(`ITEM111_DELIVER_DONE ${JSON.stringify({ outcome, consumer, eventId: event.id, dedupe })}`);
  await external.end();
  await pool.end();
}

const runners = {
  'publish-server': runPublishServer,
  'deliver-hold': runDeliverHold,
  'deliver-notify': runDeliverNotify,
};

const run = runners[role];
if (!run) fail(`unknown ITEM111_ROLE ${role}`, 2);
run().catch((error) => {
  console.error(error?.stack || String(error));
  process.exit(1);
});
