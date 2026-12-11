/**
 * EAAGP-003 S7：共享 UI 状态契约投影（S-05 / G-12）。
 *
 * 设计依据：`ui-preview.md`、`architecture-design-package.md` §7、`implementation-slices.md` §9 S7
 * （六个治理工作区与业务页共享 `DecisionView／ApprovalState／ExecutionState／LeaseState／AuditExportState`）。
 *
 * 背景：`console/src` 不在本次边界内（S7 的 React 共享组件属后续 UI 卡），因此本模块交付**后端投影**：
 * 后端以同一份判定生成稳定的 view 字段，UI 只做展示，不再各自实现一套状态词表。口径：
 *   - 只出现 safe reason code 与 requestId，不携带 raw 正文、nonce、签名或 secret；
 *   - UNKNOWN／CONSUME_PENDING／PENDING_ANCHOR 都不得投影为成功；
 *   - 拒绝、UNKNOWN、quarantine 的「对账／重试／新轮次」动作显式给出，不靠页面自行猜测；
 *   - 租约 R3 永不离线（offlineAllowed=false），即使 UI 误传也不放行。
 */

export type ViewTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'unknown';

export interface SharedStateView {
  /** 机器可读状态（与契约枚举同名，UI 不翻译语义）。 */
  status: string;
  /** 展示用短标签（中文，便于与既有 Console 一致）。 */
  label: string;
  tone: ViewTone;
  /** 终态：不可再变化（需要新对象／新轮次）。 */
  terminal: boolean;
  /** 是否必须提供「对账」主按钮。 */
  reconcileRequired: boolean;
  /** 是否允许主操作按钮（如重试／下载／执行）。 */
  actionable: boolean;
}

export interface DecisionView extends SharedStateView {
  effect: 'PERMIT' | 'DENY';
  reasonCode: string;
  requestId: string | null;
  cacheHit: boolean;
  needsApproval: boolean;
  /** 列表 scope 是否被下推（UI 不显示「全部可见」）。 */
  rawHidden: boolean;
}

export function decisionView(input: {
  effect: 'PERMIT' | 'DENY';
  reasonCode?: string;
  requestId?: string | null;
  cacheHit?: boolean;
  approvalsRequired?: boolean;
  rawAllowed?: boolean;
}): DecisionView {
  const reasonCode = input.reasonCode ?? (input.effect === 'PERMIT' ? 'EXPLICIT_ALLOW' : 'NO_MATCHING_POLICY');
  if (input.effect === 'DENY') {
    return {
      effect: 'DENY', status: 'DENY', label: '已拒绝', tone: 'danger', terminal: true, reconcileRequired: false,
      actionable: false, reasonCode, requestId: input.requestId ?? null, cacheHit: false, needsApproval: false, rawHidden: true,
    };
  }
  if (input.approvalsRequired === true) {
    return {
      effect: 'PERMIT', status: 'PERMIT_APPROVAL_REQUIRED', label: '需审批后执行', tone: 'warning', terminal: false,
      reconcileRequired: false, actionable: false, reasonCode, requestId: input.requestId ?? null,
      cacheHit: input.cacheHit === true, needsApproval: true, rawHidden: input.rawAllowed !== true,
    };
  }
  return {
    effect: 'PERMIT', status: 'PERMIT', label: '允许', tone: 'success', terminal: false, reconcileRequired: false,
    actionable: true, reasonCode, requestId: input.requestId ?? null, cacheHit: input.cacheHit === true,
    needsApproval: false, rawHidden: input.rawAllowed !== true,
  };
}

export interface ApprovalStateView extends SharedStateView {
  needsNewRound: boolean;
  canDecide: boolean;
  canWithdraw: boolean;
  /** 只有业务回执核实后才是 true；CONSUME_PENDING 必须为 false。 */
  consumed: boolean;
}

const APPROVAL_LABELS: Readonly<Record<string, { label: string; tone: ViewTone; terminal: boolean; needsNewRound: boolean; canDecide: boolean; canWithdraw: boolean }>> = Object.freeze({
  PENDING: { label: '待审批', tone: 'warning', terminal: false, needsNewRound: false, canDecide: true, canWithdraw: true },
  APPROVED: { label: '已批准', tone: 'success', terminal: false, needsNewRound: false, canDecide: false, canWithdraw: false },
  CONSUMED: { label: '已消费', tone: 'success', terminal: true, needsNewRound: false, canDecide: false, canWithdraw: false },
  CONSUME_PENDING: { label: '等待业务回执', tone: 'warning', terminal: false, needsNewRound: false, canDecide: false, canWithdraw: false },
  REJECTED: { label: '已拒绝', tone: 'danger', terminal: true, needsNewRound: true, canDecide: false, canWithdraw: false },
  EXPIRED: { label: '已过期', tone: 'danger', terminal: true, needsNewRound: true, canDecide: false, canWithdraw: false },
  REVOKED: { label: '已撤回', tone: 'danger', terminal: true, needsNewRound: true, canDecide: false, canWithdraw: false },
  STALE: { label: '已失效（需新轮次）', tone: 'warning', terminal: true, needsNewRound: true, canDecide: false, canWithdraw: false },
  SUPERSEDED: { label: '已被新请求取代', tone: 'neutral', terminal: true, needsNewRound: true, canDecide: false, canWithdraw: false },
  INVALIDATED: { label: '已失效（需新轮次）', tone: 'warning', terminal: true, needsNewRound: true, canDecide: false, canWithdraw: false },
  WITHDRAWN: { label: '已撤回', tone: 'danger', terminal: true, needsNewRound: true, canDecide: false, canWithdraw: false },
  UNKNOWN: { label: '状态未知（隔离）', tone: 'unknown', terminal: true, needsNewRound: false, canDecide: false, canWithdraw: false },
});

