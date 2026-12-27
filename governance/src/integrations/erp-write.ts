/**
 * EAAGP-PHASE2-P0 / P0-7（task-67）：工单状态写操作（PDP/PEP + 审批 + 幂等 + 审计）。
 *
 * 契约：docs/contracts/phase2-erp-mcp-adapter.md §4.5 / §6。
 *
 * 写语义：
 *   - **旧写后端（`db-update` / HTTP / mock，task-67 §4.5）**：目标状态只允许 `sfb04='4'`（已发料/可开工）；
 *     前置 1/2/3；已是 4 → `changed=false`（unchanged）；5+ → `ERP_STATUS_TRANSITION_DENIED`；
 *   - **task-84/85 `ssh-program`（生产默认）**：ERP 程序 `czzp003` 执行**两阶段写**：
 *       `target='release'`（默认）发放 `sfb04 1→2`；`target='issue4'` 发料 `2/3→4`；
 *       调用方旧字段 `targetStatus` **可选/忽略**（不校验 '4'，结果带 `notice`）；
 *       成功后以程序输出 + Oracle 回读为准；`already_released` → unchanged（`ALREADY_AT_TARGET_STATUS`）；
 *   - 每次写都必须：PDP/PEP 授权（`evaluateDecision`）+ 审批策略 + 幂等键 + 审计；
 *   - **Human 确认门（task-85）**：发放/发料是高风险写，必须 Human 明确回复“发放/确认发放”才可调用；
 *     齐套结论不构成授权；该门是调用前置条件，不替代 PDP/审批/幂等/审计，也没有绕过参数；
 *   - PDP `scope` 取主体租户（task-80，与工具门一致）：`data_scope=<tenant>` 的 allow 只在同租户命中，
 *     跨租户 → `NO_MATCHING_POLICY`；主体租户缺失 → fail-closed（DENY，不写 ERP）；
 *   - 任意失败不得报成功、不得改状态（写失败在 mock 层于状态变更前抛出）。
 *
 * 复用既有授权接口：`createPdpErpWriteAuthorizer` 直接调用 `governance/src/pdp.ts`
 * 的 `buildPrincipal` / `evaluateDecision`，不新增授权语义；PDP 不可用 → fail-closed。
 */
import { digestContent } from '../compiler.js';
import { buildPrincipal, evaluateDecision } from '../pdp.js';
import { appendErpAudit } from './erp-audit.js';
import type { RuntimeActor } from '../runtime-identity/audit.js';
import { assertWorkOrderNo, type ErpClient } from './erp-client.js';
import { ERP_ERROR_CODES, ErpError, isErpError, toErpError } from './erp-errors.js';
import { assertAllowedTargetStatus, ERP_RELEASABLE_WORK_ORDER_STATUSES } from './erp-mapping.js';
import { assertErpProgramTarget, ERP_PROGRAM_TARGETS } from './erp-ssh-program.js';
import { erpProgramSummaryOfError } from './erp-ssh-write.js';
import type {
  ErpActor,
  ErpActorKind,
  ErpAdapterMode,
  ErpApprovalInput,
  ErpApprovalPolicy,
  ErpApprovalRecord,
  ErpApprovalValidation,
  ErpApprovalValidator,
  ErpAuditRecord,
  ErpAuditSink,
  ErpIdempotencyBeginResult,
  ErpIdempotencyRecord,
  ErpIdempotencyState,
  ErpIdempotencyStore,
  ErpProgramTarget,
  ErpStatusUpdateResult,
  ErpWriteAuthorizationDecision,
  ErpWriteAuthorizationRequest,
  ErpWriteAuthorizer,
  ErpWriteDb,
  ErpWriteMode,
} from './erp-types.js';

export const ERP_DEFAULT_RELEASE_REASON = 'ERP kitting check passed; set sfb04=4 (released)';
/** task-84：ssh-program 默认原因（程序=发放，不写死 sfb04='4'；task-85 追加 target 供审计）。 */
export const ERP_DEFAULT_PROGRAM_REASON = 'ERP kitting check passed; invoke czzp003 program (target decides sfb04)';
/** task-84：ssh-program 的“目标由程序决定”占位值（进幂等键/授权 requestHash，可追溯）。 */
export const ERP_PROGRAM_DECIDED_TARGET_STATUS = 'program-decided';
/** task-84：调用方仍传 targetStatus 时的结果提示（值被忽略，程序决定目标）。 */
export const ERP_TARGET_STATUS_IGNORED_NOTICE = 'TARGET_STATUS_IGNORED_PROGRAM_DECIDES';
/** 写授权 Action 逻辑名（与 Ontology Action.toolRef 一致；PDP 以 action+resource 求值）。 */
export const ERP_WRITE_ACTION = 'erp.update_work_order_status';
export const ERP_WRITE_RESOURCE_PREFIX = 'erp.work-order:';
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/* ==================== 入参校验 ==================== */

const ACTOR_KINDS: readonly ErpActorKind[] = Object.freeze(['human', 'node', 'service', 'runtime']);

export function assertErpActor(actor: ErpActor | undefined | null): ErpActor {
  if (!actor || typeof actor !== 'object') {
    throw new ErpError(ERP_ERROR_CODES.INVALID_ARGUMENT, 'actor is required (server-authenticated principal)');
  }
  const subjectId = typeof actor.subjectId === 'string' ? actor.subjectId.trim() : '';
  const tenantId = typeof actor.tenantId === 'string' ? actor.tenantId.trim() : '';
  if (!subjectId || !tenantId) {
    throw new ErpError(ERP_ERROR_CODES.INVALID_ARGUMENT, 'actor.subjectId and actor.tenantId are required');
  }
  if (!ACTOR_KINDS.includes(actor.kind)) {
    throw new ErpError(ERP_ERROR_CODES.INVALID_ARGUMENT, `actor.kind must be one of ${ACTOR_KINDS.join('/')}`);
  }
  const roles = Array.isArray(actor.roles) ? actor.roles.filter((role): role is string => typeof role === 'string') : [];
  return {
    subjectId,
    tenantId,
    kind: actor.kind,
    roles,
    // P1-7：RIT 运行绑定透传（缺失保持 undefined，legacy/human 行为不变）。
    ...(actor.runtimeBinding ? { runtimeBinding: actor.runtimeBinding } : {}),
    ...(actor.runtimeIdentity ? { runtimeIdentity: actor.runtimeIdentity } : {}),
  };
}

export function assertIdempotencyKey(value: unknown): string {
  const key = typeof value === 'string' ? value.trim() : '';
  if (!key) throw new ErpError(ERP_ERROR_CODES.IDEMPOTENCY_KEY_REQUIRED, 'idempotencyKey is required for write operations');
  if (!IDEMPOTENCY_KEY_PATTERN.test(key)) {
    throw new ErpError(ERP_ERROR_CODES.INVALID_ARGUMENT, 'idempotencyKey has an unsupported format (1..128 of [A-Za-z0-9._:-])');
  }
  return key;
}

/* ==================== PDP 授权（复用 governance/src/pdp.ts） ==================== */

type PolicyDb = { query: (text: string, values?: unknown[]) => Promise<{ rows: unknown[] }> };

