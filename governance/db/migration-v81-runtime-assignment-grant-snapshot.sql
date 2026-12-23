-- GAPC-P0-06：RuntimeAssignment 创建时授权快照与观察投影（expand-only）。
-- 编号是 v81，按序紧跟 v80（ACX-RUN-TD-02）：v78（P0-02）→ v79（P0-03）→ v80（TD-02）→ v81（P0-06）。
-- 依据：AC-M3 对接契约 §1.1 / §1.2 / §4.2 R1–R13；P0-05 契约 §5（P06_GRANT_SNAPSHOT_FIELD_MAP）。
-- 所有新列均可空，以保留旧行；不写回填、不删除旧行、不猜测 grant_id/revision/epoch/digest。
-- 旧行保持快照列 NULL，新写入路径要求快照列非空；新 TaskRun/调度路径拒绝无 grant_id 的旧行。
-- 语句均为单条 DDL，可被迁移 runner 按 ';' 切分；不使用 DO 块、函数体或 PL/pgSQL。
-- 回滚：停止新 Assignment 创建路径；不回填、不改写旧行。不 DROP 表/列。

ALTER TABLE runtime_assignments ADD COLUMN IF NOT EXISTS grant_id TEXT;
ALTER TABLE runtime_assignments ADD COLUMN IF NOT EXISTS grant_revision_at_create INTEGER;
ALTER TABLE runtime_assignments ADD COLUMN IF NOT EXISTS grant_epoch_at_create INTEGER;
ALTER TABLE runtime_assignments ADD COLUMN IF NOT EXISTS release_id TEXT;
ALTER TABLE runtime_assignments ADD COLUMN IF NOT EXISTS release_content_digest TEXT;
ALTER TABLE runtime_assignments ADD COLUMN IF NOT EXISTS tenant_id TEXT;
ALTER TABLE runtime_assignments ADD COLUMN IF NOT EXISTS subject_type TEXT;
ALTER TABLE runtime_assignments ADD COLUMN IF NOT EXISTS subject_id TEXT;
ALTER TABLE runtime_assignments ADD COLUMN IF NOT EXISTS subject_digest TEXT;
ALTER TABLE runtime_assignments ADD COLUMN IF NOT EXISTS scope_digest TEXT;
ALTER TABLE runtime_assignments ADD COLUMN IF NOT EXISTS observed_grant_status TEXT;
ALTER TABLE runtime_assignments ADD COLUMN IF NOT EXISTS observed_grant_epoch INTEGER;

CREATE INDEX IF NOT EXISTS idx_runtime_assignments_grant_state
  ON runtime_assignments (grant_id, state);
