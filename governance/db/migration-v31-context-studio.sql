CREATE TABLE IF NOT EXISTS context_provider_definitions (
  id                  TEXT PRIMARY KEY,
  schema_version      TEXT NOT NULL,
  source_kind         TEXT NOT NULL CHECK (source_kind IN ('request-facts','knowledge-snapshot')),
  supported_scopes    JSONB NOT NULL DEFAULT '[]',
  freshness_seconds   INTEGER NOT NULL CHECK (freshness_seconds > 0 AND freshness_seconds <= 86400),
  auth_requirements   JSONB NOT NULL DEFAULT '{}',
  config              JSONB NOT NULL DEFAULT '{}',
  status              TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  created_by          TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS context_preview_runs (
  id                      TEXT PRIMARY KEY,
  principal               JSONB NOT NULL DEFAULT '{}',
  stable_asset_versions   JSONB NOT NULL DEFAULT '[]',
  work_context_refs       JSONB NOT NULL DEFAULT '[]',
  provider_ids            JSONB NOT NULL DEFAULT '[]',
  manifest                JSONB NOT NULL DEFAULT '[]',
  context_hash            TEXT NOT NULL,
  status                  TEXT NOT NULL CHECK (status IN ('passed','failed')),
  token_budget            INTEGER NOT NULL,
  estimated_tokens        INTEGER NOT NULL,
  injected_tokens         INTEGER NOT NULL,
  denied_count            INTEGER NOT NULL DEFAULT 0,
  trimmed_count           INTEGER NOT NULL DEFAULT 0,
  observed_at             TIMESTAMPTZ NOT NULL,
  expires_at              TIMESTAMPTZ,
  created_by              TEXT,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_context_preview_runs_created ON context_preview_runs(created_at DESC);
