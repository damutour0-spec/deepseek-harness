/**
 * T4-MKT S2 + TC-P1-IMPL-MKT-01：UsageGrant（Session 使用权）权威存储与领域服务。
 *
 * 依据：
 *   - .tasks/review/EAAGP-004-v2/architect/usage-grant-contract.md（§2 不变量、§3 数据模型、§4 状态机、§5 审批、§6 API、§8 撤销）
 *   - .tasks/review/EAAGP-004-v2/architect/contract-rework/sec-approval-api-contract.md（§5.3 同事务创建审批、§10 决策后不得直接 ACTIVE、勘误 E-1/E-3/E-5/E-6/E-12-3）
 *   - .tasks/review/EAAGP-004-v2/deliv/impl-review-2026-11-16.md（DELIV S3.1 需要 Grant 权威快照，不得信任请求体）
 *
 * 本切片落地（S2）：
 *   - 主体 = 组织岗位（读 market_org_position_projection 只读投影，ACTIVE 才可用；GR-INV-01）；
 *   - 固定版本：listing/revisionDigest + rolePackage/release/digests 全部来自 ListingRevision 服务端值（GR-INV-03）；
 *   - 能力只减不增：四维能力必须是 revision capabilityManifest 的精确子集，空 = 无能力（GR-INV-02）；
 *   - 审批绑定 payloadHash：MKT 用 SEC 导出的 approvalPayloadHash 生成 proposal hash，提交时与 SEC 同事务创建审批（GR-INV-04）；
 *   - 撤销只写 C 授权状态（GAPC-P0-07 C 侧）：ACTIVE → REVOKED、revocationEpoch+1、审计 + outbox
 *     `market.grant.revoked.v1`；不再级联写 `market_session`/`market_lease`/`task_run`，会话/Lease 由 B
 *     消费新的 DENY Decision 后经既有路径终止（GR-INV-06 / AC-M3 §2.1/§2.2）；
 *   - 审批通过后不直接 ACTIVE：只有本模块校验收据事实（审批 APPROVED + payloadHash 重算一致 + 岗位仍有效）后才 CAS 置 ACTIVE（契约 §10）。
 *
 * P1-3c（2026-11-27，Human 授权 B2）：能力模型扩为**五维**，追加 `knowledge`（契约
 *   `docs/contracts/phase2-p1-manifest-knowledge-context.md` §2.2 / `phase2-p1-mkt-sec-run.md` §2.4）：
 *   - 元素 `{knowledgeId, version, contentDigest}`，与 `tools` 同构；只接受精确 `id@version`；
 *   - `canonicalCapabilities` 仅在 knowledge 非空时输出该键 → 历史 Grant 的 `capabilityDigest` 逐字节不变；
 *   - `grantSnapshotForSession` 投影第五维（DELIV 的 `buildSessionManifest` 早已消费）；
 *   - 接线契约与回滚见 `docs/contracts/phase2-p1-grant-knowledge-wiring.md`。
 *
 * 不在本切片（NOT RUN，已在交付报告登记）：
 *   - `approval.decided.v1` / `approval.invalidated.v1` 事件消费者：本模块提供 activateGrant 同步入口作为过渡；
 *   - SUPERSEDED 自动取代、到期扫描器、批量撤权（SEC bulk ADR 仍 PROPOSED_NOT_REGISTERED）；
 *   - 组织岗位投影同步作业（OQ-28）、会话终止（DELIV/RUN）、G-07/G-08/G-09。
 *
 * 边界：只写 market_grant / market_subscription（C 自有授权投影）/ market_org_position_projection /
 *   outbox_events / authz_log；不写 market_session / market_lease / task_run / task_run_lease_binding；
 *   SEC 的 approvals 表只读（contract-rework E-8；test/sec-approvals-boundary.test.mjs 机读校验写语句）。
 */
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { digestContent } from '../compiler.js';
import { enqueueOutbox } from '../outbox.js';
import { readAuthoritativeAssetRelease } from '../release-authority-read.js';
import {
  rolePackageManifestIsAuthorityPinned,
  rereadPinnedRolePackageAuthority,
} from '../role-package-authority.js';
import { approvalPayloadHash, createApproval, type ApprovalCallerContext } from '../sec-approvals.js';
import { samePrincipal } from '../sec-resource-revocation.js';
import { revisionIsAuthorityReconciledSource } from './listing.js';

export type GrantDb = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

/** 与 DELIV `UsageGrantSnapshot`（governance/src/delivery/session-manifest.ts）结构兼容的投影。 */
export type GrantSessionSnapshot = {
  grantId: string;
  tenantId: string;
  status: string;
  subject: { type: 'ORG_POSITION'; orgPositionIds: string[] };
  releaseId: string;
  releaseContentDigest: string;
  /** P1-5：`knowledge` 只在该 Grant 声明了第五维能力时出现（历史 Grant 形状不变）。 */
  allowedCapabilities: { skills: string[]; tools: string[]; knowledge?: string[]; contexts: string[]; dataScopes: string[] };
  expiresAt: string | null;
  revision: number;
  capabilityDigest: string;
  revocationEpoch: number;
};

export type GrantStatus = 'DRAFT' | 'PENDING_APPROVAL' | 'ACTIVE' | 'REJECTED' | 'REVOKED' | 'EXPIRED' | 'SUPERSEDED';

export const GRANT_STATUSES: readonly GrantStatus[] = Object.freeze([
  'DRAFT', 'PENDING_APPROVAL', 'ACTIVE', 'REJECTED', 'REVOKED', 'EXPIRED', 'SUPERSEDED',
]);

export const GRANT_KIND = 'market-agent-grant' as const;
export const GRANT_SUBJECT_TYPE = 'USAGE_GRANT' as const;
export const GRANT_PROPOSAL_SCHEMA = 'eaagp.grant-proposal/v1' as const;

export type GrantFailure = { status: number; code: string; message: string; details?: unknown };
export const isGrantFailure = (value: unknown): value is GrantFailure =>
  Boolean(value && typeof value === 'object' && 'code' in (value as object) && 'status' in (value as object));
export const grantFail = (status: number, code: string, message: string, details?: unknown): GrantFailure =>
  ({ status, code, message, details });

/**
 * 回滚开关 market.grant.enabled（env MARKET_GRANT_ENABLED）。
 *
 * G-F1（2026-12-02）：**默认关闭（fail-closed）**。只有显式 `true` / `1` / `on` / `yes` 才开启写 API；
 * 未设置、空串、空白或任何其它值一律视为关闭。四眼验收暴露：关窗后 env UNSET 时旧实现返回 true，
 * 使 `POST /api/v1/market/agent-grants` 越过 gate（G-F1，见 `docs/ops/g-f1-grant-gate-default-failclosed.md`）。
 *
 * 旧行为兼容说明：2026-12-02 之前「未设置 = 开启」；升级后「未设置/空值 = 关闭」。
 * 需要写 Grant 的环境（受控窗口等）必须**显式**配置 `MARKET_GRANT_ENABLED=true`，否则写 API 返回
 * `403 FEATURE_DISABLED`。显式 true/false 语义保持不变：`true|1|on|yes` 开启，
 * `false|0|off|no` 或任意无法识别的值关闭；别名 `market.grant.enabled` 同口径。
 * 本开关只影响写 API；GET 读路径（列表/详情）不受影响，Listing gate（`MARKET_LISTING_ENABLED`）行为不变。
 */
export function isMarketGrantEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.MARKET_GRANT_ENABLED ?? env['market.grant.enabled'] ?? '').trim().toLowerCase();
  return raw === 'true' || raw === '1' || raw === 'on' || raw === 'yes';
}

// ============================ 能力模型（五维、只减不增；knowledge 为 P1-5 第五维） ============================

export type SkillCapability = { skillId: string; version: string; contentDigest: string | null };
export type ToolCapability = { toolId: string; version: string; schemaDigest: string | null; executionMode: string | null };
/** P1-5 / 契约 §2.2 / MKT §2.4：knowledge 能力与 `tools` 同构，`contentDigest` 可空。 */
export type KnowledgeCapability = { knowledgeId: string; version: string; contentDigest: string | null };
export type ContextCapability = { contextRef: string; version: string };
export type AllowedCapabilities = {
  skills: SkillCapability[];
  tools: ToolCapability[];
  /**
   * P1-5 第五维：**仅在非空时输出**。历史 P0 四维 Grant 的 canonical 形状与 `capabilityDigest`
   * 必须逐字节不变（契约 MF-14 兼容锁定），因此这里不能把它默认成 `[]`。
   */
  knowledge?: KnowledgeCapability[];
  contexts: ContextCapability[];
  dataScopes: string[];
};

export const CAPABILITY_DIMENSIONS = ['skills', 'tools', 'knowledge', 'contexts', 'dataScopes'] as const;
export const EXECUTION_MODES = ['GATEWAY', 'LOCAL', 'CONNECTOR'] as const;
const DIGEST_RE = /^sha256:[0-9a-f]{64}$/;

const isObj = (value: unknown): value is Record<string, any> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const toIso = (value: unknown): string | null => {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};
const ms = (value: unknown): number => {
  if (value == null) return Number.NaN;
  const date = value instanceof Date ? value : new Date(String(value));
  return date.getTime();
};

const sortBy = <T>(items: T[], key: (item: T) => string): T[] =>
  [...items].sort((a, b) => key(a).localeCompare(key(b), 'en'));

function digestOrNull(value: unknown): string | null {
  return typeof value === 'string' && DIGEST_RE.test(value) ? value : null;
}

