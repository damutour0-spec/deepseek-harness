-- v3.1 production asset governance: drafts, exact dependencies, evaluations and materialization.
ALTER TABLE asset_definition ADD COLUMN IF NOT EXISTS tags JSONB NOT NULL DEFAULT '[]';
ALTER TABLE asset_definition ADD COLUMN IF NOT EXISTS source JSONB NOT NULL DEFAULT '{}';
ALTER TABLE asset_definition ADD COLUMN IF NOT EXISTS license TEXT;

ALTER TABLE asset_drafts ADD COLUMN IF NOT EXISTS content JSONB NOT NULL DEFAULT '{}';
ALTER TABLE asset_drafts ADD COLUMN IF NOT EXISTS name TEXT;

ALTER TABLE asset_version ADD COLUMN IF NOT EXISTS source JSONB NOT NULL DEFAULT '{}';
ALTER TABLE asset_version ADD COLUMN IF NOT EXISTS draft_id TEXT;
ALTER TABLE asset_version ADD COLUMN IF NOT EXISTS source_variant_id TEXT;
ALTER TABLE asset_version ADD COLUMN IF NOT EXISTS source_variant_revision INTEGER;
ALTER TABLE variant ADD COLUMN IF NOT EXISTS revision INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS asset_evaluation_runs (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL DEFAULT 'default',
  asset_version_id  TEXT NOT NULL REFERENCES asset_version(id),
  content_digest    TEXT NOT NULL,
  dataset_version   TEXT NOT NULL,
  gate_version      TEXT NOT NULL,
  status            TEXT NOT NULL,
  checks            JSONB NOT NULL DEFAULT '[]',
  created_by        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at       TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_asset_eval_version ON asset_evaluation_runs(asset_version_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_asset_dependencies_source ON asset_dependencies(source_version_id);
CREATE INDEX IF NOT EXISTS idx_asset_dependencies_target ON asset_dependencies(target_version_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_asset_dependencies_unique ON asset_dependencies(source_version_id, target_version_id, relation_type, COALESCE(source_path, ''));

ALTER TABLE evaluation_runs ADD COLUMN IF NOT EXISTS checks JSONB NOT NULL DEFAULT '[]';
ALTER TABLE evaluation_runs ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now();
