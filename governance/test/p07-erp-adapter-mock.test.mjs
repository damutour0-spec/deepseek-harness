// P0-7（task-67）交付 2/4：ERP MCP Adapter —— mock 全链（齐套/缺料/不存在/无效状态/幂等/越权）。
//
// 说明：全部使用内置 fixture 与内存 PDP 假策略库；**不连接真实 ERP / 真实 PDP**。
// mock 输出必须带 adapterMode='mock' + fixture，证明本测试不是真机验收。
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createErpAdapter,
  createObligationApprovalPolicy,
  ERP_MCP_TOOL_NAMES,
  ERP_MOCK_FIXTURE_IDS,
  ERP_ERROR_CODES,
} from '../src/integrations/erp-index.ts';
import { computeKitting } from '../src/integrations/erp-kitting.ts';
import { createErpMockDataSource } from '../src/integrations/erp-fixtures.ts';
import {
  createAllowAuthorizer,
  createDenyAuthorizer,
  createNoPolicyAuthorizer,
} from './fixtures/erp-pdp.mjs';

const ACTOR = { subjectId: 'u-kitting-1', kind: 'human', tenantId: 'tenant-a', roles: ['kitting-operator'] };

function setup(options = {}) {
  const dataSource = createErpMockDataSource();
  const adapter = createErpAdapter({
    dataSource,
    authorizer: options.authorizer ?? createAllowAuthorizer(),
    settings: { requireWriteApproval: options.requireWriteApproval ?? false },
    ...options.adapterOptions,
  });
  return { adapter, dataSource };
}

const context = (approvalId = 'appr-mock-001') => ({ actor: ACTOR, approvalId });

test('MCP 工具面：5 个工具名/读写下写注解/输入必填与契约一致', () => {
  const { adapter } = setup();
  const tools = adapter.listTools();
  assert.deepEqual(tools.map((tool) => tool.name), ERP_MCP_TOOL_NAMES);
  assert.equal(new Set(tools.map((tool) => tool.name)).size, 5);

  const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]));
  for (const name of ['erp.query_work_order', 'erp.query_work_order_materials', 'erp.query_inventory_availability', 'eaagp.check_kitting']) {
    assert.equal(byName[name].write, false, `${name} must be a read tool`);
    assert.equal(byName[name].annotations.readOnlyHint, true);
  }
  const write = byName['erp.update_work_order_status'];
  assert.equal(write.write, true);
  assert.equal(write.annotations.readOnlyHint, false);
  assert.equal(write.annotations.idempotentHint, true);
  // task-84/85：targetStatus 可选且被忽略；两阶段 target（release 默认 / issue4）显式声明。
  assert.deepEqual(write.inputSchema.required, ['workOrderNo', 'idempotencyKey']);
  assert.equal(write.inputSchema.properties.targetStatus.enum, undefined);
  assert.deepEqual(write.inputSchema.properties.target.enum, ['release', 'issue4']);
  assert.equal(write.inputSchema.properties.target.default, 'release');
  assert.match(write.description, /两阶段写/);
  assert.match(write.description, /发放\/确认发放/);
  assert.match(write.description, /targetStatus 旧字段可选且被忽略/);
  assert.deepEqual(byName['erp.query_work_order'].inputSchema.required, ['workOrderNo']);
  assert.deepEqual(byName['erp.query_inventory_availability'].inputSchema.required, ['materialCodes']);
  assert.deepEqual(byName['eaagp.check_kitting'].inputSchema.required, ['lines']);

  // 未接线 stdio 传输（NOT RUN）不影响工具面：callTool 未知工具返回 MCP error 结果。
  assert.equal(adapter.mode, 'mock');
  assert.equal(adapter.source, 'mock:fixtures');
  assert.equal(adapter.configView.mode, 'mock');
});

