// PR-A Phase 1（P0-1 / OD-01 A / P1-4）：治理面 projectFrozenTaskSpecForTaskRun 单元测试（纯离线、零 PG 依赖）。
// 验证：
// 1) 合法 ASSEMBLED TaskDefinitionVersion 投影只读 task_spec + task_definition_id + 服务端可信信封；
// 2) 历史无 task_definition_version_id 的 TaskRun 返回空对象（向后兼容不变）；
// 3) 篡改 task_spec / 非 ASSEMBLED / 租户不匹配 / TaskRun 冻结列失配时均不返回 task_spec，
//    并明确标记 frozen_task_spec_verified=false 供节点 fail-closed。
import assert from 'node:assert/strict';
import test from 'node:test';
import { digestContent } from '../src/compiler.ts';
import {
  FROZEN_TASK_SPEC_ENVELOPE_SCHEMA,
  TASK_DEFINITION_SCHEMA_VERSION,
  computeTaskDefinitionAssemblyDigest,
  projectFrozenTaskSpecForTaskRun,
} from '../src/task-definition.ts';
import { resolveDagRoute } from '../../node-agent/dag-router.mjs';
import { DAG_ERROR_CODES, DAG_PLAN_SCHEMA_VERSION } from '../../node-agent/dag-schema.mjs';

const TENANT = 'tenant-od01';
const D = (c) => `sha256:${c.repeat(64)}`;

const SAMPLE_DAG = {
  schemaVersion: DAG_PLAN_SCHEMA_VERSION,
  dagId: 'mfg.erp.inventory-availability-lookup',
  dagVersion: '1.0.0',
  executionMode: 'DAG_DETERMINISTIC',
  fallbackPolicy: 'FAIL_CLOSED',
  budgets: { timeoutMs: 10000, maxStepConcurrency: 1, maxRemoteCalls: 2 },
  steps: [
    {
      stepId: 'query_inventory',
      nodeType: 'MCP_TOOL_CALL',
      dependsOn: [],
      timeoutMs: 5000,
      mcpTool: {
        server: 'erp',
        tool: 'erp.query_inventory_availability',
        accessMode: 'READ_ONLY',
        arguments: { itemCode: { $ref: 'input.itemCode' } },
      },
    },
  ],
  outputBinding: { sourceStepId: 'query_inventory' },
};

function makeAssembledTdAndTask(overrides = {}) {
  const policySnapshot = { roleId: 'role.1', rolePackageId: 'rp.1', policies: {} };
  const authSnapshot = { grantId: 'grant.1', snapshotRole: 'READ_ONLY_POLICY_SNAPSHOT_NOT_A_DECISION' };
  const taskSpec = overrides.taskSpec ?? { executionMode: 'DAG_DETERMINISTIC', dag: SAMPLE_DAG };
  const td = {
    id: 'td.inv@v1',
    task_definition_id: 'td.inv',
    version_label: 'v1',
    tenant_id: TENANT,
    status: 'ASSEMBLED',
    assignment_id: 'asg.1',
    runtime_instance_id: 'ri.1',
    role_id: 'role.1',
    role_package_release_id: 'rel.1',
    role_package_release_digest: D('1'),
    role_package_id: 'rp.1',
    role_package_digest: D('2'),
    artifact_id: 'ba.1',
    artifact_digest: D('1'),
    resource_binding: { runtimeInstanceId: 'ri.1' },
    policy_snapshot: policySnapshot,
    policy_snapshot_digest: digestContent(policySnapshot),
    authorization_snapshot: authSnapshot,
    authorization_snapshot_digest: digestContent(authSnapshot),
    release_reference: { releaseId: 'rel.1' },
    task_spec: taskSpec,
    assembly_digest: '',
    ...(overrides.td ?? {}),
  };
  td.assembly_digest = overrides.assemblyDigest ?? computeTaskDefinitionAssemblyDigest({ ...td, schemaVersion: TASK_DEFINITION_SCHEMA_VERSION });

  const task = {
    id: 'run.od01.1',
    assignment_id: 'asg.1',
    runtime_instance_id: 'ri.1',
    package_release_id: 'rel.1',
    artifact_id: 'ba.1',
    task_definition_version_id: td.id,
    assembly_digest: td.assembly_digest,
    input: { itemCode: 'MAT-001' },
    ...(overrides.task ?? {}),
  };
  return { td, task };
}

test('OD-01 A: 合法 ASSEMBLED 版本投影可信冻结 task_spec 与信封，并通过 dag-router 校验', () => {
  const { td, task } = makeAssembledTdAndTask();
  const projected = projectFrozenTaskSpecForTaskRun(task, td, TENANT);

  assert.equal(projected.frozen_task_spec_verified, true);
  assert.equal(projected.task_definition_id, 'td.inv');
  assert.deepEqual(projected.task_spec, td.task_spec);
  assert.equal(projected.frozen_task_spec_envelope.schemaVersion, FROZEN_TASK_SPEC_ENVELOPE_SCHEMA);
  assert.equal(projected.frozen_task_spec_envelope.verified, true);
  assert.equal(projected.frozen_task_spec_envelope.taskRunId, task.id);
  assert.equal(projected.frozen_task_spec_envelope.taskDefinitionVersionId, td.id);
  assert.equal(projected.frozen_task_spec_envelope.assemblyDigest, td.assembly_digest);
  assert.equal(projected.frozen_task_spec_envelope.dagSpecDigest, digestContent(SAMPLE_DAG));

  const hydratedTask = { ...task, ...projected };
  // 允许按 task_definition_id 精确白名单命中
  const routed = resolveDagRoute({
    env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.inv' },
    task: hydratedTask,
    integrations: { erp: { state: 'registered' } },
  });
  assert.equal(routed.route, 'DAG_DETERMINISTIC');
  assert.equal(routed.ruleId, 'ROUTE_DETERMINISTIC_OK');
});

