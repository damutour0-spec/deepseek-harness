/**
 * PR-B Phase 1（OQ-01=A / OQ-07=B / OQ-08 修订）：统一外挂 IM 适配器抽象类型契约。
 *
 * Owner OQ-08 修订（ref: Owner-2026-12-29T20:58CST-DA-item289-OQ08-Amendment）：
 *   - 优先级：企业微信（wecom）最优先（Phase 1 完整落地）；Phase 2 暂定钉钉（dingtalk）第二、飞书（feishu）第三。
 *   - 统一外挂抽象：默认 OFF，零公网回调（signedInteractiveCallback 恒为 false），仅非涉密摘要 + 内网受认证深链（Mode A）。
 *   - IM 不作为独立授权系统，审批动作必须回到 EAAGP SEC v2 / PDP / 真实 Human Actor + 四眼防自审 + 审计。
 */

export type ImProviderId = 'wecom' | 'dingtalk' | 'feishu';

export const IM_PROVIDER_PRIORITY: readonly ImProviderId[] = Object.freeze([
  'wecom',
  'dingtalk',
  'feishu',
]);

export const IM_NOTIFICATION_SCHEMA_VERSION = 'eaagp.im-notification-summary/v1' as const;

export type ImNotificationCategory =
  | 'APPROVAL_PENDING'
  | 'APPROVAL_DECIDED'
  | 'APPROVAL_EXPIRED'
  | 'APPROVAL_STALE'
  | 'APPROVAL_REVOKED';

export interface ImCapabilities {
  sendSummaryCard: boolean;
  deepLinkAuthRedirect: boolean;
  /** OQ-01 = A：PR-B1/B2 全阶段强制 false（零公网回调面）；Mode B 仅未来 ADR。 */
  signedInteractiveCallback: false;
  humanSso: boolean;
  orgSync: boolean;
  supportsPrivateEndpoint: boolean;
}

/**
 * 唯一允许出站到 IM 平台的消息载荷（严格字段白名单，additionalProperties: false）。
 * 严禁包含 approvals.payload、subjectRef、requester、payloadHash、approver、actor、onBehalfOf、reason、
 * SQL、BOM/工艺明细、本地路径、凭据或 nonce。
 */
export interface ImSafeNotificationPayload {
  schemaVersion: typeof IM_NOTIFICATION_SCHEMA_VERSION;
  deliveryKey: string;
  tenantId: string;
  tenantLabel: string;
  category: ImNotificationCategory;
  approvalId: string;
  approvalKind: string;
  safeTitle: string;
  progressLabel: string;
  expiresAt: string | null;
  authenticatedLink: string;
  correlationId: string;
}

export interface ImRecipient {
  userId: string;
  externalUserId: string;
  tenantId: string;
}

export interface ImAdapterTransportPolicy {
  /** 单次外部 HTTP 超时上限（毫秒），默认 5000，最大 10000 */
  timeoutMs: number;
  /** 最大重试次数（超出进入死信标记，不阻塞主事务），默认 5 */
  maxRetries: number;
  /** 仅允许经静态配置且通过 GATEWAY_EGRESS_ALLOW + SSRF 校验的 HTTPS 基址；严禁用户入参 URL */
  allowedApiBaseUrl: string;
}

export interface ImSendResult {
  ok: boolean;
  provider: ImProviderId;
  deliveryKey: string;
  providerMessageId: string | null;
  /** 经 assertImResponseRedacted 收敛后的安全错误码（严禁含 token/secret/远端原始 body） */
  errorCode: string | null;
  retryable: boolean;
  latencyMs: number;
}

export interface ImAdapter {
  readonly provider: ImProviderId;
  readonly priority: number;
  readonly phaseStatus: 'phase1-full' | 'phase2-full' | 'phase2-contract-skeleton';
  readonly capabilities: ImCapabilities;
  readonly transportPolicy: ImAdapterTransportPolicy;
  healthCheck(): Promise<{ configured: boolean; reachable: boolean | null; reason: string | null }>;
  sendSummary(recipient: ImRecipient, payload: ImSafeNotificationPayload): Promise<ImSendResult>;
}

export type ImFetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json?: () => Promise<unknown>; text?: () => Promise<string> }>;
