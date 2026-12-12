-- TC-P1-IMPL-SEC-01：SEC 审批接口一期（approvals / approval_decisions 扩展 + approval_nonce）。
-- 依据：approvals-schema-migration.md 3.1-3.4、4.x；sec-approval-api-contract.md 勘误 E-1..E-11；Manager Q-02b / Q-03。
-- 全部为增量、可重跑的单条语句（测试 runner 按分号切分并去掉注释，不能用 DO 块）。
-- 一期不建 legacy_approval_map / sec_approval_kind / sec_activation_receipt / sec_audit_event（Q-10、Q-03）。
-- 枚举与 governance/src/sec-approval-kinds.ts 同值，由 test/sec-approvals-migration.test.mjs 校验。

ALTER TABLE approvals ADD COLUMN IF NOT EXISTS subject_type TEXT;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS payload JSONB;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS payload_hash_current TEXT;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS payload_hash_result TEXT;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS requester_principal_id TEXT;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS requester_json JSONB;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS status_raw TEXT;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS invalid_reason TEXT;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS activation_state TEXT NOT NULL DEFAULT 'N/A';
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS required_approver_count INTEGER NOT NULL DEFAULT 1;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS approvals_received INTEGER NOT NULL DEFAULT 0;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS decided_at TIMESTAMPTZ;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

-- 旧小写状态归一为大写，原值留在 status_raw（approvals-schema-migration.md 4.4 M3；开发库 0 行，Q-11）。
-- EAAGP-003 S0 D-02（2026-11-17）：目标态 CONSUMED／REVOKED／STALE／SUPERSEDED 也在此保留，避免重放本文件时
-- 把新状态改成 UNKNOWN 或被旧 CHECK 拒绝；本文件只做 expand，收缩由 migration-v34-sec-approval-status.sql 完成。
UPDATE approvals SET status_raw = status WHERE status_raw IS NULL AND status NOT IN ('PENDING','APPROVED','REJECTED','EXPIRED','INVALIDATED','WITHDRAWN','UNKNOWN','CONSUMED','REVOKED','STALE','SUPERSEDED');
UPDATE approvals SET status = CASE WHEN upper(btrim(status)) IN ('PENDING','APPROVED','REJECTED','EXPIRED','INVALIDATED','WITHDRAWN','CONSUMED','REVOKED','STALE','SUPERSEDED') THEN upper(btrim(status)) ELSE 'UNKNOWN' END WHERE status NOT IN ('PENDING','APPROVED','REJECTED','EXPIRED','INVALIDATED','WITHDRAWN','UNKNOWN','CONSUMED','REVOKED','STALE','SUPERSEDED');
ALTER TABLE approvals ALTER COLUMN status SET DEFAULT 'PENDING';

ALTER TABLE approvals DROP CONSTRAINT IF EXISTS approvals_status_chk;
ALTER TABLE approvals ADD CONSTRAINT approvals_status_chk CHECK (status IN ('PENDING','APPROVED','REJECTED','EXPIRED','INVALIDATED','WITHDRAWN','UNKNOWN','CONSUMED','REVOKED','STALE','SUPERSEDED')) NOT VALID;
ALTER TABLE approvals VALIDATE CONSTRAINT approvals_status_chk;
ALTER TABLE approvals DROP CONSTRAINT IF EXISTS approvals_activation_state_chk;
ALTER TABLE approvals ADD CONSTRAINT approvals_activation_state_chk CHECK (activation_state IN ('N/A','ACTIVATION_PENDING','ACTIVE','ACTIVATION_FAILED','RECEIPT_LOST','PARAM_CHANGED')) NOT VALID;
ALTER TABLE approvals VALIDATE CONSTRAINT approvals_activation_state_chk;
ALTER TABLE approvals DROP CONSTRAINT IF EXISTS approvals_payload_hash_result_chk;
ALTER TABLE approvals ADD CONSTRAINT approvals_payload_hash_result_chk CHECK (payload_hash_result IS NULL OR payload_hash_result IN ('MATCH','MISMATCH','UNKNOWN')) NOT VALID;
ALTER TABLE approvals VALIDATE CONSTRAINT approvals_payload_hash_result_chk;
ALTER TABLE approvals DROP CONSTRAINT IF EXISTS approvals_subject_type_chk;
ALTER TABLE approvals ADD CONSTRAINT approvals_subject_type_chk CHECK (subject_type IS NULL OR subject_type IN ('USAGE_GRANT','AUTOMATION_SUBSCRIPTION','LISTING','BULK_REVOCATION','TOOL_ACTION','PACKAGE_RELEASE')) NOT VALID;
ALTER TABLE approvals VALIDATE CONSTRAINT approvals_subject_type_chk;
-- approval_type：注册 kind + 历史值 action / release / break-glass。
-- 含 package-release-approve / PACKAGE_RELEASE，避免整套 SQL 重放时把 v68 放宽后的行重新判失败。
-- 已应用过旧 v32 的库不会重跑本文件，由 migration-v68 做同样的扩展。
ALTER TABLE approvals DROP CONSTRAINT IF EXISTS approvals_approval_type_chk;
ALTER TABLE approvals ADD CONSTRAINT approvals_approval_type_chk CHECK (approval_type IN ('market-listing-review','market-agent-grant','market-automation-subscribe','market-grant-bulk-revoke','market-install','package-release-approve','action','release','break-glass')) NOT VALID;
ALTER TABLE approvals VALIDATE CONSTRAINT approvals_approval_type_chk;
ALTER TABLE approvals DROP CONSTRAINT IF EXISTS approvals_required_approver_count_chk;
ALTER TABLE approvals ADD CONSTRAINT approvals_required_approver_count_chk CHECK (required_approver_count >= 1 AND required_approver_count <= 5 AND approvals_received >= 0) NOT VALID;
ALTER TABLE approvals VALIDATE CONSTRAINT approvals_required_approver_count_chk;
ALTER TABLE approvals DROP CONSTRAINT IF EXISTS approvals_payload_object_chk;
ALTER TABLE approvals ADD CONSTRAINT approvals_payload_object_chk CHECK (payload IS NULL OR jsonb_typeof(payload) = 'object') NOT VALID;
ALTER TABLE approvals VALIDATE CONSTRAINT approvals_payload_object_chk;

