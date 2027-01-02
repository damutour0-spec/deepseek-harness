// M5 预热（3a，E0 纯离线单测）：两套产线只读首试点 DAG 模板端到端离线验证 + 治理/安全门禁拦截。
// 覆盖：
// - 两套模板（daily-production-report-ro / workstation-kitting-lookup-ro）深度冻结、dag-schema 校验、稳定摘要；
// - 通过真实 dag-router.mjs + dag-runner.mjs（mock 只读工具执行器）确定性端到端离线跑通并验证聚合输出与纯哈希 WAL；
// - 写工具注入 / 非 allowlist 工具 / 触发器工具 / 非法 nodeType 确定性 fail-closed 拒绝；
// - 门禁防旁路：DAG_RUNNER_ENABLED=false 默认 OFF、frozen_task_spec_verified=false 拒绝、__dagPlan 注入拒绝、
//   digest 篡改拒绝、非法输入参数拒绝、Kill-Switch 文件哨兵与 FS 异常 fail-closed 拒绝；
// - 对既有非 DAG 路由与运行态零回归。
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  DAILY_PRODUCTION_REPORT_RO_TEMPLATE,
  M5_PILOT_DAG_TEMPLATES,
  M5_PILOT_TEMPLATE_SCHEMA_VERSION,
  PILOT_TEMPLATE_ERROR_CODES,
  PILOT_TEMPLATE_IDS,
  WORKSTATION_KITTING_LOOKUP_RO_TEMPLATE,
  buildPilotFrozenTaskForFixture,
  buildPilotTemplateDigestSummary,
  evaluatePilotTemplateRoute,
  getPilotDagTemplate,
  isRegisteredPilotTemplateId,
  listPilotDagTemplates,
  validatePilotTemplateInput,
  validateReadOnlyPilotTemplate,
} from '../dag-pilot-templates.mjs';
import { DAG_ERROR_CODES, validateDagPlan } from '../dag-schema.mjs';
import { resolveDagRoute } from '../dag-router.mjs';
import { executeDagTask, runDryRun } from '../dag-runner.mjs';
import { createToolEventReporter } from '../tool-events.mjs';

function makeOfflineDeps(handlers = {}) {
  let seq = 0;
  return {
    getGatewayRit: async () => ({ ok: true, token: 'offline-test-rit.hdr.payload.sig', remainingSeconds: 300 }),
    postGatewayMcpCheck: async ({ tool }) => ({ allowed: true, requestId: `gw-pilot-${++seq}`, tool }),
    postMcpToolCall: async ({ server, tool, arguments: args }) => {
      if (typeof handlers[tool] === 'function') {
        const data = await handlers[tool](args, { server, tool });
        return { ok: true, data, decisionId: `dec-pilot-${++seq}` };
      }
      return { ok: true, data: { server, tool, args }, decisionId: `dec-pilot-${++seq}` };
    },
  };
}

