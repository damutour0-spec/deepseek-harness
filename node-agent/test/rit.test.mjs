// P1-19：节点 RIT 客户端单测（取 token / 缓存 / 续期 / 过期重取 / 失败退避 / scope 过滤 / 无 token 日志）。
//
// 全部使用注入的 `fetchToken` 与假时钟，不访问网络；token 为测试夹具（非生产凭据）。
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  RIT_ALLOWED_SCOPES,
  RIT_TOKEN_ENV_TARGETS,
  createRitProvider,
  createRitTokenFetcher,
  defaultRitScopes,
  describeRitError,
  describeRitState,
  isRitLegacyFallbackEnabled,
  isRuntimeIdentityEnabled,
  normalizeRitScopes,
  resolveRitConfig,
  ritAuthorizationHeader,
  ritSpawnEnv,
  ritTokenOf,
} from '../rit.mjs';
import { ERP_MCP_TOKEN_ENV } from '../erp-mcp.mjs';
import { QMS_MCP_TOKEN_ENV } from '../qms-mcp.mjs';
import { DSH_MCP_GATEWAY_TOKEN_ENV } from '../gateway-token.mjs';

// compact JWS 形状的测试 token（三段 base64url）；不同 label 生成不同 token。
const makeToken = (label = 'a') => {
  const payload = Buffer.from(`node-rit-fixture-${label}`, 'utf8').toString('base64url');
  return `eyJhbGciOiJFZERTQSJ9.${payload}.c2lnbmF0dXJl`;
};
const TOKEN_A = makeToken('a');
const TOKEN_B = makeToken('b');

const BASE_ENV = () => ({
  RUNTIME_IDENTITY_ENABLED: 'true',
  NODE_ID: 'node-rit-01',
  SESSION_RESOURCE_ID: 'dshres.tenant-a.node-rit-01.dsh-01',
  RIT_SCOPES: 'erp.tool.invoke,qms.tool.invoke',
  RIT_TTL_SECONDS: '300',
});

/** 假签发端点：按顺序返回 token/Error；记录调用参数（不访问网络）。 */
function createProvider({ items, nowRef, configEnv = BASE_ENV(), scope }) {
  const calls = [];
  let index = 0;
  const fetchToken = async (input) => {
    calls.push(input);
    const next = items[Math.min(index, items.length - 1)];
    index += 1;
    if (next instanceof Error) throw next;
    const expiresAt = Number.isFinite(next.expiresAtMs)
      ? new Date(next.expiresAtMs).toISOString()
      : String(next.expiresAtMs);
    return {
      token: next.token,
      scope: next.scope ?? scope ?? [...input.scopes],
      expiresAt,
      issuedAt: new Date(nowRef.value).toISOString(),
    };
  };
  const config = resolveRitConfig(configEnv);
  const provider = createRitProvider({ config, fetchToken, now: () => nowRef.value });
  return { provider, calls, config };
}

test('P1-19：RUNTIME_IDENTITY_ENABLED 默认关闭；legacy 回退默认关闭', () => {
  assert.equal(isRuntimeIdentityEnabled({}), false);
  assert.equal(isRuntimeIdentityEnabled({ RUNTIME_IDENTITY_ENABLED: '1' }), true);
  assert.equal(isRuntimeIdentityEnabled({ RUNTIME_IDENTITY_ENABLED: 'TRUE' }), true);
  assert.equal(isRitLegacyFallbackEnabled({}), false);
  assert.equal(isRitLegacyFallbackEnabled({ RIT_LEGACY_FALLBACK: 'true' }), true);
});

test('P1-19：scope 规范化去重/过滤未知项（数组与逗号字符串）', () => {
  assert.deepEqual(normalizeRitScopes(['erp.tool.invoke', 'erp.tool.invoke', 'nope.scope']), {
    scopes: ['erp.tool.invoke'],
    rejected: ['nope.scope'],
  });
  assert.deepEqual(normalizeRitScopes(' qms.tool.invoke, knowledge.retrieve '), {
    scopes: ['qms.tool.invoke', 'knowledge.retrieve'],
    rejected: [],
  });
  assert.deepEqual(normalizeRitScopes(''), { scopes: [], rejected: [] });
  assert.deepEqual([...RIT_ALLOWED_SCOPES], [
    'erp.tool.invoke', 'qms.tool.invoke', 'knowledge.retrieve',
    'context.resolve', 'mkt.session.read', 'session.manifest.read',
  ]);
});

