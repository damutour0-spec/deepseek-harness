/* eslint-disable @typescript-eslint/no-explicit-any */
import { useState } from 'react'
import { BookOpen, CheckCircle2, Database, FileCheck2, FileText, Import, Save, Search, ShieldCheck } from 'lucide-react'
import { post } from '@/api'
import { useFetch } from '@/hooks'
import { Metrics, PageHeading, StatusTag } from './PlatformCommon'
import { StudioAssetBrowser, StudioBoundary, ValidationEvidence } from './studio-shared'
import { useStudio } from './useStudio'

type KnowledgeDocument = {
  id: string
  title: string
  source_uri: string
  source_generation: string
  content_digest: string
  content?: string
  metadata?: Record<string, unknown>
  acl?: { roles?: string[]; scopes?: string[] }
}

type KnowledgeSnapshot = {
  id: string
  draft_id: string
  draft_revision: number
  source_generation: string
  content_digest: string
  status: string
  documents?: Array<{
    chunkId: string
    documentId: string
    title: string
    text: string
    textDigest: string
    sourceUri: string
    locator: { parserVersion: string; chunk: number }
  }>
}

type SearchRun = {
  id: string
  snapshotDigest: string
  sourceGeneration: string
  result_count: number
  denied_count: number
  results: Array<{
    chunkId: string
    title: string
    sourceUri: string
    text: string
    textDigest: string
    locator: { parserVersion: string; chunk: number }
    score: number
  }>
}

const knowledgeInitial = () => ({
  schema: {
    description: '面向授权检索的企业知识资产',
    parserVersion: 'text-plain-v1',
    chunkStrategy: { type: 'paragraph', maxChars: 600 },
  },
  deps: [],
  acl: {},
  source: { studio: 'knowledge', studioValidationRequired: true },
})

