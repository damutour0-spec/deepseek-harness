// SEC 双票（四眼）审批页。
//
// 契约：governance/src/sec-approvals.ts + .tasks/review/EAAGP-004-v2/architect/contract-rework/sec-approval-api-contract.md
// 真实 API：
//   GET  /api/v1/approvals?status=&kind=&tenantId=&subjectRef=&limit=
//   GET  /api/v1/approvals/{approvalId}
//   POST /api/v1/approvals/{approvalId}/decision-nonce   （先取一次性 nonce）
//   POST /api/v1/approvals/{approvalId}/decide           （decision + expectedPayloadHash + nonce）
//
// 硬约束（与任务卡一致）：
//   1. 不自动投票：必须先由人点“投 APPROVE/投 REJECT”，再在二次确认面板确认，才申请 nonce 并决策；
//   2. 不写 token、不缓存 nonce：nonce 只作为一次请求的局部变量存在，不写 localStorage/sessionStorage/URL；
//   3. 前端不替代后端 SoD/权限：投票入口只在 `detail.capabilities.canDecide === true` 且前端无额外阻塞项时才放开
//      （只会更严格）；真正是否允许由治理面裁决，403/409 错误码原样展示；
//   4. 不修改审批人数、不改 DB、不提供任何“跳过”路径。
import { useEffect, useRef, useState } from 'react'
import { BadgeCheck, KeyRound, ListChecks, RefreshCw, ShieldAlert, ShieldCheck, ShieldX, Undo2, X } from 'lucide-react'
import { Metrics, PageHeading, StatusTag } from './PlatformCommon'
import { EmptyBlock, ErrorBlock, Field, FieldGrid, LoadingBlock } from './PlatformStates'
import { toApiFailure, useApiResource, type ApiFailure } from './use-api-resource'
import { useApprovalList } from './use-approval-list'
import { formatDateTime, shortDigest } from './market-utils'
import { post } from '@/api'
import {
  APPROVAL_LIST_PAGE_SIZE,
  SEC_APPROVAL_KIND_FILTERS,
  SEC_APPROVAL_STATUS_FILTERS,
  approvalDetailPath,
  approvalEligibility,
  approvalProgress,
  confirmFacts,
  decidePath,
  decideRequestBody,
  decisionNoncePath,
  decisionResultFacts,
  describeApprovalError,
  hashPreview,
  validateDecisionInput,
  withdrawEligibility,
  withdrawFacts,
  withdrawPath,
  withdrawRequestBody,
  withdrawResultFacts,
  REJECT_REASON_MIN,
  type ApprovalDetail,
  type ApprovalErrorInfo,
  type DecisionResult,
  type SessionIdentity,
  type WithdrawResult,
} from './sec-approval-logic'

type PendingDecision = 'APPROVE' | 'REJECT'

type LastError = { info: ApprovalErrorInfo; failure: ApiFailure }

const identityOf = (identity: SessionIdentity | null | undefined): string | null =>
  identity?.userId ?? null

