// ACX-A-REL-02：五类发布失败各跑一次（lab）。只观察现有发布指针、生命周期事务和 Outbox 投递。
// 不改产品，不新编 REQ 编号，不连接生产库，不把本文件写成生产准入。
//
// 五态只统计 artifact_release_pointer.release_state。
// asset_version 的 FROZEN / EVALUATED / PUBLISHED 是生命周期词，不是 release.FROZEN / release.CONSUMABLE。
// 指针表的检查约束只允许 release.CONSUMABLE，所以本运行里前四个 release.* 态保持 0。
// 指针提交不写 Outbox。Outbox 与生命周期业务行一起提交；回执出现之前，该事件尚未投递。
//
// 默认 embedded-postgres。Windows 中文用户名下 initdb 失败时，用 REL02_DATABASE_URL
// 指向一次性 postgres:16（127.0.0.1，非 5432）。本进程会在该实例上另建数据库，结束时删除。
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { Client, Pool } from 'pg';

const HERE = dirname(fileURLToPath(import.meta.url));
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = process.env.REL02_PGDATA || join(HERE, `../.pgdata-test-rel02-${process.pid}`);
const EXTERNAL = process.env.REL02_DATABASE_URL || '';
const STORAGE_DIR = mkdtempSync(join(tmpdir(), 'rel02-storage-'));
process.env.STORAGE_DIR = STORAGE_DIR;

const { publishVerifiedArtifactRelease } = await import('../src/artifact-release.ts');
const { deliverOutboxOnce, outboxDeliveryKey } = await import('../src/outbox-delivery.ts');

const RELEASE_STATES = Object.freeze([
  'release.CREATED',
  'release.FROZEN',
  'release.APPROVED',
  'release.SIGNED',
  'release.CONSUMABLE',
]);
const NON_CONSUMABLE_STATES = Object.freeze(RELEASE_STATES.filter((state) => state !== 'release.CONSUMABLE'));

const OUTBOX_ASSET = 'asset.rel02.outbox';
const OUTBOX_VERSION = `${OUTBOX_ASSET}@1.0.0`;
const PUBLISHED_EVENT = 'asset.version.published.v1';

let epg;
let pool;
let admin;
let app;
let baseUrl;
let maintenanceUrl = '';
let databaseName = '';
let serverVersion = '';

function refuseProductionUrl(raw) {
  const url = new URL(raw);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host !== '127.0.0.1' && host !== 'localhost') throw new Error(`refusing non-local database host ${host}`);
  if (!url.port || url.port === '5432') throw new Error('refusing default PostgreSQL port 5432');
  return url;
}

