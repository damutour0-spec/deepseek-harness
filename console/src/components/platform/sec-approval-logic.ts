// SEC 审批（四眼 / 双票）前端纯逻辑：类型、进度派生、审批资格、确认事实、错误码指引、请求构造。
// 不含 JSX，页面与单测共用同一份判定，避免“页面上看到的资格”和“测试断言的资格”两套实现。
//
// 边界（重要）：
//   - 这里的一切判定都是**只收窄**：`canDecideNow()` 只有在后端 `capabilities.canDecide === true`
//     且前端没有再发现阻塞项时才为 true。前端永远不会把后端拒绝的审批标成“可投”。
//   - SoD、nonce 一次性、payloadHash、四眼人数全部由治理面裁决（governance/src/sec-approvals.ts）；
//     前端只负责把后端事实与错误码翻译成人能读的指引，不做授权判断的替代品。
//   - 这里不生成、不缓存、不落盘任何凭据：nonce 只在一次 decide 请求里以局部变量传递。

import { formatDateTime, shortDigest } from './market-utils'

/** 四眼（双票）最小不同审批人数，与后端 SEC_APPROVAL_FOUR_EYES_COUNT 同值。 */
export const FOUR_EYES_MIN_APPROVERS = 2
/** 还差一票时后端返回的进度码（detail.pendingCode / decision pendingCode）。 */
export const SECOND_APPROVER_PENDING_CODE = 'APPROVAL_SECOND_APPROVER_REQUIRED'
/** REJECT 理由最短长度，与后端 SEC_APPROVAL_REJECT_REASON_MIN 同值。 */
export const REJECT_REASON_MIN = 4
/**
 * 列表页大小。后端 `SEC_APPROVAL_LIST_MAX_LIMIT = 200`（默认 50）；这里取 100，
 * 超过 100 条的审批靠 `nextCursor`「加载更多」翻页（后端没有 offset 参数）。
 */
export const APPROVAL_LIST_PAGE_SIZE = 100
/** 后端 limit 合法区间：1..SEC_APPROVAL_LIST_MAX_LIMIT。 */
export const APPROVAL_LIST_MAX_LIMIT = 200

/** 与后端 APPROVAL_KIND 中已注册（可决策）的三类。 */
export const SEC_APPROVAL_KIND_FILTERS = [
  { value: 'ALL', label: '全部类型' },
  { value: 'market-listing-review', label: 'market-listing-review（Listing 发布）' },
  { value: 'market-agent-grant', label: 'market-agent-grant（UsageGrant）' },
] as const

/** 与后端 APPROVAL_STATUS 目标词表一致的筛选项；默认只看 PENDING。 */
export const SEC_APPROVAL_STATUS_FILTERS = [
  { value: 'PENDING', label: 'PENDING（待决）' },
  { value: 'APPROVED', label: 'APPROVED' },
  { value: 'REJECTED', label: 'REJECTED' },
  { value: 'EXPIRED', label: 'EXPIRED' },
  { value: 'STALE', label: 'STALE' },
  { value: 'REVOKED', label: 'REVOKED' },
  { value: 'ALL', label: '全部状态' },
] as const

export type ApprovalRequester = {
  principalId?: string | null
  displayName?: string | null
  orgPositionIds?: string[]
}

export type ApprovalSummary = {
  approvalId: string
  tenantId: string
  kind: string
  subjectType: string | null
  subjectRef: string | null
  status: string
  activationState: string
  requester: ApprovalRequester
  payloadHashExpected: string | null
  requiredApproverCount: number
  approvalsReceived: number
  approvalsRemaining: number
  policyVersion: string | null
  expiresAt: string | null
  createdAt: string | null
  decidedAt: string | null
}

export type ApprovalDecisionRow = {
  decisionId: string
  approverId: string
  decision: string
  reason: string | null
  decidedAt: string | null
}

export type ApprovalDetail = ApprovalSummary & {
  payload: unknown
  payloadHashCurrent: string | null
  payloadHashResult: 'MATCH' | 'MISMATCH' | 'UNKNOWN'
  invalidReason: string | null
  decisions: ApprovalDecisionRow[]
  distinctApproverCount: number
  secondApproverRequired: boolean
  pendingCode?: string
  capabilities: { canDecide: boolean; canWithdraw: boolean; requiresNonce: boolean }
}

