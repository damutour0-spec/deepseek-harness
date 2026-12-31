// PR-B Phase 1 QA Suite: E1-IM-01..07, E1-IM-09..10 & Owner OQ-08 Amendment (WeCom Priority 1 -> DingTalk 2 -> Feishu 3).
// 100% pure offline: zero real IM HTTP calls, zero external OAuth calls.
import assert from 'node:assert/strict';
import test, { afterEach, mock } from 'node:test';
import Fastify from 'fastify';
import { registerAuth } from '../src/auth.ts';
import { validateSafeInternalRedirect } from '../src/auth-redirect.ts';
import { issueToken } from '../src/auth-tokens.ts';
import { registerGlobalRuntimeIdentityGate } from '../src/global-runtime-auth.ts';
import {
  DingTalkImAdapter,
  FeishuImAdapter,
  IM_PROVIDER_PRIORITY,
  IM_SUBSCRIBED_OUTBOX_EVENTS,
  SEC_V2_APPROVAL_OUTBOX_EVENTS,
  WeComImAdapter,
  assertImPayloadSafe,
  assertImResponseRedacted,
  createImAdapterRegistry,
  createImOutboxDeliveries,
  createImOutboxDelivery,
  isImAdapterEnabled,
  isImOutboxNotifierEnabled,
  projectOutboxEventToImPayload,
  registerImRoutes,
  resolveAndAssertImConfig,
  signImDeepLink,
  validateImEgressUrl,
  verifyImDeepLink,
} from '../src/im/index.ts';
import { normalizePolicy } from '../src/gateway-policy.ts';

const TEST_SIGNING_KEYS = [
  { kid: 'k1', secretHex: '11'.repeat(32), status: 'verify-only' },
  { kid: 'k2', secretHex: '22'.repeat(32), status: 'active' },
  { kid: 'k-revoked', secretHex: '33'.repeat(32), status: 'revoked' },
];

const TEST_UID_KEYS = [
  { kid: 'k1', secretHex: 'aa'.repeat(32), status: 'verify-only' },
  { kid: 'k2', secretHex: 'bb'.repeat(32), status: 'active' },
];

const ENV_KEYS = [
  'IM_ADAPTER_ENABLED',
  'IM_OUTBOX_NOTIFIER_ENABLED',
  'OUTBOX_DELIVERY_ENABLED',
  'IM_PROVIDERS_ENABLED',
  'IM_WECOM_ENABLED',
  'IM_DINGTALK_ENABLED',
  'IM_FEISHU_ENABLED',
  'IM_INTERNAL_BASE_URL',
  'IM_LINK_SIGNING_KEYS_JSON',
  'IM_UID_BINDING_KEYS_JSON',
  'WECOM_CORP_ID',
  'WECOM_CORP_SECRET',
  'AUTH_REDIRECT_URI',
  'AUTH_COOKIE_SECURE',
  'JWT_SECRET',
  'AUTH_DISABLED',
];
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  mock.restoreAll();
});

test('E1-IM-01: IM_ADAPTER_ENABLED defaults to false (Kill-Switch), zero consumers & 503 on IM routes', async () => {
  delete process.env.IM_ADAPTER_ENABLED;
  delete process.env.IM_OUTBOX_NOTIFIER_ENABLED;
  assert.equal(isImAdapterEnabled(), false);
  assert.equal(isImOutboxNotifierEnabled(), false);

  const cfg = resolveAndAssertImConfig({});
  assert.equal(cfg.enabled, false);
  assert.deepEqual(cfg.enabledProviders, []);
  const deliveries = createImOutboxDeliveries({}, { config: cfg, registry: createImAdapterRegistry({ enabledProviders: [], internalBaseUrl: '' }) });
  assert.equal(deliveries.length, 0);

  const app = Fastify({ logger: false });
  registerImRoutes(app, { query: async () => ({ rows: [] }) });
  await app.ready();
  try {
    const res = await app.inject({ method: 'GET', url: '/api/v1/im/deep-links/verify?approvalId=apr.1&lt=x.y' });
    assert.equal(res.statusCode, 503);
    assert.equal(res.json().error.code, 'IM_ADAPTER_DISABLED');
  } finally {
    await app.close();
  }
});

