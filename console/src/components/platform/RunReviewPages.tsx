// RUN 复核队列：review-tasks 列表/筛选/详情 + 通过/驳回（payloadHash 绑定，过期闸门 410）。
// 契约：.tasks/review/EAAGP-004-v2/architect/sec-approval-api-contract.md（审批同口径：绑定 payloadHash）
// 真实 API：/api/v1/review-tasks、/api/v1/task-runs/{id}/review（governance/src/task-run-review.ts）
import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, RefreshCw, ShieldCheck, XCircle } from 'lucide-react'
import { Metrics, PageHeading, StatusTag } from './PlatformCommon'
import { EmptyBlock, ErrorBlock, Field, FieldGrid, LoadingBlock } from './PlatformStates'
import { formatDateTime, shortDigest } from './market-utils'
import { get, post } from '@/api'
import { useFetch } from '@/hooks'

const REVIEW_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'CANCELLED'] as const

type ReviewTask = {
  reviewTaskId: string
  tenantId: string
  taskRunId: string
  gateId: string
  status: string
  gatePoint: string
  payloadHash: string
  capabilityDigest: string | null
  reviewRequiredReason: string
  policyVersion: string
  reviewerRole: string | null
  decidedBy: string | null
  decidedAt: string | null
  decisionNote: string | null
  slaDeadlineAt: string | null
  expiresAt: string | null
  createdAt: string | null
}
type ReviewGate = {
  gateId: string
  taskRunId: string
  gatePoint: string
  status: string
  payloadHash: string
  riskClass: string | null
  reviewRequiredReason: string
  policyVersion: string
  outputTarget: Record<string, unknown>
  suspended: Record<string, unknown>
  resumeCount: number
  createdAt: string | null
  updatedAt: string | null
}
type ReviewHold = {
  reviewHoldId: string
  taskRunId: string
  reviewTaskId: string | null
  runtimeInstanceId: string
  poolId: string | null
  status: string
  releasedSlot: boolean
  releasedLease: boolean
  workload: Record<string, unknown>
  payloadHash: string
  releaseReason: string | null
  heldAt: string | null
  releasedAt: string | null
  expiresAt: string | null
}
type OutputDelivery = { deliveryId: string; outputType: string; attempt: number; payloadHash: string; effectKey: string; status: string; deliveredAt: string | null }
type ReviewSnapshot = {
  taskRunId: string
  status: string
  reviewState: string | null
  outputStatus: string | null
  payloadHash: string | null
  outputTarget: Record<string, unknown> | null
  termination: Record<string, unknown> | null
  gate: ReviewGate | null
  reviewTask: ReviewTask | null
  reviewHold: ReviewHold | null
  deliveries: OutputDelivery[]
  deliveryCount: number
}
type ReviewListResponse = {
  items: ReviewTask[]
  nextCursor: string | null
  pendingCount: number
  reviewer: string | null
  reviewerRoles: string[]
}

const decidePath = (reviewTaskId: string) => `/api/v1/review-tasks/${encodeURIComponent(reviewTaskId)}/decide`
const describe = (error: unknown) => error instanceof Error ? error.message : String(error)

