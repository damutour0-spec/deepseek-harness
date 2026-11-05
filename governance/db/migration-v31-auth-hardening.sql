-- OAuth state is single-use, short-lived and bound to the browser nonce.
CREATE TABLE IF NOT EXISTS oauth_login_state (
  state_hash TEXT PRIMARY KEY,
  browser_nonce_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_oauth_login_state_expiry ON oauth_login_state(expires_at);