/** decide 的 200 响应（governance/src/sec-approvals.ts decisionResponse）。 */
export type DecisionResult = {
  approvalId: string
  status: string
  decision: string
  decidedAt: string | null
  activationState: string
  approvalsReceived: number
  requiredApproverCount: number
  approvalsRemaining: number
  distinctApprovers: number
  secondApproverRequired: boolean
  pendingCode?: string
  idempotentReplay?: boolean
}

/** 审批人身份（/auth/me）；只读展示，不参与授权判定。 */
export type SessionIdentity = {
  userId?: string | null
  roles?: string[]
  tenantIds?: string[]
  defaultTenantId?: string | null
}

export type Progress = {
  required: number
  received: number
  distinct: number
  remaining: number
  /** 第一票之后仍缺一票：true（仅 required>=2 且 PENDING 时才可能为 true）。 */
  secondApproverRequired: boolean
  pendingCode: string | null
  /** `1/2` 形式的进度标签。 */
  label: string
  /** `1/2` 形式的“不同主体数”标签（四眼以它为准，不以自增计数为准）。 */
  distinctLabel: string
}

const count = (value: unknown): number => {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0
}

/** 主体归一比较：与后端 samePrincipal 同口径（trim + 小写）。 */
export const principalKey = (value: string | null | undefined): string | null => {
  if (typeof value !== 'string') return null
  const normalized = value.trim().toLowerCase()
  return normalized || null
}

export const samePrincipal = (left: string | null | undefined, right: string | null | undefined): boolean => {
  const a = principalKey(left)
  const b = principalKey(right)
  return a !== null && b !== null && a === b
}

/**
 * 进度派生（detail 与 list 行通用）。
 * 不同主体数以 detail.distinctApproverCount 为准；list 行没有该字段时回落为 received（仅展示，不做判定）。
 */
export function approvalProgress(approval: ApprovalSummary | ApprovalDetail): Progress {
  const required = count(approval.requiredApproverCount)
  const received = count(approval.approvalsReceived)
  const detail = approval as Partial<ApprovalDetail>
  const distinct = typeof detail.distinctApproverCount === 'number' ? count(detail.distinctApproverCount) : received
  const remaining = Math.max(required - received, 0)
  const secondApproverRequired = approval.status === 'PENDING' && required >= FOUR_EYES_MIN_APPROVERS && remaining > 0
  const pendingCode = detail.pendingCode
    ?? (secondApproverRequired ? SECOND_APPROVER_PENDING_CODE : null)
  return {
    required,
    received,
    distinct,
    remaining,
    secondApproverRequired,
    pendingCode,
    label: `${received}/${required}`,
    distinctLabel: `${distinct}/${required}`,
  }
}

export type ApprovalBlocker = { code: string; message: string }

/**
 * 前端可先行展示的阻塞项（只收窄）。
 * 来源全部是后端 detail 的事实字段，不引入前端自创规则；后端仍是最终裁决方。
 */
export function approvalBlockers(approval: ApprovalDetail, actorId: string | null | undefined): ApprovalBlocker[] {
  const blockers: ApprovalBlocker[] = []
  const progress = approvalProgress(approval)
  if (approval.status !== 'PENDING') {
    blockers.push({ code: 'APPROVAL_NOT_PENDING', message: `审批状态为 ${approval.status}，不在 PENDING，不能再投票` })
  }
  if (approval.payloadHashResult !== 'MATCH') {
    blockers.push({ code: 'APPROVAL_PAYLOAD_MISMATCH', message: `payloadHash 校验为 ${approval.payloadHashResult}：存储内容与 payloadHash 不一致，后端会拒绝决策` })
  }
  const actor = principalKey(actorId)
  if (samePrincipal(approval.requester?.principalId, actor)) {
    blockers.push({ code: 'APPROVAL_SOD_VIOLATION', message: '你是本审批的申请人：职责分离（SoD）禁止自批，需由另一位审批人投票（admin 同样受限）' })
  }
  const mine = (approval.decisions ?? []).find((decision) => samePrincipal(decision.approverId, actor))
  if (mine) {
    if (progress.required >= FOUR_EYES_MIN_APPROVERS && mine.decision === 'APPROVE') {
      blockers.push({ code: SECOND_APPROVER_PENDING_CODE, message: '你已投过 APPROVE：四眼要求第二票来自不同真实主体，需另一位审批人投票' })
    } else {
      blockers.push({ code: 'APPROVAL_ALREADY_DECIDED', message: `你已投过 ${mine.decision}，同一主体不能重复决策` })
    }
  }
  if (!approval.capabilities?.canDecide && blockers.length === 0) {
    blockers.push({ code: 'AUTHZ_DENIED', message: '后端判定当前身份不具备该类型的审批资格（缺少审批角色或 sec.approval.decide 权限）' })
  }
  return blockers
}

