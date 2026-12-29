import { useEffect, useMemo, useRef, useState } from 'react'
import { MemoryRouter, Route, Routes, useInRouterContext } from 'react-router'
import { Activity, BookOpen, Boxes, Braces, ChevronRight, CircleHelp, ClipboardCheck, Command, Database, FileCheck2, FlaskConical, GitBranch, KeyRound, Layers3, LayoutDashboard, Menu, Network, Plus, Repeat, Rocket, Send, Server, ShieldCheck, UserRoundCog, Wrench, X, Zap } from 'lucide-react'
import AssetRegistration from '@/components/registration/AssetRegistration'
import type { RegistrationAssetType } from '@/components/registration/AssetRegistration'
import PlatformPage from '@/components/platform/PlatformPage'
import ConsoleRoleGateNotice from '@/components/prb/ConsoleRoleGateNotice'
import ImApprovalPage from '@/components/prb/ImApprovalPage'
import PadStationPage from '@/components/prb/PadStationPage'
import type { PlatformView } from '@/types/platform'
import './App.css'
import './studios.css'
import './merge.css'
import './asset-workbench.css'

type NavItem = { id: PlatformView; label: string; icon: React.ComponentType<{ size?: number; strokeWidth?: number }> }
type NavGroup = { id: string; label: string; english: string; icon: typeof Boxes; defaultView: PlatformView; items: NavItem[] }
const navGroups: NavGroup[] = [
  { id: 'overview', label: '总览', english: 'OVERVIEW', icon: LayoutDashboard, defaultView: 'overview', items: [{ id: 'overview', label: '平台运行总览', icon: LayoutDashboard }] },
  { id: 'assets', label: '资产中心', english: 'ASSET CENTER', icon: Boxes, defaultView: 'asset-overview', items: [
    { id: 'asset-overview', label: '资产总览', icon: LayoutDashboard }, { id: 'asset-registry', label: '资产注册表', icon: Boxes },
    { id: 'asset-detail', label: '资产详情（六 Tab）', icon: Layers3 }, { id: 'ontology-editor', label: 'Ontology 编辑与校验', icon: Network },
    { id: 'asset-evaluation', label: '评估中心', icon: Activity }, { id: 'asset-publication', label: '资产发布', icon: Rocket },
    { id: 'connectors', label: '资产目录与版本', icon: Boxes }, { id: 'connector-studio', label: 'Connector Studio', icon: Database }, { id: 'schema-studio', label: 'Schema Studio', icon: Layers3 }, { id: 'tool-studio', label: 'Tool Studio', icon: Wrench },
    { id: 'skill-studio', label: 'Skill Studio', icon: FileCheck2 }, { id: 'ontology-studio', label: 'Ontology Studio', icon: Network },
    { id: 'modeling-studio', label: 'AI Modeling Studio', icon: Braces },
  ] },
  { id: 'knowledge', label: '知识与上下文', english: 'KNOWLEDGE & CONTEXT', icon: BookOpen, defaultView: 'knowledge-studio', items: [
    { id: 'knowledge-studio', label: 'Knowledge Studio', icon: BookOpen }, { id: 'knowledge-sources', label: '知识源', icon: Database },
    { id: 'context-providers', label: 'ContextProvider', icon: Braces }, { id: 'context-preview', label: '组合与注入预览', icon: Layers3 },
  ] },
  { id: 'roles', label: '任务、岗位与发布', english: 'TASK, ROLE & RELEASE', icon: UserRoundCog, defaultView: 'role-definitions', items: [
    { id: 'role-definitions', label: 'RoleDefinition', icon: UserRoundCog }, { id: 'role-packages', label: '岗位包工作台', icon: Boxes },
    { id: 'builds', label: 'BuildArtifact', icon: FileCheck2 }, { id: 'releases', label: 'PackageRelease', icon: GitBranch },
    { id: 'approvals', label: '发布审批', icon: ShieldCheck }, { id: 'sec-approvals', label: 'SEC 双票审批', icon: ShieldCheck }, { id: 'grants', label: 'UsageGrant 使用权', icon: KeyRound },
    { id: 'market-apply', label: '能力申请', icon: Send }, { id: 'fixture-listing', label: 'Listing 固定夹具', icon: FlaskConical }, { id: 'my-subscriptions', label: '我的订阅', icon: Repeat },
    { id: 'deployments', label: '统一部署中心', icon: Server },
  ] },
  { id: 'runtime', label: '运行中心', english: 'RUNTIME OPERATIONS', icon: Activity, defaultView: 'fleet', items: [
    { id: 'fleet', label: 'Node 与实例', icon: Server }, { id: 'assignments', label: '岗位 Assignment', icon: UserRoundCog },
    { id: 'tasks', label: 'Task / TaskRun', icon: Activity }, { id: 'ledger', label: '运行台账', icon: FileCheck2 },
    { id: 'dsh-resources', label: 'DSH 注册资源', icon: ShieldCheck }, { id: 'delivery-sessions', label: '交付会话', icon: Layers3 }, { id: 'sessions', label: '会话可观测性', icon: Layers3 },
    { id: 'dispatches', label: '派发与死信', icon: Zap }, { id: 'review-tasks', label: '复核队列', icon: ClipboardCheck },
  ] },
]