test('字段映射 + 可用量聚合：sfb/sfa/img → 域对象；仅 img23=Y；按 sfa30 限定仓库', async () => {
  const { adapter } = setup();
  const workOrder = await adapter.callTool('erp.query_work_order', { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED }, context());
  assert.equal(workOrder.isError, false);
  assert.equal(workOrder.structuredContent.adapterMode, 'mock');
  assert.equal(workOrder.structuredContent.fixture, 'kitted');
  assert.deepEqual(workOrder.structuredContent.workOrder, {
    workOrderNo: 'WO-MOCK-KITTED-001',
    type: '1',
    status: '2',
    productCode: 'FG-1000',
    version: 'A',
    qty: 100,
    plannedStart: '2026-12-01',
    sourceOrderNo: 'SO-2026-0001',
    sourceOrderLine: '1',
    materialListGenerated: true,
    line: 'L1',
  });

  const materials = await adapter.callTool('erp.query_work_order_materials', { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED }, context());
  assert.equal(materials.isError, false);
  assert.equal(materials.structuredContent.lines.length, 3);
  assert.deepEqual(materials.structuredContent.lines[0], {
    workOrderNo: 'WO-MOCK-KITTED-001',
    materialCode: 'M-1001',
    originalQty: 50,
    requiredQty: 50,
    issuedQty: 0,
    owedQty: null,
    unpreparedQty: 50,
    warehouse: 'W1',
  });

  // 不限定仓库：M-1001 = 60(W1) + 100(W2) = 160；M-1003 = 30（W1 的 5 因 img23='N' 被排除）。
  const all = await adapter.callTool('erp.query_inventory_availability', { materialCodes: ['M-1001', 'M-1003'] }, context());
  assert.equal(all.isError, false);
  assert.equal(all.structuredContent.adapterMode, 'mock');
  assert.deepEqual(all.structuredContent.items, [
    { materialCode: 'M-1001', availableQty: 160, warehouse: null, rowCount: 2, warehouses: ['W1', 'W2'] },
    { materialCode: 'M-1003', availableQty: 30, warehouse: null, rowCount: 1, warehouses: ['W2'] },
  ]);

  // 限定仓库 W1：只剩 M-1001=60；M-1003 在 W1 的库存不可用 → 无条目。
  const w1 = await adapter.callTool('erp.query_inventory_availability', { materialCodes: ['M-1001', 'M-1003'], warehouse: 'W1' }, context());
  assert.deepEqual(w1.structuredContent.items, [
    { materialCode: 'M-1001', availableQty: 60, warehouse: 'W1', rowCount: 1, warehouses: ['W1'] },
  ]);
});

test('mock 齐套全链：query → materials → inventory → check_kitting → update（2→4）', async () => {
  const { adapter, dataSource } = setup();
  assert.equal(dataSource.statusOf(ERP_MOCK_FIXTURE_IDS.KITTED), '2');

  const workOrder = (await adapter.callTool('erp.query_work_order', { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED }, context())).structuredContent.workOrder;
  const lines = (await adapter.callTool('erp.query_work_order_materials', { workOrderNo: workOrder.workOrderNo }, context())).structuredContent.lines;
  const availability = (await adapter.callTool(
    'erp.query_inventory_availability',
    { materialCodes: [...new Set(lines.map((line) => line.materialCode))] },
    context(),
  )).structuredContent.items.map((item) => ({ materialCode: item.materialCode, availableQty: item.availableQty }));

  const checked = await adapter.callTool('eaagp.check_kitting', {
    workOrderNo: workOrder.workOrderNo,
    lines: lines.map((line) => ({ materialCode: line.materialCode, requiredQty: line.requiredQty, warehouse: line.warehouse })),
    availability,
  }, context());
  assert.equal(checked.isError, false, JSON.stringify(checked.structuredContent));
  assert.equal(checked.structuredContent.kitted, true);
  assert.deepEqual(checked.structuredContent.shortages, []);
  assert.deepEqual(checked.structuredContent.totals, { requiredQty: 100, availableQty: 240, shortQty: 0 });
  assert.deepEqual(checked.structuredContent.rules.map((rule) => [rule.id, rule.passed]), [['kitting_full', true], ['no_shortage', true]]);

  const released = await adapter.callTool('erp.update_work_order_status', {
    workOrderNo: workOrder.workOrderNo,
    targetStatus: '4',
    reason: 'kitting passed',
    idempotencyKey: 'mock-kitted-001',
  }, context());
  assert.equal(released.isError, false, JSON.stringify(released.structuredContent));
  assert.equal(released.structuredContent.adapterMode, 'mock');
  assert.equal(released.structuredContent.fixture, 'kitted');
  assert.equal(released.structuredContent.changed, true);
  assert.equal(released.structuredContent.fromStatus, '2');
  assert.equal(released.structuredContent.toStatus, '4');
  assert.equal(released.structuredContent.replayed, false);
  assert.equal(released.structuredContent.decision.effect, 'PERMIT');
  assert.equal(dataSource.statusOf(ERP_MOCK_FIXTURE_IDS.KITTED), '4');
  assert.equal(dataSource.writes, 1);
});

