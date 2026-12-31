// PR-A Phase 2 治理控制面综合单测（纯离线、零 PG 依赖 + 真实 Fastify HTTP + buildGovernanceApp 全量装配校验）。
// 覆盖：
// 1) Feature Flag 默认 OFF（DAG_CONTROL_PLANE_ENABLED / DAG_SCHEDULER_ENABLED），Flag OFF 零定时器零回归；
// 2) 控制面手动触发（POST /api/v1/dag/triggers）：冻结 ASSEMBLED TD 校验、实时 Grant 校验、有效 Lease 绑定、
//    ExecutionPool <= 16 槽位门控（POOL_EXHAUSTED）、幂等去重、双端 __dagPlan 拒收 + 审计、跨租户隔离、PDP 拒绝；
// 3) 确定性定时调度（createDagControlScheduler + /api/v1/dag/schedules*）：确定性时间桶幂等防抖、
//    并发防重入（SCHEDULE_REENTRANT_SKIPPED）、暂停/恢复/Kill-Switch 联动与 dispose() 零定时器泄漏；
// 4) Obs 1 控制面 Kill-Switch 文件哨兵与 FS 异常确定性 fail-closed；
// 5) 标准化结构化可观测（GET /api/v1/dag/observability + sanitizeDagToolEventObservability 拒明文）与跨租户零泄漏；
// 6) buildGovernanceApp 生产装配路由注册 + route-security + audience-registry 一次过绿。
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import Fastify from 'fastify';
import { digestContent } from '../src/compiler.ts';
import {
  DAG_EXECUTION_POOL_HARD_MAX_SLOTS,
  createDagControlKillSwitch,
  createDagControlPlaneOrchestrator,
  createDagControlScheduler,
  createDagObservabilityStore,
  evaluateControlPlaneKillSwitch,
  getRecordedDagTriggerMeta,
  isDagControlPlaneEnabled,
  isDagSchedulerEnabled,
  registerDagControlPlaneRoutes,
  resolveControlPlanePoolMaxSlots,
  validateFrozenDagSpecForControlPlane,
} from '../src/dag-control-plane.ts';
import { registerFleetV1 } from '../src/fleet-v1.ts';
import { sanitizeDagToolEventObservability } from '../src/flt-tool-events.ts';
import { buildGovernanceApp } from '../src/index.ts';
import {
  TASK_DEFINITION_SCHEMA_VERSION,
  buildAuthorizationSnapshot,
  computeTaskDefinitionAssemblyDigest,
} from '../src/task-definition.ts';

const TENANT_A = 'tenant-p2-a';
const TENANT_B = 'tenant-p2-b';
const D = (c) => `sha256:${c.repeat(64)}`;

