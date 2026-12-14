// GAPA-R3-01.DELIVER：Outbox 投递进程。
//
// 只读 outbox_events（SELECT），不 UPDATE 已提交的投影/生命周期事件/业务审计；
// 每个消费者用 outbox_deliveries 回执做消费幂等：
//   - 回执与消费者副作用在**同一事务**提交，因此“副作用已提交但回执没写”不会发生；
//   - 同一 Outbox 行再次投递命中 (consumer, outbox_event_id) 主键；
//   - 同一幂等键（payload.idempotencyKey / eventId）由两条 Outbox 行携带时命中唯一索引；
// 失败只回滚本次投递事务，既不标记送达，也不回滚业务事务已提交的四类事实；下一周期重试。
import type { Pool, PoolClient } from 'pg';

export type OutboxEventRow = {
  id: string;
  aggregate_type: string;
  aggregate_id: string;
  event_type: string;
  payload: any;
  status: string;
  retry_count: number;
  available_at: Date | string;
  sent_at?: Date | string | null;
  last_error?: string | null;
};

/** 消费者可用的数据库客户端；副作用写入必须与回执同事务。 */
export type OutboxDeliveryClient = Pick<PoolClient, 'query'>;

export type OutboxDelivery = {
  /** 消费者名，写入 outbox_deliveries.consumer；同一名字即同一幂等域。 */
  name: string;
  /** 本消费者关心的 Outbox event_type；其余类型不投递。 */
  eventTypes: readonly string[];
  /** 消费幂等副作用；抛错表示本次投递失败。 */
  deliver: (event: OutboxEventRow, tx: OutboxDeliveryClient) => Promise<void>;
};

export type OutboxDeliveryOutcome = 'delivered' | 'duplicate';

export type OutboxDeliveryReport = {
  delivered: number;
  duplicates: number;
  failed: number;
};

/**
 * 一条 Outbox 事实的幂等键：优先业务幂等键，其次生命周期事件 ID，最后 Outbox 行 ID。
 * 不取 payload.id：`releases.approved` 的 payload 是 Release 行，同一 Release 后续事件
 * 不能因为 id 相同被当成同一事实。
 */
export function outboxDeliveryKey(event: Pick<OutboxEventRow, 'id' | 'payload'>): string {
  const payload = event.payload && typeof event.payload === 'object' ? event.payload as Record<string, unknown> : {};
  const value = payload.idempotencyKey ?? payload.eventId ?? (payload as any).event_id;
  return typeof value === 'string' && value.length > 0 ? value : String(event.id);
}

/** 与 outboxDeliveryKey 一致的 SQL 表达式（用于选择未投递行，避免重复扫描）。 */
const DELIVERY_KEY_SQL = "COALESCE(o.payload->>'idempotencyKey', o.payload->>'eventId', o.payload->>'event_id', o.id)";

/**
 * 投递单条 Outbox 事实。回执插入与 deliver() 在同一事务：
 * 回执冲突（已投递过）时返回 duplicate 且不调用 deliver()。
 */
export async function deliverOutboxEvent(
  pool: Pool,
  delivery: OutboxDelivery,
  event: OutboxEventRow,
): Promise<OutboxDeliveryOutcome> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const receipt = await client.query(
      `INSERT INTO outbox_deliveries (consumer, outbox_event_id, delivery_key)
       VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING outbox_event_id`,
      [delivery.name, event.id, outboxDeliveryKey(event)],
    );
    if (!receipt.rows[0]) {
      await client.query('ROLLBACK');
      return 'duplicate';
    }
    await delivery.deliver(event, client);
    await client.query('COMMIT');
    return 'delivered';
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/**
 * 扫描一轮待投递事实。每个消费者独立查询未回执行；单条失败不影响其它行。
 * `limit` 是每个消费者单轮上限，避免一次拉太多。
 */
export async function deliverOutboxOnce(
  pool: Pool,
  deliveries: readonly OutboxDelivery[],
  options: { limit?: number } = {},
): Promise<OutboxDeliveryReport> {
  const limit = Math.max(1, Math.min(Number(options.limit ?? 50) || 50, 500));
  const report: OutboxDeliveryReport = { delivered: 0, duplicates: 0, failed: 0 };
  for (const delivery of deliveries) {
    if (!delivery.name || !delivery.eventTypes.length) continue;
    // 不按 outbox_events.status 过滤：relay 的 sent 只表示 NATS 已发布，不代表本消费者已消费。
    // 是否已投递由 (consumer, outbox_event_id) 回执决定。
    const { rows } = await pool.query(
      `SELECT o.* FROM outbox_events o
        WHERE o.event_type = ANY($1::text[])
          AND NOT EXISTS (
            SELECT 1 FROM outbox_deliveries d
             WHERE d.consumer = $2 AND d.outbox_event_id = o.id
          )
          AND NOT EXISTS (
            SELECT 1 FROM outbox_deliveries d
             WHERE d.consumer = $2 AND d.delivery_key = ${DELIVERY_KEY_SQL}
          )
        ORDER BY o.available_at, o.id
        LIMIT $3`,
      [delivery.eventTypes, delivery.name, limit],
    );
    for (const event of rows as OutboxEventRow[]) {
      try {
        const outcome = await deliverOutboxEvent(pool, delivery, event);
        if (outcome === 'delivered') report.delivered += 1;
        else report.duplicates += 1;
      } catch {
        // 失败不回执，下一周期重试；已提交事实保持原样。
        report.failed += 1;
      }
    }
  }
  return report;
}

export type StartOutboxDeliveryOptions = {
  intervalMs?: number;
  limit?: number;
  onError?: (error: unknown) => void;
};

/** 投递进程：轮询 Outbox；与 relay 相互独立，停止本进程不影响已提交事实。 */
export function startOutboxDelivery(
  pool: Pool,
  deliveries: readonly OutboxDelivery[],
  options: StartOutboxDeliveryOptions = {},
): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await deliverOutboxOnce(pool, deliveries, { limit: options.limit });
    } catch (error) {
      try { options.onError?.(error); } catch { /* 错误回调不得中断轮询 */ }
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => { void tick(); }, options.intervalMs ?? 1000);
  timer.unref();
  return () => clearInterval(timer);
}

/** 资产/Release 通知关心的事件类型（生命周期五态中的对外事实 + 既有 PackageRelease 审批事实）。 */
export const ASSET_RELEASE_NOTIFICATION_EVENT_TYPES = Object.freeze([
  'asset.version.published.v1',
  'asset.version.deprecated.v1',
  'releases.approved',
]);

/**
 * 通知投递：把 Outbox 事实转发到外部通知通道。`notify` 抛错即投递失败（不回执、下轮重试）。
 * 外部通道必须按 `deliveryKey`（写进消息体）去重；本进程已用回执挡住正常重试，
 * 该键用于“回执提交前进程崩溃”的极端窗口。
 */
export function createAssetReleaseNotificationDelivery(
  notify: (event: OutboxEventRow, deliveryKey: string) => Promise<void>,
  name = 'asset-release-notifier',
): OutboxDelivery {
  return {
    name,
    eventTypes: ASSET_RELEASE_NOTIFICATION_EVENT_TYPES,
    async deliver(event, _tx) {
      await notify(event, outboxDeliveryKey(event));
    },
  };
}
