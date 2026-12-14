// GAPA-R2-04：GET /assets 改为权威投影。
// 已映射对象的 ID、版本、Digest、租户与权威 GET 一致。
// 未映射历史行仍只读返回并带 mappingStatus=UNMAPPED。
// 投影路径不 POST 新事实。未映射行不能被发布。
// 不删除旧表，不写退出日期。
//
// 默认用一次性 embedded-postgres。Windows 中文用户名下 initdb 会失败，
// 此时设置 GAPA_R2_04_PG_URL 指向一次性 postgres:16 隔离库。不读进程里已有的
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
import { registerAssetIdentityRoutes } from '../src/assets/routes.ts';
import { registerAssets } from '../src/assets.ts';
import { insertCanonicalAsset } from '../src/canonical-asset-create.ts';
import { LEGACY_ASSET_MAP_REASONS, resolveLegacyAssetVersion } from '../src/legacy-asset-map.ts';
import { LEGACY_WRITE_GUARD_MODE_ENV, registerLegacyWriteGuard } from '../src/legacy-write-guard.ts';
import { registerV1 } from '../src/v1.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const READ_SOURCE = fileURLToPath(new URL('../src/legacy-asset-read.ts', import.meta.url));
const ASSETS_SOURCE = fileURLToPath(new URL('../src/assets.ts', import.meta.url));
const DB = 'mfg_gapa_r2_04';
const USER = 'mfg';
const PASS = 'mfg';
const TENANT = 'lab-r204';

let epg;
let pool;
let admin;
const previousMode = process.env[LEGACY_WRITE_GUARD_MODE_ENV];
const previousDatabaseUrl = process.env.DATABASE_URL;
const previousAuthDisabled = process.env.AUTH_DISABLED;

function withoutComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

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
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string' && raw) req.auth = JSON.parse(raw);
  });
  registerLegacyWriteGuard(app);
  registerAssets(app, pool);
  registerV1(app, pool);
  registerAssetIdentityRoutes(app, pool);
  await app.ready();
  return app;
}

function assertSameIdentity(projected, assetDetail, versionDetail) {
  assert.equal(projected.id, assetDetail.id);
  assert.equal(projected.authoritativeAssetId, assetDetail.id);
  assert.equal(projected.authoritativeVersionId, versionDetail.id);
  assert.equal(projected.version, versionDetail.version);
  assert.equal(projected.contentDigest, versionDetail.contentDigest);
  assert.equal(projected.content_digest, versionDetail.contentDigest);
  assert.equal(projected.tenantId, versionDetail.tenantId);
  assert.equal(projected.tenant_id, assetDetail.tenant_id);
  assert.equal(projected.tenantId, assetDetail.tenant_id);
  assert.equal(projected.mappingStatus, undefined);
  assert.equal(projected.readOnly, undefined);
}

