import { useState, useEffect } from 'react';
import {
  FileText, Database, Search, ShieldCheck, Settings,
  Upload, Trash2, RefreshCw, Plus, Play,
  CheckCircle2, XCircle, BookOpen, Import,
  Save, BarChart3, Copy,
} from 'lucide-react';
import { useKnowledge } from './hooks/useKnowledge';
import { useKnowledgeStore } from './knowledgeStore';
import type { KnowledgeDocument, KnowledgeSnapshot, ACLRule, ParserConfig, SearchResult, SearchMode, ChunkStrategy, PermissionTestResult, SearchRun, SearchStatistics } from './types';

type Tab = 'documents' | 'parser' | 'snapshots' | 'acl' | 'search';

interface Props {
  draftId: string | null;
  revision: number;
  onNotify: (message: string) => void;
  onFreeze: (version: string) => void;
}

export function KnowledgeStudio({ draftId, revision, onNotify, onFreeze }: Props) {
  const knowledge = useKnowledge(draftId);
  const { documents, snapshots, aclRules, parserConfigs, currentSearchRun, searchResults, searchStatistics, busy, error } = useKnowledgeStore();
  const [tab, setTab] = useState<Tab>('documents');
  const [version, setVersion] = useState('1.0.0');

  useEffect(() => {
    if (draftId) {
      knowledge.loadDocuments();
      knowledge.loadSnapshots();
      knowledge.loadACLRules();
      knowledge.loadParserConfigs();
      knowledge.loadSearchStatistics();
    }
  }, [draftId]);

  if (!draftId) {
    return (
      <div className="studio-test-empty">
        <BookOpen size={26} />
        <p>选择或创建一个 Knowledge 草稿以开始编辑。</p>
      </div>
    );
  }

  return (
    <div className="knowledge-studio" data-view="knowledge-studio">
      {error && <div className="studio-error-banner">{error}</div>}

      <div className="studio-tabs">
        <button className={tab === 'documents' ? 'is-active' : ''} onClick={() => setTab('documents')}>
          <FileText size={13} />文档管理
        </button>
        <button className={tab === 'parser' ? 'is-active' : ''} onClick={() => setTab('parser')}>
          <Settings size={13} />解析配置
        </button>
        <button className={tab === 'snapshots' ? 'is-active' : ''} onClick={() => setTab('snapshots')}>
          <Database size={13} />快照
        </button>
        <button className={tab === 'acl' ? 'is-active' : ''} onClick={() => setTab('acl')}>
          <ShieldCheck size={13} />ACL 权限
        </button>
        <button className={tab === 'search' ? 'is-active' : ''} onClick={() => setTab('search')}>
          <Search size={13} />检索测试
        </button>
      </div>

      <div className="studio-tab-content">
        {tab === 'documents' && (
          <DocumentManagementTab
            documents={documents}
            onUpload={knowledge.uploadDocument}
            onDelete={knowledge.deleteDocument}
            onReparse={knowledge.reparseDocument}
            onImportUrl={knowledge.importFromUrl}
            busy={busy}
          />
        )}
        {tab === 'parser' && (
          <ParserConfigTab
            configs={parserConfigs}
            onSave={knowledge.saveParserConfig}
            onTest={knowledge.testParser}
            busy={busy}
          />
        )}
        {tab === 'snapshots' && (
          <SnapshotTab
            snapshots={snapshots}
            onCreate={knowledge.createSnapshot}
            onDiff={knowledge.getSnapshotDiff}
            revision={revision}
            busy={busy}
          />
        )}
        {tab === 'acl' && (
          <ACLTab
            rules={aclRules}
            onAdd={knowledge.addACLRule}
            onDelete={knowledge.deleteACLRule}
            onTestPermission={knowledge.testPermission}
            busy={busy}
          />
        )}
        {tab === 'search' && (
          <SearchTestTab
            snapshots={snapshots}
            results={searchResults}
            currentRun={currentSearchRun}
            statistics={searchStatistics}
            onSearch={knowledge.executeSearch}
            onFeedback={knowledge.submitFeedback}
            onNotify={onNotify}
            busy={busy}
          />
        )}
      </div>

      <div className="studio-validation-footer">
        <span>文档上传后自动解析分块；快照固定后不可修改。</span>
        <div className="studio-action-cluster">
          <input aria-label="冻结版本号" value={version} onChange={(e) => setVersion(e.target.value)} />
          <button className="button button--primary button--small" disabled={busy || !version.trim()} onClick={() => onFreeze(version)}>
            <CheckCircle2 size={12} />冻结版本
          </button>
        </div>
      </div>
    </div>
  );
}

