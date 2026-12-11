// EAAGP-PHASE2-P0 / P0-6：Asset Workbench 共用组件。
//
// 设计约束（业务与 UI 草案 §3.5/§4.5、P0-1 §9.5）：
//   - 加载/空/错误/无权限统一复用 PlatformStates / PlatformCommon，不另造视觉体系；
//   - 403 独立区块，不展示对象标题、计数或 digest；
//   - 四个「不等于」以固定文案呈现，不用一个绿色状态掩盖差异；
//   - 生命周期只显示**投影**（P0-2 lifecycle 端点），并提示 stateSource。
// 只读数据 hook 单独在 useAssetApi.ts（保持本文件只导出组件，符合 fast-refresh 约束）。
import type { ReactNode } from 'react'
import { AlertTriangle, Eye, GitCompareArrows, KeyRound, Lock, Network, ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EmptyBlock, ErrorBlock, LoadingBlock } from '../PlatformStates'
import { StatusTag } from '../PlatformCommon'
import {
  ASSET_LIFECYCLE_STATES,
  AssetApiError,
  lifecycleIndex,
  lifecycleLabel,
  shortDigest,
  type AssetErrorKind,
} from './assetWorkbenchApi'

const DENIED_KINDS: AssetErrorKind[] = ['forbidden', 'unauthenticated']

/**
 * 统一错误态：
 *   - 403/401 → 独立「无访问权限」区块（不泄露标题/计数/digest）；
 *   - 404 → 独立「未找到」；
 *   - 409 → 独立「状态冲突」并给出刷新动作；
 *   - 其它 → 真实错误 + 域内错误码 + requestId + 重试，绝不显示为 0 行。
 */
export function AssetApiErrorState({
  error,
  onRetry,
  subject = '该资源',
}: {
  error: AssetApiError | null
  onRetry?: () => void
  subject?: string
}) {
  if (!error) return null
  if (error.kind === 'unauthenticated') {
    return (
      <EmptyBlock
        title="未登录或登录已过期"
        description="治理服务返回 401。请通过企业身份登录后重试；本页不展示任何资产内容。"
      />
    )
  }
  if (DENIED_KINDS.includes(error.kind)) {
    return (
      <EmptyBlock
        title="无访问权限"
        description={`治理服务拒绝读取${subject}（HTTP 403 · ${error.code}）。菜单可见不代表已授权；本页不展示标题、计数或 digest。`}
      />
    )
  }
  if (error.kind === 'not_found') {
    return (
      <EmptyBlock
        title="未找到"
        description={`治理服务返回 404（${error.code}）：${error.message}。可能是不存在、已删除，或当前租户不可见。`}
      />
    )
  }
  if (error.kind === 'conflict') {
    return (
      <EmptyBlock
        title="状态冲突（409）"
        description={`${error.code} · ${error.message}。请刷新读取最新 revision/digest 后重试，不要静默覆盖。`}
        action={
          onRetry ? (
            <Button type="button" variant="outline" size="sm" className="button button--secondary button--small" onClick={onRetry}>
              刷新最新状态
            </Button>
          ) : undefined
        }
      />
    )
  }
  const suffix = error.requestId ? ` · requestId=${error.requestId}` : ''
  return <ErrorBlock message={`${error.status ?? '—'} ${error.code}：${error.message}${suffix}`} onRetry={onRetry} />
}

export type BoundaryKey = 'DELIVERY' | 'PUBLICATION' | 'GRANT' | 'ONTOLOGY'

/** 四个「不等于」的固定文案；页面按场景挑选，不合并成一个「已发布」绿标。 */
const BOUNDARY_TEXTS: Record<BoundaryKey, { title: string; detail: string }> = {
  DELIVERY: {
    title: 'Published ≠ Assigned ≠ Loaded',
    detail:
      'Published 只代表资产版本已发布、可被 RolePackage 引用；Assigned 是 Composition/RUN 的分配事实；Loaded 只能由 RUN 的 SessionManifest/loadReport 证明。三者分开显示，不用一个绿标掩盖差异。',
  },
  PUBLICATION: {
    title: 'Asset Publish ≠ Listing Publish',
    detail:
      '资产发布只改变 ASSET 生命周期，不会自动生成或上架 MKT Listing；Listing 发布归 MKT，本页不提供上架按钮，也不写入对方状态。',
  },
  GRANT: {
    title: 'Grant ≠ 数据权限',
    detail:
      'Grant 只是使用权（固定 revision/capabilities/有效期）；实际数据访问由 SEC PDP + GW/PEP 逐次判定，Grant ACTIVE 不等于可读业务数据。',
  },
  ONTOLOGY: {
    title: 'Ontology 注入 ≠ 授权',
    detail:
      'Ontology 编译产物进入 Session 只是语义上下文注入；工具调用与数据访问仍必须经过 PDP/PEP 鉴权，语义定义不产生权限。',
  },
}

