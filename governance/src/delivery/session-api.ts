// DELIV S3.2/S3.3：E-01/E-02/E-03 HTTP 路由（唯一入口 `/api/v1/market/sessions`，OQ-PD-DLV-16）。
//
// 依据：
//   - ready-evidence-schema.md §4（E-01～E-06 API 与错误码）
//   - resource-manifest-contract.md §4.3/§6.1（Manifest 可见性、X-EAAGP-Manifest-Digest）
//   - contract-rework/final-round/p8-session-entry.md §2/§3/§4（路径收口、资源门禁、E-01 字段）
//
// 认证/授权：
//   - E-01 人类 SSO + 资源门禁；Action `mkt.session.create`。
//   - E-01 的授权结论（allow 与 deny）经 `session-authz-decision.ts` 写入
//     `authorization_decisions` 并与 session 关联（task-42 / OBS 第 4 项）。
//   - E-02/E-03 资源身份（节点证书/服务身份）；resourceId 由会话记录解析，客户端自报只做一致性校验。
//   - E-02 允许治理面管理员只读（`mkt.session.read`）。
//   - E-03 只接受资源身份：管理员不能代替资源提交 Ready 证据。
//
// 错误包络与 market/grant-api.ts 一致：{ error: { code, message, requestId, details? } }。
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { digestContent } from '../compiler.js';
import {
  evaluateSessionResourceAccess,
  getDshResourceSnapshot,
  type ResourceIdentity,
} from '../flt-dsh-resource.js';
import { grantSnapshotForSession, isGrantFailure } from '../market/grant.js';
import { buildPrincipal, evaluateDecision } from '../pdp.js';
import { evaluateRoutePep, routeTemplateOf } from '../pep.js';
import { findRouteSecurity } from '../route-security.js';
import {
  createSession,
  getSessionWithManifest,
  listSessionsForResource,
  loadSession,
  markSessionLoading,
  PENDING_SESSION_STATUSES,
  submitReady,
  type SessionView,
} from './session-store.js';
import { registerLeaseRenewal } from './lease-renewal.js';
import { registerRuntimeResolve } from './runtime-resolve.js';
import { projectSnapshotAttestation } from './attestation-health.js';
import {
  recordSessionAuthorizationDecision,
  requestDecisionResource,
  sessionDecisionResource,
  SESSION_CREATE_ACTION,
  SESSION_CREATE_ALLOW_REASON,
} from './session-authz-decision.js';
import {
  consumeGrantDecisionForSession,
  SESSION_DECISION_CONSUME_ACTION,
  type GrantDecisionRunSubmitter,
} from './session-grant-decision.js';

/** E-02 终止或关闭中的状态（取自 SESSION_STATUSES，不新增状态名）：不再下发 Manifest。 */
export const CLOSED_SESSION_STATUSES = Object.freeze([
  'TERMINATION_REQUESTED', 'TERMINATING', 'TERMINATED', 'OFFLINE_HALTED',
] as const);

export const SESSION_ACTIONS = {
  create: 'mkt.session.create',
  read: 'mkt.session.read',
  ready: 'mkt.session.ready',
} as const;

export const SESSION_PATHS = {
  base: '/api/v1/market/sessions',
  manifest: (sessionId: string) => `/api/v1/market/sessions/${encodeURIComponent(sessionId)}/manifest`,
  ready: (sessionId: string) => `/api/v1/market/sessions/${encodeURIComponent(sessionId)}/ready`,
  detail: (sessionId: string) => `/api/v1/market/sessions/${encodeURIComponent(sessionId)}`,
  // GAPC-P0-07 B 侧：消费新的 DENY Decision → 终止 Session/释放 Lease + 提交 RUN 收尾。
  authorizationDecision: (sessionId: string) =>
    `/api/v1/market/sessions/${encodeURIComponent(sessionId)}/authorization-decision`,
} as const;

export type DeliverySessionRouteOptions = {
  /** 测试/嵌入注入：B→RUN 提交器；生产默认调用 RUN 既有 helper `applyGrantDecisionToTaskRun`。 */
  runSubmitter?: GrantDecisionRunSubmitter;
};

/**
 * B-1（docs/ops/b-1-get-sessions-pdp-issue.md）：节点会话发现专用路径。
 * 与 human/legacy 的 `GET /api/v1/market/sessions` 完全分离：只接受 mTLS 节点身份，
 * 路径 `:nodeId` 必须与认证节点一致，handler 内再执行 `mkt.session.read` 的 PDP 显式 allow。
 */
export const NODE_SESSION_PATHS = {
  list: '/api/v1/nodes/:nodeId/sessions',
} as const;

/** 节点会话发现路由的 PDP 资源投影（与 route-security 的 `market.node-session-list` 保持一致）。 */
export const NODE_SESSION_DISCOVERY_RESOURCE = 'market-session:*';

type SessionAuth = {
  userId?: string;
  roles?: string[];
  permissions?: string[];
  actions?: string[];
  tenantIds?: string[];
  defaultTenantId?: string | null;
  nodeId?: string;
  tenantId?: string;
  serviceId?: string;
  serviceTenantId?: string;
  fingerprint?: string;
};

type ApiFailure = { status: number; code: string; message: string; details?: unknown };

const authDisabled = () => process.env.AUTH_DISABLED === 'true';
const authOf = (req: FastifyRequest): SessionAuth => ((req as FastifyRequest & { auth?: SessionAuth }).auth ?? {});
const requestIdOf = (req: FastifyRequest): string => String((req as any).id ?? req.headers['x-request-id'] ?? randomUUID());

function isApiFailure(value: unknown): value is ApiFailure {
  return Boolean(value && typeof value === 'object' && 'status' in value && 'code' in value);
}

function fail(status: number, code: string, message: string, details?: unknown): never {
  throw { status, code, message, ...(details === undefined ? {} : { details }) } as ApiFailure;
}

function sendFailure(reply: FastifyReply, req: FastifyRequest, error: ApiFailure) {
  const body: { error: { code: string; message: string; requestId: string; details?: unknown } } = {
    error: { code: error.code, message: error.message, requestId: requestIdOf(req) },
  };
  if (error.details !== undefined) body.error.details = error.details;
  return reply.code(error.status).send(body);
}

function respondFailure(reply: FastifyReply, req: FastifyRequest, error: unknown) {
  if (isApiFailure(error)) return sendFailure(reply, req, error);
  if (isGrantFailure(error)) return sendFailure(reply, req, error);
  throw error;
}

function hasAction(req: FastifyRequest, action: string): boolean {
  if (authDisabled()) return true;
  const auth = authOf(req);
  if ((auth.roles ?? []).includes('admin')) return true;
  const held = [...(auth.actions ?? []), ...(auth.permissions ?? [])];
  return held.includes(action);
}

function requireAction(req: FastifyRequest, action: string): void {
  if (!hasAction(req, action)) fail(403, 'AUTHZ_DENIED', `missing action ${action}`);
}

function requireHumanActor(req: FastifyRequest): string {
  if (authDisabled()) return 'dev';
  const auth = authOf(req);
  if (auth.serviceId || auth.nodeId) {
    fail(403, 'HUMAN_ONLY', 'E-01 requires a human SSO principal; service/node identities are rejected');
  }
  if (!auth.userId) fail(401, 'HUMAN_IDENTITY_REQUIRED', 'an authenticated human principal is required');
  return auth.userId;
}

