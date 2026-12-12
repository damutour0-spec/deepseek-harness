/**
 * TC-P1-IMPL-SEC-01：SEC 审批 kind 注册表、统一枚举、payload 校验器与 approvalPayloadHash。
 *
 * 路径映射（sec-approval-api-contract.md 勘误 E-8）：设计提法 `governance/src/sec/enums.ts`（approvals-schema-migration.md:215）
 * 平铺为本文件；服务函数、路由与 sweep 端点在 sec-approvals.ts。本文件不含任何 SQL。
 * 枚举是唯一权威；DB CHECK 与之同值，由 test/sec-approvals-migration.test.mjs 校验一致。
 */
import { digestContent } from './compiler.js';

// ============================ 枚举（代码为唯一权威；DB CHECK 同值） ============================

/**
 * 审批状态词表（EAAGP-003 S0 D-02，li 2026-11-17 拍板）。目标 8 态是新写的唯一口径：
 *   - 一期 `INVALIDATED` → `STALE`（同一 Round 的 payload 失效）；
 *   - 一期 `WITHDRAWN` → `REVOKED`（撤回归因）；
 *   - 新增 `CONSUMED`（ActionExecution 同事务消费，见 `consumeApproval`）；
 *   - `SUPERSEDED` 由新建请求产生，一期尚无写路径。
 * 滚动发布期：库内旧值经 `normalizeApprovalStatus` 在边界归一；历史 `UNKNOWN` 只读隔离，
 * 代码不再新写（`APPROVAL_STATUS_READ_ONLY_LEGACY`），DB CHECK 仍接受以便取证与回放。
 */
export const APPROVAL_STATUS = ['PENDING', 'APPROVED', 'CONSUMED', 'REJECTED', 'EXPIRED', 'REVOKED', 'STALE', 'SUPERSEDED'] as const;
/** 只读历史状态：新写路径禁止，读路径保留投影（quarantine）。 */
export const APPROVAL_STATUS_READ_ONLY_LEGACY = ['UNKNOWN'] as const;
/** 一期词表 → 目标词表（D-02 拍板映射；只做边界归一，不改契约正文）。 */
export const APPROVAL_STATUS_LEGACY_MAP = Object.freeze({ INVALIDATED: 'STALE', WITHDRAWN: 'REVOKED' } as const);
/**
 * approvals.status 的 DB CHECK 允许值 = 目标 8 态 + 只读历史态。
 * 与 `migration-v34-sec-approval-status.sql` 同值，由 test/sec-approvals-migration.test.mjs 校验。
 * 迁移已把 INVALIDATED／WITHDRAWN 回填为目标值，因此这两个旧值退出 CHECK（新写即失败）。
 */
export const APPROVAL_STATUS_DB_VALUES = [...APPROVAL_STATUS, ...APPROVAL_STATUS_READ_ONLY_LEGACY] as const;
export const APPROVAL_DECISION = ['APPROVE', 'REJECT'] as const;
export const ACTIVATION_STATE = ['N/A', 'ACTIVATION_PENDING', 'ACTIVE', 'ACTIVATION_FAILED', 'RECEIPT_LOST', 'PARAM_CHANGED'] as const;
export const PAYLOAD_HASH_RESULT = ['MATCH', 'MISMATCH', 'UNKNOWN'] as const;
export const SUBJECT_TYPE = ['USAGE_GRANT', 'AUTOMATION_SUBSCRIPTION', 'LISTING', 'BULK_REVOCATION', 'TOOL_ACTION', 'PACKAGE_RELEASE'] as const;
/** 审批 kind（代码注册表覆盖这 6 个）。`package-release-approve` 只服务 PackageRelease，不替代市场 kind。 */
export const APPROVAL_KIND = ['market-listing-review', 'market-agent-grant', 'market-automation-subscribe', 'market-grant-bulk-revoke', 'market-install', 'package-release-approve'] as const;
/**
 * approvals.approval_type 的 DB CHECK 允许值（架构师 Q-03 评审条件）：6 个 kind + data-contracts.schema.json 中已有的
 * 3 个历史值 action / release / break-glass，共 9 个。历史值不进入代码注册表（createApproval 对其返回 APPROVAL_KIND_UNKNOWN）。
 * 历史值 `release` 不是 PackageRelease 的注册 kind。
 */
