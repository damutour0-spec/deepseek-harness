import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { StudioBoundary } from '../StudioBoundary'

describe('StudioBoundary', () => {
  it('renders children content', () => {
    render(<StudioBoundary>测试内容</StudioBoundary>)
    expect(screen.getByText(/测试内容/i)).toBeInTheDocument()
  })

  it('renders with correct aria-label', () => {
    render(<StudioBoundary>内容</StudioBoundary>)
    expect(screen.getByRole('complementary', { name: /确定性执行边界/i })).toBeInTheDocument()
  })

  it('renders heading text', () => {
    render(<StudioBoundary>内容</StudioBoundary>)
    expect(screen.getByText(/确定性执行边界/i)).toBeInTheDocument()
    expect(screen.getByText(/EVIDENCE BEFORE PUBLISH/i)).toBeInTheDocument()
  })

  it('applies correct CSS classes', () => {
    const { container } = render(<StudioBoundary>内容</StudioBoundary>)
    expect(container.querySelector('.studio-ai-panel')).toBeInTheDocument()
    expect(container.querySelector('.studio-ai-heading')).toBeInTheDocument()
    expect(container.querySelector('.studio-ai-boundary')).toBeInTheDocument()
  })

  it('renders React nodes as children', () => {
    render(
      <StudioBoundary>
        <strong>加粗</strong>
        <span>普通文本</span>
      </StudioBoundary>
    )
    expect(screen.getByText(/加粗/i)).toBeInTheDocument()
    expect(screen.getByText(/普通文本/i)).toBeInTheDocument()
  })
})
