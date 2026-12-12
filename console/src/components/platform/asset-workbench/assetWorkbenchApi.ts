// EAAGP-PHASE2-P0 / P0-6：M1 资产工作台（Asset Workbench）API 客户端与纯投影函数。
//
// 范围与边界（P0-1 §9.5 / 业务与 UI 草案 §4.2）：
//   - 只调用**已存在**的治理只读端点 + 既有发布/废弃动作；不新增后端语义、不新增写 API。
//   - 401 不在 fetch 层跳登录：页面必须区分「未登录 / 403 / 404 / 409」，因此本模块保留 status。
//   - 不做任何数据编造：字段缺失返回 null，页面据此渲染「数据不可用」。
//
// 真实端点（代码事实，非设计假设）：
//   GET  /api/v1/assets                                  assets/catalog-service.ts queryCatalog
//   GET  /api/v1/assets/:id                              catalog-service.ts getAssetDetail
//   GET  /api/v1/assets/:id/versions                     catalog-service.ts listAssetVersions
//   GET  /api/v1/assets/:id/drafts                       asset-production.ts（含 ontology 草稿行）
//   GET  /api/v1/assets/:id/permissions                  asset-permission.ts（P0-2）
//   GET  /api/v1/assets/:id/impact?versionId=            asset-production.ts impact
//   GET  /api/v1/asset-types                             asset-type-registry.ts（P0-2）
//   GET  /api/v1/asset-versions/:versionId               catalog-service.ts getAssetVersionDetail
//   GET  /api/v1/asset-versions/:versionId/references    catalog-service.ts listAssetVersionReferences
//   GET  /api/v1/asset-versions/:versionId/lifecycle     asset-lifecycle.ts（P0-2）
//   GET  /api/v1/asset-evaluation-runs?assetVersionId=   asset-production.ts
//   GET  /api/v1/asset-dependencies?versionId=&depth=    asset-production.ts graph
//   POST /api/v1/ontologies/validate|compile             ontology-api.ts（P0-3，纯计算）
//   POST /api/v1/assets/:assetId/ontology-drafts         ontology-api.ts（P0-3）
//   PUT  /api/v1/assets/:assetId/ontology-drafts/:draftId
//   POST /api/v1/assets/:assetId/ontology-drafts/:draftId/compile
//   GET  /api/v1/assets/:assetId/ontology-drafts/:draftId[/compiled]
//   POST /api/v1/assets/:id/versions/:version/publish    v1.ts（既有动作，P0-2 观察器投影 PUBLISHED）
//   POST /api/v1/assets/:id/versions/:version/deprecate  assets/version-lifecycle.ts（既有动作）

export type AssetErrorKind =
  | 'unauthenticated'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'validation'
  | 'server'
  | 'client'
  | 'network'

/** 治理面错误包络 `{ error: { code, message, requestId, details } }` 的类型化错误。 */
export class AssetApiError extends Error {
  readonly kind: AssetErrorKind
  readonly status: number | null
  readonly code: string
  readonly requestId: string | null
  readonly details: unknown

  constructor(
    kind: AssetErrorKind,
    status: number | null,
    code: string,
    message: string,
    requestId: string | null = null,
    details?: unknown,
  ) {
    super(message)
    this.name = 'AssetApiError'
    this.kind = kind
    this.status = status
    this.code = code
    this.requestId = requestId
    this.details = details
  }
}

export function kindOfAssetStatus(status: number): AssetErrorKind {
  if (status === 401) return 'unauthenticated'
  if (status === 403) return 'forbidden'
  if (status === 404) return 'not_found'
  if (status === 409) return 'conflict'
  if (status === 422) return 'validation'
  if (status >= 500) return 'server'
  return 'client'
}

type ErrorBody = { error?: unknown }

