/**
 * TC-P1-IMPL-MKT-01：UsageGrant HTTP API（T4-MKT S2）。
 *
 * 前缀：/api/v1/market/agent-grants（usage-grant-contract.md §6 G-01～G-06）
 * 错误包络：{error:{code,message,requestId,details?}}；列表 {items,nextCursor}。
 *
 * 路由：
 *   POST   /api/v1/market/agent-grants                           G-01 创建草稿（mkt.grant.request，Idempotency-Key 必填）
 *   GET    /api/v1/market/agent-grants                           G-02 列表（mkt.grant.read）
 *   GET    /api/v1/market/agent-grants/{grantId}                 G-03 详情（mkt.grant.read 或申请人本人）
 *   POST   /api/v1/market/agent-grants/{grantId}/submit          G-04 提交审批（mkt.grant.request，K2：每次换新 Idempotency-Key）
 *   POST   /api/v1/market/agent-grants/{grantId}/revoke          G-05 撤销（mkt.grant.revoke，幂等）
 *   POST   /api/v1/market/agent-grants/{grantId}/expire          G-06 到期（mkt.grant.manage，内部）
 *   POST   /api/v1/market/agent-grants/{grantId}/activate        过渡入口：消费 SEC 决策事实后置 ACTIVE（mkt.grant.manage）
 *
 * 说明：activate 不是新契约，而是 `approval.decided.v1` 事件消费者落地前的同步过渡入口
 *   （sec-approval-api-contract.md §10 要求 ACTIVE 只能由回执/事实消费者写入）。事件接线 NOT RUN。
 * 权限：一期生产认证钩子不填 auth.permissions；实际按 roles=['admin'] 或注入的 actions 生效。
 *   mkt.grant.* 已在 EAAGP-003 action-registry 中 status=active（与 S1 listing 注释里的 proposed 不同）。
 */
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { approvalContextFromRequest, isApprovalError } from '../sec-approvals.js';
import { projectApplicationFromGrant } from './application.js';
import { registerMarketLifecycleApi } from './lifecycle-api.js';
import {
  activateGrant,
  createGrant,
  expireGrant,
  getGrant,
  grantFail,
  isGrantFailure,
  isMarketGrantEnabled,
  listGrants,
  revokeGrant,
  submitGrant,
  type GrantFailure,
  type GrantView,
} from './grant.js';

export const GRANT_ACTIONS = {
  request: 'mkt.grant.request',
  read: 'mkt.grant.read',
  revoke: 'mkt.grant.revoke',
  manage: 'mkt.grant.manage',
} as const;

export type GrantApiOptions = {
  enabled?: () => boolean;
};

type GrantAuth = {
  userId?: string;
  roles?: string[];
  permissions?: string[];
  actions?: string[];
  tenantIds?: string[];
  defaultTenantId?: string | null;
  serviceId?: string;
  nodeId?: string;
};

const authDisabled = () => process.env.AUTH_DISABLED === 'true';
const authOf = (req: FastifyRequest): GrantAuth => ((req as FastifyRequest & { auth?: GrantAuth }).auth ?? {});
const requestIdOf = (req: FastifyRequest): string => String((req as any).id ?? req.headers['x-request-id'] ?? randomUUID());

function sendError(reply: FastifyReply, req: FastifyRequest, error: GrantFailure) {
  const body: { error: { code: string; message: string; requestId: string; details?: unknown } } = {
    error: { code: error.code, message: error.message, requestId: requestIdOf(req) },
  };
  if (error.details !== undefined) body.error.details = error.details;
  return reply.code(error.status).send(body);
}

function hasAction(req: FastifyRequest, action: string): boolean {
  if (authDisabled()) return true;
  const auth = authOf(req);
  if ((Array.isArray(auth.roles) ? auth.roles : []).includes('admin')) return true;
  const held = [...(auth.actions ?? []), ...(auth.permissions ?? [])];
  return held.includes(action);
}

function requireAction(req: FastifyRequest, action: string): void {
  if (!hasAction(req, action)) {
    throw grantFail(403, 'AUTHZ_DENIED', `missing action ${action}`);
  }
}

function requireHumanActor(req: FastifyRequest): string {
  if (authDisabled()) return 'dev';
  const auth = authOf(req);
  if (auth.serviceId || auth.nodeId) {
    throw grantFail(403, 'HUMAN_ONLY', 'UsageGrant changes require a human principal; service/node identities are rejected');
  }
  if (!auth.userId) throw grantFail(401, 'HUMAN_IDENTITY_REQUIRED', 'an authenticated human principal is required');
  return auth.userId;
}

