// PR-A Phase 1 MVP E0 测试：DAG Schema、互斥必填、分支、outputBinding、ReDoS、纯只读锁死、内置算子与 --dry-run
// 覆盖 QA 矩阵：DG-01 ~ DG-12 + 内置算子确定性 + 离线 --dry-run CLI。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  DAG_DEFAULT_STEP_OUTPUT_BYTES,
  DAG_DEFAULT_TOTAL_MEMORY_BYTES,
  DAG_ERROR_CODES,
  DAG_NODE_TYPES,
  DAG_PLAN_JSON_SCHEMA,
  DAG_PLAN_SCHEMA_VERSION,
  DAG_READ_ONLY_MCP_TOOLS,
  isSafeRegexPattern,
  parseSafeRef,
  resolveSafeRefs,
  validateDagPlan,
  validateDataAgainstRestrictedSchema,
} from '../dag-schema.mjs';
import { evaluateCondition, runBuiltinTransform } from '../dag-transforms.mjs';
import { runDryRun } from '../dag-runner.mjs';

const DAG_RUNNER_CLI = fileURLToPath(new URL('../dag-runner.mjs', import.meta.url));

function makeInventoryPlan(overrides = {}) {
  return {
    schemaVersion: DAG_PLAN_SCHEMA_VERSION,
    dagId: 'mfg.erp.inventory-availability-lookup',
    dagVersion: '1.0.0',
    executionMode: 'DAG_DETERMINISTIC',
    fallbackPolicy: 'FAIL_CLOSED',
    description: 'Single-step deterministic read-only ERP inventory lookup',
    inputSchema: {
      type: 'object',
      required: ['itemCode'],
      additionalProperties: false,
      properties: {
        itemCode: { type: 'string', minLength: 1, maxLength: 64, pattern: '^[A-Za-z0-9._-]+$' },
        warehouseCode: { type: 'string', maxLength: 32, pattern: '^[A-Za-z0-9._-]*$' },
      },
    },
    budgets: {
      timeoutMs: 10000,
      maxStepConcurrency: 1,
      maxRemoteCalls: 2,
    },
    steps: [
      {
        stepId: 'query_inventory',
        nodeType: 'MCP_TOOL_CALL',
        dependsOn: [],
        timeoutMs: 8000,
        retry: { maxRetries: 1, initialBackoffMs: 200 },
        onError: 'FAIL_DAG',
        mcpTool: {
          server: 'erp',
          tool: 'erp.query_inventory_availability',
          accessMode: 'READ_ONLY',
          arguments: {
            itemCode: { $ref: 'input.itemCode' },
            warehouseCode: { $ref: 'input.warehouseCode' },
          },
        },
      },
    ],
    outputBinding: { sourceStepId: 'query_inventory' },
    ...overrides,
  };
}

test('Phase 1 Schema 常量锁定：仅 3 类节点、5 个只读工具、无 RUNTIME_RESOLVE 与写工具', () => {
  assert.deepEqual(DAG_NODE_TYPES, ['MCP_TOOL_CALL', 'BUILTIN_TRANSFORM', 'CONDITION_BRANCH']);
  assert.equal(DAG_NODE_TYPES.includes('RUNTIME_RESOLVE'), false);
  assert.deepEqual(DAG_READ_ONLY_MCP_TOOLS.erp, [
    'erp.query_work_order',
    'erp.query_work_order_materials',
    'erp.query_inventory_availability',
    'eaagp.check_kitting',
  ]);
  assert.deepEqual(DAG_READ_ONLY_MCP_TOOLS.qms, ['qms.search_quality_records']);
  assert.equal(DAG_PLAN_JSON_SCHEMA.properties.fallbackPolicy.const, 'FAIL_CLOSED');
});

