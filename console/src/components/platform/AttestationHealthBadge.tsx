// P11-140/153 attestation health 徽标：只渲染服务端 state 映射文案与 tone，不推断有效。
import type { AttestationHealthView } from '@/types/attestationHealth'

export function AttestationHealthBadge({ health }: { health: AttestationHealthView }) {
  return <span
    className="attestation-health"
    data-attestation-state={health.rawState ?? 'null'}
    data-attestation-tone={health.tone}
  >
    <span className={`platform-status platform-status--${health.tone}`}><i />{health.stateLabel}</span>
    {health.rawState && <code style={{ marginLeft: 6 }}>{health.rawState}</code>}
  </span>
}