function ConsoleApp() {
  const [view, setView] = useState<PlatformView>('overview')
  const [roleGateDenied, setRoleGateDenied] = useState<{ userId?: string | null; roles?: string[] } | null>(null)
  const [globalSearch, setGlobalSearch] = useState('')
  const [searchFocused, setSearchFocused] = useState(false)
  const [registrationType, setRegistrationType] = useState<RegistrationAssetType | null>(null)
  const [assetRevision, setAssetRevision] = useState(0)
  // P0-6：六 Tab 详情需要当前选中的资产 ID；App 是唯一持有 view 状态的地方，因此在此保存。
  const [focusedAssetId, setFocusedAssetId] = useState<string | null>(null)
  const [toast, setToast] = useState('')
  const [navOpen, setNavOpen] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)
  const toastTimer = useRef<number | undefined>(undefined)
  const currentGroup = navGroups.find((group) => group.items.some((item) => item.id === view)) ?? navGroups[0]
  const notify = (message: string) => {
    setToast(message); window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 4000)
  }
  useEffect(() => {
    let active = true
    fetch('/auth/me', { credentials: 'same-origin' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { userId?: string; roles?: string[]; consoleRoleGateEnabled?: boolean; surfaceAccess?: { console?: boolean } } | null) => {
        if (!active || !data) return
        if (data.consoleRoleGateEnabled === true && data.surfaceAccess && data.surfaceAccess.console === false) {
          setRoleGateDenied({ userId: data.userId, roles: data.roles })
        }
      })
      .catch(() => { /* ignore in offline/unit-test environments */ })
    return () => { active = false }
  }, [])
  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); searchRef.current?.focus(); setSearchFocused(true) }
      if (event.key === 'Escape') { setRegistrationType(null); setSearchFocused(false); setNavOpen(false) }
    }
    window.addEventListener('keydown', keyboard)
    return () => { window.removeEventListener('keydown', keyboard); window.clearTimeout(toastTimer.current) }
  }, [])
  const pageResults = useMemo(() => globalSearch.trim() ? navGroups.flatMap((group) => group.items).filter((item) => item.label.toLowerCase().includes(globalSearch.toLowerCase())) : [], [globalSearch])
  const changeView = (next: PlatformView) => { setView(next); setNavOpen(false); setGlobalSearch('') }
  const openAsset = (assetId: string) => { setFocusedAssetId(assetId); setView('asset-detail'); setNavOpen(false); setGlobalSearch('') }
  const openRegistration = (type: RegistrationAssetType) => setRegistrationType(type)
  const topAction = () => {
    if (currentGroup.id === 'assets') openRegistration('Schema')
    else if (currentGroup.id === 'knowledge') openRegistration('Knowledge')
    else if (currentGroup.id === 'overview' || currentGroup.id === 'runtime') changeView('tasks')
    else changeView(currentGroup.defaultView)
  }
  if (roleGateDenied) {
    return <ConsoleRoleGateNotice userId={roleGateDenied.userId} roles={roleGateDenied.roles} />
  }
  return <div className="app-shell">
    <aside className={`global-sidebar ${navOpen ? 'is-open' : ''}`}>
      <div className="brand"><span className="brand-mark">A/</span><div><strong>Agent 平台</strong><small>ASSET & GOVERNANCE</small></div><button className="mobile-close" aria-label="关闭主导航" onClick={() => setNavOpen(false)}><X size={18} /></button></div>
      <div className="site-selector"><span className="site-indicator" /><div><strong>治理控制面</strong><small>真实 API · 未接入功能禁用</small></div></div>
      <nav className="global-nav" aria-label="主导航">{navGroups.map((item) => { const Icon = item.icon; return <button key={item.id} className={currentGroup.id === item.id ? 'is-active' : ''} onClick={() => changeView(item.defaultView)}><Icon size={17} strokeWidth={1.7} /><span>{item.label}</span>{currentGroup.id === item.id && <ChevronRight size={13} />}</button> })}</nav>
      <div className="sidebar-bottom"><button onClick={() => notify('已接入页面直接读写治理 API；未接入页面不展示演示记录。')}><CircleHelp size={16} />使用帮助</button><div className="signed-user"><span>U</span><div><strong>当前用户</strong><small>身份由治理服务验证</small></div></div></div>
    </aside>
    <div className="app-main">
      <header className="topbar"><button className="mobile-menu icon-button" aria-label="打开主导航" onClick={() => setNavOpen(true)}><Menu size={18} /></button><div className="topbar-context"><span>企业资产与治理控制面</span><code>方案 v3.1</code></div>
        <div className="global-search-wrap"><Command size={14} /><input ref={searchRef} value={globalSearch} onChange={(event) => { setGlobalSearch(event.target.value); setSearchFocused(true) }} onFocus={() => setSearchFocused(true)} onBlur={() => window.setTimeout(() => setSearchFocused(false), 150)} placeholder="搜索已接入页面…" aria-label="全局搜索" /><kbd>Ctrl K</kbd>
          {searchFocused && globalSearch && <div className="search-results">{pageResults.map((item) => <button key={item.id} onMouseDown={() => changeView(item.id)}><span>{item.label}<code>平台页面</code></span><em>跳转</em></button>)}{!pageResults.length && <div className="search-empty">未找到匹配页面</div>}</div>}
        </div>
        <div className="topbar-actions"><span className="sync-state"><i />治理 API</span><button className="button button--primary top-create" onClick={topAction}><Plus size={15} />{currentGroup.id === 'assets' ? '新建资产' : currentGroup.id === 'overview' || currentGroup.id === 'runtime' ? '创建任务' : '进入工作区'}</button></div>
      </header>
      <div className="workspace-body"><aside className="workspace-nav"><div className="workspace-nav__title"><span>{currentGroup.label}</span><small>{currentGroup.english}</small></div><nav aria-label={`${currentGroup.label}二级导航`}>{currentGroup.items.map((item) => { const Icon = item.icon; return <button key={item.id} className={view === item.id ? 'is-active' : ''} onClick={() => changeView(item.id)}><Icon size={16} strokeWidth={1.8} /><span>{item.label}</span></button> })}</nav>
        <div className="workspace-nav__health"><div><span>数据原则</span><strong>真实来源</strong></div><p>无后端能力的动作保持禁用</p><button onClick={() => changeView('overview')}>返回平台总览<ChevronRight size={13} /></button></div>
      </aside>
        <main className="main-stage" data-current-view={view}><div className="view-content platform-view-content"><PlatformPage view={view} focusedAssetId={focusedAssetId} onOpenAsset={openAsset} onNavigate={changeView} onNotify={notify} onRegister={openRegistration} onAssetsCreated={() => {}} assetRevision={assetRevision} /></div></main>
      </div>
    </div>
    {registrationType && <AssetRegistration key={registrationType} initialType={registrationType} onClose={() => setRegistrationType(null)} onComplete={(asset) => { setRegistrationType(null); setAssetRevision((revision) => revision + 1); notify(`AssetDefinition ${asset.id} 已创建，尚未生成 AssetVersion`) }} onNotify={notify} />}
    {toast && <div className="toast" role="status"><span className="toast-check">✓</span><span>{toast}</span><button onClick={() => setToast('')} aria-label="关闭提示"><X size={14} /></button></div>}
  </div>
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/pad" element={<PadStationPage />} />
      <Route path="/pad/*" element={<PadStationPage />} />
      <Route path="/approve/:approvalId" element={<ImApprovalPage />} />
      <Route path="*" element={<ConsoleApp />} />
    </Routes>
  )
}

export default function App() {
  const inRouter = useInRouterContext()
  if (!inRouter) {
    const initialPath = typeof window !== 'undefined' ? (window.location.pathname + window.location.search) : '/'
    return (
      <MemoryRouter initialEntries={[initialPath]}>
        <AppRoutes />
      </MemoryRouter>
    )
  }
  return <AppRoutes />
}