function parseFailureBody(body: ErrorBody | null): {
  code: string | null
  message: string | null
  requestId: string | null
  details: unknown
} {
  const raw = body?.error
  if (typeof raw === 'string' && raw.trim()) {
    return { code: raw.trim(), message: null, requestId: null, details: undefined }
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const record = raw as Record<string, unknown>
    const code = typeof record.code === 'string' && record.code.trim() ? record.code.trim() : null
    const message = typeof record.message === 'string' && record.message.trim() ? record.message.trim() : null
    const requestId = typeof record.requestId === 'string' && record.requestId.trim() ? record.requestId.trim() : null
    return { code, message, requestId, details: record.details }
  }
  return { code: null, message: null, requestId: null, details: undefined }
}

/**
 * 通用请求：保留 HTTP status/code/requestId/details，不吞错、不跳登录。
 * body 为 undefined 时不带 Content-Type（与 src/api.ts 的 B8 口径一致）。
 */
export async function requestAssetApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  headers.set('accept', 'application/json')
  if (init.body != null && init.body !== '' && !headers.has('content-type')) {
    headers.set('content-type', 'application/json')
  }

  let response: Response
  try {
    response = await fetch(path, { ...init, headers })
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause)
    throw new AssetApiError('network', null, 'NETWORK_ERROR', `治理服务不可达：${message}`)
  }

  if (!response.ok) {
    let body: ErrorBody | null = null
    try {
      body = (await response.json()) as ErrorBody
    } catch {
      // 非 JSON（网关 HTML 错误页）时仍保留 HTTP status，页面可区分 401/403/404/409/5xx。
    }
    const parsed = parseFailureBody(body)
    const status = response.status
    throw new AssetApiError(
      kindOfAssetStatus(status),
      status,
      parsed.code ?? `HTTP_${status}`,
      parsed.message ?? `HTTP ${status}`,
      parsed.requestId,
      parsed.details,
    )
  }

  try {
    return (await response.json()) as T
  } catch {
    // 204/空 body 视为空对象，避免页面崩溃；调用方按 undefined 字段渲染「—」。
    return {} as T
  }
}

export function assetPost<T>(path: string, body?: unknown): Promise<T> {
  return requestAssetApi<T>(path, { method: 'POST', body: body === undefined ? '{}' : JSON.stringify(body) })
}

export function assetPut<T>(path: string, body?: unknown): Promise<T> {
  return requestAssetApi<T>(path, { method: 'PUT', body: body === undefined ? '{}' : JSON.stringify(body) })
}

// ==================== 端点契约类型（按后端真实返回字段） ====================

export type AssetDefinitionView = {
  id: string
  kind: string
  canonical_kind?: string | null
  canonicalKind?: string
  name: string
  owner: string | null
  tenant_id: string
  status: string
  current_version: string | null
  tags?: string[]
  source?: Record<string, unknown>
  license?: string | null
  created_at?: string
  updated_at?: string
  revision?: number
  accessSource?: 'OWNER' | 'SHARE'
}

export type AssetVersionView = {
  id: string
  asset_id: string
  version: string
  content_digest?: string | null
  contentDigest?: string | null
  schema?: unknown
  deps?: unknown
  acl?: unknown
  source?: unknown
  eval_status?: string
  created_by?: string | null
  created_at?: string
  draft_id?: string | null
  source_variant_id?: string | null
  tenantId?: string
  canonicalKind?: string
  accessSource?: 'OWNER' | 'SHARE'
  contentRedacted?: boolean
  lifecycleStatus?: 'ACTIVE' | 'DEPRECATED'
  consumable?: boolean
  replacedBy?: string | null
  deprecatedAt?: string | null
  deprecatedBy?: string | null
  deprecationReason?: string | null
  lifecycleRevision?: number
}

export type AssetReferenceEdge = {
  direction: 'inbound' | 'outbound'
  relationType: string
  sourceVersionId: string
  targetVersionId: string
  sourcePath: string | null
  required: boolean
  reviewStatus: string | null
  refAssetId: string
  refAssetName: string
  refVersion: string
  refCanonicalKind: string
}

export type AssetRolePackageReference = {
  assetVersionId: string
  rolePackageId: string
  roleId: string
  versionLabel: string | null
  contentDigest: string | null
  tenantId?: string
}

