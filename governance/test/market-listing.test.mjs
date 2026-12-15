// T4-MKT S1: Listing / ListingRevision backend skeleton (isolated PG, E2).
// Revision numbering in these fixtures is scheme A (lrev_001 draft, first
// submit lrev_002). This is pending OQ-12 confirmation.
// Actions mkt.listing.create/update/submit/unlist and mkt.catalog.read are
// pending SEC freeze (action-registry v2 status=proposed). Tests do not use
// unregistered mkt.listing.read, mkt.install.* writes, or G-09 / mkt.task.start.
// Run with official Node first on PATH, from the governance/ package (tsx is installed there), e.g. in PowerShell:
//   $env:PATH = "C:\\Program Files\\nodejs;" + $env:PATH
//   Set-Location "E:\\work\\deepseek harness\\governance"
//   & "C:\\Program Files\\nodejs\\node.exe" --import tsx --test test/market-listing.test.mjs
// Optional: TEST_PG_PORT_MARKET_LISTING overrides the dynamically allocated PG port.
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { digestContent } from '../src/compiler.ts';
import { Client, Pool } from 'pg';
import { registerListingApi } from '../src/market/listing-api.ts';
import { MockSecApprovalClient } from '../src/market/listing-review-client.ts';
import { isMarketListingEnabled, listRevisions } from '../src/market/listing.ts';

let PORT;

async function allocateFreePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

const DB = 'mfg_market_listing_test';
const USER = 'mfg';
const PASS = 'mfg';
const HERE = dirname(fileURLToPath(import.meta.url));
const MARKET_MIGRATION = 'migration-v31-market-listing.sql';

let epg;
let pool;
let app;
let reviewClient;
let writesEnabled = true;

const ALL_WRITE_ACTIONS = 'mkt.listing.create,mkt.listing.update,mkt.listing.submit,mkt.listing.unlist,mkt.catalog.read';

function headers(overrides = {}) {
  return {
    'x-principal': 'u.publisher',
    'x-tenant-id': 'tenant-a',
    'x-actions': ALL_WRITE_ACTIONS,
    ...overrides,
  };
}

async function makeApp(pool) {
  const instance = Fastify({ logger: false });
  instance.addHook('onRequest', async (req) => {
    const userId = String(req.headers['x-principal'] ?? 'u.publisher');
    const tenantId = String(req.headers['x-tenant-id'] ?? 'tenant-a');
    const memberHeader = req.headers['x-member-tenants'];
    const tenantIds = typeof memberHeader === 'string'
      ? memberHeader.split(',').map((part) => part.trim()).filter(Boolean)
      : [tenantId];
    const actions = String(req.headers['x-actions'] ?? ALL_WRITE_ACTIONS).split(',').filter(Boolean);
    req.auth = { userId, roles: ['publisher'], tenantIds, defaultTenantId: tenantIds[0] ?? tenantId, actions };
  });
  reviewClient = new MockSecApprovalClient();
  registerListingApi(instance, pool, {
    reviewClient,
    enabled: () => writesEnabled && isMarketListingEnabled(),
  });
  await instance.ready();
  return instance;
}

const inject = (options) => app.inject(options);

const readySource = {
  rolePackageId: 'rp.qa@1.0.0',
  packageDigest: 'sha256:pkg',
  releaseId: 'rel.qa',
  releaseContentDigest: 'sha256:rel',
  evaluationRunId: 'evr.qa',
  evaluationDigest: 'sha256:evr',
  screenshotRefs: ['asset://screenshots/qa-1.png'],
  frozen: true,
  dependenciesClosed: true,
  evaluationStatus: 'PASSED',
};

async function createDraft(overrides = {}) {
  const response = await inject({
    method: 'POST',
    url: '/api/v1/market/listings',
    headers: headers(overrides.headers),
    payload: {
      title: '质量异常分析能力包',
      edition: '1.0',
      summary: '条目：质量异常分析 Agent 能力包',
      domain: 'quality',
      source: readySource,
      executionModes: 'SESSION',
      ...overrides.payload,
    },
  });
  assert.equal(response.statusCode, 201, response.body);
  return response.json();
}

async function markPublished(listingId) {
  // S1 has no real SEC decide / publish API. Tests promote a submitted
  // row to PUBLISHED with SQL so unlist/catalog can be exercised.
  await pool.query("UPDATE market_listing SET status='PUBLISHED', updated_at=now() WHERE id=$1", [listingId]);
}