type RoutePepSnapshot = {
  action: string;
  routeId?: string;
  decision: { effect: 'PERMIT' | 'DENY'; reasonCode: string } | null;
  failure: { code: string; message: string } | null;
};

/**
 * B-1（docs/ops/b-1-get-sessions-pdp-issue.md）：节点会话发现路由的 **handler 级** `mkt.session.read` 门。
 *
 * 为什么不能只靠 route-PEP：shadow 下 PEP 只记录 Decision、不执行 DENY，而该节点读路径此前也没有
 * handler 级 `requireAction`，于是「PDP DENY + HTTP 200」长期并存；一旦 `AUTHZ_PEP_MODE=enforce`，
 * 节点 15s 轮询又会直接 403。本函数把动作授权落到 handler：
 *   - PEP 已在本次请求求值时（生产 index.ts 装配），直接复用同一个 Decision（不重复写审计行）；
 *     DENY / PDP 不可用 → 403 / 503，fail-closed；
 *   - PEP 未装配（`AUTHZ_PEP_MODE=off` 或只挂 handler 的装配）时，就地 `evaluateDecision` 求值，
 *     仍然 fail-closed；此时不写 Decision 行（审计口径避免每请求两行）。
 * 授权语义不变：需要 DB `policy` 的**显式 allow**（节点主体 / `mkt.session.read` / 会话资源），
 * 没有即 DENY；内置基线不为 node 提供隐式放行。
 */
async function requireNodeSessionRead(pool: Pool, req: FastifyRequest): Promise<void> {
  if (authDisabled()) return;
  const pep = (req as FastifyRequest & { routePep?: RoutePepSnapshot }).routePep;
  if (pep && pep.action === SESSION_ACTIONS.read) {
    if (pep.failure?.code === 'AUTHENTICATION_REQUIRED') {
      fail(401, 'AUTHENTICATION_REQUIRED', pep.failure.message);
    }
    if (pep.failure?.code === 'AUTHORIZATION_UNAVAILABLE') {
      fail(503, 'AUTHORIZATION_UNAVAILABLE', pep.failure.message);
    }
    if (pep.failure) fail(403, 'ACTION_DENIED', pep.failure.message);
    if (pep.decision?.effect !== 'PERMIT') {
      const reasonCode = pep.decision?.reasonCode ?? 'PDP_DENY';
      fail(403, 'ACTION_DENIED', `mkt.session.read denied by PDP (${reasonCode})`, {
        reasonCode,
        routeId: 'mkt.session.node.list',
      });
    }
    return;
  }

  const auth = authOf(req);
  const principal = buildPrincipal(auth, { requestedTenantId: auth.tenantId ?? null });
  if (!principal) fail(401, 'AUTHENTICATION_REQUIRED', 'an authenticated principal is required');
  const evaluated = await evaluateDecision(pool, principal, {
    action: SESSION_ACTIONS.read,
    resource: NODE_SESSION_DISCOVERY_RESOURCE,
    requestHash: digestContent({
      route: 'mkt.session.node.list',
      nodeId: auth.nodeId ?? null,
      tenantId: auth.tenantId ?? null,
    }),
  }).catch(() => fail(503, 'AUTHORIZATION_UNAVAILABLE', 'authorization policy storage is unavailable; decision not issued'));
  if (evaluated.decision.effect !== 'PERMIT') {
    fail(403, 'ACTION_DENIED', `mkt.session.read denied by PDP (${evaluated.decision.reasonCode})`, {
      reasonCode: evaluated.decision.reasonCode,
      routeId: 'mkt.session.node.list',
    });
  }
}

/**
 * item 160（P11-B-HUMAN-READ）：人类会话只读（`GET /api/v1/market/sessions` 与
 * `GET /api/v1/market/sessions/:sessionId/manifest`）的 **handler 级** PDP 门。
 *
 * 背景：`mkt.session.list` / `mkt.session.manifest` 在 `route-security.ts` 登记为 human 主体、
 * `mkt.session.read`；此前 list handler 只接受 node/service 身份，human admin 在入口就被
 * `403 NODE_IDENTITY_REQUIRED` 拒绝（登记/PDP 与 handler 口径不一致）。本函数把人类只读的
 * 授权结论钉在 PDP 上：
 *   - 复用全局 route-PEP 已求值的 Decision（`req.routePep`，shadow/enforce 同一结论）；
 *   - PEP 未装配或 `AUTHZ_PEP_MODE=off` 时，用同一个 `evaluateRoutePep` 补算（registry /
 *     resourceResolver / Principal / 策略快照全部复用），不另写角色/actions 捷径；
 *   - **shadow 与 enforce 同口径**：只有 `decision.effect === 'PERMIT'` 才继续；PDP 拒绝 →
 *     403 `AUTHZ_DENIED`（enforce 下由 PEP 先返回 `ACTION_DENIED`），PDP 不可用 → 503 fail-closed；
 *   - 无 `mkt.session.read` 的管理员基线/DB allow → DENY；节点与服务不命中人类基线（各自走既有
 *     resource identity + 资源门禁分支，本函数不接管）。
 */
async function requireHumanSessionRead(pool: Pool, req: FastifyRequest, routeId: string): Promise<void> {
  if (authDisabled()) return;
  const pep = (req as FastifyRequest & { routePep?: RoutePepSnapshot }).routePep;
  if (pep && pep.action === SESSION_ACTIONS.read) {
    if (pep.failure) {
      if (pep.failure.code === 'AUTHENTICATION_REQUIRED') {
        fail(401, 'AUTHENTICATION_REQUIRED', pep.failure.message);
      }
      if (pep.failure.code === 'AUTHORIZATION_UNAVAILABLE') {
        fail(503, 'AUTHORIZATION_UNAVAILABLE', pep.failure.message);
      }
      fail(403, 'AUTHZ_DENIED', `authorization decision could not be issued (${pep.failure.code})`);
    }
    if (pep.decision?.effect !== 'PERMIT') {
      const reasonCode = pep.decision?.reasonCode ?? 'PDP_DENY';
      fail(403, 'AUTHZ_DENIED', `policy decision point denied this request (${reasonCode})`, {
        reasonCode,
        routeId: pep.routeId ?? routeId,
      });
    }
    return;
  }

  const template = routeTemplateOf(req);
  const entry = template ? findRouteSecurity(req.method, template) : undefined;
  if (!entry || entry.security.action !== SESSION_ACTIONS.read) {
    fail(403, 'AUTHZ_DENIED', 'this route is not registered for policy evaluation');
  }
  const evaluated = await evaluateRoutePep(pool, entry, req, { mode: 'shadow' }).catch(() =>
    fail(503, 'AUTHORIZATION_UNAVAILABLE', 'authorization policy storage is unavailable; decision not issued'));
  if (evaluated.failure) {
    if (evaluated.failure.code === 'AUTHENTICATION_REQUIRED') {
      fail(401, 'AUTHENTICATION_REQUIRED', evaluated.failure.message);
    }
    if (evaluated.failure.code === 'AUTHORIZATION_UNAVAILABLE') {
      fail(503, 'AUTHORIZATION_UNAVAILABLE', evaluated.failure.message);
    }
    fail(403, 'AUTHZ_DENIED', `authorization decision could not be issued (${evaluated.failure.code})`);
  }
  if (evaluated.decision?.effect !== 'PERMIT') {
    const reasonCode = evaluated.decision?.reasonCode ?? 'PDP_DENY';
    fail(403, 'AUTHZ_DENIED', `policy decision point denied this request (${reasonCode})`, {
      reasonCode,
      routeId: entry.id,
    });
  }
}

