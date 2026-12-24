/**
 * GAPC-P0-05：Grant 单一权威读取接口（B 线只读 helper）。
 *
 * 依据：
 *   - `.tasks/in-progress/AC-M3-CONTRACT/contract.md` §1.3（T3 每次受保护调用）、§2.2（新 epoch 如何传到
 *     Decision）、§4.1 B1/B3/B4/B6；
 *   - `.tasks/in-progress/GAP-C/cross-domain-architecture-remediation-v1.md` §2.1/§2.2/§4.2、GAPC-P0-05；
 *   - `docs/ops/p0-05-impl-plan-20261223.md`。
 *
 * 语义边界（本卡只读，不写 Grant）：
 *   - 唯一权威永远是 C 的 `market_grant` 行（`status`、`revocation_epoch`、期限、tenant、release、subject、
 *     allowed_capabilities、revision）。本模块只执行 `SELECT`，**不写** `market_grant`，不改 C
 *     `market/grant.ts` 的写入语义；Assignment 的创建快照/观察投影（`grant_epoch_at_create` /
 *     `observed_grant_epoch`）永远不是授权依据。
 *   - `effectiveStatus` / `active` 按读取时刻 `now` 计算：`ACTIVE` 且过期即按 `EXPIRED` 处理，即使
 *     `status` 列仍写着 ACTIVE（GAP-C §4.1）。不依赖「有人调用 expire」。
 *   - 跨租户不泄露存在性：读取按 `(grant_id, tenant_id)` 过滤；另一租户的 grant 返回 `null`。
 *   - 本模块不进入 `market/grant.ts` 的导入链，避免与 `pdp.ts`（`release-authority-read.ts` 反向引用）
 *     形成循环；规范化规则与 C 的 `canonicalCapabilities`/`effectiveGrantStatus` 保持一致，由测试
 *     `gapc-p0-05-grant-authority.test.mjs` 做 parity 校验（防漂移）。
 */
import { digestContent } from './compiler.js';

export const GRANT_AUTHORITY_SCHEMA_VERSION = 'eaagp.grant-authority/v1';
export const GRANT_POLICY_CATALOG_SCHEMA_VERSION = 'eaagp.grant-policy-catalog/v1';

export type GrantStatus = 'DRAFT' | 'PENDING_APPROVAL' | 'ACTIVE' | 'REJECTED' | 'REVOKED' | 'EXPIRED' | 'SUPERSEDED';

export const GRANT_STATUSES: readonly GrantStatus[] = Object.freeze([
  'DRAFT', 'PENDING_APPROVAL', 'ACTIVE', 'REJECTED', 'REVOKED', 'EXPIRED', 'SUPERSEDED',
]);

/** 与 `market_grant` 行同形的只读数据库形状。 */
export type GrantAuthorityDb = {
  query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }>;
};

export type SkillCapability = { skillId: string; version: string; contentDigest: string | null };
export type ToolCapability = { toolId: string; version: string; schemaDigest: string | null; executionMode: string | null };
export type KnowledgeCapability = { knowledgeId: string; version: string; contentDigest: string | null };
export type ContextCapability = { contextRef: string; version: string };

/** 规范化五维能力（与 `market/grant.ts` `canonicalCapabilities` 同形；knowledge 为空时不输出该键）。 */
export type GrantAllowedCapabilities = {
  skills: SkillCapability[];
  tools: ToolCapability[];
  knowledge?: KnowledgeCapability[];
  contexts: ContextCapability[];
  dataScopes: string[];
};

/** `ref@version` 形式投影（与 DELIV `UsageGrantSnapshot` / QMS `grantedTools` 同形）。 */
export type GrantCapabilityRefs = {
  skills: string[];
  tools: string[];
  knowledge: string[];
  contexts: string[];
  dataScopes: string[];
};

/**
 * Grant 权威快照（Grant read snapshot / grantSnapshot）。
 *
 * 字段对齐 P0-06（AC-M3 契约 §1.1 / §3.1）：`grant_id`、`status`、`revocation_epoch`、`release_id`、
 * `release_content_digest`、`tenant_id`、`subject_type`、`subject_id`/`subject_digest`、
 * `allowed_capabilities`、`revision`、期限。snake_case → camelCase 映射见
 * `docs/contracts/gapc-p0-05-decision-grant-authority.md` §3。
 * `digest` 只覆盖 Grant 行事实（不含 `effectiveStatus`/`active` 等随时间变化的派生字段）。
 */
