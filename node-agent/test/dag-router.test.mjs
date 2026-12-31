// PR-A Phase 1 MVP E0 测试：确定性分流器、Feature Flag、空 allowlist 拒绝、唯一 FAIL_CLOSED、
// P0-1/P1-4 治理面可信冻结信封强制校验（缺失/篡改/跨版本/跨任务重放）、
// P1-3 生产 task.input.__dagPlan fail-closed 拒绝（DAG_INPUT_DAGPLAN_FORBIDDEN）、
// P1-5 独立运行时 Kill-Switch、OD-02 纯只读锁死、CM-01/CM-02 红线不变。
// 覆盖 QA 矩阵：RT-01 ~ RT-08 + P0-1 + P1-3/4/5 + OD-01/02/03 + CM-01/02。
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  DAG_FALLBACK_POLICY_FAIL_CLOSED,
  DAG_KILL_SWITCH_POLL_DEFAULT_MS,
  DAG_KILL_SWITCH_POLL_MAX_MS,
  DAG_KILL_SWITCH_POLL_MIN_MS,
  buildFrozenTaskSpecEnvelopeForFixture,
  evaluateDagKillSwitch,
  extractFrozenDagEnvelope,
  isDagKillSwitchActive,
  isDagRunnerEnabled,
  parseDagAllowlist,
  resolveDagFallbackPolicy,
  resolveDagKillSwitchPollMs,
  resolveDagRoute,
  verifyTrustedFrozenEnvelope,
} from '../dag-router.mjs';
import { DAG_ERROR_CODES, DAG_PLAN_SCHEMA_VERSION } from '../dag-schema.mjs';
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
  const base = {
    id: 'run.test.001',
    task_definition_id: 'td.scan-kitting',
    task_definition_version_id: 'td.scan-kitting@v1',
    assembly_digest: 'sha256:' + 'a'.repeat(64),
    input: { workOrderNo: 'WO-2026-001' },
    ...(plan ? { task_spec: { executionMode: 'DAG_DETERMINISTIC', dag: plan } } : {}),
    ...overrides,
  };
  if (base.task_spec && overrides.frozen_task_spec_verified === undefined && overrides.frozen_task_spec_envelope === undefined) {
    base.frozen_task_spec_verified = true;
    base.frozen_task_spec_envelope = buildFrozenTaskSpecEnvelopeForFixture(base, base.task_spec);
  }
  return base;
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

