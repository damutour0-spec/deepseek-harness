// PR-A Phase 2 节点侧专项测试：
// 1) Obs 1：Kill-Switch 轮询即时触发 + dispatch/step 入口即时检查 + FS 异常确定性 fail-closed；
// 2) Phase 2.2：共享 ExecutionPool 槽位上限 <= 16（clamp & fail_closed）、POOL_EXHAUSTED、
//    有界队列与成功/异常/超时/取消/Kill-Switch 五路径 finally 100% 释放（零槽位泄漏）；
// 3) Phase 2.2：标准化结构化可观测字段（tool-events / dag-runner / node-agent）且零明文/零跨租户泄漏。
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  EXECUTION_POOL_DEFAULT_MAX_SLOTS,
  EXECUTION_POOL_HARD_MAX_SLOTS,
  POOL_ERROR_CODES,
  createExecutionPool,
  resolveExecutionPoolMaxSlots,
  resolveExecutionPoolMaxSlotsFromEnv,
} from '../dag-execution-pool.mjs';
import { buildFrozenTaskSpecEnvelopeForFixture } from '../dag-router.mjs';
import { executeDagTask } from '../dag-runner.mjs';
import { DAG_ERROR_CODES, DAG_PLAN_SCHEMA_VERSION, digestOf } from '../dag-schema.mjs';
import { createToolEventReporter } from '../tool-events.mjs';
import {
  createTaskScheduler,
  dagKillSwitch,
  resolveNodeExecutionPoolMaxSlots,
  startDagKillSwitchLoopIfEnabled,
  taskExecution,
} from '../node-agent.mjs';

