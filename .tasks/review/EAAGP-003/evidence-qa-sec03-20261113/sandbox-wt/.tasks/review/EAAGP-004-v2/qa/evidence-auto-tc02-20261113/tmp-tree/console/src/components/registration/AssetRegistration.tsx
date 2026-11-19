import { useState } from 'react'
import { ArrowRight, X } from 'lucide-react'
import type { AssetItem, AssetType } from '@/types/assets'
import { post } from '@/api'

export type RegistrationAssetType = Extract<AssetType, 'MCP' | 'Skill' | 'Schema' | 'Ontology' | 'SourceModel' | 'Mapping' | 'Knowledge' | 'Context' | 'Prompt'>

export default function AssetRegistration({ initialType, onClose, onComplete }: { initialType: RegistrationAssetType; onClose: () => void; onComplete: (asset: AssetItem) => void; onNotify: (message: string) => void }) {
  const [type, setType] = useState<RegistrationAssetType>(initialType)
  const [id, setId] = useState('')
  const [name, setName] = useState('')
  const [owner, setOwner] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async () => {
    setBusy(true); setError('')
    try {
      const created = await post<{ id: string; name: string; kind: string; owner: string | null }>('/api/v1/assets', { id: id.trim(), kind: type, name: name.trim(), owner: owner.trim() || null })
      onComplete({ id: created.id, key: created.id, name: created.name, type: created.kind as AssetType, owner: created.owner ?? '—', version: '未创建版本', status: 'draft', dependencies: 0, downstream: 0, updatedAt: new Date().toISOString(), description: '已通过治理 API 创建 AssetDefinition；尚未创建 AssetVersion。', classification: '内部' })
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  return <div className="modal-backdrop registration-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <form className="create-modal registration-modal" onSubmit={(event) => { event.preventDefault(); void submit() }}>
      <div className="modal-header registration-header"><div><span className="eyebrow">ASSET DEFINITION / REAL API</span><h2>注册资产</h2><p>只创建真实 AssetDefinition；不会在浏览器中伪造校验、版本或发布记录。</p></div><button type="button" className="icon-button" onClick={onClose} aria-label="关闭注册"><X size={18} /></button></div>
      <div className="registration-body"><div className="form-grid registration-form-grid">
        <label>资产类型<select value={type} onChange={(event) => setType(event.target.value as RegistrationAssetType)}>{['MCP', 'Skill', 'Schema', 'Ontology', 'SourceModel', 'Mapping', 'Knowledge', 'Context', 'Prompt'].map((item) => <option key={item}>{item}</option>)}</select></label>
        <label>负责人<input value={owner} onChange={(event) => setOwner(event.target.value)} /></label>
        <label className="form-grid__full">资产 ID<input required pattern="[a-z0-9][a-z0-9.\-]+" value={id} onChange={(event) => setId(event.target.value)} placeholder="schema.quality.example" /></label>
        <label className="form-grid__full">名称<input required value={name} onChange={(event) => setName(event.target.value)} /></label>
      </div>{error && <p className="field-error" role="alert">{error}</p>}</div>
      <div className="modal-actions registration-actions"><button type="button" className="button button--text" onClick={onClose}>取消</button><button type="submit" className="button button--primary" disabled={busy || !id.trim() || !name.trim()}>{busy ? '正在提交…' : '创建 AssetDefinition'}<ArrowRight size={13} /></button></div>
    </form>
  </div>
}
