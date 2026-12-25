// P0-7 前置 / task-68 交付 1：ERP MCP 传输 + 工具级授权（mock + 假策略库/假决策库）。
//
// 覆盖：
//   1) 协议子集：initialize / notifications/initialized / ping / tools/list / tools/call / 未知方法 / 非法请求；
//   2) 工具门 PDP：读/写工具都必须有 authorizer；allow → adapter 调用；deny → `ERP_TOOL_DENIED` 且不触达 adapter；
//   3) 决策落库：每次 tools/call 写 `authorization_decisions`（`ad_erp_<32hex>` 内容寻址 + ON CONFLICT）；
//      写工具另写写门行（action=`erp.update_work_order_status`，resource=`erp.work-order:<no>`）；
//   4) 生产装配：`buildGovernanceApp()` 注册 POST/GET/DELETE `/api/v1/integrations/erp/mcp`（懒构造不阻断启动）；
//   5) HTTP 传输：Fastify inject 走 JSON-RPC；无 actor 401 fail-closed；GET 405（不提供 SSE）；
//   6) stdio 真入口：子进程 initialize + tools/list 可见 5 工具；无 actor 的 tools/call fail-closed。
//
// 真实性边界：ERP 为 mock fixture；PDP 为假策略库；决策库为内存假 DB（记录 SQL/参数）。
// 真实 Postgres 落库见 `p07-erp-mcp-decisions-db.test.mjs`；真实 ERP/DSH GUI 注册 NOT RUN。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import Fastify from 'fastify';
import {
  ERP_DECISION_ID_PREFIX,
  ERP_MCP_HTTP_PATH,
  ERP_MCP_PROTOCOL_VERSION,
  ERP_TOOL_ACTION,
  ERP_MOCK_FIXTURE_IDS,
  ERP_ERROR_CODES,
  createErpAdapter,
  createErpMcpRuntime,
  createErpMcpServer,
  createErpMockDataSource,
  createDenyAllErpToolAuthorizer,
  createObligationApprovalPolicy,
  createPdpErpToolAuthorizer,
  createPdpErpWriteAuthorizer,
  createRecordingErpWriteAuthorizer,
  erpDecisionIdOf,
  erpMcpToolListings,
  erpToolResource,
  registerErpMcpRoutes,
} from '../src/integrations/erp-index.ts';
import { createFakePolicyDb } from './fixtures/erp-pdp.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const GOVERNANCE_DIR = join(HERE, '..');
const STDIO_ENTRY = join(GOVERNANCE_DIR, 'src/integrations/erp-mcp-stdio.ts');
const ACTOR = { subjectId: 'u-mcp-1', tenantId: 'tenant-a', kind: 'human', roles: ['kitting-operator'] };

process.env.AUTH_DISABLED = 'true';

/* ==================== 假策略库 / 假决策库 ==================== */

const POLICY_ROWS = [
  { id: 1, subject: 'kitting-operator', resource: 'erp-tool:*', action: ERP_TOOL_ACTION, data_scope: null, effect: 'allow' },
  { id: 2, subject: 'kitting-operator', resource: 'erp.work-order:*', action: 'erp.update_work_order_status', data_scope: null, effect: 'allow' },
  { id: 3, subject: 'blocked-operator', resource: 'erp-tool:*', action: ERP_TOOL_ACTION, data_scope: null, effect: 'deny' },
];

