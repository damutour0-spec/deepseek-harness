/**
 * RS-4：角色闭包消费的 PEP（Policy Enforcement Point）。
 *
 * 边界（与 `role-closure-service.ts` 分离，解析器不签发许可）：
 *   - 闭包只负责解析依赖图与生成快照；`ast.version.consume` 的许可只由本 PEP 调
 *     `pdp.evaluateDecision` 逐根版本求值，并写入 `authorization_decisions`。
 *   - Principal 只从服务端认证上下文派生（`buildPrincipal`，12 字段）；请求体自报的
 *     5 字段 `principalSummary`／`aclDecision`／`decisionSummary`／`decisionId` 一律拒绝，
 *     不进入 PEP，也不作为授权输入。
 *   - 交给 PDP 的对象必须是完整的 12 字段 Principal 与完整 12 字段 Decision（含
 *     `obligations` 等必填字段）。PDP 返回不完整 Decision 时失败关闭，不落快照。
 *   - 跨租户 consume 按 H-SEC-02 一律拒绝：PEP 先做租户绑定（`ownerTenantId` 必须属于
 *     服务端派生的有效租户 `scopeTenants`），不把跨租户 root 送进 PDP；失败来自 PEP，
 *     而不是解析器本地过滤。
 *   - `consumeDecisions`／`aclDecisions` 只是真实 PDP Decision 的 5 字段证据投影，
 *     不能反向作为 Principal／Decision 请求对象。
 *   - 不新建表、不改 `share_grant`、不改 `pdp.ts`／`route-security.ts`。
 */
import type { FastifyRequest } from 'fastify';
import { buildPrincipal, evaluateDecision, type AuthzDecision, type AuthzPrincipal } from '../pdp.js';
import { recordRouteDecision, type RoutePepResult } from '../pep.js';
import { assertRegisteredSubresourceAction } from '../assets/subresource-boundary.js';
import { assetError } from '../assets/identity.js';

export const ROLE_CLOSURE_CONSUME_ACTION = 'ast.version.consume';
export const CLOSURE_CONSUME_PEP_ROUTE_ID = 'asset.closure.consume';

/** 003 `$defs.principal` 全量 12 字段（唯一可进入 PEP 的 Principal 形状）。 */
export const PRINCIPAL_FULL_FIELDS = Object.freeze([
  'schemaVersion', 'kind', 'subjectId', 'tenantIds', 'selectedTenantId', 'roles', 'attributes',
  'statusVersion', 'membershipVersion', 'roleVersion', 'authn', 'runtimeBinding',
] as const);

/** 闭包契约的 5 字段 Principal 摘要（`principalSummary`）：只做展示／审计投影。 */
export const PRINCIPAL_SUMMARY_FIELDS = Object.freeze([
  'kind', 'subjectId', 'tenantIds', 'selectedTenantId', 'schemaVersion',
] as const);

/** 003 `$defs.decision` 全量 12 字段（唯一可被 PEP 接受并落库的 Decision 形状）。 */
export const DECISION_FULL_FIELDS = Object.freeze([
  'schemaVersion', 'effect', 'reasonCode', 'decisionId', 'policyVersion', 'policyDigest',
  'evaluatedAt', 'resourceDigest', 'requestHash', 'cacheKey', 'cacheExpiresAt', 'obligations',
] as const);

/** 闭包契约的 5 字段 Decision 摘要（`decisionSummary`）：只做展示／审计投影。 */
export const DECISION_SUMMARY_FIELDS = Object.freeze([
  'effect', 'decisionId', 'reasonCode', 'policyVersion', 'policyDigest',
] as const);

/** 闭包 `aclDecisions[]` 的 5 字段投影（另带 `versionId`／`action` 资源上下文）。 */
export const ACL_DECISION_FIELDS = Object.freeze([
  'versionId', 'action', 'effect', 'reasonCode', 'decisionId',
] as const);

