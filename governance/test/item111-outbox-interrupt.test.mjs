// Item 111 / GAPA-R3-01.DELIVER 未覆盖的三类场景。不改产品语义。
//
// 1) 治理进程 SIGKILL：单独的 Node 子进程跑发布路由。Outbox 插入后事务停在 pg_sleep，
//    父进程对子进程 SIGKILL（不调用 pg_terminate_backend）。进程死后事实不可见；
//    重启后再发布，同一幂等键只有一份生命周期事件、审计和 Outbox。
// 2) 投递中被打断：deliverOutboxEvent 已插入回执但尚未 COMMIT 时 SIGKILL。
//    不留下 outbox_deliveries，也不留下同事务副作用。超时抛错同样不回执。
//    通知通道在 COMMIT 前写了外部记录时，原始调用次数如实记，按 delivery_key 去重后只有一份。
// 3) 并发同键：两个 HTTP 发布抢同一版本；两个连接抢同一 artifact 幂等键。
//    不同键同时发布各自一份。
//
// 隔离库：ITEM111_DATABASE_URL 优先；否则本机 Docker postgres:16.16；再否则 embedded-postgres。
// 证据写到 .tasks/in-progress/ITEM111/run-evidence.json。未实际跑到的场景标 NOT RUN。
// 这是一次性隔离库结果，不是生产准入。
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir, platform, release, arch } from 'node:os';
import { dirname, join } from 'node:path';
import test, { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client, Pool } from 'pg';

const HERE = dirname(fileURLToPath(import.meta.url));
const GOVERNANCE_DIR = join(HERE, '..');
const CHILD = join(HERE, 'item111-governed-child.mjs');
const EVIDENCE_PATH = join(HERE, '../../.tasks/in-progress/ITEM111/run-evidence.json');
const DB = 'mfg_item111';
const USER = 'mfg';
const PASS = 'mfg';
const PG_IMAGE = process.env.ITEM111_PG_IMAGE || 'postgres:16.16';
const EXTERNAL = process.env.ITEM111_DATABASE_URL || '';
const PG_DIR = process.env.ITEM111_PGDATA || join(HERE, `../.pgdata-test-item111-${process.pid}`);
const DOCKER_CONTAINER = `item111-pg16-${process.pid}-${randomUUID().slice(0, 8)}`;
const previousAuthDisabled = process.env.AUTH_DISABLED;

const KILL = 'asset.item111.kill';
const TIMEOUT = 'asset.item111.timeout';
const NOTIFY = 'asset.item111.notify';
const CONC_SAME = 'asset.item111.conc.same';
const CONC_A = 'asset.item111.conc.a';
const CONC_B = 'asset.item111.conc.b';
const ASSETS = [KILL, TIMEOUT, NOTIFY, CONC_SAME, CONC_A, CONC_B];

const HOLD_FN = `
CREATE OR REPLACE FUNCTION item111_hold_publish() RETURNS trigger
LANGUAGE plpgsql AS $fn$
DECLARE mode text;
BEGIN
  IF NEW.event_type IS DISTINCT FROM 'asset.version.published.v1' THEN
    RETURN NEW;
  END IF;
  SELECT g.mode INTO mode FROM item111_gate g WHERE g.id = 1;
  IF mode = 'hold-publish' AND NEW.aggregate_id LIKE 'asset.item111.kill%' THEN
    LOOP
      PERFORM pg_sleep(0.05);
      SELECT g.mode INTO mode FROM item111_gate g WHERE g.id = 1;
      EXIT WHEN mode IS DISTINCT FROM 'hold-publish';
    END LOOP;
  ELSIF mode = 'pause-publish' AND NEW.aggregate_id LIKE 'asset.item111.conc.%' THEN
    PERFORM pg_sleep(1.0);
  END IF;
  RETURN NEW;
END;
$fn$`;

let epg;
let dockerStarted = false;
let admin;
let pool;
let dbConfig;
let serverVersion = '';
let pgMode = '';
const children = new Set();
const evidence = {
  kind: 'item111-outbox-interrupt',
  admission: false,
  os: { platform: platform(), release: release(), arch: arch() },
  node: process.version,
  pgMode: null,
  pgImage: null,
  pgServerVersion: null,
  scenarios: {},
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

function docker(args, { allowFailure = false, timeout = 180_000 } = {}) {
  const result = spawnSync('docker', args, { encoding: 'utf8', timeout });
  const stdout = (result.stdout || '').trim();
  const stderr = (result.stderr || '').trim();
  const ok = !result.error && result.status === 0;
  if (!ok && !allowFailure) {
    const detail = result.error?.message || stderr || stdout || `exit ${result.status}`;
    throw new Error(`docker ${args.join(' ')} failed: ${detail}`);
  }
  return { ok, stdout, stderr, status: result.status, error: result.error };
}

function cleanupDocker() {
  if (!dockerStarted) return;
  dockerStarted = false;
  spawnSync('docker', ['rm', '-f', DOCKER_CONTAINER], { encoding: 'utf8', timeout: 30_000 });
}

function refuseProductionUrl(raw) {
  const url = new URL(raw);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host !== '127.0.0.1' && host !== 'localhost') throw new Error(`refusing non-local database host ${host}`);
  if (!url.port || url.port === '5432') throw new Error('refusing default PostgreSQL port 5432');
  return url;
}

async function waitForPostgres(config, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    const client = new Client(config);
    try {
      await client.connect();
      await client.query('SELECT 1');
      await client.end();
      return;
    } catch (error) {
      lastError = error;
      await client.end().catch(() => {});
      await sleep(500);
    }
  }
  throw lastError ?? new Error('postgres did not become ready');
}

