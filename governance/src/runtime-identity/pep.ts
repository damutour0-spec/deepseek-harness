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
  RUNTIME_IDENTITY_AUDIENCES,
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
  deriveRuntimeSessionCorrelationForAudit,
  runtimeActorOf,
  runtimeBindingOf,
  type RuntimeIdentityContext,
  type RuntimeSessionBinding,
} from './authority.js';
import { legacyRuntimeActorOf, recordRuntimeAuditEvent, type RuntimeActor } from './audit.js';
import {
  auditRequestIdTag,
  boundAuditResource,
  boundAuditText,
  boundAuditUrlDetails,
  endpointAudienceAuditResource,
  endpointAudienceAuditRouteTemplate,
  endpointAudienceAuditThrottleResource,
  isUnboundedAudienceDenialResolution,
} from './audit-input.js';
import { admitRuntimeAudienceDenialAudit, runtimeAudienceDenialThrottleKey } from './audit-throttle.js';
import type { EndpointAudienceResolution } from './audience-registry.js';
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

/**
 * C1 AC7-08 / B12（F1）：mTLS **已登记节点证书**的权威租户。
 *
 * 全局 `onRequest` 的 mTLS 分支只用证书指纹映射 `node` 行，并把
 * `{nodeId,tenantId,fingerprint}` 写入 `req.auth`。证书是传输层已验身份，因此该 tenant 是
 * 权威值；RIT claims / 请求体自报的 tenant **不得**覆盖它。纯 Bearer（无证书）、服务主体与
 * 没有指纹的测试注入身份都返回 null —— 既有校验（网关 body tenantId、resolve 的 Session
 * tenant、纯 Bearer 的全局 node-tenant 复核）逐字不变。
 */
export function certificateNodeTenantOf(req: RuntimeRequestLike | null | undefined): string | null {
  const auth = (req as { auth?: unknown } | null | undefined)?.auth;
  if (!auth || typeof auth !== 'object') return null;
  const context = auth as Record<string, unknown>;
  const nodeId = context.nodeId;
  const fingerprint = context.fingerprint;
  const tenantId = context.tenantId;
  if (typeof nodeId !== 'string' || !nodeId.trim()) return null;
  if (typeof fingerprint !== 'string' || !fingerprint.trim()) return null;
  return typeof tenantId === 'string' && tenantId.trim() ? tenantId.trim() : null;
}

/**
 * F3：非受众拒绝的 `details` 落审计白名单。
 *
 * `denial.details` 里有会话绑定失败的具体原因（`RUNTIME_SESSION_NOT_FOUND` /
 * `RUNTIME_SESSION_TERMINATED` / `RUNTIME_LEASE_EXPIRED` / `RUNTIME_RESOURCE_MISMATCH` …）与
 * 租户交叉校验事实（`tokenTenantId` / `expectedTenantId`），此前在 DENY 审计里被整体丢弃。
 * 这里只放行**已知、有界**的服务端字段（字符串截断、数组限量），不把任意调用方文本写库。
 */
const RUNTIME_DENIAL_DETAIL_TEXT_LIMITS: Readonly<Record<string, number>> = Object.freeze({
  reasonCode: 64,
  sessionId: 128,
  taskId: 128,
  grantId: 128,
  tokenTenantId: 128,
  expectedTenantId: 128,
  sessionTenantId: 128,
  status: 32,
  leaseStatus: 32,
  requiredScope: 64,
  jti: 64,
});

const RUNTIME_DENIAL_DETAIL_NUMBER_KEYS: readonly string[] = Object.freeze([
  'tokenEpoch', 'nodeEpoch', 'manifestEpoch', 'sessionEpoch', 'ttlSeconds', 'maxTtlSeconds',
]);

const RUNTIME_DENIAL_DETAIL_SCOPE_KEYS: readonly string[] = Object.freeze(['scope', 'requiredAnyScope']);