const BOUNDARY_ICONS: Record<BoundaryKey, typeof ShieldAlert> = {
  DELIVERY: GitCompareArrows,
  PUBLICATION: ShieldAlert,
  GRANT: KeyRound,
  ONTOLOGY: Network,
}

export function AssetBoundaryNotice({ items, compact = false }: { items: BoundaryKey[]; compact?: boolean }) {
  return (
    <div className={`aw-boundary ${compact ? 'aw-boundary--compact' : ''}`} role="note" aria-label="对象边界说明">
      {items.map((key) => {
        const text = BOUNDARY_TEXTS[key]
        const Icon = BOUNDARY_ICONS[key]
        return (
          <div key={key} className="aw-boundary__item" data-boundary={key}>
            <Icon size={15} />
            <div>
              <strong>{text.title}</strong>
              <p>{text.detail}</p>
            </div>
          </div>
        )
      })}
    </div>
  )
}

/** 生命周期步进器：只显示后端投影 + 来源，不推断未实现的强状态。 */
export function AssetLifecycleStepper({ state, stateSource }: { state: string | null | undefined; stateSource?: string }) {
  const current = lifecycleIndex(state)
  const terminal = state === 'DEPRECATED'
  return (
    <div className="aw-lifecycle" data-state={state ?? 'UNKNOWN'}>
      <div className="aw-lifecycle__track" role="list" aria-label="资产生命周期（投影）">
        {ASSET_LIFECYCLE_STATES.map((step, index) => (
          <span
            key={step}
            role="listitem"
            className={
              index === current ? 'is-current' : index < current ? 'is-done' : terminal && step === 'DEPRECATED' ? 'is-current' : ''
            }
            title={step}
          >
            <i aria-hidden="true" />
            {lifecycleLabel(step)}
          </span>
        ))}
      </div>
      <small>
        当前：<StatusTag value={lifecycleLabel(state)} />
        {stateSource ? ` · 来源 ${stateSource === 'PROJECTION' ? '投影字段' : '兼容字段推导'}` : ' · 数据不可用'}
        {' · 其余状态需满足前序门禁'}
      </small>
    </div>
  )
}

export function AssetTypeBadge({ kind }: { kind: string | null | undefined }) {
  if (!kind) return <span className="aw-type aw-type--unknown">—</span>
  return (
    <span className="aw-type" data-type={kind.toLowerCase()}>
      {kind}
    </span>
  )
}

/** digest 展示：表格里短、详情里全量 title；不截断资产 ID/版本号。 */
export function DigestChip({ value, label = 'contentDigest' }: { value: string | null | undefined; label?: string }) {
  if (!value) return <span className="aw-digest aw-digest--empty">{label} 不可用</span>
  return (
    <span className="aw-digest" title={value}>
      <span>{label}</span>
      <code>{shortDigest(value)}</code>
    </span>
  )
}

export function LockedNote({ children }: { children: ReactNode }) {
  return (
    <p className="aw-locked">
      <Lock size={12} />
      {children}
    </p>
  )
}

export function ReadOnlyBadge({ reason }: { reason: string }) {
  return (
    <span className="aw-readonly" title={reason}>
      <Eye size={12} />只读
    </span>
  )
}

/** 表格骨架：统一空/错误/加载三态，页面只负责列定义。 */
export function AssetTableState({
  loading,
  error,
  empty,
  onRetry,
  subject,
  children,
}: {
  loading: boolean
  error: AssetApiError | null
  empty: boolean
  onRetry?: () => void
  subject?: string
  children: ReactNode
}) {
  if (error) return <AssetApiErrorState error={error} onRetry={onRetry} subject={subject} />
  if (loading) return <LoadingBlock />
  if (empty) {
    return (
      <EmptyBlock
        title="没有匹配的真实记录"
        description="当前筛选条件下治理 API 返回 0 条。可清空筛选或切换租户范围后重试；这与「请求失败」是两种不同状态。"
        action={
          onRetry ? (
            <Button type="button" variant="outline" size="sm" className="button button--secondary button--small" onClick={onRetry}>
              重新读取
            </Button>
          ) : undefined
        }
      />
    )
  }
  return <>{children}</>
}

export function AlertLine({ children }: { children: ReactNode }) {
  return (
    <p className="aw-alertline">
      <AlertTriangle size={12} />
      {children}
    </p>
  )
}

/** 门禁列表：每项都必须给出可读原因，不只隐藏按钮。 */
export function GateList({ blockers, okLabel }: { blockers: string[]; okLabel: string }) {
  if (!blockers.length) return <p className="aw-gate-ok">{okLabel}</p>
  return (
    <ul className="aw-gate-list">
      {blockers.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  )
}
