import { useState } from 'react'
import { Boxes, Check, Database, FileCheck2, GitBranch, Layers3, Plus, ShieldCheck, X } from 'lucide-react'
import { post, put } from '@/api'
import { useFetch } from '@/hooks'
import { Metrics, PageHeading, StatusTag } from './PlatformCommon'
import { StudioBoundary } from './studio-shared'

type Candidate = {
  id: string
  source: string
  target: string
  relation: string
  confidence: number | null
  evidence?: string[]
  decision?: 'pending' | 'confirmed' | 'rejected'
}

type ModelingSession = {
  id: string
  name: string
  revision: number
  source: { connectionRef: string; secretRef: string }
  facts: { tables: Array<{ name: string; schema?: string; columns: Array<{ name: string; type: string; nullable?: boolean; primaryKey?: boolean }> }> }
  fact_snapshot_id: string
  fact_digest: string
  parser_version: string
  artifacts?: { jsonSchema?: unknown; ontology?: unknown; shacl?: unknown; r2rml?: unknown }
  candidates?: Candidate[]
  validation?: { status?: string; checks?: Array<{ key: string; passed: boolean; message: string }>; revision?: number }
  materialized?: Array<{ assetId: string; draftId: string; kind: string; status: string; factSnapshotId: string }>
}

type Page<T> = { items: T[]; nextCursor: string | null }
type Stage = 'facts' | 'schema' | 'semantic' | 'mappings' | 'validation'
const stages: Array<{ id: Stage; label: string; detail: string }> = [
  { id: 'facts', label: '结构事实', detail: '固定来源快照' },
  { id: 'schema', label: 'JSON Schema', detail: '确定性生成' },
  { id: 'semantic', label: 'OWL / SHACL', detail: '独立语义制品' },
  { id: 'mappings', label: '映射评审', detail: '人工确认或拒绝' },
  { id: 'validation', label: '联合验证', detail: '物化真实草稿' },
]
const sampleFacts = { tables: [{ schema: 'public', name: 'work_order', columns: [{ name: 'id', type: 'bigint', nullable: false, primaryKey: true }, { name: 'status', type: 'varchar', nullable: false, maxLength: 32 }, { name: 'created_at', type: 'timestamp', nullable: false }] }] }