async function applyMigrationFiles(client) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations } = await import('../db/migrations.mjs');
  const files = [...migrations, MARKET_MIGRATION];
  for (const file of files) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await client.query(statement);
    }
  }
}

async function seedListingAuthority(db) {
  const compiled = { toolRefs: [] };
  const ontologyDigest = digestContent(compiled);
  const ontologyRelease = 'assetv_qa_listing_ont';
  const manifest = {
    schemaVersion: 'eaagp.role-package-authority/v1',
    entries: [
      { usageType: 'skills', releaseId: 'rel.qa', assetId: 'skill.qa.listing', version: '1.0.0', digest: 'sha256:rel', freezeStatus: 'PUBLISHED' },
      { usageType: 'ontologies', releaseId: ontologyRelease, assetId: 'ontology.qa.listing', version: '0.1.0', digest: ontologyDigest, freezeStatus: 'PUBLISHED' },
    ],
    ontologyClosure: [
      { releaseId: ontologyRelease, assetId: 'ontology.qa.listing', version: '0.1.0', digest: ontologyDigest, dependencyClosure: { tools: [] } },
    ],
  };
  await db.query('DELETE FROM role_package WHERE id=$1', ['rp.qa@1.0.0']);
  await db.query('DELETE FROM ontology_spec WHERE asset_version_id=$1', [ontologyRelease]);
  await db.query('DELETE FROM asset_version WHERE id = ANY($1::text[])', [['rel.qa', ontologyRelease]]);
  await db.query('DELETE FROM asset_definition WHERE id = ANY($1::text[])', [['skill.qa.listing', 'ontology.qa.listing']]);
  await db.query('DELETE FROM role_definition WHERE id=$1', ['role.qa.listing']);
  await db.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code)
     VALUES
       ('skill.qa.listing','Skill','QA skill','u.publisher','tenant-a','active','skill','skill'),
       ('ontology.qa.listing','Ontology','QA ontology','u.publisher','tenant-a','active','ontology','ontology')`,
  );
  await db.query(
    `INSERT INTO asset_version
       (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, status, lifecycle_state, approval_id, asset_type_code)
     VALUES ('rel.qa','skill.qa.listing','1.0.0','sha256:rel','{}','[]','{}','passed','u.publisher','ACTIVE','PUBLISHED','apr.qa.listing','skill')`,
  );
  await db.query(
    `INSERT INTO asset_version
       (id, asset_id, version, content_digest, compiled_digest, schema, deps, acl, eval_status, created_by, status, lifecycle_state, approval_id, asset_type_code)
     VALUES ($1,'ontology.qa.listing','0.1.0',$2,$2,'{}','[]','{}','passed','u.publisher','ACTIVE','PUBLISHED','apr.qa.listing.ont','ontology')`,
    [ontologyRelease, ontologyDigest],
  );
  await db.query(
    `INSERT INTO ontology_spec
       (asset_version_id, tenant_id, schema_version, compiler_version, source_digest, compiled_digest, content_digest, compiled_json, dependency_closure, tool_refs)
     VALUES ($1,'tenant-a','eaagp.ontology/v1','ontology-compiler/0.1.0',$2,$3,$3,$4::jsonb,'{"tools":[]}'::jsonb,'[]'::jsonb)`,
    [ontologyRelease, digestContent({ source: ontologyRelease }), ontologyDigest, JSON.stringify(compiled)],
  );
  await db.query(
    `INSERT INTO role_definition (id, name, tenant_id, status) VALUES ('role.qa.listing','QA listing','tenant-a','active')`,
  );
  await db.query(
    `INSERT INTO role_package (id, role_id, version_label, assets, policies, evaluation, content_digest, dependency_manifest)
     VALUES ('rp.qa@1.0.0','role.qa.listing','1.0.0','{}','{}','{}','sha256:pkg',$1::jsonb)`,
    [JSON.stringify(manifest)],
  );
}

before(async () => {
  try {
    PORT = process.env.TEST_PG_PORT_MARKET_LISTING
      ? Number(process.env.TEST_PG_PORT_MARKET_LISTING)
      : await allocateFreePort();
    process.env.MARKET_LISTING_ENABLED = 'true';
    writesEnabled = true;
    if (process.env.MARKET_LISTING_PG_URL) {
      const client = new Client({ connectionString: process.env.MARKET_LISTING_PG_URL });
      await client.connect();
      await applyMigrationFiles(client);
      await client.end();
      pool = new Pool({ connectionString: process.env.MARKET_LISTING_PG_URL, max: 4 });
      await seedListingAuthority(pool);
      app = await makeApp(pool);
      return;
    }
    epg = new EmbeddedPostgres({
      databaseDir: join(HERE, `../.pgdata-test-market-listing-${process.pid}`),
      user: USER,
      password: PASS,
      port: PORT,
      persistent: false,
    });
    await epg.initialise();
    await epg.start();
    await epg.createDatabase(DB);

    const client = new Client({ host: 'localhost', port: PORT, user: USER, password: PASS, database: DB });
    await client.connect();
    await applyMigrationFiles(client);
    await client.end();
    pool = new Pool({ host: 'localhost', port: PORT, user: USER, password: PASS, database: DB, max: 4 });
    await seedListingAuthority(pool);
    app = await makeApp(pool);
  } catch (error) {
    // Explicit exitCode so a failed before hook cannot look like success,
    // including under wrappers that would otherwise leave process.exitCode at 0.
    process.exitCode = 1;
    throw error;
  }
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
});

test('same tenant can create a listing and draft revision lrev_001; CAS conflict returns 409 and does not overwrite', async () => {
  const created = await createDraft({ payload: { title: 'CAS 条目' } });
  assert.match(created.listingId, /^lst_/);
  assert.equal(created.status, 'DRAFT');
  assert.equal(created.tenantId, 'tenant-a');
  assert.equal(created.currentRevisionNo, 'lrev_001');
  assert.equal(created.currentRevision.revisionNo, 'lrev_001');
  assert.equal(created.currentRevision.status, 'DRAFT');
  assert.equal(created.currentRevision.casVersion, 1);
  assert.match(created.currentRevision.revisionDigest, /^sha256:/);
  const digest = created.currentRevision.revisionDigest;

  const saved = await inject({
    method: 'PUT',
    url: `/api/v1/market/listings/${created.listingId}/revisions/lrev_001`,
    headers: { ...headers(), 'if-match': digest },
    payload: { title: 'CAS 条目 v2', expectedRevisionDigest: digest },
  });
  assert.equal(saved.statusCode, 200, saved.body);
  const after = saved.json();
  assert.equal(after.currentRevision.title, 'CAS 条目 v2');
  assert.equal(after.currentRevision.casVersion, 2);
  assert.notEqual(after.currentRevision.revisionDigest, digest);

  const stale = await inject({
    method: 'PUT',
    url: `/api/v1/market/listings/${created.listingId}/revisions/lrev_001`,
    headers: { ...headers(), 'if-match': digest },
    payload: { title: 'should not land', expectedRevisionDigest: digest },
  });
  assert.equal(stale.statusCode, 409, stale.body);
  assert.equal(stale.json().error.code, 'REVISION_CAS_CONFLICT');
  assert.ok(stale.json().error.requestId);

  const persisted = await inject({
    method: 'GET',
    url: `/api/v1/market/listings/${created.listingId}`,
    headers: headers(),
  });
  assert.equal(persisted.statusCode, 200, persisted.body);
  assert.equal(persisted.json().currentRevision.title, 'CAS 条目 v2');
  assert.notEqual(persisted.json().currentRevision.title, 'should not land');
});

test('sources store references only; market tables have no binary columns and reject binary screenshot payloads (D1)', async () => {
  const created = await createDraft({
    payload: {
      source: { ...readySource, screenshotRefs: ['asset://screenshots/only-a-ref.png'] },
    },
  });
  const source = created.currentRevision.source;
  assert.equal(source.rolePackageId, 'rp.qa@1.0.0');
  assert.equal(source.releaseId, 'rel.qa');
  assert.equal(source.evaluationRunId, 'evr.qa');
  assert.deepEqual(source.screenshotRefs, ['asset://screenshots/only-a-ref.png']);
  assert.equal(source.packageDigest, 'sha256:pkg');
  assert.equal(created.currentRevision.authorityReconciled, false);

  const columns = await pool.query(`
    SELECT table_name, column_name, data_type
    FROM information_schema.columns
    WHERE table_schema='public' AND table_name IN ('market_listing','market_listing_revision')
  `);
  const binary = columns.rows.filter((row) => ['bytea', 'blob'].includes(row.data_type));
  assert.deepEqual(binary, []);
  const names = columns.rows.map((row) => row.column_name);
  assert.ok(!names.includes('position'));
  assert.ok(!names.includes('usable_in_dsh'));

  const bad = await inject({
    method: 'POST',
    url: '/api/v1/market/listings',
    headers: headers(),
    payload: {
      title: 'binary should fail',
      source: { ...readySource, screenshotRefs: [{ data: Buffer.from('PNG').toString('base64') }] },
    },
  });
  assert.equal(bad.statusCode, 400, bad.body);
  assert.equal(bad.json().error.code, 'SCREENSHOT_REFS_INVALID');
});

test('self-reported frozen, dependency, and evaluation flags are ignored when the server release is reconciled', async () => {
  async function submitWithSource(source) {
    const created = await createDraft({ payload: { source: { ...readySource, ...source } } });
    return inject({
      method: 'POST',
      url: `/api/v1/market/listings/${created.listingId}/revisions/lrev_001/submit`,
      headers: headers(),
      payload: { expectedRevisionDigest: created.currentRevision.revisionDigest },
    });
  }

  for (const source of [
    { frozen: false, dependenciesClosed: true, evaluationStatus: 'PASSED' },
    { frozen: true, dependenciesClosed: false, evaluationStatus: 'PASSED' },
    { frozen: true, dependenciesClosed: true, evaluationStatus: 'STALE' },
    { frozen: true, dependenciesClosed: true, evaluationStatus: 'FAILED' },
  ]) {
    const submitted = await submitWithSource(source);
    assert.equal(submitted.statusCode, 202, submitted.body);
    const revision = submitted.json().currentRevision;
    assert.equal(revision.authorityReconciled, true);
    assert.equal(revision.source.frozen, true);
    assert.equal(revision.source.dependenciesClosed, true);
    assert.equal(revision.source.evaluationStatus, 'PASSED');
    assert.equal(revision.source.releaseId, 'rel.qa');
    assert.equal(revision.source.releaseContentDigest, 'sha256:rel');
    assert.equal(revision.source.packageDigest, 'sha256:pkg');
  }
});

test('submit moves the listing to IN_REVIEW, creates lrev_002, calls the mock SEC client, and blocks self-review (SoD)', async () => {
  reviewClient.reset();
  const created = await createDraft({ payload: { title: '待审条目' } });
  const submitted = await inject({
    method: 'POST',
    url: `/api/v1/market/listings/${created.listingId}/revisions/lrev_001/submit`,
    headers: headers(),
    payload: { expectedRevisionDigest: created.currentRevision.revisionDigest },
  });
  assert.equal(submitted.statusCode, 202, submitted.body);
  const body = submitted.json();
  assert.equal(body.status, 'IN_REVIEW');
  // Scheme A (pending OQ-12): first submit is lrev_002.
  assert.equal(body.currentRevisionNo, 'lrev_002');
  assert.equal(body.currentRevision.revisionNo, 'lrev_002');
  assert.equal(body.currentRevision.status, 'SUBMITTED');
  assert.ok(body.currentRevision.approvalId);
  assert.match(body.currentRevision.payloadHash, /^sha256:[0-9a-f]{64}$/);

  assert.equal(reviewClient.createCallCount, 1);
  const call = reviewClient.calls.find((item) => item.type === 'create');
  assert.equal(call.result.kind, 'market-listing-review');
  assert.equal(call.result.status, 'PENDING');
  assert.equal(call.result.mock, true);
  assert.equal(call.result.payloadHash, body.currentRevision.payloadHash);
  assert.equal(call.input.payload.revisionNo, 'lrev_002');
  assert.equal(call.input.payload.schemaVersion, 'eaagp.listing-review-proposal/v1');

  const self = await reviewClient.decide({
    approvalId: body.currentRevision.approvalId,
    reviewerId: 'u.publisher',
    decision: 'APPROVE',
  }).then(() => null, (error) => error);
  assert.equal(self.code, 'SOD_VIOLATION');
  assert.equal(self.status, 403);

  const other = await reviewClient.decide({
    approvalId: body.currentRevision.approvalId,
    reviewerId: 'u.reviewer',
    decision: 'APPROVE',
  });
  assert.equal(other.sodPassed, true);
  assert.equal(other.mock, true);
  assert.equal(other.status, 'PENDING');
  assert.equal(reviewClient.getApproval(body.currentRevision.approvalId).status, 'PENDING');

  const history = await listRevisions(pool, { tenantId: 'tenant-a', listingId: created.listingId });
  assert.deepEqual(history.map((row) => row.revisionNo), ['lrev_001', 'lrev_002']);
  assert.equal(history[0].status, 'SUPERSEDED');
});

test('catalog and detail are tenant-scoped; cross-tenant and unlisted/hidden items return 404 without leaking existence', async () => {
  const created = await createDraft({ payload: { title: '目录条目' } });
  const submitted = await inject({
    method: 'POST',
    url: `/api/v1/market/listings/${created.listingId}/revisions/lrev_001/submit`,
    headers: headers(),
    payload: { expectedRevisionDigest: created.currentRevision.revisionDigest },
  });
  assert.equal(submitted.statusCode, 202, submitted.body);

  const beforePublish = await inject({
    method: 'GET',
    url: '/api/v1/market/listings',
    headers: headers({ 'x-principal': 'u.reader', 'x-actions': 'mkt.catalog.read' }),
  });
  assert.equal(beforePublish.statusCode, 200, beforePublish.body);
  assert.ok(!beforePublish.json().items.some((item) => item.listingId === created.listingId));

  const hiddenDetail = await inject({
    method: 'GET',
    url: `/api/v1/market/listings/${created.listingId}`,
    headers: headers({ 'x-principal': 'u.reader', 'x-actions': 'mkt.catalog.read' }),
  });
  assert.equal(hiddenDetail.statusCode, 404, hiddenDetail.body);
  assert.equal(hiddenDetail.json().error.code, 'LISTING_NOT_FOUND');

  await markPublished(created.listingId);

  const catalog = await inject({
    method: 'GET',
    url: '/api/v1/market/listings',
    headers: headers({ 'x-principal': 'u.reader', 'x-actions': 'mkt.catalog.read' }),
  });
  assert.equal(catalog.statusCode, 200, catalog.body);
  assert.ok(catalog.json().items.some((item) => item.listingId === created.listingId));
  assert.ok(Array.isArray(catalog.json().items));
  assert.ok('nextCursor' in catalog.json());

  const otherTenant = await inject({
    method: 'GET',
    url: `/api/v1/market/listings/${created.listingId}`,
    headers: headers({ 'x-principal': 'u.other', 'x-tenant-id': 'tenant-b', 'x-actions': 'mkt.catalog.read' }),
  });
  assert.equal(otherTenant.statusCode, 404, otherTenant.body);
  assert.equal(otherTenant.json().error.code, 'LISTING_NOT_FOUND');

  const otherCatalog = await inject({
    method: 'GET',
    url: '/api/v1/market/listings',
    headers: headers({ 'x-principal': 'u.other', 'x-tenant-id': 'tenant-b', 'x-actions': 'mkt.catalog.read' }),
  });
  assert.equal(otherCatalog.statusCode, 200, otherCatalog.body);
  assert.equal(otherCatalog.json().items.length, 0);
});

test('after unlist the item leaves the catalog, history revisions remain, and relist / new-revision APIs are absent or rejected', async () => {
  const created = await createDraft({ payload: { title: '即将下架的条目' } });
  const submitted = await inject({
    method: 'POST',
    url: `/api/v1/market/listings/${created.listingId}/revisions/lrev_001/submit`,
    headers: headers(),
    payload: { expectedRevisionDigest: created.currentRevision.revisionDigest },
  });
  assert.equal(submitted.statusCode, 202, submitted.body);
  await markPublished(created.listingId);

  const unlisted = await inject({
    method: 'POST',
    url: `/api/v1/market/listings/${created.listingId}/unlist`,
    headers: headers(),
    payload: { reason: '下架验证' },
  });
  assert.equal(unlisted.statusCode, 200, unlisted.body);
  assert.equal(unlisted.json().status, 'UNLISTED');

  const catalog = await inject({
    method: 'GET',
    url: '/api/v1/market/listings',
    headers: headers({ 'x-principal': 'u.reader', 'x-actions': 'mkt.catalog.read' }),
  });
  assert.ok(!catalog.json().items.some((item) => item.listingId === created.listingId));

  const leaked = await inject({
    method: 'GET',
    url: `/api/v1/market/listings/${created.listingId}`,
    headers: headers({ 'x-principal': 'u.reader', 'x-actions': 'mkt.catalog.read' }),
  });
  assert.equal(leaked.statusCode, 404, leaked.body);

  const history = await listRevisions(pool, { tenantId: 'tenant-a', listingId: created.listingId });
  assert.ok(history.length >= 2);
  assert.ok(history.some((row) => row.revisionNo === 'lrev_001'));
  assert.ok(history.some((row) => row.revisionNo === 'lrev_002'));

  const relist = await inject({
    method: 'POST',
    url: `/api/v1/market/listings/${created.listingId}/relist`,
    headers: headers(),
    payload: {},
  });
  assert.equal(relist.statusCode, 404, relist.body);

  const edit = await inject({
    method: 'PUT',
    url: `/api/v1/market/listings/${created.listingId}/revisions/lrev_001`,
    headers: { ...headers(), 'if-match': history[0].revisionDigest },
    payload: { title: '下架后再编辑', expectedRevisionDigest: history[0].revisionDigest },
  });
  assert.equal(edit.statusCode, 409, edit.body);
  assert.equal(edit.json().error.code, 'LISTING_UNLISTED');

  const resubmit = await inject({
    method: 'POST',
    url: `/api/v1/market/listings/${created.listingId}/revisions/lrev_001/submit`,
    headers: headers(),
    payload: { expectedRevisionDigest: history[0].revisionDigest },
  });
  assert.equal(resubmit.statusCode, 409, resubmit.body);
  assert.equal(resubmit.json().error.code, 'LISTING_UNLISTED');
});

test('reserved visibility column stays inert and has no API switch (OQ-05)', async () => {
  const created = await createDraft({ payload: { title: '可见性预留', visibility: 'PUBLIC' } });
  const stored = await pool.query('SELECT visibility FROM market_listing WHERE id=$1', [created.listingId]);
  assert.equal(stored.rows[0].visibility, null);

  await inject({
    method: 'POST',
    url: `/api/v1/market/listings/${created.listingId}/revisions/lrev_001/submit`,
    headers: headers(),
    payload: { expectedRevisionDigest: created.currentRevision.revisionDigest },
  });
  await markPublished(created.listingId);
  await pool.query("UPDATE market_listing SET visibility='ORG_POSITION' WHERE id=$1", [created.listingId]);

  const withFilter = await inject({
    method: 'GET',
    url: '/api/v1/market/listings?visibility=PUBLIC',
    headers: headers({ 'x-principal': 'u.reader', 'x-actions': 'mkt.catalog.read' }),
  });
  const withoutFilter = await inject({
    method: 'GET',
    url: '/api/v1/market/listings',
    headers: headers({ 'x-principal': 'u.reader', 'x-actions': 'mkt.catalog.read' }),
  });
  assert.equal(withFilter.statusCode, 200, withFilter.body);
  const idsWith = withFilter.json().items.map((item) => item.listingId).sort();
  const idsWithout = withoutFilter.json().items.map((item) => item.listingId).sort();
  assert.deepEqual(idsWith, idsWithout);
  assert.ok(idsWith.includes(created.listingId));
});

test('write APIs are unavailable when market.listing.enabled is off', async () => {
  const previous = process.env.MARKET_LISTING_ENABLED;
  process.env.MARKET_LISTING_ENABLED = 'false';
  // Keep writesEnabled true so 403 can only come from isMarketListingEnabled()
  // (the test app callback is writesEnabled && isMarketListingEnabled()).
  writesEnabled = true;
  try {
    const create = await inject({
      method: 'POST',
      url: '/api/v1/market/listings',
      headers: headers(),
      payload: { title: 'should be blocked', source: readySource },
    });
    assert.equal(create.statusCode, 403, create.body);
    assert.equal(create.json().error.code, 'FEATURE_DISABLED');

    const save = await inject({
      method: 'PUT',
      url: '/api/v1/market/listings/lst_missing/revisions/lrev_001',
      headers: { ...headers(), 'if-match': 'sha256:dead' },
      payload: { title: 'blocked', expectedRevisionDigest: 'sha256:dead' },
    });
    assert.equal(save.statusCode, 403, save.body);
    assert.equal(save.json().error.code, 'FEATURE_DISABLED');

    const submit = await inject({
      method: 'POST',
      url: '/api/v1/market/listings/lst_missing/revisions/lrev_001/submit',
      headers: headers(),
      payload: { expectedRevisionDigest: 'sha256:dead' },
    });
    assert.equal(submit.statusCode, 403, submit.body);

    const unlist = await inject({
      method: 'POST',
      url: '/api/v1/market/listings/lst_missing/unlist',
      headers: headers(),
      payload: {},
    });
    assert.equal(unlist.statusCode, 403, unlist.body);
  } finally {
    process.env.MARKET_LISTING_ENABLED = previous;
    writesEnabled = true;
  }
});

test('write APIs return AUTHZ_DENIED when the required action is missing', async () => {
  const create = await inject({
    method: 'POST',
    url: '/api/v1/market/listings',
    headers: headers({ 'x-actions': 'mkt.catalog.read' }),
    payload: { title: 'missing create action', source: readySource },
  });
  assert.equal(create.statusCode, 403, create.body);
  assert.equal(create.json().error.code, 'AUTHZ_DENIED');

  const created = await createDraft({ payload: { title: 'action gate' } });
  const digest = created.currentRevision.revisionDigest;
  const save = await inject({
    method: 'PUT',
    url: `/api/v1/market/listings/${created.listingId}/revisions/lrev_001`,
    headers: { ...headers({ 'x-actions': 'mkt.listing.create' }), 'if-match': digest },
    payload: { title: 'should be denied', expectedRevisionDigest: digest },
  });
  assert.equal(save.statusCode, 403, save.body);
  assert.equal(save.json().error.code, 'AUTHZ_DENIED');
});

test('caller claiming a tenant outside their membership is rejected with 403', async () => {
  const denied = await inject({
    method: 'POST',
    url: '/api/v1/market/listings',
    headers: headers({ 'x-tenant-id': 'tenant-b', 'x-member-tenants': 'tenant-a' }),
    payload: { title: 'claimed other tenant', source: readySource },
  });
  assert.equal(denied.statusCode, 403, denied.body);
  assert.equal(denied.json().error.code, 'AUTHZ_DENIED');
});

test('B11 scheme-a-draft accepts assetRefs: [], assets: [], or neither field', async () => {
  const createdRefs = await createDraft({ payload: { title: 'B11 assetRefs' } });
  const digestRefs = createdRefs.currentRevision.revisionDigest;
  const putRefs = await inject({
    method: 'PUT',
    url: `/api/v1/market/listings/${createdRefs.listingId}/scheme-a-draft`,
    headers: { ...headers(), 'if-match': digestRefs },
    payload: { title: 'B11 assetRefs saved', assetRefs: [], expectedRevisionDigest: digestRefs },
  });
  assert.equal(putRefs.statusCode, 200, putRefs.body);
  assert.equal(putRefs.json().currentRevision.title, 'B11 assetRefs saved');
  assert.equal(putRefs.json().currentRevisionNo, 'lrev_001');

  const createdAssets = await createDraft({ payload: { title: 'B11 assets' } });
  const digestAssets = createdAssets.currentRevision.revisionDigest;
  const putAssets = await inject({
    method: 'PUT',
    url: `/api/v1/market/listings/${createdAssets.listingId}/scheme-a-draft`,
    headers: { ...headers(), 'if-match': digestAssets },
    payload: { title: 'B11 assets saved', assets: [], expectedRevisionDigest: digestAssets },
  });
  assert.equal(putAssets.statusCode, 200, putAssets.body);
  assert.equal(putAssets.json().currentRevision.title, 'B11 assets saved');

  const createdMissing = await createDraft({ payload: { title: 'B11 missing both' } });
  const digestMissing = createdMissing.currentRevision.revisionDigest;
  const putMissing = await inject({
    method: 'PUT',
    url: `/api/v1/market/listings/${createdMissing.listingId}/scheme-a-draft`,
    headers: { ...headers(), 'if-match': digestMissing },
    payload: { title: 'B11 missing both saved', expectedRevisionDigest: digestMissing },
  });
  assert.equal(putMissing.statusCode, 200, putMissing.body);
  assert.equal(putMissing.json().currentRevision.title, 'B11 missing both saved');

  const createdCanon = await createDraft({ payload: { title: 'B11 canonical path' } });
  const digestCanon = createdCanon.currentRevision.revisionDigest;
  const putCanon = await inject({
    method: 'PUT',
    url: `/api/v1/market/listings/${createdCanon.listingId}/revisions/lrev_001`,
    headers: { ...headers(), 'if-match': digestCanon },
    payload: { title: 'B11 canonical saved', assetRefs: [], expectedRevisionDigest: digestCanon },
  });
  assert.equal(putCanon.statusCode, 200, putCanon.body);
  assert.equal(putCanon.json().currentRevision.title, 'B11 canonical saved');
});
