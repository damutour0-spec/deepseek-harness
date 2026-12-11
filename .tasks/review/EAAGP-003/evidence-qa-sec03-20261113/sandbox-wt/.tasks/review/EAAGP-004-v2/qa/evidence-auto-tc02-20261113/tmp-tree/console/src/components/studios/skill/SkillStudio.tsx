import { useState, useEffect } from 'react';
import {
  FileText, Zap, GitBranch, FlaskConical, ShieldCheck,
  Save, Plus, Trash2, Play, CheckCircle2, XCircle,
  Sparkles, AlertTriangle, BookOpen,
} from 'lucide-react';
import { useSkill } from './hooks/useSkill';
import { useSkillStore } from './skillStore';
import type { SkillContent } from './types';

type Tab = 'instruction' | 'trigger' | 'dependency' | 'regression' | 'validation';

interface Props {
  draftId: string | null;
  revision: number;
  onNotify: (message: string) => void;
  onFreeze: (version: string) => void;
}

export function SkillStudio({ draftId, revision, onNotify, onFreeze }: Props) {
  const skill = useSkill(draftId);
  const { content, scenarios, dependencies, dependencyClosure, fixtures, mutexRules, validationResults, busy, error } = useSkillStore();
  const [tab, setTab] = useState<Tab>('instruction');
  const [version, setVersion] = useState('1.0.0');

  useEffect(() => {
    if (draftId) {
      skill.loadContent();
      skill.loadScenarios();
      skill.loadDependencies();
      skill.loadFixtures();
      skill.loadMutexRules();
    }
  }, [draftId]);

  useEffect(() => {
    skill.setRevision(revision);
  }, [revision]);

  if (!draftId) {
    return (
      <div className="studio-test-empty">
        <FileText size={26} />
        <p>选择或创建一个 Skill 草稿以开始编辑。</p>
      </div>
    );
  }

  return (
    <div className="skill-studio" data-view="skill-studio">
      {error && <div className="studio-error-banner">{error}</div>}

      <div className="studio-tabs">
        <button className={tab === 'instruction' ? 'is-active' : ''} onClick={() => setTab('instruction')}>
          <BookOpen size={13} />指令编辑
        </button>
        <button className={tab === 'trigger' ? 'is-active' : ''} onClick={() => setTab('trigger')}>
          <Zap size={13} />触发场景
        </button>
        <button className={tab === 'dependency' ? 'is-active' : ''} onClick={() => setTab('dependency')}>
          <GitBranch size={13} />依赖管理
        </button>
        <button className={tab === 'regression' ? 'is-active' : ''} onClick={() => setTab('regression')}>
          <FlaskConical size={13} />回归测试
        </button>
        <button className={tab === 'validation' ? 'is-active' : ''} onClick={() => setTab('validation')}>
          <ShieldCheck size={13} />校验
        </button>
      </div>

      <div className="studio-tab-content">
        {tab === 'instruction' && content && (
          <InstructionTab
            content={content}
            onSave={skill.saveContent}
            onAIGenerate={skill.aiGenerate}
            onAIOptimize={skill.aiOptimize}
            onValidateSyntax={skill.validateSyntax}
            busy={busy}
            onNotify={onNotify}
          />
        )}
        {tab === 'trigger' && (
          <TriggerTab
            scenarios={scenarios}
            mutexRules={mutexRules}
            onCreateScenario={skill.createScenario}
            onUpdateScenario={skill.updateScenario}
            onDeleteScenario={skill.deleteScenario}
            onCreateMutex={skill.createMutexRule}
            onDeleteMutex={skill.deleteMutexRule}
            busy={busy}
            onNotify={onNotify}
          />
        )}
        {tab === 'dependency' && (
          <DependencyTab
            dependencies={dependencies}
            closure={dependencyClosure}
            onAdd={skill.addDependency}
            onRemove={skill.removeDependency}
            onLoadClosure={skill.loadDependencyClosure}
            busy={busy}
            onNotify={onNotify}
          />
        )}
        {tab === 'regression' && (
          <RegressionTab
            fixtures={fixtures}
            onCreate={skill.createFixture}
            onDelete={skill.deleteFixture}
            onRun={skill.runRegression}
            busy={busy}
            onNotify={onNotify}
          />
        )}
        {tab === 'validation' && (
          <ValidationTab
            validationResults={validationResults}
            onValidate={skill.runValidation}
            busy={busy}
            onNotify={onNotify}
          />
        )}
      </div>

      <div className="studio-validation-footer">
        <span>Skill 修改后需重新校验；冻结版本需统一技术评估与发布。</span>
        <div className="studio-action-cluster">
          <button className="button button--secondary button--small" disabled={busy} onClick={() => skill.runValidation()}>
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

function InstructionTab({ content, onSave, onAIGenerate, onAIOptimize, onValidateSyntax, busy, onNotify }: {
  content: SkillContent;
  onSave: (data: Partial<SkillContent>) => void;
  onAIGenerate: (data: { objective?: string }) => Promise<unknown>;
  onAIOptimize: () => Promise<unknown>;
  onValidateSyntax: () => Promise<unknown>;
  busy: boolean;
  onNotify: (message: string) => void;
}) {
  const [form, setForm] = useState({
    displayName: content.displayName,
    description: content.description,
    whenToUse: content.whenToUse,
    owner: content.owner,
    tags: content.tags.join(', '),
    skillMarkdown: content.skillMarkdown,
    outputSchema: JSON.stringify(content.outputSchema, null, 2),
  });
  const [mode, setMode] = useState<'edit' | 'preview'>('edit');
  const [aiObjective, setAiObjective] = useState('');
  const [showAI, setShowAI] = useState(false);

  const handleSave = () => {
    try {
      const outputSchema = JSON.parse(form.outputSchema || '{}');
      onSave({
        displayName: form.displayName,
        description: form.description,
        whenToUse: form.whenToUse,
        owner: form.owner,
        tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean),
        skillMarkdown: form.skillMarkdown,
        outputSchema,
      });
      onNotify('Skill 已保存');
    } catch {
      onNotify('Output Schema JSON 格式错误');
    }
  };

  const handleGenerate = async () => {
    await onAIGenerate({ objective: aiObjective });
    onNotify('AI 生成完成');
    setShowAI(false);
  };

  const handleOptimize = async () => {
    const result = await onAIOptimize();
    if (result) onNotify(`优化评分: ${(result as { overallScore: number }).overallScore}`);
  };

  const handleSyntaxCheck = async () => {
    const result = await onValidateSyntax();
    if (result) {
      const r = result as { valid: boolean; errors: { message: string }[] };
      onNotify(r.valid ? '语法校验通过' : `语法错误: ${r.errors.length} 项`);
    }
  };

  return (
    <div className="instruction-tab">
      <div className="studio-form-workbench">
        <h3>基本信息</h3>
        <div className="form-row">
          <label>显示名称
            <input value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} />
          </label>
          <label>Owner
            <input value={form.owner} onChange={(e) => setForm({ ...form, owner: e.target.value })} />
          </label>
        </div>
        <label>描述
          <textarea rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </label>
        <label>触发条件
          <textarea rows={2} value={form.whenToUse} onChange={(e) => setForm({ ...form, whenToUse: e.target.value })} placeholder="描述何时应该使用此 Skill..." />
        </label>
        <label>标签（逗号分隔）
          <input value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} />
        </label>

        <h3>Skill Markdown</h3>
        <div className="markdown-toolbar">
          <button className={mode === 'edit' ? 'is-active' : ''} onClick={() => setMode('edit')}>编辑</button>
          <button className={mode === 'preview' ? 'is-active' : ''} onClick={() => setMode('preview')}>预览</button>
          <button className="button button--secondary button--small" onClick={handleSyntaxCheck}>
            <ShieldCheck size={12} />语法检查
          </button>
          <button className="button button--secondary button--small" onClick={() => setShowAI(!showAI)}>
            <Sparkles size={12} />AI
          </button>
          <button className="button button--secondary button--small" onClick={handleOptimize} disabled={busy}>
            <Sparkles size={12} />AI 优化
          </button>
        </div>

        {showAI && (
          <div className="ai-generator-panel">
            <label>描述 Skill 目标
              <textarea rows={3} value={aiObjective} onChange={(e) => setAiObjective(e.target.value)} placeholder="例如：帮助用户分析数据库性能问题..." />
            </label>
            <button className="button button--primary button--small" disabled={busy || !aiObjective.trim()} onClick={handleGenerate}>
              <Sparkles size={12} />AI 生成
            </button>
          </div>
        )}

        {mode === 'edit' ? (
          <textarea className="skill-markdown-editor" rows={16} value={form.skillMarkdown} onChange={(e) => setForm({ ...form, skillMarkdown: e.target.value })} spellCheck={false} />
        ) : (
          <div className="skill-markdown-preview">
            <pre>{form.skillMarkdown}</pre>
          </div>
        )}

        <h4>Output Schema</h4>
        <textarea className="schema-json-editor" rows={8} value={form.outputSchema} onChange={(e) => setForm({ ...form, outputSchema: e.target.value })} spellCheck={false} />

        <button className="button button--primary" disabled={busy} onClick={handleSave}>
          <Save size={13} />保存
        </button>
      </div>
    </div>
  );
}

