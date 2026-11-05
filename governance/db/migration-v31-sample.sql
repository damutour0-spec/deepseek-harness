-- v3.1 eval sample (stage 2.4: failure events -> candidate samples -> eval cases; idempotent)

CREATE TABLE IF NOT EXISTS eval_sample (
  id                  TEXT PRIMARY KEY,       -- sample.<event_id>
  source_event_id     TEXT,
  task_run_id         TEXT,
  runtime_instance_id TEXT,
  scenario            TEXT,
  golden_input        JSONB DEFAULT '{}',
  golden_expect       JSONB DEFAULT '{}',
  level               TEXT NOT NULL DEFAULT 'L1',
  status              TEXT NOT NULL DEFAULT 'candidate',  -- candidate/promoted/rejected
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
