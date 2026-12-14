// EAAGP-PHASE2-P0 / P0-2：Asset Model V2 迁移验证（真实 PostgreSQL，embedded-postgres，非持久）。
// 覆盖：
//   1) expand-only 新表：asset_type / asset_type_schema / asset_type_evaluator / asset_type_adapter /
//      asset_artifact / asset_permission / asset_lifecycle_event；
//   2) 首批类型种子（Ontology/Tool/Knowledge/Skill）+ 类型 schema 骨架；
//   3) 旧数据兼容回填：asset_type_code 继承、lifecycle_state 按 P0-1 §2.1.2 规则投影，
//      冻结内容 content_digest 不被改写；
//   4) 迁移可重入：v53 连续重复应用两次，种子不重复、投影不被二次改写；
//   5) 有界 JSONB / 唯一键（幂等键、permission 生效行、artifact 内容寻址）约束生效；
//   6) 无第二套 Catalog/Registry 表（P0-1 §5.4 禁止项）。
// 只应用 v53 之前登记的全量迁移 → 插入旧数据夹具 → 应用 v53 → 再重复应用 v53；不写 `.tasks/`、不 commit。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client } from 'pg';
import {
  assertAssetTypeRegistered, getAssetType, listAssetTypes, resolveTypeSchemaVersion,
} from '../src/asset-type-registry.ts';
import { deriveLifecycleState, projectLifecycleState } from '../src/asset-lifecycle.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_p02_asset_v2_migration_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = join(HERE, `../.pgdata-test-p02-asset-v2-${process.pid}`);
const V53 = 'migration-v53-phase2-asset-v2.sql';

let epg;
let client;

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

async function counts(db) {
  const one = async (sql) => (await db.query(sql)).rows[0].n;
  return {
    types: await one('SELECT count(*)::int AS n FROM asset_type'),
    schemas: await one('SELECT count(*)::int AS n FROM asset_type_schema'),
    evaluators: await one('SELECT count(*)::int AS n FROM asset_type_evaluator'),
    adapters: await one('SELECT count(*)::int AS n FROM asset_type_adapter'),
  };
}

async function lifecycleStates(db) {
  const rows = (await db.query('SELECT id, lifecycle_state, asset_type_code, content_digest FROM asset_version ORDER BY id')).rows;
  return rows.map((row) => ({ id: row.id, state: row.lifecycle_state, type: row.asset_type_code, digest: row.content_digest }));
}

async function rejectsWith(db, sql, values, pattern) {
  await assert.rejects(() => db.query(sql, values), (error) => pattern.test(String(error?.message ?? '')), `expected rejection for: ${sql}`);
}

