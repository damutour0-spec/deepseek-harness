import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { PageHeading } from '../PageHeading'

describe('PageHeading', () => {
  const defaultProps = {
    workspace: '资产中心',
    eyebrow: 'CONNECTOR / DATABASE',
    title: 'Connector Studio',
    description: '管理数据库连接和元数据',
  }

  it('renders title and description', () => {
    render(<PageHeading {...defaultProps} />)
    expect(screen.getByRole('heading', { name: /Connector Studio/i })).toBeInTheDocument()
    expect(screen.getByText(/管理数据库连接和元数据/i)).toBeInTheDocument()
  })

  it('renders breadcrumb with workspace and title', () => {
    render(<PageHeading {...defaultProps} />)
    const breadcrumb = screen.getByText(/资产中心/i).closest('.breadcrumb')
    expect(breadcrumb).toBeInTheDocument()
    expect(breadcrumb).toHaveTextContent(/资产中心/)
    expect(breadcrumb).toHaveTextContent(/Connector Studio/)
  })

  it('renders eyebrow text', () => {
    render(<PageHeading {...defaultProps} />)
    expect(screen.getByText(/CONNECTOR \/ DATABASE/i)).toBeInTheDocument()
  })

  it('renders action button when action prop is provided', () => {
    const onAction = () => {}
    render(<PageHeading {...defaultProps} action="新建连接器" onAction={onAction} />)
    const button = screen.getByRole('button', { name: /新建连接器/i })
    expect(button).toBeInTheDocument()
  })

  it('renders secondary button when secondary prop is provided', () => {
    const onSecondary = () => {}
    render(<PageHeading {...defaultProps} secondary="导入" onSecondary={onSecondary} />)
    const button = screen.getByRole('button', { name: /导入/i })
    expect(button).toBeInTheDocument()
  })

  it('does not render action button when action prop is absent', () => {
    render(<PageHeading {...defaultProps} />)
    const buttons = screen.queryAllByRole('button')
    expect(buttons).toHaveLength(0)
  })

  it('applies correct CSS classes', () => {
    const { container } = render(<PageHeading {...defaultProps} />)
    expect(container.querySelector('.view-heading')).toBeInTheDocument()
    expect(container.querySelector('.platform-heading')).toBeInTheDocument()
  })
})
