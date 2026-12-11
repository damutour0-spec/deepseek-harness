/**
 * P1-8a：legacy 移动审批的新 API（`/api/v1/approvals/legacy*`）。
 *
 * ## 为什么不是根路径 `/api/v1/approvals`
 * `/api/v1/approvals` 及其 `/:approvalId` 子路径**已被 SEC v2 审批占用**
 * （`sec-approvals.ts:86 SEC_APPROVALS_PATH`，`index.ts:259 registerSecApprovals`）。
 * 实测（Fastify 探针）：在同一实例再注册 `POST/GET /api/v1/approvals` 会抛
 * `FST_ERR_DUPLICATED_ROUTE`（启动即崩），而静态子路径 `/api/v1/approvals/legacy`
 * 与既有 `/api/v1/approvals/:approvalId` 可共存且静态优先。
 * 因此本卡把「legacy 移动审批单（requester/tool/reason）」迁到 `/api/v1/approvals/legacy*`，
 * 仍满足任务卡的 `GET/POST /api/v1/approvals*` 前缀要求；SEC v2 契约与路径不动。
 *
 * ## 依赖方向
 * 路由由 `approvals.ts` 的 `registerApprovals()` 调用注册（`index.ts` 已调该函数，
 * 本卡不改 `index.ts` / `v1.ts`）。
 *
 * ## 与 legacy 的关系（双写过渡 = 同一数据源）
 * 新 API 与 legacy `/approvals*` 读写**同一张 `approval` 表**（`approvals-store.ts`）：
 * 任一侧写入，另一侧立即可读；ERP 写门（task-81）继续按 id join 该表，不需要双写。
 * 不投影进 SEC `approvals`（契约 §2.3「P1 不新增 kind」）。
 *
 * ## 安全口径
 *   - 主体：仅人类（human）身份；节点/服务身份 403（SEC 的 `APPROVAL_DECIDE_HUMAN_ONLY` 口径）；
 *     与 legacy 口（任何已认证主体）不同，这一收紧只作用于新 API；
 *   - 租户：`approval` 表无 tenant 列 → 整表绑定 `LEGACY_APPROVAL_TENANT_ID`（默认 `default`），
 *     调用者必须是该租户成员；跨租户写 403 `TENANT_ACCESS_DENIED`，跨租户读条目 404
 *     `APPROVAL_NOT_FOUND`（不泄露存在性，契约 §5）；
 *   - 决策角色：`admin` / `tenant-admin` / `tenant-gateway-admin`；创建不要求角色（只要求同租户成员）；
 *   - SoD：决策人取服务端身份，`decided_by` 不接受客户端自报；`APPROVAL_SOD_VIOLATION`（403）覆盖
 *     「申请人自审」与「创建人自审」两种绕过；
 *   - 审计：放行审计与业务写入同一事务（失败 503 `AUTHZ_AUDIT_UNAVAILABLE` 并回滚），
 *     拒绝走 `route-security.ts` 的 `denyRoute`（事务外 best-effort，不吞拒绝码）。
 *
 * 错误码（域内，不进 TARGET_ERROR_CODES）：
 *   400 `APPROVAL_PAYLOAD_INVALID` / `APPROVAL_DECISION_INVALID`；
 *   401 `AUTHENTICATION_REQUIRED`；403 `ACTION_DENIED` / `TENANT_ACCESS_DENIED` /
 *   `APPROVAL_SOD_VIOLATION`；404 `APPROVAL_NOT_FOUND`；409 `APPROVAL_STATE_INVALID`；
 *   503 `AUTHZ_AUDIT_UNAVAILABLE`。
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { boundaryErrorCode } from './error-codes.js';
import { approvalFail, isApprovalError } from './sec-approval-kinds.js';
import { samePrincipal } from './sec-resource-revocation.js';
import {
  ROUTE_SECURITY, authorizeRouteOrDeny, denyRoute, parseBoundedLimit, routeActor,
  type RouteSecurityEntry,
} from './route-security.js';
import {
  LEGACY_APPROVAL_DECIDER_ROLES, LEGACY_APPROVAL_LIMIT_DEFAULT, LEGACY_APPROVAL_LIMIT_MAX,
  LEGACY_APPROVAL_V1_PATH, createLegacyApproval, decideLegacyApproval, evaluateLegacyApprovalSod,
  getLegacyApproval, isLegacyApprovalDeciderRoles, isLegacyApprovalTenantMember, legacyApprovalCreator,
  legacyApprovalTenantId, listLegacyApprovals, normalizeLegacyDecision, normalizeLegacyReason,
  normalizeLegacyRequester, normalizeLegacyTool, withLegacyApprovalTransaction,
  type LegacyApprovalAuditContext,
} from './approvals-store.js';

interface CallerAuth {
  userId?: string;
  roles?: string[];
  tenantIds?: string[];
  serviceId?: string;
  nodeId?: string;
  nodeEnrollment?: boolean;
}

const authOf = (req: FastifyRequest): CallerAuth => ((req as any).auth ?? {}) as CallerAuth;
const requestIdOf = (req: FastifyRequest): string => {
  const id = (req as any).id;
  return typeof id === 'string' && id ? id : 'approval';
};
const paramId = (req: FastifyRequest): string => String((req.params as any)?.id ?? '');
const queryOf = (req: FastifyRequest): Record<string, unknown> => ((req.query ?? {}) as Record<string, unknown>);
const bodyOf = (req: FastifyRequest): Record<string, unknown> => {
  const body = req.body;
  return typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
};

/** 与 `sec-approvals.ts` 的 `sendFailure` 同形（错误码/requestId/details；D-04 边界投影）。 */
function sendFailure(reply: FastifyReply, req: FastifyRequest, error: unknown) {
  if (isApprovalError(error)) {
    const boundary = boundaryErrorCode(error.code);
    return reply.code(error.status).send({
      error: {
        code: boundary.code,
        message: error.message,
        requestId: requestIdOf(req),
        ...(boundary.legacyCode !== undefined ? { legacyCode: boundary.legacyCode } : {}),
        ...(boundary.targetCode !== undefined ? { targetCode: boundary.targetCode } : {}),
        ...(error.details !== undefined ? { details: error.details } : {}),
      },
    });
  }
  req.log?.error?.({ err: error, requestId: requestIdOf(req) }, 'legacy approvals v1 internal error');
  return reply.code(500).send({ error: { code: 'INTERNAL', message: 'internal error', requestId: requestIdOf(req) } });
}

