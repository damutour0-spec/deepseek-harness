// ITEM 105 / ACX-A-REL-03 后续：staging GC 隔离测试（默认 embedded-postgres，一次性隔离库和临时目录）。
// 覆盖：未引用且过期 → 删除；被 artifact_release_pointer / skill_bundle 引用 → 保留；
// 新近（安全窗口内）→ 保留；非 staging → 不受影响；dry-run 不删不写审计；
// 重复运行幂等；maxBatch 上限；并发调用不误删；参数校验。
// 不连接生产库，不触碰生产对象存储。release.CONSUMABLE 的生产消费归 ACX-A-REL-02，不在本测试范围。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import test, { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres, { freePort } from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_staging_gc_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = process.env.ITEM105_PGDATA || join(HERE, `../.pgdata-test-staging-gc-${process.pid}-${randomBytes(4).toString('hex')}`);
const EXTERNAL_DATABASE_URL = process.env.ITEM105_DATABASE_URL;
const STORAGE_DIR = mkdtempSync(join(tmpdir(), 'staging-gc-test-'));

const { publishVerifiedArtifactRelease } = await import('../src/artifact-release.ts');
const { STAGING_GC_AUDIT_ACTION, runStagingGc } = await import('../src/staging-gc.ts');
const { createFileObjectStore } = await import('../src/storage.ts');

let epg;
let pool;
let admin;
let connectionString = '';

async function runMigrations(dbClient) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations, ensureEaagpAppRole } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await ensureEaagpAppRole(dbClient, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await dbClient.query(statement);
  }
}

function sha256(bytes) {
  return 'sha256:' + createHash('sha256').update(bytes).digest('hex');
}

function filePathOf(uri) {
  return uri.replace(/^file:\/\//, '');
}

function ageFile(uriOrPath, ageMs = 2 * 60 * 60 * 1000) {
  const path = uriOrPath.startsWith('file://') ? filePathOf(uriOrPath) : uriOrPath;
  const when = new Date(Date.now() - ageMs);
  utimesSync(path, when, when);
}

function newRoot(label) {
  return mkdtempSync(join(STORAGE_DIR, `root-${label}-`));
}

async function auditCount(actor) {
  const { rows } = await pool.query(
    'SELECT count(*)::int AS n FROM authz_log WHERE action=$1 AND ($2::text IS NULL OR user_id=$2)',
    [STAGING_GC_AUDIT_ACTION, actor ?? null],
  );
  return rows[0].n;
}

before(async () => {
  let embeddedPort = 0;
  if (EXTERNAL_DATABASE_URL) {
    connectionString = EXTERNAL_DATABASE_URL;
    admin = new Client({ connectionString: EXTERNAL_DATABASE_URL });
  } else {
    embeddedPort = await freePort();
    epg = new EmbeddedPostgres({
      databaseDir: PG_DIR, user: USER, password: PASS, port: embeddedPort, persistent: false,
      initdbFlags: ['--locale=C', '--encoding=UTF8'],
    });
    await epg.initialise();
    await epg.start();
    embeddedPort = epg.options.port;
    await epg.createDatabase(DB);
    connectionString = `postgres://${USER}:${PASS}@127.0.0.1:${embeddedPort}/${DB}`;
    admin = new Client({ host: '127.0.0.1', port: embeddedPort, user: USER, password: PASS, database: DB });
  }
  await admin.connect();
  await runMigrations(admin);
  await admin.end();
  admin = undefined;
  pool = EXTERNAL_DATABASE_URL
    ? new Pool({ connectionString: EXTERNAL_DATABASE_URL, max: 6 })
    : new Pool({ host: '127.0.0.1', port: embeddedPort, user: USER, password: PASS, database: DB, max: 6 });
});

after(async () => {
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* 外部库没有本地数据目录 */ }
  try { rmSync(STORAGE_DIR, { recursive: true, force: true }); } catch { /* 临时目录可能已被删 */ }
});

