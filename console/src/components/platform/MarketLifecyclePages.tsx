// P1-6 MKT 最小闭环 UI（console）：
//   1) 能力申请页：选择 PUBLISHED Listing → 填写主体/能力 → 创建申请（DRAFT）→ 提交审批 / 撤回；
//   2) 我的订阅页：订阅列表 + 状态（ACTIVE/SUSPENDED/EXPIRED/CANCELLED/REVOKED）+ 与 Grant 的关联证据。
// 真实 API：/api/v1/market/applications、/api/v1/market/subscriptions（governance/src/market/*-api.ts）。
// 复用既有平台组件与样式（PlatformCommon / PlatformStates / market-utils），不引入新框架。
// 语义提示：Application 不授予能力；Subscription 不授予能力；能力与时效以 UsageGrant 为准。
import { useMemo, useState } from 'react'
import { FileCheck2, KeyRound, RefreshCw, Send, Undo2, XCircle } from 'lucide-react'
import { Metrics, PageHeading, StatusTag } from './PlatformCommon'
import { EmptyBlock, ErrorBlock, Field, FieldGrid, LoadingBlock } from './PlatformStates'
import { capabilityManifestRefs, formatDateTime, newIdempotencyKey, shortDigest, splitList, applicationCommands } from './market-utils'
import { ApiError, post } from '@/api'
import { useApiResource } from './use-api-resource'

type CapabilityRefs = { skills: string[]; tools: string[]; contexts: string[]; dataScopes: string[] }

type Application = {
  applicationId: string
  tenantId: string
  status: string
  effectiveStatus: string
  listing: { listingId: string; revisionNo: string; revisionDigest: string }
  applicant: { type: string; orgPositionIds: string[]; applicantDigest: string }
  requestedCapabilities: { skills: Array<{ skillId: string; version: string }>; tools: Array<{ toolId: string; version: string }>; contexts: Array<{ contextRef: string; version: string }>; dataScopes: string[] }
  capabilityDigest: string
  purpose: string
  expiresAt: string | null
  grantId: string | null
  approvalId: string | null
  subscriptionId: string | null
  grant: { grantId: string; status: string; effectiveStatus: string } | null
  approval: { approvalId: string; status: string | null; pending: boolean } | null
  requestedBy: { userId?: string }
  submittedAt: string | null
  withdrawnAt: string | null
  withdrawReason: string | null
  createdAt: string
  authorizationBearing: false
}

type Subscription = {
  subscriptionId: string
  tenantId: string
  status: string
  effectiveStatus: string
  listing: { listingId: string; revisionNo: string; revisionDigest: string }
  subject: { orgPositionIds: string[]; subjectDigest: string }
  grant: { grantId: string; status: string | null; effectiveStatus: string | null }
  applicationId: string | null
  effectiveAt: string
  expiresAt: string | null
  autoRenew: boolean
  suspendedAt: string | null
  suspendReason: string | null
  cancelledAt: string | null
  cancelReason: string | null
  revokedAt: string | null
  revokeReason: string | null
  capabilitiesBearing: false
  createdAt: string
}

type ListingOption = {
  listingId: string
  title: string | null
  status: string
  currentRevisionNo: string | null
  currentRevision: { revisionNo: string; capabilityManifest: unknown } | null
}

const APPLICATIONS_PATH = '/api/v1/market/applications?limit=100'
const SUBSCRIPTIONS_PATH = (status: string) => `/api/v1/market/subscriptions?limit=100${status === 'ALL' ? '' : `&status=${encodeURIComponent(status)}`}`

const detailsOf = (error: unknown) => (error instanceof ApiError && error.details ? JSON.stringify(error.details, null, 2) : null)
/** 写失败时把响应体里的 error.code 原样带上；本地校验没有服务端码。 */
const failureOf = (error: unknown): { code: string | null; message: string; details: string | null } => {
  if (error instanceof ApiError) return { code: error.code, message: error.message, details: detailsOf(error) }
  return { code: null, message: error instanceof Error ? error.message : String(error), details: null }
}
const describe = (error: unknown) => {
  const failure = failureOf(error)
  return failure.code ? `${failure.code}: ${failure.message}` : failure.message
}
const resourceErrorText = (error: { code: string; message: string } | null) => (error ? `${error.code}: ${error.message}` : null)