/** 与 `pep.ts` / `session-authz-decision.ts` 同插入列形状的内存决策库（记录 SQL/参数，主键去重）。 */
function createFakeDecisionDb() {
  const policyDb = createFakePolicyDb(POLICY_ROWS);
  const rows = new Map();
  const statements = [];
  return {
    policyDb,
    rows,
    statements,
    async query(text, values = []) {
      if (!/authorization_decisions/i.test(String(text))) return policyDb.query(text, values);
      statements.push({ text: String(text), values });
      const id = values[0];
      if (rows.has(id)) return { rows: [], rowCount: 0 };
      const row = {
        id,
        subject: values[1],
        resource: values[2],
        action: values[3],
        environment: JSON.parse(values[4]),
        policy_version: values[5],
        decision: values[6],
        reason: values[7],
        tenant_id: values[8],
        subject_kind: values[9],
        request_id: values[10],
        policy_digest: values[11],
        request_hash: values[12],
        resource_digest: values[13],
        obligations: values[14] ? JSON.parse(values[14]) : null,
      };
      rows.set(id, row);
      return { rows: [row], rowCount: 1 };
    },
    rowsFor(requestId) {
      return [...rows.values()].filter((row) => row.request_id === requestId);
    },
  };
}

function setup(options = {}) {
  const dataSource = createErpMockDataSource();
  const decisionDb = createFakeDecisionDb();
  const runtimeOptions = options.runtimeOptions ?? {};
  // task-81：默认审批校验器 join 真实 `approval` 表；本文件是假 DB（无该表），
  // 因此写链用例显式注入审批校验器，保持工具门/写门/审批钩子三段语义可测。
  // 默认 DB 校验的负向矩阵见 `p07-erp-write-approval-idempotency.test.mjs`。
  const adapter = runtimeOptions.adapter ?? createErpAdapter({
    dataSource,
    env: { ERP_ADAPTER_MODE: 'mock', ERP_REQUIRE_WRITE_APPROVAL: 'true', NODE_ENV: 'test' },
    nodeEnv: 'test',
    authorizer: createRecordingErpWriteAuthorizer(
      createPdpErpWriteAuthorizer({ db: decisionDb }),
      { db: decisionDb },
    ),
    approvalPolicy: createObligationApprovalPolicy({ requireApproval: true, validateApprovalId: () => true }),
  });
  const runtime = createErpMcpRuntime({
    db: decisionDb,
    dataSource,
    env: { ERP_ADAPTER_MODE: 'mock', ERP_REQUIRE_WRITE_APPROVAL: 'true', NODE_ENV: 'test' },
    nodeEnv: 'test',
    adapter,
    ...runtimeOptions,
  });
  return { runtime, decisionDb, dataSource, adapter };
}

let requestCounter = 0;
function call(runtime, name, args, context = {}) {
  requestCounter += 1;
  return runtime.server.handle(
    { jsonrpc: '2.0', id: requestCounter, method: 'tools/call', params: { name, arguments: args } },
    { actor: ACTOR, requestId: `req-${requestCounter}`, ...context },
  );
}

/* ==================== 协议面 ==================== */

test('MCP tools/list：5 工具、read/write 注解与 inputSchema 与契约 §4.1 一致', async () => {
  const { runtime } = setup();
  try {
    const listed = await runtime.server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { actor: ACTOR, requestId: 'req-tools' });
    const tools = listed.result.tools;
    assert.equal(tools.length, 5);
    for (const tool of tools) {
      assert.deepEqual(Object.keys(tool.inputSchema).sort(), ['additionalProperties', 'properties', 'required', 'type']);
      assert.equal(tool.inputSchema.type, 'object');
      assert.equal(tool.inputSchema.additionalProperties, false);
      assert.equal(tool._meta['eaagp/toolKind'], tool._meta['eaagp/write'] ? 'write' : 'read');
      assert.equal(tool.annotations.readOnlyHint, !tool._meta['eaagp/write']);
    }
    const write = tools.find((tool) => tool.name === 'erp.update_work_order_status');
    assert.equal(write._meta['eaagp/write'], true);
    // task-84：targetStatus 可选（程序决定目标）。
    assert.deepEqual(write.inputSchema.required, ['workOrderNo', 'idempotencyKey']);
    assert.equal(runtime.server.serverInfo.name, 'eaagp-erp-adapter');
    // 与库面工具定义同源（不手写第二份 schema）。
    assert.deepEqual(erpMcpToolListings().map((tool) => tool.name), tools.map((tool) => tool.name));
  } finally {
    await runtime.close();
  }
});

