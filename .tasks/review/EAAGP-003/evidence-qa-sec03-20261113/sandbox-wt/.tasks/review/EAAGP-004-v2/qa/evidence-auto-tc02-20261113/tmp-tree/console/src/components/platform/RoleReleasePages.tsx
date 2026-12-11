import { useState } from 'react'
import { CheckCircle2, FileCheck2, GitBranch, PackageCheck, Pause, Play, Rocket, ShieldCheck, TerminalSquare, X } from 'lucide-react'
import { Metrics, PageHeading, StatusTag } from './PlatformCommon'
import type { PlatformView } from '@/types/platform'
import { post } from '@/api'
import { useFetch } from '@/hooks'

type Role = { id: string; name: string; status: string }
type RolePackage = { id: string; role_id: string; version_label: string; content_digest: string; status: string }
type BuildArtifact = { id: string; role_package_id: string; runtime_version: string; content_digest: string }
type Release = { id: string; artifact_id: string; content_digest: string; status: string; signature: string; paused_from_status: string }

// ==================== RolePackage 岗位包 ====================
export function RolePackagesPage({ onNotify }: { onNotify: (m: string) => void }) {
  const { data: rolesData, reload: reloadRoles } = useFetch<{ items: Role[] }>('/api/v1/roles')
  const { data: pkgsData, reload: reloadPkgs } = useFetch<{ items: RolePackage[] }>('/api/v1/role-packages')
  const [newRoleId, setNewRoleId] = useState('')
  const [newRoleName, setNewRoleName] = useState('')
  const [pkgRoleId, setPkgRoleId] = useState('')
  const [pkgVersion, setPkgVersion] = useState('1.0.0')
  const roles = rolesData?.items ?? []
  const packages = pkgsData?.items ?? []

  const createRole = async () => {
    if (!newRoleId.trim()) return onNotify('请填写岗位 id')
    try {
      await post('/api/v1/roles', { id: newRoleId.trim(), name: newRoleName || newRoleId.trim() })
      setNewRoleId(''); setNewRoleName(''); reloadRoles()
      onNotify(`已创建岗位 ${newRoleId.trim()}`)
    } catch (e) { onNotify(`创建失败：${(e as Error).message}`) }
  }
  const createPackage = async () => {
    if (!pkgRoleId) return onNotify('请选择岗位')
    try {
      const r = await post<{ id: string }>(`/api/v1/roles/${pkgRoleId}/packages`, { versionLabel: pkgVersion })
      setPkgVersion('1.0.0'); reloadPkgs()
      onNotify(`已组装岗位包 ${r.id}`)
    } catch (e) { onNotify(`组装失败：${(e as Error).message}`) }
  }

  return <section className="platform-page" data-view="role-packages">
    <PageHeading workspace="岗位与发布" eyebrow="ROLE PACKAGE" title="RolePackage 岗位包" description="冻结全部资产版本、策略与评测要求，形成 Runtime 中立的不可变组合。" />
    <Metrics items={[{ label: '岗位', value: String(roles.length), note: 'RoleDefinition' }, { label: '岗位包', value: String(packages.length), note: '不可变快照' }, { label: '下一步', value: '构建', note: 'PackageCompiler' }]} />
    <div className="panel-simple">
      <div className="section-heading"><div><span className="eyebrow">CREATE</span><h3>新建岗位</h3></div></div>
      <div className="inline-form">
        <input placeholder="岗位 id（role.quality-anomaly）" value={newRoleId} onChange={(e) => setNewRoleId(e.target.value)} />
        <input placeholder="名称" value={newRoleName} onChange={(e) => setNewRoleName(e.target.value)} />
        <button className="button button--primary" onClick={createRole}>创建岗位</button>
      </div>
    </div>
    <div className="panel-simple">
      <div className="section-heading"><div><span className="eyebrow">FREEZE</span><h3>组装岗位包</h3></div></div>
      <div className="inline-form">
        <select value={pkgRoleId} onChange={(e) => setPkgRoleId(e.target.value)}>
          <option value="">选择岗位…</option>
          {roles.map((r) => <option key={r.id} value={r.id}>{r.id}</option>)}
        </select>
        <input placeholder="versionLabel" value={pkgVersion} onChange={(e) => setPkgVersion(e.target.value)} />
        <button className="button button--primary" onClick={createPackage}><PackageCheck size={14} />组装岗位包</button>
      </div>
    </div>
    <div className="panel-simple">
      <div className="section-heading"><div><span className="eyebrow">FROZEN PACKAGES</span><h3>岗位包列表</h3></div><code>{packages.length} 个</code></div>
      {packages.length ? <table className="data-table"><thead><tr><th>id</th><th>岗位</th><th>版本</th><th>contentDigest</th></tr></thead><tbody>{packages.map((p) => <tr key={p.id}><td className="mono">{p.id}</td><td className="mono">{p.role_id}</td><td>{p.version_label}</td><td className="mono">{(p.content_digest ?? '—').slice(0, 24)}</td></tr>)}</tbody></table> : <p className="hint">暂无岗位包</p>}
    </div>
  </section>
}

