-- EAAGP-C2-LEASE / C2-1：TaskRun ↔ SessionLease 占用关系（expand-only）。
--
-- 契约（权威）：docs/contracts/lease-generation.md §2.4（market_lease 新列）与 §3.1/§3.2（binding 实体/索引）。
-- 语义：
--   * lease_generation 是「租约代际」；普通续租不递增，撤销/过期清扫/重签发才变化（§4.2）。
--   * task_run_lease_binding 是占用关系权威；task_run.session_id 只是可查询投影，冲突以 binding 为准。
--   * 释放 = 置 released_at/status/release_reason（不删行），同一 task_run 同时最多一条 ACTIVE。
--
-- 约束：只加列/建表/建索引；不改名既有 expires_at；不回填历史行（历史 lease 读作 generation=1、
--       last_renewed_at=NULL、renewal_grace_until=NULL）；不回填历史 task_run.session_id（保持 NULL，只读）。
-- 注：测试 runner 按分号切分并剥离注释，因此不使用 DO 块；ADD COLUMN IF NOT EXISTS 自带列级 CHECK，
--     首次建列时生效，重复执行时整条跳过（不重复加约束）。

-- 1) market_lease 新列（expand-only，不改既有列）。
ALTER TABLE market_lease ADD COLUMN IF NOT EXISTS last_renewed_at TIMESTAMPTZ;
ALTER TABLE market_lease ADD COLUMN IF NOT EXISTS renewal_grace_until TIMESTAMPTZ;
ALTER TABLE market_lease ADD COLUMN IF NOT EXISTS lease_generation INTEGER NOT NULL DEFAULT 1
  CHECK (lease_generation >= 1);

CREATE INDEX IF NOT EXISTS idx_market_lease_generation
  ON market_lease (session_id, lease_generation);
CREATE INDEX IF NOT EXISTS idx_market_lease_renewal
  ON market_lease (status, expires_at, renewal_grace_until);

-- 2) TaskRunLeaseBinding：TaskRun 对 Lease 的占用关系（权威事实源）。
CREATE TABLE IF NOT EXISTS task_run_lease_binding (
  binding_id        TEXT PRIMARY KEY,
  task_run_id       TEXT NOT NULL REFERENCES task_run(id),
  lease_id          TEXT NOT NULL REFERENCES market_lease(lease_id),
  tenant_id         TEXT NOT NULL,
  session_id        TEXT NOT NULL,
  lease_generation  INTEGER NOT NULL CHECK (lease_generation >= 1),
  bound_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  released_at       TIMESTAMPTZ,
  release_reason    TEXT,
  status            TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE','RELEASED','REVOKED')),
  CONSTRAINT task_run_lease_binding_release_chk CHECK ((status = 'ACTIVE') = (released_at IS NULL))
);

-- 同一 task_run 同时最多一条 ACTIVE（task-11 A.2 硬约束）。
CREATE UNIQUE INDEX IF NOT EXISTS task_run_lease_binding_one_active
  ON task_run_lease_binding (task_run_id) WHERE status = 'ACTIVE';

-- 占用计数 / 会话 / 租户查询索引。
CREATE INDEX IF NOT EXISTS idx_task_run_lease_binding_lease_active
  ON task_run_lease_binding (lease_id, status);
CREATE INDEX IF NOT EXISTS idx_task_run_lease_binding_session
  ON task_run_lease_binding (session_id, status);
CREATE INDEX IF NOT EXISTS idx_task_run_lease_binding_tenant
  ON task_run_lease_binding (tenant_id, status);