test('mock 缺料：kitted=false + 缺料清单；不写状态', async () => {
  const { adapter, dataSource } = setup();
  const lines = (await adapter.callTool('erp.query_work_order_materials', { workOrderNo: ERP_MOCK_FIXTURE_IDS.SHORTAGE }, context())).structuredContent.lines;
  const availability = (await adapter.callTool(
    'erp.query_inventory_availability',
    { materialCodes: lines.map((line) => line.materialCode) },
    context(),
  )).structuredContent.items.map((item) => ({ materialCode: item.materialCode, availableQty: item.availableQty }));

  const checked = await adapter.callTool('eaagp.check_kitting', {
    workOrderNo: ERP_MOCK_FIXTURE_IDS.SHORTAGE,
    lines: lines.map((line) => ({ materialCode: line.materialCode, requiredQty: line.requiredQty })),
    availability,
  }, context());
  assert.equal(checked.isError, false);
  assert.equal(checked.structuredContent.kitted, false);
  assert.deepEqual(checked.structuredContent.shortages, [
    { materialCode: 'M-2001', requiredQty: 40, availableQty: 10, shortQty: 30 },
  ]);
  assert.equal(dataSource.statusOf(ERP_MOCK_FIXTURE_IDS.SHORTAGE), '1');
  assert.equal(dataSource.writes, 0);
});

test('负向：工单不存在 / 未产生备料档 / 5+ 无效状态 / 已是 4 unchanged', async () => {
  const { adapter, dataSource } = setup();

  const missing = await adapter.callTool('erp.query_work_order', { workOrderNo: 'WO-NOT-EXIST-999' }, context());
  assert.equal(missing.isError, true);
  assert.equal(missing.structuredContent.error.code, ERP_ERROR_CODES.NOT_FOUND);

  const noMaterialsCheck = await adapter.callTool('eaagp.check_kitting', {
    workOrderNo: ERP_MOCK_FIXTURE_IDS.NO_MATERIAL_LIST,
    lines: [{ materialCode: 'M-1', requiredQty: 1 }],
  }, context());
  // check_kitting 本身不读工单头（纯计算）；sfb23 前置由 Skill/调用方在 query_work_order 后断言。
  assert.equal(noMaterialsCheck.isError, false);
  const workOrderNoMaterials = (await adapter.callTool('erp.query_work_order', { workOrderNo: ERP_MOCK_FIXTURE_IDS.NO_MATERIAL_LIST }, context())).structuredContent.workOrder;
  assert.equal(workOrderNoMaterials.materialListGenerated, false);

  const invalidStatus = await adapter.callTool('erp.update_work_order_status', {
    workOrderNo: ERP_MOCK_FIXTURE_IDS.INVALID_STATUS,
    targetStatus: '4',
    idempotencyKey: 'mock-invalid-status',
  }, context());
  assert.equal(invalidStatus.isError, true);
  assert.equal(invalidStatus.structuredContent.error.code, ERP_ERROR_CODES.STATUS_TRANSITION_DENIED);
  assert.equal(invalidStatus.structuredContent.error.status, 409);
  assert.equal(dataSource.statusOf(ERP_MOCK_FIXTURE_IDS.INVALID_STATUS), '5');

  const unchanged = await adapter.callTool('erp.update_work_order_status', {
    workOrderNo: ERP_MOCK_FIXTURE_IDS.ALREADY_RELEASED,
    targetStatus: '4',
    idempotencyKey: 'mock-already-released',
  }, context());
  assert.equal(unchanged.isError, false);
  assert.equal(unchanged.structuredContent.changed, false);
  assert.equal(unchanged.structuredContent.fromStatus, '4');
  assert.equal(unchanged.structuredContent.toStatus, '4');
  assert.equal(unchanged.structuredContent.replayed, false);

  // 目标状态白名单：非 4 拒绝。
  const badTarget = await adapter.callTool('erp.update_work_order_status', {
    workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED,
    targetStatus: '7',
    idempotencyKey: 'mock-bad-target',
  }, context());
  assert.equal(badTarget.isError, true);
  assert.equal(badTarget.structuredContent.error.code, ERP_ERROR_CODES.TARGET_STATUS_INVALID);
  assert.equal(dataSource.writes, 0);
});

