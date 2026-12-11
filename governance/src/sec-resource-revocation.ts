/**
 * TC-SEC-02：资源吊销双人复核、安全事件号、R-05 202 REQUESTED。
 * 一期专用 sec_resource_revocation（S-C：不新增第 5 类 approvals kind；二期并入 approvals）。
 * 约束：request 与 approve 不能同一 Principal（S-E）；break-glass 与事后复核不能同一 Principal。
 * SEC-01 F1：租户只取自认证上下文（body/query tenantId 仅为选择器，须属于 auth.tenantIds，否则 403 TENANT_ACCESS_DENIED）；
 *   按路径寻址的跨租户对象对外 404（防枚举），真实原因写 authz_log（deny 时总写）。
 * SEC-01 F2：SoD 与角色无关——admin / security-approver 也不能批准（或驳回）自己发起的请求。
 * SEC-01 F3：break-glass 使用独立权限 sec.resource.revoke.breakglass（不复用 approve、不含常驻 admin），
 *   必须带 securityIncidentId，且事件开立超过 24h 即拒绝（与 CRL 24h fail-closed 口径一致）。
 */
import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { permissionGrantsAction } from './action-registry.js';
import { singleTenant, tenantScope } from './fleet-auth.js';
import { applyApprovedResourceRevocation, checkRevocationPreconditions } from './flt-dsh-resource.js';

export const SEC_RESOURCE_REVOCATION_TTL_MS = 15 * 60 * 1000;
export const SEC_BREAK_GLASS_REVIEW_MS = 24 * 60 * 60 * 1000;
/** F3：break-glass 只能引用 24h 内开立的安全事件；超时 fail-closed（与 CRL 24h 口径一致）。 */
export const SEC_BREAK_GLASS_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * K1：过期路径的 UPDATE 影响行数异常时，用于记日志/告警。
 * 路由传 Fastify 的 req.log；直接调用服务函数时可注入，缺省回退 console.error。
 */
export interface RevocationLogger {
  warn?: (details: Record<string, unknown>, message: string) => void;
  error?: (details: Record<string, unknown>, message: string) => void;
}

/**
 * 一期权限点（历史别名，保留用于调用方权限匹配）。
 * D-07（li 2026-11-17）：审计只写 canonical；别名只在边界转换。
 * `permissionGrantsAction` 会把这里的别名归一到 `SEC_RESOURCE_REVOCATION_ACTIONS` 后再比较，
 * 因此调用方持旧权限点串或 canonical 串都能通过；审计一律写 canonical。
 */
export const SEC_RESOURCE_REVOCATION_PERMISSIONS = {
  request: 'mkt.resource.revoke.request',
  approve: 'sec.resource.revoke.approve',
  breakGlass: 'sec.resource.revoke.breakglass',
} as const;

/** canonical Action（action-registry.json；审计与 authorization_decisions 只用这一组）。 */
export const SEC_RESOURCE_REVOCATION_ACTIONS = {
  request: 'mkt.resource.revoke',
  approve: 'sec.resourcerevocation.approve',
  breakGlass: 'sec.resourcerevocation.breakglass',
  read: 'sec.resourcerevocation.read',
  review: 'sec.resourcerevocation.review',
  incidentCreate: 'sec.securityincident.create',
} as const;

const REQUEST_ROLES = ['admin', 'operator', 'sec-responder', 'security-approver'];
const APPROVE_ROLES = ['admin', 'sec-approver', 'security-approver'];
/** F3：break-glass 不是常驻 admin（permission-matrix），只授予专门角色或显式权限点。 */
const BREAK_GLASS_ROLES = ['sec-breakglass', 'security-breakglass'];

export const SEC_RESOURCE_REVOCATION_STATUS = [
  'REQUESTED', 'APPROVED', 'REVOKED', 'REJECTED', 'EXPIRED', 'CANCELLED',
  'BREAK_GLASS_EXECUTED', 'POST_REVIEWED',
] as const;
export type SecResourceRevocationStatus = (typeof SEC_RESOURCE_REVOCATION_STATUS)[number];

export interface AuthContext {
  userId?: string;
  roles?: string[];
  tenantIds?: string[];
  defaultTenantId?: string | null;
  permissions?: string[];
}

export interface CreateRevocationInput {
  tenantId: string;
  resourceId: string;
  expectedRevision?: number | null;
  reason: string;
  reasonNote?: string | null;
  securityIncidentId: string;
  externalIncidentRef?: string | null;
  impact?: Record<string, unknown>;
  requestedBy: string;
  now?: Date;
}

