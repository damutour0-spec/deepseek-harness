import { useMemo, useState } from 'react'
import { ArrowRight, Box, Check, FileCheck2, GitBranch, PackageCheck, Pause, Play, Rocket, ShieldCheck, UserRoundCog, X } from 'lucide-react'
import { Metrics, PageHeading, StatusTag } from './PlatformCommon'
import type { PlatformView } from '@/types/platform'
import { post } from '@/api'
import { useFetch } from '@/hooks'

type Role = { id: string; name: string; description: string | null; owner: string | null }
type RolePackage = { id: string; role_id: string; version_label: string; content_digest: string; assets: Record<string, string[]>; policies: Record<string, unknown>; evaluation: Record<string, unknown> }
type BuildArtifact = { id: string; role_package_id: string; runtime_type: string; runtime_version: string; compiler_version: string; content_digest: string }
type Release = { id: string; artifact_id: string; content_digest: string; status: string; signature: string | null; approved_by: string | null; paused_from_status: string | null }
type Instance = { id: string; node_id: string; status: string }
type Assignment = { id: string; runtime_instance_id: string; role_id: string; desired_release_id: string | null; desired_artifact_id: string | null; observed_artifact_id: string | null; observed_digest: string | null; state: string; drift: boolean; accept_new_tasks: boolean; observed_accept_new_tasks: boolean; last_error: string | null }
type Stage = 'role' | 'package' | 'build' | 'release' | 'assignment'
type Page<T> = { items: T[] }

const stages: Array<{ id: Stage; label: string; object: string }> = [
  { id: 'role', label: '选择岗位', object: 'RoleDefinition' },
  { id: 'package', label: '冻结岗位包', object: 'RolePackage' },
  { id: 'build', label: '中心构建', object: 'BuildArtifact' },
  { id: 'release', label: '审批与发布', object: 'PackageRelease' },
  { id: 'assignment', label: '配置调度', object: 'Assignment' },
]
const releaseActions: Record<string, Array<{ label: string; action: string }>> = {
  PENDING_APPROVAL: [{ label: '审批通过', action: 'approve' }, { label: '驳回', action: 'reject' }],
  APPROVED: [{ label: '进入灰度', action: 'canary' }],
  CANARY: [{ label: '在线评估', action: 'online-evaluate' }, { label: '暂停', action: 'pause' }],
  ONLINE_EVALUATING: [{ label: '扩大发布', action: 'rollout' }, { label: '暂停', action: 'pause' }],
  ROLLOUT: [{ label: '全量激活', action: 'activate' }, { label: '暂停', action: 'pause' }],
  PAUSED: [{ label: '恢复', action: 'resume' }],
  ACTIVE: [{ label: '标记被取代', action: 'supersede' }],
}

function shortDigest(value: string | null | undefined) {
  return value ? `${value.slice(0, 28)}…` : '—'
}