/** 人类只读的租户成员校验（与 observability `authorizeTenantRead` 同口径：租户隔离在 handler）。 */
function humanTenantIdsOf(req: FastifyRequest): string[] {
  const auth = authOf(req);
  return Array.isArray(auth.tenantIds)
    ? auth.tenantIds.filter((item): item is string => typeof item === 'string' && Boolean(item))
    : [];
}

/** 请求租户的唯一解析规则（不校验成员资格，供「解析前」的请求摘要使用）。 */
function tenantCandidateOf(req: FastifyRequest, requested: unknown): string | null {
  const explicit = typeof requested === 'string' && requested ? requested : null;
  if (authDisabled()) return explicit ?? 'default';
  const auth = authOf(req);
  const allowed = Array.isArray(auth.tenantIds) ? auth.tenantIds.filter((item) => typeof item === 'string' && item) : [];
  return explicit ?? auth.defaultTenantId ?? allowed[0] ?? null;
}

function resolveTenant(req: FastifyRequest, requested: unknown): string {
  const candidate = tenantCandidateOf(req, requested);
  if (authDisabled()) return candidate ?? 'default';
  const auth = authOf(req);
  const allowed = Array.isArray(auth.tenantIds) ? auth.tenantIds.filter((item) => typeof item === 'string' && item) : [];
  if (!candidate || !allowed.includes(candidate)) {
    fail(403, 'AUTHZ_DENIED', 'tenant is missing or not in the caller\'s membership');
  }
  return candidate;
}

function headerOf(req: FastifyRequest, name: string): string | null {
  const value = req.headers[name.toLowerCase()];
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === 'string' && first.trim() ? first.trim() : null;
}

function bodyOf(req: FastifyRequest): Record<string, any> {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'INVALID_BODY', 'request body must be a JSON object');
  return body as Record<string, any>;
}

/**
 * E-01 幂等键来源（task-46 契约，唯一权威在本函数 + session-store.createSession）：
 *   - `Idempotency-Key` 请求头是权威来源；`body.idempotencyKey` 是兼容别名；
 *   - 两者都传且值相等 → 同一个键；两者都传但值不同 → 400 `IDEMPOTENCY_KEY_CONFLICT`
 *     （不猜测优先级，避免“按哪个键重放”歧义）；
 *   - 两处最终进入同一 canonical 作用域 `(tenantId, idempotencyKey)`，重放（200 +
 *     `Idempotent-Replay`）与异载荷（409 `IDEMPOTENT_CONFLICT`）完全由
 *     `session-store.createSession` 判定；`v1.ts` 的旧全局钩子对 E-01 已豁免。
 */
