// ACX-A-REL-03：暂存回读校验后才移动可消费发布指针（一次性隔离库）。
// 校验失败、存储失败、指针事务失败都不得留下 release.CONSUMABLE。
// 同一幂等键重试同一版本集合不产生第二份 Release。
// release.CONSUMABLE 不是生产消费入口，消费接线留给 ACX-A-REL-02。
// 默认 embedded-postgres。Windows 中文用户名下 initdb 失败时，用 REL03_DATABASE_URL
// 指向一次性 postgres:16。不连接生产库。本文件不把主版本号写成断言。
//
// 2026-12-14 一次性 postgres:16 实跑（容器随后删除）：
// docker run --name rel03-evidence-pg -e POSTGRES_USER=mfg -e POSTGRES_PASSWORD=mfg -e POSTGRES_DB=mfg_rel03 -p 15476:5432 postgres:16
// docker exec rel03-evidence-pg psql -U mfg -d mfg_rel03 -c "SELECT version();"
// PostgreSQL 16.15 (Debian 16.15-1.pgdg13+2) on x86_64-pc-linux-gnu, compiled by gcc (Debian 14.2.0-19) 14.2.0, 64-bit
// REL03_DATABASE_URL=postgres://mfg:mfg@127.0.0.1:15476/mfg_rel03 node --import tsx --test --test-concurrency=1 test/acx-a-rel-03-artifact-release.test.mjs
// REL03_PG_VERSION PostgreSQL 16.15 (Debian 16.15-1.pgdg13+2) on x86_64-pc-linux-gnu, compiled by gcc (Debian 14.2.0-19) 14.2.0, 64-bit
// 结果 2/2 pass。
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_rel03_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = process.env.REL03_PGDATA || join(HERE, `../.pgdata-test-rel03-${process.pid}`);
const EXTERNAL_DATABASE_URL = process.env.REL03_DATABASE_URL;
const STORAGE_DIR = mkdtempSync(join(tmpdir(), 'rel03-storage-'));
process.env.STORAGE_DIR = STORAGE_DIR;

const { publishVerifiedArtifactRelease } = await import('../src/artifact-release.ts');

let epg;
let pool;
let admin;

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

function sha256(bytes) {
  return 'sha256:' + createHash('sha256').update(bytes).digest('hex');
}

