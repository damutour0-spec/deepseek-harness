/**
 * EAAGP-PHASE2-P0 / task-68：ERP MCP 工具调用 PDP Decision 落库 + 工具级授权。
 *
 * 背景（task-67 遗留缺口 2）：
 *   - task-67 的写链已执行 `evaluateDecision`，但 Decision 事实只写进 ERP 审计事件，
 *     未落 `authorization_decisions`；读工具当时完全没有工具级授权（Ontology 注入≠授权）。
 *   - 本模块把 **每次工具调用的 PDP 结论**写成 `authorization_decisions` 行，
 *     并为读/写工具提供统一的工具级 PDP 授权端口（action/resource 见 §2）。
 *
 * 契约：docs/contracts/phase2-erp-mcp-adapter.md §4.7 / §6.2 / §6.8。
 *
 * 语义边界（不新增 PDP 语义）：
 *   - 授权求值复用既有 `governance/src/pdp.ts`（`buildPrincipal` + `evaluateDecision`）：
 *     显式 deny 优先、无匹配默认拒绝、策略快照参与 Decision；
 *   - PDP 异常 → DENY `AUTHORIZATION_UNAVAILABLE`（fail-closed，不写不读）；
 *   - 决策落库失败 → 调用方（MCP server）fail-closed（见 erp-mcp-server.ts）；
 *   - 本模块只写决策证据，不改变既有路由 PEP/PDP 语义。
 *
 * 幂等（与 task-42 `session-authz-decision.ts` 同一口径）：
 *   - 决策 id 内容寻址：`ad_erp_<32hex>`，覆盖 tenant/subject/action/resource/decision/reason
 *     + 幂等键（优先）或 requestId；
 *   - `ON CONFLICT (id) DO NOTHING` 复用主键唯一约束去重，不新增唯一索引；
 *   - 同一请求重放（同 requestId / 同 Idempotency-Key）得到同一 id，不重复写行。
 *
 * 两类决策行（一次写调用最多两行，request_id 相同）：
 *   1. 工具门（读+写）：action=`erp.tool.invoke`，resource=`erp-tool:<toolName>`；
 *   2. 写门（仅写）：action=`erp.update_work_order_status`，resource=`erp.work-order:<workOrderNo>`
 *      （由 `createRecordingErpWriteAuthorizer` 包裹 `createPdpErpWriteAuthorizer` 记录）。
 */
import { digestContent } from '../compiler.js';
import { buildPrincipal, evaluateDecision } from '../pdp.js';
import type { RuntimeActor } from '../runtime-identity/audit.js';
import { ERP_WRITE_ACTION, principalAuthContext } from './erp-write.js';
import { ERP_ERROR_CODES, ErpError } from './erp-errors.js';
import type {
  ErpActor,
  ErpAdapterMode,
  ErpWriteAuthorizationDecision,
  ErpWriteAuthorizationRequest,
  ErpWriteAuthorizer,
} from './erp-types.js';

/** 工具级授权 Action（工具门；写门仍用既有 `erp.update_work_order_status`）。 */
export const ERP_TOOL_ACTION = 'erp.tool.invoke';
/** 工具级资源前缀：`erp-tool:<toolName>`（Ontology ToolRef/注入不作为授权凭据）。 */
export const ERP_TOOL_DECISION_RESOURCE_PREFIX = 'erp-tool:';
/** 内容寻址决策 id 前缀（与 route-PEP `dec_*`、E-01 `ad_ses_*` 区分）。 */
export const ERP_DECISION_ID_PREFIX = 'ad_erp_';
export const ERP_DECISION_SOURCE_LABEL = 'p07.erp.mcp';

const SHA256_PREFIX_LENGTH = 'sha256:'.length;

/** `policy`/`authorization_decisions` 共用的最小 DB 形状（pg Pool/Client 均满足）。 */
export interface ErpDecisionDb {
  query: (text: string, values?: unknown[]) => Promise<{ rows: unknown[]; rowCount?: number | null }>;
}

