import { useState } from 'react'
import { Activity, AlertTriangle, CheckCircle2, GitBranch, Pause, Play, Server, Square, TerminalSquare } from 'lucide-react'
import { Metrics, PageHeading, StatusTag } from './PlatformCommon'
import type { PlatformView } from '@/types/platform'
import { post, put } from '@/api'
import { useFetch } from '@/hooks'

type Node = { id: string; name: string; tenant_id: string; enrollment_status: string; last_seen: string }
type Instance = { id: string; node_id: string; runtime_version: string; status: string; observed_digest: string; observed_artifact_id: string; desired_release_id: string; last_heartbeat: string; accept_new_tasks: boolean; drift: boolean }
type TaskRun = { id: string; runtime_instance_id: string; assignment_id: string | null; package_release_id: string; role_package_id: string; artifact_id: string | null; runtime_type: string | null; runtime_version: string | null; context_snapshot_id: string | null; context_delivery_required: boolean; status: string }
type Assignment = { id: string; runtime_instance_id: string; role_id: string; desired_release_id: string; desired_artifact_id: string; accept_new_tasks: boolean; observed_accept_new_tasks: boolean; state: string; drift: boolean }
type ContextDeliveryMetadata = { key_id: string; expires_at: string; lease_id: string | null; lease_expires_at: string | null; delivered_at: string | null; acknowledged_at: string | null; available: boolean }
type ContextSnapshot = { id: string; status: string; runtime_context_hash: string; provider_ids: string[]; stable_asset_versions: Array<{ section: string; versionId: string }>; manifest: Array<{ key: string; section: string; injection: string; injectedTokens?: number; reason: string | null }>; token_budget: number | null; injected_tokens: number; denied_count: number; trimmed_count: number; observed_at: string | null; expires_at: string | null; sensitiveTextStored: boolean | null; contextDelivery: ContextDeliveryMetadata | null }

function ago(ts: string | null | undefined): string {
  if (!ts) return '—'
  const diff = Date.now() - new Date(ts).getTime()
  if (diff < 0) return '刚刚'
  const s = Math.floor(diff / 1000)
  if (s < 60) return `${s}秒前`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}分钟前`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}小时前`
  return `${Math.floor(h / 24)}天前`
}