function capabilityRefs(capabilities: Application['requestedCapabilities']): CapabilityRefs {
  return {
    skills: (capabilities.skills ?? []).map((item) => `${item.skillId}@${item.version}`),
    tools: (capabilities.tools ?? []).map((item) => `${item.toolId}@${item.version}`),
    contexts: (capabilities.contexts ?? []).map((item) => `${item.contextRef}@${item.version}`),
    dataScopes: capabilities.dataScopes ?? [],
  }
}

/** application → 下一步允许的命令见 `market-utils.ts::applicationCommands`（纯函数在 util 中，避免 react-refresh 混合导出）。 */

// ============================ 能力申请页 ============================

export function MarketApplyPage({ onNotify }: { onNotify: (message: string) => void }) {
  const applications = useApiResource<{ items: Application[]; nextCursor: string | null }>(APPLICATIONS_PATH)
  const items = useMemo(() => applications.data?.items ?? [], [applications.data])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<{ code: string | null; message: string } | null>(null)
  const [withdrawReason, setWithdrawReason] = useState('')
  const active = items.find((item) => item.applicationId === (selectedId ?? items[0]?.applicationId)) ?? null

  const run = async (label: string, action: () => Promise<void>) => {
    setBusy(true)
    setActionError(null)
    try { await action() } catch (error) {
      const failure = failureOf(error)
      setActionError({ code: failure.code, message: failure.message })
      onNotify(`${label}失败：${describe(error)}`)
    } finally { setBusy(false) }
  }

  const submit = (app: Application) => run('提交申请', async () => {
    const result = await post<{ applicationId: string; status: string; grantId: string; approvalId: string }>(
      `/api/v1/market/applications/${encodeURIComponent(app.applicationId)}/submit`,
      {},
      { headers: { 'Idempotency-Key': newIdempotencyKey('appl-submit') } },
    )
    applications.reload()
    onNotify(`申请 ${result.applicationId} → ${result.status}；已建 Grant ${result.grantId}，等待 SEC 审批 ${result.approvalId}`)
  })

  const withdraw = (app: Application) => run('撤回申请', async () => {
    if (!withdrawReason.trim()) throw new Error('请填写撤回理由（写入审计）')
    await post(`/api/v1/market/applications/${encodeURIComponent(app.applicationId)}/withdraw`, { reason: withdrawReason.trim() })
    setWithdrawReason('')
    applications.reload()
    onNotify(`申请 ${app.applicationId} 已撤回；未激活的 Grant 同步置 REJECTED`)
  })

  const draftCount = items.filter((item) => item.effectiveStatus === 'DRAFT').length
  const submittedCount = items.filter((item) => item.effectiveStatus === 'SUBMITTED').length
  const approvedCount = items.filter((item) => ['APPROVED', 'CONVERTED'].includes(item.effectiveStatus)).length
  const terminatedCount = items.filter((item) => ['WITHDRAWN', 'REJECTED', 'EXPIRED'].includes(item.effectiveStatus)).length

  return <section className="platform-page" data-view="market-apply">
    <PageHeading
      workspace="岗位与发布"
      eyebrow="MARKET APPLICATION / P1-6"
      title="能力申请"
      description="选择已发布（PUBLISHED）的 Listing 与精确 revision，提交能力申请；申请不授予任何能力，审批通过后仍需 UsageGrant 激活才产生使用权。"
      action={creating ? '收起申请表单' : '新建申请'}
      onAction={() => setCreating((value) => !value)}
    />
    <Metrics items={[
      { label: '我的申请', value: String(items.length), note: 'GET /api/v1/market/applications' },
      { label: '草稿', value: String(draftCount), note: 'DRAFT：尚未创建 Grant/审批' },
      { label: '待审批', value: String(submittedCount), note: 'SUBMITTED：Grant=PENDING_APPROVAL' },
      { label: '已批准/已转订阅', value: String(approvedCount), note: 'APPROVED / CONVERTED' },
      { label: '终态', value: String(terminatedCount), note: 'WITHDRAWN / REJECTED / EXPIRED', alert: terminatedCount > 0 },
    ]} />

    <div className="filter-bar">
      <span className="hint">申请只固定「主体 + revision + 能力子集 + 用途」；能力越界会被治理面以 409 APPLICATION_CAPABILITY_INVALID 拒绝。</span>
      <div className="filter-bar__actions">
        <button className="button button--secondary" onClick={() => applications.reload()}><RefreshCw size={13} />刷新</button>
      </div>
    </div>

    {creating && <ApplicationCreateForm onNotify={onNotify} onCreated={() => { setCreating(false); applications.reload() }} />}

    {actionError && <div className="platform-notice" data-server-code={actionError.code ?? ''}><XCircle size={15} /><span>{actionError.code ? `${actionError.code}: ${actionError.message}` : actionError.message}</span></div>}

    {applications.loading && !applications.data && <LoadingBlock label="正在读取申请列表…" />}
    {applications.error && <div data-server-code={applications.error.code}><ErrorBlock message={resourceErrorText(applications.error) ?? ''} onRetry={applications.reload} /></div>}
    {!applications.loading && !applications.error && !items.length && <EmptyBlock title="还没有申请记录" description="用上方「新建申请」选择 PUBLISHED Listing；草稿阶段不会创建 Grant，也不会产生任何使用权。" />}

    {!!items.length && <div className="task-workspace">
      <div className="task-list">
        {items.map((app) => <button
          key={app.applicationId}
          className={active?.applicationId === app.applicationId ? 'task-item is-active' : 'task-item'}
          onClick={() => setSelectedId(app.applicationId)}
        >
          <div className="task-item-top"><code>{app.applicationId}</code><StatusTag value={app.effectiveStatus} /></div>
          <strong>{app.purpose || '未填写用途'}</strong>
          <div><span>{app.listing.listingId} · rev {app.listing.revisionNo}</span><span>{app.tenantId}</span></div>
        </button>)}
      </div>
      <section className="task-detail">
        {active ? <ApplicationDetail
          application={active}
          busy={busy}
          withdrawReason={withdrawReason}
          onWithdrawReason={setWithdrawReason}
          onSubmit={submit}
          onWithdraw={withdraw}
          onRefresh={applications.reload}
        /> : <p className="hint">选择左侧申请查看主体、revision 固定、能力子集与 Grant/审批关联。</p>}
      </section>
    </div>}
  </section>
}

