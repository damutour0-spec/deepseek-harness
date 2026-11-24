import { useMemo, useState } from 'react'
import { ArrowRight, Boxes, FileCode2, GitCompareArrows, Layers3, Network, ShieldCheck, Workflow } from 'lucide-react'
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
  LockedNote,
  ReadOnlyBadge,
} from './AssetWorkbenchCommon'
import { useAssetApi } from './useAssetApi'
import {
  assetCatalogPath,
  assetDetailPath,
  assetEvaluationRunsPath,
  assetImpactPath,
  assetVersionLifecyclePath,
  assetVersionReferencesPath,
  checksSummary,
  diffJson,
  formatTime,
  isEvaluationStale,
  ontologyDraftCompiledPath,
  ontologyDraftPath,
  shortDigest,
  studioTargetFor,
  type AssetCatalogResponse,
  type AssetDetailResponse,
  type AssetEvaluationRun,
  type AssetImpactResponse,
  type AssetLifecycleView,
  type AssetRolePackageReference,
  type AssetVersionView,
  type OntologyCompiledView,
  type OntologyDraftView,
} from './assetWorkbenchApi'

type Tab = 'overview' | 'definition' | 'versions' | 'dependencies' | 'evaluation' | 'usage'

const TABS: Array<{ id: Tab; label: string; eyebrow: string }> = [
  { id: 'overview', label: 'Overview', eyebrow: '身份 / 生命周期 / 引用' },
  { id: 'definition', label: 'Definition', eyebrow: '类型化定义（只读）' },
  { id: 'versions', label: 'Versions', eyebrow: '不可变版本 / digest / diff' },
  { id: 'dependencies', label: 'Dependencies', eyebrow: '精确版本依赖' },
  { id: 'evaluation', label: 'Evaluation', eyebrow: '评估证据 / STALE' },
  { id: 'usage', label: 'Usage', eyebrow: 'Published / Assigned / Loaded' },
]

function topLevelKeys(value: unknown): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return []
  return Object.keys(value as Record<string, unknown>)
}

/**
 * A-DT-01 Asset Detail 六 Tab（M1 Shell）。
 * 六个 Tab 全部绑定当前选中的 AssetVersion，避免跨版本串数据；
 * 类型化 Definition 只读展示，编辑动作回到既有 Studio（不重造类型编辑器）。
 */
