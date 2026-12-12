import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  AssetApiError,
  assetCatalogPath,
  assetDependenciesPath,
  assetDetailPath,
  assetEvaluationRunsPath,
  assetImpactPath,
  assetPublishPath,
  assetVersionDeprecatePath,
  assetVersionLifecyclePath,
  assetVersionReferencesPath,
  checksSummary,
  diffJson,
  flattenJson,
  isEvaluationStale,
  kindOfAssetStatus,
  layerRows,
  lifecycleIndex,
  lifecycleLabel,
  ontologyDraftCompiledPath,
  ontologyDraftCompilePath,
  ontologyDraftPath,
  ontologyDraftsPath,
  ontologyValidatePath,
  publishReadiness,
  readRegistryFilters,
  registryCatalogFilters,
  writeRegistryFilters,
  reportFromError,
  requestAssetApi,
  shortDigest,
  sortedDiagnostics,
  studioTargetFor,
  summarizeCatalog,
  type AssetDefinitionView,
  type AssetVersionView,
} from './assetWorkbenchApi'

function responseOf(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }
}

describe('asset workbench API client', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('builds the catalog path from server-supported filters only', () => {
    const path = assetCatalogPath({
      q: '  erp order  ',
      kind: 'ontology',
      status: 'active',
      owner: ' user.1 ',
      tenantId: 'tenant-a',
      tags: 'core',
      cursor: 'asset.9',
      limit: 50,
    })
    expect(path).toBe(
      '/api/v1/assets?q=erp+order&kind=ontology&status=active&owner=user.1&tenantId=tenant-a&tags=core&cursor=asset.9&limit=50',
    )
  })

  it('omits empty filters instead of sending blank query values', () => {
    expect(assetCatalogPath({ q: '   ', owner: '', limit: 100 })).toBe('/api/v1/assets?limit=100')
    expect(assetCatalogPath()).toBe('/api/v1/assets')
  })

  it('encodes asset/version identifiers in every path builder', () => {
    expect(assetDetailPath('asset a/1')).toBe('/api/v1/assets/asset%20a%2F1')
    expect(assetVersionLifecyclePath('av/1')).toBe('/api/v1/asset-versions/av%2F1/lifecycle')
    expect(assetVersionReferencesPath('av 1')).toBe('/api/v1/asset-versions/av%201/references')
    expect(assetPublishPath('asset.1', '1.0.0')).toBe('/api/v1/assets/asset.1/versions/1.0.0/publish')
    expect(assetVersionDeprecatePath('asset.1', '1.0.0+build')).toBe(
      '/api/v1/assets/asset.1/versions/1.0.0%2Bbuild/deprecate',
    )
    expect(assetImpactPath('asset.1', 'av.1')).toBe('/api/v1/assets/asset.1/impact?versionId=av.1')
  })

  it('builds evaluation and dependency paths with optional parameters', () => {
    expect(assetEvaluationRunsPath()).toBe('/api/v1/asset-evaluation-runs')
    expect(assetEvaluationRunsPath('av-1')).toBe('/api/v1/asset-evaluation-runs?assetVersionId=av-1')
    expect(assetDependenciesPath('av-1')).toBe('/api/v1/asset-dependencies?versionId=av-1')
    expect(assetDependenciesPath('av-1', { depth: 2, direction: 'downstream' })).toBe(
      '/api/v1/asset-dependencies?versionId=av-1&depth=2&direction=downstream',
    )
  })

  it('builds the P0-3 ontology draft paths', () => {
    expect(ontologyValidatePath()).toBe('/api/v1/ontologies/validate')
    expect(ontologyDraftsPath('asset.1')).toBe('/api/v1/assets/asset.1/ontology-drafts')
    expect(ontologyDraftPath('asset.1', 'draft 1')).toBe('/api/v1/assets/asset.1/ontology-drafts/draft%201')
    expect(ontologyDraftCompilePath('asset.1', 'draft.1')).toBe(
      '/api/v1/assets/asset.1/ontology-drafts/draft.1/compile',
    )
    expect(ontologyDraftCompiledPath('asset.1', 'draft.1')).toBe(
      '/api/v1/assets/asset.1/ontology-drafts/draft.1/compiled',
    )
  })

  it('maps HTTP status to the six page states', () => {
    expect(kindOfAssetStatus(401)).toBe('unauthenticated')
    expect(kindOfAssetStatus(403)).toBe('forbidden')
    expect(kindOfAssetStatus(404)).toBe('not_found')
    expect(kindOfAssetStatus(409)).toBe('conflict')
    expect(kindOfAssetStatus(422)).toBe('validation')
    expect(kindOfAssetStatus(500)).toBe('server')
    expect(kindOfAssetStatus(400)).toBe('client')
  })

  it('keeps status/code/requestId/details from the governance error envelope', async () => {
    fetchMock.mockResolvedValue(
      responseOf(422, {
        error: {
          code: 'ONT_SEMANTIC_RELATION_TARGET_UNKNOWN',
          message: 'relation target does not exist',
          requestId: 'req-422',
          details: { firstError: { path: '/relations/0/to' } },
        },
      }),
    )
    const error = await requestAssetApi('/x').then(
      () => null,
      (reason: unknown) => reason,
    )
    expect(error).toBeInstanceOf(AssetApiError)
    expect(error).toMatchObject({
      kind: 'validation',
      status: 422,
      code: 'ONT_SEMANTIC_RELATION_TARGET_UNKNOWN',
      requestId: 'req-422',
      message: 'relation target does not exist',
      details: { firstError: { path: '/relations/0/to' } },
    })
  })

  it('keeps the HTTP status when the failure body is not JSON', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 502,
      json: async () => {
        throw new Error('not json')
      },
    })
    const error = await requestAssetApi('/x').then(
      () => null,
      (reason: unknown) => reason,
    )
    expect(error).toMatchObject({ kind: 'server', status: 502, code: 'HTTP_502' })
  })

  it('reports the network failure instead of pretending an empty result', async () => {
    fetchMock.mockRejectedValue(new Error('connect ECONNREFUSED'))
    const error = await requestAssetApi('/x').then(
      () => null,
      (reason: unknown) => reason,
    )
    expect(error).toMatchObject({ kind: 'network', status: null, code: 'NETWORK_ERROR' })
  })

  it('sends JSON content-type only when a body is present', async () => {
    fetchMock.mockResolvedValue(responseOf(200, { items: [] }))
    await requestAssetApi('/api/v1/assets')
    const getHeaders = fetchMock.mock.calls[0][1].headers as Headers
    expect(getHeaders.has('content-type')).toBe(false)
    expect(getHeaders.get('accept')).toBe('application/json')

    fetchMock.mockClear()
    await requestAssetApi('/api/v1/assets', { method: 'POST', body: '{}' })
    const postHeaders = fetchMock.mock.calls[0][1].headers as Headers
    expect(postHeaders.get('content-type')).toBe('application/json')
  })
})

