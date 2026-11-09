import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ValidationPanel } from '../ValidationPanel'

describe('ValidationPanel', () => {
  it('renders empty state when no runs provided', () => {
    render(<ValidationPanel runs={[]} />)
    expect(screen.getByText(/尚未运行专项校验/i)).toBeInTheDocument()
  })

  it('renders validation run with status', () => {
    const runs = [
      {
        id: 'val-001',
        draft_revision: 3,
        content_digest: 'abc123',
        status: '通过',
        checks: [],
        created_at: '2026-01-01T00:00:00Z',
      },
    ]
    render(<ValidationPanel runs={runs} />)
    expect(screen.getByText(/val-001/i)).toBeInTheDocument()
    expect(screen.getByText(/通过/i)).toBeInTheDocument()
    expect(screen.getByText(/revision 3/i)).toBeInTheDocument()
  })

  it('renders check items with correct styling', () => {
    const runs = [
      {
        id: 'val-002',
        draft_revision: 1,
        content_digest: 'def456',
        status: '完成',
        checks: [
          { key: 'schema-check', passed: true, message: 'Schema 验证通过' },
          { key: 'ref-check', passed: false, message: '引用缺失', warning: false },
          { key: 'warn-check', passed: false, message: '建议优化', warning: true },
        ],
        created_at: '2026-01-01T00:00:00Z',
      },
    ]
    const { container } = render(<ValidationPanel runs={runs} />)
    
    expect(screen.getByText(/PASS · schema-check/i)).toBeInTheDocument()
    expect(screen.getByText(/FAIL · ref-check/i)).toBeInTheDocument()
    expect(screen.getByText(/WARN · warn-check/i)).toBeInTheDocument()
    
    const passSection = container.querySelector('.is-pass')
    const failSection = container.querySelector('.is-fail')
    const warnSection = container.querySelector('.is-warning')
    
    expect(passSection).toBeInTheDocument()
    expect(failSection).toBeInTheDocument()
    expect(warnSection).toBeInTheDocument()
  })

  it('renders check messages', () => {
    const runs = [
      {
        id: 'val-003',
        draft_revision: 2,
        content_digest: 'ghi789',
        status: '通过',
        checks: [
          { key: 'test-check', passed: true, message: '所有测试通过' },
        ],
        created_at: '2026-01-01T00:00:00Z',
      },
    ]
    render(<ValidationPanel runs={runs} />)
    expect(screen.getByText(/所有测试通过/i)).toBeInTheDocument()
  })

  it('applies correct aria-label for accessibility', () => {
    const runs = [
      {
        id: 'val-004',
        draft_revision: 1,
        content_digest: 'jkl012',
        status: '完成',
        checks: [{ key: 'check', passed: true, message: 'OK' }],
        created_at: '2026-01-01T00:00:00Z',
      },
    ]
    render(<ValidationPanel runs={runs} />)
    expect(screen.getByRole('region', { name: /校验结果/i })).toBeInTheDocument()
  })

  it('renders only the latest run', () => {
    const runs = [
      {
        id: 'val-latest',
        draft_revision: 5,
        content_digest: 'latest',
        status: '通过',
        checks: [],
        created_at: '2026-01-02T00:00:00Z',
      },
      {
        id: 'val-old',
        draft_revision: 4,
        content_digest: 'old',
        status: '失败',
        checks: [],
        created_at: '2026-01-01T00:00:00Z',
      },
    ]
    render(<ValidationPanel runs={runs} />)
    expect(screen.getByText(/val-latest/i)).toBeInTheDocument()
    expect(screen.queryByText(/val-old/i)).not.toBeInTheDocument()
  })
})
