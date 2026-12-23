// DELIV Session 交付页：按 DSHResource 列出交付会话（只读）+ 交付投影 + 签名 SessionManifest 与交付链证据。
// 契约：.tasks/review/EAAGP-004-v2/architect/execution-pool-and-dsh-registration.md + ready-evidence-schema.md（E-01～E-03）
// 真实 API：/api/v1/market/dsh/resources、/api/v1/market/sessions（governance/src/delivery/session-api.ts）
// UI 草案（P11 / §2.3 / §3.5）：Assigned/待装载 ≠ Loaded/Ready；LOAD_FAILED 显示失败原因或「未记录/原因未知」；
// Grant 只是使用权，不等于数据权限（数据/工具访问仍需 PDP/PEP）；本页只读，不创建/装载/终止会话。
import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { Metrics, PageHeading, StatusTag } from './PlatformCommon'
import { EmptyBlock, ErrorBlock, Field, FieldGrid, LoadingBlock } from './PlatformStates'
import { AttestationHealthBadge } from './AttestationHealthBadge'
import { describeAttestationHealth } from '@/types/attestationHealth'
import type { AttestationHealth } from '@/types/attestationHealth'
import {
  formatDateTime,
  formatFailureReason,
  redactManifestNonce,
  sessionDeliveryEvidence,
  sessionDeliveryProjection,
  sessionFailureReason,
  shortDigest,
} from './market-utils'
import type { DeliveryStatusProjection } from './market-utils'
import type { PlatformView } from '@/types/platform'

const SESSION_STATUSES = [
  'SESSION_CREATING', 'MANIFEST_READY', 'LOADING', 'READY', 'DEGRADED_READY', 'LOAD_FAILED',
  'ACTIVE', 'TERMINATION_REQUESTED', 'TERMINATING', 'TERMINATED', 'OFFLINE_HALTED',
] as const
const PENDING_STATUSES = ['SESSION_CREATING', 'MANIFEST_READY', 'LOADING'] as const
const NOT_RECORDED = '未记录'

// 真实 wire shape（governance/src/flt-dsh-resource.ts listItem / DshResourceSnapshot；
// governance/src/delivery/session-api.ts manifestSummary / E-02 manifest 响应）。
type ResourceAttestation = {
  digest?: string | null
  state?: string | null
  version?: number | null
  attestedAt?: string | null
  expiresAt?: string | null
}
type ResourceOption = {
  resourceId: string | null
  tenantId: string
  nodeId?: string | null
  runtimeInstanceId: string
  displayName: string | null
  fleetTags?: string[]
  runtime?: Record<string, unknown>
  registrationStatus: string | null
  attestation?: ResourceAttestation | null
  health?: string | null
  capacity?: Record<string, unknown> | null
  acceptNewTasks?: boolean | null
  lastSeen?: string | null
  legacyInstance?: boolean
  revision?: number | null
}
type SessionSummary = {
  sessionId: string
  status: string
  tenantId: string
  manifestRef: string
  expiresAt: string | null
  resourceId: string
}
type LeaseInfo = {
  leaseId?: string | null
  nonce?: string | null
  sequence?: number | null
  status?: string | null
  issuedAt?: string | null
  expiresAt?: string | null
  renewAfter?: string | null
  leaseGeneration?: number | null
  lastRenewedAt?: string | null
  renewalGraceUntil?: string | null
}
type GrantBinding = {
  grantId: string
  status: string
  expiresAt: string | null
}
type SessionResourceSnapshot = {
  resourceId?: string | null
  tenantId?: string | null
  status?: string | null
  registrationStatus?: string | null
  attestationDigest?: string | null
  attestationExpiresAt?: string | null
  attestationState?: string | null
  /** P11-140/153 E-02 响应快照的 item-153 attestation；旧响应无嵌套字段。 */
  attestation?: AttestationHealth | null
  runtimeVersion?: string | null
  nodeKeyId?: string | null
  ownerUserId?: string | null
}
type SessionManifestResponse = {
  manifest: Record<string, unknown>
  session: {
    sessionId: string
    tenantId: string
    status: string
    sessionManifestDigest: string
    revocationEpoch: number
    manifestStatus: string
    lease: LeaseInfo
    grant: GrantBinding | null
    resource: SessionResourceSnapshot | null
  }
  lease: LeaseInfo
  serverTime: string
}

const sessionPath = (sessionId: string) => `/api/v1/market/sessions/${encodeURIComponent(sessionId)}`

