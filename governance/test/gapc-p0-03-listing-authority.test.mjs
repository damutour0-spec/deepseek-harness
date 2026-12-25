// GAPC-P0-03：Listing 提交只采用服务器回读的 Release ID 与 Digest。
// 请求里的 frozen / digest 只作比对。对不上就不写新的已提交 revision，拒绝体不采纳自报 digest。
// 对账失败追加 authz_log（v75 之后只 INSERT）。未对账 revision 不是后续 P0-04 的有效来源。
// 隔离库。设置 GAPC_P0_03_PG_URL 时用该库（本机优先 Postgres 16）；否则 embedded，证据里注明。
// 不写 release.CONSUMABLE，不称准入。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import Fastify from 'fastify';
import { Client, Pool } from 'pg';
import { bootEmbeddedPostgres, embeddedDataDir, freePort } from './embedded-pg-lifecycle.mjs';
import { digestContent } from '../src/compiler.ts';
import { readAuthoritativeAssetRelease } from '../src/release-authority-read.ts';
import { registerListingApi } from '../src/market/listing-api.ts';
import { MockSecApprovalClient } from '../src/market/listing-review-client.ts';
import {
  isMarketListingEnabled,
  revisionIsAuthorityReconciledSource,
} from '../src/market/listing.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_gapc_p0_03';
const SUBSET_DB = 'mfg_gapc_p0_03_subset';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = process.env.GAPC_P0_03_PGDATA_DIR || embeddedDataDir(HERE, 'gapc-p0-03');
const V79 = 'migration-v79-market-listing-authority-reconciled.sql';
const V78 = 'migration-v78-role-package-authority-manifest.sql';
const V59 = 'migration-v59-phase2-runtime-identity.sql';
const MARKET = 'migration-v31-market-listing.sql';

const TENANT = 'tenant-gapc-p003';
const SERVER_DIGEST = `sha256:${'a'.repeat(64)}`;
const CLAIMED_DIGEST = `sha256:${'d'.repeat(64)}`;
const PACKAGE_DIGEST = `sha256:${'c'.repeat(64)}`;
const CLAIMED_PACKAGE = `sha256:${'b'.repeat(64)}`;
const OPEN_DIGEST = `sha256:${'e'.repeat(64)}`;
const OPEN_PACKAGE_DIGEST = `sha256:${'f'.repeat(64)}`;
const GOOD_PACKAGE = 'rp.gapc.p003@1.0.0';
const OPEN_PACKAGE = 'rp.gapc.p003.open@1.0.0';
const SKILL_RELEASE = 'assetv_gapc_p003_skill';
const OPEN_RELEASE = 'assetv_gapc_p003_open';
const ONTOLOGY_RELEASE = 'assetv_gapc_p003_ont';
const COMPILED = { toolRefs: [] };
const ONTOLOGY_DIGEST = digestContent(COMPILED);

let epg;
let pool;
let app;
let reviewClient;
let connect;



async function applyFiles(client, files) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations, ensureEaagpAppRole } = await import('../db/migrations.mjs');
  const selected = files ?? migrations;
  for (const file of selected) {
    await ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await client.query(statement);
  }
}

function configFor(database) {
  if (process.env.GAPC_P0_03_PG_URL) {
    const url = new URL(process.env.GAPC_P0_03_PG_URL);
    url.pathname = `/${database}`;
    return { connectionString: url.toString() };
  }
  return { ...connect, database };
}

