-- Specialized authoring studios: deterministic validation, persisted reviews and fixed evidence.
CREATE TABLE IF NOT EXISTS studio_validation_runs (
  id              TEXT PRIMARY KEY,
  draft_id        TEXT NOT NULL REFERENCES asset_drafts(id),
  draft_revision  INTEGER NOT NULL,
  studio_kind     TEXT NOT NULL,
  content_digest  TEXT NOT NULL,
  validator_version TEXT NOT NULL,
  status          TEXT NOT NULL,
  checks          JSONB NOT NULL DEFAULT '[]',
  created_by      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_studio_validation_draft ON studio_validation_runs(draft_id, draft_revision, created_at DESC);

CREATE TABLE IF NOT EXISTS studio_test_runs (
  id              TEXT PRIMARY KEY,
  draft_id        TEXT NOT NULL REFERENCES asset_drafts(id),
  draft_revision  INTEGER NOT NULL,
  test_kind       TEXT NOT NULL,
  dataset_version TEXT NOT NULL,
  status          TEXT NOT NULL,
  input           JSONB NOT NULL DEFAULT '{}',
  output          JSONB NOT NULL DEFAULT '{}',
  checks          JSONB NOT NULL DEFAULT '[]',
  created_by      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_studio_test_draft ON studio_test_runs(draft_id, draft_revision, created_at DESC);

CREATE TABLE IF NOT EXISTS studio_review_decisions (
  id              TEXT PRIMARY KEY,
  draft_id        TEXT NOT NULL REFERENCES asset_drafts(id),
  review_key      TEXT NOT NULL,
  decision        TEXT NOT NULL,
  decided_by      TEXT,
  decided_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(draft_id, review_key)
);

CREATE TABLE IF NOT EXISTS knowledge_documents (
  id                TEXT PRIMARY KEY,
  draft_id          TEXT NOT NULL REFERENCES asset_drafts(id),
  title             TEXT NOT NULL,
  source_uri        TEXT NOT NULL,
  source_generation TEXT NOT NULL,
  content           TEXT NOT NULL,
  content_digest    TEXT NOT NULL,
  metadata          JSONB NOT NULL DEFAULT '{}',
  acl               JSONB NOT NULL DEFAULT '{}',
  created_by        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_knowledge_documents_draft ON knowledge_documents(draft_id, created_at);

CREATE TABLE IF NOT EXISTS knowledge_studio_snapshots (
  id                TEXT PRIMARY KEY,
  draft_id          TEXT NOT NULL REFERENCES asset_drafts(id),
  draft_revision    INTEGER NOT NULL,
  source_generation TEXT NOT NULL,
  content_digest    TEXT NOT NULL,
  documents         JSONB NOT NULL DEFAULT '[]',
  status            TEXT NOT NULL DEFAULT 'candidate',
  created_by        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_knowledge_studio_snapshots_draft ON knowledge_studio_snapshots(draft_id, created_at DESC);

CREATE TABLE IF NOT EXISTS knowledge_search_runs (
  id              TEXT PRIMARY KEY,
  snapshot_id     TEXT NOT NULL REFERENCES knowledge_studio_snapshots(id),
  query_text      TEXT NOT NULL,
  principal       JSONB NOT NULL DEFAULT '{}',
  result_count    INTEGER NOT NULL,
  denied_count    INTEGER NOT NULL,
  results         JSONB NOT NULL DEFAULT '[]',
  created_by      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS modeling_sessions (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  source            JSONB NOT NULL DEFAULT '{}',
  facts             JSONB NOT NULL DEFAULT '{}',
  fact_snapshot_id  TEXT NOT NULL,
  fact_digest       TEXT NOT NULL,
  parser_version    TEXT NOT NULL,
  artifacts         JSONB NOT NULL DEFAULT '{}',
  candidates        JSONB NOT NULL DEFAULT '[]',
  validation        JSONB NOT NULL DEFAULT '{}',
  materialized      JSONB NOT NULL DEFAULT '[]',
  revision          INTEGER NOT NULL DEFAULT 1,
  created_by        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
