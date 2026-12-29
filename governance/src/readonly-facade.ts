/**
 * PR-B Phase 1（B-02 / B-09）：进程内受治理只读 Facade（供 /pad 与 /embed 只读 Widget 共用）。
 *
 * 严格安全与审计契约（B-02）：
 *   1. 纯进程内直调，绝不走 MCP HTTP 端点（/api/v1/integrations/erp|qms/mcp），绝不伪造
 *      x-eaagp-session-id / x-eaagp-task-id 请求头，绝不调用 LLM/DSH；
 *   2. 物理排除所有写工具（仅白名单 4 个 ERP 只读工具 + 1 个 QMS 只读工具；erp.update_work_order_status 不可调用）；
 *   3. Human Principal 语义：actor.kind='human'、authorization_decisions.environment.runtimeActor=null
 *      （严禁伪造 W4B-F7 六字段 runtimeActor）；
 *   4. 每次 ERP 子工具调用逐一过 createPdpErpToolAuthorizer（erp-decisions.ts:285）→
 *      createDbErpDecisionRecorder（erp-decisions.ts:407）落库 authorization_decisions →
 *      createDbErpAuditSink（erp-audit.ts:498）落库 erp_audit_event（actor_type='human'，绑定 decisionId）；
 *   5. QMS 只读调用过 evaluateDecision（action='qms.tool.invoke', resource='qms-tool:qms.search_quality_records'）→
 *      落库 authorization_decisions（subject_kind='human', runtimeActor=null）→ 写 authz_log；
 *      不写 sessionScoped runtime_audit_event；
 *   6. 任意子工具 DENY 或决策/审计存储失败均 fail-closed（503/403），绝不跳过授权；
 *   7. ERP/QMS 下游异常或超时返回 PARTIAL_DEGRADED + 区块 null + degradedReasons，绝不伪造 0 缺料或 0 返修。
 */
import type { Pool } from 'pg';
import { digestContent } from './compiler.js';
import { buildPrincipal, evaluateDecision } from './pdp.js';
import { createErpAdapter, type ErpAdapter } from './integrations/erp-adapter.js';
import {
  createDbErpAuditSink,
  createMemoryErpAuditSink,
  type ErpAuditDb,
} from './integrations/erp-audit.js';
import {
  createDbErpDecisionRecorder,
  createPdpErpToolAuthorizer,
  type ErpDecisionDb,
  type ErpDecisionRecorder,
  type ErpToolAuthorizer,
} from './integrations/erp-decisions.js';
import { createDenyAllErpWriteAuthorizer } from './integrations/erp-write.js';
import type { ErpActor, ErpAuditEventInput, ErpAuditRecord, ErpAuditSink } from './integrations/erp-types.js';
import {
  QMS_PERMISSION_REF,
  QMS_TOOL_NAME,
  createQmsAdapterFromEnv,
  type QmsQualityRecordAdapter,
  type QmsSearchResult,
} from './integrations/qms-tool-adapter.js';

export type ReadOnlyErpToolName =
  | 'erp.query_work_order'
  | 'erp.query_work_order_materials'
  | 'erp.query_inventory_availability'
  | 'eaagp.check_kitting';

export type ReadOnlyToolName = ReadOnlyErpToolName | 'qms.search_quality_records';

export const READ_ONLY_ERP_TOOLS: readonly ReadOnlyErpToolName[] = Object.freeze([
  'erp.query_work_order',
  'erp.query_work_order_materials',
  'erp.query_inventory_availability',
  'eaagp.check_kitting',
]);

export interface ToolDecisionTrace {
  source: 'erp' | 'qms';
  toolName: ReadOnlyToolName;
  decisionId: string;
  effect: 'PERMIT' | 'DENY';
  auditEventId: string | null;
}

export interface KittingSummaryDto {
  workOrderNo: string;
  productCode: string;
  workOrderStatus: string;
  line: string | null;
  qty: number;
  materialListGenerated: boolean;
  kitted: boolean;
  totals: { requiredQty: number; availableQty: number; shortQty: number };
  shortages: Array<{ materialCode: string; requiredQty: number; availableQty: number; shortQty: number }>;
}

