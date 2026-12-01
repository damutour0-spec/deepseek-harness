/**
 * P1-7 Runtime Identity PEP 接入（调用点级）。
 *
 * 适用范围（P1 的「运行侧」操作）：
 *   - MCP 网关工具门 `POST /gateway/mcp/check`；
 *   - ERP MCP `tools/call`（工具门）；
 *   - 节点 / 运行时实例心跳；
 *   - 知识检索 / 上下文解析（由各 handler 显式调用）。
 *
 * 过渡（契约 §6）：
 *   - `RUNTIME_IDENTITY_MODE`：`off` | `shadow`（默认）| `enforce`。默认 shadow 让 P0 链路在切换期
 *     继续可用（失败只记录不阻断），P1-9 验收前切 `enforce`；
 *   - `RUNTIME_IDENTITY_LEGACY_JWT`：`allow` | `deny`（默认 `deny`）。只要请求用 **human JWT 作为
 *     运行身份**，默认一律 401 `RUNTIME_LEGACY_JWT_FORBIDDEN` —— 这是 P1-7 的核心收紧项，
 *     与 mode 无关（admin JWT 只能用于 human 控制台）。切换期需要临时放行时显式置 `allow`。
 *
 * 与全局 route-PEP 的关系：本模块不替代 `pep.ts` 的 PDP；RIT 只是「机器身份认证 + 粗粒度 scope
 * 预检」，放行结论仍由 PDP（Session/Task/Grant/Policy）给出。
 */
import { verifyToken } from '../auth-tokens.js';
import {
  type RuntimeIdentityAudience,
  type RuntimeIdentityScope,
} from './claims.js';
import {
  RUNTIME_IDENTITY_ERROR_CODES as CODES,
  isRuntimeIdentityError,
  ritError,
  toRuntimeIdentityError,
  type RuntimeIdentityError,
} from './errors.js';
import {
  authenticateRuntimeIdentity,
  runtimeActorOf,
  runtimeBindingOf,
  type RuntimeIdentityContext,
} from './authority.js';
import { legacyRuntimeActorOf, recordRuntimeAuditEvent, type RuntimeActor } from './audit.js';
import { boundAuditResource, boundAuditUrl } from './audit-input.js';
import { loadRuntimeIdentityKeyring, RUNTIME_IDENTITY_KEY_PURPOSE } from './keys.js';
import type { RuntimeIdentityDb } from './revocation.js';
import { looksLikeRuntimeIdentityToken, verifyRuntimeIdentityToken } from './token.js';

export type RuntimeIdentityMode = 'off' | 'shadow' | 'enforce';
export type LegacyIdentityPolicy = 'allow' | 'deny';

export const RUNTIME_IDENTITY_MODE_ENV = 'RUNTIME_IDENTITY_MODE';
export const RUNTIME_IDENTITY_LEGACY_JWT_ENV = 'RUNTIME_IDENTITY_LEGACY_JWT';

/** 模式解析：非法值回退 `shadow`（fail-safe：拼写错误不能静默关闭观测）。 */
export function runtimeIdentityMode(env: NodeJS.ProcessEnv = process.env): RuntimeIdentityMode {
  const raw = String(env[RUNTIME_IDENTITY_MODE_ENV] ?? 'shadow').trim().toLowerCase();
  return raw === 'off' || raw === 'enforce' || raw === 'shadow' ? raw : 'shadow';
}

/** legacy JWT 策略：只接受 `allow`；其余（含拼写错误）一律 `deny`（fail-closed）。 */
export function legacyIdentityPolicy(env: NodeJS.ProcessEnv = process.env): LegacyIdentityPolicy {
  return String(env[RUNTIME_IDENTITY_LEGACY_JWT_ENV] ?? '').trim().toLowerCase() === 'allow' ? 'allow' : 'deny';
}

export interface RuntimeRequestLike {
  headers?: Record<string, string | string[] | undefined>;
  auth?: unknown;
  id?: string;
  url?: string;
}

/** `Authorization: Bearer <token>`（大小写不敏感）。 */
export function bearerTokenOf(req: RuntimeRequestLike | null | undefined): string | null {
  const raw = req?.headers?.authorization;
  const header = Array.isArray(raw) ? raw[0] : raw;
  if (typeof header !== 'string') return null;
  const match = /^\s*Bearer\s+(\S+)\s*$/i.exec(header);
  return match ? match[1] : null;
}

