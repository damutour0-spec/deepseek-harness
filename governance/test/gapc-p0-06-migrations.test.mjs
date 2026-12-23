// GAPC-P0-06 迁移验证：v1..v82 顺序重放、无空号/乱序、v81 可重放、
// v82 前旧 UNIQUE (runtime_instance_id, role_id) 存在并阻止同实例同 role 第二行，
// v82 后旧约束退役、新 UNIQUE (runtime_instance_id, grant_id, subject_id) 生效；旧行不回填、不删除。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import { Client } from 'pg';
import { bootEmbeddedPostgres, embeddedDataDir, freePort } from './embedded-pg-lifecycle.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB_FULL = 'mfg_gapc_p006_mig_full';
const DB_PREFIX = 'mfg_gapc_p006_mig_prefix';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = process.env.GAPC_P0_06_MIG_PGDATA_DIR || embeddedDataDir(HERE, 'gapc-p0-06-mig');

let epg;
let registry;
let files;

async function applyFiles(client, list) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  for (const file of list) {
    await registry.ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await client.query(statement);
  }
}

async function connect(database) {
  const client = epg.track(new Client({ host: 'localhost', port: epg.options.port, user: USER, password: PASS, database }));
  await client.connect();
  return client;
}

before(async () => {
  registry = await import('../db/migrations.mjs');
  files = registry.migrations;
  const port = await freePort();
  epg = await bootEmbeddedPostgres({
    databaseDir: PG_DIR,
    user: USER,
    password: PASS,
    port,
    persistent: false,
    initdbFlags: ['--locale=C', '--encoding=UTF8'],
  });
  await epg.createDatabase(DB_FULL);
  await epg.createDatabase(DB_PREFIX);
}, { timeout: 180_000 });

after(async () => {
  await epg?.stop().catch(() => {});
  if (!process.env.GAPC_P0_06_MIG_PGDATA_DIR) {
    try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* 隔离目录可能仍被占用 */ }
  }
});

test('registry：v72..v82 连续、无空号/重复/乱序；不过度依赖 migrations.at(-1)', () => {
  assert.equal(new Set(files).size, files.length, 'no duplicate migration entries');
  const i80 = files.indexOf('migration-v80-task-definition.sql');
  assert.ok(i80 > 0);
  assert.equal(files[i80 + 1], 'migration-v81-runtime-assignment-grant-snapshot.sql');
  assert.equal(files[i80 + 2], 'migration-v82-runtime-assignment-grant-unique.sql');
  const tail = files.filter((file) => /^migration-v(7[2-9]|8[0-2])-/.test(file));
  assert.deepEqual(tail, [
    'migration-v72-asset-version-content-revoke.sql',
    'migration-v73-outbox-delivery.sql',
    'migration-v74-artifact-release-pointer.sql',
    'migration-v75-audit-append-only-revoke.sql',
    'migration-v76-asset-version-draft-revision.sql',
    'migration-v77-skill-content-digest-revoke.sql',
    'migration-v78-role-package-authority-manifest.sql',
    'migration-v79-market-listing-authority-reconciled.sql',
    'migration-v80-task-definition.sql',
    'migration-v81-runtime-assignment-grant-snapshot.sql',
    'migration-v82-runtime-assignment-grant-unique.sql',
  ]);
});

test('v1..v82 顺序重放（从空库）：全部成功，最终表含新列/新唯一索引且旧约束退役', async () => {
  const client = await connect(DB_FULL);
  try {
    await applyFiles(client, files);
    const cols = (await client.query(
      `SELECT column_name, is_nullable FROM information_schema.columns
        WHERE table_schema='public' AND table_name='runtime_assignments'
          AND column_name = ANY($1::text[]) ORDER BY column_name`,
      [[
        'grant_id', 'grant_revision_at_create', 'grant_epoch_at_create', 'release_id', 'release_content_digest',
        'tenant_id', 'subject_type', 'subject_id', 'subject_digest', 'scope_digest',
        'observed_grant_status', 'observed_grant_epoch',
      ]],
    )).rows;
    assert.equal(cols.length, 12);
    assert.ok(cols.every((row) => row.is_nullable === 'YES'));
    assert.equal((await client.query(
      "SELECT 1 FROM pg_constraint WHERE conname='runtime_assignments_runtime_instance_id_role_id_key'",
    )).rowCount, 0);
    assert.equal((await client.query(
      "SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='runtime_assignments_instance_grant_subject_uq'",
    )).rowCount, 1);
  } finally {
    await client.end();
  }
});