test('dry-run reports only old unreferenced staging objects and does not delete or audit', async () => {
  const root = newRoot('dry');
  const store = createFileObjectStore(root);
  const actor = 'test:staging-gc:dry';

  const oldUnreferenced = store.putStaging(Buffer.from('dry-old-unreferenced'));
  ageFile(oldUnreferenced.uri);
  const referenced = await publishVerifiedArtifactRelease(pool, {
    idempotencyKey: 'item105.dry.pointer',
    versionIds: ['skill.item105.dry@1.0.0'],
    bytes: Buffer.from('dry-referenced-pointer-bytes'),
    store,
  });
  ageFile(referenced.release.objectUri);
  const fresh = store.putStaging(Buffer.from('dry-fresh'));
  writeFileSync(join(root, 'keep-object.bin'), 'non-staging object');
  writeFileSync(join(root, 'staging.notes'), 'staging-like name outside the one-time key shape');

  const report = await runStagingGc(pool, { root, dryRun: true, minAgeSeconds: 3600, actor });

  assert.equal(report.mode, 'dry-run');
  assert.equal(report.deleted.length, 0);
  assert.deepEqual(report.wouldDelete, [oldUnreferenced.uri]);
  assert.equal(report.scannedStagingFiles, 3);
  assert.equal(report.eligibleOldEnough, 2);
  assert.equal(report.referenced, 1);
  assert.equal(report.tooRecent, 1);
  assert.equal(report.truncated, false);
  assert.equal(report.auditRecorded, false);

  assert.equal(existsSync(filePathOf(oldUnreferenced.uri)), true);
  assert.equal(existsSync(filePathOf(referenced.release.objectUri)), true);
  assert.equal(existsSync(filePathOf(fresh.uri)), true);
  assert.equal(readFileSync(join(root, 'keep-object.bin'), 'utf8'), 'non-staging object');
  assert.equal(readFileSync(join(root, 'staging.notes'), 'utf8'), 'staging-like name outside the one-time key shape');
  assert.equal(await auditCount(actor), 0);
});

test('apply deletes old unreferenced staging, keeps referenced/non-staging, records audit, and is idempotent', async () => {
  const root = newRoot('apply');
  const store = createFileObjectStore(root);
  const actor = 'test:staging-gc:apply';

  const oldUnreferenced = store.putStaging(Buffer.from('apply-old-unreferenced'));
  ageFile(oldUnreferenced.uri);
  const referenced = await publishVerifiedArtifactRelease(pool, {
    idempotencyKey: 'item105.apply.pointer',
    versionIds: ['skill.item105.apply@1.0.0'],
    bytes: Buffer.from('apply-referenced-pointer-bytes'),
    store,
  });
  ageFile(referenced.release.objectUri);
  const fresh = store.putStaging(Buffer.from('apply-fresh'));
  writeFileSync(join(root, 'keep-object.bin'), 'keep');
  writeFileSync(join(root, 'staging.notes'), 'keep too');

  const report = await runStagingGc(pool, { root, dryRun: false, minAgeSeconds: 3600, maxBatch: 100, actor });

  assert.equal(report.mode, 'apply');
  assert.deepEqual(report.deleted, [oldUnreferenced.uri]);
  assert.equal(report.wouldDelete.length, 0);
  assert.equal(report.referenced, 1);
  assert.equal(report.tooRecent, 1);
  assert.equal(report.auditRecorded, true);

  assert.equal(existsSync(filePathOf(oldUnreferenced.uri)), false);
  assert.equal(existsSync(filePathOf(referenced.release.objectUri)), true);
  assert.equal(existsSync(filePathOf(fresh.uri)), true);
  assert.equal(readFileSync(join(root, 'keep-object.bin'), 'utf8'), 'keep');
  assert.equal(readFileSync(join(root, 'staging.notes'), 'utf8'), 'keep too');

  const pointer = await pool.query(
    'SELECT object_uri, release_state FROM artifact_release_pointer WHERE idempotency_key=$1',
    ['item105.apply.pointer'],
  );
  assert.equal(pointer.rows.length, 1);
  assert.equal(pointer.rows[0].object_uri, referenced.release.objectUri);
  assert.equal(pointer.rows[0].release_state, 'release.CONSUMABLE');

  assert.equal(await auditCount(actor), 1);
  const auditRow = (await pool.query(
    'SELECT data_scope, allowed FROM authz_log WHERE user_id=$1 AND action=$2',
    [actor, STAGING_GC_AUDIT_ACTION],
  )).rows[0];
  assert.equal(auditRow.allowed, true);
  const scope = typeof auditRow.data_scope === 'string' ? JSON.parse(auditRow.data_scope) : auditRow.data_scope;
  assert.equal(scope.deletedCount, 1);
  assert.deepEqual(scope.deletedFiles, [basename(filePathOf(oldUnreferenced.uri))]);
  assert.equal(scope.referenced, 1);

  const second = await runStagingGc(pool, { root, dryRun: false, minAgeSeconds: 3600, maxBatch: 100, actor });
  assert.equal(second.deleted.length, 0);
  assert.deepEqual(second.wouldDelete, []);
  assert.equal(second.referenced, 1);
  assert.equal(second.tooRecent, 1);
  assert.equal(existsSync(filePathOf(referenced.release.objectUri)), true);
  assert.equal(existsSync(filePathOf(fresh.uri)), true);
  assert.equal(await auditCount(actor), 2);
});

