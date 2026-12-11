-- TC-AUTO-01: 派发表硬规则（不新建 outbox / 第二套调度器；不改既有表名）
-- 表名按契约：market_trigger_dispatch / market_dispatch_attempt。
-- 死信字段内嵌在派发记录上（AUTO 所有；无关闭入口）。

CREATE TABLE IF NOT EXISTS market_trigger_dispatch (
  dispatch_key             TEXT PRIMARY KEY,
  tenant_id                TEXT NOT NULL DEFAULT 'default',
  subscription_id          TEXT NOT NULL,
  subscription_revision    INTEGER NOT NULL,
  trigger_type             TEXT NOT NULL,
  fire_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  bucket                   TEXT,
  priority                 TEXT NOT NULL DEFAULT 'P2',
  status                   TEXT NOT NULL DEFAULT 'QUEUED'
    CHECK (status IN ('QUEUED','DISPATCHING','DISPATCHED','REJECTED','SKIPPED','DUPLICATE','CANCELLED')),
  event_id                 TEXT,
  payload_ref              TEXT,
  task_id                  TEXT,
  run_id                   TEXT,
  attempt_no               INTEGER NOT NULL DEFAULT 0,
  pool_id                  TEXT,
  pool_state               TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (pool_state IN ('ACTIVE','PAUSED','DRAINING','CLOSED')),
  ttl_paused_at            TIMESTAMPTZ,
  ttl_paused_total_ms      BIGINT NOT NULL DEFAULT 0,
  tool_state               TEXT NOT NULL DEFAULT 'NOT_INVOKED'
    CHECK (tool_state IN ('NOT_INVOKED','INVOKED','INVOKED_RESULT_UNKNOWN')),
  result_verification      TEXT NOT NULL DEFAULT 'NOT_VERIFIED'
    CHECK (result_verification IN ('NOT_VERIFIED','UNKNOWN','VERIFIED')),
  last_error               TEXT,
  last_error_detail        TEXT,
  dead_letter_id           TEXT,
  dead_letter_reason       TEXT,
  dead_letter_at          TIMESTAMPTZ,
  dead_letter_replayed_at  TIMESTAMPTZ,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_market_dispatch_queue
  ON market_trigger_dispatch(status, created_at);
CREATE INDEX IF NOT EXISTS idx_market_dispatch_subscription
  ON market_trigger_dispatch(tenant_id, subscription_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_market_dispatch_pool
  ON market_trigger_dispatch(pool_id, pool_state, status);

CREATE TABLE IF NOT EXISTS market_dispatch_attempt (
  attempt_key            TEXT PRIMARY KEY,
  dispatch_key           TEXT NOT NULL REFERENCES market_trigger_dispatch(dispatch_key) ON DELETE CASCADE,
  lineage_id             TEXT NOT NULL,
  attempt_no             INTEGER NOT NULL,
  run_kind               TEXT NOT NULL CHECK (run_kind IN ('DISPATCH','RETRY','REPLAY')),
  subscription_revision  INTEGER NOT NULL,
  task_id                TEXT,
  run_id                 TEXT,
  status                 TEXT NOT NULL,
  error_code             TEXT,
  tool_state             TEXT NOT NULL DEFAULT 'NOT_INVOKED'
    CHECK (tool_state IN ('NOT_INVOKED','INVOKED','INVOKED_RESULT_UNKNOWN')),
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (dispatch_key, attempt_no)
);

CREATE INDEX IF NOT EXISTS idx_market_attempt_dispatch
  ON market_dispatch_attempt(dispatch_key, attempt_no DESC);
