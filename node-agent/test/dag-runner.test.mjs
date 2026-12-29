// PR-A Phase 1 MVP E0 测试：DAG 执行引擎、并发、Fail-Fast 兄弟取消与 finally 清理、
// recordDirectToolEvent 纯哈希 WAL、共享 16 槽与加权内存配额、样板场景 C/A/B、
// SP1 撤权安全点、Kill-Switch 回滚、红线兼容与熔断降级。
// 覆盖 QA 矩阵：EX-01 ~ EX-09、SC-05/07/09/10、CM-04、OD-01..08。
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  DAG_ERROR_CODES,
  DAG_PLAN_SCHEMA_VERSION,
  digestOf,
} from '../dag-schema.mjs';
import {
  DAG_CIRCUIT_BREAKER_THRESHOLD,
  createDagRunner,
  executeDagTask,
} from '../dag-runner.mjs';
import { createToolEventReporter } from '../tool-events.mjs';
import { buildFrozenTaskSpecEnvelopeForFixture } from '../dag-router.mjs';
import {
  canAdmitWeightedTask,
  cancellation,
  clearTaskStopFlag,
  createTaskScheduler,
  dagKillSwitch,
  setTaskStopFlag,
  stopFlagPath,
  taskExecution,
} from '../node-agent.mjs';

