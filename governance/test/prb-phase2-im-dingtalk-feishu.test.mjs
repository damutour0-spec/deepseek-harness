// PR-B Phase 2 QA Suite: DingTalk (Priority 2) & Feishu (Priority 3) Mode A Adapters,
// Multi-Provider Outbox Fanout (E1-IM-08), Callback Signature/Timestamp/Replay Fail-Closed,
// Independent Default-OFF Flags & Kill-Switches, and Zero-External-Network Enforcement.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test, { afterEach, beforeEach, mock } from 'node:test';
import { normalizePolicy } from '../src/gateway-policy.ts';
import {
  createImAdapterRegistry,
  createImOutboxDeliveries,
  DingTalkImAdapter,
  FeishuImAdapter,
  IM_PROVIDER_PRIORITY,
  InMemoryImCallbackReplayStore,
  isImProviderEnabled,
  projectOutboxEventToImPayload,
  resolveAndAssertImConfig,
  signDingTalkEnvelope,
  signFeishuEnvelope,
  verifyImSignedCallbackForModeARedirect,
  WeComImAdapter,
} from '../src/im/index.ts';

const TEST_SIGNING_KEYS = [{ kid: 'k1', secretHex: '11'.repeat(32), status: 'active' }];
const TEST_UID_KEYS = [{ kid: 'k1', secretHex: '22'.repeat(32), status: 'active' }];

const EGRESS_POLICY = normalizePolicy({
  egress: {
    default: 'deny',
    allow: ['qyapi.weixin.qq.com', 'oapi.dingtalk.com', 'open.feishu.cn'],
    deny: [],
    allowPrivateNetwork: false,
  },
});

const SAMPLE_SAFE_PAYLOAD = projectOutboxEventToImPayload({
  event: {
    id: 'evt-p2-1',
    event_type: 'approval.created.v1',
    payload: {
      approvalId: 'apr.p2-100',
      tenantId: 'tenant-a',
      kind: 'market-agent-grant',
      subjectRef: 'CONFIDENTIAL_BOM_ROW_DO_NOT_LEAK',
      requester: 'alice',
    },
  },
  deliveryKey: 'dk-p2-100',
  authenticatedLink: 'https://eaagp.corp/approve/apr.p2-100?lt=body.sig',
  internalBaseUrl: 'https://eaagp.corp',
  tenantLabel: 'tenant-a',
});

beforeEach(() => {
  // 绝对红线：单测期间全局 fetch 若被误触发立即抛出，确保 100% 零真实外网调用
  mock.method(globalThis, 'fetch', async (url) => {
    throw new Error(`REAL_EXTERNAL_NETWORK_CALL_FORBIDDEN: ${String(url)}`);
  });
});

afterEach(() => {
  mock.restoreAll();
});

