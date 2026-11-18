/**
 * Tool Studio platform page - integrates the full ToolStudio editor
 * with the shared useStudio asset/draft management.
 */
import { useState, useEffect, useCallback } from 'react';
import {
  Code2, Braces, Link2, FlaskConical, ShieldCheck,
  Save, Play, Plus, Trash2, CheckCircle2, XCircle,
  Wrench, Sparkles, FileCheck2,
} from 'lucide-react';
import { Metrics, PageHeading, StatusTag } from './PlatformCommon';
import { StudioAssetBrowser, StudioBoundary, ValidationEvidence } from './studio-shared';
import { useStudio, type TestRun as StudioTestRun } from './useStudio';
import { toolApi } from '../studios/tool/toolApi';
import type { JsonSchema, ConnectorBinding, TestFixture, TestRun, AvailableConnector } from '../studios/tool/types';

type Props = { onNotify: (message: string) => void };
type Tab = 'contract' | 'schema' | 'bindings' | 'fixtures' | 'validation';

const toolInitial = (assetId: string) => ({
  schema: {
    runtimeToolName: assetId.split('.').at(-1)?.replace(/[^a-z0-9_-]/g, '-') ?? 'read',
    description: '',
    displayName: '',
    owner: '',
    tags: [],
    runtimeConfig: { riskLevel: 'read-only' as const, timeoutMs: 10000, retryCount: 0, concurrencyLimit: 10 },
    sideEffects: { modifiesFileSystem: false, callsExternalAPI: false, writesToDatabase: false, sendsMessages: false, other: [] as string[] },
    inputSchema: { type: 'object' as const, properties: {} },
    outputSchema: { type: 'object' as const, properties: {} },
    dependencies: [],
  },
  deps: [],
  acl: {},
  source: { studio: 'tool', studioValidationRequired: true },
});