test('P1-19：默认 scope 按启用集成分派；都不启用时取最小低权 scope', () => {
  assert.deepEqual(defaultRitScopes({}), ['mkt.session.read']);
  assert.deepEqual(defaultRitScopes({ ERP_MCP_ENABLED: 'true' }), ['erp.tool.invoke']);
  assert.deepEqual(defaultRitScopes({ ERP_MCP_ENABLED: 'true', QMS_MCP_ENABLED: 'true' }), ['erp.tool.invoke', 'qms.tool.invoke']);
  assert.deepEqual(defaultRitScopes({ QMS_MCP_ENABLED: '1' }), ['qms.tool.invoke']);
});

test('P1-19：RIT 配置缺 nodeId/resourceId/scope 时 fail-closed（errors，不发起签发）', () => {
  const disabled = resolveRitConfig({});
  assert.equal(disabled.enabled, false);
  assert.deepEqual(disabled.errors, []);

  const missing = resolveRitConfig({ RUNTIME_IDENTITY_ENABLED: 'true' });
  assert.equal(missing.enabled, true);
  assert.equal(missing.errors.length, 2);
  assert.ok(missing.errors.some((line) => /nodeId/.test(line)));
  assert.ok(missing.errors.some((line) => /resourceId/.test(line)));

  const emptyScopes = resolveRitConfig({
    RUNTIME_IDENTITY_ENABLED: 'true',
    NODE_ID: 'n1',
    SESSION_RESOURCE_ID: 'dshres.n1',
    RIT_SCOPES: 'not.a.scope',
  });
  assert.ok(emptyScopes.errors.some((line) => /scope set is empty/.test(line)));
  assert.deepEqual(emptyScopes.rejectedScopes, ['not.a.scope']);

  const badTtl = resolveRitConfig({ ...BASE_ENV(), RIT_TTL_SECONDS: '7200' });
  assert.ok(badTtl.errors.some((line) => /RIT_TTL_SECONDS/.test(line)));
  assert.equal(badTtl.ttlSeconds, 300);
});

test('P1-19：续期窗口参数越界会 clamp，不会产生负值', () => {
  const config = resolveRitConfig({ ...BASE_ENV(), RIT_TTL_SECONDS: '60', RIT_REFRESH_BEFORE_SECONDS: '120' });
  assert.equal(config.ttlSeconds, 60);
  assert.equal(config.refreshBeforeSeconds, 59);
  assert.ok(config.warnings.some((line) => /clamped/.test(line)));
});

test('P1-19：首次获取 RIT（mTLS 端点入参）并缓存，未到期不重复请求', async () => {
  const nowRef = { value: 1_700_000_000_000 };
  const { provider, calls, config } = createProvider({
    items: [{ token: TOKEN_A, expiresAtMs: nowRef.value + 300_000 }],
    nowRef,
  });
  assert.equal(config.nodeId, 'node-rit-01');
  assert.equal(config.resourceId, 'dshres.tenant-a.node-rit-01.dsh-01');
  assert.equal(config.audience, 'eaagp-gateway');

  const first = await provider.getToken();
  assert.equal(first.ok, true);
  assert.equal(first.token, TOKEN_A);
  assert.deepEqual(first.scope, ['erp.tool.invoke', 'qms.tool.invoke']);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    nodeId: 'node-rit-01',
    resourceId: 'dshres.tenant-a.node-rit-01.dsh-01',
    scopes: ['erp.tool.invoke', 'qms.tool.invoke'],
    ttlSeconds: 300,
    audience: 'eaagp-gateway',
  });
  assert.equal(provider.status().phase, 'ready');
  assert.equal(JSON.stringify(provider.status()).includes(TOKEN_A), false, '状态摘要不含 token');

  const second = await provider.getToken();
  assert.equal(second.token, TOKEN_A);
  assert.equal(calls.length, 1, '缓存命中不重复签发');
});

