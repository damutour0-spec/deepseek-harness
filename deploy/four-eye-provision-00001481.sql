-- 四眼真实验收准备：00001481（曾宇）身份 + tenant-a 成员 + 两类审批角色（不含 admin）
-- 授权：Human（新人员 00001481 用于真实四眼验收准备；不创建审批、不代替投票）
-- 说明：生产没有“身份供给”写 API；本文件由 EAAGP 执行 Agent 以事务化 SQL 执行，前后快照见同目录 baseline.log / provision.log
BEGIN;
SET LOCAL statement_timeout = '15s';

-- 1) 身份（active；name/dept 来自 2026-12-01 企业微信只读查询）
INSERT INTO users (id, name, dept, status, synced_at)
VALUES ('00001481', '曾宇', '3515', 'active', now())
ON CONFLICT (id) DO UPDATE
  SET name = EXCLUDED.name,
      dept = EXCLUDED.dept,
      status = 'active',
      synced_at = now();

-- 2) 租户成员：tenant-a 且为默认租户（角色读取按默认租户过滤，缺默认租户会导致 roles=[]）
UPDATE user_tenants SET is_default = false
 WHERE user_id = '00001481' AND is_default = true AND tenant_id <> 'tenant-a';

INSERT INTO user_tenants (user_id, tenant_id, is_default)
VALUES ('00001481', 'tenant-a', true)
ON CONFLICT (user_id, tenant_id) DO UPDATE SET is_default = true;

-- 3) 审批角色：listing 审核 + grant 审批；不授予 admin（最小权限）
INSERT INTO role_assignment (user_id, role, tenant_id)
VALUES ('00001481', 'mkt-listing-reviewer', 'tenant-a'),
       ('00001481', 'mkt-grant-approver', 'tenant-a')
ON CONFLICT (user_id, role) DO UPDATE SET tenant_id = EXCLUDED.tenant_id;

-- 4) 运维审计行：authz_log（身份供给没有专用链式 audit_event；不使用真人身份冒名）
INSERT INTO authz_log (user_id, resource, action, data_scope, allowed)
VALUES (
  'ops.eaagp-exec-agent',
  'user:00001481',
  'sec.identity.provision',
  json_build_object(
    'reason','FOUR_EYE_REAL_ACCEPTANCE_PREPARATION',
    'targetUserId','00001481',
    'tenantId','tenant-a',
    'roles', json_build_array('mkt-listing-reviewer','mkt-grant-approver'),
    'adminGranted', false,
    'humanAuthorization','Human authorized new person 00001481 for real four-eye acceptance preparation',
    'constraints','no approval created; no vote cast; no SoD bypass',
    'source','transactional SQL; no identity provisioning write API exists',
    'sqlSha256', :'sql_sha'
  )::text,
  true
);
COMMIT;