test('DG-01: 未知 schemaVersion、顶层/步骤未知字段、CONTINUE_WITH_NULL 与非法 fallbackPolicy 全部拒绝', () => {
  const badVer = validateDagPlan(makeInventoryPlan({ schemaVersion: 'eaagp.dag-plan/v99' }));
  assert.equal(badVer.ok, false);
  assert.equal(badVer.code, DAG_ERROR_CODES.DAG_SCHEMA_UNSUPPORTED_VERSION);

  const badTop = validateDagPlan(makeInventoryPlan({ unexpectedField: true }));
  assert.equal(badTop.ok, false);
  assert.equal(badTop.code, DAG_ERROR_CODES.DAG_SCHEMA_UNKNOWN_FIELD);

  const stepWithUnknown = makeInventoryPlan();
  stepWithUnknown.steps[0].extraStepProp = 123;
  assert.equal(validateDagPlan(stepWithUnknown).code, DAG_ERROR_CODES.DAG_SCHEMA_UNKNOWN_FIELD);

  const continueNull = makeInventoryPlan();
  continueNull.steps[0].onError = 'CONTINUE_WITH_NULL';
  assert.equal(validateDagPlan(continueNull).code, DAG_ERROR_CODES.DAG_SCHEMA_INVALID);

  const badFallback = validateDagPlan(makeInventoryPlan({ fallbackPolicy: 'DSH_REASONING' }));
  assert.equal(badFallback.code, DAG_ERROR_CODES.DAG_SCHEMA_INVALID);
});

test('DG-02: 2 节点直接环、3 节点间接环、自环全部被 Kahn 排序拒绝（DAG_CYCLE_DETECTED）', () => {
  const selfCycle = makeInventoryPlan({
    steps: [{
      stepId: 's1', nodeType: 'BUILTIN_TRANSFORM', dependsOn: ['s1'], timeoutMs: 200,
      transform: { operator: 'json.merge', inputs: {} },
    }],
    outputBinding: { sourceStepId: 's1' },
  });
  const resSelf = validateDagPlan(selfCycle);
  assert.equal(resSelf.ok, false);
  assert.equal(resSelf.code, DAG_ERROR_CODES.DAG_CYCLE_DETECTED);

  const twoCycle = makeInventoryPlan({
    steps: [
      { stepId: 'a', nodeType: 'BUILTIN_TRANSFORM', dependsOn: ['b'], timeoutMs: 200, transform: { operator: 'json.merge', inputs: {} } },
      { stepId: 'b', nodeType: 'BUILTIN_TRANSFORM', dependsOn: ['a'], timeoutMs: 200, transform: { operator: 'json.merge', inputs: {} } },
    ],
    outputBinding: { sourceStepId: 'a' },
  });
  const resTwo = validateDagPlan(twoCycle);
  assert.equal(resTwo.ok, false);
  assert.equal(resTwo.code, DAG_ERROR_CODES.DAG_CYCLE_DETECTED);
  assert.deepEqual(resTwo.details.cycleStepIds.sort(), ['a', 'b']);

  const threeCycle = makeInventoryPlan({
    steps: [
      { stepId: 'a', nodeType: 'BUILTIN_TRANSFORM', dependsOn: ['c'], timeoutMs: 200, transform: { operator: 'json.merge', inputs: {} } },
      { stepId: 'b', nodeType: 'BUILTIN_TRANSFORM', dependsOn: ['a'], timeoutMs: 200, transform: { operator: 'json.merge', inputs: {} } },
      { stepId: 'c', nodeType: 'BUILTIN_TRANSFORM', dependsOn: ['b'], timeoutMs: 200, transform: { operator: 'json.merge', inputs: {} } },
    ],
    outputBinding: { sourceStepId: 'c' },
  });
  assert.equal(validateDagPlan(threeCycle).code, DAG_ERROR_CODES.DAG_CYCLE_DETECTED);
});