test('投影源码只读，不写删除日期，GET 不再直接读旧表', () => {
  const readSource = withoutComments(readFileSync(READ_SOURCE, 'utf8'));
  const assetsSource = withoutComments(readFileSync(ASSETS_SOURCE, 'utf8'));
  assert.doesNotMatch(readSource, /\b(INSERT|UPDATE|DELETE|DROP)\b/i);
  assert.doesNotMatch(readSource, /deleted_at|exit_date|retired_at/i);
  assert.match(readSource, /string_to_array\(\$\{column\}, '\.'\)::int\[\] DESC/);
  assert.match(readSource, /semverDesc\('legacy_version'\)/);
  assert.match(readSource, /semverDesc\('a\.version'\)/);
  assert.doesNotMatch(readSource, /ORDER BY legacy_version\s/);
  assert.doesNotMatch(readSource, /ORDER BY a\.version DESC/);
  assert.doesNotMatch(assetsSource, /\bFROM\s+asset\b/i);
  assert.doesNotMatch(assetsSource, /INSERT\s+INTO\s+asset\s*\(/i);
  assert.match(assetsSource, /listLegacyAssetProjection/);
  assert.match(assetsSource, /getLegacyAssetProjection/);
});

before(async () => {
  process.env.AUTH_DISABLED = 'true';
  process.env[LEGACY_WRITE_GUARD_MODE_ENV] = 'warn';
  const externalUrl = process.env.GAPA_R2_04_PG_URL;
  if (externalUrl) {
    admin = new Client({ connectionString: externalUrl });
    await admin.connect();
    process.env.DATABASE_URL = externalUrl;
    pool = new Pool({ connectionString: externalUrl });
  } else {
    const port = await freePort();
    epg = await bootEmbeddedPostgres({
      databaseDir: embeddedDataDir(HERE, 'gapa-r2-04'),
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

test('已映射对象与权威 GET 一致，未映射行只读且不能发布，投影不写出新事实', async () => {
  const created = await insertCanonicalAsset(pool, {
    id: 'skill.r204.mapped',
    kind: 'skill',
    name: 'Mapped canonical',
    version: '2.0.0',
    owner: 'u.owner',
    tags: ['lab'],
    schema: { name: 'mapped' },
    deps: [],
    aclRoles: ['reader'],
    aclScopes: ['plant'],
  });
  await admin.query('UPDATE asset_definition SET tenant_id=$2 WHERE id=$1', [created.id, TENANT]);
  await admin.query(
    `INSERT INTO asset (id, kind, name, version, owner, tags, schema, deps, acl_roles, acl_scopes)
     VALUES ('skill.r204.legacy','skill','Stale legacy name','2.0.0','u.old','{}',NULL,'{}','{}','{}')`,
  );
  await admin.query(
    `INSERT INTO legacy_asset_version_map
       (legacy_asset_id, legacy_version, legacy_kind, authoritative_asset_id,
        authoritative_version_id, content_digest, mapping_status, mapping_revision, mapped_by)
     VALUES ($1,'2.0.0','skill',$2,$3,$4,'MAPPED',1,'gapa-r2-04-test')`,
    ['skill.r204.legacy', created.id, created.authoritativeVersionId, created.contentDigest],
  );
  await admin.query(
    `INSERT INTO asset (id, kind, name, version, owner, tags, schema, deps, acl_roles, acl_scopes)
     VALUES ('skill.r204.unmap','skill','Unmapped history','1.0.0','u.old','{}',NULL,'{}','{}','{}')`,
  );
  await admin.query(
    `INSERT INTO legacy_asset_version_map
       (legacy_asset_id, legacy_version, legacy_kind, authoritative_asset_id,
        authoritative_version_id, content_digest, mapping_status, mapping_revision, notes)
     VALUES ('skill.r204.unmap','1.0.0','skill',NULL,NULL,NULL,'UNMAPPED',1,'AUTHORITATIVE_VERSION_MISSING')`,
  );
  await admin.query(
    `INSERT INTO asset (id, kind, name, version, owner, tags, schema, deps, acl_roles, acl_scopes)
     VALUES ('skill.r204.nomap','skill','Never mapped','1.0.0','u.old','{}',NULL,'{}','{}','{}')`,
  );

  const seeded = await counts();
  const app = await buildApp();
  try {
    const listResponse = await app.inject({ method: 'GET', url: '/assets' });
    assert.equal(listResponse.statusCode, 200, listResponse.body);
    const list = JSON.parse(listResponse.body);
    assert.ok(Array.isArray(list));
    const listed = list.find((row) => row.id === created.id);
    assert.ok(listed, list.map((row) => row.id).join(','));
    assert.equal(list.some((row) => row.id === 'skill.r204.legacy'), false);

    const byLegacy = await app.inject({ method: 'GET', url: '/assets/skill.r204.legacy' });
    assert.equal(byLegacy.statusCode, 200, byLegacy.body);
    const legacyProjection = JSON.parse(byLegacy.body);
    const byAuthoritative = await app.inject({ method: 'GET', url: '/assets/skill.r204.mapped' });
    assert.equal(byAuthoritative.statusCode, 200, byAuthoritative.body);
    const authoritativeProjection = JSON.parse(byAuthoritative.body);
    const byVersion = await app.inject({ method: 'GET', url: '/assets/skill.r204.mapped?version=2.0.0' });
    assert.equal(byVersion.statusCode, 200, byVersion.body);

    const assetDetail = await app.inject({ method: 'GET', url: '/api/v1/assets/skill.r204.mapped' });
    assert.equal(assetDetail.statusCode, 200, assetDetail.body);
    const assetBody = JSON.parse(assetDetail.body);
    const versionDetail = await app.inject({
      method: 'GET',
      url: `/api/v1/asset-versions/${encodeURIComponent(created.authoritativeVersionId)}`,
    });
    assert.equal(versionDetail.statusCode, 200, versionDetail.body);
    const versionBody = JSON.parse(versionDetail.body);

    assertSameIdentity(listed, assetBody, versionBody);
    assertSameIdentity(legacyProjection, assetBody, versionBody);
    assertSameIdentity(authoritativeProjection, assetBody, versionBody);
    assertSameIdentity(JSON.parse(byVersion.body), assetBody, versionBody);
    assert.equal(legacyProjection.name, 'Mapped canonical');
    assert.equal(legacyProjection.version, '2.0.0');
    assert.equal(legacyProjection.contentDigest, created.contentDigest);
    assert.equal(versionBody.contentDigest, created.contentDigest);
    assert.equal(versionBody.tenantId, TENANT);
    assert.equal(assetBody.tenant_id, TENANT);
    assert.equal(assetBody.id, created.id);

    const wrongVersion = await app.inject({ method: 'GET', url: '/assets/skill.r204.mapped?version=9.9.9' });
    assert.equal(wrongVersion.statusCode, 404);

    const skillList = JSON.parse((await app.inject({ method: 'GET', url: '/assets?kind=skill' })).body);
    assert.equal(skillList.some((row) => row.id === created.id), true);
    const toolList = JSON.parse((await app.inject({ method: 'GET', url: '/assets?kind=tool' })).body);
    assert.equal(toolList.some((row) => row.id === 'skill.r204.unmap'), false);

    function assertUnmapped(row, id, name) {
      assert.equal(row.id, id);
      assert.equal(row.name, name);
      assert.equal(row.version, '1.0.0');
      assert.equal(row.mappingStatus, 'UNMAPPED');
      assert.equal(row.readOnly, true);
      assert.equal(row.contentDigest, null);
      assert.equal(row.tenantId, null);
      assert.equal(row.authoritativeAssetId, null);
      assert.equal(row.authoritativeVersionId, null);
    }

    for (const sample of [
      ['skill.r204.unmap', 'Unmapped history'],
      ['skill.r204.nomap', 'Never mapped'],
    ]) {
      const [id, name] = sample;
      const fromList = list.find((row) => row.id === id);
      assert.ok(fromList);
      assertUnmapped(fromList, id, name);
      const detail = await app.inject({ method: 'GET', url: `/assets/${id}` });
      assert.equal(detail.statusCode, 200, detail.body);
      assertUnmapped(JSON.parse(detail.body), id, name);
    }

    sameCounts(await counts(), seeded);

    const posted = await app.inject({
      method: 'POST',
      url: '/assets',
      payload: {
        id: 'skill.r204.posted',
        kind: 'skill',
        name: 'Posted',
        version: '1.0.0',
        owner: 'u.owner',
        schema: { name: 'posted' },
        deps: [],
        acl: { roles: ['reader'], dataScopes: ['plant'] },
      },
    });
    assert.equal(posted.statusCode, 200, posted.body);
    const postedBody = JSON.parse(posted.body);
    const afterPost = await counts();
    assert.equal(afterPost.legacy, seeded.legacy);
    assert.equal(afterPost.map, seeded.map);
    assert.equal(afterPost.definition, seeded.definition + 1);
    assert.equal(afterPost.version, seeded.version + 1);
    assert.equal((await admin.query('SELECT count(*)::int AS n FROM asset WHERE id=$1', ['skill.r204.posted'])).rows[0].n, 0);

    const postedProjection = JSON.parse((await app.inject({ method: 'GET', url: '/assets/skill.r204.posted' })).body);
    const postedAsset = JSON.parse((await app.inject({ method: 'GET', url: '/api/v1/assets/skill.r204.posted' })).body);
    const postedVersion = JSON.parse((await app.inject({
      method: 'GET',
      url: `/api/v1/asset-versions/${encodeURIComponent(postedBody.authoritativeVersionId)}`,
    })).body);
    assertSameIdentity(postedProjection, postedAsset, postedVersion);
    assert.equal(postedProjection.contentDigest, postedBody.contentDigest);
    sameCounts(await counts(), afterPost);

    const mappedResolution = await resolveLegacyAssetVersion(pool, 'skill.r204.legacy', '2.0.0');
    assert.equal(mappedResolution.resolved, true);
    assert.equal(mappedResolution.authoritativeAssetId, created.id);
    assert.equal(mappedResolution.contentDigest, created.contentDigest);
    const legacyPublish = await app.inject({
      method: 'POST',
      url: '/api/v1/assets/skill.r204.legacy/versions/2.0.0/publish',
      payload: {},
    });
    assert.equal(legacyPublish.statusCode, 404, legacyPublish.body);
    assert.equal(JSON.parse(legacyPublish.body).error.code, 'VERSION_NOT_FOUND');
    assert.equal((await admin.query(
      'SELECT count(*)::int AS n FROM asset_version WHERE asset_id=$1',
      ['skill.r204.legacy'],
    )).rows[0].n, 0);

    const publishTargets = [
      ['skill.r204.unmap', '1.0.0', LEGACY_ASSET_MAP_REASONS.UNMAPPED],
      ['skill.r204.nomap', '1.0.0', LEGACY_ASSET_MAP_REASONS.NOT_MAPPED],
    ];
    for (const [id, version, reason] of publishTargets) {
      const resolution = await resolveLegacyAssetVersion(pool, id, version);
      assert.equal(resolution.resolved, false);
      assert.equal(resolution.reason, reason);
      const published = await app.inject({
        method: 'POST',
        url: `/api/v1/assets/${encodeURIComponent(id)}/versions/${encodeURIComponent(version)}/publish`,
        payload: {},
      });
      assert.equal(published.statusCode, 404, published.body);
      assert.equal(JSON.parse(published.body).error.code, 'VERSION_NOT_FOUND');
      assert.equal((await admin.query(
        'SELECT count(*)::int AS n FROM asset_version WHERE asset_id=$1 AND version=$2',
        [id, version],
      )).rows[0].n, 0);
    }
    sameCounts(await counts(), afterPost);

    const older = await insertCanonicalAsset(pool, {
      id: 'skill.r204.multi',
      kind: 'skill',
      name: 'Older',
      version: '1.0.0',
      owner: 'u.owner',
      tags: [],
      schema: { name: 'older' },
      deps: [],
      aclRoles: [],
      aclScopes: [],
    });
    const newerDigest = 'sha256:' + 'b'.repeat(64);
    await admin.query(
      `INSERT INTO asset_version
         (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, source)
       VALUES ($1,$2,'2.0.0',$3,'{"name":"newer"}'::jsonb,'[]'::jsonb,'{}'::jsonb,'unevaluated','u.owner','{}'::jsonb)`,
      ['skill.r204.multi@2.0.0', older.id, newerDigest],
    );
    await admin.query(
      `INSERT INTO legacy_asset_version_map
         (legacy_asset_id, legacy_version, legacy_kind, authoritative_asset_id,
          authoritative_version_id, content_digest, mapping_status, mapping_revision)
       VALUES
         ('skill.r204.multi.id','1.0.0','skill',$1,$2,$3,'MAPPED',1),
         ('skill.r204.multi.id','2.0.0','skill',$1,'skill.r204.multi@2.0.0',$4,'MAPPED',1)`,
      [older.id, older.authoritativeVersionId, older.contentDigest, newerDigest],
    );
    const latest = JSON.parse((await app.inject({ method: 'GET', url: '/assets/skill.r204.multi.id' })).body);
    assert.equal(latest.version, '2.0.0');
    assert.equal(latest.contentDigest, newerDigest);
    assert.equal(latest.id, older.id);
    const pinned = JSON.parse((await app.inject({ method: 'GET', url: '/assets/skill.r204.multi.id?version=1.0.0' })).body);
    assert.equal(pinned.version, '1.0.0');
    assert.equal(pinned.contentDigest, older.contentDigest);

    await insertCanonicalAsset(pool, {
      id: 'skill.r204.same',
      kind: 'skill',
      name: 'Canonical same',
      version: '3.0.0',
      owner: 'u.owner',
      tags: [],
      schema: null,
      deps: [],
      aclRoles: [],
      aclScopes: [],
    });
    await admin.query(
      `INSERT INTO asset (id, kind, name, version, owner, tags, schema, deps, acl_roles, acl_scopes)
       VALUES ('skill.r204.same','skill','Stale same','1.0.0','u.old','{}',NULL,'{}','{}','{}')`,
    );
    const sameList = JSON.parse((await app.inject({ method: 'GET', url: '/assets' })).body)
      .filter((row) => row.id === 'skill.r204.same');
    assert.equal(sameList.length, 1);
    assert.equal(sameList[0].name, 'Canonical same');
    assert.equal(sameList[0].version, '3.0.0');
    assert.equal(sameList[0].mappingStatus, undefined);

    await admin.query(
      `INSERT INTO asset (id, kind, name, version, owner, tags, schema, deps, acl_roles, acl_scopes)
       VALUES ('skill.r204.dangling','skill','Dangling history','1.0.0','u.old','{}',NULL,'{}','{}','{}')`,
    );
    await admin.query(
      `INSERT INTO legacy_asset_version_map
         (legacy_asset_id, legacy_version, legacy_kind, authoritative_asset_id,
          authoritative_version_id, content_digest, mapping_status, mapping_revision)
       VALUES ('skill.r204.dangling','1.0.0','skill','missing.asset','missing.asset@1.0.0',$1,'MAPPED',1)`,
      ['sha256:' + 'c'.repeat(64)],
    );
    const danglingList = JSON.parse((await app.inject({ method: 'GET', url: '/assets' })).body)
      .find((row) => row.id === 'skill.r204.dangling');
    assert.ok(danglingList);
    assert.equal(danglingList.mappingStatus, 'MAPPED_TARGET_MISSING');
    assert.equal(danglingList.readOnly, true);
    assert.equal(danglingList.name, 'Dangling history');
    assert.equal(danglingList.contentDigest, null);
    assert.equal(danglingList.authoritativeVersionId, null);
    const dangling = JSON.parse((await app.inject({ method: 'GET', url: '/assets/skill.r204.dangling' })).body);
    assert.equal(dangling.mappingStatus, 'MAPPED_TARGET_MISSING');
    assert.equal(dangling.readOnly, true);
    const danglingPublish = await app.inject({
      method: 'POST',
      url: '/api/v1/assets/skill.r204.dangling/versions/1.0.0/publish',
      payload: {},
    });
    assert.equal(danglingPublish.statusCode, 404, danglingPublish.body);

    const secretName = 'tenant-b-secret-name';
    const owned = await insertCanonicalAsset(pool, {
      id: 'skill.r204.owned',
      kind: 'skill',
      name: 'Owned by A',
      version: '1.0.0',
      owner: 'u.a',
      tags: [],
      schema: { name: 'owned' },
      deps: [],
      aclRoles: [],
      aclScopes: [],
    });
    const secret = await insertCanonicalAsset(pool, {
      id: 'skill.r204.secret',
      kind: 'skill',
      name: secretName,
      version: '1.0.0',
      owner: 'u.b',
      tags: [],
      schema: { name: 'secret' },
      deps: [],
      aclRoles: [],
      aclScopes: [],
    });
    await admin.query('UPDATE asset_definition SET tenant_id=$2 WHERE id=$1', [owned.id, 'tenant-a']);
    await admin.query('UPDATE asset_definition SET tenant_id=$2 WHERE id=$1', [secret.id, 'tenant-b']);
    const memberA = { userId: 'user-a', tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };
    const memberB = { userId: 'user-b', tenantIds: ['tenant-b'], defaultTenantId: 'tenant-b' };
    const nobody = { userId: 'user-none', tenantIds: [] };
    process.env.AUTH_DISABLED = 'false';
    try {
      const deniedList = await app.inject({ method: 'GET', url: '/assets', headers: { 'x-test-auth': JSON.stringify(memberB) } });
      assert.equal(deniedList.statusCode, 200, deniedList.body);
      assert.equal(deniedList.body.includes(secretName), true);
      assert.equal(deniedList.body.includes('skill.r204.owned'), false);
      assert.equal(deniedList.body.includes('skill.r204.unmap'), false);
      assert.equal(deniedList.body.includes('Dangling history'), false);
      const deniedDetail = await app.inject({
        method: 'GET',
        url: '/assets/skill.r204.owned',
        headers: { 'x-test-auth': JSON.stringify(memberB) },
      });
      assert.equal(deniedDetail.statusCode, 404, deniedDetail.body);
      assert.equal(deniedDetail.body.includes('Owned by A'), false);
      assert.equal(deniedDetail.body.includes(owned.contentDigest), false);
      assert.equal(deniedDetail.body.includes('decisionId'), false);
      assert.equal(JSON.parse(deniedDetail.body).error, 'not_found');
      const hiddenAudit = (await admin.query(
        `SELECT outcome, safe_reason_code, action, resource_type
           FROM asset_audit_event
          WHERE resource_id=$1 AND outcome='DENY'
          ORDER BY sequence DESC LIMIT 1`,
        [owned.id],
      )).rows[0];
      assert.equal(hiddenAudit.outcome, 'DENY');
      assert.equal(hiddenAudit.safe_reason_code, 'ASSET_NOT_FOUND');
      assert.equal(hiddenAudit.action, 'ast.asset.read');
      assert.equal(hiddenAudit.resource_type, 'asset_definition');
      const missing = await app.inject({
        method: 'GET',
        url: '/assets/skill.r204.missing',
        headers: { 'x-test-auth': JSON.stringify(memberB) },
      });
      assert.equal(missing.statusCode, 404, missing.body);
      assert.equal((await admin.query(
        'SELECT count(*)::int AS n FROM asset_audit_event WHERE resource_id=$1',
        ['skill.r204.missing'],
      )).rows[0].n, 0);
      const wrongTenant = await app.inject({
        method: 'GET',
        url: '/assets?tenantId=tenant-a',
        headers: { 'x-test-auth': JSON.stringify(memberB) },
      });
      assert.equal(wrongTenant.statusCode, 403, wrongTenant.body);
      assert.equal(JSON.parse(wrongTenant.body).error, 'TENANT_ACCESS_DENIED');
      assert.equal(typeof JSON.parse(wrongTenant.body).decisionId, 'string');
      assert.equal(wrongTenant.body.includes('Owned by A'), false);
      assert.ok((await admin.query(
        `SELECT count(*)::int AS n FROM asset_audit_event
          WHERE safe_reason_code='TENANT_ACCESS_DENIED' AND action='ast.asset.list' AND outcome='DENY'`,
      )).rows[0].n >= 1);
      const noMembership = await app.inject({
        method: 'GET',
        url: '/assets',
        headers: { 'x-test-auth': JSON.stringify(nobody) },
      });
      assert.equal(noMembership.statusCode, 403, noMembership.body);
      assert.equal(JSON.parse(noMembership.body).error, 'TENANT_MEMBERSHIP_REQUIRED');
      assert.equal(noMembership.body.includes(secretName), false);
      const ownList = await app.inject({
        method: 'GET',
        url: '/assets',
        headers: { 'x-test-auth': JSON.stringify(memberA) },
      });
      assert.equal(ownList.statusCode, 200, ownList.body);
      assert.equal(ownList.body.includes('skill.r204.owned'), true);
      assert.equal(ownList.body.includes(secretName), false);
      const ownDetail = JSON.parse((await app.inject({
        method: 'GET',
        url: '/assets/skill.r204.owned',
        headers: { 'x-test-auth': JSON.stringify(memberA) },
      })).body);
      assert.equal(ownDetail.id, owned.id);
      assert.equal(ownDetail.tenantId, 'tenant-a');

      await admin.query(
        `INSERT INTO share_grant
           (id, tenant_id, version_id, asset_id, owner_tenant_id, grantee_tenant_id, actions, expires_at, revision, created_by)
         VALUES ('sg.r204.read','tenant-a',$1,$2,'tenant-a','tenant-b',$3::jsonb, now() + interval '1 day', 1, 'user-a')`,
        [owned.authoritativeVersionId, owned.id, JSON.stringify(['ast.version.read'])],
      );
      const shared = JSON.parse((await app.inject({
        method: 'GET',
        url: '/assets/skill.r204.owned',
        headers: { 'x-test-auth': JSON.stringify(memberB) },
      })).body);
      assert.equal(shared.id, owned.id);
      assert.equal(shared.tenantId, 'tenant-a');
      assert.equal(shared.version, '1.0.0');
      assert.equal(shared.contentDigest, owned.contentDigest);
      assert.equal(shared.contentRedacted, true);
      assert.equal(shared.schema, undefined);
      assert.equal(shared.deps, undefined);
      assert.equal(shared.acl_roles, undefined);
      const sharedList = await app.inject({
        method: 'GET',
        url: '/assets',
        headers: { 'x-test-auth': JSON.stringify(memberB) },
      });
      assert.equal(sharedList.body.includes('skill.r204.owned'), true);
      assert.equal(sharedList.body.includes('skill.r204.secret'), true);

      const layered = await insertCanonicalAsset(pool, {
        id: 'skill.r204.layered',
        kind: 'skill',
        name: 'Layered',
        version: '1.0.0',
        owner: 'u.a',
        tags: [],
        schema: { marker: 'v1-schema-marker' },
        deps: ['skill.r204.dep.v1'],
        aclRoles: ['v1-reader'],
        aclScopes: ['v1-scope'],
      });
      const v2Digest = 'sha256:' + 'd'.repeat(64);
      await admin.query(
        `INSERT INTO asset_version
           (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, source)
         VALUES ($1,$2,'2.0.0',$3,'{"marker":"v2-schema-marker"}'::jsonb,'["skill.r204.dep.v2"]'::jsonb,
                 '{"roles":["v2-reader"],"dataScopes":["v2-scope"]}'::jsonb,'unevaluated','u.a','{}'::jsonb)`,
        [`${layered.id}@2.0.0`, layered.id, v2Digest],
      );
      await admin.query(
        `UPDATE asset_definition SET current_version='2.0.0', tenant_id='tenant-a' WHERE id=$1`,
        [layered.id],
      );
      await admin.query(
        `INSERT INTO share_grant
           (id, tenant_id, version_id, asset_id, owner_tenant_id, grantee_tenant_id, actions, expires_at, revision, created_by)
         VALUES ('sg.r204.v1','tenant-a',$1,$2,'tenant-a','tenant-b',$3::jsonb, now() + interval '1 day', 1, 'user-a')`,
        [layered.authoritativeVersionId, layered.id, JSON.stringify(['ast.version.read'])],
      );
      const ownerLayered = JSON.parse((await app.inject({
        method: 'GET',
        url: '/assets/skill.r204.layered',
        headers: { 'x-test-auth': JSON.stringify(memberA) },
      })).body);
      assert.equal(ownerLayered.version, '2.0.0');
      assert.equal(ownerLayered.contentDigest, v2Digest);
      assert.equal(ownerLayered.contentRedacted, false);
      assert.equal(ownerLayered.schema.marker, 'v2-schema-marker');
      const grantedLayer = JSON.parse((await app.inject({
        method: 'GET',
        url: '/assets/skill.r204.layered',
        headers: { 'x-test-auth': JSON.stringify(memberB) },
      })).body);
      assert.equal(grantedLayer.version, '1.0.0');
      assert.equal(grantedLayer.authoritativeVersionId, layered.authoritativeVersionId);
      assert.equal(grantedLayer.contentDigest, layered.contentDigest);
      assert.equal(grantedLayer.contentRedacted, true);
      assert.equal(grantedLayer.schema, undefined);
      assert.equal(grantedLayer.deps, undefined);
      assert.equal(grantedLayer.acl_roles, undefined);
      assert.equal(grantedLayer.acl_scopes, undefined);
      const grantedText = JSON.stringify(grantedLayer);
      assert.equal(grantedText.includes(v2Digest), false);
      assert.equal(grantedText.includes('v2-schema-marker'), false);
      assert.equal(grantedText.includes('v1-schema-marker'), false);
      assert.equal(grantedText.includes('v2-reader'), false);
      const layeredList = JSON.parse((await app.inject({
        method: 'GET',
        url: '/assets',
        headers: { 'x-test-auth': JSON.stringify(memberB) },
      })).body).filter((row) => row.id === 'skill.r204.layered');
      assert.equal(layeredList.length, 1);
      assert.equal(layeredList[0].version, '1.0.0');
      assert.equal(layeredList[0].contentDigest, layered.contentDigest);
      assert.equal(layeredList[0].contentRedacted, true);
      const hiddenV2 = await app.inject({
        method: 'GET',
        url: '/assets/skill.r204.layered?version=2.0.0',
        headers: { 'x-test-auth': JSON.stringify(memberB) },
      });
      assert.equal(hiddenV2.statusCode, 404, hiddenV2.body);
      assert.equal(hiddenV2.body.includes(v2Digest), false);
      assert.equal(hiddenV2.body.includes('v2-schema-marker'), false);
      assert.equal(hiddenV2.body.includes('decisionId'), false);
      assert.ok((await admin.query(
        `SELECT count(*)::int AS n FROM asset_audit_event
          WHERE resource_id=$1 AND outcome='DENY' AND safe_reason_code='ASSET_NOT_FOUND'`,
        [layered.id],
      )).rows[0].n >= 1);

      const readable = await insertCanonicalAsset(pool, {
        id: 'skill.r204.readable',
        kind: 'skill',
        name: 'Readable',
        version: '1.0.0',
        owner: 'u.a',
        tags: [],
        schema: { marker: 'content-visible' },
        deps: ['skill.r204.dep.content'],
        aclRoles: ['content-reader'],
        aclScopes: ['content-scope'],
      });
      await admin.query('UPDATE asset_definition SET tenant_id=$2 WHERE id=$1', [readable.id, 'tenant-a']);
      await admin.query(
        `INSERT INTO share_grant
           (id, tenant_id, version_id, asset_id, owner_tenant_id, grantee_tenant_id, actions, expires_at, revision, created_by)
         VALUES ('sg.r204.content','tenant-a',$1,$2,'tenant-a','tenant-b',$3::jsonb, now() + interval '1 day', 1, 'user-a')`,
        [readable.authoritativeVersionId, readable.id, JSON.stringify(['ast.version.read', 'ast.content.read'])],
      );
      const opened = JSON.parse((await app.inject({
        method: 'GET',
        url: '/assets/skill.r204.readable',
        headers: { 'x-test-auth': JSON.stringify(memberB) },
      })).body);
      assert.equal(opened.contentRedacted, false);
      assert.equal(opened.schema.marker, 'content-visible');
      assert.deepEqual(opened.deps, ['skill.r204.dep.content']);
      assert.deepEqual(opened.acl_roles, ['content-reader']);
      assert.deepEqual(opened.acl_scopes, ['content-scope']);

      async function hiddenGrant(id, name, marker, grantSql, grantArgs) {
        const created = await insertCanonicalAsset(pool, {
          id, kind: 'skill', name, version: '1.0.0', owner: 'u.a', tags: [],
          schema: { marker }, deps: [], aclRoles: [], aclScopes: [],
        });
        await admin.query('UPDATE asset_definition SET tenant_id=$2 WHERE id=$1', [created.id, 'tenant-a']);
        await admin.query(grantSql, grantArgs(created));
        return created;
      }
      const revoked = await hiddenGrant(
        'skill.r204.revoked', 'Revoked secret name', 'revoked-schema',
        `INSERT INTO share_grant
           (id, tenant_id, version_id, asset_id, owner_tenant_id, grantee_tenant_id, actions, expires_at, revoked_at, revision, created_by)
         VALUES ('sg.r204.revoked','tenant-a',$1,$2,'tenant-a','tenant-b',$3::jsonb, now() + interval '1 day', now(), 1, 'user-a')`,
        (created) => [created.authoritativeVersionId, created.id, JSON.stringify(['ast.version.read'])],
      );
      const expired = await hiddenGrant(
        'skill.r204.expired', 'Expired secret name', 'expired-schema',
        `INSERT INTO share_grant
           (id, tenant_id, version_id, asset_id, owner_tenant_id, grantee_tenant_id, actions, expires_at, revision, created_by)
         VALUES ('sg.r204.expired','tenant-a',$1,$2,'tenant-a','tenant-b',$3::jsonb, now() - interval '1 hour', 1, 'user-a')`,
        (created) => [created.authoritativeVersionId, created.id, JSON.stringify(['ast.version.read'])],
      );
      const subjectOnly = await hiddenGrant(
        'skill.r204.subject', 'Subject secret name', 'subject-schema',
        `INSERT INTO share_grant
           (id, tenant_id, version_id, asset_id, owner_tenant_id, grantee_subject_id, actions, expires_at, revision, created_by)
         VALUES ('sg.r204.subject','tenant-a',$1,$2,'tenant-a','user-b',$3::jsonb, now() + interval '1 day', 1, 'user-a')`,
        (created) => [created.authoritativeVersionId, created.id, JSON.stringify(['ast.version.read'])],
      );
      const memberB2 = { userId: 'user-b2', tenantIds: ['tenant-b'], defaultTenantId: 'tenant-b' };
      for (const [id, marker] of [[revoked.id, 'revoked-schema'], [expired.id, 'expired-schema']]) {
        const denied = await app.inject({
          method: 'GET',
          url: `/assets/${id}`,
          headers: { 'x-test-auth': JSON.stringify(memberB) },
        });
        assert.equal(denied.statusCode, 404, denied.body);
        assert.equal(denied.body.includes(marker), false);
        assert.equal(denied.body.includes('secret name'), false);
      }
      const subjectView = JSON.parse((await app.inject({
        method: 'GET',
        url: '/assets/skill.r204.subject',
        headers: { 'x-test-auth': JSON.stringify(memberB) },
      })).body);
      assert.equal(subjectView.id, subjectOnly.id);
      assert.equal(subjectView.contentRedacted, true);
      assert.equal(subjectView.schema, undefined);
      assert.equal(subjectView.contentDigest, subjectOnly.contentDigest);
      const otherSubject = await app.inject({
        method: 'GET',
        url: '/assets/skill.r204.subject',
        headers: { 'x-test-auth': JSON.stringify(memberB2) },
      });
      assert.equal(otherSubject.statusCode, 404, otherSubject.body);
      assert.equal(otherSubject.body.includes('subject-schema'), false);
      assert.equal(otherSubject.body.includes('Subject secret name'), false);
      const quietList = await app.inject({
        method: 'GET',
        url: '/assets',
        headers: { 'x-test-auth': JSON.stringify(memberB2) },
      });
      assert.equal(quietList.body.includes('skill.r204.subject'), false);
      assert.equal(quietList.body.includes('skill.r204.revoked'), false);
      assert.equal(quietList.body.includes('skill.r204.expired'), false);
      assert.equal(quietList.body.includes(v2Digest), false);
    } finally {
      process.env.AUTH_DISABLED = 'true';
    }
  } finally {
    await app.close();
  }
});
