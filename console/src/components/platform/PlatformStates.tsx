// 新模块页共用的加载 / 错误 / 空状态与证据字段渲染。
// 复用 components/ui 的 Alert / Button / Empty / Spinner，保证与设计系统同一来源。
import type { ReactNode } from 'react'
import { AlertTriangle, Inbox, RefreshCw } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Spinner } from '@/components/ui/spinner'

export function LoadingBlock({ label = '正在读取治理 API…' }: { label?: string }) {
  return <div className="platform-loading" role="status" aria-live="polite"><Spinner /><span>{label}</span></div>
}

export function ErrorBlock({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return <Alert className="platform-error">
    <AlertTriangle />
    <AlertTitle>真实 API 读取失败</AlertTitle>
    <AlertDescription>
      <p>{message}</p>
      {onRetry && <Button type="button" variant="outline" size="sm" className="button button--secondary button--small" onClick={onRetry}><RefreshCw size={13} />重试</Button>}
    </AlertDescription>
  </Alert>
}

export function EmptyBlock({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return <Empty className="platform-empty">
    <EmptyHeader>
      <EmptyMedia variant="icon"><Inbox /></EmptyMedia>
      <EmptyTitle>{title}</EmptyTitle>
      <EmptyDescription>{description}</EmptyDescription>
    </EmptyHeader>
    {action}
  </Empty>
}

/** 证据字段：label + 值（空值统一显示 —）。 */
export function Field({ label, value, mono = false }: { label: string; value: ReactNode; mono?: boolean }) {
  const empty = value === null || value === undefined || value === ''
  return <div><span>{label}</span><strong className={mono ? 'mono' : undefined}>{empty ? '—' : value}</strong></div>
}

export function FieldGrid({ children }: { children: ReactNode }) {
  return <div className="kv-grid">{children}</div>
}