export type AssetCatalogResponse = {
  items: AssetDefinitionView[]
  nextCursor: string | null
  /** 服务端 keyset 分页附带的总数；旧版本进程可能不返回，页面必须容忍缺省。 */
  totalCount?: number
}

export type AssetDetailResponse = AssetDefinitionView & {
  versions: AssetVersionView[]
  references?: AssetReferenceEdge[]
  auditAvailable?: boolean
}

export type AssetCheck = { key: string; passed: boolean; warning?: boolean; message?: string }

export type AssetEvaluationRun = {
  id: string
  asset_version_id: string
  content_digest: string
  dataset_version: string
  gate_version: string
  status: string
  checks: AssetCheck[] | null
  created_by?: string | null
  created_at: string
  finished_at?: string | null
}

export type AssetLifecycleEvent = {
  eventId: string
  eventType?: string
  fromState: string | null
  toState: string
  actorType?: string
  actor?: string | null
  reason?: string | null
  approvalId?: string | null
  contentDigest?: string | null
  occurredAt: string
}

export type AssetLifecycleView = {
  versionId: string
  assetId: string
  version: string
  contentDigest: string | null
  typeSchemaVersion?: string | null
  assetTypeCode?: string | null
  state: string
  stateSource: 'PROJECTION' | 'DERIVED'
  replayedFromEvents?: string | null
  allowedTransitions: string[]
  terminal: boolean
  approvalId?: string | null
  legacy?: {
    versionStatus?: string | null
    definitionStatus?: string | null
    currentVersion?: string | null
    evalStatus?: string | null
  }
  lifecycleRevision?: number
  lifecycleStateAt?: string | null
  events: AssetLifecycleEvent[]
}

export type AssetImpactResponse = {
  rootVersionId: string
  snapshotAt: string
  assets: Array<{ version_id: string; id: string; name: string; kind: string; distance: number; via: string[] }>
  packages: Array<{ id: string; role_id: string }>
  artifacts: Array<{ id: string; role_package_id: string }>
  releases: Array<{ id: string; artifact_id: string; status: string }>
  assignments: Array<{ id: string; runtime_instance_id: string; state: string; drift: boolean }>
}

export type AssetTypeEntry = {
  code: string
  label?: string | null
  status?: string | null
  canonicalKind?: string | null
  schemaVersions?: Array<{ schemaVersion: string; status?: string | null }>
  evaluators?: Array<{ evaluatorId: string; evaluatorVersion?: string | null }>
  adapters?: Array<{ adapterId: string }>
}

export type OntologyDraftRow = {
  id: string
  asset_id: string
  revision: number
  content: Record<string, unknown> | null
  updated_at: string
  updated_by?: string | null
}

export type OntologyDiagnostic = {
  stage: string
  code: string
  path: string
  message: string
  severity: 'ERROR' | 'WARNING'
  line?: number
  column?: number
}

export type OntologyLayers = { schema: string; semantic: string; dependency: string; ready: string }

export type OntologyReportView = {
  apiVersion: string
  kind: string
  schemaVersion: string
  validatorId: string
  compilerId: string
  compilerVersion: string
  valid: boolean
  readyForBuild: boolean
  layers: OntologyLayers
  diagnostics: OntologyDiagnostic[]
  counts: Record<string, number>
  sourceDigest: string | null
  compiledDigest: string | null
  contentDigest: string | null
  toolRefs: string[]
  dependencyClosure: Record<string, unknown>
}

export type OntologyDraftView = {
  draftId: string
  assetId: string
  revision: number
  schemaVersion: string
  source: { yaml: string; contentType?: string } | null
  sourceDigest: string | null
  compiledDigest: string | null
  contentDigest: string | null
  compilerVersion: string | null
  hasCompiled: boolean
  layers: OntologyLayers | null
  diagnostics: OntologyDiagnostic[]
  message: string | null
  createdAt: string
  updatedAt: string
  updatedBy: string | null
}

