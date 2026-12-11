/**
 * P1-7 Runtime Identity HTTP 端点（契约 §3.1 / §3.2 / §3.3）。
 *
 *   POST /api/v1/runtime/identity/token    签发 RIT（节点 enrollment 身份 / mTLS 服务身份）
 *   GET  /api/v1/runtime/identity/keys     JWKS（公钥，无秘密）
 *   POST /api/v1/runtime/identity/revoke   单 token（jti）或整节点（epoch+1）
 *
 * 注册位置：由 `auth.ts` 的 `registerAuth()` 末尾调用 `registerRuntimeIdentityRoutes()`。
 * 原因（硬约束）：`index.ts` 属禁止修改范围，而 RIT 端点必须进入生产装配；把它挂到既有
 * 认证模块既避免改动入口文件，又与「认证」语义一致（human SSO + machine identity 同一模块）。
 *
 * 安全边界：
 *   - 请求体自报的 `nodeId` 只作**选择器**，权威主体来自 `req.auth`（mTLS 证书映射 / 服务身份）；
 *   - 人类 admin 默认不能签发 RIT（`RUNTIME_IDENTITY_NOT_NODE`），仅隔离开发环境或显式
 *     `RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE=true` 的 break-glass 允许，且写审计；
 *   - 响应与日志不包含 token 明文以外的任何私钥；签发审计只记 `jti/nodeId/scope/exp`。
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  RUNTIME_IDENTITY_DEFAULT_TTL_SECONDS,
  RUNTIME_IDENTITY_MAX_TTL_SECONDS,
  type RuntimeIdentityAudience,
} from './claims.js';
import {
  RUNTIME_IDENTITY_ERROR_CODES as CODES,
  isRuntimeIdentityError,
  ritError,
  toRuntimeIdentityError,
} from './errors.js';
import { loadRuntimeIdentityKeyring, runtimeIdentityJwks } from './keys.js';
import {
  issueRuntimeIdentity,
  revokeRuntimeIdentityNode,
  type IssueRuntimeIdentityResult,
} from './authority.js';
import { recordRuntimeAuditEvent, type RuntimeActor } from './audit.js';
import {
  RUNTIME_IDENTITY_REVOCATION_TABLE,
  revokeRuntimeIdentityToken,
  loadRuntimeIdentityNode,
} from './revocation.js';

export const RUNTIME_IDENTITY_TOKEN_PATH = '/api/v1/runtime/identity/token';
export const RUNTIME_IDENTITY_KEYS_PATH = '/api/v1/runtime/identity/keys';
export const RUNTIME_IDENTITY_REVOKE_PATH = '/api/v1/runtime/identity/revoke';

/** 整节点撤销的审批/审计动作名。 */
export const RUNTIME_IDENTITY_ISSUE_ACTION = 'runtime.identity.issue';
export const RUNTIME_IDENTITY_REVOKE_ACTION = 'runtime.identity.revoke';

const PLATFORM_ADMIN_ROLES = Object.freeze(['admin']);
const TENANT_ADMIN_ROLES = Object.freeze(['tenant-gateway-admin', 'tenant-admin']);

interface RuntimeIdentityRouteDb {
  query: (text: string, values?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }>;
}

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

function requestIdOf(req: FastifyRequest): string {
  const id = (req as { id?: unknown }).id;
  return typeof id === 'string' && id ? id : 'runtime-identity';
}

function rolesOf(req: FastifyRequest): string[] {
  const auth = (req as any).auth ?? {};
  return (Array.isArray(auth.roles) ? auth.roles : []).map((role: unknown) => String(role).trim().toLowerCase());
}

function authString(req: FastifyRequest, key: string): string | null {
  const value = ((req as any).auth ?? {})[key];
  return isNonEmptyString(value) ? value.trim() : null;
}

function tenantIdsOf(req: FastifyRequest): string[] {
  const auth = (req as any).auth ?? {};
  const list = Array.isArray(auth.tenantIds) ? auth.tenantIds : [];
  return list.filter((value: unknown): value is string => isNonEmptyString(value)).map((value: string) => value.trim());
}

