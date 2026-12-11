/**
 * TC-RUN-03：TaskRun 状态机（C3 8 态接入）
 *
 * 一期保留历史状态（PENDING/DISPATCHING/RESUMING/CANCEL_REQUESTED/CANCELLED/ARCHIVED）以兼容
 * 既有节点协议与历史数据，同时按 C3 增加复核与终止链状态：
 *   RUNNING / AWAITING_REVIEW / TERMINATION_REQUESTED / TERMINATING /
 *   TERMINATED / TERMINATED_UNCERTAIN / COMPLETED / FAILED
 *
 * 硬规则（见 .tasks/review/EAAGP-004-v2/architect/contract-rework/final-round）：
 * - `AWAITING_REVIEW → TERMINATED` 直达边**仅**用于复核结论本身
 *   （REVIEW_REJECTED / REVIEW_EXPIRED_NOT_EFFECTIVE / OUTPUT_DELIVERY_DENIED）。
 * - 一切外部终止事件（订阅 STOPPED/EXPIRED/撤销、Grant/租户撤销、资源安全失败）必须经
 *   `AWAITING_REVIEW → TERMINATION_REQUESTED → TERMINATING → TERMINATED*`（C-1 / D3）。
 * - **无** `TERMINATED_PARTIAL` 状态；partial 是 `termination.partial` 标记（C3）。
 * - **无** TaskRun `EXPIRED` 状态；闸门到期只改 ReviewGate/ReviewTask。
 * - 复核期间**不占**执行槽位（H-1=A，方案 A）。
 */

/** 目标状态 → 允许的来源状态（与 fleet-v1 既有语义一致，只做加法）。 */
export const TASKRUN_TRANSITIONS: Record<string, readonly string[]> = {
  DISPATCHING: ['PENDING'],
  RUNNING: ['DISPATCHING', 'RESUMING', 'AWAITING_REVIEW'],
  RESUMING: [],
  // 结果投递闸门：执行完成、结果未投递时进入挂起
  AWAITING_REVIEW: ['RUNNING'],
  COMPLETED: ['RUNNING'],
  FAILED: ['RUNNING'],
  CANCEL_REQUESTED: ['RUNNING'],
  CANCELLED: ['CANCEL_REQUESTED'],
  // 终止链（C3 / D3）
  TERMINATION_REQUESTED: ['RUNNING', 'AWAITING_REVIEW', 'DISPATCHING'],
  TERMINATING: ['TERMINATION_REQUESTED'],
  TERMINATED: ['TERMINATING', 'AWAITING_REVIEW'],
  TERMINATED_UNCERTAIN: ['TERMINATING'],
  ARCHIVED: ['COMPLETED', 'FAILED', 'CANCELLED', 'TERMINATED', 'TERMINATED_UNCERTAIN'],
};

/** C3 的 8 个权威运行态（历史状态单独保留，不计入 8 态契约）。 */
export const TASKRUN_C3_STATES = [
  'RUNNING', 'AWAITING_REVIEW', 'TERMINATION_REQUESTED', 'TERMINATING',
  'TERMINATED', 'TERMINATED_UNCERTAIN', 'COMPLETED', 'FAILED',
] as const;

/** 占用执行槽位的状态；`AWAITING_REVIEW` 明确不在其中（H-1=A）。
 *  PENDING 只是已建 TaskRun、尚未派发（派发入口做容量判定），不占执行槽位。 */
export const SLOT_OCCUPYING_STATUSES = [
  'DISPATCHING', 'RUNNING', 'RESUMING', 'CANCEL_REQUESTED',
  'TERMINATION_REQUESTED', 'TERMINATING',
] as const;

/** `AWAITING_REVIEW → TERMINATED` 直达边允许的原因（只允许复核结论本身）。 */
export const REVIEW_DIRECT_TERMINATION_REASONS = [
  'REVIEW_REJECTED', 'REVIEW_EXPIRED_NOT_EFFECTIVE', 'OUTPUT_DELIVERY_DENIED',
] as const;

/** 人工终止只允许 MANUAL / SAFETY_POLICY（D2）；系统原因不得由人选择。 */
export const HUMAN_TERMINATION_REASONS = ['MANUAL', 'SAFETY_POLICY'] as const;

/** 系统写入的终止原因（P3 §3 reason 枚举）。 */
export const SYSTEM_TERMINATION_REASONS = [
  'GRANT_REVOKED', 'GRANT_EXPIRED', 'SUBSCRIPTION_STOPPED', 'SUBSCRIPTION_EXPIRED',
  'TENANT_DISABLED', 'RESOURCE_SECURITY_FAILURE', 'ATTESTATION_SECURITY_FAILURE',
  'ATTESTATION_EXPIRED_TIMELINESS', 'LEASE_EXPIRED', 'TIMEOUT', 'QUOTA_EXCEEDED',
  'REVIEW_REJECTED', 'REVIEW_EXPIRED_NOT_EFFECTIVE', 'OUTPUT_DELIVERY_DENIED',
] as const;

export type TaskRunState = keyof typeof TASKRUN_TRANSITIONS;

export function canTransition(from: string, to: string): boolean {
  return (TASKRUN_TRANSITIONS[to] ?? []).includes(from);
}

/** 非法流转抛 409 RUN_INVALID_TRANSITION。 */
export function assertTaskRunTransition(from: string, to: string): void {
  if (!canTransition(from, to)) {
    throw {
      status: 409,
      code: 'RUN_INVALID_TRANSITION',
      message: `cannot transition TaskRun to ${to} from ${from}`,
    };
  }
}

/**
 * TC-P1-CLOSE-RUN-01（OQ-52 Q4，Manager 裁定第 4(b) 项）：只允许系统离线 sweep 使用的边。
 * 不并入 TASKRUN_TRANSITIONS：人工入口（requestTermination）与节点回调（fleet-v1 transitionTaskRun）
 * 仍按 TASKRUN_TRANSITIONS 校验，因而走不了这些边；只有 task-run-offline-sweep.ts 调用
 * assertSystemSweepTransition。
 */
export const SYSTEM_SWEEP_ONLY_TRANSITIONS: Record<string, readonly string[]> = {
  TERMINATION_REQUESTED: ['CANCEL_REQUESTED'],
};

/** 系统 sweep 可走的边 = 通用边 + sweep 专用边。 */
export function canSystemSweepTransition(from: string, to: string): boolean {
  return canTransition(from, to) || (SYSTEM_SWEEP_ONLY_TRANSITIONS[to] ?? []).includes(from);
}

/** 仅供系统离线 sweep 使用；非法流转同样抛 409 RUN_INVALID_TRANSITION。 */
export function assertSystemSweepTransition(from: string, to: string): void {
  if (!canSystemSweepTransition(from, to)) {
    throw {
      status: 409,
      code: 'RUN_INVALID_TRANSITION',
      message: `system sweep cannot transition TaskRun to ${to} from ${from}`,
    };
  }
}

export function occupiesExecutionSlot(status: string): boolean {
  return (SLOT_OCCUPYING_STATUSES as readonly string[]).includes(status);
}

export function isHumanTerminationReason(reason: string): boolean {
  return (HUMAN_TERMINATION_REASONS as readonly string[]).includes(reason);
}

export function isSystemTerminationReason(reason: string): boolean {
  return (SYSTEM_TERMINATION_REASONS as readonly string[]).includes(reason);
}

export function isReviewDirectTerminationReason(reason: string): boolean {
  return (REVIEW_DIRECT_TERMINATION_REASONS as readonly string[]).includes(reason);
}
