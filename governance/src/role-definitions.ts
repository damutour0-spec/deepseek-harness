/**
 * EAAGP-002 B 阶段（非闭包增量）：RoleDefinition definitionJson／revision／If-Match／409／编辑器 API／审计。
 *
 * 边界（依据 .tasks/review/EAAGP-002/s0-c06-ast-closure.md §4.3「B. 非闭包增量」）：
 *   - 只做不依赖 AST 闭包字段的增量；**不创建 closure／frozen／packageDigest 列，不做真实冻结**，
 *     不调用 resolveRoleClosure，不生成 RolePackage；
 *   - mock 闭包只存在于 test/fixtures/rbr-mock-closure.mjs 与 E0 契约测试，绝不进入生产路径；
 *   - 不修改 governance/src/v1.ts、assets.ts、asset-production.ts（001 S1 并行单写者）。
 *
 * 设计依据：architecture-design-package.md §4.1／§8.1／§10.2／§15.1；data-structures.md §2.1；
 *   data-contracts.schema.json `$defs.roleDefinition`。
 *
 * 本阶段路由：
 *   POST /api/v1/role-definitions      B 阶段创建入口（设计 §10.2 的 POST /api/v1/roles 仍由 v1.ts 的
 *                                      001 单写者持有；为避免并行改同一文件与重复路由，本模块使用隔离路径，
 *                                      详见 .tasks/review/EAAGP-002/b-phase-implementation.md）。
 *   GET  /api/v1/roles/:id             读取定义、revision、definitionDigest；返回 ETag（支持 If-None-Match 304）。
 *   PUT  /api/v1/roles/:id             全量编辑；If-Match／expectedRevision CAS；409 REVISION_CONFLICT + fieldDiff。
 *   GET  /api/v1/roles/:id/revisions   append-only revision 历史。
 *
 * 审计（authz_log）：rbr.role.read／rbr.role.create／rbr.role.update。
 *   写路径审计与业务写入同一事务；审计写失败回滚并返回 503 AUTHZ_AUDIT_UNAVAILABLE（fail-closed）。
 *   读路径审计 best-effort，不因审计不可用阻断读取。
 *
 * 权限：B 阶段只有本地租户守卫 + owner／platform-admin／tenant-admin 写守卫；SEC PDP 与 authzDecisionId
 *   接线不在 B（NOT RUN），data_scope.authorization 明确标 LOCAL_TENANT_GUARD。
 *
 * 未实现（NOT RUN）：Idempotency-Key 六段键、Outbox 事件、SEC PDP、AST 闭包冻结（C 阶段）、
 *   RolePackage 不可变、浏览器编辑器（console 未改）。
 */
import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { singleTenant } from './fleet-auth.js';

export const ROLE_DEFINITION_ROUTE = '/api/v1/roles';
/** B 阶段隔离创建入口；不占用 v1.ts 的 POST /api/v1/roles。 */
export const ROLE_DEFINITION_CREATE_ROUTE = '/api/v1/role-definitions';
export const ROLE_DEFINITION_STATUSES = ['DRAFT', 'ACTIVE', 'ARCHIVED'] as const;
export type RoleDefinitionStatus = (typeof ROLE_DEFINITION_STATUSES)[number];

/** 设计 Schema `$defs.roleDefinition` 的全部顶层字段。 */
export const ROLE_DEFINITION_SCHEMA_FIELDS = [
  'id', 'tenantId', 'roleKey', 'revision', 'name', 'description', 'ownerPrincipalId',
  'responsibility', 'inputSchemaRef', 'outputSchemaRef', 'assetRequirements', 'orchestration',
  'permissionPolicyRef', 'contextPolicy', 'modelPolicy', 'quotaPolicy', 'evaluationPolicy',
  'acceptancePolicy', 'status', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy',
] as const;

/** 服务端生成、客户端不可修改的字段。 */
export const ROLE_DEFINITION_SERVER_FIELDS = [
  'id', 'tenantId', 'revision', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy',
] as const;

/** 客户端可编辑的字段（服务端字段之外）。 */
export const ROLE_DEFINITION_EDITABLE_FIELDS = ROLE_DEFINITION_SCHEMA_FIELDS.filter(
  (field) => !(ROLE_DEFINITION_SERVER_FIELDS as readonly string[]).includes(field),
);

const ALLOWED_FIELDS = new Set<string>(ROLE_DEFINITION_SCHEMA_FIELDS);
const OBJECT_POLICY_FIELDS = [
  'responsibility', 'inputSchemaRef', 'outputSchemaRef', 'orchestration', 'permissionPolicyRef',
  'contextPolicy', 'modelPolicy', 'quotaPolicy', 'evaluationPolicy', 'acceptancePolicy',
] as const;

const AUTHZ_LOG_INSERT = 'INSERT INTO authz_log (user_id, resource, action, data_scope, allowed) VALUES ($1,$2,$3,$4,$5)';

// ============================================================ 身份 / 审计

type Auth = {
  userId?: string; roles?: string[]; tenantIds?: string[]; defaultTenantId?: string | null;
  serviceId?: string; serviceTenantId?: string; nodeId?: string; tenantId?: string; nodeEnrollment?: boolean;
};

interface Denial { status: 400 | 401 | 403 | 404; code: string; message: string; }

interface AuditRecord {
  actor: string; resource: string; action: string; requestId: string;
  reason: string; allowed: boolean; dataScope?: Record<string, unknown>;
}

class AuditUnavailableError extends Error {
  constructor() {
    super('authorization audit unavailable');
    this.name = 'AuditUnavailableError';
  }
}

