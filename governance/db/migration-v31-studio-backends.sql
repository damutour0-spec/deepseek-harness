-- v3.1 studio backends: connector metadata/health/proposals, schema import,
-- tool bindings/fixtures, skill scenarios/regression/mutex,
-- knowledge chunks/parser-config/acl-rules.
-- Idempotent; safe to re-run.

-- ==================== pgvector extension (optional) ====================
-- Try to install pgvector for semantic search; silently skip if unavailable.
-- Note: This uses CREATE EXTENSION IF NOT EXISTS which is safe to run multiple times.
-- If pgvector is not installed at the system level, this will fail silently in
-- applications that catch the error. For testing without pgvector, the embedding
-- column uses TEXT type as a fallback (defined below in knowledge_document_chunks).

-- ==================== Connector Studio ====================

ALTER TABLE connector ADD COLUMN IF NOT EXISTS database_config JSONB NOT NULL DEFAULT '{}';
ALTER TABLE connector ADD COLUMN IF NOT EXISTS auth_type TEXT NOT NULL DEFAULT 'none';
ALTER TABLE connector ADD COLUMN IF NOT EXISTS secret_ref TEXT;
ALTER TABLE connector ADD COLUMN IF NOT EXISTS last_sync_at TIMESTAMPTZ;
ALTER TABLE connector ADD COLUMN IF NOT EXISTS sync_status TEXT NOT NULL DEFAULT 'never';
ALTER TABLE connector ADD COLUMN IF NOT EXISTS draft_id TEXT;
ALTER TABLE connector ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'default';
ALTER TABLE connector ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE connector ADD COLUMN IF NOT EXISTS connector_version TEXT NOT NULL DEFAULT '0.0.0';
ALTER TABLE connector ADD COLUMN IF NOT EXISTS config JSONB NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS connector_metadata_snapshots (
  id                TEXT PRIMARY KEY,
  connector_id      TEXT NOT NULL REFERENCES connector(id),
  connector_version_id TEXT,
  snapshot_version  INTEGER NOT NULL DEFAULT 1,
  tables            JSONB NOT NULL DEFAULT '[]',
  table_count       INTEGER NOT NULL DEFAULT 0,
  column_count      INTEGER NOT NULL DEFAULT 0,
  content_digest    TEXT NOT NULL,
  captured_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by        TEXT
);
CREATE INDEX IF NOT EXISTS idx_connector_metadata_snapshots_conn
  ON connector_metadata_snapshots(connector_id, captured_at DESC);