test('DG-03: 悬空依赖与 $ref 引用并行兄弟输出分别被拒绝', () => {
  const dangling = makeInventoryPlan({
    steps: [{
      stepId: 's1', nodeType: 'BUILTIN_TRANSFORM', dependsOn: ['non_existent'], timeoutMs: 200,
      transform: { operator: 'json.merge', inputs: {} },
    }],
    outputBinding: { sourceStepId: 's1' },
  });
  assert.equal(validateDagPlan(dangling).code, DAG_ERROR_CODES.DAG_DEPENDENCY_NOT_FOUND);

  const siblingRef = makeInventoryPlan({
    steps: [
      { stepId: 's1', nodeType: 'BUILTIN_TRANSFORM', dependsOn: [], timeoutMs: 200, transform: { operator: 'json.merge', inputs: { a: 1 } } },
      { stepId: 's2', nodeType: 'BUILTIN_TRANSFORM', dependsOn: [], timeoutMs: 200, transform: { operator: 'json.merge', inputs: { ref: { $ref: 'steps.s1.output' } } } },
    ],
    outputBinding: { sourceStepId: 's2' },
  });
  assert.equal(validateDagPlan(siblingRef).code, DAG_ERROR_CODES.DAG_UNDECLARED_DATA_DEPENDENCY);
});

test('DG-04: 非法节点类型（含 Phase 1 提交 RUNTIME_RESOLVE）与未知算子拒绝', () => {
  for (const badType of ['SHELL', 'JS_SCRIPT', 'HTTP_RAW', 'LLM_STEP', 'RUNTIME_RESOLVE']) {
    const plan = makeInventoryPlan({
      steps: [{
        stepId: 's1', nodeType: badType, dependsOn: [], timeoutMs: 200,
        transform: { operator: 'json.merge', inputs: {} },
      }],
      outputBinding: { sourceStepId: 's1' },
    });
    assert.equal(validateDagPlan(plan).code, DAG_ERROR_CODES.DAG_NODE_TYPE_UNSUPPORTED, `nodeType=${badType}`);
  }

  const badOp = makeInventoryPlan({
    steps: [{
      stepId: 's1', nodeType: 'BUILTIN_TRANSFORM', dependsOn: [], timeoutMs: 200,
      transform: { operator: 'eval.javascript', inputs: {} },
    }],
    outputBinding: { sourceStepId: 's1' },
  });
  assert.equal(validateDagPlan(badOp).code, DAG_ERROR_CODES.DAG_TRANSFORM_OPERATOR_UNSUPPORTED);
});

test('DG-05: $ref 与 outputBinding.path 防原型污染、越深与路径穿越', () => {
  for (const badRef of [
    'input.__proto__.polluted',
    'input.constructor.prototype',
    'steps.s1.output.__proto__',
    'input.a.b.c.d.e.f.g.h.i',
    'input.../secret',
    'env.SECRET_KEY',
  ]) {
    assert.equal(parseSafeRef(badRef).ok, false, `ref=${badRef}`);
  }
  const badPlan = makeInventoryPlan({
    steps: [{
      stepId: 's1', nodeType: 'BUILTIN_TRANSFORM', dependsOn: [], timeoutMs: 200,
      transform: { operator: 'json.merge', inputs: { x: { $ref: 'input.__proto__.polluted' } } },
    }],
    outputBinding: { sourceStepId: 's1' },
  });
  assert.equal(validateDagPlan(badPlan).code, DAG_ERROR_CODES.DAG_REF_PATH_INVALID);

  const badOutputPath = makeInventoryPlan({
    outputBinding: { sourceStepId: 'query_inventory', path: 'constructor.prototype' },
  });
  assert.equal(validateDagPlan(badOutputPath).code, DAG_ERROR_CODES.DAG_REF_PATH_INVALID);
  assert.equal(({}).polluted, undefined);
});

