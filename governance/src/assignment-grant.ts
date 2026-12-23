/**
 * GAPC-P0-06：RuntimeAssignment 的 Grant 创建快照与观察投影（RUN 域）。
 *
 * 依据：
 *   - `.tasks/in-progress/AC-M3-CONTRACT/contract.md` §1.1/§1.2/§1.3/§4.2 R1–R13；
 *   - `docs/contracts/gapc-p0-05-decision-grant-authority.md` §4/§5（Grant 权威读取与字段映射）；
 *   - `docs/contracts/gapc-p0-06-assignment-grant-snapshot.md`。
 *
 * 边界：
 *   - 只读 Grant 行（经 P0-05 `readAuthoritativeGrant`）与 C Release / A Release 闭包；
 *     不写 `market_grant`、不写 Grant epoch、不改 C `market/grant.ts`；
 *   - `observed_grant_status` / `observed_grant_epoch` 只是 RUN 的观察投影，不是授权来源；
 *     授权唯一权威仍是 C 的 `market_grant` 行（B 在每次受保护调用读取）；
 *   - 创建时授权快照只写一次、事后不可改；换 Grant/主体必须新建 Assignment。
 */
import { digestContent } from './compiler.js';
import {
  grantCapabilityRefsOf,
  normalizeGrantCapabilities,
  evaluateGrantAuthority,
  readAuthoritativeGrant,
  type GrantAllowedCapabilities,
  type GrantAuthoritySnapshot,
} from './grant-authority.js';
import { rolePackageManifestIsAuthorityPinned, rereadPinnedRolePackageAuthority } from './role-package-authority.js';

type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

export const ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED = 'ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED';

/** 新写入路径要求非空的创建时快照列（AC-M3 §1.1）。旧行保持 NULL，不回填。 */
export const ASSIGNMENT_GRANT_SNAPSHOT_COLUMNS = Object.freeze([
  'grant_id',
  'grant_revision_at_create',
  'grant_epoch_at_create',
  'release_id',
  'release_content_digest',
  'tenant_id',
  'subject_type',
  'subject_id',
  'subject_digest',
  'scope_digest',
] as const);

export const ASSIGNMENT_DEPLOYABLE_RELEASE_STATUSES = Object.freeze([
  'APPROVED', 'CANARY', 'ONLINE_EVALUATING', 'ROLLOUT', 'ACTIVE',
] as const);

/**
 * R5 状态词表映射（单一映射，避免同层混用）。
 * 存储保持既有小写词表，新增 `draining` / `retired` 语义；旧值保留读兼容。
 * - PENDING：已创建未 READY，不接新任务
 * - READY：观测一致 + scope 匹配 + Grant 当前有效 ACTIVE
 * - DRAINING：Grant 不再有效 ACTIVE（或需停接新任务），投影不可接新任务
 * - RETIRED：不再接新工作，保留行，不 DELETE
 */
export const ASSIGNMENT_STATE_MAP = Object.freeze({
  PENDING: 'pending',
  READY: 'ready',
  DRAINING: 'draining',
  RETIRED: 'retired',
  DEPLOYING: 'deploying',
  PAUSED: 'paused',
  OFFLINE: 'offline',
  DRIFT: 'drift',
} as const);

const STATE_SEMANTICS_BY_STORED: Record<string, string> = {
  pending: 'PENDING',
  ready: 'READY',
  draining: 'DRAINING',
  retired: 'RETIRED',
  deploying: 'DEPLOYING',
  paused: 'PAUSED',
  offline: 'OFFLINE',
  drift: 'DRIFT',
};

/** 统一状态词表：输入大小写均归一为存储小写；未知值返回 null（fail-closed）。 */
export function normalizeAssignmentState(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const key = value.trim().toUpperCase();
  const mapped = (ASSIGNMENT_STATE_MAP as Record<string, string>)[key];
  return mapped && STATE_SEMANTICS_BY_STORED[mapped] ? mapped : null;
}

/** 读语义：存储小写 → 语义大写（旧值 `deploying/paused/offline/drift` 保留，不静默改名）。 */
export function assignmentStateSemantics(value: unknown): string | null {
  const normalized = normalizeAssignmentState(value);
  return normalized ? STATE_SEMANTICS_BY_STORED[normalized] ?? null : null;
}

