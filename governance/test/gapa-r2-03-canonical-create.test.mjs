// GAPA-R2-03：新的创建只进入 asset_definition / asset_version。
// 旧表行数不增加；响应带权威 ID；兼容开关不得向两表插入两套 ID；
// 权威写失败则回滚，不回落旧 INSERT。GET /assets 自 R2-04 起投影权威行；
// 未映射历史行仍返回，并带 mappingStatus=UNMAPPED。
//
// 默认用一次性 embedded-postgres。Windows 中文用户名下 initdb 会失败，
// 此时设置 GAPA_R2_03_PG_URL 指向一次性 postgres:16 隔离库。不读进程里已有的
// DATABASE_URL，避免连到别的库。不连生产。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { Client, Pool } from 'pg';
import { bootEmbeddedPostgres, embeddedDataDir, freePort } from './embedded-pg-lifecycle.mjs';
import { runMigrations } from '../scripts/migrate-up.mjs';
import { registerAssets } from '../src/assets.ts';
import { insertCanonicalAsset } from '../src/canonical-asset-create.ts';
import { principalAllowed } from '../src/context-service.ts';
import { LEGACY_WRITE_GUARD_MODE_ENV, registerLegacyWriteGuard } from '../src/legacy-write-guard.ts';
import { registerSemantics } from '../src/semantics.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const CREATE_SOURCE = fileURLToPath(new URL('../src/canonical-asset-create.ts', import.meta.url));
const ASSETS_SOURCE = fileURLToPath(new URL('../src/assets.ts', import.meta.url));
const SEMANTICS_SOURCE = fileURLToPath(new URL('../src/semantics.ts', import.meta.url));
const DB = 'mfg_gapa_r2_03';
const USER = 'mfg';
const PASS = 'mfg';

let epg;
let pool;
let admin;
const previousMode = process.env[LEGACY_WRITE_GUARD_MODE_ENV];
const previousDatabaseUrl = process.env.DATABASE_URL;
const previousAuthDisabled = process.env.AUTH_DISABLED;

function countsSql() {
  return `SELECT
      (SELECT count(*)::int FROM asset) AS legacy,
      (SELECT count(*)::int FROM asset_definition) AS definition,
      (SELECT count(*)::int FROM asset_version) AS version,
      (SELECT count(*)::int FROM legacy_asset_version_map) AS map`;
}

async function counts() {
  return (await admin.query(countsSql())).rows[0];
}

function sameCounts(left, right) {
  assert.equal(left.legacy, right.legacy);
  assert.equal(left.definition, right.definition);
  assert.equal(left.version, right.version);
  assert.equal(left.map, right.map);
}

async function buildApp() {
  const app = Fastify({ logger: false });
  registerLegacyWriteGuard(app);
  registerAssets(app, pool);
  registerSemantics(app, pool);
  await app.ready();
  return app;
}

function withoutComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