export interface ErpPdpAuthorizerOptions {
  /** PDP 策略库（`policy` 表 + 基线策略）；测试可传 fake db。 */
  db: PolicyDb;
  action?: string;
  resource?: (workOrderNo: string) => string;
}

/**
 * 把 ERP actor 投影为 PDP 认证上下文（身份只来自服务端，不接受请求体自报）。
 * task-68：导出给工具级授权复用，避免两份投影语义漂移。
 */
export function principalAuthContext(actor: ErpActor): Record<string, unknown> {
  // P1-7：RIT 路径把 runtimeBinding/runtimeIdentity 带进 PDP Principal（不接受请求体自报）。
  const runtime = {
    ...(actor.runtimeBinding ? { runtimeBinding: actor.runtimeBinding } : {}),
    ...(actor.runtimeIdentity ? { runtimeIdentity: actor.runtimeIdentity } : {}),
    // item 179：Grant 主体核对用的主体岗位集合（只来自服务端 actor 投影，不接受请求体自报）。
    ...(Array.isArray(actor.orgPositionIds) ? { orgPositionIds: [...actor.orgPositionIds] } : {}),
  };
  if (actor.kind === 'node') return { nodeId: actor.subjectId, tenantId: actor.tenantId, roles: actor.roles ?? [], ...runtime };
  if (actor.kind === 'service') return { serviceId: actor.subjectId, serviceTenantId: actor.tenantId, roles: actor.roles ?? [], ...runtime };
  if (actor.kind === 'runtime') {
    return {
      kind: 'runtime',
      userId: actor.subjectId,
      tenantIds: [actor.tenantId],
      defaultTenantId: actor.tenantId,
      roles: actor.roles ?? [],
      ...runtime,
    };
  }
  return {
    userId: actor.subjectId,
    tenantIds: [actor.tenantId],
    defaultTenantId: actor.tenantId,
    roles: actor.roles ?? [],
  };
}

const denyDecision = (reasonCode: string, decisionId = '', policyVersion = '', policyDigest = ''): ErpWriteAuthorizationDecision => ({
  effect: 'DENY',
  reasonCode,
  decisionId,
  policyId: null,
  policyVersion,
  policyDigest,
  grantId: null,
  revocationEpoch: null,
  grantStatus: null,
  grantRevision: null,
  obligations: { approvalRequired: false },
});

/**
 * 生产授权实现：复用既有 PDP（deny 优先/无匹配默认拒绝/策略摘要），
 * 任何 PDP 异常 → DENY + `AUTHORIZATION_UNAVAILABLE`（fail-closed，写不执行）。
 */
export function createPdpErpWriteAuthorizer(options: ErpPdpAuthorizerOptions): ErpWriteAuthorizer {
  const action = options.action ?? ERP_WRITE_ACTION;
  const resourceOf = options.resource ?? ((workOrderNo: string) => `${ERP_WRITE_RESOURCE_PREFIX}${workOrderNo}`);
  return {
    async authorize(request: ErpWriteAuthorizationRequest): Promise<ErpWriteAuthorizationDecision> {
      const principal = buildPrincipal(principalAuthContext(request.actor), { requestedTenantId: request.actor.tenantId });
      if (!principal) return denyDecision('AUTHENTICATION_REQUIRED');
      // task-80：写门与工具门同口径，用 principal 的已选租户作为 PDP `scope`。
      // 缺 scope 时 `data_scope=<tenant>` 的 allow 永不匹配（只剩 NULL/`*` 行可放行），
      // 租户隔离形同失效；租户为空则 fail-closed（DENY，不写 ERP）。
      const scope = typeof principal.selectedTenantId === 'string' ? principal.selectedTenantId.trim() : '';
      if (!scope) return denyDecision('NO_TENANT_SELECTED');
      const resource = resourceOf(request.workOrderNo);
      const requestHash = digestContent({
        action,
        resource,
        workOrderNo: request.workOrderNo,
        fromStatus: request.fromStatus,
        targetStatus: request.targetStatus,
        reason: request.reason,
        idempotencyKey: request.idempotencyKey,
        adapterMode: request.adapterMode,
        // task-85：两阶段 target 参与写门请求哈希（release 与 issue4 的决策不可互用）。
        target: request.target ?? null,
      });
      try {
        const { decision } = await evaluateDecision(options.db, principal, {
          action,
          resource,
          requestHash,
          selectedTenantId: request.actor.tenantId,
          scope,
          // GAPC-P0-05：写门同样读取权威 Grant（grant_id + 当前 revocation_epoch 进入 Decision）。
          grantId: request.grantId ?? null,
        });
        return {
          effect: decision.effect,
          reasonCode: decision.reasonCode,
          decisionId: decision.decisionId,
          policyId: decision.policyId ?? null,
          policyVersion: decision.policyVersion,
          policyDigest: decision.policyDigest,
          grantId: decision.grantId ?? null,
          revocationEpoch: decision.revocationEpoch ?? null,
          grantStatus: decision.grantStatus ?? null,
          grantRevision: decision.grantRevision ?? null,
          obligations: { approvalRequired: decision.obligations?.approvalRequired === true },
        };
      } catch {
        return { ...denyDecision('AUTHORIZATION_UNAVAILABLE'), grantId: request.grantId ?? null };
      }
    },
  };
}

/** 默认授权器：一律拒绝（未接入 PDP 时写操作不可用，fail-closed）。 */
export function createDenyAllErpWriteAuthorizer(reasonCode = 'NO_WRITE_AUTHORIZER'): ErpWriteAuthorizer {
  return { authorize: async () => denyDecision(reasonCode) };
}

/* ==================== 审批策略钩子（task-81：默认 join approval 表校验） ==================== */

/**
 * 写门审批单表（legacy `approval`，见 `governance/src/approvals.ts` 与 migration-p2）：
 *   `id BIGSERIAL / requester / tool / reason / status / decided_by / created_at / decided_at`
 *
 * 该表**没有**撤销/过期列（无 `revoked_at`/`expires_at`）：撤销只能通过 `status` 变更表达，
 * 因此本实现要求 `status='approved'` 且 `decided_by` 非空；任何其它状态
 * （`pending`/`rejected`/`revoked`/`expired`/…）一律拒绝，不实现 TTL。
 * 如后续需要显式撤销/过期字段，按 expand-only 迁移扩展并在此加入判定（本卡 NOT RUN）。
 */
export const ERP_APPROVAL_TABLE = 'approval';

const APPROVAL_SELECT = `SELECT id, requester, tool, status, decided_by, decided_at, created_at
  FROM ${ERP_APPROVAL_TABLE} WHERE id::text = $1 LIMIT 1`;

const isoOrNull = (value: unknown): string | null => {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
};

/**
 * 纯函数审批判定（DB 实现与测试共用同一口径；不发起 IO）：
 *   1. 审批单必须存在；
 *   2. `status` 必须为 `approved`（大小写/空白归一；无撤销/过期列，其它状态即拒绝）；
 *   3. `tool` 必须等于写 Action `erp.update_work_order_status`（不能拿其它工具的审批单）；
 *   4. `requester` 非空且 `decided_by` 非空；
 *   5. SoD：`decided_by` ≠ `requester`（不能自审）。
 */
