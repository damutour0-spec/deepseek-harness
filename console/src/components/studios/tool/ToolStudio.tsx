import { useState, useEffect } from 'react';
import {
  Code2, Braces, Link2, FlaskConical, ShieldCheck,
  Save, Play, Plus, Trash2, CheckCircle2, XCircle,
  Wrench, Sparkles,
} from 'lucide-react';
import { useTool } from './hooks/useTool';
import { useToolStore } from './toolStore';
import type { JsonSchema, ToolContract, SideEffects, ToolRuntimeConfig, RiskLevel, ConnectorBinding, AvailableConnector, TestFixture, TestRun, ValidationResult } from './types';

type Tab = 'contract' | 'schema' | 'bindings' | 'fixtures' | 'validation';

interface Props {
  draftId: string | null;
  revision: number;
  onNotify: (message: string) => void;
  onFreeze: (version: string) => void;
}

export function ToolStudio({ draftId, revision, onNotify, onFreeze }: Props) {
  const tool = useTool(draftId);
  const { contract, bindings, fixtures, testRuns, validationResults, availableConnectors, busy, error } = useToolStore();
  const [tab, setTab] = useState<Tab>('contract');
  const [version, setVersion] = useState('1.0.0');

  useEffect(() => {
    if (draftId) {
      tool.loadContract();
      tool.loadDependencies();
      tool.loadBindings();
      tool.loadFixtures();
      tool.loadAvailableConnectors();
    }
  }, [draftId]);

  useEffect(() => {
    tool.setRevision(revision);
  }, [revision]);

  if (!draftId) {
    return (
      <div className="studio-test-empty">
        <Wrench size={26} />
        <p>选择或创建一个 Tool 草稿以开始编辑。</p>
      </div>
    );
  }

  return (
    <div className="tool-studio" data-view="tool-studio">
      {error && <div className="studio-error-banner">{error}</div>}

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
          <FlaskConical size={13} />Fixture 测试
        </button>
        <button className={tab === 'validation' ? 'is-active' : ''} onClick={() => setTab('validation')}>
          <ShieldCheck size={13} />校验
        </button>
      </div>

      <div className="studio-tab-content">
        {tab === 'contract' && contract && (
          <RuntimeContractTab contract={contract} onSave={tool.saveContract} busy={busy} />
        )}
        {tab === 'schema' && contract && (
          <IOSchemaTab contract={contract} onSave={tool.saveIOSchema} onGenerate={tool.generateSchema} busy={busy} onNotify={onNotify} />
        )}
        {tab === 'bindings' && (
          <ConnectorBindingTab
            bindings={bindings}
            connectors={availableConnectors}
            onAdd={tool.addBinding}
            onRemove={tool.removeBinding}
            onTest={tool.testConnection}
            busy={busy}
          />
        )}
        {tab === 'fixtures' && (
          <FixtureTestTab
            fixtures={fixtures}
            testRuns={testRuns}
            onCreate={tool.createFixture}
            onRun={tool.runFixture}
            busy={busy}
          />
        )}
        {tab === 'validation' && (
          <ValidationTab
            validationResults={validationResults}
            onValidate={tool.runValidation}
            busy={busy}
            onNotify={onNotify}
          />
        )}
      </div>

      <div className="studio-validation-footer">
        <span>草稿修改后必须重新校验；冻结版本需统一技术评估与发布。</span>
        <div className="studio-action-cluster">
          <button className="button button--secondary button--small" disabled={busy} onClick={() => tool.saveContract({})}>
            <Save size={12} />保存草稿
          </button>
          <button className="button button--secondary button--small" disabled={busy} onClick={() => tool.runValidation()}>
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

function RuntimeContractTab({ contract, onSave, busy }: {
  contract: ToolContract;
  onSave: (updates: Partial<ToolContract>) => void;
  busy: boolean;
}) {
  const [form, setForm] = useState({
    runtimeToolName: contract.runtimeToolName,
    displayName: contract.displayName,
    description: contract.description,
    owner: contract.owner,
    tags: contract.tags.join(', '),
    riskLevel: contract.runtimeConfig.riskLevel,
    timeoutMs: contract.runtimeConfig.timeoutMs,
    retryCount: contract.runtimeConfig.retryCount,
    concurrencyLimit: contract.runtimeConfig.concurrencyLimit,
    modifiesFileSystem: contract.sideEffects.modifiesFileSystem,
    callsExternalAPI: contract.sideEffects.callsExternalAPI,
    writesToDatabase: contract.sideEffects.writesToDatabase,
    sendsMessages: contract.sideEffects.sendsMessages,
  });

  const handleSave = () => {
    onSave({
      runtimeToolName: form.runtimeToolName,
      displayName: form.displayName,
      description: form.description,
      owner: form.owner,
      tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean),
      runtimeConfig: {
        riskLevel: form.riskLevel as RiskLevel,
        timeoutMs: form.timeoutMs,
        retryCount: form.retryCount,
        concurrencyLimit: form.concurrencyLimit,
      },
      sideEffects: {
        modifiesFileSystem: form.modifiesFileSystem,
        callsExternalAPI: form.callsExternalAPI,
        writesToDatabase: form.writesToDatabase,
        sendsMessages: form.sendsMessages,
        other: [],
      },
    });
  };

  return (
    <div className="studio-form-workbench">
      <h3>运行契约</h3>
      <label>runtimeToolName
        <input value={form.runtimeToolName} onChange={(e) => setForm({ ...form, runtimeToolName: e.target.value })} />
      </label>
      <label>displayName
        <input value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} />
      </label>
      <label>用途说明
        <textarea rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
      </label>
      <div className="form-row">
        <label>owner
          <input value={form.owner} onChange={(e) => setForm({ ...form, owner: e.target.value })} />
        </label>
        <label>tags（逗号分隔）
          <input value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} />
        </label>
      </div>

      <h4>运行时配置</h4>
      <div className="form-row">
        <label>风险级别
          <select value={form.riskLevel} onChange={(e) => setForm({ ...form, riskLevel: e.target.value as RiskLevel })}>
            <option value="read-only">read-only</option>
            <option value="managed-write">managed-write</option>
            <option value="recommend-only">recommend-only</option>
          </select>
        </label>
        <label>超时（ms）
          <input type="number" value={form.timeoutMs} onChange={(e) => setForm({ ...form, timeoutMs: Number(e.target.value) })} />
        </label>
        <label>重试次数
          <input type="number" value={form.retryCount} onChange={(e) => setForm({ ...form, retryCount: Number(e.target.value) })} />
        </label>
        <label>并发限制
          <input type="number" value={form.concurrencyLimit} onChange={(e) => setForm({ ...form, concurrencyLimit: Number(e.target.value) })} />
        </label>
      </div>

      <h4>Side Effects 声明</h4>
      <div className="form-row checkbox-row">
        <label><input type="checkbox" checked={form.modifiesFileSystem} onChange={(e) => setForm({ ...form, modifiesFileSystem: e.target.checked })} />修改文件系统</label>
        <label><input type="checkbox" checked={form.callsExternalAPI} onChange={(e) => setForm({ ...form, callsExternalAPI: e.target.checked })} />调用外部 API</label>
        <label><input type="checkbox" checked={form.writesToDatabase} onChange={(e) => setForm({ ...form, writesToDatabase: e.target.checked })} />写入数据库</label>
        <label><input type="checkbox" checked={form.sendsMessages} onChange={(e) => setForm({ ...form, sendsMessages: e.target.checked })} />发送消息</label>
      </div>

      <h4>依赖列表</h4>
      <div className="dependency-list">
        {contract.dependencies?.length ? contract.dependencies.map((dep) => (
          <div key={dep.id} className="dependency-item">
            <code>{dep.assetId}@{dep.versionId}</code>
            <span className={`badge badge--${dep.relationType}`}>{dep.relationType}</span>
          </div>
        )) : <p className="empty-hint">暂无依赖</p>}
      </div>

      <button className="button button--primary" disabled={busy} onClick={handleSave}>
        <Save size={13} />保存契约
      </button>
    </div>
  );
}