export type OntologyCompiledView = {
  assetId: string
  draftId: string
  revision: number
  schemaVersion: string
  compilerVersion: string | null
  sourceDigest: string | null
  compiledDigest: string | null
  contentDigest: string | null
  layers: OntologyLayers | null
  compiled: Record<string, unknown>
}

// ==================== 路径构造（纯函数，便于单测） ====================

function appendQuery(path: string, params: Record<string, string | number | null | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    search.set(key, String(value))
  }
  const query = search.toString()
  return query ? `${path}?${query}` : path
}

export type AssetCatalogFilters = {
  q?: string
  kind?: string
  status?: string
  owner?: string
  /** 服务端按 tenantId 做 scope 校验；跨租户/非成员会返回 403，而不是空列表。 */
  tenantId?: string
  tags?: string
  cursor?: string | null
  limit?: number
}

/** 仅传服务端真实支持的筛选参数（catalog-service.ts catalogFilters）。 */
export function assetCatalogPath(filters: AssetCatalogFilters = {}): string {
  return appendQuery('/api/v1/assets', {
    q: filters.q?.trim(),
    kind: filters.kind,
    status: filters.status,
    owner: filters.owner?.trim(),
    tenantId: filters.tenantId?.trim(),
    tags: filters.tags?.trim(),
    cursor: filters.cursor,
    limit: filters.limit,
  })
}

const enc = encodeURIComponent

export const assetDetailPath = (assetId: string): string => `/api/v1/assets/${enc(assetId)}`
export const assetVersionsPath = (assetId: string): string => `/api/v1/assets/${enc(assetId)}/versions`
export const assetDraftsPath = (assetId: string): string => `/api/v1/assets/${enc(assetId)}/drafts`
export const assetPermissionsPath = (assetId: string): string => `/api/v1/assets/${enc(assetId)}/permissions`
export const assetTypesPath = (): string => '/api/v1/asset-types'
export const assetVersionPath = (versionId: string): string => `/api/v1/asset-versions/${enc(versionId)}`
export const assetVersionReferencesPath = (versionId: string): string =>
  `/api/v1/asset-versions/${enc(versionId)}/references`
export const assetVersionLifecyclePath = (versionId: string): string =>
  `/api/v1/asset-versions/${enc(versionId)}/lifecycle`
export const assetPublishPath = (assetId: string, version: string): string =>
  `/api/v1/assets/${enc(assetId)}/versions/${enc(version)}/publish`
export const assetVersionDeprecatePath = (assetId: string, version: string): string =>
  `/api/v1/assets/${enc(assetId)}/versions/${enc(version)}/deprecate`

export function assetEvaluationRunsPath(assetVersionId?: string | null): string {
  return appendQuery('/api/v1/asset-evaluation-runs', { assetVersionId: assetVersionId ?? undefined })
}

export function assetDependenciesPath(
  versionId: string,
  options: { depth?: number; direction?: 'upstream' | 'downstream' | 'both' } = {},
): string {
  return appendQuery('/api/v1/asset-dependencies', {
    versionId,
    depth: options.depth,
    direction: options.direction,
  })
}

export function assetImpactPath(assetId: string, versionId: string): string {
  return appendQuery(`/api/v1/assets/${enc(assetId)}/impact`, { versionId })
}

// ---- P0-3 Ontology ----

export const ontologyValidatePath = (): string => '/api/v1/ontologies/validate'
export const ontologyCompilePath = (): string => '/api/v1/ontologies/compile'
export const ontologyDraftsPath = (assetId: string): string => `/api/v1/assets/${enc(assetId)}/ontology-drafts`
export const ontologyDraftPath = (assetId: string, draftId: string): string =>
  `/api/v1/assets/${enc(assetId)}/ontology-drafts/${enc(draftId)}`
export const ontologyDraftCompilePath = (assetId: string, draftId: string): string =>
  `/api/v1/assets/${enc(assetId)}/ontology-drafts/${enc(draftId)}/compile`
