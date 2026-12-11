// P0-7（task-67）交付 4：负向与安全证据。
//
// 覆盖：
//   - real 模式 config/SecretRef/凭证明文拒绝/mock 生产守卫；
//   - HTTP 超时、401 鉴权失败、5xx 读重试、写不重试、非法响应；
//   - 写失败/查询超时 → 不误报成功、不改状态；
//   - 审计不可用 → fail-closed（写前不落审计则不写）；
//   - 限流；
// 真实 ERP 联调 **NOT RUN**：所有 HTTP 用例都注入 fake fetch，不访问网络。
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createErpAdapter,
  createErpMockDataSource,
  createErpRateLimiter,
  ERP_ERROR_CODES,
  ERP_MOCK_FIXTURE_IDS,
} from '../src/integrations/erp-index.ts';
import { createEnvSecretResolver } from '../src/integrations/erp-secret.ts';
import {
  createAllowAuthorizer,
  createFakeFetch,
  createFlakyAuditSink,
  httpResponse,
} from './fixtures/erp-pdp.mjs';

const ACTOR = { subjectId: 'u-kitting-1', kind: 'human', tenantId: 'tenant-a', roles: ['kitting-operator'] };
const TOKEN = 'super-secret-token-value';
const WORK_ORDER_ROW = {
  sfb01: 'WO-HTTP-001', sfb02: '1', sfb04: '2', sfb05: 'FG-HTTP', sfb07: 'A', sfb08: 10,
  sfb13: '2026-12-01', sfb22: 'SO-1', sfb221: '1', sfb23: 'Y', sfb102: 'L1', sfbacti: 'Y',
};

function realSettings(overrides = {}) {
  return {
    mode: 'real',
    tenantId: 'tenant-a',
    baseUrl: 'https://erp.test.invalid',
    auth: { type: 'apiKey', apiKey: { scheme: 'env', name: 'ERP_API_KEY' }, apiKeyHeader: 'x-api-key' },
    endpoints: {
      workOrder: '/api/erp/work-orders/{workOrderNo}',
      materials: '/api/erp/work-orders/{workOrderNo}/materials',
      inventory: '/api/erp/inventory/availability',
      updateStatus: '/api/erp/work-orders/{workOrderNo}/status',
    },
    timeoutMs: 60,
    retry: { maxRetries: 2, baseDelayMs: 1 },
    rateLimit: { maxRequests: 20, windowMs: 1000 },
    requireWriteApproval: false,
    ...overrides,
  };
}

function realAdapter({ fetchImpl, settings = {}, env = {}, ...rest } = {}) {
  return createErpAdapter({
    settings: realSettings(settings),
    secretResolver: createEnvSecretResolver({ ERP_API_KEY: TOKEN, ...env }),
    fetchImpl,
    authorizer: createAllowAuthorizer(),
    sleep: async () => {},
    nodeEnv: 'test',
    // task-83：本文件覆盖 legacy HTTP 写路径（SSH 程序写见 p07-erp-ssh-program.test.mjs）。
    writeBackend: 'db-update',
    ...rest,
  });
}

test('配置安全：real 缺 baseUrl/认证拒绝；凭证明文拒绝；生产环境 mock 拒绝', () => {
  assert.throws(
    () => createErpAdapter({ settings: { mode: 'real', baseUrl: null, auth: null }, nodeEnv: 'test' }),
    (error) => error.code === ERP_ERROR_CODES.CONFIG_INVALID,
  );
  assert.throws(
    () => createErpAdapter({
      env: {
        ERP_ADAPTER_MODE: 'real',
        ERP_BASE_URL: 'https://erp.test.invalid',
        ERP_AUTH_TYPE: 'apikey',
        ERP_API_KEY: TOKEN,
        ERP_API_KEY_SECRET: 'env:ERP_API_KEY',
      },
    }),
    (error) => error.code === ERP_ERROR_CODES.CONFIG_INVALID && /plaintext ERP credentials/.test(error.message),
  );
  assert.throws(
    () => createErpAdapter({ nodeEnv: 'production' }),
    (error) => error.code === ERP_ERROR_CODES.MOCK_FORBIDDEN_IN_PRODUCTION,
  );
  // 生产显式允许 mock 才继续（审计例外由运维显式开启）。
  const allowed = createErpAdapter({ nodeEnv: 'production', env: { ERP_ALLOW_MOCK_IN_PRODUCTION: 'true' } });
  assert.equal(allowed.mode, 'mock');
});

