-- EAAGP-003 S5：离线租约 lease-v2 与节点使用对账（expand）
--
-- 依据：implementation-slices.md §7 S5；data-contracts.schema.json $defs.offlineLease（D-09）、
--       $defs.leaseUsage（D-10）。
--
-- 边界：
--   - `policy_lease` 是一期 v1 租约表，只 expand `lease_version`，**不改语义、不 DROP**；
--     旧 HMAC 租约自本迁移起「停新签、历史只读」（应用层限制，见 src/offline-lease.ts）。
--   - 新增 `offline_lease`（完整绑定／配额／epoch）与 `lease_usage`（sequence／nonce 唯一）与
--     `lease_quarantine`（缺口／超界证据）。
-- 回滚：停新签与离线动作并在线对账；保留本迁移建立的表与证据，不 DROP。

-- 1) 旧租约表只加版本列（历史行保持 lease-v1）
ALTER TABLE policy_lease ADD COLUMN IF NOT EXISTS lease_version TEXT NOT NULL DEFAULT 'lease-v1';
ALTER TABLE policy_lease ADD COLUMN IF NOT EXISTS key_id TEXT;
ALTER TABLE policy_lease ADD COLUMN IF NOT EXISTS revocation_epoch INTEGER;
CREATE INDEX IF NOT EXISTS policy_lease_version_idx ON policy_lease (lease_version, expires_at DESC);