export type ErpDecisionEffect = 'PERMIT' | 'DENY';
export type ErpToolKind = 'read' | 'write';

/** 工具门 resource：`erp-tool:<toolName>`。 */
export function erpToolResource(toolName: string): string {
  return `${ERP_TOOL_DECISION_RESOURCE_PREFIX}${toolName}`;
}

/** 写门 resource：`erp.work-order:<workOrderNo>`（与 task-67 写授权一致）。 */
export function erpWorkOrderResource(workOrderNo: string): string {
  return `erp.work-order:${workOrderNo}`;
}

export interface ErpDecisionIdentityInput {
  tenantId: string | null;
  subject: string;
  action: string;
  resource: string;
  decision: ErpDecisionEffect;
  reason: string;
  idempotencyKey?: string | null;
  requestId: string;
  /** GAPC-P0-05：带 Grant 的决策把 grant + epoch 纳入内容寻址；无 Grant 时摘要不变。 */
  grantId?: string | null;
  revocationEpoch?: number | null;
}

/** 内容寻址决策 id（同请求/同幂等键稳定；不泄漏原始幂等键）。 */
export function erpDecisionIdOf(input: ErpDecisionIdentityInput): string {
  const scope = input.idempotencyKey ? `idem:${input.idempotencyKey}` : `request:${input.requestId}`;
  const digest = digestContent({
    tenantId: input.tenantId,
    subject: input.subject,
    action: input.action,
    resource: input.resource,
    decision: input.decision,
    reason: input.reason,
    scope,
    ...(typeof input.grantId === 'string' && input.grantId.trim()
      ? { grantId: input.grantId.trim(), revocationEpoch: input.revocationEpoch ?? null }
      : {}),
  });
  return `${ERP_DECISION_ID_PREFIX}${digest.slice(SHA256_PREFIX_LENGTH, SHA256_PREFIX_LENGTH + 32)}`;
}

export interface ErpDecisionRecordInput {
  actor: ErpActor;
  toolName: string;
  toolKind: ErpToolKind;
  effect: ErpDecisionEffect;
  reasonCode: string;
  requestId: string;
  /** PDP Decision id（`dec_*`）；决策不可用时为 null。 */
  decisionId?: string | null;
  policyVersion?: string | null;
  policyDigest?: string | null;
  /** GAPC-P0-05：Decision 的策略/ Grant 引用（写入 `environment` 的可查询字段）。 */
  policyId?: string | null;
  grantId?: string | null;
  revocationEpoch?: number | null;
  grantStatus?: string | null;
  grantRevision?: number | null;
  /** 写工具幂等键；参与决策 id 内容寻址（同键重放不重复写行）。 */
  idempotencyKey?: string | null;
  workOrderNo?: string | null;
  adapterMode?: ErpAdapterMode | null;
  /** `tool` = 工具门（默认）；`write` = 写门（resource 已换成工单资源）。 */
  source?: 'tool' | 'write';
  /** 覆盖默认 action/resource（写门用）。 */
  action?: string;
  resource?: string;
  requestHash?: string | null;
  obligations?: Record<string, unknown> | null;
  /** P1-7：RIT 认证上下文的审计 actor 六字段（写进 `environment.runtimeActor`）。 */
  runtimeActor?: RuntimeActor | null;
}

export interface ErpDecisionRecordResult {
  id: string;
  /** false = 命中 `ON CONFLICT (id) DO NOTHING`（同请求重放）。 */
  inserted: boolean;
}

/** 复用 `pep.ts` / `session-authz-decision.ts` 的插入列；额外 `ON CONFLICT (id)` 请求级去重。 */
export const ERP_DECISION_INSERT = `INSERT INTO authorization_decisions
  (id, subject, resource, action, environment, policy_version, decision, reason, decided_at,
   tenant_id, subject_kind, request_id, policy_digest, request_hash, resource_digest, filter_scope, obligations)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now(),$9,$10,$11,$12,$13,$14,NULL,$15)
  ON CONFLICT (id) DO NOTHING`;

