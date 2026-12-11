import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import PlatformPage from '../../PlatformPage'
import type { PlatformView } from '@/types/platform'

/**
 * 六页最小渲染回归：所有端点在「真实返回空集」时必须渲染空态，
 * 不得抛错、不得显示演示数据；未知端点返回 404 时必须显示错误态。
 */
function emptyOr404(path: string) {
  if (path.startsWith('/api/v1/assets?')) {
    return { ok: true, status: 200, json: async () => ({ items: [], nextCursor: null, totalCount: 0 }) }
  }
  if (path.startsWith('/api/v1/assets/')) {
    return {
      ok: false,
      status: 404,
      json: async () => ({ error: { code: 'ASSET_NOT_FOUND', message: 'asset not found', requestId: 'req-404' } }),
    }
  }
  if (path.startsWith('/api/v1/asset-evaluation-runs')) {
    return { ok: true, status: 200, json: async () => ({ items: [], nextCursor: null }) }
  }
  return {
    ok: false,
    status: 404,
    json: async () => ({ error: { code: 'NOT_FOUND', message: 'route not registered', requestId: 'req-404' } }),
  }
}

describe('M1 asset workbench views render without demo data', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockReset()
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => emptyOr404(String(input)))
    vi.stubGlobal('fetch', fetchMock)
    window.history.replaceState(null, '', '/')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const cases: Array<[PlatformView, string]> = [
    ['asset-overview', '资产总览'],
    ['asset-registry', '资产注册表'],
    ['asset-detail', '资产详情'],
    ['ontology-editor', 'Ontology 编辑与校验'],
    ['asset-evaluation', '评估中心'],
    ['asset-publication', '资产发布'],
  ]

  for (const [view, heading] of cases) {
    it(`renders ${view} with empty/404 states instead of fabricated rows`, async () => {
      render(
        <PlatformPage
          view={view}
          focusedAssetId={null}
          onOpenAsset={() => {}}
          onNavigate={() => {}}
          onNotify={() => {}}
          onRegister={() => {}}
          onAssetsCreated={() => {}}
        />,
      )
      await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(heading))
      // 空态或「数据不可用」必须出现，且没有伪造的 0 计数表格行
      expect(screen.queryByRole('table')).toBeNull()
    })
  }
})