type Handler = (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

/** 统一包装：拒绝路径的异常投影为错误响应（拒绝审计由各步显式 `denyRoute` 写）。 */
function endpoint(handler: Handler) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      return await handler(req, reply);
    } catch (error) {
      return sendFailure(reply, req, error);
    }
  };
}

interface GuardOptions {
  /** 条目级路由：跨租户一律 404（防枚举）；集合/创建：403。 */
  item?: boolean;
  /** 决策类路由：额外要求审批角色。 */
  decider?: boolean;
}

/**
 * 调用者守卫（fail-closed）：主体类型 → 租户成员 → （决策角色）。
 * 每一步失败都写拒绝审计并已发送响应，调用方直接 `return`。
 */
async function guard(
  pool: Pool,
  entry: RouteSecurityEntry,
  req: FastifyRequest,
  reply: FastifyReply,
  options: GuardOptions = {},
): Promise<boolean> {
  // 主体/身份类型校验（registry 里 principal=human、caller=authenticated）：
  // 未认证 401 AUTHENTICATION_REQUIRED；节点/服务身份 403 ACTION_DENIED。
  if (!(await authorizeRouteOrDeny(pool, entry, req, reply))) return false;
  const auth = authOf(req);
  const tenantId = legacyApprovalTenantId();
  if (!isLegacyApprovalTenantMember(auth)) {
    const denial = options.item
      ? { status: 404 as const, code: 'APPROVAL_NOT_FOUND', message: 'approval not found' }
      : { status: 403 as const, code: 'TENANT_ACCESS_DENIED', message: `caller is not a member of tenant ${tenantId}` };
    await denyRoute(pool, entry, req, reply, denial, { dataScope: { tenantId, targetTenantId: tenantId } });
    return false;
  }
  if (options.decider && !isLegacyApprovalDeciderRoles(auth.roles)) {
    await denyRoute(pool, entry, req, reply, { status: 403, code: 'ACTION_DENIED', message: 'an approval decision role is required' }, {
      dataScope: { tenantId, requiredRoles: [...LEGACY_APPROVAL_DECIDER_ROLES] },
    });
    return false;
  }
  return true;
}

