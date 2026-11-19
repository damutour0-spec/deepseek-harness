import { useState } from 'react'
import { GitBranch, ShieldCheck, TerminalSquare, X } from 'lucide-react'
import { Metrics, PageHeading, StatusTag } from './PlatformCommon'
import { post } from '@/api'
import { useFetch } from '@/hooks'

type Release = { id: string; artifact_id: string; content_digest: string; status: string; signature: string; approved_by: string }
type Instance = { id: string; node_id: string; status: string; observed_digest: string; desired_release_id: string; drift: boolean }
type Role = { id: string; name: string }
type Assignment = { id: string; runtime_instance_id: string; role_id: string; desired_release_id: string; desired_artifact_id: string; desired_content_digest: string; observed_artifact_id: string | null; observed_digest: string | null; accept_new_tasks: boolean; observed_accept_new_tasks: boolean; state: string; drift: boolean; last_heartbeat: string | null; last_error: string | null }
type TaskRun = { id: string; runtime_instance_id: string; package_release_id: string; role_package_id: string; status: string }
type RunEvent = { event_id: string; event_type: string; task_run_id: string; occurred_at: string; result_ref: string }

// ==================== 发布审批 ====================
export function ApprovalsPage({ onNotify }: { onNotify: (m: string) => void }) {
  const { data: relData, reload } = useFetch<{ items: Release[] }>('/api/v1/package-releases')
  const releases = relData?.items ?? []
  const pending = releases.filter((r) => r.status === 'PENDING_APPROVAL')
  const decided = releases.filter((r) => ['APPROVED', 'REJECTED', 'ACTIVE', 'SUPERSEDED'].includes(r.status))

  const approve = async (id: string) => {
    try { const r = await post<Release>(`/api/v1/package-releases/${id}/approve`, {}); reload(); onNotify(`已审批 ${r.id} → APPROVED，签名 ${r.signature?.slice(0, 20)}`) }
    catch (e) { onNotify(`审批失败：${(e as Error).message}`) }
  }
  const reject = async (id: string) => {
    try { await post(`/api/v1/package-releases/${id}/reject`, {}); reload(); onNotify(`已驳回 ${id}`) }
    catch (e) { onNotify(`驳回失败：${(e as Error).message}`) }
  }

  return <section className="platform-page" data-view="approvals">
    <PageHeading workspace="岗位与发布" eyebrow="APPROVAL CENTER" title="发布审批" description="审批绑定 contentDigest，生成 Ed25519 签名；审批人身份由服务端获取，不信任客户端 actorId。" />
    <Metrics items={[{ label: '待审批', value: String(pending.length), note: 'PENDING_APPROVAL' }, { label: '已决', value: String(decided.length), note: '含签名' }]} />
    <div className="panel-simple">
      <div className="section-heading"><div><span className="eyebrow">PENDING APPROVAL</span><h3>待审批发布</h3></div><code>{pending.length} 个</code></div>
      {pending.length ? <table className="data-table"><thead><tr><th>发布 id</th><th>产物</th><th>contentDigest</th><th>操作</th></tr></thead><tbody>{pending.map((r) => <tr key={r.id}><td className="mono">{r.id}</td><td className="mono">{r.artifact_id}</td><td className="mono">{(r.content_digest ?? '').slice(0, 24)}</td><td><button className="button button--primary button--small" onClick={() => approve(r.id)}><ShieldCheck size={13} />审批通过</button> <button className="button button--secondary button--small" onClick={() => reject(r.id)}><X size={13} />驳回</button></td></tr>)}</tbody></table> : <p className="hint">暂无待审批发布</p>}
    </div>
    <div className="panel-simple">
      <div className="section-heading"><div><span className="eyebrow">DECIDED</span><h3>已审批记录</h3></div></div>
      {decided.length ? <table className="data-table"><thead><tr><th>发布 id</th><th>状态</th><th>签名</th><th>审批人</th></tr></thead><tbody>{decided.map((r) => <tr key={r.id}><td className="mono">{r.id}</td><td><StatusTag value={r.status} /></td><td className="mono">{(r.signature ?? '—').slice(0, 28)}</td><td>{r.approved_by ?? '—'}</td></tr>)}</tbody></table> : <p className="hint">暂无</p>}
    </div>
  </section>
}

