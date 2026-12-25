/**
 * T4-MKT S1 domain + repository for Listing / ListingRevision (条目 / Agent 能力包).
 *
 * Scope: create, save draft, submit for review, unlist, tenant-scoped catalog/detail.
 * Not in scope: Grant, Subscription, mkt.install.* writes, G-09 / mkt.task.start,
 * G-08 "usable in DSH" projection, tenant-internal visibility behavior (OQ-05),
 * relist / edit-a-new-revision-after-unlist (OQ-11, E1/H2-P1-1).
 *
 * Actions mkt.listing.create/update/submit/unlist and mkt.catalog.read are
 * pending SEC freeze (action-registry v2 status=proposed). Do not use
 * unregistered mkt.listing.read.
 *
 * Revision numbering is scheme A for this slice (lrev_001 draft, first
 * submit lrev_002). Test fixtures must note this is pending OQ-12 confirmation.
 *
 * GAPC-P0-03: submit does not trust caller frozen, dependency, evaluation, or
 * digest flags. Release id and digest are the server readback. Only that path
 * sets authority_reconciled. An unreconciled revision is not a P0-04 source.
 */
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { digestContent } from '../compiler.js';
import { approvalPayloadHash } from '../sec-approvals.js';
import { enqueueOutbox } from '../outbox.js';
import {
  LISTING_REVIEW_SCHEMA,
  MOCK_SEC_REVIEW_KIND,
  isListingReviewFailure,
} from './listing-review-client.js';
import { readAuthoritativeAssetRelease } from '../release-authority-read.js';
import {
  rolePackageManifestIsAuthorityPinned,
  rereadPinnedRolePackageAuthority,
} from '../role-package-authority.js';

export type QueryDb = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

/**
 * 真实 SEC 客户端与 S1 mock 的共同接口（contract §5 createApproval）。
 * 提供 createApprovalInTx 时，审批创建与 listing 写入在同一事务（contract §5.3）。
 */
export type ListingReviewApprovalInput = {
  kind: typeof MOCK_SEC_REVIEW_KIND;
  tenantId: string;
  subjectType: string;
  subjectRef: string;
  payload: Record<string, unknown>;
  payloadHash?: string;
  policyVersion?: string;
  expiresAt?: string;
  idempotencyKey?: string;
  requester: { principalId: string };
};

export type ListingReviewApprovalResult = {
  approvalId: string;
  status: string;
  payloadHash: string;
};

export type ListingReviewApprovalClient = {
  createApproval(input: ListingReviewApprovalInput): Promise<ListingReviewApprovalResult>;
  createApprovalInTx?(tx: QueryDb, input: ListingReviewApprovalInput): Promise<ListingReviewApprovalResult>;
};

export type ListingStatus = 'DRAFT' | 'IN_REVIEW' | 'PUBLISHED' | 'REJECTED' | 'UNLISTED';
export type RevisionStatus = 'DRAFT' | 'SUBMITTED' | 'SUPERSEDED';

export type ListingFailure = { status: number; code: string; message: string; details?: unknown };

export const isListingFailure = (value: unknown): value is ListingFailure =>
  Boolean(value && typeof value === 'object' && 'code' in (value as object) && 'status' in (value as object));

export const listingFail = (status: number, code: string, message: string, details?: unknown): ListingFailure =>
  ({ status, code, message, details });

/** Env mapping of feature flag market.listing.enabled. Default off (fail-closed). */
export function isMarketListingEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.MARKET_LISTING_ENABLED ?? env['market.listing.enabled'] ?? '').trim().toLowerCase();
  return raw === 'true' || raw === '1' || raw === 'on' || raw === 'yes';
}

export const MARKET_LISTING_WRITE_ACTIONS = [
  'mkt.listing.create',
  'mkt.listing.update',
  'mkt.listing.submit',
  'mkt.listing.unlist',
] as const;

export const MARKET_LISTING_READ_ACTION = 'mkt.catalog.read';

export type SourceRefs = {
  rolePackageId?: string | null;
  packageDigest?: string | null;
  releaseId?: string | null;
  releaseContentDigest?: string | null;
  evaluationRunId?: string | null;
  evaluationDigest?: string | null;
  screenshotRefs?: string[];
  /** Consumed flags from RBR/EVA; MKT does not invent thresholds (OQ-06). */
  frozen?: boolean | null;
  dependenciesClosed?: boolean | null;
  evaluationStatus?: string | null;
};

export type ListingDraftInput = {
  title?: string | null;
  edition?: string | null;
  summary?: string | null;
  domain?: string | null;
  tags?: unknown;
  scenarios?: unknown;
  ownerDisplay?: string | null;
  supportInfo?: unknown;
  licenseSource?: string | null;
  source?: SourceRefs;
  screenshotRefs?: string[];
  executionModes?: string | null;
  capabilityManifest?: unknown;
  runtimeRequirements?: unknown;
  automationSpec?: unknown;
  riskProfile?: unknown;
  dataScopes?: unknown;
};

export type ListingRow = {
  listingId: string;
  tenantId: string;
  status: ListingStatus;
  currentRevisionNo: string | null;
  currentRevisionDigest: string | null;
  publisherId: string;
  title: string | null;
  edition: string | null;
  summary: string | null;
  domain: string | null;
  casVersion: number;
  unlistedAt: string | null;
  unlistReason: string | null;
  createdAt: string;
  updatedAt: string;
  currentRevision?: RevisionView | null;
};

export type RevisionView = {
  revisionNo: string;
  revisionDigest: string;
  casVersion: number;
  status: RevisionStatus;
  /** GAPC-P0-04 只把 true 当成有效来源。缺省与 false 都不是。 */
  authorityReconciled: boolean;
  title: string | null;
  edition: string | null;
  summary: string | null;
  domain: string | null;
  tags: unknown;
  scenarios: unknown;
  ownerDisplay: string | null;
  supportInfo: unknown;
  licenseSource: string | null;
  source: {
    rolePackageId: string | null;
    packageDigest: string | null;
    releaseId: string | null;
    releaseContentDigest: string | null;
    evaluationRunId: string | null;
    evaluationDigest: string | null;
    screenshotRefs: string[];
    frozen: boolean | null;
    dependenciesClosed: boolean | null;
    evaluationStatus: string | null;
  };
  executionModes: string | null;
  capabilityManifest: unknown;
  runtimeRequirements: unknown;
  automationSpec: unknown;
  riskProfile: unknown;
  dataScopes: unknown;
  submittedAt: string | null;
  submittedBy: string | null;
  approvalId: string | null;
  payloadHash: string | null;
  createdAt: string;
  updatedAt: string;
};

