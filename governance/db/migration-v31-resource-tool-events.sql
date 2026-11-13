-- TC-FLT-01：DSH 原生工具事件实时上报（append-only，WAL 在节点侧）
CREATE TABLE IF NOT EXISTS flt_resource_tool_event (
  event_id            TEXT PRIMARY KEY,
  schema_version      TEXT NOT NULL DEFAULT 'eaagp.resource-tool-event/v1',
  tenant_id           TEXT NOT NULL DEFAULT 'default',
  node_id             TEXT,
  runtime_instance_id TEXT NOT NULL,
  task_run_id         TEXT,
  session_id          TEXT,
  tool_call_id        TEXT NOT NULL,
  tool_id             TEXT,
  runtime_tool_name   TEXT,
  execution_mode      TEXT,
  phase               TEXT NOT NULL CHECK (phase IN ('STARTED','FINISHED')),
  result_code         TEXT,
  sequence            BIGINT NOT NULL,
  prev_event_hash     TEXT,
  args_hash           TEXT,
  result_hash         TEXT,
  reported_via        TEXT NOT NULL DEFAULT 'REALTIME',
  occurred_at         TIMESTAMPTZ NOT NULL,
  received_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  raw                 JSONB
);
CREATE INDEX IF NOT EXISTS idx_flt_tool_event_task ON flt_resource_tool_event(task_run_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_flt_tool_event_instance ON flt_resource_tool_event(runtime_instance_id, sequence);
CREATE INDEX IF NOT EXISTS idx_flt_tool_event_call ON flt_resource_tool_event(tool_call_id, phase);

-- TC-FLT-02：取消请求必须记录发起人与原因（服务身份由 mTLS 注入）
CREATE TABLE IF NOT EXISTS task_cancel_request (
  request_id          TEXT PRIMARY KEY,
  task_run_id         TEXT NOT NULL,
  requested_by_type   TEXT NOT NULL CHECK (requested_by_type IN ('USER','SERVICE')),
  requested_by_id     TEXT NOT NULL,
  reason              TEXT NOT NULL CHECK (reason IN ('MANUAL','SAFETY_POLICY')),
  via                 TEXT NOT NULL DEFAULT 'UNKNOWN',
  outcome             TEXT NOT NULL DEFAULT 'ACCEPTED',
  idempotency_key     TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_task_cancel_idem
  ON task_cancel_request(task_run_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_task_cancel_task ON task_cancel_request(task_run_id, created_at);
