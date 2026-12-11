-- EAAGP-PHASE2-P1 / P1-7：Runtime Identity（RIT）＋ 撤销 ＋ 审计 actor 六字段（expand-only）。
--
-- 契约：docs/contracts/phase2-p1-runtime-identity-audit.md §3.3 / §5
-- ADR：docs/adr/0018-runtime-identity-and-delegation.md
--
-- 边界（expand-only，不改既有列/语义）：
--   1) node 增 revocation_epoch（默认 1，与 market_session/market_lease 的 >=1 约定一致）；
--   2) 新增 runtime_identity_revocation（单 token jti 黑名单，含原因/撤销人/到期）；
--   3) 新增 runtime_audit_event（知识/上下文/QMS/网关/PEP 拒绝的运行侧审计，actor 六字段）；
--   4) erp_audit_event 补列 runtime_identity/session_id/task_id/grant_id/delegated_by（tenant_id 已有）。
--
-- 编号协调：本文件为 v59。P1-2 的 asset-type 迁移使用 v58（不由本卡创建/修改）；
-- 两者无依赖关系，合并顺序不影响本迁移（v59 只引用 node / erp_audit_event 两张既有表）。
-- 本迁移可重复执行（IF NOT EXISTS / ADD COLUMN IF NOT EXISTS）。

-- 1) 整节点撤销纪元：epoch+1 使所有旧 RIT 立即失效（契约 §3.3）。
ALTER TABLE node ADD COLUMN IF NOT EXISTS revocation_epoch INTEGER NOT NULL DEFAULT 1;

-- 2) 单 token 撤销（jti 黑名单）。过期行可清理，但清理不改变「已撤销」事实。
CREATE TABLE IF NOT EXISTS runtime_identity_revocation (
  jti          TEXT PRIMARY KEY,
  tenant_id    TEXT NOT NULL,
  node_id      TEXT,
  subject      TEXT NOT NULL,
  reason       TEXT NOT NULL,
  revoked_by   TEXT NOT NULL,
  revoked_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_runtime_identity_revocation_expires
  ON runtime_identity_revocation(expires_at);
CREATE INDEX IF NOT EXISTS idx_runtime_identity_revocation_tenant
  ON runtime_identity_revocation(tenant_id, revoked_at DESC);
CREATE INDEX IF NOT EXISTS idx_runtime_identity_revocation_node
  ON runtime_identity_revocation(node_id);

-- 3) 运行侧审计（actor 六字段冻结：runtime_identity/tenant_id/session_id/task_id/grant_id/delegated_by）。
CREATE TABLE IF NOT EXISTS runtime_audit_event (
  event_id          TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  runtime_identity  TEXT NOT NULL,
  session_id        TEXT,
  task_id           TEXT,
  grant_id          TEXT,
  delegated_by      TEXT,
  action            TEXT NOT NULL,
  resource          TEXT NOT NULL,
  asset_version_id  TEXT,
  index_build_id    TEXT,
  provider_ref      TEXT,
  decision_id       TEXT,
  outcome           TEXT NOT NULL CHECK (outcome IN ('PERMIT','DENY','ERROR')),
  reason_code       TEXT,
  data_complete     BOOLEAN,
  item_count        INTEGER,
  denied_count      INTEGER,
  details           JSONB NOT NULL DEFAULT '{}',
  occurred_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_runtime_audit_session
  ON runtime_audit_event(tenant_id, session_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_runtime_audit_identity
  ON runtime_audit_event(runtime_identity, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_runtime_audit_action
  ON runtime_audit_event(tenant_id, action, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_runtime_audit_decision
  ON runtime_audit_event(decision_id);

-- 4) ERP 审计 expand-only：补 actor 六字段中的 5 列（tenant_id 已存在于 v56）。
ALTER TABLE erp_audit_event ADD COLUMN IF NOT EXISTS runtime_identity TEXT;
ALTER TABLE erp_audit_event ADD COLUMN IF NOT EXISTS session_id TEXT;
ALTER TABLE erp_audit_event ADD COLUMN IF NOT EXISTS task_id TEXT;
ALTER TABLE erp_audit_event ADD COLUMN IF NOT EXISTS grant_id TEXT;
ALTER TABLE erp_audit_event ADD COLUMN IF NOT EXISTS delegated_by TEXT;
-- 链哈希版本：历史行（v1，默认 1）沿用旧公式，升级后仍可整链验证；
-- 新事件（v2）把上面 5 列纳入 chain_hash，篡改六字段同样会被 verifyChain 发现。
ALTER TABLE erp_audit_event ADD COLUMN IF NOT EXISTS hash_version INTEGER NOT NULL DEFAULT 1;
CREATE INDEX IF NOT EXISTS idx_erp_audit_session
  ON erp_audit_event(tenant_id, session_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_audit_runtime_identity
  ON erp_audit_event(runtime_identity, occurred_at DESC);
