-- v3.1 detailed design data model (batch 1: core tables, idempotent)
-- Per Detailed Design sec 4.3; Schema/Ontology assets (schema_details/ontology_*) deferred to asset-type expansion (ADR 0004).

-- asset draft (mutable working object, revision optimistic lock)
CREATE TABLE IF NOT EXISTS asset_drafts (
  id             TEXT PRIMARY KEY,
  asset_id       TEXT NOT NULL REFERENCES asset_definition(id),
  base_version_id TEXT,
  content_uri    TEXT,
  revision       INTEGER NOT NULL DEFAULT 1,
  updated_by     TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- asset dependency graph (AssetVersion as nodes)
CREATE TABLE IF NOT EXISTS asset_dependencies (
  dependency_id        TEXT PRIMARY KEY,
  tenant_id            TEXT NOT NULL DEFAULT 'default',
  source_version_id    TEXT NOT NULL,
  target_version_id    TEXT NOT NULL,
  relation_type        TEXT NOT NULL,
  source_path          TEXT,
  target_uri           TEXT,
  required             BOOLEAN NOT NULL DEFAULT true,
  compatibility_policy TEXT,
  review_status        TEXT NOT NULL DEFAULT 'pending',
  dependency_digest    TEXT,
  provenance           JSONB DEFAULT '{}',
  created_by           TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- RuntimeAssignment (instance x role, desired/observed reconcile unit)
CREATE TABLE IF NOT EXISTS runtime_assignments (
  id                   TEXT PRIMARY KEY,
  runtime_instance_id  TEXT NOT NULL REFERENCES runtime_instance(id),
  role_id              TEXT NOT NULL REFERENCES role_definition(id),
  desired_release_id   TEXT,
  observed_artifact_id TEXT,
  observed_digest      TEXT,
  state                TEXT NOT NULL DEFAULT 'pending',
  accept_new_tasks     BOOLEAN NOT NULL DEFAULT false,
  quota                JSONB DEFAULT '{}',
  revision             INTEGER NOT NULL DEFAULT 1,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (runtime_instance_id, role_id)
);

-- ReleaseWorkflow (release orchestration, separated from PackageRelease)
CREATE TABLE IF NOT EXISTS release_workflows (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL DEFAULT 'default',
  role_package_id   TEXT,
  artifact_id       TEXT,
  evaluation_run_id TEXT,
  current_step      TEXT NOT NULL DEFAULT 'draft',
  failure_reason    TEXT,
  retry_count       INTEGER NOT NULL DEFAULT 0,
  revision          INTEGER NOT NULL DEFAULT 1,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- tool invocation ledger
CREATE TABLE IF NOT EXISTS tool_invocations (
  id                TEXT PRIMARY KEY,
  task_run_id       TEXT NOT NULL REFERENCES task_run(id),
  tool_version_id   TEXT,
  idempotency_key   TEXT,
  payload_hash      TEXT,
  authz_decision_id TEXT,
  approval_id       TEXT,
  status            TEXT NOT NULL DEFAULT 'pending',
  result_ref        TEXT,
  business_receipt  TEXT,
  duration_ms       INTEGER,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- context snapshot (stable/work/runtime context refs)
CREATE TABLE IF NOT EXISTS context_snapshots (
  id                     TEXT PRIMARY KEY,
  task_run_id            TEXT NOT NULL REFERENCES task_run(id),
  stable_asset_versions  JSONB DEFAULT '{}',
  work_context_refs      JSONB DEFAULT '{}',
  runtime_context_hash   TEXT,
  injection_manifest_uri TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Outbox (DB txn co-write -> Relay publishes NATS)
CREATE TABLE IF NOT EXISTS outbox_events (
  id             TEXT PRIMARY KEY,
  aggregate_type TEXT NOT NULL,
  aggregate_id   TEXT NOT NULL,
  event_type     TEXT NOT NULL,
  payload        JSONB DEFAULT '{}',
  status         TEXT NOT NULL DEFAULT 'pending',
  retry_count    INTEGER NOT NULL DEFAULT 0,
  available_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_outbox_pending ON outbox_events(status, available_at);

-- control command (whitelist + signature + expiry)
CREATE TABLE IF NOT EXISTS commands (
  command_id         TEXT PRIMARY KEY,
  tenant_id          TEXT NOT NULL DEFAULT 'default',
  target_node_id     TEXT,
  target_instance_id TEXT,
  type               TEXT NOT NULL,
  payload_hash       TEXT,
  expires_at         TIMESTAMPTZ,
  signature          TEXT,
  status             TEXT NOT NULL DEFAULT 'queued',
  revision           INTEGER NOT NULL DEFAULT 1,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- command receipt (idempotent, node reports actual state)
CREATE TABLE IF NOT EXISTS command_receipts (
  id                 TEXT PRIMARY KEY,
  command_id         TEXT NOT NULL REFERENCES commands(command_id),
  node_id            TEXT,
  status             TEXT NOT NULL DEFAULT 'received',
  observed_state_ref TEXT,
  error              JSONB,
  received_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- approval (payloadHash-bound, dual/round)
CREATE TABLE IF NOT EXISTS approvals (
  id             TEXT PRIMARY KEY,
  tenant_id      TEXT NOT NULL DEFAULT 'default',
  approval_type  TEXT NOT NULL,
  subject_ref    TEXT,
  payload_hash   TEXT,
  policy_version TEXT,
  status         TEXT NOT NULL DEFAULT 'pending',
  expires_at     TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- approval decision (approver + round, anti-duplicate)
CREATE TABLE IF NOT EXISTS approval_decisions (
  id                 TEXT PRIMARY KEY,
  approval_id        TEXT NOT NULL REFERENCES approvals(id),
  approver_id        TEXT,
  decision           TEXT NOT NULL,
  reason             TEXT,
  decided_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  decision_signature TEXT
);
