// Item 165：并发不同键发布时，appendAssetAuditEvent 在同一数据库事务内重试 23505。
//
// PostgreSQL 在事务内任何语句报错后会把事务置为 aborted，事务内再发 SQL 得到 25P02。
// 本测试用一次性 embedded-postgres 隔离库（可用 ITEM165_DATABASE_URL 指向一次性外部库）覆盖：
//   1) 触发器扩窗后的并发不同键发布（3 个键）：全部首试 200，各一份事件/审计/Outbox；
//      审计链 sequence 连续、无重复、prevEventHash 首尾相连；
//   2) 并发同键发布：两次首试 200，只一份事件/审计/Outbox，重复发布不再追加；
//   3) 审计写入非 23505 失败：整笔发布事务回滚，不留半成品（四类事实都不存在）；
//   4) artifact release.CONSUMABLE 指针：并发同键一份（一创建一重放），不同键各一份；
//   5) 自动提交连接（Pool）上 appendAssetAuditEvent 仍可正常追加。
//
// 不改错误码/契约/迁移。隔离库结果不是生产准入。
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, platform, release, arch } from 'node:os';
import { dirname, join } from 'node:path';
import test, { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { Client, Pool } from 'pg';
import EmbeddedPostgres, { freePort } from './embedded-pg-lifecycle.mjs';
import { registerAssets } from '../src/assets.ts';
import { registerV1 } from '../src/v1.ts';
import { registerAssetProduction } from '../src/asset-production.ts';
import { registerAssetIdentityRoutes } from '../src/assets/routes.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const EVIDENCE_PATH = join(HERE, '../../.tasks/in-progress/ITEM165/run-evidence.json');
const DB = 'mfg_item165';
const USER = 'mfg';
const PASS = 'mfg';
const EXTERNAL = process.env.ITEM165_DATABASE_URL || '';
const PG_DIR = process.env.ITEM165_PGDATA || join(HERE, `../.pgdata-test-item165-${process.pid}`);
const STORAGE_DIR = mkdtempSync(join(tmpdir(), 'item165-storage-'));
process.env.STORAGE_DIR = STORAGE_DIR;
const previousAuthDisabled = process.env.AUTH_DISABLED;

const CONC_KEYS = ['asset.item165.a', 'asset.item165.b', 'asset.item165.c'];
const SAME = 'asset.item165.same';
const FAIL = 'asset.item165.fail';
const ASSETS = [...CONC_KEYS, SAME, FAIL];

let epg;
let admin;
let pool;
let app;
let baseUrl;
let dbConfig;
let pgMode = '';
let serverVersion = '';

const evidence = {
  kind: 'item165-concurrent-publish-audit',
  admission: false,
  os: { platform: platform(), release: release(), arch: arch() },
  node: process.version,
  pgMode: null,
  pgServerVersion: null,
  scenarios: {},
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function writeEvidence() {
  mkdirSync(dirname(EVIDENCE_PATH), { recursive: true });
  writeFileSync(EVIDENCE_PATH, `${JSON.stringify(evidence, null, 2)}\n`);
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

const encode = (value) => encodeURIComponent(value);

async function call(method, path, body) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

function freeze(assetId) {
  return call('POST', `/api/v1/assets/${encode(assetId)}/versions`, {
    version: '1.0.0', schema: { name: assetId }, deps: [], acl: {}, source: { origin: 'item165' },
  });
}

function evaluate(assetId) {
  return call('POST', '/api/v1/asset-evaluation-runs', {
    assetVersionId: `${assetId}@1.0.0`, datasetVersion: 'ds.item165', gateVersion: 'gate.item165', id: `aer.${assetId}`,
  });
}

function publish(assetId) {
  return call('POST', `/api/v1/assets/${encode(assetId)}/versions/${encode('1.0.0')}/publish`, {});
}

async function setMode(mode) {
  await admin.query('UPDATE item165_gate SET mode=$1 WHERE id=1', [mode]);
}

async function count(sql, params = []) {
  return Number((await admin.query(sql, params)).rows[0].n);
}

async function snapshot(versionId) {
  const version = (await admin.query(
    'SELECT lifecycle_state, content_digest, xmin::text AS xmin FROM asset_version WHERE id=$1',
    [versionId],
  )).rows[0];
  const publishedEvents = await count(
    "SELECT count(*)::int AS n FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state='PUBLISHED'",
    [versionId],
  );
  const publishAudits = await count(
    "SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.version.publish' AND resource_id=$1",
    [versionId],
  );
  const publishedOutbox = await count(
    "SELECT count(*)::int AS n FROM outbox_events WHERE aggregate_type='asset_version' AND aggregate_id=$1 AND event_type='asset.version.published.v1'",
    [versionId],
  );
  return {
    lifecycleState: version?.lifecycle_state ?? null,
    contentDigest: version?.content_digest ?? null,
    versionXmin: version?.xmin ?? null,
    publishedEvents,
    publishAudits,
    publishedOutbox,
  };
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

function httpBrief(response) {
  const error = response.body?.error;
  return {
    status: response.status,
    code: response.body?.code || (error && typeof error === 'object' ? error.code : null) || null,
    message: typeof error === 'string' ? error : error?.message || response.body?.message || null,
  };
}

async function prepare(assetId) {
  const frozen = await freeze(assetId);
  assert.equal(frozen.status, 200, JSON.stringify(frozen.body));
  const evaluated = await evaluate(assetId);
  assert.equal(evaluated.status, 200, JSON.stringify(evaluated.body));
  const shot = await snapshot(`${assetId}@1.0.0`);
  assert.equal(shot.lifecycleState, 'EVALUATED');
  return shot;
}

async function activity() {
  return (await admin.query(
    `SELECT pid, application_name, state, wait_event_type, wait_event, backend_xid::text AS xid
       FROM pg_stat_activity
      WHERE datname = current_database()
        AND application_name = 'item165-app'
        AND pid <> pg_backend_pid()`,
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

async function waitPaused(expected, label) {
  return waitFor(async () => {
    const rows = await activity();
    const involved = rows.filter((row) => row.wait_event === 'PgSleep' || row.wait_event_type === 'Lock');
    return involved.length >= expected ? involved : null;
  }, 15_000, label);
}

/** 在一条审计链上校验 sequence 连续、无重复、prevEventHash 首尾相连。 */
async function verifyAuditChain(chainId) {
  const rows = (await admin.query(
    'SELECT sequence, event_id, prev_event_hash, event_hash FROM asset_audit_event WHERE chain_id=$1 ORDER BY sequence',
    [chainId],
  )).rows;
  assert.ok(rows.length > 0, `audit chain ${chainId} is empty`);
  let previousHash = 'sha256:' + '0'.repeat(64);
  const seenEventIds = new Set();
  rows.forEach((row, index) => {
    assert.equal(Number(row.sequence), index + 1, `audit sequence gap at ${row.sequence}`);
    assert.equal(row.prev_event_hash, previousHash, `audit prevEventHash mismatch at sequence ${row.sequence}`);
    assert.equal(seenEventIds.has(row.event_id), false, `duplicate audit eventId ${row.event_id}`);
    seenEventIds.add(row.event_id);
    previousHash = row.event_hash;
  });
  return {
    chainId,
    rows: rows.length,
    firstSequence: Number(rows[0].sequence),
    lastSequence: Number(rows[rows.length - 1].sequence),
    headEventHash: rows[rows.length - 1].event_hash,
  };
}

before(async () => {
  process.env.AUTH_DISABLED = 'true';
  if (EXTERNAL) {
    const url = new URL(EXTERNAL);
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
      throw new Error(`refusing non-local database host ${url.hostname}`);
    }
    dbConfig = {
      host: url.hostname,
      port: Number(url.port),
      user: decodeURIComponent(url.username || USER),
      password: decodeURIComponent(url.password || PASS),
      database: decodeURIComponent(url.pathname.replace(/^\//, '')),
    };
    pgMode = 'external';
  } else {
    const port = await freePort();
    epg = new EmbeddedPostgres({
      databaseDir: PG_DIR, user: USER, password: PASS, port, persistent: false,
      initdbFlags: ['--locale=C', '--encoding=UTF8'],
    });
    await epg.initialise();
    await epg.start();
    await epg.createDatabase(DB);
    dbConfig = { host: '127.0.0.1', port: epg.options.port, user: USER, password: PASS, database: DB };
    pgMode = 'embedded';
  }
  admin = new Client({ ...dbConfig, application_name: 'item165-admin' });
  admin.on('error', () => {});
  await admin.connect();
  const version = (await admin.query('SELECT version() AS version')).rows[0].version;
  serverVersion = version;
  await runMigrations(admin);

  await admin.query('CREATE TABLE item165_gate (id integer PRIMARY KEY, mode text NOT NULL)');
  await admin.query("INSERT INTO item165_gate (id, mode) VALUES (1, 'off')");

  // 审计写入 BEFORE INSERT 闸门：让并发事务都算完旧链尾后再一起进入唯一键竞争。
  await admin.query(`
    CREATE OR REPLACE FUNCTION item165_audit_gate() RETURNS trigger
    LANGUAGE plpgsql AS $fn$
    DECLARE mode text;
    BEGIN
      IF NEW.resource_type = 'asset_version' AND NEW.resource_id LIKE 'asset.item165.%' THEN
        SELECT g.mode INTO mode FROM item165_gate g WHERE g.id = 1;
        IF mode = 'pause-audit' THEN
          LOOP
            PERFORM pg_sleep(0.05);
            SELECT g.mode INTO mode FROM item165_gate g WHERE g.id = 1;
            EXIT WHEN mode IS DISTINCT FROM 'pause-audit';
          END LOOP;
        END IF;
      END IF;
      RETURN NEW;
    END;
    $fn$`);
  await admin.query('CREATE TRIGGER item165_audit_gate_trg BEFORE INSERT ON asset_audit_event FOR EACH ROW EXECUTE FUNCTION item165_audit_gate()');

  // 同键发布窗口：在事务持有版本行锁期间（Outbox 写入后）停顿，让第二个请求等待。
  await admin.query(`
    CREATE OR REPLACE FUNCTION item165_hold_publish() RETURNS trigger
    LANGUAGE plpgsql AS $fn$
    DECLARE mode text;
    BEGIN
      IF NEW.event_type = 'asset.version.published.v1' AND NEW.aggregate_id = '${SAME}@1.0.0' THEN
        SELECT g.mode INTO mode FROM item165_gate g WHERE g.id = 1;
        IF mode = 'pause-publish' THEN
          LOOP
            PERFORM pg_sleep(0.05);
            SELECT g.mode INTO mode FROM item165_gate g WHERE g.id = 1;
            EXIT WHEN mode IS DISTINCT FROM 'pause-publish';
          END LOOP;
        END IF;
      END IF;
      RETURN NEW;
    END;
    $fn$`);
  await admin.query('CREATE TRIGGER item165_hold_publish_trg AFTER INSERT ON outbox_events FOR EACH ROW EXECUTE FUNCTION item165_hold_publish()');

  // 指针并发窗口。
  await admin.query(`
    CREATE OR REPLACE FUNCTION item165_pause_pointer() RETURNS trigger
    LANGUAGE plpgsql AS $fn$
    DECLARE mode text;
    BEGIN
      IF NEW.idempotency_key LIKE 'item165.same.%' THEN
        SELECT g.mode INTO mode FROM item165_gate g WHERE g.id = 1;
        IF mode = 'pause-pointer' THEN
          LOOP
            PERFORM pg_sleep(0.05);
            SELECT g.mode INTO mode FROM item165_gate g WHERE g.id = 1;
            EXIT WHEN mode IS DISTINCT FROM 'pause-pointer';
          END LOOP;
        END IF;
      END IF;
      RETURN NEW;
    END;
    $fn$`);
  await admin.query('CREATE TRIGGER item165_pause_pointer_trg BEFORE INSERT ON artifact_release_pointer FOR EACH ROW EXECUTE FUNCTION item165_pause_pointer()');

  // 非 23505 的审计失败注入，验证失败仍整笔回滚。
  await admin.query(`
    CREATE OR REPLACE FUNCTION item165_reject_publish_audit() RETURNS trigger
    LANGUAGE plpgsql AS $fn$
    BEGIN
      IF NEW.action = 'ast.version.publish' AND NEW.resource_id = '${FAIL}@1.0.0' THEN
        RAISE EXCEPTION 'item165 injected audit failure';
      END IF;
      RETURN NEW;
    END;
    $fn$`);
  await admin.query('CREATE TRIGGER item165_reject_publish_audit_trg BEFORE INSERT ON asset_audit_event FOR EACH ROW EXECUTE FUNCTION item165_reject_publish_audit()');

  for (const assetId of ASSETS) {
    await admin.query(
      `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind)
       VALUES ($1,'Tool',$1,'u.owner-a','tenant-a','draft','tool')`,
      [assetId],
    );
  }

  pool = new Pool({ ...dbConfig, max: 12, application_name: 'item165-app' });
  pool.on('error', () => {});
  app = Fastify({ logger: false });
  registerAssets(app, pool);
  registerV1(app, pool);
  registerAssetProduction(app, pool);
  registerAssetIdentityRoutes(app, pool);
  await app.listen({ port: 0, host: '127.0.0.1' });
  baseUrl = `http://127.0.0.1:${app.server.address().port}`;

  evidence.pgMode = pgMode;
  evidence.pgServerVersion = serverVersion;
  evidence.database = DB;
}, { timeout: 240_000 });

after(async () => {
  writeEvidence();
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await admin?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
  try { rmSync(STORAGE_DIR, { recursive: true, force: true }); } catch { /* 临时目录可能已被删 */ }
  if (epg) {
    try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
  }
});

test('并发不同键发布、并发同键、审计原子性与 Consumable 指针', { timeout: 240_000 }, async () => {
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
    writeEvidence();
  };

  await setMode('off');
  for (const assetId of CONC_KEYS) await prepare(assetId);
  await prepare(SAME);
  await prepare(FAIL);

  await record('concurrentDifferentKeys', async () => {
    await setMode('pause-audit');
    let responses;
    let overlap;
    try {
      const pending = Promise.all(CONC_KEYS.map((assetId) => publish(assetId)));
      overlap = await waitPaused(CONC_KEYS.length, 'concurrent different-key publishers to wait at audit insert');
      await setMode('off');
      responses = await pending;
    } finally {
      await setMode('off');
    }
    const briefs = responses.map(httpBrief);
    const shots = {};
    const xmins = {};
    for (const assetId of CONC_KEYS) {
      shots[assetId] = await snapshot(`${assetId}@1.0.0`);
      xmins[assetId] = await xminOf(`${assetId}@1.0.0`);
    }
    const chainId = (await admin.query(
      "SELECT chain_id FROM asset_audit_event WHERE action='ast.version.publish' AND resource_id=$1",
      [`${CONC_KEYS[0]}@1.0.0`],
    )).rows[0]?.chain_id;
    const chain = await verifyAuditChain(chainId);
    const result = {
      status: 'RECORDED',
      overlap: overlap.map((row) => ({ pid: row.pid, state: row.state, wait: row.wait_event, xid: row.xid })),
      firstAttemptHttp: briefs,
      shots,
      xmins,
      auditChain: chain,
    };
    assert.ok(overlap.length >= CONC_KEYS.length, `expected >=${CONC_KEYS.length} overlapping publishers, saw ${overlap.length}`);
    assert.deepEqual(briefs.map((item) => item.status), CONC_KEYS.map(() => 200), JSON.stringify(briefs));
    for (const assetId of CONC_KEYS) {
      assert.equal(shots[assetId].lifecycleState, 'PUBLISHED', assetId);
      assert.equal(shots[assetId].publishedEvents, 1, assetId);
      assert.equal(shots[assetId].publishAudits, 1, assetId);
      assert.equal(shots[assetId].publishedOutbox, 1, assetId);
      // 冲突重试仍使用顶层事务：投影/事件/审计/Outbox 四类事实 xmin 一致。
      const xmin = xmins[assetId];
      assert.equal(xmin.event_xmin, xmin.audit_xmin, `${assetId} ${JSON.stringify(xmin)}`);
      assert.equal(xmin.event_xmin, xmin.outbox_xmin, `${assetId} ${JSON.stringify(xmin)}`);
      assert.equal(xmin.event_xmin, xmin.version_xmin, `${assetId} ${JSON.stringify(xmin)}`);
    }
    const duplicateAudits = await count(
      "SELECT count(*)::int AS n FROM asset_audit_event WHERE action='ast.version.publish' AND resource_id = ANY($1::text[])",
      [CONC_KEYS.map((assetId) => `${assetId}@1.0.0`)],
    );
    assert.equal(duplicateAudits, CONC_KEYS.length);
    result.status = 'PASS';
    return result;
  });

  await record('concurrentSameKey', async () => {
    await setMode('pause-publish');
    let responses;
    let overlap;
    try {
      const pending = Promise.all([publish(SAME), publish(SAME)]);
      overlap = await waitPaused(2, 'two same-key publishers to overlap');
      await setMode('off');
      responses = await pending;
    } finally {
      await setMode('off');
    }
    const briefs = responses.map(httpBrief);
    const replay = await publish(SAME);
    const shot = await snapshot(`${SAME}@1.0.0`);
    const xmin = await xminOf(`${SAME}@1.0.0`);
    const result = {
      status: 'RECORDED',
      overlap: overlap.map((row) => ({ pid: row.pid, state: row.state, wait: row.wait_event, xid: row.xid })),
      firstAttemptHttp: briefs,
      replayHttp: httpBrief(replay),
      shot,
      xmin,
    };
    assert.ok(overlap.length >= 2, `expected two overlapping same-key publishers, saw ${overlap.length}`);
    assert.deepEqual(briefs.map((item) => item.status), [200, 200], JSON.stringify(briefs));
    assert.equal(replay.status, 200, JSON.stringify(replay.body));
    assert.equal(shot.lifecycleState, 'PUBLISHED');
    assert.equal(shot.publishedEvents, 1);
    assert.equal(shot.publishAudits, 1);
    assert.equal(shot.publishedOutbox, 1);
    assert.equal(xmin.event_xmin, xmin.audit_xmin, JSON.stringify(xmin));
    assert.equal(xmin.event_xmin, xmin.outbox_xmin, JSON.stringify(xmin));
    assert.equal(xmin.event_xmin, xmin.version_xmin, JSON.stringify(xmin));
    result.status = 'PASS';
    return result;
  });

  await record('auditFailureRollsBackPublish', async () => {
    const response = await publish(FAIL);
    const brief = httpBrief(response);
    const shot = await snapshot(`${FAIL}@1.0.0`);
    const result = {
      status: 'RECORDED',
      http: brief,
      shot,
    };
    assert.ok(response.status >= 500, `expected injected audit failure to fail, got ${response.status}`);
    assert.equal(shot.lifecycleState, 'EVALUATED');
    assert.equal(shot.publishedEvents, 0);
    assert.equal(shot.publishAudits, 0);
    assert.equal(shot.publishedOutbox, 0);
    result.status = 'PASS';
    return result;
  });

  await record('artifactReleasePointers', async () => {
    const { publishVerifiedArtifactRelease } = await import('../src/artifact-release.ts');
    const sameBytes = Buffer.from('item165-same-pointer');
    const otherBytes = Buffer.from('item165-other-pointer');

    await setMode('pause-pointer');
    let pointerResults;
    let pointerOverlap;
    try {
      const pending = Promise.all([
        publishVerifiedArtifactRelease(pool, { idempotencyKey: 'item165.same.1', versionIds: ['skill.item165@1'], bytes: sameBytes }),
        publishVerifiedArtifactRelease(pool, { idempotencyKey: 'item165.same.1', versionIds: ['skill.item165@1'], bytes: sameBytes }),
      ]);
      pointerOverlap = await waitPaused(2, 'two same-key pointer inserts to overlap');
      await setMode('off');
      pointerResults = await pending;
    } finally {
      await setMode('off');
    }
    const sameRows = (await admin.query(
      "SELECT id, idempotency_key, release_state FROM artifact_release_pointer WHERE idempotency_key='item165.same.1'",
    )).rows;
    assert.equal(sameRows.length, 1);
    assert.equal(sameRows[0].release_state, 'release.CONSUMABLE');
    assert.equal(pointerResults.filter((result) => result.replayed).length, 1);
    assert.equal(pointerResults.filter((result) => !result.replayed).length, 1);
    assert.equal(pointerResults[0].release.id, pointerResults[1].release.id);

    const different = await Promise.all([
      publishVerifiedArtifactRelease(pool, { idempotencyKey: 'item165.other.a', versionIds: ['skill.item165.a@1'], bytes: otherBytes }),
      publishVerifiedArtifactRelease(pool, { idempotencyKey: 'item165.other.b', versionIds: ['skill.item165.b@1'], bytes: otherBytes }),
    ]);
    assert.equal(different[0].replayed, false);
    assert.equal(different[1].replayed, false);
    assert.notEqual(different[0].release.id, different[1].release.id);
    const differentRows = (await admin.query(
      "SELECT id, idempotency_key, release_state FROM artifact_release_pointer WHERE idempotency_key IN ('item165.other.a','item165.other.b') ORDER BY idempotency_key",
    )).rows;
    assert.equal(differentRows.length, 2);
    assert.equal(differentRows.every((row) => row.release_state === 'release.CONSUMABLE'), true);
    return {
      status: 'PASS',
      sameKey: {
        overlap: pointerOverlap.map((row) => ({ pid: row.pid, state: row.state, wait: row.wait_event, xid: row.xid })),
        rows: sameRows,
        results: pointerResults.map((result) => ({ id: result.release.id, replayed: result.replayed })),
      },
      differentKeys: differentRows,
    };
  });

  await record('autocommitAuditAppend', async () => {
    const { appendAssetAuditEvent } = await import('../src/assets/audit-service.ts');
    const chainId = 'tenant-a:item165-autocommit:a';
    const first = await appendAssetAuditEvent(pool, {
      tenantId: 'tenant-a', chainId, action: 'ast.version.freeze', resourceType: 'asset_version',
      resourceId: 'asset.item165.autocommit@1.0.0', outcome: 'SUCCEEDED', safeReasonCode: 'ITEM165_AUTOCOMMIT_1',
      requestId: 'req-item165-autocommit-1',
    });
    const second = await appendAssetAuditEvent(pool, {
      tenantId: 'tenant-a', chainId, action: 'ast.version.freeze', resourceType: 'asset_version',
      resourceId: 'asset.item165.autocommit@1.0.0', outcome: 'SUCCEEDED', safeReasonCode: 'ITEM165_AUTOCOMMIT_2',
      requestId: 'req-item165-autocommit-2',
    });
    assert.equal(first.sequence, 1);
    assert.equal(second.sequence, 2);
    assert.equal(second.prevEventHash, first.eventHash);
    return { status: 'PASS', chain: await verifyAuditChain(chainId) };
  });

  assert.deepEqual(failures, [], failures.join('\n\n'));
});
