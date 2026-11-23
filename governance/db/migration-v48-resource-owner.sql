-- T3：DSHResource 归属用户（EAAGP 一期任务「DSH 发起会话」）
--
-- 目的：让 E-01 能在服务端判定「请求用户是否有权使用该资源」，
--       不再依赖前端固定 resourceId。
--
-- 语义：
--   owner_user_id IS NOT NULL → 仅该用户可为该资源创建会话；
--   owner_user_id IS NULL     → 共享/服务型资源，一期 E-01 一律拒绝（fail-closed），
--                               二期再引入显式资源使用授权。
--
-- expand-only：只加列与索引，不改既有数据；回填由运维按环境执行。

ALTER TABLE flt_dsh_resource
  ADD COLUMN IF NOT EXISTS owner_user_id TEXT;

CREATE INDEX IF NOT EXISTS idx_flt_dsh_resource_owner
  ON flt_dsh_resource (tenant_id, owner_user_id);
