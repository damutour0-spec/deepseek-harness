/**
 * 认证模块（M3-1）：企业微信 OAuth2 SSO + 账号同步
 * 环境变量：WECOM_CORP_ID / WECOM_CORP_SECRET / AUTH_REDIRECT_URI / JWT_SECRET
 */
import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { cookieSecureSuffix, issueToken } from './auth-tokens.js';
import { validateSafeInternalRedirect } from './auth-redirect.js';
import { evaluateSurfaceAccess, isConsoleRoleGateEnabled } from './console-role-gate.js';
import { SINGLE_TENANT_GRANT_ROLES, SINGLE_TENANT_GRANT_CODE, lockRoleTenantSubject, activeTenantsOf } from './policy.js';
import {
  PLATFORM_ADMIN_ROLES, TENANT_ADMIN_ROLES, ROUTE_SECURITY,
  auditRouteAllow, authorizeRouteOrDeny, denyRoute, routeRequestId, parseBoundedLimit,
} from './route-security.js';
// P1-7：Runtime Identity（机器身份）端点。注册放在认证模块内，避免修改禁止范围 `index.ts`。
import { registerRuntimeIdentityRoutes } from './runtime-identity/routes.js';

export { verifyToken } from './auth-tokens.js';

const WECOM_CORP_ID = process.env.WECOM_CORP_ID ?? '';
const WECOM_SECRET = process.env.WECOM_CORP_SECRET ?? '';
const REDIRECT_URI = process.env.AUTH_REDIRECT_URI ?? '';
const OAUTH_COOKIE = 'mfg_oauth_nonce';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

async function wecomAccessToken(): Promise<string> {
  const corpId = process.env.WECOM_CORP_ID ?? WECOM_CORP_ID;
  const corpSecret = process.env.WECOM_CORP_SECRET ?? WECOM_SECRET;
  const url = `https://qyapi.weixin.qq.com/cgi-bin/gettoken?corpid=${corpId}&corpsecret=${corpSecret}`;
  const res = await fetch(url);
  const data = (await res.json()) as { access_token?: string };
  if (!data.access_token) throw new Error('wecom gettoken failed');
  return data.access_token;
}

