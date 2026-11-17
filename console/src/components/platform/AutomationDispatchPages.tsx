// AUTO Dispatch 派发页：列表/筛选/详情 + 派发/重试/死信重放。
// 契约：.tasks/review/EAAGP-004-v2/architect/execution-pool-and-dsh-registration.md（AUTO 派发表硬规则）
// 真实 API：/api/v1/automation/dispatches（governance/src/automation/dispatch.ts）
import { useMemo, useState } from 'react'
import { Play, RefreshCw, RotateCcw, XCircle } from 'lucide-react'
import { Metrics, PageHeading, StatusTag } from './PlatformCommon'
import { EmptyBlock, ErrorBlock, Field, FieldGrid, LoadingBlock } from './PlatformStates'
import { ago, dispatchReplayBlocker, dispatchRetryBlocker, formatDateTime, shortDigest } from './market-utils'
import { post } from '@/api'
import { useFetch } from '@/hooks'

const DISPATCH_STATUSES = ['QUEUED', 'DISPATCHING', 'DISPATCHED', 'REJECTED', 'SKIPPED', 'DUPLICATE', 'CANCELLED'] as const

type DispatchRow = {
  dispatch_key: string
  tenant_id: string
  subscription_id: string
  subscription_revision: number
  trigger_type: string
  fire_at: string
  bucket: string | null
  priority: string
  status: string
  event_id: string | null
  payload_ref: string | null
  task_id: string | null
  run_id: string | null
  attempt_no: number
  pool_id: string | null
  pool_state: string
  ttl_paused_at: string | null
  ttl_paused_total_ms: string | number
  tool_state: string
  result_verification: string
  last_error: string | null
  last_error_detail: string | null
  dead_letter_id: string | null
  dead_letter_reason: string | null
  dead_letter_at: string | null
  dead_letter_replayed_at: string | null
  created_at: string
  updated_at: string
}

const dispatchPath = (dispatchKey: string) => `/api/v1/automation/dispatches/${encodeURIComponent(dispatchKey)}`
const describe = (error: unknown) => error instanceof Error ? error.message : String(error)

