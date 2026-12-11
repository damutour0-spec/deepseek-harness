/**
 * P1-7 Runtime Identity Token（RIT）claims 契约（契约 §2.1 / §2.2）。
 *
 * 冻结口径（ADR-0018）：
 *   - 必填：iss / sub / aud / iat / nbf / exp / jti / tenantId / kind / scope / revocationEpoch；
 *   - 条件：nodeId（node 必填、service 必须为 null）、resourceId（node 绑定 DSH 资源，必填）；
 *   - 禁止：delegatedBy / sessionId / taskId / roles / isAdmin / 任意授权布尔 —— **出现即拒**，
 *     因为「代办谁」必须由服务端从 SessionManifest 派生，身份不得自带授权结论。
 *
 * 本文件是纯函数（无 DB / 无网络 / 无密钥），便于单测与复用；签名在 `token.ts`，撤销与
 * 绑定由 `authority.ts` 完成。
 */
import { RUNTIME_IDENTITY_ERROR_CODES as CODES, ritError } from './errors.js';

/** `header.typ`：与 human JWT（`auth-tokens.ts`，两段 HMAC）物理区分。 */
export const RUNTIME_IDENTITY_TYP = 'EAAGP-RIT/v1';
export const RUNTIME_IDENTITY_ALG = 'EdDSA';
export const RUNTIME_IDENTITY_ISSUER = 'eaagp-governance';

/** 签名域前缀：与会话 manifest 签名防跨用途重放同理（契约 §2）。 */
export const RUNTIME_IDENTITY_SIGNING_PREFIX = 'EAAGP/eaagp.runtime-identity/v1\n';

/**
 * P1 允许的受众（PEP / runtime resolve / 身份端点自身签发的 token）。
 *
 * G1-B：`RUNTIME_IDENTITY_AUDIENCES` 只是**允许集**，不是端点选择依据：每个请求必须由
 * `endpoint-audience-registry.ts` 解析出**唯一**受众后逐字校验，绝不把整个允许集传给
 * `authenticateRuntimeIdentity`（那会破坏 RI-03 的跨端点隔离）。
 */
export const RUNTIME_IDENTITY_GATEWAY_AUDIENCE = 'eaagp-gateway';
export const RUNTIME_IDENTITY_RESOLVE_AUDIENCE = 'eaagp-runtime-resolve';

export const RUNTIME_IDENTITY_AUDIENCES = Object.freeze([
  RUNTIME_IDENTITY_GATEWAY_AUDIENCE,
  RUNTIME_IDENTITY_RESOLVE_AUDIENCE,
] as const);

export type RuntimeIdentityAudience = (typeof RUNTIME_IDENTITY_AUDIENCES)[number];

/** P1 允许的 scope 元素（粗粒度上限，不是授权结论；PDP 仍逐操作求值）。 */
export const RUNTIME_IDENTITY_SCOPES = Object.freeze([
  'erp.tool.invoke',
  'qms.tool.invoke',
  'knowledge.retrieve',
  'context.resolve',
  'mkt.session.read',
  'session.manifest.read',
] as const);

export type RuntimeIdentityScope = (typeof RUNTIME_IDENTITY_SCOPES)[number];

/** 工具调用类 scope（网关/工具门的粗粒度预检用：至少持有其一）。 */
export const RUNTIME_IDENTITY_TOOL_INVOKE_SCOPES: readonly RuntimeIdentityScope[] = Object.freeze([
  'erp.tool.invoke',
  'qms.tool.invoke',
  'knowledge.retrieve',
  'context.resolve',
]);

export const RUNTIME_IDENTITY_DEFAULT_TTL_SECONDS = 300;
export const RUNTIME_IDENTITY_MAX_TTL_SECONDS = 3600;
export const RUNTIME_IDENTITY_MAX_NBF_SKEW_SECONDS = 30;
/** PEP 允许的时钟偏移（契约 §4 / ADR-0018 §3）：60s。 */
export const RUNTIME_IDENTITY_CLOCK_SKEW_SECONDS = 60;

/** `jti`：唯一 token id，撤销与重放证据。 */
export const RUNTIME_IDENTITY_JTI_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