describe('asset lifecycle projection helpers', () => {
  it('labels and indexes the seven lifecycle states', () => {
    expect(lifecycleLabel('PUBLISHED')).toBe('已发布')
    expect(lifecycleLabel('DEPRECATED')).toBe('已废弃')
    expect(lifecycleLabel('deprecated')).toBe('已废弃（DEPRECATED）')
    expect(lifecycleLabel('停用')).toBe('已废弃（DEPRECATED）')
    expect(lifecycleLabel('归档')).toBe('未决，不写入新状态')
    expect(lifecycleLabel('SOMETHING_ELSE')).toBe('SOMETHING_ELSE')
    expect(lifecycleLabel(null)).toBe('未知')
    expect(lifecycleIndex('DRAFT')).toBe(0)
    expect(lifecycleIndex('PUBLISHED')).toBe(5)
    expect(lifecycleIndex('nope')).toBe(-1)
  })

  it('allows publishing only with a frozen, digest-bound passed evaluation', () => {
    const ready = publishReadiness({
      lifecycleState: 'EVALUATED',
      evalStatus: 'passed',
      versionDigest: 'sha256:a',
      latestPassedRunDigest: 'sha256:a',
    })
    expect(ready).toEqual({ publishable: true, blockers: [], published: false, deprecated: false })
  })

  it('blocks publish when the evaluation is stale or missing', () => {
    const missing = publishReadiness({ lifecycleState: 'FROZEN', evalStatus: 'pending' })
    expect(missing.publishable).toBe(false)
    expect(missing.blockers.join(' | ')).toContain('eval_status ≠ passed')

    const stale = publishReadiness({
      lifecycleState: 'EVALUATED',
      evalStatus: 'passed',
      versionDigest: 'sha256:new',
      latestPassedRunDigest: 'sha256:old',
    })
    expect(stale.publishable).toBe(false)
    expect(stale.blockers.join(' | ')).toContain('STALE')
  })

  it('blocks publish for draft, published and deprecated versions', () => {
    expect(publishReadiness({ lifecycleState: 'DRAFT', evalStatus: 'passed' }).blockers.join(' | ')).toContain('尚未冻结')
    const published = publishReadiness({ lifecycleState: 'PUBLISHED', evalStatus: 'passed' })
    expect(published.published).toBe(true)
    expect(published.publishable).toBe(false)
    const deprecated = publishReadiness({ lifecycleState: 'DEPRECATED', evalStatus: 'passed' })
    expect(deprecated.deprecated).toBe(true)
    expect(deprecated.publishable).toBe(false)
  })

  it('requires an approval fact when the asset policy demands one', () => {
    const readiness = publishReadiness({
      lifecycleState: 'EVALUATED',
      evalStatus: 'passed',
      needsApproval: true,
      approvalId: null,
    })
    expect(readiness.publishable).toBe(false)
    expect(readiness.blockers.join(' | ')).toContain('审批')
  })

  it('treats a digest mismatch as stale, and missing digests as unknown (not stale)', () => {
    expect(isEvaluationStale('sha256:a', 'sha256:b')).toBe(true)
    expect(isEvaluationStale('sha256:a', 'sha256:a')).toBe(false)
    expect(isEvaluationStale(null, 'sha256:a')).toBe(false)
    expect(isEvaluationStale('sha256:a', undefined)).toBe(false)
  })

  it('summarizes checks without inventing passing entries', () => {
    expect(checksSummary(null)).toEqual({ total: 0, passed: 0, failed: 0, warnings: 0 })
    expect(
      checksSummary([
        { key: 'a', passed: true },
        { key: 'b', passed: false, warning: true },
        { key: 'c', passed: false },
      ]),
    ).toEqual({ total: 3, passed: 1, failed: 1, warnings: 1 })
  })
})

