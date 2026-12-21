/**
 * EAAGP-001 S1 资产审计（asset_audit_event 写入与读取）。
 *
 * 形状以 EAAGP-003 `$defs.auditEvent` 为唯一机读契约（26 必填字段，见
 * `.tasks/review/EAAGP-001/adr-contract-drafts.md` §审计事件契约）；001 只持久化与读取，
 * 不新增 eventType / principalKind / objectType / effect / metadataDigest 等并行字段。
 *
 * 一期边界（与 implementation-slices.md P0-2 / S1 一致）：
 *   - `decisionId` 来自本地 scope 守卫（`asset-local-scope-guard-v1`），用于“拒绝有证据”；
 *     它不是 EAAGP-003 PDP 的 Decision，PEP/PDP 接线属 003 S2 波次（本卡 NOT RUN）。
 *   - 审计链按 `tenantId:yyyy-mm-dd:a` 追加，`prevEventHash`/`eventHash` 做防篡改校验；
 *     并发写用唯一约束 + 重试兜底，不引入表锁。重试靠 INSERT ... ON CONFLICT
 *     (chain_id, sequence) DO NOTHING：并发冲突时 PostgreSQL 不抛错、不中止调用方事务，
 *     返回 0 行后重读链尾再试；因此不需要 SAVEPOINT 子事务，审计行与同一事务内其它
 *     事实的 xmin 保持一致（保存点会给子事务分配 subxid，破坏既有的同事务 xmin 证据）。
 */
import { randomUUID } from 'node:crypto';
import { digestContent } from '../compiler.js';
import {
  actorOf, AssetDenialAudit, AssetRouteError, assetError, localGuardDecision, parseLimit, requestIdOf,
} from './identity.js';

export const ASSET_AUDIT_EVENT_SCHEMA_VERSION = 'audit-event-v1';
export const GENESIS_EVENT_HASH = 'sha256:' + '0'.repeat(64);
export const ASSET_AUDIT_OUTCOMES = ['PERMIT', 'DENY', 'ACCEPTED', 'SUCCEEDED', 'FAILED', 'UNKNOWN'] as const;
export type AssetAuditOutcome = (typeof ASSET_AUDIT_OUTCOMES)[number];

export interface AssetAuditDb {
  query(text: string, values?: unknown[]): Promise<{ rows: any[] }>;
}

export interface AssetAuditInput {
  tenantId: string;
  action: string;
  resourceType: string;
  resourceId: string;
  outcome: AssetAuditOutcome;
  safeReasonCode: string;
  actorType?: string;
  actorId?: string;
  requestId: string;
  traceId?: string;
  decisionId?: string;
  policyVersion?: string;
  policyDigest?: string;
  payload?: unknown;
  payloadHash?: string;
  executionId?: string | null;
  classification?: 'public' | 'internal' | 'confidential' | 'restricted';
  checkpointId?: string | null;
  correctsEventId?: string | null;
  chainId?: string;
  occurredAt?: Date;
}

export interface AssetAuditEvent {
  eventId: string;
  schemaVersion: string;
  chainId: string;
  sequence: number;
  tenantId: string;
  occurredAt: string;
  actorType: string;
  actorId: string;
  action: string;
  resourceType: string;
  resourceId: string;
  outcome: string;
  safeReasonCode: string;
  requestId: string;
  traceId: string;
  decisionId: string;
  policyVersion: string;
  policyDigest: string;
  payloadHash: string;
  executionId: string | null;
  classification: string;
  prevEventHash: string;
  eventHash: string;
  checkpointId: string | null;
  correctsEventId: string | null;
}

function chainIdFor(tenantId: string, occurredAt: Date): string {
  return `${tenantId}:${occurredAt.toISOString().slice(0, 10)}:a`;
}

const AUDIT_APPEND_MAX_ATTEMPTS = 8;

