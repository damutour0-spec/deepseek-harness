/**
 * EAAGP-PHASE2-P0 / P0-7（task-67，task-69 增补）：ERP 审计 sink。
 *
 * 契约：docs/contracts/phase2-erp-mcp-adapter.md §6.5 / §14.5。
 *
 * 两个实现（同一 `ErpAuditSink` 端口，append 语义一致）：
 *   1. `createAuditChainErpSink` / `createMemoryErpAuditSink`：复用 `audit-chain.ts` 内存哈希链
 *      （mock/测试、单进程嵌入）；task-69 起不再是生产默认；
 *   2. `createDbErpAuditSink`（task-69）：`erp_audit_event` 表 + 只追加哈希链，
 *      append 幂等（同 requestId/幂等键/decisionId 重放不重复）、按租户/工单查询、整链 `verify()`；
 *      生产装配应注入本实现（HTTP/stdio 共用 runtime，见契约 §14.2）。
 *
 * 共同口径（不重造语义）：
 *   - `payloadHash=sha256(canonicalJson({type,adapterMode,workOrderNo,idempotencyKey,detail}))`；
 *   - ERP 事件写 `action=工具/流程名`、`resourceType=erp.*`，不新增全局事件名；
 *   - fail-closed：审计写入失败 → `ERP_AUDIT_UNAVAILABLE`；写操作在调用 ERP 前必须先落审计。
 */
import { randomUUID } from 'node:crypto';
import { AuditChain, type AuditEvent } from '../audit-chain.js';
import { digestContent } from '../compiler.js';
import { ERP_ERROR_CODES, ErpError, isErpError } from './erp-errors.js';
import type { ErpAuditEventInput, ErpAuditOutcome, ErpAuditRecord, ErpAuditSink } from './erp-types.js';

const RESOURCE_TYPE: Readonly<Record<ErpAuditEventInput['type'], string>> = Object.freeze({
  'erp.query_work_order': 'erp.work_order',
  'erp.query_work_order_materials': 'erp.work_order_material',
  'erp.query_inventory_availability': 'erp.material_inventory',
  'eaagp.check_kitting': 'eaagp.kitting_check',
  'erp.work_order.status_change': 'erp.work_order',
});

/** 紧凑 outcome → 既有 `AUDIT_OUTCOMES`（不改词表）。 */
const AUDIT_OUTCOME: Readonly<Record<ErpAuditOutcome, 'SUCCEEDED' | 'DENY' | 'FAILED' | 'ACCEPTED'>> = Object.freeze({
  SUCCEEDED: 'SUCCEEDED',
  DENIED: 'DENY',
  FAILED: 'FAILED',
  UNCHANGED: 'SUCCEEDED',
  ATTEMPTED: 'ACCEPTED',
});

/**
 * ERP 事件载荷摘要：内存链与 DB 链共用同一公式（跨实现可比对，不产生第二套口径）。
 * detail 只含安全事实（契约 §6.5）；`undefined` 键在 canonicalJson 中自然消失。
 */
export function erpAuditPayloadHash(event: ErpAuditEventInput): string {
  return digestContent({
    type: event.type,
    adapterMode: event.adapterMode,
    workOrderNo: event.workOrderNo,
    idempotencyKey: event.idempotencyKey ?? null,
    detail: event.detail ?? {},
  });
}

export interface ErpAuditChainSink extends ErpAuditSink {
  readonly chain: AuditChain;
  list(): readonly AuditEvent[];
  verify(): { valid: boolean; brokenAt: number | null; reason: string | null };
}