const SCHEME_A_DRAFT = 'lrev_001';
const SCHEME_A_FIRST_SUBMIT = 'lrev_002';

function nextListingId(): string {
  return `lst_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

function nextRevisionRowId(): string {
  return `lrr_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

function asStringArray(value: unknown, code: string): string[] {
  if (value == null) return [];
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || item.length === 0)) {
    throw listingFail(400, code, 'expected an array of non-empty string references (no asset binaries)');
  }
  return value as string[];
}

function mergeSource(input: ListingDraftInput): Required<Pick<SourceRefs, 'screenshotRefs'>> & SourceRefs {
  const source = input.source ?? {};
  const screenshotRefs = asStringArray(
    input.screenshotRefs ?? source.screenshotRefs ?? [],
    'SCREENSHOT_REFS_INVALID',
  );
  return { ...source, screenshotRefs };
}

/** Fields that participate in revisionDigest. CAS version is excluded so If-Match compares content+refs. */
function digestFields(row: {
  title: string | null;
  edition: string | null;
  summary: string | null;
  domain: string | null;
  tags: unknown;
  scenarios: unknown;
  ownerDisplay: string | null;
  supportInfo: unknown;
  licenseSource: string | null;
  source: SourceRefs & { screenshotRefs: string[] };
  executionModes: string | null;
  capabilityManifest: unknown;
  runtimeRequirements: unknown;
  automationSpec: unknown;
  riskProfile: unknown;
  dataScopes: unknown;
}): string {
  return digestContent({
    title: row.title ?? null,
    edition: row.edition ?? null,
    summary: row.summary ?? null,
    domain: row.domain ?? null,
    tags: row.tags ?? [],
    scenarios: row.scenarios ?? [],
    ownerDisplay: row.ownerDisplay ?? null,
    supportInfo: row.supportInfo ?? null,
    licenseSource: row.licenseSource ?? null,
    source: {
      rolePackageId: row.source.rolePackageId ?? null,
      packageDigest: row.source.packageDigest ?? null,
      releaseId: row.source.releaseId ?? null,
      releaseContentDigest: row.source.releaseContentDigest ?? null,
      evaluationRunId: row.source.evaluationRunId ?? null,
      evaluationDigest: row.source.evaluationDigest ?? null,
      screenshotRefs: row.source.screenshotRefs ?? [],
      frozen: row.source.frozen ?? null,
      dependenciesClosed: row.source.dependenciesClosed ?? null,
      evaluationStatus: row.source.evaluationStatus ?? null,
    },
    executionModes: row.executionModes ?? null,
    capabilityManifest: row.capabilityManifest ?? null,
    runtimeRequirements: row.runtimeRequirements ?? null,
    automationSpec: row.automationSpec ?? null,
    riskProfile: row.riskProfile ?? null,
    dataScopes: row.dataScopes ?? [],
  });
}