export interface AuthorizeRuntimeOperationOptions {
  db: RuntimeIdentityDb;
  /** 端点受众（逐字匹配）。 */
  audience: RuntimeIdentityAudience | string;
  /** 审计/诊断用动作名（不参与授权判定）。 */
  action: string;
  resource?: string;
  requiredScope?: RuntimeIdentityScope | null;
  requiredAnyScope?: readonly RuntimeIdentityScope[] | null;
  sessionId?: string | null;
  taskId?: string | null;
  grantId?: string | null;
  claimedDelegatedBy?: string | null;
  requireSession?: boolean;
  requireTask?: boolean;
  /** 请求声明的租户（与 token/会话交叉校验）。 */
  expectedTenantId?: string | null;
  /** 会话绑定强度（见 authority：网关的 sessionId 是声明值 → optional）。 */
  sessionBinding?: 'required' | 'optional';
  /** `enforce` 下无 RIT 是否拒绝；默认 true。 */
  requireIdentity?: boolean;
  /** 拒绝时是否写 `runtime_audit_event`（默认 true，契约要求拒绝留证）。 */
  auditDenials?: boolean;
  env?: NodeJS.ProcessEnv;
  nowSeconds?: number;
  clockSkewSeconds?: number;
  requestId?: string | null;
  /** DI：测试注入 keyring（缺省从 env 装载）。 */
  keyring?: ReturnType<typeof loadRuntimeIdentityKeyring>;
}

