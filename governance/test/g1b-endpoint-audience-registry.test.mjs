// G1-B：端点受众注册表（Endpoint Audience Registry）单元 / 漂移 / 规范化测试。
//
// 覆盖：
//   - 注册表内容：resolve → eaagp-runtime-resolve，gateway/ERP/QMS/心跳 → eaagp-gateway；
//   - 默认策略：未登记端点一律 eaagp-gateway（单值，不返回允许集；不自动接受所有已登记受众）；
//   - 路径规范化：前缀 / 尾斜杠 / 百分号编码 / query / 方法与大小写，全部落到默认 gateway；
//   - 启动期断言：注册表与真实路由声明缺失 / 多余 / 受众不一致 / 路由未注册 → 抛错（启动失败）；
//   - 声明校验：非法路径 / 非法受众 / 同端点双受众 / 同 id 双路径 → 抛错。
//
// 本文件不需要 Postgres；端到端（HTTP + RIT）用例在 p1-runtime-resolve / p1-7b-bearer-rit。
import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import {
  ENDPOINT_AUDIENCE_DEFAULT,
  RUNTIME_AUDIENCE_REGISTRY,
  assertEndpointAudienceRegistry,
  declareEndpointAudience,
  declaredEndpointAudiences,
  endpointAudienceKey,
  findEndpointAudience,
  normalizeEndpointPath,
  resetEndpointAudienceDeclarations,
  resolveEndpointAudience,
} from '../src/runtime-identity/audience-registry.ts';
import {
  RUNTIME_IDENTITY_AUDIENCES,
  RUNTIME_IDENTITY_GATEWAY_AUDIENCE,
  RUNTIME_IDENTITY_RESOLVE_AUDIENCE,
} from '../src/runtime-identity/claims.ts';
import { RUNTIME_RESOLVE_AUDIENCE, RUNTIME_RESOLVE_PATH } from '../src/delivery/runtime-resolve.ts';
import { GATEWAY_MCP_CHECK_PATH } from '../src/gateway.ts';
import { ERP_MCP_HTTP_PATH } from '../src/integrations/erp-mcp-http.ts';
import { QMS_MCP_HTTP_PATH } from '../src/integrations/qms-mcp-http.ts';
import { NODE_HEARTBEAT_PATH, RUNTIME_INSTANCE_HEARTBEAT_PATH } from '../src/fleet-v1.ts';

const RESOLVE = { method: 'POST', routeTemplate: RUNTIME_RESOLVE_PATH };

test('G1-B registry：resolve 端点显式登记为 eaagp-runtime-resolve，其余运行侧端点登记为 eaagp-gateway', () => {
  assert.deepEqual(RUNTIME_IDENTITY_AUDIENCES, ['eaagp-gateway', 'eaagp-runtime-resolve']);
  assert.equal(RUNTIME_RESOLVE_AUDIENCE, 'eaagp-runtime-resolve');
  const resolve = findEndpointAudience('POST', RUNTIME_RESOLVE_PATH);
  assert.ok(resolve, 'runtime resolve must be registered');
  assert.equal(resolve.audience, 'eaagp-runtime-resolve');
  assert.equal(resolve.id, 'runtime.resolve');

  const expectedGateway = [
    ['POST', GATEWAY_MCP_CHECK_PATH],
    ['POST', ERP_MCP_HTTP_PATH],
    ['POST', QMS_MCP_HTTP_PATH],
    ['POST', NODE_HEARTBEAT_PATH],
    ['POST', RUNTIME_INSTANCE_HEARTBEAT_PATH],
  ];
  for (const [method, path] of expectedGateway) {
    const entry = findEndpointAudience(method, path);
    assert.ok(entry, `${method} ${path} must be registered`);
    assert.equal(entry.audience, 'eaagp-gateway', `${method} ${path}`);
  }
  // 注册表是冻结的，且每条受众都在契约允许集内（不是「所有已登记受众」的别名）。
  assert.equal(Object.isFrozen(RUNTIME_AUDIENCE_REGISTRY), true);
  for (const entry of RUNTIME_AUDIENCE_REGISTRY) {
    assert.ok(RUNTIME_IDENTITY_AUDIENCES.includes(entry.audience), `${entry.id} audience must be a registered RIT audience`);
    assert.equal(Object.isFrozen(entry), true);
  }
  // 显式登记表：只有 resolve 一个非默认受众端点（默认策略仍是 gateway）。
  assert.equal(RUNTIME_AUDIENCE_REGISTRY.filter((entry) => entry.audience !== ENDPOINT_AUDIENCE_DEFAULT).length, 1);
  assert.equal(ENDPOINT_AUDIENCE_DEFAULT, 'eaagp-gateway');
});