// ==================== Assignment（实例 × 岗位）====================
export function AssignmentsPage({ onNotify }: { onNotify: (m: string) => void }) {
  const { data: asgData, reload } = useFetch<{ items: Assignment[] }>('/api/v1/runtime-assignments')
  const { data: instData } = useFetch<{ items: Instance[] }>('/api/v1/runtime-instances')
  const { data: rolesData } = useFetch<{ items: Role[] }>('/api/v1/roles')
  const { data: relData } = useFetch<{ items: Release[] }>('/api/v1/package-releases')
  const [instId, setInstId] = useState('')
  const [roleId, setRoleId] = useState('')
  const [relId, setRelId] = useState('')
  const assignments = asgData?.items ?? []
  const instances = instData?.items ?? []
  const roles = rolesData?.items ?? []
  const releases = (relData?.items ?? []).filter((r) => ['APPROVED', 'CANARY', 'ONLINE_EVALUATING', 'ROLLOUT', 'ACTIVE'].includes(r.status))

  const upsert = async () => {
    if (!instId || !roleId) return onNotify('请选择实例和岗位')
    try {
      await post('/api/v1/runtime-assignments', { runtimeInstanceId: instId, roleId, desiredReleaseId: relId || null, acceptNewTasks: true })
      setInstId(''); setRoleId(''); setRelId(''); reload()
      onNotify('Assignment 已保存；节点收敛并上报 Observed 后才可接单')
    } catch (e) { onNotify(`保存失败：${(e as Error).message}`) }
  }

  return <section className="platform-page" data-view="assignments">
    <PageHeading workspace="运行中心" eyebrow="RUNTIME ASSIGNMENT" title="岗位 Assignment" description="发布与调度的最小权威单元：TaskRun 从这里派生版本事实；实例仅保留运行健康与旧版兼容目标。" />
    <Metrics items={[{ label: 'Assignment', value: String(assignments.length), note: '实例 × 岗位' }, { label: '可接单', value: String(assignments.filter((a) => a.state === 'ready' && a.observed_accept_new_tasks && !a.drift).length), note: 'Desired = Observed' }, { label: '漂移', value: String(assignments.filter((a) => a.drift).length), note: '停止新任务', alert: true }]} />
    <div className="panel-simple">
      <div className="section-heading"><div><span className="eyebrow">UPSERT</span><h3>配置 Assignment</h3></div></div>
      <div className="inline-form">
        <select value={instId} onChange={(e) => setInstId(e.target.value)}><option value="">选择实例…</option>{instances.map((i) => <option key={i.id} value={i.id}>{i.id}</option>)}</select>
        <select value={roleId} onChange={(e) => setRoleId(e.target.value)}><option value="">选择岗位…</option>{roles.map((r) => <option key={r.id} value={r.id}>{r.id}</option>)}</select>
        <select value={relId} onChange={(e) => setRelId(e.target.value)}><option value="">目标发布（可选）…</option>{releases.map((r) => <option key={r.id} value={r.id}>{r.id}</option>)}</select>
        <button className="button button--primary" onClick={upsert}><GitBranch size={14} />保存 Assignment</button>
      </div>
      <p className="hint">同一 DSH 进程当前只支持一个 active Artifact；多个 Assignment 必须指向相同 Release，否则节点 fail closed。</p>
    </div>
    <div className="panel-simple">
      <div className="section-heading"><div><span className="eyebrow">ASSIGNMENTS</span><h3>Desired / Observed</h3></div><code>{assignments.length} 个</code></div>
      {assignments.length ? <table className="data-table"><thead><tr><th>Assignment / 实例</th><th>岗位</th><th>Desired 发布 / Artifact</th><th>Observed Artifact / Digest</th><th>接单（目标 / 实际）</th><th>状态</th></tr></thead><tbody>{assignments.map((a) => <tr key={a.id}><td><code>{a.id}</code><br /><code>{a.runtime_instance_id}</code></td><td className="mono">{a.role_id}</td><td><code>{a.desired_release_id ?? '—'}</code><br /><code>{a.desired_artifact_id ?? '—'}</code></td><td><code>{a.observed_artifact_id ?? '—'}</code><br /><code>{a.observed_digest ? `${a.observed_digest.slice(0, 24)}…` : '—'}</code>{a.last_error && <p className="hint">{a.last_error}</p>}</td><td>{a.accept_new_tasks ? '是' : '否'} / {a.observed_accept_new_tasks ? '是' : '否'}</td><td><StatusTag value={a.drift ? 'DRIFT' : a.state} /></td></tr>)}</tbody></table> : <p className="hint">暂无 Assignment</p>}
    </div>
  </section>
}