// ==================== Node 与 RuntimeInstance ====================
export function FleetPage({ onNotify }: { onNotify: (m: string) => void }) {
  const { data: nodesData, reload: reloadNodes } = useFetch<{ items: Node[] }>('/api/v1/nodes')
  const { data: instData, reload: reloadInst } = useFetch<{ items: Instance[] }>('/api/v1/runtime-instances')
  const { data: relData } = useFetch<{ items: { id: string }[] }>('/api/v1/package-releases')
  const [token, setToken] = useState('')
  const [tokenNodeId, setTokenNodeId] = useState('')
  const [nodeId, setNodeId] = useState('')
  const [nodeName, setNodeName] = useState('')
  const [selected, setSelected] = useState<Instance | null>(null)
  const nodes = nodesData?.items ?? []
  const instances = instData?.items ?? []
  const releases = relData?.items ?? []
  const active = selected ?? instances[0] ?? null

  const issueToken = async () => {
    try {
      const r = await post<{ token: string }>('/api/v1/enrollment-tokens', { nodeId: tokenNodeId || undefined, ttlSeconds: 3600 })
      setToken(r.token)
      onNotify('已签发一次性 enrollment token（1 小时有效）')
    } catch (e) { onNotify(`签发失败：${(e as Error).message}`) }
  }
  const copyToken = async () => {
    if (!token) return
    try { await navigator.clipboard.writeText(token); onNotify('token 已复制到剪贴板') }
    catch { onNotify('复制失败，请手动复制') }
  }
  const registerNode = async () => {
    if (!nodeId.trim()) return onNotify('请填写节点 id')
    try {
      await post('/api/v1/nodes', { id: nodeId.trim(), name: nodeName || nodeId.trim(), enrollmentToken: token || undefined })
      setNodeId(''); setNodeName(''); setToken(''); reloadNodes(); reloadInst()
      onNotify(`节点 ${nodeId.trim()} 已注册`)
    } catch (e) { onNotify(`注册失败：${(e as Error).message}`) }
  }
  const [instId, setInstId] = useState('')
  const [instNodeId, setInstNodeId] = useState('')
  const [desiredReleaseId, setDesiredReleaseId] = useState('')

  const registerInstance = async () => {
    if (!instId.trim() || !instNodeId) return onNotify('请填写实例 id 并选择节点')
    try {
      await post('/api/v1/runtime-instances', { id: instId.trim(), nodeId: instNodeId })
      setInstId(''); setInstNodeId(''); reloadInst()
      onNotify(`实例 ${instId.trim()} 已注册`)
    } catch (e) { onNotify(`注册失败：${(e as Error).message}`) }
  }
  const setDesired = async () => {
    if (!active) return
    try {
      await put(`/api/v1/runtime-instances/${active.id}/desired`, { desiredReleaseId: desiredReleaseId || null, acceptNewTasks: true })
      setDesiredReleaseId(''); reloadInst()
      onNotify(`已更新 ${active.id} 的 DesiredState`)
    } catch (e) { onNotify(`设置失败：${(e as Error).message}`) }
  }
  return <section className="platform-page" data-view="fleet">
    <PageHeading workspace="运行中心" eyebrow="FLEET DESIRED / OBSERVED" title="Node 与 RuntimeInstance" description="节点注册需 enrollment token；实例上报 ObservedState，中心维护 DesiredState 并检测漂移。" />
    <Metrics items={[{ label: 'Node', value: String(nodes.length), note: '已注册' }, { label: '实例', value: String(instances.length), note: 'RuntimeInstance' }, { label: 'Drift', value: String(instances.filter((i) => i.drift).length), note: '不接新任务', alert: true }]} />
    <div className="panel-simple">
      <div className="section-heading"><div><span className="eyebrow">ISSUE TOKEN</span><h3>签发注册令牌</h3></div></div>
      <div className="inline-form">
        <input placeholder="绑定节点 id（可选，如 node-dsh-01）" value={tokenNodeId} onChange={(e) => setTokenNodeId(e.target.value)} />
        <button className="button button--primary" onClick={issueToken}>签发 token</button>
      </div>
      {token && <div className="token-box"><code className="mono">{token}</code><button className="button button--secondary button--small" onClick={copyToken}>复制</button></div>}
    </div>
    <div className="panel-simple">
      <div className="section-heading"><div><span className="eyebrow">ENROLL</span><h3>注册节点</h3></div></div>
      <div className="inline-form">
        <input placeholder="节点 id（node-east-01）" value={nodeId} onChange={(e) => setNodeId(e.target.value)} />
        <input placeholder="名称" value={nodeName} onChange={(e) => setNodeName(e.target.value)} />
        <input placeholder="enrollment token（可选，签发后自动填入）" value={token} onChange={(e) => setToken(e.target.value)} />
        <button className="button button--primary" onClick={registerNode}><Server size={14} />注册节点</button>
      </div>
    </div>
    <div className="panel-simple">
      <div className="section-heading"><div><span className="eyebrow">INSTANCE</span><h3>注册实例</h3></div></div>
      <div className="inline-form">
        <input placeholder="实例 id（dsh-east-01）" value={instId} onChange={(e) => setInstId(e.target.value)} />
        <select value={instNodeId} onChange={(e) => setInstNodeId(e.target.value)}><option value="">选择节点…</option>{nodes.map((n) => <option key={n.id} value={n.id}>{n.id}</option>)}</select>
        <button className="button button--primary" onClick={registerInstance}><Server size={14} />注册实例</button>
      </div>
    </div>
    <div className="panel-simple">
      <div className="section-heading"><div><span className="eyebrow">NODES</span><h3>节点</h3></div><code>{nodes.length} 个</code></div>
      {nodes.length ? <table className="data-table"><thead><tr><th>节点 id</th><th>注册状态</th><th>心跳</th><th>实例数</th></tr></thead><tbody>{nodes.map((n) => <tr key={n.id}><td className="mono">{n.id}</td><td><StatusTag value={n.enrollment_status === 'enrolled' ? 'enrolled' : 'pending'} /></td><td>{ago(n.last_seen)}</td><td>{instances.filter((i) => i.node_id === n.id).length}</td></tr>)}</tbody></table> : <p className="hint">暂无节点</p>}
    </div>
    <div className="fleet-workspace">
      <div className="node-list"><div className="node-list-head"><span>实例</span><span>心跳</span><span>状态</span></div>{instances.map((item) => <button key={item.id} className={active?.id === item.id ? 'node-item is-active' : 'node-item'} onClick={() => setSelected(item)}><div><strong>{item.id}</strong><code>{item.node_id} · DSH {item.runtime_version}</code></div><span>{ago(item.last_heartbeat)}</span><StatusTag value={item.drift ? 'DRIFT' : item.status} /></button>)}{!instances.length && <p className="hint">暂无实例</p>}</div>
      <section className="instance-detail">
        {active ? <>
          <div className="section-heading"><div><span className="eyebrow">INSTANCE DETAIL / {active.id}</span><h2>{active.id}</h2></div><StatusTag value={active.drift ? 'DRIFT' : active.status} /></div>
          <div className="state-comparison"><div className="state-column"><span className="eyebrow">DESIRED STATE / 中心目标</span><dl><div><dt>目标发布</dt><dd className="mono">{active.desired_release_id ?? '—'}</dd></div><div><dt>接新任务</dt><dd>{active.accept_new_tasks ? '是' : '否'}</dd></div></dl></div><div className="state-compare-divider"><Activity size={18} /><span>RECONCILE</span></div><div className={active.drift ? 'state-column state-column--drift' : 'state-column'}><span className="eyebrow">OBSERVED STATE / 节点事实</span><dl><div><dt>实际 artifact</dt><dd className="mono">{active.observed_artifact_id ?? '—'}</dd></div><div><dt>实际 digest</dt><dd className="mono">{active.observed_digest ?? '—'}</dd></div><div><dt>心跳</dt><dd>{ago(active.last_heartbeat)}</dd></div></dl></div></div>
          {active.drift && <div className="platform-notice"><AlertTriangle size={15} /><span>Desired ≠ Observed：实例保持 Drift，不接收新任务。</span></div>}
          <div className="panel-simple">
            <div className="section-heading"><div><span className="eyebrow">SET DESIRED</span><h3>设置目标发布</h3></div></div>
            <div className="inline-form">
              <select value={desiredReleaseId} onChange={(e) => setDesiredReleaseId(e.target.value)}>
                <option value="">选择发布…</option>
                {releases.map((r) => <option key={r.id} value={r.id}>{r.id}</option>)}
              </select>
              <button className="button button--primary" onClick={setDesired}><GitBranch size={14} />更新 DesiredState</button>
            </div>
          </div>
          <div className="panel-simple"><p className="hint">心跳与 ObservedState 仅由真实 node-agent 上报；控制台不提供模拟心跳写入。</p></div>
        </> : <p className="hint">选择实例查看 Desired/Observed 对比。</p>}
      </section>
    </div>
  </section>
}

