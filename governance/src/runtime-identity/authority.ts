/**
 * P1-7 Runtime Identity Authority：签发 + 完整认证（契约 §3.1 / §4）。
 *
 * 认证时序（契约 §4，任何一步失败都 fail-closed）：
 *   1. 验签（kid → 公钥；未知 kid → RUNTIME_KEY_UNKNOWN）
 *   2. claims（iss/aud/iat/nbf/exp/tenantId/kind/scope/revocationEpoch/jti + 禁止字段）
 *   3. 节点状态：enrolled + 未吊销 + node.revocation_epoch 匹配
 *   4. jti 黑名单
 *   5. 会话绑定：SessionManifest 存在 + 租户/资源/epoch 一致；delegatedBy 服务端派生
 *   6. 动作 scope 预检（不在范围 → RUNTIME_IDENTITY_SCOPE_DENIED，**先于** PDP 求值）
 *   7. 返回 runtime identity 上下文（调用方再走 PDP / 写审计）
 *
 * 「token 不是授权」：本模块只解决「你是谁、能到哪个租户/受众、粗粒度范围」；
 * 每次操作仍必须由 `pdp.ts` 按 Session/Task/Grant/Policy 实时求值。
 */
import { randomBytes } from 'node:crypto';
import { getSessionWithManifest } from '../delivery/session-store.js';
import {
  RUNTIME_IDENTITY_CLOCK_SKEW_SECONDS,
  RUNTIME_IDENTITY_DEFAULT_TTL_SECONDS,
  RUNTIME_IDENTITY_JTI_PATTERN,
  RUNTIME_IDENTITY_MAX_TTL_SECONDS,
  RUNTIME_IDENTITY_SCOPES,
  validateRuntimeIdentityClaims,
  type RuntimeIdentityAudience,
  type RuntimeIdentityClaims,
  type RuntimeIdentityKind,
  type RuntimeIdentityScope,
} from './claims.js';
import { RUNTIME_IDENTITY_ERROR_CODES as CODES, ritError } from './errors.js';
import { loadRuntimeIdentityKeyring, type RuntimeIdentityKeyring } from './keys.js';
import {
  assertRuntimeIdentityNodeEnrolled,
  bumpRuntimeIdentityNodeEpoch,
  isRuntimeIdentityJtiRevoked,
  loadRuntimeIdentityNode,
  runtimeIdentityNodeEpoch,
  type RuntimeIdentityDb,
} from './revocation.js';
import { signRuntimeIdentityToken, verifyRuntimeIdentityToken } from './token.js';

export interface RuntimeScalar {
  value: string;
  source: string;
}

/* ==================== 签发 ==================== */

export interface IssueRuntimeIdentityInput {
  kind: RuntimeIdentityKind;
  /** kind='node' 必填；kind='service' 忽略。 */
  nodeId?: string | null;
  /** kind='service' 必填（构成 sub=runtime:service:<serviceId>）。 */
  serviceId?: string | null;
  resourceId: string;
  requestedScope: readonly string[];
  ttlSeconds?: number;
  audience?: RuntimeIdentityAudience;
  /** kind='service' 必填；kind='node' 只做一致性校验（不得跨租户签发）。 */
  tenantId?: string | null;
  jti?: string;
  nowSeconds?: number;
  keyring?: RuntimeIdentityKeyring;
  env?: NodeJS.ProcessEnv;
}

export interface IssueRuntimeIdentityResult {
  token: string;
  jti: string;
  kid: string;
  expiresAt: string;
  issuedAt: string;
  scope: RuntimeIdentityScope[];
  claims: RuntimeIdentityClaims;
}

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

/**
 * 节点/服务「已登记 scope」来源（P1）：`RUNTIME_IDENTITY_REGISTERED_SCOPES` JSON。
 *   - 数组：对所有主体生效；
 *   - 对象：键 `node:<id>` / `service:<id>` / `*`（缺省 `*`）；
 *   - 未配置：默认 = P1 允许集（不扩大，只是在允许集内发放）。
 * P1-8b 迁入受控 secrets/DB 后，本函数只换数据源，语义不变。
 */
