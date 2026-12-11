-- FLT S1b：DSHResource / attestation / challenge / 资源访问审计（additive、幂等）
-- 归属：FLT（EP-INV-02/03/04/06；OQ-29 方案 A）。不创建 market_pool / market_dsh_resource。
-- 权威事实：registration_status + attestation（TTL 证据）+ 资源容量声明。

-- DSHResource：一台已注册、可被企业 Agent 市场识别的 DSH 客户端资源身份。
-- node / runtime_instance / flt_dsh_resource 是三个不同对象；registered != ready != 可接单（ADR-0005）。
CREATE TABLE IF NOT EXISTS flt_dsh_resource (
  resource_id             TEXT PRIMARY KEY,
  tenant_id               TEXT NOT NULL,
  node_id                 TEXT NOT NULL,
  runtime_instance_id     TEXT NOT NULL,
  display_name            TEXT NOT NULL,
  fleet_tags              TEXT[] NOT NULL DEFAULT '{}'::text[],
  runtime                 JSONB NOT NULL DEFAULT '{}'::jsonb,
  registration_status     TEXT NOT NULL DEFAULT 'PENDING',
  tenant_binding          TEXT NOT NULL,
  node_key_id             TEXT,
  node_public_key         TEXT NOT NULL,
  certificate_fingerprint TEXT,
  attestation_digest      TEXT,
  attested_at             TIMESTAMPTZ,
  attestation_expires_at  TIMESTAMPTZ,
  attestation_version     INTEGER NOT NULL DEFAULT 0,
  attestation_state       TEXT NOT NULL DEFAULT 'MISSING',
  compliance_claims       JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- 注册/复证声明的并发上限（slots = maxConcurrentRuns）；缺失为 NULL（UNKNOWN，不填 0）。
  capacity                JSONB,
  -- 心跳上报仅作交叉校验，不覆盖声明容量（B4）。
  observed_capacity       JSONB,
  observed_runtime        JSONB,
  observed_assignments    JSONB,
  observed_session_leases JSONB,
  last_seen               TIMESTAMPTZ,
  last_heartbeat_at       TIMESTAMPTZ,
  heartbeat_sequence      BIGINT,
  suspended_reason        TEXT,
  suspended_reason_class  TEXT,
  revoked_reason          TEXT,
  revoked_at              TIMESTAMPTZ,
  revocation_request_id   TEXT,
  revision                INTEGER NOT NULL DEFAULT 1,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT flt_dsh_resource_status CHECK (registration_status IN ('PENDING','REGISTERED','SUSPENDED','REVOKED')),
  CONSTRAINT flt_dsh_resource_attestation_state CHECK (attestation_state IN (
    'MISSING','VALID','EXPIRING','EXPIRED_TIMELINESS','INVALID_SECURITY','UNKNOWN'
  )),
  CONSTRAINT flt_dsh_resource_tenant_binding CHECK (tenant_binding = tenant_id)
);

-- 一个 tenant 内 (node, instance) 只对应一个资源；resourceId 只属于一个 tenant（EP-INV-03）。
CREATE UNIQUE INDEX IF NOT EXISTS uq_flt_dsh_resource_identity
  ON flt_dsh_resource(tenant_id, node_id, runtime_instance_id);
CREATE INDEX IF NOT EXISTS idx_flt_dsh_resource_tenant_status
  ON flt_dsh_resource(tenant_id, registration_status);
CREATE INDEX IF NOT EXISTS idx_flt_dsh_resource_tags
  ON flt_dsh_resource USING GIN (fleet_tags);
CREATE INDEX IF NOT EXISTS idx_flt_dsh_resource_last_seen
  ON flt_dsh_resource(tenant_id, last_seen);
CREATE INDEX IF NOT EXISTS idx_flt_dsh_resource_node
  ON flt_dsh_resource(node_id);
CREATE INDEX IF NOT EXISTS idx_flt_dsh_resource_key
  ON flt_dsh_resource(node_key_id);

