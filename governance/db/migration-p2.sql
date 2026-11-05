-- P2 new tables (knowledge / usage / connector / approval / data gateway)
-- NOTE: schema.sql is mounted at /docker-entrypoint-initdb.d and runs only on FIRST
-- volume init; an existing pgdata volume does not re-run it, so these tables need
-- a manual migration (idempotent, safe to re-run).
CREATE TABLE IF NOT EXISTS knowledge (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE,
  title      TEXT NOT NULL,
  category   TEXT,
  content    TEXT NOT NULL,
  version    TEXT NOT NULL DEFAULT '1.0.0',
  status     TEXT NOT NULL DEFAULT 'active',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS usage_log (
  id            BIGSERIAL PRIMARY KEY,
  who           TEXT NOT NULL,
  post          TEXT,
  model         TEXT,
  input_tokens  INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cost          NUMERIC(12,4) NOT NULL DEFAULT 0,
  when_ts       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_usage_who ON usage_log(who, when_ts);

CREATE TABLE IF NOT EXISTS connector (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE,
  type       TEXT NOT NULL DEFAULT 'mcp',
  endpoint   TEXT,
  status     TEXT NOT NULL DEFAULT 'unknown',
  last_seen  TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS approval (
  id         BIGSERIAL PRIMARY KEY,
  requester  TEXT NOT NULL,
  tool       TEXT NOT NULL,
  reason     TEXT,
  status     TEXT NOT NULL DEFAULT 'pending',
  decided_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_approval_status ON approval(status, created_at);

CREATE TABLE IF NOT EXISTS gateway_rule (
  id         TEXT PRIMARY KEY,
  resource   TEXT NOT NULL UNIQUE,
  mask_fields TEXT[] NOT NULL DEFAULT '{}',
  rate_limit INTEGER NOT NULL DEFAULT 60,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
