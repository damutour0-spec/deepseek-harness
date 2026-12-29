-- PR-B Phase 1 (IM / WebSDK / /pad) expand-only schema migration (v83).
-- Owner ref: Owner-2026-12-29T20:49CST-DA-item289-PR-A-PR-B-Stage3-Phase1-Unlock
-- G-S2 ref:  AC-PR-B-IM-WEBSDK-PAD-STAGE2-G-S2-PASS-WO-20261229-b9027f38
--
-- Scope (strictly expand-only, no modifications to v72-v82 or existing approval/audit tables):
--   1. oauth_login_state.redirect_path (B-03 single-use internal redirect binding)
--   2. user_external_identities (IM provider user mapping: dingtalk / feishu / wecom)
--   3. im_delivery_log & im_link_revocation (idempotent IM delivery log & deep-link jti revocation)
--   4. embed_exchange_ticket & embed_session (WebSDK B2B one-time ticket & read-only embed session)
--   5. pad_station, pad_session, pad_qr_consumption, pad_query_replay_cache (/pad station binding, session, QR replay, 30s read-only replay cache)

ALTER TABLE oauth_login_state ADD COLUMN IF NOT EXISTS redirect_path TEXT;

CREATE TABLE IF NOT EXISTS user_external_identities (
  provider          TEXT NOT NULL,
  external_user_id  TEXT NOT NULL,
  tenant_id         TEXT NOT NULL,
  user_id           TEXT NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, external_user_id, tenant_id)
);

ALTER TABLE user_external_identities DROP CONSTRAINT IF EXISTS user_external_identities_provider_chk;
ALTER TABLE user_external_identities ADD CONSTRAINT user_external_identities_provider_chk
  CHECK (provider IN ('dingtalk', 'feishu', 'wecom')) NOT VALID;
ALTER TABLE user_external_identities VALIDATE CONSTRAINT user_external_identities_provider_chk;

CREATE INDEX IF NOT EXISTS idx_user_external_identities_user
  ON user_external_identities (user_id, tenant_id, provider);

CREATE TABLE IF NOT EXISTS im_delivery_log (
  delivery_key        TEXT NOT NULL,
  provider            TEXT NOT NULL,
  tenant_id           TEXT NOT NULL,
  approval_id         TEXT NOT NULL,
  link_jti            TEXT NOT NULL,
  status              TEXT NOT NULL,
  error_code          TEXT,
  provider_message_id TEXT,
  retry_count         INTEGER NOT NULL DEFAULT 0,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (delivery_key, provider)
);

ALTER TABLE im_delivery_log DROP CONSTRAINT IF EXISTS im_delivery_log_provider_chk;
ALTER TABLE im_delivery_log ADD CONSTRAINT im_delivery_log_provider_chk
  CHECK (provider IN ('dingtalk', 'feishu', 'wecom')) NOT VALID;
ALTER TABLE im_delivery_log VALIDATE CONSTRAINT im_delivery_log_provider_chk;

ALTER TABLE im_delivery_log DROP CONSTRAINT IF EXISTS im_delivery_log_status_chk;
ALTER TABLE im_delivery_log ADD CONSTRAINT im_delivery_log_status_chk
  CHECK (status IN ('SENT', 'FAILED', 'DEAD_LETTER', 'REJECTED_UNSAFE')) NOT VALID;
ALTER TABLE im_delivery_log VALIDATE CONSTRAINT im_delivery_log_status_chk;

CREATE INDEX IF NOT EXISTS idx_im_delivery_log_approval
  ON im_delivery_log (tenant_id, approval_id, created_at DESC);