function mapRevision(row: any): RevisionView {
  const screenshotRefs = Array.isArray(row.screenshot_refs) ? row.screenshot_refs : [];
  return {
    revisionNo: row.revision_no,
    revisionDigest: row.revision_digest,
    casVersion: row.cas_version,
    status: row.status,
    authorityReconciled: row.authority_reconciled === true,
    title: row.title,
    edition: row.edition,
    summary: row.summary,
    domain: row.domain,
    tags: row.tags,
    scenarios: row.scenarios,
    ownerDisplay: row.owner_display,
    supportInfo: row.support_info,
    licenseSource: row.license_source,
    source: {
      rolePackageId: row.role_package_id,
      packageDigest: row.package_digest,
      releaseId: row.release_id,
      releaseContentDigest: row.release_content_digest,
      evaluationRunId: row.evaluation_run_id,
      evaluationDigest: row.evaluation_digest,
      screenshotRefs,
      frozen: row.source_frozen,
      dependenciesClosed: row.dependencies_closed,
      evaluationStatus: row.evaluation_status,
    },
    executionModes: row.execution_modes,
    capabilityManifest: row.capability_manifest,
    runtimeRequirements: row.runtime_requirements,
    automationSpec: row.automation_spec,
    riskProfile: row.risk_profile,
    dataScopes: row.data_scopes,
    submittedAt: row.submitted_at ? new Date(row.submitted_at).toISOString() : null,
    submittedBy: row.submitted_by,
    approvalId: row.approval_id,
    payloadHash: row.payload_hash,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function mapListing(row: any, revision?: RevisionView | null): ListingRow {
  return {
    listingId: row.id,
    tenantId: row.tenant_id,
    status: row.status,
    currentRevisionNo: row.current_revision_no,
    currentRevisionDigest: row.current_revision_digest,
    publisherId: row.publisher_id,
    title: row.title,
    edition: row.edition,
    summary: row.summary,
    domain: row.domain,
    casVersion: row.cas_version,
    unlistedAt: row.unlisted_at ? new Date(row.unlisted_at).toISOString() : null,
    unlistReason: row.unlist_reason,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
    currentRevision: revision ?? null,
  };
}

/**
 * GAPC-P0-03：请求里的 frozen、dependenciesClosed、evaluationStatus、digest
 * 不能证明可提交。只接受下面服务器回读拼出来的快照。
 * 不发明新鲜度窗口，也不写 release.CONSUMABLE。
 */
export function assertSourceReady(source: SourceRefs & { authorityReconciled?: boolean }): void {
  if (source.authorityReconciled !== true) {
    throw listingFail(409, 'LISTING_ROLE_PACKAGE_NOT_RECONCILED', 'submit requires a server read of the reconciled role package');
  }
  if (source.frozen !== true) {
    throw listingFail(409, 'LISTING_AUTHORITY_NOT_FROZEN', 'submit is rejected when the authoritative release is not frozen');
  }
  if (source.dependenciesClosed !== true) {
    throw listingFail(409, 'LISTING_ROLE_PACKAGE_NOT_RECONCILED', 'submit is rejected when the authoritative role package closure is open');
  }
  if (source.evaluationStatus !== 'PASSED') {
    throw listingFail(409, 'LISTING_AUTHORITY_NOT_FROZEN', 'submit is rejected unless the authoritative release is published');
  }
}

export const LISTING_AUTHORITY_AUDIT_TABLE = 'authz_log';
export const LISTING_AUTHORITY_AUDIT_ACTION = 'mkt.listing.authority.reconcile';
export const LISTING_AUTHORITY_AUDIT_EVENT = 'listing.authority.reconcile.failed';

const AUTHORITY_FAILURE_CODES = new Set([
  'LISTING_AUTHORITY_NOT_FROZEN',
  'LISTING_AUTHORITY_DIGEST_MISMATCH',
  'LISTING_ROLE_PACKAGE_NOT_RECONCILED',
  'LISTING_AUTHORITY_RELEASE_MISMATCH',
]);

/** GAPC-P0-04 只能把 authority_reconciled=true 的 revision 当有效来源。缺省与 false 都不是。 */
export function revisionIsAuthorityReconciledSource(
  revision: { authorityReconciled?: boolean | null } | null | undefined,
): boolean {
  return revision?.authorityReconciled === true;
}

type ClaimedListingSource = SourceRefs & { screenshotRefs?: string[] };
type ServerListingSource = SourceRefs & { screenshotRefs: string[]; authorityReconciled: true };

function claimedText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
}

function authorityDetails(extra: Record<string, unknown>): Record<string, unknown> {
  return {
    authorityReconciled: false,
    claimedDigestAccepted: false,
    ...extra,
  };
}

function mapAuthorityReadError(error: unknown): ListingFailure {
  const coded = error as { code?: unknown; status?: unknown; details?: { releaseId?: unknown; freezeStatus?: unknown } };
  if (typeof coded?.code !== 'string' || typeof coded?.status !== 'number') throw error;
  const details = authorityDetails({
    releaseId: typeof coded.details?.releaseId === 'string' ? coded.details.releaseId : null,
    freezeStatus: typeof coded.details?.freezeStatus === 'string' ? coded.details.freezeStatus : null,
  });
  if (coded.code === 'RELEASE_DIGEST_MISMATCH') {
    return listingFail(409, 'LISTING_AUTHORITY_DIGEST_MISMATCH', 'the server digest does not match the claimed digest; the claim is not adopted', details);
  }
  if (coded.code === 'RELEASE_NOT_FROZEN' || coded.code === 'RELEASE_NOT_APPROVED' || coded.code === 'RELEASE_NOT_PUBLISHED' || coded.code === 'ASSET_VERSION_DEPRECATED') {
    return listingFail(409, 'LISTING_AUTHORITY_NOT_FROZEN', 'the server release is not frozen; a request frozen flag is ignored', details);
  }
  return listingFail(409, 'LISTING_ROLE_PACKAGE_NOT_RECONCILED', 'the role package is not reconciled to an authoritative release', details);
}

/**
 * 提交前经 P0-02 重读已对账 RolePackage，再经 P0-01 读这一条 Release。
 * 请求里的 frozen、dependenciesClosed、evaluationStatus 不参与判断。
 * 自报 digest 只和服务器列比对；对不上就拒绝，响应里不放那份自报值。
 * 写入 revision 的 release id 与 digest 取这次读模型的返回值。
 */
async function reconcileListingAuthority(
  db: QueryDb,
  tenantId: string,
  claimed: ClaimedListingSource,
): Promise<ServerListingSource> {
  const packageId = claimedText(claimed.rolePackageId);
  const tenant = claimedText(tenantId);
  if (!packageId || !tenant) {
    throw listingFail(409, 'LISTING_ROLE_PACKAGE_NOT_RECONCILED', 'submit requires a role package in this tenant', authorityDetails({}));
  }
  const loaded = await db.query(
    `SELECT rp.id, rp.role_id, rp.content_digest, rp.dependency_manifest
       FROM role_package rp
       JOIN role_definition rd ON rd.id = rp.role_id
      WHERE rp.id = $1 AND rd.tenant_id = $2`,
    [packageId, tenant],
  );
  const row = loaded.rows[0];
  if (!row || !rolePackageManifestIsAuthorityPinned(row.dependency_manifest)) {
    throw listingFail(409, 'LISTING_ROLE_PACKAGE_NOT_RECONCILED', 'the role package is not reconciled to an authoritative release', authorityDetails({}));
  }
  const serverPackageDigest = claimedText(row.content_digest);
  if (!serverPackageDigest) {
    throw listingFail(409, 'LISTING_ROLE_PACKAGE_NOT_RECONCILED', 'the role package has no server content digest', authorityDetails({}));
  }
  let reread;
  try {
    reread = await rereadPinnedRolePackageAuthority(db, {
      role_id: row.role_id,
      dependency_manifest: row.dependency_manifest,
    });
  } catch (error) {
    throw mapAuthorityReadError(error);
  }
  if (!reread || reread.dependencyManifest.ontologyClosure.length === 0) {
    throw listingFail(409, 'LISTING_ROLE_PACKAGE_NOT_RECONCILED', 'the role package closure did not reread', authorityDetails({}));
  }
  const claimedPackageDigest = claimedText(claimed.packageDigest);
  if (claimedPackageDigest && claimedPackageDigest !== serverPackageDigest) {
    throw listingFail(409, 'LISTING_AUTHORITY_DIGEST_MISMATCH', 'the server package digest does not match the claimed digest; the claim is not adopted', authorityDetails({
      authoritativePackageDigest: serverPackageDigest,
    }));
  }
  const releaseId = claimedText(claimed.releaseId);
  const entry = releaseId
    ? reread.dependencyManifest.entries.find((item) => item.releaseId === releaseId)
    : undefined;
  if (!releaseId || !entry) {
    throw listingFail(409, 'LISTING_AUTHORITY_RELEASE_MISMATCH', 'the listing release is not in the reconciled role package', authorityDetails({
      releaseId,
    }));
  }
  let view;
  try {
    view = await readAuthoritativeAssetRelease(db, releaseId, [tenant], null);
  } catch (error) {
    throw mapAuthorityReadError(error);
  }
  if (view.freezeStatus !== 'PUBLISHED') {
    throw listingFail(409, 'LISTING_AUTHORITY_NOT_FROZEN', 'the server release is not frozen; a request frozen flag is ignored', authorityDetails({
      releaseId: view.releaseId,
      freezeStatus: view.freezeStatus,
    }));
  }
  if (view.releaseId !== entry.releaseId || view.digest !== entry.digest) {
    throw listingFail(409, 'LISTING_AUTHORITY_DIGEST_MISMATCH', 'the server read does not match the reconciled role package', authorityDetails({
      releaseId: view.releaseId,
      authoritativeDigest: view.digest,
      freezeStatus: view.freezeStatus,
    }));
  }
  const claimedReleaseDigest = claimedText(claimed.releaseContentDigest);
  if (claimedReleaseDigest && claimedReleaseDigest !== view.digest) {
    throw listingFail(409, 'LISTING_AUTHORITY_DIGEST_MISMATCH', 'the server digest does not match the claimed digest; the claim is not adopted', authorityDetails({
      releaseId: view.releaseId,
      authoritativeDigest: view.digest,
      freezeStatus: view.freezeStatus,
    }));
  }
  return {
    ...claimed,
    screenshotRefs: claimed.screenshotRefs ?? [],
    rolePackageId: String(row.id),
    packageDigest: serverPackageDigest,
    releaseId: view.releaseId,
    releaseContentDigest: view.digest,
    frozen: true,
    dependenciesClosed: true,
    evaluationStatus: 'PASSED',
    authorityReconciled: true,
  };
}

/** 对账失败的审计在提交事务回滚之后另一次 INSERT。v75 起 eaagp_app 不能改 authz_log。 */
async function recordListingAuthorityFailure(
  db: QueryDb,
  input: { tenantId: string; listingId: string; revisionNo: string; actorId: string; rolePackageId?: string | null },
  error: ListingFailure,
): Promise<void> {
  const details = (error.details && typeof error.details === 'object')
    ? error.details as Record<string, unknown>
    : {};
  const textOrNull = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null);
  const scope = {
    event: LISTING_AUTHORITY_AUDIT_EVENT,
    table: LISTING_AUTHORITY_AUDIT_TABLE,
    listingId: input.listingId,
    tenantId: input.tenantId,
    revisionNo: input.revisionNo,
    // item 161：审计定位到本次对账尝试的 rolePackageId（对象引用，非 digest）。
    rolePackageId: textOrNull(input.rolePackageId),
    code: error.code,
    authoritativeReleaseId: textOrNull(details.releaseId),
    authoritativeDigest: textOrNull(details.authoritativeDigest),
    authoritativePackageDigest: textOrNull(details.authoritativePackageDigest),
    freezeStatus: textOrNull(details.freezeStatus),
    authorityReconciled: false,
    claimedDigestAccepted: false,
    // item 161 口径：自报 digest 不写入审计/拒绝体；仅记录“未记录/未采纳”事实。
    selfReportedDigestRecorded: false,
  };
  await db.query(
    'INSERT INTO authz_log (user_id, resource, action, data_scope, allowed) VALUES ($1,$2,$3,$4,false)',
    [input.actorId, `market:listing:${input.listingId}`, LISTING_AUTHORITY_AUDIT_ACTION, JSON.stringify(scope)],
  );
}

