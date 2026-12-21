// MKT UsageGrant 管理页：列表/筛选/详情 + 创建（Idempotency-Key）/提交/撤销/激活。
// 契约：.tasks/review/EAAGP-004-v2/architect/usage-grant-contract.md（G-01～G-06）
// 真实 API：/api/v1/market/agent-grants（governance/src/market/grant-api.ts）
import { useMemo, useState } from 'react'
import { KeyRound, RefreshCw, ShieldCheck, XCircle } from 'lucide-react'
import { Metrics, PageHeading, StatusTag } from './PlatformCommon'
import { EmptyBlock, ErrorBlock, Field, FieldGrid, LoadingBlock } from './PlatformStates'
import { capabilityManifestRefs, formatDateTime, newIdempotencyKey, shortDigest, splitList } from './market-utils'
import { ApiError, post } from '@/api'
import { useApiResource } from './use-api-resource'

const GRANT_STATUSES = ['DRAFT', 'PENDING_APPROVAL', 'ACTIVE', 'REJECTED', 'REVOKED', 'EXPIRED', 'SUPERSEDED'] as const
const EXECUTION_MODES = ['GATEWAY', 'LOCAL', 'CONNECTOR'] as const

type SkillCapability = { skillId: string; version: string; contentDigest: string | null }
type ToolCapability = { toolId: string; version: string; schemaDigest: string | null; executionMode: string | null }
type ContextCapability = { contextRef: string; version: string }
type AllowedCapabilities = { skills: SkillCapability[]; tools: ToolCapability[]; contexts: ContextCapability[]; dataScopes: string[] }
type EnvironmentConstraints = {
  tenantId: string
  fleetTags: string[]
  registeredResourceRequired: boolean
  allowedResourceIds: string[]
  requiredRuntimeVersion: string | null
  allowedExecutionModes: string[]
}
type Grant = {
  grantId: string
  tenantId: string
  status: string
  effectiveStatus: string
  subject: { type: string; orgPositionIds: string[]; orgPositionSource: string; orgPositionDigest: string }
  listing: { listingId: string; revisionNo: string; revisionDigest: string; listingStatusAtGrant: string }
  source: { rolePackageId: string; packageDigest: string; releaseId: string; releaseContentDigest: string; evaluationRunId: string | null; evaluationDigest: string | null }
  allowedCapabilities: AllowedCapabilities
  capabilityDigest: string
  environmentConstraints: EnvironmentConstraints
  effectiveAt: string
  expiresAt: string | null
  revokedAt: string | null
  revokedBy: string | null
  revokeReason: string | null
  revocationEpoch: number
  supersededBy: string | null
  approval: { approvalId: string | null; kind: string; payloadHash: string | null; status: string | null; activationState: string | null; decidedAt: string | null }
  requestedBy: { userId?: string; displayName?: string | null; orgPositionIds?: string[] }
  purpose: string
  idempotencyKey: string
  submitIdempotencyKey: string | null
  revision: number
  createdAt: string
  updatedAt: string
}
type Listing = {
  listingId: string
  title: string | null
  status: string
  currentRevisionNo: string | null
  currentRevision: { revisionNo: string; capabilityManifest: unknown } | null
}

const grantPath = (grantId: string) => `/api/v1/market/agent-grants/${encodeURIComponent(grantId)}`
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

