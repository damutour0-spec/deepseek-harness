// GAPA-R2-01：旧单表 asset(id, version) → 权威 asset_definition / asset_version 对照验证
// （真实 PostgreSQL，embedded-postgres，一次性隔离库）。
//
// 覆盖：
//   1) 新迁移 v70 已登记在 migrations 列表中，且排在更高版本号的迁移之前。v70 只加 append-only 表 + 最新 revision 视图；
//   2) 对照：同 (id, version) 的权威版本被映射，Digest 记录为对照时的 content_digest；
//      权威版本缺失 / 权威 Digest 缺失分别进入单独的未映射清单，不冒充已对照；
//   3) expand-only：应用 v70 不改写旧 asset 行与权威 asset_version 行；
//   4) 只追加/幂等：重复 backfill 不产生新行、不 UPDATE 既有对照；后来出现的权威版本追加 revision 2；
//   5) 读取失败关闭：未映射、未对照、Digest 漂移都拒绝解析；
//   6) 反向：迁移与实现里没有全表重写（UPDATE/DELETE 旧 asset，DROP 表）。
//
// 环境：embedded-postgres（非持久、临时端口），不写 `.tasks/`、不 commit、不连生产。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createServer } from 'node:net';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { bootEmbeddedPostgres, embeddedDataDir } from './embedded-pg-lifecycle.mjs';
import { Client } from 'pg';
import { migrations } from '../db/migrations.mjs';
import {
  LEGACY_ASSET_MAP_REASONS,
  backfillLegacyAssetVersionMap,
  getLegacyAssetVersionMapEntry,
  listUnmappedLegacyAssets,
  resolveLegacyAssetVersion,
  verifyLegacyAssetVersionMap,
} from '../src/legacy-asset-map.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = fileURLToPath(new URL('../', import.meta.url));
const DB = 'mfg_gapa_r2_01_legacy_asset_map_test';
const USER = 'mfg';
const PASS = 'mfg';
const V70 = 'migration-v70-legacy-asset-version-map.sql';
/** 本机（Windows 中文路径）可用 ASCII 数据目录覆盖；CI/Linux 默认落在 governance/.pgdata-test-*。 */
const PG_DIR = process.env.GAPA_R2_01_PGDATA_DIR || embeddedDataDir(HERE, 'gapa-r2-01');
const DIGEST_ALPHA = `sha256:${'a'.repeat(64)}`;
const DIGEST_ALPHA_INITIAL = DIGEST_ALPHA;
const DIGEST_BETA = `sha256:${'b'.repeat(64)}`;

let epg;
let client;
let snapshotBeforeV70;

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

async function applyFiles(db, files) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  for (const file of files) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(db, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await db.query(statement);
    }
  }
}

async function snapshot(db) {
  const legacy = (await db.query('SELECT * FROM asset ORDER BY id, version')).rows;
  const versions = (await db.query('SELECT * FROM asset_version ORDER BY id')).rows;
  return { legacy: JSON.stringify(legacy), versions: JSON.stringify(versions) };
}

async function mapRows(db, legacyAssetId) {
  return (await db.query(
    'SELECT * FROM legacy_asset_version_map WHERE legacy_asset_id=$1 ORDER BY mapping_revision',
    [legacyAssetId],
  )).rows;
}