async function loadListing(db: QueryDb, tenantId: string, listingId: string): Promise<any | null> {
  const { rows } = await db.query(
    'SELECT * FROM market_listing WHERE id=$1 AND tenant_id=$2',
    [listingId, tenantId],
  );
  return rows[0] ?? null;
}

async function loadRevision(db: QueryDb, tenantId: string, listingId: string, revisionNo: string): Promise<any | null> {
  const { rows } = await db.query(
    'SELECT * FROM market_listing_revision WHERE listing_id=$1 AND tenant_id=$2 AND revision_no=$3',
    [listingId, tenantId, revisionNo],
  );
  return rows[0] ?? null;
}

function insertRevisionParams(input: {
  id: string;
  listingId: string;
  tenantId: string;
  revisionNo: string;
  revisionDigest: string;
  casVersion: number;
  status: RevisionStatus;
  fields: ListingDraftInput;
  source: SourceRefs & { screenshotRefs: string[] };
  submittedAt?: Date | null;
  submittedBy?: string | null;
  approvalId?: string | null;
  payloadHash?: string | null;
  authorityReconciled?: boolean;
}): [string, unknown[]] {
  const f = input.fields;
  const s = input.source;
  return [
    `INSERT INTO market_listing_revision (
       id, listing_id, tenant_id, revision_no, revision_digest, cas_version, status,
       title, edition, summary, domain, tags, scenarios, owner_display, support_info, license_source,
       role_package_id, package_digest, release_id, release_content_digest, evaluation_run_id, evaluation_digest,
       screenshot_refs, source_frozen, dependencies_closed, evaluation_status,
       execution_modes, capability_manifest, runtime_requirements, automation_spec, risk_profile, data_scopes,
       submitted_at, submitted_by, approval_id, payload_hash, authority_reconciled
     ) VALUES (
       $1,$2,$3,$4,$5,$6,$7,
       $8,$9,$10,$11,$12::jsonb,$13::jsonb,$14,$15::jsonb,$16,
       $17,$18,$19,$20,$21,$22,
       $23::jsonb,$24,$25,$26,
       $27,$28::jsonb,$29::jsonb,$30::jsonb,$31::jsonb,$32::jsonb,
       $33,$34,$35,$36,$37
     ) RETURNING *`,
    [
      input.id, input.listingId, input.tenantId, input.revisionNo, input.revisionDigest, input.casVersion, input.status,
      f.title ?? null, f.edition ?? null, f.summary ?? null, f.domain ?? null,
      JSON.stringify(f.tags ?? []), JSON.stringify(f.scenarios ?? []),
      f.ownerDisplay ?? null, f.supportInfo == null ? null : JSON.stringify(f.supportInfo), f.licenseSource ?? null,
      s.rolePackageId ?? null, s.packageDigest ?? null, s.releaseId ?? null, s.releaseContentDigest ?? null,
      s.evaluationRunId ?? null, s.evaluationDigest ?? null,
      JSON.stringify(s.screenshotRefs), s.frozen ?? null, s.dependenciesClosed ?? null, s.evaluationStatus ?? null,
      f.executionModes ?? null,
      f.capabilityManifest == null ? null : JSON.stringify(f.capabilityManifest),
      f.runtimeRequirements == null ? null : JSON.stringify(f.runtimeRequirements),
      f.automationSpec == null ? null : JSON.stringify(f.automationSpec),
      f.riskProfile == null ? null : JSON.stringify(f.riskProfile),
      JSON.stringify(f.dataScopes ?? []),
      input.submittedAt ?? null, input.submittedBy ?? null, input.approvalId ?? null, input.payloadHash ?? null,
      input.authorityReconciled === true,
    ],
  ];
}