test('DG-06: 所有预算硬上限与默认值补齐（OD-08）', () => {
  // 默认值自动补齐
  const okRes = validateDagPlan(makeInventoryPlan());
  assert.equal(okRes.ok, true);
  assert.equal(okRes.normalizedPlan.budgets.maxStepOutputBytes, DAG_DEFAULT_STEP_OUTPUT_BYTES);
  assert.equal(okRes.normalizedPlan.budgets.maxTotalMemoryBytes, DAG_DEFAULT_TOTAL_MEMORY_BYTES);

  // 33 步 > 32
  const steps33 = Array.from({ length: 33 }, (_, i) => ({
    stepId: `s${i}`, nodeType: 'BUILTIN_TRANSFORM', dependsOn: [], timeoutMs: 200,
    transform: { operator: 'json.merge', inputs: {} },
  }));
  assert.equal(validateDagPlan(makeInventoryPlan({ steps: steps33, outputBinding: { sourceStepId: 's0' } })).code, DAG_ERROR_CODES.DAG_BUDGET_STEPS_EXCEEDED);

  // 深度 13 > 12
  const depth13 = Array.from({ length: 13 }, (_, i) => ({
    stepId: `d${i}`, nodeType: 'BUILTIN_TRANSFORM', dependsOn: i === 0 ? [] : [`d${i - 1}`], timeoutMs: 200,
    transform: { operator: 'json.merge', inputs: {} },
  }));
  assert.equal(validateDagPlan(makeInventoryPlan({ steps: depth13, outputBinding: { sourceStepId: 'd12' } })).code, DAG_ERROR_CODES.DAG_BUDGET_DEPTH_EXCEEDED);

  // 并发 5 > 4
  assert.equal(validateDagPlan(makeInventoryPlan({ budgets: { timeoutMs: 10000, maxStepConcurrency: 5, maxRemoteCalls: 2 } })).code, DAG_ERROR_CODES.DAG_BUDGET_CONCURRENCY_EXCEEDED);
  // 远程调用 21 > 20
  assert.equal(validateDagPlan(makeInventoryPlan({ budgets: { timeoutMs: 10000, maxStepConcurrency: 2, maxRemoteCalls: 21 } })).code, DAG_ERROR_CODES.DAG_BUDGET_REMOTE_CALLS_EXCEEDED);
  // 总超时 121000 > 120000
  assert.equal(validateDagPlan(makeInventoryPlan({ budgets: { timeoutMs: 121000, maxStepConcurrency: 2, maxRemoteCalls: 2 } })).code, DAG_ERROR_CODES.DAG_BUDGET_TIMEOUT_EXCEEDED);
  // 单步超时 31000 > 30000
  const slowStep = makeInventoryPlan();
  slowStep.steps[0].timeoutMs = 31000;
  assert.equal(validateDagPlan(slowStep).code, DAG_ERROR_CODES.DAG_BUDGET_TIMEOUT_EXCEEDED);
  // 内存预算超限
  assert.equal(validateDagPlan(makeInventoryPlan({ budgets: { timeoutMs: 10000, maxStepConcurrency: 1, maxRemoteCalls: 1, maxStepOutputBytes: 262145 } })).code, DAG_ERROR_CODES.DAG_BUDGET_MEMORY_EXCEEDED);
  assert.equal(validateDagPlan(makeInventoryPlan({ budgets: { timeoutMs: 10000, maxStepConcurrency: 1, maxRemoteCalls: 1, maxTotalMemoryBytes: 2097153 } })).code, DAG_ERROR_CODES.DAG_BUDGET_MEMORY_EXCEEDED);
});

test('DG-07: mcpTool.server 与 tool 跨服务器错配、condition 缺 right 拒绝', () => {
  const mismatch = makeInventoryPlan();
  mismatch.steps[0].mcpTool.server = 'qms';
  mismatch.steps[0].mcpTool.tool = 'erp.query_work_order';
  assert.equal(validateDagPlan(mismatch).code, DAG_ERROR_CODES.DAG_SCHEMA_INVALID);

  const missingRight = makeInventoryPlan({
    steps: [{
      stepId: 'c1', nodeType: 'CONDITION_BRANCH', dependsOn: [], timeoutMs: 200,
      condition: { left: { $ref: 'input.itemCode' }, op: 'eq' },
    }],
    outputBinding: { sourceStepId: 'c1' },
  });
  assert.equal(validateDagPlan(missingRight).code, DAG_ERROR_CODES.DAG_INVALID_EXPRESSION);
});

