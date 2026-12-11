/**
 * EAAGP-PHASE2-P0 / P0-7（task-67）：Ontology Skill —— 工单齐套检查流程。
 *
 * 契约：docs/contracts/phase2-erp-mcp-adapter.md §10（Skill 流程与输出）。
 *
 * 流程（严格按 Ontology 语义驱动，不硬编码业务判断）：
 *   1. 读 Ontology（compiled JSON）：断言 5 对象 / 5 Action toolRef / 2 Rule / M1-A 派生属性；
 *   2. 用 Ontology 的 Action.toolRef 依次调用 MCP 工具：
 *        query_work_order → query_work_order_materials → query_inventory_availability → check_kitting；
 *   3. 不齐套 → 输出缺料清单，**不改状态**；
 *   4. 齐套 → 若 sfb04 ∈ 1/2/3 调 update_work_order_status（PDP/PEP + 审批 + 幂等 + 审计）；
 *      已是 4 → unchanged；5+ → 前置拒绝（不写）。
 *      task-84：ssh-program 由 ERP 发放程序决定目标状态（实测 1→2），Skill 不硬编码 toStatus='4'。
 *
 * 输出（验收形状 + additive 证据字段）：
 *   { workOrderNo, kitted, shortages[{materialCode,requiredQty,availableQty,shortQty}],
 *     statusChanged, fromStatus, toStatus, adapterMode, idempotencyKey, ontology, auditEventIds, toolCalls, notice? }
 *   注入 ≠ 授权：Skill 只编排工具；每次工具调用仍由 Tool Gateway/PDP/PEP 决定。
 */
import type { OntologyCompiledDocument } from '../ontology-types.js';
import type { ErpAdapter, ErpMcpToolName, ErpMcpToolResult } from './erp-adapter.js';
import {
  assertErpKittingOntology,
  ERP_KITTING_ACTION_TOOL_REFS,
  ERP_KITTING_ONTOLOGY_ASSET_ID,
  ERP_KITTING_ONTOLOGY_VERSION,
} from './erp-asset.js';
import type { ErpClient } from './erp-client.js';
import { ERP_ERROR_CODES, ErpError, ERP_ERROR_CODE_LIST } from './erp-errors.js';
import { ERP_KITTING_DERIVED_BY, type ErpKittingShortage } from './erp-kitting.js';
import { assertWorkOrderCheckable, ERP_TARGET_RELEASED_STATUS } from './erp-mapping.js';
import type { ErpActor, ErpWorkOrder } from './erp-types.js';

export interface ErpKittingSkillInput {
  workOrderNo: string;
  actor: ErpActor;
  approvalId?: string | null;
  /** 幂等键；缺省 `eaagp-kitting:<workOrderNo>:4`（同一工单重复执行天然幂等）。 */
  idempotencyKey?: string;
  reason?: string;
  requestId?: string;
}

export interface ErpKittingSkillOptions {
  adapter: ErpAdapter;
  /** 已读到的 compiled Ontology（P0-3 编译 / P0-4 节点落盘文件解析结果）。 */
  ontology: OntologyCompiledDocument;
  /** 可选：compiledDigest（来自编译报告或 Manifest Entry），用于输出可追溯证据。 */
  ontologyCompiledDigest?: string | null;
  /** 可选：注入 client（默认取 adapter.client）。 */
  client?: ErpClient;
}

export interface ErpKittingSkillResult {
  workOrderNo: string;
  kitted: boolean;
  shortages: ErpKittingShortage[];
  statusChanged: boolean;
  fromStatus: string;
  toStatus: string;
  /** additive：mock/real 事实（mock 不冒充真机） */
  adapterMode: 'mock' | 'real';
  /** additive：本次写操作的幂等键（未写为 null） */
  idempotencyKey: string | null;
  /** additive：Ontology 语义来源（只读证据） */
  ontology: {
    assetId: string;
    version: string;
    schemaVersion: string;
    compiledDigest: string | null;
    derivedBy: string;
  };
  /** additive：写操作审计事件 id */
  auditEventIds: string[];
  /** additive：本次实际调用的 MCP 工具顺序 */
  toolCalls: string[];
  /** additive：未变更原因（SHORTAGE_NO_STATUS_CHANGE / ALREADY_AT_TARGET_STATUS） */
  notice?: string;
}

const knownCodes = new Set<string>(ERP_ERROR_CODE_LIST);

/** MCP error result → ErpError（保留 code/status/retryable，供上层判断）。 */
export function erpErrorFromToolResult(result: ErpMcpToolResult): ErpError {
  const payload = (result.structuredContent?.error ?? {}) as Record<string, unknown>;
  const code = typeof payload.code === 'string' && knownCodes.has(payload.code)
    ? payload.code as (typeof ERP_ERROR_CODE_LIST)[number]
    : ERP_ERROR_CODES.UPSTREAM_ERROR;
  const message = typeof payload.message === 'string' && payload.message ? payload.message : 'ERP tool call failed';
  const details = payload.details && typeof payload.details === 'object' ? payload.details as Record<string, unknown> : {};
  return new ErpError(code, message, { details });
}