describe('catalog aggregation', () => {  const item = (id: string, kind: string, status: string): AssetDefinitionView => ({
    id,
    kind,
    canonicalKind: kind,
    name: id,
    owner: null,
    tenant_id: 'default',
    status,
    current_version: null,
  })

  it('aggregates real catalog rows and flags page-only totals', () => {
    const summary = summarizeCatalog(
      [item('a', 'ontology', 'active'), item('b', 'ontology', 'draft'), item('c', 'tool', 'active')],
      42,
    )
    expect(summary.total).toBe(42)
    expect(summary.totalIsPageOnly).toBe(false)
    expect(summary.byType).toEqual([
      { key: 'ontology', count: 2 },
      { key: 'tool', count: 1 },
    ])
    expect(summary.byStatus).toEqual([
      { key: 'active', count: 2 },
      { key: 'draft', count: 1 },
    ])
  })

  it('falls back to the page size when the server omits totalCount', () => {
    const summary = summarizeCatalog([item('a', 'knowledge', 'draft')], undefined)
    expect(summary.total).toBe(1)
    expect(summary.totalIsPageOnly).toBe(true)
  })

  it('returns empty distributions for an empty catalog', () => {
    expect(summarizeCatalog([], 0)).toMatchObject({ total: 0, byType: [], byStatus: [], totalIsPageOnly: false })
  })
})

describe('JSON diff', () => {
  it('flattens nested documents into stable paths', () => {
    const flat = flattenJson({ a: { b: [1, 2] }, c: null })
    expect(flat).toEqual({ '$.a.b[0]': 1, '$.a.b[1]': 2, '$.c': null })
    expect(flattenJson([])).toEqual({ $: [] })
    expect(flattenJson({})).toEqual({ $: {} })
  })

  it('reports added, removed and changed paths', () => {
    const rows = diffJson({ a: 1, b: { c: 2 } }, { a: 2, b: { c: 2 }, d: true })
    expect(rows).toEqual([
      { path: '$.a', before: 1, after: 2 },
      { path: '$.d', before: undefined, after: true },
    ])
  })

  it('returns no rows for identical documents', () => {
    expect(diffJson({ a: [1, 2] }, { a: [1, 2] })).toEqual([])
  })
})