test('G1-B default：未登记端点（含前缀 / 方法不匹配）一律默认 eaagp-gateway，且只返回单值受众', () => {
  const unregistered = resolveEndpointAudience({ method: 'POST', routeTemplate: '/api/v1/market/sessions' });
  assert.equal(unregistered.audience, 'eaagp-gateway');
  assert.equal(unregistered.matched, false);
  assert.equal(unregistered.reason, 'ROUTE_NOT_REGISTERED');
  assert.equal(unregistered.endpointId, null);
  assert.equal(typeof unregistered.audience, 'string', 'resolution must never return the whole audience set');

  const wrongMethod = resolveEndpointAudience({ method: 'GET', routeTemplate: RUNTIME_RESOLVE_PATH });
  assert.equal(wrongMethod.audience, 'eaagp-gateway');
  assert.equal(wrongMethod.matched, false, 'a GET on the resolve path must not inherit the resolve audience');

  const prefix = resolveEndpointAudience({ method: 'POST', routeTemplate: `${RUNTIME_RESOLVE_PATH}/extra` });
  assert.equal(prefix.audience, 'eaagp-gateway');
  assert.equal(prefix.matched, false, 'prefix variants must not match the resolve entry');
});

test('G1-B normalization：query / fragment 被剥离；尾斜杠 / `//` / 编码 / 反斜杠 / 控制字符一律不归一', () => {
  assert.equal(normalizeEndpointPath(`${RUNTIME_RESOLVE_PATH}?x=1`), RUNTIME_RESOLVE_PATH);
  assert.equal(normalizeEndpointPath(`${RUNTIME_RESOLVE_PATH}#frag`), RUNTIME_RESOLVE_PATH);
  assert.equal(normalizeEndpointPath('/'), '/');
  for (const rejected of [
    `${RUNTIME_RESOLVE_PATH}/`,
    '//api/v1/runtime/resolve',
    '/api/v1/runtime/%72esolve',
    '/api/v1/runtime/resolve%2F',
    'api/v1/runtime/resolve',
    '/api/v1/runtime/resolve\\x',
    '/api/v1/runtime/resolve x',
    '/api/v1/runtime/resolve\u0000',
    '',
    null,
    undefined,
    {},
  ]) {
    assert.equal(normalizeEndpointPath(rejected), null, `must not normalize ${JSON.stringify(rejected)}`);
  }
  // 尾斜杠 / 编码变体在没有路由模板时同样落默认 gateway，绝不继承 resolve 受众。
  const trailing = resolveEndpointAudience({ method: 'POST', url: `${RUNTIME_RESOLVE_PATH}/` });
  assert.equal(trailing.audience, 'eaagp-gateway');
  assert.equal(trailing.reason, 'NON_CANONICAL_PATH');
  const encoded = resolveEndpointAudience({ method: 'POST', url: '/api/v1/runtime/%72esolve' });
  assert.equal(encoded.audience, 'eaagp-gateway');
  assert.equal(encoded.reason, 'NON_CANONICAL_PATH');
  // 空 routeTemplate（404 / 未匹配路由）同样默认 gateway。
  const unrouted = resolveEndpointAudience({ method: 'POST', url: `${RUNTIME_RESOLVE_PATH}?q=1` });
  assert.equal(unrouted.audience, 'eaagp-gateway');
  assert.equal(unrouted.reason, 'UNROUTED');
});

test('G1-B drift：声明与注册表逐条一致时启动断言通过（含 Fastify 路由存在性校验）', async () => {
  const app = Fastify({ logger: false });
  declareRegistryRoutes(app);
  for (const entry of RUNTIME_AUDIENCE_REGISTRY) {
    if (entry.method === 'POST') app.post(entry.path, async () => ({ ok: true }));
  }
  await app.ready();
  try {
    assertEndpointAudienceRegistry(app);
    assert.equal(declaredEndpointAudiences(app).length, RUNTIME_AUDIENCE_REGISTRY.length);
  } finally {
    await app.close();
  }
});

test('G1-B drift：缺少路由声明 → 启动失败（missing）', () => {
  const app = {};
  for (const entry of RUNTIME_AUDIENCE_REGISTRY) {
    if (entry.id === 'runtime.resolve') continue;
    declareEndpointAudience(app, entry);
  }
  assert.throws(
    () => assertEndpointAudienceRegistry(app),
    /runtime\.resolve.*no route declaration|has no route declaration/,
  );
});

