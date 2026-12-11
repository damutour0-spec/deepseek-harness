/* eslint-disable @typescript-eslint/no-explicit-any */
import { useState, useMemo, useCallback } from 'react'
import { BarChart3, Check, Code2, FileCheck2, FileText, FlaskConical, GitBranch, Lock, Network, Play, Plus, Save, ShieldCheck, Sparkles, Trash2 } from 'lucide-react'
import { post, del } from '@/api'
import { useFetch } from '@/hooks'
import { Metrics, PageHeading, StatusTag } from './PlatformCommon'
import { StudioAssetBrowser, StudioBoundary, ValidationEvidence } from './studio-shared'
import { useStudio, type TestRun } from './useStudio'

const skillInitial = () => ({
  schema: {
    description: '',
    whenToUse: '',
    skillMarkdown: '# 目标\n\n# 执行步骤\n\n# 输出约束\n',
    outputSchema: { type: 'object', properties: {} },
    displayName: '',
    owner: '',
    tags: [] as string[],
  },
  deps: [] as any[],
  acl: {},
  source: { studio: 'skill', studioValidationRequired: true },
})

type Tab = 'instructions' | 'triggers' | 'dependencies' | 'regression' | 'validation'

interface TriggerScenario {
  id: string; draft_id: string; name: string; description: string | null
  keywords: string[]; priority: string; preconditions: string[] | string
  created_at: string
}

interface DependencyClosure {
  draftId: string; directDependencies: string[]; totalDependencies: number
  resolved: Array<{ versionId: string; assetId: string; kind: string; status: string }>
  missing: string[]; transitiveClosure: string[]; topologicalOrder: string[]
  hasCycle: boolean; cycleMembers: string[]; closureDepth: number
  isComplete: boolean; checkedAt: string
}

interface RegressionFixture {
  id: string; draft_id: string; name: string; description: string | null
  fixed_input: any; expected_output: any; forbidden_strings: string[] | string
  quality_threshold: number; created_at: string
}