export function ToolStudio({ onNotify }: Props) {
  const studio = useStudio('tool', toolInitial, onNotify);
  const { activeAsset, activeDraft, content, setContent } = studio;
  const [tab, setTab] = useState<Tab>('contract');
  const [version, setVersion] = useState('1.0.0');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const contract = content?.schema ?? {};
  const draftId = activeDraft?.id ?? null;

  const update = useCallback((key: string, value: unknown) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    setContent((current: any) => ({ ...current, schema: { ...current.schema, [key]: value } }));
  }, [setContent]);

  const saveContract = useCallback(async () => {
    if (!draftId) return;
    setBusy(true);
    try {
      await studio.saveDraft();
      onNotify('草稿已保存');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [draftId, studio, onNotify]);

  const runValidation = useCallback(async () => {
    if (!draftId) return;
    setBusy(true);
    try {
      await studio.validate();
      onNotify('校验完成');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [draftId, studio, onNotify]);

  const validations = studio.studio.data?.validations ?? [];
  const tests = studio.studio.data?.tests ?? [];

  return (
    <section className="platform-page authoring-studio" data-view="tool-studio">
      <PageHeading
        workspace="资产中心"
        eyebrow="TOOL AUTHORING / REAL CONTRACTS"
        title="Tool Studio"
        description="编辑 DSH 运行身份、输入输出契约与固定测试夹具；生产连接测试必须另有真实回执。"
        action="新建 Tool 草稿"
        onAction={() => void studio.createDraft()}
      />
      <Metrics items={[
        { label: 'Tool 资产', value: String(studio.assets.length), note: '治理目录真实记录' },
        { label: '当前 Draft', value: activeDraft ? `rev.${activeDraft.revision}` : '—', note: activeDraft?.id ?? '未选择' },
        { label: '专项校验', value: String(validations.length), note: '持久化运行记录' },
        { label: '固定夹具', value: String(tests.length), note: '不等于生产连接测试' },
      ]} />
      <div className="studio-workspace">
        <StudioAssetBrowser
          kind="Tool"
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
              <span className="eyebrow">AUTHORING / {activeDraft?.id ?? 'NO DRAFT'}</span>
              <h2>{activeAsset?.name ?? '选择或创建 Tool'}</h2>
              <code>{activeAsset?.id ?? '—'} · revision {activeDraft?.revision ?? '—'}</code>
            </div>
            <StatusTag value={validations[0]?.status ?? '草稿未验证'} />
          </div>

          <div className="studio-tabs">
            <button className={tab === 'contract' ? 'is-active' : ''} onClick={() => setTab('contract')}>
              <Code2 size={13} />运行契约
            </button>
            <button className={tab === 'schema' ? 'is-active' : ''} onClick={() => setTab('schema')}>
              <Braces size={13} />I/O Schema
            </button>
            <button className={tab === 'bindings' ? 'is-active' : ''} onClick={() => setTab('bindings')}>
              <Link2 size={13} />Connector 绑定
            </button>
            <button className={tab === 'fixtures' ? 'is-active' : ''} onClick={() => setTab('fixtures')}>
              <FlaskConical size={13} />固定夹具
            </button>
            <button className={tab === 'validation' ? 'is-active' : ''} onClick={() => setTab('validation')}>
              <ShieldCheck size={13} />校验证据
            </button>
          </div>

          {!activeDraft || !content ? (
            <div className="studio-test-empty">
              <Wrench size={26} />
              <p>选择真实 AssetDraft，或从当前 Tool 新建草稿。</p>
            </div>
          ) : (
            <>
              {tab === 'contract' && (
                <div className="studio-form-workbench">
                  <label>DSH runtimeToolName
                    <input
                      aria-label="DSH runtimeToolName"
                      value={contract.runtimeToolName ?? ''}
                      onChange={(e) => update('runtimeToolName', e.target.value)}
                    />
                  </label>
                  <label>用途说明
                    <textarea
                      aria-label="Tool 用途说明"
                      rows={4}
                      value={contract.description ?? ''}
                      onChange={(e) => update('description', e.target.value)}
    />
                  </label>
                  <div className="form-row">
                    <label>风险级别
                      <select
                        value={contract.runtimeConfig?.riskLevel ?? 'read-only'}
                        onChange={(e) => update('runtimeConfig', { ...contract.runtimeConfig, riskLevel: e.target.value })}
                      >
                        <option value="read-only">read-only</option>
                        <option value="managed-write">managed-write</option>
                        <option value="recommend-only">recommend-only</option>
                      </select>
                    </label>
                    <label>超时（毫秒）
                      <input
                        type="number"
                        value={contract.runtimeConfig?.timeoutMs ?? 10000}
                        onChange={(e) => update('runtimeConfig', { ...contract.runtimeConfig, timeoutMs: Number(e.target.value) })}
                      />
                    </label>
                  </div>
                  <h4>Side Effects 声明</h4>
                  <div className="form-row checkbox-row">
                    <label><input type="checkbox" checked={contract.sideEffects?.modifiesFileSystem ?? false} onChange={(e) => update('sideEffects', { ...contract.sideEffects, modifiesFileSystem: e.target.checked })} />修改文件系统</label>
                    <label><input type="checkbox" checked={contract.sideEffects?.callsExternalAPI ?? false} onChange={(e) => update('sideEffects', { ...contract.sideEffects, callsExternalAPI: e.target.checked })} />调用外部 API</label>
                    <label><input type="checkbox" checked={contract.sideEffects?.writesToDatabase ?? false} onChange={(e) => update('sideEffects', { ...contract.sideEffects, writesToDatabase: e.target.checked })} />写入数据库</label>
                    <label><input type="checkbox" checked={contract.sideEffects?.sendsMessages ?? false} onChange={(e) => update('sideEffects', { ...contract.sideEffects, sendsMessages: e.target.checked })} />发送消息</label>
                  </div>
                </div>
              )}

              {tab === 'schema' && (
                <IOSchemaEditor
                  contract={contract}
                  draftId={draftId}
                  onUpdate={update}
                  busy={busy}
                  onNotify={onNotify}
                />
              )}

              {tab === 'bindings' && (
                <ConnectorBindingPanel draftId={draftId} busy={busy} onNotify={onNotify} />
              )}

              {tab === 'fixtures' && (
                <FixtureTestPanel draftId={draftId} tests={tests} busy={busy} onNotify={onNotify} />
              )}

              {tab === 'validation' && (
                <ValidationEvidence runs={validations} />
              )}
            </>
          )}

          {error && <p className="field-error">{error}</p>}

          {activeDraft && (
            <div className="studio-validation-footer">
              <span>草稿修改后必须重新校验；冻结版本仍需统一技术评估与发布。</span>
              <div className="studio-action-cluster">
                <button className="button button--secondary button--small" disabled={busy} onClick={() => void saveContract()}>
                  <Save size={12} />保存草稿
                </button>
                <button className="button button--secondary button--small" disabled={busy} onClick={() => void runValidation()}>
                  <ShieldCheck size={12} />运行校验
                </button>
                <input aria-label="冻结版本号" value={version} onChange={(e) => setVersion(e.target.value)} />
                <button className="button button--primary button--small" disabled={busy || !version.trim()} onClick={() => void studio.freeze(version).catch(() => {})}>
                  <FileCheck2 size={12} />冻结
                </button>
              </div>
            </div>
          )}
        </div>
        <StudioBoundary>
          Tool 测试只验证固定输入、输出和程序契约。externalSystemCalled=false 会写入每次回执；没有真实连接器回执时，界面不会声称生产调用成功。
        </StudioBoundary>
      </div>
    </section>
  );
}

function IOSchemaEditor({ contract, draftId, onUpdate, busy, onNotify }: {
  contract: Record<string, unknown>;
  draftId: string | null;
  onUpdate: (key: string, value: unknown) => void;
  busy: boolean;
  onNotify: (msg: string) => void;
}) {
  const [mode, setMode] = useState<'visual' | 'json'>('json');
  const [inputText, setInputText] = useState(JSON.stringify(contract.inputSchema ?? { type: 'object', properties: {} }, null, 2));
  const [outputText, setOutputText] = useState(JSON.stringify(contract.outputSchema ?? { type: 'object', properties: {} }, null, 2));
  const [jsonError, setJsonError] = useState('');
  const [aiOpen, setAiOpen] = useState(false);
  const [aiDescription, setAiDescription] = useState('');

  const handleSave = () => {
    try {
      const inputSchema = JSON.parse(inputText);
      const outputSchema = JSON.parse(outputText);
      setJsonError('');
      onUpdate('inputSchema', inputSchema);
      onUpdate('outputSchema', outputSchema);
      onNotify('Schema 已更新到草稿');
    } catch {
      setJsonError('JSON 格式错误，请检查后重试');
    }
  };

  const handleGenerate = async () => {
    if (!draftId || !aiDescription.trim()) return;
    try {
      const result = await toolApi.generateSchema(draftId, { description: aiDescription }) as { aiTask?: { output?: { schema?: JsonSchema } } } | null;
      if (result?.aiTask?.output?.schema) {
        const schema = result.aiTask.output.schema;
        if (schema.properties?.fixtureInput) {
          setInputText(JSON.stringify({ type: 'object', properties: { fixtureInput: schema.properties.fixtureInput } }, null, 2));
        }
        if (schema.properties?.fixtureOutput) {
          setOutputText(JSON.stringify({ type: 'object', properties: { fixtureOutput: schema.properties.fixtureOutput } }, null, 2));
        }
        setAiOpen(false);
        onNotify('AI Schema 生成完成');
      }
    } catch (e) {
      onNotify(`AI 生成失败: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <div className="io-schema-tab">
      <div className="schema-toolbar">
        <div className="mode-toggle">
          <button className={mode === 'visual' ? 'is-active' : ''} onClick={() => setMode('visual')}>可视化</button>
          <button className={mode === 'json' ? 'is-active' : ''} onClick={() => setMode('json')}>JSON</button>
        </div>
        <button className="button button--secondary button--small" onClick={() => setAiOpen(!aiOpen)}>
          <Sparkles size={12} />AI 生成
        </button>
      </div>

      {aiOpen && (
        <div className="ai-generator-panel">
          <label>描述 Tool 功能
            <textarea rows={3} value={aiDescription} onChange={(e) => setAiDescription(e.target.value)} placeholder="例如：查询工单列表，返回工单号、状态、创建时间..." />
          </label>
          <button className="button button--primary button--small" disabled={busy || !aiDescription.trim()} onClick={handleGenerate}>
            <Sparkles size={12} />生成 Schema
          </button>
        </div>
      )}

      {mode === 'json' ? (
        <div className="studio-contract-grid">
          <section>
            <div><span>INPUT</span><code>JSON Schema 2020-12 子集</code></div>
            <textarea className="schema-json-editor" rows={14} value={inputText} onChange={(e) => setInputText(e.target.value)} spellCheck={false} />
          </section>
          <section>
            <div><span>OUTPUT</span><code>测试与发布共用</code></div>
            <textarea className="schema-json-editor" rows={14} value={outputText} onChange={(e) => setOutputText(e.target.value)} spellCheck={false} />
          </section>
        </div>
      ) : (
        <div className="studio-contract-grid">
          <section>
            <h4>Input Schema</h4>
            <SchemaVisualEditor
              schema={JSON.parse(inputText || '{}')}
              onChange={(schema) => setInputText(JSON.stringify(schema, null, 2))}
            />
          </section>
          <section>
            <h4>Output Schema</h4>
            <SchemaVisualEditor
              schema={JSON.parse(outputText || '{}')}
              onChange={(schema) => setOutputText(JSON.stringify(schema, null, 2))}
            />
          </section>
        </div>
      )}

      {jsonError && <p className="field-error">{jsonError}</p>}

      <button className="button button--primary" disabled={busy} onClick={handleSave}>
        <Save size={13} />保存 Schema
      </button>
    </div>
  );
}

function SchemaVisualEditor({ schema, onChange }: { schema: JsonSchema; onChange: (schema: JsonSchema) => void }) {
  const properties = schema.properties ?? {};
  const required = schema.required ?? [];

  const addField = () => {
    const name = `field_${Object.keys(properties).length + 1}`;
    onChange({ ...schema, properties: { ...properties, [name]: { type: 'string', description: '' } } });
  };

  const updateField = (name: string, updates: Partial<JsonSchema>) => {
    onChange({ ...schema, properties: { ...properties, [name]: { ...properties[name], ...updates } } });
  };

  const removeField = (name: string) => {
    const newProps = { ...properties };
    delete newProps[name];
    onChange({ ...schema, properties: newProps, required: required.filter((r) => r !== name) });
  };

  const toggleRequired = (name: string) => {
    const newRequired = required.includes(name) ? required.filter((r) => r !== name) : [...required, name];
    onChange({ ...schema, required: newRequired });
  };

  return (
    <div className="schema-visual-editor">
      <table className="schema-table">
        <thead>
          <tr><th>字段名</th><th>类型</th><th>必填</th><th>描述</th><th>操作</th></tr>
        </thead>
        <tbody>
          {Object.entries(properties).map(([name, field]) => (
            <tr key={name}>
              <td><code>{name}</code></td>
              <td>
                <select value={field.type ?? 'string'} onChange={(e) => updateField(name, { type: e.target.value })}>
                  <option value="string">string</option>
                  <option value="number">number</option>
                  <option value="integer">integer</option>
                  <option value="boolean">boolean</option>
                  <option value="object">object</option>
                  <option value="array">array</option>
                </select>
              </td>
              <td><input type="checkbox" checked={required.includes(name)} onChange={() => toggleRequired(name)} /></td>
              <td><input value={field.description ?? ''} onChange={(e) => updateField(name, { description: e.target.value })} /></td>
              <td><button className="icon-button" onClick={() => removeField(name)}><Trash2 size={12} /></button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <button className="button button--secondary button--small" onClick={addField}>
        <Plus size={12} />添加字段
      </button>
    </div>
  );
}

function ConnectorBindingPanel({ draftId, busy, onNotify }: { draftId: string | null; busy: boolean; onNotify: (msg: string) => void }) {
  const [bindings, setBindings] = useState<ConnectorBinding[]>([]);
  const [connectors, setConnectors] = useState<AvailableConnector[]>([]);
  const [addOpen, setAddOpen] = useState(false);
  const [selectedConnector, setSelectedConnector] = useState('');
  const [purpose, setPurpose] = useState('default');
  const [testResult, setTestResult] = useState<{ status: string; latencyMs: number; bindingId?: string } | null>(null);

  useEffect(() => {
    if (!draftId) return;
    toolApi.getBindings(draftId).then((r) => setBindings(r.items)).catch(() => {});
    toolApi.getAvailableConnectors().then((r) => setConnectors(r.items)).catch(() => {});
  }, [draftId]);

  const handleAdd = async () => {
    if (!draftId || !selectedConnector) return;
    try {
      const binding = await toolApi.addBinding(draftId, { connectorId: selectedConnector, purpose });
      setBindings([...bindings, binding]);
      setAddOpen(false);
      setSelectedConnector('');
      setPurpose('default');
      onNotify(`已绑定 ${selectedConnector}`);
    } catch (e) {
      onNotify(`绑定失败: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleRemove = async (bindingId: string) => {
    if (!draftId) return;
    try {
      await toolApi.removeBinding(draftId, bindingId);
      setBindings(bindings.filter((b) => b.id !== bindingId));
      onNotify('已移除绑定');
    } catch (e) {
      onNotify(`移除失败: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleTest = async (bindingId: string) => {
    if (!draftId) return;
    try {
      const result = await toolApi.testConnection(draftId, bindingId);
      setTestResult({ ...result, bindingId });
      onNotify(`连接测试: ${result.status}`);
    } catch (e) {
      onNotify(`测试失败: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <div className="connector-binding-tab">
      <div className="binding-header">
        <h3>Connector 绑定</h3>
        <button className="button button--secondary button--small" onClick={() => setAddOpen(!addOpen)}>
          <Plus size={12} />添加绑定
        </button>
      </div>

      {addOpen && (
        <div className="add-binding-form">
          <label>选择 Connector
            <select value={selectedConnector} onChange={(e) => setSelectedConnector(e.target.value)}>
              <option value="">-- 选择 --</option>
              {connectors.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.type})</option>)}
            </select>
          </label>
          <label>用途<input value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="default" /></label>
          <button className="button button--primary button--small" disabled={busy || !selectedConnector} onClick={handleAdd}>确认绑定</button>
        </div>
      )}

      <div className="binding-list">
        {bindings.length === 0 ? (
          <p className="empty-hint">暂无 Connector 绑定</p>
        ) : bindings.map((binding) => (
          <div key={binding.id} className="binding-card">
            <div className="binding-info">
              <strong>{binding.connectorId}</strong>
              <span className="badge">{binding.purpose}</span>
            </div>
            <div className="binding-actions">
              <button className="button button--secondary button--small" onClick={() => handleTest(binding.id)}>
                <Play size={12} />测试
              </button>
              <button className="button button--danger button--small" onClick={() => handleRemove(binding.id)}>
                <Trash2 size={12} />移除
              </button>
            </div>
            {testResult?.bindingId === binding.id && (
              <div className={`test-result ${testResult.status === 'ok' ? 'success' : 'error'}`}>
                <CheckCircle2 size={14} />
                <span>状态: {testResult.status} · 延迟: {testResult.latencyMs}ms</span>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function FixtureTestPanel({ draftId, tests, busy, onNotify }: { draftId: string | null; tests: StudioTestRun[]; busy: boolean; onNotify: (msg: string) => void }) {
  const [fixtures, setFixtures] = useState<TestFixture[]>([]);
  const [addOpen, setAddOpen] = useState(false);
  const [name, setName] = useState('');
  const [inputText, setInputText] = useState('{}');
  const [outputText, setOutputText] = useState('{"items":[]}');
  const [activeRun, setActiveRun] = useState<TestRun | null>(null);

  useEffect(() => {
    if (!draftId) return;
    toolApi.getFixtures(draftId).then((r) => setFixtures(r.items)).catch(() => {});
  }, [draftId]);

  const handleCreate = async () => {
    if (!draftId || !name.trim()) return;
    try {
      const fixedInput = JSON.parse(inputText);
      const expectedOutput = JSON.parse(outputText);
      const fixture = await toolApi.createFixture(draftId, { name, fixedInput, expectedOutput });
      setFixtures([...fixtures, fixture]);
      setAddOpen(false);
      setName('');
      setInputText('{}');
      setOutputText('{"items":[]}');
      onNotify(`Fixture ${fixture.id} 已创建`);
    } catch (e) {
      onNotify(`创建失败: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleRun = async (fixtureId: string) => {
    if (!draftId) return;
    try {
      // run-fixture 回执是 { testRun, checks, output }；运行面板绑定的是持久化测试记录本身。
      const result = await toolApi.runFixture(draftId, fixtureId);
      setActiveRun(result.testRun);
      onNotify(`测试 ${result.testRun.status}`);
    } catch (e) {
      onNotify(`测试失败: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <div className="fixture-test-tab">
      <div className="fixture-header">
        <h3>固定夹具测试</h3>
        <button className="button button--secondary button--small" onClick={() => setAddOpen(!addOpen)}>
          <Plus size={12} />新建 Fixture
        </button>
      </div>

      {addOpen && (
        <div className="add-fixture-form">
          <label>名称<input value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label>固定输入 (JSON)<textarea rows={6} value={inputText} onChange={(e) => setInputText(e.target.value)} spellCheck={false} /></label>
          <label>期望输出 (JSON)<textarea rows={6} value={outputText} onChange={(e) => setOutputText(e.target.value)} spellCheck={false} /></label>
          <button className="button button--primary button--small" disabled={busy || !name.trim()} onClick={handleCreate}>创建</button>
        </div>
      )}

      <div className="fixture-list">
        {fixtures.length === 0 ? (
          <p className="empty-hint">暂无 Fixture</p>
        ) : fixtures.map((fixture) => (
          <div key={fixture.id} className="fixture-card">
            <div className="fixture-info">
              <strong>{fixture.name}</strong>
              <code>{fixture.id}</code>
            </div>
            <button className="button button--primary button--small" disabled={busy} onClick={() => handleRun(fixture.id)}>
              <Play size={12} />运行
            </button>
          </div>
        ))}
      </div>

      {activeRun && (
        <div className="test-result-panel">
          <h4>测试结果</h4>
          <div className={`result-status ${activeRun.status === 'passed' ? 'success' : 'error'}`}>
            {activeRun.status === 'passed' ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
            <span>{activeRun.status.toUpperCase()}</span>
          </div>
          <div className="result-checks">
            {activeRun.checks?.map((check, i) => (
              <div key={i} className={`check-item ${check.passed ? 'passed' : 'failed'}`}>
                {check.passed ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
                <span>{check.key}: {check.message}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {tests.length > 0 && (
        <div className="test-history">
          <h4>测试历史</h4>
          {tests.slice(0, 5).map((run) => (
            <div key={run.id} className={`history-item ${run.status}`}>
              <span>{run.id}</span>
              <span>{run.status}</span>
              <span>{new Date(run.created_at).toLocaleString()}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default ToolStudio;