async function seedPackage(client, spec) {
  const manifest = {
    schemaVersion: 'eaagp.role-package-authority/v1',
    entries: [
      {
        usageType: 'skills',
        releaseId: spec.skillRelease,
        assetId: spec.skillAsset,
        version: '1.0.0',
        digest: spec.skillDigest,
        freezeStatus: 'PUBLISHED',
      },
      {
        usageType: 'ontologies',
        releaseId: ONTOLOGY_RELEASE,
        assetId: 'ontology.gapc.p003',
        version: '0.1.0',
        digest: ONTOLOGY_DIGEST,
        freezeStatus: 'PUBLISHED',
      },
    ],
    ontologyClosure: [{
      releaseId: ONTOLOGY_RELEASE,
      assetId: 'ontology.gapc.p003',
      version: '0.1.0',
      digest: ONTOLOGY_DIGEST,
      dependencyClosure: { tools: [] },
    }],
  };
  await client.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code)
     VALUES ($1,'Skill',$2,'u.publisher',$3,'active','skill','skill')`,
    [spec.skillAsset, spec.skillAsset, TENANT],
  );
  await client.query(
    `INSERT INTO asset_version
       (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, status, lifecycle_state, approval_id, asset_type_code)
     VALUES ($1,$2,'1.0.0',$3,'{}','[]','{}',$4,'u.publisher','ACTIVE',$5,$6,'skill')`,
    [spec.skillRelease, spec.skillAsset, spec.skillDigest, spec.lifecycle === 'PUBLISHED' ? 'passed' : null, spec.lifecycle, spec.approval],
  );
  await client.query(
    `INSERT INTO role_definition (id, name, tenant_id, status) VALUES ($1,$2,$3,'active')`,
    [spec.roleId, spec.roleId, TENANT],
  );
  await client.query(
    `INSERT INTO role_package (id, role_id, version_label, assets, policies, evaluation, content_digest, dependency_manifest)
     VALUES ($1,$2,'1.0.0','{}','{}','{}',$3,$4::jsonb)`,
    [spec.packageId, spec.roleId, spec.packageDigest, JSON.stringify(manifest)],
  );
}

before(async () => {
  process.env.MARKET_LISTING_ENABLED = 'true';
  const externalUrl = process.env.GAPC_P0_03_PG_URL;
  if (externalUrl) {
    const client = new Client({ connectionString: externalUrl });
    await client.connect();
    await applyFiles(client);
    await seed(client);
    await client.end();
    pool = new Pool({ connectionString: externalUrl, max: 8 });
    connect = { connectionString: externalUrl };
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
    connect = { host: 'localhost', port: epg.options.port, user: USER, password: PASS };
    const client = epg.track(new Client({ ...connect, database: DB }));
    await client.connect();
    await applyFiles(client);
    await seed(client);
    await client.end();
    pool = epg.track(new Pool({ ...connect, database: DB, max: 8 }));
  }
  reviewClient = new MockSecApprovalClient();
  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const tenantId = String(req.headers['x-tenant-id'] ?? TENANT);
    req.auth = {
      userId: String(req.headers['x-principal'] ?? 'u.publisher'),
      roles: ['publisher'],
      tenantIds: [tenantId],
      defaultTenantId: tenantId,
      actions: String(req.headers['x-actions'] ?? 'mkt.listing.create,mkt.listing.submit,mkt.catalog.read').split(','),
    };
  });
  registerListingApi(app, pool, { reviewClient, enabled: () => isMarketListingEnabled() });
  await app.ready();
}, { timeout: 180_000 });

async function seed(client) {
  await client.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code)
     VALUES ('ontology.gapc.p003','Ontology','Pinned ontology','u.publisher',$1,'active','ontology','ontology')`,
    [TENANT],
  );
  await client.query(
    `INSERT INTO asset_version
       (id, asset_id, version, content_digest, compiled_digest, schema, deps, acl, eval_status, created_by, status, lifecycle_state, approval_id, asset_type_code)
     VALUES ($1,'ontology.gapc.p003','0.1.0',$2,$2,'{}','[]','{}','passed','u.publisher','ACTIVE','PUBLISHED','apr.gapc.p003.ont','ontology')`,
    [ONTOLOGY_RELEASE, ONTOLOGY_DIGEST],
  );
  await client.query(
    `INSERT INTO ontology_spec
       (asset_version_id, tenant_id, schema_version, compiler_version, source_digest, compiled_digest, content_digest, compiled_json, dependency_closure, tool_refs)
     VALUES ($1,$2,'eaagp.ontology/v1','ontology-compiler/0.1.0',$3,$4,$4,$5::jsonb,'{"tools":[]}'::jsonb,'[]'::jsonb)`,
    [ONTOLOGY_RELEASE, TENANT, digestContent({ source: ONTOLOGY_RELEASE }), ONTOLOGY_DIGEST, JSON.stringify(COMPILED)],
  );
  await seedPackage(client, {
    packageId: GOOD_PACKAGE,
    roleId: 'role.gapc.p003',
    packageDigest: PACKAGE_DIGEST,
    skillAsset: 'skill.gapc.p003',
    skillRelease: SKILL_RELEASE,
    skillDigest: SERVER_DIGEST,
    lifecycle: 'PUBLISHED',
    approval: 'apr.gapc.p003.skill',
  });
  await seedPackage(client, {
    packageId: OPEN_PACKAGE,
    roleId: 'role.gapc.p003.open',
    packageDigest: OPEN_PACKAGE_DIGEST,
    skillAsset: 'skill.gapc.p003.open',
    skillRelease: OPEN_RELEASE,
    skillDigest: OPEN_DIGEST,
    lifecycle: 'DRAFT',
    approval: null,
  });
}

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  if (!process.env.GAPC_P0_03_PG_URL) {
    try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* 隔离目录可能仍被占用 */ }
  }
});