function resolveTenant(req: FastifyRequest, requested?: unknown): string {
  if (authDisabled()) return typeof requested === 'string' && requested ? requested : 'default';
  const auth = authOf(req);
  const allowed = Array.isArray(auth.tenantIds) ? auth.tenantIds.filter((item) => typeof item === 'string' && item) : [];
  const candidate = typeof requested === 'string' && requested
    ? requested
    : auth.defaultTenantId ?? allowed[0] ?? null;
  if (!candidate || !allowed.includes(candidate)) {
    throw grantFail(403, 'AUTHZ_DENIED', 'tenant is missing or not in the caller\'s membership');
  }
  return candidate;
}

function idempotencyKeyOf(req: FastifyRequest, body: any, required: boolean): string | null {
  const header = req.headers['idempotency-key'];
  const fromHeader = Array.isArray(header) ? header[0] : header;
  const fromBody = body?.idempotencyKey;
  if (fromHeader !== undefined && fromBody !== undefined && fromBody !== null && String(fromHeader) !== String(fromBody)) {
    throw grantFail(400, 'IDEMPOTENCY_KEY_CONFLICT', 'Idempotency-Key header and body.idempotencyKey differ');
  }
  const key = fromHeader ?? fromBody;
  if (key === undefined || key === null || String(key).trim() === '') {
    if (required) {
      throw grantFail(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key is required; every submit uses a new key (K2)');
    }
    return null;
  }
  return String(key).trim();
}

function assertWritesEnabled(enabled: () => boolean): void {
  if (!enabled()) throw grantFail(403, 'FEATURE_DISABLED', 'market.grant.enabled is off; write APIs are unavailable');
}

export function registerGrantApi(app: FastifyInstance, pool: Pool, options: GrantApiOptions = {}): void {
  const enabled = options.enabled ?? (() => isMarketGrantEnabled());

  /**
   * P1-6：Grant 状态迁移后的 Application 投影补偿（幂等）。
   * 读模型本身按 Grant/Approval 事实派生 effectiveStatus，因此投影失败不会造成越权，
   * 只影响落库 status 的及时性；失败只记 warn，不改变已提交的 Grant 命令结果。
   */
  async function projectApplication(req: FastifyRequest, grant: GrantView): Promise<void> {
    if (!grant.applicationId) return;
    try {
      await projectApplicationFromGrant(pool, approvalContextFromRequest(req, pool), {
        tenantId: grant.tenantId,
        grantId: grant.grantId,
      });
    } catch (error) {
      (req as any).log?.warn?.(
        { err: (error as Error)?.message ?? String(error), grantId: grant.grantId, applicationId: grant.applicationId },
        'P1-6: application projection after grant command failed; read path derives status from grant facts',
      );
    }
  }

  app.post('/api/v1/market/agent-grants', async (req, reply) => {
    try {
      assertWritesEnabled(enabled);
      requireAction(req, GRANT_ACTIONS.request);
      const body = (req.body ?? {}) as any;
      const actor = requireHumanActor(req);
      const tenantId = resolveTenant(req, body.tenantId);
      const idempotencyKey = idempotencyKeyOf(req, body, true)!;
      const result = await createGrant(pool, approvalContextFromRequest(req, pool), {
        tenantId,
        listingId: body.listingId,
        revisionNo: body.revisionNo,
        revisionDigest: body.revisionDigest ?? null,
        subject: body.subject ?? {},
        allowedCapabilities: body.allowedCapabilities,
        environmentConstraints: body.environmentConstraints,
        purpose: body.purpose,
        expiresAt: body.expiresAt ?? null,
        idempotencyKey,
        requestedBy: {
          userId: actor,
          displayName: body.requestedBy?.displayName ?? null,
          orgPositionIds: Array.isArray(body.requestedBy?.orgPositionIds) ? body.requestedBy.orgPositionIds : [],
        },
      });
      if (result.idempotentReplay) reply.header('Idempotent-Replay', 'true');
      return reply.code(result.idempotentReplay ? 200 : 201).send(result.grant);
    } catch (error) {
      return respondFailure(reply, req, error);
    }
  });

  app.get('/api/v1/market/agent-grants', async (req, reply) => {
    try {
      requireAction(req, GRANT_ACTIONS.read);
      const query = req.query as { tenantId?: string; status?: string; subject?: string; listingId?: string; cursor?: string; limit?: string };
      const tenantId = resolveTenant(req, query.tenantId);
      const limit = Math.min(Math.max(Number(query.limit ?? 50), 1), 200);
      const page = await listGrants(pool, {
        tenantId,
        status: query.status ?? null,
        subjectOrgPositionId: query.subject ?? null,
        listingId: query.listingId ?? null,
        cursor: query.cursor ?? null,
        limit,
      });
      return { items: page.items, nextCursor: page.nextCursor };
    } catch (error) {
      return respondFailure(reply, req, error);
    }
  });

  app.get('/api/v1/market/agent-grants/:grantId', async (req, reply) => {
    try {
      const { grantId } = req.params as { grantId: string };
      const tenantId = resolveTenant(req, (req.query as any)?.tenantId);
      const grant = await getGrant(pool, { tenantId, grantId });
      if (!grant) throw grantFail(404, 'GRANT_NOT_FOUND', 'grant not found');
      const actor = authOf(req).userId;
      if (!hasAction(req, GRANT_ACTIONS.read) && actor !== grant.requestedBy.userId) {
        // 不泄露存在性（跨租户与无权一律 404）。
        throw grantFail(404, 'GRANT_NOT_FOUND', 'grant not found');
      }
      return grant;
    } catch (error) {
      return respondFailure(reply, req, error);
    }
  });

  app.post('/api/v1/market/agent-grants/:grantId/submit', async (req, reply) => {
    try {
      assertWritesEnabled(enabled);
      requireAction(req, GRANT_ACTIONS.request);
      requireHumanActor(req);
      const { grantId } = req.params as { grantId: string };
      const body = (req.body ?? {}) as any;
      const tenantId = resolveTenant(req, body.tenantId);
      const idempotencyKey = idempotencyKeyOf(req, body, true)!;
      const result = await submitGrant(pool, approvalContextFromRequest(req, pool), {
        tenantId, grantId, idempotencyKey,
        actorIsManager: hasAction(req, GRANT_ACTIONS.manage),
      });
      if (result.idempotentReplay) reply.header('Idempotent-Replay', 'true');
      return reply.code(202).send({
        grantId: result.grant.grantId,
        status: result.grant.status,
        approvalId: result.approvalId,
        payloadHash: result.payloadHash,
        grant: result.grant,
      });
    } catch (error) {
      return respondFailure(reply, req, error);
    }
  });

  app.post('/api/v1/market/agent-grants/:grantId/revoke', async (req, reply) => {
    try {
      assertWritesEnabled(enabled);
      requireAction(req, GRANT_ACTIONS.revoke);
      requireHumanActor(req);
      const { grantId } = req.params as { grantId: string };
      const body = (req.body ?? {}) as any;
      const tenantId = resolveTenant(req, body.tenantId);
      const result = await revokeGrant(pool, approvalContextFromRequest(req, pool), {
        tenantId, grantId, reason: body.reason ?? body.revokeReason ?? '',
      });
      if (result.idempotentReplay) reply.header('Idempotent-Replay', 'true');
      await projectApplication(req, result.grant);
      return result.grant;
    } catch (error) {
      return respondFailure(reply, req, error);
    }
  });

  app.post('/api/v1/market/agent-grants/:grantId/expire', async (req, reply) => {
    try {
      assertWritesEnabled(enabled);
      requireAction(req, GRANT_ACTIONS.manage);
      requireHumanActor(req);
      const { grantId } = req.params as { grantId: string };
      const body = (req.body ?? {}) as any;
      const tenantId = resolveTenant(req, body.tenantId);
      const result = await expireGrant(pool, approvalContextFromRequest(req, pool), { tenantId, grantId });
      if (result.idempotentReplay) reply.header('Idempotent-Replay', 'true');
      await projectApplication(req, result.grant);
      return result.grant;
    } catch (error) {
      return respondFailure(reply, req, error);
    }
  });

  app.post('/api/v1/market/agent-grants/:grantId/activate', async (req, reply) => {
    try {
      assertWritesEnabled(enabled);
      requireAction(req, GRANT_ACTIONS.manage);
      requireHumanActor(req);
      const { grantId } = req.params as { grantId: string };
      const body = (req.body ?? {}) as any;
      const tenantId = resolveTenant(req, body.tenantId);
      const result = await activateGrant(pool, approvalContextFromRequest(req, pool), { tenantId, grantId });
      if (result.idempotentReplay) reply.header('Idempotent-Replay', 'true');
      await projectApplication(req, result.grant);
      return result.grant;
    } catch (error) {
      return respondFailure(reply, req, error);
    }
  });

  // P1-6：Application / Subscription 路由（契约 §6）在同一装配点挂载；幂等，重复调用不会重复注册。
  // index.ts 属本卡禁改面，因此把新路由的装配放在既有 MKT 装配函数末尾（见 lifecycle-api.ts 说明）。
  registerMarketLifecycleApi(app, pool);
}

function respondFailure(reply: FastifyReply, req: FastifyRequest, error: unknown) {
  if (isGrantFailure(error)) return sendError(reply, req, error);
  if (isApprovalError(error)) return sendError(reply, req, { status: error.status, code: error.code, message: error.message, details: error.details });
  throw error;
}
