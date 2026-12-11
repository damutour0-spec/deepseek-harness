ALTER TABLE runtime_instance ADD COLUMN IF NOT EXISTS context_public_key TEXT;
ALTER TABLE runtime_instance ADD COLUMN IF NOT EXISTS context_key_id TEXT;
ALTER TABLE task_run ADD COLUMN IF NOT EXISTS context_delivery_required BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS task_context_deliveries (
  task_run_id TEXT PRIMARY KEY REFERENCES task_run(id) ON DELETE CASCADE,
  assignment_id TEXT NOT NULL REFERENCES runtime_assignments(id),
  context_snapshot_id TEXT NOT NULL REFERENCES context_snapshots(id),
  runtime_context_hash TEXT NOT NULL,
  key_id TEXT NOT NULL,
  envelope JSONB,
  expires_at TIMESTAMPTZ NOT NULL,
  lease_id TEXT,
  lease_expires_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  acknowledged_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_task_context_delivery_lease ON task_context_deliveries(lease_id);
