-- v3.1 runtime hardening: preserve real TaskRun input and execution result.
-- Idempotent and additive; safe to apply after migration-v31-node.sql.

ALTER TABLE task_run ADD COLUMN IF NOT EXISTS input JSONB NOT NULL DEFAULT '{}';
ALTER TABLE task_run ADD COLUMN IF NOT EXISTS result JSONB;

CREATE INDEX IF NOT EXISTS idx_task_run_dispatch
  ON task_run(runtime_instance_id, status);
