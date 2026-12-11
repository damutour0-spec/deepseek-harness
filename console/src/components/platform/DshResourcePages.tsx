// FLT DSHResource 管理页：列表/筛选/详情 + attestation 证据 + 暂停 + 吊销请求。
// 契约：.tasks/review/EAAGP-004-v2/architect/execution-pool-and-dsh-registration.md（R-01～R-10）
// 真实 API：/api/v1/market/dsh/resources（governance/src/flt-dsh-resource.ts、sec-resource-revocation.ts）
import { useMemo, useState } from 'react'
import { Pause, RefreshCw, ShieldCheck, XCircle } from 'lucide-react'
import { Metrics, PageHeading, StatusTag } from './PlatformCommon'
import { EmptyBlock, ErrorBlock, Field, FieldGrid, LoadingBlock } from './PlatformStates'
import { ago, formatDateTime, formatSeconds, shortDigest } from './market-utils'
import { post } from '@/api'
import { useFetch } from '@/hooks'

const REGISTRATION_STATUSES = ['PENDING', 'REGISTERED', 'SUSPENDED', 'REVOKED'] as const
const ATTESTATION_FILTERS = ['valid', 'expiring', 'expired', 'missing'] as const
const HEALTH_STATES = ['ONLINE', 'UNREACHABLE', 'DRIFT', 'ATTEST_EXPIRING', 'ATTEST_EXPIRED', 'ATTEST_INVALID', 'UNKNOWN'] as const

type Attestation = { digest: string | null; state: string; version: number; attestedAt: string | null; expiresAt: string | null }
type Capacity = {
  maxConcurrentRuns: number | null
  slots: number | null
  globalActiveRuns: number | null
  queueDepth: number | null
  sessionReserved: number | null
  sessionReservedSource?: string | null
  freeGlobal: number | null
} | null
type ResourceItem = {
  resourceId: string | null
  tenantId: string
  nodeId: string
  runtimeInstanceId: string
  displayName: string | null
  fleetTags: string[]
  runtime: { type?: string; version?: string; capabilities?: string[] }
  registrationStatus: string | null
  attestation: Attestation
  health: string
  capacity: Capacity
  acceptNewTasks: boolean | null
  lastSeen: string | null
  legacyInstance: boolean
  revision: number | null
}
type ResourceDetail = {
  resourceId: string
  tenantId: string
  nodeId: string
  runtimeInstanceId: string
  displayName: string | null
  fleetTags: string[]
  runtime: Record<string, unknown>
  registration: {
    status: string
    enrolledAt: string | null
    certificateFingerprint: string | null
    nodeKeyId: string | null
    tenantBinding: string
    attestationDigest: string | null
    attestedAt: string | null
    attestationExpiresAt: string | null
    attestationState: string
    attestationVersion: number
    complianceClaims: unknown[]
    suspendedReason: string | null
    suspendedReasonClass: string | null
    revokedReason: string | null
    revokedAt: string | null
  }
  health: { state: string; lastSeen: string | null; lastSeenAgeSec: number | null; drift: string | null; driftReason: string | null; asOf: string }
  capacity: (Capacity & { observed?: unknown; observedAt?: string | null }) | null
  assignments: Array<{ assignmentId: string; state: string; acceptNewTasks: boolean; observedAcceptNewTasks: boolean | null }>
  observedAssignments: unknown[]
  observedSessionLeases: unknown[]
  gateDecision: { eligible: boolean; reasonCode: string | null; retryable: boolean; checks: Array<{ code: string; ok: boolean; evaluated: boolean; detail?: string }> }
  legacyInstance: boolean
  revision: number
  createdAt: string | null
  updatedAt: string | null
}
type AttestationHistoryEntry = {
  attestationId: string
  at: string
  result: string
  digest: string
  attestedAt: string | null
  expiresAt: string | null
  version: number
  challengeId: string | null
  errorClass?: string | null
  errorCode?: string | null
  note?: string | null
}
type AttestationView = {
  resourceId: string
  tenantId: string
  policy: { ttlSeconds: number; renewAheadSeconds: number; heartbeatIntervalSeconds: number }
  attestation: {
    digest: string
    state: string
    version: number
    attestedAt: string | null
    expiresAt: string | null
    nextDueAt: string | null
    remainingSeconds: number | null
    challenge: string | null
    complianceClaims: unknown[]
    complianceMode: string
  }
  history: AttestationHistoryEntry[]
  asOf: string
}