test('写越权：默认无授权器 / PDP deny / 无匹配策略 → 403 且状态不变', async () => {
  for (const [label, authorizer, expectedDecision] of [
    ['no-authorizer', undefined, 'NO_WRITE_AUTHORIZER'],
    ['explicit-deny', createDenyAuthorizer(), 'EXPLICIT_DENY'],
    ['no-policy', createNoPolicyAuthorizer(), 'NO_MATCHING_POLICY'],
  ]) {
    const dataSource = createErpMockDataSource();
    const adapter = createErpAdapter({ dataSource, authorizer, settings: { requireWriteApproval: false } });
    const result = await adapter.callTool('erp.update_work_order_status', {
      workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED,
      targetStatus: '4',
      idempotencyKey: `deny-${label}`,
    }, context());
    assert.equal(result.isError, true, label);
    assert.equal(result.structuredContent.error.code, ERP_ERROR_CODES.WRITE_DENIED, label);
    assert.equal(result.structuredContent.error.status, 403, label);
    assert.equal(result.structuredContent.error.details.reasonCode, expectedDecision, label);
    assert.equal(dataSource.writes, 0, label);
    assert.equal(dataSource.statusOf(ERP_MOCK_FIXTURE_IDS.KITTED), '2', label);
    const audit = adapter.auditView();
    assert.equal(audit.verified.valid, true);
    const denied = audit.events.filter((event) => event.action === 'erp.work_order.status_change' && event.outcome === 'DENY');
    assert.equal(denied.length, 1, `${label}: denial must be audited`);
    assert.equal(denied[0].safeReasonCode, ERP_ERROR_CODES.WRITE_DENIED);
  }
});

test('审批策略钩子：默认要求审批；缺审批单拒绝且不改状态；补审批单后成功', async () => {
  // task-81：默认审批校验器 join `approval` 表（无 DB → fail-closed）。本用例是纯 mock
  // （不连 DB），因此显式注入审批校验器来验证“钩子可替换”；默认 DB 校验的负向矩阵见
  // `p07-erp-write-approval-idempotency.test.mjs`（真实 embedded PostgreSQL）。
  const { adapter, dataSource } = setup({
    requireWriteApproval: true,
    adapterOptions: {
      approvalPolicy: createObligationApprovalPolicy({
        requireApproval: true,
        validateApprovalId: (approvalId) => approvalId === 'appr-approved-1',
      }),
    },
  });
  const withoutApproval = await adapter.callTool('erp.update_work_order_status', {
    workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED,
    targetStatus: '4',
    idempotencyKey: 'mock-approval-required',
  }, { actor: ACTOR });
  assert.equal(withoutApproval.isError, true);
  assert.equal(withoutApproval.structuredContent.error.code, ERP_ERROR_CODES.WRITE_APPROVAL_REQUIRED);
  assert.equal(dataSource.writes, 0);
  assert.equal(dataSource.statusOf(ERP_MOCK_FIXTURE_IDS.KITTED), '2');

  const approved = await adapter.callTool('erp.update_work_order_status', {
    workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED,
    targetStatus: '4',
    idempotencyKey: 'mock-approval-required',
  }, { actor: ACTOR, approvalId: 'appr-approved-1' });
  assert.equal(approved.isError, false, JSON.stringify(approved.structuredContent));
  assert.equal(approved.structuredContent.changed, true);
  assert.equal(dataSource.writes, 1);
});

