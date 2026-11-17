-- EAAGP-003 S0 D-02（li 2026-11-17 拍板）：审批状态词表映射迁移。
--   目标词表：PENDING / APPROVED / CONSUMED / REJECTED / EXPIRED / REVOKED / STALE / SUPERSEDED
--   映射：INVALIDATED -> STALE（同 Round payload 失效）、WITHDRAWN -> REVOKED（撤回归因）
--   新增：CONSUMED（ActionExecution 同事务消费，见 sec-approvals.ts consumeApproval）
--   UNKNOWN：只读隔离（历史 quarantine），保留在 CHECK 内以便取证与回放，代码不再新写
-- 同时 expand approvalRequest v2 的消费字段（consumedAt / actionExecutionId），不改一期列语义。
-- 全部为可重跑的增量语句（测试 runner 按分号切分并去掉注释，不能用 DO 块）。
-- 三步：expand（允许新旧值）-> backfill（旧值转新值，原值留 status_raw）-> shrink（旧值退出 CHECK）。

ALTER TABLE approvals ADD COLUMN IF NOT EXISTS consumed_at TIMESTAMPTZ;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS action_execution_id TEXT;

-- 第 1 步 expand：新旧值都允许，保证回填过程不被约束打断。
ALTER TABLE approvals DROP CONSTRAINT IF EXISTS approvals_status_chk;
ALTER TABLE approvals ADD CONSTRAINT approvals_status_chk CHECK (status IN ('PENDING','APPROVED','CONSUMED','REJECTED','EXPIRED','REVOKED','STALE','SUPERSEDED','UNKNOWN','INVALIDATED','WITHDRAWN')) NOT VALID;
ALTER TABLE approvals VALIDATE CONSTRAINT approvals_status_chk;

-- 第 2 步 backfill：回填前保留原值到 status_raw（同 migration-v32 的旧值归一做法）。
UPDATE approvals SET status_raw = status WHERE status IN ('INVALIDATED','WITHDRAWN') AND (status_raw IS NULL OR status_raw NOT IN ('INVALIDATED','WITHDRAWN'));
UPDATE approvals SET status = 'STALE' WHERE status = 'INVALIDATED';
UPDATE approvals SET status = 'REVOKED' WHERE status = 'WITHDRAWN';

-- 第 3 步 shrink：INVALIDATED / WITHDRAWN 退出允许值，新写即 23514（fail-closed）。
ALTER TABLE approvals DROP CONSTRAINT IF EXISTS approvals_status_chk;
ALTER TABLE approvals ADD CONSTRAINT approvals_status_chk CHECK (status IN ('PENDING','APPROVED','CONSUMED','REJECTED','EXPIRED','REVOKED','STALE','SUPERSEDED','UNKNOWN')) NOT VALID;
ALTER TABLE approvals VALIDATE CONSTRAINT approvals_status_chk;

-- 同一审批只能被一个 ActionExecution 消费（对应 approvalRequest.actionExecutionId / actionExecution.approvalId 唯一）。
CREATE UNIQUE INDEX IF NOT EXISTS approvals_action_execution_uq ON approvals (action_execution_id) WHERE action_execution_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS approvals_consumed_idx ON approvals (status, consumed_at) WHERE status = 'CONSUMED';