/** 只有 READY 可接新任务；PENDING / DRAINING / RETIRED / drift 等均不可接。 */
export function assignmentStateAcceptsNewTasks(value: unknown): boolean {
  return normalizeAssignmentState(value) === 'ready';
}

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const isPlainObject = (value: unknown): value is Record<string, any> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function reject(status: number, code: string, message: string, details?: Record<string, unknown>): never {
  throw { status, code, message, ...(details ? { details } : {}) };
}

function isIntegerColumn(value: unknown): boolean {
  if (value === null || value === undefined || value === '') return false;
  const n = Number(value);
  return Number.isInteger(n);
}

/** 返回创建时快照缺失/非法的列（空数组表示完整）。 */
export function assignmentGrantSnapshotMissing(row: any): string[] {
  const missing: string[] = [];
  if (!isNonEmptyString(row?.grant_id)) missing.push('grant_id');
  if (!isIntegerColumn(row?.grant_revision_at_create)) missing.push('grant_revision_at_create');
  if (!isIntegerColumn(row?.grant_epoch_at_create)) missing.push('grant_epoch_at_create');
  if (!isNonEmptyString(row?.release_id)) missing.push('release_id');
  if (!isNonEmptyString(row?.release_content_digest)) missing.push('release_content_digest');
  if (!isNonEmptyString(row?.tenant_id)) missing.push('tenant_id');
  if (!isNonEmptyString(row?.subject_type)) missing.push('subject_type');
  if (!isNonEmptyString(row?.subject_id)) missing.push('subject_id');
  if (!isNonEmptyString(row?.subject_digest)) missing.push('subject_digest');
  if (!isNonEmptyString(row?.scope_digest)) missing.push('scope_digest');
  return missing;
}

/**
 * 旧无 grant_id / 缺快照列的行不得被当成已授权：抛统一错误码，调用方事务回滚、0 新行。
 */
export function assertAssignmentGrantSnapshotComplete(row: any, context: string): void {
  const missing = assignmentGrantSnapshotMissing(row);
  if (missing.length) {
    reject(409, ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED, `${context} requires a complete Assignment Grant snapshot (legacy rows without grant_id are not authorized)`, {
      assignmentId: row?.id ?? null,
      missing,
    });
  }
}

/** 从权威 Grant 快照读取服务端复制的岗位主体快照（不接受调用方自报岗位/用户 ID）。 */
export function grantSubjectPositionsOf(grant: GrantAuthoritySnapshot): string[] {
  if (grant.subjectType !== 'ORG_POSITION') {
    reject(409, 'ASSIGNMENT_SUBJECT_INVALID', 'Grant subject_type must be ORG_POSITION for a runtime assignment', {
      subjectType: grant.subjectType,
    });
  }
  if (!isNonEmptyString(grant.subjectDigest)) {
    reject(409, 'ASSIGNMENT_SUBJECT_INVALID', 'Grant subject_digest is missing; cannot store a server subject snapshot', {
      grantId: grant.grantId,
    });
  }
  const raw = Array.isArray(grant.subject?.orgPositionIds) ? grant.subject.orgPositionIds : [];
  const positions = [...new Set(raw.filter(isNonEmptyString).map((value) => value.trim()))].sort((a, b) => a.localeCompare(b, 'en'));
  if (!positions.length) {
    reject(409, 'ASSIGNMENT_SUBJECT_INVALID', 'Grant subject snapshot has no server-verified org position', {
      grantId: grant.grantId,
    });
  }
  return positions;
}

export interface AssignmentScopeResolution {
  scope: GrantAllowedCapabilities;
  scopeDigest: string;
}

/**
 * R3：`scope_digest` 是 Assignment 本次生效能力子集（`scope ⊆ grant.allowed_capabilities`）的规范摘要；
 * 不直接复制/混用 Grant 的 `capability_digest`（已授全部）。范围扩大即拒绝。
 */