function idempotencyKeyOf(req: FastifyRequest, body: Record<string, any>, required: boolean): string | null {
  const fromHeader = headerOf(req, 'idempotency-key');
  const fromBody = typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim() ? body.idempotencyKey.trim() : null;
  if (fromHeader && fromBody && fromHeader !== fromBody) {
    fail(400, 'IDEMPOTENCY_KEY_CONFLICT', 'Idempotency-Key header and body.idempotencyKey differ');
  }
  const key = fromHeader ?? fromBody;
  if (!key) {
    if (required) fail(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key is required for E-01');
    return null;
  }
  return key;
}

function sessionResourceIdInput(req: FastifyRequest, body: Record<string, any>): string | null {
  const fromBody = typeof body.resourceId === 'string' && body.resourceId.trim() ? body.resourceId.trim() : null;
  const fromHeader = headerOf(req, 'x-dsh-resource-id');
  if (fromBody && fromHeader && fromBody !== fromHeader) {
    fail(409, 'SES_RESOURCE_MISMATCH', 'body.resourceId and X-DSH-Resource-Id disagree; client self-report is not authoritative');
  }
  return fromBody ?? fromHeader;
}

function claimedResourceId(req: FastifyRequest): string | null {
  const body = (req.body && typeof req.body === 'object') ? req.body as Record<string, any> : {};
  const fromBody = body?.resource?.resourceId ?? body?.resourceId;
  const candidate = typeof fromBody === 'string' && fromBody.trim()
    ? fromBody.trim()
    : headerOf(req, 'x-dsh-resource-id') ?? (typeof (req.query as any)?.resourceId === 'string' ? (req.query as any).resourceId : null);
  return candidate && String(candidate).trim() ? String(candidate).trim() : null;
}

function assertClaimedResourceMatches(req: FastifyRequest, session: SessionView): void {
  const claimed = claimedResourceId(req);
  if (claimed && claimed !== session.resourceId) {
    fail(409, 'SES_RESOURCE_MISMATCH', 'client-reported resourceId does not match the server-resolved session resource (F1/N8)');
  }
}

function resourceIdentityForSession(req: FastifyRequest, session: SessionView): ResourceIdentity | null {
  const auth = authOf(req);
  if (auth.nodeId) {
    return {
      resourceId: session.resourceId,
      tenantId: auth.tenantId ?? session.tenantId,
      nodeId: auth.nodeId,
      certificateFingerprint: auth.fingerprint ?? null,
    };
  }
  if (auth.serviceId) {
    return {
      resourceId: session.resourceId,
      tenantId: auth.serviceTenantId ?? process.env.SERVICE_TENANT_ID ?? session.tenantId,
      serviceId: auth.serviceId,
      certificateFingerprint: auth.fingerprint ?? null,
    };
  }
  if (authDisabled() && auth.userId) {
    return {
      resourceId: session.resourceId,
      tenantId: session.tenantId,
      userId: auth.userId,
      certificateFingerprint: auth.fingerprint ?? null,
    };
  }
  return null;
}

function e01ResourceIdentity(req: FastifyRequest, tenantId: string, resourceId: string): ResourceIdentity {
  const auth = authOf(req);
  if (auth.nodeId) {
    return { resourceId, tenantId, nodeId: auth.nodeId, certificateFingerprint: auth.fingerprint ?? null };
  }
  if (auth.serviceId) {
    return { resourceId, tenantId, serviceId: auth.serviceId, certificateFingerprint: auth.fingerprint ?? null };
  }
  return {
    resourceId,
    tenantId,
    tenantIds: Array.isArray(auth.tenantIds) ? auth.tenantIds : [],
    userId: auth.userId ?? null,
    certificateFingerprint: auth.fingerprint ?? null,
  };
}

async function assertResourceGate(
  pool: Pool,
  req: FastifyRequest,
  identity: ResourceIdentity,
  now: Date,
): Promise<void> {
  const decision = await evaluateSessionResourceAccess(pool, req, identity, { mode: 'ACTION', now });
  if (!decision.allowed) {
    fail(decision.httpStatus || 403, decision.reasonCode ?? 'SHR_RESOURCE_GATE_DENIED', 'DSHResource gate denied this session operation', {
      retryable: decision.retryable,
      checks: decision.checks,
      attestation: decision.attestation,
    });
  }
}

/**
 * GAPC-P0-07 B 侧：手工 Decision 消费入口的调用者授权（与 item 160 同口径：租户隔离在 handler）。
 *   - node/service：必须与 Session 同租户，且通过会话绑定资源门禁（`evaluateSessionResourceAccess`）；
 *   - human：必须持有已注册 Action `mkt.session.terminate`（admin 规则与既有 `hasAction` 一致）且是
 *     Session 所属租户成员；跨租户按 404 防枚举（不泄露他租户会话存在性）；
 *   - `AUTH_DISABLED=true`：仅跳过身份/成员校验，Decision 策略与状态变更仍按契约失败关闭。
 * 不在本函数内铸造 Decision，也不改变 Decision 引用的 `pol.grant.*` 策略。
 */
async function authorizeSessionDecisionConsumer(
  pool: Pool,
  req: FastifyRequest,
  session: SessionView,
): Promise<{ tenantId: string; actor: string }> {
  if (authDisabled()) return { tenantId: session.tenantId, actor: 'dev' };
  const auth = authOf(req);
  if (auth.nodeId) {
    const tenantId = auth.tenantId ?? '';
    if (!tenantId || tenantId !== session.tenantId) {
      fail(403, 'AUTHZ_DENIED', 'node identity is not bound to the session tenant');
    }
    const identity = resourceIdentityForSession(req, session);
    if (!identity) fail(403, 'NODE_IDENTITY_REQUIRED', 'session-bound node identity is required');
    await assertResourceGate(pool, req, identity!, new Date());
    return { tenantId, actor: `node.${auth.nodeId}` };
  }
  if (auth.serviceId) {
    const tenantId = auth.serviceTenantId ?? process.env.SERVICE_TENANT_ID ?? '';
    if (!tenantId || tenantId !== session.tenantId) {
      fail(403, 'AUTHZ_DENIED', 'service identity is not bound to the session tenant');
    }
    const identity = resourceIdentityForSession(req, session);
    if (!identity) fail(403, 'SERVICE_IDENTITY_REQUIRED', 'session-bound service identity is required');
    await assertResourceGate(pool, req, identity!, new Date());
    return { tenantId, actor: `service.${auth.serviceId}` };
  }
  if (!auth.userId) fail(401, 'AUTHENTICATION_REQUIRED', 'an authenticated principal is required');
  if (!hasAction(req, SESSION_DECISION_CONSUME_ACTION)) {
    fail(403, 'AUTHZ_DENIED', `missing action ${SESSION_DECISION_CONSUME_ACTION}`);
  }
  if (!humanTenantIdsOf(req).includes(session.tenantId)) {
    fail(404, 'SESSION_NOT_FOUND', 'session not found');
  }
  return { tenantId: session.tenantId, actor: `user.${auth.userId}` };
}

function readyHttpStatus(code: string | null): number {
  if (!code) return 422;
  if ([
    'READY_RESOURCE_NOT_ELIGIBLE', 'SHR_RESOURCE_NOT_REGISTERED', 'SHR_RESOURCE_SUSPENDED', 'SHR_RESOURCE_REVOKED',
    'SHR_ATTESTATION_EXPIRED', 'SHR_ATTESTATION_INVALID', 'SHR_TENANT_MISMATCH', 'GRANT_NOT_ACTIVE', 'GRANT_EXPIRED',
  ].includes(code)) return 403;
  if ([
    'READY_MANIFEST_MISMATCH', 'READY_NONCE_INVALID', 'READY_LEASE_SEQUENCE_MISMATCH', 'READY_REPLAY',
    'READY_TIME_INVALID', 'READY_TIMEOUT', 'READY_CLOCK_SKEW', 'READY_SESSION_REVOKED', 'SM_SUPERSEDED',
    'SESSION_TERMINATED', 'READY_EVIDENCE_FAILED',
  ].includes(code)) return 409;
  if (['READY_UNSUPPORTED_VERSION'].includes(code)) return 400;
  return 422;
}

function manifestSummary(session: SessionView) {
  return {
    sessionId: session.sessionId,
    status: session.status,
    tenantId: session.tenantId,
    manifestRef: SESSION_PATHS.manifest(session.sessionId),
    expiresAt: session.expiresAt,
  };
}

function readyTimeoutSeconds(): number {
  const value = Number(process.env.DELIV_READY_TIMEOUT_SECONDS ?? 120);
  return Number.isFinite(value) && value > 0 ? value : 120;
}

function allowDegradedReady(): boolean {
  const raw = String(process.env.DELIV_ALLOW_DEGRADED_READY ?? 'true').trim().toLowerCase();
  return !['false', '0', 'off', 'no'].includes(raw);
}

// ---------------------------------------------------------------------------------------------
// E-01 会话级授权决策（EAAGP-P1-STABILITY / task-42）
// ---------------------------------------------------------------------------------------------
//
// 只记录 E-01 的实际执行结论（allow 或 deny），不参与判定：
//   - allow：会话创建/重放成功后写 `mkt.session.create`，`resource=market-session:<sessionId>`；
//   - deny：403 被拒时写 deny，`resource=market-session-request:<digest>`（会话尚未创建）；
//   - 写失败只记 warn，不改变 E-01 的既有响应（与 route-PEP shadow 审计容忍度一致）。
// 幂等由 `session-authz-decision.ts` 的内容寻址 id + `ON CONFLICT (id)` 保证。
//
// request_hash（task-47）：完整 E-01 requestDigest 在 handler 入口 / body 解析后即计算
// （见下方 `earlyRequestDigestOf`），因此动作/主体/租户/岗位/资源门禁等早期 403 的 deny 行
// 与 allow 行写同一算法、同一覆盖字段的摘要；只有 body 无任何 E-01 字段时才为 NULL。

type CreateDecisionContext = {
  tenantId: string | null;
  orgPositionId: string | null;
  grantId: string | null;
  resourceId: string | null;
  idempotencyKey: string | null;
  requestHash: string | null;
};

function trimmedString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** 只读原始 body，用于拒绝路径的审计上下文；不替代 bodyOf 的校验。 */
function rawBodyObject(req: FastifyRequest): Record<string, any> {
  const body = req.body;
  return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, any>) : {};
}

// ---------------------------------------------------------------------------------------------
// E-01 请求摘要（EAAGP-PHASE1-CLOSURE / task-47：统一 request_hash 口径）
// ---------------------------------------------------------------------------------------------
//
// E-01 的 requestDigest 只依赖「已解析 body + 鉴权上下文 + 资源 header」，因此可以在任何 403
// 之前计算（纯计算、不抛错、无副作用）。task-47 把它前移到 handler 入口 / body 解析后，
// 使 **所有** deny 行与 allow 行、route-PEP 行写同一算法、同一覆盖字段的 `request_hash`：
//   - allow 行与 `session-store.createSession` 的 `create_request_digest` 用同一个值；
//   - 早期 403（动作/主体/租户/岗位/资源门禁）也写该值，不再用部分参数摘要冒充；
//   - 只有 body 连一个 E-01 关键字段都没有（例如无 body 的 HUMAN_ONLY 拒绝）时才写 NULL，
//     按契约 `session-observability.md` §4.3.1 的最小保证用 request_id + 请求级 resource 追溯。
const E01_REQUEST_DIGEST_FIELDS = [
  'tenantId', 'orgPositionId', 'listingId', 'grantId', 'purpose', 'requestedReleaseId', 'dataScopeRequests', 'resourceId',
] as const;

