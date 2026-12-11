import { useMemo, useState } from 'react'
import { Ban, Rocket, ShieldAlert } from 'lucide-react'
import type { PlatformView } from '@/types/platform'
import { PageHeading, StatusTag } from '../PlatformCommon'
import { EmptyBlock, Field, FieldGrid, LoadingBlock } from '../PlatformStates'
import {
  AlertLine,
  AssetApiErrorState,
  AssetBoundaryNotice,
  AssetLifecycleStepper,
  AssetTableState,
  AssetTypeBadge,
  DigestChip,
  GateList,
  LockedNote,
} from './AssetWorkbenchCommon'
import { useAssetApi } from './useAssetApi'
import {
  AssetApiError,
  assetCatalogPath,
  assetDetailPath,
  assetEvaluationRunsPath,
  assetPost,
  assetPublishPath,
  assetVersionDeprecatePath,
  assetVersionLifecyclePath,
  formatTime,
  isEvaluationStale,
  publishReadiness,
  shortDigest,
  type AssetCatalogResponse,
  type AssetDetailResponse,
  type AssetEvaluationRun,
  type AssetLifecycleView,
  type AssetVersionView,
} from './assetWorkbenchApi'

/**
 * A-PB-01 Publication（M1）。
 *
 * 动作边界（P0-1 §9.5「不改后端语义/新增写 API」）：
 *   - 冻结：不在此页发生（Draft → freeze 属既有生产台/P0-4 适配器）；
 *   - 评估：只读（运行入口在既有技术评估）；
 *   - 发布 / 废弃版本：调用**既有** `POST /publish` 与 `POST /versions/:version/deprecate`；
 *   - 审批：本卡未接入资产审批策略/查询 API，只展示 lifecycle 里真实的 approvalId，不伪造 APPROVED；
 *   - 完全不出现 MKT Listing 的上架按钮或状态。
 */
