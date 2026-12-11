/* eslint-disable @typescript-eslint/no-explicit-any */
import { useState, useMemo, useCallback } from 'react'
import { AlertTriangle, BarChart3, Check, CircleDot, FileCheck2, GitBranch, Network, Plus, Save, ShieldCheck, Sparkles, Trash2, X } from 'lucide-react'
import { post, put, del } from '@/api'
import { useFetch } from '@/hooks'
import { Metrics, PageHeading, StatusTag } from './PlatformCommon'
import { StudioAssetBrowser, StudioBoundary, ValidationEvidence } from './studio-shared'
import { useStudio } from './useStudio'

const ontologyInitial = () => ({
  schema: {
    meta: { name: 'domain_model', domain: 'manufacturing', version: '0.1.0', compatibility: 'additive-only' },
    roles: [{ name: 'reader', permissions: ['ontology.read'] }],
    objectTypes: [] as any[],
    functions: [],
    actions: [],
    mappings: [] as any[],
  },
  deps: [],
  acl: {},
  source: { studio: 'ontology', studioValidationRequired: true },
})

type Tab = 'terms' | 'mappings' | 'statistics' | 'validation'

interface RelationGraphData {
  nodes: Array<{ id: string; name: string; uri: string; propertyCount: number }>
  edges: Array<{ source: string; target: string; name: string; relationType: string; cardinality: string }>
}

interface StatisticsData {
  draftId: string
  objectTypes: number
  properties: number
  relations: number
  links: number
  termMappings: { total: number; byStatus: Record<string, number> }
  validations: Record<string, number>
  maxInheritanceDepth: number
  hasInheritanceCycles: boolean
  computedAt: string
}