CREATE TABLE IF NOT EXISTS connector_health_snapshots (
  id                TEXT PRIMARY KEY,
  connector_id      TEXT NOT NULL REFERENCES connector(id),
  status            TEXT NOT NULL DEFAULT 'unknown',
  latency_ms        INTEGER,
  error             TEXT,
  details           JSONB NOT NULL DEFAULT '{}',
  checked_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_connector_health_snapshots_conn
  ON connector_health_snapshots(connector_id, checked_at DESC);

CREATE TABLE IF NOT EXISTS connector_change_proposals (
  id                TEXT PRIMARY KEY,
  connector_id      TEXT NOT NULL REFERENCES connector(id),
  from_snapshot_id  TEXT REFERENCES connector_metadata_snapshots(id),
  to_snapshot_id    TEXT REFERENCES connector_metadata_snapshots(id),
  proposal_type     TEXT NOT NULL DEFAULT 'schema_diff',
  changes           JSONB NOT NULL DEFAULT '[]',
  status            TEXT NOT NULL DEFAULT 'pending',
  decided_by        TEXT,
  decided_at        TIMESTAMPTZ,
  reason            TEXT,
  created_by        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_connector_change_proposals_conn
  ON connector_change_proposals(connector_id, created_at DESC);

-- ==================== Schema Studio ====================

CREATE TABLE IF NOT EXISTS schema_import_runs (
  id                TEXT PRIMARY KEY,
  draft_id          TEXT NOT NULL,
  source_type       TEXT NOT NULL,
  source_ref        TEXT,
  mapping_rules     JSONB NOT NULL DEFAULT '{}',
  result            JSONB NOT NULL DEFAULT '{}',
  status            TEXT NOT NULL DEFAULT 'pending',
  created_by        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_schema_import_runs_draft
  ON schema_import_runs(draft_id, created_at DESC);

-- ==================== Tool Studio ====================

CREATE TABLE IF NOT EXISTS tool_connector_bindings (
  id                TEXT PRIMARY KEY,
  draft_id          TEXT NOT NULL,
  connector_id      TEXT NOT NULL,
  connector_version_id TEXT,
  purpose           TEXT,
  call_config       JSONB NOT NULL DEFAULT '{}',
  created_by        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(draft_id, connector_id, purpose)
);

CREATE TABLE IF NOT EXISTS tool_test_fixtures (
  id                TEXT PRIMARY KEY,
  draft_id          TEXT NOT NULL,
  name              TEXT NOT NULL,
  description       TEXT,
  fixed_input       JSONB NOT NULL DEFAULT '{}',
  expected_output   JSONB NOT NULL DEFAULT '{}',
  expected_behaviors JSONB NOT NULL DEFAULT '[]',
  forbidden_strings  TEXT[] NOT NULL DEFAULT '{}',
  created_by        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tool_test_fixtures_draft
  ON tool_test_fixtures(draft_id, created_at DESC);

-- ==================== Skill Studio ====================

CREATE TABLE IF NOT EXISTS skill_trigger_scenarios (
  id                TEXT PRIMARY KEY,
  draft_id          TEXT NOT NULL,
  name              TEXT NOT NULL,
  description       TEXT,
  keywords          TEXT[] NOT NULL DEFAULT '{}',
  priority          TEXT NOT NULL DEFAULT 'medium',
  preconditions     JSONB NOT NULL DEFAULT '[]',
  created_by        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_skill_trigger_scenarios_draft
  ON skill_trigger_scenarios(draft_id, created_at DESC);

CREATE TABLE IF NOT EXISTS skill_regression_fixtures (
  id                TEXT PRIMARY KEY,
  draft_id          TEXT NOT NULL,
  name              TEXT NOT NULL,
  description       TEXT,
  fixed_input       JSONB NOT NULL DEFAULT '{}',
  expected_output   JSONB NOT NULL DEFAULT '{}',
  forbidden_strings  TEXT[] NOT NULL DEFAULT '{}',
  quality_threshold INTEGER NOT NULL DEFAULT 80,
  created_by        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_skill_regression_fixtures_draft
  ON skill_regression_fixtures(draft_id, created_at DESC);

CREATE TABLE IF NOT EXISTS skill_mutex_rules (
  id                TEXT PRIMARY KEY,
  draft_id          TEXT NOT NULL,
  target_skill_id   TEXT NOT NULL,
  reason            TEXT,
  created_by        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(draft_id, target_skill_id)
);

-- ==================== Knowledge Studio ====================

CREATE TABLE IF NOT EXISTS knowledge_document_chunks (
  id                TEXT PRIMARY KEY,
  document_id       TEXT NOT NULL REFERENCES knowledge_documents(id),
  chunk_index       INTEGER NOT NULL,
  text              TEXT NOT NULL,
  text_digest       TEXT NOT NULL,
  token_count       INTEGER NOT NULL DEFAULT 0,
  metadata          JSONB NOT NULL DEFAULT '{}',
  -- embedding column: uses TEXT type for compatibility.
  -- When pgvector is available, application can cast to/from vector type.
  -- Store embeddings as JSON array string, e.g., "[0.1, 0.2, ...]"
  embedding         TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(document_id, chunk_index)
);
CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_document
  ON knowledge_document_chunks(document_id, chunk_index);

CREATE TABLE IF NOT EXISTS knowledge_parser_configs (
  id                TEXT PRIMARY KEY,
  draft_id          TEXT NOT NULL,
  parser_type       TEXT NOT NULL DEFAULT 'default',
  file_type         TEXT,
  config            JSONB NOT NULL DEFAULT '{}',
  chunk_strategy    JSONB NOT NULL DEFAULT '{}',
  metadata_extraction JSONB NOT NULL DEFAULT '{}',
  created_by        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Unique constraint with COALESCE requires a unique index
CREATE UNIQUE INDEX IF NOT EXISTS idx_parser_configs_unique
  ON knowledge_parser_configs(draft_id, parser_type, COALESCE(file_type, '__default__'));

CREATE TABLE IF NOT EXISTS knowledge_acl_rules (
  id                TEXT PRIMARY KEY,
  draft_id          TEXT NOT NULL,
  role              TEXT NOT NULL,
  scope             TEXT NOT NULL DEFAULT '*',
  permissions       TEXT[] NOT NULL DEFAULT '{read}',
  document_filter   JSONB,
  created_by        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(draft_id, role, scope)
);

CREATE TABLE IF NOT EXISTS knowledge_search_feedback (
  id                TEXT PRIMARY KEY,
  search_run_id     TEXT NOT NULL REFERENCES knowledge_search_runs(id),
  chunk_id          TEXT NOT NULL,
  relevance         INTEGER NOT NULL DEFAULT 0,
  comment           TEXT,
  created_by        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ==================== Ontology Studio ====================

CREATE TABLE IF NOT EXISTS ontology_term_mappings (
  id                TEXT PRIMARY KEY,
  draft_id          TEXT NOT NULL,
  source_schema_id  TEXT,
  source_field      TEXT NOT NULL,
  target_term       TEXT NOT NULL,
  relation_type     TEXT NOT NULL DEFAULT 'exactMatch',
  confidence        NUMERIC(3,2),
  evidence          JSONB NOT NULL DEFAULT '[]',
  review_status     TEXT NOT NULL DEFAULT 'pending',
  reviewed_by       TEXT,
  reviewed_at       TIMESTAMPTZ,
  created_by        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(draft_id, source_field, target_term)
);
CREATE INDEX IF NOT EXISTS idx_ontology_term_mappings_draft
  ON ontology_term_mappings(draft_id, created_at DESC);

-- ==================== AI Task Runs (shared across studios) ====================

CREATE TABLE IF NOT EXISTS ai_task_runs (
  id                TEXT PRIMARY KEY,
  studio_kind       TEXT NOT NULL,
  task_type         TEXT NOT NULL,
  draft_id          TEXT,
  input             JSONB NOT NULL DEFAULT '{}',
  output            JSONB NOT NULL DEFAULT '{}',
  model_ref         TEXT,
  token_usage       JSONB NOT NULL DEFAULT '{}',
  status            TEXT NOT NULL DEFAULT 'pending',
  error             TEXT,
  created_by        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at       TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_ai_task_runs_draft
  ON ai_task_runs(draft_id, created_at DESC);

-- Note: pgvector extension is optional. The embedding column in
-- knowledge_document_chunks uses TEXT type for maximum compatibility.
-- Applications can store embeddings as JSON array strings and perform
-- similarity search at the application layer or via pgvector when available.