/**
 * 禁止出现的 claim 名（小写比较）。出现即 `RUNTIME_IDENTITY_INVALID`，不做「忽略」处理：
 * 静默忽略会让攻击者以为字段生效，也会让审计无法区分「无该字段」与「该字段被丢弃」。
 */
export const RUNTIME_IDENTITY_FORBIDDEN_CLAIMS = Object.freeze([
  'delegatedby',
  'delegated_by',
  'sessionid',
  'session_id',
  'taskid',
  'task_id',
  'grantid',
  'grant_id',
  'roles',
  'isadmin',
  'is_admin',
  'admin',
  'permissions',
  'authorization',
  'scopegrant',
  'scope_grant',
  'userid',
  'user_id',
] as const);

export type RuntimeIdentityKind = 'node' | 'service';

export interface RuntimeIdentityClaims {
  iss: typeof RUNTIME_IDENTITY_ISSUER;
  /** `runtime:<kind>:<id>`；node 为 `runtime:node:<nodeId>`。 */
  sub: string;
  aud: RuntimeIdentityAudience;
  iat: number;
  nbf: number;
  exp: number;
  jti: string;
  tenantId: string;
  nodeId: string | null;
  resourceId: string;
  kind: RuntimeIdentityKind;
  scope: RuntimeIdentityScope[];
  revocationEpoch: number;
}

export interface ValidateRuntimeIdentityClaimsOptions {
  /** 当前时间（秒）。缺省 `Math.floor(Date.now()/1000)`。 */
  nowSeconds?: number;
  /** 期望受众（端点逐字匹配）；缺省只校验 ∈ `RUNTIME_IDENTITY_AUDIENCES`。 */
  audience?: string | null;
  /** 期望租户（请求/会话资源）；缺省只校验格式。 */
  expectedTenantId?: string | null;
  /** 时钟偏移（秒），默认 60。 */
  clockSkewSeconds?: number;
  /** 允许受众集合覆盖（测试/私域部署）；默认契约两条。 */
  allowedAudiences?: readonly string[];
  /**
   * 是否要求 `resourceId` 非空。契约对 node 标「推荐必填」；P1 实现取更严口径
   * （默认 true：node/service 都必须绑定资源，便于审计与心跳/会话一致性校验）。
   */
  requireResourceId?: boolean;
}

const TENANT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/;
const RESOURCE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SUB_PATTERN = /^runtime:(node|service):[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const isInteger = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value);

const invalid = (message: string, details?: Record<string, unknown>) =>
  ritError(CODES.RUNTIME_IDENTITY_INVALID, message, details ? { details } : {});

/**
 * 校验 RIT payload 的语义 claims，返回**已规范化**的 claims 对象（不含 header）。
 * 只做「token 自身是否合法」，不做撤销/绑定/PDP 求值（见 `authority.ts`）。
 */