/** 有界展开拒绝详情；未知键/非法类型丢弃（不改变拒绝语义）。 */
export function boundedRuntimeDenialDetails(details: Record<string, unknown> | null | undefined): Record<string, unknown> {
  if (!details || typeof details !== 'object') return {};
  const out: Record<string, unknown> = {};
  for (const [key, maxLength] of Object.entries(RUNTIME_DENIAL_DETAIL_TEXT_LIMITS)) {
    const value = boundAuditText(details[key], maxLength);
    if (value !== null) out[key] = value;
  }
  for (const key of RUNTIME_DENIAL_DETAIL_NUMBER_KEYS) {
    const value = details[key];
    if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
  }
  for (const key of RUNTIME_DENIAL_DETAIL_SCOPE_KEYS) {
    const value = details[key];
    if (!Array.isArray(value)) continue;
    out[key] = value
      .slice(0, 32)
      .map((item) => boundAuditText(item, 64))
      .filter((item): item is string => item !== null);
  }
  return out;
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
 * G1-OL / L3：从**已验签** token 提取审计事实。
 *
 * 只在 `verifyRuntimeIdentityToken` 成功后才返回；返回的 payload 可供后续**只读**派生
 * （会话关联）使用。未验签 / 结构非法 → null（调用方回退占位 actor，绝不采信明文 payload）。
 *
 * `tokenAudience` / `tokenAudienceRegistered` 直接读自已验签 payload，因此「`aud` 越界
 * （不在允许集）」时也能记录原始受众（旧实现只在错误详情里带 `aud`，导致 `tokenAudience=null`）。
 */
export interface RuntimeAuditTokenFacts {
  /** 六字段 actor：session/task/grant/delegatedBy 恒为 null（由调用方按需补关联）。 */
  actor: RuntimeActor;
  /** 已验签 payload（只读；用于会话关联派生）。 */
  payload: Record<string, unknown>;
  /** token 自己的 `aud`（越界时也记录；仅长度受限，不校验白名单）。 */
  tokenAudience: string | null;
  /** `aud` 是否属于 P1 允许集；无 `aud` 时为 null。 */
  audienceRegistered: boolean | null;
  jti: string | null;
  kind: string | null;
  resourceId: string | null;
}

export function runtimeAuditTokenFacts(
  token: string | null | undefined,
  options: { env?: NodeJS.ProcessEnv; keyring?: ReturnType<typeof loadRuntimeIdentityKeyring>; nowSeconds?: number } = {},
): RuntimeAuditTokenFacts | null {
  if (typeof token !== 'string' || !token) return null;
  try {
    const env = options.env ?? process.env;
    const keyring = options.keyring ?? loadRuntimeIdentityKeyring({ env, nowSeconds: options.nowSeconds });
    const verified = verifyRuntimeIdentityToken(token, { keyring });
    const payload = verified.payload && typeof verified.payload === 'object' && !Array.isArray(verified.payload)
      ? (verified.payload as Record<string, unknown>)
      : {};
    const runtimeIdentity = boundAuditText(payload.sub, 128);
    const tenantId = boundAuditText(payload.tenantId, 128);
    if (!runtimeIdentity || !tenantId) return null;
    const tokenAudience = boundAuditText(payload.aud, 128);
    return {
      actor: { runtimeIdentity, tenantId, sessionId: null, taskId: null, grantId: null, delegatedBy: null },
      payload,
      tokenAudience,
      audienceRegistered: tokenAudience
        ? (RUNTIME_IDENTITY_AUDIENCES as readonly string[]).includes(tokenAudience)
        : null,
      jti: boundAuditText(payload.jti, 64),
      kind: boundAuditText(payload.kind, 16),
      resourceId: boundAuditText(payload.resourceId, 128),
    };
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
  return runtimeAuditTokenFacts(token, options)?.actor ?? null;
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

/** 请求声明的会话上下文（调用方可控；只有经服务端派生复核后才进入 actor 字段）。 */
export interface RuntimeAudienceDenialDeclaredContext {
  sessionId?: string | null;
  taskId?: string | null;
  grantId?: string | null;
  /** 请求自报的 delegatedBy：只与 Manifest principal 比对，永不直接采信。 */
  delegatedBy?: string | null;
}

export interface RuntimeAudienceDenialAuditInput {
  /** 端点期望的受众（逐字）。 */
  audience: string;
  /** 拒绝错误码（默认 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH`）。 */
  errorCode?: string;
  /** 审计动作（gate 用 `runtime.endpoint.audience`；路由 PEP 用业务动作以保持可关联）。 */
  action: string;
  /**
   * 端点受众解析结果（全局门提供）。提供时 `resource` / `routeTemplate` / `endpointId` /
   * `resolutionReason` / O-5 行数限速**全部**由本入口自建，调用方不再拼装（SEC O-1）。
   */
  resolution?: EndpointAudienceResolution | null;
  /** 业务资源（路由 PEP 用；有 `resolution` 时忽略）。 */
  resource?: string;
  requestId?: string | null;
  /**
   * 请求声明的会话上下文（仅用于**服务端派生复核**）。
   * 未通过 SessionManifest 绑定检查时**不写入** actor 字段，只写 `correlationVerified=false`
   * 与服务端原因码 —— 不得信任未验证输入。
   */
  declared?: RuntimeAudienceDenialDeclaredContext | null;
  expectedTenantId?: string | null;
  /** 判定来源与诊断字段（写入 details；服务端事实字段最后展开，调用方不能覆盖）。 */
  details?: Record<string, unknown>;
  env?: NodeJS.ProcessEnv;
  keyring?: ReturnType<typeof loadRuntimeIdentityKeyring>;
  nowSeconds?: number;
}

/**
 * G1-B / G2（AC4）：受众拒绝必须留下**可辨识**的 DENY 审计。
 *
 * 与「响应是否折叠」解耦：
 *   - 全局受众门（enforce，401 直接返回）：`details.audienceGate='endpoint-registry'`，
 *     `details.shadowFolded=false`（缺省即 false，调用方不得依赖字段缺失）；
 *   - 路由 PEP shadow（响应折叠为 `RUNTIME_IDENTITY_REQUIRED`）：`details.shadowFolded=true`。
 *
 * 审计 actor 在 token 验签通过时取自 token（sub/tenantId），未验签才回退到
 * `runtime-audience-denied:*` 占位（绝不使用 `legacy-human-jwt`）。
 *
 * G1-OL 硬化（2026-12-01）：
 *   - O-1：`details` 先展开调用方字段，服务端事实字段最后展开（调用方不能覆盖
 *     `requestUrl` / `requestIdTag` / `tokenAudience` 等）；`requestId` 以确定性非明文
 *     `details.requestIdTag` 落库（明文不落库，可反查见契约 §11.7）。
 *   - O-5：未路由 / 非规范路径的拒绝按 `(tenant, identity, resource)` 窗口限速（默认 20 行/60s），
 *     超限只累加计数并在下一窗口首行写 `details.denialAggregation`；**拒绝语义不变**。
 *   - O-6：`details.requestUrl` query 先脱敏/逐项截断，再整体截断，标记见 `audit-input.ts`。
 *   - L3：`declared.sessionId` 存在且 token 已验签时，按 `deriveRuntimeSessionCorrelationForAudit`
 *     复核会话绑定；通过才把 `sessionId/taskId/grantId/delegatedBy` 写入 actor，否则保持 null
 *     并写 `correlationVerified=false` + `correlationReason`。`aud` 越界时 `tokenAudience`
 *     仍来自已验签 payload。
 *
 * G1-OL 补遗（2026-12-02，SEC 复评 R-1/R-2 + O-2）：
 *   - O-2：`details.requestUrlOriginalLength` 记录原始 URL 长度（整数，不含原文）。
 *   - R-1：限速键的资源维度**不含 METHOD**（方法只保留在审计 `resource` 里），
 *     否则客户端可用方法轮换把每窗口 20 行放大到 `20 × 方法数`。
 *   - R-2：L3 会话关联复核（会读 SessionManifest）**移到限速准入之后**；被抑制的行既不写库
 *     也不再触发会话查询 DB 读。准入前的键只用已验签 token 的 `sub/tenantId`，与关联结果无关。
 *     401/审计语义不变：允许写入的行仍按原逻辑关联与落库。
 *
 * best-effort：审计写入失败不改变既有拒绝/折叠语义（拒绝仍然发生；shadow 不得被审计
 * 存储拖成 503）。enforce 路径由调用点 `deny()` 检查本函数返回 `false` 后抛
 * `RUNTIME_AUDIT_UNAVAILABLE`（503，契约 RI-12 不变）。
 */
export async function recordRuntimeAudienceDenialAudit(
  db: RuntimeIdentityDb,
  token: string | null | undefined,
  req: RuntimeRequestLike | null | undefined,
  input: RuntimeAudienceDenialAuditInput,
): Promise<boolean> {
  const env = input.env ?? process.env;
  const errorCode = input.errorCode ?? CODES.RUNTIME_IDENTITY_AUDIENCE_MISMATCH;
  const facts = runtimeAuditTokenFacts(token, {
    env,
    keyring: input.keyring,
    nowSeconds: input.nowSeconds,
  });
  const actorBase = facts?.actor ?? legacyRuntimeActorOf(req?.auth, { label: 'runtime-audience-denied' });

  const declared = input.declared ?? null;
  const declaredSessionId = boundAuditText(declared?.sessionId, 128);

  // SEC C3/L4：`resource` 只由服务端模板/常量构成；O-5 只对路径空间无界的拒绝限速。
  const resource = input.resolution
    ? endpointAudienceAuditResource(input.resolution)
    : (boundAuditResource(input.resource ?? input.action) ?? String(input.resource ?? input.action));
  let aggregation: Record<string, unknown> | null = null;
  if (input.resolution && isUnboundedAudienceDenialResolution(input.resolution)) {
    // R-1：限速键不含 METHOD；方法只留在审计 `resource` 中供取证。
    // R-2：准入只用已验签 token 的 actorBase（sub/tenantId），与 L3 关联结果无关，因此可以
    // 先准入、再关联：被抑制的行不再触发 `getSessionWithManifest` 的 DB 读。
    const admission = admitRuntimeAudienceDenialAudit(
      runtimeAudienceDenialThrottleKey({
        tenantId: actorBase.tenantId,
        runtimeIdentity: actorBase.runtimeIdentity,
        resource: endpointAudienceAuditThrottleResource(input.resolution),
      }),
      { nowSeconds: input.nowSeconds },
    );
    if (!admission.allow) return true; // 拒绝已发生；本行被窗口限速抑制（不写库，不抛错）
    if (admission.suppressedCount > 0) {
      aggregation = {
        windowSeconds: admission.windowSeconds,
        maxRowsPerWindow: admission.maxRowsPerWindow,
        windowStart: new Date(admission.windowStartSeconds * 1000).toISOString(),
        suppressedCount: admission.suppressedCount,
      };
    }
  }

  // L3 + R-2：只对**已准入**（会落库）的拒绝做会话关联复核；被窗口抑制的行不读 DB。
  // 只有「已验签 token + 请求声明 sessionId + Manifest 复核通过」才补会话关联。
  let correlation: RuntimeSessionBinding | null = null;
  let correlationReason: string | null = null;
  if (declaredSessionId) {
    if (!facts) {
      correlationReason = 'TOKEN_UNVERIFIED';
    } else {
      const derived = await deriveRuntimeSessionCorrelationForAudit(db, facts.payload, {
        sessionId: declaredSessionId,
        taskId: boundAuditText(declared?.taskId, 128),
        grantId: boundAuditText(declared?.grantId, 128),
        claimedDelegatedBy: boundAuditText(declared?.delegatedBy, 256),
        nowSeconds: input.nowSeconds,
      });
      correlation = derived.binding;
      correlationReason = derived.reason;
    }
  }
  const actor: RuntimeActor = correlation
    ? {
      runtimeIdentity: actorBase.runtimeIdentity,
      tenantId: actorBase.tenantId,
      sessionId: correlation.sessionId,
      taskId: correlation.taskId,
      grantId: correlation.grantId,
      delegatedBy: correlation.delegatedBy,
    }
    : actorBase;

  // SEC C3/L4 + O-6：`requestUrl` 是攻击者可控输入，写入前脱敏 + 限长。
  const requestUrl = boundAuditUrlDetails(req?.url);
  const requestId = input.requestId ?? (typeof req?.id === 'string' ? req.id : null);
  const callerDetails = (input.details ?? {}) as Record<string, unknown>;
  const resolutionDetails = input.resolution
    ? {
      endpointId: input.resolution.endpointId,
      matched: input.resolution.matched,
      resolutionReason: input.resolution.reason,
      routeTemplate: endpointAudienceAuditRouteTemplate(input.resolution),
      resolvedAudience: input.resolution.audience,
    }
    : {};
  try {
    await recordRuntimeAuditEvent(db, {
      runtimeActor: actor,
      action: input.action,
      resource,
      outcome: 'DENY',
      reasonCode: errorCode,
      requestId,
      details: {
        // 调用方诊断字段先展开；随后是服务端事实（调用方不可覆盖，O-1）。
        ...callerDetails,
        ...(aggregation ? { denialAggregation: aggregation } : {}),
        ...resolutionDetails,
        runtimeIdentityMode: runtimeIdentityMode(env),
        audience: input.audience,
        error: errorCode,
        // C1 AC7-10（F2）：enforce 拒绝显式 `shadowFolded=false`；只有 shadow 折叠分支显式 true。
        shadowFolded: typeof callerDetails.shadowFolded === 'boolean' ? callerDetails.shadowFolded : false,
        actorFromVerifiedToken: facts !== null,
        tokenAudience: facts?.tokenAudience ?? boundAuditText(callerDetails.tokenAudience, 128),
        tokenAudienceRegistered: facts?.audienceRegistered ?? null,
        tokenJti: facts?.jti ?? null,
        tokenKind: facts?.kind ?? null,
        tokenResourceId: facts?.resourceId ?? null,
        correlationRequested: declaredSessionId !== null,
        correlationVerified: correlation !== null,
        correlationReason: correlation ? null : correlationReason,
        requestIdTag: auditRequestIdTag(requestId),
        ...(requestUrl
          ? {
            requestUrl: requestUrl.url,
            // O-2：长度事实（整数）；不含原文，且不受脱敏/截断影响。
            requestUrlOriginalLength: requestUrl.originalLength,
            ...(requestUrl.truncated ? { requestUrlTruncated: true } : {}),
            ...(requestUrl.queryRedacted ? { requestUrlQueryRedacted: true } : {}),
            ...(requestUrl.queryValuesTruncated ? { requestUrlQueryValueTruncated: true } : {}),
          }
          : {}),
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
  // F1：mTLS 证书节点的权威 tenant 优先于请求体/claims 自报的 expectedTenantId。
  // 证书节点与 RIT 的 tenant 不一致 → authenticateRuntimeIdentity 在 claims 步 403
  // RUNTIME_IDENTITY_TENANT_MISMATCH（心跳/实例心跳/网关与 ERP/QMS 工具门共用本入口）。
  const certificateTenantId = certificateNodeTenantOf(req);
  const expectedTenantId = certificateTenantId ?? (options.expectedTenantId ?? null);

  const deny = async (
    denial: RuntimeAuthorizationDenial,
    auditActor: RuntimeActor | null,
  ): Promise<RuntimeOperationAuthorization> => {
    if (options.auditDenials !== false) {
      const actor = auditActor ?? legacyRuntimeActorOf(req?.auth, { label: 'runtime-denied' });
      try {
        if (denial.code === CODES.RUNTIME_IDENTITY_AUDIENCE_MISMATCH) {
          // enforce 下的受众拒绝：与 shadow 共用同一审计入口，保证 L3 会话关联 / O-1 requestId tag /
          // tokenAudience 在**生产 enforce 路径**同样可用（enforce 不折叠响应，故 shadowFolded=false）。
          const recorded = await recordRuntimeAudienceDenialAudit(options.db, token, req, {
            audience: String(options.audience),
            errorCode: denial.code,
            action: options.action,
            resource: options.resource ?? options.action,
            requestId: options.requestId ?? null,
            declared: {
              sessionId: options.sessionId ?? null,
              taskId: options.taskId ?? null,
              grantId: options.grantId ?? null,
              delegatedBy: options.claimedDelegatedBy ?? null,
            },
            expectedTenantId,
            details: { audienceGate: 'route-pep', shadowFolded: false, endpointAudience: String(options.audience) },
            env,
            keyring: options.keyring,
            nowSeconds: options.nowSeconds,
          });
          // 契约 RI-12：enforce 下拒绝留证失败 → 503（不得静默放行/静默丢审计）。
          if (!recorded) {
            throw ritError(CODES.RUNTIME_AUDIT_UNAVAILABLE, 'runtime audit record could not be persisted; the operation was not executed', {
              details: { reasonCode: 'RUNTIME_AUDIT_STORE_UNAVAILABLE' },
            });
          }
        } else {
          await recordRuntimeAuditEvent(options.db, {
            runtimeActor: actor,
            action: options.action,
            // SEC C3/L4：路由 PEP 的 resource 也可能含请求体声明值 → 审计前限长（拒绝语义不变）。
            resource: boundAuditResource(options.resource ?? options.action) ?? (options.resource ?? options.action),
            outcome: 'DENY',
            reasonCode: denial.code,
            requestId: options.requestId ?? (typeof req?.id === 'string' ? req.id : null),
            details: {
              // F3：把会话绑定失败的具体原因（RUNTIME_SESSION_NOT_FOUND 等）与租户交叉校验
              // 事实写进 DENY 审计；只取白名单字段并限长，响应码/错误码不变。
              ...boundedRuntimeDenialDetails(denial.details),
              runtimeIdentityMode: mode,
              audience: options.audience,
              legacyIdentity: auditActor === null,
              error: denial.code,
              // F2：enforce 下的 DENY 显式与 shadow 折叠区分（AC7-10 / C-3）。
              shadowFolded: false,
            },
          });
        }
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
        expectedTenantId,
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
          // L3：声明值只作为“待复核输入”；未通过 Manifest 绑定检查不会进 actor 字段。
          declared: {
            sessionId: options.sessionId ?? null,
            taskId: options.taskId ?? null,
            grantId: options.grantId ?? null,
            delegatedBy: options.claimedDelegatedBy ?? null,
          },
          expectedTenantId,
          details: {
            audienceGate: 'route-pep',
            shadowFolded: true,
            endpointAudience: String(options.audience),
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