test('Phase 2/2.5 IM flags (I-a): WeCom, DingTalk & Feishu all default OFF even when listed in IM_PROVIDERS_ENABLED; Kill-Switch isolates each provider', () => {
  assert.deepEqual([...IM_PROVIDER_PRIORITY], ['wecom', 'dingtalk', 'feishu']);

  // Default OFF when IM_ADAPTER_ENABLED unset or only one flag is set
  assert.equal(isImProviderEnabled('wecom', {}), false);
  assert.equal(isImProviderEnabled('dingtalk', {}), false);
  assert.equal(isImProviderEnabled('feishu', {}), false);
  assert.equal(isImProviderEnabled('wecom', { IM_ADAPTER_ENABLED: 'true' }), false);
  assert.equal(isImProviderEnabled('dingtalk', { IM_ADAPTER_ENABLED: 'true' }), false);
  assert.equal(isImProviderEnabled('feishu', { IM_ADAPTER_ENABLED: 'true' }), false);
  assert.equal(isImProviderEnabled('wecom', { IM_WECOM_ENABLED: 'true' }), false);
  assert.equal(isImProviderEnabled('dingtalk', { IM_DINGTALK_ENABLED: 'true' }), false);
  assert.equal(isImProviderEnabled('feishu', { IM_FEISHU_ENABLED: 'true' }), false);

  // Even if IM_PROVIDERS_ENABLED lists all three, ALL providers stay OFF without their explicit per-channel flag
  const baseEnv = {
    IM_ADAPTER_ENABLED: 'true',
    IM_PROVIDERS_ENABLED: 'wecom,dingtalk,feishu',
    IM_INTERNAL_BASE_URL: 'https://eaagp.corp',
    IM_LINK_SIGNING_KEYS_JSON: JSON.stringify(TEST_SIGNING_KEYS),
    IM_UID_BINDING_KEYS_JSON: JSON.stringify(TEST_UID_KEYS),
  };
  const cfgDefaultAllOff = resolveAndAssertImConfig(baseEnv);
  assert.deepEqual(cfgDefaultAllOff.enabledProviders, []);

  // Enabling WeCom alone activates only WeCom while DingTalk & Feishu stay OFF
  const cfgWecomOnly = resolveAndAssertImConfig({
    ...baseEnv,
    IM_WECOM_ENABLED: 'true',
  });
  assert.deepEqual(cfgWecomOnly.enabledProviders, ['wecom']);

  // Enabling WeCom, DingTalk & Feishu explicitly activates deterministic priority order [wecom, dingtalk, feishu]
  const cfgAll = resolveAndAssertImConfig({
    ...baseEnv,
    IM_WECOM_ENABLED: 'true',
    IM_DINGTALK_ENABLED: 'true',
    IM_FEISHU_ENABLED: 'true',
  });
  assert.deepEqual(cfgAll.enabledProviders, ['wecom', 'dingtalk', 'feishu']);

  // Independent Kill-Switch stops only DingTalk without affecting WeCom or Feishu
  const cfgKillDing = resolveAndAssertImConfig({
    ...baseEnv,
    IM_WECOM_ENABLED: 'true',
    IM_DINGTALK_ENABLED: 'true',
    IM_FEISHU_ENABLED: 'true',
    IM_DINGTALK_KILL_SWITCH: 'true',
  });
  assert.deepEqual(cfgKillDing.enabledProviders, ['wecom', 'feishu']);

  // Flipping DingTalk & Feishu back to OFF (one-click rollback to Phase 1 WeCom-only)
  const cfgRollback = resolveAndAssertImConfig({
    ...baseEnv,
    IM_WECOM_ENABLED: 'true',
    IM_DINGTALK_ENABLED: 'false',
    IM_FEISHU_ENABLED: 'false',
  });
  assert.deepEqual(cfgRollback.enabledProviders, ['wecom']);
});