// ==================== BuildArtifact 构建 ====================
export function BuildsPage({ onNavigate, onNotify }: { onNavigate: (view: PlatformView) => void; onNotify: (m: string) => void }) {
  const { data: pkgsData } = useFetch<{ items: RolePackage[] }>('/api/v1/role-packages')
  const { data: buildsData, reload } = useFetch<{ items: BuildArtifact[] }>('/api/v1/build-artifacts')
  const [pkgId, setPkgId] = useState('')
  const [selected, setSelected] = useState<BuildArtifact | null>(null)
  const packages = pkgsData?.items ?? []
  const builds = buildsData?.items ?? []
  const active = selected ?? builds[0] ?? null

  const createBuild = async () => {
    if (!pkgId) return onNotify('请选择岗位包')
    try {
      const r = await post<{ id: string; content_digest: string }>('/api/v1/build-artifacts', { rolePackageId: pkgId })
      setPkgId(''); reload()
      onNotify(`构建产物 ${r.id} · digest ${r.content_digest?.slice(0, 20)}`)
    } catch (e) { onNotify(`构建失败：${(e as Error).message}`) }
  }

  return <section className="platform-page" data-view="builds">
    <PageHeading workspace="岗位与发布" eyebrow="DETERMINISTIC PACKAGE COMPILER" title="BuildArtifact 构建中心" description="中心生成真实 Runtime 产物与确定性摘要；节点只校验、部署与激活。" action="创建构建" onAction={createBuild} />
    <Metrics items={[{ label: '构建产物', value: String(builds.length), note: '不可变产物' }, { label: 'Runtime', value: 'DSH 0.2.x', note: '中心编译' }]} />
    <div className="panel-simple">
      <div className="section-heading"><div><span className="eyebrow">COMPILE</span><h3>从岗位包构建</h3></div></div>
      <div className="inline-form">
        <select value={pkgId} onChange={(e) => setPkgId(e.target.value)}>
          <option value="">选择岗位包…</option>
          {packages.map((p) => <option key={p.id} value={p.id}>{p.id}</option>)}
        </select>
        <button className="button button--primary" onClick={createBuild}><TerminalSquare size={14} />中心构建</button>
      </div>
    </div>
    <div className="build-workspace">
      <div className="build-list">{(builds.length ? builds : []).map((item) => <button key={item.id} className={active?.id === item.id ? 'build-list-item is-active' : 'build-list-item'} onClick={() => setSelected(item)}><div><strong>{item.id}</strong><code>{item.role_package_id}</code></div><dl><div><dt>Runtime</dt><dd className="mono">{item.runtime_version}</dd></div></dl></button>)}</div>
      <section className="build-detail">
        {active ? <>
          <div className="section-heading"><div><span className="eyebrow">BUILD DETAIL / {active.id}</span><h2>{active.id}</h2></div><StatusTag value="构建成功" /></div>
          <div className="artifact-digest"><GitBranch size={18} /><div><span>contentDigest</span><strong className="mono">{active.content_digest}</strong></div><span>不可变产物</span></div>
          <dl className="build-meta"><div><dt>RolePackage</dt><dd className="mono">{active.role_package_id}</dd></div><div><dt>Runtime</dt><dd className="mono">{active.runtime_version}</dd></div></dl>
          <div className="build-actions"><button className="button button--primary" onClick={() => onNavigate('releases')}><Play size={14} />创建发布（下一步）</button></div>
        </> : <p className="hint">暂无构建产物，先从岗位包构建一个。</p>}
      </section>
    </div>
  </section>
}

