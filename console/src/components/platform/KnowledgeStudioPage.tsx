/**
 * Knowledge Studio platform page - integrates the full KnowledgeStudio editor
 * with the shared useStudio asset/draft management.
 */
import { useState, useEffect } from 'react';
import {
  BookOpen, CheckCircle2, Database, FileCheck2, FileText,
  Import, Save, Search, ShieldCheck, Upload, Trash2,
  RefreshCw, Plus, Play, XCircle, BarChart3,
} from 'lucide-react';
import { Metrics, PageHeading, StatusTag } from './PlatformCommon';
import { StudioAssetBrowser, StudioBoundary } from './studio-shared';
import { useStudio } from './useStudio';
import { knowledgeApi } from '../studios/knowledge/knowledgeApi';
import type { KnowledgeDocument, KnowledgeSnapshot, ACLRule, ParserConfig, SearchMode, SearchStatistics, ChunkStrategy, PermissionTestResult, SearchRun, SearchResult } from '../studios/knowledge/types';

type Props = { onNotify: (message: string) => void };
type Tab = 'documents' | 'parser' | 'snapshots' | 'acl' | 'search';

const knowledgeInitial = () => ({
  schema: {
    description: '面向授权检索的企业知识资产',
    parserVersion: 'text-plain-v1',
    chunkStrategy: { type: 'paragraph', maxChars: 600 },
  },
  deps: [],
  acl: {},
  source: { studio: 'knowledge', studioValidationRequired: true },
});