/** 把 ERP 事件写入既有 AuditChain；失败收敛为 ERP_AUDIT_UNAVAILABLE（不泄漏底层错误）。 */
export function createAuditChainErpSink(chain: AuditChain = new AuditChain({ chainId: 'audit-erp' })): ErpAuditChainSink {
  return {
    chain,
    list: () => chain.list(),
    verify: () => chain.verify(),
    async append(event: ErpAuditEventInput): Promise<ErpAuditRecord> {
      const detail = event.detail ?? {};
      try {
        const record = chain.append({
          tenantId: event.actor.tenantId,
          actorType: event.actor.kind,
          actorId: event.actor.subjectId,
          action: event.type,
          resourceType: RESOURCE_TYPE[event.type],
          resourceId: event.workOrderNo || '(none)',
          outcome: AUDIT_OUTCOME[event.outcome],
          safeReasonCode: event.reasonCode,
          requestId: event.requestId ?? '',
          decisionId: event.decisionId ?? '',
          policyVersion: event.policyVersion ?? '',
          policyDigest: event.policyDigest ?? '',
          payloadHash: erpAuditPayloadHash(event),
          executionId: null,
          traceId: '',
          correctsEventId: null,
          classification: 'internal',
        });
        return { eventId: record.eventId, sequence: record.sequence };
      } catch (error) {
        if (isErpError(error)) throw error;
        throw new ErpError(ERP_ERROR_CODES.AUDIT_UNAVAILABLE, 'ERP audit record could not be persisted', { cause: error });
      }
    },
  };
}

/** 内存审计 sink（mock/测试；生产应使用 `createDbErpAuditSink` 注入 DB/审计系统）。 */
export function createMemoryErpAuditSink(): ErpAuditChainSink {
  return createAuditChainErpSink(new AuditChain({ chainId: 'audit-erp' }));
}

/** 记录一次审计；失败统一转 ERP_AUDIT_UNAVAILABLE。 */
export async function appendErpAudit(sink: ErpAuditSink, event: ErpAuditEventInput): Promise<ErpAuditRecord> {
  try {
    return await sink.append(event);
  } catch (error) {
    if (isErpError(error)) throw error;
    throw new ErpError(ERP_ERROR_CODES.AUDIT_UNAVAILABLE, 'ERP audit record could not be persisted', { cause: error });
  }
}

/* ============================================================================================
 * task-69：ERP 审计持久化（`erp_audit_event`，expand-only migration-v56）
 * ========================================================================================== */

/** DB 链 id（与内存链一致；一个部署一条 ERP 链）。 */
export const ERP_AUDIT_CHAIN_ID = 'audit-erp';
/** 表名常量（迁移/runbook/测试共用，防拼写漂移）。 */
export const ERP_AUDIT_EVENT_TABLE = 'erp_audit_event';
/** 链创世 hash（与 `audit-chain.ts` 同值；第一条事件 prev=创世）。 */
export const ERP_AUDIT_GENESIS_HASH = `sha256:${'0'.repeat(64)}`;
/**
 * P1-7：链哈希版本。
 *   - v1（历史行，`hash_version=1`）：不含 actor 六字段扩展列 —— 升级后历史链仍可验证；
 *   - v2（新事件）：把 `runtime_identity/session_id/task_id/grant_id/delegated_by` 纳入 chain_hash，
 *     篡改这 5 列会被 `verifyChain()` 发现。
 * 版本号落库（migration-v59 的 `hash_version` 列），因此读取时无歧义。
 */
export const ERP_AUDIT_HASH_VERSION = 2;
/** ERP 审计事件类型（与 `ERP_MCP_TOOL_DEFINITIONS` 的五类动作一致）。 */
export const ERP_AUDIT_EVENT_TYPES: readonly ErpAuditEventInput['type'][] = Object.freeze([
  'erp.query_work_order',
  'erp.query_work_order_materials',
  'erp.query_inventory_availability',
  'eaagp.check_kitting',
  'erp.work_order.status_change',
]);
/** 落库 outcome 词表（契约 §6.5 的紧凑 ERP 词表，与全局 `AUDIT_OUTCOMES` 的映射见上）。 */
export const ERP_AUDIT_DB_OUTCOMES: readonly ErpAuditOutcome[] = Object.freeze([
  'SUCCEEDED',
  'DENIED',
  'FAILED',
  'UNCHANGED',
  'ATTEMPTED',
]);