export function RunReviewQueuePage({ onNotify }: { onNotify: (message: string) => void }) {
  const [tenantId, setTenantId] = useState('')
  const [tenantReady, setTenantReady] = useState(false)
  const [status, setStatus] = useState('PENDING')
  const [taskRunFilter, setTaskRunFilter] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [expectedHash, setExpectedHash] = useState('')
  const [busy, setBusy] = useState(false)
  const [lastResult, setLastResult] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    get<{ defaultTenantId?: string | null }>('/auth/me')
      .then((me) => {
        if (cancelled) return
        const id = typeof me?.defaultTenantId === 'string' ? me.defaultTenantId.trim() : ''
        setTenantId(id)
      })
      .catch(() => {
        // 预填失败时保持空值，避免再硬编码 default 触发 403。
      })
      .finally(() => { if (!cancelled) setTenantReady(true) })
    return () => { cancelled = true }
  }, [])

  const listPath = useMemo(() => {
    if (!tenantReady) return null
    const params = new URLSearchParams({ limit: '100' })
    if (tenantId.trim()) params.set('tenantId', tenantId.trim())
    if (status !== 'ALL') params.set('status', status)
    if (taskRunFilter.trim()) params.set('taskRunId', taskRunFilter.trim())
    return `/api/v1/review-tasks?${params.toString()}`
  }, [tenantId, status, taskRunFilter, tenantReady])

  const list = useFetch<ReviewListResponse>(listPath)
  const items = useMemo(() => list.data?.items ?? [], [list.data])
  const activeId = selectedId ?? items[0]?.reviewTaskId ?? null
  const detail = useFetch<ReviewTask>(activeId ? `/api/v1/review-tasks/${encodeURIComponent(activeId)}` : null)
  const active = detail.data && detail.data.reviewTaskId === activeId
    ? detail.data
    : items.find((task) => task.reviewTaskId === activeId) ?? null
  const snapshot = useFetch<ReviewSnapshot>(active ? `/api/v1/task-runs/${encodeURIComponent(active.taskRunId)}/review` : null)

  const decide = async (decision: 'APPROVE' | 'REJECT') => {
    if (!active) return
    setBusy(true)
    try {
      const result = await post<Record<string, unknown>>(decidePath(active.reviewTaskId), {
        decision,
        reason: note.trim() || undefined,
        expectedPayloadHash: expectedHash.trim() || active.payloadHash,
      })
      setLastResult(JSON.stringify(result, null, 2))
      setNote(''); setExpectedHash('')
      list.reload(); detail.reload(); snapshot.reload()
      onNotify(`复核 ${active.reviewTaskId} 已${decision === 'APPROVE' ? '通过（按 payloadHash 投递）' : '驳回（终止链）'}`)
    } catch (error) {
      onNotify(`复核决策失败：${describe(error)}`)
    } finally { setBusy(false) }
  }

  return <section className="platform-page" data-view="review-tasks">
    <PageHeading
      workspace="运行中心"
      eyebrow="RUN REVIEW QUEUE"
      title="复核队列"
      description="结果命中高风险闸门时先进入复核：只释放槽位不释放 Lease，结论绑定 payloadHash；通过才投递，驳回即终止链，过期不自动通过。"
      action="刷新队列"
      onAction={() => { list.reload(); detail.reload(); snapshot.reload(); onNotify('复核队列已刷新') }}
    />
    <Metrics items={[
      { label: '待决', value: String(list.data?.pendingCount ?? 0), note: 'PENDING（租户范围）' },
      { label: '本页条目', value: String(items.length), note: 'GET /api/v1/review-tasks' },
      { label: '复核人', value: list.data?.reviewer ?? '—', note: (list.data?.reviewerRoles ?? []).join(', ') || '身份由治理服务验证' },
      { label: '已决（本页）', value: String(items.filter((task) => task.status !== 'PENDING').length), note: 'APPROVED / REJECTED / EXPIRED / CANCELLED' },
    ]} />

    <div className="filter-bar">
      <label>租户
        <input value={tenantId} onChange={(event) => setTenantId(event.target.value)} placeholder="default" aria-label="租户" />
      </label>
      <label>状态
        <select value={status} onChange={(event) => setStatus(event.target.value)} aria-label="复核状态筛选">
          <option value="ALL">全部</option>
          {REVIEW_STATUSES.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
      </label>
      <label className="filter-bar__wide">taskRunId
        <input value={taskRunFilter} onChange={(event) => setTaskRunFilter(event.target.value)} placeholder="run_..." aria-label="TaskRun 筛选" />
      </label>
      <div className="filter-bar__actions">
        <button className="button button--secondary" onClick={list.reload}><RefreshCw size={13} />刷新</button>
      </div>
    </div>

    {list.loading && !list.data && <LoadingBlock label="正在读取复核队列…" />}
    {list.error && <ErrorBlock message={list.error} onRetry={list.reload} />}
    {!list.loading && !list.error && !items.length && <EmptyBlock title="没有匹配的复核任务" description="复核任务只在结果命中高风险闸门时产生（REVIEW 判定），由真实 TaskRun 结果提交触发；控制台不生成模拟复核。" />}

    {!!items.length && <div className="task-workspace">
      <div className="task-list">
        {items.map((task) => <button
          key={task.reviewTaskId}
          className={active?.reviewTaskId === task.reviewTaskId ? 'task-item is-active' : 'task-item'}
          onClick={() => { setSelectedId(task.reviewTaskId); setLastResult(null) }}
        >
          <div className="task-item-top"><code>{task.reviewTaskId}</code><StatusTag value={task.status} /></div>
          <strong>{task.reviewRequiredReason}</strong>
          <div><span>{task.gatePoint} · {shortDigest(task.payloadHash, 16)}</span><span>{formatDateTime(task.createdAt)}</span></div>
        </button>)}
      </div>
      <section className="task-detail">
        {active ? <>
          <div className="task-detail-head">
            <div>
              <span className="eyebrow">REVIEW TASK / {active.status}</span>
              <h2>{active.reviewTaskId}</h2>
              <div><StatusTag value={active.status} /><span>gate {active.gatePoint}</span><span>TaskRun {active.taskRunId}</span></div>
            </div>
            <button className="button button--secondary button--small" onClick={() => { detail.reload(); snapshot.reload() }}><RefreshCw size={13} />刷新详情</button>
          </div>
          <p className="hint">触发原因 {active.reviewRequiredReason} · 策略版本 {active.policyVersion} · 创建 {formatDateTime(active.createdAt)}</p>
          {detail.error && <ErrorBlock message={detail.error} onRetry={detail.reload} />}

          <div className="section-heading"><div><span className="eyebrow">REVIEW TASK</span><h3>复核待办与结论</h3></div><StatusTag value={active.status} /></div>
          <FieldGrid>
            <Field label="payloadHash" value={shortDigest(active.payloadHash, 34)} mono />
            <Field label="capabilityDigest" value={shortDigest(active.capabilityDigest, 30)} mono />
            <Field label="gateId / tenantId" value={`${active.gateId} / ${active.tenantId}`} mono />
            <Field label="reviewerRole" value={active.reviewerRole} mono />
            <Field label="slaDeadlineAt" value={formatDateTime(active.slaDeadlineAt)} />
            <Field label="expiresAt（过期不自动通过）" value={formatDateTime(active.expiresAt)} />
            <Field label="decidedBy / decidedAt" value={`${active.decidedBy ?? '—'} / ${formatDateTime(active.decidedAt)}`} />
            <Field label="decisionNote" value={active.decisionNote} />
          </FieldGrid>

          <div className="section-heading"><div><span className="eyebrow">RUN EVIDENCE</span><h3>TaskRun 复核证据</h3></div><code>{snapshot.data ? `${snapshot.data.deliveryCount} deliveries` : '—'}</code></div>
          {snapshot.loading && !snapshot.data && <LoadingBlock label="正在读取 TaskRun 复核快照…" />}
          {snapshot.error && <ErrorBlock message={snapshot.error} onRetry={snapshot.reload} />}
          {snapshot.data && <>
            <FieldGrid>
              <Field label="run.status / reviewState" value={`${snapshot.data.status} / ${snapshot.data.reviewState ?? '—'}`} mono />
              <Field label="outputStatus" value={snapshot.data.outputStatus} mono />
              <Field label="run.payloadHash" value={shortDigest(snapshot.data.payloadHash, 34)} mono />
              <Field label="gate.status / riskClass" value={snapshot.data.gate ? `${snapshot.data.gate.status} / ${snapshot.data.gate.riskClass ?? '—'}` : '—'} />
              <Field label="reviewHold" value={snapshot.data.reviewHold ? `${snapshot.data.reviewHold.status}（槽位释放 ${snapshot.data.reviewHold.releasedSlot ? '是' : '否'} / Lease 释放 ${snapshot.data.reviewHold.releasedLease ? '是' : '否'}）` : '无'} />
              <Field label="termination" value={snapshot.data.termination ? JSON.stringify(snapshot.data.termination) : '无'} mono />
            </FieldGrid>
            <div className="panel-simple">
              <div className="section-heading"><div><span className="eyebrow">OUTPUT DELIVERY</span><h3>结果投递台账</h3></div><code>{snapshot.data.deliveryCount} 条</code></div>
              {snapshot.data.deliveries.length ? <table className="data-table"><thead><tr><th>deliveryId</th><th>outputType</th><th>attempt</th><th>status</th><th>payloadHash</th><th>deliveredAt</th></tr></thead><tbody>
                {snapshot.data.deliveries.map((delivery) => <tr key={delivery.deliveryId}><td className="mono">{delivery.deliveryId}</td><td className="mono">{delivery.outputType}</td><td>{delivery.attempt}</td><td><StatusTag value={delivery.status} /></td><td className="mono">{shortDigest(delivery.payloadHash, 22)}</td><td className="mono">{formatDateTime(delivery.deliveredAt)}</td></tr>)}
              </tbody></table> : <p className="hint">尚无投递记录（通过后才按 payloadHash 幂等投递）</p>}
            </div>
          </>}

          <div className="approval-panel">
            <span className="eyebrow">REVIEW DECISION</span>
            <h3>通过 / 驳回</h3>
            {active.status === 'PENDING' ? <>
              <div className="form-grid">
                <label className="form-grid__wide">结论说明（写入 decisionNote）
                  <input value={note} onChange={(event) => setNote(event.target.value)} placeholder="通过 / 驳回理由" aria-label="结论说明" />
                </label>
                <label className="form-grid__wide">expectedPayloadHash（默认使用当前 payloadHash，防止审批对象漂移）
                  <input value={expectedHash} onChange={(event) => setExpectedHash(event.target.value)} placeholder={active.payloadHash} aria-label="expectedPayloadHash" />
                </label>
              </div>
              <div className="release-action-row">
                <button className="button button--primary button--full" disabled={busy} onClick={() => decide('APPROVE')}><CheckCircle2 size={14} />通过（APPROVE，按 payloadHash 投递）</button>
                <button className="button button--secondary button--full" disabled={busy} onClick={() => decide('REJECT')}><XCircle size={14} />驳回（REJECT，终止链）</button>
              </div>
              <p className="hint">通过要求闸门、运行与待办三处 payloadHash 一致；payload 变化会作废闸门（409 REVIEW_PAYLOAD_HASH_MISMATCH），超过 expiresAt 返回 410，不自动通过。</p>
            </> : <p className="hint">该复核任务已为 {active.status}，不可再决策；结论与证据保持可查。</p>}
            {lastResult && <><span className="eyebrow">LAST DECISION RESULT</span><pre className="json-view">{lastResult}</pre></>}
            {!lastResult && <div className="platform-notice"><ShieldCheck size={15} /><span>复核决策需要 reviewer 角色（admin / automation-reviewer / reviewer / sec-approver）；身份由治理服务验证。</span></div>}
          </div>
        </> : <p className="hint">选择左侧复核任务查看闸门、ReviewHold 与投递证据。</p>}
      </section>
    </div>}
  </section>
}
