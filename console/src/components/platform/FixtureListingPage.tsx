// 固定夹具 Listing 页（真实四眼验收的 Listing 链）。
//
// 只做一件事：把 docs/ops/four-eye-real-acceptance-card.md §5 / 附录 A1 的**固定夹具**
// 依次推进 创建 → 提交 → 审批状态 → 发布，并把每一步的后端事实原样展示。
// 不做通用作者页：标题/能力/来源 digest 都是常量，页面没有编辑入口，也不能传任意 JSON。
//
// 后端契约（governance/src/market/listing-api.ts）：
//   POST /api/v1/market/listings                                   201
//   POST /api/v1/market/listings/{id}/revisions/{no}/submit       202（必须带 expectedRevisionDigest；禁止 latest）
//   GET  /api/v1/market/listings/{id}
//   POST /api/v1/market/listings/{id}/publish                      审批 APPROVED 后由 MKT 复核 payloadHash
//   GET  /api/v1/approvals/{approvalId}                            审批进度（投票在 SEC 双票审批页，本页不投票）
//
// 写操作受 market.listing.enabled 控制（窗口关闭时 403 FEATURE_DISABLED）：本页不绕过、不改开关。
import { useMemo, useState } from 'react'
import { CheckCircle2, FlaskConical, PackageSearch, RefreshCw, Rocket, RotateCcw, Send, ShieldAlert } from 'lucide-react'
import type { PlatformView } from '@/types/platform'
import { Metrics, PageHeading, StatusTag } from './PlatformCommon'
import { ErrorBlock, Field, FieldGrid, LoadingBlock } from './PlatformStates'
import { formatDateTime, shortDigest } from './market-utils'
import { toApiFailure, useApiResource, type ApiFailure } from './use-api-resource'
import { approvalDetailPath, approvalProgress, describeApprovalError, hashPreview, type ApprovalDetail } from './sec-approval-logic'
import {
  FIXTURE_LISTING_META,
  FIXTURE_LISTING_PAYLOAD,
  fixtureSteps,
  listingAnchor,
  listingPath,
  listingPublishPath,
  listingSubmitPath,
  type FixtureListingView,
} from './fixture-listing'
import { post } from '@/api'

type CommandFeedback = { label: string; ok: boolean; code: string; message: string; details: unknown }