test('initialize / notifications / ping / 未知方法 / 非法请求', async () => {
  const { runtime } = setup();
  try {
    const context = { actor: ACTOR, requestId: 'req-protocol' };
    const init = await runtime.server.handle({
      jsonrpc: '2.0', id: 'init-1', method: 'initialize',
      params: { protocolVersion: ERP_MCP_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'test', version: '0' } },
    }, context);
    assert.equal(init.id, 'init-1');
    assert.equal(init.result.protocolVersion, ERP_MCP_PROTOCOL_VERSION);
    assert.deepEqual(init.result.capabilities, { tools: { listChanged: false } });
    assert.equal(init.result.serverInfo.name, 'eaagp-erp-adapter');
    assert.match(init.result.instructions, /mock/);

    // 不支持的协议版本 → 回落到 server 最新版本（客户端可自行断开）。
    const old = await runtime.server.handle({
      jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' },
    }, context);
    assert.equal(old.result.protocolVersion, ERP_MCP_PROTOCOL_VERSION);

    assert.equal(await runtime.server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }, context), null);
    const ping = await runtime.server.handle({ jsonrpc: '2.0', id: 3, method: 'ping' }, context);
    assert.deepEqual(ping.result, {});

    const unknown = await runtime.server.handle({ jsonrpc: '2.0', id: 4, method: 'resources/list' }, context);
    assert.equal(unknown.error.code, -32601);
    const invalid = await runtime.server.handle({ id: 5, method: 'tools/list' }, context);
    assert.equal(invalid.error.code, -32600);
    const noName = await runtime.server.handle({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: {} }, context);
    assert.equal(noName.error.code, -32602);
    const batch = await runtime.server.handle([
      { jsonrpc: '2.0', id: 7, method: 'ping' },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
    ], context);
    assert.equal(Array.isArray(batch), true);
    assert.equal(batch.length, 1);
  } finally {
    await runtime.close();
  }
});

/* ==================== F-02：模式标注（成功/错误/拒绝） ==================== */

test('F-02 MCP 成功/错误/工具门拒绝/未知工具结果统一带 _meta.adapterMode 与 fixture', async () => {
  const { runtime } = setup();
  try {
    const ok = await call(runtime, 'erp.query_work_order', { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED }, { requestId: 'req-meta-ok' });
    assert.deepEqual(ok.result.structuredContent._meta, { adapterMode: 'mock', fixture: 'kitted' });

    const missing = await call(runtime, 'erp.query_work_order', { workOrderNo: 'WO-NOT-EXIST-999' }, { requestId: 'req-meta-missing' });
    assert.equal(missing.result.isError, true);
    assert.equal(missing.result.structuredContent._meta.adapterMode, 'mock');
    assert.equal(missing.result.structuredContent._meta.fixture, null);
    assert.equal(missing.result.structuredContent.error.details.adapterMode, 'mock');

    const denied = await call(
      runtime,
      'erp.query_work_order',
      { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED },
      { actor: { ...ACTOR, subjectId: 'u-nobody-meta', roles: [] }, requestId: 'req-meta-denied' },
    );
    assert.equal(denied.result.structuredContent.error.code, ERP_ERROR_CODES.TOOL_DENIED);
    assert.equal(denied.result.structuredContent._meta.adapterMode, 'mock');
    assert.equal(denied.result.structuredContent._meta.fixture, null);
    assert.equal(denied.result.structuredContent.error.details.adapterMode, 'mock');

    const unknown = await call(runtime, 'erp.nope', {}, { requestId: 'req-meta-unknown' });
    assert.equal(unknown.result.structuredContent.error.code, ERP_ERROR_CODES.TOOL_NOT_FOUND);
    assert.equal(unknown.result.structuredContent._meta.adapterMode, 'mock');
    assert.equal(unknown.result.structuredContent.error.details.adapterMode, 'mock');
  } finally {
    await runtime.close();
  }
});