function ApplicationDetail({ application: app, busy, withdrawReason, onWithdrawReason, onSubmit, onWithdraw, onRefresh }: {
  application: Application
  busy: boolean
  withdrawReason: string
  onWithdrawReason: (value: string) => void
  onSubmit: (app: Application) => void
  onWithdraw: (app: Application) => void
  onRefresh: () => void
}) {
  const refs = capabilityRefs(app.requestedCapabilities)
  const commands = applicationCommands(app)
  return <>
    <div className="task-detail-head">
      <div>
        <span className="eyebrow">APPLICATION / {app.status}</span>
        <h2>{app.applicationId}</h2>
        <div><StatusTag value={app.effectiveStatus} /><span>{app.listing.revisionNo}</span><span>{app.tenantId}</span></div>
      </div>
      <button className="button button--secondary button--small" onClick={onRefresh}><RefreshCw size={13} />刷新详情</button>
    </div>
    <p className="hint">{app.purpose || '未填写用途'} · 创建 {formatDateTime(app.createdAt)} · 提交 {formatDateTime(app.submittedAt)}</p>

    {app.withdrawnAt && <div className="platform-notice"><XCircle size={15} /><span>已撤回：{formatDateTime(app.withdrawnAt)} / {app.withdrawReason || '未填写理由'}</span></div>}

    <div className="section-heading"><div><span className="eyebrow">SUBJECT</span><h3>申请主体</h3></div><StatusTag value={app.applicant.type} /></div>
    <FieldGrid>
      <Field label="orgPositionIds" value={(app.applicant.orgPositionIds ?? []).join(', ')} mono />
      <Field label="applicantDigest" value={shortDigest(app.applicant.applicantDigest, 28)} mono />
      <Field label="requestedBy" value={app.requestedBy?.userId ?? '—'} />
      <Field label="authorizationBearing" value={app.authorizationBearing ? '是' : '否（申请不是凭据）'} />
    </FieldGrid>

    <div className="section-heading"><div><span className="eyebrow">PINNED VERSION</span><h3>revision 固定（禁止 latest）</h3></div></div>
    <FieldGrid>
      <Field label="listingId" value={app.listing.listingId} mono />
      <Field label="revisionNo" value={app.listing.revisionNo} mono />
      <Field label="revisionDigest" value={shortDigest(app.listing.revisionDigest, 28)} mono />
    </FieldGrid>

    <div className="section-heading"><div><span className="eyebrow">REQUESTED CAPABILITIES</span><h3>申请能力（revision 清单的精确子集）</h3></div><code>{shortDigest(app.capabilityDigest, 22)}</code></div>
    <div className="kv-grid">
      <div><span>skills</span><strong className="mono">{refs.skills.length ? refs.skills.join(' · ') : '无'}</strong></div>
      <div><span>tools</span><strong className="mono">{refs.tools.length ? refs.tools.join(' · ') : '无'}</strong></div>
      <div><span>contexts</span><strong className="mono">{refs.contexts.length ? refs.contexts.join(' · ') : '无'}</strong></div>
      <div><span>dataScopes</span><strong className="mono">{refs.dataScopes.length ? refs.dataScopes.join(' · ') : '无'}</strong></div>
    </div>

    <div className="section-heading"><div><span className="eyebrow">GRANT / APPROVAL / SUBSCRIPTION</span><h3>关联证据</h3></div><StatusTag value={app.grant?.effectiveStatus ?? '未建 Grant'} /></div>
    <FieldGrid>
      <Field label="grantId" value={app.grantId} mono />
      <Field label="grant.status" value={app.grant?.status ?? '—'} />
      <Field label="approvalId" value={app.approvalId} mono />
      <Field label="approval.status" value={app.approval?.status ?? '—'} />
      <Field label="subscriptionId" value={app.subscriptionId} mono />
      <Field label="expiresAt" value={app.expiresAt ? formatDateTime(app.expiresAt) : '跟随 Grant（长期）'} />
    </FieldGrid>

    <div className="approval-panel">
      <span className="eyebrow">APPLICATION COMMANDS</span>
      <h3>状态命令</h3>
      <div className="release-action-row">
        {commands.includes('submit') && <button className="button button--primary button--full" disabled={busy} onClick={() => onSubmit(app)}><Send size={14} />提交审批（同事务建 Grant + SEC 审批）</button>}
        {commands.includes('withdraw') && <>
          <input className="field-input" value={withdrawReason} onChange={(event) => onWithdrawReason(event.target.value)} placeholder="撤回理由（必填，写入审计）" aria-label="撤回理由" />
          <button className="button button--secondary button--full" disabled={busy} onClick={() => onWithdraw(app)}><Undo2 size={14} />撤回申请（未激活 Grant 同步 REJECTED）</button>
        </>}
        {!commands.length && <p className="hint">状态 {app.effectiveStatus} 无申请侧命令；如已激活，请到「UsageGrant 使用权」撤销授权（撤销即终止会话）。</p>}
      </div>
      <p className="hint">审批通过不会自动产生使用权：Grant 必须经 activate 校验收据（审批 APPROVED + payloadHash 一致 + 岗位仍 ACTIVE）后才 ACTIVE。</p>
    </div>
  </>
}