export function approvalStateView(input: {
  status: string;
  execution?: { state: string; reconciliationState?: string; businessReceiptDigest?: string | null } | null;
}): ApprovalStateView {
  const status = String(input.status ?? 'UNKNOWN');
  const mapped = APPROVAL_LABELS[status] ?? { label: '状态未知', tone: 'unknown' as ViewTone, terminal: true, needsNewRound: false, canDecide: false, canWithdraw: false };
  if (status === 'CONSUMED' && input.execution) {
    const verified = input.execution.state === 'SUCCEEDED'
      && input.execution.reconciliationState === 'RECONCILED_SUCCEEDED'
      && Boolean(input.execution.businessReceiptDigest);
    return {
      status: verified ? 'CONSUMED' : 'CONSUME_PENDING',
      label: verified ? '已消费（回执已核实）' : '等待业务回执',
      tone: verified ? 'success' : 'warning',
      terminal: verified,
      reconcileRequired: !verified && input.execution.state === 'UNKNOWN',
      actionable: false,
      needsNewRound: false, canDecide: false, canWithdraw: false, consumed: verified,
    };
  }
  if (status === 'CONSUMED') {
    // Request 已消费但没有任何 Execution：绝不能显示「审批已消费成功」。
    return {
      status: 'CONSUME_PENDING', label: '等待业务回执', tone: 'warning', terminal: false, reconcileRequired: false,
      actionable: false, needsNewRound: false, canDecide: false, canWithdraw: false, consumed: false,
    };
  }
  return {
    status,
    label: mapped.label,
    tone: mapped.tone,
    terminal: mapped.terminal,
    reconcileRequired: status === 'UNKNOWN',
    actionable: mapped.canDecide || mapped.canWithdraw,
    needsNewRound: mapped.needsNewRound,
    canDecide: mapped.canDecide,
    canWithdraw: mapped.canWithdraw,
    consumed: false,
  };
}

export interface ExecutionStateView extends SharedStateView {
  /** 只有「SUCCEEDED + 明确 receipt」才允许展示成功。 */
  showSuccess: boolean;
}

const EXECUTION_LABELS: Readonly<Record<string, { label: string; tone: ViewTone; terminal: boolean }>> = Object.freeze({
  ACCEPTED: { label: '已受理', tone: 'info', terminal: false },
  RUNNING: { label: '执行中', tone: 'info', terminal: false },
  SUCCEEDED: { label: '成功', tone: 'success', terminal: true },
  FAILED: { label: '失败', tone: 'danger', terminal: true },
  UNKNOWN: { label: '结果未知（待对账）', tone: 'unknown', terminal: false },
});

export function executionStateView(input: {
  state: string;
  reconciliationState?: string;
  businessReceiptDigest?: string | null;
}): ExecutionStateView {
  const state = String(input.state ?? 'UNKNOWN');
  const mapped = EXECUTION_LABELS[state] ?? { label: '结果未知（待对账）', tone: 'unknown' as ViewTone, terminal: false };
  if (state === 'UNKNOWN') {
    return {
      status: 'UNKNOWN', label: mapped.label, tone: 'unknown', terminal: false, reconcileRequired: true,
      actionable: false, showSuccess: false,
    };
  }
  if (state === 'SUCCEEDED') {
    const verified = Boolean(input.businessReceiptDigest);
    return {
      status: state,
      label: verified ? '成功（回执已核实）' : '等待业务回执',
      tone: verified ? 'success' : 'warning',
      terminal: verified,
      reconcileRequired: !verified,
      actionable: false,
      showSuccess: verified,
    };
  }
  return {
    status: state,
    label: mapped.label,
    tone: mapped.tone,
    terminal: mapped.terminal,
    reconcileRequired: state === 'FAILED' && input.reconciliationState === 'PENDING',
    actionable: state === 'FAILED',
    showSuccess: false,
  };
}