test('P1-19：到期前（refresh window）自动续期', async () => {
  const nowRef = { value: 1_700_000_000_000 };
  const { provider, calls } = createProvider({
    items: [
      { token: TOKEN_A, expiresAtMs: nowRef.value + 300_000 },
      { token: TOKEN_B, expiresAtMs: nowRef.value + 600_000 },
    ],
    nowRef,
  });
  await provider.getToken();
  assert.equal(calls.length, 1);
  // 剩余 50s < refreshBefore 60s → 触发续期
  nowRef.value += 250_000;
  const renewed = await provider.getToken();
  assert.equal(renewed.ok, true);
  assert.equal(renewed.token, TOKEN_B);
  assert.equal(calls.length, 2);
});

test('P1-19：过期后强制重取；重取失败 → fail-closed（不返回过期 token）', async () => {
  const nowRef = { value: 1_700_000_000_000 };
  const failure = Object.assign(new Error('governance unavailable'), { code: 'ECONNREFUSED' });
  const { provider, calls } = createProvider({
    items: [{ token: TOKEN_A, expiresAtMs: nowRef.value + 300_000 }, failure],
    nowRef,
  });
  await provider.getToken();
  nowRef.value += 301_000; // token 已过期
  const expired = await provider.getToken();
  assert.equal(expired.ok, false);
  assert.equal(expired.failClosed, true);
  assert.match(expired.reason, /ECONNREFUSED/);
  assert.equal(calls.length, 2);
  assert.equal(provider.status().hasValidToken, false);
});

test('P1-19：刷新失败但 token 仍有效 → 继续用有效 token（degraded），不 fallback', async () => {
  const nowRef = { value: 1_700_000_000_000 };
  const failure = Object.assign(new Error('temporary'), { code: 'ECONNRESET' });
  const { provider, calls } = createProvider({
    items: [{ token: TOKEN_A, expiresAtMs: nowRef.value + 300_000 }, failure],
    nowRef,
  });
  await provider.getToken();
  nowRef.value += 250_000; // 剩余 50s，进入续期窗口
  const degraded = await provider.getToken();
  assert.equal(degraded.ok, true);
  assert.equal(degraded.token, TOKEN_A);
  assert.equal(degraded.degraded, true);
  assert.match(degraded.warning, /ECONNRESET/);
  assert.equal(calls.length, 2);
  // 退避期内再次调用不重复打签发端点
  const throttled = await provider.getToken();
  assert.equal(throttled.ok, true);
  assert.equal(throttled.degraded, true);
  assert.equal(calls.length, 2, 'backoff 内不重复请求');
  assert.equal(provider.status().phase, 'renewing');
});

test('P1-19：失败指数退避（上限封顶），退避结束后重试并恢复', async () => {
  const nowRef = { value: 1_700_000_000_000 };
  const failure = () => Object.assign(new Error('down'), { code: 'ECONNREFUSED' });
  const configEnv = { ...BASE_ENV(), RIT_FAILURE_BACKOFF_MS: '1000', RIT_FAILURE_BACKOFF_MAX_MS: '4000' };
  const { provider, calls } = createProvider({
    items: [failure(), failure(), failure(), { token: TOKEN_A, expiresAtMs: nowRef.value + 300_000 }],
    nowRef,
    configEnv,
  });
  const first = await provider.getToken();
  assert.equal(first.ok, false);
  assert.equal(provider.status().failures, 1);
  assert.ok(provider.status().retryAfterMs > 0 && provider.status().retryAfterMs <= 1000);

  // 退避内：无 token → 不再请求
  await provider.getToken();
  assert.equal(calls.length, 1);

  nowRef.value += 1001;
  const second = await provider.getToken();
  assert.equal(second.ok, false);
  assert.equal(calls.length, 2);
  assert.equal(provider.status().failures, 2);
  assert.ok(provider.status().retryAfterMs <= 2000, '第二次退避翻倍且封顶');

  nowRef.value += 2001;
  await provider.getToken();
  assert.equal(calls.length, 3);

  nowRef.value += 4001;
  const recovered = await provider.getToken();
  assert.equal(recovered.ok, true);
  assert.equal(recovered.token, TOKEN_A);
  assert.equal(provider.status().failures, 0);
  assert.equal(provider.status().retryAfterMs, 0);
});

