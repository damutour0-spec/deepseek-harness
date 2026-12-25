// GAPC-P0-04：新 Grant 钉住前再次回读 A/C。
// 未对账、digest 被改、单人批准、申请人自批都不进入 ACTIVE。
// 四眼（两名不同主体，申请人不在其中）之后，Grant 行的 release_id 与
// release_content_digest 等于这次服务器回读。请求自报 digest 不写入。
// 不改历史 Grant 的 digest，也不把已撤销的实验 Grant 改回 ACTIVE。
// 无新迁移。隔离库。设置 GAPC_P0_04_PG_URL 时用该库（本机优先 Postgres 16）；否则 embedded，证据里注明。
// 不写 release.CONSUMABLE，不称准入。
import assert from 'node:assert/strict';
import { describe, test, after, before } from 'node:test';
import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import Fastify from 'fastify';
import { Client, Pool } from 'pg';
import { bootEmbeddedPostgres, embeddedDataDir, freePort } from './embedded-pg-lifecycle.mjs';
import { digestContent } from '../src/compiler.ts';
import { readAuthoritativeAssetRelease } from '../src/release-authority-read.ts';
import { registerSecApprovals } from '../src/sec-approvals.ts';
import { registerGrantApi } from '../src/market/grant-api.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_gapc_p0_04';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = process.env.GAPC_P0_04_PGDATA_DIR || embeddedDataDir(HERE, 'gapc-p0-04');
const TENANT = 'tenant-gapc-p004';
const D = (char) => `sha256:${char.repeat(64)}`;
const SERVER_DIGEST = D('a');
const STORED_BAD = D('b');
const CLAIMED = D('c');
const PACKAGE_DIGEST = D('e');
const SKILL_RELEASE = 'rel_gapc_p004';
const SKILL_ASSET = 'skill.gapc.p004';
const ONTOLOGY_RELEASE = 'assetv_gapc_p004_ont';
const PACKAGE_ID = 'rpkg_gapc_p004';
const POSITION = 'pos.gapc.p004';
const COMPILED = { toolRefs: [] };
const ONTOLOGY_DIGEST = digestContent(COMPILED);
const ACTIONS = 'mkt.grant.request,mkt.grant.read,mkt.grant.revoke,mkt.grant.manage';

const capabilityManifest = {
  skills: [{ skillId: 'skill.gapc.p004', version: '1.0.0', contentDigest: D('1') }],
  tools: [],
  contexts: [],
  dataScopes: ['QMS-READ'],
};

let epg;
let pool;
let app;
let seq = 0;



async function applyMigrations(client) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations, ensureEaagpAppRole } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await client.query(statement);
    }
  }
}

function headers(overrides = {}) {
  return {
    'x-principal': 'u.requester',
    'x-roles': '',
    'x-tenants': TENANT,
    'x-actions': ACTIONS,
    ...overrides,
  };
}

const newKey = () => `gapc-p004-${process.pid}-${seq++}-${randomUUID().slice(0, 8)}`;

function draftBody(listingId, revisionNo, extra = {}) {
  return {
    listingId,
    revisionNo,
    subject: { type: 'ORG_POSITION', orgPositionIds: [POSITION] },
    allowedCapabilities: { skills: ['skill.gapc.p004@1.0.0'], dataScopes: ['QMS-READ'] },
    environmentConstraints: { fleetTags: ['lab'], allowedExecutionModes: ['GATEWAY'] },
    purpose: 'GAPC-P0-04 pin',
    expiresAt: null,
    releaseId: 'rel_request_ignored',
    releaseContentDigest: CLAIMED,
    ...extra,
  };
}

async function createDraft(listingId, revisionNo, extra = {}) {
  return app.inject({
    method: 'POST',
    url: '/api/v1/market/agent-grants',
    headers: headers({ 'idempotency-key': newKey() }),
    payload: draftBody(listingId, revisionNo, extra),
  });
}

async function submit(grantId) {
  return app.inject({
    method: 'POST',
    url: `/api/v1/market/agent-grants/${grantId}/submit`,
    headers: headers({ 'idempotency-key': newKey() }),
    payload: {},
  });
}