test('DG-08: 按 nodeType 条件必填与互斥混填全部拒绝（R-02 allOf/if/then）', () => {
  const cases = [
    { stepId: 's1', nodeType: 'MCP_TOOL_CALL', dependsOn: [], timeoutMs: 200 },
    {
      stepId: 's1', nodeType: 'MCP_TOOL_CALL', dependsOn: [], timeoutMs: 200,
      mcpTool: { server: 'erp', tool: 'erp.query_work_order', accessMode: 'READ_ONLY', arguments: {} },
      transform: { operator: 'json.merge', inputs: {} },
    },
    { stepId: 's1', nodeType: 'BUILTIN_TRANSFORM', dependsOn: [], timeoutMs: 200 },
    {
      stepId: 's1', nodeType: 'BUILTIN_TRANSFORM', dependsOn: [], timeoutMs: 200,
      transform: { operator: 'json.merge', inputs: {} },
      condition: { left: { $ref: 'input.itemCode' }, op: 'exists' },
    },
    { stepId: 's1', nodeType: 'CONDITION_BRANCH', dependsOn: [], timeoutMs: 200 },
    {
      stepId: 's1', nodeType: 'CONDITION_BRANCH', dependsOn: [], timeoutMs: 200,
      condition: { left: { $ref: 'input.itemCode' }, op: 'exists' },
      mcpTool: { server: 'erp', tool: 'erp.query_work_order', accessMode: 'READ_ONLY', arguments: {} },
    },
  ];
  for (const badStep of cases) {
    const res = validateDagPlan(makeInventoryPlan({ steps: [badStep], outputBinding: { sourceStepId: 's1' } }));
    assert.equal(res.ok, false);
    assert.equal(res.code, DAG_ERROR_CODES.DAG_SCHEMA_INVALID);
  }
});

test('DG-09: when 传递前驱与 CONDITION_BRANCH 类型校验 + 输出冻结 {matched, operator}', () => {
  const nonBranch = makeInventoryPlan({
    steps: [
      { stepId: 's1', nodeType: 'BUILTIN_TRANSFORM', dependsOn: [], timeoutMs: 200, transform: { operator: 'json.merge', inputs: {} } },
      { stepId: 's2', nodeType: 'BUILTIN_TRANSFORM', dependsOn: ['s1'], when: { branchStepId: 's1', expected: true }, timeoutMs: 200, transform: { operator: 'json.merge', inputs: {} } },
      { stepId: 's3', nodeType: 'BUILTIN_TRANSFORM', dependsOn: ['s2'], timeoutMs: 200, transform: { operator: 'json.merge', inputs: {} } },
    ],
    outputBinding: { sourceStepId: 's3' },
  });
  assert.equal(validateDagPlan(nonBranch).code, DAG_ERROR_CODES.DAG_WHEN_BRANCH_INVALID);

  const nonAncestor = makeInventoryPlan({
    steps: [
      { stepId: 'b1', nodeType: 'CONDITION_BRANCH', dependsOn: [], timeoutMs: 200, condition: { left: { $ref: 'input.itemCode' }, op: 'exists' } },
      { stepId: 's2', nodeType: 'BUILTIN_TRANSFORM', dependsOn: [], when: { branchStepId: 'b1', expected: true }, timeoutMs: 200, transform: { operator: 'json.merge', inputs: {} } },
      { stepId: 's3', nodeType: 'BUILTIN_TRANSFORM', dependsOn: ['b1', 's2'], timeoutMs: 200, transform: { operator: 'json.merge', inputs: {} } },
    ],
    outputBinding: { sourceStepId: 's3' },
  });
  assert.equal(validateDagPlan(nonAncestor).code, DAG_ERROR_CODES.DAG_WHEN_BRANCH_INVALID);

  const condOut = evaluateCondition({ left: { $ref: 'input.secretOrder' }, op: 'gt', right: 0 }, 42);
  assert.deepEqual(condOut, { matched: true, operator: 'gt' });
  assert.deepEqual(Object.keys(condOut).sort(), ['matched', 'operator']);
  assert.equal(Object.isFrozen(condOut), true);
});