export function resolveAssignmentScope(scopeInput: unknown, grant: GrantAuthoritySnapshot, hasScopeInput: boolean): AssignmentScopeResolution {
  if (hasScopeInput && scopeInput !== undefined && scopeInput !== null && !isPlainObject(scopeInput)) {
    reject(409, 'ASSIGNMENT_SCOPE_INVALID', 'scope must be a five-dimension capability object');
  }
  const scope = hasScopeInput && scopeInput !== undefined && scopeInput !== null
    ? normalizeGrantCapabilities(scopeInput)
    : normalizeGrantCapabilities(grant.allowedCapabilities);
  const allowedRefs = grantCapabilityRefsOf(normalizeGrantCapabilities(grant.allowedCapabilities));
  const scopeRefs = grantCapabilityRefsOf(scope);
  const dimensions = ['skills', 'tools', 'knowledge', 'contexts', 'dataScopes'] as const;
  for (const dimension of dimensions) {
    const allowed = new Set(allowedRefs[dimension]);
    const extra = scopeRefs[dimension].filter((item) => !allowed.has(item));
    if (extra.length) {
      reject(409, 'ASSIGNMENT_SCOPE_EXCEEDS_GRANT', `assignment ${dimension} must be a subset of grant.allowed_capabilities`, {
        dimension,
        extra,
      });
    }
  }
  // 关键：摘要从本次生效子集重新规范计算，不取 market_grant.capability_digest。
  return { scope, scopeDigest: digestContent(scope) };
}

export interface AssignmentHeartbeatScopeResult {
  ok: boolean;
  reason: string;
}

/**
 * 心跳 scope 匹配（失败关闭）：
 * - 同时提供 `scope` 与 `scopeDigest`/`observedScopeDigest`：必须满足
 *   `digest(规范 scope) == scopeDigest`、`scope ⊆ Grant 当前 allowed_capabilities`（权威 Grant 行）、
 *   且规范摘要与 Assignment 创建时 `scope_digest` 一致；
 * - 仅提供 `scope`：必须 `scope ⊆ Grant 当前 allowed_capabilities` 且规范摘要与快照一致；
 * - 仅提供 digest：必须与 Assignment `scope_digest` 一致（Grant ACTIVE + observed digest 由调用方另校验）；
 * - 均未提供（兼容既有 node-agent，本卡不改 node-agent）：沿用创建时已核验的 `scope_digest` 快照。
 * 任一不符返回 `ok=false` 与明确 reason，不置 READY。
 */
export function evaluateAssignmentHeartbeatScope(
  assignment: any,
  body: any,
  grant: GrantAuthoritySnapshot | null,
): AssignmentHeartbeatScopeResult {
  const expected = isNonEmptyString(assignment?.scope_digest) ? assignment.scope_digest.trim() : null;
  if (!expected) return { ok: false, reason: 'ASSIGNMENT_SCOPE_DIGEST_MISSING' };
  const hasScope = body?.scope !== undefined;
  const hasDigest = body?.scopeDigest !== undefined || body?.observedScopeDigest !== undefined;
  if (!hasScope && !hasDigest) return { ok: true, reason: 'SCOPE_UNREPORTED_USE_SNAPSHOT' };
  let direct: string | null = null;
  if (hasDigest) {
    direct = isNonEmptyString(body?.scopeDigest) ? body.scopeDigest.trim()
      : isNonEmptyString(body?.observedScopeDigest) ? body.observedScopeDigest.trim()
        : null;
    if (!direct) return { ok: false, reason: 'SCOPE_DIGEST_INVALID' };
  }
  if (!hasScope) {
    return direct === expected
      ? { ok: true, reason: 'SCOPE_DIGEST_MATCH' }
      : { ok: false, reason: 'SCOPE_DIGEST_MISMATCH' };
  }
  if (!isPlainObject(body.scope)) return { ok: false, reason: 'SCOPE_INVALID' };
  let normalized: GrantAllowedCapabilities;
  try {
    normalized = normalizeGrantCapabilities(body.scope);
  } catch {
    return { ok: false, reason: 'SCOPE_INVALID' };
  }
  const canonical = digestContent(normalized);
  if (hasDigest && canonical !== direct) return { ok: false, reason: 'SCOPE_DIGEST_MISMATCH' };
  if (!grant) return { ok: false, reason: 'GRANT_NOT_FOUND' };
  const allowedRefs = grantCapabilityRefsOf(normalizeGrantCapabilities(grant.allowedCapabilities));
  const scopeRefs = grantCapabilityRefsOf(normalized);
  const dimensions = ['skills', 'tools', 'knowledge', 'contexts', 'dataScopes'] as const;
  for (const dimension of dimensions) {
    const allowed = new Set(allowedRefs[dimension]);
    if (scopeRefs[dimension].some((item) => !allowed.has(item))) {
      return { ok: false, reason: 'SCOPE_EXCEEDS_GRANT' };
    }
  }
  if (canonical !== expected) return { ok: false, reason: 'SCOPE_MISMATCH' };
  return { ok: true, reason: 'SCOPE_MATCH' };
}