function environmentOf(input: ErpDecisionRecordInput): Record<string, unknown> {
  return {
    source: ERP_DECISION_SOURCE_LABEL,
    routeId: ERP_TOOL_ACTION,
    toolName: input.toolName,
    toolKind: input.toolKind,
    decisionSource: input.source ?? 'tool',
    adapterMode: input.adapterMode ?? null,
    workOrderNo: input.workOrderNo ?? null,
    reasonCode: input.reasonCode,
    pdpDecisionId: input.decisionId ?? null,
    requestId: input.requestId,
    // GAPC-P0-07 B 侧：Decision 目标 Session/TaskRun 证据（与 QMS/tool-invocation 的 environment 路径对齐）。
    // 只从服务端已验证的 runtimeActor 投影，不接受请求体自报；无 RIT 时为 null。
    sessionId: input.runtimeActor?.sessionId ?? null,
    taskRunId: input.runtimeActor?.taskId ?? null,
    // GAPC-P0-05：Decision 证据的可查询 Grant 路径（environment->>'grantId' / ->>'revocationEpoch'）。
    grantId: input.grantId ?? null,
    revocationEpoch: input.revocationEpoch ?? null,
    grantStatus: input.grantStatus ?? null,
    grantRevision: input.grantRevision ?? null,
    policyId: input.policyId ?? null,
    // P1-7（契约 §5）：运行侧决策必须带 actor 六字段；human 控制台/未接 RIT 时为 null。
    runtimeActor: input.runtimeActor ?? null,
  };
}

/**
 * 写入一条 ERP 工具 PDP 决策。DB 错误向上抛出（调用方必须 fail-closed）；
 * 主体缺失（无法归属的匿名拒绝）不写行。
 */
export async function recordErpDecision(
  db: ErpDecisionDb,
  input: ErpDecisionRecordInput,
): Promise<ErpDecisionRecordResult | null> {
  const subject = typeof input.actor?.subjectId === 'string' ? input.actor.subjectId.trim() : '';
  if (!subject) return null;
  const tenantId = typeof input.actor.tenantId === 'string' && input.actor.tenantId.trim()
    ? input.actor.tenantId.trim()
    : null;
  const action = input.action ?? ERP_TOOL_ACTION;
  const resource = input.resource ?? erpToolResource(input.toolName);
  const idempotencyKey = input.idempotencyKey ?? null;
  const decisionId = erpDecisionIdOf({
    tenantId,
    subject,
    action,
    resource,
    decision: input.effect,
    reason: input.reasonCode,
    idempotencyKey,
    requestId: input.requestId,
    grantId: input.grantId ?? null,
    revocationEpoch: input.revocationEpoch ?? null,
  });
  const requestHash = input.requestHash ?? digestContent({
    toolName: input.toolName,
    toolKind: input.toolKind,
    action,
    resource,
    requestId: input.requestId,
  });
  const result = await db.query(ERP_DECISION_INSERT, [
    decisionId,
    subject,
    resource,
    action,
    JSON.stringify(environmentOf(input)),
    input.policyVersion ?? null,
    input.effect,
    input.reasonCode,
    tenantId,
    input.actor.kind,
    input.requestId,
    input.policyDigest ?? null,
    requestHash,
    digestContent({ action, resource, toolName: input.toolName, workOrderNo: input.workOrderNo ?? null }),
    input.obligations ? JSON.stringify(input.obligations) : null,
  ]);
  const rowCount = typeof result.rowCount === 'number' ? result.rowCount : null;
  return { id: decisionId, inserted: rowCount === null ? true : rowCount > 0 };
}

/* ==================== 工具级 PDP 授权端口 ==================== */