export function registeredScopesFor(kind: RuntimeIdentityKind, id: string, env: NodeJS.ProcessEnv = process.env): RuntimeIdentityScope[] {
  const raw = String(env.RUNTIME_IDENTITY_REGISTERED_SCOPES ?? '').trim();
  const all = [...RUNTIME_IDENTITY_SCOPES];
  if (!raw) return all;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw ritError(CODES.RUNTIME_IDENTITY_KEY_REQUIRED, 'RUNTIME_IDENTITY_REGISTERED_SCOPES is not valid JSON');
  }
  let selected: unknown = parsed;
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const map = parsed as Record<string, unknown>;
    selected = map[`${kind}:${id}`] ?? map['*'] ?? map.default ?? [];
  }
  if (!Array.isArray(selected)) {
    throw ritError(CODES.RUNTIME_IDENTITY_KEY_REQUIRED, 'RUNTIME_IDENTITY_REGISTERED_SCOPES must be an array or a map of arrays');
  }
  const scopes: RuntimeIdentityScope[] = [];
  for (const value of selected) {
    if (typeof value !== 'string') continue;
    const normalized = value.trim();
    if ((RUNTIME_IDENTITY_SCOPES as readonly string[]).includes(normalized) && !scopes.includes(normalized as RuntimeIdentityScope)) {
      scopes.push(normalized as RuntimeIdentityScope);
    }
  }
  return scopes;
}

function normalizeRequestedScope(kind: RuntimeIdentityKind, id: string, requested: readonly string[], env: NodeJS.ProcessEnv): RuntimeIdentityScope[] {
  if (!Array.isArray(requested) || requested.length === 0) {
    throw ritError(CODES.RUNTIME_IDENTITY_SCOPE_DENIED, 'runtime identity issuance requires a non-empty requestedScope');
  }
  const registered = registeredScopesFor(kind, id, env);
  const scope: RuntimeIdentityScope[] = [];
  for (const value of requested) {
    if (typeof value !== 'string' || !value.trim()) {
      throw ritError(CODES.RUNTIME_IDENTITY_SCOPE_DENIED, 'requestedScope elements must be non-empty strings');
    }
    const normalized = value.trim();
    if (!(RUNTIME_IDENTITY_SCOPES as readonly string[]).includes(normalized)) {
      throw ritError(CODES.RUNTIME_IDENTITY_SCOPE_DENIED, `requested scope ${normalized} is not a registered P1 scope`, {
        details: { scope: normalized, registered },
      });
    }
    if (!registered.includes(normalized as RuntimeIdentityScope)) {
      throw ritError(CODES.RUNTIME_IDENTITY_SCOPE_DENIED, `requested scope ${normalized} exceeds the registered scope of ${kind}:${id}`, {
        details: { scope: normalized, registered },
      });
    }
    if (!scope.includes(normalized as RuntimeIdentityScope)) scope.push(normalized as RuntimeIdentityScope);
  }
  return scope;
}

function normalizeTtlSeconds(value: unknown): number {
  if (value === undefined || value === null || value === '') return RUNTIME_IDENTITY_DEFAULT_TTL_SECONDS;
  const ttl = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(ttl) || ttl <= 0 || ttl > RUNTIME_IDENTITY_MAX_TTL_SECONDS) {
    throw ritError(CODES.RUNTIME_IDENTITY_TTL_INVALID, `ttlSeconds must be an integer between 1 and ${RUNTIME_IDENTITY_MAX_TTL_SECONDS}`, {
      details: { ttlSeconds: value, maxTtlSeconds: RUNTIME_IDENTITY_MAX_TTL_SECONDS },
    });
  }
  return ttl;
}

function newJti(): string {
  return `rit_${randomBytes(18).toString('base64url')}`;
}

/**
 * 签发 RIT。
 *   - node：节点必须 enrolled 且未吊销，租户取 `node.tenant_id`（不接受请求体跨租户）；
 *   - service：无节点行，租户由受信调用方提供（mTLS 服务身份 / 测试）；
 *   - scope 必须 ⊆ 已登记 scope（越界 → RUNTIME_IDENTITY_SCOPE_DENIED）；
 *   - TTL 缺省 300，上限 3600（超限 → RUNTIME_IDENTITY_TTL_INVALID 422）。
 */
