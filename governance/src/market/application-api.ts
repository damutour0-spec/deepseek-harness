/**
 * P1-6 / 契约 §6：Market Application HTTP API（最小闭环的申请侧）。
 *
 * 路由（错误包络与 grant-api 一致：{error:{code,message,requestId,details?}}）：
 *   POST   /api/v1/market/applications                     创建申请（DRAFT；Idempotency-Key 必填）
 *   GET    /api/v1/market/applications                     列表（本人 / 管理员）
 *   GET    /api/v1/market/applications/{applicationId}     详情（本人 / 管理员）
 *   POST   /api/v1/market/applications/{applicationId}/submit   提交（同事务建 Grant + SEC 审批；K2 新 key）
 *   POST   /api/v1/market/applications/{applicationId}/withdraw 撤回（DRAFT/SUBMITTED）
 *
 * 权限：复用已登记的 `mkt.grant.request` / `mkt.grant.read` / `mkt.grant.manage`（见 api-common.ts 偏差说明）。
 * 越权一律 404/403 且不泄露存在性（跨租户与无权同码）。
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { approvalContextFromRequest } from '../sec-approvals.js';
import {
  createApplication,
  getApplication,
  isMarketApplicationEnabled,
  listApplications,
  projectApplicationFromGrant,
  submitApplication,
  withdrawApplication,
  APPLICATION_AUDIT_ACTIONS,
} from './application.js';
import {
  assertWritesEnabled,
  authOf,
  hasAction,
  idempotencyKeyOf,
  requestIdOf,
  requireAction,
  requireHumanActor,
  resolveTenant,
  respondFailure,
  type MarketAuth,
} from './api-common.js';
import { isMarketGrantEnabled } from './grant.js';
import { marketFail } from './tx.js';

export type ApplicationApiOptions = {
  enabled?: () => boolean;
  /** G-F2：Application 提交会创建 Grant，必须与 Grant 写 API 同口径；仅 submit 路由使用。 */
  grantEnabled?: () => boolean;
};

const applicationPath = (applicationId: string) => `/api/v1/market/applications/${encodeURIComponent(applicationId)}`;

function applicantOrgPositionQuery(req: FastifyRequest): string | null {
  const query = req.query as { applier?: string; applicant?: string };
  return query.applier ?? query.applicant ?? null;
}

function canReadOthers(req: FastifyRequest): boolean {
  return hasAction(req, APPLICATION_AUDIT_ACTIONS.read) || hasAction(req, APPLICATION_AUDIT_ACTIONS.manage);
}

