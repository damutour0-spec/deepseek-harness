/**
 * MKT HTTP 层公共件（P1-6）：Application / Subscription API 与 Grant API 同一套鉴权与错误包络。
 *
 * 口径与 `market/grant-api.ts` 保持一致（该文件是 P0 已交付实现，本模块只是把同样的规则抽出来复用）：
 *   - 认证上下文由 index.ts onRequest 挂到 `req.auth`（AUTH_DISABLED=true 时为 dev/admin）；
 *   - 动作缺失 → 403 AUTHZ_DENIED；服务/节点身份 → 403 HUMAN_ONLY；未认证 → 401；
 *   - 租户必须是调用方成员（AUTH_DISABLED 时取请求值或 'default'）；
 *   - 错误包络 `{error:{code,message,requestId,details?}}`，列表 `{items,nextCursor}`。
 *
 * 动作口径（P1-6 偏差决议，task-94 收口）：契约 §6 要求「审计 action 先登记 SEC registry」，
 * 但 Action 注册表是 SEC 设计包（`.tasks/review/EAAGP-003/action-registry.json`）的生成快照，
 * 新增 kind 属安全边界变更。决议：P1 复用**已登记**的 `mkt.grant.*`，P2 前不新增
 * `mkt.application.*` / `mkt.subscription.*`（见 `docs/contracts/
 * phase2-p1-mkt-application-subscription-impl-notes.md` §4 D-2）。路由已在 route-security 登记。
 */
import { randomUUID } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { isApprovalError } from '../sec-approvals.js';
import { isMarketFailure, marketFail, type MarketFailure } from './tx.js';

export type MarketAuth = {
  userId?: string;
  roles?: string[];
  permissions?: string[];
  actions?: string[];
  tenantIds?: string[];
  defaultTenantId?: string | null;
  serviceId?: string;
  nodeId?: string;
};

export const authDisabled = () => process.env.AUTH_DISABLED === 'true';
export const authOf = (req: FastifyRequest): MarketAuth => ((req as FastifyRequest & { auth?: MarketAuth }).auth ?? {});
export const requestIdOf = (req: FastifyRequest): string => String((req as any).id ?? req.headers['x-request-id'] ?? randomUUID());

export function sendError(reply: FastifyReply, req: FastifyRequest, error: MarketFailure) {
  const body: { error: { code: string; message: string; requestId: string; details?: unknown } } = {
    error: { code: error.code, message: error.message, requestId: requestIdOf(req) },
  };
  if (error.details !== undefined) body.error.details = error.details;
  return reply.code(error.status).send(body);
}

export function hasAction(req: FastifyRequest, action: string): boolean {
  if (authDisabled()) return true;
  const auth = authOf(req);
  if ((Array.isArray(auth.roles) ? auth.roles : []).includes('admin')) return true;
  const held = [...(auth.actions ?? []), ...(auth.permissions ?? [])];
  return held.includes(action);
}

export function requireAction(req: FastifyRequest, action: string): void {
  if (!hasAction(req, action)) throw marketFail(403, 'AUTHZ_DENIED', `missing action ${action}`);
}

export function requireHumanActor(req: FastifyRequest): string {
  if (authDisabled()) return 'dev';
  const auth = authOf(req);
  if (auth.serviceId || auth.nodeId) {
    throw marketFail(403, 'HUMAN_ONLY', 'Application/Subscription changes require a human principal; service/node identities are rejected');
  }
  if (!auth.userId) throw marketFail(401, 'HUMAN_IDENTITY_REQUIRED', 'an authenticated human principal is required');
  return auth.userId;
}

export function resolveTenant(req: FastifyRequest, requested?: unknown): string {
  if (authDisabled()) return typeof requested === 'string' && requested ? requested : 'default';
  const auth = authOf(req);
  const allowed = Array.isArray(auth.tenantIds) ? auth.tenantIds.filter((item) => typeof item === 'string' && item) : [];
  const candidate = typeof requested === 'string' && requested
    ? requested
    : auth.defaultTenantId ?? allowed[0] ?? null;
  if (!candidate || !allowed.includes(candidate)) {
    throw marketFail(403, 'AUTHZ_DENIED', 'tenant is missing or not in the caller\'s membership');
  }
  return candidate;
}

export function idempotencyKeyOf(req: FastifyRequest, body: any, required: boolean): string | null {
  const header = req.headers['idempotency-key'];
  const fromHeader = Array.isArray(header) ? header[0] : header;
  const fromBody = body?.idempotencyKey;
  if (fromHeader !== undefined && fromBody !== undefined && fromBody !== null && String(fromHeader) !== String(fromBody)) {
    throw marketFail(400, 'IDEMPOTENCY_KEY_CONFLICT', 'Idempotency-Key header and body.idempotencyKey differ');
  }
  const key = fromHeader ?? fromBody;
  if (key === undefined || key === null || String(key).trim() === '') {
    if (required) throw marketFail(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key is required; every submit uses a new key (K2)');
    return null;
  }
  return String(key).trim();
}

export function assertWritesEnabled(enabled: () => boolean, flag: string, details?: unknown): void {
  if (!enabled()) throw marketFail(403, 'FEATURE_DISABLED', `${flag} is off; write APIs are unavailable`, details);
}

/** 统一失败出口：MKT 域失败 / SEC 审批失败原样透出，其余异常继续上抛（交给 Fastify 500）。 */
export function respondFailure(reply: FastifyReply, req: FastifyRequest, error: unknown) {
  if (isMarketFailure(error)) return sendError(reply, req, error);
  if (isApprovalError(error)) {
    return sendError(reply, req, { status: error.status, code: error.code, message: error.message, details: error.details });
  }
  throw error;
}