test('幂等：同键同载荷重放返回首结果且不重复写 ERP；同键异载荷/失败键拒绝', async () => {
  const { adapter, dataSource } = setup();
  const args = {
    workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED,
    targetStatus: '4',
    reason: 'kitting passed',
    idempotencyKey: 'mock-idem-001',
  };
  const first = await adapter.callTool('erp.update_work_order_status', args, context());
  assert.equal(first.isError, false);
  assert.equal(first.structuredContent.changed, true);
  assert.equal(first.structuredContent.replayed, false);
  assert.equal(dataSource.writes, 1);

  const replay = await adapter.callTool('erp.update_work_order_status', args, context());
  assert.equal(replay.isError, false);
  assert.equal(replay.structuredContent.changed, true, 'replay keeps the recorded outcome');
  assert.equal(replay.structuredContent.replayed, true);
  assert.equal(replay.structuredContent.auditEventIds.length, 0);
  assert.equal(dataSource.writes, 1, 'idempotent replay must not write ERP again');

  const reused = await adapter.callTool('erp.update_work_order_status', { ...args, reason: 'different reason' }, context());
  assert.equal(reused.isError, true);
  assert.equal(reused.structuredContent.error.code, ERP_ERROR_CODES.IDEMPOTENCY_KEY_REUSED);
  assert.equal(dataSource.writes, 1);

  // 新键重复执行：已是目标状态 → unchanged（自然幂等），仍不写。
  const freshKey = await adapter.callTool('erp.update_work_order_status', { ...args, idempotencyKey: 'mock-idem-002' }, context());
  assert.equal(freshKey.isError, false);
  assert.equal(freshKey.structuredContent.changed, false);
  assert.equal(freshKey.structuredContent.fromStatus, '4');
  assert.equal(dataSource.writes, 1);

  // 缺幂等键 → 明确拒绝。
  const missingKey = await adapter.callTool('erp.update_work_order_status', {
    workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED, targetStatus: '4',
  }, context());
  assert.equal(missingKey.isError, true);
  assert.equal(missingKey.structuredContent.error.code, ERP_ERROR_CODES.IDEMPOTENCY_KEY_REQUIRED);
});

test('审计链：查询/判定/写全部落链且链自校验通过；mock 标签不冒充真机', async () => {
  const { adapter } = setup();
  const run = await adapter.callTool('erp.query_work_order', { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED }, context());
  assert.equal(run.structuredContent.adapterMode, 'mock');
  assert.equal(run.structuredContent.fixture, 'kitted');

  await adapter.callTool('erp.update_work_order_status', {
    workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED,
    targetStatus: '4',
    idempotencyKey: 'mock-audit-001',
  }, context());

  const audit = adapter.auditView();
  assert.equal(audit.verified.valid, true);
  assert.equal(audit.verified.brokenAt, null);
  const actions = audit.events.map((event) => `${event.action}:${event.outcome}`);
  assert.deepEqual(actions, [
    'erp.query_work_order:SUCCEEDED',
    'erp.work_order.status_change:ACCEPTED',
    'erp.work_order.status_change:SUCCEEDED',
  ]);
  assert.equal(audit.events[1].decisionId.length > 0, true);
  assert.equal(audit.events[1].policyDigest.startsWith('sha256:'), true);
  assert.equal(audit.events[2].resourceId, ERP_MOCK_FIXTURE_IDS.KITTED);
  // 事件里不含凭证字段（mock 没有凭证，但字段白名单同样守住）。
  assert.equal(JSON.stringify(audit.events).includes('authorization'), false);
});

