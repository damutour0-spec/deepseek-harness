/**
 * EAAGP-PHASE2-P1 / P1-4：Context Provider 治理授权（Session / Task / Grant / PDP Policy）。
 *
 * 契约依据：
 *   - docs/contracts/phase2-p1-manifest-knowledge-context.md §4.2（P2 Session / P6 Grant / P8 PDP）
 *   - §4.3：CONTEXT 的 PDP action = `context.resolve`，resource = `context-provider:<providerRef>`
 *   - ADR-0019：checkAccess 只回答「是否可解析」，不返回内容；每次求值写 `authorization_decisions`
 *
 * 边界（与 P1-5 的分工）：
 *   - 本模块是 Studio/治理侧的可执行授权检查：Provider 绑定 + Session 状态 + Grant 状态 + PDP。
 *   - Runtime Resolve 的 **Manifest Entry 逐字匹配（P4）/ Lease（P3）/ 审计 10 检查点**属于 P1-5；
 *     本模块不伪造那些事实，只把 sessionId/taskId/grantId 作为 PDP 上下文与决策证据。
 *   - Principal 只从服务端认证上下文（`req.auth`）构建；`AUTH_DISABLED` 本地开发模式才接受 body.principal。
 */
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { digestContent } from '../compiler.js';
import { buildPrincipal, evaluateDecision, type AuthzPrincipal } from '../pdp.js';
import { grantDenyPolicyIdOf } from '../grant-authority.js';
import {
  CONTEXT_ERROR_CODES,
  CONTEXT_PROVIDER_REF_PATTERN,
  contextError,
  type ContextProviderBinding,
} from './context-provider-contract.js';
import { assertProviderBindingForSession } from './context-provider-version.js';

/** 契约 §4.3：CONTEXT Entry 的 PDP 动作与资源投影。 */
export const CONTEXT_RESOLVE_ACTION = 'context.resolve';
export const contextResolveResource = (providerRef: string): string => `context-provider:${providerRef}`;

/** 契约 §4.2 P2：只有这些会话状态允许解析上下文。 */
export const CONTEXT_SESSION_ACTIVE_STATUSES = Object.freeze([
  'MANIFEST_READY', 'LOADING', 'READY', 'DEGRADED_READY', 'ACTIVE',
] as const);

const AUTHORIZATION_DECISION_INSERT = `INSERT INTO authorization_decisions
  (id, subject, resource, action, environment, policy_version, decision, reason, decided_at,
   tenant_id, subject_kind, request_id, policy_digest, request_hash, resource_digest, filter_scope, obligations)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now(),$9,$10,$11,$12,$13,$14,$15,$16)`;

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const uniqueStrings = (values: unknown[]): string[] => [
  ...new Set(values.filter(isNonEmptyString).map((value) => value.trim())),
];

export interface ContextAccessRequest {
  provider: any;
  binding: ContextProviderBinding;
  body: any;
  req: any;
}

export interface ContextAccessResult {
  allow: boolean;
  /** 拒绝码（域内/既有 SEC 码）；allow=true 时为 null。 */
  deniedCode: string | null;
  reason: string | null;
  action: string;
  resource: string;
  tenantId: string | null;
  sessionScoped: boolean;
  principal: AuthzPrincipal;
  decision: any | null;
  decisionId: string | null;
  session: Record<string, unknown> | null;
  grant: Record<string, unknown> | null;
  checks: Record<string, string>;
}

function sessionScopedOf(body: any): boolean {
  return isNonEmptyString(body?.sessionId) || isNonEmptyString(body?.taskId) || isNonEmptyString(body?.grantId);
}