/** Decision.obligations 必填子字段（与 `pdp.ts` 的 `AuthzObligations` 同形）。 */
export const OBLIGATION_FIELDS = Object.freeze([
  'approvalRequired', 'onlineRequired', 'leaseRequired', 'mfaRequired', 'auditProfile', 'redactionProfile',
] as const);

/** 请求体里永远不能出现的身份／Principal 字段（身份只来自认证上下文）。 */
export const FORBIDDEN_IDENTITY_FIELDS = Object.freeze([
  'principal', 'principalSummary', 'actor', 'user', 'subject', 'requester', 'approver',
  'principalId', 'userId', 'serviceId', 'nodeId', 'tenant',
  'kind', 'subjectId', 'tenantIds', 'selectedTenantId', 'roles', 'attributes', 'authn',
  'statusVersion', 'membershipVersion', 'roleVersion', 'runtimeBinding',
] as const);

/** 请求体里永远不能出现的 Decision／Decision 投影字段（决定只由 SEC PDP 产生）。 */
export const FORBIDDEN_DECISION_FIELDS = Object.freeze([
  'decision', 'decisionSummary', 'aclDecision', 'aclDecisions', 'consumeDecisions',
  'decisionId', 'obligations', 'effect', 'reasonCode', 'policyVersion', 'policyDigest',
  'evaluatedAt', 'resourceDigest', 'requestHash', 'cacheKey', 'cacheExpiresAt',
] as const);

type PlainObject = Record<string, unknown>;

const isPlainObject = (value: unknown): value is PlainObject =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const hasOwn = (value: PlainObject, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key);

const nonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

function missingFieldsOf(record: PlainObject, fields: readonly string[]): string[] {
  return fields.filter((field) => !hasOwn(record, field));
}

function missingObligationFields(value: unknown): string[] {
  if (!isPlainObject(value)) return [...OBLIGATION_FIELDS];
  return missingFieldsOf(value, OBLIGATION_FIELDS);
}

/** 把一个 12 字段 Decision 候选对象还缺哪些必填字段（含 obligations 子字段）。 */
export function missingDecisionFields(value: unknown): string[] {
  if (!isPlainObject(value)) return [...DECISION_FULL_FIELDS, ...OBLIGATION_FIELDS.map((field) => `obligations.${field}`)];
  const missing: string[] = missingFieldsOf(value, DECISION_FULL_FIELDS);
  if (hasOwn(value, 'obligations')) {
    for (const field of missingObligationFields(value.obligations)) missing.push(`obligations.${field}`);
  } else {
    for (const field of OBLIGATION_FIELDS) missing.push(`obligations.${field}`);
  }
  return missing;
}

function principalForbidden(message: string, details: PlainObject): Error {
  return assetError(403, 'PRINCIPAL_OVERRIDE_FORBIDDEN', message, details);
}

function decisionProjectionForbidden(details: PlainObject): Error {
  return assetError(
    403,
    'DECISION_PROJECTION_FORBIDDEN',
    'a 5-field aclDecision/decisionSummary projection is not a complete SEC Decision and cannot be submitted to the PEP',
    details,
  );
}

function decisionOverrideForbidden(details: PlainObject): Error {
  return assetError(
    403,
    'DECISION_OVERRIDE_FORBIDDEN',
    'caller-supplied decisions cannot authorize; decisions are issued only by the SEC PDP',
    details,
  );
}

function decisionIncomplete(details: PlainObject): Error {
  return assetError(
    400,
    'DECISION_INPUT_INCOMPLETE',
    'caller-supplied decision is missing required SEC Decision fields (including obligations) and must not enter the PEP',
    details,
  );
}

function authorizationUnavailable(message: string, details?: PlainObject): Error {
  return assetError(503, 'AUTHORIZATION_UNAVAILABLE', message, details);
}

/**
 * 校验并拒收请求体里 caller 自报的身份／Principal 投影与 Decision／Decision 投影。
 * 在任何 PDP 求值之前执行；命中即失败，不写 `authorization_decisions`／快照。
 */
