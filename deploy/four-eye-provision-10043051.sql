-- 四眼真实验收第三审批人账号变更：00001481（曾宇，旧）→ 10043051（郑茂，新）
-- 授权：Human（2026-12-02，四眼第三审批人账号由 00001481 改为 10043051；其他不变）
-- 边界：不创建审批、不投票、不删除 users/审计历史；不授予 admin；不改 gate/env/代码
-- 执行：EAAGP 执行 Agent；生产无“身份供给”写 API，故以事务化 SQL 执行，前后快照见 docs/ops/four-eye-account-10043051.md
BEGIN;
SET LOCAL statement_timeout = '15s';

-- 1) 新身份：name/dept 来自 2026-12-02 企业微信只读 user/get（郑茂 / 778）
INSERT INTO users (id, name, dept, status, synced_at)
VALUES ('10043051', '郑茂', '778', 'active', now())
ON CONFLICT (id) DO UPDATE
  SET name = EXCLUDED.name,
      dept = EXCLUDED.dept,
      status = 'active',
      synced_at = now();

-- 2) 租户成员：tenant-a 且为默认租户（认证钩子按默认租户读取角色）
UPDATE user_tenants SET is_default = false
 WHERE user_id = '10043051' AND is_default = true AND tenant_id <> 'tenant-a';

INSERT INTO user_tenants (user_id, tenant_id, is_default)
VALUES ('10043051', 'tenant-a', true)
ON CONFLICT (user_id, tenant_id) DO UPDATE SET is_default = true;

-- 3) 审批角色：listing 审核 + grant 审批；不授予 admin
INSERT INTO role_assignment (user_id, role, tenant_id)
VALUES ('10043051', 'mkt-listing-reviewer', 'tenant-a'),
       ('10043051', 'mkt-grant-approver', 'tenant-a')
ON CONFLICT (user_id, role) DO UPDATE SET tenant_id = EXCLUDED.tenant_id;

-- 4) 旧账号停用：保留 users 行、user_tenants 行与历史审计；撤销审批角色（数据模型用 status='left' 表示非 active）
UPDATE users SET status = 'left', synced_at = now()
 WHERE id = '00001481' AND status <> 'left';

DELETE FROM role_assignment
 WHERE user_id = '00001481'
   AND role IN ('mkt-listing-reviewer', 'mkt-grant-approver');

-- 5) 运维审计：authz_log（actor 固定为 Agent，不冒用真人）
INSERT INTO authz_log (user_id, resource, action, data_scope, allowed)
VALUES (
  'ops.eaagp-exec-agent',
  'user:10043051',
  'sec.identity.provision',
  json_build_object(
    'reason','FOUR_EYE_THIRD_APPROVER_ACCOUNT_CHANGE',
    'targetUserId','10043051',
    'replacesUserId','00001481',
    'tenantId','tenant-a',
    'roles', json_build_array('mkt-listing-reviewer','mkt-grant-approver'),
    'adminGranted', false,
    'upstream','wecom user/get 2026-12-02: name=郑茂 status=1 department=[778] (visible via 192 subtree)',
    'humanAuthorization','Human authorized changing the four-eye third approver account from 00001481 to 10043051 on 2026-12-02; all other parameters unchanged',
    'constraints','no approval created; no vote cast; no SoD bypass; old user row and audit retained',
    'source','transactional SQL; no identity provisioning write API exists',
    'sqlSha256', :'sql_sha'
  )::text,
  true
);

INSERT INTO authz_log (user_id, resource, action, data_scope, allowed)
VALUES (
  'ops.eaagp-exec-agent',
  'user:00001481',
  'sec.identity.reassign',
  json_build_object(
    'reason','FOUR_EYE_THIRD_APPROVER_ACCOUNT_CHANGE',
    'targetUserId','00001481',
    'replacedByUserId','10043051',
    'statusBefore','active',
    'statusAfter','left',
    'rolesRevoked', json_build_array('mkt-listing-reviewer','mkt-grant-approver'),
    'tenantRetained','tenant-a (membership retained for traceability; roles revoked)',
    'approvalDecisions', 0,
    'humanAuthorization','Human authorized changing the four-eye third approver account from 00001481 to 10043051 on 2026-12-02; all other parameters unchanged',
    'constraints','no approval created; no vote cast; no approval/decision/audit deleted',
    'source','transactional SQL; no identity provisioning write API exists',
    'sqlSha256', :'sql_sha'
  )::text,
  true
);
COMMIT;