async function decide(approvalId, payloadHash, principal) {
  const nonceResponse = await app.inject({
    method: 'POST',
    url: `/api/v1/approvals/${approvalId}/decision-nonce`,
    headers: headers({ 'x-principal': principal, 'x-roles': 'mkt-grant-approver' }),
  });
  assert.equal(nonceResponse.statusCode, 200, nonceResponse.body);
  return app.inject({
    method: 'POST',
    url: `/api/v1/approvals/${approvalId}/decide`,
    headers: headers({ 'x-principal': principal, 'x-roles': 'mkt-grant-approver' }),
    payload: { decision: 'APPROVE', expectedPayloadHash: payloadHash, nonce: nonceResponse.json().nonce },
  });
}

async function approveTwo(approvalId, payloadHash) {
  const first = await decide(approvalId, payloadHash, 'u.approver');
  assert.equal(first.statusCode, 200, first.body);
  assert.equal(first.json().status, 'PENDING');
  assert.equal(first.json().pendingCode, 'APPROVAL_SECOND_APPROVER_REQUIRED');
  const second = await decide(approvalId, payloadHash, 'u.approver2');
  assert.equal(second.statusCode, 200, second.body);
  assert.equal(second.json().status, 'APPROVED');
  return second.json();
}

function activate(grantId, principal = 'u.manager') {
  return app.inject({
    method: 'POST',
    url: `/api/v1/market/agent-grants/${grantId}/activate`,
    headers: headers({ 'x-principal': principal }),
    payload: {},
  });
}

async function activeCount(listingId) {
  const { rows } = await pool.query(
    `SELECT count(*)::int AS n FROM market_grant WHERE tenant_id=$1 AND listing_id=$2 AND status='ACTIVE'`,
    [TENANT, listingId],
  );
  return rows[0].n;
}

async function grantRow(grantId) {
  const { rows } = await pool.query('SELECT * FROM market_grant WHERE grant_id=$1', [grantId]);
  return rows[0] ?? null;
}

async function insertListing(client, spec) {
  await client.query(
    `INSERT INTO market_listing (id, tenant_id, status, current_revision_no, current_revision_digest, publisher_id, title, cas_version)
     VALUES ($1,$2,'PUBLISHED',$3,$4,'u.publisher',$5,1)`,
    [spec.id, TENANT, spec.revisionNo, spec.revisionDigest, spec.title],
  );
  await client.query(
    `INSERT INTO market_listing_revision (
       id, listing_id, tenant_id, revision_no, revision_digest, cas_version, status,
       title, summary, source_frozen, dependencies_closed, evaluation_status,
       role_package_id, package_digest, release_id, release_content_digest, evaluation_run_id, evaluation_digest,
       capability_manifest, data_scopes, authority_reconciled
     ) VALUES ($1,$2,$3,$4,$5,1,'SUBMITTED',$6,'GAPC-P0-04',true,true,'PASSED',
       $7,$8,$9,$10,'evr_p004',$11,$12::jsonb,'[]'::jsonb,$13)`,
    [
      spec.revisionId, spec.id, TENANT, spec.revisionNo, spec.revisionDigest, spec.title,
      PACKAGE_ID, PACKAGE_DIGEST, SKILL_RELEASE, spec.releaseDigest, D('7'),
      JSON.stringify(capabilityManifest), spec.reconciled,
    ],
  );
}