export const APPROVAL_TYPE_DB_VALUES = [...APPROVAL_KIND, 'action', 'release', 'break-glass'] as const;
export const APPROVAL_DECISION_SOURCE = ['API', 'LEGACY_ADAPTER', 'MIGRATION'] as const;

export type ApprovalStatus = (typeof APPROVAL_STATUS)[number];
export type LegacyApprovalStatus = (typeof APPROVAL_STATUS_READ_ONLY_LEGACY)[number] | keyof typeof APPROVAL_STATUS_LEGACY_MAP;
export type ApprovalKindName = (typeof APPROVAL_KIND)[number];
export type ActivationState = (typeof ACTIVATION_STATE)[number];

/**
 * 任意库内值／入参 → 目标状态（D-02 边界归一）。
 * 目标态原样返回；一期旧值按拍板映射转换；其他值返回 null（调用方 fail-closed，不猜测状态）。
 */
export function normalizeApprovalStatus(value: unknown): ApprovalStatus | null {
  const raw = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!raw) return null;
  if ((APPROVAL_STATUS as readonly string[]).includes(raw)) return raw as ApprovalStatus;
  const mapped = (APPROVAL_STATUS_LEGACY_MAP as Readonly<Record<string, ApprovalStatus>>)[raw];
  return mapped ?? null;
}

/** 目标状态在库内可能存在的历史值（列表过滤必须同时命中，避免滚动发布期漏行）。 */
export function approvalStatusStorageValues(status: ApprovalStatus): string[] {
  const legacy = Object.entries(APPROVAL_STATUS_LEGACY_MAP)
    .filter(([, target]) => target === status)
    .map(([from]) => from);
  return [...new Set([status, ...legacy])];
}

// ============================ 角色与权限点（Q-01 / Q-01b） ============================

/**
 * Q-01（li 2026-11-14）：新增三个审批角色；平台 admin 也能审批，SoD 与租户校验对 admin 同样生效。
 * 口径差异：break-glass 不含 admin（sec-resource-revocation.ts 的 BREAK_GLASS 角色），本处审批含 admin。两者不要互相套用。
 * 生产认证钩子不填 auth.permissions（index.ts），一期实际只按角色生效；auth.permissions 分支为 TC-D3-SEC-05 权限点映射预留。
 */
export const SEC_APPROVAL_ADMIN_ROLES = ['admin'];
export const SEC_APPROVAL_APPROVER_ROLES = {
  grant: 'mkt-grant-approver',
  automation: 'mkt-automation-approver',
  listing: 'mkt-listing-reviewer',
  /** 只在 package-release-approve 的决策路径识别。不写入全局 PDP，也不映射 mkt-grant-approver。 */
  packageRelease: 'rbr-release-approver',
} as const;

/** 注册表 canonical Action（.tasks/review/EAAGP-003/action-registry.json）。
 * D-03（li 2026-11-17）：sweep／withdraw 使用独立 canonical Action，不再挂靠 decide／request；
 * 名字取自已落地审批契约与注册表，不另起动作名。D-08：sweep 仍由 admin／automation-operator 调用，
 * 注册独立 Action 不改变调用者口径。 */
export const SEC_APPROVAL_ACTIONS = {
  request: 'sec.approval.request',
  decide: 'sec.approval.decide',
  read: 'sec.approval.read',
  consume: 'sec.approval.consume',
  sweep: 'sec.approval.sweep',
  withdraw: 'sec.approval.withdraw',
} as const;


// ============================ 错误 ============================

export class ApprovalError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  /** 写拒绝审计时用的真实原因（对外码可能更笼统，如 404 背后是 TENANT_ACCESS_DENIED）。 */
  readonly auditReason?: string;
  /** 已写过拒绝审计，外层不再重复写。 */
  audited = false;
  constructor(status: number, code: string, message: string, details?: unknown, auditReason?: string) {
    super(message);
    this.name = 'ApprovalError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.auditReason = auditReason;
  }
}
export const isApprovalError = (value: unknown): value is ApprovalError => value instanceof ApprovalError;
export const approvalFail = (status: number, code: string, message: string, details?: unknown, auditReason?: string) =>
  new ApprovalError(status, code, message, details, auditReason);
