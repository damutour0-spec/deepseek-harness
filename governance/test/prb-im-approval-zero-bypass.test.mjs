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
import { createApproval, decideApproval, issueDecisionNonce } from '../src/sec-approvals.ts';
import { pepMode } from '../src/pep.ts';
import { buildPrincipal, evaluateDecision } from '../src/pdp.ts';
import { recordErpDecision } from '../src/integrations/erp-decisions.ts';
import { assertCompletionLeaseGate } from '../src/fleet-v1.ts';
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

test('E1-APR-04: authz_log persistence failure triggers 503 AUTHZ_AUDIT_UNAVAILABLE and full transaction rollback', async () => {
  const sha = (ch) => `sha256:${ch.repeat(64)}`;
  const created = await createApproval(
    pool,
    { principalId: 'req-alice', tenantIds: ['tenant-a'], roles: ['mkt-grant-approver'], requestId: 'req-apr04', source: 'API' },
    {
      tenantId: 'tenant-a',
      kind: 'market-agent-grant',
      subjectType: 'USAGE_GRANT',
      subjectRef: 'agr.prb-apr04',
      requester: { principalId: 'req-alice', displayName: 'Alice' },
      payload: {
        schemaVersion: 'eaagp.grant-proposal/v1',
        tenantId: 'tenant-a',
        subject: { type: 'ORG_POSITION', orgPositionIds: ['pos-1'] },
        listingId: 'lst_apr04',
        revisionNo: 1,
        revisionDigest: sha('1'),
        rolePackageId: 'rp_apr04',
        packageDigest: sha('2'),
        releaseId: 'rel_apr04',
        releaseContentDigest: sha('3'),
        evaluationRunId: null,
        evaluationDigest: null,
        allowedCapabilities: { skills: [], tools: [], contexts: [], dataScopes: [] },
        capabilityDigest: sha('4'),
        environmentConstraints: {},
        purpose: 'E1-APR-04 rollback test',
        expiresAt: null,
      },
      requiredApproverCount: 2,
    },
  );

  const bobAuth = { userId: 'apr-bob', tenantIds: ['tenant-a'], roles: ['mkt-grant-approver'] };
  const nonceEntry = {
    actor: 'apr-bob',
    resource: `approval:${created.approvalId}`,
    action: 'sec.approval.decide',
    requestId: 'req-apr04-nonce',
    reason: 'APPROVAL_DECISION_NONCE',
  };
  const nonceRes = await issueDecisionNonce(
    pool,
    { auth: bobAuth, params: { approvalId: created.approvalId }, headers: {} },
    nonceEntry,
  );

  // Inject authz_log insert failure on a real pg Pool wrapper so decideApproval rolls back the transaction
  const failingPool = {
    query: (sql, args) => pool.query(sql, args),
    connect: async () => {
      const client = await pool.connect();
      return {
        release: () => client.release(),
        query: async (sql, args) => {
          if (typeof sql === 'string' && sql.includes('INSERT INTO authz_log')) {
            throw new Error('simulated authz_log disk full');
          }
          return client.query(sql, args);
        },
      };
    },
  };

  await assert.rejects(
    () => decideApproval(
      failingPool,
      {
        auth: bobAuth,
        params: { approvalId: created.approvalId },
        headers: {},
        body: {
          decision: 'APPROVE',
          nonce: nonceRes.nonce,
          expectedPayloadHash: created.payloadHash,
          reason: 'should roll back on audit failure',
        },
      },
      {
        actor: 'apr-bob',
        resource: `approval:${created.approvalId}`,
        action: 'sec.approval.decide',
        requestId: 'req-apr04-fail',
        reason: 'APPROVAL_DECIDED',
      },
    ),
    (err) => err.status === 503 && err.code === 'AUTHZ_AUDIT_UNAVAILABLE',
  );

  // Approval MUST remain PENDING with 0 decision rows committed
  const aprRow = await pool.query('SELECT status FROM approvals WHERE id=$1', [created.approvalId]);
  assert.equal(aprRow.rows[0].status, 'PENDING');
  const decCount = await pool.query('SELECT COUNT(*)::int AS c FROM approval_decisions WHERE approval_id=$1', [created.approvalId]);
  assert.equal(decCount.rows[0].c, 0);
});

