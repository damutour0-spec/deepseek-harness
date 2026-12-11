import { useEffect, useState, type ReactNode } from 'react';
import { Routes, Route, NavLink } from 'react-router-dom';
import { get } from './api';
import { AuthProvider, useAuth } from './AuthContext';
import { clearToken } from './auth';
import Dashboard from './pages/Dashboard';
import Assets from './pages/Assets';
import Semantics from './pages/Semantics';
import Presets from './pages/Presets';
import Skills from './pages/Skills';
import Fleet from './pages/Fleet';
import Ledger from './pages/Ledger';
import Tasks from './pages/Tasks';
import Eval from './pages/Eval';
import Authz from './pages/Authz';
import Spaces from './pages/Spaces';
import Audit from './pages/Audit';
import Knowledge from './pages/Knowledge';
import Usage from './pages/Usage';
import Users from './pages/Users';
import Connectors from './pages/Connectors';
import Approvals from './pages/Approvals';
import Gateway from './pages/Gateway';
import AssetsV1 from './pages/AssetsV1';
import RolePackages from './pages/RolePackages';
import Releases from './pages/Releases';
import Login from './pages/Login';

const NAV: { path: string; label: string; exact?: boolean; adminOnly?: boolean }[] = [
  { path: '/', label: '总览', exact: true },
  { path: '/assets', label: '资产' },
  { path: '/assets-v1', label: '资产(五层)' },
  { path: '/semantics', label: '语义' },
  { path: '/presets', label: '岗位档案' },
  { path: '/roles-v1', label: '岗位包' },
  { path: '/skills', label: '技能库' },
  { path: '/knowledge', label: '知识库' },
  { path: '/fleet', label: '舰队' },
  { path: '/ledger', label: '台账' },
  { path: '/tasks', label: '任务（已下线）' },
  { path: '/eval', label: '评估' },
  { path: '/releases', label: '构建发布' },
  { path: '/authz', label: '授权', adminOnly: true },
  { path: '/users', label: '用户', adminOnly: true },
  { path: '/spaces', label: '团队空间' },
  { path: '/usage', label: '用量' },
  { path: '/connectors', label: '连接器' },
  { path: '/gateway', label: '数据网关' },
  { path: '/approvals', label: '移动审批' },
  { path: '/audit', label: '审计', adminOnly: true },
];

function AdminRoute({ children }: { children: ReactNode }) {
  const { isAdmin } = useAuth();
  return isAdmin ? (
    <>{children}</>
  ) : (
    <div className="panel">
      <h2>无权限</h2>
      <p className="hint">需要管理员角色才能访问。</p>
    </div>
  );
}

function Console() {
  const { loading, authed, isAdmin, userId } = useAuth();
  const [health, setHealth] = useState<'ok' | 'bad' | 'loading'>('loading');

  useEffect(() => {
    get<{ status: string }>('/healthz')
      .then((h) => setHealth(h.status === 'ok' ? 'ok' : 'bad'))
      .catch(() => setHealth('bad'));
  }, []);

  if (loading) return <p className="hint" style={{ padding: 40 }}>加载中…</p>;
  if (!authed) return <Login />;

  const nav = NAV.filter((n) => !n.adminOnly || isAdmin);

  return (
    <div className="app">
      <header className="topbar">
        <h1>Agent 平台管理控制台</h1>
        <span className={`badge ${health === 'ok' ? 'ok' : health === 'bad' ? 'bad' : ''}`}>
          {health === 'ok' ? '治理面健康' : health === 'bad' ? '治理面异常' : '检测中…'}
        </span>
        <span className="hint" style={{ color: 'rgba(255,255,255,.7)' }}>
          {userId}
          {isAdmin ? ' · 管理员' : ' · 只读'}
        </span>
        <button
          className="action ghost"
          style={{ marginLeft: 'auto', color: '#fff', borderColor: 'rgba(255,255,255,.5)' }}
          onClick={() => {
            clearToken();
            window.location.href = '/login';
          }}
        >
          退出登录
        </button>
      </header>
      <div className="layout">
        <nav className="sidebar">
          {nav.map((n) => (
            <NavLink key={n.path} to={n.path} end={n.exact}>
              {n.label}
            </NavLink>
          ))}
        </nav>
        <main className="content">
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/assets" element={<Assets />} />
            <Route path="/assets-v1" element={<AssetsV1 />} />
            <Route path="/semantics" element={<Semantics />} />
            <Route path="/presets" element={<Presets />} />
            <Route path="/roles-v1" element={<RolePackages />} />
            <Route path="/skills" element={<Skills />} />
            <Route path="/knowledge" element={<Knowledge />} />
            <Route path="/fleet" element={<Fleet />} />
            <Route path="/ledger" element={<Ledger />} />
            <Route path="/tasks" element={<Tasks />} />
            <Route path="/eval" element={<Eval />} />
            <Route path="/releases" element={<Releases />} />
            <Route path="/authz" element={<AdminRoute><Authz /></AdminRoute>} />
            <Route path="/users" element={<AdminRoute><Users /></AdminRoute>} />
            <Route path="/spaces" element={<Spaces />} />
            <Route path="/usage" element={<Usage />} />
            <Route path="/connectors" element={<Connectors />} />
            <Route path="/gateway" element={<Gateway />} />
            <Route path="/approvals" element={<Approvals />} />
            <Route path="/audit" element={<AdminRoute><Audit /></AdminRoute>} />
          </Routes>
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <Console />
    </AuthProvider>
  );
}