export const ontologyDraftCompiledPath = (assetId: string, draftId: string): string =>
  `/api/v1/assets/${enc(assetId)}/ontology-drafts/${enc(draftId)}/compiled`

// ==================== 生命周期 / 发布门禁（纯投影） ====================

export const ASSET_LIFECYCLE_STATES = [
  'DRAFT',
  'VALIDATED',
  'FROZEN',
  'EVALUATED',
  'APPROVED',
  'PUBLISHED',
  'DEPRECATED',
] as const

export type AssetLifecycleState = (typeof ASSET_LIFECYCLE_STATES)[number]

const LIFECYCLE_LABELS: Record<string, string> = {
  DRAFT: '草稿',
  VALIDATED: '校验通过',
  FROZEN: '已冻结',
  EVALUATED: '已评估',
  APPROVED: '已审批',
  PUBLISHED: '已发布',
  DEPRECATED: '已废弃',
}

export function lifecycleLabel(state: string | null | undefined): string {
  if (!state) return '未知'
  const token = state.trim()
  if (token === 'deprecated' || token === '停用') return '已废弃（DEPRECATED）'
  if (token.toLowerCase() === 'archive' || token.toLowerCase() === 'archived' || token === '归档') return '未决，不写入新状态'
  return LIFECYCLE_LABELS[token] ?? token
}

/** 生命周期步进器的展示序：当前状态 index，已废弃单独标记为终态。 */
export function lifecycleIndex(state: string | null | undefined): number {
  const index = ASSET_LIFECYCLE_STATES.indexOf((state ?? '') as AssetLifecycleState)
  return index < 0 ? -1 : index
}

export type PublishReadinessInput = {
  lifecycleState?: string | null
  evalStatus?: string | null
  versionDigest?: string | null
  latestPassedRunDigest?: string | null
  deprecated?: boolean
  needsApproval?: boolean
  approvalId?: string | null
}

export type PublishReadiness = {
  publishable: boolean
  blockers: string[]
  /** 已发布时不再给主动作；页面显示只读历史。 */
  published: boolean
  deprecated: boolean
}

/**
 * 发布门禁投影：与 v1.ts publish 路由的真实条件保持一致
 * （`eval_status === 'passed'` 且存在同 content_digest 的 passed 评估），
 * 叠加 P0-2 生命周期事实。任何一项缺省都只作为「阻断原因」，不伪造通过。
 */
export function publishReadiness(input: PublishReadinessInput): PublishReadiness {
  const state = input.lifecycleState ?? null
  const deprecated = Boolean(input.deprecated) || state === 'DEPRECATED'
  const published = state === 'PUBLISHED'
  const blockers: string[] = []

  if (deprecated) blockers.push('该版本已废弃（DEPRECATED），不可再发布')
  if (published) blockers.push('该版本已发布（PUBLISHED），发布事实不可回退')
  if (!deprecated && !published) {
    if (state === null) blockers.push('无法读取生命周期投影（数据不可用）')
    else if (state === 'DRAFT' || state === 'VALIDATED') blockers.push('版本尚未冻结：需要先冻结为不可变 AssetVersion')
  }
  if (input.evalStatus !== 'passed') blockers.push('缺少通过的技术评估（eval_status ≠ passed）')
  if (input.versionDigest && input.latestPassedRunDigest && input.versionDigest !== input.latestPassedRunDigest) {
    blockers.push('通过评估绑定的 contentDigest 与当前版本不一致（评估已过期 STALE）')
  }
  if (input.needsApproval && !input.approvalId) blockers.push('该资产要求审批，但尚无审批事实（approvalId 缺失）')

  return { publishable: blockers.length === 0, blockers, published, deprecated }
}

export type CheckSummary = { total: number; passed: number; failed: number; warnings: number }

export function checksSummary(checks: AssetCheck[] | null | undefined): CheckSummary {
  const list = Array.isArray(checks) ? checks : []
  let passed = 0
  let warnings = 0
  for (const check of list) {
    if (check.passed) passed += 1
    else if (check.warning) warnings += 1
  }
  return { total: list.length, passed, failed: list.length - passed - warnings, warnings }
}

