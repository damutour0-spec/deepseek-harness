import { useState, useEffect } from 'react';
import {
  Database, Eye, Code, ShieldCheck, History,
  Save, Upload, Sparkles, CheckCircle2, XCircle,
  FileJson, ArrowRight, Wand2,
} from 'lucide-react';
import { useSchema } from './hooks/useSchema';
import { useSchemaStore } from './schemaStore';
import type { JsonSchema } from './types';

type Tab = 'source' | 'visual' | 'json' | 'validation' | 'history';

interface Props {
  draftId: string | null;
  revision: number;
  onNotify: (message: string) => void;
  onFreeze: (version: string) => void;
}

export function SchemaStudio({ draftId, revision, onNotify, onFreeze }: Props) {
  const schema = useSchema(draftId);
  const { content, mappingPreview, importRuns, validationResults, diagnosis, busy, error } = useSchemaStore();
  const [tab, setTab] = useState<Tab>('source');
  const [version, setVersion] = useState('1.0.0');

  useEffect(() => {
    if (draftId) {
      schema.loadContent();
      schema.loadImportRuns();
    }
  }, [draftId]);

  useEffect(() => {
    schema.setRevision(revision);
  }, [revision]);

  if (!draftId) {
    return (
      <div className="studio-test-empty">
        <Database size={26} />
        <p>选择或创建一个 Schema 草稿以开始编辑。</p>
      </div>
    );
  }

  return (
    <div className="schema-studio" data-view="schema-studio">
      {error && <div className="studio-error-banner">{error}</div>}

      <div className="studio-tabs">
        <button className={tab === 'source' ? 'is-active' : ''} onClick={() => setTab('source')}>
          <Upload size={13} />数据来源
        </button>
        <button className={tab === 'visual' ? 'is-active' : ''} onClick={() => setTab('visual')}>
          <Eye size={13} />可视化编辑
        </button>
        <button className={tab === 'json' ? 'is-active' : ''} onClick={() => setTab('json')}>
          <Code size={13} />JSON 编辑
        </button>
        <button className={tab === 'validation' ? 'is-active' : ''} onClick={() => setTab('validation')}>
          <ShieldCheck size={13} />校验
        </button>
        <button className={tab === 'history' ? 'is-active' : ''} onClick={() => setTab('history')}>
          <History size={13} />版本历史
        </button>
      </div>

      <div className="studio-tab-content">
        {tab === 'source' && (
          <SourceTab
            onImportConnector={schema.importFromConnector}
            onImportFile={schema.importFromFile}
            onAIGenerate={schema.aiGenerate}
            mappingPreview={mappingPreview}
            busy={busy}
            onNotify={onNotify}
          />
        )}
        {tab === 'visual' && content && (
          <VisualEditorTab
            schema={content.schema}
            onSave={(s) => schema.saveContent({ schema: s })}
            onConvert={schema.applyConversion}
            busy={busy}
            onNotify={onNotify}
          />
        )}
        {tab === 'json' && content && (
          <JsonEditorTab
            schema={content.schema}
            onSave={(s) => schema.saveContent({ schema: s })}
            busy={busy}
            onNotify={onNotify}
          />
        )}
        {tab === 'validation' && (
          <ValidationTab
            validationResults={validationResults}
            diagnosis={diagnosis}
            onValidate={schema.runValidation}
            onDiagnose={schema.runDiagnosis}
            busy={busy}
            onNotify={onNotify}
          />
        )}
        {tab === 'history' && (
          <HistoryTab importRuns={importRuns} />
        )}
      </div>

      <div className="studio-validation-footer">
        <span>Schema 修改后需重新校验；冻结版本需统一技术评估与发布。</span>
        <div className="studio-action-cluster">
          <button className="button button--secondary button--small" disabled={busy} onClick={() => schema.runValidation()}>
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

function SourceTab({ onImportConnector, onImportFile, onAIGenerate, mappingPreview, busy, onNotify }: {
  onImportConnector: (connectorId: string, versionId: string, tables: string[]) => Promise<unknown>;
  onImportFile: (format: 'json-schema' | 'openapi' | 'graphql' | 'avro', content: string | object, fileName?: string) => Promise<unknown>;
  onAIGenerate: (data: { description?: string }) => Promise<unknown>;
  mappingPreview: { connectorId: string; preview: { tableName: string; fields: { name: string; type: string }[] }[] } | null;
  busy: boolean;
  onNotify: (message: string) => void;
}) {
  const [sourceMode, setSourceMode] = useState<'connector' | 'file' | 'ai'>('connector');
  const [connectorId, setConnectorId] = useState('');
  const [versionId, setVersionId] = useState('');
  const [tables, setTables] = useState('');
  const [fileFormat, setFileFormat] = useState<'json-schema' | 'openapi' | 'graphql' | 'avro'>('json-schema');
  const [fileContent, setFileContent] = useState('');
  const [aiDescription, setAiDescription] = useState('');

  const handleImportConnector = async () => {
    const tableList = tables.split(',').map((t) => t.trim()).filter(Boolean);
    await onImportConnector(connectorId, versionId, tableList);
    onNotify('从 Connector 导入完成');
  };

  const handleImportFile = async () => {
    try {
      const parsed = JSON.parse(fileContent);
      await onImportFile(fileFormat, parsed);
      onNotify('文件导入完成');
    } catch {
      onNotify('JSON 格式错误');
    }
  };

  const handleAIGenerate = async () => {
    await onAIGenerate({ description: aiDescription });
    onNotify('AI 生成完成');
  };

  return (
    <div className="source-tab">
      <h3>数据来源</h3>
      <div className="source-mode-selector">
        <button className={sourceMode === 'connector' ? 'is-active' : ''} onClick={() => setSourceMode('connector')}>
          <Database size={13} />Connector 导入
        </button>
        <button className={sourceMode === 'file' ? 'is-active' : ''} onClick={() => setSourceMode('file')}>
          <FileJson size={13} />文件导入
        </button>
        <button className={sourceMode === 'ai' ? 'is-active' : ''} onClick={() => setSourceMode('ai')}>
          <Sparkles size={13} />AI 生成
        </button>
      </div>

      {sourceMode === 'connector' && (
        <div className="studio-form-workbench">
          <label>Connector ID
            <input value={connectorId} onChange={(e) => setConnectorId(e.target.value)} placeholder="connector-xxx" />
          </label>
          <label>版本 ID
            <input value={versionId} onChange={(e) => setVersionId(e.target.value)} placeholder="version-xxx" />
          </label>
          <label>表名（逗号分隔）
            <input value={tables} onChange={(e) => setTables(e.target.value)} placeholder="users, orders, products" />
          </label>
          <button className="button button--primary" disabled={busy || !connectorId || !versionId} onClick={handleImportConnector}>
            <ArrowRight size={13} />从 Connector 导入
          </button>
        </div>
      )}

      {sourceMode === 'file' && (
        <div className="studio-form-workbench">
          <label>文件格式
            <select value={fileFormat} onChange={(e) => setFileFormat(e.target.value as typeof fileFormat)}>
              <option value="json-schema">JSON Schema</option>
              <option value="openapi">OpenAPI</option>
              <option value="graphql">GraphQL</option>
              <option value="avro">Avro</option>
            </select>
          </label>
          <label>文件内容 (JSON)
            <textarea rows={10} value={fileContent} onChange={(e) => setFileContent(e.target.value)} spellCheck={false} placeholder='{"type": "object", ...}' />
          </label>
          <button className="button button--primary" disabled={busy || !fileContent.trim()} onClick={handleImportFile}>
            <Upload size={13} />导入文件
          </button>
        </div>
      )}

      {sourceMode === 'ai' && (
        <div className="studio-form-workbench">
          <label>描述 Schema 用途
            <textarea rows={4} value={aiDescription} onChange={(e) => setAiDescription(e.target.value)} placeholder="例如：用户信息表，包含姓名、邮箱、注册时间..." />
          </label>
          <button className="button button--primary" disabled={busy || !aiDescription.trim()} onClick={handleAIGenerate}>
            <Wand2 size={13} />AI 生成 Schema
          </button>
        </div>
      )}

      {mappingPreview && (
        <div className="mapping-preview-panel">
          <h4>映射预览</h4>
          <pre>{JSON.stringify(mappingPreview, null, 2)}</pre>
        </div>
      )}
    </div>
  );
}

function VisualEditorTab({ schema, onSave, onConvert, busy, onNotify }: {
  schema: JsonSchema;
  onSave: (schema: JsonSchema) => void;
  onConvert: (type: 'normalize-names' | 'add-descriptions' | 'infer-required') => Promise<unknown>;
  busy: boolean;
  onNotify: (message: string) => void;
}) {
  const properties = schema.properties ?? {};
  const required = schema.required ?? [];

  const addField = () => {
    const name = `field_${Object.keys(properties).length + 1}`;
    onSave({ ...schema, properties: { ...properties, [name]: { type: 'string', description: '' } } });
  };

  const updateField = (name: string, updates: Partial<JsonSchema>) => {
    onSave({ ...schema, properties: { ...properties, [name]: { ...properties[name], ...updates } } });
  };

  const removeField = (name: string) => {
    const newProps = { ...properties };
    delete newProps[name];
    onSave({ ...schema, properties: newProps, required: required.filter((r) => r !== name) });
  };

  const toggleRequired = (name: string) => {
    const newRequired = required.includes(name) ? required.filter((r) => r !== name) : [...required, name];
    onSave({ ...schema, required: newRequired });
  };

  const handleConvert = async (type: 'normalize-names' | 'add-descriptions' | 'infer-required') => {
    await onConvert(type);
    onNotify(`转换 ${type} 完成`);
  };

  return (
    <div className="visual-editor-tab">
      <div className="schema-toolbar">
        <h3>可视化编辑器</h3>
        <div className="convert-actions">
          <button className="button button--secondary button--small" disabled={busy} onClick={() => handleConvert('normalize-names')}>规范化命名</button>
          <button className="button button--secondary button--small" disabled={busy} onClick={() => handleConvert('add-descriptions')}>添加描述</button>
          <button className="button button--secondary button--small" disabled={busy} onClick={() => handleConvert('infer-required')}>推断必填</button>
        </div>
      </div>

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
                <td><button className="icon-button" onClick={() => removeField(name)}><XCircle size={12} /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <button className="button button--secondary button--small" onClick={addField}>
          <Save size={12} />添加字段
        </button>
      </div>
    </div>
  );
}

function JsonEditorTab({ schema, onSave, busy, onNotify }: {
  schema: JsonSchema;
  onSave: (schema: JsonSchema) => void;
  busy: boolean;
  onNotify: (message: string) => void;
}) {
  const [text, setText] = useState(JSON.stringify(schema, null, 2));
  const [jsonError, setJsonError] = useState('');

  const handleSave = () => {
    try {
      const parsed = JSON.parse(text);
      setJsonError('');
      onSave(parsed);
      onNotify('Schema 已保存');
    } catch {
      setJsonError('JSON 格式错误，请检查后重试');
    }
  };

  const handleFormat = () => {
    try {
      const parsed = JSON.parse(text);
      setText(JSON.stringify(parsed, null, 2));
      setJsonError('');
    } catch {
      setJsonError('JSON 格式错误');
    }
  };

  return (
    <div className="json-editor-tab">
      <div className="schema-toolbar">
        <h3>JSON 编辑器</h3>
        <button className="button button--secondary button--small" onClick={handleFormat}>格式化</button>
      </div>
      <textarea className="schema-json-editor" rows={24} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
      {jsonError && <p className="field-error">{jsonError}</p>}
      <button className="button button--primary" disabled={busy} onClick={handleSave}>
        <Save size={13} />保存
      </button>
    </div>
  );
}

function ValidationTab({ validationResults, diagnosis, onValidate, onDiagnose, busy, onNotify }: {
  validationResults: { id: string; status: string; checks: { key: string; passed: boolean; message: string; warning?: boolean }[] }[];
  diagnosis: { diagnosis: { check: string; suggestion: string; severity: string }[] } | null;
  onValidate: () => Promise<unknown>;
  onDiagnose: () => Promise<unknown>;
  busy: boolean;
  onNotify: (message: string) => void;
}) {
  const handleValidate = async () => {
    const result = await onValidate();
    if (result) onNotify(`校验完成: ${(result as { status: string }).status}`);
  };

  const handleDiagnose = async () => {
    await onDiagnose();
    onNotify('AI 诊断完成');
  };

  const latest = validationResults[0];

  return (
    <div className="validation-tab">
      <h3>Schema 校验</h3>
      <div className="validation-actions">
        <button className="button button--primary" disabled={busy} onClick={handleValidate}>
          <ShieldCheck size={13} />运行校验
        </button>
        <button className="button button--secondary" disabled={busy || !latest || latest.status !== 'failed'} onClick={handleDiagnose}>
          <Sparkles size={13} />AI 诊断
        </button>
      </div>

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

      {diagnosis && diagnosis.diagnosis.length > 0 && (
        <div className="diagnosis-panel">
          <h4>AI 诊断建议</h4>
          {diagnosis.diagnosis.map((d, i) => (
            <div key={i} className={`diagnosis-item diagnosis-${d.severity}`}>
              <strong>{d.check}</strong>
              <p>{d.suggestion}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function HistoryTab({ importRuns }: { importRuns: { id: string; sourceType: string; sourceRef: string; result: { tableCount: number; fieldsCount: number }; status: string; createdAt: string }[] }) {
  return (
    <div className="history-tab">
      <h3>导入历史</h3>
      {importRuns.length === 0 ? (
        <p className="empty-hint">暂无导入记录</p>
      ) : (
        <div className="import-run-list">
          {importRuns.map((run) => (
            <div key={run.id} className={`import-run-card import-${run.status}`}>
              <div className="run-header">
                <span className={`badge badge--${run.sourceType}`}>{run.sourceType}</span>
                <span>{run.sourceRef}</span>
              </div>
              <div className="run-stats">
                <span>表: {run.result.tableCount}</span>
                <span>字段: {run.result.fieldsCount}</span>
                <span>{new Date(run.createdAt).toLocaleString()}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default SchemaStudio;
