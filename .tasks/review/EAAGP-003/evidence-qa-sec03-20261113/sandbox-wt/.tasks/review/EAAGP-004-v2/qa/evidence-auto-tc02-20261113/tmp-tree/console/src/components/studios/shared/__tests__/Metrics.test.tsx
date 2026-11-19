import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Metrics } from '../Metrics'

describe('Metrics', () => {
  it('renders all metric items', () => {
    const items = [
      { label: '连接器数量', value: '5' },
      { label: '健康状态', value: '正常' },
    ]
    render(<Metrics items={items} />)
    expect(screen.getByText('连接器数量')).toBeInTheDocument()
    expect(screen.getByText('5')).toBeInTheDocument()
    expect(screen.getByText('健康状态')).toBeInTheDocument()
    expect(screen.getByText('正常')).toBeInTheDocument()
  })

  it('renders with role="list" for accessibility', () => {
    render(<Metrics items={[{ label: '测试', value: '1' }]} />)
    expect(screen.getByRole('list')).toBeInTheDocument()
  })

  it('renders each item with role="listitem"', () => {
    const items = [
      { label: 'A', value: '1' },
      { label: 'B', value: '2' },
      { label: 'C', value: '3' },
    ]
    render(<Metrics items={items} />)
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
  })

  it('applies alert class when item has alert flag', () => {
    const items = [{ label: '告警', value: '3', alert: true }]
    const { container } = render(<Metrics items={items} />)
    const alertDiv = container.querySelector('.metric-strip__alert')
    expect(alertDiv).toBeInTheDocument()
  })

  it('renders note when provided', () => {
    const items = [{ label: 'Draft', value: 'rev.3', note: '最后更新 5 分钟前' }]
    render(<Metrics items={items} />)
    expect(screen.getByText('最后更新 5 分钟前')).toBeInTheDocument()
  })

  it('does not render note element when note is absent', () => {
    const items = [{ label: 'Count', value: '10' }]
    const { container } = render(<Metrics items={items} />)
    const smalls = container.querySelectorAll('small')
    expect(smalls).toHaveLength(0)
  })

  it('renders empty list without errors', () => {
    const { container } = render(<Metrics items={[]} />)
    expect(container.querySelector('.metric-strip')).toBeInTheDocument()
  })
})