export async function issueRuntimeIdentity(
  db: RuntimeIdentityDb,
  input: IssueRuntimeIdentityInput,
): Promise<IssueRuntimeIdentityResult> {
  const env = input.env ?? process.env;
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const ttlSeconds = normalizeTtlSeconds(input.ttlSeconds);
  const keyring = input.keyring ?? loadRuntimeIdentityKeyring({ env, nowSeconds: now });
  if (!keyring.active) {
    throw ritError(CODES.RUNTIME_IDENTITY_KEY_REQUIRED, 'runtime identity issuing key is not configured on this deployment');
  }

  const kind = input.kind;
  if (kind !== 'node' && kind !== 'service') {
    throw ritError(CODES.RUNTIME_IDENTITY_NOT_NODE, 'runtime identity kind must be node|service');
  }

  let id: string;
  let tenantId: string;
  let nodeId: string | null;
  let revocationEpoch: number;

  if (kind === 'node') {
    const requestedNodeId = isNonEmptyString(input.nodeId) ? input.nodeId.trim() : '';
    if (!requestedNodeId) throw ritError(CODES.RUNTIME_IDENTITY_INVALID, 'nodeId is required for kind=node');
    const node = await loadRuntimeIdentityNode(db, requestedNodeId);
    assertRuntimeIdentityNodeEnrolled(node, requestedNodeId);
    const requestedTenant = isNonEmptyString(input.tenantId) ? input.tenantId.trim() : null;
    if (requestedTenant && requestedTenant !== node!.tenant_id) {
      throw ritError(CODES.RUNTIME_IDENTITY_TENANT_MISMATCH, 'runtime identity issuance cannot cross tenants', {
        details: { requestedTenantId: requestedTenant, nodeTenantId: node!.tenant_id },
      });
    }
    id = requestedNodeId;
    nodeId = requestedNodeId;
    tenantId = node!.tenant_id;
    revocationEpoch = runtimeIdentityNodeEpoch(node!);
  } else {
    const serviceId = isNonEmptyString(input.serviceId) ? input.serviceId.trim() : '';
    if (!serviceId) throw ritError(CODES.RUNTIME_IDENTITY_INVALID, 'serviceId is required for kind=service');
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(serviceId)) {
      throw ritError(CODES.RUNTIME_IDENTITY_INVALID, 'serviceId has an invalid format');
    }
    const tenant = isNonEmptyString(input.tenantId) ? input.tenantId.trim() : String(env.SERVICE_TENANT_ID ?? '').trim();
    if (!tenant) throw ritError(CODES.RUNTIME_IDENTITY_TENANT_MISMATCH, 'service runtime identity requires an authoritative tenantId');
    id = serviceId;
    nodeId = null;
    tenantId = tenant;
    revocationEpoch = 1;
  }

  const resourceId = isNonEmptyString(input.resourceId) ? input.resourceId.trim() : '';
  if (!resourceId) throw ritError(CODES.RUNTIME_IDENTITY_INVALID, 'resourceId is required (bind the RIT to the DSH resource)');
  const scope = normalizeRequestedScope(kind, id, input.requestedScope ?? [], env);

  const jti = isNonEmptyString(input.jti) ? input.jti.trim() : newJti();
  if (!RUNTIME_IDENTITY_JTI_PATTERN.test(jti)) {
    throw ritError(CODES.RUNTIME_IDENTITY_INVALID, 'jti must match ^[A-Za-z0-9_-]{16,64}$');
  }

  const claims: RuntimeIdentityClaims = {
    iss: 'eaagp-governance',
    sub: `runtime:${kind}:${id}`,
    aud: (input.audience ?? 'eaagp-gateway') as RuntimeIdentityAudience,
    iat: now,
    nbf: now,
    exp: now + ttlSeconds,
    jti,
    tenantId,
    nodeId,
    resourceId,
    kind,
    scope,
    revocationEpoch,
  };

  // 签发前自检：保证签出的 token 一定通过 claims 校验（防止生产者/消费者口径漂移）。
  validateRuntimeIdentityClaims({ ...claims }, { nowSeconds: now, audience: claims.aud });

  const signed = signRuntimeIdentityToken({ ...claims }, { keyring });
  return {
    token: signed.token,
    jti,
    kid: signed.kid,
    expiresAt: new Date(claims.exp * 1000).toISOString(),
    issuedAt: new Date(claims.iat * 1000).toISOString(),
    scope: [...claims.scope],
    claims,
  };
}

/* ==================== 认证 ==================== */

export interface RuntimeSessionBinding {
  sessionId: string;
  taskId: string | null;
  grantId: string;
  delegatedBy: string;
  manifestDigest: string;
  resourceId: string;
  tenantId: string;
  revocationEpoch: number;
  /** item 179：会话主体岗位集合（Manifest principal / session.orgPositionId）；用于 Grant 主体核对。 */
  orgPositionIds: string[];
}