export type ApprovalEligibility = {
  actorId: string | null
  /** 后端 detail.capabilities.canDecide（权威）。 */
  backendCanDecide: boolean
  /** 前端最终是否放开投票入口：后端 true 且前端无阻塞项。只会更严格。 */
  canDecide: boolean
  requiresNonce: boolean
  blockers: ApprovalBlocker[]
}

export function approvalEligibility(approval: ApprovalDetail, actorId: string | null | undefined): ApprovalEligibility {
  const blockers = approvalBlockers(approval, actorId)
  const backendCanDecide = approval.capabilities?.canDecide === true
  return {
    actorId: principalKey(actorId),
    backendCanDecide,
    canDecide: backendCanDecide && blockers.length === 0,
    requiresNonce: approval.capabilities?.requiresNonce !== false,
    blockers,
  }
}

// ============================ 撤回（withdraw；后端开关默认关） ============================

/** withdraw 的 200 响应（governance/src/sec-approvals.ts withdrawApproval）。 */
export type WithdrawResult = {
  approvalId: string
  status: string
  idempotentReplay?: boolean
  withdrawnBy?: string | null
  onBehalfOf?: string | null
  withdrawMode?: 'SELF' | 'DELEGATED' | string | null
}

export type WithdrawEligibility = {
  /** 后端 detail.capabilities.canWithdraw（权威；开关关闭/非 PENDING/身份不符时为 false）。 */
  backendCanWithdraw: boolean
  /** 前端最终是否放开撤回入口：后端 true 且状态 PENDING。只会更严格。 */
  canWithdraw: boolean
  status: string
  /** 入口禁用原因（canWithdraw=true 时为 null）。 */
  blocker: ApprovalBlocker | null
}

/**
 * 撤回资格（只收窄）。
 * 注意：`capabilities.canWithdraw` 由治理面计算，`SEC_APPROVAL_WITHDRAW_ENABLED` 默认关时恒为 false；
 * 前端无法（也不应该）从别的字段推断开关后自行放行——这里只认后端的 false。
 */
export function withdrawEligibility(approval: ApprovalDetail): WithdrawEligibility {
  const backendCanWithdraw = approval.capabilities?.canWithdraw === true
  if (approval.status !== 'PENDING') {
    return {
      backendCanWithdraw,
      canWithdraw: false,
      status: approval.status,
      blocker: { code: 'APPROVAL_NOT_PENDING', message: `审批状态为 ${approval.status}，只有 PENDING 审批可以撤回` },
    }
  }
  if (!backendCanWithdraw) {
    return {
      backendCanWithdraw,
      canWithdraw: false,
      status: approval.status,
      blocker: {
        code: 'APPROVAL_WITHDRAWAL_DISABLED',
        message: '后端 capabilities.canWithdraw=false：撤回开关（sec.approval.withdraw，默认关）未开启，或当前身份不是申请人 / 同租户 mkt.*.manage 代撤人。本页不发送撤回请求，也不会绕过开关。',
      },
    }
  }
  return { backendCanWithdraw, canWithdraw: true, status: approval.status, blocker: null }
}

/** 撤回二次确认面板要展示的事实（与投票确认分开，避免把“撤回”和“投票”混在一起）。 */
export function withdrawFacts(approval: ApprovalDetail): Array<{ label: string; value: string; mono?: boolean }> {
  const progress = approvalProgress(approval)
  return [
    { label: 'approvalId', value: approval.approvalId, mono: true },
    { label: '类型 / 状态', value: `${approval.kind} · ${approval.status}`, mono: true },
    { label: '审批对象', value: `${approval.subjectType ?? '—'} / ${approval.subjectRef ?? '—'}`, mono: true },
    { label: '申请人', value: `${approval.requester?.principalId ?? '—'}${approval.requester?.displayName ? ` / ${approval.requester.displayName}` : ''}` },
    { label: '进度（已收/需要）', value: `${progress.label} · 不同主体 ${progress.distinctLabel}` },
    { label: '撤回后状态', value: 'REVOKED（终态，写 approval.withdrawn.v1 审计与 outbox）' },
    { label: '审批截止', value: formatDateTime(approval.expiresAt) },
  ]
}