function fieldsFromRevision(row: any): { fields: ListingDraftInput; source: SourceRefs & { screenshotRefs: string[] } } {
  const view = mapRevision(row);
  return {
    fields: {
      title: view.title,
      edition: view.edition,
      summary: view.summary,
      domain: view.domain,
      tags: view.tags,
      scenarios: view.scenarios,
      ownerDisplay: view.ownerDisplay,
      supportInfo: view.supportInfo,
      licenseSource: view.licenseSource,
      executionModes: view.executionModes,
      capabilityManifest: view.capabilityManifest,
      runtimeRequirements: view.runtimeRequirements,
      automationSpec: view.automationSpec,
      riskProfile: view.riskProfile,
      dataScopes: view.dataScopes,
    },
    source: {
      ...view.source,
      frozen: view.source.frozen,
      dependenciesClosed: view.source.dependenciesClosed,
      evaluationStatus: view.source.evaluationStatus,
    },
  };
}

export async function createListing(
  db: QueryDb,
  input: { tenantId: string; publisherId: string; draft: ListingDraftInput },
): Promise<ListingRow> {
  const source = mergeSource(input.draft);
  const fields = { ...input.draft, screenshotRefs: source.screenshotRefs };
  const revisionDigest = digestFields({
    title: fields.title ?? null,
    edition: fields.edition ?? null,
    summary: fields.summary ?? null,
    domain: fields.domain ?? null,
    tags: fields.tags ?? [],
    scenarios: fields.scenarios ?? [],
    ownerDisplay: fields.ownerDisplay ?? null,
    supportInfo: fields.supportInfo ?? null,
    licenseSource: fields.licenseSource ?? null,
    source,
    executionModes: fields.executionModes ?? null,
    capabilityManifest: fields.capabilityManifest ?? null,
    runtimeRequirements: fields.runtimeRequirements ?? null,
    automationSpec: fields.automationSpec ?? null,
    riskProfile: fields.riskProfile ?? null,
    dataScopes: fields.dataScopes ?? [],
  });
  const listingId = nextListingId();
  // Scheme A (pending OQ-12): the first draft is lrev_001.
  const revisionNo = SCHEME_A_DRAFT;
  await db.query(
    `INSERT INTO market_listing (
       id, tenant_id, status, current_revision_no, current_revision_digest, publisher_id,
       title, edition, summary, domain, visibility, cas_version
     ) VALUES ($1,$2,'DRAFT',$3,$4,$5,$6,$7,$8,$9,NULL,1)`,
    [
      listingId, input.tenantId, revisionNo, revisionDigest, input.publisherId,
      fields.title ?? null, fields.edition ?? null, fields.summary ?? null, fields.domain ?? null,
    ],
  );
  const [sql, params] = insertRevisionParams({
    id: nextRevisionRowId(),
    listingId,
    tenantId: input.tenantId,
    revisionNo,
    revisionDigest,
    casVersion: 1,
    status: 'DRAFT',
    fields,
    source,
  });
  const { rows } = await db.query(sql, params);
  const listing = await loadListing(db, input.tenantId, listingId);
  return mapListing(listing, mapRevision(rows[0]));
}

export async function saveDraftRevision(
  db: QueryDb,
  input: {
    tenantId: string;
    listingId: string;
    revisionNo: string;
    expectedDigest: string;
    actorId: string;
    draft: ListingDraftInput;
  },
): Promise<ListingRow> {
  const listing = await loadListing(db, input.tenantId, input.listingId);
  if (!listing) throw listingFail(404, 'LISTING_NOT_FOUND', 'listing not found');
  if (listing.status === 'UNLISTED') {
    throw listingFail(409, 'LISTING_UNLISTED', 'edits that would start a new application after unlist are rejected (OQ-11 / H2-P1-1)');
  }
  if (listing.status !== 'DRAFT') {
    throw listingFail(409, 'LISTING_NOT_EDITABLE', 'only a DRAFT listing can be saved in this slice');
  }
  const current = await loadRevision(db, input.tenantId, input.listingId, input.revisionNo);
  if (!current) throw listingFail(404, 'REVISION_NOT_FOUND', 'revision not found');
  if (current.status !== 'DRAFT') {
    throw listingFail(409, 'REVISION_NOT_EDITABLE', 'only a DRAFT revision can be saved');
  }
  if (current.revision_digest !== input.expectedDigest) {
    throw listingFail(409, 'REVISION_CAS_CONFLICT', 'If-Match / expectedRevisionDigest does not match the current revision', {
      currentDigest: current.revision_digest,
      currentCasVersion: current.cas_version,
    });
  }
  const source = mergeSource({
    ...fieldsFromRevision(current).fields,
    ...input.draft,
    source: { ...fieldsFromRevision(current).source, ...(input.draft.source ?? {}) },
    screenshotRefs: input.draft.screenshotRefs ?? input.draft.source?.screenshotRefs ?? fieldsFromRevision(current).source.screenshotRefs,
  });
  const mergedFields: ListingDraftInput = { ...fieldsFromRevision(current).fields, ...input.draft, screenshotRefs: source.screenshotRefs };
  const revisionDigest = digestFields({
    title: mergedFields.title ?? null,
    edition: mergedFields.edition ?? null,
    summary: mergedFields.summary ?? null,
    domain: mergedFields.domain ?? null,
    tags: mergedFields.tags ?? [],
    scenarios: mergedFields.scenarios ?? [],
    ownerDisplay: mergedFields.ownerDisplay ?? null,
    supportInfo: mergedFields.supportInfo ?? null,
    licenseSource: mergedFields.licenseSource ?? null,
    source,
    executionModes: mergedFields.executionModes ?? null,
    capabilityManifest: mergedFields.capabilityManifest ?? null,
    runtimeRequirements: mergedFields.runtimeRequirements ?? null,
    automationSpec: mergedFields.automationSpec ?? null,
    riskProfile: mergedFields.riskProfile ?? null,
    dataScopes: mergedFields.dataScopes ?? [],
  });
  const { rows } = await db.query(
    `UPDATE market_listing_revision SET
       revision_digest=$4, cas_version=cas_version+1,
       title=$5, edition=$6, summary=$7, domain=$8, tags=$9::jsonb, scenarios=$10::jsonb,
       owner_display=$11, support_info=$12::jsonb, license_source=$13,
       role_package_id=$14, package_digest=$15, release_id=$16, release_content_digest=$17,
       evaluation_run_id=$18, evaluation_digest=$19, screenshot_refs=$20::jsonb,
       source_frozen=$21, dependencies_closed=$22, evaluation_status=$23,
       execution_modes=$24, capability_manifest=$25::jsonb, runtime_requirements=$26::jsonb,
       automation_spec=$27::jsonb, risk_profile=$28::jsonb, data_scopes=$29::jsonb,
       authority_reconciled=false,
       updated_at=now()
     WHERE listing_id=$1 AND tenant_id=$2 AND revision_no=$3 AND revision_digest=$30 AND status='DRAFT'
     RETURNING *`,
    [
      input.listingId, input.tenantId, input.revisionNo, revisionDigest,
      mergedFields.title ?? null, mergedFields.edition ?? null, mergedFields.summary ?? null, mergedFields.domain ?? null,
      JSON.stringify(mergedFields.tags ?? []), JSON.stringify(mergedFields.scenarios ?? []),
      mergedFields.ownerDisplay ?? null,
      mergedFields.supportInfo == null ? null : JSON.stringify(mergedFields.supportInfo),
      mergedFields.licenseSource ?? null,
      source.rolePackageId ?? null, source.packageDigest ?? null, source.releaseId ?? null, source.releaseContentDigest ?? null,
      source.evaluationRunId ?? null, source.evaluationDigest ?? null, JSON.stringify(source.screenshotRefs),
      source.frozen ?? null, source.dependenciesClosed ?? null, source.evaluationStatus ?? null,
      mergedFields.executionModes ?? null,
      mergedFields.capabilityManifest == null ? null : JSON.stringify(mergedFields.capabilityManifest),
      mergedFields.runtimeRequirements == null ? null : JSON.stringify(mergedFields.runtimeRequirements),
      mergedFields.automationSpec == null ? null : JSON.stringify(mergedFields.automationSpec),
      mergedFields.riskProfile == null ? null : JSON.stringify(mergedFields.riskProfile),
      JSON.stringify(mergedFields.dataScopes ?? []),
      input.expectedDigest,
    ],
  );
  if (!rows[0]) {
    throw listingFail(409, 'REVISION_CAS_CONFLICT', 'conflicting write lost the CAS race and was not applied');
  }
  await db.query(
    `UPDATE market_listing SET
       current_revision_no=$3, current_revision_digest=$4, title=$5, edition=$6, summary=$7, domain=$8,
       cas_version=cas_version+1, updated_at=now()
     WHERE id=$1 AND tenant_id=$2`,
    [
      input.listingId, input.tenantId, input.revisionNo, revisionDigest,
      mergedFields.title ?? null, mergedFields.edition ?? null, mergedFields.summary ?? null, mergedFields.domain ?? null,
    ],
  );
  const updated = await loadListing(db, input.tenantId, input.listingId);
  return mapListing(updated, mapRevision(rows[0]));
}

