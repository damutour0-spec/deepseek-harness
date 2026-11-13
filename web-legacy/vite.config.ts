import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 开发环境：把治理面 API 路径代理到 localhost:3000
// BUG-04：这些路径同时也是前端路由，导航请求（Accept: text/html）必须走 SPA fallback，
// 不能被代理成后端 JSON，否则刷新/深链接会看到 JSON 而非页面。
const API_PATHS = [
  '/healthz', '/assets', '/semantics', '/presets', '/skills', '/knowledge',
  '/instances', '/ledger', '/tasks', '/eval', '/roles', '/policy', '/authz',
  '/users', '/spaces', '/dashboard', '/audit', '/usage', '/connectors',
  '/approvals', '/flywheel', '/api',
  // GW 第二轮：网关页面与租户列表接口（/gateway/*、/auth/*，如 /auth/me、/auth/tenants）
  '/gateway', '/auth',
];

const proxy = Object.fromEntries(
  API_PATHS.map((p) => [
    p,
    {
      target: 'http://localhost:3000',
      bypass(req: { headers: { accept?: string } }) {
        // 浏览器页面导航（Accept 含 text/html）返回 SPA 入口，不代理
        if (req.headers.accept?.includes('text/html')) return '/index.html';
      },
    },
  ]),
);

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy },
});