function auditContext(req: FastifyRequest, actor: string): LegacyApprovalAuditContext {
  return { actor, requestId: requestIdOf(req), tenantId: legacyApprovalTenantId(), source: 'API_V1' };
}

const withTenant = (row: Record<string, unknown>) => ({ ...row, tenantId: legacyApprovalTenantId() });

/** 列表：`GET /api/v1/approvals/legacy?status=&limit=`。 */
function listHandler(pool: Pool) {
  return endpoint(async (req, reply) => {
    const entry = ROUTE_SECURITY.approvalsLegacyList;
    if (!(await guard(pool, entry, req, reply))) return;
    const query = queryOf(req);
    const limit = parseBoundedLimit(query.limit, { defaultValue: LEGACY_APPROVAL_LIMIT_DEFAULT, max: LEGACY_APPROVAL_LIMIT_MAX });
    if (limit === null) throw approvalFail(400, 'APPROVAL_PAYLOAD_INVALID', `limit must be an integer in 1..${LEGACY_APPROVAL_LIMIT_MAX}`);
    const status = typeof query.status === 'string' ? query.status : undefined;
    const items = await listLegacyApprovals(pool, { status, limit });
    return reply.code(200).send({ items, total: items.length, tenantId: legacyApprovalTenantId() });
  });
}

/** 创建：`POST /api/v1/approvals/legacy`；`requester` 缺省取调用者（代填需显式传入，创建人受 SoD 约束）。 */
function createHandler(pool: Pool) {
  return endpoint(async (req, reply) => {
    const entry = ROUTE_SECURITY.approvalsLegacyCreate;
    if (!(await guard(pool, entry, req, reply))) return;
    const auth = authOf(req);
    const actor = routeActor(auth);
    const body = bodyOf(req);
    const requester = body.requester === undefined
      ? normalizeLegacyRequester(actor)
      : normalizeLegacyRequester(body.requester);
    if (!requester) throw approvalFail(400, 'APPROVAL_PAYLOAD_INVALID', 'requester is required (1..200 characters)');
    const tool = normalizeLegacyTool(body.tool);
    if (!tool) throw approvalFail(400, 'APPROVAL_PAYLOAD_INVALID', 'tool is required (1..200 characters)');
    const reason = body.reason === undefined || body.reason === null
      ? null
      : (typeof body.reason === 'string' ? normalizeLegacyReason(body.reason) : undefined);
    if (reason === undefined) throw approvalFail(400, 'APPROVAL_PAYLOAD_INVALID', 'reason must be a string');
    const { row } = await withLegacyApprovalTransaction(pool, (tx) => createLegacyApproval(tx, {
      audit: 'strict', requester, tool, reason, context: auditContext(req, actor),
    }));
    return reply.code(200).send(withTenant(row as unknown as Record<string, unknown>));
  });
}

/** 详情：`GET /api/v1/approvals/legacy/:id`。 */
function detailHandler(pool: Pool) {
  return endpoint(async (req, reply) => {
    const entry = ROUTE_SECURITY.approvalsLegacyDetail;
    if (!(await guard(pool, entry, req, reply, { item: true }))) return;
    const row = await getLegacyApproval(pool, paramId(req));
    if (!row) throw approvalFail(404, 'APPROVAL_NOT_FOUND', 'approval not found');
    return reply.code(200).send(withTenant(row as unknown as Record<string, unknown>));
  });
}

/**
 * 决策：`POST .../:id/decide`（`decision` 入参）与 `.../:id/approve`、`.../:id/reject`（固定决策）。
 * 决策人 = 服务端身份；请求体里的 `decidedBy` 一律忽略（只告警），杜绝代签/自审绕过。
 */