export default function KnowledgeStudioPage({ onNotify }: Props) {
  const studio = useStudio('knowledge', knowledgeInitial, onNotify);
  const { activeAsset, activeDraft, content } = studio;
  const [tab, setTab] = useState<Tab>('documents');
  const [version, setVersion] = useState('1.0.0');
  const [busy] = useState(false);

  const draftId = activeDraft?.id ?? null;
  const documents = (studio.studio.data?.documents ?? []) as KnowledgeDocument[];
  const snapshots = (studio.studio.data?.snapshots ?? []) as KnowledgeSnapshot[];

  return (
    <section className="platform-page" data-view="knowledge-studio">
      <PageHeading
        workspace="知识与上下文"
        eyebrow="KNOWLEDGE / FIXED EVIDENCE SNAPSHOTS"
        title="Knowledge Studio"
        description="导入固定来源代次的真实文本，按确定策略切分并生成快照；检索结果携带摘要、定位与 ACL 审计。"
        action="新建 Knowledge 草稿"
        onAction={() => void studio.createDraft()}
      />
      <Metrics items={[
        { label: 'Knowledge 资产', value: String(studio.assets.length), note: '统一资产目录' },
        { label: '导入文档', value: String(documents.length), note: '当前真实草稿' },
        { label: '固定快照', value: String(snapshots.length), note: '来源代次与切分可复现' },
        { label: '当前校验', value: studio.studio.data?.validations[0]?.status ?? '未运行', note: '持久化专项证据' },
      ]} />
      <div className="studio-workspace">
        <StudioAssetBrowser
          kind="Knowledge"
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
              <span className="eyebrow">SOURCE GENERATION / {activeDraft?.id ?? 'NO DRAFT'}</span>
              <h2>{activeAsset?.name ?? '选择或创建 Knowledge'}</h2>
              <code>revision {activeDraft?.revision ?? '—'} · {content?.schema?.parserVersion ?? '—'}</code>
            </div>
            <StatusTag value={snapshots[0]?.status ?? '尚未固定快照'} />
          </div>

          <div className="studio-tabs">
            <button className={tab === 'documents' ? 'is-active' : ''} onClick={() => setTab('documents')}>
              <FileText size={13} />文档管理
            </button>
            <button className={tab === 'parser' ? 'is-active' : ''} onClick={() => setTab('parser')}>
              <RefreshCw size={13} />解析配置
            </button>
            <button className={tab === 'snapshots' ? 'is-active' : ''} onClick={() => setTab('snapshots')}>
              <Database size={13} />固定快照
            </button>
            <button className={tab === 'acl' ? 'is-active' : ''} onClick={() => setTab('acl')}>
              <ShieldCheck size={13} />ACL 权限
            </button>
            <button className={tab === 'search' ? 'is-active' : ''} onClick={() => setTab('search')}>
              <Search size={13} />检索测试
            </button>
          </div>

          {!activeDraft || !content ? (
            <div className="studio-test-empty">
              <BookOpen size={26} />
              <p>选择真实 Knowledge 草稿，或从当前资产新建。</p>
            </div>
          ) : (
            <>
              {tab === 'documents' && <DocumentManagementPanel draftId={draftId} documents={documents} busy={busy} onNotify={onNotify} onDataChange={() => void studio.refresh()} />}
              {tab === 'parser' && <ParserConfigPanel draftId={draftId} content={content} busy={busy} onNotify={onNotify} />}
              {tab === 'snapshots' && <SnapshotPanel draftId={draftId} snapshots={snapshots} revision={activeDraft.revision} busy={busy} onNotify={onNotify} studioSave={studio.saveDraft} onDataChange={() => void studio.refresh()} />}
              {tab === 'acl' && <ACLPanel draftId={draftId} busy={busy} onNotify={onNotify} />}
              {tab === 'search' && <SearchTestPanel draftId={draftId} snapshots={snapshots} busy={busy} onNotify={onNotify} onDataChange={() => void studio.refresh()} />}
            </>
          )}

          {activeDraft && (
            <div className="studio-validation-footer">
              <span>专项校验通过后才能固定快照；冻结版本仍需统一技术评估与发布。</span>
              <div className="studio-action-cluster">
                <button className="button button--secondary button--small" disabled={busy} onClick={() => void studio.saveDraft().catch(() => {})}>
                  <Save size={12} />保存
                </button>
                <button className="button button--secondary button--small" disabled={busy} onClick={() => void studio.validate().catch(() => {})}>
                  <ShieldCheck size={12} />专项校验
                </button>
                <input aria-label="知识冻结版本号" value={version} onChange={(e) => setVersion(e.target.value)} />
                <button className="button button--primary button--small" disabled={busy || !version.trim()} onClick={() => void studio.freeze(version).catch(() => {})}>
                  <FileCheck2 size={12} />冻结
                </button>
              </div>
            </div>
          )}
        </div>
        <StudioBoundary>
          当前检索是确定性关键词匹配，不声称向量召回或模型重排。每份文档都固定来源代次；快照保留真实文本、ACL、摘要和定位，受 ACL 拒绝的内容不会进入响应。
        </StudioBoundary>
      </div>
    </section>
  );
}

