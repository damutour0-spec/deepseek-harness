import { Activity, AlertTriangle, ArrowRight, CheckCircle2, GitBranch, Server } from 'lucide-react'
import { Metrics, PageHeading, StatusTag } from './PlatformCommon'
import type { PlatformView } from '@/types/platform'
import { useFetch } from '@/hooks'

type Instance = { id: string; status: string; drift: boolean; accept_new_tasks: boolean; last_heartbeat: string }
type TaskRun = { id: string; status: string }
type Release = { id: string; status: string }
type Role = { id: string }

export default function OverviewPage({ onNavigate }: { onNavigate: (view: PlatformView) => void; onNotify: (message: string) => void }) {
  const instances = useFetch<{ items: Instance[] }>('/api/v1/runtime-instances')
  const tasks = useFetch<{ items: TaskRun[] }>('/api/v1/task-runs')
  const releases = useFetch<{ items: Release[] }>('/api/v1/package-releases')
  const roles = useFetch<{ items: Role[] }>('/api/v1/roles')
  const instanceItems = instances.data?.items ?? []
  const taskItems = tasks.data?.items ?? []
  const releaseItems = releases.data?.items ?? []
  const ready = instanceItems.filter((item) => item.status === 'ready' && !item.drift).length
  const drift = instanceItems.filter((item) => item.drift)
  const finished = taskItems.filter((item) => ['COMPLETED', 'FAILED', 'CANCELLED'].includes(item.status))
  const completed = taskItems.filter((item) => item.status === 'COMPLETED').length
  const pending = releaseItems.filter((item) => item.status === 'PENDING_APPROVAL')
  const failed = taskItems.filter((item) => item.status === 'FAILED')
  const error = [instances.error, tasks.error, releases.error, roles.error].find(Boolean)
  return <section className="platform-page overview-page" data-view="overview">
    <PageHeading workspace="总览" eyebrow="ENTERPRISE AGENT CONTROL PLANE" title="平台运行总览" description="指标直接来自治理 API；未提供聚合口径的数据不展示。" action="创建业务任务" onAction={() => onNavigate('tasks')} />
    {error && <div className="platform-notice"><AlertTriangle size={15} /><span>治理 API 读取失败：{error}</span></div>}
    <div className="overview-health"><div><span className="health-pulse"><CheckCircle2 size={18} /></span><div><strong>{error ? '控制面数据不完整' : '控制面数据已读取'}</strong><p>{instanceItems.length} 个实例中 {ready} 个 Ready，{drift.length} 个 Drift。</p></div></div><span className="mono">实时 API 查询</span></div>
    <Metrics items={[{ label: '岗位定义', value: String(roles.data?.items.length ?? 0), note: 'RoleDefinition' }, { label: '实例 Ready', value: `${ready}/${instanceItems.length}`, note: `${drift.length} Drift`, alert: drift.length > 0 }, { label: '任务完成率', value: finished.length ? `${(completed / finished.length * 100).toFixed(1)}%` : '—', note: `${completed}/${finished.length} 已结束 TaskRun` }, { label: '待审批发布', value: String(pending.length), note: 'PackageRelease' }]} />
    <div className="overview-grid">
      <section className="overview-attention"><div className="section-heading"><div><span className="eyebrow">ACTION REQUIRED</span><h2>需要关注</h2></div><span className="count-badge">{drift.length + failed.length + pending.length}</span></div>
        <div className="attention-list">
          {drift.map((item) => <button key={item.id} onClick={() => onNavigate('fleet')}><span className="priority priority--p1">P1</span><span><strong>{item.id} 发布漂移</strong><p>Observed 与 Desired 不一致</p><small>{item.last_heartbeat}</small></span><ArrowRight size={14} /></button>)}
          {failed.slice(0, 5).map((item) => <button key={item.id} onClick={() => onNavigate('tasks')}><span className="priority priority--p1">P1</span><span><strong>{item.id} 执行失败</strong><p>打开 TaskRun 查看状态与证据</p></span><ArrowRight size={14} /></button>)}
          {pending.slice(0, 5).map((item) => <button key={item.id} onClick={() => onNavigate('approvals')}><span className="priority priority--p2">P2</span><span><strong>{item.id} 等待审批</strong><p>审批绑定同一 contentDigest</p></span><ArrowRight size={14} /></button>)}
          {!drift.length && !failed.length && !pending.length && <p className="hint">当前 API 数据中没有漂移、失败任务或待审批发布。</p>}
        </div>
      </section>
      <section className="fleet-summary"><div className="section-heading"><div><span className="eyebrow">FLEET SNAPSHOT</span><h2>实例状态</h2></div><Server size={17} /></div>
        <div className="fleet-bars"><div><span><Server size={13} />Ready</span><strong>{ready}</strong></div><div><span><Activity size={13} />Drift</span><strong>{drift.length}</strong></div><div><span><GitBranch size={13} />其他</span><strong>{instanceItems.length - ready - drift.length}</strong></div></div>
        <div className="governance-proof"><StatusTag value={error ? '数据读取异常' : '真实 API 数据'} /></div>
        <button className="button button--secondary button--full" onClick={() => onNavigate('fleet')}>查看 Fleet 双状态<ArrowRight size={13} /></button>
      </section>
    </div>
  </section>
}