export interface RuntimeIdentityContext {
  claims: RuntimeIdentityClaims;
  /** 审计 `runtimeIdentity`（= claims.sub）。 */
  runtimeIdentity: string;
  tenantId: string;
  nodeId: string | null;
  resourceId: string;
  kind: RuntimeIdentityKind;
  scope: readonly RuntimeIdentityScope[];
  revocationEpoch: number;
  jti: string;
  expiresAt: string;
  /** 会话内操作的服务端派生绑定；纯服务/心跳操作为 null。 */
  session: RuntimeSessionBinding | null;
}

export interface AuthenticateRuntimeIdentityOptions {
  db: RuntimeIdentityDb;
  /** 本端点受众（必须逐字匹配 token.aud）。 */
  audience: RuntimeIdentityAudience | string;
  keyring?: RuntimeIdentityKeyring;
  nowSeconds?: number;
  clockSkewSeconds?: number;
  expectedTenantId?: string | null;
  /** 动作所需的确切 scope（例如 ERP 工具门 = erp.tool.invoke）。 */
  requiredScope?: RuntimeIdentityScope | null;
  /** 至少持有其一（例如网关工具门接受任一种工具调用 scope）。 */
  requiredAnyScope?: readonly RuntimeIdentityScope[] | null;
  /** 请求声明的会话上下文（服务端会与 SessionManifest 校验）。 */
  sessionId?: string | null;
  taskId?: string | null;
  grantId?: string | null;
  /** 请求体/头里自报的 delegatedBy：只用于一致性校验，**永不采信**。 */
  claimedDelegatedBy?: string | null;
  /** 会话内操作必须带 taskId（P2 任务级 token 前默认关闭）。 */
  requireTask?: boolean;
  /** 显式要求会话绑定（无 sessionId → 拒绝）。 */
  requireSession?: boolean;
  /**
   * 会话绑定强度：
   *   - `required`（默认）：声明了 sessionId 就必须能加载到 ACTIVE SessionManifest；
   *   - `optional`：MCP 网关的 sessionId 是**声明值**（既有语义 sessionVerified=false），
   *     Manifest 缺失时不阻断，但 `runtimeActor.sessionId` 保持 null（不伪造已校验会话）。
   */
  sessionBinding?: 'required' | 'optional';
  env?: NodeJS.ProcessEnv;
}

const TERMINAL_SESSION_STATUSES = Object.freeze(['TERMINATED', 'TERMINATING', 'OFFLINE_HALTED']);
const INACTIVE_LEASE_STATUSES = Object.freeze(['REVOKED', 'EXPIRED']);

const nonEmpty = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;

function runtimeIdentitySatisfiesScope(context: RuntimeIdentityClaims, options: AuthenticateRuntimeIdentityOptions): void {
  if (options.requiredScope) {
    if (!context.scope.includes(options.requiredScope)) {
      throw ritError(CODES.RUNTIME_IDENTITY_SCOPE_DENIED, `runtime identity scope does not include ${options.requiredScope}`, {
        details: { requiredScope: options.requiredScope, scope: [...context.scope] },
      });
    }
  }
  const anyScope = options.requiredAnyScope;
  if (Array.isArray(anyScope) && anyScope.length > 0) {
    if (!anyScope.some((scope) => context.scope.includes(scope))) {
      throw ritError(CODES.RUNTIME_IDENTITY_SCOPE_DENIED, 'runtime identity scope does not include any accepted scope for this operation', {
        details: { requiredAnyScope: [...anyScope], scope: [...context.scope] },
      });
    }
  }
}

async function loadTaskBinding(
  db: RuntimeIdentityDb,
  taskId: string,
  sessionId: string,
): Promise<void> {
  const { rows } = await db.query('SELECT id, session_id FROM task_run WHERE id=$1', [taskId]);
  const row = rows[0];
  if (!row) {
    throw ritError(CODES.RUNTIME_IDENTITY_INVALID, 'task referenced by the request does not exist', {
      details: { reasonCode: 'RUNTIME_TASK_NOT_FOUND', taskId },
    });
  }
  const boundSession = nonEmpty(row.session_id);
  if (boundSession && boundSession !== sessionId) {
    throw ritError(CODES.RUNTIME_DELEGATION_MISMATCH, 'task does not belong to the bound session', {
      details: { taskId, taskSessionId: boundSession, sessionId },
    });
  }
}

