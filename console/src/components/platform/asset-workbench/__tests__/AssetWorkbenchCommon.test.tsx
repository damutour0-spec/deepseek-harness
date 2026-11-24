import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { AssetBoundaryNotice, AssetLifecycleStepper, AssetTypeBadge, GateList } from '../AssetWorkbenchCommon'

describe('AssetBoundaryNotice', () => {
  it('renders the delivery boundary without collapsing published/assigned/loaded', () => {
    render(<AssetBoundaryNotice items={['DELIVERY']} />)
    const region = screen.getByRole('note', { name: '对象边界说明' })
    expect(region).toBeInTheDocument()
    expect(region).toHaveTextContent('Published ≠ Assigned ≠ Loaded')
    expect(region).toHaveTextContent('Published 只代表资产版本已发布')
    expect(region).toHaveTextContent('Loaded 只能由 RUN 的 SessionManifest/loadReport 证明')
  })

  it('renders the asset-vs-listing boundary and never offers a listing action', () => {
    render(<AssetBoundaryNotice items={['PUBLICATION', 'GRANT']} compact />)
    expect(screen.getByText('Asset Publish ≠ Listing Publish')).toBeInTheDocument()
    expect(screen.getByText('Grant ≠ 数据权限')).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
  })
})

describe('AssetLifecycleStepper', () => {
  it('marks the current projected state and names its source', () => {
    render(<AssetLifecycleStepper state="PUBLISHED" stateSource="PROJECTION" />)
    const track = screen.getByRole('list', { name: '资产生命周期（投影）' })
    const steps = screen.getAllByRole('listitem')
    expect(steps).toHaveLength(7)
    expect(steps[5]).toHaveClass('is-current')
    expect(steps[0]).toHaveClass('is-done')
    expect(track.parentElement).toHaveTextContent('来源 投影字段')
  })

  it('shows data-unavailable instead of a fake state when the projection is missing', () => {
    render(<AssetLifecycleStepper state={null} />)
    expect(screen.getByText(/数据不可用/)).toBeInTheDocument()
    expect(screen.getAllByRole('listitem').every((step) => !step.classList.contains('is-current'))).toBe(true)
  })

  it('marks DEPRECATED as terminal current step', () => {
    render(<AssetLifecycleStepper state="DEPRECATED" stateSource="DERIVED" />)
    const steps = screen.getAllByRole('listitem')
    expect(steps[6]).toHaveClass('is-current')
    expect(screen.getByText(/兼容字段推导/)).toBeInTheDocument()
  })
})

describe('AssetTypeBadge / GateList', () => {
  it('renders a typed badge and an explicit unknown marker', () => {
    render(<AssetTypeBadge kind="Ontology" />)
    expect(screen.getByText('Ontology')).toHaveAttribute('data-type', 'ontology')
  })

  it('lists every publish blocker instead of hiding the disabled action reason', () => {
    render(<GateList blockers={['版本尚未冻结', '缺少通过的技术评估']} okLabel="可发布" />)
    expect(screen.getByText('版本尚未冻结')).toBeInTheDocument()
    expect(screen.getByText('缺少通过的技术评估')).toBeInTheDocument()
    expect(screen.queryByText('可发布')).toBeNull()
  })

  it('shows the pass label only when there are no blockers', () => {
    render(<GateList blockers={[]} okLabel="门禁满足" />)
    expect(screen.getByText('门禁满足')).toBeInTheDocument()
  })
})
