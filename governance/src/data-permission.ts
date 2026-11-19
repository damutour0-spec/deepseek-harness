/**
 * EAAGP-003 S3：KCX／MKT 数据权限与 ShareGrant 约束。
 *
 * 设计依据：`implementation-slices.md` §5 S3（检索从 `req.auth`／Runtime Principal 派生；ACL＋ABAC 下推；
 * search／raw／snapshot／preview／resolve 分权；Context nonce 一次确认；MKT 可见、申请、审批、执行分离；
 * 安装后仍需 `rbr.role.execute`；禁止 body roles／scopes 旁路）。
 *
 * 本模块只做**判定**，不做 I/O：
 *   - 身份只从服务端认证上下文 `req.auth` 派生（`dataActorFromAuth`）；handler 传入的 body 中
 *     自报 `roles`／`scopes`／`permissions` 一律忽略并登记（`stripSelfReportedAuthority`）；
 *   - 跨租户读取只允许「显式、未撤销、未过期、只读动作」的 ShareGrant（H-SEC-02：不共享 raw）；
 *   - raw／context raw 永远要求同租户，并额外要求原始正文角色或权限（H5-2 最小范围）；
 *   - 分类等级（public／internal／confidential／restricted）作为上限：confidential 需同租户，
 *     restricted 需平台管理员或显式原始正文权限；
 *   - dataScope 取交集语义，`*` 表示不限制；空交集即拒绝（默认拒绝，不做内存过滤兜底）；
 *   - MKT：目录可见 ≠ 可安装 ≠ 可执行；安装需要 `mkt.install.request`／`mkt.install.execute`，
 *     安装后执行仍需要 `rbr.role.execute`（R2）。
 *
 * 调用方（handler）必须把 verdict 的 `tenantIds`／`dataScope` 下推到 SQL 分页之前，
 * 不能先全量读取再在内存里过滤（`pdp.ts` 的 `pushdownFilterScope` 同口径）。
 */
import { canonicalActionOf, permissionGrantsAction } from './action-registry.js';

export const DATA_CLASSIFICATIONS = ['public', 'internal', 'confidential', 'restricted'] as const;
export type DataClassification = (typeof DATA_CLASSIFICATIONS)[number];

export const CLASSIFICATION_RANK: Readonly<Record<DataClassification, number>> = Object.freeze({
  public: 0,
  internal: 1,
  confidential: 2,
  restricted: 3,
});

export const RAW_READER_ROLES: readonly string[] = Object.freeze(['admin', 'auditor', 'knowledge-raw-reader']);
/** H-SEC-02：ShareGrant 只允许只读动作；raw／export／write／execute 永不可跨租户共享。 */
export const SHARE_GRANT_READ_ACTIONS: readonly string[] = Object.freeze([
  'kcx.knowledge.search',
  'kcx.snapshot.read',
  'kcx.context.preview',
  'ast.version.read',
  'ast.content.read',
]);

export type DataOperation =
  | 'kcx.search'
  | 'kcx.snapshot.read'
  | 'kcx.context.preview'
  | 'kcx.context.resolve'
  | 'kcx.raw'
  | 'kcx.context.raw'
  | 'mkt.catalog.read'
  | 'mkt.install.request'
  | 'mkt.install.execute'
  | 'mkt.role.execute';

export const OPERATION_ACTIONS: Readonly<Record<DataOperation, string>> = Object.freeze({
  'kcx.search': 'kcx.knowledge.search',
  'kcx.snapshot.read': 'kcx.snapshot.read',
  'kcx.context.preview': 'kcx.context.preview',
  'kcx.context.resolve': 'kcx.context.resolve',
  'kcx.raw': 'kcx.knowledgeraw.read',
  'kcx.context.raw': 'kcx.contextraw.read',
  'mkt.catalog.read': 'mkt.catalog.read',
  'mkt.install.request': 'mkt.install.request',
  'mkt.install.execute': 'mkt.install.execute',
  'mkt.role.execute': 'rbr.role.execute',
});