function hasE01RequestField(body: Record<string, any>): boolean {
  return E01_REQUEST_DIGEST_FIELDS.some((key) => body[key] !== undefined && body[key] !== null);
}

function stringListOf(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean)
    : [];
}

/**
 * 完整 E-01 requestDigest（唯一算法）。`tenant` 缺省取请求租户候选值：
 * allow 路径 `resolveTenant` 的结果与候选值恒等，因此 deny 行与 allow 行可直接比较。
 */
function e01RequestDigestOf(req: FastifyRequest, body: Record<string, any>, tenant?: string | null): string {
  return digestContent({
    tenantId: tenant === undefined ? tenantCandidateOf(req, body.tenantId) : tenant,
    orgPositionId: trimmedString(body.orgPositionId),
    listingId: trimmedString(body.listingId),
    grantId: trimmedString(body.grantId),
    purpose: trimmedString(body.purpose),
    requestedReleaseId: trimmedString(body.requestedReleaseId),
    dataScopeRequests: stringListOf(body.dataScopeRequests),
    resourceId: trimmedString(body.resourceId) ?? headerOf(req, 'x-dsh-resource-id'),
  });
}

/** 早期 403（`bodyOf` 之前）的摘要；没有 E-01 关键字段时不写占位哈希（契约最小保证）。 */
function earlyRequestDigestOf(req: FastifyRequest): string | null {
  const body = rawBodyObject(req);
  return hasE01RequestField(body) ? e01RequestDigestOf(req, body) : null;
}

function auditTenantOf(req: FastifyRequest, resolved: string | null): string | null {
  if (resolved) return resolved;
  const auth = authOf(req);
  const fromAuth = trimmedString(auth.defaultTenantId)
    ?? (Array.isArray(auth.tenantIds)
      ? auth.tenantIds.find((item) => typeof item === 'string' && item.trim()) ?? null
      : null)
    ?? trimmedString(auth.tenantId)
    ?? trimmedString(auth.serviceTenantId);
  return fromAuth ?? trimmedString(rawBodyObject(req).tenantId);
}

async function recordCreateDecisionSafely(
  req: FastifyRequest,
  pool: Pool,
  input: Parameters<typeof recordSessionAuthorizationDecision>[1],
): Promise<void> {
  try {
    await recordSessionAuthorizationDecision(pool, input);
  } catch (error: any) {
    (req as any).log?.warn?.(
      { err: error?.message ?? String(error), requestId: input.requestId, action: SESSION_CREATE_ACTION },
      'E-01 authorization decision audit failed; the session request outcome is unchanged',
    );
  }
}

