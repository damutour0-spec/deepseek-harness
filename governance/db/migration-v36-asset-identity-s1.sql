-- EAAGP-001 S1 (asset identity / catalog / share / audit) expand migration.
-- Additive only: new columns, new tables, indexes. No destructive change and no
-- rewrite of frozen asset versions. Re-running this file is safe (IF NOT EXISTS +
-- guarded backfill), which the full-migration replay test relies on.
--
-- Design: .tasks/review/EAAGP-001/implementation-slices.md S1 + architecture-design-package.md 6.2.
-- P0-1: this migration only backs the /api/v1/assets* family plus
-- /api/v1/asset-shares and /api/v1/asset-audit-events; the legacy unprefixed
-- /assets family keeps its own tables and is handled by the deprecate card.

-- 1. Catalog identity columns (expand).
ALTER TABLE asset_definition ADD COLUMN IF NOT EXISTS canonical_kind TEXT;
ALTER TABLE asset_definition ADD COLUMN IF NOT EXISTS revision INTEGER NOT NULL DEFAULT 1;

-- Historical kind values are normalised in place; anomalies stay visible through
-- the original kind column (no silent data deletion).
UPDATE asset_definition
   SET canonical_kind = regexp_replace(lower(trim(kind)), '[^a-z0-9_-]+', '-', 'g')
 WHERE canonical_kind IS NULL OR canonical_kind = '';

CREATE INDEX IF NOT EXISTS idx_asset_definition_tenant_kind ON asset_definition(tenant_id, canonical_kind);
CREATE INDEX IF NOT EXISTS idx_asset_definition_tenant_owner ON asset_definition(tenant_id, owner);
CREATE INDEX IF NOT EXISTS idx_asset_definition_tenant_status ON asset_definition(tenant_id, status);

-- 2. ShareGrant (design 4.9 / H-SEC-02): read-only actions, <= 90 days, logical revoke.
CREATE TABLE IF NOT EXISTS share_grant (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  version_id        TEXT NOT NULL REFERENCES asset_version(id),
  asset_id          TEXT NOT NULL REFERENCES asset_definition(id),
  owner_tenant_id   TEXT NOT NULL,
  grantee_tenant_id TEXT,
  grantee_subject_id TEXT,
  actions           JSONB NOT NULL,
  expires_at        TIMESTAMPTZ NOT NULL,
  revoked_at        TIMESTAMPTZ,
  revoked_by        TEXT,
  revocation_reason TEXT,
  revision          INTEGER NOT NULL DEFAULT 1,
  created_by        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT share_grant_grantee_check
    CHECK (grantee_tenant_id IS NOT NULL OR grantee_subject_id IS NOT NULL),
  CONSTRAINT share_grant_actions_check
    CHECK (jsonb_typeof(actions) = 'array' AND jsonb_array_length(actions) > 0)
);
CREATE INDEX IF NOT EXISTS idx_share_grant_version ON share_grant(version_id);
CREATE INDEX IF NOT EXISTS idx_share_grant_grantee_asset ON share_grant(grantee_tenant_id, asset_id);
CREATE INDEX IF NOT EXISTS idx_share_grant_owner ON share_grant(owner_tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_share_grant_active ON share_grant(asset_id) WHERE revoked_at IS NULL;

-- 3. AssetAuditEvent: 26 required fields mirroring EAAGP-003 $defs.auditEvent.
-- 003 stays the single authority for the shape; 001 only persists/reads it.
CREATE TABLE IF NOT EXISTS asset_audit_event (
  event_id          TEXT PRIMARY KEY,
  schema_version    TEXT NOT NULL DEFAULT 'audit-event-v1',
  chain_id          TEXT NOT NULL,
  sequence          INTEGER NOT NULL,
  tenant_id         TEXT NOT NULL,
  occurred_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_type        TEXT NOT NULL,
  actor_id          TEXT NOT NULL,
  action            TEXT NOT NULL,
  resource_type     TEXT NOT NULL,
  resource_id       TEXT NOT NULL,
  outcome           TEXT NOT NULL,
  safe_reason_code  TEXT NOT NULL,
  request_id        TEXT NOT NULL,
  trace_id          TEXT NOT NULL,
  decision_id       TEXT NOT NULL,
  policy_version    TEXT NOT NULL,
  policy_digest     TEXT NOT NULL,
  payload_hash      TEXT NOT NULL,
  execution_id      TEXT,
  classification    TEXT NOT NULL DEFAULT 'internal',
  prev_event_hash   TEXT NOT NULL,
  event_hash        TEXT NOT NULL,
  checkpoint_id     TEXT,
  corrects_event_id TEXT,
  CONSTRAINT asset_audit_event_chain_sequence_key UNIQUE (chain_id, sequence),
  CONSTRAINT asset_audit_event_outcome_check
    CHECK (outcome IN ('PERMIT','DENY','ACCEPTED','SUCCEEDED','FAILED','UNKNOWN')),
  CONSTRAINT asset_audit_event_actor_check
    CHECK (actor_type IN ('human','node','service','runtime','org-position','dsh-resource')),
  CONSTRAINT asset_audit_event_classification_check
    CHECK (classification IN ('public','internal','confidential','restricted'))
);
CREATE INDEX IF NOT EXISTS idx_asset_audit_event_tenant_time ON asset_audit_event(tenant_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_asset_audit_event_resource ON asset_audit_event(resource_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_asset_audit_event_action ON asset_audit_event(action, occurred_at DESC);
