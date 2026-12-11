-- EAAGP 试点种子（2026-11-18）
-- 用户：刘国良 00002018 / 黄国庆 00001509
-- 租户：tenant-a（试点租户）
-- 角色：admin

INSERT INTO users (id, name, status)
VALUES ('00002018', '刘国良', 'active'), ('00001509', '黄国庆', 'active')
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, status = 'active';

INSERT INTO tenants (id, code, name, status)
VALUES ('tenant-a', 'tenant-a', '试点租户', 'active')
ON CONFLICT (id) DO NOTHING;

INSERT INTO user_tenants (user_id, tenant_id, is_default)
VALUES ('00002018', 'tenant-a', true), ('00001509', 'tenant-a', true)
ON CONFLICT DO NOTHING;

INSERT INTO role_assignment (user_id, role, tenant_id)
VALUES ('00002018', 'admin', 'tenant-a'), ('00001509', 'admin', 'tenant-a')
ON CONFLICT (user_id, role) DO UPDATE SET tenant_id = EXCLUDED.tenant_id;

-- 验证
SELECT 'users' AS tbl, count(*) FROM users WHERE id IN ('00002018','00001509')
UNION ALL
SELECT 'user_tenants', count(*) FROM user_tenants WHERE user_id IN ('00002018','00001509')
UNION ALL
SELECT 'role_assignment', count(*) FROM role_assignment WHERE user_id IN ('00002018','00001509') AND tenant_id = 'tenant-a';