test('OD-01 A: 历史无 task_definition_version_id 的 TaskRun 返回空投影（零破坏）', () => {
  const legacyTask = { id: 'run.legacy.1', task_definition_version_id: null, input: {} };
  assert.deepEqual(projectFrozenTaskSpecForTaskRun(legacyTask, null, TENANT), {});
});

test('OD-01 A / P1-4 / PR #200 Obs 3: 篡改 task_spec、非 ASSEMBLED、租户/事实不匹配均不投递 task_spec、收敛 task_definition_id=null 且节点无条件 fail-closed', () => {
  const env = { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.inv@v1' };
  const emptyAllowEnv = { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: '' };

  // 1) task_spec 在库中被篡改（assembly_digest 不匹配）
  const { td: tamperedTd, task: t1 } = makeAssembledTdAndTask();
  tamperedTd.task_spec = { executionMode: 'DAG_DETERMINISTIC', dag: { ...SAMPLE_DAG, dagVersion: '9.9.9' } };
  const p1 = projectFrozenTaskSpecForTaskRun(t1, tamperedTd, TENANT);
  assert.equal(p1.frozen_task_spec_verified, false);
  assert.equal(p1.task_spec, undefined);
  assert.equal(p1.task_definition_id, null, 'Obs 3: unverified projection must NOT leak task_definition_id');
  assert.equal(p1.frozen_task_spec_envelope.taskDefinitionId, null, 'Obs 3: envelope must NOT leak taskDefinitionId');
  const r1 = resolveDagRoute({ env, task: { ...t1, ...p1 } });
  assert.equal(r1.route, 'REJECTED');
  assert.equal(r1.reasonCode, DAG_ERROR_CODES.DAG_SNAPSHOT_TAMPERED);
  // Obs 2 联动：即使未命中 allowlist 也不回退 DSH
  assert.equal(resolveDagRoute({ env: emptyAllowEnv, task: { ...t1, ...p1 } }).route, 'REJECTED');

  // 2) 非 ASSEMBLED 状态（DRAFT）
  const { td: draftTd, task: t2 } = makeAssembledTdAndTask({ td: { status: 'DRAFT' } });
  const p2 = projectFrozenTaskSpecForTaskRun(t2, draftTd, TENANT);
  assert.equal(p2.frozen_task_spec_verified, false);
  assert.equal(p2.task_spec, undefined);
  assert.equal(p2.task_definition_id, null);
  assert.equal(p2.frozen_task_spec_envelope.taskDefinitionId, null);
  assert.equal(resolveDagRoute({ env, task: { ...t2, ...p2 } }).route, 'REJECTED');

  // 3) 跨租户（Obs 3 核心：绝不泄漏其他租户的 task_definition_id 与关联资产元数据）
  const { td: td3, task: t3 } = makeAssembledTdAndTask({ td: { task_definition_id: 'td.secret.other-tenant' } });
  const p3 = projectFrozenTaskSpecForTaskRun(t3, td3, 'tenant-other');
  assert.equal(p3.frozen_task_spec_verified, false);
  assert.equal(p3.frozen_task_spec_error, 'TASK_DEFINITION_TENANT_MISMATCH');
  assert.equal(p3.task_spec, undefined);
  assert.equal(p3.task_definition_id, null);
  assert.equal(p3.frozen_task_spec_envelope.taskDefinitionId, null);
  assert.equal(JSON.stringify(p3).includes('td.secret.other-tenant'), false, 'Obs 3: zero cross-tenant task_definition_id leak');
  const r3 = resolveDagRoute({ env: emptyAllowEnv, task: { ...t3, ...p3 } });
  assert.equal(r3.route, 'REJECTED');
  assert.equal(r3.decision.taskDefinitionId, null);

  // 4) TaskRun assembly_digest 与 TD 不一致
  const { td: td4, task: t4 } = makeAssembledTdAndTask();
  t4.assembly_digest = D('f');
  const p4 = projectFrozenTaskSpecForTaskRun(t4, td4, TENANT);
  assert.equal(p4.frozen_task_spec_verified, false);
  assert.equal(p4.frozen_task_spec_error, 'TASK_RUN_FROZEN_FACT_MISMATCH');
  assert.equal(p4.task_definition_id, null);
  assert.equal(p4.frozen_task_spec_envelope.taskDefinitionId, null);
  assert.equal(resolveDagRoute({ env, task: { ...t4, ...p4 } }).route, 'REJECTED');

  // 5) TD 不存在（null）
  const p5 = projectFrozenTaskSpecForTaskRun(t4, null, TENANT);
  assert.equal(p5.frozen_task_spec_verified, false);
  assert.equal(p5.frozen_task_spec_error, 'TASK_DEFINITION_NOT_FOUND');
  assert.equal(p5.task_definition_id, null);
  assert.equal(p5.frozen_task_spec_envelope.taskDefinitionId, null);
});