const fail = approvalFail;

// ============================ NFC + canonical hash（Q-08） ============================

/** 这些顶层字段存在也不参与哈希。 */
export const APPROVAL_HASH_EXCLUDED_FIELDS = ['payloadHash', 'signature', 'submittedAt', 'requestId'] as const;

/**
 * 字符串做 Unicode NFC（键和值都做）；null 与缺失不同（不丢弃 null）。
 * 规范化后键冲突、或出现 JS 不安全整数时抛 400，避免同一业务含义两个 hash、或 JSONB 往返后被误判为篡改。
 * QA N1（架构师改判）：接受有限小数（如订阅 failurePolicy.alert.onFailureRate=0.2，automation-subscription-contract.md:88）；
 * 只新增一条：-0 在任何嵌套位置一律 400。
 */
export function normalizeApprovalPayload(value: unknown, path = '$'): unknown {
  if (typeof value === 'string') return value.normalize('NFC');
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw fail(400, 'APPROVAL_PAYLOAD_INVALID', `${path} must be a finite number`);
    if (Number.isInteger(value) && !Number.isSafeInteger(value)) throw fail(400, 'APPROVAL_PAYLOAD_INVALID', `${path} exceeds the safe integer range`);
    if (Object.is(value, -0)) throw fail(400, 'APPROVAL_PAYLOAD_INVALID', `${path} must not be -0`);
    return value;
  }
  if (value === null || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.map((item, index) => (item === undefined ? null : normalizeApprovalPayload(item, `${path}[${index}]`)));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>)) {
      const item = (value as Record<string, unknown>)[key];
      if (item === undefined) continue;
      const nk = key.normalize('NFC');
      if (Object.prototype.hasOwnProperty.call(out, nk)) throw fail(400, 'APPROVAL_PAYLOAD_INVALID', `${path} has keys that collide after NFC normalization`);
      out[nk] = normalizeApprovalPayload(item, `${path}.${nk}`);
    }
    return out;
  }
  throw fail(400, 'APPROVAL_PAYLOAD_INVALID', `${path} has an unsupported value type`);
}

/**
 * 审批 payloadHash（契约勘误 E-5）：先去掉顶层排除字段 → 对所有键与字符串值做 Unicode NFC → compiler.digestContent。
 * 不改 canonicalJson（它也用于发布 digest）。MKT 一律 import 本函数，不自行实现。
 */
export function approvalPayloadHash(payload: unknown): string {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw fail(400, 'APPROVAL_PAYLOAD_INVALID', 'payload must be a JSON object');
  }
  const filtered: Record<string, unknown> = {};
  for (const key of Object.keys(payload as Record<string, unknown>)) {
    if (!(APPROVAL_HASH_EXCLUDED_FIELDS as readonly string[]).includes(key)) filtered[key] = (payload as Record<string, unknown>)[key];
  }
  return digestContent(normalizeApprovalPayload(filtered));
}

// ============================ payload 结构校验（Q-08：以 contract-rework 与两份 MKT 契约为准） ============================

const DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
export const isNonEmptyString = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
type FieldOpts = { nullable?: boolean; optional?: boolean };

