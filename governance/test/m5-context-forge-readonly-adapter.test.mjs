// EAAGP M5 预热（E0 离线契约与确定性单测）：ContextForge 只读治理适配器（默认 OFF）。
//
// 100% 纯离线：所有网络用例使用注入的 mock fetch，并全局钩住 globalThis.fetch 断言零真实外网请求。
// 覆盖范围：
//   1) 严格默认 OFF 门禁（env: {}, '', 'false', '1', 'yes', 'TRUE', ' true '）与独立 Kill-Switch（fetchCalls === 0）；
//   2) 健康检查 GET /health：200 正常、200 不健康、非 200 失败、非 JSON/畸形/超大响应、AbortController 超时降级；
//   3) 只读目录/工具/服务器发现（GET /tools、GET /servers、discoverCatalog）：规范化映射、未知/敏感字段剥离、
//      超长与 limit 截断、超大/畸形 payload fail-closed、传输层强制拒绝非 GET 方法；
//   4) 入参校验与出站 allowlist / SSRF 守卫：缺失 allowlist、非白名单 origin、URL 内嵌凭据/查询串/fragment、
//      非 http(s) scheme、非法 timeoutMs/limit/path、redirect:'error' 传递与跳转阻断；
//   5) 租户隔离与 ADR-0019：缺失/非法 tenantId、跨租户条目/信封 fail-closed 拦截、authoritativePdp:'eaagp'；
//   6) 零密钥日志脱敏：非 200/网络异常/超时/token 回调异常场景下，错误消息、JSON.stringify(result) 与日志摘要
//      均严格不含哨兵 token 与 Authorization 明文；
//   7) P1 context-forge-adapter.ts 最小导出兼容性（不改变既有 P1 默认 fail-closed 行为）。
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CONTEXTFORGE_ADAPTER_ENABLED_ENV,
  CONTEXTFORGE_ADAPTER_KILL_SWITCH_ENV,
  CONTEXTFORGE_ALLOWED_ORIGINS_ENV,
  CONTEXTFORGE_READONLY_ALLOWED_METHODS,
  CONTEXTFORGE_READONLY_ERROR_CODES,
  ContextForgeReadOnlyError,
  assertOutboundOriginAllowed,
  assertReadOnlyHttpMethod,
  createContextForgeAdapter,
  createContextForgeReadOnlyAdapter,
  evaluateContextForgeFeatureGate,
  formatContextForgeLogEntry,
  sanitizeContextForgeText,
} from '../src/context/context-forge-adapter.ts';

const ALLOWED_ORIGIN = 'http://127.0.0.1:18440';
const TENANT_ID = 'tenant-mfg-alpha';