// ==================== Task / TaskRun ====================
const TASKRUN_ACTIONS: Record<string, { label: string; to: string; icon: React.ComponentType<{ size?: number }> }[]> = {
  PENDING: [{ label: '派发', to: 'dispatch', icon: Play }],
  DISPATCHING: [{ label: '启动', to: 'start', icon: Play }],
  RUNNING: [{ label: '请求暂停', to: 'pause', icon: Pause }, { label: '完成', to: 'complete', icon: CheckCircle2 }, { label: '失败', to: 'fail', icon: AlertTriangle }, { label: '请求取消', to: 'cancel', icon: Square }],
  PAUSE_REQUESTED: [{ label: '确认暂停', to: 'paused', icon: Pause }],
  PAUSED: [{ label: '恢复', to: 'resume', icon: Play }, { label: '完成', to: 'complete', icon: CheckCircle2 }, { label: '失败', to: 'fail', icon: AlertTriangle }, { label: '请求取消', to: 'cancel', icon: Square }],
  RESUMING: [{ label: '启动', to: 'start', icon: Play }],
  CANCEL_REQUESTED: [{ label: '确认取消', to: 'cancelled', icon: Square }],
  COMPLETED: [{ label: '归档', to: 'archive', icon: TerminalSquare }],
  FAILED: [{ label: '归档', to: 'archive', icon: TerminalSquare }],
  CANCELLED: [{ label: '归档', to: 'archive', icon: TerminalSquare }],
  ARCHIVED: [],
}