class PayloadCheck {
  readonly errors: string[] = [];
  readonly root: Obj;
  constructor(root: Obj) { this.root = root; }
  private get(path: string): { present: boolean; value: unknown } {
    let cur: unknown = this.root;
    for (const part of path.split('.')) {
      if (!isObj(cur) || !Object.prototype.hasOwnProperty.call(cur, part)) return { present: false, value: undefined };
      cur = (cur as Obj)[part];
    }
    return { present: true, value: cur };
  }
  check(path: string, ok: (v: unknown) => boolean, what: string, opts: FieldOpts = {}) {
    const { present, value } = this.get(path);
    if (!present) { if (!opts.optional) this.errors.push(`${path} is required`); return; }
    if (value === null) { if (!opts.nullable) this.errors.push(`${path} must not be null`); return; }
    if (!ok(value)) this.errors.push(`${path} must be ${what}`);
  }
  str(path: string, opts?: FieldOpts) { this.check(path, isNonEmptyString, 'a non-empty string', opts); }
  digest(path: string, opts?: FieldOpts) { this.check(path, (v) => typeof v === 'string' && DIGEST_RE.test(v), 'a sha256:<64 hex> digest', opts); }
  obj(path: string, opts?: FieldOpts) { this.check(path, isObj, 'an object', opts); }
  int(path: string) { this.check(path, (v) => Number.isInteger(v), 'an integer'); }
  /** ARC-04 §4.2：revisionNo 一期三类 kind 统一接受「整数或非空字符串」，原样透传（不转换类型）。 */
  intOrString(path: string) { this.check(path, (v) => Number.isInteger(v) || isNonEmptyString(v), 'an integer or a non-empty string'); }
  equals(path: string, expected: unknown) { this.check(path, (v) => v === expected, JSON.stringify(expected)); }
  isoOrNull(path: string) { this.check(path, (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v)), 'an ISO-8601 timestamp or null', { nullable: true }); }
  stringArray(path: string, nonEmpty = false) {
    this.check(path, (v) => Array.isArray(v) && v.every(isNonEmptyString) && (!nonEmpty || v.length > 0), nonEmpty ? 'a non-empty string array' : 'a string array');
  }
  /** Q-08：allowedCapabilities.skills/tools/contexts 是对象数组，每项必须带标识键。 */
  objectArray(path: string, idKey: string) {
    this.check(path, (v) => Array.isArray(v) && v.every((item) => isObj(item) && isNonEmptyString(item[idKey])), `an array of objects each with a non-empty ${idKey}`);
  }
  capabilities(path: string) {
    this.obj(path);
    this.objectArray(`${path}.skills`, 'skillId');
    this.objectArray(`${path}.tools`, 'toolId');
    this.objectArray(`${path}.contexts`, 'contextRef');
    this.stringArray(`${path}.dataScopes`);
  }
}

/** market-agent-grant（usage-grant-contract.md 审批节 + 契约 grant payload）；evaluationRunId/evaluationDigest 键必含、值可 null（Q-08）。 */
function validateGrantPayload(p: Obj): string[] {
  const c = new PayloadCheck(p);
  c.equals('schemaVersion', 'eaagp.grant-proposal/v1');
  c.str('tenantId');
  c.obj('subject');
  c.equals('subject.type', 'ORG_POSITION');
  c.stringArray('subject.orgPositionIds', true);
  c.digest('subject.orgPositionDigest', { optional: true, nullable: true });
  c.str('listingId');
  c.intOrString('revisionNo');
  c.digest('revisionDigest');
  c.str('rolePackageId');
  c.digest('packageDigest');
  c.str('releaseId');
  c.digest('releaseContentDigest');
  c.str('evaluationRunId', { nullable: true });
  c.digest('evaluationDigest', { nullable: true });
  c.capabilities('allowedCapabilities');
  c.digest('capabilityDigest');
  c.obj('environmentConstraints');
  c.str('purpose');
  c.isoOrNull('expiresAt');
  return c.errors;
}

/** market-automation-subscribe（automation-subscription-contract.md 审批节，v1.1，Q-08）；P0 拒绝。 */
function validateSubscriptionPayload(p: Obj): string[] {
  const c = new PayloadCheck(p);
  c.equals('schemaVersion', 'eaagp.subscription-proposal/v1.1');
  c.str('tenantId');
  c.obj('subject');
  c.digest('subjectDigest');
  c.obj('owner');
  c.str('owner.userId');
  c.obj('listing');
  c.obj('listingRef');
  c.intOrString('listingRef.revisionNo');
  c.digest('listingRef.revisionDigest');
  c.obj('source');
  c.obj('trigger');
  c.obj('taskTemplate');
  c.digest('templateDigest');
  c.capabilities('allowedCapabilities');
  c.digest('capabilityDigest');
  c.str('priorityClass');
  c.obj('poolSelector');
  c.obj('dispatchPolicy');
  c.obj('quotas');
  c.obj('outputTarget');
  c.obj('failurePolicy');
  c.obj('reviewPolicy');
  // ARC-04 §8：poolId 是软引用，任何模式都必填（SEC 只校验非空）；mode ∈ {POOL, TAGS}；TAGS 另要求 fleetTags 为非空字符串数组。
  c.check('poolSelector.mode', (v) => v === 'POOL' || v === 'TAGS', '"POOL" or "TAGS"');
  c.str('poolSelector.poolId');
  if (isObj(p.poolSelector) && p.poolSelector.mode === 'TAGS') c.stringArray('poolSelector.fleetTags', true);
  return c.errors;
}