function sendError(reply: FastifyReply, req: FastifyRequest, error: unknown, fallbackStatus = 500): FastifyReply {
  const failure = toRuntimeIdentityError(error, 'RUNTIME_IDENTITY_INVALID');
  const body = {
    error: {
      code: failure.code,
      message: failure.message,
      requestId: requestIdOf(req),
      ...(failure.details ? { details: failure.details } : {}),
    },
  };
  const status = isRuntimeIdentityError(error) ? error.status : fallbackStatus;
  return reply.code(status).send(body);
}

function isAdmin(req: FastifyRequest): boolean {
  return rolesOf(req).some((role) => PLATFORM_ADMIN_ROLES.includes(role));
}

function isTenantAdmin(req: FastifyRequest): boolean {
  return rolesOf(req).some((role) => TENANT_ADMIN_ROLES.includes(role));
}

/**
 * 签发调用者判定：
 *   - `req.auth.nodeId` = 已 enrolled 节点（mTLS 证书映射）→ 只能为本节点签发；
 *   - `req.auth.serviceId` → 服务身份，租户由 `SERVICE_TENANT_ID` 决定；
 *   - 人类 admin：默认拒绝（admin JWT 不是节点身份）；仅隔离开发环境 / 显式 break-glass。
 */
function resolveIssuer(req: FastifyRequest, requestedNodeId: string | null, requestedServiceId: string | null, env: NodeJS.ProcessEnv): {
  kind: 'node' | 'service';
  nodeId: string | null;
  serviceId: string | null;
  tenantId: string | null;
} {
  const authNodeId = authString(req, 'nodeId');
  if (authNodeId) {
    if (requestedNodeId && requestedNodeId !== authNodeId) {
      throw ritError(CODES.RUNTIME_IDENTITY_INVALID, 'a node may only request a runtime identity for itself', {
        details: { authenticatedNodeId: authNodeId, requestedNodeId },
      });
    }
    return { kind: 'node', nodeId: authNodeId, serviceId: null, tenantId: authString(req, 'tenantId') };
  }
  const authServiceId = authString(req, 'serviceId');
  if (authServiceId) {
    if (requestedServiceId && requestedServiceId !== authServiceId) {
      throw ritError(CODES.RUNTIME_IDENTITY_INVALID, 'a service may only request a runtime identity for itself', {
        details: { authenticatedServiceId: authServiceId, requestedServiceId },
      });
    }
    return { kind: 'service', nodeId: null, serviceId: authServiceId, tenantId: authString(req, 'serviceTenantId') };
  }
  const allowAdmin = env.AUTH_DISABLED === 'true' || env.RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE === 'true';
  if (allowAdmin && isAdmin(req)) {
    if (requestedNodeId) return { kind: 'node', nodeId: requestedNodeId, serviceId: null, tenantId: null };
    if (requestedServiceId) return { kind: 'service', nodeId: null, serviceId: requestedServiceId, tenantId: null };
    throw ritError(CODES.RUNTIME_IDENTITY_INVALID, 'requested nodeId or serviceId is required');
  }
  throw ritError(CODES.RUNTIME_IDENTITY_NOT_NODE, 'runtime identity issuance requires an enrolled node or service identity (human/admin JWT is not a runtime identity)');
}

/** 签发审计 actor：签发动作没有会话/代办（node-level）。 */
function issueAuditActor(result: IssueRuntimeIdentityResult): RuntimeActor {
  return {
    runtimeIdentity: result.claims.sub,
    tenantId: result.claims.tenantId,
    sessionId: null,
    taskId: null,
    grantId: null,
    delegatedBy: null,
  };
}

export interface RegisterRuntimeIdentityRoutesOptions {
  env?: NodeJS.ProcessEnv;
  now?: () => number;
}