test('E1-IM-02: IM_ADAPTER_ENABLED=true fails closed when keys missing or internalBaseUrl is non-HTTPS', () => {
  assert.throws(
    () => resolveAndAssertImConfig({ IM_ADAPTER_ENABLED: 'true', IM_INTERNAL_BASE_URL: 'http://eaagp.corp' }),
    /HTTPS/,
  );
  assert.throws(
    () => resolveAndAssertImConfig({ IM_ADAPTER_ENABLED: 'true', IM_INTERNAL_BASE_URL: 'https://eaagp.corp' }),
    /IM_LINK_SIGNING_KEYS_FILE/,
  );
  assert.throws(
    () => resolveAndAssertImConfig({
      IM_ADAPTER_ENABLED: 'true',
      IM_INTERNAL_BASE_URL: 'https://eaagp.corp',
      IM_LINK_SIGNING_KEYS_JSON: JSON.stringify(TEST_SIGNING_KEYS),
    }),
    /IM_UID_BINDING_KEYS_FILE/,
  );
  const defaultAllOff = resolveAndAssertImConfig({
    IM_ADAPTER_ENABLED: 'true',
    IM_PROVIDERS_ENABLED: 'feishu,wecom,dingtalk',
    IM_INTERNAL_BASE_URL: 'https://eaagp.corp',
    IM_LINK_SIGNING_KEYS_JSON: JSON.stringify(TEST_SIGNING_KEYS),
    IM_UID_BINDING_KEYS_JSON: JSON.stringify(TEST_UID_KEYS),
  });
  // Phase 2.5 (I-a) strict default OFF: all providers stay OFF until their per-channel flag is explicitly 'true'
  assert.deepEqual(defaultAllOff.enabledProviders, []);

  const defaultOnlyWecom = resolveAndAssertImConfig({
    IM_ADAPTER_ENABLED: 'true',
    IM_WECOM_ENABLED: 'true',
    IM_PROVIDERS_ENABLED: 'feishu,wecom,dingtalk',
    IM_INTERNAL_BASE_URL: 'https://eaagp.corp',
    IM_LINK_SIGNING_KEYS_JSON: JSON.stringify(TEST_SIGNING_KEYS),
    IM_UID_BINDING_KEYS_JSON: JSON.stringify(TEST_UID_KEYS),
  });
  assert.deepEqual(defaultOnlyWecom.enabledProviders, ['wecom']);

  const ok = resolveAndAssertImConfig({
    IM_ADAPTER_ENABLED: 'true',
    IM_PROVIDERS_ENABLED: 'feishu,wecom,dingtalk',
    IM_WECOM_ENABLED: 'true',
    IM_DINGTALK_ENABLED: 'true',
    IM_FEISHU_ENABLED: 'true',
    IM_INTERNAL_BASE_URL: 'https://eaagp.corp',
    IM_LINK_SIGNING_KEYS_JSON: JSON.stringify(TEST_SIGNING_KEYS),
    IM_UID_BINDING_KEYS_JSON: JSON.stringify(TEST_UID_KEYS),
  });
  // OQ-08 Amendment: WeCom priority 1 -> DingTalk 2 -> Feishu 3
  assert.deepEqual(ok.enabledProviders, ['wecom', 'dingtalk', 'feishu']);
});

test('E1-IM-03 & B-05: exact 6 SEC v2 outbox events projection leaks zero forbidden fields and ignores approval.consumed.v1', () => {
  assert.deepEqual([...SEC_V2_APPROVAL_OUTBOX_EVENTS], [
    'approval.created.v1',
    'approval.decided.v1',
    'approval.expired.v1',
    'approval.invalidated.v1',
    'approval.withdrawn.v1',
    'approval.consumed.v1',
  ]);
  assert.equal(IM_SUBSCRIBED_OUTBOX_EVENTS.includes('approval.consumed.v1'), false);
  assert.equal(IM_SUBSCRIBED_OUTBOX_EVENTS.includes('approval.approved.v1'), false);
  assert.equal(IM_SUBSCRIBED_OUTBOX_EVENTS.includes('approval.rejected.v1'), false);

  const sensitivePayloads = [
    {
      event_type: 'approval.created.v1',
      payload: {
        approvalId: 'apr.101',
        tenantId: 'tenant-a',
        kind: 'market-agent-grant',
        subjectRef: 'SECRET_SUBJ_REF_999',
        requester: 'SECRET_REQUESTER_ALICE',
        payloadHash: 'sha256:deadbeef1234',
        reason: 'SELECT * FROM sfb_file C:\\secret\\bom.csv',
        expiresAt: '2026-12-30T00:00:00.000Z',
      },
    },
    {
      event_type: 'approval.decided.v1',
      payload: {
        approvalId: 'apr.101',
        tenantId: 'tenant-a',
        kind: 'market-agent-grant',
        status: 'PENDING',
        approvalsReceived: 1,
        requiredApproverCount: 2,
        approver: 'SECRET_APPROVER_BOB',
        subjectRef: 'SECRET_SUBJ_REF_999',
        payloadHash: 'sha256:deadbeef1234',
      },
    },
    {
      event_type: 'approval.expired.v1',
      payload: { approvalId: 'apr.101', tenantId: 'tenant-a', kind: 'market-agent-grant', subjectRef: 'SECRET_SUBJ_REF_999' },
    },
    {
      event_type: 'approval.invalidated.v1',
      payload: { approvalId: 'apr.101', tenantId: 'tenant-a', kind: 'market-agent-grant', subjectRef: 'SECRET_SUBJ_REF_999', reason: 'SECRET_REASON_TEXT' },
    },
    {
      event_type: 'approval.withdrawn.v1',
      payload: { approvalId: 'apr.101', tenantId: 'tenant-a', kind: 'market-agent-grant', actor: 'SECRET_ACTOR', onBehalfOf: 'SECRET_DELEGATOR', reason: 'SECRET_REASON_TEXT' },
    },
  ];

  for (const ev of sensitivePayloads) {
    const projected = projectOutboxEventToImPayload({
      event: { id: 'ev-1', event_type: ev.event_type, payload: ev.payload },
      deliveryKey: 'dk-1',
      authenticatedLink: 'https://eaagp.corp/approve/apr.101?lt=abc.def',
      internalBaseUrl: 'https://eaagp.corp',
      tenantLabel: '工厂A',
    });
    assert.ok(projected, ev.event_type);
    const serialized = JSON.stringify(projected);
    for (const forbidden of [
      'SECRET_SUBJ_REF_999',
      'SECRET_REQUESTER_ALICE',
      'SECRET_APPROVER_BOB',
      'SECRET_ACTOR',
      'SECRET_DELEGATOR',
      'SECRET_REASON_TEXT',
      'deadbeef1234',
      'SELECT *',
      'bom.csv',
    ]) {
      assert.equal(serialized.includes(forbidden), false, `leaked ${forbidden} in ${ev.event_type}`);
    }
    for (const key of ['subjectRef', 'requester', 'payloadHash', 'approver', 'actor', 'onBehalfOf', 'reason', 'payload']) {
      assert.equal(Object.prototype.hasOwnProperty.call(projected, key), false);
    }
  }

  // approval.consumed.v1 is ignored
  const consumed = projectOutboxEventToImPayload({
    event: { id: 'ev-6', event_type: 'approval.consumed.v1', payload: { approvalId: 'apr.101', tenantId: 'tenant-a' } },
    deliveryKey: 'dk-6',
    authenticatedLink: 'https://eaagp.corp/approve/apr.101?lt=abc.def',
    internalBaseUrl: 'https://eaagp.corp',
  });
  assert.equal(consumed, null);
});