export interface ErpToolAuthorizationRequest {
  actor: ErpActor;
  toolName: string;
  toolKind: ErpToolKind;
  requestId: string;
  idempotencyKey?: string | null;
  /** GAPC-P0-05：服务端派生的 Grant id（RIT 会话/Manifest）。提供时 PDP 读权威 Grant 行。 */
  grantId?: string | null;
}

/** 与写授权 Decision 同形（effect/reasonCode/decisionId/policyVersion/policyDigest/obligations）。 */
export type ErpToolAuthorizationDecision = ErpWriteAuthorizationDecision;

export interface ErpToolAuthorizer {
  authorize(request: ErpToolAuthorizationRequest): Promise<ErpToolAuthorizationDecision>;
}

export interface ErpPdpToolAuthorizerOptions {
  /** 策略库（`policy` 表 + 基线策略）；测试可传 fake db。 */
  db: ErpDecisionDb;
  action?: string;
  resource?: (toolName: string) => string;
}

const denyDecision = (reasonCode: string): ErpToolAuthorizationDecision => ({
  effect: 'DENY',
  reasonCode,
  decisionId: '',
  policyId: null,
  policyVersion: '',
  policyDigest: '',
  grantId: null,
  revocationEpoch: null,
  grantStatus: null,
  grantRevision: null,
  obligations: { approvalRequired: false },
});

/**
 * 把 ERP actor 投影为 PDP 认证上下文：复用 `erp-write.ts` 的导出实现，
 * 不在本模块复制第二份（避免写门/工具门身份投影漂移）。
 */
const principalAuthContextOf = principalAuthContext;

/**
 * 生产工具授权实现：复用既有 PDP（deny 优先/无匹配默认拒绝/策略摘要）。
 * 任何 PDP 异常 → DENY + `AUTHORIZATION_UNAVAILABLE`（fail-closed）。
 *
 * task-69：`scope` 取 actor 的租户，让 DB `policy.data_scope` 限定的 allow 行只在
 * **同一租户**命中（跨租户 → `NO_MATCHING_POLICY`）；`data_scope IS NULL/'*'` 的行
 * （含 §14.3 的部署行与 `BUILTIN_POLICY_ROWS`）行为不变。
 */
export function createPdpErpToolAuthorizer(options: ErpPdpToolAuthorizerOptions): ErpToolAuthorizer {
  const action = options.action ?? ERP_TOOL_ACTION;
  const resourceOf = options.resource ?? erpToolResource;
  return {
    async authorize(request: ErpToolAuthorizationRequest): Promise<ErpToolAuthorizationDecision> {
      const principal = buildPrincipal(principalAuthContextOf(request.actor), { requestedTenantId: request.actor.tenantId });
      const grantId = typeof request.grantId === 'string' && request.grantId.trim() ? request.grantId.trim() : null;
      if (!principal) return { ...denyDecision('AUTHENTICATION_REQUIRED'), grantId };
      const resource = resourceOf(request.toolName);
      const requestHash = digestContent({
        action,
        resource,
        toolName: request.toolName,
        toolKind: request.toolKind,
      });
      try {
        const { decision } = await evaluateDecision(options.db, principal, {
          action,
          resource,
          requestHash,
          selectedTenantId: request.actor.tenantId,
          scope: request.actor.tenantId,
          // GAPC-P0-05：工具门每次读取权威 Grant 行；撤权/过期/非 ACTIVE → 新 DENY。
          grantId,
          // item 179：RIT 会话主体岗位集合随 actor 传入；Grant 主体不匹配 → DENY_ONLY。
          ...(Array.isArray(request.actor.orgPositionIds)
            ? { subjectOrgPositionIds: request.actor.orgPositionIds }
            : {}),
        });
        return {
          effect: decision.effect,
          reasonCode: decision.reasonCode,
          decisionId: decision.decisionId,
          policyId: decision.policyId ?? null,
          policyVersion: decision.policyVersion,
          policyDigest: decision.policyDigest,
          grantId: decision.grantId ?? grantId,
          revocationEpoch: decision.revocationEpoch ?? null,
          grantStatus: decision.grantStatus ?? null,
          grantRevision: decision.grantRevision ?? null,
          obligations: { approvalRequired: decision.obligations?.approvalRequired === true },
        };
      } catch {
        return { ...denyDecision('AUTHORIZATION_UNAVAILABLE'), grantId };
      }
    },
  };
}

