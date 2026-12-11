-- D1: RuntimeAssignment is the authoritative release/scheduling unit.
-- RuntimeInstance keeps runtime health and legacy default Release; TaskRun freezes Assignment-derived facts.

ALTER TABLE runtime_assignments ADD COLUMN IF NOT EXISTS observed_accept_new_tasks BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE runtime_assignments ADD COLUMN IF NOT EXISTS last_heartbeat TIMESTAMPTZ;
ALTER TABLE runtime_assignments ADD COLUMN IF NOT EXISTS last_error TEXT;

ALTER TABLE task_run ADD COLUMN IF NOT EXISTS assignment_id TEXT REFERENCES runtime_assignments(id);
ALTER TABLE task_run ADD COLUMN IF NOT EXISTS artifact_id TEXT REFERENCES build_artifact(id);
ALTER TABLE task_run ADD COLUMN IF NOT EXISTS runtime_type TEXT;
ALTER TABLE task_run ADD COLUMN IF NOT EXISTS runtime_version TEXT;
ALTER TABLE task_run ADD COLUMN IF NOT EXISTS context_snapshot_id TEXT REFERENCES context_snapshots(id);

CREATE INDEX IF NOT EXISTS idx_runtime_assignments_instance_state
  ON runtime_assignments(runtime_instance_id, state);
CREATE INDEX IF NOT EXISTS idx_task_run_assignment_dispatch
  ON task_run(assignment_id, status);