export function registerApplicationApi(app: FastifyInstance, pool: Pool, options: ApplicationApiOptions = {}): void {
  const enabled = options.enabled ?? (() => isMarketApplicationEnabled());
  // G-F2：与 Grant 写 API 同一 gate 函数/口径（env MARKET_GRANT_ENABLED 或别名）。
  const grantEnabled = options.grantEnabled ?? (() => isMarketGrantEnabled());

  app.post('/api/v1/market/applications', async (req, reply) => {
    try {
      assertWritesEnabled(enabled, 'market.application.enabled');
      requireAction(req, APPLICATION_AUDIT_ACTIONS.request);
      const actor = requireHumanActor(req);
      const body = (req.body ?? {}) as any;
      const tenantId = resolveTenant(req, body.tenantId);
      const idempotencyKey = idempotencyKeyOf(req, body, true)!;
      const result = await createApplication(pool, approvalContextFromRequest(req, pool), {
        tenantId,
        listingId: body.listingId,
        revisionNo: body.revisionNo,
        revisionDigest: body.revisionDigest ?? null,
        applicant: body.applicant ?? { type: 'ORG_POSITION', orgPositionIds: body.orgPositionIds },
        requestedCapabilities: body.requestedCapabilities ?? body.capabilities,
        environmentConstraints: body.environmentConstraints,
        purpose: body.purpose,
        expiresAt: body.expiresAt ?? null,
        extend: body.extend === true,
        idempotencyKey,
        requestedBy: { userId: actor, displayName: body.requestedBy?.displayName ?? null },
      });
      if (result.idempotentReplay) reply.header('Idempotent-Replay', 'true');
      return reply.code(result.idempotentReplay ? 200 : 201).send(result.application);
    } catch (error) {
      return respondFailure(reply, req, error);
    }
  });

  app.get('/api/v1/market/applications', async (req, reply) => {
    try {
      const query = req.query as {
        tenantId?: string; status?: string; listingId?: string; cursor?: string; limit?: string; submittedBy?: string;
      };
      const tenantId = resolveTenant(req, query.tenantId);
      const actor = authOf(req).userId ?? null;
      // 无 read/manage 动作时只看本人申请（不泄露同租户他人申请）。
      const submittedBy = canReadOthers(req) ? query.submittedBy ?? null : actor;
      const limit = Math.min(Math.max(Number(query.limit ?? 50), 1), 200);
      const page = await listApplications(pool, {
        tenantId,
        status: query.status ?? null,
        listingId: query.listingId ?? null,
        applicantOrgPositionId: applicantOrgPositionQuery(req),
        submittedBy,
        cursor: query.cursor ?? null,
        limit,
      });
      return { items: page.items, nextCursor: page.nextCursor };
    } catch (error) {
      return respondFailure(reply, req, error);
    }
  });

  app.get('/api/v1/market/applications/:applicationId', async (req, reply) => {
    try {
      const { applicationId } = req.params as { applicationId: string };
      const tenantId = resolveTenant(req, (req.query as any)?.tenantId);
      const application = await getApplication(pool, { tenantId, applicationId });
      if (!application) throw marketFail(404, 'APPLICATION_NOT_FOUND', 'application not found');
      if (!canReadOthers(req) && application.requestedBy?.userId !== (authOf(req).userId ?? null)) {
        // 不泄露存在性：跨租户与无权同码。
        throw marketFail(404, 'APPLICATION_NOT_FOUND', 'application not found');
      }
      return application;
    } catch (error) {
      return respondFailure(reply, req, error);
    }
  });

  app.post('/api/v1/market/applications/:applicationId/submit', async (req, reply) => {
    try {
      // G-F2：提交会在同一事务内创建/提交 UsageGrant，Grant 写口关闭时先于鉴权/请求体校验返回 403。
      // `submitApplication` 内还有一次同口径检查（覆盖非 HTTP 调用方），两层都 fail-closed。
      assertWritesEnabled(grantEnabled, 'market.grant.enabled', {
        gate: 'market.grant.enabled',
        operation: 'market.application.submit',
      });
      assertWritesEnabled(enabled, 'market.application.enabled');
      requireAction(req, APPLICATION_AUDIT_ACTIONS.request);
      requireHumanActor(req);
      const { applicationId } = req.params as { applicationId: string };
      const body = (req.body ?? {}) as any;
      const tenantId = resolveTenant(req, body.tenantId);
      const idempotencyKey = idempotencyKeyOf(req, body, true)!;
      const result = await submitApplication(pool, approvalContextFromRequest(req, pool), {
        tenantId,
        applicationId,
        idempotencyKey,
        actorIsManager: hasAction(req, APPLICATION_AUDIT_ACTIONS.manage),
      });
      if (result.idempotentReplay) reply.header('Idempotent-Replay', 'true');
      return reply.code(202).send({
        applicationId: result.application.applicationId,
        status: result.application.status,
        effectiveStatus: result.application.effectiveStatus,
        grantId: result.grant.grantId,
        approvalId: result.approvalId,
        payloadHash: result.payloadHash,
        application: result.application,
        grant: result.grant,
      });
    } catch (error) {
      return respondFailure(reply, req, error);
    }
  });

  app.post('/api/v1/market/applications/:applicationId/withdraw', async (req, reply) => {
    try {
      assertWritesEnabled(enabled, 'market.application.enabled');
      requireAction(req, APPLICATION_AUDIT_ACTIONS.request);
      requireHumanActor(req);
      const { applicationId } = req.params as { applicationId: string };
      const body = (req.body ?? {}) as any;
      const tenantId = resolveTenant(req, body.tenantId);
      const result = await withdrawApplication(pool, approvalContextFromRequest(req, pool), {
        tenantId,
        applicationId,
        reason: body.reason ?? body.withdrawReason ?? '',
        actorIsManager: hasAction(req, APPLICATION_AUDIT_ACTIONS.manage),
      });
      if (result.idempotentReplay) reply.header('Idempotent-Replay', 'true');
      return result.application;
    } catch (error) {
      return respondFailure(reply, req, error);
    }
  });

  // 投影补偿：SEC 决策事实 → Application(APPROVED/REJECTED/EXPIRED)。
  // 正常链路由 Grant API 的 activate/expire 之后自动调用；本入口供运维/测试在事件丢失时补齐（幂等）。
  app.post('/api/v1/market/applications/:applicationId/project', async (req, reply) => {
    try {
      assertWritesEnabled(enabled, 'market.application.enabled');
      requireAction(req, APPLICATION_AUDIT_ACTIONS.manage);
      requireHumanActor(req);
      const { applicationId } = req.params as { applicationId: string };
      const body = (req.body ?? {}) as any;
      const tenantId = resolveTenant(req, body.tenantId);
      const application = await getApplication(pool, { tenantId, applicationId });
      if (!application) throw marketFail(404, 'APPLICATION_NOT_FOUND', 'application not found');
      if (!application.grantId) {
        throw marketFail(409, 'APPLICATION_STATE_INVALID', 'application has no Grant yet; submit it first');
      }
      const projection = await projectApplicationFromGrant(pool, approvalContextFromRequest(req, pool), {
        tenantId,
        grantId: application.grantId,
      });
      const refreshed = await getApplication(pool, { tenantId, applicationId });
      return reply.code(200).send({
        applicationId,
        requestId: requestIdOf(req),
        changed: projection.changed,
        status: projection.status,
        application: refreshed,
      });
    } catch (error) {
      return respondFailure(reply, req, error);
    }
  });
}

export type { MarketAuth };
