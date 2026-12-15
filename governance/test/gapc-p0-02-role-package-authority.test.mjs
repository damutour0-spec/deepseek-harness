// GAPC-P0-02：新 RolePackage 经 GAPC-P0-01 读模型钉住 A Release，Ontology 进入 manifest。
// 隔离库。本机 Windows 用 GAPC_P0_02_PG_URL 指向一次性 Postgres 16；未设置时用 embedded。
// 自报 digest 不写入。@latest、digest 不符、缺本体闭包、废弃版本都不插入。
// 旧行 content_digest 不重算，dependency_manifest 保持 NULL，不算已对账。
// 不写 release.CONSUMABLE，不称准入。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createServer } from 'node:net';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import Fastify from 'fastify';
import { Client, Pool } from 'pg';
import { bootEmbeddedPostgres, embeddedDataDir } from './embedded-pg-lifecycle.mjs';
import { digestContent } from '../src/compiler.ts';
import { readAuthoritativeAssetRelease } from '../src/release-authority-read.ts';
import { rolePackageManifestIsAuthorityPinned } from '../src/role-package-authority.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_gapc_p0_02_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = process.env.GAPC_P0_02_PGDATA_DIR || embeddedDataDir(HERE, 'gapc-p0-02');
const previousAuthDisabled = process.env.AUTH_DISABLED;

const TENANT = 'tenant-gapc-p002';
const ROLE_ID = 'role.gapc.p002';
const SKILL_ID = 'skill.gapc.p002';
const SKILL_VERSION = '1.0.0';
const SKILL_RELEASE = `${SKILL_ID}@${SKILL_VERSION}`;
const ONTOLOGY_ASSET = 'ontology.gapc.p002';
const ONTOLOGY_VERSION = '0.3.0';
const ONTOLOGY_RELEASE = 'assetv_gapc_p002_ontology_1';
const OPEN_ONTOLOGY_RELEASE = 'assetv_gapc_p002_ontology_open';
const DEPRECATED_RELEASE = 'skill.gapc.p002.deprecated@1.0.0';
const LIFECYCLE_DEPRECATED_RELEASE = 'skill.gapc.p002.lifecycle-deprecated@1.0.0';
const SKILL_DIGEST = `sha256:${'a'.repeat(64)}`;
const OTHER_DIGEST = `sha256:${'b'.repeat(64)}`;
const HISTORICAL_DIGEST = `sha256:${'c'.repeat(64)}`;
const CLOSURE = { tools: [], note: 'gapc-p002-closure' };
const COMPILED = { toolRefs: [] };
const COMPILED_DIGEST = digestContent(COMPILED);
const PACKAGE_ID = `${ROLE_ID}@1.0.0`;

let epg;
let pool;
let app;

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

async function runMigrations(client) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await client.query(statement);
  }
}

async function packageCount(versionLabel) {
  const { rows } = await pool.query(
    'SELECT count(*)::int AS n FROM role_package WHERE role_id=$1 AND version_label=$2',
    [ROLE_ID, versionLabel],
  );
  return rows[0].n;
}

async function call(method, url, payload) {
  const res = await app.inject({ method, url, ...(payload === undefined ? {} : { payload }) });
  const text = res.body;
  return { status: res.statusCode, body: text ? JSON.parse(text) : null };
}

function codeOf(body) {
  return body?.error?.code ?? null;
}

before(async () => {
  process.env.AUTH_DISABLED = 'true';
  const externalUrl = process.env.GAPC_P0_02_PG_URL;
  if (externalUrl) {
    const client = new Client({ connectionString: externalUrl });
    await client.connect();
    await runMigrations(client);
    await seed(client);
    await client.end();
    pool = new Pool({ connectionString: externalUrl, max: 8 });
  } else {
    const port = await freePort();
    epg = await bootEmbeddedPostgres({
      databaseDir: PG_DIR,
      user: USER,
      password: PASS,
      port,
      persistent: false,
      initdbFlags: ['--locale=C', '--encoding=UTF8'],
    });
    await epg.createDatabase(DB);
    const client = epg.track(new Client({ host: 'localhost', port: epg.options.port, user: USER, password: PASS, database: DB }));
    await client.connect();
    await runMigrations(client);
    await seed(client);
    await client.end();
    pool = epg.track(new Pool({ host: 'localhost', port: epg.options.port, user: USER, password: PASS, database: DB, max: 8 }));
  }
  const { registerV1 } = await import('../src/v1.ts');
  app = Fastify({ logger: false });
  registerV1(app, pool);
  await app.ready();
}, { timeout: 180_000 });

