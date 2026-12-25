/**
 * EAAGP-PHASE2-P1 / P1-2：Tool 调用 PDP 授权 + `tool_invocations` 接线。
 *
 * 依据：
 *   docs/contracts/phase2-p1-tool-model.md §4（permissionRef→PDP）/§6（检查点：工具门 + tool_invocations）
 *   docs/contracts/phase2-p1-asset-unified-contract.md §7 第 8/9 项（权限检查 + 使用记录）
 *   docs/planning/EAAGP-PHASE2-P1-1-P0差距与改动点清单-v1.0.md I-06（P0 表 0 写入方）
 *
 * 语义：
 *   - PDP 复用 `governance/src/pdp.ts`（显式 deny 优先 / 无匹配默认拒绝 / 策略摘要），不新增判定语义；
 *   - 每次 `tools/call` 都写 `authorization_decisions`（PERMIT/DENY），拒绝不省略证据；
 *   - 每次已进入执行/拒绝且能归属到 task 的调用写一行 `tool_invocations`（内容寻址 id 幂等）；
 *   - PDP/决策存储不可用 → fail-closed（`TOOL_AUTHORIZATION_UNAVAILABLE`），不触达外部系统。
 */
import { digestContent } from '../compiler.js';
import { assetError } from '../assets/identity.js';
import { buildPrincipal, evaluateDecision } from '../pdp.js';
import { assertRuntimeActorComplete, type RuntimeActor } from '../runtime-identity/audit.js';
import { TOOL_ERROR_CODES } from './tool-contract.js';

type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }> };

export type ToolDecisionEffect = 'PERMIT' | 'DENY';
export type ToolActorKind = 'human' | 'service' | 'node' | 'runtime';
export type ToolInvocationStatus = 'SUCCEEDED' | 'DENIED' | 'FAILED';

export interface ToolActor {
  subjectId: string;
  tenantId: string;
  kind: ToolActorKind;
  roles: string[];
  /**
   * P1-7 / P1-16：RIT 认证通过后的运行时绑定（node/service 才有）。RIT 禁止自带 `roles`，
   * 因此 PDP 必须能按 `runtime:<kind>:<id>` 指向策略行（与 `pdp.ts` 的 policySubjects 扩展一致）；
   * 缺省 = legacy human/无 RIT 路径，human PDP 语义零变化。
   */
  runtimeBinding?: {
    nodeId: string | null;
    resourceId: string;
    sessionId: string | null;
    manifestDigest: string | null;
    revocationEpoch: number;
  } | null;
  /** 审计/诊断用运行身份（`runtime:node:<id>`）；不参与角色匹配。 */
  runtimeIdentity?: string | null;
  /** item 179：服务端派生的调用者/会话主体岗位集合（RIT 会话 Manifest principal / auth）；用于 Grant 主体核对。 */
  orgPositionIds?: string[] | null;
}

export interface ToolDecisionEvaluation {
  effect: ToolDecisionEffect;
  reasonCode: string;
  decisionId: string;
  /** GAPC-P0-05：决定本 Decision 的 B Policy 标识（Grant 授权门 DENY 为 `pol.grant.*`）。 */
  policyId: string | null;
  policyVersion: string;
  policyDigest: string;
  /** GAPC-P0-05：权威 Grant 引用（无 Grant 上下文为 null）。 */
  grantId: string | null;
  revocationEpoch: number | null;
  grantStatus: string | null;
  grantRevision: number | null;
}

export const TOOL_DECISION_ID_PREFIX = 'ad_tool_';
export const TOOL_DECISION_SOURCE_LABEL = 'p1.tool.mcp';