before(async () => {
  const port = await freePort();
  epg = new EmbeddedPostgres({ databaseDir: PG_DIR, user: USER, password: PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);
  client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  await client.connect();

  const { migrations } = await import('../db/migrations.mjs');
  const v53Index = migrations.indexOf(V53);
  assert.ok(v53Index > 0, 'P0-2 migration must be registered in db/migrations.mjs');
  // v53 之后登记的迁移（P1 v58–v63）依赖 v53 建立的 asset_type* 表，不能先于 v53 应用；
  // 其中 v58/v63 还会写入 asset_type_schema 行，干扰本测试对 P0 种子/骨架计数的断言。
  // 本测试只验证 v53，因此只应用 v53 之前登记的全量迁移（模拟生产存量库），
  // v58–v63 的注册/回填由 p1-tool-asset-v2.test.mjs 等专项测试按 migrations.mjs 顺序覆盖。
  // 1. 先应用 P0-2 之前的迁移。
  await applyFiles(client, migrations.slice(0, v53Index));

  // 2. 旧数据夹具（迁移前形态：只有 kind/eval_status/status，没有 lifecycle_state）。
  await client.query(`INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, current_version)
    VALUES
      ('asset.v2.a','Skill','P02 A','u.owner-a','tenant-a','active','skill','2.0.0'),
      ('asset.v2.b','Tool','P02 B','u.owner-a','tenant-a','draft','tool',NULL),
      ('asset.v2.c','Ontology','P02 C','u.owner-c','tenant-c','deprecated','ontology','1.0.0')`);
  await client.query(`INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, status)
    VALUES
      ('asset.v2.a@1.0.0','asset.v2.a','1.0.0','sha256:${'a'.repeat(64)}','{"name":"a1"}','[]','{}','passed','u.owner-a','ACTIVE'),
      ('asset.v2.a@2.0.0','asset.v2.a','2.0.0','sha256:${'b'.repeat(64)}','{"name":"a2"}','[]','{}','passed','u.owner-a','ACTIVE'),
      ('asset.v2.b@1.0.0','asset.v2.b','1.0.0','sha256:${'c'.repeat(64)}','{"name":"b1"}','[]','{}','unevaluated','u.owner-a','ACTIVE'),
      ('asset.v2.c@1.0.0','asset.v2.c','1.0.0','sha256:${'d'.repeat(64)}','{"name":"c1"}','[]','{}','passed','u.owner-c','DEPRECATED')`);

  // 3. 应用 P0-2 迁移（第一次）。
  await applyFiles(client, [V53]);
});

after(async () => {
  await client?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
});

test('P0-2 迁移：expand-only 新表与首批类型种子齐备', async () => {
  const tables = (await client.query(
    `SELECT table_name FROM information_schema.tables
      WHERE table_schema='public'
        AND table_name IN ('asset_type','asset_type_schema','asset_type_evaluator','asset_type_adapter',
                           'asset_artifact','asset_permission','asset_lifecycle_event')
      ORDER BY table_name`,
  )).rows.map((row) => row.table_name);
  assert.deepEqual(tables, [
    'asset_artifact', 'asset_lifecycle_event', 'asset_permission',
    'asset_type', 'asset_type_adapter', 'asset_type_evaluator', 'asset_type_schema',
  ]);

  const seeded = (await client.query('SELECT code, schema_version, status FROM asset_type ORDER BY code')).rows;
  assert.deepEqual(seeded.map((row) => row.code), ['knowledge', 'ontology', 'skill', 'tool']);
  assert.deepEqual(seeded.map((row) => row.schema_version), [
    'eaagp.knowledge/v1', 'eaagp.ontology/v1', 'eaagp.skill/v1', 'eaagp.tool/v1',
  ]);
  assert.ok(seeded.every((row) => row.status === 'active'));

  const schema = (await client.query("SELECT json_schema FROM asset_type_schema WHERE asset_type_code='ontology' AND schema_version='eaagp.ontology/v1'")).rows[0];
  assert.equal(schema.json_schema['x-p02-skeleton'], true);
  assert.ok(schema.json_schema.required.includes('apiVersion'));

  const evaluators = (await client.query("SELECT evaluator_id FROM asset_type_evaluator WHERE asset_type_code='ontology' ORDER BY evaluator_id")).rows;
  assert.deepEqual(evaluators.map((row) => row.evaluator_id), ['ontology.dependency', 'ontology.schema', 'ontology.semantic']);
  const adapters = (await client.query("SELECT adapter_id FROM asset_type_adapter WHERE asset_type_code='tool' ORDER BY adapter_id")).rows;
  assert.deepEqual(adapters.map((row) => row.adapter_id), ['tool-connector', 'tool-gateway']);
});

test('P0-2 迁移：旧数据回填（asset_type_code 继承 + lifecycle_state 投影）且不改写冻结内容', async () => {
  const definitions = (await client.query('SELECT id, asset_type_code FROM asset_definition ORDER BY id')).rows;
  assert.deepEqual(definitions.map((row) => [row.id, row.asset_type_code]), [
    ['asset.v2.a', 'skill'], ['asset.v2.b', 'tool'], ['asset.v2.c', 'ontology'],
  ]);

  const states = await lifecycleStates(client);
  assert.deepEqual(states.map((row) => [row.id, row.state, row.type]), [
    ['asset.v2.a@1.0.0', 'EVALUATED', 'skill'],
    ['asset.v2.a@2.0.0', 'PUBLISHED', 'skill'],
    ['asset.v2.b@1.0.0', 'FROZEN', 'tool'],
    ['asset.v2.c@1.0.0', 'DEPRECATED', 'ontology'],
  ]);
  // 冻结内容与 content_digest 原样保留（expand-only 不得改写历史）。
  assert.deepEqual(states.map((row) => row.digest), [
    `sha256:${'a'.repeat(64)}`, `sha256:${'b'.repeat(64)}`, `sha256:${'c'.repeat(64)}`, `sha256:${'d'.repeat(64)}`,
  ]);
  const legacy = (await client.query('SELECT schema, status, lifecycle_state_at FROM asset_version ORDER BY id')).rows;
  assert.deepEqual(legacy.map((row) => row.schema), [{ name: 'a1' }, { name: 'a2' }, { name: 'b1' }, { name: 'c1' }]);
  assert.deepEqual(legacy.map((row) => row.status), ['ACTIVE', 'ACTIVE', 'ACTIVE', 'DEPRECATED']);
  assert.ok(legacy.every((row) => row.lifecycle_state_at));
});

test('P0-2 迁移：重复应用两次幂等（种子不重复、投影不被二次改写、旧 status 不新增生命周期值）', async () => {
  const beforeCounts = await counts(client);
  const beforeStates = await lifecycleStates(client);
  await applyFiles(client, [V53]);
  await applyFiles(client, [V53]);
  assert.deepEqual(await counts(client), beforeCounts);
  assert.deepEqual(await lifecycleStates(client), beforeStates);
  const statuses = (await client.query('SELECT DISTINCT status FROM asset_version ORDER BY status')).rows.map((row) => row.status);
  assert.deepEqual(statuses, ['ACTIVE', 'DEPRECATED'], 'lifecycle vocabulary must never leak into asset_version.status');
  assert.equal(beforeCounts.types, 4);
  assert.equal(beforeCounts.schemas, 4);
  assert.equal(beforeCounts.evaluators, 14);
  assert.equal(beforeCounts.adapters, 6);
});

test('P0-2 有界 JSONB / 内容寻址唯一键 / 必填位置约束生效', async () => {
  await client.query(`INSERT INTO asset_artifact (artifact_id, asset_version_id, tenant_id, kind, media_type, digest, size_bytes, uri, meta)
    VALUES ('art.v2.ok','asset.v2.a@2.0.0','tenant-a','COMPILED','application/json','sha256:${'e'.repeat(64)}',12,'s3://artifacts/a2.json','{"compilerVersion":"0.0.0"}')`);
  // 同一版本/kind/digest 只允许一条（内容寻址）。
  await rejectsWith(client, `INSERT INTO asset_artifact (artifact_id, asset_version_id, tenant_id, kind, digest, uri)
    VALUES ('art.v2.dup','asset.v2.a@2.0.0','tenant-a','COMPILED','sha256:${'e'.repeat(64)}','s3://artifacts/a2-duplicate.json')`, [], /idx_asset_artifact_version_kind_digest|duplicate key/);
  // meta 有界（<=16 KiB）。
  await rejectsWith(client,
    "INSERT INTO asset_artifact (artifact_id, asset_version_id, tenant_id, kind, digest, uri, meta) VALUES ('art.v2.meta','asset.v2.a@2.0.0','tenant-a','EVAL_REPORT','sha256:x','s3://x',$1::jsonb)",
    [JSON.stringify({ padding: 'x'.repeat(20000) })], /asset_artifact_meta_bounded/);
  // uri 与 inline_json 必须二选一存在。
  await rejectsWith(client,
    "INSERT INTO asset_artifact (artifact_id, asset_version_id, tenant_id, kind, digest) VALUES ('art.v2.none','asset.v2.a@2.0.0','tenant-a','EVAL_REPORT','sha256:y')",
    [], /asset_artifact_location_present/);
});

test('P0-2 唯一键：permission 生效行唯一（撤销后可重授）与 lifecycle 幂等键唯一', async () => {
  await client.query(`INSERT INTO asset_permission (id, asset_id, tenant_id, subject_kind, subject, permission, effect, granted_by)
    VALUES ('perm.v2.a','asset.v2.a','tenant-a','user','u.member-a','MAINTAIN','ALLOW','u.owner-a')`);
  await rejectsWith(client, `INSERT INTO asset_permission (id, asset_id, tenant_id, subject_kind, subject, permission, effect)
    VALUES ('perm.v2.b','asset.v2.a','tenant-a','user','u.member-a','MAINTAIN','ALLOW')`, [], /idx_asset_permission_asset_level|duplicate key/);
  await client.query("UPDATE asset_permission SET revoked_at=now(), revoked_by='u.owner-a' WHERE id='perm.v2.a'");
  await client.query(`INSERT INTO asset_permission (id, asset_id, tenant_id, subject_kind, subject, permission, effect, granted_by)
    VALUES ('perm.v2.c','asset.v2.a','tenant-a','user','u.member-a','EDIT','ALLOW','u.owner-a')`);

  await client.query(`INSERT INTO asset_lifecycle_event
      (event_id, idempotency_key, tenant_id, asset_id, asset_version_id, event_type, from_state, to_state, actor_type, actor)
    VALUES ('ale.v2.a','k:asset.v2.a@2.0.0:PUBLISHED','tenant-a','asset.v2.a','asset.v2.a@2.0.0','ASSET_VERSION_PUBLISHED','EVALUATED','PUBLISHED','human','u.owner-a')`);
  await rejectsWith(client, `INSERT INTO asset_lifecycle_event
      (event_id, idempotency_key, tenant_id, asset_id, asset_version_id, event_type, to_state)
    VALUES ('ale.v2.b','k:asset.v2.a@2.0.0:PUBLISHED','tenant-a','asset.v2.a','asset.v2.a@2.0.0','ASSET_VERSION_PUBLISHED','PUBLISHED')`,
  [], /asset_lifecycle_event_idempotency_key_key|duplicate key/);
  await rejectsWith(client, `INSERT INTO asset_lifecycle_event
      (event_id, idempotency_key, tenant_id, asset_id, asset_version_id, event_type, to_state)
    VALUES ('ale.v2.c','k:retired','tenant-a','asset.v2.a','asset.v2.a@2.0.0','ASSET_VERSION_RETIRED','RETIRED')`,
  [], /to_state|check constraint/);
});

test('P0-2 Registry 服务：列表/详情/fail-closed 断言/schemaVersion 解析', async () => {
  const items = await listAssetTypes(client);
  assert.equal(items.length, 4);
  assert.ok(items.every((item) => item.schemaVersions.length === 1));
  assert.ok(items.every((item) => item.jsonSchema === undefined), 'list view must stay bounded (no jsonSchema)');

  const ontology = await getAssetType(client, 'ontology');
  assert.equal(ontology.displayName, 'Ontology');
  assert.equal(ontology.schemas.length, 1);
  assert.equal(ontology.schemas[0].validatorId, 'asset-type-structural-skeleton/v1');
  assert.ok(Array.isArray(ontology.schemas[0].jsonSchema.required));

  const skill = await assertAssetTypeRegistered(client, 'skill');
  assert.equal(skill.code, 'skill');
  await assert.rejects(() => assertAssetTypeRegistered(client, 'unknown-type'), (error) => error.code === 'ASSET_TYPE_NOT_FOUND');

  const resolved = await resolveTypeSchemaVersion(client, 'ontology', 'eaagp.ontology/v1');
  assert.equal(resolved.schemaVersion, 'eaagp.ontology/v1');
  await assert.rejects(() => resolveTypeSchemaVersion(client, 'ontology', 'eaagp.ontology/v9'), (error) => error.code === 'ASSET_TYPE_SCHEMA_VERSION_UNKNOWN');
  await assert.rejects(() => resolveTypeSchemaVersion(client, 'ontology', 'latest'), (error) => error.code === 'ASSET_TYPE_SCHEMA_VERSION_INVALID');
});

test('P0-2 无第二套 Catalog/Registry：不存在并行资产/Listing 表', async () => {
  const forbidden = (await client.query(
    `SELECT table_name FROM information_schema.tables
      WHERE table_schema='public'
        AND (table_name LIKE '%\\_v2' ESCAPE '\\' OR table_name LIKE 'asset_catalog%' OR table_name LIKE 'asset_registry%'
             OR table_name LIKE 'market_listing\\_v2%' ESCAPE '\\' OR table_name LIKE 'asset_type\\_v2%' ESCAPE '\\')
      ORDER BY table_name`,
  )).rows.map((row) => row.table_name);
  assert.deepEqual(forbidden, []);
});

test('P0-2 纯函数：事件回放与兼容投影推导与迁移回填口径一致', async () => {
  assert.equal(projectLifecycleState([]), null);
  assert.equal(projectLifecycleState([
    { to_state: 'FROZEN' }, { to_state: 'EVALUATED' }, { to_state: 'PUBLISHED' },
  ]), 'PUBLISHED');
  assert.equal(projectLifecycleState([{ toState: 'EVALUATED' }, { toState: 'APPROVED' }]), 'APPROVED');

  assert.deepEqual(deriveLifecycleState({ lifecycle_state: 'EVALUATED' }, {}), { state: 'EVALUATED', source: 'PROJECTION' });
  assert.deepEqual(deriveLifecycleState({ status: 'DEPRECATED', eval_status: 'passed' }, { status: 'active' }), { state: 'DEPRECATED', source: 'DERIVED' });
  assert.deepEqual(deriveLifecycleState({ version: '2.0.0', eval_status: 'passed' }, { status: 'active', current_version: '2.0.0' }), { state: 'PUBLISHED', source: 'DERIVED' });
  assert.deepEqual(deriveLifecycleState({ version: '1.0.0', eval_status: 'passed' }, { status: 'active', current_version: '2.0.0' }), { state: 'EVALUATED', source: 'DERIVED' });
  assert.deepEqual(deriveLifecycleState({ version: '1.0.0', eval_status: 'unevaluated' }, { status: 'draft' }), { state: 'FROZEN', source: 'DERIVED' });
});