export function validateRuntimeIdentityClaims(
  payload: unknown,
  options: ValidateRuntimeIdentityClaimsOptions = {},
): RuntimeIdentityClaims {
  if (!isRecord(payload)) throw invalid('runtime identity payload must be a JSON object');

  // 1) 禁止字段：出现即拒（即使值为 null/false，也说明签发方越界）。
  const present = Object.keys(payload);
  const forbidden = present.filter((key) => (RUNTIME_IDENTITY_FORBIDDEN_CLAIMS as readonly string[]).includes(key.toLowerCase()));
  if (forbidden.length > 0) {
    throw invalid('runtime identity token must not carry delegation/authorization claims; delegatedBy is derived from the SessionManifest', {
      forbiddenClaims: forbidden.sort(),
    });
  }

  // 2) issuer
  if (payload.iss !== RUNTIME_IDENTITY_ISSUER) {
    throw invalid('runtime identity issuer must be eaagp-governance', { iss: String(payload.iss ?? '') });
  }

  // 3) kind
  const kind = payload.kind;
  if (kind !== 'node' && kind !== 'service') {
    if (typeof kind === 'string') {
      throw ritError(CODES.RUNTIME_IDENTITY_NOT_NODE, `runtime identity kind must be node|service, received ${kind}`, {
        details: { kind },
      });
    }
    throw invalid('runtime identity kind is required');
  }

  // 4) sub / nodeId 一致性
  const sub = payload.sub;
  if (typeof sub !== 'string' || !SUB_PATTERN.test(sub)) {
    throw invalid('runtime identity sub must be runtime:<kind>:<id>');
  }
  if (sub.slice('runtime:'.length, 'runtime:'.length + kind.length + 1) !== `${kind}:`) {
    throw invalid('runtime identity sub kind does not match kind claim', { sub, kind });
  }
  const nodeId = payload.nodeId === null ? null : typeof payload.nodeId === 'string' ? payload.nodeId.trim() : undefined;
  if (kind === 'node') {
    if (!nodeId) throw invalid('runtime identity kind=node requires a non-empty nodeId');
    if (sub !== `runtime:node:${nodeId}`) throw invalid('runtime identity sub must be runtime:node:<nodeId>', { sub, nodeId });
  } else {
    if (nodeId !== null) throw invalid('runtime identity kind=service must carry nodeId=null');
    if (!/^runtime:service:[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(sub)) {
      throw invalid('runtime identity service sub must be runtime:service:<id>');
    }
  }

  // 5) resourceId
  const resourceId = typeof payload.resourceId === 'string' ? payload.resourceId.trim() : '';
  const requireResourceId = options.requireResourceId !== false;
  if (requireResourceId && !resourceId) {
    throw invalid('runtime identity requires a non-empty resourceId bound to the DSH resource');
  }
  if (resourceId && !RESOURCE_ID_PATTERN.test(resourceId)) {
    throw invalid('runtime identity resourceId has an invalid format');
  }

  // 6) tenant
  const tenantId = typeof payload.tenantId === 'string' ? payload.tenantId.trim() : '';
  if (!tenantId) throw invalid('runtime identity tenantId is required');
  if (tenantId === '*') throw invalid('runtime identity tenantId must be a single tenant, not *');
  if (!TENANT_PATTERN.test(tenantId)) throw invalid('runtime identity tenantId has an invalid format');
  const expectedTenantId = typeof options.expectedTenantId === 'string' ? options.expectedTenantId.trim() : '';
  if (expectedTenantId && expectedTenantId !== tenantId) {
    throw ritError(CODES.RUNTIME_IDENTITY_TENANT_MISMATCH, 'runtime identity tenant does not match the requested tenant/session', {
      details: { tokenTenantId: tenantId, expectedTenantId },
    });
  }

  // 7) 时间窗口
  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const skew = options.clockSkewSeconds ?? RUNTIME_IDENTITY_CLOCK_SKEW_SECONDS;
  if (!isInteger(payload.iat) || !isInteger(payload.nbf) || !isInteger(payload.exp)) {
    throw invalid('runtime identity iat/nbf/exp must be integer Unix seconds');
  }
  const iat = payload.iat;
  const nbf = payload.nbf;
  const exp = payload.exp;
  if (nbf < iat) throw invalid('runtime identity nbf must be >= iat');
  if (exp <= iat) throw invalid('runtime identity exp must be > iat');
  if (nbf - iat > RUNTIME_IDENTITY_MAX_NBF_SKEW_SECONDS) {
    throw invalid(`runtime identity nbf-iat must be <= ${RUNTIME_IDENTITY_MAX_NBF_SKEW_SECONDS}s`);
  }
  if (exp - iat > RUNTIME_IDENTITY_MAX_TTL_SECONDS) {
    throw invalid(`runtime identity exp-iat must be <= ${RUNTIME_IDENTITY_MAX_TTL_SECONDS}s`);
  }
  // 注：不额外拒绝「iat 在未来」——契约只给 nbf/exp 的窗口与 30s nbf 偏移。
  // 若在此拒绝 iat>now+skew，会让 NOT_YET_VALID 永远不可达（nbf-iat<=30 且 nbf>now+60
  // 必然推出 iat>now+30）。现实里 iat 不影响有效性：exp-iat<=3600 已封顶窗口。
  if (now > exp + skew) {
    throw ritError(CODES.RUNTIME_IDENTITY_EXPIRED, 'runtime identity token is expired', {
      details: { exp, now, clockSkewSeconds: skew },
    });
  }
  if (nbf > now + skew) {
    throw ritError(CODES.RUNTIME_IDENTITY_NOT_YET_VALID, 'runtime identity token is not yet valid', {
      details: { nbf, now, clockSkewSeconds: skew },
    });
  }

  // 8) jti
  const jti = typeof payload.jti === 'string' ? payload.jti.trim() : '';
  if (!RUNTIME_IDENTITY_JTI_PATTERN.test(jti)) {
    throw invalid('runtime identity jti must match ^[A-Za-z0-9_-]{16,64}$');
  }

  // 9) scope（非空、去重、元素 ∈ 已登记动作）
  if (!Array.isArray(payload.scope) || payload.scope.length === 0) {
    throw invalid('runtime identity scope must be a non-empty array');
  }
  const requestedScopes = payload.scope;
  const scope: RuntimeIdentityScope[] = [];
  for (const value of requestedScopes) {
    if (typeof value !== 'string' || !value.trim()) throw invalid('runtime identity scope elements must be non-empty strings');
    const normalized = value.trim();
    if (!(RUNTIME_IDENTITY_SCOPES as readonly string[]).includes(normalized)) {
      throw invalid(`runtime identity scope ${normalized} is not a registered P1 scope`);
    }
    if (!scope.includes(normalized as RuntimeIdentityScope)) scope.push(normalized as RuntimeIdentityScope);
  }
  if (scope.length !== requestedScopes.length) throw invalid('runtime identity scope must not contain duplicates');

  // 10) revocationEpoch
  if (!isInteger(payload.revocationEpoch) || payload.revocationEpoch < 1) {
    throw invalid('runtime identity revocationEpoch must be an integer >= 1');
  }

  // 11) 受众（最后校验，便于「格式错误」优先于「受众错误」被观察）
  const aud = payload.aud;
  if (typeof aud !== 'string' || !aud.trim()) throw invalid('runtime identity aud is required');
  const allowed = options.allowedAudiences ?? RUNTIME_IDENTITY_AUDIENCES;
  if (!(allowed as readonly string[]).includes(aud)) {
    throw ritError(CODES.RUNTIME_IDENTITY_AUDIENCE_MISMATCH, 'runtime identity audience is not a P1 audience', {
      details: { aud, allowed: [...allowed] },
    });
  }
  const expectedAudience = typeof options.audience === 'string' ? options.audience.trim() : '';
  if (expectedAudience && expectedAudience !== aud) {
    throw ritError(CODES.RUNTIME_IDENTITY_AUDIENCE_MISMATCH, 'runtime identity audience does not match this endpoint', {
      details: { tokenAudience: aud, expectedAudience },
    });
  }

  return {
    iss: RUNTIME_IDENTITY_ISSUER,
    sub,
    aud: aud as RuntimeIdentityAudience,
    iat,
    nbf,
    exp,
    jti,
    tenantId,
    nodeId,
    resourceId,
    kind,
    scope,
    revocationEpoch: payload.revocationEpoch,
  };
}

/** 请求动作 → 需要的 RIT scope（契约 §2.2 的动作投影；未登记动作返回 null）。 */
export function runtimeIdentityScopeForAction(action: string): RuntimeIdentityScope | null {
  const normalized = String(action ?? '').trim();
  if (!normalized) return null;
  const mapping: Readonly<Record<string, RuntimeIdentityScope>> = {
    'erp.tool.invoke': 'erp.tool.invoke',
    'qms.tool.invoke': 'qms.tool.invoke',
    'knowledge.retrieve': 'knowledge.retrieve',
    'context.resolve': 'context.resolve',
    'mkt.session.read': 'mkt.session.read',
    'session.manifest.read': 'session.manifest.read',
  };
  const direct = mapping[normalized];
  if (direct) return direct;
  // ERP MCP 的工具门 action 与写门 action 共用 `erp.tool.invoke` 的粗粒度上限。
  if (normalized.startsWith('erp.')) return 'erp.tool.invoke';
  return null;
}