export const withdrawPath = (approvalId: string) => `/api/v1/approvals/${encodeURIComponent(approvalId)}/withdraw`

/**
 * 构造 withdraw 请求体：理由可选（后端 trim 后为空则记 null）。
 * 硬约束：后端 `capabilities.canWithdraw !== true` 时**直接拒绝构造**——即使 UI 状态被误改，
 * 也不会发出绕过开关的请求。
 */
export function withdrawRequestBody(approval: ApprovalDetail, reason?: string): { reason?: string } {
  if (!withdrawEligibility(approval).canWithdraw) {
    throw new Error('后端 capabilities.canWithdraw=false：撤回入口不可用，禁止绕过开关发送撤回请求')
  }
  const trimmed = typeof reason === 'string' ? reason.trim() : ''
  return trimmed ? { reason: trimmed } : {}
}

/** 撤回成功后的展示事实（真实状态以刷新后的 detail 为准）。 */
export function withdrawResultFacts(result: WithdrawResult): Array<{ label: string; value: string }> {
  return [
    { label: 'status', value: result.status },
    { label: 'withdrawnBy', value: result.withdrawnBy ?? '—' },
    { label: 'onBehalfOf', value: result.onBehalfOf ?? '—' },
    { label: 'withdrawMode', value: result.withdrawMode ?? '—' },
    ...(result.idempotentReplay ? [{ label: '幂等重放', value: '是（该审批已处于 REVOKED）' }] : []),
  ]
}

/** 二次确认面板要原样展示的事实（不展示 nonce）。 */
export function confirmFacts(approval: ApprovalDetail): Array<{ label: string; value: string; mono?: boolean }> {
  const progress = approvalProgress(approval)
  return [
    { label: 'approvalId', value: approval.approvalId, mono: true },
    { label: '类型 / 状态', value: `${approval.kind} · ${approval.status}`, mono: true },
    { label: '审批对象', value: `${approval.subjectType ?? '—'} / ${approval.subjectRef ?? '—'}`, mono: true },
    { label: '申请人', value: `${approval.requester?.principalId ?? '—'}${approval.requester?.displayName ? ` / ${approval.requester.displayName}` : ''}` },
    { label: '进度（已收/需要）', value: `${progress.label} · 不同主体 ${progress.distinctLabel}` },
    { label: 'payloadHashExpected', value: approval.payloadHashExpected ?? '—', mono: true },
    { label: '审批截止', value: formatDateTime(approval.expiresAt) },
  ]
}

export type DecideInput = {
  decision: 'APPROVE' | 'REJECT'
  expectedPayloadHash: string
  nonce: string
  reason?: string
}

/**
 * 决策输入校验（在申请 nonce 之前执行）：不合法就不要消耗 nonce、不要打 decide。
 * 只校验“本页能确定的事实”：payloadHashExpected 必须存在、驳回理由长度。
 */
export function validateDecisionInput(
  approval: ApprovalDetail,
  decision: 'APPROVE' | 'REJECT',
  reason?: string,
): void {
  if (!approval.payloadHashExpected) {
    throw new Error('审批缺少 payloadHashExpected：请刷新详情后重试（不接受手填 hash）')
  }
  const trimmedReason = typeof reason === 'string' ? reason.trim() : ''
  if (decision === 'REJECT' && trimmedReason.length < REJECT_REASON_MIN) {
    throw new Error(`驳回必须填写至少 ${REJECT_REASON_MIN} 个字符的理由（写入审计）`)
  }
}

/**
 * 构造 decide 请求体：expectedPayloadHash 只能来自后端 detail.payloadHashExpected，
 * 不接受页面手填（避免把“用户看到的 hash”当成授权凭据）。
 */
