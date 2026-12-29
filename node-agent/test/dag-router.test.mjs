// PR-A Phase 1 MVP E0 测试：确定性分流器（P0..P7）、Feature Flag、空 allowlist 拒绝、唯一 FAIL_CLOSED、
// OD-01 禁止生产 task.input.__dagPlan 注入、OD-02 纯只读锁死、CM-01 NODE_CAPABILITIES 不变。
// 覆盖 QA 矩阵：RT-01 ~ RT-08 + OD-01/OD-02/OD-03 + CM-01/CM-02。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  DAG_FALLBACK_POLICY_FAIL_CLOSED,
  extractFrozenDagEnvelope,
  isDagRunnerEnabled,
  parseDagAllowlist,
  resolveDagFallbackPolicy,
  resolveDagRoute,
} from '../dag-router.mjs';
import { DAG_ERROR_CODES, DAG_PLAN_SCHEMA_VERSION, validateDagPlan } from '../dag-schema.mjs';
import { NODE_CAPABILITIES } from '../node-agent.mjs';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

function makeScanPlan() {
  return {
    schemaVersion: DAG_PLAN_SCHEMA_VERSION,
    dagId: 'mfg.station.scan-kitting-and-qms-rework',
    dagVersion: '1.0.0',
    executionMode: 'DAG_DETERMINISTIC',
    fallbackPolicy: 'FAIL_CLOSED',
    budgets: { timeoutMs: 15000, maxStepConcurrency: 3, maxRemoteCalls: 6 },
    steps: [
      {
        stepId: 'erp_wo', nodeType: 'MCP_TOOL_CALL', dependsOn: [], timeoutMs: 8000,
        mcpTool: { server: 'erp', tool: 'erp.query_work_order', accessMode: 'READ_ONLY', arguments: { workOrderNo: { $ref: 'input.workOrderNo' } } },
      },
      {
        stepId: 'erp_materials', nodeType: 'MCP_TOOL_CALL', dependsOn: [], timeoutMs: 8000,
        mcpTool: { server: 'erp', tool: 'erp.query_work_order_materials', accessMode: 'READ_ONLY', arguments: { workOrderNo: { $ref: 'input.workOrderNo' } } },
      },
      {
        stepId: 'qms_rework', nodeType: 'MCP_TOOL_CALL', dependsOn: [], timeoutMs: 8000,
        mcpTool: { server: 'qms', tool: 'qms.search_quality_records', accessMode: 'READ_ONLY', arguments: { workOrderNo: { $ref: 'input.workOrderNo' } } },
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

function makeTask(plan, overrides = {}) {
  return {
    id: 'run.test.001',
    task_definition_id: 'td.scan-kitting',
    task_definition_version_id: 'td.scan-kitting@v1',
    assembly_digest: 'sha256:' + 'a'.repeat(64),
    input: { workOrderNo: 'WO-2026-001' },
    task_spec: plan ? { executionMode: 'DAG_DETERMINISTIC', dag: plan } : undefined,
    ...overrides,
  };
}

test('RT-01: DAG_RUNNER_ENABLED 未设置/false/非法值一律走 DSH_REASONING（ROUTE_FLAG_OFF）', () => {
  const plan = makeScanPlan();
  for (const val of [undefined, '', 'false', '0', 'enabled', 'yes', 'on', '2', 'TRUE']) {
    const res = resolveDagRoute({
      env: { DAG_RUNNER_ENABLED: val, DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.scan-kitting@v1' },
      task: makeTask(plan),
    });
    assert.equal(res.route, 'DSH_REASONING', `val=${String(val)}`);
    assert.equal(res.ruleId, 'ROUTE_FLAG_OFF');
    assert.equal(res.reasonCode, DAG_ERROR_CODES.DAG_FEATURE_DISABLED);
    assert.equal(Object.isFrozen(res.decision), true);
  }
});

test('RT-02: DAG_RUNNER_ENABLED=true 但普通推理任务无 dagPlan（即使空 allowlist）仍走 DSH_REASONING', () => {
  const res = resolveDagRoute({
    env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: '' },
    task: makeTask(null),
  });
  assert.equal(res.route, 'DSH_REASONING');
  assert.equal(res.ruleId, 'ROUTE_NO_DAG_SPEC');
});

test('RT-03: 显式 executionMode=DSH_REASONING 走 DSH_REASONING', () => {
  const res = resolveDagRoute({
    env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.scan-kitting@v1' },
    task: makeTask(null, { task_spec: { executionMode: 'DSH_REASONING' } }),
  });
  assert.equal(res.route, 'DSH_REASONING');
  assert.equal(res.ruleId, 'ROUTE_EXPLICIT_DSH');
});

test('RT-04: allowlist 未命中时强制 REJECTED（FAIL_CLOSED），永不回退 DSH', () => {
  const res = resolveDagRoute({
    env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.kitting@v1' },
    task: makeTask(makeScanPlan(), { task_definition_id: 'td.other', task_definition_version_id: 'td.other@v1' }),
  });
  assert.equal(res.route, 'REJECTED');
  assert.equal(res.ruleId, 'ROUTE_ALLOWLIST_MISS');
  assert.equal(res.reasonCode, DAG_ERROR_CODES.DAG_TASK_DEF_NOT_ALLOWLISTED);
  assert.equal(res.decision.fallbackPolicy, DAG_FALLBACK_POLICY_FAIL_CLOSED);
  assert.equal(res.decision.dshSpawned, false);
});

test('RT-05: 命中白名单但畸形/带环 dagPlan 强制 REJECTED，绝不静默回退 DSH', () => {
  const cyclic = makeScanPlan();
  cyclic.steps[0].dependsOn = ['merge_station_view'];
  const res = resolveDagRoute({
    env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.scan-kitting@v1' },
    task: makeTask(cyclic),
  });
  assert.equal(res.route, 'REJECTED');
  assert.equal(res.ruleId, 'ROUTE_SCHEMA_OR_GRAPH_INVALID');
  assert.equal(res.reasonCode, DAG_ERROR_CODES.DAG_CYCLE_DETECTED);
  assert.equal(res.decision.dshSpawned, false);
});

test('RT-06: Flag=true/1 + 命中精确白名单 + 合法只读 4 步 DAG → DAG_DETERMINISTIC', () => {
  for (const flag of ['true', '1']) {
    const res = resolveDagRoute({
      env: { DAG_RUNNER_ENABLED: flag, DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.scan-kitting@v1' },
      task: makeTask(makeScanPlan()),
      integrations: { erp: { state: 'registered' }, qms: { state: 'registered' } },
      runtimePolicy: { toolAllow: ['erp.query_work_order', 'erp.query_work_order_materials', 'qms.search_quality_records'], toolDeny: [], guardWrites: true },
    });
    assert.equal(res.route, 'DAG_DETERMINISTIC');
    assert.equal(res.ruleId, 'ROUTE_DETERMINISTIC_OK');
    assert.equal(res.reasonCode, 'DAG_ROUTE_MATCHED');
    assert.equal(res.decision.dshSpawned, false);
    assert.match(res.decision.dagSpecDigest, /^sha256:[0-9a-f]{64}$/);
  }
});

test('RT-07: 空 allowlist 与通配符 * 均拒绝全部显式 DAG 任务（不 fail-open）', () => {
  for (const allowlist of ['', '   ', '*', 'td.*', '*,td.other']) {
    assert.equal(parseDagAllowlist({ DAG_RUNNER_ALLOWLIST_TASK_DEFS: allowlist }).has('*'), false);
    const res = resolveDagRoute({
      env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: allowlist },
      task: makeTask(makeScanPlan()),
    });
    assert.equal(res.route, 'REJECTED', `allowlist=${allowlist}`);
    assert.equal(res.reasonCode, DAG_ERROR_CODES.DAG_TASK_DEF_NOT_ALLOWLISTED);
  }
});

test('RT-08: 开关边界（true/1 vs on/2/invalid）与非法 fallbackPolicy 告警并强制 FAIL_CLOSED', () => {
  assert.equal(isDagRunnerEnabled({ DAG_RUNNER_ENABLED: 'true' }), true);
  assert.equal(isDagRunnerEnabled({ DAG_RUNNER_ENABLED: '1' }), true);
  assert.equal(isDagRunnerEnabled({ DAG_RUNNER_ENABLED: 'on' }), false);
  assert.equal(isDagRunnerEnabled({ DAG_RUNNER_ENABLED: '2' }), false);
  assert.equal(isDagRunnerEnabled({ DAG_RUNNER_ENABLED: 'invalid' }), false);

  const warnings = [];
  const policy = resolveDagFallbackPolicy(
    { DAG_RUNNER_FALLBACK_POLICY: 'DSH_REASONING' },
    { warn: (m) => warnings.push(m) },
  );
  assert.equal(policy, 'FAIL_CLOSED');
  assert.equal(warnings.length, 1);

  const res = resolveDagRoute({
    env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: '', DAG_RUNNER_FALLBACK_POLICY: 'ALLOW_DSH' },
    task: makeTask(makeScanPlan()),
    warn: (m) => warnings.push(m),
  });
  assert.equal(res.route, 'REJECTED');
  assert.equal(res.decision.fallbackPolicy, 'FAIL_CLOSED');
});

test('OD-01 = A: 生产路径严禁读取 task.input.__dagPlan；冻结 dagSpecDigest 篡改即拒绝', () => {
  const plan = makeScanPlan();
  const injectedTask = {
    id: 'run.inject.001',
    task_definition_id: 'td.scan-kitting',
    task_definition_version_id: 'td.scan-kitting@v1',
    input: { workOrderNo: 'WO-1', __dagPlan: plan },
  };
  // 生产路径（默认 allowTestFixturePlan=false）绝不接受 input.__dagPlan
  const envExtract = extractFrozenDagEnvelope(injectedTask);
  assert.equal(envExtract.dagPlan, null);
  assert.equal(envExtract.inputDagPlanIgnored, true);

  const routed = resolveDagRoute({
    env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.scan-kitting@v1' },
    task: injectedTask,
  });
  assert.equal(routed.route, 'DSH_REASONING');
  assert.equal(routed.ruleId, 'ROUTE_NO_DAG_SPEC');

  // 冻结 task_spec.dagSpecDigest 被篡改 → DAG_SNAPSHOT_TAMPERED
  const validDigest = validateDagPlan(plan).dagSpecDigest;
  const tamperedTask = makeTask(plan, {
    task_spec: { executionMode: 'DAG_DETERMINISTIC', dag: plan, dagSpecDigest: 'sha256:' + '0'.repeat(64) },
  });
  const tamperedRes = resolveDagRoute({
    env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.scan-kitting@v1' },
    task: tamperedTask,
  });
  assert.equal(tamperedRes.route, 'REJECTED');
  assert.equal(tamperedRes.reasonCode, DAG_ERROR_CODES.DAG_SNAPSHOT_TAMPERED);

  // 匹配合法 dagSpecDigest 时放行
  const matchedTask = makeTask(plan, {
    task_spec: { executionMode: 'DAG_DETERMINISTIC', dag: plan, dagSpecDigest: validDigest },
  });
  assert.equal(
    resolveDagRoute({
      env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.scan-kitting@v1' },
      task: matchedTask,
    }).route,
    'DAG_DETERMINISTIC',
  );
});

test('P5 缺失必需集成 + P6 本地策略拒绝 + OD-02 无视 guardWrites=false 拒绝写工具', () => {
  const plan = makeScanPlan();
  const missingQms = resolveDagRoute({
    env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.scan-kitting@v1' },
    task: makeTask(plan),
    integrations: { erp: { state: 'registered' }, qms: { state: 'disabled' } },
  });
  assert.equal(missingQms.route, 'REJECTED');
  assert.equal(missingQms.reasonCode, DAG_ERROR_CODES.DAG_REQUIRED_INTEGRATION_UNAVAILABLE);

  const policyDenied = resolveDagRoute({
    env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.scan-kitting@v1' },
    task: makeTask(plan),
    runtimePolicy: { toolAllow: ['erp.query_work_order'], toolDeny: [], guardWrites: true },
  });
  assert.equal(policyDenied.route, 'REJECTED');
  assert.equal(policyDenied.reasonCode, DAG_ERROR_CODES.DAG_TOOL_NOT_ALLOWED);

  const writePlan = makeScanPlan();
  writePlan.steps[0].mcpTool.tool = 'erp.update_work_order_status';
  const writeDenied = resolveDagRoute({
    env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.scan-kitting@v1' },
    task: makeTask(writePlan),
    runtimePolicy: { toolAllow: [], toolDeny: [], guardWrites: false },
  });
  assert.equal(writeDenied.route, 'REJECTED');
  assert.equal(writeDenied.reasonCode, DAG_ERROR_CODES.DAG_WRITE_TOOL_DISABLED_IN_MVP);
});

test('CM-01 & CM-02: NODE_CAPABILITIES 逐字不变、dsh-version.lock 不变', () => {
  assert.deepEqual(NODE_CAPABILITIES, ['ontology.artifact.v1', 'knowledge.reference.v1', 'context.provider.v1']);
  const lockText = readFileSync(`${REPO_ROOT}/governance/config/dsh-version.lock`, 'utf8');
  assert.match(lockText, /0\.2\.2-rc\.1/);
});