function DocumentManagementTab({ documents, onUpload, onDelete, onReparse, onImportUrl, busy }: {
  documents: KnowledgeDocument[];
  onUpload: (data: { title: string; content: string; fileName: string }) => Promise<KnowledgeDocument | undefined>;
  onDelete: (id: string) => Promise<void>;
  onReparse: (id: string, configId?: string) => Promise<{ chunkCount: number } | undefined>;
  onImportUrl: (url: string, title?: string, depth?: number) => Promise<{ document: KnowledgeDocument } | undefined>;
  busy: boolean;
}) {
  const [uploadOpen, setUploadOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [url, setUrl] = useState('');
  const [importTitle, setImportTitle] = useState('');
  const [selectedDoc, setSelectedDoc] = useState<KnowledgeDocument | null>(null);

  const handleUpload = async () => {
    if (!title.trim() || !content.trim()) return;
    await onUpload({ title, content, fileName: `${title}.txt` });
    setUploadOpen(false);
    setTitle('');
    setContent('');
  };

  const handleImportUrl = async () => {
    if (!url.trim()) return;
    await onImportUrl(url, importTitle || undefined);
    setImportOpen(false);
    setUrl('');
    setImportTitle('');
  };

  return (
    <div className="document-management-tab">
      <div className="document-actions">
        <button className="button button--primary button--small" onClick={() => setUploadOpen(!uploadOpen)}>
          <Upload size={12} />上传文档
        </button>
        <button className="button button--secondary button--small" onClick={() => setImportOpen(!importOpen)}>
          <Import size={12} />URL 导入
        </button>
      </div>

      {uploadOpen && (
        <div className="upload-form">
          <label>标题<input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="文档标题" /></label>
          <label>内容<textarea rows={8} value={content} onChange={(e) => setContent(e.target.value)} placeholder="粘贴文档内容..." /></label>
          <button className="button button--primary button--small" disabled={busy || !title.trim() || content.trim().length < 20} onClick={handleUpload}>
            上传并解析
          </button>
        </div>
      )}

      {importOpen && (
        <div className="import-form">
          <label>URL<input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://..." /></label>
          <label>标题（可选）<input value={importTitle} onChange={(e) => setImportTitle(e.target.value)} /></label>
          <button className="button button--primary button--small" disabled={busy || !url.trim()} onClick={handleImportUrl}>
            导入
          </button>
        </div>
      )}

      <div className="document-list">
        {documents.length === 0 ? (
          <p className="empty-hint">暂无文档，请上传或导入</p>
        ) : documents.map((doc) => (
          <div key={doc.id} className={`document-card ${selectedDoc?.id === doc.id ? 'is-selected' : ''}`} onClick={() => setSelectedDoc(doc)}>
            <div className="document-info">
              <FileText size={14} />
              <div>
                <strong>{doc.title}</strong>
                <code>{doc.sourceUri}</code>
                <span className="document-meta">
                  <span className={`badge badge--${doc.parseStatus}`}>{doc.parseStatus}</span>
                  {doc.chunkCount !== undefined && <span>{doc.chunkCount} 块</span>}
                  <span>{doc.sourceGeneration}</span>
                </span>
              </div>
            </div>
            <div className="document-actions-row">
              <button className="icon-button" title="重新解析" onClick={(e) => { e.stopPropagation(); onReparse(doc.id); }}>
                <RefreshCw size={12} />
              </button>
              <button className="icon-button icon-button--danger" title="删除" onClick={(e) => { e.stopPropagation(); onDelete(doc.id); }}>
                <Trash2 size={12} />
              </button>
            </div>
          </div>
        ))}
      </div>

      {selectedDoc && (
        <div className="document-detail-panel">
          <h4>{selectedDoc.title}</h4>
          <dl>
            <div><dt>来源 URI</dt><dd><code>{selectedDoc.sourceUri}</code></dd></div>
            <div><dt>来源代次</dt><dd>{selectedDoc.sourceGeneration}</dd></div>
            <div><dt>摘要</dt><dd><code>{selectedDoc.contentDigest}</code></dd></div>
            <div><dt>解析状态</dt><dd><span className={`badge badge--${selectedDoc.parseStatus}`}>{selectedDoc.parseStatus}</span></dd></div>
            {selectedDoc.chunkCount !== undefined && <div><dt>分块数</dt><dd>{selectedDoc.chunkCount}</dd></div>}
            {selectedDoc.totalTokens !== undefined && <div><dt>总 Token</dt><dd>{selectedDoc.totalTokens}</dd></div>}
          </dl>
        </div>
      )}
    </div>
  );
}

function ParserConfigTab({ configs, onSave, onTest, busy }: {
  configs: ParserConfig[];
  onSave: (data: Partial<ParserConfig>) => Promise<void>;
  onTest: (content: string, configId?: string) => Promise<{ chunkCount: number; estimatedTokens?: number; chunks: Array<{ index: number; length: number; text: string }> } | null>;
  busy: boolean;
}) {
  const [testContent, setTestContent] = useState('');
  const [testResult, setTestResult] = useState<{ chunkCount: number; estimatedTokens?: number; chunks: Array<{ index: number; length: number; text: string }> } | null>(null);
  const [chunkStrategy, setChunkStrategy] = useState('paragraph');
  const [maxChars, setMaxChars] = useState(1200);

  const handleTest = async () => {
    if (!testContent.trim()) return;
    const result = await onTest(testContent);
    setTestResult(result);
  };

  const handleSave = async () => {
    await onSave({
      parserType: 'default',
      chunkStrategy: { strategy: chunkStrategy as ChunkStrategy, maxChars },
    });
  };

  return (
    <div className="parser-config-tab">
      <h3>解析器配置</h3>

      <div className="parser-form">
        <label>分块策略
          <select value={chunkStrategy} onChange={(e) => setChunkStrategy(e.target.value)}>
            <option value="paragraph">按段落</option>
            <option value="fixed-length">固定长度</option>
            <option value="heading">按标题</option>
            <option value="custom">自定义</option>
          </select>
        </label>
        <label>每块最大字符
          <input type="number" min={100} max={10000} value={maxChars} onChange={(e) => setMaxChars(Number(e.target.value))} />
        </label>
        <button className="button button--primary button--small" disabled={busy} onClick={handleSave}>
          <Save size={12} />保存配置
        </button>
      </div>

      {configs.length > 0 && (
        <div className="config-list">
          <h4>已有配置</h4>
          {configs.map((config) => (
            <div key={config.id} className="config-card">
              <code>{config.parserType}</code>
              <span>{config.chunkStrategy?.strategy} / {config.chunkStrategy?.maxChars} chars</span>
            </div>
          ))}
        </div>
      )}

      <div className="parser-test-section">
        <h4>测试解析器</h4>
        <label>测试内容
          <textarea rows={8} value={testContent} onChange={(e) => setTestContent(e.target.value)} placeholder="粘贴文本测试分块效果..." />
        </label>
        <button className="button button--secondary" disabled={busy || !testContent.trim()} onClick={handleTest}>
          <Play size={12} />测试
        </button>

        {testResult && (
          <div className="test-result-panel">
            <p>分块数: {testResult.chunkCount} · 总 Token: {testResult.estimatedTokens}</p>
            <div className="chunk-preview">
              {testResult.chunks?.map((chunk: { index: number; length: number; text: string }) => (
                <div key={chunk.index} className="chunk-item">
                  <span className="chunk-index">#{chunk.index}</span>
                  <span className="chunk-length">{chunk.length} chars</span>
                  <p>{chunk.text}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function SnapshotTab({ snapshots, onCreate, onDiff, revision, busy }: {
  snapshots: KnowledgeSnapshot[];
  onCreate: (revision: number, description?: string) => Promise<KnowledgeSnapshot | undefined>;
  onDiff: (snapshotId: string, compareWith: string) => Promise<{ statistics: { added: number; removed: number; modified: number }; added: Array<Record<string, unknown>>; removed: Array<Record<string, unknown>>; modified: Array<Record<string, unknown>> } | null>;
  revision: number;
  busy: boolean;
}) {
  const [description, setDescription] = useState('');
  const [selectedSnapshot, setSelectedSnapshot] = useState<KnowledgeSnapshot | null>(null);
  const [diffResult, setDiffResult] = useState<{ statistics: { added: number; removed: number; modified: number }; added: Array<Record<string, unknown>>; removed: Array<Record<string, unknown>>; modified: Array<Record<string, unknown>> } | null>(null);
  const [compareId, setCompareId] = useState('');

  const handleCreate = async () => {
    await onCreate(revision, description || undefined);
    setDescription('');
  };

  const handleDiff = async () => {
    if (!selectedSnapshot || !compareId) return;
    const result = await onDiff(selectedSnapshot.id, compareId);
    setDiffResult(result);
  };

  return (
    <div className="snapshot-tab">
      <div className="snapshot-create">
        <h3>创建快照</h3>
        <label>描述（可选）
          <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="快照描述..." />
        </label>
        <button className="button button--primary" disabled={busy} onClick={handleCreate}>
          <Database size={12} />生成快照
        </button>
      </div>

      <div className="snapshot-list">
        <h4>快照列表</h4>
        {snapshots.length === 0 ? (
          <p className="empty-hint">暂无快照</p>
        ) : snapshots.map((snapshot) => (
          <div
            key={snapshot.id}
            className={`snapshot-card ${selectedSnapshot?.id === snapshot.id ? 'is-selected' : ''}`}
            onClick={() => setSelectedSnapshot(snapshot)}
          >
            <div className="snapshot-info">
              <strong>{snapshot.id}</strong>
              <span className="badge badge--{snapshot.status}">{snapshot.status}</span>
            </div>
            <div className="snapshot-meta">
              <span>rev.{snapshot.draftRevision}</span>
              <span>{snapshot.documentCount} 文档</span>
              <span>{snapshot.chunkCount} 块</span>
              <span>{new Date(snapshot.createdAt).toLocaleString()}</span>
            </div>
          </div>
        ))}
      </div>

      {selectedSnapshot && snapshots.length > 1 && (
        <div className="snapshot-diff-section">
          <h4>快照对比</h4>
          <label>对比快照
            <select value={compareId} onChange={(e) => setCompareId(e.target.value)}>
              <option value="">-- 选择 --</option>
              {snapshots.filter((s) => s.id !== selectedSnapshot.id).map((s) => (
                <option key={s.id} value={s.id}>{s.id} (rev.{s.draftRevision})</option>
              ))}
            </select>
          </label>
          <button className="button button--secondary button--small" disabled={!compareId} onClick={handleDiff}>
            对比
          </button>

          {diffResult && (
            <div className="diff-result">
              <div className="diff-stats">
                <span className="added">+{diffResult.statistics.added} 新增</span>
                <span className="removed">-{diffResult.statistics.removed} 删除</span>
                <span className="modified">~{diffResult.statistics.modified} 修改</span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ACLTab({ rules, onAdd, onDelete, onTestPermission, busy }: {
  rules: ACLRule[];
  onAdd: (data: { role: string; scope?: string; permissions?: string[] }) => Promise<void>;
  onDelete: (ruleId: string) => Promise<void>;
  onTestPermission: (principal: { roles: string[] }, action?: string) => Promise<{ summary: { total: number; allowed: number; denied: number }; results: PermissionTestResult[] } | null>;
  busy: boolean;
}) {
  const [addOpen, setAddOpen] = useState(false);
  const [role, setRole] = useState('');
  const [scope, setScope] = useState('*');
  const [permissions, setPermissions] = useState('read');
  const [testRoles, setTestRoles] = useState('reader');
  const [testAction, setTestAction] = useState('read');
  const [testResult, setTestResult] = useState<{ summary: { total: number; allowed: number; denied: number }; results: PermissionTestResult[] } | null>(null);

  const handleAdd = async () => {
    if (!role.trim()) return;
    await onAdd({
      role,
      scope,
      permissions: permissions.split(',').map((p) => p.trim()).filter(Boolean),
    });
    setAddOpen(false);
    setRole('');
    setScope('*');
    setPermissions('read');
  };

  const handleTest = async () => {
    const result = await onTestPermission(
      { roles: testRoles.split(',').map((r) => r.trim()).filter(Boolean) },
      testAction,
    );
    setTestResult(result);
  };

  return (
    <div className="acl-tab">
      <div className="acl-header">
        <h3>ACL 规则</h3>
        <button className="button button--secondary button--small" onClick={() => setAddOpen(!addOpen)}>
          <Plus size={12} />添加规则
        </button>
      </div>

      {addOpen && (
        <div className="acl-form">
          <label>角色<input value={role} onChange={(e) => setRole(e.target.value)} placeholder="reader, editor, admin..." /></label>
          <label>范围<input value={scope} onChange={(e) => setScope(e.target.value)} placeholder="*" /></label>
          <label>权限（逗号分隔）<input value={permissions} onChange={(e) => setPermissions(e.target.value)} placeholder="read,write" /></label>
          <button className="button button--primary button--small" disabled={busy || !role.trim()} onClick={handleAdd}>
            保存
          </button>
        </div>
      )}

      <div className="acl-rule-list">
        {rules.length === 0 ? (
          <p className="empty-hint">暂无 ACL 规则</p>
        ) : rules.map((rule) => (
          <div key={rule.id} className="acl-rule-card">
            <div className="rule-info">
              <strong>{rule.role}</strong>
              <code>{rule.scope}</code>
              <span className="rule-permissions">
                {rule.permissions.map((p) => <span key={p} className="badge">{p}</span>)}
              </span>
            </div>
            <button className="icon-button icon-button--danger" onClick={() => onDelete(rule.id)}>
              <Trash2 size={12} />
            </button>
          </div>
        ))}
      </div>

      <div className="permission-test-section">
        <h4>权限测试</h4>
        <div className="test-form">
          <label>角色（逗号分隔）<input value={testRoles} onChange={(e) => setTestRoles(e.target.value)} /></label>
          <label>操作
            <select value={testAction} onChange={(e) => setTestAction(e.target.value)}>
              <option value="read">read</option>
              <option value="write">write</option>
              <option value="admin">admin</option>
            </select>
          </label>
          <button className="button button--secondary" disabled={busy} onClick={handleTest}>
            <ShieldCheck size={12} />测试权限
          </button>
        </div>

        {testResult && (
          <div className="test-result-panel">
            <p>总计 {testResult.summary.total} 文档 · 允许 {testResult.summary.allowed} · 拒绝 {testResult.summary.denied}</p>
            <div className="permission-results">
              {testResult.results?.map((r: PermissionTestResult) => (
                <div key={r.documentId} className={`permission-item ${r.allowed ? 'allowed' : 'denied'}`}>
                  {r.allowed ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
                  <span>{r.title}</span>
                  {r.matchedRule && <code>{r.matchedRule}</code>}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function SearchTestTab({ snapshots, results, currentRun, statistics, onSearch, onFeedback, onNotify, busy }: {
  snapshots: KnowledgeSnapshot[];
  results: SearchResult[];
  currentRun: SearchRun | null;
  statistics: SearchStatistics | null;
  onSearch: (data: { snapshotId: string; query: string; mode?: SearchMode; principal?: Record<string, unknown>; limit?: number }) => Promise<SearchRun | undefined>;
  onFeedback: (searchRunId: string, chunkId: string, relevance: number, comment?: string) => Promise<void>;
  onNotify: (message: string) => void;
  busy: boolean;
}) {
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<SearchMode>('keyword');
  const [selectedSnapshot, setSelectedSnapshot] = useState('');
  const [limit, setLimit] = useState(20);

  const handleSearch = async () => {
    if (!selectedSnapshot || !query.trim()) return;
    await onSearch({ snapshotId: selectedSnapshot, query, mode, limit });
  };

  const handleFeedback = async (chunkId: string, relevance: number) => {
    const runId = currentRun?.searchRunId ?? (currentRun as { id?: string } | null)?.id;
    const resolvedChunk = chunkId || '';
    if (!runId) {
      onNotify('请先执行检索后再提交反馈');
      return;
    }
    if (!resolvedChunk) {
      onNotify('该结果缺少 chunkId，无法提交反馈');
      return;
    }
    try {
      await onFeedback(runId, resolvedChunk, relevance);
      onNotify(relevance === 1 ? '已标记为相关' : '已标记为不相关');
    } catch (e) {
      onNotify(`反馈失败: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <div className="search-test-tab">
      {statistics && (
        <div className="search-statistics">
          <BarChart3 size={14} />
          <span>总查询: {statistics.totalSearches}</span>
          <span>平均结果: {statistics.averageResults}</span>
          <span>平均拒绝: {statistics.averageDenied}</span>
        </div>
      )}

      <div className="search-form">
        <label>快照
          <select value={selectedSnapshot} onChange={(e) => setSelectedSnapshot(e.target.value)}>
            <option value="">-- 选择快照 --</option>
            {snapshots.map((s) => (
              <option key={s.id} value={s.id}>{s.id} (rev.{s.draftRevision})</option>
            ))}
          </select>
        </label>
        <label>查询
          <textarea rows={3} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="输入检索关键词..." />
        </label>
        <div className="search-options">
          <label>模式
            <select value={mode} onChange={(e) => setMode(e.target.value as SearchMode)}>
              <option value="keyword">关键词</option>
              <option value="semantic">语义</option>
              <option value="hybrid">混合</option>
            </select>
          </label>
          <label>数量限制
            <input type="number" min={1} max={100} value={limit} onChange={(e) => setLimit(Number(e.target.value))} />
          </label>
        </div>
        <button className="button button--primary" disabled={busy || !selectedSnapshot || !query.trim()} onClick={handleSearch}>
          <Search size={12} />执行检索
        </button>
      </div>

      {currentRun && (
        <div className="search-summary">
          <span>模式: {currentRun.mode}</span>
          <span>结果: {currentRun.totalCount}</span>
          <span>拒绝: {currentRun.deniedCount}</span>
          <code>快照摘要: {currentRun.snapshotDigest}</code>
        </div>
      )}

      <div className="search-results">
        {results.length === 0 ? (
          <p className="empty-hint">执行检索以查看结果</p>
        ) : results.map((result, index) => (
          <div key={result.chunkId || index} className="search-result-card">
            <div className="result-header">
              <strong>{result.title}</strong>
              <div className="result-score">
                <div className="relevance-bar" style={{ width: `${(result.score || 0) * 100}%` }} />
                <span>{((result.score || 0) * 100).toFixed(0)}%</span>
              </div>
              <span className="badge">{result.matchType}</span>
            </div>
            <p className="result-content">{result.text}</p>
            <div className="result-footer">
              <code>{result.chunkId || result.locator?.chunk}</code>
              <span>{result.sourceUri}</span>
              <div className="result-actions">
                <button className="icon-button" title="复制" onClick={() => navigator.clipboard.writeText(result.text)}>
                  <Copy size={12} />
                </button>
                <button type="button" className="icon-button" title="相关" onClick={() => handleFeedback(result.chunkId || (result as { id?: string }).id || '', 1)}>
                  <CheckCircle2 size={12} />
                </button>
                <button type="button" className="icon-button" title="不相关" onClick={() => handleFeedback(result.chunkId || (result as { id?: string }).id || '', 0)}>
                  <XCircle size={12} />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default KnowledgeStudio;