export interface GrantAuthoritySnapshot {
  schemaVersion: typeof GRANT_AUTHORITY_SCHEMA_VERSION;
  grantId: string;
  tenantId: string;
  /** `market_grant.status` 原始列值。 */
  status: GrantStatus;
  /** 按读取时刻 `now` 应用期限后的有效状态（ACTIVE 且过期 → EXPIRED）。 */
  effectiveStatus: GrantStatus;
  /** 读取时刻是否「有效 ACTIVE」：status=ACTIVE 且未撤销、未过期、已生效。 */
  active: boolean;
  revokedAt: string | null;
  revocationEpoch: number;
  revision: number;
  releaseId: string;
  releaseContentDigest: string;
  subjectType: string;
  subject: {
    type: string;
    orgPositionIds: string[];
    digest: string;
  };
  subjectDigest: string;
  allowedCapabilities: GrantAllowedCapabilities;
  capabilityRefs: GrantCapabilityRefs;
  capabilityDigest: string;
  effectiveAt: string | null;
  expiresAt: string | null;
  expired: boolean;
  revokedBy: string | null;
  revokeReason: string | null;
  /** Grant 行事实的规范摘要（内容寻址；不含派生时间字段）。 */
  digest: string;
}

export interface GrantReadInput {
  grantId: string;
  tenantId: string;
  now?: Date;
}

/**
 * P0-06（`runtime_assignments` 快照列 / `authorization_snapshot.grantSnapshot`）→ 本快照字段的
 * snake_case/camelCase 对齐表（AC-M3 契约 §1.1 / §3.1）。`subject_id` 是 Assignment 维度：
 * 每个岗位一行，取 `subject.orgPositionIds[]` 中经服务器主体快照核验的单个 `position_id`；
 * 本快照保存 Grant 的完整岗位集合与 `subjectDigest`，不把 `subject_id` 收成摘要。
 */
export const P06_GRANT_SNAPSHOT_FIELD_MAP = Object.freeze({
  grant_id: 'grantId',
  grant_revision_at_create: 'revision',
  grant_epoch_at_create: 'revocationEpoch',
  release_id: 'releaseId',
  release_content_digest: 'releaseContentDigest',
  tenant_id: 'tenantId',
  subject_type: 'subjectType',
  subject_id: 'subject.orgPositionIds[]',
  subject_digest: 'subjectDigest',
  allowed_capabilities: 'allowedCapabilities',
  capability_digest: 'capabilityDigest',
  status: 'status',
  effective_status: 'effectiveStatus',
  revocation_epoch: 'revocationEpoch',
  revision: 'revision',
  effective_at: 'effectiveAt',
  expires_at: 'expiresAt',
  observed_grant_status: 'effectiveStatus',
  observed_grant_epoch: 'revocationEpoch',
} as const);

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const isObj = (value: unknown): value is Record<string, any> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
const EXECUTION_MODES = ['GATEWAY', 'LOCAL', 'CONNECTOR'] as const;

function digestOrNull(value: unknown): string | null {
  return typeof value === 'string' && DIGEST_RE.test(value) ? value : null;
}