export default function AIModelingStudio({ onNotify }: { onNotify: (message: string) => void }) {
  const catalog = useFetch<Page<ModelingSession>>('/api/v1/modeling/sessions')
  const [sessionId, setSessionId] = useState<string | null>(null)
  const selected = catalog.data?.items.find((item) => item.id === sessionId) ?? catalog.data?.items[0] ?? null
  const session = useFetch<ModelingSession>(selected ? `/api/v1/modeling/sessions/${encodeURIComponent(selected.id)}` : null)
  const current = session.data ?? null
  const [stage, setStage] = useState<Stage>('facts')
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('工单领域模型')
  const [connectionRef, setConnectionRef] = useState('connection://manufacturing/metadata-readonly')
  const [secretRef, setSecretRef] = useState('vault://manufacturing/modeling-reader')
  const [factsText, setFactsText] = useState(JSON.stringify(sampleFacts, null, 2))
  const [assetPrefix, setAssetPrefix] = useState('model.manufacturing.work-order')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const candidates = current?.candidates ?? []
  const pending = candidates.filter((item) => !['confirmed', 'rejected'].includes(item.decision ?? 'pending')).length
  const run = async <T,>(action: () => Promise<T>, notify: (result: T) => string) => {
    setBusy(true)
    setError('')
    try {
      const result = await action()
      catalog.reload()
      session.reload()
      onNotify(notify(result))
      return result
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      setError(message)
      onNotify(`操作失败：${message}`)
      return null
    } finally { setBusy(false) }
  }
  const create = () => run(async () => {
    const facts = JSON.parse(factsText)
    const created = await post<ModelingSession>('/api/v1/modeling/sessions', { name, source: { connectionRef, secretRef }, facts })
    setSessionId(created.id)
    setCreating(false)
    setStage('facts')
    return created
  }, (created) => `${created.id} 已固定导入结构事实`)
  const generate = () => current && run(() => post<ModelingSession>(`/api/v1/modeling/sessions/${current.id}/generate`, { revision: current.revision }), (result) => `${result.id} 已生成确定性候选，等待人工评审`)
  const review = (candidate: Candidate, decision: string) => current && run(() => put<ModelingSession>(`/api/v1/modeling/sessions/${current.id}/candidates/${encodeURIComponent(candidate.id)}`, { decision }), () => `${candidate.id} 已${decision === 'confirmed' ? '确认' : decision === 'rejected' ? '拒绝' : '恢复待评审'}`)
  const validate = () => current && run(() => post<ModelingSession>(`/api/v1/modeling/sessions/${current.id}/validate`, { revision: current.revision }), (result) => `联合验证：${result.validation?.status ?? 'unknown'}`)
  const materialize = () => current && run(() => post<{ items: ModelingSession['materialized'] }>(`/api/v1/modeling/sessions/${current.id}/materialize`, { assetPrefix }), (result) => `已物化 ${result.items?.length ?? 0} 个真实 AssetDraft`)

  return <section className="platform-page" data-view="modeling-studio">
    <PageHeading workspace="资产中心" eyebrow="AI MODELING / FACT-BOUND AUTHORING" title="AI Modeling Studio" description="从导入的数据源结构事实生成可复现候选，经人工映射评审和联合验证后，物化六个独立治理资产草稿。" action="新建建模会话" onAction={() => setCreating(!creating)} />
    <div className="modeling-principle"><ShieldCheck size={20} /><div><strong>当前为确定性候选生成，不调用外部 AI</strong><p>结构事实决定 JSON Schema、OWL、SHACL 与 R2RML；语义候选不自动成为生产映射，置信度未评分时明确留空。</p></div><span>FACTS → CANDIDATES → REVIEW → ASSETS</span></div>
    <Metrics items={[
      { label: '建模会话', value: String(catalog.data?.items.length ?? 0), note: '服务端持久化' },
      { label: '结构表', value: String(current?.facts.tables.length ?? 0), note: current?.fact_snapshot_id ?? '未选择会话' },
      { label: '待评审候选', value: String(pending), note: '未评审阻断联合验证', alert: pending > 0 },
      { label: '物化资产', value: String(current?.materialized?.length ?? 0), note: '六个独立 AssetDraft' },
    ]} />
    <div className="modeling-source-bar"><div><Database size={18} /><span><strong>{current?.name ?? '选择或创建建模会话'}</strong><code>{current?.id ?? '尚无持久化会话'}</code></span></div><select aria-label="选择建模会话" value={current?.id ?? ''} onChange={(event) => setSessionId(event.target.value)}>{!catalog.data?.items.length && <option value="">无会话</option>}{catalog.data?.items.map((item) => <option key={item.id} value={item.id}>{item.name} · rev.{item.revision}</option>)}</select><div><span>revision</span><code>{current?.revision ?? '—'}</code></div><StatusTag value={current?.validation?.status ?? '未联合验证'} /></div>
    {creating && <section className="modeling-create-panel"><div className="studio-form-workbench"><label>会话名称<input aria-label="建模会话名称" value={name} onChange={(event) => setName(event.target.value)} /></label><div><label>数据源连接引用<input aria-label="建模连接引用" value={connectionRef} onChange={(event) => setConnectionRef(event.target.value)} /></label><label>凭据引用<input aria-label="建模凭据引用" value={secretRef} onChange={(event) => setSecretRef(event.target.value)} /></label></div><label>已导入的结构事实 JSON<textarea aria-label="建模结构事实" rows={12} value={factsText} onChange={(event) => setFactsText(event.target.value)} spellCheck={false} /></label><button className="button button--primary" disabled={busy || !name.trim() || !connectionRef.trim() || !secretRef.trim()} onClick={() => void create()}><Plus size={13} />固定事实并创建会话</button></div><StudioBoundary>这里保存的是结构事实导入结果，不会连接生产数据库或读取业务行数据。connectionRef 与 secretRef 只保存引用，不应填写真实密码。</StudioBoundary></section>}
    {current && <div className="modeling-workspace">
      <aside className="modeling-stages"><span className="eyebrow">WORKFLOW</span>{stages.map((item, index) => <button key={item.id} className={stage === item.id ? 'is-active' : ''} onClick={() => setStage(item.id)}><span>{String(index + 1).padStart(2, '0')}</span><div><strong>{item.label}</strong><small>{item.detail}</small></div></button>)}<div className="modeling-stage-rule"><GitBranch size={14} /><p>每次生成或评审都会递增 revision；旧验证不能覆盖新状态。</p></div></aside>
      <div className="modeling-content">
        {stage === 'facts' && <div className="modeling-facts"><div className="modeling-content-heading"><div><span className="eyebrow">01 / IMPORTED FACTS</span><h2>数据源结构事实</h2><p>所有制品与映射候选共享同一个 factSnapshotId；未发生数据库连接或生产数据读取。</p></div><StatusTag value="事实已固定" /></div><div className="fact-proof-grid"><div><span>factSnapshotId</span><code>{current.fact_snapshot_id}</code></div><div><span>factDigest</span><code>{current.fact_digest}</code></div><div><span>parserVersion</span><code>{current.parser_version}</code></div></div><div className="modeling-table"><div className="modeling-table-head"><span>表 / 字段</span><span>数据类型</span><span>可空</span><span>主键</span></div>{current.facts.tables.flatMap((table) => table.columns.map((column) => <div key={`${table.name}.${column.name}`}><span><strong>{table.name}.{column.name}</strong><code>{table.schema ?? 'default'}</code></span><span>{column.type}</span><span>{String(column.nullable ?? true)}</span><span>{String(column.primaryKey ?? false)}</span></div>))}</div><div className="deterministic-note"><Database size={14} /><p>事实摘要不包含业务记录。生成逻辑只使用这里的表、字段和类型。</p></div></div>}
        {stage === 'schema' && <div className="modeling-artifact"><div className="modeling-content-heading"><div><span className="eyebrow">02 / JSON SCHEMA</span><h2>确定性结构契约</h2><p>字段名、类型、长度和必填约束直接来自固定结构事实。</p></div><button className="button button--primary button--small" disabled={busy} onClick={() => void generate()}><Layers3 size={13} />生成确定性候选</button></div>{current.artifacts?.jsonSchema ? <div className="modeling-code"><div><span>json-schema.json</span><code>fact-bound</code></div><pre>{JSON.stringify(current.artifacts.jsonSchema, null, 2)}</pre></div> : <div className="studio-test-empty"><FileCheck2 size={26} /><p>尚未生成制品。点击“生成确定性候选”建立四类制品和映射候选。</p></div>}</div>}
        {stage === 'semantic' && <div className="modeling-artifact"><div className="modeling-content-heading"><div><span className="eyebrow">03 / SEMANTIC ARTIFACTS</span><h2>OWL、SHACL 与 R2RML</h2><p>三类制品独立保存，不相互冒充；后续物化为不同资产。</p></div></div>{current.artifacts?.ontology ? <><div className="semantic-model-grid"><section><div><span>OWL 领域本体</span><code>ontology</code></div><pre>{JSON.stringify(current.artifacts.ontology, null, 2)}</pre></section><section><div><span>SHACL 图约束</span><code>shacl</code></div><pre>{JSON.stringify(current.artifacts.shacl, null, 2)}</pre></section></div><div className="modeling-code mapping-code"><div><span>R2RML</span><code>r2rml</code></div><pre>{JSON.stringify(current.artifacts.r2rml, null, 2)}</pre></div></> : <div className="studio-test-empty"><Boxes size={26} /><p>先在 JSON Schema 阶段生成确定性制品。</p></div>}</div>}
        {stage === 'mappings' && <div className="modeling-artifact"><div className="modeling-content-heading"><div><span className="eyebrow">04 / HUMAN REVIEW</span><h2>语义映射候选评审</h2><p>每个候选必须明确确认或拒绝。置信度为空表示当前生成器未评分。</p></div><StatusTag value={pending ? `${pending} 条待评审` : '评审完成'} /></div><div className="mapping-review-table"><div className="mapping-review-head"><span>候选 / 来源</span><span>关系 / 置信度</span><span>证据</span><span>评审</span></div>{candidates.map((item) => <div className="mapping-review-row" key={item.id}><span><strong>{item.target}</strong><code>{item.source}</code></span><span>{item.relation}<code>{item.confidence == null ? '未评分' : item.confidence}</code></span><span>{item.evidence?.join('、') ?? '来自固定结构事实'}</span><div>{item.decision === 'confirmed' || item.decision === 'rejected' ? <button className={`mapping-decision ${item.decision === 'rejected' ? 'is-rejected' : ''}`} onClick={() => void review(item, 'pending')}><Check size={12} />{item.decision === 'confirmed' ? '已确认' : '已拒绝'}<small>撤销</small></button> : <><button className="button button--primary button--small" disabled={busy} onClick={() => void review(item, 'confirmed')}><Check size={11} />确认</button><button className="icon-button" aria-label={`拒绝 ${item.id}`} disabled={busy} onClick={() => void review(item, 'rejected')}><X size={12} /></button></>}</div></div>)}</div>{!candidates.length && <div className="studio-test-empty"><GitBranch size={25} /><p>尚无映射候选。</p></div>}</div>}
        {stage === 'validation' && <div className="modeling-validation"><div className="modeling-content-heading"><div><span className="eyebrow">05 / JOINT VALIDATION</span><h2>联合验证与真实资产物化</h2><p>只有当前 revision 的联合验证通过，才能一次事务创建六个资产草稿。</p></div><button className="button button--secondary button--small" disabled={busy} onClick={() => void validate()}><ShieldCheck size={13} />运行联合验证</button></div><div className="joint-validation-list">{(current.validation?.checks ?? []).map((item) => <div key={item.key} className={item.passed ? '' : 'is-blocked'}>{item.passed ? <Check size={14} /> : <X size={14} />}<span><strong>{item.key}</strong><code>revision {current.validation?.revision}</code></span><p>{item.message}</p><StatusTag value={item.passed ? 'PASS' : 'FAIL'} /></div>)}{!current.validation?.checks?.length && <div className="studio-test-empty"><ShieldCheck size={24} /><p>尚未联合验证。请先完成全部候选评审。</p></div>}</div><label className="modeling-prefix">资产 ID 前缀<input aria-label="物化资产前缀" value={assetPrefix} onChange={(event) => setAssetPrefix(event.target.value)} /></label><button className="button button--primary" disabled={busy || current.validation?.status !== 'passed' || current.validation.revision !== current.revision || Boolean(current.materialized?.length)} onClick={() => void materialize()}><Boxes size={13} />物化六个 AssetDraft</button>{Boolean(current.materialized?.length) && <div className="modeling-materialized">{current.materialized?.map((item) => <div key={item.assetId}><StatusTag value={item.status} /><span><strong>{item.assetId}</strong><code>{item.draftId} · {item.kind}</code></span></div>)}</div>}</div>}
        <div className="modeling-footer"><div><ShieldCheck size={13} />共享事实快照：{current.fact_snapshot_id}</div><div><button className="button button--secondary button--small" disabled={busy} onClick={() => void generate()}><Layers3 size={12} />重新生成候选</button></div></div>
      </div>
      <aside className="modeling-review-panel"><StudioBoundary>本会话没有调用外部 AI。候选由固定事实确定性生成；人工评审和联合验证结果会持久化，物化后仍需专项校验、冻结、统一评估、发布和部署。</StudioBoundary><section><span className="eyebrow">MATERIALIZATION</span><h3>六个治理资产</h3>{['SourceModel', 'JSON Schema', 'Ontology / OWL', 'SHACL', 'R2RML', '实体映射规格'].map((item) => <div className="responsibility-row" key={item}><span>{item}</span><strong>独立 AssetDraft</strong></div>)}</section></aside>
    </div>}
    {!current && !creating && <div className="studio-test-empty"><Database size={28} /><p>创建会话并导入结构事实后，才能生成候选。界面不会补造模型结果。</p></div>}
    {error && <p className="field-error" role="alert">{error}</p>}
  </section>
}