const RAW_OPERATIONS: ReadonlySet<DataOperation> = new Set(['kcx.raw', 'kcx.context.raw']);
/** 跨租户只允许这些读取动作（其余一律按 404 防枚举拒绝）。 */
const CROSS_TENANT_OPERATIONS: ReadonlySet<DataOperation> = new Set([
  'kcx.search', 'kcx.snapshot.read', 'kcx.context.preview', 'kcx.context.resolve', 'mkt.catalog.read',
]);

export type DataActorKind = 'human' | 'node' | 'service' | 'runtime';

export interface DataActor {
  kind: DataActorKind;
  subjectId: string;
  roles: string[];
  permissions: string[];
  tenantIds: string[];
  selectedTenantId: string | null;
  dataScopes: string[] | '*';
}

export type DataResourceKind = 'knowledge-document' | 'knowledge-snapshot' | 'context-provider' | 'market-listing' | 'market-role';

export interface DataResource {
  kind: DataResourceKind;
  id: string;
  tenantId: string;
  classification: DataClassification;
  dataScopes?: string[];
  /** 快照所属租户：必须与资源租户一致，否则视为跨 Snapshot。 */
  snapshotTenantId?: string | null;
  /** MKT：已安装状态；执行动作要求 true。 */
  installed?: boolean;
}

export interface ActiveShareGrant {
  id: string;
  granteeTenantId?: string | null;
  granteeSubjectId?: string | null;
  actions: string[];
  expiresAt: string | Date;
  revokedAt?: string | Date | null;
}

export interface DataPermissionContext {
  actor: DataActor;
  operation: DataOperation;
  resource: DataResource;
  requestedTenantId?: string | null;
  shareGrants?: ActiveShareGrant[];
  now?: Date;
}

export interface DataPermissionVerdict {
  allowed: boolean;
  reasonCode: string;
  action: string;
  selectedTenantId: string | null;
  sameTenant: boolean;
  crossTenantGrantId: string | null;
  raw: boolean;
  redacted: boolean;
  dataScopes: string[] | '*';
}

export class DataPermissionError extends Error {
  readonly status: 401 | 403 | 404;
  readonly code: string;
  constructor(status: 401 | 403 | 404, code: string, message: string) {
    super(message);
    this.name = 'DataPermissionError';
    this.status = status;
    this.code = code;
  }
}

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const uniqueStrings = (values: unknown[]): string[] =>
  [...new Set(values.filter(isNonEmptyString).map((value) => (value as string).trim()))].sort();

/**
 * 从认证上下文派生数据主体。请求体／query 的自报身份永不进入：
 * 只有 `auth.userId`／`auth.nodeId`／`auth.serviceId` 与 `auth.roles`／`auth.tenantIds`／`auth.permissions` 生效。
 */
