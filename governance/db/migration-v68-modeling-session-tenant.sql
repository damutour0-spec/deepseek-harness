-- GAPA-M1-6.2：Modeling Studio 会话租户化（expand-only）。
-- 背景：`migration-v31-domain-studios.sql` 的 modeling_sessions 没有租户列，
-- `/api/v1/modeling/sessions*` 因此无法把对象归属到 Principal 的权威租户。
-- 本迁移只追加 tenant_id（历史行回填 'default'，不删不改历史业务事实），
-- 供 `ast.modeling.manage` 的租户边界与列表下推使用；不改变任何既有约束。
-- 回滚：DROP INDEX IF EXISTS idx_modeling_sessions_tenant; ALTER TABLE modeling_sessions DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE modeling_sessions ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'default';
CREATE INDEX IF NOT EXISTS idx_modeling_sessions_tenant ON modeling_sessions(tenant_id, created_at DESC);