export default function KnowledgeStudio({ onNotify }: { onNotify: (message: string) => void }) {
  const studio = useStudio('knowledge', knowledgeInitial, onNotify)
  const { activeAsset, activeDraft, content, setContent } = studio
  const [tab, setTab] = useState<'documents' | 'snapshots' | 'search' | 'evidence'>('documents')
  const [documentId, setDocumentId] = useState<string | null>(null)
  const [snapshotId, setSnapshotId] = useState<string | null>(null)
  const [version, setVersion] = useState('1.0.0')
  const [importOpen, setImportOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [sourceUri, setSourceUri] = useState('')
  const [sourceGeneration, setSourceGeneration] = useState('generation-1')
  const [documentText, setDocumentText] = useState('')
  const [documentRoles, setDocumentRoles] = useState('')
  const [query, setQuery] = useState('治理要求')
  const [principalRoles, setPrincipalRoles] = useState('reader')
  const [searchRun, setSearchRun] = useState<SearchRun | null>(null)
  const documents = (studio.studio.data?.documents ?? []) as KnowledgeDocument[]
  const snapshots = (studio.studio.data?.snapshots ?? []) as KnowledgeSnapshot[]
  const selectedDocumentId = documents.some((item) => item.id === documentId) ? documentId : documents[0]?.id ?? null
  const selectedSnapshotId = snapshots.some((item) => item.id === snapshotId) ? snapshotId : snapshots[0]?.id ?? null
  const document = useFetch<KnowledgeDocument>(selectedDocumentId ? `/api/v1/knowledge-studio/documents/${encodeURIComponent(selectedDocumentId)}` : null)
  const snapshot = useFetch<KnowledgeSnapshot>(tab === 'snapshots' && selectedSnapshotId ? `/api/v1/knowledge-studio/snapshots/${encodeURIComponent(selectedSnapshotId)}` : null)

  const update = (key: string, value: unknown) => setContent((current: any) => ({ ...current, schema: { ...current.schema, [key]: value } }))
  const importDocument = () => studio.run(async () => {
    if (!activeDraft) throw new Error('请先选择 Knowledge 草稿')
    const created = await post<KnowledgeDocument>('/api/v1/knowledge-studio/documents', {
      draftId: activeDraft.id,
      title,
      sourceUri,
      sourceGeneration,
      content: documentText,
      metadata: { importedBy: 'Knowledge Studio' },
      acl: { roles: documentRoles.split(',').map((item) => item.trim()).filter(Boolean) },
    })
    setDocumentId(created.id)
    setImportOpen(false)
    setTitle('')
    setSourceUri('')
    setDocumentText('')
    return created
  }, (created) => `${created.id} 已导入并固定来源代次`).catch(() => {})
  const createSnapshot = () => studio.run(async () => {
    const saved = await studio.saveDraft()
    if (!saved) throw new Error('请先保存 Knowledge 草稿')
    const created = await post<KnowledgeSnapshot>('/api/v1/knowledge-studio/snapshots', { draftId: activeDraft!.id, revision: saved.revision })
    setSnapshotId(created.id)
    setTab('snapshots')
    return created
  }, (created) => `${created.id} 已生成固定知识快照`).catch(() => {})
  const search = () => studio.run(async () => {
    if (!selectedSnapshotId) throw new Error('请先生成并选择固定快照')
    const result = await post<SearchRun>('/api/v1/knowledge-studio/search', {
      snapshotId: selectedSnapshotId,
      query,
      principal: { roles: principalRoles.split(',').map((item) => item.trim()).filter(Boolean), scopes: [] },
    })
    setSearchRun(result)
    return result
  }, (result) => `${result.id}：返回 ${result.result_count} 条，ACL 拒绝 ${result.denied_count} 条`).catch(() => {})

  return <section className="platform-page" data-view="knowledge-studio">
    <PageHeading workspace="知识与上下文" eyebrow="KNOWLEDGE / FIXED EVIDENCE SNAPSHOTS" title="Knowledge Studio" description="导入固定来源代次的真实文本，按确定策略切分并生成快照；检索结果携带摘要、定位与 ACL 审计。" action="新建 Knowledge 草稿" onAction={() => void studio.createDraft()} />
    <Metrics items={[
      { label: 'Knowledge 资产', value: String(studio.assets.length), note: '统一资产目录' },
      { label: '导入文档', value: String(documents.length), note: '当前真实草稿' },
      { label: '固定快照', value: String(snapshots.length), note: '来源代次与切分可复现' },
      { label: '当前校验', value: studio.studio.data?.validations[0]?.status ?? '未运行', note: '持久化专项证据' },
    ]} />
    <div className="studio-workspace">
      <StudioAssetBrowser kind="Knowledge" assets={studio.assets} activeAsset={activeAsset} drafts={studio.drafts.data?.items ?? []} activeDraft={activeDraft} onAsset={studio.setAssetId} onDraft={studio.setDraftId} onCreateAsset={studio.createAsset} onCreateDraft={studio.createDraft} busy={studio.busy} />
      <div className="studio-editor">
        <div className="studio-editor-header"><div><span className="eyebrow">SOURCE GENERATION / {activeDraft?.id ?? 'NO DRAFT'}</span><h2>{activeAsset?.name ?? '选择或创建 Knowledge'}</h2><code>revision {activeDraft?.revision ?? '—'} · {content?.schema?.parserVersion ?? '—'}</code></div><StatusTag value={snapshots[0]?.status ?? '尚未固定快照'} /></div>
        <div className="studio-tabs">
          <button className={tab === 'documents' ? 'is-active' : ''} onClick={() => setTab('documents')}><FileText size={13} />文档与切分</button>
          <button className={tab === 'snapshots' ? 'is-active' : ''} onClick={() => setTab('snapshots')}><Database size={13} />固定快照</button>
          <button className={tab === 'search' ? 'is-active' : ''} onClick={() => setTab('search')}><Search size={13} />ACL 检索</button>
          <button className={tab === 'evidence' ? 'is-active' : ''} onClick={() => setTab('evidence')}><ShieldCheck size={13} />校验证据</button>
        </div>
        {!activeDraft || !content ? <div className="studio-test-empty"><BookOpen size={26} /><p>选择真实 Knowledge 草稿，或从当前资产新建。</p></div> : <>
          {tab === 'documents' && <div className="knowledge-document-layout">
            <aside className="knowledge-document-list">
              <div className="studio-list-caption"><span>已导入文档</span><em>{documents.length}</em></div>
              {documents.map((item) => <button key={item.id} className={selectedDocumentId === item.id ? 'is-active' : ''} onClick={() => setDocumentId(item.id)}><FileText size={15} /><span><strong>{item.title}</strong><code>{item.id}</code><small>{item.source_generation}</small></span></button>)}
              <button className="studio-new-asset" onClick={() => setImportOpen(!importOpen)}><Import size={13} />导入真实文本</button>
            </aside>
            <div className="document-preview">
              {importOpen ? <div className="studio-form-workbench">
                <label>文档标题<input aria-label="知识文档标题" value={title} onChange={(event) => setTitle(event.target.value)} /></label>
                <label>来源 URI<input aria-label="知识来源 URI" value={sourceUri} onChange={(event) => setSourceUri(event.target.value)} placeholder="https://… 或内部文档 URI" /></label>
                <div><label>来源代次<input aria-label="知识来源代次" value={sourceGeneration} onChange={(event) => setSourceGeneration(event.target.value)} /></label><label>读取角色（逗号分隔）<input value={documentRoles} onChange={(event) => setDocumentRoles(event.target.value)} placeholder="留空表示无额外角色限制" /></label></div>
                <label>真实文本<textarea aria-label="知识真实文本" rows={9} value={documentText} onChange={(event) => setDocumentText(event.target.value)} /></label>
                <button className="button button--primary" disabled={studio.busy || !title.trim() || !sourceUri.trim() || documentText.trim().length < 20} onClick={() => void importDocument()}><Import size={13} />导入并计算摘要</button>
              </div> : document.data ? <>
                <div className="document-preview-meta"><code>{document.data.source_uri}</code><span>{document.data.source_generation}</span></div>
                <h3>{document.data.title}</h3>
                <p>{document.data.content}</p>
                <dl className="studio-evidence-props"><div><dt>文档摘要</dt><dd><code>{document.data.content_digest}</code></dd></div><div><dt>解析器</dt><dd>{content.schema.parserVersion}</dd></div><div><dt>切分上限</dt><dd>{content.schema.chunkStrategy.maxChars} 字符</dd></div></dl>
              </> : <div className="studio-test-empty"><Import size={25} /><p>导入一份真实文本。相同来源代次才能进入同一个固定快照。</p></div>}
            </div>
          </div>}
          {tab === 'snapshots' && <div className="chunk-workbench">
            <section className="chunk-source"><span className="eyebrow">DETERMINISTIC CHUNKING</span><h3>快照生成契约</h3><label>用途说明<input aria-label="知识用途说明" value={content.schema.description ?? ''} onChange={(event) => update('description', event.target.value)} /></label><label>解析器版本<input aria-label="知识解析器版本" value={content.schema.parserVersion ?? ''} onChange={(event) => update('parserVersion', event.target.value)} /></label><label>每块最大字符<input aria-label="每块最大字符" type="number" min={100} value={content.schema.chunkStrategy.maxChars} onChange={(event) => update('chunkStrategy', { ...content.schema.chunkStrategy, maxChars: Number(event.target.value) })} /></label><button className="button button--primary" disabled={studio.busy || !documents.length} onClick={() => void createSnapshot()}><Database size={13} />生成固定快照</button><p className="deterministic-note">同一快照只能包含一个外部来源代次。切分文本、ACL、解析器版本和定位均随快照持久化。</p></section>
            <section className="chunk-metadata"><span className="eyebrow">FROZEN EVIDENCE</span><h3>快照证据</h3>{snapshots.length > 0 && <select aria-label="选择知识快照" value={selectedSnapshotId ?? ''} onChange={(event) => setSnapshotId(event.target.value)}>{snapshots.map((item) => <option key={item.id} value={item.id}>{item.id} · rev.{item.draft_revision}</option>)}</select>}{snapshot.data ? <><div className="test-success"><CheckCircle2 size={17} /><span><strong>{snapshot.data.status}</strong><small>{snapshot.data.id}</small></span></div><dl><div><dt>来源代次</dt><dd>{snapshot.data.source_generation}</dd></div><div><dt>证据块</dt><dd>{snapshot.data.documents?.length ?? 0}</dd></div><div><dt>快照摘要</dt><dd><code>{snapshot.data.content_digest}</code></dd></div></dl><div className="studio-evidence-list">{snapshot.data.documents?.map((chunk) => <section key={chunk.chunkId}><code>{chunk.chunkId}</code><p>{chunk.text}</p><small>{chunk.locator.parserVersion} · chunk {chunk.locator.chunk} · {chunk.textDigest}</small></section>)}</div></> : <div className="studio-test-empty"><Database size={25} /><p>运行专项校验后生成快照，再在这里查看每个持久化证据块。</p></div>}</section>
          </div>}
          {tab === 'search' && <div className="knowledge-query-bench">
            <section className="knowledge-query-input"><span className="eyebrow">ACL-AWARE RETRIEVAL</span><h3>固定快照检索</h3><label>固定快照<select aria-label="检索快照" value={selectedSnapshotId ?? ''} onChange={(event) => setSnapshotId(event.target.value)}>{!snapshots.length && <option value="">尚无快照</option>}{snapshots.map((item) => <option key={item.id} value={item.id}>{item.id}</option>)}</select></label><label>查询文本<textarea aria-label="知识检索查询" rows={4} value={query} onChange={(event) => setQuery(event.target.value)} /></label><label>调用主体角色（逗号分隔）<input aria-label="检索主体角色" value={principalRoles} onChange={(event) => setPrincipalRoles(event.target.value)} /></label><button className="button button--primary" disabled={studio.busy || !selectedSnapshotId || !query.trim()} onClick={() => void search()}><Search size={13} />执行 ACL 检索</button></section>
            <section className="knowledge-query-results">{searchRun ? <><div><ShieldCheck size={17} /><span><strong>{searchRun.result_count} 条结果 · 拒绝 {searchRun.denied_count} 条</strong><small>{searchRun.id} · 检索记录已持久化</small></span></div>{searchRun.results.map((item) => <article className="knowledge-search-result" key={item.chunkId}><strong>{item.title}</strong><code>{item.chunkId}</code><p>{item.text}</p><small>{item.locator.parserVersion} · chunk {item.locator.chunk} · {item.textDigest}</small></article>)}<footer><ShieldCheck size={13} />被拒绝内容仅计数，不返回标题或正文。快照摘要：{searchRun.snapshotDigest}</footer></> : <div className="studio-test-empty"><Search size={25} /><p>检索仅针对选定的不可变快照执行，并保存主体、结果数和 ACL 拒绝数。</p></div>}</section>
          </div>}
          {tab === 'evidence' && <ValidationEvidence runs={studio.studio.data?.validations ?? []} />}
        </>}
        {activeDraft && <div className="studio-validation-footer"><span>专项校验通过后才能固定快照；冻结版本仍需统一评估与发布。</span><div className="studio-action-cluster"><button className="button button--secondary button--small" disabled={studio.busy} onClick={() => void studio.saveDraft().catch(() => {})}><Save size={12} />保存</button><button className="button button--secondary button--small" disabled={studio.busy} onClick={() => void studio.validate().catch(() => {})}><ShieldCheck size={12} />专项校验</button><input aria-label="知识冻结版本号" value={version} onChange={(event) => setVersion(event.target.value)} /><button className="button button--primary button--small" disabled={studio.busy || !version.trim()} onClick={() => void studio.freeze(version).catch(() => {})}><FileCheck2 size={12} />冻结</button></div></div>}
      </div>
      <StudioBoundary>当前检索是确定性关键词匹配，不声称向量召回或模型重排。每份文档都固定来源代次；快照保留真实文本、ACL、摘要和定位，受 ACL 拒绝的内容不会进入响应。</StudioBoundary>
    </div>
  </section>
}