export interface ToolDecisionRecordInput {
  actor: ToolActor;
  toolName: string;
  toolKind: 'read' | 'write';
  action: string;
  resource: string;
  effect: ToolDecisionEffect;
  reasonCode: string;
  requestId: string;
  toolVersionId?: string | null;
  sessionId?: string | null;
  taskRunId?: string | null;
  adapterMode?: string | null;
  pdpDecisionId?: string | null;
  policyVersion?: string | null;
  policyDigest?: string | null;
  /** GAPC-P0-05：权威 Grant 引用（写入 `environment.grantId`/`revocationEpoch` 等可查询路径）。 */
  policyId?: string | null;
  grantId?: string | null;
  revocationEpoch?: number | null;
  grantStatus?: string | null;
  grantRevision?: number | null;
  idempotencyKey?: string | null;
  requestHash?: string | null;
  /**
   * M4-B2：服务端派生的运行审计 actor 六字段（与 `runtime_audit_event` 同源），写入
   * `environment.runtimeActor`。只接受传输层从已验签 RIT / 已验证 SessionManifest 派生的值；
   * 不接受请求体/头自报，缺省时为 null（无运行身份上下文，不伪造委托或会话绑定）。
   */
  runtimeActor?: RuntimeActor | null;
}

export interface ToolDecisionRecordResult {
  id: string;
  inserted: boolean;
}

export function toolDecisionIdOf(input: {
  tenantId: string | null;
  subject: string;
  action: string;
  resource: string;
  decision: ToolDecisionEffect;
  reason: string;
  requestId: string;
  idempotencyKey?: string | null;
  grantId?: string | null;
  revocationEpoch?: number | null;
}): string {
  const scope = input.idempotencyKey ? `idem:${input.idempotencyKey}` : `request:${input.requestId}`;
  const digest = digestContent({
    tenantId: input.tenantId,
    subject: input.subject,
    action: input.action,
    resource: input.resource,
    decision: input.decision,
    reason: input.reason,
    scope,
    // GAPC-P0-05：带 Grant 的调用把 grant + epoch 纳入内容寻址（不同 epoch 的决策证据不互相覆盖）；
    // 无 Grant 的既有调用摘要逐字节不变。
    ...(typeof input.grantId === 'string' && input.grantId.trim()
      ? { grantId: input.grantId.trim(), revocationEpoch: input.revocationEpoch ?? null }
      : {}),
  });
  return `${TOOL_DECISION_ID_PREFIX}${digest.slice('sha256:'.length, 'sha256:'.length + 32)}`;
}

/**
 * 写一条工具门决策。DB 错误向上抛（调用方必须 fail-closed）；无 subject 的匿名拒绝不写行。
 */
export async function recordToolDecision(db: Db, input: ToolDecisionRecordInput): Promise<ToolDecisionRecordResult | null> {
  const subject = typeof input.actor?.subjectId === 'string' ? input.actor.subjectId.trim() : '';
  if (!subject) return null;
  const tenantId = typeof input.actor.tenantId === 'string' && input.actor.tenantId.trim() ? input.actor.tenantId.trim() : null;
  const idempotencyKey = input.idempotencyKey ?? null;
  const id = toolDecisionIdOf({
    tenantId,
    subject,
    action: input.action,
    resource: input.resource,
    decision: input.effect,
    reason: input.reasonCode,
    requestId: input.requestId,
    idempotencyKey,
    grantId: input.grantId ?? null,
    revocationEpoch: input.revocationEpoch ?? null,
  });
  const requestHash = input.requestHash ?? digestContent({
    toolName: input.toolName,
    toolKind: input.toolKind,
    action: input.action,
    resource: input.resource,
    requestId: input.requestId,
  });
  const environment = {
    source: TOOL_DECISION_SOURCE_LABEL,
    routeId: input.action,
    toolName: input.toolName,
    toolKind: input.toolKind,
    decisionSource: 'tool',
    adapterMode: input.adapterMode ?? null,
    toolVersionId: input.toolVersionId ?? null,
    sessionId: input.sessionId ?? null,
    taskRunId: input.taskRunId ?? null,
    reasonCode: input.reasonCode,
    pdpDecisionId: input.pdpDecisionId ?? null,
    requestId: input.requestId,
    // GAPC-P0-05：Decision 证据的可查询 Grant 路径（environment->>'grantId' / ->>'revocationEpoch'）。
    grantId: input.grantId ?? null,
    revocationEpoch: input.revocationEpoch ?? null,
    grantStatus: input.grantStatus ?? null,
    grantRevision: input.grantRevision ?? null,
    policyId: input.policyId ?? null,
    // M4-B2（契约 §5 / RI-09）：QMS 工具门 Decision 行补齐 `environment.runtimeActor`，
    // 与 ERP/route PEP 同形（六字段冻结：runtimeIdentity/tenantId/sessionId/taskId/grantId/delegatedBy）。
    // 只透传服务端已派生的值并复用完整性校验归一化为六字段；缺省 null（无运行身份上下文，不伪造委托）。
    runtimeActor: input.runtimeActor ? assertRuntimeActorComplete(input.runtimeActor) : null,
  };
  const result = await db.query(
    `INSERT INTO authorization_decisions
       (id, subject, resource, action, environment, policy_version, decision, reason, decided_at,
        tenant_id, subject_kind, request_id, policy_digest, request_hash, resource_digest, filter_scope, obligations)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,now(),$9,$10,$11,$12,$13,$14,NULL,$15)
     ON CONFLICT (id) DO NOTHING`,
    [
      id, subject, input.resource, input.action, JSON.stringify(environment),
      input.policyVersion ?? null, input.effect, input.reasonCode, tenantId, input.actor.kind,
      input.requestId, input.policyDigest ?? null, requestHash,
      digestContent({ action: input.action, resource: input.resource, toolName: input.toolName }),
      JSON.stringify({ approvalRequired: false }),
    ],
  );
  const rowCount = typeof result.rowCount === 'number' ? result.rowCount : null;
  return { id, inserted: rowCount === null ? true : rowCount > 0 };
}

