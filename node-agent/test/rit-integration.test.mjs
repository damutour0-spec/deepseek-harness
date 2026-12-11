// P1-19：RIT 与既有 token 槽位（gateway / ERP / QMS）的接线单测。
// 覆盖：RIT 优先、legacy 回退默认关闭、显式回退告警、无 RIT 时 fail-closed、patch 不含 token、
// 心跳 Authorization 头、DSH spawn env 三槽位。
import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DSH_MCP_GATEWAY_TOKEN_ENV,
  describeGatewayTokenState,
  gatewayTokenSpawnEnv,
  resolveGatewayToken,
} from '../gateway-token.mjs';
import {
  ERP_MCP_TOKEN_ENV,
  ERP_MCP_TOOL_NAMES,
  describeErpMcpRegistration,
  erpMcpPatchRows,
  probeErpMcpEndpoint,
  resolveErpMcpRegistration,
} from '../erp-mcp.mjs';
import {
  QMS_MCP_TOKEN_ENV,
  QMS_MCP_TOOL_NAMES,
  describeQmsMcpRegistration,
  probeQmsMcpEndpoint,
  qmsMcpPatchRows,
  resolveQmsMcpRegistration,
} from '../qms-mcp.mjs';
import { ritDshEnv, ritHeartbeatHeaders } from '../node-agent.mjs';

const BUNDLE_ROOT = fileURLToPath(new URL('../../bundles/', import.meta.url));
const RIT = 'eyJhbGciOiJFZERTQSJ9.bm9kZS1yaXQtZml4dHVyZQ.c2lnbmF0dXJl';
const LEGACY = 'legacy-super-secret-token-value';

const ritEnv = (extra = {}) => ({
  RUNTIME_IDENTITY_ENABLED: 'true',
  NODE_ID: 'node-rit-01',
  SESSION_RESOURCE_ID: 'dshres.tenant-a.node-rit-01.dsh-01',
  ERP_MCP_ENABLED: 'true',
  QMS_MCP_ENABLED: 'true',
  CONTROL_PLANE: 'http://localhost:3000',
  DEPLOYMENT_ENV: 'development',
  ...extra,
});

test('P1-19：gateway token 在 RIT 模式下优先使用 RIT（source=rit）', () => {
  const resolution = resolveGatewayToken(ritEnv(), { rit: { token: RIT } });
  assert.equal(resolution.token, RIT);
  assert.equal(resolution.source, 'rit');
  assert.equal(resolution.error, null);
  assert.deepEqual(gatewayTokenSpawnEnv(resolution), { [DSH_MCP_GATEWAY_TOKEN_ENV]: RIT });
  const line = describeGatewayTokenState(resolution);
  assert.match(line, /source=rit/);
  assert.equal(line.includes(RIT), false);
});

test('P1-19：RIT 模式拿不到 RIT → legacy 回退默认关闭（fail-closed）', () => {
  const env = ritEnv({ [DSH_MCP_GATEWAY_TOKEN_ENV]: LEGACY });
  const resolution = resolveGatewayToken(env, { rit: { token: null, reason: 'RIT_TTL_INVALID' } });
  assert.equal(resolution.token, null);
  assert.match(resolution.error, /RIT unavailable \(RIT_TTL_INVALID\)/);
  assert.match(resolution.error, /fallback is disabled/);
  assert.deepEqual(gatewayTokenSpawnEnv(resolution), {});
  assert.equal(describeGatewayTokenState(resolution).includes(LEGACY), false);
});

test('P1-19：显式 RIT_LEGACY_FALLBACK=true 才允许读 legacy gateway token', () => {
  const env = ritEnv({ [DSH_MCP_GATEWAY_TOKEN_ENV]: LEGACY, RIT_LEGACY_FALLBACK: 'true' });
  const resolution = resolveGatewayToken(env, { rit: { token: null, reason: 'unavailable' } });
  assert.equal(resolution.token, LEGACY);
  assert.equal(resolution.source, 'env');
});

test('P1-19：ERP MCP 在 RIT 模式使用 RIT，patch/摘要不含 token', async () => {
  const registration = resolveErpMcpRegistration(ritEnv(), { rit: { token: RIT } });
  assert.equal(registration.state, 'registered');
  assert.equal(registration.tokenSource, 'rit');
  assert.equal(registration.dshEnv[ERP_MCP_TOKEN_ENV], RIT);
  assert.equal(registration.row.config.serverName, 'erp');
  assert.equal(registration.row.config.headers.Authorization.__jsExpr, '`Bearer ${process.env.ERP_MCP_TOKEN}`');
  assert.equal(JSON.stringify(registration.row).includes(RIT), false);
  assert.equal(JSON.stringify(registration.scopeRow).includes(RIT), false);
  assert.equal(describeErpMcpRegistration(registration).includes(RIT), false);
  assert.match(describeErpMcpRegistration(registration), /tokenSource=rit/);
  assert.deepEqual(erpMcpPatchRows(registration).map((row) => row.id), ['erp-mcp-client', 'erp-mcp-tool-scope']);

  // 部署期探测可用显式 token（不依赖注册快照）
  const calls = [];
  const probe = await probeErpMcpEndpoint(registration, {
    token: RIT,
    fetchImpl: async (_url, init) => {
      calls.push(JSON.parse(init.body).method);
      return JSON.parse(init.body).method === 'initialize'
        ? { ok: true, status: 200, json: async () => ({ result: {} }) }
        : { ok: true, status: 200, json: async () => ({ result: { tools: ERP_MCP_TOOL_NAMES.map((name) => ({ name })) } }) };
    },
  });
  assert.deepEqual(calls, ['initialize', 'tools/list']);
  assert.equal(probe.ok, true);
  assert.equal(JSON.stringify(probe).includes(RIT), false);
});

