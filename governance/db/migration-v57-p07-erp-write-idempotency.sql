-- P0-7 / task-81：ERP 写幂等持久化（expand-only、可重跑）。
--
-- 事实：task-67 的写幂等存储是进程内 Map（`createMemoryErpIdempotencyStore`），
-- 治理面重启后同 key 的写保护丢失，多实例之间也不一致（E2E-2 记录 D11）。
-- 本迁移新增 `erp_write_idempotency`：幂等键 → 首次请求载荷摘要 + 首次结果，
-- 跨进程/重启/多实例保持一致（写服务在治理 DB 可用时默认使用，见 `createDbErpIdempotencyStore`）。
--
-- 契约：docs/contracts/phase2-erp-mcp-adapter.md §6.4 / §7；
-- 执行记录：docs/planning/P0-7-E2E-2-执行记录-2026-11-25.md §6（D11）。
--
-- 边界：
--   - 只新增表/约束/索引，不改既有 `approval` / `erp_audit_event` / `authorization_decisions`；
--   - `idempotency_key` 是主键（全局唯一）：同键异载荷（工单/目标状态/理由/租户任一不同）
--     在写服务内映射为 `ERP_IDEMPOTENCY_KEY_REUSED`（409），不覆盖既有事实行；
--   - 未过期记录永不被覆盖；过期只由 `begin` 的清理语句删除（`expires_at <= now`）；
--   - 回滚：停用 DB 存储注入即回到内存实现（单实例语义），表保留数据不删。

CREATE TABLE IF NOT EXISTS erp_write_idempotency (
  idempotency_key  TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL,
  work_order_no    TEXT NOT NULL,
  target_status    TEXT NOT NULL,
  payload_hash     TEXT NOT NULL,
  state            TEXT NOT NULL DEFAULT 'IN_PROGRESS',
  result_json      JSONB,
  error_code       TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at       TIMESTAMPTZ NOT NULL
);

ALTER TABLE erp_write_idempotency DROP CONSTRAINT IF EXISTS erp_write_idempotency_state_chk;
ALTER TABLE erp_write_idempotency ADD CONSTRAINT erp_write_idempotency_state_chk
  CHECK (state IN ('IN_PROGRESS','SUCCEEDED','FAILED')) NOT VALID;
ALTER TABLE erp_write_idempotency VALIDATE CONSTRAINT erp_write_idempotency_state_chk;

ALTER TABLE erp_write_idempotency DROP CONSTRAINT IF EXISTS erp_write_idempotency_payload_hash_chk;
ALTER TABLE erp_write_idempotency ADD CONSTRAINT erp_write_idempotency_payload_hash_chk
  CHECK (payload_hash ~ '^sha256:[0-9a-f]{64}$') NOT VALID;
ALTER TABLE erp_write_idempotency VALIDATE CONSTRAINT erp_write_idempotency_payload_hash_chk;

-- 成功结果必须存在；失败/进行中不得携带结果（重放只返回首次成功结果）。
ALTER TABLE erp_write_idempotency DROP CONSTRAINT IF EXISTS erp_write_idempotency_result_chk;
ALTER TABLE erp_write_idempotency ADD CONSTRAINT erp_write_idempotency_result_chk
  CHECK ((state = 'SUCCEEDED' AND result_json IS NOT NULL) OR (state <> 'SUCCEEDED' AND result_json IS NULL))
  NOT VALID;
ALTER TABLE erp_write_idempotency VALIDATE CONSTRAINT erp_write_idempotency_result_chk;

CREATE INDEX IF NOT EXISTS erp_write_idempotency_expiry_idx
  ON erp_write_idempotency (expires_at);
CREATE INDEX IF NOT EXISTS erp_write_idempotency_tenant_wo_idx
  ON erp_write_idempotency (tenant_id, work_order_no, created_at DESC);