test('E1-APR-10: post-IM-approval runtime consumption enforces market_grant.revocation_epoch, SessionLease generation, and 6-field runtimeActor', async () => {
  const sha = (ch) => `sha256:${ch.repeat(64)}`;
  // Seed real market_grant (backed by IM Mode A approval), market_session, market_lease & task_run_lease_binding on PG
  await pool.query(
    `INSERT INTO market_grant
       (grant_id, tenant_id, status, subject_type, subject_json, subject_digest,
        listing_id, revision_no, revision_digest, role_package_id, package_digest,
        release_id, release_content_digest, allowed_capabilities, capability_digest,
        environment_constraints, revocation_epoch, approval_id, approval_payload_hash,
        requested_by, purpose, idempotency_key, create_request_digest, revision)
     VALUES
       ('agr.prb-apr10', 'tenant-a', 'ACTIVE', 'ORG_POSITION', '{"type":"ORG_POSITION","orgPositionIds":["pos-1"]}'::jsonb, $1,
        'lst_apr10', '1', $2, 'rp_apr10', $3, 'rel_apr10', $4,
        '{"skills":[],"tools":[],"contexts":[],"dataScopes":[]}'::jsonb, $5, '{}'::jsonb,
        1, 'apr.prb-apr10', $6, '{"principalId":"req-alice"}'::jsonb, 'E1-APR-10 test',
        'idem-apr10', $7, 1)
     ON CONFLICT (grant_id) DO NOTHING`,
    [sha('1'), sha('2'), sha('3'), sha('4'), sha('5'), sha('6'), sha('7')],
  );
  await pool.query(
    `INSERT INTO policy (subject, resource, action, data_scope, effect)
     VALUES ('erp-operator', 'erp-tool:erp.query_work_order', 'erp.tool.invoke', 'tenant-a', 'allow')`,
  );

  // 1) Active grant (revocation_epoch=1) + RIT runtimeBinding -> PERMIT with grantId & revocationEpoch=1 + 6-field runtimeActor in authorization_decisions
  const runtimePrincipal = buildPrincipal({
    nodeId: 'node-apr10',
    tenantId: 'tenant-a',
    roles: ['erp-operator'],
    orgPositionIds: ['pos-1'],
    runtimeIdentity: 'runtime:node:node-apr10',
    runtimeBinding: {
      nodeId: 'node-apr10',
      resourceId: 'res-apr10',
      sessionId: 'ses-apr10',
      manifestDigest: sha('8'),
      revocationEpoch: 1,
    },
  }, { requestedTenantId: 'tenant-a' });
  const evalActive = await evaluateDecision(pool, runtimePrincipal, {
    action: 'erp.tool.invoke',
    resource: 'erp-tool:erp.query_work_order',
    requestHash: sha('9'),
    selectedTenantId: 'tenant-a',
    scope: 'tenant-a',
    grantId: 'agr.prb-apr10',
    subjectOrgPositionIds: ['pos-1'],
  });
  assert.equal(evalActive.decision.effect, 'PERMIT');
  assert.equal(evalActive.decision.grantId, 'agr.prb-apr10');
  assert.equal(evalActive.decision.revocationEpoch, 1);

  const sixFieldActor = {
    runtimeIdentity: 'runtime:node:node-apr10',
    tenantId: 'tenant-a',
    sessionId: 'ses-apr10',
    taskId: 'task-apr10',
    grantId: 'agr.prb-apr10',
    delegatedBy: 'req-alice',
  };
  await recordErpDecision(pool, {
    actor: { subjectId: 'node-apr10', kind: 'node', tenantId: 'tenant-a', roles: ['erp-operator'] },
    toolName: 'erp.query_work_order',
    toolKind: 'read',
    effect: evalActive.decision.effect,
    reasonCode: evalActive.decision.reasonCode,
    requestId: 'req-apr10-active',
    decisionId: evalActive.decision.decisionId,
    grantId: evalActive.decision.grantId,
    revocationEpoch: evalActive.decision.revocationEpoch,
    runtimeActor: sixFieldActor,
  });
  const storedActive = await pool.query('SELECT environment FROM authorization_decisions WHERE request_id=$1', ['req-apr10-active']);
  assert.equal(storedActive.rows.length, 1);
  assert.deepEqual(storedActive.rows[0].environment.runtimeActor, sixFieldActor);
  assert.equal(storedActive.rows[0].environment.revocationEpoch, 1);

  // 2) Revoke grant (status=REVOKED, revoked_at=now(), revocation_epoch=2) -> PDP immediately returns DENY with revocationEpoch=2
  await pool.query(
    "UPDATE market_grant SET status='REVOKED', revoked_at=now(), revocation_epoch=revocation_epoch+1 WHERE grant_id='agr.prb-apr10'",
  );
  const evalRevoked = await evaluateDecision(pool, runtimePrincipal, {
    action: 'erp.tool.invoke',
    resource: 'erp-tool:erp.query_work_order',
    requestHash: sha('a'),
    selectedTenantId: 'tenant-a',
    scope: 'tenant-a',
    grantId: 'agr.prb-apr10',
    subjectOrgPositionIds: ['pos-1'],
  });
  assert.equal(evalRevoked.decision.effect, 'DENY');
  assert.equal(evalRevoked.decision.reasonCode, 'GRANT_REVOKED');
  assert.equal(evalRevoked.decision.revocationEpoch, 2);

  // 3) SessionLease / leaseGeneration enforcement via real market_session + market_lease + task_run_lease_binding
  await pool.query("INSERT INTO node (id, name, tenant_id, status) VALUES ('node-apr10','Node APR10','tenant-a','online') ON CONFLICT (id) DO NOTHING");
  await pool.query("INSERT INTO runtime_instance (id, node_id, status) VALUES ('ri-apr10','node-apr10','ready') ON CONFLICT (id) DO NOTHING");
  await pool.query("INSERT INTO task_run (id, runtime_instance_id, status, session_id) VALUES ('run-apr10','ri-apr10','running','ses-apr10') ON CONFLICT (id) DO NOTHING");
  await pool.query(
    `INSERT INTO market_session
       (session_id, tenant_id, status, principal_user_id, org_position_id, grant_id, release_id,
        release_manifest_id, release_manifest_digest, resolved_version, resource_id, resource_tenant_id,
        attestation_digest, purpose, idempotency_key, create_request_digest, session_manifest_id,
        manifest_digest, lease_id, revocation_epoch)
     VALUES
       ('ses-apr10', 'tenant-a', 'ACTIVE', 'req-alice', 'pos-1', 'agr.prb-apr10', 'rel_apr10',
        'rm-apr10', $1, '{}'::jsonb, 'res-apr10', 'tenant-a', $2, 'E1-APR-10',
        'ses-idem-apr10', $3, 'sm-apr10', $4, 'lease-apr10', 1)
     ON CONFLICT (session_id) DO NOTHING`,
    [sha('b'), sha('c'), sha('d'), sha('e')],
  );
  await pool.query(
    `INSERT INTO market_lease
       (lease_id, tenant_id, session_id, session_manifest_digest, resource_id, sequence, nonce,
        status, revocation_epoch, ttl_seconds, issued_at, expires_at, renew_after, signing_key_id, lease, lease_generation)
     VALUES
       ('lease-apr10', 'tenant-a', 'ses-apr10', $1, 'res-apr10', 1, 'nonce-apr10',
        'ACTIVE', 1, 300, now(), now() + interval '5 minutes', now() + interval '2 minutes', 'k1', '{}'::jsonb, 1)
     ON CONFLICT (lease_id) DO NOTHING`,
    [sha('e')],
  );
  await pool.query(
    `INSERT INTO task_run_lease_binding (binding_id, task_run_id, lease_id, tenant_id, session_id, lease_generation, status)
     VALUES ('bind-apr10', 'run-apr10', 'lease-apr10', 'tenant-a', 'ses-apr10', 1, 'ACTIVE')
     ON CONFLICT (binding_id) DO NOTHING`,
  );

  // Active lease generation=1 -> ENFORCED
  const gateOk = await assertCompletionLeaseGate(pool, { id: 'run-apr10', session_id: 'ses-apr10' });
  assert.equal(gateOk, 'ENFORCED');

  // Bump market_lease.lease_generation=2 -> stale executor rejected with 409 LEASE_GENERATION_STALE
  await pool.query("UPDATE market_lease SET lease_generation = 2 WHERE lease_id = 'lease-apr10'");
  await assert.rejects(
    () => assertCompletionLeaseGate(pool, { id: 'run-apr10', session_id: 'ses-apr10' }),
    (err) => err.status === 409 && err.code === 'LEASE_GENERATION_STALE',
  );
});