export function decideRequestBody(
  approval: ApprovalDetail,
  decision: 'APPROVE' | 'REJECT',
  nonce: string,
  reason?: string,
): DecideInput {
  validateDecisionInput(approval, decision, reason)
  if (typeof nonce !== 'string' || !nonce.trim()) {
    throw new Error('缺少 decision-nonce：必须先向后端申请一次性 nonce')
  }
  const trimmedReason = typeof reason === 'string' ? reason.trim() : ''
  const body: DecideInput = {
    decision,
    expectedPayloadHash: approval.payloadHashExpected as string,
    nonce: nonce.trim(),
  }
  if (trimmedReason) body.reason = trimmedReason
  return body
}

/** 投票成功后的进度事实（展示用；真实状态以刷新后的 detail 为准）。 */
export function decisionResultFacts(result: DecisionResult): Array<{ label: string; value: string }> {
  const required = count(result.requiredApproverCount)
  const received = count(result.approvalsReceived)
  return [
    { label: 'decision / status', value: `${result.decision} → ${result.status}` },
    { label: '进度', value: `${received}/${required}` },
    { label: 'distinctApprovers', value: `${count(result.distinctApprovers)}/${required}` },
    { label: 'activationState', value: result.activationState },
    { label: 'pendingCode', value: result.pendingCode ?? '—' },
    ...(result.idempotentReplay ? [{ label: '幂等重放', value: '是（同一 nonce 的首次结果）' }] : []),
  ]
}

export type ApprovalErrorInfo = {
  code: string
  /** 人类可读标题（含 HTTP 语义）。 */
  title: string
  /** 处置指引：下一步该做什么。 */
  guidance: string
  /** true：需要重新申请 nonce 才能再试（旧 nonce 已失效/被消费）。 */
  retryWithNewNonce: boolean
  /** true：先刷新详情/列表，确认状态是否已被并发改动。 */
  refreshFirst: boolean
  /** true：该错误不是换个人/刷新就能绕过的终态（例如 SoD、已过期）。 */
  terminal: boolean
}

type ErrorTemplate = Omit<ApprovalErrorInfo, 'code'>