// ==================== 运行台账 ====================
export function LedgerPage({ onNotify }: { onNotify: (m: string) => void }) {
  const { data: runsData, reload } = useFetch<{ items: TaskRun[] }>('/api/v1/task-runs')
  const { data: evData } = useFetch<{ items: RunEvent[] }>('/api/v1/events')
  const [selected, setSelected] = useState<TaskRun | null>(null)
  const runs = runsData?.items ?? []
  const events = evData?.items ?? []
  const active = selected ?? runs[0] ?? null
  const activeEvents = events.filter((e) => e.task_run_id === active?.id)

  return <section className="platform-page" data-view="ledger">
    <PageHeading workspace="运行中心" eyebrow="RUN LEDGER" title="运行台账" description="TaskRun 关联 NormalizedRunEvent 证据时间线：任务状态、工具调用、授权、上下文、模型与结果分别记录。" action="刷新台账" onAction={() => { reload(); onNotify('台账已刷新') }} />
    <Metrics items={[{ label: 'TaskRun', value: String(runs.length), note: '全部' }, { label: '事件', value: String(events.length), note: 'NormalizedRunEvent' }]} />
    <div className="task-workspace">
      <div className="task-list">{runs.map((item) => <button key={item.id} className={active?.id === item.id ? 'task-item is-active' : 'task-item'} onClick={() => setSelected(item)}><div className="task-item-top"><code>{item.id}</code><StatusTag value={item.status} /></div><strong>{item.role_package_id ?? item.runtime_instance_id}</strong><div><span>{item.package_release_id ?? '无发布'}</span></div></button>)}{!runs.length && <p className="hint">暂无 TaskRun</p>}</div>
      <section className="task-detail">
        {active ? <>
          <div className="task-detail-head"><div><span className="eyebrow">TASKRUN EVIDENCE / {active.id}</span><h2>{active.id}</h2><div><StatusTag value={active.status} /></div></div></div>
          <div className="task-proof-strip"><div><span>实例</span><code>{active.runtime_instance_id}</code></div><div><span>发布</span><code>{active.package_release_id ?? '—'}</code></div></div>
          <div className="task-timeline"><div className="section-heading"><div><span className="eyebrow">NORMALIZED RUN EVENTS</span><h3>证据时间线</h3></div><span className="mono">{activeEvents.length} EVENTS</span></div>
            {activeEvents.length ? activeEvents.map((e) => <div className="timeline-event" key={e.event_id}><div className="timeline-rail"><span><TerminalSquare size={13} /></span><i /></div><div><div className="timeline-event-title"><strong>{e.event_type}</strong><code>{e.occurred_at?.slice(0, 19) ?? ''}</code></div>{e.result_ref && <p className="mono">{e.result_ref}</p>}<span className="event-type">{e.event_id}</span></div></div>) : <p className="hint">该 TaskRun 暂无证据事件</p>}
          </div>
        </> : <p className="hint">选择 TaskRun 查看证据时间线。</p>}
      </section>
    </div>
  </section>
}
