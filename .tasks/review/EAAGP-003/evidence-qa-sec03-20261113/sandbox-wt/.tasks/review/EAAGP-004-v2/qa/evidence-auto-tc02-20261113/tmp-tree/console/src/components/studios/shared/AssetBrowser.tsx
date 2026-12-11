import { useState } from 'react'
import { FileText, Plus, Search } from 'lucide-react'
import type { StudioAsset, StudioDraft } from './types'

interface AssetBrowserProps {
  kind: string
  assets: StudioAsset[]
  activeAsset: StudioAsset | null
  drafts: StudioDraft[]
  activeDraft: StudioDraft | null
  onAsset: (id: string) => void
  onDraft: (id: string) => void
  onCreateAsset: (id: string, name: string) => Promise<unknown>
  onCreateDraft: () => Promise<unknown>
  busy: boolean
}

export function AssetBrowser({
  kind,
  assets,
  activeAsset,
  drafts,
  activeDraft,
  onAsset,
  onDraft,
  onCreateAsset,
  onCreateDraft,
  busy,
}: AssetBrowserProps) {
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)
  const [id, setId] = useState('')
  const [name, setName] = useState('')

  const visible = assets.filter((item) =>
    `${item.name}${item.id}`.toLowerCase().includes(query.toLowerCase())
  )

  const handleCreate = async () => {
    if (!id.trim() || !name.trim()) return
    try {
      await onCreateAsset(id.trim(), name.trim())
      setCreating(false)
      setId('')
      setName('')
    } catch {
      // Error handled by parent
    }
  }

  return (
    <aside className="studio-asset-list" aria-label={`${kind} 资产浏览器`}>
      <label>
        <Search size={13} aria-hidden="true" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={`搜索 ${kind}`}
          aria-label={`搜索 ${kind} 资产`}
        />
      </label>

      <div className="studio-list-caption">
        <span>真实资产与草稿</span>
        <em>{assets.length}</em>
      </div>

      {visible.map((asset) => (
        <button
          key={asset.id}
          className={activeAsset?.id === asset.id ? 'is-active' : ''}
          onClick={() => onAsset(asset.id)}
          aria-pressed={activeAsset?.id === asset.id}
        >
          <FileText size={15} aria-hidden="true" />
          <span>
            <strong>{asset.name}</strong>
            <code>{asset.id}</code>
            <small>{asset.current_version ?? 'draft'}</small>
          </span>
        </button>
      ))}

      {activeAsset && (
        <div className="studio-inline-drafts">
          <div>
            <span>AssetDraft</span>
            <button
              disabled={busy}
              onClick={() => void onCreateDraft()}
              aria-label="新建草稿"
            >
              <Plus size={11} aria-hidden="true" />
              新建
            </button>
          </div>
          {drafts.map((draft) => (
            <button
              key={draft.id}
              className={activeDraft?.id === draft.id ? 'is-active' : ''}
              onClick={() => onDraft(draft.id)}
              aria-pressed={activeDraft?.id === draft.id}
            >
              <code>{draft.id}</code>
              <small>revision {draft.revision}</small>
            </button>
          ))}
        </div>
      )}

      <button
        className="studio-new-asset"
        onClick={() => setCreating(!creating)}
        aria-expanded={creating}
      >
        <Plus size={12} aria-hidden="true" />
        注册 {kind}
      </button>

      {creating && (
        <div className="studio-inline-create">
          <input
            aria-label={`新 ${kind} ID`}
            value={id}
            onChange={(event) => setId(event.target.value)}
            placeholder={`${kind.toLowerCase()}.domain.name`}
          />
          <input
            aria-label={`新 ${kind} 名称`}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="资产名称"
          />
          <button
            className="button button--primary button--small"
            disabled={busy || !id.trim() || !name.trim()}
            onClick={handleCreate}
          >
            创建
          </button>
        </div>
      )}

      <div className="studio-list-note">
        <FileText size={14} aria-hidden="true" />
        <p>保存修改会递增 revision；校验与测试记录不会因界面切换而消失。</p>
      </div>
    </aside>
  )
}
