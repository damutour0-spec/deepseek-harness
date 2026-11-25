/**
 * EAAGP-PHASE2-P0 / P0-7（task-67）：工单状态写操作（PDP/PEP + 审批 + 幂等 + 审计）。
 *
 * 契约：docs/contracts/phase2-erp-mcp-adapter.md §4.5 / §6。
 *
 * 写语义（Human 2026-11-25 Q2）：
 *   - 目标状态只允许 `sfb04='4'`（已发料/可开工）；
 *   - 前置状态 `1/2/3`；已是 `4` → `changed=false`（unchanged，不再写）；
 *   - `5+`（在制/完工/结案）→ `ERP_STATUS_TRANSITION_DENIED`，不改状态；
 *   - 每次写都必须：PDP/PEP 授权（`evaluateDecision`）+ 审批策略 + 幂等键 + 审计；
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
import { assertWorkOrderNo, type ErpClient } from './erp-client.js';
import { ERP_ERROR_CODES, ErpError, isErpError, toErpError } from './erp-errors.js';
import { assertAllowedTargetStatus, ERP_RELEASABLE_WORK_ORDER_STATUSES } from './erp-mapping.js';
import type {
  ErpActor,
  ErpActorKind,
  ErpAdapterMode,
  ErpAuditRecord,
  ErpAuditSink,
  ErpApprovalInput,
  ErpApprovalPolicy,
  ErpIdempotencyBeginResult,
  ErpIdempotencyRecord,
  ErpIdempotencyStore,
  ErpStatusUpdateResult,
  ErpWriteAuthorizationDecision,
  ErpWriteAuthorizationRequest,
  ErpWriteAuthorizer,
} from './erp-types.js';

export const ERP_DEFAULT_RELEASE_REASON = 'ERP kitting check passed; set sfb04=4 (released)';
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
  return { subjectId, tenantId, kind: actor.kind, roles };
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
  if (actor.kind === 'node') return { nodeId: actor.subjectId, tenantId: actor.tenantId, roles: actor.roles ?? [] };
  if (actor.kind === 'service') return { serviceId: actor.subjectId, serviceTenantId: actor.tenantId, roles: actor.roles ?? [] };
  if (actor.kind === 'runtime') {
    return {
      kind: 'runtime',
      userId: actor.subjectId,
      tenantIds: [actor.tenantId],
      defaultTenantId: actor.tenantId,
      roles: actor.roles ?? [],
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
  policyVersion,
  policyDigest,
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
      });
      try {
        const { decision } = await evaluateDecision(options.db, principal, {
          action,
          resource,
          requestHash,
          selectedTenantId: request.actor.tenantId,
          scope,
        });
        return {
          effect: decision.effect,
          reasonCode: decision.reasonCode,
          decisionId: decision.decisionId,
          policyVersion: decision.policyVersion,
          policyDigest: decision.policyDigest,
          obligations: { approvalRequired: decision.obligations?.approvalRequired === true },
        };
      } catch {
        return denyDecision('AUTHORIZATION_UNAVAILABLE');
      }
    },
  };
}

/** 默认授权器：一律拒绝（未接入 PDP 时写操作不可用，fail-closed）。 */
export function createDenyAllErpWriteAuthorizer(reasonCode = 'NO_WRITE_AUTHORIZER'): ErpWriteAuthorizer {
  return { authorize: async () => denyDecision(reasonCode) };
}

/* ==================== 审批策略钩子 ==================== */

export interface ErpObligationApprovalPolicyOptions {
  /** 部署级要求审批（`ERP_REQUIRE_WRITE_APPROVAL`，默认 true）。 */
  requireApproval: boolean;
  /** 审批单校验（生产接 EAAGP Approval 服务；默认只校验非空）。 */
  validateApprovalId?: (approvalId: string, input: ErpApprovalInput) => boolean | Promise<boolean>;
}

export function createObligationApprovalPolicy(options: ErpObligationApprovalPolicyOptions): ErpApprovalPolicy {
  const validate = options.validateApprovalId ?? ((approvalId: string) => approvalId.trim().length > 0);
  return {
    async evaluate(input: ErpApprovalInput) {
      const required = options.requireApproval || input.decision.obligations.approvalRequired;
      if (!required) return { required: false, approved: true, approvalId: null, reasonCode: 'APPROVAL_NOT_REQUIRED' };
      const approvalId = typeof input.approvalId === 'string' ? input.approvalId.trim() : '';
      if (!approvalId) return { required: true, approved: false, approvalId: null, reasonCode: 'APPROVAL_REQUIRED' };
      const approved = await validate(approvalId, input);
      return {
        required: true,
        approved: approved === true,
        approvalId,
        reasonCode: approved === true ? 'APPROVAL_ACCEPTED' : 'APPROVAL_INVALID',
      };
    },
  };
}

