// PR-B Phase 1 QA Suite: E1-APR-01..05 & E0-07 (Mode A SEC v2 zero-bypass, four-eyes, SoD, zero public webhooks).
// Runs on real isolated EmbeddedPostgres + buildGovernanceApp (100% offline).
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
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
import { createApproval } from '../src/sec-approvals.ts';
import { pepMode } from '../src/pep.ts';
import { signImDeepLink } from '../src/im/index.ts';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const DB_DIR = fileURLToPath(new URL('../db/', import.meta.url));
const PG_DIR = resolve(HERE, `../.pgdata-prb-apr-${process.pid}`);

const SIGNING_KEYS = [{ kid: 'k1', secretHex: '44'.repeat(32), status: 'active' }];
const UID_KEYS = [{ kid: 'k1', secretHex: '55'.repeat(32), status: 'active' }];

const ENV_KEYS = [
  'JWT_SECRET',
  'AUTH_DISABLED',
  'IM_ADAPTER_ENABLED',
  'IM_INTERNAL_BASE_URL',
  'IM_LINK_SIGNING_KEYS_JSON',
  'IM_UID_BINDING_KEYS_JSON',
];
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

let epg;
let pool;
let app;

before(async () => {
  Object.assign(process.env, {
    JWT_SECRET: 'prb-apr-test-secret-with-at-least-32-chars',
    AUTH_DISABLED: 'false',
    IM_ADAPTER_ENABLED: 'true',
    IM_INTERNAL_BASE_URL: 'https://eaagp.corp',
    IM_LINK_SIGNING_KEYS_JSON: JSON.stringify(SIGNING_KEYS),
    IM_UID_BINDING_KEYS_JSON: JSON.stringify(UID_KEYS),
  });

  const port = await freePort();
  epg = new EmbeddedPostgres({ databaseDir: PG_DIR, user: 'mfg', password: 'mfg', port, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase('prb_apr_test');
  pool = epg.track(new Pool({ host: '127.0.0.1', port: epg.options.port, user: 'mfg', password: 'mfg', database: 'prb_apr_test' }));
  const client = await pool.connect();
  try {
    for (const file of migrations) {
      await ensureEaagpAppRole(client, file);
      const sql = readFileSync(`${DB_DIR}${file}`, 'utf8').replace(/--[^\n]*/g, '');
      for (const stmt of sql.split(';').map((s) => s.trim()).filter(Boolean)) {
        await client.query(stmt);
      }
    }
    await client.query("INSERT INTO tenants (id, code, name, status) VALUES ('tenant-a','ta','Tenant A','active') ON CONFLICT (id) DO NOTHING");
    for (const [id, role] of [
      ['req-alice', 'mkt-grant-approver'],
      ['apr-bob', 'mkt-grant-approver'],
      ['apr-carol', 'mkt-grant-approver'],
    ]) {
      await client.query("INSERT INTO users (id, name, status) VALUES ($1,$1,'active') ON CONFLICT (id) DO NOTHING", [id]);
      await client.query('INSERT INTO user_tenants (user_id, tenant_id, is_default) VALUES ($1,$2,true) ON CONFLICT DO NOTHING', [id, 'tenant-a']);
      await client.query('INSERT INTO role_assignment (user_id, role, tenant_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [id, role, 'tenant-a']);
    }
  } finally {
    client.release();
  }

  app = buildGovernanceApp(pool, Fastify({ logger: false }));
  await app.ready();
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

test('E1-APR-05 (OQ-01=A) & E0-07: zero public IM webhook routes mounted and baseline switches untouched', async () => {
  for (const path of ['/api/v1/im/webhooks/wecom/callback', '/api/v1/im/webhooks/dingtalk/callback', '/api/v1/im/webhooks/feishu/callback']) {
    const res = await app.inject({ method: 'POST', url: path, payload: { event: 'approve' } });
    // Unauthenticated or unmounted public webhook: must NOT be accepted (401/404, never 200)
    assert.ok(res.statusCode === 404 || res.statusCode === 401, `webhook ${path} returned ${res.statusCode}`);
  }
  const adminToken = issueToken('apr-bob');
  const authedWebhook = await app.inject({
    method: 'POST',
    url: '/api/v1/im/webhooks/wecom/callback',
    headers: { authorization: `Bearer ${adminToken}` },
    payload: {},
  });
  assert.equal(authedWebhook.statusCode, 404, 'no IM webhook route may exist in Phase 1/2');
  assert.equal(pepMode(), 'shadow', 'AUTHZ_PEP_MODE default must remain shadow');
  assert.notEqual(process.env.MARKET_LISTING_ENABLED, 'true');
  assert.notEqual(process.env.MARKET_GRANT_ENABLED, 'true');
});

test('E1-APR-01..03: Mode A SEC v2 full four-eyes loop, SoD self-approval block, same-approver block, and payloadHash mismatch', async () => {
  const sha = (ch) => `sha256:${ch.repeat(64)}`;
  const created = await createApproval(
    pool,
    {
      principalId: 'req-alice',
      tenantIds: ['tenant-a'],
      roles: ['mkt-grant-approver'],
      requestId: 'req-create-1',
      source: 'API',
    },
    {
      tenantId: 'tenant-a',
      kind: 'market-agent-grant',
      subjectType: 'USAGE_GRANT',
      subjectRef: 'agr.prb-001',
      requester: { principalId: 'req-alice', displayName: 'Alice' },
      payload: {
        schemaVersion: 'eaagp.grant-proposal/v1',
        tenantId: 'tenant-a',
        subject: { type: 'ORG_POSITION', orgPositionIds: ['pos-1'] },
        listingId: 'lst_prb_1',
        revisionNo: 1,
        revisionDigest: sha('1'),
        rolePackageId: 'rp_prb_1',
        packageDigest: sha('2'),
        releaseId: 'rel_prb_1',
        releaseContentDigest: sha('3'),
        evaluationRunId: null,
        evaluationDigest: null,
        allowedCapabilities: { skills: [], tools: [], contexts: [], dataScopes: [] },
        capabilityDigest: sha('4'),
        environmentConstraints: {},
        purpose: 'PR-B Mode A test approval',
        expiresAt: null,
      },
      requiredApproverCount: 2,
    },
  );
  const approvalId = created.approvalId;

  // Verify outbox wrote approval.created.v1
  const outbox1 = await pool.query("SELECT event_type FROM outbox_events WHERE aggregate_id=$1 AND event_type='approval.created.v1'", [approvalId]);
  assert.equal(outbox1.rows.length, 1);

  const bobToken = issueToken('apr-bob');
  const carolToken = issueToken('apr-carol');
  const aliceToken = issueToken('req-alice');

  // 1) Approver B opens signed Mode A deep link
  const bobLink = signImDeepLink({
    approvalId,
    tenantId: 'tenant-a',
    userId: 'apr-bob',
    internalBaseUrl: 'https://eaagp.corp',
    ttlSeconds: 900,
    linkSigningKeys: SIGNING_KEYS,
    uidBindingKeys: UID_KEYS,
  });
  const verifyRes = await app.inject({
    method: 'GET',
    url: `/api/v1/im/deep-links/verify?approvalId=${encodeURIComponent(approvalId)}&lt=${encodeURIComponent(bobLink.lt)}`,
    headers: { authorization: `Bearer ${bobToken}` },
  });
  assert.equal(verifyRes.statusCode, 200);
  assert.equal(verifyRes.json().verified, true);

  // 2) Requester A tries to self-approve -> 403 APPROVAL_SOD_VIOLATION (E1-APR-02)
  const aliceNonce = await app.inject({
    method: 'POST',
    url: `/api/v1/approvals/${encodeURIComponent(approvalId)}/decision-nonce`,
    headers: { authorization: `Bearer ${aliceToken}` },
    payload: {},
  });
  assert.equal(aliceNonce.statusCode, 403);
  assert.equal(aliceNonce.json().error.code, 'APPROVAL_SOD_VIOLATION');

  // 3) Approver B gets detail + nonce; wrong expectedPayloadHash -> 409 (E1-APR-03)
  const detailRes = await app.inject({
    method: 'GET',
    url: `/api/v1/approvals/${encodeURIComponent(approvalId)}`,
    headers: { authorization: `Bearer ${bobToken}` },
  });
  assert.equal(detailRes.statusCode, 200);
  const expectedHash = detailRes.json().payloadHashExpected;

  const bobNonce1 = await app.inject({
    method: 'POST',
    url: `/api/v1/approvals/${encodeURIComponent(approvalId)}/decision-nonce`,
    headers: { authorization: `Bearer ${bobToken}` },
    payload: {},
  });
  assert.equal(bobNonce1.statusCode, 200);
  const badHashDecide = await app.inject({
    method: 'POST',
    url: `/api/v1/approvals/${encodeURIComponent(approvalId)}/decide`,
    headers: { authorization: `Bearer ${bobToken}` },
    payload: { decision: 'APPROVE', nonce: bobNonce1.json().nonce, expectedPayloadHash: 'sha256:' + '0'.repeat(64) },
  });
  assert.equal(badHashDecide.statusCode, 409);

  // 4) Approver B casts valid 1st vote -> PENDING 1/2 (E1-APR-01)
  const vote1 = await app.inject({
    method: 'POST',
    url: `/api/v1/approvals/${encodeURIComponent(approvalId)}/decide`,
    headers: { authorization: `Bearer ${bobToken}` },
    payload: { decision: 'APPROVE', nonce: bobNonce1.json().nonce, expectedPayloadHash: expectedHash, reason: 'Mode A vote 1' },
  });
  assert.equal(vote1.statusCode, 200);
  assert.equal(vote1.json().status, 'PENDING');
  assert.equal(vote1.json().approvalsReceived, 1);
  assert.equal(vote1.json().pendingCode, 'APPROVAL_SECOND_APPROVER_REQUIRED');

  // 5) Approver B tries to cast 2nd vote -> blocked (E1-APR-02)
  const bobNonce2 = await app.inject({
    method: 'POST',
    url: `/api/v1/approvals/${encodeURIComponent(approvalId)}/decision-nonce`,
    headers: { authorization: `Bearer ${bobToken}` },
    payload: {},
  });
  assert.equal(bobNonce2.statusCode, 409);

  // 6) Approver C casts 2nd vote -> APPROVED 2/2 (E1-APR-01)
  const carolNonce = await app.inject({
    method: 'POST',
    url: `/api/v1/approvals/${encodeURIComponent(approvalId)}/decision-nonce`,
    headers: { authorization: `Bearer ${carolToken}` },
    payload: {},
  });
  assert.equal(carolNonce.statusCode, 200);
  const vote2 = await app.inject({
    method: 'POST',
    url: `/api/v1/approvals/${encodeURIComponent(approvalId)}/decide`,
    headers: { authorization: `Bearer ${carolToken}` },
    payload: { decision: 'APPROVE', nonce: carolNonce.json().nonce, expectedPayloadHash: expectedHash, reason: 'Mode A vote 2' },
  });
  assert.equal(vote2.statusCode, 200);
  assert.equal(vote2.json().status, 'APPROVED');
  assert.equal(vote2.json().approvalsReceived, 2);

  // Verify outbox wrote approval.decided.v1 & authz_log recorded deep link jti
  const decidedOutbox = await pool.query("SELECT event_type FROM outbox_events WHERE aggregate_id=$1 AND event_type='approval.decided.v1'", [approvalId]);
  assert.equal(decidedOutbox.rows.length, 2);
  const jtiLog = await pool.query("SELECT data_scope FROM authz_log WHERE resource=$1 AND allowed=true", [`approval:${approvalId}`]);
  assert.ok(jtiLog.rows.some((r) => String(r.data_scope).includes(bobLink.jti)));
});
