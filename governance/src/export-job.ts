/**
 * EAAGP-003 S6：审计导出 ExportJob（D-13）与统一出口检查。
 *
 * 设计依据：`implementation-slices.md` §8 S6（raw／export 独立 Action；申请／生成／下载／投递**每次** PDP；
 * 含 raw 需双权限；目的地 Egress；每次动作再审计）、`data-contracts.schema.json` `$defs.exportJob`（16 必填）。
 *
 * 状态机（`$defs.exportJob.status`）：
 *   REQUESTED → AUTHORIZED → GENERATING → READY → DOWNLOADED → DELIVERED
 *   DENIED（申请阶段拒绝）／REVOKED（READY 后撤权）／EXPIRED／FAILED（生成失败）。
 *
 * 关键安全语义：
 *   1. **每个阶段都重新授权**（注入 `authorize` 回调，生产接 PDP）；不能只在申请时授权一次；
 *   2. `includesRaw=true` 必须有独立原始正文权限（`sec.auditraw.read`），且只允许同租户；
 *   3. 目的地必须在 Egress allowlist；投递（deliver）阶段再次校验目的地与 receipt；
 *   4. READY 之后撤权 → 状态 `REVOKED`，下载/投递一律 403，`downloadGrantHash` 不签发；
 *   5. 过期后下载 `EXPORT_EXPIRED`；下载授权 hash 与 job 绑定（换 job／换人不可复用）；
 *   6. 每个阶段写一条审计（注入 `audit` 回调，生产落 AuditEvent 链）。
 */
import { randomUUID } from 'node:crypto';
import { digestContent } from './compiler.js';

export const EXPORT_JOB_SCHEMA_VERSION = 'audit-export-v1';

export const EXPORT_JOB_STATUSES = [
  'REQUESTED', 'AUTHORIZED', 'GENERATING', 'READY', 'DOWNLOADED', 'DELIVERED', 'DENIED', 'EXPIRED', 'REVOKED', 'FAILED',
] as const;
export type ExportJobStatus = (typeof EXPORT_JOB_STATUSES)[number];

export const EXPORT_DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;
export const EXPORT_MAX_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type ExportErrorCode =
  | 'EXPORT_JOB_NOT_FOUND'
  | 'EXPORT_AUTHORIZATION_DENIED'
  | 'EXPORT_RAW_PERMISSION_REQUIRED'
  | 'EXPORT_EGRESS_DENIED'
  | 'EXPORT_STAGE_NOT_ALLOWED'
  | 'EXPORT_REVOKED'
  | 'EXPORT_EXPIRED'
  | 'EXPORT_RECEIPT_REQUIRED'
  | 'EXPORT_GRANT_INVALID'
  | 'RESOURCE_CONFLICT';

export class ExportJobError extends Error {
  readonly status: 403 | 404 | 409 | 410;
  readonly code: ExportErrorCode;
  constructor(status: 403 | 404 | 409 | 410, code: ExportErrorCode, message: string) {
    super(message);
    this.name = 'ExportJobError';
    this.status = status;
    this.code = code;
  }
}

export interface ExportActor {
  subjectId: string;
  tenantId: string;
  kind: 'human' | 'service';
  permissions: string[];
  roles: string[];
}

export interface ExportJob {
  schemaVersion: typeof EXPORT_JOB_SCHEMA_VERSION;
  exportJobId: string;
  tenantId: string;
  requesterSubjectId: string;
  filterCanonical: Record<string, unknown>;
  filterHash: string;
  includesRaw: boolean;
  rowCount: number;
  manifestDigest: string | null;
  classification: 'public' | 'internal' | 'confidential' | 'restricted';
  destination: string;
  status: ExportJobStatus;
  requestedAt: string;
  expiresAt: string;
  downloadGrantHash: string | null;
  deliveryReceiptDigest: string | null;
}

export interface ExportRequestInput {
  actor: ExportActor;
  filterCanonical: Record<string, unknown>;
  includesRaw?: boolean;
  classification?: ExportJob['classification'];
  destination: string;
  expiresInMs?: number;
  exportJobId?: string;
}

export type ExportStage = 'REQUEST' | 'AUTHORIZE' | 'GENERATE' | 'DOWNLOAD' | 'DELIVER';

export interface ExportAuthorization {
  allow: boolean;
  reasonCode?: string;
  decisionId?: string;
}