async function seed(client) {
  await client.query('RESET ROLE');
  await client.query(`DELETE FROM role_package_assets WHERE role_package_id LIKE 'role.gapc.p002%'`);
  await client.query(`DELETE FROM build_artifact WHERE role_package_id LIKE 'role.gapc.p002%'`);
  await client.query(`DELETE FROM role_package WHERE role_id=$1`, [ROLE_ID]);
  await client.query(`DELETE FROM role_definition WHERE id=$1`, [ROLE_ID]);
  await client.query(`DELETE FROM ontology_spec WHERE asset_version_id IN ($1,$2)`, [ONTOLOGY_RELEASE, OPEN_ONTOLOGY_RELEASE]);
  await client.query(
    `DELETE FROM asset_version WHERE id = ANY($1::text[])`,
    [[SKILL_RELEASE, ONTOLOGY_RELEASE, OPEN_ONTOLOGY_RELEASE, DEPRECATED_RELEASE, LIFECYCLE_DEPRECATED_RELEASE]],
  );
  await client.query(
    `DELETE FROM asset_definition WHERE id = ANY($1::text[])`,
    [[SKILL_ID, ONTOLOGY_ASSET, 'skill.gapc.p002.deprecated', 'skill.gapc.p002.lifecycle-deprecated']],
  );

  await client.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code)
     VALUES
       ($1,'Skill','Pinned skill','u.gapc.p002',$2,'active','skill','skill'),
       ($3,'Ontology','Pinned ontology','u.gapc.p002',$2,'active','ontology','ontology'),
       ('skill.gapc.p002.deprecated','Skill','Deprecated skill','u.gapc.p002',$2,'active','skill','skill'),
       ('skill.gapc.p002.lifecycle-deprecated','Skill','Lifecycle deprecated','u.gapc.p002',$2,'active','skill','skill')`,
    [SKILL_ID, TENANT, ONTOLOGY_ASSET],
  );
  await client.query(
    `INSERT INTO asset_version
       (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, status, lifecycle_state, approval_id, asset_type_code)
     VALUES
       ($1,$2,$3,$4,'{}','[]','{}','passed','u.gapc.p002','ACTIVE','PUBLISHED','apr.gapc.p002.skill','skill'),
       ($5,'skill.gapc.p002.deprecated','1.0.0',$4,'{}','[]','{}','passed','u.gapc.p002','DEPRECATED','DEPRECATED','apr.gapc.p002.old','skill'),
       ($6,'skill.gapc.p002.lifecycle-deprecated','1.0.0',$4,'{}','[]','{}','passed','u.gapc.p002','ACTIVE','DEPRECATED','apr.gapc.p002.life','skill')`,
    [SKILL_RELEASE, SKILL_ID, SKILL_VERSION, SKILL_DIGEST, DEPRECATED_RELEASE, LIFECYCLE_DEPRECATED_RELEASE],
  );
  for (const [id, version, lifecycle, approval] of [
    [ONTOLOGY_RELEASE, ONTOLOGY_VERSION, 'PUBLISHED', 'apr.gapc.p002.ontology'],
    [OPEN_ONTOLOGY_RELEASE, '0.4.0', 'EVALUATED', null],
  ]) {
    await client.query(
      `INSERT INTO asset_version
         (id, asset_id, version, content_digest, compiled_digest, schema, deps, acl, eval_status, created_by, status, lifecycle_state, approval_id, asset_type_code)
       VALUES ($1,$2,$3,$4,$4,'{}','[]','{}','passed','u.gapc.p002','ACTIVE',$5,$6,'ontology')`,
      [id, ONTOLOGY_ASSET, version, COMPILED_DIGEST, lifecycle, approval],
    );
    await client.query(
      `INSERT INTO ontology_spec
         (asset_version_id, tenant_id, schema_version, compiler_version, source_digest, compiled_digest, content_digest, compiled_json, dependency_closure, tool_refs)
       VALUES ($1,$2,'eaagp.ontology/v1','ontology-compiler/0.1.0',$3,$4,$4,$5::jsonb,$6::jsonb,'[]'::jsonb)`,
      [id, TENANT, digestContent({ source: id }), COMPILED_DIGEST, JSON.stringify(COMPILED), JSON.stringify(CLOSURE)],
    );
  }
  await client.query(
    `INSERT INTO role_definition (id, name, tenant_id, status) VALUES ($1,'GAPC P0-02',$2,'active')`,
    [ROLE_ID, TENANT],
  );
  await client.query(
    `INSERT INTO role_package (id, role_id, version_label, assets, policies, evaluation, content_digest)
     VALUES ($1,$2,'historical','{}','{}','{}',$3)`,
    [`${ROLE_ID}@historical`, ROLE_ID, HISTORICAL_DIGEST],
  );
}

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
  if (!process.env.GAPC_P0_02_PG_URL) {
    try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* 隔离目录可能仍被占用 */ }
  }
});

test('迁移只加可空列，不回填，不重算 content_digest', async () => {
  const sql = readFileSync(new URL('../db/migration-v78-role-package-authority-manifest.sql', import.meta.url), 'utf8');
  const executable = sql.replace(/--[^\n]*/g, '');
  assert.match(executable, /ADD COLUMN IF NOT EXISTS dependency_manifest JSONB/);
  assert.doesNotMatch(executable, /\bUPDATE\b/i);
  assert.doesNotMatch(executable, /content_digest/i);
  const registry = readFileSync(new URL('../db/migrations.mjs', import.meta.url), 'utf8');
  assert.match(registry, /migration-v78-role-package-authority-manifest\.sql/);
  const pin = readFileSync(new URL('../src/role-package-authority.ts', import.meta.url), 'utf8');
  assert.match(pin, /readAuthoritativeAssetRelease/);
  assert.doesNotMatch(pin, /UPDATE\s+role_package/i);
  assert.doesNotMatch(pin, /lifecycle_state\s*=\s*'PUBLISHED'/);
  const historical = (await pool.query(
    'SELECT content_digest, dependency_manifest FROM role_package WHERE id=$1',
    [`${ROLE_ID}@historical`],
  )).rows[0];
  assert.equal(historical.content_digest, HISTORICAL_DIGEST);
  assert.equal(historical.dependency_manifest, null);
  assert.equal(rolePackageManifestIsAuthorityPinned(historical.dependency_manifest), false);
});

test('无本体的旧组包路径仍可插入，manifest 为空，digest 公式不变', async () => {
  const created = await call('POST', `/api/v1/roles/${ROLE_ID}/packages`, {
    versionLabel: 'legacy-1',
    assets: { skills: [{ assetId: SKILL_ID, versionId: SKILL_RELEASE }], tools: [], knowledge: [], contexts: [] },
    policies: { policyVersion: 'pol.gapc.p002.legacy' },
    evaluation: {},
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.dependency_manifest, null);
  assert.equal(created.body.content_digest, digestContent({
    assets: created.body.assets,
    policies: created.body.policies,
    evaluation: created.body.evaluation,
  }));
  assert.equal(rolePackageManifestIsAuthorityPinned(created.body.dependency_manifest), false);
  const build = await call('POST', '/api/v1/build-artifacts', { rolePackageId: created.body.id, id: 'ba.gapc.p002.legacy' });
  assert.equal(build.status, 200, JSON.stringify(build.body));
  assert.equal(build.body.dependency_manifest.ontologyClosure, undefined);
  assert.equal(build.body.dependency_manifest.authorityEntries, undefined);
});

test('新包的每一项含 Ontology 都对上 A Release ID 与读模型 Digest', async () => {
  const skillAuthority = await readAuthoritativeAssetRelease(pool, SKILL_RELEASE, [TENANT], null);
  const ontologyAuthority = await readAuthoritativeAssetRelease(pool, ONTOLOGY_RELEASE, [TENANT], null);
  assert.equal(skillAuthority.digest, SKILL_DIGEST);
  assert.equal(ontologyAuthority.digest, COMPILED_DIGEST);
  assert.equal(skillAuthority.freezeStatus, 'PUBLISHED');
  assert.notEqual(skillAuthority.freezeStatus, 'release.CONSUMABLE');

  const created = await call('POST', `/api/v1/roles/${ROLE_ID}/packages`, {
    versionLabel: '1.0.0',
    assets: {
      skills: [{ assetId: SKILL_ID, versionId: SKILL_RELEASE, label: 'caller-label' }],
      tools: [],
      knowledge: [],
      contexts: [],
      ontologies: [{ assetId: ONTOLOGY_ASSET, assetVersionId: ONTOLOGY_RELEASE }],
    },
    policies: { policyVersion: 'pol.gapc.p002' },
    evaluation: {},
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.id, PACKAGE_ID);
  const manifest = created.body.dependency_manifest;
  assert.equal(rolePackageManifestIsAuthorityPinned(manifest), true);
  assert.equal(JSON.stringify(manifest).includes('release.CONSUMABLE'), false);
  assert.equal(JSON.stringify(manifest).includes('caller-label'), false);
  const skillEntry = manifest.entries.find((entry) => entry.releaseId === SKILL_RELEASE);
  const ontologyEntry = manifest.entries.find((entry) => entry.releaseId === ONTOLOGY_RELEASE);
  assert.equal(skillEntry.digest, skillAuthority.digest);
  assert.equal(skillEntry.version, skillAuthority.version);
  assert.equal(skillEntry.freezeStatus, 'PUBLISHED');
  assert.equal(ontologyEntry.digest, ontologyAuthority.digest);
  assert.equal(ontologyEntry.usageType, 'ontologies');
  assert.equal(manifest.ontologyClosure.length, 1);
  assert.equal(manifest.ontologyClosure[0].releaseId, ontologyAuthority.releaseId);
  assert.equal(manifest.ontologyClosure[0].digest, ontologyAuthority.digest);
  assert.equal(manifest.ontologyClosure[0].version, ontologyAuthority.version);
  assert.deepEqual(manifest.ontologyClosure[0].dependencyClosure, CLOSURE);
  assert.equal(created.body.content_digest, digestContent({
    assets: created.body.assets,
    policies: created.body.policies,
    evaluation: created.body.evaluation,
  }));
  const assetRows = (await pool.query(
    'SELECT usage_type FROM role_package_assets WHERE role_package_id=$1',
    [PACKAGE_ID],
  )).rows;
  assert.equal(assetRows.some((row) => row.usage_type === 'ontologies'), false);

  const digestBeforeBuild = created.body.content_digest;
  const build = await call('POST', '/api/v1/build-artifacts', { rolePackageId: PACKAGE_ID, id: 'ba.gapc.p002' });
  assert.equal(build.status, 200, JSON.stringify(build.body));
  assert.equal(build.body.dependency_manifest.ontologyClosure[0].digest, ontologyAuthority.digest);
  assert.equal(build.body.dependency_manifest.ontologyClosure[0].releaseId, ONTOLOGY_RELEASE);
  assert.equal(build.body.dependency_manifest.authorityEntries.find((entry) => entry.releaseId === SKILL_RELEASE).digest, skillAuthority.digest);
  assert.equal(JSON.stringify(build.body.dependency_manifest).includes('release.CONSUMABLE'), false);
  const digestAfterBuild = (await pool.query('SELECT content_digest FROM role_package WHERE id=$1', [PACKAGE_ID])).rows[0].content_digest;
  assert.equal(digestAfterBuild, digestBeforeBuild);
  const historical = (await pool.query(
    'SELECT content_digest, dependency_manifest FROM role_package WHERE id=$1',
    [`${ROLE_ID}@historical`],
  )).rows[0];
  assert.equal(historical.content_digest, HISTORICAL_DIGEST);
  assert.equal(historical.dependency_manifest, null);

  console.log('GAPC-P0-02-EVIDENCE', JSON.stringify({
    packageId: PACKAGE_ID,
    packageDigest: digestAfterBuild,
    manifestSchema: manifest.schemaVersion,
    skillReleaseId: SKILL_RELEASE,
    skillDigest: skillEntry.digest,
    authoritySkillDigest: skillAuthority.digest,
    ontologyReleaseId: ONTOLOGY_RELEASE,
    ontologyDigest: manifest.ontologyClosure[0].digest,
    authorityOntologyDigest: ontologyAuthority.digest,
    artifactId: build.body.id,
  }));
});

test('@latest、digest 不符、缺本体闭包、废弃版本都不插入新包', async () => {
  const latest = await call('POST', `/api/v1/roles/${ROLE_ID}/packages`, {
    versionLabel: 'neg-latest',
    assets: { skills: [`${SKILL_ID}@latest`] },
  });
  assert.equal(latest.status, 422, JSON.stringify(latest.body));
  assert.equal(codeOf(latest.body), 'EXACT_ASSET_VERSION_REQUIRED');
  assert.equal(await packageCount('neg-latest'), 0);

  const mismatch = await call('POST', `/api/v1/roles/${ROLE_ID}/packages`, {
    versionLabel: 'neg-digest',
    assets: { skills: [{ assetId: SKILL_ID, versionId: SKILL_RELEASE, digest: OTHER_DIGEST }] },
  });
  assert.equal(mismatch.status, 409, JSON.stringify(mismatch.body));
  assert.equal(codeOf(mismatch.body), 'RELEASE_DIGEST_MISMATCH');
  assert.equal(await packageCount('neg-digest'), 0);
  assert.equal(
    (await pool.query('SELECT content_digest FROM asset_version WHERE id=$1', [SKILL_RELEASE])).rows[0].content_digest,
    SKILL_DIGEST,
  );

  const openClosure = await call('POST', `/api/v1/roles/${ROLE_ID}/packages`, {
    versionLabel: 'neg-open-ontology',
    assets: {
      skills: [],
      tools: [],
      knowledge: [],
      contexts: [],
      ontologies: [{ assetId: ONTOLOGY_ASSET, assetVersionId: OPEN_ONTOLOGY_RELEASE }],
    },
  });
  assert.equal(openClosure.status, 409, JSON.stringify(openClosure.body));
  assert.equal(codeOf(openClosure.body), 'ONTOLOGY_CLOSURE_MISSING');
  assert.equal(await packageCount('neg-open-ontology'), 0);

  const deprecated = await call('POST', `/api/v1/roles/${ROLE_ID}/packages`, {
    versionLabel: 'neg-deprecated',
    assets: { skills: [DEPRECATED_RELEASE] },
  });
  assert.equal(deprecated.status, 409, JSON.stringify(deprecated.body));
  assert.equal(codeOf(deprecated.body), 'ASSET_VERSION_DEPRECATED');
  assert.equal(await packageCount('neg-deprecated'), 0);

  const lifecycleDeprecated = await call('POST', `/api/v1/roles/${ROLE_ID}/packages`, {
    versionLabel: 'neg-lifecycle-deprecated',
    assets: { skills: [LIFECYCLE_DEPRECATED_RELEASE] },
  });
  assert.equal(lifecycleDeprecated.status, 409, JSON.stringify(lifecycleDeprecated.body));
  assert.equal(codeOf(lifecycleDeprecated.body), 'ASSET_VERSION_DEPRECATED');
  assert.equal(await packageCount('neg-lifecycle-deprecated'), 0);
});

test('请求里的 digest 即使与库一致，manifest 仍只保存读模型返回值', async () => {
  const authority = await readAuthoritativeAssetRelease(pool, ONTOLOGY_RELEASE, [TENANT], COMPILED_DIGEST);
  const created = await call('POST', `/api/v1/roles/${ROLE_ID}/packages`, {
    versionLabel: 'echo-digest',
    assets: {
      skills: [{ assetId: SKILL_ID, versionId: SKILL_RELEASE, digest: SKILL_DIGEST }],
      tools: [],
      knowledge: [],
      contexts: [],
      ontologies: [{ assetId: ONTOLOGY_ASSET, assetVersionId: ONTOLOGY_RELEASE, compiledDigest: COMPILED_DIGEST }],
    },
    policies: {},
    evaluation: {},
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const skillEntry = created.body.dependency_manifest.entries.find((entry) => entry.releaseId === SKILL_RELEASE);
  const skillAuthority = await readAuthoritativeAssetRelease(pool, SKILL_RELEASE, [TENANT], SKILL_DIGEST);
  assert.equal(skillEntry.digest, skillAuthority.digest);
  assert.equal(created.body.dependency_manifest.ontologyClosure[0].digest, authority.digest);
  assert.equal(Object.hasOwn(skillEntry, 'consumable'), false);
});
