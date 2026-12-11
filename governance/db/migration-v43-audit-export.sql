-- EAAGP-003 S6：审计事件链 / Checkpoint / ExportJob（expand）
--
-- 依据：implementation-slices.md §8 S6；data-contracts.schema.json $defs.auditEvent（D-11）、
--       $defs.auditCheckpoint（D-12）、$defs.exportJob（D-13）。
--
-- 边界：
--   - 新增 `audit_event` / `audit_checkpoint` / `export_job`；不改 `authz_log`、`run_ledger`
--     （历史表只追加读取；003 的 AuditEvent 与业务同事务双写由应用层完成）。
--   - 追加写由应用与权限保证：本迁移只建表与唯一键；应用角色只需要 INSERT/SELECT，
--     不授予 UPDATE/DELETE（部署脚本按角色执行，见 docs/s6-audit-export.md）。
--   - 缺外部 WORM 锚点时 verification_state 只能是 PENDING（对外 PENDING_ANCHOR）；
--     写入 VERIFIED 必须同时有 external_anchor_ref（CHECK 约束保证）。
-- 回滚：停 raw/export 新调用，保留链与 checkpoint（不删事件、不关闭扫描）。

-- 1) AuditEvent（分链 + 序号 + 前序 hash）
CREATE TABLE IF NOT EXISTS audit_event (
  event_id           TEXT PRIMARY KEY,
  schema_version     TEXT NOT NULL DEFAULT 'audit-event-v1',
  chain_id           TEXT NOT NULL,
  sequence           INTEGER NOT NULL,
  tenant_id          TEXT NOT NULL,
  occurred_at        TIMESTAMPTZ NOT NULL,
  actor_type         TEXT NOT NULL,
  actor_id           TEXT NOT NULL,
  action             TEXT NOT NULL,
  resource_type      TEXT NOT NULL,
  resource_id        TEXT NOT NULL,
  outcome            TEXT NOT NULL,
  safe_reason_code   TEXT NOT NULL DEFAULT 'UNSPECIFIED',
  request_id         TEXT NOT NULL DEFAULT '',
  trace_id           TEXT NOT NULL DEFAULT '',
  decision_id        TEXT NOT NULL DEFAULT '',
  policy_version     TEXT NOT NULL DEFAULT '',
  policy_digest      TEXT,
  payload_hash       TEXT,
  execution_id       TEXT,
  classification     TEXT NOT NULL DEFAULT 'internal',
  prev_event_hash    TEXT NOT NULL,
  event_hash         TEXT NOT NULL,
  checkpoint_id      TEXT,
  corrects_event_id  TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE audit_event DROP CONSTRAINT IF EXISTS audit_event_sequence_chk;
ALTER TABLE audit_event ADD CONSTRAINT audit_event_sequence_chk CHECK (sequence >= 1) NOT VALID;
ALTER TABLE audit_event VALIDATE CONSTRAINT audit_event_sequence_chk;

ALTER TABLE audit_event DROP CONSTRAINT IF EXISTS audit_event_actor_chk;
ALTER TABLE audit_event ADD CONSTRAINT audit_event_actor_chk
  CHECK (actor_type IN ('human','node','service','runtime','org-position','dsh-resource')) NOT VALID;
ALTER TABLE audit_event VALIDATE CONSTRAINT audit_event_actor_chk;

ALTER TABLE audit_event DROP CONSTRAINT IF EXISTS audit_event_outcome_chk;
ALTER TABLE audit_event ADD CONSTRAINT audit_event_outcome_chk
  CHECK (outcome IN ('PERMIT','DENY','ACCEPTED','SUCCEEDED','FAILED','UNKNOWN')) NOT VALID;
ALTER TABLE audit_event VALIDATE CONSTRAINT audit_event_outcome_chk;

ALTER TABLE audit_event DROP CONSTRAINT IF EXISTS audit_event_classification_chk;
ALTER TABLE audit_event ADD CONSTRAINT audit_event_classification_chk
  CHECK (classification IN ('public','internal','confidential','restricted')) NOT VALID;
ALTER TABLE audit_event VALIDATE CONSTRAINT audit_event_classification_chk;

ALTER TABLE audit_event DROP CONSTRAINT IF EXISTS audit_event_hash_chk;
ALTER TABLE audit_event ADD CONSTRAINT audit_event_hash_chk
  CHECK (prev_event_hash ~ '^sha256:[0-9a-f]{64}$' AND event_hash ~ '^sha256:[0-9a-f]{64}$') NOT VALID;
ALTER TABLE audit_event VALIDATE CONSTRAINT audit_event_hash_chk;

-- 一条链内序号与 hash 唯一：缺口／重复都会被 DB 拒绝，不只靠应用。
CREATE UNIQUE INDEX IF NOT EXISTS audit_event_chain_sequence_uq ON audit_event (chain_id, sequence);
CREATE UNIQUE INDEX IF NOT EXISTS audit_event_chain_hash_uq ON audit_event (chain_id, event_hash);
CREATE INDEX IF NOT EXISTS audit_event_tenant_idx ON audit_event (tenant_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS audit_event_action_idx ON audit_event (action, occurred_at DESC);
CREATE INDEX IF NOT EXISTS audit_event_corrects_idx ON audit_event (corrects_event_id) WHERE corrects_event_id IS NOT NULL;

-- 2) AuditCheckpoint（Merkle root + 独立审计键签名 + 外部 WORM 锚点）
CREATE TABLE IF NOT EXISTS audit_checkpoint (
  checkpoint_id        TEXT PRIMARY KEY,
  schema_version       TEXT NOT NULL DEFAULT 'audit-checkpoint-v1',
  chain_id             TEXT NOT NULL,
  from_sequence        INTEGER NOT NULL,
  to_sequence          INTEGER NOT NULL,
  head_event_hash      TEXT NOT NULL,
  merkle_root          TEXT NOT NULL,
  signed_at            TIMESTAMPTZ NOT NULL,
  key_id               TEXT NOT NULL,
  signature            TEXT NOT NULL DEFAULT '',
  external_anchor_ref  TEXT NOT NULL DEFAULT '',
  external_anchored_at TIMESTAMPTZ,
  verification_state   TEXT NOT NULL DEFAULT 'PENDING',
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE audit_checkpoint DROP CONSTRAINT IF EXISTS audit_checkpoint_range_chk;
ALTER TABLE audit_checkpoint ADD CONSTRAINT audit_checkpoint_range_chk
  CHECK (from_sequence >= 1 AND to_sequence >= from_sequence) NOT VALID;
ALTER TABLE audit_checkpoint VALIDATE CONSTRAINT audit_checkpoint_range_chk;

ALTER TABLE audit_checkpoint DROP CONSTRAINT IF EXISTS audit_checkpoint_state_chk;
ALTER TABLE audit_checkpoint ADD CONSTRAINT audit_checkpoint_state_chk
  CHECK (verification_state IN ('PENDING','VERIFIED','FAILED')) NOT VALID;
ALTER TABLE audit_checkpoint VALIDATE CONSTRAINT audit_checkpoint_state_chk;

-- 缺锚点不得 VERIFIED（S6 / H5-4）。
ALTER TABLE audit_checkpoint DROP CONSTRAINT IF EXISTS audit_checkpoint_anchor_chk;
ALTER TABLE audit_checkpoint ADD CONSTRAINT audit_checkpoint_anchor_chk
  CHECK (verification_state <> 'VERIFIED' OR (external_anchor_ref <> '' AND external_anchored_at IS NOT NULL)) NOT VALID;
ALTER TABLE audit_checkpoint VALIDATE CONSTRAINT audit_checkpoint_anchor_chk;

CREATE UNIQUE INDEX IF NOT EXISTS audit_checkpoint_chain_range_uq ON audit_checkpoint (chain_id, from_sequence, to_sequence);
CREATE INDEX IF NOT EXISTS audit_checkpoint_chain_idx ON audit_checkpoint (chain_id, to_sequence DESC);

-- 3) ExportJob（申请／生成／下载／投递状态机）
CREATE TABLE IF NOT EXISTS export_job (
  export_job_id            TEXT PRIMARY KEY,
  schema_version           TEXT NOT NULL DEFAULT 'audit-export-v1',
  tenant_id                TEXT NOT NULL,
  requester_subject_id     TEXT NOT NULL,
  filter_canonical         JSONB NOT NULL DEFAULT '{}'::jsonb,
  filter_hash              TEXT NOT NULL,
  includes_raw             BOOLEAN NOT NULL DEFAULT false,
  row_count                INTEGER NOT NULL DEFAULT 0,
  manifest_digest          TEXT,
  classification           TEXT NOT NULL DEFAULT 'internal',
  destination              TEXT NOT NULL,
  status                   TEXT NOT NULL DEFAULT 'REQUESTED',
  requested_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at               TIMESTAMPTZ NOT NULL,
  download_grant_hash      TEXT,
  delivery_receipt_digest  TEXT,
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE export_job DROP CONSTRAINT IF EXISTS export_job_status_chk;
ALTER TABLE export_job ADD CONSTRAINT export_job_status_chk
  CHECK (status IN ('REQUESTED','AUTHORIZED','GENERATING','READY','DOWNLOADED','DELIVERED','DENIED','EXPIRED','REVOKED','FAILED')) NOT VALID;
ALTER TABLE export_job VALIDATE CONSTRAINT export_job_status_chk;

ALTER TABLE export_job DROP CONSTRAINT IF EXISTS export_job_classification_chk;
ALTER TABLE export_job ADD CONSTRAINT export_job_classification_chk
  CHECK (classification IN ('public','internal','confidential','restricted')) NOT VALID;
ALTER TABLE export_job VALIDATE CONSTRAINT export_job_classification_chk;

ALTER TABLE export_job DROP CONSTRAINT IF EXISTS export_job_row_count_chk;
ALTER TABLE export_job ADD CONSTRAINT export_job_row_count_chk CHECK (row_count >= 0) NOT VALID;
ALTER TABLE export_job VALIDATE CONSTRAINT export_job_row_count_chk;

-- 下载／投递必须有对应凭据（READY 之后撤权不得伪造成功）。
ALTER TABLE export_job DROP CONSTRAINT IF EXISTS export_job_delivered_receipt_chk;
ALTER TABLE export_job ADD CONSTRAINT export_job_delivered_receipt_chk
  CHECK (status <> 'DELIVERED' OR delivery_receipt_digest IS NOT NULL) NOT VALID;
ALTER TABLE export_job VALIDATE CONSTRAINT export_job_delivered_receipt_chk;

CREATE INDEX IF NOT EXISTS export_job_tenant_idx ON export_job (tenant_id, status, requested_at DESC);
CREATE INDEX IF NOT EXISTS export_job_expiry_idx ON export_job (expires_at) WHERE status IN ('REQUESTED','AUTHORIZED','GENERATING','READY','DOWNLOADED');