export function AssetDetailPage({
  assetId,
  onOpenAsset,
  onNavigate,
}: {
  assetId: string | null
  onOpenAsset: (assetId: string) => void
  onNavigate: (view: PlatformView) => void
}) {
  const [tab, setTab] = useState<Tab>('overview')
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null)
  const [baselineVersionId, setBaselineVersionId] = useState<string | null>(null)

  const picker = useAssetApi<AssetCatalogResponse>(assetId ? null : assetCatalogPath({ limit: 50 }))
  const detail = useAssetApi<AssetDetailResponse>(assetId ? assetDetailPath(assetId) : null)

  const versions = useMemo<AssetVersionView[]>(() => detail.data?.versions ?? [], [detail.data])
  const selectedVersion = versions.find((item) => item.id === selectedVersionId) ?? versions[0] ?? null
  const baselineVersion = versions.find((item) => item.id === baselineVersionId) ?? versions[1] ?? null
  const typeCode = (detail.data?.canonicalKind ?? detail.data?.canonical_kind ?? detail.data?.kind ?? '').toLowerCase()
  const studioTarget = studioTargetFor(typeCode)

  const lifecycle = useAssetApi<AssetLifecycleView>(
    tab !== 'definition' && selectedVersion ? assetVersionLifecyclePath(selectedVersion.id) : null,
  )
  const runs = useAssetApi<{ items: AssetEvaluationRun[]; nextCursor: string | null }>(
    tab === 'evaluation' && selectedVersion ? assetEvaluationRunsPath(selectedVersion.id) : null,
  )
  const references = useAssetApi<{
    versionId: string
    snapshotAt: string
    references: Array<{
      direction: 'inbound' | 'outbound'
      relationType: string
      sourceVersionId: string
      targetVersionId: string
      sourcePath: string | null
      required: boolean
      reviewStatus: string | null
      refAssetId: string
      refAssetName: string
      refVersion: string
      refCanonicalKind: string
    }>
    rolePackages: AssetRolePackageReference[]
  }>(tab === 'usage' && selectedVersion ? assetVersionReferencesPath(selectedVersion.id) : null)
  const impact = useAssetApi<AssetImpactResponse>(
    tab === 'usage' && assetId && selectedVersion ? assetImpactPath(assetId, selectedVersion.id) : null,
  )

  const isOntology = typeCode === 'ontology'
  const draftSource = useAssetApi<{ draft: OntologyDraftView }>(
    tab === 'definition' && isOntology && assetId && selectedVersion?.draft_id
      ? ontologyDraftPath(assetId, selectedVersion.draft_id)
      : null,
  )
  const draftCompiled = useAssetApi<OntologyCompiledView>(
    tab === 'definition' && isOntology && assetId && selectedVersion?.draft_id
      ? ontologyDraftCompiledPath(assetId, selectedVersion.draft_id)
      : null,
  )

  if (!assetId) {
    return (
      <section className="platform-page aw-page" data-view="asset-detail">
        <PageHeading
          workspace="资产中心"
          eyebrow="ASSET DETAIL / SIX TABS / M1"
          title="资产详情"
          description="从注册表选择一行进入六 Tab 详情；本页不猜测资产内容。"
        />
        {picker.error && <AssetApiErrorState error={picker.error} onRetry={picker.reload} subject="资产目录" />}
        {!picker.error && picker.loading && <LoadingBlock />}
        {!picker.error && !picker.loading && (
          <div className="aw-panel">
            <div className="section-heading">
              <div>
                <span className="eyebrow">SELECT ASSET</span>
                <h3>选择真实资产</h3>
              </div>
              <code>{picker.data?.items.length ?? 0} 条</code>
            </div>
            <ul className="aw-attention">
              {(picker.data?.items ?? []).map((asset) => (
                <li key={asset.id}>
                  <Boxes size={14} />
                  <span>
                    <strong>{asset.name}</strong>
                    <p>
                      <code>{asset.id}</code> · <AssetTypeBadge kind={asset.canonicalKind ?? asset.kind} />
                    </p>
                  </span>
                  <button type="button" onClick={() => onOpenAsset(asset.id)}>
                    打开六 Tab
                  </button>
                </li>
              ))}
              {!picker.data?.items.length && (
                <li>
                  <span>
                    <strong>目录为空</strong>
                    <p>治理 API 返回 0 条资产；请先在既有生产台登记资产。</p>
                  </span>
                  <button type="button" onClick={() => onNavigate('connectors')}>
                    生产台
                  </button>
                </li>
              )}
            </ul>
          </div>
        )}
      </section>
    )
  }

  if (detail.error) {
    return (
      <section className="platform-page aw-page" data-view="asset-detail">
        <PageHeading
          workspace="资产中心"
          eyebrow="ASSET DETAIL / SIX TABS / M1"
          title="资产详情"
          description="真实 API 读取失败；不展示任何猜测内容。"
        />
        <AssetApiErrorState error={detail.error} onRetry={detail.reload} subject="资产详情" />
        <button type="button" className="button button--secondary button--small" onClick={() => onNavigate('asset-registry')}>
          返回注册表
        </button>
      </section>
    )
  }

  if (detail.loading && !detail.data) {
    return (
      <section className="platform-page aw-page" data-view="asset-detail">
        <LoadingBlock label="正在读取资产详情与版本…" />
      </section>
    )
  }

  const asset = detail.data
  const latestRun = runs.data?.items[0] ?? null
  const runSummary = checksSummary(latestRun?.checks)

  return (
    <section className="platform-page aw-page" data-view="asset-detail">
      <PageHeading
        workspace="资产中心"
        eyebrow="ASSET DETAIL / SIX TABS / M1"
        title={asset?.name ?? '资产详情'}
        description="六个 Tab 共用当前选中版本；生命周期为 P0-2 投影，Published / Assigned / Loaded 分开呈现。"
        secondary="返回注册表"
        onSecondary={() => onNavigate('asset-registry')}
      />

      <div className="asset-context-bar">
        <span>
          <strong>{asset?.name ?? '—'}</strong>
          <code>{assetId}</code>
        </span>
        <div className="aw-toolbar__filters">
          <AssetTypeBadge kind={asset?.canonicalKind ?? asset?.kind} />
          <label>
            AssetVersion
            <select
              aria-label="当前资产版本"
              value={selectedVersion?.id ?? ''}
              onChange={(event) => {
                setSelectedVersionId(event.target.value)
                setBaselineVersionId(null)
              }}
            >
              {versions.map((version) => (
                <option key={version.id} value={version.id}>
                  {version.version} · {version.eval_status ?? 'unassessed'} · {version.lifecycleStatus ?? '—'}
                </option>
              ))}
              {!versions.length && <option value="">尚无不可变版本</option>}
            </select>
          </label>
          <ReadOnlyBadge reason="M1 详情只读；编辑动作回到现有 Studio/生产台" />
        </div>
      </div>

      <nav className="asset-workspace-tabs" aria-label="资产详情六 Tab">
        {TABS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            className={tab === entry.id ? 'is-active' : ''}
            onClick={() => setTab(entry.id)}
            title={entry.eyebrow}
          >
            {entry.label}
          </button>
        ))}
      </nav>

      {!versions.length && (
        <div className="platform-notice">
          <span>
            该资产还没有 AssetVersion（只有定义）。Definition 依赖版本内容，Versions/Evaluation/Usage 无数据可读；请在既有生产台/Studio
            创建草稿并冻结后再回到本页。
          </span>
        </div>
      )}

      {tab === 'overview' && (
        <>
          <div className="aw-panel">
            <div className="section-heading">
              <div>
                <span className="eyebrow">IDENTITY / LIFECYCLE</span>
                <h3>身份与生命周期</h3>
              </div>
              <code>{selectedVersion ? `版本 ${selectedVersion.version}` : '无版本'}</code>
            </div>
            <FieldGrid>
              <Field label="资产 ID" value={assetId} mono />
              <Field label="类型（canonical）" value={typeCode || '—'} />
              <Field label="Owner" value={asset?.owner ?? '—'} />
              <Field label="租户" value={asset?.tenant_id ?? '—'} mono />
              <Field label="定义状态" value={<StatusTag value={asset?.status ?? '—'} />} />
              <Field label="当前版本（兼容字段）" value={asset?.current_version ?? '未发布'} mono />
              <Field label="版本生命周期" value={<StatusTag value={lifecycle.data?.state ?? '数据不可用'} />} />
              <Field
                label="引用边数"
                value={detail.data?.references ? String(detail.data.references.length) : '—（服务端未返回）'}
              />
              <Field
                label="审计可读"
                value={
                  detail.data?.auditAvailable === undefined
                    ? '—（服务端未返回）'
                    : detail.data.auditAvailable
                      ? '是（auditor/admin）'
                      : '否'
                }
              />
              <Field
                label="可见性来源"
                value={
                  asset?.accessSource === 'SHARE'
                    ? 'ShareGrant 只读共享'
                    : asset?.accessSource === 'OWNER'
                      ? '同租户 Owner'
                      : '—（服务端未返回 accessSource）'
                }
              />
              <Field label="版本数" value={String(versions.length)} />
              <Field label="最近更新" value={formatTime(asset?.updated_at)} />
            </FieldGrid>

            <AssetLifecycleStepper state={lifecycle.data?.state} stateSource={lifecycle.data?.stateSource} />
            {lifecycle.error && <AssetApiErrorState error={lifecycle.error} onRetry={lifecycle.reload} subject="版本生命周期" />}
            {lifecycle.data && (
              <FieldGrid>
                <Field label="lifecycleRevision" value={String(lifecycle.data.lifecycleRevision ?? '—')} />
                <Field label="终端状态" value={lifecycle.data.terminal ? '是（DEPRECATED）' : '否'} />
                <Field label="允许迁移" value={lifecycle.data.allowedTransitions.join(' / ') || '无'} mono />
                <Field label="approvalId" value={lifecycle.data.approvalId ?? '—'} mono />
              </FieldGrid>
            )}
          </div>

          <div className="aw-overview-grid">
            <div className="aw-panel">
              <div className="section-heading">
                <div>
                  <span className="eyebrow">VERSION DIGEST</span>
                  <h3>当前版本证据</h3>
                </div>
              </div>
              {selectedVersion ? (
                <>
                  <DigestChip value={selectedVersion.content_digest} />
                  <FieldGrid>
                    <Field label="AssetVersion ID" value={selectedVersion.id} mono />
                    <Field label="版本号" value={selectedVersion.version} mono />
                    <Field label="eval_status" value={<StatusTag value={selectedVersion.eval_status ?? '未评估'} />} />
                    <Field label="版本状态（兼容）" value={<StatusTag value={selectedVersion.lifecycleStatus ?? '—'} />} />
                    <Field label="冻结时间" value={formatTime(selectedVersion.created_at)} />
                    <Field label="创建人" value={selectedVersion.created_by ?? '—'} />
                    <Field label="Draft 来源" value={selectedVersion.draft_id ?? '—'} mono />
                    <Field label="内容脱敏" value={selectedVersion.contentRedacted ? '是（无 ast.content.read）' : '否'} />
                  </FieldGrid>
                  {selectedVersion.contentRedacted && (
                    <LockedNote>非 Owner 且未被授予 ast.content.read：schema/deps/acl/source 已由服务端脱敏。</LockedNote>
                  )}
                </>
              ) : (
                <EmptyBlock title="没有不可变版本" description="该资产只有定义；冻结后才能评估与发布。" />
              )}
            </div>

            <div className="aw-panel">
              <div className="section-heading">
                <div>
                  <span className="eyebrow">LIFECYCLE EVENTS</span>
                  <h3>版本事件</h3>
                </div>
                <code>{lifecycle.data?.events?.length ?? 0} 条</code>
              </div>
              <ul className="aw-events">
                {(lifecycle.data?.events ?? []).map((event) => (
                  <li key={event.eventId}>
                    <span>{formatTime(event.occurredAt)}</span>
                    <span>
                      <strong>
                        {event.fromState ?? '∅'} → {event.toState}
                      </strong>
                      <p>
                        {event.actorType ?? 'actor'} · {event.actor ?? '—'} · {event.reason ?? '未记录原因'}
                      </p>
                      {event.contentDigest && <code>{shortDigest(event.contentDigest)}</code>}
                    </span>
                  </li>
                ))}
                {!lifecycle.data?.events?.length && (
                  <li className="hint">该版本尚无生命周期事件；只有冻结/评估/发布事实会写事件。</li>
                )}
              </ul>
              <AssetBoundaryNotice items={['DELIVERY', 'PUBLICATION']} />
            </div>
          </div>
        </>
      )}

      {tab === 'definition' && (
        <div className="aw-panel">
          <div className="section-heading">
            <div>
              <span className="eyebrow">TYPED DEFINITION / READ-ONLY</span>
              <h3>{typeCode ? `${typeCode} 类型化定义` : '类型化定义'}</h3>
            </div>
            <div className="aw-toolbar__filters">
              {studioTarget && (
                <button
                  type="button"
                  className="button button--secondary button--small"
                  onClick={() => onNavigate(studioTarget.view as PlatformView)}
                >
                  在 {studioTarget.label} 编辑
                </button>
              )}
              {isOntology && (
                <button
                  type="button"
                  className="button button--secondary button--small"
                  onClick={() => onNavigate('ontology-editor')}
                >
                  打开 Ontology 编辑与校验
                </button>
              )}
            </div>
          </div>

          {!selectedVersion && <EmptyBlock title="无版本内容" description="Definition 绑定不可变 AssetVersion；请先冻结版本。" />}

          {selectedVersion && isOntology && (
            <>
              {!selectedVersion.draft_id && (
                <AlertLine>
                  该版本的 draft_id 为空，无法通过 ontology-drafts 端点读取 YAML 源；以下仅显示版本内 schema/source。
                </AlertLine>
              )}
              {selectedVersion.draft_id && (
                <>
                  {draftSource.loading && <LoadingBlock label="正在读取 Ontology 草稿…" />}
                  {draftSource.error && (
                    <AssetApiErrorState error={draftSource.error} onRetry={draftSource.reload} subject="Ontology 草稿" />
                  )}
                  {draftSource.data?.draft?.source?.yaml && (
                    <label className="package-field">
                      Source YAML（{draftSource.data.draft.schemaVersion} · revision {draftSource.data.draft.revision}）
                      <textarea readOnly className="aw-code-editor" rows={14} value={draftSource.data.draft.source.yaml} />
                    </label>
                  )}
                  {draftCompiled.error?.kind === 'not_found' ? (
                    <AlertLine>
                      该草稿尚无编译产物（404 ONT_COMPILED_NOT_FOUND）：编译成功前不显示 Compiled JSON。
                    </AlertLine>
                  ) : draftCompiled.error ? (
                    <AssetApiErrorState error={draftCompiled.error} onRetry={draftCompiled.reload} subject="Compiled JSON" />
                  ) : draftCompiled.data ? (
                    <label className="package-field">
                      Compiled JSON（只读）
                      <textarea
                        readOnly
                        className="aw-code-editor"
                        rows={14}
                        value={JSON.stringify(draftCompiled.data.compiled, null, 2)}
                      />
                    </label>
                  ) : null}
                  <FieldGrid>
                    <Field label="sourceDigest" value={draftSource.data?.draft?.sourceDigest ?? '—'} mono />
                    <Field label="compiledDigest" value={draftSource.data?.draft?.compiledDigest ?? '—'} mono />
                    <Field label="compilerVersion" value={draftSource.data?.draft?.compilerVersion ?? '—'} mono />
                    <Field label="message" value={draftSource.data?.draft?.message ?? '—'} />
                  </FieldGrid>
                </>
              )}
              <AssetBoundaryNotice items={['ONTOLOGY']} />
            </>
          )}

          {selectedVersion && !isOntology && (
            <>
              <FieldGrid>
                <Field label="schema 顶层键" value={topLevelKeys(selectedVersion.schema).join(', ') || '—'} mono />
                <Field label="source 顶层键" value={topLevelKeys(selectedVersion.source).join(', ') || '—'} mono />
                <Field label="deps 数量" value={String(Array.isArray(selectedVersion.deps) ? selectedVersion.deps.length : 0)} />
                <Field label="acl 顶层键" value={topLevelKeys(selectedVersion.acl).join(', ') || '—'} mono />
                <Field label="版本" value={selectedVersion.version} mono />
                <Field label="digest" value={shortDigest(selectedVersion.content_digest)} mono />
              </FieldGrid>
              {selectedVersion.contentRedacted ? (
                <EmptyBlock
                  title="定义内容已被服务端脱敏"
                  description="当前身份没有该精确版本的 ast.content.read，schema/source/deps/acl 不返回。这不是「没有内容」。"
                />
              ) : (
                <label className="package-field">
                  类型化内容（schema + source，只读）
                  <textarea
                    readOnly
                    className="aw-code-editor"
                    rows={16}
                    value={JSON.stringify(
                      {
                        schema: selectedVersion.schema ?? null,
                        source: selectedVersion.source ?? null,
                        deps: selectedVersion.deps ?? [],
                        acl: selectedVersion.acl ?? {},
                      },
                      null,
                      2,
                    )}
                  />
                </label>
              )}
              <AlertLine>
                M1 的 Definition 为只读投影；
                {studioTarget ? `类型编辑器仍由 ${studioTarget.label} 提供` : '该类型暂无注册的 Studio 页面'}，本卡不重造类型编辑器。
              </AlertLine>
            </>
          )}
        </div>
      )}

      {tab === 'versions' && (
        <div className="aw-panel">
          <div className="section-heading">
            <div>
              <span className="eyebrow">IMMUTABLE VERSIONS</span>
              <h3>版本、digest 与最小 diff</h3>
            </div>
            <label className="aw-field">
              对比基线
              <select
                aria-label="对比基线版本"
                value={baselineVersion?.id ?? ''}
                onChange={(event) => setBaselineVersionId(event.target.value)}
              >
                {versions
                  .filter((version) => version.id !== selectedVersion?.id)
                  .map((version) => (
                    <option key={version.id} value={version.id}>
                      {version.version} · {version.id}
                    </option>
                  ))}
                {versions.length < 2 && <option value="">无可对比版本</option>}
              </select>
            </label>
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
                    <th>AssetVersion ID</th>
                    <th>digest</th>
                    <th>eval_status</th>
                    <th>版本状态</th>
                    <th>冻结时间</th>
                    <th>创建人</th>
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
                      </td>
                      <td>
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
                        {version.replacedBy && <code> → {version.replacedBy}</code>}
                      </td>
                      <td>{formatTime(version.created_at)}</td>
                      <td>{version.created_by ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </AssetTableState>

          {selectedVersion && (
            <>
              <div className="section-heading" style={{ marginTop: 16 }}>
                <div>
                  <span className="eyebrow">FIELD-LEVEL DIFF</span>
                  <h3>{baselineVersion ? `${baselineVersion.version} → ${selectedVersion.version}` : '无可对比基线'}</h3>
                </div>
                <code>
                  {baselineVersion
                    ? `${diffJson(baselineVersion.schema, selectedVersion.schema).length} 处 schema 差异`
                    : '—'}
                </code>
              </div>
              {(() => {
                const rows = baselineVersion
                  ? diffJson(
                      {
                        schema: baselineVersion.schema ?? null,
                        source: baselineVersion.source ?? null,
                        deps: baselineVersion.deps ?? null,
                      },
                      {
                        schema: selectedVersion.schema ?? null,
                        source: selectedVersion.source ?? null,
                        deps: selectedVersion.deps ?? null,
                      },
                    )
                  : []
                if (!baselineVersion) {
                  return <EmptyBlock title="没有可对比的基线版本" description="至少需要两个 AssetVersion 才能做字段级 diff。" />
                }
                if (!rows.length) return <p className="hint">当前两个版本在 schema/source/deps 上没有差异。</p>
                return (
                  <div className="aw-diff">
                    <div>
                      <strong>字段路径</strong>
                      <strong>{baselineVersion.version}</strong>
                      <strong>{selectedVersion.version}</strong>
                    </div>
                    {rows.slice(0, 80).map((row) => (
                      <div key={row.path}>
                        <code>{row.path}</code>
                        <code>{row.before === undefined ? '（新增）' : JSON.stringify(row.before)}</code>
                        <code>{row.after === undefined ? '（删除）' : JSON.stringify(row.after)}</code>
                      </div>
                    ))}
                    {rows.length > 80 && <p className="hint">仅显示前 80 处差异，共 {rows.length} 处。</p>}
                  </div>
                )
              })()}
              <LockedNote>已冻结/PUBLISHED 版本不可原地编辑：任何修改都必须创建新 Draft 并冻结为新版本。</LockedNote>
            </>
          )}
        </div>
      )}

      {tab === 'dependencies' && (
        <div className="aw-panel">
          <div className="section-heading">
            <div>
              <span className="eyebrow">EXACT VERSION DEPENDENCIES</span>
              <h3>依赖（只读）</h3>
            </div>
            <code>来自 /api/v1/assets/:id 的 references 投影</code>
          </div>
          {(() => {
            const edges = detail.data?.references
            if (!selectedVersion) {
              return <EmptyBlock title="无版本依赖" description="依赖绑定精确 AssetVersion；请先冻结版本。" />
            }
            if (!edges) {
              return (
                <EmptyBlock
                  title="依赖数据不可用"
                  description="该治理进程的资产详情没有返回 references 字段；不显示「无依赖」，也不推断依赖已闭合。"
                />
              )
            }
            if (!edges.length) {
              return (
                <EmptyBlock
                  title="没有依赖或引用"
                  description="治理 API 返回的 references 为空数组；这不代表依赖校验通过。"
                />
              )
            }
            const outgoing = edges.filter((edge) => edge.sourceVersionId === selectedVersion.id)
            const incoming = edges.filter((edge) => edge.targetVersionId === selectedVersion.id)
            return (
              <>
                <div className="section-heading">
                  <div>
                    <span className="eyebrow">UPSTREAM</span>
                    <h3>当前版本依赖（出边）</h3>
                  </div>
                  <code>{outgoing.length} 条</code>
                </div>
                <AssetTableState loading={false} error={null} empty={!outgoing.length} subject="上游依赖">
                  <div className="data-table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>被依赖资产</th>
                          <th>精确版本</th>
                          <th>关系</th>
                          <th>required</th>
                          <th>review</th>
                          <th>sourcePath</th>
                        </tr>
                      </thead>
                      <tbody>
                        {outgoing.map((edge) => (
                          <tr key={`${edge.sourceVersionId}-${edge.targetVersionId}-${edge.sourcePath ?? ''}`}>
                            <td>
                              <div className="asset-name">
                                <span>{edge.refAssetName}</span>
                                <code>{edge.refAssetId}</code>
                              </div>
                            </td>
                            <td>
                              <code>{edge.refVersion}</code>
                            </td>
                            <td>{edge.relationType}</td>
                            <td>{edge.required ? '是（阻断 Build）' : '否'}</td>
                            <td>
                              <StatusTag value={edge.reviewStatus ?? '未评审'} />
                            </td>
                            <td>
                              <code>{edge.sourcePath ?? '—'}</code>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </AssetTableState>

                <div className="section-heading" style={{ marginTop: 16 }}>
                  <div>
                    <span className="eyebrow">DOWNSTREAM</span>
                    <h3>依赖当前版本（入边）</h3>
                  </div>
                  <code>{incoming.length} 条</code>
                </div>
                <AssetTableState loading={false} error={null} empty={!incoming.length} subject="下游引用">
                  <div className="data-table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>引用方资产</th>
                          <th>版本</th>
                          <th>关系</th>
                          <th>required</th>
                          <th>review</th>
                        </tr>
                      </thead>
                      <tbody>
                        {incoming.map((edge) => (
                          <tr key={`${edge.sourceVersionId}-${edge.targetVersionId}-${edge.sourcePath ?? ''}`}>
                            <td>
                              <div className="asset-name">
                                <span>{edge.refAssetName}</span>
                                <code>{edge.refAssetId}</code>
                              </div>
                            </td>
                            <td>
                              <code>{edge.refVersion}</code>
                            </td>
                            <td>{edge.relationType}</td>
                            <td>{edge.required ? '是' : '否'}</td>
                            <td>
                              <StatusTag value={edge.reviewStatus ?? '未评审'} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </AssetTableState>
                <AlertLine>依赖只接受精确 versionId；未闭合依赖阻断 Build，本页不自动升级依赖。</AlertLine>
              </>
            )
          })()}
        </div>
      )}

      {tab === 'evaluation' && (
        <div className="aw-panel">
          <div className="section-heading">
            <div>
              <span className="eyebrow">EVALUATION EVIDENCE</span>
              <h3>当前版本评估记录</h3>
            </div>
            <code>GET /api/v1/asset-evaluation-runs?assetVersionId=…</code>
          </div>

          {!selectedVersion && <EmptyBlock title="无版本可评估" description="评估必须绑定已冻结的 AssetVersion。" />}
          {selectedVersion && (
            <FieldGrid>
              <Field label="评估记录数" value={String(runs.data?.items.length ?? 0)} />
              <Field label="最近状态" value={<StatusTag value={latestRun?.status ?? '无记录'} />} />
              <Field label="checks 通过" value={`${runSummary.passed}/${runSummary.total}`} />
              <Field
                label="STALE"
                value={
                  isEvaluationStale(latestRun?.content_digest, selectedVersion.content_digest)
                    ? '是（digest 不一致）'
                    : '否'
                }
              />
            </FieldGrid>
          )}

          <AssetApiErrorState error={runs.error} onRetry={runs.reload} subject="评估记录" />
          {runs.loading && <LoadingBlock label="正在读取评估记录…" />}
          {!runs.loading && !runs.error && runs.data && selectedVersion && !runs.data.items.length && (
            <EmptyBlock
              title="该版本没有评估记录"
              description="评估运行由既有技术评估入口发起；本卡不再造评估入口，也不显示「通过」或虚构分数。"
              action={
                <button type="button" className="button button--secondary button--small" onClick={() => onNavigate('connectors')}>
                  打开既有评估入口
                </button>
              }
            />
          )}
          {!runs.loading && !runs.error && runSummary.total > 0 && (
            <div className="asset-evaluation-list">
              {(runs.data?.items ?? []).map((run) => {
                const stale = isEvaluationStale(run.content_digest, selectedVersion?.content_digest)
                return (
                  <section key={run.id}>
                    <div>
                      <strong>{run.id}</strong>
                      <span>
                        <StatusTag value={run.status} />
                        {stale && <StatusTag value="STALE（digest 不一致）" />}
                      </span>
                    </div>
                    <code>
                      {run.dataset_version} · {run.gate_version} · {formatTime(run.created_at)} · digest{' '}
                      {shortDigest(run.content_digest)}
                    </code>
                    <ul>
                      {(run.checks ?? []).map((check) => (
                        <li key={check.key} className={check.passed ? 'is-pass' : check.warning ? 'is-warning' : 'is-fail'}>
                          {check.passed ? 'PASS' : check.warning ? 'WARN' : 'FAIL'} · {check.key}
                          {check.message ? ` · ${check.message}` : ''}
                        </li>
                      ))}
                      {!run.checks?.length && <li className="is-warning">该 run 未返回 checks 明细</li>}
                    </ul>
                  </section>
                )
              })}
            </div>
          )}
          <AlertLine>失败/过期（STALE）的评估不能用于发布；发布门禁见「资产发布」页。</AlertLine>
        </div>
      )}

      {tab === 'usage' && (
        <>
          <AssetBoundaryNotice items={['DELIVERY', 'GRANT']} compact />
          <div className="aw-overview-grid">
            <div className="aw-panel">
              <div className="section-heading">
                <div>
                  <span className="eyebrow">ASSIGNED / ROLE PACKAGE</span>
                  <h3>被哪些岗位包引用</h3>
                </div>
                <code>{references.data?.rolePackages.length ?? 0} 条</code>
              </div>
              <AssetApiErrorState error={references.error} onRetry={references.reload} subject="版本引用" />
              {references.loading && <LoadingBlock />}
              {!references.loading && !references.error && !references.data?.rolePackages.length && (
                <EmptyBlock title="没有岗位包引用该版本" description="真实引用查询返回 0 条；这不代表已分配或已加载。" />
              )}
              {Boolean(references.data?.rolePackages.length) && (
                <div className="data-table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>RolePackage</th>
                        <th>Role</th>
                        <th>versionLabel</th>
                        <th>package digest</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(references.data?.rolePackages ?? []).map((item) => (
                        <tr key={`${item.rolePackageId}-${item.assetVersionId}`}>
                          <td>
                            <code>{item.rolePackageId}</code>
                          </td>
                          <td>
                            <code>{item.roleId}</code>
                          </td>
                          <td>{item.versionLabel ?? '—'}</td>
                          <td>
                            <code>{shortDigest(item.contentDigest)}</code>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="section-heading" style={{ marginTop: 16 }}>
                <div>
                  <span className="eyebrow">ASSIGNED / IMPACT</span>
                  <h3>构建、发布与 Assignment</h3>
                </div>
                <code>{impact.data ? `${impact.data.assignments.length} 个 Assignment` : '读取中'}</code>
              </div>
              <AssetApiErrorState error={impact.error} onRetry={impact.reload} subject="影响分析" />
              <FieldGrid>
                <Field label="BuildArtifact" value={String(impact.data?.artifacts.length ?? 0)} />
                <Field label="PackageRelease" value={String(impact.data?.releases.length ?? 0)} />
                <Field label="RolePackage" value={String(impact.data?.packages.length ?? 0)} />
                <Field label="下游资产" value={String(impact.data?.assets.length ?? 0)} />
              </FieldGrid>
              {Boolean(impact.data?.assignments.length) && (
                <ul className="aw-events">
                  {(impact.data?.assignments ?? []).map((assignment) => (
                    <li key={assignment.id}>
                      <span>
                        {assignment.state}
                        {assignment.drift ? ' · DRIFT' : ''}
                      </span>
                      <span>
                        <strong>{assignment.runtime_instance_id}</strong>
                        <code>{assignment.id}</code>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="aw-panel">
              <div className="section-heading">
                <div>
                  <span className="eyebrow">DELIVERY PROJECTION</span>
                  <h3>Published / Assigned / Loaded</h3>
                </div>
              </div>
              <FieldGrid>
                <Field
                  label="Published（ASSET）"
                  value={
                    <StatusTag
                      value={lifecycle.data?.state === 'PUBLISHED' ? '已发布' : `未发布（${lifecycle.data?.state ?? '数据不可用'}）`}
                    />
                  }
                />
                <Field label="Assigned（Composition/RUN）" value={`${impact.data?.assignments.length ?? 0} 个 Assignment`} />
                <Field label="Loaded（RUN loadReport）" value="不在本页读取" />
                <Field label="引用快照时间" value={formatTime(references.data?.snapshotAt)} />
              </FieldGrid>
              <div className="platform-notice">
                <span>
                  Loaded 只能由 RUN 的 SessionManifest/loadReport 证明，属于会话可观测性页面；本页不根据 Assignment 显示「已加载」，也不推断任务成功。
                </span>
              </div>
              <button type="button" className="button button--secondary button--small" onClick={() => onNavigate('sessions')}>
                到会话可观测性查看 Loaded 证据 <ArrowRight size={12} />
              </button>
              <AlertLine>Grant 只是使用权，不等于数据权限；资产可见也不代表 MKT 产品可见。</AlertLine>
            </div>
          </div>
        </>
      )}

      <div className="platform-notice">
        <span>
          六 Tab 共享当前版本上下文。<Workflow size={12} /> 生命周期 = P0-2 投影；<Layers3 size={12} /> 依赖 = 精确 versionId；
          <Network size={12} /> Loaded 证据在 RUN；<FileCode2 size={12} /> 类型编辑在既有 Studio；
          <GitCompareArrows size={12} /> Listing 发布在 MKT（M1 不含消费者 UI）；<ShieldCheck size={12} /> 审批事实归 SEC。
        </span>
      </div>
    </section>
  )
}