/** AUTH_DISABLED 本地开发模式的 Principal 投影（生产路径永不走到这里）。 */
function devPrincipal(body: any, tenantId: string | null, sessionScoped: boolean): AuthzPrincipal {
  const raw = (body?.principal ?? {}) as Record<string, unknown>;
  const kind = (['human', 'node', 'service', 'runtime'] as const).includes(raw.kind as any) ? raw.kind as 'human' | 'node' | 'service' | 'runtime' : 'human';
  const subjectId = uniqueStrings([raw.subjectId, raw.userId, raw.nodeId, raw.serviceId])[0] ?? 'dev';
  const tenantIds = uniqueStrings([
    ...(Array.isArray(raw.tenantIds) ? raw.tenantIds : []),
    ...(isNonEmptyString(raw.tenantId) ? [raw.tenantId] : []),
    ...(tenantId ? [tenantId] : []),
  ]);
  const roles = uniqueStrings(Array.isArray(raw.roles) ? raw.roles : []);
  const orgPositionIds = uniqueStrings(Array.isArray(raw.orgPositionIds) ? raw.orgPositionIds : []);
  const attributes: Record<string, unknown> = {};
  if (orgPositionIds.length) attributes.orgPositionIds = orgPositionIds;
  if (isNonEmptyString(body?.sessionId)) attributes.sessionId = body.sessionId.trim();
  if (isNonEmptyString(body?.taskId)) attributes.taskId = body.taskId.trim();
  if (isNonEmptyString(body?.grantId)) attributes.grantId = body.grantId.trim();
  return {
    schemaVersion: 'principal-v1',
    kind,
    subjectId,
    tenantIds,
    selectedTenantId: isNonEmptyString(raw.tenantId) ? raw.tenantId.trim() : (tenantId ?? tenantIds[0] ?? null),
    roles,
    attributes,
    statusVersion: 1,
    membershipVersion: tenantIds.length,
    roleVersion: roles.length,
    authn: {
      method: kind === 'node' || kind === 'service' ? 'mtls' : 'sso',
      strength: kind === 'human' ? 'NORMAL' : 'STRONG',
      credentialId: `auth-disabled:${subjectId}`,
      authenticatedAt: new Date().toISOString(),
    },
    runtimeBinding: sessionScoped && (kind === 'node' || kind === 'service')
      ? {
        nodeId: kind === 'node' ? subjectId : null,
        resourceId: isNonEmptyString(body?.resourceId) ? body.resourceId.trim() : `context-provider:${subjectId}`,
        sessionId: isNonEmptyString(body?.sessionId) ? body.sessionId.trim() : null,
        manifestDigest: isNonEmptyString(body?.manifestDigest) ? body.manifestDigest.trim() : null,
        revocationEpoch: 1,
      }
      : null,
  };
}

/** Principal 只来自服务端认证上下文；AUTH_DISABLED 时回退到 body.principal（仅本地开发）。 */
export function buildContextAccessPrincipal(req: any, body: any, tenantId: string | null, sessionScoped: boolean): AuthzPrincipal {
  const auth = req?.auth;
  if (auth && (isNonEmptyString(auth.userId) || isNonEmptyString(auth.nodeId) || isNonEmptyString(auth.serviceId))) {
    const principal = buildPrincipal(auth, { requestedTenantId: tenantId });
    if (!principal) throw contextError(401, 'AUTHENTICATION_REQUIRED', 'an authenticated principal is required to resolve context');
    return principal;
  }
  if (process.env.AUTH_DISABLED === 'true') return devPrincipal(body, tenantId, sessionScoped);
  throw contextError(401, 'AUTHENTICATION_REQUIRED', 'an authenticated principal is required to resolve context');
}

async function loadSession(pool: Pool, sessionId: string): Promise<any | null> {
  return (await pool.query('SELECT * FROM market_session WHERE session_id=$1', [sessionId])).rows[0] ?? null;
}

async function loadGrant(pool: Pool, grantId: string): Promise<any | null> {
  return (await pool.query('SELECT * FROM market_grant WHERE grant_id=$1', [grantId])).rows[0] ?? null;
}

