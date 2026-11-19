import { AlertTriangle, ChevronRight, Plus } from 'lucide-react'
import { platformPages } from '@/data/platformPages'
import type { MetricItem, PlatformView } from '@/types/platform'

export function PageHeading({ workspace, eyebrow, title, description, action, onAction, secondary, onSecondary }: { workspace: string; eyebrow: string; title: string; description: string; action?: string; onAction?: () => void; secondary?: string; onSecondary?: () => void }) {
  return <div className="view-heading platform-heading">
    <div><div className="breadcrumb">{workspace}<ChevronRight size={10} />{title}</div><span className="eyebrow">{eyebrow}</span><h1>{title}</h1><p>{description}</p></div>
    <div className="view-heading__actions">{secondary && <button className="button button--secondary" onClick={onSecondary}>{secondary}</button>}{action && <button className="button button--primary" onClick={onAction}><Plus size={14} />{action}</button>}</div>
  </div>
}

export function Metrics({ items }: { items: MetricItem[] }) {
  return <div className="metric-strip">{items.map((item) => <div key={item.label} className={item.alert ? 'metric-strip__alert' : ''}><span>{item.label}</span><strong>{item.value}</strong><small>{item.note}</small></div>)}</div>
}

export function StatusTag({ value }: { value: string }) {
  const tone = /失败|阻断|冲突|降级|过期|漂移|Drift|拒绝|风险|异常/.test(value) ? 'danger' : /待|草稿|暂停|不足|复核|rebase|即将/.test(value) ? 'warning' : /正常|通过|成功|完整|有效|Active|Ready|已冻结|已验证|可回放|健康/.test(value) ? 'success' : 'neutral'
  return <span className={`platform-status platform-status--${tone}`}><i />{value}</span>
}

export function ConfiguredPage({ view }: { view: PlatformView; focusedRowId?: string; onNotify: (message: string) => void; onRegister?: (type: 'MCP' | 'Skill' | 'Knowledge') => void }) {
  const config = platformPages[view]
  return <section className="platform-page" data-view={view}>
    <PageHeading workspace={config?.workspace ?? '平台'} eyebrow={config?.eyebrow ?? 'NOT CONNECTED'} title={config?.title ?? view} description="该工作区尚未接入真实后端，不展示演示记录，也不提供模拟写操作。" />
    <div className="empty-state"><AlertTriangle size={24} /><h3>真实 API 尚未接入</h3><p>请使用已接入的岗位、发布、部署、节点、任务与证据页面。</p><button className="button button--secondary" disabled>无可用操作</button></div>
  </section>
}