CREATE TABLE IF NOT EXISTS im_link_revocation (
  jti         TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  revoked_by  TEXT NOT NULL,
  reason      TEXT NOT NULL DEFAULT 'REVOKED',
  revoked_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_im_link_revocation_tenant
  ON im_link_revocation (tenant_id, revoked_at DESC);

CREATE TABLE IF NOT EXISTS embed_exchange_ticket (
  ticket_hash       TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  user_id           TEXT NOT NULL,
  host_origin       TEXT NOT NULL,
  issued_by_service TEXT NOT NULL,
  expires_at        TIMESTAMPTZ NOT NULL,
  consumed_at       TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_embed_exchange_ticket_expiry
  ON embed_exchange_ticket (expires_at);

CREATE TABLE IF NOT EXISTS embed_session (
  session_id   TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL,
  tenant_id    TEXT NOT NULL,
  host_origin  TEXT NOT NULL,
  issued_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL,
  revoked_at   TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_embed_session_user
  ON embed_session (user_id, tenant_id, expires_at DESC);

CREATE TABLE IF NOT EXISTS pad_station (
  tenant_id   TEXT NOT NULL,
  station_id  TEXT NOT NULL,
  name        TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'active',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, station_id)
);

ALTER TABLE pad_station DROP CONSTRAINT IF EXISTS pad_station_status_chk;
ALTER TABLE pad_station ADD CONSTRAINT pad_station_status_chk
  CHECK (status IN ('active', 'inactive')) NOT VALID;
ALTER TABLE pad_station VALIDATE CONSTRAINT pad_station_status_chk;

CREATE TABLE IF NOT EXISTS pad_session (
  session_id     TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL,
  tenant_id      TEXT NOT NULL,
  station_id     TEXT NOT NULL,
  issued_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at     TIMESTAMPTZ NOT NULL,
  revoked_at     TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_pad_session_user
  ON pad_session (user_id, tenant_id, station_id, expires_at DESC);

CREATE TABLE IF NOT EXISTS pad_qr_consumption (
  jti          TEXT PRIMARY KEY,
  tenant_id    TEXT NOT NULL,
  station_id   TEXT NOT NULL,
  consumed_by  TEXT NOT NULL,
  consumed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pad_qr_consumption_expiry
  ON pad_qr_consumption (expires_at);

CREATE TABLE IF NOT EXISTS pad_query_replay_cache (
  tenant_id        TEXT NOT NULL,
  user_id          TEXT NOT NULL,
  station_id       TEXT NOT NULL,
  idempotency_key  TEXT NOT NULL,
  request_hash     TEXT NOT NULL,
  response_json    JSONB NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at       TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (tenant_id, user_id, station_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_pad_query_replay_cache_expiry
  ON pad_query_replay_cache (expires_at);

-- P1-4：对齐 v72/v75 最小权限与审计只追加收口（角色 eaagp_app 由 migrations.mjs ensureEaagpAppRole 确保，
-- 本文件无 DO 块、无函数体、可幂等重放，不改写 v72-v82 既有迁移）：
--   1. im_link_revocation 为深链撤销不可变审计事实：仅允许 SELECT/INSERT，收回 UPDATE/DELETE/TRUNCATE；
--   2. pad_qr_consumption 为一次性消费台账（保留期后需 sweep 清理）：仅允许 SELECT/INSERT/DELETE，收回 UPDATE/TRUNCATE；
--   3. 其余运行状态表收回 TRUNCATE，保留运行所需读写权限。
GRANT SELECT, INSERT ON TABLE im_link_revocation TO eaagp_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE im_link_revocation FROM eaagp_app;

GRANT SELECT, INSERT, DELETE ON TABLE pad_qr_consumption TO eaagp_app;
REVOKE UPDATE, TRUNCATE ON TABLE pad_qr_consumption FROM eaagp_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE user_external_identities TO eaagp_app;
REVOKE TRUNCATE ON TABLE user_external_identities FROM eaagp_app;

GRANT SELECT, INSERT, UPDATE ON TABLE im_delivery_log TO eaagp_app;
REVOKE DELETE, TRUNCATE ON TABLE im_delivery_log FROM eaagp_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE embed_exchange_ticket TO eaagp_app;
REVOKE TRUNCATE ON TABLE embed_exchange_ticket FROM eaagp_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE embed_session TO eaagp_app;
REVOKE TRUNCATE ON TABLE embed_session FROM eaagp_app;

GRANT SELECT, INSERT, UPDATE ON TABLE pad_station TO eaagp_app;
REVOKE DELETE, TRUNCATE ON TABLE pad_station FROM eaagp_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE pad_session TO eaagp_app;
REVOKE TRUNCATE ON TABLE pad_session FROM eaagp_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE pad_query_replay_cache TO eaagp_app;
REVOKE TRUNCATE ON TABLE pad_query_replay_cache FROM eaagp_app;