// ==================== PackageRelease 发布（状态机）====================
const RELEASE_ACTIONS: Record<string, { label: string; to: string; icon: React.ComponentType<{ size?: number }> }[]> = {
  PENDING_APPROVAL: [{ label: '审批通过', to: 'approve', icon: ShieldCheck }, { label: '驳回', to: 'reject', icon: X }],
  APPROVED: [{ label: '进入灰度', to: 'canary', icon: Rocket }],
  CANARY: [{ label: '在线评估', to: 'online-evaluate', icon: FileCheck2 }, { label: '暂停', to: 'pause', icon: Pause }],
  ONLINE_EVALUATING: [{ label: '扩大发布', to: 'rollout', icon: Rocket }, { label: '暂停', to: 'pause', icon: Pause }],
  ROLLOUT: [{ label: '全量激活', to: 'activate', icon: CheckCircle2 }, { label: '暂停', to: 'pause', icon: Pause }],
  PAUSED: [{ label: '恢复', to: 'resume', icon: Play }],
  ACTIVE: [{ label: '标记被取代', to: 'supersede', icon: GitBranch }],
  REJECTED: [],
  SUPERSEDED: [],
}

export function ReleasesPage({ onNotify }: { onNotify: (m: string) => void }) {
  const { data: artsData } = useFetch<{ items: BuildArtifact[] }>('/api/v1/build-artifacts')
  const { data: relData, reload } = useFetch<{ items: Release[] }>('/api/v1/package-releases')
  const [artId, setArtId] = useState('')
  const [selected, setSelected] = useState<Release | null>(null)
  const arts = artsData?.items ?? []
  const releases = relData?.items ?? []
  const active = selected ?? releases[0] ?? null

  const createRelease = async () => {
    if (!artId) return onNotify('请选择构建产物')
    try {
      const r = await post<{ id: string }>('/api/v1/package-releases', { artifactId: artId })
      setArtId(''); reload()
      onNotify(`发布 ${r.id} 已创建（PENDING_APPROVAL）`)
    } catch (e) { onNotify(`创建失败：${(e as Error).message}`) }
  }
  const act = async (to: string) => {
    if (!active) return
    try {
      const r = await post<Release>(`/api/v1/package-releases/${active.id}/${to}`, {})
      reload()
      onNotify(`发布 ${r.id} → ${r.status}`)
    } catch (e) { onNotify(`操作失败：${(e as Error).message}`) }
  }

  return <section className="platform-page" data-view="releases">
    <PageHeading workspace="岗位与发布" eyebrow="PACKAGE RELEASE CONTROL" title="发布中心" description="审批、灰度、在线门禁和激活固定同一 contentDigest；状态机校验非法流转。" action="创建发布" onAction={createRelease} />
    <Metrics items={[{ label: '发布', value: String(releases.length), note: 'PackageRelease' }, { label: '当前', value: active?.status ?? '—', note: '状态机' }]} />
    <div className="panel-simple">
      <div className="section-heading"><div><span className="eyebrow">NEW RELEASE</span><h3>从构建产物创建发布</h3></div></div>
      <div className="inline-form">
        <select value={artId} onChange={(e) => setArtId(e.target.value)}>
          <option value="">选择构建产物…</option>
          {arts.map((a) => <option key={a.id} value={a.id}>{a.id}</option>)}
        </select>
        <button className="button button--primary" onClick={createRelease}><GitBranch size={14} />创建发布</button>
      </div>
    </div>
    <div className="release-layout">
      <aside className="release-list">
        <div className="browser-section-label">发布记录 <code>{releases.length}</code></div>
        {releases.map((r) => <button key={r.id} className={active?.id === r.id ? 'release-list-item is-active' : 'release-list-item'} onClick={() => setSelected(r)}><div><strong>{r.id}</strong><code>{(r.content_digest ?? '').slice(0, 24)}</code></div><StatusTag value={r.status} /></button>)}
        {!releases.length && <p className="hint">暂无发布</p>}
      </aside>
      <section className="release-detail">
        {active ? <>
          <div className="release-detail-title"><div><span className="eyebrow">RELEASE / {active.id}</span><h2>{active.id}</h2><p>Artifact {active.artifact_id}</p></div><StatusTag value={active.status} /></div>
          <div className="release-proof-grid"><div><span>BuildArtifact digest</span><code>{active.content_digest}</code></div><div><span>签名</span><code>{active.signature ?? '待审批生成'}</code></div>{active.paused_from_status && <div><span>pausedFrom</span><code>{active.paused_from_status}</code></div>}</div>
          <div className="approval-panel"><span className="eyebrow">RELEASE CONTROL</span><h3>状态机动作</h3>
            <div className="release-action-row">{(RELEASE_ACTIONS[active.status] ?? []).map((a) => { const Icon = a.icon; return <button key={a.to} className="button button--primary button--full" onClick={() => act(a.to)}><Icon size={14} />{a.label}</button> })}</div>
            {!RELEASE_ACTIONS[active.status]?.length && <p className="hint">当前状态 {active.status} 无可用动作（终态）。</p>}
            <p className="hint">非法流转返回 409 RELEASE_INVALID_TRANSITION；审批会生成 Ed25519 签名并写 Outbox → NATS。</p>
          </div>
        </> : <p className="hint">暂无发布，先从构建产物创建发布。</p>}
      </section>
    </div>
  </section>
}

