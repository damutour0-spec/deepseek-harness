/**
 * PR-B Phase 1（B-05 / E1-IM-07）：独立 IM Outbox 消费者。
 *
 * 与 OUTBOX_DELIVERY_ENABLED（NATS asset-release-notifier）完全解耦：
 *   - 仅在 IM_ADAPTER_ENABLED=true && IM_OUTBOX_NOTIFIER_ENABLED=true 时由启动入口独立挂载；
 *   - 仅订阅 SEC v2 的 5 类通知事件（物理排除 approval.consumed.v1）；
 *   - 严禁写 approvals/approval_decisions/approval_nonce（E-8 守卫）；
 *   - 失败写 im_delivery_log，达 maxRetries 后标 DEAD_LETTER，绝不回滚主业务事务。
 */
import type { Pool } from 'pg';
import { outboxDeliveryKey, type OutboxDelivery, type OutboxDeliveryClient, type OutboxEventRow } from '../outbox-delivery.js';
import type { ImResolvedConfig } from './config.js';
import { signImDeepLink } from './deep-link.js';
import { IM_SUBSCRIBED_OUTBOX_EVENTS, projectOutboxEventToImPayload } from './projection.js';
import type { ImAdapterRegistry } from './adapters.js';
import type { ImProviderId, ImRecipient } from './types.js';

export interface ImOutboxConsumerOptions {
  config: ImResolvedConfig;
  registry: ImAdapterRegistry;
  /** 默认 deny-by-default：按租户白名单决定是否允许推送。 */
  isTenantAllowed?: (tenantId: string, tx: OutboxDeliveryClient) => Promise<boolean>;
  /** 查本次审批在目标租户下的 active 收件人列表（外部身份映射）。 */
  resolveRecipients?: (
    tenantId: string,
    approvalId: string,
    provider: ImProviderId,
    tx: OutboxDeliveryClient,
  ) => Promise<ImRecipient[]>;
  nowMs?: () => number;
}

async function defaultResolveRecipients(
  tenantId: string,
  _approvalId: string,
  provider: ImProviderId,
  tx: OutboxDeliveryClient,
): Promise<ImRecipient[]> {
  const { rows } = await tx.query(
    `SELECT u.id AS user_id,
            COALESCE(ext.external_user_id, CASE WHEN $2 = 'wecom' THEN u.id ELSE NULL END) AS external_user_id
       FROM users u
       JOIN user_tenants ut ON ut.user_id = u.id AND ut.tenant_id = $1
       JOIN role_assignment ra ON ra.user_id = u.id AND ra.tenant_id = $1
       LEFT JOIN user_external_identities ext
         ON ext.user_id = u.id AND ext.tenant_id = $1 AND ext.provider = $2
      WHERE u.status = 'active'
        AND lower(btrim(ra.role)) = ANY($3::text[])`,
    [
      tenantId,
      provider,
      ['admin', 'mkt-grant-approver', 'mkt-automation-approver', 'mkt-listing-reviewer', 'rbr-release-approver'],
    ],
  );
  const seen = new Set<string>();
  const out: ImRecipient[] = [];
  for (const row of rows as Array<{ user_id?: string; external_user_id?: string | null }>) {
    if (!row.user_id || !row.external_user_id || seen.has(row.user_id)) continue;
    seen.add(row.user_id);
    out.push({ userId: row.user_id, externalUserId: row.external_user_id, tenantId });
  }
  return out;
}

export function createImOutboxDelivery(
  provider: ImProviderId,
  options: ImOutboxConsumerOptions,
): OutboxDelivery {
  const name = `im-notifier:${provider}`;
  return {
    name,
    eventTypes: IM_SUBSCRIBED_OUTBOX_EVENTS,
    async deliver(event: OutboxEventRow, tx: OutboxDeliveryClient): Promise<void> {
      const adapter = options.registry.get(provider);
      if (!adapter) return;
      const deliveryKey = outboxDeliveryKey(event);
      const rawPayload = event.payload && typeof event.payload === 'object'
        ? (event.payload as Record<string, unknown>)
        : {};
      const tenantId = typeof rawPayload.tenantId === 'string' ? rawPayload.tenantId.trim() : '';
      const approvalId = typeof rawPayload.approvalId === 'string' ? rawPayload.approvalId.trim() : '';
      if (!tenantId || !approvalId) return;

      const tenantAllowed = options.isTenantAllowed
        ? await options.isTenantAllowed(tenantId, tx)
        : false;
      if (!tenantAllowed) return;

      const recipients = options.resolveRecipients
        ? await options.resolveRecipients(tenantId, approvalId, provider, tx)
        : await defaultResolveRecipients(tenantId, approvalId, provider, tx);
      if (recipients.length === 0) return;

      let retryableFailure = false;
      for (const recipient of recipients) {
        const recipientDeliveryKey = `${deliveryKey}:${recipient.userId}`;
        const signed = signImDeepLink({
          approvalId,
          tenantId,
          userId: recipient.userId,
          internalBaseUrl: options.config.internalBaseUrl,
          ttlSeconds: options.config.linkTtlSeconds,
          linkSigningKeys: options.config.linkSigningKeys,
          uidBindingKeys: options.config.uidBindingKeys,
          nowMs: options.nowMs?.(),
        });

        const safePayload = projectOutboxEventToImPayload({
          event,
          deliveryKey: recipientDeliveryKey,
          authenticatedLink: signed.url,
          internalBaseUrl: options.config.internalBaseUrl,
          tenantLabel: tenantId,
        });
        if (!safePayload) continue;

        const result = await adapter.sendSummary(recipient, safePayload);
        const existing = await tx.query(
          'SELECT retry_count FROM im_delivery_log WHERE delivery_key=$1 AND provider=$2',
          [recipientDeliveryKey, provider],
        );
        const prevRetries = Number((existing.rows[0] as { retry_count?: number } | undefined)?.retry_count ?? 0);
        const nextRetries = result.ok ? prevRetries : prevRetries + 1;
        const status = result.ok
          ? 'SENT'
          : result.errorCode === 'IM_UNSAFE_PAYLOAD'
            ? 'REJECTED_UNSAFE'
            : (!result.retryable || nextRetries >= options.config.maxRetries)
              ? 'DEAD_LETTER'
              : 'FAILED';

        await tx.query(
          `INSERT INTO im_delivery_log
             (delivery_key, provider, tenant_id, approval_id, link_jti, status, error_code, provider_message_id, retry_count, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,now())
           ON CONFLICT (delivery_key, provider) DO UPDATE
             SET link_jti=EXCLUDED.link_jti, status=EXCLUDED.status, error_code=EXCLUDED.error_code,
                 provider_message_id=EXCLUDED.provider_message_id, retry_count=EXCLUDED.retry_count, updated_at=now()`,
          [
            recipientDeliveryKey,
            provider,
            tenantId,
            approvalId,
            signed.jti,
            status,
            result.errorCode,
            result.providerMessageId,
            nextRetries,
          ],
        );
        if (status === 'FAILED') {
          retryableFailure = true;
        }
      }

      if (retryableFailure) {
        throw new Error(`IM delivery retryable failure for ${provider}`);
      }
    },
  };
}

export function createImOutboxDeliveries(
  _pool: Pool,
  options: ImOutboxConsumerOptions,
): OutboxDelivery[] {
  if (!options.config.enabled || !options.config.outboxNotifierEnabled) return [];
  return options.registry.listByPriority().map((adapter) => createImOutboxDelivery(adapter.provider, options));
}