test('G1-B drift：注册表多出未声明端点 → 启动失败（extra）', () => {
  const app = {};
  for (const entry of RUNTIME_AUDIENCE_REGISTRY) declareEndpointAudience(app, entry);
  const extra = {
    id: 'stale.endpoint',
    method: 'POST',
    path: '/api/v1/stale',
    audience: 'eaagp-gateway',
    module: 'test',
    registrar: 'test',
  };
  assert.throws(
    () => assertEndpointAudienceRegistry(app, { registry: [...RUNTIME_AUDIENCE_REGISTRY, extra] }),
    /stale\.endpoint.*no route declaration|no route declaration/,
  );
});

test('G1-B drift：路由声明的受众与注册表不一致 → 启动失败', () => {
  const app = {};
  for (const entry of RUNTIME_AUDIENCE_REGISTRY) {
    declareEndpointAudience(app, entry.id === 'runtime.resolve' ? { ...entry, audience: 'eaagp-gateway' } : entry);
  }
  assert.throws(() => assertEndpointAudienceRegistry(app), /declares audience eaagp-gateway but the registry says eaagp-runtime-resolve/);
});

test('G1-B drift：注册表有条目但 app 上无对应 Fastify 路由 → 启动失败', async () => {
  const app = Fastify({ logger: false });
  declareRegistryRoutes(app);
  // 故意不注册任何路由：声明存在、注册表存在，但路由不存在。
  await app.ready();
  try {
    assert.throws(() => assertEndpointAudienceRegistry(app), /has no registered Fastify route/);
  } finally {
    await app.close();
  }
});

test('G1-B drift：注册表只有默认受众（resolve 缺失）→ 启动失败', () => {
  const app = {};
  const gatewayOnly = RUNTIME_AUDIENCE_REGISTRY.filter((entry) => entry.audience === ENDPOINT_AUDIENCE_DEFAULT);
  for (const entry of gatewayOnly) declareEndpointAudience(app, entry);
  assert.throws(
    () => assertEndpointAudienceRegistry(app, { registry: gatewayOnly }),
    /no non-default endpoint/,
  );
});

test('G1-B declaration：同端点双受众 / 同 id 双路径 / 非法路径 / 非法受众 → 抛错', () => {
  const duplicateAudience = Fastify({ logger: false });
  declareEndpointAudience(duplicateAudience, RUNTIME_AUDIENCE_REGISTRY[0]);
  assert.throws(
    () => declareEndpointAudience(duplicateAudience, { ...RUNTIME_AUDIENCE_REGISTRY[0], audience: 'eaagp-gateway' }),
    /declaration conflict/,
  );

  const duplicateId = {};
  declareEndpointAudience(duplicateId, RUNTIME_AUDIENCE_REGISTRY[0]);
  assert.throws(
    () => declareEndpointAudience(duplicateId, { ...RUNTIME_AUDIENCE_REGISTRY[0], path: '/api/v1/runtime/resolve2' }),
    /declared twice/,
  );

  for (const badPath of [`${RUNTIME_RESOLVE_PATH}/`, '/api/v1/%72esolve', 'api/v1/no-leading-slash', '/a//b', '/a\\b', '/a?b=1']) {
    assert.throws(
      () => declareEndpointAudience({}, { ...RUNTIME_AUDIENCE_REGISTRY[0], path: badPath }),
      /invalid/,
      `path ${badPath} must be rejected`,
    );
  }
  assert.throws(
    () => declareEndpointAudience({}, { ...RUNTIME_AUDIENCE_REGISTRY[0], audience: 'eaagp-unknown' }),
    /not a registered RIT audience/,
  );
  assert.throws(
    () => declareEndpointAudience({}, { ...RUNTIME_AUDIENCE_REGISTRY[0], method: 'TRACE' }),
    /not a supported HTTP method/,
  );
});

test('G1-B declaration：重复声明同一端点同受众是幂等的（生产装配多次 build 不误报）', () => {
  const app = {};
  declareEndpointAudience(app, RUNTIME_AUDIENCE_REGISTRY[0]);
  declareEndpointAudience(app, RUNTIME_AUDIENCE_REGISTRY[0]);
  assert.equal(declaredEndpointAudiences(app).length, 1);
  resetEndpointAudienceDeclarations(app);
  assert.equal(declaredEndpointAudiences(app).length, 0);
  assert.equal(endpointAudienceKey('post', RUNTIME_RESOLVE_PATH), `POST ${RUNTIME_RESOLVE_PATH}`);
});

function declareRegistryRoutes(app) {
  for (const entry of RUNTIME_AUDIENCE_REGISTRY) declareEndpointAudience(app, entry);
}