test('Phase 2 DingTalk (P2) & Feishu (P3): positive Mode A 2-step delivery, sensitive plaintext block, SSRF/redaction, and Kill-Switch', async () => {
  const dtCalls = [];
  const dingTalk = new DingTalkImAdapter({
    appKey: 'dt-key',
    appSecret: 'dt-top-secret-value',
    agentId: '30001',
    internalBaseUrl: 'https://eaagp.corp',
    gatewayPolicy: EGRESS_POLICY,
    env: { IM_ADAPTER_ENABLED: 'true', IM_DINGTALK_ENABLED: 'true' },
    fetchLike: async (url, init) => {
      dtCalls.push({ url: String(url), method: init?.method, body: init?.body });
      if (String(url).includes('/gettoken')) {
        return { ok: true, status: 200, json: async () => ({ errcode: 0, access_token: 'dt-live-token-secret' }) };
      }
      return { ok: true, status: 200, json: async () => ({ errcode: 0, task_id: 987654 }) };
    },
  });

  assert.equal(dingTalk.priority, 2);
  assert.equal(dingTalk.phaseStatus, 'phase2-full');
  assert.equal(dingTalk.capabilities.signedInteractiveCallback, false);

  const dtOk = await dingTalk.sendSummary({ userId: 'u1', externalUserId: 'dt-uid-1', tenantId: 'tenant-a' }, SAMPLE_SAFE_PAYLOAD);
  assert.equal(dtOk.ok, true);
  assert.equal(dtOk.provider, 'dingtalk');
  assert.equal(dtOk.providerMessageId, '987654');
  assert.equal(dtCalls.length, 2);
  assert.match(dtCalls[0].url, /^https:\/\/oapi\.dingtalk\.com\/gettoken\?/);
  assert.match(dtCalls[1].url, /^https:\/\/oapi\.dingtalk\.com\/topapi\/message\/corpconversation\/asyncsend_v2\?access_token=/);
  const dtCard = JSON.parse(dtCalls[1].body);
  assert.equal(dtCard.msg.msgtype, 'action_card');
  assert.equal(dtCard.msg.action_card.single_url, SAMPLE_SAFE_PAYLOAD.authenticatedLink);
  assert.equal(JSON.stringify(dtCard).includes('CONFIDENTIAL_BOM_ROW'), false);

  // Feishu (P3) positive 2-step Mode A delivery
  const fsCalls = [];
  const feishu = new FeishuImAdapter({
    appId: 'cli_fs_1',
    appSecret: 'fs-top-secret-value',
    internalBaseUrl: 'https://eaagp.corp',
    gatewayPolicy: EGRESS_POLICY,
    env: { IM_ADAPTER_ENABLED: 'true', IM_FEISHU_ENABLED: 'true' },
    fetchLike: async (url, init) => {
      fsCalls.push({ url: String(url), method: init?.method, headers: init?.headers, body: init?.body });
      if (String(url).includes('/tenant_access_token/internal')) {
        return { ok: true, status: 200, json: async () => ({ code: 0, tenant_access_token: 'fs-live-token-secret' }) };
      }
      return { ok: true, status: 200, json: async () => ({ code: 0, data: { message_id: 'om_feishu_001' } }) };
    },
  });

  assert.equal(feishu.priority, 3);
  assert.equal(feishu.phaseStatus, 'phase2-full');
  assert.equal(feishu.capabilities.signedInteractiveCallback, false);

  const fsOk = await feishu.sendSummary({ userId: 'u1', externalUserId: 'ou_fs_1', tenantId: 'tenant-a' }, SAMPLE_SAFE_PAYLOAD);
  assert.equal(fsOk.ok, true);
  assert.equal(fsOk.provider, 'feishu');
  assert.equal(fsOk.providerMessageId, 'om_feishu_001');
  assert.equal(fsCalls.length, 2);
  assert.equal(fsCalls[0].url, 'https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal');
  assert.equal(fsCalls[1].url, 'https://open.feishu.cn/open-apis/im/v1/messages?receive_id_type=user_id');
  assert.equal(fsCalls[1].headers.authorization, 'Bearer fs-live-token-secret');
  const fsBody = JSON.parse(fsCalls[1].body);
  const fsCard = JSON.parse(fsBody.content);
  assert.equal(fsCard.schema, '2.0');
  assert.equal(fsCard.body.elements[1].url, SAMPLE_SAFE_PAYLOAD.authenticatedLink);
  assert.equal(JSON.stringify(fsBody).includes('CONFIDENTIAL_BOM_ROW'), false);

  // Sensitive plaintext / secret payload MUST be blocked BEFORE any HTTP call on both DingTalk & Feishu
  const unsafePayload = {
    ...SAMPLE_SAFE_PAYLOAD,
    safeTitle: 'Approval password=SuperSecret1234',
  };
  let leakedCallCount = 0;
  const tripwireFetch = async () => {
    leakedCallCount += 1;
    throw new Error('should not call fetch on unsafe payload or killed provider');
  };
  const dtUnsafe = new DingTalkImAdapter({
    appKey: 'dt-key', appSecret: 'dt-secret', agentId: '30001',
    internalBaseUrl: 'https://eaagp.corp', gatewayPolicy: EGRESS_POLICY, fetchLike: tripwireFetch,
    env: { IM_ADAPTER_ENABLED: 'true', IM_DINGTALK_ENABLED: 'true' },
  });
  const fsUnsafe = new FeishuImAdapter({
    appId: 'cli_1', appSecret: 'fs-secret',
    internalBaseUrl: 'https://eaagp.corp', gatewayPolicy: EGRESS_POLICY, fetchLike: tripwireFetch,
    env: { IM_ADAPTER_ENABLED: 'true', IM_FEISHU_ENABLED: 'true' },
  });
  assert.equal((await dtUnsafe.sendSummary({ userId: 'u1', externalUserId: 'dt1', tenantId: 'tenant-a' }, unsafePayload)).errorCode, 'IM_UNSAFE_PAYLOAD');
  assert.equal((await fsUnsafe.sendSummary({ userId: 'u1', externalUserId: 'fs1', tenantId: 'tenant-a' }, unsafePayload)).errorCode, 'IM_UNSAFE_PAYLOAD');
  assert.equal(leakedCallCount, 0);

  // Kill-Switch blocks sendSummary immediately with zero outbound fetch
  const dtKilled = new DingTalkImAdapter({
    appKey: 'dt-key', appSecret: 'dt-secret', agentId: '30001',
    internalBaseUrl: 'https://eaagp.corp', gatewayPolicy: EGRESS_POLICY, fetchLike: tripwireFetch,
    env: { IM_ADAPTER_ENABLED: 'true', IM_DINGTALK_ENABLED: 'true', IM_DINGTALK_KILL_SWITCH: 'true' },
  });
  const fsKilled = new FeishuImAdapter({
    appId: 'cli_1', appSecret: 'fs-secret',
    internalBaseUrl: 'https://eaagp.corp', gatewayPolicy: EGRESS_POLICY, fetchLike: tripwireFetch,
    env: { IM_ADAPTER_ENABLED: 'true', IM_FEISHU_ENABLED: 'true', IM_FEISHU_KILL_SWITCH: 'true' },
  });
  const wcKilled = new WeComImAdapter({
    corpId: 'c1', corpSecret: 's1', agentId: '10001',
    internalBaseUrl: 'https://eaagp.corp', gatewayPolicy: EGRESS_POLICY, fetchLike: tripwireFetch,
    env: { IM_ADAPTER_ENABLED: 'true', IM_WECOM_ENABLED: 'true', IM_WECOM_KILL_SWITCH: 'true' },
  });
  assert.equal((await dtKilled.sendSummary({ userId: 'u1', externalUserId: 'dt1', tenantId: 'tenant-a' }, SAMPLE_SAFE_PAYLOAD)).errorCode, 'IM_PROVIDER_DISABLED');
  assert.equal((await fsKilled.sendSummary({ userId: 'u1', externalUserId: 'fs1', tenantId: 'tenant-a' }, SAMPLE_SAFE_PAYLOAD)).errorCode, 'IM_PROVIDER_DISABLED');
  assert.equal((await wcKilled.sendSummary({ userId: 'u1', externalUserId: 'wc1', tenantId: 'tenant-a' }, SAMPLE_SAFE_PAYLOAD)).errorCode, 'IM_PROVIDER_DISABLED');
  assert.equal(leakedCallCount, 0);

  // I-a: Constructor-layer strict default OFF (env:{}, master-only, channel-only) blocks all 3 adapters with 0 fetch calls
  let failClosedFetchCalls = 0;
  const zeroFetch = async () => {
    failClosedFetchCalls += 1;
    throw new Error('fetch must not be called when adapter is disabled');
  };
  for (const [adapter, extId] of [
    [new WeComImAdapter({ corpId: 'c1', corpSecret: 's1', agentId: '10001', internalBaseUrl: 'https://eaagp.corp', gatewayPolicy: EGRESS_POLICY, fetchLike: zeroFetch, env: {} }), 'wc-off'],
    [new WeComImAdapter({ corpId: 'c1', corpSecret: 's1', agentId: '10001', internalBaseUrl: 'https://eaagp.corp', gatewayPolicy: EGRESS_POLICY, fetchLike: zeroFetch, env: { IM_ADAPTER_ENABLED: 'true' } }), 'wc-master-only'],
    [new WeComImAdapter({ corpId: 'c1', corpSecret: 's1', agentId: '10001', internalBaseUrl: 'https://eaagp.corp', gatewayPolicy: EGRESS_POLICY, fetchLike: zeroFetch, env: { IM_WECOM_ENABLED: 'true' } }), 'wc-ch-only'],
    [new DingTalkImAdapter({ appKey: 'dt-key', appSecret: 'dt-secret', agentId: '30001', internalBaseUrl: 'https://eaagp.corp', gatewayPolicy: EGRESS_POLICY, fetchLike: zeroFetch, env: {} }), 'dt-off'],
    [new DingTalkImAdapter({ appKey: 'dt-key', appSecret: 'dt-secret', agentId: '30001', internalBaseUrl: 'https://eaagp.corp', gatewayPolicy: EGRESS_POLICY, fetchLike: zeroFetch, env: { IM_ADAPTER_ENABLED: 'true' } }), 'dt-master-only'],
    [new DingTalkImAdapter({ appKey: 'dt-key', appSecret: 'dt-secret', agentId: '30001', internalBaseUrl: 'https://eaagp.corp', gatewayPolicy: EGRESS_POLICY, fetchLike: zeroFetch, env: { IM_DINGTALK_ENABLED: 'true' } }), 'dt-ch-only'],
    [new FeishuImAdapter({ appId: 'cli_1', appSecret: 'fs-secret', internalBaseUrl: 'https://eaagp.corp', gatewayPolicy: EGRESS_POLICY, fetchLike: zeroFetch, env: {} }), 'fs-off'],
    [new FeishuImAdapter({ appId: 'cli_1', appSecret: 'fs-secret', internalBaseUrl: 'https://eaagp.corp', gatewayPolicy: EGRESS_POLICY, fetchLike: zeroFetch, env: { IM_ADAPTER_ENABLED: 'true' } }), 'fs-master-only'],
    [new FeishuImAdapter({ appId: 'cli_1', appSecret: 'fs-secret', internalBaseUrl: 'https://eaagp.corp', gatewayPolicy: EGRESS_POLICY, fetchLike: zeroFetch, env: { IM_FEISHU_ENABLED: 'true' } }), 'fs-ch-only'],
  ]) {
    const res = await adapter.sendSummary({ userId: 'u1', externalUserId: extId, tenantId: 'tenant-a' }, SAMPLE_SAFE_PAYLOAD);
    assert.equal(res.ok, false);
    assert.equal(res.errorCode, 'IM_PROVIDER_DISABLED');
    const hc = await adapter.healthCheck();
    assert.equal(hc.configured, false);
    assert.equal(hc.reason, 'IM_PROVIDER_DISABLED');
  }
  assert.equal(failClosedFetchCalls, 0);

  // SSRF IPv4-mapped IPv6 blocked on DingTalk & Feishu + response redaction strips secrets
  const dtSsrf = new DingTalkImAdapter({
    appKey: 'dt-key', appSecret: 'dt-secret', agentId: '30001',
    internalBaseUrl: 'https://eaagp.corp', gatewayPolicy: EGRESS_POLICY,
    env: { IM_ADAPTER_ENABLED: 'true', IM_DINGTALK_ENABLED: 'true' },
    dnsLookup: async () => [{ address: '::ffff:127.0.0.1', family: 6 }],
    fetchLike: tripwireFetch,
  });
  assert.equal((await dtSsrf.sendSummary({ userId: 'u1', externalUserId: 'dt1', tenantId: 'tenant-a' }, SAMPLE_SAFE_PAYLOAD)).errorCode, 'IM_EGRESS_DENIED');

  const fsRateLimited = new FeishuImAdapter({
    appId: 'cli_1', appSecret: 'fs-secret-leak-check',
    internalBaseUrl: 'https://eaagp.corp', gatewayPolicy: EGRESS_POLICY,
    env: { IM_ADAPTER_ENABLED: 'true', IM_FEISHU_ENABLED: 'true' },
    fetchLike: async (url) => {
      if (String(url).includes('/tenant_access_token/internal')) {
        return { ok: true, status: 200, json: async () => ({ code: 0, tenant_access_token: 'tok-secret-leak' }) };
      }
      return { ok: true, status: 200, json: async () => ({ code: 99991400, msg: 'secret=tok-secret-leak' }) };
    },
  });
  const fs429 = await fsRateLimited.sendSummary({ userId: 'u1', externalUserId: 'fs1', tenantId: 'tenant-a' }, SAMPLE_SAFE_PAYLOAD);
  assert.equal(fs429.ok, false);
  assert.equal(fs429.errorCode, 'IM_HTTP_429');
  assert.equal(fs429.retryable, true);
  assert.equal(JSON.stringify(fs429).includes('tok-secret-leak'), false);
});