/** 评估是否 STALE：评估绑定的 digest 与版本 digest 不一致即为过期（不猜、不宽容）。 */
export function isEvaluationStale(runDigest: string | null | undefined, versionDigest: string | null | undefined): boolean {
  if (!runDigest || !versionDigest) return false
  return runDigest !== versionDigest
}

export type CatalogSummary = {
  total: number
  /** 服务端 totalCount 缺省时，total 只代表当前页——调用方必须据此调整文案。 */
  totalIsPageOnly: boolean
  byType: Array<{ key: string; count: number }>
  byStatus: Array<{ key: string; count: number }>
}

/** Overview 的最小真实聚合：只统计 API 已返回的目录行，不推算未返回数据。 */
export function summarizeCatalog(items: AssetDefinitionView[], totalCount?: number | null): CatalogSummary {
  const typeCounts = new Map<string, number>()
  const statusCounts = new Map<string, number>()
  for (const item of items) {
    const type = item.canonicalKind ?? item.canonical_kind ?? item.kind ?? 'unknown'
    const status = item.status ?? 'unknown'
    typeCounts.set(type, (typeCounts.get(type) ?? 0) + 1)
    statusCounts.set(status, (statusCounts.get(status) ?? 0) + 1)
  }
  const sortDesc = (map: Map<string, number>) =>
    [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([key, count]) => ({ key, count }))
  const usableTotal = typeof totalCount === 'number' && Number.isFinite(totalCount) ? totalCount : null
  return {
    total: usableTotal ?? items.length,
    totalIsPageOnly: usableTotal === null,
    byType: sortDesc(typeCounts),
    byStatus: sortDesc(statusCounts),
  }
}

// ==================== 结构化 diff（最小版本 Diff） ====================

export type DiffRow = { path: string; before: unknown; after: unknown }

/** 把 JSON 值摊平成 `$.a.b[0]` 路径表；数组与对象都展开，标量作为叶子。 */
export function flattenJson(value: unknown, path = '$', output: Record<string, unknown> = {}): Record<string, unknown> {
  if (Array.isArray(value)) {
    if (!value.length) output[path] = []
    else value.forEach((item, index) => flattenJson(item, `${path}[${index}]`, output))
    return output
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
    if (!entries.length) output[path] = {}
    else entries.forEach(([key, item]) => flattenJson(item, `${path}.${key}`, output))
    return output
  }
  output[path] = value
  return output
}

/** 路径级差异；before/after 未给出的键用 undefined 表示新增/删除。 */
export function diffJson(left: unknown, right: unknown): DiffRow[] {
  const before = flattenJson(left ?? null)
  const after = flattenJson(right ?? null)
  const paths = new Set([...Object.keys(before), ...Object.keys(after)])
  const rows: DiffRow[] = []
  for (const path of paths) {
    const a = before[path]
    const b = after[path]
    if (JSON.stringify(a) === JSON.stringify(b)) continue
    rows.push({ path, before: a, after: b })
  }
  return rows.sort((x, y) => x.path.localeCompare(y.path))
}

// ==================== 四层校验报告投影 ====================

export type LayerRow = { layer: 'schema' | 'semantic' | 'dependency' | 'ready'; label: string; state: string }

const LAYER_LABELS: Record<LayerRow['layer'], string> = {
  schema: 'L1 SCHEMA',
  semantic: 'L2 SEMANTIC',
  dependency: 'L3 DEPENDENCY',
  ready: 'L4 READY_FOR_BUILD',
}

/** 四层状态按固定顺序输出；缺层显示 SKIPPED（不伪装 PASS）。 */
export function layerRows(layers: Partial<OntologyLayers> | null | undefined): LayerRow[] {
  return (Object.keys(LAYER_LABELS) as LayerRow['layer'][]).map((layer) => ({
    layer,
    label: LAYER_LABELS[layer],
    state: layers?.[layer] ?? 'SKIPPED',
  }))
}