test('DG-10: outputBinding 存在性/非条件步骤校验 + $ref 完整输出与嵌套路径均合法', () => {
  assert.equal(validateDagPlan(makeInventoryPlan({ outputBinding: { sourceStepId: 'missing' } })).code, DAG_ERROR_CODES.DAG_OUTPUT_BINDING_INVALID);

  const conditionalTarget = makeInventoryPlan({
    steps: [
      { stepId: 'b1', nodeType: 'CONDITION_BRANCH', dependsOn: [], timeoutMs: 200, condition: { left: { $ref: 'input.itemCode' }, op: 'exists' } },
      { stepId: 's2', nodeType: 'BUILTIN_TRANSFORM', dependsOn: ['b1'], when: { branchStepId: 'b1', expected: true }, timeoutMs: 200, transform: { operator: 'json.merge', inputs: {} } },
    ],
    outputBinding: { sourceStepId: 's2' },
  });
  assert.equal(validateDagPlan(conditionalTarget).code, DAG_ERROR_CODES.DAG_OUTPUT_BINDING_CONDITIONAL_FORBIDDEN);

  const outputs = new Map([['erp_wo', { status: 'RELEASED', qty: 10 }]]);
  const resolved = resolveSafeRefs({
    full: { $ref: 'steps.erp_wo.output' },
    field: { $ref: 'steps.erp_wo.output.status' },
  }, {}, outputs);
  assert.deepEqual(resolved, { full: { status: 'RELEASED', qty: 10 }, field: 'RELEASED' });
});

test('DG-11: Plan > 64KiB、Schema > 16KiB、深度 > 6、未知关键字与 ReDoS 正则全部拒绝', () => {
  const hugePlan = makeInventoryPlan({
    steps: Array.from({ length: 10 }, (_, i) => ({
      stepId: `s${i}`, nodeType: 'BUILTIN_TRANSFORM', dependsOn: [], timeoutMs: 200,
      transform: { operator: 'json.merge', inputs: { blob: 'x'.repeat(8000) } },
    })),
    outputBinding: { sourceStepId: 's0' },
  });
  assert.equal(validateDagPlan(hugePlan).code, DAG_ERROR_CODES.DAG_PLAN_TOO_LARGE);

  const hugeSchema = makeInventoryPlan({
    inputSchema: {
      type: 'object',
      properties: { big: { type: 'string', enum: Array.from({ length: 500 }, (_, i) => `val_${i}_${'a'.repeat(30)}`) } },
    },
  });
  assert.equal(validateDagPlan(hugeSchema).code, DAG_ERROR_CODES.DAG_SCHEMA_INVALID);

  // 嵌套深度 7 > 6
  const deepSchema = { type: 'object', properties: { a: { type: 'object', properties: { b: { type: 'object', properties: { c: { type: 'object', properties: { d: { type: 'object', properties: { e: { type: 'object', properties: { f: { type: 'string' } } } } } } } } } } } } };
  assert.equal(validateDagPlan(makeInventoryPlan({ inputSchema: deepSchema })).code, DAG_ERROR_CODES.DAG_SCHEMA_INVALID);

  for (const badKeyword of [{ $ref: '#/defs/x' }, { oneOf: [{ type: 'string' }] }, { patternProperties: { '^a': { type: 'string' } } }]) {
    assert.equal(validateDagPlan(makeInventoryPlan({ inputSchema: badKeyword })).code, DAG_ERROR_CODES.DAG_SCHEMA_UNSUPPORTED_KEYWORD);
  }

  for (const evilRegex of ['(a+)+$', '([a-z]+)*$', '(a|aa)+$', '(foo)\\1', '(?=abc)a', 'a'.repeat(129)]) {
    assert.equal(isSafeRegexPattern(evilRegex), false, `regex=${evilRegex}`);
    const res = validateDagPlan(makeInventoryPlan({
      inputSchema: { type: 'object', properties: { k: { type: 'string', pattern: evilRegex } } },
    }));
    assert.equal(res.code, DAG_ERROR_CODES.DAG_SCHEMA_PATTERN_UNSAFE);
  }
});