test('E1-IM-04: assertImPayloadSafe blocks secrets, JWT, PEM, paths, extra fields, and bad links', () => {
  const base = {
    schemaVersion: 'eaagp.im-notification-summary/v1',
    deliveryKey: 'dk-1',
    tenantId: 't1',
    tenantLabel: 'Tenant1',
    category: 'APPROVAL_PENDING',
    approvalId: 'apr.1',
    approvalKind: 'market-agent-grant',
    safeTitle: '待审批：授权',
    progressLabel: '0/2',
    expiresAt: null,
    authenticatedLink: 'https://eaagp.corp/approve/apr.1?lt=aaa.bbb',
    correlationId: 'corr-1',
  };
  assert.doesNotThrow(() => assertImPayloadSafe(base, 'https://eaagp.corp'));
  assert.throws(() => assertImPayloadSafe({ ...base, extra: 'nope' }, 'https://eaagp.corp'), (e) => e.code === 'IM_PAYLOAD_FORBIDDEN_FIELD');
  assert.throws(() => assertImPayloadSafe({ ...base, safeTitle: 'Bearer supersecrettoken12345' }, 'https://eaagp.corp'), (e) => e.code === 'IM_UNSAFE_BEARER');
  const pemFixture = ['-----BEGIN ', 'PRIVATE KEY-----'].join('');
  const apiKeyFixture = ['sk', 'abcdefghijklmnopqrstuvwxyz'].join('-');
  assert.throws(() => assertImPayloadSafe({ ...base, safeTitle: pemFixture }, 'https://eaagp.corp'), (e) => e.code === 'IM_UNSAFE_PEM');
  assert.throws(() => assertImPayloadSafe({ ...base, safeTitle: 'C:\\Windows\\secret.env' }, 'https://eaagp.corp'), (e) => e.code === 'IM_UNSAFE_WIN_PATH');
  assert.throws(() => assertImPayloadSafe({ ...base, safeTitle: apiKeyFixture }, 'https://eaagp.corp'), (e) => e.code === 'IM_UNSAFE_API_KEY');
  assert.throws(() => assertImPayloadSafe({ ...base, authenticatedLink: 'https://evil.com/approve/apr.1?lt=a.b' }, 'https://eaagp.corp'), (e) => e.code === 'IM_PAYLOAD_LINK_ORIGIN_MISMATCH');
  assert.throws(() => assertImPayloadSafe({ ...base, authenticatedLink: 'https://eaagp.corp/approve/apr.1?token=leak' }, 'https://eaagp.corp'), (e) => e.code === 'IM_PAYLOAD_LINK_CREDENTIAL_LEAK');
});