/** 校验失败时后端把完整 report 放进 `error.details.report`（ontology-api.ts compileFailure）。 */
export function reportFromError(error: unknown): OntologyReportView | null {
  if (!(error instanceof AssetApiError)) return null
  const details = error.details
  if (!details || typeof details !== 'object') return null
  const report = (details as Record<string, unknown>).report
  if (!report || typeof report !== 'object') return null
  const candidate = report as Record<string, unknown>
  if (!candidate.layers && !Array.isArray(candidate.diagnostics)) return null
  return candidate as unknown as OntologyReportView
}

/** 诊断排序：ERROR 在前，其次按 path/line 稳定排序，便于定位。 */
export function sortedDiagnostics(diagnostics: OntologyDiagnostic[] | null | undefined): OntologyDiagnostic[] {
  const list = Array.isArray(diagnostics) ? [...diagnostics] : []
  return list.sort((a, b) => {
    const severity = (x: OntologyDiagnostic) => (x.severity === 'ERROR' ? 0 : 1)
    return severity(a) - severity(b) || (a.line ?? 0) - (b.line ?? 0) || a.path.localeCompare(b.path)
  })
}

/** 类型 → 既有 Studio 页面视图 id：类型化 Definition 只做只读摘要，编辑回到既有 Studio。 */
export const TYPE_STUDIO_VIEW: Record<string, { view: string; label: string }> = {
  ontology: { view: 'ontology-studio', label: 'Ontology Studio（既有 OWL 工作台）' },
  tool: { view: 'tool-studio', label: 'Tool Studio' },
  skill: { view: 'skill-studio', label: 'Skill Studio' },
  knowledge: { view: 'knowledge-studio', label: 'Knowledge Studio' },
  schema: { view: 'schema-studio', label: 'Schema Studio' },
  connector: { view: 'connector-studio', label: 'Connector Studio' },
}

export function studioTargetFor(kind: string | null | undefined): { view: string; label: string } | null {
  if (!kind) return null
  return TYPE_STUDIO_VIEW[kind.toLowerCase()] ?? null
}

/** 短 digest：仅用于表格列；完整值仍通过 title/详情展示，不截断资产 ID。 */
export function shortDigest(digest: string | null | undefined, size = 18): string {
  if (!digest) return '—'
  return digest.length <= size ? digest : `${digest.slice(0, size)}…`
}

export function formatTime(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
}

// ==================== Registry ↔ URL 筛选同步（RG-1） ====================

export type RegistryUrlFilters = { q: string; kind: string; status: string; owner: string; tenantId: string }

export const EMPTY_REGISTRY_FILTERS: RegistryUrlFilters = { q: '', kind: '', status: '', owner: '', tenantId: '' }

/** 从 `location.search` 读取筛选；未知参数忽略，空值归零为「全部」。 */
export function readRegistryFilters(search: string | null | undefined): RegistryUrlFilters {
  const params = new URLSearchParams(search ?? '')
  const read = (key: string): string => (params.get(key) ?? '').trim()
  return { q: read('q'), kind: read('kind'), status: read('status'), owner: read('owner'), tenantId: read('tenantId') }
}

/** 写回筛选（不含 `?`）；空值不写入，保持 URL 可读且可分享。 */
export function writeRegistryFilters(filters: Partial<RegistryUrlFilters>): string {
  const params = new URLSearchParams()
  for (const key of ['q', 'kind', 'status', 'owner', 'tenantId'] as const) {
    const value = (filters[key] ?? '').trim()
    if (value) params.set(key, value)
  }
  return params.toString()
}

/** Registry 筛选 → 服务端 catalog 查询（空值表示「全部」，不下发该参数）。 */
export function registryCatalogFilters(filters: Partial<RegistryUrlFilters>, cursor: string | null, limit = 50): AssetCatalogFilters {
  return {
    q: filters.q,
    kind: filters.kind,
    status: filters.status,
    owner: filters.owner,
    tenantId: filters.tenantId,
    cursor,
    limit,
  }
}

