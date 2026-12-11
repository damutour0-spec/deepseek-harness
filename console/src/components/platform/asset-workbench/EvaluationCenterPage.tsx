import { useMemo, useState } from 'react'
import { Activity, ArrowRight, RefreshCw } from 'lucide-react'
import type { PlatformView } from '@/types/platform'
import type { MetricItem } from '@/types/platform'
import { Metrics, PageHeading, StatusTag } from '../PlatformCommon'
import { EmptyBlock, Field, FieldGrid, LoadingBlock } from '../PlatformStates'
import { AlertLine, AssetApiErrorState, AssetTableState, DigestChip } from './AssetWorkbenchCommon'
import { useAssetApi } from './useAssetApi'
import {
  assetDetailPath,
  assetEvaluationRunsPath,
  assetVersionPath,
  checksSummary,
  formatTime,
  isEvaluationStale,
  shortDigest,
  type AssetDetailResponse,
  type AssetEvaluationRun,
  type AssetVersionView,
} from './assetWorkbenchApi'

/**
 * A-EV-01 Evaluation Center（M1）。
 * 只读聚合 `/api/v1/asset-evaluation-runs`（真实表 asset_evaluation_runs）：
 *   - 列表本身按资产版本绑定；展开某条 run 时才读取该版本，用于 digest 一致性（STALE）判定；
 *   - 无专项 Evaluator / 无记录时显示空态，不伪造分数或「通过」。
 */