function ApplicationCreateForm({ onNotify, onCreated }: {
  onNotify: (message: string) => void
  onCreated: () => void
}) {
  const [wantCatalog, setWantCatalog] = useState(false)
  const catalog = useApiResource<{ items: ListingOption[] }>(wantCatalog ? '/api/v1/market/listings?limit=100' : null)
  const listings = catalog.data?.items ?? []
  const [listingId, setListingId] = useState('')
  const [revisionNo, setRevisionNo] = useState('')
  const [positionIds, setPositionIds] = useState('')
  const [purpose, setPurpose] = useState('')
  const [expiresAt, setExpiresAt] = useState('')
  const [skills, setSkills] = useState('')
  const [tools, setTools] = useState('')
  const [contexts, setContexts] = useState('')
  const [dataScopes, setDataScopes] = useState('')
  const [idempotencyKey, setIdempotencyKey] = useState(() => newIdempotencyKey('appl'))
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState<{ code: string | null; message: string; details: string | null } | null>(null)

  const selectedListing = listings.find((item) => item.listingId === listingId.trim()) ?? null
  const manifestRefs = capabilityManifestRefs(selectedListing?.currentRevision?.capabilityManifest)

  const pickListing = (id: string) => {
    setListingId(id)
    const found = listings.find((item) => item.listingId === id)
    if (found?.currentRevision?.revisionNo) setRevisionNo(String(found.currentRevision.revisionNo))
  }
  const toggleRef = (value: string, setter: (next: string) => void, current: string) => {
    const currentItems = splitList(current)
    setter(currentItems.includes(value) ? currentItems.filter((item) => item !== value).join(', ') : [...currentItems, value].join(', '))
  }

  const submit = async () => {
    setFormError(null)
    if (!listingId.trim() || !revisionNo.trim()) return onNotify('请填写来源 Listing 与 revisionNo（禁止 latest）')
    if (!purpose.trim()) return onNotify('请填写用途 purpose')
    const positions = splitList(positionIds)
    if (!positions.length) return onNotify('至少填写一个组织岗位 id（P1 主体只能是组织岗位）')
    setBusy(true)
    try {
      const application = await post<Application>('/api/v1/market/applications', {
        listingId: listingId.trim(),
        revisionNo: revisionNo.trim(),
        applicant: { type: 'ORG_POSITION', orgPositionIds: positions },
        requestedCapabilities: {
          skills: splitList(skills),
          tools: splitList(tools),
          contexts: splitList(contexts),
          dataScopes: splitList(dataScopes),
        },
        purpose: purpose.trim(),
        expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
      }, { headers: { 'Idempotency-Key': idempotencyKey } })
      onNotify(`申请 ${application.applicationId} 已创建为 ${application.status}（不构成授权）`)
      setIdempotencyKey(newIdempotencyKey('appl'))
      onCreated()
    } catch (error) {
      const failure = failureOf(error)
      setFormError(failure)
      onNotify(`创建申请失败：${describe(error)}`)
    } finally {
      setBusy(false)
    }
  }

  return <div className="panel-simple">
    <div className="section-heading"><div><span className="eyebrow">CREATE APPLICATION</span><h3>新建能力申请</h3></div><code>Idempotency-Key {shortDigest(idempotencyKey, 24)}</code></div>
    <div className="inline-form">
      <button type="button" className="button button--secondary button--small" disabled={catalog.loading} onClick={() => setWantCatalog(true)}>{wantCatalog ? '重新读取 Listing 目录' : '读取 Listing 目录（可选）'}</button>
      <span className="hint">{catalog.loading ? '正在读取…' : wantCatalog && listings.length ? `已读取 ${listings.length} 个 Listing` : '目录用于预填 revisionNo 与能力候选；不读取也可手动填写，合法性由治理面校验。'}</span>
    </div>
    {catalog.error && <p className="hint" data-server-code={catalog.error.code}>Listing 目录不可用（{catalog.error.code}: {catalog.error.message}）：需要 mkt.catalog.read 与租户成员资格；可直接手动填写 listingId / revisionNo。</p>}
    <div className="form-grid">
      {!!listings.length && <label>来源 Listing（PUBLISHED）
        <select value={listingId} onChange={(event) => pickListing(event.target.value)} aria-label="来源 Listing">
          <option value="">手动填写 listingId…</option>
          {listings.map((item) => <option key={item.listingId} value={item.listingId}>{item.title ?? item.listingId} · rev {item.currentRevision?.revisionNo ?? item.currentRevisionNo ?? '—'}</option>)}
        </select>
      </label>}
      <label>listingId
        <input value={listingId} onChange={(event) => setListingId(event.target.value)} placeholder="lst_..." />
      </label>
      <label>revisionNo（精确版本）
        <input value={revisionNo} onChange={(event) => setRevisionNo(event.target.value)} placeholder="lrev_002" />
      </label>
      <label>申请岗位 id（逗号分隔）
        <input value={positionIds} onChange={(event) => setPositionIds(event.target.value)} placeholder="pos.quality.analyst" />
      </label>
      <label className="form-grid__wide">用途 purpose（必填）
        <textarea value={purpose} onChange={(event) => setPurpose(event.target.value)} placeholder="质量部分析岗日常异常分析" rows={2} />
      </label>
      <label>expiresAt（可选，留空跟随 Grant）
        <input type="datetime-local" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} />
      </label>
    </div>

    <div className="section-heading"><div><span className="eyebrow">REQUESTED CAPABILITIES</span><h3>申请能力（ref@version，必须是 revision 清单子集）</h3></div>{selectedListing?.currentRevision && <code>已读取 revision {selectedListing.currentRevision.revisionNo} 清单</code>}</div>
    <div className="form-grid">
      <label>skills
        <input value={skills} onChange={(event) => setSkills(event.target.value)} placeholder="skill.quality.anomaly-analysis@1.4.0" />
        {!!manifestRefs.skills.length && <span className="chip-row">{manifestRefs.skills.map((ref) => <button type="button" key={ref} className={splitList(skills).includes(ref) ? 'ref-chip is-on' : 'ref-chip'} onClick={() => toggleRef(ref, setSkills, skills)}>{ref}</button>)}</span>}
      </label>
      <label>tools
        <input value={tools} onChange={(event) => setTools(event.target.value)} placeholder="tool.mes.read_workorder@2.1.0" />
        {!!manifestRefs.tools.length && <span className="chip-row">{manifestRefs.tools.map((ref) => <button type="button" key={ref} className={splitList(tools).includes(ref) ? 'ref-chip is-on' : 'ref-chip'} onClick={() => toggleRef(ref, setTools, tools)}>{ref}</button>)}</span>}
      </label>
      <label>contexts
        <input value={contexts} onChange={(event) => setContexts(event.target.value)} placeholder="ctx.quality.workorder@1.0.0" />
        {!!manifestRefs.contexts.length && <span className="chip-row">{manifestRefs.contexts.map((ref) => <button type="button" key={ref} className={splitList(contexts).includes(ref) ? 'ref-chip is-on' : 'ref-chip'} onClick={() => toggleRef(ref, setContexts, contexts)}>{ref}</button>)}</span>}
      </label>
      <label>dataScopes
        <input value={dataScopes} onChange={(event) => setDataScopes(event.target.value)} placeholder="QMS-READ" />
        {!!manifestRefs.dataScopes.length && <span className="chip-row">{manifestRefs.dataScopes.map((ref) => <button type="button" key={ref} className={splitList(dataScopes).includes(ref) ? 'ref-chip is-on' : 'ref-chip'} onClick={() => toggleRef(ref, setDataScopes, dataScopes)}>{ref}</button>)}</span>}
      </label>
    </div>

    {formError && <div className="platform-notice" data-server-code={formError.code ?? ''}><XCircle size={15} /><span>{formError.code ? `${formError.code}: ${formError.message}` : formError.message}{formError.details && <pre className="json-view">{formError.details}</pre>}</span></div>}

    <div className="inline-form">
      <code className="hint mono">Idempotency-Key: {idempotencyKey}</code>
      <button className="button button--secondary button--small" onClick={() => setIdempotencyKey(newIdempotencyKey('appl'))}>重新生成 key</button>
      <button className="button button--primary" disabled={busy} onClick={submit}><FileCheck2 size={14} />创建申请草稿</button>
    </div>
    <p className="hint">草稿不创建 Grant、不产生任何授权；提交后才同事务创建 Grant(DRAFT→PENDING_APPROVAL) 与 SEC 审批。</p>
  </div>
}