test('P1-19：服务端返回未申请的 scope → 拒绝缓存（fail-closed）', async () => {
  const nowRef = { value: 1_700_000_000_000 };
  const { provider, calls } = createProvider({
    items: [{ token: TOKEN_A, expiresAtMs: nowRef.value + 300_000, scope: ['erp.tool.invoke', 'knowledge.retrieve'] }],
    nowRef,
  });
  const result = await provider.getToken();
  assert.equal(result.ok, false);
  assert.match(result.reason, /RIT_SCOPE_UNEXPECTED/);
  assert.equal(provider.status().hasToken, false);
  assert.equal(calls.length, 1);
});

test('P1-19：服务端返回子集 scope 被接受并规范化', async () => {
  const nowRef = { value: 1_700_000_000_000 };
  const { provider } = createProvider({
    items: [{ token: TOKEN_A, expiresAtMs: nowRef.value + 300_000, scope: ['qms.tool.invoke'] }],
    nowRef,
  });
  const result = await provider.getToken();
  assert.equal(result.ok, true);
  assert.deepEqual(result.scope, ['qms.tool.invoke']);
});

test('P1-19：服务端返回未登记/非法 scope → 协议漂移 fail-closed', async () => {
  const nowRef = { value: 1_700_000_000_000 };
  const { provider } = createProvider({
    items: [{ token: TOKEN_A, expiresAtMs: nowRef.value + 300_000, scope: ['erp.tool.invoke', 'admin.everything'] }],
    nowRef,
  });
  const result = await provider.getToken();
  assert.equal(result.ok, false);
  assert.match(result.reason, /RIT_SCOPE_INVALID/);
  assert.equal(provider.status().hasToken, false);
});

test('P1-19：非法 token 形状/缺失 expiresAt/已过期响应均拒绝', async () => {
  const nowRef = { value: 1_700_000_000_000 };
  const cases = [
    [{ token: 'not-a-jwt', expiresAtMs: nowRef.value + 60_000 }, /RIT_TOKEN_INVALID/],
    [{ token: TOKEN_A, expiresAtMs: NaN }, /RIT_EXPIRES_AT_INVALID/],
    [{ token: TOKEN_A, expiresAtMs: nowRef.value - 1000 }, /RIT_TOKEN_EXPIRED/],
  ];
  for (const [item, matcher] of cases) {
    const { provider } = createProvider({ items: [item], nowRef });
    const result = await provider.getToken();
    assert.equal(result.ok, false, JSON.stringify(item));
    assert.match(result.reason, matcher);
  }
});

test('P1-19：DSH spawn 要求最小剩余寿命；不足且刷新失败 → fail-closed', async () => {
  const nowRef = { value: 1_700_000_000_000 };
  const failure = Object.assign(new Error('down'), { code: 'ECONNREFUSED' });
  const { provider } = createProvider({
    items: [{ token: TOKEN_A, expiresAtMs: nowRef.value + 60_000 }],
    nowRef,
  });
  // 签发成功但剩余 60s < spawn 要求 120s → fail-closed（不把短命 token 注入子进程）
  const short = await provider.getToken({ minRemainingSeconds: 120 });
  assert.equal(short.ok, false);
  assert.match(short.reason, /below the required 120s/);

  // 已有有效 token 但剩余不足，刷新失败 → fail-closed
  const nowRef2 = { value: 1_700_000_000_000 };
  const second = createProvider({
    items: [{ token: TOKEN_A, expiresAtMs: nowRef2.value + 300_000 }, failure],
    nowRef: nowRef2,
  });
  await second.provider.getToken();
  nowRef2.value += 250_000; // 剩余 50s < 120s
  const tooShort = await second.provider.getToken({ minRemainingSeconds: 120 });
  assert.equal(tooShort.ok, false);
  assert.equal(tooShort.failClosed, true);
  // 普通调用仍可使用该有效 token（不用于 spawn）
  const normal = await second.provider.getToken();
  assert.equal(normal.ok, true);
  assert.equal(normal.token, TOKEN_A);
});