/** P1-5：knowledge 元素解析（对象 `{knowledgeId|assetId|ref, version, contentDigest|digest}` 或 `id@version`）。 */
function parseKnowledgeItem(item: unknown): KnowledgeCapability | null {
  if (isObj(item)) {
    const knowledgeId = nonEmpty(item.knowledgeId) ? item.knowledgeId.trim()
      : nonEmpty(item.assetId) ? item.assetId.trim()
        : nonEmpty(item.ref) ? item.ref.trim() : '';
    const version = nonEmpty(item.version) ? item.version.trim() : '';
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

/** 集合语义：按 `knowledgeId@version` 去重 + 确定性排序（与 `canonicalCapabilities` 同口径）。 */
export function canonicalKnowledgeCapabilities(input: readonly unknown[]): KnowledgeCapability[] {
  const byRef = new Map<string, KnowledgeCapability>();
  for (const item of input) {
    const parsed = parseKnowledgeItem(item);
    if (!parsed) continue;
    byRef.set(`${parsed.knowledgeId}@${parsed.version}`, parsed);
  }
  return [...byRef.entries()]
    .sort((a, b) => a[0].localeCompare(b[0], 'en'))
    .map(([, value]) => value);
}

/** 规范化 knowledge 能力（fail-closed：非法项丢弃，坏数据不能让会话获得未声明能力）。 */
export function normalizeKnowledgeCapabilities(raw: unknown): KnowledgeCapability[] {
  return canonicalKnowledgeCapabilities(Array.isArray(raw) ? raw : []);
}

/** 把 revision 的 capabilityManifest（S1 存储的自由 JSONB）规范化成五维清单。无效项丢弃（fail-closed）。 */
export function normalizeCapabilityManifest(raw: unknown): AllowedCapabilities {
  const source = isObj(raw) ? raw : {};
  const skills: SkillCapability[] = [];
  for (const item of asArray(source.skills)) {
    if (isObj(item) && nonEmpty(item.skillId) && nonEmpty(item.version)) {
      skills.push({ skillId: item.skillId.trim(), version: item.version.trim(), contentDigest: digestOrNull(item.contentDigest) });
    } else if (nonEmpty(item)) {
      const parsed = parseRef(item);
      if (parsed) skills.push({ skillId: parsed.ref, version: parsed.version, contentDigest: null });
    }
  }
  const tools: ToolCapability[] = [];
  for (const item of asArray(source.tools)) {
    if (isObj(item) && nonEmpty(item.toolId) && nonEmpty(item.version)) {
      const mode = nonEmpty(item.executionMode) && (EXECUTION_MODES as readonly string[]).includes(item.executionMode)
        ? item.executionMode
        : null;
      tools.push({ toolId: item.toolId.trim(), version: item.version.trim(), schemaDigest: digestOrNull(item.schemaDigest), executionMode: mode });
    } else if (nonEmpty(item)) {
      const parsed = parseRef(item);
      if (parsed) tools.push({ toolId: parsed.ref, version: parsed.version, schemaDigest: null, executionMode: null });
    }
  }
  const knowledge = normalizeKnowledgeCapabilities(source.knowledge);
  const contexts: ContextCapability[] = [];
  for (const item of asArray(source.contexts)) {
    if (isObj(item) && nonEmpty(item.contextRef) && nonEmpty(item.version)) {
      contexts.push({ contextRef: item.contextRef.trim(), version: item.version.trim() });
    } else if (nonEmpty(item)) {
      const parsed = parseRef(item);
      if (parsed) contexts.push({ contextRef: parsed.ref, version: parsed.version });
    }
  }
  const dataScopes = asArray(source.dataScopes).filter(nonEmpty).map((item) => item.trim());
  return canonicalCapabilities({ skills, tools, knowledge, contexts, dataScopes });
}

function parseRef(value: string): { ref: string; version: string } | null {
  const at = value.lastIndexOf('@');
  if (at <= 0 || at === value.length - 1) return null;
  return { ref: value.slice(0, at).trim(), version: value.slice(at + 1).trim() };
}

/** 规范化排序 + 去重（集合语义）。digest 与入库都以本函数结果为准。 */
export function canonicalCapabilities(input: Partial<AllowedCapabilities>): AllowedCapabilities {
  const uniqueBy = <T>(items: T[], key: (item: T) => string): T[] => {
    const map = new Map<string, T>();
    for (const item of items) map.set(key(item), item);
    return sortBy([...map.values()], key);
  };
  const base: AllowedCapabilities = {
    skills: uniqueBy(input.skills ?? [], (item) => `${item.skillId}@${item.version}`),
    tools: uniqueBy(input.tools ?? [], (item) => `${item.toolId}@${item.version}`),
    contexts: uniqueBy(input.contexts ?? [], (item) => `${item.contextRef}@${item.version}`),
    dataScopes: [...new Set((input.dataScopes ?? []).filter(nonEmpty).map((item) => item.trim()))].sort((a, b) => a.localeCompare(b, 'en')),
  };
  // P1-5 兼容规则（MF-14）：knowledge 为空时**不输出该键**，历史四维 Grant 的 canonical/digest 逐字节不变。
  const knowledge = canonicalKnowledgeCapabilities(asArray(input.knowledge) as KnowledgeCapability[]);
  if (!knowledge.length) return base;
  return {
    skills: base.skills,
    tools: base.tools,
    knowledge,
    contexts: base.contexts,
    dataScopes: base.dataScopes,
  };
}

export function capabilityDigestOf(capabilities: AllowedCapabilities): string {
  return digestContent(canonicalCapabilities(capabilities));
}

/**
 * P1-6：把已规范化的能力对象还原成 `ref@version` 形式，供再次走 `resolveRequestedCapabilities`
 * （Application 落库的是对象形态；Grant 创建入口只接受精确 ref，避免静默丢能力）。
 */
export function capabilityRefsOf(capabilities: AllowedCapabilities): {
  skills: string[];
  tools: string[];
  knowledge: string[];
  contexts: string[];
  dataScopes: string[];
} {
  return {
    skills: capabilities.skills.map((item) => `${item.skillId}@${item.version}`),
    tools: capabilities.tools.map((item) => `${item.toolId}@${item.version}`),
    knowledge: (capabilities.knowledge ?? []).map((item) => `${item.knowledgeId}@${item.version}`),
    contexts: capabilities.contexts.map((item) => `${item.contextRef}@${item.version}`),
    dataScopes: [...capabilities.dataScopes],
  };
}

/**
 * GR-INV-02：把请求的 `ref@version` 能力解析成 revision 清单里的精确条目（五维；knowledge 为 P1-5 新增）。
 * 任何未命中/版本不符/executionMode 非法都整体拒绝（不静默补全，不扩展到全量）。
 */
export function resolveRequestedCapabilities(
  requested: unknown,
  manifest: AllowedCapabilities,
): AllowedCapabilities {
  const input = isObj(requested) ? requested : {};
  const rejected: Array<{ dimension: string; ref: string; reason: string }> = [];

  const strings = (value: unknown): string[] => asArray(value).filter(nonEmpty).map((item) => item.trim());

  const skills: SkillCapability[] = [];
  for (const ref of strings(input.skills)) {
    const parsed = parseRef(ref);
    if (!parsed) { rejected.push({ dimension: 'skills', ref, reason: 'SKILL_REF_REQUIRES_EXACT_VERSION' }); continue; }
    const found = manifest.skills.find((item) => item.skillId === parsed.ref && item.version === parsed.version);
    if (!found) { rejected.push({ dimension: 'skills', ref, reason: 'NOT_IN_CAPABILITY_MANIFEST' }); continue; }
    skills.push({ ...found });
  }

  const tools: ToolCapability[] = [];
  for (const ref of strings(input.tools)) {
    const parsed = parseRef(ref);
    if (!parsed) { rejected.push({ dimension: 'tools', ref, reason: 'TOOL_REF_REQUIRES_EXACT_VERSION' }); continue; }
    const found = manifest.tools.find((item) => item.toolId === parsed.ref && item.version === parsed.version);
    if (!found) { rejected.push({ dimension: 'tools', ref, reason: 'NOT_IN_CAPABILITY_MANIFEST' }); continue; }
    if (!found.executionMode) { rejected.push({ dimension: 'tools', ref, reason: 'MANIFEST_EXECUTION_MODE_INVALID' }); continue; }
    tools.push({ ...found });
  }

  const contexts: ContextCapability[] = [];
  for (const ref of strings(input.contexts)) {
    const parsed = parseRef(ref);
    const found = parsed
      ? manifest.contexts.find((item) => item.contextRef === parsed.ref && item.version === parsed.version)
      : manifest.contexts.find((item) => item.contextRef === ref);
    if (!found) { rejected.push({ dimension: 'contexts', ref, reason: 'NOT_IN_CAPABILITY_MANIFEST' }); continue; }
    if (parsed && found.version !== parsed.version) { rejected.push({ dimension: 'contexts', ref, reason: 'VERSION_MISMATCH' }); continue; }
    contexts.push({ ...found });
  }

  // P1-5 第五维：只接受精确 `id@version`（上下文的历史宽松语义不适用于 knowledge）。
  const knowledge: KnowledgeCapability[] = [];
  const manifestKnowledge = manifest.knowledge ?? [];
  for (const ref of strings(input.knowledge)) {
    const parsed = parseRef(ref);
    if (!parsed) { rejected.push({ dimension: 'knowledge', ref, reason: 'KNOWLEDGE_REF_REQUIRES_EXACT_VERSION' }); continue; }
    const found = manifestKnowledge.find((item) => item.knowledgeId === parsed.ref && item.version === parsed.version);
    if (!found) { rejected.push({ dimension: 'knowledge', ref, reason: 'NOT_IN_CAPABILITY_MANIFEST' }); continue; }
    knowledge.push({ ...found });
  }

  const manifestScopes = new Set(manifest.dataScopes);
  const dataScopes: string[] = [];
  for (const scope of strings(input.dataScopes)) {
    if (!manifestScopes.has(scope)) { rejected.push({ dimension: 'dataScopes', ref: scope, reason: 'NOT_IN_CAPABILITY_MANIFEST' }); continue; }
    dataScopes.push(scope);
  }

  if (rejected.length) {
    throw grantFail(409, 'GRANT_CAPABILITY_NOT_IN_REVISION', 'requested capabilities are not an exact subset of the ListingRevision capabilityManifest', {
      rejected,
      available: {
        skills: manifest.skills.map((item) => `${item.skillId}@${item.version}`),
        tools: manifest.tools.map((item) => `${item.toolId}@${item.version}`),
        knowledge: manifestKnowledge.map((item) => `${item.knowledgeId}@${item.version}`),
        contexts: manifest.contexts.map((item) => `${item.contextRef}@${item.version}`),
        dataScopes: manifest.dataScopes,
      },
    });
  }
  return canonicalCapabilities({ skills, tools, knowledge, contexts, dataScopes });
}

// ============================ 环境约束 / 主体 ============================

export type EnvironmentConstraints = {
  tenantId: string;
  fleetTags: string[];
  registeredResourceRequired: true;
  allowedResourceIds: string[];
  requiredRuntimeVersion: string | null;
  allowedExecutionModes: string[];
};

export function normalizeEnvironmentConstraints(input: unknown, tenantId: string): EnvironmentConstraints {
  const raw = isObj(input) ? input : {};
  if (raw.tenantId !== undefined && raw.tenantId !== null && raw.tenantId !== tenantId) {
    throw grantFail(403, 'TENANT_ACCESS_DENIED', 'environmentConstraints.tenantId must equal the grant tenant');
  }
  if (raw.registeredResourceRequired !== undefined && raw.registeredResourceRequired !== true) {
    // GR-INV-05 / M-03：资源注册是固定要求，不允许调用方关闭。
    throw grantFail(400, 'GRANT_ENVIRONMENT_INVALID', 'registeredResourceRequired must be true (M-03); it cannot be disabled');
  }
  const fleetTags = asArray(raw.fleetTags).filter(nonEmpty).map((item) => item.trim());
  const allowedResourceIds = asArray(raw.allowedResourceIds).filter(nonEmpty).map((item) => item.trim());
  const requiredRuntimeVersion = raw.requiredRuntimeVersion == null
    ? null
    : nonEmpty(raw.requiredRuntimeVersion) ? raw.requiredRuntimeVersion.trim() : null;
  if (raw.requiredRuntimeVersion != null && requiredRuntimeVersion === null) {
    throw grantFail(400, 'GRANT_ENVIRONMENT_INVALID', 'requiredRuntimeVersion must be a non-empty string or null');
  }
  const requestedModes = asArray(raw.allowedExecutionModes).filter(nonEmpty).map((item) => item.trim().toUpperCase());
  const allowedExecutionModes = requestedModes.length ? requestedModes : ['GATEWAY', 'CONNECTOR'];
  const badModes = allowedExecutionModes.filter((mode) => !(EXECUTION_MODES as readonly string[]).includes(mode));
  if (badModes.length) {
    throw grantFail(400, 'GRANT_ENVIRONMENT_INVALID', 'allowedExecutionModes must be a subset of GATEWAY/LOCAL/CONNECTOR', { invalid: badModes });
  }
  return {
    tenantId,
    fleetTags: [...new Set(fleetTags)].sort((a, b) => a.localeCompare(b, 'en')),
    registeredResourceRequired: true,
    allowedResourceIds: [...new Set(allowedResourceIds)].sort((a, b) => a.localeCompare(b, 'en')),
    requiredRuntimeVersion,
    allowedExecutionModes: [...new Set(allowedExecutionModes)].sort((a, b) => a.localeCompare(b, 'en')),
  };
}

type PositionRow = { position_id: string; status: string; position_version: string | null; position_digest: string | null };

/**
 * OQ-28 方案 A：组织岗位权威在 SEC/企业身份，MKT 只读投影。
 * 没有投影行、状态非 ACTIVE、或跨租户 → GRANT_INVALID_SUBJECT（fail-closed，不猜岗位）。
 */
export async function assertOrgPositions(
  db: GrantDb,
  tenantId: string,
  orgPositionIds: string[],
): Promise<{ positionIds: string[]; digest: string; positions: PositionRow[] }> {
  const ids = [...new Set(orgPositionIds.map((id) => id.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en'));
  if (!ids.length) throw grantFail(400, 'GRANT_INVALID_SUBJECT', 'subject.orgPositionIds must contain at least one org position');
  const { rows } = await db.query(
    `SELECT position_id, status, position_version, position_digest
       FROM market_org_position_projection
      WHERE tenant_id=$1 AND position_id = ANY($2::text[])`,
    [tenantId, ids],
  );
  const byId = new Map<string, PositionRow>(rows.map((row: PositionRow) => [row.position_id, row]));
  const invalid = ids.filter((id) => {
    const row = byId.get(id);
    return !row || row.status !== 'ACTIVE';
  });
  if (invalid.length) {
    throw grantFail(400, 'GRANT_INVALID_SUBJECT', 'org positions must exist in the tenant projection and be ACTIVE', {
      invalidOrgPositionIds: invalid,
      orgPositionSource: 'MKT_PROJECTION',
    });
  }
  const positions = sortBy(ids.map((id) => byId.get(id)!), (row) => row.position_id);
  const digest = digestContent({
    type: 'ORG_POSITION',
    positions: positions.map((row) => ({
      positionId: row.position_id,
      positionVersion: row.position_version ?? null,
      positionDigest: row.position_digest ?? null,
    })),
  });
  return { positionIds: ids, digest, positions };
}

// ============================ 行映射 ============================

export type GrantView = {
  grantId: string;
  tenantId: string;
  status: GrantStatus;
  effectiveStatus: GrantStatus;
  /** P1-6：派生该 Grant 的 Application（历史 Grant 为 null）。 */
  applicationId: string | null;
  /** P1-6：基于该 Grant 的 Subscription（未订阅为 null）。 */
  subscriptionId: string | null;
  subject: {
    type: 'ORG_POSITION';
    orgPositionIds: string[];
    orgPositionSource: string;
    orgPositionDigest: string;
  };
  listing: { listingId: string; revisionNo: string; revisionDigest: string; listingStatusAtGrant: string };
  source: {
    rolePackageId: string;
    packageDigest: string;
    releaseId: string;
    releaseContentDigest: string;
    evaluationRunId: string | null;
    evaluationDigest: string | null;
  };
  allowedCapabilities: AllowedCapabilities;
  capabilityDigest: string;
  environmentConstraints: EnvironmentConstraints;
  effectiveAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  revokedBy: string | null;
  revokeReason: string | null;
  revocationEpoch: number;
  supersededBy: string | null;
  approval: {
    approvalId: string | null;
    kind: string;
    payloadHash: string | null;
    status: string | null;
    activationState: string | null;
    decidedAt: string | null;
  };
  requestedBy: Record<string, unknown>;
  purpose: string;
  idempotencyKey: string;
  submitIdempotencyKey: string | null;
  revision: number;
  createdAt: string;
  updatedAt: string;
};

/** 读路径投影：ACTIVE 且已过期显示为 EXPIRED（不写库；到期写库由 expireGrant / 扫描器负责）。 */
export function effectiveGrantStatus(row: { status: string; expires_at: unknown }, now: Date = new Date()): GrantStatus {
  if (row.status === 'ACTIVE' && row.expires_at != null && ms(row.expires_at) <= now.getTime()) return 'EXPIRED';
  return row.status as GrantStatus;
}

function mapGrant(row: any, approvalRow: any | null = null, now: Date = new Date()): GrantView {
  const subject = isObj(row.subject_json) ? row.subject_json : {};
  return {
    grantId: row.grant_id,
    tenantId: row.tenant_id,
    status: row.status as GrantStatus,
    effectiveStatus: effectiveGrantStatus(row, now),
    applicationId: row.application_id ?? null,
    subscriptionId: row.subscription_id ?? null,
    subject: {
      type: 'ORG_POSITION',
      orgPositionIds: asArray(subject.orgPositionIds).filter(nonEmpty),
      orgPositionSource: String(subject.orgPositionSource ?? 'MKT_PROJECTION'),
      orgPositionDigest: row.subject_digest,
    },
    listing: {
      listingId: row.listing_id,
      revisionNo: row.revision_no,
      revisionDigest: row.revision_digest,
      listingStatusAtGrant: row.listing_status_at_grant,
    },
    source: {
      rolePackageId: row.role_package_id,
      packageDigest: row.package_digest,
      releaseId: row.release_id,
      releaseContentDigest: row.release_content_digest,
      evaluationRunId: row.evaluation_run_id ?? null,
      evaluationDigest: row.evaluation_digest ?? null,
    },
    allowedCapabilities: canonicalCapabilities(isObj(row.allowed_capabilities) ? row.allowed_capabilities as AllowedCapabilities : {}),
    capabilityDigest: row.capability_digest,
    environmentConstraints: row.environment_constraints as EnvironmentConstraints,
    effectiveAt: toIso(row.effective_at)!,
    expiresAt: toIso(row.expires_at),
    revokedAt: toIso(row.revoked_at),
    revokedBy: row.revoked_by ?? null,
    revokeReason: row.revoke_reason ?? null,
    revocationEpoch: Number(row.revocation_epoch ?? 0),
    supersededBy: row.superseded_by ?? null,
    approval: {
      approvalId: row.approval_id ?? null,
      kind: row.approval_kind,
      payloadHash: row.approval_payload_hash ?? null,
      status: approvalRow ? (approvalRow.status ?? null) : null,
      activationState: approvalRow ? (approvalRow.activation_state ?? null) : null,
      decidedAt: approvalRow ? toIso(approvalRow.decided_at) : null,
    },
    requestedBy: isObj(row.requested_by) ? row.requested_by : {},
    purpose: row.purpose,
    idempotencyKey: row.idempotency_key,
    submitIdempotencyKey: row.submit_idempotency_key ?? null,
    revision: Number(row.revision ?? 1),
    createdAt: toIso(row.created_at)!,
    updatedAt: toIso(row.updated_at)!,
  };
}

// ============================ 事务 / 审计 ============================

type GrantTx = Pick<PoolClient, 'query'>;

async function withTransaction<T>(pool: Pool, work: (tx: GrantTx) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export type GrantAuditEntry = {
  actor: string;
  action: string;
  resource: string;
  requestId: string;
  reason: string;
  dataScope?: Record<string, unknown>;
};

/** 放行审计与业务写入同事务；失败整体回滚（与 SEC 审计口径一致）。 */
async function grantAudit(tx: GrantTx, entry: GrantAuditEntry): Promise<void> {
  await tx.query(
    'INSERT INTO authz_log (user_id, resource, action, data_scope, allowed) VALUES ($1,$2,$3,$4,$5)',
    [entry.actor, entry.resource, entry.action, JSON.stringify({ requestId: entry.requestId, reason: entry.reason, dataScope: entry.dataScope ?? {} }), true],
  );
}

const newGrantId = (): string => `agr.${Date.now().toString(36)}${randomUUID().replace(/-/g, '').slice(0, 12)}`;

// ============================ 版本 / 提案 ============================

type PinnedRevisionRow = {
  listing_id: string;
  listing_status: string;
  current_revision_no: string | null;
  revision_no: string;
  revision_digest: string;
  role_package_id: string | null;
  package_digest: string | null;
  release_id: string | null;
  release_content_digest: string | null;
  evaluation_run_id: string | null;
  evaluation_digest: string | null;
  capability_manifest: unknown;
  authority_reconciled?: boolean | null;
};

const GRANT_FOUR_EYES = 2;

function authorityRefusal(code: string, message: string, details: Record<string, unknown> = {}): GrantFailure {
  return grantFail(409, code, message, { claimedDigestAccepted: false, ...details });
}

function textOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
}

/**
 * GAPC-P0-04：钉住时再读一次 A 与 C。
 * `release_id` / `release_content_digest` 只取这次读模型的返回值，并且必须与 revision 上已对账的列相同。
 * 请求体里的 release 字段不读取。对不上就拒绝，不把自报 digest 写进 Grant。
 * `authority_reconciled` 不是 true 时直接拒绝，不把缺省当成已对账。
 */
async function rereadGrantReleaseAuthority(
  db: GrantDb,
  tenantId: string,
  row: PinnedRevisionRow,
): Promise<{ releaseId: string; releaseContentDigest: string }> {
  if (!revisionIsAuthorityReconciledSource({ authorityReconciled: row.authority_reconciled === true })) {
    throw authorityRefusal(
      'GRANT_REVISION_NOT_RECONCILED',
      'a new grant can pin only a listing revision with authority_reconciled=true',
      { authorityReconciled: false },
    );
  }
  const releaseId = textOrNull(row.release_id);
  const storedDigest = textOrNull(row.release_content_digest);
  const packageId = textOrNull(row.role_package_id);
  const packageDigest = textOrNull(row.package_digest);
  if (!releaseId || !storedDigest || !packageId || !packageDigest) {
    throw grantFail(409, 'MKT_NO_DEPLOYABLE_RELEASE', 'the pinned revision has no complete RolePackage/Release provenance');
  }
  const loaded = await db.query(
    `SELECT rp.id, rp.role_id, rp.content_digest, rp.dependency_manifest
       FROM role_package rp
       JOIN role_definition rd ON rd.id = rp.role_id
      WHERE rp.id = $1 AND rd.tenant_id = $2`,
    [packageId, tenantId],
  );
  const pkg = loaded.rows[0];
  const serverPackageDigest = textOrNull(pkg?.content_digest);
  if (!pkg || !serverPackageDigest || !rolePackageManifestIsAuthorityPinned(pkg.dependency_manifest)) {
    throw authorityRefusal(
      'GRANT_AUTHORITY_DIGEST_MISMATCH',
      'the pinned revision is not backed by a reconciled role package',
      { authorityReconciled: false, storedReleaseId: releaseId, storedDigest },
    );
  }
  if (serverPackageDigest !== packageDigest) {
    throw authorityRefusal(
      'GRANT_AUTHORITY_DIGEST_MISMATCH',
      'the role package digest does not match the pinned revision',
      {
        authorityReconciled: true,
        storedReleaseId: releaseId,
        storedDigest,
        authoritativePackageDigest: serverPackageDigest,
      },
    );
  }
  let server: { releaseId: string; digest: string; freezeStatus: string } | null = null;
  try {
    const view = await readAuthoritativeAssetRelease(db, releaseId, [tenantId], null);
    server = { releaseId: view.releaseId, digest: view.digest, freezeStatus: view.freezeStatus };
  } catch (error) {
    const coded = error as { code?: unknown; details?: { releaseId?: unknown; freezeStatus?: unknown } };
    throw authorityRefusal(
      'GRANT_AUTHORITY_DIGEST_MISMATCH',
      'the server read of the release does not match the pinned revision',
      {
        authorityReconciled: true,
        storedReleaseId: releaseId,
        storedDigest,
        authoritativeReleaseId: typeof coded?.details?.releaseId === 'string' ? coded.details.releaseId : releaseId,
        freezeStatus: typeof coded?.details?.freezeStatus === 'string' ? coded.details.freezeStatus : null,
        cause: typeof coded?.code === 'string' ? coded.code : null,
      },
    );
  }
  let reread: { dependencyManifest: { entries: Array<{ releaseId: string; digest: string }> } } | null = null;
  try {
    reread = await rereadPinnedRolePackageAuthority(db, {
      role_id: pkg.role_id,
      dependency_manifest: pkg.dependency_manifest,
    });
  } catch (error) {
    const coded = error as { code?: unknown };
    throw authorityRefusal(
      'GRANT_AUTHORITY_DIGEST_MISMATCH',
      'the role package did not reread to the same release',
      {
        authorityReconciled: true,
        storedReleaseId: releaseId,
        storedDigest,
        authoritativeReleaseId: server.releaseId,
        authoritativeDigest: server.digest,
        freezeStatus: server.freezeStatus,
        cause: typeof coded?.code === 'string' ? coded.code : null,
      },
    );
  }
  const entry = reread?.dependencyManifest.entries.find((item) => item.releaseId === server.releaseId);
  if (!reread || reread.dependencyManifest.entries.length === 0 || !entry
    || entry.releaseId !== server.releaseId
    || entry.digest !== server.digest
    || server.releaseId !== releaseId
    || server.digest !== storedDigest) {
    throw authorityRefusal(
      'GRANT_AUTHORITY_DIGEST_MISMATCH',
      'the server read does not match the pinned revision release columns',
      {
        authorityReconciled: true,
        storedReleaseId: releaseId,
        storedDigest,
        authoritativeReleaseId: server.releaseId,
        authoritativeDigest: server.digest,
        freezeStatus: server.freezeStatus,
      },
    );
  }
  return { releaseId: server.releaseId, releaseContentDigest: server.digest };
}

/**
 * GR-INV-03：只允许对「当前已发布 revision」签发 Grant；所有版本/来源字段取服务端值。
 * 不接受 latest，也不接受调用方传入的 revisionDigest 覆盖（可作为并发断言）。
 *
 * P1-6：导出给 `market/application.ts` 复用（Application 提交必须在同一事务固定 revision，
 * 不允许 Application 与 Grant 各自重新读一次而出现版本漂移）。
 *
 * GAPC-P0-04：返回前再读 A 与 C。返回的 release 列是这次读模型的值，不是请求自报。
 */
export async function loadPinnedRevision(
  db: GrantDb,
  tenantId: string,
  listingId: string,
  revisionNo: string,
  expectedRevisionDigest?: string | null,
): Promise<PinnedRevisionRow> {
  const { rows } = await db.query(
    `SELECT l.id AS listing_id, l.status AS listing_status, l.current_revision_no,
            r.revision_no, r.revision_digest, r.role_package_id, r.package_digest, r.release_id,
            r.release_content_digest, r.evaluation_run_id, r.evaluation_digest, r.capability_manifest,
            r.authority_reconciled
       FROM market_listing l
       JOIN market_listing_revision r
         ON r.listing_id = l.id AND r.tenant_id = l.tenant_id AND r.revision_no = $3
      WHERE l.id = $1 AND l.tenant_id = $2`,
    [listingId, tenantId, revisionNo],
  );
  const row = rows[0] as PinnedRevisionRow | undefined;
  if (!row) throw grantFail(404, 'LISTING_NOT_FOUND', 'listing revision not found in this tenant');
  if (row.listing_status !== 'PUBLISHED') {
    throw grantFail(409, 'GRANT_VERSION_NOT_PUBLISHED', 'Listing must be PUBLISHED before a UsageGrant can pin it', { listingStatus: row.listing_status });
  }
  if (row.current_revision_no !== row.revision_no) {
    throw grantFail(409, 'GRANT_VERSION_NOT_PUBLISHED', 'only the current published revision can be granted (no latest / historical shortcut)', {
      currentRevisionNo: row.current_revision_no,
      requestedRevisionNo: row.revision_no,
    });
  }
  if (expectedRevisionDigest && expectedRevisionDigest !== row.revision_digest) {
    throw grantFail(409, 'GRANT_VERSION_NOT_PUBLISHED', 'revisionDigest does not match the pinned published revision', {
      currentRevisionDigest: row.revision_digest,
    });
  }
  if (!row.role_package_id || !row.package_digest || !row.release_id || !row.release_content_digest) {
    throw grantFail(409, 'MKT_NO_DEPLOYABLE_RELEASE', 'the pinned revision has no complete RolePackage/Release provenance');
  }
  const authority = await rereadGrantReleaseAuthority(db, tenantId, row);
  return {
    ...row,
    release_id: authority.releaseId,
    release_content_digest: authority.releaseContentDigest,
  };
}

/** proposal 必须是确定性重建的；SEC 与 MKT 用同一份 canonical 对象计算 payloadHash。 */
export function buildGrantProposal(row: any): Record<string, unknown> {
  const subject = isObj(row.subject_json) ? row.subject_json : {};
  return {
    schemaVersion: GRANT_PROPOSAL_SCHEMA,
    tenantId: row.tenant_id,
    subject: {
      type: 'ORG_POSITION',
      orgPositionIds: asArray(subject.orgPositionIds).filter(nonEmpty),
      orgPositionDigest: row.subject_digest,
    },
    listingId: row.listing_id,
    // 勘误 E-12-3：原样透传 MKT 权威列（TEXT），不转数字。
    revisionNo: row.revision_no,
    revisionDigest: row.revision_digest,
    rolePackageId: row.role_package_id,
    packageDigest: row.package_digest,
    releaseId: row.release_id,
    releaseContentDigest: row.release_content_digest,
    // 勘误 E-3：两键必含，值可为 null。
    evaluationRunId: row.evaluation_run_id ?? null,
    evaluationDigest: row.evaluation_digest ?? null,
    allowedCapabilities: canonicalCapabilities(isObj(row.allowed_capabilities) ? row.allowed_capabilities as AllowedCapabilities : {}),
    capabilityDigest: row.capability_digest,
    environmentConstraints: row.environment_constraints,
    purpose: row.purpose,
    expiresAt: toIso(row.expires_at),
  };
}

function assertCapabilityIntegrity(row: any): void {
  const capabilities = canonicalCapabilities(isObj(row.allowed_capabilities) ? row.allowed_capabilities as AllowedCapabilities : {});
  if (capabilityDigestOf(capabilities) !== row.capability_digest) {
    throw grantFail(409, 'GRANT_APPROVAL_PAYLOAD_MISMATCH', 'stored capabilityDigest no longer matches stored allowedCapabilities');
  }
}

// ============================ 创建 ============================

export type CreateGrantInput = {
  tenantId: string;
  listingId: string;
  revisionNo: string;
  revisionDigest?: string | null;
  subject: { type?: string; orgPositionIds?: unknown };
  allowedCapabilities?: unknown;
  environmentConstraints?: unknown;
  purpose: string;
  expiresAt?: string | null;
  idempotencyKey: string;
  requestedBy: { userId: string; displayName?: string | null; orgPositionIds?: string[] };
  /** P1-6：由 Application 派生时回填（application.ts 在同一事务内传入）。 */
  applicationId?: string | null;
};

function assertCreateGrantInput(input: CreateGrantInput): string | null {
  if (!nonEmpty(input.idempotencyKey)) throw grantFail(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key is required to create a UsageGrant');
  if (!nonEmpty(input.listingId)) throw grantFail(400, 'GRANT_INVALID_REQUEST', 'listingId is required');
  if (!nonEmpty(input.revisionNo)) throw grantFail(400, 'GRANT_VERSION_REQUIRED', 'revisionNo is required; latest is never accepted');
  if (!nonEmpty(input.purpose)) throw grantFail(400, 'GRANT_INVALID_REQUEST', 'purpose is required (even for a capability-free grant)');
  if (input.subject?.type !== undefined && input.subject.type !== 'ORG_POSITION') {
    throw grantFail(400, 'GRANT_INVALID_SUBJECT', 'subject.type must be ORG_POSITION; grants are never issued to individuals');
  }
  if (!Array.isArray(input.subject?.orgPositionIds)) {
    throw grantFail(400, 'GRANT_INVALID_SUBJECT', 'subject.orgPositionIds must be an array');
  }
  if (input.expiresAt === undefined || input.expiresAt === null || input.expiresAt === '') return null;
  const parsed = new Date(String(input.expiresAt));
  if (Number.isNaN(parsed.getTime())) throw grantFail(400, 'GRANT_EXPIRY_INVALID', 'expiresAt must be an ISO-8601 timestamp or null');
  if (parsed.getTime() <= Date.now()) throw grantFail(400, 'GRANT_EXPIRY_INVALID', 'expiresAt must be in the future');
  return parsed.toISOString();
}

/**
 * 创建 Grant 草稿（**调用方事务内**执行，不做 BEGIN/COMMIT）。
 * P1-6：`market/application.ts` 需要「Application 提交 + Grant 草稿 + SEC 审批」同一事务，
 * 因此把事务边界留在外层；`createGrant` 保持原有 `pool` 签名并自行包事务，外部行为不变。
 */
export async function createGrantInTx(
  tx: GrantTx,
  ctx: ApprovalCallerContext,
  input: CreateGrantInput,
): Promise<{ grant: GrantView; idempotentReplay: boolean }> {
  const expiresAt = assertCreateGrantInput(input);

  // release_id / release_content_digest 来自 loadPinnedRevision 的再次回读，不读请求体里的同名字段。
  const pinned = await loadPinnedRevision(tx, input.tenantId, input.listingId, input.revisionNo, input.revisionDigest);
  const subject = await assertOrgPositions(tx, input.tenantId, asArray(input.subject.orgPositionIds) as string[]);
  const manifest = normalizeCapabilityManifest(pinned.capability_manifest);
  const allowedCapabilities = resolveRequestedCapabilities(input.allowedCapabilities ?? {}, manifest);
  const capabilityDigest = capabilityDigestOf(allowedCapabilities);
  const environmentConstraints = normalizeEnvironmentConstraints(input.environmentConstraints, input.tenantId);

  const subjectJson = {
    type: 'ORG_POSITION',
    orgPositionIds: subject.positionIds,
    orgPositionSource: 'MKT_PROJECTION',
    orgPositionDigest: subject.digest,
  };
  const requestedBy = {
    userId: input.requestedBy.userId,
    displayName: input.requestedBy.displayName ?? null,
    orgPositionIds: [...new Set((input.requestedBy.orgPositionIds ?? []).filter(nonEmpty))].sort((a, b) => a.localeCompare(b, 'en')),
  };
  const createRequestDigest = digestContent({
    tenantId: input.tenantId,
    listingId: input.listingId,
    revisionNo: input.revisionNo,
    subject: { type: 'ORG_POSITION', orgPositionIds: subject.positionIds },
    allowedCapabilities,
    environmentConstraints,
    purpose: input.purpose,
    expiresAt,
  });

  const grantId = newGrantId();
  const inserted = await tx.query(
    `INSERT INTO market_grant (
       grant_id, tenant_id, status, subject_type, subject_json, subject_digest,
       listing_id, listing_status_at_grant, revision_no, revision_digest,
       role_package_id, package_digest, release_id, release_content_digest, evaluation_run_id, evaluation_digest,
       allowed_capabilities, capability_digest, environment_constraints,
       effective_at, expires_at, requested_by, purpose, idempotency_key, create_request_digest,
       application_id
     ) VALUES (
       $1,$2,'DRAFT','ORG_POSITION',$3::jsonb,$4,
       $5,'PUBLISHED',$6,$7,
       $8,$9,$10,$11,$12,$13,
       $14::jsonb,$15,$16::jsonb,
       now(),$17,$18::jsonb,$19,$20,$21,
       $22
     )
     ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
     RETURNING *`,
    [
      grantId, input.tenantId, JSON.stringify(subjectJson), subject.digest,
      input.listingId, pinned.revision_no, pinned.revision_digest,
      pinned.role_package_id, pinned.package_digest, pinned.release_id, pinned.release_content_digest,
      pinned.evaluation_run_id ?? null, pinned.evaluation_digest ?? null,
      JSON.stringify(allowedCapabilities), capabilityDigest, JSON.stringify(environmentConstraints),
      expiresAt, JSON.stringify(requestedBy), input.purpose.trim(), input.idempotencyKey, createRequestDigest,
      input.applicationId ?? null,
    ],
  );

  let row = inserted.rows[0];
  if (!row) {
    // 幂等重放：同 key 同请求返回首次结果；同 key 异请求 409（K2 与之无关，K2 管提交）。
    const existing = await tx.query(
      'SELECT * FROM market_grant WHERE tenant_id=$1 AND idempotency_key=$2',
      [input.tenantId, input.idempotencyKey],
    );
    const first = existing.rows[0];
    if (!first || first.create_request_digest !== createRequestDigest) {
      throw grantFail(409, 'IDEMPOTENT_CONFLICT', 'Idempotency-Key was already used with a different create request', {
        grantId: first?.grant_id ?? null,
      });
    }
    return { grant: mapGrant(first), idempotentReplay: true };
  }
  row = row as any;

  await grantAudit(tx, {
    actor: ctx.principalId,
    action: 'mkt.grant.request',
    resource: `market:grant:${grantId}`,
    requestId: ctx.requestId ?? 'market-grant',
    reason: 'GRANT_DRAFT_CREATED',
    dataScope: {
      grantId, tenantId: input.tenantId, listingId: input.listingId, revisionNo: pinned.revision_no,
      subjectDigest: subject.digest, capabilityDigest, expiresAt,
      applicationId: input.applicationId ?? null,
    },
  });
  await enqueueOutbox(tx, 'market_grant', grantId, 'market.grant.draft-created.v1', {
    grantId, tenantId: input.tenantId, listingId: input.listingId, revisionNo: pinned.revision_no,
    revisionDigest: pinned.revision_digest, subjectDigest: subject.digest, capabilityDigest,
    requestedBy: requestedBy.userId, applicationId: input.applicationId ?? null,
  });
  return { grant: mapGrant(row), idempotentReplay: false };
}

export async function createGrant(
  pool: Pool,
  ctx: ApprovalCallerContext,
  input: CreateGrantInput,
): Promise<{ grant: GrantView; idempotentReplay: boolean }> {
  return withTransaction(pool, (tx) => createGrantInTx(tx, ctx, input));
}

// ============================ 提交（K2：每次提交换新 Idempotency-Key） ============================

export type SubmitGrantInput = { tenantId: string; grantId: string; idempotencyKey: string; actorIsManager?: boolean };

export type SubmitGrantResult = { grant: GrantView; approvalId: string | null; payloadHash: string | null; idempotentReplay: boolean };

/**
 * 提交 Grant 审批（**调用方事务内**执行；P1-6 的 Application 提交需要与之同事务）。
 * `submitGrant` 保持原有 `pool` 签名并自行包事务，外部行为不变。
 */
export async function submitGrantInTx(
  tx: GrantTx,
  ctx: ApprovalCallerContext,
  input: SubmitGrantInput,
): Promise<SubmitGrantResult> {
  if (!nonEmpty(input.idempotencyKey)) {
    // K2：每次提交必须带新的 Idempotency-Key；缺失时不创建审批、不改变状态。
    throw grantFail(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key is required on every submit (K2); reuse it only to retry the same submit');
  }
    const loaded = await tx.query(
      'SELECT * FROM market_grant WHERE grant_id=$1 AND tenant_id=$2 FOR UPDATE',
      [input.grantId, input.tenantId],
    );
    const row = loaded.rows[0];
    if (!row) throw grantFail(404, 'GRANT_NOT_FOUND', 'grant not found');
    // 提交只能由申请人本人发起，或由持 mkt.grant.manage 的管理员代提（避免同租户任意请求者提交他人草稿）。
    if (!input.actorIsManager && row.requested_by?.userId !== ctx.principalId) {
      throw grantFail(403, 'AUTHZ_DENIED', 'only the requester (or a mkt.grant.manage holder) can submit this grant');
    }
    if (row.status === 'PENDING_APPROVAL') {
      if (row.submit_idempotency_key === input.idempotencyKey) {
        return { grant: mapGrant(row), approvalId: row.approval_id, payloadHash: row.approval_payload_hash, idempotentReplay: true };
      }
      throw grantFail(409, 'GRANT_ALREADY_SUBMITTED', 'grant is already pending approval; retry with the same Idempotency-Key or wait for the decision', {
        approvalId: row.approval_id,
      });
    }
    if (row.status !== 'DRAFT') {
      throw grantFail(409, 'GRANT_CONCURRENT_STATE', `grant status ${row.status} cannot be submitted`, { status: row.status });
    }
    // 提交前重新校验固定版本仍可部署、岗位仍有效（防止签发到已下架/已失效对象）。
    const pinned = await loadPinnedRevision(tx, input.tenantId, row.listing_id, row.revision_no, row.revision_digest);
    await assertOrgPositions(tx, input.tenantId, asArray((isObj(row.subject_json) ? row.subject_json : {}).orgPositionIds).filter(nonEmpty));
    assertCapabilityIntegrity(row);
    if (!isObj(row.environment_constraints) || row.environment_constraints.tenantId !== input.tenantId) {
      throw grantFail(409, 'GRANT_ENVIRONMENT_INVALID', 'stored environmentConstraints do not match the grant tenant');
    }
    // item 164 ①：提交前 `loadPinnedRevision` 回读后，Grant 行 release 列必须等于回读值；
    // 不一致 fail-closed（不进入 PENDING_APPROVAL、不创建审批、不改历史 digest）。
    if (row.release_id !== pinned.release_id || row.release_content_digest !== pinned.release_content_digest) {
      throw authorityRefusal(
        'GRANT_AUTHORITY_DIGEST_MISMATCH',
        'the grant release columns do not match the server read',
        {
          authorityReconciled: true,
          storedReleaseId: row.release_id,
          storedDigest: row.release_content_digest,
          authoritativeReleaseId: pinned.release_id,
          authoritativeDigest: pinned.release_content_digest,
        },
      );
    }

    const proposal = buildGrantProposal(row);
    const payloadHash = approvalPayloadHash(proposal);
    const approval = await createApproval(tx, ctx, {
      kind: GRANT_KIND,
      tenantId: input.tenantId,
      subjectType: GRANT_SUBJECT_TYPE,
      subjectRef: input.grantId,
      payload: proposal,
      payloadHash,
      // 同一 Grant 的每次提交都换 key（K2）；这里再拼 grantId，避免跨对象 key 冲突。
      idempotencyKey: `grant-submit:${input.grantId}:${input.idempotencyKey}`,
      requester: { principalId: ctx.principalId },
    });

    const updated = await tx.query(
      `UPDATE market_grant SET
         status='PENDING_APPROVAL', approval_id=$3, approval_payload_hash=$4,
         submit_idempotency_key=$5, revision=revision+1, updated_at=now()
       WHERE grant_id=$1 AND tenant_id=$2 AND status='DRAFT' AND revision=$6
       RETURNING *`,
      [input.grantId, input.tenantId, approval.approvalId, payloadHash, input.idempotencyKey, row.revision],
    );
    const next = updated.rows[0];
    if (!next) throw grantFail(409, 'GRANT_CONCURRENT_STATE', 'grant changed concurrently during submit');

    await grantAudit(tx, {
      actor: ctx.principalId,
      action: 'mkt.grant.request',
      resource: `market:grant:${input.grantId}`,
      requestId: ctx.requestId ?? 'market-grant',
      reason: 'GRANT_SUBMITTED',
      dataScope: {
        grantId: input.grantId, tenantId: input.tenantId, approvalId: approval.approvalId,
        payloadHash, subjectDigest: next.subject_digest, capabilityDigest: next.capability_digest,
      },
    });
    await enqueueOutbox(tx, 'market_grant', input.grantId, 'market.grant.submitted.v1', {
      grantId: input.grantId, tenantId: input.tenantId, approvalId: approval.approvalId,
      kind: GRANT_KIND, revisionNo: next.revision_no, revisionDigest: next.revision_digest,
      payloadHash, subjectDigest: next.subject_digest, capabilityDigest: next.capability_digest,
    });
    return { grant: mapGrant(next), approvalId: approval.approvalId, payloadHash, idempotentReplay: false };
}

export async function submitGrant(
  pool: Pool,
  ctx: ApprovalCallerContext,
  input: SubmitGrantInput,
): Promise<SubmitGrantResult> {
  return withTransaction(pool, (tx) => submitGrantInTx(tx, ctx, input));
}

// ============================ 决策 → 激活（过渡入口，事件消费者 NOT RUN） ============================

type ApprovalRow = {
  id: string;
  tenant_id: string;
  approval_type: string;
  subject_type: string;
  subject_ref: string;
  status: string;
  activation_state: string;
  payload: unknown;
  payload_hash: string;
  decided_at: unknown;
};

async function readApproval(tx: GrantTx, tenantId: string, approvalId: string): Promise<ApprovalRow | null> {
  // SEC 表只读；FOR SHARE 防止读取后、提交前被并发决策/作废。
  const { rows } = await tx.query(
    `SELECT id, tenant_id, approval_type, subject_type, subject_ref, status, activation_state, payload, payload_hash, decided_at
       FROM approvals WHERE id=$1 AND tenant_id=$2 FOR SHARE`,
    [approvalId, tenantId],
  );
  return (rows[0] as ApprovalRow | undefined) ?? null;
}

async function loadGrantApproverIds(tx: GrantTx, approvalId: string): Promise<string[]> {
  const { rows } = await tx.query(
    `SELECT DISTINCT lower(btrim(approver_id)) AS approver
       FROM approval_decisions
      WHERE approval_id=$1 AND decision='APPROVE' AND approver_id IS NOT NULL
      ORDER BY 1`,
    [approvalId],
  );
  return rows.map((item: { approver?: unknown }) => String(item.approver ?? '')).filter((item) => item.length > 0);
}

function requesterIdOf(row: { requested_by?: unknown }): string {
  const requested = isObj(row.requested_by) ? row.requested_by : {};
  return typeof requested.userId === 'string' ? requested.userId : '';
}

function assertRequesterIsNotApprover(row: { requested_by?: unknown }, approvers: readonly string[]): void {
  const requester = requesterIdOf(row);
  if (requester && approvers.some((approver) => samePrincipal(approver, requester))) {
    throw grantFail(403, 'GRANT_SELF_APPROVAL', 'the grant requester cannot be an approver', {
      claimedDigestAccepted: false,
      distinctApprovers: approvers.length,
      requiredApproverCount: GRANT_FOUR_EYES,
    });
  }
}

export type ActivateGrantInput = { tenantId: string; grantId: string };

export async function activateGrant(
  pool: Pool,
  ctx: ApprovalCallerContext,
  input: ActivateGrantInput,
): Promise<{ grant: GrantView; idempotentReplay: boolean; approvalStatus: string }> {
  return withTransaction(pool, async (tx) => {
    const loaded = await tx.query(
      'SELECT * FROM market_grant WHERE grant_id=$1 AND tenant_id=$2 FOR UPDATE',
      [input.grantId, input.tenantId],
    );
    const row = loaded.rows[0];
    if (!row) throw grantFail(404, 'GRANT_NOT_FOUND', 'grant not found');
    if (row.status === 'ACTIVE') {
      return { grant: mapGrant(row, await readApproval(tx, input.tenantId, row.approval_id)), idempotentReplay: true, approvalStatus: 'APPROVED' };
    }
    if (row.status === 'REVOKED') throw grantFail(403, 'GRANT_REVOKED', 'grant was revoked; activation is not allowed (revocation wins)');
    if (row.status === 'EXPIRED') throw grantFail(403, 'GRANT_EXPIRED', 'grant already expired');
    if (row.status === 'REJECTED') {
      return {
        grant: mapGrant(row, row.approval_id ? await readApproval(tx, input.tenantId, row.approval_id) : null),
        idempotentReplay: true,
        approvalStatus: 'REJECTED',
      };
    }
    if (row.status !== 'PENDING_APPROVAL' || !row.approval_id) {
      throw grantFail(409, 'GRANT_CONCURRENT_STATE', `grant status ${row.status} cannot be activated`, { status: row.status });
    }
    if (row.expires_at != null && ms(row.expires_at) <= Date.now()) {
      throw grantFail(403, 'GRANT_EXPIRED', 'grant expired before activation');
    }

    const approval = await readApproval(tx, input.tenantId, row.approval_id);
    if (!approval || approval.approval_type !== GRANT_KIND || approval.subject_type !== GRANT_SUBJECT_TYPE || approval.subject_ref !== input.grantId) {
      throw grantFail(409, 'GRANT_CONCURRENT_STATE', 'the linked SEC approval does not match this grant', {
        approvalId: row.approval_id, approvalType: approval?.approval_type ?? null,
      });
    }

    if (approval.status === 'REJECTED') {
      const rejected = await tx.query(
        `UPDATE market_grant SET status='REJECTED', revision=revision+1, updated_at=now()
          WHERE grant_id=$1 AND tenant_id=$2 AND status='PENDING_APPROVAL' RETURNING *`,
        [input.grantId, input.tenantId],
      );
      if (!rejected.rows[0]) throw grantFail(409, 'GRANT_CONCURRENT_STATE', 'grant changed concurrently while recording rejection');
      await grantAudit(tx, {
        actor: ctx.principalId, action: 'mkt.grant.manage', resource: `market:grant:${input.grantId}`,
        requestId: ctx.requestId ?? 'market-grant', reason: 'GRANT_REJECTED',
        dataScope: { grantId: input.grantId, approvalId: approval.id, decision: 'REJECT' },
      });
      await enqueueOutbox(tx, 'market_grant', input.grantId, 'market.grant.rejected.v1', {
        grantId: input.grantId, tenantId: input.tenantId, approvalId: approval.id,
      });
      return { grant: mapGrant(rejected.rows[0], approval), idempotentReplay: false, approvalStatus: 'REJECTED' };
    }
    if (approval.status !== 'APPROVED') {
      const pendingApprovers = await loadGrantApproverIds(tx, approval.id);
      assertRequesterIsNotApprover(row, pendingApprovers);
      if (pendingApprovers.length === 1) {
        throw grantFail(409, 'GRANT_FOUR_EYES_INCOMPLETE', 'one approver cannot activate a grant', {
          claimedDigestAccepted: false,
          distinctApprovers: 1,
          requiredApproverCount: GRANT_FOUR_EYES,
        });
      }
      throw grantFail(409, 'GRANT_CONCURRENT_STATE', `approval status ${approval.status} does not allow activation`, {
        approvalId: approval.id, approvalStatus: approval.status,
      });
    }
    if (approval.activation_state !== 'ACTIVATION_PENDING' && approval.activation_state !== 'ACTIVE') {
      throw grantFail(409, 'GRANT_CONCURRENT_STATE', `approval activationState ${approval.activation_state} does not allow activation`, {
        approvalId: approval.id, activationState: approval.activation_state,
      });
    }
    // GR-INV-04 / GR-INV-09：审批 payload 与 Grant 固定值必须逐字一致；任一被篡改都不激活。
    let currentPayloadHash: string;
    try {
      currentPayloadHash = approvalPayloadHash(approval.payload);
    } catch {
      throw grantFail(409, 'GRANT_APPROVAL_PAYLOAD_MISMATCH', 'stored approval payload cannot be hashed for verification');
    }
    const expectedProposalHash = approvalPayloadHash(buildGrantProposal(row));
    if (currentPayloadHash !== approval.payload_hash
      || approval.payload_hash !== row.approval_payload_hash
      || expectedProposalHash !== row.approval_payload_hash) {
      throw grantFail(409, 'GRANT_APPROVAL_PAYLOAD_MISMATCH', 'approval payloadHash does not match the pinned grant proposal', {
        payloadHashResult: 'MISMATCH',
      });
    }
    assertCapabilityIntegrity(row);
    // GR-INV-01：激活时岗位仍须 ACTIVE（离岗/停用则不得激活）。
    await assertOrgPositions(tx, input.tenantId, asArray((isObj(row.subject_json) ? row.subject_json : {}).orgPositionIds).filter(nonEmpty));
    // 四眼不看 approvals.status 自报。两名不同主体，且申请人不在其中，之后才可能 ACTIVE。
    const approvers = await loadGrantApproverIds(tx, approval.id);
    assertRequesterIsNotApprover(row, approvers);
    if (approvers.length < GRANT_FOUR_EYES) {
      throw grantFail(409, 'GRANT_FOUR_EYES_INCOMPLETE', 'activation requires two distinct approvers who are not the requester', {
        claimedDigestAccepted: false,
        distinctApprovers: approvers.length,
        requiredApproverCount: GRANT_FOUR_EYES,
      });
    }
    // 激活前再读一次。Grant 行的 release 列必须等于这次回读；不改已写入的 digest。
    const pinned = await loadPinnedRevision(tx, input.tenantId, row.listing_id, row.revision_no, row.revision_digest);
    if (row.release_id !== pinned.release_id || row.release_content_digest !== pinned.release_content_digest) {
      throw authorityRefusal(
        'GRANT_AUTHORITY_DIGEST_MISMATCH',
        'the grant release columns do not match the server read',
        {
          authorityReconciled: true,
          storedReleaseId: row.release_id,
          storedDigest: row.release_content_digest,
          authoritativeReleaseId: pinned.release_id,
          authoritativeDigest: pinned.release_content_digest,
        },
      );
    }

    const activated = await tx.query(
      `UPDATE market_grant SET
         status='ACTIVE', effective_at=now(), revision=revision+1, updated_at=now()
       WHERE grant_id=$1 AND tenant_id=$2 AND status='PENDING_APPROVAL' AND revision=$3
       RETURNING *`,
      [input.grantId, input.tenantId, row.revision],
    );
    const next = activated.rows[0];
    if (!next) throw grantFail(409, 'GRANT_CONCURRENT_STATE', 'grant changed concurrently during activation (revocation may win)');
    await grantAudit(tx, {
      actor: ctx.principalId, action: 'mkt.grant.manage', resource: `market:grant:${input.grantId}`,
      requestId: ctx.requestId ?? 'market-grant', reason: 'GRANT_ACTIVATED',
      dataScope: {
        grantId: input.grantId, approvalId: approval.id, payloadHash: approval.payload_hash,
        capabilityDigest: next.capability_digest, subjectDigest: next.subject_digest,
        releaseId: next.release_id, releaseContentDigest: next.release_content_digest,
        authoritativeReleaseId: pinned.release_id, authoritativeDigest: pinned.release_content_digest,
        distinctApprovers: approvers.length, approvers,
      },
    });
    await enqueueOutbox(tx, 'market_grant', input.grantId, 'market.grant.activated.v1', {
      grantId: input.grantId, tenantId: input.tenantId, approvalId: approval.id,
      activationReceipt: 'MKT_INTERNAL_ACTIVATION', payloadHash: approval.payload_hash,
      releaseId: next.release_id, releaseContentDigest: next.release_content_digest,
      subjectDigest: next.subject_digest, capabilityDigest: next.capability_digest,
      revocationEpoch: Number(next.revocation_epoch ?? 0),
    });
    return { grant: mapGrant(next, approval), idempotentReplay: false, approvalStatus: 'APPROVED' };
  });
}

// ============================ 撤销 / 到期 ============================

export type RevokeGrantInput = { tenantId: string; grantId: string; reason: string };

/**
 * GR-INV-06 / GAPC-P0-07 C 侧：撤权只写 C 授权状态（单一事务，失败关闭）。
 *
 * - CAS `market_grant`：`ACTIVE → REVOKED`、`revocationEpoch+1`、`revision+1`；
 *   撤权审计（`authz_log`）与 outbox `market.grant.revoked.v1` 与 Grant 变更同事务；
 * - 可更新 C 自有授权投影 `market_subscription`（P1-6 / 契约 §2.5：Grant REVOKED → Subscription REVOKED）；
 * - **不再写** `market_session` / `market_lease` / `task_run` / `task_run_lease_binding`：会话与 Lease
 *   由 B 消费新的 DENY Decision 后经既有单一写入路径终止（AC-M3 §2.1/§2.2），C 不选择收尾策略；
 * - B10：订阅投影更新与 Grant/审计/outbox 同一事务；订阅更新失败会使整笔事务回滚（Grant 保持 ACTIVE、
 *   无审计/无 outbox、订阅不变），调用方收到错误后可重试；不会出现「Grant 已撤但无补偿/无审计」。
 * - 幂等：已 REVOKED 返回首次结果（`idempotentReplay: true`），不二次递增 epoch/revision、不重复
 *   写审计/outbox、不重复更新订阅；非 ACTIVE 按既有语义（EXPIRED → 403，其他 → 409 `GRANT_NOT_ACTIVE`）。
 */
export async function revokeGrant(
  pool: Pool,
  ctx: ApprovalCallerContext,
  input: RevokeGrantInput,
): Promise<{ grant: GrantView; idempotentReplay: boolean }> {
  if (!nonEmpty(input.reason) || input.reason.trim().length < 2) {
    throw grantFail(400, 'GRANT_REVOKE_REASON_REQUIRED', 'a revoke reason is required');
  }
  return withTransaction(pool, async (tx) => {
    const loaded = await tx.query(
      'SELECT * FROM market_grant WHERE grant_id=$1 AND tenant_id=$2 FOR UPDATE',
      [input.grantId, input.tenantId],
    );
    const row = loaded.rows[0];
    if (!row) throw grantFail(404, 'GRANT_NOT_FOUND', 'grant not found');
    if (row.status === 'REVOKED') {
      return { grant: mapGrant(row, row.approval_id ? await readApproval(tx, input.tenantId, row.approval_id) : null), idempotentReplay: true };
    }
    if (row.status === 'EXPIRED') throw grantFail(403, 'GRANT_EXPIRED', 'grant already expired; it can no longer be revoked');
    if (row.status !== 'ACTIVE') {
      throw grantFail(409, 'GRANT_NOT_ACTIVE', `grant status ${row.status} is not ACTIVE; nothing to revoke`, { status: row.status });
    }
    const revoked = await tx.query(
      `UPDATE market_grant SET
         status='REVOKED', revoked_at=now(), revoked_by=$3, revoke_reason=$4,
         revocation_epoch=revocation_epoch+1, revision=revision+1, updated_at=now()
       WHERE grant_id=$1 AND tenant_id=$2 AND status='ACTIVE' AND revision=$5
       RETURNING *`,
      [input.grantId, input.tenantId, ctx.principalId, input.reason.trim(), row.revision],
    );
    const next = revoked.rows[0];
    if (!next) throw grantFail(409, 'GRANT_CONCURRENT_STATE', 'grant changed concurrently during revoke');

    // P1-6 / 契约 §2.5 不变量 3：Grant REVOKED → Subscription REVOKED（P1 冻结选择 REVOKED 而非 SUSPENDED）。
    // 与 Grant 变更/审计/outbox 同一事务（B10）：订阅更新失败则整笔回滚，不产生「Grant 已撤但无审计/无 outbox」。
    // 直接写 market_subscription（MKT 自有表），因此此处不引入 market/subscription.ts 的反向依赖。
    const revokedSubscriptions = await tx.query(
      `UPDATE market_subscription SET
         status='REVOKED', revoked_at=now(), revoked_by=$3, revoke_reason=$4,
         revision=revision+1, updated_at=now()
       WHERE tenant_id=$1 AND grant_id=$2 AND status IN ('PENDING','ACTIVE','SUSPENDED')
       RETURNING subscription_id`,
      [input.tenantId, input.grantId, ctx.principalId, `GRANT_REVOKED: ${input.reason.trim()}`],
    );
    const revokedSubscriptionIds: string[] = revokedSubscriptions.rows.map((row: any) => String(row.subscription_id));

    // GAPC-P0-07 C 侧：撤权事务只写 C 授权状态；会话/Lease/TaskRun 的终止由 B/RUN 消费 Decision 执行。
    await grantAudit(tx, {
      actor: ctx.principalId, action: 'mkt.grant.revoke', resource: `market:grant:${input.grantId}`,
      requestId: ctx.requestId ?? 'market-grant', reason: 'GRANT_REVOKED',
      dataScope: {
        grantId: input.grantId, tenantId: input.tenantId, reason: input.reason.trim(),
        revocationEpoch: next.revocation_epoch, subjectDigest: next.subject_digest,
        revokedSubscriptions: revokedSubscriptionIds,
        cascadeRemoved: true,
      },
    });
    await enqueueOutbox(tx, 'market_grant', input.grantId, 'market.grant.revoked.v1', {
      grantId: input.grantId, tenantId: input.tenantId, revokedAt: toIso(next.revoked_at),
      revokedBy: ctx.principalId, reason: input.reason.trim(),
      revocationEpoch: Number(next.revocation_epoch ?? 0),
      orgPositionIds: asArray((isObj(next.subject_json) ? next.subject_json : {}).orgPositionIds).filter(nonEmpty),
    });
    return { grant: mapGrant(next, next.approval_id ? await readApproval(tx, input.tenantId, next.approval_id) : null), idempotentReplay: false };
  });
}

export type ExpireGrantInput = { tenantId: string; grantId: string };

/** 内部到期扫描/单条到期：ACTIVE 且 expiresAt<=now → EXPIRED；幂等。 */
export async function expireGrant(
  pool: Pool,
  ctx: ApprovalCallerContext,
  input: ExpireGrantInput,
): Promise<{ grant: GrantView; idempotentReplay: boolean }> {
  return withTransaction(pool, async (tx) => {
    const loaded = await tx.query(
      'SELECT * FROM market_grant WHERE grant_id=$1 AND tenant_id=$2 FOR UPDATE',
      [input.grantId, input.tenantId],
    );
    const row = loaded.rows[0];
    if (!row) throw grantFail(404, 'GRANT_NOT_FOUND', 'grant not found');
    if (row.status === 'EXPIRED') return { grant: mapGrant(row), idempotentReplay: true };
    if (row.status !== 'ACTIVE') {
      throw grantFail(409, 'GRANT_NOT_ACTIVE', `grant status ${row.status} is not ACTIVE`, { status: row.status });
    }
    if (row.expires_at == null || ms(row.expires_at) > Date.now()) {
      throw grantFail(409, 'GRANT_NOT_EXPIRED', 'grant has no reached expiry yet');
    }
    const expired = await tx.query(
      `UPDATE market_grant SET status='EXPIRED', revision=revision+1, updated_at=now()
        WHERE grant_id=$1 AND tenant_id=$2 AND status='ACTIVE' AND revision=$3
        RETURNING *`,
      [input.grantId, input.tenantId, row.revision],
    );
    const next = expired.rows[0];
    if (!next) throw grantFail(409, 'GRANT_CONCURRENT_STATE', 'grant changed concurrently during expiry');
    // P1-6 / 契约 §2.5：Grant 到期 → 其 Subscription 同步 EXPIRED（同事务，读侧不再显示 ACTIVE）。
    const expiredSubscriptions = await tx.query(
      `UPDATE market_subscription SET status='EXPIRED', revision=revision+1, updated_at=now()
        WHERE tenant_id=$1 AND grant_id=$2 AND status IN ('PENDING','ACTIVE','SUSPENDED')
        RETURNING subscription_id`,
      [input.tenantId, input.grantId],
    );
    await grantAudit(tx, {
      actor: ctx.principalId, action: 'mkt.grant.manage', resource: `market:grant:${input.grantId}`,
      requestId: ctx.requestId ?? 'market-grant', reason: 'GRANT_EXPIRED',
      dataScope: {
        grantId: input.grantId, tenantId: input.tenantId, expiresAt: toIso(row.expires_at),
        expiredSubscriptions: expiredSubscriptions.rows.map((row: any) => String(row.subscription_id)),
      },
    });
    await enqueueOutbox(tx, 'market_grant', input.grantId, 'market.grant.expired.v1', {
      grantId: input.grantId, tenantId: input.tenantId, expiresAt: toIso(row.expires_at),
    });
    return { grant: mapGrant(next), idempotentReplay: false };
  });
}

// ============================ 读模型 ============================

export async function getGrant(
  db: GrantDb,
  input: { tenantId: string; grantId: string; now?: Date },
): Promise<GrantView | null> {
  const { rows } = await db.query('SELECT * FROM market_grant WHERE grant_id=$1 AND tenant_id=$2', [input.grantId, input.tenantId]);
  const row = rows[0];
  if (!row) return null;
  let approval: any = null;
  if (row.approval_id) {
    const approvalRows = (await db.query(
      'SELECT status, activation_state, decided_at FROM approvals WHERE id=$1 AND tenant_id=$2',
      [row.approval_id, input.tenantId],
    )).rows;
    approval = approvalRows[0] ?? null;
  }
  return mapGrant(row, approval, input.now ?? new Date());
}

export async function listGrants(
  db: GrantDb,
  input: {
    tenantId: string;
    status?: string | null;
    subjectOrgPositionId?: string | null;
    listingId?: string | null;
    cursor?: string | null;
    limit: number;
    now?: Date;
  },
): Promise<{ items: GrantView[]; nextCursor: string | null }> {
  if (input.status && !(GRANT_STATUSES as readonly string[]).includes(input.status)) {
    throw grantFail(400, 'GRANT_STATUS_INVALID', `status must be one of ${GRANT_STATUSES.join(', ')}`);
  }
  const args: unknown[] = [input.tenantId, input.limit + 1];
  let sql = 'SELECT * FROM market_grant WHERE tenant_id=$1';
  if (input.status === 'EXPIRED') {
    sql += " AND (status='EXPIRED' OR (status='ACTIVE' AND expires_at IS NOT NULL AND expires_at <= now()))";
  } else if (input.status) {
    args.push(input.status);
    sql += ` AND status=$${args.length}`;
  }
  if (input.subjectOrgPositionId) {
    args.push(input.subjectOrgPositionId);
    sql += ` AND subject_json->'orgPositionIds' ? $${args.length}`;
  }
  if (input.listingId) {
    args.push(input.listingId);
    sql += ` AND listing_id=$${args.length}`;
  }
  if (input.cursor) {
    args.push(input.cursor);
    sql += ` AND grant_id > $${args.length}`;
  }
  sql += ' ORDER BY grant_id LIMIT $2';
  const { rows } = await db.query(sql, args);
  const page = rows.slice(0, input.limit);
  const now = input.now ?? new Date();
  const approvals = new Map<string, any>();
  const approvalIds = page.map((row: any) => row.approval_id).filter(nonEmpty);
  if (approvalIds.length) {
    const { rows: approvalRows } = await db.query(
      'SELECT id, status, activation_state, decided_at FROM approvals WHERE tenant_id=$1 AND id = ANY($2::text[])',
      [input.tenantId, approvalIds],
    );
    for (const approval of approvalRows) approvals.set(approval.id, approval);
  }
  return {
    items: page.map((row: any) => mapGrant(row, row.approval_id ? approvals.get(row.approval_id) ?? null : null, now)),
    nextCursor: rows.length > input.limit ? page[page.length - 1].grant_id : null,
  };
}

/**
 * DELIV S3.1 上游投影：只返回权威存储里的 ACTIVE Grant，按 DELIV `UsageGrantSnapshot` 形状输出。
 * DELIV 不得再把请求体当 Grant（impl-review-2026-11-16 §5 P0-1）。
 */
export async function grantSnapshotForSession(
  db: GrantDb,
  input: { tenantId: string; grantId: string; now?: Date },
): Promise<GrantSessionSnapshot> {
  const now = input.now ?? new Date();
  const { rows } = await db.query('SELECT * FROM market_grant WHERE grant_id=$1 AND tenant_id=$2', [input.grantId, input.tenantId]);
  const row = rows[0];
  if (!row) throw grantFail(404, 'GRANT_NOT_FOUND', 'grant not found');
  const effective = effectiveGrantStatus(row, now);
  if (effective === 'REVOKED') throw grantFail(403, 'GRANT_REVOKED', 'grant is revoked');
  if (effective === 'EXPIRED') throw grantFail(403, 'GRANT_EXPIRED', 'grant is expired');
  if (effective !== 'ACTIVE') throw grantFail(403, 'GRANT_NOT_ACTIVE', `grant status ${effective} is not ACTIVE`);
  const capabilities = canonicalCapabilities(isObj(row.allowed_capabilities) ? row.allowed_capabilities as AllowedCapabilities : {});
  const subject = isObj(row.subject_json) ? row.subject_json : {};
  // P1-5：knowledge 非空才输出该键（历史 Grant 的快照形状逐字节不变；DELIV 以「未声明」处置 KNOWLEDGE Entry）。
  const allowedCapabilities: GrantSessionSnapshot['allowedCapabilities'] = {
    skills: capabilities.skills.map((item) => `${item.skillId}@${item.version}`),
    tools: capabilities.tools.map((item) => `${item.toolId}@${item.version}`),
    contexts: capabilities.contexts.map((item) => `${item.contextRef}@${item.version}`),
    dataScopes: [...capabilities.dataScopes],
  };
  if (capabilities.knowledge?.length) {
    allowedCapabilities.knowledge = capabilities.knowledge.map((item) => `${item.knowledgeId}@${item.version}`);
  }
  return {
    grantId: row.grant_id,
    tenantId: row.tenant_id,
    status: 'ACTIVE',
    subject: { type: 'ORG_POSITION', orgPositionIds: asArray(subject.orgPositionIds).filter(nonEmpty) },
    releaseId: row.release_id,
    releaseContentDigest: row.release_content_digest,
    allowedCapabilities,
    expiresAt: toIso(row.expires_at),
    revision: Number(row.revision ?? 1),
    capabilityDigest: row.capability_digest,
    revocationEpoch: Number(row.revocation_epoch ?? 0),
  };
}
