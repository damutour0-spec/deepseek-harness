// P11-140/153：attestation health 真实 HTTP + 真实 PostgreSQL 测试。
//
// 真实性边界：
//   - embedded-postgres 18.x 真实实例 + 全量迁移；Fastify 真实路由 `registerSessionObservability`；
//   - 身份用 HTTP 头注入（生产为 SSO/JWT）；PDP 走 handler 内同一 `evaluateRoutePep` fallback；
//   - 夹具直接写 `flt_dsh_resource` / `market_session`，覆盖 VALID / EXPIRING / EXPIRED /
//     UNKNOWN / REVOKED（INVALID_SECURITY + registration REVOKED）/ 缺失（无 digest、无 expiry）；
//   - 过期边界由纯函数单测覆盖（`p11-140-153-attestation-projection.test.mjs`）；HTTP 用相对时间夹具。
// 运行（在 governance/）：node --import tsx --test test/p11-140-153-attestation-health.test.mjs
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import EmbeddedPostgres, { freePort } from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerSessionObservability } from '../src/delivery/session-observability.ts';

const DB_USER = 'mfg';
const DB_PASS = 'mfg';
const TENANT_A = 'tenant-a';
const TENANT_B = 'tenant-b';
const D = (char) => `sha256:${char.repeat(64)}`;

const RES = {
  valid: 'dshres.tenant-a.node-att.dsh-valid',
  expiring: 'dshres.tenant-a.node-att.dsh-expiring',
  expired: 'dshres.tenant-a.node-att.dsh-expired',
  unknown: 'dshres.tenant-a.node-att.dsh-unknown',
  revokedSecurity: 'dshres.tenant-a.node-att.dsh-revoked-sec',
  revokedRegistration: 'dshres.tenant-a.node-att.dsh-revoked-reg',
  suspended: 'dshres.tenant-a.node-att.dsh-suspended',
  missing: 'dshres.tenant-a.node-att.dsh-missing',
  missingExpiry: 'dshres.tenant-a.node-att.dsh-missing-expiry',
};
const SES = {
  valid: 'ses.att.valid',
  expiring: 'ses.att.expiring',
  expired: 'ses.att.expired',
  unknown: 'ses.att.unknown',
  revokedSecurity: 'ses.att.revoked-sec',
  revokedRegistration: 'ses.att.revoked-reg',
  suspended: 'ses.att.suspended',
  missing: 'ses.att.missing',
  missingExpiry: 'ses.att.missing-expiry',
};
const RESOURCE_DIGEST = {
  valid: D('a'),
  expiring: D('b'),
  expired: D('c'),
  unknown: D('d'),
  revokedSecurity: D('e'),
  revokedRegistration: D('f'),
  suspended: D('1'),
  missing: null,
  missingExpiry: D('2'),
};

const userA = { 'x-principal': 'u.admin.a', 'x-tenants': TENANT_A, 'x-roles': 'admin' };
const userB = { 'x-principal': 'u.admin.b', 'x-tenants': TENANT_B, 'x-roles': 'admin' };
const detailUrl = (tenantId, sessionId) => `/api/v1/tenants/${tenantId}/sessions/${sessionId}`;
const sessionsUrl = (tenantId) => `/api/v1/tenants/${tenantId}/sessions`;
const isoIn = (ms) => new Date(Date.now() + ms).toISOString();

let epg;
let pool;
let app;
let dataDir;
let database;
let port;