function decideHandler(pool: Pool, entry: RouteSecurityEntry, forced: 'approved' | 'rejected' | null) {
  return endpoint(async (req, reply) => {
    if (!(await guard(pool, entry, req, reply, { item: true, decider: true }))) return;
    const auth = authOf(req);
    const actor = routeActor(auth);
    const body = bodyOf(req);
    const decision = forced ?? normalizeLegacyDecision(body.decision);
    if (!decision) throw approvalFail(400, 'APPROVAL_DECISION_INVALID', 'decision must be approved or rejected');
    const row = await getLegacyApproval(pool, paramId(req));
    if (!row) throw approvalFail(404, 'APPROVAL_NOT_FOUND', 'approval not found');
    // 客户端自报决策人：不接受（只记录告警），SoD 只按服务端身份判定。
    if (typeof body.decidedBy === 'string' && !samePrincipal(body.decidedBy, actor)) {
      req.log?.warn?.({
        event: 'legacy_approval_client_decided_by_ignored',
        requestId: requestIdOf(req),
        claimedDecidedBy: body.decidedBy,
        actor,
        approvalId: row.id,
      }, 'client-supplied decidedBy was ignored; decisions are bound to the authenticated principal');
    }
    const creator = await legacyApprovalCreator(pool, row.id);
    const sod = evaluateLegacyApprovalSod({ decidedBy: actor, requester: row.requester, creator });
    if (sod.violation) {
      await denyRoute(pool, entry, req, reply, {
        status: 403,
        code: 'APPROVAL_SOD_VIOLATION',
        message: sod.reason === 'CREATOR_APPROVAL'
          ? 'the creator of an approval request cannot decide it'
          : 'the requester of an approval request cannot decide it',
      }, { dataScope: { approvalId: row.id, sodReason: sod.reason, requester: sod.requester, creator: sod.creator } });
      return;
    }
    const note = typeof body.reason === 'string' ? body.reason : typeof body.note === 'string' ? body.note : null;
    const { row: decided } = await withLegacyApprovalTransaction(pool, (tx) => decideLegacyApproval(tx, {
      audit: 'strict', id: row.id, decision, decidedBy: actor, note, context: auditContext(req, actor),
    }));
    return reply.code(200).send(withTenant(decided as unknown as Record<string, unknown>));
  });
}

/**
 * 注册新 API。路径常量见 `LEGACY_APPROVAL_V1_PATH`；由 `registerApprovals()` 调用
 * （避免改 `index.ts`）。
 */
export function registerLegacyApprovalsV1Routes(app: FastifyInstance, pool: Pool): void {
  app.get(LEGACY_APPROVAL_V1_PATH, listHandler(pool));
  app.post(LEGACY_APPROVAL_V1_PATH, createHandler(pool));
  app.get(`${LEGACY_APPROVAL_V1_PATH}/:id`, detailHandler(pool));
  app.post(`${LEGACY_APPROVAL_V1_PATH}/:id/decide`, decideHandler(pool, ROUTE_SECURITY.approvalsLegacyDecide, null));
  app.post(`${LEGACY_APPROVAL_V1_PATH}/:id/approve`, decideHandler(pool, ROUTE_SECURITY.approvalsLegacyApprove, 'approved'));
  app.post(`${LEGACY_APPROVAL_V1_PATH}/:id/reject`, decideHandler(pool, ROUTE_SECURITY.approvalsLegacyReject, 'rejected'));
}

/** 供文档/测试引用的路由清单（顺序即注册顺序）。 */
export const LEGACY_APPROVAL_V1_ROUTES: readonly { method: 'GET' | 'POST'; path: string; id: string }[] = Object.freeze([
  { method: 'GET', path: LEGACY_APPROVAL_V1_PATH, id: 'approvals.legacy.list' },
  { method: 'POST', path: LEGACY_APPROVAL_V1_PATH, id: 'approvals.legacy.create' },
  { method: 'GET', path: `${LEGACY_APPROVAL_V1_PATH}/:id`, id: 'approvals.legacy.detail' },
  { method: 'POST', path: `${LEGACY_APPROVAL_V1_PATH}/:id/decide`, id: 'approvals.legacy.decide' },
  { method: 'POST', path: `${LEGACY_APPROVAL_V1_PATH}/:id/approve`, id: 'approvals.legacy.approve' },
  { method: 'POST', path: `${LEGACY_APPROVAL_V1_PATH}/:id/reject`, id: 'approvals.legacy.reject' },
]);
