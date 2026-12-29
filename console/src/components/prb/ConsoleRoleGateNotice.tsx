import { QrCode, ShieldOff } from 'lucide-react'

export interface ConsoleRoleGateNoticeProps {
  userId?: string | null
  roles?: string[]
}

/**
 * PR-B Phase 1（OQ-02=A / B-07 / UI-B-01）：
 * CONSOLE_ROLE_GATE_ENABLED=true 时，非四类治理角色访问管理台根目录展示本受控引导页；
 * DOM 中不挂载治理侧边栏与 Studio，且服务端 API 同步对普通角色返回 403 CONSOLE_ACCESS_DENIED。
 */
export default function ConsoleRoleGateNotice({ userId, roles = [] }: ConsoleRoleGateNoticeProps) {
  return (
    <div data-surface="console-role-gate-notice" style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f8fafc', padding: '24px', fontFamily: 'system-ui, sans-serif' }}>
      <div style={{ maxWidth: '520px', width: '100%', background: '#fff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '28px', boxShadow: '0 4px 16px rgba(15,23,42,0.06)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: '#b45309', marginBottom: '12px' }}>
          <ShieldOff size={26} />
          <h1 style={{ fontSize: '20px', margin: 0 }}>治理控制台仅面向 IT / 资产管理员 / 审批人 / 审计员</h1>
        </div>
        <p style={{ fontSize: '14px', color: '#475569', lineHeight: 1.6 }}>
          当前账号 <code>{userId || '未知用户'}</code>（角色：{roles.length ? roles.join(', ') : '无治理角色'}）不在管理台白名单角色内。
          一线业务与产线工位查询请通过下方极简工位扫码页、企业 IM 审批卡片或门户嵌入式组件使用。
        </p>
        <div style={{ marginTop: '20px', display: 'flex', gap: '12px' }}>
          <a
            href="/pad"
            data-testid="goto-pad-link"
            style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', background: '#0f766e', color: '#fff', textDecoration: 'none', padding: '10px 18px', borderRadius: '8px', fontWeight: 700 }}
          >
            <QrCode size={18} /> 前往极简工位扫码页（/pad）
          </a>
        </div>
      </div>
    </div>
  )
}