export function TasksPage({ onNotify }: { onNavigate: (view: PlatformView) => void; onNotify: (m: string) => void }) {
  const { data: runsData, reload } = useFetch<{ items: TaskRun[] }>('/api/v1/task-runs')
  const { data: asgData } = useFetch<{ items: Assignment[] }>('/api/v1/runtime-assignments')
  const [assignmentId, setAssignmentId] = useState('')
  const [prompt, setPrompt] = useState('')
  const [contextText, setContextText] = useState('')
  const [selected, setSelected] = useState<TaskRun | null>(null)
  const runs = runsData?.items ?? []
  const assignments = (asgData?.items ?? []).filter((a) => a.state === 'ready' && a.accept_new_tasks && a.observed_accept_new_tasks && !a.drift)
  const active = selected ?? runs[0] ?? null
  const snapshot = useFetch<ContextSnapshot>(active?.context_snapshot_id ? `/api/v1/context-snapshots/${encodeURIComponent(active.context_snapshot_id)}` : null)

  const createRun = async () => {
    if (!assignmentId || !prompt.trim()) return onNotify('请选择已就绪 Assignment 并填写任务输入')
    try {
      const contextComposition = contextText.trim() ? JSON.parse(contextText) : undefined
      if (contextComposition !== undefined && (!contextComposition || Array.isArray(contextComposition) || typeof contextComposition !== 'object')) throw new Error('上下文组合必须是 JSON 对象')
      const r = await post<{ id: string }>('/api/v1/task-runs', { assignmentId, input: { prompt: prompt.trim() }, contextComposition })
      setAssignmentId(''); setPrompt(''); setContextText(''); reload()
      onNotify(`TaskRun ${r.id} 已创建（PENDING），版本事实已由 Assignment 固定`)
    } catch (e) { onNotify(`创建失败：${(e as Error).message}`) }
  }
  const act = async (to: string) => {
    if (!active) return
    try {
      const r = await post<TaskRun>(`/api/v1/task-runs/${active.id}/${to}`, {})
      reload()
      onNotify(`TaskRun ${r.id} → ${r.status}`)
    } catch (e) { onNotify(`操作失败：${(e as Error).message}`) }
  }

  return <section className="platform-page" data-view="tasks">
    <PageHeading workspace="运行中心" eyebrow="TASK & TASKRUN CONTROL" title="任务与 TaskRun" description="Assignment 是发布与调度权威；TaskRun 创建时固定 Release、Artifact、Runtime 与 ContextSnapshot。" action="创建 TaskRun" onAction={createRun} />
    <Metrics items={[{ label: 'TaskRun', value: String(runs.length), note: '全部' }, { label: '运行中', value: String(runs.filter((r) => ['RUNNING', 'DISPATCHING', 'PAUSE_REQUESTED', 'RESUMING'].includes(r.status)).length), note: '进行中' }, { label: '可接单 Assignment', value: String(assignments.length), note: 'Desired = Observed' }]} />
    <div className="panel-simple">
      <div className="section-heading"><div><span className="eyebrow">NEW TASKRUN</span><h3>创建 TaskRun</h3></div></div>
      <div className="inline-form">
        <select value={assignmentId} onChange={(e) => setAssignmentId(e.target.value)} aria-label="Assignment">
          <option value="">选择已就绪 Assignment…</option>
          {assignments.map((a) => <option key={a.id} value={a.id}>{a.runtime_instance_id} / {a.role_id} / {a.desired_release_id}</option>)}
        </select>
        <input placeholder="任务输入（必填）" aria-label="任务输入" value={prompt} onChange={(event) => setPrompt(event.target.value)} />
        <button className="button button--primary" onClick={createRun}><Play size={14} />创建 TaskRun</button>
      </div>
      <label className="studio-json-field">上下文组合 JSON（可选）<textarea aria-label="TaskRun 上下文组合" rows={4} value={contextText} onChange={(event) => setContextText(event.target.value)} placeholder={'{"principal":{"roles":["reader"],"scopes":["plant-a"]},"tokenBudget":1200,"realtimeProviderId":"cp.qms.facts","realtimeFacts":[]}'} /></label>
      <p className="hint">稳定上下文自动来自 Assignment 的 RolePackage；动态正文仅以短期密文下发，快照与治理库不保存明文。</p>
      {!assignments.length && <p className="hint">当前没有已收敛且允许接单的 Assignment；请先在 Assignment 页面配置并等待真实节点上报 Observed。</p>}
    </div>
    <div className="task-workspace">
      <div className="task-list">{runs.map((item) => <button key={item.id} className={active?.id === item.id ? 'task-item is-active' : 'task-item'} onClick={() => setSelected(item)}><div className="task-item-top"><code>{item.id}</code><StatusTag value={item.status} /></div><strong>{item.role_package_id ?? item.runtime_instance_id}</strong><div><span>{item.package_release_id ?? '无发布'}</span><span>{item.assignment_id ?? item.runtime_instance_id}</span></div></button>)}{!runs.length && <p className="hint">暂无 TaskRun</p>}</div>
      <section className="task-detail">
        {active ? <>
          <div className="task-detail-head"><div><span className="eyebrow">TASKRUN / {active.id}</span><h2>{active.id}</h2><div><StatusTag value={active.status} /></div></div></div>
          <div className="task-proof-strip"><div><span>Assignment</span><code>{active.assignment_id ?? '—'}</code></div><div><span>实例</span><code>{active.runtime_instance_id}</code></div><div><span>发布</span><code>{active.package_release_id ?? '—'}</code></div></div>
          <div className="state-comparison"><div className="state-column"><span className="eyebrow">FIXED EXECUTION FACTS</span><dl><div><dt>Artifact</dt><dd className="mono">{active.artifact_id ?? '—'}</dd></div><div><dt>RolePackage</dt><dd className="mono">{active.role_package_id ?? '—'}</dd></div><div><dt>ContextSnapshot</dt><dd className="mono">{active.context_snapshot_id ?? '—'}</dd></div></dl></div><div className="state-column"><span className="eyebrow">RUNTIME</span><dl><div><dt>类型</dt><dd className="mono">{active.runtime_type ?? '—'}</dd></div><div><dt>版本</dt><dd className="mono">{active.runtime_version ?? '—'}</dd></div></dl></div></div>
          {snapshot.data && <div className="approval-panel context-snapshot-evidence">
            <span className="eyebrow">CONTEXT SNAPSHOT / {snapshot.data.status}</span><h3>正式上下文组合证据</h3>
            <dl>
              <div><dt>contextHash</dt><dd className="mono">{snapshot.data.runtime_context_hash}</dd></div>
              <div><dt>稳定版本</dt><dd>{snapshot.data.stable_asset_versions.length}</dd></div>
              <div><dt>Provider</dt><dd>{snapshot.data.provider_ids.join(', ') || '无'}</dd></div>
              <div><dt>Token</dt><dd>{snapshot.data.injected_tokens} / {snapshot.data.token_budget ?? 'legacy'}</dd></div>
              <div><dt>ACL 拒绝 / 裁剪</dt><dd>{snapshot.data.denied_count} / {snapshot.data.trimmed_count}</dd></div>
              <div><dt>动态原文</dt><dd>{snapshot.data.sensitiveTextStored === false ? '未持久化' : '历史快照口径未记录'}</dd></div>
              <div><dt>加密下发</dt><dd>{active.context_delivery_required ? (snapshot.data.contextDelivery?.available ? '密文待领取' : snapshot.data.contextDelivery?.acknowledged_at ? '已确认消费' : '已领取') : '无需下发'}</dd></div>
              {snapshot.data.contextDelivery && <><div><dt>Key ID</dt><dd className="mono">{snapshot.data.contextDelivery.key_id}</dd></div><div><dt>领取租约</dt><dd className="mono">{snapshot.data.contextDelivery.lease_id ?? '—'}</dd></div><div><dt>确认时间</dt><dd>{snapshot.data.contextDelivery.acknowledged_at ?? '—'}</dd></div></>}
            </dl>
            <div className="context-snapshot-manifest">{snapshot.data.manifest.map((item) => <div key={item.key}><span>{item.section}</span><strong>{item.injection}</strong><code>{item.injectedTokens ?? 0} tokens {item.reason ?? ''}</code></div>)}</div>
            <p className="hint">observedAt {snapshot.data.observed_at ?? '—'} · expiresAt {snapshot.data.expires_at ?? '—'} · 控制台不展示密文或上下文正文</p>
          </div>}
          <div className="approval-panel"><span className="eyebrow">TASKRUN CONTROL</span><h3>状态机动作</h3>
            <div className="release-action-row">{(TASKRUN_ACTIONS[active.status] ?? []).map((a) => { const Icon = a.icon; return <button key={a.to} className="button button--primary button--full" onClick={() => act(a.to)}><Icon size={14} />{a.label}</button> })}</div>
            {!TASKRUN_ACTIONS[active.status]?.length && <p className="hint">状态 {active.status} 无可用动作（终态）。</p>}
            <p className="hint">非法流转返回 409 RUN_INVALID_TRANSITION；派发前会重新校验 Assignment 仍指向固定的 Release。</p>
          </div>
        </> : <p className="hint">暂无 TaskRun，先选择一个已就绪 Assignment。</p>}
      </section>
    </div>
  </section>
}
