// GAPC-P0-01：消费侧回读 A 铸造的 Release（隔离库，不是生产）。
// 正向返回库里的 ID、Version、Digest、Tenant、冻结状态。
// 未批准、未冻结、Digest 不符都拒绝，且可消费 Release 行数不增加。
// 自报 digest 只参与比对。空租户在读库前拒绝。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import Fastify from 'fastify';
import { Client, Pool } from 'pg';
import { bootEmbeddedPostgres, embeddedDataDir } from './embedded-pg-lifecycle.mjs';
import { countConsumableAuthoritativeReleases, registerReleaseAuthorityRoutes } from '../src/release-authority-read.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_gapc_p0_01_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = process.env.GAPC_P0_01_PGDATA_DIR || embeddedDataDir(HERE, 'gapc-p0-01');
const previousAuthDisabled = process.env.AUTH_DISABLED;

const TENANT = 'tenant-gapc-p001';
const DIGEST = `sha256:${'a'.repeat(64)}`;
const OTHER_DIGEST = `sha256:${'b'.repeat(64)}`;
const PUBLISHED_ID = 'asset.gapc.p001.published@1.2.3';
const FROZEN_ID = 'asset.gapc.p001.frozen@1.0.0';
const DRAFT_ID = 'asset.gapc.p001.draft@0.1.0';
const UNAPPROVED_PUBLISHED_ID = 'asset.gapc.p001.no-approval@1.0.0';
const APPROVED_ONLY_ID = 'asset.gapc.p001.approved@1.0.0';

const owner = { userId: 'u.gapc.owner', roles: ['operator'], tenantIds: [TENANT], defaultTenantId: TENANT };
const otherTenant = { userId: 'u.gapc.other', roles: ['operator'], tenantIds: ['tenant-other'], defaultTenantId: 'tenant-other' };
const emptyTenant = { userId: 'u.gapc.empty', roles: ['operator'], tenantIds: [] };

let epg;
let pool;
let app;
let baseUrl;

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

function authHeaders(auth) {
  return { 'x-test-auth': JSON.stringify(auth) };
}

