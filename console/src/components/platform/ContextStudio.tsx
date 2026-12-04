import { useMemo, useState } from 'react'
import { Activity, Braces, Clock3, Database, Eye, FileJson, Fingerprint, KeyRound, Layers3, Play, Plus, ShieldCheck, SlidersHorizontal } from 'lucide-react'
import { ApiError, post } from '@/api'
import { useFetch } from '@/hooks'
import { Metrics, PageHeading, StatusTag } from './PlatformCommon'
import { StudioBoundary } from './studio-shared'

type Page<T> = { items: T[]; nextCursor: string | null }
type Provider = {
  id: string; schema_version: string; source_kind: 'request-facts' | 'knowledge-snapshot'
  supported_scopes: string[]; freshness_seconds: number; auth_requirements: { roles?: string[] }
  config: { snapshotId?: string | null }; status: string; created_at: string
}
type ProviderDescription = {
  providerId: string; schemaVersion: string; supportedScopes: string[]; freshness: { seconds: number }
  authRequirements: { roles?: string[] }; sourceKind: string; externalSystemCalled: boolean
}
type ContextItem = {
  key: string; section: string; name: string; text: string; sourceRef: string; sourceVersion?: string
  stable: boolean; contentDigest: string; locator?: unknown; estimatedTokens?: number; truncated?: boolean
}
type ManifestItem = {
  key: string; section: string; name: string; sourceRef: string; sourceVersion: string | null
  stable: boolean; contentDigest: string; estimatedTokens: number; injectedTokens?: number
  injection: 'injected' | 'truncated' | 'omitted' | 'blocked'; reason: string | null
}
type Preview = {
  id: string; principal: { roles?: string[]; scopes?: string[] }; stable_asset_versions: Array<{ section: string; versionId: string }>
  work_context_refs: unknown[]; provider_ids: string[]; manifest: ManifestItem[]; context_hash: string
  status: 'passed' | 'failed'; token_budget: number; estimated_tokens: number; injected_tokens: number
  denied_count: number; trimmed_count: number; observed_at: string; expires_at: string | null; created_at: string
  injected?: ContextItem[]; conflictCount?: number; stableTokens?: number; sensitiveTextStored?: boolean
  tokenSemantics?: string
}
type Asset = { id: string; kind: string; name: string }
type AssetVersion = { id: string; version: string; eval_status: string }
type AccessDecision = { providerId: string; allow: boolean; decision: string; checkedScopes: string[]; resourceContentReturned: boolean }
type ResolveResult = ProviderDescription & { contextItems: ContextItem[]; deniedCount: number; contextHash: string; observedAt: string; expiresAt: string; sourceRefs: unknown[] }

const sectionNames: Record<string, string> = { enterprise: '企业', domain: '领域', role: '岗位', work: '工作', realtime: '实时' }
const split = (value: string) => value.split(',').map((item) => item.trim()).filter(Boolean)
const formatTime = (value?: string | null) => value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—'

function AssetVersionPicker({ section, assets, value, onChange }: { section: string; assets: Asset[]; value: string; onChange: (value: string) => void }) {
  const [assetId, setAssetId] = useState('')
  const detail = useFetch<Asset & { versions: AssetVersion[] }>(assetId ? `/api/v1/assets/${encodeURIComponent(assetId)}` : null)
  return <div className="context-asset-picker"><label>{sectionNames[section]}稳定版本<select aria-label={`${sectionNames[section]}稳定资产`} value={assetId} onChange={(event) => { setAssetId(event.target.value); onChange('') }}><option value="">选择真实资产</option>{assets.map((asset) => <option key={asset.id} value={asset.id}>{asset.name} · {asset.kind}</option>)}</select></label><label>精确 AssetVersion<select aria-label={`${sectionNames[section]} AssetVersion`} value={value} onChange={(event) => onChange(event.target.value)}><option value="">选择不可变版本</option>{detail.data?.versions.map((version) => <option key={version.id} value={version.id}>{version.version} · {version.id}</option>)}</select></label></div>
}

