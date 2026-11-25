// P0-7 / task-74：API Key 认证 env 配置回归。
//
// 背景（task-71 实测复现）：`ERP_AUTH_TYPE=apikey` 经 env 提供 header 名时，默认 `x-api-key`
// 被 `assertNoPlaintextCredentialField` 当作明文凭证 → `erpConfig.auth.apiKeyHeader must be a SecretRef`。
// `apiKeyHeader` 是请求头**名**，不是密钥；真正的 key 仍必须走 `ERP_API_KEY_SECRET`（SecretRef）。
//
// 覆盖：
//   1) apikey + env 默认/自定义/空 header → 配置通过，配置视图不泄露 key；
//   2) 端到端（fake fetch，不访问网络）：请求头名正确、值来自 SecretRef、错误/视图不含 key；
//   3) 真实 key 明文（ERP_API_KEY / 非 SecretRef 的 ERP_API_KEY_SECRET）→ CONFIG_INVALID；
//   4) header 名写成 SecretRef / 非法 token → CONFIG_INVALID（header 名不是凭证）；
//   5) basic/oauth2 行为不变（通过路径 + 缺参 + 明文拒绝）。
//
// 真实性边界：全部使用 fake fetch；**真实 ERP 联调 NOT RUN**。
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createErpAdapter,
  ERP_ERROR_CODES,
} from '../src/integrations/erp-index.ts';
import { erpConfigView, loadErpEnvSettings } from '../src/integrations/erp-config.ts';
import { assertNoPlaintextCredentialField, createEnvSecretResolver } from '../src/integrations/erp-secret.ts';
import { createFakeFetch, httpResponse } from './fixtures/erp-pdp.mjs';

const ACTOR = { subjectId: 'u-task74', kind: 'human', tenantId: 'tenant-a', roles: ['kitting-operator'] };
const TOKEN = 'task74-upstream-apikey-value';
const SECRET_ENV_NAME = 'ERP_UPSTREAM_API_KEY_VALUE';
const WORK_ORDER_ROW = {
  sfb01: 'WO-TASK74-001', sfb02: '1', sfb04: '2', sfb05: 'FG-74', sfb07: 'A', sfb08: 10,
  sfb13: '2026-12-01', sfb22: 'SO-74', sfb221: '1', sfb23: 'Y', sfb102: 'L1', sfbacti: 'Y',
};

/** apikey real 环境；值变量故意不叫 ERP_API_KEY（该名字被明文凭证校验保留）。 */
function apikeyEnv(extra = {}) {
  return {
    ERP_ADAPTER_MODE: 'real',
    ERP_BASE_URL: 'https://erp.task74.invalid',
    ERP_AUTH_TYPE: 'apikey',
    ERP_API_KEY_SECRET: `env:${SECRET_ENV_NAME}`,
    ...extra,
  };
}

function isConfigInvalid(error) {
  return error?.code === ERP_ERROR_CODES.CONFIG_INVALID;
}

test('apikey + env header：默认/自定义/空字符串 → 配置通过，header 名不是 SecretRef', () => {
  // 默认 header（未设置 ERP_API_KEY_HEADER）——task-71 失败点。
  const defaults = loadErpEnvSettings(apikeyEnv());
  assert.deepEqual(defaults.auth, {
    type: 'apiKey',
    apiKey: { scheme: 'env', name: SECRET_ENV_NAME },
    apiKeyHeader: 'x-api-key',
  });

  // 自定义 header（大小写保留在配置中，发送时由 transport 规范化）。
  const custom = loadErpEnvSettings(apikeyEnv({ ERP_API_KEY_HEADER: 'X-ERP-Api-Key' }));
  assert.equal(custom.auth.apiKeyHeader, 'X-ERP-Api-Key');
  assert.deepEqual(custom.auth.apiKey, { scheme: 'env', name: SECRET_ENV_NAME });

  // 空/空白 → 回落默认；mock 模式下 auth 解析同样不受影响。
  const empty = loadErpEnvSettings({ ERP_AUTH_TYPE: 'apikey', ERP_API_KEY_SECRET: 'env:ERP_KEY', ERP_API_KEY_HEADER: '   ' });
  assert.equal(empty.auth.apiKeyHeader, 'x-api-key');
  assert.equal(empty.mode, 'mock');
  assert.equal(loadErpEnvSettings({ ERP_AUTH_TYPE: 'apikey', ERP_API_KEY_SECRET: 'env:ERP_KEY' }).auth.apiKeyHeader, 'x-api-key');

  // 配置视图只有引用名，没有密钥值（值本来也不在 settings 中）。
  const view = erpConfigView(defaults);
  assert.equal(view.authType, 'apiKey');
  assert.equal(view.apiKeyRef, `env:${SECRET_ENV_NAME}`);
  assert.equal(JSON.stringify(view).includes(TOKEN), false);
});

