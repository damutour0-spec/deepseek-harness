import { useState, useEffect } from 'react';
import {
  Boxes, Link2, ShieldCheck, BarChart3,
  Plus, Trash2, Save, CheckCircle2, XCircle,
  Sparkles, GitBranch,
} from 'lucide-react';
import { useOntology } from './hooks/useOntology';
import { useOntologyStore } from './ontologyStore';
import type { ObjectType, GraphNode, GraphEdge } from './types';

type Tab = 'types' | 'mappings' | 'graph' | 'validation' | 'statistics';

interface Props {
  draftId: string | null;
  revision: number;
  onNotify: (message: string) => void;
  onFreeze: (version: string) => void;
}

export function OntologyStudio({ draftId, revision, onNotify, onFreeze }: Props) {
  const ontology = useOntology(draftId);
  const { objectTypes, termMappings, graph, statistics, validationResults, aiMatchResult, busy, error } = useOntologyStore();
  const [tab, setTab] = useState<Tab>('types');
  const [version, setVersion] = useState('1.0.0');

  useEffect(() => {
    if (draftId) {
      ontology.loadObjectTypes();
      ontology.loadTermMappings();
      ontology.loadStatistics();
      ontology.loadGraph();
    }
  }, [draftId]);

  useEffect(() => {
    ontology.setRevision(revision);
  }, [revision]);

  if (!draftId) {
    return (
      <div className="studio-test-empty">
        <Boxes size={26} />
        <p>选择或创建一个 Ontology 草稿以开始编辑。</p>
      </div>
    );
  }

  return (
    <div className="ontology-studio" data-view="ontology-studio">
      {error && <div className="studio-error-banner">{error}</div>}

      <div className="studio-tabs">
        <button className={tab === 'types' ? 'is-active' : ''} onClick={() => setTab('types')}>
          <Boxes size={13} />对象类型
        </button>
        <button className={tab === 'mappings' ? 'is-active' : ''} onClick={() => setTab('mappings')}>
          <Link2 size={13} />术语映射
        </button>
        <button className={tab === 'graph' ? 'is-active' : ''} onClick={() => setTab('graph')}>
          <GitBranch size={13} />关系图
        </button>
        <button className={tab === 'validation' ? 'is-active' : ''} onClick={() => setTab('validation')}>
          <ShieldCheck size={13} />校验
        </button>
        <button className={tab === 'statistics' ? 'is-active' : ''} onClick={() => setTab('statistics')}>
          <BarChart3 size={13} />统计
        </button>
      </div>

      <div className="studio-tab-content">
        {tab === 'types' && (
          <ObjectTypesTab
            objectTypes={objectTypes}
            onCreate={ontology.createObjectType}
            onUpdate={ontology.updateObjectType}
            onDelete={ontology.deleteObjectType}
            onAddProperty={ontology.addProperty}
            onDeleteProperty={ontology.deleteProperty}
            onAddRelation={ontology.addRelation}
            onDeleteRelation={ontology.deleteRelation}
            busy={busy}
            onNotify={onNotify}
          />
        )}
        {tab === 'mappings' && (
          <TermMappingsTab
            mappings={termMappings}
            onCreate={ontology.createTermMapping}
            onReview={ontology.reviewTermMapping}
            onDelete={ontology.deleteTermMapping}
            onAIMatch={ontology.runAIMatch}
            aiMatchResult={aiMatchResult}
            busy={busy}
            onNotify={onNotify}
          />
        )}
        {tab === 'graph' && (
          <RelationGraphTab graph={graph} onRefresh={ontology.loadGraph} busy={busy} />
        )}
        {tab === 'validation' && (
          <ValidationTab
            validationResults={validationResults}
            onValidate={ontology.runValidation}
            busy={busy}
            onNotify={onNotify}
          />
        )}
        {tab === 'statistics' && (
          <StatisticsTab statistics={statistics} onRefresh={ontology.loadStatistics} busy={busy} />
        )}
      </div>

      <div className="studio-validation-footer">
        <span>Ontology 修改后需重新校验；冻结版本需统一技术评估与发布。</span>
        <div className="studio-action-cluster">
          <button className="button button--secondary button--small" disabled={busy} onClick={() => ontology.runValidation()}>
            <ShieldCheck size={12} />运行校验
          </button>
          <input aria-label="冻结版本号" value={version} onChange={(e) => setVersion(e.target.value)} />
          <button className="button button--primary button--small" disabled={busy || !version.trim()} onClick={() => onFreeze(version)}>
            <CheckCircle2 size={12} />冻结版本
          </button>
        </div>
      </div>
    </div>
  );
}