/** 追加一条审计事件；返回落库后的完整事件（含 eventHash）。 */
export async function appendAssetAuditEvent(db: AssetAuditDb, input: AssetAuditInput): Promise<AssetAuditEvent> {
  const occurredAt = input.occurredAt ?? new Date();
  const chainId = input.chainId ?? chainIdFor(input.tenantId, occurredAt);
  const actor = input.actorType && input.actorId ? { actorType: input.actorType, actorId: input.actorId } : null;
  for (let attempt = 0; attempt < AUDIT_APPEND_MAX_ATTEMPTS; attempt += 1) {
    const state = (await db.query(
      `SELECT COALESCE(MAX(sequence), 0)::int AS last_sequence,
              (SELECT event_hash FROM asset_audit_event WHERE chain_id=$1 ORDER BY sequence DESC LIMIT 1) AS previous_hash
         FROM asset_audit_event WHERE chain_id=$1`,
      [chainId],
    )).rows[0];
    const sequence = Number(state?.last_sequence ?? 0) + 1;
    const prevEventHash = typeof state?.previous_hash === 'string' && state.previous_hash ? state.previous_hash : GENESIS_EVENT_HASH;
    const eventId = `event_${randomUUID()}`;
    const body = {
      eventId,
      schemaVersion: ASSET_AUDIT_EVENT_SCHEMA_VERSION,
      chainId,
      sequence,
      tenantId: input.tenantId,
      occurredAt: occurredAt.toISOString(),
      actorType: actor?.actorType ?? 'service',
      actorId: actor?.actorId ?? 'asset-service',
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      outcome: input.outcome,
      safeReasonCode: input.safeReasonCode,
      requestId: input.requestId,
      traceId: input.traceId ?? input.requestId,
      decisionId: input.decisionId ?? 'dec_local_none',
      policyVersion: input.policyVersion ?? 'asset-local-scope-guard-v1',
      policyDigest: input.policyDigest ?? digestContent({ guard: 'asset-local-scope', action: input.action }),
      payloadHash: input.payloadHash ?? digestContent(input.payload ?? {}),
      executionId: input.executionId ?? null,
      classification: input.classification ?? 'internal',
      prevEventHash,
      checkpointId: input.checkpointId ?? null,
      correctsEventId: input.correctsEventId ?? null,
    };
    const eventHash = digestContent(body);
    const inserted = await db.query(
      `INSERT INTO asset_audit_event
         (event_id, schema_version, chain_id, sequence, tenant_id, occurred_at, actor_type, actor_id, action,
          resource_type, resource_id, outcome, safe_reason_code, request_id, trace_id, decision_id,
          policy_version, policy_digest, payload_hash, execution_id, classification, prev_event_hash,
          event_hash, checkpoint_id, corrects_event_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)
       ON CONFLICT (chain_id, sequence) DO NOTHING
       RETURNING event_id`,
      [
        body.eventId, body.schemaVersion, body.chainId, body.sequence, body.tenantId, body.occurredAt,
        body.actorType, body.actorId, body.action, body.resourceType, body.resourceId, body.outcome,
        body.safeReasonCode, body.requestId, body.traceId, body.decisionId, body.policyVersion,
        body.policyDigest, body.payloadHash, body.executionId, body.classification, body.prevEventHash,
        eventHash, body.checkpointId, body.correctsEventId,
      ],
    );
    // 并发追加撞到 (chain_id, sequence) 唯一键时 DO NOTHING 返回 0 行且不中止事务；
    // 重新读取链尾（含刚提交的赢家）再试。其他唯一键冲突/错误仍按原样抛出。
    if (inserted.rows.length > 0) return { ...body, eventHash };
  }
  throw assetError(500, 'ASSET_AUDIT_CHAIN_CONFLICT', 'asset audit chain sequence conflict');
}

/** 写入允许动作的审计（在业务事务内调用；失败时整笔回滚，避免“已生效但无审计”）。 */
export async function auditAssetAllow(
  db: AssetAuditDb,
  input: Omit<AssetAuditInput, 'outcome'> & { outcome?: AssetAuditOutcome },
): Promise<AssetAuditEvent> {
  return appendAssetAuditEvent(db, { ...input, outcome: input.outcome ?? 'SUCCEEDED' });
}

/**
 * 拒绝审计（best-effort）：不因审计存储故障吞掉原始拒绝。本地守卫的 decisionId 只写入
 * 服务端 `asset_audit_event` 供对账；是否投影到响应由 `assetRouteHandler` 按状态决定
 * （对外 404 不投影，避免存在性侧信道）。
 */
