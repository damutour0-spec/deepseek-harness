// DELIV Session 交付页：按 DSHResource 列出待装载/已装载会话 + 查看签名 SessionManifest 与 digest。
// 契约：.tasks/review/EAAGP-004-v2/architect/execution-pool-and-dsh-registration.md + ready-evidence-schema.md（E-01～E-03）
// 真实 API：/api/v1/market/sessions（governance/src/delivery/session-api.ts）
import { useMemo, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Metrics, PageHeading, StatusTag } from './PlatformCommon'
import { EmptyBlock, ErrorBlock, Field, FieldGrid, LoadingBlock } from './PlatformStates'
import { formatDateTime, shortDigest } from './market-utils'
import { useFetch } from '@/hooks'

const SESSION_STATUSES = [
  'SESSION_CREATING', 'MANIFEST_READY', 'LOADING', 'READY', 'DEGRADED_READY', 'LOAD_FAILED',
  'ACTIVE', 'TERMINATION_REQUESTED', 'TERMINATING', 'TERMINATED', 'OFFLINE_HALTED',
] as const
const PENDING_LABEL = '待装载（MANIFEST_READY / LOADING / LOAD_FAILED）'

type ResourceOption = {
  resourceId: string | null
  tenantId: string
  displayName: string | null
  runtimeInstanceId: string
  registrationStatus: string | null
  attestation: { state: string }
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
    grant: { grantId: string; status: string; expiresAt: string | null } | null
    resource: unknown
  }
  lease: LeaseInfo
  serverTime: string
}

const sessionPath = (sessionId: string) => `/api/v1/market/sessions/${encodeURIComponent(sessionId)}`

