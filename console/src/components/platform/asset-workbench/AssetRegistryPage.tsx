import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, RefreshCw, Search } from 'lucide-react'
import type { PlatformView } from '@/types/platform'
import { PageHeading, StatusTag } from '../PlatformCommon'
import { EmptyBlock, LoadingBlock } from '../PlatformStates'
import { AlertLine, AssetApiErrorState, AssetTableState, AssetTypeBadge } from './AssetWorkbenchCommon'
import { useAssetApi } from './useAssetApi'
import {
  assetCatalogPath,
  formatTime,
  readRegistryFilters,
  registryCatalogFilters,
  writeRegistryFilters,
  type AssetCatalogResponse,
  type RegistryUrlFilters,
} from './assetWorkbenchApi'

const STATUS_OPTIONS = [
  { value: '', label: '全部定义状态' },
  { value: 'draft', label: 'draft（草稿）' },
  { value: 'active', label: 'active（已激活）' },
  { value: 'deprecated', label: 'deprecated（已废弃）' },
]

/**
 * A-RG-01 Asset Registry（M1）。
 * 筛选走服务端真实参数（catalog-service.ts catalogFilters），并与 URL 双向同步；
 * 表格只显示 Asset 定义/版本生命周期，**不显示 Listing 状态**，避免两套状态机混淆。
 */