test('apikey 端到端（fake fetch）：默认 header x-api-key 携带 SecretRef 解析值；视图不泄露 key', async () => {
  let capturedHeaders = null;
  const fetchImpl = createFakeFetch(({ headers }) => {
    capturedHeaders = headers;
    return httpResponse(200, { data: WORK_ORDER_ROW });
  });
  const env = apikeyEnv();
  const adapter = createErpAdapter({
    env,
    secretResolver: createEnvSecretResolver({ [SECRET_ENV_NAME]: TOKEN }),
    fetchImpl,
    nodeEnv: 'test',
    settings: { timeoutMs: 500, retry: { maxRetries: 0, baseDelayMs: 1 } },
  });

  assert.equal(adapter.mode, 'real');
  const result = await adapter.callTool('erp.query_work_order', { workOrderNo: 'WO-TASK74-001' }, { actor: ACTOR });
  assert.equal(result.isError, false, JSON.stringify(result.structuredContent));
  assert.equal(capturedHeaders['x-api-key'], TOKEN);
  assert.equal(JSON.stringify(capturedHeaders).includes('env:'), false);

  const configView = JSON.stringify(adapter.configView);
  assert.equal(configView.includes(TOKEN), false, `configView must not leak the key: ${configView}`);
  assert.equal(adapter.configView.apiKeyRef, `env:${SECRET_ENV_NAME}`);
  assert.equal(JSON.stringify(result.structuredContent).includes(TOKEN), false);
});

test('apikey 端到端（fake fetch）：自定义 header 名生效，仍不泄露 key', async () => {
  let capturedHeaders = null;
  const fetchImpl = createFakeFetch(({ headers }) => {
    capturedHeaders = headers;
    return httpResponse(200, { data: WORK_ORDER_ROW });
  });
  const adapter = createErpAdapter({
    env: apikeyEnv({ ERP_API_KEY_HEADER: 'X-ERP-Api-Key' }),
    secretResolver: createEnvSecretResolver({ [SECRET_ENV_NAME]: TOKEN }),
    fetchImpl,
    nodeEnv: 'test',
    settings: { timeoutMs: 500, retry: { maxRetries: 0, baseDelayMs: 1 } },
  });

  const result = await adapter.callTool('erp.query_work_order', { workOrderNo: 'WO-TASK74-001' }, { actor: ACTOR });
  assert.equal(result.isError, false, JSON.stringify(result.structuredContent));
  // transport 按 HTTP 头名规范小写发送。
  assert.equal(capturedHeaders['x-erp-api-key'], TOKEN);
  assert.equal(JSON.stringify(adapter.configView).includes(TOKEN), false);
});

test('真实 key 明文仍拒绝：ERP_API_KEY 明文 / ERP_API_KEY_SECRET 非 SecretRef', () => {
  // 1) ERP_API_KEY 直接出现（即使同时给了 SecretRef）→ 拒绝，提示改用 SecretRef 变量。
  assert.throws(
    () => loadErpEnvSettings(apikeyEnv({ ERP_API_KEY: TOKEN })),
    (error) => isConfigInvalid(error) && /plaintext ERP credentials/.test(error.message) && /ERP_API_KEY/.test(error.message),
  );
  // 2) ERP_API_KEY_SECRET 写成真实 key（不是 env:/file: Ref）→ 拒绝。
  assert.throws(
    () => loadErpEnvSettings({ ERP_AUTH_TYPE: 'apikey', ERP_API_KEY_SECRET: TOKEN }),
    (error) => isConfigInvalid(error) && /ERP_API_KEY_SECRET/.test(error.message) && /SecretRef/.test(error.message),
  );
  // 3) 即使 header 合法，明文 key 也绝不因为 header 放行而漏过。
  assert.throws(
    () => createErpAdapter({ env: apikeyEnv({ ERP_API_KEY: TOKEN, ERP_API_KEY_HEADER: 'x-api-key' }) }),
    (error) => isConfigInvalid(error) && /plaintext ERP credentials/.test(error.message),
  );
  // 4) 错误文本不回显密钥值。
  try {
    loadErpEnvSettings({ ERP_AUTH_TYPE: 'apikey', ERP_API_KEY_SECRET: TOKEN });
  } catch (error) {
    assert.equal(String(error.message).includes(TOKEN), false);
  }
});

