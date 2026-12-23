-- GAPC-P0-06：RuntimeAssignment 唯一键替换（swap）。
-- 旧 UNIQUE (runtime_instance_id, role_id) 由 migration-v31-detailed.sql 内联 UNIQUE 生成，
-- 在标准 PostgreSQL 命名规则下实际约束名为 runtime_assignments_runtime_instance_id_role_id_key
-- （已在隔离 embedded PostgreSQL 核对；落地前仍需在生产/目标库查询 pg_constraint 确认）。
-- 仅在新写入路径就绪、且无冲突行后与新代码同一发布序列执行；旧行不删除、不回填。
-- 新键：UNIQUE (runtime_instance_id, grant_id, subject_id)。旧行快照列均为 NULL，
-- PostgreSQL 唯一索引对 NULL 默认 NULLS DISTINCT，因此旧行不会因新索引互相冲突。
-- 语句均为单条 DDL，可被迁移 runner 按 ';' 切分；不使用 DO 块、函数体或 PL/pgSQL。
-- 回滚：先停写路径并核对无冲突行，再决定是否恢复旧约束；不得靠删除历史行恢复旧约束。

ALTER TABLE runtime_assignments
  DROP CONSTRAINT IF EXISTS runtime_assignments_runtime_instance_id_role_id_key;

CREATE UNIQUE INDEX IF NOT EXISTS runtime_assignments_instance_grant_subject_uq
  ON runtime_assignments (runtime_instance_id, grant_id, subject_id);