export function AssetRegistryPage({
  onNavigate,
  onOpenAsset,
}: {
  onNavigate: (view: PlatformView) => void
  onOpenAsset: (assetId: string) => void
}) {
  const [filters, setFilters] = useState<RegistryUrlFilters>(() =>
    readRegistryFilters(typeof window === 'undefined' ? '' : window.location.search),
  )
  const [draftQuery, setDraftQuery] = useState(filters.q)
  const [cursorStack, setCursorStack] = useState<Array<string | null>>([null])
  const [pageIndex, setPageIndex] = useState(0)
  const [kindDraft, setKindDraft] = useState(filters.kind)
  const [ownerDraft, setOwnerDraft] = useState(filters.owner)
  const [tenantDraft, setTenantDraft] = useState(filters.tenantId)

  const cursor = cursorStack[pageIndex] ?? null
  const catalog = useAssetApi<AssetCatalogResponse>(assetCatalogPath(registryCatalogFilters(filters, cursor, 50)))
  const items = useMemo(() => catalog.data?.items ?? [], [catalog.data])

  // RG-1：筛选与 URL 同步（可分享/刷新后保持）。只在值真正变化时写历史，避免无意义记录。
  useEffect(() => {
    if (typeof window === 'undefined') return
    const query = writeRegistryFilters(filters)
    const next = `${window.location.pathname}${query ? `?${query}` : ''}`
    const current = `${window.location.pathname}${window.location.search}`
    if (next !== current) window.history.replaceState(null, '', next)
  }, [filters])

  const applyFilters = (patch: Partial<RegistryUrlFilters>) => {
    setFilters((current) => ({ ...current, ...patch }))
    setCursorStack([null])
    setPageIndex(0)
  }

  const resetFilters = () => {
    setDraftQuery('')
    setKindDraft('')
    setOwnerDraft('')
    setTenantDraft('')
    setFilters(readRegistryFilters(''))
    setCursorStack([null])
    setPageIndex(0)
  }

  const nextPage = () => {
    const nextCursor = catalog.data?.nextCursor
    if (!nextCursor) return
    setCursorStack((current) => {
      const truncated = current.slice(0, pageIndex + 1)
      return [...truncated, nextCursor]
    })
    setPageIndex((value) => value + 1)
  }

  const prevPage = () => {
    if (pageIndex === 0) return
    setPageIndex((value) => value - 1)
  }

  const pageSize = items.length
  const hasFilters = Boolean(filters.q || filters.kind || filters.status || filters.owner || filters.tenantId)

  return (
    <section className="platform-page aw-page" data-view="asset-registry">
      <PageHeading
        workspace="资产中心"
        eyebrow="ASSET REGISTRY / M1"
        title="资产注册表"
        description="按类型、定义状态、Owner、租户搜索真实资产目录。筛选与 URL 同步；行只显示 Asset 生命周期，不混入 MKT Listing 状态。"
        secondary="刷新"
        onSecondary={catalog.reload}
      />

      <div className="aw-toolbar">
        <div className="aw-toolbar__filters">
          <label className="inline-search">
            <Search size={14} />
            <input
              aria-label="搜索资产名称"
              value={draftQuery}
              placeholder="名称（服务端 ILIKE）"
              onChange={(event) => setDraftQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') applyFilters({ q: draftQuery.trim() })
              }}
            />
          </label>
          <label className="aw-field">
            类型
            <input
              aria-label="资产类型"
              value={kindDraft}
              placeholder="ontology/tool/skill/knowledge"
              onChange={(event) => setKindDraft(event.target.value)}
              onBlur={() => applyFilters({ kind: kindDraft.trim() })}
            />
          </label>
          <label className="aw-field">
            定义状态
            <select
              aria-label="定义状态筛选"
              value={filters.status}
              onChange={(event) => applyFilters({ status: event.target.value })}
            >
              {STATUS_OPTIONS.map((option) => (
                <option key={option.value || 'all'} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="aw-field">
            Owner
            <input
              aria-label="Owner 筛选"
              value={ownerDraft}
              placeholder="owner id"
              onChange={(event) => setOwnerDraft(event.target.value)}
              onBlur={() => applyFilters({ owner: ownerDraft.trim() })}
            />
          </label>
          <label className="aw-field">
            租户
            <input
              aria-label="租户筛选"
              value={tenantDraft}
              placeholder="留空=当前身份"
              onChange={(event) => setTenantDraft(event.target.value)}
              onBlur={() => applyFilters({ tenantId: tenantDraft.trim() })}
            />
          </label>
          <button
            type="button"
            className="button button--primary button--small"
            onClick={() => applyFilters({ q: draftQuery.trim() })}
          >
            应用搜索
          </button>
          <button type="button" className="button button--secondary button--small" onClick={resetFilters}>
            清空筛选
          </button>
          <button type="button" className="button button--secondary button--small" onClick={catalog.reload}>
            <RefreshCw size={13} />刷新
          </button>
        </div>
      </div>

      <div className="platform-notice">
        <span>
          既有「资产目录与版本」生产台（草案/冻结/依赖/影响/Variant）保留在导航中，与本页共用同一{' '}
          <code>/api/v1/assets</code>，不新建第二套目录。本页只做 M1 注册表入口；跨租户或未授权资产不会出现在结果或总数里。
        </span>
      </div>

      {catalog.error && <AssetApiErrorState error={catalog.error} onRetry={catalog.reload} subject="资产目录" />}

      {!catalog.error && catalog.loading && !catalog.data && <LoadingBlock />}

      {!catalog.error && !catalog.loading && items.length === 0 && (
        <EmptyBlock
          title={hasFilters ? '当前筛选没有匹配资产' : '资产目录为空'}
          description={
            hasFilters
              ? '真实 API 返回 0 条匹配记录（不是请求失败）。可清空筛选，或检查类型/状态/租户条件。'
              : '治理目录暂无资产定义。可在既有生产台登记，或进入 Studio 创建类型资产。'
          }
          action={
            hasFilters ? (
              <button type="button" className="button button--secondary button--small" onClick={resetFilters}>
                清空筛选
              </button>
            ) : (
              <button type="button" className="button button--primary button--small" onClick={() => onNavigate('connectors')}>
                打开既有资产生产台
              </button>
            )
          }
        />
      )}

      {!catalog.error && items.length > 0 && (
        <div className="table-frame">
          <div className="table-caption">
            <span>
              第 {pageIndex + 1} 页 · {pageSize} 条真实记录
              {typeof catalog.data?.totalCount === 'number' ? ` / 共 ${catalog.data.totalCount} 条` : ' · 服务端未返回总数'}
            </span>
            <span>点击行进入六 Tab 详情；本页不做批量发布/废弃</span>
          </div>
          <AssetTableState loading={false} error={null} empty={false} subject="资产目录">
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>资产</th>
                    <th>类型</th>
                    <th>当前版本</th>
                    <th>定义状态</th>
                    <th>Owner</th>
                    <th>租户</th>
                    <th>更新时间</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((asset) => (
                    <tr key={asset.id} onClick={() => onOpenAsset(asset.id)}>
                      <td>
                        <div className="asset-name">
                          <span>{asset.name}</span>
                          <code>{asset.id}</code>
                        </div>
                      </td>
                      <td>
                        <AssetTypeBadge kind={asset.canonicalKind ?? asset.canonical_kind ?? asset.kind} />
                      </td>
                      <td>
                        <code className="version-label">{asset.current_version ?? '未创建版本'}</code>
                      </td>
                      <td>
                        <StatusTag value={asset.status} />
                      </td>
                      <td>{asset.owner ?? '—'}</td>
                      <td>
                        <code>{asset.tenant_id}</code>
                      </td>
                      <td>{formatTime(asset.updated_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </AssetTableState>
          <div className="aw-pager">
            <span>
              keyset 分页（cursor）· 第 {pageIndex + 1} 页
            </span>
            <button type="button" onClick={prevPage} disabled={pageIndex === 0}>
              <ChevronLeft size={12} />上一页
            </button>
            <button type="button" onClick={nextPage} disabled={!catalog.data?.nextCursor}>
              下一页<ChevronRight size={12} />
            </button>
          </div>
        </div>
      )}

      <AlertLine>
        版本级生命周期（DRAFT → … → PUBLISHED）来自 P0-2 投影，只能在资产详情按版本查看；列表里的定义状态不代替发布状态。
      </AlertLine>
    </section>
  )
}