export function rejectCallerSuppliedAuthorizationInput(body: unknown): void {
  if (!isPlainObject(body)) return;

  for (const field of FORBIDDEN_IDENTITY_FIELDS) {
    if (!hasOwn(body, field)) continue;
    const value = body[field];
    const missingFields = isPlainObject(value) ? missingFieldsOf(value, PRINCIPAL_FULL_FIELDS) : [];
    const projection = field === 'principalSummary'
      || (isPlainObject(value)
        && missingFields.length > 0
        && PRINCIPAL_SUMMARY_FIELDS.every((name) => hasOwn(value, name)));
    throw principalForbidden(
      'identity and Principal are derived from the authenticated context; caller-supplied identity projections are rejected',
      {
        field,
        projection,
        ...(projection ? { missingFields } : {}),
      },
    );
  }

  // 5 字段 aclDecision 投影 / decisionSummary 投影：不能当完整 Decision 提交。
  for (const field of ['aclDecision', 'decisionSummary'] as const) {
    if (!hasOwn(body, field)) continue;
    const value = body[field];
    throw decisionProjectionForbidden({
      field,
      projection: true,
      missingFields: missingDecisionFields(value),
    });
  }
  for (const field of ['aclDecisions', 'consumeDecisions'] as const) {
    if (!hasOwn(body, field)) continue;
    throw decisionProjectionForbidden({ field, projection: true });
  }

  // `decision`：缺任何必填（如 obligations）→ 400；完整 Decision 仍不能由调用方提交 → 403。
  if (hasOwn(body, 'decision')) {
    const missing = missingDecisionFields(body.decision);
    if (missing.length) throw decisionIncomplete({ field: 'decision', missingFields: missing });
    throw decisionOverrideForbidden({ field: 'decision' });
  }

  for (const field of FORBIDDEN_DECISION_FIELDS) {
    if (!hasOwn(body, field)) continue;
    // 上面已经处理过的键会提前抛出；这里只覆盖 decisionId／obligations／effect 等。
    throw decisionOverrideForbidden({ field });
  }
}

function invalidPrincipal(details: PlainObject): Error {
  return principalForbidden('the Principal is not a complete 12-field principal-v1 object', details);
}

/**
 * 校验 12 字段 Principal。5 字段 principalSummary 投影明确 403，不进入 PEP。
 * 返回值就是交给 PDP 的 Principal（不做任何默认值补全）。
 */