test('E1-IM-05 & E1-IM-09: deep link lt HMAC + uidMac + timingSafeEqual + kid rotation/revocation + forwarding + jti audit', async () => {
  const nowMs = Date.parse('2026-12-29T12:00:00Z');
  const signed = signImDeepLink({
    approvalId: 'apr.200',
    tenantId: 'tenant-a',
    userId: 'approver-b',
    internalBaseUrl: 'https://eaagp.corp',
    ttlSeconds: 900,
    linkSigningKeys: TEST_SIGNING_KEYS,
    uidBindingKeys: TEST_UID_KEYS,
    nowMs,
  });
  assert.equal(signed.kid, 'k2');

  // Valid target user & tenant
  const ok = await verifyImDeepLink(signed.lt, {
    expectedApprovalId: 'apr.200',
    expectedTenantId: 'tenant-a',
    expectedUserId: 'approver-b',
    linkSigningKeys: TEST_SIGNING_KEYS,
    uidBindingKeys: TEST_UID_KEYS,
    nowMs: nowMs + 1000,
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.payload?.jti, signed.jti);

  // Tampered signature
  const tampered = await verifyImDeepLink(`${signed.lt}x`, {
    expectedApprovalId: 'apr.200',
    expectedTenantId: 'tenant-a',
    expectedUserId: 'approver-b',
    linkSigningKeys: TEST_SIGNING_KEYS,
    uidBindingKeys: TEST_UID_KEYS,
    nowMs: nowMs + 1000,
  });
  assert.equal(tampered.valid, false);
  assert.equal(tampered.reason, 'IM_LINK_SIGNATURE_INVALID');

  // Expired
  const expired = await verifyImDeepLink(signed.lt, {
    expectedApprovalId: 'apr.200',
    expectedTenantId: 'tenant-a',
    expectedUserId: 'approver-b',
    linkSigningKeys: TEST_SIGNING_KEYS,
    uidBindingKeys: TEST_UID_KEYS,
    nowMs: nowMs + 901_000,
  });
  assert.equal(expired.valid, false);
  assert.equal(expired.reason, 'IM_LINK_EXPIRED');

  // Forwarded to another user (uidMac mismatch)
  const forwarded = await verifyImDeepLink(signed.lt, {
    expectedApprovalId: 'apr.200',
    expectedTenantId: 'tenant-a',
    expectedUserId: 'attacker-c',
    linkSigningKeys: TEST_SIGNING_KEYS,
    uidBindingKeys: TEST_UID_KEYS,
    nowMs: nowMs + 1000,
  });
  assert.equal(forwarded.valid, false);
  assert.equal(forwarded.reason, 'IM_LINK_USER_MISMATCH');

  // Cross-tenant
  const crossTenant = await verifyImDeepLink(signed.lt, {
    expectedApprovalId: 'apr.200',
    expectedTenantId: 'tenant-b',
    expectedUserId: 'approver-b',
    linkSigningKeys: TEST_SIGNING_KEYS,
    uidBindingKeys: TEST_UID_KEYS,
    nowMs: nowMs + 1000,
  });
  assert.equal(crossTenant.valid, false);
  assert.equal(crossTenant.reason, 'IM_LINK_TENANT_MISMATCH');

  // Revoked kid
  const revokedKeys = TEST_SIGNING_KEYS.map((k) => (k.kid === 'k2' ? { ...k, status: 'revoked' } : k));
  const revokedKid = await verifyImDeepLink(signed.lt, {
    expectedApprovalId: 'apr.200',
    expectedTenantId: 'tenant-a',
    expectedUserId: 'approver-b',
    linkSigningKeys: revokedKeys,
    uidBindingKeys: TEST_UID_KEYS,
    nowMs: nowMs + 1000,
  });
  assert.equal(revokedKid.valid, false);
  assert.equal(revokedKid.reason, 'IM_LINK_KEY_REVOKED_OR_UNKNOWN');

  // Revoked jti
  const revokedJti = await verifyImDeepLink(signed.lt, {
    expectedApprovalId: 'apr.200',
    expectedTenantId: 'tenant-a',
    expectedUserId: 'approver-b',
    linkSigningKeys: TEST_SIGNING_KEYS,
    uidBindingKeys: TEST_UID_KEYS,
    isJtiRevoked: async (jti) => jti === signed.jti,
    nowMs: nowMs + 1000,
  });
  assert.equal(revokedJti.valid, false);
  assert.equal(revokedJti.reason, 'IM_LINK_REVOKED');

  // Route-level check: jti audited on allow, role removal -> 403, revoked user -> 403
  process.env.IM_ADAPTER_ENABLED = 'true';
  process.env.IM_INTERNAL_BASE_URL = 'https://eaagp.corp';
  process.env.IM_LINK_SIGNING_KEYS_JSON = JSON.stringify(TEST_SIGNING_KEYS);
  process.env.IM_UID_BINDING_KEYS_JSON = JSON.stringify(TEST_UID_KEYS);
  process.env.JWT_SECRET = 'im-route-test-secret-at-least-32-characters';
  process.env.AUTH_DISABLED = 'false';

  const auditLogs = [];
  let userStatus = 'active';
  let userRoles = ['mkt-grant-approver'];
  const fakePool = {
    query: async (sql, args = []) => {
      if (sql.includes('SELECT status FROM users')) return { rows: [{ status: userStatus }] };
      if (sql.includes('FROM user_tenants')) return { rows: [{ tenant_id: 'tenant-a', is_default: true }] };
      if (sql.includes('FROM role_assignment')) return { rows: userRoles.map((r) => ({ role: r })) };
      if (sql.includes('FROM im_link_revocation')) return { rows: [] };
      if (sql.includes('FROM approvals WHERE')) return { rows: [{ id: 'apr.200', tenant_id: 'tenant-a', status: 'PENDING' }] };
      if (sql.startsWith('INSERT INTO authz_log')) {
        auditLogs.push({ actor: args[0], resource: args[1], action: args[2], dataScope: JSON.parse(args[3]), allowed: args[4] });
        return { rows: [] };
      }
      return { rows: [] };
    },
  };
  const liveSigned = signImDeepLink({
    approvalId: 'apr.200',
    tenantId: 'tenant-a',
    userId: 'approver-b',
    internalBaseUrl: 'https://eaagp.corp',
    ttlSeconds: 900,
    linkSigningKeys: TEST_SIGNING_KEYS,
    uidBindingKeys: TEST_UID_KEYS,
  });
  const token = issueToken('approver-b');
  const app = Fastify({ logger: false });
  registerGlobalRuntimeIdentityGate(app, fakePool);
  registerImRoutes(app, fakePool);
  await app.ready();
  try {
    const res1 = await app.inject({
      method: 'GET',
      url: `/api/v1/im/deep-links/verify?approvalId=apr.200&lt=${encodeURIComponent(liveSigned.lt)}`,
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(res1.statusCode, 200);
    assert.equal(res1.json().jti, liveSigned.jti);
    assert.equal(auditLogs.at(-1).dataScope.dataScope.jti, liveSigned.jti);
    assert.equal(auditLogs.at(-1).allowed, true);

    // Role revoked (E1-IM-09)
    userRoles = ['pad.station.read'];
    const res2 = await app.inject({
      method: 'GET',
      url: `/api/v1/im/deep-links/verify?approvalId=apr.200&lt=${encodeURIComponent(liveSigned.lt)}`,
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(res2.statusCode, 403);
    assert.equal(res2.json().error.code, 'APPROVAL_ROLE_REQUIRED');
    assert.equal(auditLogs.at(-1).allowed, false);

    // User left / revoked (E1-IM-09)
    userStatus = 'left';
    const res3 = await app.inject({
      method: 'GET',
      url: `/api/v1/im/deep-links/verify?approvalId=apr.200&lt=${encodeURIComponent(liveSigned.lt)}`,
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(res3.statusCode, 403);
  } finally {
    await app.close();
  }
});

test('E1-IM-06 & B-03: OAuth redirect_path single-use binding & strict negative matrix', async () => {
  assert.equal(validateSafeInternalRedirect('/approve/apr.1?lt=abc.def').valid, true);
  assert.equal(validateSafeInternalRedirect('/pad').valid, true);
  assert.equal(validateSafeInternalRedirect('/').valid, true);

  const attacks = [
    'https://evil.com',
    '//evil.com',
    '/\\evil.com',
    '/%2f%2fevil.com',
    '/%5cevil.com',
    '/%252f%252fevil.com',
    '/approve/apr.1%0d%0aSet-Cookie:a=b',
    '/approve/apr.1\r\nX-Inject:1',
    '/approve/apr.1\u0000',
    '/approve/../api/v1/assets',
    '/approve/apr.1?redirect=https://evil.com',
    '/approve/apr.1?next=/pad',
    '/api/v1/assets',
    'javascript:alert(1)',
  ];
  for (const attack of attacks) {
    const checked = validateSafeInternalRedirect(attack);
    assert.equal(checked.valid, false, `attack should be rejected: ${attack}`);
    assert.equal(checked.sanitized, '/');
  }

  // End-to-end OAuth state single-use redirect binding + replay 401
  Object.assign(process.env, {
    WECOM_CORP_ID: 'corp',
    WECOM_CORP_SECRET: 'secret',
    AUTH_REDIRECT_URI: 'https://eaagp.corp/auth/wecom/callback',
    AUTH_COOKIE_SECURE: 'true',
    JWT_SECRET: 'oauth-redirect-test-secret-at-least-32-chars',
    AUTH_DISABLED: 'false',
  });
  const states = new Map();
  const auditInserts = [];
  const pool = {
    query: async (sql, args = []) => {
      if (sql.startsWith('DELETE FROM oauth_login_state')) return { rows: [] };
      if (sql.startsWith('INSERT INTO oauth_login_state')) {
        states.set(args[0], { nonceHash: args[1], redirectPath: args[2] ?? null, consumed: false });
        return { rows: [] };
      }
      if (sql.startsWith('UPDATE oauth_login_state')) {
        const s = states.get(args[0]);
        if (!s || s.consumed || s.nonceHash !== args[1]) return { rows: [] };
        s.consumed = true;
        return { rows: [{ state_hash: args[0], redirect_path: s.redirectPath }] };
      }
      if (sql.startsWith('INSERT INTO users')) return { rows: [] };
      if (sql.startsWith('SELECT status FROM users')) return { rows: [{ status: 'active' }] };
      if (sql.startsWith('INSERT INTO authz_log')) {
        auditInserts.push(args);
        return { rows: [] };
      }
      return { rows: [] };
    },
  };
  mock.method(globalThis, 'fetch', async (url) => {
    const s = String(url);
    if (s.includes('/gettoken?')) return new Response(JSON.stringify({ access_token: 'mock-at' }));
    if (s.includes('/getuserinfo?')) return new Response(JSON.stringify({ UserId: 'alice' }));
    throw new Error(`unexpected fetch: ${s}`);
  });

  const app = Fastify({ logger: false });
  registerAuth(app, pool);
  await app.ready();
  try {
    // 1) Legitimate /approve/apr.1 redirect bound & consumed once
    const login = await app.inject({ method: 'GET', url: '/auth/wecom/login?redirect=%2Fapprove%2Fapr.1' });
    assert.equal(login.statusCode, 302);
    const state = new URL(login.headers.location).searchParams.get('state');
    const cookie = String(login.headers['set-cookie']);
    const cb = await app.inject({ method: 'GET', url: `/auth/wecom/callback?code=c1&state=${encodeURIComponent(state)}`, headers: { cookie } });
    assert.equal(cb.statusCode, 302);
    assert.equal(cb.headers.location, '/approve/apr.1');
    // Host-only mfg_token (no Domain=)
    const setCookies = Array.isArray(cb.headers['set-cookie']) ? cb.headers['set-cookie'].join(';') : String(cb.headers['set-cookie']);
    assert.equal(/Domain=/i.test(setCookies), false, 'mfg_token must be host-only');

    // Replay same state -> 401
    const replay = await app.inject({ method: 'GET', url: `/auth/wecom/callback?code=c1&state=${encodeURIComponent(state)}`, headers: { cookie } });
    assert.equal(replay.statusCode, 401);

    // 2) Malicious encoded redirect falls back to '/' & writes denial audit
    const badLogin = await app.inject({ method: 'GET', url: '/auth/wecom/login?redirect=/%2f%2fevil.com' });
    const badState = new URL(badLogin.headers.location).searchParams.get('state');
    const badCookie = String(badLogin.headers['set-cookie']);
    const badCb = await app.inject({ method: 'GET', url: `/auth/wecom/callback?code=c2&state=${encodeURIComponent(badState)}`, headers: { cookie: badCookie } });
    assert.equal(badCb.statusCode, 302);
    assert.equal(badCb.headers.location, '/');
    assert.ok(auditInserts.length >= 1);
  } finally {
    await app.close();
  }
});

test('E1-IM-07 & OQ-08 Amendment: decoupled outbox switches + WeCom priority 1, DingTalk 2, Feishu 3 contracts', async () => {
  assert.deepEqual([...IM_PROVIDER_PRIORITY], ['wecom', 'dingtalk', 'feishu']);
  // OUTBOX_DELIVERY_ENABLED=true alone does NOT enable IM outbox notifier
  assert.equal(isImOutboxNotifierEnabled({ OUTBOX_DELIVERY_ENABLED: 'true' }), false);
  // IM_ADAPTER_ENABLED=true alone does NOT enable IM outbox notifier
  assert.equal(isImOutboxNotifierEnabled({ IM_ADAPTER_ENABLED: 'true', IM_OUTBOX_NOTIFIER_ENABLED: 'false' }), false);
  // Both true enables IM outbox notifier independently
  assert.equal(isImOutboxNotifierEnabled({ IM_ADAPTER_ENABLED: 'true', IM_OUTBOX_NOTIFIER_ENABLED: 'true' }), true);

  const policy = normalizePolicy({
    egress: { default: 'deny', allow: ['qyapi.weixin.qq.com', 'oapi.dingtalk.com', 'open.feishu.cn'], deny: [], allowPrivateNetwork: false },
  });
  const sentBodies = [];
  const wecomFetch = async (url, init) => {
    const s = String(url);
    if (s.includes('/cgi-bin/gettoken')) return { ok: true, status: 200, json: async () => ({ access_token: 'mock-at' }) };
    sentBodies.push({ provider: 'wecom', body: JSON.parse(init.body) });
    return { ok: true, status: 200, json: async () => ({ errcode: 0, msgid: 'wc-msg-1' }) };
  };
  const dingFetch = async (url, init) => {
    const s = String(url);
    if (s.includes('/gettoken')) return { ok: true, status: 200, json: async () => ({ errcode: 0, access_token: 'dt-at' }) };
    sentBodies.push({ provider: 'dingtalk', body: JSON.parse(init.body) });
    return { ok: true, status: 200, json: async () => ({ errcode: 0, task_id: 'dt-task-1' }) };
  };
  const feishuFetch = async (url, init) => {
    const s = String(url);
    if (s.includes('/tenant_access_token/internal')) return { ok: true, status: 200, json: async () => ({ code: 0, tenant_access_token: 'fs-at' }) };
    sentBodies.push({ provider: 'feishu', body: JSON.parse(init.body) });
    return { ok: true, status: 200, json: async () => ({ code: 0, data: { message_id: 'fs-msg-1' } }) };
  };

  const registry = createImAdapterRegistry({
    enabledProviders: ['feishu', 'dingtalk', 'wecom'],
    internalBaseUrl: 'https://eaagp.corp',
    gatewayPolicy: policy,
    fetchByProvider: { wecom: wecomFetch, dingtalk: dingFetch, feishu: feishuFetch },
    env: {
      IM_ADAPTER_ENABLED: 'true',
      IM_WECOM_ENABLED: 'true',
      IM_DINGTALK_ENABLED: 'true',
      IM_FEISHU_ENABLED: 'true',
      WECOM_CORP_ID: 'c1', WECOM_CORP_SECRET: 's1', WECOM_AGENT_ID: '10001',
      DINGTALK_APP_KEY: 'dk1', DINGTALK_APP_SECRET: 'ds1', DINGTALK_AGENT_ID: '20001',
      FEISHU_APP_ID: 'fa1', FEISHU_APP_SECRET: 'fs1',
    },
  });
  const ordered = registry.listByPriority();
  assert.deepEqual(ordered.map((a) => a.provider), ['wecom', 'dingtalk', 'feishu']);
  assert.equal(ordered[0].phaseStatus, 'phase1-full');
  assert.equal(ordered[1].phaseStatus, 'phase2-full');
  assert.equal(ordered[2].phaseStatus, 'phase2-full');
  for (const adapter of ordered) {
    assert.equal(adapter.capabilities.signedInteractiveCallback, false, 'Mode B must remain false');
  }

  // Test WeCom outbox consumer delivery + im_delivery_log metadata
  const cfg = resolveAndAssertImConfig({
    IM_ADAPTER_ENABLED: 'true',
    IM_OUTBOX_NOTIFIER_ENABLED: 'true',
    IM_WECOM_ENABLED: 'true',
    IM_PROVIDERS_ENABLED: 'wecom',
    IM_INTERNAL_BASE_URL: 'https://eaagp.corp',
    IM_LINK_SIGNING_KEYS_JSON: JSON.stringify(TEST_SIGNING_KEYS),
    IM_UID_BINDING_KEYS_JSON: JSON.stringify(TEST_UID_KEYS),
  });
  const deliveryLogs = [];
  const consumer = createImOutboxDelivery('wecom', {
    config: cfg,
    registry,
    isTenantAllowed: async () => true,
    resolveRecipients: async () => [{ userId: 'approver-b', externalUserId: 'ext-b', tenantId: 'tenant-a' }],
  });
  assert.equal(consumer.name, 'im-notifier:wecom');
  await consumer.deliver(
    {
      id: 'outbox-1',
      aggregate_type: 'approval',
      aggregate_id: 'apr.300',
      event_type: 'approval.created.v1',
      payload: { approvalId: 'apr.300', tenantId: 'tenant-a', kind: 'market-agent-grant', subjectRef: 'DO_NOT_LEAK', requester: 'alice' },
      status: 'pending',
      retry_count: 0,
      available_at: new Date().toISOString(),
    },
    {
      query: async (sql, args = []) => {
        if (sql.includes('SELECT retry_count')) return { rows: [] };
        if (sql.includes('INSERT INTO im_delivery_log')) {
          deliveryLogs.push(args);
          return { rows: [] };
        }
        return { rows: [] };
      },
    },
  );
  assert.equal(sentBodies.length, 1);
  assert.equal(sentBodies[0].provider, 'wecom');
  assert.equal(JSON.stringify(sentBodies[0].body).includes('DO_NOT_LEAK'), false);
  assert.equal(deliveryLogs.length, 1);
  assert.equal(deliveryLogs[0][5], 'SENT');

  // Also verify DingTalk & Feishu reject unconfigured calls fail-closed (when explicitly enabled) without external network access
  const dingUnconfigured = new DingTalkImAdapter({
    internalBaseUrl: 'https://eaagp.corp',
    gatewayPolicy: policy,
    env: { IM_ADAPTER_ENABLED: 'true', IM_DINGTALK_ENABLED: 'true' },
  });
  const feishuUnconfigured = new FeishuImAdapter({
    internalBaseUrl: 'https://eaagp.corp',
    gatewayPolicy: policy,
    env: { IM_ADAPTER_ENABLED: 'true', IM_FEISHU_ENABLED: 'true' },
  });
  const sampleSafe = projectOutboxEventToImPayload({
    event: { id: 'e1', event_type: 'approval.created.v1', payload: { approvalId: 'apr.1', tenantId: 't1', kind: 'market-agent-grant' } },
    deliveryKey: 'dk-1',
    authenticatedLink: 'https://eaagp.corp/approve/apr.1?lt=a.b',
    internalBaseUrl: 'https://eaagp.corp',
  });
  const dRes = await dingUnconfigured.sendSummary({ userId: 'u1', externalUserId: 'eu1', tenantId: 't1' }, sampleSafe);
  assert.equal(dRes.ok, false);
  assert.equal(dRes.errorCode, 'IM_PROVIDER_NOT_CONFIGURED');
  const fRes = await feishuUnconfigured.sendSummary({ userId: 'u1', externalUserId: 'eu1', tenantId: 't1' }, sampleSafe);
  assert.equal(fRes.ok, false);
  assert.equal(fRes.errorCode, 'IM_PROVIDER_NOT_CONFIGURED');

  // Phase 2.5 (I-a): fail-closed at adapter constructor layer when env:{} or only one of master/channel flag is set (0 fetch calls)
  let fetchCalls = 0;
  const countingFetch = async () => {
    fetchCalls += 1;
    throw new Error('fetch must not be called when adapter is disabled');
  };
  const recipient = { userId: 'u1', externalUserId: 'eu1', tenantId: 't1' };
  const failClosedAdapters = [
    new WeComImAdapter({ corpId: 'c1', corpSecret: 's1', agentId: '10001', internalBaseUrl: 'https://eaagp.corp', gatewayPolicy: policy, fetchLike: countingFetch, env: {} }),
    new WeComImAdapter({ corpId: 'c1', corpSecret: 's1', agentId: '10001', internalBaseUrl: 'https://eaagp.corp', gatewayPolicy: policy, fetchLike: countingFetch, env: { IM_ADAPTER_ENABLED: 'true' } }),
    new WeComImAdapter({ corpId: 'c1', corpSecret: 's1', agentId: '10001', internalBaseUrl: 'https://eaagp.corp', gatewayPolicy: policy, fetchLike: countingFetch, env: { IM_WECOM_ENABLED: 'true' } }),
    new DingTalkImAdapter({ appKey: 'k1', appSecret: 's1', agentId: '20001', internalBaseUrl: 'https://eaagp.corp', gatewayPolicy: policy, fetchLike: countingFetch, env: {} }),
    new DingTalkImAdapter({ appKey: 'k1', appSecret: 's1', agentId: '20001', internalBaseUrl: 'https://eaagp.corp', gatewayPolicy: policy, fetchLike: countingFetch, env: { IM_ADAPTER_ENABLED: 'true' } }),
    new DingTalkImAdapter({ appKey: 'k1', appSecret: 's1', agentId: '20001', internalBaseUrl: 'https://eaagp.corp', gatewayPolicy: policy, fetchLike: countingFetch, env: { IM_DINGTALK_ENABLED: 'true' } }),
    new FeishuImAdapter({ appId: 'a1', appSecret: 's1', internalBaseUrl: 'https://eaagp.corp', gatewayPolicy: policy, fetchLike: countingFetch, env: {} }),
    new FeishuImAdapter({ appId: 'a1', appSecret: 's1', internalBaseUrl: 'https://eaagp.corp', gatewayPolicy: policy, fetchLike: countingFetch, env: { IM_ADAPTER_ENABLED: 'true' } }),
    new FeishuImAdapter({ appId: 'a1', appSecret: 's1', internalBaseUrl: 'https://eaagp.corp', gatewayPolicy: policy, fetchLike: countingFetch, env: { IM_FEISHU_ENABLED: 'true' } }),
  ];
  for (const adapter of failClosedAdapters) {
    const hc = await adapter.healthCheck();
    assert.equal(hc.configured, false);
    assert.equal(hc.reason, 'IM_PROVIDER_DISABLED');
    const res = await adapter.sendSummary(recipient, sampleSafe);
    assert.equal(res.ok, false);
    assert.equal(res.errorCode, 'IM_PROVIDER_DISABLED');
  }
  assert.equal(fetchCalls, 0);
});

test('E1-IM-10: IM egress SSRF (private IP, IPv4-mapped IPv6), response redaction, and timeout', async () => {
  const policy = normalizePolicy({
    egress: { default: 'deny', allow: ['qyapi.weixin.qq.com', 'private-im.corp'], deny: [], allowPrivateNetwork: false },
  });

  // Unlisted domain rejected
  const unlisted = await validateImEgressUrl('https://evil.example.com/cgi-bin/message/send', { policy });
  assert.equal(unlisted.allowed, false);

  // HTTP rejected
  const httpUrl = await validateImEgressUrl('http://qyapi.weixin.qq.com/cgi-bin/message/send', { policy });
  assert.equal(httpUrl.allowed, false);

  // DNS resolving to IPv4-mapped IPv6 loopback rejected (SSRF)
  const ssrf = await validateImEgressUrl('https://private-im.corp/api', {
    policy,
    dnsLookup: async () => [{ address: '::ffff:127.0.0.1', family: 6 }],
  });
  assert.equal(ssrf.allowed, false);

  // Remote 500 with raw secret in body is redacted to safe enum errorCode
  const wecom = new WeComImAdapter({
    corpId: 'c1',
    corpSecret: 's1',
    agentId: '10001',
    internalBaseUrl: 'https://eaagp.corp',
    gatewayPolicy: policy,
    timeoutMs: 500,
    env: { IM_ADAPTER_ENABLED: 'true', IM_WECOM_ENABLED: 'true' },
    fetchLike: async (url) => {
      if (String(url).includes('gettoken')) return { ok: true, status: 200, json: async () => ({ access_token: 'secret-token-xyz' }) };
      return { ok: false, status: 429, text: async () => 'raw_secret=secret-token-xyz' };
    },
  });
  const payload = projectOutboxEventToImPayload({
    event: { id: 'e2', event_type: 'approval.created.v1', payload: { approvalId: 'apr.2', tenantId: 't1', kind: 'market-agent-grant' } },
    deliveryKey: 'dk-2',
    authenticatedLink: 'https://eaagp.corp/approve/apr.2?lt=a.b',
    internalBaseUrl: 'https://eaagp.corp',
  });
  const res429 = await wecom.sendSummary({ userId: 'u1', externalUserId: 'u1', tenantId: 't1' }, payload);
  assert.equal(res429.ok, false);
  assert.equal(res429.errorCode, 'IM_HTTP_429');
  assert.equal(res429.retryable, true);
  assert.equal(JSON.stringify(res429).includes('secret-token-xyz'), false);

  // Timeout maps to IM_TIMEOUT
  assert.equal(assertImResponseRedacted({ error: Object.assign(new Error('aborted'), { name: 'AbortError' }) }).errorCode, 'IM_TIMEOUT');
});

test('Obs #7 (OQ-08): IM_PROVIDERS_ENABLED defaults empty fail-closed and explicit wecom whitelist excludes Phase 2 skeletons', () => {
  const defaultCfg = resolveAndAssertImConfig({
    IM_ADAPTER_ENABLED: 'true',
    IM_INTERNAL_BASE_URL: 'https://eaagp.corp',
    IM_LINK_SIGNING_KEYS_JSON: JSON.stringify(TEST_SIGNING_KEYS),
    IM_UID_BINDING_KEYS_JSON: JSON.stringify(TEST_UID_KEYS),
  });
  assert.deepEqual(defaultCfg.enabledProviders, [], 'IM_PROVIDERS_ENABLED must default empty (fail-closed)');

  const wecomOnlyCfg = resolveAndAssertImConfig({
    IM_ADAPTER_ENABLED: 'true',
    IM_WECOM_ENABLED: 'true',
    IM_PROVIDERS_ENABLED: 'wecom',
    IM_INTERNAL_BASE_URL: 'https://eaagp.corp',
    IM_LINK_SIGNING_KEYS_JSON: JSON.stringify(TEST_SIGNING_KEYS),
    IM_UID_BINDING_KEYS_JSON: JSON.stringify(TEST_UID_KEYS),
  });
  assert.deepEqual(wecomOnlyCfg.enabledProviders, ['wecom']);
  const reg = createImAdapterRegistry({
    enabledProviders: wecomOnlyCfg.enabledProviders,
    internalBaseUrl: wecomOnlyCfg.internalBaseUrl,
  });
  assert.equal(reg.has('wecom'), true);
  assert.equal(reg.has('dingtalk'), false);
  assert.equal(reg.has('feishu'), false);
});