/** 兼容旧调用：只返回布尔值（不再吞掉 reason 的场景请用 evaluateAssignmentHeartbeatScope）。 */
export function assignmentHeartbeatScopeMatches(
  assignment: any,
  body: any,
  grant: GrantAuthoritySnapshot | null = null,
): boolean {
  return evaluateAssignmentHeartbeatScope(assignment, body, grant).ok;
}

/**
 * TaskRun 创建/调度（含 start）前当次回读权威 Grant（P0-05 只读 helper）：
 * - Grant 不存在/跨租户/非 ACTIVE/已过期/未生效 → 拒绝（ASSIGNMENT_GRANT_*，0 新行）；
 * - Grant 当前行与 Assignment 创建快照的 grant_id/tenant/release/digest/subject 不一致 → 拒绝；
 * 不等下一次心跳投影，也不把 Assignment 上次心跳的 ready/draining 当作授权依据。
 */
export async function assertAssignmentGrantAuthoritativeForTask(
  db: Db,
  assignment: any,
  tenantId: string,
  now: Date = new Date(),
): Promise<GrantAuthoritySnapshot> {
  const grantId = isNonEmptyString(assignment?.grant_id) ? assignment.grant_id.trim() : '';
  if (!grantId) {
    reject(409, ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED, 'assignment has no Grant snapshot (legacy row without grant_id is not authorized)', {
      assignmentId: assignment?.id ?? null,
    });
  }
  const expectedTenant = isNonEmptyString(tenantId) ? tenantId.trim() : '';
  const snapshotTenant = isNonEmptyString(assignment?.tenant_id) ? assignment.tenant_id.trim() : '';
  if (!expectedTenant || snapshotTenant !== expectedTenant) {
    reject(409, 'ASSIGNMENT_GRANT_SNAPSHOT_MISMATCH', 'assignment Grant snapshot tenant does not match the server tenant', {
      assignmentId: assignment?.id ?? null,
    });
  }
  const grant = await readAuthoritativeGrant(db, { grantId, tenantId: expectedTenant, now });
  const evaluation = evaluateGrantAuthority(grant, { expectedTenantId: expectedTenant, now });
  if (!grant || !evaluation.valid) assignmentGrantFailure(grant, evaluation);
  const mismatches: string[] = [];
  if (grant.grantId !== grantId) mismatches.push('grant_id');
  if (grant.tenantId !== snapshotTenant) mismatches.push('tenant_id');
  if (grant.releaseId !== assignment.release_id) mismatches.push('release_id');
  if (grant.releaseContentDigest !== assignment.release_content_digest) mismatches.push('release_content_digest');
  if (grant.subjectType !== assignment.subject_type) mismatches.push('subject_type');
  if (grant.subjectDigest !== assignment.subject_digest) mismatches.push('subject_digest');
  const positions = Array.isArray(grant.subject?.orgPositionIds) ? grant.subject.orgPositionIds : [];
  if (isNonEmptyString(assignment?.subject_id) && !positions.includes(assignment.subject_id.trim())) {
    mismatches.push('subject_id');
  }
  if (mismatches.length) {
    reject(409, 'ASSIGNMENT_GRANT_SNAPSHOT_MISMATCH', 'assignment Grant snapshot no longer matches the authoritative Grant row', {
      assignmentId: assignment?.id ?? null,
      mismatches,
    });
  }
  return grant;
}

/** 授权失效错误码集合（TaskRun 创建/调度/启动拒绝后可据此触发 DRAINING 投影）。 */
export const ASSIGNMENT_GRANT_INVALID_ERROR_CODES = Object.freeze([
  'ASSIGNMENT_GRANT_REVOKED',
  'ASSIGNMENT_GRANT_EXPIRED',
  'ASSIGNMENT_GRANT_NOT_ACTIVE',
  'ASSIGNMENT_GRANT_NOT_FOUND',
] as const);

