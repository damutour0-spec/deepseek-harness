/**
 * 策略模块（M3-2）：RBAC + ABAC 授权检查（轻量实现，起步版）
 * 后续强合规升级 OPA/OpenFGA；当前用 SQL 直查 policy + role_assignment。
 * 语义（蓝图 §9.2）：subject=角色，resource=资产 id 或前缀（* 通配），
 *   action=read|write|execute|*，data_scope=ABAC 数据范围（空/* = 不限）。
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

/**
 * TC-D3-SEC-05 方案 C 授予侧校验（Manager 2026-11-13 17:37 裁定、18:54 指派；SEC-03 对账 §11 第 2 条）。
 * 授予租户级网关管理角色（正式名 tenant-gateway-admin，旧名 alias tenant-admin）时，被授予用户必须恰好属于一个租户：
 *   - 成员资格口径同 index.ts 认证钩子：user_tenants JOIN tenants，只计 status='active' 的租户，按 tenant_id 去重；
 *   - 0 个、多个、userId 缺失或查询失败（无法判定）一律 fail-closed，403 TENANT_ADMIN_SINGLE_TENANT_REQUIRED
 *     （与 gateway.ts 使用侧同一错误码），不写 role_assignment；
 *   - 拒绝写 authz_log（action 为注册表 canonical sec.role.grant，data_scope 为 {requestId, reason, dataScope} JSON，
 *     写法同 gateway.ts auditDecision）；审计写失败不吞掉原始拒绝。
 * 权限点 gateway.rules.write（canonical sec.gatewayrules.manage）目前没有授予入口：认证钩子不填 auth.permissions，
 * role_assignment 只产生 auth.roles，所以本处只校验角色授予。成员资格在授予后变化由 gateway.ts 使用侧兜底。
 * AUTH_DISABLED 口径（Manager 2026-11-13 19:26；SEC-05 §14）：
 *   - 本段单租户校验不读取 AUTH_DISABLED，授予路径没有按该开关绕过检查的分支，因此 AUTH_DISABLED=true 时同样生效（本文件已实现）。
 *   - 调用者身份检查跟随 auth.ts:102 requireTenantAdmin：AUTH_DISABLED 下跳过。该模式没有真实身份，生产环境禁止启用。
 *   - 禁止自授（包括 AUTH_DISABLED 注入的 dev 身份，见 index.ts:72）、目标用户有效性、审计与事务在 AUTH_DISABLED 下仍然生效。这三项的代码实现属 TC-SEC-06，不在本文件本期改动范围内。
 */
export const SINGLE_TENANT_GRANT_ROLES = ['tenant-gateway-admin', 'tenant-admin'];
export const SINGLE_TENANT_GRANT_CODE = 'TENANT_ADMIN_SINGLE_TENANT_REQUIRED';
const ROLE_GRANT_AUDIT_ACTION = 'sec.role.grant';

export const isSingleTenantGrantRole = (role: unknown): boolean =>
  typeof role === 'string' && SINGLE_TENANT_GRANT_ROLES.includes(role.trim().toLowerCase());

async function singleTenantGrantDenial(pool: Pool, req: any, userId: unknown, role: string) {
  const requestId = String(req?.id ?? 'policy');
  let memberTenantCount: number | null = null;
  let message: string;
  if (typeof userId !== 'string' || !userId.trim()) {
    message = 'target userId is required; tenant membership cannot be determined (fail-closed)';
  } else {
    try {
      const { rows } = await pool.query(`SELECT ut.tenant_id FROM user_tenants ut
        JOIN tenants t ON t.id=ut.tenant_id WHERE ut.user_id=$1 AND t.status='active'`, [userId]);
      memberTenantCount = new Set(rows.map((row: any) => row?.tenant_id).filter((id: unknown) => typeof id === 'string' && id)).size;
      if (memberTenantCount === 1) return null;
      message = `role ${role} requires the target user to belong to exactly one tenant (found ${memberTenantCount}); phase-1 rule (SEC-05 option C)`;
    } catch {
      message = 'tenant membership lookup failed; grant denied (fail-closed)';
    }
  }
  const auth = req?.auth ?? {};
  await pool.query(
    'INSERT INTO authz_log (user_id, resource, action, data_scope, allowed) VALUES ($1,$2,$3,$4,$5)',
    [
      String(auth.userId ?? auth.serviceId ?? auth.nodeId ?? 'anonymous'),
      `role_assignment:${typeof userId === 'string' && userId ? userId : 'unknown'}`,
      ROLE_GRANT_AUDIT_ACTION,
      JSON.stringify({ requestId, reason: SINGLE_TENANT_GRANT_CODE, dataScope: { targetUserId: typeof userId === 'string' ? userId : null, role, memberTenantCount } }),
      false,
    ],
  ).catch(() => {});
  return { error: { code: SINGLE_TENANT_GRANT_CODE, message, requestId } };
}

export function registerPolicy(app: FastifyInstance, pool: Pool) {
  // 添加权限策略（subject=角色）
  app.post('/policy', async (req) => {
    const b = req.body as any;
    const { rows } = await pool.query(
      `INSERT INTO policy (subject, resource, action, data_scope, effect)
       VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [b.subject, b.resource, b.action, b.dataScope ?? null, b.effect ?? 'allow'],
    );
    return rows[0];
  });

  // 用户 → 角色 分配
  app.post('/roles/assign', async (req, reply) => {
    const b = req.body as any;
    // TC-D3-SEC-05 方案 C 授予侧：租户级网关管理角色只能授予恰好属于一个租户的用户（fail-closed）。
    if (isSingleTenantGrantRole(b?.role)) {
      const denial = await singleTenantGrantDenial(pool, req, b?.userId, String(b.role).trim());
      if (denial) return reply.code(403).send(denial);
    }
    const { rows } = await pool.query(
      'INSERT INTO role_assignment (user_id, role) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING *',
      [b.userId, b.role],
    );
    return rows[0] ?? { note: 'already-assigned' };
  });

  // 查询用户角色
  app.get('/roles/:user', async (req) => {
    const { user } = req.params as { user: string };
    const { rows } = await pool.query('SELECT role FROM role_assignment WHERE user_id=$1', [user]);
    return rows.map((r: any) => r.role);
  });

  // 授权检查（RBAC + ABAC）
  app.get('/authz/check', async (req) => {
    const { user, resource, action, scope } = req.query as {
      user?: string; resource?: string; action?: string; scope?: string;
    };
    if (!user || !resource || !action) {
      return { allowed: false, reason: 'missing_params', user, resource, action };
    }
    const { rows: roleRows } = await pool.query('SELECT role FROM role_assignment WHERE user_id=$1', [user]);
    const roles = roleRows.map((r: any) => r.role);

    let allowed = false;
    if (roles.length > 0) {
      const { rows } = await pool.query(
        `SELECT 1 FROM policy
         WHERE subject = ANY($1)
           AND $2 LIKE replace(resource, '*', '%')
           AND (action = '*' OR action = $3)
           AND (data_scope IS NULL OR data_scope = '*' OR data_scope = $4)
           AND effect = 'allow'
         LIMIT 1`,
        [roles, resource, action, scope ?? null],
      );
      allowed = rows.length > 0;
    }

    // 审计：记录授权决策（谁/资源/动作/范围/允许与否）
    await pool.query(
      'INSERT INTO authz_log (user_id, resource, action, data_scope, allowed) VALUES ($1,$2,$3,$4,$5)',
      [user, resource, action, scope ?? null, allowed],
    );
    return { allowed, user, roles, resource, action, scope: scope ?? null };
  });
}
