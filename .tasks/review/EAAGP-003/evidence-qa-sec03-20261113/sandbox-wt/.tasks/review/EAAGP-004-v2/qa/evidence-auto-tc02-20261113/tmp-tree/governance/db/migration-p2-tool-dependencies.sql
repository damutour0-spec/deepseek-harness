-- P2 Tool Studio: dependency management table
-- Idempotent; safe to re-run.

CREATE TABLE IF NOT EXISTS tool_dependencies (
  id                TEXT PRIMARY KEY,
  draft_id          TEXT NOT NULL,
  asset_id          TEXT NOT NULL,
  version_id        TEXT NOT NULL,
  relation_type     TEXT NOT NULL DEFAULT 'hard',
  created_by        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(draft_id, asset_id, version_id)
);
CREATE INDEX IF NOT EXISTS idx_tool_dependencies_draft
  ON tool_dependencies(draft_id, created_at DESC);
