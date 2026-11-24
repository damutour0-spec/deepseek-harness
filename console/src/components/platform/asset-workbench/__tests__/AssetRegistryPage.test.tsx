import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { AssetRegistryPage } from '../AssetRegistryPage'

/** 只 mock 网络边界；页面自身的筛选/分页/状态逻辑走真实代码。 */
function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }
}

describe('AssetRegistryPage', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    window.history.replaceState(null, '', '/')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('renders real catalog rows with asset lifecycle only (no listing status column)', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        items: [
          {
            id: 'ontology.order',
            kind: 'ontology',
            canonicalKind: 'ontology',
            name: '订单语义模型',
            owner: 'owner.1',
            tenant_id: 'tenant-a',
            status: 'active',
            current_version: '1.0.0',
            updated_at: '2026-11-24T10:00:00.000Z',
          },
        ],
        nextCursor: null,
        totalCount: 1,
      }),
    )

    render(<AssetRegistryPage onNavigate={() => {}} onOpenAsset={() => {}} />)

    await waitFor(() => expect(screen.getByText('订单语义模型')).toBeInTheDocument())
    expect(screen.getByText('ontology.order')).toBeInTheDocument()
    expect(screen.getByText('1.0.0')).toBeInTheDocument()
    expect(screen.getByText(/共 1 条/)).toBeInTheDocument()
    // RG-1：表格列只表达 Asset 生命周期，不混入 MKT Listing 状态。
    const headers = screen.getAllByRole('columnheader').map((cell) => cell.textContent ?? '')
    expect(headers).toEqual(['资产', '类型', '当前版本', '定义状态', 'Owner', '租户', '更新时间'])
    expect(headers.some((header) => /Listing/.test(header))).toBe(false)
  })

  it('shows the 403 block without leaking counts or titles', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ error: { code: 'AUTHZ_DENIED', message: 'tenant is not in membership', requestId: 'req-403' } }, 403),
    )

    render(<AssetRegistryPage onNavigate={() => {}} onOpenAsset={() => {}} />)

    await waitFor(() => expect(screen.getByText('无访问权限')).toBeInTheDocument())
    expect(screen.getByText(/HTTP 403 · AUTHZ_DENIED/)).toBeInTheDocument()
    expect(screen.queryByText(/共 .* 条/)).toBeNull()
  })

  it('distinguishes an empty result from a failed request', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ items: [], nextCursor: null, totalCount: 0 }))

    render(<AssetRegistryPage onNavigate={() => {}} onOpenAsset={() => {}} />)

    await waitFor(() => expect(screen.getByText('资产目录为空')).toBeInTheDocument())
    expect(screen.queryByText('无访问权限')).toBeNull()
  })
})