function toIso(value: unknown): string | null {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function ms(value: unknown): number {
  if (value == null) return Number.NaN;
  const date = value instanceof Date ? value : new Date(String(value));
  return date.getTime();
}

function parseRef(value: string): { ref: string; version: string } | null {
  const at = value.lastIndexOf('@');
  if (at <= 0 || at === value.length - 1) return null;
  return { ref: value.slice(0, at).trim(), version: value.slice(at + 1).trim() };
}

function parseKnowledgeItem(item: unknown): KnowledgeCapability | null {
  if (isObj(item)) {
    const knowledgeId = isNonEmptyString(item.knowledgeId) ? item.knowledgeId.trim()
      : isNonEmptyString(item.assetId) ? item.assetId.trim()
        : isNonEmptyString(item.ref) ? item.ref.trim() : '';
    const version = isNonEmptyString(item.version) ? item.version.trim() : '';
    if (!knowledgeId || !version) return null;
    return { knowledgeId, version, contentDigest: digestOrNull(item.contentDigest ?? item.digest) };
  }
  if (typeof item === 'string') {
    const parsed = parseRef(item);
    if (!parsed) return null;
    return { knowledgeId: parsed.ref, version: parsed.version, contentDigest: null };
  }
  return null;
}

const sortBy = <T>(items: T[], key: (item: T) => string): T[] =>
  [...items].sort((a, b) => key(a).localeCompare(key(b), 'en'));

function canonicalKnowledgeCapabilities(input: readonly unknown[]): KnowledgeCapability[] {
  const byRef = new Map<string, KnowledgeCapability>();
  for (const item of input) {
    const parsed = parseKnowledgeItem(item);
    if (!parsed) continue;
    byRef.set(`${parsed.knowledgeId}@${parsed.version}`, parsed);
  }
  return [...byRef.entries()].sort((a, b) => a[0].localeCompare(b[0], 'en')).map(([, value]) => value);
}

/**
 * 规范化 Grant 的 `allowed_capabilities`（与 `market/grant.ts` `canonicalCapabilities` 同口径）。
 * 非法项丢弃（fail-closed）：坏数据不能让 Decision/快照多出未声明能力。
 */
export function normalizeGrantCapabilities(raw: unknown): GrantAllowedCapabilities {
  const source = isObj(raw) ? raw : {};
  const skills: SkillCapability[] = [];
  for (const item of asArray(source.skills)) {
    if (isObj(item) && isNonEmptyString(item.skillId) && isNonEmptyString(item.version)) {
      skills.push({ skillId: item.skillId.trim(), version: item.version.trim(), contentDigest: digestOrNull(item.contentDigest) });
    } else if (isNonEmptyString(item)) {
      const parsed = parseRef(item);
      if (parsed) skills.push({ skillId: parsed.ref, version: parsed.version, contentDigest: null });
    }
  }
  const tools: ToolCapability[] = [];
  for (const item of asArray(source.tools)) {
    if (isObj(item) && isNonEmptyString(item.toolId) && isNonEmptyString(item.version)) {
      const mode = isNonEmptyString(item.executionMode) && (EXECUTION_MODES as readonly string[]).includes(item.executionMode)
        ? item.executionMode
        : null;
      tools.push({ toolId: item.toolId.trim(), version: item.version.trim(), schemaDigest: digestOrNull(item.schemaDigest), executionMode: mode });
    } else if (isNonEmptyString(item)) {
      const parsed = parseRef(item);
      if (parsed) tools.push({ toolId: parsed.ref, version: parsed.version, schemaDigest: null, executionMode: null });
    }
  }
  const knowledge = canonicalKnowledgeCapabilities(asArray(source.knowledge));
  const contexts: ContextCapability[] = [];
  for (const item of asArray(source.contexts)) {
    if (isObj(item) && isNonEmptyString(item.contextRef) && isNonEmptyString(item.version)) {
      contexts.push({ contextRef: item.contextRef.trim(), version: item.version.trim() });
    } else if (isNonEmptyString(item)) {
      const parsed = parseRef(item);
      if (parsed) contexts.push({ contextRef: parsed.ref, version: parsed.version });
    }
  }
  const dataScopes = asArray(source.dataScopes)
    .filter(isNonEmptyString)
    .map((item) => item.trim());
  const uniqueBy = <T>(items: T[], key: (item: T) => string): T[] => {
    const map = new Map<string, T>();
    for (const item of items) map.set(key(item), item);
    return sortBy([...map.values()], key);
  };
  const base: GrantAllowedCapabilities = {
    skills: uniqueBy(skills, (item) => `${item.skillId}@${item.version}`),
    tools: uniqueBy(tools, (item) => `${item.toolId}@${item.version}`),
    contexts: uniqueBy(contexts, (item) => `${item.contextRef}@${item.version}`),
    dataScopes: [...new Set(dataScopes)].sort((a, b) => a.localeCompare(b, 'en')),
  };
  if (!knowledge.length) return base;
  return { skills: base.skills, tools: base.tools, knowledge, contexts: base.contexts, dataScopes: base.dataScopes };
}

export function grantCapabilityRefsOf(capabilities: GrantAllowedCapabilities): GrantCapabilityRefs {
  return {
    skills: capabilities.skills.map((item) => `${item.skillId}@${item.version}`),
    tools: capabilities.tools.map((item) => `${item.toolId}@${item.version}`),
    knowledge: (capabilities.knowledge ?? []).map((item) => `${item.knowledgeId}@${item.version}`),
    contexts: capabilities.contexts.map((item) => `${item.contextRef}@${item.version}`),
    dataScopes: [...capabilities.dataScopes],
  };
}

/** 只读投影的规范摘要（覆盖 Grant 行事实；排除 `effectiveStatus`/`active`/`expired` 等读取时刻派生值）。 */
export function grantAuthoritySnapshotDigest(snapshot: Omit<GrantAuthoritySnapshot, 'digest'>): string {
  return digestContent({
    schemaVersion: snapshot.schemaVersion,
    grantId: snapshot.grantId,
    tenantId: snapshot.tenantId,
    status: snapshot.status,
    revocationEpoch: snapshot.revocationEpoch,
    revision: snapshot.revision,
    releaseId: snapshot.releaseId,
    releaseContentDigest: snapshot.releaseContentDigest,
    subjectType: snapshot.subjectType,
    subject: snapshot.subject,
    subjectDigest: snapshot.subjectDigest,
    allowedCapabilities: snapshot.allowedCapabilities,
    capabilityDigest: snapshot.capabilityDigest,
    effectiveAt: snapshot.effectiveAt,
    expiresAt: snapshot.expiresAt,
    revokedAt: snapshot.revokedAt,
    revokedBy: snapshot.revokedBy,
    revokeReason: snapshot.revokeReason,
  });
}

/**
 * 读取权威 Grant 行（只读；按 `grant_id` + `tenant_id` 隔离）。
 * 返回 `null` 表示该租户下不存在该 Grant（跨租户同样返回 null，不泄露另一租户存在性）。
 * 数据库错误向上抛出：调用方必须 fail-closed（PDP 不可达 → 不执行）。
 */
export async function readAuthoritativeGrant(
  db: GrantAuthorityDb,
  input: GrantReadInput,
): Promise<GrantAuthoritySnapshot | null> {
  const grantId = isNonEmptyString(input?.grantId) ? input.grantId.trim() : '';
  const tenantId = isNonEmptyString(input?.tenantId) ? input.tenantId.trim() : '';
  if (!grantId || !tenantId) return null;
  const now = input.now instanceof Date && !Number.isNaN(input.now.getTime()) ? input.now : new Date();
  const { rows } = await db.query('SELECT * FROM market_grant WHERE grant_id=$1 AND tenant_id=$2', [grantId, tenantId]);
  const row = rows?.[0];
  if (!row) return null;
  return projectAuthoritativeGrant(row, now);
}

/** 行 → 快照（导出供测试/工具复算；不发起 IO）。 */
export function projectAuthoritativeGrant(row: any, now: Date = new Date()): GrantAuthoritySnapshot {
  const status = (isNonEmptyString(row?.status) && (GRANT_STATUSES as readonly string[]).includes(row.status)
    ? row.status
    : String(row?.status ?? 'DRAFT')) as GrantStatus;
  const effectiveAt = toIso(row?.effective_at);
  const expiresAt = toIso(row?.expires_at);
  const revokedAt = toIso(row?.revoked_at);
  const nowMs = now.getTime();
  const effectiveAtMs = ms(row?.effective_at);
  const expiresAtMs = ms(row?.expires_at);
  const expired = status === 'EXPIRED'
    || (status === 'ACTIVE' && (Number.isNaN(expiresAtMs) ? false : expiresAtMs <= nowMs));
  const effectiveStatus: GrantStatus = status === 'ACTIVE' && expired ? 'EXPIRED' : status;
  const notYetEffective = status === 'ACTIVE' && (effectiveAt === null || Number.isNaN(effectiveAtMs) || nowMs < effectiveAtMs);
  const active = status === 'ACTIVE'
    && !expired
    && !notYetEffective
    && revokedAt === null;
  const capabilities = normalizeGrantCapabilities(row?.allowed_capabilities);
  const subject = isObj(row?.subject_json) ? row.subject_json : {};
  const orgPositionIds = asArray(subject.orgPositionIds).filter(isNonEmptyString).map((value) => value.trim());
  const snapshotBase: Omit<GrantAuthoritySnapshot, 'digest'> = {
    schemaVersion: GRANT_AUTHORITY_SCHEMA_VERSION,
    grantId: String(row?.grant_id ?? ''),
    tenantId: String(row?.tenant_id ?? ''),
    status,
    effectiveStatus,
    active,
    revokedAt,
    revocationEpoch: Number.isInteger(Number(row?.revocation_epoch)) ? Number(row.revocation_epoch) : 0,
    revision: Number.isInteger(Number(row?.revision)) ? Number(row.revision) : 1,
    releaseId: String(row?.release_id ?? ''),
    releaseContentDigest: String(row?.release_content_digest ?? ''),
    subjectType: String(row?.subject_type ?? 'ORG_POSITION'),
    subject: {
      type: String(row?.subject_type ?? 'ORG_POSITION'),
      orgPositionIds,
      digest: String(row?.subject_digest ?? ''),
    },
    subjectDigest: String(row?.subject_digest ?? ''),
    allowedCapabilities: capabilities,
    capabilityRefs: grantCapabilityRefsOf(capabilities),
    capabilityDigest: String(row?.capability_digest ?? ''),
    effectiveAt,
    expiresAt,
    expired,
    revokedBy: isNonEmptyString(row?.revoked_by) ? row.revoked_by.trim() : null,
    revokeReason: isNonEmptyString(row?.revoke_reason) ? row.revoke_reason.trim() : null,
  };
  return { ...snapshotBase, digest: grantAuthoritySnapshotDigest(snapshotBase) };
}

/* ==================== Grant 判定策略（供 PDP / P0-07 引用） ==================== */

export type GrantDenialReason =
  | 'GRANT_REVOKED'
  | 'GRANT_EXPIRED'
  | 'GRANT_NOT_ACTIVE'
  | 'GRANT_SUBJECT_MISMATCH'
  | 'GRANT_NOT_FOUND'
  | 'GRANT_TENANT_REQUIRED';

export const GRANT_DENY_POLICY_IDS = Object.freeze({
  GRANT_REVOKED: 'pol.grant.revoked.stop',
  GRANT_EXPIRED: 'pol.grant.expired.stop',
  GRANT_NOT_ACTIVE: 'pol.grant.not_active.stop',
  GRANT_SUBJECT_MISMATCH: 'pol.grant.subject_mismatch.deny',
  GRANT_NOT_FOUND: 'pol.grant.not_found.deny',
  GRANT_TENANT_REQUIRED: 'pol.grant.tenant_required.deny',
} as const);

/**
 * B 线 Grant 授权门策略目录（只读引用）。
 *
 * `policyId` 是 Decision 证据里 `environment.policyId` 与 `authorization_decisions.id`
 * 之外可供 P0-07 消费方引用的稳定标识。`consumerGuidance` 只声明建议语义，实际终止/释放/收尾由
 * P0-07 的消费方按 Decision 执行；P0-05 不写 session/lease/task_run。
 */
export interface GrantDenyPolicyDescriptor {
  policyId: string;
  reasonCode: GrantDenialReason;
  effect: 'DENY';
  consumerGuidance: 'STOP_SESSION_AND_REVOKE_LEASE' | 'DENY_ONLY';
  description: string;
}

export const GRANT_DENY_POLICY_CATALOG: readonly GrantDenyPolicyDescriptor[] = Object.freeze([
  Object.freeze({
    policyId: GRANT_DENY_POLICY_IDS.GRANT_REVOKED,
    reasonCode: 'GRANT_REVOKED',
    effect: 'DENY',
    consumerGuidance: 'STOP_SESSION_AND_REVOKE_LEASE',
    description: '权威 Grant 行 status=REVOKED（或 revoked_at 非空）时的撤权拒绝；消费方按 Decision 终止会话/释放租约。',
  }),
  Object.freeze({
    policyId: GRANT_DENY_POLICY_IDS.GRANT_EXPIRED,
    reasonCode: 'GRANT_EXPIRED',
    effect: 'DENY',
    consumerGuidance: 'STOP_SESSION_AND_REVOKE_LEASE',
    description: 'Grant 已过 expires_at（含 status 仍为 ACTIVE 但按期限已过期）。',
  }),
  Object.freeze({
    policyId: GRANT_DENY_POLICY_IDS.GRANT_NOT_ACTIVE,
    reasonCode: 'GRANT_NOT_ACTIVE',
    effect: 'DENY',
    consumerGuidance: 'STOP_SESSION_AND_REVOKE_LEASE',
    description: 'Grant 非有效 ACTIVE（DRAFT/PENDING_APPROVAL/REJECTED/SUPERSEDED，或尚未到 effective_at）。',
  }),
  Object.freeze({
    policyId: GRANT_DENY_POLICY_IDS.GRANT_SUBJECT_MISMATCH,
    reasonCode: 'GRANT_SUBJECT_MISMATCH',
    effect: 'DENY',
    consumerGuidance: 'DENY_ONLY',
    description: 'Grant 主体（ORG_POSITION 岗位集合）不包含调用者/会话主体岗位：仅拒绝本次调用，不终止 Grant 持有者会话。',
  }),
  Object.freeze({
    policyId: GRANT_DENY_POLICY_IDS.GRANT_NOT_FOUND,
    reasonCode: 'GRANT_NOT_FOUND',
    effect: 'DENY',
    consumerGuidance: 'DENY_ONLY',
    description: '调用者租户下不存在该 grant_id（跨租户同样按不存在处理，不泄露另一租户对象）。',
  }),
  Object.freeze({
    policyId: GRANT_DENY_POLICY_IDS.GRANT_TENANT_REQUIRED,
    reasonCode: 'GRANT_TENANT_REQUIRED',
    effect: 'DENY',
    consumerGuidance: 'DENY_ONLY',
    description: '调用者租户无法从服务端身份确定，不能安全读取 Grant（fail-closed）。',
  }),
]);

export function grantDenyPolicyOf(reasonCode: string | null | undefined): GrantDenyPolicyDescriptor | null {
  const normalized = String(reasonCode ?? '').trim();
  return GRANT_DENY_POLICY_CATALOG.find((entry) => entry.reasonCode === normalized) ?? null;
}

export function grantDenyPolicyIdOf(reasonCode: string | null | undefined): string | null {
  return grantDenyPolicyOf(reasonCode)?.policyId ?? null;
}

export interface GrantAuthorityEvaluation {
  valid: boolean;
  /** valid=true 时固定为 `GRANT_ACTIVE`；invalid 时是判定原因。 */
  reasonCode: 'GRANT_ACTIVE' | GrantDenialReason;
  policyId: string | null;
  detail: string;
}

/**
 * 以权威 Grant 快照 + 调用时刻判定本次受保护调用是否仍被 Grant 授权。
 * fail-closed：无法确定租户、已撤销/过期/非 ACTIVE/尚未生效均判无效。
 */
export function evaluateGrantAuthority(
  snapshot: GrantAuthoritySnapshot | null,
  options: {
    expectedTenantId?: string | null;
    now?: Date;
    /**
     * item 179：调用者/会话主体岗位集合（来自服务端已验证的 SessionManifest principal /
     * runtime identity 会话；不接受请求体自报）。提供时（含空数组）必须非空且 Grant 的全部
     * ORG_POSITION 岗位均在其中；缺失/不一致 → GRANT_SUBJECT_MISMATCH / DENY_ONLY。
     * 未提供时保持既有 P0-05 调用方（assignment/dispatch/fleet 等仅做 Grant 有效性判定）行为。
     */
    callerOrgPositionIds?: readonly string[] | null;
  } = {},
): GrantAuthorityEvaluation {
  const expectedTenantId = isNonEmptyString(options.expectedTenantId) ? options.expectedTenantId.trim() : null;
  const now = options.now instanceof Date && !Number.isNaN(options.now.getTime()) ? options.now : new Date();
  if (!expectedTenantId) {
    return {
      valid: false,
      reasonCode: 'GRANT_TENANT_REQUIRED',
      policyId: GRANT_DENY_POLICY_IDS.GRANT_TENANT_REQUIRED,
      detail: 'caller tenant is required to read the authoritative grant',
    };
  }
  if (!snapshot) {
    return {
      valid: false,
      reasonCode: 'GRANT_NOT_FOUND',
      policyId: GRANT_DENY_POLICY_IDS.GRANT_NOT_FOUND,
      detail: 'no authoritative grant row exists for this tenant/grant',
    };
  }
  // 跨租户不泄露存在性：按不存在处理（读取本身也按 tenant 过滤）。
  if (snapshot.tenantId !== expectedTenantId) {
    return {
      valid: false,
      reasonCode: 'GRANT_NOT_FOUND',
      policyId: GRANT_DENY_POLICY_IDS.GRANT_NOT_FOUND,
      detail: 'grant does not belong to the caller tenant',
    };
  }
  if (snapshot.status === 'REVOKED' || snapshot.revokedAt !== null) {
    return {
      valid: false,
      reasonCode: 'GRANT_REVOKED',
      policyId: GRANT_DENY_POLICY_IDS.GRANT_REVOKED,
      detail: `grant status ${snapshot.status}${snapshot.revokedAt ? ` (revokedAt=${snapshot.revokedAt})` : ''}`,
    };
  }
  if (snapshot.status === 'EXPIRED' || snapshot.expired) {
    return {
      valid: false,
      reasonCode: 'GRANT_EXPIRED',
      policyId: GRANT_DENY_POLICY_IDS.GRANT_EXPIRED,
      detail: `grant expired (expiresAt=${snapshot.expiresAt ?? 'null'})`,
    };
  }
  if (snapshot.status !== 'ACTIVE') {
    return {
      valid: false,
      reasonCode: 'GRANT_NOT_ACTIVE',
      policyId: GRANT_DENY_POLICY_IDS.GRANT_NOT_ACTIVE,
      detail: `grant status ${snapshot.status} is not ACTIVE`,
    };
  }
  const effectiveAtMs = snapshot.effectiveAt === null ? Number.NaN : new Date(snapshot.effectiveAt).getTime();
  if (Number.isNaN(effectiveAtMs) || now.getTime() < effectiveAtMs) {
    return {
      valid: false,
      reasonCode: 'GRANT_NOT_ACTIVE',
      policyId: GRANT_DENY_POLICY_IDS.GRANT_NOT_ACTIVE,
      detail: `grant is not yet effective (effectiveAt=${snapshot.effectiveAt ?? 'null'})`,
    };
  }
  // item 179：Grant 主体核对。撤权/过期/非 ACTIVE 的 STOP 判定保持优先；仅在 Grant 有效时
  // 做主体核对，避免把“已撤权”误报成 DENY_ONLY 而漏掉终止会话/释放租约。
  if (options.callerOrgPositionIds !== undefined) {
    const callerPositions = Array.isArray(options.callerOrgPositionIds)
      ? [...new Set(options.callerOrgPositionIds.filter(isNonEmptyString).map((value) => value.trim()))]
      : [];
    const grantPositions = [...new Set((snapshot.subject?.orgPositionIds ?? [])
      .filter(isNonEmptyString).map((value) => value.trim()))];
    const subjectType = String(snapshot.subjectType ?? '').trim();
    const subjectDigest = String(snapshot.subjectDigest ?? '').trim();
    const mismatch = subjectType !== 'ORG_POSITION'
      || !subjectDigest
      || grantPositions.length === 0
      || callerPositions.length === 0
      || grantPositions.some((position) => !callerPositions.includes(position));
    if (mismatch) {
      return {
        valid: false,
        reasonCode: 'GRANT_SUBJECT_MISMATCH',
        policyId: GRANT_DENY_POLICY_IDS.GRANT_SUBJECT_MISMATCH,
        detail: `grant subject (${subjectType || 'unknown'}; ${grantPositions.length} position(s)) is not bound by the caller/caller-session positions (${callerPositions.length})`,
      };
    }
  }
  return { valid: true, reasonCode: 'GRANT_ACTIVE', policyId: null, detail: 'grant is active and within its validity window' };
}

/* ==================== Decision 证据查询（environment 路径） ==================== */

/**
 * Decision 证据中 Grant 字段的固定 environment 路径（详见契约 §2）。
 * 不新增列、不新增迁移（v81/v82 留给 P0-06）；检索使用既有
 * `idx_authorization_decisions_tenant (tenant_id, decided_at)` 与
 * `idx_authz_decisions_env_session ((environment->>'sessionId'))` 收窄后再按 environment 过滤。
 */
export const DECISION_GRANT_EVIDENCE_PATH = Object.freeze({
  grantId: "environment->>'grantId'",
  revocationEpoch: "NULLIF(environment->>'revocationEpoch','')::int",
  grantStatus: "environment->>'grantStatus'",
  grantRevision: "NULLIF(environment->>'grantRevision','')::int",
  policyId: "environment->>'policyId'",
  sessionId: "environment->>'sessionId'",
} as const);

export interface GrantDecisionEvidenceRow {
  id: string;
  subject: string | null;
  resource: string | null;
  action: string | null;
  decision: string;
  reason: string | null;
  decided_at: string | Date;
  tenant_id: string | null;
  subject_kind: string | null;
  request_id: string | null;
  policy_version: string | null;
  policy_digest: string | null;
  grant_id: string | null;
  revocation_epoch: number | null;
  grant_status: string | null;
  grant_revision: number | null;
  policy_id: string | null;
  pdp_decision_id: string | null;
  environment: Record<string, unknown> | null;
}

export interface QueryGrantDecisionEvidenceInput {
  tenantId: string;
  grantId: string;
  /** 可选：只看某个 epoch（撤权前后对照时分别查）。 */
  revocationEpoch?: number | null;
  /** 可选：起始时间（建议传入以走 `(tenant_id, decided_at)` 索引）。 */
  since?: Date | string | null;
  limit?: number;
}

/**
 * 按 `environment->>'grantId'` + `environment->>'revocationEpoch'` 查询/审计 Decision 证据（只读）。
 * 返回行自带 `grant_id`/`revocation_epoch`/`grant_status`/`policy_id`/`pdp_decision_id` 投影。
 */
export async function queryGrantDecisionEvidence(
  db: GrantAuthorityDb,
  input: QueryGrantDecisionEvidenceInput,
): Promise<GrantDecisionEvidenceRow[]> {
  const tenantId = isNonEmptyString(input?.tenantId) ? input.tenantId.trim() : '';
  const grantId = isNonEmptyString(input?.grantId) ? input.grantId.trim() : '';
  if (!tenantId || !grantId) return [];
  const args: unknown[] = [tenantId, grantId];
  let sql = `SELECT id, subject, resource, action, decision, reason, decided_at, tenant_id, subject_kind,
                    request_id, policy_version, policy_digest,
                    environment->>'grantId' AS grant_id,
                    NULLIF(environment->>'revocationEpoch','')::int AS revocation_epoch,
                    environment->>'grantStatus' AS grant_status,
                    NULLIF(environment->>'grantRevision','')::int AS grant_revision,
                    environment->>'policyId' AS policy_id,
                    environment->>'pdpDecisionId' AS pdp_decision_id,
                    environment
               FROM authorization_decisions
              WHERE tenant_id = $1
                AND environment->>'grantId' = $2`;
  if (Number.isInteger(input.revocationEpoch)) {
    // 以文本比较避免对非目标行做 ::int 转换；写入方保证该字段为整数。
    args.push(String(input.revocationEpoch));
    sql += ` AND environment->>'revocationEpoch' = $${args.length}`;
  }
  if (input.since != null) {
    const since = input.since instanceof Date ? input.since : new Date(String(input.since));
    if (!Number.isNaN(since.getTime())) {
      args.push(since.toISOString());
      sql += ` AND decided_at >= $${args.length}::timestamptz`;
    }
  }
  const rawLimit = Number(input.limit);
  const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 500) : 100;
  args.push(limit);
  sql += ` ORDER BY decided_at DESC, id DESC LIMIT $${args.length}`;
  const { rows } = await db.query(sql, args);
  return rows as GrantDecisionEvidenceRow[];
}

export { GRANT_POLICY_CATALOG_SCHEMA_VERSION as GRANT_AUTHORITY_POLICY_CATALOG_SCHEMA_VERSION };