export function dataActorFromAuth(auth: any, options: { requestedTenantId?: string | null } = {}): DataActor {
  const nodeId = isNonEmptyString(auth?.nodeId) ? auth.nodeId.trim() : null;
  const serviceId = isNonEmptyString(auth?.serviceId) ? auth.serviceId.trim() : null;
  const userId = isNonEmptyString(auth?.userId) ? auth.userId.trim() : null;
  const kind: DataActorKind = nodeId ? 'node' : serviceId ? 'service' : auth?.kind === 'runtime' ? 'runtime' : 'human';
  const subjectId = nodeId ?? serviceId ?? userId;
  if (!subjectId) throw new DataPermissionError(401, 'AUTHENTICATION_REQUIRED', 'an authenticated principal is required');
  const rawTenants = kind === 'node' ? [auth?.tenantId] : kind === 'service' ? [auth?.serviceTenantId] : Array.isArray(auth?.tenantIds) ? auth.tenantIds : [];
  const tenantIds = uniqueStrings(rawTenants);
  const requested = isNonEmptyString(options.requestedTenantId) ? options.requestedTenantId.trim() : null;
  const defaultTenant = isNonEmptyString(auth?.defaultTenantId) ? auth.defaultTenantId.trim() : null;
  const selectedTenantId = requested && tenantIds.includes(requested)
    ? requested
    : defaultTenant && tenantIds.includes(defaultTenant)
      ? defaultTenant
      : tenantIds[0] ?? null;
  const rawScopes = auth?.dataScopes ?? auth?.scopes;
  const dataScopes: string[] | '*' = rawScopes === '*'
    ? '*'
    : Array.isArray(rawScopes) && rawScopes.some((value) => value === '*')
      ? '*'
      : uniqueStrings(Array.isArray(rawScopes) ? rawScopes : []);
  return {
    kind,
    subjectId,
    roles: uniqueStrings(Array.isArray(auth?.roles) ? auth.roles : []),
    permissions: uniqueStrings(Array.isArray(auth?.permissions) ? auth.permissions : []),
    tenantIds,
    selectedTenantId,
    dataScopes,
  };
}

/** body／query 中不得携带授权字段；返回被忽略的字段名（handler 应记 `SELF_REPORTED_AUTHORITY_IGNORED`）。 */
export function stripSelfReportedAuthority(payload: Record<string, unknown> | null | undefined): {
  payload: Record<string, unknown>;
  ignored: string[];
} {
  const source = payload && typeof payload === 'object' && !Array.isArray(payload) ? { ...payload } : {};
  const sensitive = ['roles', 'role', 'scopes', 'scope', 'permissions', 'permission', 'isAdmin', 'actor', 'principal', 'subject'];
  const ignored = sensitive.filter((key) => key in source);
  for (const key of ignored) delete source[key];
  return { payload: source, ignored };
}

function grantActive(grant: ActiveShareGrant, now: Date): boolean {
  if (grant.revokedAt) return false;
  const expiresAt = grant.expiresAt instanceof Date ? grant.expiresAt.getTime() : Date.parse(String(grant.expiresAt));
  return Number.isFinite(expiresAt) && expiresAt > now.getTime();
}

export function shareGrantAllows(
  grant: ActiveShareGrant,
  action: string,
  actor: DataActor,
  now: Date = new Date(),
): boolean {
  if (!grantActive(grant, now)) return false;
  if (!SHARE_GRANT_READ_ACTIONS.includes(action)) return false;
  const granteeMatch = (isNonEmptyString(grant.granteeTenantId) && actor.tenantIds.includes(grant.granteeTenantId.trim()))
    || (isNonEmptyString(grant.granteeSubjectId) && grant.granteeSubjectId.trim() === actor.subjectId);
  if (!granteeMatch) return false;
  const canonical = canonicalActionOf(action) ?? action;
  return (grant.actions ?? []).some((item) => (canonicalActionOf(item) ?? String(item).trim()) === canonical);
}

function scopesIntersect(actor: DataActor, resource: DataResource): boolean {
  if (actor.dataScopes === '*') return true;
  const resourceScopes = Array.isArray(resource.dataScopes) ? resource.dataScopes.filter(isNonEmptyString) : [];
  if (resourceScopes.length === 0) return true;
  return resourceScopes.some((scope) => actor.dataScopes.includes(scope));
}

function hasPermission(actor: DataActor, action: string): boolean {
  return permissionGrantsAction(actor.permissions, action);
}

const deny = (reasonCode: string, action: string, extra: Partial<DataPermissionVerdict> = {}): DataPermissionVerdict => ({
  allowed: false,
  reasonCode,
  action,
  selectedTenantId: null,
  sameTenant: false,
  crossTenantGrantId: null,
  raw: false,
  redacted: true,
  dataScopes: [],
  ...extra,
});