-- 2) lease-v2 签发事实
CREATE TABLE IF NOT EXISTS offline_lease (
  lease_id              TEXT PRIMARY KEY,
  lease_version         TEXT NOT NULL DEFAULT 'lease-v2',
  key_id                TEXT NOT NULL,
  signature             TEXT NOT NULL,
  tenant_id             TEXT NOT NULL,
  node_id               TEXT NOT NULL,
  runtime_instance_id   TEXT NOT NULL,
  assignment_id         TEXT NOT NULL,
  artifact_id           TEXT NOT NULL,
  content_digest        TEXT NOT NULL,
  allowed_actions       JSONB NOT NULL,
  data_scope            JSONB NOT NULL,
  environment           TEXT NOT NULL,
  risk_ceiling          TEXT NOT NULL,
  policy_version        TEXT NOT NULL,
  policy_digest         TEXT NOT NULL,
  revocation_epoch      INTEGER NOT NULL DEFAULT 0,
  not_before            TIMESTAMPTZ NOT NULL,
  issued_at             TIMESTAMPTZ NOT NULL,
  expires_at            TIMESTAMPTZ NOT NULL,
  max_ttl_seconds       INTEGER NOT NULL,
  quota                 JSONB NOT NULL,
  max_runs              INTEGER NOT NULL,
  used_runs             INTEGER NOT NULL DEFAULT 0,
  payload_constraints   JSONB NOT NULL DEFAULT '{}'::jsonb,
  issuer_decision_id    TEXT NOT NULL,
  revoked_at            TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE offline_lease DROP CONSTRAINT IF EXISTS offline_lease_version_chk;
ALTER TABLE offline_lease ADD CONSTRAINT offline_lease_version_chk CHECK (lease_version = 'lease-v2') NOT VALID;
ALTER TABLE offline_lease VALIDATE CONSTRAINT offline_lease_version_chk;

-- R3 永不离线：risk_ceiling 只允许 R0/R1/R2。
ALTER TABLE offline_lease DROP CONSTRAINT IF EXISTS offline_lease_risk_chk;
ALTER TABLE offline_lease ADD CONSTRAINT offline_lease_risk_chk CHECK (risk_ceiling IN ('R0','R1','R2')) NOT VALID;
ALTER TABLE offline_lease VALIDATE CONSTRAINT offline_lease_risk_chk;

ALTER TABLE offline_lease DROP CONSTRAINT IF EXISTS offline_lease_env_chk;
ALTER TABLE offline_lease ADD CONSTRAINT offline_lease_env_chk CHECK (environment IN ('dev','test','prod')) NOT VALID;
ALTER TABLE offline_lease VALIDATE CONSTRAINT offline_lease_env_chk;

-- dataScope / allowedActions 不得是通配或空数组。
ALTER TABLE offline_lease DROP CONSTRAINT IF EXISTS offline_lease_scope_chk;
ALTER TABLE offline_lease ADD CONSTRAINT offline_lease_scope_chk
  CHECK (jsonb_typeof(allowed_actions) = 'array' AND jsonb_array_length(allowed_actions) >= 1
         AND NOT (allowed_actions @> '["*"]'::jsonb)
         AND jsonb_typeof(data_scope) = 'array' AND jsonb_array_length(data_scope) >= 1
         AND NOT (data_scope @> '["*"]'::jsonb)) NOT VALID;
ALTER TABLE offline_lease VALIDATE CONSTRAINT offline_lease_scope_chk;

ALTER TABLE offline_lease DROP CONSTRAINT IF EXISTS offline_lease_ttl_chk;
ALTER TABLE offline_lease ADD CONSTRAINT offline_lease_ttl_chk
  CHECK (max_ttl_seconds >= 1 AND max_ttl_seconds <= 86400 AND expires_at > issued_at) NOT VALID;
ALTER TABLE offline_lease VALIDATE CONSTRAINT offline_lease_ttl_chk;

ALTER TABLE offline_lease DROP CONSTRAINT IF EXISTS offline_lease_runs_chk;
ALTER TABLE offline_lease ADD CONSTRAINT offline_lease_runs_chk
  CHECK (max_runs >= 1 AND used_runs >= 0 AND used_runs <= max_runs) NOT VALID;
ALTER TABLE offline_lease VALIDATE CONSTRAINT offline_lease_runs_chk;

CREATE INDEX IF NOT EXISTS offline_lease_node_idx ON offline_lease (node_id, expires_at DESC);
CREATE INDEX IF NOT EXISTS offline_lease_assignment_idx ON offline_lease (assignment_id);
CREATE INDEX IF NOT EXISTS offline_lease_active_idx ON offline_lease (tenant_id, expires_at) WHERE revoked_at IS NULL;

-- 3) 节点使用记录：sequence 连续、nonce／execution 全局唯一
CREATE TABLE IF NOT EXISTS lease_usage (
  lease_id                 TEXT NOT NULL REFERENCES offline_lease(lease_id),
  sequence                 INTEGER NOT NULL,
  node_id                  TEXT NOT NULL,
  assignment_id            TEXT NOT NULL,
  execution_id             TEXT NOT NULL,
  action                   TEXT NOT NULL,
  payload_hash             TEXT NOT NULL,
  nonce_hash               TEXT NOT NULL,
  quota_delta              JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at              TIMESTAMPTZ NOT NULL,
  result_digest            TEXT,
  business_receipt_digest  TEXT,
  recorded_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (lease_id, sequence)
);

ALTER TABLE lease_usage DROP CONSTRAINT IF EXISTS lease_usage_sequence_chk;
ALTER TABLE lease_usage ADD CONSTRAINT lease_usage_sequence_chk CHECK (sequence >= 1) NOT VALID;
ALTER TABLE lease_usage VALIDATE CONSTRAINT lease_usage_sequence_chk;

CREATE UNIQUE INDEX IF NOT EXISTS lease_usage_nonce_uq ON lease_usage (lease_id, nonce_hash);
CREATE UNIQUE INDEX IF NOT EXISTS lease_usage_execution_uq ON lease_usage (execution_id);
CREATE INDEX IF NOT EXISTS lease_usage_lease_idx ON lease_usage (lease_id, sequence);

-- 4) quarantine 证据（缺口／超界／篡改）：只追加，不删除
CREATE TABLE IF NOT EXISTS lease_quarantine (
  id             TEXT PRIMARY KEY,
  lease_id       TEXT NOT NULL,
  node_id        TEXT NOT NULL,
  reason_code    TEXT NOT NULL,
  sequence       INTEGER,
  detail         JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS lease_quarantine_lease_idx ON lease_quarantine (lease_id, created_at DESC);