/**
 * 会话绑定校验（契约 §4 第 5 步）：租户/状态/租约/资源/纪元/委派/任务一致性。
 * `delegatedBy` 只从已验签的 SessionManifest.principal 派生，请求自报值只用于一致性比对。
 */
async function bindRuntimeSession(
  db: RuntimeIdentityDb,
  loaded: NonNullable<Awaited<ReturnType<typeof getSessionWithManifest>>>,
  params: {
    claims: RuntimeIdentityClaims;
    options: AuthenticateRuntimeIdentityOptions;
    sessionId: string;
    requestedTaskId: string | null;
    requestedGrantId: string | null;
    now: number;
  },
): Promise<RuntimeSessionBinding> {
  const { claims, options, sessionId, requestedTaskId, requestedGrantId, now } = params;
  const { session: sessionView, manifest, manifestRow, leaseRow } = loaded;
  if (sessionView.tenantId !== claims.tenantId) {
    throw ritError(CODES.RUNTIME_IDENTITY_TENANT_MISMATCH, 'runtime identity tenant does not match the session tenant', {
      details: { tokenTenantId: claims.tenantId, sessionTenantId: sessionView.tenantId, sessionId },
    });
  }
  if (TERMINAL_SESSION_STATUSES.includes(String(sessionView.status))) {
    throw ritError(CODES.RUNTIME_IDENTITY_INVALID, 'session is terminated; runtime identity cannot be bound to it', {
      details: { reasonCode: 'RUNTIME_SESSION_TERMINATED', sessionId, status: sessionView.status },
    });
  }
  if (sessionView.expiresAt && Date.parse(sessionView.expiresAt) <= now * 1000) {
    throw ritError(CODES.RUNTIME_IDENTITY_INVALID, 'session lease is expired; fail-closed', {
      details: { reasonCode: 'RUNTIME_LEASE_EXPIRED', sessionId, expiresAt: sessionView.expiresAt },
    });
  }
  const leaseStatus = String(leaseRow?.status ?? '').trim().toUpperCase();
  if (INACTIVE_LEASE_STATUSES.includes(leaseStatus)) {
    throw ritError(CODES.RUNTIME_IDENTITY_INVALID, 'session lease is revoked or expired; fail-closed', {
      details: { reasonCode: 'RUNTIME_LEASE_INACTIVE', sessionId, leaseStatus },
    });
  }
  if (sessionView.resourceId !== claims.resourceId) {
    throw ritError(CODES.RUNTIME_IDENTITY_INVALID, 'runtime identity resourceId does not match the session resource', {
      details: { reasonCode: 'RUNTIME_RESOURCE_MISMATCH', tokenResourceId: claims.resourceId, sessionResourceId: sessionView.resourceId },
    });
  }
  const manifestEpoch = Number(manifest?.revocationEpoch ?? sessionView.revocationEpoch ?? 1);
  if (claims.revocationEpoch !== manifestEpoch || sessionView.revocationEpoch !== manifestEpoch) {
    throw ritError(CODES.RUNTIME_IDENTITY_EPOCH_STALE, 'runtime identity epoch does not match the SessionManifest epoch', {
      details: { tokenEpoch: claims.revocationEpoch, manifestEpoch, sessionEpoch: sessionView.revocationEpoch, sessionId },
    });
  }
  const derivedDelegatedBy = nonEmpty(manifest?.principal?.userId);
  if (!derivedDelegatedBy) {
    throw ritError(CODES.RUNTIME_IDENTITY_INVALID, 'SessionManifest has no principal.userId; delegatedBy cannot be derived', {
      details: { reasonCode: 'RUNTIME_MANIFEST_PRINCIPAL_MISSING', sessionId },
    });
  }
  const claimedDelegatedBy = nonEmpty(options.claimedDelegatedBy);
  if (claimedDelegatedBy && claimedDelegatedBy !== derivedDelegatedBy) {
    throw ritError(CODES.RUNTIME_DELEGATION_MISMATCH, 'delegatedBy claimed by the request does not match the SessionManifest principal', {
      details: { claimedDelegatedBy, derivedDelegatedBy, sessionId },
    });
  }
  const manifestGrantId = nonEmpty(manifest?.authorization?.grantId) ?? nonEmpty(sessionView.grantId);
  if (!manifestGrantId) {
    throw ritError(CODES.RUNTIME_IDENTITY_INVALID, 'SessionManifest has no grantId; session-scoped runtime audit cannot be attributed', {
      details: { reasonCode: 'RUNTIME_MANIFEST_GRANT_MISSING', sessionId },
    });
  }
  if (requestedGrantId && requestedGrantId !== manifestGrantId) {
    throw ritError(CODES.RUNTIME_DELEGATION_MISMATCH, 'grantId claimed by the request does not match the SessionManifest grant', {
      details: { claimedGrantId: requestedGrantId, manifestGrantId, sessionId },
    });
  }
  if (requestedTaskId) await loadTaskBinding(db, requestedTaskId, sessionId);
  if (options.requireTask && !requestedTaskId) {
    throw ritError(CODES.RUNTIME_IDENTITY_INVALID, 'task-scoped runtime operation requires a taskId', {
      details: { reasonCode: 'RUNTIME_TASK_REQUIRED', sessionId },
    });
  }
  return {
    sessionId,
    taskId: requestedTaskId,
    grantId: manifestGrantId,
    delegatedBy: derivedDelegatedBy,
    manifestDigest: nonEmpty(manifestRow?.digest) ?? sessionView.manifestDigest,
    resourceId: sessionView.resourceId,
    tenantId: sessionView.tenantId,
    revocationEpoch: manifestEpoch,
    orgPositionIds: Array.isArray(manifest?.principal?.orgPositionIds)
      ? [...new Set((manifest.principal.orgPositionIds as unknown[])
        .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
        .map((value) => value.trim()))]
      : (nonEmpty(sessionView.orgPositionId) ? [sessionView.orgPositionId] : []),
  };
}