export function assertCompletePrincipal(value: unknown): AuthzPrincipal {
  if (!isPlainObject(value)) throw invalidPrincipal({ reason: 'principal must be an object' });
  const missing = missingFieldsOf(value, PRINCIPAL_FULL_FIELDS);
  if (missing.length) {
    const isSummary = PRINCIPAL_SUMMARY_FIELDS.every((field) => hasOwn(value, field));
    throw assetError(
      403,
      isSummary ? 'PRINCIPAL_PROJECTION_FORBIDDEN' : 'PRINCIPAL_OVERRIDE_FORBIDDEN',
      isSummary
        ? 'the 5-field principalSummary projection is not a 12-field SEC Principal and cannot be used for authorization'
        : 'the Principal is missing required SEC Principal fields',
      { missingFields: missing, projection: isSummary },
    );
  }
  if (value.schemaVersion !== 'principal-v1') throw invalidPrincipal({ field: 'schemaVersion' });
  if (!['human', 'node', 'service', 'runtime'].includes(String(value.kind))) throw invalidPrincipal({ field: 'kind' });
  if (!nonEmptyString(value.subjectId)) throw invalidPrincipal({ field: 'subjectId' });
  if (!Array.isArray(value.tenantIds) || value.tenantIds.some((tenant) => !nonEmptyString(tenant))) {
    throw invalidPrincipal({ field: 'tenantIds' });
  }
  const selectedTenantId = value.selectedTenantId;
  if (selectedTenantId !== null && !nonEmptyString(selectedTenantId)) throw invalidPrincipal({ field: 'selectedTenantId' });
  if (typeof selectedTenantId === 'string' && !(value.tenantIds as string[]).includes(selectedTenantId)) {
    throw principalForbidden('selectedTenantId must be a member of the Principal tenantIds', {
      field: 'selectedTenantId',
      reason: 'PRINCIPAL_TENANT_SELECTION_INVALID',
    });
  }
  if (!Array.isArray(value.roles) || value.roles.some((role) => !nonEmptyString(role))) throw invalidPrincipal({ field: 'roles' });
  if (!isPlainObject(value.attributes)) throw invalidPrincipal({ field: 'attributes' });
  for (const field of ['statusVersion', 'membershipVersion', 'roleVersion'] as const) {
    if (typeof value[field] !== 'number' || !Number.isInteger(value[field]) || (value[field] as number) < 0) {
      throw invalidPrincipal({ field });
    }
  }
  const authn = value.authn;
  if (!isPlainObject(authn)
    || !nonEmptyString(authn.method)
    || !['NORMAL', 'STRONG'].includes(String(authn.strength))
    || !nonEmptyString(authn.credentialId)
    || !nonEmptyString(authn.authenticatedAt)) {
    throw invalidPrincipal({ field: 'authn' });
  }
  if (value.runtimeBinding !== null) {
    const binding = value.runtimeBinding;
    if (!isPlainObject(binding) || !nonEmptyString(binding.resourceId) || typeof binding.revocationEpoch !== 'number') {
      throw invalidPrincipal({ field: 'runtimeBinding' });
    }
  }
  return value as unknown as AuthzPrincipal;
}

/**
 * 校验 12 字段 Decision（含 obligations 全部必填子字段）。
 * `source='pdp'` 时缺字段按 503 fail-closed；`source='caller'` 时按 400 拒收。
 */
export function assertCompleteDecision(
  value: unknown,
  options: { source?: 'pdp' | 'caller' } = {},
): AuthzDecision {
  const source = options.source ?? 'caller';
  const missing = missingDecisionFields(value);
  if (missing.length) {
    if (source === 'pdp') {
      throw authorizationUnavailable('the policy decision point returned an incomplete Decision; no decision is accepted', {
        missingFields: missing,
      });
    }
    throw decisionIncomplete({ missingFields: missing });
  }
  const decision = value as PlainObject;
  if (decision.schemaVersion !== 'decision-v1') {
    if (source === 'pdp') throw authorizationUnavailable('the policy decision point returned an unsupported Decision schemaVersion');
    throw decisionIncomplete({ field: 'schemaVersion' });
  }
  if (decision.effect !== 'PERMIT' && decision.effect !== 'DENY') {
    if (source === 'pdp') throw authorizationUnavailable('the policy decision point returned an invalid Decision effect');
    throw decisionIncomplete({ field: 'effect' });
  }
  for (const field of ['reasonCode', 'decisionId', 'policyVersion', 'policyDigest', 'evaluatedAt', 'resourceDigest', 'requestHash'] as const) {
    if (!nonEmptyString(decision[field])) {
      if (source === 'pdp') throw authorizationUnavailable('the policy decision point returned an incomplete Decision', { field });
      throw decisionIncomplete({ field });
    }
  }
  const obligations = decision.obligations as PlainObject;
  for (const field of ['approvalRequired', 'onlineRequired', 'leaseRequired', 'mfaRequired'] as const) {
    if (typeof obligations[field] !== 'boolean') {
      if (source === 'pdp') throw authorizationUnavailable('the policy decision point returned incomplete obligations', { field: `obligations.${field}` });
      throw decisionIncomplete({ field: `obligations.${field}` });
    }
  }
  if (!['metadata', 'sensitive', 'export'].includes(String(obligations.auditProfile))
    || !['none', 'metadata-only', 'policy-masked'].includes(String(obligations.redactionProfile))) {
    if (source === 'pdp') throw authorizationUnavailable('the policy decision point returned invalid obligations');
    throw decisionIncomplete({ field: 'obligations' });
  }
  return value as unknown as AuthzDecision;
}