export async function writeDenialAudit(db: AssetAuditDb, req: any, denial: AssetDenialAudit): Promise<string | null> {
  const actor = actorOf(req);
  const requestId = requestIdOf(req);
  const guard = localGuardDecision({ action: denial.action, resourceId: denial.resourceId, requestId, reasonCode: denial.reasonCode });
  try {
    await appendAssetAuditEvent(db, {
      tenantId: denial.tenantId,
      action: denial.action,
      resourceType: denial.resourceType,
      resourceId: denial.resourceId,
      outcome: 'DENY',
      safeReasonCode: denial.reasonCode,
      actorType: actor.actorType,
      actorId: actor.actorId,
      requestId,
      decisionId: guard.decisionId,
      policyVersion: guard.policyVersion,
      policyDigest: guard.policyDigest,
      payload: { resourceId: denial.resourceId, reasonCode: denial.reasonCode },
    });
  } catch {
    // 拒绝路径不能在审计失败时变成 200；保持原拒绝，审计里的 decisionId 供对账。
  }
  return guard.decisionId;
}

export function auditEventView(row: any): AssetAuditEvent {
  const iso = (value: unknown): string => (value instanceof Date ? value.toISOString() : String(value ?? ''));
  return {
    eventId: row.event_id,
    schemaVersion: row.schema_version,
    chainId: row.chain_id,
    sequence: row.sequence,
    tenantId: row.tenant_id,
    occurredAt: iso(row.occurred_at),
    actorType: row.actor_type,
    actorId: row.actor_id,
    action: row.action,
    resourceType: row.resource_type,
    resourceId: row.resource_id,
    outcome: row.outcome,
    safeReasonCode: row.safe_reason_code,
    requestId: row.request_id,
    traceId: row.trace_id,
    decisionId: row.decision_id,
    policyVersion: row.policy_version,
    policyDigest: row.policy_digest,
    payloadHash: row.payload_hash,
    executionId: row.execution_id ?? null,
    classification: row.classification,
    prevEventHash: row.prev_event_hash,
    eventHash: row.event_hash,
    checkpointId: row.checkpoint_id ?? null,
    correctsEventId: row.corrects_event_id ?? null,
  };
}

interface AuditCursor {
  occurredAt: string;
  eventId: string;
}

function decodeAuditCursor(raw: unknown): AuditCursor | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string') throw assetError(400, 'ASSET_CURSOR_INVALID', 'cursor must be an opaque string');
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (typeof parsed?.occurredAt !== 'string' || typeof parsed?.eventId !== 'string') throw new Error('shape');
    if (Number.isNaN(Date.parse(parsed.occurredAt))) throw new Error('timestamp');
    return { occurredAt: parsed.occurredAt, eventId: parsed.eventId };
  } catch {
    throw assetError(400, 'ASSET_CURSOR_INVALID', 'cursor is not a valid audit cursor');
  }
}

function encodeAuditCursor(row: any): string {
  const occurredAt = row.occurred_at instanceof Date ? row.occurred_at.toISOString() : String(row.occurred_at);
  return Buffer.from(JSON.stringify({ occurredAt, eventId: row.event_id }), 'utf8').toString('base64url');
}

export interface AuditQueryOptions {
  tenantIds: string[] | null;
}