export function SecApprovalPage({ onNotify }: { onNotify: (message: string) => void }) {
  const identity = useApiResource<SessionIdentity>('/auth/me')
  const actorId = identityOf(identity.data)

  const [status, setStatus] = useState('PENDING')
  const [kind, setKind] = useState('ALL')
  const [tenantId, setTenantId] = useState('')
  const [subjectRef, setSubjectRef] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const [pending, setPending] = useState<PendingDecision | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [lastError, setLastError] = useState<LastError | null>(null)
  const [lastResult, setLastResult] = useState<DecisionResult | null>(null)

  // 撤回入口：默认禁用；只有后端 detail.capabilities.canWithdraw === true 才放开。
  const [withdrawOpen, setWithdrawOpen] = useState(false)
  const [withdrawReason, setWithdrawReason] = useState('')
  const [withdrawBusy, setWithdrawBusy] = useState(false)
  const withdrawBusyRef = useRef(false)
  const [withdrawError, setWithdrawError] = useState<LastError | null>(null)
  const [withdrawResult, setWithdrawResult] = useState<WithdrawResult | null>(null)

  const list = useApprovalList({ status, kind, tenantId, subjectRef })
  const items = list.items
  const activeId = selectedId ?? items[0]?.approvalId ?? null
  const detail = useApiResource<ApprovalDetail>(activeId ? approvalDetailPath(activeId) : null)
  const active = detail.data && detail.data.approvalId === activeId ? detail.data : null
  const progress = active ? approvalProgress(active) : null
  const eligibility = active ? approvalEligibility(active, actorId) : null
  const withdraw = active ? withdrawEligibility(active) : null

  // 切换审批时清掉上一条的命令/错误，避免把 A 的确认面板套到 B 上。
  useEffect(() => {
    setPending(null)
    setReason('')
    setLastError(null)
    setLastResult(null)
    setWithdrawOpen(false)
    setWithdrawReason('')
    setWithdrawError(null)
    setWithdrawResult(null)
  }, [activeId])

  const refreshAll = () => { list.reload(); detail.reload() }

  const openConfirm = (decision: PendingDecision) => {
    if (!active || !eligibility) return
    if (!eligibility.canDecide) {
      const first = eligibility.blockers[0]
      setLastError({
        info: describeApprovalError({ code: first?.code, message: first?.message }),
        failure: { code: first?.code ?? 'AUTHZ_DENIED', message: first?.message ?? '当前身份不可投票', details: undefined },
      })
      return
    }
    setLastError(null)
    setLastResult(null)
    setReason('')
    setPending(decision)
  }

  const cancelConfirm = () => { setPending(null); setReason('') }

  const submitDecision = async () => {
    if (!active || !pending || !eligibility) return
    // 单飞：并发点击（双击/网络慢时的重复确认）只允许一次 nonce + 一次 decide。
    if (busyRef.current) return
    const freshEligibility = approvalEligibility(active, actorId)
    if (!freshEligibility.canDecide) {
      const first = freshEligibility.blockers[0]
      setPending(null)
      setLastError({
        info: describeApprovalError({ code: first?.code, message: first?.message }),
        failure: { code: first?.code ?? 'AUTHZ_DENIED', message: first?.message ?? '当前身份不可投票', details: undefined },
      })
      return
    }
    let body: ReturnType<typeof decideRequestBody>
    try {
      // 先只做本地校验（hash 必须来自 detail、REJECT 理由长度），不合法时不申请 nonce。
      validateDecisionInput(active, pending, reason)
    } catch (error) {
      onNotify((error as Error).message)
      return
    }
    busyRef.current = true
    setBusy(true)
    setLastError(null)
    setLastResult(null)
    try {
      // 第 1 步：向后端申请一次性 nonce（页面不生成、不缓存）。
      const issued = await post<{ approvalId: string; nonce: string; expiresAt: string }>(
        decisionNoncePath(active.approvalId),
        {},
      )
      // 第 2 步：用真实 nonce + 后端给的 expectedPayloadHash 决策。
      body = decideRequestBody(active, pending, issued.nonce, reason)
      const result = await post<DecisionResult>(decidePath(active.approvalId), body)
      setLastResult(result)
      setPending(null)
      setReason('')
      refreshAll()
      const next = result.pendingCode === 'APPROVAL_SECOND_APPROVER_REQUIRED'
        ? `仍缺一票（${result.approvalsReceived}/${result.requiredApproverCount}），需要另一位不同审批人`
        : result.status
      onNotify(`${active.approvalId} ${result.decision} → ${result.status}；进度 ${result.approvalsReceived}/${result.requiredApproverCount}；${next}`)
    } catch (error) {
      const failure = toApiFailure(error)
      const info = describeApprovalError({ code: failure.code, message: failure.message })
      setLastError({ info, failure })
      // nonce 已消费/不匹配/状态被并发改动：先刷新权威状态，再让人决定下一步。
      if (info.refreshFirst) refreshAll()
      if (info.retryWithNewNonce) setPending(null)
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const openWithdraw = () => {
    if (!active || !withdraw) return
    if (!withdraw.canWithdraw) {
      const code = withdraw.blocker?.code ?? 'APPROVAL_WITHDRAWAL_DISABLED'
      const message = withdraw.blocker?.message ?? '后端未放行撤回'
      setWithdrawError({
        info: describeApprovalError({ code, message }),
        failure: { code, message, details: undefined },
      })
      return
    }
    setWithdrawError(null)
    setWithdrawResult(null)
    setWithdrawReason('')
    setWithdrawOpen(true)
  }

  const cancelWithdraw = () => { setWithdrawOpen(false); setWithdrawReason('') }

  const submitWithdraw = async () => {
    if (!active || !withdrawOpen) return
    // 单飞：撤回与决策一样只允许一次在途请求。
    if (withdrawBusyRef.current) return
    // 二次收窄：以“当前 detail 的后端能力”重新判定，不在打开面板时的快照上放行。
    const fresh = withdrawEligibility(active)
    if (!fresh.canWithdraw) {
      const code = fresh.blocker?.code ?? 'APPROVAL_WITHDRAWAL_DISABLED'
      const message = fresh.blocker?.message ?? '后端未放行撤回'
      setWithdrawOpen(false)
      setWithdrawError({ info: describeApprovalError({ code, message }), failure: { code, message, details: undefined } })
      return
    }
    let body: { reason?: string }
    try {
      // 能力为 false 时这里会抛错：即使 UI 状态被误改也不会发出绕过开关的请求。
      body = withdrawRequestBody(active, withdrawReason)
    } catch (error) {
      onNotify((error as Error).message)
      return
    }
    withdrawBusyRef.current = true
    setWithdrawBusy(true)
    setWithdrawError(null)
    setWithdrawResult(null)
    try {
      const result = await post<WithdrawResult>(withdrawPath(active.approvalId), body)
      setWithdrawResult(result)
      setWithdrawOpen(false)
      setWithdrawReason('')
      refreshAll()
      onNotify(`${active.approvalId} 已撤回 → ${result.status}${result.idempotentReplay ? '（幂等重放）' : ''}`)
    } catch (error) {
      const failure = toApiFailure(error)
      const info = describeApprovalError({ code: failure.code, message: failure.message })
      setWithdrawError({ info, failure })
      if (info.refreshFirst) refreshAll()
      if (info.terminal) setWithdrawOpen(false)
    } finally {
      withdrawBusyRef.current = false
      setWithdrawBusy(false)
    }
  }

  const pendingCount = items.filter((row) => row.status === 'PENDING').length
  const approvedCount = items.filter((row) => row.status === 'APPROVED').length
  const endedCount = items.filter((row) => ['EXPIRED', 'STALE', 'REJECTED', 'REVOKED'].includes(row.status)).length

  return <section className="platform-page" data-view="sec-approvals">
    <PageHeading
      workspace="岗位与发布"
      eyebrow="SEC FOUR-EYES / APPROVALS"
      title="SEC 双票审批"
      description="真实 SEC 审批事实：PENDING 列表（cursor 分页，>100 条可加载更多）、四眼进度（已收/需要、不同主体数、pendingCode）、审批资格与错误码。投票必须先取 decision-nonce 再 decide；撤回入口只在后端 capabilities.canWithdraw=true 时可用（开关默认关）。前端不替代后端 SoD 与权限判定。"
      action="刷新进度"
      onAction={refreshAll}
    />
    <Metrics items={[
      { label: '已加载审批', value: String(items.length), note: list.hasMore ? '可加载更多（cursor）' : '按当前筛选' },
      { label: 'PENDING', value: String(pendingCount), note: '可继续投票' },
      { label: 'APPROVED', value: String(approvedCount), note: '双票通过' },
      { label: '已终止', value: String(endedCount), note: 'EXPIRED / STALE / REJECTED / REVOKED', alert: endedCount > 0 },
    ]} />

    <div className="filter-bar">
      <label>状态
        <select value={status} onChange={(event) => setStatus(event.target.value)} aria-label="审批状态筛选">
          {SEC_APPROVAL_STATUS_FILTERS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
      </label>
      <label>类型
        <select value={kind} onChange={(event) => setKind(event.target.value)} aria-label="审批类型筛选">
          {SEC_APPROVAL_KIND_FILTERS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
      </label>
      <label className="filter-bar__wide">租户
        <input value={tenantId} onChange={(event) => setTenantId(event.target.value)} placeholder="tenant-a（可选）" aria-label="租户筛选" />
      </label>
      <label className="filter-bar__wide">审批对象 subjectRef
        <input value={subjectRef} onChange={(event) => setSubjectRef(event.target.value)} placeholder="lst_… / agr_…（可选）" aria-label="审批对象筛选" />
      </label>
      <div className="filter-bar__actions">
        <button className="button button--secondary" onClick={refreshAll}><RefreshCw size={13} />刷新列表</button>
      </div>
    </div>

    <p className="hint">
      当前身份（只读，来自 <code>/auth/me</code>）：<code>{actorId ?? (identity.error ? `读取失败 ${identity.error.code}` : '读取中…')}</code>
      {identity.data?.roles?.length ? <> · roles=<code>{identity.data.roles.join(', ')}</code></> : null}
      {identity.data?.tenantIds?.length ? <> · tenants=<code>{identity.data.tenantIds.join(', ')}</code></> : null}
      {' '}· 授权与 SoD 由治理面裁决，本页只做事实展示与请求转发。
    </p>

    {list.loading && !items.length && <LoadingBlock label="正在读取 SEC 审批列表…" />}
    {list.error && <ErrorBlock message={`${list.error.code}：${list.error.message}`} onRetry={list.reload} />}
    {!list.loading && !list.error && !items.length && <EmptyBlock
      title="没有匹配的审批"
      description="调整状态/类型筛选，或以申请人身份在 Listing / UsageGrant 页提交审核后，这里会出现带 requiredApproverCount 的 PENDING 审批。"
    />}

    {!!items.length && <div className="task-workspace">
      <div className="task-list">
        {items.map((row) => {
          const rowProgress = approvalProgress(row)
          return <button
            key={row.approvalId}
            className={activeId === row.approvalId ? 'task-item is-active' : 'task-item'}
            onClick={() => setSelectedId(row.approvalId)}
          >
            <div className="task-item-top"><code>{row.approvalId}</code><StatusTag value={row.status} /></div>
            <strong>{row.kind} · {row.subjectRef ?? '—'}</strong>
            <div><span>进度 {rowProgress.label}（不同主体 {rowProgress.distinctLabel}）</span><span>{row.tenantId}</span></div>
            <div><span>申请人 {row.requester?.principalId ?? '—'}</span><span>截止 {formatDateTime(row.expiresAt)}</span></div>
          </button>
        })}
        <div className="pagination-bar" data-testid="approval-list-progress" data-next-cursor={list.nextCursor ? 'true' : 'false'}>
          <span className="hint">已加载 {items.length} 条{list.pages > 1 ? `（${list.pages} 页）` : ''} · 服务端排序 created_at DESC, id DESC</span>
          {list.hasMore
            ? <button
              className="button button--secondary button--small"
              disabled={list.loadingMore}
              onClick={list.loadMore}
              data-testid="load-more"
            >{list.loadingMore ? '正在加载…' : `加载更多（下 ${APPROVAL_LIST_PAGE_SIZE} 条）`}</button>
            : <span className="hint">没有更多了（后端 nextCursor=null）</span>}
        </div>
        {list.loadMoreError && <div className="error-code-block" role="alert" data-load-more-error={list.loadMoreError.code}>
          <div className="error-code-block__head"><code>{list.loadMoreError.code}</code><strong>{describeApprovalError({ code: list.loadMoreError.code, message: list.loadMoreError.message }).title}</strong></div>
          <p>{describeApprovalError({ code: list.loadMoreError.code, message: list.loadMoreError.message }).guidance}</p>
          <p className="hint">已加载的 {items.length} 条仍然有效；可重试「加载更多」或刷新列表。</p>
        </div>}
      </div>

      <section className="task-detail">
        {active && progress && eligibility ? <>
          <div className="task-detail-head">
            <div>
              <span className="eyebrow">SEC APPROVAL / {active.status} / {active.kind}</span>
              <h2>{active.approvalId}</h2>
              <div>
                <StatusTag value={active.status} />
                <span>activationState <code>{active.activationState}</code></span>
                <span>进度 <strong>{progress.label}</strong></span>
                <span>不同主体 <strong>{progress.distinctLabel}</strong></span>
              </div>
            </div>
            <button className="button button--secondary button--small" onClick={() => { detail.reload(); list.reload() }}><RefreshCw size={13} />刷新进度</button>
          </div>

          {detail.error && <ErrorBlock message={`${detail.error.code}：${detail.error.message}`} onRetry={detail.reload} />}
          {detail.loading && <LoadingBlock label="正在读取审批详情…" />}

          <div className="section-heading"><div><span className="eyebrow">FOUR-EYES PROGRESS</span><h3>四眼进度与等待原因</h3></div>
            {progress.pendingCode && <code data-testid="pending-code">{progress.pendingCode}</code>}</div>
          <div className="metric-strip">
            <div><span>approvalsReceived / required</span><strong>{progress.label}</strong><small>后端计数</small></div>
            <div><span>distinctApproverCount</span><strong>{progress.distinctLabel}</strong><small>四眼以不同主体为准</small></div>
            <div><span>approvalsRemaining</span><strong>{progress.remaining}</strong><small>还差几票</small></div>
            <div className={progress.secondApproverRequired ? 'metric-strip__alert' : ''}><span>secondApproverRequired</span><strong>{progress.secondApproverRequired ? '是' : '否'}</strong><small>{progress.secondApproverRequired ? '换一位审批人继续' : '无需第二票或已满足'}</small></div>
          </div>
          {progress.secondApproverRequired && <div className="platform-notice" role="status">
            <ShieldAlert size={15} />
            <span>已通过 {progress.received} 票，仍需 {progress.remaining} 票且必须来自<b>不同</b>真实主体；同一人重复投票会被后端拒绝（409 {progress.pendingCode}）。</span>
          </div>}

          <div className="section-heading"><div><span className="eyebrow">PAYLOAD & IDENTITY</span><h3>审批对象与 payloadHash</h3></div><StatusTag value={`payloadHashResult ${active.payloadHashResult}`} /></div>
          <FieldGrid>
            <Field label="kind" value={active.kind} mono />
            <Field label="tenantId" value={active.tenantId} mono />
            <Field label="subjectType / subjectRef" value={`${active.subjectType ?? '—'} / ${active.subjectRef ?? '—'}`} mono />
            <Field label="requester（SoD 判定对象）" value={`${active.requester?.principalId ?? '—'}${active.requester?.displayName ? ` / ${active.requester.displayName}` : ''}`} />
            <Field label="payloadHashExpected" value={hashPreview(active.payloadHashExpected)} mono />
            <Field label="payloadHashCurrent" value={hashPreview(active.payloadHashCurrent)} mono />
            <Field label="invalidReason" value={active.invalidReason} mono />
            <Field label="policyVersion" value={active.policyVersion} mono />
            <Field label="createdAt" value={formatDateTime(active.createdAt)} />
            <Field label="expiresAt" value={formatDateTime(active.expiresAt)} />
            <Field label="decidedAt" value={formatDateTime(active.decidedAt)} />
            <Field label="capabilities" value={`canDecide=${String(active.capabilities?.canDecide)} · requiresNonce=${String(active.capabilities?.requiresNonce)}`} mono />
          </FieldGrid>

          <div className="section-heading"><div><span className="eyebrow">DECISIONS</span><h3>已投决策（approval_decisions）</h3></div><code>{active.decisions?.length ?? 0} 条</code></div>
          {active.decisions?.length
            ? <table className="data-table"><thead><tr><th>approverId</th><th>decision</th><th>reason</th><th>decidedAt</th></tr></thead>
              <tbody>{active.decisions.map((decision) => <tr key={decision.decisionId}>
                <td className="mono">{decision.approverId}</td>
                <td><StatusTag value={decision.decision} /></td>
                <td>{decision.reason ?? '—'}</td>
                <td className="mono">{formatDateTime(decision.decidedAt)}</td>
              </tr>)}</tbody></table>
            : <p className="hint">还没有决策记录：第一个 APPROVE 之后状态仍为 PENDING，并带 pendingCode（四眼等待第二票）。</p>}

          <div className="approval-panel">
            <div className="section-heading"><div><span className="eyebrow">ELIGIBILITY</span><h3>审批资格（后端权威 + 前端只收窄）</h3></div>
              <StatusTag value={eligibility.canDecide ? '可投票' : '不可投票'} /></div>
            <FieldGrid>
              <Field label="当前身份 actorId" value={eligibility.actorId} mono />
              <Field label="后端 capabilities.canDecide" value={String(eligibility.backendCanDecide)} mono />
              <Field label="requiresNonce" value={String(eligibility.requiresNonce)} mono />
              <Field label="前端判定" value={eligibility.canDecide ? '可行' : '存在阻塞项'} />
            </FieldGrid>
            {eligibility.blockers.length
              ? <ul className="blocker-list">{eligibility.blockers.map((blocker) => <li key={blocker.code}>
                <code>{blocker.code}</code><span>{blocker.message}</span>
              </li>)}</ul>
              : <p className="hint">没有发现前端可见的阻塞项。最终是否允许仍由治理面裁决（SoD / 角色 / nonce / payloadHash / 过期）。</p>}

            <div className="release-action-row">
              <button className="button button--primary button--small" disabled={!eligibility.canDecide || busy || pending !== null} onClick={() => openConfirm('APPROVE')}>
                <ShieldCheck size={14} />投 APPROVE
              </button>
              <button className="button button--secondary button--small" disabled={!eligibility.canDecide || busy || pending !== null} onClick={() => openConfirm('REJECT')}>
                <ShieldX size={14} />投 REJECT
              </button>
              <span className="hint">点击后仍需在下方二次确认面板确认；只有确认后才会申请 nonce。</span>
            </div>

            {pending && <div className="confirm-panel" role="dialog" aria-label={`确认 ${pending} 审批 ${active.approvalId}`} data-decision={pending}>
              <div className="section-heading">
                <div><span className="eyebrow">CONFIRM REQUIRED</span><h3>二次确认：{pending} 会写入审批决策与审计</h3></div>
                <code>{pending === 'APPROVE' ? 'APPROVE' : 'REJECT'}</code>
              </div>
              <FieldGrid>{confirmFacts(active).map((fact) => <Field key={fact.label} label={fact.label} value={fact.value} mono={fact.mono} />)}</FieldGrid>
              {pending === 'REJECT' && <label className="field-stack">驳回理由（≥{REJECT_REASON_MIN} 字符，写入审计）
                <input className="field-input" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="填写驳回理由" aria-label="驳回理由" />
              </label>}
              <p className="hint">确认后顺序为：<code>POST …/decision-nonce</code> → <code>POST …/decide</code>（expectedPayloadHash 取自上面的 payloadHashExpected，不接受手填）。nonce 一次性、5 分钟内有效，页面不缓存。</p>
              <div className="release-action-row">
                <button className="button button--primary button--small" disabled={busy} onClick={submitDecision}>
                  {pending === 'APPROVE' ? <><BadgeCheck size={14} />确认投出 APPROVE</> : <><ShieldX size={14} />确认驳回</>}
                </button>
                <button className="button button--secondary button--small" disabled={busy} onClick={cancelConfirm}><X size={13} />取消</button>
                {busy && <span className="hint" role="status"><KeyRound size={13} />正在申请 nonce 并决策…</span>}
              </div>
            </div>}

            {lastError && <div className="error-code-block" role="alert" data-error-code={lastError.info.code}>
              <div className="error-code-block__head"><code>{lastError.info.code}</code><strong>{lastError.info.title}</strong></div>
              <p>{lastError.info.guidance}</p>
              <p className="hint">后端 message：{lastError.failure.message}</p>
              {lastError.failure.details != null && <pre className="json-view">{JSON.stringify(lastError.failure.details, null, 2)}</pre>}
              <p className="hint">
                {lastError.info.retryWithNewNonce ? '处置：重新确认会申请新 nonce。' : '处置：不要复用该 nonce。'}
                {lastError.info.refreshFirst ? '已完成/请执行刷新，以刷新后的权威状态为准。' : ''}
              </p>
            </div>}

            {lastResult && <div className="platform-notice" role="status" data-decision-result={lastResult.status}>
              <ListChecks size={15} />
              <span>
                本次决策已记录：{decisionResultFacts(lastResult).map((fact) => `${fact.label}=${fact.value}`).join(' · ')}
                {lastResult.pendingCode === 'APPROVAL_SECOND_APPROVER_REQUIRED' ? '（四眼：需另一位不同审批人再投一票）' : ''}
              </span>
            </div>}
          </div>

          {/* 撤回：入口是否可用完全由后端 detail.capabilities.canWithdraw 决定；
              默认关时渲染禁用态 + 提示，页面不发请求、也不提供任何绕过路径。 */}
          {active.status === 'PENDING' && <div className="withdraw-panel" data-withdraw-state={withdraw?.canWithdraw ? 'enabled' : 'disabled'}>
            <div className="section-heading">
              <div><span className="eyebrow">WITHDRAW</span><h3>撤回审批（申请人 / 同租户 mkt.*.manage 代撤）</h3></div>
              <StatusTag value={withdraw?.canWithdraw ? '入口可用' : '入口禁用'} />
            </div>
            <FieldGrid>
              <Field label="后端 capabilities.canWithdraw" value={String(withdraw?.backendCanWithdraw)} mono />
              <Field label="后端开关" value="sec.approval.withdraw（SEC_APPROVAL_WITHDRAW_ENABLED，默认关）" />
            </FieldGrid>
            {withdraw?.canWithdraw
              ? <p className="hint">后端已放行撤回：确认后状态 → REVOKED，写 approval.withdrawn.v1 审计与 outbox；需要二次确认。</p>
              : <p className="hint" data-testid="withdraw-disabled-hint"><code>{withdraw?.blocker?.code}</code>：{withdraw?.blocker?.message}</p>}
            <div className="release-action-row">
              <button
                className="button button--secondary button--small"
                disabled={!withdraw?.canWithdraw || withdrawBusy || withdrawOpen || pending !== null}
                onClick={openWithdraw}
                data-testid="withdraw-button"
              ><Undo2 size={14} />撤回审批</button>
              <span className="hint">{withdraw?.canWithdraw ? '按钮只打开二次确认面板，确认后才发 POST …/withdraw。' : '开关未开 / 无资格时按钮禁用，页面不会发送撤回请求。'}</span>
            </div>

            {withdrawOpen && <div className="confirm-panel" role="dialog" aria-label={`确认撤回审批 ${active.approvalId}`} data-withdraw="true">
              <div className="section-heading">
                <div><span className="eyebrow">CONFIRM REQUIRED</span><h3>二次确认：撤回会把审批置为 REVOKED（终态）</h3></div>
                <code>WITHDRAW</code>
              </div>
              <FieldGrid>{withdrawFacts(active).map((fact) => <Field key={fact.label} label={fact.label} value={fact.value} mono={fact.mono} />)}</FieldGrid>
              <label className="field-stack">撤回理由（可选，写入审计）
                <input className="field-input" value={withdrawReason} onChange={(event) => setWithdrawReason(event.target.value)} placeholder="可选：填写撤回理由" aria-label="撤回理由" />
              </label>
              <p className="hint">确认后只发送一次 <code>POST …/withdraw</code>（body 只有可选的 reason）；旧状态以刷新后的权威 detail 为准。</p>
              <div className="release-action-row">
                <button className="button button--primary button--small" disabled={withdrawBusy} onClick={submitWithdraw}>
                  {withdrawBusy ? <><Undo2 size={14} />正在撤回…</> : <><Undo2 size={14} />确认撤回</>}
                </button>
                <button className="button button--secondary button--small" disabled={withdrawBusy} onClick={cancelWithdraw}><X size={13} />取消</button>
              </div>
            </div>}
          </div>}

          {/* 结果/错误放在 PENDING 面板之外：撤回成功后 detail 变 REVOKED，面板会隐藏，
              但撤回结果与失败原因仍必须留在页面上（可核对、可截图）。 */}
          {withdrawError && <div className="error-code-block" role="alert" data-withdraw-error-code={withdrawError.info.code}>
            <div className="error-code-block__head"><code>{withdrawError.info.code}</code><strong>{withdrawError.info.title}</strong></div>
            <p>{withdrawError.info.guidance}</p>
            <p className="hint">后端 message：{withdrawError.failure.message}</p>
            {withdrawError.failure.details != null && <pre className="json-view">{JSON.stringify(withdrawError.failure.details, null, 2)}</pre>}
          </div>}

          {withdrawResult && <div className="platform-notice" role="status" data-withdraw-result={withdrawResult.status}>
            <ShieldAlert size={15} />
            <span>撤回结果：{withdrawResultFacts(withdrawResult).map((fact) => `${fact.label}=${fact.value}`).join(' · ')}</span>
          </div>}

          <p className="hint">
            payloadHashExpected 摘要 {shortDigest(active.payloadHashExpected, 28)} · 严禁手填 hash、严禁代签；
            申请人自批会被后端 403 APPROVAL_SOD_VIOLATION 拒绝，同一人第二票会被 409 APPROVAL_SECOND_APPROVER_REQUIRED 拒绝。
          </p>
        </> : (!detail.error && <p className="hint">选择左侧审批查看四眼进度、审批资格与决策记录。</p>)}
      </section>
    </div>}
  </section>
}