const SAMPLE_DAG = {
  schemaVersion: 'eaagp.dag-plan/v1',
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

function makeControlPlaneFixture(overrides = {}) {
  const tenantId = overrides.tenantId ?? TENANT_A;
  const policies = {};
  const assignment = {
    id: 'asg.p2.1',
    runtime_instance_id: 'ri.p2.1',
    role_id: 'role.p2.1',
    desired_release_id: 'rel.p2.1',
    observed_artifact_id: 'ba.p2.1',
    observed_digest: D('1'),
    state: 'ready',
    accept_new_tasks: true,
    observed_accept_new_tasks: true,
    instance_status: 'ready',
    instance_accept_new_tasks: true,
    instance_runtime_type: 'dsh',
    instance_runtime_version: '0.2.2-rc.1',
    release_status: 'APPROVED',
    artifact_id: 'ba.p2.1',
    content_digest: D('1'),
    role_package_id: 'rp.p2.1',
    artifact_runtime_type: 'dsh',
    artifact_runtime_version: '0.2.2-rc.1',
    artifact_content_digest: D('1'),
    assets: {},
    policies,
    role_package_content_digest: D('2'),
    node_tenant_id: tenantId,
    tenant_id: tenantId,
    grant_id: 'agr.p2.1',
    grant_revision_at_create: 1,
    grant_epoch_at_create: 1,
    release_id: 'rel.p2.1',
    release_content_digest: D('1'),
    subject_type: 'ORG_POSITION',
    subject_id: 'pos.ops',
    subject_digest: D('3'),
    scope_digest: D('4'),
    observed_grant_status: 'ACTIVE',
    observed_grant_epoch: 1,
    ...(overrides.assignment ?? {}),
  };

  const policySnapshot = {
    schemaVersion: 'eaagp.task-definition.policy/v1',
    rolePackageId: assignment.role_package_id,
    roleId: assignment.role_id,
    policies,
    policyDigest: digestContent(policies),
    snapshotRole: 'READ_ONLY_POLICY_SNAPSHOT_NOT_A_DECISION',
  };
  const authSnapshot = buildAuthorizationSnapshot(assignment);
  const taskSpec = overrides.taskSpec ?? { executionMode: 'DAG_DETERMINISTIC', dag: SAMPLE_DAG };
  const td = {
    id: 'td.p2.inv@v1',
    task_definition_id: 'td.p2.inv',
    version_label: 'v1',
    tenant_id: tenantId,
    status: 'ASSEMBLED',
    assignment_id: assignment.id,
    runtime_instance_id: assignment.runtime_instance_id,
    role_id: assignment.role_id,
    role_package_release_id: assignment.desired_release_id,
    role_package_release_digest: assignment.content_digest,
    role_package_id: assignment.role_package_id,
    role_package_digest: assignment.role_package_content_digest,
    artifact_id: assignment.artifact_id,
    artifact_digest: assignment.artifact_content_digest,
    resource_binding: { runtimeInstanceId: assignment.runtime_instance_id },
    policy_snapshot: policySnapshot,
    policy_snapshot_digest: digestContent(policySnapshot),
    authorization_snapshot: authSnapshot,
    authorization_snapshot_digest: digestContent(authSnapshot),
    release_reference: { releaseId: assignment.desired_release_id },
    task_spec: taskSpec,
    assembly_digest: '',
    ...(overrides.td ?? {}),
  };
  td.assembly_digest = overrides.assemblyDigest ?? computeTaskDefinitionAssemblyDigest({ ...td, schemaVersion: TASK_DEFINITION_SCHEMA_VERSION });

  const grant = {
    grant_id: assignment.grant_id,
    tenant_id: tenantId,
    status: 'ACTIVE',
    revision: 1,
    revocation_epoch: 1,
    subject_type: 'ORG_POSITION',
    subject_json: { type: 'ORG_POSITION', orgPositionIds: ['pos.ops'] },
    subject_digest: D('3'),
    role_package_id: assignment.role_package_id,
    package_digest: D('2'),
    release_id: assignment.desired_release_id,
    release_content_digest: assignment.content_digest,
    allowed_capabilities: { skills: [], tools: [], contexts: [], dataScopes: [] },
    capability_digest: D('4'),
    effective_at: new Date(Date.now() - 60_000).toISOString(),
    expires_at: new Date(Date.now() + 3600_000).toISOString(),
    revoked_at: null,
    ...(overrides.grant ?? {}),
  };

  const lease = {
    lease_id: 'lease.p2.1',
    tenant_id: tenantId,
    session_id: 'ses.p2.1',
    status: 'ACTIVE',
    lease_generation: 1,
    expired: false,
    ...(overrides.lease ?? {}),
  };

  const session = {
    session_id: 'ses.p2.1',
    tenant_id: tenantId,
    status: 'READY',
    ...(overrides.session ?? {}),
  };

  const insertedTaskRuns = [];
  const insertedBindings = [];
  const authzLogs = [];
  let activeSlotsCount = overrides.activeSlotsCount ?? 0;

  const query = async (sql, params = []) => {
    const normalized = String(sql).replace(/\s+/g, ' ').trim();
    if (normalized === 'BEGIN' || normalized === 'COMMIT' || normalized === 'ROLLBACK') return { rows: [] };
    if (normalized.startsWith('INSERT INTO authz_log')) {
      const allowedVal = params.length >= 5 ? params[4] : !normalized.toLowerCase().includes(',false)');
      authzLogs.push({ actor: params[0], resource: params[1], action: params[2], dataScope: JSON.parse(String(params[3] ?? '{}')), allowed: allowedVal });
      return { rows: [] };
    }
    if (normalized.includes('FROM runtime_assignments a') && normalized.includes('JOIN package_release')) {
      return { rows: params[0] === assignment.id ? [assignment] : [] };
    }
    if (normalized.includes('FROM market_grant') || normalized.includes('FROM market_usage_grant')) {
      return { rows: params[0] === grant.grant_id ? [grant] : [] };
    }
    if (normalized.includes('FROM task_definition_version')) {
      const matchId = params[0] === td.id;
      const matchTenant = params.length < 2 || params[1] === td.tenant_id;
      return { rows: matchId && matchTenant ? [td] : [] };
    }
    if (normalized.includes('FROM market_lease')) {
      return { rows: params[0] === lease.lease_id ? [lease] : [] };
    }
    if (normalized.includes('FROM market_session')) {
      return { rows: params[0] === session.session_id ? [session] : [] };
    }
    if (normalized.includes('SELECT count(*)::int AS n FROM task_run')) {
      return { rows: [{ n: activeSlotsCount + insertedTaskRuns.filter((r) => r.status === 'DISPATCHING').length }] };
    }
    if (normalized.startsWith('INSERT INTO task_run_lease_binding')) {
      insertedBindings.push({ bindingId: params[0], taskRunId: params[1], leaseId: params[2], tenantId: params[3], sessionId: params[4], generation: params[5] });
      return { rows: [] };
    }
    if (normalized.startsWith('INSERT INTO task_run')) {
      insertedTaskRuns.push({ id: params[0], instanceId: params[1], assignmentId: params[2], input: params[8], status: params[9], sessionId: params[10], tdVersionId: params[11] });
      return { rows: [] };
    }
    if (normalized.includes('FROM flt_resource_tool_event')) {
      return { rows: [{ total: 4, succeeded: 2, failed: 0, denied: 0, terminated: 0 }] };
    }
    if (normalized.includes('FROM policy')) {
      const allPolicies = overrides.policyRows ?? [];
      if (!normalized.includes('WHERE')) return { rows: allPolicies };
      const subjects = Array.isArray(params[0]) ? params[0] : [];
      const resource = String(params[1] ?? '');
      const action = String(params[2] ?? '');
      const scope = params[3] ?? null;
      const likeMatch = (value, pattern) => {
        const re = new RegExp(`^${String(pattern).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
        return re.test(value);
      };
      return {
        rows: allPolicies.filter((p) => (
          subjects.includes(p.subject)
          && likeMatch(resource, p.resource)
          && (p.action === '*' || p.action === action)
          && (p.data_scope === null || p.data_scope === undefined || p.data_scope === '*' || p.data_scope === scope)
        )),
      };
    }
    if (normalized.startsWith('INSERT INTO authorization_decisions')) {
      return { rows: [] };
    }
    if (normalized.startsWith('UPDATE runtime_assignments')) {
      return { rows: [] };
    }
    return { rows: [] };
  };

  const client = { query, release: () => {} };
  const pool = {
    query,
    connect: async () => client,
  };

  return {
    pool,
    assignment,
    td,
    grant,
    lease,
    session,
    insertedTaskRuns,
    insertedBindings,
    authzLogs,
    setActiveSlots: (n) => { activeSlotsCount = n; },
  };
}

async function makeTestApp(pool, env, options = {}) {
  const app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    if (req.headers['x-node']) {
      req.auth = { nodeId: String(req.headers['x-node']), tenantId: TENANT_A, tenantIds: [TENANT_A] };
    } else if (req.headers['x-user']) {
      const roles = String(req.headers['x-roles'] ?? 'admin').split(',').filter(Boolean);
      const tenants = String(req.headers['x-tenants'] ?? TENANT_A).split(',').filter(Boolean);
      req.auth = { userId: String(req.headers['x-user']), roles, tenantIds: tenants, defaultTenantId: tenants[0] ?? null };
    }
  });
  const cp = registerDagControlPlaneRoutes(app, pool, { env, ...options });
  await app.ready();
  return { app, cp };
}

test('Phase 2 Flags & Pool & Static Validation: 默认全 OFF、Pool <= 16 硬上限与静态拒绝写工具/环图', () => {
  assert.equal(isDagControlPlaneEnabled({}), false);
  assert.equal(isDagControlPlaneEnabled({ DAG_CONTROL_PLANE_ENABLED: 'false' }), false);
  assert.equal(isDagControlPlaneEnabled({ DAG_CONTROL_PLANE_ENABLED: 'on' }), false);
  assert.equal(isDagControlPlaneEnabled({ DAG_CONTROL_PLANE_ENABLED: 'true' }), true);
  assert.equal(isDagControlPlaneEnabled({ DAG_CONTROL_PLANE_ENABLED: '1' }), true);

  assert.equal(isDagSchedulerEnabled({}), false);
  assert.equal(isDagSchedulerEnabled({ DAG_SCHEDULER_ENABLED: 'true' }), true);

  assert.equal(DAG_EXECUTION_POOL_HARD_MAX_SLOTS, 16);
  assert.equal(resolveControlPlanePoolMaxSlots({}, { warn: () => {} }), 8);
  assert.equal(resolveControlPlanePoolMaxSlots({ DAG_EXECUTION_POOL_MAX_SLOTS: '32' }, { warn: () => {} }), 16);
  assert.throws(
    () => resolveControlPlanePoolMaxSlots({ DAG_EXECUTION_POOL_MAX_SLOTS: '17', DAG_EXECUTION_POOL_STRICT: 'true' }),
    (err) => err?.code === 'POOL_CONFIG_EXCEEDS_MAX_SLOTS',
  );

  // 控制面静态校验：合法只读 DAG 通过；写工具 / 带环 / RUNTIME_RESOLVE 拒绝
  assert.equal(validateFrozenDagSpecForControlPlane({ executionMode: 'DAG_DETERMINISTIC', dag: SAMPLE_DAG }).ok, true);
  const writeDag = structuredClone(SAMPLE_DAG);
  writeDag.steps[0].mcpTool.tool = 'erp.update_work_order_status';
  assert.equal(validateFrozenDagSpecForControlPlane({ executionMode: 'DAG_DETERMINISTIC', dag: writeDag }).ok, false);
  const cyclicDag = structuredClone(SAMPLE_DAG);
  cyclicDag.steps[0].dependsOn = ['query_inventory'];
  const cycRes = validateFrozenDagSpecForControlPlane({ executionMode: 'DAG_DETERMINISTIC', dag: cyclicDag });
  assert.equal(cycRes.ok, false);
  assert.equal(cycRes.code, 'DAG_CYCLE_DETECTED');
});

test('Phase 2 Obs 1 控制面 Kill-Switch: 文件哨兵存在/移除与 FS 异常确定性 fail-closed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dag-cp-ks-'));
  const file = join(dir, 'cp.kill');
  try {
    assert.equal(evaluateControlPlaneKillSwitch({ killSwitchFile: file }).active, false);
    writeFileSync(file, 'stop');
    const hit = evaluateControlPlaneKillSwitch({ killSwitchFile: file });
    assert.equal(hit.active, true);
    assert.equal(hit.state, 'FILE_SENTINEL');
    rmSync(file, { force: true });
    assert.equal(evaluateControlPlaneKillSwitch({ killSwitchFile: file }).active, false);

    // FS 异常确定性 fail-closed + 告警与审计
    const warnings = [];
    const audits = [];
    const fsErr = evaluateControlPlaneKillSwitch({
      killSwitchFile: file,
      statFn: () => { const e = new Error('io err'); e.code = 'EIO'; throw e; },
      warn: (m) => warnings.push(m),
      onAudit: (a) => audits.push(a),
    });
    assert.equal(fsErr.active, true);
    assert.equal(fsErr.state, 'FS_ERROR_FAIL_CLOSED');
    assert.equal(fsErr.reasonCode, 'DAG_KILL_SWITCH_ACTIVE');
    assert.equal(warnings.length, 1);
    assert.equal(audits.length, 1);
    assert.equal(audits[0].eventType, 'dag.kill_switch.fs_error_fail_closed');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Phase 2 控制面手动触发: Flag OFF 503、Flag ON 成功/幂等/禁 __dagPlan/禁跨租户/禁过期 Lease/禁撤权 Grant/POOL_EXHAUSTED', async () => {
  const prevAuth = process.env.AUTH_DISABLED;
  process.env.AUTH_DISABLED = 'false';
  const fx = makeControlPlaneFixture();
  const env = { DAG_CONTROL_PLANE_ENABLED: 'false', DAG_SCHEDULER_ENABLED: 'false', DAG_EXECUTION_POOL_MAX_SLOTS: '2' };
  const { app } = await makeTestApp(fx.pool, env);
  try {
    const basePayload = {
      assignmentId: fx.assignment.id,
      taskDefinitionVersionId: fx.td.id,
      leaseId: fx.lease.lease_id,
      marketSessionId: fx.session.session_id,
      input: { itemCode: 'MAT-001' },
    };

    // 1) Flag OFF → 503 DAG_CONTROL_PLANE_DISABLED（0 DB 写入）
    const offRes = await app.inject({
      method: 'POST',
      url: '/api/v1/dag/triggers',
      headers: { 'x-user': 'u.admin', 'x-roles': 'admin', 'x-tenants': TENANT_A },
      payload: basePayload,
    });
    assert.equal(offRes.statusCode, 503);
    assert.equal(offRes.json().error.code, 'DAG_CONTROL_PLANE_DISABLED');
    assert.equal(fx.insertedTaskRuns.length, 0);

    // 2) 开启控制面 Flag：节点身份不得调用人类控制面路由 → 403 ACTION_DENIED
    env.DAG_CONTROL_PLANE_ENABLED = 'true';
    const nodeRes = await app.inject({
      method: 'POST',
      url: '/api/v1/dag/triggers',
      headers: { 'x-node': 'node-1' },
      payload: basePayload,
    });
    assert.equal(nodeRes.statusCode, 403);

    // 3) 严禁 input.__dagPlan 注入 → 400 DAG_INPUT_DAGPLAN_FORBIDDEN + authz_log DENY
    const injRes = await app.inject({
      method: 'POST',
      url: '/api/v1/dag/triggers',
      headers: { 'x-user': 'u.admin', 'x-roles': 'admin', 'x-tenants': TENANT_A },
      payload: { ...basePayload, input: { itemCode: 'MAT-001', __dagPlan: SAMPLE_DAG } },
    });
    assert.equal(injRes.statusCode, 400);
    assert.equal(injRes.json().error.code, 'DAG_INPUT_DAGPLAN_FORBIDDEN');
    assert.ok(fx.authzLogs.some((l) => l.allowed === false && l.dataScope?.reason_code === 'DAG_INPUT_DAGPLAN_FORBIDDEN'));

    // 4) 跨租户调用 → 403 TENANT_ACCESS_DENIED，零泄漏
    const crossRes = await app.inject({
      method: 'POST',
      url: '/api/v1/dag/triggers',
      headers: { 'x-user': 'u.other', 'x-roles': 'admin', 'x-tenants': TENANT_B },
      payload: basePayload,
    });
    assert.equal(crossRes.statusCode, 403);
    assert.equal(JSON.stringify(crossRes.json()).includes('td.p2.inv'), false);

    // 5) 正常控制面触发 + 幂等去重
    const okRes = await app.inject({
      method: 'POST',
      url: '/api/v1/dag/triggers',
      headers: { 'x-user': 'u.admin', 'x-roles': 'admin', 'x-tenants': TENANT_A, 'idempotency-key': 'idem.manual.001' },
      payload: basePayload,
    });
    assert.equal(okRes.statusCode, 200);
    const body = okRes.json();
    assert.equal(body.ok, true);
    assert.equal(body.deduplicated, false);
    assert.equal(body.triggerSource, 'control_manual');
    assert.equal(body.taskDefinitionId, 'td.p2.inv');
    assert.equal(body.poolSlotsActive, 1);
    assert.equal(body.poolSlotsMax, 2);
    assert.equal(fx.insertedTaskRuns.length, 1);
    assert.equal(fx.insertedBindings.length, 1);
    assert.equal(getRecordedDagTriggerMeta(body.taskRunId)?.trigger_source, 'control_manual');

    // 重复同一 Idempotency-Key → deduplicated=true，零重复插入
    const dupRes = await app.inject({
      method: 'POST',
      url: '/api/v1/dag/triggers',
      headers: { 'x-user': 'u.admin', 'x-roles': 'admin', 'x-tenants': TENANT_A, 'idempotency-key': 'idem.manual.001' },
      payload: basePayload,
    });
    assert.equal(dupRes.statusCode, 200);
    assert.equal(dupRes.json().deduplicated, true);
    assert.equal(dupRes.json().taskRunId, body.taskRunId);
    assert.equal(fx.insertedTaskRuns.length, 1);

    // 6) ExecutionPool 槽位耗尽（maxSlots=2，设置已占 2 槽）→ 确定性 409 POOL_EXHAUSTED
    fx.setActiveSlots(2);
    const fullRes = await app.inject({
      method: 'POST',
      url: '/api/v1/dag/triggers',
      headers: { 'x-user': 'u.admin', 'x-roles': 'admin', 'x-tenants': TENANT_A, 'idempotency-key': 'idem.manual.002' },
      payload: basePayload,
    });
    assert.equal(fullRes.statusCode, 409);
    assert.equal(fullRes.json().error.code, 'POOL_EXHAUSTED');

    // 7) 过期 Lease 拒绝（零绕过）
    fx.setActiveSlots(0);
    fx.lease.expired = true;
    const expLeaseRes = await app.inject({
      method: 'POST',
      url: '/api/v1/dag/triggers',
      headers: { 'x-user': 'u.admin', 'x-roles': 'admin', 'x-tenants': TENANT_A, 'idempotency-key': 'idem.manual.003' },
      payload: basePayload,
    });
    assert.equal(expLeaseRes.statusCode, 409);
    assert.equal(expLeaseRes.json().error.code, 'LEASE_EXPIRED');

    // 8) 撤权 Grant 拒绝（零绕过）
    fx.lease.expired = false;
    fx.grant.status = 'REVOKED';
    const revGrantRes = await app.inject({
      method: 'POST',
      url: '/api/v1/dag/triggers',
      headers: { 'x-user': 'u.admin', 'x-roles': 'admin', 'x-tenants': TENANT_A, 'idempotency-key': 'idem.manual.004' },
      payload: basePayload,
    });
    assert.equal(revGrantRes.statusCode, 409);
    assert.equal(revGrantRes.json().error.code, 'ASSIGNMENT_GRANT_REVOKED');
  } finally {
    await app.close();
    if (prevAuth === undefined) delete process.env.AUTH_DISABLED;
    else process.env.AUTH_DISABLED = prevAuth;
  }
});

test('Phase 2 确定性定时调度: 防重入/桶幂等去重/暂停恢复/Kill-Switch 止血与 dispose() 零定时器泄漏', async () => {
  const env = { DAG_CONTROL_PLANE_ENABLED: 'true', DAG_SCHEDULER_ENABLED: 'true' };
  const ks = createDagControlKillSwitch({ env });
  const obs = createDagObservabilityStore();
  let fakeNow = 60_000;
  let triggerCalls = 0;
  let holdTrigger = null;

  const scheduler = createDagControlScheduler({
    env,
    killSwitch: ks,
    observability: obs,
    nowMs: () => fakeNow,
    trigger: async (req) => {
      triggerCalls += 1;
      if (holdTrigger) await holdTrigger;
      return {
        ok: true,
        deduplicated: false,
        taskRunId: `run.sched.${triggerCalls}`,
        status: 'DISPATCHING',
        triggerSource: req.triggerSource,
        correlationId: req.correlationId ?? 'c',
        taskDefinitionId: 'td.p2.inv',
        taskDefinitionVersionId: req.taskDefinitionVersionId,
        frozenSpecDigest: D('9'),
        leaseId: req.leaseId,
        sessionId: req.marketSessionId,
        poolSlotsActive: 1,
        poolSlotsMax: 8,
        killSwitchState: 'INACTIVE',
      };
    },
  });

  try {
    // 禁止 __dagPlan 注入到 schedule input
    assert.throws(() => scheduler.registerSchedule({
      scheduleId: 'sched.bad',
      tenantId: TENANT_A,
      assignmentId: 'asg.1',
      taskDefinitionVersionId: 'td.p2.inv@v1',
      leaseId: 'lease.1',
      marketSessionId: 'ses.1',
      intervalMs: 10_000,
      input: { __dagPlan: SAMPLE_DAG },
      createdBy: 'u.admin',
      startTimer: false,
    }), (e) => e?.code === 'DAG_INPUT_DAGPLAN_FORBIDDEN');

    // 正常注册（启动真实定时器以验证 dispose 清理）
    const view = scheduler.registerSchedule({
      scheduleId: 'sched.inv.10s',
      tenantId: TENANT_A,
      assignmentId: 'asg.1',
      taskDefinitionVersionId: 'td.p2.inv@v1',
      leaseId: 'lease.1',
      marketSessionId: 'ses.1',
      intervalMs: 10_000,
      input: { itemCode: 'MAT-01' },
      createdBy: 'u.admin',
      startTimer: true,
    });
    assert.equal(view.scheduleId, 'sched.inv.10s');
    assert.equal(scheduler.activeTimerCount(), 1);

    // 同时间桶内首次触发成功，第二次触发确定性去重
    const f1 = await scheduler.fireSchedule('sched.inv.10s', { tenantId: TENANT_A, nowMs: 60_100 });
    assert.equal(f1.fired, true);
    assert.equal(f1.bucket, 6);
    assert.equal(f1.idempotencyKey, 'sched:sched.inv.10s:6');
    const f1Dup = await scheduler.fireSchedule('sched.inv.10s', { tenantId: TENANT_A, nowMs: 65_000 });
    assert.equal(f1Dup.fired, false);
    assert.equal(f1Dup.deduplicated, true);
    assert.equal(triggerCalls, 1);

    // 防重入验证：在途未完成时并发触发立即返回 SCHEDULE_REENTRANT_SKIPPED
    let releaseHold;
    holdTrigger = new Promise((r) => { releaseHold = r; });
    const inFlightP = scheduler.fireSchedule('sched.inv.10s', { tenantId: TENANT_A, nowMs: 70_100 });
    const reentrant = await scheduler.fireSchedule('sched.inv.10s', { tenantId: TENANT_A, nowMs: 70_200 });
    assert.equal(reentrant.fired, false);
    assert.equal(reentrant.skippedReason, 'SCHEDULE_REENTRANT_SKIPPED');
    releaseHold();
    holdTrigger = null;
    await inFlightP;
    assert.equal(triggerCalls, 2);

    // Kill-Switch 启用后立即阻断 tick，且 pause/resume 受控
    ks.engage('EMERGENCY');
    const ksBlocked = await scheduler.fireSchedule('sched.inv.10s', { tenantId: TENANT_A, nowMs: 80_100 });
    assert.equal(ksBlocked.fired, false);
    assert.equal(ksBlocked.skippedReason, 'DAG_KILL_SWITCH_ACTIVE');
    assert.equal(scheduler.pause('sched.inv.10s', TENANT_A).paused, true);
    assert.equal(scheduler.activeTimerCount(), 0);
    assert.throws(() => scheduler.resume('sched.inv.10s', TENANT_A), (e) => e?.code === 'DAG_KILL_SWITCH_ACTIVE');

    ks.disengage();
    assert.equal(scheduler.resume('sched.inv.10s', TENANT_A).paused, false);
    assert.equal(scheduler.activeTimerCount(), 1);

    // 跨租户不可访问/暂停该调度
    assert.throws(() => scheduler.pause('sched.inv.10s', TENANT_B), (e) => e?.code === 'SCHEDULE_NOT_FOUND');
    assert.equal(scheduler.listForTenants([TENANT_B]).length, 0);
  } finally {
    scheduler.dispose();
    assert.equal(scheduler.activeTimerCount(), 0, 'dispose must clean 100% of timers');
  }
});

test('Phase 2 可观测只读端点 & 租户隔离 & sanitizeDagToolEventObservability 拒明文 & buildGovernanceApp 装配门禁', async () => {
  const prevAuth = process.env.AUTH_DISABLED;
  process.env.AUTH_DISABLED = 'false';
  const fx = makeControlPlaneFixture();
  const env = { DAG_CONTROL_PLANE_ENABLED: 'true', DAG_SCHEDULER_ENABLED: 'true', DAG_EXECUTION_POOL_MAX_SLOTS: '12' };
  const { app } = await makeTestApp(fx.pool, env);
  try {
    // 租户 A 触发一次
    const trig = await app.inject({
      method: 'POST',
      url: '/api/v1/dag/triggers',
      headers: { 'x-user': 'u.admin', 'x-roles': 'admin', 'x-tenants': TENANT_A },
      payload: {
        assignmentId: fx.assignment.id,
        taskDefinitionVersionId: fx.td.id,
        leaseId: fx.lease.lease_id,
        marketSessionId: fx.session.session_id,
        input: { itemCode: 'MAT-OBS' },
      },
    });
    assert.equal(trig.statusCode, 200);

    // 租户 A 读取可观测快照：包含指标与结构化事件
    const obsA = await app.inject({
      method: 'GET',
      url: '/api/v1/dag/observability',
      headers: { 'x-user': 'u.admin', 'x-roles': 'admin', 'x-tenants': TENANT_A },
    });
    assert.equal(obsA.statusCode, 200);
    const dataA = obsA.json();
    assert.equal(dataA.pool.pool_slots_max, 12);
    assert.equal(dataA.pool.pool_slots_hard_ceiling, 16);
    assert.equal(dataA.metrics.triggers_succeeded, 1);
    assert.equal(dataA.recentEvents.length, 1);
    assert.equal(dataA.recentEvents[0].task_definition_id, 'td.p2.inv');

    // 租户 B 读取可观测快照：零跨租户泄漏
    const obsB = await app.inject({
      method: 'GET',
      url: '/api/v1/dag/observability',
      headers: { 'x-user': 'u.b', 'x-roles': 'admin', 'x-tenants': TENANT_B },
    });
    assert.equal(obsB.statusCode, 200);
    const dataB = obsB.json();
    assert.equal(dataB.metrics.triggers_total, 0);
    assert.equal(dataB.recentEvents.length, 0);
    assert.equal(JSON.stringify(dataB).includes('td.p2.inv'), false);

    // 控制面 Kill-Switch 端点触发与解除（默认租户级 tenant scope）
    const ksOn = await app.inject({
      method: 'POST',
      url: '/api/v1/dag/kill-switch',
      headers: { 'x-user': 'u.admin', 'x-roles': 'admin', 'x-tenants': TENANT_A },
      payload: { action: 'engage', reason: 'drill' },
    });
    assert.equal(ksOn.statusCode, 200);
    assert.equal(ksOn.json().scope, 'tenant');
    assert.equal(ksOn.json().tenantId, TENANT_A);
    assert.equal(ksOn.json().killSwitch.active, true);

    const ksOff = await app.inject({
      method: 'POST',
      url: '/api/v1/dag/kill-switch',
      headers: { 'x-user': 'u.admin', 'x-roles': 'admin', 'x-tenants': TENANT_A },
      payload: { action: 'disengage' },
    });
    assert.equal(ksOff.statusCode, 200);
    assert.equal(ksOff.json().killSwitch.active, false);

    // sanitizeDagToolEventObservability 拒绝明文/密钥字段
    assert.throws(
      () => sanitizeDagToolEventObservability({ trigger_source: 'control_manual', token: 'leaked' }),
      (e) => e?.code === 'TOOL_EVENT_PLAINTEXT_FORBIDDEN',
    );
    const clean = sanitizeDagToolEventObservability({
      trigger_source: 'control_manual',
      task_definition_id: 'td.p2.inv',
      frozen_spec_digest: D('a'),
      pool_slots_active: 1,
      pool_slots_max: 8,
      kill_switch_state: 'INACTIVE',
      duration_ms: 42,
      outcome: 'SUCCEEDED',
      lease_id: 'lease.p2.1',
      correlation_id: 'corr.1',
    });
    assert.equal(clean.trigger_source, 'control_manual');
    assert.equal(clean.pool_slots_max, 8);
  } finally {
    await app.close();
    if (prevAuth === undefined) delete process.env.AUTH_DISABLED;
    else process.env.AUTH_DISABLED = prevAuth;
  }

  // 全量生产装配门禁：buildGovernanceApp 启动通过 assertRouteSecurityRegistry + assertEndpointAudienceRegistry
  const fullApp = buildGovernanceApp(fx.pool, Fastify({ logger: false }));
  await fullApp.ready();
  assert.equal(fullApp.hasRoute({ method: 'POST', url: '/api/v1/dag/triggers' }), true);
  assert.equal(fullApp.hasRoute({ method: 'GET', url: '/api/v1/dag/observability' }), true);
  assert.equal(fullApp.hasRoute({ method: 'POST', url: '/api/v1/dag/schedules' }), true);
  assert.equal(fullApp.hasRoute({ method: 'POST', url: '/api/v1/dag/kill-switch' }), true);
  await fullApp.close();
});

test('L0-1 (F1/F8): Flag OFF 503 门控（含 kill-switch & observability）+ 租户隔离 kill-switch vs platform-admin 全局 kill-switch', async () => {
  const prevAuth = process.env.AUTH_DISABLED;
  process.env.AUTH_DISABLED = 'false';
  const fx = makeControlPlaneFixture({
    policyRows: [
      { id: 1, subject: 'operator', resource: `dag-kill-switch:${TENANT_A}`, action: 'run.task.control', data_scope: TENANT_A, effect: 'allow' },
      { id: 2, subject: 'operator', resource: 'dag-kill-switch:global', action: 'run.task.control', data_scope: null, effect: 'allow' },
      { id: 3, subject: 'operator', resource: `dag-trigger:${TENANT_A}`, action: 'run.task.create', data_scope: TENANT_A, effect: 'allow' },
      { id: 4, subject: 'operator', resource: `dag-schedule:${TENANT_A}`, action: 'run.task.create', data_scope: TENANT_A, effect: 'allow' },
      { id: 5, subject: 'operator', resource: `dag-schedule:${TENANT_A}`, action: 'run.task.read', data_scope: TENANT_A, effect: 'allow' },
    ],
  });
  const env = { DAG_CONTROL_PLANE_ENABLED: 'false', DAG_SCHEDULER_ENABLED: 'false' };
  const { app, cp } = await makeTestApp(fx.pool, env);
  try {
    // 1) Flags OFF：POST /kill-switch 与 GET /observability 与 GET /schedules 均返回 503，零 timer 启动
    assert.equal(cp.scheduler.activeTimerCount(), 0);
    const ksOffFlag = await app.inject({
      method: 'POST',
      url: '/api/v1/dag/kill-switch',
      headers: { 'x-user': 'u.admin', 'x-roles': 'admin', 'x-tenants': TENANT_A },
      payload: { action: 'engage' },
    });
    assert.equal(ksOffFlag.statusCode, 503);
    assert.equal(ksOffFlag.json().error.code, 'DAG_CONTROL_PLANE_DISABLED');

    const ksGlobalOffFlag = await app.inject({
      method: 'POST',
      url: '/api/v1/dag/kill-switch',
      headers: { 'x-user': 'u.admin', 'x-roles': 'admin', 'x-tenants': TENANT_A },
      payload: { action: 'engage', scope: 'global' },
    });
    assert.equal(ksGlobalOffFlag.statusCode, 503);

    const obsOffFlag = await app.inject({
      method: 'GET',
      url: '/api/v1/dag/observability',
      headers: { 'x-user': 'u.admin', 'x-roles': 'admin', 'x-tenants': TENANT_A },
    });
    assert.equal(obsOffFlag.statusCode, 503);
    assert.equal(obsOffFlag.json().error.code, 'DAG_CONTROL_PLANE_DISABLED');

    // 2) Flags ON：分别注册租户 A 和租户 B 的 schedule
    env.DAG_CONTROL_PLANE_ENABLED = 'true';
    env.DAG_SCHEDULER_ENABLED = 'true';
    cp.scheduler.registerSchedule({
      scheduleId: 'sched.tenant-a.1',
      tenantId: TENANT_A,
      assignmentId: fx.assignment.id,
      taskDefinitionVersionId: fx.td.id,
      leaseId: fx.lease.lease_id,
      marketSessionId: fx.session.session_id,
      intervalMs: 10_000,
      input: { itemCode: 'A-1' },
      createdBy: 'u.a',
      startTimer: false,
    }, env);
    cp.scheduler.registerSchedule({
      scheduleId: 'sched.tenant-b.1',
      tenantId: TENANT_B,
      assignmentId: 'asg.b',
      taskDefinitionVersionId: 'td.b@v1',
      leaseId: 'lease.b',
      marketSessionId: 'ses.b',
      intervalMs: 10_000,
      input: { itemCode: 'B-1' },
      createdBy: 'u.b',
      startTimer: false,
    }, env);

    // 3) 非平台管理员（即便有 PDP run.task.control PERMIT）请求 scope='global' → 403，绝不全局 latch，绝不暂停租户 B
    const nonAdminGlobal = await app.inject({
      method: 'POST',
      url: '/api/v1/dag/kill-switch',
      headers: { 'x-user': 'u.op', 'x-roles': 'operator', 'x-tenants': TENANT_A },
      payload: { action: 'engage', scope: 'global' },
    });
    assert.equal(nonAdminGlobal.statusCode, 403);
    assert.equal(cp.killSwitch.isActive(env), false);
    assert.equal(cp.scheduler.listForTenants([TENANT_B])[0].paused, false);

    // 4) 非平台管理员操作本租户 kill-switch → 200，仅暂停并阻断租户 A，租户 B 完全不受影响
    const tenantAKs = await app.inject({
      method: 'POST',
      url: '/api/v1/dag/kill-switch',
      headers: { 'x-user': 'u.op', 'x-roles': 'operator', 'x-tenants': TENANT_A },
      payload: { action: 'engage' },
    });
    assert.equal(tenantAKs.statusCode, 200);
    assert.equal(tenantAKs.json().scope, 'tenant');
    assert.equal(tenantAKs.json().pausedSchedules, 1);
    assert.equal(cp.killSwitch.isActive(env, TENANT_A), true);
    assert.equal(cp.killSwitch.isActive(env, TENANT_B), false);
    assert.equal(cp.scheduler.listForTenants([TENANT_A])[0].paused, true);
    assert.equal(cp.scheduler.listForTenants([TENANT_B])[0].paused, false);

    // 租户 A 触发被阻断 503
    const blockedA = await app.inject({
      method: 'POST',
      url: '/api/v1/dag/triggers',
      headers: { 'x-user': 'u.op', 'x-roles': 'operator', 'x-tenants': TENANT_A },
      payload: {
        assignmentId: fx.assignment.id,
        taskDefinitionVersionId: fx.td.id,
        leaseId: fx.lease.lease_id,
        marketSessionId: fx.session.session_id,
        input: { itemCode: 'A-1' },
      },
    });
    assert.equal(blockedA.statusCode, 503);
    assert.equal(blockedA.json().error.code, 'DAG_KILL_SWITCH_ACTIVE');

    // 解除租户 A 并恢复其 schedule，再用 platform-admin 触发全局 kill-switch → 暂停全部租户
    await app.inject({
      method: 'POST',
      url: '/api/v1/dag/kill-switch',
      headers: { 'x-user': 'u.op', 'x-roles': 'operator', 'x-tenants': TENANT_A },
      payload: { action: 'disengage' },
    });
    cp.scheduler.resume('sched.tenant-a.1', TENANT_A, env);

    const adminGlobal = await app.inject({
      method: 'POST',
      url: '/api/v1/dag/kill-switch',
      headers: { 'x-user': 'u.admin', 'x-roles': 'admin', 'x-tenants': TENANT_A },
      payload: { action: 'engage', scope: 'global', reason: 'platform-drill' },
    });
    assert.equal(adminGlobal.statusCode, 200);
    assert.equal(adminGlobal.json().scope, 'global');
    assert.equal(adminGlobal.json().pausedSchedules, 2);
    assert.equal(cp.killSwitch.isActive(env, TENANT_A), true);
    assert.equal(cp.killSwitch.isActive(env, TENANT_B), true);
    assert.equal(cp.scheduler.listForTenants([TENANT_A])[0].paused, true);
    assert.equal(cp.scheduler.listForTenants([TENANT_B])[0].paused, true);
  } finally {
    await app.close();
    if (prevAuth === undefined) delete process.env.AUTH_DISABLED;
    else process.env.AUTH_DISABLED = prevAuth;
  }
});

test('L0-2 (F2) & F9: 所有拒绝路径（含 ASSIGNMENT_NOT_FOUND 与 pool.connect() 失败）严格仅记录 1 次事件/指标/authz_log', async () => {
  const cases = [
    {
      name: 'pre-try: DAG_CONTROL_PLANE_DISABLED',
      env: { DAG_CONTROL_PLANE_ENABLED: 'false' },
      inputOverrides: {},
      expectedCode: 'DAG_CONTROL_PLANE_DISABLED',
    },
    {
      name: 'pre-try: DAG_INPUT_DAGPLAN_FORBIDDEN',
      env: { DAG_CONTROL_PLANE_ENABLED: 'true' },
      inputOverrides: { input: { __dagPlan: SAMPLE_DAG } },
      expectedCode: 'DAG_INPUT_DAGPLAN_FORBIDDEN',
    },
    {
      name: 'in-try: ASSIGNMENT_NOT_FOUND',
      env: { DAG_CONTROL_PLANE_ENABLED: 'true' },
      inputOverrides: { assignmentId: 'asg.does.not.exist' },
      expectedCode: 'ASSIGNMENT_NOT_FOUND',
    },
    {
      name: 'in-try: TENANT_ACCESS_DENIED',
      env: { DAG_CONTROL_PLANE_ENABLED: 'true' },
      inputOverrides: { tenantId: TENANT_B },
      expectedCode: 'TENANT_ACCESS_DENIED',
    },
    {
      name: 'in-try: ASSIGNMENT_NOT_READY',
      env: { DAG_CONTROL_PLANE_ENABLED: 'true' },
      fixtureOverrides: { assignment: { state: 'drift' } },
      inputOverrides: {},
      expectedCode: 'ASSIGNMENT_NOT_READY',
    },
    {
      name: 'in-try: LEASE_EXPIRED',
      env: { DAG_CONTROL_PLANE_ENABLED: 'true' },
      fixtureOverrides: { lease: { expired: true } },
      inputOverrides: {},
      expectedCode: 'LEASE_EXPIRED',
    },
    {
      name: 'in-try: POOL_EXHAUSTED',
      env: { DAG_CONTROL_PLANE_ENABLED: 'true', DAG_EXECUTION_POOL_MAX_SLOTS: '1' },
      fixtureOverrides: { activeSlotsCount: 1 },
      inputOverrides: {},
      expectedCode: 'POOL_EXHAUSTED',
    },
  ];

  for (const c of cases) {
    const fx = makeControlPlaneFixture(c.fixtureOverrides ?? {});
    const obs = createDagObservabilityStore();
    const orch = createDagControlPlaneOrchestrator({ pool: fx.pool, env: c.env, observability: obs });
    const reqTenant = c.inputOverrides.tenantId ?? TENANT_A;
    await assert.rejects(
      () => orch.trigger({
        tenantId: reqTenant,
        actor: 'u.admin',
        assignmentId: c.inputOverrides.assignmentId ?? fx.assignment.id,
        taskDefinitionVersionId: fx.td.id,
        leaseId: fx.lease.lease_id,
        marketSessionId: fx.session.session_id,
        input: c.inputOverrides.input ?? { itemCode: 'M-1' },
        triggerSource: 'control_manual',
      }),
      (err) => err?.code === c.expectedCode,
      `case ${c.name}`,
    );
    const snap = obs.snapshotForTenants([reqTenant]);
    assert.equal(snap.recentEvents.length, 1, `${c.name}: recentEvents must be 1`);
    assert.equal(snap.metrics.triggers_total, 1, `${c.name}: triggers_total must be 1`);
    assert.equal(snap.metrics.triggers_rejected, 1, `${c.name}: triggers_rejected must be 1`);
    assert.equal(fx.authzLogs.length, 1, `${c.name}: authz_log INSERT must be 1 (zero double-write)`);
  }

  // F9: pool.connect() 抛错时同样准确记录 1 次观测事件与 1 次指标且不崩溃
  const fxConn = makeControlPlaneFixture();
  fxConn.pool.connect = async () => {
    const e = new Error('connect failed');
    e.code = 'ECONNREFUSED';
    throw e;
  };
  const obsConn = createDagObservabilityStore();
  const orchConn = createDagControlPlaneOrchestrator({
    pool: fxConn.pool,
    env: { DAG_CONTROL_PLANE_ENABLED: 'true' },
    observability: obsConn,
  });
  await assert.rejects(
    () => orchConn.trigger({
      tenantId: TENANT_A,
      actor: 'u.admin',
      assignmentId: fxConn.assignment.id,
      taskDefinitionVersionId: fxConn.td.id,
      leaseId: fxConn.lease.lease_id,
      marketSessionId: fxConn.session.session_id,
      input: { itemCode: 'M-1' },
      triggerSource: 'control_manual',
    }),
    (err) => err?.code === 'ECONNREFUSED',
  );
  const snapConn = obsConn.snapshotForTenants([TENANT_A]);
  assert.equal(snapConn.recentEvents.length, 1);
  assert.equal(snapConn.metrics.triggers_total, 1);
  assert.equal(snapConn.metrics.triggers_rejected, 1);
  assert.equal(snapConn.recentEvents[0].reason_code, 'ECONNREFUSED');
});

test('F5 控制面 Kill-Switch 结构化 onAudit 回调 + F7 并发同 key 幂等锁与调度表上限', async () => {
  // 1) F5: 控制面 Kill-Switch 遇 FS 异常写入结构化 onAudit + observability + authz_log
  const fxAudit = makeControlPlaneFixture();
  const envAudit = { DAG_CONTROL_PLANE_ENABLED: 'true', DAG_CONTROL_PLANE_KILL_SWITCH_FILE: '/sim/cp.kill' };
  const auditCallbacks = [];
  const { app: auditApp, cp: auditCp } = await makeTestApp(fxAudit.pool, envAudit, {
    killSwitchStatFn: () => { const e = new Error('eacces'); e.code = 'EACCES'; throw e; },
    onKillSwitchAudit: (evt) => auditCallbacks.push(evt),
  });
  try {
    const st = auditCp.killSwitch.evaluate(envAudit, TENANT_A);
    assert.equal(st.active, true);
    assert.equal(st.state, 'FS_ERROR_FAIL_CLOSED');
    assert.equal(auditCallbacks.length, 1);
    assert.equal(auditCallbacks[0].reason_code, 'DAG_KILL_SWITCH_ACTIVE');
    const obsSnap = auditCp.observability.snapshotForTenants([TENANT_A]);
    assert.ok(obsSnap.recentEvents.some((e) => e.event_type === 'dag.kill_switch.fs_error_fail_closed'));
    await new Promise((r) => setImmediate(r));
    assert.ok(fxAudit.authzLogs.some((l) => l.action === 'run.task.control' && l.dataScope?.dataScope?.error_code === 'EACCES'));
  } finally {
    await auditApp.close();
  }

  // 2) F7: 并发同 key 触发仅落库 1 次（in-flight 去重锁）
  const fxRace = makeControlPlaneFixture();
  const origConnect = fxRace.pool.connect;
  fxRace.pool.connect = async () => {
    await new Promise((r) => setTimeout(r, 25));
    return origConnect();
  };
  const orchRace = createDagControlPlaneOrchestrator({ pool: fxRace.pool, env: { DAG_CONTROL_PLANE_ENABLED: 'true' } });
  const reqBase = {
    tenantId: TENANT_A,
    actor: 'u.admin',
    assignmentId: fxRace.assignment.id,
    taskDefinitionVersionId: fxRace.td.id,
    leaseId: fxRace.lease.lease_id,
    marketSessionId: fxRace.session.session_id,
    input: { itemCode: 'RACE-1' },
    triggerSource: 'control_manual',
    idempotencyKey: 'idem.race.001',
  };
  const [r1, r2] = await Promise.all([orchRace.trigger(reqBase), orchRace.trigger(reqBase)]);
  assert.equal(fxRace.insertedTaskRuns.length, 1, 'concurrent same-key triggers must insert only once');
  assert.equal(r1.taskRunId, r2.taskRunId);
  assert.equal([r1.deduplicated, r2.deduplicated].sort().join(','), 'false,true');

  // 3) F7: 调度表每租户上限与实例总量上限（429）
  const envCap = { DAG_CONTROL_PLANE_ENABLED: 'true', DAG_SCHEDULER_ENABLED: 'true' };
  const schedCap = createDagControlScheduler({
    env: envCap,
    killSwitch: createDagControlKillSwitch({ env: envCap }),
    observability: createDagObservabilityStore(),
    trigger: async () => { throw new Error('not called'); },
    maxSchedulesPerTenant: 2,
    maxSchedulesTotal: 3,
  });
  try {
    const mkSpec = (scheduleId, tenantId) => ({
      scheduleId,
      tenantId,
      assignmentId: 'asg.1',
      taskDefinitionVersionId: 'td.1@v1',
      leaseId: 'lease.1',
      marketSessionId: 'ses.1',
      intervalMs: 10_000,
      input: { itemCode: 'X' },
      createdBy: 'u.admin',
      startTimer: false,
    });
    schedCap.registerSchedule(mkSpec('s.a.1', TENANT_A), envCap);
    schedCap.registerSchedule(mkSpec('s.a.2', TENANT_A), envCap);
    assert.throws(
      () => schedCap.registerSchedule(mkSpec('s.a.3', TENANT_A), envCap),
      (e) => e?.status === 429 && e?.code === 'SCHEDULE_TENANT_LIMIT_EXCEEDED',
    );
    schedCap.registerSchedule(mkSpec('s.b.1', TENANT_B), envCap);
    assert.throws(
      () => schedCap.registerSchedule(mkSpec('s.b.2', TENANT_B), envCap),
      (e) => e?.status === 429 && e?.code === 'SCHEDULE_CAPACITY_EXCEEDED',
    );
  } finally {
    schedCap.dispose();
  }
});

test('F6 & F10: 多租户逐租户 PDP 授权过滤 + 非 admin 全 8 路由 PERMIT/DENY + schedules HTTP pause/resume/fire + fleet-v1 __dagPlan 负向', async () => {
  const prevAuth = process.env.AUTH_DISABLED;
  const prevCp = process.env.DAG_CONTROL_PLANE_ENABLED;
  process.env.AUTH_DISABLED = 'false';

  // 1) F6：多租户非 admin 调用者，PDP 仅放行 tenant-p2-a，拒绝 tenant-p2-b
  const fxMulti = makeControlPlaneFixture({
    policyRows: [
      { id: 10, subject: 'multi-op', resource: `dag-schedule:${TENANT_A}`, action: 'run.task.read', data_scope: TENANT_A, effect: 'allow' },
      { id: 11, subject: 'multi-op', resource: `dag-observability:${TENANT_A}`, action: 'run.evidence.read', data_scope: TENANT_A, effect: 'allow' },
      { id: 12, subject: 'full-op', resource: `dag-trigger:${TENANT_A}`, action: 'run.task.create', data_scope: TENANT_A, effect: 'allow' },
      { id: 13, subject: 'full-op', resource: `dag-schedule:${TENANT_A}`, action: 'run.task.read', data_scope: TENANT_A, effect: 'allow' },
      { id: 14, subject: 'full-op', resource: `dag-schedule:${TENANT_A}`, action: 'run.task.create', data_scope: TENANT_A, effect: 'allow' },
      { id: 15, subject: 'full-op', resource: 'dag-schedule:sched.http.1', action: 'run.task.control', data_scope: TENANT_A, effect: 'allow' },
      { id: 16, subject: 'full-op', resource: 'dag-schedule:sched.http.1', action: 'run.task.create', data_scope: TENANT_A, effect: 'allow' },
      { id: 17, subject: 'full-op', resource: `dag-kill-switch:${TENANT_A}`, action: 'run.task.control', data_scope: TENANT_A, effect: 'allow' },
      { id: 18, subject: 'full-op', resource: `dag-observability:${TENANT_A}`, action: 'run.evidence.read', data_scope: TENANT_A, effect: 'allow' },
    ],
  });
  const env = { DAG_CONTROL_PLANE_ENABLED: 'true', DAG_SCHEDULER_ENABLED: 'true' };
  const { app, cp } = await makeTestApp(fxMulti.pool, env);
  try {
    cp.scheduler.registerSchedule({
      scheduleId: 'sched.f6.a',
      tenantId: TENANT_A,
      assignmentId: fxMulti.assignment.id,
      taskDefinitionVersionId: fxMulti.td.id,
      leaseId: fxMulti.lease.lease_id,
      marketSessionId: fxMulti.session.session_id,
      intervalMs: 10_000,
      input: { itemCode: 'A' },
      createdBy: 'u.a',
      startTimer: false,
    }, env);
    cp.scheduler.registerSchedule({
      scheduleId: 'sched.f6.b',
      tenantId: TENANT_B,
      assignmentId: 'asg.b',
      taskDefinitionVersionId: 'td.b@v1',
      leaseId: 'lease.b',
      marketSessionId: 'ses.b',
      intervalMs: 10_000,
      input: { itemCode: 'B' },
      createdBy: 'u.b',
      startTimer: false,
    }, env);
    cp.observability.record({
      event_type: 'dag.trigger',
      tenant_id: TENANT_A,
      trigger_source: 'control_manual',
      task_run_id: 'run.a',
      task_definition_id: 'td.a',
      frozen_spec_digest: D('1'),
      execution_mode: 'DAG_DETERMINISTIC',
      pool_slots_active: 1,
      pool_slots_max: 8,
      kill_switch_state: 'INACTIVE',
      duration_ms: 5,
      outcome: 'ACCEPTED',
      reason_code: null,
      lease_id: 'lease.a',
      correlation_id: 'corr.a',
      schedule_id: null,
    });
    cp.observability.record({
      event_type: 'dag.trigger',
      tenant_id: TENANT_B,
      trigger_source: 'control_manual',
      task_run_id: 'run.b',
      task_definition_id: 'td.secret.b',
      frozen_spec_digest: D('2'),
      execution_mode: 'DAG_DETERMINISTIC',
      pool_slots_active: 1,
      pool_slots_max: 8,
      kill_switch_state: 'INACTIVE',
      duration_ms: 5,
      outcome: 'ACCEPTED',
      reason_code: null,
      lease_id: 'lease.b',
      correlation_id: 'corr.b',
      schedule_id: null,
    });

    const multiHeaders = { 'x-user': 'u.multi', 'x-roles': 'multi-op', 'x-tenants': `${TENANT_A},${TENANT_B}` };
    const schedList = await app.inject({ method: 'GET', url: '/api/v1/dag/schedules', headers: multiHeaders });
    assert.equal(schedList.statusCode, 200);
    assert.deepEqual(schedList.json().items.map((i) => i.scheduleId), ['sched.f6.a']);

    const obsList = await app.inject({ method: 'GET', url: '/api/v1/dag/observability', headers: multiHeaders });
    assert.equal(obsList.statusCode, 200);
    assert.deepEqual(obsList.json().permittedTenants, [TENANT_A]);
    assert.equal(obsList.json().metrics.triggers_total, 1);
    assert.equal(JSON.stringify(obsList.json()).includes('td.secret.b'), false);

    // 显式指定被拒绝的 tenant B → 403
    const deniedTenantB1 = await app.inject({ method: 'GET', url: `/api/v1/dag/schedules?tenantId=${TENANT_B}`, headers: multiHeaders });
    assert.equal(deniedTenantB1.statusCode, 403);
    const deniedTenantB2 = await app.inject({ method: 'GET', url: `/api/v1/dag/observability?tenantId=${TENANT_B}`, headers: multiHeaders });
    assert.equal(deniedTenantB2.statusCode, 403);

    // 2) F10(1) & F10(3)：非 admin 在全部 8 条路由上分别验证 DENY（无策略用户）与 PERMIT（full-op 用户）
    const denyHeaders = { 'x-user': 'u.noperm', 'x-roles': 'viewer', 'x-tenants': TENANT_A };
    const permitHeaders = { 'x-user': 'u.fullop', 'x-roles': 'full-op', 'x-tenants': TENANT_A };

    const triggerBody = {
      assignmentId: fxMulti.assignment.id,
      taskDefinitionVersionId: fxMulti.td.id,
      leaseId: fxMulti.lease.lease_id,
      marketSessionId: fxMulti.session.session_id,
      input: { itemCode: 'OP-1' },
    };
    const schedBody = { ...triggerBody, scheduleId: 'sched.http.1', intervalMs: 10_000, startTimer: false };

    // 全部 8 条路由 DENY -> 403
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/dag/triggers', headers: denyHeaders, payload: triggerBody })).statusCode, 403);
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/dag/schedules', headers: denyHeaders })).statusCode, 403);
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/dag/schedules', headers: denyHeaders, payload: schedBody })).statusCode, 403);
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/dag/schedules/sched.http.1/pause', headers: denyHeaders })).statusCode, 403);
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/dag/schedules/sched.http.1/resume', headers: denyHeaders })).statusCode, 403);
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/dag/schedules/sched.http.1/fire', headers: denyHeaders })).statusCode, 403);
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/dag/kill-switch', headers: denyHeaders, payload: { action: 'engage' } })).statusCode, 403);
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/dag/observability', headers: denyHeaders })).statusCode, 403);

    // 全部 8 条路由 PERMIT -> 200（含 HTTP pause/resume/fire 完整闭环）
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/dag/triggers', headers: permitHeaders, payload: triggerBody })).statusCode, 200);
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/dag/schedules', headers: permitHeaders })).statusCode, 200);
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/dag/schedules', headers: permitHeaders, payload: schedBody })).statusCode, 200);
    const pauseRes = await app.inject({ method: 'POST', url: '/api/v1/dag/schedules/sched.http.1/pause', headers: permitHeaders });
    assert.equal(pauseRes.statusCode, 200);
    assert.equal(pauseRes.json().paused, true);
    const resumeRes = await app.inject({ method: 'POST', url: '/api/v1/dag/schedules/sched.http.1/resume', headers: permitHeaders });
    assert.equal(resumeRes.statusCode, 200);
    assert.equal(resumeRes.json().paused, false);
    const fireRes = await app.inject({ method: 'POST', url: '/api/v1/dag/schedules/sched.http.1/fire', headers: permitHeaders });
    assert.equal(fireRes.statusCode, 200);
    assert.equal(fireRes.json().fired, true);
    // 跨租户调用 /pause /resume /fire → 404
    const crossAdmin = { 'x-user': 'u.admin.b', 'x-roles': 'admin', 'x-tenants': TENANT_B };
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/dag/schedules/sched.http.1/pause', headers: crossAdmin })).statusCode, 404);
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/dag/schedules/sched.http.1/resume', headers: crossAdmin })).statusCode, 404);
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/dag/schedules/sched.http.1/fire', headers: crossAdmin })).statusCode, 404);

    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/dag/kill-switch', headers: permitHeaders, payload: { action: 'engage' } })).statusCode, 200);
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/dag/kill-switch', headers: permitHeaders, payload: { action: 'disengage' } })).statusCode, 200);
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/dag/observability', headers: permitHeaders })).statusCode, 200);

    // Flags OFF 时全部 8 条路由（含 POST /schedules、pause/resume/fire）均返回 503 DAG_CONTROL_PLANE_DISABLED（O5 补齐）
    env.DAG_CONTROL_PLANE_ENABLED = 'false';
    const postSchedOff = await app.inject({ method: 'POST', url: '/api/v1/dag/schedules', headers: permitHeaders, payload: { ...schedBody, scheduleId: 'sched.http.off' } });
    assert.equal(postSchedOff.statusCode, 503);
    assert.equal(postSchedOff.json().error.code, 'DAG_CONTROL_PLANE_DISABLED');
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/dag/triggers', headers: permitHeaders, payload: triggerBody })).statusCode, 503);
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/dag/schedules', headers: permitHeaders })).statusCode, 503);
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/dag/schedules/sched.http.1/pause', headers: permitHeaders })).statusCode, 503);
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/dag/schedules/sched.http.1/resume', headers: permitHeaders })).statusCode, 503);
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/dag/schedules/sched.http.1/fire', headers: permitHeaders })).statusCode, 503);
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/dag/kill-switch', headers: permitHeaders, payload: { action: 'engage' } })).statusCode, 503);
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/dag/observability', headers: permitHeaders })).statusCode, 503);
  } finally {
    await app.close();
  }

  // 3) F10(2)：fleet-v1 POST /api/v1/task-runs 在 DAG_CONTROL_PLANE_ENABLED=true 时拦截 input.__dagPlan + 记 authz_log
  const fxFleet = makeControlPlaneFixture();
  const fleetApp = Fastify({ logger: false });
  fleetApp.addHook('onRequest', async (req) => {
    req.auth = { userId: 'u.admin', roles: ['admin'], tenantIds: [TENANT_A], defaultTenantId: TENANT_A };
  });
  registerFleetV1(fleetApp, fxFleet.pool);
  await fleetApp.ready();
  try {
    process.env.DAG_CONTROL_PLANE_ENABLED = 'true';
    process.env.AUTH_DISABLED = 'true';
    const injFleet = await fleetApp.inject({
      method: 'POST',
      url: '/api/v1/task-runs',
      payload: {
        assignmentId: fxFleet.assignment.id,
        taskDefinitionVersionId: fxFleet.td.id,
        leaseId: fxFleet.lease.lease_id,
        marketSessionId: fxFleet.session.session_id,
        input: { itemCode: 'X', __dagPlan: SAMPLE_DAG },
      },
    });
    assert.equal(injFleet.statusCode, 400);
    assert.equal(injFleet.json().error.code, 'DAG_INPUT_DAGPLAN_FORBIDDEN');
    assert.ok(fxFleet.authzLogs.some((l) => l.allowed === false && l.dataScope?.reason === 'DAG_INPUT_DAGPLAN_FORBIDDEN'));
  } finally {
    await fleetApp.close();
    if (prevCp === undefined) delete process.env.DAG_CONTROL_PLANE_ENABLED;
    else process.env.DAG_CONTROL_PLANE_ENABLED = prevCp;
    if (prevAuth === undefined) delete process.env.AUTH_DISABLED;
    else process.env.AUTH_DISABLED = prevAuth;
  }
});

test('O4 (F5): 控制面 Kill-Switch 持久 FS 异常状态跃迁去重/冷却限频 + 多租户 GET 单次全局哨兵评估', async () => {
  const prevAuth = process.env.AUTH_DISABLED;
  process.env.AUTH_DISABLED = 'false';
  let fakeNow = 50_000;
  let fsMode = 'EACCES';
  let statCalls = 0;
  const statFn = () => {
    statCalls += 1;
    if (fsMode === 'ENOENT') {
      const e = new Error('missing');
      e.code = 'ENOENT';
      throw e;
    }
    const e = new Error(`cp fs err ${fsMode}`);
    e.code = fsMode;
    throw e;
  };
  const audits = [];
  const warnings = [];

  // 1) 直接测试 createDagControlKillSwitch 去重/冷却/错误码变化/恢复再故障
  const ks = createDagControlKillSwitch({
    env: { DAG_CONTROL_PLANE_KILL_SWITCH_FILE: '/sim/cp-o4.kill' },
    statFn,
    warn: (m) => warnings.push(m),
    onAudit: (evt) => audits.push(evt),
    auditCooldownMs: 60_000,
    nowMs: () => fakeNow,
  });

  for (let i = 0; i < 4; i += 1) {
    fakeNow += 1_000;
    const st = ks.evaluate(undefined, TENANT_A);
    assert.equal(st.active, true, 'control-plane must stay 100% fail-closed');
    assert.equal(st.state, 'FS_ERROR_FAIL_CLOSED');
    assert.equal(st.errorCode, 'EACCES');
  }
  assert.equal(audits.length, 1, 'same FS error within cooldown emits only 1 audit');
  assert.equal(warnings.length, 1);

  // 错误码变化立即发出新审计
  fsMode = 'EIO';
  fakeNow += 1_000;
  assert.equal(ks.evaluate(undefined, TENANT_A).errorCode, 'EIO');
  assert.equal(audits.length, 2);
  assert.equal(audits[1].error_code, 'EIO');

  // 超过冷却期发一次心跳提醒
  fakeNow += 61_000;
  assert.equal(ks.evaluate(undefined, TENANT_A).active, true);
  assert.equal(audits.length, 3);
  assert.equal(audits[2].transition, 'heartbeat');

  // 恢复 ENOENT 清空状态并记录恢复事件；再次故障立即重新告警
  fsMode = 'ENOENT';
  fakeNow += 1_000;
  assert.equal(ks.evaluate(undefined, TENANT_A).active, false);
  assert.equal(audits.length, 4);
  assert.equal(audits[3].eventType, 'dag.kill_switch.recovered');

  fsMode = 'EIO';
  fakeNow += 1_000;
  assert.equal(ks.evaluate(undefined, TENANT_A).active, true);
  assert.equal(audits.length, 5);
  assert.equal(audits[4].eventType, 'dag.kill_switch.fs_error_fail_closed');

  // 2) 多租户 GET /observability 与 GET /schedules：每请求仅执行 1 次全局 statSync，不按 N 个租户重复 FS 检查与 N 次审计
  const fx = makeControlPlaneFixture();
  const httpAudits = [];
  let httpStatCalls = 0;
  let httpNow = 200_000;
  const envHttp = {
    DAG_CONTROL_PLANE_ENABLED: 'true',
    DAG_SCHEDULER_ENABLED: 'true',
    DAG_CONTROL_PLANE_KILL_SWITCH_FILE: '/sim/cp-multi-o4.kill',
  };
  const { app } = await makeTestApp(fx.pool, envHttp, {
    killSwitchStatFn: () => {
      httpStatCalls += 1;
      const e = new Error('multi fs err');
      e.code = 'EIO';
      throw e;
    },
    killSwitchAuditCooldownMs: 60_000,
    onKillSwitchAudit: (evt) => httpAudits.push(evt),
    nowMs: () => httpNow,
  });
  try {
    const threeTenantAdmin = { 'x-user': 'u.admin', 'x-roles': 'admin', 'x-tenants': `${TENANT_A},${TENANT_B},tenant-p2-c` };
    const obsRes = await app.inject({ method: 'GET', url: '/api/v1/dag/observability', headers: threeTenantAdmin });
    assert.equal(obsRes.statusCode, 200);
    assert.equal(obsRes.json().killSwitch.state, 'FS_ERROR_FAIL_CLOSED');
    assert.equal(obsRes.json().tenantKillSwitches[TENANT_A].state, 'FS_ERROR_FAIL_CLOSED');
    assert.equal(obsRes.json().tenantKillSwitches[TENANT_B].state, 'FS_ERROR_FAIL_CLOSED');
    assert.equal(obsRes.json().tenantKillSwitches['tenant-p2-c'].state, 'FS_ERROR_FAIL_CLOSED');
    assert.equal(httpStatCalls, 1, 'GET /observability for 3 tenants must evaluate global file sentinel only ONCE per request');
    assert.equal(httpAudits.length, 1);

    httpNow += 2_000;
    const schedRes = await app.inject({ method: 'GET', url: '/api/v1/dag/schedules', headers: threeTenantAdmin });
    assert.equal(schedRes.statusCode, 200);
    assert.equal(schedRes.json().killSwitch.state, 'FS_ERROR_FAIL_CLOSED');
    assert.equal(httpStatCalls, 2, 'GET /schedules for 3 tenants must evaluate global file sentinel only ONCE per request');
    assert.equal(httpAudits.length, 1, 'within cooldown, subsequent GET /schedules must not emit duplicate audit');
  } finally {
    await app.close();
    if (prevAuth === undefined) delete process.env.AUTH_DISABLED;
    else process.env.AUTH_DISABLED = prevAuth;
  }
});

test('O6: 按租户命名空间隔离 scheduleId（消除跨租户 409 预言机）+ 有界 tenantLatches 与 observability tenant Map', async () => {
  const prevAuth = process.env.AUTH_DISABLED;
  process.env.AUTH_DISABLED = 'false';

  // 1) 租户 A 与租户 B 注册完全相同的 scheduleId：互不 409、互不干扰，pause/resume/fire 严格隔离；同租户重复仍 409
  const env = { DAG_CONTROL_PLANE_ENABLED: 'true', DAG_SCHEDULER_ENABLED: 'true' };
  const ks = createDagControlKillSwitch({ env, maxLatchedTenants: 2 });
  const obs = createDagObservabilityStore(500, 2);
  const firedTenants = [];
  const scheduler = createDagControlScheduler({
    env,
    killSwitch: ks,
    observability: obs,
    nowMs: () => 120_000,
    trigger: async (req) => {
      firedTenants.push(`${req.tenantId}:${req.scheduleId}`);
      return {
        ok: true,
        deduplicated: false,
        taskRunId: `run.${req.tenantId}.${firedTenants.length}`,
        status: 'DISPATCHING',
        triggerSource: req.triggerSource,
        correlationId: req.correlationId ?? 'c',
        taskDefinitionId: 'td.shared',
        taskDefinitionVersionId: req.taskDefinitionVersionId,
        frozenSpecDigest: D('9'),
        leaseId: req.leaseId,
        sessionId: req.marketSessionId,
        poolSlotsActive: 1,
        poolSlotsMax: 8,
        killSwitchState: 'INACTIVE',
      };
    },
  });
  try {
    const mk = (tenantId) => ({
      scheduleId: 'sched.same-name',
      tenantId,
      assignmentId: `asg.${tenantId}`,
      taskDefinitionVersionId: 'td.shared@v1',
      leaseId: `lease.${tenantId}`,
      marketSessionId: `ses.${tenantId}`,
      intervalMs: 10_000,
      input: { itemCode: tenantId },
      createdBy: `u.${tenantId}`,
      startTimer: false,
    });

    const sA = scheduler.registerSchedule(mk(TENANT_A), env);
    const sB = scheduler.registerSchedule(mk(TENANT_B), env);
    assert.equal(sA.tenantId, TENANT_A);
    assert.equal(sB.tenantId, TENANT_B);
    assert.equal(sA.scheduleId, 'sched.same-name');
    assert.equal(sB.scheduleId, 'sched.same-name');

    // 同租户重复 scheduleId 仍返回 409
    assert.throws(
      () => scheduler.registerSchedule(mk(TENANT_A), env),
      (e) => e?.status === 409 && e?.code === 'SCHEDULE_ALREADY_EXISTS',
    );

    // 暂停租户 A 的同名调度绝不影响租户 B 的同名调度
    assert.equal(scheduler.pause('sched.same-name', TENANT_A).paused, true);
    assert.equal(scheduler.listForTenants([TENANT_A])[0].paused, true);
    assert.equal(scheduler.listForTenants([TENANT_B])[0].paused, false);

    // 租户 A fire 被暂停跳过，租户 B fire 正常成功
    const fireA = await scheduler.fireSchedule('sched.same-name', { tenantId: TENANT_A, nowMs: 120_000 });
    assert.equal(fireA.fired, false);
    assert.equal(fireA.skippedReason, 'SCHEDULE_PAUSED');
    const fireB = await scheduler.fireSchedule('sched.same-name', { tenantId: TENANT_B, nowMs: 120_000 });
    assert.equal(fireB.fired, true);
    assert.deepEqual(firedTenants, [`${TENANT_B}:sched.same-name`]);

    // 恢复租户 A 后也可独立 fire
    assert.equal(scheduler.resume('sched.same-name', TENANT_A, env).paused, false);
    const fireA2 = await scheduler.fireSchedule('sched.same-name', { tenantId: TENANT_A, nowMs: 120_000 });
    assert.equal(fireA2.fired, true);
    assert.deepEqual(firedTenants, [`${TENANT_B}:sched.same-name`, `${TENANT_A}:sched.same-name`]);
  } finally {
    scheduler.dispose();
  }

  // 2) tenantLatches 硬上限（maxLatchedTenants = 2）：超限确定性 fail-closed 429，重复 engage 已 latch 租户幂等
  ks.engageTenant(TENANT_A);
  ks.engageTenant(TENANT_B);
  assert.equal(ks.latchedTenantCount(), 2);
  assert.equal(ks.engageTenant(TENANT_A).engaged, true, 're-engaging already latched tenant is idempotent');
  assert.throws(
    () => ks.engageTenant('tenant-p2-c'),
    (e) => e?.status === 429 && e?.code === 'KILL_SWITCH_TENANT_LIMIT_EXCEEDED',
  );
  // HTTP 路由端返回 429
  const fxCap = makeControlPlaneFixture();
  const { app: capApp } = await makeTestApp(fxCap.pool, env, { maxLatchedTenants: 1 });
  try {
    const ok1 = await capApp.inject({
      method: 'POST',
      url: '/api/v1/dag/kill-switch',
      headers: { 'x-user': 'u.a', 'x-roles': 'admin', 'x-tenants': TENANT_A },
      payload: { action: 'engage' },
    });
    assert.equal(ok1.statusCode, 200);
    const capHit = await capApp.inject({
      method: 'POST',
      url: '/api/v1/dag/kill-switch',
      headers: { 'x-user': 'u.b', 'x-roles': 'admin', 'x-tenants': TENANT_B },
      payload: { action: 'engage' },
    });
    assert.equal(capHit.statusCode, 429);
    assert.equal(capHit.json().error.code, 'KILL_SWITCH_TENANT_LIMIT_EXCEEDED');
  } finally {
    await capApp.close();
  }

  // 3) per-tenant observability/metrics Map 硬上限（maxTenants = 2）：超限时 LRU 驱逐最旧租户，且不影响已 latch 状态
  const mkEvt = (tenantId) => ({
    event_type: 'dag.trigger',
    tenant_id: tenantId,
    trigger_source: 'control_manual',
    task_run_id: `run.${tenantId}`,
    task_definition_id: `td.${tenantId}`,
    frozen_spec_digest: D('1'),
    execution_mode: 'DAG_DETERMINISTIC',
    pool_slots_active: 1,
    pool_slots_max: 8,
    kill_switch_state: 'INACTIVE',
    duration_ms: 1,
    outcome: 'ACCEPTED',
    reason_code: null,
    lease_id: 'lease.1',
    correlation_id: 'corr.1',
    schedule_id: null,
  });
  obs.record(mkEvt(TENANT_A));
  obs.record(mkEvt(TENANT_B));
  assert.equal(obs.trackedTenantCount(), 2);
  // 写入第 3 个租户触发驱逐最旧的 TENANT_A
  obs.record(mkEvt('tenant-p2-c'));
  assert.equal(obs.trackedTenantCount(), 2);
  assert.equal(obs.snapshotForTenants([TENANT_A]).metrics.triggers_total, 0);
  assert.equal(obs.snapshotForTenants([TENANT_B]).metrics.triggers_total, 1);
  assert.equal(obs.snapshotForTenants(['tenant-p2-c']).metrics.triggers_total, 1);
  // 驱逐观测 Map 绝不影响 TENANT_A 的已 latch 状态与实时安全判定
  assert.equal(ks.isTenantLatched(TENANT_A), true);
  assert.equal(ks.isActive(env, TENANT_A), true);

  if (prevAuth === undefined) delete process.env.AUTH_DISABLED;
  else process.env.AUTH_DISABLED = prevAuth;
});
