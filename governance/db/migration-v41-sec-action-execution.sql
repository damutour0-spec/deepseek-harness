-- EAAGP-003 S4：统一审批消费 / RBR Round / 一次性 ActionExecution（expand）
--
-- 依据：implementation-slices.md §6 S4；data-contracts.schema.json $defs.actionExecution（D-07）、
--       $defs.rbrApprovalRound（D-06）；sec-approval-kinds.ts 的 nonce / payloadHash 契约。
--
-- 边界（不破坏既有 8 表）：只 expand `approvals`（round / rbr_round_id），新增
--       `action_execution` 与 `rbr_approval_round`；不重建 approvals / approval_decisions / approval_nonce。
-- 回滚：停新写并回退应用；保留本迁移建立的表与行，不 DROP（证据只追加）。
-- 可重跑：全部 IF NOT EXISTS / DROP ... IF EXISTS 后再 ADD。

-- 1) ApprovalRequest v2 增量字段（D-04 缺失项中的 round / rbrRoundId）
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS round INTEGER NOT NULL DEFAULT 1;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS rbr_round_id TEXT;

ALTER TABLE approvals DROP CONSTRAINT IF EXISTS approvals_round_chk;
ALTER TABLE approvals ADD CONSTRAINT approvals_round_chk CHECK (round >= 1) NOT VALID;
ALTER TABLE approvals VALIDATE CONSTRAINT approvals_round_chk;

-- 2) ActionExecution：一次性执行事实（approval_id 唯一、nonce 唯一、UNKNOWN 不可变由应用层保证）
CREATE TABLE IF NOT EXISTS action_execution (
  id                    TEXT PRIMARY KEY,
  approval_id           TEXT NOT NULL REFERENCES approvals(id),
  tenant_id             TEXT NOT NULL,
  action                TEXT NOT NULL,
  nonce_hash            TEXT NOT NULL REFERENCES approval_nonce(nonce_hash),
  payload_hash          TEXT NOT NULL,
  request_hash          TEXT NOT NULL,
  executor_subject_id   TEXT NOT NULL,
  connector             TEXT NOT NULL,
  business_receipt_ref  TEXT,
  business_receipt_digest TEXT,
  state                 TEXT NOT NULL,
  accepted_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at            TIMESTAMPTZ,
  finished_at           TIMESTAMPTZ,
  result_digest         TEXT,
  error_code            TEXT,
  reconciliation_state  TEXT NOT NULL DEFAULT 'NOT_REQUIRED',
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE action_execution DROP CONSTRAINT IF EXISTS action_execution_state_chk;
ALTER TABLE action_execution ADD CONSTRAINT action_execution_state_chk
  CHECK (state IN ('ACCEPTED','RUNNING','SUCCEEDED','FAILED','UNKNOWN')) NOT VALID;
ALTER TABLE action_execution VALIDATE CONSTRAINT action_execution_state_chk;

ALTER TABLE action_execution DROP CONSTRAINT IF EXISTS action_execution_reconciliation_chk;
ALTER TABLE action_execution ADD CONSTRAINT action_execution_reconciliation_chk
  CHECK (reconciliation_state IN ('NOT_REQUIRED','PENDING','RECONCILED_SUCCEEDED','RECONCILED_FAILED')) NOT VALID;
ALTER TABLE action_execution VALIDATE CONSTRAINT action_execution_reconciliation_chk;

-- 成功必须有明确 receipt：没有 receipt 的执行不得落 SUCCEEDED（D-07 / S4「明确 receipt 才成功」）。
ALTER TABLE action_execution DROP CONSTRAINT IF EXISTS action_execution_success_receipt_chk;
ALTER TABLE action_execution ADD CONSTRAINT action_execution_success_receipt_chk
  CHECK (state <> 'SUCCEEDED' OR (business_receipt_ref IS NOT NULL AND business_receipt_digest IS NOT NULL)) NOT VALID;
ALTER TABLE action_execution VALIDATE CONSTRAINT action_execution_success_receipt_chk;

-- 一次审批最多一个 Execution；一个 nonce 最多一次执行（跨对象 nonce 直接冲突）。
CREATE UNIQUE INDEX IF NOT EXISTS action_execution_approval_uq ON action_execution (approval_id);
CREATE UNIQUE INDEX IF NOT EXISTS action_execution_nonce_uq ON action_execution (nonce_hash);
CREATE INDEX IF NOT EXISTS action_execution_tenant_state_idx ON action_execution (tenant_id, state, accepted_at DESC);
CREATE INDEX IF NOT EXISTS action_execution_unknown_idx ON action_execution (reconciliation_state) WHERE state = 'UNKNOWN';

-- 3) RBR Round：SEC Request 的业务投影，三唯一键 = PK / (release, round) / approval_request_id
CREATE TABLE IF NOT EXISTS rbr_approval_round (
  rbr_round_id            TEXT PRIMARY KEY,
  rbr_release_id          TEXT NOT NULL,
  round                   INTEGER NOT NULL,
  artifact_id             TEXT NOT NULL,
  content_digest          TEXT NOT NULL,
  evaluation_digest       TEXT NOT NULL,
  target_selector_digest  TEXT NOT NULL,
  approval_request_id     TEXT NOT NULL REFERENCES approvals(id),
  status                  TEXT NOT NULL,
  revision                INTEGER NOT NULL DEFAULT 1,
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE rbr_approval_round DROP CONSTRAINT IF EXISTS rbr_approval_round_status_chk;
ALTER TABLE rbr_approval_round ADD CONSTRAINT rbr_approval_round_status_chk
  CHECK (status IN ('PENDING','APPROVED','CONSUME_PENDING','CONSUMED','REJECTED','EXPIRED','REVOKED','STALE','SUPERSEDED','QUARANTINED')) NOT VALID;
ALTER TABLE rbr_approval_round VALIDATE CONSTRAINT rbr_approval_round_status_chk;

ALTER TABLE rbr_approval_round DROP CONSTRAINT IF EXISTS rbr_approval_round_round_chk;
ALTER TABLE rbr_approval_round ADD CONSTRAINT rbr_approval_round_round_chk CHECK (round >= 1 AND revision >= 1) NOT VALID;
ALTER TABLE rbr_approval_round VALIDATE CONSTRAINT rbr_approval_round_round_chk;

CREATE UNIQUE INDEX IF NOT EXISTS rbr_approval_round_release_round_uq ON rbr_approval_round (rbr_release_id, round);
CREATE UNIQUE INDEX IF NOT EXISTS rbr_approval_round_request_uq ON rbr_approval_round (approval_request_id);
CREATE INDEX IF NOT EXISTS rbr_approval_round_status_idx ON rbr_approval_round (status, updated_at DESC);