export function RoleDefinitionsPage({ onNotify }: { onNotify: (message: string) => void }) {
  const { data, reload } = useFetch<{ items: Role[] }>('/api/v1/roles')
  const [id, setId] = useState('')
  const [name, setName] = useState('')
  const roles = data?.items ?? []
  const create = async () => {
    if (!id.trim() || !name.trim()) return onNotify('请填写岗位 ID 和名称')
    try {
      await post('/api/v1/roles', { id: id.trim(), name: name.trim() })
      setId(''); setName(''); reload(); onNotify('RoleDefinition 已通过治理 API 创建')
    } catch (cause) { onNotify(`创建失败：${cause instanceof Error ? cause.message : String(cause)}`) }
  }
  return <section className="platform-page" data-view="role-definitions">
    <PageHeading workspace="岗位与发布" eyebrow="ROLE DEFINITION" title="RoleDefinition 岗位定义" description="真实岗位定义列表；完整编排编辑器尚未接入，不提供模拟校验或冻结。" />
    <Metrics items={[{ label: '岗位定义', value: String(roles.length), note: '治理 API 实时记录' }]} />
    <div className="panel-simple"><div className="inline-form"><input placeholder="岗位 ID" value={id} onChange={(event) => setId(event.target.value)} /><input placeholder="名称" value={name} onChange={(event) => setName(event.target.value)} /><button className="button button--primary" onClick={create}>创建岗位</button></div></div>
    <div className="panel-simple">{roles.length ? <table className="data-table"><thead><tr><th>ID</th><th>名称</th></tr></thead><tbody>{roles.map((role) => <tr key={role.id}><td className="mono">{role.id}</td><td>{role.name}</td></tr>)}</tbody></table> : <p className="hint">暂无岗位定义</p>}</div>
  </section>
}