/**
 * market-listing-review（契约 eaagp.listing-review-proposal/v1）。
 * 兼容 MKT S1（listing.ts 方案 A）：revisionNo 接受整数或非空字符串；capabilityManifestDigest / riskProfileDigest 键必含、值可 null；
 * visibility 可缺省。
 */
function validateListingPayload(p: Obj): string[] {
  const c = new PayloadCheck(p);
  c.equals('schemaVersion', 'eaagp.listing-review-proposal/v1');
  c.str('tenantId');
  c.str('listingId');
  if (!(Number.isInteger(p.revisionNo) || isNonEmptyString(p.revisionNo))) c.errors.push('revisionNo must be an integer or a non-empty string');
  c.digest('revisionDigest');
  c.obj('source');
  c.str('source.rolePackageId');
  c.digest('source.packageDigest');
  c.str('source.releaseId');
  c.digest('source.releaseContentDigest');
  c.str('source.evaluationRunId', { nullable: true });
  c.digest('source.evaluationDigest', { nullable: true });
  c.str('source.evaluationStatus');
  c.digest('capabilityManifestDigest', { nullable: true });
  c.digest('riskProfileDigest', { nullable: true });
  c.stringArray('dataScopes');
  c.str('visibility', { optional: true });
  c.str('purpose');
  return c.errors;
}

/**
 * 发布 id 与 package-release-approve 的 subjectRef 共用这一字符集。
 * POST /api/v1/package-releases 省略 id 时默认 `rel.${Date.now()}`，也落在这个集合里。
 * 创建时按原样校验、不 trim：空串、空白和其它字符直接拒绝，避免库里出现事后无法做成 subjectRef 的 id。
 */
export const PACKAGE_RELEASE_ID_PATTERN = /^[A-Za-z0-9._-]+$/;
export const PACKAGE_RELEASE_APPROVAL_SCHEMA = 'eaagp.package-release-approval/v1';
/** 与 package-release-auth.ts 的 approve 动作同一字符串。本文件不引用该模块，避免循环依赖。 */
export const PACKAGE_RELEASE_APPROVAL_ACTION = 'rbr.release.approve';

function packageReleaseApprovalResource(id: string): string {
  return `package-release:${id}`;
}

function foreignReleaseField(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  return true;
}

/**
 * package-release-approve 只接受发布字段。
 * `releaseId` / `releaseContentDigest` 是 grant 字段：出现且非空则拒绝，不读取、不映射成 packageReleaseId。
 * `assetVersionId` 非空同样拒绝，避免把资产审批正文塞进来。
 */
function validatePackageReleasePayload(p: Obj): string[] {
  const c = new PayloadCheck(p);
  c.equals('schemaVersion', PACKAGE_RELEASE_APPROVAL_SCHEMA);
  c.str('tenantId');
  c.str('packageReleaseId');
  c.digest('contentDigest');
  c.equals('action', PACKAGE_RELEASE_APPROVAL_ACTION);
  if (isNonEmptyString(p.packageReleaseId)) c.equals('resource', packageReleaseApprovalResource(p.packageReleaseId));
  else c.str('resource');
  for (const key of ['assetVersionId', 'releaseId', 'releaseContentDigest']) {
    if (foreignReleaseField(p[key])) c.errors.push(`${key} must not be set`);
  }
  return c.errors;
}

// ============================ 四眼审批（Human 技术项 2） ============================

/**
 * 四眼审批计数：listing / grant / package-release-approve 必须由**两名不同真实主体**分别投 APPROVE，且两人都不是申请人。
 * 本常量只决定新写入的 `approvals.required_approver_count`；已有行按库内已存计数读取，
 * 历史 `required_approver_count=1` 的审批仍可由一票完成（见 sec-approvals.ts 的 requiredApproverCountOf）。
 * 不提供运行时环境变量开关：降低审批人数属于安全边界变更，必须走代码评审与部署授权。
 */
