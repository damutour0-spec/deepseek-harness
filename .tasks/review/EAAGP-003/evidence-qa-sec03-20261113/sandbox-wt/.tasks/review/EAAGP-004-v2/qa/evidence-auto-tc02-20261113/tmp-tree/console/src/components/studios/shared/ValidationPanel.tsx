import type { ValidationRun } from './types'

interface ValidationPanelProps {
  runs: ValidationRun[]
}

export function ValidationPanel({ runs }: ValidationPanelProps) {
  const latest = runs[0]

  if (!latest) {
    return (
      <div className="studio-test-empty">
        <p>尚未运行专项校验。保存草稿后执行，结果会持久化。</p>
      </div>
    )
  }

  return (
    <div className="studio-evidence-list" role="region" aria-label="校验结果">
      <div>
        <strong>{latest.id}</strong>
        <span className="platform-status platform-status--success">
          <i aria-hidden="true" />
          {latest.status}
        </span>
        <code>revision {latest.draft_revision}</code>
      </div>
      {latest.checks.map((item) => (
        <section
          key={item.key}
          className={
            item.passed ? 'is-pass' : item.warning ? 'is-warning' : 'is-fail'
          }
          role="article"
          aria-label={`${item.key} 校验结果`}
        >
          <code>
            {item.passed ? 'PASS' : item.warning ? 'WARN' : 'FAIL'} · {item.key}
          </code>
          <p>{item.message}</p>
        </section>
      ))}
    </div>
  )
}