function grantView(grant: any): Record<string, unknown> | null {
  if (!grant) return null;
  return {
    grantId: grant.grant_id,
    tenantId: grant.tenant_id,
    status: grant.status,
    releaseId: grant.release_id,
    expiresAt: grant.expires_at ?? null,
    revocationEpoch: grant.revocation_epoch ?? 0,
  };
}

/**
 * GAPC-P0-05：把本模块既有 Grant 预检的拒绝证据补齐为与 PDP 同一可查询 environment 路径
 * （`environment->>'grantId'` / `->>'revocationEpoch'` / `->>'policyId'`），并保持既有 reason/HTTP 码不变。
 */
function grantEvidenceOf(grant: any, code: string | null = null): Record<string, unknown> {
  let policyReason: string | null = null;
  if (grant) {
    if (grant.status === 'REVOKED' || grant.revoked_at) policyReason = 'GRANT_REVOKED';
    else if (code === 'GRANT_EXPIRED' || grant.status === 'EXPIRED') policyReason = 'GRANT_EXPIRED';
    else if (code === 'GRANT_NOT_ACTIVE' || grant.status !== 'ACTIVE') policyReason = 'GRANT_NOT_ACTIVE';
  } else if (code === 'GRANT_NOT_ACTIVE') {
    policyReason = 'GRANT_NOT_FOUND';
  }
  return {
    // 以实际读取到的 Grant 行 id 为准（session 绑定存在但请求体未带 grantId 时，顶层也可按 grantId 查询）。
    ...(grant?.grant_id ? { grantId: grant.grant_id } : {}),
    revocationEpoch: grant?.revocation_epoch ?? null,
    grantStatus: code === 'GRANT_EXPIRED' ? 'EXPIRED' : (grant?.status ?? null),
    grantRevision: grant?.revision ?? null,
    policyId: grantDenyPolicyIdOf(policyReason),
  };
}

function sessionView(session: any): Record<string, unknown> | null {
  if (!session) return null;
  return {
    sessionId: session.session_id,
    tenantId: session.tenant_id,
    status: session.status,
    grantId: session.grant_id,
    releaseId: session.release_id,
    manifestDigest: session.manifest_digest,
    revocationEpoch: session.revocation_epoch ?? 1,
  };
}

/** 写入 Decision 证据（PERMIT / DENY 都写；失败则向上抛，由调用方 fail-closed）。 */
async function writeDecision(pool: Pool, input: {
  principal: AuthzPrincipal;
  action: string;
  resource: string;
  tenantId: string | null;
  environment: Record<string, unknown>;
  decision: any;
  requestId: string;
}): Promise<void> {
  const decision = input.decision;
  await pool.query(AUTHORIZATION_DECISION_INSERT, [
    decision?.decisionId ?? `dec_${randomUUID()}`,
    input.principal.subjectId,
    input.resource,
    input.action,
    JSON.stringify(input.environment),
    decision?.policyVersion ?? 'precheck',
    decision?.effect ?? 'DENY',
    decision?.reasonCode ?? input.environment.reasonCode ?? 'DENY',
    input.tenantId,
    input.principal.kind,
    input.requestId,
    decision?.policyDigest ?? digestContent({ precheck: input.environment.reasonCode ?? 'DENY' }),
    decision?.requestHash ?? digestContent({ action: input.action, resource: input.resource }),
    decision?.resourceDigest ?? digestContent({ resource: input.resource, tenantId: input.tenantId }),
    null,
    JSON.stringify(decision?.obligations ?? { auditProfile: 'metadata', redactionProfile: 'none' }),
  ]);
}

/** 前置门失败也落一条 DENY 决策（不返回部分内容）。 */
async function denyPrecheck(pool: Pool, input: {
  principal: AuthzPrincipal;
  action: string;
  resource: string;
  tenantId: string | null;
  requestId: string;
  code: string;
  reason: string;
  environment: Record<string, unknown>;
}): Promise<any> {
  const decision = {
    decisionId: `dec_${randomUUID()}`,
    effect: 'DENY',
    reasonCode: input.code,
    policyVersion: 'precheck',
    policyDigest: digestContent({ precheck: input.code }),
    requestHash: digestContent({ action: input.action, resource: input.resource }),
    resourceDigest: digestContent({ resource: input.resource }),
    obligations: { auditProfile: 'metadata', redactionProfile: 'none' },
  };
  await writeDecision(pool, { ...input, decision, environment: { ...input.environment, reasonCode: input.code, reason: input.reason } });
  return decision;
}