test('skill_bundle object_uri also protects old staging objects from deletion', async () => {
  const root = newRoot('skill');
  const store = createFileObjectStore(root);
  const actor = 'test:staging-gc:skill';

  const bundleClaim = store.putStaging(Buffer.from('skill-bundle-bytes'));
  ageFile(bundleClaim.uri);
  const assetId = 'skill.item105.gc.bundle';
  const versionId = `${assetId}@1.0.0`;
  const digest = sha256(Buffer.from('skill-bundle-bytes'));

  await pool.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code)
     VALUES ($1, 'Skill', 'ITEM105 GC skill recipient', 'u.item105', 'default', 'active', 'skill', 'skill')`,
    [assetId],
  );
  await pool.query(
    `INSERT INTO asset_version
       (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, status, lifecycle_state, asset_type_code)
     VALUES ($1, $2, '1.0.0', $3, '{}'::jsonb, '[]'::jsonb, '{}'::jsonb, 'passed', 'u.item105', 'ACTIVE', 'PUBLISHED', 'skill')`,
    [versionId, assetId, digest],
  );
  await pool.query(
    `INSERT INTO skill_bundle
       (asset_version_id, content_digest, files_digest, entry, media_type, size, bundle, object_uri, created_by)
     VALUES ($1, $2, $2, 'SKILL.md', 'text/markdown', 18, $3::jsonb, $4, 'u.item105')`,
    [versionId, digest, JSON.stringify({ files: [] }), bundleClaim.uri],
  );

  const report = await runStagingGc(pool, { root, dryRun: false, minAgeSeconds: 3600, actor });

  assert.equal(report.deleted.length, 0);
  assert.equal(report.referenced, 1);
  assert.equal(existsSync(filePathOf(bundleClaim.uri)), true);
  const row = await pool.query('SELECT object_uri FROM skill_bundle WHERE asset_version_id=$1', [versionId]);
  assert.equal(row.rows.length, 1);
  assert.equal(row.rows[0].object_uri, bundleClaim.uri);
  assert.equal(await auditCount(actor), 1);
});

test('maxBatch caps deletions per apply run and a later run finishes the rest', async () => {
  const root = newRoot('batch');
  const store = createFileObjectStore(root);
  const actor = 'test:staging-gc:batch';

  const oldest = store.putStaging(Buffer.from('batch-oldest'));
  ageFile(oldest.uri, 4 * 60 * 60 * 1000);
  const middle = store.putStaging(Buffer.from('batch-middle'));
  ageFile(middle.uri, 3 * 60 * 60 * 1000);
  const newest = store.putStaging(Buffer.from('batch-newest'));
  ageFile(newest.uri, 2 * 60 * 60 * 1000);

  const first = await runStagingGc(pool, { root, dryRun: false, minAgeSeconds: 3600, maxBatch: 2, actor });
  assert.equal(first.deleted.length, 2);
  assert.deepEqual(first.deleted, [oldest.uri, middle.uri]);
  assert.equal(first.truncated, true);
  assert.equal(existsSync(filePathOf(oldest.uri)), false);
  assert.equal(existsSync(filePathOf(middle.uri)), false);
  assert.equal(existsSync(filePathOf(newest.uri)), true);
  assert.equal(await auditCount(actor), 1);

  const second = await runStagingGc(pool, { root, dryRun: false, minAgeSeconds: 3600, maxBatch: 2, actor });
  assert.deepEqual(second.deleted, [newest.uri]);
  assert.equal(second.truncated, false);
  assert.equal(existsSync(filePathOf(newest.uri)), false);
  assert.equal(await auditCount(actor), 2);
});

test('concurrent GC calls serialize safely and never delete referenced or non-staging objects', async () => {
  const root = newRoot('concurrent');
  const store = createFileObjectStore(root);

  const unreferenced = [];
  for (let i = 0; i < 4; i += 1) {
    const claim = store.putStaging(Buffer.from(`concurrent-unreferenced-${i}`));
    ageFile(claim.uri, (3 + i) * 60 * 60 * 1000);
    unreferenced.push(claim);
  }
  const referenced = await publishVerifiedArtifactRelease(pool, {
    idempotencyKey: 'item105.concurrent.pointer',
    versionIds: ['skill.item105.concurrent@1.0.0'],
    bytes: Buffer.from('concurrent-referenced-pointer-bytes'),
    store,
  });
  ageFile(referenced.release.objectUri);
  const fresh = store.putStaging(Buffer.from('concurrent-fresh'));
  writeFileSync(join(root, 'keep-object.bin'), 'concurrent keep');

  const actors = [0, 1, 2].map((i) => `test:staging-gc:concurrent:${i}`);
  const runs = await Promise.all(actors.map((actor) => runStagingGc(pool, {
    root, dryRun: false, minAgeSeconds: 3600, maxBatch: 100, actor,
  })));

  const deleted = runs.flatMap((run) => run.deleted);
  assert.equal(deleted.length, unreferenced.length);
  assert.equal(new Set(deleted).size, unreferenced.length);
  assert.deepEqual([...deleted].sort(), unreferenced.map((claim) => claim.uri).sort());
  for (const claim of unreferenced) assert.equal(existsSync(filePathOf(claim.uri)), false);
  for (const run of runs) {
    assert.equal(run.errors.length, 0);
    assert.equal(run.auditRecorded, true);
    assert.equal(run.deleted.includes(referenced.release.objectUri), false);
    assert.equal(run.referenced, 1);
  }
  assert.equal(existsSync(filePathOf(referenced.release.objectUri)), true);
  assert.equal(existsSync(filePathOf(fresh.uri)), true);
  assert.equal(readFileSync(join(root, 'keep-object.bin'), 'utf8'), 'concurrent keep');
  const audits = await pool.query(
    'SELECT count(*)::int AS n FROM authz_log WHERE action=$1 AND user_id LIKE $2',
    [STAGING_GC_AUDIT_ACTION, 'test:staging-gc:concurrent:%'],
  );
  assert.equal(audits.rows[0].n, actors.length);
});

test('option validation fails before touching any object', async () => {
  const root = newRoot('validate');
  const store = createFileObjectStore(root);
  const old = store.putStaging(Buffer.from('validate-old'));
  ageFile(old.uri);

  await assert.rejects(() => runStagingGc(pool, { root, minAgeSeconds: -1 }), /minAgeSeconds/);
  await assert.rejects(() => runStagingGc(pool, { root, maxBatch: 0 }), /maxBatch/);
  await assert.rejects(() => runStagingGc(pool, { root, maxBatch: 1001 }), /maxBatch/);
  await assert.rejects(() => runStagingGc(pool, { root: join(root, 'missing'), dryRun: true }), /storage root does not exist/);
  assert.equal(existsSync(filePathOf(old.uri)), true);
});

test('CLI defaults to dry-run and only deletes with --apply', () => {
  const root = newRoot('cli');
  const store = createFileObjectStore(root);
  const old = store.putStaging(Buffer.from('cli-old-unreferenced'));
  ageFile(old.uri);
  const env = { ...process.env, DATABASE_URL: connectionString, STORAGE_DIR: root };
  const cwd = resolve(HERE, '..');
  const run = (args) => spawnSync(process.execPath, ['--import', 'tsx', 'scripts/staging-gc.mjs', ...args], {
    cwd, env, encoding: 'utf8',
  });

  const dry = run([`--root=${root}`, '--actor=test:staging-gc:cli']);
  assert.equal(dry.status, 0, dry.stderr);
  const dryReport = JSON.parse(dry.stdout);
  assert.equal(dryReport.mode, 'dry-run');
  assert.deepEqual(dryReport.wouldDelete, [old.uri]);
  assert.equal(existsSync(filePathOf(old.uri)), true);

  const applied = run([`--root=${root}`, '--apply', '--actor=test:staging-gc:cli']);
  assert.equal(applied.status, 0, applied.stderr);
  const appliedReport = JSON.parse(applied.stdout);
  assert.equal(appliedReport.mode, 'apply');
  assert.deepEqual(appliedReport.deleted, [old.uri]);
  assert.equal(appliedReport.auditRecorded, true);
  assert.equal(existsSync(filePathOf(old.uri)), false);
});
