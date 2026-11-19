import type { MetricItem } from './types'

interface MetricsProps {
  items: MetricItem[]
}

export function Metrics({ items }: MetricsProps) {
  return (
    <div className="metric-strip" role="list" aria-label="指标列表">
      {items.map((item) => (
        <div
          key={item.label}
          className={item.alert ? 'metric-strip__alert' : ''}
          role="listitem"
        >
          <span>{item.label}</span>
          <strong>{item.value}</strong>
          {item.note && <small>{item.note}</small>}
        </div>
      ))}
    </div>
  )
}
