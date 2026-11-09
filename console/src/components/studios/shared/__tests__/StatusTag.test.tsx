import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { StatusTag } from '../StatusTag'

describe('StatusTag', () => {
  it('renders success status with correct tone', () => {
    render(<StatusTag value="健康" />)
    const tag = screen.getByRole('status')
    expect(tag).toBeInTheDocument()
    expect(tag).toHaveClass('platform-status--success')
    expect(tag).toHaveTextContent('健康')
  })

  it('renders danger status for failure keywords', () => {
    render(<StatusTag value="失败" />)
    const tag = screen.getByRole('status')
    expect(tag).toHaveClass('platform-status--danger')
  })

  it('renders warning status for draft keywords', () => {
    render(<StatusTag value="草稿" />)
    const tag = screen.getByRole('status')
    expect(tag).toHaveClass('platform-status--warning')
  })

  it('renders neutral status for unknown values', () => {
    render(<StatusTag value="未知状态" />)
    const tag = screen.getByRole('status')
    expect(tag).toHaveClass('platform-status--neutral')
  })

  it('includes aria-label for accessibility', () => {
    render(<StatusTag value="正常" />)
    const tag = screen.getByLabelText(/状态：正常/)
    expect(tag).toBeInTheDocument()
  })

  it('renders English status values correctly', () => {
    render(<StatusTag value="Active" />)
    const tag = screen.getByRole('status')
    expect(tag).toHaveClass('platform-status--success')
    expect(tag).toHaveTextContent('Active')
  })
})