before(async () => {
  // CI/Linux 默认 embedded-postgres；Windows 中文用户名路径下 initdb 无法处理非 ASCII argv，
  // 用 `GAPA_R2_01_PG_URL` 指向一次性 postgres:16（隔离库），测试逻辑与断言完全相同。
  const externalUrl = process.env.GAPA_R2_01_PG_URL;
  if (externalUrl) {
    client = new Client({ connectionString: externalUrl });
    await client.connect();
  } else {
    const port = await freePort();
    epg = await bootEmbeddedPostgres({
      databaseDir: PG_DIR,
      user: USER,
      password: PASS,
      port,
      persistent: false,
      // Windows 默认中文 locale（.936）会让 initdb 以 GBK 推导 UTF8 而失败；实验室库固定 C/UTF8。
      initdbFlags: ['--locale=C', '--encoding=UTF8'],
    });
    await epg.createDatabase(DB);
    client = epg.track(new Client({ host: 'localhost', port: epg.options.port, user: USER, password: PASS, database: DB }));
    await client.connect();
  }

  const v70Index = migrations.indexOf(V70);
  assert.ok(v70Index > 0, 'GAPA-R2-01 migration must be registered in db/migrations.mjs');
  // 先应用 v70 之前全部迁移（模拟存量库），插入旧表与权威表夹具，再应用 v70。
  await applyFiles(client, migrations.slice(0, v70Index));

  await client.query(
    `INSERT INTO asset (id, kind, name, version, owner, tags, schema, deps, acl_roles, acl_scopes)
     VALUES
       ('skill.legacy.alpha','skill','Legacy Alpha','1.0.0','u.owner-a','{}','{"name":"alpha"}','{}','{}','{}'),
       ('skill.legacy.beta','skill','Legacy Beta','2.0.0','u.owner-a','{}','{"name":"beta"}','{}','{}','{}'),
       ('knowledge.legacy.gamma','knowledge','Legacy Gamma','1.0.0','u.owner-c','{}','{"name":"gamma"}','{}','{}','{}')`,
  );
  await client.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, current_version)
     VALUES
       ('skill.legacy.alpha','Skill','Legacy Alpha','u.owner-a','tenant-a','active','1.0.0'),
       ('knowledge.legacy.gamma','Knowledge','Legacy Gamma','u.owner-c','tenant-c','active','1.0.0')`,
  );
  await client.query(
    `INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, status)
     VALUES
       ('skill.legacy.alpha@1.0.0','skill.legacy.alpha','1.0.0',$1,'{"name":"alpha"}','[]','{}','passed','u.owner-a','ACTIVE'),
       ('knowledge.legacy.gamma@1.0.0','knowledge.legacy.gamma','1.0.0',NULL,'{"name":"gamma"}','[]','{}','unevaluated','u.owner-c','ACTIVE')`,
    [DIGEST_ALPHA_INITIAL],
  );

  snapshotBeforeV70 = await snapshot(client);
  await applyFiles(client, [V70]);
});

after(async () => {
  try { await client?.end(); } catch { /* ignore */ }
  await epg?.stop().catch(() => {});
});

function migrationNumber(file) {
  const match = /^migration-v(\d+)/.exec(file);
  return match ? Number(match[1]) : null;
}

test('v70 已登记，且只新增 append-only 表与最新 revision 视图', async () => {
  assert.equal(migrations.includes(V70), true);
  const v70Index = migrations.indexOf(V70);
  for (const [index, file] of migrations.entries()) {
    const version = migrationNumber(file);
    if (version !== null && version > 70) {
      assert.ok(index > v70Index, `${file} must be registered after ${V70}`);
    }
  }
  const tables = (await client.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name='legacy_asset_version_map'",
  )).rows.map((row) => row.table_name);
  assert.deepEqual(tables, ['legacy_asset_version_map']);
  const views = (await client.query(
    "SELECT table_name FROM information_schema.views WHERE table_schema='public' AND table_name='legacy_asset_version_map_current'",
  )).rows.map((row) => row.table_name);
  assert.deepEqual(views, ['legacy_asset_version_map_current']);

  // 迁移可重复执行：连续应用两次不报错、新表仍为空。
  await applyFiles(client, [V70]);
  await applyFiles(client, [V70]);
  assert.equal((await client.query('SELECT count(*)::int AS n FROM legacy_asset_version_map')).rows[0].n, 0);
});

test('v70 是 expand-only：不改写旧 asset 行与权威 asset_version 行', async () => {
  const after = await snapshot(client);
  assert.equal(after.legacy, snapshotBeforeV70.legacy);
  assert.equal(after.versions, snapshotBeforeV70.versions);
});

test('对照表约束：MAPPED 必须带权威目标与 Digest，UNMAPPED 必须为空，revision 不能重复', async () => {
  const rejects = async (sql, values, pattern) => {
    await assert.rejects(() => client.query(sql, values), (error) => pattern.test(String(error?.message ?? '')), sql);
  };
  await rejects(
    `INSERT INTO legacy_asset_version_map
       (legacy_asset_id, legacy_version, mapping_status, authoritative_asset_id, authoritative_version_id, content_digest, mapping_revision)
     VALUES ('x','1.0.0','MAPPED','x','x@1.0.0','',1)`,
    [],
    /legacy_asset_version_map_target_check|check constraint/,
  );
  await rejects(
    `INSERT INTO legacy_asset_version_map
       (legacy_asset_id, legacy_version, mapping_status, authoritative_asset_id, authoritative_version_id, content_digest, mapping_revision)
     VALUES ('y','1.0.0','UNMAPPED','y','y@1.0.0',$1,1)`,
    [DIGEST_ALPHA],
    /legacy_asset_version_map_target_check|check constraint/,
  );

  const insert = `INSERT INTO legacy_asset_version_map
       (legacy_asset_id, legacy_version, mapping_status, authoritative_asset_id, authoritative_version_id, content_digest, mapping_revision, mapped_by)
     VALUES ('z','1.0.0','MAPPED','z','z@1.0.0',$1,1,'system:test')`;
  await client.query(insert, [DIGEST_ALPHA]);
  await rejects(insert, [DIGEST_ALPHA], /duplicate key|legacy_asset_version_map_pkey/);
  await client.query('DELETE FROM legacy_asset_version_map');
});

test('backfill：已对照样本可从旧 ID 找到权威版本，Digest 与对照时一致；未映射单独列出', async () => {
  const result = await backfillLegacyAssetVersionMap(client);
  assert.deepEqual(result, {
    scanned: 3, inserted: 3, remapped: 0, unchanged: 0, mapped: 1, unmapped: 2,
  });

  const alpha = await getLegacyAssetVersionMapEntry(client, 'skill.legacy.alpha', '1.0.0');
  assert.equal(alpha.mappingStatus, 'MAPPED');
  assert.equal(alpha.mappingRevision, 1);
  assert.equal(alpha.authoritativeAssetId, 'skill.legacy.alpha');
  assert.equal(alpha.authoritativeVersionId, 'skill.legacy.alpha@1.0.0');
  assert.equal(alpha.contentDigest, DIGEST_ALPHA);

  const beta = await getLegacyAssetVersionMapEntry(client, 'skill.legacy.beta', '2.0.0');
  assert.equal(beta.mappingStatus, 'UNMAPPED');
  assert.equal(beta.authoritativeVersionId, null);
  assert.equal(beta.notes, LEGACY_ASSET_MAP_REASONS.AUTHORITATIVE_VERSION_MISSING);

  const gamma = await getLegacyAssetVersionMapEntry(client, 'knowledge.legacy.gamma', '1.0.0');
  assert.equal(gamma.mappingStatus, 'UNMAPPED');
  assert.equal(gamma.notes, LEGACY_ASSET_MAP_REASONS.AUTHORITATIVE_VERSION_DIGEST_MISSING);

  const unmapped = await listUnmappedLegacyAssets(client);
  assert.deepEqual(unmapped.map((row) => [row.legacyAssetId, row.legacyVersion]), [
    ['knowledge.legacy.gamma', '1.0.0'],
    ['skill.legacy.beta', '2.0.0'],
  ]);
  assert.ok(unmapped.every((row) => row.authoritativeVersionId === null && row.contentDigest === null));
});

test('只追加且幂等：重复 backfill 不新增/不改写；旧 asset 与权威行仍原样', async () => {
  const before = (await client.query('SELECT * FROM legacy_asset_version_map ORDER BY legacy_asset_id, mapping_revision')).rows;
  const legacyBefore = snapshotBeforeV70;
  const second = await backfillLegacyAssetVersionMap(client, { mappedBy: 'system:test-rerun' });
  assert.deepEqual(second, {
    scanned: 3, inserted: 0, remapped: 0, unchanged: 3, mapped: 1, unmapped: 2,
  });
  const afterRows = (await client.query('SELECT * FROM legacy_asset_version_map ORDER BY legacy_asset_id, mapping_revision')).rows;
  assert.deepEqual(afterRows, before);
  const current = await snapshot(client);
  assert.equal(current.legacy, legacyBefore.legacy);
  assert.equal(current.versions, legacyBefore.versions);
});

test('读取失败关闭：未对照 / 未映射 / 未知旧 ID 都拒绝解析', async () => {
  const alpha = await resolveLegacyAssetVersion(client, 'skill.legacy.alpha', '1.0.0');
  assert.equal(alpha.resolved, true);
  assert.equal(alpha.authoritativeVersionId, 'skill.legacy.alpha@1.0.0');
  assert.equal(alpha.contentDigest, DIGEST_ALPHA);

  const beta = await resolveLegacyAssetVersion(client, 'skill.legacy.beta', '2.0.0');
  assert.equal(beta.resolved, false);
  assert.equal(beta.reason, LEGACY_ASSET_MAP_REASONS.UNMAPPED);

  const unknown = await resolveLegacyAssetVersion(client, 'skill.legacy.unknown', '1.0.0');
  assert.equal(unknown.resolved, false);
  assert.equal(unknown.reason, LEGACY_ASSET_MAP_REASONS.NOT_MAPPED);
});

test('后来出现的权威版本追加 revision 2，旧 revision 1 保留（append-only remap）', async () => {
  await client.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, current_version)
     VALUES ('skill.legacy.beta','Skill','Legacy Beta','u.owner-a','tenant-a','active','2.0.0')`,
  );
  await client.query(
    `INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, status)
     VALUES ('skill.legacy.beta@2.0.0','skill.legacy.beta','2.0.0',$1,'{"name":"beta"}','[]','{}','passed','u.owner-a','ACTIVE')`,
    [DIGEST_BETA],
  );

  const result = await backfillLegacyAssetVersionMap(client, { mappedBy: 'system:test-remap' });
  assert.deepEqual(result, {
    scanned: 3, inserted: 1, remapped: 1, unchanged: 2, mapped: 2, unmapped: 1,
  });

  const history = await mapRows(client, 'skill.legacy.beta');
  assert.deepEqual(history.map((row) => [row.mapping_revision, row.mapping_status, row.authoritative_version_id, row.content_digest]), [
    [1, 'UNMAPPED', null, null],
    [2, 'MAPPED', 'skill.legacy.beta@2.0.0', DIGEST_BETA],
  ]);
  const current = await getLegacyAssetVersionMapEntry(client, 'skill.legacy.beta', '2.0.0');
  assert.equal(current.mappingStatus, 'MAPPED');
  assert.equal(current.mappingRevision, 2);
  assert.equal(current.mappedBy, 'system:test-remap');

  const resolved = await resolveLegacyAssetVersion(client, 'skill.legacy.beta', '2.0.0');
  assert.equal(resolved.resolved, true);
  assert.equal(resolved.contentDigest, DIGEST_BETA);

  const unmapped = await listUnmappedLegacyAssets(client);
  assert.deepEqual(unmapped.map((row) => row.legacyAssetId), ['knowledge.legacy.gamma']);
});