async function migrate(client) {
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

async function insertResource(client, {
  resourceId, suffix, registrationStatus = 'REGISTERED', digest, state, expiresAt, attestedAt = new Date(Date.now() - 3600_000),
}) {
  const nodeId = `node-att-${suffix}`;
  const instanceId = `dsh-att-${suffix}`;
  await client.query(
    `INSERT INTO flt_dsh_resource
       (resource_id,tenant_id,node_id,runtime_instance_id,display_name,registration_status,tenant_binding,
        node_public_key,attestation_digest,attestation_state,attested_at,attestation_expires_at,last_seen,last_heartbeat_at)
     VALUES ($1,$2,$3,$4,$5,$6,$2,'test-public-key',$7,$8,$9,$10,now(),now())`,
    [resourceId, TENANT_A, nodeId, instanceId, `ATT ${suffix}`, registrationStatus, digest, state, attestedAt, expiresAt],
  );
}

async function insertSession(client, { sessionId, resourceId, createdAt }) {
  await client.query(
    `INSERT INTO market_session
       (session_id,tenant_id,status,principal_user_id,org_position_id,listing_id,grant_id,release_id,
        release_manifest_id,release_manifest_digest,resolved_version,runtime_requirements,resource_id,
        resource_tenant_id,attestation_digest,purpose,idempotency_key,create_request_digest,
        session_manifest_id,manifest_digest,lease_id,revocation_epoch,created_at,updated_at,expires_at)
     VALUES ($1,$2,'READY','u.owner','pos.quality.analyst','listing.att.1','grant.att.1','rel.att.1',
        'rm.att.1',$3,'{"releaseId":"rel.att.1"}'::jsonb,'{}'::jsonb,$4,
        $2,$5,'attestation health fixture',$6,$7,'sm.att.1',$8,'lease.att.1',1,$9,$9,$10)`,
    [sessionId, TENANT_A, D('6'), resourceId, D('f'), `idem.${sessionId}`, D('5'), D('9'), createdAt, isoIn(10 * 60_000)],
  );
}

async function seed(client) {
  const past = new Date(Date.now() - 3600_000).toISOString();
  const futureFar = isoIn(10 * 3600_000);
  const futureNear = isoIn(3600_000);
  const resources = [
    { resourceId: RES.valid, suffix: 'valid', digest: RESOURCE_DIGEST.valid, state: 'VALID', expiresAt: futureFar },
    { resourceId: RES.expiring, suffix: 'expiring', digest: RESOURCE_DIGEST.expiring, state: 'VALID', expiresAt: futureNear },
    { resourceId: RES.expired, suffix: 'expired', digest: RESOURCE_DIGEST.expired, state: 'VALID', expiresAt: past },
    { resourceId: RES.unknown, suffix: 'unknown', digest: RESOURCE_DIGEST.unknown, state: 'UNKNOWN', expiresAt: futureFar },
    { resourceId: RES.revokedSecurity, suffix: 'revoked-sec', digest: RESOURCE_DIGEST.revokedSecurity, state: 'INVALID_SECURITY', expiresAt: futureFar },
    { resourceId: RES.revokedRegistration, suffix: 'revoked-reg', registrationStatus: 'REVOKED', digest: RESOURCE_DIGEST.revokedRegistration, state: 'VALID', expiresAt: futureFar },
    { resourceId: RES.suspended, suffix: 'suspended', registrationStatus: 'SUSPENDED', digest: RESOURCE_DIGEST.suspended, state: 'VALID', expiresAt: futureFar },
    { resourceId: RES.missing, suffix: 'missing', digest: null, state: 'MISSING', expiresAt: null },
    { resourceId: RES.missingExpiry, suffix: 'missing-expiry', digest: RESOURCE_DIGEST.missingExpiry, state: 'VALID', expiresAt: null },
  ];
  let index = 0;
  for (const resource of resources) {
    await insertResource(client, resource);
    const createdAt = new Date(Date.now() - (20 - index) * 60_000).toISOString();
    await insertSession(client, { sessionId: `ses.att.${resource.suffix}`, resourceId: resource.resourceId, createdAt });
    index += 1;
  }
  // 跨租户会话（用于 404 不泄露存在性：tenant-a URL 打开 tenant-b 会话）。
  await insertSession(client, { sessionId: 'ses.att.tenant-b', resourceId: 'dshres.tenant-b.node-att.dsh-b', createdAt: new Date().toISOString() });
  await client.query('UPDATE market_session SET tenant_id=$2, resource_tenant_id=$2 WHERE session_id=$1', ['ses.att.tenant-b', TENANT_B]);
}

const getJson = async (url, headers = userA) => {
  const response = await app.inject({ method: 'GET', url, headers });
  return { status: response.statusCode, body: response.json() };
};

before(async () => {
  delete process.env.AUTH_DISABLED;
  port = await freePort();
  dataDir = `.pgdata-test-p11-attestation-${process.pid}-${randomUUID().slice(0, 8)}`;
  database = `mfg_p11_att_${randomUUID().slice(0, 8)}`;
  epg = new EmbeddedPostgres({ databaseDir: dataDir, user: DB_USER, password: DB_PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  port = epg.options.port;
  await epg.createDatabase(database);
  const client = new Client({ host: 'localhost', port, user: DB_USER, password: DB_PASS, database });
  await client.connect();
  try {
    await migrate(client);
    await seed(client);
  } finally {
    await client.end();
  }
  pool = new Pool({ host: 'localhost', port, user: DB_USER, password: DB_PASS, database, max: 8 });
  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const principal = req.headers['x-principal'];
    if (typeof principal !== 'string' || !principal) return;
    const tenantIds = String(req.headers['x-tenants'] ?? TENANT_A).split(',').filter(Boolean);
    req.auth = {
      userId: principal,
      roles: String(req.headers['x-roles'] ?? 'admin').split(',').filter(Boolean),
      tenantIds,
      defaultTenantId: tenantIds[0] ?? null,
    };
  });
  registerSessionObservability(app, pool);
  await app.ready();
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  if (dataDir) {
    try {
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    } catch (error) {
      console.warn(`[p11-attestation] could not remove ${dataDir}: ${error?.code ?? error}`);
    }
  }
});

async function detailOf(sessionId) {
  const { status, body } = await getJson(detailUrl(TENANT_A, sessionId));
  assert.equal(status, 200, JSON.stringify(body));
  return body;
}

function assertHealthShape(attestation) {
  assert.ok(attestation && typeof attestation === 'object', 'node.attestation 必须是对象');
  assert.deepEqual(Object.keys(attestation).sort(), ['expiresAt', 'state', 'valid'], '只暴露 state/expiresAt/valid');
  assert.equal(typeof attestation.valid, 'boolean');
  if (attestation.state !== null) {
    assert.ok(['VALID', 'EXPIRING', 'EXPIRED', 'UNKNOWN', 'REVOKED'].includes(attestation.state), attestation.state);
  }
  if (attestation.expiresAt !== null) {
    assert.equal(typeof attestation.expiresAt, 'string');
    assert.ok(attestation.expiresAt.endsWith('Z'), 'expiresAt 必须为 UTC ISO');
  }
}

test('P11-153 VALID：node.attestation={state:VALID,valid:true}，保留既有 attestationDigest/字段', async (t) => {
  const body = await detailOf(SES.valid);
  const node = body.node;
  assertHealthShape(node.attestation);
  assert.equal(node.attestation.state, 'VALID');
  assert.equal(node.attestation.valid, true);
  assert.ok(Date.parse(node.attestation.expiresAt) > Date.now());

  // 既有字段不回归 / 不改变语义。
  assert.equal(node.resourceId, RES.valid);
  assert.equal(node.registrationStatus, 'REGISTERED');
  assert.equal(node.attestationDigest, RESOURCE_DIGEST.valid);
  for (const key of ['nodeId', 'runtimeInstanceId', 'runtime', 'assignment']) {
    assert.ok(key in node, `既有 node.${key} 字段保留`);
  }
  assert.equal(body.sessionId, SES.valid);
  assert.equal(body.status, 'READY');
  assert.equal(Array.isArray(body.missing), true);
  assert.equal(
    body.missing.some((item) => item.field === 'node.attestation'),
    false,
    '有记录且有效时不得报 ATTESTATION_NOT_RECORDED',
  );
  t.diagnostic(`valid state=${node.attestation.state} valid=${node.attestation.valid} expiresAt=${node.attestation.expiresAt}`);
});

test('P11-153 EXPIRING：窗口内仍 valid=true；EXPIRED：过期 valid=false', async (t) => {
  const expiring = await detailOf(SES.expiring);
  assertHealthShape(expiring.node.attestation);
  assert.equal(expiring.node.attestation.state, 'EXPIRING');
  assert.equal(expiring.node.attestation.valid, true);
  assert.ok(Date.parse(expiring.node.attestation.expiresAt) > Date.now());

  const expired = await detailOf(SES.expired);
  assertHealthShape(expired.node.attestation);
  assert.equal(expired.node.attestation.state, 'EXPIRED');
  assert.equal(expired.node.attestation.valid, false);
  assert.ok(Date.parse(expired.node.attestation.expiresAt) < Date.now());
  assert.equal(expired.node.attestation.state === 'VALID', false, '过期不得显示 VALID');
  // digest 仍存在：说明 digest 非空不代表有效。
  assert.equal(expired.node.attestationDigest, RESOURCE_DIGEST.expired);
  t.diagnostic(`expiring=${expiring.node.attestation.state} expired=${expired.node.attestation.state}`);
});

test('P11-153 UNKNOWN：库中 UNKNOWN 不推断 VALID；state=UNKNOWN/valid=false', async () => {
  const body = await detailOf(SES.unknown);
  assertHealthShape(body.node.attestation);
  assert.equal(body.node.attestation.state, 'UNKNOWN');
  assert.equal(body.node.attestation.valid, false);
  assert.ok(Date.parse(body.node.attestation.expiresAt) > Date.now(), 'expiresAt 如实回显登记值，但不得据此推断有效');
  assert.equal(body.node.attestationDigest, RESOURCE_DIGEST.unknown);
  assert.equal(body.node.attestation.state === 'VALID', false);
});

test('P11-153 REVOKED：INVALID_SECURITY 与 registration_status=REVOKED 均映射 REVOKED', async (t) => {
  const security = await detailOf(SES.revokedSecurity);
  assertHealthShape(security.node.attestation);
  assert.equal(security.node.registrationStatus, 'REGISTERED');
  assert.equal(security.node.attestation.state, 'REVOKED');
  assert.equal(security.node.attestation.valid, false);
  assert.equal(security.node.attestationDigest, RESOURCE_DIGEST.revokedSecurity);

  const revoked = await detailOf(SES.revokedRegistration);
  assertHealthShape(revoked.node.attestation);
  assert.equal(revoked.node.registrationStatus, 'REVOKED');
  assert.equal(revoked.node.attestation.state, 'REVOKED');
  assert.equal(revoked.node.attestation.valid, false);
  t.diagnostic(`security=${security.node.attestation.state} registration=${revoked.node.attestation.state}`);
});

test('P11-153 SUSPENDED：不冒充 REVOKED；attestation 与 registrationStatus 分开表达', async () => {
  const body = await detailOf(SES.suspended);
  assert.equal(body.node.registrationStatus, 'SUSPENDED');
  assertHealthShape(body.node.attestation);
  assert.equal(body.node.attestation.state, 'VALID');
  assert.equal(body.node.attestation.valid, true);
});

test('P11-153 缺失：无 digest / 无 expiry → state=null、expiresAt=null、valid=false + missing reason', async (t) => {
  for (const [sessionId, label] of [
    [SES.missing, '无 digest'],
    [SES.missingExpiry, '有 digest 但无 expiry'],
  ]) {
    const body = await detailOf(sessionId);
    assertHealthShape(body.node.attestation);
    assert.equal(body.node.attestation.state, null, `${label}: state 必须 null，不得伪造 VALID`);
    assert.equal(body.node.attestation.expiresAt, null, `${label}: expiresAt 必须 null`);
    assert.equal(body.node.attestation.valid, false, `${label}: valid 必须 false`);
    assert.ok(
      body.missing.some((item) => item.field === 'node.attestation' && item.reason === 'ATTESTATION_NOT_RECORDED'),
      `${label}: missing 必须含 node.attestation/ATTESTATION_NOT_RECORDED`,
    );
  }
  const noDigest = await detailOf(SES.missing);
  assert.equal(noDigest.node.attestationDigest, null);
  const noExpiry = await detailOf(SES.missingExpiry);
  assert.equal(noExpiry.node.attestationDigest, RESOURCE_DIGEST.missingExpiry, '既有 digest 仍如实回显（不代表有效）');
  t.diagnostic('missing states are null/false with ATTESTATION_NOT_RECORDED');
});

test('P11-153 列表：node.attestation 与详情同口径；既有 node 三字段保留', async (t) => {
  const { status, body } = await getJson(`${sessionsUrl(TENANT_A)}?limit=100`);
  assert.equal(status, 200, JSON.stringify(body));
  const byId = new Map(body.items.map((item) => [item.sessionId, item]));
  const valid = byId.get(SES.valid);
  assert.ok(valid, '列表应包含 valid 会话');
  assert.equal(valid.node.resourceId, RES.valid);
  assert.equal(valid.node.nodeId, 'node-att-valid');
  assert.equal(valid.node.runtimeInstanceId, 'dsh-att-valid');
  assertHealthShape(valid.node.attestation);
  assert.equal(valid.node.attestation.state, 'VALID');
  assert.equal(valid.node.attestation.valid, true);
  assert.equal(byId.get(SES.expired).node.attestation.state, 'EXPIRED');
  const missing = byId.get(SES.missing);
  assert.equal(missing.node.attestation.state, null);
  assert.equal(missing.node.attestation.valid, false);
  t.diagnostic(`list items=${body.items.length}`);
});

test('P11-153 兼容：401/403/404 与错误码不变；跨租户/未知/无 token 行为不回归', async () => {
  const noToken = await getJson(detailUrl(TENANT_A, SES.valid), {});
  assert.equal(noToken.status, 401);
  assert.equal(noToken.body.error.code, 'AUTHENTICATION_REQUIRED');

  const crossTenant = await getJson(detailUrl(TENANT_A, SES.valid), userB);
  assert.equal(crossTenant.status, 403);
  assert.equal(crossTenant.body.error.code, 'AUTHZ_DENIED');

  const unknown = await getJson(detailUrl(TENANT_A, 'ses.att.does-not-exist'));
  assert.equal(unknown.status, 404);
  assert.equal(unknown.body.error.code, 'RESOURCE_NOT_FOUND');

  const otherTenant = await getJson(detailUrl(TENANT_A, 'ses.att.tenant-b'));
  assert.equal(otherTenant.status, 404);
  assert.equal(otherTenant.body.error.code, 'RESOURCE_NOT_FOUND');

  // 无 attestation 记录不改变 HTTP 语义：仍 200，不 500，也不因 attestation 问题拒绝只读查看。
  const missing = await getJson(detailUrl(TENANT_A, SES.missing));
  assert.equal(missing.status, 200);
  assert.equal(missing.body.node.attestation.state, null);

  // node 绑定缺失：node=null（既有 NODE_BINDING_NOT_RECORDED）；不新增 node.attestation 条目。
  const noNode = await getJson(detailUrl(TENANT_B, 'ses.att.tenant-b'), userB);
  assert.equal(noNode.status, 200, JSON.stringify(noNode.body));
  assert.equal(noNode.body.node, null);
  assert.ok(noNode.body.missing.some((item) => item.field === 'node' && item.reason === 'NODE_BINDING_NOT_RECORDED'));
  assert.equal(noNode.body.missing.some((item) => item.field === 'node.attestation'), false);
});