test('SecretRef：只解析引用、凭证进入请求头、错误/配置视图不泄漏凭证', async () => {
  let capturedHeaders = null;
  const fetchImpl = createFakeFetch(({ headers }) => {
    capturedHeaders = headers;
    return httpResponse(200, { data: WORK_ORDER_ROW });
  });
  const adapter = realAdapter({ fetchImpl });
  const result = await adapter.callTool('erp.query_work_order', { workOrderNo: 'WO-HTTP-001' }, { actor: ACTOR });
  assert.equal(result.isError, false, JSON.stringify(result.structuredContent));
  assert.equal(result.structuredContent.adapterMode, 'real');
  assert.equal(result.structuredContent.fixture, null);
  assert.equal(capturedHeaders['x-api-key'], TOKEN);

  // 配置视图只有引用名，没有值。
  assert.equal(JSON.stringify(adapter.configView).includes(TOKEN), false);
  assert.deepEqual(adapter.configView.apiKeyRef, 'env:ERP_API_KEY');
  assert.equal(adapter.configView.mode, 'real');

  // 引用缺失 → ERP_SECRET_UNRESOLVED，且错误文本不含任何凭证。
  const adapterMissing = createErpAdapter({
    settings: realSettings(),
    secretResolver: createEnvSecretResolver({}),
    fetchImpl: createFakeFetch(() => httpResponse(200, {})),
    nodeEnv: 'test',
  });
  const failed = await adapterMissing.callTool('erp.query_work_order', { workOrderNo: 'WO-HTTP-001' }, { actor: ACTOR });
  assert.equal(failed.isError, true);
  assert.equal(failed.structuredContent.error.code, ERP_ERROR_CODES.SECRET_UNRESOLVED);
  assert.equal(JSON.stringify(failed.structuredContent).includes(TOKEN), false);
  assert.equal(JSON.stringify(adapterMissing.configView).includes(TOKEN), false);
});

test('HTTP 超时 → ERP_TIMEOUT（不重试写、读按配置重试）；凭证不进入错误', async () => {
  const fetchImpl = createFakeFetch(({ signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  }));
  const adapter = realAdapter({ fetchImpl, settings: { retry: { maxRetries: 0, baseDelayMs: 1 } }, sleep: async () => {} });
  const started = Date.now();
  const result = await adapter.callTool('erp.query_work_order', { workOrderNo: 'WO-HTTP-001' }, { actor: ACTOR });
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.error.code, ERP_ERROR_CODES.TIMEOUT);
  assert.equal(result.structuredContent.error.retryable, true);
  assert.equal(JSON.stringify(result.structuredContent).includes(TOKEN), false);
  assert.ok(Date.now() - started >= 40, 'timeout must actually wait for the configured deadline');
});

test('HTTP 401 → ERP_AUTH_FAILED（不可重试、只尝试 1 次）；错误不含 token', async () => {
  const fetchImpl = createFakeFetch(() => httpResponse(401, { message: 'unauthorized' }));
  const adapter = realAdapter({ fetchImpl });
  const result = await adapter.callTool('erp.query_work_order', { workOrderNo: 'WO-HTTP-001' }, { actor: ACTOR });
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.error.code, ERP_ERROR_CODES.AUTH_FAILED);
  assert.equal(result.structuredContent.error.retryable, false);
  assert.equal(fetchImpl.calls.length, 1);
  assert.equal(JSON.stringify(result.structuredContent).includes(TOKEN), false);
});

test('HTTP 读失败可重试（503×2 → 200）：最终成功且尝试 3 次', async () => {
  let attempts = 0;
  const fetchImpl = createFakeFetch(() => {
    attempts += 1;
    if (attempts < 3) return httpResponse(503, { message: 'temporarily unavailable' });
    return httpResponse(200, { data: WORK_ORDER_ROW });
  });
  const adapter = realAdapter({ fetchImpl, settings: { retry: { maxRetries: 2, baseDelayMs: 1 } } });
  const result = await adapter.callTool('erp.query_work_order', { workOrderNo: 'WO-HTTP-001' }, { actor: ACTOR });
  assert.equal(result.isError, false, JSON.stringify(result.structuredContent));
  assert.equal(attempts, 3);
  assert.equal(result.structuredContent.workOrder.workOrderNo, 'WO-HTTP-001');
});