export function isAssignmentGrantInvalidErrorCode(code: unknown): boolean {
  return typeof code === 'string'
    && (ASSIGNMENT_GRANT_INVALID_ERROR_CODES as readonly string[]).includes(code);
}

export interface GrantAssignmentDrainResult {
  grantId: string;
  tenantId: string;
  /** 权威 Grant 行按当前时刻是否仍有效 ACTIVE。 */
  grantValid: boolean;
  reasonCode: string;
  policyId: string | null;
  observedGrantStatus: string | null;
  observedGrantEpoch: number | null;
  drainedIds: string[];
}

/**
 * GAPC-P0-07（RUN 侧，AC-M3 §2.1/§2.3）：按 `assignment.grant_id = 权威 grant_id` 过滤，
 * 把不再有效 ACTIVE 的 Grant 对应 Assignment 置 `draining` / `accept_new_tasks=false`。
 *
 * 约束：
 * - 只更新投影列（`state`/`accept_new_tasks`/`observed_accept_new_tasks`/`observed_grant_status`/
 *   `observed_grant_epoch`/`last_error`/`updated_at`）；**创建时快照列不变**；`retired` 状态保留。
 * - 只读 C 的 `market_grant` 权威行（经 P0-05 `readAuthoritativeGrant`），不写 `market_grant`。
 * - Grant 仍有效 ACTIVE 时不改任何行；读取失败向上抛（调用方失败关闭）。
 * - 同租户 + grant_id 过滤；其他 Grant 的 Assignment 不受影响。
 */
export async function drainAssignmentsForGrant(
  db: Db,
  input: {
    tenantId: string;
    grantId: string;
    now?: Date;
    /** 心跳等已自行更新当前行的调用方可排除当前行，避免覆盖其观测/错误字段。 */
    excludeAssignmentIds?: readonly string[];
  },
): Promise<GrantAssignmentDrainResult> {
  const tenantId = isNonEmptyString(input?.tenantId) ? input.tenantId.trim() : '';
  const grantId = isNonEmptyString(input?.grantId) ? input.grantId.trim() : '';
  if (!tenantId || !grantId) {
    reject(400, 'ASSIGNMENT_GRANT_DRAIN_FIELDS_REQUIRED', 'tenantId and grantId are required to drain grant assignments');
  }
  const now = input.now instanceof Date ? input.now : new Date();
  const grant = await readAuthoritativeGrant(db, { grantId, tenantId, now });
  const evaluation = evaluateGrantAuthority(grant, { expectedTenantId: tenantId, now });
  if (evaluation.valid) {
    return {
      grantId,
      tenantId,
      grantValid: true,
      reasonCode: evaluation.reasonCode,
      policyId: evaluation.policyId,
      observedGrantStatus: grant?.effectiveStatus ?? null,
      observedGrantEpoch: grant?.revocationEpoch ?? null,
      drainedIds: [],
    };
  }
  const observedGrantStatus = grant ? grant.effectiveStatus : null;
  const observedGrantEpoch = grant ? grant.revocationEpoch : null;
  const excluded = [...new Set((input.excludeAssignmentIds ?? []).filter(isNonEmptyString).map((id) => id.trim()))];
  const values: unknown[] = [grantId, tenantId, observedGrantStatus, observedGrantEpoch, evaluation.reasonCode];
  let sql = `UPDATE runtime_assignments
      SET state = CASE WHEN state = 'retired' THEN 'retired' ELSE 'draining' END,
          accept_new_tasks = false,
          observed_accept_new_tasks = false,
          observed_grant_status = $3,
          observed_grant_epoch = $4,
          last_error = $5,
          updated_at = now()
    WHERE grant_id = $1 AND tenant_id = $2`;
  if (excluded.length) {
    values.push(excluded);
    sql += ` AND NOT (id = ANY($${values.length}::text[]))`;
  }
  sql += ' RETURNING id';
  const { rows } = await db.query(sql, values);
  return {
    grantId,
    tenantId,
    grantValid: false,
    reasonCode: evaluation.reasonCode,
    policyId: evaluation.policyId,
    observedGrantStatus,
    observedGrantEpoch,
    drainedIds: rows.map((row: any) => String(row.id)),
  };
}