-- 一次性挑战（R-20 注册 / R-21 复证）。绑定 tenant + 身份 + purpose，TTL <= 5min。
CREATE TABLE IF NOT EXISTS flt_resource_challenge (
  challenge_id        TEXT PRIMARY KEY,
  tenant_id           TEXT NOT NULL,
  resource_id         TEXT,
  node_id             TEXT NOT NULL,
  runtime_instance_id TEXT,
  purpose             TEXT NOT NULL,
  node_public_key     TEXT NOT NULL,
  challenge           TEXT NOT NULL,
  domain_sep          TEXT NOT NULL DEFAULT 'EAAGP/RESOURCE-ATTEST/v1',
  expires_at          TIMESTAMPTZ NOT NULL,
  used_at             TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT flt_resource_challenge_purpose CHECK (purpose IN ('REGISTER','ATTEST','ROTATE_KEY'))
);
CREATE INDEX IF NOT EXISTS idx_flt_resource_challenge_binding
  ON flt_resource_challenge(tenant_id, node_id, purpose, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_flt_resource_challenge_expiry
  ON flt_resource_challenge(expires_at);

-- 证明事件历史（append-only）：PASS 与 FAIL 都记录；失败不延长有效期（B7）。
CREATE TABLE IF NOT EXISTS flt_resource_attestation (
  attestation_id          TEXT PRIMARY KEY,
  tenant_id               TEXT NOT NULL,
  resource_id             TEXT NOT NULL REFERENCES flt_dsh_resource(resource_id),
  digest                  TEXT,
  attestation_version     INTEGER NOT NULL,
  result                  TEXT NOT NULL,
  attested_at             TIMESTAMPTZ,
  expires_at              TIMESTAMPTZ,
  challenge_id            TEXT,
  node_key_id             TEXT,
  certificate_fingerprint TEXT,
  runtime                 JSONB,
  capacity                JSONB,
  compliance_claims       JSONB NOT NULL DEFAULT '[]'::jsonb,
  error_class             TEXT,
  error_code              TEXT,
  evidence                JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT flt_resource_attestation_result CHECK (result IN ('PASS','FAIL'))
);
-- 同一资源同一版本只允许一条 PASS；失败可多条。
CREATE UNIQUE INDEX IF NOT EXISTS uq_flt_resource_attestation_pass
  ON flt_resource_attestation(resource_id, attestation_version)
  WHERE result = 'PASS';
CREATE INDEX IF NOT EXISTS idx_flt_resource_attestation_history
  ON flt_resource_attestation(resource_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_flt_resource_attestation_expiry
  ON flt_resource_attestation(expires_at);

-- 门禁访问审计（append-only；R-19 查询来源）。未注册/跨租户请求没有 resource 行，故不设 FK。
CREATE TABLE IF NOT EXISTS flt_resource_access_event (
  event_id                       TEXT PRIMARY KEY,
  tenant_id                      TEXT,
  resource_id                    TEXT,
  node_id                        TEXT,
  certificate_fingerprint_prefix TEXT,
  status_at_time                 TEXT,
  action                         TEXT NOT NULL,
  decision                       TEXT NOT NULL,
  reason_code                    TEXT,
  http_status                    INTEGER NOT NULL,
  retryable                      BOOLEAN,
  request_id                     TEXT,
  occurred_at                    TIMESTAMPTZ NOT NULL DEFAULT now(),
  details                        JSONB NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT flt_resource_access_event_decision CHECK (decision IN ('ALLOW','ALLOW_EMPTY','DENY'))
);
CREATE INDEX IF NOT EXISTS idx_flt_resource_access_occurred
  ON flt_resource_access_event(tenant_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_flt_resource_access_resource
  ON flt_resource_access_event(resource_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_flt_resource_access_decision
  ON flt_resource_access_event(decision, reason_code, occurred_at DESC);