export interface ReworkSummaryDto {
  productNo: string;
  batch: string | null;
  total: number;
  records: Array<{
    recordId: string;
    defectType: string | null;
    description: string;
    batch: string | null;
    inspectionResult: string | null;
    eightDFormNo: string | null;
    redressFormNo: string | null;
    badAmount: number | null;
    createdAt: string | null;
  }>;
}

export interface DegradedReasonDto {
  source: 'erp' | 'qms';
  code: string;
  safeMessage: string;
}

export interface FacadeExecutionResult {
  status: 'OK' | 'PARTIAL_DEGRADED' | 'NOT_FOUND';
  degradedReasons: DegradedReasonDto[];
  sources: {
    erp: { adapterMode: 'mock' | 'real' | 'unavailable'; fixture: string | null };
    qms: { adapterMode: 'mock' | 'mysql' | 'unavailable' };
  };
  kitting: KittingSummaryDto | null;
  rework: ReworkSummaryDto | null;
  toolDecisions: ToolDecisionTrace[];
}

export class ReadOnlyFacadeError extends Error {
  readonly status: number;
  readonly code: string;
  readonly toolDecisions: ToolDecisionTrace[];

  constructor(status: number, code: string, message: string, toolDecisions: ToolDecisionTrace[] = []) {
    super(message);
    this.name = 'ReadOnlyFacadeError';
    this.status = status;
    this.code = code;
    this.toolDecisions = toolDecisions;
  }
}

export interface ReadOnlyFacadeDeps {
  db: Pool | ErpDecisionDb;
  erpAdapter?: ErpAdapter;
  erpAuthorizer?: ErpToolAuthorizer;
  erpDecisions?: ErpDecisionRecorder;
  erpAuditSink?: ErpAuditSink;
  qmsAdapter?: QmsQualityRecordAdapter;
  env?: NodeJS.ProcessEnv;
}

export interface HumanFacadePrincipal {
  userId: string;
  tenantId: string;
  roles: string[];
}

export interface StationQueryFacadeInput {
  queryKind: 'kitting_check' | 'rework_history' | 'work_order_kitting_rework';
  principal: HumanFacadePrincipal;
  requestId: string;
  stationId: string | null;
  workOrderNo?: string;
  productNo?: string;
  batch?: string;
  limit?: number;
}

/**
 * PR-A Phase 2 解耦端口（Phase 1 仅 builtin 进程内只读 Facade，不依赖 PR-A 未合并代码）。
 */
export interface DeterministicStationDagPort {
  readonly engine: 'builtin-readonly-orchestrator' | 'pr-a-dag-runner';
  execute(input: StationQueryFacadeInput): Promise<FacadeExecutionResult>;
}

const QMS_DECISION_INSERT = `INSERT INTO authorization_decisions
  (id, subject, resource, action, environment, policy_version, decision, reason, decided_at,
   tenant_id, subject_kind, request_id, policy_digest, request_hash, resource_digest, filter_scope, obligations)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now(),$9,$10,$11,$12,$13,$14,NULL,$15)
  ON CONFLICT (id) DO NOTHING`;

function safeQmsErrorCode(error: unknown): { code: string; safeMessage: string } {
  const err = error as { code?: string; name?: string } | null;
  const rawCode = typeof err?.code === 'string' ? err.code : '';
  if (rawCode === 'QMS_DB_QUERY_TIMEOUT' || err?.name === 'TimeoutError' || rawCode === 'ETIMEDOUT') {
    return { code: 'QMS_DB_QUERY_TIMEOUT', safeMessage: 'QMS 质量查询超时，返修数据暂不可用（非 0 条）' };
  }
  if (rawCode.startsWith('QMS_')) {
    return { code: rawCode, safeMessage: 'QMS 只读查询暂不可用，请稍后重试' };
  }
  return { code: 'QMS_UNAVAILABLE', safeMessage: 'QMS 服务暂不可用，返修数据未返回' };
}