export interface ErpAuditQueryResult {
  rows: any[];
  rowCount?: number | null;
}

/** `pg.Client` / fake client 的最小面（可含 release）。 */
export interface ErpAuditDbClient {
  query: (text: string, values?: unknown[]) => Promise<ErpAuditQueryResult>;
  release?: () => void;
}

/** `pg.Pool` 满足本接口（`connect` 用于“取 head + 插入”的串行事务）；单连接/假 DB 可省略 `connect`。 */
export interface ErpAuditDb extends ErpAuditDbClient {
  connect?: () => Promise<ErpAuditDbClient>;
}

/** `erp_audit_event` 行（snake_case 与迁移一致）。 */
export interface ErpAuditEventRow {
  event_id: string;
  chain_id: string;
  sequence: number;
  tenant_id: string;
  occurred_at: string | Date;
  actor_type: string;
  actor_id: string;
  event_type: string;
  outcome: string;
  reason_code: string;
  adapter_mode: string;
  work_order_no: string;
  idempotency_key: string | null;
  request_id: string;
  decision_id: string;
  policy_version: string;
  policy_digest: string | null;
  payload_hash: string;
  prev_chain_hash: string;
  chain_hash: string;
  /** P1-7：运行侧审计 actor 六字段（tenant_id 已有；legacy 路径为空）。 */
  runtime_identity?: string | null;
  session_id?: string | null;
  task_id?: string | null;
  grant_id?: string | null;
  delegated_by?: string | null;
  /** P1-7：链哈希版本（1=历史公式；2=含六字段扩展列）。 */
  hash_version?: number | null;
  detail: Record<string, unknown> | null;
  created_at?: string | Date;
}

export interface ErpDbAuditSink extends ErpAuditSink {
  readonly chainId: string;
  /**
   * task-81：调用方注入的治理 DB（`pg.Pool`/`pg.Client`/假 DB）。
   * 写服务据此复用**同一连接池**做写门审批校验（join `approval` 表）与幂等持久化
   * （`erp_write_idempotency`），不新增第二套 DB 端口/连接。
   */
  readonly db: ErpAuditDb;
  /**
   * 按租户/工单/事件类型/决策 id 读取（默认按 sequence 升序，最多 1000 条）。
   * 不命名为 `list`：`ErpAdapter.auditView()` 只识别同步的 `list/verify`（内存链视图），
   * DB 读取必须是异步的，避免 sync 端口被误用。
   */
  read(filter?: ErpAuditListFilter): Promise<ErpAuditEventRow[]>;
  /** 重算整链（序号连续 + prev 衔接 + chain_hash 一致）。 */
  verifyChain(): Promise<ErpAuditChainVerification>;
}

export interface ErpAuditListFilter {
  tenantId?: string | null;
  workOrderNo?: string | null;
  eventType?: ErpAuditEventInput['type'] | null;
  decisionId?: string | null;
  limit?: number;
}

export interface ErpAuditChainVerification {
  chainId: string;
  valid: boolean;
  brokenAt: number | null;
  reason: string | null;
  checked: number;
  headHash: string;
}

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const HASH_PATTERN = /^sha256:[0-9a-f]{64}$/;
const DEFAULT_AUDIT_LIMIT = 100;
const MAX_AUDIT_LIMIT = 1000;

function requireText(value: unknown, field: string): string {
  if (!isNonEmptyString(value)) {
    throw new ErpError(ERP_ERROR_CODES.INVALID_ARGUMENT, `ERP audit ${field} is required`);
  }
  return value.trim();
}

/** 事件 id 中只取 digest 的前 32 位 hex（与 `ad_erp_*` 的可读性口径一致）。 */
function eventIdOf(identity: Record<string, unknown>): string {
  return `erp_audit_${digestContent(identity).slice('sha256:'.length, 'sha256:'.length + 32)}`;
}