function TriggerTab({ scenarios, mutexRules, onCreateScenario, onUpdateScenario, onDeleteScenario, onCreateMutex, onDeleteMutex, busy, onNotify }: {
  scenarios: { id: string; name: string; description?: string; keywords: string[]; priority: string; preconditions?: string[] }[];
  mutexRules: { id: string; targetSkillId: string; reason?: string }[];
  onCreateScenario: (data: { name: string; description?: string; keywords?: string[]; priority?: string }) => Promise<unknown>;
  onUpdateScenario: (id: string, data: Record<string, unknown>) => Promise<unknown>;
  onDeleteScenario: (id: string) => void;
  onCreateMutex: (targetSkillId: string, reason?: string) => Promise<unknown>;
  onDeleteMutex: (id: string) => void;
  busy: boolean;
  onNotify: (message: string) => void;
}) {
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [keywords, setKeywords] = useState('');
  const [priority, setPriority] = useState('medium');
  const [mutexTarget, setMutexTarget] = useState('');
  const [mutexReason, setMutexReason] = useState('');

  const handleCreate = async () => {
    if (!name) return;
    await onCreateScenario({
      name,
      description: desc || undefined,
      keywords: keywords.split(',').map((k) => k.trim()).filter(Boolean),
      priority,
    });
    setName('');
    setDesc('');
    setKeywords('');
    setPriority('medium');
    setShowCreate(false);
    onNotify('场景已创建');
  };

  const handleCreateMutex = async () => {
    if (!mutexTarget) return;
    await onCreateMutex(mutexTarget, mutexReason || undefined);
    setMutexTarget('');
    setMutexReason('');
    onNotify('互斥规则已创建');
  };

  return (
    <div className="trigger-tab">
      <div className="tab-toolbar">
        <h3>触发场景 ({scenarios.length})</h3>
        <button className="button button--secondary button--small" onClick={() => setShowCreate(!showCreate)}>
          <Plus size={12} />新建场景
        </button>
      </div>

      {showCreate && (
        <div className="create-form">
          <label>名称
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="场景名称" />
          </label>
          <label>描述
            <input value={desc} onChange={(e) => setDesc(e.target.value)} />
          </label>
          <label>关键词（逗号分隔）
            <input value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder="keyword1, keyword2" />
          </label>
          <label>优先级
            <select value={priority} onChange={(e) => setPriority(e.target.value)}>
              <option value="low">低</option>
              <option value="medium">中</option>
              <option value="high">高</option>
            </select>
          </label>
          <button className="button button--primary button--small" disabled={busy || !name} onClick={handleCreate}>
            创建
          </button>
        </div>
      )}

      <div className="scenario-list">
        {scenarios.length === 0 ? (
          <p className="empty-hint">暂无触发场景</p>
        ) : scenarios.map((s) => (
          <div key={s.id} className={`scenario-card scenario-${s.priority}`}>
            <div className="scenario-header">
              <strong>{s.name}</strong>
              <span className={`badge badge--${s.priority}`}>{s.priority}</span>
              <button className="icon-button" onClick={() => onDeleteScenario(s.id)}>
                <Trash2 size={12} />
              </button>
            </div>
            {s.description && <p>{s.description}</p>}
            <div className="scenario-keywords">
              {s.keywords.map((k, i) => (
                <span key={i} className="keyword-tag">{k}</span>
              ))}
            </div>
            <label>优先级
              <select value={s.priority} onChange={(e) => onUpdateScenario(s.id, { priority: e.target.value })}>
                <option value="low">低</option>
                <option value="medium">中</option>
                <option value="high">高</option>
              </select>
            </label>
          </div>
        ))}
      </div>

      <div className="mutex-section">
        <h3>互斥规则 ({mutexRules.length})</h3>
        <div className="create-form inline">
          <input value={mutexTarget} onChange={(e) => setMutexTarget(e.target.value)} placeholder="目标 Skill ID" aria-label="目标 Skill ID" />
          <input value={mutexReason} onChange={(e) => setMutexReason(e.target.value)} placeholder="原因（可选）" aria-label="互斥原因" />
          <button className="button button--secondary button--small" disabled={busy || !mutexTarget} onClick={handleCreateMutex}>
            <Plus size={12} />添加
          </button>
        </div>
        {mutexRules.map((r) => (
          <div key={r.id} className="mutex-rule-card">
            <code>{r.targetSkillId}</code>
            {r.reason && <span>{r.reason}</span>}
            <button className="icon-button" onClick={() => onDeleteMutex(r.id)}>
              <Trash2 size={12} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function DependencyTab({ dependencies, closure, onAdd, onRemove, onLoadClosure, busy, onNotify }: {
  dependencies: { versionId: string; assetId?: string; kind?: string; status?: string; relationType?: string; required?: boolean }[];
  closure: { directDependencies: number; totalDependencies: number; hasCycle: boolean; isComplete: boolean; closureDepth: number; missing: string[] } | null;
  onAdd: (versionId: string, relationType?: string) => Promise<unknown>;
  onRemove: (versionId: string) => void;
  onLoadClosure: () => Promise<unknown>;
  busy: boolean;
  onNotify: (message: string) => void;
}) {
  const [versionId, setVersionId] = useState('');
  const [relationType, setRelationType] = useState('hard');

  const handleAdd = async () => {
    if (!versionId) return;
    await onAdd(versionId, relationType);
    setVersionId('');
    onNotify('依赖已添加');
  };

  const handleLoadClosure = async () => {
    await onLoadClosure();
    onNotify('依赖闭包检查完成');
  };

  return (
    <div className="dependency-tab">
      <h3>依赖列表 ({dependencies.length})</h3>

      <div className="add-dependency-form">
        <input value={versionId} onChange={(e) => setVersionId(e.target.value)} placeholder="version-xxx (精确版本号)" aria-label="版本 ID" />
        <select value={relationType} onChange={(e) => setRelationType(e.target.value)} aria-label="关系类型">
          <option value="hard">hard</option>
          <option value="soft">soft</option>
        </select>
        <button className="button button--primary button--small" disabled={busy || !versionId} onClick={handleAdd}>
          <Plus size={12} />添加
        </button>
      </div>

      <div className="dependency-list">
        {dependencies.length === 0 ? (
          <p className="empty-hint">暂无依赖</p>
        ) : dependencies.map((d) => (
          <div key={d.versionId} className="dependency-item">
            <code>{d.versionId}</code>
            {d.assetId && <span>asset: {d.assetId}</span>}
            <span className={`badge badge--${d.relationType}`}>{d.relationType}</span>
            {d.required && <span className="badge badge--required">required</span>}
            <button className="icon-button" onClick={() => onRemove(d.versionId)}>
              <Trash2 size={12} />
            </button>
          </div>
        ))}
      </div>

      <div className="closure-section">
        <div className="tab-toolbar">
          <h4>依赖闭包分析</h4>
          <button className="button button--secondary button--small" disabled={busy} onClick={handleLoadClosure}>
            <GitBranch size={12} />检查闭包
          </button>
        </div>

        {closure && (
          <div className="closure-panel">
            <div className="stats-grid compact">
              <div className="stat-card">
                <span className="stat-value">{closure.directDependencies}</span>
                <span className="stat-label">直接依赖</span>
              </div>
              <div className="stat-card">
                <span className="stat-value">{closure.totalDependencies}</span>
                <span className="stat-label">总依赖</span>
              </div>
              <div className="stat-card">
                <span className="stat-value">{closure.closureDepth}</span>
                <span className="stat-label">闭包深度</span>
              </div>
              <div className={`stat-card ${closure.isComplete ? 'stat-success' : 'stat-warning'}`}>
                <span className="stat-value">{closure.isComplete ? '✓' : '✗'}</span>
                <span className="stat-label">完整</span>
              </div>
            </div>
            {closure.hasCycle && (
              <div className="closure-warning">
                <AlertTriangle size={14} />
                <span>检测到依赖循环</span>
              </div>
            )}
            {closure.missing.length > 0 && (
              <div className="closure-missing">
                <strong>缺失依赖:</strong>
                {closure.missing.map((m) => (
                  <code key={m}>{m}</code>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function RegressionTab({ fixtures, onCreate, onDelete, onRun, busy, onNotify }: {
  fixtures: { id: string; name: string; description?: string; qualityThreshold: number; forbiddenStrings: string[] }[];
  onCreate: (data: { name: string; description?: string; fixedInput?: Record<string, unknown>; expectedOutput?: Record<string, unknown>; forbiddenStrings?: string[] }) => Promise<unknown>;
  onDelete: (id: string) => void;
  onRun: (fixtureId: string) => Promise<unknown>;
  busy: boolean;
  onNotify: (message: string) => void;
}) {
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [forbidden, setForbidden] = useState('');
  const [activeRun, setActiveRun] = useState<{ testRun: { status: string }; checks: { key: string; passed: boolean; message: string }[] } | null>(null);

  const handleCreate = async () => {
    if (!name) return;
    await onCreate({
      name,
      description: desc || undefined,
      forbiddenStrings: forbidden.split(',').map((s) => s.trim()).filter(Boolean),
    });
    setName('');
    setDesc('');
    setForbidden('');
    setShowCreate(false);
    onNotify('Fixture 已创建');
  };

  const handleRun = async (fixtureId: string) => {
    const result = await onRun(fixtureId);
    if (result) {
      setActiveRun(result as typeof activeRun);
      onNotify(`测试完成: ${(result as { testRun: { status: string } }).testRun.status}`);
    }
  };

  return (
    <div className="regression-tab">
      <div className="tab-toolbar">
        <h3>回归测试 ({fixtures.length})</h3>
        <button className="button button--secondary button--small" onClick={() => setShowCreate(!showCreate)}>
          <Plus size={12} />新建 Fixture
        </button>
      </div>

      {showCreate && (
        <div className="create-form">
          <label>名称
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>描述
            <input value={desc} onChange={(e) => setDesc(e.target.value)} />
          </label>
          <label>禁止字符串（逗号分隔）
            <input value={forbidden} onChange={(e) => setForbidden(e.target.value)} placeholder="error, undefined, null" />
          </label>
          <button className="button button--primary button--small" disabled={busy || !name} onClick={handleCreate}>
            创建
          </button>
        </div>
      )}

      <div className="fixture-list">
        {fixtures.length === 0 ? (
          <p className="empty-hint">暂无回归测试 Fixture</p>
        ) : fixtures.map((f) => (
          <div key={f.id} className="fixture-card">
            <div className="fixture-info">
              <strong>{f.name}</strong>
              <span>阈值: {f.qualityThreshold}</span>
              {f.forbiddenStrings.length > 0 && (
                <div className="forbidden-list">
                  {f.forbiddenStrings.map((s, i) => (
                    <span key={i} className="forbidden-tag">{s}</span>
                  ))}
                </div>
              )}
            </div>
            <div className="fixture-actions">
              <button className="button button--primary button--small" disabled={busy} onClick={() => handleRun(f.id)}>
                <Play size={12} />运行
              </button>
              <button className="button button--danger button--small" onClick={() => onDelete(f.id)}>
                <Trash2 size={12} />删除
              </button>
            </div>
          </div>
        ))}
      </div>

      {activeRun && (
        <div className="test-result-panel">
          <h4>测试结果</h4>
          <div className={`result-status ${activeRun.testRun.status === 'passed' ? 'success' : 'error'}`}>
            {activeRun.testRun.status === 'passed' ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
            <span>{activeRun.testRun.status.toUpperCase()}</span>
          </div>
          <div className="result-checks">
            {activeRun.checks.map((check, i) => (
              <div key={i} className={`check-item ${check.passed ? 'passed' : 'failed'}`}>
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

function ValidationTab({ validationResults, onValidate, busy, onNotify }: {
  validationResults: { id: string; status: string; checks: { key: string; passed: boolean; message: string; warning?: boolean }[]; statistics?: { scenarioCount: number; fixtureCount: number; mutexCount: number } }[];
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
      <h3>Skill 校验</h3>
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
          {latest.statistics && (
            <div className="validation-stats">
              <span>场景: {latest.statistics.scenarioCount}</span>
              <span>Fixture: {latest.statistics.fixtureCount}</span>
              <span>互斥: {latest.statistics.mutexCount}</span>
            </div>
          )}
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

export default SkillStudio;
