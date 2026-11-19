-- v3.1 offline authorization lease (stage 2.1, additive; idempotent)

CREATE TABLE IF NOT EXISTS policy_lease (
  id                  TEXT PRIMARY KEY,
  tenant_id           TEXT NOT NULL DEFAULT 'default',
  node_id             TEXT,
  runtime_instance_id TEXT,
  role                TEXT,
  action              TEXT,
  data_scope          JSONB DEFAULT '{}',
  issued_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at          TIMESTAMPTZ NOT NULL,
  revoked             BOOLEAN NOT NULL DEFAULT false,
  signature           TEXT
);