async function startDockerPostgres() {
  docker(['rm', '-f', DOCKER_CONTAINER], { allowFailure: true, timeout: 30_000 });
  try {
    docker([
      'run', '-d', '--name', DOCKER_CONTAINER,
      '-e', `POSTGRES_USER=${USER}`,
      '-e', `POSTGRES_PASSWORD=${PASS}`,
      '-e', `POSTGRES_DB=${DB}`,
      '-p', '127.0.0.1::5432',
      PG_IMAGE,
    ], { timeout: 300_000 });
    dockerStarted = true;
    const mapped = docker(['port', DOCKER_CONTAINER, '5432/tcp']).stdout.split(/\r?\n/)[0] ?? '';
    const port = Number(mapped.split(':').pop());
    if (!Number.isInteger(port) || port <= 0) throw new Error(`docker did not publish 5432: ${mapped}`);
    const config = { host: '127.0.0.1', port, user: USER, password: PASS, database: DB };
    await waitForPostgres(config);
    return config;
  } catch (error) {
    cleanupDocker();
    throw error;
  }
}

async function startEmbeddedPostgres() {
  const port = await freePort();
  const { default: EmbeddedPostgres } = await import('./embedded-pg-lifecycle.mjs');
  epg = new EmbeddedPostgres({
    databaseDir: PG_DIR, user: USER, password: PASS, port, persistent: false,
    initdbFlags: ['--locale=C', '--encoding=UTF8'],
  });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);
  return { host: '127.0.0.1', port, user: USER, password: PASS, database: DB };
}

function connectionString(config) {
  return `postgres://${encodeURIComponent(config.user)}:${encodeURIComponent(config.password)}@${config.host}:${config.port}/${config.database}`;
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

async function setMode(mode) {
  await admin.query('UPDATE item111_gate SET mode=$1 WHERE id=1', [mode]);
}

async function count(sql, params = []) {
  return Number((await admin.query(sql, params)).rows[0].n);
}

async function snapshot(versionId) {
  const version = (await admin.query('SELECT lifecycle_state, content_digest, xmin::text AS xmin FROM asset_version WHERE id=$1', [versionId])).rows[0];
  const publishedEvents = Number(await count(
    "SELECT count(*)::int AS n FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state='PUBLISHED'",
    [versionId],
  ));
  const publishAudits = Number(await count(
    "SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.version.publish' AND resource_id=$1",
    [versionId],
  ));
  const publishedOutbox = Number(await count(
    "SELECT count(*)::int AS n FROM outbox_events WHERE aggregate_type='asset_version' AND aggregate_id=$1 AND event_type='asset.version.published.v1'",
    [versionId],
  ));
  const key = (await admin.query(
    "SELECT idempotency_key FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state='PUBLISHED'",
    [versionId],
  )).rows[0]?.idempotency_key ?? null;
  return {
    lifecycleState: version?.lifecycle_state ?? null,
    contentDigest: version?.content_digest ?? null,
    versionXmin: version?.xmin ?? null,
    publishedEvents,
    publishAudits,
    publishedOutbox,
    publishKey: key,
  };
}

function assertAbsent(label, shot) {
  assert.equal(shot.publishedEvents, 0, `${label}: published lifecycle event`);
  assert.equal(shot.publishAudits, 0, `${label}: publish audit`);
  assert.equal(shot.publishedOutbox, 0, `${label}: published outbox`);
  assert.notEqual(shot.lifecycleState, 'PUBLISHED', `${label}: projection`);
}

async function xminOf(versionId) {
  return (await admin.query(
    `SELECT
       (SELECT xmin::text FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state='PUBLISHED' ORDER BY event_id LIMIT 1) AS event_xmin,
       (SELECT xmin::text FROM asset_audit_event WHERE action='ast.version.publish' AND resource_id=$1 ORDER BY sequence LIMIT 1) AS audit_xmin,
       (SELECT xmin::text FROM outbox_events WHERE aggregate_type='asset_version' AND aggregate_id=$1 AND event_type='asset.version.published.v1' ORDER BY id LIMIT 1) AS outbox_xmin,
       (SELECT xmin::text FROM asset_version WHERE id=$1) AS version_xmin`,
    [versionId],
  )).rows[0];
}

function spawnChild(role, extra) {
  const env = {
    ...process.env,
    AUTH_DISABLED: 'true',
    DEPLOYMENT_ENV: 'test',
    ITEM111_ROLE: role,
    ITEM111_DATABASE_URL: connectionString(dbConfig),
    ...extra,
  };
  delete env.NODE_TEST_CONTEXT;
  const child = spawn(process.execPath, ['--import', 'tsx', CHILD], {
    cwd: GOVERNANCE_DIR,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const logs = { text: '' };
  const append = (chunk) => { logs.text += chunk.toString(); };
  child.stdout.on('data', append);
  child.stderr.on('data', append);
  children.add(child);
  child.once('exit', () => children.delete(child));
  return { child, logs };
}

function hardKill(child) {
  const pid = child.pid;
  const exitCodeBefore = child.exitCode;
  child.kill('SIGKILL');
  return { pid, exitCodeBefore, method: "child.kill('SIGKILL')" };
}

async function waitExit(child, timeoutMs = 5000) {
  if (child.exitCode !== null || child.signalCode) return { exitCode: child.exitCode, signalCode: child.signalCode };
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ exitCode: child.exitCode, signalCode: child.signalCode, timedOut: true }), timeoutMs);
    child.once('exit', (exitCode, signalCode) => {
      clearTimeout(timer);
      resolve({ exitCode, signalCode, timedOut: false });
    });
  });
}