test('check_kitting 纯计算：缺料/齐套/非法输入（不访问 ERP）', () => {
  const kitted = computeKitting({
    workOrderNo: 'WO-CALC-1',
    lines: [
      { materialCode: 'A', requiredQty: 10 },
      { materialCode: 'A', requiredQty: 5 },
      { materialCode: 'B', requiredQty: 3, warehouse: 'W2' },
    ],
    availability: [
      { materialCode: 'A', availableQty: 12 },
      { materialCode: 'A', availableQty: 3 },
      { materialCode: 'B', availableQty: 5, warehouse: 'W2' },
    ],
  });
  assert.equal(kitted.kitted, true);
  assert.deepEqual(kitted.shortages, []);
  assert.equal(kitted.lines[0].requiredQty, 15);
  assert.equal(kitted.lines[0].availableQty, 15);

  const shortage = computeKitting({
    workOrderNo: 'WO-CALC-2',
    lines: [{ materialCode: 'C', requiredQty: 7.5 }],
    availability: [{ materialCode: 'C', availableQty: 2.25 }],
  });
  assert.equal(shortage.kitted, false);
  assert.deepEqual(shortage.shortages, [{ materialCode: 'C', requiredQty: 7.5, availableQty: 2.25, shortQty: 5.25 }]);
  assert.deepEqual(shortage.rules.map((rule) => [rule.id, rule.passed]), [['kitting_full', false], ['no_shortage', false]]);

  assert.throws(() => computeKitting({ lines: [] }), (error) => error.code === ERP_ERROR_CODES.KITTING_INPUT_INVALID);
  assert.throws(
    () => computeKitting({ lines: [{ materialCode: 'D', requiredQty: -1 }] }),
    (error) => error.code === ERP_ERROR_CODES.KITTING_INPUT_INVALID,
  );
});

test('F-02 mock 错误结果同样带 adapterMode/fixture 标注（成功形态 additive 不变）', async () => {
  const { adapter } = setup();
  // 失败路径（生产 QA F-02 复现项：ERP_NOT_FOUND 曾完全不带模式标识）。
  const missing = await adapter.callTool('erp.query_work_order', { workOrderNo: 'WO-NOT-EXIST-999' }, context());
  assert.equal(missing.isError, true);
  assert.equal(missing.structuredContent.error.code, ERP_ERROR_CODES.NOT_FOUND);
  assert.equal(missing.structuredContent._meta.adapterMode, 'mock');
  assert.equal(missing.structuredContent._meta.fixture, null, '未命中 fixture 时不得伪造 fixture 名');
  assert.equal(missing.structuredContent.error.details.adapterMode, 'mock');
  assert.equal(JSON.parse(missing.content[0].text)._meta.adapterMode, 'mock');

  // 成功路径：既有顶层 adapterMode/fixture 保持，另加统一 _meta（additive）。
  const ok = await adapter.callTool('erp.query_work_order', { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED }, context());
  assert.equal(ok.structuredContent.adapterMode, 'mock');
  assert.equal(ok.structuredContent.fixture, 'kitted');
  assert.deepEqual(ok.structuredContent._meta, { adapterMode: 'mock', fixture: 'kitted' });
  assert.deepEqual(JSON.parse(ok.content[0].text)._meta, ok.structuredContent._meta);
});

test('ERP 负向工具输出仍是 MCP 错误结果（不抛传输层）且 details 有界', async () => {
  const { adapter } = setup();
  const result = await adapter.callTool('erp.query_work_order', { workOrderNo: 'not a valid work order number with spaces' }, context());
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.error.code, ERP_ERROR_CODES.INVALID_ARGUMENT);
  assert.equal(result.content.length, 1);
  assert.equal(result.content[0].type, 'text');
  assert.deepEqual(JSON.parse(result.content[0].text).error.code, ERP_ERROR_CODES.INVALID_ARGUMENT);
});
