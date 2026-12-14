-- GAPA-R3-01.DELIVER：消费侧投递回执（inbox），不是第二套 Outbox。
-- 业务事务只写 outbox_events；投递进程只读 outbox_events，投递成功后在同一事务写本表回执。
-- (consumer, outbox_event_id) 挡住同一行的重复投递；(consumer, delivery_key) 挡住同一幂等事实
-- （payload.idempotencyKey / eventId）被两条 Outbox 行重复投递。失败不写回执，保留待重试。
CREATE TABLE IF NOT EXISTS outbox_deliveries (
  consumer        TEXT NOT NULL,
  outbox_event_id TEXT NOT NULL REFERENCES outbox_events(id) ON DELETE RESTRICT,
  delivery_key    TEXT NOT NULL,
  delivered_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (consumer, outbox_event_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_outbox_deliveries_delivery_key ON outbox_deliveries(consumer, delivery_key);
CREATE INDEX IF NOT EXISTS idx_outbox_deliveries_event ON outbox_deliveries(outbox_event_id);
CREATE INDEX IF NOT EXISTS idx_outbox_events_type_pending ON outbox_events(event_type, available_at);