/**
 * 链 hash：覆盖整行事实（含 payloadHash 与 detail），任何字段被改都会让 verify 失败。
 * 时间统一用 ISO 字符串参与 hash（DB 回读的 Date → toISOString 可逐字节复现）。
 */
function chainHashOf(row: {
  chainId: string;
  eventId: string;
  sequence: number;
  tenantId: string;
  occurredAt: string;
  actorType: string;
  actorId: string;
  eventType: string;
  outcome: string;
  reasonCode: string;
  adapterMode: string;
  workOrderNo: string;
  idempotencyKey: string | null;
  requestId: string;
  decisionId: string;
  policyVersion: string;
  policyDigest: string | null;
  payloadHash: string;
  prevChainHash: string;
  /** 1 = 历史公式（不含六字段扩展列）；2 = 含扩展列。 */
  hashVersion?: number;
  runtimeIdentity?: string | null;
  sessionId?: string | null;
  taskId?: string | null;
  grantId?: string | null;
  delegatedBy?: string | null;
  detail: Record<string, unknown>;
}): string {
  const base = {
    chainId: row.chainId,
    eventId: row.eventId,
    sequence: row.sequence,
    tenantId: row.tenantId,
    occurredAt: row.occurredAt,
    actorType: row.actorType,
    actorId: row.actorId,
    eventType: row.eventType,
    outcome: row.outcome,
    reasonCode: row.reasonCode,
    adapterMode: row.adapterMode,
    workOrderNo: row.workOrderNo,
    idempotencyKey: row.idempotencyKey,
    requestId: row.requestId,
    decisionId: row.decisionId,
    policyVersion: row.policyVersion,
    policyDigest: row.policyDigest,
    payloadHash: row.payloadHash,
    prevChainHash: row.prevChainHash,
    detail: row.detail,
  };
  if ((row.hashVersion ?? 1) < 2) return digestContent(base);
  return digestContent({
    ...base,
    hashVersion: 2,
    // v2：六字段扩展列（null 也参与 hash，禁止用「置空」绕过链校验）。
    runtimeIdentity: row.runtimeIdentity ?? null,
    sessionId: row.sessionId ?? null,
    taskId: row.taskId ?? null,
    grantId: row.grantId ?? null,
    delegatedBy: row.delegatedBy ?? null,
  });
}

function rowChainHash(row: ErpAuditEventRow): string {
  return chainHashOf({
    chainId: String(row.chain_id),
    eventId: String(row.event_id),
    sequence: Number(row.sequence),
    tenantId: String(row.tenant_id),
    occurredAt: new Date(row.occurred_at).toISOString(),
    actorType: String(row.actor_type),
    actorId: String(row.actor_id),
    eventType: String(row.event_type),
    outcome: String(row.outcome),
    reasonCode: String(row.reason_code),
    adapterMode: String(row.adapter_mode),
    workOrderNo: String(row.work_order_no),
    idempotencyKey: row.idempotency_key ?? null,
    requestId: String(row.request_id),
    decisionId: String(row.decision_id),
    policyVersion: String(row.policy_version),
    policyDigest: row.policy_digest ?? null,
    payloadHash: String(row.payload_hash),
    prevChainHash: String(row.prev_chain_hash),
    hashVersion: Number(row.hash_version ?? 1),
    runtimeIdentity: row.runtime_identity ?? null,
    sessionId: row.session_id ?? null,
    taskId: row.task_id ?? null,
    grantId: row.grant_id ?? null,
    delegatedBy: row.delegated_by ?? null,
    detail: (row.detail ?? {}) as Record<string, unknown>,
  });
}

const AUDIT_INSERT = `INSERT INTO ${ERP_AUDIT_EVENT_TABLE}
  (event_id, chain_id, sequence, tenant_id, occurred_at, actor_type, actor_id, event_type, outcome,
   reason_code, adapter_mode, work_order_no, idempotency_key, request_id, decision_id, policy_version,
   policy_digest, payload_hash, prev_chain_hash, chain_hash, detail,
   runtime_identity, session_id, task_id, grant_id, delegated_by, hash_version)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27)
  ON CONFLICT (event_id) DO NOTHING
  RETURNING event_id, sequence`;