function jsonResponse(body, status = 200, headers = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(text, {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

async function withNoRealGlobalFetch(fn) {
  const originalFetch = globalThis.fetch;
  let globalFetchCalls = 0;
  globalThis.fetch = async () => {
    globalFetchCalls += 1;
    throw new Error('UNEXPECTED_REAL_GLOBAL_FETCH');
  };
  try {
    await fn(() => globalFetchCalls);
    assert.equal(globalFetchCalls, 0, 'globalThis.fetch must never be invoked during offline tests');
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('默认 OFF 门禁：未设置/空串/false/1/yes/TRUE/空白包裹均 fail-closed 且 fetchCalls === 0', async () => {
  await withNoRealGlobalFetch(async () => {
    const disabledValues = [undefined, '', 'false', '0', '1', 'yes', 'TRUE', 'True', ' true ', 'on'];
    for (const value of disabledValues) {
      const env = value === undefined ? {} : { [CONTEXTFORGE_ADAPTER_ENABLED_ENV]: value };
      const gate = evaluateContextForgeFeatureGate(env);
      assert.equal(gate.enabled, false, `value=${String(value)} must stay disabled`);
      assert.equal(gate.killSwitchActive, false);
      assert.equal(gate.reasonCode, CONTEXTFORGE_READONLY_ERROR_CODES.ADAPTER_DISABLED);
      assert.equal(gate.defaultOff, true);
      assert.equal(gate.authoritativePdp, 'eaagp');

      let mockFetchCalls = 0;
      const adapter = createContextForgeReadOnlyAdapter({
        env,
        baseUrl: ALLOWED_ORIGIN,
        allowedOrigins: [ALLOWED_ORIGIN],
        fetchImpl: async () => {
          mockFetchCalls += 1;
          return jsonResponse({ status: 'healthy' });
        },
      });

      const info = adapter.describe();
      assert.equal(info.externalSystemCalled, false);
      assert.equal(info.readOnly, true);
      assert.deepEqual(info.allowedMethods, ['GET']);
      assert.equal(info.authoritativePdp, 'eaagp');
      assert.equal(info.externalAclIgnored, true);
      assert.equal(info.gate.enabled, false);

      for (const invoke of [
        () => adapter.checkHealth({ tenantId: TENANT_ID }),
        () => adapter.discoverTools({ tenantId: TENANT_ID }),
        () => adapter.discoverServers({ tenantId: TENANT_ID }),
        () => adapter.discoverCatalog({ tenantId: TENANT_ID }),
        () => adapter.requestReadOnly({ method: 'GET', path: '/health', tenantId: TENANT_ID }),
      ]) {
        await assert.rejects(
          invoke,
          (err) => err instanceof ContextForgeReadOnlyError
            && err.status === 503
            && err.code === CONTEXTFORGE_READONLY_ERROR_CODES.ADAPTER_DISABLED
            && err.externalSystemCalled === false,
        );
      }
      assert.equal(mockFetchCalls, 0);
    }
  });
});

test('独立 Kill-Switch 优先强制关闭：即使 CONTEXTFORGE_ADAPTER_ENABLED=true 仍 fail-closed 且 fetchCalls === 0', async () => {
  await withNoRealGlobalFetch(async () => {
    let mockFetchCalls = 0;
    const logs = [];
    const adapter = createContextForgeReadOnlyAdapter({
      env: {
        [CONTEXTFORGE_ADAPTER_ENABLED_ENV]: 'true',
        [CONTEXTFORGE_ADAPTER_KILL_SWITCH_ENV]: 'true',
        [CONTEXTFORGE_ALLOWED_ORIGINS_ENV]: ALLOWED_ORIGIN,
      },
      baseUrl: ALLOWED_ORIGIN,
      fetchImpl: async () => {
        mockFetchCalls += 1;
        return jsonResponse({ status: 'healthy' });
      },
      onLog: (entry) => logs.push(entry),
    });

    const info = adapter.describe();
    assert.equal(info.gate.enabled, false);
    assert.equal(info.gate.killSwitchActive, true);
    assert.equal(info.gate.reasonCode, CONTEXTFORGE_READONLY_ERROR_CODES.KILL_SWITCH_ACTIVE);

    await assert.rejects(
      () => adapter.checkHealth({ tenantId: TENANT_ID }),
      (err) => err instanceof ContextForgeReadOnlyError
        && err.status === 503
        && err.code === CONTEXTFORGE_READONLY_ERROR_CODES.KILL_SWITCH_ACTIVE
        && err.externalSystemCalled === false,
    );
    await assert.rejects(
      () => adapter.discoverTools({ tenantId: TENANT_ID }),
      (err) => err.code === CONTEXTFORGE_READONLY_ERROR_CODES.KILL_SWITCH_ACTIVE,
    );
    assert.equal(mockFetchCalls, 0);
    assert.ok(logs.some((entry) => entry.errorCode === CONTEXTFORGE_READONLY_ERROR_CODES.KILL_SWITCH_ACTIVE));
  });
});

test('GET /health：200 正常、200 unhealthy、非 200 失败、非 JSON/异常响应、超时 AbortController 降级', async () => {
  await withNoRealGlobalFetch(async () => {
    const baseEnv = {
      [CONTEXTFORGE_ADAPTER_ENABLED_ENV]: 'true',
      [CONTEXTFORGE_ALLOWED_ORIGINS_ENV]: ALLOWED_ORIGIN,
    };

    // 1) 200 healthy
    const seenRequests = [];
    const okAdapter = createContextForgeReadOnlyAdapter({
      env: baseEnv,
      baseUrl: ALLOWED_ORIGIN,
      fetchImpl: async (url, init) => {
        seenRequests.push({ url, init });
        return jsonResponse({ status: 'healthy', version: '1.1.4', internal_secret: 'ignore-me' }, 200);
      },
    });
    const okResult = await okAdapter.checkHealth({ tenantId: TENANT_ID, timeoutMs: 2000 });
    assert.equal(okResult.healthy, true);
    assert.equal(okResult.httpStatus, 200);
    assert.equal(okResult.upstreamVersion, '1.1.4');
    assert.equal(okResult.endpointPath, '/health');
    assert.equal(okResult.readOnly, true);
    assert.equal(okResult.authoritativePdp, 'eaagp');
    assert.equal(okResult.externalAclIgnored, true);
    assert.equal(okResult.externalSystemCalled, true);
    assert.equal(typeof okResult.latencyMs, 'number');
    assert.equal(okResult.errorCode, undefined);
    assert.equal(seenRequests.length, 1);
    assert.equal(seenRequests[0].url, `${ALLOWED_ORIGIN}/health`);
    assert.equal(seenRequests[0].init.method, 'GET');
    assert.equal(seenRequests[0].init.redirect, 'error');
    assert.equal(seenRequests[0].init.headers['X-EAAGP-Tenant-Id'], TENANT_ID);

    // 2) 200 explicitly unhealthy
    const unhealthyAdapter = createContextForgeReadOnlyAdapter({
      env: baseEnv,
      baseUrl: ALLOWED_ORIGIN,
      fetchImpl: async () => jsonResponse({ status: 'unhealthy', version: '1.1.4' }, 200),
    });
    const unhealthyResult = await unhealthyAdapter.checkHealth({ tenantId: TENANT_ID });
    assert.equal(unhealthyResult.healthy, false);
    assert.equal(unhealthyResult.httpStatus, 200);
    assert.equal(unhealthyResult.errorCode, CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_UNHEALTHY);

    // 3) non-200 HTTP failure
    const httpErrAdapter = createContextForgeReadOnlyAdapter({
      env: baseEnv,
      baseUrl: ALLOWED_ORIGIN,
      fetchImpl: async () => jsonResponse({ detail: 'upstream maintenance' }, 503),
    });
    const httpErrResult = await httpErrAdapter.checkHealth({ tenantId: TENANT_ID });
    assert.equal(httpErrResult.healthy, false);
    assert.equal(httpErrResult.httpStatus, 503);
    assert.equal(httpErrResult.errorCode, CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_HTTP_ERROR);

    // 4) non-JSON malformed response
    const badJsonAdapter = createContextForgeReadOnlyAdapter({
      env: baseEnv,
      baseUrl: ALLOWED_ORIGIN,
      fetchImpl: async () => new Response('<html>502 bad gateway</html>', { status: 200 }),
    });
    const badJsonResult = await badJsonAdapter.checkHealth({ tenantId: TENANT_ID });
    assert.equal(badJsonResult.healthy, false);
    assert.equal(badJsonResult.httpStatus, 200);
    assert.equal(badJsonResult.errorCode, CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_INVALID_PAYLOAD);

    // 5) 200 JSON missing health status field (fail-closed)
    const missingStatusAdapter = createContextForgeReadOnlyAdapter({
      env: baseEnv,
      baseUrl: ALLOWED_ORIGIN,
      fetchImpl: async () => jsonResponse({ version: '1.1.4' }, 200),
    });
    const missingStatusResult = await missingStatusAdapter.checkHealth({ tenantId: TENANT_ID });
    assert.equal(missingStatusResult.healthy, false);
    assert.equal(missingStatusResult.errorCode, CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_INVALID_PAYLOAD);

    // 6) AbortController timeout degradation
    let abortObserved = false;
    const timeoutAdapter = createContextForgeReadOnlyAdapter({
      env: baseEnv,
      baseUrl: ALLOWED_ORIGIN,
      fetchImpl: async (_url, init) => new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          abortObserved = true;
          const abortErr = new Error('The operation was aborted');
          abortErr.name = 'AbortError';
          reject(abortErr);
        });
      }),
    });
    const timeoutResult = await timeoutAdapter.checkHealth({ tenantId: TENANT_ID, timeoutMs: 25 });
    assert.equal(abortObserved, true);
    assert.equal(timeoutResult.healthy, false);
    assert.equal(timeoutResult.httpStatus, null);
    assert.equal(timeoutResult.errorCode, CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_TIMEOUT);
    assert.equal(timeoutResult.externalSystemCalled, true);
  });
});

test('只读目录与工具/服务器发现：归一化映射、未知/敏感字段剥离、limit 截断与 ADR-0019 契约标记', async () => {
  await withNoRealGlobalFetch(async () => {
    const longDesc = 'D'.repeat(800);
    const seenUrls = [];
    const adapter = createContextForgeReadOnlyAdapter({
      env: {
        [CONTEXTFORGE_ADAPTER_ENABLED_ENV]: 'true',
        [CONTEXTFORGE_ALLOWED_ORIGINS_ENV]: ALLOWED_ORIGIN,
      },
      baseUrl: ALLOWED_ORIGIN,
      fetchImpl: async (url, init) => {
        seenUrls.push({ url, method: init.method, redirect: init.redirect });
        if (url.endsWith('/tools')) {
          return jsonResponse({
            tools: [
              {
                id: 'tool-erp-read-1',
                name: 'erp_bom_lookup',
                description: longDesc,
                version: '1.1.4',
                gateway_id: 'gw-1',
                enabled: true,
                tags: ['erp', 'readonly', 'bom'],
                inputSchema: { type: 'object', properties: { partNo: { type: 'string' } }, required: ['partNo'] },
                tenant_id: TENANT_ID,
                // 敏感/外部 ACL 未知字段必须被彻底剥离
                auth_headers: { Authorization: 'Bearer should-be-stripped' },
                api_key: 'plain-api-key',
                acl: { allowAll: true, roles: ['superadmin'] },
                internal_url: 'http://10.0.0.5:9000/internal',
              },
              {
                id: 'tool-qms-read-2',
                name: 'qms_spec_read',
                description: 'Read QMS spec metadata',
                enabled: false,
                tags: ['qms'],
              },
              {
                id: 'tool-extra-3',
                name: 'extra_tool',
                description: 'Truncated by limit',
              },
            ],
          });
        }
        if (url.endsWith('/servers')) {
          return jsonResponse([
            {
              id: 'srv-mfg-1',
              name: 'mfg-virtual-server',
              description: 'Manufacturing read-only MCP virtual server',
              version: '1.1.4',
              is_active: true,
              tags: ['mfg'],
              associated_tools: ['tool-erp-read-1', 'tool-qms-read-2'],
              tenantId: TENANT_ID,
              credentials: { secret: 'must-never-appear' },
              permissions: ['admin:*'],
            },
          ]);
        }
        return jsonResponse({}, 404);
      },
    });

    const catalog = await adapter.discoverCatalog({ tenantId: TENANT_ID, limit: 2 });
    assert.equal(catalog.tenantId, TENANT_ID);
    assert.equal(catalog.readOnly, true);
    assert.equal(catalog.authoritativePdp, 'eaagp');
    assert.equal(catalog.externalAclIgnored, true);
    assert.equal(catalog.externalSystemCalled, true);
    assert.equal(catalog.truncated, true);
    assert.equal(catalog.tools.length, 2);
    assert.equal(catalog.servers.length, 1);
    assert.equal(catalog.totalCount, 3);

    const t0 = catalog.tools[0];
    assert.equal(t0.kind, 'tool');
    assert.equal(t0.id, 'tool-erp-read-1');
    assert.equal(t0.name, 'erp_bom_lookup');
    assert.equal(t0.description.length, 512);
    assert.equal(t0.gatewayId, 'gw-1');
    assert.deepEqual(t0.inputSchemaSummary, { type: 'object', propertyCount: 1, requiredCount: 1 });
    assert.equal(t0.tenantId, TENANT_ID);
    assert.equal(t0.readOnly, true);
    assert.equal(t0.authoritativePdp, 'eaagp');
    assert.equal(t0.externalAclIgnored, true);
    assert.equal('auth_headers' in t0, false);
    assert.equal('api_key' in t0, false);
    assert.equal('acl' in t0, false);
    assert.equal('internal_url' in t0, false);

    const s0 = catalog.servers[0];
    assert.equal(s0.kind, 'server');
    assert.equal(s0.id, 'srv-mfg-1');
    assert.deepEqual(s0.toolIds, ['tool-erp-read-1', 'tool-qms-read-2']);
    assert.equal(s0.readOnly, true);
    assert.equal(s0.authoritativePdp, 'eaagp');
    assert.equal(s0.externalAclIgnored, true);
    assert.equal('credentials' in s0, false);
    assert.equal('permissions' in s0, false);

    const serialized = JSON.stringify(catalog);
    assert.equal(serialized.includes('should-be-stripped'), false);
    assert.equal(serialized.includes('must-never-appear'), false);
    assert.equal(serialized.includes('plain-api-key'), false);

    assert.equal(seenUrls.length, 2);
    assert.ok(seenUrls.every((entry) => entry.method === 'GET' && entry.redirect === 'error'));
  });
});

test('传输层强制方法白名单：拒绝 POST/PUT/PATCH/DELETE/HEAD/OPTIONS/小写 get 且 fetchCalls === 0', async () => {
  await withNoRealGlobalFetch(async () => {
    assert.deepEqual(CONTEXTFORGE_READONLY_ALLOWED_METHODS, ['GET']);
    assert.equal(assertReadOnlyHttpMethod('GET'), 'GET');

    let mockFetchCalls = 0;
    const adapter = createContextForgeReadOnlyAdapter({
      env: {
        [CONTEXTFORGE_ADAPTER_ENABLED_ENV]: 'true',
        [CONTEXTFORGE_ALLOWED_ORIGINS_ENV]: ALLOWED_ORIGIN,
      },
      baseUrl: ALLOWED_ORIGIN,
      fetchImpl: async () => {
        mockFetchCalls += 1;
        return jsonResponse({ ok: true });
      },
    });

    for (const forbiddenMethod of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'get', '']) {
      assert.throws(
        () => assertReadOnlyHttpMethod(forbiddenMethod),
        (err) => err instanceof ContextForgeReadOnlyError
          && err.status === 405
          && err.code === CONTEXTFORGE_READONLY_ERROR_CODES.METHOD_NOT_ALLOWED,
      );
      await assert.rejects(
        () => adapter.requestReadOnly({ method: forbiddenMethod, path: '/tools', tenantId: TENANT_ID }),
        (err) => err instanceof ContextForgeReadOnlyError
          && err.status === 405
          && err.code === CONTEXTFORGE_READONLY_ERROR_CODES.METHOD_NOT_ALLOWED
          && err.externalSystemCalled === false,
      );
    }
    assert.equal(mockFetchCalls, 0);
  });
});