test('v82 前旧约束阻止同实例同 role 第二行；v82 后新三元组允许同实例多行、拒绝同三元组；旧行保持 NULL 不回填', async () => {
  const client = await connect(DB_PREFIX);
  try {
    const idx81 = files.indexOf('migration-v81-runtime-assignment-grant-snapshot.sql');
    const idx82 = files.indexOf('migration-v82-runtime-assignment-grant-unique.sql');
    assert.ok(idx81 > 0 && idx82 === idx81 + 1);
    // 先应用 v1..v80（v81 之前），模拟生产既有库与旧 Assignment 行。
    await applyFiles(client, files.slice(0, idx81));
    await client.query(`INSERT INTO node (id, name, tenant_id, status) VALUES ('node.mig.legacy','legacy','tenant-mig','registered')`);
    await client.query(`INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks) VALUES ('dsh.mig.legacy','node.mig.legacy','ready',true)`);
    await client.query(`INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks) VALUES ('dsh.mig.new','node.mig.legacy','ready',true)`);
    await client.query(`INSERT INTO role_definition (id, name, tenant_id, status) VALUES ('role.mig.legacy','legacy','tenant-mig','active')`);
    await client.query(`INSERT INTO role_definition (id, name, tenant_id, status) VALUES ('role.mig.new','new','tenant-mig','active')`);
    await client.query(
      `INSERT INTO runtime_assignments
         (id, runtime_instance_id, role_id, desired_release_id, state, accept_new_tasks, observed_accept_new_tasks)
       VALUES ('asg.mig.legacy','dsh.mig.legacy','role.mig.legacy','rel.mig.legacy','ready',true,true)`,
    );
    const legacyBefore = (await client.query("SELECT * FROM runtime_assignments WHERE id='asg.mig.legacy'")).rows[0];
    assert.equal(legacyBefore.state, 'ready');

    // v81：只加可空列与查询索引；旧行保持 NULL；可重放；旧约束仍在、新唯一索引尚未建立。
    await applyFiles(client, ['migration-v81-runtime-assignment-grant-snapshot.sql']);
    await applyFiles(client, ['migration-v81-runtime-assignment-grant-snapshot.sql']);
    const legacyAfter81 = (await client.query("SELECT * FROM runtime_assignments WHERE id='asg.mig.legacy'")).rows[0];
    for (const col of ['grant_id', 'grant_revision_at_create', 'grant_epoch_at_create', 'release_id',
      'release_content_digest', 'tenant_id', 'subject_type', 'subject_id', 'subject_digest', 'scope_digest',
      'observed_grant_status', 'observed_grant_epoch']) {
      assert.equal(legacyAfter81[col], null, `legacy row ${col} must remain NULL after v81 (no backfill)`);
    }
    assert.equal((await client.query(
      "SELECT 1 FROM pg_constraint WHERE conname='runtime_assignments_runtime_instance_id_role_id_key'",
    )).rowCount, 1, 'old UNIQUE constraint still exists before v82');
    assert.equal((await client.query(
      "SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='runtime_assignments_instance_grant_subject_uq'",
    )).rowCount, 0, 'new unique index does not exist before v82');

    const snapshotCols = `(id, runtime_instance_id, role_id, desired_release_id, state, accept_new_tasks, observed_accept_new_tasks,
      grant_id, grant_revision_at_create, grant_epoch_at_create, release_id, release_content_digest,
      tenant_id, subject_type, subject_id, subject_digest, scope_digest)`;
    await client.query(
      `INSERT INTO runtime_assignments ${snapshotCols}
       VALUES ('asg.mig.a','dsh.mig.new','role.mig.new','rel.mig.a','ready',true,true,
         'grant.mig.a',1,1,'rel.mig.a','sha256:${'b'.repeat(64)}','tenant-mig','ORG_POSITION','pos.mig.a','sha256:${'1'.repeat(64)}','sha256:${'2'.repeat(64)}')`,
    );
    // v82 前：同实例 + 同 role 的第二行（不同 grant/subject）必须失败——只证明旧约束仍在。
    await assert.rejects(
      () => client.query(
        `INSERT INTO runtime_assignments ${snapshotCols}
         VALUES ('asg.mig.b','dsh.mig.new','role.mig.new','rel.mig.a','ready',true,true,
           'grant.mig.b',1,1,'rel.mig.a','sha256:${'b'.repeat(64)}','tenant-mig','ORG_POSITION','pos.mig.a','sha256:${'1'.repeat(64)}','sha256:${'2'.repeat(64)}')`,
      ),
      (error) => error.code === '23505' && error.constraint === 'runtime_assignments_runtime_instance_id_role_id_key',
    );
    assert.equal((await client.query('SELECT count(*)::int AS n FROM runtime_assignments')).rows[0].n, 2);

    // v82：旧约束退役，新三元组唯一索引生效；可重放；旧行不删除、不回填。
    await applyFiles(client, ['migration-v82-runtime-assignment-grant-unique.sql']);
    await applyFiles(client, ['migration-v82-runtime-assignment-grant-unique.sql']);
    await applyFiles(client, ['migration-v81-runtime-assignment-grant-snapshot.sql']);
    assert.equal((await client.query(
      "SELECT 1 FROM pg_constraint WHERE conname='runtime_assignments_runtime_instance_id_role_id_key'",
    )).rowCount, 0, 'old UNIQUE constraint retired after v82');
    const newIndex = (await client.query(
      "SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND indexname='runtime_assignments_instance_grant_subject_uq'",
    )).rows[0];
    assert.ok(newIndex);
    assert.match(newIndex.indexdef, /CREATE UNIQUE INDEX/);
    assert.match(newIndex.indexdef, /\(runtime_instance_id, grant_id, subject_id\)/);
    const legacyAfter82 = (await client.query("SELECT * FROM runtime_assignments WHERE id='asg.mig.legacy'")).rows[0];
    assert.ok(legacyAfter82, 'legacy row must not be deleted');
    assert.equal(legacyAfter82.grant_id, null);
    assert.equal(legacyAfter82.state, 'ready');
    assert.equal((await client.query(
      "SELECT count(*)::int AS n FROM runtime_assignments WHERE grant_id IS NULL",
    )).rows[0].n, 1, 'old rows remain NULL; no fabricated grant_id was backfilled');

    // v82 后：同实例不同 grant/subject 第二行成功；同三元组重复失败。
    await client.query(
      `INSERT INTO runtime_assignments ${snapshotCols}
       VALUES ('asg.mig.b','dsh.mig.new','role.mig.new','rel.mig.a','ready',true,true,
         'grant.mig.b',1,1,'rel.mig.a','sha256:${'b'.repeat(64)}','tenant-mig','ORG_POSITION','pos.mig.a','sha256:${'1'.repeat(64)}','sha256:${'2'.repeat(64)}')`,
    );
    await client.query(
      `INSERT INTO runtime_assignments ${snapshotCols}
       VALUES ('asg.mig.c','dsh.mig.new','role.mig.new','rel.mig.a','ready',true,true,
         'grant.mig.a',1,1,'rel.mig.a','sha256:${'b'.repeat(64)}','tenant-mig','ORG_POSITION','pos.mig.b','sha256:${'1'.repeat(64)}','sha256:${'2'.repeat(64)}')`,
    );
    await assert.rejects(
      () => client.query(
        `INSERT INTO runtime_assignments ${snapshotCols}
         VALUES ('asg.mig.dup','dsh.mig.new','role.mig.new','rel.mig.a','ready',true,true,
           'grant.mig.a',1,1,'rel.mig.a','sha256:${'b'.repeat(64)}','tenant-mig','ORG_POSITION','pos.mig.a','sha256:${'1'.repeat(64)}','sha256:${'2'.repeat(64)}')`,
      ),
      (error) => error.code === '23505' && error.constraint === 'runtime_assignments_instance_grant_subject_uq',
    );
    const counts = (await client.query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE grant_id IS NULL)::int AS legacy,
              count(*) FILTER (WHERE grant_id IS NOT NULL)::int AS snapshot
         FROM runtime_assignments`,
    )).rows[0];
    assert.deepEqual(counts, { total: 4, legacy: 1, snapshot: 3 });
  } finally {
    await client.end();
  }
});
