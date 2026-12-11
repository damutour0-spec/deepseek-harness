import { useMemo, useState } from 'react'
import { Play, Save, ShieldCheck, Upload } from 'lucide-react'
import { PageHeading, StatusTag } from '../PlatformCommon'
import { EmptyBlock, Field, FieldGrid, LoadingBlock } from '../PlatformStates'
import { StudioAssetBrowser, StudioBoundary } from '../studio-shared'
import { AlertLine, AssetApiErrorState, AssetBoundaryNotice } from './AssetWorkbenchCommon'
import { useAssetApi } from './useAssetApi'
import {
  AssetApiError,
  assetCatalogPath,
  assetDetailPath,
  assetDraftsPath,
  assetPost,
  assetPut,
  diffJson,
  formatTime,
  layerRows,
  ontologyDraftCompilePath,
  ontologyDraftCompiledPath,
  ontologyDraftPath,
  ontologyDraftsPath,
  ontologyValidatePath,
  reportFromError,
  shortDigest,
  sortedDiagnostics,
  type AssetCatalogResponse,
  type AssetDetailResponse,
  type AssetVersionView,
  type OntologyCompiledView,
  type OntologyDraftRow,
  type OntologyDraftView,
  type OntologyReportView,
} from './assetWorkbenchApi'

type EditorTab = 'source' | 'compiled' | 'validation' | 'diff' | 'dependencies'

const TEMPLATE_YAML = `apiVersion: eaagp.io/v1
kind: Ontology
metadata:
  name: example
  version: 1.0.0
domain:
  id: example
  name: Example Domain
objects:
  - id: Order
    name: Order
    primaryKey: id
    properties:
      - name: id
        type: string
`

/**
 * A-ON-01 Ontology Editor & Validation（M1）。
 * 左侧资产/草稿浏览器与右侧边界面板复用既有 Studio 组件（不重造壳），
 * 中间补 Source YAML / Compiled JSON / 四层校验 / 版本 Diff / Dependencies 五个 Tab。
 * 不提供「冻结」按钮：冻结 adapter 属于 P0-4，本卡不伪造可冻结状态。
 */
