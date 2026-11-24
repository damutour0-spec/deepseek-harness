import { useMemo, useState } from 'react'
import { AlertTriangle, ArrowRight, Clock3, RefreshCw, ShieldCheck, Stethoscope } from 'lucide-react'
import type { PlatformView } from '@/types/platform'
import type { MetricItem } from '@/types/platform'
import { Metrics, PageHeading, StatusTag } from '../PlatformCommon'
import { EmptyBlock, Field, FieldGrid, LoadingBlock } from '../PlatformStates'
import { AlertLine, AssetApiErrorState, AssetBoundaryNotice } from './AssetWorkbenchCommon'
import { useAssetApi } from './useAssetApi'
import {
  assetCatalogPath,
  assetEvaluationRunsPath,
  checksSummary,
  formatTime,
  summarizeCatalog,
  type AssetCatalogResponse,
  type AssetEvaluationRun,
} from './assetWorkbenchApi'

/**
 * A-OV-01 Asset Overview（M1）。
 * 聚合口径只有两种：真实端点返回的目录行 / 真实评估记录。
 * 没有资产审批查询端点，因此「待审批」显示「数据不可用」，不写 0。
 */
export function AssetOverviewPage({
  onNavigate,
  onOpenAsset,
}: {
  onNavigate: (view: PlatformView) => void
  onOpenAsset: (assetId: string) => void
}) {
  const [tenantDraft, setTenantDraft] = useState('')
  const [tenantScope, setTenantScope] = useState('')
  const catalog = useAssetApi<AssetCatalogResponse>(assetCatalogPath({ limit: 100, tenantId: tenantScope || undefined }))
  const runs = useAssetApi<{ items: AssetEvaluationRun[]; nextCursor: string | null }>(assetEvaluationRunsPath())

  const items = useMemo(() => catalog.data?.items ?? [], [catalog.data])
  const summary = useMemo(() => summarizeCatalog(items, catalog.data?.totalCount), [items, catalog.data?.totalCount])
  const runItems = useMemo(() => runs.data?.items ?? [], [runs.data])

  const activeAssets = items.filter((asset) => asset.status === 'active')
  const deprecatedAssets = items.filter((asset) => asset.status === 'deprecated')
  const notFrozen = items.filter((asset) => !asset.current_version)
  const failedRuns = runItems.filter((run) => run.status !== 'passed')
  const recent = useMemo(
    () =>
      [...items]
        .sort((a, b) => String(b.updated_at ?? '').localeCompare(String(a.updated_at ?? '')))
        .slice(0, 8),
    [items],
  )

  const reloadAll = () => {
    catalog.reload()
    runs.reload()
  }

  const metrics: MetricItem[] = [
    {
      label: '资产定义',
      value: summary.totalIsPageOnly ? `${summary.total}+` : String(summary.total),
      note: summary.totalIsPageOnly ? '服务端未返回 totalCount，仅当前页' : '治理目录 totalCount（真实）',
    },
    {
      label: '已激活（definition）',
      value: String(activeAssets.length),
      note: 'definition.status=active；版本级发布见详情',
    },
    {
      label: '评估未通过',
      value: String(failedRuns.length),
      note: `${runItems.length} 条真实评估记录（最近 200）`,
      alert: failedRuns.length > 0,
    },
    {
      label: '待审批',
      value: '—',
      note: '资产审批查询 API 未接入，数据不可用',
    },
  ]

  const maxType = Math.max(1, ...summary.byType.map((entry) => entry.count))

  return (
    <section className="platform-page aw-page" data-view="asset-overview">
      <PageHeading
        workspace="资产中心"
        eyebrow="ASSET OVERVIEW / M1"
        title="资产总览"
        description="只聚合治理 API 真实返回的目录行与评估记录；生命周期为 P0-2 投影。「已发布」不代表已分配或已加载。"
        secondary="刷新真实数据"
        onSecondary={reloadAll}
      />

      <div className="aw-toolbar">
        <div className="aw-toolbar__filters">
          <label className="aw-field">
            租户 / 可见范围
            <input
              aria-label="租户范围"
              placeholder="留空=当前身份默认范围"
              value={tenantDraft}
              onChange={(event) => setTenantDraft(event.target.value)}
            />
          </label>
          <button
            type="button"
            className="button button--secondary button--small"
            onClick={() => setTenantScope(tenantDraft.trim())}
          >
            应用范围
          </button>
          <button type="button" className="button button--secondary button--small" onClick={reloadAll}>
            <RefreshCw size={13} />刷新
          </button>
          {tenantScope && <code className="hint">跨租户查询若不属于当前身份会返回 403，而不是空列表。</code>}
        </div>
      </div>

      <AssetApiErrorState error={catalog.error} onRetry={catalog.reload} subject="资产目录统计" />

      {!catalog.error && catalog.loading && !catalog.data && <LoadingBlock label="正在读取资产目录与评估记录…" />}

      {!catalog.error && !catalog.loading && items.length === 0 && (
        <EmptyBlock
          title="治理目录暂无资产"
          description="真实 API 返回 0 条资产定义。请先在既有资产生产台登记资产，或切换租户范围后重试。"
          action={
            <button type="button" className="button button--primary button--small" onClick={() => onNavigate('connectors')}>
              打开既有资产生产台
            </button>
          }
        />
      )}

      {!catalog.error && items.length > 0 && (
        <>
          <Metrics items={metrics} />
          <AssetBoundaryNotice items={['DELIVERY', 'PUBLICATION']} compact />

          <div className="aw-overview-grid">
            <div className="aw-panel">
              <div className="section-heading">
                <div>
                  <span className="eyebrow">DISTRIBUTION / REAL ROWS</span>
                  <h3>类型分布</h3>
                </div>
                <code>当前页 {items.length} 条</code>
              </div>
              <ul className="aw-dist">
                {summary.byType.map((entry) => (
                  <li key={entry.key}>
                    <span>{entry.key}</span>
                    <span className="aw-dist__bar">
                      <span style={{ width: `${Math.round((entry.count / maxType) * 100)}%` }} />
                    </span>
                    <code>{entry.count}</code>
                  </li>
                ))}
                {!summary.byType.length && <li className="hint">无类型数据</li>}
              </ul>

              <div className="section-heading" style={{ marginTop: 18 }}>
                <div>
                  <span className="eyebrow">DEFINITION STATUS</span>
                  <h3>定义状态分布</h3>
                </div>
                <code>非版本生命周期</code>
              </div>
              <ul className="aw-dist">
                {summary.byStatus.map((entry) => (
                  <li key={entry.key}>
                    <span>
                      <StatusTag value={entry.key} />
                    </span>
                    <span className="aw-dist__bar">
                      <span style={{ width: `${Math.round((entry.count / Math.max(1, items.length)) * 100)}%` }} />
                    </span>
                    <code>{entry.count}</code>
                  </li>
                ))}
              </ul>
              <AlertLine>
                定义状态（draft/active/deprecated）不是版本生命周期；版本级状态请在资产详情读取 P0-2 投影。
              </AlertLine>
            </div>

            <div className="aw-panel">
              <div className="section-heading">
                <div>
                  <span className="eyebrow">ATTENTION / DOWNSTREAM</span>
                  <h3>需要关注</h3>
                </div>
                <code>{deprecatedAssets.length + notFrozen.length + failedRuns.length} 条</code>
              </div>
              <ul className="aw-attention">
                {failedRuns.slice(0, 4).map((run) => {
                  const checkSummary = checksSummary(run.checks)
                  return (
                    <li key={run.id}>
                      <Stethoscope size={14} />
                      <span>
                        <strong>评估未通过 · {run.id}</strong>
                        <p>
                          版本 <code>{run.asset_version_id}</code> · {run.dataset_version} · checks{' '}
                          {checkSummary.passed}/{checkSummary.total} 通过
                        </p>
                      </span>
                      <button type="button" onClick={() => onNavigate('asset-evaluation')}>
                        评估中心
                      </button>
                    </li>
                  )
                })}
                {deprecatedAssets.slice(0, 4).map((asset) => (
                  <li key={asset.id}>
                    <AlertTriangle size={14} />
                    <span>
                      <strong>已废弃资产 · {asset.name}</strong>
                      <p>
                        <code>{asset.id}</code> · 已废弃定义不再接受新引用；历史版本保留。
                      </p>
                    </span>
                    <button type="button" onClick={() => onOpenAsset(asset.id)}>
                      查看详情
                    </button>
                  </li>
                ))}
                {notFrozen.slice(0, 4).map((asset) => (
                  <li key={asset.id}>
                    <Clock3 size={14} />
                    <span>
                      <strong>尚无不可变版本 · {asset.name}</strong>
                      <p>
                        <code>{asset.id}</code> · 无 current_version；冻结与评估后才能发布。
                      </p>
                    </span>
                    <button type="button" onClick={() => onOpenAsset(asset.id)}>
                      查看详情
                    </button>
                  </li>
                ))}
                {!failedRuns.length && !deprecatedAssets.length && !notFrozen.length && (
                  <li>
                    <ShieldCheck size={14} />
                    <span>
                      <strong>没有需要立即关注的记录</strong>
                      <p>评估记录全部通过，且当前页没有再废弃/未冻结资产。</p>
                    </span>
                    <span />
                  </li>
                )}
              </ul>
              {runs.error && <AlertLine>评估记录读取失败，关注列表可能不完整（见下方错误码）。</AlertLine>}
              <AssetApiErrorState error={runs.error} onRetry={runs.reload} subject="评估记录" />
            </div>
          </div>

          <div className="aw-panel">
            <div className="section-heading">
              <div>
                <span className="eyebrow">RECENT CATALOG CHANGES</span>
                <h3>最近目录变更</h3>
              </div>
              <code>按 updated_at 排序，非发布事件</code>
            </div>
            <FieldGrid>
              <Field label="最近更新资产" value={recent[0]?.name ?? '—'} />
              <Field label="最近更新时间" value={formatTime(recent[0]?.updated_at)} />
              <Field label="最近更新类型" value={recent[0] ? (recent[0].canonicalKind ?? recent[0].kind) : '—'} />
              <Field label="评估记录快照" value={formatTime(runItems[0]?.created_at)} />
            </FieldGrid>
            <ul className="aw-events">
              {recent.map((asset) => (
                <li key={asset.id}>
                  <span>{formatTime(asset.updated_at)}</span>
                  <span>
                    <strong>{asset.name}</strong>
                    <code>{asset.id}</code> · <StatusTag value={asset.status} />
                    <button type="button" className="aw-link" onClick={() => onOpenAsset(asset.id)}>
                      进入六 Tab 详情 <ArrowRight size={11} />
                    </button>
                  </span>
                </li>
              ))}
              {!recent.length && <li className="hint">当前页没有目录记录。</li>}
            </ul>
          </div>
        </>
      )}
    </section>
  )
}