/**
 * 执行 Provider 治理授权检查：绑定（Session 引用门）+ Session + Grant + PDP Policy。
 * 返回 `allow=false` 而不是直接抛错，便于 check-access 返回结构化拒绝；
 * 调用方（resolve）必须把 `allow=false` 转成对应 HTTP 拒绝。
 */
export async function authorizeContextResolve(pool: Pool, request: ContextAccessRequest): Promise<ContextAccessResult> {
  const { provider, binding, body, req } = request;
  const sessionScoped = sessionScopedOf(body);
  const action = CONTEXT_RESOLVE_ACTION;
  const rawProviderRef = provider?.provider_ref ?? binding.providerRef ?? null;
  const normalizedRef = typeof rawProviderRef === 'string' && CONTEXT_PROVIDER_REF_PATTERN.test(rawProviderRef.trim())
    ? rawProviderRef.trim()
    : null;
  // 未绑定资产的历史 provider 在 Studio 仍可读（契约 §5.1）；此时资源投影退化为 provider id，不伪造 providerRef。
  const resource = contextResolveResource(normalizedRef ?? `studio:${provider?.id ?? 'unknown'}`);
  const requestId = String(req?.id ?? 'context-provider');
  const checks: Record<string, string> = {};
  const tenantId = binding.tenantId ?? null;
  const principal = buildContextAccessPrincipal(req, body, tenantId, sessionScoped);
  const baseEnvironment: Record<string, unknown> = {
    route: 'context-provider',
    providerId: provider?.id ?? null,
    providerRef: normalizedRef,
    delivery: binding.delivery,
    sessionId: isNonEmptyString(body?.sessionId) ? body.sessionId.trim() : null,
    taskId: isNonEmptyString(body?.taskId) ? body.taskId.trim() : null,
    grantId: isNonEmptyString(body?.grantId) ? body.grantId.trim() : null,
    // GAPC-P0-05：顶层 Grant 证据字段（无 Grant/预检前保持 null，随后由 grantEvidenceOf 补齐）。
    revocationEpoch: null,
    grantStatus: null,
    grantRevision: null,
    policyId: null,
    sessionScoped,
  };

  const result = (overrides: Partial<ContextAccessResult> = {}): ContextAccessResult => ({
    allow: false,
    deniedCode: null,
    reason: null,
    action,
    resource,
    tenantId,
    sessionScoped,
    principal,
    decision: null,
    decisionId: null,
    session: null,
    grant: null,
    checks,
    ...overrides,
  });

  // 绑定门只在 Session 语义下强制（Studio describe/check-access 对历史 provider 仍可读，契约 §5.1）。
  if (sessionScoped) {
    try {
      assertProviderBindingForSession(binding, { providerId: provider?.id });
      checks.binding = 'bound';
    } catch (error: any) {
      checks.binding = 'denied';
      const decision = await denyPrecheck(pool, {
        principal, action, resource, tenantId, requestId,
        code: error.code ?? CONTEXT_ERROR_CODES.ASSET_UNBOUND,
        reason: error.message ?? 'provider asset binding failed',
        environment: { ...baseEnvironment, binding: { bound: binding.bound, assetVersionId: binding.assetVersionId } },
      });
      return result({ deniedCode: error.code ?? CONTEXT_ERROR_CODES.ASSET_UNBOUND, reason: error.message ?? null, decision, decisionId: decision.decisionId });
    }
  } else {
    checks.binding = binding.bound ? 'readable-unenforced-studio' : 'unbound-studio';
  }

  let session: any = null;
  let grant: any = null;
  if (sessionScoped) {
    // P2：Session 必须存在且处于开口状态。
    const sessionId = String(body?.sessionId ?? '').trim();
    if (!sessionId) {
      const decision = await denyPrecheck(pool, {
        principal, action, resource, tenantId, requestId,
        code: 'RT_SESSION_NOT_ACTIVE', reason: 'sessionId is required for session-scoped context resolve',
        environment: baseEnvironment,
      });
      checks.session = 'missing-id';
      return result({ deniedCode: 'RT_SESSION_NOT_ACTIVE', reason: 'sessionId is required', decision, decisionId: decision.decisionId });
    }
    session = await loadSession(pool, sessionId);
    if (!session || !CONTEXT_SESSION_ACTIVE_STATUSES.includes(session.status)) {
      const code = 'RT_SESSION_NOT_ACTIVE';
      const decision = await denyPrecheck(pool, {
        principal, action, resource, tenantId, requestId, code,
        reason: !session ? 'session not found' : `session status ${session.status} is not active for context resolve`,
        environment: { ...baseEnvironment, session: sessionView(session) },
      });
      checks.session = 'denied';
      return result({ deniedCode: code, reason: 'session is not active', session: sessionView(session), decision, decisionId: decision.decisionId });
    }
    checks.session = 'active';
    if (session.tenant_id !== tenantId) {
      const code = CONTEXT_ERROR_CODES.TENANT_MISMATCH;
      const decision = await denyPrecheck(pool, {
        principal, action, resource, tenantId, requestId, code,
        reason: 'session tenant does not match the provider asset tenant',
        environment: { ...baseEnvironment, session: sessionView(session) },
      });
      checks.tenant = 'denied';
      return result({ deniedCode: code, reason: 'tenant mismatch', session: sessionView(session), decision, decisionId: decision.decisionId });
    }
    checks.tenant = 'match';

    // P6：Grant 必须 ACTIVE、未过期、未撤销、tenant 匹配（复用既有 SEC 码）。
    const grantId = isNonEmptyString(body?.grantId) ? body.grantId.trim() : String(session.grant_id ?? '');
    if (!grantId || (isNonEmptyString(body?.grantId) && String(session.grant_id) !== grantId)) {
      const code = 'GRANT_NOT_ACTIVE';
      const decision = await denyPrecheck(pool, {
        principal, action, resource, tenantId, requestId, code,
        reason: 'requested grant does not match the session grant',
        environment: { ...baseEnvironment, session: sessionView(session), ...grantEvidenceOf(null, code) },
      });
      checks.grant = 'denied';
      return result({ deniedCode: code, reason: 'grant/session mismatch', session: sessionView(session), decision, decisionId: decision.decisionId });
    }
    grant = await loadGrant(pool, grantId);
    const now = Date.now();
    if (!grant || grant.tenant_id !== session.tenant_id) {
      const code = 'GRANT_NOT_ACTIVE';
      const decision = await denyPrecheck(pool, {
        principal, action, resource, tenantId, requestId, code,
        reason: !grant ? 'grant not found' : 'grant tenant does not match session tenant',
        environment: { ...baseEnvironment, session: sessionView(session), grant: grantView(grant), ...grantEvidenceOf(grant, code) },
      });
      checks.grant = 'denied';
      return result({ deniedCode: code, reason: 'grant not active for this session', session: sessionView(session), decision, decisionId: decision.decisionId });
    }
    if (grant.status !== 'ACTIVE' || grant.revoked_at) {
      const code = 'GRANT_NOT_ACTIVE';
      const decision = await denyPrecheck(pool, {
        principal, action, resource, tenantId, requestId, code,
        reason: `grant status ${grant.status} is not ACTIVE`,
        environment: { ...baseEnvironment, session: sessionView(session), grant: grantView(grant), ...grantEvidenceOf(grant, code) },
      });
      checks.grant = 'denied';
      return result({ deniedCode: code, reason: 'grant is not active', session: sessionView(session), grant: grantView(grant), decision, decisionId: decision.decisionId });
    }
    if (grant.expires_at && Date.parse(grant.expires_at) <= now) {
      const code = 'GRANT_EXPIRED';
      const decision = await denyPrecheck(pool, {
        principal, action, resource, tenantId, requestId, code,
        reason: 'grant expired before context resolve',
        environment: { ...baseEnvironment, session: sessionView(session), grant: grantView(grant), ...grantEvidenceOf(grant, code) },
      });
      checks.grant = 'expired';
      return result({ deniedCode: code, reason: 'grant expired', session: sessionView(session), grant: grantView(grant), decision, decisionId: decision.decisionId });
    }
    checks.grant = 'active';
  }

  // P8：每次求值 PDP；默认拒绝，显式 allow 才会 PERMIT（不做 Decision 缓存）。
  let evaluation;
  try {
    evaluation = await evaluateDecision(pool, principal, {
      action,
      resource,
      scope: tenantId,
      // GAPC-P0-05：PDP 再次读取权威 Grant 行，把 grant_id + 当前 revocation_epoch 写入 Decision。
      grantId: grant?.grant_id ?? null,
      requestHash: digestContent({
        action, resource, sessionId: baseEnvironment.sessionId, taskId: baseEnvironment.taskId,
        grantId: baseEnvironment.grantId, providerId: provider?.id ?? null,
      }),
      context: {
        sessionId: baseEnvironment.sessionId,
        taskId: baseEnvironment.taskId,
        grantId: baseEnvironment.grantId,
        providerId: provider?.id ?? null,
        assetVersionId: binding.assetVersionId,
        delivery: binding.delivery,
      },
    });
  } catch (error: any) {
    throw contextError(503, 'AUTHORIZATION_UNAVAILABLE', `PDP evaluation failed: ${error?.message ?? 'unknown error'}`);
  }
  const decision = evaluation.decision;
  await writeDecision(pool, {
    principal, action, resource, tenantId, requestId,
    environment: {
      ...baseEnvironment,
      session: sessionView(session),
      grant: grantView(grant),
      ...grantEvidenceOf(grant, null),
      revocationEpoch: decision.revocationEpoch ?? grant?.revocation_epoch ?? null,
      grantStatus: decision.grantStatus ?? grant?.status ?? null,
      grantRevision: decision.grantRevision ?? grant?.revision ?? null,
      policyId: decision.policyId ?? null,
      checks,
      binding: { bound: binding.bound, assetVersionId: binding.assetVersionId, contentDigest: binding.contentDigest },
      pdp: { effect: decision.effect, reasonCode: decision.reasonCode },
    },
    decision,
  });
  checks.pdp = decision.effect === 'PERMIT' ? 'permit' : 'deny';
  if (decision.effect !== 'PERMIT') {
    return result({
      deniedCode: CONTEXT_ERROR_CODES.ACCESS_DENIED,
      reason: decision.reasonCode,
      decision,
      decisionId: decision.decisionId,
      session: sessionView(session),
      grant: grantView(grant),
    });
  }
  return result({
    allow: true,
    decision,
    decisionId: decision.decisionId,
    session: sessionView(session),
    grant: grantView(grant),
  });
}

/** 拒绝 → HTTP 错误（resolve 路径直接抛出；check-access 路径可转结构化响应）。 */
export function contextAccessError(result: ContextAccessResult): Error {
  const code = result.deniedCode ?? CONTEXT_ERROR_CODES.ACCESS_DENIED;
  const status = code === 'RT_SESSION_NOT_ACTIVE' || code === CONTEXT_ERROR_CODES.ASSET_UNBOUND || code === CONTEXT_ERROR_CODES.VERSION_NOT_PUBLISHED
    ? 409
    : 403;
  return contextError(status, code, result.reason ?? 'context resolve denied', {
    decisionId: result.decisionId, action: result.action, resource: result.resource,
  });
}