type ReadonlyQueryState<T> = {
  data: T | null
  loading: boolean
  error: string | null
  reload: () => void
}

type ReadonlyQueryResult<T> = { key: string; data: T | null; error: string | null }

/** 页面本地只读请求 hook：保留 HTTP 状态与 API 错误包络的 code/message，并在路径切换时正确进入 Loading。 */
function useReadonlyQuery<T>(path: string | null): ReadonlyQueryState<T> {
  const [tick, setTick] = useState(0)
  const [result, setResult] = useState<ReadonlyQueryResult<T> | null>(null)
  const key = path ? `${tick}:${path}` : null

  useEffect(() => {
    if (!path || !key) return
    let cancelled = false
    const read = async () => {
      const response = await fetch(path)
      if (!response.ok) {
        let detail = `HTTP ${response.status}`
        try {
          const body = await response.json() as { error?: { code?: unknown; message?: unknown } }
          const code = typeof body?.error?.code === 'string' ? body.error.code : ''
          const message = typeof body?.error?.message === 'string' ? body.error.message : ''
          if (code || message) detail = `HTTP ${response.status}${code ? ` ${code}` : ''}${message ? `：${message}` : ''}`
        } catch {
          // 非 JSON 错误体保留 HTTP 状态，不伪造错误内容。
        }
        throw new Error(detail)
      }
      return await response.json() as T
    }
    read()
      .then((data) => {
        if (!cancelled) setResult({ key, data, error: null })
      })
      .catch((reason: unknown) => {
        if (!cancelled) setResult({ key, data: null, error: reason instanceof Error ? reason.message : String(reason) })
      })
    return () => { cancelled = true }
  }, [path, key])

  const current = key && result?.key === key ? result : null
  return {
    data: path && current ? current.data : null,
    loading: Boolean(path) && !current,
    error: path && current ? current.error : null,
    reload: () => setTick((value) => value + 1),
  }
}

function orMissing(value: string | null | undefined): string {
  return value && value.trim() ? value : NOT_RECORDED
}

function recordedDateTime(value: string | null | undefined): string {
  if (!value) return NOT_RECORDED
  const formatted = formatDateTime(value)
  return formatted === '—' ? NOT_RECORDED : formatted
}

function recordedDigest(value: string | null | undefined): string {
  const text = value?.trim()
  return text ? shortDigest(text, 40) : NOT_RECORDED
}

function describeApiError(error: string, subject: string): string {
  const status = /HTTP (\d{3})/.exec(error)?.[1]
  if (status === '401') return `${subject}：${error}（未登录或会话失效，真实 API 拒绝，不伪造数据）`
  if (status === '403') return `${subject}：${error}（无权限或 PDP/PEP 拒绝，不伪造数据）`
  if (status === '404') return `${subject}：${error}（资源或会话不存在，或无权访问）`
  return `${subject}：${error}`
}

function loadingConclusion(projection: DeliveryStatusProjection): string {
  switch (projection.stage) {
    case 'LOADED': return '已装载（READY）'
    case 'DEGRADED': return '已装载但降级（DEGRADED_READY）'
    case 'FAILED': return '装载失败（LOAD_FAILED）'
    case 'ASSIGNED': return '尚未装载/未确认就绪（Assigned/待装载）'
    default: return '非 Ready 装载结论（按真实状态显示，不推断）'
  }
}

function ReadonlyNavButton({ label, target, onNavigate }: { label: string; target: PlatformView; onNavigate?: (view: PlatformView) => void }) {
  if (!onNavigate) return null
  return <button className="button button--secondary button--small" onClick={() => onNavigate(target)}>查看 {label}（只读）</button>
}