test('DG-12: Phase 1 纯只读写工具无条件静态拒绝 + 禁用触发器拒绝', () => {
  const writeTool = makeInventoryPlan();
  writeTool.steps[0].mcpTool.tool = 'erp.update_work_order_status';
  assert.equal(validateDagPlan(writeTool).code, DAG_ERROR_CODES.DAG_WRITE_TOOL_DISABLED_IN_MVP);

  const writeMode = makeInventoryPlan();
  writeMode.steps[0].mcpTool.accessMode = 'CONTROLLED_WRITE';
  assert.equal(validateDagPlan(writeMode).code, DAG_ERROR_CODES.DAG_WRITE_TOOL_DISABLED_IN_MVP);

  const triggerTool = makeInventoryPlan();
  triggerTool.steps[0].mcpTool.tool = 'webhook';
  assert.equal(validateDagPlan(triggerTool).code, DAG_ERROR_CODES.DAG_FORBIDDEN_TOOL);

  const unknownQms = makeInventoryPlan();
  unknownQms.steps[0].mcpTool.server = 'qms';
  unknownQms.steps[0].mcpTool.tool = 'qms.export_all_records';
  assert.equal(validateDagPlan(unknownQms).code, DAG_ERROR_CODES.DAG_TOOL_NOT_ALLOWED);
});

test('6 个白名单内置算子确定性 + 受控数据校验 + 离线 --dry-run CLI', () => {
  assert.deepEqual(
    runBuiltinTransform('json.project', { source: { a: 1, b: 2, c: 3 } }, { fields: ['a', 'c'] }),
    { a: 1, c: 3 },
  );
  assert.deepEqual(
    runBuiltinTransform('json.filter', { items: [{ id: 1, qty: 0 }, { id: 2, qty: 5 }] }, { field: 'qty', op: 'gt', value: 0 }),
    [{ id: 2, qty: 5 }],
  );
  assert.deepEqual(
    runBuiltinTransform('json.merge', { b: { y: 2 }, a: { x: 1 } }),
    { a: { x: 1 }, b: { y: 2 } },
  );
  assert.deepEqual(
    runBuiltinTransform('table.aggregate', { rows: [{ wh: 'W1', qty: 3 }, { wh: 'W1', qty: 7 }, { wh: 'W2', qty: 2 }] }, { groupBy: 'wh', sumField: 'qty' }),
    { totalRows: 3, groups: [{ wh: 'W1', count: 2, sum: 10, min: 3, max: 7 }, { wh: 'W2', count: 1, sum: 2, min: 2, max: 2 }] },
  );
  assert.deepEqual(
    runBuiltinTransform('kitting.summarize', { reportDate: '2026-12-29', kitting: { workOrderNo: 'WO-1', shortageCount: 0 }, hasShortage: false, shortageMaterials: null }),
    { reportDate: '2026-12-29', workOrderNo: 'WO-1', ready: true, hasShortage: false, shortageCount: 0, shortageMaterialsIncluded: false, shortageItems: [], status: 'READY' },
  );
  assert.deepEqual(
    runBuiltinTransform('template.format_markdown', { wo: 'WO-1', status: 'READY' }, { template: 'WO {{wo}}: {{status}}' }),
    { markdown: 'WO WO-1: READY' },
  );

  const plan = makeInventoryPlan();
  assert.equal(validateDataAgainstRestrictedSchema({ itemCode: 'MAT-001' }, plan.inputSchema).ok, true);
  assert.equal(validateDataAgainstRestrictedSchema({ itemCode: 'MAT-001', extra: 1 }, plan.inputSchema).ok, false);

  const dry = runDryRun(plan, { itemCode: 'MAT-001' });
  assert.equal(dry.ok, true);
  assert.equal(dry.dshSpawned, false);
  assert.match(dry.dagSpecDigest, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(dry.topologicalLayers, [['query_inventory']]);

  const dir = mkdtempSync(join(tmpdir(), 'dag-dryrun-'));
  try {
    const planFile = join(dir, 'plan.json');
    const inputFile = join(dir, 'input.json');
    writeFileSync(planFile, JSON.stringify(plan));
    writeFileSync(inputFile, JSON.stringify({ itemCode: 'MAT-001' }));
    const stdout = execFileSync(process.execPath, [DAG_RUNNER_CLI, '--dry-run', '--plan', planFile, '--input', inputFile], { encoding: 'utf8' });
    const parsed = JSON.parse(stdout);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.dshSpawned, false);
    assert.equal(parsed.dagSpecDigest, dry.dagSpecDigest);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