export function EvaluationCenterPage({
  onNavigate,
  onOpenAsset,
}: {
  onNavigate: (view: PlatformView) => void
  onOpenAsset: (assetId: string) => void
}) {
  const [statusFilter, setStatusFilter] = useState('')
  const [datasetFilter, setDatasetFilter] = useState('')
  const [versionFilter, setVersionFilter] = useState('')
  const [appliedVersionFilter, setAppliedVersionFilter] = useState('')
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null)

  const runs = useAssetApi<{ items: AssetEvaluationRun[]; nextCursor: string | null }>(
    assetEvaluationRunsPath(appliedVersionFilter || undefined),
  )
  const items = useMemo(() => runs.data?.items ?? [], [runs.data])
  const selectedRun = items.find((run) => run.id === selectedRunId) ?? null

  const versionDetail = useAssetApi<AssetVersionView>(selectedRun ? assetVersionPath(selectedRun.asset_version_id) : null)
  const assetDetail = useAssetApi<AssetDetailResponse>(
    versionDetail.data?.asset_id ? assetDetailPath(versionDetail.data.asset_id) : null,
  )

  const visible = items
    .filter((run) => !statusFilter || run.status === statusFilter)
    .filter(
      (run) => !datasetFilter.trim() || run.dataset_version.toLowerCase().includes(datasetFilter.trim().toLowerCase()),
    )

  const passed = items.filter((run) => run.status === 'passed').length
  const failed = items.length - passed
  const staleSelected = selectedRun
    ? isEvaluationStale(selectedRun.content_digest, versionDetail.data?.content_digest)
    : false
  const summary = checksSummary(selectedRun?.checks)

  const metrics: MetricItem[] = [
    { label: '评估记录', value: String(items.length), note: appliedVersionFilter ? '按版本过滤' : '最近 200 条真实记录' },
    { label: '通过', value: String(passed), note: 'status=passed' },
    { label: '未通过', value: String(failed), note: 'status≠passed', alert: failed > 0 },
    {
      label: '当前选中版本',
      value: selectedRun ? (staleSelected ? 'STALE' : 'CURRENT') : '—',
      note: selectedRun ? '按 contentDigest 一致性判定' : '展开一条记录后判定',
      alert: staleSelected,
    },
  ]

  return (
    <section className="platform-page aw-page" data-view="asset-evaluation">
      <PageHeading
        workspace="资产中心"
        eyebrow="EVALUATION CENTER / M1"
        title="评估中心"
        description="跨资产查看真实评估运行与证据。评估必须绑定 contentDigest；失败或过期（STALE）不能用于发布。"
        secondary="刷新"
        onSecondary={runs.reload}
      />

      <div className="aw-toolbar">
        <div className="aw-toolbar__filters">
          <label className="aw-field">
            结果
            <select aria-label="评估结果筛选" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
              <option value="">全部结果</option>
              <option value="passed">passed</option>
              <option value="failed">failed</option>
            </select>
          </label>
          <label className="aw-field">
            数据集版本
            <input
              aria-label="数据集版本筛选"
              value={datasetFilter}
              placeholder="technical-regression-v1"
              onChange={(event) => setDatasetFilter(event.target.value)}
            />
          </label>
          <label className="aw-field">
            AssetVersion ID（服务端过滤）
            <input
              aria-label="AssetVersion 过滤"
              value={versionFilter}
              placeholder="留空=全部版本"
              onChange={(event) => setVersionFilter(event.target.value)}
            />
          </label>
          <button
            type="button"
            className="button button--primary button--small"
            onClick={() => setAppliedVersionFilter(versionFilter.trim())}
          >
            应用版本过滤
          </button>
          <button
            type="button"
            className="button button--secondary button--small"
            onClick={() => {
              setVersionFilter('')
              setAppliedVersionFilter('')
              setStatusFilter('')
              setDatasetFilter('')
              runs.reload()
            }}
          >
            <RefreshCw size={13} />清空条件
          </button>
        </div>
      </div>

      <AssetApiErrorState error={runs.error} onRetry={runs.reload} subject="评估记录" />
      {!runs.error && runs.loading && !runs.data && <LoadingBlock label="正在读取评估记录…" />}

      {!runs.error && !runs.loading && !items.length && (
        <EmptyBlock
          title={appliedVersionFilter ? '该版本没有评估记录' : '暂无评估记录'}
          description="真实评估表 asset_evaluation_runs 没有返回记录。评估运行入口在既有资产生产台；本页不生成模拟记录。"
          action={
            <button type="button" className="button button--secondary button--small" onClick={() => onNavigate('connectors')}>
              打开既有评估入口
            </button>
          }
        />
      )}

      {!runs.error && items.length > 0 && (
        <>
          <Metrics items={metrics} />

          <div className="table-frame">
            <div className="table-caption">
              <span>
                显示 {visible.length} / {items.length} 条真实记录
              </span>
              <span>status/dataset 为当前记录集内前端筛选；AssetVersion 过滤走服务端</span>
            </div>
            <AssetTableState loading={false} error={null} empty={!visible.length} subject="评估记录">
              <div className="data-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>EvaluationRun</th>
                      <th>AssetVersion</th>
                      <th>digest</th>
                      <th>dataset / gate</th>
                      <th>status</th>
                      <th>checks</th>
                      <th>创建时间</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((run) => {
                      const runSummary = checksSummary(run.checks)
                      return (
                        <tr
                          key={run.id}
                          className={selectedRunId === run.id ? 'is-selected' : ''}
                          onClick={() => setSelectedRunId(run.id)}
                        >
                          <td>
                            <code>{run.id}</code>
                          </td>
                          <td>
                            <code>{run.asset_version_id}</code>
                          </td>
                          <td>
                            <DigestChip value={run.content_digest} label="" />
                          </td>
                          <td>
                            {run.dataset_version} · {run.gate_version}
                          </td>
                          <td>
                            <StatusTag value={run.status} />
                          </td>
                          <td>
                            {runSummary.passed}/{runSummary.total} 通过
                            {runSummary.failed > 0 ? ` · ${runSummary.failed} 失败` : ''}
                          </td>
                          <td>{formatTime(run.created_at)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </AssetTableState>
          </div>

          {!selectedRun && (
            <div className="aw-panel">
              <div className="section-heading">
                <div>
                  <span className="eyebrow">RUN DETAIL</span>
                  <h3>选择一条评估记录</h3>
                </div>
              </div>
              <p className="hint">选中后读取该 AssetVersion（用于 digest 一致性判定）与所属资产。未选中时不猜测 STALE。</p>
            </div>
          )}

          {selectedRun && (
            <div className="aw-overview-grid">
              <div className="aw-panel">
                <div className="section-heading">
                  <div>
                    <span className="eyebrow">CHECKS / EVIDENCE</span>
                    <h3>{selectedRun.id}</h3>
                  </div>
                  <StatusTag value={selectedRun.status} />
                </div>
                <FieldGrid>
                  <Field label="assetsVersion" value={selectedRun.asset_version_id} mono />
                  <Field label="datasetVersion" value={selectedRun.dataset_version} />
                  <Field label="gateVersion" value={selectedRun.gate_version} />
                  <Field label="createdBy" value={selectedRun.created_by ?? '—'} />
                  <Field label="createdAt" value={formatTime(selectedRun.created_at)} />
                  <Field label="finishedAt" value={formatTime(selectedRun.finished_at)} />
                  <Field label="checks" value={`${summary.passed}/${summary.total} 通过 · ${summary.warnings} warning`} />
                  <Field
                    label="digest 绑定"
                    value={<StatusTag value={staleSelected ? 'STALE（digest 不一致）' : 'CURRENT（同 digest）'} />}
                  />
                </FieldGrid>
                <ul className="aw-events">
                  {(selectedRun.checks ?? []).map((check) => (
                    <li key={check.key}>
                      <span>{check.passed ? 'PASS' : check.warning ? 'WARN' : 'FAIL'}</span>
                      <span>
                        <strong>{check.key}</strong>
                        <p>{check.message ?? '未提供 message'}</p>
                      </span>
                    </li>
                  ))}
                  {!selectedRun.checks?.length && <li className="hint">该 run 未返回 checks 明细（不显示「全部通过」）。</li>}
                </ul>
              </div>

              <div className="aw-panel">
                <div className="section-heading">
                  <div>
                    <span className="eyebrow">BOUND VERSION</span>
                    <h3>绑定版本与资产</h3>
                  </div>
                </div>
                <AssetApiErrorState error={versionDetail.error} onRetry={versionDetail.reload} subject="绑定版本" />
                {versionDetail.loading && <LoadingBlock />}
                {versionDetail.data && (
                  <FieldGrid>
                    <Field label="AssetVersion" value={versionDetail.data.id} mono />
                    <Field label="版本号" value={versionDetail.data.version} mono />
                    <Field label="版本 digest" value={shortDigest(versionDetail.data.content_digest)} mono />
                    <Field label="eval_status" value={<StatusTag value={versionDetail.data.eval_status ?? '未评估'} />} />
                    <Field label="版本状态" value={<StatusTag value={versionDetail.data.lifecycleStatus ?? '—'} />} />
                    <Field label="内容脱敏" value={versionDetail.data.contentRedacted ? '是' : '否'} />
                  </FieldGrid>
                )}
                <AssetApiErrorState error={assetDetail.error} onRetry={assetDetail.reload} subject="所属资产" />
                {assetDetail.data && (
                  <FieldGrid>
                    <Field label="资产" value={assetDetail.data.name} />
                    <Field label="资产 ID" value={assetDetail.data.id} mono />
                    <Field label="类型" value={assetDetail.data.canonicalKind ?? assetDetail.data.kind} />
                    <Field label="定义状态" value={<StatusTag value={assetDetail.data.status} />} />
                  </FieldGrid>
                )}
                {versionDetail.data?.asset_id && (
                  <button
                    type="button"
                    className="button button--secondary button--small"
                    onClick={() => onOpenAsset(versionDetail.data!.asset_id)}
                  >
                    打开资产六 Tab 详情 <ArrowRight size={12} />
                  </button>
                )}
                <AlertLine>无专项 Evaluator 的类型不做评分：本页只显示真实 checks；评估失败或 STALE 会阻断发布。</AlertLine>
                <p className="hint">
                  <Activity size={12} /> 运行/重跑评估由既有技术评估入口执行（本卡不重复写入流程），本页保持只读证据视角。
                </p>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  )
}
