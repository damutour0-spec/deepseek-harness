/**
 * D1-3 消费方终止性契约（Console / Agent 共用）：拒绝是终态，不得换参重试或编造。
 *
 * 服务端在证据不足时返回 HTTP 200 + `dataComplete=false` + `limitations=['EVIDENCE_INSUFFICIENT']`
 * + `refusal.code='EVIDENCE_INSUFFICIENT'`，`items=[]`。本模块只做消费方判定、终止控制与展示模型：
 *   - `classifyRuntimeResolveResponse()`：把响应分为 ANSWERED / REFUSED / PROVIDER_DENIED /
 *     PROVIDER_UNAVAILABLE / INCOMPLETE / INVALID；
 *   - `createRuntimeResolveSession()`：REFUSED 后 `resolve()` 一律抛 `REFUSAL_TERMINAL`
 *     （同参、换参都不行），`synthesizeAnswer()` 也被禁止；
 *   - `buildRuntimeIncompleteView()`：UI 展示 `dataComplete/limitations/refusal` 的视图模型；
 *   - `refusalTelemetryOf()`：`invalidConfig` 只进日志/监控，不展示给最终用户。
 *
 * 契约来源：docs/contracts/d1-3-agent-refusal-termination.md（v1.0）。
 * 本模块不改变 gate 默认值，也不调用服务端；网络传输由调用方注入，便于契约测试。
 */

export const EVIDENCE_INSUFFICIENT = 'EVIDENCE_INSUFFICIENT'
export const REFUSAL_TERMINAL = 'REFUSAL_TERMINAL'

export type RuntimeResolveState =
  | 'ANSWERED'
  | 'REFUSED'
  | 'PROVIDER_DENIED'
  | 'PROVIDER_UNAVAILABLE'
  | 'INCOMPLETE'
  | 'INVALID'

export interface RuntimeRefusalLike {
  code: string | null
  reason: string | null
  policyVersion: string | null
  threshold: number | null
  score: number | null
  candidateCount: number | null
  message: string | null
}

export interface RuntimeRelevanceLike {
  gate: string | null
  applied: boolean | null
  policyVersion: string | null
  threshold: number | null
  topScore: number | null
  candidateCount: number | null
  returnedCount: number | null
  filteredCount: number | null
  invalidConfig: string[]
}

export interface RuntimeResolveClassification {
  state: RuntimeResolveState
  /** 只有 REFUSED 为 true；Provider/ACL/服务不可用不是终止性拒答。 */
  terminal: boolean
  dataComplete: boolean
  limitations: string[]
  refusal: RuntimeRefusalLike | null
  relevance: RuntimeRelevanceLike | null
  auditId: string | null
  decisionId: string | null
  invalidConfig: string[]
}

export type RuntimeResolveLogger = Pick<Console, 'warn' | 'info' | 'error'>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const stringOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null)

const numberOrNull = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

const booleanOrNull = (value: unknown): boolean | null => (typeof value === 'boolean' ? value : null)

const stringArrayOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0) : []

function refusalOf(value: unknown): RuntimeRefusalLike | null {
  if (!isRecord(value)) return null
  return {
    code: stringOf(value.code),
    reason: stringOf(value.reason),
    policyVersion: stringOf(value.policyVersion),
    threshold: numberOrNull(value.threshold),
    score: numberOrNull(value.score),
    candidateCount: numberOrNull(value.candidateCount),
    message: stringOf(value.message),
  }
}

function relevanceOf(value: unknown): RuntimeRelevanceLike | null {
  if (!isRecord(value)) return null
  return {
    gate: stringOf(value.gate),
    applied: booleanOrNull(value.applied),
    policyVersion: stringOf(value.policyVersion),
    threshold: numberOrNull(value.threshold),
    topScore: numberOrNull(value.topScore),
    candidateCount: numberOrNull(value.candidateCount),
    returnedCount: numberOrNull(value.returnedCount),
    filteredCount: numberOrNull(value.filteredCount),
    invalidConfig: stringArrayOf(value.invalidConfig),
  }
}

/**
 * 分类响应。判定顺序与契约 §2 一致：
 * REFUSED（三条件同时满足）→ PROVIDER_DENIED → PROVIDER_UNAVAILABLE → 其他不完整 → 已回答。
 */