/**
 * 从认证上下文派生交给 PDP 的 12 字段 Principal；没有可认证主体返回 null（路由 401）。
 * 请求体中的 `principal`／`actor` 等从不参与此函数。
 */
export function deriveClosureConsumePrincipal(req: any, requestedTenantId?: string | null): AuthzPrincipal | null {
  const built = buildPrincipal(req?.auth ?? {}, { requestedTenantId: requestedTenantId ?? null });
  if (!built) return null;
  return assertCompletePrincipal(built);
}

export interface ClosureConsumeTarget {
  versionId: string;
  ownerTenantId: string;
}

export interface ClosureConsumeDecisionProjection {
  versionId: string;
  effect: 'PERMIT';
  decisionId: string;
  policyVersion: string;
  policyDigest: string;
  reasonCode: string;
}

export interface ClosureAclDecisionProjection {
  versionId: string;
  action: string;
  effect: 'PERMIT';
  reasonCode: string;
  decisionId: string;
}

export interface ClosureConsumePepOutcome {
  consumeDecisions: ClosureConsumeDecisionProjection[];
  aclDecisions: ClosureAclDecisionProjection[];
}

/**
 * 服务端派生的有效租户 scope（不是请求体自报身份）。缺省为 Principal 的权威成员集合；
 * 调用方显式选择某租户时传 `[selectedTenant]`，跨出租户 scope 的 root 由 PEP 拒绝。
 */
export interface ClosureConsumePepInput {
  principal: unknown;
  targets: ClosureConsumeTarget[];
  requestHash: string;
  scopeTenants?: readonly string[] | null;
}

export interface ClosureConsumePepDeps {
  /** 测试可注入；生产默认使用 `pdp.evaluateDecision`。 */
  evaluate?: typeof evaluateDecision;
  /** 测试可注入；生产默认写 `authorization_decisions`。 */
  record?: (
    db: ClosureConsumePepDb,
    req: any,
    principal: AuthzPrincipal,
    decision: AuthzDecision,
    action: string,
    resource: string,
  ) => Promise<void>;
}

type ClosureConsumePepDb = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

async function persistDecision(
  db: ClosureConsumePepDb,
  req: any,
  principal: AuthzPrincipal,
  decision: AuthzDecision,
  action: string,
  resource: string,
): Promise<void> {
  const result: RoutePepResult = {
    routeId: CLOSURE_CONSUME_PEP_ROUTE_ID,
    action,
    mode: 'enforce',
    enforced: true,
    resource,
    principal,
    decision,
    legacy: { allowed: true, code: null, status: null },
    diff: decision.effect === 'PERMIT' ? 'MATCH' : 'PDP_STRICTER',
    cacheHit: false,
    failure: null,
  };
  await recordRouteDecision(db, req as FastifyRequest, result);
}

/**
 * 逐根版本执行 `ast.version.consume` 消费 PEP。
 *
 * - 5 字段 Principal → 403，不调用 PDP；
 * - 跨租户 root → 403 `CONSUME_DENIED`（PEP 租户绑定，不调用 PDP）；
 * - 同租户 root → PDP 求值并落 `authorization_decisions`；PDP 不可用 → 503；不完整 Decision → 503；
 * - 任一 DENY → 403 `CONSUME_DENIED`（带真实 PDP `decisionId`），不返回部分许可。
 */