export function evaluateApprovalRecord(
  record: ErpApprovalRecord | null | undefined,
  options: { tool?: string } = {},
): ErpApprovalValidation {
  const tool = options.tool ?? ERP_WRITE_ACTION;
  if (!record) return { approved: false, reasonCode: 'APPROVAL_NOT_FOUND' };
  const status = String(record.status ?? '').trim().toLowerCase();
  if (status !== 'approved') {
    return { approved: false, reasonCode: 'APPROVAL_NOT_APPROVED', details: { status: String(record.status ?? '') } };
  }
  const recordTool = String(record.tool ?? '').trim();
  if (recordTool !== tool) {
    return { approved: false, reasonCode: 'APPROVAL_TOOL_MISMATCH', details: { approvalTool: recordTool } };
  }
  const requester = String(record.requester ?? '').trim();
  if (!requester) return { approved: false, reasonCode: 'APPROVAL_REQUESTER_MISSING' };
  const decidedBy = String(record.decidedBy ?? '').trim();
  if (!decidedBy) return { approved: false, reasonCode: 'APPROVAL_DECIDER_MISSING' };
  if (decidedBy.toLowerCase() === requester.toLowerCase()) {
    return {
      approved: false,
      reasonCode: 'APPROVAL_SOD_VIOLATION',
      details: { requester, decidedBy },
    };
  }
  return { approved: true, reasonCode: 'APPROVAL_ACCEPTED' };
}

/**
 * 默认审批校验器：join `approval` 表。`db` 可显式注入（测试/嵌入），否则用
 * `ErpApprovalInput.approvalDb`（写服务从 DB 审计 sink 解析的同一治理 DB）。
 * 任何 DB 异常 / 无 DB → fail-closed（`APPROVAL_STORE_UNAVAILABLE`），不放行。
 */
export function createDbErpApprovalValidator(
  db?: ErpWriteDb | null,
  options: { tool?: string } = {},
): ErpApprovalValidator {
  return async (approvalId, input) => {
    const approvalDb = db ?? input?.approvalDb ?? null;
    if (!approvalDb || typeof approvalDb.query !== 'function') {
      return { approved: false, reasonCode: 'APPROVAL_STORE_UNAVAILABLE' };
    }
    const id = typeof approvalId === 'string' ? approvalId.trim() : '';
    if (!id) return { approved: false, reasonCode: 'APPROVAL_NOT_FOUND' };
    try {
      const { rows } = await approvalDb.query(APPROVAL_SELECT, [id]);
      const row = rows[0] as Record<string, unknown> | undefined;
      const record: ErpApprovalRecord | null = row
        ? {
            id: String(row.id ?? id),
            requester: String(row.requester ?? ''),
            tool: String(row.tool ?? ''),
            status: String(row.status ?? ''),
            decidedBy: row.decided_by === null || row.decided_by === undefined ? null : String(row.decided_by),
            decidedAt: isoOrNull(row.decided_at),
            createdAt: isoOrNull(row.created_at),
          }
        : null;
      return evaluateApprovalRecord(record, options);
    } catch {
      // 查询失败/类型不匹配（如非法 id）→ 不区分“不存在”和“存储不可用”以外的事实，统一 fail-closed。
      return { approved: false, reasonCode: 'APPROVAL_STORE_UNAVAILABLE' };
    }
  };
}

export interface ErpObligationApprovalPolicyOptions {
  /** 部署级要求审批（`ERP_REQUIRE_WRITE_APPROVAL`，默认 true）。 */
  requireApproval: boolean;
  /**
   * 可注入的完整审批校验器（返回稳定 reasonCode）。
   * 缺省 = `createDbErpApprovalValidator(db ?? input.approvalDb)`。
   */
  validator?: ErpApprovalValidator;
  /**
   * 兼容旧接口：布尔校验器（true=通过）。显式注入时优先于默认 DB 校验。
   * 生产环境不应再用它替代 DB 校验。
   */
  validateApprovalId?: (approvalId: string, input: ErpApprovalInput) => boolean | Promise<boolean>;
  /** 显式注入治理 DB；缺省使用评估输入里的 `approvalDb`（来自 DB 审计 sink）。 */
  db?: ErpWriteDb | null;
}

export function createObligationApprovalPolicy(options: ErpObligationApprovalPolicyOptions): ErpApprovalPolicy {
  return {
    async evaluate(input: ErpApprovalInput) {
      const required = options.requireApproval || input.decision.obligations.approvalRequired;
      if (!required) return { required: false, approved: true, approvalId: null, reasonCode: 'APPROVAL_NOT_REQUIRED' };
      const approvalId = typeof input.approvalId === 'string' ? input.approvalId.trim() : '';
      if (!approvalId) return { required: true, approved: false, approvalId: null, reasonCode: 'APPROVAL_REQUIRED' };
      let outcome: ErpApprovalValidation;
      try {
        if (options.validator) {
          outcome = await options.validator(approvalId, input);
        } else if (options.validateApprovalId) {
          const approved = await options.validateApprovalId(approvalId, input);
          outcome = { approved: approved === true, reasonCode: 'APPROVAL_INJECTED_VALIDATOR' };
        } else {
          outcome = await createDbErpApprovalValidator(options.db ?? null)(approvalId, input);
        }
      } catch {
        // 校验器异常 → fail-closed（不把“校验失败”当成通过）。
        outcome = { approved: false, reasonCode: 'APPROVAL_STORE_UNAVAILABLE' };
      }
      return {
        required: true,
        approved: outcome.approved === true,
        approvalId,
        reasonCode: outcome.approved === true ? 'APPROVAL_ACCEPTED' : outcome.reasonCode,
        details: outcome.details,
      };
    },
  };
}

/* ==================== 幂等存储（DB 持久化 + 内存降级） ==================== */

/**
 * 写幂等表（expand-only migration-v57）：跨进程/重启/多实例保持同一幂等事实。
 *   idempotency_key PK（全局唯一；不同租户/工单复用同键 = 异载荷 → 409）；
 *   payload_hash = 首次请求的 `digestContent({workOrderNo,targetStatus,reason})`；
 *   result_json = 首次成功结果（重放原样返回）；
 *   state = IN_PROGRESS / SUCCEEDED / FAILED（FAILED 需人工对账后换新键）。
 */
export const ERP_IDEMPOTENCY_TABLE = 'erp_write_idempotency';

export interface ErpMemoryIdempotencyStore extends ErpIdempotencyStore {
  /** task-81：标记“非持久化实现”；写服务在治理 DB 可用时会升级为 DB 存储。 */
  readonly durability: 'memory';
  size(): number;
  get(storeKey: string): ErpIdempotencyRecord | null;
  prune(): number;
}

export function isMemoryErpIdempotencyStore(store: ErpIdempotencyStore | null | undefined): store is ErpMemoryIdempotencyStore {
  return !!store && (store as { durability?: unknown }).durability === 'memory';
}

const DEFAULT_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

