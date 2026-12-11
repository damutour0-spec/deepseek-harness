// P0-7 QA F-01 放行回归（task-71）：mock 守卫显式化 + adapterMode 可观测 + 认证/405 实际形态。
//
// 覆盖：
//   1) 生产 mock 守卫矩阵：默认 mock / 显式 mock / ERP_ALLOW_MOCK_IN_PRODUCTION=false|空 → 拒绝；
//      显式豁免 true → 允许且 mode/guardState 可查；非生产 mock 不受影响；
//   2) real 模式行为不变（不受 mock 守卫影响；仍要求 baseUrl + SecretRef）；
//   3) 只读端点 `GET /api/v1/integrations/erp/adapter-status`：认证、字段、失败状态；
//      不返回 baseUrl/host/SecretRef/凭证；
//   4) 守卫拒绝时 MCP 首次调用 503 + `ERP_MOCK_FORBIDDEN_IN_PRODUCTION`（runtime 懒构造、治理面不崩）；
//   5) 生产装配认证优先：GET/DELETE 无 token → 401；有有效身份 → 405 + `allow: POST`。
//
// 真实性边界：mock/fixture + 假 DB（stub pool）；不连真实 ERP/Postgres；生产部署 NOT RUN。
import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import {
  createErpAdapter,
  ERP_ADAPTER_STATUS_HTTP_PATH,
  ERP_ERROR_CODES,
  ERP_MCP_HTTP_PATH,
  registerErpMcpRoutes,
  resolveErpAdapterMode,
} from '../src/integrations/erp-index.ts';
import { issueToken } from '../src/auth-tokens.ts';

const isMockForbidden = (error) => error?.code === ERP_ERROR_CODES.MOCK_FORBIDDEN_IN_PRODUCTION;