test('超大与畸形 payload fail-closed：超出 maxResponseBytes、超 maxRawItems、缺失必填字段均 502', async () => {
  await withNoRealGlobalFetch(async () => {
    const baseEnv = {
      [CONTEXTFORGE_ADAPTER_ENABLED_ENV]: 'true',
      [CONTEXTFORGE_ALLOWED_ORIGINS_ENV]: ALLOWED_ORIGIN,
    };

    // 1) oversized response body (> maxResponseBytes)
    const oversizedAdapter = createContextForgeReadOnlyAdapter({
      env: baseEnv,
      baseUrl: ALLOWED_ORIGIN,
      maxResponseBytes: 1024,
      fetchImpl: async () => jsonResponse({ tools: [{ id: 't1', name: 'big', description: 'X'.repeat(2048) }] }),
    });
    await assert.rejects(
      () => oversizedAdapter.discoverTools({ tenantId: TENANT_ID }),
      (err) => err.status === 502 && err.code === CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_INVALID_PAYLOAD,
    );

    // 2) too many raw items (> maxRawItems)
    const manyItemsAdapter = createContextForgeReadOnlyAdapter({
      env: baseEnv,
      baseUrl: ALLOWED_ORIGIN,
      maxRawItems: 2,
      fetchImpl: async () => jsonResponse([
        { id: 't1', name: 'a' },
        { id: 't2', name: 'b' },
        { id: 't3', name: 'c' },
      ]),
    });
    await assert.rejects(
      () => manyItemsAdapter.discoverTools({ tenantId: TENANT_ID }),
      (err) => err.status === 502 && err.code === CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_INVALID_PAYLOAD,
    );

    // 3) malformed item missing name
    const malformedItemAdapter = createContextForgeReadOnlyAdapter({
      env: baseEnv,
      baseUrl: ALLOWED_ORIGIN,
      fetchImpl: async () => jsonResponse({ tools: [{ id: 't1' }] }),
    });
    await assert.rejects(
      () => malformedItemAdapter.discoverTools({ tenantId: TENANT_ID }),
      (err) => err.status === 502 && err.code === CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_INVALID_PAYLOAD,
    );

    // 4) malformed non-array envelope
    const nonArrayAdapter = createContextForgeReadOnlyAdapter({
      env: baseEnv,
      baseUrl: ALLOWED_ORIGIN,
      fetchImpl: async () => jsonResponse({ tools: 'not-an-array' }),
    });
    await assert.rejects(
      () => nonArrayAdapter.discoverTools({ tenantId: TENANT_ID }),
      (err) => err.status === 502 && err.code === CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_INVALID_PAYLOAD,
    );
  });
});