const HEAD_QUERY = `SELECT sequence, chain_hash FROM ${ERP_AUDIT_EVENT_TABLE}
  WHERE chain_id = $1 ORDER BY sequence DESC LIMIT 1`;

const SELECT_BY_EVENT_ID = `SELECT * FROM ${ERP_AUDIT_EVENT_TABLE} WHERE event_id = $1 LIMIT 1`;

function toRecord(event: ErpAuditEventInput): {
  tenantId: string;
  actorType: string;
  actorId: string;
  eventType: string;
  outcome: string;
  reasonCode: string;
  adapterMode: string;
  workOrderNo: string;
  idempotencyKey: string | null;
  requestId: string;
  decisionId: string;
  policyVersion: string;
  policyDigest: string | null;
  payloadHash: string;
  hashVersion: number;
  runtimeIdentity: string | null;
  sessionId: string | null;
  taskId: string | null;
  grantId: string | null;
  delegatedBy: string | null;
  detail: Record<string, unknown>;
} {
  if (!event || typeof event !== 'object') {
    throw new ErpError(ERP_ERROR_CODES.INVALID_ARGUMENT, 'ERP audit event is required');
  }
  if (!ERP_AUDIT_EVENT_TYPES.includes(event.type)) {
    throw new ErpError(ERP_ERROR_CODES.INVALID_ARGUMENT, `ERP audit type is not recognized: ${String(event.type)}`);
  }
  if (!ERP_AUDIT_DB_OUTCOMES.includes(event.outcome)) {
    throw new ErpError(ERP_ERROR_CODES.INVALID_ARGUMENT, `ERP audit outcome is not recognized: ${String(event.outcome)}`);
  }
  if (!['human', 'node', 'service', 'runtime'].includes(event.actor?.kind)) {
    throw new ErpError(ERP_ERROR_CODES.INVALID_ARGUMENT, 'ERP audit actor.kind is not recognized');
  }
  if (event.adapterMode !== 'mock' && event.adapterMode !== 'real') {
    throw new ErpError(ERP_ERROR_CODES.INVALID_ARGUMENT, 'ERP audit adapterMode must be mock or real');
  }
  const policyDigest = event.policyDigest ? String(event.policyDigest).trim() : null;
  if (policyDigest && !HASH_PATTERN.test(policyDigest)) {
    throw new ErpError(ERP_ERROR_CODES.INVALID_ARGUMENT, 'ERP audit policyDigest must be sha256:<64 hex>');
  }
  return {
    tenantId: requireText(event.actor.tenantId, 'tenantId'),
    actorType: event.actor.kind,
    actorId: requireText(event.actor.subjectId, 'actorId'),
    eventType: event.type,
    outcome: event.outcome,
    reasonCode: isNonEmptyString(event.reasonCode) ? event.reasonCode.trim() : 'UNSPECIFIED',
    adapterMode: event.adapterMode,
    workOrderNo: isNonEmptyString(event.workOrderNo) ? event.workOrderNo.trim() : '(none)',
    idempotencyKey: isNonEmptyString(event.idempotencyKey) ? event.idempotencyKey.trim() : null,
    requestId: isNonEmptyString(event.requestId) ? event.requestId.trim() : '',
    decisionId: isNonEmptyString(event.decisionId) ? event.decisionId.trim() : '',
    policyVersion: isNonEmptyString(event.policyVersion) ? event.policyVersion.trim() : '',
    policyDigest,
    payloadHash: erpAuditPayloadHash(event),
    // P1-7：新事件使用 v2 链哈希（把 actor 六字段扩展列纳入 chain_hash）。
    hashVersion: ERP_AUDIT_HASH_VERSION,
    // P1-7：actor 六字段（tenantId 走 actor.tenantId；delegatedBy 只能服务端派生）。
    runtimeIdentity: typeof event.runtimeActor?.runtimeIdentity === 'string' && event.runtimeActor.runtimeIdentity.trim()
      ? event.runtimeActor.runtimeIdentity.trim()
      : null,
    sessionId: isNonEmptyString(event.runtimeActor?.sessionId) ? event.runtimeActor!.sessionId!.trim() : null,
    taskId: isNonEmptyString(event.runtimeActor?.taskId) ? event.runtimeActor!.taskId!.trim() : null,
    grantId: isNonEmptyString(event.runtimeActor?.grantId) ? event.runtimeActor!.grantId!.trim() : null,
    delegatedBy: isNonEmptyString(event.runtimeActor?.delegatedBy) ? event.runtimeActor!.delegatedBy!.trim() : null,
    detail: (event.detail ?? {}) as Record<string, unknown>,
  };
}

