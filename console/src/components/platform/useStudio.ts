/* eslint-disable @typescript-eslint/no-explicit-any */
import { useMemo, useState } from 'react'
import { post, put } from '@/api'
import { useFetch } from '@/hooks'

export type StudioAsset = { id: string; kind: string; name: string; owner: string | null; status: string; current_version: string | null }
export type StudioDraft = { id: string; asset_id: string; revision: number; content: any; updated_at: string; kind?: string; asset_name?: string }
export type StudioCheck = { key: string; passed: boolean; message: string; warning?: boolean }
export type ValidationRun = { id: string; draft_revision: number; content_digest: string; status: string; checks: StudioCheck[]; created_at: string }
export type TestRun = { id: string; draft_revision: number; dataset_version: string; status: string; checks: StudioCheck[]; output: any; created_at: string }
export type StudioData = { draft: StudioDraft; validations: ValidationRun[]; tests: TestRun[]; reviews: Array<{ review_key: string; decision: string; decided_by: string; decided_at: string }>; documents: any[]; snapshots: any[] }
type Page<T> = { items: T[]; nextCursor: string | null }

/** C2：从资产 id 末段推导合法 DSH runtimeToolName；无法推导时回退 read，避免带入 01、空段或大小写非法默认值。 */
export function deriveRuntimeToolName(assetId: string): string {
  const last = String(assetId ?? '').split('.').pop() ?? ''
  const normalized = last
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/^[^a-z]+/, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  return /^[a-z][a-z0-9_-]{0,62}$/.test(normalized) ? normalized : 'read'
}

export function useStudio(kind: string, initialContent: (assetId: string) => any, onNotify: (message: string) => void) {
  // 治理目录按 id 做 keyset 分页。工作室必须让服务端按 kind 过滤，
  // 否则资产总数超过一页后，新建资产会从浏览器列表里"消失"（刷新后无法再选中）。
  const catalog = useFetch<Page<StudioAsset>>(`/api/v1/assets?limit=100&kind=${encodeURIComponent(kind)}`)
  const assets = useMemo(() => (catalog.data?.items ?? []).filter((item) => item.kind.toLowerCase() === kind.toLowerCase()), [catalog.data, kind])
  const [assetId, setAssetId] = useState<string | null>(null)
  const activeAsset = assets.find((item) => item.id === assetId) ?? assets[0] ?? null
  const drafts = useFetch<Page<StudioDraft>>(activeAsset ? `/api/v1/assets/${encodeURIComponent(activeAsset.id)}/drafts` : null)
  const [draftId, setDraftId] = useState<string | null>(null)
  const activeDraft = drafts.data?.items.find((item) => item.id === draftId) ?? drafts.data?.items[0] ?? null
  const studio = useFetch<StudioData>(activeDraft ? `/api/v1/studio/drafts/${encodeURIComponent(activeDraft.id)}` : null)
  const draftKey = activeDraft ? `${activeDraft.id}:${activeDraft.updated_at}` : 'none'
  const [editor, setEditor] = useState<{ key: string; value: any }>({ key: 'none', value: null })
  if (editor.key !== draftKey) setEditor({ key: draftKey, value: activeDraft?.content ?? null })
  const content = editor.value
  const setContent = (update: any) => setEditor((current) => ({ key: draftKey, value: typeof update === 'function' ? update(current.value) : update }))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const refresh = () => { catalog.reload(); drafts.reload(); studio.reload() }
  const run = async <T,>(action: () => Promise<T>, success?: (result: T) => string) => {
    setBusy(true); setError('')
    try { const result = await action(); if (success) onNotify(success(result)); refresh(); return result }
    catch (cause) { const message = cause instanceof Error ? cause.message : String(cause); setError(message); onNotify(`操作失败：${message}`); throw cause }
    finally { setBusy(false) }
  }
  const createAsset = (id: string, name: string) => run(async () => {
    const created = await post<StudioAsset>('/api/v1/assets', { id, kind, name, owner: 'current-user' })
    setAssetId(created.id); setDraftId(null); return created
  }, (created) => `${created.id} 已创建，尚未生成版本`)
  const createDraft = () => activeAsset ? run(async () => {
    const created = await post<StudioDraft>(`/api/v1/assets/${encodeURIComponent(activeAsset.id)}/drafts`, { content: initialContent(activeAsset.id) })
    setDraftId(created.id); return created
  }, (created) => `${created.id} 已保存为真实 AssetDraft`) : Promise.resolve(null)
  const saveDraft = () => {
    if (!activeDraft) return Promise.resolve(null)
    if (JSON.stringify(content) === JSON.stringify(activeDraft.content)) return Promise.resolve(activeDraft)
    return run(() => put<StudioDraft>(`/api/v1/assets/${encodeURIComponent(activeDraft.asset_id)}/drafts/${encodeURIComponent(activeDraft.id)}`, { revision: activeDraft.revision, content }), (updated) => `草稿已保存，revision=${updated.revision}`)
  }
  const validate = () => activeDraft ? run(async () => {
    await saveDraft()
    return post<ValidationRun>(`/api/v1/studio/drafts/${encodeURIComponent(activeDraft.id)}/validate`, {})
  }, (result) => `专项校验 ${result.id}：${result.status}`) : Promise.resolve(null)
  const freeze = (version: string) => activeDraft ? run(async () => {
    const saved = await saveDraft() as StudioDraft
    return post(`/api/v1/studio/drafts/${encodeURIComponent(activeDraft.id)}/freeze`, { revision: saved.revision, version })
  }, (result: any) => `${result.id} 已冻结，等待统一技术评估`) : Promise.resolve(null)
  return { assets, activeAsset, drafts, activeDraft, studio, content, setContent, busy, error, setAssetId, setDraftId, createAsset, createDraft, saveDraft, validate, freeze, refresh, run }
}