export const SEC_APPROVAL_FOUR_EYES_COUNT = 2;

// ============================ kind 静态注册表（Q-03） ============================

export type KindStatus = 'REGISTERED' | 'PROPOSED_NOT_REGISTERED' | 'DEPRECATED';

export interface ApprovalKindDefinition {
  kind: ApprovalKindName;
  status: KindStatus;
  schemaVersion: string | null;
  subjectType: (typeof SUBJECT_TYPE)[number];
  subjectRefPattern: RegExp;
  /** 决策 Action（注册表 canonical）。 */
  decideAction: string | null;
  approverRoles: string[];
  requiredApproverCount: number;
  activationOnApprove: ActivationState;
  /** payloadHash 不一致时对外错误码（grant 沿用既有 GRANT_APPROVAL_PAYLOAD_MISMATCH）。 */
  mismatchCode: string;
  validatePayload: (payload: Obj) => string[];
  /** 额外 SoD 主体（订阅 owner.userId 不得审批）。 */
  extraSodPrincipals?: (payload: Obj) => string[];
  /** 业务前置（listing：evaluationStatus 必须 PASSED；订阅：P0 拒绝）。 */
  preconditions?: (payload: Obj) => ApprovalError | null;
}

const noPayload = () => ['kind is not accepting new approvals'];

/**
 * 一期静态注册表：三类 MKT kind 为 REGISTERED（Q-02 含 market-listing-review）；bulk 为 PROPOSED_NOT_REGISTERED（ADR-15 批准前不得注册）；
 * market-install 为 DEPRECATED。subjectRef 前缀：grant 只收 agr.（Q-08），订阅 sub.，listing lst_，批量 bkr.。
 * 与 M1「建 sec_approval_kind 表」的偏差已登记（Q-03）；一期没有 sec.approval.allowProposed 运行时开关。
 * 四眼（Human 技术项 2）：grant / listing / package-release-approve 为 SEC_APPROVAL_FOUR_EYES_COUNT（2）；订阅仍为一票（本期范围外）。
 * package-release-approve 的审批角色只挂在该 kind 上；activationOnApprove 为 N/A，生效是发布路径上的消费。
 */