const ERROR_TABLE: Readonly<Record<string, ErrorTemplate>> = {
  APPROVAL_SOD_VIOLATION: {
    title: '403 职责分离（SoD）拒绝',
    guidance: '申请人与审批人必须是不同主体：申请人不能投自己提交的审批（admin 也一样）。请由另一位具备该类型审批角色的审批人投票。',
    retryWithNewNonce: false,
    refreshFirst: true,
    terminal: true,
  },
  APPROVAL_SECOND_APPROVER_REQUIRED: {
    title: '409 需要不同的第二审批人',
    guidance: '该主体已投过 APPROVE（或已决策）：四眼要求第二票来自不同真实主体，且本次 nonce 未被消费。请换另一位审批人投票。',
    retryWithNewNonce: false,
    refreshFirst: true,
    terminal: false,
  },
  APPROVAL_NONCE_EXPIRED: {
    title: '409 decision-nonce 已过期',
    guidance: 'nonce 有效期不超过 5 分钟且不晚于审批截止。请重新发起确认（页面会在确认时自动申请新 nonce）后再决定。',
    retryWithNewNonce: true,
    refreshFirst: false,
    terminal: false,
  },
  APPROVAL_NONCE_CONSUMED: {
    title: '409 decision-nonce 已被消费',
    guidance: '同一 nonce 只能成功一次；出现该码通常意味着并发/重复提交。请先刷新进度确认这一票是否已经计入，再由仍需投票的人重新申请 nonce。',
    retryWithNewNonce: true,
    refreshFirst: true,
    terminal: false,
  },
  APPROVAL_NONCE_INVALID: {
    title: '409 decision-nonce 无效',
    guidance: 'nonce 不存在、不属于该审批或不属于当前登录身份。请用当前身份重新申请 nonce（不要复用别人的 nonce）。',
    retryWithNewNonce: true,
    refreshFirst: false,
    terminal: false,
  },
  APPROVAL_PAYLOAD_HASH_REQUIRED: {
    title: '400 缺少 expectedPayloadHash',
    guidance: '决策必须携带后端给出的 payloadHashExpected；请刷新详情，由页面自动带上，不要手填 hash。',
    retryWithNewNonce: true,
    refreshFirst: true,
    terminal: false,
  },
  APPROVAL_PAYLOAD_MISMATCH: {
    title: '409 payloadHash 不匹配',
    guidance: 'expectedPayloadHash 与后端存储的 pending payloadHash 不一致（或被篡改为 STALE）。请刷新详情使用最新 payloadHashExpected，并核实审批内容是否被改动。',
    retryWithNewNonce: true,
    refreshFirst: true,
    terminal: false,
  },
  GRANT_APPROVAL_PAYLOAD_MISMATCH: {
    title: '409 Grant payloadHash 不匹配',
    guidance: 'Grant 类审批的 payloadHash 与待激活 Grant 不一致。请刷新审批与 Grant 详情，确认两边 digest 相同后重试。',
    retryWithNewNonce: true,
    refreshFirst: true,
    terminal: false,
  },
  APPROVAL_NOT_PENDING: {
    title: '409 审批已不在 PENDING',
    guidance: '该审批已被其他决策/过期/撤回改变状态，不能再投票。请刷新查看最新状态与决策记录。',
    retryWithNewNonce: false,
    refreshFirst: true,
    terminal: true,
  },
  APPROVAL_EXPIRED: {
    title: '409 审批已过期',
    guidance: '审批超过 expiresAt 已置 EXPIRED，需要申请人重新发起审批。',
    retryWithNewNonce: false,
    refreshFirst: true,
    terminal: true,
  },
  APPROVAL_ALREADY_DECIDED: {
    title: '409 该主体已决策',
    guidance: '同一主体对同一审批只能决策一次。请换另一位审批人。',
    retryWithNewNonce: false,
    refreshFirst: true,
    terminal: true,
  },
  APPROVAL_WITHDRAWAL_DISABLED: {
    title: '409 撤回入口未开启',
    guidance: '后端开关 sec.approval.withdraw（SEC_APPROVAL_WITHDRAW_ENABLED）默认关闭：关闭时 withdraw 直接拒绝，任何页面都不能绕过。请由窗口负责人按受控流程开窗，或由申请人重新发起审批。',
    retryWithNewNonce: false,
    refreshFirst: true,
    terminal: true,
  },
  APPROVAL_DECISION_INVALID: {
    title: '400 决策请求不合法',
    guidance: 'decision 只能是 APPROVE/REJECT；REJECT 的理由至少 4 个字符（与后端 SEC_APPROVAL_REJECT_REASON_MIN 同值）。该错误发生在写库前，nonce 未被消费；补正后可重新确认。',
    retryWithNewNonce: false,
    refreshFirst: false,
    terminal: false,
  },
  APPROVAL_NONCE_REQUIRED: {
    title: '400 缺少 decision-nonce',
    guidance: 'decide 必须携带 decision-nonce。请重新发起确认，由页面自动申请新 nonce（不要手填、不要复用）。',
    retryWithNewNonce: true,
    refreshFirst: false,
    terminal: false,
  },
  APPROVAL_QUERY_INVALID: {
    title: '400 列表查询参数不合法',
    guidance: 'status/kind 词表大小写敏感，limit 必须是 1..200 的整数，cursor 必须原样回传后端游标（不要手造）。请调整筛选后重试。',
    retryWithNewNonce: false,
    refreshFirst: false,
    terminal: false,
  },
  AUTHZ_DENIED: {
    title: '403 缺少审批资格',
    guidance: '当前身份没有该审批类型的审批角色或 sec.approval.decide 权限。请补齐角色（由管理员操作），不要绕过。',
    retryWithNewNonce: false,
    refreshFirst: false,
    terminal: true,
  },
  ACTION_NOT_REGISTERED: {
    title: '403 审批类型未开放决策',
    guidance: '该 kind 在 SEC 注册表里不是 REGISTERED，任何身份都不能投票；需要先完成注册（不在本页能力范围）。',
    retryWithNewNonce: false,
    refreshFirst: false,
    terminal: true,
  },
  HUMAN_IDENTITY_REQUIRED: {
    title: '401 需要真人身份',
    guidance: '审批决策只接受真人登录会话。请用本人企业微信 SSO 登录后重试。',
    retryWithNewNonce: false,
    refreshFirst: false,
    terminal: true,
  },
  APPROVAL_DECIDE_HUMAN_ONLY: {
    title: '403 节点/服务身份不能投票',
    guidance: '节点、服务身份禁止决策审批。请由真人会话执行。',
    retryWithNewNonce: false,
    refreshFirst: false,
    terminal: true,
  },
  APPROVAL_NOT_FOUND: {
    title: '404 审批不存在或不可见',
    guidance: '审批不存在，或不在当前身份的可见租户范围内（跨租户一律 404）。请确认 approvalId 与租户。',
    retryWithNewNonce: false,
    refreshFirst: true,
    terminal: true,
  },
  FEATURE_DISABLED: {
    title: '403 写入口未开启',
    guidance: 'market.listing.enabled 等开关关闭时写 API 不可用；需要由窗口负责人按受控窗口开窗，页面不要绕过。',
    retryWithNewNonce: false,
    refreshFirst: false,
    terminal: true,
  },
}