test('入参校验与出站 allowlist / SSRF 守卫：缺 allowlist、非白名单、URL 内嵌凭据、非 http(s)、redirect:error 校验', async () => {
  await withNoRealGlobalFetch(async () => {
    const enabledEnv = { [CONTEXTFORGE_ADAPTER_ENABLED_ENV]: 'true' };
    let mockFetchCalls = 0;
    const neverCalledFetch = async () => {
      mockFetchCalls += 1;
      return jsonResponse({ status: 'ok' });
    };

    // 1) 缺失 allowlist 拒绝
    const noAllowlistAdapter = createContextForgeReadOnlyAdapter({
      env: enabledEnv,
      baseUrl: ALLOWED_ORIGIN,
      fetchImpl: neverCalledFetch,
    });
    await assert.rejects(
      () => noAllowlistAdapter.checkHealth({ tenantId: TENANT_ID }),
      (err) => err.status === 403 && err.code === CONTEXTFORGE_READONLY_ERROR_CODES.ALLOWLIST_REQUIRED,
    );

    // 2) 非白名单 origin 拒绝
    const allowlistAdapter = createContextForgeReadOnlyAdapter({
      env: { ...enabledEnv, [CONTEXTFORGE_ALLOWED_ORIGINS_ENV]: ALLOWED_ORIGIN },
      fetchImpl: neverCalledFetch,
    });
    await assert.rejects(
      () => allowlistAdapter.checkHealth({ tenantId: TENANT_ID, baseUrl: 'http://10.0.3.82:18440' }),
      (err) => err.status === 403 && err.code === CONTEXTFORGE_READONLY_ERROR_CODES.ORIGIN_NOT_ALLOWED,
    );
    await assert.rejects(
      () => allowlistAdapter.discoverTools({ tenantId: TENANT_ID, baseUrl: 'http://127.0.0.1:18441' }),
      (err) => err.status === 403 && err.code === CONTEXTFORGE_READONLY_ERROR_CODES.ORIGIN_NOT_ALLOWED,
    );

    // 3) URL 内嵌凭据 / 非 http(s) / 查询串 / fragment / 路径穿越均 422 且不回显密码
    const badUrls = [
      'http://admin:SuperSecretPass99@127.0.0.1:18440',
      'file:///etc/passwd',
      'ftp://127.0.0.1:18440',
      'javascript:alert(1)',
      'http://127.0.0.1:18440?foo=bar',
      'http://127.0.0.1:18440#frag',
      'http://127.0.0.1:18440/v1/../admin',
    ];
    for (const badUrl of badUrls) {
      await assert.rejects(
        () => allowlistAdapter.discoverTools({ tenantId: TENANT_ID, baseUrl: badUrl }),
        (err) => err.status === 422
          && err.code === CONTEXTFORGE_READONLY_ERROR_CODES.INVALID_INPUT
          && !err.message.includes('SuperSecretPass99'),
      );
    }

    // 4) allowlist 带非根路径拒绝
    assert.throws(
      () => assertOutboundOriginAllowed(ALLOWED_ORIGIN, ['http://127.0.0.1:18440/subpath']),
      (err) => err.status === 422 && err.code === CONTEXTFORGE_READONLY_ERROR_CODES.INVALID_INPUT,
    );

    // 5) 非法 timeoutMs / limit / path 拒绝
    for (const badTimeout of [0, -10, 5, 1.5, 999999, Number.NaN]) {
      await assert.rejects(
        () => allowlistAdapter.discoverTools({ tenantId: TENANT_ID, baseUrl: ALLOWED_ORIGIN, timeoutMs: badTimeout }),
        (err) => err.status === 422 && err.code === CONTEXTFORGE_READONLY_ERROR_CODES.INVALID_INPUT,
      );
    }
    for (const badLimit of [0, -1, 1.5, 201]) {
      await assert.rejects(
        () => allowlistAdapter.discoverTools({ tenantId: TENANT_ID, baseUrl: ALLOWED_ORIGIN, limit: badLimit }),
        (err) => err.status === 422 && err.code === CONTEXTFORGE_READONLY_ERROR_CODES.INVALID_INPUT,
      );
    }
    for (const badPath of ['//evil.example/tools', '/tools/../secret', 'tools', '/http://evil']) {
      await assert.rejects(
        () => allowlistAdapter.requestReadOnly({ method: 'GET', path: badPath, tenantId: TENANT_ID, baseUrl: ALLOWED_ORIGIN }),
        (err) => err.status === 422 && err.code === CONTEXTFORGE_READONLY_ERROR_CODES.INVALID_INPUT,
      );
    }
    assert.equal(mockFetchCalls, 0);

    // 6) 验证 fetch 收到 redirect: 'error'，当 fetch 因 3xx redirect 抛错时 fail-closed
    let capturedRedirect = null;
    const redirectBlockingAdapter = createContextForgeReadOnlyAdapter({
      env: { ...enabledEnv, [CONTEXTFORGE_ALLOWED_ORIGINS_ENV]: ALLOWED_ORIGIN },
      baseUrl: ALLOWED_ORIGIN,
      fetchImpl: async (_url, init) => {
        capturedRedirect = init.redirect;
        throw new TypeError('fetch failed: unexpected redirect');
      },
    });
    await assert.rejects(
      () => redirectBlockingAdapter.discoverTools({ tenantId: TENANT_ID }),
      (err) => err.status === 503 && err.code === CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_NETWORK_ERROR,
    );
    assert.equal(capturedRedirect, 'error');
  });
});