test('创建源码不再向旧表 INSERT，也不读兼容开关做双写', () => {
  const createSource = withoutComments(readFileSync(CREATE_SOURCE, 'utf8'));
  const assetsSource = withoutComments(readFileSync(ASSETS_SOURCE, 'utf8'));
  const semanticsSource = withoutComments(readFileSync(SEMANTICS_SOURCE, 'utf8'));
  assert.doesNotMatch(createSource, /INSERT\s+INTO\s+asset\s*\(/i);
  assert.doesNotMatch(createSource, /UPDATE\s+asset\s+SET/i);
  assert.doesNotMatch(createSource, /LEGACY_WRITE_GUARD_MODE/);
  assert.doesNotMatch(createSource, /process\.env/);
  assert.doesNotMatch(assetsSource, /INSERT\s+INTO\s+asset\s*\(/i);
  assert.doesNotMatch(semanticsSource, /INSERT\s+INTO\s+asset\s*\(/i);
  assert.match(assetsSource, /UPDATE\s+asset\s+SET/);
});

before(async () => {
  // GET /assets 走 assetTenantScope。本文件核对投影内容，用不受限范围读无租户历史行。
  process.env.AUTH_DISABLED = 'true';
  const externalUrl = process.env.GAPA_R2_03_PG_URL;
  if (externalUrl) {
    admin = new Client({ connectionString: externalUrl });
    await admin.connect();
    process.env.DATABASE_URL = externalUrl;
    pool = new Pool({ connectionString: externalUrl });
  } else {
    const port = await freePort();
    epg = await bootEmbeddedPostgres({
      databaseDir: embeddedDataDir(HERE, 'gapa-r2-03'),
      user: USER,
      password: PASS,
      port,
      persistent: false,
      initdbFlags: ['--locale=C', '--encoding=UTF8'],
    });
    await epg.createDatabase(DB);
    const connectionString = `postgres://${USER}:${PASS}@127.0.0.1:${epg.options.port}/${DB}`;
    process.env.DATABASE_URL = connectionString;
    admin = epg.track(new Client({ connectionString }));
    await admin.connect();
    pool = new Pool({ connectionString });
    epg.track(pool);
  }
  await runMigrations();
  await admin.query(
    `INSERT INTO asset (id, kind, name, version, owner, tags, schema, deps, acl_roles, acl_scopes)
     VALUES ('skill.hist.keep','skill','Historical','1.0.0','u.hist','{}',NULL,'{}','{}','{}')`,
  );
});

after(async () => {
  if (previousMode === undefined) delete process.env[LEGACY_WRITE_GUARD_MODE_ENV];
  else process.env[LEGACY_WRITE_GUARD_MODE_ENV] = previousMode;
  if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = previousDatabaseUrl;
  if (previousAuthDisabled === undefined) delete process.env.AUTH_DISABLED;
  else process.env.AUTH_DISABLED = previousAuthDisabled;
  await pool?.end().catch(() => {});
  await admin?.end().catch(() => {});
  if (epg) await epg.stop();
});

async function post(app, url, payload) {
  const response = await app.inject({ method: 'POST', url, payload });
  return { statusCode: response.statusCode, body: response.body, json: JSON.parse(response.body) };
}

test('一次创建只增加权威行，开关不双写，失败不回落旧表', async () => {
  const seeded = await counts();
  assert.equal(seeded.legacy, 1);

  process.env[LEGACY_WRITE_GUARD_MODE_ENV] = 'warn';
  const app = await buildApp();
  try {
    const created = await post(app, '/assets', {
      id: 'skill.r203.alpha',
      kind: 'skill',
      name: 'Alpha',
      version: '1.2.3',
      owner: 'u.owner',
      tags: ['lab'],
      schema: { name: 'alpha' },
      deps: ['skill.hist.keep'],
      acl: { roles: ['reader'], dataScopes: ['plant'] },
    });
    assert.equal(created.statusCode, 200, created.body);
    const body = created.json;
    assert.equal(body.id, 'skill.r203.alpha');
    assert.equal(body.authoritativeAssetId, 'skill.r203.alpha');
    assert.equal(body.authoritativeVersionId, 'skill.r203.alpha@1.2.3');
    assert.notEqual(body.authoritativeVersionId, body.authoritativeAssetId);
    assert.equal(body.version, '1.2.3');
    assert.equal(body.kind, 'skill');
    assert.equal(body.name, 'Alpha');
    assert.equal(body.owner, 'u.owner');
    assert.equal(body.status, 'active');
    assert.deepEqual(body.tags, ['lab']);
    assert.deepEqual(body.schema, { name: 'alpha' });
    assert.deepEqual(body.deps, ['skill.hist.keep']);
    assert.deepEqual(body.acl_roles, ['reader']);
    assert.deepEqual(body.acl_scopes, ['plant']);
    assert.match(body.contentDigest, /^sha256:[0-9a-f]{64}$/);

    const definition = (await admin.query(
      'SELECT id, current_version, status FROM asset_definition WHERE id=$1',
      [body.authoritativeAssetId],
    )).rows[0];
    const version = (await admin.query(
      'SELECT id, asset_id, version, content_digest, schema, acl FROM asset_version WHERE id=$1',
      [body.authoritativeVersionId],
    )).rows[0];
    assert.equal(definition.current_version, '1.2.3');
    assert.equal(definition.status, 'active');
    assert.equal(version.asset_id, body.authoritativeAssetId);
    assert.equal(version.version, '1.2.3');
    assert.equal(version.content_digest, body.contentDigest);
    assert.deepEqual(version.schema, { name: 'alpha' });
    assert.deepEqual(version.acl.scopes, ['plant']);
    assert.deepEqual(version.acl.dataScopes, ['plant']);
    assert.equal(principalAllowed(version.acl, { roles: ['reader'], scopes: ['warehouse'] }), false);
    assert.equal(principalAllowed(version.acl, { roles: ['reader'], scopes: ['plant'] }), true);
    assert.equal((await admin.query('SELECT count(*)::int AS n FROM asset WHERE id=$1', [body.id])).rows[0].n, 0);
    assert.equal((await admin.query(
      'SELECT count(*)::int AS n FROM asset WHERE id=$1',
      [body.authoritativeVersionId],
    )).rows[0].n, 0);

    const afterWarn = await counts();
    assert.equal(afterWarn.legacy, seeded.legacy);
    assert.equal(afterWarn.definition, seeded.definition + 1);
    assert.equal(afterWarn.version, seeded.version + 1);
    assert.equal(afterWarn.map, seeded.map);

    const historical = await app.inject({ method: 'GET', url: '/assets/skill.hist.keep' });
    assert.equal(historical.statusCode, 200, historical.body);
    const historicalBody = JSON.parse(historical.body);
    assert.equal(historicalBody.id, 'skill.hist.keep');
    assert.equal(historicalBody.name, 'Historical');
    assert.equal(historicalBody.version, '1.0.0');
    assert.equal(historicalBody.mappingStatus, 'UNMAPPED');
    assert.equal(historicalBody.readOnly, true);
    const projectedNew = await app.inject({ method: 'GET', url: '/assets/skill.r203.alpha' });
    assert.equal(projectedNew.statusCode, 200, projectedNew.body);
    const projectedBody = JSON.parse(projectedNew.body);
    assert.equal(projectedBody.id, 'skill.r203.alpha');
    assert.equal(projectedBody.version, '1.2.3');
    assert.equal(projectedBody.contentDigest, body.contentDigest);
    assert.equal(projectedBody.tenantId, 'default');
    assert.equal(projectedBody.mappingStatus, undefined);

    process.env[LEGACY_WRITE_GUARD_MODE_ENV] = 'off';
    const metric = await post(app, '/semantics/metrics', {
      id: 'oee',
      name: 'OEE',
      version: '1.0.0',
      owner: 'u.owner',
    });
    assert.equal(metric.statusCode, 200, metric.body);
    assert.equal(metric.json.id, 'metric.oee');
    assert.equal(metric.json.kind, 'dataProduct');
    assert.equal(metric.json.authoritativeAssetId, 'metric.oee');
    assert.equal(metric.json.authoritativeVersionId, 'metric.oee@1.0.0');
    assert.equal((await admin.query('SELECT count(*)::int AS n FROM asset WHERE id=$1', ['metric.oee'])).rows[0].n, 0);

    const ontology = await post(app, '/semantics/ontologies', {
      id: 'ontology.plant',
      name: 'Plant',
      owner: 'u.owner',
    });
    assert.equal(ontology.statusCode, 200, ontology.body);
    assert.equal(ontology.json.authoritativeAssetId, 'ontology.plant');
    assert.equal(ontology.json.authoritativeVersionId, 'ontology.plant@1.0.0');
    assert.equal(ontology.json.version, '1.0.0');
    assert.equal((await admin.query('SELECT count(*)::int AS n FROM asset WHERE id=$1', ['ontology.plant'])).rows[0].n, 0);

    const afterOff = await counts();
    assert.equal(afterOff.legacy, seeded.legacy);
    assert.equal(afterOff.definition, seeded.definition + 3);
    assert.equal(afterOff.version, seeded.version + 3);
    assert.equal(afterOff.map, seeded.map);

    process.env[LEGACY_WRITE_GUARD_MODE_ENV] = 'enforce';
    const deniedAsset = await post(app, '/assets', {
      id: 'skill.r203.denied',
      kind: 'skill',
      name: 'Denied',
      version: '1.0.0',
      owner: 'u.owner',
    });
    assert.equal(deniedAsset.statusCode, 410, deniedAsset.body);
    assert.equal(deniedAsset.json.error.code, 'LEGACY_WRITE_DISABLED');
    const deniedMetric = await post(app, '/semantics/metrics', { id: 'denied', name: 'Denied', owner: 'u.owner' });
    assert.equal(deniedMetric.statusCode, 410, deniedMetric.body);
    sameCounts(await counts(), afterOff);
    assert.equal((await admin.query(
      'SELECT count(*)::int AS n FROM asset_definition WHERE id IN ($1,$2)',
      ['skill.r203.denied', 'metric.denied'],
    )).rows[0].n, 0);

    process.env[LEGACY_WRITE_GUARD_MODE_ENV] = 'warn';
    const duplicate = await post(app, '/assets', {
      id: 'skill.r203.alpha',
      kind: 'skill',
      name: 'Alpha again',
      version: '1.2.3',
      owner: 'u.owner',
    });
    assert.equal(duplicate.statusCode, 409, duplicate.body);
    assert.equal(duplicate.json.error, 'authoritative_asset_exists');
    assert.equal(duplicate.json.authoritativeVersionId, 'skill.r203.alpha@1.2.3');
    sameCounts(await counts(), afterOff);

    await admin.query(`ALTER TABLE asset_version ADD CONSTRAINT gapa_r2_03_block_version CHECK (version <> '9.9.9')`);
    try {
      const failed = await app.inject({
        method: 'POST',
        url: '/assets',
        payload: {
          id: 'skill.r203.fail',
          kind: 'skill',
          name: 'Fail',
          version: '9.9.9',
          owner: 'u.owner',
        },
      });
      assert.ok(failed.statusCode >= 400, failed.body);
      assert.notEqual(failed.statusCode, 200);
      sameCounts(await counts(), afterOff);
      assert.equal((await admin.query('SELECT count(*)::int AS n FROM asset WHERE id=$1', ['skill.r203.fail'])).rows[0].n, 0);
      assert.equal((await admin.query('SELECT count(*)::int AS n FROM asset_definition WHERE id=$1', ['skill.r203.fail'])).rows[0].n, 0);
      assert.equal((await admin.query(
        `SELECT count(*)::int AS n FROM asset_version WHERE id='skill.r203.fail@9.9.9'`,
      )).rows[0].n, 0);
    } finally {
      await admin.query('ALTER TABLE asset_version DROP CONSTRAINT gapa_r2_03_block_version');
    }

    const roleClient = await pool.connect();
    try {
      await roleClient.query('SET ROLE eaagp_app');
      const bound = {
        query: (text, values) => roleClient.query(text, values),
        release() {},
      };
      const inserted = await insertCanonicalAsset({ async connect() { return bound; } }, {
        id: 'tool.r203.role',
        kind: 'tool',
        name: 'Role insert',
        version: '1.0.0',
        owner: 'u.owner',
        tags: [],
        schema: { name: 'role' },
        deps: [],
        aclRoles: [],
        aclScopes: [],
      });
      assert.equal(inserted.authoritativeAssetId, 'tool.r203.role');
      assert.equal(inserted.authoritativeVersionId, 'tool.r203.role@1.0.0');
    } finally {
      await roleClient.query('RESET ROLE').catch(() => {});
      roleClient.release();
    }
    const afterRole = await counts();
    assert.equal(afterRole.legacy, seeded.legacy);
    assert.equal(afterRole.definition, afterOff.definition + 1);
    assert.equal(afterRole.version, afterOff.version + 1);
    assert.equal((await admin.query('SELECT count(*)::int AS n FROM asset WHERE id=$1', ['tool.r203.role'])).rows[0].n, 0);

    process.env[LEGACY_WRITE_GUARD_MODE_ENV] = 'warn';
    const deprecatedNew = await post(app, '/assets/skill.r203.alpha/deprecate', {});
    assert.equal(deprecatedNew.statusCode, 200, deprecatedNew.body);
    assert.equal(deprecatedNew.json.id, 'skill.r203.alpha');
    assert.equal(deprecatedNew.json.status, 'deprecated');
    assert.equal(deprecatedNew.json.authoritativeAssetId, 'skill.r203.alpha');
    assert.equal(deprecatedNew.json.authoritativeVersionId, 'skill.r203.alpha@1.2.3');
    assert.deepEqual(deprecatedNew.json.acl_scopes, ['plant']);
    assert.equal((await admin.query(
      "SELECT status FROM asset_definition WHERE id='skill.r203.alpha'",
    )).rows[0].status, 'deprecated');
    assert.equal((await admin.query(
      "SELECT content_digest FROM asset_version WHERE id='skill.r203.alpha@1.2.3'",
    )).rows[0].content_digest, body.contentDigest);
    assert.equal((await admin.query(
      'SELECT count(*)::int AS n FROM asset WHERE id=$1',
      ['skill.r203.alpha'],
    )).rows[0].n, 0);

    const deprecatedOld = await post(app, '/assets/skill.hist.keep/deprecate', {});
    assert.equal(deprecatedOld.statusCode, 200, deprecatedOld.body);
    assert.equal(deprecatedOld.json.id, 'skill.hist.keep');
    assert.equal(deprecatedOld.json.status, 'deprecated');
    assert.equal((await admin.query(
      "SELECT status FROM asset WHERE id='skill.hist.keep'",
    )).rows[0].status, 'deprecated');

    const missing = await post(app, '/assets/skill.r203.missing/deprecate', {});
    assert.equal(missing.statusCode, 404, missing.body);
    assert.equal(missing.json.error, 'not_found');

    process.env[LEGACY_WRITE_GUARD_MODE_ENV] = 'enforce';
    const blockedDeprecate = await post(app, '/assets/metric.oee/deprecate', {});
    assert.equal(blockedDeprecate.statusCode, 410, blockedDeprecate.body);
    assert.equal((await admin.query(
      "SELECT status FROM asset_definition WHERE id='metric.oee'",
    )).rows[0].status, 'active');
    const protectedRow = (await admin.query(
      `SELECT schema, content_digest FROM asset_version WHERE id='tool.r203.role@1.0.0'`,
    )).rows[0];
    assert.deepEqual(protectedRow.schema, { name: 'role' });
    assert.match(protectedRow.content_digest, /^sha256:[0-9a-f]{64}$/);
  } finally {
    await app.close();
  }
});