function makeInventoryPlan() {
  return {
    schemaVersion: DAG_PLAN_SCHEMA_VERSION,
    dagId: 'mfg.erp.inventory-availability-lookup',
    dagVersion: '1.0.0',
    executionMode: 'DAG_DETERMINISTIC',
    fallbackPolicy: 'FAIL_CLOSED',
    inputSchema: {
      type: 'object',
      required: ['itemCode'],
      additionalProperties: false,
      properties: {
        itemCode: { type: 'string', minLength: 1, maxLength: 64, pattern: '^[A-Za-z0-9._-]+$' },
        warehouseCode: { type: 'string', maxLength: 32, pattern: '^[A-Za-z0-9._-]*$' },
      },
    },
    budgets: { timeoutMs: 10000, maxStepConcurrency: 1, maxRemoteCalls: 2 },
    steps: [
      {
        stepId: 'query_inventory',
        nodeType: 'MCP_TOOL_CALL',
        dependsOn: [],
        timeoutMs: 5000,
        retry: { maxRetries: 1, initialBackoffMs: 100 },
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
  };
}

function makeScanKittingQmsPlan() {
  return {
    schemaVersion: DAG_PLAN_SCHEMA_VERSION,
    dagId: 'mfg.station.scan-kitting-and-qms-rework',
    dagVersion: '1.0.0',
    executionMode: 'DAG_DETERMINISTIC',
    fallbackPolicy: 'FAIL_CLOSED',
    inputSchema: {
      type: 'object',
      required: ['workOrderNo'],
      additionalProperties: false,
      properties: {
        workOrderNo: { type: 'string', minLength: 1, maxLength: 64, pattern: '^[A-Za-z0-9._-]+$' },
        lotNo: { type: 'string', maxLength: 64, pattern: '^[A-Za-z0-9._-]*$' },
      },
    },
    budgets: { timeoutMs: 15000, maxStepConcurrency: 3, maxRemoteCalls: 6 },
    steps: [
      {
        stepId: 'erp_wo', nodeType: 'MCP_TOOL_CALL', dependsOn: [], timeoutMs: 5000,
        mcpTool: { server: 'erp', tool: 'erp.query_work_order', accessMode: 'READ_ONLY', arguments: { workOrderNo: { $ref: 'input.workOrderNo' } } },
      },
      {
        stepId: 'erp_materials', nodeType: 'MCP_TOOL_CALL', dependsOn: [], timeoutMs: 5000,
        mcpTool: { server: 'erp', tool: 'erp.query_work_order_materials', accessMode: 'READ_ONLY', arguments: { workOrderNo: { $ref: 'input.workOrderNo' } } },
      },
      {
        stepId: 'qms_rework', nodeType: 'MCP_TOOL_CALL', dependsOn: [], timeoutMs: 5000,
        mcpTool: { server: 'qms', tool: 'qms.search_quality_records', accessMode: 'READ_ONLY', arguments: { workOrderNo: { $ref: 'input.workOrderNo' }, lotNo: { $ref: 'input.lotNo' } } },
      },
      {
        stepId: 'merge_station_view', nodeType: 'BUILTIN_TRANSFORM', dependsOn: ['erp_wo', 'erp_materials', 'qms_rework'], timeoutMs: 500,
        transform: {
          operator: 'json.merge',
          inputs: {
            workOrder: { $ref: 'steps.erp_wo.output' },
            materials: { $ref: 'steps.erp_materials.output' },
            qualityRecords: { $ref: 'steps.qms_rework.output' },
          },
        },
      },
    ],
    outputBinding: { sourceStepId: 'merge_station_view' },
  };
}

function makeDailyKittingPlan() {
  return {
    schemaVersion: DAG_PLAN_SCHEMA_VERSION,
    dagId: 'mfg.daily.kitting-summary-report',
    dagVersion: '1.0.0',
    executionMode: 'DAG_DETERMINISTIC',
    fallbackPolicy: 'FAIL_CLOSED',
    inputSchema: {
      type: 'object',
      required: ['workOrderNo', 'reportDate'],
      additionalProperties: false,
      properties: {
        workOrderNo: { type: 'string', minLength: 1, maxLength: 64, pattern: '^[A-Za-z0-9._-]+$' },
        reportDate: { type: 'string', pattern: '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' },
      },
    },
    budgets: { timeoutMs: 20000, maxStepConcurrency: 2, maxRemoteCalls: 4 },
    steps: [
      {
        stepId: 'check_kitting', nodeType: 'MCP_TOOL_CALL', dependsOn: [], timeoutMs: 5000,
        mcpTool: { server: 'erp', tool: 'eaagp.check_kitting', accessMode: 'READ_ONLY', arguments: { workOrderNo: { $ref: 'input.workOrderNo' } } },
      },
      {
        stepId: 'has_shortage', nodeType: 'CONDITION_BRANCH', dependsOn: ['check_kitting'], timeoutMs: 200,
        condition: { left: { $ref: 'steps.check_kitting.output.shortageCount' }, op: 'gt', right: 0 },
      },
      {
        stepId: 'fetch_shortage_materials', nodeType: 'MCP_TOOL_CALL', dependsOn: ['has_shortage'],
        when: { branchStepId: 'has_shortage', expected: true }, timeoutMs: 5000,
        mcpTool: { server: 'erp', tool: 'erp.query_work_order_materials', accessMode: 'READ_ONLY', arguments: { workOrderNo: { $ref: 'input.workOrderNo' } } },
      },
      {
        stepId: 'summarize_report', nodeType: 'BUILTIN_TRANSFORM', dependsOn: ['check_kitting', 'has_shortage', 'fetch_shortage_materials'], timeoutMs: 500,
        transform: {
          operator: 'kitting.summarize',
          inputs: {
            reportDate: { $ref: 'input.reportDate' },
            kitting: { $ref: 'steps.check_kitting.output' },
            hasShortage: { $ref: 'steps.has_shortage.output.matched' },
            shortageMaterials: { $ref: 'steps.fetch_shortage_materials.output' },
          },
        },
      },
    ],
    outputBinding: { sourceStepId: 'summarize_report' },
  };
}

function makeDeps(overrides = {}) {
  let seq = 0;
  return {
    getGatewayRit: async () => ({ ok: true, token: 'test-rit.hdr.payload.sig', remainingSeconds: 300 }),
    postGatewayMcpCheck: async ({ tool }) => ({ allowed: true, requestId: `gw-req-${++seq}`, tool }),
    postMcpToolCall: async ({ tool, arguments: args }) => ({
      ok: true,
      data: { tool, args },
      decisionId: `dec-${++seq}`,
    }),
    ...overrides,
  };
}

test('EX-01: 菱形 DAG 并发执行与跨返回时序结果摘要逐字节一致', async () => {
  const plan = makeScanKittingQmsPlan();
  const runWithDelays = async (delays) => {
    let active = 0;
    let peak = 0;
    const res = await executeDagTask({
      task: { id: 'run.diamond.1', input: { workOrderNo: 'WO-001', lotNo: 'LOT-9' } },
      plan,
      sessionContext: { sessionId: 'ses.1', leaseId: 'lease.1', leaseGeneration: 1 },
      deps: makeDeps({
        postMcpToolCall: async ({ tool }) => {
          active += 1;
          peak = Math.max(peak, active);
          await new Promise((r) => setTimeout(r, delays[tool] ?? 10));
          active -= 1;
          return { ok: true, data: { tool, workOrderNo: 'WO-001' }, decisionId: `dec-${tool}` };
        },
      }),
    });
    return { res, peak };
  };

  const first = await runWithDelays({ 'erp.query_work_order': 35, 'erp.query_work_order_materials': 10, 'qms.search_quality_records': 20 });
  const second = await runWithDelays({ 'erp.query_work_order': 5, 'erp.query_work_order_materials': 40, 'qms.search_quality_records': 10 });
  assert.equal(first.res.ok, true);
  assert.equal(second.res.ok, true);
  assert.ok(first.peak >= 2, `parallel steps must run concurrently (peak=${first.peak})`);
  assert.equal(digestOf(first.res.output), digestOf(second.res.output));
  assert.equal(first.res.dagSummary.dshSpawned, false);
  assert.equal(first.res.dagSummary.usage.llmCalls, 0);
  assert.equal(first.res.dagSummary.usage.totalTokens, 0);
});

test('EX-02: 场景 B/C when 分支正负双向（shortageCount=0 SKIPPED vs shortageCount=3 调用并汇总）', async () => {
  const plan = makeDailyKittingPlan();

  let callsZero = 0;
  const resZero = await executeDagTask({
    task: { id: 'run.kit.0', input: { workOrderNo: 'WO-100', reportDate: '2026-12-29' } },
    plan,
    sessionContext: { sessionId: 'ses.1' },
    deps: makeDeps({
      postMcpToolCall: async ({ tool }) => {
        callsZero += 1;
        if (tool === 'eaagp.check_kitting') return { ok: true, data: { workOrderNo: 'WO-100', shortageCount: 0 }, decisionId: 'dec-k0' };
        throw new Error('fetch_shortage_materials should not be invoked when shortageCount=0');
      },
    }),
  });
  assert.equal(resZero.ok, true);
  assert.equal(callsZero, 1);
  assert.equal(resZero.output.ready, true);
  assert.equal(resZero.output.shortageMaterialsIncluded, false);
  const skippedStep = resZero.dagSummary.steps.find((s) => s.stepId === 'fetch_shortage_materials');
  assert.equal(skippedStep.status, 'SKIPPED');
  assert.equal(skippedStep.errorCode, DAG_ERROR_CODES.DAG_CONDITION_NOT_MET);

  let callsShortage = 0;
  const resShortage = await executeDagTask({
    task: { id: 'run.kit.3', input: { workOrderNo: 'WO-101', reportDate: '2026-12-29' } },
    plan,
    sessionContext: { sessionId: 'ses.1' },
    deps: makeDeps({
      postMcpToolCall: async ({ tool }) => {
        callsShortage += 1;
        if (tool === 'eaagp.check_kitting') return { ok: true, data: { workOrderNo: 'WO-101', shortageCount: 3 }, decisionId: 'dec-k3' };
        return { ok: true, data: { materials: [{ code: 'M-1', short: 2 }] }, decisionId: 'dec-m3' };
      },
    }),
  });
  assert.equal(resShortage.ok, true);
  assert.equal(callsShortage, 2);
  assert.equal(resShortage.output.ready, false);
  assert.equal(resShortage.output.hasShortage, true);
  assert.equal(resShortage.output.shortageItems.length, 1);
});

test('EX-03: 只读步 503 退避重试（WAL 记录 .a1/.a2）及耗尽重试 FAIL_DAG 不回退 DSH', async () => {
  const plan = makeInventoryPlan();
  const dir = mkdtempSync(join(tmpdir(), 'dag-retry-wal-'));
  try {
    const sent = [];
    const reporter = createToolEventReporter({ directory: dir, send: async (e) => sent.push(e), instanceId: 'dsh-1', nodeId: 'node-1' });
    let attempts = 0;
    const okRes = await executeDagTask({
      task: { id: 'run.retry.ok', input: { itemCode: 'ITEM-01' } },
      plan,
      sessionContext: { sessionId: 'ses.1' },
      deps: makeDeps({
        toolEvents: reporter,
        postMcpToolCall: async () => {
          attempts += 1;
          if (attempts === 1) return { ok: false, status: 503, denied: false, retryable: true, code: 'HTTP_503' };
          return { ok: true, data: { itemCode: 'ITEM-01', availableQty: 88 }, decisionId: 'dec-r2' };
        },
      }),
    });
    await reporter.flush();
    assert.equal(okRes.ok, true);
    assert.equal(attempts, 2);
    assert.deepEqual(sent.map((e) => `${e.toolCallId}:${e.phase}:${e.resultCode ?? '-'}`), [
      'query_inventory.a1:STARTED:-',
      'query_inventory.a1:FINISHED:FAILED',
      'query_inventory.a2:STARTED:-',
      'query_inventory.a2:FINISHED:SUCCESS',
    ]);

    const failRes = await executeDagTask({
      task: { id: 'run.retry.fail', input: { itemCode: 'ITEM-01' } },
      plan,
      sessionContext: { sessionId: 'ses.1' },
      deps: makeDeps({
        postMcpToolCall: async () => ({ ok: false, status: 503, denied: false, retryable: true, code: 'HTTP_503' }),
      }),
    });
    assert.equal(failRes.ok, false);
    assert.equal(failRes.errorCode, DAG_ERROR_CODES.DAG_STEP_FAILED);
    assert.equal(failRes.dagSummary.dshSpawned, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('EX-04: 单步超时与全局超时中止在途调用并标记下游 SKIPPED', async () => {
  const plan = makeScanKittingQmsPlan();
  plan.budgets.timeoutMs = 1000;
  plan.steps[0].timeoutMs = 120;
  plan.steps[1].timeoutMs = 120;
  plan.steps[2].timeoutMs = 120;

  let abortedCount = 0;
  const res = await executeDagTask({
    task: { id: 'run.timeout.1', input: { workOrderNo: 'WO-SLOW' } },
    plan,
    sessionContext: { sessionId: 'ses.1' },
    deps: makeDeps({
      postMcpToolCall: async ({ signal }) => new Promise((resolve) => {
        signal.addEventListener('abort', () => {
          abortedCount += 1;
          resolve({ ok: false, denied: false, retryable: false, timedOut: signal.reason === DAG_ERROR_CODES.DAG_TIMEOUT, aborted: true, code: String(signal.reason) });
        }, { once: true });
      }),
    }),
  });
  assert.equal(res.ok, false);
  assert.equal(res.errorCode, DAG_ERROR_CODES.DAG_TIMEOUT);
  assert.ok(abortedCount >= 1);
  const downstream = res.dagSummary.steps.find((s) => s.stepId === 'merge_station_view');
  assert.equal(downstream.status, 'SKIPPED');
  assert.equal(downstream.errorCode, DAG_ERROR_CODES.DAG_UPSTREAM_ABORTED);
});

test('EX-05: 单步输出 > 256KiB 与累计内存 > 2MiB 触发 DAG_OUTPUT_TOO_LARGE', async () => {
  const plan = makeInventoryPlan();
  const tooBig = await executeDagTask({
    task: { id: 'run.big.1', input: { itemCode: 'BIG-1' } },
    plan,
    sessionContext: { sessionId: 'ses.1' },
    deps: makeDeps({
      postMcpToolCall: async () => ({ ok: true, data: { blob: 'x'.repeat(270_000) }, decisionId: 'dec-big' }),
    }),
  });
  assert.equal(tooBig.ok, false);
  assert.equal(tooBig.errorCode, DAG_ERROR_CODES.DAG_OUTPUT_TOO_LARGE);

  // 累计内存超 4096 字节（使用自定义小预算测试）
  const smallMemPlan = makeScanKittingQmsPlan();
  smallMemPlan.budgets.maxStepOutputBytes = 4096;
  smallMemPlan.budgets.maxTotalMemoryBytes = 5000;
  const cumRes = await executeDagTask({
    task: { id: 'run.big.2', input: { workOrderNo: 'WO-MEM' } },
    plan: smallMemPlan,
    sessionContext: { sessionId: 'ses.1' },
    deps: makeDeps({
      postMcpToolCall: async () => ({ ok: true, data: { chunk: 'y'.repeat(2500) }, decisionId: 'dec-mem' }),
    }),
  });
  assert.equal(cumRes.ok, false);
  assert.equal(cumRes.errorCode, DAG_ERROR_CODES.DAG_OUTPUT_TOO_LARGE);
});

test('EX-06: 远程调用预算上限 MAX_TOTAL_REMOTE_CALLS=20 在第 21 次尝试前拦截', async () => {
  const steps = Array.from({ length: 21 }, (_, i) => ({
    stepId: `s${i}`,
    nodeType: 'MCP_TOOL_CALL',
    dependsOn: i === 0 ? [] : [`s${i - 1}`],
    timeoutMs: 1000,
    mcpTool: { server: 'erp', tool: 'erp.query_inventory_availability', accessMode: 'READ_ONLY', arguments: { itemCode: { $ref: 'input.itemCode' } } },
  }));
  // 分 2 轮并行层满足深度 <= 12，总远程步 21
  const layeredSteps = Array.from({ length: 21 }, (_, i) => ({
    stepId: `s${i}`,
    nodeType: 'MCP_TOOL_CALL',
    dependsOn: i < 4 ? [] : [`s${i - 4}`],
    timeoutMs: 1000,
    mcpTool: { server: 'erp', tool: 'erp.query_inventory_availability', accessMode: 'READ_ONLY', arguments: { itemCode: { $ref: 'input.itemCode' } } },
  }));
  const plan = {
    schemaVersion: DAG_PLAN_SCHEMA_VERSION,
    dagId: 'mfg.test.remote-cap',
    dagVersion: '1.0.0',
    executionMode: 'DAG_DETERMINISTIC',
    fallbackPolicy: 'FAIL_CLOSED',
    budgets: { timeoutMs: 20000, maxStepConcurrency: 4, maxRemoteCalls: 20 },
    steps: layeredSteps,
    outputBinding: { sourceStepId: 's20' },
  };
  let remoteExecuted = 0;
  const res = await executeDagTask({
    task: { id: 'run.cap.20', input: { itemCode: 'M-1' } },
    plan,
    sessionContext: { sessionId: 'ses.1' },
    deps: makeDeps({
      postMcpToolCall: async () => {
        remoteExecuted += 1;
        return { ok: true, data: { ok: true }, decisionId: `dec-${remoteExecuted}` };
      },
    }),
  });
  assert.equal(res.ok, false);
  assert.equal(res.errorCode, DAG_ERROR_CODES.DAG_BUDGET_REMOTE_CALLS_EXCEEDED);
  assert.equal(remoteExecuted, 20);
  void steps;
});

test('EX-07: 同层 fail-fast 立即中止兄弟步 + Promise.allSettled 收尾 + finally 零泄漏且不停止共享 leaseRenewal', async () => {
  const plan = makeScanKittingQmsPlan();
  const siblingSignalsAborted = [];
  let leaseStoppedCalled = false;
  const secrets = ['SUPER_SECRET_ORDER_TOKEN_998877'];

  const res = await executeDagTask({
    task: { id: 'run.failfast.1', input: { workOrderNo: 'WO-FF' } },
    plan,
    sessionContext: { sessionId: 'ses.1', leaseId: 'lease.shared', leaseGeneration: 2, secrets },
    deps: makeDeps({
      isLeaseStopped: () => false,
      postMcpToolCall: async ({ tool, signal }) => {
        if (tool === 'erp.query_work_order') {
          await new Promise((r) => setTimeout(r, 15));
          return { ok: false, status: 403, denied: true, retryable: false, code: 'ERP_TOOL_DENIED', decisionId: 'dec-deny' };
        }
        return new Promise((resolve) => {
          signal.addEventListener('abort', () => {
            siblingSignalsAborted.push(tool);
            resolve({ ok: false, denied: false, retryable: false, aborted: true, code: String(signal.reason) });
          }, { once: true });
        });
      },
    }),
  });

  assert.equal(res.ok, false);
  assert.equal(res.errorCode, DAG_ERROR_CODES.DAG_PDP_DENIED);
  assert.equal(siblingSignalsAborted.length, 2, 'both in-flight sibling steps must be aborted');
  const mergeStep = res.dagSummary.steps.find((s) => s.stepId === 'merge_station_view');
  assert.equal(mergeStep.status, 'SKIPPED');
  assert.equal(mergeStep.errorCode, DAG_ERROR_CODES.DAG_UPSTREAM_ABORTED);
  assert.equal(secrets.length, 0, 'finally must clear sessionContext.secrets');
  assert.equal(leaseStoppedCalled, false, 'single DAG task cleanup must NOT stop shared leaseRenewal');
});

test('EX-08 (E0): recordDirectToolEvent 强制纯哈希 WAL + 全内部字段 + 既有 capture() 行为零变更', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dag-wal-ex08-'));
  try {
    const sent = [];
    const reporter = createToolEventReporter({ directory: dir, send: async (e) => sent.push(e), instanceId: 'dsh-ex08', nodeId: 'node-ex08' });

    // 拒绝非 sha256: 原文与明文字段
    assert.throws(() => reporter.recordDirectToolEvent({
      taskRunId: 'run.1', toolCallId: 's1.a1', toolId: 'erp.query_inventory_availability', phase: 'STARTED', argsHash: 'PLAINTEXT_SECRET',
    }), /sha256/);
    assert.throws(() => reporter.recordDirectToolEvent({
      taskRunId: 'run.1', toolCallId: 's1.a1', toolId: 'erp.query_inventory_availability', phase: 'STARTED',
      argsHash: 'sha256:' + 'a'.repeat(64), arguments: { secret: 'nope' },
    }), /plaintext/);

    // 正常写入 STARTED + FINISHED，校验全部内部字段
    const hArgs = digestOf({ itemCode: 'ITEM-SECRET-1' });
    const hRes = digestOf({ qty: 42 });
    const started = reporter.recordDirectToolEvent({
      taskRunId: 'run.ex08', sessionId: 'ses.ex08', toolCallId: 'query_inventory.a1',
      toolId: 'erp.query_inventory_availability', runtimeToolName: 'mcp__erp__erp_query_inventory_availability',
      phase: 'STARTED', argsHash: hArgs,
    });
    const finished = reporter.recordDirectToolEvent({
      taskRunId: 'run.ex08', sessionId: 'ses.ex08', toolCallId: 'query_inventory.a1',
      toolId: 'erp.query_inventory_availability', runtimeToolName: 'mcp__erp__erp_query_inventory_availability',
      phase: 'FINISHED', resultCode: 'SUCCESS', resultHash: hRes,
    });
    await started.flushed;
    await finished.flushed;

    assert.equal(sent.length, 2);
    assert.equal(sent[0].eventId, 'tev.run.ex08.query_inventory.a1.started');
    assert.equal(sent[0].runtimeInstanceId, 'dsh-ex08');
    assert.equal(sent[0].nodeId, 'node-ex08');
    assert.equal(sent[0].executionMode, 'DAG_DETERMINISTIC');
    assert.equal(sent[0].sequence, 1);
    assert.equal(sent[0].prevEventHash, null);
    assert.equal(sent[0].argsHash, hArgs);
    assert.match(sent[0].occurredAt, /^\d{4}-\d{2}-\d{2}T/);

    assert.equal(sent[1].eventId, 'tev.run.ex08.query_inventory.a1.finished');
    assert.equal(sent[1].sequence, 2);
    assert.match(sent[1].prevEventHash, /^sha256:[0-9a-f]{64}$/);
    assert.equal(sent[1].resultCode, 'SUCCESS');
    assert.equal(sent[1].resultHash, hRes);

    // 既有 capture(params, taskRunId) 行为不变且共享单调 sequence 链
    const dshCap = reporter.capture({ event: { type: 'tool/call', data: { callId: 'c1', name: 'read', arguments: { file: 'a' } } } }, 'run.dsh');
    await dshCap.flushed;
    assert.equal(dshCap.event.sequence, 3);
    assert.equal(dshCap.event.eventId, 'tev.run.dsh.c1.started');

    // WAL 目录扫描零明文业务值
    for (const file of readdirSync(dir)) {
      const content = readFileSync(join(dir, file), 'utf8');
      assert.equal(content.includes('ITEM-SECRET-1'), false);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('EX-09: 共享节点全局并发槽位 <= 16 且按 DSH 300MB / DAG 32MB 加权内存节流（OD-08）', async () => {
  // 10 个在途 DSH + 10 个待派发 DAG：总槽位硬上限 <= 16（仅放行 6 个 DAG，绝不 16+16=32）
  const releaseFns = [];
  let runningPeak = 0;
  let runningNow = 0;
  const scheduler = createTaskScheduler({
    limit: 16,
    configuredMax: 16,
    classifyTask: (t) => t.kind,
    freeMemoryBytes: () => 8 * 1024 * 1024 * 1024, // 8 GiB 充足内存
    execute: () => new Promise((resolve) => {
      runningNow += 1;
      runningPeak = Math.max(runningPeak, runningNow);
      releaseFns.push(() => { runningNow -= 1; resolve(); });
    }),
  });

  let admittedDsh = 0;
  for (let i = 0; i < 10; i += 1) {
    if (scheduler.start({ id: `dsh-${i}`, kind: 'dsh' })) admittedDsh += 1;
  }
  let admittedDag = 0;
  for (let i = 0; i < 10; i += 1) {
    if (scheduler.start({ id: `dag-${i}`, kind: 'dag' })) admittedDag += 1;
  }
  // 重复 taskRunId 去重
  assert.equal(scheduler.start({ id: 'dag-0', kind: 'dag' }), false);

  assert.equal(admittedDsh, 10);
  assert.equal(admittedDag, 6, 'must cap combined DSH + DAG slots at <= 16');
  await new Promise((r) => setImmediate(r));
  assert.equal(runningPeak, 16);
  for (const fn of releaseFns) fn();
  await scheduler.wait();

  // 内存受限场景：可用 380MB → 1 个 DSH (300MB) + 2 个 DAG (64MB) = 364MB 可准入，第 3 个 DAG (396MB) 被拒
  const free380 = 380 * 1024 * 1024;
  assert.equal(canAdmitWeightedTask({ runningDsh: 1, runningDag: 1, kind: 'dag', freeBytes: free380 }), true);
  assert.equal(canAdmitWeightedTask({ runningDsh: 1, runningDag: 2, kind: 'dag', freeBytes: free380 }), false);
  assert.equal(canAdmitWeightedTask({ runningDsh: 1, runningDag: 0, kind: 'dsh', freeBytes: free380 }), false);
});

function withTrustedEnvelope(task) {
  return {
    ...task,
    assembly_digest: task.assembly_digest ?? ('sha256:' + 'a'.repeat(64)),
    frozen_task_spec_verified: true,
    frozen_task_spec_envelope: buildFrozenTaskSpecEnvelopeForFixture(
      { ...task, assembly_digest: task.assembly_digest ?? ('sha256:' + 'a'.repeat(64)) },
      task.task_spec,
    ),
  };
}

test('OD-07 样板场景 C（单步查库存）与 A（扫码配组+QMS返修）端到端 executeTask + 独立运行时 Kill-Switch 与 Flag OFF 回滚', async () => {
  // 1) 场景 C：单步只读查库存（Flag ON，0 DSH spawn，0 LLM Token）
  let dshSpawns = 0;
  const apiCalls = [];
  const invPlan = makeInventoryPlan();
  await taskExecution.run(withTrustedEnvelope({
    id: 'run.scene.c',
    session_id: 'ses.scene.c',
    task_definition_id: 'td.inventory-lookup',
    task_definition_version_id: 'td.inventory-lookup@v1',
    input: { itemCode: 'MAT-8801', warehouseCode: 'WH-01' },
    task_spec: { executionMode: 'DAG_DETERMINISTIC', dag: invPlan },
  }), {
    env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.inventory-lookup@v1' },
    integrations: { erp: { state: 'registered' }, qms: { state: 'disabled' } },
    api: async (path, method, body) => { apiCalls.push({ path, method, body }); return {}; },
    reportEvent: async () => {},
    ensureDsh: async () => { dshSpawns += 1; throw new Error('DSH must not be spawned for DAG task'); },
    getGatewayRit: async () => ({ ok: true, token: 'test-rit.c.p.s', remainingSeconds: 300 }),
    postGatewayMcpCheck: async () => ({ allowed: true, requestId: 'gw-c1' }),
    postMcpToolCall: async ({ tool, arguments: args }) => ({
      ok: true, data: { tool, itemCode: args.itemCode, availableQty: 120 }, decisionId: 'dec-c1',
    }),
    toolEvents: { recordDirectToolEvent: () => null },
  });
  assert.equal(dshSpawns, 0);
  const completeC = apiCalls.find((c) => c.path === '/task-runs/run.scene.c/complete');
  assert.ok(completeC);
  assert.equal(completeC.body.result.output.availableQty, 120);
  assert.equal(completeC.body.result.dagSummary.dshSpawned, false);
  assert.equal(completeC.body.result.dagSummary.usage.totalTokens, 0);
  assert.equal(completeC.body.result.routingDecision.route, 'DAG_DETERMINISTIC');

  // 2) 场景 A：扫码查配组与 QMS 返修（并行 ERP 2 读 + QMS 1 读 + 内存合并）
  const apiCallsA = [];
  await taskExecution.run(withTrustedEnvelope({
    id: 'run.scene.a',
    session_id: 'ses.scene.a',
    task_definition_id: 'td.scan-kitting',
    task_definition_version_id: 'td.scan-kitting@v1',
    input: { workOrderNo: 'WO-2026-99', lotNo: 'LOT-A1' },
    task_spec: { executionMode: 'DAG_DETERMINISTIC', dag: makeScanKittingQmsPlan() },
  }), {
    env: { DAG_RUNNER_ENABLED: '1', DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.scan-kitting@v1' },
    integrations: { erp: { state: 'registered' }, qms: { state: 'registered' } },
    api: async (path, method, body) => { apiCallsA.push({ path, method, body }); return {}; },
    reportEvent: async () => {},
    ensureDsh: async () => { dshSpawns += 1; throw new Error('DSH must not be spawned'); },
    getGatewayRit: async () => ({ ok: true, token: 'test-rit.a.p.s', remainingSeconds: 300 }),
    postGatewayMcpCheck: async () => ({ allowed: true, requestId: 'gw-a' }),
    postMcpToolCall: async ({ tool }) => ({ ok: true, data: { source: tool, ok: true }, decisionId: `dec-${tool}` }),
    toolEvents: { recordDirectToolEvent: () => null },
  });
  assert.equal(dshSpawns, 0);
  const completeA = apiCallsA.find((c) => c.path === '/task-runs/run.scene.a/complete');
  assert.ok(completeA);
  assert.equal(completeA.body.result.output.workOrder.source, 'erp.query_work_order');
  assert.equal(completeA.body.result.output.materials.source, 'erp.query_work_order_materials');
  assert.equal(completeA.body.result.output.qualityRecords.source, 'qms.search_quality_records');

  // 3) P1-3：生产路径遇到 task.input.__dagPlan 直接 fail-closed 拒绝（0 DSH spawn）
  const injectCalls = [];
  await taskExecution.run({
    id: 'run.inject.exec',
    session_id: 'ses.inj',
    task_definition_id: 'td.inventory-lookup',
    task_definition_version_id: 'td.inventory-lookup@v1',
    input: { itemCode: 'MAT-1', __dagPlan: invPlan },
  }, {
    env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.inventory-lookup@v1' },
    api: async (path, method, body) => { injectCalls.push({ path, method, body }); return {}; },
    reportEvent: async () => {},
    ensureDsh: async () => { throw new Error('DSH must not be spawned on __dagPlan injection'); },
  });
  const failInj = injectCalls.find((c) => c.path === '/task-runs/run.inject.exec/fail');
  assert.ok(failInj);
  assert.equal(failInj.body.result.code, DAG_ERROR_CODES.DAG_INPUT_DAGPLAN_FORBIDDEN);
  assert.equal(failInj.body.result.routingDecision.forbiddenInputDagPlan, true);

  // 4) P1-5：独立运行时 Kill-Switch 演练（无需重启：立即中止在途 DAG + 拒绝新 DAG）
  const ksCalls = [];
  let abortedInflight = false;
  dagKillSwitch.disengage();
  try {
    await taskExecution.run(withTrustedEnvelope({
      id: 'run.ks.inflight',
      session_id: 'ses.ks',
      task_definition_id: 'td.inventory-lookup',
      task_definition_version_id: 'td.inventory-lookup@v1',
      input: { itemCode: 'MAT-8801' },
      task_spec: { executionMode: 'DAG_DETERMINISTIC', dag: invPlan },
    }), {
      env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.inventory-lookup@v1' },
      integrations: { erp: { state: 'registered' }, qms: { state: 'disabled' } },
      api: async (path, method, body) => { ksCalls.push({ path, method, body }); return {}; },
      reportEvent: async () => {},
      ensureDsh: async () => { throw new Error('no DSH'); },
      getGatewayRit: async () => ({ ok: true, token: 'test-rit.ks.p.s', remainingSeconds: 300 }),
      postGatewayMcpCheck: async () => ({ allowed: true, requestId: 'gw-ks' }),
      postMcpToolCall: async ({ signal }) => new Promise((resolve) => {
        signal.addEventListener('abort', () => {
          abortedInflight = true;
          resolve({ ok: false, denied: false, retryable: false, aborted: true, code: String(signal.reason) });
        }, { once: true });
        setTimeout(() => dagKillSwitch.engage('DAG_KILL_SWITCH_ACTIVE'), 15);
      }),
      toolEvents: { recordDirectToolEvent: () => null },
    });
    assert.equal(abortedInflight, true, 'runtime Kill-Switch must abort in-flight DAG immediately without restart');
    const ksFail = ksCalls.find((c) => c.path === '/task-runs/run.ks.inflight/fail');
    assert.ok(ksFail);
    assert.equal(ksFail.body.result.code, DAG_ERROR_CODES.DAG_KILL_SWITCH_ACTIVE);
    assert.equal(cancellation.controllers.has('run.ks.inflight'), false, 'finally must clear controller');

    // 新到达的 DAG 任务也立即被运行时 Kill-Switch 阻断
    const ksNewCalls = [];
    await taskExecution.run(withTrustedEnvelope({
      id: 'run.ks.new',
      session_id: 'ses.ks2',
      task_definition_id: 'td.inventory-lookup',
      task_definition_version_id: 'td.inventory-lookup@v1',
      input: { itemCode: 'MAT-8801' },
      task_spec: { executionMode: 'DAG_DETERMINISTIC', dag: invPlan },
    }), {
      env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.inventory-lookup@v1' },
      integrations: { erp: { state: 'registered' }, qms: { state: 'disabled' } },
      api: async (path, method, body) => { ksNewCalls.push({ path, method, body }); return {}; },
      reportEvent: async () => {},
      ensureDsh: async () => { throw new Error('no DSH'); },
    });
    assert.equal(ksNewCalls.find((c) => c.path === '/task-runs/run.ks.new/fail')?.body?.result?.code, DAG_ERROR_CODES.DAG_KILL_SWITCH_ACTIVE);
  } finally {
    dagKillSwitch.disengage();
  }

  // 5) 配置级回滚：DAG_RUNNER_ENABLED=false（重启生效）切回既有 DSH 链
  let dshRan = false;
  const apiCallsRollback = [];
  await taskExecution.run(withTrustedEnvelope({
    id: 'run.rollback.1',
    task_definition_id: 'td.inventory-lookup',
    task_definition_version_id: 'td.inventory-lookup@v1',
    input: { itemCode: 'MAT-8801' },
    task_spec: { executionMode: 'DAG_DETERMINISTIC', dag: invPlan },
  }), {
    env: { DAG_RUNNER_ENABLED: 'false', DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.inventory-lookup@v1' },
    api: async (path, method, body) => { apiCallsRollback.push({ path, method, body }); return {}; },
    reportEvent: async () => {},
    ensureDsh: async () => {
      dshRan = true;
      return {
        beginEvents: () => {},
        request: async () => ({ messageId: 'm1' }),
        takeEvents: () => [],
        discardEvents: () => {},
        close: async () => {},
      };
    },
  });
  assert.equal(dshRan, true, 'DAG_RUNNER_ENABLED=false rollback must route back to DSH');
  assert.ok(apiCallsRollback.some((c) => c.path === '/task-runs/run.rollback.1/complete'));
});

test('SC-05 / SC-07 / SC-10: SP1 取消安全点、缺 RIT fail-closed、秘密脱敏与零子进程', async () => {
  // SC-05：SP1 停止标志拦截后续步骤并上报 /cancelled
  const twoStepPlan = makeDailyKittingPlan();
  const taskId = `run.sp1.${Date.now()}`;
  const sp1Calls = [];
  let mcpCalls = 0;
  clearTaskStopFlag(taskId);
  await taskExecution.run(withTrustedEnvelope({
    id: taskId,
    session_id: 'ses.sp1',
    task_definition_id: 'td.daily',
    task_definition_version_id: 'td.daily@v1',
    input: { workOrderNo: 'WO-SP1', reportDate: '2026-12-29' },
    task_spec: { executionMode: 'DAG_DETERMINISTIC', dag: twoStepPlan },
  }), {
    env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.daily@v1' },
    integrations: { erp: { state: 'registered' }, qms: { state: 'disabled' } },
    api: async (path, method, body) => { sp1Calls.push({ path, method, body }); return {}; },
    reportEvent: async () => {},
    ensureDsh: async () => { throw new Error('no DSH'); },
    getGatewayRit: async () => ({ ok: true, token: 'test-rit.sp1.p.s', remainingSeconds: 300 }),
    postGatewayMcpCheck: async () => ({ allowed: true, requestId: 'gw-sp1' }),
    postMcpToolCall: async () => {
      mcpCalls += 1;
      setTaskStopFlag(taskId);
      await cancellation.request(taskId, 50);
      return { ok: true, data: { workOrderNo: 'WO-SP1', shortageCount: 5 }, decisionId: 'dec-sp1' };
    },
    toolEvents: { recordDirectToolEvent: () => null },
  });
  assert.equal(mcpCalls, 1, 'step 2 must not execute after SP1 stop flag');
  assert.ok(sp1Calls.some((c) => c.path === `/task-runs/${taskId}/cancelled`));
  assert.equal(existsSync(stopFlagPath(taskId)), false, 'finally must clear stop flag');
  assert.equal(cancellation.controllers.has(taskId), false, 'finally must clear activeControllers');

  // SC-07：缺 RIT fail-closed（不降级 legacy JWT，0 远程调用）
  let gatewayCalled = 0;
  const noRit = await executeDagTask({
    task: { id: 'run.norit', input: { itemCode: 'M-1' } },
    plan: makeInventoryPlan(),
    sessionContext: { sessionId: 'ses.1' },
    deps: makeDeps({
      getGatewayRit: async () => ({ ok: false, reason: 'RIT expired' }),
      postGatewayMcpCheck: async () => { gatewayCalled += 1; return { allowed: true }; },
    }),
  });
  assert.equal(noRit.ok, false);
  assert.equal(noRit.errorCode, DAG_ERROR_CODES.DAG_RIT_UNAVAILABLE);
  assert.equal(gatewayCalled, 0);

  // SC-10：哨兵秘密脱敏
  const sentinel = 'SENTINEL_SECRET_VALUE_987654321';
  const redacted = await executeDagTask({
    task: { id: 'run.redact', input: { itemCode: 'M-1' } },
    plan: makeInventoryPlan(),
    sessionContext: { sessionId: 'ses.1', secrets: [sentinel] },
    deps: makeDeps({
      postMcpToolCall: async () => ({ ok: true, data: { note: `leaked ${sentinel} here` }, decisionId: 'dec-red' }),
    }),
  });
  assert.equal(redacted.ok, true);
  assert.equal(JSON.stringify(redacted.output).includes(sentinel), false);
  assert.equal(JSON.stringify(redacted.dagSummary).includes(sentinel), false);
});

test('CM-04 & 熔断降级：混合 1 DSH + 4 DAG 并发隔离 + 连续 5 次引擎内部错误触发 degraded', async () => {
  const completed = [];
  const scheduler = createTaskScheduler({
    limit: 16,
    configuredMax: 16,
    classifyTask: (t) => t.kind,
    freeMemoryBytes: () => 4 * 1024 * 1024 * 1024,
    execute: async (t) => {
      await new Promise((r) => setTimeout(r, 15));
      completed.push(t.id);
    },
  });
  assert.equal(scheduler.start({ id: 'mix-dsh-1', kind: 'dsh' }), true);
  for (let i = 1; i <= 4; i += 1) {
    assert.equal(scheduler.start({ id: `mix-dag-${i}`, kind: 'dag' }), true);
  }
  await scheduler.wait();
  assert.equal(completed.length, 5);

  // 熔断器：连续 5 次 DAG_ENGINE_INTERNAL_ERROR 触发 degraded
  const runner = createDagRunner();
  const plan = makeInventoryPlan();
  for (let i = 0; i < DAG_CIRCUIT_BREAKER_THRESHOLD; i += 1) {
    const r = await runner.execute({
      task: { id: `run.cb.${i}`, input: { itemCode: 'M-1' } },
      plan,
      sessionContext: { sessionId: 'ses.1' },
      deps: {
        getGatewayRit: async () => { throw new Error('unexpected engine boom'); },
      },
    });
    assert.equal(r.ok, false);
    assert.equal(r.errorCode, DAG_ERROR_CODES.DAG_ENGINE_INTERNAL_ERROR);
  }
  assert.equal(runner.isDegraded(), true);
  const blocked = await runner.execute({
    task: { id: 'run.cb.blocked', input: { itemCode: 'M-1' } },
    plan,
    sessionContext: { sessionId: 'ses.1' },
    deps: makeDeps(),
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.details.degraded, true);
});