test('RT-06: Flag=true/1 + 命中精确白名单（支持 task_definition_id 与 versionId）+ 合法只读 4 步 DAG → DAG_DETERMINISTIC', () => {
  for (const [flag, allow] of [['true', 'td.scan-kitting@v1'], ['1', 'td.scan-kitting']]) {
    const res = resolveDagRoute({
      env: { DAG_RUNNER_ENABLED: flag, DAG_RUNNER_ALLOWLIST_TASK_DEFS: allow },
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

test('P1-3 / OD-01: 生产路径遇到 task.input.__dagPlan 一律 fail-closed 拒绝 DAG_INPUT_DAGPLAN_FORBIDDEN（不回退 DSH）', () => {
  const plan = makeScanPlan();
  const injectedTask = {
    id: 'run.inject.001',
    task_definition_id: 'td.scan-kitting',
    task_definition_version_id: 'td.scan-kitting@v1',
    assembly_digest: 'sha256:' + 'a'.repeat(64),
    input: { workOrderNo: 'WO-1', __dagPlan: plan },
  };
  const extracted = extractFrozenDagEnvelope(injectedTask);
  assert.equal(extracted.dagPlan, null);
  assert.equal(extracted.forbiddenInputDagPlan, true);

  for (const flag of ['false', 'true']) {
    const routed = resolveDagRoute({
      env: { DAG_RUNNER_ENABLED: flag, DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.scan-kitting@v1' },
      task: injectedTask,
    });
    assert.equal(routed.route, 'REJECTED', `flag=${flag}`);
    assert.equal(routed.ruleId, 'ROUTE_INPUT_DAGPLAN_FORBIDDEN');
    assert.equal(routed.reasonCode, DAG_ERROR_CODES.DAG_INPUT_DAGPLAN_FORBIDDEN);
    assert.equal(routed.decision.forbiddenInputDagPlan, true);
    assert.equal(routed.decision.dshSpawned, false);
  }
});

test('P0-1 / P1-4: 治理面可信冻结信封强制必填与全字段比对（缺失/篡改/跨版本/跨任务重放/服务端验签失败均 REJECTED）', () => {
  const plan = makeScanPlan();
  const env = { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.scan-kitting@v1' };

  // 1) 缺失可信信封（仅有自报 task_spec.dagSpecDigest）→ REJECTED DAG_SNAPSHOT_TAMPERED
  const noEnvelopeTask = {
    id: 'run.noenv.1',
    task_definition_id: 'td.scan-kitting',
    task_definition_version_id: 'td.scan-kitting@v1',
    assembly_digest: 'sha256:' + 'a'.repeat(64),
    input: { workOrderNo: 'WO-1' },
    task_spec: { executionMode: 'DAG_DETERMINISTIC', dag: plan, dagSpecDigest: 'sha256:' + 'b'.repeat(64) },
  };
  assert.equal(verifyTrustedFrozenEnvelope(noEnvelopeTask, noEnvelopeTask.task_spec, plan).ok, false);
  const resNoEnv = resolveDagRoute({ env, task: noEnvelopeTask });
  assert.equal(resNoEnv.route, 'REJECTED');
  assert.equal(resNoEnv.reasonCode, DAG_ERROR_CODES.DAG_SNAPSHOT_TAMPERED);

  // 2) 服务端标记 frozen_task_spec_verified=false 且不返回 task_spec（白名单命中）→ REJECTED（绝不回退 DSH！）
  const serverFailedTask = {
    id: 'run.srvfail.1',
    task_definition_id: 'td.scan-kitting',
    task_definition_version_id: 'td.scan-kitting@v1',
    assembly_digest: 'sha256:' + 'a'.repeat(64),
    input: { workOrderNo: 'WO-1' },
    frozen_task_spec_verified: false,
    frozen_task_spec_error: 'ASSEMBLY_DIGEST_MISMATCH',
  };
  const resSrvFail = resolveDagRoute({ env, task: serverFailedTask });
  assert.equal(resSrvFail.route, 'REJECTED');
  assert.equal(resSrvFail.reasonCode, DAG_ERROR_CODES.DAG_SNAPSHOT_TAMPERED);

  // 3) 跨任务重放信封（envelope.taskRunId !== task.id）→ REJECTED
  const validTask = makeTask(plan);
  const replayTask = { ...validTask, id: 'run.replayed.999' };
  const resReplayTask = resolveDagRoute({ env, task: replayTask });
  assert.equal(resReplayTask.route, 'REJECTED');
  assert.equal(resReplayTask.reasonCode, DAG_ERROR_CODES.DAG_SNAPSHOT_TAMPERED);

  // 4) 跨版本重放信封（envelope.taskDefinitionVersionId !== task.task_definition_version_id）→ REJECTED
  const replayVersion = { ...validTask, task_definition_version_id: 'td.scan-kitting@v2' };
  const resReplayVer = resolveDagRoute({
    env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.scan-kitting@v2' },
    task: replayVersion,
  });
  assert.equal(resReplayVer.route, 'REJECTED');
  assert.equal(resReplayVer.reasonCode, DAG_ERROR_CODES.DAG_SNAPSHOT_TAMPERED);

  // 5) 篡改 task_spec.dag 内容 → dagSpecDigest 不匹配 → REJECTED
  const tamperedDagTask = structuredClone(validTask);
  tamperedDagTask.task_spec.dag.budgets.timeoutMs = 14999;
  const resTamperedDag = resolveDagRoute({ env, task: tamperedDagTask });
  assert.equal(resTamperedDag.route, 'REJECTED');
  assert.equal(resTamperedDag.reasonCode, DAG_ERROR_CODES.DAG_SNAPSHOT_TAMPERED);
});

test('P1-5: 独立运行时 Kill-Switch 文件哨兵立即阻断新 DAG（无需重启），且不影响普通 DSH 任务', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dag-ks-router-'));
  const ksFile = join(dir, 'dag-runner.kill');
  try {
    const env = {
      DAG_RUNNER_ENABLED: 'true',
      DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.scan-kitting@v1',
      DAG_RUNNER_KILL_SWITCH_FILE: ksFile,
    };
    assert.equal(isDagKillSwitchActive({ env }), false);
    assert.equal(resolveDagRoute({ env, task: makeTask(makeScanPlan()) }).route, 'DAG_DETERMINISTIC');

    // 创建哨兵文件：无需重启，下一条 DAG 立即 REJECTED DAG_KILL_SWITCH_ACTIVE
    writeFileSync(ksFile, 'emergency-stop');
    assert.equal(isDagKillSwitchActive({ env }), true);
    const blocked = resolveDagRoute({ env, task: makeTask(makeScanPlan()) });
    assert.equal(blocked.route, 'REJECTED');
    assert.equal(blocked.ruleId, 'ROUTE_KILL_SWITCH_ACTIVE');
    assert.equal(blocked.reasonCode, DAG_ERROR_CODES.DAG_KILL_SWITCH_ACTIVE);

    // 普通非 DAG 推理任务不受 DAG Kill-Switch 影响
    const normalDsh = resolveDagRoute({ env, task: makeTask(null) });
    assert.equal(normalDsh.route, 'DSH_REASONING');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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

test('PR #200 Obs 1: Kill-Switch 哨兵存在/移除、FS 异常确定性 fail-closed（告警+审计）与轮询上限收敛', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dag-ks-obs1-'));
  const ksFile = join(dir, 'dag-runner.kill');
  try {
    const env = {
      DAG_RUNNER_ENABLED: 'true',
      DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.scan-kitting@v1',
      DAG_RUNNER_KILL_SWITCH_FILE: ksFile,
    };

    // 1) 文件不存在（ENOENT）→ INACTIVE
    const sAbsent = evaluateDagKillSwitch({ env });
    assert.equal(sAbsent.active, false);
    assert.equal(sAbsent.state, 'INACTIVE');

    // 2) 创建哨兵文件 → FILE_SENTINEL
    writeFileSync(ksFile, 'stop-now');
    const sPresent = evaluateDagKillSwitch({ env });
    assert.equal(sPresent.active, true);
    assert.equal(sPresent.state, 'FILE_SENTINEL');
    assert.equal(sPresent.reasonCode, DAG_ERROR_CODES.DAG_KILL_SWITCH_ACTIVE);

    // 3) 移除哨兵文件 → INACTIVE
    rmSync(ksFile, { force: true });
    const sRemoved = evaluateDagKillSwitch({ env });
    assert.equal(sRemoved.active, false);
    assert.equal(sRemoved.state, 'INACTIVE');

    // 4) 文件系统检查抛错（EACCES / EIO / 未知异常）→ 确定性 fail-closed + 告警 + 审计事件
    for (const errCode of ['EACCES', 'EIO', 'EPERM', undefined]) {
      const warnings = [];
      const audits = [];
      const throwingStat = () => {
        const e = new Error(`simulated fs failure ${String(errCode)}`);
        if (errCode) e.code = errCode;
        throw e;
      };
      const st = evaluateDagKillSwitch({
        env,
        statFn: throwingStat,
        warn: (m) => warnings.push(m),
        onAudit: (evt) => audits.push(evt),
      });
      assert.equal(st.active, true, `FS error ${String(errCode)} must fail-closed`);
      assert.equal(st.state, 'FS_ERROR_FAIL_CLOSED');
      assert.equal(st.reasonCode, DAG_ERROR_CODES.DAG_KILL_SWITCH_ACTIVE);
      assert.equal(warnings.length, 1);
      assert.equal(audits.length, 1);
      assert.equal(audits[0].eventType, 'dag.kill_switch.fs_error_fail_closed');
      assert.equal(audits[0].kill_switch_state, 'FS_ERROR_FAIL_CLOSED');

      // 联动 resolveDagRoute：抛错直接 REJECTED DAG_KILL_SWITCH_ACTIVE（绝不放行或回退 DSH）
      const routeAudits = [];
      const routed = resolveDagRoute({
        env,
        task: makeTask(makeScanPlan()),
        statFn: throwingStat,
        warn: () => {},
        onAudit: (evt) => routeAudits.push(evt),
      });
      assert.equal(routed.route, 'REJECTED');
      assert.equal(routed.ruleId, 'ROUTE_KILL_SWITCH_ACTIVE');
      assert.equal(routed.reasonCode, DAG_ERROR_CODES.DAG_KILL_SWITCH_ACTIVE);
      assert.equal(routed.decision.killSwitchState, 'FS_ERROR_FAIL_CLOSED');
      assert.ok(routeAudits.some((a) => a.eventType === 'dag.kill_switch.fs_error_fail_closed'));
    }

    // 5) POLL_MS 收敛边界校验（默认 1000ms，强制受限 [100ms, 5000ms]）
    const pollWarnings = [];
    assert.equal(resolveDagKillSwitchPollMs({}, { warn: (m) => pollWarnings.push(m) }), DAG_KILL_SWITCH_POLL_DEFAULT_MS);
    assert.equal(resolveDagKillSwitchPollMs({ DAG_RUNNER_KILL_SWITCH_POLL_MS: '500' }, { warn: (m) => pollWarnings.push(m) }), 500);
    assert.equal(resolveDagKillSwitchPollMs({ DAG_RUNNER_KILL_SWITCH_POLL_MS: '10' }, { warn: (m) => pollWarnings.push(m) }), DAG_KILL_SWITCH_POLL_MIN_MS);
    assert.equal(resolveDagKillSwitchPollMs({ DAG_RUNNER_KILL_SWITCH_POLL_MS: '60000' }, { warn: (m) => pollWarnings.push(m) }), DAG_KILL_SWITCH_POLL_MAX_MS);
    assert.equal(resolveDagKillSwitchPollMs({ DAG_RUNNER_KILL_SWITCH_POLL_MS: 'abc' }, { warn: (m) => pollWarnings.push(m) }), DAG_KILL_SWITCH_POLL_DEFAULT_MS);
    assert.equal(pollWarnings.length, 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('PR #200 Obs 2: Flag ON 且 frozen_task_spec_verified=false/null/缺失无论是否命中 allowlist 均无条件 fail-closed（Flag OFF 兼容不变）', () => {
  const plan = makeScanPlan();
  const baseUnverified = {
    id: 'run.obs2.unverified',
    task_definition_id: null,
    task_definition_version_id: 'td.unlisted@v1',
    assembly_digest: 'sha256:' + 'c'.repeat(64),
    input: { workOrderNo: 'WO-OBS2' },
    frozen_task_spec_verified: false,
    frozen_task_spec_error: 'TASK_DEFINITION_TENANT_MISMATCH',
  };

  // 1) Flag ON + unverified + allowlist 命中 → REJECTED
  const hitAudits = [];
  const resHit = resolveDagRoute({
    env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.unlisted@v1' },
    task: baseUnverified,
    onAudit: (e) => hitAudits.push(e),
  });
  assert.equal(resHit.route, 'REJECTED');
  assert.equal(resHit.ruleId, 'ROUTE_FROZEN_SPEC_UNVERIFIED');
  assert.equal(resHit.reasonCode, DAG_ERROR_CODES.DAG_SNAPSHOT_TAMPERED);
  assert.equal(resHit.decision.taskDefinitionId, null);
  assert.equal(hitAudits.length, 1);

  // 2) Flag ON + unverified + allowlist 未命中（空 allowlist & 不匹配 allowlist）→ 无条件 REJECTED，绝不回退 DSH！
  for (const allow of ['', 'td.completely-different@v1']) {
    const missAudits = [];
    const resMiss = resolveDagRoute({
      env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: allow },
      task: baseUnverified,
      onAudit: (e) => missAudits.push(e),
    });
    assert.equal(resMiss.route, 'REJECTED', `allow=${allow} must NOT fallback to DSH`);
    assert.equal(resMiss.ruleId, 'ROUTE_FROZEN_SPEC_UNVERIFIED');
    assert.equal(resMiss.reasonCode, DAG_ERROR_CODES.DAG_SNAPSHOT_TAMPERED);
    assert.equal(resMiss.decision.dshSpawned, false);
    assert.equal(resMiss.decision.taskDefinitionId, null);
    assert.equal(missAudits.length, 1);
  }

  // 3) Flag ON + frozen_task_spec_verified=null → 无条件 REJECTED
  const resNull = resolveDagRoute({
    env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: '' },
    task: { ...baseUnverified, frozen_task_spec_verified: null },
  });
  assert.equal(resNull.route, 'REJECTED');
  assert.equal(resNull.ruleId, 'ROUTE_FROZEN_SPEC_UNVERIFIED');
  assert.equal(resNull.reasonCode, DAG_ERROR_CODES.DAG_SNAPSHOT_TAMPERED);

  // 4) Flag ON + 显式 DAG 任务缺失 frozen_task_spec_verified 标记（undefined）且未命中 allowlist → REJECTED
  const missingFlagTask = {
    id: 'run.obs2.missing-flag',
    task_definition_id: 'td.other',
    task_definition_version_id: 'td.other@v1',
    assembly_digest: 'sha256:' + 'd'.repeat(64),
    input: { workOrderNo: 'WO-OBS2-M' },
    task_spec: { executionMode: 'DAG_DETERMINISTIC', dag: plan },
  };
  const resMissing = resolveDagRoute({
    env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: '' },
    task: missingFlagTask,
  });
  assert.equal(resMissing.route, 'REJECTED');
  assert.equal(resMissing.ruleId, 'ROUTE_FROZEN_SPEC_UNVERIFIED');
  assert.equal(resMissing.reasonCode, DAG_ERROR_CODES.DAG_SNAPSHOT_TAMPERED);

  // 5) Flag OFF 兼容路径：保持既有非 DAG 路径不受影响
  const resFlagOff = resolveDagRoute({
    env: { DAG_RUNNER_ENABLED: 'false', DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.unlisted@v1' },
    task: baseUnverified,
  });
  assert.equal(resFlagOff.route, 'DSH_REASONING');
  assert.equal(resFlagOff.ruleId, 'ROUTE_FLAG_OFF');
});