/* ==================== 读工具授权 + 决策落库 ==================== */

test('读工具 allow：PDP 工具门 PERMIT → mock 结果 + authorization_decisions 行', async () => {
  const { runtime, decisionDb } = setup();
  try {
    const result = await call(runtime, 'erp.query_work_order', { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED }, { requestId: 'req-read-allow' });
    assert.equal(result.result.isError, false, JSON.stringify(result.result.structuredContent));
    assert.equal(result.result.structuredContent.adapterMode, 'mock');
    assert.equal(result.result.structuredContent.fixture, 'kitted');

    const rows = decisionDb.rowsFor('req-read-allow');
    assert.equal(rows.length, 1);
    const row = rows[0];
    assert.equal(row.action, ERP_TOOL_ACTION);
    assert.equal(row.resource, erpToolResource('erp.query_work_order'));
    assert.match(row.id, new RegExp(`^${ERP_DECISION_ID_PREFIX}[0-9a-f]{32}$`));
    assert.equal(row.subject, 'u-mcp-1');
    assert.equal(row.tenant_id, 'tenant-a');
    assert.equal(row.subject_kind, 'human');
    assert.equal(row.decision, 'PERMIT');
    assert.equal(row.reason, 'EXPLICIT_ALLOW');
    assert.match(row.policy_version, /^pol_[0-9a-f]{16}$/);
    assert.match(row.policy_digest, /^sha256:[0-9a-f]{64}$/);
    assert.equal(row.environment.source, 'p07.erp.mcp');
    assert.equal(row.environment.toolName, 'erp.query_work_order');
    assert.equal(row.environment.toolKind, 'read');
    assert.equal(row.environment.decisionSource, 'tool');
    assert.equal(row.environment.adapterMode, 'mock');
  } finally {
    await runtime.close();
  }
});

test('读工具 deny：无匹配策略 → ERP_TOOL_DENIED，写 DENY 决策行，且不触达 Adapter（无审计事件）', async () => {
  const { runtime, decisionDb } = setup();
  try {
    const actor = { ...ACTOR, subjectId: 'u-nobody', roles: [] };
    const result = await call(runtime, 'erp.query_work_order', { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED }, { actor, requestId: 'req-read-deny' });
    assert.equal(result.result.isError, true);
    assert.equal(result.result.structuredContent.error.code, ERP_ERROR_CODES.TOOL_DENIED);
    assert.equal(result.result.structuredContent.error.status, 403);
    assert.equal(result.result.structuredContent.error.details.reasonCode, 'NO_ROLE_ASSIGNMENT');
    const rows = decisionDb.rowsFor('req-read-deny');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].decision, 'DENY');
    assert.equal(rows[0].reason, 'NO_ROLE_ASSIGNMENT');
    // 未触达 Adapter：ERP 审计链为空（读工具只在执行时写审计）。
    assert.deepEqual(runtime.adapter.auditView().events, []);
  } finally {
    await runtime.close();
  }
});

/* ==================== 写工具：工具门 + 写门 + 审批 ==================== */