export interface RuntimeSessionCorrelation {
  /** 服务端派生并逐项复核过的会话绑定；null = 不可采信。 */
  binding: RuntimeSessionBinding | null;
  /** binding=null 时的服务端原因码（`RUNTIME_SESSION_NOT_FOUND` 等；不含调用方文本）。 */
  reason: string | null;
}

export interface RuntimeSessionCorrelationInput {
  /** 请求声明的会话 id（调用方可控，必须由 Manifest 复核后才可采信）。 */
  sessionId?: string | null;
  taskId?: string | null;
  grantId?: string | null;
  /** 请求自报的 delegatedBy：只用于一致性比对，永不采信。 */
  claimedDelegatedBy?: string | null;
  nowSeconds?: number;
  clockSkewSeconds?: number;
}

/** 从异常里取服务端原因码（优先 `details.reasonCode`，其次 `RUNTIME_*` 错误码）。 */
function runtimeSessionCorrelationReasonOf(error: unknown): string {
  if (error && typeof error === 'object') {
    const details = (error as { details?: unknown }).details;
    const reasonCode = details && typeof details === 'object'
      ? (details as Record<string, unknown>).reasonCode
      : null;
    if (typeof reasonCode === 'string' && reasonCode.trim()) return reasonCode.trim();
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && code.startsWith('RUNTIME_')) return code;
  }
  return 'RUNTIME_SESSION_CORRELATION_UNAVAILABLE';
}

/**
 * G1-OL / L3：受众拒绝审计的**会话关联派生**（只读、永不授权、永不抛错）。
 *
 * 为什么需要单独一步：受众校验在认证时序的第 2 步（claims）就失败，**早于**第 5 步的会话绑定，
 * 因此拒绝审计拿不到 `sessionId/taskId/grantId/delegatedBy`。本函数在拒绝后按**同一套服务端
 * 规则**重新派生绑定，仅用于给 DENY 行归属会话：
 *   - 入参 payload 必须来自**已验签** token（调用方负责）；claims 语义按“忽略端点受众”重新校验，
 *     若 `aud` 越界 / 其它 claims 非法 → 直接放弃（reason 为服务端原因码）；
 *   - `sessionId` 来自请求声明，必须能加载 ACTIVE SessionManifest，并满足租户 / 资源 / 状态 /
 *     租约 / 纪元 / 授权 Grant / principal 的**全部**绑定检查（与 `authenticateRuntimeIdentity`
 *     第 5 步同一实现 `bindRuntimeSession`）；
 *   - `taskId` 只有属于该会话（`task_run.session_id` 一致）才采信；
 *   - 任何一步失败都返回 `binding=null` + 原因码 —— **绝不**把未验证的声明写进 actor 字段。
 *
 * 与授权的关系：本函数不改变拒绝结论，也不构成放行路径；调用方拿到 binding 后仅用于审计。
 */
