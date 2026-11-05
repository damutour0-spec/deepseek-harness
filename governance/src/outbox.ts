// Transactional Outbox：业务事务同写；Relay 行锁抢占、JetStream 确认、指数退避重试。
import type { Pool, PoolClient } from 'pg';
import { publish } from './nats.js';

export type OutboxWriter = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;
export const outboxBackoffMs = (retryCount: number, maxMs = 60000) =>
  Math.min(maxMs, 1000 * (2 ** Math.max(0, Math.min(retryCount, 16))));

export async function enqueueOutbox(
  db: OutboxWriter,
  aggregateType: string,
  aggregateId: string,
  eventType: string,
  payload: unknown,
): Promise<void> {
  const id = `evt.${Date.now()}.${Math.random().toString(36).slice(2, 12)}`;
  await db.query(
    'INSERT INTO outbox_events (id, aggregate_type, aggregate_id, event_type, payload) VALUES ($1,$2,$3,$4,$5)',
    [id, aggregateType, aggregateId, eventType, payload ?? {}],
  );
}

export async function relayOutboxOnce(
  pool: Pool,
  publishEvent: (subject: string, payload: unknown) => Promise<void> = publish,
): Promise<number> {
  const client = await pool.connect();
  let sent = 0;
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      "SELECT * FROM outbox_events WHERE status='pending' AND available_at <= now() ORDER BY available_at LIMIT 50 FOR UPDATE SKIP LOCKED",
    );
    for (const event of rows) {
      try {
        await publishEvent(event.event_type, event.payload);
        await client.query("UPDATE outbox_events SET status='sent', sent_at=now(), last_error=NULL WHERE id=$1", [event.id]);
        sent += 1;
      } catch (error: any) {
        const delay = outboxBackoffMs(Number(event.retry_count ?? 0));
        await client.query(
          `UPDATE outbox_events SET retry_count=retry_count+1, last_error=$2,
           available_at=now()+($3::text||' milliseconds')::interval WHERE id=$1`,
          [event.id, String(error?.message ?? error).slice(0, 1000), String(delay)],
        );
      }
    }
    await client.query('COMMIT');
    return sent;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export function startOutboxRelay(pool: Pool, intervalMs = 1000): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await relayOutboxOnce(pool); } catch { /* 保留 pending，下一周期继续 */ }
    finally { running = false; }
  };
  const timer = setInterval(() => { void tick(); }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