async function call(path, auth = owner) {
  const res = await fetch(`${baseUrl}${path}`, { method: 'GET', headers: authHeaders(auth) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const releasePath = (id, digest) => {
  const path = `/api/v1/asset-releases/${encodeURIComponent(id)}`;
  return digest === undefined ? path : `${path}?digest=${encodeURIComponent(digest)}`;
};

async function packageReleaseCount() {
  return Number((await pool.query('SELECT count(*)::int AS n FROM package_release')).rows[0].n);
}

async function storedDigest(id) {
  return (await pool.query('SELECT content_digest FROM asset_version WHERE id=$1', [id])).rows[0]?.content_digest ?? null;
}

before(async () => {
  process.env.AUTH_DISABLED = 'false';
  const externalUrl = process.env.GAPC_P0_01_PG_URL;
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

  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  registerReleaseAuthorityRoutes(app, pool);
  await app.listen({ port: 0, host: '127.0.0.1' });
  baseUrl = `http://127.0.0.1:${app.server.address().port}`;
}, { timeout: 180_000 });

async function seed(client) {
  // GAPA-R2-02: asset_version cleanup stays on the session owner. eaagp_app cannot DELETE.
  await client.query('RESET ROLE');
  await client.query(
    `DELETE FROM asset_version WHERE asset_id LIKE 'asset.gapc.p001.%'`,
  );
  await client.query(`DELETE FROM asset_definition WHERE id LIKE 'asset.gapc.p001.%'`);
  await client.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status)
     VALUES
       ('asset.gapc.p001.published','Skill','Published','u.gapc.owner',$1,'active'),
       ('asset.gapc.p001.frozen','Skill','Frozen only','u.gapc.owner',$1,'active'),
       ('asset.gapc.p001.draft','Skill','Draft','u.gapc.owner',$1,'active'),
       ('asset.gapc.p001.no-approval','Skill','Published without approval','u.gapc.owner',$1,'active'),
       ('asset.gapc.p001.approved','Skill','Approved only','u.gapc.owner',$1,'active')`,
    [TENANT],
  );
  await client.query(
    `INSERT INTO asset_version
       (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, lifecycle_state, approval_id)
     VALUES
       ($1,'asset.gapc.p001.published','1.2.3',$6,'{}','[]','{}','passed','u.gapc.owner','PUBLISHED','apr.gapc.p001'),
       ($2,'asset.gapc.p001.frozen','1.0.0',$6,'{}','[]','{}','passed','u.gapc.owner','FROZEN',NULL),
       ($3,'asset.gapc.p001.draft','0.1.0',$6,'{}','[]','{}','unevaluated','u.gapc.owner','DRAFT',NULL),
       ($4,'asset.gapc.p001.no-approval','1.0.0',$6,'{}','[]','{}','passed','u.gapc.owner','PUBLISHED',NULL),
       ($5,'asset.gapc.p001.approved','1.0.0',$6,'{}','[]','{}','passed','u.gapc.owner','APPROVED','apr.gapc.p001.approved')`,
    [PUBLISHED_ID, FROZEN_ID, DRAFT_ID, UNAPPROVED_PUBLISHED_ID, APPROVED_ONLY_ID, DIGEST],
  );
  await client.query(
    `INSERT INTO policy (subject, resource, action, data_scope, effect)
     SELECT 'operator','asset-version:*','ast.version.read',NULL,'allow'
      WHERE NOT EXISTS (
        SELECT 1 FROM policy
         WHERE subject='operator' AND resource='asset-version:*' AND action='ast.version.read' AND effect='allow'
      )`,
  );
}

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
  if (!process.env.GAPC_P0_01_PG_URL) {
    try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* 隔离目录可能仍被占用 */ }
  }
});

test('已发布且已批准的 Release 回读 A 铸造的五字段，Digest 来自库行', async () => {
  const consumableBefore = await countConsumableAuthoritativeReleases(pool);
  const packagesBefore = await packageReleaseCount();
  const res = await call(releasePath(PUBLISHED_ID));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body, {
    releaseId: PUBLISHED_ID,
    version: '1.2.3',
    digest: DIGEST,
    tenantId: TENANT,
    freezeStatus: 'PUBLISHED',
    consumable: true,
  });
  assert.equal(res.body.freezeStatus, 'PUBLISHED');
  assert.notEqual(res.body.freezeStatus, 'release.CONSUMABLE');
  assert.equal(res.body.digest, await storedDigest(PUBLISHED_ID));
  assert.equal(await countConsumableAuthoritativeReleases(pool), consumableBefore);
  assert.equal(await packageReleaseCount(), packagesBefore);

  const echoed = await call(releasePath(PUBLISHED_ID, DIGEST));
  assert.equal(echoed.status, 200, JSON.stringify(echoed.body));
  assert.equal(echoed.body.digest, DIGEST);
  assert.equal(await storedDigest(PUBLISHED_ID), DIGEST);
});

test('Digest 不符被拒绝，库中的 Digest 不变，可消费计数不增加', async () => {
  const consumableBefore = await countConsumableAuthoritativeReleases(pool);
  const packagesBefore = await packageReleaseCount();
  const res = await call(releasePath(PUBLISHED_ID, OTHER_DIGEST));
  assert.equal(res.status, 409, JSON.stringify(res.body));
  assert.equal(res.body.error.code, 'RELEASE_DIGEST_MISMATCH');
  assert.equal(res.body.error.details.consumable, false);
  assert.equal(res.body.consumable, undefined);
  assert.equal(res.body.digest, undefined);
  assert.equal(await storedDigest(PUBLISHED_ID), DIGEST);
  assert.equal(await countConsumableAuthoritativeReleases(pool), consumableBefore);
  assert.equal(await packageReleaseCount(), packagesBefore);
});

test('未批准与未冻结被拒绝，且不标成可消费', async () => {
  const consumableBefore = await countConsumableAuthoritativeReleases(pool);
  const packagesBefore = await packageReleaseCount();
  const frozen = await call(releasePath(FROZEN_ID));
  assert.equal(frozen.status, 409, JSON.stringify(frozen.body));
  assert.equal(frozen.body.error.code, 'RELEASE_NOT_APPROVED');
  assert.equal(frozen.body.error.details.consumable, false);
  assert.equal(frozen.body.consumable, undefined);

  const draft = await call(releasePath(DRAFT_ID));
  assert.equal(draft.status, 409, JSON.stringify(draft.body));
  assert.equal(draft.body.error.code, 'RELEASE_NOT_FROZEN');
  assert.equal(draft.body.error.details.consumable, false);

  const publishedWithoutApproval = await call(releasePath(UNAPPROVED_PUBLISHED_ID));
  assert.equal(publishedWithoutApproval.status, 409, JSON.stringify(publishedWithoutApproval.body));
  assert.equal(publishedWithoutApproval.body.error.code, 'RELEASE_NOT_APPROVED');
  assert.equal(publishedWithoutApproval.body.consumable, undefined);

  const approvedOnly = await call(releasePath(APPROVED_ONLY_ID));
  assert.equal(approvedOnly.status, 409, JSON.stringify(approvedOnly.body));
  assert.equal(approvedOnly.body.error.code, 'RELEASE_NOT_PUBLISHED');
  assert.equal(approvedOnly.body.error.details.consumable, false);

  assert.equal(await countConsumableAuthoritativeReleases(pool), consumableBefore);
  assert.equal(await packageReleaseCount(), packagesBefore);
  assert.equal(await storedDigest(FROZEN_ID), DIGEST);
  assert.equal(await storedDigest(DRAFT_ID), DIGEST);
});

test('空租户在读库前拒绝，其他租户看不到这条 Release', async () => {
  const consumableBefore = await countConsumableAuthoritativeReleases(pool);
  const missing = await call(releasePath('asset.gapc.p001.missing@1'), emptyTenant);
  const existing = await call(releasePath(PUBLISHED_ID), emptyTenant);
  assert.equal(missing.status, 403, JSON.stringify(missing.body));
  assert.equal(existing.status, 403, JSON.stringify(existing.body));
  assert.equal(missing.body.error.code, 'TENANT_MEMBERSHIP_REQUIRED');
  assert.equal(existing.body.error.code, 'TENANT_MEMBERSHIP_REQUIRED');

  const cross = await call(releasePath(PUBLISHED_ID), otherTenant);
  const absent = await call(releasePath('asset.gapc.p001.missing@1'), otherTenant);
  assert.equal(cross.status, 404, JSON.stringify(cross.body));
  assert.equal(absent.status, 404, JSON.stringify(absent.body));
  assert.equal(cross.body.error.code, 'RELEASE_NOT_FOUND');
  assert.equal(absent.body.error.code, 'RELEASE_NOT_FOUND');
  assert.equal(await countConsumableAuthoritativeReleases(pool), consumableBefore);
});

test('读模型源码不写版本行，也不改 package_release 状态机', async () => {
  const src = readFileSync(new URL('../src/release-authority-read.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\b(INSERT\s+INTO|UPDATE\s+\w|DELETE\s+FROM|DROP\s+|ALTER\s+TABLE)\b/i);
  assert.doesNotMatch(src, /from '\.\/v1\.js'/);
  assert.match(src, /ad\.tenant_id = ANY\(\$2::text\[\]\)/);
  const v1 = readFileSync(new URL('../src/v1.ts', import.meta.url), 'utf8');
  assert.match(v1, /PENDING_APPROVAL/);
  assert.match(v1, /'ACTIVE'/);
});