function headers() {
  return {
    'x-principal': 'u.publisher',
    'x-tenant-id': TENANT,
    'x-actions': 'mkt.listing.create,mkt.listing.submit,mkt.catalog.read',
  };
}

async function createListing(source) {
  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/market/listings',
    headers: headers(),
    payload: {
      title: 'GAPC P0-03',
      summary: 'authority reconcile',
      source,
    },
  });
  assert.equal(response.statusCode, 201, response.body);
  return response.json();
}

async function submit(created) {
  return app.inject({
    method: 'POST',
    url: `/api/v1/market/listings/${created.listingId}/revisions/lrev_001/submit`,
    headers: headers(),
    payload: { expectedRevisionDigest: created.currentRevision.revisionDigest },
  });
}

async function revisionRows(listingId) {
  const { rows } = await pool.query(
    `SELECT revision_no, status, release_id, release_content_digest, package_digest,
            source_frozen, dependencies_closed, evaluation_status, authority_reconciled
       FROM market_listing_revision WHERE listing_id=$1 ORDER BY revision_no`,
    [listingId],
  );
  return rows;
}

test('v79 默认 false，旧行保持 false，跳过 v72–v78 仍可重放', async () => {
  const sql = readFileSync(new URL(`../db/${V79}`, import.meta.url), 'utf8');
  const executable = sql.replace(/--[^\n]*/g, '');
  assert.match(executable, /ADD COLUMN IF NOT EXISTS authority_reconciled BOOLEAN NOT NULL DEFAULT false/);
  assert.doesNotMatch(executable, /\bUPDATE\b/i);
  assert.doesNotMatch(executable, /\bDELETE\b/i);
  assert.doesNotMatch(executable, /role_package/i);
  const registry = readFileSync(new URL('../db/migrations.mjs', import.meta.url), 'utf8');
  const { migrations } = await import('../db/migrations.mjs');
  const v79Index = migrations.indexOf(V79);
  assert.equal(migrations[v79Index - 1], V78);
  assert.ok(migrations.indexOf(MARKET) < migrations.indexOf(V59));
  assert.ok(migrations.indexOf(V59) < v79Index);
  const listingSource = readFileSync(new URL('../src/market/listing.ts', import.meta.url), 'utf8');
  assert.equal(/consumable\s*:/.test(listingSource), false);
  assert.equal(listingSource.includes('准入'), false);

  const column = (await pool.query(
    `SELECT is_nullable, column_default FROM information_schema.columns
      WHERE table_name='market_listing_revision' AND column_name='authority_reconciled'`,
  )).rows[0];
  assert.equal(column.is_nullable, 'NO');
  assert.match(String(column.column_default), /false/i);

  const admin = new Client(configFor(process.env.GAPC_P0_03_PG_URL ? new URL(process.env.GAPC_P0_03_PG_URL).pathname.slice(1) : DB));
  await admin.connect();
  await admin.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid <> pg_backend_pid()`, [SUBSET_DB]);
  await admin.query(`DROP DATABASE IF EXISTS ${SUBSET_DB}`);
  await admin.query(`CREATE DATABASE ${SUBSET_DB}`);
  await admin.end();

  const subset = new Client(configFor(SUBSET_DB));
  await subset.connect();
  const marketIndex = migrations.indexOf(MARKET);
  await applyFiles(subset, migrations.slice(0, marketIndex + 1));
  await subset.query(`INSERT INTO market_listing (id, tenant_id, publisher_id) VALUES ('lst_old','tenant-a','u.old')`);
  await subset.query(
    `INSERT INTO market_listing_revision (id, listing_id, tenant_id, revision_no, revision_digest)
     VALUES ('lrr_old','lst_old','tenant-a','lrev_001','sha256:old')`,
  );
  await applyFiles(subset, [V79]);
  const aged = (await subset.query(`SELECT authority_reconciled FROM market_listing_revision WHERE id='lrr_old'`)).rows[0];
  assert.equal(aged.authority_reconciled, false);
  assert.equal(revisionIsAuthorityReconciledSource({ authorityReconciled: aged.authority_reconciled }), false);
  await applyFiles(subset, [V79]);
  const replayed = (await subset.query(`SELECT authority_reconciled FROM market_listing_revision WHERE id='lrr_old'`)).rows[0];
  assert.equal(replayed.authority_reconciled, false);
  await subset.end();
});

test('提交后的 revision 采用服务器回读，自报标志被忽略', async () => {
  const authority = await readAuthoritativeAssetRelease(pool, SKILL_RELEASE, [TENANT], null);
  assert.equal(authority.digest, SERVER_DIGEST);
  assert.equal(authority.releaseId, SKILL_RELEASE);
  assert.equal(authority.freezeStatus, 'PUBLISHED');
  const sent = {
    rolePackageId: GOOD_PACKAGE,
    releaseId: SKILL_RELEASE,
    frozen: false,
    dependenciesClosed: false,
    evaluationStatus: 'STALE',
    screenshotRefs: ['asset://screenshots/p003.png'],
  };
  assert.equal(Object.hasOwn(sent, 'releaseContentDigest'), false);
  assert.equal(Object.hasOwn(sent, 'packageDigest'), false);
  const created = await createListing(sent);
  assert.equal(created.currentRevision.authorityReconciled, false);
  assert.equal(revisionIsAuthorityReconciledSource(created.currentRevision), false);
  assert.equal(created.currentRevision.source.frozen, false);
  assert.equal(created.currentRevision.source.evaluationStatus, 'STALE');
  const callsBefore = reviewClient.createCallCount;
  const submitted = await submit(created);
  assert.equal(submitted.statusCode, 202, submitted.body);
  const body = submitted.json();
  assert.equal(body.status, 'IN_REVIEW');
  assert.equal(body.currentRevision.revisionNo, 'lrev_002');
  assert.equal(body.currentRevision.authorityReconciled, true);
  assert.equal(revisionIsAuthorityReconciledSource(body.currentRevision), true);
  assert.equal(body.currentRevision.source.releaseId, authority.releaseId);
  assert.equal(body.currentRevision.source.releaseContentDigest, authority.digest);
  assert.equal(body.currentRevision.source.packageDigest, PACKAGE_DIGEST);
  assert.equal(body.currentRevision.source.frozen, true);
  assert.equal(body.currentRevision.source.dependenciesClosed, true);
  assert.equal(body.currentRevision.source.evaluationStatus, 'PASSED');
  assert.equal(JSON.stringify(body).includes('consumable'), false);
  assert.equal(JSON.stringify(body).includes(CLAIMED_DIGEST), false);
  assert.equal(reviewClient.createCallCount, callsBefore + 1);
  const call = reviewClient.calls.filter((item) => item.type === 'create').at(-1);
  assert.equal(call.input.payload.source.releaseContentDigest, authority.digest);
  assert.equal(call.input.payload.source.releaseId, authority.releaseId);
  assert.equal(call.input.payload.source.evaluationStatus, 'PASSED');

  const rows = await revisionRows(created.listingId);
  const draft = rows.find((row) => row.revision_no === 'lrev_001');
  const submittedRow = rows.find((row) => row.revision_no === 'lrev_002');
  assert.equal(draft.status, 'SUPERSEDED');
  assert.equal(draft.authority_reconciled, false);
  assert.equal(draft.source_frozen, false);
  assert.equal(draft.evaluation_status, 'STALE');
  assert.equal(submittedRow.status, 'SUBMITTED');
  assert.equal(submittedRow.authority_reconciled, true);
  assert.equal(submittedRow.release_id, authority.releaseId);
  assert.equal(submittedRow.release_content_digest, authority.digest);
  assert.equal(submittedRow.package_digest, PACKAGE_DIGEST);
  assert.equal(submittedRow.source_frozen, true);
  assert.equal(submittedRow.dependencies_closed, true);
  assert.equal(submittedRow.evaluation_status, 'PASSED');
  assert.equal(revisionIsAuthorityReconciledSource(null), false);
  assert.equal(revisionIsAuthorityReconciledSource({ authorityReconciled: false }), false);
});

test('自报 frozen=true 但服务器未冻结：无新提交，拒绝体不采纳自报 digest，审计追加', async () => {
  const created = await createListing({
    rolePackageId: OPEN_PACKAGE,
    releaseId: OPEN_RELEASE,
    releaseContentDigest: CLAIMED_DIGEST,
    packageDigest: CLAIMED_PACKAGE,
    frozen: true,
    dependenciesClosed: true,
    evaluationStatus: 'PASSED',
  });
  const callsBefore = reviewClient.createCallCount;
  const rejected = await submit(created);
  assert.equal(rejected.statusCode, 409, rejected.body);
  const body = rejected.json();
  assert.equal(body.error.code, 'LISTING_AUTHORITY_NOT_FROZEN');
  assert.equal(body.error.details.claimedDigestAccepted, false);
  assert.equal(body.error.details.authorityReconciled, false);
  assert.equal(body.error.details.authoritativeDigest, undefined);
  const serialized = JSON.stringify(body);
  assert.equal(serialized.includes(CLAIMED_DIGEST), false);
  assert.equal(serialized.includes(CLAIMED_PACKAGE), false);
  assert.equal(serialized.includes(OPEN_DIGEST), false);
  assert.equal(serialized.includes('consumable'), false);
  assert.equal(reviewClient.createCallCount, callsBefore);
  const listing = (await pool.query('SELECT status FROM market_listing WHERE id=$1', [created.listingId])).rows[0];
  assert.equal(listing.status, 'DRAFT');
  const rows = await revisionRows(created.listingId);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'DRAFT');
  assert.equal(rows[0].authority_reconciled, false);
  assert.equal(rows.filter((row) => row.status === 'SUBMITTED').length, 0);
  assert.equal(revisionIsAuthorityReconciledSource({ authorityReconciled: rows[0].authority_reconciled }), false);
  const audit = (await pool.query(
    `SELECT id, user_id, action, allowed, data_scope FROM authz_log
      WHERE resource=$1 AND action='mkt.listing.authority.reconcile' ORDER BY id`,
    [`market:listing:${created.listingId}`],
  )).rows;
  assert.equal(audit.length, 1);
  assert.equal(audit[0].allowed, false);
  assert.equal(audit[0].user_id, 'u.publisher');
  const scope = JSON.parse(audit[0].data_scope);
  assert.equal(scope.event, 'listing.authority.reconcile.failed');
  assert.equal(scope.table, 'authz_log');
  assert.equal(scope.code, 'LISTING_AUTHORITY_NOT_FROZEN');
  assert.equal(scope.authorityReconciled, false);
  assert.equal(scope.claimedDigestAccepted, false);
  assert.equal(scope.rolePackageId, OPEN_PACKAGE);
  assert.equal(scope.selfReportedDigestRecorded, false);
  assert.equal(JSON.stringify(scope).includes(CLAIMED_DIGEST), false);
  assert.equal(JSON.stringify(scope).includes(OPEN_DIGEST), false);
  return { listingId: created.listingId, first: audit[0] };
});

test('同一 listing 连续两次自报 digest 对不上：两次都拒绝，审计追加第二行且第一行不改', async () => {
  const created = await createListing({
    rolePackageId: GOOD_PACKAGE,
    releaseId: SKILL_RELEASE,
    releaseContentDigest: CLAIMED_DIGEST,
    packageDigest: PACKAGE_DIGEST,
    frozen: true,
    dependenciesClosed: true,
    evaluationStatus: 'PASSED',
  });
  const rejected = await submit(created);
  assert.equal(rejected.statusCode, 409, rejected.body);
  const body = rejected.json();
  assert.equal(body.error.code, 'LISTING_AUTHORITY_DIGEST_MISMATCH');
  assert.equal(body.error.details.authoritativeDigest, SERVER_DIGEST);
  assert.equal(body.error.details.claimedDigestAccepted, false);
  assert.equal(JSON.stringify(body).includes(CLAIMED_DIGEST), false);
  assert.equal(JSON.stringify(body).includes('consumable'), false);
  const rows = await revisionRows(created.listingId);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'DRAFT');
  assert.equal(rows[0].authority_reconciled, false);
  assert.equal((await pool.query('SELECT status FROM market_listing WHERE id=$1', [created.listingId])).rows[0].status, 'DRAFT');

  const updated = await app.inject({
    method: 'PUT',
    url: `/api/v1/market/listings/${created.listingId}/revisions/lrev_001`,
    headers: {
      ...headers(),
      'x-actions': 'mkt.listing.create,mkt.listing.update,mkt.listing.submit,mkt.catalog.read',
    },
    payload: {
      title: 'GAPC P0-03',
      summary: 'authority reconcile',
      expectedRevisionDigest: created.currentRevision.revisionDigest,
      source: {
        rolePackageId: GOOD_PACKAGE,
        releaseId: SKILL_RELEASE,
        releaseContentDigest: SERVER_DIGEST,
        packageDigest: CLAIMED_PACKAGE,
        frozen: true,
        dependenciesClosed: true,
        evaluationStatus: 'PASSED',
      },
    },
  });
  assert.equal(updated.statusCode, 200, updated.body);
  const nextDigest = updated.json().currentRevision.revisionDigest;
  assert.notEqual(nextDigest, created.currentRevision.revisionDigest);
  const packageRejected = await app.inject({
    method: 'POST',
    url: `/api/v1/market/listings/${created.listingId}/revisions/lrev_001/submit`,
    headers: headers(),
    payload: { expectedRevisionDigest: nextDigest },
  });
  assert.equal(packageRejected.statusCode, 409, packageRejected.body);
  assert.equal(packageRejected.json().error.code, 'LISTING_AUTHORITY_DIGEST_MISMATCH');
  assert.equal(packageRejected.json().error.details.authoritativePackageDigest, PACKAGE_DIGEST);
  assert.equal(JSON.stringify(packageRejected.json()).includes(CLAIMED_PACKAGE), false);
  assert.equal(JSON.stringify(packageRejected.json()).includes('consumable'), false);
  const afterRows = await revisionRows(created.listingId);
  assert.equal(afterRows.length, 1);
  assert.equal(afterRows[0].status, 'DRAFT');
  assert.equal(afterRows[0].authority_reconciled, false);
  assert.equal(afterRows.filter((row) => row.status === 'SUBMITTED').length, 0);
  assert.equal((await pool.query('SELECT status FROM market_listing WHERE id=$1', [created.listingId])).rows[0].status, 'DRAFT');

  const audit = (await pool.query(
    `SELECT id, user_id, action, allowed, data_scope FROM authz_log
      WHERE resource=$1 AND action='mkt.listing.authority.reconcile' ORDER BY id`,
    [`market:listing:${created.listingId}`],
  )).rows;
  assert.equal(audit.length, 2);
  assert.equal(audit[0].allowed, false);
  assert.equal(audit[1].allowed, false);
  assert.equal(audit[0].user_id, 'u.publisher');
  assert.equal(audit[1].user_id, 'u.publisher');
  assert.equal(audit[0].action, 'mkt.listing.authority.reconcile');
  assert.ok(Number(audit[1].id) > Number(audit[0].id));
  const firstScope = JSON.parse(audit[0].data_scope);
  const secondScope = JSON.parse(audit[1].data_scope);
  assert.equal(firstScope.event, 'listing.authority.reconcile.failed');
  assert.equal(firstScope.table, 'authz_log');
  assert.equal(firstScope.listingId, created.listingId);
  assert.equal(firstScope.revisionNo, 'lrev_001');
  assert.equal(firstScope.code, 'LISTING_AUTHORITY_DIGEST_MISMATCH');
  assert.equal(firstScope.authoritativeDigest, SERVER_DIGEST);
  assert.equal(firstScope.authoritativePackageDigest, null);
  assert.equal(firstScope.authorityReconciled, false);
  assert.equal(firstScope.claimedDigestAccepted, false);
  assert.equal(firstScope.rolePackageId, GOOD_PACKAGE);
  assert.equal(firstScope.selfReportedDigestRecorded, false);
  assert.equal(JSON.stringify(firstScope).includes(CLAIMED_DIGEST), false);
  assert.equal(secondScope.event, 'listing.authority.reconcile.failed');
  assert.equal(secondScope.table, 'authz_log');
  assert.equal(secondScope.listingId, created.listingId);
  assert.equal(secondScope.revisionNo, 'lrev_001');
  assert.equal(secondScope.code, 'LISTING_AUTHORITY_DIGEST_MISMATCH');
  assert.equal(secondScope.authoritativePackageDigest, PACKAGE_DIGEST);
  assert.equal(secondScope.authoritativeDigest, null);
  assert.equal(secondScope.authorityReconciled, false);
  assert.equal(secondScope.claimedDigestAccepted, false);
  assert.equal(secondScope.rolePackageId, GOOD_PACKAGE);
  assert.equal(secondScope.selfReportedDigestRecorded, false);
  assert.equal(JSON.stringify(secondScope).includes(CLAIMED_PACKAGE), false);
  assert.notEqual(audit[0].data_scope, audit[1].data_scope);
  const again = (await pool.query('SELECT data_scope FROM authz_log WHERE id=$1', [audit[0].id])).rows[0];
  assert.equal(again.data_scope, audit[0].data_scope);
});
