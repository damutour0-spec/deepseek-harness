-- v3.1 org sync run tracking (stage 3, additive; idempotent)

CREATE TABLE IF NOT EXISTS org_sync_run (
  id          BIGSERIAL PRIMARY KEY,
  mode        TEXT NOT NULL DEFAULT 'full',   -- full | incremental
  departments INTEGER DEFAULT 0,
  users       INTEGER DEFAULT 0,
  deactivated INTEGER DEFAULT 0,
  error       TEXT,
  started_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);