const authDisabled = () => process.env.AUTH_DISABLED === 'true';
const authOf = (req: FastifyRequest): Auth => ((req as any).auth ?? {}) as Auth;
const requestIdOf = (req: FastifyRequest) => String((req as any).id ?? 'role-definition');

export function roleDefinitionActor(auth: Auth | undefined): string {
  if (auth?.userId) return String(auth.userId);
  if (auth?.serviceId) return `service:${auth.serviceId}`;
  if (auth?.nodeId) return `node:${auth.nodeId}`;
  return authDisabled() ? 'dev' : 'anonymous';
}

function actorOf(req: FastifyRequest): string {
  return roleDefinitionActor(authOf(req));
}

async function writeAudit(db: Pick<Pool, 'query'> | Pick<PoolClient, 'query'>, record: AuditRecord): Promise<boolean> {
  try {
    await db.query(AUTHZ_LOG_INSERT, [
      record.actor,
      record.resource,
      record.action,
      JSON.stringify({
        requestId: record.requestId,
        reason: record.reason,
        authorization: 'LOCAL_TENANT_GUARD',
        authzDecisionId: null,
        dataScope: record.dataScope ?? {},
      }),
      record.allowed,
    ]);
    return true;
  } catch {
    return false;
  }
}

function auditRecord(
  req: FastifyRequest,
  action: string,
  allowed: boolean,
  reason: string,
  roleId: string,
  dataScope?: Record<string, unknown>,
): AuditRecord {
  return {
    actor: actorOf(req),
    resource: `role_definition:${roleId}`,
    action,
    requestId: requestIdOf(req),
    reason,
    allowed,
    dataScope,
  };
}

/**
 * 对象级租户守卫：跨租户一律 404（不泄露对象存在性）；node 身份不得读写 RoleDefinition。
 * AUTH_DISABLED 口径与 fleet-auth.ts 一致：跳过租户成员资格比较。
 */
function roleTenantGuard(req: FastifyRequest, tenantId: string): Denial | null {
  if (authDisabled()) return null;
  const auth = authOf(req);
  if (auth.nodeId || auth.nodeEnrollment) {
    return { status: 403, code: 'NODE_IDENTITY_NOT_ALLOWED', message: 'node identities cannot access RoleDefinition objects' };
  }
  if (auth.serviceId) {
    const serviceTenant = auth.serviceTenantId ?? process.env.SERVICE_TENANT_ID ?? 'default';
    return serviceTenant === tenantId
      ? null
      : { status: 404, code: 'ROLE_NOT_FOUND', message: 'role definition not found' };
  }
  if (!auth.userId) {
    return { status: 401, code: 'AUTHENTICATION_REQUIRED', message: 'an authenticated human principal is required' };
  }
  const tenantIds = Array.isArray(auth.tenantIds) ? auth.tenantIds : [];
  return tenantIds.includes(tenantId)
    ? null
    : { status: 404, code: 'ROLE_NOT_FOUND', message: 'role definition not found' };
}

/**
 * B 阶段写守卫：platform-admin／tenant-admin／RoleDefinition owner。
 * 这不是 SEC PDP；目标态必须换成 `rbr.role.update` Action 的权威 Decision（C 阶段／SEC 接线）。
 */
function roleWriteGuard(req: FastifyRequest, row: { owner?: string | null }): Denial | null {
  if (authDisabled()) return null;
  const auth = authOf(req);
  if (auth.nodeId || auth.serviceId) {
    return { status: 403, code: 'ROLE_WRITE_DENIED', message: 'RoleDefinition edits require a human principal' };
  }
  if (!auth.userId) {
    return { status: 401, code: 'AUTHENTICATION_REQUIRED', message: 'an authenticated human principal is required' };
  }
  const roles = (Array.isArray(auth.roles) ? auth.roles : []).map((role) => String(role).trim().toLowerCase());
  if (roles.includes('admin') || roles.includes('tenant-admin')) return null;
  if (row.owner && row.owner === auth.userId) return null;
  return {
    status: 403,
    code: 'ROLE_EDIT_DENIED',
    message: 'only a platform/tenant administrator or the role owner may edit this RoleDefinition',
  };
}

function roleCreateGuard(req: FastifyRequest): Denial | null {
  if (authDisabled()) return null;
  const auth = authOf(req);
  if (auth.nodeId || auth.serviceId) {
    return { status: 403, code: 'ROLE_WRITE_DENIED', message: 'RoleDefinition creation requires a human principal' };
  }
  if (!auth.userId) {
    return { status: 401, code: 'AUTHENTICATION_REQUIRED', message: 'an authenticated human principal is required' };
  }
  return null;
}

// ============================================================ canonical / digest

function compareCodePoints(a: string, b: string): number {
  const left = Array.from(a);
  const right = Array.from(b);
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const l = left[index]!.codePointAt(0)!;
    const r = right[index]!.codePointAt(0)!;
    if (l !== r) return l - r;
  }
  return left.length - right.length;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * canonical JSON（C-06 §2.3）：UTF-8；对象 key 按 Unicode code point 升序；无空格；数组保持给定顺序。
 * 数字使用 JSON.stringify 的规范形式；对象中的 undefined 省略；数组中的 undefined 记 null。
 */
