// 新模块页（MKT UsageGrant / FLT DSHResource / DELIV Session / AUTO Dispatch / RUN 复核）共用的纯函数。
// 不含 JSX：页面只负责渲染，格式化与契约派生规则集中在这里，便于单点修改与核对。

/** 幂等键：每次命令都换新 key（UsageGrant 提交按 K2 要求）。 */
export function newIdempotencyKey(prefix = 'console'): string {
  const cryptoApi = globalThis.crypto
  const id = cryptoApi && typeof cryptoApi.randomUUID === 'function'
    ? cryptoApi.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  return `${prefix}-${id}`
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
}

export function ago(value: string | null | undefined): string {
  if (!value) return '—'
  const diff = Date.now() - new Date(value).getTime()
  if (!Number.isFinite(diff)) return '—'
  if (diff < 0) return '刚刚'
  const seconds = Math.floor(diff / 1000)
  if (seconds < 60) return `${seconds}秒前`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}小时前`
  return `${Math.floor(hours / 24)}天前`
}

export function shortDigest(value: string | null | undefined, head = 20): string {
  if (!value) return '—'
  return value.length > head ? `${value.slice(0, head)}…` : value
}

/** 逗号/换行/分号分隔的能力引用或 id 列表。 */
export function splitList(text: string): string[] {
  return text
    .split(/[,\uFF0C;\n]+/)
    .map((item) => item.trim())
    .filter(Boolean)
}

export function formatSeconds(total: number | null | undefined): string {
  if (total === null || total === undefined || !Number.isFinite(total)) return '—'
  if (total <= 0) return '已到期'
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  if (hours > 0) return `${hours}小时${minutes}分`
  return `${minutes}分${Math.floor(total % 60)}秒`
}

export type ManifestRefs = {
  skills: string[]
  tools: string[]
  contexts: string[]
  dataScopes: string[]
}

/**
 * 把 ListingRevision.capabilityManifest（S1 自由 JSONB）规范成 `ref@version` 清单。
 * 只用于前端候选展示；是否合法一律由治理面 GR-INV-02 校验（409 GRANT_CAPABILITY_NOT_IN_REVISION）。
 */
export function capabilityManifestRefs(manifest: unknown): ManifestRefs {
  const source = manifest && typeof manifest === 'object' && !Array.isArray(manifest)
    ? manifest as Record<string, unknown>
    : {}
  const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
  const refOf = (item: unknown, idKey: 'skillId' | 'toolId' | 'contextRef'): string | null => {
    if (typeof item === 'string' && item.trim()) return item.trim()
    if (item && typeof item === 'object') {
      const record = item as Record<string, unknown>
      const id = record[idKey]
      const version = record.version
      if (typeof id === 'string' && typeof version === 'string') return `${id}@${version}`
      if (typeof id === 'string') return id
    }
    return null
  }
  const refs = (value: unknown, idKey: 'skillId' | 'toolId' | 'contextRef'): string[] =>
    asArray(value).map((item) => refOf(item, idKey)).filter((item): item is string => Boolean(item))
  return {
    skills: refs(source.skills, 'skillId'),
    tools: refs(source.tools, 'toolId'),
    contexts: refs(source.contexts, 'contextRef'),
    dataScopes: asArray(source.dataScopes).filter((item): item is string => typeof item === 'string' && Boolean(item.trim())),
  }
}

/**
 * P1-6：申请页的可用命令（纯函数，页面与测试共用同一判定）。
 * 只有 DRAFT/SUBMITTED 有申请侧命令；APPROVED/CONVERTED 请去 UsageGrant 页撤销授权。
 */
export type ApplicationCommand = 'submit' | 'withdraw'

export function applicationCommands(app: { status?: string | null; effectiveStatus?: string | null }): ApplicationCommand[] {
  const status = app.effectiveStatus || app.status
  if (status === 'DRAFT') return ['submit', 'withdraw']
  if (status === 'SUBMITTED') return ['withdraw']
  return []
}

// ==================== AUTO 派发：重试分类（与 governance/src/automation/dispatch.ts classifyRetry 同口径） ====================

export const MAX_AUTO_RETRIES = 3

export type DispatchRetryLike = {
  status?: string | null
  tool_state?: string | null
  result_verification?: string | null
  dead_letter_id?: string | null
  last_error?: string | null
  attempt_no?: number | string | null
}

/** 返回不可重试原因；null 表示可重试。 */
export function dispatchRetryBlocker(row: DispatchRetryLike): string | null {
  if (row.result_verification === 'UNKNOWN' || row.tool_state === 'INVOKED_RESULT_UNKNOWN') {
    return '结果待核实：永不重试/重放，需人工核实或补偿'
  }
  if (row.dead_letter_id) return '死信仅可重放，不可重试'
  if (row.status !== 'REJECTED') return '仅 REJECTED 记录可重试'
  if (row.tool_state === 'INVOKED') return '工具已执行（有完成回执）；不自动重试，按失败转死信/补偿'
  if (row.last_error && ['EVT_POOL_DRAINING', 'EVT_POOL_CLOSED', 'EVT_POOL_PAUSED_TIMEOUT'].includes(row.last_error)) {
    return '池状态拒绝不可重试；DRAINING 的 payload 保留 30 天待重新触发'
  }
  if (row.last_error && ['EVT_QUEUE_TTL_EXCEEDED', 'SUB_QUOTA_EXCEEDED', 'SUB_NOT_ACTIVE', 'EVT_INPUT_MISSING'].includes(row.last_error)) {
    return `${row.last_error} 不可重试；需重新触发或在 MKT 修复`
  }
  if (Number(row.attempt_no ?? 0) >= MAX_AUTO_RETRIES + 1) {
    return `自动重试已达上限 ${MAX_AUTO_RETRIES} 次（attempt_no=${row.attempt_no}），转死信`
  }
  return null
}

/** 死信可重放判定（DISPATCH_RESULT_UNVERIFIED / DISPATCH_TOOL_INVOKED / 已重放均不可重放）。 */
export function dispatchReplayBlocker(row: DispatchRetryLike & { dead_letter_replayed_at?: string | null }): string | null {
  if (!row.dead_letter_id) return '仅死信可重放'
  if (row.result_verification === 'UNKNOWN' || row.tool_state === 'INVOKED_RESULT_UNKNOWN') {
    return '结果待核实：永不重放，需人工核实或补偿'
  }
  if (row.tool_state === 'INVOKED') return '工具已执行；不重放，按失败转人工补偿/死信核实'
  if (row.dead_letter_replayed_at) return '已重放，不可重复'
  return null
}

// ==================== DELIV 交付会话：交付投影与证据引用（UI 草案 §3.5 / P11） ====================

export type DeliveryProjectionStage = 'ASSIGNED' | 'LOADED' | 'DEGRADED' | 'FAILED' | 'OTHER'

export type DeliveryStatusProjection = {
  stage: DeliveryProjectionStage
  /** 交付投影含义（说明用，不把 Assigned 写成 Loaded/Ready）。 */
  meaning: string
  /** 徽标文案（交给 StatusTag 渲染）。 */
  badge: string
}

/**
 * 会话状态 → 交付投影（Published / Assigned / Loaded 边界）。
 * 只有 READY / DEGRADED_READY 是 Loaded/Ready；MANIFEST_READY / LOADING / SESSION_CREATING 只是待装载。
 * DEGRADED_READY 显式标注降级；LOAD_FAILED 标注失败；未知状态不推断、不伪造 Ready。
 */
export function sessionDeliveryProjection(status: string | null | undefined): DeliveryStatusProjection {
  const raw = (status ?? '').trim()
  switch (raw) {
    case 'READY':
      return { stage: 'LOADED', meaning: 'Loaded / Ready（已装载）', badge: '已装载 · Ready（READY）' }
    case 'DEGRADED_READY':
      return { stage: 'DEGRADED', meaning: 'Loaded / 降级就绪（DEGRADED_READY）', badge: '已装载 · 降级就绪（DEGRADED_READY）' }
    case 'MANIFEST_READY':
      return { stage: 'ASSIGNED', meaning: 'Assigned / 待装载（Manifest 就绪，尚未装载）', badge: '待装载 · Manifest 就绪（MANIFEST_READY）' }
    case 'LOADING':
      return { stage: 'ASSIGNED', meaning: 'Assigned / 装载中（尚未确认 Ready）', badge: '待装载 · 装载中（LOADING）' }
    case 'SESSION_CREATING':
      return { stage: 'ASSIGNED', meaning: 'Assigned / 会话创建中（尚未装载）', badge: '待装载 · 会话创建中（SESSION_CREATING）' }
    case 'LOAD_FAILED':
      return { stage: 'FAILED', meaning: '装载失败（LOAD_FAILED）', badge: '装载失败（LOAD_FAILED）' }
    case 'ACTIVE':
      return { stage: 'OTHER', meaning: '会话运行中（ACTIVE，非装载完成证明）', badge: '运行中（ACTIVE）' }
    case 'TERMINATION_REQUESTED':
      return { stage: 'OTHER', meaning: '待终止（TERMINATION_REQUESTED）', badge: '待终止（TERMINATION_REQUESTED）' }
    case 'TERMINATING':
      return { stage: 'OTHER', meaning: '终止中（TERMINATING）', badge: '终止中（TERMINATING）' }
    case 'TERMINATED':
      return { stage: 'OTHER', meaning: '已终止（TERMINATED）', badge: '已终止（TERMINATED）' }
    case 'OFFLINE_HALTED':
      return { stage: 'OTHER', meaning: '离线停机（OFFLINE_HALTED）', badge: '离线停机（OFFLINE_HALTED）' }
    default:
      return { stage: 'OTHER', meaning: raw ? `未映射状态（${raw}）` : '状态未记录', badge: raw || '未记录' }
  }
}

export type DeliveryFailureReason = {
  code: string | null
  message: string | null
  /** API 是否真的返回了失败 code 或 message；false 时 UI 必须显示「未记录/原因未知」。 */
  recorded: boolean
}

type UnknownRecord = Record<string, unknown>

function asRecord(value: unknown): UnknownRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as UnknownRecord : null
}

function textOf(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function pickText(record: UnknownRecord | null, keys: string[]): string | null {
  if (!record) return null
  for (const key of keys) {
    const found = textOf(record[key])
    if (found) return found
  }
  return null
}

const FAILURE_CODE_KEYS = [
  'failureCode', 'failure_code', 'loadFailureCode', 'load_failure_code', 'errorCode', 'error_code', 'reasonCode', 'reason_code',
]
const FAILURE_MESSAGE_KEYS = [
  'failureMessage', 'failure_message', 'loadFailureMessage', 'load_failure_message', 'errorMessage', 'error_message',
  'lastError', 'last_error', 'failureReason', 'failure_reason', 'reason',
]
const FAILURE_CONTAINER_KEYS = [
  'loadFailure', 'load_failure', 'loadError', 'load_error', 'failure', 'error',
  'failureReason', 'failure_reason', 'lastError', 'last_error',
]

/**
 * 从 API DTO/摘要中读取 LOAD_FAILED 的失败原因（code/message）。
 * 只读真实返回字段，不推断、不编造；字段缺失时 recorded=false。
 */
export function sessionFailureReason(...sources: unknown[]): DeliveryFailureReason {
  let code: string | null = null
  let message: string | null = null
  const records = sources.map(asRecord).filter((value): value is UnknownRecord => Boolean(value))

  for (const record of records) {
    code = code ?? pickText(record, FAILURE_CODE_KEYS)
    message = message ?? pickText(record, FAILURE_MESSAGE_KEYS)
    for (const key of FAILURE_CONTAINER_KEYS) {
      const value = record[key]
      if (value === undefined || value === null) continue
      const nested = asRecord(value)
      if (nested) {
        code = code ?? pickText(nested, ['code', 'errorCode', 'error_code', 'reasonCode', 'reason_code'])
        message = message ?? pickText(nested, ['message', 'errorMessage', 'error_message', 'reason', 'detail'])
        continue
      }
      const text = textOf(value)
      if (!text) continue
      if (/^[A-Z][A-Z0-9_]*$/.test(text)) code = code ?? text
      else message = message ?? text
    }
  }

  return { code, message, recorded: Boolean(code || message) }
}

/** 失败原因的界面文案；无记录时明确写「未记录（原因未知）」，不编造原因。 */
export function formatFailureReason(reason: DeliveryFailureReason): string {
  if (!reason.recorded) return '未记录（原因未知）'
  if (reason.code && reason.message) return `${reason.code}：${reason.message}`
  return reason.code ?? reason.message ?? '未记录（原因未知）'
}

export const REDACTED_NONCE = '已下发（控制台不回显）'

/**
 * 深度脱敏 Manifest 中的 nonce 字段（如 manifest.lease.nonce），返回新对象，不修改原始响应。
 * 用于渲染签名 Manifest 正文前隐藏装载密钥；nonce 缺失时保持原样（null/undefined/空串）。
 */
export function redactManifestNonce(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => redactManifestNonce(item))
  if (!value || typeof value !== 'object') return value
  const result: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (key.toLowerCase() === 'nonce') {
      result[key] = item === undefined || item === null || item === '' ? item : REDACTED_NONCE
    } else {
      result[key] = redactManifestNonce(item)
    }
  }
  return result
}

export type DeliveryEvidenceRefs = {
  grantId: string | null
  releaseId: string | null
  releaseManifestId: string | null
  buildArtifactId: string | null
  resourceId: string | null
  assignmentId: string | null
}

/**
 * 提取会话交付链上的只读证据 ID（Grant / Release / BuildArtifact / Resource / Assignment）。
 * 只读取 DTO 摘要、Manifest 响应或签名 Manifest 正文中真实存在的字段；缺失即 null（UI 显示未记录，不推断）。
 */
export function sessionDeliveryEvidence(sources: {
  summary?: unknown
  session?: unknown
  manifest?: unknown
}): DeliveryEvidenceRefs {
  const summary = asRecord(sources.summary)
  const session = asRecord(sources.session)
  const manifest = asRecord(sources.manifest)
  const sessionGrant = asRecord(session?.grant)
  const sessionResource = asRecord(session?.resource)
  const manifestAuth = asRecord(manifest?.authorization)
  const manifestResource = asRecord(manifest?.resource)
  const resolvedVersion = asRecord(manifest?.resolvedVersion)
  const buildArtifact = asRecord(manifest?.buildArtifact)
  const releaseManifest = asRecord(manifest?.releaseManifest)

  return {
    grantId: pickText(sessionGrant, ['grantId', 'grant_id'])
      ?? pickText(manifestAuth, ['grantId', 'grant_id'])
      ?? pickText(summary, ['grantId', 'grant_id'])
      ?? pickText(session, ['grantId', 'grant_id']),
    releaseId: pickText(manifest, ['releaseId', 'release_id'])
      ?? pickText(resolvedVersion, ['releaseId', 'release_id'])
      ?? pickText(releaseManifest, ['releaseId', 'release_id'])
      ?? pickText(summary, ['releaseId', 'release_id']),
    releaseManifestId: pickText(manifest, ['releaseManifestId', 'release_manifest_id'])
      ?? pickText(releaseManifest, ['releaseManifestId', 'release_manifest_id', 'id']),
    buildArtifactId: pickText(manifest, ['buildArtifactId', 'build_artifact_id'])
      ?? pickText(buildArtifact, ['buildArtifactId', 'build_artifact_id', 'artifactId', 'artifact_id', 'id'])
      ?? pickText(releaseManifest, ['buildArtifactId', 'build_artifact_id'])
      ?? pickText(summary, ['buildArtifactId', 'build_artifact_id'])
      ?? pickText(session, ['buildArtifactId', 'build_artifact_id']),
    resourceId: pickText(summary, ['resourceId', 'resource_id'])
      ?? pickText(session, ['resourceId', 'resource_id'])
      ?? pickText(sessionResource, ['resourceId', 'resource_id'])
      ?? pickText(manifestResource, ['resourceId', 'resource_id']),
    assignmentId: pickText(summary, ['assignmentId', 'assignment_id'])
      ?? pickText(session, ['assignmentId', 'assignment_id'])
      ?? pickText(manifest, ['assignmentId', 'assignment_id'])
      ?? pickText(manifestAuth, ['assignmentId', 'assignment_id']),
  }
}