const resourcePath = (resourceId: string) => `/api/v1/market/dsh/resources/${encodeURIComponent(resourceId)}`
const describe = (error: unknown) => error instanceof Error ? error.message : String(error)

export function DshResourcesPage({ onNotify }: { onNotify: (message: string) => void }) {
  const [status, setStatus] = useState('ALL')
  const [attestation, setAttestation] = useState('ALL')
  const [health, setHealth] = useState('ALL')
  const [query, setQuery] = useState('')
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [suspendReason, setSuspendReason] = useState('')
  const [suspendClass, setSuspendClass] = useState('MAINTENANCE')
  const [suspendIncident, setSuspendIncident] = useState('')
  const [revokeReason, setRevokeReason] = useState('')
  const [revokeNote, setRevokeNote] = useState('')
  const [revokeIncident, setRevokeIncident] = useState('')
  const [lastRequest, setLastRequest] = useState<string | null>(null)

  const listPath = useMemo(() => {
    const params = new URLSearchParams({ limit: '100' })
    if (status !== 'ALL') params.set('status', status)
    if (attestation !== 'ALL') params.set('attestation', attestation)
    if (health !== 'ALL') params.set('health', health)
    if (query.trim()) params.set('q', query.trim())
    return `/api/v1/market/dsh/resources?${params.toString()}`
  }, [status, attestation, health, query])

  const resources = useFetch<{ items: ResourceItem[]; nextCursor: string | null; asOf: string }>(listPath)
  const items = useMemo(() => resources.data?.items ?? [], [resources.data])
  const activeItem = items.find((item) => (item.resourceId ?? item.runtimeInstanceId) === selectedKey) ?? items[0] ?? null
  const activeKey = activeItem?.resourceId ?? activeItem?.runtimeInstanceId ?? null
  const resourceId = activeItem?.resourceId ?? null
  const detail = useFetch<ResourceDetail>(resourceId ? resourcePath(resourceId) : null)
  const attestationView = useFetch<AttestationView>(resourceId ? `${resourcePath(resourceId)}/attestation` : null)
  const active = detail.data && detail.data.resourceId === resourceId ? detail.data : null

  const gateAvailable = items.filter((item) => item.registrationStatus === 'REGISTERED' && ['VALID', 'EXPIRING'].includes(item.attestation.state)).length
  const pending = items.filter((item) => item.registrationStatus === 'PENDING').length
  const expired = items.filter((item) => ['EXPIRED_TIMELINESS', 'INVALID_SECURITY', 'UNKNOWN'].includes(item.attestation.state)).length

  const run = async (label: string, action: () => Promise<void>) => {
    setBusy(true)
    try { await action() } catch (error) { onNotify(`${label}失败：${describe(error)}`) } finally { setBusy(false) }
  }

  const suspend = () => run('暂停', async () => {
    if (!resourceId || !active) throw new Error('请先选择资源')
    if (!suspendReason.trim()) throw new Error('请填写暂停理由')
    if (suspendClass === 'SECURITY' && !suspendIncident.trim()) throw new Error('SECURITY 暂停必须填写 securityIncidentId')
    await post(resourcePath(resourceId) + '/suspend', {
      reason: suspendReason.trim(),
      reasonClass: suspendClass,
      securityIncidentId: suspendClass === 'SECURITY' ? suspendIncident.trim() : null,
      expectedRevision: active.revision,
    })
    setSuspendReason(''); setSuspendIncident(''); setLastRequest(null)
    resources.reload(); detail.reload(); attestationView.reload()
    onNotify(`资源 ${resourceId} 已暂停（${suspendClass}），不再接收新任务`)
  })

  const requestRevocation = () => run('提交吊销请求', async () => {
    if (!resourceId) throw new Error('请先选择资源')
    if (!revokeReason.trim()) throw new Error('请填写吊销理由')
    if (!revokeIncident.trim()) throw new Error('吊销请求必须引用已存在的安全事件 id（S-D）')
    const result = await post<{ status: string; resourceState: string; revocationRequestId: string; payloadHash: string; expiresAt: string }>(
      resourcePath(resourceId) + '/revoke',
      {
        reason: revokeReason.trim(),
        reasonNote: revokeNote.trim() || null,
        securityIncidentId: revokeIncident.trim(),
        expectedRevision: active?.revision ?? null,
        confirmResourceId: resourceId,
      },
    )
    setLastRequest(`吊销请求 ${result.revocationRequestId} 已提交（${result.status}），资源状态 ${result.resourceState}；审批链 15 分钟内有效，expiresAt ${formatDateTime(result.expiresAt)}`)
    setRevokeReason(''); setRevokeNote(''); setRevokeIncident('')
    resources.reload(); detail.reload()
    onNotify(`吊销请求 ${result.revocationRequestId} → ${result.status}（审批通过后资源才转 REVOKED）`)
  })

  return <section className="platform-page" data-view="dsh-resources">
    <PageHeading
      workspace="运行中心"
      eyebrow="DSH RESOURCE / FLT"
      title="DSHResource 注册资源"
      description="资源注册与 attestation 是会话门禁的事实来源：PENDING 不可用，attestation 过期即 fail-closed；暂停立即拒绝新任务，吊销必须经 SEC 审批。"
    />
    <Metrics items={[
      { label: '本页资源', value: String(items.length), note: '含 PENDING / SUSPENDED / REVOKED' },
      { label: '门禁可用', value: String(gateAvailable), note: 'REGISTERED 且 attestation 有效' },
      { label: '待注册', value: String(pending), note: 'PENDING', alert: pending > 0 },
      { label: 'attestation 失效', value: String(expired), note: '过期 / 安全无效 / 未知', alert: expired > 0 },
    ]} />

    <div className="filter-bar">
      <label>注册状态
        <select value={status} onChange={(event) => setStatus(event.target.value)} aria-label="注册状态筛选">
          <option value="ALL">全部</option>
          {REGISTRATION_STATUSES.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
      </label>
      <label>attestation
        <select value={attestation} onChange={(event) => setAttestation(event.target.value)} aria-label="attestation 筛选">
          <option value="ALL">全部</option>
          {ATTESTATION_FILTERS.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
      </label>
      <label>健康
        <select value={health} onChange={(event) => setHealth(event.target.value)} aria-label="健康筛选">
          <option value="ALL">全部</option>
          {HEALTH_STATES.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
      </label>
      <label className="filter-bar__wide">搜索
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="resourceId / displayName / nodeId" aria-label="资源搜索" />
      </label>
      <div className="filter-bar__actions">
        <button className="button button--secondary" onClick={() => { resources.reload(); detail.reload(); attestationView.reload() }}><RefreshCw size={13} />刷新</button>
      </div>
    </div>

    {resources.loading && !resources.data && <LoadingBlock label="正在读取 DSHResource 列表…" />}
    {resources.error && <ErrorBlock message={resources.error} onRetry={resources.reload} />}
    {!resources.loading && !resources.error && !items.length && <EmptyBlock title="没有匹配的 DSHResource" description="资源由真实 node-agent 注册并 attestation 后才进入门禁范围；控制台不提供模拟注册或模拟心跳。" />}

    {!!items.length && <div className="task-workspace">
      <div className="task-list">
        {items.map((item) => {
          const key = item.resourceId ?? item.runtimeInstanceId
          return <button
            key={key}
            className={activeKey === key ? 'task-item is-active' : 'task-item'}
            onClick={() => setSelectedKey(key)}
          >
            <div className="task-item-top"><code>{key}</code><StatusTag value={item.health} /></div>
            <strong>{item.displayName ?? item.runtimeInstanceId}</strong>
            <div><span>{item.runtime?.version ? `DSH ${item.runtime.version}` : 'runtime 未上报'} · {item.attestation.state}</span><span>{item.tenantId}</span></div>
          </button>
        })}
      </div>
      <section className="task-detail">
        {active ? <ResourceDetailPanel
          detail={active}
          attestationView={attestationView.data}
          attestationLoading={attestationView.loading}
          attestationError={attestationView.error}
          onReloadAttestation={attestationView.reload}
          busy={busy}
          suspendReason={suspendReason}
          suspendClass={suspendClass}
          suspendIncident={suspendIncident}
          onSuspendReason={setSuspendReason}
          onSuspendClass={setSuspendClass}
          onSuspendIncident={setSuspendIncident}
          onSuspend={suspend}
          revokeReason={revokeReason}
          revokeNote={revokeNote}
          revokeIncident={revokeIncident}
          onRevokeReason={setRevokeReason}
          onRevokeNote={setRevokeNote}
          onRevokeIncident={setRevokeIncident}
          onRequestRevocation={requestRevocation}
          lastRequest={lastRequest}
        /> : <p className="hint">{resourceId ? '正在读取资源详情…' : '历史实例没有 DSHResource 记录，无法执行 attestation / 暂停 / 吊销；请先完成资源注册。'}</p>}
      </section>
    </div>}
  </section>
}

function ResourceDetailPanel({
  detail, attestationView, attestationLoading, attestationError, onReloadAttestation, busy,
  suspendReason, suspendClass, suspendIncident, onSuspendReason, onSuspendClass, onSuspendIncident, onSuspend,
  revokeReason, revokeNote, revokeIncident, onRevokeReason, onRevokeNote, onRevokeIncident, onRequestRevocation, lastRequest,
}: {
  detail: ResourceDetail
  attestationView: AttestationView | null
  attestationLoading: boolean
  attestationError: string | null
  onReloadAttestation: () => void
  busy: boolean
  suspendReason: string
  suspendClass: string
  suspendIncident: string
  onSuspendReason: (value: string) => void
  onSuspendClass: (value: string) => void
  onSuspendIncident: (value: string) => void
  onSuspend: () => void
  revokeReason: string
  revokeNote: string
  revokeIncident: string
  onRevokeReason: (value: string) => void
  onRevokeNote: (value: string) => void
  onRevokeIncident: (value: string) => void
  onRequestRevocation: () => void
  lastRequest: string | null
}) {
  const registration = detail.registration
  const attestation = attestationView?.attestation ?? null
  const history = attestationView?.history ?? []
  const canSuspend = registration.status === 'REGISTERED'
  const canRequestRevocation = registration.status !== 'REVOKED'
  return <>
    <div className="task-detail-head">
      <div>
        <span className="eyebrow">DSH RESOURCE / {registration.status}</span>
        <h2>{detail.resourceId}</h2>
        <div><StatusTag value={detail.health.state} /><StatusTag value={registration.attestationState} /><span>revision {detail.revision}</span></div>
      </div>
      <button className="button button--secondary button--small" onClick={onReloadAttestation}><RefreshCw size={13} />刷新 attestation</button>
    </div>
    <p className="hint">{detail.displayName ?? detail.runtimeInstanceId} · node {detail.nodeId} · 实例 {detail.runtimeInstanceId} · 最近心跳 {ago(detail.health.lastSeen)}</p>

    {registration.status === 'SUSPENDED' && <div className="platform-notice"><Pause size={15} /><span>已暂停（{registration.suspendedReasonClass ?? '—'}）：{registration.suspendedReason ?? '未填写理由'}；资源不接收新任务。</span></div>}
    {registration.status === 'REVOKED' && <div className="platform-notice"><XCircle size={15} /><span>已吊销：{registration.revokedReason ?? '未填写理由'}（{formatDateTime(registration.revokedAt)}）</span></div>}
    {!detail.gateDecision.eligible && <div className="platform-notice"><ShieldCheck size={15} /><span>门禁判定不允许：{detail.gateDecision.reasonCode ?? 'UNKNOWN'}（可重试：{detail.gateDecision.retryable ? '是' : '否'}）</span></div>}

    <div className="section-heading"><div><span className="eyebrow">REGISTRATION</span><h3>注册与 attestation</h3></div><StatusTag value={registration.attestationState} /></div>
    <FieldGrid>
      <Field label="registrationStatus" value={registration.status} />
      <Field label="tenantBinding" value={registration.tenantBinding} mono />
      <Field label="nodeKeyId" value={registration.nodeKeyId} mono />
      <Field label="certificateFingerprint" value={shortDigest(registration.certificateFingerprint, 26)} mono />
      <Field label="attestationDigest" value={shortDigest(registration.attestationDigest, 26)} mono />
      <Field label="attestationVersion" value={String(registration.attestationVersion)} mono />
      <Field label="attestedAt" value={formatDateTime(registration.attestedAt)} />
      <Field label="attestationExpiresAt" value={formatDateTime(registration.attestationExpiresAt)} />
      <Field label="enrolledAt" value={formatDateTime(registration.enrolledAt)} />
      <Field label="complianceClaims" value={registration.complianceClaims.length ? JSON.stringify(registration.complianceClaims) : '无'} mono />
    </FieldGrid>

    {attestationLoading && !attestationView && <LoadingBlock label="正在读取 attestation 证据…" />}
    {attestationError && <ErrorBlock message={attestationError} onRetry={onReloadAttestation} />}
    {attestation && <>
      <div className="section-heading"><div><span className="eyebrow">ATTESTATION EVIDENCE</span><h3>证明有效期与策略</h3></div><code>{attestationView?.policy ? `TTL ${attestationView.policy.ttlSeconds}s / 提前 ${attestationView.policy.renewAheadSeconds}s / 心跳 ${attestationView.policy.heartbeatIntervalSeconds}s` : '—'}</code></div>
      <FieldGrid>
        <Field label="state" value={attestation.state} />
        <Field label="remaining" value={formatSeconds(attestation.remainingSeconds)} />
        <Field label="nextDueAt" value={formatDateTime(attestation.nextDueAt)} />
        <Field label="challenge" value={shortDigest(attestation.challenge, 26)} mono />
        <Field label="complianceMode" value={attestation.complianceMode} />
        <Field label="asOf" value={formatDateTime(attestationView?.asOf)} />
      </FieldGrid>
      <div className="panel-simple">
        <div className="section-heading"><div><span className="eyebrow">HISTORY</span><h3>复证历史（append-only）</h3></div><code>{history.length} 条</code></div>
        {history.length ? <table className="data-table"><thead><tr><th>at</th><th>result</th><th>version</th><th>digest</th><th>expiresAt</th><th>errorCode</th></tr></thead><tbody>
          {history.map((entry) => <tr key={entry.attestationId}><td className="mono">{formatDateTime(entry.at)}</td><td><StatusTag value={entry.result === 'PASS' ? '通过' : entry.result} /></td><td className="mono">{entry.version}</td><td className="mono">{shortDigest(entry.digest, 22)}</td><td className="mono">{formatDateTime(entry.expiresAt)}</td><td className="mono">{entry.errorCode ?? '—'}</td></tr>)}
        </tbody></table> : <p className="hint">暂无复证历史</p>}
      </div>
    </>}

    <div className="section-heading"><div><span className="eyebrow">CAPACITY</span><h3>容量与运行</h3></div></div>
    <FieldGrid>
      <Field label="maxConcurrentRuns / slots" value={detail.capacity ? `${detail.capacity.maxConcurrentRuns ?? '—'} / ${detail.capacity.slots ?? '—'}` : '—'} mono />
      <Field label="globalActiveRuns / freeGlobal" value={detail.capacity ? `${detail.capacity.globalActiveRuns ?? '—'} / ${detail.capacity.freeGlobal ?? '—'}` : '—'} mono />
      <Field label="sessionReserved" value={detail.capacity ? String(detail.capacity.sessionReserved ?? '—') : '—'} mono />
      <Field label="queueDepth" value={detail.capacity ? String(detail.capacity.queueDepth ?? '—') : '—'} mono />
      <Field label="observedSessionLeases" value={String(detail.observedSessionLeases.length)} />
      <Field label="assignments" value={detail.assignments.length ? detail.assignments.map((item) => `${item.assignmentId}:${item.state}`).join(' · ') : '无'} mono />
    </FieldGrid>

    <div className="section-heading"><div><span className="eyebrow">GATE CHECKS</span><h3>门禁判定明细</h3></div><StatusTag value={detail.gateDecision.eligible ? '全部通过' : '存在拒绝项'} /></div>
    <table className="data-table"><thead><tr><th>检查项</th><th>结论</th><th>是否评估</th><th>detail</th></tr></thead><tbody>
      {detail.gateDecision.checks.map((check) => <tr key={check.code}><td className="mono">{check.code}</td><td><StatusTag value={check.ok ? '通过' : '阻断'} /></td><td>{check.evaluated ? '是' : '否'}</td><td className="mono">{check.detail ?? '—'}</td></tr>)}
    </tbody></table>

    {canSuspend && <div className="approval-panel">
      <span className="eyebrow">SUSPEND</span>
      <h3>暂停资源（立即拒绝新任务）</h3>
      <div className="form-grid">
        <label>reasonClass
          <select value={suspendClass} onChange={(event) => onSuspendClass(event.target.value)} aria-label="暂停原因类别">
            <option value="MAINTENANCE">MAINTENANCE</option>
            <option value="SECURITY">SECURITY</option>
          </select>
        </label>
        <label className="form-grid__wide">理由（必填）
          <input value={suspendReason} onChange={(event) => onSuspendReason(event.target.value)} placeholder="计划维护 / 安全事件处置" />
        </label>
        {suspendClass === 'SECURITY' && <label>securityIncidentId（SECURITY 必填）
          <input value={suspendIncident} onChange={(event) => onSuspendIncident(event.target.value)} placeholder="inc_..." />
        </label>}
      </div>
      <button className="button button--secondary button--full" disabled={busy} onClick={onSuspend}><Pause size={14} />暂停资源（expectedRevision = {detail.revision}）</button>
      <p className="hint">CAS 校验 expectedRevision，不匹配返回 409 FLT_RESOURCE_REVISION_CONFLICT；暂停会级联 acceptNewTasks=false / marketVisible=false。</p>
    </div>}

    {canRequestRevocation && <div className="approval-panel">
      <span className="eyebrow">REVOCATION REQUEST / R-05</span>
      <h3>提交吊销请求（202，资源状态不变）</h3>
      <div className="form-grid">
        <label className="form-grid__wide">理由（必填）
          <input value={revokeReason} onChange={(event) => onRevokeReason(event.target.value)} placeholder="证书泄露 / 设备退役" />
        </label>
        <label className="form-grid__wide">补充说明（可选）
          <input value={revokeNote} onChange={(event) => onRevokeNote(event.target.value)} placeholder="影响范围与处置说明" />
        </label>
        <label>securityIncidentId（必填，须已存在）
          <input value={revokeIncident} onChange={(event) => onRevokeIncident(event.target.value)} placeholder="inc_..." />
        </label>
      </div>
      <button className="button button--secondary button--full" disabled={busy} onClick={onRequestRevocation}><XCircle size={14} />请求吊销（进入 SEC 双人复核）</button>
      <p className="hint">吊销请求只创建审批待办（TTL 15 分钟），审批通过后才由 SEC 调用 applyApprovedResourceRevocation 把资源置 REVOKED；控制台不能直接改状态。</p>
      {lastRequest && <div className="platform-notice"><ShieldCheck size={15} /><span>{lastRequest}</span></div>}
    </div>}
  </>
}
