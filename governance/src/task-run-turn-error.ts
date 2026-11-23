// P1-E3-02：从 TaskRun 结果事件流中识别最后一次 turn/end 是否以 error 结束。
export type TurnError = {
  code: string;
  message: string;
  reason: Record<string, unknown>;
};

export function turnErrorOf(events: unknown): TurnError | null {
  if (!Array.isArray(events)) return null;
  let lastReason: any = null;
  for (const item of events) {
    const event = (item as any)?.event ?? item;
    const type = event?.type ?? (item as any)?.type;
    if (type !== 'turn/end') continue;
    const reason = event?.data?.reason ?? event?.reason ?? (item as any)?.data?.reason ?? null;
    if (reason && typeof reason === 'object') lastReason = reason;
  }
  if (!lastReason || lastReason.kind !== 'error') return null;
  const failure = lastReason.error && typeof lastReason.error === 'object' ? lastReason.error : {};
  const code = failure.code ?? lastReason.code ?? 'UNKNOWN';
  const message = failure.message
    ?? lastReason.message
    ?? (typeof lastReason.error === 'string' ? lastReason.error : null)
    ?? (code !== 'UNKNOWN' ? `turn ended with error: ${code}` : 'turn ended with error');
  return { code: String(code), message: String(message), reason: lastReason };
}