function DocumentManagementPanel({ draftId, documents, busy, onNotify, onDataChange }: { draftId: string | null; documents: KnowledgeDocument[]; busy: boolean; onNotify: (msg: string) => void; onDataChange: () => void }) {
  const [docs, setDocs] = useState<KnowledgeDocument[]>(documents);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [url, setUrl] = useState('');
  const [selectedDoc, setSelectedDoc] = useState<KnowledgeDocument | null>(null);
  const [sourceGeneration, setSourceGeneration] = useState('');
  const [aclRoles, setAclRoles] = useState('');
  const [aclDraft, setAclDraft] = useState('');

  useEffect(() => {
    if (!draftId) return;
    knowledgeApi.getDocuments(draftId).then((r) => setDocs(r.items)).catch(() => {});
  }, [draftId]);

  const aclRoleList = (value: string) => value.split(',').map((role) => role.trim()).filter(Boolean);

  const selectDocument = (doc: KnowledgeDocument) => {
    setSelectedDoc(doc);
    setAclDraft((doc.acl?.roles ?? []).join(', '));
  };

  const handleUpload = async () => {
    if (!draftId || !title.trim() || content.trim().length < 20) return;
    try {
      const roles = aclRoleList(aclRoles);
      const doc = await knowledgeApi.uploadDocument(draftId, {
        title,
        content,
        fileName: `${title}.txt`,
        sourceGeneration: sourceGeneration.trim() || undefined,
        acl: roles.length ? { roles } : {},
      });
      setDocs([...docs, doc]);
      onDataChange();
      setUploadOpen(false);
      setTitle('');
      setContent('');
      setSourceGeneration('');
      setAclRoles('');
      onNotify(`${doc.id} 已上传`);
    } catch (e) {
      onNotify(`上传失败: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleUpdateAcl = async () => {
    if (!draftId || !selectedDoc) return;
    try {
      const updated = await knowledgeApi.updateDocumentAcl(draftId, selectedDoc.id, { acl: { roles: aclRoleList(aclDraft) } });
      const next = { ...selectedDoc, acl: updated.acl };
      setDocs(docs.map((doc) => doc.id === selectedDoc.id ? next : doc));
      setSelectedDoc(next);
      onNotify('文档 ACL 已更新，后续快照将使用新规则');
    } catch (e) {
      onNotify(`更新 ACL 失败: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleImportUrl = async () => {
    if (!draftId || !url.trim()) return;
    try {
      const result = await knowledgeApi.importFromUrl(draftId, { url });
      if (result.document) setDocs([...docs, result.document]);
      onDataChange();
      setImportOpen(false);
      setUrl('');
      onNotify(`已从 ${url} 导入`);
    } catch (e) {
      onNotify(`导入失败: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleDelete = async (docId: string) => {
    if (!draftId) return;
    try {
      await knowledgeApi.deleteDocument(draftId, docId);
      setDocs(docs.filter((d) => d.id !== docId));
      if (selectedDoc?.id === docId) setSelectedDoc(null);
      onDataChange();
      onNotify('文档已删除');
    } catch (e) {
      onNotify(`删除失败: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleReparse = async (docId: string) => {
    if (!draftId) return;
    try {
      const result = await knowledgeApi.reparseDocument(draftId, docId);
      onNotify(`重新解析完成，${result?.chunkCount ?? 0} 块`);
    } catch (e) {
      onNotify(`解析失败: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <div className="knowledge-document-layout">
      <aside className="knowledge-document-list">
        <div className="studio-list-caption">
          <span>已导入文档</span>
          <em>{docs.length}</em>
        </div>
        {docs.map((doc) => (
          <button key={doc.id} className={selectedDoc?.id === doc.id ? 'is-active' : ''} onClick={() => selectDocument(doc)}>
            <FileText size={15} />
            <span>
              <strong>{doc.title}</strong>
              <code>{doc.id}</code>
              <small>{doc.sourceGeneration}</small>
            </span>
          </button>
        ))}
        <div className="document-action-buttons">
          <button className="studio-new-asset" onClick={() => { setUploadOpen(!uploadOpen); setImportOpen(false); }}>
            <Upload size={13} />上传文档
          </button>
          <button className="studio-new-asset" onClick={() => { setImportOpen(!importOpen); setUploadOpen(false); }}>
            <Import size={13} />URL 导入
          </button>
        </div>
      </aside>

      <div className="document-preview">
        {uploadOpen && (
          <div className="studio-form-workbench">
            <label>文档标题<input aria-label="上传文档标题" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
            <label>文档内容<textarea aria-label="上传文档内容" rows={10} value={content} onChange={(e) => setContent(e.target.value)} placeholder="粘贴文档内容（至少 20 字符）..." /></label>
            <div className="form-row">
              <label>来源代次（可选）<input aria-label="上传文档来源代次" value={sourceGeneration} onChange={(e) => setSourceGeneration(e.target.value)} placeholder="留空则自动生成" /></label>
              <label>ACL 角色（逗号分隔，可选）<input aria-label="上传文档 ACL 角色" value={aclRoles} onChange={(e) => setAclRoles(e.target.value)} placeholder="quality-expert" /></label>
            </div>
            <button className="button button--primary" disabled={busy || !title.trim() || content.trim().length < 20} onClick={handleUpload}>
              <Upload size={13} />上传并解析
            </button>
          </div>
        )}

        {importOpen && (
          <div className="studio-form-workbench">
            <label>URL<input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://..." /></label>
            <button className="button button--primary" disabled={busy || !url.trim()} onClick={handleImportUrl}>
              <Import size={13} />导入
            </button>
          </div>
        )}

        {selectedDoc ? (
          <div className="document-detail">
            <h3>{selectedDoc.title}</h3>
            <div className="document-preview-meta">
              <code>{selectedDoc.sourceUri}</code>
              <span>{selectedDoc.sourceGeneration}</span>
            </div>
            <dl className="studio-evidence-props">
              <div><dt>文档摘要</dt><dd><code>{selectedDoc.contentDigest}</code></dd></div>
              <div><dt>解析状态</dt><dd><span className={`badge badge--${selectedDoc.parseStatus}`}>{selectedDoc.parseStatus}</span></dd></div>
              {selectedDoc.chunkCount !== undefined && <div><dt>分块数</dt><dd>{selectedDoc.chunkCount}</dd></div>}
              <div><dt>ACL 角色</dt><dd>{selectedDoc.acl?.roles?.join(', ') || '未限制'}</dd></div>
            </dl>
            <div className="document-acl-editor">
              <label>更新 ACL 角色（逗号分隔）
                <input aria-label="更新文档 ACL 角色" value={aclDraft} onChange={(e) => setAclDraft(e.target.value)} placeholder="quality-expert" />
              </label>
              <button className="button button--secondary button--small" onClick={handleUpdateAcl}>
                <ShieldCheck size={12} />保存 ACL
              </button>
            </div>
            <div className="document-actions-row">
              <button className="button button--secondary button--small" onClick={() => handleReparse(selectedDoc.id)}>
                <RefreshCw size={12} />重新解析
              </button>
              <button className="button button--danger button--small" onClick={() => handleDelete(selectedDoc.id)}>
                <Trash2 size={12} />删除
              </button>
            </div>
          </div>
        ) : !uploadOpen && !importOpen ? (
          <div className="studio-test-empty">
            <BookOpen size={25} />
            <p>选择文档查看详情，或上传/导入新文档。</p>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function ParserConfigPanel({ draftId, busy, onNotify }: { draftId: string | null; content: Record<string, unknown>; busy: boolean; onNotify: (msg: string) => void }) {
  const [configs, setConfigs] = useState<ParserConfig[]>([]);
  const [chunkStrategy, setChunkStrategy] = useState('paragraph');
  const [maxChars, setMaxChars] = useState<number>(1200);
  const [testContent, setTestContent] = useState('');
  const [testResult, setTestResult] = useState<{ chunkCount: number; estimatedTokens?: number; chunks?: Array<{ index: number; length: number; text: string }> } | null>(null);

  useEffect(() => {
    if (!draftId) return;
    knowledgeApi.getParserConfigs(draftId).then((r) => setConfigs(r.items)).catch(() => {});
  }, [draftId]);

  const handleSave = async () => {
    if (!draftId) return;
    try {
      await knowledgeApi.createParserConfig(draftId, {
        parserType: 'default',
        chunkStrategy: { strategy: chunkStrategy as ChunkStrategy, maxChars },
      });
      const result = await knowledgeApi.getParserConfigs(draftId);
      setConfigs(result.items);
      onNotify('解析配置已保存');
    } catch (e) {
      onNotify(`保存失败: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleTest = async () => {
    if (!draftId || !testContent.trim()) return;
    try {
      const result = await knowledgeApi.testParser(draftId, { content: testContent });
      setTestResult(result);
    } catch (e) {
      onNotify(`测试失败: ${e instanceof Error ? e.message : String(e)}`);
    }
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

function SnapshotPanel({ draftId, snapshots, revision, busy, onNotify, studioSave, onDataChange }: {
  draftId: string | null;
  snapshots: KnowledgeSnapshot[];
  revision: number;
  busy: boolean;
  onNotify: (msg: string) => void;
  studioSave: () => Promise<unknown>;
  onDataChange: () => void;
}) {
  const [snaps, setSnaps] = useState<KnowledgeSnapshot[]>(snapshots);
  const [description, setDescription] = useState('');
  const [selectedSnapshot, setSelectedSnapshot] = useState<KnowledgeSnapshot | null>(null);
  const [diffResult, setDiffResult] = useState<{ statistics: { added: number; removed: number; modified: number }; added: unknown[]; removed: unknown[]; modified: unknown[] } | null>(null);
  const [compareId, setCompareId] = useState('');

  useEffect(() => {
    if (!draftId) return;
    knowledgeApi.getSnapshots(draftId).then((r) => setSnaps(r.items)).catch(() => {});
  }, [draftId]);

  const handleCreate = async () => {
    if (!draftId) return;
    try {
      // saveDraft 可能递增 revision；快照必须绑定保存后的最新 revision。
      const saved = await studioSave() as { revision?: number } | null;
      const snapshot = await knowledgeApi.createSnapshot(draftId, { revision: saved?.revision ?? revision, description: description || undefined });
      if (snapshot) {
        setSnaps([snapshot, ...snaps]);
        setSelectedSnapshot(snapshot);
      }
      setDescription('');
      onDataChange();
      onNotify(`快照 ${snapshot?.id} 已生成`);
    } catch (e) {
      onNotify(`创建失败: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleDiff = async () => {
    if (!selectedSnapshot || !compareId) return;
    try {
      const result = await knowledgeApi.getSnapshotDiff(selectedSnapshot.id, compareId);
      setDiffResult(result);
    } catch (e) {
      onNotify(`对比失败: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <div className="chunk-workbench">
      <section className="chunk-source">
        <span className="eyebrow">DETERMINISTIC CHUNKING</span>
        <h3>快照生成契约</h3>
        <label>用途说明
          <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="快照描述..." />
        </label>
        <button className="button button--primary" disabled={busy || !draftId} onClick={handleCreate}>
          <Database size={13} />生成固定快照
        </button>
        <p className="deterministic-note">同一快照只能包含一个外部来源代次。切分、ACL、解析器版本和定位均随快照持久化。</p>
      </section>

      <section className="chunk-metadata">
        <span className="eyebrow">FROZEN EVIDENCE</span>
        <h3>快照列表</h3>
        {snaps.length > 0 && (
          <select aria-label="选择知识快照" value={selectedSnapshot?.id ?? ''} onChange={(e) => setSelectedSnapshot(snaps.find((s) => s.id === e.target.value) ?? null)}>
            {snaps.map((item) => <option key={item.id} value={item.id}>{item.id} · rev.{item.draftRevision}</option>)}
          </select>
        )}
        {selectedSnapshot && (
          <div className="snapshot-detail">
            <div className="test-success">
              <CheckCircle2 size={17} />
              <span>
                <strong>{selectedSnapshot.status}</strong>
                <small>{selectedSnapshot.id}</small>
              </span>
            </div>
            <dl>
              <div><dt>来源代次</dt><dd>{selectedSnapshot.sourceGeneration}</dd></div>
              <div><dt>证据块</dt><dd>{selectedSnapshot.chunkCount ?? selectedSnapshot.documents?.length ?? 0}</dd></div>
              <div><dt>快照摘要</dt><dd><code>{selectedSnapshot.contentDigest}</code></dd></div>
            </dl>
          </div>
        )}

        {snaps.length > 1 && (
          <div className="snapshot-diff-section">
            <h4>快照对比</h4>
            <select value={compareId} onChange={(e) => setCompareId(e.target.value)}>
              <option value="">-- 选择对比快照 --</option>
              {snaps.filter((s) => s.id !== selectedSnapshot?.id).map((s) => (
                <option key={s.id} value={s.id}>{s.id}</option>
              ))}
            </select>
            <button className="button button--secondary button--small" disabled={!compareId} onClick={handleDiff}>对比</button>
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
      </section>
    </div>
  );
}

function ACLPanel({ draftId, busy, onNotify }: { draftId: string | null; busy: boolean; onNotify: (msg: string) => void }) {
  const [rules, setRules] = useState<ACLRule[]>([]);
  const [addOpen, setAddOpen] = useState(false);
  const [role, setRole] = useState('');
  const [scope, setScope] = useState('*');
  const [permissions, setPermissions] = useState('read');
  const [testRoles, setTestRoles] = useState('reader');
  const [testAction, setTestAction] = useState('read');
  const [testResult, setTestResult] = useState<{ summary: { total: number; allowed: number; denied: number }; results: PermissionTestResult[] } | null>(null);

  useEffect(() => {
    if (!draftId) return;
    knowledgeApi.getACLRules(draftId).then((r) => setRules(r.items)).catch(() => {});
  }, [draftId]);

  const handleAdd = async () => {
    if (!draftId || !role.trim()) return;
    try {
      const rule = await knowledgeApi.addACLRule(draftId, {
        role,
        scope,
        permissions: permissions.split(',').map((p) => p.trim()).filter(Boolean),
      });
      setRules([...rules, rule]);
      setAddOpen(false);
      setRole('');
      setScope('*');
      setPermissions('read');
      onNotify('ACL 规则已添加');
    } catch (e) {
      onNotify(`添加失败: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleDelete = async (ruleId: string) => {
    if (!draftId) return;
    try {
      await knowledgeApi.deleteACLRule(draftId, ruleId);
      setRules(rules.filter((r) => r.id !== ruleId));
      onNotify('规则已删除');
    } catch (e) {
      onNotify(`删除失败: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleTestPermission = async () => {
    if (!draftId) return;
    try {
      const result = await knowledgeApi.testPermission(draftId, {
        principal: { roles: testRoles.split(',').map((r) => r.trim()).filter(Boolean) },
        action: testAction,
      });
      setTestResult(result);
    } catch (e) {
      onNotify(`测试失败: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <div className="knowledge-acl-panel">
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
          <button className="button button--primary button--small" disabled={busy || !role.trim()} onClick={handleAdd}>保存</button>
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
            <button className="icon-button icon-button--danger" onClick={() => handleDelete(rule.id)}>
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
          <button className="button button--secondary" disabled={busy} onClick={handleTestPermission}>
            <ShieldCheck size={12} />测试权限
          </button>
        </div>
        {testResult && (
          <div className="test-result-panel">
            <p>总计 {testResult.summary.total} · 允许 {testResult.summary.allowed} · 拒绝 {testResult.summary.denied}</p>
            {testResult.results?.map((r: PermissionTestResult) => (
              <div key={r.documentId} className={`permission-item ${r.allowed ? 'allowed' : 'denied'}`}>
                {r.allowed ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
                <span>{r.title}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function SearchTestPanel({ draftId, snapshots, busy, onNotify, onDataChange }: { draftId: string | null; snapshots: KnowledgeSnapshot[]; busy: boolean; onNotify: (msg: string) => void; onDataChange?: () => void }) {
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<SearchMode>('keyword');
  const [selectedSnapshot, setSelectedSnapshot] = useState('');
  const [limit, setLimit] = useState(20);
  const [searchRun, setSearchRun] = useState<SearchRun | null>(null);
  const [statistics, setStatistics] = useState<SearchStatistics | null>(null);

  useEffect(() => {
    if (!draftId) return;
    knowledgeApi.getSearchStatistics(draftId).then(setStatistics).catch(() => {});
  }, [draftId]);

  const handleSearch = async () => {
    if (!draftId || !selectedSnapshot || !query.trim()) return;
    try {
      const result = await knowledgeApi.search(draftId, {
        snapshotId: selectedSnapshot,
        query,
        mode,
        limit,
        principal: { roles: ['reader'] },
      });
      const normalized = {
        ...result,
        searchRunId: result.searchRunId ?? (result as { id?: string }).id ?? '',
        results: (result.results ?? []).map((item) => ({
          ...item,
          chunkId: item.chunkId || (item as { id?: string }).id || '',
        })),
      };
      setSearchRun(normalized);
      knowledgeApi.getSearchStatistics(draftId).then(setStatistics).catch(() => {});
      onDataChange?.();
      onNotify(`检索完成: ${normalized.totalCount} 条结果`);
    } catch (e) {
      onNotify(`检索失败: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleFeedback = async (chunkId: string, relevance: number) => {
    const runId = searchRun?.searchRunId;
    if (!runId) {
      onNotify('请先执行检索后再提交反馈');
      return;
    }
    if (!chunkId) {
      onNotify('该结果缺少 chunkId，无法提交反馈');
      return;
    }
    try {
      await knowledgeApi.submitFeedback(runId, chunkId, relevance);
      knowledgeApi.getSearchStatistics(draftId!).then(setStatistics).catch(() => {});
      onNotify(relevance === 1 ? '已标记为相关' : '已标记为不相关');
    } catch (e) {
      onNotify(`反馈失败: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <div className="knowledge-query-bench">
      {statistics && (
        <div className="search-statistics">
          <BarChart3 size={14} />
          <span>总查询: {statistics.totalSearches}</span>
          <span>平均结果: {statistics.averageResults}</span>
          <span>平均拒绝: {statistics.averageDenied}</span>
        </div>
      )}

      <section className="knowledge-query-input">
        <span className="eyebrow">ACL-AWARE RETRIEVAL</span>
        <h3>固定快照检索</h3>
        <label>固定快照
          <select value={selectedSnapshot} onChange={(e) => setSelectedSnapshot(e.target.value)}>
            {!snapshots.length && <option value="">尚无快照</option>}
            {snapshots.map((item) => <option key={item.id} value={item.id}>{item.id}</option>)}
          </select>
        </label>
        <label>查询文本
          <textarea rows={4} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="输入检索关键词..." />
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
          <Search size={13} />执行 ACL 检索
        </button>
      </section>

      <section className="knowledge-query-results">
        {searchRun ? (
          <>
            <div>
              <ShieldCheck size={17} />
              <span>
                <strong>{searchRun.totalCount} 条结果 · 拒绝 {searchRun.deniedCount} 条</strong>
                <small>{searchRun.searchRunId} · 模式: {searchRun.mode}</small>
              </span>
            </div>
            {searchRun.results?.map((item: SearchResult, index: number) => (
              <article className="knowledge-search-result" key={item.chunkId || index}>
                <strong>{item.title}</strong>
                <code>{item.chunkId || item.locator?.chunk}</code>
                <p>{item.text}</p>
                <div className="result-footer">
                  <span className="relevance-score">{((item.score || 0) * 100).toFixed(0)}%</span>
                  <span className="badge">{item.matchType}</span>
                  <button type="button" className="icon-button" title="相关" onClick={() => handleFeedback(item.chunkId || (item as { id?: string }).id || '', 1)}>
                    <CheckCircle2 size={12} />
                  </button>
                  <button type="button" className="icon-button" title="不相关" onClick={() => handleFeedback(item.chunkId || (item as { id?: string }).id || '', 0)}>
                    <XCircle size={12} />
                  </button>
                </div>
              </article>
            ))}
            <footer>
              <ShieldCheck size={13} />
              被拒绝内容仅计数，不返回标题或正文。快照摘要：{searchRun.snapshotDigest}
            </footer>
          </>
        ) : (
          <div className="studio-test-empty">
            <Search size={25} />
            <p>检索仅针对选定的不可变快照执行，并保存主体、结果数和 ACL 拒绝数。</p>
          </div>
        )}
      </section>
    </div>
  );
}