function IOSchemaTab({ contract, onSave, onGenerate, busy, onNotify }: {
  contract: ToolContract;
  onSave: (input: JsonSchema, output: JsonSchema) => void;
  onGenerate: (data: { description?: string; exampleInput?: unknown; exampleOutput?: unknown }) => Promise<unknown>;
  busy: boolean;
  onNotify: (message: string) => void;
}) {
  const [mode, setMode] = useState<'visual' | 'json'>('visual');
  const [inputText, setInputText] = useState(JSON.stringify(contract.inputSchema, null, 2));
  const [outputText, setOutputText] = useState(JSON.stringify(contract.outputSchema, null, 2));
  const [jsonError, setJsonError] = useState('');
  const [aiDescription, setAiDescription] = useState('');
  const [aiOpen, setAiOpen] = useState(false);

  const handleSave = () => {
    try {
      const inputSchema = JSON.parse(inputText);
      const outputSchema = JSON.parse(outputText);
      setJsonError('');
      onSave(inputSchema, outputSchema);
    } catch {
      setJsonError('JSON 格式错误，请检查后重试');
    }
  };

  const handleGenerate = async () => {
    const result = await onGenerate({ description: aiDescription }) as { aiTask?: { output?: { schema?: JsonSchema } } } | null;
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
        <div className="schema-editor-grid">
          <section>
            <h4>Input Schema</h4>
            <textarea className="schema-json-editor" rows={16} value={inputText} onChange={(e) => setInputText(e.target.value)} spellCheck={false} />
          </section>
          <section>
            <h4>Output Schema</h4>
            <textarea className="schema-json-editor" rows={16} value={outputText} onChange={(e) => setOutputText(e.target.value)} spellCheck={false} />
          </section>
        </div>
      ) : (
        <div className="schema-visual-grid">
          <section>
            <h4>Input Schema</h4>
            <SchemaVisualEditor schema={JSON.parse(inputText || '{}')} onChange={(schema) => setInputText(JSON.stringify(schema, null, 2))} />
          </section>
          <section>
            <h4>Output Schema</h4>
            <SchemaVisualEditor schema={JSON.parse(outputText || '{}')} onChange={(schema) => setOutputText(JSON.stringify(schema, null, 2))} />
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
    onChange({
      ...schema,
      properties: { ...properties, [name]: { type: 'string', description: '' } },
    });
  };

  const updateField = (name: string, updates: Partial<JsonSchema>) => {
    onChange({
      ...schema,
      properties: { ...properties, [name]: { ...properties[name], ...updates } },
    });
  };

  const removeField = (name: string) => {
    const newProps = { ...properties };
    delete newProps[name];
    onChange({ ...schema, properties: newProps, required: required.filter((r) => r !== name) });
  };

  const toggleRequired = (name: string) => {
    const newRequired = required.includes(name)
      ? required.filter((r) => r !== name)
      : [...required, name];
    onChange({ ...schema, required: newRequired });
  };

  return (
    <div className="schema-visual-editor">
      <table className="schema-table">
        <thead>
          <tr>
            <th>字段名</th>
            <th>类型</th>
            <th>必填</th>
            <th>描述</th>
            <th>操作</th>
          </tr>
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

function ConnectorBindingTab({ bindings, connectors, onAdd, onRemove, onTest, busy }: {
  bindings: ConnectorBinding[];
  connectors: AvailableConnector[];
  onAdd: (connectorId: string, purpose?: string, callConfig?: Record<string, unknown>) => void;
  onRemove: (bindingId: string) => void;
  onTest: (bindingId: string) => Promise<Record<string, unknown> | null>;
  busy: boolean;
}) {
  const [addOpen, setAddOpen] = useState(false);
  const [selectedConnector, setSelectedConnector] = useState('');
  const [purpose, setPurpose] = useState('default');
  const [endpoint, setEndpoint] = useState('');
  const [testResult, setTestResult] = useState<Record<string, unknown> | null>(null);

  const handleAdd = () => {
    if (!selectedConnector) return;
    onAdd(selectedConnector, purpose, endpoint ? { endpoint } : {});
    setAddOpen(false);
    setSelectedConnector('');
    setPurpose('default');
    setEndpoint('');
  };

  const handleTest = async (bindingId: string) => {
    const result = await onTest(bindingId);
    if (result) {
      setTestResult({ ...result, bindingId, testedAt: new Date().toISOString() });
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
              {connectors.map((c) => (
                <option key={c.id} value={c.id}>{c.name} ({c.type})</option>
              ))}
            </select>
          </label>
          <label>用途
            <input value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="default" />
          </label>
          <label>端点（可选）
            <input value={endpoint} onChange={(e) => setEndpoint(e.target.value)} placeholder="https://..." />
          </label>
          <button className="button button--primary button--small" disabled={busy || !selectedConnector} onClick={handleAdd}>
            确认绑定
          </button>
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
              {binding.callConfig?.endpoint && <code>{binding.callConfig.endpoint}</code>}
            </div>
            <div className="binding-actions">
              <button className="button button--secondary button--small" onClick={() => handleTest(binding.id)}>
                <Play size={12} />测试连接
              </button>
              <button className="button button--danger button--small" onClick={() => onRemove(binding.id)}>
                <Trash2 size={12} />移除
              </button>
            </div>
            {testResult && testResult.bindingId === binding.id && (
              <div className={`test-result ${testResult.status === 'ok' ? 'success' : 'error'}`}>
                <CheckCircle2 size={14} />
                <span>状态: {String(testResult.status)} · 延迟: {String(testResult.latencyMs)}ms</span>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function FixtureTestTab({ fixtures, testRuns, onCreate, onRun, busy }: {
  fixtures: TestFixture[];
  testRuns: TestRun[];
  onCreate: (data: { name: string; fixedInput: Record<string, unknown>; expectedOutput: Record<string, unknown>; expectedBehaviors?: string[] }) => void;
  onRun: (fixtureId: string) => Promise<TestRun | null>;
  busy: boolean;
}) {
  const [addOpen, setAddOpen] = useState(false);
  const [name, setName] = useState('');
  const [inputText, setInputText] = useState('{}');
  const [outputText, setOutputText] = useState('{}');
  const [activeRun, setActiveRun] = useState<TestRun | null>(null);

  const handleCreate = () => {
    try {
      const fixedInput = JSON.parse(inputText);
      const expectedOutput = JSON.parse(outputText);
      onCreate({ name, fixedInput, expectedOutput });
      setAddOpen(false);
      setName('');
      setInputText('{}');
      setOutputText('{}');
    } catch {
      // JSON parse error
    }
  };

  const handleRun = async (fixtureId: string) => {
    const result = await onRun(fixtureId);
    if (result) setActiveRun(result);
  };

  return (
    <div className="fixture-test-tab">
      <div className="fixture-header">
        <h3>Fixture 测试</h3>
        <button className="button button--secondary button--small" onClick={() => setAddOpen(!addOpen)}>
          <Plus size={12} />新建 Fixture
        </button>
      </div>

      {addOpen && (
        <div className="add-fixture-form">
          <label>名称<input value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label>固定输入 (JSON)<textarea rows={6} value={inputText} onChange={(e) => setInputText(e.target.value)} spellCheck={false} /></label>
          <label>期望输出 (JSON)<textarea rows={6} value={outputText} onChange={(e) => setOutputText(e.target.value)} spellCheck={false} /></label>
          <button className="button button--primary button--small" disabled={busy || !name.trim()} onClick={handleCreate}>
            创建 Fixture
          </button>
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

      {testRuns.length > 0 && (
        <div className="test-history">
          <h4>测试历史</h4>
          {testRuns.slice(0, 5).map((run) => (
            <div key={run.id} className={`history-item ${run.status}`}>
              <span>{run.id}</span>
              <span>{run.status}</span>
              <span>{new Date(run.createdAt).toLocaleString()}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ValidationTab({ validationResults, onValidate, busy, onNotify }: {
  validationResults: ValidationResult[];
  onValidate: () => Promise<ValidationResult | null>;
  busy: boolean;
  onNotify: (message: string) => void;
}) {
  const [checks, setChecks] = useState({
    'schema-syntax': true,
    'runtime-config': true,
    'side-effect-consistency': true,
    'dependency-validity': true,
    'connector-binding-test': true,
    'fixture-coverage': true,
  });

  const handleValidate = async () => {
    const result = await onValidate();
    if (result) {
      onNotify(`校验完成: ${result.status}`);
    }
  };

  const latest = validationResults[0];

  return (
    <div className="validation-tab">
      <h3>校验配置</h3>
      <div className="validation-checks">
        {Object.entries(checks).map(([key, enabled]) => (
          <label key={key} className="check-toggle">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setChecks({ ...checks, [key]: e.target.checked })}
            />
            <span>{key}</span>
          </label>
        ))}
      </div>

      <button className="button button--primary" disabled={busy} onClick={handleValidate}>
        <ShieldCheck size={13} />运行校验
      </button>

      {latest && (
        <div className="validation-result-panel">
          <h4>最近校验结果</h4>
          <div className={`result-status ${latest.status === 'passed' ? 'success' : 'error'}`}>
            {latest.status === 'passed' ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
            <span>{latest.status.toUpperCase()}</span>
            <small>{latest.id}</small>
          </div>
          <div className="result-checks">
            {latest.checks?.map((check, i) => (
              <div key={i} className={`check-item ${check.passed ? 'passed' : check.warning ? 'warning' : 'failed'}`}>
                {check.passed ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
                <span><strong>{check.key}</strong>: {check.message}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {validationResults.length > 1 && (
        <div className="validation-history">
          <h4>校验历史</h4>
          {validationResults.slice(0, 10).map((result) => (
            <div key={result.id} className={`history-item ${result.status}`}>
              <span>{result.id}</span>
              <span>{result.status}</span>
              <span>{result.checks?.filter((c) => c.passed).length}/{result.checks?.length} 通过</span>
              <span>{new Date(result.createdAt).toLocaleString()}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default ToolStudio;