describe('ontology validation report projection', () => {
  it('orders the four layers and defaults missing layers to SKIPPED', () => {
    expect(layerRows({ schema: 'PASS', semantic: 'FAIL' })).toEqual([
      { layer: 'schema', label: 'L1 SCHEMA', state: 'PASS' },
      { layer: 'semantic', label: 'L2 SEMANTIC', state: 'FAIL' },
      { layer: 'dependency', label: 'L3 DEPENDENCY', state: 'SKIPPED' },
      { layer: 'ready', label: 'L4 READY_FOR_BUILD', state: 'SKIPPED' },
    ])
    expect(layerRows(null).every((row) => row.state === 'SKIPPED')).toBe(true)
  })

  it('extracts the validation report carried by a 422 compile failure', () => {
    const error = new AssetApiError('validation', 422, 'ONT_SCHEMA_OBJECT_ID_INVALID', 'bad id', 'req-1', {
      report: {
        valid: false,
        readyForBuild: false,
        layers: { schema: 'PASS', semantic: 'FAIL', dependency: 'SKIPPED', ready: 'FAIL' },
        diagnostics: [{ stage: 'SEMANTIC', code: 'ONT_SEMANTIC_OBJECT_ID_CASE', path: '/objects/0/id', message: 'x', severity: 'ERROR' }],
      },
    })
    const report = reportFromError(error)
    expect(report?.layers.semantic).toBe('FAIL')
    expect(report?.diagnostics).toHaveLength(1)
    expect(reportFromError(new Error('nope'))).toBeNull()
    expect(reportFromError(new AssetApiError('validation', 422, 'X', 'x'))).toBeNull()
  })

  it('sorts diagnostics with errors first, then by line and path', () => {
    const sorted = sortedDiagnostics([
      { stage: 'SEMANTIC', code: 'B', path: '/b', message: 'b', severity: 'WARNING', line: 3 },
      { stage: 'SEMANTIC', code: 'A', path: '/a', message: 'a', severity: 'ERROR', line: 9 },
      { stage: 'SCHEMA', code: 'C', path: '/c', message: 'c', severity: 'ERROR', line: 2 },
    ])
    expect(sorted.map((item) => item.code)).toEqual(['C', 'A', 'B'])
  })
})

describe('display helpers', () => {
  it('maps asset types to the existing Studio views instead of new editors', () => {
    expect(studioTargetFor('Ontology')).toMatchObject({ view: 'ontology-studio' })
    expect(studioTargetFor('tool')).toMatchObject({ view: 'tool-studio' })
    expect(studioTargetFor('unknown-type')).toBeNull()
    expect(studioTargetFor(null)).toBeNull()
  })

  it('shortens digests without altering short ones', () => {
    expect(shortDigest(null)).toBe('—')
    expect(shortDigest('sha256:abcd')).toBe('sha256:abcd')
    expect(shortDigest('sha256:' + 'a'.repeat(64))).toBe('sha256:' + 'a'.repeat(11) + '…')
  })
})

describe('registry URL filter sync', () => {
  it('reads known filters from the query string and ignores unknown keys', () => {
    const filters = readRegistryFilters('?q=erp&kind=ontology&status=draft&owner=u1&tenantId=t1&utm=x')
    expect(filters).toEqual({ q: 'erp', kind: 'ontology', status: 'draft', owner: 'u1', tenantId: 't1' })
    expect(readRegistryFilters(null)).toEqual({ q: '', kind: '', status: '', owner: '', tenantId: '' })
    expect(readRegistryFilters('?q=%20%20')).toEqual({ q: '', kind: '', status: '', owner: '', tenantId: '' })
  })

  it('writes only non-empty filters back to the URL', () => {
    expect(writeRegistryFilters({ q: 'erp', kind: '', status: 'active', owner: '', tenantId: '' })).toBe(
      'q=erp&status=active',
    )
    expect(writeRegistryFilters({})).toBe('')
  })

  it('translates registry filters into the server catalog query', () => {
    expect(registryCatalogFilters({ q: 'erp', kind: 'ontology' }, null, 50)).toEqual({
      q: 'erp',
      kind: 'ontology',
      status: undefined,
      owner: undefined,
      tenantId: undefined,
      cursor: null,
      limit: 50,
    })
    expect(assetCatalogPath(registryCatalogFilters({ kind: 'tool', tenantId: 't1' }, 'cursor.9', 25))).toBe(
      '/api/v1/assets?kind=tool&tenantId=t1&cursor=cursor.9&limit=25',
    )
  })

  it('round-trips filters through the query string', () => {
    const filters = { q: '订单', kind: 'ontology', status: 'active', owner: 'owner.1', tenantId: 'tenant-a' }
    expect(readRegistryFilters(`?${writeRegistryFilters(filters)}`)).toEqual(filters)
  })
})

// 类型级守卫：确保 AssetVersionView 的后端字段名（snake_case）不被误改成前端私有命名。
const versionFixture: AssetVersionView = {
  id: 'av.1',
  asset_id: 'asset.1',
  version: '1.0.0',
  content_digest: 'sha256:a',
  eval_status: 'passed',
  draft_id: null,
  lifecycleStatus: 'ACTIVE',
}
it('keeps the real asset_version column names in the view type', () => {
  expect(versionFixture.content_digest).toBe('sha256:a')
  expect(versionFixture.asset_id).toBe('asset.1')
})