function safeErpErrorCode(code: string | undefined): { code: string; safeMessage: string } {
  if (code === 'ERP_TIMEOUT') {
    return { code: 'ERP_TIMEOUT', safeMessage: 'ERP 查询超时，齐套数据暂不可用' };
  }
  if (code === 'ERP_WORK_ORDER_NOT_FOUND') {
    return { code: 'ERP_WORK_ORDER_NOT_FOUND', safeMessage: '未查询到对应工单' };
  }
  return { code: code || 'ERP_UNAVAILABLE', safeMessage: 'ERP 只读查询暂不可用，请稍后重试' };
}

export function createBuiltinReadOnlyFacade(deps: ReadOnlyFacadeDeps): DeterministicStationDagPort {
  const env = deps.env ?? process.env;
  const db = deps.db;
  const erpAuthorizer = deps.erpAuthorizer ?? createPdpErpToolAuthorizer({ db });
  const erpDecisions = deps.erpDecisions ?? createDbErpDecisionRecorder(db);

  let lastErpAuditEventId: string | null = null;
  const baseAuditSink: ErpAuditSink = deps.erpAuditSink
    ?? (typeof (db as { connect?: unknown }).connect === 'function'
      ? createDbErpAuditSink(db as ErpAuditDb)
      : createMemoryErpAuditSink());

  const observingAuditSink: ErpAuditSink = {
    async append(event: ErpAuditEventInput): Promise<ErpAuditRecord> {
      const record = await baseAuditSink.append(event);
      lastErpAuditEventId = record.eventId;
      return record;
    },
  };

  let cachedErpAdapter: ErpAdapter | null = deps.erpAdapter ?? null;
  let cachedQmsAdapter: QmsQualityRecordAdapter | null = deps.qmsAdapter ?? null;

  const isProduction = env.DEPLOYMENT_ENV === 'production' || env.NODE_ENV === 'production';

  function getErpAdapter(): ErpAdapter {
    if (!cachedErpAdapter) {
      try {
        cachedErpAdapter = createErpAdapter({
          env,
          nodeEnv: isProduction ? 'production' : env.NODE_ENV,
          authorizer: createDenyAllErpWriteAuthorizer('READ_ONLY_FACADE_WRITE_FORBIDDEN'),
          auditSink: observingAuditSink,
        });
      } catch (error) {
        const code = (error as { code?: string } | null)?.code ?? 'ERP_ADAPTER_CONFIG_INVALID';
        throw new ReadOnlyFacadeError(503, code, error instanceof Error ? error.message : 'ERP adapter unavailable');
      }
    }
    return cachedErpAdapter;
  }

  function getQmsAdapter(): QmsQualityRecordAdapter {
    if (!cachedQmsAdapter) {
      const adapter = createQmsAdapterFromEnv(env);
      // Obs #8：生产/试点环境下严禁 QMS 静默使用 mock fixture（fail-closed）
      if (isProduction && adapter.mode === 'mock') {
        throw new ReadOnlyFacadeError(
          503,
          'QMS_MOCK_FORBIDDEN_IN_PRODUCTION',
          'QMS mock adapter is forbidden in production/pilot environments; configure QMS_DB_MODE=mysql',
        );
      }
      cachedQmsAdapter = adapter;
    }
    return cachedQmsAdapter;
  }

  async function invokeGovernedErpReadTool(
    toolName: ReadOnlyErpToolName,
    args: Record<string, unknown>,
    actor: ErpActor,
    requestId: string,
    workOrderNo: string | null,
    toolDecisions: ToolDecisionTrace[],
  ): Promise<{ ok: boolean; structuredContent: Record<string, unknown>; adapterMode: 'mock' | 'real'; fixture: string | null }> {
    if (!READ_ONLY_ERP_TOOLS.includes(toolName)) {
      throw new ReadOnlyFacadeError(403, 'READ_ONLY_TOOL_REQUIRED', `tool ${toolName} is forbidden in read-only facade`, toolDecisions);
    }
    const adapter = getErpAdapter();

    // 1) 独立工具级 PDP 授权（erp-decisions.ts:285）
    const decision = await erpAuthorizer.authorize({
      actor,
      toolName,
      toolKind: 'read',
      requestId,
      grantId: null,
    });

    // 2) 决策强制落库 authorization_decisions（runtimeActor=null, subject_kind='human'；失败 503 fail-closed）
    try {
      await erpDecisions.record({
        actor,
        toolName,
        toolKind: 'read',
        effect: decision.effect,
        reasonCode: decision.reasonCode,
        requestId,
        decisionId: decision.decisionId || null,
        policyId: decision.policyId ?? null,
        policyVersion: decision.policyVersion || null,
        policyDigest: decision.policyDigest || null,
        workOrderNo,
        adapterMode: adapter.mode,
        source: 'tool',
        runtimeActor: null,
      });
    } catch {
      throw new ReadOnlyFacadeError(
        503,
        'AUTHORIZATION_UNAVAILABLE',
        `authorization decision persistence failed for ${toolName}`,
        toolDecisions,
      );
    }

    if (decision.effect !== 'PERMIT') {
      // 拒绝路径亦写 erp_audit_event 留痕（best-effort；拒绝本身 fail-closed）
      let deniedAuditId: string | null = null;
      try {
        const rec = await observingAuditSink.append({
          type: toolName,
          actor,
          adapterMode: adapter.mode,
          workOrderNo: workOrderNo ?? '(none)',
          outcome: 'DENIED',
          reasonCode: decision.reasonCode,
          requestId,
          decisionId: decision.decisionId || undefined,
          policyVersion: decision.policyVersion || undefined,
          policyDigest: decision.policyDigest || undefined,
          runtimeActor: null,
          detail: { surface: 'readonly-facade' },
        });
        deniedAuditId = rec.eventId;
      } catch {
        // ignore audit failure on DENY response
      }
      toolDecisions.push({
        source: 'erp',
        toolName,
        decisionId: decision.decisionId || '',
        effect: 'DENY',
        auditEventId: deniedAuditId,
      });
      const status = decision.reasonCode === 'AUTHORIZATION_UNAVAILABLE' ? 503 : 403;
      throw new ReadOnlyFacadeError(
        status,
        status === 503 ? 'AUTHORIZATION_UNAVAILABLE' : 'ERP_TOOL_DENIED',
        `ERP read tool ${toolName} denied (${decision.reasonCode})`,
        toolDecisions,
      );
    }

    // 3) 进程内直调 Adapter 只读工具（erp-adapter.ts 会自动 append erp_audit_event，带 decisionId 与 actor.kind='human'）
    lastErpAuditEventId = null;
    const result = await adapter.callTool(toolName, args, {
      actor,
      requestId,
      decisionId: decision.decisionId || undefined,
      policyVersion: decision.policyVersion || undefined,
      policyDigest: decision.policyDigest || undefined,
      runtimeActor: null,
    });
    const meta = (result.structuredContent?._meta ?? {}) as { adapterMode?: 'mock' | 'real'; fixture?: string | null };
    const auditEventId = lastErpAuditEventId;
    toolDecisions.push({
      source: 'erp',
      toolName,
      decisionId: decision.decisionId || '',
      effect: 'PERMIT',
      auditEventId,
    });
    return {
      ok: !result.isError,
      structuredContent: result.structuredContent,
      adapterMode: meta.adapterMode ?? adapter.mode,
      fixture: typeof meta.fixture === 'string' ? meta.fixture : null,
    };
  }

  async function invokeGovernedQmsRead(
    input: { productNo: string; batch?: string; limit?: number },
    actor: ErpActor,
    requestId: string,
    stationId: string | null,
    toolDecisions: ToolDecisionTrace[],
  ): Promise<{ ok: true; data: QmsSearchResult; adapterMode: 'mock' | 'mysql' } | { ok: false; code: string; safeMessage: string; adapterMode: 'mock' | 'mysql' | 'unavailable' }> {
    const principal = buildPrincipal(
      {
        userId: actor.subjectId,
        tenantIds: [actor.tenantId],
        defaultTenantId: actor.tenantId,
        roles: actor.roles ?? [],
        authnMethod: 'sso',
      },
      { requestedTenantId: actor.tenantId },
    );
    if (!principal) {
      throw new ReadOnlyFacadeError(401, 'AUTHENTICATION_REQUIRED', 'human principal is required', toolDecisions);
    }

    const resource = `qms-tool:${QMS_TOOL_NAME}`;
    const requestHash = digestContent({
      action: QMS_PERMISSION_REF,
      resource,
      productNo: input.productNo,
      batch: input.batch ?? null,
      requestId,
    });

    let evaluated;
    try {
      evaluated = await evaluateDecision(db, principal, {
        action: QMS_PERMISSION_REF,
        resource,
        requestHash,
        selectedTenantId: actor.tenantId,
        scope: actor.tenantId,
        grantId: null,
      });
    } catch {
      throw new ReadOnlyFacadeError(503, 'AUTHORIZATION_UNAVAILABLE', 'QMS PDP evaluation unavailable', toolDecisions);
    }

    const decision = evaluated.decision;
    const qmsDecisionRowId = `ad_qms_${digestContent({
      tenantId: actor.tenantId,
      subject: actor.subjectId,
      action: QMS_PERMISSION_REF,
      resource,
      decision: decision.effect,
      reason: decision.reasonCode,
      requestId,
    }).slice('sha256:'.length, 'sha256:'.length + 32)}`;

    // 落库 authorization_decisions（subject_kind='human', environment.runtimeActor=null）
    try {
      await db.query(QMS_DECISION_INSERT, [
        qmsDecisionRowId,
        actor.subjectId,
        resource,
        QMS_PERMISSION_REF,
        JSON.stringify({
          source: 'prb.readonly.facade',
          toolName: QMS_TOOL_NAME,
          pdpDecisionId: decision.decisionId,
          requestId,
          stationId,
          runtimeActor: null,
        }),
        decision.policyVersion,
        decision.effect,
        decision.reasonCode,
        actor.tenantId,
        'human',
        requestId,
        decision.policyDigest,
        requestHash,
        digestContent({ action: QMS_PERMISSION_REF, resource, productNo: input.productNo }),
        JSON.stringify(decision.obligations),
      ]);
    } catch {
      throw new ReadOnlyFacadeError(503, 'AUTHORIZATION_UNAVAILABLE', 'QMS decision audit persistence unavailable', toolDecisions);
    }

    // 写 authz_log（不写 sessionScoped runtime_audit_event，不伪造六字段 runtimeActor）
    let authzAuditEventId: string | null = null;
    try {
      const logRes = await db.query(
        'INSERT INTO authz_log (user_id, resource, action, data_scope, allowed) VALUES ($1,$2,$3,$4,$5) RETURNING id',
        [
          actor.subjectId,
          resource,
          QMS_PERMISSION_REF,
          JSON.stringify({
            requestId,
            decisionId: decision.decisionId,
            stationId,
            productNo: input.productNo,
            runtimeActor: null,
            reason: decision.reasonCode,
          }),
          decision.effect === 'PERMIT',
        ],
      );
      const insertedId = (logRes.rows?.[0] as { id?: string | number } | undefined)?.id;
      authzAuditEventId = insertedId !== undefined && insertedId !== null ? `authz_log:${insertedId}` : `authz_log:${requestId}`;
    } catch {
      if (decision.effect === 'PERMIT') {
        throw new ReadOnlyFacadeError(503, 'AUTHORIZATION_UNAVAILABLE', 'QMS authz_log persistence unavailable', toolDecisions);
      }
    }

    toolDecisions.push({
      source: 'qms',
      toolName: QMS_TOOL_NAME,
      decisionId: decision.decisionId,
      effect: decision.effect,
      auditEventId: authzAuditEventId,
    });

    if (decision.effect !== 'PERMIT') {
      throw new ReadOnlyFacadeError(403, 'QMS_TOOL_DENIED', `QMS read tool denied (${decision.reasonCode})`, toolDecisions);
    }

    let adapter: QmsQualityRecordAdapter;
    try {
      adapter = getQmsAdapter();
    } catch (error) {
      if (error instanceof ReadOnlyFacadeError) throw error;
      const safe = safeQmsErrorCode(error);
      return { ok: false, code: safe.code, safeMessage: safe.safeMessage, adapterMode: 'unavailable' };
    }

    const adapterMode: 'mock' | 'mysql' = adapter.mode === 'mysql' ? 'mysql' : 'mock';
    try {
      const data = await adapter.searchRecords({
        productNo: input.productNo,
        ...(input.batch ? { batch: input.batch } : {}),
        limit: input.limit ?? 20,
      });
      return { ok: true, data, adapterMode };
    } catch (error) {
      const safe = safeQmsErrorCode(error);
      return { ok: false, code: safe.code, safeMessage: safe.safeMessage, adapterMode };
    }
  }

  return {
    engine: 'builtin-readonly-orchestrator',
    async execute(input: StationQueryFacadeInput): Promise<FacadeExecutionResult> {
      const actor: ErpActor = {
        subjectId: input.principal.userId,
        kind: 'human',
        tenantId: input.principal.tenantId,
        roles: input.principal.roles,
      };
      const toolDecisions: ToolDecisionTrace[] = [];
      const degradedReasons: DegradedReasonDto[] = [];
      const sources: FacadeExecutionResult['sources'] = {
        erp: { adapterMode: 'unavailable', fixture: null },
        qms: { adapterMode: 'unavailable' },
      };

      let kitting: KittingSummaryDto | null = null;
      let rework: ReworkSummaryDto | null = null;
      let resolvedProductNo = input.productNo?.trim() || '';
      let workOrderNotFound = false;

      if (input.queryKind === 'kitting_check' || input.queryKind === 'work_order_kitting_rework') {
        const workOrderNo = input.workOrderNo?.trim() ?? '';
        if (!workOrderNo) {
          throw new ReadOnlyFacadeError(400, 'PAD_INPUT_INVALID', 'workOrderNo is required for kitting query', toolDecisions);
        }

        // 工具 1：erp.query_work_order
        const woRes = await invokeGovernedErpReadTool(
          'erp.query_work_order',
          { workOrderNo },
          actor,
          input.requestId,
          workOrderNo,
          toolDecisions,
        );
        sources.erp = { adapterMode: woRes.adapterMode, fixture: woRes.fixture };

        if (!woRes.ok) {
          const errCode = (woRes.structuredContent?.error as { code?: string } | undefined)?.code;
          if (errCode === 'ERP_WORK_ORDER_NOT_FOUND') {
            workOrderNotFound = true;
          } else {
            const safe = safeErpErrorCode(errCode);
            degradedReasons.push({ source: 'erp', code: safe.code, safeMessage: safe.safeMessage });
          }
        } else {
          const wo = woRes.structuredContent.workOrder as {
            workOrderNo: string;
            productCode: string;
            status: string;
            line: string | null;
            qty: number;
            materialListGenerated: boolean;
          };
          if (!resolvedProductNo && wo?.productCode) {
            resolvedProductNo = wo.productCode;
          }

          // 工具 2：erp.query_work_order_materials
          const matRes = await invokeGovernedErpReadTool(
            'erp.query_work_order_materials',
            { workOrderNo },
            actor,
            input.requestId,
            workOrderNo,
            toolDecisions,
          );
          if (!matRes.ok) {
            const errCode = (matRes.structuredContent?.error as { code?: string } | undefined)?.code;
            const safe = safeErpErrorCode(errCode);
            degradedReasons.push({ source: 'erp', code: safe.code, safeMessage: safe.safeMessage });
          } else {
            const lines = (matRes.structuredContent.lines ?? []) as Array<{
              materialCode: string;
              requiredQty: number;
              warehouse?: string | null;
            }>;
            const materialCodes = [...new Set(lines.map((l) => l.materialCode).filter(Boolean))];
            if (materialCodes.length === 0) {
              kitting = {
                workOrderNo: wo.workOrderNo,
                productCode: wo.productCode,
                workOrderStatus: wo.status,
                line: wo.line ?? null,
                qty: wo.qty,
                materialListGenerated: Boolean(wo.materialListGenerated),
                kitted: false,
                totals: { requiredQty: 0, availableQty: 0, shortQty: 0 },
                shortages: [],
              };
            } else {
              // 工具 3：erp.query_inventory_availability
              const invRes = await invokeGovernedErpReadTool(
                'erp.query_inventory_availability',
                { materialCodes },
                actor,
                input.requestId,
                workOrderNo,
                toolDecisions,
              );
              if (!invRes.ok) {
                const errCode = (invRes.structuredContent?.error as { code?: string } | undefined)?.code;
                const safe = safeErpErrorCode(errCode);
                degradedReasons.push({ source: 'erp', code: safe.code, safeMessage: safe.safeMessage });
              } else {
                const availability = (invRes.structuredContent.items ?? []) as Array<{
                  materialCode: string;
                  availableQty: number;
                  warehouse?: string | null;
                }>;
                // 工具 4：eaagp.check_kitting
                const kitRes = await invokeGovernedErpReadTool(
                  'eaagp.check_kitting',
                  {
                    workOrderNo,
                    lines: lines.map((l) => ({
                      materialCode: l.materialCode,
                      requiredQty: l.requiredQty,
                      ...(l.warehouse ? { warehouse: l.warehouse } : {}),
                    })),
                    availability: availability.map((a) => ({
                      materialCode: a.materialCode,
                      availableQty: a.availableQty,
                      ...(a.warehouse ? { warehouse: a.warehouse } : {}),
                    })),
                  },
                  actor,
                  input.requestId,
                  workOrderNo,
                  toolDecisions,
                );
                if (!kitRes.ok) {
                  const errCode = (kitRes.structuredContent?.error as { code?: string } | undefined)?.code;
                  const safe = safeErpErrorCode(errCode);
                  degradedReasons.push({ source: 'erp', code: safe.code, safeMessage: safe.safeMessage });
                } else {
                  const kitData = kitRes.structuredContent as {
                    kitted?: boolean;
                    totals?: { requiredQty: number; availableQty: number; shortQty: number };
                    shortages?: Array<{ materialCode: string; requiredQty: number; availableQty: number; shortQty: number }>;
                  };
                  kitting = {
                    workOrderNo: wo.workOrderNo,
                    productCode: wo.productCode,
                    workOrderStatus: wo.status,
                    line: wo.line ?? null,
                    qty: wo.qty,
                    materialListGenerated: Boolean(wo.materialListGenerated),
                    kitted: Boolean(kitData.kitted),
                    totals: kitData.totals ?? { requiredQty: 0, availableQty: 0, shortQty: 0 },
                    shortages: kitData.shortages ?? [],
                  };
                }
              }
            }
          }
        }
      }

      if (
        input.queryKind === 'rework_history'
        || (input.queryKind === 'work_order_kitting_rework' && resolvedProductNo && !workOrderNotFound)
      ) {
        if (!resolvedProductNo) {
          throw new ReadOnlyFacadeError(400, 'PAD_INPUT_INVALID', 'productNo is required for rework query', toolDecisions);
        }
        const qmsRes = await invokeGovernedQmsRead(
          { productNo: resolvedProductNo, batch: input.batch, limit: input.limit },
          actor,
          input.requestId,
          input.stationId,
          toolDecisions,
        );
        sources.qms = { adapterMode: qmsRes.adapterMode };
        if (!qmsRes.ok) {
          rework = null;
          degradedReasons.push({ source: 'qms', code: qmsRes.code, safeMessage: qmsRes.safeMessage });
        } else {
          rework = {
            productNo: resolvedProductNo,
            batch: input.batch ?? null,
            total: qmsRes.data.total,
            records: qmsRes.data.items.map((item) => ({
              recordId: item.recordId,
              defectType: item.defectType,
              description: item.description,
              batch: item.batch,
              inspectionResult: item.inspectionResult,
              eightDFormNo: item.eightDFormNo,
              redressFormNo: item.redressFormNo,
              badAmount: item.badAmount,
              createdAt: item.createdAt,
            })),
          };
        }
      }

      if (workOrderNotFound && !rework && degradedReasons.length === 0) {
        return {
          status: 'NOT_FOUND',
          degradedReasons,
          sources,
          kitting: null,
          rework: null,
          toolDecisions,
        };
      }

      const status = degradedReasons.length > 0 ? 'PARTIAL_DEGRADED' : 'OK';
      return {
        status,
        degradedReasons,
        sources,
        kitting,
        rework,
        toolDecisions,
      };
    },
  };
}