export default function OntologyWorkspace({ onNotify }: { onNotify: (message: string) => void }) {
  const studio = useStudio('ontology', ontologyInitial, onNotify)
  const { activeAsset, activeDraft, content, setContent } = studio

  const [tab, setTab] = useState<Tab>('terms')
  const [selectedId, setSelectedId] = useState('')
  const [version, setVersion] = useState('1.0.0')
  const [jsonError, setJsonError] = useState('')
  const [showCreateType, setShowCreateType] = useState(false)
  const [showCreateRelation, setShowCreateRelation] = useState(false)
  const [showCreateProperty, setShowCreateProperty] = useState(false)
  const [showCreateMapping, setShowCreateMapping] = useState(false)

  const dId = activeDraft?.id ?? ''
  const relationGraph = useFetch<RelationGraphData>(dId ? `/api/v1/ontology-studio/drafts/${encodeURIComponent(dId)}/relation-graph` : null)
  const statistics = useFetch<StatisticsData>(dId ? `/api/v1/ontology-studio/drafts/${encodeURIComponent(dId)}/statistics` : null)
  const termMappingsFetch = useFetch<{ items: any[]; total: number }>(dId ? `/api/v1/ontology-studio/drafts/${encodeURIComponent(dId)}/term-mappings?limit=200` : null)

  const objects: any[] = content?.schema?.objectTypes ?? []
  const selected = objects.find((o: any) => o.id === selectedId) ?? objects[0] ?? null
  const mappings = content?.schema?.mappings ?? []
  const dbMappings = termMappingsFetch.data?.items ?? []

  const decisions = Object.fromEntries(
    (studio.studio.data?.reviews ?? []).map((r) => [r.review_key, r.decision]),
  )
  const pendingInline = mappings.filter((m: any) => {
    const key = m.id ?? `${m.source}->${m.target}`
    return !['confirmed', 'rejected'].includes(decisions[key])
  }).length
  const pendingDb = dbMappings.filter((m: any) => m.review_status === 'pending').length
  const pendingTotal = pendingInline + pendingDb

  const draftKey = `${activeDraft?.id ?? 'none'}:${activeDraft?.updated_at ?? 'none'}`
  const serializedModel = JSON.stringify(content?.schema ?? {}, null, 2)
  const [modelEditor, setModelEditor] = useState({ key: '', source: '', text: '{}' })
  if (modelEditor.key !== draftKey || (modelEditor.source !== serializedModel && modelEditor.text === modelEditor.source)) {
    setModelEditor({ key: draftKey, source: serializedModel, text: serializedModel })
  }
  const modelText = modelEditor.text
  const setModelText = (text: string) => setModelEditor((c) => ({ key: draftKey, source: c.source, text }))

  const editModel = useCallback((text: string) => {
    setModelText(text)
    try {
      const schema = JSON.parse(text)
      setContent((c: any) => ({ ...c, schema }))
      setJsonError('')
    } catch {
      setJsonError('模型 JSON 尚未解析，修正后才能保存')
    }
  }, [setContent, setModelText])

  const refreshAll = useCallback(() => {
    studio.refresh()
    relationGraph.reload()
    statistics.reload()
    termMappingsFetch.reload()
  }, [studio, relationGraph, statistics, termMappingsFetch])

  const run = studio.run

  const reviewInline = useCallback((item: any, decision: string) => {
    const key = item.id ?? `${item.source}->${item.target}`
    return run(
      () => put(`/api/v1/studio/drafts/${dId}/reviews/${encodeURIComponent(key)}`, { decision }),
      () => `映射 ${key} 已${decision === 'confirmed' ? '确认' : decision === 'rejected' ? '拒绝' : '恢复待评审'}`,
    ).then(() => refreshAll()).catch(() => {})
  }, [run, dId, refreshAll])

  const reviewDbMapping = useCallback((mappingId: string, status: string) => {
    return run(
      () => post(`/api/v1/ontology-studio/drafts/${encodeURIComponent(dId)}/term-mappings/${encodeURIComponent(mappingId)}/reviews`, { reviewStatus: status }),
      () => `映射已${status === 'confirmed' ? '确认' : status === 'rejected' ? '拒绝' : '恢复待评审'}`,
    ).then(() => refreshAll()).catch(() => {})
  }, [run, dId, refreshAll])

  const deleteDbMapping = useCallback((mappingId: string) => {
    return run(
      () => del(`/api/v1/ontology-studio/drafts/${encodeURIComponent(dId)}/term-mappings/${encodeURIComponent(mappingId)}`),
      () => '映射已删除',
    ).then(() => refreshAll()).catch(() => {})
  }, [run, dId, refreshAll])

  const runAiMatch = useCallback(() => {
    return run(
      () => post<any>(`/api/v1/ontology-studio/drafts/${encodeURIComponent(dId)}/ai-match`, {}),
      (result: any) => `AI 匹配完成，${result.suggestions?.length ?? 0} 条建议`,
    ).then(() => refreshAll()).catch(() => {})
  }, [run, dId, refreshAll])

  const stats = statistics.data
  const graph = relationGraph.data
  const hasCycle = stats?.hasInheritanceCycles ?? false

  return (
    <section className="platform-page ontology-view" data-view="ontology-workspace">
      <PageHeading
        workspace="资产中心"
        eyebrow="ONTOLOGY / REVIEWED SEMANTICS"
        title="Ontology Studio"
        description="统一对象、关系、权限和外部语义映射；自动或导入候选必须人工评审后才能冻结。"
        action="新建本体草稿"
        onAction={() => void studio.createDraft()}
      />
      <Metrics items={[
        { label: '对象类型', value: String(objects.length), note: '当前真实草稿' },
        { label: '语义映射', value: String(mappings.length + dbMappings.length), note: '内联 + 持久化' },
        { label: '待人工评审', value: String(pendingTotal), note: '未评审阻断冻结', alert: pendingTotal > 0 },
        { label: '继承环检测', value: hasCycle ? '发现环' : '无环', note: stats ? `深度 ${stats.maxInheritanceDepth}` : '未统计', alert: hasCycle },
      ]} />

      <div className="studio-workspace ontology-studio-layout">
        <StudioAssetBrowser
          kind="Ontology"
          assets={studio.assets}
          activeAsset={activeAsset}
          drafts={studio.drafts.data?.items ?? []}
          activeDraft={activeDraft}
          onAsset={studio.setAssetId}
          onDraft={studio.setDraftId}
          onCreateAsset={studio.createAsset}
          onCreateDraft={studio.createDraft}
          busy={studio.busy}
        />

        <div className="studio-editor">
          <div className="studio-editor-header">
            <div>
              <span className="eyebrow">ONTOLOGY MODEL / {activeDraft?.id ?? 'NO DRAFT'}</span>
              <h2>{activeAsset?.name ?? '选择或创建本体'}</h2>
              <code>{content?.schema?.meta?.name ?? '—'} · {content?.schema?.meta?.domain ?? '—'} · additive-only</code>
            </div>
            <StatusTag value={pendingTotal ? `${pendingTotal} 条待评审` : stats?.validations?.passed ? '已校验通过' : '未校验'} />
          </div>

          <div className="studio-tabs">
            <button className={tab === 'terms' ? 'is-active' : ''} onClick={() => setTab('terms')}><Network size={13} />对象与关系</button>
            <button className={tab === 'mappings' ? 'is-active' : ''} onClick={() => setTab('mappings')}><GitBranch size={13} />映射评审{pendingTotal > 0 && <span className="tab-count">{pendingTotal}</span>}</button>
            <button className={tab === 'statistics' ? 'is-active' : ''} onClick={() => setTab('statistics')}><BarChart3 size={13} />统计概览</button>
            <button className={tab === 'validation' ? 'is-active' : ''} onClick={() => setTab('validation')}><ShieldCheck size={13} />模型与校验</button>
          </div>

          {!activeDraft || !content ? (
            <div className="studio-test-empty"><Network size={26} /><p>选择真实本体草稿，或新建本体。</p></div>
          ) : (
            <>
              {tab === 'terms' && (
                <ObjectTypesTab
                  objects={objects}
                  selected={selected}
                  selectedId={selectedId}
                  onSelect={setSelectedId}
                  graph={graph ?? null}
                  graphLoading={relationGraph.loading}
                  onReloadGraph={() => relationGraph.reload()}
                  onCreateType={() => setShowCreateType(true)}
                  onCreateRelation={() => setShowCreateRelation(true)}
                  onCreateProperty={() => setShowCreateProperty(true)}
                  onDeleteType={(otId: string) => void run(
                    () => del(`/api/v1/ontology-studio/drafts/${encodeURIComponent(dId)}/object-types/${encodeURIComponent(otId)}`),
                    () => '对象类型已删除',
                  ).then(() => refreshAll()).catch(() => {})}
                  onDeleteRelation={(otId: string, relId: string) => void run(
                    () => del(`/api/v1/ontology-studio/drafts/${encodeURIComponent(dId)}/object-types/${encodeURIComponent(otId)}/relations/${encodeURIComponent(relId)}`),
                    () => '关系已删除',
                  ).then(() => refreshAll()).catch(() => {})}
                  onDeleteProperty={(otId: string, propId: string) => void run(
                    () => del(`/api/v1/ontology-studio/drafts/${encodeURIComponent(dId)}/object-types/${encodeURIComponent(otId)}/properties/${encodeURIComponent(propId)}`),
                    () => '属性已删除',
                  ).then(() => refreshAll()).catch(() => {})}
                  busy={studio.busy}
                />
              )}

              {tab === 'mappings' && (
                <MappingsTab
                  mappings={mappings}
                  dbMappings={dbMappings}
                  decisions={decisions}
                  onReviewInline={reviewInline}
                  onReviewDb={reviewDbMapping}
                  onDeleteDb={deleteDbMapping}
                  onAiMatch={runAiMatch}
                  onCreateMapping={() => setShowCreateMapping(true)}
                  onRefresh={refreshAll}
                  busy={studio.busy}
                />
              )}

              {tab === 'statistics' && (
                <StatisticsTab stats={stats ?? null} loading={statistics.loading} onReload={() => statistics.reload()} />
              )}

              {tab === 'validation' && (
                <div className="ontology-validation-workspace">
                  <label>本体模型 JSON
                    <textarea aria-label="本体模型 JSON" rows={16} value={modelText} onChange={(e) => editModel(e.target.value)} spellCheck={false} />
                  </label>
                  {jsonError && <p className="field-error">{jsonError}</p>}
                  <ValidationEvidence runs={studio.studio.data?.validations ?? []} />
                </div>
              )}
            </>
          )}

          <div className="studio-validation-footer">
            <span>仅人工确认的 exactMatch / closeMatch 候选可进入后续生产依赖。</span>
            <div className="studio-action-cluster">
              <button className="button button--secondary button--small" disabled={studio.busy || !activeDraft} onClick={() => void studio.saveDraft().catch(() => {})}><Save size={12} />保存</button>
              <button className="button button--secondary button--small" disabled={studio.busy || !activeDraft} onClick={() => void studio.validate().then(() => refreshAll()).catch(() => {})}><ShieldCheck size={12} />联合校验</button>
              <input aria-label="本体冻结版本号" value={version} onChange={(e) => setVersion(e.target.value)} />
              <button className="button button--primary button--small" disabled={studio.busy || !activeDraft} onClick={() => void studio.freeze(version).catch(() => {})}><FileCheck2 size={12} />冻结</button>
            </div>
          </div>
        </div>

        <StudioBoundary>
          结构、权限、引用与补偿规则由服务端确定性校验。映射评审是独立持久化事实；候选置信度为空时明确显示"未评分"，不补造 AI 分数。
        </StudioBoundary>
      </div>

      {showCreateType && (
        <CreateObjectTypeModal
          dId={dId}
          onClose={() => setShowCreateType(false)}
          onCreated={() => { setShowCreateType(false); refreshAll() }}
          run={run}
        />
      )}
      {showCreateRelation && selected && (
        <CreateRelationModal
          dId={dId}
          sourceTypeId={selected.id}
          objects={objects}
          onClose={() => setShowCreateRelation(false)}
          onCreated={() => { setShowCreateRelation(false); refreshAll() }}
          run={run}
        />
      )}
      {showCreateProperty && selected && (
        <CreatePropertyModal
          dId={dId}
          objectTypeId={selected.id}
          onClose={() => setShowCreateProperty(false)}
          onCreated={() => { setShowCreateProperty(false); refreshAll() }}
          run={run}
        />
      )}
      {showCreateMapping && (
        <CreateMappingModal
          dId={dId}
          onClose={() => setShowCreateMapping(false)}
          onCreated={() => { setShowCreateMapping(false); refreshAll() }}
          run={run}
        />
      )}
    </section>
  )
}

