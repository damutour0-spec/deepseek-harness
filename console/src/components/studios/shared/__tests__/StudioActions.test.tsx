import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { StudioActions } from '../StudioActions'

describe('StudioActions', () => {
  const defaultProps = {
    busy: false,
    onSave: vi.fn(),
    onValidate: vi.fn(),
    onFreeze: vi.fn(),
  }

  it('renders all action buttons', () => {
    render(<StudioActions {...defaultProps} />)
    expect(screen.getByRole('button', { name: /保存草稿/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /运行校验/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /冻结版本/i })).toBeInTheDocument()
  })

  it('calls onSave when save button is clicked', () => {
    const onSave = vi.fn()
    render(<StudioActions {...defaultProps} onSave={onSave} />)
    fireEvent.click(screen.getByRole('button', { name: /保存草稿/i }))
    expect(onSave).toHaveBeenCalledTimes(1)
  })

  it('calls onValidate when validate button is clicked', () => {
    const onValidate = vi.fn()
    render(<StudioActions {...defaultProps} onValidate={onValidate} />)
    fireEvent.click(screen.getByRole('button', { name: /运行校验/i }))
    expect(onValidate).toHaveBeenCalledTimes(1)
  })

  it('calls onFreeze when freeze button is clicked', () => {
    const onFreeze = vi.fn()
    render(<StudioActions {...defaultProps} onFreeze={onFreeze} />)
    fireEvent.click(screen.getByRole('button', { name: /冻结版本/i }))
    expect(onFreeze).toHaveBeenCalledTimes(1)
  })

  it('disables all buttons when busy is true', () => {
    render(<StudioActions {...defaultProps} busy={true} />)
    expect(screen.getByRole('button', { name: /保存草稿/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: /运行校验/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: /冻结版本/i })).toBeDisabled()
  })

  it('disables save button when canSave is false', () => {
    render(<StudioActions {...defaultProps} canSave={false} />)
    expect(screen.getByRole('button', { name: /保存草稿/i })).toBeDisabled()
  })

  it('disables validate button when canValidate is false', () => {
    render(<StudioActions {...defaultProps} canValidate={false} />)
    expect(screen.getByRole('button', { name: /运行校验/i })).toBeDisabled()
  })

  it('disables freeze button when canFreeze is false', () => {
    render(<StudioActions {...defaultProps} canFreeze={false} />)
    expect(screen.getByRole('button', { name: /冻结版本/i })).toBeDisabled()
  })

  it('applies toolbar role for accessibility', () => {
    render(<StudioActions {...defaultProps} />)
    expect(screen.getByRole('toolbar', { name: /工作室操作/i })).toBeInTheDocument()
  })

  it('applies correct CSS classes', () => {
    const { container } = render(<StudioActions {...defaultProps} />)
    expect(container.querySelector('.studio-actions')).toBeInTheDocument()
  })
})