/** 一律拒绝（未接入 PDP 时工具调用不可用，fail-closed）。 */
export function createDenyAllErpToolAuthorizer(reasonCode = 'NO_TOOL_AUTHORIZER'): ErpToolAuthorizer {
  return { authorize: async () => denyDecision(reasonCode) };
}

/* ==================== 写门决策记录（包裹既有写授权器） ==================== */

export interface ErpRecordingWriteAuthorizerOptions {
  db: ErpDecisionDb;
  /** 未配置 DB 时抛错（fail-closed），避免"授权成功但无证据"。 */
  requireDecisionStore?: boolean;
}

/**
 * 包裹 `createPdpErpWriteAuthorizer`：保留原授权结论，同时把写门 Decision 落库。
 * 记录失败 → 抛 `ERP_AUTHORIZATION_UNAVAILABLE`，写服务按未授权处理（不写 ERP）。
 */
export function createRecordingErpWriteAuthorizer(
  inner: ErpWriteAuthorizer,
  options: ErpRecordingWriteAuthorizerOptions,
): ErpWriteAuthorizer {
  return {
    async authorize(request: ErpWriteAuthorizationRequest): Promise<ErpWriteAuthorizationDecision> {
      const decision = await inner.authorize(request);
      const requestId = typeof request.requestId === 'string' && request.requestId.trim()
        ? request.requestId.trim()
        : `erp-write:${request.workOrderNo}`;
      try {
        await recordErpDecision(options.db, {
          actor: request.actor,
          toolName: ERP_WRITE_ACTION,
          toolKind: 'write',
          source: 'write',
          effect: decision.effect,
          reasonCode: decision.reasonCode,
          decisionId: decision.decisionId || null,
          policyId: decision.policyId ?? null,
          policyVersion: decision.policyVersion || null,
          policyDigest: decision.policyDigest || null,
          grantId: decision.grantId ?? request.grantId ?? null,
          revocationEpoch: decision.revocationEpoch ?? null,
          grantStatus: decision.grantStatus ?? null,
          grantRevision: decision.grantRevision ?? null,
          requestId,
          idempotencyKey: request.idempotencyKey,
          workOrderNo: request.workOrderNo,
          adapterMode: request.adapterMode,
          action: ERP_WRITE_ACTION,
          resource: erpWorkOrderResource(request.workOrderNo),
          obligations: { approvalRequired: decision.obligations.approvalRequired === true },
          // M4-B2：写门行携带与工具门行/`erp_audit_event` 同源的服务端派生 runtimeActor 六字段
          // （`request.runtimeActor` 由写服务从已验证 RIT/SessionManifest 透传；legacy/human 为 null）。
          // 顶层 `sessionId`/`taskRunId` 由 `environmentOf` 从同一 runtimeActor 投影。
          runtimeActor: request.runtimeActor ?? null,
        });
      } catch (error) {
        throw new ErpError(
          ERP_ERROR_CODES.AUTHORIZATION_UNAVAILABLE,
          'ERP write PDP decision could not be recorded to authorization_decisions; the write was not executed',
          { details: { workOrderNo: request.workOrderNo, reasonCode: 'DECISION_STORE_UNAVAILABLE' }, cause: error },
        );
      }
      return decision;
    },
  };
}

/* ==================== MCP server 用的记录端口 ==================== */

export interface ErpDecisionRecorder {
  record(input: ErpDecisionRecordInput): Promise<ErpDecisionRecordResult | null>;
}

export function createDbErpDecisionRecorder(db: ErpDecisionDb): ErpDecisionRecorder {
  return { record: (input) => recordErpDecision(db, input) };
}