/** 幂等身份：同 sink 实例内，同 requestId / 幂等键 / decisionId 的重放得到同一 event_id；
 *  identity 含 sink 实例 nonce —— 进程重启后 Fastify/std io 的 requestId 可能复用，
 *  审计是执行事实，不能被旧实例的事件 id 静默吞掉（跨实例各自落行；链由 DB sequence 串行保证）。
 *  三者皆空时生成随机 id。 */
function eventIdOfEvent(
  chainId: string,
  record: ReturnType<typeof toRecord>,
  instanceNonce: string,
): { eventId: string; idempotent: boolean } {
  const scoped = record.requestId || record.idempotencyKey || record.decisionId;
  if (!scoped) return { eventId: `erp_audit_${randomUUID().replace(/-/g, '')}`, idempotent: false };
  return {
    eventId: eventIdOf({
      chainId,
      instanceNonce,
      tenantId: record.tenantId,
      actorType: record.actorType,
      actorId: record.actorId,
      eventType: record.eventType,
      outcome: record.outcome,
      reasonCode: record.reasonCode,
      adapterMode: record.adapterMode,
      workOrderNo: record.workOrderNo,
      idempotencyKey: record.idempotencyKey,
      requestId: record.requestId,
      decisionId: record.decisionId,
      payloadHash: record.payloadHash,
    }),
    idempotent: true,
  };
}

/**
 * 事务包装：Pool 走 BEGIN + advisory lock（同链 append 串行，避免并发抢同一 sequence）；
 * 假 DB/单连接（无 `connect`）退化为顺序执行（单写者语义，测试/嵌入）。
 */
async function inAppendTransaction<T>(db: ErpAuditDb, chainId: string, work: (client: ErpAuditDbClient) => Promise<T>): Promise<T> {
  if (typeof db.connect !== 'function') return work(db);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`erp-audit:${chainId}`]);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* 回滚失败不覆盖原始错误 */ }
    throw error;
  } finally {
    try { client.release?.(); } catch { /* release 失败不改变结果 */ }
  }
}

async function findEvent(client: ErpAuditDbClient, eventId: string): Promise<ErpAuditEventRow | null> {
  const { rows } = await client.query(SELECT_BY_EVENT_ID, [eventId]);
  return (rows[0] as ErpAuditEventRow | undefined) ?? null;
}

/**
 * 创建 DB 审计 sink：
 *   - append：同链串行 → 取 head → sequence+1 / prev=head.chain_hash → 计算 chain_hash → INSERT；
 *     幂等键命中 `ON CONFLICT (event_id) DO NOTHING`，返回既有事件（不重复、不占新序号）；
 *   - 失败收敛为 `ERP_AUDIT_UNAVAILABLE`（不泄漏底层错误），写操作据此 fail-closed。
 */