export function DeliverySessionsPage({ onNotify }: { onNotify: (message: string) => void }) {
  const [resourceId, setResourceId] = useState('')
  const [tenantId, setTenantId] = useState('default')
  const [status, setStatus] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const resources = useFetch<{ items: ResourceOption[] }>('/api/v1/market/dsh/resources?limit=100')
  const options = useMemo(() => (resources.data?.items ?? []).filter((item): item is ResourceOption & { resourceId: string } => Boolean(item.resourceId)), [resources.data])

  const listPath = useMemo(() => {
    if (!resourceId) return null
    const params = new URLSearchParams({ resourceId, limit: '100' })
    if (tenantId.trim()) params.set('tenantId', tenantId.trim())
    if (status) params.set('status', status)
    return `/api/v1/market/sessions?${params.toString()}`
  }, [resourceId, tenantId, status])

  const sessions = useFetch<{ items: SessionSummary[]; nextCursor: string | null }>(listPath)
  const items = useMemo(() => sessions.data?.items ?? [], [sessions.data])
  const activeId = selectedId ?? items[0]?.sessionId ?? null
  const detail = useFetch<SessionManifestResponse>(activeId ? `${sessionPath(activeId)}/manifest` : null)
  const active = detail.data && detail.data.session.sessionId === activeId ? detail.data : null
  const activeSummary = items.find((item) => item.sessionId === activeId) ?? null

  const pickResource = (nextId: string) => {
    setResourceId(nextId)
    setSelectedId(null)
    const found = options.find((item) => item.resourceId === nextId)
    if (found) setTenantId(found.tenantId)
  }

  const loadable = items.filter((item) => ['MANIFEST_READY', 'LOADING'].includes(item.status)).length
  const ready = items.filter((item) => item.status === 'READY' || item.status === 'DEGRADED_READY').length
  const failed = items.filter((item) => item.status === 'LOAD_FAILED').length

  return <section className="platform-page" data-view="sessions">
    <PageHeading
      workspace="运行中心"
      eyebrow="SESSION DELIVERY / DELIV"
      title="交付会话 Session"
      description="会话只由人类 SSO + Grant + 资源门禁创建；节点按资源拉取待装载会话，取 Manifest 时服务端回传签名 digest（X-EAAGP-Manifest-Digest）。"
      action="刷新会话"
      onAction={() => { resources.reload(); sessions.reload(); detail.reload(); onNotify('会话列表已刷新') }}
    />
    <Metrics items={[
      { label: '本页会话', value: String(items.length), note: resourceId ? '按资源过滤' : '请先选择资源' },
      { label: '待节点装载', value: String(loadable), note: 'MANIFEST_READY / LOADING' },
      { label: 'Ready', value: String(ready), note: 'READY / DEGRADED_READY' },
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
          <option value="">{PENDING_LABEL}</option>
          {SESSION_STATUSES.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
      </label>
      <div className="filter-bar__actions">
        <button className="button button--secondary" onClick={() => { sessions.reload(); detail.reload() }}><RefreshCw size={13} />刷新</button>
      </div>
    </div>

    {resources.error && <ErrorBlock message={`资源目录读取失败：${resources.error}`} onRetry={resources.reload} />}
    {!resourceId && <EmptyBlock title="先选择 DSHResource" description="会话列表按资源寻址（GET /api/v1/market/sessions?resourceId=…），控制台不提供跨资源或全局会话枚举。资源列表来自真实注册记录。" />}

    {resourceId && sessions.loading && !sessions.data && <LoadingBlock label="正在读取该资源的会话…" />}
    {resourceId && sessions.error && <ErrorBlock message={sessions.error} onRetry={sessions.reload} />}
    {resourceId && !sessions.loading && !sessions.error && !items.length && <EmptyBlock title="该资源暂无匹配会话" description="当前筛选下没有待装载或已装载会话；会话由人类以 Grant 创建（E-01），控制台不代节点生成会话。" />}

    {resourceId && !!items.length && <div className="task-workspace">
      <div className="task-list">
        {items.map((item) => <button
          key={item.sessionId}
          className={activeId === item.sessionId ? 'task-item is-active' : 'task-item'}
          onClick={() => setSelectedId(item.sessionId)}
        >
          <div className="task-item-top"><code>{item.sessionId}</code><StatusTag value={item.status} /></div>
          <strong>manifest {shortDigest(item.manifestRef, 30)}</strong>
          <div><span>{formatDateTime(item.expiresAt)}</span><span>{item.tenantId}</span></div>
        </button>)}
      </div>
      <section className="task-detail">
        {active ? <>
          <div className="task-detail-head">
            <div>
              <span className="eyebrow">SESSION MANIFEST / {active.session.status}</span>
              <h2>{active.session.sessionId}</h2>
              <div><StatusTag value={active.session.status} /><StatusTag value={active.session.manifestStatus} /><span>revocationEpoch {active.session.revocationEpoch}</span></div>
            </div>
            <button className="button button--secondary button--small" onClick={detail.reload}><RefreshCw size={13} />刷新 Manifest</button>
          </div>
          <p className="hint">会话 {activeSummary?.sessionId ?? active.session.sessionId} · 服务端时间 {formatDateTime(active.serverTime)} · manifest 引用 {activeSummary?.manifestRef ?? '—'}</p>

          <div className="section-heading"><div><span className="eyebrow">DIGEST</span><h3>Manifest digest 与状态</h3></div><StatusTag value={active.session.manifestStatus} /></div>
          <FieldGrid>
            <Field label="sessionManifestDigest" value={shortDigest(active.session.sessionManifestDigest, 40)} mono />
            <Field label="manifestStatus" value={active.session.manifestStatus} />
            <Field label="sessionStatus" value={active.session.status} />
            <Field label="tenantId" value={active.session.tenantId} mono />
            <Field label="expiresAt" value={formatDateTime(activeSummary?.expiresAt)} />
            <Field label="revocationEpoch" value={String(active.session.revocationEpoch)} mono />
          </FieldGrid>

          <div className="section-heading"><div><span className="eyebrow">LEASE</span><h3>装载租约</h3></div><StatusTag value={active.lease?.status ?? active.session.lease?.status ?? 'UNKNOWN'} /></div>
          <FieldGrid>
            <Field label="leaseId" value={active.lease?.leaseId ?? active.session.lease?.leaseId} mono />
            <Field label="sequence" value={String(active.lease?.sequence ?? active.session.lease?.sequence ?? '—')} mono />
            <Field label="nonce" value={active.lease?.nonce ? '已下发（控制台不回显）' : '—'} />
            <Field label="issuedAt / expiresAt" value={`${formatDateTime(active.lease?.issuedAt ?? active.session.lease?.issuedAt)} / ${formatDateTime(active.lease?.expiresAt ?? active.session.lease?.expiresAt)}`} />
            <Field label="renewAfter" value={formatDateTime(active.lease?.renewAfter ?? active.session.lease?.renewAfter)} />
          </FieldGrid>

          <div className="section-heading"><div><span className="eyebrow">GRANT BINDING</span><h3>会话绑定 Grant</h3></div><StatusTag value={active.session.grant?.status ?? 'UNKNOWN'} /></div>
          <FieldGrid>
            <Field label="grantId" value={active.session.grant?.grantId ?? '—'} mono />
            <Field label="grantEffectiveStatus" value={active.session.grant?.status ?? '—'} />
            <Field label="grantExpiresAt" value={formatDateTime(active.session.grant?.expiresAt)} />
            <Field label="resource" value={typeof active.session.resource === 'object' && active.session.resource ? JSON.stringify(active.session.resource).slice(0, 120) : '—'} mono />
          </FieldGrid>

          <div className="section-heading"><div><span className="eyebrow">SESSION MANIFEST</span><h3>签名 Manifest 正文</h3></div><code>只读证据</code></div>
          <pre className="json-view">{JSON.stringify(active.manifest, null, 2)}</pre>
          <p className="hint">E-03 Ready 证据只能由会话绑定资源提交；控制台不代理 Ready 回传，也不展示 lease nonce 等装载密钥。</p>
        </> : <>
          {detail.error && <ErrorBlock message={detail.error} onRetry={detail.reload} />}
          {detail.loading && <LoadingBlock label="正在读取 SessionManifest…" />}
          {!detail.loading && !detail.error && <p className="hint">选择左侧会话查看 manifest digest、租约与 Grant 绑定。</p>}
        </>}
      </section>
    </div>}
  </section>
}