// Boundary note (PR #201 QA Obs #4 / Phase 2 vs Phase 3):
// This offline test uses `SET LOCAL ROLE eaagp_app` inside isolated EmbeddedPostgres to verify v83 DDL GRANT/REVOKE
// semantics (role-level contract test). Real connection-level `eaagp_app` login verification (`DATABASE_URL` as
// non-owner role on target host) remains a Phase 3 pre-deployment hard gate and is NOT claimed here.
test('P1-4 (Phase 2 offline role-level DDL contract): SET LOCAL ROLE eaagp_app enforces append-only on im_link_revocation & v75 audit tables', async () => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE eaagp_app');

    // 1) im_link_revocation: INSERT & SELECT allowed; UPDATE / DELETE / TRUNCATE denied (42501)
    await client.query(
      "INSERT INTO im_link_revocation (jti, tenant_id, revoked_by, reason) VALUES ('jti_priv_check_123456789012','tenant-a','admin','test')",
    );
    const revSel = await client.query("SELECT jti FROM im_link_revocation WHERE jti='jti_priv_check_123456789012'");
    assert.equal(revSel.rows.length, 1);

    await client.query('SAVEPOINT sp1');
    await assert.rejects(
      () => client.query("UPDATE im_link_revocation SET reason='tampered' WHERE jti='jti_priv_check_123456789012'"),
      (err) => err.code === '42501',
    );
    await client.query('ROLLBACK TO SAVEPOINT sp1');

    await client.query('SAVEPOINT sp2');
    await assert.rejects(
      () => client.query("DELETE FROM im_link_revocation WHERE jti='jti_priv_check_123456789012'"),
      (err) => err.code === '42501',
    );
    await client.query('ROLLBACK TO SAVEPOINT sp2');

    await client.query('SAVEPOINT sp3');
    await assert.rejects(
      () => client.query('TRUNCATE im_link_revocation'),
      (err) => err.code === '42501',
    );
    await client.query('ROLLBACK TO SAVEPOINT sp3');

    // 2) pad_qr_consumption: INSERT/SELECT/DELETE (24h retention sweep) allowed; UPDATE & TRUNCATE denied
    await client.query(
      "INSERT INTO pad_qr_consumption (jti, tenant_id, station_id, consumed_by, expires_at) VALUES ('jti_qr_priv_check_1234567890','tenant-a','ST1','op',now())",
    );
    await client.query('SAVEPOINT sp4');
    await assert.rejects(
      () => client.query("UPDATE pad_qr_consumption SET station_id='ST2' WHERE jti='jti_qr_priv_check_1234567890'"),
      (err) => err.code === '42501',
    );
    await client.query('ROLLBACK TO SAVEPOINT sp4');
    await client.query("DELETE FROM pad_qr_consumption WHERE jti='jti_qr_priv_check_1234567890'");

    // 3) embed_session & pad_session: INSERT/SELECT/UPDATE (revocation/idle touch) allowed; TRUNCATE denied
    await client.query(
      "INSERT INTO embed_session (session_id, user_id, tenant_id, host_origin, expires_at) VALUES ('embs_priv_1','u1','tenant-a','https://oa-a.corp',now()+interval '15 minutes')",
    );
    await client.query("UPDATE embed_session SET revoked_at=now() WHERE session_id='embs_priv_1'");
    await client.query('SAVEPOINT sp5');
    await assert.rejects(() => client.query('TRUNCATE embed_session'), (err) => err.code === '42501');
    await client.query('ROLLBACK TO SAVEPOINT sp5');

    // 4) v75 audit tables remain append-only (UPDATE/DELETE denied)
    await client.query('SAVEPOINT sp6');
    await assert.rejects(() => client.query('DELETE FROM authz_log'), (err) => err.code === '42501');
    await client.query('ROLLBACK TO SAVEPOINT sp6');

    await client.query('ROLLBACK');
  } finally {
    client.release();
  }
});