export async function deriveRuntimeSessionCorrelationForAudit(
  db: RuntimeIdentityDb,
  verifiedPayload: Record<string, unknown>,
  input: RuntimeSessionCorrelationInput,
): Promise<RuntimeSessionCorrelation> {
  const sessionId = nonEmpty(input.sessionId);
  if (!sessionId) return { binding: null, reason: null };
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  let claims: RuntimeIdentityClaims;
  try {
    // 不传 audience：端点受众不匹配正是拒绝原因，不能因此丢掉其余可核验的绑定事实。
    claims = validateRuntimeIdentityClaims(verifiedPayload, {
      nowSeconds: now,
      clockSkewSeconds: input.clockSkewSeconds ?? RUNTIME_IDENTITY_CLOCK_SKEW_SECONDS,
    });
  } catch (error) {
    return { binding: null, reason: runtimeSessionCorrelationReasonOf(error) };
  }
  try {
    const loaded = await getSessionWithManifest(db as any, sessionId);
    if (!loaded) return { binding: null, reason: 'RUNTIME_SESSION_NOT_FOUND' };
    const binding = await bindRuntimeSession(db, loaded, {
      claims,
      options: {
        db,
        audience: claims.aud,
        claimedDelegatedBy: input.claimedDelegatedBy ?? null,
      },
      sessionId,
      requestedTaskId: nonEmpty(input.taskId),
      requestedGrantId: nonEmpty(input.grantId),
      now,
    });
    return { binding, reason: null };
  } catch (error) {
    return { binding: null, reason: runtimeSessionCorrelationReasonOf(error) };
  }
}

/**
 * 认证 + 绑定 + scope 预检（契约 §4 的 1～7 步）。返回上下文后才允许 PDP 求值。
 * 调用方负责：PDP 求值、决策落库、执行、审计（`recordRuntimeAuditEvent`）。
 */
export async function authenticateRuntimeIdentity(
  db: RuntimeIdentityDb,
  token: unknown,
  options: AuthenticateRuntimeIdentityOptions,
): Promise<RuntimeIdentityContext> {
  const env = options.env ?? process.env;
  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const keyring = options.keyring ?? loadRuntimeIdentityKeyring({ env, nowSeconds: now });

  // 1) 验签
  const verified = verifyRuntimeIdentityToken(token, { keyring });

  // 2) claims（含受众、租户、时间窗、禁止字段）
  const claims = validateRuntimeIdentityClaims(verified.payload, {
    nowSeconds: now,
    clockSkewSeconds: options.clockSkewSeconds ?? RUNTIME_IDENTITY_CLOCK_SKEW_SECONDS,
    audience: options.audience,
    expectedTenantId: options.expectedTenantId ?? null,
  });

  // 3) 节点状态 / 纪元
  if (claims.kind === 'node') {
    const node = await loadRuntimeIdentityNode(db, claims.nodeId as string);
    assertRuntimeIdentityNodeEnrolled(node, claims.nodeId as string);
    const currentEpoch = runtimeIdentityNodeEpoch(node as NonNullable<typeof node>);
    if (claims.revocationEpoch < currentEpoch) {
      throw ritError(CODES.RUNTIME_IDENTITY_EPOCH_STALE, 'runtime identity revocation epoch is stale; the node has been revoked since issuance', {
        details: { tokenEpoch: claims.revocationEpoch, nodeEpoch: currentEpoch },
      });
    }
    if (claims.revocationEpoch > currentEpoch) {
      throw ritError(CODES.RUNTIME_IDENTITY_INVALID, 'runtime identity revocation epoch is ahead of the enrolled node (server-side epoch is authoritative)', {
        details: { tokenEpoch: claims.revocationEpoch, nodeEpoch: currentEpoch },
      });
    }
  }

  // 4) jti 黑名单（存储异常由调用方 fail-closed）
  if (await isRuntimeIdentityJtiRevoked(db, claims.jti)) {
    throw ritError(CODES.RUNTIME_IDENTITY_REVOKED, 'runtime identity token was revoked', {
      details: { jti: claims.jti },
    });
  }

  // 5) 会话绑定（token 不携带 sessionId/taskId；由请求声明 + 服务端 Manifest 校验）
  const sessionId = nonEmpty(options.sessionId);
  const requestedTaskId = nonEmpty(options.taskId);
  const requestedGrantId = nonEmpty(options.grantId);
  let session: RuntimeSessionBinding | null = null;
  if (sessionId) {
    const loaded = await getSessionWithManifest(db as any, sessionId);
    if (!loaded) {
      if (options.sessionBinding !== 'optional') {
        throw ritError(CODES.RUNTIME_IDENTITY_INVALID, 'SessionManifest referenced by the request does not exist or is no longer active', {
          details: { reasonCode: 'RUNTIME_SESSION_NOT_FOUND', sessionId },
        });
      }
      // optional：MCP 网关的 sessionId 是声明值（既有 sessionVerified=false 语义）。
      // 加载不到 ACTIVE Manifest 时不阻断，也不建立绑定 —— runtimeActor.sessionId 保持 null，
      // 绝不把「未校验的声明」伪装成已绑定会话。
    } else {
      session = await bindRuntimeSession(db, loaded, {
        claims,
        options,
        sessionId,
        requestedTaskId,
        requestedGrantId,
        now,
      });
    }
  } else if (options.requireSession) {
    throw ritError(CODES.RUNTIME_IDENTITY_INVALID, 'session-scoped runtime operation requires a sessionId', {
      details: { reasonCode: 'RUNTIME_SESSION_REQUIRED' },
    });
  }

  // 6) 动作 scope 预检（先于 PDP，契约 §4 第 7 步）
  runtimeIdentitySatisfiesScope(claims, options);

  return {
    claims,
    runtimeIdentity: claims.sub,
    tenantId: claims.tenantId,
    nodeId: claims.nodeId,
    resourceId: claims.resourceId,
    kind: claims.kind,
    scope: [...claims.scope],
    revocationEpoch: claims.revocationEpoch,
    jti: claims.jti,
    expiresAt: new Date(claims.exp * 1000).toISOString(),
    session,
  };
}