/**
 * 单次数据权限判定（不发请求、不写库）。任何不确定都拒绝；跨租户不可见统一
 * `RESOURCE_NOT_FOUND`（防枚举），已确认归属但动作越权用 `ACTION_DENIED`。
 */
export function evaluateDataPermission(context: DataPermissionContext): DataPermissionVerdict {
  const { actor, operation, resource } = context;
  const now = context.now ?? new Date();
  const action = OPERATION_ACTIONS[operation];
  if (!action) return deny('ACTION_NOT_REGISTERED', String(operation));

  const requested = isNonEmptyString(context.requestedTenantId) ? context.requestedTenantId.trim() : null;
  if (requested && !actor.tenantIds.includes(requested)) {
    return deny('TENANT_MEMBERSHIP_REQUIRED', action, { selectedTenantId: actor.selectedTenantId });
  }
  if (context.requestedTenantId === undefined && actor.tenantIds.length === 0 && actor.kind === 'human') {
    // 租户化身份未解析出任何 active 租户：fail-closed（与 pdp.buildPrincipal 同口径）。
    return deny('TENANT_MEMBERSHIP_REQUIRED', action);
  }
  const selectedTenantId = requested ?? actor.selectedTenantId ?? actor.tenantIds[0] ?? null;
  const sameTenant = actor.tenantIds.includes(resource.tenantId);

  // 跨 Snapshot：快照租户与资源租户不一致直接拒绝，不得靠调用方传参绕过。
  if (isNonEmptyString(resource.snapshotTenantId) && resource.snapshotTenantId.trim() !== resource.tenantId) {
    return deny('RESOURCE_NOT_FOUND', action, { selectedTenantId, sameTenant });
  }

  const raw = RAW_OPERATIONS.has(operation);
  let crossTenantGrantId: string | null = null;
  if (!sameTenant) {
    if (raw || !CROSS_TENANT_OPERATIONS.has(operation)) {
      return deny('RESOURCE_NOT_FOUND', action, { selectedTenantId, sameTenant });
    }
    const grant = (context.shareGrants ?? []).find((candidate) => shareGrantAllows(candidate, action, actor, now));
    if (!grant) return deny('RESOURCE_NOT_FOUND', action, { selectedTenantId, sameTenant });
    crossTenantGrantId = grant.id;
  }

  // 分类上限：confidential 仅同租户；restricted 还需原始正文权限或平台管理员。
  const rank = CLASSIFICATION_RANK[resource.classification] ?? CLASSIFICATION_RANK.restricted;
  if (rank >= CLASSIFICATION_RANK.confidential && !sameTenant) {
    return deny('RESOURCE_NOT_FOUND', action, { selectedTenantId, sameTenant });
  }
  if (rank >= CLASSIFICATION_RANK.restricted) {
    const privileged = hasPermission(actor, 'kcx.knowledgeraw.read') || actor.roles.includes('admin');
    if (!privileged) return deny('ACTION_DENIED', action, { selectedTenantId, sameTenant, raw });
  }

  if (raw) {
    // H-SEC-02／H5-2：raw 永不可跨租户；同租户还需要原始正文角色或权限。
    if (!sameTenant) return deny('RESOURCE_NOT_FOUND', action, { selectedTenantId, sameTenant, raw: true });
    const privileged = hasPermission(actor, action) || hasPermission(actor, 'kcx.knowledgeraw.read')
      || actor.roles.some((role) => RAW_READER_ROLES.includes(role));
    if (!privileged) return deny('ACTION_DENIED', action, { selectedTenantId, sameTenant, raw: true });
  }

  if (!scopesIntersect(actor, resource)) {
    return deny('ACTION_DENIED', action, { selectedTenantId, sameTenant, raw });
  }

  // MKT：可见 → 申请 → 审批 → 执行分离；安装后仍需 rbr.role.execute。
  if (operation === 'mkt.install.request' && !hasPermission(actor, 'mkt.install.request')) {
    return deny('ACTION_DENIED', action, { selectedTenantId, sameTenant });
  }
  if (operation === 'mkt.install.execute' && !hasPermission(actor, 'mkt.install.execute')) {
    return deny('ACTION_DENIED', action, { selectedTenantId, sameTenant });
  }
  if (operation === 'mkt.role.execute') {
    if (resource.installed !== true) return deny('ACTION_DENIED', action, { selectedTenantId, sameTenant });
    if (!hasPermission(actor, 'rbr.role.execute')) return deny('ACTION_DENIED', action, { selectedTenantId, sameTenant });
  }

  return {
    allowed: true,
    reasonCode: raw ? 'RAW_SAME_TENANT_ALLOWED' : crossTenantGrantId ? 'SHARED_READ_ALLOWED' : 'DATA_SCOPE_ALLOWED',
    action,
    selectedTenantId,
    sameTenant,
    crossTenantGrantId,
    raw,
    redacted: false,
    dataScopes: actor.dataScopes,
  };
}