/** 注册 RIT 三个端点（生产由 `auth.ts` 调用；测试可直接注册到最小 app）。 */
export function registerRuntimeIdentityRoutes(
  app: FastifyInstance,
  pool: RuntimeIdentityRouteDb,
  options: RegisterRuntimeIdentityRoutesOptions = {},
): void {
  const env = options.env ?? process.env;
  const nowSeconds = () => Math.floor((options.now ? options.now() : Date.now()) / 1000);

  app.post(RUNTIME_IDENTITY_TOKEN_PATH, async (req: FastifyRequest, reply: FastifyReply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const requestedNodeId = isNonEmptyString(body.nodeId) ? body.nodeId.trim() : null;
    const requestedServiceId = isNonEmptyString(body.serviceId) ? body.serviceId.trim() : null;
    let issuer: ReturnType<typeof resolveIssuer>;
    try {
      issuer = resolveIssuer(req, requestedNodeId, requestedServiceId, env);
    } catch (error) {
      return sendError(reply, req, error, 403);
    }

    const requestedScope = Array.isArray(body.requestedScope)
      ? body.requestedScope.filter((value): value is string => typeof value === 'string')
      : [];
    const ttlSeconds = body.ttlSeconds === undefined ? RUNTIME_IDENTITY_DEFAULT_TTL_SECONDS : Number(body.ttlSeconds);

    let issued: IssueRuntimeIdentityResult;
    try {
      issued = await issueRuntimeIdentity(pool, {
        kind: issuer.kind,
        nodeId: issuer.nodeId,
        serviceId: issuer.serviceId,
        resourceId: isNonEmptyString(body.resourceId) ? body.resourceId.trim() : '',
        requestedScope,
        ttlSeconds,
        audience: (isNonEmptyString(body.audience) ? body.audience.trim() : 'eaagp-gateway') as RuntimeIdentityAudience,
        tenantId: isNonEmptyString(body.tenantId) ? body.tenantId.trim() : issuer.tenantId,
        nowSeconds: nowSeconds(),
        env,
      });
    } catch (error) {
      return sendError(reply, req, error, 422);
    }

    // 审计是强制项：审计失败 → 不返回 token（fail-closed）。
    try {
      await recordRuntimeAuditEvent(pool, {
        runtimeActor: issueAuditActor(issued),
        action: RUNTIME_IDENTITY_ISSUE_ACTION,
        resource: issued.claims.sub,
        outcome: 'PERMIT',
        reasonCode: 'RUNTIME_IDENTITY_ISSUED',
        requestId: requestIdOf(req),
        details: {
          jti: issued.jti,
          nodeId: issued.claims.nodeId,
          kind: issued.claims.kind,
          scope: issued.scope,
          exp: issued.claims.exp,
          resourceId: issued.claims.resourceId,
          audience: issued.claims.aud,
        },
      });
    } catch (error) {
      return sendError(reply, req, error, 503);
    }

    reply.header('cache-control', 'no-store');
    return {
      token: issued.token,
      jti: issued.jti,
      expiresAt: issued.expiresAt,
      issuedAt: issued.issuedAt,
      kid: issued.kid,
      scope: issued.scope,
      audience: issued.claims.aud,
      tenantId: issued.claims.tenantId,
      resourceId: issued.claims.resourceId,
    };
  });

  app.get(RUNTIME_IDENTITY_KEYS_PATH, async (req: FastifyRequest, reply: FastifyReply) => {
    // 认证由全局 onRequest 保证（mTLS 节点 / 服务 / human）；公钥无秘密，按 kid 版本化。
    try {
      const keyring = loadRuntimeIdentityKeyring({ env, nowSeconds: nowSeconds() });
      reply.header('cache-control', 'no-store');
      return { ...runtimeIdentityJwks(keyring), maxTtlSeconds: RUNTIME_IDENTITY_MAX_TTL_SECONDS };
    } catch (error) {
      return sendError(reply, req, error, 503);
    }
  });

  app.post(RUNTIME_IDENTITY_REVOKE_PATH, async (req: FastifyRequest, reply: FastifyReply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const jti = isNonEmptyString(body.jti) ? body.jti.trim() : null;
    const nodeId = isNonEmptyString(body.nodeId) ? body.nodeId.trim() : null;
    const reason = isNonEmptyString(body.reason) ? body.reason.trim() : 'operator-revoked';
    const revokedBy = authString(req, 'userId') ?? authString(req, 'serviceId') ?? authString(req, 'nodeId') ?? 'unknown';

    if (!isAdmin(req) && !isTenantAdmin(req)) {
      return sendError(reply, req, ritError(CODES.RUNTIME_IDENTITY_NOT_NODE, 'runtime identity revocation requires an administrator (human console only)'), 403);
    }
    if (!jti && !nodeId) {
      return sendError(reply, req, ritError(CODES.RUNTIME_IDENTITY_INVALID, 'revoke requires jti or nodeId'), 422);
    }

    // 租户解析：请求体 → 认证上下文；租户管理员只能操作本租户。
    let tenantId = isNonEmptyString(body.tenantId) ? body.tenantId.trim() : null;
    if (nodeId) {
      try {
        const node = await loadRuntimeIdentityNode(pool, nodeId);
        if (!node) {
          return sendError(reply, req, ritError(CODES.RUNTIME_IDENTITY_INVALID, 'node to revoke does not exist', { details: { nodeId } }), 404);
        }
        tenantId = tenantId ?? node.tenant_id;
        if (!isAdmin(req)) {
          const allowed = tenantIdsOf(req);
          if (!tenantId || !allowed.includes(tenantId)) {
            return sendError(reply, req, ritError(CODES.RUNTIME_IDENTITY_TENANT_MISMATCH, 'tenant administrator may only revoke nodes in its own tenant', { details: { nodeId, tenantId } }), 403);
          }
        }
      } catch (error) {
        if (isRuntimeIdentityError(error)) return sendError(reply, req, error);
        return sendError(reply, req, error, 503);
      }
    } else if (!isAdmin(req)) {
      const allowed = tenantIdsOf(req);
      tenantId = tenantId ?? authString(req, 'tenantId') ?? authString(req, 'defaultTenantId') ?? allowed[0] ?? null;
      if (!tenantId || !allowed.includes(tenantId)) {
        return sendError(reply, req, ritError(CODES.RUNTIME_IDENTITY_TENANT_MISMATCH, 'tenant administrator must select a tenant it belongs to when revoking a token'), 403);
      }
    }
    tenantId = tenantId ?? '(unattributed)';

    try {
      if (nodeId) {
        const newEpoch = await revokeRuntimeIdentityNode(pool, nodeId);
        if (newEpoch === null) {
          return sendError(reply, req, ritError(CODES.RUNTIME_IDENTITY_INVALID, 'node to revoke does not exist', { details: { nodeId } }), 404);
        }
        await recordRuntimeAuditEvent(pool, {
          runtimeActor: { runtimeIdentity: `runtime:node:${nodeId}`, tenantId, sessionId: null, taskId: null, grantId: null, delegatedBy: null },
          action: RUNTIME_IDENTITY_REVOKE_ACTION,
          resource: `runtime:node:${nodeId}`,
          outcome: 'PERMIT',
          reasonCode: 'RUNTIME_IDENTITY_NODE_REVOKED',
          requestId: requestIdOf(req),
          details: { nodeId, revocationEpoch: newEpoch, reason, revokedBy },
        });
        reply.header('cache-control', 'no-store');
        return { nodeId, revocationEpoch: newEpoch, revoked: true };
      }

      const expiresAt = isNonEmptyString(body.expiresAt)
        ? body.expiresAt.trim()
        // 未提供原 token exp 时按契约最大 TTL 兜底：只要覆盖 token 剩余寿命即可（过期后 token 本身也被拒）。
        : new Date((nowSeconds() + RUNTIME_IDENTITY_MAX_TTL_SECONDS) * 1000).toISOString();
      const result = await revokeRuntimeIdentityToken(pool, {
        jti: jti as string,
        tenantId,
        nodeId,
        subject: isNonEmptyString(body.subject) ? body.subject.trim() : jti as string,
        reason,
        revokedBy,
        expiresAt,
      });
      await recordRuntimeAuditEvent(pool, {
        runtimeActor: { runtimeIdentity: `runtime:token:${jti}`, tenantId, sessionId: null, taskId: null, grantId: null, delegatedBy: null },
        action: RUNTIME_IDENTITY_REVOKE_ACTION,
        resource: `runtime:token:${jti}`,
        outcome: 'PERMIT',
        reasonCode: 'RUNTIME_IDENTITY_TOKEN_REVOKED',
        requestId: requestIdOf(req),
        details: { jti, reason, revokedBy, expiresAt, inserted: result.inserted, table: RUNTIME_IDENTITY_REVOCATION_TABLE },
      });
      reply.header('cache-control', 'no-store');
      return { jti, revoked: true, expiresAt: result.expiresAt, inserted: result.inserted };
    } catch (error) {
      return sendError(reply, req, error, 503);
    }
  });
}

/** 供测试/诊断：端点清单（防止与 runbook 文档漂移）。 */
export const RUNTIME_IDENTITY_HTTP_PATHS = Object.freeze([
  RUNTIME_IDENTITY_TOKEN_PATH,
  RUNTIME_IDENTITY_KEYS_PATH,
  RUNTIME_IDENTITY_REVOKE_PATH,
]);