/** 把后端错误码翻译成“可执行”的处置指引；未知码保留后端原文，不吞掉。 */
export function describeApprovalError(error: { code?: string | null; message?: string | null }): ApprovalErrorInfo {
  const code = typeof error.code === 'string' && error.code.trim() ? error.code.trim() : 'UNKNOWN'
  const template = ERROR_TABLE[code]
  if (template) return { code, ...template }
  const status = /^HTTP_(\d{3})$/.exec(code)
  return {
    code,
    title: status ? `HTTP ${status[1]} 请求失败` : `未归类错误 ${code}`,
    guidance: `${error.message ?? '后端未返回错误信息'}；请刷新详情后重试，并保留该错误码作为证据（不要重复提交同一 nonce）。`,
    retryWithNewNonce: false,
    refreshFirst: true,
    terminal: false,
  }
}

export type ApprovalListQuery = {
  status: string
  kind: string
  tenantId?: string
  subjectRef?: string
  limit?: number
  /** 后端不透明游标（base64url）；只回传，不解析、不手造。 */
  cursor?: string | null
}

export type ApprovalListResponse = {
  items: ApprovalSummary[]
  nextCursor: string | null
}

/** limit 收敛到后端合法区间 1..200；非法值回落到默认 100（不把非法值发给后端）。 */
export function approvalListLimit(limit?: number): number {
  if (limit === undefined) return APPROVAL_LIST_PAGE_SIZE
  return Number.isInteger(limit) && limit >= 1 && limit <= APPROVAL_LIST_MAX_LIMIT ? limit : APPROVAL_LIST_PAGE_SIZE
}

/** 构造列表路径；status/kind 为 ALL 时不带该参数（后端词表大小写敏感）；cursor 原样回传。 */
export function buildApprovalListPath(query: ApprovalListQuery): string {
  const params = new URLSearchParams({ limit: String(approvalListLimit(query.limit)) })
  if (query.status && query.status !== 'ALL') params.set('status', query.status)
  if (query.kind && query.kind !== 'ALL') params.set('kind', query.kind)
  if (query.tenantId && query.tenantId.trim()) params.set('tenantId', query.tenantId.trim())
  if (query.subjectRef && query.subjectRef.trim()) params.set('subjectRef', query.subjectRef.trim())
  if (query.cursor && query.cursor.trim()) params.set('cursor', query.cursor.trim())
  return `/api/v1/approvals?${params.toString()}`
}

/**
 * 累积分页结果：按 approvalId 去重并**保持服务端顺序**（created_at DESC, id DESC），
 * 不在前端重排——「加载更多」必须沿用同一排序，否则翻页会错位。
 */
export function mergeApprovalPages(existing: ApprovalSummary[], incoming: ApprovalSummary[]): ApprovalSummary[] {
  const seen = new Set<string>()
  const merged: ApprovalSummary[] = []
  for (const row of [...existing, ...incoming]) {
    if (typeof row?.approvalId !== 'string' || seen.has(row.approvalId)) continue
    seen.add(row.approvalId)
    merged.push(row)
  }
  return merged
}

export const approvalDetailPath = (approvalId: string) => `/api/v1/approvals/${encodeURIComponent(approvalId)}`
export const decisionNoncePath = (approvalId: string) => `/api/v1/approvals/${encodeURIComponent(approvalId)}/decision-nonce`
export const decidePath = (approvalId: string) => `/api/v1/approvals/${encodeURIComponent(approvalId)}/decide`

/** 列表行/详情里展示用的 hash 摘要。 */
export const hashPreview = (value: string | null | undefined) => shortDigest(value, 24)