/** 抛出式包装：handler 直接调用并按 `error.status` 投影 HTTP 响应。 */
export function assertDataPermission(context: DataPermissionContext): DataPermissionVerdict {
  const verdict = evaluateDataPermission(context);
  if (verdict.allowed) return verdict;
  if (verdict.reasonCode === 'RESOURCE_NOT_FOUND') {
    throw new DataPermissionError(404, 'RESOURCE_NOT_FOUND', 'the requested resource is not visible to this principal');
  }
  if (verdict.reasonCode === 'TENANT_MEMBERSHIP_REQUIRED') {
    throw new DataPermissionError(403, 'TENANT_MEMBERSHIP_REQUIRED', 'the caller is not an active member of the selected tenant');
  }
  throw new DataPermissionError(403, 'ACTION_DENIED', `the ${verdict.action} action is not permitted for this data scope`);
}

// ---------------------------------------------------------------------------
// Context nonce：预览／resolve 的一次性确认（S3「Context nonce 一次确认」）
// ---------------------------------------------------------------------------

export const CONTEXT_NONCE_TTL_MS = 5 * 60 * 1000;
export const CONTEXT_NONCE_REPLAYED_CODE = 'CONTEXT_NONCE_REPLAYED';
export const CONTEXT_NONCE_UNKNOWN_CODE = 'CONTEXT_NONCE_UNKNOWN';

export interface ContextNonceRecord {
  nonce: string;
  tenantId: string;
  subjectId: string;
  providerId: string;
  budget: number;
  expiresAtMs: number;
  consumedAtMs: number | null;
}

/**
 * 单用途 Context nonce 账本（进程内；生产落 `context_nonce` 表并加唯一约束）。
 * 同一 nonce 只能确认一次；跨主体／跨 provider 使用一律拒绝。
 */
export class ContextNonceLedger {
  private readonly records = new Map<string, ContextNonceRecord>();
  constructor(private readonly now: () => number = () => Date.now()) {}

  issue(input: { nonce: string; tenantId: string; subjectId: string; providerId: string; budget: number }): ContextNonceRecord {
    const record: ContextNonceRecord = {
      ...input,
      expiresAtMs: this.now() + CONTEXT_NONCE_TTL_MS,
      consumedAtMs: null,
    };
    this.records.set(input.nonce, record);
    return { ...record };
  }

  /** 返回 true 表示本次确认成功；重复、过期、跨主体／provider 一律 false。 */
  consume(input: { nonce: string; tenantId: string; subjectId: string; providerId: string }): boolean {
    const record = this.records.get(input.nonce);
    if (!record) return false;
    if (record.consumedAtMs !== null) return false;
    if (record.expiresAtMs <= this.now()) return false;
    if (record.tenantId !== input.tenantId || record.subjectId !== input.subjectId || record.providerId !== input.providerId) return false;
    record.consumedAtMs = this.now();
    return true;
  }

  get size(): number {
    return this.records.size;
  }
}