async function withListingTransaction<T>(db: Pool | PoolClient, work: (tx: QueryDb) => Promise<T>): Promise<T> {
  // PoolClient 已有 query，直接复用调用方事务；Pool 则自建事务（审批 + listing 写入同事务，contract §5.3）。
  if (typeof (db as any).connect !== 'function') return work(db as unknown as QueryDb);
  const client = await (db as Pool).connect();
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

export async function submitListingRevision(
  db: Pool | PoolClient,
  input: {
    tenantId: string;
    listingId: string;
    revisionNo: string;
    expectedDigest: string;
    actorId: string;
    reviewClient: ListingReviewApprovalClient;
  },
): Promise<ListingRow> {
  try {
    return await withListingTransaction(db, (tx) => submitListingRevisionIn(tx, input));
  } catch (error) {
    if (isListingFailure(error) && AUTHORITY_FAILURE_CODES.has(error.code)) {
      // item 161：失败审计带上 rolePackageId；取自服务端已落库 draft（不取请求体回显）。
      let rolePackageId: string | null = null;
      try {
        const failedDraft = await db.query(
          `SELECT role_package_id FROM market_listing_revision
            WHERE tenant_id=$1 AND listing_id=$2 AND revision_no=$3`,
          [input.tenantId, input.listingId, input.revisionNo],
        );
        const raw = failedDraft.rows[0]?.role_package_id;
        rolePackageId = typeof raw === 'string' && raw.trim() ? raw.trim() : null;
      } catch {
        rolePackageId = null;
      }
      await recordListingAuthorityFailure(db, { ...input, rolePackageId }, error);
    }
    throw error;
  }
}

async function submitListingRevisionIn(
  db: QueryDb,
  input: {
    tenantId: string;
    listingId: string;
    revisionNo: string;
    expectedDigest: string;
    actorId: string;
    reviewClient: ListingReviewApprovalClient;
  },
): Promise<ListingRow> {
  const listing = await loadListing(db, input.tenantId, input.listingId);
  if (!listing) throw listingFail(404, 'LISTING_NOT_FOUND', 'listing not found');
  if (listing.status === 'UNLISTED') {
    throw listingFail(409, 'LISTING_UNLISTED', 'submit after unlist is rejected (OQ-11 / H2-P1-1)');
  }
  if (listing.status !== 'DRAFT') {
    throw listingFail(409, 'LISTING_NOT_SUBMITTABLE', 'only a DRAFT listing can be submitted in this slice');
  }
  if (input.revisionNo !== SCHEME_A_DRAFT) {
    throw listingFail(409, 'REVISION_SCHEME_MISMATCH', 'scheme A (pending OQ-12): first submit must be made from lrev_001');
  }
  const draft = await loadRevision(db, input.tenantId, input.listingId, input.revisionNo);
  if (!draft) throw listingFail(404, 'REVISION_NOT_FOUND', 'revision not found');
  if (draft.revision_digest !== input.expectedDigest) {
    throw listingFail(409, 'REVISION_CAS_CONFLICT', 'expectedRevisionDigest does not match the current draft', {
      currentDigest: draft.revision_digest,
    });
  }
  const view = mapRevision(draft);
  const source = await reconcileListingAuthority(db, input.tenantId, view.source);
  assertSourceReady(source);
  const { fields } = fieldsFromRevision(draft);
  const submittedDigest = digestFields({
    title: fields.title ?? null,
    edition: fields.edition ?? null,
    summary: fields.summary ?? null,
    domain: fields.domain ?? null,
    tags: fields.tags ?? [],
    scenarios: fields.scenarios ?? [],
    ownerDisplay: fields.ownerDisplay ?? null,
    supportInfo: fields.supportInfo ?? null,
    licenseSource: fields.licenseSource ?? null,
    source,
    executionModes: fields.executionModes ?? null,
    capabilityManifest: fields.capabilityManifest ?? null,
    runtimeRequirements: fields.runtimeRequirements ?? null,
    automationSpec: fields.automationSpec ?? null,
    riskProfile: fields.riskProfile ?? null,
    dataScopes: fields.dataScopes ?? [],
  });
  const now = new Date();
  const payload: Record<string, unknown> = {
    schemaVersion: LISTING_REVIEW_SCHEMA,
    tenantId: input.tenantId,
    listingId: input.listingId,
    // Scheme A (pending OQ-12): first submit is lrev_002.
    revisionNo: SCHEME_A_FIRST_SUBMIT,
    revisionDigest: submittedDigest,
    source: {
      rolePackageId: source.rolePackageId,
      packageDigest: source.packageDigest,
      releaseId: source.releaseId,
      releaseContentDigest: source.releaseContentDigest,
      evaluationRunId: source.evaluationRunId,
      evaluationDigest: source.evaluationDigest,
      evaluationStatus: source.evaluationStatus,
    },
    capabilityManifestDigest: fields.capabilityManifest == null ? null : digestContent(fields.capabilityManifest),
    riskProfileDigest: fields.riskProfile == null ? null : digestContent(fields.riskProfile),
    dataScopes: fields.dataScopes ?? [],
    purpose: fields.summary ?? fields.title ?? 'listing-review',
  };
  // E-5：审批 payloadHash 一律用 SEC 导出的 approvalPayloadHash（含 NFC 规范化），不自行实现。
  const payloadHash = approvalPayloadHash(payload);
  const approvalInput: ListingReviewApprovalInput = {
    kind: MOCK_SEC_REVIEW_KIND,
    tenantId: input.tenantId,
    subjectType: 'LISTING',
    subjectRef: input.listingId,
    payload,
    payloadHash,
    requester: { principalId: input.actorId },
  };

  let approval: ListingReviewApprovalResult;
  try {
    approval = input.reviewClient.createApprovalInTx
      ? await input.reviewClient.createApprovalInTx(db, approvalInput)
      : await input.reviewClient.createApproval(approvalInput);
  } catch (error) {
    if (isListingReviewFailure(error)) throw listingFail(error.status, error.code, error.message, error.details);
    throw error;
  }

  const [sql, params] = insertRevisionParams({
    id: nextRevisionRowId(),
    listingId: input.listingId,
    tenantId: input.tenantId,
    revisionNo: SCHEME_A_FIRST_SUBMIT,
    revisionDigest: submittedDigest,
    casVersion: 1,
    status: 'SUBMITTED',
    fields,
    source,
    submittedAt: now,
    submittedBy: input.actorId,
    approvalId: approval.approvalId,
    payloadHash,
    authorityReconciled: true,
  });
  const { rows } = await db.query(sql, params);
  await db.query(
    `UPDATE market_listing_revision SET status='SUPERSEDED', updated_at=now()
     WHERE listing_id=$1 AND tenant_id=$2 AND revision_no=$3`,
    [input.listingId, input.tenantId, SCHEME_A_DRAFT],
  );
  await db.query(
    `UPDATE market_listing SET
       status='IN_REVIEW', current_revision_no=$3, current_revision_digest=$4,
       cas_version=cas_version+1, updated_at=now()
     WHERE id=$1 AND tenant_id=$2`,
    [input.listingId, input.tenantId, SCHEME_A_FIRST_SUBMIT, submittedDigest],
  );
  const updated = await loadListing(db, input.tenantId, input.listingId);
  return mapListing(updated, mapRevision(rows[0]));
}

export async function unlistListing(
  db: QueryDb,
  input: { tenantId: string; listingId: string; actorId: string; reason?: string | null },
): Promise<ListingRow> {
  const listing = await loadListing(db, input.tenantId, input.listingId);
  if (!listing) throw listingFail(404, 'LISTING_NOT_FOUND', 'listing not found');
  if (listing.status === 'UNLISTED') {
    throw listingFail(409, 'LISTING_ALREADY_UNLISTED', 'listing is already unlisted');
  }
  if (listing.status !== 'PUBLISHED') {
    throw listingFail(409, 'LISTING_NOT_UNLISTABLE', 'only a PUBLISHED listing can be unlisted in this slice');
  }
  const { rows } = await db.query(
    `UPDATE market_listing SET
       status='UNLISTED', unlisted_at=now(), unlist_reason=$3, cas_version=cas_version+1, updated_at=now()
     WHERE id=$1 AND tenant_id=$2 AND status='PUBLISHED'
     RETURNING *`,
    [input.listingId, input.tenantId, input.reason ?? null],
  );
  if (!rows[0]) throw listingFail(409, 'LISTING_NOT_UNLISTABLE', 'listing was not published or was already changed');
  // P1-C5：unlist 必须有 actor 审计（此前仅有状态/原因，无操作人证据）。
  await db.query(
    'INSERT INTO authz_log (user_id, resource, action, data_scope, allowed) VALUES ($1,$2,$3,$4,$5)',
    [input.actorId, `market:listing:${input.listingId}`, 'mkt.listing.unlist',
      JSON.stringify({ reason: 'LISTING_UNLISTED', unlistReason: input.reason ?? null, listingId: input.listingId }), true],
  );
  const revision = rows[0].current_revision_no
    ? await loadRevision(db, input.tenantId, input.listingId, rows[0].current_revision_no)
    : null;
  return mapListing(rows[0], revision ? mapRevision(revision) : null);
}

/**
 * 过渡入口：消费 SEC `market-listing-review` 决策事实后发布 Listing（`approval.decided.v1` 消费者落地前）。
 * 契约 §10：决策通过只置 activationState=ACTIVATION_PENDING，业务对象 ACTIVE/PUBLISHED 只能由 MKT 验证后写入。
 * 校验：审批 kind/subject/tenant 匹配 + status=APPROVED + payloadHash 重算一致 + 审批 payload 的 listing/revision 与待发布 revision 一致。
 */
export async function publishListingFromApproval(
  pool: Pool,
  input: { tenantId: string; listingId: string; actorId: string; requestId?: string },
): Promise<ListingRow> {
  return withListingTransaction(pool, async (tx) => {
    const listingRows = await tx.query(
      'SELECT * FROM market_listing WHERE id=$1 AND tenant_id=$2 FOR UPDATE',
      [input.listingId, input.tenantId],
    );
    const listing = listingRows.rows[0];
    if (!listing) throw listingFail(404, 'LISTING_NOT_FOUND', 'listing not found');
    const revisionNo = listing.current_revision_no as string | null;
    const revision = revisionNo ? await loadRevision(tx, input.tenantId, input.listingId, revisionNo) : null;
    if (listing.status === 'PUBLISHED') {
      return mapListing(listing, revision ? mapRevision(revision) : null);
    }
    if (listing.status !== 'IN_REVIEW') {
      throw listingFail(409, 'LISTING_NOT_PUBLISHABLE', `listing status ${listing.status} is not IN_REVIEW`);
    }
    if (!revision || !revision.approval_id) {
      throw listingFail(409, 'LISTING_APPROVAL_MISSING', 'the submitted revision has no linked SEC approval');
    }
    const approvalRows = (await tx.query(
      `SELECT id, tenant_id, approval_type, subject_type, subject_ref, status, activation_state, payload, payload_hash
         FROM approvals WHERE id=$1 AND tenant_id=$2 FOR SHARE`,
      [revision.approval_id, input.tenantId],
    )).rows;
    const approval = approvalRows[0];
    if (!approval
      || approval.approval_type !== 'market-listing-review'
      || approval.subject_type !== 'LISTING'
      || approval.subject_ref !== input.listingId) {
      throw listingFail(409, 'LISTING_APPROVAL_MISMATCH', 'the linked SEC approval does not match this listing');
    }
    if (approval.status !== 'APPROVED') {
      throw listingFail(409, 'LISTING_NOT_APPROVED', `approval status ${approval.status} does not allow publishing`);
    }
    if (approval.activation_state !== 'ACTIVATION_PENDING' && approval.activation_state !== 'ACTIVE') {
      throw listingFail(409, 'LISTING_ACTIVATION_STATE_INVALID', `approval activationState ${approval.activation_state} does not allow publishing`);
    }
    let currentHash: string;
    try {
      currentHash = approvalPayloadHash(approval.payload);
    } catch {
      throw listingFail(409, 'LISTING_APPROVAL_PAYLOAD_MISMATCH', 'stored approval payload cannot be hashed for verification');
    }
    if (currentHash !== approval.payload_hash || approval.payload_hash !== revision.payload_hash) {
      throw listingFail(409, 'LISTING_APPROVAL_PAYLOAD_MISMATCH', 'approval payloadHash does not match the submitted revision');
    }
    const payload = approval.payload as Record<string, unknown>;
    if (payload.listingId !== input.listingId || String(payload.revisionNo) !== String(revision.revision_no)) {
      throw listingFail(409, 'LISTING_APPROVAL_PAYLOAD_MISMATCH', 'approval payload does not pin the submitted revision');
    }

    const published = await tx.query(
      `UPDATE market_listing SET status='PUBLISHED', cas_version=cas_version+1, updated_at=now()
        WHERE id=$1 AND tenant_id=$2 AND status='IN_REVIEW' RETURNING *`,
      [input.listingId, input.tenantId],
    );
    if (!published.rows[0]) throw listingFail(409, 'LISTING_NOT_PUBLISHABLE', 'listing changed concurrently');
    await tx.query(
      'INSERT INTO authz_log (user_id, resource, action, data_scope, allowed) VALUES ($1,$2,$3,$4,$5)',
      [input.actorId, `market:listing:${input.listingId}`, 'mkt.listing.publish',
        JSON.stringify({ requestId: input.requestId ?? 'market-listing', reason: 'LISTING_PUBLISHED', dataScope: { listingId: input.listingId, approvalId: approval.id, revisionNo: revision.revision_no } }), true],
    );
    await enqueueOutbox(tx as Pick<PoolClient, 'query'>, 'market_listing', input.listingId, 'market.listing.published.v1', {
      listingId: input.listingId, tenantId: input.tenantId, approvalId: approval.id,
      revisionNo: revision.revision_no, revisionDigest: revision.revision_digest,
    });
    return mapListing(published.rows[0], mapRevision(revision));
  });
}

export async function getListingForTenant(
  db: QueryDb,
  input: { tenantId: string; listingId: string },
): Promise<ListingRow | null> {
  const listing = await loadListing(db, input.tenantId, input.listingId);
  if (!listing) return null;
  const revision = listing.current_revision_no
    ? await loadRevision(db, input.tenantId, input.listingId, listing.current_revision_no)
    : null;
  return mapListing(listing, revision ? mapRevision(revision) : null);
}

export async function listCatalog(
  db: QueryDb,
  input: { tenantId: string; cursor?: string; limit: number; q?: string; domain?: string },
): Promise<{ items: ListingRow[]; nextCursor: string | null }> {
  const args: unknown[] = [input.tenantId, input.limit + 1];
  let sql = `SELECT * FROM market_listing
     WHERE tenant_id=$1 AND status='PUBLISHED'`;
  if (input.domain) {
    args.push(input.domain);
    sql += ` AND domain=$${args.length}`;
  }
  if (input.q) {
    args.push(`%${input.q}%`);
    sql += ` AND (COALESCE(title,'') ILIKE $${args.length} OR COALESCE(summary,'') ILIKE $${args.length})`;
  }
  if (input.cursor) {
    args.push(input.cursor);
    sql += ` AND id > $${args.length}`;
  }
  sql += ' ORDER BY id LIMIT $2';
  const { rows } = await db.query(sql, args);
  const page = rows.slice(0, input.limit);
  const items: ListingRow[] = [];
  for (const row of page) {
    const revision = row.current_revision_no
      ? await loadRevision(db, input.tenantId, row.id, row.current_revision_no)
      : null;
    items.push(mapListing(row, revision ? mapRevision(revision) : null));
  }
  return { items, nextCursor: rows.length > input.limit ? page[page.length - 1].id : null };
}

export async function listRevisions(
  db: QueryDb,
  input: { tenantId: string; listingId: string },
): Promise<RevisionView[]> {
  const { rows } = await db.query(
    `SELECT * FROM market_listing_revision
     WHERE tenant_id=$1 AND listing_id=$2
     ORDER BY revision_no`,
    [input.tenantId, input.listingId],
  );
  return rows.map(mapRevision);
}
