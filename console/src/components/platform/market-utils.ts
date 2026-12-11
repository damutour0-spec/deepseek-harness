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