/** 生产接 PDP：每个阶段都必须重新求值（不以申请时的 Decision 复用）。 */
export type ExportAuthorizer = (input: {
  stage: ExportStage;
  job: ExportJob;
  actor: ExportActor;
}) => Promise<ExportAuthorization> | ExportAuthorization;

export interface ExportAuditRecord {
  stage: ExportStage;
  action: string;
  exportJobId: string;
  tenantId: string;
  actorId: string;
  outcome: 'PERMIT' | 'DENY' | 'ACCEPTED' | 'SUCCEEDED' | 'FAILED';
  safeReasonCode: string;
  decisionId?: string;
  classification?: string;
  includesRaw?: boolean;
  destination?: string;
}

export type ExportAuditSink = (record: ExportAuditRecord) => void;

export interface ExportJobServiceOptions {
  authorize: ExportAuthorizer;
  egressAllowlist: readonly string[];
  audit?: ExportAuditSink;
  now?: () => Date;
}

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const EXPORT_ACTION = 'sec.audit.export';
const EXPORT_RAW_ACTION = 'sec.auditraw.read';

function normalizeActor(actor: ExportActor): ExportActor {
  if (!isNonEmptyString(actor?.subjectId) || !isNonEmptyString(actor?.tenantId)) {
    throw new ExportJobError(403, 'EXPORT_AUTHORIZATION_DENIED', 'an authenticated export requester is required');
  }
  return {
    subjectId: actor.subjectId.trim(),
    tenantId: actor.tenantId.trim(),
    kind: actor.kind === 'service' ? 'service' : 'human',
    permissions: Array.isArray(actor.permissions) ? actor.permissions.map(String) : [],
    roles: Array.isArray(actor.roles) ? actor.roles.map(String) : [],
  };
}

function hasPermission(actor: ExportActor, permission: string): boolean {
  return actor.permissions.includes(permission) || actor.roles.includes('admin');
}

/**
 * 导出服务（进程内状态；生产落 `export_job` 表，状态迁移同口径）。
 * 每次迁移都先 `authorize` 再改状态；拒绝即 DENIED／REVOKED，不静默降级。
 */
export class ExportJobService {
  private readonly jobs = new Map<string, ExportJob>();
  private readonly authorize: ExportAuthorizer;
  private readonly egressAllowlist: readonly string[];
  private readonly audit: ExportAuditSink;
  private readonly now: () => Date;

  constructor(options: ExportJobServiceOptions) {
    if (!options?.authorize) throw new ExportJobError(403, 'EXPORT_AUTHORIZATION_DENIED', 'an authorizer is required (no implicit allow)');
    this.authorize = options.authorize;
    this.egressAllowlist = Object.freeze([...(options.egressAllowlist ?? [])].map((item) => String(item).trim()).filter(Boolean));
    this.audit = options.audit ?? (() => {});
    this.now = options.now ?? (() => new Date());
  }

  get(jobId: string): ExportJob {
    const job = this.jobs.get(jobId);
    if (!job) throw new ExportJobError(404, 'EXPORT_JOB_NOT_FOUND', 'export job not found');
    return { ...job };
  }

  list(tenantId?: string): ExportJob[] {
    return [...this.jobs.values()]
      .filter((job) => (tenantId === undefined ? true : job.tenantId === tenantId))
      .map((job) => ({ ...job }));
  }

  private emit(record: ExportAuditRecord): void {
    try {
      this.audit(record);
    } catch {
      // 审计写失败不得吞掉拒绝；调用方按返回值／异常处理（生产 audit sink 自身 fail-closed）。
    }
  }

  private async requireAllow(stage: ExportStage, job: ExportJob, actor: ExportActor): Promise<void> {
    let result: ExportAuthorization;
    try {
      result = await this.authorize({ stage, job, actor });
    } catch {
      result = { allow: false, reasonCode: 'AUTHORIZATION_UNAVAILABLE' };
    }
    if (!result || result.allow !== true) {
      const reason = result?.reasonCode ?? 'ACTION_DENIED';
      throw new ExportJobError(403, 'EXPORT_AUTHORIZATION_DENIED', `export stage ${stage} denied (${reason})`);
    }
  }

  private assertTenant(job: ExportJob, actor: ExportActor): void {
    if (job.tenantId !== actor.tenantId) {
      // 跨租户不可见：与审批详情一致 404 防枚举。
      throw new ExportJobError(404, 'EXPORT_JOB_NOT_FOUND', 'export job not found');
    }
  }