export function FixtureListingPage({ onNotify, onNavigate }: {
  onNotify: (message: string) => void
  onNavigate?: (view: PlatformView) => void
}) {
  const [listingId, setListingId] = useState<string | null>(null)
  const [resumeId, setResumeId] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<CommandFeedback | null>(null)

  const listingResource = useApiResource<FixtureListingView>(listingId ? listingPath(listingId) : null)
  // 写命令的响应会 adopt 进同一个视图，避免提交后仍显示旧的 DRAFT 快照。
  const listing = listingResource.data
  const approvalId = listing?.currentRevision?.approvalId ?? null
  const approvalResource = useApiResource<ApprovalDetail>(approvalId ? approvalDetailPath(approvalId) : null)
  const approval = approvalResource.data && approvalResource.data.approvalId === approvalId ? approvalResource.data : null

  const steps = useMemo(
    () => fixtureSteps({ listing, approvalStatus: approval?.status ?? null }),
    [listing, approval],
  )
  const stepOf = (id: string) => steps.find((step) => step.id === id)
  const anchor = listingAnchor(listing)
  const progress = approval ? approvalProgress(approval) : null

  const run = async (label: string, command: () => Promise<void>) => {
    if (busy) return
    setBusy(label)
    setFeedback(null)
    try {
      await command()
    } catch (error) {
      const failure: ApiFailure = toApiFailure(error)
      setFeedback({ label, ok: false, code: failure.code, message: failure.message, details: failure.details })
      onNotify(`${label}失败：${failure.code} ${failure.message}`)
    } finally {
      setBusy(null)
    }
  }

  const create = () => run('创建夹具 Listing', async () => {
    // 只提交固定夹具常量；页面没有可编辑字段。
    const view = await post<FixtureListingView>('/api/v1/market/listings', FIXTURE_LISTING_PAYLOAD)
    listingResource.adopt(view)
    setListingId(view.listingId)
    setFeedback({ label: '创建夹具 Listing', ok: true, code: `HTTP 201 · ${view.status}`, message: view.listingId, details: null })
    onNotify(`夹具 Listing ${view.listingId} 已创建为 ${view.status}，revision ${view.currentRevision?.revisionNo ?? view.currentRevisionNo ?? '—'}`)
  })

  const submit = () => run('提交审核', async () => {
    if (!anchor) throw new Error('缺少 listingId / revisionNo / revisionDigest，不能提交（禁止 latest）')
    const view = await post<FixtureListingView>(
      listingSubmitPath(anchor.listingId, anchor.revisionNo),
      { expectedRevisionDigest: anchor.revisionDigest },
    )
    listingResource.adopt(view)
    setListingId(view.listingId)
    const newApprovalId = view.currentRevision?.approvalId ?? null
    setFeedback({
      label: '提交审核',
      ok: true,
      code: `HTTP 202 · ${view.status}`,
      message: newApprovalId ? `approvalId=${newApprovalId}` : '未返回 approvalId',
      details: null,
    })
    onNotify(`已提交 revision ${anchor.revisionNo}（digest ${shortDigest(anchor.revisionDigest, 18)}）→ approval ${newApprovalId ?? '—'}`)
  })

  const readApproval = () => run('读取审批状态', async () => {
    if (!approvalId) throw new Error('还没有 approvalId：请先提交审核')
    approvalResource.reload()
    setFeedback({ label: '读取审批状态', ok: true, code: 'GET approval', message: approvalId, details: null })
  })

  const publish = () => run('发布 Listing', async () => {
    if (!listing) throw new Error('还没有 Listing')
    const view = await post<FixtureListingView>(listingPublishPath(listing.listingId), {})
    listingResource.adopt(view)
    setListingId(view.listingId)
    setFeedback({ label: '发布 Listing', ok: true, code: `HTTP 200 · ${view.status}`, message: view.listingId, details: null })
    onNotify(`Listing ${view.listingId} → ${view.status}（已消费 SEC 审批事实）`)
  })

  const loadExisting = () => {
    const id = resumeId.trim()
    if (!id) {
      onNotify('请填写已有 listingId')
      return
    }
    setListingId(id)
    setFeedback(null)
    onNotify(`已载入 Listing ${id}（只读取服务端事实，不创建/不修改）`)
  }

  const resetLocal = () => {
    setListingId(null)
    setResumeId('')
    setFeedback(null)
    onNotify('已重置页面局部状态（服务端 Listing/审批未被删除或修改）')
  }

  const errorInfo = feedback && !feedback.ok ? describeApprovalError({ code: feedback.code, message: feedback.message }) : null

  return <section className="platform-page" data-view="fixture-listing">
    <PageHeading
      workspace="岗位与发布"
      eyebrow="MKT / FIXTURE LISTING"
      title="Listing 固定夹具"
      description="真实四眼验收用的固定夹具 Listing：创建 → 提交审核 → 审批状态 → 发布。只有夹具常量，没有通用作者编辑；投票由两名不同审批人在 SEC 双票审批页完成。"
      action="刷新 Listing"
      onAction={() => { listingResource.reload(); approvalResource.reload() }}
    />

    <Metrics items={[
      { label: 'Listing 状态', value: listing?.status ?? '未创建', note: 'DRAFT → IN_REVIEW → PUBLISHED' },
      { label: '审批状态', value: approval?.status ?? (approvalId ? '读取中' : '未提交'), note: approvalId ? `approvalId ${approvalId}` : '提交后生成' },
      { label: '四眼进度', value: progress ? progress.label : '—', note: progress ? `不同主体 ${progress.distinctLabel}` : '需要两名不同审批人' },
      { label: '证据等级', value: 'E0', note: '固定夹具；非生产准入', alert: false },
    ]} />

    <div className="fixture-banner">
      <FlaskConical size={16} />
      <div>
        <strong>{FIXTURE_LISTING_META.fixtureId}</strong>
        <span>
          固定夹具（{FIXTURE_LISTING_META.evidenceClass}）· 申请人 <code>{FIXTURE_LISTING_META.applicant}</code> ·
          审批人 <code>{FIXTURE_LISTING_META.approvers.join(' + ')}</code> · 租户 <code>{FIXTURE_LISTING_META.tenantId}</code>
        </span>
        <span>出处：<code>{FIXTURE_LISTING_META.evidenceCard}</code>。{FIXTURE_LISTING_META.note}</span>
      </div>
    </div>

    <div className="panel-simple">
      <div className="section-heading"><div><span className="eyebrow">FIXTURE FACTS</span><h3>夹具事实（只读，不接受编辑）</h3></div><StatusTag value={FIXTURE_LISTING_PAYLOAD.title} /></div>
      <FieldGrid>
        <Field label="title" value={FIXTURE_LISTING_PAYLOAD.title} mono />
        <Field label="edition / domain" value={`${FIXTURE_LISTING_PAYLOAD.edition} / ${FIXTURE_LISTING_PAYLOAD.domain}`} mono />
        <Field label="executionModes" value={FIXTURE_LISTING_PAYLOAD.executionModes} mono />
        <Field label="dataScopes" value={FIXTURE_LISTING_PAYLOAD.dataScopes.join(', ')} mono />
        <Field label="rolePackageId" value={FIXTURE_LISTING_PAYLOAD.source.rolePackageId} mono />
        <Field label="releaseId" value={FIXTURE_LISTING_PAYLOAD.source.releaseId} mono />
        <Field label="packageDigest" value={shortDigest(FIXTURE_LISTING_PAYLOAD.source.packageDigest, 26)} mono />
        <Field label="releaseContentDigest" value={shortDigest(FIXTURE_LISTING_PAYLOAD.source.releaseContentDigest, 26)} mono />
        <Field label="evaluationRunId / status" value={`${FIXTURE_LISTING_PAYLOAD.source.evaluationRunId} / ${FIXTURE_LISTING_PAYLOAD.source.evaluationStatus}`} mono />
        <Field label="snapshot: frozen / dependenciesClosed" value={`${String(FIXTURE_LISTING_PAYLOAD.source.frozen)} / ${String(FIXTURE_LISTING_PAYLOAD.source.dependenciesClosed)}`} />
        <Field label="tools" value={FIXTURE_LISTING_PAYLOAD.capabilityManifest.tools.map((tool) => `${tool.toolId}@${tool.version} [${tool.executionMode}]`).join(' · ')} mono />
        <Field label="knowledge" value={FIXTURE_LISTING_PAYLOAD.capabilityManifest.knowledge.map((item) => `${item.knowledgeId}@${item.version}`).join(' · ')} mono />
      </FieldGrid>
      <p className="hint">summary：{FIXTURE_LISTING_PAYLOAD.summary}</p>
    </div>

    <div className="panel-simple">
      <div className="section-heading"><div><span className="eyebrow">FOUR-STEP CHAIN</span><h3>创建 → 提交 → 审批状态 → 发布</h3></div>
        <code>{steps.filter((step) => step.done).length}/{steps.length} 完成</code></div>
      <ol className="step-list">
        {steps.map((step, index) => <li key={step.id} className={step.done ? 'is-done' : step.enabled ? 'is-ready' : 'is-blocked'}>
          <div className="step-list__head">
            <span className="step-list__index">{step.done ? <CheckCircle2 size={14} /> : index + 1}</span>
            <strong>{step.title}</strong>
            <StatusTag value={step.done ? '已完成' : step.enabled ? '可执行' : '等待前置'} />
          </div>
          <code className="step-list__endpoint">{step.endpoint}</code>
          {step.reason && !step.enabled && <p className="hint">{step.reason}</p>}
        </li>)}
      </ol>

      <div className="release-action-row">
        <button className="button button--primary button--small" disabled={!stepOf('create')?.enabled || busy !== null} onClick={create}>
          <FlaskConical size={14} />{busy === '创建夹具 Listing' ? '创建中…' : '创建夹具 Listing'}
        </button>
        <button className="button button--primary button--small" disabled={!stepOf('submit')?.enabled || busy !== null} onClick={submit}>
          <Send size={14} />{busy === '提交审核' ? '提交中…' : '提交审核'}
        </button>
        <button className="button button--secondary button--small" disabled={!stepOf('approval')?.enabled || busy !== null} onClick={readApproval}>
          <PackageSearch size={14} />读取审批状态
        </button>
        <button className="button button--primary button--small" disabled={!stepOf('publish')?.enabled || busy !== null} onClick={publish}>
          <Rocket size={14} />{busy === '发布 Listing' ? '发布中…' : '发布 Listing'}
        </button>
        <button className="button button--secondary button--small" disabled={busy !== null} onClick={() => { listingResource.reload(); approvalResource.reload() }}>
          <RefreshCw size={13} />刷新
        </button>
        <button className="button button--secondary button--small" disabled={busy !== null} onClick={resetLocal}>
          <RotateCcw size={13} />重置页面状态
        </button>
      </div>
      <div className="release-action-row">
        <input
          className="field-input"
          value={resumeId}
          onChange={(event) => setResumeId(event.target.value)}
          placeholder="已有 listingId（如 lst_...）"
          aria-label="已有 listingId"
        />
        <button className="button button--secondary button--small" disabled={!resumeId.trim() || busy !== null} onClick={loadExisting}>
          <PackageSearch size={14} />载入已有 Listing
        </button>
        <span className="hint">用于丢失页面状态后按 listingId 恢复；不创建、不修改 Listing。</span>
      </div>
      <p className="hint">
        发布前置：SEC 审批 <code>APPROVED</code> 且 Listing 仍为 <code>IN_REVIEW</code>；后端会重算 payloadHash 并核对审批 payload 的 listing/revision。
        页面只按可见事实收窄入口，最终由治理面裁决。
      </p>
    </div>

    {(listing || approvalId) && <div className="panel-simple">
      <div className="section-heading"><div><span className="eyebrow">SERVER FACTS</span><h3>服务端事实</h3></div>{listing && <StatusTag value={listing.status} />}</div>
      {listingResource.error && <ErrorBlock message={`${listingResource.error.code}：${listingResource.error.message}`} onRetry={listingResource.reload} />}
      {listingResource.loading && <LoadingBlock label="正在读取 Listing 详情…" />}
      {listing && <FieldGrid>
        <Field label="listingId" value={listing.listingId} mono />
        <Field label="tenantId / publisherId" value={`${listing.tenantId} / ${listing.publisherId}`} mono />
        <Field label="status" value={listing.status} mono />
        <Field label="currentRevisionNo" value={listing.currentRevisionNo ?? listing.currentRevision?.revisionNo ?? '—'} mono />
        <Field label="revisionDigest" value={hashPreview(listing.currentRevisionDigest ?? listing.currentRevision?.revisionDigest)} mono />
        <Field label="approvalId" value={listing.currentRevision?.approvalId ?? '—'} mono />
        <Field label="revision status" value={listing.currentRevision?.status ?? '—'} mono />
        <Field label="createdAt / updatedAt" value={`${formatDateTime(listing.createdAt)} / ${formatDateTime(listing.updatedAt)}`} />
      </FieldGrid>}

      <div className="section-heading"><div><span className="eyebrow">APPROVAL (READ ONLY)</span><h3>审批进度（本页不投票）</h3></div>
        {approval && <StatusTag value={approval.status} />}</div>
      {!approvalId && <p className="hint">提交审核后这里出现 approvalId 与四眼进度；投票必须在「SEC 双票审批」页由两位不同审批人分别完成。</p>}
      {approvalResource.error && <ErrorBlock message={`${approvalResource.error.code}：${approvalResource.error.message}`} onRetry={approvalResource.reload} />}
      {approvalId && !approval && approvalResource.loading && <LoadingBlock label="正在读取审批状态…" />}
      {approval && progress && <>
        <FieldGrid>
          <Field label="approvalId / kind" value={`${approval.approvalId} / ${approval.kind}`} mono />
          <Field label="status / activationState" value={`${approval.status} / ${approval.activationState}`} mono />
          <Field label="approvalsReceived / required" value={progress.label} mono />
          <Field label="distinctApproverCount" value={progress.distinctLabel} mono />
          <Field label="pendingCode" value={progress.pendingCode ?? '—'} mono />
          <Field label="requester" value={approval.requester?.principalId ?? '—'} mono />
          <Field label="payloadHashExpected" value={hashPreview(approval.payloadHashExpected)} mono />
          <Field label="expiresAt" value={formatDateTime(approval.expiresAt)} />
        </FieldGrid>
        {progress.secondApproverRequired && <div className="platform-notice" role="status">
          <ShieldAlert size={15} />
          <span>还差 {progress.remaining} 票：必须由与已投票者不同的真实主体投票（同一人第二票会被 409 {progress.pendingCode} 拒绝）。</span>
        </div>}
        {onNavigate && <div className="release-action-row">
          <button className="button button--secondary button--small" onClick={() => onNavigate('sec-approvals')}>
            <ShieldAlert size={14} />去 SEC 双票审批页（由审批人投票）
          </button>
        </div>}
      </>}
    </div>}

    {feedback && <div className={`command-feedback ${feedback.ok ? 'is-ok' : 'is-error'}`} role={feedback.ok ? 'status' : 'alert'} data-feedback-code={feedback.code}>
      <div className="error-code-block__head">
        <code>{feedback.code}</code><strong>{feedback.label}{feedback.ok ? ' 成功' : ' 失败'}</strong>
      </div>
      {errorInfo && <p>{errorInfo.title} · {errorInfo.guidance}</p>}
      <p className="hint">{feedback.message}</p>
      {feedback.details != null && <pre className="json-view">{JSON.stringify(feedback.details, null, 2)}</pre>}
    </div>}
  </section>
}