export function UsageGrantsPage({ onNotify }: { onNotify: (message: string) => void }) {
  const [status, setStatus] = useState('ALL')
  const [subject, setSubject] = useState('')
  const [listingQuery, setListingQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [busy, setBusy] = useState(false)
  const [revokeReason, setRevokeReason] = useState('')
  const [actionError, setActionError] = useState<{ code: string | null; message: string } | null>(null)

  const listPath = useMemo(() => {
    const query = new URLSearchParams({ limit: '100' })
    if (status !== 'ALL') query.set('status', status)
    if (subject.trim()) query.set('subject', subject.trim())
    if (listingQuery.trim()) query.set('listingId', listingQuery.trim())
    return `/api/v1/market/agent-grants?${query.toString()}`
  }, [status, subject, listingQuery])

  const grants = useApiResource<{ items: Grant[]; nextCursor: string | null }>(listPath)
  const items = useMemo(() => grants.data?.items ?? [], [grants.data])
  const activeId = selectedId ?? items[0]?.grantId ?? null
  const detail = useApiResource<Grant>(activeId ? grantPath(activeId) : null)
  const active = detail.data && detail.data.grantId === activeId
    ? detail.data
    : items.find((grant) => grant.grantId === activeId) ?? null

  const run = async (label: string, action: () => Promise<void>) => {
    setBusy(true)
    setActionError(null)
    try { await action() } catch (error) {
      const failure = failureOf(error)
      setActionError({ code: failure.code, message: failure.message })
      onNotify(`${label}失败：${describe(error)}`)
    } finally { setBusy(false) }
  }

  const submit = (grant: Grant) => run('提交审批', async () => {
    const result = await post<{ grantId: string; status: string; approvalId: string | null; payloadHash: string | null }>(
      `${grantPath(grant.grantId)}/submit`,
      {},
      { headers: { 'Idempotency-Key': newIdempotencyKey('grant-submit') } },
    )
    setSelectedId(grant.grantId)
    grants.reload(); detail.reload()
    onNotify(`UsageGrant ${result.grantId} → ${result.status}；审批 ${result.approvalId ?? '—'}，payloadHash ${shortDigest(result.payloadHash, 18)}`)
  })

  const revoke = (grant: Grant) => run('撤销', async () => {
    if (!revokeReason.trim()) throw new Error('请填写撤销理由（写入审计）')
    const result = await post<Grant>(`${grantPath(grant.grantId)}/revoke`, { reason: revokeReason.trim() })
    setRevokeReason('')
    grants.reload(); detail.reload()
    onNotify(`UsageGrant ${result.grantId} → ${result.status}；新任务/会话立即拒绝`)
  })

  const activate = (grant: Grant) => run('激活', async () => {
    const result = await post<Grant>(`${grantPath(grant.grantId)}/activate`, {})
    grants.reload(); detail.reload()
    onNotify(`UsageGrant ${result.grantId} → ${result.status}（已消费 SEC 审批事实）`)
  })

  const activeCount = items.filter((grant) => grant.effectiveStatus === 'ACTIVE').length
  const pendingCount = items.filter((grant) => grant.effectiveStatus === 'PENDING_APPROVAL').length
  const terminatedCount = items.filter((grant) => ['REVOKED', 'EXPIRED', 'SUPERSEDED'].includes(grant.effectiveStatus)).length

  return <section className="platform-page" data-view="grants">
    <PageHeading
      workspace="岗位与发布"
      eyebrow="USAGE GRANT / MKT"
      title="UsageGrant 使用权"
      description="授权主体只能是组织岗位；版本固定到 ListingRevision 与 Release digest；能力四维只减不增，激活必须消费 SEC 审批事实。"
      action={creating ? '收起新建' : '新建 UsageGrant'}
      onAction={() => setCreating((value) => !value)}
    />
    <Metrics items={[
      { label: '本页 Grant', value: String(items.length), note: 'G-02 列表' },
      { label: 'ACTIVE', value: String(activeCount), note: '审批通过并已激活' },
      { label: 'PENDING_APPROVAL', value: String(pendingCount), note: '等待 SEC 决策' },
      { label: '已终止', value: String(terminatedCount), note: 'REVOKED / EXPIRED / SUPERSEDED', alert: terminatedCount > 0 },
    ]} />

    <div className="filter-bar">
      <label>状态
        <select value={status} onChange={(event) => setStatus(event.target.value)} aria-label="Grant 状态筛选">
          <option value="ALL">全部</option>
          {GRANT_STATUSES.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
      </label>
      <label className="filter-bar__wide">组织岗位 id
        <input value={subject} onChange={(event) => setSubject(event.target.value)} placeholder="pos.quality.analyst" aria-label="组织岗位筛选" />
      </label>
      <label className="filter-bar__wide">Listing id
        <input value={listingQuery} onChange={(event) => setListingQuery(event.target.value)} placeholder="lst_..." aria-label="Listing 筛选" />
      </label>
      <div className="filter-bar__actions">
        <button className="button button--secondary" onClick={() => { grants.reload(); detail.reload() }}><RefreshCw size={13} />刷新</button>
      </div>
    </div>

    {creating && <GrantCreateForm onNotify={onNotify} onCreated={(grant) => { setSelectedId(grant.grantId); setCreating(false); grants.reload() }} />}

    {actionError && <div className="platform-notice" data-server-code={actionError.code ?? ''}><XCircle size={15} /><span>{actionError.code ? `${actionError.code}: ${actionError.message}` : actionError.message}</span></div>}

    {grants.loading && !grants.data && <LoadingBlock label="正在读取 UsageGrant 列表…" />}
    {grants.error && <div data-server-code={grants.error.code}><ErrorBlock message={resourceErrorText(grants.error) ?? ''} onRetry={grants.reload} /></div>}

    {!grants.loading && !grants.error && !items.length && <EmptyBlock title="没有匹配的 UsageGrant" description="调整筛选条件，或用上方「新建 UsageGrant」创建草稿（DRAFT）。草稿创建不构成授权，必须经 SEC 审批后才能 ACTIVE。" />}

    {!!items.length && <div className="task-workspace">
      <div className="task-list">
        {items.map((grant) => <button
          key={grant.grantId}
          className={active?.grantId === grant.grantId ? 'task-item is-active' : 'task-item'}
          onClick={() => setSelectedId(grant.grantId)}
        >
          <div className="task-item-top"><code>{grant.grantId}</code><StatusTag value={grant.effectiveStatus} /></div>
          <strong>{grant.purpose || '未填写用途'}</strong>
          <div><span>{grant.listing.listingId} · rev {grant.listing.revisionNo}</span><span>{grant.tenantId}</span></div>
        </button>)}
      </div>
      <section className="task-detail">
        {active ? <GrantDetail
          grant={active}
          busy={busy}
          revokeReason={revokeReason}
          onRevokeReason={setRevokeReason}
          onSubmit={submit}
          onRevoke={revoke}
          onActivate={activate}
          onRefresh={() => { grants.reload(); detail.reload() }}
          detailLoading={detail.loading}
          detailError={resourceErrorText(detail.error)}
          detailErrorCode={detail.error?.code ?? null}
        /> : <p className="hint">选择左侧 Grant 查看主体、版本固定、能力裁剪与审批证据。</p>}
      </section>
    </div>}
  </section>
}

function GrantDetail({ grant, busy, revokeReason, onRevokeReason, onSubmit, onRevoke, onActivate, onRefresh, detailLoading, detailError, detailErrorCode }: {
  grant: Grant
  busy: boolean
  revokeReason: string
  onRevokeReason: (value: string) => void
  onSubmit: (grant: Grant) => void
  onRevoke: (grant: Grant) => void
  onActivate: (grant: Grant) => void
  onRefresh: () => void
  detailLoading: boolean
  detailError: string | null
  detailErrorCode: string | null
}) {
  const constraints = grant.environmentConstraints
  const capabilities = grant.allowedCapabilities
  return <>
    <div className="task-detail-head">
      <div>
        <span className="eyebrow">USAGE GRANT / {grant.status}</span>
        <h2>{grant.grantId}</h2>
        <div><StatusTag value={grant.effectiveStatus} /><span>revision {grant.revision}</span><span>revocationEpoch {grant.revocationEpoch}</span></div>
      </div>
      <button className="button button--secondary button--small" onClick={onRefresh}><RefreshCw size={13} />刷新详情</button>
    </div>
    <p className="hint">{grant.purpose || '未填写用途'} · 创建 {formatDateTime(grant.createdAt)} · 更新 {formatDateTime(grant.updatedAt)}</p>
    {detailError && <div data-server-code={detailErrorCode ?? ''}><ErrorBlock message={detailError} onRetry={onRefresh} /></div>}
    {detailLoading && <LoadingBlock label="正在读取 Grant 详情…" />}

    {grant.revokedAt && <div className="platform-notice"><XCircle size={15} /><span>已撤销：{formatDateTime(grant.revokedAt)} / {grant.revokedBy ?? '—'} / {grant.revokeReason || '未填写理由'}</span></div>}

    <div className="section-heading"><div><span className="eyebrow">SUBJECT</span><h3>组织岗位主体</h3></div><StatusTag value={grant.subject.orgPositionSource} /></div>
    <FieldGrid>
      <Field label="orgPositionIds" value={(grant.subject.orgPositionIds ?? []).join(', ')} mono />
      <Field label="subjectDigest" value={shortDigest(grant.subject.orgPositionDigest, 28)} mono />
      <Field label="tenantId" value={grant.tenantId} mono />
      <Field label="requestedBy" value={`${grant.requestedBy.userId ?? '—'}${grant.requestedBy.displayName ? ` / ${grant.requestedBy.displayName}` : ''}`} />
    </FieldGrid>

    <div className="section-heading"><div><span className="eyebrow">PINNED VERSION</span><h3>版本固定（禁止 latest）</h3></div></div>
    <FieldGrid>
      <Field label="listingId" value={grant.listing.listingId} mono />
      <Field label="revisionNo" value={grant.listing.revisionNo} mono />
      <Field label="revisionDigest" value={shortDigest(grant.listing.revisionDigest, 28)} mono />
      <Field label="listingStatusAtGrant" value={grant.listing.listingStatusAtGrant} />
      <Field label="rolePackageId" value={grant.source.rolePackageId} mono />
      <Field label="releaseId" value={grant.source.releaseId} mono />
      <Field label="releaseContentDigest" value={shortDigest(grant.source.releaseContentDigest, 28)} mono />
      <Field label="packageDigest" value={shortDigest(grant.source.packageDigest, 28)} mono />
      <Field label="evaluationRunId" value={grant.source.evaluationRunId} mono />
      <Field label="evaluationDigest" value={shortDigest(grant.source.evaluationDigest, 28)} mono />
    </FieldGrid>

    <div className="section-heading"><div><span className="eyebrow">ALLOWED CAPABILITIES</span><h3>能力裁剪（四维、只减不增）</h3></div><code>{shortDigest(grant.capabilityDigest, 22)}</code></div>
    <div className="kv-grid">
      <div><span>skills</span><strong className="mono">{capabilities.skills.length ? capabilities.skills.map((item) => `${item.skillId}@${item.version}`).join(' · ') : '无（默认最小集）'}</strong></div>
      <div><span>tools</span><strong className="mono">{capabilities.tools.length ? capabilities.tools.map((item) => `${item.toolId}@${item.version} [${item.executionMode ?? '—'}]`).join(' · ') : '无（默认最小集）'}</strong></div>
      <div><span>contexts</span><strong className="mono">{capabilities.contexts.length ? capabilities.contexts.map((item) => `${item.contextRef}@${item.version}`).join(' · ') : '无（默认最小集）'}</strong></div>
      <div><span>dataScopes</span><strong className="mono">{capabilities.dataScopes.length ? capabilities.dataScopes.join(' · ') : '无（默认最小集）'}</strong></div>
    </div>

    <div className="section-heading"><div><span className="eyebrow">ENVIRONMENT</span><h3>环境约束</h3></div></div>
    <FieldGrid>
      <Field label="fleetTags" value={(constraints.fleetTags ?? []).join(', ')} mono />
      <Field label="allowedResourceIds" value={(constraints.allowedResourceIds ?? []).join(', ') || '范围内任意已注册资源'} mono />
      <Field label="requiredRuntimeVersion" value={constraints.requiredRuntimeVersion} mono />
      <Field label="allowedExecutionModes" value={(constraints.allowedExecutionModes ?? []).join(', ')} mono />
      <Field label="registeredResourceRequired" value={constraints.registeredResourceRequired ? '是（M-03 固定）' : '否'} />
      <Field label="effectiveAt / expiresAt" value={`${formatDateTime(grant.effectiveAt)} / ${grant.expiresAt ? formatDateTime(grant.expiresAt) : '长期'}`} />
    </FieldGrid>

    <div className="section-heading"><div><span className="eyebrow">APPROVAL BINDING</span><h3>审批绑定</h3></div><StatusTag value={grant.approval.status ?? (grant.approval.approvalId ? 'UNKNOWN' : '未提交')} /></div>
    <FieldGrid>
      <Field label="approvalId" value={grant.approval.approvalId} mono />
      <Field label="kind" value={grant.approval.kind} mono />
      <Field label="payloadHash" value={shortDigest(grant.approval.payloadHash, 28)} mono />
      <Field label="activationState" value={grant.approval.activationState} mono />
      <Field label="decidedAt" value={formatDateTime(grant.approval.decidedAt)} />
      <Field label="idempotencyKey / submitKey" value={`${grant.idempotencyKey} / ${grant.submitIdempotencyKey ?? '—'}`} mono />
    </FieldGrid>

    <div className="approval-panel">
      <span className="eyebrow">GRANT COMMANDS</span>
      <h3>状态命令</h3>
      <div className="release-action-row">
        {grant.status === 'DRAFT' && <button className="button button--primary button--full" disabled={busy} onClick={() => onSubmit(grant)}><ShieldCheck size={14} />提交审批（PENDING_APPROVAL）</button>}
        {grant.status === 'PENDING_APPROVAL' && <button className="button button--primary button--full" disabled={busy} onClick={() => onActivate(grant)}><KeyRound size={14} />消费审批事实并激活</button>}
        {grant.status === 'ACTIVE' && <>
          <input className="field-input" value={revokeReason} onChange={(event) => onRevokeReason(event.target.value)} placeholder="撤销理由（必填，写入审计）" aria-label="撤销理由" />
          <button className="button button--secondary button--full" disabled={busy} onClick={() => onRevoke(grant)}><XCircle size={14} />撤销 Grant（立即拒绝新任务/会话）</button>
        </>}
        {!['DRAFT', 'PENDING_APPROVAL', 'ACTIVE'].includes(grant.status) && <p className="hint">状态 {grant.status} 为终态，无可用命令；历史审批与审计证据保持可查。</p>}
      </div>
      <p className="hint">每次提交都使用新的 Idempotency-Key（K2）；activate 只在 SEC 决策 APPROVED 且 payloadHash 一致时成功，否则返回 409。</p>
    </div>
  </>
}

function GrantCreateForm({ onNotify, onCreated }: {
  onNotify: (message: string) => void
  onCreated: (grant: Grant) => void
}) {
  const [wantCatalog, setWantCatalog] = useState(false)
  const catalog = useApiResource<{ items: Listing[] }>(wantCatalog ? '/api/v1/market/listings?limit=100' : null)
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
  const [fleetTags, setFleetTags] = useState('')
  const [allowedResourceIds, setAllowedResourceIds] = useState('')
  const [requiredRuntimeVersion, setRequiredRuntimeVersion] = useState('')
  const [modes, setModes] = useState<string[]>(['GATEWAY', 'CONNECTOR'])
  const [requesterPositions, setRequesterPositions] = useState('')
  const [idempotencyKey, setIdempotencyKey] = useState(() => newIdempotencyKey('grant'))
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
    const items = splitList(current)
    setter(items.includes(value) ? items.filter((item) => item !== value).join(', ') : [...items, value].join(', '))
  }
  const toggleMode = (mode: string) => {
    setModes((current) => current.includes(mode) ? current.filter((item) => item !== mode) : [...current, mode])
  }

  const submit = async () => {
    setFormError(null)
    if (!listingId.trim() || !revisionNo.trim()) return onNotify('请填写来源 Listing 与 revisionNo（禁止 latest）')
    if (!purpose.trim()) return onNotify('请填写 purpose（即使能力为空也必填）')
    const positions = splitList(positionIds)
    if (!positions.length) return onNotify('至少填写一个组织岗位 id（主体只能是组织岗位）')
    if (!modes.length) return onNotify('至少保留一个 allowedExecutionMode')
    setBusy(true)
    try {
      const grant = await post<Grant>('/api/v1/market/agent-grants', {
        listingId: listingId.trim(),
        revisionNo: revisionNo.trim(),
        subject: { type: 'ORG_POSITION', orgPositionIds: positions },
        allowedCapabilities: {
          skills: splitList(skills),
          tools: splitList(tools),
          contexts: splitList(contexts),
          dataScopes: splitList(dataScopes),
        },
        environmentConstraints: {
          fleetTags: splitList(fleetTags),
          allowedResourceIds: splitList(allowedResourceIds),
          requiredRuntimeVersion: requiredRuntimeVersion.trim() || null,
          allowedExecutionModes: modes,
        },
        purpose: purpose.trim(),
        expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
        requestedBy: { orgPositionIds: splitList(requesterPositions) },
      }, { headers: { 'Idempotency-Key': idempotencyKey } })
      onNotify(`UsageGrant ${grant.grantId} 已创建为 ${grant.status}（需提交审批后才可能 ACTIVE）`)
      setIdempotencyKey(newIdempotencyKey('grant'))
      onCreated(grant)
    } catch (error) {
      const failure = failureOf(error)
      setFormError(failure)
      onNotify(`创建失败：${describe(error)}`)
    } finally {
      setBusy(false)
    }
  }

  return <div className="panel-simple">
    <div className="section-heading"><div><span className="eyebrow">CREATE DRAFT</span><h3>新建 UsageGrant 草稿</h3></div><code>Idempotency-Key {shortDigest(idempotencyKey, 24)}</code></div>
    <div className="inline-form">
      <button type="button" className="button button--secondary button--small" disabled={catalog.loading} onClick={() => setWantCatalog(true)}>{wantCatalog ? '重新读取 Listing 目录' : '读取 Listing 目录（可选）'}</button>
      <span className="hint">{catalog.loading ? '正在读取…' : wantCatalog && listings.length ? `已读取 ${listings.length} 个 PUBLISHED Listing` : '目录用于预填 revisionNo 与能力候选；不读取也可直接手动填写，合法性由治理面校验。'}</span>
    </div>
    {catalog.error && <p className="hint" data-server-code={catalog.error.code}>Listing 目录不可用（{catalog.error.code}: {catalog.error.message}）：需要 mkt.catalog.read 与租户成员资格；请手动填写 listingId / revisionNo 与能力引用。</p>}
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
        <input value={revisionNo} onChange={(event) => setRevisionNo(event.target.value)} placeholder="3" />
      </label>
      <label>组织岗位 id（逗号分隔）
        <input value={positionIds} onChange={(event) => setPositionIds(event.target.value)} placeholder="pos.quality.analyst, pos.dept.quality" />
      </label>
      <label className="form-grid__wide">purpose（必填）
        <textarea value={purpose} onChange={(event) => setPurpose(event.target.value)} placeholder="质量部分析岗日常异常分析" rows={2} />
      </label>
      <label>expiresAt（可选，长期留空）
        <input type="datetime-local" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} />
      </label>
      <label>申请人岗位 id（可选）
        <input value={requesterPositions} onChange={(event) => setRequesterPositions(event.target.value)} placeholder="pos.quality.manager" />
      </label>
    </div>

    <div className="section-heading"><div><span className="eyebrow">CAPABILITY CLIP</span><h3>能力裁剪（ref@version，必须是 revision 清单子集）</h3></div>{selectedListing?.currentRevision && <code>已读取 revision {selectedListing.currentRevision.revisionNo} 清单</code>}</div>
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

    <div className="section-heading"><div><span className="eyebrow">ENVIRONMENT</span><h3>环境约束</h3></div></div>
    <div className="form-grid">
      <label>fleetTags
        <input value={fleetTags} onChange={(event) => setFleetTags(event.target.value)} placeholder="plant-shanghai, quality-desk" />
      </label>
      <label>allowedResourceIds（留空=范围内任意已注册资源）
        <input value={allowedResourceIds} onChange={(event) => setAllowedResourceIds(event.target.value)} placeholder="dshres...." />
      </label>
      <label>requiredRuntimeVersion（可选）
        <input value={requiredRuntimeVersion} onChange={(event) => setRequiredRuntimeVersion(event.target.value)} placeholder=">=0.2.1" />
      </label>
      <label>allowedExecutionModes
        <span className="chip-row">{EXECUTION_MODES.map((mode) => <button type="button" key={mode} className={modes.includes(mode) ? 'ref-chip is-on' : 'ref-chip'} onClick={() => toggleMode(mode)}>{mode}</button>)}</span>
      </label>
    </div>

    {formError && <div className="platform-notice" data-server-code={formError.code ?? ''}><XCircle size={15} /><span>{formError.code ? `${formError.code}: ${formError.message}` : formError.message}{formError.details && <pre className="json-view">{formError.details}</pre>}</span></div>}

    <div className="inline-form">
      <code className="hint mono">Idempotency-Key: {idempotencyKey}</code>
      <button className="button button--secondary button--small" onClick={() => setIdempotencyKey(newIdempotencyKey('grant'))}>重新生成 key</button>
      <button className="button button--primary" disabled={busy} onClick={submit}><ShieldCheck size={14} />创建草稿</button>
    </div>
    <p className="hint">治理面按 Idempotency-Key 幂等；同 key 异载荷返回 409 IDEMPOTENT_CONFLICT。草稿不构成授权，提交后等待 SEC 决策。</p>
  </div>
}