async function seed(client) {
  const manifest = {
    schemaVersion: 'eaagp.role-package-authority/v1',
    entries: [
      { usageType: 'skills', releaseId: SKILL_RELEASE, assetId: SKILL_ASSET, version: '1.0.0', digest: SERVER_DIGEST, freezeStatus: 'PUBLISHED' },
      { usageType: 'ontologies', releaseId: ONTOLOGY_RELEASE, assetId: 'ontology.gapc.p004', version: '0.1.0', digest: ONTOLOGY_DIGEST, freezeStatus: 'PUBLISHED' },
    ],
    ontologyClosure: [
      { releaseId: ONTOLOGY_RELEASE, assetId: 'ontology.gapc.p004', version: '0.1.0', digest: ONTOLOGY_DIGEST, dependencyClosure: { tools: [] } },
    ],
  };
  await client.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code)
     VALUES
       ($1,'Skill','P0-04 skill','u.publisher',$2,'active','skill','skill'),
       ('ontology.gapc.p004','Ontology','P0-04 ontology','u.publisher',$2,'active','ontology','ontology')`,
    [SKILL_ASSET, TENANT],
  );
  await client.query(
    `INSERT INTO asset_version
       (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, status, lifecycle_state, approval_id, asset_type_code)
     VALUES ($1,$2,'1.0.0',$3,'{}','[]','{}','passed','u.publisher','ACTIVE','PUBLISHED','apr.gapc.p004.skill','skill')`,
    [SKILL_RELEASE, SKILL_ASSET, SERVER_DIGEST],
  );
  await client.query(
    `INSERT INTO asset_version
       (id, asset_id, version, content_digest, compiled_digest, schema, deps, acl, eval_status, created_by, status, lifecycle_state, approval_id, asset_type_code)
     VALUES ($1,'ontology.gapc.p004','0.1.0',$2,$2,'{}','[]','{}','passed','u.publisher','ACTIVE','PUBLISHED','apr.gapc.p004.ont','ontology')`,
    [ONTOLOGY_RELEASE, ONTOLOGY_DIGEST],
  );
  await client.query(
    `INSERT INTO ontology_spec
       (asset_version_id, tenant_id, schema_version, compiler_version, source_digest, compiled_digest, content_digest, compiled_json, dependency_closure, tool_refs)
     VALUES ($1,$2,'eaagp.ontology/v1','ontology-compiler/0.1.0',$3,$4,$4,$5::jsonb,'{"tools":[]}'::jsonb,'[]'::jsonb)`,
    [ONTOLOGY_RELEASE, TENANT, digestContent({ source: ONTOLOGY_RELEASE }), ONTOLOGY_DIGEST, JSON.stringify(COMPILED)],
  );
  await client.query(
    `INSERT INTO role_definition (id, name, tenant_id, status) VALUES ('role.gapc.p004','P0-04',$1,'active')`,
    [TENANT],
  );
  await client.query(
    `INSERT INTO role_package (id, role_id, version_label, assets, policies, evaluation, content_digest, dependency_manifest)
     VALUES ($1,'role.gapc.p004','1.0.0','{}','{}','{}',$2,$3::jsonb)`,
    [PACKAGE_ID, PACKAGE_DIGEST, JSON.stringify(manifest)],
  );
  await client.query(
    `INSERT INTO market_org_position_projection (position_id, tenant_id, status, display_name, position_version, position_digest, source)
     VALUES ($1,$2,'ACTIVE','P0-04','2026-12-16',$3,'SEC')`,
    [POSITION, TENANT, D('9')],
  );
  await insertListing(client, {
    id: 'lst_p004_good', revisionId: 'lrr_p004_good', revisionNo: 'lrev_001', revisionDigest: D('1'),
    title: 'reconciled', releaseDigest: SERVER_DIGEST, reconciled: true,
  });
  await insertListing(client, {
    id: 'lst_p004_open', revisionId: 'lrr_p004_open', revisionNo: 'lrev_001', revisionDigest: D('2'),
    title: 'unreconciled', releaseDigest: SERVER_DIGEST, reconciled: false,
  });
  await insertListing(client, {
    id: 'lst_p004_bad', revisionId: 'lrr_p004_bad', revisionNo: 'lrev_001', revisionDigest: D('3'),
    title: 'digest changed', releaseDigest: STORED_BAD, reconciled: true,
  });
  await insertListing(client, {
    id: 'lst_p004_flip', revisionId: 'lrr_p004_flip', revisionNo: 'lrev_001', revisionDigest: D('4'),
    title: 'flip flag', releaseDigest: SERVER_DIGEST, reconciled: true,
  });
}

before(async () => {
  process.env.MARKET_GRANT_ENABLED = 'true';
  const externalUrl = process.env.GAPC_P0_04_PG_URL;
  if (externalUrl) {
    const client = new Client({ connectionString: externalUrl });
    await client.connect();
    await applyMigrations(client);
    await seed(client);
    await client.end();
    pool = new Pool({ connectionString: externalUrl, max: 4 });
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
    const client = epg.track(new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB }));
    await client.connect();
    await applyMigrations(client);
    await seed(client);
    await client.end();
    pool = epg.track(new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 4 }));
  }
  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const list = (value) => String(value ?? '').split(',').map((item) => item.trim()).filter(Boolean);
    const tenants = list(req.headers['x-tenants'] ?? TENANT);
    req.auth = {
      userId: String(req.headers['x-principal'] ?? 'u.requester'),
      roles: list(req.headers['x-roles']),
      tenantIds: tenants,
      defaultTenantId: tenants[0] ?? TENANT,
      actions: list(req.headers['x-actions']),
      permissions: [],
    };
  });
  registerSecApprovals(app, pool);
  registerGrantApi(app, pool);
  await app.ready();
}, { timeout: 180_000 });

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  if (!process.env.GAPC_P0_04_PG_URL) {
    try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* 隔离目录可能仍被占用 */ }
  }
});

describe('GAPC-P0-04 grant pin', { concurrency: 1 }, () => {
  test('no new migration, and the grant module does not write consumable or call this admission', async () => {
    const { migrations } = await import('../db/migrations.mjs');
    // P0-04 没有自己的迁移：v79 属于 P0-03；不得把「最后一条迁移」写死为 v79（后续 v80+ 追加合法）。
    assert.ok(migrations.includes('migration-v79-market-listing-authority-reconciled.sql'));
    assert.equal(migrations.includes('migration-v81-market-grant-authority.sql'), false);
    // 既有 v31 Grant 迁移除外；不得出现 P0-04 / grant-authority / grant-pin 专属新迁移。
    assert.ok(migrations.includes('migration-v31-market-grant.sql'));
    const p004Migrations = migrations.filter((file) => /p0[-_]?04|grant[-_]?authority|grant[-_]?pin/i.test(file));
    assert.deepEqual(p004Migrations, [], `P0-04 must not add a migration of its own: ${p004Migrations.join(', ')}`);
    const source = readFileSync(new URL('../src/market/grant.ts', import.meta.url), 'utf8');
    assert.equal(source.includes('准入'), false);
    assert.equal(/consumable\s*:/.test(source), false);
  });

  test('four eyes then ACTIVE, and the grant columns equal the server read', async () => {
    const created = await createDraft('lst_p004_good', 'lrev_001');
    assert.equal(created.statusCode, 201, created.body);
    const draft = created.json();
    assert.equal(draft.source.releaseId, SKILL_RELEASE);
    assert.equal(draft.source.releaseContentDigest, SERVER_DIGEST);
    assert.equal(draft.source.releaseContentDigest === CLAIMED, false);
    const submitted = await submit(draft.grantId);
    assert.equal(submitted.statusCode, 202, submitted.body);
    const { approvalId, payloadHash } = submitted.json();
    await approveTwo(approvalId, payloadHash);
    const activated = await activate(draft.grantId);
    assert.equal(activated.statusCode, 200, activated.body);
    const grant = activated.json();
    assert.equal(grant.status, 'ACTIVE');
    const view = await readAuthoritativeAssetRelease(pool, SKILL_RELEASE, [TENANT], null);
    const pkg = (await pool.query('SELECT dependency_manifest FROM role_package WHERE id=$1', [PACKAGE_ID])).rows[0];
    const entry = pkg.dependency_manifest.entries.find((item) => item.releaseId === SKILL_RELEASE);
    assert.equal(grant.source.releaseId, view.releaseId);
    assert.equal(grant.source.releaseContentDigest, view.digest);
    assert.equal(grant.source.releaseId, entry.releaseId);
    assert.equal(grant.source.releaseContentDigest, entry.digest);
    const stored = await grantRow(draft.grantId);
    assert.equal(stored.release_id, view.releaseId);
    assert.equal(stored.release_content_digest, view.digest);
    assert.equal(stored.release_content_digest === CLAIMED, false);
    const decisions = (await pool.query(
      `SELECT approver_id FROM approval_decisions WHERE approval_id=$1 AND decision='APPROVE' ORDER BY approver_id`,
      [approvalId],
    )).rows.map((row) => row.approver_id);
    assert.deepEqual(decisions, ['u.approver', 'u.approver2']);
    assert.equal(decisions.includes('u.requester'), false);
    assert.equal(await activeCount('lst_p004_good'), 1);
    const again = await activate(draft.grantId);
    assert.equal(again.statusCode, 200, again.body);
    assert.equal(again.headers['idempotent-replay'], 'true');
    assert.equal(again.json().grantId, draft.grantId);
    assert.equal(await activeCount('lst_p004_good'), 1);
    const rows = await pool.query(
      `SELECT count(*)::int AS n FROM market_grant WHERE tenant_id=$1 AND listing_id=$2`,
      [TENANT, 'lst_p004_good'],
    );
    assert.equal(rows.rows[0].n, 1);
  });

  test('an unreconciled revision is not pinned and does not become ACTIVE', async () => {
    const before = await activeCount('lst_p004_open');
    const created = await createDraft('lst_p004_open', 'lrev_001');
    assert.equal(created.statusCode, 409, created.body);
    assert.equal(created.json().error.code, 'GRANT_REVISION_NOT_RECONCILED');
    assert.equal(created.json().error.details.authorityReconciled, false);
    assert.equal(created.json().error.details.claimedDigestAccepted, false);
    assert.equal(JSON.stringify(created.json()).includes(CLAIMED), false);
    const rows = await pool.query(`SELECT count(*)::int AS n FROM market_grant WHERE listing_id='lst_p004_open'`);
    assert.equal(rows.rows[0].n, 0);
    assert.equal(await activeCount('lst_p004_open'), before);
  });

  test('a changed digest is rejected and the request digest is not stored', async () => {
    const created = await createDraft('lst_p004_bad', 'lrev_001');
    assert.equal(created.statusCode, 409, created.body);
    const body = created.json();
    assert.equal(body.error.code, 'GRANT_AUTHORITY_DIGEST_MISMATCH');
    assert.equal(body.error.details.claimedDigestAccepted, false);
    assert.equal(body.error.details.authoritativeDigest, SERVER_DIGEST);
    assert.equal(body.error.details.storedDigest, STORED_BAD);
    assert.equal(body.error.details.authoritativeReleaseId, SKILL_RELEASE);
    assert.equal(JSON.stringify(body).includes(CLAIMED), false);
    assert.equal(JSON.stringify(body).includes('consumable'), false);
    const rows = await pool.query(`SELECT count(*)::int AS n FROM market_grant WHERE listing_id='lst_p004_bad'`);
    assert.equal(rows.rows[0].n, 0);
    assert.equal(await activeCount('lst_p004_bad'), 0);
  });

  test('clearing authority_reconciled before submit leaves the grant DRAFT', async () => {
    const created = await createDraft('lst_p004_flip', 'lrev_001');
    assert.equal(created.statusCode, 201, created.body);
    const grantId = created.json().grantId;
    await pool.query(
      `UPDATE market_listing_revision SET authority_reconciled=false WHERE id='lrr_p004_flip'`,
    );
    try {
      const submitted = await submit(grantId);
      assert.equal(submitted.statusCode, 409, submitted.body);
      assert.equal(submitted.json().error.code, 'GRANT_REVISION_NOT_RECONCILED');
      const row = await grantRow(grantId);
      assert.equal(row.status, 'DRAFT');
      assert.equal(row.release_content_digest, SERVER_DIGEST);
      assert.equal(await activeCount('lst_p004_flip'), 0);
    } finally {
      await pool.query(
        `UPDATE market_listing_revision SET authority_reconciled=true WHERE id='lrr_p004_flip'`,
      );
    }
  });

  test('one approver does not activate, even if the approval row is marked APPROVED', async () => {
    const created = await createDraft('lst_p004_good', 'lrev_001');
    assert.equal(created.statusCode, 201, created.body);
    const grantId = created.json().grantId;
    const submitted = await submit(grantId);
    assert.equal(submitted.statusCode, 202, submitted.body);
    const { approvalId, payloadHash } = submitted.json();
    const first = await decide(approvalId, payloadHash, 'u.approver');
    assert.equal(first.statusCode, 200, first.body);
    assert.equal(first.json().status, 'PENDING');
    const blocked = await activate(grantId);
    assert.equal(blocked.statusCode, 409, blocked.body);
    assert.equal(blocked.json().error.code, 'GRANT_FOUR_EYES_INCOMPLETE');
    assert.equal((await grantRow(grantId)).status, 'PENDING_APPROVAL');
    await pool.query(
      `UPDATE approvals SET status='APPROVED', activation_state='ACTIVATION_PENDING' WHERE id=$1`,
      [approvalId],
    );
    const forced = await activate(grantId);
    assert.equal(forced.statusCode, 409, forced.body);
    assert.equal(forced.json().error.code, 'GRANT_FOUR_EYES_INCOMPLETE');
    assert.equal((await grantRow(grantId)).status, 'PENDING_APPROVAL');
    assert.equal(await activeCount('lst_p004_good'), 1);
  });

  test('历史 required_approver_count=1 一票 APPROVED 不能激活 Grant（P0-04 四眼独立于行内计数）', async () => {
    const created = await createDraft('lst_p004_good', 'lrev_001');
    assert.equal(created.statusCode, 201, created.body);
    const grantId = created.json().grantId;
    const submitted = await submit(grantId);
    assert.equal(submitted.statusCode, 202, submitted.body);
    const { approvalId, payloadHash } = submitted.json();
    const first = await decide(approvalId, payloadHash, 'u.approver');
    assert.equal(first.statusCode, 200, first.body);
    // 模拟历史行：行内计数=1，且已被标记 APPROVED/ACTIVATION_PENDING。
    await pool.query(
      `UPDATE approvals SET required_approver_count=1, status='APPROVED', activation_state='ACTIVATION_PENDING' WHERE id=$1`,
      [approvalId],
    );
    const blocked = await activate(grantId);
    assert.equal(blocked.statusCode, 409, blocked.body);
    assert.equal(blocked.json().error.code, 'GRANT_FOUR_EYES_INCOMPLETE');
    assert.equal(blocked.json().error.details.distinctApprovers, 1);
    assert.equal(blocked.json().error.details.requiredApproverCount, 2);
    assert.equal((await grantRow(grantId)).status, 'PENDING_APPROVAL');
  });

  test('提交前回读比较：Grant release 列与 loadPinnedRevision 回读不一致 → 409，保持 DRAFT、不建审批', async () => {
    const created = await createDraft('lst_p004_good', 'lrev_001');
    assert.equal(created.statusCode, 201, created.body);
    const grantId = created.json().grantId;
    // 模拟 Grant 行 release 列被篡改/漂移；服务器回读 revision pin 仍为权威值。
    await pool.query(
      `UPDATE market_grant SET release_content_digest=$1 WHERE grant_id=$2`,
      [`sha256:${'b'.repeat(64)}`, grantId],
    );
    const submitted = await submit(grantId);
    assert.equal(submitted.statusCode, 409, submitted.body);
    assert.equal(submitted.json().error.code, 'GRANT_AUTHORITY_DIGEST_MISMATCH');
    assert.equal(submitted.json().error.details.authorityReconciled, true);
    assert.equal(submitted.json().error.details.claimedDigestAccepted, false);
    assert.equal(submitted.json().error.details.storedDigest, `sha256:${'b'.repeat(64)}`);
    assert.equal(submitted.json().error.details.authoritativeDigest, SERVER_DIGEST);
    const row = await grantRow(grantId);
    assert.equal(row.status, 'DRAFT');
    assert.equal(row.approval_id, null);
  });

  test('the requester cannot approve the grant into ACTIVE', async () => {
    const created = await createDraft('lst_p004_good', 'lrev_001');
    assert.equal(created.statusCode, 201, created.body);
    const grantId = created.json().grantId;
    const submitted = await submit(grantId);
    assert.equal(submitted.statusCode, 202, submitted.body);
    const { approvalId, payloadHash } = submitted.json();
    const nonce = await app.inject({
      method: 'POST',
      url: `/api/v1/approvals/${approvalId}/decision-nonce`,
      headers: headers({ 'x-principal': 'u.requester', 'x-roles': 'mkt-grant-approver' }),
    });
    assert.equal(nonce.statusCode, 403, nonce.body);
    assert.equal(nonce.json().error.code, 'APPROVAL_SOD_VIOLATION');
    const blocked = await activate(grantId);
    assert.equal((await grantRow(grantId)).status, 'PENDING_APPROVAL');
    assert.notEqual(blocked.statusCode, 200);
    await pool.query(
      `UPDATE approvals SET status='APPROVED', activation_state='ACTIVATION_PENDING', requester_principal_id='u.other' WHERE id=$1`,
      [approvalId],
    );
    await pool.query(
      `INSERT INTO approval_decisions (id, approval_id, approver_id, decision, decided_at, tenant_id, decision_source, requester_principal_id)
       VALUES ($1,$2,'u.requester','APPROVE',now(),$3,'API','u.other')`,
      [`ad_${randomUUID().slice(0, 8)}`, approvalId, TENANT],
    );
    const forced = await activate(grantId);
    assert.equal(forced.statusCode, 403, forced.body);
    assert.equal(forced.json().error.code, 'GRANT_SELF_APPROVAL');
    assert.equal(JSON.stringify(forced.json()).includes(CLAIMED), false);
    const row = await grantRow(grantId);
    assert.equal(row.status, 'PENDING_APPROVAL');
    assert.equal(row.release_content_digest, SERVER_DIGEST);
    const activeIds = (await pool.query(
      `SELECT grant_id FROM market_grant WHERE listing_id='lst_p004_good' AND status='ACTIVE'`,
    )).rows.map((item) => item.grant_id);
    assert.equal(activeIds.length, 1);
    assert.notEqual(activeIds[0], grantId);
  });

  test('changing the authoritative digest after approval does not activate or rewrite the grant', async () => {
    const created = await createDraft('lst_p004_good', 'lrev_001');
    assert.equal(created.statusCode, 201, created.body);
    const grantId = created.json().grantId;
    const beforeDigest = (await grantRow(grantId)).release_content_digest;
    const submitted = await submit(grantId);
    assert.equal(submitted.statusCode, 202, submitted.body);
    const { approvalId, payloadHash } = submitted.json();
    await approveTwo(approvalId, payloadHash);
    await pool.query('UPDATE asset_version SET content_digest=$1 WHERE id=$2', [STORED_BAD, SKILL_RELEASE]);
    try {
      const activated = await activate(grantId);
      assert.equal(activated.statusCode, 409, activated.body);
      assert.equal(activated.json().error.code, 'GRANT_AUTHORITY_DIGEST_MISMATCH');
      assert.equal(activated.json().error.details.claimedDigestAccepted, false);
      assert.equal(activated.json().error.details.authoritativeDigest, STORED_BAD);
      assert.equal(JSON.stringify(activated.json()).includes('consumable'), false);
      const row = await grantRow(grantId);
      assert.equal(row.status, 'PENDING_APPROVAL');
      assert.equal(row.release_content_digest, beforeDigest);
      assert.equal(row.release_content_digest, SERVER_DIGEST);
      assert.notEqual(row.release_content_digest, STORED_BAD);
    } finally {
      await pool.query('UPDATE asset_version SET content_digest=$1 WHERE id=$2', [SERVER_DIGEST, SKILL_RELEASE]);
    }
  });

  test('a historical ACTIVE grant keeps its digest, and a revoked grant is not put back to ACTIVE', async () => {
    const historicalDigest = D('f');
    const activeId = `agr.hist.${randomUUID().slice(0, 8)}`;
    const revokedId = `agr.rev.${randomUUID().slice(0, 8)}`;
    const base = {
      subject: JSON.stringify({ type: 'ORG_POSITION', orgPositionIds: [POSITION] }),
      caps: JSON.stringify({ skills: [], tools: [], contexts: [], dataScopes: [] }),
      env: JSON.stringify({ tenantId: TENANT, fleetTags: [], registeredResourceRequired: true, allowedResourceIds: [], requiredRuntimeVersion: null, allowedExecutionModes: ['GATEWAY'] }),
      requested: JSON.stringify({ userId: 'u.old', displayName: null, orgPositionIds: [] }),
    };
    await pool.query(
      `INSERT INTO market_grant (
         grant_id, tenant_id, status, subject_type, subject_json, subject_digest,
         listing_id, listing_status_at_grant, revision_no, revision_digest,
         role_package_id, package_digest, release_id, release_content_digest,
         allowed_capabilities, capability_digest, environment_constraints,
         requested_by, purpose, idempotency_key, create_request_digest,
         approval_id, approval_payload_hash
       ) VALUES (
         $1,$2,'ACTIVE','ORG_POSITION',$3::jsonb,$4,
         'lst_p004_hist','PUBLISHED','lrev_001',$5,
         $6,$7,'rel_hist',$8,
         $9::jsonb,$10,$11::jsonb,
         $12::jsonb,'historical','hist-active',$13,
         $14,$15
       )`,
      [
        activeId, TENANT, base.subject, D('8'), D('1'), PACKAGE_ID, PACKAGE_DIGEST, historicalDigest,
        base.caps, D('a'), base.env, base.requested, D('b'), `apr.${activeId}`, D('c'),
      ],
    );
    await pool.query(
      `INSERT INTO market_grant (
         grant_id, tenant_id, status, subject_type, subject_json, subject_digest,
         listing_id, listing_status_at_grant, revision_no, revision_digest,
         role_package_id, package_digest, release_id, release_content_digest,
         allowed_capabilities, capability_digest, environment_constraints,
         requested_by, purpose, idempotency_key, create_request_digest,
         approval_id, approval_payload_hash, revoked_at, revoked_by, revoke_reason
       ) VALUES (
         $1,$2,'REVOKED','ORG_POSITION',$3::jsonb,$4,
         'lst_p004_hist','PUBLISHED','lrev_001',$5,
         $6,$7,'rel_hist',$8,
         $9::jsonb,$10,$11::jsonb,
         $12::jsonb,'revoked experiment','hist-revoked',$13,
         $14,$15,now(),'u.old','lab rollback'
       )`,
      [
        revokedId, TENANT, base.subject, D('8'), D('1'), PACKAGE_ID, PACKAGE_DIGEST, historicalDigest,
        base.caps, D('a'), base.env, base.requested, D('b'), `apr.${revokedId}`, D('d'),
      ],
    );
    const replay = await activate(activeId);
    assert.equal(replay.statusCode, 200, replay.body);
    assert.equal(replay.headers['idempotent-replay'], 'true');
    assert.equal(replay.json().status, 'ACTIVE');
    assert.equal((await grantRow(activeId)).release_content_digest, historicalDigest);
    const revived = await activate(revokedId);
    assert.equal(revived.statusCode, 403, revived.body);
    assert.equal(revived.json().error.code, 'GRANT_REVOKED');
    const revoked = await grantRow(revokedId);
    assert.equal(revoked.status, 'REVOKED');
    assert.equal(revoked.release_content_digest, historicalDigest);
    const ids = (await pool.query(
      `SELECT grant_id, status FROM market_grant WHERE listing_id='lst_p004_hist' ORDER BY grant_id`,
    )).rows;
    assert.equal(ids.length, 2);
    assert.equal(ids.filter((row) => row.status === 'ACTIVE').length, 1);
  });
});