export function createMemoryErpIdempotencyStore(options: { ttlMs?: number; now?: () => Date } = {}): ErpMemoryIdempotencyStore {
  const ttlMs = options.ttlMs && options.ttlMs > 0 ? options.ttlMs : DEFAULT_IDEMPOTENCY_TTL_MS;
  const now = options.now ?? (() => new Date());
  const records = new Map<string, ReturnType<typeof buildRecord>>();

  function buildRecord(input: {
    tenantId: string;
    workOrderNo: string;
    targetStatus: string;
    idempotencyKey: string;
    requestHash: string;
  }): ErpIdempotencyRecord {
    const createdAt = now();
    return {
      storeKey: `${input.tenantId}|${input.workOrderNo}|${input.targetStatus}|${input.idempotencyKey}`,
      tenantId: input.tenantId,
      workOrderNo: input.workOrderNo,
      targetStatus: input.targetStatus,
      idempotencyKey: input.idempotencyKey,
      requestHash: input.requestHash,
      state: 'IN_PROGRESS',
      result: null,
      errorCode: null,
      createdAt: createdAt.toISOString(),
      expiresAt: new Date(createdAt.getTime() + ttlMs).toISOString(),
    };
  }

  function prune(): number {
    const current = now().getTime();
    let removed = 0;
    for (const [key, record] of records) {
      if (new Date(record.expiresAt).getTime() <= current) {
        records.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  return {
    durability: 'memory',
    prune,
    size: () => records.size,
    get(storeKey) {
      const record = records.get(storeKey);
      return record ? structuredClone(record) : null;
    },
    async begin(input): Promise<ErpIdempotencyBeginResult> {
      prune();
      const candidate = buildRecord(input);
      const existing = records.get(candidate.storeKey);
      if (!existing) {
        records.set(candidate.storeKey, candidate);
        return { outcome: 'NEW', record: structuredClone(candidate) };
      }
      if (existing.requestHash !== input.requestHash) return { outcome: 'REUSED', record: structuredClone(existing) };
      if (existing.state === 'SUCCEEDED') return { outcome: 'REPLAY', record: structuredClone(existing) };
      if (existing.state === 'IN_PROGRESS') return { outcome: 'IN_PROGRESS', record: structuredClone(existing) };
      // task-84：程序可能已写但回读无法确认 → 必须人工对账，不能当普通 FAILED 重试。
      if (existing.state === 'VERIFY_FAILED') return { outcome: 'VERIFY_FAILED', record: structuredClone(existing) };
      return { outcome: 'FAILED', record: structuredClone(existing) };
    },
    async succeed(storeKey, result) {
      const record = records.get(storeKey);
      if (!record) return;
      records.set(storeKey, { ...record, state: 'SUCCEEDED', result: structuredClone(result), errorCode: null });
    },
    async fail(storeKey, errorCode, state = 'FAILED') {
      const record = records.get(storeKey);
      if (!record) return;
      records.set(storeKey, { ...record, state, result: null, errorCode });
    },
    async release(storeKey) {
      records.delete(storeKey);
    },
  };
}

const IDEMPOTENCY_INSERT = `INSERT INTO ${ERP_IDEMPOTENCY_TABLE}
  (idempotency_key, tenant_id, work_order_no, target_status, payload_hash, state, result_json, error_code, created_at, expires_at)
  VALUES ($1,$2,$3,$4,$5,'IN_PROGRESS',NULL,NULL,$6,$7)
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING idempotency_key, tenant_id, work_order_no, target_status, payload_hash, state, result_json, error_code, created_at, expires_at`;

const IDEMPOTENCY_SELECT = `SELECT idempotency_key, tenant_id, work_order_no, target_status, payload_hash,
    state, result_json, error_code, created_at, expires_at
  FROM ${ERP_IDEMPOTENCY_TABLE} WHERE idempotency_key = $1 LIMIT 1`;

const IDEMPOTENCY_REAP = `DELETE FROM ${ERP_IDEMPOTENCY_TABLE} WHERE expires_at <= $1`;

const IDEMPOTENCY_SUCCEED = `UPDATE ${ERP_IDEMPOTENCY_TABLE}
  SET state = 'SUCCEEDED', result_json = $2, error_code = NULL
  WHERE idempotency_key = $1`;

const IDEMPOTENCY_FAIL = `UPDATE ${ERP_IDEMPOTENCY_TABLE}
  SET state = 'FAILED', result_json = NULL, error_code = $2
  WHERE idempotency_key = $1`;

const IDEMPOTENCY_RELEASE = `DELETE FROM ${ERP_IDEMPOTENCY_TABLE}
  WHERE idempotency_key = $1 AND state = 'IN_PROGRESS'`;

function idempotencyResultOf(value: unknown): ErpStatusUpdateResult | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown;
      return parsed && typeof parsed === 'object' ? (parsed as ErpStatusUpdateResult) : null;
    } catch {
      return null;
    }
  }
  return typeof value === 'object' ? (value as ErpStatusUpdateResult) : null;
}

function idempotencyRecordOfRow(row: Record<string, unknown>): ErpIdempotencyRecord {
  const rawState = String(row.state ?? 'IN_PROGRESS').trim().toUpperCase();
  const errorCode = row.error_code === null || row.error_code === undefined ? null : String(row.error_code);
  // task-84：migration-v57 的 CHECK 只允许 IN_PROGRESS/SUCCEEDED/FAILED（本卡不改 db/ 目录），
  // VERIFY_FAILED 以 `state='FAILED' + error_code='ERP_PROGRAM_VERIFY_FAILED'` 落库，读取时还原。
  const state: ErpIdempotencyState = rawState === 'SUCCEEDED'
    ? 'SUCCEEDED'
    : rawState === 'VERIFY_FAILED' || (rawState === 'FAILED' && errorCode === ERP_ERROR_CODES.PROGRAM_VERIFY_FAILED)
      ? 'VERIFY_FAILED'
      : rawState === 'FAILED'
        ? 'FAILED'
        : 'IN_PROGRESS';
  return {
    storeKey: String(row.idempotency_key ?? ''),
    tenantId: String(row.tenant_id ?? ''),
    workOrderNo: String(row.work_order_no ?? ''),
    targetStatus: String(row.target_status ?? ''),
    idempotencyKey: String(row.idempotency_key ?? ''),
    requestHash: String(row.payload_hash ?? ''),
    state,
    result: idempotencyResultOf(row.result_json),
    errorCode,
    createdAt: isoOrNull(row.created_at) ?? new Date().toISOString(),
    expiresAt: isoOrNull(row.expires_at) ?? new Date().toISOString(),
  };
}

const idempotencyUnavailable = (operation: string, cause: unknown): ErpError =>
  new ErpError(ERP_ERROR_CODES.UNAVAILABLE, 'ERP write idempotency store is unavailable', {
    details: { store: ERP_IDEMPOTENCY_TABLE, operation },
    cause,
  });

/**
 * DB 幂等存储（task-81 推荐实现）：
 *   - `begin` = `INSERT ... ON CONFLICT (idempotency_key) DO NOTHING`，天然处理多实例并发；
 *   - 同键**异载荷**（payload_hash/租户/工单/目标状态任一不同）→ `REUSED`（写服务映射 409）；
 *   - 同键同载荷：SUCCEEDED → `REPLAY`（返回首次 `result_json`）；IN_PROGRESS → 409；
 *     FAILED → 409（人工对账后换新键）；
 *   - `succeed/fail/release` 是**状态清理**：失败时保留原错误不吞业务结论（IN_PROGRESS 残留 → 409 fail-closed）。
 */
