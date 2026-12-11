import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { AssetBrowser } from '../AssetBrowser'

describe('AssetBrowser', () => {
  const mockAssets = [
    { id: 'asset-1', kind: 'Connector', name: 'Production DB', owner: 'user1', status: 'active', current_version: '1.0.0' },
    { id: 'asset-2', kind: 'Connector', name: 'Staging DB', owner: 'user2', status: 'draft', current_version: null },
  ]

  const mockDrafts = [
    { id: 'draft-1', asset_id: 'asset-1', revision: 3, content: {}, updated_at: '2026-01-01T00:00:00Z' },
  ]

  const defaultProps = {
    kind: 'Connector',
    assets: mockAssets,
    activeAsset: mockAssets[0],
    drafts: mockDrafts,
    activeDraft: mockDrafts[0],
    onAsset: vi.fn(),
    onDraft: vi.fn(),
    onCreateAsset: vi.fn().mockResolvedValue(undefined),
    onCreateDraft: vi.fn().mockResolvedValue(undefined),
    busy: false,
  }

  it('renders asset list', () => {
    render(<AssetBrowser {...defaultProps} />)
    expect(screen.getByText(/Production DB/i)).toBeInTheDocument()
    expect(screen.getByText(/Staging DB/i)).toBeInTheDocument()
  })

  it('renders search input with correct aria-label', () => {
    render(<AssetBrowser {...defaultProps} />)
    expect(screen.getByLabelText(/搜索 Connector 资产/i)).toBeInTheDocument()
  })

  it('filters assets based on search query', async () => {
    render(<AssetBrowser {...defaultProps} />)
    const searchInput = screen.getByLabelText(/搜索 Connector 资产/i)
    
    fireEvent.change(searchInput, { target: { value: 'Production' } })
    
    await waitFor(() => {
      expect(screen.getByText(/Production DB/i)).toBeInTheDocument()
      expect(screen.queryByText(/Staging DB/i)).not.toBeInTheDocument()
    })
  })

  it('calls onAsset when asset button is clicked', () => {
    const onAsset = vi.fn()
    render(<AssetBrowser {...defaultProps} onAsset={onAsset} />)
    
    fireEvent.click(screen.getByText(/Production DB/i).closest('button')!)
    expect(onAsset).toHaveBeenCalledWith('asset-1')
  })

  it('highlights active asset', () => {
    render(<AssetBrowser {...defaultProps} />)
    const activeButton = screen.getByText(/Production DB/i).closest('button')
    expect(activeButton).toHaveClass('is-active')
  })

  it('renders draft list when asset is active', () => {
    render(<AssetBrowser {...defaultProps} />)
    expect(screen.getByText(/AssetDraft/i)).toBeInTheDocument()
    expect(screen.getByText(/draft-1/i)).toBeInTheDocument()
  })

  it('calls onDraft when draft button is clicked', () => {
    const onDraft = vi.fn()
    render(<AssetBrowser {...defaultProps} onDraft={onDraft} />)
    
    fireEvent.click(screen.getByText(/draft-1/i).closest('button')!)
    expect(onDraft).toHaveBeenCalledWith('draft-1')
  })

  it('calls onCreateDraft when new draft button is clicked', () => {
    const onCreateDraft = vi.fn()
    render(<AssetBrowser {...defaultProps} onCreateDraft={onCreateDraft} />)
    
    fireEvent.click(screen.getByLabelText(/新建草稿/i))
    expect(onCreateDraft).toHaveBeenCalledTimes(1)
  })

  it('shows create form when register button is clicked', () => {
    render(<AssetBrowser {...defaultProps} />)
    
    const registerButton = screen.getByRole('button', { name: /注册 Connector/i })
    fireEvent.click(registerButton)
    
    expect(screen.getByLabelText(/新 Connector ID/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/新 Connector 名称/i)).toBeInTheDocument()
  })

  it('calls onCreateAsset when create button is clicked with valid inputs', async () => {
    const onCreateAsset = vi.fn().mockResolvedValue(undefined)
    render(<AssetBrowser {...defaultProps} onCreateAsset={onCreateAsset} />)
    
    fireEvent.click(screen.getByRole('button', { name: /注册 Connector/i }))
    
    const idInput = screen.getByLabelText(/新 Connector ID/i)
    const nameInput = screen.getByLabelText(/新 Connector 名称/i)
    
    fireEvent.change(idInput, { target: { value: 'connector.new' } })
    fireEvent.change(nameInput, { target: { value: 'New Connector' } })
    
    fireEvent.click(screen.getByRole('button', { name: /创建/i }))
    
    await waitFor(() => {
      expect(onCreateAsset).toHaveBeenCalledWith('connector.new', 'New Connector')
    })
  })

  it('disables create button when inputs are empty', () => {
    render(<AssetBrowser {...defaultProps} />)
    
    fireEvent.click(screen.getByRole('button', { name: /注册 Connector/i }))
    
    const createButton = screen.getByRole('button', { name: /创建/i })
    expect(createButton).toBeDisabled()
  })

  it('disables buttons when busy is true', () => {
    render(<AssetBrowser {...defaultProps} busy={true} />)
    
    const newDraftButton = screen.getByLabelText(/新建草稿/i)
    expect(newDraftButton).toBeDisabled()
  })

  it('renders with correct aria-label', () => {
    render(<AssetBrowser {...defaultProps} />)
    expect(screen.getByLabelText(/Connector 资产浏览器/i)).toBeInTheDocument()
  })

  it('displays asset count', () => {
    render(<AssetBrowser {...defaultProps} />)
    expect(screen.getByText('2')).toBeInTheDocument()
  })

  it('displays revision number for drafts', () => {
    render(<AssetBrowser {...defaultProps} />)
    expect(screen.getByText(/revision 3/i)).toBeInTheDocument()
  })
})