/** GAPC-P0-07 同步/撤权事件对账入口别名（outbox/同步消费者按 grant_id 对账时调用）。 */
export const reconcileAssignmentsForGrant = drainAssignmentsForGrant;

/**
 * Fleet 报告/同步触发：按 runtime_instance 下所有带 Grant 快照的 Assignment 逐个 grant_id 对账，
 * 仅对不再有效 ACTIVE 的 Grant 触发 DRAINING 投影（有效 Grant 不改任何行）。
 */
export async function reconcileAssignmentsForInstance(
  db: Db,
  input: { runtimeInstanceId: string; now?: Date },
): Promise<GrantAssignmentDrainResult[]> {
  const runtimeInstanceId = isNonEmptyString(input?.runtimeInstanceId) ? input.runtimeInstanceId.trim() : '';
  if (!runtimeInstanceId) {
    reject(400, 'ASSIGNMENT_RECONCILE_FIELDS_REQUIRED', 'runtimeInstanceId is required to reconcile assignments');
  }
  const { rows } = await db.query(
    `SELECT DISTINCT a.grant_id, n.tenant_id
       FROM runtime_assignments a
       JOIN runtime_instance ri ON ri.id = a.runtime_instance_id
       JOIN node n ON n.id = ri.node_id
      WHERE a.runtime_instance_id = $1
        AND a.grant_id IS NOT NULL
      ORDER BY a.grant_id`,
    [runtimeInstanceId],
  );
  const results: GrantAssignmentDrainResult[] = [];
  for (const row of rows) {
    results.push(await drainAssignmentsForGrant(db, {
      tenantId: String(row.tenant_id ?? ''),
      grantId: String(row.grant_id ?? ''),
      now: input.now,
    }));
  }
  return results;
}

export interface AssignmentReleaseAuthorityRow {
  id: string;
  status: string;
  content_digest: string | null;
  artifact_id: string;
  role_package_id: string;
  artifact_content_digest: string | null;
  role_id: string;
  role_package_content_digest: string | null;
  dependency_manifest: unknown;
  owner_tenant_id: string;
}

/** T0：回读 C Release 行（package_release → build_artifact → role_package → role_definition）。只读。 */
export async function loadAssignmentReleaseAuthority(db: Db, releaseId: string): Promise<AssignmentReleaseAuthorityRow | null> {
  if (!isNonEmptyString(releaseId)) return null;
  const { rows } = await db.query(
    `SELECT pr.id, pr.status, pr.content_digest, pr.artifact_id,
            ba.role_package_id, ba.content_digest AS artifact_content_digest,
            rp.role_id, rp.content_digest AS role_package_content_digest, rp.dependency_manifest,
            rd.tenant_id AS owner_tenant_id
       FROM package_release pr
       JOIN build_artifact ba ON ba.id = pr.artifact_id
       JOIN role_package rp ON rp.id = ba.role_package_id
       JOIN role_definition rd ON rd.id = rp.role_id
      WHERE pr.id = $1`,
    [releaseId],
  );
  return (rows[0] as AssignmentReleaseAuthorityRow | undefined) ?? null;
}

/** Grant 失效映射为 Assignment 创建路径的明确错误码（不泄露另一租户对象）。 */
export function assignmentGrantFailure(grant: GrantAuthoritySnapshot | null, evaluation: ReturnType<typeof evaluateGrantAuthority>): never {
  if (!grant || evaluation.reasonCode === 'GRANT_NOT_FOUND') {
    reject(404, 'ASSIGNMENT_GRANT_NOT_FOUND', 'authoritative grant not found for this tenant', { claimedDigestAccepted: false });
  }
  if (evaluation.reasonCode === 'GRANT_REVOKED') {
    reject(409, 'ASSIGNMENT_GRANT_REVOKED', 'authoritative grant is revoked', {
      grantId: grant.grantId, status: grant.effectiveStatus, revocationEpoch: grant.revocationEpoch,
    });
  }
  if (evaluation.reasonCode === 'GRANT_EXPIRED') {
    reject(409, 'ASSIGNMENT_GRANT_EXPIRED', 'authoritative grant is expired or outside its validity window', {
      grantId: grant.grantId, status: grant.effectiveStatus, expiresAt: grant.expiresAt,
    });
  }
  if (evaluation.reasonCode === 'GRANT_TENANT_REQUIRED') {
    reject(409, 'ASSIGNMENT_GRANT_TENANT_REQUIRED', 'instance tenant is required to read the authoritative grant');
  }
  reject(409, 'ASSIGNMENT_GRANT_NOT_ACTIVE', 'authoritative grant is not ACTIVE', {
    grantId: grant.grantId, status: grant.effectiveStatus, effectiveAt: grant.effectiveAt, expiresAt: grant.expiresAt,
  });
}

