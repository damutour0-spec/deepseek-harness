/**
 * P1-6 / 契约 §6：Market Subscription HTTP API（最小闭环的订阅侧）。
 *
 * 路由（错误包络与 grant-api 一致）：
 *   POST   /api/v1/market/subscriptions                          基于 ACTIVE Grant 创建（mkt.grant.manage）
 *   GET    /api/v1/market/subscriptions                          列表（mkt.grant.read 全租户 / 否则仅本人）
 *   GET    /api/v1/market/subscriptions/{subscriptionId}          详情（同上）
 *   POST   /api/v1/market/subscriptions/{subscriptionId}/suspend 暂停（mkt.grant.manage，理由是必填审计证据）
 *   POST   /api/v1/market/subscriptions/{subscriptionId}/resume  恢复（要求 Grant 仍 ACTIVE 且窗口未过）
 *   POST   /api/v1/market/subscriptions/{subscriptionId}/cancel  取消（终态 CANCELLED）
 *
 * 边界：Subscription **不授予能力**（能力以 Grant 为准）；不替代 PDP；撤销由 Grant 撤销事务级联写入。
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { approvalContextFromRequest, isApprovalError } from '../sec-approvals.js';
import {
  assertWritesEnabled,
  authOf,
  hasAction,
  idempotencyKeyOf,
  requireAction,
  requireHumanActor,
  resolveTenant,
  respondFailure,
} from './api-common.js';
import {
  SUBSCRIPTION_AUDIT_ACTIONS,
  cancelSubscription,
  createSubscription,
  getSubscription,
  isMarketSubscriptionEnabled,
  listSubscriptions,
  resumeSubscription,
  suspendSubscription,
} from './subscription.js';
import { marketFail } from './tx.js';

export type SubscriptionApiOptions = { enabled?: () => boolean };

const subscriptionPath = (subscriptionId: string) => `/api/v1/market/subscriptions/${encodeURIComponent(subscriptionId)}`;

const canReadAll = (req: Parameters<typeof hasAction>[0]) =>
  hasAction(req, SUBSCRIPTION_AUDIT_ACTIONS.read) || hasAction(req, SUBSCRIPTION_AUDIT_ACTIONS.manage);

export function registerSubscriptionApi(app: FastifyInstance, pool: Pool, options: SubscriptionApiOptions = {}): void {
  const enabled = options.enabled ?? (() => isMarketSubscriptionEnabled());
  // 契约 §6：订阅创建/状态命令为管理员动作（基于 ACTIVE Grant，不可自助扩权）。
  const requireManage = (req: Parameters<typeof requireAction>[0]) => requireAction(req, SUBSCRIPTION_AUDIT_ACTIONS.manage);

  app.post('/api/v1/market/subscriptions', async (req, reply) => {
    try {
      assertWritesEnabled(enabled, 'market.subscription.enabled');
      requireManage(req);
      const actor = requireHumanActor(req);
      const body = (req.body ?? {}) as any;
      const tenantId = resolveTenant(req, body.tenantId);
      const idempotencyKey = idempotencyKeyOf(req, body, true)!;
      const result = await createSubscription(pool, approvalContextFromRequest(req, pool), {
        tenantId,
        grantId: body.grantId,
        applicationId: body.applicationId ?? null,
        effectiveAt: body.effectiveAt ?? null,
        expiresAt: body.expiresAt ?? null,
        idempotencyKey,
        requestedBy: { userId: actor, displayName: body.requestedBy?.displayName ?? null },
      });
      if (result.idempotentReplay) reply.header('Idempotent-Replay', 'true');
      return reply.code(result.idempotentReplay ? 200 : 201).send(result.subscription);
    } catch (error) {
      return respondFailure(reply, req, error);
    }
  });

  app.get('/api/v1/market/subscriptions', async (req, reply) => {
    try {
      const query = req.query as {
        tenantId?: string; status?: string; grantId?: string; listingId?: string; subject?: string; cursor?: string; limit?: string; requestedBy?: string;
      };
      const tenantId = resolveTenant(req, query.tenantId);
      const all = canReadAll(req);
      const requestedByUserId = all ? query.requestedBy ?? null : authOf(req).userId ?? '__none__';
      const limit = Math.min(Math.max(Number(query.limit ?? 50), 1), 200);
      const page = await listSubscriptions(pool, {
        tenantId,
        status: query.status ?? null,
        grantId: query.grantId ?? null,
        listingId: query.listingId ?? null,
        subjectOrgPositionId: query.subject ?? null,
        requestedByUserId,
        cursor: query.cursor ?? null,
        limit,
      });
      return { items: page.items, nextCursor: page.nextCursor };
    } catch (error) {
      return respondFailure(reply, req, error);
    }
  });

  app.get('/api/v1/market/subscriptions/:subscriptionId', async (req, reply) => {
    try {
      const { subscriptionId } = req.params as { subscriptionId: string };
      const tenantId = resolveTenant(req, (req.query as any)?.tenantId);
      const subscription = await getSubscription(pool, { tenantId, subscriptionId });
      if (!subscription) throw marketFail(404, 'SUBSCRIPTION_NOT_FOUND', 'subscription not found');
      const actor = authOf(req).userId ?? null;
      if (!canReadAll(req) && subscription.grant.requestedByUserId !== actor) {
        throw marketFail(404, 'SUBSCRIPTION_NOT_FOUND', 'subscription not found');
      }
      return subscription;
    } catch (error) {
      return respondFailure(reply, req, error);
    }
  });

  app.post('/api/v1/market/subscriptions/:subscriptionId/suspend', async (req, reply) => {
    try {
      assertWritesEnabled(enabled, 'market.subscription.enabled');
      requireManage(req);
      requireHumanActor(req);
      const { subscriptionId } = req.params as { subscriptionId: string };
      const body = (req.body ?? {}) as any;
      const tenantId = resolveTenant(req, body.tenantId);
      const result = await suspendSubscription(pool, approvalContextFromRequest(req, pool), {
        tenantId, subscriptionId, reason: body.reason ?? body.suspendReason ?? '',
      });
      if (result.idempotentReplay) reply.header('Idempotent-Replay', 'true');
      return result.subscription;
    } catch (error) {
      return respondFailure(reply, req, error);
    }
  });

  app.post('/api/v1/market/subscriptions/:subscriptionId/resume', async (req, reply) => {
    try {
      assertWritesEnabled(enabled, 'market.subscription.enabled');
      requireManage(req);
      requireHumanActor(req);
      const { subscriptionId } = req.params as { subscriptionId: string };
      const body = (req.body ?? {}) as any;
      const tenantId = resolveTenant(req, body.tenantId);
      const result = await resumeSubscription(pool, approvalContextFromRequest(req, pool), { tenantId, subscriptionId });
      if (result.idempotentReplay) reply.header('Idempotent-Replay', 'true');
      return result.subscription;
    } catch (error) {
      return respondFailure(reply, req, error);
    }
  });

  app.post('/api/v1/market/subscriptions/:subscriptionId/cancel', async (req, reply) => {
    try {
      assertWritesEnabled(enabled, 'market.subscription.enabled');
      requireManage(req);
      requireHumanActor(req);
      const { subscriptionId } = req.params as { subscriptionId: string };
      const body = (req.body ?? {}) as any;
      const tenantId = resolveTenant(req, body.tenantId);
      const result = await cancelSubscription(pool, approvalContextFromRequest(req, pool), {
        tenantId, subscriptionId, reason: body.reason ?? body.cancelReason ?? '',
      });
      if (result.idempotentReplay) reply.header('Idempotent-Replay', 'true');
      return result.subscription;
    } catch (error) {
      return respondFailure(reply, req, error);
    }
  });
}

export { isApprovalError, subscriptionPath };