// 发企业微信应用消息（文本）；未配 WECOM_AGENT_ID 时返回 false（不推送）
export async function sendWecomText(touser: string, content: string): Promise<boolean> {
  const agentId = process.env.WECOM_AGENT_ID;
  if (!agentId) return false;
  try {
    const at = await wecomAccessToken();
    const res = await fetch(`https://qyapi.weixin.qq.com/cgi-bin/message/send?access_token=${at}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ touser, msgtype: 'text', agentid: Number(agentId), text: { content } }),
    });
    const data = (await res.json()) as { errcode?: number };
    return data.errcode === 0;
  } catch {
    return false;
  }
}

export function registerAuth(app: FastifyInstance, pool: Pool) {
  // state 与浏览器 nonce 均只保存散列；回调时一次性消费，阻止重放和登录 CSRF。
  // B-03：安全净化后的 redirect_path 与 state 单次绑定存入 oauth_login_state，并在回调前二次校验。
  app.get('/auth/wecom/login', async (req, reply) => {
    const corpId = process.env.WECOM_CORP_ID ?? WECOM_CORP_ID;
    const corpSecret = process.env.WECOM_CORP_SECRET ?? WECOM_SECRET;
    const redirectUri = process.env.AUTH_REDIRECT_URI ?? REDIRECT_URI;
    if (!corpId || !corpSecret || !redirectUri) return reply.code(503).send({ error: 'wecom_not_configured' });
    const rawRedirect = (req.query as { redirect?: unknown } | undefined)?.redirect;
    let redirectPath: string | null = null;
    if (rawRedirect !== undefined && rawRedirect !== null && String(rawRedirect).trim() !== '') {
      const checked = validateSafeInternalRedirect(rawRedirect);
      if (checked.valid) {
        redirectPath = checked.sanitized;
      } else {
        await pool.query(
          'INSERT INTO authz_log (user_id, resource, action, data_scope, allowed) VALUES ($1,$2,$3,$4,$5)',
          [
            'anonymous',
            'auth:wecom:login',
            'sec.membership.read',
            JSON.stringify({ requestId: routeRequestId(req), reason: checked.reason, stage: 'login' }),
            false,
          ],
        ).catch(() => {});
      }
    }
    const state = randomBytes(32).toString('base64url');
    const nonce = randomBytes(32).toString('base64url');
    await pool.query('DELETE FROM oauth_login_state WHERE expires_at < now() - interval \'1 day\'');
    await pool.query(
      'INSERT INTO oauth_login_state (state_hash,browser_nonce_hash,expires_at,redirect_path) VALUES ($1,$2,now()+interval \'10 minutes\',$3)',
      [hash(state), hash(nonce), redirectPath],
    );
    const oauthSecure = cookieSecureSuffix(process.env, req as any);
    reply.header('set-cookie', `${OAUTH_COOKIE}=${nonce}; HttpOnly; SameSite=Lax; Path=/auth/wecom/callback; Max-Age=600${oauthSecure}`);
    const url =
      `https://open.weixin.qq.com/connect/oauth2/authorize?appid=${corpId}` +
      `&redirect_uri=${encodeURIComponent(redirectUri)}` +
      `&response_type=code&scope=snsapi_base&state=${encodeURIComponent(state)}#wechat_redirect`;
    return reply.redirect(url);
  });

  app.get('/auth/wecom/callback', async (req, reply) => {
    const { code, state } = req.query as { code?: string; state?: string; redirect?: unknown };
    if (!code || !state) return reply.code(400).send({ error: 'missing_code_or_state' });
    const cookies = Object.fromEntries((req.headers.cookie ?? '').split(';').map((part) => part.trim().split('=')).filter(([key, value]) => key && value));
    const nonce = cookies[OAUTH_COOKIE];
    if (!nonce) return reply.code(401).send({ error: 'oauth_browser_binding_missing' });
    const consumed = await pool.query(
      'UPDATE oauth_login_state SET consumed_at=now() WHERE state_hash=$1 AND browser_nonce_hash=$2 AND consumed_at IS NULL AND expires_at>now() RETURNING state_hash, redirect_path',
      [hash(state), hash(nonce)],
    );
    if (!consumed.rows[0]) return reply.code(401).send({ error: 'invalid_or_reused_oauth_state' });
    const at = await wecomAccessToken();
    const uiRes = await fetch(`https://qyapi.weixin.qq.com/cgi-bin/user/getuserinfo?access_token=${at}&code=${code}`);
    const ui = (await uiRes.json()) as { UserId?: string };
    if (!ui.UserId) return reply.code(401).send({ error: 'wecom_auth_failed' });
    await pool.query(`INSERT INTO users (id,name,status) VALUES ($1,$2,'active') ON CONFLICT (id) DO UPDATE SET synced_at=now()`, [ui.UserId, ui.UserId]);
    const user = await pool.query("SELECT status FROM users WHERE id=$1", [ui.UserId]);
    if (user.rows[0]?.status !== 'active') return reply.code(403).send({ error: 'user_not_active' });
    // 登录成功：写 host-only HttpOnly token cookie（不含 Domain=，B-01/B-08 物理隔离独立嵌入子域）
    // PR-B Phase 2：与 pad/embed 统一使用 cookieSecureSuffix（兼看 NODE_ENV/DEPLOYMENT_ENV 与 HTTPS 反代，默认 Secure）
    const secure = cookieSecureSuffix(process.env, req as any);
    reply.header('set-cookie', [
      `${OAUTH_COOKIE}=; HttpOnly; SameSite=Lax; Path=/auth/wecom/callback; Max-Age=0${secure}`,
      `mfg_token=${issueToken(ui.UserId, { claims: { authMethod: 'wecom-sso' } })}; HttpOnly; SameSite=Lax; Path=/; Max-Age=3600${secure}`,
    ]);
    // B-03：仅信任 oauth_login_state 原子消费出的 redirect_path，发送 Location 前二次校验；
    // 未绑定或非法值一律回落 '/' 并写拒绝审计。
    let redirectTo = '/';
    const boundRedirect = consumed.rows[0]?.redirect_path;
    if (typeof boundRedirect === 'string' && boundRedirect.length > 0) {
      const checked = validateSafeInternalRedirect(boundRedirect);
      if (checked.valid) {
        redirectTo = checked.sanitized;
      } else {
        await pool.query(
          'INSERT INTO authz_log (user_id, resource, action, data_scope, allowed) VALUES ($1,$2,$3,$4,$5)',
          [
            ui.UserId,
            'auth:wecom:callback',
            'sec.membership.read',
            JSON.stringify({ requestId: routeRequestId(req), reason: checked.reason, stage: 'callback' }),
            false,
          ],
        ).catch(() => {});
      }
    } else if ((req.query as { redirect?: unknown })?.redirect !== undefined) {
      await pool.query(
        'INSERT INTO authz_log (user_id, resource, action, data_scope, allowed) VALUES ($1,$2,$3,$4,$5)',
        [
          ui.UserId,
          'auth:wecom:callback',
          'sec.membership.read',
          JSON.stringify({ requestId: routeRequestId(req), reason: 'UNBOUND_CALLBACK_REDIRECT_IGNORED', stage: 'callback' }),
          false,
        ],
      ).catch(() => {});
    }
    return reply.redirect(redirectTo);
  });

  app.get('/auth/me', async (req, reply) => {
    if (process.env.AUTH_DISABLED === 'true') {
      const roles = ['admin'];
      return {
        userId: 'dev',
        roles,
        tenantIds: ['default'],
        defaultTenantId: 'default',
        surfaceAccess: evaluateSurfaceAccess(roles),
        consoleRoleGateEnabled: isConsoleRoleGateEnabled(),
      };
    }
    const identity = (req as any).auth;
    if (!identity?.userId) return reply.code(401).send({ error: 'unauthorized' });
    const roles = identity.roles ?? [];
    return {
      userId: identity.userId,
      roles,
      tenantIds: identity.tenantIds ?? [],
      defaultTenantId: identity.defaultTenantId ?? null,
      surfaceAccess: evaluateSurfaceAccess(roles),
      consoleRoleGateEnabled: isConsoleRoleGateEnabled(),
    };
  });

  app.get('/auth/tenants', async (req, reply) => {
    if (process.env.AUTH_DISABLED === 'true') return { items: [{ tenantId: 'default', isDefault: true }] };
    const identity = (req as any).auth;
    if (!identity?.userId) return reply.code(401).send({ error: 'unauthorized' });
    const { rows } = await pool.query(`SELECT ut.tenant_id,ut.is_default,t.code,t.name FROM user_tenants ut
      JOIN tenants t ON t.id=ut.tenant_id WHERE ut.user_id=$1 AND t.status='active' ORDER BY ut.tenant_id`, [identity.userId]);
    return { items: rows.map((row: any) => ({ tenantId: row.tenant_id, isDefault: row.is_default, code: row.code, name: row.name })) };
  });

  /**
   * 成员管理调用者校验（EAAGP-003 S0 高危补丁）：
   *   - 仅真人身份；平台 admin 可管理任意 active 租户；
   *   - 租户级管理角色（tenant-gateway-admin / tenant-admin）只能管理自己 active 成员资格内的目标租户
   *     （一期 role_assignment 无 tenant 维度，因此用 user_tenants 成员资格作为目标租户边界）；
   *   - 目标租户不在调用者成员资格内 → 403 TENANT_MEMBERSHIP_REQUIRED 并写拒绝审计；
   *   - AUTH_DISABLED=true 跳过调用者校验（同 index.ts 注入的 dev admin），目标用户/租户校验仍生效。
   */
  const requireTenantAdmin = async (req: any, reply: any, targetUserId: string, targetTenantId: string): Promise<boolean> => {
    if (process.env.AUTH_DISABLED === 'true') return true;
    const identity = req.auth;
    if (!identity?.userId) { reply.code(401).send({ error: 'unauthorized' }); return false; }
    const roles: string[] = (Array.isArray(identity.roles) ? identity.roles : []).map((role: unknown) => String(role).trim().toLowerCase());
    const platformAdmin = roles.some((role) => PLATFORM_ADMIN_ROLES.includes(role));
    const tenantAdmin = roles.some((role) => TENANT_ADMIN_ROLES.includes(role));
    // 保持既有错误形状（tenant-admin-auth.test.mjs 依赖 error === 'tenant_admin_required'）。
    if (!platformAdmin && !tenantAdmin) { reply.code(403).send({ error: 'tenant_admin_required' }); return false; }
    if (platformAdmin) return true;
    const tenantIds: string[] = Array.isArray(identity.tenantIds) ? identity.tenantIds.filter((id: unknown): id is string => typeof id === 'string' && Boolean(id)) : [];
    if (!targetTenantId || !tenantIds.includes(targetTenantId)) {
      const requestId = routeRequestId(req);
      await pool.query(
        'INSERT INTO authz_log (user_id, resource, action, data_scope, allowed) VALUES ($1,$2,$3,$4,$5)',
        [
          String(identity.userId ?? 'anonymous'),
          `user_tenants:${targetUserId}:${targetTenantId}`,
          'sec.membership.manage',
          JSON.stringify({ requestId, reason: 'TENANT_MEMBERSHIP_REQUIRED', dataScope: { targetUserId, targetTenantId, callerTenantIds: tenantIds } }),
          false,
        ],
      ).catch(() => {});
      return reply.code(403).send({ error: { code: 'TENANT_MEMBERSHIP_REQUIRED', message: 'the caller is not an active member of the target tenant', requestId } });
    }
    return true;
  };
  app.put('/auth/users/:userId/tenants/:tenantId', async (req, reply) => {
    const { userId, tenantId } = req.params as any;
    if (!(await requireTenantAdmin(req, reply, userId, tenantId))) return;
    const isDefault = (req.body as any)?.isDefault === true;
    const target = await pool.query(`SELECT
      (SELECT status FROM users WHERE id=$1) AS user_status,
      (SELECT status FROM tenants WHERE id=$2) AS tenant_status`, [userId, tenantId]);
    if (target.rows[0]?.user_status !== 'active') return reply.code(404).send({ error: 'user_not_active' });
    if (target.rows[0]?.tenant_status !== 'active') return reply.code(404).send({ error: 'tenant_not_active' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // TC-SEC-06 / SEC-05 方案 C 成员侧：持租户级管理角色的用户加入后若有 2 个及以上 active 租户，fail-closed 拒绝。
      // 与 policy.ts POST /roles/assign 对同一 userId 取 pg_advisory_xact_lock，锁内读取角色和成员资格。
      await lockRoleTenantSubject(client, userId);
      // EAAGP-003 S1：role_assignment 已租户化。先按租户收窄「持有租户级管理角色」的判定范围：
      //   - 目标租户（本次要加入的）；
      //   - 调用方仍为成员的租户（tenant_id IN user_tenants，覆盖回填后的历史行）；
      //   - global quarantine 与未回填（NULL）行（fail-closed：仍计为持有）。
      // 不能只按目标租户过滤，否则「在 t1 持 tenant-admin、再加入 t2」的跨租户跨度会漏检。
      const held = await client.query(
        `SELECT role FROM role_assignment WHERE user_id=$1 AND lower(btrim(role)) = ANY($2)
           AND (tenant_id IS NULL OR tenant_id = $3 OR tenant_id = 'global'
                OR tenant_id IN (SELECT tenant_id FROM user_tenants WHERE user_id=$1))`,
        [userId, SINGLE_TENANT_GRANT_ROLES, tenantId],
      );
      if (held.rows.length) {
        const after = new Set([...(await activeTenantsOf(client, userId)), tenantId]);
        if (after.size >= 2) {
          await client.query('ROLLBACK').catch(() => {});
          const auth = (req as any).auth ?? {};
          const requestId = String((req as any).id ?? 'auth');
          await pool.query('INSERT INTO authz_log (user_id, resource, action, data_scope, allowed) VALUES ($1,$2,$3,$4,$5)', [
            String(auth.userId ?? 'anonymous'), `user_tenants:${userId}:${tenantId}`, 'sec.membership.manage',
            JSON.stringify({ requestId, reason: SINGLE_TENANT_GRANT_CODE, dataScope: { targetUserId: userId, tenantId, heldRoles: held.rows.map((r: any) => r.role), activeTenantCountAfter: after.size } }),
            false,
          ]).catch(() => {});
          return reply.code(403).send({ error: { code: SINGLE_TENANT_GRANT_CODE, message: `user holds a tenant-level admin role and would belong to ${after.size} active tenants; phase-1 rule (SEC-05 option C)`, requestId } });
        }
      }
      if (isDefault) await client.query('UPDATE user_tenants SET is_default=false WHERE user_id=$1', [userId]);
      const { rows } = await client.query(`INSERT INTO user_tenants (user_id,tenant_id,is_default) VALUES ($1,$2,$3)
        ON CONFLICT (user_id,tenant_id) DO UPDATE SET is_default=EXCLUDED.is_default RETURNING *`, [userId, tenantId, isDefault]);
      await client.query('COMMIT');
      return rows[0];
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally { client.release(); }
  });
  app.delete('/auth/users/:userId/tenants/:tenantId', async (req, reply) => {
    const { userId, tenantId } = req.params as any;
    if (!(await requireTenantAdmin(req, reply, userId, tenantId))) return;
    const { rows } = await pool.query('DELETE FROM user_tenants WHERE user_id=$1 AND tenant_id=$2 RETURNING *', [userId, tenantId]);
    if (!rows[0]) return reply.code(404).send({ error: 'tenant_membership_not_found' });
    return { userId, tenantId, revoked: true };
  });

  // 同步单个企业微信用户（增量/回调共用）
  async function syncOneUser(at: string, userid: string) {
    const duRes = await fetch(
      `https://qyapi.weixin.qq.com/cgi-bin/user/get?access_token=${at}&userid=${userid}`,
    );
    const du = (await duRes.json()) as {
      userid?: string; name?: string; status?: number; department?: number[];
    };
    const active = (du.status ?? 1) === 1; // 1=已激活；2/4/5=禁用/未激活/退出
    const dept = du.department?.[0]?.toString() ?? null;
    await pool.query(
      `INSERT INTO users (id, name, dept, status) VALUES ($1,$2,$3,$4)
       ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, dept=EXCLUDED.dept,
         status=EXCLUDED.status, synced_at=now()`,
      [userid, du.name ?? userid, dept, active ? 'active' : 'left'],
    );
    return { userid, active, dept };
  }

  // 组织同步：全量（无参数）或增量（userids 数组，来自企业微信变更回调）
  // EAAGP-003 S0 高危补丁：仅平台管理员可触发；允许/拒绝都写 authz_log（sec.identity.sync）；
  // allow 审计写失败 → 503 AUTHORIZATION_UNAVAILABLE，且不启动同步（fail-closed）。
  app.post('/auth/sync', async (req, reply) => {
    if (!(await authorizeRouteOrDeny(pool, ROUTE_SECURITY.authSync, req, reply))) return;
    const rawBody = req.body;
    if (rawBody !== undefined && rawBody !== null && (typeof rawBody !== 'object' || Array.isArray(rawBody))) {
      return denyRoute(pool, ROUTE_SECURITY.authSync, req, reply, { status: 400, code: 'AUTH_SYNC_INVALID', message: 'request body must be a JSON object' });
    }
    const b = (rawBody ?? {}) as any;
    if (b.userids !== undefined && (!Array.isArray(b.userids) || b.userids.some((uid: unknown) => typeof uid !== 'string' || !uid.trim()))) {
      return denyRoute(pool, ROUTE_SECURITY.authSync, req, reply, { status: 400, code: 'AUTH_SYNC_INVALID', message: 'userids must be an array of non-empty strings' });
    }
    const userids = Array.isArray(b.userids) ? (b.userids as string[]).map((uid) => uid.trim()) : undefined;
    const mode = userids ? 'incremental' : 'full';
    const audited = await auditRouteAllow(pool, ROUTE_SECURITY.authSync, req, {
      reason: 'PLATFORM_ADMIN', resource: 'org_sync_run:*', dataScope: { mode, requestedUserCount: userids?.length ?? null },
    });
    if (!audited) {
      return reply.code(503).send({ error: { code: 'AUTHORIZATION_UNAVAILABLE', message: 'audit persistence unavailable; identity sync not started', requestId: routeRequestId(req) } });
    }
    const run = await pool.query('INSERT INTO org_sync_run (mode) VALUES ($1) RETURNING id', [mode]);
    const runId = run.rows[0].id;
    let departments = 0;
    let deactivated = 0;
    const seen = new Set<string>();

    try {
      const at = await wecomAccessToken();

      if (userids) {
        // 增量：只同步回调里变化的 userid
        for (const uid of userids) {
          const r = await syncOneUser(at, uid);
          seen.add(r.userid);
          if (!r.active) {
            await pool.query('DELETE FROM role_assignment WHERE user_id=$1', [r.userid]);
            deactivated += 1;
          }
        }
      } else {
        // 全量：拉部门 → 成员
        const deptRes = await fetch(
          `https://qyapi.weixin.qq.com/cgi-bin/department/list?access_token=${at}`,
        );
        const deptData = (await deptRes.json()) as { department?: { id: number; name: string }[] };
        const dl = deptData.department ?? [];
        departments = dl.length;
        for (const d of dl) {
          const ulRes = await fetch(
            `https://qyapi.weixin.qq.com/cgi-bin/user/simplelist?access_token=${at}&department_id=${d.id}`,
          );
          const ul = (await ulRes.json()) as { userlist?: { userid: string }[] };
          for (const u of ul.userlist ?? []) {
            seen.add(u.userid);
            await syncOneUser(at, u.userid);
          }
        }

        // 全量离职吊销：本次名单之外的 active 用户置 left 并删角色
        const { rows: existing } = await pool.query("SELECT id FROM users WHERE status='active'");
        for (const u of existing as { id: string }[]) {
          if (!seen.has(u.id)) {
            await pool.query("UPDATE users SET status='left' WHERE id=$1", [u.id]);
            await pool.query('DELETE FROM role_assignment WHERE user_id=$1', [u.id]);
            deactivated += 1;
          }
        }
      }

      await pool.query(
        'UPDATE org_sync_run SET departments=$2, users=$3, deactivated=$4, finished_at=now() WHERE id=$1',
        [runId, departments, seen.size, deactivated],
      );
      return { runId, mode, departments, users: seen.size, deactivated };
    } catch (e: any) {
      await pool.query('UPDATE org_sync_run SET error=$2, finished_at=now() WHERE id=$1', [runId, e.message]);
      throw e;
    }
  });

  // 单用户吊销（配合企业微信「成员删除」回调，实现即时吊销）
  // EAAGP-003 S0 高危补丁：仅平台管理员；目标用户必须存在且为 active（404 RESOURCE_NOT_FOUND）；
  // allow/deny 都写 authz_log；allow 审计失败 → 503 且不执行吊销（fail-closed）。
  app.post('/auth/revoke', async (req, reply) => {
    if (!(await authorizeRouteOrDeny(pool, ROUTE_SECURITY.authRevoke, req, reply))) return;
    const rawBody = req.body;
    if (rawBody !== undefined && rawBody !== null && (typeof rawBody !== 'object' || Array.isArray(rawBody))) {
      return denyRoute(pool, ROUTE_SECURITY.authRevoke, req, reply, { status: 400, code: 'AUTH_REVOKE_INVALID', message: 'request body must be a JSON object' });
    }
    const b = (rawBody ?? {}) as any;
    const userId = typeof b.userId === 'string' ? b.userId.trim() : '';
    if (!userId) {
      return denyRoute(pool, ROUTE_SECURITY.authRevoke, req, reply, { status: 400, code: 'AUTH_REVOKE_INVALID', message: 'userId is required' });
    }
    const target = await pool.query('SELECT status FROM users WHERE id=$1', [userId]);
    if (target.rows[0]?.status !== 'active') {
      return denyRoute(pool, ROUTE_SECURITY.authRevoke, req, reply,
        { status: 404, code: 'RESOURCE_NOT_FOUND', message: 'target user is not an active identity' },
        { targetUserId: userId, resource: `user:${userId}`, dataScope: { targetUserId: userId } });
    }
    const audited = await auditRouteAllow(pool, ROUTE_SECURITY.authRevoke, req, {
      reason: 'PLATFORM_ADMIN', resource: `user:${userId}`, dataScope: { targetUserId: userId },
    });
    if (!audited) {
      return reply.code(503).send({ error: { code: 'AUTHORIZATION_UNAVAILABLE', message: 'audit persistence unavailable; revoke not executed', requestId: routeRequestId(req) } });
    }
    await pool.query("UPDATE users SET status='left' WHERE id=$1", [userId]);
    await pool.query('DELETE FROM role_assignment WHERE user_id=$1', [userId]);
    return { userId, revoked: true };
  });

  // 同步批次记录
  // EAAGP-003 S0 高危补丁：仅平台管理员；limit 显式校验（默认 50，上限 500）。
  app.get('/auth/sync-runs', async (req, reply) => {
    if (!(await authorizeRouteOrDeny(pool, ROUTE_SECURITY.syncRuns, req, reply))) return;
    const { limit } = (req.query ?? {}) as { limit?: unknown };
    const parsedLimit = parseBoundedLimit(limit, { defaultValue: 50, max: 500 });
    if (parsedLimit === null) {
      return denyRoute(pool, ROUTE_SECURITY.syncRuns, req, reply, { status: 400, code: 'SYNC_RUNS_QUERY_INVALID', message: 'limit must be an integer between 1 and 500' });
    }
    const { rows } = await pool.query('SELECT * FROM org_sync_run ORDER BY id DESC LIMIT $1', [parsedLimit]);
    return rows;
  });

  /**
   * P1-7 Runtime Identity（RIT）端点：POST /api/v1/runtime/identity/token、
   * GET /api/v1/runtime/identity/keys、POST /api/v1/runtime/identity/revoke。
   *
   * 为什么在这里注册（不是 index.ts）：本卡硬约束禁止修改 `index.ts`，但 RIT 是生产
   * 必须可达的认证端点；认证模块同时承担 human SSO 与 machine identity，语义一致。
   * 三个端点各自做主体校验（节点 mTLS / 服务身份 / 管理员）与审计，不复用 human JWT 会话。
   */
  registerRuntimeIdentityRoutes(app, pool);
}