export interface BreakGlassInput {
  tenantId: string;
  resourceId: string;
  reason: string;
  reasonNote?: string | null;
  securityIncidentId: string;
  externalIncidentRef?: string | null;
  impact?: Record<string, unknown>;
  actor: string;
  now?: Date;
}

type Failure = { status: number; code: string; message: string; details?: unknown };

const fail = (status: number, code: string, message: string, details?: unknown): Failure => ({ status, code, message, details });
const isFailure = (value: unknown): value is Failure => Boolean(value && typeof value === 'object' && 'code' in value);

function canonicalJson(value: unknown): string {
  const normalize = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map((item) => (item === undefined ? null : normalize(item)));
    if (input && typeof input === 'object') {
      return Object.fromEntries(
        Object.keys(input as Record<string, unknown>).sort().flatMap((key) => {
          const item = (input as Record<string, unknown>)[key];
          return item === undefined ? [] : [[key, normalize(item)]];
        }),
      );
    }
    return input;
  };
  return JSON.stringify(normalize(value)) ?? 'null';
}

export const resourceRevocationPayloadHash = (input: Record<string, unknown>): string =>
  'sha256:' + createHash('sha256').update(canonicalJson(input)).digest('hex');

export function isoNow(now?: Date): string {
  return (now ?? new Date()).toISOString();
}

export function securityIncidentDay(now?: Date): string {
  return (now ?? new Date()).toISOString().slice(0, 10).replace(/-/g, '');
}

export function formatSecurityIncidentId(day: string, sequence: number): string {
  return `sec-inc-${day}-${String(sequence).padStart(4, '0')}`;
}

export function mapRevocationRow(row: any): Record<string, unknown> {
  return {
    revocationRequestId: row.id,
    tenantId: row.tenant_id,
    resourceId: row.resource_id,
    expectedRevision: row.expected_revision,
    reason: row.reason,
    reasonNote: row.reason_note,
    securityIncidentId: row.security_incident_id,
    externalIncidentRef: row.external_incident_ref,
    status: row.status,
    payloadHash: row.payload_hash,
    impact: row.impact ?? {},
    requestedBy: row.requested_by,
    requestedAt: row.requested_at,
    expiresAt: row.expires_at,
    approvedBy: row.approved_by,
    approvedAt: row.approved_at,
    rejectedBy: row.rejected_by,
    rejectedAt: row.rejected_at,
    breakGlass: row.break_glass_by
      ? {
          by: row.break_glass_by,
          at: row.break_glass_at,
          postReviewDeadline: row.post_review_deadline,
          postReviewStatus: row.post_review_status,
          postReviewBy: row.post_review_by,
          postReviewAt: row.post_review_at,
        }
      : null,
    cascade: row.cascade ?? null,
  };
}

/** 租户内按日递增的安全事件号；唯一键 (tenant_id, id)，并发安全。 */
export async function nextSecurityIncidentNumber(pool: Pool, tenantId: string, now?: Date): Promise<{ day: string; sequence: number }> {
  const day = securityIncidentDay(now);
  const result = await pool.query(
    `INSERT INTO sec_security_incident_seq (tenant_id, day, next_no)
     VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, day) DO UPDATE SET next_no = sec_security_incident_seq.next_no + 1
     RETURNING next_no`,
    [tenantId, day],
  );
  return { day, sequence: Number(result.rows[0].next_no) };
}