// ==================== Object Types Tab ====================

function ObjectTypesTab({ objects, selected, onSelect, graph, graphLoading, onReloadGraph, onCreateType, onCreateRelation, onCreateProperty, onDeleteType, onDeleteRelation, onDeleteProperty, busy }: {
  objects: any[]; selected: any; selectedId: string; onSelect: (id: string) => void
  graph: RelationGraphData | null; graphLoading: boolean; onReloadGraph: () => void
  onCreateType: () => void; onCreateRelation: () => void; onCreateProperty: () => void
  onDeleteType: (id: string) => void; onDeleteRelation: (otId: string, relId: string) => void
  onDeleteProperty: (otId: string, propId: string) => void; busy: boolean
}) {
  const layoutNodes = useMemo(() => {
    if (!graph) return []
    const cols = Math.ceil(Math.sqrt(graph.nodes.length))
    return graph.nodes.map((n, i) => ({
      ...n,
      x: 60 + (i % cols) * 200,
      y: 50 + Math.floor(i / cols) * 120,
    }))
  }, [graph])

  const nodeIndex = useMemo(() => {
    const map = new Map<string, number>()
    layoutNodes.forEach((n, i) => map.set(n.id, i))
    return map
  }, [layoutNodes])

  const nodeCount = graph?.nodes.length ?? 0
  const cols = nodeCount > 0 ? Math.ceil(Math.sqrt(nodeCount)) : 1
  const svgWidth = Math.max(760, (cols + 1) * 200)
  const svgHeight = Math.max(350, (Math.ceil(nodeCount / cols) + 1) * 120)

  return (
    <div className="ontology-layout">
      <aside className="term-browser">
        <div className="studio-list-caption"><span>对象类型</span><em>{objects.length}</em></div>
        {objects.map((ot: any) => (
          <button key={ot.id} className={selected?.id === ot.id ? 'term-item is-active' : 'term-item'} onClick={() => onSelect(ot.id)}>
            <span className="term-kind">O</span>
            <span>
              <strong>{ot.name}</strong>
              <code>{ot.uri ?? ot.source ?? ''}</code>
            </span>
          </button>
        ))}
        {objects.length === 0 && <div className="studio-list-note"><p>暂无对象类型，点击下方按钮创建。</p></div>}
      </aside>

      <div className="ontology-canvas-panel">
        <div className="ontology-relation-canvas">
          <div className="canvas-caption">
            <span>对象关系图</span>
            <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
              {graphLoading && <span style={{ fontSize: '8px', color: '#8a6a25' }}>加载中...</span>}
              <button className="button button--text button--small" onClick={onReloadGraph}><Network size={11} />刷新图</button>
            </div>
          </div>

          {graph && graph.nodes.length > 0 ? (
            <svg viewBox={`0 0 ${svgWidth} ${svgHeight}`} role="img" aria-label="本体关系图">
              <defs>
                <marker id="onto-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                  <path d="M0,0 L8,4 L0,8 Z" fill="#7b8492" />
                </marker>
                <marker id="onto-arrow-inherit" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                  <path d="M0,0 L8,4 L0,8 Z" fill="#168064" />
                </marker>
              </defs>

              {graph.edges.map((edge, i) => {
                const si = nodeIndex.get(edge.source)
                const ti = nodeIndex.get(edge.target)
                if (si === undefined || ti === undefined) return null
                const s = layoutNodes[si]
                const t = layoutNodes[ti]
                const isInherit = edge.relationType === 'inheritance'
                return (
                  <line key={`${edge.source}-${edge.name}-${i}`}
                    x1={s.x + 75} y1={s.y + 35}
                    x2={t.x + 75} y2={t.y + 35}
                    stroke={isInherit ? '#168064' : '#7b8492'}
                    strokeDasharray={isInherit ? '4,3' : undefined}
                    markerEnd={isInherit ? 'url(#onto-arrow-inherit)' : 'url(#onto-arrow)'}
                  />
                )
              })}

              {layoutNodes.map((n) => (
                <g key={n.id} className={selected?.id === n.id ? 'ontology-node is-selected' : 'ontology-node'}
                  transform={`translate(${n.x}, ${n.y})`} onClick={() => onSelect(n.id)} style={{ cursor: 'pointer' }}>
                  <rect width="150" height="70" rx="4" />
                  <text x="14" y="29" style={{ fontSize: '10px', fontWeight: 600 }}>{n.name.slice(0, 20)}</text>
                  <text x="14" y="50" style={{ fontSize: '7px', fill: '#8a6a25' }}>{(n.uri ?? '').slice(0, 24)}</text>
                  <text x="130" y="16" style={{ fontSize: '7px', fill: '#8a6a25' }}>{n.propertyCount}p</text>
                </g>
              ))}
            </svg>
          ) : (
            <div className="studio-test-empty"><Network size={26} /><p>暂无关系图数据，创建对象类型和关系后刷新。</p></div>
          )}
        </div>

        {selected && (
          <div className="term-detail">
            <div className="term-detail__heading">
              <span className="term-kind">O</span>
              <div>
                <h3>{selected.name}</h3>
                <code>{selected.uri ?? selected.source ?? ''}</code>
              </div>
              <StatusTag value="草稿对象" />
            </div>
            <p>{selected.description || '尚未填写对象定义。'}</p>

            <dl>
              <div><dt>ID</dt><dd><code>{selected.id}</code></dd></div>
              <div><dt>稳定身份</dt><dd>{selected.identity ?? 'id'}</dd></div>
              <div><dt>父类型</dt><dd>{selected.parentTypeId ?? '无'}</dd></div>
              <div><dt>读取权限</dt><dd>{selected.permission?.read ?? '未声明'}</dd></div>
            </dl>

            <div style={{ marginTop: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                <strong style={{ fontSize: '10px' }}>属性 ({selected.properties?.length ?? 0})</strong>
                <button className="button button--text button--small" onClick={onCreateProperty} disabled={busy}><Plus size={10} />添加</button>
              </div>
              {(selected.properties ?? []).map((p: any) => (
                <div key={p.id ?? p.name} className="registration-check">
                  <code style={{ fontSize: '9px' }}>{p.name}</code>
                  <span>{p.dataType ?? p.type ?? 'string'}{p.isRequired ? ' *' : ''}</span>
                  <button className="icon-button" aria-label={`删除属性 ${p.name}`} onClick={() => onDeleteProperty(selected.id, p.id)} disabled={busy}><Trash2 size={11} /></button>
                </div>
              ))}
            </div>

            <div style={{ marginTop: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                <strong style={{ fontSize: '10px' }}>关系 ({selected.relations?.length ?? 0})</strong>
                <button className="button button--text button--small" onClick={onCreateRelation} disabled={busy}><Plus size={10} />添加</button>
              </div>
              {(selected.relations ?? []).map((r: any) => (
                <div key={r.id ?? r.name} className="registration-check">
                  <code style={{ fontSize: '9px' }}>{r.name}</code>
                  <span>{r.relationType} → {r.targetTypeName ?? r.targetTypeId} ({r.cardinality ?? 'many'})</span>
                  <button className="icon-button" aria-label={`删除关系 ${r.name}`} onClick={() => onDeleteRelation(selected.id, r.id)} disabled={busy}><Trash2 size={11} /></button>
                </div>
              ))}
            </div>

            <div style={{ marginTop: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                <strong style={{ fontSize: '10px' }}>链接 ({selected.links?.length ?? 0})</strong>
              </div>
              {(selected.links ?? []).map((l: any, i: number) => (
                <div key={`${l.to}-${i}`} className="registration-check">
                  <code style={{ fontSize: '9px' }}>{l.name}</code>
                  <span>→ {l.to}</span>
                </div>
              ))}
            </div>

            <div style={{ marginTop: '14px', borderTop: '1px solid var(--line)', paddingTop: '10px' }}>
              <button className="button button--text button--small" style={{ color: '#b4443c' }} onClick={() => onDeleteType(selected.id)} disabled={busy}><Trash2 size={11} />删除对象类型</button>
            </div>
          </div>
        )}

        <div style={{ padding: '10px 14px', borderTop: '1px solid var(--line)' }}>
          <button className="button button--primary button--small" onClick={onCreateType} disabled={busy}><Plus size={11} />新建对象类型</button>
        </div>
      </div>
    </div>
  )
}

// ==================== Mappings Tab ====================

function MappingsTab({ mappings, dbMappings, decisions, onReviewInline, onReviewDb, onDeleteDb, onAiMatch, onCreateMapping, onRefresh, busy }: {
  mappings: any[]; dbMappings: any[]; decisions: Record<string, string>
  onReviewInline: (item: any, decision: string) => void; onReviewDb: (id: string, status: string) => void
  onDeleteDb: (id: string) => void; onAiMatch: () => void; onCreateMapping: () => void
  onRefresh: () => void; busy: boolean
}) {
  return (
    <div className="mapping-workspace">
      <div className="mapping-header">
        <div>
          <h2>语义映射评审队列</h2>
          <p>决策写入服务端并保留评审人；候选不会自动成为生产硬依赖。</p>
        </div>
        <div className="mapping-legend">
          <span><CircleDot size={12} />待评审 {mappings.filter((m: any) => { const k = m.id ?? `${m.source}->${m.target}`; return !['confirmed', 'rejected'].includes(decisions[k]) }).length + dbMappings.filter((m: any) => m.review_status === 'pending').length}</span>
        </div>
      </div>

      <div style={{ display: 'flex', gap: '8px', padding: '0 0 12px' }}>
        <button className="button button--secondary button--small" onClick={onAiMatch} disabled={busy}><Sparkles size={12} />AI 匹配建议</button>
        <button className="button button--secondary button--small" onClick={onCreateMapping} disabled={busy}><Plus size={12} />手动添加映射</button>
        <button className="button button--text button--small" onClick={onRefresh}><Network size={11} />刷新</button>
      </div>

      <div className="mapping-table-wrap">
        <table className="data-table mapping-table">
          <thead>
            <tr><th>来源</th><th>源字段 / 术语</th><th>目标本体术语</th><th>关系</th><th>置信度</th><th>证据</th><th>状态</th><th>操作</th></tr>
          </thead>
          <tbody>
            {mappings.map((item: any) => {
              const key = item.id ?? `${item.source}->${item.target}`
              const decision = decisions[key] ?? 'pending'
              return (
                <tr key={`inline-${key}`}>
                  <td><code>内联</code></td>
                  <td><code>{item.source}</code></td>
                  <td><code>{item.target}</code></td>
                  <td>{item.relation}</td>
                  <td>{item.confidence == null ? '未评分' : item.confidence}</td>
                  <td>{(item.evidence ?? []).join('、')}</td>
                  <td><StatusTag value={decision === 'confirmed' ? '已确认' : decision === 'rejected' ? '已拒绝' : '待评审'} /></td>
                  <td>{decision === 'pending'
                    ? <div className="studio-review-actions">
                        <button className="button button--primary button--small" onClick={() => onReviewInline(item, 'confirmed')}><Check size={12} />确认</button>
                        <button className="icon-button" aria-label={`拒绝 ${key}`} onClick={() => onReviewInline(item, 'rejected')}><X size={13} /></button>
                      </div>
                    : <button className="button button--text button--small" onClick={() => onReviewInline(item, 'pending')}>撤销</button>
                  }</td>
                </tr>
              )
            })}
            {dbMappings.map((item: any) => (
              <tr key={`db-${item.id}`}>
                <td><code>持久化</code></td>
                <td><code>{item.source_field}</code></td>
                <td><code>{item.target_term}</code></td>
                <td>{item.relation_type}</td>
                <td>{item.confidence == null ? '未评分' : item.confidence}</td>
                <td>{Array.isArray(item.evidence) ? item.evidence.join('、') : String(item.evidence ?? '')}</td>
                <td><StatusTag value={item.review_status === 'confirmed' ? '已确认' : item.review_status === 'rejected' ? '已拒绝' : '待评审'} /></td>
                <td>
                  <div className="studio-review-actions">
                    {item.review_status === 'pending' ? <>
                      <button className="button button--primary button--small" onClick={() => onReviewDb(item.id, 'confirmed')}><Check size={12} />确认</button>
                      <button className="icon-button" aria-label={`拒绝 ${item.id}`} onClick={() => onReviewDb(item.id, 'rejected')}><X size={13} /></button>
                    </> : <button className="button button--text button--small" onClick={() => onReviewDb(item.id, 'pending')}>撤销</button>}
                    <button className="icon-button" aria-label={`删除 ${item.id}`} onClick={() => onDeleteDb(item.id)}><Trash2 size={11} /></button>
                  </div>
                </td>
              </tr>
            ))}
            {mappings.length === 0 && dbMappings.length === 0 && (
              <tr><td colSpan={8} style={{ textAlign: 'center', padding: '24px', color: 'var(--muted)' }}>暂无映射，使用 AI 匹配或手动添加。</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ==================== Statistics Tab ====================

function StatisticsTab({ stats, loading, onReload }: { stats: StatisticsData | null; loading: boolean; onReload: () => void }) {
  if (loading && !stats) return <div className="studio-test-empty"><BarChart3 size={26} /><p>加载统计数据...</p></div>
  if (!stats) return <div className="studio-test-empty"><BarChart3 size={26} /><p>无法加载统计数据。</p></div>

  return (
    <div className="ontology-statistics-panel" style={{ padding: '16px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
        <h2 style={{ margin: 0, fontSize: '14px' }}>本体统计概览</h2>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <code style={{ fontSize: '8px', color: 'var(--muted)' }}>{stats.computedAt}</code>
          <button className="button button--text button--small" onClick={onReload}><Network size={11} />刷新</button>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '12px', marginBottom: '20px' }}>
        <StatCard label="对象类型" value={stats.objectTypes} />
        <StatCard label="属性总数" value={stats.properties} />
        <StatCard label="关系总数" value={stats.relations} />
        <StatCard label="链接总数" value={stats.links} />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '20px' }}>
        <section style={{ padding: '14px', border: '1px solid var(--line)' }}>
          <h4 style={{ margin: '0 0 10px', fontSize: '11px', display: 'flex', alignItems: 'center', gap: '6px' }}>
            <GitBranch size={13} />术语映射统计
          </h4>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
            <div><span style={{ fontSize: '9px', color: 'var(--muted)' }}>总计</span><strong style={{ fontSize: '16px' }}>{stats.termMappings.total}</strong></div>
            {Object.entries(stats.termMappings.byStatus).map(([status]) => (
              <div key={status}><span style={{ fontSize: '9px', color: 'var(--muted)' }}>{status}</span><strong style={{ fontSize: '16px' }}>{stats.termMappings.byStatus[status]}</strong></div>
            ))}
          </div>
        </section>

        <section style={{ padding: '14px', border: '1px solid var(--line)' }}>
          <h4 style={{ margin: '0 0 10px', fontSize: '11px', display: 'flex', alignItems: 'center', gap: '6px' }}>
            <ShieldCheck size={13} />校验统计
          </h4>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
            {Object.entries(stats.validations).length > 0 ? Object.entries(stats.validations).map(([status]) => (
              <div key={status}><span style={{ fontSize: '9px', color: 'var(--muted)' }}>{status}</span><strong style={{ fontSize: '16px' }}>{stats.validations[status]}</strong></div>
            )) : <div style={{ gridColumn: '1/-1', color: 'var(--muted)', fontSize: '10px' }}>暂无校验记录</div>}
          </div>
        </section>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
        <section style={{ padding: '14px', border: '1px solid var(--line)' }}>
          <h4 style={{ margin: '0 0 10px', fontSize: '11px' }}>继承深度</h4>
          <strong style={{ fontSize: '24px' }}>{stats.maxInheritanceDepth}</strong>
          <p style={{ margin: '4px 0 0', fontSize: '9px', color: 'var(--muted)' }}>最大继承链层级</p>
        </section>

        <section style={{ padding: '14px', border: `1px solid ${stats.hasInheritanceCycles ? '#b4443c' : 'var(--line)'}`, background: stats.hasInheritanceCycles ? '#fef3f2' : undefined }}>
          <h4 style={{ margin: '0 0 10px', fontSize: '11px', display: 'flex', alignItems: 'center', gap: '6px' }}>
            {stats.hasInheritanceCycles ? <AlertTriangle size={13} style={{ color: '#b4443c' }} /> : <Check size={13} style={{ color: '#168064' }} />}
            继承环检测
          </h4>
          <strong style={{ fontSize: stats.hasInheritanceCycles ? '14px' : '24px', color: stats.hasInheritanceCycles ? '#b4443c' : '#168064' }}>
            {stats.hasInheritanceCycles ? '发现循环继承' : '无环'}
          </strong>
          <p style={{ margin: '4px 0 0', fontSize: '9px', color: 'var(--muted)' }}>
            {stats.hasInheritanceCycles ? '必须修复后才能冻结' : '继承链健康'}
          </p>
        </section>
      </div>
    </div>
  )
}

function StatCard({ label, value }: { label: string; value: number }) {
  return (
    <div style={{ padding: '12px', border: '1px solid var(--line)', textAlign: 'center' }}>
      <span style={{ fontSize: '9px', color: 'var(--muted)', display: 'block' }}>{label}</span>
      <strong style={{ fontSize: '22px', display: 'block', marginTop: '4px' }}>{value}</strong>
    </div>
  )
}

// ==================== Modals ====================

function ModalBackdrop({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="registration-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="registration-modal" onClick={(e) => e.stopPropagation()}>
        {children}
      </div>
    </div>
  )
}

function CreateObjectTypeModal({ dId, onClose, onCreated, run }: { dId: string; onClose: () => void; onCreated: () => void; run: any }) {
  const [name, setName] = useState('')
  const [uri, setUri] = useState('')
  const [source, setSource] = useState('')
  const [description, setDescription] = useState('')
  const [identity, setIdentity] = useState('id')
  const [parentTypeId, setParentTypeId] = useState('')
  const [error, setError] = useState('')

  const submit = () => {
    if (!name || !uri || !source.trim()) { setError('名称、URI 和 source 必填'); return }
    if (!/^[A-Z][A-Za-z0-9]*$/.test(name)) { setError('名称必须 PascalCase'); return }
    run(
      () => post(`/api/v1/ontology-studio/drafts/${encodeURIComponent(dId)}/object-types`, { name, uri, source: source.trim(), description, identity, parentTypeId: parentTypeId || undefined }),
      () => `对象类型 ${name} 已创建`,
    ).then(() => onCreated()).catch((e: Error) => setError(e.message))
  }

  return (
    <ModalBackdrop onClose={onClose}>
      <div className="registration-header">
        <h2>新建对象类型</h2>
        <p style={{ margin: '4px 0 0', fontSize: '10px', color: 'var(--muted)' }}>PascalCase 名称，URI 全局唯一。</p>
      </div>
      <div className="registration-section">
        <div className="registration-form-grid" style={{ display: 'grid', gap: '10px' }}>
          <label>名称 (PascalCase)<input value={name} onChange={(e) => setName(e.target.value)} placeholder="BusinessObject" /></label>
          <label>URI<input value={uri} onChange={(e) => setUri(e.target.value)} placeholder="domain:BusinessObject" /></label>
          <label>来源 source *<input value={source} onChange={(e) => setSource(e.target.value)} placeholder="schema.quality 或 manual" required /></label>
          <label>描述<textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <label>稳定身份字段<input value={identity} onChange={(e) => setIdentity(e.target.value)} /></label>
            <label>父类型 ID (可选)<input value={parentTypeId} onChange={(e) => setParentTypeId(e.target.value)} placeholder="ot.parentname" /></label>
          </div>
        </div>
        {error && <p className="field-error" style={{ marginTop: '10px' }}>{error}</p>}
      </div>
      <div className="registration-actions" style={{ display: 'flex', justifyContent: 'flex-end', padding: '12px 24px', gap: '8px', borderTop: '1px solid var(--line)' }}>
        <button className="button button--secondary button--small" onClick={onClose}>取消</button>
        <button className="button button--primary button--small" onClick={submit}>创建</button>
      </div>
    </ModalBackdrop>
  )
}

function CreateRelationModal({ dId, sourceTypeId, objects, onClose, onCreated, run }: { dId: string; sourceTypeId: string; objects: any[]; onClose: () => void; onCreated: () => void; run: any }) {
  const [name, setName] = useState('')
  const [targetTypeId, setTargetTypeId] = useState(objects[0]?.id ?? '')
  const [relationType, setRelationType] = useState('association')
  const [cardinality, setCardinality] = useState('many')
  const [error, setError] = useState('')

  const submit = () => {
    if (!name || !targetTypeId) { setError('名称和目标类型必填'); return }
    run(
      () => post(`/api/v1/ontology-studio/drafts/${encodeURIComponent(dId)}/object-types/${encodeURIComponent(sourceTypeId)}/relations`, { name, targetTypeId, relationType, cardinality }),
      () => `关系 ${name} 已创建`,
    ).then(() => onCreated()).catch((e: Error) => setError(e.message))
  }

  return (
    <ModalBackdrop onClose={onClose}>
      <div className="registration-header">
        <h2>新建关系</h2>
        <p style={{ margin: '4px 0 0', fontSize: '10px', color: 'var(--muted)' }}>从当前对象类型指向另一个对象类型。</p>
      </div>
      <div className="registration-section">
        <div className="registration-form-grid" style={{ display: 'grid', gap: '10px' }}>
          <label>关系名称<input value={name} onChange={(e) => setName(e.target.value)} placeholder="hasPart" /></label>
          <label>目标类型
            <select value={targetTypeId} onChange={(e) => setTargetTypeId(e.target.value)}>
              <option value="">选择目标...</option>
              {objects.filter((o) => o.id !== sourceTypeId).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </label>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <label>关系类型
              <select value={relationType} onChange={(e) => setRelationType(e.target.value)}>
                <option value="association">association</option>
                <option value="aggregation">aggregation</option>
                <option value="composition">composition</option>
                <option value="dependency">dependency</option>
              </select>
            </label>
            <label>基数
              <select value={cardinality} onChange={(e) => setCardinality(e.target.value)}>
                <option value="one">one</option>
                <option value="many">many</option>
                <option value="one-or-many">one-or-many</option>
              </select>
            </label>
          </div>
        </div>
        {error && <p className="field-error" style={{ marginTop: '10px' }}>{error}</p>}
      </div>
      <div className="registration-actions" style={{ display: 'flex', justifyContent: 'flex-end', padding: '12px 24px', gap: '8px', borderTop: '1px solid var(--line)' }}>
        <button className="button button--secondary button--small" onClick={onClose}>取消</button>
        <button className="button button--primary button--small" onClick={submit}>创建</button>
      </div>
    </ModalBackdrop>
  )
}

function CreatePropertyModal({ dId, objectTypeId, onClose, onCreated, run }: { dId: string; objectTypeId: string; onClose: () => void; onCreated: () => void; run: any }) {
  const [name, setName] = useState('')
  const [dataType, setDataType] = useState('string')
  const [description, setDescription] = useState('')
  const [isRequired, setIsRequired] = useState(false)
  const [error, setError] = useState('')

  const submit = () => {
    if (!name || !dataType) { setError('名称和数据类型必填'); return }
    run(
      () => post(`/api/v1/ontology-studio/drafts/${encodeURIComponent(dId)}/object-types/${encodeURIComponent(objectTypeId)}/properties`, { name, dataType, description, isRequired }),
      () => `属性 ${name} 已创建`,
    ).then(() => onCreated()).catch((e: Error) => setError(e.message))
  }

  return (
    <ModalBackdrop onClose={onClose}>
      <div className="registration-header">
        <h2>新建属性</h2>
      </div>
      <div className="registration-section">
        <div className="registration-form-grid" style={{ display: 'grid', gap: '10px' }}>
          <label>属性名称<input value={name} onChange={(e) => setName(e.target.value)} placeholder="name" /></label>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <label>数据类型
              <select value={dataType} onChange={(e) => setDataType(e.target.value)}>
                <option value="string">string</option>
                <option value="number">number</option>
                <option value="boolean">boolean</option>
                <option value="date">date</option>
                <option value="datetime">datetime</option>
                <option value="json">json</option>
                <option value="array">array</option>
              </select>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: '6px', paddingTop: '18px' }}>
              <input type="checkbox" checked={isRequired} onChange={(e) => setIsRequired(e.target.checked)} /> 必填
            </label>
          </div>
          <label>描述<textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
        </div>
        {error && <p className="field-error" style={{ marginTop: '10px' }}>{error}</p>}
      </div>
      <div className="registration-actions" style={{ display: 'flex', justifyContent: 'flex-end', padding: '12px 24px', gap: '8px', borderTop: '1px solid var(--line)' }}>
        <button className="button button--secondary button--small" onClick={onClose}>取消</button>
        <button className="button button--primary button--small" onClick={submit}>创建</button>
      </div>
    </ModalBackdrop>
  )
}

function CreateMappingModal({ dId, onClose, onCreated, run }: { dId: string; onClose: () => void; onCreated: () => void; run: any }) {
  const [sourceField, setSourceField] = useState('')
  const [targetTerm, setTargetTerm] = useState('')
  const [relationType, setRelationType] = useState('exactMatch')
  const [error, setError] = useState('')

  const submit = () => {
    if (!sourceField || !targetTerm) { setError('源字段和目标术语必填'); return }
    run(
      () => post(`/api/v1/ontology-studio/drafts/${encodeURIComponent(dId)}/term-mappings`, { sourceField, targetTerm, relationType }),
      () => '映射已创建',
    ).then(() => onCreated()).catch((e: Error) => setError(e.message))
  }

  return (
    <ModalBackdrop onClose={onClose}>
      <div className="registration-header">
        <h2>手动添加语义映射</h2>
      </div>
      <div className="registration-section">
        <div className="registration-form-grid" style={{ display: 'grid', gap: '10px' }}>
          <label>源字段<input value={sourceField} onChange={(e) => setSourceField(e.target.value)} placeholder="source.field.name" /></label>
          <label>目标术语<input value={targetTerm} onChange={(e) => setTargetTerm(e.target.value)} placeholder="domain:ObjectType.field" /></label>
          <label>关系类型
            <select value={relationType} onChange={(e) => setRelationType(e.target.value)}>
              <option value="exactMatch">exactMatch</option>
              <option value="closeMatch">closeMatch</option>
              <option value="relatedMatch">relatedMatch</option>
            </select>
          </label>
        </div>
        {error && <p className="field-error" style={{ marginTop: '10px' }}>{error}</p>}
      </div>
      <div className="registration-actions" style={{ display: 'flex', justifyContent: 'flex-end', padding: '12px 24px', gap: '8px', borderTop: '1px solid var(--line)' }}>
        <button className="button button--secondary button--small" onClick={onClose}>取消</button>
        <button className="button button--primary button--small" onClick={submit}>创建</button>
      </div>
    </ModalBackdrop>
  )
}