export interface RuntimeAuthorizationDenial {
  status: number;
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export interface RuntimeOperationAuthorization {
  allowed: boolean;
  mode: RuntimeIdentityMode;
  /** 通过认证的 runtime identity（legacy/无 token 时为 null）。 */
  identity: RuntimeIdentityContext | null;
  /** 审计 actor 六字段（identity 存在时）。 */
  runtimeActor: RuntimeActor | null;
  /** true = 本次请求走的是 P0 human JWT / mTLS-only 兼容路径（非 RIT）。 */
  legacyIdentity: boolean;
  /** 拒绝原因（allowed=false）。 */
  error: RuntimeAuthorizationDenial | null;
  /** shadow 模式下本应拒绝的原因（allowed 仍为 true）。 */
  shadowDeny: RuntimeAuthorizationDenial | null;
}

const denialOf = (error: RuntimeIdentityError): RuntimeAuthorizationDenial => ({
  status: error.status,
  code: error.code,
  message: error.message,
  ...(error.details ? { details: error.details } : {}),
});

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

function humanJwtPayload(token: string, env: NodeJS.ProcessEnv): Record<string, unknown> | null {
  // 两段 HMAC = P0 human token（`auth-tokens.ts`）；三段 RIT 不走这里。
  if (token.split('.').length !== 2) return null;
  try {
    return verifyToken(token, { env });
  } catch {
    return null;
  }
}

/**
 * 失败路径的审计归属：只在**签名已验证**时采信 token 的 sub/tenantId。
 * （未验签的 payload 不参与审计，避免攻击者用伪造 token 污染 audit actor。）
 */
export function runtimeAuditActorOfVerifiedToken(
  token: string,
  options: { env?: NodeJS.ProcessEnv; keyring?: ReturnType<typeof loadRuntimeIdentityKeyring>; nowSeconds?: number } = {},
): RuntimeActor | null {
  try {
    const env = options.env ?? process.env;
    const keyring = options.keyring ?? loadRuntimeIdentityKeyring({ env, nowSeconds: options.nowSeconds });
    const verified = verifyRuntimeIdentityToken(token, { keyring });
    const sub = typeof verified.payload.sub === 'string' ? verified.payload.sub.trim() : '';
    const tenantId = typeof verified.payload.tenantId === 'string' ? verified.payload.tenantId.trim() : '';
    return sub && tenantId ? { runtimeIdentity: sub, tenantId, sessionId: null, taskId: null, grantId: null, delegatedBy: null } : null;
  } catch {
    return null;
  }
}

function auditIdentityOfToken(
  token: string,
  options: AuthorizeRuntimeOperationOptions,
  env: NodeJS.ProcessEnv,
): { runtimeIdentity: string; tenantId: string } | null {
  const actor = runtimeAuditActorOfVerifiedToken(token, {
    env,
    keyring: options.keyring ?? loadRuntimeIdentityKeyring({ env, nowSeconds: options.nowSeconds }),
    nowSeconds: options.nowSeconds,
  });
  return actor ? { runtimeIdentity: actor.runtimeIdentity, tenantId: actor.tenantId } : null;
}

export interface RuntimeAudienceDenialAuditInput {
  /** 端点期望的受众（逐字）。 */
  audience: string;
  /** 拒绝错误码（默认 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH`）。 */
  errorCode?: string;
  /** 审计动作（gate 用 `runtime.endpoint.audience`；路由 PEP 用业务动作以保持可关联）。 */
  action: string;
  /** 审计资源（gate 用 `METHOD 路由`；路由 PEP 用业务资源）。 */
  resource: string;
  requestId?: string | null;
  /** 判定来源与诊断字段（写入 details，便于区分 gate / route / shadow / enforce）。 */
  details?: Record<string, unknown>;
  env?: NodeJS.ProcessEnv;
  keyring?: ReturnType<typeof loadRuntimeIdentityKeyring>;
  nowSeconds?: number;
}

/**
 * G1-B / G2（AC4）：受众拒绝必须留下**可辨识**的 DENY 审计。
 *
 * 与「响应是否折叠」解耦：
 *   - 全局受众门（enforce，401 直接返回）：`details.audienceGate='endpoint-registry'`；
 *   - 路由 PEP shadow（响应折叠为 `RUNTIME_IDENTITY_REQUIRED`）：`details.shadowFolded=true`。
 * 审计 actor 在 token 验签通过时取自 token（sub/tenantId），未验签才回退到
 * `runtime-audience-denied:*` 占位（绝不使用 `legacy-human-jwt`）。
 *
 * best-effort：审计写入失败不改变既有拒绝/折叠语义（拒绝仍然发生；shadow 不得被审计
 * 存储拖成 503）。enforce 路径的「拒绝留证失败 → 503」由各调用点既有的 deny() 负责。
 */
export async function recordRuntimeAudienceDenialAudit(
  db: RuntimeIdentityDb,
  token: string | null | undefined,
  req: RuntimeRequestLike | null | undefined,
  input: RuntimeAudienceDenialAuditInput,
): Promise<boolean> {
  const errorCode = input.errorCode ?? CODES.RUNTIME_IDENTITY_AUDIENCE_MISMATCH;
  const verifiedActor = typeof token === 'string' && token ? runtimeAuditActorOfVerifiedToken(token, {
    env: input.env,
    keyring: input.keyring,
    nowSeconds: input.nowSeconds,
  }) : null;
  const actor = verifiedActor ?? legacyRuntimeActorOf(req?.auth, { label: 'runtime-audience-denied' });
  // SEC C3/L4：`resource` / `requestUrl` 是攻击者可控输入，写入审计前统一限长。
  const requestUrl = boundAuditUrl(req?.url);
  const requestUrlTruncated = typeof req?.url === 'string' && typeof requestUrl === 'string'
    ? req.url.trim().length > requestUrl.length
    : false;
  try {
    await recordRuntimeAuditEvent(db, {
      runtimeActor: actor,
      action: input.action,
      resource: boundAuditResource(input.resource) ?? input.resource,
      outcome: 'DENY',
      reasonCode: errorCode,
      requestId: input.requestId ?? (typeof req?.id === 'string' ? req.id : null),
      details: {
        runtimeIdentityMode: runtimeIdentityMode(input.env),
        audience: input.audience,
        error: errorCode,
        actorFromVerifiedToken: verifiedActor !== null,
        ...(requestUrl ? { requestUrl } : {}),
        ...(requestUrlTruncated ? { requestUrlTruncated: true } : {}),
        ...(input.details ?? {}),
      },
    });
    return true;
  } catch {
    return false;
  }
}


/**
 * 运行侧操作的统一入口：取 RIT → 认证 → scope 预检；失败按 mode/legacy 策略决定是否阻断。
 * 返回 `allowed=true` 的 RIT 路径仍必须继续走 PDP（token 不是授权）。
 */
export async function authorizeRuntimeOperation(
  req: RuntimeRequestLike | null | undefined,
  options: AuthorizeRuntimeOperationOptions,
): Promise<RuntimeOperationAuthorization> {
  const env = options.env ?? process.env;
  const mode = runtimeIdentityMode(env);
  const base: Omit<RuntimeOperationAuthorization, 'allowed' | 'legacyIdentity' | 'error' | 'shadowDeny' | 'identity' | 'runtimeActor'> = { mode };
  const token = bearerTokenOf(req);

  const deny = async (
    denial: RuntimeAuthorizationDenial,
    auditActor: RuntimeActor | null,
  ): Promise<RuntimeOperationAuthorization> => {
    if (options.auditDenials !== false) {
      const actor = auditActor ?? legacyRuntimeActorOf(req?.auth, { label: 'runtime-denied' });
      try {
        await recordRuntimeAuditEvent(options.db, {
          runtimeActor: actor,
          action: options.action,
          // SEC C3/L4：路由 PEP 的 resource 也可能含请求体声明值 → 审计前限长（拒绝语义不变）。
          resource: boundAuditResource(options.resource ?? options.action) ?? (options.resource ?? options.action),
          outcome: 'DENY',
          reasonCode: denial.code,
          requestId: options.requestId ?? (typeof req?.id === 'string' ? req.id : null),
          details: {
            runtimeIdentityMode: mode,
            audience: options.audience,
            legacyIdentity: auditActor === null,
            error: denial.code,
          },
        });
      } catch (auditError) {
        return {
          ...base,
          allowed: false,
          legacyIdentity: auditActor === null,
          identity: null,
          runtimeActor: null,
          error: denialOf(toRuntimeIdentityError(auditError, 'RUNTIME_AUDIT_UNAVAILABLE')),
          shadowDeny: null,
        };
      }
    }
    return { ...base, allowed: false, legacyIdentity: auditActor === null, identity: null, runtimeActor: null, error: denial, shadowDeny: null };
  };

  // RIT 路径：优先
  if (isNonEmptyString(token) && looksLikeRuntimeIdentityToken(token)) {
    try {
      const identity = await authenticateRuntimeIdentity(options.db, token, {
        db: options.db,
        audience: options.audience,
        requiredScope: options.requiredScope ?? null,
        requiredAnyScope: options.requiredAnyScope ?? null,
        sessionId: options.sessionId ?? null,
        taskId: options.taskId ?? null,
        grantId: options.grantId ?? null,
        claimedDelegatedBy: options.claimedDelegatedBy ?? null,
        requireSession: options.requireSession,
        requireTask: options.requireTask,
        sessionBinding: options.sessionBinding,
        expectedTenantId: options.expectedTenantId ?? null,
        env,
        nowSeconds: options.nowSeconds,
        clockSkewSeconds: options.clockSkewSeconds,
        keyring: (options.keyring ?? loadRuntimeIdentityKeyring({ env, nowSeconds: options.nowSeconds })) as any,
      });
      return {
        ...base,
        allowed: true,
        legacyIdentity: false,
        identity,
        runtimeActor: runtimeActorOf(identity),
        error: null,
        shadowDeny: null,
      };
    } catch (error) {
      const denial = denialOf(toRuntimeIdentityError(error, 'RUNTIME_IDENTITY_INVALID'));
      // 已验签 token 的失败（scope/撤销/纪元/会话绑定）：审计仍归属真实运行身份。
      const hint = auditIdentityOfToken(token, options, env);
      const auditActor: RuntimeActor | null = hint
        ? { runtimeIdentity: hint.runtimeIdentity, tenantId: hint.tenantId, sessionId: null, taskId: null, grantId: null, delegatedBy: null }
        : null;
      if (mode === 'enforce') return deny(denial, auditActor);
      // G2 / AC4：shadow 只折叠**响应**，不折叠审计。受众拒绝必须是可辨识的 DENY 证据，
      // 否则排障无法区分「没带 token」「受众错」「scope 错」。审计失败不改变折叠语义。
      if (denial.code === CODES.RUNTIME_IDENTITY_AUDIENCE_MISMATCH) {
        await recordRuntimeAudienceDenialAudit(options.db, token, req, {
          audience: String(options.audience),
          errorCode: denial.code,
          action: options.action,
          resource: options.resource ?? options.action,
          requestId: options.requestId ?? null,
          details: {
            audienceGate: 'route-pep',
            shadowFolded: true,
            endpointAudience: String(options.audience),
            tokenAudience: (denial.details as any)?.tokenAudience ?? null,
          },
          env,
          keyring: options.keyring,
          nowSeconds: options.nowSeconds,
        });
      }
      // shadow：不阻断 P0 链路，但留下可观测的「本应拒绝」原因。
      return { ...base, allowed: true, legacyIdentity: false, identity: null, runtimeActor: null, error: null, shadowDeny: denial };
    }
  }

  // legacy human JWT
  if (isNonEmptyString(token)) {
    const payload = humanJwtPayload(token, env);
    if (!payload) {
      const denial = denialOf(ritError(CODES.RUNTIME_IDENTITY_INVALID, 'authorization bearer token is neither a runtime identity token nor a human session token'));
      if (mode === 'enforce') return deny(denial, null);
      return { ...base, allowed: true, legacyIdentity: true, identity: null, runtimeActor: null, error: null, shadowDeny: denial };
    }
    const legacyActor = legacyRuntimeActorOf(req?.auth, { label: 'legacy-human-jwt' });
    if (legacyIdentityPolicy(env) === 'deny') {
      return deny(
        denialOf(ritError(
          CODES.RUNTIME_LEGACY_JWT_FORBIDDEN,
          'human JWT is not a runtime identity; nodes/services must present a RIT (admin JWT is limited to the human console)',
          { details: { legacyIdentity: true, subject: String(payload.sub ?? '') } },
        )),
        legacyActor,
      );
    }
    // 显式 allow 的过渡窗：沿用 P0 语义，但标记 legacyIdentity 且不得据其签发新 Session。
    return { ...base, allowed: true, legacyIdentity: true, identity: null, runtimeActor: null, error: null, shadowDeny: null };
  }

  // 无 Bearer：mTLS 节点/服务只完成「传输层身份」，没有 RIT 就没有可撤销的运行时身份。
  if (mode === 'enforce' && options.requireIdentity !== false) {
    return deny(
      denialOf(ritError(CODES.RUNTIME_IDENTITY_REQUIRED, 'a runtime identity token is required for this operation')),
      null,
    );
  }
  return { ...base, allowed: true, legacyIdentity: true, identity: null, runtimeActor: null, error: null, shadowDeny: null };
}

/** `buildPrincipal` 可消费的认证上下文（RIT 路径）。 */
export function runtimeIdentityAuthContext(identity: RuntimeIdentityContext): Record<string, unknown> {
  const serviceId = identity.kind === 'service'
    ? identity.runtimeIdentity.slice('runtime:service:'.length)
    : null;
  return {
    kind: identity.kind,
    ...(identity.nodeId ? { nodeId: identity.nodeId } : {}),
    ...(serviceId ? { serviceId, serviceTenantId: identity.tenantId } : {}),
    tenantId: identity.tenantId,
    tenantIds: [identity.tenantId],
    defaultTenantId: identity.tenantId,
    roles: [],
    runtimeIdentity: identity.runtimeIdentity,
    runtimeBinding: runtimeBindingOf(identity),
    runtimeActor: runtimeActorOf(identity),
    scope: [...identity.scope],
    authnMethod: 'mtls' as const,
    keyPurpose: RUNTIME_IDENTITY_KEY_PURPOSE,
  };
}

/** 请求挂载（handler 写审计/决策时读取；不放进响应）。 */
export function attachRuntimeIdentityToRequest(
  req: RuntimeRequestLike,
  authorization: RuntimeOperationAuthorization,
): void {
  (req as any).runtimeIdentity = {
    mode: authorization.mode,
    legacyIdentity: authorization.legacyIdentity,
    runtimeActor: authorization.runtimeActor,
    identity: authorization.identity,
  };
  if (authorization.identity) {
    // RIT 认证通过后，把机器身份写回 `req.auth`，让既有 tenant 解析 / fleet-auth / PDP 投影
    // 看到的是「已验签的运行身份」而不是请求体自报值（身份只来自服务端）。
    (req as any).auth = runtimeIdentityAuthContext(authorization.identity);
  }
}