export function createDbErpIdempotencyStore(
  db: ErpWriteDb,
  options: { ttlMs?: number; now?: () => Date } = {},
): ErpIdempotencyStore {
  if (!db || typeof db.query !== 'function') {
    throw new ErpError(ERP_ERROR_CODES.CONFIG_INVALID, 'createDbErpIdempotencyStore requires a query-capable db');
  }
  const ttlMs = options.ttlMs && options.ttlMs > 0 ? options.ttlMs : DEFAULT_IDEMPOTENCY_TTL_MS;
  const now = options.now ?? (() => new Date());

  const read = async (key: string): Promise<ErpIdempotencyRecord | null> => {
    const { rows } = await db.query(IDEMPOTENCY_SELECT, [key]);
    const row = rows[0] as Record<string, unknown> | undefined;
    return row ? idempotencyRecordOfRow(row) : null;
  };

  return {
    async begin(input): Promise<ErpIdempotencyBeginResult> {
      const createdAt = now();
      const expiresAt = new Date(createdAt.getTime() + ttlMs);
      try {
        // 只清理已过期的键；未过期记录永不被覆盖（expand-only 事实）。
        await db.query(IDEMPOTENCY_REAP, [createdAt.toISOString()]);
        const inserted = await db.query(IDEMPOTENCY_INSERT, [
          input.idempotencyKey,
          input.tenantId,
          input.workOrderNo,
          input.targetStatus,
          input.requestHash,
          createdAt.toISOString(),
          expiresAt.toISOString(),
        ]);
        if (inserted.rows.length > 0) {
          return { outcome: 'NEW', record: idempotencyRecordOfRow(inserted.rows[0] as Record<string, unknown>) };
        }
        const existing = await read(input.idempotencyKey);
        if (!existing) {
          // 并发删除/极端竞态：不重复写 ERP，按进行中处理（客户端退避后可重试）。
          return {
            outcome: 'IN_PROGRESS',
            record: {
              storeKey: input.idempotencyKey,
              tenantId: input.tenantId,
              workOrderNo: input.workOrderNo,
              targetStatus: input.targetStatus,
              idempotencyKey: input.idempotencyKey,
              requestHash: input.requestHash,
              state: 'IN_PROGRESS',
              result: null,
              errorCode: null,
              createdAt: createdAt.toISOString(),
              expiresAt: expiresAt.toISOString(),
            },
          };
        }
        if (
          existing.requestHash !== input.requestHash
          || existing.tenantId !== input.tenantId
          || existing.workOrderNo !== input.workOrderNo
          || existing.targetStatus !== input.targetStatus
        ) {
          return { outcome: 'REUSED', record: existing };
        }
        if (existing.state === 'SUCCEEDED') return { outcome: 'REPLAY', record: existing };
        if (existing.state === 'IN_PROGRESS') return { outcome: 'IN_PROGRESS', record: existing };
        // task-84：程序可能已写但回读无法确认 → 人工对账，不能当普通 FAILED 重试。
        if (existing.state === 'VERIFY_FAILED') return { outcome: 'VERIFY_FAILED', record: existing };
        return { outcome: 'FAILED', record: existing };
      } catch (error) {
        throw idempotencyUnavailable('begin', error);
      }
    },
    async succeed(storeKey, result) {
      try {
        await db.query(IDEMPOTENCY_SUCCEED, [storeKey, JSON.stringify(result)]);
      } catch (error) {
        throw idempotencyUnavailable('succeed', error);
      }
    },
    async fail(storeKey, errorCode, state = 'FAILED') {
      // 状态清理 best-effort：失败不覆盖调用方的业务错误（残留 IN_PROGRESS → 重试 409，安全）。
      // task-84：migration-v57 的 CHECK 不允许 VERIFY_FAILED，落库仍为 state='FAILED'，
      // 由 error_code=ERP_PROGRAM_VERIFY_FAILED 在读取时还原 VERIFY_FAILED 语义（见 idempotencyRecordOfRow）。
      void state;
      try {
        await db.query(IDEMPOTENCY_FAIL, [storeKey, errorCode]);
      } catch {
        /* 保留原始错误 */
      }
    },
    async release(storeKey) {
      try {
        await db.query(IDEMPOTENCY_RELEASE, [storeKey]);
      } catch {
        /* 保留原始错误 */
      }
    },
  };
}

/* ==================== 写服务 ==================== */
export interface ErpStatusUpdateInput {
  actor: ErpActor;
  workOrderNo: string;
  targetStatus?: string | number;
  /**
   * task-85：ssh-program 两阶段写 target（`release` 默认 / `issue4`）。
   * 与 `targetStatus` 无关：旧字段继续被忽略；`target` 非法 → `ERP_TARGET_STATUS_INVALID`。
   */
  target?: ErpProgramTarget | string;
  reason?: string;
  idempotencyKey: string;
  approvalId?: string | null;
  requestId?: string;
  /** P1-7：RIT 审计 actor 六字段（写事件 `erp_audit_event` expand 列）。 */
  runtimeActor?: RuntimeActor | null;
}

export interface ErpWriteService {
  updateWorkOrderStatus(input: ErpStatusUpdateInput): Promise<ErpStatusUpdateResult>;
}

export interface ErpWriteServiceDeps {
  client: ErpClient;
  authorizer: ErpWriteAuthorizer;
  approvalPolicy: ErpApprovalPolicy;
  idempotencyStore: ErpIdempotencyStore;
  auditSink: ErpAuditSink;
  adapterMode: ErpAdapterMode;
  /**
   * task-83：实际写后端（`ssh-program` 默认 / `db-update` 回滚 / mock）。
   * 仅用于审计与结果标注；写实现由 client 数据源决定。
   */
  writeMode?: ErpWriteMode;
  now?: () => Date;
}

const decisionView = (decision: ErpWriteAuthorizationDecision) => ({
  effect: decision.effect,
  reasonCode: decision.reasonCode,
  decisionId: decision.decisionId,
  policyVersion: decision.policyVersion,
  policyDigest: decision.policyDigest,
});

/**
 * task-81：从审计 sink 解析治理 DB（`ErpDbAuditSink.db`）。
 * 审批校验与幂等持久化都复用**同一个池**，避免第二套连接/端口；内存 sink 无 `db`
 * → 审批 fail-closed、幂等退回内存（单实例，见契约 §6.4）。
 */
const erpDbOfSink = (sink: ErpAuditSink): ErpWriteDb | null => {
  const candidate = (sink as { db?: unknown } | null | undefined)?.db;
  return candidate && typeof (candidate as { query?: unknown }).query === 'function'
    ? (candidate as ErpWriteDb)
    : null;
};

/** 拒绝类错误 → 审计 outcome DENIED；其余 FAILED。 */
const isDenialCode = (code: string): boolean =>
  code === ERP_ERROR_CODES.WRITE_DENIED
  || code === ERP_ERROR_CODES.WRITE_APPROVAL_REQUIRED
  || code === ERP_ERROR_CODES.WRITE_APPROVAL_INVALID
  || code === ERP_ERROR_CODES.STATUS_TRANSITION_DENIED
  || code === ERP_ERROR_CODES.MATERIAL_LIST_NOT_GENERATED
  || code === ERP_ERROR_CODES.TARGET_STATUS_INVALID
  || code === ERP_ERROR_CODES.AUTHORIZATION_UNAVAILABLE;