export interface LeaseStateView extends SharedStateView {
  /** R3 永不离线；非 active 租约也不允许离线执行。 */
  offlineAllowed: boolean;
  remainingMs: number;
}

export function leaseStateView(input: {
  leaseVersion?: string;
  risk?: 'R0' | 'R1' | 'R2' | 'R3';
  issuedAt?: string;
  expiresAt?: string;
  notBefore?: string;
  revoked?: boolean;
  quarantineReason?: string | null;
  now?: Date;
}): LeaseStateView {
  const now = (input.now ?? new Date()).getTime();
  const base = { offlineAllowed: false, remainingMs: 0 };
  if (input.quarantineReason) {
    return { ...base, status: 'QUARANTINED', label: `已隔离：${input.quarantineReason}`, tone: 'danger', terminal: true, reconcileRequired: true, actionable: false };
  }
  if (input.risk === 'R3') {
    return { ...base, status: 'R3_OFFLINE_FORBIDDEN', label: 'R3 不支持离线', tone: 'danger', terminal: true, reconcileRequired: false, actionable: false };
  }
  if (input.revoked) {
    return { ...base, status: 'REVOKED', label: '已撤销', tone: 'danger', terminal: true, reconcileRequired: false, actionable: false };
  }
  if (input.leaseVersion && input.leaseVersion !== 'lease-v2') {
    return { ...base, status: 'LEASE_V1_HISTORY', label: '历史租约（只读）', tone: 'neutral', terminal: true, reconcileRequired: false, actionable: false };
  }
  const notBefore = input.notBefore ? Date.parse(input.notBefore) : null;
  const expiresAt = input.expiresAt ? Date.parse(input.expiresAt) : null;
  if (expiresAt !== null && expiresAt <= now) {
    return { ...base, status: 'EXPIRED', label: '已过期', tone: 'danger', terminal: true, reconcileRequired: false, actionable: false };
  }
  if (notBefore !== null && notBefore > now + 5_000) {
    return { ...base, status: 'NOT_YET_VALID', label: '尚未生效', tone: 'warning', terminal: false, reconcileRequired: false, actionable: false };
  }
  const remainingMs = expiresAt === null ? 0 : Math.max(0, expiresAt - now);
  return {
    status: 'ACTIVE', label: '有效', tone: 'success', terminal: false, reconcileRequired: false, actionable: true,
    offlineAllowed: true, remainingMs,
  };
}

export interface AuditExportStateView extends SharedStateView {
  downloadable: boolean;
  verified: boolean;
}

const EXPORT_LABELS: Readonly<Record<string, { label: string; tone: ViewTone; terminal: boolean }>> = Object.freeze({
  REQUESTED: { label: '已申请', tone: 'info', terminal: false },
  AUTHORIZED: { label: '已授权', tone: 'info', terminal: false },
  GENERATING: { label: '生成中', tone: 'info', terminal: false },
  READY: { label: '可下载', tone: 'success', terminal: false },
  DOWNLOADED: { label: '已下载', tone: 'success', terminal: true },
  DELIVERED: { label: '已投递', tone: 'success', terminal: true },
  DENIED: { label: '已拒绝', tone: 'danger', terminal: true },
  EXPIRED: { label: '已过期', tone: 'danger', terminal: true },
  REVOKED: { label: '已撤权', tone: 'danger', terminal: true },
  FAILED: { label: '生成失败', tone: 'danger', terminal: true },
});

export function auditExportStateView(input: {
  status: string;
  verificationState?: string;
  externalAnchorRef?: string | null;
  includesRaw?: boolean;
  expiresAt?: string;
  now?: Date;
}): AuditExportStateView {
  const status = String(input.status ?? 'FAILED');
  const mapped = EXPORT_LABELS[status] ?? { label: '状态未知', tone: 'unknown' as ViewTone, terminal: true };
  const expired = input.expiresAt ? Date.parse(input.expiresAt) <= (input.now ?? new Date()).getTime() : false;
  const effectiveStatus = expired && ['REQUESTED', 'AUTHORIZED', 'GENERATING', 'READY', 'DOWNLOADED'].includes(status) ? 'EXPIRED' : status;
  const effective = EXPORT_LABELS[effectiveStatus] ?? mapped;
  // 缺锚点（PENDING 或没有 externalAnchorRef）不得显示 VERIFIED。
  const verified = effectiveStatus === 'DELIVERED'
    && input.verificationState === 'VERIFIED'
    && Boolean(input.externalAnchorRef);
  return {
    status: effectiveStatus,
    label: effective.label + (input.includesRaw ? '（含原文）' : ''),
    tone: effective.tone,
    terminal: effective.terminal,
    reconcileRequired: false,
    actionable: effectiveStatus === 'READY' && !expired,
    downloadable: effectiveStatus === 'READY' && !expired,
    verified,
  };
}