function makeSimpleInventoryPlan() {
  return {
    schemaVersion: DAG_PLAN_SCHEMA_VERSION,
    dagId: 'mfg.erp.inventory-availability-lookup',
    dagVersion: '1.0.0',
    executionMode: 'DAG_DETERMINISTIC',
    fallbackPolicy: 'FAIL_CLOSED',
    budgets: { timeoutMs: 10_000, maxStepConcurrency: 1, maxRemoteCalls: 2 },
    steps: [
      {
        stepId: 'query_inventory',
        nodeType: 'MCP_TOOL_CALL',
        dependsOn: [],
        timeoutMs: 5_000,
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
}

function makeVerifiedTask(plan, overrides = {}) {
  const task = {
    id: 'run.p2.obs.1',
    session_id: 'ses.p2.1',
    task_definition_id: 'td.p2.inv',
    task_definition_version_id: 'td.p2.inv@v1',
    assembly_digest: 'sha256:' + 'e'.repeat(64),
    input: { itemCode: 'MAT-P2-01' },
    task_spec: { executionMode: 'DAG_DETERMINISTIC', dag: plan },
    dag_trigger_meta: {
      trigger_source: 'control_schedule',
      correlation_id: 'corr.p2.sched.1',
      schedule_id: 'sched.inv.5m',
    },
    ...overrides,
  };
  task.frozen_task_spec_verified = true;
  task.frozen_task_spec_envelope = buildFrozenTaskSpecEnvelopeForFixture(task, task.task_spec);
  return task;
}

test('Phase 2 ExecutionPool: 硬上限 <= 16（clamp 与 fail_closed 严格校验）与默认保守值', () => {
  assert.equal(EXECUTION_POOL_HARD_MAX_SLOTS, 16);
  assert.ok(EXECUTION_POOL_DEFAULT_MAX_SLOTS <= 16);

  const warnings = [];
  assert.equal(resolveExecutionPoolMaxSlots(undefined, { warn: (m) => warnings.push(m) }), EXECUTION_POOL_DEFAULT_MAX_SLOTS);
  assert.equal(resolveExecutionPoolMaxSlots(32, { mode: 'clamp', warn: (m) => warnings.push(m) }), 16);
  assert.equal(resolveExecutionPoolMaxSlots('invalid', { mode: 'clamp', warn: (m) => warnings.push(m) }), EXECUTION_POOL_DEFAULT_MAX_SLOTS);
  assert.equal(warnings.length, 2);

  // fail_closed 模式配置 > 16 直接拒绝
  assert.throws(
    () => resolveExecutionPoolMaxSlots(17, { mode: 'fail_closed' }),
    (err) => err?.code === POOL_ERROR_CODES.POOL_CONFIG_EXCEEDS_MAX_SLOTS,
  );
  assert.throws(
    () => resolveExecutionPoolMaxSlotsFromEnv({ DAG_EXECUTION_POOL_MAX_SLOTS: '24', DAG_EXECUTION_POOL_STRICT: 'true' }),
    (err) => err?.code === POOL_ERROR_CODES.POOL_CONFIG_EXCEEDS_MAX_SLOTS,
  );
  assert.equal(
    resolveExecutionPoolMaxSlotsFromEnv({ DAG_EXECUTION_POOL_MAX_SLOTS: '24', DAG_EXECUTION_POOL_STRICT: 'false' }, { warn: () => {} }),
    16,
  );

  // F3 & O3：node-agent 生产路径解析完整优先级（DAG_EXECUTION_POOL_MAX_SLOTS > legacy MAX_CONCURRENT_TASKS > 默认 8，硬上限 <= 16）
  assert.equal(resolveNodeExecutionPoolMaxSlots({}), 8);
  assert.equal(resolveNodeExecutionPoolMaxSlots({ MAX_CONCURRENT_TASKS: '16' }), 16);
  assert.equal(resolveNodeExecutionPoolMaxSlots({ MAX_CONCURRENT_TASKS: '16', DAG_EXECUTION_POOL_MAX_SLOTS: '8' }), 8);
  assert.equal(resolveNodeExecutionPoolMaxSlots({ MAX_CONCURRENT_TASKS: '24' }, { warn: () => {} }), 16);
  assert.throws(
    () => resolveNodeExecutionPoolMaxSlots({ MAX_CONCURRENT_TASKS: '24', DAG_EXECUTION_POOL_STRICT: 'true' }),
    (err) => err?.code === POOL_ERROR_CODES.POOL_CONFIG_EXCEEDS_MAX_SLOTS,
  );
  assert.equal(resolveNodeExecutionPoolMaxSlots({ DAG_EXECUTION_POOL_MAX_SLOTS: '16' }), 16);
  assert.equal(resolveNodeExecutionPoolMaxSlots({ DAG_EXECUTION_POOL_MAX_SLOTS: '24' }, { warn: () => {} }), 16);
  assert.throws(
    () => resolveNodeExecutionPoolMaxSlots({ DAG_EXECUTION_POOL_MAX_SLOTS: '20', DAG_EXECUTION_POOL_STRICT: 'true' }),
    (err) => err?.code === POOL_ERROR_CODES.POOL_CONFIG_EXCEEDS_MAX_SLOTS,
  );
});

test('Phase 2 ExecutionPool: 共享 DSH+DAG <= 16 槽位耗尽 POOL_EXHAUSTED + 五路径 finally 100% 释放零泄漏', async () => {
  const events = [];
  const pool = createExecutionPool({
    maxSlots: 4,
    freeMemoryBytes: () => 8 * 1024 * 1024 * 1024,
    onEvent: (e) => events.push(e),
  });

  // 1) 占满 4 槽（2 DSH + 2 DAG），第 5 个确定性 POOL_EXHAUSTED
  const handles = [
    pool.tryAcquire({ taskId: 'dsh-1', kind: 'dsh' }),
    pool.tryAcquire({ taskId: 'dsh-2', kind: 'dsh' }),
    pool.tryAcquire({ taskId: 'dag-1', kind: 'dag' }),
    pool.tryAcquire({ taskId: 'dag-2', kind: 'dag' }),
  ];
  assert.equal(handles.every((h) => h.acquired), true);
  assert.equal(pool.snapshot().pool_slots_active, 4);
  assert.equal(pool.snapshot().pool_slots_dsh, 2);
  assert.equal(pool.snapshot().pool_slots_dag, 2);

  const rejected = pool.tryAcquire({ taskId: 'dag-overflow', kind: 'dag' });
  assert.equal(rejected.acquired, false);
  assert.equal(rejected.code, POOL_ERROR_CODES.POOL_EXHAUSTED);
  assert.equal(pool.snapshot().rejected_pool_exhausted, 1);

  // 幂等释放：重复调用 release 不重复减槽
  assert.equal(handles[0].handle.release('OK'), true);
  assert.equal(handles[0].handle.release('OK'), false);
  for (let i = 1; i < handles.length; i += 1) handles[i].handle.release('OK');
  assert.equal(pool.snapshot().pool_slots_active, 0);

  // 2) 五路径 run() finally 100% 释放：成功 / 异常 / 超时 / 取消 / Kill-Switch
  const okOut = await pool.run({ taskId: 'path-ok', kind: 'dag', fn: async () => 'done' });
  assert.equal(okOut, 'done');

  await assert.rejects(
    () => pool.run({ taskId: 'path-throw', kind: 'dag', fn: async () => { throw new Error('boom'); } }),
    /boom/,
  );

  await assert.rejects(
    () => pool.run({
      taskId: 'path-timeout',
      kind: 'dag',
      fn: async () => {
        const err = new Error('timed out');
        err.code = DAG_ERROR_CODES.DAG_TIMEOUT;
        throw err;
      },
    }),
    (err) => err.code === DAG_ERROR_CODES.DAG_TIMEOUT,
  );

  await assert.rejects(
    () => pool.run({
      taskId: 'path-cancel',
      kind: 'dag',
      fn: async () => {
        const err = new Error('cancelled');
        err.code = DAG_ERROR_CODES.DAG_SAFEPOINT_ABORTED;
        throw err;
      },
    }),
    (err) => err.code === DAG_ERROR_CODES.DAG_SAFEPOINT_ABORTED,
  );

  await assert.rejects(
    () => pool.run({
      taskId: 'path-ks',
      kind: 'dag',
      fn: async () => {
        const err = new Error('kill-switch');
        err.code = DAG_ERROR_CODES.DAG_KILL_SWITCH_ACTIVE;
        throw err;
      },
    }),
    (err) => err.code === DAG_ERROR_CODES.DAG_KILL_SWITCH_ACTIVE,
  );

  const finalSnap = pool.snapshot();
  assert.equal(finalSnap.pool_slots_active, 0, 'all 5 paths must release slots cleanly');
  assert.equal(finalSnap.total_acquired, finalSnap.total_released, 'acquired must equal released (zero leak)');
  assert.ok(events.some((e) => e.eventType === 'dag.pool.rejected' && e.reason_code === 'POOL_EXHAUSTED'));
  pool.dispose();
});

test('Phase 2 ExecutionPool: 有界队列背压排队释放与队列超时 + createTaskScheduler 集成快照', async () => {
  const pool = createExecutionPool({
    maxSlots: 1,
    maxQueueSize: 1,
    queueTimeoutMs: 60,
    freeMemoryBytes: () => 4 * 1024 * 1024 * 1024,
  });
  const first = pool.tryAcquire({ taskId: 'q-1', kind: 'dag' });
  assert.equal(first.acquired, true);

  // 第 2 个进入队列，第 1 个释放后立即获得槽位
  const queuedPromise = pool.acquireAsync({ taskId: 'q-2', kind: 'dag', queueTimeoutMs: 500 });
  // 第 3 个超出有界队列长度立即 POOL_EXHAUSTED
  const overflow = await pool.acquireAsync({ taskId: 'q-3', kind: 'dag' });
  assert.equal(overflow.acquired, false);
  assert.equal(overflow.code, POOL_ERROR_CODES.POOL_EXHAUSTED);

  first.handle.release('OK');
  const second = await queuedPromise;
  assert.equal(second.acquired, true);

  // 队列超时确定性返回 POOL_QUEUE_TIMEOUT
  const timedOut = await pool.acquireAsync({ taskId: 'q-timeout', kind: 'dag', queueTimeoutMs: 30 });
  assert.equal(timedOut.acquired, false);
  assert.equal(timedOut.code, POOL_ERROR_CODES.POOL_QUEUE_TIMEOUT);
  second.handle.release('OK');
  assert.equal(pool.snapshot().pool_slots_active, 0);
  pool.dispose();

  // createTaskScheduler 超过 16 自动收紧 <= 16 并暴露 poolSnapshot / lastRejection
  let releaseAll;
  const blocker = new Promise((r) => { releaseAll = r; });
  const sched = createTaskScheduler({
    limit: 32,
    configuredMax: 32,
    classifyTask: () => 'dag',
    freeMemoryBytes: () => 16 * 1024 * 1024 * 1024,
    execute: () => blocker,
  });
  for (let i = 0; i < 20; i += 1) sched.start({ id: `s-${i}` });
  assert.equal(sched.size(), 16);
  assert.equal(sched.poolSnapshot().pool_slots_max, 16);
  assert.equal(sched.lastRejection()?.code, 'POOL_EXHAUSTED');
  releaseAll();
  await sched.wait();
  assert.equal(sched.poolSnapshot().pool_slots_active, 0);
});

test('Obs 1 运行时与边界触发：executeDagTask 入口即时检查 + FS 抛错 fail-closed + 轮询哨兵文件自动中止在途 DAG', async () => {
  const plan = makeSimpleInventoryPlan();

  // 1) executeDagTask 入口 isKillSwitchActive 抛错 → 确定性 fail-closed，0 远程调用 + 发出审计事件
  let remoteCalled = 0;
  const audits = [];
  const resThrow = await executeDagTask({
    task: { id: 'run.obs1.throw', input: { itemCode: 'M-1' } },
    plan,
    sessionContext: { sessionId: 'ses.1', leaseId: 'lease.1' },
    deps: {
      isKillSwitchActive: () => {
        const err = new Error('permission denied');
        err.code = 'EACCES';
        throw err;
      },
      onAudit: (evt) => audits.push(evt),
      getGatewayRit: async () => { remoteCalled += 1; return { ok: true, token: 't' }; },
    },
  });
  assert.equal(resThrow.ok, false);
  assert.equal(resThrow.errorCode, DAG_ERROR_CODES.DAG_KILL_SWITCH_ACTIVE);
  assert.equal(remoteCalled, 0);
  assert.equal(resThrow.dagSummary.observability.kill_switch_state, 'FS_ERROR_FAIL_CLOSED');
  assert.equal(audits.length, 1);
  assert.equal(audits[0].eventType, 'dag.kill_switch.fs_error_fail_closed');

  // 2) 独立轮询定时器检测哨兵文件创建 → 立即中止在途 DAG 并干净停止定时器（零泄漏）
  const dir = mkdtempSync(join(tmpdir(), 'dag-ks-poll-'));
  const ksFile = join(dir, 'dag-runner.kill');
  const env = {
    DAG_RUNNER_ENABLED: 'true',
    DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.p2.inv@v1',
    DAG_RUNNER_KILL_SWITCH_FILE: ksFile,
    DAG_RUNNER_KILL_SWITCH_POLL_MS: '100',
  };
  dagKillSwitch.disengage();
  dagKillSwitch.stopPolling();
  try {
    assert.equal(dagKillSwitch.startPolling({ env, intervalMs: 100 }), true);
    let aborted = false;
    const apiCalls = [];
    await taskExecution.run(makeVerifiedTask(plan, { id: 'run.obs1.polled' }), {
      env,
      killSwitchFile: ksFile,
      integrations: { erp: { state: 'registered' } },
      api: async (path, method, body) => { apiCalls.push({ path, method, body }); return {}; },
      reportEvent: async () => {},
      ensureDsh: async () => { throw new Error('no DSH'); },
      getGatewayRit: async () => ({ ok: true, token: 'test-rit.p.s', remainingSeconds: 300 }),
      postGatewayMcpCheck: async () => ({ allowed: true, requestId: 'gw-poll' }),
      postMcpToolCall: async ({ signal }) => new Promise((resolve) => {
        signal.addEventListener('abort', () => {
          aborted = true;
          resolve({ ok: false, denied: false, retryable: false, aborted: true, code: String(signal.reason) });
        }, { once: true });
        // 在途期间写入哨兵文件，等待 100ms 有界轮询即时触发中止
        setTimeout(() => writeFileSync(ksFile, 'poll-stop'), 30);
      }),
      toolEvents: { recordDirectToolEvent: () => null },
    });
    assert.equal(aborted, true, 'bounded kill-switch polling must abort in-flight DAG when sentinel file appears');
    const failed = apiCalls.find((c) => c.path === '/task-runs/run.obs1.polled/fail');
    assert.ok(failed);
    assert.equal(failed.body.result.code, DAG_ERROR_CODES.DAG_KILL_SWITCH_ACTIVE);
  } finally {
    assert.equal(dagKillSwitch.stopPolling(), true);
    assert.equal(dagKillSwitch.stopPolling(), false, 'stopPolling is idempotent');
    dagKillSwitch.disengage();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Phase 2 可观测：recordDirectToolEvent 与 dagSummary.observability 携带全部统一字段且零明文凭证', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dag-obs-wal-'));
  try {
    const sent = [];
    const reporter = createToolEventReporter({
      directory: dir,
      send: async (evt) => sent.push(evt),
      instanceId: 'dsh-obs',
      nodeId: 'node-obs',
    });
    const plan = makeSimpleInventoryPlan();
    const task = makeVerifiedTask(plan, { id: 'run.obs.fields' });
    const apiCalls = [];
    await taskExecution.run(task, {
      env: { DAG_RUNNER_ENABLED: 'true', DAG_RUNNER_ALLOWLIST_TASK_DEFS: 'td.p2.inv' },
      integrations: { erp: { state: 'registered' } },
      api: async (path, method, body) => { apiCalls.push({ path, method, body }); return {}; },
      reportEvent: async () => {},
      ensureDsh: async () => { throw new Error('no DSH'); },
      getGatewayRit: async () => ({ ok: true, token: 'SECRET_RIT_MUST_NOT_LEAK', remainingSeconds: 300 }),
      postGatewayMcpCheck: async () => ({ allowed: true, requestId: 'gw-obs-1' }),
      postMcpToolCall: async () => ({ ok: true, data: { itemCode: 'MAT-P2-01', qty: 55 }, decisionId: 'dec-obs-1' }),
      getPoolSnapshot: () => ({ pool_slots_active: 2, pool_slots_max: 8 }),
      toolEvents: reporter,
    });
    await reporter.flush();

    const completed = apiCalls.find((c) => c.path === '/task-runs/run.obs.fields/complete');
    assert.ok(completed);
    const obs = completed.body.result.dagSummary.observability;
    assert.equal(obs.trigger_source, 'control_schedule');
    assert.equal(obs.task_definition_id, 'td.p2.inv');
    assert.match(obs.frozen_spec_digest, /^sha256:[0-9a-f]{64}$/);
    assert.equal(obs.execution_mode, 'DAG_DETERMINISTIC');
    assert.equal(obs.pool_slots_active, 2);
    assert.equal(obs.pool_slots_max, 8);
    assert.equal(obs.kill_switch_state, 'INACTIVE');
    assert.equal(obs.outcome, 'SUCCEEDED');
    assert.equal(obs.reason_code, null);
    assert.equal(obs.correlation_id, 'corr.p2.sched.1');
    assert.equal(typeof obs.duration_ms, 'number');

    // WAL 工具事件携带结构化 observability 且不含 RIT 密钥或明文业务载荷
    assert.equal(sent.length, 2);
    assert.equal(sent[0].observability.trigger_source, 'control_schedule');
    assert.equal(sent[0].observability.task_definition_id, 'td.p2.inv');
    assert.equal(sent[0].observability.pool_slots_active, 2);
    assert.equal(sent[0].observability.pool_slots_max, 8);
    assert.equal(sent[0].observability.kill_switch_state, 'INACTIVE');
    assert.equal(sent[0].observability.correlation_id, 'corr.p2.sched.1');
    assert.equal(JSON.stringify(sent).includes('SECRET_RIT_MUST_NOT_LEAK'), false);
    assert.equal(JSON.stringify(completed).includes('SECRET_RIT_MUST_NOT_LEAK'), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('F5 & F10: Flag OFF 零 Kill-Switch 轮询器启动；Flag ON 后台轮询遇 FS 异常触发结构化 onAudit 与 fail-closed 审计', async () => {
  dagKillSwitch.stopPolling();
  dagKillSwitch.disengage();
  dagKillSwitch.clearAuditEvents();
  try {
    // F10(5): Flag OFF 不得启动后台 Kill-Switch 轮询定时器
    assert.equal(startDagKillSwitchLoopIfEnabled({ DAG_RUNNER_ENABLED: 'false' }), false);
    assert.equal(dagKillSwitch.isPolling(), false);

    // F5: Flag ON 启动后台轮询，遇 FS EIO 错误触发结构化 onAudit + auditEvents + reportEvent
    const receivedAudits = [];
    const reportedEvents = [];
    const started = startDagKillSwitchLoopIfEnabled(
      {
        DAG_RUNNER_ENABLED: 'true',
        DAG_RUNNER_KILL_SWITCH_FILE: '/nonexistent/simulated.kill',
        DAG_RUNNER_KILL_SWITCH_POLL_MS: '100',
      },
      {
        intervalMs: 100,
        statFn: () => {
          const e = new Error('disk io error');
          e.code = 'EIO';
          throw e;
        },
        onAudit: (evt, record) => receivedAudits.push({ evt, record }),
        reportEvent: async (evt) => reportedEvents.push(evt),
      },
    );
    assert.equal(started, true);
    assert.equal(dagKillSwitch.isPolling(), true);

    await new Promise((r) => setTimeout(r, 150));
    assert.ok(receivedAudits.length >= 1, 'background poller must invoke structured onAudit on FS error');
    assert.equal(receivedAudits[0].evt.eventType, 'dag.kill_switch.fs_error_fail_closed');
    assert.equal(receivedAudits[0].evt.reason_code, DAG_ERROR_CODES.DAG_KILL_SWITCH_ACTIVE);
    assert.equal(receivedAudits[0].record.killSwitchState, 'FS_ERROR_FAIL_CLOSED');
    assert.equal(receivedAudits[0].record.errorCode, 'EIO');
    assert.ok(dagKillSwitch.auditEvents().length >= 1);
  } finally {
    dagKillSwitch.stopPolling();
    assert.equal(dagKillSwitch.isPolling(), false);
    dagKillSwitch.clearAuditEvents();
    dagKillSwitch.resetAuditGate();
    dagKillSwitch.disengage();
  }
});

test('O4 (F5): 节点侧持久 FS 异常状态跃迁去重与冷却窗口限频（100% fail-closed 不受影响，零双审计洪峰）', async () => {
  dagKillSwitch.stopPolling();
  dagKillSwitch.disengage();
  dagKillSwitch.clearAuditEvents();
  dagKillSwitch.resetAuditGate();

  let fakeNow = 10_000;
  let fsMode = 'EIO';
  const statFn = () => {
    if (fsMode === 'ENOENT') {
      const e = new Error('missing');
      e.code = 'ENOENT';
      throw e;
    }
    if (fsMode === 'PRESENT') return { isFile: () => true };
    const e = new Error(`fs error ${fsMode}`);
    e.code = fsMode;
    throw e;
  };

  const audits = [];
  const warnings = [];
  const env = {
    DAG_RUNNER_ENABLED: 'true',
    DAG_RUNNER_KILL_SWITCH_FILE: '/sim/node-o4.kill',
  };

  try {
    dagKillSwitch.configureAudit({ auditCooldownMs: 60_000, nowMs: () => fakeNow });
    const evalOpts = {
      statFn,
      warn: (m) => warnings.push(m),
      onAudit: (evt) => audits.push(evt),
      now: () => new Date(fakeNow).toISOString(),
    };

    // 1) 冷却窗口内连续 5 次评估/轮询（模拟 pollCancellations + dedicated poller 并发共享同一开关实例）：
    //    每次判定 100% fail-closed，但仅发出 1 次结构化审计与告警
    for (let i = 0; i < 5; i += 1) {
      fakeNow += 1_000;
      const st = dagKillSwitch.evaluate(env, evalOpts);
      assert.equal(st.active, true, 'must stay 100% fail-closed on every evaluation');
      assert.equal(st.state, 'FS_ERROR_FAIL_CLOSED');
      assert.equal(st.errorCode, 'EIO');
      dagKillSwitch.poll(env, evalOpts);
    }
    assert.equal(audits.length, 1, 'persistent identical FS error within cooldown must emit exactly 1 audit');
    assert.equal(warnings.length, 1);
    assert.equal(audits[0].eventType, 'dag.kill_switch.fs_error_fail_closed');
    assert.equal(audits[0].transition, 'entered');
    assert.equal(audits[0].error_code, 'EIO');

    // 2) 错误码变化（EIO -> EACCES）立即发出一次新审计
    fsMode = 'EACCES';
    fakeNow += 1_000;
    const stAcc = dagKillSwitch.evaluate(env, evalOpts);
    assert.equal(stAcc.active, true);
    assert.equal(stAcc.errorCode, 'EACCES');
    assert.equal(audits.length, 2);
    assert.equal(audits[1].error_code, 'EACCES');
    assert.equal(audits[1].transition, 'entered');

    // 3) 冷却窗口内持续 EACCES 抑制，超过 60_000ms 后发一次心跳提醒（含 suppressed_count）
    fakeNow += 10_000;
    assert.equal(dagKillSwitch.evaluate(env, evalOpts).active, true);
    assert.equal(audits.length, 2);
    fakeNow += 55_000;
    assert.equal(dagKillSwitch.evaluate(env, evalOpts).active, true);
    assert.equal(audits.length, 3);
    assert.equal(audits[2].transition, 'heartbeat');
    assert.equal(audits[2].suppressed_count, 1);

    // 4) 恢复到 INACTIVE（ENOENT）：清空去重状态并记录恢复事件；再次故障立即重新告警
    fsMode = 'ENOENT';
    fakeNow += 1_000;
    const stRec = dagKillSwitch.evaluate(env, evalOpts);
    assert.equal(stRec.active, false);
    assert.equal(stRec.state, 'INACTIVE');
    assert.equal(audits.length, 4);
    assert.equal(audits[3].eventType, 'dag.kill_switch.recovered');
    assert.equal(audits[3].previous_state, 'FS_ERROR_FAIL_CLOSED');
    assert.equal(audits[3].previous_error_code, 'EACCES');

    // 再次进入 EACCES 立即发审计（不因之前冷却被吞）
    fsMode = 'EACCES';
    fakeNow += 1_000;
    assert.equal(dagKillSwitch.evaluate(env, evalOpts).active, true);
    assert.equal(audits.length, 5);
    assert.equal(audits[4].eventType, 'dag.kill_switch.fs_error_fail_closed');
    assert.equal(audits[4].transition, 'entered');

    // 5) 哨兵文件出现（FILE_SENTINEL）同样去重且恢复后清空
    fsMode = 'PRESENT';
    fakeNow += 1_000;
    assert.equal(dagKillSwitch.evaluate(env, evalOpts).state, 'FILE_SENTINEL');
    assert.equal(dagKillSwitch.evaluate(env, evalOpts).state, 'FILE_SENTINEL');
    assert.equal(audits.length, 6);
    assert.equal(audits[5].eventType, 'dag.kill_switch.file_sentinel_active');
  } finally {
    dagKillSwitch.stopPolling();
    dagKillSwitch.clearAuditEvents();
    dagKillSwitch.resetAuditGate();
    dagKillSwitch.disengage();
  }
});