test('M5-TPL-01: 两套只读试点模板递归深度冻结、通过 dag-schema 静态校验且摘要确定稳定', () => {
  assert.deepEqual(PILOT_TEMPLATE_IDS, ['daily-production-report-ro', 'workstation-kitting-lookup-ro']);
  assert.equal(Object.isFrozen(M5_PILOT_DAG_TEMPLATES), true);
  assert.equal(Object.isFrozen(DAILY_PRODUCTION_REPORT_RO_TEMPLATE), true);
  assert.equal(Object.isFrozen(DAILY_PRODUCTION_REPORT_RO_TEMPLATE.plan), true);
  assert.equal(Object.isFrozen(DAILY_PRODUCTION_REPORT_RO_TEMPLATE.plan.steps), true);
  assert.equal(Object.isFrozen(DAILY_PRODUCTION_REPORT_RO_TEMPLATE.plan.steps[0].mcpTool), true);
  assert.equal(Object.isFrozen(WORKSTATION_KITTING_LOOKUP_RO_TEMPLATE), true);
  assert.equal(Object.isFrozen(WORKSTATION_KITTING_LOOKUP_RO_TEMPLATE.plan.steps[0].mcpTool), true);

  // 尝试原地篡改模板属性必须抛 TypeError（strict mode）
  assert.throws(() => { DAILY_PRODUCTION_REPORT_RO_TEMPLATE.plan.steps[0].mcpTool.accessMode = 'WRITE'; }, TypeError);
  assert.throws(() => { WORKSTATION_KITTING_LOOKUP_RO_TEMPLATE.defaultEnabled = true; }, TypeError);

  const listed = listPilotDagTemplates();
  assert.equal(listed.length, 2);
  for (const item of listed) {
    assert.equal(item.schemaVersion, M5_PILOT_TEMPLATE_SCHEMA_VERSION);
    assert.equal(item.defaultEnabled, false);
    assert.equal(item.readOnlyOnly, true);
    assert.match(item.dagSpecDigest, /^sha256:[0-9a-f]{64}$/);
    assert.equal(item.dagSpecDigest, item.rawPlanDigest, 'raw and normalized digests must match identically');
    assert.equal(isRegisteredPilotTemplateId(item.templateId), true);

    const tpl = getPilotDagTemplate(item.templateId);
    const schemaValidated = validateDagPlan(tpl.plan);
    assert.equal(schemaValidated.ok, true);
    assert.equal(schemaValidated.dagSpecDigest, tpl.dagSpecDigest);

    const summary = buildPilotTemplateDigestSummary(item.templateId);
    assert.deepEqual(summary, item);
    assert.equal(Object.isFrozen(summary), true);

    const dry = runDryRun(tpl.plan);
    assert.equal(dry.ok, true);
    assert.equal(dry.dshSpawned, false);
    assert.equal(dry.dagSpecDigest, tpl.dagSpecDigest);
  }

  assert.equal(isRegisteredPilotTemplateId('unknown-template'), false);
  assert.equal(getPilotDagTemplate('unknown-template'), null);
  assert.equal(buildPilotTemplateDigestSummary('unknown-template'), null);
});

