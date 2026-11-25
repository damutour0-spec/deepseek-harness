-- P0-7 前置 / task-69：ERP 审计事件持久化（expand-only、幂等）。
--
-- 事实：ERP MCP 的读/写工具事件原本只写进程内 `AuditChain`（重启即丢、无法按租户/工单追溯）。
-- 本迁移新增 `erp_audit_event`：只追加 + 哈希链（prev_chain_hash → chain_hash），
-- append 幂等（event_id 内容寻址，`ON CONFLICT (event_id) DO NOTHING`），
-- 可按 tenant_id / work_order_no / decision_id 追溯，并可整链 verify。
--
-- 契约：docs/contracts/phase2-erp-mcp-adapter.md §6.5 / §14.5。
-- 边界：
--   - 不改既有 `audit_event` / `audit_checkpoint` / `authorization_decisions`；
--   - ERP 审计事实与授权事实分离，通过 `decision_id`（PDP `dec_*`）与
--     `authorization_decisions.environment->>'pdpDecisionId'` 交叉可追溯；
--   - 应用只需 INSERT/SELECT；本迁移不授予 UPDATE/DELETE（只追加由应用与角色保证）。
-- 回滚：停用 DB sink 注入即回到内存链；表为 expand-only 追加事实，保留数据不删。
CREATE TABLE IF NOT EXISTS erp_audit_event (
  event_id         TEXT PRIMARY KEY,
  chain_id         TEXT NOT NULL DEFAULT 'audit-erp',
  sequence         INTEGER NOT NULL,
  tenant_id        TEXT NOT NULL,
  occurred_at      TIMESTAMPTZ NOT NULL,
  actor_type       TEXT NOT NULL,
  actor_id         TEXT NOT NULL,
  event_type       TEXT NOT NULL,
  outcome          TEXT NOT NULL,
  reason_code      TEXT NOT NULL DEFAULT 'UNSPECIFIED',
  adapter_mode     TEXT NOT NULL,
  work_order_no    TEXT NOT NULL DEFAULT '(none)',
  idempotency_key  TEXT,
  request_id       TEXT NOT NULL DEFAULT '',
  decision_id      TEXT NOT NULL DEFAULT '',
  policy_version   TEXT NOT NULL DEFAULT '',
  policy_digest    TEXT,
  payload_hash     TEXT NOT NULL,
  prev_chain_hash  TEXT NOT NULL,
  chain_hash       TEXT NOT NULL,
  detail           JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE erp_audit_event DROP CONSTRAINT IF EXISTS erp_audit_event_sequence_chk;
ALTER TABLE erp_audit_event ADD CONSTRAINT erp_audit_event_sequence_chk CHECK (sequence >= 1) NOT VALID;
ALTER TABLE erp_audit_event VALIDATE CONSTRAINT erp_audit_event_sequence_chk;

ALTER TABLE erp_audit_event DROP CONSTRAINT IF EXISTS erp_audit_event_actor_chk;
ALTER TABLE erp_audit_event ADD CONSTRAINT erp_audit_event_actor_chk
  CHECK (actor_type IN ('human','node','service','runtime')) NOT VALID;
ALTER TABLE erp_audit_event VALIDATE CONSTRAINT erp_audit_event_actor_chk;

ALTER TABLE erp_audit_event DROP CONSTRAINT IF EXISTS erp_audit_event_outcome_chk;
ALTER TABLE erp_audit_event ADD CONSTRAINT erp_audit_event_outcome_chk
  CHECK (outcome IN ('SUCCEEDED','DENIED','FAILED','UNCHANGED','ATTEMPTED')) NOT VALID;
ALTER TABLE erp_audit_event VALIDATE CONSTRAINT erp_audit_event_outcome_chk;

ALTER TABLE erp_audit_event DROP CONSTRAINT IF EXISTS erp_audit_event_type_chk;
ALTER TABLE erp_audit_event ADD CONSTRAINT erp_audit_event_type_chk
  CHECK (event_type IN ('erp.query_work_order','erp.query_work_order_materials',
                        'erp.query_inventory_availability','eaagp.check_kitting',
                        'erp.work_order.status_change')) NOT VALID;
ALTER TABLE erp_audit_event VALIDATE CONSTRAINT erp_audit_event_type_chk;

ALTER TABLE erp_audit_event DROP CONSTRAINT IF EXISTS erp_audit_event_mode_chk;
ALTER TABLE erp_audit_event ADD CONSTRAINT erp_audit_event_mode_chk
  CHECK (adapter_mode IN ('mock','real')) NOT VALID;
ALTER TABLE erp_audit_event VALIDATE CONSTRAINT erp_audit_event_mode_chk;

-- 哈希链完整性：三个 hash 都必须是 sha256:<64 hex>；单链序号/前缀/链 hash 唯一。
ALTER TABLE erp_audit_event DROP CONSTRAINT IF EXISTS erp_audit_event_hash_chk;
ALTER TABLE erp_audit_event ADD CONSTRAINT erp_audit_event_hash_chk
  CHECK (payload_hash ~ '^sha256:[0-9a-f]{64}$'
         AND prev_chain_hash ~ '^sha256:[0-9a-f]{64}$'
         AND chain_hash ~ '^sha256:[0-9a-f]{64}$') NOT VALID;
ALTER TABLE erp_audit_event VALIDATE CONSTRAINT erp_audit_event_hash_chk;

ALTER TABLE erp_audit_event DROP CONSTRAINT IF EXISTS erp_audit_event_policy_digest_chk;
ALTER TABLE erp_audit_event ADD CONSTRAINT erp_audit_event_policy_digest_chk
  CHECK (policy_digest IS NULL OR policy_digest ~ '^sha256:[0-9a-f]{64}$') NOT VALID;
ALTER TABLE erp_audit_event VALIDATE CONSTRAINT erp_audit_event_policy_digest_chk;

CREATE UNIQUE INDEX IF NOT EXISTS erp_audit_event_chain_sequence_uq ON erp_audit_event (chain_id, sequence);
CREATE UNIQUE INDEX IF NOT EXISTS erp_audit_event_chain_hash_uq ON erp_audit_event (chain_id, chain_hash);
CREATE INDEX IF NOT EXISTS erp_audit_event_tenant_idx ON erp_audit_event (tenant_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS erp_audit_event_work_order_idx ON erp_audit_event (work_order_no, occurred_at DESC);
CREATE INDEX IF NOT EXISTS erp_audit_event_decision_idx ON erp_audit_event (decision_id) WHERE decision_id <> '';
