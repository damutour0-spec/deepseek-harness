// PR-B Phase 1 QA Suite: E1-PAD-01..11 (OQ-02=A, OQ-04=A, OQ-05, B-02, B-06, B-07, B-08).
// Covers console role gate (server-side 403 + automation/mTLS/RIT unaffected), three-audience isolation,
// Ed25519 Signed QR governance, oneTime=true, concurrent replay, CSRF, Idempotency-Key, 8h/30m/logout/revoke,
// and in-process read-only Facade DB assertions on real isolated EmbeddedPostgres.
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import test, { after, before, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { Pool } from 'pg';
import EmbeddedPostgres, { freePort } from './embedded-pg-lifecycle.mjs';
import { ensureEaagpAppRole, migrations } from '../db/migrations.mjs';
import { buildGovernanceApp } from '../src/index.ts';
import { cookieSecureSuffix, issueToken } from '../src/auth-tokens.ts';
import {
  CONSOLE_EXCLUDED_PHASE1_ROLES,
  evaluateSurfaceAccess,
  isConsoleRoleGateExemptRoute,
  registerConsoleRoleGate,
} from '../src/console-role-gate.ts';
import { isPublicAuthPath, PUBLIC_PREFIXES, registerGlobalRuntimeIdentityGate } from '../src/global-runtime-auth.ts';
import { isPadWorkstationEnhancedEnabled } from '../src/pad/config.ts';
import {
  PAD_QR_DOMAIN_PREFIX,
  PAD_QR_SCHEME_PREFIX,
  padCookieSecureSuffix,
  registerPadRoutes,
  signPadQrToken,
  sweepExpiredPadQrConsumption,
  verifyPadQrToken,
} from '../src/pad/index.ts';
import { createBuiltinReadOnlyFacade } from '../src/readonly-facade.ts';
import { QmsAdapterError, QMS_ERROR_CODES } from '../src/integrations/qms-core.ts';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const DB_DIR = fileURLToPath(new URL('../db/', import.meta.url));
const PG_DIR = resolve(HERE, `../.pgdata-prb-pad-${process.pid}`);

const kp1 = generateKeyPairSync('ed25519');
const kp2 = generateKeyPairSync('ed25519');
const kp1Priv = kp1.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const kp1Pub = kp1.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const kp2Priv = kp2.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const kp2Pub = kp2.publicKey.export({ type: 'spki', format: 'pem' }).toString();

const ENV_KEYS = [
  'JWT_SECRET',
  'AUTH_DISABLED',
  'PAD_ENABLED',
  'CONSOLE_ROLE_GATE_ENABLED',
  'PAD_QR_SIGNING_KID',
  'PAD_QR_SIGNING_PRIVATE_KEY_PEM',
  'PAD_QR_TRUSTED_PUBLIC_KEYS_JSON',
  'AUTH_COOKIE_SECURE',
  'ERP_ADAPTER_MODE',
  'QMS_DB_MODE',
];
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

let epg;
let pool;
let app;

function setStandardPadEnv() {
  Object.assign(process.env, {
    JWT_SECRET: 'prb-pad-test-secret-with-at-least-32-chars',
    AUTH_DISABLED: 'false',
    PAD_ENABLED: 'true',
    CONSOLE_ROLE_GATE_ENABLED: 'false',
    PAD_QR_SIGNING_KID: 'qr-k1',
    PAD_QR_SIGNING_PRIVATE_KEY_PEM: kp1Priv,
    PAD_QR_TRUSTED_PUBLIC_KEYS_JSON: JSON.stringify([
      { kid: 'qr-k1', publicKeyPem: kp1Pub, status: 'active' },
      { kid: 'qr-k2', publicKeyPem: kp2Pub, status: 'verify-only' },
    ]),
    AUTH_COOKIE_SECURE: 'true',
    ERP_ADAPTER_MODE: 'mock',
    QMS_DB_MODE: 'mock',
  });
}

before(async () => {
  setStandardPadEnv();
  const port = await freePort();
  epg = new EmbeddedPostgres({ databaseDir: PG_DIR, user: 'mfg', password: 'mfg', port, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase('prb_pad_test');
  pool = epg.track(new Pool({ host: '127.0.0.1', port: epg.options.port, user: 'mfg', password: 'mfg', database: 'prb_pad_test' }));
  const client = await pool.connect();
  try {
    for (const file of migrations) {
      await ensureEaagpAppRole(client, file);
      const sql = readFileSync(`${DB_DIR}${file}`, 'utf8').replace(/--[^\n]*/g, '');
      for (const stmt of sql.split(';').map((s) => s.trim()).filter(Boolean)) {
        await client.query(stmt);
      }
    }
    await client.query("INSERT INTO tenants (id, code, name, status) VALUES ('tenant-a','ta','Tenant A','active'),('tenant-b','tb','Tenant B','active') ON CONFLICT (id) DO NOTHING");
    await client.query(
      "INSERT INTO pad_station (tenant_id, station_id, name, status) VALUES ('tenant-a','LINE1-ST01','Line 1 Station 1','active'),('tenant-a','LINE1-ST02','Line 1 Station 2','active'),('tenant-b','LINE2-ST01','Line 2 Station 1','active') ON CONFLICT DO NOTHING",
    );
    const seedUsers = [
      ['it-admin', 'admin', 'tenant-a'],
      ['asset-adm', 'asset-admin', 'tenant-a'],
      ['grant-apr', 'mkt-grant-approver', 'tenant-a'],
      ['auditor-u', 'auditor', 'tenant-a'],
      ['auto-op', 'automation-operator', 'tenant-a'],
      ['asset-own', 'asset-owner', 'tenant-a'],
      ['role-mnt', 'role-maintainer', 'tenant-a'],
      ['line-sup', 'line-supervisor', 'tenant-a'],
      ['pad-op', 'pad.station.read', 'tenant-a'],
      ['pad-op-revokable', 'pad.station.read', 'tenant-a'],
    ];
    for (const [uid, role, tid] of seedUsers) {
      await client.query("INSERT INTO users (id, name, status) VALUES ($1,$1,'active') ON CONFLICT (id) DO NOTHING", [uid]);
      await client.query('INSERT INTO user_tenants (user_id, tenant_id, is_default) VALUES ($1,$2,true) ON CONFLICT DO NOTHING', [uid, tid]);
      await client.query('INSERT INTO role_assignment (user_id, role, tenant_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [uid, role, tid]);
    }
    // Grant read-only ERP & QMS PDP policies for pad.station.read in tenant-a
    await client.query(
      `INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES
       ('pad.station.read', 'erp-tool:erp.query_work_order', 'erp.tool.invoke', 'tenant-a', 'allow'),
       ('pad.station.read', 'erp-tool:erp.query_work_order_materials', 'erp.tool.invoke', 'tenant-a', 'allow'),
       ('pad.station.read', 'erp-tool:erp.query_inventory_availability', 'erp.tool.invoke', 'tenant-a', 'allow'),
       ('pad.station.read', 'erp-tool:eaagp.check_kitting', 'erp.tool.invoke', 'tenant-a', 'allow'),
       ('pad.station.read', 'qms-tool:qms.search_quality_records', 'qms.tool.invoke', 'tenant-a', 'allow')`,
    );
  } finally {
    client.release();
  }

  app = buildGovernanceApp(pool, Fastify({ logger: false }));
  await app.ready();
});

beforeEach(() => {
  setStandardPadEnv();
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  await rm(PG_DIR, { recursive: true, force: true }).catch(() => {});
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

test('E1-PAD-01 & E1-PAD-02 (OQ-02=A / B-07): /auth/me surfaceAccess, server-side 403 on console API, and automation/exempt unaffected', async () => {
  // Verify exact OQ-02=A exclusions
  assert.deepEqual([...CONSOLE_EXCLUDED_PHASE1_ROLES], ['automation-operator', 'asset-owner', 'role-maintainer']);
  assert.equal(evaluateSurfaceAccess(['admin']).console, true);
  assert.equal(evaluateSurfaceAccess(['asset-admin']).console, true);
  assert.equal(evaluateSurfaceAccess(['mkt-grant-approver']).console, true);
  assert.equal(evaluateSurfaceAccess(['auditor']).console, true);
  for (const excluded of CONSOLE_EXCLUDED_PHASE1_ROLES) {
    assert.equal(evaluateSurfaceAccess([excluded]).console, false, `${excluded} must be excluded in Phase 1`);
  }
  assert.equal(evaluateSurfaceAccess(['pad.station.read']).console, false);

  // /auth/me preserves original fields + adds surfaceAccess
  const mePad = await app.inject({ method: 'GET', url: '/auth/me', headers: { authorization: `Bearer ${issueToken('pad-op')}` } });
  assert.equal(mePad.statusCode, 200);
  assert.equal(mePad.json().userId, 'pad-op');
  assert.deepEqual(mePad.json().roles, ['pad.station.read']);
  assert.equal(mePad.json().surfaceAccess.console, false);
  assert.equal(mePad.json().surfaceAccess.pad, true);

  // CONSOLE_ROLE_GATE_ENABLED=true blocks ordinary & excluded roles directly calling console GET/write APIs
  process.env.CONSOLE_ROLE_GATE_ENABLED = 'true';
  const blockedUsers = ['pad-op', 'auto-op', 'asset-own', 'role-mnt'];
  for (const uid of blockedUsers) {
    const token = issueToken(uid);
    for (const url of ['/api/v1/assets', '/api/v1/approvals', '/audit/events', '/api/v1/tenants/tenant-a/sessions']) {
      const res = await app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${token}` } });
      assert.equal(res.statusCode, 403, `${uid} -> ${url} expected 403, got ${res.statusCode}`);
      assert.equal(res.json().error.code, 'CONSOLE_ACCESS_DENIED');
    }
    // /auth/me and /auth/tenants remain unaffected
    const me = await app.inject({ method: 'GET', url: '/auth/me', headers: { authorization: `Bearer ${token}` } });
    assert.equal(me.statusCode, 200);
    const tenants = await app.inject({ method: 'GET', url: '/auth/tenants', headers: { authorization: `Bearer ${token}` } });
    assert.equal(tenants.statusCode, 200);
  }

  // Denial audit persisted in authz_log
  const denialLogs = await pool.query("SELECT * FROM authz_log WHERE user_id='pad-op' AND allowed=false AND data_scope LIKE '%CONSOLE_ACCESS_DENIED%'");
  assert.ok(denialLogs.rows.length >= 1);

  // Whitelisted governance roles pass console role gate
  for (const uid of ['it-admin', 'asset-adm', 'grant-apr', 'auditor-u']) {
    const res = await app.inject({ method: 'GET', url: '/api/v1/assets', headers: { authorization: `Bearer ${issueToken(uid)}` } });
    assert.notEqual(res.json()?.error?.code, 'CONSOLE_ACCESS_DENIED', `${uid} should pass console role gate`);
  }

  // Automation sweep route (automation-operator) is NOT harmed by console role gate
  const sweepRes = await app.inject({
    method: 'POST',
    url: '/api/v1/approvals/expiry/sweep',
    headers: { authorization: `Bearer ${issueToken('auto-op')}` },
    payload: {},
  });
  assert.notEqual(sweepRes.statusCode, 403, `automation sweep must not be blocked by console gate (got ${sweepRes.statusCode}: ${sweepRes.body})`);
});

test('E1-PAD-03 & E1-PAD-04 (OQ-05 / B-06 / B-08): pad session mfg_token clearing, cross-audience block, barcode & stationId binding', async () => {
  const padConsoleToken = issueToken('pad-op');
  // Unregistered station rejected
  const badStation = await app.inject({
    method: 'POST',
    url: '/api/v1/pad/session',
    headers: { authorization: `Bearer ${padConsoleToken}` },
    payload: { stationId: 'UNREGISTERED-99' },
  });
  assert.equal(badStation.statusCode, 403);
  assert.equal(badStation.json().error.code, 'PAD_STATION_NOT_REGISTERED');

  // Create pad session -> issues mfg_pad_ro AND clears mfg_token
  const createSess = await app.inject({
    method: 'POST',
    url: '/api/v1/pad/session',
    headers: { authorization: `Bearer ${padConsoleToken}` },
    payload: { stationId: 'LINE1-ST01' },
  });
  assert.equal(createSess.statusCode, 200);
  const cookies = Array.isArray(createSess.headers['set-cookie']) ? createSess.headers['set-cookie'] : [String(createSess.headers['set-cookie'])];
  const padCookie = cookies.find((c) => c.startsWith('mfg_pad_ro='));
  const clearConsoleCookie = cookies.find((c) => c.startsWith('mfg_token=;'));
  assert.ok(padCookie, 'must set mfg_pad_ro');
  assert.match(padCookie, /Path=\/api\/v1\/pad/);
  assert.match(padCookie, /SameSite=Strict/);
  assert.ok(clearConsoleCookie && /Max-Age=0/.test(clearConsoleCookie), 'must clear mfg_token');
  const padToken = padCookie.match(/mfg_pad_ro=([^;]+)/)[1];

  // Cross-audience rejections (B-08)
  const padToConsole = await app.inject({ method: 'GET', url: '/api/v1/assets', headers: { authorization: `Bearer ${padToken}` } });
  assert.equal(padToConsole.statusCode, 401);
  const padToQrIssue = await app.inject({
    method: 'POST',
    url: '/api/v1/pad/qr-tokens',
    headers: { authorization: `Bearer ${padToken}` },
    payload: { stationId: 'LINE1-ST01', queryKind: 'kitting_check', workOrderNo: 'WO-MOCK-KITTED-001' },
  });
  assert.equal(padToQrIssue.statusCode, 401);
  const consoleToPadExec = await app.inject({
    method: 'POST',
    url: '/api/v1/pad/station-queries/execute',
    headers: { authorization: `Bearer ${padConsoleToken}`, 'x-requested-with': 'eaagp-pad' },
    payload: { queryKind: 'kitting_check', scanSource: 'physical_barcode', workOrderNo: 'WO-MOCK-KITTED-001' },
  });
  assert.equal(consoleToPadExec.statusCode, 401);

  // Malicious barcode rejected (OQ-05)
  for (const badWo of ['../etc/passwd', "WO'; DROP TABLE sfb;--", 'WO\r\n123', 'A'.repeat(60)]) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/pad/station-queries/execute',
      headers: { cookie: `mfg_pad_ro=${padToken}`, 'x-requested-with': 'eaagp-pad' },
      payload: { queryKind: 'kitting_check', scanSource: 'physical_barcode', workOrderNo: badWo },
    });
    assert.equal(res.statusCode, 400, `bad barcode ${badWo} must return 400`);
    assert.equal(res.json().error.code, 'PAD_INPUT_INVALID');
  }

  // stationId mismatch rejected (B-06)
  const stationMismatch = await app.inject({
    method: 'POST',
    url: '/api/v1/pad/station-queries/execute',
    headers: { cookie: `mfg_pad_ro=${padToken}`, 'x-requested-with': 'eaagp-pad' },
    payload: { queryKind: 'kitting_check', scanSource: 'physical_barcode', workOrderNo: 'WO-MOCK-KITTED-001', stationId: 'LINE1-ST02' },
  });
  assert.equal(stationMismatch.statusCode, 403);
  assert.equal(stationMismatch.json().error.code, 'PAD_STATION_MISMATCH');
});

test('E1-PAD-05..08 (B-06): Ed25519 QR issue authz/audit/rotation/revocation, oneTime:true, 1024B, concurrent replay, retention sweep, CSRF & Idempotency-Key', async () => {
  // 1) Unauthorized role cannot issue QR
  const denyIssue = await app.inject({
    method: 'POST',
    url: '/api/v1/pad/qr-tokens',
    headers: { authorization: `Bearer ${issueToken('pad-op')}` },
    payload: { stationId: 'LINE1-ST01', queryKind: 'kitting_check', workOrderNo: 'WO-MOCK-KITTED-001' },
  });
  assert.equal(denyIssue.statusCode, 403);

  // 2) line-supervisor can issue QR in tenant-a (not tenant-b)
  const denyCrossTenantIssue = await app.inject({
    method: 'POST',
    url: '/api/v1/pad/qr-tokens',
    headers: { authorization: `Bearer ${issueToken('line-sup')}` },
    payload: { tenantId: 'tenant-b', stationId: 'LINE2-ST01', queryKind: 'kitting_check', workOrderNo: 'WO-MOCK-KITTED-001' },
  });
  assert.equal(denyCrossTenantIssue.statusCode, 403);

  const okIssue = await app.inject({
    method: 'POST',
    url: '/api/v1/pad/qr-tokens',
    headers: { authorization: `Bearer ${issueToken('line-sup')}` },
    payload: { stationId: 'LINE1-ST01', queryKind: 'kitting_check', workOrderNo: 'WO-MOCK-KITTED-001' },
  });
  assert.equal(okIssue.statusCode, 200, okIssue.body);
  const { qrToken, jti } = okIssue.json();
  assert.equal(okIssue.json().oneTime, true);

  // Verify audit logged jti without plaintext qrToken
  const issueAudit = await pool.query("SELECT data_scope FROM authz_log WHERE action='sec.lease.issue' AND data_scope LIKE $1", [`%${jti}%`]);
  assert.equal(issueAudit.rows.length, 1);
  assert.equal(String(issueAudit.rows[0].data_scope).includes(qrToken), false, 'plaintext QR must not be persisted in audit');

  // 3) Unit checks: oneTime:false rejected, >1024B rejected, bad jti rejected, key rotation & instant kid revocation
  const fakeOneTimeFalsePayload = Buffer.from(JSON.stringify({
    v: 1, kid: 'qr-k1', jti: 'jti_1234567890123456789012', tenantId: 'tenant-a', stationId: 'LINE1-ST01',
    queryKind: 'kitting_check', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 60, oneTime: false,
  })).toString('base64url');
  const falseCheck = verifyPadQrToken(`${PAD_QR_SCHEME_PREFIX}${fakeOneTimeFalsePayload}.sig`, {
    trustedKeys: [{ kid: 'qr-k1', publicKeyPem: kp1Pub, status: 'active' }],
    expectedTenantId: 'tenant-a',
    expectedStationId: 'LINE1-ST01',
  });
  assert.equal(falseCheck.valid, false);
  assert.equal(falseCheck.code, 'PAD_QR_INVALID');

  const bigCheck = verifyPadQrToken(`${PAD_QR_SCHEME_PREFIX}${'a'.repeat(1100)}.sig`, {
    trustedKeys: [{ kid: 'qr-k1', publicKeyPem: kp1Pub, status: 'active' }],
    expectedTenantId: 'tenant-a',
    expectedStationId: 'LINE1-ST01',
  });
  assert.equal(bigCheck.valid, false);
  assert.equal(bigCheck.code, 'PAD_QR_TOO_LARGE');

  // Key rotation: k2 signs, k1 verify-only still verifies, revoking k1 rejects immediately
  const k2Signed = signPadQrToken({
    tenantId: 'tenant-a', stationId: 'LINE1-ST01', queryKind: 'kitting_check',
    workOrderNo: 'WO-MOCK-KITTED-001', signingKey: { kid: 'qr-k2', privateKeyPem: kp2Priv },
  });
  const rotVerify = verifyPadQrToken(k2Signed.qrToken, {
    trustedKeys: [
      { kid: 'qr-k1', publicKeyPem: kp1Pub, status: 'verify-only' },
      { kid: 'qr-k2', publicKeyPem: kp2Pub, status: 'active' },
    ],
    expectedTenantId: 'tenant-a',
    expectedStationId: 'LINE1-ST01',
  });
  assert.equal(rotVerify.valid, true);
  const revVerify = verifyPadQrToken(qrToken, {
    trustedKeys: [{ kid: 'qr-k1', publicKeyPem: kp1Pub, status: 'revoked' }],
    expectedTenantId: 'tenant-a',
    expectedStationId: 'LINE1-ST01',
  });
  assert.equal(revVerify.valid, false);
  assert.equal(revVerify.code, 'PAD_QR_KEY_REVOKED');

  // 4) Create pad session and test CSRF + concurrent QR replay + Idempotency-Key
  const sessRes = await app.inject({
    method: 'POST',
    url: '/api/v1/pad/session',
    headers: { authorization: `Bearer ${issueToken('pad-op')}` },
    payload: { stationId: 'LINE1-ST01' },
  });
  const padToken = String(sessRes.headers['set-cookie']).match(/mfg_pad_ro=([^;]+)/)[1];

  // Missing X-Requested-With -> 403 CSRF_REJECTED (E1-PAD-08)
  const noCsrf = await app.inject({
    method: 'POST',
    url: '/api/v1/pad/station-queries/execute',
    headers: { cookie: `mfg_pad_ro=${padToken}` },
    payload: { queryKind: 'kitting_check', scanSource: 'physical_barcode', workOrderNo: 'WO-MOCK-KITTED-001' },
  });
  assert.equal(noCsrf.statusCode, 403);
  assert.equal(noCsrf.json().error.code, 'CSRF_REJECTED');

  // Cross-site Sec-Fetch-Site -> 403 CSRF_REJECTED
  const crossSite = await app.inject({
    method: 'POST',
    url: '/api/v1/pad/station-queries/execute',
    headers: { cookie: `mfg_pad_ro=${padToken}`, 'x-requested-with': 'eaagp-pad', 'sec-fetch-site': 'cross-site' },
    payload: { queryKind: 'kitting_check', scanSource: 'physical_barcode', workOrderNo: 'WO-MOCK-KITTED-001' },
  });
  assert.equal(crossSite.statusCode, 403);

  // Concurrent dual scan of the same signed QR -> exactly 1 succeeds, 1 gets 409 PAD_QR_REPLAYED (E1-PAD-07)
  const [scanA, scanB] = await Promise.all([
    app.inject({
      method: 'POST',
      url: '/api/v1/pad/station-queries/execute',
      headers: { cookie: `mfg_pad_ro=${padToken}`, 'x-requested-with': 'eaagp-pad' },
      payload: { queryKind: 'kitting_check', scanSource: 'signed_qr', signedQrToken: qrToken },
    }),
    app.inject({
      method: 'POST',
      url: '/api/v1/pad/station-queries/execute',
      headers: { cookie: `mfg_pad_ro=${padToken}`, 'x-requested-with': 'eaagp-pad' },
      payload: { queryKind: 'kitting_check', scanSource: 'signed_qr', signedQrToken: qrToken },
    }),
  ]);
  const codes = [scanA.statusCode, scanB.statusCode].sort();
  assert.deepEqual(codes, [200, 409]);
  const loser = scanA.statusCode === 409 ? scanA : scanB;
  assert.equal(loser.json().error.code, 'PAD_QR_REPLAYED');

  // Idempotency-Key same params -> cached; different params -> 409 IDEMPOTENT_CONFLICT (E1-PAD-08)
  const idem1 = await app.inject({
    method: 'POST',
    url: '/api/v1/pad/station-queries/execute',
    headers: { cookie: `mfg_pad_ro=${padToken}`, 'x-requested-with': 'eaagp-pad', 'idempotency-key': 'idem-scan-0001' },
    payload: { queryKind: 'kitting_check', scanSource: 'physical_barcode', workOrderNo: 'WO-MOCK-KITTED-001' },
  });
  assert.equal(idem1.statusCode, 200);
  const idem2 = await app.inject({
    method: 'POST',
    url: '/api/v1/pad/station-queries/execute',
    headers: { cookie: `mfg_pad_ro=${padToken}`, 'x-requested-with': 'eaagp-pad', 'idempotency-key': 'idem-scan-0001' },
    payload: { queryKind: 'kitting_check', scanSource: 'physical_barcode', workOrderNo: 'WO-MOCK-KITTED-001' },
  });
  assert.equal(idem2.statusCode, 200);
  assert.equal(idem2.json().requestId, idem1.json().requestId);

  const idemConflict = await app.inject({
    method: 'POST',
    url: '/api/v1/pad/station-queries/execute',
    headers: { cookie: `mfg_pad_ro=${padToken}`, 'x-requested-with': 'eaagp-pad', 'idempotency-key': 'idem-scan-0001' },
    payload: { queryKind: 'kitting_check', scanSource: 'physical_barcode', workOrderNo: 'WO-MOCK-SHORT-002' },
  });
  assert.equal(idemConflict.statusCode, 409, `idemConflict body=${idemConflict.body}`);
  assert.equal(idemConflict.json().error.code, 'IDEMPOTENT_CONFLICT');

  // Retention sweep: only deletes rows where expires_at + 24h < now() (E1-PAD-07)
  await pool.query(
    `INSERT INTO pad_qr_consumption (jti, tenant_id, station_id, consumed_by, expires_at) VALUES
     ('old_jti_12345678901234567890', 'tenant-a', 'LINE1-ST01', 'pad-op', now() - interval '25 hours'),
     ('recent_jti_12345678901234567', 'tenant-a', 'LINE1-ST01', 'pad-op', now() - interval '2 hours')
     ON CONFLICT DO NOTHING`,
  );
  const swept = await sweepExpiredPadQrConsumption(pool);
  assert.ok(swept.deleted >= 1);
  const stillKept = await pool.query("SELECT jti FROM pad_qr_consumption WHERE jti='recent_jti_12345678901234567'");
  assert.equal(stillKept.rows.length, 1);
});

test('E1-PAD-09, E1-PAD-10 & E1-PAD-11 (B-02): 8h/30m/logout/revoke lifecycle, full 4-ERP+1-QMS DB auditTrace, and PARTIAL_DEGRADED + Kill-Switch', async () => {
  // 1) Full work_order_kitting_rework + B-02 DB assertions
  const sessRes = await app.inject({
    method: 'POST',
    url: '/api/v1/pad/session',
    headers: { authorization: `Bearer ${issueToken('pad-op')}` },
    payload: { stationId: 'LINE1-ST01' },
  });
  const padToken = String(sessRes.headers['set-cookie']).match(/mfg_pad_ro=([^;]+)/)[1];

  const execRes = await app.inject({
    method: 'POST',
    url: '/api/v1/pad/station-queries/execute',
    headers: { cookie: `mfg_pad_ro=${padToken}`, 'x-requested-with': 'eaagp-pad' },
    payload: { queryKind: 'work_order_kitting_rework', scanSource: 'physical_barcode', workOrderNo: 'WO-MOCK-SHORT-002', productNo: 'P-QMS-1001' },
  });
  assert.equal(execRes.statusCode, 200, execRes.body);
  const body = execRes.json();
  assert.equal(body.schemaVersion, 'eaagp.pad-station-result/v1');
  assert.equal(body.stationId, 'LINE1-ST01');
  assert.equal(body.status, 'OK');
  assert.equal(body.sources.erp.adapterMode, 'mock');
  assert.ok(body.sources.erp.fixture);
  assert.equal(body.kitting.kitted, false);
  assert.ok(body.kitting.shortages.length > 0);
  assert.equal(body.rework.total, 2);
  assert.equal(body.auditTrace.runtimeActor, null);
  assert.equal(body.auditTrace.toolDecisions.length, 5);

  const decRows = await pool.query('SELECT action, subject_kind, environment FROM authorization_decisions WHERE request_id=$1', [body.requestId]);
  const erpDecs = decRows.rows.filter((r) => r.action === 'erp.tool.invoke');
  const qmsDecs = decRows.rows.filter((r) => r.action === 'qms.tool.invoke');
  assert.equal(erpDecs.length, 4);
  assert.equal(qmsDecs.length, 1);
  for (const r of [...erpDecs, ...qmsDecs]) {
    assert.equal(r.subject_kind, 'human');
    assert.equal(r.environment.runtimeActor, null);
  }
  const erpAudit = await pool.query('SELECT actor_type FROM erp_audit_event WHERE request_id=$1', [body.requestId]);
  assert.equal(erpAudit.rows.length, 4);
  for (const r of erpAudit.rows) assert.equal(r.actor_type, 'human');

  // 2) QMS timeout -> PARTIAL_DEGRADED (rework=null, never 0) & QR jti stays consumed (no rollback)
  let fakeNow = Date.now();
  const degApp = Fastify({ logger: false });
  registerGlobalRuntimeIdentityGate(degApp, pool);
  registerPadRoutes(degApp, pool, {
    nowMs: () => fakeNow,
    facadeDeps: {
      qmsAdapter: {
        mode: 'mysql',
        searchRecords: async () => {
          throw new QmsAdapterError(QMS_ERROR_CODES.DB_QUERY_TIMEOUT, 'qms timeout', 504);
        },
      },
    },
  });
  await degApp.ready();
  try {
    const s2 = await degApp.inject({
      method: 'POST',
      url: '/api/v1/pad/session',
      headers: { authorization: `Bearer ${issueToken('pad-op-revokable')}` },
      payload: { stationId: 'LINE1-ST01' },
    });
    const t2 = String(s2.headers['set-cookie']).match(/mfg_pad_ro=([^;]+)/)[1];
    const qrForTimeout = signPadQrToken({
      tenantId: 'tenant-a', stationId: 'LINE1-ST01', queryKind: 'work_order_kitting_rework',
      workOrderNo: 'WO-MOCK-KITTED-001', productNo: 'P-QMS-1001',
      signingKey: { kid: 'qr-k1', privateKeyPem: kp1Priv }, nowMs: fakeNow,
    });
    const degRes = await degApp.inject({
      method: 'POST',
      url: '/api/v1/pad/station-queries/execute',
      headers: { cookie: `mfg_pad_ro=${t2}`, 'x-requested-with': 'eaagp-pad' },
      payload: { queryKind: 'work_order_kitting_rework', scanSource: 'signed_qr', signedQrToken: qrForTimeout.qrToken },
    });
    assert.equal(degRes.statusCode, 200);
    assert.equal(degRes.json().status, 'PARTIAL_DEGRADED');
    assert.equal(degRes.json().kitting.kitted, true);
    assert.equal(degRes.json().rework, null);
    assert.equal(degRes.json().degradedReasons[0].code, 'QMS_DB_QUERY_TIMEOUT');

    // Re-scanning same QR after degraded result MUST still return 409 (jti NOT rolled back)
    const retryQr = await degApp.inject({
      method: 'POST',
      url: '/api/v1/pad/station-queries/execute',
      headers: { cookie: `mfg_pad_ro=${t2}`, 'x-requested-with': 'eaagp-pad' },
      payload: { queryKind: 'work_order_kitting_rework', scanSource: 'signed_qr', signedQrToken: qrForTimeout.qrToken },
    });
    assert.equal(retryQr.statusCode, 409);
    assert.equal(retryQr.json().error.code, 'PAD_QR_REPLAYED');

    // 30m idle timeout -> 401 PAD_SESSION_IDLE_EXPIRED (E1-PAD-09)
    fakeNow += 31 * 60 * 1000;
    const idleRes = await degApp.inject({
      method: 'GET',
      url: '/api/v1/pad/session',
      headers: { cookie: `mfg_pad_ro=${t2}` },
    });
    assert.equal(idleRes.statusCode, 401);
    assert.equal(idleRes.json().error.code, 'PAD_SESSION_IDLE_EXPIRED');

    // 8h hard limit -> 401 PAD_SESSION_EXPIRED
    fakeNow = Date.now();
    const s3 = await degApp.inject({
      method: 'POST',
      url: '/api/v1/pad/session',
      headers: { authorization: `Bearer ${issueToken('pad-op-revokable', { now: fakeNow })}` },
      payload: { stationId: 'LINE1-ST01' },
    });
    const t3 = String(s3.headers['set-cookie']).match(/mfg_pad_ro=([^;]+)/)[1];
    const sid3 = s3.json().sessionId;
    await pool.query("UPDATE pad_session SET expires_at=now() - interval '1 minute', last_active_at=now() WHERE session_id=$1", [sid3]);
    const expRes = await degApp.inject({ method: 'GET', url: '/api/v1/pad/session', headers: { cookie: `mfg_pad_ro=${t3}` } });
    assert.equal(expRes.statusCode, 401);
    assert.equal(expRes.json().error.code, 'PAD_SESSION_EXPIRED');

    // Logout immediately invalidates cookie (E1-PAD-09)
    const s4 = await degApp.inject({
      method: 'POST',
      url: '/api/v1/pad/session',
      headers: { authorization: `Bearer ${issueToken('pad-op-revokable')}` },
      payload: { stationId: 'LINE1-ST01' },
    });
    const t4 = String(s4.headers['set-cookie']).match(/mfg_pad_ro=([^;]+)/)[1];
    const lo = await degApp.inject({ method: 'POST', url: '/api/v1/pad/logout', headers: { cookie: `mfg_pad_ro=${t4}`, 'x-requested-with': 'eaagp-pad' }, payload: {} });
    assert.equal(lo.statusCode, 200);
    const afterLo = await degApp.inject({ method: 'GET', url: '/api/v1/pad/session', headers: { cookie: `mfg_pad_ro=${t4}` } });
    assert.equal(afterLo.statusCode, 401);

    // Employee departure / revocation immediately blocks active pad session (E1-PAD-09)
    const s5 = await degApp.inject({
      method: 'POST',
      url: '/api/v1/pad/session',
      headers: { authorization: `Bearer ${issueToken('pad-op-revokable')}` },
      payload: { stationId: 'LINE1-ST01' },
    });
    const t5 = String(s5.headers['set-cookie']).match(/mfg_pad_ro=([^;]+)/)[1];
    await pool.query("UPDATE users SET status='left' WHERE id='pad-op-revokable'");
    const afterRevoke = await degApp.inject({ method: 'GET', url: '/api/v1/pad/session', headers: { cookie: `mfg_pad_ro=${t5}` } });
    assert.equal(afterRevoke.statusCode, 403);
  } finally {
    await degApp.close();
  }

  // Kill-Switch: PAD_ENABLED=false returns 503 PAD_DISABLED
  process.env.PAD_ENABLED = 'false';
  const ks = await app.inject({ method: 'GET', url: '/api/v1/pad/session', headers: { cookie: `mfg_pad_ro=${padToken}` } });
  assert.equal(ks.statusCode, 503);
  assert.equal(ks.json().error.code, 'PAD_DISABLED');
});

test('P1-1: Pad cookies default to Secure (both mfg_pad_ro and cleared mfg_token) unless non-prod AUTH_COOKIE_SECURE=false', async () => {
  const prevSecure = process.env.AUTH_COOKIE_SECURE;
  const prevDeploy = process.env.DEPLOYMENT_ENV;
  try {
    // 1) Default env (AUTH_COOKIE_SECURE unset) -> Secure MUST be present on both cookies
    delete process.env.AUTH_COOKIE_SECURE;
    delete process.env.DEPLOYMENT_ENV;
    assert.equal(padCookieSecureSuffix({}), '; Secure');

    const resDefault = await app.inject({
      method: 'POST',
      url: '/api/v1/pad/session',
      headers: { authorization: `Bearer ${issueToken('pad-op')}` },
      payload: { stationId: 'LINE1-ST01' },
    });
    assert.equal(resDefault.statusCode, 200);
    const defaultCookies = Array.isArray(resDefault.headers['set-cookie'])
      ? resDefault.headers['set-cookie']
      : [String(resDefault.headers['set-cookie'])];
    assert.equal(defaultCookies.length, 2);
    for (const c of defaultCookies) {
      assert.match(c, /;\s*Secure/, `default cookie must include Secure: ${c}`);
    }
    const padTokenDefault = defaultCookies[0].match(/mfg_pad_ro=([^;]+)/)[1];
    const logoutDefault = await app.inject({
      method: 'POST',
      url: '/api/v1/pad/logout',
      headers: { cookie: `mfg_pad_ro=${padTokenDefault}`, 'x-requested-with': 'eaagp-pad' },
      payload: {},
    });
    assert.equal(logoutDefault.statusCode, 200);
    assert.match(String(logoutDefault.headers['set-cookie']), /;\s*Secure/);

    // 2) Explicit dev/test AUTH_COOKIE_SECURE=false -> omits Secure
    process.env.AUTH_COOKIE_SECURE = 'false';
    assert.equal(padCookieSecureSuffix({ AUTH_COOKIE_SECURE: 'false' }), '');
    const resDev = await app.inject({
      method: 'POST',
      url: '/api/v1/pad/session',
      headers: { authorization: `Bearer ${issueToken('pad-op')}` },
      payload: { stationId: 'LINE1-ST01' },
    });
    assert.equal(resDev.statusCode, 200);
    const devCookies = Array.isArray(resDev.headers['set-cookie'])
      ? resDev.headers['set-cookie']
      : [String(resDev.headers['set-cookie'])];
    for (const c of devCookies) {
      assert.equal(/;\s*Secure/.test(c), false, `dev explicit false should omit Secure: ${c}`);
    }

    // 3) Production ALWAYS forces Secure even if AUTH_COOKIE_SECURE=false
    assert.equal(padCookieSecureSuffix({ DEPLOYMENT_ENV: 'production', AUTH_COOKIE_SECURE: 'false' }), '; Secure');
  } finally {
    if (prevSecure === undefined) delete process.env.AUTH_COOKIE_SECURE;
    else process.env.AUTH_COOKIE_SECURE = prevSecure;
    if (prevDeploy === undefined) delete process.env.DEPLOYMENT_ENV;
    else process.env.DEPLOYMENT_ENV = prevDeploy;
  }
});

test('P1-2 & Obs #6: Console role gate does NOT exempt /api/v1/automation/* write/control routes or /admin for human callers', async () => {
  assert.equal(isConsoleRoleGateExemptRoute('POST', '/admin'), false);
  assert.equal(isConsoleRoleGateExemptRoute('POST', '/api/v1/automation/dispatches'), false);
  assert.equal(isConsoleRoleGateExemptRoute('GET', '/api/v1/automation/dispatches'), false);
  assert.equal(isConsoleRoleGateExemptRoute('POST', '/api/v1/automation/dispatches/k1/dispatch'), false);
  assert.equal(isConsoleRoleGateExemptRoute('POST', '/api/v1/automation/dispatches/k1/retry'), false);
  assert.equal(isConsoleRoleGateExemptRoute('POST', '/api/v1/automation/dispatches/k1/replay'), false);
  assert.equal(isConsoleRoleGateExemptRoute('POST', '/api/v1/automation/dispatches/k1/tool-state'), false);
  assert.equal(isConsoleRoleGateExemptRoute('POST', '/api/v1/automation/dispatches/k1/dead-letter/close'), false);
  // Exact internal sweeps remain exempted
  assert.equal(isConsoleRoleGateExemptRoute('POST', '/api/v1/automation/dispatches/ttl-sweep'), true);
  assert.equal(isConsoleRoleGateExemptRoute('POST', '/api/v1/approvals/expiry/sweep'), true);

  process.env.CONSOLE_ROLE_GATE_ENABLED = 'true';
  const automationRoutes = [
    ['POST', '/api/v1/automation/dispatches'],
    ['GET', '/api/v1/automation/dispatches'],
    ['POST', '/api/v1/automation/dispatches/k1/dispatch'],
    ['POST', '/api/v1/automation/dispatches/k1/retry'],
    ['POST', '/api/v1/automation/dispatches/k1/replay'],
    ['POST', '/api/v1/automation/dispatches/k1/tool-state'],
    ['POST', '/api/v1/automation/dispatches/k1/dead-letter/close'],
  ];
  for (const uid of ['auto-op', 'pad-op', 'asset-own', 'role-mnt']) {
    const token = issueToken(uid);
    for (const [method, url] of automationRoutes) {
      const res = await app.inject({
        method,
        url,
        headers: { authorization: `Bearer ${token}` },
        ...(method === 'POST' ? { payload: {} } : {}),
      });
      assert.equal(res.statusCode, 403, `${uid} ${method} ${url} expected 403, got ${res.statusCode}`);
      assert.equal(res.json().error.code, 'CONSOLE_ACCESS_DENIED');
    }
  }
  // Whitelisted IT admin is NOT blocked by console role gate
  const adminList = await app.inject({
    method: 'GET',
    url: '/api/v1/automation/dispatches',
    headers: { authorization: `Bearer ${issueToken('it-admin')}` },
  });
  assert.notEqual(adminList.json()?.error?.code, 'CONSOLE_ACCESS_DENIED');

  // Owner item291 Kill-Switch / default-OFF rollback E1 proof: flipping CONSOLE_ROLE_GATE_ENABLED true -> false restores legacy access immediately
  process.env.CONSOLE_ROLE_GATE_ENABLED = 'false';
  const padAfterRollback = await app.inject({
    method: 'GET',
    url: '/api/v1/assets',
    headers: { authorization: `Bearer ${issueToken('pad-op')}` },
  });
  assert.notEqual(padAfterRollback.json()?.error?.code, 'CONSOLE_ACCESS_DENIED');
  const autoAfterRollback = await app.inject({
    method: 'GET',
    url: '/api/v1/automation/dispatches',
    headers: { authorization: `Bearer ${issueToken('auto-op')}` },
  });
  assert.notEqual(autoAfterRollback.json()?.error?.code, 'CONSOLE_ACCESS_DENIED');
});

test('Obs #8 & Obs #9: readonly-facade forbids ERP/QMS mock in production; /pad/session enforces WeCom SSO authMethod when required', async () => {
  // Obs #8: ERP & QMS mock forbidden in production/pilot mode
  const prodFacade = createBuiltinReadOnlyFacade({
    db: pool,
    env: { NODE_ENV: 'production', ERP_ADAPTER_MODE: 'mock', QMS_DB_MODE: 'mock' },
  });
  await assert.rejects(
    () => prodFacade.execute({
      queryKind: 'kitting_check',
      principal: { userId: 'pad-op', tenantId: 'tenant-a', roles: ['pad.station.read'] },
      requestId: 'req-prod-erp-mock',
      stationId: 'LINE1-ST01',
      workOrderNo: 'WO-MOCK-KITTED-001',
    }),
    (err) => err.status === 503 && err.code === 'ERP_MOCK_FORBIDDEN_IN_PRODUCTION',
  );
  await assert.rejects(
    () => prodFacade.execute({
      queryKind: 'rework_history',
      principal: { userId: 'pad-op', tenantId: 'tenant-a', roles: ['pad.station.read'] },
      requestId: 'req-prod-qms-mock',
      stationId: 'LINE1-ST01',
      productNo: 'P-QMS-1001',
    }),
    (err) => err.status === 503 && err.code === 'QMS_MOCK_FORBIDDEN_IN_PRODUCTION',
  );

  // Obs #9 (OQ-04): PAD_REQUIRE_WECOM_SSO=true rejects non-WeCom human tokens and allows authMethod=wecom-sso
  const prevReqWecom = process.env.PAD_REQUIRE_WECOM_SSO;
  process.env.PAD_REQUIRE_WECOM_SSO = 'true';
  try {
    const nonWecomToken = issueToken('pad-op');
    const rejected = await app.inject({
      method: 'POST',
      url: '/api/v1/pad/session',
      headers: { authorization: `Bearer ${nonWecomToken}` },
      payload: { stationId: 'LINE1-ST01' },
    });
    assert.equal(rejected.statusCode, 403);
    assert.equal(rejected.json().error.code, 'PAD_WECOM_SSO_REQUIRED');

    const wecomToken = issueToken('pad-op', { claims: { authMethod: 'wecom-sso' } });
    const accepted = await app.inject({
      method: 'POST',
      url: '/api/v1/pad/session',
      headers: { authorization: `Bearer ${wecomToken}` },
      payload: { stationId: 'LINE1-ST01' },
    });
    assert.equal(accepted.statusCode, 200);
  } finally {
    if (prevReqWecom === undefined) delete process.env.PAD_REQUIRE_WECOM_SSO;
    else process.env.PAD_REQUIRE_WECOM_SSO = prevReqWecom;
  }
});

test('Phase 2 QA Obs #1: Unified Secure cookie policy honors NODE_ENV=production, DEPLOYMENT_ENV=production, HTTPS proxy, and aligns auth/console/pad cookies', async () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevDeployEnv = process.env.DEPLOYMENT_ENV;
  const prevCookieSecure = process.env.AUTH_COOKIE_SECURE;
  const prevCorpId = process.env.WECOM_CORP_ID;
  const prevCorpSecret = process.env.WECOM_CORP_SECRET;
  const prevRedirectUri = process.env.AUTH_REDIRECT_URI;
  try {
    // 1) Pure helper contract: NODE_ENV=production & DEPLOYMENT_ENV=production & HTTPS proxy ALL force '; Secure'
    assert.equal(cookieSecureSuffix({}), '; Secure');
    assert.equal(cookieSecureSuffix({ AUTH_COOKIE_SECURE: 'false' }), '');
    assert.equal(cookieSecureSuffix({ NODE_ENV: 'production', AUTH_COOKIE_SECURE: 'false' }), '; Secure');
    assert.equal(cookieSecureSuffix({ DEPLOYMENT_ENV: 'production', AUTH_COOKIE_SECURE: 'false' }), '; Secure');
    assert.equal(
      cookieSecureSuffix({ AUTH_COOKIE_SECURE: 'false' }, { headers: { 'x-forwarded-proto': 'https' } }),
      '; Secure',
    );
    assert.equal(
      padCookieSecureSuffix({ NODE_ENV: 'production', AUTH_COOKIE_SECURE: 'false' }),
      '; Secure',
    );

    // 2) Live /auth/wecom/login cookie uses unified policy: default unset -> Secure; NODE_ENV=production + false -> Secure!
    process.env.WECOM_CORP_ID = 'corp-p2';
    process.env.WECOM_CORP_SECRET = 'sec-p2';
    process.env.AUTH_REDIRECT_URI = 'https://eaagp.corp/auth/wecom/callback';
    delete process.env.AUTH_COOKIE_SECURE;
    delete process.env.DEPLOYMENT_ENV;
    delete process.env.NODE_ENV;
    const loginDefault = await app.inject({ method: 'GET', url: '/auth/wecom/login' });
    assert.equal(loginDefault.statusCode, 302);
    assert.match(String(loginDefault.headers['set-cookie']), /;\s*Secure/, 'auth login default must include Secure');

    process.env.NODE_ENV = 'production';
    process.env.AUTH_COOKIE_SECURE = 'false';
    const loginProdNodeEnv = await app.inject({ method: 'GET', url: '/auth/wecom/login' });
    assert.equal(loginProdNodeEnv.statusCode, 302);
    assert.match(String(loginProdNodeEnv.headers['set-cookie']), /;\s*Secure/, 'NODE_ENV=production must force Secure even if AUTH_COOKIE_SECURE=false');

    // Non-prod with x-forwarded-proto: https also forces Secure
    process.env.NODE_ENV = 'development';
    process.env.AUTH_COOKIE_SECURE = 'false';
    const loginProxyHttps = await app.inject({
      method: 'GET',
      url: '/auth/wecom/login',
      headers: { 'x-forwarded-proto': 'https' },
    });
    assert.equal(loginProxyHttps.statusCode, 302);
    assert.match(String(loginProxyHttps.headers['set-cookie']), /;\s*Secure/, 'x-forwarded-proto: https must force Secure');
  } finally {
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prevNodeEnv;
    if (prevDeployEnv === undefined) delete process.env.DEPLOYMENT_ENV; else process.env.DEPLOYMENT_ENV = prevDeployEnv;
    if (prevCookieSecure === undefined) delete process.env.AUTH_COOKIE_SECURE; else process.env.AUTH_COOKIE_SECURE = prevCookieSecure;
    if (prevCorpId === undefined) delete process.env.WECOM_CORP_ID; else process.env.WECOM_CORP_ID = prevCorpId;
    if (prevCorpSecret === undefined) delete process.env.WECOM_CORP_SECRET; else process.env.WECOM_CORP_SECRET = prevCorpSecret;
    if (prevRedirectUri === undefined) delete process.env.AUTH_REDIRECT_URI; else process.env.AUTH_REDIRECT_URI = prevRedirectUri;
  }
});

test('Phase 2 QA Obs #2: /admin removed from PUBLIC_PREFIXES, exact public path matching enforced, and /admin aligned with console-role-gate', async () => {
  assert.equal(PUBLIC_PREFIXES.includes('/admin'), false, '/admin must NOT be in PUBLIC_PREFIXES');
  assert.equal(isPublicAuthPath('/admin'), false);
  assert.equal(isPublicAuthPath('/admin/settings'), false);
  assert.equal(isPublicAuthPath('/healthz'), true);
  assert.equal(isPublicAuthPath('/healthz/evil'), false, 'exact path match prevents prefix spoofing');
  assert.equal(isPublicAuthPath('/auth/wecom/login'), true);
  assert.equal(isPublicAuthPath('/auth/wecom/login-evil'), false);
  assert.equal(isConsoleRoleGateExemptRoute('GET', '/admin'), false);
  assert.equal(isConsoleRoleGateExemptRoute('GET', '/admin/anything'), false);

  // Unauthenticated request to /admin must be rejected 401 by global auth gate (never bypass auth!)
  const unauthAdminGet = await app.inject({ method: 'GET', url: '/admin' });
  assert.equal(unauthAdminGet.statusCode, 401);
  const unauthAdminPost = await app.inject({ method: 'POST', url: '/admin', payload: {} });
  assert.equal(unauthAdminPost.statusCode, 401);

  // Even on a mounted /admin route, CONSOLE_ROLE_GATE_ENABLED=true blocks non-console humans with 403 CONSOLE_ACCESS_DENIED
  const adminTestApp = Fastify({ logger: false });
  registerGlobalRuntimeIdentityGate(adminTestApp, pool);
  registerConsoleRoleGate(adminTestApp, pool);
  adminTestApp.get('/admin', async () => ({ ok: true }));
  await adminTestApp.ready();
  const prevGate = process.env.CONSOLE_ROLE_GATE_ENABLED;
  process.env.CONSOLE_ROLE_GATE_ENABLED = 'true';
  try {
    const anon = await adminTestApp.inject({ method: 'GET', url: '/admin' });
    assert.equal(anon.statusCode, 401);

    const padOpDenied = await adminTestApp.inject({
      method: 'GET',
      url: '/admin',
      headers: { authorization: `Bearer ${issueToken('pad-op')}` },
    });
    assert.equal(padOpDenied.statusCode, 403);
    assert.equal(padOpDenied.json().error.code, 'CONSOLE_ACCESS_DENIED');

    const itAdminAllowed = await adminTestApp.inject({
      method: 'GET',
      url: '/admin',
      headers: { authorization: `Bearer ${issueToken('it-admin')}` },
    });
    assert.equal(itAdminAllowed.statusCode, 200);
  } finally {
    if (prevGate === undefined) delete process.env.CONSOLE_ROLE_GATE_ENABLED;
    else process.env.CONSOLE_ROLE_GATE_ENABLED = prevGate;
    await adminTestApp.close();
  }
});

test('Phase 2 /pad Workstation Enhancement Flag: defaults OFF and supports one-click Kill-Switch rollback to Phase 1', async () => {
  const prevEnh = process.env.PAD_WORKSTATION_ENHANCED_ENABLED;
  try {
    delete process.env.PAD_WORKSTATION_ENHANCED_ENABLED;
    assert.equal(isPadWorkstationEnhancedEnabled({ PAD_ENABLED: 'true' }), false);

    const sDefault = await app.inject({
      method: 'POST',
      url: '/api/v1/pad/session',
      headers: { authorization: `Bearer ${issueToken('pad-op')}` },
      payload: { stationId: 'LINE1-ST01' },
    });
    assert.equal(sDefault.statusCode, 200);
    assert.equal(sDefault.json().enhancedUxEnabled, false);
    const padToken = String(sDefault.headers['set-cookie']).match(/mfg_pad_ro=([^;]+)/)[1];

    // Turn ON -> enhancedUxEnabled=true
    process.env.PAD_WORKSTATION_ENHANCED_ENABLED = 'true';
    const sOn = await app.inject({
      method: 'GET',
      url: '/api/v1/pad/session',
      headers: { cookie: `mfg_pad_ro=${padToken}` },
    });
    assert.equal(sOn.statusCode, 200);
    assert.equal(sOn.json().enhancedUxEnabled, true);

    // One-click rollback OFF -> enhancedUxEnabled=false immediately
    process.env.PAD_WORKSTATION_ENHANCED_ENABLED = 'false';
    const sOff = await app.inject({
      method: 'GET',
      url: '/api/v1/pad/session',
      headers: { cookie: `mfg_pad_ro=${padToken}` },
    });
    assert.equal(sOff.statusCode, 200);
    assert.equal(sOff.json().enhancedUxEnabled, false);
  } finally {
    if (prevEnh === undefined) delete process.env.PAD_WORKSTATION_ENHANCED_ENABLED;
    else process.env.PAD_WORKSTATION_ENHANCED_ENABLED = prevEnh;
  }
});