export default function TaskPackageStudio({ onNavigate, onNotify }: { onNavigate: (view: PlatformView) => void; onNotify: (message: string) => void }) {
  const rolesRequest = useFetch<Page<Role>>('/api/v1/roles')
  const packagesRequest = useFetch<Page<RolePackage>>('/api/v1/role-packages')
  const buildsRequest = useFetch<Page<BuildArtifact>>('/api/v1/build-artifacts')
  const releasesRequest = useFetch<Page<Release>>('/api/v1/package-releases')
  const instancesRequest = useFetch<Page<Instance>>('/api/v1/runtime-instances')
  const assignmentsRequest = useFetch<Page<Assignment>>('/api/v1/runtime-assignments')
  const [stage, setStage] = useState<Stage>('role')
  const [roleId, setRoleId] = useState<string | null>(null)
  const [packageId, setPackageId] = useState<string | null>(null)
  const [artifactId, setArtifactId] = useState<string | null>(null)
  const [releaseId, setReleaseId] = useState<string | null>(null)
  const [instanceId, setInstanceId] = useState('')
  const [version, setVersion] = useState('1.0.0')
  const [assetsText, setAssetsText] = useState('{"skills":[],"tools":[],"knowledge":[],"contexts":[]}')
  const [runtimeVersion, setRuntimeVersion] = useState('0.2.1-rc.2')
  const [compilerVersion, setCompilerVersion] = useState('dsh-compiler-0.2.0')
  const [acceptNewTasks, setAcceptNewTasks] = useState(true)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')

  const roles = rolesRequest.data?.items ?? []
  const packages = useMemo(() => packagesRequest.data?.items ?? [], [packagesRequest.data])
  const builds = buildsRequest.data?.items ?? []
  const releases = releasesRequest.data?.items ?? []
  const instances = instancesRequest.data?.items ?? []
  const assignments = assignmentsRequest.data?.items ?? []
  const role = roles.find((item) => item.id === roleId) ?? roles[0] ?? null
  const rolePackages = useMemo(() => packages.filter((item) => item.role_id === role?.id), [packages, role?.id])
  const rolePackage = rolePackages.find((item) => item.id === packageId) ?? rolePackages[0] ?? null
  const packageBuilds = builds.filter((item) => item.role_package_id === rolePackage?.id)
  const artifact = packageBuilds.find((item) => item.id === artifactId) ?? packageBuilds[0] ?? null
  const artifactReleases = releases.filter((item) => item.artifact_id === artifact?.id)
  const release = artifactReleases.find((item) => item.id === releaseId) ?? artifactReleases[0] ?? null
  const assignment = assignments.find((item) => item.role_id === role?.id && item.desired_release_id === release?.id) ?? null
  const deployable = Boolean(release && ['APPROVED', 'CANARY', 'ONLINE_EVALUATING', 'ROLLOUT', 'ACTIVE'].includes(release.status))
  const loading = [rolesRequest, packagesRequest, buildsRequest, releasesRequest].some((request) => request.loading && !request.data)
  const loadError = [rolesRequest, packagesRequest, buildsRequest, releasesRequest, instancesRequest, assignmentsRequest].find((request) => request.error)?.error

  const refresh = () => {
    rolesRequest.reload(); packagesRequest.reload(); buildsRequest.reload(); releasesRequest.reload(); instancesRequest.reload(); assignmentsRequest.reload()
  }
  const selectRole = (id: string) => {
    setRoleId(id); setPackageId(null); setArtifactId(null); setReleaseId(null)
  }
  const selectPackage = (id: string) => {
    setPackageId(id); setArtifactId(null); setReleaseId(null)
  }
  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setActionError('')
    try { await action() } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      setActionError(message)
      onNotify(`操作失败：${message}`)
    }
    finally { setBusy(false) }
  }
  const createPackage = () => run(async () => {
    if (!role || !version.trim()) throw new Error('请选择岗位并填写版本号')
    let assets: Record<string, string[]>
    try { assets = JSON.parse(assetsText) } catch { throw new Error('资产闭包必须是合法 JSON') }
    const created = await post<RolePackage>(`/api/v1/roles/${encodeURIComponent(role.id)}/packages`, { versionLabel: version.trim(), assets })
    setPackageId(created.id); setArtifactId(null); setReleaseId(null); packagesRequest.reload()
    onNotify(`RolePackage ${created.id} 已持久化，digest ${shortDigest(created.content_digest)}`)
  })
  const createBuild = () => run(async () => {
    if (!rolePackage) throw new Error('请先选择 RolePackage')
    const created = await post<BuildArtifact>('/api/v1/build-artifacts', { rolePackageId: rolePackage.id, runtimeVersion: runtimeVersion.trim(), compilerVersion: compilerVersion.trim() })
    setArtifactId(created.id); setReleaseId(null); buildsRequest.reload()
    onNotify(`BuildArtifact ${created.id} 已持久化`)
  })
  const createRelease = () => run(async () => {
    if (!artifact) throw new Error('请先选择 BuildArtifact')
    const created = await post<Release>('/api/v1/package-releases', { artifactId: artifact.id })
    setReleaseId(created.id); releasesRequest.reload()
    onNotify(`PackageRelease ${created.id} 已创建，等待真实审批`)
  })
  const evaluateArtifact = () => run(async () => {
    if (!artifact) throw new Error('请先选择 BuildArtifact')
    const result = await post<{ id: string; status: string; gateDecision: string }>('/api/v1/evaluation-runs', { artifactId: artifact.id, datasetVersion: 'artifact-technical-regression-v1' })
    releasesRequest.reload()
    onNotify(`BuildArtifact 技术评估 ${result.id}：${result.status}，门禁 ${result.gateDecision}`)
  })
  const transition = (action: string) => run(async () => {
    if (!release) throw new Error('请先选择待审批的发布')
    const updated = await post<Release>(`/api/v1/package-releases/${encodeURIComponent(release.id)}/${action}`, {})
    refresh()
    onNotify(`PackageRelease ${updated.id} 已更新为 ${updated.status}`)
  })
  const saveAssignment = () => run(async () => {
    if (!role || !instanceId || !release) throw new Error('请选择实例、岗位与可部署发布')
    const created = await post<Assignment>('/api/v1/runtime-assignments', { runtimeInstanceId: instanceId, roleId: role.id, desiredReleaseId: release.id, acceptNewTasks })
    assignmentsRequest.reload()
    onNotify(`Assignment ${created.id} 已保存；需等待节点上报 Observed`)
  })

  return <section className="platform-page task-package-studio" data-view="role-package-studio">
    <PageHeading workspace="任务、岗位与发布" eyebrow="ROLE PACKAGE DELIVERY WORKBENCH" title="岗位包工作台" description="沿同一条真实血缘冻结岗位包、中心构建、审批发布并配置 Assignment；不把 API 回执当作节点已收敛。" secondary="岗位定义" onSecondary={() => onNavigate('role-definitions')} action="刷新链路" onAction={refresh} />
    <Metrics items={[
      { label: '岗位定义', value: String(roles.length), note: 'RoleDefinition' },
      { label: '不可变岗位包', value: String(packages.length), note: 'RolePackage' },
      { label: '构建 / 发布', value: `${builds.length} / ${releases.length}`, note: '真实持久化记录' },
      { label: '可接单 Assignment', value: String(assignments.filter((item) => item.state === 'ready' && item.observed_accept_new_tasks && !item.drift).length), note: 'Observed 已确认' },
    ]} />
    {loadError && <div className="platform-notice" role="alert">部分治理数据读取失败：{loadError}。页面不会用本地记录替代。</div>}
    {actionError && <div className="platform-notice" role="alert">操作失败：{actionError}</div>}
    {loading ? <div className="empty-state"><h3>正在读取真实发布链</h3><p>加载 Roles、RolePackages、BuildArtifacts 与 PackageReleases。</p></div> : <>
      <nav className="package-stage-nav" aria-label="岗位包交付阶段">{stages.map((item, index) => <button key={item.id} className={stage === item.id ? 'is-active' : ''} onClick={() => setStage(item.id)}><span>{String(index + 1).padStart(2, '0')}</span><strong>{item.label}</strong><code>{item.object}</code></button>)}</nav>
      <div className="package-studio-layout">
        <div className="package-studio-main">
          <section className="package-lineage" aria-label="当前真实血缘">
            <span className="eyebrow">SELECTED LINEAGE / 点击记录可切换</span>
            <div><button onClick={() => setStage('role')}><UserRoundCog size={15} /><span>岗位<strong>{role?.id ?? '未选择'}</strong></span></button><ArrowRight size={14} /><button onClick={() => setStage('package')}><PackageCheck size={15} /><span>岗位包<strong>{rolePackage?.version_label ?? '未选择'}</strong></span></button><ArrowRight size={14} /><button onClick={() => setStage('build')}><Box size={15} /><span>构建<strong>{artifact?.id ?? '未选择'}</strong></span></button><ArrowRight size={14} /><button onClick={() => setStage('release')}><GitBranch size={15} /><span>发布<strong>{release?.status ?? '未选择'}</strong></span></button></div>
          </section>

          {stage === 'role' && <section className="package-stage-panel"><div className="section-heading"><div><span className="eyebrow">01 / ROLE DEFINITION</span><h2>选择要交付的岗位</h2></div><button className="button button--secondary button--small" onClick={() => onNavigate('role-definitions')}>管理岗位</button></div><p className="hint">RoleDefinition 是业务身份；冻结后形成独立、不可变的 RolePackage。</p>{roles.length ? <div className="package-record-list">{roles.map((item) => <button key={item.id} className={role?.id === item.id ? 'is-selected' : ''} onClick={() => selectRole(item.id)}><span><strong>{item.name}</strong><code>{item.id}</code></span><small>{item.owner ?? '未指定负责人'} · {packages.filter((pkg) => pkg.role_id === item.id).length} 个岗位包</small>{role?.id === item.id && <Check size={15} />}</button>)}</div> : <div className="empty-state"><h3>暂无岗位定义</h3><p>先在岗位定义页通过真实 API 创建。</p></div>}<div className="package-stage-actions"><button className="button button--primary" disabled={!role} onClick={() => setStage('package')}>冻结岗位包<ArrowRight size={14} /></button></div></section>}

          {stage === 'package' && <section className="package-stage-panel"><div className="section-heading"><div><span className="eyebrow">02 / IMMUTABLE ROLE PACKAGE</span><h2>选择版本或冻结新岗位包</h2></div>{rolePackage && <StatusTag value="已持久化" />}</div>{rolePackages.length > 0 && <label className="package-field">现有岗位包<select aria-label="现有岗位包" value={rolePackage?.id ?? ''} onChange={(event) => selectPackage(event.target.value)}>{rolePackages.map((item) => <option key={item.id} value={item.id}>{item.id}</option>)}</select></label>}<div className="package-create-grid"><label className="package-field">版本号<input aria-label="岗位包版本号" value={version} onChange={(event) => setVersion(event.target.value)} /></label><label className="package-field package-field--wide">资产闭包 JSON（使用真实 AssetVersion ID）<textarea aria-label="资产闭包 JSON" rows={5} value={assetsText} onChange={(event) => setAssetsText(event.target.value)} spellCheck={false} /></label></div><p className="hint">服务端按 assets、policies、evaluation 计算 contentDigest。空数组是真实空闭包，不代表依赖校验已通过。</p>{rolePackage && <div className="package-digest"><span>当前 contentDigest</span><code>{rolePackage.content_digest}</code></div>}<div className="package-stage-actions"><button className="button button--secondary" disabled={busy || !role} onClick={createPackage}><PackageCheck size={14} />冻结新版本</button><button className="button button--primary" disabled={!rolePackage} onClick={() => setStage('build')}>进入中心构建<ArrowRight size={14} /></button></div></section>}

          {stage === 'build' && <section className="package-stage-panel"><div className="section-heading"><div><span className="eyebrow">03 / DETERMINISTIC BUILD</span><h2>选择构建产物</h2></div>{artifact && <StatusTag value="已持久化" />}</div>{packageBuilds.length > 0 && <label className="package-field">现有 BuildArtifact<select aria-label="现有构建产物" value={artifact?.id ?? ''} onChange={(event) => { setArtifactId(event.target.value); setReleaseId(null) }}>{packageBuilds.map((item) => <option key={item.id} value={item.id}>{item.id} · {item.runtime_version}</option>)}</select></label>}{rolePackage ? <div className="package-create-grid"><label className="package-field">Runtime 版本<input value={runtimeVersion} onChange={(event) => setRuntimeVersion(event.target.value)} /></label><label className="package-field">Compiler 版本<input value={compilerVersion} onChange={(event) => setCompilerVersion(event.target.value)} /></label></div> : <div className="empty-state"><h3>尚未选择岗位包</h3><button className="button button--secondary" onClick={() => setStage('package')}>返回岗位包</button></div>}{artifact && <><div className="package-digest"><span>BuildArtifact contentDigest</span><code>{artifact.content_digest}</code></div><dl className="property-list package-properties"><div><dt>Runtime</dt><dd>{artifact.runtime_type} / {artifact.runtime_version}</dd></div><div><dt>Compiler</dt><dd>{artifact.compiler_version}</dd></div></dl></>}<div className="package-stage-actions"><button className="button button--secondary" disabled={busy || !rolePackage} onClick={createBuild}><Box size={14} />创建真实构建</button><button className="button button--primary" disabled={!artifact} onClick={() => setStage('release')}>进入发布<ArrowRight size={14} /></button></div></section>}

          {stage === 'release' && <section className="package-stage-panel"><div className="section-heading"><div><span className="eyebrow">04 / PACKAGE RELEASE</span><h2>审批与状态机</h2></div>{release && <StatusTag value={release.status} />}</div>{artifactReleases.length > 0 && <label className="package-field">现有 PackageRelease<select aria-label="现有发布" value={release?.id ?? ''} onChange={(event) => setReleaseId(event.target.value)}>{artifactReleases.map((item) => <option key={item.id} value={item.id}>{item.id} · {item.status}</option>)}</select></label>}{!artifact && <div className="empty-state"><h3>尚未选择构建产物</h3><button className="button button--secondary" onClick={() => setStage('build')}>返回构建</button></div>}{release && <><div className="package-digest"><span>Release 固定 digest</span><code>{release.content_digest}</code></div><dl className="property-list package-properties"><div><dt>审批人</dt><dd>{release.approved_by ?? '待审批'}</dd></div><div><dt>签名</dt><dd className="mono">{shortDigest(release.signature)}</dd></div></dl><div className="release-action-row package-release-actions">{(releaseActions[release.status] ?? []).map((item) => <button key={item.action} className="button button--secondary" disabled={busy} onClick={() => transition(item.action)}>{item.action === 'approve' ? <ShieldCheck size={14} /> : item.action === 'reject' ? <X size={14} /> : item.action === 'pause' ? <Pause size={14} /> : item.action === 'resume' ? <Play size={14} /> : <Rocket size={14} />}{item.label}</button>)}</div></>}<div className="package-stage-actions"><button className="button button--secondary" disabled={busy || !artifact} onClick={evaluateArtifact}><FileCheck2 size={14} />运行最终产物技术评估</button><button className="button button--secondary" disabled={busy || !artifact} onClick={createRelease}><GitBranch size={14} />创建待审批发布</button><button className="button button--primary" disabled={!deployable} onClick={() => setStage('assignment')}>配置 Assignment<ArrowRight size={14} /></button></div></section>}

          {stage === 'assignment' && <section className="package-stage-panel"><div className="section-heading"><div><span className="eyebrow">05 / ASSIGNMENT AUTHORITY</span><h2>配置发布与调度</h2></div>{assignment && <StatusTag value={assignment.drift ? 'DRIFT' : assignment.state} />}</div>{deployable ? <><div className="package-create-grid"><label className="package-field">目标运行实例<select aria-label="目标运行实例" value={instanceId} onChange={(event) => setInstanceId(event.target.value)}><option value="">选择真实实例…</option>{instances.map((item) => <option key={item.id} value={item.id}>{item.id} · {item.status}</option>)}</select></label><label className="package-checkbox"><input type="checkbox" checked={acceptNewTasks} onChange={(event) => setAcceptNewTasks(event.target.checked)} />允许接收新任务</label></div><div className="assignment-boundary"><FileCheck2 size={17} /><p>保存只写 Desired State。只有节点上报相同 Artifact 与 digest，且 observedAcceptNewTasks=true，Assignment 才可接单。</p></div>{assignment && <dl className="property-list package-properties"><div><dt>Assignment</dt><dd className="mono">{assignment.id}</dd></div><div><dt>Desired Artifact</dt><dd className="mono">{assignment.desired_artifact_id ?? '—'}</dd></div><div><dt>Observed Artifact</dt><dd className="mono">{assignment.observed_artifact_id ?? '—'}</dd></div><div><dt>实际接单</dt><dd>{assignment.observed_accept_new_tasks ? '是' : '否'}</dd></div>{assignment.last_error && <div><dt>最近错误</dt><dd>{assignment.last_error}</dd></div>}</dl>}<div className="package-stage-actions"><button className="button button--primary" disabled={busy || !instanceId} onClick={saveAssignment}><UserRoundCog size={14} />保存 Assignment</button><button className="button button--secondary" onClick={() => onNavigate('assignments')}>查看全部 Assignment</button></div></> : <div className="empty-state"><ShieldCheck size={23} /><h3>当前发布不可部署</h3><p>请先选择处于 APPROVED、CANARY、ONLINE_EVALUATING、ROLLOUT 或 ACTIVE 的真实发布。</p><button className="button button--secondary" onClick={() => setStage('release')}>返回发布状态机</button></div>}</section>}
        </div>

        <aside className="package-audit-panel"><span className="eyebrow">LINEAGE & GUARDRAILS</span><h3>真实链路边界</h3><dl><div><dt>RoleDefinition</dt><dd>{role?.id ?? '—'}</dd></div><div><dt>RolePackage</dt><dd>{rolePackage?.id ?? '—'}</dd></div><div><dt>Package digest</dt><dd title={rolePackage?.content_digest}>{shortDigest(rolePackage?.content_digest)}</dd></div><div><dt>BuildArtifact</dt><dd>{artifact?.id ?? '—'}</dd></div><div><dt>PackageRelease</dt><dd>{release?.id ?? '—'}</dd></div><div><dt>Release 状态</dt><dd>{release?.status ?? '—'}</dd></div></dl><section><ShieldCheck size={16} /><p>审批与发布固定同一 contentDigest。Assignment 是 TaskRun 派生版本事实的权威来源。</p></section><section><GitBranch size={16} /><p>新建对象只追加真实记录；此工作台不伪造测试、审批、部署或节点收敛结果。</p></section><button className="button button--secondary button--full" onClick={() => onNavigate('deployments')}>打开统一部署中心<ArrowRight size={13} /></button></aside>
      </div>
    </>}
  </section>
}