export function classifyRuntimeResolveResponse(value: unknown): RuntimeResolveClassification {
  if (!isRecord(value)) {
    return {
      state: 'INVALID',
      terminal: false,
      dataComplete: false,
      limitations: [],
      refusal: null,
      relevance: null,
      auditId: null,
      decisionId: null,
      invalidConfig: [],
    }
  }

  const dataComplete = value.dataComplete === true
  const limitations = stringArrayOf(value.limitations)
  const refusal = refusalOf(value.refusal)
  const relevance = relevanceOf(value.relevance)
  const invalidConfig = relevance?.invalidConfig ?? []
  const auditId = stringOf(value.auditId)
  const decisionId = stringOf(value.decisionId)

  const terminal = value.dataComplete === false
    && limitations.includes(EVIDENCE_INSUFFICIENT)
    && refusal?.code === EVIDENCE_INSUFFICIENT

  let state: RuntimeResolveState
  if (terminal) state = 'REFUSED'
  else if (limitations.includes('PROVIDER_DENIED')) state = 'PROVIDER_DENIED'
  else if (limitations.includes('KNOWLEDGE_PROVIDER_UNAVAILABLE')) state = 'PROVIDER_UNAVAILABLE'
  else if (value.dataComplete === false) state = 'INCOMPLETE'
  else if (dataComplete) state = 'ANSWERED'
  else state = 'INVALID'

  return {
    state,
    terminal,
    dataComplete,
    limitations,
    refusal,
    relevance,
    auditId,
    decisionId,
    invalidConfig,
  }
}

export class RefusalTerminalError extends Error {
  readonly code = REFUSAL_TERMINAL
  readonly state: RuntimeResolveState

  constructor(message: string, state: RuntimeResolveState) {
    super(message)
    this.name = 'RefusalTerminalError'
    this.state = state
  }
}

export interface RuntimeResolveAttempt {
  request: unknown
  state: RuntimeResolveState
}

/**
 * 消费方会话守卫。`resolve()` 只有在 `terminal=null` 时才会调用 transport；
 * REFUSED 后同参/换参都会被拒绝，必须由**用户显式**发起新一轮（`startNewTurn()`）。
 */
export function createRuntimeResolveSession(options: { logger?: RuntimeResolveLogger } = {}) {
  const logger = options.logger ?? console
  let terminal: RuntimeResolveClassification | null = null
  let lastRequest: unknown = null
  let lastClassification: RuntimeResolveClassification | null = null
  const attempts: RuntimeResolveAttempt[] = []

  function observe(response: unknown): RuntimeResolveClassification {
    const classification = classifyRuntimeResolveResponse(response)
    lastClassification = classification
    if (classification.terminal) terminal = classification
    if (classification.invalidConfig.length > 0) {
      // invalidConfig 是运行配置告警：只写消费方日志/监控，不进入用户文案（契约 §5.3）。
      logger.warn?.('[knowledge-refusal] relevance.invalidConfig is not empty; report it to ops but do not show it to the user', {
        invalidConfig: classification.invalidConfig,
        tenantVisible: false,
      })
    }
    return classification
  }

  function assertCanResolve(): void {
    if (terminal) {
      throw new RefusalTerminalError(
        'the previous resolve was a terminal refusal; retrying with the same or different parameters is forbidden',
        terminal.state,
      )
    }
  }

  async function resolve(
    request: unknown,
    transport: (request: unknown) => Promise<unknown>,
  ): Promise<{ response: unknown; classification: RuntimeResolveClassification }> {
    assertCanResolve()
    if (typeof transport !== 'function') throw new TypeError('transport must be a function')
    lastRequest = request
    attempts.push({ request, state: 'INVALID' })
    const response = await transport(request)
    const classification = observe(response)
    attempts[attempts.length - 1] = { request, state: classification.state }
    return { response, classification }
  }

  function synthesizeAnswer<T>(classification: RuntimeResolveClassification, generate: (classification: RuntimeResolveClassification) => T): T {
    if (classification.terminal) {
      throw new RefusalTerminalError('a terminal refusal has no usable evidence; answering would fabricate content', classification.state)
    }
    return generate(classification)
  }

  function retryOriginal(transport: (request: unknown) => Promise<unknown>) {
    if (terminal) {
      throw new RefusalTerminalError('a terminal refusal cannot be retried even for infrastructure errors', terminal.state)
    }
    if (lastRequest === null) throw new Error('no previous resolve request to retry')
    return resolve(lastRequest, transport)
  }

  function startNewTurn(): void {
    terminal = null
    lastRequest = null
    lastClassification = null
  }

  return {
    resolve,
    observe,
    synthesizeAnswer,
    retryOriginal,
    startNewTurn,
    get terminal() {
      return terminal
    },
    get lastClassification() {
      return lastClassification
    },
    get attempts(): readonly RuntimeResolveAttempt[] {
      return attempts
    },
  }
}