export function OntologyEditorPage({
  onNotify,
  onOpenAsset,
}: {
  onNotify: (message: string) => void
  onOpenAsset: (assetId: string) => void
}) {
  const [assetId, setAssetId] = useState<string | null>(null)
  const [draftId, setDraftId] = useState<string | null>(null)
  const [tab, setTab] = useState<EditorTab>('source')
  const [text, setText] = useState('')
  const [editorKey, setEditorKey] = useState('none')
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<AssetApiError | null>(null)
  const [report, setReport] = useState<OntologyReportView | null>(null)
  const [compiled, setCompiled] = useState<{ compiled: Record<string, unknown> | null; compiledDigest: string | null } | null>(
    null,
  )
  const [baselineVersionId, setBaselineVersionId] = useState('')

  const catalog = useAssetApi<AssetCatalogResponse>(assetCatalogPath({ limit: 100, kind: 'ontology' }))
  const assets = useMemo(
    () =>
      (catalog.data?.items ?? []).filter(
        (item) => (item.canonicalKind ?? item.canonical_kind ?? item.kind).toLowerCase() === 'ontology',
      ),
    [catalog.data],
  )
  const activeAsset = assets.find((item) => item.id === assetId) ?? assets[0] ?? null
  const assetDetail = useAssetApi<AssetDetailResponse>(activeAsset ? assetDetailPath(activeAsset.id) : null)
  const versions: AssetVersionView[] = assetDetail.data?.versions ?? []
  const baseline = versions.find((version) => version.id === baselineVersionId) ?? versions[0] ?? null

  const drafts = useAssetApi<{ items: OntologyDraftRow[]; nextCursor: string | null }>(
    activeAsset ? assetDraftsPath(activeAsset.id) : null,
  )
  const ontologyDrafts = useMemo(
    () => (drafts.data?.items ?? []).filter((row) => row.content?.contentVersion === 'eaagp.ontology.draft/v1'),
    [drafts.data],
  )
  const activeDraft = ontologyDrafts.find((row) => row.id === draftId) ?? ontologyDrafts[0] ?? null
  const activeDraftView = useAssetApi<{ draft: OntologyDraftView }>(
    activeAsset && activeDraft ? ontologyDraftPath(activeAsset.id, activeDraft.id) : null,
  )
  const compiledView = useAssetApi<OntologyCompiledView>(
    tab === 'compiled' && activeAsset && activeDraft ? ontologyDraftCompiledPath(activeAsset.id, activeDraft.id) : null,
  )

  const draft = activeDraftView.data?.draft ?? null
  const nextKey = draft ? `${draft.draftId}:${draft.revision}` : 'none'
  if (nextKey !== editorKey) {
    setEditorKey(nextKey)
    setText(draft?.source?.yaml ?? '')
  }

  // 草稿里持久化的最近一次分层结果（ontology-api.ts draftContent.report 的子集）；
  // 没有新鲜 report 时只展示这份持久化结果，不合成 counts/toolRefs 等未返回字段。
  const persistedLayers = draft?.layers ?? null
  const persistedDiagnostics = draft?.diagnostics ?? []

  const studioAssets = assets.map((asset) => ({
    id: asset.id,
    kind: asset.kind,
    name: asset.name,
    owner: asset.owner,
    status: asset.status,
    current_version: asset.current_version,
  }))
  const studioDrafts = ontologyDrafts.map((row) => ({
    id: row.id,
    asset_id: row.asset_id,
    revision: row.revision,
    content: row.content,
    updated_at: row.updated_at,
  }))

  const run = async (action: () => Promise<void>) => {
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
      const carried = reportFromError(error)
      if (carried) setReport(carried)
      onNotify(`操作失败：${error.code} · ${error.message}`)
    } finally {
      setBusy(false)
    }
  }

  const createAsset = async (id: string, name: string) => {
    await assetPost('/api/v1/assets', { id, kind: 'ontology', name, owner: 'current-user' })
    catalog.reload()
    setAssetId(id)
    onNotify(`Ontology 资产 ${id} 已创建，尚未生成版本`)
  }

  const createDraft = async () => {
    if (!activeAsset) return
    const created = await assetPost<{ draft: OntologyDraftView }>(ontologyDraftsPath(activeAsset.id), {
      source: TEMPLATE_YAML,
      message: 'created from M1 Ontology Editor',
    })
    setDraftId(created.draft?.draftId ?? null)
    drafts.reload()
    onNotify(`Ontology 草稿 ${created.draft?.draftId ?? ''} 已保存`)
  }

  const saveDraft = () =>
    run(async () => {
      if (!activeAsset) throw new AssetApiError('client', null, 'ASSET_REQUIRED', '请先选择 Ontology 资产')
      if (!activeDraft) {
        await createDraft()
        return
      }
      const saved = await assetPut<{ draft: OntologyDraftView }>(ontologyDraftPath(activeAsset.id, activeDraft.id), {
        revision: activeDraft.revision,
        source: text,
      })
      drafts.reload()
      activeDraftView.reload()
      onNotify(`草稿已保存，revision=${saved.draft?.revision ?? '?'}（sourceDigest ${shortDigest(saved.draft?.sourceDigest)}）`)
    })

  const validateStateless = () =>
    run(async () => {
      const result = await assetPost<{ valid: boolean; readyForBuild: boolean; report: OntologyReportView }>(
        ontologyValidatePath(),
        { source: text },
      )
      setReport(result.report)
      setTab('validation')
      onNotify(`校验完成：valid=${result.valid} · readyForBuild=${result.readyForBuild}`)
    })

  const compileDraft = () =>
    run(async () => {
      if (!activeAsset || !activeDraft) throw new AssetApiError('client', null, 'DRAFT_REQUIRED', '请先保存 Ontology 草稿')
      const result = await assetPost<{
        report: OntologyReportView
        compiled: Record<string, unknown> | null
        compiledDigest: string
      }>(ontologyDraftCompilePath(activeAsset.id, activeDraft.id), {})
      setReport(result.report)
      setCompiled({ compiled: result.compiled, compiledDigest: result.compiledDigest })
      setTab('compiled')
      drafts.reload()
      activeDraftView.reload()
      compiledView.reload()
      onNotify(`编译成功：compiledDigest ${shortDigest(result.compiledDigest)}`)
    })

  const diagnostics = sortedDiagnostics(report?.diagnostics ?? persistedDiagnostics)
  const layers = layerRows(report?.layers ?? persistedLayers)
  const diffRows = useMemo(() => {
    if (!compiled?.compiled || !baseline) return []
    return diffJson({ schema: baseline.schema ?? null, source: baseline.source ?? null }, compiled.compiled)
  }, [compiled, baseline])

  return (
    <section className="platform-page aw-page" data-view="ontology-editor">
      <PageHeading
        workspace="资产中心"
        eyebrow="ONTOLOGY EDITOR & VALIDATION / M1"
        title="Ontology 编辑与校验"
        description="YAML 源 → 编译产物 → 四层校验（SCHEMA/SEMANTIC/DEPENDENCY/READY_FOR_BUILD）→ 与冻结版本的字段级 Diff。编辑壳复用既有 Studio 资产浏览器。"
        secondary="刷新草稿"
        onSecondary={() => {
          catalog.reload()
          drafts.reload()
          activeDraftView.reload()
        }}
      />

      <AssetApiErrorState error={catalog.error} onRetry={catalog.reload} subject="Ontology 资产列表" />
      {!catalog.error && catalog.loading && <LoadingBlock />}
      {!catalog.error && !catalog.loading && !assets.length && (
        <EmptyBlock
          title="没有 Ontology 资产"
          description="目录中没有 kind=ontology 的资产。可在左侧「注册 ontology」创建，或在既有资产生产台登记。"
        />
      )}

      {!catalog.error && assets.length > 0 && (
        <div className="aw-editor-split">
          <StudioAssetBrowser
            kind="ontology"
            assets={studioAssets}
            activeAsset={activeAsset}
            drafts={studioDrafts}
            activeDraft={activeDraft}
            busy={busy}
            onAsset={(id) => {
              setAssetId(id)
              setDraftId(null)
              setReport(null)
              setCompiled(null)
            }}
            onDraft={(id) => setDraftId(id)}
            onCreateAsset={createAsset}
            onCreateDraft={createDraft}
          />

          <div className="aw-editor-main">
            <div className="aw-editor-toolbar">
              <button type="button" className="button button--secondary button--small" disabled={busy || !activeAsset} onClick={createDraft}>
                <Upload size={13} />新建草稿
              </button>
              <button type="button" className="button button--secondary button--small" disabled={busy || !activeAsset} onClick={saveDraft}>
                <Save size={13} />保存草稿
              </button>
              <button
                type="button"
                className="button button--secondary button--small"
                disabled={busy || !text.trim()}
                onClick={validateStateless}
              >
                <ShieldCheck size={13} />校验（不落库）
              </button>
              <button type="button" className="button button--primary button--small" disabled={busy || !activeDraft} onClick={compileDraft}>
                <Play size={13} />编译草稿
              </button>
              <code>{draft ? `revision ${draft.revision} · sourceDigest ${shortDigest(draft.sourceDigest)}` : '未选择草稿'}</code>
            </div>

            <nav className="studio-tabs" aria-label="Ontology 编辑 Tab">
              {(
                [
                  ['source', 'Source YAML'],
                  ['compiled', 'Compiled JSON'],
                  ['validation', 'Validation'],
                  ['diff', 'Version Diff'],
                  ['dependencies', 'Dependencies'],
                ] as Array<[EditorTab, string]>
              ).map(([id, label]) => (
                <button key={id} type="button" className={tab === id ? 'is-active' : ''} onClick={() => setTab(id)}>
                  {label}
                </button>
              ))}
            </nav>

            <div className="aw-editor-body">
              <AssetApiErrorState error={actionError} onRetry={() => setActionError(null)} subject="Ontology 操作" />
              <AssetApiErrorState error={activeDraftView.error} onRetry={activeDraftView.reload} subject="Ontology 草稿" />
              {!activeDraft && (
                <AlertLine>
                  当前资产没有 Ontology 草稿。点击「新建草稿」会用模板 YAML 创建真实 asset_drafts 行；草稿不是 AssetVersion，不能冻结。
                </AlertLine>
              )}

              {tab === 'source' && (
                <>
                  <label className="package-field">
                    Source YAML（{draft?.schemaVersion ?? 'eaagp.ontology/v1'}）
                    <textarea
                      aria-label="Ontology Source YAML"
                      className="aw-code-editor"
                      spellCheck={false}
                      value={text}
                      onChange={(event) => setText(event.target.value)}
                      placeholder={TEMPLATE_YAML}
                    />
                  </label>
                  <FieldGrid>
                    <Field label="草稿 ID" value={draft?.draftId ?? '—'} mono />
                    <Field label="revision" value={String(draft?.revision ?? '—')} />
                    <Field label="sourceDigest" value={draft?.sourceDigest ?? '—'} mono />
                    <Field label="compiledDigest" value={draft?.compiledDigest ?? '未编译'} mono />
                    <Field label="compiled 是否存在" value={draft?.hasCompiled ? '是' : '否'} />
                    <Field label="更新时间" value={formatTime(draft?.updatedAt)} />
                  </FieldGrid>
                  <AlertLine>
                    语法错误会由 L0 解析产生 ONT_YAML_INVALID 并带行/列；保存草稿不会因此产生任何可冻结版本。
                  </AlertLine>
                </>
              )}

              {tab === 'compiled' && (
                <>
                  <AssetApiErrorState error={compiledView.error} onRetry={compiledView.reload} subject="Compiled JSON" />
                  {compiledView.loading && <LoadingBlock label="正在读取编译产物…" />}
                  {compiledView.error?.kind === 'not_found' && (
                    <EmptyBlock
                      title="还没有编译产物"
                      description="该草稿尚未成功编译（404 ONT_COMPILED_NOT_FOUND）。编译成功前不显示任何 Compiled JSON。"
                      action={
                        <button
                          type="button"
                          className="button button--primary button--small"
                          disabled={busy || !activeDraft}
                          onClick={compileDraft}
                        >
                          立即编译
                        </button>
                      }
                    />
                  )}
                  {!compiledView.error && (compiledView.data || compiled) && (
                    <>
                      <FieldGrid>
                        <Field label="compilerVersion" value={compiledView.data?.compilerVersion ?? draft?.compilerVersion ?? '—'} mono />
                        <Field label="compiledDigest" value={compiledView.data?.compiledDigest ?? compiled?.compiledDigest ?? '—'} mono />
                        <Field label="contentDigest" value={compiledView.data?.contentDigest ?? draft?.contentDigest ?? '—'} mono />
                        <Field label="schemaVersion" value={compiledView.data?.schemaVersion ?? draft?.schemaVersion ?? '—'} mono />
                      </FieldGrid>
                      <pre className="aw-preview">{JSON.stringify(compiledView.data?.compiled ?? compiled?.compiled ?? null, null, 2)}</pre>
                    </>
                  )}
                </>
              )}

              {tab === 'validation' && (
                <>
                  <div className="aw-layer-grid">
                    {layers.map((layer) => (
                      <div key={layer.layer} className="aw-layer" data-state={layer.state}>
                        <span>{layer.label}</span>
                        <strong>{layer.state}</strong>
                      </div>
                    ))}
                  </div>
                  {!report && !persistedLayers && (
                    <EmptyBlock
                      title="尚无校验报告"
                      description="点击「校验（不落库）」对当前 YAML 执行四层校验；或点击「编译草稿」生成并持久化报告。"
                    />
                  )}
                  {report ? (
                    <FieldGrid>
                      <Field label="valid" value={report.valid ? 'true' : 'false'} mono />
                      <Field label="readyForBuild" value={report.readyForBuild ? 'true' : 'false'} mono />
                      <Field label="validatorId" value={report.validatorId} mono />
                      <Field label="compilerVersion" value={report.compilerVersion} mono />
                      <Field label="diagnostics" value={String(diagnostics.length)} />
                      <Field
                        label="counts"
                        value={
                          Object.entries(report.counts ?? {})
                            .map(([key, value]) => `${key}=${value}`)
                            .join(' · ') || '—'
                        }
                        mono
                      />
                    </FieldGrid>
                  ) : (
                    persistedLayers && (
                      <FieldGrid>
                        <Field label="来源" value="asset_drafts.content.report（持久化子集）" />
                        <Field label="schemaVersion" value={draft?.schemaVersion ?? '—'} mono />
                        <Field label="compilerVersion" value={draft?.compilerVersion ?? '—'} mono />
                        <Field label="sourceDigest" value={draft?.sourceDigest ?? '—'} mono />
                        <Field label="compiledDigest" value={draft?.compiledDigest ?? '—'} mono />
                        <Field label="diagnostics" value={String(diagnostics.length)} />
                      </FieldGrid>
                    )
                  )}
                  {(report || persistedLayers) && (
                    <table className="aw-diag">
                      <thead>
                        <tr>
                          <th>severity</th>
                          <th>stage</th>
                          <th>code</th>
                          <th>path</th>
                          <th>line</th>
                          <th>message</th>
                        </tr>
                      </thead>
                      <tbody>
                        {diagnostics.map((item, index) => (
                          <tr key={`${item.code}-${item.path}-${index}`} data-severity={item.severity}>
                            <td>{item.severity}</td>
                            <td>{item.stage}</td>
                            <td>
                              <code>{item.code}</code>
                            </td>
                            <td>
                              <code>{item.path}</code>
                            </td>
                            <td>
                              {item.line ?? '—'}
                              {item.column ? `:${item.column}` : ''}
                            </td>
                            <td>{item.message}</td>
                          </tr>
                        ))}
                        {!diagnostics.length && (
                          <tr>
                            <td colSpan={6}>无诊断项；PASS 层不代表已通过冻结门禁。</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  )}
                  <AlertLine>
                    校验失败（L2/L3 FAIL 或 ready=false）不得冻结；本卡不提供冻结按钮，冻结由 P0-4 适配器基于 compiled JSON/digest 完成。
                  </AlertLine>
                </>
              )}

              {tab === 'diff' && (
                <>
                  <div className="aw-toolbar">
                    <label className="aw-field">
                      对比基线（已冻结版本）
                      <select
                        aria-label="Diff 基线版本"
                        value={baseline?.id ?? ''}
                        onChange={(event) => setBaselineVersionId(event.target.value)}
                      >
                        {versions.map((version) => (
                          <option key={version.id} value={version.id}>
                            {version.version} · {shortDigest(version.content_digest)}
                          </option>
                        ))}
                        {!versions.length && <option value="">该资产没有冻结版本</option>}
                      </select>
                    </label>
                    <code>{baseline ? `${baseline.version} 的 schema/source` : '无基线'}</code>
                  </div>
                  {!compiled?.compiled && (
                    <EmptyBlock
                      title="没有可对比的编译产物"
                      description="先编译当前草稿，才能与冻结版本做字段级 diff；未编译时不做「无差异」的结论。"
                      action={
                        <button
                          type="button"
                          className="button button--primary button--small"
                          disabled={busy || !activeDraft}
                          onClick={compileDraft}
                        >
                          编译当前草稿
                        </button>
                      }
                    />
                  )}
                  {compiled?.compiled && !baseline && (
                    <EmptyBlock title="没有冻结版本作为基线" description="diff 只在「草稿编译产物 ↔ 已冻结版本」之间进行。" />
                  )}
                  {compiled?.compiled && baseline && (
                    <>
                      <FieldGrid>
                        <Field label="基线版本" value={baseline.version} mono />
                        <Field label="基线 digest" value={baseline.content_digest ?? '—'} mono />
                        <Field label="草稿 compiledDigest" value={compiled.compiledDigest ?? '—'} mono />
                        <Field label="差异条数" value={String(diffRows.length)} />
                      </FieldGrid>
                      {!diffRows.length ? (
                        <p className="hint">草稿编译产物与基线版本在 schema/source 上无字段差异。</p>
                      ) : (
                        <div className="aw-diff">
                          <div>
                            <strong>字段路径</strong>
                            <strong>{baseline.version}</strong>
                            <strong>草稿（已编译）</strong>
                          </div>
                          {diffRows.slice(0, 120).map((row) => (
                            <div key={row.path}>
                              <code>{row.path}</code>
                              <code>{row.before === undefined ? '（新增）' : JSON.stringify(row.before)}</code>
                              <code>{row.after === undefined ? '（删除）' : JSON.stringify(row.after)}</code>
                            </div>
                          ))}
                          {diffRows.length > 120 && <p className="hint">仅显示前 120 处差异，共 {diffRows.length} 处。</p>}
                        </div>
                      )}
                    </>
                  )}
                </>
              )}

              {tab === 'dependencies' && (
                <>
                  <FieldGrid>
                    <Field label="ToolRef 数量" value={String(report?.toolRefs?.length ?? 0)} />
                    <Field
                      label="依赖闭包"
                      value={report?.dependencyClosure ? Object.keys(report.dependencyClosure).join(', ') : '—'}
                      mono
                    />
                    <Field label="校验通过" value={report?.valid ? 'true' : report ? 'false' : '未校验'} />
                  </FieldGrid>
                  <div className="section-heading">
                    <div>
                      <span className="eyebrow">TOOL REFS</span>
                      <h3>声明的 ToolRef</h3>
                    </div>
                  </div>
                  <ul className="aw-events">
                    {(report?.toolRefs ?? []).map((toolRef) => (
                      <li key={toolRef}>
                        <span>toolRef</span>
                        <span>
                          <code>{toolRef}</code>
                        </span>
                      </li>
                    ))}
                    {!report?.toolRefs?.length && (
                      <li className="hint">当前报告没有 ToolRef；执行校验/编译后可读取真实闭包。</li>
                    )}
                  </ul>
                  <label className="package-field">
                    dependencyClosure（编译器返回，只读）
                    <textarea
                      readOnly
                      className="aw-code-editor"
                      rows={8}
                      value={JSON.stringify(report?.dependencyClosure ?? {}, null, 2)}
                    />
                  </label>
                  <AlertLine>
                    Ontology 被 RolePackage 引用的情况在「资产详情 → Dependencies/Usage」读取；本 Tab 只显示编译期依赖闭包。
                  </AlertLine>
                </>
              )}
            </div>
          </div>

          <StudioBoundary>
            <span>
              语义定义不等于数据授权；ToolRef 不直接执行工具；M1 不引入图数据库/Studio。源 YAML 与编译产物是资产内容，校验 PASS 也不产生运行时权限。
            </span>
          </StudioBoundary>
        </div>
      )}

      <div className="aw-panel">
        <div className="section-heading">
          <div>
            <span className="eyebrow">STAGE GATES</span>
            <h3>草稿与冻结的边界</h3>
          </div>
          <StatusTag value={draft?.hasCompiled ? '已编译' : '未编译'} />
        </div>
        <AssetBoundaryNotice items={['ONTOLOGY', 'PUBLICATION']} compact />
        <div className="platform-notice">
          <span>
            本页可执行：新建/保存草稿、无状态校验、编译草稿（持久化 compiled JSON）。不可执行：冻结为 AssetVersion —— 冻结适配器属 P0-4；
            因此这里没有「冻结」按钮，也不存在伪造的可发布状态。
          </span>
        </div>
        <AlertLine>
          编译失败会返回 422 与完整 report（error.details.report），页面据此渲染四层 FAIL 与 path/code，不静默清空。
        </AlertLine>
      </div>

      {activeAsset && (
        <div className="aw-panel">
          <div className="section-heading">
            <div>
              <span className="eyebrow">ASSET CONTEXT</span>
              <h3>当前资产</h3>
            </div>
            <button type="button" className="button button--secondary button--small" onClick={() => onOpenAsset(activeAsset.id)}>
              在六 Tab 详情中查看
            </button>
          </div>
          <FieldGrid>
            <Field label="资产" value={activeAsset.name} />
            <Field label="资产 ID" value={activeAsset.id} mono />
            <Field label="定义状态" value={<StatusTag value={activeAsset.status} />} />
            <Field label="当前版本" value={activeAsset.current_version ?? '未发布'} mono />
            <Field label="版本数" value={String(versions.length)} />
            <Field label="草稿数" value={String(ontologyDrafts.length)} />
          </FieldGrid>
        </div>
      )}
    </section>
  )
}