export function AutomationDispatchesPage({ onNotify }: { onNotify: (message: string) => void }) {
  const [status, setStatus] = useState('ALL')
  const [onlyDeadLetters, setOnlyDeadLetters] = useState(false)
  const [query, setQuery] = useState('')
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)

  const listPath = useMemo(() => {
    const params = new URLSearchParams()
    if (status !== 'ALL') params.set('status', status)
    const suffix = params.toString()
    return `/api/v1/automation/dispatches${suffix ? `?${suffix}` : ''}`
  }, [status])

  const dispatches = useFetch<DispatchRow[]>(listPath)
  const rows = useMemo(() => dispatches.data ?? [], [dispatches.data])
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return rows
      .filter((row) => !onlyDeadLetters || Boolean(row.dead_letter_id))
      .filter((row) => !needle || [row.dispatch_key, row.subscription_id, row.trigger_type, row.task_id ?? '', row.pool_id ?? ''].join(' ').toLowerCase().includes(needle))
  }, [rows, onlyDeadLetters, query])
  const activeKey = selectedKey ?? filtered[0]?.dispatch_key ?? null
  const active = filtered.find((row) => row.dispatch_key === activeKey) ?? null
  const retryBlocker = active ? dispatchRetryBlocker(active) : null
  const replayBlocker = active ? dispatchReplayBlocker(active) : null

  const queued = rows.filter((row) => row.status === 'QUEUED').length
  const rejected = rows.filter((row) => row.status === 'REJECTED').length
  const deadLetters = rows.filter((row) => Boolean(row.dead_letter_id)).length

  const run = async (label: string, action: () => Promise<void>) => {
    setBusy(true)
    try { await action() } catch (error) { onNotify(`${label}失败：${describe(error)}`) } finally { setBusy(false) }
  }

  const dispatchNow = (row: DispatchRow) => run('派发', async () => {
    const result = await post<{ idempotent: boolean; dispatch: DispatchRow; taskId?: string; runId?: string }>(`${dispatchPath(row.dispatch_key)}/dispatch`, {})
    dispatches.reload()
    onNotify(result.idempotent
      ? `派发记录 ${row.dispatch_key} 已存在 TaskRun，未重复创建`
      : `已派发 ${row.dispatch_key} → TaskRun ${result.taskId ?? '—'}（run ${result.runId ?? '—'}）`)
  })

  const retry = (row: DispatchRow) => run('重试', async () => {
    const blocker = dispatchRetryBlocker(row)
    if (blocker) throw new Error(blocker)
    const result = await post<{ dispatch: DispatchRow; attemptNo: number; taskId: string; runId: string }>(`${dispatchPath(row.dispatch_key)}/retry`, {})
    dispatches.reload()
    onNotify(`已重试 ${row.dispatch_key}（attempt ${result.attemptNo}）→ TaskRun ${result.taskId}`)
  })

  const replay = (row: DispatchRow) => run('重放', async () => {
    const blocker = dispatchReplayBlocker(row)
    if (blocker) throw new Error(blocker)
    if (!reason.trim()) throw new Error('重放必须填写理由（写入审计）')
    const result = await post<{ dispatch: DispatchRow; attemptNo: number; taskId: string; runId: string }>(`${dispatchPath(row.dispatch_key)}/replay`, { reason: reason.trim() })
    setReason('')
    dispatches.reload()
    onNotify(`死信 ${row.dead_letter_id ?? row.dispatch_key} 已重放（attempt ${result.attemptNo}）→ TaskRun ${result.taskId}`)
  })

  return <section className="platform-page" data-view="dispatches">
    <PageHeading
      workspace="运行中心"
      eyebrow="AUTOMATION DISPATCH"
      title="派发队列与死信"
      description="派发表是 AUTO 唯一调度事实：QUEUED → DISPATCHING；仅 REJECTED 且工具未执行可重试，死信不可关闭、只能带理由重放，结果待核实永不重试。"
      action="刷新派发"
      onAction={() => { dispatches.reload(); onNotify('派发队列已刷新') }}
    />
    <Metrics items={[
      { label: '本页记录', value: String(rows.length), note: 'GET /automation/dispatches' },
      { label: 'QUEUED', value: String(queued), note: '等待派发' },
      { label: 'REJECTED', value: String(rejected), note: '可分类重试' },
      { label: '死信', value: String(deadLetters), note: '不可关闭，仅可重放', alert: deadLetters > 0 },
    ]} />

    <div className="filter-bar">
      <label>状态
        <select value={status} onChange={(event) => setStatus(event.target.value)} aria-label="派发状态筛选">
          <option value="ALL">全部</option>
          {DISPATCH_STATUSES.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
      </label>
      <label className="filter-bar__check">
        <input type="checkbox" checked={onlyDeadLetters} onChange={(event) => setOnlyDeadLetters(event.target.checked)} />仅看死信
      </label>
      <label className="filter-bar__wide">搜索（dispatchKey / subscriptionId / taskId）
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="dk-..." aria-label="派发搜索" />
      </label>
      <div className="filter-bar__actions">
        <button className="button button--secondary" onClick={dispatches.reload}><RefreshCw size={13} />刷新</button>
      </div>
    </div>

    {dispatches.loading && !dispatches.data && <LoadingBlock label="正在读取派发队列…" />}
    {dispatches.error && <ErrorBlock message={dispatches.error} onRetry={dispatches.reload} />}
    {!dispatches.loading && !dispatches.error && !filtered.length && <EmptyBlock title="没有匹配的派发记录" description="派发记录由 APScheduler/触发器写入真实派发表；控制台不生成模拟派发，也不会关闭死信。" />}

    {!!filtered.length && <div className="task-workspace">
      <div className="task-list">
        {filtered.map((row) => <button
          key={`${row.tenant_id}:${row.dispatch_key}`}
          className={active?.dispatch_key === row.dispatch_key ? 'task-item is-active' : 'task-item'}
          onClick={() => setSelectedKey(row.dispatch_key)}
        >
          <div className="task-item-top"><code>{row.dispatch_key}</code><StatusTag value={row.dead_letter_id ? '死信' : row.status} /></div>
          <strong>{row.subscription_id} · {row.trigger_type}</strong>
          <div><span>attempt {row.attempt_no} · {row.priority}</span><span>{ago(row.created_at)}</span></div>
        </button>)}
      </div>
      <section className="task-detail">
        {active ? <>
          <div className="task-detail-head">
            <div>
              <span className="eyebrow">DISPATCH / {active.status}</span>
              <h2>{active.dispatch_key}</h2>
              <div><StatusTag value={active.dead_letter_id ? '死信' : active.status} /><span>attempt {active.attempt_no}</span><span>tool {active.tool_state}</span></div>
            </div>
            <button className="button button--secondary button--small" onClick={dispatches.reload}><RefreshCw size={13} />刷新</button>
          </div>
          <p className="hint">订阅 {active.subscription_id} · revision {active.subscription_revision} · {active.trigger_type} · fireAt {formatDateTime(active.fire_at)}</p>

          {active.dead_letter_id && <div className="platform-notice"><XCircle size={15} /><span>死信 {active.dead_letter_id}（{formatDateTime(active.dead_letter_at)}）：{active.dead_letter_reason ?? '未记录原因'}。死信不可关闭，只能带理由重放；结果待核实永不重放。</span></div>}
          {active.last_error && <div className="platform-notice"><XCircle size={15} /><span>最近错误 {active.last_error}{active.last_error_detail ? `：${active.last_error_detail}` : ''}</span></div>}

          <div className="section-heading"><div><span className="eyebrow">DISPATCH FACT</span><h3>派发与编排事实</h3></div></div>
          <FieldGrid>
            <Field label="status / poolState" value={`${active.status} / ${active.pool_state}`} mono />
            <Field label="tenantId" value={active.tenant_id} mono />
            <Field label="priority / bucket" value={`${active.priority} / ${active.bucket ?? '—'}`} mono />
            <Field label="eventId / payloadRef" value={`${active.event_id ?? '—'} / ${active.payload_ref ?? '—'}`} mono />
            <Field label="taskId / runId" value={`${active.task_id ?? '—'} / ${active.run_id ?? '—'}`} mono />
            <Field label="poolId" value={active.pool_id} mono />
            <Field label="toolState / verification" value={`${active.tool_state} / ${active.result_verification}`} mono />
            <Field label="attemptNo" value={String(active.attempt_no)} mono />
            <Field label="ttlPausedTotalMs" value={String(active.ttl_paused_total_ms)} mono />
            <Field label="created / updated" value={`${formatDateTime(active.created_at)} / ${formatDateTime(active.updated_at)}`} />
            <Field label="deadLetterReplayedAt" value={formatDateTime(active.dead_letter_replayed_at)} />
            <Field label="lineage" value={shortDigest(`${active.subscription_id}:${active.dispatch_key}`, 34)} mono />
          </FieldGrid>

          <div className="approval-panel">
            <span className="eyebrow">DISPATCH COMMANDS</span>
            <h3>派发 / 重试 / 死信重放</h3>
            <div className="release-action-row">
              {active.status === 'QUEUED' && !active.task_id && <button className="button button--primary button--full" disabled={busy} onClick={() => dispatchNow(active)}><Play size={14} />立即派发（创建 TaskRun）</button>}
              <button className="button button--secondary button--full" disabled={busy || Boolean(retryBlocker)} onClick={() => retry(active)}><RotateCcw size={14} />重试{retryBlocker ? '（不可用）' : `（attempt ${active.attempt_no + 1}）`}</button>
              {retryBlocker && <p className="hint">重试不可用：{retryBlocker}</p>}
              <input className="field-input" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="重放理由（必填，写入审计）" aria-label="重放理由" />
              <button className="button button--secondary button--full" disabled={busy || Boolean(replayBlocker)} onClick={() => replay(active)}><RotateCcw size={14} />死信重放{replayBlocker ? '（不可用）' : ''}</button>
              <p className="hint">{replayBlocker ? `重放不可用：${replayBlocker}` : '重放会新建 attempt 并重置 tool_state=NOT_INVOKED、result_verification=NOT_VERIFIED。'}</p>
            </div>
            <p className="hint">重试前置条件由服务端 classifyRetry 判定（仅 REJECTED、工具未执行、未达 3 次自动重试上限）；不可重试时服务端 409 并可能转死信。</p>
          </div>
        </> : <p className="hint">选择左侧派发记录查看工具状态、死信与重试/重放证据。</p>}
      </section>
    </div>}
  </section>
}