test('写工具 allow：工具门 + 写门各写一条 PERMIT（同一 request_id），ERP 写成功', async () => {
  const { runtime, decisionDb, dataSource } = setup();
  try {
    const result = await call(runtime, 'erp.update_work_order_status', {
      workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED,
      targetStatus: '4',
      idempotencyKey: 'mcp-write-allow-1',
      approvalId: 'appr-mcp-1',
    }, { requestId: 'req-write-allow' });
    assert.equal(result.result.isError, false, JSON.stringify(result.result.structuredContent));
    assert.equal(result.result.structuredContent.changed, true);
    assert.equal(dataSource.writes, 1);
    assert.equal(dataSource.statusOf(ERP_MOCK_FIXTURE_IDS.KITTED), '4');

    const rows = decisionDb.rowsFor('req-write-allow');
    assert.equal(rows.length, 2);
    const toolRow = rows.find((row) => row.action === ERP_TOOL_ACTION);
    const writeRow = rows.find((row) => row.action === 'erp.update_work_order_status');
    assert.ok(toolRow, 'tool-gate decision must be recorded');
    assert.ok(writeRow, 'write-gate decision must be recorded');
    assert.equal(toolRow.resource, erpToolResource('erp.update_work_order_status'));
    assert.equal(writeRow.resource, `erp.work-order:${ERP_MOCK_FIXTURE_IDS.KITTED}`);
    assert.equal(writeRow.decision, 'PERMIT');
    assert.equal(writeRow.environment.decisionSource, 'write');
    assert.equal(writeRow.environment.workOrderNo, ERP_MOCK_FIXTURE_IDS.KITTED);
    // ERP 审计事件携带同一个 PDP decisionId（工具门与写门之外，写门即授权写的那次求值）。
    assert.equal(runtime.adapter.auditView().verified.valid, true);
    assert.equal(runtime.adapter.auditView().events.some((event) => event.action === 'erp.work_order.status_change'), true);
  } finally {
    await runtime.close();
  }
});

test('M4-B2 写门记录：服务端 runtimeActor 六字段（含非空 grantId/delegatedBy）透传写入 environment', async () => {
  const decisionDb = createFakeDecisionDb();
  const runtimeActor = {
    runtimeIdentity: 'runtime:node:node-unit',
    tenantId: 'tenant-a',
    sessionId: 'ses.unit',
    taskId: 'run.unit',
    grantId: 'grant.unit',
    delegatedBy: 'u.owner',
  };
  const authorizer = createRecordingErpWriteAuthorizer({
    authorize: async () => ({
      effect: 'PERMIT',
      reasonCode: 'EXPLICIT_ALLOW',
      decisionId: 'dec_unit_write_runtime_actor',
      policyId: null,
      policyVersion: 'pol_unit',
      policyDigest: `sha256:${'b'.repeat(64)}`,
      grantId: 'grant.unit',
      revocationEpoch: 3,
      grantStatus: 'ACTIVE',
      grantRevision: 1,
      obligations: { approvalRequired: false },
    }),
  }, { db: decisionDb });
  const decision = await authorizer.authorize({
    actor: ACTOR,
    grantId: 'grant.unit',
    workOrderNo: 'WO-UNIT-RA-001',
    fromStatus: '2',
    targetStatus: '4',
    reason: 'unit runtime actor',
    idempotencyKey: 'unit-ra-idem-1',
    adapterMode: 'mock',
    requestId: 'req-unit-write-runtime-actor',
    runtimeActor,
  });
  assert.equal(decision.effect, 'PERMIT');
  const rows = decisionDb.rowsFor('req-unit-write-runtime-actor');
  assert.equal(rows.length, 1);
  const [row] = rows;
  assert.equal(row.action, 'erp.update_work_order_status');
  assert.equal(row.environment.decisionSource, 'write');
  assert.deepEqual(row.environment.runtimeActor, runtimeActor);
  assert.equal(row.environment.sessionId, runtimeActor.sessionId);
  assert.equal(row.environment.taskRunId, runtimeActor.taskId);
  assert.equal(row.environment.grantId, runtimeActor.grantId);
});

