import { useState } from 'react'
import { FileText, Plus, Search } from 'lucide-react'
import { StatusTag } from './PlatformCommon'
import type { StudioAsset, StudioDraft, ValidationRun } from './useStudio'

export function StudioAssetBrowser({ kind, assets, activeAsset, drafts, activeDraft, onAsset, onDraft, onCreateAsset, onCreateDraft, busy }: { kind: string; assets: StudioAsset[]; activeAsset: StudioAsset | null; drafts: StudioDraft[]; activeDraft: StudioDraft | null; onAsset: (id: string) => void; onDraft: (id: string) => void; onCreateAsset: (id: string, name: string) => Promise<unknown>; onCreateDraft: () => Promise<unknown>; busy: boolean }) {
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)
  const [id, setId] = useState('')
  const [name, setName] = useState('')
  const visible = assets.filter((item) => `${item.name}${item.id}`.toLowerCase().includes(query.toLowerCase()))
  return <aside className="studio-asset-list"><label><Search size={13} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={`搜索 ${kind}`} aria-label={`搜索 ${kind} 资产`} /></label><div className="studio-list-caption"><span>真实资产与草稿</span><em>{assets.length}</em></div>{visible.map((asset) => <button key={asset.id} className={activeAsset?.id === asset.id ? 'is-active' : ''} onClick={() => onAsset(asset.id)}><FileText size={15} /><span><strong>{asset.name}</strong><code>{asset.id}</code><small>{asset.current_version ?? 'draft'}</small></span></button>)}{activeAsset && <div className="studio-inline-drafts"><div><span>AssetDraft</span><button disabled={busy} onClick={() => void onCreateDraft()}><Plus size={11} />新建</button></div>{drafts.map((draft) => <button key={draft.id} className={activeDraft?.id === draft.id ? 'is-active' : ''} onClick={() => onDraft(draft.id)}><code>{draft.id}</code><small>revision {draft.revision}</small></button>)}</div>}<button className="studio-new-asset" onClick={() => setCreating(!creating)}><Plus size={12} />注册 {kind}</button>{creating && <div className="studio-inline-create"><input aria-label={`新 ${kind} ID`} value={id} onChange={(event) => setId(event.target.value)} placeholder={`${kind.toLowerCase()}.domain.name`} /><input aria-label={`新 ${kind} 名称`} value={name} onChange={(event) => setName(event.target.value)} placeholder="资产名称" /><button className="button button--primary button--small" disabled={busy || !id.trim() || !name.trim()} onClick={() => void onCreateAsset(id.trim(), name.trim()).then(() => { setCreating(false); setId(''); setName('') }).catch(() => {})}>创建</button></div>}<div className="studio-list-note"><FileText size={14} /><p>保存修改会递增 revision；校验与测试记录不会因界面切换而消失。</p></div></aside>
}

export function ValidationEvidence({ runs }: { runs: ValidationRun[] }) {
  const latest = runs[0]
  if (!latest) return <div className="studio-test-empty"><p>尚未运行专项校验。保存草稿后执行，结果会持久化。</p></div>
  return <div className="studio-evidence-list"><div><strong>{latest.id}</strong><StatusTag value={latest.status} /><code>revision {latest.draft_revision}</code></div>{latest.checks.map((item) => <section key={item.key} className={item.passed ? 'is-pass' : item.warning ? 'is-warning' : 'is-fail'}><code>{item.passed ? 'PASS' : item.warning ? 'WARN' : 'FAIL'} · {item.key}</code><p>{item.message}</p></section>)}</div>
}

export function StudioBoundary({ children }: { children: React.ReactNode }) {
  return <aside className="studio-ai-panel"><div className="studio-ai-heading"><div><FileText size={16} /><span><strong>确定性执行边界</strong><small>EVIDENCE BEFORE PUBLISH</small></span></div></div><div className="studio-ai-boundary"><FileText size={14} /><p>{children}</p></div></aside>
}