/**
 * 工具门 PDP 求值（不落库）：action=`<ns>.tool.invoke`，resource=`<ns>-tool:<runtimeToolName>`。
 * PDP 不可用/身份不可构建 → DENY（fail-closed）。
 */
export async function evaluateToolDecision(
  db: Db,
  input: {
    actor: ToolActor;
    action: string;
    resource: string;
    requestHash: string;
    /**
     * GAPC-P0-05：服务端派生的 Grant id（来自已验证会话/Manifest/运行身份）。提供时 PDP 每次读取
     * 权威 Grant 行并把 grant_id + 当前 revocation_epoch 写入 Decision。
     */
    grantId?: string | null;
    /** item 179：服务端派生的调用者/会话主体岗位集合；提供时（含空数组）强制 Grant 主体核对。 */
    orgPositionIds?: readonly string[] | null;
  },
): Promise<ToolDecisionEvaluation> {
  const actor = input.actor;
  const grantId = typeof input.grantId === 'string' && input.grantId.trim() ? input.grantId.trim() : null;
  const principal = buildPrincipal(
    {
      ...(actor.kind === 'node' ? { nodeId: actor.subjectId, tenantId: actor.tenantId } : {}),
      ...(actor.kind === 'service' ? { serviceId: actor.subjectId, serviceTenantId: actor.tenantId } : {}),
      ...(actor.kind === 'runtime' ? { userId: actor.subjectId, kind: 'runtime', tenantIds: [actor.tenantId] } : {}),
      ...(actor.kind === 'human' ? { userId: actor.subjectId, tenantIds: [actor.tenantId] } : {}),
      ...((input.orgPositionIds ?? actor.orgPositionIds ?? undefined) !== undefined
        ? { orgPositionIds: [...(input.orgPositionIds ?? actor.orgPositionIds ?? [])] }
        : {}),
      defaultTenantId: actor.tenantId,
      roles: actor.roles,
      // P1-16：RIT 路径把 runtimeBinding/runtimeIdentity 带进 Principal（与 erp-write.ts 的
      // principalAuthContext 同口径）；human 路径不带，PDP 语义逐字不变。
      ...(actor.runtimeBinding ? { runtimeBinding: actor.runtimeBinding } : {}),
      ...(actor.runtimeIdentity ? { runtimeIdentity: actor.runtimeIdentity } : {}),
    },
    { requestedTenantId: actor.tenantId },
  );
  if (!principal) {
    return {
      effect: 'DENY', reasonCode: 'AUTHENTICATION_REQUIRED', decisionId: '', policyId: null,
      policyVersion: '', policyDigest: '',
      grantId, revocationEpoch: null, grantStatus: null, grantRevision: null,
    };
  }
  try {
    const subjectPositions = input.orgPositionIds ?? actor.orgPositionIds ?? undefined;
    const { decision } = await evaluateDecision(db, principal, {
      action: input.action,
      resource: input.resource,
      requestHash: input.requestHash,
      selectedTenantId: actor.tenantId,
      scope: actor.tenantId,
      grantId,
      ...(subjectPositions !== undefined ? { subjectOrgPositionIds: [...subjectPositions] } : {}),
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
    };
  } catch {
    return {
      effect: 'DENY', reasonCode: 'AUTHORIZATION_UNAVAILABLE', decisionId: '', policyId: null,
      policyVersion: '', policyDigest: '',
      grantId, revocationEpoch: null, grantStatus: null, grantRevision: null,
    };
  }
}

export interface ToolInvocationRecordInput {
  tenantId: string;
  taskRunId: string;
  sessionId?: string | null;
  sessionManifestId?: string | null;
  toolAssetId: string;
  toolVersionId: string;
  runtimeToolName: string;
  toolContentDigest: string;
  toolContractDigest?: string | null;
  requestId: string;
  decisionId?: string | null;
  idempotencyKey?: string | null;
  requestHash: string;
  resultStatus: ToolInvocationStatus;
  result?: unknown;
  error?: unknown;
  durationMs?: number | null;
}

export interface ToolInvocationRecordResult {
  id: string;
  inserted: boolean;
  resultDigest: string;
}

/**
 * 写一行 `tool_invocations`：tenant/session/task/tool/decision/result/digest 全部可追溯。
 * id 内容寻址 + `ON CONFLICT (id) DO NOTHING`：同一 (tenant, session, task, toolVersion, requestId) 重放不重复记账。
 */
export async function recordToolInvocation(db: Db, input: ToolInvocationRecordInput): Promise<ToolInvocationRecordResult> {
  if (!input.tenantId || !input.taskRunId || !input.toolAssetId || !input.toolVersionId) {
    throw assetError(422, TOOL_ERROR_CODES.TOOL_INVOCATION_NOT_RECORDED, 'tool invocation requires tenant/task/tool version');
  }
  const id = `tinv_${digestContent({
    tenantId: input.tenantId,
    sessionId: input.sessionId ?? null,
    taskRunId: input.taskRunId,
    toolVersionId: input.toolVersionId,
    requestId: input.requestId,
    idempotencyKey: input.idempotencyKey ?? null,
  }).slice('sha256:'.length, 'sha256:'.length + 32)}`;
  const payload = input.resultStatus === 'SUCCEEDED' ? (input.result ?? {}) : (input.error ?? {});
  const resultDigest = digestContent(payload);
  const result = await db.query(
    `INSERT INTO tool_invocations
       (id, task_run_id, tool_version_id, idempotency_key, payload_hash, authz_decision_id, approval_id, status,
        result_ref, business_receipt, duration_ms, created_at,
        tenant_id, session_id, session_manifest_id, tool_asset_id, runtime_tool_name, tool_content_digest,
        tool_contract_digest, request_id, result_status, result_digest, result_json, occurred_at)
     VALUES ($1,$2,$3,$4,$5,$6,NULL,$7,$8,NULL,$9,now(),
             $10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20::jsonb,now())
     ON CONFLICT (id) DO NOTHING`,
    [
      id, input.taskRunId, input.toolVersionId, input.idempotencyKey ?? null, input.requestHash,
      input.decisionId ?? null, input.resultStatus, `tool-result:${resultDigest}`,
      input.durationMs ?? null, input.tenantId, input.sessionId ?? null, input.sessionManifestId ?? null,
      input.toolAssetId, input.runtimeToolName, input.toolContentDigest, input.toolContractDigest ?? null,
      input.requestId, input.resultStatus, resultDigest, JSON.stringify(payload ?? {}),
    ],
  );
  const rowCount = typeof result.rowCount === 'number' ? result.rowCount : null;
  return { id, inserted: rowCount === null ? true : rowCount > 0, resultDigest };
}
