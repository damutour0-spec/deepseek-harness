-- EAAGP-003 S1：role_assignment 租户化（expand + backfill；swap 主键切换二期）。
-- 目标唯一键 (tenant_id, user_id, role) 留到 swap 二期；本迁移保留旧主键 (user_id, role)。
-- 可重跑：列/索引 IF NOT EXISTS，回填只处理 tenant_id IS NULL 的行。
-- 测试 runner 按分号切分并去掉注释行，因此不使用 DO 块；回填后 0 空值的校验由测试与运维查询执行。
ALTER TABLE role_assignment ADD COLUMN IF NOT EXISTS tenant_id TEXT;

CREATE INDEX IF NOT EXISTS idx_role_assignment_tenant ON role_assignment (tenant_id, user_id);

-- backfill：user_tenants 是唯一租户权威来源，只计 status='active' 的租户；
-- 一用户多租户时优先 is_default，否则取 tenant_id 字典序最小者（确定性）。
-- 旧主键 (user_id, role) 一期仍在，无法为同一 (user_id, role) 展开多行；多租户展开留到 swap 二期。
UPDATE role_assignment AS ra
   SET tenant_id = chosen.tenant_id
  FROM (
        SELECT DISTINCT ON (ut.user_id) ut.user_id, ut.tenant_id
          FROM user_tenants ut
          JOIN tenants t ON t.id = ut.tenant_id AND t.status = 'active'
         ORDER BY ut.user_id, ut.is_default DESC, ut.tenant_id
       ) AS chosen
 WHERE ra.user_id = chosen.user_id
   AND ra.tenant_id IS NULL;

-- quarantine：无 active 成员资格（含成员租户被停用）的角色行标为 global，等待 Human 清单复核。
UPDATE role_assignment SET tenant_id = 'global' WHERE tenant_id IS NULL;