async function callToolOk(
  adapter: ErpAdapter,
  toolCalls: string[],
  name: ErpMcpToolName,
  args: Record<string, unknown>,
  context: { actor: ErpActor; approvalId?: string | null; requestId?: string },
): Promise<Record<string, unknown>> {
  toolCalls.push(name);
  const result = await adapter.callTool(name, args, context);
  if (result.isError) throw erpErrorFromToolResult(result);
  return result.structuredContent;
}

/** 从 Ontology 取 Action.toolRef（读语义驱动工具选择；不匹配即 fail-closed）。 */
function toolRefOf(ontology: OntologyCompiledDocument, actionId: string): ErpMcpToolName {
  const expected = ERP_KITTING_ACTION_TOOL_REFS[actionId];
  const action = (ontology.actions ?? []).find((item) => String(item.id ?? '') === actionId);
  const toolRef = String(action?.toolRef ?? '');
  if (!toolRef || toolRef !== expected) {
    throw new ErpError(ERP_ERROR_CODES.ONTOLOGY_MISMATCH, `ontology action ${actionId} does not bind ${expected}`, {
      details: { actionId, expected, actual: toolRef || null },
    });
  }
  return toolRef as ErpMcpToolName;
}

/**
 * 执行齐套检查 Skill。
 * 失败（工具错误/授权拒绝/审批缺失/状态非法/写入失败）抛出 `ErpError`，**不输出成功 JSON**。
 */