function ObjectTypesTab({ objectTypes, onCreate, onUpdate, onDelete, onAddProperty, onDeleteProperty, onAddRelation, onDeleteRelation, busy, onNotify }: {
  objectTypes: ObjectType[];
  onCreate: (data: { name: string; uri: string; source: string; description?: string }) => Promise<unknown>;
  onUpdate: (id: string, data: Record<string, unknown>) => Promise<unknown>;
  onDelete: (id: string) => void;
  onAddProperty: (typeId: string, data: { name: string; dataType: string; description?: string; isRequired?: boolean }) => Promise<unknown>;
  onDeleteProperty: (typeId: string, propertyId: string) => void;
  onAddRelation: (typeId: string, data: { name: string; targetTypeId: string; relationType: string }) => Promise<unknown>;
  onDeleteRelation: (typeId: string, relationId: string) => void;
  busy: boolean;
  onNotify: (message: string) => void;
}) {
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newUri, setNewUri] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newSource, setNewSource] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [propName, setPropName] = useState('');
  const [propType, setPropType] = useState('string');
  const [relName, setRelName] = useState('');
  const [relTarget, setRelTarget] = useState('');
  const [relType, setRelType] = useState('has');

  const handleCreate = async () => {
    if (!newName || !newUri || !newSource.trim()) return;
    await onCreate({ name: newName, uri: newUri, source: newSource.trim(), description: newDesc || undefined });
    setNewName('');
    setNewUri('');
    setNewDesc('');
    setNewSource('');
    setShowCreate(false);
    onNotify('对象类型已创建');
  };

  const handleAddProperty = async () => {
    if (!selectedId || !propName) return;
    await onAddProperty(selectedId, { name: propName, dataType: propType });
    setPropName('');
    onNotify('属性已添加');
  };

  const handleAddRelation = async () => {
    if (!selectedId || !relName || !relTarget) return;
    await onAddRelation(selectedId, { name: relName, targetTypeId: relTarget, relationType: relType });
    setRelName('');
    onNotify('关系已添加');
  };

  const selected = objectTypes.find((t) => t.id === selectedId);

  return (
    <div className="object-types-tab">
      <div className="tab-toolbar">
        <h3>对象类型 ({objectTypes.length})</h3>
        <button className="button button--secondary button--small" onClick={() => setShowCreate(!showCreate)}>
          <Plus size={12} />新建类型
        </button>
      </div>

      {showCreate && (
        <div className="create-form">
          <label>名称 (PascalCase)
            <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="UserProfile" />
          </label>
          <label>URI
            <input value={newUri} onChange={(e) => setNewUri(e.target.value)} placeholder="urn:ontology:UserProfile" />
          </label>
          <label>来源 source *
            <input value={newSource} onChange={(e) => setNewSource(e.target.value)} placeholder="schema.quality 或 manual" required />
          </label>
          <label>描述
            <input value={newDesc} onChange={(e) => setNewDesc(e.target.value)} />
          </label>
          <button className="button button--primary button--small" disabled={busy || !newName || !newUri || !newSource.trim()} onClick={handleCreate}>
            创建
          </button>
        </div>
      )}

      <div className="types-layout">
        <div className="types-list">
          {objectTypes.map((t) => (
            <button key={t.id} className={`type-item ${selectedId === t.id ? 'is-active' : ''}`} onClick={() => setSelectedId(t.id)}>
              <strong>{t.name}</strong>
              <code>{t.uri}</code>
              <span>{t.properties.length} 属性 · {t.relations.length} 关系</span>
            </button>
          ))}
        </div>

        {selected && (
          <div className="type-detail">
            <div className="detail-header">
              <h4>{selected.name}</h4>
              <button className="icon-button" onClick={() => { onDelete(selected.id); setSelectedId(null); }}>
                <Trash2 size={14} />
              </button>
            </div>

            <section className="detail-section">
              <h5>属性</h5>
              {selected.properties.map((p) => (
                <div key={p.id} className="property-row">
                  <code>{p.name}</code>
                  <span className="badge">{p.dataType}</span>
                  {p.isRequired && <span className="badge badge--required">必填</span>}
                  <button className="icon-button" onClick={() => onDeleteProperty(selected.id, p.id)}>
                    <Trash2 size={10} />
                  </button>
                </div>
              ))}
              <div className="add-inline">
                <input value={propName} onChange={(e) => setPropName(e.target.value)} placeholder="属性名" aria-label="属性名" />
                <select value={propType} onChange={(e) => setPropType(e.target.value)} aria-label="属性类型">
                  <option value="string">string</option>
                  <option value="number">number</option>
                  <option value="boolean">boolean</option>
                  <option value="datetime">datetime</option>
                  <option value="enum">enum</option>
                </select>
                <button className="button button--secondary button--small" disabled={busy || !propName} onClick={handleAddProperty}>
                  <Plus size={10} />添加
                </button>
              </div>
            </section>

            <section className="detail-section">
              <h5>关系</h5>
              {selected.relations.map((r) => (
                <div key={r.id} className="relation-row">
                  <code>{r.name}</code>
                  <span>→ {r.targetTypeId}</span>
                  <span className="badge">{r.relationType}</span>
                  <span className="badge">{r.cardinality}</span>
                  <button className="icon-button" onClick={() => onDeleteRelation(selected.id, r.id)}>
                    <Trash2 size={10} />
                  </button>
                </div>
              ))}
              <div className="add-inline">
                <input value={relName} onChange={(e) => setRelName(e.target.value)} placeholder="关系名" aria-label="关系名" />
                <select value={relTarget} onChange={(e) => setRelTarget(e.target.value)} aria-label="目标类型">
                  <option value="">目标类型</option>
                  {objectTypes.filter((t) => t.id !== selected.id).map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
                <select value={relType} onChange={(e) => setRelType(e.target.value)} aria-label="关系类型">
                  <option value="has">has</option>
                  <option value="belongs_to">belongs_to</option>
                  <option value="references">references</option>
                  <option value="extends">extends</option>
                </select>
                <button className="button button--secondary button--small" disabled={busy || !relName || !relTarget} onClick={handleAddRelation}>
                  <Plus size={10} />添加
                </button>
              </div>
            </section>

            <section className="detail-section">
              <h5>编辑</h5>
              <label>描述
                <input value={selected.description ?? ''} onChange={(e) => onUpdate(selected.id, { description: e.target.value })} />
              </label>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

function TermMappingsTab({ mappings, onCreate, onReview, onDelete, onAIMatch, aiMatchResult, busy, onNotify }: {
  mappings: { id: string; sourceField: string; targetTerm: string; reviewStatus: string; confidence: number | null; createdAt: string }[];
  onCreate: (data: { sourceField: string; targetTerm: string }) => Promise<unknown>;
  onReview: (id: string, status: 'pending' | 'confirmed' | 'rejected') => void;
  onDelete: (id: string) => void;
  onAIMatch: () => Promise<unknown>;
  aiMatchResult: { suggestions: { sourceField: string; suggestedTerm: string; confidence: number; reason: string }[] } | null;
  busy: boolean;
  onNotify: (message: string) => void;
}) {
  const [showCreate, setShowCreate] = useState(false);
  const [sourceField, setSourceField] = useState('');
  const [targetTerm, setTargetTerm] = useState('');

  const handleCreate = async () => {
    if (!sourceField || !targetTerm) return;
    await onCreate({ sourceField, targetTerm });
    setSourceField('');
    setTargetTerm('');
    setShowCreate(false);
    onNotify('映射已创建');
  };

  const handleAIMatch = async () => {
    await onAIMatch();
    onNotify('AI 匹配完成');
  };

  return (
    <div className="term-mappings-tab">
      <div className="tab-toolbar">
        <h3>术语映射 ({mappings.length})</h3>
        <button className="button button--secondary button--small" onClick={() => setShowCreate(!showCreate)}>
          <Plus size={12} />新建映射
        </button>
        <button className="button button--primary button--small" disabled={busy} onClick={handleAIMatch}>
          <Sparkles size={12} />AI 匹配
        </button>
      </div>

      {showCreate && (
        <div className="create-form">
          <label>源字段
            <input value={sourceField} onChange={(e) => setSourceField(e.target.value)} placeholder="schema.field_name" />
          </label>
          <label>目标术语
            <input value={targetTerm} onChange={(e) => setTargetTerm(e.target.value)} placeholder="OntologyTerm" />
          </label>
          <button className="button button--primary button--small" disabled={busy || !sourceField || !targetTerm} onClick={handleCreate}>
            创建
          </button>
        </div>
      )}

      {aiMatchResult && aiMatchResult.suggestions.length > 0 && (
        <div className="ai-match-panel">
          <h4>AI 匹配建议</h4>
          {aiMatchResult.suggestions.map((s, i) => (
            <div key={i} className="match-suggestion">
              <code>{s.sourceField}</code>
              <span>→</span>
              <strong>{s.suggestedTerm}</strong>
              <span className="confidence">{(s.confidence * 100).toFixed(0)}%</span>
              <span>{s.reason}</span>
            </div>
          ))}
        </div>
      )}

      <div className="mappings-list">
        {mappings.length === 0 ? (
          <p className="empty-hint">暂无术语映射</p>
        ) : mappings.map((m) => (
          <div key={m.id} className={`mapping-card mapping-${m.reviewStatus}`}>
            <div className="mapping-info">
              <code>{m.sourceField}</code>
              <span>→</span>
              <strong>{m.targetTerm}</strong>
              {m.confidence !== null && <span className="confidence">{(m.confidence * 100).toFixed(0)}%</span>}
            </div>
            <div className="mapping-actions">
              <span className={`badge badge--${m.reviewStatus}`}>{m.reviewStatus}</span>
              {m.reviewStatus === 'pending' && (
                <>
                  <button className="button button--secondary button--small" onClick={() => onReview(m.id, 'confirmed')}>
                    <CheckCircle2 size={10} />确认
                  </button>
                  <button className="button button--danger button--small" onClick={() => onReview(m.id, 'rejected')}>
                    <XCircle size={10} />拒绝
                  </button>
                </>
              )}
              <button className="icon-button" onClick={() => onDelete(m.id)}>
                <Trash2 size={12} />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function RelationGraphTab({ graph, onRefresh, busy }: {
  graph: { nodes: GraphNode[]; edges: GraphEdge[] } | null;
  onRefresh: () => void;
  busy: boolean;
}) {
  if (!graph || graph.nodes.length === 0) {
    return (
      <div className="graph-tab">
        <div className="tab-toolbar">
          <h3>关系图</h3>
          <button className="button button--secondary button--small" disabled={busy} onClick={onRefresh}>
            <Save size={12} />刷新
          </button>
        </div>
        <p className="empty-hint">暂无关系数据。请先创建对象类型和关系。</p>
      </div>
    );
  }

  const width = 600;
  const height = 400;
  const cx = width / 2;
  const cy = height / 2;
  const radius = Math.min(width, height) / 3;

  const nodePositions = graph.nodes.map((node, i) => {
    const angle = (2 * Math.PI * i) / graph.nodes.length - Math.PI / 2;
    return {
      ...node,
      x: cx + radius * Math.cos(angle),
      y: cy + radius * Math.sin(angle),
    };
  });

  const nodeMap = new Map(nodePositions.map((n) => [n.id, n]));

  return (
    <div className="graph-tab">
      <div className="tab-toolbar">
        <h3>关系图 ({graph.nodes.length} 节点, {graph.edges.length} 边)</h3>
        <button className="button button--secondary button--small" disabled={busy} onClick={onRefresh}>
          <Save size={12} />刷新
        </button>
      </div>
      <div className="graph-container">
        <svg viewBox={`0 0 ${width} ${height}`} className="relation-graph-svg">
          <defs>
            <marker id="arrowhead" markerWidth="10" markerHeight="7" refX="10" refY="3.5" orient="auto">
              <polygon points="0 0, 10 3.5, 0 7" fill="var(--muted, #94a3b8)" />
            </marker>
          </defs>
          {graph.edges.map((edge, i) => {
            const source = nodeMap.get(edge.source);
            const target = nodeMap.get(edge.target);
            if (!source || !target) return null;
            return (
              <g key={i}>
                <line x1={source.x} y1={source.y} x2={target.x} y2={target.y} stroke="var(--muted, #94a3b8)" strokeWidth="1.5" markerEnd="url(#arrowhead)" />
                <text x={(source.x + target.x) / 2} y={(source.y + target.y) / 2 - 6} textAnchor="middle" fontSize="9" fill="var(--muted, #94a3b8)">
                  {edge.name}
                </text>
              </g>
            );
          })}
          {nodePositions.map((node) => (
            <g key={node.id}>
              <circle cx={node.x} cy={node.y} r="20" fill="var(--accent, #3b82f6)" opacity="0.15" stroke="var(--accent, #3b82f6)" strokeWidth="1.5" />
              <text x={node.x} y={node.y + 4} textAnchor="middle" fontSize="10" fill="var(--ink, #1e293b)" fontWeight="500">
                {node.name.length > 8 ? node.name.slice(0, 7) + '…' : node.name}
              </text>
            </g>
          ))}
        </svg>
      </div>
    </div>
  );
}

function ValidationTab({ validationResults, onValidate, busy, onNotify }: {
  validationResults: { id: string; status: string; checks: { key: string; passed: boolean; message: string; warning?: boolean }[] }[];
  onValidate: () => Promise<unknown>;
  busy: boolean;
  onNotify: (message: string) => void;
}) {
  const handleValidate = async () => {
    const result = await onValidate();
    if (result) onNotify(`校验完成: ${(result as { status: string }).status}`);
  };

  const latest = validationResults[0];

  return (
    <div className="validation-tab">
      <h3>Ontology 校验</h3>
      <button className="button button--primary" disabled={busy} onClick={handleValidate}>
        <ShieldCheck size={13} />运行校验
      </button>

      {latest && (
        <div className="validation-result-panel">
          <h4>最近校验结果</h4>
          <div className={`result-status ${latest.status === 'passed' ? 'success' : 'error'}`}>
            {latest.status === 'passed' ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
            <span>{latest.status.toUpperCase()}</span>
          </div>
          <div className="result-checks">
            {latest.checks.map((check, i) => (
              <div key={i} className={`check-item ${check.passed ? 'passed' : check.warning ? 'warning' : 'failed'}`}>
                {check.passed ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
                <span><strong>{check.key}</strong>: {check.message}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function StatisticsTab({ statistics, onRefresh, busy }: {
  statistics: { objectTypes: number; properties: number; relations: number; links: number; termMappings: { total: number; byStatus: { pending: number; confirmed: number; rejected: number } }; maxInheritanceDepth: number; hasInheritanceCycles: boolean } | null;
  onRefresh: () => void;
  busy: boolean;
}) {
  return (
    <div className="statistics-tab">
      <div className="tab-toolbar">
        <h3>统计面板</h3>
        <button className="button button--secondary button--small" disabled={busy} onClick={onRefresh}>
          <BarChart3 size={12} />刷新
        </button>
      </div>

      {!statistics ? (
        <p className="empty-hint">暂无统计数据</p>
      ) : (
        <div className="stats-grid">
          <div className="stat-card">
            <span className="stat-value">{statistics.objectTypes}</span>
            <span className="stat-label">对象类型</span>
          </div>
          <div className="stat-card">
            <span className="stat-value">{statistics.properties}</span>
            <span className="stat-label">属性总数</span>
          </div>
          <div className="stat-card">
            <span className="stat-value">{statistics.relations}</span>
            <span className="stat-label">关系总数</span>
          </div>
          <div className="stat-card">
            <span className="stat-value">{statistics.links}</span>
            <span className="stat-label">链接总数</span>
          </div>
          <div className="stat-card">
            <span className="stat-value">{statistics.termMappings.total}</span>
            <span className="stat-label">术语映射</span>
          </div>
          <div className="stat-card">
            <span className="stat-value">{statistics.termMappings.byStatus.pending}</span>
            <span className="stat-label">待审核</span>
          </div>
          <div className="stat-card">
            <span className="stat-value">{statistics.termMappings.byStatus.confirmed}</span>
            <span className="stat-label">已确认</span>
          </div>
          <div className="stat-card">
            <span className="stat-value">{statistics.maxInheritanceDepth}</span>
            <span className="stat-label">继承深度</span>
          </div>
          {statistics.hasInheritanceCycles && (
            <div className="stat-card stat-warning">
              <XCircle size={16} />
              <span className="stat-label">检测到继承循环</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default OntologyStudio;