export async function createSecurityIncident(pool: Pool, input: {
  tenantId: string; mode?: 'STANDARD' | 'BREAK_GLASS'; reason?: string | null;
  externalIncidentRef?: string | null; createdBy: string; now?: Date;
}): Promise<Record<string, unknown>> {
  const { day, sequence } = await nextSecurityIncidentNumber(pool, input.tenantId, input.now);
  const id = formatSecurityIncidentId(day, sequence);
  const result = await pool.query(
    `INSERT INTO sec_security_incident (id, tenant_id, mode, reason, external_incident_ref, created_by, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [id, input.tenantId, input.mode ?? 'STANDARD', input.reason ?? null, input.externalIncidentRef ?? null, input.createdBy, isoNow(input.now)],
  );
  const row = result.rows[0];
  return {
    securityIncidentId: row.id,
    tenantId: row.tenant_id,
    mode: row.mode,
    reason: row.reason,
    externalIncidentRef: row.external_incident_ref,
    createdBy: row.created_by,
    createdAt: row.created_at,
  };
}

export async function ensureSecurityIncident(pool: Pool, tenantId: string, incidentId: string): Promise<void> {
  const result = await pool.query('SELECT 1 FROM sec_security_incident WHERE tenant_id=$1 AND id=$2', [tenantId, incidentId]);
  if (!result.rows[0]) throw fail(422, 'SECURITY_INCIDENT_REQUIRED', `security incident ${incidentId} does not exist in tenant ${tenantId}`);
}

export async function createResourceRevocation(pool: Pool, input: CreateRevocationInput): Promise<Record<string, unknown>> {
  if (!input.resourceId?.trim()) throw fail(400, 'RESOURCE_ID_REQUIRED', 'resourceId is required');
  if (!input.reason?.trim()) throw fail(400, 'REVOCATION_REASON_REQUIRED', 'reason is required');
  if (!input.securityIncidentId?.trim()) throw fail(422, 'SECURITY_INCIDENT_REQUIRED', 'securityIncidentId is required (S-D)');
  await ensureSecurityIncident(pool, input.tenantId, input.securityIncidentId);

  const now = input.now ?? new Date();
  const expiresAt = new Date(now.getTime() + SEC_RESOURCE_REVOCATION_TTL_MS);
  const id = `rvk.${now.getTime().toString(36)}.${randomUUID().slice(0, 8)}`;
  const impact = input.impact ?? {};
  const payloadHash = resourceRevocationPayloadHash({
    schema: 'eaagp.resource-revocation.request/v1',
    tenantId: input.tenantId,
    resourceId: input.resourceId,
    expectedRevision: input.expectedRevision ?? null,
    reason: input.reason,
    reasonNote: input.reasonNote ?? null,
    securityIncidentId: input.securityIncidentId,
    externalIncidentRef: input.externalIncidentRef ?? null,
    impact,
    requestedBy: input.requestedBy,
  });
  const result = await pool.query(
    `INSERT INTO sec_resource_revocation
       (id, tenant_id, resource_id, expected_revision, reason, reason_note, security_incident_id,
        external_incident_ref, status, payload_hash, impact, requested_by, requested_at, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'REQUESTED',$9,$10,$11,$12,$13)
     RETURNING *`,
    [id, input.tenantId, input.resourceId, input.expectedRevision ?? null, input.reason, input.reasonNote ?? null,
      input.securityIncidentId, input.externalIncidentRef ?? null, payloadHash, JSON.stringify(impact), input.requestedBy,
      isoNow(now), expiresAt.toISOString()],
  );
  return mapRevocationRow(result.rows[0]);
}

export async function breakGlassResourceRevocation(pool: Pool, input: BreakGlassInput): Promise<Record<string, unknown>> {
  if (!input.securityIncidentId?.trim()) throw fail(422, 'SECURITY_INCIDENT_REQUIRED', 'securityIncidentId is required (S-D)');
  const now = input.now ?? new Date();
  const incident = await pool.query(
    'SELECT created_at FROM sec_security_incident WHERE tenant_id=$1 AND id=$2',
    [input.tenantId, input.securityIncidentId],
  );
  if (!incident.rows[0]) {
    throw fail(422, 'SECURITY_INCIDENT_REQUIRED', `security incident ${input.securityIncidentId} does not exist in tenant ${input.tenantId}`);
  }
  // F3：超过 24h 的事件不能再用于 break-glass（fail-closed，需重新开立事件）。
  const incidentAgeMs = now.getTime() - new Date(incident.rows[0].created_at).getTime();
  if (!(incidentAgeMs <= SEC_BREAK_GLASS_WINDOW_MS)) {
    throw fail(403, 'BREAK_GLASS_WINDOW_EXPIRED', 'break-glass requires a security incident opened within the last 24h', {
      securityIncidentId: input.securityIncidentId, incidentCreatedAt: incident.rows[0].created_at,
    });
  }
  const id = `rvk.bg.${now.getTime().toString(36)}.${randomUUID().slice(0, 8)}`;
  const impact = input.impact ?? {};
  const payloadHash = resourceRevocationPayloadHash({
    schema: 'eaagp.resource-revocation.breakglass/v1', tenantId: input.tenantId, resourceId: input.resourceId,
    reason: input.reason, securityIncidentId: input.securityIncidentId, impact, actor: input.actor,
  });
  const postReviewDeadline = new Date(now.getTime() + SEC_BREAK_GLASS_REVIEW_MS);
  const result = await pool.query(
    `INSERT INTO sec_resource_revocation
       (id, tenant_id, resource_id, reason, reason_note, security_incident_id, external_incident_ref, status,
        payload_hash, impact, requested_by, requested_at, expires_at, break_glass_by, break_glass_at,
        post_review_deadline, post_review_status, cascade)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'BREAK_GLASS_EXECUTED',$8,$9,$10,$11,$12,$13,$14,$15,'PENDING',$16)
     RETURNING *`,
    [id, input.tenantId, input.resourceId, input.reason, input.reasonNote ?? null, input.securityIncidentId,
      input.externalIncidentRef ?? null, payloadHash, JSON.stringify(impact), input.actor, isoNow(now),
      new Date(now.getTime() + SEC_RESOURCE_REVOCATION_TTL_MS).toISOString(), input.actor, isoNow(now),
      postReviewDeadline.toISOString(), JSON.stringify({ executedAt: isoNow(now), mode: 'BREAK_GLASS' })],
  );
  return mapRevocationRow(result.rows[0]);
}

/** 主体比较：trim + 小写，避免 'U.Ops ' 与 'u.ops' 被当作不同主体。 */
export function samePrincipal(a: unknown, b: unknown): boolean {
  const norm = (v: unknown) => String(v ?? '').trim().toLowerCase();
  return norm(a) !== '' && norm(a) === norm(b);
}

/** K1：影响行数异常时记日志/告警；日志失败不得掩盖原始失败。 */
function reportExpiryAnomaly(logger: RevocationLogger | undefined, details: Record<string, unknown>): void {
  const message = 'sec_resource_revocation EXPIRED update affected an unexpected number of rows';
  if (logger?.error) {
    try {
      logger.error(details, message);
      return;
    } catch {
      // fall through to console.error
    }
  }
  console.error(`[sec-resource-revocation] ${message}`, details);
}

export async function decideResourceRevocation(pool: Pool, input: {
  tenantId: string; id: string; approver: string; decision: 'APPROVE' | 'REJECT'; reason?: string | null; now?: Date;
  logger?: RevocationLogger;
}): Promise<Record<string, unknown>> {
  if (input.decision !== 'APPROVE' && input.decision !== 'REJECT') throw fail(400, 'BAD_DECISION', 'decision must be APPROVE or REJECT');
  const client: PoolClient = await pool.connect();
  let committed = false;
  try {
    await client.query('BEGIN');
    const found = await client.query('SELECT * FROM sec_resource_revocation WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [input.tenantId, input.id]);
    const row = found.rows[0];
    if (!row) throw fail(404, 'RESOURCE_REVOCATION_NOT_FOUND', `resource revocation ${input.id} not found`);
    if (row.status !== 'REQUESTED') throw fail(409, 'RESOURCE_REVOCATION_NOT_PENDING', `status ${row.status} cannot be decided`);
    const now = input.now ?? new Date();
    if (new Date(row.expires_at).getTime() <= now.getTime()) {
      // QA P1-3：EXPIRED 必须持久化，不能随 410 一起被回滚。
      // K1：UPDATE 必须恰好命中 1 行；影响行数异常说明 EXPIRED 没有落库，记日志/告警后 fail-closed，不得返回 410 冒充已持久化。
      const expired = await client.query(
        "UPDATE sec_resource_revocation SET status='EXPIRED', updated_at=now() WHERE tenant_id=$1 AND id=$2 AND status='REQUESTED'",
        [input.tenantId, input.id],
      );
      const affectedRows = expired.rowCount ?? 0;
      if (affectedRows !== 1) {
        const details = { tenantId: input.tenantId, revocationRequestId: input.id, affectedRows, expectedRows: 1 };
        reportExpiryAnomaly(input.logger, details);
        throw fail(500, 'REVOCATION_EXPIRE_PERSIST_FAILED', 'EXPIRED status was not persisted; the revocation request is unchanged', details);
      }
      await client.query('COMMIT');
      committed = true;
      throw fail(410, 'REVOCATION_REQUEST_EXPIRED', 'revocation request TTL expired; request again');
    }
    // F2：SoD 只看主体，与角色无关（admin / security-approver 同样不能自批）；比较前做规范化，防大小写/空白绕过。
    if (samePrincipal(row.requested_by, input.approver)) throw fail(403, 'SOD_VIOLATION', 'request and approve must be different principals');
    const approved = input.decision === 'APPROVE';
    const update = await client.query(
      `UPDATE sec_resource_revocation
         SET status=$3, approved_by=$4, approved_at=$5, rejected_by=$6, rejected_at=$7, updated_at=now()
       WHERE tenant_id=$1 AND id=$2 RETURNING *`,
      [input.tenantId, input.id, approved ? 'APPROVED' : 'REJECTED', approved ? input.approver : null,
        approved ? isoNow(now) : null, approved ? null : input.approver, approved ? null : isoNow(now)],
    );
    // FLT S1b：审批通过才把 DSHResource 置 REVOKED（R-05；资源表不存在时由 FLT 返回 TABLE_MISSING，不阻断审批）。
    const resourceRevocation = approved
      ? await applyApprovedResourceRevocation(client, {
        tenantId: input.tenantId,
        resourceId: row.resource_id,
        revocationRequestId: input.id,
        actor: input.approver,
        reason: input.reason ?? row.reason,
        now,
      })
      : null;
    await client.query(
      `INSERT INTO sec_resource_revocation_decision (id, tenant_id, revocation_id, principal_id, decision, reason, decided_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [`dec.${randomUUID()}`, input.tenantId, input.id, input.approver, input.decision, input.reason ?? null, isoNow(now)],
    );
    await client.query('COMMIT');
    committed = true;
    return { ...mapRevocationRow(update.rows[0]), resourceRevocation };
  } catch (error) {
    if (!committed) await client.query('ROLLBACK').catch(() => {});
    if ((error as any)?.code === '23505') throw fail(409, 'RESOURCE_REVOCATION_ALREADY_DECIDED', 'this principal already decided this revocation request');
    throw error;
  } finally {
    client.release();
  }
}

