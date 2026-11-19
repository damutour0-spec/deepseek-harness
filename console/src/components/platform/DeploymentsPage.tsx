import { useState } from 'react'
import { ArrowRight, Rocket } from 'lucide-react'
import { Metrics, PageHeading, StatusTag } from './PlatformCommon'
import { post } from '@/api'
import { useFetch } from '@/hooks'
import type { PlatformView } from '@/types/platform'

type Release = { id: string; artifact_id: string; content_digest: string; status: string }
type ReleaseTarget = { id: string; package_release_id: string; runtime_instance_id: string; batch_no: number; desired_action: string; observed_status: string; last_error: string }
type Instance = { id: string; node_id: string; status: string; desired_release_id: string; drift: boolean }

// ==================== 统一部署中心 ====================
export default function DeploymentsPage({ onNavigate, onNotify }: { onNavigate: (v: PlatformView) => void; onNotify: (m: string) => void }) {
  const { data: relData } = useFetch<{ items: Release[] }>('/api/v1/package-releases')
  const { data: tgtData, reload } = useFetch<{ items: ReleaseTarget[] }>('/api/v1/release-targets')
  const { data: instData } = useFetch<{ items: Instance[] }>('/api/v1/runtime-instances')
  const [selected, setSelected] = useState<Release | null>(null)
  const [relId, setRelId] = useState('')
  const [instId, setInstId] = useState('')
  const [batchNo, setBatchNo] = useState('1')
  const releases = relData?.items ?? []
  const targets = tgtData?.items ?? []
  const instances = instData?.items ?? []
  const deployable = releases.filter((r) => ['APPROVED', 'CANARY', 'ONLINE_EVALUATING', 'ROLLOUT', 'ACTIVE'].includes(r.status))
  const active = selected ?? deployable[0] ?? null
  const activeTargets = targets.filter((t) => t.package_release_id === active?.id)

  const addTarget = async () => {
    if (!relId || !instId) return onNotify('请选择发布和实例')
    try {
      await post('/api/v1/release-targets', { packageReleaseId: relId, runtimeInstanceId: instId, batchNo: Number(batchNo) || 1 })
      setRelId(''); setInstId(''); reload()
      onNotify(`已添加部署目标 ${instId} → ${relId}（批次 ${batchNo}）`)
    } catch (e) { onNotify(`添加失败：${(e as Error).message}`) }
  }

  return <section className="platform-page" data-view="deployments">
    <PageHeading workspace="岗位与发布" eyebrow="UNIFIED DEPLOYMENT" title="统一部署中心" description="发布目标 = 发布 × 实例（灰度批次）；节点拉取 Desired 并回传实际 digest，以节点回执为准。" />
    <Metrics items={[{ label: '可部署发布', value: String(deployable.length), note: '已审批/灰度/全量' }, { label: '部署目标', value: String(targets.length), note: '发布 × 实例' }, { label: '实例', value: String(instances.length), note: 'RuntimeInstance' }]} />
    <div className="panel-simple">
      <div className="section-heading"><div><span className="eyebrow">ADD TARGET</span><h3>添加部署目标</h3></div></div>
      <div className="inline-form">
        <select value={relId} onChange={(e) => setRelId(e.target.value)}><option value="">选择发布…</option>{deployable.map((r) => <option key={r.id} value={r.id}>{r.id}</option>)}</select>
        <select value={instId} onChange={(e) => setInstId(e.target.value)}><option value="">选择实例…</option>{instances.map((i) => <option key={i.id} value={i.id}>{i.id}</option>)}</select>
        <input placeholder="批次 batchNo" value={batchNo} onChange={(e) => setBatchNo(e.target.value)} />
        <button className="button button--primary" disabled={!relId || !instId} onClick={addTarget} title={!relId || !instId ? '请先选择发布和实例' : undefined}><Rocket size={14} />下发目标</button>
      </div>
    </div>
    <div className="release-layout">
      <aside className="release-list">
        <div className="browser-section-label">可部署发布 <code>{deployable.length}</code></div>
        {deployable.map((r) => <button key={r.id} className={active?.id === r.id ? 'release-list-item is-active' : 'release-list-item'} onClick={() => setSelected(r)}><div><strong>{r.id}</strong><code>{(r.content_digest ?? '').slice(0, 24)}</code></div><StatusTag value={r.status} /></button>)}
        {!deployable.length && <p className="hint">暂无已审批发布</p>}
      </aside>
      <section className="release-detail">
        {active ? <>
          <div className="release-detail-title"><div><span className="eyebrow">DEPLOYMENT / {active.id}</span><h2>{active.id}</h2><p>Artifact {active.artifact_id}</p></div><StatusTag value={active.status} /></div>
          <div className="panel-simple">
            <div className="section-heading"><div><span className="eyebrow">TARGETS</span><h3>部署目标与回执</h3></div><code>{activeTargets.length} 个</code></div>
            {activeTargets.length ? <table className="data-table"><thead><tr><th>实例</th><th>批次</th><th>动作</th><th>回执状态</th><th>错误</th></tr></thead><tbody>{activeTargets.map((t) => <tr key={t.id}><td className="mono">{t.runtime_instance_id}</td><td>{t.batch_no}</td><td>{t.desired_action}</td><td><StatusTag value={t.observed_status ?? 'pending'} /></td><td className="mono">{t.last_error ?? '—'}</td></tr>)}</tbody></table> : <p className="hint">暂无部署目标，用上方「添加部署目标」下发</p>}
          </div>
          <div className="build-actions"><button className="button button--secondary" onClick={() => onNavigate('fleet')}>查看实例 Desired/Observed<ArrowRight size={13} /></button></div>
        </> : <p className="hint">选择发布查看部署目标。</p>}
      </section>
    </div>
  </section>
}