export function canonicalizeJson(value: unknown): string {
  if (value === null) return 'null';
  const kind = typeof value;
  if (kind === 'string') return JSON.stringify(value);
  if (kind === 'boolean') return value ? 'true' : 'false';
  if (kind === 'number') {
    if (!Number.isFinite(value as number)) throw new TypeError('canonical JSON does not support non-finite numbers');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalizeJson(item))).join(',')}]`;
  }
  if (kind === 'object' && isPlainObject(value)) {
    const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort(compareCodePoints);
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalizeJson(value[key])}`).join(',')}}`;
  }
  throw new TypeError(`canonical JSON cannot encode ${kind}`);
}

/** `sha256:` + canonical JSON 的 SHA-256（lowercase hex）。 */
export function sha256CanonicalDigest(value: unknown): string {
  return `sha256:${createHash('sha256').update(canonicalizeJson(value), 'utf8').digest('hex')}`;
}

/** RoleDefinition 定义快照 digest：只覆盖客户端可编辑定义（不含 revision／时间戳等服务端字段）。 */
export function definitionDigestOf(definition: unknown): string {
  return sha256CanonicalDigest(definition);
}

// ============================================================ status / validation

export function normalizeRoleDefinitionStatus(value: unknown): RoleDefinitionStatus | null {
  if (typeof value !== 'string') return null;
  const upper = value.trim().toUpperCase();
  return (ROLE_DEFINITION_STATUSES as readonly string[]).includes(upper) ? (upper as RoleDefinitionStatus) : null;
}

export interface RoleDefinitionValidationOk {
  ok: true;
  definition: Record<string, unknown>;
  name: string;
  description: string;
  roleKey: string;
  ownerPrincipalId: string | null;
  status: RoleDefinitionStatus;
  submittedRevision: number | null;
}
export interface RoleDefinitionValidationFailure {
  ok: false;
  code: 'ROLE_DEFINITION_INVALID' | 'ROLE_DEFINITION_IMMUTABLE_FIELD' | 'REVISION_CONFLICT';
  message: string;
  details?: Record<string, unknown>;
}
export type RoleDefinitionValidation = RoleDefinitionValidationOk | RoleDefinitionValidationFailure;

interface PreviousDefinition {
  id: string; tenantId: string; revision: number;
  description?: string | null; owner?: string | null; status?: string | null;
}

function invalid(message: string, details?: Record<string, unknown>): RoleDefinitionValidationFailure {
  return { ok: false, code: 'ROLE_DEFINITION_INVALID', message, ...(details ? { details } : {}) };
}

/**
 * B 阶段 RoleDefinition 校验（最小集，不是完整 JSON Schema）：
 *   - 顶层字段必须属于 `$defs.roleDefinition`；未知字段 422（Schema additionalProperties=false）；
 *   - name／roleKey 必填；status ∈ DRAFT/ACTIVE/ARCHIVED（历史小写值归一化）；
 *   - id／tenantId／revision 是服务端字段：与当前值不同即拒绝（revision 冲突返回 409 码）；
 *   - 其余服务端字段（createdAt/createdBy/updatedAt/updatedBy）忽略，由列投影生成。
 * 完整 JSON Schema（嵌套 required/pattern）留给 C 阶段冻结前校验；本阶段只服务编辑器保存。
 */
export function validateRoleDefinition(raw: unknown, previous?: PreviousDefinition): RoleDefinitionValidation {
  if (!isPlainObject(raw)) return invalid('definitionJson must be a JSON object');
  const unknownFields = Object.keys(raw).filter((key) => !ALLOWED_FIELDS.has(key)).sort(compareCodePoints);
  if (unknownFields.length) return invalid(`unsupported definitionJson field(s): ${unknownFields.join(', ')}`, { fields: unknownFields });

  if (previous) {
    if (raw.id !== undefined && raw.id !== previous.id) {
      return { ok: false, code: 'ROLE_DEFINITION_IMMUTABLE_FIELD', message: 'definitionJson.id is server-managed and cannot change', details: { field: 'id' } };
    }
    if (raw.tenantId !== undefined && raw.tenantId !== previous.tenantId) {
      return { ok: false, code: 'ROLE_DEFINITION_IMMUTABLE_FIELD', message: 'definitionJson.tenantId is server-managed and cannot change', details: { field: 'tenantId' } };
    }
  }

  let submittedRevision: number | null = null;
  if (raw.revision !== undefined) {
    if (!Number.isInteger(raw.revision) || (raw.revision as number) < 1) return invalid('definitionJson.revision must be a positive integer');
    submittedRevision = raw.revision as number;
    if (previous && submittedRevision !== previous.revision) {
      return {
        ok: false,
        code: 'REVISION_CONFLICT',
        message: 'definitionJson.revision does not match the current revision',
        details: { currentRevision: previous.revision, submittedRevision },
      };
    }
  }

  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name) return invalid('definitionJson.name is required');
  const roleKey = typeof raw.roleKey === 'string' ? raw.roleKey.trim() : '';
  if (!roleKey) return invalid('definitionJson.roleKey is required');
  if (roleKey.length > 200 || /\s/.test(roleKey)) return invalid('definitionJson.roleKey must be 1..200 characters without whitespace');
  if (raw.description !== undefined && typeof raw.description !== 'string') return invalid('definitionJson.description must be a string');
  if (raw.ownerPrincipalId !== undefined && (typeof raw.ownerPrincipalId !== 'string' || !raw.ownerPrincipalId.trim())) {
    return invalid('definitionJson.ownerPrincipalId must be a non-empty string');
  }
  if (raw.status !== undefined && normalizeRoleDefinitionStatus(raw.status) === null) {
    return invalid('definitionJson.status must be one of DRAFT, ACTIVE, ARCHIVED');
  }
  for (const field of OBJECT_POLICY_FIELDS) {
    if (raw[field] !== undefined && !isPlainObject(raw[field])) return invalid(`definitionJson.${field} must be an object`);
  }
  if (raw.assetRequirements !== undefined) {
    if (!Array.isArray(raw.assetRequirements)) return invalid('definitionJson.assetRequirements must be an array');
    for (const requirement of raw.assetRequirements) {
      if (!isPlainObject(requirement)) return invalid('each definitionJson.assetRequirements entry must be an object');
    }
  }

  const status = raw.status === undefined
    ? (normalizeRoleDefinitionStatus(previous?.status) ?? 'DRAFT')
    : normalizeRoleDefinitionStatus(raw.status)!;
  const description = typeof raw.description === 'string' ? raw.description : (previous?.description ?? '');
  const ownerPrincipalId = raw.ownerPrincipalId === undefined
    ? (typeof previous?.owner === 'string' && previous.owner ? previous.owner : null)
    : String(raw.ownerPrincipalId).trim();

  const definition: Record<string, unknown> = { roleKey, name, description, status };
  if (ownerPrincipalId) definition.ownerPrincipalId = ownerPrincipalId;
  for (const field of OBJECT_POLICY_FIELDS) {
    if (raw[field] !== undefined) definition[field] = raw[field];
  }
  if (raw.assetRequirements !== undefined) definition.assetRequirements = raw.assetRequirements;

  return { ok: true, definition, name, description, roleKey, ownerPrincipalId, status, submittedRevision };
}

// ============================================================ body / If-Match / ETag

export interface ExtractedDefinitionBodyOk {
  ok: true;
  definition: unknown;
  expectedRevision: number | null;
  definitionDigest: string | null;
}
export interface ExtractedDefinitionBodyFailure {
  ok: false;
  status: 400 | 422;
  code: string;
  message: string;
}
export type ExtractedDefinitionBody = ExtractedDefinitionBodyOk | ExtractedDefinitionBodyFailure;

/**
 * body 支持两种形态：
 *   1) `{ definitionJson: {...}, expectedRevision?, definitionDigest? }`（编辑器显式形态）；
 *   2) 直接提交 RoleDefinition 对象（设计 §10.2「全量编辑」；`expectedRevision`/`expectedDefinitionRevision` 被剥离）。
 */
export function extractRoleDefinitionBody(body: unknown): ExtractedDefinitionBody {
  if (!isPlainObject(body)) {
    return { ok: false, status: 400, code: 'ROLE_DEFINITION_BODY_REQUIRED', message: 'a JSON object body is required' };
  }
  let expectedRevision: number | null = null;
  const rawExpected = body.expectedRevision ?? body.expectedDefinitionRevision;
  if (rawExpected !== undefined) {
    if (!Number.isInteger(rawExpected) || (rawExpected as number) < 1) {
      return { ok: false, status: 400, code: 'EXPECTED_REVISION_INVALID', message: 'expectedRevision must be a positive integer' };
    }
    expectedRevision = rawExpected as number;
  }
  let definitionDigest: string | null = null;
  if (body.definitionDigest !== undefined) {
    if (typeof body.definitionDigest !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(body.definitionDigest)) {
      return { ok: false, status: 400, code: 'DEFINITION_DIGEST_INVALID', message: 'definitionDigest must be a sha256:<64 hex> string' };
    }
    definitionDigest = body.definitionDigest;
  }
  if (body.definitionJson !== undefined) {
    if (!isPlainObject(body.definitionJson)) {
      return { ok: false, status: 400, code: 'ROLE_DEFINITION_JSON_REQUIRED', message: 'definitionJson must be a JSON object' };
    }
    return { ok: true, definition: body.definitionJson, expectedRevision, definitionDigest };
  }
  const { expectedRevision: _ignoredExpected, expectedDefinitionRevision: _ignoredExpectedAlt, definitionDigest: _ignoredDigest, ...definition } = body;
  return { ok: true, definition, expectedRevision, definitionDigest };
}

export type IfMatchResult =
  | { status: 'missing' }
  | { status: 'invalid'; message: string }
  | { status: 'any' }
  | { status: 'revisions'; revisions: number[] };

/** If-Match 接受 `*`、`"<revision>"`、`<revision>`、`W/"<revision>"` 与逗号列表。 */
export function parseIfMatchHeader(header: unknown): IfMatchResult {
  if (header === undefined || header === null) return { status: 'missing' };
  const raw = Array.isArray(header) ? header.join(',') : header;
  if (typeof raw !== 'string' || !raw.trim()) return { status: 'invalid', message: 'If-Match is empty' };
  const tokens = raw.split(',').map((token) => token.trim()).filter(Boolean);
  if (!tokens.length) return { status: 'invalid', message: 'If-Match is empty' };
  const revisions = new Set<number>();
  for (const token of tokens) {
    if (token === '*') return { status: 'any' };
    let value = token;
    if (/^W\//i.test(value)) value = value.slice(2).trim();
    const quoted = /^"[^"]*"$/.test(value);
    if (!quoted && !/^\d+$/.test(value)) return { status: 'invalid', message: `unsupported If-Match entity-tag: ${token}` };
    const unquoted = quoted ? value.slice(1, -1) : value;
    if (!/^\d+$/.test(unquoted)) return { status: 'invalid', message: `If-Match must carry the current numeric revision: ${token}` };
    const revision = Number(unquoted);
    if (!Number.isSafeInteger(revision) || revision < 1) return { status: 'invalid', message: `If-Match revision out of range: ${token}` };
    revisions.add(revision);
  }
  return { status: 'revisions', revisions: [...revisions] };
}

export function ifMatchMatches(result: IfMatchResult, currentRevision: number): boolean {
  if (result.status === 'any') return true;
  return result.status === 'revisions' && result.revisions.includes(currentRevision);
}

/** 强 ETag 只携带 revision；id 由 URL 定位。 */
export function definitionEtag(revision: number): string {
  return `"${revision}"`;
}

export interface DefinitionFieldChange { path: string; before: unknown; after: unknown; }

function stableJson(value: unknown): string {
  try {
    return canonicalizeJson(value);
  } catch {
    return String(value);
  }
}

/** 顶层字段差异（before/after）；用于 409 冲突对比，不返回完整秘密正文。 */
export function definitionFieldDiff(previous: unknown, next: unknown): DefinitionFieldChange[] {
  const before = isPlainObject(previous) ? previous : {};
  const after = isPlainObject(next) ? next : {};
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort(compareCodePoints);
  const changes: DefinitionFieldChange[] = [];
  for (const key of keys) {
    if (stableJson(before[key]) === stableJson(after[key])) continue;
    changes.push({ path: key, before: before[key] ?? null, after: after[key] ?? null });
  }
  return changes;
}

// ============================================================ DB projection

interface RoleDefinitionRow {
  id: string;
  name: string;
  description: string | null;
  owner: string | null;
  tenant_id: string;
  status: string | null;
  definition_json: unknown;
  revision: number | string;
  definition_digest: string | null;
  role_key: string | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: Date | string | null;
  updated_at: Date | string | null;
}

function iso(value: Date | string | null | undefined): string | null {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  return null;
}

function principalOf(actor: string | null | undefined): { kind: 'human' | 'node' | 'service'; subjectId: string } | null {
  if (!actor) return null;
  if (actor.startsWith('service:')) return { kind: 'service', subjectId: actor.slice('service:'.length) };
  if (actor.startsWith('node:')) return { kind: 'node', subjectId: actor.slice('node:'.length) };
  return { kind: 'human', subjectId: actor };
}

function definitionJsonOf(row: RoleDefinitionRow): Record<string, unknown> {
  return isPlainObject(row.definition_json) ? row.definition_json : {};
}

/** API 投影：definitionJson 是客户端可编辑定义；其余服务端字段由列投影。 */
export function roleDefinitionView(row: RoleDefinitionRow) {
  const definition = definitionJsonOf(row);
  const definitionDigest = row.definition_digest ?? definitionDigestOf(definition);
  return {
    id: row.id,
    tenantId: row.tenant_id,
    roleKey: row.role_key ?? (typeof definition.roleKey === 'string' ? definition.roleKey : null),
    revision: Number(row.revision),
    name: row.name,
    description: row.description ?? '',
    ownerPrincipalId: row.owner ?? (typeof definition.ownerPrincipalId === 'string' ? definition.ownerPrincipalId : null),
    status: normalizeRoleDefinitionStatus(definition.status) ?? normalizeRoleDefinitionStatus(row.status) ?? 'DRAFT',
    definitionJson: definition,
    definitionDigest,
    createdAt: iso(row.created_at),
    createdBy: principalOf(row.created_by),
    updatedAt: iso(row.updated_at),
    updatedBy: principalOf(row.updated_by),
  };
}

// ============================================================ HTTP helpers

interface ErrorExtra {
  requestId?: string;
  currentRevision?: number | null;
  submittedRevision?: number | null;
  details?: unknown;
  blockingReasons?: unknown;
}

function sendError(reply: FastifyReply, status: number, code: string, message: string, extra: ErrorExtra = {}) {
  return reply.code(status).send({ error: { code, message, ...extra } });
}

function denialReply(req: FastifyRequest, reply: FastifyReply, denial: Denial, extra: ErrorExtra = {}) {
  return sendError(reply, denial.status, denial.code, denial.message, { requestId: requestIdOf(req), ...extra });
}

const FAILURE_STATUS: Record<string, number> = {
  ROLE_DEFINITION_INVALID: 422,
  ROLE_DEFINITION_IMMUTABLE_FIELD: 422,
  REVISION_CONFLICT: 409,
};

// ============================================================ service functions

export interface CreateRoleDefinitionInput {
  id: string;
  tenantId: string;
  definition: Record<string, unknown>;
  ownerPrincipalId: string | null;
  actor: string;
  requestId: string;
  now?: Date;
}

/**
 * 创建 revision=1 的 RoleDefinition 并追加 revision 历史（调用方负责事务与审计）。
 * 返回前不提交；唯一约束冲突由调用方映射为 409。
 */
export async function insertRoleDefinition(
  db: Pick<PoolClient, 'query'>,
  input: CreateRoleDefinitionInput,
): Promise<RoleDefinitionRow> {
  const digest = definitionDigestOf(input.definition);
  const now = (input.now ?? new Date()).toISOString();
  const { rows } = await db.query(
    `INSERT INTO role_definition
       (id, name, description, owner, tenant_id, status, definition_json, revision, definition_digest, role_key, created_by, updated_by, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,1,$8,$9,$10,$10,$11,$11)
     RETURNING *`,
    [
      input.id,
      input.definition.name,
      input.definition.description,
      input.ownerPrincipalId,
      input.tenantId,
      input.definition.status,
      JSON.stringify(input.definition),
      digest,
      input.definition.roleKey,
      input.actor,
      now,
    ],
  );
  const row = rows[0] as RoleDefinitionRow;
  await db.query(
    `INSERT INTO role_definition_revision
       (role_definition_id, revision, tenant_id, definition_json, definition_digest, change_summary, actor, request_id, created_at)
     VALUES ($1,1,$2,$3::jsonb,$4,$5,$6,$7,$8)`,
    [
      input.id,
      input.tenantId,
      JSON.stringify(input.definition),
      digest,
      JSON.stringify({ kind: 'CREATE', fromRevision: null, toRevision: 1 }),
      input.actor,
      input.requestId,
      now,
    ],
  );
  return row;
}

export interface UpdateRoleDefinitionInput {
  id: string;
  currentRow: RoleDefinitionRow;
  definition: Record<string, unknown>;
  actor: string;
  requestId: string;
  fieldDiff: DefinitionFieldChange[];
  now?: Date;
}

/** 以 `WHERE id AND revision=current` 做 CAS 更新并追加历史（调用方负责事务与审计）。 */
export async function updateRoleDefinitionRow(
  db: Pick<PoolClient, 'query'>,
  input: UpdateRoleDefinitionInput,
): Promise<RoleDefinitionRow | null> {
  const currentRevision = Number(input.currentRow.revision);
  const nextRevision = currentRevision + 1;
  const digest = definitionDigestOf(input.definition);
  const now = (input.now ?? new Date()).toISOString();
  const { rows } = await db.query(
    `UPDATE role_definition
        SET name=$2, description=$3, owner=$4, status=$5, role_key=$6, definition_json=$7::jsonb,
            revision=$8, definition_digest=$9, updated_by=$10, updated_at=$11
      WHERE id=$1 AND revision=$12
      RETURNING *`,
    [
      input.id,
      input.definition.name,
      input.definition.description,
      input.definition.ownerPrincipalId ?? null,
      input.definition.status,
      input.definition.roleKey,
      JSON.stringify(input.definition),
      nextRevision,
      digest,
      input.actor,
      now,
      currentRevision,
    ],
  );
  const row = (rows[0] as RoleDefinitionRow | undefined) ?? null;
  if (!row) return null;
  await db.query(
    `INSERT INTO role_definition_revision
       (role_definition_id, revision, tenant_id, definition_json, definition_digest, change_summary, actor, request_id, created_at)
     VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9)`,
    [
      input.id,
      nextRevision,
      row.tenant_id,
      JSON.stringify(input.definition),
      digest,
      JSON.stringify({ kind: 'UPDATE', fromRevision: currentRevision, toRevision: nextRevision, fieldDiff: input.fieldDiff }),
      input.actor,
      input.requestId,
      now,
    ],
  );
  return row;
}

function isUniqueViolation(error: any, constraint: string): boolean {
  return error?.code === '23505' && String(error?.constraint ?? '').includes(constraint);
}

// ============================================================ routes

export function registerRoleDefinitions(app: FastifyInstance, pool: Pool) {
  /**
   * B 阶段创建入口。设计 §10.2 的 `POST /api/v1/roles` 仍在 v1.ts（001 单写者）中；本模块不改它，
   * 以免与 001 S1 并行修改同一文件或注册重复路由。C 阶段集成窗口再把该路径并回设计正文路径。
   */
  app.post(ROLE_DEFINITION_CREATE_ROUTE, async (req, reply) => {
    const body = req.body;
    if (!isPlainObject(body)) {
      return sendError(reply, 400, 'ROLE_DEFINITION_BODY_REQUIRED', 'a JSON object body is required', { requestId: requestIdOf(req) });
    }
    const createDenial = roleCreateGuard(req);
    if (createDenial) {
      await writeAudit(pool, auditRecord(req, 'rbr.role.create', false, createDenial.code, String(body.id ?? 'unknown')));
      return denialReply(req, reply, createDenial);
    }

    const id = typeof body.id === 'string' ? body.id.trim() : '';
    if (!id) return sendError(reply, 400, 'ROLE_ID_REQUIRED', 'id is required', { requestId: requestIdOf(req) });
    if (!/^[A-Za-z0-9][A-Za-z0-9._:@-]{0,199}$/.test(id)) {
      return sendError(reply, 400, 'ROLE_ID_INVALID', 'id must be 1..200 characters of [A-Za-z0-9._:@-]', { requestId: requestIdOf(req) });
    }

    const extracted = extractRoleDefinitionBody(body);
    if (!extracted.ok) return sendError(reply, extracted.status, extracted.code, extracted.message, { requestId: requestIdOf(req) });

    const validation = validateRoleDefinition(extracted.definition);
    if (!validation.ok) {
      await writeAudit(pool, auditRecord(req, 'rbr.role.create', false, validation.code, id));
      return sendError(reply, FAILURE_STATUS[validation.code] ?? 422, validation.code, validation.message, {
        requestId: requestIdOf(req),
        details: validation.details,
      });
    }

    let tenantId: string;
    try {
      tenantId = singleTenant(req, body.tenantId);
    } catch (error: any) {
      return sendError(reply, error?.status ?? 400, error?.code ?? 'TENANT_SELECTION_REQUIRED', error?.message ?? 'tenant selection failed', {
        requestId: requestIdOf(req),
      });
    }

    const auth = authOf(req);
    const owner = validation.ownerPrincipalId ?? (auth.userId ? String(auth.userId) : null);
    const definition = owner ? { ...validation.definition, ownerPrincipalId: owner } : validation.definition;
    const digest = definitionDigestOf(definition);
    if (extracted.definitionDigest && extracted.definitionDigest !== digest) {
      return sendError(reply, 422, 'DEFINITION_DIGEST_MISMATCH', 'definitionDigest does not match the canonical definition', {
        requestId: requestIdOf(req),
        details: { submittedDigest: extracted.definitionDigest, computedDigest: digest },
      });
    }

    const actor = actorOf(req);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const row = await insertRoleDefinition(client, {
        id, tenantId, definition, ownerPrincipalId: owner, actor, requestId: requestIdOf(req),
      });
      const audited = await writeAudit(client, auditRecord(req, 'rbr.role.create', true, 'ROLE_DEFINITION_CREATED', id, {
        tenantId, revision: 1, definitionDigest: digest, roleKey: validation.roleKey,
      }));
      if (!audited) throw new AuditUnavailableError();
      await client.query('COMMIT');
      reply.code(201).header('ETag', definitionEtag(1));
      return roleDefinitionView(row);
    } catch (error: any) {
      await client.query('ROLLBACK').catch(() => {});
      if (error instanceof AuditUnavailableError) {
        return sendError(reply, 503, 'AUTHZ_AUDIT_UNAVAILABLE', 'authorization audit unavailable; RoleDefinition was not created', { requestId: requestIdOf(req) });
      }
      if (isUniqueViolation(error, 'role_definition_tenant_role_key_uq')) {
        return sendError(reply, 409, 'ROLE_KEY_CONFLICT', 'roleKey already exists in this tenant', {
          requestId: requestIdOf(req), details: { roleKey: validation.roleKey },
        });
      }
      if (isUniqueViolation(error, 'role_definition_pkey')) {
        return sendError(reply, 409, 'ROLE_ALREADY_EXISTS', 'a RoleDefinition with this id already exists', { requestId: requestIdOf(req) });
      }
      return sendError(reply, 500, 'ROLE_DEFINITION_CREATE_FAILED', 'RoleDefinition could not be created', { requestId: requestIdOf(req) });
    } finally {
      client.release();
    }
  });

  app.get(`${ROLE_DEFINITION_ROUTE}/:id`, async (req, reply) => {
    const { id } = req.params as { id: string };
    const { rows } = await pool.query('SELECT * FROM role_definition WHERE id=$1', [id]);
    const row = rows[0] as RoleDefinitionRow | undefined;
    if (!row) return sendError(reply, 404, 'ROLE_NOT_FOUND', 'role definition not found', { requestId: requestIdOf(req) });
    const denial = roleTenantGuard(req, row.tenant_id);
    if (denial) {
      await writeAudit(pool, auditRecord(req, 'rbr.role.read', false, denial.code, id, { tenantId: row.tenant_id }));
      return denialReply(req, reply, denial);
    }

    await writeAudit(pool, auditRecord(req, 'rbr.role.read', true, 'ROLE_DEFINITION_READ', id, {
      tenantId: row.tenant_id, revision: Number(row.revision), definitionDigest: row.definition_digest,
    }));

    const etag = definitionEtag(Number(row.revision));
    const ifNoneMatch = parseIfMatchHeader((req.headers as any)['if-none-match']);
    if (ifNoneMatch.status !== 'invalid' && ifNoneMatch.status !== 'missing' && ifMatchMatches(ifNoneMatch, Number(row.revision))) {
      reply.code(304).header('ETag', etag);
      return reply.send();
    }
    reply.header('ETag', etag);
    return roleDefinitionView(row);
  });

  app.put(`${ROLE_DEFINITION_ROUTE}/:id`, async (req, reply) => {
    const { id } = req.params as { id: string };
    const ifMatch = parseIfMatchHeader((req.headers as any)['if-match']);
    if (ifMatch.status === 'missing') {
      return sendError(reply, 400, 'IF_MATCH_REQUIRED', 'If-Match with the current RoleDefinition revision is required', { requestId: requestIdOf(req) });
    }
    if (ifMatch.status === 'invalid') {
      return sendError(reply, 400, 'IF_MATCH_INVALID', ifMatch.message, { requestId: requestIdOf(req) });
    }
    const extracted = extractRoleDefinitionBody(req.body);
    if (!extracted.ok) {
      return sendError(reply, extracted.status, extracted.code, extracted.message, { requestId: requestIdOf(req) });
    }

    const client = await pool.connect();
    let settled = false;
    try {
      await client.query('BEGIN');
      const { rows } = await client.query('SELECT * FROM role_definition WHERE id=$1 FOR UPDATE', [id]);
      const row = rows[0] as RoleDefinitionRow | undefined;
      if (!row) {
        await client.query('ROLLBACK');
        settled = true;
        return sendError(reply, 404, 'ROLE_NOT_FOUND', 'role definition not found', { requestId: requestIdOf(req) });
      }
      const tenantDenial = roleTenantGuard(req, row.tenant_id);
      if (tenantDenial) {
        await writeAudit(client, auditRecord(req, 'rbr.role.update', false, tenantDenial.code, id, { tenantId: row.tenant_id }));
        await client.query('COMMIT');
        settled = true;
        return denialReply(req, reply, tenantDenial);
      }
      const writeDenial = roleWriteGuard(req, row);
      if (writeDenial) {
        await writeAudit(client, auditRecord(req, 'rbr.role.update', false, writeDenial.code, id, {
          tenantId: row.tenant_id, owner: row.owner, actor: actorOf(req),
        }));
        await client.query('COMMIT');
        settled = true;
        return denialReply(req, reply, writeDenial);
      }

      const currentRevision = Number(row.revision);
      const validation = validateRoleDefinition(extracted.definition, {
        id: row.id,
        tenantId: row.tenant_id,
        revision: currentRevision,
        description: row.description,
        owner: row.owner,
        status: row.status,
      });
      if (!validation.ok) {
        const diff = definitionFieldDiff(definitionJsonOf(row), extracted.definition);
        await writeAudit(client, auditRecord(req, 'rbr.role.update', false, validation.code, id, {
          tenantId: row.tenant_id, currentRevision, fieldDiff: diff,
        }));
        await client.query('COMMIT');
        settled = true;
        return sendError(reply, FAILURE_STATUS[validation.code] ?? 422, validation.code, validation.message, {
          requestId: requestIdOf(req),
          currentRevision: validation.code === 'REVISION_CONFLICT' ? currentRevision : undefined,
          submittedRevision: validation.code === 'REVISION_CONFLICT' && typeof validation.details?.submittedRevision === 'number'
            ? validation.details.submittedRevision
            : undefined,
          details: validation.details ?? { fieldDiff: diff },
        });
      }

      const submittedRevision = ifMatch.status === 'revisions' ? (ifMatch.revisions[0] ?? null) : null;
      const revisionMatched = ifMatchMatches(ifMatch, currentRevision)
        && (extracted.expectedRevision === null || extracted.expectedRevision === currentRevision);
      if (!revisionMatched) {
        const diff = definitionFieldDiff(definitionJsonOf(row), validation.definition);
        await writeAudit(client, auditRecord(req, 'rbr.role.update', false, 'REVISION_CONFLICT', id, {
          tenantId: row.tenant_id, currentRevision, submittedRevision, expectedRevision: extracted.expectedRevision, fieldDiff: diff,
        }));
        await client.query('COMMIT');
        settled = true;
        return sendError(reply, 409, 'REVISION_CONFLICT', 'RoleDefinition revision does not match If-Match; reload before saving', {
          requestId: requestIdOf(req),
          currentRevision,
          submittedRevision: extracted.expectedRevision ?? submittedRevision,
          details: { fieldDiff: diff },
        });
      }

      const digest = definitionDigestOf(validation.definition);
      if (extracted.definitionDigest && extracted.definitionDigest !== digest) {
        await writeAudit(client, auditRecord(req, 'rbr.role.update', false, 'DEFINITION_DIGEST_MISMATCH', id, {
          tenantId: row.tenant_id, currentRevision,
        }));
        await client.query('COMMIT');
        settled = true;
        return sendError(reply, 422, 'DEFINITION_DIGEST_MISMATCH', 'definitionDigest does not match the canonical definition', {
          requestId: requestIdOf(req),
          currentRevision,
          details: { submittedDigest: extracted.definitionDigest, computedDigest: digest },
        });
      }

      const fieldDiff = definitionFieldDiff(definitionJsonOf(row), validation.definition);
      const updated = await updateRoleDefinitionRow(client, {
        id,
        currentRow: row,
        definition: validation.definition,
        actor: actorOf(req),
        requestId: requestIdOf(req),
        fieldDiff,
      });
      if (!updated) {
        const fresh = (await client.query('SELECT revision FROM role_definition WHERE id=$1', [id])).rows[0];
        await writeAudit(client, auditRecord(req, 'rbr.role.update', false, 'REVISION_CONFLICT', id, {
          tenantId: row.tenant_id, currentRevision,
        }));
        await client.query('COMMIT');
        settled = true;
        return sendError(reply, 409, 'REVISION_CONFLICT', 'RoleDefinition was modified concurrently; reload before saving', {
          requestId: requestIdOf(req),
          currentRevision: fresh ? Number(fresh.revision) : null,
          submittedRevision: currentRevision,
        });
      }

      const audited = await writeAudit(client, auditRecord(req, 'rbr.role.update', true, 'ROLE_DEFINITION_UPDATED', id, {
        tenantId: row.tenant_id,
        fromRevision: currentRevision,
        toRevision: Number(updated.revision),
        definitionDigest: digest,
        fieldPaths: fieldDiff.map((change) => change.path),
      }));
      if (!audited) throw new AuditUnavailableError();
      await client.query('COMMIT');
      settled = true;
      reply.header('ETag', definitionEtag(Number(updated.revision)));
      return roleDefinitionView(updated);
    } catch (error: any) {
      if (!settled) await client.query('ROLLBACK').catch(() => {});
      if (error instanceof AuditUnavailableError) {
        return sendError(reply, 503, 'AUTHZ_AUDIT_UNAVAILABLE', 'authorization audit unavailable; RoleDefinition was not updated', { requestId: requestIdOf(req) });
      }
      if (isUniqueViolation(error, 'role_definition_tenant_role_key_uq')) {
        return sendError(reply, 409, 'ROLE_KEY_CONFLICT', 'roleKey already exists in this tenant', { requestId: requestIdOf(req) });
      }
      return sendError(reply, 500, 'ROLE_DEFINITION_UPDATE_FAILED', 'RoleDefinition could not be updated', { requestId: requestIdOf(req) });
    } finally {
      client.release();
    }
  });

  app.get(`${ROLE_DEFINITION_ROUTE}/:id/revisions`, async (req, reply) => {
    const { id } = req.params as { id: string };
    const { rows: roles } = await pool.query('SELECT id,tenant_id FROM role_definition WHERE id=$1', [id]);
    const role = roles[0] as { id: string; tenant_id: string } | undefined;
    if (!role) return sendError(reply, 404, 'ROLE_NOT_FOUND', 'role definition not found', { requestId: requestIdOf(req) });
    const denial = roleTenantGuard(req, role.tenant_id);
    if (denial) {
      await writeAudit(pool, auditRecord(req, 'rbr.role.read', false, denial.code, id, { tenantId: role.tenant_id }));
      return denialReply(req, reply, denial);
    }

    const limitRaw = (req.query as any)?.limit;
    const limit = limitRaw === undefined ? 50 : Number(limitRaw);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      return sendError(reply, 400, 'LIMIT_INVALID', 'limit must be an integer between 1 and 200', { requestId: requestIdOf(req) });
    }
    await writeAudit(pool, auditRecord(req, 'rbr.role.read', true, 'ROLE_DEFINITION_REVISIONS_READ', id, { tenantId: role.tenant_id }));
    const { rows } = await pool.query(
      `SELECT revision, definition_json, definition_digest, change_summary, actor, request_id, created_at
         FROM role_definition_revision WHERE role_definition_id=$1 ORDER BY revision DESC LIMIT $2`,
      [id, limit],
    );
    return {
      items: rows.map((row) => ({
        revision: Number(row.revision),
        definitionJson: row.definition_json,
        definitionDigest: row.definition_digest,
        changeSummary: row.change_summary,
        actor: row.actor,
        requestId: row.request_id,
        createdAt: iso(row.created_at),
        etag: definitionEtag(Number(row.revision)),
      })),
    };
  });
}