export const APPROVAL_KINDS: Readonly<Record<ApprovalKindName, ApprovalKindDefinition>> = Object.freeze({
  'market-agent-grant': {
    kind: 'market-agent-grant', status: 'REGISTERED', schemaVersion: 'eaagp.grant-proposal/v1',
    subjectType: 'USAGE_GRANT', subjectRefPattern: /^agr\.[A-Za-z0-9._-]+$/,
    decideAction: 'mkt.grant.approve', approverRoles: [SEC_APPROVAL_APPROVER_ROLES.grant], requiredApproverCount: SEC_APPROVAL_FOUR_EYES_COUNT,
    activationOnApprove: 'ACTIVATION_PENDING', mismatchCode: 'GRANT_APPROVAL_PAYLOAD_MISMATCH', validatePayload: validateGrantPayload,
  },
  'market-automation-subscribe': {
    kind: 'market-automation-subscribe', status: 'REGISTERED', schemaVersion: 'eaagp.subscription-proposal/v1.1',
    subjectType: 'AUTOMATION_SUBSCRIPTION', subjectRefPattern: /^sub\.[A-Za-z0-9._-]+$/,
    decideAction: 'mkt.automation.approve', approverRoles: [SEC_APPROVAL_APPROVER_ROLES.automation], requiredApproverCount: 1,
    activationOnApprove: 'ACTIVATION_PENDING', mismatchCode: 'APPROVAL_PAYLOAD_MISMATCH', validatePayload: validateSubscriptionPayload,
    extraSodPrincipals: (payload) => (isObj(payload.owner) && isNonEmptyString(payload.owner.userId) ? [payload.owner.userId] : []),
    preconditions: (payload) => (payload.priorityClass === 'P0' ? fail(400, 'SUB_PRIORITY_NOT_ALLOWED', 'priorityClass P0 is not accepted') : null),
  },
  'market-listing-review': {
    kind: 'market-listing-review', status: 'REGISTERED', schemaVersion: 'eaagp.listing-review-proposal/v1',
    subjectType: 'LISTING', subjectRefPattern: /^lst_[A-Za-z0-9._-]+$/,
    decideAction: 'mkt.listing.review', approverRoles: [SEC_APPROVAL_APPROVER_ROLES.listing], requiredApproverCount: SEC_APPROVAL_FOUR_EYES_COUNT,
    activationOnApprove: 'ACTIVATION_PENDING', mismatchCode: 'APPROVAL_PAYLOAD_MISMATCH', validatePayload: validateListingPayload,
    preconditions: (payload) => (isObj(payload.source) && payload.source.evaluationStatus !== 'PASSED'
      ? fail(409, 'LISTING_EVALUATION_NOT_CURRENT', 'source.evaluationStatus must be PASSED') : null),
  },
  'market-grant-bulk-revoke': {
    kind: 'market-grant-bulk-revoke', status: 'PROPOSED_NOT_REGISTERED', schemaVersion: null,
    subjectType: 'BULK_REVOCATION', subjectRefPattern: /^bkr\.[A-Za-z0-9._-]+$/,
    decideAction: null, approverRoles: [], requiredApproverCount: 2,
    activationOnApprove: 'N/A', mismatchCode: 'APPROVAL_PAYLOAD_MISMATCH', validatePayload: noPayload,
  },
  'market-install': {
    kind: 'market-install', status: 'DEPRECATED', schemaVersion: null,
    subjectType: 'TOOL_ACTION', subjectRefPattern: /^tool:.+$/,
    decideAction: null, approverRoles: [], requiredApproverCount: 1,
    activationOnApprove: 'N/A', mismatchCode: 'APPROVAL_PAYLOAD_MISMATCH', validatePayload: noPayload,
  },
  // 生产者是 SEC 服务：HTTP POST /api/v1/approvals 只放行 serviceId==='sec'，与其它 kind 走同一条 createApproval。
  // 发布批准路径只消费已有审批，不在 POST /package-releases 里创建这一行。
  'package-release-approve': {
    kind: 'package-release-approve', status: 'REGISTERED', schemaVersion: PACKAGE_RELEASE_APPROVAL_SCHEMA,
    subjectType: 'PACKAGE_RELEASE', subjectRefPattern: PACKAGE_RELEASE_ID_PATTERN,
    decideAction: 'rbr.release.approval.decide', approverRoles: [SEC_APPROVAL_APPROVER_ROLES.packageRelease],
    requiredApproverCount: SEC_APPROVAL_FOUR_EYES_COUNT,
    activationOnApprove: 'N/A', mismatchCode: 'APPROVAL_PAYLOAD_MISMATCH', validatePayload: validatePackageReleasePayload,
  },
});

export function approvalKind(kind: unknown): ApprovalKindDefinition | null {
  return typeof kind === 'string' && Object.prototype.hasOwnProperty.call(APPROVAL_KINDS, kind) ? APPROVAL_KINDS[kind as ApprovalKindName] : null;
}

/** 决策入口的粗粒度角色：admin 与全部 REGISTERED kind 的审批角色。具体 kind 仍由决策路径再收窄。 */
export function anyApproverRoles(): string[] {
  const roles = new Set<string>(SEC_APPROVAL_ADMIN_ROLES);
  for (const def of Object.values(APPROVAL_KINDS)) if (def.status === 'REGISTERED') def.approverRoles.forEach((r) => roles.add(r));
  return [...roles];
}

/**
 * 粗读角色。rbr-release-approver 不在这里：它只参加 package-release-approve 的决策，
 * 不能凭这个角色读取其它 SEC 审批。读仍可用 admin 或 sec.approval.read。
 */
export function coarseReaderRoles(): string[] {
  const roles = new Set<string>(SEC_APPROVAL_ADMIN_ROLES);
  for (const def of Object.values(APPROVAL_KINDS)) {
    if (def.status !== 'REGISTERED' || def.kind === 'package-release-approve') continue;
    def.approverRoles.forEach((role) => roles.add(role));
  }
  return [...roles];
}