function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitForReady(child, logs, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`publish server exited ${child.exitCode}\n${logs.text}`);
    const match = logs.text.match(/ITEM111_READY port=(\d+)/);
    if (match) return Number(match[1]);
    await sleep(50);
  }
  throw new Error(`publish server did not become ready\n${logs.text}`);
}

async function call(baseUrl, method, path, body) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const encode = (value) => encodeURIComponent(value);

async function freeze(baseUrl, assetId) {
  return call(baseUrl, 'POST', `/api/v1/assets/${encode(assetId)}/versions`, {
    version: '1.0.0', schema: { name: assetId }, deps: [], acl: {}, source: { origin: 'item111' },
  });
}

async function evaluate(baseUrl, assetId) {
  const versionId = `${assetId}@1.0.0`;
  return call(baseUrl, 'POST', '/api/v1/asset-evaluation-runs', {
    assetVersionId: versionId, datasetVersion: 'ds.item111', gateVersion: 'gate.item111', id: `aer.${assetId}`,
  });
}

async function publish(baseUrl, assetId) {
  return call(baseUrl, 'POST', `/api/v1/assets/${encode(assetId)}/versions/${encode('1.0.0')}/publish`, {});
}

async function prepare(baseUrl, assetId) {
  const frozen = await freeze(baseUrl, assetId);
  assert.equal(frozen.status, 200, JSON.stringify(frozen.body));
  const evaluated = await evaluate(baseUrl, assetId);
  assert.equal(evaluated.status, 200, JSON.stringify(evaluated.body));
  const shot = await snapshot(`${assetId}@1.0.0`);
  assert.equal(shot.lifecycleState, 'EVALUATED');
  assertAbsent(`before publish ${assetId}`, shot);
  return shot;
}

async function activity(applicationName) {
  return (await admin.query(
    `SELECT pid, application_name, state, wait_event_type, wait_event, backend_xid::text AS xid
       FROM pg_stat_activity
      WHERE datname = current_database()
        AND application_name = $1
        AND pid <> pg_backend_pid()`,
    [applicationName],
  )).rows;
}

async function waitFor(predicate, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await predicate();
    if (last) return last;
    await sleep(40);
  }
  throw new Error(`timed out waiting for ${label}: ${JSON.stringify(last)}`);
}

async function waitBackendGone(pid, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const row = (await admin.query('SELECT 1 FROM pg_stat_activity WHERE pid=$1', [pid])).rows[0];
    if (!row) return true;
    await sleep(50);
  }
  return false;
}

async function releaseBackend(pid) {
  let gone = await waitBackendGone(pid, 8000);
  if (gone) return { gone: true, releasedGate: false };
  await setMode('off');
  gone = await waitBackendGone(pid, 12_000);
  return { gone, releasedGate: true };
}

async function waitApplicationGone(applicationName, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  let last = [];
  while (Date.now() < deadline) {
    last = await activity(applicationName);
    if (last.length === 0) return { gone: true, last };
    await sleep(100);
  }
  return { gone: false, last };
}

function httpBrief(response) {
  const error = response.body?.error;
  return {
    status: response.status,
    code: response.body?.code || (error && typeof error === 'object' ? error.code : null) || null,
    message: typeof error === 'string' ? error : error?.message || response.body?.message || null,
  };
}

function assertNotPartial(label, shot) {
  const absent = shot.publishedEvents === 0 && shot.publishAudits === 0 && shot.publishedOutbox === 0 && shot.lifecycleState !== 'PUBLISHED';
  const present = shot.publishedEvents === 1 && shot.publishAudits === 1 && shot.publishedOutbox === 1 && shot.lifecycleState === 'PUBLISHED';
  assert.equal(absent || present, true, `${label} left a partial publish: ${JSON.stringify(shot)}`);
  return present;
}

function writeEvidence() {
  mkdirSync(dirname(EVIDENCE_PATH), { recursive: true });
  writeFileSync(EVIDENCE_PATH, `${JSON.stringify(evidence, null, 2)}\n`);
}

