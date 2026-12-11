-- DELIV S3.2/S3.3：会话（E-01）、SessionManifest（E-02）、SessionLease、Ready 证据（E-03）持久化。
-- 依据：.tasks/review/EAAGP-004-v2/architect/resource-manifest-contract.md §4/§5；
--       .tasks/review/EAAGP-004-v2/architect/ready-evidence-schema.md §2/§4/§5；
--       .tasks/review/EAAGP-004-v2/architect/contract-rework/final-round/p8-session-entry.md（F2/E-01）；
--       governance/src/delivery/*（S3.1 纯函数层）与 node-agent/session-*.mjs（S3 节点侧协议）。
--
-- 纯增量、可重跑（测试 runner 按分号切分并去掉注释，因此不使用 DO 块）；
-- 只新建 market_session* 四张表，不修改任何既有表；回滚只需 DROP 这四张表（先停会话协议）。
-- 跨域引用（market_grant / release_manifest / flt_dsh_resource）只存 ID 与摘要，不建外键：
--   DELIV 不拥有这些表，事务边界由各域自己保证。

-- 1) 会话：E-01 唯一入口的权威记录。
CREATE TABLE IF NOT EXISTS market_session (
  session_id                TEXT PRIMARY KEY,
  tenant_id                 TEXT NOT NULL,
  status                    TEXT NOT NULL DEFAULT 'SESSION_CREATING',
  principal_user_id         TEXT NOT NULL,
  org_position_id           TEXT NOT NULL,
  listing_id                TEXT,
  grant_id                  TEXT NOT NULL,
  release_id                TEXT NOT NULL,
  release_manifest_id       TEXT NOT NULL,
  release_manifest_digest   TEXT NOT NULL,
  resolved_version          JSONB NOT NULL,
  runtime_requirements      JSONB NOT NULL DEFAULT '{}'::jsonb,
  resource_id               TEXT NOT NULL,
  resource_tenant_id        TEXT NOT NULL,
  attestation_digest        TEXT NOT NULL,
  purpose                   TEXT NOT NULL,
  idempotency_key           TEXT NOT NULL,
  create_request_digest     TEXT NOT NULL,
  session_manifest_id       TEXT NOT NULL,
  manifest_digest           TEXT NOT NULL,
  lease_id                  TEXT NOT NULL,
  revocation_epoch          INTEGER NOT NULL DEFAULT 1,
  evidence_summary          JSONB,
  expires_at                TIMESTAMPTZ,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT market_session_status_chk CHECK (status IN (
    'SESSION_CREATING','MANIFEST_READY','LOADING','READY','DEGRADED_READY','LOAD_FAILED',
    'ACTIVE','TERMINATION_REQUESTED','TERMINATING','TERMINATED','OFFLINE_HALTED'
  )),
  CONSTRAINT market_session_resource_tenant_chk CHECK (resource_tenant_id = tenant_id),
  CONSTRAINT market_session_org_position_chk CHECK (org_position_id <> ''),
  CONSTRAINT market_session_revocation_epoch_chk CHECK (revocation_epoch >= 1)
);

-- E-01 幂等：同一租户同一 Idempotency-Key 只产生一条会话。
CREATE UNIQUE INDEX IF NOT EXISTS market_session_idem_uq
  ON market_session (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_market_session_tenant_status
  ON market_session (tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_market_session_resource_status
  ON market_session (tenant_id, resource_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_market_session_grant
  ON market_session (tenant_id, grant_id);

-- 2) SessionManifest：签名信封原样保存（JSONB 往返后 canonical digest 仍可复算）。
CREATE TABLE IF NOT EXISTS market_session_manifest (
  session_manifest_id       TEXT PRIMARY KEY,
  tenant_id                 TEXT NOT NULL,
  session_id                TEXT NOT NULL REFERENCES market_session(session_id),
  digest                    TEXT NOT NULL,
  schema_version            TEXT NOT NULL,
  status                    TEXT NOT NULL DEFAULT 'ACTIVE',
  manifest                  JSONB NOT NULL,
  signing_key_id            TEXT NOT NULL,
  issued_at                 TIMESTAMPTZ NOT NULL,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT market_session_manifest_status_chk CHECK (status IN ('ACTIVE','SUPERSEDED'))
);

CREATE UNIQUE INDEX IF NOT EXISTS market_session_manifest_digest_uq
  ON market_session_manifest (session_id, digest);
-- 每个会话只有一个 ACTIVE Manifest（SUPERSEDED 保留历史）。
CREATE UNIQUE INDEX IF NOT EXISTS market_session_manifest_active_uq
  ON market_session_manifest (session_id) WHERE status = 'ACTIVE';
CREATE INDEX IF NOT EXISTS idx_market_session_manifest_tenant
  ON market_session_manifest (tenant_id, session_id, created_at DESC);

-- 3) SessionLease：ISSUED → ACTIVE（仅 Ready 通过）；sequence 单调；nonce 单次。
CREATE TABLE IF NOT EXISTS market_lease (
  lease_id                  TEXT PRIMARY KEY,
  tenant_id                 TEXT NOT NULL,
  session_id                TEXT NOT NULL REFERENCES market_session(session_id),
  session_manifest_digest   TEXT NOT NULL,
  resource_id               TEXT NOT NULL,
  sequence                  INTEGER NOT NULL,
  nonce                     TEXT NOT NULL,
  status                    TEXT NOT NULL DEFAULT 'ISSUED',
  revocation_epoch          INTEGER NOT NULL DEFAULT 1,
  ttl_seconds               INTEGER NOT NULL,
  issued_at                 TIMESTAMPTZ NOT NULL,
  expires_at                TIMESTAMPTZ NOT NULL,
  renew_after               TIMESTAMPTZ NOT NULL,
  signing_key_id            TEXT NOT NULL,
  lease                     JSONB NOT NULL,
  superseded_by             TEXT,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT market_lease_status_chk CHECK (status IN (
    'ISSUED','ACTIVE','REVOKED','EXPIRED','OFFLINE_HALTED'
  )),
  CONSTRAINT market_lease_sequence_chk CHECK (sequence >= 1),
  CONSTRAINT market_lease_revocation_epoch_chk CHECK (revocation_epoch >= 1)
);

CREATE UNIQUE INDEX IF NOT EXISTS market_lease_session_sequence_uq
  ON market_lease (session_id, sequence);
CREATE UNIQUE INDEX IF NOT EXISTS market_lease_session_nonce_uq
  ON market_lease (session_id, nonce);
-- 一个会话同时最多一个 ACTIVE Lease；续租时旧 sequence 必须显式 superseded。
CREATE UNIQUE INDEX IF NOT EXISTS market_lease_active_uq
  ON market_lease (session_id) WHERE status = 'ACTIVE';
CREATE INDEX IF NOT EXISTS idx_market_lease_tenant_status
  ON market_lease (tenant_id, status, expires_at);

-- 4) Ready 证据：签名证据原样保留 + 校验结论；幂等键绑定 (sessionId, manifestDigest, nonce)。
CREATE TABLE IF NOT EXISTS market_ready_evidence (
  evidence_row_id           TEXT PRIMARY KEY,
  client_evidence_id        TEXT,
  tenant_id                 TEXT NOT NULL,
  session_id                TEXT NOT NULL REFERENCES market_session(session_id),
  session_manifest_id       TEXT NOT NULL,
  session_manifest_digest   TEXT NOT NULL,
  lease_id                  TEXT NOT NULL REFERENCES market_lease(lease_id),
  nonce                     TEXT NOT NULL,
  idempotency_key           TEXT NOT NULL,
  request_digest            TEXT NOT NULL,
  evidence_digest           TEXT NOT NULL,
  status                    TEXT NOT NULL,
  declared_result           TEXT,
  computed_result           TEXT,
  error_code                TEXT,
  steps                     JSONB NOT NULL DEFAULT '[]'::jsonb,
  evidence                  JSONB NOT NULL,
  received_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT market_ready_evidence_status_chk CHECK (status IN ('READY','DEGRADED_READY','FAILED')),
  CONSTRAINT market_ready_evidence_nonce_chk CHECK (nonce <> '')
);

-- E-03 幂等：同一会话同一 Idempotency-Key 只落一条结果（成功/失败都幂等）。
CREATE UNIQUE INDEX IF NOT EXISTS market_ready_evidence_idem_uq
  ON market_ready_evidence (tenant_id, session_id, idempotency_key);
-- 成功证据的 nonce 单次使用；失败记录不占用 nonce（LOAD_FAILED 允许用同一 Manifest 重试）。
CREATE UNIQUE INDEX IF NOT EXISTS market_ready_evidence_success_nonce_uq
  ON market_ready_evidence (session_id, nonce) WHERE status IN ('READY','DEGRADED_READY');
CREATE INDEX IF NOT EXISTS idx_market_ready_evidence_session
  ON market_ready_evidence (session_id, received_at DESC);