-- 创建幂等：部分唯一索引只覆盖 PENDING / APPROVED（approvals-schema-migration.md 3.2 关键语义）。
CREATE UNIQUE INDEX IF NOT EXISTS approvals_active_idem_uq ON approvals (tenant_id, approval_type, subject_ref, payload_hash) WHERE status IN ('PENDING','APPROVED') AND payload_hash IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS approvals_idem_key_uq ON approvals (tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS approvals_tenant_kind_status_created_idx ON approvals (tenant_id, approval_type, status, created_at DESC);
CREATE INDEX IF NOT EXISTS approvals_tenant_subject_idx ON approvals (tenant_id, subject_ref);
CREATE INDEX IF NOT EXISTS approvals_pending_expiry_idx ON approvals (status, expires_at) WHERE status = 'PENDING';

ALTER TABLE approval_decisions ADD COLUMN IF NOT EXISTS tenant_id TEXT;
ALTER TABLE approval_decisions ADD COLUMN IF NOT EXISTS decision_round INTEGER NOT NULL DEFAULT 1;
ALTER TABLE approval_decisions ADD COLUMN IF NOT EXISTS nonce_hash TEXT;
ALTER TABLE approval_decisions ADD COLUMN IF NOT EXISTS signed_at TIMESTAMPTZ;
ALTER TABLE approval_decisions ADD COLUMN IF NOT EXISTS decision_source TEXT NOT NULL DEFAULT 'API';
-- SoD 的 DB 兜底：决策行冗余记录申请人主体（schema 契约未列此列，作为实施补充登记）。
ALTER TABLE approval_decisions ADD COLUMN IF NOT EXISTS requester_principal_id TEXT;

UPDATE approval_decisions SET decision = CASE WHEN lower(btrim(decision)) IN ('approve','approved') THEN 'APPROVE' WHEN lower(btrim(decision)) IN ('reject','rejected') THEN 'REJECT' ELSE decision END WHERE decision NOT IN ('APPROVE','REJECT');
ALTER TABLE approval_decisions DROP CONSTRAINT IF EXISTS approval_decisions_decision_chk;
ALTER TABLE approval_decisions ADD CONSTRAINT approval_decisions_decision_chk CHECK (decision IN ('APPROVE','REJECT')) NOT VALID;
ALTER TABLE approval_decisions VALIDATE CONSTRAINT approval_decisions_decision_chk;
ALTER TABLE approval_decisions DROP CONSTRAINT IF EXISTS approval_decisions_source_chk;
ALTER TABLE approval_decisions ADD CONSTRAINT approval_decisions_source_chk CHECK (decision_source IN ('API','LEGACY_ADAPTER','MIGRATION')) NOT VALID;
ALTER TABLE approval_decisions VALIDATE CONSTRAINT approval_decisions_source_chk;
ALTER TABLE approval_decisions DROP CONSTRAINT IF EXISTS approval_decisions_round_chk;
ALTER TABLE approval_decisions ADD CONSTRAINT approval_decisions_round_chk CHECK (decision_round >= 1) NOT VALID;
ALTER TABLE approval_decisions VALIDATE CONSTRAINT approval_decisions_round_chk;
ALTER TABLE approval_decisions DROP CONSTRAINT IF EXISTS approval_decisions_sod_chk;
ALTER TABLE approval_decisions ADD CONSTRAINT approval_decisions_sod_chk CHECK (approver_id IS NULL OR requester_principal_id IS NULL OR lower(btrim(approver_id)) <> lower(btrim(requester_principal_id))) NOT VALID;
ALTER TABLE approval_decisions VALIDATE CONSTRAINT approval_decisions_sod_chk;
-- ARC-04 §2.2：经 API 写入的决策行必须带申请人主体，堵住 sod_chk 遇 NULL 放行的缺口。
ALTER TABLE approval_decisions DROP CONSTRAINT IF EXISTS approval_decisions_requester_present_chk;
ALTER TABLE approval_decisions ADD CONSTRAINT approval_decisions_requester_present_chk CHECK (decision_source <> 'API' OR requester_principal_id IS NOT NULL) NOT VALID;
ALTER TABLE approval_decisions VALIDATE CONSTRAINT approval_decisions_requester_present_chk;
CREATE UNIQUE INDEX IF NOT EXISTS approval_decisions_approver_uq ON approval_decisions (approval_id, approver_id) WHERE approver_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS approval_decisions_nonce_uq ON approval_decisions (approval_id, nonce_hash) WHERE nonce_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS approval_decisions_tenant_idx ON approval_decisions (tenant_id, decided_at DESC);

CREATE TABLE IF NOT EXISTS approval_nonce (
  nonce_hash            TEXT PRIMARY KEY,
  tenant_id             TEXT NOT NULL,
  approval_id           TEXT NOT NULL REFERENCES approvals(id),
  approver_principal_id TEXT NOT NULL,
  issued_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at            TIMESTAMPTZ NOT NULL,
  consumed_at           TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS approval_nonce_approver_idx ON approval_nonce (approval_id, approver_principal_id, consumed_at);