export function createDbErpAuditSink(
  db: ErpAuditDb,
  options: { chainId?: string; now?: () => Date } = {},
): ErpDbAuditSink {
  const chainId = isNonEmptyString(options.chainId) ? options.chainId.trim() : ERP_AUDIT_CHAIN_ID;
  const now = options.now ?? (() => new Date());
  // 进程实例 nonce：只影响事件 id 的内容寻址，不写入链 hash 的业务事实；用于区分“同一进程重放”与“重启后的新事件”。
  const instanceNonce = randomUUID();

  return {
    chainId,
    db,
    read: (filter = {}) => listErpAuditEvents(db, filter, { chainId }),
    verifyChain: () => verifyErpAuditChain(db, { chainId }),
    async append(event: ErpAuditEventInput): Promise<ErpAuditRecord> {
      let record: ReturnType<typeof toRecord>;
      try {
        record = toRecord(event);
      } catch (error) {
        if (isErpError(error)) throw error;
        throw new ErpError(ERP_ERROR_CODES.INVALID_ARGUMENT, 'ERP audit event is invalid', { cause: error });
      }
      const { eventId, idempotent } = eventIdOfEvent(chainId, record, instanceNonce);
      try {
        return await inAppendTransaction(db, chainId, async (client) => {
          if (idempotent) {
            const existing = await findEvent(client, eventId);
            if (existing) return { eventId: String(existing.event_id), sequence: Number(existing.sequence) };
          }
          const head = await client.query(HEAD_QUERY, [chainId]);
          const headRow = head.rows[0] as { sequence?: number; chain_hash?: string } | undefined;
          const sequence = headRow ? Number(headRow.sequence) + 1 : 1;
          const prevChainHash = headRow && headRow.chain_hash ? String(headRow.chain_hash) : ERP_AUDIT_GENESIS_HASH;
          const occurredAt = now().toISOString();
          const chainHash = chainHashOf({
            chainId,
            eventId,
            sequence,
            tenantId: record.tenantId,
            occurredAt,
            actorType: record.actorType,
            actorId: record.actorId,
            eventType: record.eventType,
            outcome: record.outcome,
            reasonCode: record.reasonCode,
            adapterMode: record.adapterMode,
            workOrderNo: record.workOrderNo,
            idempotencyKey: record.idempotencyKey,
            requestId: record.requestId,
            decisionId: record.decisionId,
            policyVersion: record.policyVersion,
            policyDigest: record.policyDigest,
            payloadHash: record.payloadHash,
            prevChainHash,
            hashVersion: record.hashVersion,
            runtimeIdentity: record.runtimeIdentity,
            sessionId: record.sessionId,
            taskId: record.taskId,
            grantId: record.grantId,
            delegatedBy: record.delegatedBy,
            detail: record.detail,
          });
          const inserted = await client.query(AUDIT_INSERT, [
            eventId,
            chainId,
            sequence,
            record.tenantId,
            occurredAt,
            record.actorType,
            record.actorId,
            record.eventType,
            record.outcome,
            record.reasonCode,
            record.adapterMode,
            record.workOrderNo,
            record.idempotencyKey,
            record.requestId,
            record.decisionId,
            record.policyVersion,
            record.policyDigest,
            record.payloadHash,
            prevChainHash,
            chainHash,
            JSON.stringify(record.detail),
            record.runtimeIdentity,
            record.sessionId,
            record.taskId,
            record.grantId,
            record.delegatedBy,
            record.hashVersion,
          ]);
          if (inserted.rows.length > 0) {
            return { eventId: String(inserted.rows[0].event_id), sequence: Number(inserted.rows[0].sequence) };
          }
          // 并发重放：另一写者已插入同一 event_id（或事务内已存在）→ 返回既有事件，不新增行。
          const existing = await findEvent(client, eventId);
          if (existing) return { eventId: String(existing.event_id), sequence: Number(existing.sequence) };
          throw new ErpError(ERP_ERROR_CODES.AUDIT_UNAVAILABLE, 'ERP audit insert was dropped without an existing row');
        });
      } catch (error) {
        if (isErpError(error)) throw error;
        throw new ErpError(ERP_ERROR_CODES.AUDIT_UNAVAILABLE, 'ERP audit record could not be persisted', { cause: error });
      }
    },
  };
}