/* ==================== 幂等存储（内存实现；接口可替换为 DB/Redis） ==================== */

export interface ErpMemoryIdempotencyStore extends ErpIdempotencyStore {
  size(): number;
  get(storeKey: string): ErpIdempotencyRecord | null;
  prune(): number;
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
      return { outcome: 'FAILED', record: structuredClone(existing) };
    },
    async succeed(storeKey, result) {
      const record = records.get(storeKey);
      if (!record) return;
      records.set(storeKey, { ...record, state: 'SUCCEEDED', result: structuredClone(result), errorCode: null });
    },
    async fail(storeKey, errorCode) {
      const record = records.get(storeKey);
      if (!record) return;
      records.set(storeKey, { ...record, state: 'FAILED', result: null, errorCode });
    },
    async release(storeKey) {
      records.delete(storeKey);
    },
  };
}

/* ==================== 写服务 ==================== */

export interface ErpStatusUpdateInput {
  actor: ErpActor;
  workOrderNo: string;
  targetStatus?: string | number;
  reason?: string;
  idempotencyKey: string;
  approvalId?: string | null;
  requestId?: string;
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
  now?: () => Date;
}

const decisionView = (decision: ErpWriteAuthorizationDecision) => ({
  effect: decision.effect,
  reasonCode: decision.reasonCode,
  decisionId: decision.decisionId,
  policyVersion: decision.policyVersion,
  policyDigest: decision.policyDigest,
});

/** 拒绝类错误 → 审计 outcome DENIED；其余 FAILED。 */
const isDenialCode = (code: string): boolean =>
  code === ERP_ERROR_CODES.WRITE_DENIED
  || code === ERP_ERROR_CODES.WRITE_APPROVAL_REQUIRED
  || code === ERP_ERROR_CODES.STATUS_TRANSITION_DENIED
  || code === ERP_ERROR_CODES.AUTHORIZATION_UNAVAILABLE;