test('写工具 deny（工具门）：ERP_TOOL_DENIED，不写 ERP；只有 1 条 DENY 决策行', async () => {
  const { runtime, decisionDb, dataSource } = setup();
  try {
    const actor = { ...ACTOR, subjectId: 'u-blocked', roles: ['blocked-operator'] };
    const result = await call(runtime, 'erp.update_work_order_status', {
      workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED,
      targetStatus: '4',
      idempotencyKey: 'mcp-write-deny-1',
      approvalId: 'appr-mcp-deny',
    }, { actor, requestId: 'req-write-deny' });
    assert.equal(result.result.isError, true);
    assert.equal(result.result.structuredContent.error.code, ERP_ERROR_CODES.TOOL_DENIED);
    assert.equal(result.result.structuredContent.error.details.reasonCode, 'EXPLICIT_DENY');
    assert.equal(dataSource.writes, 0);
    assert.equal(dataSource.statusOf(ERP_MOCK_FIXTURE_IDS.KITTED), '2');
    const rows = decisionDb.rowsFor('req-write-deny');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].decision, 'DENY');
    assert.equal(rows[0].action, ERP_TOOL_ACTION);
  } finally {
    await runtime.close();
  }
});

test('写工具审批缺失：工具门/写门 PERMIT 决策已落库，但 ERP_WRITE_APPROVAL_REQUIRED 且不写', async () => {
  const { runtime, decisionDb, dataSource } = setup();
  try {
    const result = await call(runtime, 'erp.update_work_order_status', {
      workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED,
      targetStatus: '4',
      idempotencyKey: 'mcp-write-no-approval',
    }, { requestId: 'req-write-no-approval' });
    assert.equal(result.result.isError, true);
    assert.equal(result.result.structuredContent.error.code, ERP_ERROR_CODES.WRITE_APPROVAL_REQUIRED);
    assert.equal(dataSource.writes, 0);
    const rows = decisionDb.rowsFor('req-write-no-approval');
    assert.equal(rows.length, 2, 'both PDP evaluations happened before the approval hook');
    assert.deepEqual(rows.map((row) => row.decision), ['PERMIT', 'PERMIT']);
  } finally {
    await runtime.close();
  }
});

test('PDP 不可用（authorizer 缺省）：tools/call 一律 AUTHORIZATION_UNAVAILABLE，不触达 Adapter', async () => {
  const dataSource = createErpMockDataSource();
  const adapterServer = createErpMcpServer({ adapter: createErpMcpRuntime({ db: null, dataSource, env: { ERP_ADAPTER_MODE: 'mock' }, nodeEnv: 'test' }).adapter });
  try {
    const result = await adapterServer.callTool('erp.query_work_order', { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED }, { actor: ACTOR, requestId: 'req-no-authz' });
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.error.code, ERP_ERROR_CODES.AUTHORIZATION_UNAVAILABLE);
    assert.equal(dataSource.writes, 0);
  } finally {
    await adapterServer.close();
  }
});

test('决策落库失败：fail-closed（AUTHORIZATION_UNAVAILABLE），工具不执行', async () => {
  const dataSource = createErpMockDataSource();
  const runtime = createErpMcpRuntime({
    db: createFakeDecisionDb(),
    dataSource,
    env: { ERP_ADAPTER_MODE: 'mock' },
    nodeEnv: 'test',
    decisions: { record: async () => { throw new Error('audit store down'); } },
  });
  try {
    const result = await call(runtime, 'erp.query_work_order', { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED }, { requestId: 'req-decision-down' });
    assert.equal(result.result.isError, true);
    assert.equal(result.result.structuredContent.error.code, ERP_ERROR_CODES.AUTHORIZATION_UNAVAILABLE);
    assert.equal(result.result.structuredContent.error.details.reasonCode, 'DECISION_STORE_UNAVAILABLE');
    assert.deepEqual(runtime.adapter.auditView().events, []);
  } finally {
    await runtime.close();
  }
});

