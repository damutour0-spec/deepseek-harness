// PR-A Phase 2（OD-08 / 4.2）：共享 ExecutionPool 并发槽位管理器（硬上限 MAX_SLOTS <= 16）。
//
// 核心约束：
// - 硬上限 EXECUTION_POOL_HARD_MAX_SLOTS = 16；任何 > 16 配置均 clamp 或 fail-closed 拒绝；
// - 默认采用保守安全值 EXECUTION_POOL_DEFAULT_MAX_SLOTS = 8（<= 16）；
// - DSH（300MB/槽）与 DAG / 轻量单步工具任务（32MB/槽）共享同一总槽位预算；
// - 槽位耗尽确定性拒绝 POOL_EXHAUSTED（可选有界队列 maxQueueSize），并发出可观测指标；
// - 槽位释放幂等且在 run() 的 finally 中 100% 释放，成功/异常/超时/取消/Kill-Switch 均零槽位泄漏。
import { freemem } from 'node:os';
import { DAG_TASK_MEMORY_MB } from './dag-runner.mjs';

export const EXECUTION_POOL_HARD_MAX_SLOTS = 16;
export const EXECUTION_POOL_DEFAULT_MAX_SLOTS = 8;
export const EXECUTION_POOL_DSH_MEMORY_MB = 300;
export const EXECUTION_POOL_DAG_MEMORY_MB = DAG_TASK_MEMORY_MB;
export const DAG_EXECUTION_POOL_MAX_SLOTS_ENV = 'DAG_EXECUTION_POOL_MAX_SLOTS';
export const DAG_EXECUTION_POOL_STRICT_ENV = 'DAG_EXECUTION_POOL_STRICT';

export const POOL_ERROR_CODES = Object.freeze({
  POOL_EXHAUSTED: 'POOL_EXHAUSTED',
  POOL_MEMORY_EXHAUSTED: 'POOL_MEMORY_EXHAUSTED',
  POOL_DUPLICATE_TASK: 'POOL_DUPLICATE_TASK',
  POOL_CONFIG_EXCEEDS_MAX_SLOTS: 'POOL_CONFIG_EXCEEDS_MAX_SLOTS',
  POOL_CONFIG_INVALID: 'POOL_CONFIG_INVALID',
  POOL_QUEUE_TIMEOUT: 'POOL_QUEUE_TIMEOUT',
  POOL_DISPOSED: 'POOL_DISPOSED',
});

function poolError(code, message, details = {}) {
  const err = new Error(message || code);
  err.code = code;
  err.details = details;
  return err;
}

/**
 * 解析并强制收紧 ExecutionPool 最大槽位数（<= 16）。
 * - mode='fail_closed' 时，超出 16 或非法正整数直接抛错（fail-closed）；
 * - mode='clamp'（默认）时，超出 16 告警并截断至 16，非法值回退至 defaultSlots（<= 16）。
 */
export function resolveExecutionPoolMaxSlots(configured, {
  mode = 'clamp',
  defaultSlots = EXECUTION_POOL_DEFAULT_MAX_SLOTS,
  warn = (msg) => console.warn(msg),
} = {}) {
  const safeDefault = Math.max(1, Math.min(Number(defaultSlots) || EXECUTION_POOL_DEFAULT_MAX_SLOTS, EXECUTION_POOL_HARD_MAX_SLOTS));
  if (configured === undefined || configured === null || String(configured).trim() === '') {
    return safeDefault;
  }
  const parsed = Number(configured);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 1) {
    if (mode === 'fail_closed') {
      throw poolError(
        POOL_ERROR_CODES.POOL_CONFIG_INVALID,
        `Invalid ExecutionPool maxSlots "${String(configured)}" (must be integer 1..${EXECUTION_POOL_HARD_MAX_SLOTS})`,
        { configured },
      );
    }
    warn(`[execution-pool] invalid maxSlots="${String(configured)}"; falling back to ${safeDefault}`);
    return safeDefault;
  }
  if (parsed > EXECUTION_POOL_HARD_MAX_SLOTS) {
    if (mode === 'fail_closed') {
      throw poolError(
        POOL_ERROR_CODES.POOL_CONFIG_EXCEEDS_MAX_SLOTS,
        `Configured ExecutionPool maxSlots=${parsed} exceeds hard ceiling ${EXECUTION_POOL_HARD_MAX_SLOTS}`,
        { configured: parsed, hardMax: EXECUTION_POOL_HARD_MAX_SLOTS },
      );
    }
    warn(`[execution-pool] maxSlots=${parsed} exceeds hard ceiling ${EXECUTION_POOL_HARD_MAX_SLOTS}; clamping to ${EXECUTION_POOL_HARD_MAX_SLOTS}`);
    return EXECUTION_POOL_HARD_MAX_SLOTS;
  }
  return parsed;
}