function sha256(bytes) {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

function evidence(phase, payload) {
  console.log(`REL02 ${phase} ${JSON.stringify(payload)}`);
}

function emptyStates() {
  return Object.fromEntries(RELEASE_STATES.map((state) => [state, 0]));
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

function trackingStore() {
  return {
    lastUri: null,
    removed: [],
    putStaging(data) {
      const path = join(STORAGE_DIR, `obj.${randomBytes(8).toString('hex')}`);
      writeFileSync(path, data);
      const uri = `file://${path}`;
      this.lastUri = uri;
      return { uri, size: data.length, digest: sha256(data) };
    },
    readBack(uri) {
      const path = uri.replace(/^file:\/\//, '');
      return existsSync(path) ? readFileSync(path) : null;
    },
    remove(uri) {
      this.removed.push(uri);
      rmSync(uri.replace(/^file:\/\//, ''), { force: true });
    },
  };
}

function lyingStore() {
  return {
    removed: [],
    putStaging(bytes) {
      const path = join(STORAGE_DIR, `lie.${randomBytes(8).toString('hex')}`);
      writeFileSync(path, bytes.subarray(0, Math.max(0, bytes.length - 1)));
      return { uri: `file://${path}`, size: bytes.length, digest: sha256(bytes) };
    },
    readBack(uri) {
      const path = uri.replace(/^file:\/\//, '');
      return existsSync(path) ? readFileSync(path) : null;
    },
    remove(uri) {
      this.removed.push(uri);
      rmSync(uri.replace(/^file:\/\//, ''), { force: true });
    },
  };
}

async function count(sql, params = []) {
  return Number((await pool.query(sql, params)).rows[0].n);
}

async function facts() {
  return {
    releaseRows: await count('SELECT count(*)::int AS n FROM artifact_release_pointer'),
    lifecycleEvents: await count('SELECT count(*)::int AS n FROM asset_lifecycle_event'),
    audits: await count('SELECT count(*)::int AS n FROM asset_audit_event'),
    outbox: await count('SELECT count(*)::int AS n FROM outbox_events'),
    receipts: await count('SELECT count(*)::int AS n FROM outbox_deliveries'),
    packageRelease: await count('SELECT count(*)::int AS n FROM package_release'),
  };
}

function assertNoExtraFacts(label, before, after, allow = {}) {
  for (const key of ['releaseRows', 'lifecycleEvents', 'audits', 'outbox', 'packageRelease']) {
    assert.equal(after[key], before[key] + (allow[key] ?? 0), `${label}: ${key} must not grow a second fact`);
  }
}

async function stateVector(idempotencyKey = null) {
  const { rows } = await pool.query(
    `SELECT release_state, count(*)::int AS n
       FROM artifact_release_pointer
      WHERE ($1::text IS NULL OR idempotency_key = $1)
      GROUP BY release_state`,
    [idempotencyKey],
  );
  const states = emptyStates();
  for (const row of rows) {
    if (Object.prototype.hasOwnProperty.call(states, row.release_state)) states[row.release_state] = row.n;
    else states[row.release_state] = row.n;
  }
  return states;
}

async function releaseView(idempotencyKey) {
  const states = await stateVector(idempotencyKey);
  const row = (await pool.query(
    `SELECT id, xmin::text AS txid, release_state, content_digest, object_uri, size_bytes::int AS size_bytes
       FROM artifact_release_pointer WHERE idempotency_key=$1`,
    [idempotencyKey],
  )).rows[0] ?? null;
  return {
    states,
    operatorVisible: RELEASE_STATES.some((state) => states[state] > 0),
    consumable: states['release.CONSUMABLE'] > 0,
    nonConsumableVisible: NON_CONSUMABLE_STATES.some((state) => states[state] > 0),
    row,
  };
}

async function uriReferences(uri) {
  return count('SELECT count(*)::int AS n FROM artifact_release_pointer WHERE object_uri=$1', [uri]);
}

async function setGate(mode) {
  await admin.query('UPDATE rel02_gate SET mode=$1 WHERE id=1', [mode]);
}

async function waitForSleeping(timeoutMs = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const rows = (await admin.query(
      `SELECT pid, backend_xid::text AS txid, state, wait_event
         FROM pg_stat_activity
        WHERE datname = current_database()
          AND pid <> pg_backend_pid()
          AND backend_xid IS NOT NULL
          AND wait_event = 'PgSleep'`,
    )).rows;
    if (rows[0]) return rows[0];
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error('timed out waiting for the release transaction to sleep before commit');
}

async function txidStatus(txid) {
  const status = (await admin.query('SELECT txid_status($1::bigint) AS status', [txid])).rows[0].status;
  return status;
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

const encode = (value) => encodeURIComponent(value);

before(async () => {
  process.env.AUTH_DISABLED = 'true';
  let connection;
  if (EXTERNAL) {
    const url = refuseProductionUrl(EXTERNAL);
    maintenanceUrl = url.toString();
    const maint = new Client({ connectionString: maintenanceUrl });
    await maint.connect();
    const version = (await maint.query("SELECT version() AS version, current_setting('server_version') AS server_version")).rows[0];
    serverVersion = version.version;
    if (!String(version.server_version).startsWith('16.')) {
      await maint.end();
      throw new Error(`REL02_DATABASE_URL must be PostgreSQL 16, got ${version.server_version}`);
    }
    databaseName = `mfg_rel02_${process.pid}`;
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
    databaseName = `mfg_rel02_${process.pid}`;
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
  await migrator.query('CREATE TABLE rel02_gate (id integer PRIMARY KEY, mode text NOT NULL)');
  await migrator.query("INSERT INTO rel02_gate (id, mode) VALUES (1, 'off')");
  await migrator.query(`
    CREATE FUNCTION rel02_pointer_gate() RETURNS trigger
    LANGUAGE plpgsql AS $fn$
    DECLARE
      mode text;
    BEGIN
      SELECT g.mode INTO mode FROM rel02_gate g WHERE g.id = 1;
      IF mode = 'terminate' THEN
        LOOP
          PERFORM pg_sleep(0.05);
          SELECT g.mode INTO mode FROM rel02_gate g WHERE g.id = 1;
          EXIT WHEN mode = 'kill';
        END LOOP;
        PERFORM pg_terminate_backend(pg_backend_pid());
        RAISE EXCEPTION 'rel02 pre-commit interrupt';
      ELSIF mode = 'reject' THEN
        PERFORM pg_sleep(1.5);
        RAISE EXCEPTION 'rel02 forced commit failure';
      END IF;
      RETURN NEW;
    END;
    $fn$
  `);
  await migrator.query(`
    CREATE TRIGGER rel02_pointer_gate_trg
    AFTER INSERT ON artifact_release_pointer
    FOR EACH ROW EXECUTE FUNCTION rel02_pointer_gate()
  `);
  await migrator.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind)
     VALUES ($1,'Tool',$1,'u.owner-a','tenant-a','draft','tool')`,
    [OUTBOX_ASSET],
  );
  await migrator.query(`
    CREATE TABLE rel02_consumer_notices (
      consumer TEXT NOT NULL,
      delivery_key TEXT NOT NULL,
      outbox_event_id TEXT NOT NULL,
      PRIMARY KEY (consumer, delivery_key)
    )
  `);
  const constraint = (await migrator.query(
    "SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname='artifact_release_pointer_consumable_chk'",
  )).rows[0]?.def ?? null;
  await migrator.end();

  admin = new Client(connection);
  admin.on('error', () => {});
  await admin.connect();
  pool = new Pool({ ...connection, max: 6 });
  pool.on('error', () => {});
  pool.on('connect', (client) => { client.on('error', () => {}); });
  app = Fastify({ logger: false });
  const { registerAssets } = await import('../src/assets.ts');
  const { registerV1 } = await import('../src/v1.ts');
  const { registerAssetProduction } = await import('../src/asset-production.ts');
  const { registerAssetIdentityRoutes } = await import('../src/assets/routes.ts');
  registerAssets(app, pool);
  registerV1(app, pool);
  registerAssetProduction(app, pool);
  registerAssetIdentityRoutes(app, pool);
  await app.listen({ port: 0, host: '127.0.0.1' });
  baseUrl = `http://127.0.0.1:${app.server.address().port}`;
  evidence('engine', {
    serverVersion,
    databaseName,
    external: Boolean(EXTERNAL),
    pointerConstraint: constraint,
    releaseStates: [...RELEASE_STATES],
    productionAdmission: 'NOT ADMITTED',
  });
}, { timeout: 300000 });

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await admin?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  delete process.env.AUTH_DISABLED;
  if (epg) {
    try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
  }
  try { rmSync(STORAGE_DIR, { recursive: true, force: true }); } catch { /* 临时目录可能已被删 */ }
  if (maintenanceUrl && databaseName) {
    const maint = new Client({ connectionString: maintenanceUrl });
    try {
      await maint.connect();
      await maint.query(
        'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid <> pg_backend_pid()',
        [databaseName],
      );
      await maint.query(`DROP DATABASE IF EXISTS ${databaseName}`);
    } catch (error) {
      console.log(`REL02 cleanup ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      await maint.end().catch(() => {});
    }
  }
});

test('五类发布失败各有一条记录', { timeout: 180000 }, async (t) => {
  await t.test('指针提交与生命周期 Outbox 不在同一段', () => {
    const source = readFileSync(fileURLToPath(new URL('../src/artifact-release.ts', import.meta.url)), 'utf8');
    assert.equal(source.includes('enqueueOutbox'), false);
    assert.equal(source.includes('asset-lifecycle'), false);
    assert.equal(source.includes('recordLifecycleEvent'), false);
  });

  await t.test('进程在提交前中断：操作员看不见 Release，同键重试只有一份', async () => {
    const key = 'rel02.interrupt';
    const versions = ['skill.rel02.interrupt@1.0.0'];
    const bytes = Buffer.from('rel02-interrupt-bytes');
    const store = trackingStore();
    const before = await facts();
    const consumableBefore = (await stateVector(null))['release.CONSUMABLE'];
    await setGate('terminate');
    const pending = publishVerifiedArtifactRelease(pool, { idempotencyKey: key, versionIds: versions, bytes, store });
    let holding;
    try {
      holding = await waitForSleeping();
      const during = await releaseView(key);
      evidence('interrupt_holding', {
        txid: holding.txid,
        pid: holding.pid,
        txidStatus: 'in progress',
        stagedUri: store.lastUri,
        ...during,
        globalStates: await stateVector(null),
        eventDelivered: null,
        outboxCommittedWithPointer: false,
      });
      assert.ok(holding.txid, 'the open pointer transaction must have an xid before commit');
      assert.equal(during.operatorVisible, false);
      assert.equal(during.consumable, false);
      assert.equal(during.nonConsumableVisible, false);
      for (const state of RELEASE_STATES) assert.equal(during.states[state], 0, state);

      await setGate('kill');
      await assert.rejects(pending, (error) => error?.code === 'ARTIFACT_RELEASE_COMMIT_FAILED');
    } finally {
      await setGate('off');
      await pending.catch(() => {});
    }

    await new Promise((resolve) => setTimeout(resolve, 300));
    const status = await txidStatus(holding.txid);
    const after = await releaseView(key);
    const referenced = await uriReferences(store.lastUri);
    evidence('interrupt_after', {
      txid: holding.txid,
      txidStatus: status,
      stagedUri: store.lastUri,
      stagingRemoved: store.removed.length,
      pointerReferences: referenced,
      ...after,
      facts: await facts(),
      eventDelivered: null,
      outboxCommittedWithPointer: false,
    });
    assert.equal(status, 'aborted');
    assert.equal(after.operatorVisible, false);
    assert.equal(after.consumable, false);
    assert.equal(referenced, 0);
    assert.equal((await stateVector(null))['release.CONSUMABLE'], consumableBefore);

    const recovered = await publishVerifiedArtifactRelease(pool, { idempotencyKey: key, versionIds: versions, bytes, store: trackingStore() });
    const committed = await releaseView(key);
    const afterRetry = await facts();
    evidence('interrupt_retry', {
      txid: committed.row?.txid ?? null,
      abortedTxid: holding.txid,
      replayed: recovered.replayed,
      ...committed,
      facts: afterRetry,
      secondRelease: false,
    });
    assert.equal(recovered.replayed, false);
    assert.equal(recovered.release.id, committed.row.id);
    assert.equal(committed.operatorVisible, true);
    assert.equal(committed.consumable, true);
    assert.equal(committed.nonConsumableVisible, false);
    assert.equal(committed.states['release.CONSUMABLE'], 1);
    assert.equal(committed.row.release_state, 'release.CONSUMABLE');
    assert.equal(committed.row.content_digest, sha256(bytes));
    assertNoExtraFacts('interrupt retry', before, afterRetry, { releaseRows: 1 });

    const replayed = await publishVerifiedArtifactRelease(pool, { idempotencyKey: key, versionIds: [...versions], bytes });
    const still = await releaseView(key);
    evidence('interrupt_replay', {
      txid: still.row?.txid ?? null,
      replayed: replayed.replayed,
      sameId: replayed.release.id === recovered.release.id,
      ...still,
      facts: await facts(),
    });
    assert.equal(replayed.replayed, true);
    assert.equal(replayed.release.id, recovered.release.id);
    assert.equal(replayed.release.contentDigest, recovered.release.contentDigest);
    assert.equal(still.states['release.CONSUMABLE'], 1);
    assertNoExtraFacts('interrupt replay', afterRetry, await facts());
  });

  await t.test('数据库提交失败：暂存不被指针引用，同键重试只有一份', async () => {
    const key = 'rel02.commit-fail';
    const versions = ['skill.rel02.commit@1.0.0'];
    const bytes = Buffer.from('rel02-commit-fail-bytes');
    const store = trackingStore();
    const before = await facts();
    const consumableBefore = (await stateVector(null))['release.CONSUMABLE'];
    await setGate('reject');
    const pending = publishVerifiedArtifactRelease(pool, { idempotencyKey: key, versionIds: versions, bytes, store });
    let holding;
    try {
      holding = await waitForSleeping();
      const during = await releaseView(key);
      evidence('commit_holding', {
        txid: holding.txid,
        pid: holding.pid,
        txidStatus: 'in progress',
        stagedUri: store.lastUri,
        ...during,
        eventDelivered: null,
        outboxCommittedWithPointer: false,
      });
      assert.ok(holding.txid);
      assert.equal(during.operatorVisible, false);
      assert.equal(during.consumable, false);
      for (const state of RELEASE_STATES) assert.equal(during.states[state], 0, state);
      await assert.rejects(pending, (error) => error?.code === 'ARTIFACT_RELEASE_COMMIT_FAILED');
    } finally {
      await setGate('off');
      await pending.catch(() => {});
    }

    const status = await txidStatus(holding.txid);
    const after = await releaseView(key);
    const referenced = await uriReferences(store.lastUri);
    evidence('commit_after', {
      txid: holding.txid,
      txidStatus: status,
      stagedUri: store.lastUri,
      stagingRemoved: store.removed.length,
      stagingFileRemains: existsSync(store.lastUri.replace(/^file:\/\//, '')),
      pointerReferences: referenced,
      ...after,
      facts: await facts(),
      eventDelivered: null,
      outboxCommittedWithPointer: false,
    });
    assert.equal(status, 'aborted');
    assert.equal(after.operatorVisible, false);
    assert.equal(after.consumable, false);
    assert.equal(referenced, 0);
    assert.equal(store.removed.length, 1);
    assert.equal(existsSync(store.lastUri.replace(/^file:\/\//, '')), false);
    assert.equal((await stateVector(null))['release.CONSUMABLE'], consumableBefore);
    assertNoExtraFacts('commit failure', before, await facts());

    const recovered = await publishVerifiedArtifactRelease(pool, { idempotencyKey: key, versionIds: versions, bytes });
    const committed = await releaseView(key);
    const afterRetry = await facts();
    evidence('commit_retry', {
      txid: committed.row?.txid ?? null,
      abortedTxid: holding.txid,
      replayed: recovered.replayed,
      ...committed,
      facts: afterRetry,
    });
    assert.equal(recovered.replayed, false);
    assert.equal(committed.consumable, true);
    assert.equal(committed.operatorVisible, true);
    assert.equal(committed.states['release.CONSUMABLE'], 1);
    assert.equal(committed.row.content_digest, sha256(bytes));
    assert.notEqual(committed.row.object_uri, store.lastUri);
    assertNoExtraFacts('commit retry', before, afterRetry, { releaseRows: 1 });

    const replayed = await publishVerifiedArtifactRelease(pool, { idempotencyKey: key, versionIds: versions, bytes });
    assert.equal(replayed.replayed, true);
    assert.equal(replayed.release.id, recovered.release.id);
    assert.equal((await releaseView(key)).states['release.CONSUMABLE'], 1);
    assertNoExtraFacts('commit replay', afterRetry, await facts());
  });

  await t.test('Artifact 写入或校验失败：没有 Release 行，同键同版本集合重试只有一份', async () => {
    const key = 'rel02.artifact';
    const versions = ['schema.rel02.artifact@1.0.0', 'skill.rel02.artifact@1.0.0'];
    const bytes = Buffer.from('rel02-artifact-bytes');
    const before = await facts();
    const consumableBefore = (await stateVector(null))['release.CONSUMABLE'];
    const disk = lyingStore();
    await assert.rejects(
      () => publishVerifiedArtifactRelease(pool, { idempotencyKey: key, versionIds: versions, bytes, store: disk }),
      (error) => error?.code === 'ARTIFACT_VERIFY_FAILED',
    );
    const verifyView = await releaseView(key);
    evidence('artifact_verify_fail', {
      txid: null,
      txidStatus: 'no transaction',
      code: 'ARTIFACT_VERIFY_FAILED',
      stagingRemoved: disk.removed.length,
      ...verifyView,
      globalStates: await stateVector(null),
      eventDelivered: null,
      outboxCommittedWithPointer: false,
    });
    assert.equal(disk.removed.length, 1);
    assert.equal(verifyView.operatorVisible, false);
    assert.equal(verifyView.consumable, false);
    for (const state of RELEASE_STATES) assert.equal(verifyView.states[state], 0, state);

    const broken = {
      putStaging() { throw new Error('disk full'); },
      readBack() { return null; },
      remove() {},
    };
    await assert.rejects(
      () => publishVerifiedArtifactRelease(pool, { idempotencyKey: key, versionIds: versions, bytes, store: broken }),
      (error) => error?.code === 'ARTIFACT_STORAGE_FAILED',
    );
    const storageView = await releaseView(key);
    evidence('artifact_storage_fail', {
      txid: null,
      txidStatus: 'no transaction',
      code: 'ARTIFACT_STORAGE_FAILED',
      ...storageView,
      eventDelivered: null,
      outboxCommittedWithPointer: false,
    });
    assert.equal(storageView.operatorVisible, false);
    assert.equal(storageView.consumable, false);
    assert.equal((await stateVector(null))['release.CONSUMABLE'], consumableBefore);
    assertNoExtraFacts('artifact failure', before, await facts());

    const recovered = await publishVerifiedArtifactRelease(pool, { idempotencyKey: key, versionIds: versions, bytes });
    const committed = await releaseView(key);
    const afterRetry = await facts();
    evidence('artifact_retry', {
      txid: committed.row?.txid ?? null,
      replayed: recovered.replayed,
      ...committed,
      facts: afterRetry,
    });
    assert.equal(recovered.replayed, false);
    assert.equal(committed.operatorVisible, true);
    assert.equal(committed.consumable, true);
    assert.equal(committed.nonConsumableVisible, false);
    assert.equal(committed.states['release.CONSUMABLE'], 1);
    assert.equal(committed.row.content_digest, sha256(bytes));
    assert.deepEqual(recovered.release.versionIds, [...versions].sort());
    assertNoExtraFacts('artifact retry', before, afterRetry, { releaseRows: 1 });

    const replayed = await publishVerifiedArtifactRelease(pool, {
      idempotencyKey: key,
      versionIds: [...versions].reverse(),
      bytes,
    });
    const still = await releaseView(key);
    evidence('artifact_replay', {
      txid: still.row?.txid ?? null,
      replayed: replayed.replayed,
      sameId: replayed.release.id === recovered.release.id,
      ...still,
    });
    assert.equal(replayed.replayed, true);
    assert.equal(replayed.release.id, recovered.release.id);
    assert.equal(replayed.release.objectUri, recovered.release.objectUri);
    assert.equal(still.states['release.CONSUMABLE'], 1);
    assertNoExtraFacts('artifact replay', afterRetry, await facts());
  });

  await t.test('Outbox 投递失败：回执出现前事件尚未投递，重试不新建 Release、不改 Digest', async () => {
    const pointerKey = 'rel02.outbox-pointer';
    const pointerBytes = Buffer.from('rel02-outbox-pointer-bytes');
    const before = await facts();

    const frozen = await call('POST', `/api/v1/assets/${encode(OUTBOX_ASSET)}/versions`, {
      body: { version: '1.0.0', schema: { name: OUTBOX_ASSET }, deps: [], acl: {}, source: { origin: 'rel02' } },
    });
    assert.equal(frozen.status, 200, JSON.stringify(frozen.body));
    const evaluated = await call('POST', '/api/v1/asset-evaluation-runs', {
      body: { assetVersionId: OUTBOX_VERSION, datasetVersion: 'ds.rel02', gateVersion: 'gate.rel02', id: 'aer.rel02.outbox' },
    });
    assert.equal(evaluated.status, 200, JSON.stringify(evaluated.body));
    const published = await call('POST', `/api/v1/assets/${encode(OUTBOX_ASSET)}/versions/${encode('1.0.0')}/publish`, {});
    assert.equal(published.status, 200, JSON.stringify(published.body));

    const version = (await pool.query(
      'SELECT lifecycle_state, content_digest FROM asset_version WHERE id=$1',
      [OUTBOX_VERSION],
    )).rows[0];
    const outbox = (await pool.query(
      `SELECT id, xmin::text AS txid, status, event_type
         FROM outbox_events
        WHERE aggregate_type='asset_version' AND aggregate_id=$1 AND event_type=$2`,
      [OUTBOX_VERSION, PUBLISHED_EVENT],
    )).rows;
    assert.equal(outbox.length, 1);
    const receiptsBefore = await count(
      'SELECT count(*)::int AS n FROM outbox_deliveries WHERE outbox_event_id=$1',
      [outbox[0].id],
    );
    const pointerBeforeDelivery = await releaseView(pointerKey);
    evidence('outbox_committed', {
      txid: outbox[0].txid,
      outboxId: outbox[0].id,
      outboxStatus: outbox[0].status,
      lifecycleState: version.lifecycle_state,
      lifecycleDigest: version.content_digest,
      releaseStatesForPointer: pointerBeforeDelivery.states,
      operatorVisible: pointerBeforeDelivery.operatorVisible,
      consumable: pointerBeforeDelivery.consumable,
      nonConsumableVisible: pointerBeforeDelivery.nonConsumableVisible,
      receipts: receiptsBefore,
      eventDelivered: false,
      outboxCommittedWithBusinessRows: true,
      outboxCommittedWithPointer: false,
      note: '生命周期事务已提交投影、事件、审计和 Outbox。它没有写入 release.* 行。asset_version.lifecycle_state=PUBLISHED 不是 release.CONSUMABLE。回执还没有，事件尚未投递。',
    });
    assert.equal(version.lifecycle_state, 'PUBLISHED');
    assert.equal(pointerBeforeDelivery.operatorVisible, false);
    assert.equal(pointerBeforeDelivery.consumable, false);
    assert.equal(outbox[0].status, 'pending');
    assert.equal(receiptsBefore, 0);
    assert.equal(await count(
      "SELECT count(*)::int AS n FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state='PUBLISHED'",
      [OUTBOX_VERSION],
    ), 1);
    assert.equal(await count(
      "SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.version.publish' AND resource_id=$1",
      [OUTBOX_VERSION],
    ), 1);

    const pointer = await publishVerifiedArtifactRelease(pool, {
      idempotencyKey: pointerKey,
      versionIds: [OUTBOX_VERSION],
      bytes: pointerBytes,
    });
    const pointerView = await releaseView(pointerKey);
    const outboxAfterPointer = await count(
      `SELECT count(*)::int AS n FROM outbox_events
        WHERE aggregate_type='asset_version' AND aggregate_id=$1 AND event_type=$2`,
      [OUTBOX_VERSION, PUBLISHED_EVENT],
    );
    evidence('outbox_pointer_separate', {
      pointerTxid: pointerView.row?.txid ?? null,
      outboxTxid: outbox[0].txid,
      sameTransaction: pointerView.row?.txid === outbox[0].txid,
      operatorVisible: pointerView.operatorVisible,
      consumable: pointerView.consumable,
      states: pointerView.states,
      digest: pointerView.row?.content_digest ?? null,
      publishedOutboxRows: outboxAfterPointer,
      receipts: receiptsBefore,
      eventDelivered: false,
      note: '可消费指针是另一次提交。这次提交没有新增 Outbox 行，所以指针本身没有待投递事件。已随生命周期提交的那条 Outbox 仍然没有回执。',
    });
    assert.equal(pointer.replayed, false);
    assert.equal(pointerView.consumable, true);
    assert.equal(pointerView.operatorVisible, true);
    assert.equal(pointerView.nonConsumableVisible, false);
    assert.equal(pointerView.states['release.CONSUMABLE'], 1);
    assert.equal(pointerView.row.content_digest, sha256(pointerBytes));
    assert.equal(outboxAfterPointer, 1);
    assert.notEqual(pointerView.row.txid, outbox[0].txid);
    const settled = await facts();

    const failing = {
      name: 'rel02-outbox-consumer',
      eventTypes: [PUBLISHED_EVENT],
      async deliver(event) {
        if (event.aggregate_id !== OUTBOX_VERSION) return;
        throw new Error('rel02 downstream sink down');
      },
    };
    const failed = await deliverOutboxOnce(pool, [failing]);
    const receiptsFailed = await count(
      'SELECT count(*)::int AS n FROM outbox_deliveries WHERE consumer=$1 AND outbox_event_id=$2',
      ['rel02-outbox-consumer', outbox[0].id],
    );
    const outboxAfterFail = (await pool.query(
      'SELECT status, retry_count, last_error FROM outbox_events WHERE id=$1',
      [outbox[0].id],
    )).rows[0];
    const pointerAfterFail = await releaseView(pointerKey);
    const versionAfterFail = (await pool.query(
      'SELECT lifecycle_state, content_digest FROM asset_version WHERE id=$1',
      [OUTBOX_VERSION],
    )).rows[0];
    evidence('outbox_delivery_failed', {
      txid: outbox[0].txid,
      pointerTxid: pointerAfterFail.row?.txid ?? null,
      report: failed,
      outboxStatus: outboxAfterFail.status,
      outboxRetryCount: outboxAfterFail.retry_count,
      receipts: receiptsFailed,
      eventDelivered: receiptsFailed > 0,
      operatorVisible: pointerAfterFail.operatorVisible,
      consumable: pointerAfterFail.consumable,
      states: pointerAfterFail.states,
      digest: pointerAfterFail.row?.content_digest ?? null,
      lifecycleState: versionAfterFail.lifecycle_state,
      lifecycleDigest: versionAfterFail.content_digest,
      publishedEvents: await count(
        "SELECT count(*)::int AS n FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state='PUBLISHED'",
        [OUTBOX_VERSION],
      ),
      publishAudits: await count(
        "SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.version.publish' AND resource_id=$1",
        [OUTBOX_VERSION],
      ),
      note: '投递失败没有回执。已提交的可消费指针仍然可见，Digest 不变。没有第二份 Release、事件、审计或 Outbox。',
    });
    assert.equal(failed.failed >= 1, true);
    assert.equal(receiptsFailed, 0);
    assert.equal(outboxAfterFail.status, 'pending');
    assert.equal(outboxAfterFail.retry_count, 0);
    assert.equal(pointerAfterFail.row.content_digest, sha256(pointerBytes));
    assert.equal(pointerAfterFail.row.txid, pointerView.row.txid);
    assert.equal(pointerAfterFail.states['release.CONSUMABLE'], 1);
    assert.equal(versionAfterFail.content_digest, version.content_digest);
    assert.equal(await count(
      "SELECT count(*)::int AS n FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state='PUBLISHED'",
      [OUTBOX_VERSION],
    ), 1);
    assert.equal(await count(
      `SELECT count(*)::int AS n FROM outbox_events
        WHERE aggregate_type='asset_version' AND aggregate_id=$1 AND event_type=$2`,
      [OUTBOX_VERSION, PUBLISHED_EVENT],
    ), 1);
    assertNoExtraFacts('outbox delivery failure', settled, await facts());

    const consumer = 'rel02-outbox-consumer';
    const good = {
      name: consumer,
      eventTypes: [PUBLISHED_EVENT],
      async deliver(event, tx) {
        if (event.aggregate_id !== OUTBOX_VERSION) return;
        await tx.query(
          `INSERT INTO rel02_consumer_notices (consumer, delivery_key, outbox_event_id)
           VALUES ($1,$2,$3)`,
          [consumer, outboxDeliveryKey(event), event.id],
        );
      },
    };
    const retried = await deliverOutboxOnce(pool, [good]);
    const receiptsAfter = await count(
      'SELECT count(*)::int AS n FROM outbox_deliveries WHERE consumer=$1 AND outbox_event_id=$2',
      [consumer, outbox[0].id],
    );
    const notices = await count(
      'SELECT count(*)::int AS n FROM rel02_consumer_notices WHERE consumer=$1 AND outbox_event_id=$2',
      [consumer, outbox[0].id],
    );
    const pointerAfter = await releaseView(pointerKey);
    const again = await deliverOutboxOnce(pool, [good]);
    const after = await facts();
    assertNoExtraFacts('outbox receipt', settled, after);
    evidence('outbox_receipt', {
      txid: outbox[0].txid,
      pointerTxid: pointerAfter.row?.txid ?? null,
      report: retried,
      secondReport: again,
      receipts: receiptsAfter,
      notices,
      eventDelivered: receiptsAfter > 0,
      operatorVisible: pointerAfter.operatorVisible,
      consumable: pointerAfter.consumable,
      states: pointerAfter.states,
      digest: pointerAfter.row?.content_digest ?? null,
      outboxStatus: (await pool.query('SELECT status FROM outbox_events WHERE id=$1', [outbox[0].id])).rows[0].status,
      relayStarted: false,
      facts: after,
      note: '回执出现后，这一条事件对 rel02-outbox-consumer 已投递。再次投递不产生第二份通知。本运行没有启动 relay，outbox_events.status 仍可以是 pending；投递与否看回执，不看 relay 的 sent。',
    });
    assert.equal(retried.delivered, 1, JSON.stringify(retried));
    assert.equal(receiptsAfter, 1);
    assert.equal(notices, 1);
    assert.equal(again.delivered, 0);
    assert.equal(pointerAfter.row.content_digest, sha256(pointerBytes));
    assert.equal(pointerAfter.states['release.CONSUMABLE'], 1);
    assert.equal(await count('SELECT count(*)::int AS n FROM artifact_release_pointer WHERE idempotency_key=$1', [pointerKey]), 1);
    const publishedFacts = {
      events: await count("SELECT count(*)::int AS n FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state='PUBLISHED'", [OUTBOX_VERSION]),
      audits: await count("SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.version.publish' AND resource_id=$1", [OUTBOX_VERSION]),
      outbox: await count(
        "SELECT count(*)::int AS n FROM outbox_events WHERE aggregate_id=$1 AND event_type=$2",
        [OUTBOX_VERSION, PUBLISHED_EVENT],
      ),
    };
    assert.deepEqual(publishedFacts, { events: 1, audits: 1, outbox: 1 });
    assert.equal(after.packageRelease, before.packageRelease);
  });

  await t.test('重试：同键返回第一次的结果，不同载荷拒绝且不覆盖', async () => {
    const key = 'rel02.retry';
    const versions = ['skill.rel02.retry@1.0.0'];
    const bytes = Buffer.from('rel02-retry-bytes-v1');
    const other = Buffer.from('rel02-retry-bytes-v2');
    const before = await facts();
    const first = await publishVerifiedArtifactRelease(pool, { idempotencyKey: key, versionIds: versions, bytes });
    const committed = await releaseView(key);
    const afterFirst = await facts();
    evidence('retry_first', {
      txid: committed.row?.txid ?? null,
      replayed: first.replayed,
      ...committed,
      facts: afterFirst,
    });
    assert.equal(first.replayed, false);
    assert.equal(committed.operatorVisible, true);
    assert.equal(committed.consumable, true);
    assert.equal(committed.nonConsumableVisible, false);
    assert.equal(committed.row.content_digest, sha256(bytes));
    assert.equal(committed.states['release.CONSUMABLE'], 1);
    assertNoExtraFacts('retry first', before, afterFirst, { releaseRows: 1 });

    const replayed = await publishVerifiedArtifactRelease(pool, { idempotencyKey: key, versionIds: versions, bytes });
    const still = await releaseView(key);
    evidence('retry_replay', {
      txid: still.row?.txid ?? null,
      replayed: replayed.replayed,
      sameId: replayed.release.id === first.release.id,
      digest: still.row?.content_digest ?? null,
      states: still.states,
    });
    assert.equal(replayed.replayed, true);
    assert.equal(replayed.release.id, first.release.id);
    assert.equal(replayed.release.contentDigest, first.release.contentDigest);
    assert.equal(replayed.release.objectUri, first.release.objectUri);
    assert.equal(still.row.txid, committed.row.txid);
    assertNoExtraFacts('retry replay', afterFirst, await facts());

    await assert.rejects(
      () => publishVerifiedArtifactRelease(pool, { idempotencyKey: key, versionIds: versions, bytes: other }),
      (error) => error?.code === 'ARTIFACT_RELEASE_IDEMPOTENCY_CONFLICT',
    );
    const conflict = await releaseView(key);
    evidence('retry_conflict', {
      txid: conflict.row?.txid ?? null,
      code: 'ARTIFACT_RELEASE_IDEMPOTENCY_CONFLICT',
      operatorVisible: conflict.operatorVisible,
      consumable: conflict.consumable,
      states: conflict.states,
      digest: conflict.row?.content_digest ?? null,
      objectUri: conflict.row?.object_uri ?? null,
      globalStates: await stateVector(null),
    });
    assert.equal(conflict.row.id, first.release.id);
    assert.equal(conflict.row.content_digest, sha256(bytes));
    assert.equal(conflict.row.object_uri, first.release.objectUri);
    assert.equal(conflict.row.txid, committed.row.txid);
    assert.equal(conflict.states['release.CONSUMABLE'], 1);
    assert.equal(conflict.nonConsumableVisible, false);
    assertNoExtraFacts('retry conflict', afterFirst, await facts());
    for (const state of NON_CONSUMABLE_STATES) assert.equal((await stateVector(null))[state], 0, state);
  });
});