export async function authorizeClosureConsume(
  db: ClosureConsumePepDb,
  req: any,
  input: ClosureConsumePepInput,
  deps: ClosureConsumePepDeps = {},
): Promise<ClosureConsumePepOutcome> {
  const principal = assertCompletePrincipal(input.principal);
  const action = assertRegisteredSubresourceAction(ROLE_CLOSURE_CONSUME_ACTION);
  const evaluate = deps.evaluate ?? evaluateDecision;
  const record = deps.record ?? persistDecision;
  const tenantScope = input.scopeTenants === undefined
    ? [...principal.tenantIds]
    : (input.scopeTenants === null ? null : [...input.scopeTenants]);

  const allowed: ClosureConsumeDecisionProjection[] = [];
  const aclAllowed: ClosureAclDecisionProjection[] = [];
  const denials: Array<{
    versionId: string;
    decisionId: string | null;
    policyVersion: string | null;
    policyDigest: string | null;
    reasonCode: string;
    source: 'pep-tenant-binding' | 'pdp';
  }> = [];

  for (const target of input.targets) {
    const versionId = nonEmptyString(target.versionId) ? target.versionId.trim() : '';
    const ownerTenantId = nonEmptyString(target.ownerTenantId) ? target.ownerTenantId.trim() : '';
    if (!versionId || !ownerTenantId) {
      denials.push({
        versionId: versionId || '(unknown)',
        decisionId: null,
        policyVersion: null,
        policyDigest: null,
        reasonCode: 'TENANT_BINDING_UNRESOLVED',
        source: 'pep-tenant-binding',
      });
      continue;
    }

    // H-SEC-02：consume 不跨租户共享；ownerTenantId 必须在服务端派生的有效租户 scope 内。
    const sameTenant = tenantScope === null || tenantScope.includes(ownerTenantId);
    if (!sameTenant) {
      denials.push({
        versionId,
        decisionId: null,
        policyVersion: null,
        policyDigest: null,
        reasonCode: 'CROSS_TENANT_CONSUME_NOT_SHAREABLE',
        source: 'pep-tenant-binding',
      });
      continue;
    }

    const resource = `asset-version:${versionId}`;
    let decision: AuthzDecision;
    try {
      const evaluated = await evaluate(db as any, principal, {
        action,
        resource,
        requestHash: input.requestHash,
        selectedTenantId: ownerTenantId,
        scope: ownerTenantId,
      });
      decision = assertCompleteDecision(evaluated?.decision, { source: 'pdp' });
    } catch (error: any) {
      if (error?.code === 'AUTHORIZATION_UNAVAILABLE' || error?.status === 503) throw error;
      throw authorizationUnavailable('authorization policy storage is unavailable; closure was not persisted');
    }

    const scopedPrincipal: AuthzPrincipal = { ...principal, selectedTenantId: ownerTenantId };
    try {
      await record(db, req, scopedPrincipal, decision, action, resource);
    } catch {
      throw authorizationUnavailable('authorization decision could not be recorded; closure was not persisted');
    }

    if (decision.effect !== 'PERMIT') {
      denials.push({
        versionId,
        decisionId: decision.decisionId,
        policyVersion: decision.policyVersion,
        policyDigest: decision.policyDigest,
        reasonCode: decision.reasonCode,
        source: 'pdp',
      });
      continue;
    }

    allowed.push({
      versionId,
      effect: 'PERMIT',
      decisionId: decision.decisionId,
      policyVersion: decision.policyVersion,
      policyDigest: decision.policyDigest,
      reasonCode: decision.reasonCode,
    });
    aclAllowed.push({
      versionId,
      action,
      effect: 'PERMIT',
      reasonCode: decision.reasonCode,
      decisionId: decision.decisionId,
    });
  }

  if (denials.length) {
    const first = denials[0];
    const error = assetError(403, 'CONSUME_DENIED', 'consume is denied by the closure PEP/PDP for one or more root versions', {
      failedVersionId: first.versionId,
      effect: 'DENY',
      reasonCode: first.reasonCode,
      policyVersion: first.policyVersion,
      policyDigest: first.policyDigest,
      deniedVersionIds: denials.map((denial) => denial.versionId),
      source: first.source,
      decisionId: first.decisionId,
    });
    if (first.decisionId) (error as any).decisionId = first.decisionId;
    throw error;
  }

  return { consumeDecisions: allowed, aclDecisions: aclAllowed };
}