test('P1-19：ERP MCP RIT 不可用且未开回退 → skipped（不生成行，fail-closed）', () => {
  const registration = resolveErpMcpRegistration(ritEnv(), { rit: { token: null, reason: 'ECONNREFUSED' } });
  assert.equal(registration.state, 'skipped');
  assert.match(registration.reason, /RIT unavailable \(ECONNREFUSED\)/);
  assert.match(registration.reason, /fallback is disabled/);
  assert.deepEqual(erpMcpPatchRows(registration), []);
});

test('P1-19：ERP MCP 显式回退 legacy token 时带 warning，仍注册', () => {
  const env = ritEnv({ ERP_MCP_TOKEN: LEGACY, RIT_LEGACY_FALLBACK: 'true' });
  const registration = resolveErpMcpRegistration(env, { rit: { token: null, reason: 'ECONNREFUSED' } });
  assert.equal(registration.state, 'registered');
  assert.equal(registration.tokenSource, 'env');
  assert.equal(registration.dshEnv[ERP_MCP_TOKEN_ENV], LEGACY);
  assert.ok(registration.warnings.some((line) => /RIT_LEGACY_FALLBACK=true/.test(line)));
  assert.equal(JSON.stringify(registration.row).includes(LEGACY), false);
});

test('P1-19：QMS MCP 在 RIT 模式使用同一 RIT（scope 由 RIT_SCOPES 决定）', async () => {
  const registration = resolveQmsMcpRegistration(ritEnv(), { rit: { token: RIT } });
  assert.equal(registration.state, 'registered');
  assert.equal(registration.tokenSource, 'rit');
  assert.equal(registration.dshEnv[QMS_MCP_TOKEN_ENV], RIT);
  assert.equal(JSON.stringify(registration.row).includes(RIT), false);
  assert.match(describeQmsMcpRegistration(registration), /tokenSource=rit/);

  const probe = await probeQmsMcpEndpoint(registration, {
    token: RIT,
    fetchImpl: async (_url, init) => (JSON.parse(init.body).method === 'initialize'
      ? { ok: true, status: 200, json: async () => ({ result: {} }) }
      : { ok: true, status: 200, json: async () => ({ result: { tools: QMS_MCP_TOOL_NAMES.map((name) => ({ name })) } }) }),
  });
  assert.equal(probe.ok, true);
  assert.equal(JSON.stringify(probe).includes(RIT), false);
});

test('P1-19：QMS MCP RIT 不可用且未开回退 → skipped', () => {
  const registration = resolveQmsMcpRegistration(ritEnv(), { rit: { token: null, reason: 'PENDING' } });
  assert.equal(registration.state, 'skipped');
  assert.match(registration.reason, /RIT unavailable \(PENDING\)/);
  assert.deepEqual(qmsMcpPatchRows(registration), []);
});

test('P1-19：心跳 Authorization 使用当前 RIT；不可用时不下发空 Bearer', async () => {
  const okProvider = {
    status: () => ({ enabled: true }),
    getToken: async () => ({ ok: true, token: RIT, expiresAt: new Date().toISOString() }),
  };
  assert.deepEqual(await ritHeartbeatHeaders(okProvider), { authorization: `Bearer ${RIT}` });

  const failedProvider = {
    status: () => ({ enabled: true }),
    getToken: async () => ({ ok: false, reason: 'ECONNREFUSED' }),
  };
  assert.deepEqual(await ritHeartbeatHeaders(failedProvider), {});

  const disabledProvider = {
    status: () => ({ enabled: false }),
    getToken: async () => { throw new Error('must not be called'); },
  };
  assert.deepEqual(await ritHeartbeatHeaders(disabledProvider), {});
});

test('P1-19：DSH spawn env 从当前 RIT 填 ERP/QMS/gateway 三槽位；取不到时不注入', async () => {
  const okProvider = {
    status: () => ({ enabled: true }),
    getToken: async (options) => {
      assert.equal(options.minRemainingSeconds, 120, 'spawn 要求最小剩余寿命');
      return { ok: true, token: RIT };
    },
  };
  assert.deepEqual(await ritDshEnv(okProvider), {
    ERP_MCP_TOKEN: RIT,
    QMS_MCP_TOKEN: RIT,
    DSH_MCP_GATEWAY_TOKEN: RIT,
  });

  const failedProvider = {
    status: () => ({ enabled: true }),
    getToken: async () => ({ ok: false, reason: 'expired' }),
  };
  assert.deepEqual(await ritDshEnv(failedProvider), {});

  const disabledProvider = {
    status: () => ({ enabled: false }),
    getToken: async () => { throw new Error('must not be called'); },
  };
  assert.deepEqual(await ritDshEnv(disabledProvider), {});
});

test('P1-19：runtimePatch 在 RIT 模式下追加 MCP 行，token 不落 patch', async () => {
  // 动态导入避免 node-agent.mjs 的模块级日志干扰断言。
  const { runtimePatch } = await import('../node-agent.mjs');
  const erpMcp = resolveErpMcpRegistration(ritEnv({ QMS_MCP_ENABLED: 'false' }), { rit: { token: RIT } });
  const document = runtimePatch({ patch: [{ id: 'preset-role', name: '@deepseek-ai/dsh-agent-preset', config: { plugins: [] } }] }, BUNDLE_ROOT, { erpMcp });
  const rows = document[0].insert;
  assert.ok(rows.some((row) => row.id === 'erp-mcp-client'));
  assert.ok(rows.some((row) => row.id === 'erp-mcp-tool-scope'));
  assert.equal(JSON.stringify(document).includes(RIT), false);
});