/** 按租户/工单/事件类型/决策 id 读取 ERP 审计事件（sequence 升序）。 */
export async function listErpAuditEvents(
  db: ErpAuditDbClient,
  filter: ErpAuditListFilter = {},
  options: { chainId?: string } = {},
): Promise<ErpAuditEventRow[]> {
  const chainId = isNonEmptyString(options.chainId) ? options.chainId.trim() : ERP_AUDIT_CHAIN_ID;
  const clauses = ['chain_id = $1'];
  const values: unknown[] = [chainId];
  const push = (sql: (index: number) => string, value: unknown): void => {
    values.push(value);
    clauses.push(sql(values.length));
  };
  if (isNonEmptyString(filter.tenantId)) push((index) => `tenant_id = $${index}`, filter.tenantId.trim());
  if (isNonEmptyString(filter.workOrderNo)) push((index) => `work_order_no = $${index}`, filter.workOrderNo.trim());
  if (isNonEmptyString(filter.eventType)) push((index) => `event_type = $${index}`, filter.eventType.trim());
  if (isNonEmptyString(filter.decisionId)) push((index) => `decision_id = $${index}`, filter.decisionId.trim());
  const requested = Number(filter.limit ?? DEFAULT_AUDIT_LIMIT);
  const limit = Number.isInteger(requested) && requested > 0 ? Math.min(requested, MAX_AUDIT_LIMIT) : DEFAULT_AUDIT_LIMIT;
  values.push(limit);
  const sql = `SELECT * FROM ${ERP_AUDIT_EVENT_TABLE} WHERE ${clauses.join(' AND ')}
    ORDER BY sequence ASC LIMIT $${values.length}`;
  const { rows } = await db.query(sql, values);
  return rows as ErpAuditEventRow[];
}

/**
 * 整链校验：序号从 1 连续、`prev_chain_hash` 衔接、`chain_hash` 与行内容一致。
 * 返回第一个断点（篡改/缺口），供 runbook 的链验证与告警使用。
 */
export async function verifyErpAuditChain(
  db: ErpAuditDbClient,
  options: { chainId?: string } = {},
): Promise<ErpAuditChainVerification> {
  const chainId = isNonEmptyString(options.chainId) ? options.chainId.trim() : ERP_AUDIT_CHAIN_ID;
  const { rows } = await db.query(
    `SELECT * FROM ${ERP_AUDIT_EVENT_TABLE} WHERE chain_id = $1 ORDER BY sequence ASC`,
    [chainId],
  );
  const events = rows as ErpAuditEventRow[];
  let prevHash = ERP_AUDIT_GENESIS_HASH;
  for (let index = 0; index < events.length; index += 1) {
    const row = events[index];
    const sequence = Number(row.sequence);
    if (sequence !== index + 1) {
      return {
        chainId,
        valid: false,
        brokenAt: sequence,
        reason: `expected sequence ${index + 1} but found ${sequence}`,
        checked: index,
        headHash: prevHash,
      };
    }
    if (String(row.prev_chain_hash) !== prevHash) {
      return {
        chainId,
        valid: false,
        brokenAt: sequence,
        reason: 'prev_chain_hash does not chain to the previous event',
        checked: index,
        headHash: prevHash,
      };
    }
    if (rowChainHash(row) !== String(row.chain_hash)) {
      return {
        chainId,
        valid: false,
        brokenAt: sequence,
        reason: 'chain_hash does not match the event content',
        checked: index,
        headHash: prevHash,
      };
    }
    prevHash = String(row.chain_hash);
  }
  return {
    chainId,
    valid: true,
    brokenAt: null,
    reason: null,
    checked: events.length,
    headHash: prevHash,
  };
}
