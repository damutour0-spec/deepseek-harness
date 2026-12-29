/**
 * PR-B Phase 1（B-05 / OQ-07 = B）：SEC v2 精确 6 类审批 Outbox 事件白名单投影。
 *
 * 核实自 governance/src/sec-approvals.ts（无 approval.approved.v1 / approval.rejected.v1）：
 *   1. approval.created.v1     -> APPROVAL_PENDING
 *   2. approval.decided.v1     -> APPROVAL_DECIDED
 *   3. approval.expired.v1     -> APPROVAL_EXPIRED
 *   4. approval.invalidated.v1 -> APPROVAL_STALE
 *   5. approval.withdrawn.v1   -> APPROVAL_REVOKED
 *   6. approval.consumed.v1    -> 明确不订阅（内部执行消费，不推送 IM）
 *
 * 零涉密红线：严禁读取或透传 subjectRef / requester / payloadHash / approver / actor /
 * onBehalfOf / reason / approvals.payload；仅使用固定模板渲染标题与进度标签。
 */
import { randomUUID } from 'node:crypto';
import type { OutboxEventRow } from '../outbox-delivery.js';
import { APPROVAL_KIND } from '../sec-approval-kinds.js';
import {
  IM_NOTIFICATION_SCHEMA_VERSION,
  type ImNotificationCategory,
  type ImSafeNotificationPayload,
} from './types.js';
import { assertImPayloadSafe } from './safety.js';

export const SEC_V2_APPROVAL_OUTBOX_EVENTS = Object.freeze([
  'approval.created.v1',
  'approval.decided.v1',
  'approval.expired.v1',
  'approval.invalidated.v1',
  'approval.withdrawn.v1',
  'approval.consumed.v1',
] as const);

/** IM 消费者精确订阅的 5 类事件（物理排除 approval.consumed.v1）。 */
export const IM_SUBSCRIBED_OUTBOX_EVENTS: readonly string[] = Object.freeze([
  'approval.created.v1',
  'approval.decided.v1',
  'approval.expired.v1',
  'approval.invalidated.v1',
  'approval.withdrawn.v1',
]);

const KNOWN_KINDS = new Set<string>(APPROVAL_KIND);

const SAFE_KIND_LABEL: Readonly<Record<string, string>> = Object.freeze({
  'market-listing-review': 'Listing 发布复核',
  'market-agent-grant': 'UsageGrant 授权审批',
  'market-automation-subscribe': '自动化订阅审批',
  'market-grant-bulk-revoke': '批量吊销审批',
  'market-install': '能力安装审批',
  'package-release-approve': '岗位包发布审批',
});

function sanitizeTenantLabel(rawLabel: string | undefined, tenantId: string): string {
  const cleaned = String(rawLabel || tenantId || 'tenant')
    .replace(/[\u0000-\u001f\u007f\\]/g, '')
    .trim();
  return (cleaned || 'tenant').slice(0, 40);
}

function safeApprovalKind(rawKind: unknown): string {
  const kind = typeof rawKind === 'string' ? rawKind.trim() : '';
  return KNOWN_KINDS.has(kind) ? kind : 'sec-approval';
}

function categoryAndTitleForEvent(
  eventType: string,
  approvalKind: string,
  payload: Record<string, unknown>,
): { category: ImNotificationCategory; safeTitle: string; progressLabel: string } | null {
  const kindLabel = SAFE_KIND_LABEL[approvalKind] ?? '受治理审批单';
  switch (eventType) {
    case 'approval.created.v1': {
      const required = Number(payload.requiredApproverCount) >= 1 ? Math.floor(Number(payload.requiredApproverCount)) : 2;
      return {
        category: 'APPROVAL_PENDING',
        safeTitle: `待审批：${kindLabel}`,
        progressLabel: `0/${required}`,
      };
    }
    case 'approval.decided.v1': {
      const received = Math.max(0, Math.floor(Number(payload.approvalsReceived ?? 0) || 0));
      const required = Math.max(1, Math.floor(Number(payload.requiredApproverCount ?? 2) || 2));
      const status = typeof payload.status === 'string' ? payload.status.toUpperCase() : '';
      const pendingSecond = status === 'PENDING' && received < required;
      return {
        category: 'APPROVAL_DECIDED',
        safeTitle: pendingSecond
          ? `审批进度更新（待第二位审批人）：${kindLabel}`
          : `审批已结束（${status === 'REJECTED' ? '已拒绝' : '已通过'}）：${kindLabel}`,
        progressLabel: `${received}/${required}`,
      };
    }
    case 'approval.expired.v1':
      return {
        category: 'APPROVAL_EXPIRED',
        safeTitle: `审批已过期：${kindLabel}`,
        progressLabel: 'EXPIRED',
      };
    case 'approval.invalidated.v1':
      return {
        category: 'APPROVAL_STALE',
        safeTitle: `审批已失效：${kindLabel}`,
        progressLabel: 'STALE',
      };
    case 'approval.withdrawn.v1':
      return {
        category: 'APPROVAL_REVOKED',
        safeTitle: `审批已撤回：${kindLabel}`,
        progressLabel: 'REVOKED',
      };
    case 'approval.consumed.v1':
    default:
      return null;
  }
}

export interface ProjectImPayloadInput {
  event: Pick<OutboxEventRow, 'id' | 'event_type' | 'payload'>;
  deliveryKey: string;
  authenticatedLink: string;
  internalBaseUrl: string;
  tenantLabel?: string;
  correlationId?: string;
}

/**
 * 严格白名单投影：只提取安全标识与固定模板文案，绝不读取或透传任何敏感字段。
 */
export function projectOutboxEventToImPayload(input: ProjectImPayloadInput): ImSafeNotificationPayload | null {
  const raw = input.event.payload && typeof input.event.payload === 'object'
    ? (input.event.payload as Record<string, unknown>)
    : {};
  const approvalId = typeof raw.approvalId === 'string' ? raw.approvalId.trim() : '';
  const tenantId = typeof raw.tenantId === 'string' ? raw.tenantId.trim() : '';
  if (!approvalId || !tenantId) return null;

  const approvalKind = safeApprovalKind(raw.kind);
  const mapped = categoryAndTitleForEvent(input.event.event_type, approvalKind, raw);
  if (!mapped) return null;

  const expiresAt = typeof raw.expiresAt === 'string' && raw.expiresAt.trim() ? raw.expiresAt.trim() : null;

  const candidate: ImSafeNotificationPayload = {
    schemaVersion: IM_NOTIFICATION_SCHEMA_VERSION,
    deliveryKey: input.deliveryKey,
    tenantId,
    tenantLabel: sanitizeTenantLabel(input.tenantLabel, tenantId),
    category: mapped.category,
    approvalId,
    approvalKind,
    safeTitle: mapped.safeTitle.slice(0, 80),
    progressLabel: mapped.progressLabel,
    expiresAt,
    authenticatedLink: input.authenticatedLink,
    correlationId: input.correlationId ?? randomUUID(),
  };

  return assertImPayloadSafe(candidate, input.internalBaseUrl);
}