/** 带认证注入的测试 app（只注册 ERP 路由，不加载完整治理面）。 */
function buildRouteApp(env, { auth } = {}) {
  const app = Fastify({ logger: false });
  const actor = auth === undefined
    ? { userId: 'u-ops', tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a', roles: ['admin'] }
    : auth;
  app.addHook('onRequest', async (req) => {
    if (actor) req.auth = actor;
  });
  const stubPool = {
    query: async () => ({ rows: [] }),
    connect: async () => { throw new Error('stub pool: status/tools-list must not need a DB connection'); },
  };
  registerErpMcpRoutes(app, stubPool, { env });
  return app;
}

test('mock 守卫显式化：生产未豁免 → 拒绝（默认/显式 mock）；显式豁免 → 允许且 mode 可查', () => {
  // 1) 默认 mock（未设置 ERP_ADAPTER_MODE）+ production → 拒绝。
  assert.throws(() => createErpAdapter({ env: {}, nodeEnv: 'production' }), isMockForbidden);
  // 2) 显式 mock + production、无豁免 → 同样拒绝（显式选择 mock ≠ 允许生产 mock）。
  assert.throws(() => createErpAdapter({ env: { ERP_ADAPTER_MODE: 'mock' }, nodeEnv: 'production' }), isMockForbidden);
  // 3) 生产标记来自 env.NODE_ENV（不传 nodeEnv 覆盖）→ 拒绝。
  assert.throws(
    () => createErpAdapter({ env: { NODE_ENV: 'production', ERP_ADAPTER_MODE: 'mock' } }),
    isMockForbidden,
  );
  // 4) 既有生产标记 DEPLOYMENT_ENV=production 也 fail-closed（防止再次“忘记设 NODE_ENV”）。
  assert.throws(() => createErpAdapter({ env: { DEPLOYMENT_ENV: 'production' } }), isMockForbidden);
  // 5) 豁免只认真值：false / 空串 / 其它拼写 → 拒绝。
  for (const value of ['false', '', 'no', '0']) {
    assert.throws(
      () => createErpAdapter({ env: { ERP_ALLOW_MOCK_IN_PRODUCTION: value }, nodeEnv: 'production' }),
      isMockForbidden,
      `ERP_ALLOW_MOCK_IN_PRODUCTION=${JSON.stringify(value)} must not allow mock in production`,
    );
  }
  // 6) 显式豁免 → 允许；mode/configView 可查。
  for (const env of [
    { ERP_ALLOW_MOCK_IN_PRODUCTION: 'true' },
    { ERP_ADAPTER_MODE: 'mock', ERP_ALLOW_MOCK_IN_PRODUCTION: 'true' },
    { NODE_ENV: 'production', ERP_ADAPTER_MODE: 'mock', ERP_ALLOW_MOCK_IN_PRODUCTION: '1' },
  ]) {
    const adapter = createErpAdapter({ env, nodeEnv: 'production' });
    assert.equal(adapter.mode, 'mock', JSON.stringify(env));
    assert.equal(adapter.configView.mode, 'mock', JSON.stringify(env));
    assert.equal(adapter.source, 'mock:fixtures');
    const status = resolveErpAdapterMode({ ...env, NODE_ENV: 'production' });
    assert.equal(status.adapterMode, 'mock');
    assert.equal(status.mockAllowed, true);
    assert.equal(status.guardState, 'mock_exception');
    assert.equal(status.production, true);
  }
  // 7) 非生产 mock 不受守卫影响（开发/测试默认 mock 仍可用）。
  const dev = createErpAdapter({ env: {}, nodeEnv: 'test' });
  assert.equal(dev.mode, 'mock');
  const devStatus = resolveErpAdapterMode({ NODE_ENV: 'test' });
  assert.equal(devStatus.production, false);
  assert.equal(devStatus.mockAllowed, true);
  assert.equal(devStatus.guardState, 'mock_allowed');
});

test('模式解析：显式 ERP_ADAPTER_MODE 优先、modeSource/productionSource/guardState 稳定', () => {
  const defaultProd = resolveErpAdapterMode({ NODE_ENV: 'production' });
  assert.deepEqual(
    {
      adapterMode: defaultProd.adapterMode,
      modeSource: defaultProd.modeSource,
      production: defaultProd.production,
      productionSource: defaultProd.productionSource,
      mockAllowed: defaultProd.mockAllowed,
      guardState: defaultProd.guardState,
    },
    {
      adapterMode: 'mock',
      modeSource: 'default',
      production: true,
      productionSource: 'NODE_ENV',
      mockAllowed: false,
      guardState: 'mock_forbidden',
    },
  );

  const explicitMock = resolveErpAdapterMode({ NODE_ENV: 'production', ERP_ADAPTER_MODE: 'mock' });
  assert.equal(explicitMock.modeSource, 'explicit');
  assert.equal(explicitMock.guardState, 'mock_forbidden');

  const exception = resolveErpAdapterMode({
    NODE_ENV: 'production', ERP_ADAPTER_MODE: 'mock', ERP_ALLOW_MOCK_IN_PRODUCTION: 'true',
  });
  assert.equal(exception.modeSource, 'explicit');
  assert.equal(exception.mockAllowed, true);
  assert.equal(exception.guardState, 'mock_exception');

  const real = resolveErpAdapterMode({ NODE_ENV: 'production', ERP_ADAPTER_MODE: 'real' });
  assert.equal(real.adapterMode, 'real');
  assert.equal(real.modeSource, 'explicit');
  assert.equal(real.mockAllowed, true);
  assert.equal(real.guardState, 'real');

  const deployment = resolveErpAdapterMode({ DEPLOYMENT_ENV: 'production' });
  assert.equal(deployment.production, true);
  assert.equal(deployment.productionSource, 'DEPLOYMENT_ENV');
  assert.equal(deployment.guardState, 'mock_forbidden');

  // 拼写错误不静默变 real/mock。
  assert.throws(
    () => resolveErpAdapterMode({ ERP_ADAPTER_MODE: 'reel' }),
    (error) => error.code === ERP_ERROR_CODES.CONFIG_INVALID,
  );
});

test('real 模式行为不变：生产下无需 mock 豁免；仍要求 baseUrl + SecretRef', () => {
  // 用 settings 注入 real（与既有 real 测试同形态；env 注入的 apikey auth 由 load 期校验处理，不在本卡范围）。
  const adapter = createErpAdapter({
    env: { NODE_ENV: 'production' },
    settings: {
      mode: 'real',
      baseUrl: 'https://erp.internal.example',
      auth: { type: 'apiKey', apiKey: { scheme: 'env', name: 'ERP_API_KEY' }, apiKeyHeader: 'x-api-key' },
    },
  });
  assert.equal(adapter.mode, 'real');
  assert.equal(adapter.configView.mode, 'real');
  assert.equal(adapter.configView.apiKeyRef, 'env:ERP_API_KEY');
  // real 模式的配置校验保持原语义。
  assert.throws(
    () => createErpAdapter({ env: { NODE_ENV: 'production', ERP_ADAPTER_MODE: 'real' } }),
    (error) => error.code === ERP_ERROR_CODES.CONFIG_INVALID && /ERP_BASE_URL/.test(error.message),
  );
  // settings 覆盖为 real 时不被 mock 守卫误伤（守卫只看 settings.mode）。
  const overridden = createErpAdapter({
    env: { NODE_ENV: 'production' },
    settings: {
      mode: 'real',
      baseUrl: 'https://erp.internal.example',
      auth: { type: 'apiKey', apiKey: { scheme: 'env', name: 'ERP_API_KEY' }, apiKeyHeader: 'x-api-key' },
    },
  });
  assert.equal(overridden.mode, 'real');
});

test('adapter-status 端点：认证 + 字段 + 不泄露 URL/SecretRef；豁免/未豁免均可查', async () => {
  const exceptionEnv = {
    NODE_ENV: 'production',
    ERP_ADAPTER_MODE: 'mock',
    ERP_ALLOW_MOCK_IN_PRODUCTION: 'true',
    ERP_BASE_URL: 'https://erp.internal.example',
    ERP_AUTH_TYPE: 'apikey',
    ERP_API_KEY_SECRET: 'env:ERP_API_KEY',
  };
  const anonymousApp = buildRouteApp(exceptionEnv, { auth: null });
  await anonymousApp.ready();
  try {
    const anonymous = await anonymousApp.inject({ method: 'GET', url: ERP_ADAPTER_STATUS_HTTP_PATH });
    assert.equal(anonymous.statusCode, 401);
    assert.deepEqual(JSON.parse(anonymous.body), { error: 'unauthorized' });
  } finally {
    await anonymousApp.close();
  }

  const app = buildRouteApp(exceptionEnv);
  await app.ready();
  try {
    const response = await app.inject({ method: 'GET', url: ERP_ADAPTER_STATUS_HTTP_PATH });
    assert.equal(response.statusCode, 200);
    const body = JSON.parse(response.body);
    assert.equal(body.adapterMode, 'mock');
    assert.equal(body.modeSource, 'explicit');
    assert.equal(body.mockAllowed, true);
    assert.equal(body.guardState, 'mock_exception');
    assert.equal(body.production, true);
    assert.equal(body.productionSource, 'NODE_ENV');
    assert.equal(body.allowMockInProduction, true);
    assert.equal(body.runtime, 'not_initialized');
    assert.equal(body.configError, null);
    // 不泄露 URL/host/SecretRef/凭证。
    for (const needle of ['erp.internal.example', 'https://', 'env:ERP_API_KEY', 'ERP_API_KEY', 'apiKey']) {
      assert.equal(response.body.includes(needle), false, `adapter-status must not expose ${needle}: ${response.body}`);
    }
  } finally {
    await app.close();
  }

  // 未豁免的生产 mock：端点如实显示 forbidden，MCP 首次调用 503（懒构造，不影响治理面启动）。
  const forbiddenApp = buildRouteApp({ NODE_ENV: 'production', ERP_ADAPTER_MODE: 'mock' });
  await forbiddenApp.ready();
  try {
    const status = await forbiddenApp.inject({ method: 'GET', url: ERP_ADAPTER_STATUS_HTTP_PATH });
    assert.equal(status.statusCode, 200);
    const statusBody = JSON.parse(status.body);
    assert.equal(statusBody.adapterMode, 'mock');
    assert.equal(statusBody.mockAllowed, false);
    assert.equal(statusBody.guardState, 'mock_forbidden');

    const call = await forbiddenApp.inject({
      method: 'POST',
      url: ERP_MCP_HTTP_PATH,
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    });
    assert.equal(call.statusCode, 503, call.body);
    const callBody = JSON.parse(call.body);
    assert.equal(callBody.error.code, -32002);
    assert.equal(callBody.error.data.code, ERP_ERROR_CODES.MOCK_FORBIDDEN_IN_PRODUCTION);

    const after = await forbiddenApp.inject({ method: 'GET', url: ERP_ADAPTER_STATUS_HTTP_PATH });
    assert.equal(JSON.parse(after.body).runtime, 'failed');
  } finally {
    await forbiddenApp.close();
  }

  // 显式豁免：同一 MCP 端点可用，且端点显示 runtime=initialized。
  const allowedApp = buildRouteApp({
    NODE_ENV: 'production', ERP_ADAPTER_MODE: 'mock', ERP_ALLOW_MOCK_IN_PRODUCTION: 'true',
  });
  await allowedApp.ready();
  try {
    const listed = await allowedApp.inject({
      method: 'POST',
      url: ERP_MCP_HTTP_PATH,
      payload: { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    });
    assert.equal(listed.statusCode, 200, listed.body);
    assert.equal(JSON.parse(listed.body).result.tools.length, 5);
    const status = await allowedApp.inject({ method: 'GET', url: ERP_ADAPTER_STATUS_HTTP_PATH });
    const body = JSON.parse(status.body);
    assert.equal(body.runtime, 'initialized');
    assert.equal(body.adapterMode, 'mock');
    assert.equal(body.mockAllowed, true);
    assert.equal(body.guardState, 'mock_exception');
  } finally {
    await allowedApp.close();
  }
});

test('生产装配：GET/DELETE 无 token 401（认证先于路由）；有有效身份 405 + allow: POST；status 需认证', async () => {
  const saved = {
    JWT_SECRET: process.env.JWT_SECRET,
    AUTH_DISABLED: process.env.AUTH_DISABLED,
    NODE_ENV: process.env.NODE_ENV,
  };
  process.env.JWT_SECRET = 'task71-qa-test-secret-0123456789abcdef';
  delete process.env.AUTH_DISABLED;
  delete process.env.NODE_ENV;

  const { buildGovernanceApp } = await import('../src/index.ts');
  const stubPool = {
    query: async (text) => {
      if (/FROM users WHERE id/.test(String(text))) return { rows: [{ status: 'active' }] };
      if (/FROM user_tenants/.test(String(text))) return { rows: [{ tenant_id: 'tenant-a', is_default: true }] };
      if (/FROM role_assignment/.test(String(text))) return { rows: [{ role: 'admin' }] };
      return { rows: [] };
    },
    connect: async () => { throw new Error('stub pool: no DB connections in this test'); },
  };
  const app = buildGovernanceApp(stubPool, Fastify({ logger: false }));
  await app.ready();
  try {
    // 无 token：全局 onRequest 在路由之前 401（不是 405，也不是 JSON-RPC -32001）。
    for (const method of ['GET', 'DELETE']) {
      const response = await app.inject({ method, url: ERP_MCP_HTTP_PATH });
      assert.equal(response.statusCode, 401, `${method} without token`);
      assert.deepEqual(JSON.parse(response.body), { error: 'unauthorized' });
    }
    const statusAnonymous = await app.inject({ method: 'GET', url: ERP_ADAPTER_STATUS_HTTP_PATH });
    assert.equal(statusAnonymous.statusCode, 401);

    // 有有效身份：GET/DELETE → 405 + allow: POST（不提供 SSE）。
    const token = issueToken('00002018');
    for (const method of ['GET', 'DELETE']) {
      const response = await app.inject({
        method,
        url: ERP_MCP_HTTP_PATH,
        headers: { authorization: `Bearer ${token}` },
      });
      assert.equal(response.statusCode, 405, `${method} with token: ${response.body}`);
      assert.equal(response.headers.allow, 'POST');
    }
    const status = await app.inject({
      method: 'GET',
      url: ERP_ADAPTER_STATUS_HTTP_PATH,
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(status.statusCode, 200, status.body);
    const body = JSON.parse(status.body);
    assert.equal(body.adapterMode, 'mock'); // 测试进程非 production（NODE_ENV 未设）
    assert.equal(body.guardState, 'mock_allowed');
    assert.equal(body.runtime, 'not_initialized');
  } finally {
    await app.close();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