function lyingStore() {
  return {
    removed: [],
    putStaging(bytes) {
      const digest = sha256(bytes);
      const path = join(STORAGE_DIR, `lie.${randomBytes(8).toString('hex')}`);
      const truncated = bytes.subarray(0, Math.max(0, bytes.length - 1));
      writeFileSync(path, truncated);
      return { uri: `file://${path}`, size: bytes.length, digest };
    },
    readBack(uri) {
      const path = uri.replace(/^file:\/\//, '');
      return existsSync(path) ? readFileSync(path) : null;
    },
    remove(uri) {
      this.removed.push(uri);
      const path = uri.replace(/^file:\/\//, '');
      rmSync(path, { force: true });
    },
  };
}

async function consumableCount(idempotencyKey) {
  const { rows } = await pool.query(
    `SELECT count(*)::int AS n FROM artifact_release_pointer
      WHERE ($1::text IS NULL OR idempotency_key=$1) AND release_state='release.CONSUMABLE'`,
    [idempotencyKey],
  );
  return rows[0].n;
}

before(async () => {
  let embeddedPort = 0;
  if (EXTERNAL_DATABASE_URL) {
    admin = new Client({ connectionString: EXTERNAL_DATABASE_URL });
  } else {
    embeddedPort = await freePort();
    epg = new EmbeddedPostgres({
      databaseDir: PG_DIR, user: USER, password: PASS, port: embeddedPort, persistent: false,
      initdbFlags: ['--locale=C', '--encoding=UTF8'],
    });
    await epg.initialise();
    await epg.start();
    await epg.createDatabase(DB);
    admin = new Client({ host: '127.0.0.1', port: embeddedPort, user: USER, password: PASS, database: DB });
  }
  await admin.connect();
  await runMigrations(admin);
  await admin.query('CREATE TABLE rel03_fail_switch (fail boolean NOT NULL)');
  await admin.query('INSERT INTO rel03_fail_switch VALUES (false)');
  await admin.query(`
    CREATE FUNCTION rel03_reject_pointer() RETURNS trigger AS $fn$
    BEGIN
      IF EXISTS (SELECT 1 FROM rel03_fail_switch WHERE fail) THEN
        RAISE EXCEPTION 'rel03 forced insert failure';
      END IF;
      RETURN NEW;
    END
    $fn$ LANGUAGE plpgsql
  `);
  await admin.query(`
    CREATE TRIGGER rel03_reject_pointer_trg
    BEFORE INSERT ON artifact_release_pointer
    FOR EACH ROW EXECUTE FUNCTION rel03_reject_pointer()
  `);
  await admin.end();
  admin = undefined;
  pool = EXTERNAL_DATABASE_URL
    ? new Pool({ connectionString: EXTERNAL_DATABASE_URL, max: 4 })
    : new Pool({ host: '127.0.0.1', port: embeddedPort, user: USER, password: PASS, database: DB, max: 4 });
});

after(async () => {
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* 外部库没有本地数据目录 */ }
  try { rmSync(STORAGE_DIR, { recursive: true, force: true }); } catch { /* 临时目录可能已被删 */ }
});

test('publisher source stays outside the lifecycle transaction', () => {
  const source = readFileSync(fileURLToPath(new URL('../src/artifact-release.ts', import.meta.url)), 'utf8');
  assert.equal(source.includes('asset-lifecycle'), false);
  assert.equal(source.includes('enqueueOutbox'), false);
  assert.equal(source.includes('recordFrozenAssetVersionFacts'), false);
});

test('verify failure, storage failure, and commit failure leave no consumable pointer; retry does not create a second release', async () => {
  const version = (await pool.query('SELECT version() AS version')).rows[0].version;
  console.log(`REL03_PG_VERSION ${version}`);
  const bytes = Buffer.from('artifact-bytes-v1');
  const versions = ['schema.b@1.0.0', 'skill.a@1.0.0'];
  const key = 'rel03.same-set';

  const disk = lyingStore();
  await assert.rejects(
    () => publishVerifiedArtifactRelease(pool, { idempotencyKey: 'rel03.verify-fail', versionIds: versions, bytes, store: disk }),
    (error) => error.code === 'ARTIFACT_VERIFY_FAILED',
  );
  assert.equal(disk.removed.length, 1);
  assert.equal(existsSync(disk.removed[0].replace(/^file:\/\//, '')), false);
  assert.equal(await consumableCount(null), 0);

  const broken = {
    putStaging() { throw new Error('disk full'); },
    readBack() { return null; },
    remove() {},
  };
  await assert.rejects(
    () => publishVerifiedArtifactRelease(pool, { idempotencyKey: 'rel03.storage-fail', versionIds: versions, bytes, store: broken }),
    (error) => error.code === 'ARTIFACT_STORAGE_FAILED',
  );
  assert.equal(await consumableCount(null), 0);

  const published = await publishVerifiedArtifactRelease(pool, { idempotencyKey: key, versionIds: versions, bytes });
  assert.equal(published.replayed, false);
  assert.equal(published.release.releaseState, 'release.CONSUMABLE');
  assert.equal(published.release.contentDigest, sha256(bytes));
  assert.equal(published.release.sizeBytes, bytes.length);
  assert.deepEqual(published.release.versionIds, [...versions].sort());
  const stored = readFileSync(published.release.objectUri.replace(/^file:\/\//, ''));
  assert.deepEqual(stored, bytes);
  assert.equal(await consumableCount(key), 1);

  const again = await publishVerifiedArtifactRelease(pool, {
    idempotencyKey: key,
    versionIds: [...versions].reverse(),
    bytes,
  });
  assert.equal(again.replayed, true);
  assert.equal(again.release.id, published.release.id);
  assert.equal(again.release.objectUri, published.release.objectUri);
  assert.equal(await consumableCount(key), 1);
  assert.equal(await consumableCount(null), 1);

  await assert.rejects(
    () => publishVerifiedArtifactRelease(pool, { idempotencyKey: key, versionIds: ['skill.a@2.0.0'], bytes }),
    (error) => error.code === 'ARTIFACT_RELEASE_IDEMPOTENCY_CONFLICT',
  );
  const still = await pool.query('SELECT object_uri FROM artifact_release_pointer WHERE idempotency_key=$1', [key]);
  assert.equal(still.rows.length, 1);
  assert.equal(still.rows[0].object_uri, published.release.objectUri);

  await pool.query('UPDATE rel03_fail_switch SET fail=true');
  const commitStore = {
    removed: [],
    putStaging(data) {
      const path = join(STORAGE_DIR, `commit.${randomBytes(8).toString('hex')}`);
      writeFileSync(path, data);
      return { uri: `file://${path}`, size: data.length, digest: sha256(data) };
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
  await assert.rejects(
    () => publishVerifiedArtifactRelease(pool, {
      idempotencyKey: 'rel03.commit-fail',
      versionIds: versions,
      bytes,
      store: commitStore,
    }),
    (error) => error.code === 'ARTIFACT_RELEASE_COMMIT_FAILED',
  );
  assert.equal(commitStore.removed.length, 1);
  assert.equal(existsSync(commitStore.removed[0].replace(/^file:\/\//, '')), false);
  assert.equal(await consumableCount('rel03.commit-fail'), 0);
  assert.equal(await consumableCount(key), 1);
  const orphanPointer = await pool.query(
    'SELECT 1 FROM artifact_release_pointer WHERE object_uri=$1',
    [commitStore.removed[0]],
  );
  assert.equal(orphanPointer.rows.length, 0);
});