export function createErpWriteService(deps: ErpWriteServiceDeps): ErpWriteService {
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
    detail: {
      fromStatus: event.fromStatus ?? null,
      toStatus: event.toStatus ?? null,
      ...event.detail,
    },
  });

  return {
    async updateWorkOrderStatus(input: ErpStatusUpdateInput): Promise<ErpStatusUpdateResult> {
      const actor = assertErpActor(input.actor);
      const workOrderNo = assertWorkOrderNo(input.workOrderNo);
      const targetStatus = assertAllowedTargetStatus(input.targetStatus ?? '4');
      const reason = typeof input.reason === 'string' && input.reason.trim() ? input.reason.trim() : ERP_DEFAULT_RELEASE_REASON;
      const idempotencyKey = assertIdempotencyKey(input.idempotencyKey);
      const requestHash = digestContent({ workOrderNo, targetStatus, reason });

      const begin = await deps.idempotencyStore.begin({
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

      const storeKey = begin.record.storeKey;
      const auditEventIds: string[] = [];
      let writeAttempted = false;

      try {
        // 1) 当前状态（读错误不发写，幂等记录释放）
        const current = await deps.client.getWorkOrder(workOrderNo);
        const fromStatus = current.workOrder.status;

        // 2) 已是目标状态 → unchanged（不写、不再要求授权）
        if (fromStatus === targetStatus) {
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
            decision: null,
            auditEventIds,
          };
          const record = await audit({
            input, workOrderNo, outcome: 'UNCHANGED', reasonCode: 'ALREADY_AT_TARGET_STATUS',
            fromStatus, toStatus: targetStatus, idempotencyKey,
          });
          auditEventIds.push(record.eventId);
          result.auditEventIds = auditEventIds;
          await deps.idempotencyStore.succeed(storeKey, result);
          return result;
        }

        // 3) 状态前置：只允许 1/2/3 → 4
        if (!ERP_RELEASABLE_WORK_ORDER_STATUSES.includes(fromStatus)) {
          throw new ErpError(
            ERP_ERROR_CODES.STATUS_TRANSITION_DENIED,
            `work order ${workOrderNo} status ${fromStatus} cannot be changed to ${targetStatus} (allowed from ${ERP_RELEASABLE_WORK_ORDER_STATUSES.join('/')}; already ${targetStatus} is unchanged)`,
            { details: { workOrderNo, fromStatus, targetStatus } },
          );
        }

        // 4) PDP/PEP 授权（复用既有 evaluateDecision；DENY 不写）
        const decision = await deps.authorizer.authorize({
          actor,
          workOrderNo,
          fromStatus,
          targetStatus: '4',
          reason,
          idempotencyKey,
          adapterMode: deps.adapterMode,
          // task-68：写门 Decision 落库需要与工具门同一 request_id（可追溯同一调用）。
          requestId: input.requestId,
        });
        if (decision.effect !== 'PERMIT') {
          const code = decision.reasonCode === 'AUTHORIZATION_UNAVAILABLE' || decision.reasonCode === 'AUTHENTICATION_REQUIRED'
            ? ERP_ERROR_CODES.AUTHORIZATION_UNAVAILABLE
            : ERP_ERROR_CODES.WRITE_DENIED;
          throw new ErpError(code, `work order release was not authorized (${decision.reasonCode})`, {
            details: { workOrderNo, decisionId: decision.decisionId, reasonCode: decision.reasonCode },
          });
        }

        // 5) 审批策略钩子（默认要求审批；无审批单不写）
        const approval = await deps.approvalPolicy.evaluate({
          actor,
          workOrderNo,
          fromStatus,
          targetStatus: '4',
          reason,
          approvalId: typeof input.approvalId === 'string' ? input.approvalId : null,
          decision,
        });
        if (approval.required && !approval.approved) {
          throw new ErpError(ERP_ERROR_CODES.WRITE_APPROVAL_REQUIRED, `work order release requires approval (${approval.reasonCode})`, {
            details: { workOrderNo, reasonCode: approval.reasonCode, approvalId: approval.approvalId },
          });
        }

        // 6) 写入前审计（fail-closed：审计失败不调用 ERP）
        const intent = await audit({
          input, workOrderNo, outcome: 'ATTEMPTED', reasonCode: 'WRITE_AUTHORIZED',
          fromStatus, toStatus: targetStatus, decision, idempotencyKey,
          detail: { approvalRequired: approval.required, approvalId: approval.approvalId, policyVersion: decision.policyVersion },
        });
        auditEventIds.push(intent.eventId);

        // 7) ERP 写（transport 对写请求不重试；失败不报成功）
        writeAttempted = true;
        const written = await deps.client.updateWorkOrderStatus({
          workOrderNo, fromStatus, targetStatus, reason, idempotencyKey,
        });

        // 8) 复核写入结果：必须真的变成目标状态（fail-closed）
        if (!written.changed || written.workOrder.status !== targetStatus) {
          throw new ErpError(ERP_ERROR_CODES.INVALID_RESPONSE, 'ERP reported success but the work order status is not the target status', {
            details: { workOrderNo, expected: targetStatus, actual: written.workOrder.status },
          });
        }

        const result: ErpStatusUpdateResult = {
          adapterMode: deps.adapterMode,
          fixture: written.fixture,
          workOrderNo,
          changed: true,
          fromStatus,
          toStatus: written.workOrder.status,
          reason,
          idempotencyKey,
          replayed: false,
          decision: decisionView(decision),
          auditEventIds,
        };
        const succeeded = await audit({
          input, workOrderNo, outcome: 'SUCCEEDED', reasonCode: 'STATUS_CHANGED',
          fromStatus, toStatus: result.toStatus, decision, idempotencyKey,
          detail: { approvalId: approval.approvalId },
        });
        auditEventIds.push(succeeded.eventId);
        result.auditEventIds = auditEventIds;
        await deps.idempotencyStore.succeed(storeKey, result);
        return result;
      } catch (error) {
        const erpError = toErpError(error);
        // 失败证据：审计 + 幂等状态（写已尝试 → FAILED/人工介入；未尝试 → 释放键允许修正后重试）
        try {
          const record = await audit({
            input, workOrderNo,
            outcome: isDenialCode(erpError.code) ? 'DENIED' : 'FAILED',
            reasonCode: erpError.code,
            idempotencyKey,
            detail: { writeAttempted, errorStatus: erpError.status },
          });
          auditEventIds.push(record.eventId);
        } catch (auditError) {
          if (writeAttempted) await deps.idempotencyStore.fail(storeKey, erpError.code);
          else await deps.idempotencyStore.release(storeKey);
          throw toErpError(auditError, ERP_ERROR_CODES.AUDIT_UNAVAILABLE);
        }
        if (writeAttempted) await deps.idempotencyStore.fail(storeKey, erpError.code);
        else await deps.idempotencyStore.release(storeKey);
        throw isErpError(error) ? error : erpError;
      }
    },
  };
}