test('M5-TPL-02: daily-production-report-ro 经真实 dag-router + dag-runner 离线端到端跑通并校验聚合输出与纯哈希 WAL', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'm5-pilot-daily-'));
  try {
    const walEvents = [];
    const toolEvents = createToolEventReporter({
      directory: dir,
      send: async (evt) => walEvents.push(evt),
      instanceId: 'dsh-pilot-01',
      nodeId: 'node-pilot-01',
    });

    const input = {
      lineCode: 'LINE-A01',
      shiftDate: '2027-01-02',
      shiftCode: 'DAY',
      workOrderNo: 'WO-2027-0102-01',
      productNo: 'PART-M5-100',
      defectLimit: 20,
    };
    const task = buildPilotFrozenTaskForFixture('daily-production-report-ro', {
      taskRunId: 'run.pilot.daily.01',
      tenantId: 'tenant-a',
      input,
      correlationId: 'corr.pilot.daily.01',
    });
    const env = {
      DAG_RUNNER_ENABLED: 'true',
      DAG_RUNNER_ALLOWLIST_TASK_DEFS: task.task_definition_version_id,
    };

    const routed = evaluatePilotTemplateRoute({
      templateId: 'daily-production-report-ro',
      env,
      task,
      integrations: { erp: { state: 'registered' }, qms: { state: 'registered' } },
      runtimePolicy: {
        toolAllow: ['erp.query_work_order', 'erp.query_work_order_materials', 'qms.search_quality_records'],
        toolDeny: [],
        guardWrites: true,
      },
    });
    assert.equal(routed.route, 'DAG_DETERMINISTIC');
    assert.equal(routed.ruleId, 'ROUTE_DETERMINISTIC_OK');
    assert.equal(routed.decision.dagSpecDigest, DAILY_PRODUCTION_REPORT_RO_TEMPLATE.dagSpecDigest);
    assert.equal(routed.decision.dshSpawned, false);

    const calledTools = [];
    const res = await executeDagTask({
      task,
      plan: routed.validated.normalizedPlan,
      expectedDagSpecDigest: routed.expectedDagSpecDigest,
      sessionContext: { sessionId: 'ses.pilot.daily.1', leaseId: 'lease.pilot.daily.1', leaseGeneration: 1 },
      runtimePolicy: {
        toolAllow: ['erp.query_work_order', 'erp.query_work_order_materials', 'qms.search_quality_records'],
        toolDeny: [],
      },
      deps: {
        ...makeOfflineDeps({
          'erp.query_work_order': (args) => {
            calledTools.push({ tool: 'erp.query_work_order', args });
            return { workOrderNo: args.workOrderNo, status: 'IN_PRODUCTION', plannedQty: 500 };
          },
          'erp.query_work_order_materials': (args) => {
            calledTools.push({ tool: 'erp.query_work_order_materials', args });
            return {
              workOrderNo: args.workOrderNo,
              lines: [
                { materialCode: 'MAT-01', requiredQty: 120 },
                { materialCode: 'MAT-02', requiredQty: 80 },
              ],
            };
          },
          'qms.search_quality_records': (args) => {
            calledTools.push({ tool: 'qms.search_quality_records', args });
            return {
              total: 2,
              items: [
                { recordId: 'QR-01', defectType: 'SCRATCH', badAmount: 3 },
                { recordId: 'QR-02', defectType: 'BURR', badAmount: 2 },
              ],
            };
          },
        }),
        toolEvents,
      },
    });
    await toolEvents.flush();

    assert.equal(res.ok, true);
    assert.equal(res.dagSummary.dshSpawned, false);
    assert.equal(res.dagSummary.usage.llmCalls, 0);
    assert.equal(res.dagSummary.usage.totalTokens, 0);
    assert.equal(res.dagSummary.usage.remoteToolCalls, 3);
    assert.equal(res.dagSummary.usage.localTransformSteps, 4);
    assert.equal(calledTools.length, 3);

    assert.equal(res.output.templateId, 'daily-production-report-ro');
    assert.equal(res.output.lineCode, 'LINE-A01');
    assert.equal(res.output.shiftDate, '2027-01-02');
    assert.equal(res.output.shiftCode, 'DAY');
    assert.equal(res.output.materialSummary.totalRows, 2);
    assert.equal(res.output.materialSummary.sum, 200);
    assert.equal(res.output.qualitySummary.totalRows, 2);
    assert.equal(res.output.qualitySummary.sum, 5);
    assert.match(res.output.report.markdown, /LINE-A01/);
    assert.match(res.output.report.markdown, /WO-2027-0102-01/);
    assert.match(res.output.report.markdown, /Required Qty Sum: 200/);
    assert.match(res.output.report.markdown, /Defect Qty Sum: 5/);

    // 3 次只读 MCP 调用 → 6 条纯哈希 WAL 事件（STARTED + FINISHED），零业务正文落盘
    assert.equal(walEvents.length, 6);
    assert.equal(JSON.stringify(walEvents).includes('WO-2027-0102-01'), false);
    assert.equal(JSON.stringify(walEvents).includes('SCRATCH'), false);

    // 边界验证：零不良班次（QMS items=[] → table.aggregate min/max=null）同样正常通过 outputSchema
    const zeroDefectRes = await executeDagTask({
      task,
      plan: routed.validated.normalizedPlan,
      expectedDagSpecDigest: routed.expectedDagSpecDigest,
      sessionContext: { sessionId: 'ses.pilot.daily.2', leaseId: 'lease.pilot.daily.2', leaseGeneration: 1 },
      deps: makeOfflineDeps({
        'erp.query_work_order': (args) => ({ workOrderNo: args.workOrderNo, status: 'IN_PRODUCTION' }),
        'erp.query_work_order_materials': (args) => ({ workOrderNo: args.workOrderNo, lines: [] }),
        'qms.search_quality_records': () => ({ total: 0, items: [] }),
      }),
    });
    assert.equal(zeroDefectRes.ok, true);
    assert.equal(zeroDefectRes.output.qualitySummary.totalRows, 0);
    assert.equal(zeroDefectRes.output.qualitySummary.sum, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('M5-TPL-03: workstation-kitting-lookup-ro 经真实 dag-router + dag-runner 离线端到端跑通（缺料与齐套两分支）', async () => {
  for (const scenario of [
    { name: 'shortage', shortageCount: 2, kittingRatePct: 80, shortages: [{ materialCode: 'MAT-S1', shortQty: 15 }], reworkBad: 4, expectedStatus: 'SHORTAGE' },
    { name: 'ready', shortageCount: 0, kittingRatePct: 100, shortages: [], reworkBad: 0, expectedStatus: 'READY' },
  ]) {
    const input = {
      stationId: 'ST-04',
      workOrderNo: 'WO-2027-0102-09',
      materialCode: 'MAT-S1',
      reportDate: '2027-01-02',
    };
    const task = buildPilotFrozenTaskForFixture('workstation-kitting-lookup-ro', {
      taskRunId: `run.pilot.kitting.${scenario.name}`,
      tenantId: 'tenant-a',
      input,
      correlationId: `corr.pilot.kitting.${scenario.name}`,
    });
    const env = {
      DAG_RUNNER_ENABLED: 'true',
      DAG_RUNNER_ALLOWLIST_TASK_DEFS: task.task_definition_id,
    };

    const routed = evaluatePilotTemplateRoute({
      templateId: 'workstation-kitting-lookup-ro',
      env,
      task,
      integrations: { erp: { state: 'registered' }, qms: { state: 'registered' } },
    });
    assert.equal(routed.route, 'DAG_DETERMINISTIC', scenario.name);

    const res = await executeDagTask({
      task,
      plan: routed.validated.normalizedPlan,
      expectedDagSpecDigest: routed.expectedDagSpecDigest,
      sessionContext: { sessionId: 'ses.pilot.kit.1', leaseId: 'lease.pilot.kit.1', leaseGeneration: 2 },
      deps: makeOfflineDeps({
        'erp.query_work_order_materials': (args) => ({
          workOrderNo: args.workOrderNo,
          lines: [
            { materialCode: 'MAT-S1', requiredQty: 50 },
            { materialCode: 'MAT-S2', requiredQty: 50 },
          ],
        }),
        'eaagp.check_kitting': (args) => ({
          workOrderNo: args.workOrderNo,
          totalItems: 10,
          shortageCount: scenario.shortageCount,
          kittingRatePct: scenario.kittingRatePct,
          shortages: scenario.shortages,
        }),
        'qms.search_quality_records': () => ({
          total: scenario.reworkBad > 0 ? 1 : 0,
          items: scenario.reworkBad > 0
            ? [{ recordId: 'QR-RW-1', defectType: 'REWORK', badAmount: scenario.reworkBad }]
            : [],
        }),
      }),
    });

    assert.equal(res.ok, true, scenario.name);
    assert.equal(res.dagSummary.dshSpawned, false);
    assert.equal(res.dagSummary.usage.llmCalls, 0);
    assert.equal(res.dagSummary.usage.remoteToolCalls, 3);
    assert.equal(res.output.templateId, 'workstation-kitting-lookup-ro');
    assert.equal(res.output.stationId, 'ST-04');
    assert.equal(res.output.kittingRatePct, scenario.kittingRatePct);
    assert.equal(res.output.totalItems, 10);
    assert.equal(res.output.kittingSummary.status, scenario.expectedStatus);
    assert.equal(res.output.kittingSummary.shortageCount, scenario.shortageCount);
    assert.equal(res.output.kittingSummary.hasShortage, scenario.shortageCount > 0);
    assert.equal(res.output.reworkSummary.totalRows, scenario.reworkBad > 0 ? 1 : 0);
    assert.equal(res.output.reworkSummary.sum ?? 0, scenario.reworkBad);
  }
});

test('M5-TPL-04: 静态策略守卫与路由确定性拒绝写工具、非 allowlist 工具、触发器工具与非法 nodeType', () => {
  // 1) 把只读工具篡改为写工具 erp.update_work_order_status
  const mutatedWriteTool = structuredClone(DAILY_PRODUCTION_REPORT_RO_TEMPLATE.plan);
  mutatedWriteTool.steps[0].mcpTool.tool = 'erp.update_work_order_status';
  const rWrite = validateReadOnlyPilotTemplate(mutatedWriteTool);
  assert.equal(rWrite.ok, false);
  assert.equal(rWrite.code, PILOT_TEMPLATE_ERROR_CODES.PILOT_TEMPLATE_WRITE_TOOL_FORBIDDEN);

  // 2) accessMode 改为 WRITE
  const mutatedWriteMode = structuredClone(WORKSTATION_KITTING_LOOKUP_RO_TEMPLATE.plan);
  mutatedWriteMode.steps[0].mcpTool.accessMode = 'WRITE';
  const rMode = validateReadOnlyPilotTemplate(mutatedWriteMode);
  assert.equal(rMode.ok, false);
  assert.equal(rMode.code, PILOT_TEMPLATE_ERROR_CODES.PILOT_TEMPLATE_WRITE_TOOL_FORBIDDEN);

  // 3) 注入非 allowlist 只读/未知工具
  const mutatedUnknownTool = structuredClone(DAILY_PRODUCTION_REPORT_RO_TEMPLATE.plan);
  mutatedUnknownTool.steps[0].mcpTool.tool = 'erp.export_all_customers';
  const rUnknown = validateReadOnlyPilotTemplate(mutatedUnknownTool);
  assert.equal(rUnknown.ok, false);
  assert.equal(rUnknown.code, DAG_ERROR_CODES.DAG_TOOL_NOT_ALLOWED);

  // 4) 注入触发器工具 schedule / webhook
  const mutatedTrigger = structuredClone(DAILY_PRODUCTION_REPORT_RO_TEMPLATE.plan);
  mutatedTrigger.steps[0].mcpTool.tool = 'schedule';
  const rTrigger = validateReadOnlyPilotTemplate(mutatedTrigger);
  assert.equal(rTrigger.ok, false);
  assert.equal(rTrigger.code, DAG_ERROR_CODES.DAG_FORBIDDEN_TOOL);

  // 5) 注入非法脚本/运行时解析节点类型
  const mutatedScriptNode = structuredClone(WORKSTATION_KITTING_LOOKUP_RO_TEMPLATE.plan);
  mutatedScriptNode.steps[0].nodeType = 'SCRIPT_EVAL';
  const rNode = validateReadOnlyPilotTemplate(mutatedScriptNode);
  assert.equal(rNode.ok, false);
  assert.equal(rNode.code, DAG_ERROR_CODES.DAG_NODE_TYPE_UNSUPPORTED);

  // 6) 通过路由器送入含写工具的计划也必须被无条件拒绝（即使 runtimePolicy.guardWrites=false）
  const badTask = buildPilotFrozenTaskForFixture('daily-production-report-ro', {
    planOverride: mutatedWriteTool,
    input: { lineCode: 'LINE-A01', shiftDate: '2027-01-02', shiftCode: 'DAY', workOrderNo: 'WO-1', productNo: 'P-1' },
  });
  const routedBad = evaluatePilotTemplateRoute({
    templateId: 'daily-production-report-ro',
    env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: badTask.task_definition_version_id },
    task: badTask,
    runtimePolicy: { toolAllow: [], toolDeny: [], guardWrites: false },
  });
  assert.equal(routedBad.route, 'REJECTED');
  assert.equal(routedBad.reasonCode, DAG_ERROR_CODES.DAG_WRITE_TOOL_DISABLED_IN_MVP);
});

test('M5-TPL-05: 门禁防旁路 — 默认 Flag OFF / frozen_task_spec_verified=false / __dagPlan / digest 篡改 / 非法输入 / Kill-Switch & FS 异常', () => {
  const validInput = {
    lineCode: 'LINE-A01',
    shiftDate: '2027-01-02',
    shiftCode: 'DAY',
    workOrderNo: 'WO-2027-0102-01',
    productNo: 'PART-M5-100',
  };
  const validTask = buildPilotFrozenTaskForFixture('daily-production-report-ro', { input: validInput });

  // 1) 默认 DAG_RUNNER_ENABLED=false（或未设置）→ 不进入 DAG_DETERMINISTIC（ROUTE_FLAG_OFF）
  for (const env of [{}, { DAG_RUNNER_ENABLED: 'false', DAG_RUNNER_ALLOWLIST_TASK_DEFS: validTask.task_definition_version_id }]) {
    const rOff = evaluatePilotTemplateRoute({ templateId: 'daily-production-report-ro', env, task: validTask });
    assert.equal(rOff.route, 'DSH_REASONING');
    assert.equal(rOff.ruleId, 'ROUTE_FLAG_OFF');
    assert.equal(rOff.reasonCode, DAG_ERROR_CODES.DAG_FEATURE_DISABLED);
  }

  const envOn = { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: validTask.task_definition_version_id };

  // 2) frozen_task_spec_verified=false → 无条件 REJECTED（绝不回退 DSH）
  const unverifiedTask = buildPilotFrozenTaskForFixture('daily-production-report-ro', {
    input: validInput,
    verified: false,
  });
  const rUnverified = evaluatePilotTemplateRoute({ templateId: 'daily-production-report-ro', env: envOn, task: unverifiedTask });
  assert.equal(rUnverified.route, 'REJECTED');
  assert.equal(rUnverified.reasonCode, DAG_ERROR_CODES.DAG_SNAPSHOT_TAMPERED);
  assert.equal(rUnverified.decision.dshSpawned, false);

  // 3) task.input.__dagPlan 注入 → 无条件 REJECTED DAG_INPUT_DAGPLAN_FORBIDDEN（即使 Flag OFF）
  const injectedTask = structuredClone(validTask);
  injectedTask.input.__dagPlan = structuredClone(DAILY_PRODUCTION_REPORT_RO_TEMPLATE.plan);
  for (const env of [{ DAG_RUNNER_ENABLED: 'false' }, envOn]) {
    const rInj = evaluatePilotTemplateRoute({ templateId: 'daily-production-report-ro', env, task: injectedTask });
    assert.equal(rInj.route, 'REJECTED');
    assert.equal(rInj.reasonCode, DAG_ERROR_CODES.DAG_INPUT_DAGPLAN_FORBIDDEN);
  }

  // 4) 冻结任务信封 digest 篡改 → REJECTED DAG_SNAPSHOT_TAMPERED
  const tamperedEnvelopeTask = structuredClone(validTask);
  tamperedEnvelopeTask.task_spec.dag.budgets.timeoutMs = 19_999;
  const rTamper = evaluatePilotTemplateRoute({ templateId: 'daily-production-report-ro', env: envOn, task: tamperedEnvelopeTask });
  assert.equal(rTamper.route, 'REJECTED');
  assert.equal(rTamper.reasonCode, DAG_ERROR_CODES.DAG_SNAPSHOT_TAMPERED);

  // 5) 合法但与登记试点模板摘要不匹配的替代计划 → REJECTED PILOT_TEMPLATE_DIGEST_MISMATCH
  const altPlan = structuredClone(WORKSTATION_KITTING_LOOKUP_RO_TEMPLATE.plan);
  const crossTemplateTask = buildPilotFrozenTaskForFixture('daily-production-report-ro', {
    input: validInput,
    planOverride: altPlan,
  });
  const rMismatch = evaluatePilotTemplateRoute({ templateId: 'daily-production-report-ro', env: envOn, task: crossTemplateTask });
  assert.equal(rMismatch.route, 'REJECTED');
  assert.equal(rMismatch.reasonCode, PILOT_TEMPLATE_ERROR_CODES.PILOT_TEMPLATE_DIGEST_MISMATCH);

  // 6) 非法输入参数（未知字段、非法日期、非法枚举、注入字符、超长串）→ 全部拒绝
  assert.equal(validatePilotTemplateInput('daily-production-report-ro', { ...validInput, extraField: 'x' }).ok, false);
  assert.equal(validatePilotTemplateInput('daily-production-report-ro', { ...validInput, shiftDate: '2027/01/02' }).ok, false);
  assert.equal(validatePilotTemplateInput('daily-production-report-ro', { ...validInput, shiftCode: 'INVALID' }).ok, false);
  assert.equal(validatePilotTemplateInput('daily-production-report-ro', { ...validInput, workOrderNo: 'WO; DROP TABLE sfb_file' }).ok, false);
  assert.equal(validatePilotTemplateInput('workstation-kitting-lookup-ro', { stationId: 'ST-01', workOrderNo: 'A'.repeat(65) }).ok, false);
  assert.equal(validatePilotTemplateInput('workstation-kitting-lookup-ro', { stationId: 'st-lower', workOrderNo: 'WO-1' }).ok, false);

  const badInputTask = buildPilotFrozenTaskForFixture('daily-production-report-ro', {
    input: { ...validInput, unknownInject: 'nope' },
  });
  const rBadInput = evaluatePilotTemplateRoute({ templateId: 'daily-production-report-ro', env: envOn, task: badInputTask });
  assert.equal(rBadInput.route, 'REJECTED');
  assert.equal(rBadInput.reasonCode, DAG_ERROR_CODES.DAG_INPUT_SCHEMA_INVALID);

  // 7) Kill-Switch 文件哨兵与 FS 异常确定性 fail-closed
  const dir = mkdtempSync(join(tmpdir(), 'm5-pilot-ks-'));
  const ksFile = join(dir, 'dag-runner.kill');
  try {
    writeFileSync(ksFile, 'stop');
    const rKsFile = evaluatePilotTemplateRoute({
      templateId: 'daily-production-report-ro',
      env: { ...envOn, DAG_RUNNER_KILL_SWITCH_FILE: ksFile },
      task: validTask,
    });
    assert.equal(rKsFile.route, 'REJECTED');
    assert.equal(rKsFile.reasonCode, DAG_ERROR_CODES.DAG_KILL_SWITCH_ACTIVE);
    assert.equal(rKsFile.decision.killSwitchState, 'FILE_SENTINEL');

    const fsAudits = [];
    const rKsFsErr = evaluatePilotTemplateRoute({
      templateId: 'daily-production-report-ro',
      env: { ...envOn, DAG_RUNNER_KILL_SWITCH_FILE: ksFile },
      task: validTask,
      statFn: () => {
        const err = new Error('simulated io failure');
        err.code = 'EIO';
        throw err;
      },
      warn: () => {},
      onAudit: (evt) => fsAudits.push(evt),
    });
    assert.equal(rKsFsErr.route, 'REJECTED');
    assert.equal(rKsFsErr.reasonCode, DAG_ERROR_CODES.DAG_KILL_SWITCH_ACTIVE);
    assert.equal(rKsFsErr.decision.killSwitchState, 'FS_ERROR_FAIL_CLOSED');
    assert.ok(fsAudits.some((e) => e.eventType === 'dag.kill_switch.fs_error_fail_closed'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // 8) 既有非 DAG 常规推理任务零回归
  const normalDsh = resolveDagRoute({
    env: envOn,
    task: { id: 'run.normal.dsh', input: { question: 'hello' } },
  });
  assert.equal(normalDsh.route, 'DSH_REASONING');
  assert.equal(normalDsh.ruleId, 'ROUTE_NO_DAG_SPEC');
});
