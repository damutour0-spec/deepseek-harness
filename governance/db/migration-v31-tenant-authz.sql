-- SSO user ↔ tenant authoritative membership; query parameters are selectors only.
CREATE TABLE IF NOT EXISTS user_tenants (
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tenant_id    TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  is_default   BOOLEAN NOT NULL DEFAULT false,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, tenant_id)
);
CREATE INDEX IF NOT EXISTS idx_user_tenants_tenant ON user_tenants(tenant_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_tenants_default ON user_tenants(user_id) WHERE is_default;

INSERT INTO tenants (id,code,name) VALUES ('default','default','Default Tenant') ON CONFLICT (id) DO NOTHING;
-- Existing users retain the historical default tenant; new SSO users require explicit assignment.
INSERT INTO user_tenants (user_id,tenant_id,is_default)
SELECT id,'default',true FROM users WHERE status='active'
ON CONFLICT (user_id,tenant_id) DO NOTHING;
