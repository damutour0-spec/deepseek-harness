/**
 * PR-B Phase 1（OQ-01=A / OQ-07=B / B-03）：IM 模式 A 深链验证与单链撤销路由。
 *
 * 严格约束：
 *   - ZERO 公网回调/webhook 路由（不挂载 /api/v1/im/webhooks/*，访问返回 404）；
 *   - 仅读 approvals 校验租户归属与存在性，绝不写 approvals/approval_decisions/approval_nonce（E-8 守卫）；
 *   - 每次深链打开（成功或拒绝）都将 link jti 写入 authz_log.data_scope；
 *   - IM_ADAPTER_ENABLED=false（默认）时全部返回 503 IM_ADAPTER_DISABLED（Kill-Switch）。
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { SEC_APPROVAL_ADMIN_ROLES, SEC_APPROVAL_APPROVER_ROLES } from '../sec-approval-kinds.js';
import {
  ROUTE_SECURITY,
  authorizeRouteOrDeny,
  routeActor,
  routeRequestId,
  writeRouteAudit,
} from '../route-security.js';
import { isImAdapterEnabled, resolveAndAssertImConfig } from './config.js';
import { verifyImDeepLink } from './deep-link.js';

const APPROVAL_READ_ROLES = new Set<string>([
  ...SEC_APPROVAL_ADMIN_ROLES,
  ...Object.values(SEC_APPROVAL_APPROVER_ROLES),
]);

export function registerImRoutes(app: FastifyInstance, pool: Pool): void {
  // 模式 A：受认证内网审批深链校验端点（lt 仅做收件人/租户/撤销绑定校验，绝不替代 SSO 认证）
  app.get('/api/v1/im/deep-links/verify', async (req, reply) => {
    const requestId = routeRequestId(req);
    if (!isImAdapterEnabled()) {
      return reply.code(503).send({
        error: { code: 'IM_ADAPTER_DISABLED', message: 'IM adapter is disabled', requestId },
      });
    }
    const auth = (req as any).auth;
    if (!auth?.userId) {
      return reply.code(401).send({ error: { code: 'AUTHENTICATION_REQUIRED', message: 'human SSO session is required', requestId } });
    }
    const query = (req.query ?? {}) as { approvalId?: unknown; lt?: unknown };
    const approvalId = typeof query.approvalId === 'string' ? query.approvalId.trim() : '';
    const lt = typeof query.lt === 'string' ? query.lt.trim() : '';
    if (!approvalId || !lt) {
      return reply.code(400).send({ error: { code: 'IM_LINK_PARAMS_REQUIRED', message: 'approvalId and lt are required', requestId } });
    }

    let config;
    try {
      config = resolveAndAssertImConfig();
    } catch {
      return reply.code(503).send({ error: { code: 'IM_CONFIG_INVALID', message: 'IM configuration is unavailable', requestId } });
    }

    const roles: string[] = Array.isArray(auth.roles)
      ? auth.roles.map((r: unknown) => String(r).trim().toLowerCase())
      : [];
    const tenantIds: string[] = Array.isArray(auth.tenantIds)
      ? auth.tenantIds.filter((t: unknown): t is string => typeof t === 'string' && Boolean(t))
      : [];
    const selectedTenant = typeof auth.defaultTenantId === 'string' && auth.defaultTenantId
      ? auth.defaultTenantId
      : (tenantIds[0] ?? '');

    const verification = await verifyImDeepLink(lt, {
      expectedApprovalId: approvalId,
      expectedTenantId: selectedTenant,
      expectedUserId: String(auth.userId),
      linkSigningKeys: config.linkSigningKeys,
      uidBindingKeys: config.uidBindingKeys,
      isJtiRevoked: async (jti) => {
        const res = await pool.query('SELECT 1 FROM im_link_revocation WHERE jti=$1', [jti]);
        return res.rows.length > 0;
      },
    });

    const jti = verification.payload?.jti ?? null;
    if (!verification.valid || !verification.payload) {
      await writeRouteAudit(pool, {
        actor: routeActor(auth),
        resource: `approval:${approvalId}`,
        action: 'sec.approval.read',
        requestId,
        reason: verification.reason ?? 'IM_LINK_INVALID',
        allowed: false,
        dataScope: { channel: 'im-deep-link', jti, approvalId },
      });
      return reply.code(403).send({
        error: { code: verification.reason ?? 'IM_LINK_INVALID', message: 'IM deep link verification failed', requestId },
      });
    }

    // 实时校验审批角色（员工离职由全局门拦截，角色撤销在此实时拦截，闭环 E1-IM-09）
    if (!roles.some((r) => APPROVAL_READ_ROLES.has(r))) {
      await writeRouteAudit(pool, {
        actor: routeActor(auth),
        resource: `approval:${approvalId}`,
        action: 'sec.approval.read',
        requestId,
        reason: 'APPROVAL_ROLE_REQUIRED',
        allowed: false,
        dataScope: { channel: 'im-deep-link', jti, approvalId, tenantId: selectedTenant },
      });
      return reply.code(403).send({
        error: { code: 'APPROVAL_ROLE_REQUIRED', message: 'an approval role is required to open this approval link', requestId },
      });
    }

    // 只读核验 SEC v2 审批单存在且归属当前租户（E-8：不写任何审批表）
    const { rows } = await pool.query(
      'SELECT id, tenant_id, status FROM approvals WHERE id=$1 AND tenant_id=$2',
      [approvalId, selectedTenant],
    );
    if (!rows[0]) {
      await writeRouteAudit(pool, {
        actor: routeActor(auth),
        resource: `approval:${approvalId}`,
        action: 'sec.approval.read',
        requestId,
        reason: 'APPROVAL_NOT_FOUND_OR_TENANT_MISMATCH',
        allowed: false,
        dataScope: { channel: 'im-deep-link', jti, approvalId, tenantId: selectedTenant },
      });
      return reply.code(404).send({
        error: { code: 'APPROVAL_NOT_FOUND', message: 'approval not found in current tenant', requestId },
      });
    }

    const audited = await writeRouteAudit(pool, {
      actor: routeActor(auth),
      resource: `approval:${approvalId}`,
      action: 'sec.approval.read',
      requestId,
      reason: 'IM_DEEP_LINK_VERIFIED',
      allowed: true,
      dataScope: { channel: 'im-deep-link', jti, approvalId, tenantId: selectedTenant },
    });
    if (!audited) {
      return reply.code(503).send({
        error: { code: 'AUTHORIZATION_UNAVAILABLE', message: 'audit persistence unavailable', requestId },
      });
    }

    return {
      verified: true,
      approvalId,
      tenantId: selectedTenant,
      jti,
      approvalStatus: rows[0].status,
      expiresAt: new Date(verification.payload.exp * 1000).toISOString(),
    };
  });

  // 事故应急单链撤销（B-03：按 jti 拉黑）
  app.post('/api/v1/im/deep-links/:jti/revoke', async (req, reply) => {
    const requestId = routeRequestId(req);
    if (!isImAdapterEnabled()) {
      return reply.code(503).send({
        error: { code: 'IM_ADAPTER_DISABLED', message: 'IM adapter is disabled', requestId },
      });
    }
    if (!(await authorizeRouteOrDeny(pool, ROUTE_SECURITY.imDeepLinkRevoke, req, reply))) return;
    const jti = String((req.params as { jti?: string })?.jti ?? '').trim();
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(jti)) {
      return reply.code(400).send({ error: { code: 'IM_LINK_JTI_INVALID', message: 'invalid jti format', requestId } });
    }
    const auth = (req as any).auth ?? {};
    const tenantId = String(auth.defaultTenantId ?? auth.tenantIds?.[0] ?? 'default');
    const reason = typeof (req.body as { reason?: unknown } | undefined)?.reason === 'string'
      ? String((req.body as { reason: string }).reason).trim().slice(0, 120) || 'REVOKED'
      : 'REVOKED';
    await pool.query(
      `INSERT INTO im_link_revocation (jti, tenant_id, revoked_by, reason)
       VALUES ($1,$2,$3,$4) ON CONFLICT (jti) DO NOTHING`,
      [jti, tenantId, routeActor(auth), reason],
    );
    await writeRouteAudit(pool, {
      actor: routeActor(auth),
      resource: `im-link:${jti}`,
      action: 'sec.lease.revoke',
      requestId,
      reason: 'IM_LINK_REVOKED',
      allowed: true,
      dataScope: { jti, tenantId },
    });
    return { jti, revoked: true };
  });
}
