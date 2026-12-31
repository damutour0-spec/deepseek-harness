// PR-B Phase 1 QA Suite: E1-EMB-01..08, E1-EMB-11..12 (OQ-03=A, OQ-06=A, B-01, B-02, B-08).
// Runs on real isolated EmbeddedPostgres + buildGovernanceApp (100% offline).
import assert from 'node:assert/strict';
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
import { issueToken } from '../src/auth-tokens.ts';
import { assertEmbedOriginIsolation, buildTenantEmbedCsp, isEmbedPortalHostEnabled, resolveTenantEmbedOrigins } from '../src/embed/index.ts';
import { registerGlobalRuntimeIdentityGate } from '../src/global-runtime-auth.ts';
import { embedCookieSecureSuffix, registerEmbedRoutes } from '../src/embed/routes.ts';
import { QmsAdapterError, QMS_ERROR_CODES } from '../src/integrations/qms-core.ts';

import { EMBED_SDK_VERSION } from '../../packages/embed-sdk/src/protocol.ts';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const DB_DIR = fileURLToPath(new URL('../db/', import.meta.url));
const PG_DIR = resolve(HERE, `../.pgdata-prb-emb-${process.pid}`);

const PORTAL_CERT_FP = 'AA:BB:CC:DD:PORTAL';
const ENV_KEYS = [
  'JWT_SECRET',
  'AUTH_DISABLED',
  'EMBED_ENABLED',
  'EMBED_KILL_SWITCH',
  'EMBED_PORTAL_HOST_ENABLED',
  'EMBED_PUBLIC_ORIGIN',
  'CONSOLE_PUBLIC_ORIGIN',
  'EMBED_TENANT_ORIGINS_JSON',
  'EMBED_PORTAL_SERVICES_JSON',
  'SERVICE_PRINCIPALS',
  'AUTH_COOKIE_SECURE',
  'ERP_ADAPTER_MODE',
  'QMS_DB_MODE',
];
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

let epg;
let pool;
let app;

function setStandardEmbedEnv() {
  delete process.env.EMBED_KILL_SWITCH;
  delete process.env.EMBED_PORTAL_HOST_ENABLED;
  Object.assign(process.env, {
    JWT_SECRET: 'prb-embed-test-secret-with-at-least-32-chars',
    AUTH_DISABLED: 'false',
    EMBED_ENABLED: 'true',
    EMBED_PUBLIC_ORIGIN: 'https://embed.eaagp.corp',
    CONSOLE_PUBLIC_ORIGIN: 'https://eaagp.corp',
    EMBED_TENANT_ORIGINS_JSON: JSON.stringify({
      'tenant-a': ['https://oa-a.corp'],
      'tenant-b': ['https://oa-b.corp'],
      'tenant-bad-wild': ['https://*.corp'],
      'tenant-bad-http': ['http://oa-c.corp'],
    }),
    EMBED_PORTAL_SERVICES_JSON: JSON.stringify({
      'portal-oa-a': ['tenant-a'],
    }),
    SERVICE_PRINCIPALS: JSON.stringify({
      [PORTAL_CERT_FP]: 'portal-oa-a',
    }),
    AUTH_COOKIE_SECURE: 'true',
    ERP_ADAPTER_MODE: 'mock',
    QMS_DB_MODE: 'mock',
  });
}