test('E1-IM-08: multi-platform outbox fanout (WeCom -> DingTalk -> Feishu) preserves priority, external ID mapping, and Mode A zero-leakage', async () => {
  const env = {
    IM_ADAPTER_ENABLED: 'true',
    IM_OUTBOX_NOTIFIER_ENABLED: 'true',
    IM_PROVIDERS_ENABLED: 'feishu,dingtalk,wecom',
    IM_WECOM_ENABLED: 'true',
    IM_DINGTALK_ENABLED: 'true',
    IM_FEISHU_ENABLED: 'true',
    IM_INTERNAL_BASE_URL: 'https://eaagp.corp',
    IM_LINK_SIGNING_KEYS_JSON: JSON.stringify(TEST_SIGNING_KEYS),
    IM_UID_BINDING_KEYS_JSON: JSON.stringify(TEST_UID_KEYS),
    WECOM_CORP_ID: 'wc-corp', WECOM_CORP_SECRET: 'wc-sec', WECOM_AGENT_ID: '10001',
    DINGTALK_APP_KEY: 'dt-key', DINGTALK_APP_SECRET: 'dt-sec', DINGTALK_AGENT_ID: '20001',
    FEISHU_APP_ID: 'fs-id', FEISHU_APP_SECRET: 'fs-sec',
  };
  const cfg = resolveAndAssertImConfig(env);
  const delivered = [];
  const registry = createImAdapterRegistry({
    enabledProviders: cfg.enabledProviders,
    internalBaseUrl: cfg.internalBaseUrl,
    gatewayPolicy: EGRESS_POLICY,
    env,
    fetchByProvider: {
      wecom: async (url, init) => {
        if (String(url).includes('/gettoken')) return { ok: true, status: 200, json: async () => ({ access_token: 'wc-at' }) };
        delivered.push({ provider: 'wecom', body: JSON.parse(init.body) });
        return { ok: true, status: 200, json: async () => ({ errcode: 0, msgid: 'wc-1' }) };
      },
      dingtalk: async (url, init) => {
        if (String(url).includes('/gettoken')) return { ok: true, status: 200, json: async () => ({ errcode: 0, access_token: 'dt-at' }) };
        delivered.push({ provider: 'dingtalk', body: JSON.parse(init.body) });
        return { ok: true, status: 200, json: async () => ({ errcode: 0, task_id: 'dt-1' }) };
      },
      feishu: async (url, init) => {
        if (String(url).includes('/tenant_access_token/internal')) return { ok: true, status: 200, json: async () => ({ code: 0, tenant_access_token: 'fs-at' }) };
        delivered.push({ provider: 'feishu', body: JSON.parse(init.body) });
        return { ok: true, status: 200, json: async () => ({ code: 0, data: { message_id: 'fs-1' } }) };
      },
    },
  });

  const logs = [];
  const deliveries = createImOutboxDeliveries({}, {
    config: cfg,
    registry,
    isTenantAllowed: async () => true,
    resolveRecipients: async (_t, _a, provider) => [
      { userId: 'approver-1', externalUserId: `${provider}-ext-u1`, tenantId: 'tenant-a' },
    ],
  });

  assert.deepEqual(deliveries.map((d) => d.name), ['im-notifier:wecom', 'im-notifier:dingtalk', 'im-notifier:feishu']);

  const event = {
    id: 'outbox-multi-1',
    aggregate_type: 'approval',
    aggregate_id: 'apr.multi-1',
    event_type: 'approval.created.v1',
    payload: { approvalId: 'apr.multi-1', tenantId: 'tenant-a', kind: 'market-agent-grant', subjectRef: 'SECRET_PAYLOAD_123' },
    status: 'pending',
    retry_count: 0,
    available_at: new Date().toISOString(),
  };
  const fakeTx = {
    query: async (sql, args = []) => {
      if (sql.includes('SELECT retry_count')) return { rows: [] };
      if (sql.includes('INSERT INTO im_delivery_log')) { logs.push(args); return { rows: [] }; }
      return { rows: [] };
    },
  };

  for (const d of deliveries) {
    await d.deliver(event, fakeTx);
  }
  assert.deepEqual(delivered.map((x) => x.provider), ['wecom', 'dingtalk', 'feishu']);
  assert.equal(logs.length, 3);
  for (const item of delivered) {
    assert.equal(JSON.stringify(item.body).includes('SECRET_PAYLOAD_123'), false);
  }
  assert.equal(delivered[0].body.touser, 'wecom-ext-u1');
  assert.equal(delivered[1].body.userid_list, 'dingtalk-ext-u1');
  assert.equal(delivered[2].body.receive_id, 'feishu-ext-u1');
});

