-- v3.1 node mTLS (stage 5): enrollment token + certificate fingerprint (idempotent)

CREATE TABLE IF NOT EXISTS enrollment_tokens (
  token      TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL DEFAULT 'default',
  node_id    TEXT,
  used       BOOLEAN NOT NULL DEFAULT false,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE node ADD COLUMN IF NOT EXISTS certificate_fingerprint TEXT;
ALTER TABLE node ADD COLUMN IF NOT EXISTS enrollment_status TEXT NOT NULL DEFAULT 'pending';