test('header 名本身按普通字符串校验：写成 SecretRef 或非法 token → CONFIG_INVALID', () => {
  // 旧 runbook 的错误绕过方式（把 header 写成 env:...）必须 fail-closed，而不是发出错误头名。
  assert.throws(
    () => loadErpEnvSettings(apikeyEnv({ ERP_API_KEY_HEADER: `env:${SECRET_ENV_NAME}` })),
    (error) => isConfigInvalid(error) && /ERP_API_KEY_HEADER/.test(error.message) && /header name/.test(error.message),
  );
  for (const header of ['bad header', 'x-api-key\r\nx-injected', 'api key']) {
    assert.throws(
      () => loadErpEnvSettings(apikeyEnv({ ERP_API_KEY_HEADER: header })),
      (error) => isConfigInvalid(error) && /ERP_API_KEY_HEADER/.test(error.message),
      `header name ${JSON.stringify(header)} must be rejected`,
    );
  }
});

test('明文凭证守卫单元：apiKeyHeader 放行，apiKey/password/token 仍必须 SecretRef', () => {
  assert.doesNotThrow(() => assertNoPlaintextCredentialField(
    { auth: { type: 'apiKey', apiKeyHeader: 'x-api-key', apiKey: { scheme: 'env', name: 'K' } } },
    'erpConfig',
  ));
  assert.doesNotThrow(() => assertNoPlaintextCredentialField({ auth: { api_key_header: 'X-Custom-Key' } }, 'erpConfig'));

  for (const [field, value] of [
    ['apiKey', TOKEN],
    ['password', TOKEN],
    ['token', TOKEN],
    ['clientSecret', TOKEN],
  ]) {
    assert.throws(
      () => assertNoPlaintextCredentialField({ auth: { apiKeyHeader: 'x-api-key', [field]: value } }, 'erpConfig'),
      (error) => isConfigInvalid(error) && error.message.includes(`auth.${field}`),
      `${field} plaintext must be rejected`,
    );
  }
});

test('basic / oauth2 回归：SecretRef 通过；缺参/明文照旧拒绝', () => {
  const basic = loadErpEnvSettings({
    ERP_AUTH_TYPE: 'basic',
    ERP_BASIC_USERNAME: ' svc-erp ',
    ERP_BASIC_PASSWORD_SECRET: 'env:ERP_BASIC_PASSWORD',
  });
  assert.deepEqual(basic.auth, {
    type: 'basic',
    username: 'svc-erp',
    password: { scheme: 'env', name: 'ERP_BASIC_PASSWORD' },
  });

  const oauth = loadErpEnvSettings({
    ERP_AUTH_TYPE: 'oauth2',
    ERP_OAUTH_TOKEN_SECRET: 'file:/run/secrets/erp-oauth-token',
  });
  assert.deepEqual(oauth.auth, { type: 'oauth2', token: { scheme: 'file', name: '/run/secrets/erp-oauth-token' } });

  // 缺参语义不变。
  assert.throws(
    () => loadErpEnvSettings({ ERP_AUTH_TYPE: 'basic', ERP_BASIC_PASSWORD_SECRET: 'env:ERP_BASIC_PASSWORD' }),
    (error) => isConfigInvalid(error) && /ERP_BASIC_USERNAME/.test(error.message),
  );
  assert.throws(
    () => loadErpEnvSettings({ ERP_AUTH_TYPE: 'basic', ERP_BASIC_USERNAME: 'svc-erp' }),
    (error) => isConfigInvalid(error) && /ERP_BASIC_PASSWORD_SECRET/.test(error.message),
  );
  assert.throws(
    () => loadErpEnvSettings({ ERP_AUTH_TYPE: 'oauth2' }),
    (error) => isConfigInvalid(error) && /ERP_OAUTH_TOKEN_SECRET/.test(error.message),
  );

  // 明文凭证变量语义不变（basic / oauth2）。
  assert.throws(
    () => loadErpEnvSettings({ ERP_AUTH_TYPE: 'basic', ERP_BASIC_USERNAME: 'svc-erp', ERP_PASSWORD: TOKEN }),
    (error) => isConfigInvalid(error) && /plaintext ERP credentials/.test(error.message) && /ERP_PASSWORD/.test(error.message),
  );
  assert.throws(
    () => loadErpEnvSettings({ ERP_AUTH_TYPE: 'oauth2', ERP_OAUTH_TOKEN: TOKEN }),
    (error) => isConfigInvalid(error) && /plaintext ERP credentials/.test(error.message) && /ERP_OAUTH_TOKEN/.test(error.message),
  );

  // 不支持的 auth type 语义不变。
  assert.throws(
    () => loadErpEnvSettings({ ERP_AUTH_TYPE: 'cookie' }),
    (error) => isConfigInvalid(error) && /ERP_AUTH_TYPE/.test(error.message),
  );
});