  private assertNotExpired(job: ExportJob): void {
    if (Date.parse(job.expiresAt) <= this.now().getTime()) {
      job.status = 'EXPIRED';
      throw new ExportJobError(410, 'EXPORT_EXPIRED', 'the export job has expired');
    }
  }

  private assertEgress(destination: string): string {
    const normalized = String(destination ?? '').trim();
    if (!normalized || !this.egressAllowlist.includes(normalized)) {
      throw new ExportJobError(403, 'EXPORT_EGRESS_DENIED', 'the export destination is not in the approved egress allowlist');
    }
    return normalized;
  }

  private assertStatus(job: ExportJob, allowed: readonly ExportJobStatus[], stage: ExportStage): void {
    if (!allowed.includes(job.status)) {
      throw new ExportJobError(409, 'EXPORT_STAGE_NOT_ALLOWED', `export stage ${stage} is not allowed from status ${job.status}`);
    }
  }

  /** 申请：独立 export Action；含 raw 需双权限；目的地必须在 Egress allowlist。 */
  async request(input: ExportRequestInput): Promise<ExportJob> {
    const actor = normalizeActor(input.actor);
    const includesRaw = input.includesRaw === true;
    const destination = String(input.destination ?? '').trim();
    const classification = (input.classification ?? (includesRaw ? 'confidential' : 'internal')) as ExportJob['classification'];
    if (!['public', 'internal', 'confidential', 'restricted'].includes(classification)) {
      throw new ExportJobError(409, 'EXPORT_STAGE_NOT_ALLOWED', 'classification is not allowed');
    }
    if (!hasPermission(actor, EXPORT_ACTION)) {
      this.emit({ stage: 'REQUEST', action: EXPORT_ACTION, exportJobId: input.exportJobId ?? 'pending', tenantId: actor.tenantId, actorId: actor.subjectId, outcome: 'DENY', safeReasonCode: 'ACTION_DENIED', includesRaw, destination });
      throw new ExportJobError(403, 'EXPORT_AUTHORIZATION_DENIED', `the ${EXPORT_ACTION} permission is required to request an audit export`);
    }
    if (includesRaw && !hasPermission(actor, EXPORT_RAW_ACTION)) {
      this.emit({ stage: 'REQUEST', action: EXPORT_RAW_ACTION, exportJobId: input.exportJobId ?? 'pending', tenantId: actor.tenantId, actorId: actor.subjectId, outcome: 'DENY', safeReasonCode: 'RAW_PERMISSION_REQUIRED', includesRaw, destination });
      throw new ExportJobError(403, 'EXPORT_RAW_PERMISSION_REQUIRED', `the ${EXPORT_RAW_ACTION} permission is required to include raw records`);
    }
    const allowedDestination = this.assertEgress(destination);
    const ttlMs = Math.min(
      Math.max(1_000, Number.isFinite(input.expiresInMs) ? Number(input.expiresInMs) : EXPORT_DEFAULT_TTL_MS),
      EXPORT_MAX_TTL_MS,
    );
    const now = this.now();
    const job: ExportJob = {
      schemaVersion: EXPORT_JOB_SCHEMA_VERSION,
      exportJobId: isNonEmptyString(input.exportJobId) ? input.exportJobId.trim() : `exp_${randomUUID()}`,
      tenantId: actor.tenantId,
      requesterSubjectId: actor.subjectId,
      filterCanonical: input.filterCanonical && typeof input.filterCanonical === 'object' ? { ...input.filterCanonical } : {},
      filterHash: digestContent(input.filterCanonical ?? {}),
      includesRaw,
      rowCount: 0,
      manifestDigest: null,
      classification,
      destination: allowedDestination,
      status: 'REQUESTED',
      requestedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + ttlMs).toISOString(),
      downloadGrantHash: null,
      deliveryReceiptDigest: null,
    };
    if (this.jobs.has(job.exportJobId)) throw new ExportJobError(409, 'RESOURCE_CONFLICT', 'export job id already exists');
    this.jobs.set(job.exportJobId, job);
    await this.requireAllow('REQUEST', job, actor);
    job.status = 'AUTHORIZED';
    this.emit({ stage: 'REQUEST', action: EXPORT_ACTION, exportJobId: job.exportJobId, tenantId: job.tenantId, actorId: actor.subjectId, outcome: 'ACCEPTED', safeReasonCode: 'EXPORT_REQUESTED', includesRaw, classification, destination: job.destination });
    return { ...job };
  }

  /** 生成：再次 PDP；开始 GENERATING。 */
  async startGeneration(jobId: string, actorInput: ExportActor): Promise<ExportJob> {
    const actor = normalizeActor(actorInput);
    const job = this.jobs.get(jobId);
    if (!job) throw new ExportJobError(404, 'EXPORT_JOB_NOT_FOUND', 'export job not found');
    this.assertTenant(job, actor);
    this.assertStatus(job, ['AUTHORIZED'], 'GENERATE');
    this.assertNotExpired(job);
    try {
      await this.requireAllow('GENERATE', job, actor);
    } catch (error) {
      job.status = 'DENIED';
      this.emit({ stage: 'GENERATE', action: EXPORT_ACTION, exportJobId: job.exportJobId, tenantId: job.tenantId, actorId: actor.subjectId, outcome: 'DENY', safeReasonCode: 'EXPORT_GENERATE_DENIED' });
      throw error;
    }
    job.status = 'GENERATING';
    this.emit({ stage: 'GENERATE', action: EXPORT_ACTION, exportJobId: job.exportJobId, tenantId: job.tenantId, actorId: actor.subjectId, outcome: 'ACCEPTED', safeReasonCode: 'EXPORT_GENERATING' });
    return { ...job };
  }

  /** 生成完成：写 rowCount + manifestDigest → READY；READY 之后下载／投递都要重新授权。 */
  async completeGeneration(jobId: string, input: { actor: ExportActor; rowCount: number; manifestDigest: string }): Promise<ExportJob> {
    const actor = normalizeActor(input.actor);
    const job = this.jobs.get(jobId);
    if (!job) throw new ExportJobError(404, 'EXPORT_JOB_NOT_FOUND', 'export job not found');
    this.assertTenant(job, actor);
    this.assertStatus(job, ['GENERATING'], 'GENERATE');
    if (!Number.isInteger(input.rowCount) || input.rowCount < 0) throw new ExportJobError(409, 'EXPORT_STAGE_NOT_ALLOWED', 'rowCount must be a non-negative integer');
    if (!isNonEmptyString(input.manifestDigest)) throw new ExportJobError(409, 'EXPORT_STAGE_NOT_ALLOWED', 'manifestDigest is required');
    job.rowCount = input.rowCount;
    job.manifestDigest = input.manifestDigest.trim();
    job.status = 'READY';
    this.emit({ stage: 'GENERATE', action: EXPORT_ACTION, exportJobId: job.exportJobId, tenantId: job.tenantId, actorId: actor.subjectId, outcome: 'SUCCEEDED', safeReasonCode: 'EXPORT_READY', includesRaw: job.includesRaw, classification: job.classification });
    return { ...job };
  }

  /** 下载：READY 后撤权 → REVOKED；每次下载重新 PDP；签发与 job／actor 绑定的 grant hash。 */
  async download(jobId: string, actorInput: ExportActor): Promise<{ job: ExportJob; downloadGrantHash: string }> {
    const actor = normalizeActor(actorInput);
    const job = this.jobs.get(jobId);
    if (!job) throw new ExportJobError(404, 'EXPORT_JOB_NOT_FOUND', 'export job not found');
    this.assertTenant(job, actor);
    if (job.status === 'REVOKED') throw new ExportJobError(403, 'EXPORT_REVOKED', 'the export job was revoked after generation');
    this.assertStatus(job, ['READY'], 'DOWNLOAD');
    this.assertNotExpired(job);
    try {
      await this.requireAllow('DOWNLOAD', job, actor);
    } catch (error) {
      // READY 之后撤权：终止下载并把 job 置 REVOKED（不删除已生成证据）。
      job.status = 'REVOKED';
      this.emit({ stage: 'DOWNLOAD', action: EXPORT_ACTION, exportJobId: job.exportJobId, tenantId: job.tenantId, actorId: actor.subjectId, outcome: 'DENY', safeReasonCode: 'EXPORT_REVOKED', includesRaw: job.includesRaw });
      throw new ExportJobError(403, 'EXPORT_REVOKED', 'the export job was revoked or the requester lost permission after generation');
    }
    const grant = `grant_${digestContent({ job: job.exportJobId, tenant: job.tenantId, requester: mapActorId(actor), manifest: job.manifestDigest, filter: job.filterHash }).slice(7, 39)}`;
    job.downloadGrantHash = grant;
    job.status = 'DOWNLOADED';
    this.emit({ stage: 'DOWNLOAD', action: EXPORT_ACTION, exportJobId: job.exportJobId, tenantId: job.tenantId, actorId: actor.subjectId, outcome: 'SUCCEEDED', safeReasonCode: 'EXPORT_DOWNLOADED', includesRaw: job.includesRaw });
    return { job: { ...job }, downloadGrantHash: grant };
  }

  /** 投递：目的地再次 Egress 校验 + 必须给出 receipt；成功后 DELIVERED。 */
  async deliver(jobId: string, input: { actor: ExportActor; destination: string; deliveryReceiptDigest: string }): Promise<ExportJob> {
    const actor = normalizeActor(input.actor);
    const job = this.jobs.get(jobId);
    if (!job) throw new ExportJobError(404, 'EXPORT_JOB_NOT_FOUND', 'export job not found');
    this.assertTenant(job, actor);
    if (job.status === 'REVOKED') throw new ExportJobError(403, 'EXPORT_REVOKED', 'the export job was revoked after generation');
    this.assertStatus(job, ['DOWNLOADED', 'READY'], 'DELIVER');
    this.assertNotExpired(job);
    const destination = this.assertEgress(input.destination);
    if (destination !== job.destination) {
      throw new ExportJobError(403, 'EXPORT_EGRESS_DENIED', 'the delivery destination differs from the authorized export destination');
    }
    if (!isNonEmptyString(input.deliveryReceiptDigest)) {
      throw new ExportJobError(409, 'EXPORT_RECEIPT_REQUIRED', 'a delivery receipt digest is required before marking an export as DELIVERED');
    }
    await this.requireAllow('DELIVER', job, actor);
    job.deliveryReceiptDigest = input.deliveryReceiptDigest.trim();
    job.status = 'DELIVERED';
    this.emit({ stage: 'DELIVER', action: EXPORT_ACTION, exportJobId: job.exportJobId, tenantId: job.tenantId, actorId: actor.subjectId, outcome: 'SUCCEEDED', safeReasonCode: 'EXPORT_DELIVERED', destination });
    return { ...job };
  }

  /** 撤权：任何阶段都可置 REVOKED，保留 job 与已生成 manifest（不删除证据）。 */
  revoke(jobId: string, reason: string, actorInput: ExportActor): ExportJob {
    const actor = normalizeActor(actorInput);
    const job = this.jobs.get(jobId);
    if (!job) throw new ExportJobError(404, 'EXPORT_JOB_NOT_FOUND', 'export job not found');
    this.assertTenant(job, actor);
    if (job.status === 'DELIVERED') {
      throw new ExportJobError(409, 'EXPORT_STAGE_NOT_ALLOWED', 'a delivered export cannot be revoked; open a compensation flow');
    }
    job.status = 'REVOKED';
    this.emit({ stage: 'DOWNLOAD', action: EXPORT_ACTION, exportJobId: job.exportJobId, tenantId: job.tenantId, actorId: actor.subjectId, outcome: 'DENY', safeReasonCode: reason || 'EXPORT_REVOKED' });
    return { ...job };
  }

  /** 过期收口：由定时任务调用；返回被置为 EXPIRED 的 job。 */
  expireStale(): ExportJob[] {
    const now = this.now().getTime();
    const expired: ExportJob[] = [];
    for (const job of this.jobs.values()) {
      if (['REQUESTED', 'AUTHORIZED', 'GENERATING', 'READY', 'DOWNLOADED'].includes(job.status) && Date.parse(job.expiresAt) <= now) {
        job.status = 'EXPIRED';
        expired.push({ ...job });
      }
    }
    return expired;
  }
}

const mapActorId = (actor: ExportActor) => actor.subjectId;

/** 视图投影：不含原始 filter 内容，只暴露 hash（导出正文走独立下载）。 */
export function exportJobView(job: ExportJob): Record<string, unknown> {
  return {
    schemaVersion: job.schemaVersion,
    exportJobId: job.exportJobId,
    tenantId: job.tenantId,
    requesterSubjectId: job.requesterSubjectId,
    filterHash: job.filterHash,
    includesRaw: job.includesRaw,
    rowCount: job.rowCount,
    manifestDigest: job.manifestDigest,
    classification: job.classification,
    destination: job.destination,
    status: job.status,
    requestedAt: job.requestedAt,
    expiresAt: job.expiresAt,
    downloadGrantHash: job.downloadGrantHash,
    deliveryReceiptDigest: job.deliveryReceiptDigest,
  };
}