test('HTTP 写失败不自动重试（503 只尝试 1 次）、不报成功、审计 FAILED', async () => {
  const fetchImpl = createFakeFetch(({ method }) => {
    if (method === 'GET') return httpResponse(200, { data: WORK_ORDER_ROW });
    return httpResponse(503, { message: 'write unavailable' });
  });
  const adapter = realAdapter({ fetchImpl });
  const result = await adapter.callTool('erp.update_work_order_status', {
    workOrderNo: 'WO-HTTP-001',
    targetStatus: '4',
    idempotencyKey: 'http-write-fail-1',
  }, { actor: ACTOR, approvalId: 'appr-1' });
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.error.code, ERP_ERROR_CODES.UPSTREAM_ERROR);
  const posts = () => fetchImpl.calls.filter((call) => call.method === 'POST').length;
  assert.equal(posts(), 1, 'write requests must never be retried automatically');
  const audit = adapter.auditView();
  assert.equal(audit.verified.valid, true);
  assert.equal(audit.events.filter((event) => event.action === 'erp.work_order.status_change' && event.outcome === 'FAILED').length, 1);
  assert.equal(audit.events.filter((event) => event.outcome === 'SUCCEEDED').length, 0);

  // 失败键再次重放 → 幂等拒绝（人工介入），不会重新写。
  const replay = await adapter.callTool('erp.update_work_order_status', {
    workOrderNo: 'WO-HTTP-001', targetStatus: '4', idempotencyKey: 'http-write-fail-1',
  }, { actor: ACTOR, approvalId: 'appr-1' });
  assert.equal(replay.isError, true);
  assert.equal(replay.structuredContent.error.code, ERP_ERROR_CODES.IDEMPOTENCY_FAILED);
  assert.equal(posts(), 1);
});

test('HTTP 写“假成功”（状态未变为 4）→ ERP_INVALID_RESPONSE，不报成功', async () => {
  const fetchImpl = createFakeFetch(() => httpResponse(200, { data: { ...WORK_ORDER_ROW, sfb04: '2' } }));
  const adapter = realAdapter({ fetchImpl });
  const result = await adapter.callTool('erp.update_work_order_status', {
    workOrderNo: 'WO-HTTP-001', targetStatus: '4', idempotencyKey: 'http-invalid-response',
  }, { actor: ACTOR, approvalId: 'appr-1' });
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.error.code, ERP_ERROR_CODES.INVALID_RESPONSE);
  const audit = adapter.auditView();
  assert.equal(audit.events.filter((event) => event.outcome === 'SUCCEEDED').length, 0);
});

test('mock 注入：查询超时 / 写失败 → 不误报成功、状态不变', async () => {
  const dataSource = createErpMockDataSource();
  const adapter = createErpAdapter({
    dataSource,
    authorizer: createAllowAuthorizer(),
    settings: { requireWriteApproval: false },
  });

  dataSource.injectFailure('erp.query_work_order', 'timeout');
  const query = await adapter.callTool('erp.query_work_order', { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED }, { actor: ACTOR });
  assert.equal(query.isError, true);
  assert.equal(query.structuredContent.error.code, ERP_ERROR_CODES.TIMEOUT);

  dataSource.injectFailure('erp.update_work_order_status', 'write_failed');
  const write = await adapter.callTool('erp.update_work_order_status', {
    workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED, targetStatus: '4', idempotencyKey: 'mock-write-failed',
  }, { actor: ACTOR, approvalId: 'appr-1' });
  assert.equal(write.isError, true);
  assert.equal(write.structuredContent.error.code, ERP_ERROR_CODES.WRITE_FAILED);
  assert.equal(dataSource.statusOf(ERP_MOCK_FIXTURE_IDS.KITTED), '2', 'failed write must not change status');
  assert.equal(dataSource.writes, 0);
});