test('对账：干净对照返回 valid=true；Digest 漂移被拒绝并计入问题清单', async () => {
  const clean = await verifyLegacyAssetVersionMap(client);
  assert.equal(clean.valid, true);
  assert.equal(clean.mapped, 2);
  assert.equal(clean.unmapped, 1);
  assert.deepEqual(clean.issues, []);

  // 模拟外部 Digest 漂移（v70 之前 asset_version 仍可 UPDATE；R2-02 才收紧列权限）。
  await client.query('UPDATE asset_version SET content_digest=$1 WHERE id=$2', [
    `sha256:${'d'.repeat(64)}`, 'skill.legacy.alpha@1.0.0',
  ]);

  const drift = await resolveLegacyAssetVersion(client, 'skill.legacy.alpha', '1.0.0');
  assert.equal(drift.resolved, false);
  assert.equal(drift.reason, LEGACY_ASSET_MAP_REASONS.DIGEST_MISMATCH);

  const verify = await verifyLegacyAssetVersionMap(client);
  assert.equal(verify.valid, false);
  assert.deepEqual(verify.issues.map((issue) => [issue.legacyAssetId, issue.reason]), [
    ['skill.legacy.alpha', LEGACY_ASSET_MAP_REASONS.DIGEST_MISMATCH],
  ]);
  assert.equal(verify.issues[0].storedDigest, DIGEST_ALPHA);
  assert.notEqual(verify.issues[0].liveDigest, DIGEST_ALPHA);
});

test('反向：迁移与实现没有全表重写旧 asset（无 UPDATE/DELETE/DROP）', async () => {
  const migration = readFileSync(`${ROOT}db/${V70}`, 'utf8');
  assert.doesNotMatch(migration, /\bDROP\b/i);
  assert.doesNotMatch(migration, /UPDATE\s+asset\b/i);
  assert.doesNotMatch(migration, /DELETE\s+FROM\s+asset\b/i);
  assert.doesNotMatch(migration, /ALTER\s+TABLE\s+asset\b/i);

  const source = readFileSync(`${ROOT}src/legacy-asset-map.ts`, 'utf8');
  assert.doesNotMatch(source, /UPDATE\s+legacy_asset_version_map/i);
  assert.doesNotMatch(source, /DELETE\s+FROM\s+legacy_asset_version_map/i);
  assert.doesNotMatch(source, /UPDATE\s+asset\b/i);
  assert.doesNotMatch(source, /DELETE\s+FROM\s+asset\b/i);
});