export function registerDeliverySessions(
  app: FastifyInstance,
  pool: Pool,
  options: DeliverySessionRouteOptions = {},
): void {
  // E-01：唯一会话启动入口。
  app.post(SESSION_PATHS.base, async (req, reply) => {
    const decisionRequestId = requestIdOf(req);
    const decisionContext: CreateDecisionContext = {
      tenantId: null,
      orgPositionId: null,
      grantId: null,
      resourceId: null,
      idempotencyKey: null,
      requestHash: null,
    };
    // task-47：完整 E-01 requestDigest 前移。Fastify 在进入 handler 前已完成 body 解析，
    // 摘要只依赖请求参数 + 鉴权上下文（纯计算、不抛错、无副作用），因此这里就在
    // requireAction / requireHumanActor / resolveTenant / 资源门禁之前计算，供所有
    // 403 deny 行与 allow 行共用同一口径；无 E-01 字段的请求保持 NULL。
    decisionContext.requestHash = earlyRequestDigestOf(req);
    let decisionSubject = trimmedString(authOf(req).userId);
    let decisionSubjectKind: 'human' | 'node' | 'service' = 'human';
    if (!decisionSubject) {
      // E-01 只接受人类身份；但 node/service 被 HUMAN_ONLY 拒绝时也要留下可归属的 deny 证据。
      const nodeId = trimmedString(authOf(req).nodeId);
      const serviceId = trimmedString(authOf(req).serviceId);
      if (nodeId) {
        decisionSubject = nodeId;
        decisionSubjectKind = 'node';
      } else if (serviceId) {
        decisionSubject = serviceId;
        decisionSubjectKind = 'service';
      }
    }
    try {
      requireAction(req, SESSION_ACTIONS.create);
      const actor = requireHumanActor(req);
      decisionSubject = actor;
      decisionSubjectKind = 'human';
      const body = bodyOf(req);
      const tenantId = resolveTenant(req, body.tenantId);
      decisionContext.tenantId = tenantId;
      const idempotencyKey = idempotencyKeyOf(req, body, true)!;
      decisionContext.idempotencyKey = idempotencyKey;

      const orgPositionId = typeof body.orgPositionId === 'string' ? body.orgPositionId.trim() : '';
      decisionContext.orgPositionId = orgPositionId || null;
      if (!orgPositionId) {
        fail(403, 'SES_ORG_POSITION_INVALID', 'orgPositionId is required and must be exactly one position (B2)');
      }
      const grantId = typeof body.grantId === 'string' ? body.grantId.trim() : '';
      decisionContext.grantId = grantId || null;
      if (!grantId) fail(400, 'SES_GRANT_REQUIRED', 'grantId is required on the Session line');
      const purpose = typeof body.purpose === 'string' ? body.purpose.trim() : '';
      if (!purpose) fail(400, 'SES_PURPOSE_REQUIRED', 'purpose is required');
      const resourceId = sessionResourceIdInput(req, body);
      decisionContext.resourceId = resourceId;
      if (!resourceId) fail(400, 'SES_RESOURCE_REQUIRED', 'resourceId (body) or X-DSH-Resource-Id (reference) is required');

      const listingId = typeof body.listingId === 'string' && body.listingId.trim() ? body.listingId.trim() : null;
      const requestedReleaseId = typeof body.requestedReleaseId === 'string' && body.requestedReleaseId.trim()
        ? body.requestedReleaseId.trim()
        : null;
      const dataScopeRequests = Array.isArray(body.dataScopeRequests)
        ? body.dataScopeRequests.filter((item: unknown) => typeof item === 'string').map((item: string) => item.trim()).filter(Boolean)
        : [];

      // task-47：完整 requestDigest 在资源门禁之前确定。handler 入口已按 allow 行同一算法/
      // 同一覆盖字段计算（body 有 E-01 字段时必非空），此处优先复用；仅在入口留空时用同一
      // 完整算法补齐。deny 行（早期 403）与 allow 行、create_request_digest 因此同值。
      const requestDigest = decisionContext.requestHash ?? e01RequestDigestOf(req, body, tenantId);
      decisionContext.requestHash = requestDigest;

      const now = new Date();
      await assertResourceGate(pool, req, e01ResourceIdentity(req, tenantId, resourceId), now);

      const result = await createSession(pool, {
        tenantId,
        principalUserId: actor,
        orgPositionId,
        listingId,
        grantId,
        purpose,
        requestedReleaseId,
        dataScopeRequests,
        resourceId,
        idempotencyKey,
        requestDigest,
        now,
      });

      // AC-4/AC-5：allow 决策与会话绑定（resource=market-session:<sessionId>，environment.sessionId 同值）。
      // 重放也调用一次，用内容寻址 id 去重；首次请求若在会话提交后、决策写入前中断，重放可补齐。
      await recordCreateDecisionSafely(req, pool, {
        tenantId,
        subject: actor,
        subjectKind: 'human',
        decision: 'ALLOW',
        reason: SESSION_CREATE_ALLOW_REASON,
        resource: sessionDecisionResource(result.session.sessionId),
        sessionId: result.session.sessionId,
        resourceId,
        orgPositionId,
        grantId,
        idempotencyKey,
        requestId: decisionRequestId,
        requestHash: requestDigest,
      });

      if (result.replay) reply.header('Idempotent-Replay', 'true');
      reply.header('Location', SESSION_PATHS.detail(result.session.sessionId));
      return reply.code(result.replay ? 200 : 202).send({
        sessionId: result.session.sessionId,
        taskId: null,
        status: result.session.status,
        resolvedVersion: result.session.resolvedVersion,
        manifestRef: SESSION_PATHS.manifest(result.session.sessionId),
        lease: null,
        expiresAt: result.session.expiresAt,
      });
    } catch (error) {
      // AC-6：403 拒绝（含资源门禁/Grant/归属/动作缺失）写 deny 决策，供审计追溯。
      // 只写 403；400/409 属于请求/并发语义，不伪装成授权拒绝。
      if (isApiFailure(error) && error.status === 403 && decisionSubject) {
        const raw = rawBodyObject(req);
        const idempotencyKey = decisionContext.idempotencyKey
          ?? headerOf(req, 'idempotency-key')
          ?? trimmedString(raw.idempotencyKey);
        await recordCreateDecisionSafely(req, pool, {
          tenantId: auditTenantOf(req, decisionContext.tenantId),
          subject: decisionSubject,
          subjectKind: decisionSubjectKind,
          decision: 'DENY',
          reason: error.code,
          // 会话未创建：用请求级资源（不伪造 sessionId），事后可用 request_id/request_hash 追溯。
          resource: requestDecisionResource({
            idempotencyKey,
            requestHash: decisionContext.requestHash,
            requestId: decisionRequestId,
          }),
          sessionId: null,
          resourceId: decisionContext.resourceId ?? trimmedString(raw.resourceId) ?? headerOf(req, 'x-dsh-resource-id'),
          orgPositionId: decisionContext.orgPositionId ?? trimmedString(raw.orgPositionId),
          grantId: decisionContext.grantId ?? trimmedString(raw.grantId),
          idempotencyKey,
          requestId: decisionRequestId,
          requestHash: decisionContext.requestHash,
        });
      }
      return respondFailure(reply, req, error);
    }
  });

  // 节点侧轮询：只返回绑定到该资源、未过期且仍可装载的会话。
  // 不在 ready-evidence-schema §4 的 E-01～E-06 表内；为 node-agent `listPending()` 提供发现能力。
  app.get(SESSION_PATHS.base, async (req, reply) => {
    try {
      const auth = authOf(req);
      const query = req.query as Record<string, any>;
      const requestedResourceId = typeof query.resourceId === 'string' && query.resourceId.trim() ? query.resourceId.trim() : null;
      const claimed = requestedResourceId ?? headerOf(req, 'x-dsh-resource-id');
      if (!claimed) fail(400, 'SES_RESOURCE_REQUIRED', 'resourceId is required to list pending sessions');

      let tenantId: string;
      let humanRead = false;
      if (authDisabled()) {
        tenantId = typeof query.tenantId === 'string' && query.tenantId ? query.tenantId : 'default';
      } else if (auth.nodeId) {
        tenantId = auth.tenantId ?? '';
        if (!tenantId) fail(403, 'AUTHZ_DENIED', 'node identity has no tenant binding');
      } else if (auth.serviceId) {
        tenantId = auth.serviceTenantId ?? process.env.SERVICE_TENANT_ID ?? '';
        if (!tenantId) fail(403, 'AUTHZ_DENIED', 'service identity has no tenant binding');
      } else if (auth.userId) {
        // item 160（P11-B-HUMAN-READ）：人类只读 = PDP `mkt.session.read`（market:*）+ 租户成员。
        // 先按 PDP 判授权（shadow/enforce 同口径），再由 handler 校验租户成员与资源门禁；
        // 跨租户（tenantId 不在成员资格内）→ 403，资源不属于调用方租户 → 资源门禁 403 SHR_*。
        await requireHumanSessionRead(pool, req, 'mkt.session.list');
        tenantId = resolveTenant(req, query.tenantId);
        humanRead = true;
      } else {
        fail(401, 'AUTHENTICATION_REQUIRED', 'an authenticated principal is required to list sessions');
      }

      const statuses = typeof query.status === 'string' && query.status.trim()
        ? query.status.split(',').map((item) => item.trim()).filter(Boolean)
        : [...PENDING_SESSION_STATUSES];
      const now = new Date();
      const identity: ResourceIdentity = auth.nodeId
        ? { resourceId: claimed, tenantId, nodeId: auth.nodeId, certificateFingerprint: auth.fingerprint ?? null }
        : auth.serviceId
          ? { resourceId: claimed, tenantId, serviceId: auth.serviceId, certificateFingerprint: auth.fingerprint ?? null }
          : {
              resourceId: claimed,
              tenantId,
              tenantIds: humanRead ? humanTenantIdsOf(req) : null,
              userId: auth.userId ?? 'dev',
              certificateFingerprint: auth.fingerprint ?? null,
            };
      await assertResourceGate(pool, req, identity, now);

      const sessions = await listSessionsForResource(pool, {
        tenantId,
        resourceId: claimed,
        statuses,
        limit: Number(query.limit ?? 50),
        now,
      });
      return {
        items: sessions.map((session) => ({ ...manifestSummary(session), resourceId: session.resourceId })),
        nextCursor: null,
      };
    } catch (error) {
      return respondFailure(reply, req, error);
    }
  });

  // B-1：节点会话发现专用入口（GET /api/v1/nodes/:nodeId/sessions）。
  // 与 legacy/human 的 GET /api/v1/market/sessions 分离：只接受 mTLS 节点身份，路径 `:nodeId`
  // 必须等于认证节点；handler 级 `mkt.session.read`（PDP 显式 allow）通过后，再由既有
  // DSHResource 门禁校验资源归属/租户/证明，最后只返回该 tenant+resourceId 的未过期可装载会话。
  // 没有 policy 绑定 → 403（这是 handler 的授权结论，不是 PEP shadow 的执行效果）。
  app.get(NODE_SESSION_PATHS.list, async (req, reply) => {
    try {
      const auth = authOf(req);
      const { nodeId: pathNodeId } = req.params as { nodeId: string };
      const query = req.query as Record<string, any>;
      if (!authDisabled()) {
        if (auth.serviceId) {
          fail(403, 'NODE_IDENTITY_REQUIRED', 'node session discovery requires a verified node identity; service identities are rejected');
        }
        if (!auth.nodeId) {
          fail(403, 'NODE_IDENTITY_REQUIRED', 'node session discovery requires a verified node identity (mTLS)');
        }
        if (String(auth.nodeId) !== String(pathNodeId)) {
          fail(403, 'NODE_IDENTITY_MISMATCH', 'the authenticated node does not match the nodeId in the request path');
        }
      }

      const requestedResourceId = typeof query.resourceId === 'string' && query.resourceId.trim()
        ? query.resourceId.trim()
        : null;
      const claimed = requestedResourceId ?? headerOf(req, 'x-dsh-resource-id');
      if (!claimed) fail(400, 'SES_RESOURCE_REQUIRED', 'resourceId is required to list node sessions');

      let tenantId: string;
      if (authDisabled()) {
        tenantId = typeof query.tenantId === 'string' && query.tenantId ? query.tenantId : 'default';
      } else {
        tenantId = auth.tenantId ?? '';
        if (!tenantId) fail(403, 'AUTHZ_DENIED', 'node identity has no tenant binding');
      }

      // B-1：动作授权在 handler 生效（shadow 下也不能 200 一个没有 mkt.session.read 授权的请求）。
      await requireNodeSessionRead(pool, req);

      const statuses = typeof query.status === 'string' && query.status.trim()
        ? query.status.split(',').map((item) => item.trim()).filter(Boolean)
        : [...PENDING_SESSION_STATUSES];
      const now = new Date();
      const identity: ResourceIdentity = auth.nodeId
        ? { resourceId: claimed, tenantId, nodeId: auth.nodeId, certificateFingerprint: auth.fingerprint ?? null }
        : auth.serviceId
          ? { resourceId: claimed, tenantId, serviceId: auth.serviceId, certificateFingerprint: auth.fingerprint ?? null }
          : { resourceId: claimed, tenantId, userId: auth.userId ?? 'dev', certificateFingerprint: auth.fingerprint ?? null };
      await assertResourceGate(pool, req, identity, now);

      const sessions = await listSessionsForResource(pool, {
        tenantId,
        resourceId: claimed,
        statuses,
        limit: Number(query.limit ?? 50),
        now,
      });
      return {
        items: sessions.map((session) => ({ ...manifestSummary(session), resourceId: session.resourceId })),
        nextCursor: null,
      };
    } catch (error) {
      return respondFailure(reply, req, error);
    }
  });

  // E-02：返回完整签名 SessionManifest + `X-EAAGP-Manifest-Digest`。
  app.get(`${SESSION_PATHS.base}/:sessionId/manifest`, async (req, reply) => {
    try {
      const { sessionId } = req.params as { sessionId: string };
      const loaded = await getSessionWithManifest(pool, sessionId);
      if (!loaded || loaded.session.tenantId !== loaded.session.resourceTenantId) {
        fail(404, 'SESSION_NOT_FOUND', 'session not found');
      }
      const { session, manifest, manifestRow, lease, leaseRow } = loaded;

      const auth = authOf(req);
      const humanIdentity = Boolean(auth.userId) && !auth.nodeId && !auth.serviceId;
      // item 160（P11-B-HUMAN-READ）：人类只读分支 = PDP `mkt.session.read`（market-session:<id>）+
      // 会话所属租户的成员资格。跨租户/无成员资格按 404 防枚举（不泄露其他租户会话存在性）；
      // 不再使用 `hasAction`（roles/permissions）作为授权依据，也不跳过 PDP。
      let humanRead = false;
      if (humanIdentity) {
        if (authDisabled()) {
          humanRead = true;
        } else {
          if (!session.tenantId || !humanTenantIdsOf(req).includes(session.tenantId)) {
            fail(404, 'SESSION_NOT_FOUND', 'session not found');
          }
          await requireHumanSessionRead(pool, req, 'mkt.session.manifest');
          humanRead = true;
        }
      }

      assertClaimedResourceMatches(req, session);

      if (!humanRead) {
        const identity = resourceIdentityForSession(req, session);
        if (!identity) {
          if (!authDisabled() && !auth.userId && !auth.nodeId && !auth.serviceId) {
            fail(401, 'AUTHENTICATION_REQUIRED', 'an authenticated principal is required to read a SessionManifest');
          }
          fail(403, 'NODE_IDENTITY_REQUIRED', 'E-02 requires the session-bound resource identity');
        }
        await assertResourceGate(pool, req, identity, new Date());
      }

      // P1-E3-01（li 2026-11-19）：只对终止或关闭中的状态拒绝下发 Manifest；READY / DEGRADED_READY / ACTIVE 等开口。
      if ((CLOSED_SESSION_STATUSES as readonly string[]).includes(session.status)) {
        fail(
          409,
          'SESSION_TERMINATED',
          `session status ${session.status} cannot receive a SessionManifest`,
          { status: session.status },
        );
      }

      if (!humanRead) {
        // 资源首次取 Manifest 即进入 LOADING（ready-evidence-schema §3 状态机）。
        if (await markSessionLoading(pool, sessionId)) session.status = 'LOADING';
      }

      const resource = await getDshResourceSnapshot(pool, {
        tenantId: session.tenantId,
        resourceId: session.resourceId,
      });
      // P11-140/153：E-02 响应 `session.resource` 增加嵌套 attestation health（additive）。
      // 既有 `attestationDigest`/`attestationState`/`attestationExpiresAt` 保留且语义不变；
      // 签名 Manifest 正文 `manifest.resource` 不增加字段（避免改变 contentDigest/签名）。
      const resourceView = resource
        ? { ...resource, attestation: projectSnapshotAttestation(resource, new Date()) }
        : null;
      let grant: { grantId: string; status: string; expiresAt: string | null } | null = null;
      try {
        const grantSnapshot = await grantSnapshotForSession(pool, { tenantId: session.tenantId, grantId: session.grantId });
        grant = { grantId: grantSnapshot.grantId, status: grantSnapshot.status, expiresAt: grantSnapshot.expiresAt ?? null };
      } catch (error) {
        if (!isGrantFailure(error)) throw error;
        grant = {
          grantId: session.grantId,
          status: error.code === 'GRANT_REVOKED' ? 'REVOKED' : error.code === 'GRANT_EXPIRED' ? 'EXPIRED' : 'UNKNOWN',
          expiresAt: null,
        };
      }

      reply.header('X-EAAGP-Manifest-Digest', String(manifestRow.digest));
      reply.header('Cache-Control', 'no-store');
      return {
        manifest,
        session: {
          sessionId: session.sessionId,
          tenantId: session.tenantId,
          status: session.status,
          sessionManifestDigest: session.manifestDigest,
          revocationEpoch: session.revocationEpoch,
          manifestStatus: manifestRow.status,
          lease: {
            leaseId: lease.leaseId ?? leaseRow.lease_id,
            nonce: lease.nonce ?? leaseRow.nonce,
            sequence: lease.sequence ?? leaseRow.sequence,
            status: leaseRow.status,
            issuedAt: lease.issuedAt ?? null,
            expiresAt: lease.expiresAt ?? null,
            renewAfter: lease.renewAfter ?? null,
            // C2-3：节点续租需要 lease_generation；普通续租不改变它（契约 §4.2）。
            leaseGeneration: Number(leaseRow.lease_generation ?? 1),
            lastRenewedAt: leaseRow.last_renewed_at ?? null,
            renewalGraceUntil: leaseRow.renewal_grace_until ?? null,
          },
          grant,
          resource: resourceView,
        },
        lease: {
          leaseId: lease.leaseId ?? leaseRow.lease_id,
          nonce: lease.nonce ?? leaseRow.nonce,
          sequence: lease.sequence ?? leaseRow.sequence,
          status: leaseRow.status,
          issuedAt: lease.issuedAt ?? null,
          expiresAt: lease.expiresAt ?? null,
          renewAfter: lease.renewAfter ?? null,
          leaseGeneration: Number(leaseRow.lease_generation ?? 1),
          lastRenewedAt: leaseRow.last_renewed_at ?? null,
          renewalGraceUntil: leaseRow.renewal_grace_until ?? null,
        },
        serverTime: new Date().toISOString(),
      };
    } catch (error) {
      return respondFailure(reply, req, error);
    }
  });

  // E-03：接收签名 Ready 证据；幂等键 (sessionId, manifestDigest, nonce)。
  app.post(`${SESSION_PATHS.base}/:sessionId/ready`, async (req, reply) => {
    try {
      const { sessionId } = req.params as { sessionId: string };
      const session = await loadSession(pool, sessionId);
      if (!session) fail(404, 'SESSION_NOT_FOUND', 'session not found');
      assertClaimedResourceMatches(req, session);

      const identity = resourceIdentityForSession(req, session);
      if (!identity) {
        fail(403, 'NODE_IDENTITY_REQUIRED', 'E-03 requires the session-bound resource identity; human principals cannot submit Ready evidence');
      }
      const now = new Date();
      await assertResourceGate(pool, req, identity, now);

      const body = bodyOf(req);
      const evidence = body.evidence && typeof body.evidence === 'object'
        ? body.evidence as Record<string, any>
        : body;
      const nonce = String((evidence as any)?.lease?.nonce ?? '');
      const manifestDigest = String((evidence as any)?.sessionManifestDigest ?? session.manifestDigest);
      let idempotencyKey = idempotencyKeyOf(req, body, false);
      if (!idempotencyKey) {
        // 契约要求：Idempotency-Key=(sessionId, manifestDigest, nonce)。
        idempotencyKey = digestContent({ sessionId, manifestDigest, nonce });
      }

      const result = await submitReady(pool, {
        sessionId,
        evidence,
        idempotencyKey,
        now,
        readyTimeoutSeconds: readyTimeoutSeconds(),
        allowDegradedReady: allowDegradedReady(),
      });

      if (!result.ok) {
        const code = result.validation?.errorCode ?? 'READY_INVALID';
        return reply.code(readyHttpStatus(code)).send({
          error: {
            code,
            message: 'Ready evidence validation failed; lease stays ISSUED and the session is LOAD_FAILED',
            requestId: requestIdOf(req),
            details: { steps: result.validation?.steps ?? [], sessionStatus: result.sessionStatus },
          },
        });
      }

      if (result.replay) reply.header('Idempotent-Replay', 'true');
      return reply.code(200).send({
        status: result.status,
        sessionId,
        manifestDigest,
        lease: result.lease,
        leaseToken: null,
        sessionStatus: result.sessionStatus,
      });
    } catch (error) {
      return respondFailure(reply, req, error);
    }
  });

  // GAPC-P0-07 B 侧：手工消费新的 DENY Decision（`STOP_SESSION_AND_REVOKE_LEASE`）。
  // 由 tool gate / 运维/受控调用方在得到新 DENY Decision 后调用；终止对应 Session/Lease，并把同一
  // Decision ID（`authorization_decisions.id`）提交给 RUN 收尾在途 TaskRun（默认同进程 helper，
  // 等价 RUN `POST /api/v1/task-runs/:id/authorization-decision` 逻辑；不直接改 TaskRun）。
  // 失败关闭：无 Decision / 旧 ALLOW / 错误策略 / DENY_ONLY / 不匹配 Session/TaskRun/Grant /
  // 旧 epoch 均不终止；RUN 提交失败返回 502 且不回滚已终止的 Session/Lease。
  app.post(`${SESSION_PATHS.base}/:sessionId/authorization-decision`, async (req, reply) => {
    try {
      if (!authDisabled()) {
        const auth = authOf(req);
        if (!auth.nodeId && !auth.serviceId && !auth.userId) {
          fail(401, 'AUTHENTICATION_REQUIRED', 'an authenticated principal is required');
        }
        if (!auth.nodeId && !auth.serviceId && !hasAction(req, SESSION_DECISION_CONSUME_ACTION)) {
          fail(403, 'AUTHZ_DENIED', `missing action ${SESSION_DECISION_CONSUME_ACTION}`);
        }
      }
      const { sessionId } = req.params as { sessionId: string };
      const body = bodyOf(req);
      const decisionId = typeof body.decisionId === 'string' && body.decisionId.trim() ? body.decisionId.trim() : '';
      if (!decisionId) {
        fail(
          400,
          'AUTHORIZATION_DECISION_REQUIRED',
          'decisionId is required; session-api does not choose termination without a Decision',
        );
      }
      const taskRunId = typeof body.taskRunId === 'string' && body.taskRunId.trim() ? body.taskRunId.trim() : null;
      const session = await loadSession(pool, sessionId);
      if (!session) fail(404, 'SESSION_NOT_FOUND', 'session not found');
      const authorized = await authorizeSessionDecisionConsumer(pool, req, session!);
      const result = await consumeGrantDecisionForSession(pool, {
        decisionId,
        sessionId,
        taskRunId,
        tenantId: authorized.tenantId,
        actor: authorized.actor,
        origin: 'session-api',
        ...(options.runSubmitter ? { runSubmitter: options.runSubmitter } : {}),
      });
      if (!result.ok) {
        fail(
          502,
          'AUTHORIZATION_DECISION_RUN_SUBMISSION_FAILED',
          'session/lease were terminated but the RUN decision submission failed; retry with the same decisionId',
          {
            decisionId: result.decisionId,
            sessionId: result.sessionId,
            sessionTerminated: result.session.afterStatus === 'TERMINATED',
            leaseRevoked: result.leases.some((lease) => lease.changed),
            retryable: true,
            runSubmission: result.runSubmission,
          },
        );
      }
      return result;
    } catch (error) {
      return respondFailure(reply, req, error);
    }
  });

  // C2-3（task-14）：执行期 Lease 续租端点（节点身份 mTLS + 会话资源门禁 + 幂等 + 宽限）。
  registerLeaseRenewal(app, pool);
  // P1-5：Manifest KNOWLEDGE/CONTEXT REFERENCE 的运行期解析（10 检查点，RIT-only）。
  // 注册点放在既有 `registerDeliverySessions` 内，避免改 `src/index.ts` 的装配（该文件不在本卡可改范围）；
  // 路由安全登记（src/route-security.ts）同属所有权边界，见实施注记 §8。
  registerRuntimeResolve(app, pool);
}