/** 只有判定前的 5xx 可重试；4xx/拒答/未知错误一律不自动重试。 */
export function isRetryableRuntimeResolveError(error: unknown): boolean {
  if (!isRecord(error)) return false
  const status = numberOrNull(error.status)
  return status !== null && status >= 500 && status <= 599
}

export interface RuntimeIncompleteView {
  state: Exclude<RuntimeResolveState, 'ANSWERED' | 'INVALID'>
  title: string
  reasonLabel: string
  dataComplete: false
  limitations: string[]
  refusalCode: string | null
  refusalReason: string | null
  policyVersion: string | null
  threshold: number | null
  score: number | null
  candidateCount: number | null
  auditId: string | null
  decisionId: string | null
  canAutoRetry: false
}

const REFUSAL_REASON_LABELS: Record<string, string> = {
  NO_EVIDENCE: '未检索到候选证据',
  BELOW_RELEVANCE_THRESHOLD: '最高相关性得分低于阈值',
  SCORE_UNAVAILABLE: '候选缺少可用的相关性得分',
}

/** 为 Console/Agent 生成展示模型；ANSWERED/INVALID 返回 null。 */
export function buildRuntimeIncompleteView(classification: RuntimeResolveClassification): RuntimeIncompleteView | null {
  if (classification.state === 'ANSWERED' || classification.state === 'INVALID') return null

  const refusal = classification.refusal
  const base = {
    dataComplete: false as const,
    limitations: classification.limitations,
    refusalCode: refusal?.code ?? null,
    refusalReason: refusal?.reason ?? null,
    policyVersion: refusal?.policyVersion ?? classification.relevance?.policyVersion ?? null,
    threshold: refusal?.threshold ?? classification.relevance?.threshold ?? null,
    score: refusal?.score ?? classification.relevance?.topScore ?? null,
    candidateCount: refusal?.candidateCount ?? classification.relevance?.candidateCount ?? null,
    auditId: classification.auditId,
    decisionId: classification.decisionId,
    canAutoRetry: false as const,
  }

  if (classification.state === 'REFUSED') {
    return {
      ...base,
      state: 'REFUSED',
      title: '当前知识库没有足够证据回答这个问题',
      reasonLabel: REFUSAL_REASON_LABELS[refusal?.reason ?? ''] ?? '证据不足',
    }
  }

  if (classification.state === 'PROVIDER_DENIED') {
    return {
      ...base,
      state: 'PROVIDER_DENIED',
      title: '当前主体无权访问所需知识证据',
      reasonLabel: 'Provider ACL 全部拒绝；这不是“证据不足”，不得补全',
    }
  }

  if (classification.state === 'PROVIDER_UNAVAILABLE') {
    return {
      ...base,
      state: 'PROVIDER_UNAVAILABLE',
      title: '知识服务暂时不可用，证据不完整',
      reasonLabel: 'Provider 不可用；按服务故障处理，不得编造答案',
    }
  }

  return {
    ...base,
    state: 'INCOMPLETE',
    title: '知识证据不完整',
    reasonLabel: '响应声明 dataComplete=false，但未匹配到已知拒答/ACL/服务错误分类',
  }
}

/** 只含元数据的遥测载荷；不含查询原文、正文或候选来源。 */
export function refusalTelemetryOf(classification: RuntimeResolveClassification) {
  return {
    state: classification.state,
    terminal: classification.terminal,
    dataComplete: classification.dataComplete,
    limitations: classification.limitations,
    refusalReason: classification.refusal?.reason ?? null,
    policyVersion: classification.refusal?.policyVersion ?? classification.relevance?.policyVersion ?? null,
    threshold: classification.refusal?.threshold ?? classification.relevance?.threshold ?? null,
    topScore: classification.relevance?.topScore ?? classification.refusal?.score ?? null,
    candidateCount: classification.refusal?.candidateCount ?? classification.relevance?.candidateCount ?? null,
    invalidConfig: classification.invalidConfig,
    auditId: classification.auditId,
    decisionId: classification.decisionId,
  }
}