export default function ContextStudio({ mode, onNotify }: { mode: 'providers' | 'preview'; onNotify: (message: string) => void }) {
  const providers = useFetch<Page<Provider>>('/api/v1/context-providers')
  const snapshots = useFetch<Page<{ id: string; source_generation: string; chunk_count: number }>>('/api/v1/knowledge-studio/snapshots')
  const previews = useFetch<Page<Preview>>('/api/v1/context-previews')
  const assets = useFetch<Page<Asset>>('/api/v1/assets?limit=100')
  const [selectedId, setSelectedId] = useState('')
  const providerItems = useMemo(() => providers.data?.items ?? [], [providers.data])
  const activeId = providerItems.some((item) => item.id === selectedId) ? selectedId : providerItems[0]?.id ?? ''
  const activeProvider = providerItems.find((item) => item.id === activeId) ?? null
  const description = useFetch<ProviderDescription>(mode === 'providers' && activeId ? `/api/v1/context-providers/${encodeURIComponent(activeId)}/describe` : null)
  const [roles, setRoles] = useState('reader')
  const [scopes, setScopes] = useState('plant-a')
  const [resourceRoles, setResourceRoles] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [decision, setDecision] = useState<AccessDecision | null>(null)
  const [resolved, setResolved] = useState<ResolveResult | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const PROVIDER_ID_PATTERN = /^cp\.[a-z0-9][a-z0-9.-]{1,120}$/
  const [providerId, setProviderId] = useState('')
  const [sourceKind, setSourceKind] = useState<'request-facts' | 'knowledge-snapshot'>('request-facts')
  const [snapshotId, setSnapshotId] = useState('')
  const [providerScopes, setProviderScopes] = useState('plant-a')
  const [providerRoles, setProviderRoles] = useState('reader')
  const [freshness, setFreshness] = useState(30)
  const [resolveQuery, setResolveQuery] = useState('质量异常')
  const [factsText, setFactsText] = useState('[]')
  const [stable, setStable] = useState<Record<string, string>>({ enterprise: '', domain: '', role: '' })
  const [knowledgeProviderId, setKnowledgeProviderId] = useState('')
  const [workProviderId, setWorkProviderId] = useState('')
  const [realtimeProviderId, setRealtimeProviderId] = useState('')
  const [query, setQuery] = useState('质量异常')
  const [workFacts, setWorkFacts] = useState('[]')
  const [realtimeFacts, setRealtimeFacts] = useState('[]')
  const [tokenBudget, setTokenBudget] = useState(1200)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [historyId, setHistoryId] = useState('')
  const history = useFetch<Preview>(mode === 'preview' && historyId ? `/api/v1/context-previews/${encodeURIComponent(historyId)}` : null)

  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError('')
    try { await action() } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const principal = { roles: split(roles), scopes: split(scopes) }
  const createProvider = () => run(async () => {
    const created = await post<Provider>('/api/v1/context-providers', { id: providerId, sourceKind, supportedScopes: split(providerScopes), freshnessSeconds: freshness, authRequirements: { roles: split(providerRoles) }, config: sourceKind === 'knowledge-snapshot' ? { snapshotId } : {} })
    setSelectedId(created.id); setCreateOpen(false); setProviderId(''); providers.reload(); onNotify(`ContextProvider ${created.id} 已注册`)
  })
  const checkAccess = () => run(async () => {
    if (!activeProvider) throw new Error('请选择 ContextProvider')
    const path = `/api/v1/context-providers/${encodeURIComponent(activeProvider.id)}/check-access`
    const body = { principal, resourceAcl: { roles: split(resourceRoles) } }
    try {
      const result = await post<AccessDecision>(path, body)
      setDecision(result); setResolved(null)
    } catch (cause) {
      const details = cause instanceof ApiError && cause.details && typeof cause.details === 'object' ? cause.details as Partial<AccessDecision> : null
      if (!details || typeof details.allow !== 'boolean' || typeof details.decision !== 'string' || details.resourceContentReturned !== false) throw cause
      setDecision({
        providerId: details.providerId ?? activeProvider.id,
        allow: details.allow,
        decision: details.decision,
        checkedScopes: Array.isArray(details.checkedScopes) ? details.checkedScopes : [],
        resourceContentReturned: false,
      })
      setResolved(null)
    }
  })
  const resolveProvider = () => run(async () => {
    if (!activeProvider) throw new Error('请选择 ContextProvider')
    let facts: unknown[] = []
    if (activeProvider.source_kind === 'request-facts') {
      try { facts = JSON.parse(factsText) } catch { throw new Error('请求事实必须是合法 JSON 数组') }
      if (!Array.isArray(facts)) throw new Error('请求事实必须是 JSON 数组')
    }
    const result = await post<ResolveResult>(`/api/v1/context-providers/${encodeURIComponent(activeProvider.id)}/resolve`, { principal, query: resolveQuery, facts, section: 'realtime' })
    setResolved(result); setDecision(null)
  })
  const compose = () => run(async () => {
    let work: unknown[] = []; let realtime: unknown[] = []
    try { work = JSON.parse(workFacts); realtime = JSON.parse(realtimeFacts) } catch { throw new Error('工作或实时事实必须是合法 JSON 数组') }
    if (!Array.isArray(work) || !Array.isArray(realtime)) throw new Error('事实内容必须使用 JSON 数组')
    const result = await post<Preview>('/api/v1/context-previews', {
      principal,
      stableAssets: Object.entries(stable).filter(([, versionId]) => versionId).map(([section, versionId]) => ({ section, versionId })),
      knowledge: knowledgeProviderId ? { providerId: knowledgeProviderId, query } : undefined,
      workProviderId: workProviderId || undefined, workFacts: work,
      realtimeProviderId: realtimeProviderId || undefined, realtimeFacts: realtime,
      tokenBudget,
    })
    setPreview(result); setHistoryId(''); previews.reload(); onNotify(`${result.id} 已持久化；动态原文仅在本次响应中返回`)
  })
  const knowledgeProviders = providerItems.filter((item) => item.source_kind === 'knowledge-snapshot')
  const factsProviders = providerItems.filter((item) => item.source_kind === 'request-facts')

  return <section className="platform-page" data-view={`context-${mode}`}>
    <PageHeading workspace="知识与上下文" eyebrow="CONTEXT PROVIDER / GOVERNED INJECTION" title={mode === 'providers' ? 'ContextProvider' : '上下文组合与注入预览'} description="按企业、领域、岗位、工作、实时的固定优先级组合真实上下文；权限、时效、来源、预算与摘要都可核验。" action={mode === 'providers' ? '注册 Provider' : '生成组合预览'} onAction={() => mode === 'providers' ? setCreateOpen(!createOpen) : void compose()} />
    <Metrics items={[
      { label: 'ContextProvider', value: String(providerItems.length), note: '真实注册契约' },
      { label: '固定知识快照', value: String(snapshots.data?.items.length ?? 0), note: '不可变检索来源' },
      { label: '持久化预览', value: String(previews.data?.items.length ?? 0), note: '仅存摘要与证据' },
      { label: '固定注入顺序', value: '5 段', note: '企业 → 领域 → 岗位 → 工作 → 实时' },
    ]} />
    <div className="context-principal-bar"><ShieldCheck size={16} /><label>主体角色<input aria-label="上下文主体角色" value={roles} onChange={(event) => setRoles(event.target.value)} placeholder="reader, quality-expert" /></label><label>主体范围<input aria-label="上下文主体范围" value={scopes} onChange={(event) => setScopes(event.target.value)} placeholder="plant-a" /></label><span>角色与范围同时用于 Provider 和资源 ACL 检查</span></div>
    {error && <div className="context-error" role="alert">{error}</div>}

    {mode === 'providers' ? <div className="context-provider-layout">
      <aside className="context-provider-list"><div className="studio-list-caption"><span>已注册 Provider</span><em>{providerItems.length}</em></div>{providerItems.map((item) => <button key={item.id} className={activeId === item.id ? 'is-active' : ''} onClick={() => { setSelectedId(item.id); setDecision(null); setResolved(null) }}><Database size={15} /><span><strong>{item.id}</strong><small>{item.source_kind} · 新鲜度 {item.freshness_seconds}s</small></span></button>)}{!providerItems.length && <div className="context-empty"><Database size={22} /><p>尚无 Provider。注册真实知识快照或请求事实契约后开始。</p></div>}<button className="studio-new-asset" onClick={() => setCreateOpen(!createOpen)}><Plus size={13} />注册 ContextProvider</button></aside>
      <div className="context-provider-detail">
        {createOpen && <div className="context-register-form"><div className="context-section-title"><Plus size={16} /><span><strong>注册真实 Provider 契约</strong><small>知识 Provider 必须绑定已持久化的固定快照</small></span></div><div className="context-form-grid"><label>Provider ID<input aria-label="Provider ID" value={providerId} onChange={(event) => setProviderId(event.target.value)} placeholder="cp.qms.facts" /><small className="field-hint">须符合 cp. 前缀，后接小写字母或数字开头的 [a-z0-9.-]，例如 cp.qms.facts</small>{providerId.length > 0 && !PROVIDER_ID_PATTERN.test(providerId) && <p className="field-error">Provider ID 不符合命名规则，保存前请先修正</p>}</label><label>来源类型<select aria-label="Provider 来源类型" value={sourceKind} onChange={(event) => setSourceKind(event.target.value as typeof sourceKind)}><option value="request-facts">request-facts · 本次请求事实</option><option value="knowledge-snapshot">knowledge-snapshot · 固定知识快照</option></select></label>{sourceKind === 'knowledge-snapshot' && <label>固定知识快照<select aria-label="Provider 知识快照" value={snapshotId} onChange={(event) => setSnapshotId(event.target.value)}><option value="">选择快照</option>{snapshots.data?.items.map((item) => <option key={item.id} value={item.id}>{item.id} · {item.source_generation}</option>)}</select></label>}<label>要求主体角色<input aria-label="Provider 要求角色" value={providerRoles} onChange={(event) => setProviderRoles(event.target.value)} /></label><label>要求主体范围<input aria-label="Provider 要求范围" value={providerScopes} onChange={(event) => setProviderScopes(event.target.value)} /></label><label>新鲜度（秒）<input aria-label="Provider 新鲜度" type="number" min={1} max={86400} value={freshness} onChange={(event) => setFreshness(Number(event.target.value))} /></label></div><button className="button button--primary" disabled={busy || !PROVIDER_ID_PATTERN.test(providerId) || (sourceKind === 'knowledge-snapshot' && !snapshotId)} title={!PROVIDER_ID_PATTERN.test(providerId) ? 'Provider ID 须符合 cp. 前缀的小写命名规则' : undefined} onClick={() => void createProvider()}>保存 Provider 契约</button></div>}
        {activeProvider ? <>
          <div className="context-contract-header"><div><span className="eyebrow">DESCRIBE / {activeProvider.schema_version}</span><h2>{activeProvider.id}</h2><code>{activeProvider.source_kind}{activeProvider.config.snapshotId ? ` · ${activeProvider.config.snapshotId}` : ''}</code></div><StatusTag value={activeProvider.status === 'active' ? '正常' : '暂停'} /></div>
          <div className="context-contract-grid"><dl><div><dt>schemaVersion</dt><dd>{description.data?.schemaVersion ?? '—'}</dd></div><div><dt>supportedScopes</dt><dd>{description.data?.supportedScopes.join(', ') || '无额外限制'}</dd></div><div><dt>freshness</dt><dd>{description.data?.freshness.seconds ?? activeProvider.freshness_seconds} 秒</dd></div><div><dt>authRequirements</dt><dd>{description.data?.authRequirements.roles?.join(', ') || '无额外角色'}</dd></div></dl><div className="context-access-test"><h3><KeyRound size={15} />实际权限检查</h3><label>资源额外要求角色<input aria-label="资源 ACL 角色" value={resourceRoles} onChange={(event) => setResourceRoles(event.target.value)} placeholder="quality-expert" /></label><button className="button button--secondary" disabled={busy} onClick={() => void checkAccess()}><ShieldCheck size={13} />执行 checkAccess</button>{decision && <div className={`context-access-result ${decision.allow ? 'is-allowed' : 'is-denied'}`}><strong>{decision.decision}</strong><span>资源内容返回：{String(decision.resourceContentReturned)}</span><small>本接口只返回决策，不返回资源正文</small></div>}</div></div>
          <div className="context-resolve-test"><div className="context-section-title"><Play size={15} /><span><strong>resolve 契约验证</strong><small>实际读取固定快照或解析本次请求导入事实，不调用未声明外部系统</small></span></div>{activeProvider.source_kind === 'knowledge-snapshot' ? <label>检索查询<input aria-label="Provider resolve 查询" value={resolveQuery} onChange={(event) => setResolveQuery(event.target.value)} /></label> : <label>请求事实 JSON<textarea aria-label="Provider 请求事实" rows={5} value={factsText} onChange={(event) => setFactsText(event.target.value)} /></label>}<button className="button button--primary" disabled={busy} onClick={() => void resolveProvider()}><Play size={13} />执行 resolve</button>{resolved && <div className="context-resolve-result"><div><Fingerprint size={16} /><span><strong>{resolved.contextItems.length} 条可见 · ACL 拒绝 {resolved.deniedCount} 条</strong><code>{resolved.contextHash}</code></span></div><p>observedAt {formatTime(resolved.observedAt)} · expiresAt {formatTime(resolved.expiresAt)} · 来源 {resolved.sourceRefs.length}</p>{resolved.contextItems.map((item) => <article key={item.key}><strong>{item.name}</strong><code>{item.sourceRef}</code><p>{item.text}</p></article>)}</div>}</div>
        </> : !createOpen && <div className="context-empty context-empty--large"><Braces size={28} /><h3>选择或注册 ContextProvider</h3><p>describe、checkAccess 和 resolve 均调用真实治理接口。</p></div>}
      </div>
    </div> : <>
      <div className="context-compose-layout">
        <div className="context-compose-form">
          <div className="context-section-title"><Layers3 size={16} /><span><strong>组合清单</strong><small>稳定段使用精确 AssetVersion，不使用“当前版本”漂移引用</small></span></div>
          {(['enterprise', 'domain', 'role'] as const).map((section) => <AssetVersionPicker key={section} section={section} assets={assets.data?.items ?? []} value={stable[section]} onChange={(versionId) => setStable((current) => ({ ...current, [section]: versionId }))} />)}
          <div className="context-dynamic-group"><h3>工作上下文 · 固定知识证据</h3><label>Knowledge Provider<select aria-label="组合 Knowledge Provider" value={knowledgeProviderId} onChange={(event) => setKnowledgeProviderId(event.target.value)}><option value="">不使用知识 Provider</option>{knowledgeProviders.map((item) => <option key={item.id} value={item.id}>{item.id}</option>)}</select></label><label>知识查询<input aria-label="组合知识查询" value={query} onChange={(event) => setQuery(event.target.value)} /></label></div>
          <div className="context-dynamic-group"><h3>工作事实 · 本次请求导入</h3><label>request-facts Provider<select aria-label="工作事实 Provider" value={workProviderId} onChange={(event) => setWorkProviderId(event.target.value)}><option value="">不使用工作事实 Provider</option>{factsProviders.map((item) => <option key={item.id} value={item.id}>{item.id}</option>)}</select></label><label>工作事实 JSON<textarea aria-label="组合工作事实" rows={6} value={workFacts} onChange={(event) => setWorkFacts(event.target.value)} /></label></div>
          <div className="context-dynamic-group"><h3>实时上下文 · 带时效的观测</h3><label>request-facts Provider<select aria-label="实时事实 Provider" value={realtimeProviderId} onChange={(event) => setRealtimeProviderId(event.target.value)}><option value="">不使用实时事实 Provider</option>{factsProviders.map((item) => <option key={item.id} value={item.id}>{item.id}</option>)}</select></label><label>实时事实 JSON<textarea aria-label="组合实时事实" rows={6} value={realtimeFacts} onChange={(event) => setRealtimeFacts(event.target.value)} /></label></div>
          <label className="context-budget"><SlidersHorizontal size={14} />Token 估算预算<input aria-label="上下文 Token 预算" type="number" min={100} max={100000} value={tokenBudget} onChange={(event) => setTokenBudget(Number(event.target.value))} /></label><button className="button button--primary" disabled={busy || !providerItems.length && !Object.values(stable).some(Boolean)} onClick={() => void compose()}><Play size={14} />生成并保存组合预览</button>
        </div>
        <div className="context-injection-result">
          <div className="context-section-title"><Eye size={16} /><span><strong>实际注入结果</strong><small>稳定规则超预算时失败关闭；低优先级内容先裁剪</small></span></div>
          {preview ? <><div className="context-preview-summary"><StatusTag value={preview.status === 'passed' ? '通过' : '失败'} /><span><strong>{preview.id}</strong><code>{preview.context_hash}</code></span></div><div className="context-preview-stats"><span>估算 {preview.estimated_tokens}</span><span>注入 {preview.injected_tokens}</span><span>拒绝 {preview.denied_count}</span><span>裁剪 {preview.trimmed_count}</span><span>冲突 {preview.conflictCount ?? 0}</span></div><div className="context-sections">{preview.manifest.map((item, index) => <article key={`${item.key}-${index}`} className={`is-${item.injection}`}><header><span>{String(index + 1).padStart(2, '0')} · {sectionNames[item.section]}</span><StatusTag value={item.injection === 'injected' ? '已注入' : item.injection === 'truncated' ? '已裁剪' : item.injection === 'omitted' ? '已省略' : '已阻断'} /></header><strong>{item.name}</strong><code>{item.sourceRef}</code><footer>{item.injectedTokens ?? 0}/{item.estimatedTokens} tokens · {item.contentDigest}{item.reason ? ` · ${item.reason}` : ''}</footer>{preview.injected?.filter((injected) => injected.key === item.key).map((injected) => <pre key={injected.key}>{injected.text}</pre>)}</article>)}</div><div className="context-time-proof"><Clock3 size={14} /><span>observedAt {formatTime(preview.observed_at)}<br />expiresAt {formatTime(preview.expires_at)}</span></div></> : <div className="context-empty context-empty--large"><FileJson size={28} /><h3>尚未生成组合预览</h3><p>选择真实版本与 Provider 后执行。这里展示本次响应的实际注入文本，历史记录只保留证据清单。</p></div>}
        </div>
      </div>
      <div className="context-history"><div className="context-section-title"><Database size={16} /><span><strong>持久化预览记录</strong><small>刷新后仍可读取；不保存动态敏感原文</small></span></div><div className="context-history-list">{previews.data?.items.map((item) => <button key={item.id} className={historyId === item.id ? 'is-active' : ''} onClick={() => setHistoryId(item.id)}><span><strong>{item.id}</strong><code>{item.context_hash}</code></span><em>{item.status} · 注入 {item.injected_tokens} · 拒绝 {item.denied_count}</em></button>)}{!previews.data?.items.length && <p>尚无持久化预览记录。</p>}</div>{history.data && <div className="context-history-detail"><div><Fingerprint size={15} /><strong>{history.data.id}</strong><span>sensitiveTextStored: {String(history.data.sensitiveTextStored)}</span></div><pre>{JSON.stringify({ stableAssetVersions: history.data.stable_asset_versions, workContextRefs: history.data.work_context_refs, providerIds: history.data.provider_ids, contextHash: history.data.context_hash, manifest: history.data.manifest, observedAt: history.data.observed_at, expiresAt: history.data.expires_at }, null, 2)}</pre></div>}</div>
    </>}
    <StudioBoundary>Token 数量是确定性字符估算，不是模型 tokenizer 或模型调用。request-facts 只解析本次请求导入的数据；动态原文仅出现在 resolve / 新建预览的临时响应中，持久化预览只保存引用、摘要、时效和注入证据。</StudioBoundary>
    {busy && <span className="context-busy"><Activity size={13} />正在调用治理接口…</span>}
  </section>
}
