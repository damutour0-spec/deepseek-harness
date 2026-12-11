-- TC-SEC-02：资源吊销双人复核、安全事件号与 R-05 202 REQUESTED。
-- 一期专用 sec_resource_revocation（S-C：不新增第 5 类 approvals kind；二期并入 approvals）。
-- 所有对象按 tenant 隔离；事件号唯一键 (tenant_id, id)。

CREATE TABLE IF NOT EXISTS sec_security_incident_seq (
  tenant_id  TEXT NOT NULL,
  day        TEXT NOT NULL,
  next_no    INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, day)
);

CREATE TABLE IF NOT EXISTS sec_security_incident (
  id                    TEXT NOT NULL,
  tenant_id             TEXT NOT NULL,
  mode                  TEXT NOT NULL DEFAULT 'STANDARD',
  reason                TEXT,
  external_incident_ref TEXT,
  created_by            TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT sec_security_incident_mode CHECK (mode IN ('STANDARD', 'BREAK_GLASS'))
);

CREATE TABLE IF NOT EXISTS sec_resource_revocation (
  id                    TEXT PRIMARY KEY,
  tenant_id             TEXT NOT NULL,
  resource_id           TEXT NOT NULL,
  expected_revision     INTEGER,
  reason                TEXT NOT NULL,
  reason_note           TEXT,
  security_incident_id  TEXT NOT NULL,
  external_incident_ref TEXT,
  status                TEXT NOT NULL DEFAULT 'REQUESTED',
  payload_hash          TEXT NOT NULL,
  impact                JSONB NOT NULL DEFAULT '{}'::jsonb,
  requested_by          TEXT NOT NULL,
  requested_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at            TIMESTAMPTZ NOT NULL,
  approved_by           TEXT,
  approved_at           TIMESTAMPTZ,
  rejected_by           TEXT,
  rejected_at           TIMESTAMPTZ,
  break_glass_by        TEXT,
  break_glass_at        TIMESTAMPTZ,
  post_review_deadline  TIMESTAMPTZ,
  post_review_status    TEXT,
  post_review_by        TEXT,
  post_review_at        TIMESTAMPTZ,
  cascade               JSONB,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT sec_resource_revocation_status CHECK (status IN (
    'REQUESTED', 'APPROVED', 'REVOKED', 'REJECTED', 'EXPIRED', 'CANCELLED',
    'BREAK_GLASS_EXECUTED', 'POST_REVIEWED'
  )),
  CONSTRAINT sec_resource_revocation_sod CHECK (approved_by IS NULL OR approved_by <> requested_by),
  CONSTRAINT sec_resource_revocation_post_review_sod CHECK (
    post_review_by IS NULL OR break_glass_by IS NULL OR post_review_by <> break_glass_by
  )
);

CREATE INDEX IF NOT EXISTS idx_sec_resource_revocation_tenant_status
  ON sec_resource_revocation(tenant_id, status, requested_at DESC);

CREATE INDEX IF NOT EXISTS idx_sec_resource_revocation_incident
  ON sec_resource_revocation(tenant_id, security_incident_id);

CREATE TABLE IF NOT EXISTS sec_resource_revocation_decision (
  id             TEXT PRIMARY KEY,
  tenant_id      TEXT NOT NULL,
  revocation_id  TEXT NOT NULL REFERENCES sec_resource_revocation(id),
  principal_id   TEXT NOT NULL,
  decision       TEXT NOT NULL,
  reason         TEXT,
  decided_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT sec_resource_revocation_decision_kind CHECK (decision IN ('APPROVE', 'REJECT', 'POST_REVIEW')),
  UNIQUE (revocation_id, principal_id, decision)
);
