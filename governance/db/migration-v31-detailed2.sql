-- v3.1 detailed design data model (batch 2: eval/release/policy/knowledge/tenant, idempotent)

-- tenant
CREATE TABLE IF NOT EXISTS tenants (
  id         TEXT PRIMARY KEY,
  code       TEXT NOT NULL UNIQUE,
  name       TEXT,
  status     TEXT NOT NULL DEFAULT 'active',
  policy     JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- evaluation run (bound to artifact + digest + dataset + gate)
CREATE TABLE IF NOT EXISTS evaluation_runs (
  id                   TEXT PRIMARY KEY,
  tenant_id            TEXT NOT NULL DEFAULT 'default',
  artifact_id          TEXT NOT NULL,
  content_digest       TEXT,
  dataset_version      TEXT,
  gate_version         TEXT,
  baseline_artifact_id TEXT,
  status               TEXT NOT NULL DEFAULT 'pending',
  result_uri           TEXT,
  started_at           TIMESTAMPTZ,
  finished_at          TIMESTAMPTZ
);

-- gate decision (hard security gate cannot be overridden by total score)
CREATE TABLE IF NOT EXISTS gate_decisions (
  id                TEXT PRIMARY KEY,
  evaluation_run_id TEXT NOT NULL REFERENCES evaluation_runs(id),
  decision          TEXT NOT NULL,
  reasons           JSONB DEFAULT '{}',
  metrics_uri       TEXT,
  decided_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- release target (canary batch converge)
CREATE TABLE IF NOT EXISTS release_targets (
  id                  TEXT PRIMARY KEY,
  package_release_id  TEXT NOT NULL REFERENCES package_release(id),
  runtime_instance_id TEXT NOT NULL,
  batch_no            INTEGER NOT NULL DEFAULT 1,
  desired_action      TEXT,
  observed_status     TEXT,
  last_error          TEXT,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (package_release_id, runtime_instance_id)
);

-- role package assets (many-to-many)
CREATE TABLE IF NOT EXISTS role_package_assets (
  role_package_id  TEXT NOT NULL REFERENCES role_package(id),
  asset_version_id TEXT NOT NULL REFERENCES asset_version(id),
  usage_type       TEXT,
  resolved_config  JSONB DEFAULT '{}',
  PRIMARY KEY (role_package_id, asset_version_id)
);

-- policy version (immutable content)
CREATE TABLE IF NOT EXISTS policy_versions (
  id            TEXT PRIMARY KEY,
  tenant_id     TEXT NOT NULL DEFAULT 'default',
  policy_key    TEXT NOT NULL,
  version_label TEXT NOT NULL,
  policy_uri    TEXT,
  policy_digest TEXT,
  status        TEXT NOT NULL DEFAULT 'draft'
);

-- authorization decision (allow/deny both recorded)
CREATE TABLE IF NOT EXISTS authorization_decisions (
  id             TEXT PRIMARY KEY,
  subject        TEXT,
  resource       TEXT,
  action         TEXT,
  environment    JSONB DEFAULT '{}',
  policy_version TEXT,
  decision       TEXT NOT NULL,
  reason         TEXT,
  decided_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- knowledge source (external knowledge facility mapping, no plaintext credentials)
CREATE TABLE IF NOT EXISTS knowledge_sources (
  id            TEXT PRIMARY KEY,
  tenant_id     TEXT NOT NULL DEFAULT 'default',
  provider_type TEXT,
  external_ref  TEXT,
  owner_id      TEXT,
  acl_policy_id TEXT,
  status        TEXT NOT NULL DEFAULT 'active'
);

-- knowledge snapshot (reproducible content/index snapshot)
CREATE TABLE IF NOT EXISTS knowledge_snapshots (
  id                    TEXT PRIMARY KEY,
  source_id             TEXT NOT NULL REFERENCES knowledge_sources(id),
  external_snapshot_ref TEXT,
  query_policy_version  TEXT,
  acl_version           TEXT,
  replayability         TEXT,
  digest                TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- package_release extra columns: paused_from_status + revision (optimistic lock)
ALTER TABLE package_release ADD COLUMN IF NOT EXISTS paused_from_status TEXT;
ALTER TABLE package_release ADD COLUMN IF NOT EXISTS revision INTEGER NOT NULL DEFAULT 1;