test('Phase 2/2.5 Callback Guard (I-b): DingTalk official HMAC-SHA256(appSecret, timestamp\\nappSecret) without nonce header, sha256(rawBody) replay key, Feishu SHA-256, and Mode A EAAGP SEC/PDP return', async () => {
  const replayStore = new InMemoryImCallbackReplayStore();
  const nowMs = Date.parse('2026-12-30T15:30:00Z');
  const dtSecret = 'dingtalk-app-secret-at-least-32-chars';
  const fsSecret = 'feishu-encrypt-key-at-least-32-chars';
  const rawBody = JSON.stringify({ eventId: 'ev-1', approvalId: 'apr.sec-99' });
  const rawBodyDifferent = JSON.stringify({ eventId: 'ev-2', approvalId: 'apr.sec-99' });

  const envAllOn = {
    IM_ADAPTER_ENABLED: 'true',
    IM_DINGTALK_ENABLED: 'true',
    IM_FEISHU_ENABLED: 'true',
  };

  // Independent native node:crypto computation of DingTalk official callback signature:
  // sign = base64(HMAC-SHA256(appSecret, `${timestamp}\n${appSecret}`))
  const nativeDingTalkSign = (ts, appSecret) =>
    createHmac('sha256', appSecret).update(`${ts}\n${appSecret}`, 'utf8').digest('base64');

  // 1) DingTalk official vector WITHOUT nonce header -> MODE_A_REDIRECT_ONLY (NEVER directApprovalPermitted)
  const dtTs = String(nowMs);
  const dtOfficialSig = nativeDingTalkSign(dtTs, dtSecret);
  assert.equal(signDingTalkEnvelope(dtTs, dtSecret), dtOfficialSig);

  const dtValid = await verifyImSignedCallbackForModeARedirect({
    provider: 'dingtalk',
    timestamp: dtTs,
    // DingTalk official callback headers do NOT include a nonce header
    signature: dtOfficialSig,
    rawBody,
    signingSecret: dtSecret,
    approvalId: 'apr.sec-99',
    replayStore,
    env: envAllOn,
    nowMs,
  });
  assert.equal(dtValid.valid, true);
  assert.equal(dtValid.code, 'MODE_A_REDIRECT_ONLY');
  assert.equal(dtValid.directApprovalPermitted, false);
  assert.equal(dtValid.requiresEaagpSecPdp, true);
  assert.equal(dtValid.redirectPath, '/approve/apr.sec-99');

  // 2) Exact replay (without nonce AND with attacker-injected fake nonce) -> IM_CALLBACK_REPLAY_DETECTED (fail-closed)
  const dtReplay = await verifyImSignedCallbackForModeARedirect({
    provider: 'dingtalk',
    timestamp: dtTs,
    signature: dtOfficialSig,
    rawBody,
    signingSecret: dtSecret,
    approvalId: 'apr.sec-99',
    replayStore,
    env: envAllOn,
    nowMs,
  });
  assert.equal(dtReplay.valid, false);
  assert.equal(dtReplay.code, 'IM_CALLBACK_REPLAY_DETECTED');
  assert.equal(dtReplay.directApprovalPermitted, false);

  const dtReplayWithFakeNonce = await verifyImSignedCallbackForModeARedirect({
    provider: 'dingtalk',
    timestamp: dtTs,
    nonce: 'attacker-fresh-nonce',
    signature: dtOfficialSig,
    rawBody,
    signingSecret: dtSecret,
    approvalId: 'apr.sec-99',
    replayStore,
    env: envAllOn,
    nowMs,
  });
  assert.equal(dtReplayWithFakeNonce.valid, false);
  assert.equal(dtReplayWithFakeNonce.code, 'IM_CALLBACK_REPLAY_DETECTED');

  // 3) Same-millisecond distinct event body (same timestamp, different rawBody) -> NOT falsely killed
  const dtDistinctBody = await verifyImSignedCallbackForModeARedirect({
    provider: 'dingtalk',
    timestamp: dtTs,
    signature: dtOfficialSig,
    rawBody: rawBodyDifferent,
    signingSecret: dtSecret,
    approvalId: 'apr.sec-99',
    replayStore,
    env: envAllOn,
    nowMs,
  });
  assert.equal(dtDistinctBody.valid, true);
  assert.equal(dtDistinctBody.code, 'MODE_A_REDIRECT_ONLY');
  assert.equal(dtDistinctBody.directApprovalPermitted, false);
  assert.equal(dtDistinctBody.requiresEaagpSecPdp, true);

  // 4) Wrong secret / tampered signature / old non-official (timestamp\nrawBody) signature -> IM_CALLBACK_SIGNATURE_INVALID
  const legacyNonOfficialSig = createHmac('sha256', dtSecret).update(`${dtTs}\n${rawBody}`, 'utf8').digest('base64');
  const dtLegacySig = await verifyImSignedCallbackForModeARedirect({
    provider: 'dingtalk',
    timestamp: dtTs,
    signature: legacyNonOfficialSig,
    rawBody,
    signingSecret: dtSecret,
    approvalId: 'apr.sec-99',
    replayStore,
    env: envAllOn,
    nowMs,
  });
  assert.equal(dtLegacySig.valid, false);
  assert.equal(dtLegacySig.code, 'IM_CALLBACK_SIGNATURE_INVALID');

  const dtWrongSecretSig = await verifyImSignedCallbackForModeARedirect({
    provider: 'dingtalk',
    timestamp: dtTs,
    signature: nativeDingTalkSign(dtTs, 'wrong-dingtalk-secret-at-least-32-chars'),
    rawBody,
    signingSecret: dtSecret,
    approvalId: 'apr.sec-99',
    replayStore,
    env: envAllOn,
    nowMs,
  });
  assert.equal(dtWrongSecretSig.valid, false);
  assert.equal(dtWrongSecretSig.code, 'IM_CALLBACK_SIGNATURE_INVALID');

  const dtBadSig = await verifyImSignedCallbackForModeARedirect({
    provider: 'dingtalk',
    timestamp: dtTs,
    signature: 'invalid-signature',
    rawBody,
    signingSecret: dtSecret,
    approvalId: 'apr.sec-99',
    replayStore,
    env: envAllOn,
    nowMs,
  });
  assert.equal(dtBadSig.valid, false);
  assert.equal(dtBadSig.code, 'IM_CALLBACK_SIGNATURE_INVALID');

  // 5) Stale timestamp (> 300s) & future timestamp (> 60s) -> IM_CALLBACK_TIMESTAMP_SKEW
  const staleTs = String(nowMs - 301 * 1000);
  const dtStale = await verifyImSignedCallbackForModeARedirect({
    provider: 'dingtalk',
    timestamp: staleTs,
    signature: nativeDingTalkSign(staleTs, dtSecret),
    rawBody,
    signingSecret: dtSecret,
    approvalId: 'apr.sec-99',
    replayStore,
    env: envAllOn,
    nowMs,
  });
  assert.equal(dtStale.valid, false);
  assert.equal(dtStale.code, 'IM_CALLBACK_TIMESTAMP_SKEW');

  const futureTs = String(nowMs + 120 * 1000);
  const dtFuture = await verifyImSignedCallbackForModeARedirect({
    provider: 'dingtalk',
    timestamp: futureTs,
    signature: nativeDingTalkSign(futureTs, dtSecret),
    rawBody,
    signingSecret: dtSecret,
    approvalId: 'apr.sec-99',
    replayStore,
    env: envAllOn,
    nowMs,
  });
  assert.equal(dtFuture.valid, false);
  assert.equal(dtFuture.code, 'IM_CALLBACK_TIMESTAMP_SKEW');

  // 6) Feishu still requires nonce & verifies SHA-256(timestamp + nonce + encryptKey + rawBody) -> MODE_A_REDIRECT_ONLY + replay blocked + Kill-Switch blocked
  const fsTsSec = String(Math.floor(nowMs / 1000));
  const fsMissingNonce = await verifyImSignedCallbackForModeARedirect({
    provider: 'feishu',
    timestamp: fsTsSec,
    signature: signFeishuEnvelope(fsTsSec, '', fsSecret, rawBody),
    rawBody,
    signingSecret: fsSecret,
    approvalId: 'apr.sec-99',
    replayStore,
    env: envAllOn,
    nowMs,
  });
  assert.equal(fsMissingNonce.valid, false);
  assert.equal(fsMissingNonce.code, 'IM_CALLBACK_PARAMS_INVALID');

  const fsSig = signFeishuEnvelope(fsTsSec, 'fs-nonce-001', fsSecret, rawBody);
  const fsValid = await verifyImSignedCallbackForModeARedirect({
    provider: 'feishu',
    timestamp: fsTsSec,
    nonce: 'fs-nonce-001',
    signature: fsSig,
    rawBody,
    signingSecret: fsSecret,
    approvalId: 'apr.sec-99',
    replayStore,
    env: envAllOn,
    nowMs,
  });
  assert.equal(fsValid.valid, true);
  assert.equal(fsValid.code, 'MODE_A_REDIRECT_ONLY');
  assert.equal(fsValid.directApprovalPermitted, false);
  assert.equal(fsValid.requiresEaagpSecPdp, true);

  const fsReplay = await verifyImSignedCallbackForModeARedirect({
    provider: 'feishu',
    timestamp: fsTsSec,
    nonce: 'fs-nonce-001',
    signature: fsSig,
    rawBody,
    signingSecret: fsSecret,
    approvalId: 'apr.sec-99',
    replayStore,
    env: envAllOn,
    nowMs,
  });
  assert.equal(fsReplay.valid, false);
  assert.equal(fsReplay.code, 'IM_CALLBACK_REPLAY_DETECTED');

  // 7) Kill-Switch active -> IM_PROVIDER_DISABLED
  const fsKilled = await verifyImSignedCallbackForModeARedirect({
    provider: 'feishu',
    timestamp: fsTsSec,
    nonce: 'fs-nonce-002',
    signature: signFeishuEnvelope(fsTsSec, 'fs-nonce-002', fsSecret, rawBody),
    rawBody,
    signingSecret: fsSecret,
    approvalId: 'apr.sec-99',
    replayStore,
    env: { ...envAllOn, IM_FEISHU_KILL_SWITCH: 'true' },
    nowMs,
  });
  assert.equal(fsKilled.valid, false);
  assert.equal(fsKilled.code, 'IM_PROVIDER_DISABLED');
});
