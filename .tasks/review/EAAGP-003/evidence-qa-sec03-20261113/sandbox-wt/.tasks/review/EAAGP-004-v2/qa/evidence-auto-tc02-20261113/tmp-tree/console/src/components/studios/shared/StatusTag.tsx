interface StatusTagProps {
  value: string
}

export function StatusTag({ value }: StatusTagProps) {
  const tone = /失败|阻断|冲突|降级|过期|漂移|Drift|拒绝|风险|异常/.test(value)
    ? 'danger'
    : /待|草稿|暂停|不足|复核|rebase|即将/.test(value)
      ? 'warning'
      : /正常|通过|成功|完整|有效|Active|Ready|已冻结|已验证|可回放|健康/.test(value)
        ? 'success'
        : 'neutral'

  return (
    <span
      className={`platform-status platform-status--${tone}`}
      role="status"
      aria-label={`状态：${value}`}
    >
      <i aria-hidden="true" />
      {value}
    </span>
  )
}