function Section({ eyebrow, title, aside, children }: { eyebrow: string; title: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return <>
    <div className="section-heading"><div><span className="eyebrow">{eyebrow}</span><h3>{title}</h3></div>{aside}</div>
    {children}
  </>
}

export function DeliverySessionsPage({ onNotify, onNavigate }: { onNotify: (message: string) => void; onNavigate?: (view: PlatformView) => void }) {
  const [resourceId, setResourceId] = useState('')
  const [tenantId, setTenantId] = useState('default')
  const [status, setStatus] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const resources = useReadonlyQuery<{ items: ResourceOption[] }>('/api/v1/market/dsh/resources?limit=100')
  const options = useMemo(() => (resources.data?.items ?? []).filter((item): item is ResourceOption & { resourceId: string } => Boolean(item.resourceId)), [resources.data])
  const selectedResource = useMemo(() => options.find((item) => item.resourceId === resourceId) ?? null, [options, resourceId])

  const listPath = useMemo(() => {
    if (!resourceId) return null
    const params = new URLSearchParams({ resourceId, limit: '100' })
    if (tenantId.trim()) params.set('tenantId', tenantId.trim())
    if (status) params.set('status', status)
    return `/api/v1/market/sessions?${params.toString()}`
  }, [resourceId, tenantId, status])

  const sessions = useReadonlyQuery<{ items: SessionSummary[]; nextCursor: string | null }>(listPath)
  const items = useMemo(() => sessions.data?.items ?? [], [sessions.data])
  const activeId = selectedId ?? items[0]?.sessionId ?? null
  const detail = useReadonlyQuery<SessionManifestResponse>(activeId ? `${sessionPath(activeId)}/manifest` : null)
  const active = detail.data && detail.data.session.sessionId === activeId ? detail.data : null
  const activeSummary = items.find((item) => item.sessionId === activeId) ?? null

  const pickResource = (nextId: string) => {
    setResourceId(nextId)
    setSelectedId(null)
    const found = options.find((item) => item.resourceId === nextId)
    if (found) setTenantId(found.tenantId)
  }

  const pending = items.filter((item) => (PENDING_STATUSES as readonly string[]).includes(item.status)).length
  const ready = items.filter((item) => item.status === 'READY').length
  const degraded = items.filter((item) => item.status === 'DEGRADED_READY').length
  const failed = items.filter((item) => item.status === 'LOAD_FAILED').length

  const refresh = () => {
    resources.reload()
    sessions.reload()
    detail.reload()
    onNotify('会话列表已刷新')
  }

  const activeStatus = active?.session.status ?? activeSummary?.status ?? null
  const activeProjection = sessionDeliveryProjection(activeStatus)
  const failureReason = sessionFailureReason(active?.session, activeSummary, active?.manifest, active)
  const evidence = sessionDeliveryEvidence({
    summary: activeSummary,
    session: active?.session,
    manifest: active?.manifest,
  })
  const renderedManifest = active ? redactManifestNonce(active.manifest) : null
  const grantStatus = orMissing(active?.session.grant?.status)
  const sessionResource = active?.session.resource && typeof active.session.resource === 'object'
    ? active.session.resource
    : null
  const hasNestedAttestation = Boolean(sessionResource?.attestation)
  const resourceAttestation = describeAttestationHealth(sessionResource?.attestation)
  const resourceText = sessionResource
    ? JSON.stringify(sessionResource).slice(0, 120)
    : NOT_RECORDED

  return <section className="platform-page" data-view="delivery-sessions">
    <PageHeading
      workspace="运行中心"
      eyebrow="SESSION DELIVERY / DELIV"
      title="交付会话"
      description="只读查看按 DSHResource 列出的会话交付链：Assigned/待装载不等于 Loaded/Ready；Grant 只是使用权，不等于数据权限。会话由人类 SSO + Grant + 资源门禁创建，控制台不代节点创建、装载或终止会话。"
      secondary="刷新会话"
      onSecondary={refresh}
    />
    <Metrics items={[
      { label: '本页会话', value: String(items.length), note: resourceId ? '按资源过滤' : '请先选择资源' },
      { label: '待装载（未就绪）', value: String(pending), note: 'SESSION_CREATING / MANIFEST_READY / LOADING · 非 Ready' },
      { label: '已装载 Ready', value: String(ready), note: 'READY（不含 DEGRADED_READY）' },
      { label: '降级就绪', value: String(degraded), note: 'DEGRADED_READY（降级装载）', alert: degraded > 0 },
      { label: '装载失败', value: String(failed), note: 'LOAD_FAILED', alert: failed > 0 },
    ]} />

    <div className="filter-bar">
      <label className="filter-bar__wide">DSHResource（必选）
        <select value={resourceId} onChange={(event) => pickResource(event.target.value)} aria-label="选择 DSHResource">
          <option value="">选择已注册资源…</option>
          {options.map((item) => <option key={item.resourceId} value={item.resourceId}>{item.displayName ?? item.resourceId} · {item.tenantId}</option>)}
        </select>
      </label>
      <label>租户（资源绑定租户）
        <input value={tenantId} onChange={(event) => setTenantId(event.target.value)} aria-label="租户" />
      </label>
      <label>会话状态
        <select value={status} onChange={(event) => setStatus(event.target.value)} aria-label="会话状态筛选">
          <option value="">全部状态（未筛选）</option>
          {SESSION_STATUSES.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
      </label>
      <div className="filter-bar__actions">
        <button className="button button--secondary" onClick={() => { sessions.reload(); detail.reload() }}><RefreshCw size={13} />刷新</button>
      </div>
    </div>

    {resourceId && selectedResource && <Section
      eyebrow="RESOURCE DIRECTORY / FLT"
      title={`资源目录 Attestation：${selectedResource.displayName ?? selectedResource.resourceId}`}
      aside={<StatusTag value={orMissing(selectedResource.attestation?.state)} />}
    >
      <FieldGrid>
        <Field label="registry.registrationStatus" value={orMissing(selectedResource.registrationStatus)} />
        <Field label="registry.attestation.state" value={orMissing(selectedResource.attestation?.state)} />
        <Field label="registry.attestation.expiresAt" value={recordedDateTime(selectedResource.attestation?.expiresAt)} />
        <Field label="registry.attestation.attestedAt" value={recordedDateTime(selectedResource.attestation?.attestedAt)} />
        <Field label="registry.attestation.digest" value={recordedDigest(selectedResource.attestation?.digest)} mono />
      </FieldGrid>
      <p className="hint">来自 GET /api/v1/market/dsh/resources 的资源目录字段；按真实返回展示注册状态与 attestation，缺失显示「未记录」，不推断有效性。</p>
    </Section>}

    {resources.error && <ErrorBlock message={describeApiError(resources.error, '资源目录读取失败')} onRetry={resources.reload} />}
    {resources.loading && !resources.data && !resources.error && <LoadingBlock label="正在读取 DSHResource 注册资源…" />}
    {!resources.loading && !resources.error && resources.data && !options.length && <EmptyBlock title="暂无已注册 DSHResource" description="资源目录为空；会话列表按资源寻址，无法选择资源或枚举会话。控制台不创建资源或会话，也不展示模拟记录。" />}
    {!resources.loading && !resources.error && options.length > 0 && !resourceId && <EmptyBlock title="先选择 DSHResource" description="会话列表按资源寻址（GET /api/v1/market/sessions?resourceId=…），控制台不提供跨资源或全局会话枚举。资源列表来自真实注册记录。" />}

    {resourceId && sessions.loading && !sessions.data && <LoadingBlock label="正在读取该资源的会话…" />}
    {resourceId && sessions.error && <ErrorBlock message={describeApiError(sessions.error, '会话读取失败')} onRetry={sessions.reload} />}
    {resourceId && !sessions.loading && !sessions.error && sessions.data && !items.length && <EmptyBlock title="该资源暂无匹配会话" description="当前筛选下没有待装载或已装载会话；会话由人类以 Grant 创建（E-01），控制台不代节点生成、装载或终止会话。" />}

    {resourceId && !sessions.error && !!items.length && <div className="task-workspace">
      <div className="task-list">
        {items.map((item) => {
          const projection = sessionDeliveryProjection(item.status)
          const itemFailure = projection.stage === 'FAILED' ? sessionFailureReason(item) : null
          const itemAssignmentId = sessionDeliveryEvidence({ summary: item }).assignmentId
          return <button
            key={item.sessionId}
            className={activeId === item.sessionId ? 'task-item is-active' : 'task-item'}
            onClick={() => setSelectedId(item.sessionId)}
          >
            <div className="task-item-top"><code>{item.sessionId}</code><StatusTag value={projection.badge} /></div>
            <strong>manifest {shortDigest(item.manifestRef, 30)}</strong>
            <div><span>{formatDateTime(item.expiresAt)}</span><span>{item.tenantId}</span></div>
            <div><span>resourceId {orMissing(item.resourceId)}</span></div>
            <div><span>assignmentId {orMissing(itemAssignmentId)}</span></div>
            {itemFailure && <div><span>失败原因：{formatFailureReason(itemFailure)}</span></div>}
          </button>
        })}
      </div>
      <section className="task-detail">
        {active ? <>
          <div className="task-detail-head">
            <div>
              <span className="eyebrow">SESSION MANIFEST / {active.session.status}</span>
              <h2>{active.session.sessionId}</h2>
              <div><StatusTag value={activeProjection.badge} /><StatusTag value={active.session.manifestStatus} /><span>revocationEpoch {active.session.revocationEpoch}</span></div>
            </div>
            <button className="button button--secondary button--small" onClick={detail.reload}><RefreshCw size={13} />刷新 Manifest</button>
          </div>
          <p className="hint">会话 {activeSummary?.sessionId ?? active.session.sessionId} · 服务端时间 {formatDateTime(active.serverTime)} · manifest 引用 {activeSummary?.manifestRef ?? '—'}</p>

          <Section eyebrow="DELIVERY PROJECTION" title={`交付投影：${activeProjection.meaning}`} aside={<StatusTag value={activeProjection.badge} />}>
            <FieldGrid>
              <Field label="sessionStatus" value={active.session.status} mono />
              <Field label="交付投影" value={activeProjection.meaning} />
              <Field label="装载结论" value={loadingConclusion(activeProjection)} />
            </FieldGrid>
            <p className="hint">Assigned/待装载（MANIFEST_READY / LOADING / SESSION_CREATING 等）不等于 Loaded/Ready；只有 READY / DEGRADED_READY 表示已装载（DEGRADED_READY 明示降级）。</p>
          </Section>

          {activeProjection.stage === 'FAILED' && <Section eyebrow="LOAD FAILURE" title="装载失败原因" aside={<StatusTag value={activeProjection.badge} />}>
            <FieldGrid>
              <Field label="失败 code" value={failureReason.code ?? NOT_RECORDED} mono />
              <Field label="失败 message" value={failureReason.message ?? NOT_RECORDED} />
            </FieldGrid>
            {failureReason.recorded
              ? <p className="hint">失败原因来自真实 API 返回（code/message）；状态保持 LOAD_FAILED，不冒充 Ready。本页不提供装载、重试或终止写操作。</p>
              : <p className="hint">未记录（原因未知）：API 当前会话/Manifest 未返回失败 code 或 message，控制台不编造失败原因，也不冒充 Ready。</p>}
          </Section>}

          <Section eyebrow="DIGEST" title="Manifest digest 与状态" aside={<StatusTag value={active.session.manifestStatus} />}>
            <FieldGrid>
              <Field label="sessionManifestDigest" value={shortDigest(active.session.sessionManifestDigest, 40)} mono />
              <Field label="manifestStatus" value={active.session.manifestStatus} />
              <Field label="sessionStatus" value={active.session.status} />
              <Field label="tenantId" value={active.session.tenantId} mono />
              <Field label="expiresAt" value={formatDateTime(activeSummary?.expiresAt)} />
              <Field label="revocationEpoch" value={String(active.session.revocationEpoch)} mono />
            </FieldGrid>
          </Section>

          <Section eyebrow="LEASE" title="装载租约" aside={<StatusTag value={active.lease?.status ?? active.session.lease?.status ?? 'UNKNOWN'} />}>
            <FieldGrid>
              <Field label="leaseId" value={active.lease?.leaseId ?? active.session.lease?.leaseId} mono />
              <Field label="sequence" value={String(active.lease?.sequence ?? active.session.lease?.sequence ?? '—')} mono />
              <Field label="nonce" value={active.lease?.nonce ? '已下发（控制台不回显）' : '—'} />
              <Field label="issuedAt / expiresAt" value={`${formatDateTime(active.lease?.issuedAt ?? active.session.lease?.issuedAt)} / ${formatDateTime(active.lease?.expiresAt ?? active.session.lease?.expiresAt)}`} />
              <Field label="renewAfter" value={formatDateTime(active.lease?.renewAfter ?? active.session.lease?.renewAfter)} />
            </FieldGrid>
          </Section>

          <Section eyebrow="GRANT BINDING" title="会话绑定 Grant" aside={<StatusTag value={grantStatus} />}>
            <div className="platform-notice"><AlertTriangle size={15} /><span>Grant 只是使用权，不等于数据权限（数据/工具访问仍需 PDP/PEP）。</span></div>
            <FieldGrid>
              <Field label="grantId" value={orMissing(active.session.grant?.grantId ?? evidence.grantId)} mono />
              <Field label="grantEffectiveStatus" value={grantStatus} />
              <Field label="grantExpiresAt" value={recordedDateTime(active.session.grant?.expiresAt)} />
              <Field label="resource" value={resourceText} mono />
            </FieldGrid>
          </Section>

          <Section
            eyebrow="RESOURCE SNAPSHOT / E-02"
            title="会话资源与 Attestation 快照"
            aside={hasNestedAttestation
              ? <AttestationHealthBadge health={resourceAttestation} />
              : <StatusTag value={orMissing(sessionResource?.attestationState)} />}
          >
            <FieldGrid>
              <Field label="session.resource.resourceId" value={orMissing(sessionResource?.resourceId)} mono />
              <Field label="session.resource.tenantId" value={orMissing(sessionResource?.tenantId)} mono />
              <Field label="session.resource.status" value={orMissing(sessionResource?.status)} />
              <Field label="session.resource.registrationStatus" value={orMissing(sessionResource?.registrationStatus)} />
              <Field label="session.resource.attestation.state" value={<AttestationHealthBadge health={resourceAttestation} />} />
              <Field label="session.resource.attestation.expiresAt" value={resourceAttestation.expiresAtLabel} mono />
              <Field label="session.resource.attestation.valid" value={resourceAttestation.validLabel} mono />
              <Field label="session.resource.attestationState" value={orMissing(sessionResource?.attestationState)} />
              <Field label="session.resource.attestationExpiresAt" value={recordedDateTime(sessionResource?.attestationExpiresAt)} />
              <Field label="session.resource.attestationDigest" value={recordedDigest(sessionResource?.attestationDigest)} mono />
              <Field label="session.resource.runtimeVersion" value={orMissing(sessionResource?.runtimeVersion)} mono />
              <Field label="session.resource.nodeKeyId" value={orMissing(sessionResource?.nodeKeyId)} mono />
              <Field label="session.resource.ownerUserId" value={orMissing(sessionResource?.ownerUserId)} mono />
            </FieldGrid>
            <p className="hint">来自 E-02 Manifest 响应的 session.resource（会话快照），与资源目录当前登记状态可能不同。attestation.state/expiresAt/valid 只按服务端返回展示：attestationDigest 非空不代表有效，不从 digest 或 expiresAt 推断；state=null 或嵌套 attestation 缺失（旧响应）显示「未记录」，既有扁平字段保留回退展示。registrationStatus 单独表达，SUSPENDED 不等同于 REVOKED。</p>
          </Section>

          <Section eyebrow="DELIVERY CHAIN / READ-ONLY" title="交付链证据与只读引用" aside={<code>只读</code>}>
            <FieldGrid>
              <Field label="assignmentId" value={orMissing(evidence.assignmentId)} mono />
              <Field label="resourceId" value={orMissing(evidence.resourceId)} mono />
              <Field label="grantId" value={orMissing(evidence.grantId)} mono />
              <Field label="releaseId" value={orMissing(evidence.releaseId)} mono />
              <Field label="releaseManifestId" value={orMissing(evidence.releaseManifestId)} mono />
              <Field label="buildArtifactId" value={orMissing(evidence.buildArtifactId)} mono />
            </FieldGrid>
            <div className="build-actions">
              {evidence.grantId && <ReadonlyNavButton label="Grant" target="grants" onNavigate={onNavigate} />}
              {evidence.releaseId && <ReadonlyNavButton label="Release" target="releases" onNavigate={onNavigate} />}
              {evidence.buildArtifactId && <ReadonlyNavButton label="BuildArtifact" target="builds" onNavigate={onNavigate} />}
              {evidence.resourceId && <ReadonlyNavButton label="DSHResource" target="dsh-resources" onNavigate={onNavigate} />}
              {evidence.assignmentId && <ReadonlyNavButton label="Assignment" target="assignments" onNavigate={onNavigate} />}
            </div>
            <p className="hint">
              Assignment 与 Session 关联仅按 DTO/摘要真实字段显示；缺失即「未记录」，不推断。
              {onNavigate ? '证据 ID 可跳转到对应只读页面；' : '当前未提供页面跳转，仅显示只读 ID/引用；'}
              本页不提供创建、装载或终止会话的写操作。
            </p>
          </Section>

          <Section eyebrow="SESSION MANIFEST" title="签名 Manifest 正文" aside={<code>只读证据</code>}>
            <pre className="json-view">{JSON.stringify(renderedManifest, null, 2)}</pre>
            <p className="hint">E-03 Ready 证据只能由会话绑定资源提交；控制台不代理 Ready 回传，也不展示 lease nonce 等装载密钥。</p>
          </Section>
        </> : <>
          {detail.error && <ErrorBlock message={describeApiError(detail.error, 'SessionManifest 读取失败')} onRetry={detail.reload} />}
          {detail.loading && <LoadingBlock label="正在读取 SessionManifest…" />}
          {!detail.loading && !detail.error && <p className="hint">选择左侧会话查看交付投影、manifest digest、租约、Grant 绑定与交付链证据（只读）。</p>}
        </>}
      </section>
    </div>}
  </section>
}
