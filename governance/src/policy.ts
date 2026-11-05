/**
 * 策略模块（M3-2）：RBAC + ABAC 授权检查（轻量实现，起步版）
 * 后续强合规升级 OPA/OpenFGA；当前用 SQL 直查 policy + role_assignment。
 * 语义（蓝图 §9.2）：subject=角色，resource=资产 id 或前缀（* 通配），
 *   action=read|write|execute|*，data_scope=ABAC 数据范围（空/* = 不限）。
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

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
  app.post('/roles/assign', async (req) => {
    const b = req.body as any;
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
