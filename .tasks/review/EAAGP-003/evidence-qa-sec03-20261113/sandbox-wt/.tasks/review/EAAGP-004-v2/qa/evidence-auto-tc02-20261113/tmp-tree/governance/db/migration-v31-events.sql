-- v3.1 NormalizedRunEvent (stage 1.7, additive; idempotent)

CREATE TABLE IF NOT EXISTS normalized_run_event (
  event_id           TEXT PRIMARY KEY,       -- evt-...
  event_type         TEXT NOT NULL,
  schema_version     TEXT NOT NULL DEFAULT '1.0',
  tenant_id          TEXT NOT NULL DEFAULT 'default',
  node_id            TEXT,
  runtime_instance_id TEXT,
  task_run_id        TEXT,
  session_id         TEXT,
  package_release_id TEXT,
  asset_snapshot_id  TEXT,
  build_digest       TEXT,
  policy_decision    JSONB,
  approval_id        TEXT,
  duration_ms        INTEGER,
  usage              JSONB DEFAULT '{}',
  result_ref         TEXT,
  raw_event_type     TEXT,
  adapter_version    TEXT,
  occurred_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  trace_id           TEXT
);
CREATE INDEX IF NOT EXISTS idx_nre_task ON normalized_run_event(task_run_id, occurred_at);
