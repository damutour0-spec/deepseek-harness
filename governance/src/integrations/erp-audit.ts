/**
 * EAAGP-PHASE2-P0 / P0-7（task-67）：ERP 审计 sink（复用 P0 既有 `audit-chain.ts`）。
 *
 * 契约：docs/contracts/phase2-erp-mcp-adapter.md §6.5。
 *
 * 复用理由（不重造）：
 *   - `audit-chain.ts` 已提供只追加、哈希链、可 `verify()` 的 AuditEvent；
 *   - 本模块只做“紧凑 ERP 事件 → AuditEventInput”的映射，不改变既有链语义/事件词表；
 *   - ERP 事件写 `action=工具/流程名`、`resourceType=erp.*`，不新增全局事件名。
 *
 * fail-closed：审计写入失败 → `ERP_AUDIT_UNAVAILABLE`；写操作在调用 ERP 前必须先落审计。
 */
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
          payloadHash: digestContent({
            type: event.type,
            adapterMode: event.adapterMode,
            workOrderNo: event.workOrderNo,
            idempotencyKey: event.idempotencyKey ?? null,
            detail,
          }),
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

/** 内存审计 sink（mock/测试；生产应注入 DB/审计系统实现）。 */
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