export async function runErpKittingSkill(
  options: ErpKittingSkillOptions,
  input: ErpKittingSkillInput,
): Promise<ErpKittingSkillResult> {
  const { adapter, ontology } = options;
  const client = options.client ?? adapter.client;

  // 0) 读 Ontology：语义必须先自证，再执行（不靠 prompt 猜测）。
  assertErpKittingOntology(ontology);
  const adapterTools = new Set(adapter.listTools().map((tool) => tool.name));
  const unbound = (ontology.toolRefs ?? []).filter((ref) => !adapterTools.has(ref));
  if (unbound.length > 0) {
    throw new ErpError(ERP_ERROR_CODES.ONTOLOGY_MISMATCH, 'ontology declares toolRefs the adapter does not expose', {
      details: { unbound },
    });
  }

  const workOrderNo = String(input.workOrderNo ?? '').trim();
  if (!workOrderNo) throw new ErpError(ERP_ERROR_CODES.INVALID_ARGUMENT, 'workOrderNo is required');
  const context = { actor: input.actor, approvalId: input.approvalId ?? null, requestId: input.requestId };
  const toolCalls: string[] = [];
  const ontologyEvidence = {
    assetId: ERP_KITTING_ONTOLOGY_ASSET_ID,
    version: String(ontology.metadata?.version ?? ERP_KITTING_ONTOLOGY_VERSION),
    schemaVersion: ontology.schemaVersion,
    compiledDigest: options.ontologyCompiledDigest ?? null,
    derivedBy: ERP_KITTING_DERIVED_BY,
  };

  // 1) 工单头（sfb_file）
  const workOrderPayload = await callToolOk(adapter, toolCalls, toolRefOf(ontology, 'query_work_order'), { workOrderNo }, context);
  const workOrder = workOrderPayload.workOrder as ErpWorkOrder | undefined;
  if (!workOrder) throw new ErpError(ERP_ERROR_CODES.INVALID_RESPONSE, 'ERP work order payload is missing');
  const fromStatus = workOrder.status;
  // P0-7 §3 step1：备料档已产生 / 数量 > 0 / 状态可检查（5+ 不判定“可开工”）。
  assertWorkOrderCheckable(workOrder);

  // 2) 备料行（sfa_file）
  const materialsPayload = await callToolOk(adapter, toolCalls, toolRefOf(ontology, 'query_work_order_materials'), { workOrderNo }, context);
  const lines = Array.isArray(materialsPayload.lines) ? materialsPayload.lines as ErpWorkOrderMaterialLike[] : [];
  if (lines.length === 0) {
    throw new ErpError(ERP_ERROR_CODES.MATERIAL_LIST_NOT_GENERATED, `work order ${workOrderNo} has no material lines`, {
      details: { workOrderNo },
    });
  }

  // 3) 可用库存（img_file；按 sfa30 指定仓库分组查询）
  const availability: Array<{ materialCode: string; availableQty: number; warehouse: string | null }> = [];
  const warehouseGroups = new Map<string | null, string[]>();
  for (const line of lines) {
    const warehouse = typeof line.warehouse === 'string' && line.warehouse.trim() ? line.warehouse.trim() : null;
    const codes = warehouseGroups.get(warehouse) ?? [];
    if (!codes.includes(line.materialCode)) codes.push(line.materialCode);
    warehouseGroups.set(warehouse, codes);
  }
  for (const [warehouse, codes] of warehouseGroups) {
    const inventoryPayload = await callToolOk(adapter, toolCalls, toolRefOf(ontology, 'query_inventory_availability'), {
      materialCodes: codes,
      ...(warehouse ? { warehouse } : {}),
    }, context);
    const items = Array.isArray(inventoryPayload.items) ? inventoryPayload.items as Array<{ materialCode: string; availableQty: number }> : [];
    for (const line of lines) {
      const lineWarehouse = typeof line.warehouse === 'string' && line.warehouse.trim() ? line.warehouse.trim() : null;
      if (lineWarehouse !== warehouse) continue;
      const item = items.find((candidate) => candidate.materialCode === line.materialCode);
      if (!item) {
        throw new ErpError(ERP_ERROR_CODES.INVALID_RESPONSE, `inventory availability is missing material ${line.materialCode}`, {
          details: { workOrderNo, materialCode: line.materialCode, warehouse },
        });
      }
      availability.push({ materialCode: line.materialCode, availableQty: item.availableQty, warehouse });
    }
  }

  // 4) 齐套判定（内部计算；Ontology Rule kitting_full / no_shortage 的运行时）
  const kittingPayload = await callToolOk(adapter, toolCalls, toolRefOf(ontology, 'check_kitting'), {
    workOrderNo,
    lines: lines.map((line) => ({
      materialCode: line.materialCode,
      requiredQty: line.requiredQty,
      ...(line.warehouse ? { warehouse: line.warehouse } : {}),
    })),
    availability,
  }, context);
  const kitted = kittingPayload.kitted === true;
  const rawShortages = Array.isArray(kittingPayload.shortages) ? kittingPayload.shortages as ErpKittingShortage[] : [];
  const shortages: ErpKittingShortage[] = rawShortages.map((shortage) => ({
    materialCode: shortage.materialCode,
    requiredQty: shortage.requiredQty,
    availableQty: shortage.availableQty,
    shortQty: shortage.shortQty,
  }));

  const base = {
    workOrderNo,
    kitted,
    shortages,
    adapterMode: adapter.mode,
    ontology: ontologyEvidence,
    toolCalls,
  } as const;

  // 5) 不齐套：只输出缺料清单，绝不改状态。
  if (!kitted) {
    return {
      ...base,
      statusChanged: false,
      fromStatus,
      toStatus: fromStatus,
      idempotencyKey: null,
      auditEventIds: [],
      notice: 'SHORTAGE_NO_STATUS_CHANGE',
    };
  }

  // 6) 齐套但已是目标状态：unchanged（不调用写工具）。
  if (fromStatus === ERP_TARGET_RELEASED_STATUS) {
    return {
      ...base,
      statusChanged: false,
      fromStatus,
      toStatus: ERP_TARGET_RELEASED_STATUS,
      idempotencyKey: null,
      auditEventIds: [],
      notice: 'ALREADY_AT_TARGET_STATUS',
    };
  }

  // 7) 齐套 → 变更状态（写工具内部：PDP/PEP + 审批 + 幂等 + 审计）
  // task-84：不再强传 targetStatus='4'——ssh-program 由 ERP 发放程序决定目标状态（实测 1→2）；
  // 旧后端（db-update/HTTP/mock）缺省仍按 '4' 处理，语义不变。
  const idempotencyKey = input.idempotencyKey ?? `eaagp-kitting:${workOrderNo}:${ERP_TARGET_RELEASED_STATUS}`;
  const updated = await callToolOk(adapter, toolCalls, toolRefOf(ontology, 'release_work_order'), {
    workOrderNo,
    reason: input.reason ?? `kitting check passed (${ERP_KITTING_ONTOLOGY_ASSET_ID})`,
    idempotencyKey,
    ...(input.approvalId ? { approvalId: input.approvalId } : {}),
  }, context);
  const changed = updated.changed === true;
  const toStatus = String(updated.toStatus ?? '');
  if (!toStatus) {
    throw new ErpError(ERP_ERROR_CODES.INVALID_RESPONSE, 'write tool reported success without a target status', {
      details: { workOrderNo, fromStatus },
    });
  }
  // task-84：toStatus 是写后端**实际**达到的状态（旧后端 '4'；ssh-program 由程序决定，实测 '2'），
  // 不再硬编码 '4'；但“报告 changed 却没离开原状态”仍是协议违约。
  if (changed && toStatus === fromStatus) {
    throw new ErpError(ERP_ERROR_CODES.INVALID_RESPONSE, 'write tool reported a change without a status transition', {
      details: { workOrderNo, fromStatus, toStatus },
    });
  }
  return {
    ...base,
    statusChanged: changed,
    fromStatus,
    toStatus,
    idempotencyKey,
    auditEventIds: Array.isArray(updated.auditEventIds) ? updated.auditEventIds.filter((id): id is string => typeof id === 'string') : [],
    ...(changed ? {} : { notice: 'ALREADY_AT_TARGET_STATUS' }),
  };
}

/** Skill 需要的最小备料行形状（与 ErpWorkOrderMaterial 一致；单独声明避免循环 import）。 */
interface ErpWorkOrderMaterialLike {
  materialCode: string;
  requiredQty: number;
  warehouse: string | null;
}