// ============================ 我的订阅页 ============================

const SUBSCRIPTION_STATUSES = ['ALL', 'ACTIVE', 'PENDING', 'SUSPENDED', 'EXPIRED', 'CANCELLED', 'REVOKED'] as const

export function MySubscriptionsPage({ onNotify }: { onNotify: (message: string) => void }) {
  const [status, setStatus] = useState<string>('ALL')
  const subscriptions = useApiResource<{ items: Subscription[]; nextCursor: string | null }>(SUBSCRIPTIONS_PATH(status))
  const items = useMemo(() => subscriptions.data?.items ?? [], [subscriptions.data])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [cancelReason, setCancelReason] = useState('')
  const active = items.find((item) => item.subscriptionId === (selectedId ?? items[0]?.subscriptionId)) ?? null

  const cancel = async (subscription: Subscription) => {
    if (!cancelReason.trim()) return onNotify('请填写取消理由（写入审计）')
    setBusy(true)
    try {
      await post(`/api/v1/market/subscriptions/${encodeURIComponent(subscription.subscriptionId)}/cancel`, { reason: cancelReason.trim() })
      setCancelReason('')
      subscriptions.reload()
      onNotify(`订阅 ${subscription.subscriptionId} → CANCELLED`)
    } catch (error) {
      onNotify(`取消订阅失败：${describe(error)}`)
    } finally {
      setBusy(false)
    }
  }

  const counts = {
    active: items.filter((item) => item.effectiveStatus === 'ACTIVE').length,
    suspended: items.filter((item) => item.effectiveStatus === 'SUSPENDED').length,
    expired: items.filter((item) => item.effectiveStatus === 'EXPIRED').length,
    terminated: items.filter((item) => ['CANCELLED', 'REVOKED'].includes(item.effectiveStatus)).length,
  }

  return <section className="platform-page" data-view="my-subscriptions">
    <PageHeading
      workspace="岗位与发布"
      eyebrow="MY SUBSCRIPTIONS / P1-6"
      title="我的订阅"
      description="订阅只固定「主体 ↔ ListingRevision ↔ ACTIVE Grant」关系，不携带能力；能力与时效以 UsageGrant 为准，Grant 撤销后订阅立即 REVOKED。"
    />
    <Metrics items={[
      { label: '本页订阅', value: String(items.length), note: 'GET /api/v1/market/subscriptions' },
      { label: 'ACTIVE', value: String(counts.active), note: 'Grant ACTIVE 且窗口未过' },
      { label: 'SUSPENDED', value: String(counts.suspended), note: 'required=true 时会话被拒' },
      { label: 'EXPIRED', value: String(counts.expired), note: '到期（读路径实时派生）' },
      { label: '已终止', value: String(counts.terminated), note: 'CANCELLED / REVOKED', alert: counts.terminated > 0 },
    ]} />

    <div className="filter-bar">
      <label>状态
        <select value={status} onChange={(event) => setStatus(event.target.value)} aria-label="订阅状态筛选">
          {SUBSCRIPTION_STATUSES.map((item) => <option key={item} value={item}>{item === 'ALL' ? '全部' : item}</option>)}
        </select>
      </label>
      <span className="hint">Subscription 不授予能力；越权/过期/撤销由 Grant 与 PDP 判定，订阅只是「是否持续使用」的门（market.subscription.required）。</span>
      <div className="filter-bar__actions">
        <button className="button button--secondary" onClick={() => subscriptions.reload()}><RefreshCw size={13} />刷新</button>
      </div>
    </div>

    {subscriptions.loading && !subscriptions.data && <LoadingBlock label="正在读取订阅列表…" />}
    {subscriptions.error && <div data-server-code={subscriptions.error.code}><ErrorBlock message={resourceErrorText(subscriptions.error) ?? ''} onRetry={subscriptions.reload} /></div>}
    {!subscriptions.loading && !subscriptions.error && !items.length && <EmptyBlock title="没有符合条件的订阅" description="订阅由管理员基于 ACTIVE Grant 创建（POST /api/v1/market/subscriptions）；没有 Grant 就不会有订阅。" />}

    {!!items.length && <div className="task-workspace">
      <div className="task-list">
        {items.map((item) => <button
          key={item.subscriptionId}
          className={active?.subscriptionId === item.subscriptionId ? 'task-item is-active' : 'task-item'}
          onClick={() => setSelectedId(item.subscriptionId)}
        >
          <div className="task-item-top"><code>{item.subscriptionId}</code><StatusTag value={item.effectiveStatus} /></div>
          <strong>{item.grant.grantId}</strong>
          <div><span>{item.listing.listingId} · rev {item.listing.revisionNo}</span><span>{item.tenantId}</span></div>
        </button>)}
      </div>
      <section className="task-detail">
        {active ? <SubscriptionDetail
          subscription={active}
          busy={busy}
          cancelReason={cancelReason}
          onCancelReason={setCancelReason}
          onCancel={cancel}
          onRefresh={subscriptions.reload}
        /> : <p className="hint">选择左侧订阅查看 Grant 关联与生效窗口。</p>}
      </section>
    </div>}
  </section>
}