/** 读取授权范围内的审计事件；排序 (occurredAt, eventId) 降序 + 不透明游标。 */
export async function listAssetAuditEvents(db: AssetAuditDb, req: any, options: AuditQueryOptions): Promise<{ items: AssetAuditEvent[]; nextCursor: string | null }> {
  const query = (req.query ?? {}) as Record<string, unknown>;
  const { tenantIds } = options;
  if (tenantIds !== null && tenantIds.length === 0) return { items: [], nextCursor: null };
  const args: unknown[] = [];
  const where: string[] = [];
  const add = (value: unknown): string => { args.push(value); return `$${args.length}`; };

  if (tenantIds !== null) where.push(`tenant_id = ANY(${add(tenantIds)}::text[])`);
  if (typeof query.assetId === 'string' && query.assetId.trim()) {
    const rawAssetId = query.assetId.trim();
    const exact = add(rawAssetId);
    // 资产级事件 + 该资产下精确版本事件（versionId = assetId@version）；LIKE 通配符转义。
    const pattern = add(`${rawAssetId.replace(/[\\%_]/g, (match) => `\\${match}`)}@%`);
    where.push(`(resource_id = ${exact} OR (resource_type = 'asset_version' AND resource_id LIKE ${pattern} ESCAPE '\\'))`);
  }
  if (typeof query.versionId === 'string' && query.versionId.trim()) where.push(`resource_id = ${add(query.versionId.trim())}`);
  if (typeof query.action === 'string' && query.action.trim()) where.push(`action = ${add(query.action.trim())}`);
  if (typeof query.outcome === 'string' && query.outcome.trim()) {
    const outcome = query.outcome.trim().toUpperCase();
    if (!ASSET_AUDIT_OUTCOMES.includes(outcome as AssetAuditOutcome)) throw assetError(400, 'ASSET_AUDIT_OUTCOME_INVALID', `outcome must be one of ${ASSET_AUDIT_OUTCOMES.join('/')}`);
    where.push(`outcome = ${add(outcome)}`);
  }
  if (typeof query.actorId === 'string' && query.actorId.trim()) where.push(`actor_id = ${add(query.actorId.trim())}`);
  if (typeof query.from === 'string' && query.from.trim()) {
    if (Number.isNaN(Date.parse(query.from))) throw assetError(400, 'ASSET_AUDIT_TIME_INVALID', 'from must be an ISO timestamp');
    where.push(`occurred_at >= ${add(new Date(query.from).toISOString())}::timestamptz`);
  }
  if (typeof query.to === 'string' && query.to.trim()) {
    if (Number.isNaN(Date.parse(query.to))) throw assetError(400, 'ASSET_AUDIT_TIME_INVALID', 'to must be an ISO timestamp');
    where.push(`occurred_at <= ${add(new Date(query.to).toISOString())}::timestamptz`);
  }
  const cursor = decodeAuditCursor(query.cursor);
  if (cursor) {
    const timestamp = add(cursor.occurredAt);
    const eventId = add(cursor.eventId);
    where.push(`(occurred_at, event_id) < (${timestamp}::timestamptz, ${eventId})`);
  }
  const limit = parseLimit(query.limit, 50, 200);
  args.push(limit + 1);
  const sql = `SELECT * FROM asset_audit_event ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY occurred_at DESC, event_id DESC LIMIT $${args.length}`;
  const rows = (await db.query(sql, args)).rows;
  const page = rows.slice(0, limit);
  return { items: page.map(auditEventView), nextCursor: rows.length > limit ? encodeAuditCursor(page[page.length - 1]) : null };
}

/**
 * 路由包：捕获 scope 守卫的拒绝并写审计，再投影带 requestId 的统一错误。
 *
 * 不可见对象对外统一为 404；404 响应**不投影** decisionId，使“跨租户不可见”与
 * “对象不存在”除 requestId 外逐字段一致，客户端无法用 `dec_local_*` 的有无推断资产是否存在。
 * 服务端拒绝审计（`asset_audit_event.decision_id`）仍保留本地守卫 Decision 供对账。
 * 非 404 的显式 403 保持既有 decisionId 语义不变。
 */
export function assetRouteHandler(
  pool: AssetAuditDb,
  handler: (req: any, reply: any) => Promise<unknown>,
): (req: any, reply: any) => Promise<unknown> {
  return async (req: any, reply: any) => {
    try {
      return await handler(req, reply);
    } catch (error: any) {
      const routeError = error as AssetRouteError;
      let decisionId = routeError?.decisionId ?? null;
      if (routeError?.auditDenial) decisionId = await writeDenialAudit(pool, req, routeError.auditDenial);
      const status = Number(routeError?.status ?? 500);
      const body: Record<string, unknown> = {
        code: routeError?.code ?? 'INTERNAL',
        message: routeError?.message ?? 'asset route failed',
        requestId: requestIdOf(req),
      };
      // 对外隐藏为 404 的拒绝不得携带 decisionId（跨租户 vs 不存在必须同形）。
      if (decisionId && status !== 404) body.decisionId = decisionId;
      if (routeError?.details) body.details = routeError.details;
      return reply.code(status).send({ error: body });
    }
  };
}