before(async () => {
  setStandardEmbedEnv();
  const port = await freePort();
  epg = new EmbeddedPostgres({ databaseDir: PG_DIR, user: 'mfg', password: 'mfg', port, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase('prb_emb_test');
  pool = epg.track(new Pool({ host: '127.0.0.1', port: epg.options.port, user: 'mfg', password: 'mfg', database: 'prb_emb_test' }));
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
    await client.query("INSERT INTO users (id, name, status) VALUES ('biz-user','Biz User','active') ON CONFLICT (id) DO NOTHING");
    await client.query("INSERT INTO user_tenants (user_id, tenant_id, is_default) VALUES ('biz-user','tenant-a',true) ON CONFLICT DO NOTHING");
    await client.query("INSERT INTO role_assignment (user_id, role, tenant_id) VALUES ('biz-user','embed.widget.read','tenant-a') ON CONFLICT DO NOTHING");
    // Grant DB PDP policies for embed.widget.read on ERP read tools & QMS read tool (tenant-a scoped)
    await client.query(
      `INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES
       ('embed.widget.read', 'erp-tool:erp.query_work_order', 'erp.tool.invoke', 'tenant-a', 'allow'),
       ('embed.widget.read', 'erp-tool:erp.query_work_order_materials', 'erp.tool.invoke', 'tenant-a', 'allow'),
       ('embed.widget.read', 'erp-tool:erp.query_inventory_availability', 'erp.tool.invoke', 'tenant-a', 'allow'),
       ('embed.widget.read', 'erp-tool:eaagp.check_kitting', 'erp.tool.invoke', 'tenant-a', 'allow'),
       ('embed.widget.read', 'qms-tool:qms.search_quality_records', 'qms.tool.invoke', 'tenant-a', 'allow')`,
    );
  } finally {
    client.release();
  }

  app = buildGovernanceApp(pool, Fastify({ logger: false }));
  await app.ready();
});

beforeEach(() => {
  setStandardEmbedEnv();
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

test('E1-EMB-01: EMBED_ENABLED=false returns 503 EMBED_DISABLED and frame-ancestors none', async () => {
  process.env.EMBED_ENABLED = 'false';
  const html = await app.inject({ method: 'GET', url: '/embed/v1/t/tenant-a/kitting-summary' });
  assert.equal(html.statusCode, 503);
  assert.match(String(html.headers['content-security-policy']), /frame-ancestors 'none'/);

  const exchange = await app.inject({ method: 'POST', url: '/api/v1/embed/session/exchange', payload: { ticket: 'x' } });
  assert.equal(exchange.statusCode, 503);
  assert.equal(exchange.json().error.code, 'EMBED_DISABLED');
});

test('E1-EMB-02 (OQ-06=A / B-01): same-origin single-domain deployment fails closed', async () => {
  assert.throws(
    () => assertEmbedOriginIsolation({ EMBED_PUBLIC_ORIGIN: 'https://eaagp.corp', CONSOLE_PUBLIC_ORIGIN: 'https://eaagp.corp' }),
    /EMBED_SAME_ORIGIN_FORBIDDEN/,
  );
  process.env.EMBED_PUBLIC_ORIGIN = 'https://eaagp.corp';
  const res = await app.inject({ method: 'GET', url: '/embed/v1/t/tenant-a/kitting-summary' });
  assert.equal(res.statusCode, 503);
  assert.match(String(res.headers['content-security-policy']), /frame-ancestors 'none'/);
});

test('E1-EMB-03 (B-01): per-tenant CSP frame-ancestors never leaks other tenants and blocks wildcard/http', async () => {
  const resA = await app.inject({ method: 'GET', url: '/embed/v1/t/tenant-a/kitting-summary' });
  assert.equal(resA.statusCode, 200);
  const cspA = String(resA.headers['content-security-policy']);
  assert.match(cspA, /frame-ancestors https:\/\/oa-a\.corp;/);
  assert.equal(cspA.includes('oa-b.corp'), false);

  const resB = await app.inject({ method: 'GET', url: '/embed/v1/t/tenant-b/kitting-summary' });
  assert.equal(resB.statusCode, 200);
  const cspB = String(resB.headers['content-security-policy']);
  assert.match(cspB, /frame-ancestors https:\/\/oa-b\.corp;/);
  assert.equal(cspB.includes('oa-a.corp'), false);

  // Wildcard & HTTP fail closed to frame-ancestors 'none'
  assert.deepEqual(resolveTenantEmbedOrigins('tenant-bad-wild'), []);
  assert.deepEqual(resolveTenantEmbedOrigins('tenant-bad-http'), []);
  assert.match(buildTenantEmbedCsp([]), /frame-ancestors 'none'/);
  const resWild = await app.inject({ method: 'GET', url: '/embed/v1/t/tenant-bad-wild/kitting-summary' });
  assert.equal(resWild.statusCode, 403);
  assert.match(String(resWild.headers['content-security-policy']), /frame-ancestors 'none'/);
});

test('E1-EMB-04..08 & E1-EMB-11: B2B one-time ticket, E-2 SSO downgrade, cross-audience block, tenantHint check, and B-02 DB assertions', async () => {
  // 1) mTLS service portal-oa-a cannot issue ticket for tenant-b
  const forbiddenTicket = await app.inject({
    method: 'POST',
    url: '/api/v1/embed/tickets',
    headers: { 'x-client-cert-fp': PORTAL_CERT_FP },
    payload: { tenantId: 'tenant-b', userId: 'biz-user', hostOrigin: 'https://oa-b.corp' },
  });
  // Note: x-client-cert-fp header alone is NOT trusted by TLS socket (auth-security), so verify direct service auth via fastify inject with verified socket mock
  assert.equal(forbiddenTicket.statusCode, 401);

  // Build isolated app with controlled mTLS socket for ticket issuance test
  const ticketApp = Fastify({ logger: false });
  ticketApp.addHook('onRequest', async (req) => {
    if (req.headers['x-test-mtls-service'] === 'portal-oa-a') {
      (req).auth = { serviceId: 'portal-oa-a', serviceTenantId: 'tenant-a', fingerprint: PORTAL_CERT_FP, externalService: true };
    }
  });
  registerEmbedRoutes(ticketApp, pool);
  await ticketApp.ready();
  let issuedTicket;
  try {
    const denyB = await ticketApp.inject({
      method: 'POST',
      url: '/api/v1/embed/tickets',
      headers: { 'x-test-mtls-service': 'portal-oa-a' },
      payload: { tenantId: 'tenant-b', userId: 'biz-user', hostOrigin: 'https://oa-b.corp' },
    });
    assert.equal(denyB.statusCode, 403);
    assert.equal(denyB.json().error.code, 'EMBED_SERVICE_TENANT_DENIED');

    const denyOrigin = await ticketApp.inject({
      method: 'POST',
      url: '/api/v1/embed/tickets',
      headers: { 'x-test-mtls-service': 'portal-oa-a' },
      payload: { tenantId: 'tenant-a', userId: 'biz-user', hostOrigin: 'https://oa-b.corp' },
    });
    assert.equal(denyOrigin.statusCode, 403);
    assert.equal(denyOrigin.json().error.code, 'EMBED_ORIGIN_NOT_ALLOWED');

    const okTkt = await ticketApp.inject({
      method: 'POST',
      url: '/api/v1/embed/tickets',
      headers: { 'x-test-mtls-service': 'portal-oa-a' },
      payload: { tenantId: 'tenant-a', userId: 'biz-user', hostOrigin: 'https://oa-a.corp' },
    });
    assert.equal(okTkt.statusCode, 200);
    issuedTicket = okTkt.json().ticket;
    assert.ok(issuedTicket);
  } finally {
    await ticketApp.close();
  }

  // 2) Exchange ticket once via production app -> host-only mfg_embed_ro cookie
  const exchange = await app.inject({
    method: 'POST',
    url: '/api/v1/embed/session/exchange',
    headers: { origin: 'https://oa-a.corp' },
    payload: { ticket: issuedTicket },
  });
  assert.equal(exchange.statusCode, 200);
  const embedCookie = String(exchange.headers['set-cookie']);
  assert.match(embedCookie, /mfg_embed_ro=/);
  assert.match(embedCookie, /Path=\/api\/v1\/embed/);
  assert.match(embedCookie, /SameSite=None/);
  assert.match(embedCookie, /Partitioned/);
  assert.equal(/Domain=/i.test(embedCookie), false, 'mfg_embed_ro must be host-only');
  const embedToken = embedCookie.match(/mfg_embed_ro=([^;]+)/)[1];

  // Replay ticket -> 401
  const replay = await app.inject({
    method: 'POST',
    url: '/api/v1/embed/session/exchange',
    headers: { origin: 'https://oa-a.corp' },
    payload: { ticket: issuedTicket },
  });
  assert.equal(replay.statusCode, 401);

  // 3) Mode E-2 SSO downgrade enforces tenant hostOrigin/Origin allowlist (E1-EMB-05)
  const consoleToken = issueToken('biz-user');
  const badSso = await app.inject({
    method: 'POST',
    url: '/api/v1/embed/session/from-sso',
    headers: { authorization: `Bearer ${consoleToken}`, origin: 'https://evil.corp' },
    payload: { tenantId: 'tenant-a', hostOrigin: 'https://evil.corp' },
  });
  assert.equal(badSso.statusCode, 403);
  const okSso = await app.inject({
    method: 'POST',
    url: '/api/v1/embed/session/from-sso',
    headers: { authorization: `Bearer ${consoleToken}`, origin: 'https://oa-a.corp' },
    payload: { tenantId: 'tenant-a', hostOrigin: 'https://oa-a.corp' },
  });
  assert.equal(okSso.statusCode, 200);
  assert.equal(okSso.json().audience, 'mfg-embed-ro');

  // 4) Cross-audience isolation (E1-EMB-06 & E1-EMB-07, B-08)
  const embedToConsole = await app.inject({
    method: 'GET',
    url: '/api/v1/assets',
    headers: { authorization: `Bearer ${embedToken}` },
  });
  assert.equal(embedToConsole.statusCode, 401);

  const embedToPad = await app.inject({
    method: 'GET',
    url: '/api/v1/pad/session',
    headers: { authorization: `Bearer ${embedToken}` },
  });
  assert.equal(embedToPad.statusCode, 401);

  const consoleToWidget = await app.inject({
    method: 'GET',
    url: '/api/v1/embed/v1/widgets/kitting-summary?workOrderNo=WO-MOCK-KITTED-001',
    headers: { authorization: `Bearer ${consoleToken}`, origin: 'https://oa-a.corp' },
  });
  assert.equal(consoleToWidget.statusCode, 401);

  // 5) tenantHint mismatch -> 403 EMBED_TENANT_MISMATCH (E1-EMB-08)
  const mismatch = await app.inject({
    method: 'GET',
    url: '/api/v1/embed/v1/widgets/kitting-summary?workOrderNo=WO-MOCK-KITTED-001&tenantHint=tenant-b',
    headers: { cookie: `mfg_embed_ro=${embedToken}`, origin: 'https://oa-a.corp' },
  });
  assert.equal(mismatch.statusCode, 403);
  assert.equal(mismatch.json().error.code, 'EMBED_TENANT_MISMATCH');

  // 6) Per-request Origin mismatch -> 403 (B-01)
  const wrongOriginWidget = await app.inject({
    method: 'GET',
    url: '/api/v1/embed/v1/widgets/kitting-summary?workOrderNo=WO-MOCK-KITTED-001',
    headers: { cookie: `mfg_embed_ro=${embedToken}`, origin: 'https://oa-b.corp' },
  });
  assert.equal(wrongOriginWidget.statusCode, 403);

  // 7) Valid kitting-summary & quality-records -> B-02 DB assertions!
  const kitRes = await app.inject({
    method: 'GET',
    url: '/api/v1/embed/v1/widgets/kitting-summary?workOrderNo=WO-MOCK-KITTED-001',
    headers: { cookie: `mfg_embed_ro=${embedToken}`, origin: 'https://oa-a.corp' },
  });
  assert.equal(kitRes.statusCode, 200, kitRes.body);
  const kitBody = kitRes.json();
  assert.equal(kitBody.kitting.kitted, true);
  assert.equal(kitBody.auditTrace.runtimeActor, null);
  assert.equal(kitBody.auditTrace.toolDecisions.length, 4);
  assert.deepEqual(
    kitBody.auditTrace.toolDecisions.map((t) => t.toolName),
    ['erp.query_work_order', 'erp.query_work_order_materials', 'erp.query_inventory_availability', 'eaagp.check_kitting'],
  );

  // DB assertion: 4 ERP authorization_decisions rows with subject_kind='human' & runtimeActor=null
  const erpDecRows = await pool.query(
    "SELECT resource, subject_kind, environment FROM authorization_decisions WHERE request_id=$1 AND action='erp.tool.invoke'",
    [kitBody.auditTrace.requestId],
  );
  assert.equal(erpDecRows.rows.length, 4);
  for (const row of erpDecRows.rows) {
    assert.equal(row.subject_kind, 'human');
    assert.equal(row.environment.runtimeActor, null);
  }
  // DB assertion: 4 erp_audit_event rows with actor_type='human' matching DB CHECK & auditEventIds
  const erpAuditRows = await pool.query(
    'SELECT event_id, actor_type, decision_id FROM erp_audit_event WHERE request_id=$1',
    [kitBody.auditTrace.requestId],
  );
  assert.equal(erpAuditRows.rows.length, 4);
  for (const row of erpAuditRows.rows) {
    assert.equal(row.actor_type, 'human');
    assert.ok(row.decision_id);
  }

  // Quality-records widget
  const qmsRes = await app.inject({
    method: 'GET',
    url: '/api/v1/embed/v1/widgets/quality-records?productNo=P-QMS-1001',
    headers: { cookie: `mfg_embed_ro=${embedToken}`, origin: 'https://oa-a.corp' },
  });
  assert.equal(qmsRes.statusCode, 200, qmsRes.body);
  const qmsBody = qmsRes.json();
  assert.equal(qmsBody.rework.total, 2);
  assert.equal(qmsBody.auditTrace.toolDecisions.length, 1);
  assert.equal(qmsBody.auditTrace.toolDecisions[0].toolName, 'qms.search_quality_records');
  const qmsDecRows = await pool.query(
    "SELECT subject_kind, environment FROM authorization_decisions WHERE request_id=$1 AND action='qms.tool.invoke'",
    [qmsBody.auditTrace.requestId],
  );
  assert.equal(qmsDecRows.rows.length, 1);
  assert.equal(qmsDecRows.rows[0].subject_kind, 'human');
  assert.equal(qmsDecRows.rows[0].environment.runtimeActor, null);
});

test('E1-EMB-12: QMS timeout degrades to PARTIAL_DEGRADED with rework=null (never 0)', async () => {
  const degApp = Fastify({ logger: false });
  registerGlobalRuntimeIdentityGate(degApp, pool);
  registerEmbedRoutes(degApp, pool, {
    facadeDeps: {
      qmsAdapter: {
        mode: 'mysql',
        searchRecords: async () => {
          throw new QmsAdapterError(QMS_ERROR_CODES.DB_QUERY_TIMEOUT, 'simulated timeout', 504);
        },
      },
    },
  });
  await degApp.ready();
  try {
    const consoleToken = issueToken('biz-user');
    const sso = await degApp.inject({
      method: 'POST',
      url: '/api/v1/embed/session/from-sso',
      headers: { authorization: `Bearer ${consoleToken}`, origin: 'https://oa-a.corp' },
      payload: { tenantId: 'tenant-a', hostOrigin: 'https://oa-a.corp' },
    });
    const embedToken = String(sso.headers['set-cookie']).match(/mfg_embed_ro=([^;]+)/)[1];
    const res = await degApp.inject({
      method: 'GET',
      url: '/api/v1/embed/v1/widgets/quality-records?productNo=P-QMS-1001',
      headers: { cookie: `mfg_embed_ro=${embedToken}`, origin: 'https://oa-a.corp' },
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().status, 'PARTIAL_DEGRADED');
    assert.equal(res.json().rework, null);
    assert.equal(res.json().degradedReasons[0].code, 'QMS_DB_QUERY_TIMEOUT');
  } finally {
    await degApp.close();
  }
});

test('P1-3: embed exchange and from-sso require strict HTTPS Origin header (no body fallback) and do NOT burn ticket on wrong Origin', async () => {
  // Issue fresh 30s ticket via controlled mTLS service route
  const ticketApp = Fastify({ logger: false });
  ticketApp.addHook('onRequest', async (req) => {
    if (req.headers['x-test-mtls-service'] === 'portal-oa-a') {
      req.auth = { serviceId: 'portal-oa-a', serviceTenantId: 'tenant-a', fingerprint: PORTAL_CERT_FP, externalService: true };
    }
  });
  registerEmbedRoutes(ticketApp, pool);
  await ticketApp.ready();
  let freshTicket;
  try {
    const res = await ticketApp.inject({
      method: 'POST',
      url: '/api/v1/embed/tickets',
      headers: { 'x-test-mtls-service': 'portal-oa-a' },
      payload: { tenantId: 'tenant-a', userId: 'biz-user', hostOrigin: 'https://oa-a.corp' },
    });
    assert.equal(res.statusCode, 200);
    freshTicket = res.json().ticket;
  } finally {
    await ticketApp.close();
  }

  // 1) Missing Origin header even when body.hostOrigin is valid -> 403 EMBED_ORIGIN_REQUIRED (no body fallback)
  const noOrigin = await app.inject({
    method: 'POST',
    url: '/api/v1/embed/session/exchange',
    payload: { ticket: freshTicket, hostOrigin: 'https://oa-a.corp' },
  });
  assert.equal(noOrigin.statusCode, 403);
  assert.equal(noOrigin.json().error.code, 'EMBED_ORIGIN_REQUIRED');

  // 2) Origin: null -> 403 EMBED_ORIGIN_REQUIRED
  const nullOrigin = await app.inject({
    method: 'POST',
    url: '/api/v1/embed/session/exchange',
    headers: { origin: 'null' },
    payload: { ticket: freshTicket, hostOrigin: 'https://oa-a.corp' },
  });
  assert.equal(nullOrigin.statusCode, 403);
  assert.equal(nullOrigin.json().error.code, 'EMBED_ORIGIN_REQUIRED');

  // 3) HTTP Origin -> 403 EMBED_ORIGIN_REQUIRED
  const httpOrigin = await app.inject({
    method: 'POST',
    url: '/api/v1/embed/session/exchange',
    headers: { origin: 'http://oa-a.corp' },
    payload: { ticket: freshTicket, hostOrigin: 'https://oa-a.corp' },
  });
  assert.equal(httpOrigin.statusCode, 403);
  assert.equal(httpOrigin.json().error.code, 'EMBED_ORIGIN_REQUIRED');

  // 4) Wrong HTTPS Origin -> 403 EMBED_ORIGIN_NOT_ALLOWED AND ticket MUST NOT be burned!
  const wrongOrigin = await app.inject({
    method: 'POST',
    url: '/api/v1/embed/session/exchange',
    headers: { origin: 'https://oa-b.corp' },
    payload: { ticket: freshTicket },
  });
  assert.equal(wrongOrigin.statusCode, 403);
  assert.equal(wrongOrigin.json().error.code, 'EMBED_ORIGIN_NOT_ALLOWED');

  // 5) Spoofed body.hostOrigin mismatching valid Origin header -> 403 AND ticket NOT burned!
  const spoofedBody = await app.inject({
    method: 'POST',
    url: '/api/v1/embed/session/exchange',
    headers: { origin: 'https://oa-a.corp' },
    payload: { ticket: freshTicket, hostOrigin: 'https://oa-b.corp' },
  });
  assert.equal(spoofedBody.statusCode, 403);
  assert.equal(spoofedBody.json().error.code, 'EMBED_ORIGIN_NOT_ALLOWED');

  // 6) Legitimate Origin STILL succeeds (proves wrong Origins never burned the 30s ticket!)
  const legitExchange = await app.inject({
    method: 'POST',
    url: '/api/v1/embed/session/exchange',
    headers: { origin: 'https://oa-a.corp' },
    payload: { ticket: freshTicket },
  });
  assert.equal(legitExchange.statusCode, 200);

  // 7) from-sso also refuses missing Origin / Origin:null / spoofed body without fallback
  const consoleToken = issueToken('biz-user');
  const ssoNoOrigin = await app.inject({
    method: 'POST',
    url: '/api/v1/embed/session/from-sso',
    headers: { authorization: `Bearer ${consoleToken}` },
    payload: { tenantId: 'tenant-a', hostOrigin: 'https://oa-a.corp' },
  });
  assert.equal(ssoNoOrigin.statusCode, 403);
  assert.equal(ssoNoOrigin.json().error.code, 'EMBED_ORIGIN_REQUIRED');

  const ssoNullOrigin = await app.inject({
    method: 'POST',
    url: '/api/v1/embed/session/from-sso',
    headers: { authorization: `Bearer ${consoleToken}`, origin: 'null' },
    payload: { tenantId: 'tenant-a', hostOrigin: 'https://oa-a.corp' },
  });
  assert.equal(ssoNullOrigin.statusCode, 403);
  assert.equal(ssoNullOrigin.json().error.code, 'EMBED_ORIGIN_REQUIRED');

  const ssoSpoofBody = await app.inject({
    method: 'POST',
    url: '/api/v1/embed/session/from-sso',
    headers: { authorization: `Bearer ${consoleToken}`, origin: 'https://oa-a.corp' },
    payload: { tenantId: 'tenant-a', hostOrigin: 'https://evil.corp' },
  });
  assert.equal(ssoSpoofBody.statusCode, 403);
  assert.equal(ssoSpoofBody.json().error.code, 'EMBED_ORIGIN_NOT_ALLOWED');
});

test('Phase 2 QA Obs #1 & #3: Widget GET strictly requires authorized HTTPS Origin (no fallback), CORS preflight never uses *, NODE_ENV=production forces Secure, and EMBED_KILL_SWITCH disables immediately', async () => {
  // 1) Unified Secure cookie rule honors NODE_ENV=production, DEPLOYMENT_ENV=production, and HTTPS proxy headers
  assert.equal(embedCookieSecureSuffix({}), '; Secure');
  assert.equal(embedCookieSecureSuffix({ AUTH_COOKIE_SECURE: 'false' }), '');
  assert.equal(embedCookieSecureSuffix({ NODE_ENV: 'production', AUTH_COOKIE_SECURE: 'false' }), '; Secure');
  assert.equal(embedCookieSecureSuffix({ DEPLOYMENT_ENV: 'production', AUTH_COOKIE_SECURE: 'false' }), '; Secure');
  assert.equal(
    embedCookieSecureSuffix({ AUTH_COOKIE_SECURE: 'false' }, { headers: { 'x-forwarded-proto': 'https' } }),
    '; Secure',
  );

  // 2) Obtain valid embed session cookie for tenant-a / https://oa-a.corp
  const consoleToken = issueToken('biz-user');
  const ssoRes = await app.inject({
    method: 'POST',
    url: '/api/v1/embed/session/from-sso',
    headers: { authorization: `Bearer ${consoleToken}`, origin: 'https://oa-a.corp' },
    payload: { tenantId: 'tenant-a' },
  });
  assert.equal(ssoRes.statusCode, 200);
  assert.equal(ssoRes.headers['access-control-allow-origin'], 'https://oa-a.corp');
  const embedToken = String(ssoRes.headers['set-cookie']).match(/mfg_embed_ro=([^;]+)/)[1];

  // 3) Widget GET missing Origin / Origin: null / http Origin / unauthorized Origin -> ALL 403 fail-closed!
  // Enable portal host flag temporarily when testing Phase 2 task-result-card Origin enforcement
  process.env.EMBED_PORTAL_HOST_ENABLED = 'true';
  for (const url of [
    '/api/v1/embed/v1/widgets/kitting-summary?workOrderNo=WO-MOCK-KITTED-001',
    '/api/v1/embed/v1/widgets/quality-records?productNo=P-QMS-1001',
    '/api/v1/embed/v1/widgets/my-approval-badge',
    '/api/v1/embed/v1/widgets/task-result-card?taskRunId=run-nonexistent',
  ]) {
    const missing = await app.inject({
      method: 'GET',
      url,
      headers: { cookie: `mfg_embed_ro=${embedToken}` },
    });
    assert.equal(missing.statusCode, 403, `${url} missing Origin must 403`);
    assert.equal(missing.json().error.code, 'EMBED_ORIGIN_REQUIRED');

    const nullOri = await app.inject({
      method: 'GET',
      url,
      headers: { cookie: `mfg_embed_ro=${embedToken}`, origin: 'null' },
    });
    assert.equal(nullOri.statusCode, 403, `${url} Origin:null must 403`);
    assert.equal(nullOri.json().error.code, 'EMBED_ORIGIN_REQUIRED');

    const httpOri = await app.inject({
      method: 'GET',
      url,
      headers: { cookie: `mfg_embed_ro=${embedToken}`, origin: 'http://oa-a.corp' },
    });
    assert.equal(httpOri.statusCode, 403, `${url} HTTP Origin must 403`);
    assert.equal(httpOri.json().error.code, 'EMBED_ORIGIN_REQUIRED');

    const evilOri = await app.inject({
      method: 'GET',
      url,
      headers: { cookie: `mfg_embed_ro=${embedToken}`, origin: 'https://evil.corp' },
    });
    assert.equal(evilOri.statusCode, 403, `${url} unauthorized Origin must 403`);
    assert.equal(evilOri.json().error.code, 'EMBED_ORIGIN_NOT_ALLOWED');
    assert.equal(evilOri.headers['access-control-allow-origin'], undefined);
  }

  // 4) GET /embed/v1/t/:tenantId/:widgetType rejects explicit unauthorized Origin header
  const shellBadOrigin = await app.inject({
    method: 'GET',
    url: '/embed/v1/t/tenant-a/kitting-summary',
    headers: { origin: 'https://evil.corp' },
  });
  assert.equal(shellBadOrigin.statusCode, 403);
  assert.match(String(shellBadOrigin.headers['content-security-policy']), /frame-ancestors 'none'/);

  // 5) OPTIONS preflight echoes ONLY exact allowlisted origin (never '*') and rejects unlisted origins
  const preflightOk = await app.inject({
    method: 'OPTIONS',
    url: '/api/v1/embed/v1/widgets/kitting-summary',
    headers: { origin: 'https://oa-a.corp' },
  });
  assert.equal(preflightOk.statusCode, 204);
  assert.equal(preflightOk.headers['access-control-allow-origin'], 'https://oa-a.corp');
  assert.equal(preflightOk.headers['access-control-allow-credentials'], 'true');

  const preflightDeny = await app.inject({
    method: 'OPTIONS',
    url: '/api/v1/embed/v1/widgets/kitting-summary',
    headers: { origin: 'https://evil.corp' },
  });
  assert.equal(preflightDeny.statusCode, 403);
  assert.equal(preflightDeny.headers['access-control-allow-origin'], undefined);

  // 6) task-result-card succeeds with valid Origin + returns tenant-scoped taskRun
  await pool.query("INSERT INTO node (id, name, tenant_id, status) VALUES ('node-emb-p2','Node Emb P2','tenant-a','online') ON CONFLICT (id) DO NOTHING");
  await pool.query("INSERT INTO runtime_instance (id, node_id, status) VALUES ('ri-emb-p2','node-emb-p2','ready') ON CONFLICT (id) DO NOTHING");
  await pool.query("INSERT INTO task_run (id, runtime_instance_id, status) VALUES ('run-emb-p2-1','ri-emb-p2','completed') ON CONFLICT (id) DO NOTHING");
  const taskCardRes = await app.inject({
    method: 'GET',
    url: '/api/v1/embed/v1/widgets/task-result-card?taskRunId=run-emb-p2-1',
    headers: { cookie: `mfg_embed_ro=${embedToken}`, origin: 'https://oa-a.corp' },
  });
  assert.equal(taskCardRes.statusCode, 200);
  assert.equal(taskCardRes.json().status, 'OK');
  assert.equal(taskCardRes.json().taskRun.taskRunId, 'run-emb-p2-1');
  assert.equal(taskCardRes.headers['access-control-allow-origin'], 'https://oa-a.corp');

  // 7) EMBED_PORTAL_HOST_ENABLED defaults OFF & EMBED_KILL_SWITCH overrides EMBED_ENABLED=true
  assert.equal(isEmbedPortalHostEnabled({ EMBED_ENABLED: 'true' }), false);
  assert.equal(isEmbedPortalHostEnabled({ EMBED_ENABLED: 'true', EMBED_PORTAL_HOST_ENABLED: 'true' }), true);
  assert.equal(isEmbedPortalHostEnabled({ EMBED_ENABLED: 'true', EMBED_PORTAL_HOST_ENABLED: 'true', EMBED_KILL_SWITCH: 'true' }), false);

  const prevKs = process.env.EMBED_KILL_SWITCH;
  process.env.EMBED_KILL_SWITCH = 'true';
  try {
    const killedRes = await app.inject({
      method: 'GET',
      url: '/api/v1/embed/v1/widgets/my-approval-badge',
      headers: { cookie: `mfg_embed_ro=${embedToken}`, origin: 'https://oa-a.corp' },
    });
    assert.equal(killedRes.statusCode, 503);
    assert.equal(killedRes.json().error.code, 'EMBED_DISABLED');

    const killedRuntime = await app.inject({ method: 'GET', url: '/embed/v1/runtime.js' });
    assert.equal(killedRuntime.statusCode, 503);
    assert.equal(killedRuntime.body, 'EMBED_DISABLED');

    const killedTaskCard = await app.inject({
      method: 'GET',
      url: '/api/v1/embed/v1/widgets/task-result-card?taskRunId=run-emb-p2-1',
      headers: { cookie: `mfg_embed_ro=${embedToken}`, origin: 'https://oa-a.corp' },
    });
    assert.equal(killedTaskCard.statusCode, 503);
    assert.equal(killedTaskCard.json().error.code, 'EMBED_DISABLED');
  } finally {
    if (prevKs === undefined) delete process.env.EMBED_KILL_SWITCH;
    else process.env.EMBED_KILL_SWITCH = prevKs;
  }
});

test('Phase 2.5 (O3-a & W-a): /embed/v1/runtime.js has zero test fixture buttons, aligns SDK_VERSION, shell HTML omits tenant origins, and EMBED_PORTAL_HOST_ENABLED gates portal-host routes fail-closed', async () => {
  const consoleToken = issueToken('biz-user');
  const ssoRes = await app.inject({
    method: 'POST',
    url: '/api/v1/embed/session/from-sso',
    headers: { authorization: `Bearer ${consoleToken}`, origin: 'https://oa-a.corp' },
    payload: { tenantId: 'tenant-a' },
  });
  assert.equal(ssoRes.statusCode, 200);
  const embedToken = String(ssoRes.headers['set-cookie']).match(/mfg_embed_ro=([^;]+)/)[1];

  // 1) Default OFF (EMBED_ENABLED=true, EMBED_PORTAL_HOST_ENABLED unset): portal-host endpoints fail closed 503
  delete process.env.EMBED_PORTAL_HOST_ENABLED;
  const runtimeOff = await app.inject({ method: 'GET', url: '/embed/v1/runtime.js' });
  assert.equal(runtimeOff.statusCode, 503);
  assert.equal(runtimeOff.body, 'EMBED_PORTAL_HOST_DISABLED');

  const taskCardOff = await app.inject({
    method: 'GET',
    url: '/api/v1/embed/v1/widgets/task-result-card?taskRunId=run-emb-p2-1',
    headers: { cookie: `mfg_embed_ro=${embedToken}`, origin: 'https://oa-a.corp' },
  });
  assert.equal(taskCardOff.statusCode, 503);
  assert.equal(taskCardOff.json().error.code, 'EMBED_PORTAL_HOST_DISABLED');

  // Phase 1 embed shell still returns 200 + strict per-tenant CSP, without loading portal-host runtime.js or leaking allowed origins in HTML
  const shellOff = await app.inject({ method: 'GET', url: '/embed/v1/t/tenant-a/kitting-summary' });
  assert.equal(shellOff.statusCode, 200);
  assert.match(String(shellOff.headers['content-security-policy']), /frame-ancestors https:\/\/oa-a\.corp;/);
  assert.equal(shellOff.body.includes('/embed/v1/runtime.js'), false);
  assert.equal(shellOff.body.includes('data-embed-allowed-origins'), false);
  assert.equal(shellOff.body.includes('oa-a.corp'), false);

  // 2) Master OFF (EMBED_ENABLED=false, EMBED_PORTAL_HOST_ENABLED=true) still fails closed with EMBED_DISABLED
  process.env.EMBED_ENABLED = 'false';
  process.env.EMBED_PORTAL_HOST_ENABLED = 'true';
  const runtimeMasterOff = await app.inject({ method: 'GET', url: '/embed/v1/runtime.js' });
  assert.equal(runtimeMasterOff.statusCode, 503);
  assert.equal(runtimeMasterOff.body, 'EMBED_DISABLED');

  // 3) Both EMBED_ENABLED=true & EMBED_PORTAL_HOST_ENABLED=true: runtime.js served cleanly with ZERO test fixture buttons & unified SDK_VERSION
  process.env.EMBED_ENABLED = 'true';
  process.env.EMBED_PORTAL_HOST_ENABLED = 'true';
  const runtimeOn = await app.inject({ method: 'GET', url: '/embed/v1/runtime.js' });
  assert.equal(runtimeOn.statusCode, 200);
  assert.match(String(runtimeOn.headers['content-type']), /application\/javascript/);
  assert.equal(runtimeOn.body.includes(`SDK_VERSION = '${EMBED_SDK_VERSION}'`), true);
  for (const forbidden of [
    'javascript:alert',
    'evil.example.test',
    'embed-open-evil-link',
    'embed-open-valid-link',
    'embed-open-external-link',
    'apr.ui-b-06',
  ]) {
    assert.equal(runtimeOn.body.includes(forbidden), false, `production /embed/v1/runtime.js must not contain ${forbidden}`);
  }

  // Shell HTML includes runtime.js when portal host is enabled, while still NOT leaking tenant allowed origins in HTML body
  const shellOn = await app.inject({ method: 'GET', url: '/embed/v1/t/tenant-a/kitting-summary' });
  assert.equal(shellOn.statusCode, 200);
  assert.equal(shellOn.body.includes('<script src="/embed/v1/runtime.js" defer></script>'), true);
  assert.equal(shellOn.body.includes('data-embed-allowed-origins'), false);
  assert.equal(shellOn.body.includes('oa-a.corp'), false);
});