function SubscriptionDetail({ subscription, busy, cancelReason, onCancelReason, onCancel, onRefresh }: {
  subscription: Subscription
  busy: boolean
  cancelReason: string
  onCancelReason: (value: string) => void
  onCancel: (subscription: Subscription) => void
  onRefresh: () => void
}) {
  const canCancel = ['PENDING', 'ACTIVE', 'SUSPENDED'].includes(subscription.effectiveStatus)
  return <>
    <div className="task-detail-head">
      <div>
        <span className="eyebrow">SUBSCRIPTION / {subscription.status}</span>
        <h2>{subscription.subscriptionId}</h2>
        <div><StatusTag value={subscription.effectiveStatus} /><span>autoRenew {subscription.autoRenew ? 'on' : 'off'}</span><span>{subscription.tenantId}</span></div>
      </div>
      <button className="button button--secondary button--small" onClick={onRefresh}><RefreshCw size={13} />刷新详情</button>
    </div>
    <p className="hint">创建 {formatDateTime(subscription.createdAt)} · effectiveAt {formatDateTime(subscription.effectiveAt)} · expiresAt {subscription.expiresAt ? formatDateTime(subscription.expiresAt) : '跟随 Grant'}</p>

    {subscription.revokedAt && <div className="platform-notice"><XCircle size={15} /><span>已撤销（源 Grant 撤销）：{formatDateTime(subscription.revokedAt)} / {subscription.revokeReason || '—'}</span></div>}
    {subscription.cancelledAt && <div className="platform-notice"><XCircle size={15} /><span>已取消：{formatDateTime(subscription.cancelledAt)} / {subscription.cancelReason || '未填写理由'}</span></div>}
    {subscription.suspendedAt && <div className="platform-notice"><XCircle size={15} /><span>已暂停：{formatDateTime(subscription.suspendedAt)} / {subscription.suspendReason || '未填写理由'}</span></div>}

    <div className="section-heading"><div><span className="eyebrow">GRANT AUTHORITY</span><h3>能力权威：UsageGrant</h3></div><StatusTag value={subscription.grant.effectiveStatus ?? 'UNKNOWN'} /></div>
    <FieldGrid>
      <Field label="grantId" value={subscription.grant.grantId} mono />
      <Field label="grant.status" value={subscription.grant.status} />
      <Field label="grant.effectiveStatus" value={subscription.grant.effectiveStatus} />
      <Field label="capabilitiesBearing" value={subscription.capabilitiesBearing ? '是' : '否（能力只看 Grant）'} />
    </FieldGrid>

    <div className="section-heading"><div><span className="eyebrow">SUBJECT / VERSION</span><h3>主体与固定版本</h3></div></div>
    <FieldGrid>
      <Field label="orgPositionIds" value={(subscription.subject.orgPositionIds ?? []).join(', ')} mono />
      <Field label="subjectDigest" value={shortDigest(subscription.subject.subjectDigest, 28)} mono />
      <Field label="listingId" value={subscription.listing.listingId} mono />
      <Field label="revisionNo" value={subscription.listing.revisionNo} mono />
      <Field label="revisionDigest" value={shortDigest(subscription.listing.revisionDigest, 28)} mono />
      <Field label="applicationId" value={subscription.applicationId} mono />
    </FieldGrid>

    <div className="approval-panel">
      <span className="eyebrow">SUBSCRIPTION COMMANDS</span>
      <h3>状态命令</h3>
      <div className="release-action-row">
        {canCancel && <>
          <input className="field-input" value={cancelReason} onChange={(event) => onCancelReason(event.target.value)} placeholder="取消理由（必填，写入审计）" aria-label="取消理由" />
          <button className="button button--secondary button--full" disabled={busy} onClick={() => onCancel(subscription)}><KeyRound size={14} />取消订阅（CANCELLED）</button>
        </>}
        {!canCancel && <p className="hint">状态 {subscription.effectiveStatus} 为终态，无可用命令；历史窗口与终止原因保持可查。</p>}
      </div>
      <p className="hint">暂停/恢复由管理员在治理面执行（POST .../suspend、.../resume）；撤销由 Grant 撤销事务级联写入（REVOKED），不单独提供旁路。</p>
    </div>
  </>
}