test('决策 id 内容寻址 + ON CONFLICT：同 requestId/幂等键重放不重复写行；SQL 含必需列与去重子句', async () => {
  const { runtime, decisionDb } = setup();
  try {
    await call(runtime, 'erp.query_work_order', { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED }, { requestId: 'req-idem-read' });
    await call(runtime, 'erp.query_work_order', { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED }, { requestId: 'req-idem-read' });
    const rows = decisionDb.rowsFor('req-idem-read');
    assert.equal(rows.length, 1, 'identical request must not duplicate the decision row');
    assert.equal(rows[0].id, erpDecisionIdOf({
      tenantId: 'tenant-a', subject: 'u-mcp-1', action: ERP_TOOL_ACTION,
      resource: erpToolResource('erp.query_work_order'), decision: 'PERMIT', reason: 'EXPLICIT_ALLOW',
      idempotencyKey: null, requestId: 'req-idem-read',
    }));
    const sql = decisionDb.statements.find((statement) => /INSERT INTO authorization_decisions/.test(statement.text)).text;
    assert.match(sql, /ON CONFLICT \(id\) DO NOTHING/);
    for (const column of ['tenant_id', 'subject_kind', 'request_id', 'policy_version', 'policy_digest', 'request_hash', 'obligations']) {
      assert.equal(sql.includes(column), true, `decision insert must write ${column}`);
    }
  } finally {
    await runtime.close();
  }
});

/* ==================== 生产装配 + HTTP 传输 ==================== */

test('生产装配 smoke：buildGovernanceApp 注册 ERP MCP 路由；无租户 dev 身份 401 fail-closed', async () => {
  const { buildGovernanceApp } = await import('../src/index.ts');
  const stubPool = {
    query: async () => ({ rows: [] }),
    connect: async () => { throw new Error('stub pool: 装配期不应取连接'); },
  };
  const app = buildGovernanceApp(stubPool, Fastify({ logger: false }));
  await app.ready();
  try {
    assert.equal(app.hasRoute({ method: 'POST', url: ERP_MCP_HTTP_PATH }), true);
    assert.equal(app.hasRoute({ method: 'GET', url: ERP_MCP_HTTP_PATH }), true);
    assert.equal(app.hasRoute({ method: 'DELETE', url: ERP_MCP_HTTP_PATH }), true);

    // AUTH_DISABLED 注入的 dev 身份没有租户：不猜租户 → 401（不因"已认证"放行工具）。
    process.env.AUTH_DISABLED = 'true';
    const denied = await app.inject({
      method: 'POST',
      url: ERP_MCP_HTTP_PATH,
      payload: { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
    });
    assert.equal(denied.statusCode, 401);
    assert.equal(JSON.parse(denied.body).jsonrpc, '2.0');
  } finally {
    await app.close();
  }
});

test('HTTP 传输：Fastify inject 走 JSON-RPC（initialize/tools/list/tools/call）；GET 405 不提供 SSE', async () => {
  const { runtime } = setup();
  const app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => { req.auth = { userId: ACTOR.subjectId, tenantIds: [ACTOR.tenantId], defaultTenantId: ACTOR.tenantId, roles: ACTOR.roles }; });
  registerErpMcpRoutes(app, createFakeDecisionDb(), { createRuntime: () => runtime });
  await app.ready();
  try {
    const init = await app.inject({
      method: 'POST', url: ERP_MCP_HTTP_PATH,
      payload: { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: ERP_MCP_PROTOCOL_VERSION } },
    });
    assert.equal(init.statusCode, 200);
    assert.equal(JSON.parse(init.body).result.serverInfo.name, 'eaagp-erp-adapter');

    const listed = await app.inject({ method: 'POST', url: ERP_MCP_HTTP_PATH, payload: { jsonrpc: '2.0', id: 2, method: 'tools/list' } });
    assert.equal(JSON.parse(listed.body).result.tools.length, 5);

    const called = await app.inject({
      method: 'POST', url: ERP_MCP_HTTP_PATH,
      payload: { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'erp.query_work_order', arguments: { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED } } },
    });
    const callBody = JSON.parse(called.body);
    assert.equal(callBody.result.isError, false, called.body);
    assert.equal(callBody.result.structuredContent.adapterMode, 'mock');

    const notification = await app.inject({ method: 'POST', url: ERP_MCP_HTTP_PATH, payload: { jsonrpc: '2.0', method: 'notifications/initialized' } });
    assert.equal(notification.statusCode, 202);

    const get = await app.inject({ method: 'GET', url: ERP_MCP_HTTP_PATH });
    assert.equal(get.statusCode, 405);
    assert.equal(get.headers.allow, 'POST');
  } finally {
    await app.close();
    await runtime.close().catch(() => {});
  }
});