export function PublicationPage({
  onNavigate,
  onOpenAsset,
  onNotify,
}: {
  onNavigate: (view: PlatformView) => void
  onOpenAsset: (assetId: string) => void
  onNotify: (message: string) => void
}) {
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null)
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<AssetApiError | null>(null)
  const [deprecateReason, setDeprecateReason] = useState('')

  const catalog = useAssetApi<AssetCatalogResponse>(assetCatalogPath({ limit: 100 }))
  const assets = useMemo(() => catalog.data?.items ?? [], [catalog.data])
  const activeAsset = assets.find((asset) => asset.id === selectedAssetId) ?? assets[0] ?? null

  const detail = useAssetApi<AssetDetailResponse>(activeAsset ? assetDetailPath(activeAsset.id) : null)
  const versions: AssetVersionView[] = detail.data?.versions ?? []
  const selectedVersion = versions.find((version) => version.id === selectedVersionId) ?? versions[0] ?? null

  const lifecycle = useAssetApi<AssetLifecycleView>(
    selectedVersion ? assetVersionLifecyclePath(selectedVersion.id) : null,
  )
  const runs = useAssetApi<{ items: AssetEvaluationRun[]; nextCursor: string | null }>(
    selectedVersion ? assetEvaluationRunsPath(selectedVersion.id) : null,
  )

  const latestPassedRun = (runs.data?.items ?? []).find((run) => run.status === 'passed') ?? null
  const latestRun = runs.data?.items[0] ?? null
  const readiness = publishReadiness({
    lifecycleState: lifecycle.data?.state,
    evalStatus: selectedVersion?.eval_status,
    versionDigest: selectedVersion?.content_digest,
    latestPassedRunDigest: latestPassedRun?.content_digest ?? null,
    deprecated: selectedVersion?.lifecycleStatus === 'DEPRECATED',
    approvalId: lifecycle.data?.approvalId ?? null,
  })
  const staleEvaluation = isEvaluationStale(latestRun?.content_digest, selectedVersion?.content_digest)

  const refresh = () => {
    detail.reload()
    lifecycle.reload()
    runs.reload()
  }

  const act = async (action: () => Promise<void>) => {
    setBusy(true)
    setActionError(null)
    try {
      await action()
    } catch (cause) {
      const error =
        cause instanceof AssetApiError
          ? cause
          : new AssetApiError('client', null, 'UNEXPECTED_ERROR', cause instanceof Error ? cause.message : String(cause))
      setActionError(error)
      onNotify(`操作失败：${error.code} · ${error.message}`)
    } finally {
      setBusy(false)
    }
  }

  const publish = () => {
    if (!activeAsset || !selectedVersion) return
    if (!window.confirm(`确认发布资产版本 ${activeAsset.id}@${selectedVersion.version}？发布后不可回退，且不会自动上架 MKT Listing。`)) {
      return
    }
    void act(async () => {
      const result = await assetPost<{ id: string; version: string; evaluation_run_id?: string }>(
        assetPublishPath(activeAsset.id, selectedVersion.version),
        {},
      )
      refresh()
      onNotify(`版本 ${result.version} 已发布，绑定评估 ${result.evaluation_run_id ?? '—'}；生命周期状态以投影为准`)
    })
  }

  const deprecate = () => {
    if (!activeAsset || !selectedVersion) return
    if (!window.confirm(`确认废弃资产版本 ${activeAsset.id}@${selectedVersion.version}？历史引用保留，但禁止新引用。`)) return
    void act(async () => {
      await assetPost(assetVersionDeprecatePath(activeAsset.id, selectedVersion.version), {
        reason: deprecateReason.trim() || undefined,
      })
      refresh()
      onNotify(`版本 ${selectedVersion.version} 已废弃（DEPRECATED）`)
    })
  }

  return (
    <section className="platform-page aw-page" data-view="asset-publication">
      <PageHeading
        workspace="资产中心"
        eyebrow="ASSET PUBLICATION / M1"
        title="资产发布"
        description="资产发布（Asset Publication）：冻结版本 + 同 digest 评估 +（按策略）审批 → PUBLISHED。发布资产不等于上架 MKT Listing。"
        secondary="刷新"
        onSecondary={() => {
          catalog.reload()
          refresh()
        }}
      />

      <AssetBoundaryNotice items={['PUBLICATION', 'GRANT']} compact />

      <AssetApiErrorState error={catalog.error} onRetry={catalog.reload} subject="资产目录" />
      {!catalog.error && catalog.loading && !catalog.data && <LoadingBlock />}
      {!catalog.error && !catalog.loading && !assets.length && (
        <EmptyBlock
          title="没有可发布的资产"
          description="资产目录为空。请先在既有生产台/Studio 创建资产并冻结版本。"
          action={
            <button type="button" className="button button--primary button--small" onClick={() => onNavigate('connectors')}>
              打开既有资产生产台
            </button>
          }
        />
      )}

      {assets.length > 0 && (
        <>
          <div className="aw-toolbar">
            <div className="aw-toolbar__filters">
              <label className="aw-field">
                资产
                <select
                  aria-label="选择资产"
                  value={activeAsset?.id ?? ''}
                  onChange={(event) => {
                    setSelectedAssetId(event.target.value)
                    setSelectedVersionId(null)
                  }}
                >
                  {assets.map((asset) => (
                    <option key={asset.id} value={asset.id}>
                      {asset.name} · {asset.id}
                    </option>
                  ))}
                </select>
              </label>
              {activeAsset && <AssetTypeBadge kind={activeAsset.canonicalKind ?? activeAsset.kind} />}
              <button
                type="button"
                className="button button--secondary button--small"
                onClick={() => activeAsset && onOpenAsset(activeAsset.id)}
              >
                打开六 Tab 详情
              </button>
            </div>
          </div>

          <AssetApiErrorState error={detail.error} onRetry={detail.reload} subject="资产版本" />

          {!detail.error && (
            <div className="table-frame">
              <div className="table-caption">
                <span>发布清单：每个 AssetVersion 一条；点击行读取其生命周期投影</span>
                <span>发布只接受同 digest 的 passed 评估</span>
              </div>
              <AssetTableState
                loading={detail.loading}
                error={null}
                empty={!versions.length}
                subject="资产版本"
                onRetry={detail.reload}
              >
                <div className="data-table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>版本</th>
                        <th>digest</th>
                        <th>eval_status</th>
                        <th>版本状态</th>
                        <th>当前发布版本</th>
                        <th>冻结时间</th>
                      </tr>
                    </thead>
                    <tbody>
                      {versions.map((version) => (
                        <tr
                          key={version.id}
                          className={selectedVersion?.id === version.id ? 'is-selected' : ''}
                          onClick={() => setSelectedVersionId(version.id)}
                        >
                          <td>
                            <code className="version-label">{version.version}</code>
                            <code>{version.id}</code>
                          </td>
                          <td>
                            <DigestChip value={version.content_digest} label="" />
                          </td>
                          <td>
                            <StatusTag value={version.eval_status ?? '未评估'} />
                          </td>
                          <td>
                            <StatusTag value={version.lifecycleStatus ?? '—'} />
                          </td>
                          <td>{activeAsset?.current_version === version.version ? '是（兼容字段）' : '否'}</td>
                          <td>{formatTime(version.created_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </AssetTableState>
            </div>
          )}

          {!versions.length && !detail.error && (
            <EmptyBlock
              title="该资产没有不可变版本"
              description="发布只能针对已冻结的 AssetVersion。冻结动作在既有生产台/Studio 执行（本卡不新增冻结 API）。"
              action={
                <button type="button" className="button button--secondary button--small" onClick={() => onNavigate('connectors')}>
                  去冻结版本
                </button>
              }
            />
          )}

          {selectedVersion && (
            <div className="aw-overview-grid">
              <div className="aw-panel">
                <div className="section-heading">
                  <div>
                    <span className="eyebrow">PUBLICATION GATE</span>
                    <h3>发布门禁 · {selectedVersion.version}</h3>
                  </div>
                  <StatusTag
                    value={
                      readiness.publishable
                        ? '可发布'
                        : readiness.published
                          ? '已发布'
                          : readiness.deprecated
                            ? '已废弃'
                            : '被阻断'
                    }
                  />
                </div>

                <AssetLifecycleStepper state={lifecycle.data?.state} stateSource={lifecycle.data?.stateSource} />
                <AssetApiErrorState error={lifecycle.error} onRetry={lifecycle.reload} subject="生命周期" />

                <FieldGrid>
                  <Field label="生命周期状态" value={<StatusTag value={lifecycle.data?.state ?? '数据不可用'} />} />
                  <Field
                    label="状态来源"
                    value={lifecycle.data?.stateSource === 'PROJECTION' ? '投影字段' : lifecycle.data ? '兼容字段推导' : '—'}
                  />
                  <Field label="eval_status" value={<StatusTag value={selectedVersion.eval_status ?? '未评估'} />} />
                  <Field label="评估 digest 一致" value={staleEvaluation ? '否（STALE）' : latestRun ? '是' : '无评估记录'} />
                  <Field label="approvalId" value={lifecycle.data?.approvalId ?? '—'} mono />
                  <Field label="允许迁移" value={lifecycle.data?.allowedTransitions.join(' / ') || '—'} mono />
                  <Field
                    label="最近评估"
                    value={latestRun ? `${latestRun.status} · ${shortDigest(latestRun.content_digest)}` : '—'}
                    mono
                  />
                  <Field label="通过评估 run" value={latestPassedRun?.id ?? '—'} mono />
                </FieldGrid>

                <GateList blockers={readiness.blockers} okLabel="门禁满足：冻结 + 同 digest 评估通过，可执行发布。" />

                <div className="package-stage-actions">
                  <button
                    type="button"
                    className="button button--primary"
                    disabled={busy || !readiness.publishable}
                    title={readiness.publishable ? '调用既有 POST /publish' : readiness.blockers.join('；')}
                    onClick={publish}
                  >
                    <Rocket size={14} />发布该资产版本
                  </button>
                  <button
                    type="button"
                    className="button button--secondary"
                    disabled={busy || readiness.deprecated}
                    onClick={deprecate}
                    title={readiness.deprecated ? '已废弃' : '调用既有 POST /versions/:version/deprecate'}
                  >
                    <Ban size={14} />废弃该版本
                  </button>
                </div>

                <label className="package-field">
                  废弃原因（写入 deprecation_reason，最长 500 字）
                  <input
                    aria-label="废弃原因"
                    value={deprecateReason}
                    onChange={(event) => setDeprecateReason(event.target.value)}
                    placeholder="例如：被 1.1.0 取代"
                  />
                </label>

                <AssetApiErrorState error={actionError} onRetry={() => setActionError(null)} subject="发布动作" />
                <LockedNote>
                  发布后不可原地回滚：变更必须新 Draft → 新 AssetVersion → 重新评估/审批。审批策略与签名（ReleaseManifest）不在资产页面伪造。
                </LockedNote>
              </div>

              <div className="aw-panel">
                <div className="section-heading">
                  <div>
                    <span className="eyebrow">EVENTS / IMMUTABLE HISTORY</span>
                    <h3>发布与生命周期历史</h3>
                  </div>
                  <code>{lifecycle.data?.events?.length ?? 0} 条</code>
                </div>
                <AssetApiErrorState error={runs.error} onRetry={runs.reload} subject="评估记录" />
                <ul className="aw-events">
                  {(lifecycle.data?.events ?? []).map((event) => (
                    <li key={event.eventId}>
                      <span>{formatTime(event.occurredAt)}</span>
                      <span>
                        <strong>
                          {event.fromState ?? '∅'} → {event.toState}
                        </strong>
                        <p>
                          {event.actor ?? '—'} · {event.reason ?? '未记录原因'}
                          {event.approvalId ? ` · approval ${event.approvalId}` : ''}
                        </p>
                        {event.contentDigest && <code>digest {shortDigest(event.contentDigest)}</code>}
                      </span>
                    </li>
                  ))}
                  {!lifecycle.data?.events?.length && (
                    <li className="hint">尚无生命周期事件。冻结/评估/发布会各自写入事件（P0-2 观察器 + 事务内写入）。</li>
                  )}
                </ul>

                <div className="section-heading" style={{ marginTop: 16 }}>
                  <div>
                    <span className="eyebrow">APPROVAL / SEC</span>
                    <h3>审批事实</h3>
                  </div>
                  <ShieldAlert size={15} />
                </div>
                <FieldGrid>
                  <Field label="approvalId（lifecycle）" value={lifecycle.data?.approvalId ?? '—'} mono />
                  <Field label="审批查询 API" value="本卡未接入" />
                  <Field label="是否需要审批" value="由后端策略决定（前端不臆造）" />
                  <Field label="审批绑定" value="SEC Approval 绑定 payloadHash，不绑定 latest" />
                </FieldGrid>
                <AlertLine>
                  若资产策略要求审批，发布动作会被治理服务按真实策略拒绝（409/403）；本页不显示伪造的 APPROVED，也不代替 SEC 审批。
                </AlertLine>

                <div className="section-heading" style={{ marginTop: 16 }}>
                  <div>
                    <span className="eyebrow">MKT BOUNDARY</span>
                    <h3>与 Listing 发布的关系</h3>
                  </div>
                </div>
                <div className="platform-notice">
                  <span>
                    本页没有任何「上架/发布 Listing」按钮。资产发布只写 ASSET 状态；Listing 的创建、提交、审核与上下架归 MKT（M1
                    不含消费者 UI）。MKT 侧引用该资产的清单不在本页读取。
                  </span>
                </div>
                <button type="button" className="button button--secondary button--small" onClick={() => onNavigate('asset-registry')}>
                  返回资产注册表
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  )
}