/**
 * T0：在同一事务内回读权威 Grant 行、校验 ACTIVE/期限/租户、C Release 行 digest 对齐与 A Release 闭包。
 * 返回权威 Grant 快照；任一不符抛结构化错误，调用方回滚（0 新行）。
 */
export async function readAndVerifyAssignmentGrant(
  db: Db,
  input: { grantId: string; tenantId: string; now?: Date },
): Promise<{ grant: GrantAuthoritySnapshot; release: AssignmentReleaseAuthorityRow }> {
  const now = input.now instanceof Date ? input.now : new Date();
  const grant = await readAuthoritativeGrant(db, { grantId: input.grantId, tenantId: input.tenantId, now });
  const evaluation = evaluateGrantAuthority(grant, { expectedTenantId: input.tenantId, now });
  if (!evaluation.valid || !grant) assignmentGrantFailure(grant, evaluation);

  const release = await loadAssignmentReleaseAuthority(db, grant.releaseId);
  if (!release) {
    reject(404, 'ASSIGNMENT_RELEASE_NOT_FOUND', 'the release pinned by the authoritative grant does not exist', {
      grantId: grant.grantId, releaseId: grant.releaseId,
    });
  }
  if (release.owner_tenant_id !== input.tenantId) {
    reject(409, 'ASSIGNMENT_RELEASE_AUTHORITY_MISMATCH', 'the release pinned by the grant belongs to another tenant', {
      grantId: grant.grantId,
    });
  }
  if (!ASSIGNMENT_DEPLOYABLE_RELEASE_STATUSES.includes(release.status as (typeof ASSIGNMENT_DEPLOYABLE_RELEASE_STATUSES)[number])) {
    reject(409, 'ASSIGNMENT_RELEASE_NOT_DEPLOYABLE', `release ${release.id} is not approved for deployment`, {
      releaseId: release.id, releaseStatus: release.status,
    });
  }
  if (!isNonEmptyString(release.content_digest) || release.content_digest !== grant.releaseContentDigest) {
    reject(409, 'ASSIGNMENT_RELEASE_DIGEST_MISMATCH', 'grant release_content_digest does not match the C Release row digest', {
      grantId: grant.grantId,
      releaseId: release.id,
    });
  }
  if (!isNonEmptyString(release.artifact_content_digest) || release.artifact_content_digest !== release.content_digest) {
    reject(409, 'ASSIGNMENT_RELEASE_DIGEST_MISMATCH', 'C Release digest does not match its BuildArtifact digest', {
      releaseId: release.id,
    });
  }
  // A Release 闭包：RolePackage 必须按 P0-02 钉住 A Release，并在本事务内再经 P0-01 回读核对。
  if (!rolePackageManifestIsAuthorityPinned(release.dependency_manifest)) {
    reject(409, 'ASSIGNMENT_RELEASE_AUTHORITY_MISMATCH', 'release role package has no authority-pinned A Release closure', {
      releaseId: release.id,
    });
  }
  try {
    const reread = await rereadPinnedRolePackageAuthority(db, {
      role_id: release.role_id,
      dependency_manifest: release.dependency_manifest,
    });
    if (!reread || !Array.isArray(reread.dependencyManifest.entries) || reread.dependencyManifest.entries.length === 0) {
      reject(409, 'ASSIGNMENT_RELEASE_AUTHORITY_MISMATCH', 'release role package A Release closure did not reread', {
        releaseId: release.id,
      });
    }
  } catch (error: any) {
    if (error?.code === 'ASSIGNMENT_RELEASE_AUTHORITY_MISMATCH') throw error;
    reject(409, 'ASSIGNMENT_RELEASE_AUTHORITY_MISMATCH', 'release role package A Release closure failed authoritative reread', {
      releaseId: release.id,
      causeCode: typeof error?.code === 'string' ? error.code : null,
    });
  }
  return { grant, release };
}