export default function SkillWorkspace({ onNotify }: { onNotify: (message: string) => void }) {
  const studio = useStudio('skill', skillInitial, onNotify)
  const { activeAsset, activeDraft, content, setContent } = studio

  const [tab, setTab] = useState<Tab>('instructions')
  const [version, setVersion] = useState('1.0.0')
  const [showPreview, setShowPreview] = useState(false)
  const [showCreateTrigger, setShowCreateTrigger] = useState(false)
  const [showCreateFixture, setShowCreateFixture] = useState(false)
  const [showAddDep, setShowAddDep] = useState(false)
  const [showAiGenerate, setShowAiGenerate] = useState(false)

  const dId = activeDraft?.id ?? ''
  const triggersFetch = useFetch<{ items: TriggerScenario[]; total: number }>(dId ? '/api/v1/skill-studio/drafts/' + encodeURIComponent(dId) + '/trigger-scenarios' : null)
  const closureFetch = useFetch<DependencyClosure>(dId ? '/api/v1/skill-studio/drafts/' + encodeURIComponent(dId) + '/dependency-closure' : null)
  const fixturesFetch = useFetch<{ items: RegressionFixture[]; total: number }>(dId ? '/api/v1/skill-studio/drafts/' + encodeURIComponent(dId) + '/regression-fixtures' : null)
  const mutexFetch = useFetch<{ items: any[]; total: number }>(dId ? '/api/v1/skill-studio/drafts/' + encodeURIComponent(dId) + '/mutex-rules' : null)

  const triggers = triggersFetch.data?.items ?? []
  const closure = closureFetch.data
  const fixtures = fixturesFetch.data?.items ?? []
  const mutexRules = mutexFetch.data?.items ?? []
  const tests = studio.studio.data?.tests ?? []
  const deps: any[] = content?.deps ?? []

  const refreshAll = useCallback(() => {
    studio.refresh()
    triggersFetch.reload()
    closureFetch.reload()
    fixturesFetch.reload()
    mutexFetch.reload()
  }, [studio, triggersFetch, closureFetch, fixturesFetch, mutexFetch])

  const run = studio.run

  const update = useCallback((key: string, value: unknown) => {
    setContent((c: any) => ({ ...c, schema: { ...c.schema, [key]: value } }))
  }, [setContent])

  const deleteTrigger = useCallback((scenarioId: string) => {
    return run(
      () => del('/api/v1/skill-studio/drafts/' + encodeURIComponent(dId) + '/trigger-scenarios/' + encodeURIComponent(scenarioId)),
      () => '触发场景已删除',
    ).then(() => refreshAll()).catch(() => {})
  }, [run, dId, refreshAll])

  const deleteFixture = useCallback((fixtureId: string) => {
    return run(
      () => del('/api/v1/skill-studio/drafts/' + encodeURIComponent(dId) + '/regression-fixtures/' + encodeURIComponent(fixtureId)),
      () => '回归夹具已删除',
    ).then(() => refreshAll()).catch(() => {})
  }, [run, dId, refreshAll])

  const deleteDep = useCallback((versionId: string) => {
    return run(
      () => del('/api/v1/skill-studio/drafts/' + encodeURIComponent(dId) + '/dependencies/' + encodeURIComponent(versionId)),
      () => '依赖已移除',
    ).then(() => refreshAll()).catch(() => {})
  }, [run, dId, refreshAll])

  const deleteMutex = useCallback((ruleId: string) => {
    return run(
      () => del('/api/v1/skill-studio/drafts/' + encodeURIComponent(dId) + '/mutex-rules/' + encodeURIComponent(ruleId)),
      () => '互斥规则已删除',
    ).then(() => refreshAll()).catch(() => {})
  }, [run, dId, refreshAll])

  const runRegression = useCallback((fixtureId: string) => {
    return run(
      () => post<TestRun>('/api/v1/skill-studio/drafts/' + encodeURIComponent(dId) + '/run-regression', { fixtureId }),
      (result: any) => '回归测试 ' + (result.testRun?.id ?? '') + '：' + (result.testRun?.status ?? '完成'),
    ).then(() => refreshAll()).catch(() => {})
  }, [run, dId, refreshAll])

  const validateSyntax = useCallback(() => {
    return run(
      () => post<any>('/api/v1/skill-studio/drafts/' + encodeURIComponent(dId) + '/validate-syntax', {}),
      (result: any) => '语法校验完成：' + (result.status ?? 'done'),
    ).then(() => refreshAll()).catch(() => {})
  }, [run, dId, refreshAll])

  const runAiGenerate = useCallback((objective: string, exampleInput: string, exampleOutput: string) => {
    return run(
      () => post<any>('/api/v1/skill-studio/drafts/' + encodeURIComponent(dId) + '/ai-generate', { objective, exampleInput, exampleOutput }),
      (result: any) => 'AI 生成' + (result.aiTask?.status === 'completed' ? '完成' : '已提交'),
    ).then(() => refreshAll()).catch(() => {})
  }, [run, dId, refreshAll])

  const md = content?.schema?.skillMarkdown ?? ''
  const syntaxIssues = useMemo(() => {
    const issues: string[] = []
    if (!md.includes('# 目标') && !md.includes('# Objective')) issues.push('缺少 "目标" 或 "Objective" 段落')
    if (!md.includes('# 执行步骤') && !md.includes('# Steps')) issues.push('缺少 "执行步骤" 或 "Steps" 段落')
    if (!md.includes('# 输出约束') && !md.includes('# Output')) issues.push('缺少 "输出约束" 或 "Output" 段落')
    const backtickCount = (md.match(/^```/gm) ?? []).length
    if (backtickCount % 2 !== 0) issues.push('代码块未闭合（``` 数量为奇数）')
    const stepMatches = md.match(/^### Step \d+/gm) ?? []
    if (stepMatches.length === 0 && md.length > 100) issues.push('未检测到步骤定义（### Step N:）')
    return issues
  }, [md])

  return (
    <section className="platform-page authoring-studio" data-view="skill-studio">
      <PageHeading
        workspace="资产中心"
        eyebrow="SKILL AUTHORING / FIXED REGRESSION"
        title="Skill Studio"
        description="编排指令、触发场景、精确资产依赖与固定回归；冻结前必须通过专项校验和夹具回归。"
        action="新建 Skill 草稿"
        onAction={() => void studio.createDraft()}
      />
      <Metrics items={[
        { label: 'Skill 资产', value: String(studio.assets.length), note: '治理目录真实记录' },
        { label: '当前 Draft', value: activeDraft ? 'rev.' + activeDraft.revision : '—', note: activeDraft?.id ?? '未选择' },
        { label: '触发场景', value: String(triggers.length), note: '持久化记录' },
        { label: '依赖闭包', value: closure ? String(closure.totalDependencies) : '—', note: closure?.hasCycle ? '有环' : closure?.isComplete ? '完整' : '未检查' },
      ]} />

      <div className="studio-workspace">
        <StudioAssetBrowser
          kind="Skill"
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
              <span className="eyebrow">SKILL.md / {activeDraft?.id ?? 'NO DRAFT'}</span>
              <h2>{activeAsset?.name ?? '选择或创建 Skill'}</h2>
              <code>{activeAsset?.id ?? '—'} · revision {activeDraft?.revision ?? '—'}</code>
            </div>
            <StatusTag value={tests[0]?.status ?? '尚未回归'} />
          </div>

          <div className="studio-tabs">
            <button className={tab === 'instructions' ? 'is-active' : ''} onClick={() => setTab('instructions')}><FileText size={13} />指令正文</button>
            <button className={tab === 'triggers' ? 'is-active' : ''} onClick={() => setTab('triggers')}><Network size={13} />触发场景</button>
            <button className={tab === 'dependencies' ? 'is-active' : ''} onClick={() => setTab('dependencies')}><GitBranch size={13} />依赖闭包</button>
            <button className={tab === 'regression' ? 'is-active' : ''} onClick={() => setTab('regression')}><FlaskConical size={13} />固定回归</button>
            <button className={tab === 'validation' ? 'is-active' : ''} onClick={() => setTab('validation')}><ShieldCheck size={13} />校验证据</button>
          </div>

          {!activeDraft || !content ? (
            <div className="studio-test-empty"><FileText size={26} /><p>选择真实 AssetDraft，或新建 Skill 草稿。</p></div>
          ) : (
            <>
              {tab === 'instructions' && (
                <InstructionsTab
                  content={content}
                  update={update}
                  md={md}
                  showPreview={showPreview}
                  onTogglePreview={() => setShowPreview(!showPreview)}
                  syntaxIssues={syntaxIssues}
                  onAiGenerate={() => setShowAiGenerate(true)}
                  onValidateSyntax={validateSyntax}
                  busy={studio.busy}
                />
              )}

              {tab === 'triggers' && (
                <TriggersTab
                  triggers={triggers}
                  loading={triggersFetch.loading}
                  onReload={() => triggersFetch.reload()}
                  onCreate={() => setShowCreateTrigger(true)}
                  onDelete={deleteTrigger}
                  busy={studio.busy}
                />
              )}

              {tab === 'dependencies' && (
                <DependenciesTab
                  deps={deps}
                  closure={closure ?? null}
                  loading={closureFetch.loading}
                  onReload={() => closureFetch.reload()}
                  onAddDep={() => setShowAddDep(true)}
                  onDeleteDep={deleteDep}
                  mutexRules={mutexRules}
                  onDeleteMutex={deleteMutex}
                  busy={studio.busy}
                  dId={dId}
                  run={run}
                  refreshAll={refreshAll}
                />
              )}

              {tab === 'regression' && (
                <RegressionTab
                  fixtures={fixtures}
                  tests={tests}
                  loading={fixturesFetch.loading}
                  onReload={() => fixturesFetch.reload()}
                  onCreate={() => setShowCreateFixture(true)}
                  onDelete={deleteFixture}
                  onRun={runRegression}
                  busy={studio.busy}
                />
              )}

              {tab === 'validation' && (
                <ValidationTab
                  validations={studio.studio.data?.validations ?? []}
                  dId={dId}
                  run={run}
                  refreshAll={refreshAll}
                  busy={studio.busy}
                />
              )}
            </>
          )}

          <div className="studio-validation-footer">
            <span>草稿修改后必须重新校验；冻结版本还需统一技术评估与发布。</span>
            <div className="studio-action-cluster">
              <button className="button button--secondary button--small" disabled={studio.busy || !activeDraft} onClick={() => void studio.saveDraft().catch(() => {})}><Save size={12} />保存</button>
              <button className="button button--secondary button--small" disabled={studio.busy || !activeDraft} onClick={() => void studio.validate().then(() => refreshAll()).catch(() => {})}><ShieldCheck size={12} />联合校验</button>
              <input aria-label="Skill 冻结版本号" value={version} onChange={(e) => setVersion(e.target.value)} />
              <button className="button button--primary button--small" disabled={studio.busy || !activeDraft} onClick={() => void studio.freeze(version).catch(() => {})}><FileCheck2 size={12} />冻结</button>
            </div>
          </div>
        </div>

        <StudioBoundary>
          Skill 固定回归只执行确定性检查。没有真实模型运行与人工业务评分时，不展示"质量提升""业务通过"或虚构用例数量。
        </StudioBoundary>
      </div>

      {showCreateTrigger && (
        <CreateTriggerModal
          dId={dId}
          onClose={() => setShowCreateTrigger(false)}
          onCreated={() => { setShowCreateTrigger(false); refreshAll() }}
          run={run}
        />
      )}
      {showCreateFixture && (
        <CreateFixtureModal
          dId={dId}
          onClose={() => setShowCreateFixture(false)}
          onCreated={() => { setShowCreateFixture(false); refreshAll() }}
          run={run}
        />
      )}
      {showAddDep && (
        <AddDependencyModal
          dId={dId}
          onClose={() => setShowAddDep(false)}
          onAdded={() => { setShowAddDep(false); refreshAll() }}
          run={run}
        />
      )}
      {showAiGenerate && (
        <AiGenerateModal
          onClose={() => setShowAiGenerate(false)}
          onGenerate={(obj, inp, out) => { setShowAiGenerate(false); runAiGenerate(obj, inp, out) }}
        />
      )}
    </section>
  )
}

// ==================== Instructions Tab ====================

function InstructionsTab({ content, update, md, showPreview, onTogglePreview, syntaxIssues, onAiGenerate, onValidateSyntax, busy }: {
  content: any; update: (key: string, value: unknown) => void; md: string
  showPreview: boolean; onTogglePreview: () => void; syntaxIssues: string[]
  onAiGenerate: () => void; onValidateSyntax: () => void; busy: boolean
}) {
  // 防御：content.schema 可能缺失（历史/空 Skill），避免白屏
  const schema = (content && typeof content === 'object' ? content.schema : null) ?? {}
  return (
    <>
      <div className="studio-form-workbench studio-form-workbench--compact">
        <label>description<input aria-label="Skill description" value={schema.description ?? ''} onChange={(e) => update('description', e.target.value)} /></label>
        <label>whenToUse<input aria-label="Skill whenToUse" value={schema.whenToUse ?? ''} onChange={(e) => update('whenToUse', e.target.value)} /></label>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
          <label>displayName<input value={schema.displayName ?? ''} onChange={(e) => update('displayName', e.target.value)} /></label>
          <label>owner<input value={schema.owner ?? ''} onChange={(e) => update('owner', e.target.value)} /></label>
        </div>
      </div>

      <div style={{ display: 'flex', gap: '8px', padding: '8px 14px', alignItems: 'center', borderBottom: '1px solid var(--line)' }}>
        <button className="button button--secondary button--small" onClick={onTogglePreview}>
          <Code2 size={12} />{showPreview ? '隐藏预览' : '显示预览'}
        </button>
        <button className="button button--secondary button--small" onClick={onValidateSyntax} disabled={busy}>
          <ShieldCheck size={12} />语法校验
        </button>
        <button className="button button--text button--small" onClick={onAiGenerate} disabled={busy}>
          <Sparkles size={12} />AI 生成
        </button>
        {syntaxIssues.length > 0 && (
          <span style={{ fontSize: '9px', color: '#b4443c', marginLeft: 'auto' }}>
            {syntaxIssues.length} 个语法问题
          </span>
        )}
      </div>

      {syntaxIssues.length > 0 && (
        <div style={{ padding: '6px 14px', background: '#fef3f2', borderBottom: '1px solid #f5c6c2' }}>
          {syntaxIssues.map((issue, i) => (
            <div key={i} style={{ fontSize: '9px', color: '#b4443c', lineHeight: '1.6' }}>• {issue}</div>
          ))}
        </div>
      )}

      <div className="studio-code-editor skill-editor" style={{ gridTemplateColumns: showPreview ? '38px minmax(0, 1fr) minmax(0, 1fr)' : '38px minmax(0, 1fr)' }}>
        <div className="code-editor-top" style={{ gridColumn: '1/-1' }}>
          <span>SKILL.md</span>
          <code>{md.length} 字符</code>
        </div>
        <div style={{ display: 'contents' }}>
          <pre>{md.split('\n').map((_, i) => String(i + 1).padStart(3, '0')).join('\n')}</pre>
          <textarea
            aria-label="Skill 指令编辑器"
            value={md}
            onChange={(e) => update('skillMarkdown', e.target.value)}
            spellCheck={false}
            style={{ borderRight: showPreview ? '1px solid #303542' : undefined }}
          />
        </div>
        {showPreview && (
          <div style={{ padding: '14px', overflow: 'auto', background: '#fff', color: '#1a1f2b', fontSize: '11px', lineHeight: '1.7' }}>
            <MarkdownPreview source={md} />
          </div>
        )}
      </div>
    </>
  )
}

function MarkdownPreview({ source }: { source: string }) {
  const html = useMemo(() => {
    let text = source
    text = text.replace(/^### (.+)$/gm, '<h4>$1</h4>')
    text = text.replace(/^## (.+)$/gm, '<h3>$1</h3>')
    text = text.replace(/^# (.+)$/gm, '<h2>$1</h2>')
    text = text.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    text = text.replace(/`([^`]+)`/g, '<code style="background:#f0f2f1;padding:1px 4px;border-radius:2px;font-size:10px">$1</code>')
    text = text.replace(/^- (.+)$/gm, '<li>$1</li>')
    text = text.replace(/^(\d+)\. (.+)$/gm, '<li>$2</li>')
    text = text.replace(/\n\n/g, '</p><p>')
    return '<p>' + text + '</p>'
  }, [source])
  return <div dangerouslySetInnerHTML={{ __html: html }} />
}

// ==================== Triggers Tab ====================

function TriggersTab({ triggers, loading, onReload, onCreate, onDelete, busy }: {
  triggers: TriggerScenario[]; loading: boolean; onReload: () => void
  onCreate: () => void; onDelete: (id: string) => void; busy: boolean
}) {
  return (
    <div style={{ padding: '14px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '14px' }}>触发场景</h2>
          <p style={{ margin: '4px 0 0', fontSize: '10px', color: 'var(--muted)' }}>定义 Skill 何时被激活，包括关键词、优先级和前置条件。</p>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button className="button button--text button--small" onClick={onReload}><Network size={11} />刷新</button>
          <button className="button button--primary button--small" onClick={onCreate} disabled={busy}><Plus size={11} />新建场景</button>
        </div>
      </div>

      {loading && triggers.length === 0 ? (
        <div className="studio-test-empty"><Network size={26} /><p>加载触发场景...</p></div>
      ) : triggers.length === 0 ? (
        <div className="studio-test-empty"><Network size={26} /><p>暂无触发场景，点击上方按钮创建。</p></div>
      ) : (
        <div style={{ display: 'grid', gap: '8px' }}>
          {triggers.map((t) => {
            const keywords = Array.isArray(t.keywords) ? t.keywords : []
            const preconds = typeof t.preconditions === 'string' ? (() => { try { return JSON.parse(t.preconditions as string) } catch { return [] } })() : (t.preconditions ?? [])
            return (
              <div key={t.id} style={{ padding: '12px', border: '1px solid var(--line)', display: 'grid', gridTemplateColumns: '1fr auto', gap: '8px' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                    <strong style={{ fontSize: '11px' }}>{t.name}</strong>
                    <StatusTag value={t.priority ?? 'medium'} />
                  </div>
                  {t.description && <p style={{ margin: '0 0 6px', fontSize: '10px', color: 'var(--muted)' }}>{t.description}</p>}
                  {keywords.length > 0 && (
                    <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', marginBottom: '4px' }}>
                      {keywords.map((k: string, i: number) => <code key={i} style={{ fontSize: '8px', padding: '2px 5px', background: '#f0f2f1', borderRadius: '2px' }}>{k}</code>)}
                    </div>
                  )}
                  {Array.isArray(preconds) && preconds.length > 0 && (
                    <div style={{ fontSize: '9px', color: 'var(--subtle)' }}>前置: {preconds.join(', ')}</div>
                  )}
                </div>
                <button className="icon-button" aria-label={'删除场景 ' + t.name} onClick={() => onDelete(t.id)} disabled={busy}><Trash2 size={13} /></button>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

// ==================== Dependencies Tab ====================

function DependenciesTab({ deps, closure, loading, onReload, onAddDep, onDeleteDep, mutexRules, onDeleteMutex, busy, dId, run, refreshAll }: {
  deps: any[]; closure: DependencyClosure | null; loading: boolean; onReload: () => void
  onAddDep: () => void; onDeleteDep: (versionId: string) => void
  mutexRules: any[]; onDeleteMutex: (ruleId: string) => void
  busy: boolean; dId: string; run: any; refreshAll: () => void
}) {
  const [newMutexSkill, setNewMutexSkill] = useState('')
  const [newMutexReason, setNewMutexReason] = useState('')

  const addMutex = () => {
    if (!newMutexSkill.trim()) return
    run(
      () => post('/api/v1/skill-studio/drafts/' + encodeURIComponent(dId) + '/mutex-rules', { targetSkillId: newMutexSkill.trim(), reason: newMutexReason.trim() || undefined }),
      () => '互斥规则已添加',
    ).then(() => { setNewMutexSkill(''); setNewMutexReason(''); refreshAll() }).catch(() => {})
  }

  return (
    <div style={{ padding: '14px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '14px' }}>依赖闭包</h2>
          <p style={{ margin: '4px 0 0', fontSize: '10px', color: 'var(--muted)' }}>精确 AssetVersion 依赖，禁止 latest / stable。</p>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button className="button button--text button--small" onClick={onReload}><Network size={11} />刷新闭包</button>
          <button className="button button--secondary button--small" onClick={onAddDep} disabled={busy}><Plus size={11} />添加依赖</button>
        </div>
      </div>

      <section style={{ marginBottom: '16px' }}>
        <h3 style={{ fontSize: '11px', margin: '0 0 8px', display: 'flex', alignItems: 'center', gap: '6px' }}><GitBranch size={13} />直接依赖 ({deps.length})</h3>
        {deps.length === 0 ? (
          <p style={{ fontSize: '10px', color: 'var(--muted)' }}>暂无依赖。</p>
        ) : (
          <div style={{ display: 'grid', gap: '6px' }}>
            {deps.map((d: any) => {
              const vid = typeof d === 'string' ? d : d.versionId
              return (
                <div key={vid} className="registration-check">
                  <code style={{ fontSize: '9px' }}>{vid}</code>
                  <span>{typeof d === 'string' ? 'uses' : (d.relationType ?? 'uses')}{d.required === false ? ' (optional)' : ''}</span>
                  <button className="icon-button" aria-label={'移除 ' + vid} onClick={() => onDeleteDep(vid)} disabled={busy}><Trash2 size={11} /></button>
                </div>
              )
            })}
          </div>
        )}
      </section>

      <section style={{ marginBottom: '16px' }}>
        <h3 style={{ fontSize: '11px', margin: '0 0 8px', display: 'flex', alignItems: 'center', gap: '6px' }}><BarChart3 size={13} />闭包分析</h3>
        {loading ? (
          <p style={{ fontSize: '10px', color: 'var(--muted)' }}>加载中...</p>
        ) : closure ? (
          <div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px', marginBottom: '10px' }}>
              <StatCard label="直接依赖" value={closure.directDependencies.length} />
              <StatCard label="总依赖" value={closure.totalDependencies} />
              <StatCard label="闭包深度" value={closure.closureDepth} />
              <StatCard label="已解析" value={closure.resolved.length} />
            </div>

            {closure.missing.length > 0 && (
              <div style={{ padding: '8px 10px', background: '#fef3f2', border: '1px solid #f5c6c2', marginBottom: '8px', fontSize: '10px', color: '#b4443c' }}>
                <strong>缺失依赖:</strong> {closure.missing.join(', ')}
              </div>
            )}

            {closure.hasCycle ? (
              <div style={{ padding: '8px 10px', background: '#fef3f2', border: '1px solid #f5c6c2', marginBottom: '8px', fontSize: '10px', color: '#b4443c' }}>
                <strong>检测到循环依赖!</strong> 成员: {closure.cycleMembers.join(', ')}
              </div>
            ) : (
              <div style={{ padding: '8px 10px', background: '#eaf4ef', border: '1px solid #b5dcc9', marginBottom: '8px', fontSize: '10px', color: '#216c52' }}>
                <Check size={12} style={{ verticalAlign: 'middle', marginRight: '4px' }} />无循环依赖
              </div>
            )}

            {closure.topologicalOrder.length > 0 && (
              <details style={{ fontSize: '10px' }}>
                <summary style={{ cursor: 'pointer', color: 'var(--muted)', marginBottom: '4px' }}>拓扑排序顺序 ({closure.topologicalOrder.length})</summary>
                <div style={{ padding: '6px 10px', background: '#f7f8f7', border: '1px solid var(--line)', fontFamily: 'var(--mono)', fontSize: '9px', lineHeight: '1.8' }}>
                  {closure.topologicalOrder.map((id, i) => (
                    <div key={id}>{String(i + 1).padStart(2, '0')}. {id}</div>
                  ))}
                </div>
              </details>
            )}

            <div style={{ marginTop: '8px', fontSize: '9px', color: 'var(--subtle)' }}>
              检查时间: {closure.checkedAt}
            </div>
          </div>
        ) : (
          <p style={{ fontSize: '10px', color: 'var(--muted)' }}>无法加载闭包数据。</p>
        )}
      </section>

      <section>
        <h3 style={{ fontSize: '11px', margin: '0 0 8px', display: 'flex', alignItems: 'center', gap: '6px' }}><Lock size={13} />互斥规则 ({mutexRules.length})</h3>
        {mutexRules.map((r: any) => (
          <div key={r.id} className="registration-check">
            <code style={{ fontSize: '9px' }}>{r.target_skill_id}</code>
            <span>{r.reason ?? '无原因'}</span>
            <button className="icon-button" aria-label={'删除互斥 ' + r.target_skill_id} onClick={() => onDeleteMutex(r.id)} disabled={busy}><Trash2 size={11} /></button>
          </div>
        ))}
        <div style={{ display: 'flex', gap: '6px', marginTop: '8px', alignItems: 'center' }}>
          <input placeholder="互斥 Skill ID" value={newMutexSkill} onChange={(e) => setNewMutexSkill(e.target.value)} style={{ flex: 1, height: '28px', fontSize: '10px', padding: '0 6px', border: '1px solid var(--line)' }} />
          <input placeholder="原因 (可选)" value={newMutexReason} onChange={(e) => setNewMutexReason(e.target.value)} style={{ flex: 1, height: '28px', fontSize: '10px', padding: '0 6px', border: '1px solid var(--line)' }} />
          <button className="button button--secondary button--small" onClick={addMutex} disabled={busy || !newMutexSkill.trim()}><Plus size={10} />添加</button>
        </div>
      </section>
    </div>
  )
}

// ==================== Regression Tab ====================

function RegressionTab({ fixtures, tests, loading, onReload, onCreate, onDelete, onRun, busy }: {
  fixtures: RegressionFixture[]; tests: TestRun[]; loading: boolean; onReload: () => void
  onCreate: () => void; onDelete: (id: string) => void; onRun: (id: string) => void; busy: boolean
}) {
  return (
    <div style={{ padding: '14px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '14px' }}>固定回归</h2>
          <p style={{ margin: '4px 0 0', fontSize: '10px', color: 'var(--muted)' }}>验证草稿契约、固定输出 Schema 和禁止内容；不调用模型。</p>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button className="button button--text button--small" onClick={onReload}><Network size={11} />刷新</button>
          <button className="button button--primary button--small" onClick={onCreate} disabled={busy}><Plus size={11} />新建夹具</button>
        </div>
      </div>

      {loading && fixtures.length === 0 ? (
        <div className="studio-test-empty"><FlaskConical size={26} /><p>加载回归夹具...</p></div>
      ) : fixtures.length === 0 ? (
        <div className="studio-test-empty"><FlaskConical size={26} /><p>暂无回归夹具，点击上方按钮创建。</p></div>
      ) : (
        <div style={{ display: 'grid', gap: '8px', marginBottom: '16px' }}>
          {fixtures.map((f) => {
            const forbidden = typeof f.forbidden_strings === 'string' ? (() => { try { return JSON.parse(f.forbidden_strings as string) } catch { return [] } })() : (f.forbidden_strings ?? [])
            return (
              <div key={f.id} style={{ padding: '12px', border: '1px solid var(--line)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                  <div>
                    <strong style={{ fontSize: '11px' }}>{f.name}</strong>
                    {f.description && <span style={{ fontSize: '9px', color: 'var(--muted)', marginLeft: '8px' }}>{f.description}</span>}
                  </div>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <button className="button button--primary button--small" onClick={() => onRun(f.id)} disabled={busy}><Play size={11} />运行</button>
                    <button className="icon-button" aria-label={'删除夹具 ' + f.name} onClick={() => onDelete(f.id)} disabled={busy}><Trash2 size={11} /></button>
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', fontSize: '9px' }}>
                  <div>
                    <span style={{ color: 'var(--subtle)' }}>质量阈值: </span>
                    <strong>{f.quality_threshold ?? 80}</strong>
                  </div>
                  <div>
                    <span style={{ color: 'var(--subtle)' }}>禁止内容: </span>
                    <span>{Array.isArray(forbidden) ? forbidden.length : 0} 项</span>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      <section>
        <h3 style={{ fontSize: '11px', margin: '0 0 8px' }}>最近测试结果</h3>
        {tests.length === 0 ? (
          <p style={{ fontSize: '10px', color: 'var(--muted)' }}>暂无测试记录。</p>
        ) : (
          <ValidationEvidence runs={tests.slice(0, 3).map((t) => ({ ...t, content_digest: '', created_at: t.created_at })) as any} />
        )}
      </section>
    </div>
  )
}

// ==================== Validation Tab ====================

function ValidationTab({ validations, dId, run, refreshAll, busy }: {
  validations: any[]; dId: string; run: any; refreshAll: () => void; busy: boolean
}) {
  const runFullValidation = () => {
    return run(
      () => post<any>('/api/v1/skill-studio/drafts/' + encodeURIComponent(dId) + '/validate', {}),
      (result: any) => '校验完成：' + (result.status ?? 'done'),
    ).then(() => refreshAll()).catch(() => {})
  }

  return (
    <div style={{ padding: '14px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '14px' }}>校验证据</h2>
          <p style={{ margin: '4px 0 0', fontSize: '10px', color: 'var(--muted)' }}>运行专项校验，检查 SKILL.md 语法、触发场景、回归夹具和依赖完整性。</p>
        </div>
        <button className="button button--primary button--small" onClick={runFullValidation} disabled={busy}><ShieldCheck size={12} />运行校验</button>
      </div>
      <ValidationEvidence runs={validations} />
    </div>
  )
}

// ==================== Shared ====================

function StatCard({ label, value }: { label: string; value: number }) {
  return (
    <div style={{ padding: '10px', border: '1px solid var(--line)', textAlign: 'center' }}>
      <span style={{ fontSize: '8px', color: 'var(--muted)', display: 'block' }}>{label}</span>
      <strong style={{ fontSize: '18px', display: 'block', marginTop: '2px' }}>{value}</strong>
    </div>
  )
}

function ModalBackdrop({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="registration-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="registration-modal" onClick={(e) => e.stopPropagation()}>
        {children}
      </div>
    </div>
  )
}

// ==================== Modals ====================

function CreateTriggerModal({ dId, onClose, onCreated, run }: { dId: string; onClose: () => void; onCreated: () => void; run: any }) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [keywords, setKeywords] = useState('')
  const [priority, setPriority] = useState('medium')
  const [preconditions, setPreconditions] = useState('')
  const [error, setError] = useState('')

  const submit = () => {
    if (!name.trim()) { setError('名称必填'); return }
    run(
      () => post('/api/v1/skill-studio/drafts/' + encodeURIComponent(dId) + '/trigger-scenarios', {
        name: name.trim(), description: description.trim() || undefined,
        keywords: keywords.split(',').map((k) => k.trim()).filter(Boolean),
        priority, preconditions: preconditions.split(',').map((p) => p.trim()).filter(Boolean),
      }),
      () => '触发场景 ' + name + ' 已创建',
    ).then(() => onCreated()).catch((e: Error) => setError(e.message))
  }

  return (
    <ModalBackdrop onClose={onClose}>
      <div className="registration-header"><h2>新建触发场景</h2></div>
      <div className="registration-section">
        <div className="registration-form-grid" style={{ display: 'grid', gap: '10px' }}>
          <label>名称<input value={name} onChange={(e) => setName(e.target.value)} placeholder="用户请求代码审查" /></label>
          <label>描述<textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
          <label>关键词 (逗号分隔)<input value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder="review, code, 审查" /></label>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <label>优先级
              <select value={priority} onChange={(e) => setPriority(e.target.value)}>
                <option value="low">low</option>
                <option value="medium">medium</option>
                <option value="high">high</option>
              </select>
            </label>
            <label>前置条件 (逗号分隔)<input value={preconditions} onChange={(e) => setPreconditions(e.target.value)} placeholder="hasCodeContext" /></label>
          </div>
        </div>
        {error && <p className="field-error" style={{ marginTop: '10px' }}>{error}</p>}
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '12px 24px', gap: '8px', borderTop: '1px solid var(--line)' }}>
        <button className="button button--secondary button--small" onClick={onClose}>取消</button>
        <button className="button button--primary button--small" onClick={submit}>创建</button>
      </div>
    </ModalBackdrop>
  )
}

function CreateFixtureModal({ dId, onClose, onCreated, run }: { dId: string; onClose: () => void; onCreated: () => void; run: any }) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [fixedInput, setFixedInput] = useState('{}')
  const [expectedOutput, setExpectedOutput] = useState('{"findings":[]}')
  const [forbidden, setForbidden] = useState('')
  const [threshold, setThreshold] = useState(80)
  const [error, setError] = useState('')

  const submit = () => {
    if (!name.trim()) { setError('名称必填'); return }
    let parsedInput: any, parsedOutput: any
    try { parsedInput = JSON.parse(fixedInput) } catch { setError('fixedInput 不是合法 JSON'); return }
    try { parsedOutput = JSON.parse(expectedOutput) } catch { setError('expectedOutput 不是合法 JSON'); return }
    run(
      () => post('/api/v1/skill-studio/drafts/' + encodeURIComponent(dId) + '/regression-fixtures', {
        name: name.trim(), description: description.trim() || undefined,
        fixedInput: parsedInput, expectedOutput: parsedOutput,
        forbiddenStrings: forbidden.split('\n').map((s) => s.trim()).filter(Boolean),
        qualityThreshold: threshold,
      }),
      () => '回归夹具 ' + name + ' 已创建',
    ).then(() => onCreated()).catch((e: Error) => setError(e.message))
  }

  return (
    <ModalBackdrop onClose={onClose}>
      <div className="registration-header"><h2>新建回归夹具</h2></div>
      <div className="registration-section">
        <div className="registration-form-grid" style={{ display: 'grid', gap: '10px' }}>
          <label>名称<input value={name} onChange={(e) => setName(e.target.value)} placeholder="空输入回归" /></label>
          <label>描述<textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
          <label>fixedInput (JSON)<textarea rows={3} value={fixedInput} onChange={(e) => setFixedInput(e.target.value)} style={{ fontFamily: 'var(--mono)', fontSize: '10px' }} /></label>
          <label>expectedOutput (JSON)<textarea rows={3} value={expectedOutput} onChange={(e) => setExpectedOutput(e.target.value)} style={{ fontFamily: 'var(--mono)', fontSize: '10px' }} /></label>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <label>禁止内容 (每行一项)<textarea rows={3} value={forbidden} onChange={(e) => setForbidden(e.target.value)} /></label>
            <label>质量阈值<input type="number" min={0} max={100} value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} /></label>
          </div>
        </div>
        {error && <p className="field-error" style={{ marginTop: '10px' }}>{error}</p>}
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '12px 24px', gap: '8px', borderTop: '1px solid var(--line)' }}>
        <button className="button button--secondary button--small" onClick={onClose}>取消</button>
        <button className="button button--primary button--small" onClick={submit}>创建</button>
      </div>
    </ModalBackdrop>
  )
}

function AddDependencyModal({ dId, onClose, onAdded, run }: { dId: string; onClose: () => void; onAdded: () => void; run: any }) {
  const [versionId, setVersionId] = useState('')
  const [relationType, setRelationType] = useState('uses')
  const [required, setRequired] = useState(true)
  const [error, setError] = useState('')

  const submit = () => {
    if (!versionId.trim()) { setError('versionId 必填'); return }
    if (!versionId.includes('@') || /@(latest|stable)$/i.test(versionId)) {
      setError('必须使用精确 AssetVersion ID（包含 @，不能以 latest/stable 结尾）'); return
    }
    run(
      () => post('/api/v1/skill-studio/drafts/' + encodeURIComponent(dId) + '/dependencies', { versionId: versionId.trim(), relationType, required }),
      () => '依赖已添加',
    ).then(() => onAdded()).catch((e: Error) => setError(e.message))
  }

  return (
    <ModalBackdrop onClose={onClose}>
      <div className="registration-header"><h2>添加依赖</h2></div>
      <div className="registration-section">
        <div className="registration-form-grid" style={{ display: 'grid', gap: '10px' }}>
          <label>AssetVersion ID<input value={versionId} onChange={(e) => setVersionId(e.target.value)} placeholder="asset.kind.name@1.0.0" /></label>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <label>关系类型
              <select value={relationType} onChange={(e) => setRelationType(e.target.value)}>
                <option value="uses">uses</option>
                <option value="extends">extends</option>
                <option value="requires">requires</option>
              </select>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: '6px', paddingTop: '18px' }}>
              <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} /> 必需
            </label>
          </div>
        </div>
        {error && <p className="field-error" style={{ marginTop: '10px' }}>{error}</p>}
        <div className="skill-contract-note" style={{ display: 'flex', gap: '8px', marginTop: '12px', padding: '10px', background: '#f7f8f7', border: '1px solid var(--line)' }}>
          <ShieldCheck size={14} style={{ color: 'var(--accent)', flexShrink: 0, marginTop: '2px' }} />
          <div>
            <strong style={{ fontSize: '10px' }}>禁止 latest / stable</strong>
            <p style={{ margin: '2px 0 0', fontSize: '9px', color: 'var(--muted)' }}>冻结时服务端再次检查依赖存在、租户边界和循环。</p>
          </div>
        </div>
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '12px 24px', gap: '8px', borderTop: '1px solid var(--line)' }}>
        <button className="button button--secondary button--small" onClick={onClose}>取消</button>
        <button className="button button--primary button--small" onClick={submit}>添加</button>
      </div>
    </ModalBackdrop>
  )
}

function AiGenerateModal({ onClose, onGenerate }: { onClose: () => void; onGenerate: (objective: string, exampleInput: string, exampleOutput: string) => void }) {
  const [objective, setObjective] = useState('')
  const [exampleInput, setExampleInput] = useState('')
  const [exampleOutput, setExampleOutput] = useState('')

  return (
    <ModalBackdrop onClose={onClose}>
      <div className="registration-header">
        <h2>AI 生成 SKILL.md</h2>
        <p style={{ margin: '4px 0 0', fontSize: '10px', color: 'var(--muted)' }}>提供目标和示例，AI 将生成 Skill 指令草稿。</p>
      </div>
      <div className="registration-section">
        <div className="registration-form-grid" style={{ display: 'grid', gap: '10px' }}>
          <label>目标描述<textarea rows={3} value={objective} onChange={(e) => setObjective(e.target.value)} placeholder="分析代码变更并生成审查意见" /></label>
          <label>示例输入<textarea rows={3} value={exampleInput} onChange={(e) => setExampleInput(e.target.value)} placeholder='{"diff": "..."}' style={{ fontFamily: 'var(--mono)', fontSize: '10px' }} /></label>
          <label>示例输出<textarea rows={3} value={exampleOutput} onChange={(e) => setExampleOutput(e.target.value)} placeholder='{"findings": [...]}' style={{ fontFamily: 'var(--mono)', fontSize: '10px' }} /></label>
        </div>
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '12px 24px', gap: '8px', borderTop: '1px solid var(--line)' }}>
        <button className="button button--secondary button--small" onClick={onClose}>取消</button>
        <button className="button button--primary button--small" onClick={() => onGenerate(objective, exampleInput, exampleOutput)} disabled={!objective.trim()}>
          <Sparkles size={12} />生成
        </button>
      </div>
    </ModalBackdrop>
  )
}