test('P1-19：spawn env / Authorization / 常量与集成模块一致，且无 token 时不伪造', () => {
  assert.deepEqual(RIT_TOKEN_ENV_TARGETS, [ERP_MCP_TOKEN_ENV, QMS_MCP_TOKEN_ENV, DSH_MCP_GATEWAY_TOKEN_ENV]);
  assert.deepEqual(ritSpawnEnv({ ok: true, token: TOKEN_A }), {
    ERP_MCP_TOKEN: TOKEN_A,
    QMS_MCP_TOKEN: TOKEN_A,
    DSH_MCP_GATEWAY_TOKEN: TOKEN_A,
  });
  assert.deepEqual(ritSpawnEnv({ ok: false, reason: 'down' }), {});
  assert.deepEqual(ritSpawnEnv(null), {});
  assert.equal(ritAuthorizationHeader({ ok: true, token: TOKEN_A }), `Bearer ${TOKEN_A}`);
  assert.equal(ritAuthorizationHeader({ ok: false }), null);
  assert.equal(ritAuthorizationHeader(TOKEN_B), `Bearer ${TOKEN_B}`);
  assert.equal(ritTokenOf({ token: ` ${TOKEN_A} ` }), TOKEN_A);
  assert.equal(ritTokenOf(null), '');
});

test('P1-19：日志/状态摘要绝不含 token（ready / degraded / disabled / misconfigured）', async () => {
  const nowRef = { value: 1_700_000_000_000 };
  const { provider } = createProvider({
    items: [{ token: TOKEN_A, expiresAtMs: nowRef.value + 300_000 }],
    nowRef,
  });
  await provider.getToken();
  const lines = [
    describeRitState(provider.status()),
    describeRitState({ enabled: false }),
    describeRitState({ enabled: true, phase: 'misconfigured', lastError: 'RIT_TTL_SECONDS invalid' }),
    describeRitState({ enabled: true, phase: 'degraded', hasValidToken: false, failures: 3, retryAfterMs: 5000, lastError: 'ECONNREFUSED' }),
  ];
  for (const line of lines) {
    assert.equal(line.includes(TOKEN_A), false, line);
    assert.equal(line.includes(TOKEN_B), false, line);
  }
  assert.match(lines[0], /RIT ready/);
  assert.match(lines[3], /fail-closed/);

  // 错误消息里的 compact JWS 片段被抹除
  const described = describeRitError(Object.assign(new Error(`upstream said ${TOKEN_A}`), { code: 'RIT_ENDPOINT_REJECTED', status: 403 }));
  assert.equal(described.includes(TOKEN_A), false);
  assert.match(described, /RIT_ENDPOINT_REJECTED \(HTTP 403\)/);
});

test('P1-19：createRitTokenFetcher 只提取错误码，不泄露响应体', async () => {
  const calls = [];
  const fetcher = createRitTokenFetcher({
    url: 'https://gov.example.com/api/v1/runtime/identity/token',
    request: async (url, init) => {
      calls.push({ url, init });
      return {
        ok: false,
        status: 403,
        text: async () => JSON.stringify({
          error: { code: 'RUNTIME_IDENTITY_SCOPE_DENIED', message: 'denied', details: { token: TOKEN_A } },
        }),
      };
    },
  });
  await assert.rejects(fetcher({
    nodeId: 'node-rit-01', resourceId: 'dshres.x', scopes: ['erp.tool.invoke'], ttlSeconds: 300, audience: 'eaagp-gateway',
  }), (error) => {
    assert.equal(error.code, 'RUNTIME_IDENTITY_SCOPE_DENIED');
    assert.equal(error.status, 403);
    assert.equal(JSON.stringify(error.message).includes(TOKEN_A), false);
    return true;
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://gov.example.com/api/v1/runtime/identity/token');
  const body = JSON.parse(calls[0].init.body);
  assert.deepEqual(body, {
    nodeId: 'node-rit-01',
    resourceId: 'dshres.x',
    requestedScope: ['erp.tool.invoke'],
    ttlSeconds: 300,
    audience: 'eaagp-gateway',
  });
  assert.equal(calls[0].init.headers.authorization, undefined);

  const invalidJson = createRitTokenFetcher({
    url: 'https://gov.example.com/token',
    request: async () => ({ ok: true, json: async () => { throw new Error('bad json'); } }),
  });
  await assert.rejects(
    invalidJson({ nodeId: 'n', resourceId: 'r', scopes: ['erp.tool.invoke'], ttlSeconds: 300, audience: 'a' }),
    (error) => error.code === 'RIT_RESPONSE_INVALID',
  );
});