test('租户隔离守卫：缺失/非法 tenantId 拒绝，跨租户元数据条目 fail-closed 拦截并记录脱敏告警', async () => {
  await withNoRealGlobalFetch(async () => {
    const enabledEnv = {
      [CONTEXTFORGE_ADAPTER_ENABLED_ENV]: 'true',
      [CONTEXTFORGE_ALLOWED_ORIGINS_ENV]: ALLOWED_ORIGIN,
    };

    let mockFetchCalls = 0;
    const badTenantAdapter = createContextForgeReadOnlyAdapter({
      env: enabledEnv,
      baseUrl: ALLOWED_ORIGIN,
      fetchImpl: async () => {
        mockFetchCalls += 1;
        return jsonResponse([]);
      },
    });
    for (const invalidTenant of ['', '   ', '../other', 'tenant/a', 'tenant a', 'tenant?x=1', null, undefined]) {
      await assert.rejects(
        () => badTenantAdapter.discoverTools({ tenantId: invalidTenant }),
        (err) => err.status === 422 && err.code === CONTEXTFORGE_READONLY_ERROR_CODES.INVALID_INPUT,
      );
    }
    assert.equal(mockFetchCalls, 0);

    // 跨租户条目出现在 limit 之外仍必须 fail-closed 拦截
    const logs = [];
    const crossTenantToolsAdapter = createContextForgeReadOnlyAdapter({
      env: enabledEnv,
      baseUrl: ALLOWED_ORIGIN,
      onLog: (entry) => logs.push(entry),
      fetchImpl: async () => jsonResponse({
        tools: [
          { id: 't1', name: 'safe_tool', tenantId: TENANT_ID },
          { id: 't2', name: 'leaked_tool', tenant_id: 'tenant-other-beta' },
        ],
      }),
    });
    await assert.rejects(
      () => crossTenantToolsAdapter.discoverTools({ tenantId: TENANT_ID, limit: 1 }),
      (err) => err instanceof ContextForgeReadOnlyError
        && err.status === 403
        && err.code === CONTEXTFORGE_READONLY_ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
    assert.ok(logs.some((entry) => entry.level === 'warn' && entry.errorCode === CONTEXTFORGE_READONLY_ERROR_CODES.TENANT_ISOLATION_VIOLATION));

    // 上游 metadata.tenant_id 跨租户也拦截
    const crossTenantServersAdapter = createContextForgeReadOnlyAdapter({
      env: enabledEnv,
      baseUrl: ALLOWED_ORIGIN,
      fetchImpl: async () => jsonResponse({
        servers: [
          { id: 's1', name: 'leaked_server', metadata: { tenant_id: 'tenant-evil' } },
        ],
      }),
    });
    await assert.rejects(
      () => crossTenantServersAdapter.discoverServers({ tenantId: TENANT_ID }),
      (err) => err.status === 403 && err.code === CONTEXTFORGE_READONLY_ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );

    // envelope 顶层跨租户也拦截
    const crossTenantEnvelopeAdapter = createContextForgeReadOnlyAdapter({
      env: enabledEnv,
      baseUrl: ALLOWED_ORIGIN,
      fetchImpl: async () => jsonResponse({
        tenant_id: 'tenant-wrong-envelope',
        tools: [{ id: 't1', name: 'ok' }],
      }),
    });
    await assert.rejects(
      () => crossTenantEnvelopeAdapter.discoverTools({ tenantId: TENANT_ID }),
      (err) => err.status === 403 && err.code === CONTEXTFORGE_READONLY_ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  });
});

test('零密钥日志脱敏：非 200/网络异常/超时/token 回调异常场景下绝不含哨兵 token 与 Authorization 明文', async () => {
  await withNoRealGlobalFetch(async () => {
    const SENTINEL_TOKEN = 'cf_sentinel_tok_9f8e7d6c5b4a_do_not_leak';
    const baseEnv = {
      [CONTEXTFORGE_ADAPTER_ENABLED_ENV]: 'true',
      [CONTEXTFORGE_ALLOWED_ORIGINS_ENV]: ALLOWED_ORIGIN,
    };

    const assertNoLeak = (label, value) => {
      const serialized = typeof value === 'string' ? value : JSON.stringify(value);
      assert.equal(serialized.includes(SENTINEL_TOKEN), false, `${label} leaked sentinel token`);
      assert.equal(/authorization/i.test(serialized), false, `${label} leaked Authorization literal`);
    };

    // A) 非 200 上游回显了哨兵 token 与 Authorization
    const logsA = [];
    let authHeaderSent = null;
    const adapterA = createContextForgeReadOnlyAdapter({
      env: baseEnv,
      baseUrl: ALLOWED_ORIGIN,
      getAuthToken: async () => SENTINEL_TOKEN,
      onLog: (entry) => logsA.push(entry),
      fetchImpl: async (_url, init) => {
        authHeaderSent = init.headers.Authorization;
        return new Response(
          JSON.stringify({ error: `rejected Authorization: Bearer ${SENTINEL_TOKEN}` }),
          { status: 401, headers: { 'content-type': 'application/json' } },
        );
      },
    });
    const healthA = await adapterA.checkHealth({ tenantId: TENANT_ID });
    assert.equal(authHeaderSent, `Bearer ${SENTINEL_TOKEN}`);
    assert.equal(healthA.healthy, false);
    assert.equal(healthA.httpStatus, 401);
    assertNoLeak('healthA result', healthA);
    assertNoLeak('healthA logs', logsA);

    let errA = null;
    try {
      await adapterA.discoverTools({ tenantId: TENANT_ID });
    } catch (err) {
      errA = err;
    }
    assert.ok(errA instanceof ContextForgeReadOnlyError);
    assertNoLeak('discoverTools 401 message', errA.message);
    assertNoLeak('discoverTools 401 details', errA.details ?? {});
    assertNoLeak('discoverTools 401 logs', logsA);

    // B) fetch 抛错且异常文本携带哨兵 token 与 Authorization
    const logsB = [];
    const adapterB = createContextForgeReadOnlyAdapter({
      env: baseEnv,
      baseUrl: ALLOWED_ORIGIN,
      getAuthToken: () => SENTINEL_TOKEN,
      onLog: (entry) => logsB.push(entry),
      fetchImpl: async () => {
        throw new Error(`ECONNREFUSED while sending Authorization: Bearer ${SENTINEL_TOKEN}`);
      },
    });
    const healthB = await adapterB.checkHealth({ tenantId: TENANT_ID });
    assert.equal(healthB.healthy, false);
    assert.equal(healthB.errorCode, CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_NETWORK_ERROR);
    assertNoLeak('healthB result', healthB);
    assertNoLeak('healthB logs', logsB);

    let errB = null;
    try {
      await adapterB.discoverServers({ tenantId: TENANT_ID });
    } catch (err) {
      errB = err;
    }
    assert.ok(errB instanceof ContextForgeReadOnlyError);
    assertNoLeak('discoverServers network error message', errB.message);
    assertNoLeak('discoverServers network error details', errB.details ?? {});
    assertNoLeak('discoverServers network logs', logsB);

    // C) 超时场景
    const logsC = [];
    const adapterC = createContextForgeReadOnlyAdapter({
      env: baseEnv,
      baseUrl: ALLOWED_ORIGIN,
      getAuthToken: () => SENTINEL_TOKEN,
      onLog: (entry) => logsC.push(entry),
      fetchImpl: async (_url, init) => new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          const abortErr = new Error(`aborted Authorization: Bearer ${SENTINEL_TOKEN}`);
          abortErr.name = 'AbortError';
          reject(abortErr);
        });
      }),
    });
    const healthC = await adapterC.checkHealth({ tenantId: TENANT_ID, timeoutMs: 20 });
    assert.equal(healthC.healthy, false);
    assert.equal(healthC.errorCode, CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_TIMEOUT);
    assertNoLeak('healthC result', healthC);
    assertNoLeak('healthC logs', logsC);

    // D) getAuthToken 回调自身抛含哨兵 token 异常
    const adapterD = createContextForgeReadOnlyAdapter({
      env: baseEnv,
      baseUrl: ALLOWED_ORIGIN,
      getAuthToken: () => {
        throw new Error(`vault read failed for Authorization=${SENTINEL_TOKEN}`);
      },
      fetchImpl: async () => jsonResponse({ status: 'ok' }),
    });
    let errD = null;
    try {
      await adapterD.discoverTools({ tenantId: TENANT_ID });
    } catch (err) {
      errD = err;
    }
    assert.ok(errD instanceof ContextForgeReadOnlyError);
    assert.equal(errD.code, CONTEXTFORGE_READONLY_ERROR_CODES.AUTH_TOKEN_ERROR);
    assertNoLeak('token error message', errD.message);
    assertNoLeak('token error details', errD.details ?? {});

    // E) 直接验证脱敏辅助函数与日志格式化函数
    const sanitizedText = sanitizeContextForgeText(
      `upstream failed Authorization: Bearer ${SENTINEL_TOKEN} token=${SENTINEL_TOKEN}`,
      [SENTINEL_TOKEN],
    );
    assertNoLeak('sanitizeContextForgeText', sanitizedText);
    const formattedLog = formatContextForgeLogEntry(
      {
        level: 'error',
        action: 'health',
        tenantId: TENANT_ID,
        endpointPath: '/health',
        httpStatus: 500,
        latencyMs: 12,
        outcome: 'error',
        errorCode: CONTEXTFORGE_READONLY_ERROR_CODES.UPSTREAM_HTTP_ERROR,
        message: `Authorization: Bearer ${SENTINEL_TOKEN}`,
      },
      [SENTINEL_TOKEN],
    );
    assertNoLeak('formatContextForgeLogEntry', formattedLog);
  });
});

test('P1 向后兼容：context-forge-adapter.ts 既有 P1 工厂默认 disabled 语义零变更', async () => {
  await withNoRealGlobalFetch(async () => {
    const p1Adapter = createContextForgeAdapter('context-forge@1.1.4', {
      [CONTEXTFORGE_ADAPTER_ENABLED_ENV]: 'true',
    });
    assert.equal(p1Adapter.mode, 'disabled');
    const info = p1Adapter.describe();
    assert.equal(info.available, false);
    assert.equal(info.failClosed, true);
    assert.equal(info.externalSystemCalled, false);
    await assert.rejects(
      () => p1Adapter.resolve(),
      (err) => err.status === 503 && err.code === 'CONTEXT_FORGE_ADAPTER_UNAVAILABLE',
    );
  });
});