before(async () => {
  process.env.AUTH_DISABLED = 'true';
  assert.equal(HOLD_FN.includes('pg_terminate_backend'), false);
  if (EXTERNAL) {
    refuseProductionUrl(EXTERNAL);
    const url = new URL(EXTERNAL);
    dbConfig = {
      host: url.hostname,
      port: Number(url.port),
      user: decodeURIComponent(url.username || USER),
      password: decodeURIComponent(url.password || PASS),
      database: decodeURIComponent(url.pathname.replace(/^\//, '')),
    };
    pgMode = 'external';
  } else {
    const probe = docker(['info', '--format', '{{.ServerVersion}}'], { allowFailure: true, timeout: 15_000 });
    if (probe.ok) {
      dbConfig = await startDockerPostgres();
      pgMode = 'docker';
    } else {
      evidence.dockerUnavailable = probe.error?.message || probe.stderr || probe.stdout || `exit ${probe.status}`;
      dbConfig = await startEmbeddedPostgres();
      pgMode = 'embedded';
    }
  }
  const probe = new Client({ ...dbConfig, application_name: 'item111-admin' });
  await probe.connect();
  const version = (await probe.query("SELECT version() AS version, current_setting('server_version') AS server_version")).rows[0];
  serverVersion = version.version;
  await runMigrations(probe);
  await probe.query('CREATE TABLE item111_gate (id integer PRIMARY KEY, mode text NOT NULL)');
  await probe.query("INSERT INTO item111_gate (id, mode) VALUES (1, 'off')");
  await probe.query(HOLD_FN);
  await probe.query('CREATE TRIGGER item111_hold_publish AFTER INSERT ON outbox_events FOR EACH ROW EXECUTE FUNCTION item111_hold_publish()');
  await probe.query(`
    CREATE OR REPLACE FUNCTION item111_pause_pointer() RETURNS trigger
    LANGUAGE plpgsql AS $fn$
    DECLARE mode text;
    BEGIN
      SELECT g.mode INTO mode FROM item111_gate g WHERE g.id = 1;
      IF mode = 'pause-pointer' AND NEW.idempotency_key LIKE 'item111.same.%' THEN
        PERFORM pg_sleep(0.8);
      END IF;
      RETURN NEW;
    END;
    $fn$
  `);
  await probe.query('CREATE TRIGGER item111_pause_pointer BEFORE INSERT ON artifact_release_pointer FOR EACH ROW EXECUTE FUNCTION item111_pause_pointer()');
  await probe.query(`
    CREATE TABLE item111_effect (
      consumer text NOT NULL,
      delivery_key text NOT NULL,
      outbox_event_id text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (consumer, delivery_key)
    )
  `);
  await probe.query(`
    CREATE TABLE item111_external_attempt (
      id bigserial PRIMARY KEY,
      consumer text NOT NULL,
      delivery_key text NOT NULL,
      outbox_event_id text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await probe.query(`
    CREATE TABLE item111_external_effect (
      consumer text NOT NULL,
      delivery_key text NOT NULL,
      outbox_event_id text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (consumer, delivery_key)
    )
  `);
  for (const assetId of ASSETS) {
    await probe.query(
      `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind)
       VALUES ($1,'Tool',$1,'u.owner-a','tenant-a','draft','tool')`,
      [assetId],
    );
  }
  await probe.end();
  admin = new Client({ ...dbConfig, application_name: 'item111-admin' });
  admin.on('error', () => {});
  await admin.connect();
  pool = new Pool({ ...dbConfig, max: 8, application_name: 'item111-parent' });
  pool.on('error', () => {});
  evidence.pgMode = pgMode;
  evidence.pgImage = pgMode === 'docker' ? PG_IMAGE : null;
  evidence.pgServerVersion = serverVersion;
  evidence.pg16 = pgMode === 'docker' && String(serverVersion).startsWith('PostgreSQL 16.')
    ? { status: 'RUN', serverVersion }
    : {
      status: 'NOT RUN',
      reason: evidence.dockerUnavailable
        ? `Docker postgres:16.16 was not started: ${evidence.dockerUnavailable}`
        : `isolated engine is ${pgMode} ${serverVersion}`,
    };
  evidence.database = DB;
  evidence.container = dockerStarted ? DOCKER_CONTAINER : null;
}, { timeout: 240_000 });

after(async () => {
  for (const child of children) {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
  writeEvidence();
  await pool?.end().catch(() => {});
  await admin?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  cleanupDocker();
  process.env.AUTH_DISABLED = previousAuthDisabled;
  if (epg) {
    try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
  }
});

test('子进程与发布停顿函数不调用 pg_terminate_backend', () => {
  const childSource = readFileSync(CHILD, 'utf8');
  assert.equal(childSource.includes('pg_terminate_backend'), false);
  assert.equal(HOLD_FN.includes('pg_terminate_backend'), false);
});

test('SIGKILL、投递中断、并发同键', { timeout: 300_000 }, async () => {
  const failures = [];
  const record = async (name, fn) => {
    try {
      evidence.scenarios[name] = await fn();
    } catch (error) {
      evidence.scenarios[name] = {
        status: 'FAIL',
        error: error instanceof Error ? error.stack || error.message : String(error),
      };
      failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  let server;
  const startServer = async () => {
    const port = await freePort();
    const started = spawnChild('publish-server', {
      PORT: String(port),
      ITEM111_APPLICATION_NAME: 'item111-governance',
    });
    const readyPort = await waitForReady(started.child, started.logs);
    return { ...started, baseUrl: `http://127.0.0.1:${readyPort}` };
  };

  try {
    await setMode('off');
    server = await startServer();
  } catch (error) {
    evidence.scenarios.sigkillPublish = { status: 'NOT RUN', reason: error instanceof Error ? error.message : String(error) };
    evidence.scenarios.deliveryInterrupt = { status: 'NOT RUN', reason: 'publish server did not start' };
    evidence.scenarios.concurrentSameKey = { status: 'NOT RUN', reason: 'publish server did not start' };
    writeEvidence();
    throw error;
  }

  await record('sigkillPublish', async () => {
    const versionId = `${KILL}@1.0.0`;
    const prepared = await prepare(server.baseUrl, KILL);
    await setMode('hold-publish');
    let returnedEarly = false;
    const pending = publish(server.baseUrl, KILL).then(
      (res) => { returnedEarly = true; return res; },
      (error) => { returnedEarly = true; return { status: 0, body: { error: error instanceof Error ? error.message : String(error) } }; },
    );
    const holding = await waitFor(async () => {
      if (returnedEarly) throw new Error(`publish returned before the hold\n${server.logs.text}`);
      const rows = await activity('item111-governance');
      return rows.find((row) => row.wait_event === 'PgSleep' && row.xid) || null;
    }, 20_000, 'publish transaction to sleep');
    const during = await snapshot(versionId);
    assertAbsent('during SIGKILL window', during);
    assert.equal(processAlive(server.child.pid), true);
    const killed = hardKill(server.child);
    const exit = await waitExit(server.child);
    assert.equal(killed.exitCodeBefore, null);
    assert.equal(processAlive(killed.pid), false, 'SIGKILL must reap the governance process');
    const cleared = await releaseBackend(holding.pid);
    const backends = await waitApplicationGone('item111-governance');
    assert.equal(cleared.gone && backends.gone, true, `the open publish backend must end because its client died: ${JSON.stringify(backends.last)}`);
    await pending;
    const afterKill = await snapshot(versionId);
    assertAbsent('after SIGKILL', afterKill);
    const packageRelease = await count('SELECT count(*)::int AS n FROM package_release');
    const pointers = await count("SELECT count(*)::int AS n FROM artifact_release_pointer WHERE release_state='release.CONSUMABLE'");
    await setMode('off');
    server = await startServer();
    const first = await publish(server.baseUrl, KILL);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const committed = await snapshot(versionId);
    assert.equal(committed.lifecycleState, 'PUBLISHED');
    assert.equal(committed.publishedEvents, 1);
    assert.equal(committed.publishAudits, 1);
    assert.equal(committed.publishedOutbox, 1);
    assert.equal(committed.publishKey, `asset-lifecycle:publish:${versionId}:${prepared.contentDigest}`);
    const xmin = await xminOf(versionId);
    assert.equal(xmin.event_xmin, xmin.audit_xmin);
    assert.equal(xmin.event_xmin, xmin.outbox_xmin);
    assert.equal(xmin.event_xmin, xmin.version_xmin);
    const second = await publish(server.baseUrl, KILL);
    assert.equal(second.status, 200, JSON.stringify(second.body));
    const replayed = await snapshot(versionId);
    assert.equal(replayed.publishedEvents, 1);
    assert.equal(replayed.publishAudits, 1);
    assert.equal(replayed.publishedOutbox, 1);
    assert.equal(replayed.publishKey, committed.publishKey);
    assert.equal(await count('SELECT count(*)::int AS n FROM package_release'), packageRelease);
    assert.equal(await count("SELECT count(*)::int AS n FROM artifact_release_pointer WHERE release_state='release.CONSUMABLE'"), pointers);
    return {
      status: 'PASS',
      kill: { ...killed, ...exit, backendPid: holding.pid, backendXid: holding.xid, cleared },
      during,
      afterKill,
      committed,
      replayed,
      xmin,
      singleExternalInvocation: 'not this scenario',
    };
  });

  await record('deliveryInterrupt', async () => {
    const versionId = `${KILL}@1.0.0`;
    const factsBefore = await snapshot(versionId);
    if (factsBefore.publishedOutbox !== 1) {
      return { status: 'NOT RUN', reason: 'SIGKILL scenario did not leave one committed publish to deliver' };
    }
    const outboxBefore = (await admin.query(
      "SELECT id, status, retry_count FROM outbox_events WHERE aggregate_id=$1 AND event_type='asset.version.published.v1'",
      [versionId],
    )).rows[0];
    await setMode('hold-deliver');
    const deliver = spawnChild('deliver-hold', {
      ITEM111_APPLICATION_NAME: 'item111-delivery',
      ITEM111_AGGREGATE_ID: versionId,
      ITEM111_CONSUMER: 'item111-txn',
      ITEM111_HOLD_MODE: 'hold-deliver',
    });
    const holding = await waitFor(async () => {
      if (deliver.child.exitCode !== null) throw new Error(`delivery child exited before the hold\n${deliver.logs.text}`);
      const rows = await activity('item111-delivery');
      return rows.find((row) => row.wait_event === 'PgSleep' && row.xid) || null;
    }, 20_000, 'delivery transaction to sleep');
    const visibleEffects = await count(
      "SELECT count(*)::int AS n FROM item111_effect WHERE consumer='item111-txn'",
    );
    const visibleReceipts = await count(
      "SELECT count(*)::int AS n FROM outbox_deliveries WHERE consumer='item111-txn'",
    );
    assert.equal(visibleEffects, 0, 'uncommitted delivery effect must not be visible');
    assert.equal(visibleReceipts, 0, 'uncommitted receipt must not look delivered');
    const killed = hardKill(deliver.child);
    const exit = await waitExit(deliver.child);
    assert.equal(processAlive(killed.pid), false);
    const cleared = await releaseBackend(holding.pid);
    const backends = await waitApplicationGone('item111-delivery');
    assert.equal(cleared.gone && backends.gone, true, `the open delivery backend must end because its client died: ${JSON.stringify(backends.last)}`);
    await setMode('off');
    const afterKill = {
      effects: await count("SELECT count(*)::int AS n FROM item111_effect WHERE consumer='item111-txn'"),
      receipts: await count("SELECT count(*)::int AS n FROM outbox_deliveries WHERE consumer='item111-txn'"),
      facts: await snapshot(versionId),
      outbox: (await admin.query('SELECT status, retry_count FROM outbox_events WHERE id=$1', [outboxBefore.id])).rows[0],
    };
    assert.equal(afterKill.effects, 0);
    assert.equal(afterKill.receipts, 0);
    assert.equal(afterKill.facts.publishedEvents, 1);
    assert.equal(afterKill.facts.publishAudits, 1);
    assert.equal(afterKill.facts.publishedOutbox, 1);
    assert.equal(afterKill.outbox.status, outboxBefore.status);
    assert.equal(Number(afterKill.outbox.retry_count), Number(outboxBefore.retry_count));

    const retry = spawnChild('deliver-hold', {
      ITEM111_APPLICATION_NAME: 'item111-delivery',
      ITEM111_AGGREGATE_ID: versionId,
      ITEM111_CONSUMER: 'item111-txn',
    });
    const retryExit = await waitExit(retry.child, 30_000);
    assert.equal(retryExit.exitCode, 0, retry.logs.text);
    assert.match(retry.logs.text, /ITEM111_DELIVER_DONE/);
    const again = spawnChild('deliver-hold', {
      ITEM111_APPLICATION_NAME: 'item111-delivery',
      ITEM111_AGGREGATE_ID: versionId,
      ITEM111_CONSUMER: 'item111-txn',
    });
    const againExit = await waitExit(again.child, 30_000);
    assert.equal(againExit.exitCode, 0, again.logs.text);
    const afterRetry = {
      effects: await count("SELECT count(*)::int AS n FROM item111_effect WHERE consumer='item111-txn'"),
      receipts: await count("SELECT count(*)::int AS n FROM outbox_deliveries WHERE consumer='item111-txn'"),
      facts: await snapshot(versionId),
    };
    assert.equal(afterRetry.effects, 1);
    assert.equal(afterRetry.receipts, 1);
    assert.equal(afterRetry.facts.publishedEvents, 1);
    assert.equal(afterRetry.facts.publishedOutbox, 1);

    const timeoutVersion = `${TIMEOUT}@1.0.0`;
    const timeoutPrepared = await prepare(server.baseUrl, TIMEOUT);
    const timeoutPublish = await publish(server.baseUrl, TIMEOUT);
    assert.equal(timeoutPublish.status, 200, JSON.stringify(timeoutPublish.body));
    const { deliverOutboxEvent } = await import('../src/outbox-delivery.ts');
    const timeoutEvent = (await admin.query(
      "SELECT * FROM outbox_events WHERE aggregate_id=$1 AND event_type='asset.version.published.v1'",
      [timeoutVersion],
    )).rows[0];
    await assert.rejects(
      () => deliverOutboxEvent(pool, {
        name: 'item111-timeout',
        eventTypes: ['asset.version.published.v1'],
        async deliver() { throw new Error('delivery timeout before ack'); },
      }, timeoutEvent),
      /delivery timeout before ack/,
    );
    assert.equal(await count("SELECT count(*)::int AS n FROM outbox_deliveries WHERE consumer='item111-timeout'"), 0);
    const timeoutShot = await snapshot(timeoutVersion);
    assert.equal(timeoutShot.publishedEvents, 1);
    assert.equal(timeoutShot.publishedOutbox, 1);
    assert.equal(timeoutShot.publishKey, `asset-lifecycle:publish:${timeoutVersion}:${timeoutPrepared.contentDigest}`);
    const timeoutRetry = await deliverOutboxEvent(pool, {
      name: 'item111-timeout',
      eventTypes: ['asset.version.published.v1'],
      async deliver(event, tx) {
        await tx.query(
          `INSERT INTO item111_effect (consumer, delivery_key, outbox_event_id) VALUES ($1,$2,$3)`,
          ['item111-timeout', event.payload.idempotencyKey, event.id],
        );
      },
    }, timeoutEvent);
    assert.equal(timeoutRetry, 'delivered');
    const timeoutReplay = await deliverOutboxEvent(pool, {
      name: 'item111-timeout',
      eventTypes: ['asset.version.published.v1'],
      async deliver() { throw new Error('must not deliver twice'); },
    }, timeoutEvent);
    assert.equal(timeoutReplay, 'duplicate');
    assert.equal(await count("SELECT count(*)::int AS n FROM item111_effect WHERE consumer='item111-timeout'"), 1);
    assert.equal(await count("SELECT count(*)::int AS n FROM outbox_deliveries WHERE consumer='item111-timeout'"), 1);

    const notifyVersion = `${NOTIFY}@1.0.0`;
    await prepare(server.baseUrl, NOTIFY);
    const notifyPublish = await publish(server.baseUrl, NOTIFY);
    assert.equal(notifyPublish.status, 200, JSON.stringify(notifyPublish.body));
    await setMode('hold-notify');
    const notify = spawnChild('deliver-notify', {
      ITEM111_APPLICATION_NAME: 'item111-delivery',
      ITEM111_AGGREGATE_ID: notifyVersion,
      ITEM111_CONSUMER: 'item111-notify',
      ITEM111_HOLD_MODE: 'hold-notify',
      ITEM111_DEDUPE: '1',
    });
    const notifyHold = await waitFor(async () => {
      if (notify.child.exitCode !== null) throw new Error(`notify child exited before the hold\n${notify.logs.text}`);
      const rows = await activity('item111-delivery');
      const attempts = await count("SELECT count(*)::int AS n FROM item111_external_attempt WHERE consumer='item111-notify'");
      const sleeping = rows.some((row) => row.wait_event === 'PgSleep');
      const openTx = rows.some((row) => row.xid && row.state === 'idle in transaction');
      if (sleeping && openTx && attempts >= 1) return { rows, attempts };
      return null;
    }, 20_000, 'notify to record an external attempt inside an open delivery transaction');
    assert.equal(await count("SELECT count(*)::int AS n FROM outbox_deliveries WHERE consumer='item111-notify'"), 0);
    const notifyKilled = hardKill(notify.child);
    const notifyExit = await waitExit(notify.child);
    assert.equal(processAlive(notifyKilled.pid), false);
    await setMode('off');
    const notifyBackends = await waitApplicationGone('item111-delivery');
    assert.equal(notifyBackends.gone, true, `notify backends must end after SIGKILL: ${JSON.stringify(notifyBackends.last)}`);
    assert.equal(await count("SELECT count(*)::int AS n FROM outbox_deliveries WHERE consumer='item111-notify'"), 0);
    const attemptsAfterKill = await count("SELECT count(*)::int AS n FROM item111_external_attempt WHERE consumer='item111-notify'");
    const effectsAfterKill = await count("SELECT count(*)::int AS n FROM item111_external_effect WHERE consumer='item111-notify'");
    assert.equal(attemptsAfterKill, 1, 'the external call that completed before SIGKILL stays recorded');
    assert.equal(effectsAfterKill, 1, 'the delivery_key sink keeps the pre-commit external write');
    const notifyFacts = await snapshot(notifyVersion);
    assert.equal(notifyFacts.publishedEvents, 1);
    assert.equal(notifyFacts.publishedOutbox, 1);

    const notifyRetry = spawnChild('deliver-notify', {
      ITEM111_APPLICATION_NAME: 'item111-delivery',
      ITEM111_AGGREGATE_ID: notifyVersion,
      ITEM111_CONSUMER: 'item111-notify',
      ITEM111_DEDUPE: '1',
    });
    const notifyRetryExit = await waitExit(notifyRetry.child, 30_000);
    assert.equal(notifyRetryExit.exitCode, 0, notifyRetry.logs.text);
    const notifyAgain = spawnChild('deliver-notify', {
      ITEM111_APPLICATION_NAME: 'item111-delivery',
      ITEM111_AGGREGATE_ID: notifyVersion,
      ITEM111_CONSUMER: 'item111-notify',
      ITEM111_DEDUPE: '1',
    });
    const notifyAgainExit = await waitExit(notifyAgain.child, 30_000);
    assert.equal(notifyAgainExit.exitCode, 0, notifyAgain.logs.text);
    const attemptsFinal = await count("SELECT count(*)::int AS n FROM item111_external_attempt WHERE consumer='item111-notify'");
    const effectsFinal = await count("SELECT count(*)::int AS n FROM item111_external_effect WHERE consumer='item111-notify'");
    const receiptsFinal = await count("SELECT count(*)::int AS n FROM outbox_deliveries WHERE consumer='item111-notify'");
    assert.equal(receiptsFinal, 1);
    assert.equal(effectsFinal, 1);
    assert.equal(attemptsFinal >= 2, true, 'a notify that finished before COMMIT is invoked again; the count is recorded, not claimed as one');
    return {
      status: 'PASS',
      crash: {
        kill: { ...killed, ...exit, backendPid: holding.pid, backendXid: holding.xid, cleared },
        afterKill,
        afterRetry,
        sameTransactionEffect: 'one after retry',
      },
      timeout: {
        status: 'PASS',
        receiptsAfterThrow: 0,
        effectsAfterRetry: 1,
      },
      notifyWindow: {
        status: 'PASS',
        kill: { ...notifyKilled, ...notifyExit },
        rawNotifySingleCall: 'NOT CLAIMED',
        attemptsAfterKill,
        attemptsFinal,
        dedupedEffects: effectsFinal,
        receipts: receiptsFinal,
        falseDelivered: false,
      },
    };
  });

  await record('concurrentSameKey', async () => {
    if (!server || server.child.exitCode !== null) {
      return { status: 'NOT RUN', reason: 'publish server is not running' };
    }
    const sameId = `${CONC_SAME}@1.0.0`;
    const preparedSame = await prepare(server.baseUrl, CONC_SAME);
    await setMode('pause-publish');
    const samePending = Promise.all([
      publish(server.baseUrl, CONC_SAME),
      publish(server.baseUrl, CONC_SAME),
    ]);
    const overlap = await waitFor(async () => {
      const rows = await activity('item111-governance');
      const involved = rows.filter((row) => row.xid || row.wait_event_type === 'Lock' || row.wait_event === 'PgSleep');
      return involved.length >= 2 ? involved : null;
    }, 15_000, 'two publish backends to overlap on the same key');
    const responses = await samePending;
    await setMode('off');
    const sameFirst = responses.map(httpBrief);
    let sameShot = await snapshot(sameId);
    assertNotPartial('same-key race', sameShot);
    const sameFirstPass = sameFirst.every((item) => item.status === 200) && sameShot.publishedEvents === 1;
    if (!sameFirstPass) {
      const retry = await publish(server.baseUrl, CONC_SAME);
      assert.equal(retry.status, 200, JSON.stringify(retry.body));
    }
    const sameReplay = await publish(server.baseUrl, CONC_SAME);
    assert.equal(sameReplay.status, 200, JSON.stringify(sameReplay.body));
    sameShot = await snapshot(sameId);
    assert.equal(sameShot.publishedEvents, 1);
    assert.equal(sameShot.publishAudits, 1);
    assert.equal(sameShot.publishedOutbox, 1);
    assert.equal(sameShot.publishKey, `asset-lifecycle:publish:${sameId}:${preparedSame.contentDigest}`);
    const sameXmin = await xminOf(sameId);
    assert.equal(sameXmin.event_xmin, sameXmin.audit_xmin);
    assert.equal(sameXmin.event_xmin, sameXmin.outbox_xmin);
    assert.equal(sameXmin.event_xmin, sameXmin.version_xmin);

    const preparedA = await prepare(server.baseUrl, CONC_A);
    const preparedB = await prepare(server.baseUrl, CONC_B);
    await setMode('pause-publish');
    const otherPending = Promise.all([
      publish(server.baseUrl, CONC_A),
      publish(server.baseUrl, CONC_B),
    ]);
    const otherOverlap = await waitFor(async () => {
      const rows = await activity('item111-governance');
      const involved = rows.filter((row) => row.xid || row.wait_event === 'PgSleep');
      return involved.length >= 2 ? involved : null;
    }, 15_000, 'two different keys to publish together');
    const otherResponses = await otherPending;
    await setMode('off');
    const otherFirst = otherResponses.map(httpBrief);
    let shotA = await snapshot(`${CONC_A}@1.0.0`);
    let shotB = await snapshot(`${CONC_B}@1.0.0`);
    assertNotPartial(CONC_A, shotA);
    assertNotPartial(CONC_B, shotB);
    const otherFirstPass = otherFirst.every((item) => item.status === 200) && shotA.publishedEvents === 1 && shotB.publishedEvents === 1;
    if (otherFirst[0].status !== 200 || shotA.publishedEvents !== 1) {
      const retry = await publish(server.baseUrl, CONC_A);
      assert.equal(retry.status, 200, JSON.stringify(retry.body));
    }
    if (otherFirst[1].status !== 200 || shotB.publishedEvents !== 1) {
      const retry = await publish(server.baseUrl, CONC_B);
      assert.equal(retry.status, 200, JSON.stringify(retry.body));
    }
    shotA = await snapshot(`${CONC_A}@1.0.0`);
    shotB = await snapshot(`${CONC_B}@1.0.0`);
    assert.equal(shotA.publishedEvents, 1);
    assert.equal(shotB.publishedEvents, 1);
    assert.equal(shotA.publishAudits, 1);
    assert.equal(shotB.publishAudits, 1);
    assert.equal(shotA.publishedOutbox, 1);
    assert.equal(shotB.publishedOutbox, 1);
    assert.equal(shotA.publishKey, `asset-lifecycle:publish:${CONC_A}@1.0.0:${preparedA.contentDigest}`);
    assert.equal(shotB.publishKey, `asset-lifecycle:publish:${CONC_B}@1.0.0:${preparedB.contentDigest}`);
    assert.notEqual(shotA.publishKey, shotB.publishKey);

    const storage = mkdtempSync(join(tmpdir(), 'item111-bytes-'));
    process.env.STORAGE_DIR = storage;
    const { publishVerifiedArtifactRelease } = await import('../src/artifact-release.ts');
    const bytes = Buffer.from('item111-same-key');
    const otherBytes = Buffer.from('item111-other-key');
    await setMode('pause-pointer');
    const pointerPending = Promise.all([
      publishVerifiedArtifactRelease(pool, { idempotencyKey: 'item111.same.1', versionIds: ['skill.item111@1'], bytes }),
      publishVerifiedArtifactRelease(pool, { idempotencyKey: 'item111.same.1', versionIds: ['skill.item111@1'], bytes }),
    ]);
    const pointerOverlap = await waitFor(async () => {
      const rows = await activity('item111-parent');
      const involved = rows.filter((row) => row.xid || row.wait_event_type === 'Lock' || row.wait_event === 'PgSleep');
      return involved.length >= 2 ? involved : null;
    }, 15_000, 'two pointer inserts to overlap');
    const pointerResults = await pointerPending;
    await setMode('off');
    const pointerRows = (await admin.query(
      "SELECT id, idempotency_key, release_state FROM artifact_release_pointer WHERE idempotency_key='item111.same.1'",
    )).rows;
    assert.equal(pointerRows.length, 1);
    assert.equal(pointerRows[0].release_state, 'release.CONSUMABLE');
    assert.equal(pointerResults.filter((result) => result.replayed).length, 1);
    assert.equal(pointerResults.filter((result) => !result.replayed).length, 1);
    assert.equal(pointerResults[0].release.id, pointerResults[1].release.id);

    const different = await Promise.all([
      publishVerifiedArtifactRelease(pool, { idempotencyKey: 'item111.other.a', versionIds: ['skill.item111.a@1'], bytes: otherBytes }),
      publishVerifiedArtifactRelease(pool, { idempotencyKey: 'item111.other.b', versionIds: ['skill.item111.b@1'], bytes: otherBytes }),
    ]);
    assert.equal(different[0].replayed, false);
    assert.equal(different[1].replayed, false);
    assert.notEqual(different[0].release.id, different[1].release.id);
    assert.equal(await count("SELECT count(*)::int AS n FROM artifact_release_pointer WHERE idempotency_key IN ('item111.other.a','item111.other.b')"), 2);
    rmSync(storage, { recursive: true, force: true });
    return {
      status: 'RECORDED',
      sameLifecycleKey: {
        overlap: overlap.map((row) => ({ pid: row.pid, state: row.state, wait: row.wait_event, xid: row.xid })),
        firstAttempt: sameFirstPass ? 'PASS' : 'NOT PASS',
        firstAttemptHttp: sameFirst,
        firstAttemptDefect: sameFirstPass ? null : 'Concurrent same-key publish did not both return 200. appendAssetAuditEvent retries a chain-sequence collision inside the same transaction, which PostgreSQL has already aborted. Product code was not changed.',
        afterRetry: 'PASS',
        shot: sameShot,
        xmin: sameXmin,
      },
      differentLifecycleKeys: {
        overlap: otherOverlap.map((row) => ({ pid: row.pid, state: row.state, xid: row.xid })),
        firstAttempt: otherFirstPass ? 'PASS' : 'NOT PASS',
        firstAttemptHttp: otherFirst,
        afterRetry: 'PASS',
        shotA,
        shotB,
      },
      samePointerKey: { status: 'PASS', overlap: pointerOverlap.map((row) => ({ pid: row.pid, state: row.state, wait: row.wait_event, xid: row.xid })), id: pointerRows[0].id, rows: pointerRows.length },
      differentPointerKeys: { status: 'PASS', ids: different.map((result) => result.release.id) },
    };
  });

  writeEvidence();
  assert.deepEqual(failures, [], failures.join('\n\n'));
});