test('审计不可用 → 写前 fail-closed（不调用 ERP）；写后审计失败 → 不报成功', async () => {
  const beforeSource = createErpMockDataSource();
  const beforeAdapter = createErpAdapter({
    dataSource: beforeSource,
    authorizer: createAllowAuthorizer(),
    settings: { requireWriteApproval: false },
    auditSink: createFlakyAuditSink({ failAfter: 0 }),
  });
  const before = await beforeAdapter.callTool('erp.update_work_order_status', {
    workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED, targetStatus: '4', idempotencyKey: 'audit-fail-before',
  }, { actor: ACTOR });
  assert.equal(before.isError, true);
  assert.equal(before.structuredContent.error.code, ERP_ERROR_CODES.AUDIT_UNAVAILABLE);
  assert.equal(beforeSource.writes, 0, 'no ERP write when the write-ahead audit fails');
  assert.equal(beforeSource.statusOf(ERP_MOCK_FIXTURE_IDS.KITTED), '2');

  const afterSource = createErpMockDataSource();
  const afterAdapter = createErpAdapter({
    dataSource: afterSource,
    authorizer: createAllowAuthorizer(),
    settings: { requireWriteApproval: false },
    auditSink: createFlakyAuditSink({ failAfter: 1 }),
  });
  const after = await afterAdapter.callTool('erp.update_work_order_status', {
    workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED, targetStatus: '4', idempotencyKey: 'audit-fail-after',
  }, { actor: ACTOR });
  assert.equal(after.isError, true);
  assert.equal(after.structuredContent.error.code, ERP_ERROR_CODES.AUDIT_UNAVAILABLE);
  // 契约 §6.5：写后审计失败不得报成功；ERP 侧可能已变更，需对账（这里断言状态已变、但调用方只见失败）。
  assert.equal(afterSource.statusOf(ERP_MOCK_FIXTURE_IDS.KITTED), '4');
});

test('限流：窗口内第 N+1 次请求等待窗口释放（可注入时钟）', async () => {
  let clock = 0;
  const sleeps = [];
  const limiter = createErpRateLimiter({ maxRequests: 2, windowMs: 1000 }, {
    now: () => clock,
    sleep: async (ms) => { sleeps.push(ms); clock += ms; },
  });
  await limiter.acquire();
  await limiter.acquire();
  assert.equal(sleeps.length, 0);
  await limiter.acquire();
  assert.deepEqual(sleeps, [1000]);
  // 等待后旧窗口已过期，只剩本次请求占用窗口。
  assert.equal(limiter.used(), 1);

  // transport 集成：maxRequests=1 时第二次 HTTP 请求触发等待。
  let nowMs = 10_000;
  const transportSleeps = [];
  const fetchImpl = createFakeFetch(() => httpResponse(200, { data: WORK_ORDER_ROW }));
  const adapter = realAdapter({
    fetchImpl,
    settings: { rateLimit: { maxRequests: 1, windowMs: 1000 } },
    now: () => nowMs,
    sleep: async (ms) => { transportSleeps.push(ms); nowMs += ms; },
  });
  await adapter.callTool('erp.query_work_order', { workOrderNo: 'WO-HTTP-001' }, { actor: ACTOR });
  await adapter.callTool('erp.query_work_order', { workOrderNo: 'WO-HTTP-001' }, { actor: ACTOR });
  assert.equal(transportSleeps.length, 1);
  assert.equal(transportSleeps[0], 1000);
});

test('HTTP 非 JSON / 缺字段 → ERP_INVALID_RESPONSE（fail-closed，不猜字段）', async () => {
  const notJson = realAdapter({ fetchImpl: createFakeFetch(() => httpResponse(200, 'not-json')) });
  const badBody = await notJson.callTool('erp.query_work_order', { workOrderNo: 'WO-HTTP-001' }, { actor: ACTOR });
  assert.equal(badBody.isError, true);
  assert.equal(badBody.structuredContent.error.code, ERP_ERROR_CODES.INVALID_RESPONSE);

  const missingField = realAdapter({ fetchImpl: createFakeFetch(() => httpResponse(200, { data: { sfb04: '2' } })) });
  const mapped = await missingField.callTool('erp.query_work_order', { workOrderNo: 'WO-HTTP-001' }, { actor: ACTOR });
  assert.equal(mapped.isError, true);
  assert.equal(mapped.structuredContent.error.code, ERP_ERROR_CODES.INVALID_RESPONSE);
  assert.equal(mapped.structuredContent.error.details.field, 'sfb01');
});