/* ==================== 投影 ==================== */

/** 审计 actor 六字段（delegatedBy 只来自服务端派生）。 */
export function runtimeActorOf(context: RuntimeIdentityContext | null | undefined): {
  runtimeIdentity: string;
  tenantId: string;
  sessionId: string | null;
  taskId: string | null;
  grantId: string | null;
  delegatedBy: string | null;
} | null {
  if (!context) return null;
  return {
    runtimeIdentity: context.runtimeIdentity,
    tenantId: context.tenantId,
    sessionId: context.session?.sessionId ?? null,
    taskId: context.session?.taskId ?? null,
    grantId: context.session?.grantId ?? null,
    delegatedBy: context.session?.delegatedBy ?? null,
  };
}

/** PDP `AuthzPrincipal.runtimeBinding`（契约 §4：P1-7 起必须非空）。 */
export function runtimeBindingOf(context: RuntimeIdentityContext): {
  nodeId: string | null;
  resourceId: string;
  sessionId: string | null;
  manifestDigest: string | null;
  revocationEpoch: number;
} {
  return {
    nodeId: context.nodeId,
    resourceId: context.resourceId,
    sessionId: context.session?.sessionId ?? null,
    manifestDigest: context.session?.manifestDigest ?? null,
    revocationEpoch: context.revocationEpoch,
  };
}

/** 节点整节点撤销（epoch+1）并返回新纪元；节点不存在返回 null（调用方 404）。 */
export async function revokeRuntimeIdentityNode(db: RuntimeIdentityDb, nodeId: string): Promise<number | null> {
  return bumpRuntimeIdentityNodeEpoch(db, nodeId);
}

/** 供调用方做「scope 预检不产生 PDP 求值」断言/诊断用的常量。 */
export const RUNTIME_IDENTITY_SCOPE_REQUIRED = Object.freeze({
  ERP_TOOL: 'erp.tool.invoke' as RuntimeIdentityScope,
  QMS_TOOL: 'qms.tool.invoke' as RuntimeIdentityScope,
  KNOWLEDGE: 'knowledge.retrieve' as RuntimeIdentityScope,
  CONTEXT: 'context.resolve' as RuntimeIdentityScope,
  SESSION_READ: 'mkt.session.read' as RuntimeIdentityScope,
  SESSION_MANIFEST: 'session.manifest.read' as RuntimeIdentityScope,
});