/** 从环境变量解析 ExecutionPool 槽位上限（默认保守值 <= 16；支持 strict 模式超限 fail-closed）。 */
export function resolveExecutionPoolMaxSlotsFromEnv(env = process.env, options = {}) {
  const strict = String(env?.[DAG_EXECUTION_POOL_STRICT_ENV] ?? '').trim().toLowerCase() === 'true';
  const raw = env?.[DAG_EXECUTION_POOL_MAX_SLOTS_ENV] ?? env?.MAX_CONCURRENT_TASKS;
  return resolveExecutionPoolMaxSlots(raw, {
    mode: options.mode ?? (strict ? 'fail_closed' : 'clamp'),
    defaultSlots: options.defaultSlots ?? EXECUTION_POOL_DEFAULT_MAX_SLOTS,
    warn: options.warn,
  });
}

/**
 * 创建共享 ExecutionPool（DAG + DSH + 短步工具任务共享 <= 16 总槽位 + 加权内存预算）。
 */
export function createExecutionPool({
  maxSlots = EXECUTION_POOL_DEFAULT_MAX_SLOTS,
  mode = 'clamp',
  freeMemoryBytes = () => freemem(),
  enforceMemoryBudget = true,
  maxQueueSize = 0,
  queueTimeoutMs = 5_000,
  warn = (msg) => console.warn(msg),
  onEvent = undefined,
  now = () => Date.now(),
} = {}) {
  const hardLimit = resolveExecutionPoolMaxSlots(maxSlots, { mode, warn });
  const boundedQueueLimit = Math.max(0, Math.min(Number(maxQueueSize) || 0, EXECUTION_POOL_HARD_MAX_SLOTS * 2));
  const active = new Map(); // taskId -> { taskId, kind, acquiredAt, correlationId }
  const waiters = [];
  let peakActive = 0;
  let totalAcquired = 0;
  let totalReleased = 0;
  let rejectedPoolExhausted = 0;
  let rejectedMemoryExhausted = 0;
  let rejectedDuplicate = 0;
  let disposed = false;

  const emit = (event) => {
    if (typeof onEvent === 'function') {
      try {
        onEvent(event);
      } catch {
        // 观测回调异常不影响槽位状态机
      }
    }
  };

  function counts() {
    let dsh = 0;
    let dag = 0;
    for (const entry of active.values()) {
      if (entry.kind === 'dsh') dsh += 1;
      else dag += 1;
    }
    return { dsh, dag, total: active.size };
  }

  function snapshot() {
    const { dsh, dag, total } = counts();
    return Object.freeze({
      pool_slots_active: total,
      pool_slots_max: hardLimit,
      pool_slots_dsh: dsh,
      pool_slots_dag: dag,
      pool_slots_available: Math.max(0, hardLimit - total),
      pool_queue_depth: waiters.length,
      pool_peak_active: peakActive,
      rejected_pool_exhausted: rejectedPoolExhausted,
      rejected_memory_exhausted: rejectedMemoryExhausted,
      rejected_duplicate: rejectedDuplicate,
      total_acquired: totalAcquired,
      total_released: totalReleased,
      disposed,
    });
  }

  function canFitMemory(kind, freeBytesOverride) {
    if (!enforceMemoryBudget) return true;
    const freeBytes = freeBytesOverride !== undefined ? Number(freeBytesOverride) : Number(freeMemoryBytes());
    if (!Number.isFinite(freeBytes)) return true;
    const { dsh, dag } = counts();
    const requiredMb = kind === 'dsh' ? EXECUTION_POOL_DSH_MEMORY_MB : EXECUTION_POOL_DAG_MEMORY_MB;
    const reservedMb = (dsh * EXECUTION_POOL_DSH_MEMORY_MB) + (dag * EXECUTION_POOL_DAG_MEMORY_MB) + requiredMb;
    return (reservedMb * 1024 * 1024) <= freeBytes;
  }

  function makeHandle(taskId, kind, correlationId) {
    let released = false;
    const acquiredAt = now();
    const handle = {
      taskId,
      kind,
      correlationId: correlationId ?? null,
      acquiredAt,
      isReleased: () => released,
      release(outcome = 'RELEASED') {
        if (released) return false;
        released = true;
        if (active.delete(taskId)) {
          totalReleased += 1;
        }
        emit({
          eventType: 'dag.pool.slot_released',
          task_run_id: taskId,
          kind,
          correlation_id: correlationId ?? null,
          outcome,
          duration_ms: Math.max(0, now() - acquiredAt),
          ...snapshot(),
        });
        drainWaiters();
        return true;
      },
    };
    return handle;
  }

  function tryAcquire({ taskId, kind = 'dag', freeBytes = undefined, correlationId = null } = {}) {
    if (disposed) {
      return { acquired: false, code: POOL_ERROR_CODES.POOL_DISPOSED, snapshot: snapshot() };
    }
    const id = typeof taskId === 'string' && taskId.trim() ? taskId.trim() : '';
    if (!id) {
      return { acquired: false, code: POOL_ERROR_CODES.POOL_CONFIG_INVALID, snapshot: snapshot() };
    }
    if (active.has(id)) {
      rejectedDuplicate += 1;
      return { acquired: false, code: POOL_ERROR_CODES.POOL_DUPLICATE_TASK, snapshot: snapshot() };
    }
    const normalizedKind = kind === 'dsh' ? 'dsh' : 'dag';
    if (active.size >= hardLimit) {
      rejectedPoolExhausted += 1;
      const snap = snapshot();
      emit({
        eventType: 'dag.pool.rejected',
        task_run_id: id,
        kind: normalizedKind,
        correlation_id: correlationId,
        reason_code: POOL_ERROR_CODES.POOL_EXHAUSTED,
        ...snap,
      });
      return { acquired: false, code: POOL_ERROR_CODES.POOL_EXHAUSTED, snapshot: snap };
    }
    if (!canFitMemory(normalizedKind, freeBytes)) {
      rejectedMemoryExhausted += 1;
      const snap = snapshot();
      emit({
        eventType: 'dag.pool.rejected',
        task_run_id: id,
        kind: normalizedKind,
        correlation_id: correlationId,
        reason_code: POOL_ERROR_CODES.POOL_MEMORY_EXHAUSTED,
        ...snap,
      });
      return { acquired: false, code: POOL_ERROR_CODES.POOL_MEMORY_EXHAUSTED, snapshot: snap };
    }
    active.set(id, { taskId: id, kind: normalizedKind, acquiredAt: now(), correlationId });
    totalAcquired += 1;
    if (active.size > peakActive) peakActive = active.size;
    const handle = makeHandle(id, normalizedKind, correlationId);
    const snap = snapshot();
    emit({
      eventType: 'dag.pool.slot_acquired',
      task_run_id: id,
      kind: normalizedKind,
      correlation_id: correlationId,
      ...snap,
    });
    return { acquired: true, code: null, handle, snapshot: snap };
  }

  function drainWaiters() {
    while (waiters.length > 0 && active.size < hardLimit && !disposed) {
      const next = waiters.shift();
      if (!next || next.settled) continue;
      const res = tryAcquire(next.request);
      if (res.acquired) {
        next.settled = true;
        if (next.timer) clearTimeout(next.timer);
        if (next.signal && next.onAbort) next.signal.removeEventListener('abort', next.onAbort);
        next.resolve(res);
      } else if (res.code === POOL_ERROR_CODES.POOL_MEMORY_EXHAUSTED) {
        next.settled = true;
        if (next.timer) clearTimeout(next.timer);
        if (next.signal && next.onAbort) next.signal.removeEventListener('abort', next.onAbort);
        next.resolve(res);
      } else {
        // 放回队首等待下一个释放事件
        waiters.unshift(next);
        break;
      }
    }
  }

  function acquireAsync(request = {}) {
    const immediate = tryAcquire(request);
    if (immediate.acquired || immediate.code !== POOL_ERROR_CODES.POOL_EXHAUSTED) {
      return Promise.resolve(immediate);
    }
    if (boundedQueueLimit <= 0 || waiters.length >= boundedQueueLimit) {
      return Promise.resolve(immediate);
    }
    return new Promise((resolveWait) => {
      const waiter = {
        request,
        settled: false,
        timer: null,
        signal: request.signal ?? null,
        onAbort: null,
        resolve: resolveWait,
      };
      const timeout = Number.isFinite(Number(request.queueTimeoutMs ?? queueTimeoutMs))
        ? Math.max(10, Number(request.queueTimeoutMs ?? queueTimeoutMs))
        : 5_000;
      waiter.timer = setTimeout(() => {
        if (waiter.settled) return;
        waiter.settled = true;
        const idx = waiters.indexOf(waiter);
        if (idx !== -1) waiters.splice(idx, 1);
        if (waiter.signal && waiter.onAbort) waiter.signal.removeEventListener('abort', waiter.onAbort);
        resolveWait({ acquired: false, code: POOL_ERROR_CODES.POOL_QUEUE_TIMEOUT, snapshot: snapshot() });
      }, timeout);
      if (waiter.signal) {
        waiter.onAbort = () => {
          if (waiter.settled) return;
          waiter.settled = true;
          clearTimeout(waiter.timer);
          const idx = waiters.indexOf(waiter);
          if (idx !== -1) waiters.splice(idx, 1);
          resolveWait({ acquired: false, code: POOL_ERROR_CODES.POOL_EXHAUSTED, snapshot: snapshot() });
        };
        if (waiter.signal.aborted) {
          waiter.onAbort();
          return;
        }
        waiter.signal.addEventListener('abort', waiter.onAbort, { once: true });
      }
      waiters.push(waiter);
    });
  }

  async function run({ taskId, kind = 'dag', freeBytes = undefined, correlationId = null, signal = null, fn }) {
    if (typeof fn !== 'function') {
      throw poolError(POOL_ERROR_CODES.POOL_CONFIG_INVALID, 'ExecutionPool.run requires fn');
    }
    const res = boundedQueueLimit > 0
      ? await acquireAsync({ taskId, kind, freeBytes, correlationId, signal })
      : tryAcquire({ taskId, kind, freeBytes, correlationId });
    if (!res.acquired) {
      throw poolError(res.code, `ExecutionPool rejected task "${String(taskId)}": ${res.code}`, { snapshot: res.snapshot });
    }
    let outcome = 'SUCCEEDED';
    try {
      return await fn(res.handle, res.snapshot);
    } catch (err) {
      outcome = err?.code ?? 'FAILED';
      throw err;
    } finally {
      res.handle.release(outcome);
    }
  }

  function dispose() {
    disposed = true;
    while (waiters.length > 0) {
      const w = waiters.shift();
      if (!w || w.settled) continue;
      w.settled = true;
      if (w.timer) clearTimeout(w.timer);
      if (w.signal && w.onAbort) w.signal.removeEventListener('abort', w.onAbort);
      w.resolve({ acquired: false, code: POOL_ERROR_CODES.POOL_DISPOSED, snapshot: snapshot() });
    }
  }

  return {
    maxSlots: () => hardLimit,
    has: (taskId) => active.has(taskId),
    size: () => active.size,
    tryAcquire,
    acquireAsync,
    run,
    snapshot,
    dispose,
  };
}