export async function postReviewBreakGlass(pool: Pool, input: {
  tenantId: string; id: string; reviewer: string; reason?: string | null; now?: Date;
}): Promise<Record<string, unknown>> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const found = await client.query('SELECT * FROM sec_resource_revocation WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [input.tenantId, input.id]);
    const row = found.rows[0];
    if (!row) throw fail(404, 'RESOURCE_REVOCATION_NOT_FOUND', `resource revocation ${input.id} not found`);
    if (row.status !== 'BREAK_GLASS_EXECUTED') throw fail(409, 'BREAK_GLASS_POST_REVIEW_NOT_PENDING', `status ${row.status} has no pending post-review`);
    if (row.break_glass_by && samePrincipal(row.break_glass_by, input.reviewer)) throw fail(403, 'SOD_VIOLATION', 'break-glass actor and post-reviewer must be different principals');
    const now = input.now ?? new Date();
    const late = row.post_review_deadline ? now.getTime() > new Date(row.post_review_deadline).getTime() : false;
    const update = await client.query(
      `UPDATE sec_resource_revocation
         SET status='POST_REVIEWED', post_review_status='COMPLETED', post_review_by=$3, post_review_at=$4, updated_at=now()
       WHERE tenant_id=$1 AND id=$2 RETURNING *`,
      [input.tenantId, input.id, input.reviewer, isoNow(now)],
    );
    await client.query(
      `INSERT INTO sec_resource_revocation_decision (id, tenant_id, revocation_id, principal_id, decision, reason, decided_at)
       VALUES ($1,$2,$3,$4,'POST_REVIEW',$5,$6)`,
      [`dec.${randomUUID()}`, input.tenantId, input.id, input.reviewer, input.reason ?? null, isoNow(now)],
    );
    await client.query('COMMIT');
    return { ...mapRevocationRow(update.rows[0]), late };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function listResourceRevocations(pool: Pool, tenantId: string | string[], filter: {
  status?: string; resourceId?: string; incidentId?: string; limit?: number;
}): Promise<Record<string, unknown>[]> {
  const args: unknown[] = [Array.isArray(tenantId) ? tenantId : [tenantId]];
  let sql = 'SELECT * FROM sec_resource_revocation WHERE tenant_id = ANY($1::text[])';
  if (filter.status) { args.push(filter.status); sql += ` AND status=$${args.length}`; }
  if (filter.resourceId) { args.push(filter.resourceId); sql += ` AND resource_id=$${args.length}`; }
  if (filter.incidentId) { args.push(filter.incidentId); sql += ` AND security_incident_id=$${args.length}`; }
  args.push(Math.min(Math.max(filter.limit ?? 100, 1), 200));
  sql += ` ORDER BY requested_at DESC LIMIT $${args.length}`;
  const result = await pool.query(sql, args);
  return result.rows.map(mapRevocationRow);
}

export async function getResourceRevocation(pool: Pool, tenantId: string, id: string): Promise<Record<string, unknown> | null> {
  const result = await pool.query('SELECT * FROM sec_resource_revocation WHERE tenant_id=$1 AND id=$2', [tenantId, id]);
  return result.rows[0] ? mapRevocationRow(result.rows[0]) : null;
}

function authOf(req: FastifyRequest): AuthContext | null {
  const auth = (req as any).auth as AuthContext | undefined;
  return auth?.userId ? auth : null;
}

const authDisabled = () => process.env.AUTH_DISABLED === 'true';

const hasAnyRole = (auth: AuthContext, roles: string[]) => (auth.roles ?? []).some((role) => roles.includes(role));
/** D-07 边界转换：调用方权限点可以是别名或 canonical，匹配前统一归一。 */
const hasPermission = (auth: AuthContext, permission: string) => permissionGrantsAction(auth.permissions, permission);

function canApprove(auth: AuthContext): boolean {
  return hasAnyRole(auth, APPROVE_ROLES) || hasPermission(auth, SEC_RESOURCE_REVOCATION_ACTIONS.approve);
}

function canRequest(auth: AuthContext): boolean {
  return hasAnyRole(auth, REQUEST_ROLES) || hasPermission(auth, SEC_RESOURCE_REVOCATION_ACTIONS.request);
}

/** F3：独立于 canApprove；admin 不隐含 break-glass。 */
function canBreakGlass(auth: AuthContext): boolean {
  return hasAnyRole(auth, BREAK_GLASS_ROLES) || hasPermission(auth, SEC_RESOURCE_REVOCATION_ACTIONS.breakGlass);
}

async function writeAuthzLog(
  pool: Pool,
  input: { userId: string; resource: string; action: string; dataScope: string | null; allowed: boolean },
): Promise<void> {
  await pool.query(
    'INSERT INTO authz_log (user_id,resource,action,data_scope,allowed) VALUES ($1,$2,$3,$4,$5)',
    [input.userId, input.resource, input.action, input.dataScope, input.allowed],
  );
}

type AuthzTarget = { actor: string; action: string; resource: string };

/** deny 时总写 authz_log（写失败不吞掉原始拒绝）。data_scope 记真实原因码。 */
async function logDeny(pool: Pool, target: AuthzTarget, code: string): Promise<void> {
  await writeAuthzLog(pool, { userId: target.actor, resource: target.resource, action: target.action, dataScope: code, allowed: false }).catch(() => {});
}

async function logAllow(pool: Pool, target: AuthzTarget, tenantId: string): Promise<void> {
  await writeAuthzLog(pool, { userId: target.actor, resource: target.resource, action: target.action, dataScope: `tenant:${tenantId}`, allowed: true }).catch(() => {});
}

async function requirePermission(pool: Pool, target: AuthzTarget, allowed: boolean, permission: string): Promise<void> {
  if (allowed) return;
  await logDeny(pool, target, 'AUTHZ_DENIED');
  throw fail(403, 'AUTHZ_DENIED', `${permission} is required`);
}

const failureCode = (error: unknown) => (isFailure(error) ? error.code : 'AUTHZ_ERROR');

/**
 * F1：创建类请求的租户解析。body/query tenantId 只是选择器，必须属于 auth.tenantIds；
 * 未带选择器时用认证上下文的唯一租户或 defaultTenantId（fleet-auth.singleTenant）。
 */
async function resolveTenant(pool: Pool, req: FastifyRequest, target: AuthzTarget, requested: unknown): Promise<string> {
  try {
    return singleTenant(req, requested === '' || requested === null ? undefined : requested);
  } catch (error) {
    await logDeny(pool, target, failureCode(error));
    throw error;
  }
}

/** F1：查询类请求的租户集合（成员资格校验 + 可选选择器）。 */
async function resolveTenantScope(pool: Pool, req: FastifyRequest, target: AuthzTarget, requested: unknown): Promise<string[] | null> {
  const selector = requested === '' || requested === null ? undefined : requested;
  if (authDisabled()) return typeof selector === 'string' ? [selector] : null;
  try {
    return tenantScope(req, selector);
  } catch (error) {
    await logDeny(pool, target, failureCode(error));
    throw error;
  }
}

/**
 * F1：按路径寻址的撤权对象。先校验成员资格/选择器，再按 id 查对象；
 * 对象不在可见租户内 → 对外 404 RESOURCE_REVOCATION_NOT_FOUND（防枚举），authz_log 记 TENANT_ACCESS_DENIED。
 */
async function resolveRevocationTenant(pool: Pool, req: FastifyRequest, target: AuthzTarget, id: string, requested: unknown): Promise<string> {
  const tenants = await resolveTenantScope(pool, req, target, requested);
  const { rows } = await pool.query('SELECT tenant_id FROM sec_resource_revocation WHERE id=$1', [id]);
  if (!rows[0]) throw fail(404, 'RESOURCE_REVOCATION_NOT_FOUND', 'resource revocation not found');
  if (tenants && !tenants.includes(rows[0].tenant_id)) {
    await logDeny(pool, target, 'TENANT_ACCESS_DENIED');
    throw fail(404, 'RESOURCE_REVOCATION_NOT_FOUND', 'resource revocation not found');
  }
  return rows[0].tenant_id as string;
}

/** 业务层 403（SOD_VIOLATION / BREAK_GLASS_WINDOW_EXPIRED 等）也写 deny；成功写 allowed=true。 */
async function audited<T>(pool: Pool, target: AuthzTarget, tenantId: string, run: () => Promise<T>): Promise<T> {
  try {
    const result = await run();
    await logAllow(pool, target, tenantId);
    return result;
  } catch (error) {
    if (isFailure(error) && error.status === 403) await logDeny(pool, target, error.code);
    throw error;
  }
}

function sendFailure(reply: FastifyReply, error: unknown) {
  if (isFailure(error)) {
    return reply.code(error.status).send({ error: { code: error.code, message: error.message, details: error.details } });
  }
  return reply.code(500).send({ error: { code: 'INTERNAL', message: error instanceof Error ? error.message : String(error) } });
}

const wrap = (handler: (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>) =>
  async (req: FastifyRequest, reply: FastifyReply) => {
    try { return await handler(req, reply); } catch (error) { return sendFailure(reply, error); }
  };

function requireAuth(req: FastifyRequest): AuthContext {
  const auth = authOf(req);
  if (!auth) throw fail(401, 'AUTH_REQUIRED', 'authenticated principal is required');
  return auth;
}

export function registerSecResourceRevocation(app: FastifyInstance, pool: Pool) {
  // R-05：提交吊销请求 → 202 REQUESTED，资源状态不变；TTL 15min。
  app.post('/api/v1/market/dsh/resources/:resourceId/revoke', wrap(async (req, reply) => {
    const auth = requireAuth(req);
    const resourceId = (req.params as any).resourceId as string;
    const target = { actor: auth.userId!, action: SEC_RESOURCE_REVOCATION_ACTIONS.request, resource: `dsh_resource:${resourceId}` };
    await requirePermission(pool, target, canRequest(auth), SEC_RESOURCE_REVOCATION_ACTIONS.request);
    const body = (req.body ?? {}) as any;
    const tenantId = await resolveTenant(pool, req, target, body.tenantId);
    const row = await audited(pool, target, tenantId, async () => {
      // FLT S1b：R-05 前置条件（确认串 + 资源 revision CAS）；资源不存在时放行给审批流程。
      await checkRevocationPreconditions(pool, {
        tenantId, resourceId,
        expectedRevision: body.expectedRevision ?? null,
        confirmResourceId: body.confirmResourceId ?? null,
      });
      return createResourceRevocation(pool, {
        tenantId, resourceId, expectedRevision: body.expectedRevision ?? null,
        reason: body.reason, reasonNote: body.reasonNote ?? null, securityIncidentId: body.securityIncidentId,
        externalIncidentRef: body.externalIncidentRef ?? null, impact: body.impact ?? {}, requestedBy: auth.userId!,
      });
    });
    return reply.code(202).send({
      status: 'REQUESTED',
      resourceState: 'UNCHANGED',
      revocationRequestId: row.revocationRequestId,
      payloadHash: row.payloadHash,
      expiresAt: row.expiresAt,
      securityIncidentId: row.securityIncidentId,
      requestedBy: row.requestedBy,
    });
  }));

  app.get('/api/v1/sec/resource-revocations', wrap(async (req) => {
    const auth = requireAuth(req);
    const query = (req.query ?? {}) as any;
    const target = { actor: auth.userId!, action: SEC_RESOURCE_REVOCATION_ACTIONS.read, resource: 'sec_resource_revocation:*' };
    const tenants = await resolveTenantScope(pool, req, target, query.tenantId);
    const scope = tenants ?? [await resolveTenant(pool, req, target, query.tenantId)];
    return { items: await listResourceRevocations(pool, scope, query), nextCursor: null };
  }));

  app.get('/api/v1/sec/resource-revocations/:id', wrap(async (req) => {
    const auth = requireAuth(req);
    const id = (req.params as any).id as string;
    const target = { actor: auth.userId!, action: SEC_RESOURCE_REVOCATION_ACTIONS.read, resource: `sec_resource_revocation:${id}` };
    const tenantId = await resolveRevocationTenant(pool, req, target, id, (req.query as any)?.tenantId);
    const row = await getResourceRevocation(pool, tenantId, id);
    if (!row) throw fail(404, 'RESOURCE_REVOCATION_NOT_FOUND', 'resource revocation not found');
    return row;
  }));

  app.post('/api/v1/sec/resource-revocations/:id/decide', wrap(async (req) => {
    const auth = requireAuth(req);
    const id = (req.params as any).id as string;
    const target = { actor: auth.userId!, action: SEC_RESOURCE_REVOCATION_ACTIONS.approve, resource: `sec_resource_revocation:${id}` };
    await requirePermission(pool, target, canApprove(auth), SEC_RESOURCE_REVOCATION_ACTIONS.approve);
    const body = (req.body ?? {}) as any;
    const decision = String(body.decision ?? '').toUpperCase();
    if (decision !== 'APPROVE' && decision !== 'REJECT') throw fail(400, 'BAD_DECISION', 'decision must be APPROVE or REJECT');
    const tenantId = await resolveRevocationTenant(pool, req, target, id, body.tenantId);
    const row = await audited(pool, target, tenantId, () => decideResourceRevocation(pool, {
      tenantId, id, approver: auth.userId!, decision, reason: body.reason ?? null, logger: req.log,
    }));
    return { status: row.status, revocationRequestId: row.revocationRequestId, approvedBy: row.approvedBy, rejectedBy: row.rejectedBy, decidedAt: row.approvedAt ?? row.rejectedAt, resource: (row as any).resourceRevocation ?? null };
  }));

  app.post('/api/v1/sec/resource-revocations/break-glass', wrap(async (req, reply) => {
    const auth = requireAuth(req);
    const body = (req.body ?? {}) as any;
    const target = { actor: auth.userId!, action: SEC_RESOURCE_REVOCATION_ACTIONS.breakGlass, resource: `dsh_resource:${body.resourceId ?? ''}` };
    // F3：独立权限点，不复用 canApprove。
    await requirePermission(pool, target, canBreakGlass(auth), SEC_RESOURCE_REVOCATION_ACTIONS.breakGlass);
    const tenantId = await resolveTenant(pool, req, target, body.tenantId);
    const row = await audited(pool, target, tenantId, () => breakGlassResourceRevocation(pool, {
      tenantId, resourceId: body.resourceId, reason: body.reason,
      reasonNote: body.reasonNote ?? null, securityIncidentId: body.securityIncidentId,
      externalIncidentRef: body.externalIncidentRef ?? null, impact: body.impact ?? {}, actor: auth.userId!,
    }));
    // FLT S1b：break-glass 是已执行的吊销，立即把 DSHResource 置 REVOKED。
    let resourceRevocation = null;
    try {
      resourceRevocation = await applyApprovedResourceRevocation(pool, {
        tenantId, resourceId: body.resourceId, revocationRequestId: row.revocationRequestId as string,
        actor: auth.userId!, reason: body.reason, now: new Date(),
      });
    } catch (error: any) {
      req.log.warn({ err: error, resourceId: body.resourceId }, 'FLT resource revocation cascade failed after break-glass');
    }
    return reply.code(202).send({
      status: row.status, resourceState: 'REVOKED', revocationRequestId: row.revocationRequestId,
      securityIncidentId: row.securityIncidentId, postReviewDeadline: (row.breakGlass as any)?.postReviewDeadline,
      payloadHash: row.payloadHash, resource: resourceRevocation,
    });
  }));

  app.post('/api/v1/sec/resource-revocations/:id/post-review', wrap(async (req) => {
    const auth = requireAuth(req);
    const id = (req.params as any).id as string;
    const target = { actor: auth.userId!, action: SEC_RESOURCE_REVOCATION_ACTIONS.review, resource: `sec_resource_revocation:${id}` };
    await requirePermission(pool, target, canApprove(auth), SEC_RESOURCE_REVOCATION_ACTIONS.review);
    const body = (req.body ?? {}) as any;
    const tenantId = await resolveRevocationTenant(pool, req, target, id, body.tenantId);
    const row = await audited(pool, target, tenantId, () => postReviewBreakGlass(pool, { tenantId, id, reviewer: auth.userId!, reason: body.reason ?? null }));
    return { status: row.status, revocationRequestId: row.revocationRequestId, postReviewBy: (row.breakGlass as any)?.postReviewBy, late: row.late };
  }));

  app.post('/api/v1/sec/security-incidents', wrap(async (req, reply) => {
    const auth = requireAuth(req);
    const target = { actor: auth.userId!, action: SEC_RESOURCE_REVOCATION_ACTIONS.incidentCreate, resource: 'sec_security_incident:new' };
    await requirePermission(pool, target, canRequest(auth) || canApprove(auth) || canBreakGlass(auth), SEC_RESOURCE_REVOCATION_ACTIONS.incidentCreate);
    const body = (req.body ?? {}) as any;
    const tenantId = await resolveTenant(pool, req, target, body.tenantId);
    const incident = await createSecurityIncident(pool, {
      tenantId, mode: body.mode === 'BREAK_GLASS' ? 'BREAK_GLASS' : 'STANDARD',
      reason: body.reason ?? null, externalIncidentRef: body.externalIncidentRef ?? null, createdBy: auth.userId!,
    });
    return reply.code(201).send(incident);
  }));
}