export function createErpWriteService(deps: ErpWriteServiceDeps): ErpWriteService {
  // 治理 DB 可用 → 幂等事实落 `erp_write_idempotency`（多实例/重启一致）；
  // 内存实现只是无 DB 时的降级（单实例、重启失效），见契约 §6.4。
  const writeDb = erpDbOfSink(deps.auditSink);
  const idempotencyStore: ErpIdempotencyStore = writeDb && isMemoryErpIdempotencyStore(deps.idempotencyStore)
    ? createDbErpIdempotencyStore(writeDb)
    : deps.idempotencyStore;
  // task-83：审计恒带 writeMode（ssh-program 默认 / db-update 回滚 / mock）；不改变写链。
  const writeMode: ErpWriteMode = deps.writeMode ?? (deps.adapterMode === 'mock' ? 'mock' : 'unknown');
  const audit = async (event: {
    input: ErpStatusUpdateInput;
    workOrderNo: string;
    outcome: 'SUCCEEDED' | 'DENIED' | 'FAILED' | 'UNCHANGED' | 'ATTEMPTED';
    reasonCode: string;
    fromStatus?: string;
    toStatus?: string;
    decision?: ErpWriteAuthorizationDecision | null;
    idempotencyKey: string;
    detail?: Record<string, unknown>;
  }): Promise<ErpAuditRecord> => appendErpAudit(deps.auditSink, {
    type: 'erp.work_order.status_change',
    actor: event.input.actor,
    adapterMode: deps.adapterMode,
    workOrderNo: event.workOrderNo,
    outcome: event.outcome,
    reasonCode: event.reasonCode,
    idempotencyKey: event.idempotencyKey,
    requestId: event.input.requestId,
    decisionId: event.decision?.decisionId,
    policyVersion: event.decision?.policyVersion,
    policyDigest: event.decision?.policyDigest,
    // P1-7：actor 六字段（legacy/human 写路径为 null，列留空，不伪造代办）。
    runtimeActor: event.input.runtimeActor ?? null,
    detail: {
      fromStatus: event.fromStatus ?? null,
      toStatus: event.toStatus ?? null,
      writeMode,
      ...event.detail,
    },
  });

  return {
    async updateWorkOrderStatus(input: ErpStatusUpdateInput): Promise<ErpStatusUpdateResult> {
      const actor = assertErpActor(input.actor);
      const workOrderNo = assertWorkOrderNo(input.workOrderNo);
      const rawIdempotencyKey = typeof input.idempotencyKey === 'string' ? input.idempotencyKey.trim() : '';
      // task-84/85：ssh-program 的目标状态由 ERP 程序决定（两阶段 target）。
      // 调用方 targetStatus 变为**可选/忽略**（既有调用方仍传 '4' 也接受，不报错；结果带 notice）。
      const isProgramWrite = writeMode === 'ssh-program';
      const requestedTargetStatus = input.targetStatus === undefined || input.targetStatus === null
        || String(input.targetStatus).trim() === ''
        ? null
        : String(input.targetStatus).trim();
      let targetStatus: string;
      let targetStatusNotice: string | undefined;
      let programTarget: ErpProgramTarget | null = null;
      if (isProgramWrite) {
        targetStatus = ERP_PROGRAM_DECIDED_TARGET_STATUS;
        // task-85：target 只允许 release/issue4；非法 → 审计 DENIED + ERP_TARGET_STATUS_INVALID（不触达 ERP）。
        try {
          programTarget = assertErpProgramTarget(input.target);
        } catch (error) {
          const erpError = toErpError(error, ERP_ERROR_CODES.TARGET_STATUS_INVALID);
          try {
            await audit({
              input,
              workOrderNo,
              outcome: 'DENIED',
              reasonCode: erpError.code,
              idempotencyKey: rawIdempotencyKey,
              detail: {
                validation: 'target',
                target: typeof input.target === 'string' ? input.target : null,
              },
            });
          } catch (auditError) {
            throw toErpError(auditError, ERP_ERROR_CODES.AUDIT_UNAVAILABLE);
          }
          throw erpError;
        }
        if (requestedTargetStatus !== null) targetStatusNotice = ERP_TARGET_STATUS_IGNORED_NOTICE;
      } else {
        try {
          targetStatus = assertAllowedTargetStatus(input.targetStatus ?? '4');
        } catch (error) {
          // W5（task-81）：非法 target 是入参拒绝，但仍必须留审计（此前直接抛错 → 无审计行）。
          // actor/workOrderNo 已通过校验，具备归属事实；审计失败 → fail-closed（不静默吞错）。
          const erpError = toErpError(error, ERP_ERROR_CODES.TARGET_STATUS_INVALID);
          try {
            await audit({
              input,
              workOrderNo,
              outcome: 'DENIED',
              reasonCode: erpError.code,
              idempotencyKey: rawIdempotencyKey,
              detail: { validation: 'targetStatus', targetStatus: input.targetStatus ?? null },
            });
          } catch (auditError) {
            throw toErpError(auditError, ERP_ERROR_CODES.AUDIT_UNAVAILABLE);
          }
          throw erpError;
        }
      }
      const reason = typeof input.reason === 'string' && input.reason.trim()
        ? input.reason.trim()
        : (isProgramWrite
          ? `${ERP_DEFAULT_PROGRAM_REASON} (target=${programTarget})`
          : ERP_DEFAULT_RELEASE_REASON);
      const idempotencyKey = assertIdempotencyKey(input.idempotencyKey);
      // task-85：两阶段 target 纳入幂等载荷哈希 —— release 与 issue4 是不同操作，
      // 同键跨 target = 异载荷（409），同键同 target 才重放首次结果。
      const requestHash = digestContent(isProgramWrite
        ? { workOrderNo, targetStatus, target: programTarget, reason }
        : { workOrderNo, targetStatus, reason });

      const begin = await idempotencyStore.begin({
        tenantId: actor.tenantId,
        workOrderNo,
        targetStatus,
        idempotencyKey,
        requestHash,
      });
      if (begin.outcome === 'REPLAY' && begin.record.result) {
        return { ...begin.record.result, replayed: true, auditEventIds: [] };
      }
      if (begin.outcome === 'REUSED') {
        throw new ErpError(ERP_ERROR_CODES.IDEMPOTENCY_KEY_REUSED, 'idempotency key was reused with a different payload', {
          details: { workOrderNo, idempotencyKey },
        });
      }
      if (begin.outcome === 'IN_PROGRESS') {
        throw new ErpError(ERP_ERROR_CODES.IDEMPOTENCY_IN_PROGRESS, 'an identical write is still in progress', {
          details: { workOrderNo, idempotencyKey },
        });
      }
      if (begin.outcome === 'FAILED') {
        throw new ErpError(ERP_ERROR_CODES.IDEMPOTENCY_FAILED, 'this idempotency key is bound to a failed write; reconcile and retry with a new key', {
          details: { workOrderNo, idempotencyKey, previousErrorCode: begin.record.errorCode },
        });
      }
      if (begin.outcome === 'VERIFY_FAILED') {
        // task-84：上一次程序写可能已落库，但回读无法确认 → 不重试程序，先人工对账。
        throw new ErpError(
          ERP_ERROR_CODES.PROGRAM_VERIFY_FAILED,
          'this idempotency key is bound to an unverified program write; reconcile the ERP status and retry with a new key',
          { details: { workOrderNo, idempotencyKey, previousErrorCode: begin.record.errorCode } },
        );
      }

      const storeKey = begin.record.storeKey;
      const auditEventIds: string[] = [];
      let writeAttempted = false;
      // task-84：审计使用**实际**状态值（成功/失败时回填 1→2；ATTEMPTED 时程序尚未运行，toStatus 为 null）。
      let observedFromStatus: string | null = null;
      let observedToStatus: string | null = null;

      try {
        // 1) 当前状态（读错误不发写，幂等记录释放）
        const current = await deps.client.getWorkOrder(workOrderNo);
        const fromStatus = current.workOrder.status;
        observedFromStatus = fromStatus;

        // 2) 已是目标状态 → unchanged（旧后端语义；task-84 ssh-program 目标由程序决定，不做前置短路）
        if (!isProgramWrite && fromStatus === targetStatus) {
          const result: ErpStatusUpdateResult = {
            adapterMode: deps.adapterMode,
            fixture: current.fixture,
            workOrderNo,
            changed: false,
            fromStatus,
            toStatus: targetStatus,
            reason,
            idempotencyKey,
            replayed: false,
            reasonCode: 'ALREADY_AT_TARGET_STATUS',
            decision: null,
            auditEventIds,
            writeMode,
            program: null,
          };
          const record = await audit({
            input, workOrderNo, outcome: 'UNCHANGED', reasonCode: 'ALREADY_AT_TARGET_STATUS',
            fromStatus, toStatus: targetStatus, idempotencyKey,
          });
          auditEventIds.push(record.eventId);
          result.auditEventIds = auditEventIds;
          await idempotencyStore.succeed(storeKey, result);
          return result;
        }

        // 3) 状态前置：旧后端只允许 1/2/3 → 4；ssh-program 按 target 各自允许的写前状态
        //    （release 允许 1/2/3/4 —— 2/3/4 由程序返回 already_released；issue4 允许 2/3/4）。
        const allowedFromStatuses = isProgramWrite && programTarget
          ? ERP_PROGRAM_TARGETS[programTarget].allowedFromStatuses
          : ERP_RELEASABLE_WORK_ORDER_STATUSES;
        if (!allowedFromStatuses.includes(fromStatus)) {
          throw new ErpError(
            ERP_ERROR_CODES.STATUS_TRANSITION_DENIED,
            isProgramWrite
              ? `work order ${workOrderNo} status ${fromStatus} cannot run ERP program target '${programTarget}' (allowed from ${allowedFromStatuses.join('/')})`
              : `work order ${workOrderNo} status ${fromStatus} cannot be changed to ${targetStatus} (allowed from ${ERP_RELEASABLE_WORK_ORDER_STATUSES.join('/')}; already ${targetStatus} is unchanged)`,
            {
              details: {
                workOrderNo,
                fromStatus,
                targetStatus,
                ...(isProgramWrite ? { target: programTarget, allowedFromStatuses } : {}),
              },
            },
          );
        }

        // 4) PDP/PEP 授权（复用既有 evaluateDecision；DENY 不写）
        const decision = await deps.authorizer.authorize({
          actor,
          // GAPC-P0-05：写门 Grant 上下文取自服务端 RIT/会话派生的 runtimeActor（不接受请求体自报）。
          grantId: input.runtimeActor?.grantId ?? null,
          workOrderNo,
          fromStatus,
          targetStatus,
          reason,
          idempotencyKey,
          adapterMode: deps.adapterMode,
          // task-68：写门 Decision 落库需要与工具门同一 request_id（可追溯同一调用）。
          requestId: input.requestId,
          // M4-B2：写门 Decision 与工具门/写审计同源使用服务端派生的 runtimeActor 六字段，
          // 使写门 `ad_erp_*` 行的 environment.runtimeActor/sessionId/taskRunId 与同请求工具门行一致；
          // legacy/human 未接 RIT 路径为 null（不伪造代办）。
          runtimeActor: input.runtimeActor ?? null,
          // task-85：两阶段 target 进入 PDP requestHash（release/issue4 是不同操作）。
          ...(isProgramWrite ? { target: programTarget } : {}),
        });
        if (decision.effect !== 'PERMIT') {
          const code = decision.reasonCode === 'AUTHORIZATION_UNAVAILABLE' || decision.reasonCode === 'AUTHENTICATION_REQUIRED'
            ? ERP_ERROR_CODES.AUTHORIZATION_UNAVAILABLE
            : ERP_ERROR_CODES.WRITE_DENIED;
          throw new ErpError(code, `work order release was not authorized (${decision.reasonCode})`, {
            details: { workOrderNo, decisionId: decision.decisionId, reasonCode: decision.reasonCode },
          });
        }

        // 5) 审批策略钩子（默认要求审批；默认校验器 join `approval` 表 + SoD，见 task-81）
        const approval = await deps.approvalPolicy.evaluate({
          actor,
          workOrderNo,
          fromStatus,
          targetStatus,
          reason,
          approvalId: typeof input.approvalId === 'string' ? input.approvalId : null,
          decision,
          // 同一治理 DB（审计 sink 暴露的池）；无 DB → 默认校验器 fail-closed。
          approvalDb: writeDb,
        });
        if (approval.required && !approval.approved) {
          const missing = approval.reasonCode === 'APPROVAL_REQUIRED';
          const code = missing ? ERP_ERROR_CODES.WRITE_APPROVAL_REQUIRED : ERP_ERROR_CODES.WRITE_APPROVAL_INVALID;
          throw new ErpError(code, `work order release requires a valid approval (${approval.reasonCode})`, {
            details: {
              workOrderNo,
              reasonCode: approval.reasonCode,
              approvalId: approval.approvalId,
              ...(approval.details ?? {}),
            },
          });
        }

        // 6) 写入前审计（fail-closed：审计失败不调用 ERP）
        // task-84：ssh-program 的 toStatus 在程序运行前不可知（旧实现写死 '4' 与实际 1→2 不一致），
        // 因此 ATTEMPTED 的 toStatus=null，detail.targetStatus='program-decided'；实际值在成功审计里回填。
        const intent = await audit({
          input, workOrderNo, outcome: 'ATTEMPTED', reasonCode: 'WRITE_AUTHORIZED',
          fromStatus, toStatus: isProgramWrite ? undefined : targetStatus, decision, idempotencyKey,
          detail: {
            approvalRequired: approval.required,
            approvalId: approval.approvalId,
            policyVersion: decision.policyVersion,
            ...(isProgramWrite
              ? { targetStatus: ERP_PROGRAM_DECIDED_TARGET_STATUS, target: programTarget, requestedTargetStatus }
              : {}),
          },
        });
        auditEventIds.push(intent.eventId);

        // 7) ERP 写（transport 对写请求不重试；失败不报成功）
        writeAttempted = true;
        const written = await deps.client.updateWorkOrderStatus({
          workOrderNo, fromStatus, targetStatus, reason, idempotencyKey,
          ...(isProgramWrite && programTarget ? { target: programTarget } : {}),
        });

        // 8) 复核写入结果（fail-closed）：旧后端必须变成 targetStatus；
        //    ssh-program 已由数据源完成“程序输出 ↔ Oracle 回读”的校验，这里只校验结果自洽。
        //    task-85：程序 `already_released` 是幂等成功（changed=false），不是协议违约。
        const actualToStatus = written.toStatus ?? written.workOrder.status;
        const alreadyReleased = isProgramWrite && written.alreadyReleased === true;
        if (!written.changed && !alreadyReleased) {
          throw new ErpError(ERP_ERROR_CODES.INVALID_RESPONSE, 'ERP reported success but no status change', {
            details: { workOrderNo, expected: isProgramWrite ? 'program-reported-to' : targetStatus, actual: written.workOrder.status },
          });
        }
        if (isProgramWrite) {
          if (!actualToStatus) {
            throw new ErpError(ERP_ERROR_CODES.INVALID_RESPONSE, 'ERP program reported success without a verified target status', {
              details: { workOrderNo, actual: written.workOrder.status, target: programTarget },
            });
          }
          if (actualToStatus !== written.workOrder.status) {
            throw new ErpError(ERP_ERROR_CODES.INVALID_RESPONSE, 'ERP program result is inconsistent with the Oracle read-back', {
              details: { workOrderNo, programTo: actualToStatus, readback: written.workOrder.status, target: programTarget },
            });
          }
        } else if (written.workOrder.status !== targetStatus) {
          throw new ErpError(ERP_ERROR_CODES.INVALID_RESPONSE, 'ERP reported success but the work order status is not the target status', {
            details: { workOrderNo, expected: targetStatus, actual: written.workOrder.status },
          });
        }
        observedToStatus = actualToStatus;

        // 8.1) task-84/85：程序报告成功但状态未变（程序对当前状态幂等，或 already_released）→ unchanged 包络。
        if (isProgramWrite && (actualToStatus === fromStatus || alreadyReleased)) {
          const unchanged: ErpStatusUpdateResult = {
            adapterMode: deps.adapterMode,
            fixture: written.fixture,
            workOrderNo,
            changed: false,
            fromStatus,
            toStatus: actualToStatus,
            reason,
            idempotencyKey,
            replayed: false,
            reasonCode: 'ALREADY_AT_TARGET_STATUS',
            decision: decisionView(decision),
            auditEventIds,
            writeMode,
            program: written.program ?? null,
            ...(programTarget ? { target: programTarget } : {}),
            ...(requestedTargetStatus !== null ? { requestedTargetStatus } : {}),
            ...(targetStatusNotice ? { notice: targetStatusNotice } : {}),
          };
          const record = await audit({
            input, workOrderNo, outcome: 'UNCHANGED', reasonCode: 'ALREADY_AT_TARGET_STATUS',
            fromStatus, toStatus: actualToStatus, decision, idempotencyKey,
            detail: {
              approvalId: approval.approvalId,
              program: written.program ?? null,
              // task-85：审计记录 target / 程序 code / 实际状态迁移（already_released 为 from==to）。
              target: programTarget,
              programCode: written.program?.code ?? null,
              alreadyReleased,
              statusTransition: `${fromStatus}->${actualToStatus}`,
            },
          });
          auditEventIds.push(record.eventId);
          unchanged.auditEventIds = auditEventIds;
          await idempotencyStore.succeed(storeKey, unchanged);
          return unchanged;
        }

        const result: ErpStatusUpdateResult = {
          adapterMode: deps.adapterMode,
          fixture: written.fixture,
          workOrderNo,
          changed: true,
          fromStatus,
          toStatus: actualToStatus,
          reason,
          idempotencyKey,
          replayed: false,
          reasonCode: 'STATUS_CHANGED',
          decision: decisionView(decision),
          auditEventIds,
          writeMode,
          program: written.program ?? null,
          ...(programTarget ? { target: programTarget } : {}),
          ...(requestedTargetStatus !== null ? { requestedTargetStatus } : {}),
          ...(targetStatusNotice ? { notice: targetStatusNotice } : {}),
        };
        const succeeded = await audit({
          input, workOrderNo, outcome: 'SUCCEEDED', reasonCode: 'STATUS_CHANGED',
          fromStatus, toStatus: actualToStatus, decision, idempotencyKey,
          detail: {
            approvalId: approval.approvalId,
            program: written.program ?? null,
            // task-85：审计记录 target / 程序 code / 实际状态迁移（release 1→2；issue4 2/3→4）。
            target: programTarget,
            programCode: written.program?.code ?? null,
            statusTransition: `${fromStatus}->${actualToStatus}`,
          },
        });
        auditEventIds.push(succeeded.eventId);
        result.auditEventIds = auditEventIds;
        await idempotencyStore.succeed(storeKey, result);
        return result;
      } catch (error) {
        const erpError = toErpError(error);
        // task-83：失败审计同时记录程序输出摘要（仅 ssh-program 错误带 program；已脱敏）。
        const programSummary = erpProgramSummaryOfError(erpError);
        const errorDetails = erpError.details;
        // task-84：回读不一致/无法确认时，审计记录**实际**状态（失败也不掩盖 Oracle 已改变的事实）。
        const actualStatus = typeof errorDetails.actual === 'string' && errorDetails.actual.trim()
          ? errorDetails.actual.trim()
          : observedToStatus;
        const expectedStatus = typeof errorDetails.expected === 'string' && errorDetails.expected.trim()
          ? errorDetails.expected.trim()
          : (isProgramWrite ? null : targetStatus);
        const verifyReason = erpError.code === ERP_ERROR_CODES.PROGRAM_VERIFY_FAILED
          && typeof errorDetails.reasonCode === 'string'
          ? errorDetails.reasonCode
          : null;
        // 失败状态：写已尝试 → FAILED；程序已写但回读无法确认 → VERIFY_FAILED（人工对账，不当普通失败重试）。
        const failState: 'FAILED' | 'VERIFY_FAILED' = erpError.code === ERP_ERROR_CODES.PROGRAM_VERIFY_FAILED
          ? 'VERIFY_FAILED'
          : 'FAILED';
        // 失败证据：审计 + 幂等状态（写已尝试 → FAILED/VERIFY_FAILED；未尝试 → 释放键允许修正后重试）
        try {
          const record = await audit({
            input, workOrderNo,
            outcome: isDenialCode(erpError.code) ? 'DENIED' : 'FAILED',
            reasonCode: erpError.code,
            fromStatus: observedFromStatus ?? undefined,
            toStatus: actualStatus ?? undefined,
            idempotencyKey,
            detail: {
              writeAttempted,
              errorStatus: erpError.status,
              ...(programSummary ? { program: programSummary } : {}),
              ...(isProgramWrite ? { target: programTarget, programCode: programSummary?.code ?? null } : {}),
              ...(expectedStatus ? { expected: expectedStatus } : {}),
              ...(actualStatus ? { actual: actualStatus } : {}),
              ...(verifyReason ? { verifyReason } : {}),
            },
          });
          auditEventIds.push(record.eventId);
        } catch (auditError) {
          if (writeAttempted) await idempotencyStore.fail(storeKey, erpError.code, failState);
          else await idempotencyStore.release(storeKey);
          throw toErpError(auditError, ERP_ERROR_CODES.AUDIT_UNAVAILABLE);
        }
        if (writeAttempted) await idempotencyStore.fail(storeKey, erpError.code, failState);
        else await idempotencyStore.release(storeKey);
        throw isErpError(error) ? error : erpError;
      }
    },
  };
}