/* ==================== stdio 真入口 ==================== */

function spawnStdio(extraEnv = {}) {
  const child = spawn(process.execPath, ['--import', 'tsx', STDIO_ENTRY], {
    cwd: GOVERNANCE_DIR,
    env: {
      ...process.env,
      DATABASE_URL: '',
      ERP_ADAPTER_MODE: 'mock',
      ERP_MCP_ACTOR_SUBJECT: '',
      ERP_MCP_ACTOR_TENANT: '',
      ...extraEnv,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const logs = { stderr: '' };
  child.stderr.on('data', (chunk) => { logs.stderr += chunk.toString(); });
  const frames = [];
  const waiters = [];
  let stdoutBuffer = '';
  child.stdout.on('data', (chunk) => {
    stdoutBuffer += chunk.toString();
    for (;;) {
      const index = stdoutBuffer.indexOf('\n');
      if (index < 0) break;
      const line = stdoutBuffer.slice(0, index).trim();
      stdoutBuffer = stdoutBuffer.slice(index + 1);
      if (!line) continue;
      frames.push(JSON.parse(line));
      while (waiters.length > 0 && frames.length >= waiters[0].count) {
        waiters.shift().resolve(frames.slice());
      }
    }
  });
  const waitForFrames = (count, timeoutMs = 15000) => new Promise((resolve, reject) => {
    if (frames.length >= count) return resolve(frames.slice());
    const waiter = { count, resolve };
    waiters.push(waiter);
    const timer = setTimeout(() => {
      const index = waiters.indexOf(waiter);
      if (index >= 0) waiters.splice(index, 1);
      reject(new Error(`stdio server did not emit ${count} frame(s) within ${timeoutMs}ms; got ${JSON.stringify(frames)}; stderr=${logs.stderr}`));
    }, timeoutMs);
    const originalResolve = waiter.resolve;
    waiter.resolve = (value) => { clearTimeout(timer); originalResolve(value); };
  });
  return { child, frames, waitForFrames, logs };
}

async function stopStdio(child) {
  if (child.exitCode !== null) return;
  child.stdin.end();
  await new Promise((resolve) => {
    const timer = setTimeout(() => { child.kill(); resolve(); }, 5000);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
  });
}

test('stdio 真入口：initialize/tools/list 可见 5 工具；无 actor 的 tools/call fail-closed', async () => {
  const { child, waitForFrames, logs } = spawnStdio();
  try {
    const framesPromise = waitForFrames(3);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: ERP_MCP_PROTOCOL_VERSION } })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'erp.query_work_order', arguments: { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED } } })}\n`);
    const frames = await framesPromise;
    assert.equal(frames[0].result.protocolVersion, ERP_MCP_PROTOCOL_VERSION);
    assert.equal(frames[1].result.tools.length, 5);
    assert.deepEqual(frames[1].result.tools.map((tool) => tool.name), [
      'erp.query_work_order',
      'erp.query_work_order_materials',
      'erp.query_inventory_availability',
      'eaagp.check_kitting',
      'erp.update_work_order_status',
    ]);
    assert.equal(frames[2].result.isError, true);
    assert.equal(frames[2].result.structuredContent.error.code, ERP_ERROR_CODES.AUTHORIZATION_UNAVAILABLE);
    assert.match(logs.stderr, /stdio server ready/);
    assert.match(logs.stderr, /actor=missing/);
  } finally {
    await stopStdio(child);
  }
});
