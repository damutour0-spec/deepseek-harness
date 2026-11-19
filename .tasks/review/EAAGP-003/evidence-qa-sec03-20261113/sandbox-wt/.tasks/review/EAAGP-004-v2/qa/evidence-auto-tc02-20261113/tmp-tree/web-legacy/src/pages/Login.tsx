import { useEffect } from 'react';
import { api } from '../api';
import { setToken } from '../auth';

export default function Login() {
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get('code');
    if (code) {
      api<{ token?: string }>(`/auth/wecom/callback?code=${code}`)
        .then((r) => {
          if (r?.token) {
            setToken(r.token);
            window.location.href = '/';
          }
        })
        .catch((e) => console.error('登录失败', e));
    }
  }, []);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '100vh', gap: 16 }}>
      <h1>Agent 平台管理控制台</h1>
      <p className="hint">请登录后使用</p>
      <a href="/auth/wecom/login" className="action" style={{ textDecoration: 'none', padding: '10px 22px', borderRadius: 6 }}>
        企业微信登录
      </a>
      <p className="hint">本地开发可设 AUTH_DISABLED=true 跳过鉴权</p>
    </div>
  );
}
