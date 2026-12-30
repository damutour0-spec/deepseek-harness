/**
 * PR-B Phase 1（OQ-08 修订版：ref Owner-2026-12-29T20:58CST-DA-item289-OQ08-Amendment）：
 * 统一外挂 IM 适配器实现与注册表。
 *
 * 优先级（Owner 2026-12-29 20:58 CST 书面修订）：
 *   1. 企业微信（WeCom）：第一优先，Phase 1 完整实现（与 OQ-04 真人企微 SSO 一致）；
 *   2. 钉钉（DingTalk）：Phase 2 暂定第二优先，Phase 1 提供统一契约骨架/受控适配器；
 *   3. 飞书（Feishu）：Phase 2 暂定第三优先，Phase 1 提供统一契约骨架/受控适配器。
 *
 * 全部适配器强制遵守：
 *   - 默认 OFF，零公网回调（signedInteractiveCallback: false）；
 *   - 发送前 assertImPayloadSafe + GATEWAY_EGRESS_ALLOW/SSRF 校验（严禁用户入参 URL）；
 *   - 响应后 assertImResponseRedacted（严禁远端 raw body/token 入日志或结果）；
 *   - 超时 <= 5s，支持离线注入 fetchLike 单测，零真实外呼、零遥测。
 */
import type { DnsLookupFn, GatewayPolicy } from '../gateway-policy.js';
import {
  assertImPayloadSafe,
  assertImResponseRedacted,
  ImSafetyError,
  validateImEgressUrl,
} from './safety.js';
import {
  IM_PROVIDER_PRIORITY,
  type ImAdapter,
  type ImAdapterTransportPolicy,
  type ImCapabilities,
  type ImFetchLike,
  type ImProviderId,
  type ImRecipient,
  type ImSafeNotificationPayload,
  type ImSendResult,
} from './types.js';

export interface BaseImAdapterOptions {
  internalBaseUrl: string;
  apiBaseUrl?: string;
  timeoutMs?: number;
  maxRetries?: number;
  enabled?: boolean;
  gatewayPolicy?: GatewayPolicy;
  dnsLookup?: DnsLookupFn;
  fetchLike?: ImFetchLike;
  env?: NodeJS.ProcessEnv;
}

export interface WeComAdapterOptions extends BaseImAdapterOptions {
  corpId?: string;
  corpSecret?: string;
  agentId?: string;
}

export interface DingTalkAdapterOptions extends BaseImAdapterOptions {
  appKey?: string;
  appSecret?: string;
  agentId?: string;
}

export interface FeishuAdapterOptions extends BaseImAdapterOptions {
  appId?: string;
  appSecret?: string;
}

async function fetchWithTimeout(
  fetchLike: ImFetchLike,
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string },
  timeoutMs: number,
): Promise<{ ok: boolean; status: number; json?: () => Promise<unknown>; text?: () => Promise<string> }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchLike(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 1. 企业微信适配器（第一优先 · Phase 1 完整实现）。
 * 仅发送白名单 textcard（脱敏摘要 + 进度 + 内网受认证链接），绝不携带业务正文或凭据。
 */
export class WeComImAdapter implements ImAdapter {
  readonly provider: ImProviderId = 'wecom';
  readonly priority = 1;
  readonly phaseStatus = 'phase1-full' as const;
  readonly capabilities: ImCapabilities = Object.freeze({
    sendSummaryCard: true,
    deepLinkAuthRedirect: true,
    signedInteractiveCallback: false,
    humanSso: true,
    orgSync: true,
    supportsPrivateEndpoint: true,
  });
  readonly transportPolicy: ImAdapterTransportPolicy;

  private readonly corpId: string;
  private readonly corpSecret: string;
  private readonly agentId: string;
  private readonly internalBaseUrl: string;
  private readonly gatewayPolicy?: GatewayPolicy;
  private readonly dnsLookup?: DnsLookupFn;
  private readonly fetchLike: ImFetchLike;
  private readonly env: NodeJS.ProcessEnv;
  private readonly explicitlyDisabled: boolean;

  constructor(options: WeComAdapterOptions) {
    const env = options.env ?? process.env;
    this.env = env;
    this.explicitlyDisabled = options.enabled === false;
    this.corpId = (options.corpId ?? env.WECOM_CORP_ID ?? '').trim();
    this.corpSecret = (options.corpSecret ?? env.WECOM_CORP_SECRET ?? '').trim();
    this.agentId = (options.agentId ?? env.WECOM_AGENT_ID ?? '').trim();
    this.internalBaseUrl = options.internalBaseUrl;
    this.gatewayPolicy = options.gatewayPolicy;
    this.dnsLookup = options.dnsLookup;
    this.fetchLike = options.fetchLike ?? (globalThis.fetch as unknown as ImFetchLike);
    const allowedApiBaseUrl = (options.apiBaseUrl ?? env.WECOM_API_BASE_URL ?? 'https://qyapi.weixin.qq.com')
      .trim()
      .replace(/\/+$/, '');
    this.transportPolicy = Object.freeze({
      timeoutMs: Math.min(Math.max(options.timeoutMs ?? 5000, 500), 10000),
      maxRetries: Math.min(Math.max(options.maxRetries ?? 5, 1), 10),
      allowedApiBaseUrl,
    });
  }

  async healthCheck(): Promise<{ configured: boolean; reachable: boolean | null; reason: string | null }> {
    const configured = Boolean(this.corpId && this.corpSecret && this.agentId);
    if (!configured) {
      return { configured: false, reachable: null, reason: 'WECOM_CREDENTIALS_INCOMPLETE' };
    }
    const egress = await validateImEgressUrl(this.transportPolicy.allowedApiBaseUrl, {
      policy: this.gatewayPolicy,
      env: this.env,
      dnsLookup: this.dnsLookup,
    });
    if (!egress.allowed) {
      return { configured: true, reachable: false, reason: 'IM_EGRESS_DENIED' };
    }
    return { configured: true, reachable: null, reason: null };
  }

  buildTextCardBody(recipient: ImRecipient, safePayload: ImSafeNotificationPayload): Record<string, unknown> {
    const descriptionParts = [
      `租户：${safePayload.tenantLabel}`,
      `进度：${safePayload.progressLabel}`,
      safePayload.expiresAt ? `截止：${safePayload.expiresAt}` : null,
      `单号：${safePayload.approvalId}`,
    ].filter(Boolean);
    return {
      touser: recipient.externalUserId,
      msgtype: 'textcard',
      agentid: Number(this.agentId),
      textcard: {
        title: safePayload.safeTitle,
        description: descriptionParts.join(' | '),
        url: safePayload.authenticatedLink,
        btntxt: '内网打开确认',
      },
      safe: 1,
    };
  }

  async sendSummary(recipient: ImRecipient, payload: ImSafeNotificationPayload): Promise<ImSendResult> {
    const started = Date.now();
    if (
      this.explicitlyDisabled
      || String(this.env.IM_WECOM_KILL_SWITCH ?? 'false').trim().toLowerCase() === 'true'
      || (this.env.IM_ADAPTER_ENABLED !== undefined && String(this.env.IM_ADAPTER_ENABLED).trim().toLowerCase() === 'false')
    ) {
      const redacted = assertImResponseRedacted({ providerDisabled: true });
      return {
        ok: false,
        provider: this.provider,
        deliveryKey: String((payload as { deliveryKey?: string })?.deliveryKey ?? ''),
        providerMessageId: null,
        errorCode: redacted.errorCode,
        retryable: redacted.retryable,
        latencyMs: Date.now() - started,
      };
    }

    let safePayload: ImSafeNotificationPayload;
    try {
      safePayload = assertImPayloadSafe(payload, this.internalBaseUrl);
    } catch (error) {
      const redacted = assertImResponseRedacted({ unsafePayload: error instanceof ImSafetyError });
      return {
        ok: false,
        provider: this.provider,
        deliveryKey: String((payload as { deliveryKey?: string })?.deliveryKey ?? ''),
        providerMessageId: null,
        errorCode: redacted.errorCode,
        retryable: redacted.retryable,
        latencyMs: Date.now() - started,
      };
    }

    if (!this.corpId || !this.corpSecret || !this.agentId) {
      const redacted = assertImResponseRedacted({ notConfigured: true });
      return {
        ok: false,
        provider: this.provider,
        deliveryKey: safePayload.deliveryKey,
        providerMessageId: null,
        errorCode: redacted.errorCode,
        retryable: redacted.retryable,
        latencyMs: Date.now() - started,
      };
    }

    const tokenEndpoint = `${this.transportPolicy.allowedApiBaseUrl}/cgi-bin/gettoken`;
    const sendEndpoint = `${this.transportPolicy.allowedApiBaseUrl}/cgi-bin/message/send`;
    const egress = await validateImEgressUrl(sendEndpoint, {
      policy: this.gatewayPolicy,
      env: this.env,
      dnsLookup: this.dnsLookup,
    });
    if (!egress.allowed) {
      const redacted = assertImResponseRedacted({ egressDenied: true });
      return {
        ok: false,
        provider: this.provider,
        deliveryKey: safePayload.deliveryKey,
        providerMessageId: null,
        errorCode: redacted.errorCode,
        retryable: redacted.retryable,
        latencyMs: Date.now() - started,
      };
    }

    try {
      const tokenUrl = `${tokenEndpoint}?corpid=${encodeURIComponent(this.corpId)}&corpsecret=${encodeURIComponent(this.corpSecret)}`;
      const tokenRes = await fetchWithTimeout(this.fetchLike, tokenUrl, { method: 'GET' }, this.transportPolicy.timeoutMs);
      if (!tokenRes.ok) {
        const redacted = assertImResponseRedacted({ status: tokenRes.status });
        return {
          ok: false,
          provider: this.provider,
          deliveryKey: safePayload.deliveryKey,
          providerMessageId: null,
          errorCode: redacted.errorCode,
          retryable: redacted.retryable,
          latencyMs: Date.now() - started,
        };
      }
      const tokenData = (await tokenRes.json?.()) as { access_token?: string } | undefined;
      if (!tokenData?.access_token) {
        const redacted = assertImResponseRedacted({ status: 401 });
        return {
          ok: false,
          provider: this.provider,
          deliveryKey: safePayload.deliveryKey,
          providerMessageId: null,
          errorCode: redacted.errorCode,
          retryable: redacted.retryable,
          latencyMs: Date.now() - started,
        };
      }

      const body = this.buildTextCardBody(recipient, safePayload);
      const sendRes = await fetchWithTimeout(
        this.fetchLike,
        `${sendEndpoint}?access_token=${encodeURIComponent(tokenData.access_token)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
        this.transportPolicy.timeoutMs,
      );
      if (!sendRes.ok) {
        const redacted = assertImResponseRedacted({ status: sendRes.status });
        return {
          ok: false,
          provider: this.provider,
          deliveryKey: safePayload.deliveryKey,
          providerMessageId: null,
          errorCode: redacted.errorCode,
          retryable: redacted.retryable,
          latencyMs: Date.now() - started,
        };
      }
      const sendData = (await sendRes.json?.()) as { errcode?: number; msgid?: string } | undefined;
      if (sendData?.errcode !== 0) {
        const redacted = assertImResponseRedacted({ status: sendData?.errcode === 45009 ? 429 : 502 });
        return {
          ok: false,
          provider: this.provider,
          deliveryKey: safePayload.deliveryKey,
          providerMessageId: null,
          errorCode: redacted.errorCode,
          retryable: redacted.retryable,
          latencyMs: Date.now() - started,
        };
      }
      return {
        ok: true,
        provider: this.provider,
        deliveryKey: safePayload.deliveryKey,
        providerMessageId: typeof sendData.msgid === 'string' && sendData.msgid ? sendData.msgid : null,
        errorCode: null,
        retryable: false,
        latencyMs: Date.now() - started,
      };
    } catch (error) {
      const redacted = assertImResponseRedacted({ error });
      return {
        ok: false,
        provider: this.provider,
        deliveryKey: safePayload.deliveryKey,
        providerMessageId: null,
        errorCode: redacted.errorCode,
        retryable: redacted.retryable,
        latencyMs: Date.now() - started,
      };
    }
  }
}

/**
 * 2. 钉钉适配器（Phase 2 第二优先 · 遵循 OQ-08 修订）。
 * 严格遵守 Mode A（仅非涉密摘要 + 内网受认证链接），零公网回调（signedInteractiveCallback=false），
 * 独立默认 OFF 开关（IM_DINGTALK_ENABLED）与 Kill-Switch（IM_DINGTALK_KILL_SWITCH），
 * 两步离线可测通道：/gettoken -> /topapi/message/corpconversation/asyncsend_v2。
 */
export class DingTalkImAdapter implements ImAdapter {
  readonly provider: ImProviderId = 'dingtalk';
  readonly priority = 2;
  readonly phaseStatus = 'phase2-full' as const;
  readonly capabilities: ImCapabilities = Object.freeze({
    sendSummaryCard: true,
    deepLinkAuthRedirect: true,
    signedInteractiveCallback: false,
    humanSso: false,
    orgSync: false,
    supportsPrivateEndpoint: true,
  });
  readonly transportPolicy: ImAdapterTransportPolicy;

  private readonly appKey: string;
  private readonly appSecret: string;
  private readonly agentId: string;
  private readonly internalBaseUrl: string;
  private readonly gatewayPolicy?: GatewayPolicy;
  private readonly dnsLookup?: DnsLookupFn;
  private readonly fetchLike: ImFetchLike;
  private readonly env: NodeJS.ProcessEnv;
  private readonly explicitlyDisabled: boolean;

  constructor(options: DingTalkAdapterOptions) {
    const env = options.env ?? process.env;
    this.env = env;
    this.explicitlyDisabled = options.enabled === false;
    this.appKey = (options.appKey ?? env.DINGTALK_APP_KEY ?? '').trim();
    this.appSecret = (options.appSecret ?? env.DINGTALK_APP_SECRET ?? '').trim();
    this.agentId = (options.agentId ?? env.DINGTALK_AGENT_ID ?? '').trim();
    this.internalBaseUrl = options.internalBaseUrl;
    this.gatewayPolicy = options.gatewayPolicy;
    this.dnsLookup = options.dnsLookup;
    this.fetchLike = options.fetchLike ?? (globalThis.fetch as unknown as ImFetchLike);
    const allowedApiBaseUrl = (options.apiBaseUrl ?? env.DINGTALK_API_BASE_URL ?? 'https://oapi.dingtalk.com')
      .trim()
      .replace(/\/+$/, '');
    this.transportPolicy = Object.freeze({
      timeoutMs: Math.min(Math.max(options.timeoutMs ?? 5000, 500), 10000),
      maxRetries: Math.min(Math.max(options.maxRetries ?? 5, 1), 10),
      allowedApiBaseUrl,
    });
  }

  private isKilledOrDisabled(): boolean {
    if (this.explicitlyDisabled) return true;
    if (String(this.env.IM_DINGTALK_KILL_SWITCH ?? 'false').trim().toLowerCase() === 'true') return true;
    if (this.env.IM_ADAPTER_ENABLED !== undefined && String(this.env.IM_ADAPTER_ENABLED).trim().toLowerCase() === 'false') return true;
    if (this.env.IM_DINGTALK_ENABLED !== undefined && String(this.env.IM_DINGTALK_ENABLED).trim().toLowerCase() !== 'true') return true;
    return false;
  }

  async healthCheck(): Promise<{ configured: boolean; reachable: boolean | null; reason: string | null }> {
    if (this.isKilledOrDisabled()) {
      return { configured: false, reachable: null, reason: 'IM_PROVIDER_DISABLED' };
    }
    const configured = Boolean(this.appKey && this.appSecret && this.agentId);
    if (!configured) {
      return { configured: false, reachable: null, reason: 'DINGTALK_CREDENTIALS_INCOMPLETE' };
    }
    const egress = await validateImEgressUrl(this.transportPolicy.allowedApiBaseUrl, {
      policy: this.gatewayPolicy,
      env: this.env,
      dnsLookup: this.dnsLookup,
    });
    return { configured: true, reachable: egress.allowed ? null : false, reason: egress.allowed ? null : 'IM_EGRESS_DENIED' };
  }

  buildActionCardBody(recipient: ImRecipient, safePayload: ImSafeNotificationPayload): Record<string, unknown> {
    const lines = [
      safePayload.safeTitle,
      `租户：${safePayload.tenantLabel}`,
      `进度：${safePayload.progressLabel}`,
      safePayload.expiresAt ? `截止：${safePayload.expiresAt}` : null,
      `单号：${safePayload.approvalId}`,
    ].filter(Boolean);
    return {
      agent_id: this.agentId,
      userid_list: recipient.externalUserId,
      msg: {
        msgtype: 'action_card',
        action_card: {
          title: safePayload.safeTitle,
          markdown: lines.join('\n\n'),
          single_title: '内网打开确认',
          single_url: safePayload.authenticatedLink,
        },
      },
    };
  }

  async sendSummary(recipient: ImRecipient, payload: ImSafeNotificationPayload): Promise<ImSendResult> {
    const started = Date.now();
    if (this.isKilledOrDisabled()) {
      const redacted = assertImResponseRedacted({ providerDisabled: true });
      return {
        ok: false,
        provider: this.provider,
        deliveryKey: String((payload as { deliveryKey?: string })?.deliveryKey ?? ''),
        providerMessageId: null,
        errorCode: redacted.errorCode,
        retryable: redacted.retryable,
        latencyMs: Date.now() - started,
      };
    }

    let safePayload: ImSafeNotificationPayload;
    try {
      safePayload = assertImPayloadSafe(payload, this.internalBaseUrl);
    } catch {
      const redacted = assertImResponseRedacted({ unsafePayload: true });
      return {
        ok: false,
        provider: this.provider,
        deliveryKey: String((payload as { deliveryKey?: string })?.deliveryKey ?? ''),
        providerMessageId: null,
        errorCode: redacted.errorCode,
        retryable: redacted.retryable,
        latencyMs: Date.now() - started,
      };
    }

    if (!this.appKey || !this.appSecret || !this.agentId) {
      const redacted = assertImResponseRedacted({ notConfigured: true });
      return {
        ok: false,
        provider: this.provider,
        deliveryKey: safePayload.deliveryKey,
        providerMessageId: null,
        errorCode: redacted.errorCode,
        retryable: false,
        latencyMs: Date.now() - started,
      };
    }

    const tokenEndpoint = `${this.transportPolicy.allowedApiBaseUrl}/gettoken`;
    const sendEndpoint = `${this.transportPolicy.allowedApiBaseUrl}/topapi/message/corpconversation/asyncsend_v2`;
    const tokenEgress = await validateImEgressUrl(tokenEndpoint, {
      policy: this.gatewayPolicy,
      env: this.env,
      dnsLookup: this.dnsLookup,
    });
    const sendEgress = await validateImEgressUrl(sendEndpoint, {
      policy: this.gatewayPolicy,
      env: this.env,
      dnsLookup: this.dnsLookup,
    });
    if (!tokenEgress.allowed || !sendEgress.allowed) {
      const redacted = assertImResponseRedacted({ egressDenied: true });
      return {
        ok: false,
        provider: this.provider,
        deliveryKey: safePayload.deliveryKey,
        providerMessageId: null,
        errorCode: redacted.errorCode,
        retryable: redacted.retryable,
        latencyMs: Date.now() - started,
      };
    }

    try {
      const tokenUrl = `${tokenEndpoint}?appkey=${encodeURIComponent(this.appKey)}&appsecret=${encodeURIComponent(this.appSecret)}`;
      const tokenRes = await fetchWithTimeout(this.fetchLike, tokenUrl, { method: 'GET' }, this.transportPolicy.timeoutMs);
      if (!tokenRes.ok) {
        const redacted = assertImResponseRedacted({ status: tokenRes.status });
        return {
          ok: false,
          provider: this.provider,
          deliveryKey: safePayload.deliveryKey,
          providerMessageId: null,
          errorCode: redacted.errorCode,
          retryable: redacted.retryable,
          latencyMs: Date.now() - started,
        };
      }
      const tokenData = (await tokenRes.json?.()) as { errcode?: number; access_token?: string } | undefined;
      if ((tokenData?.errcode !== undefined && tokenData.errcode !== 0) || !tokenData?.access_token) {
        const redacted = assertImResponseRedacted({ status: 401 });
        return {
          ok: false,
          provider: this.provider,
          deliveryKey: safePayload.deliveryKey,
          providerMessageId: null,
          errorCode: redacted.errorCode,
          retryable: redacted.retryable,
          latencyMs: Date.now() - started,
        };
      }

      const body = this.buildActionCardBody(recipient, safePayload);
      const res = await fetchWithTimeout(
        this.fetchLike,
        `${sendEndpoint}?access_token=${encodeURIComponent(tokenData.access_token)}`,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
        this.transportPolicy.timeoutMs,
      );
      if (!res.ok) {
        const redacted = assertImResponseRedacted({ status: res.status });
        return {
          ok: false,
          provider: this.provider,
          deliveryKey: safePayload.deliveryKey,
          providerMessageId: null,
          errorCode: redacted.errorCode,
          retryable: redacted.retryable,
          latencyMs: Date.now() - started,
        };
      }
      const data = (await res.json?.()) as { errcode?: number; task_id?: string | number } | undefined;
      if (data?.errcode !== 0) {
        const redacted = assertImResponseRedacted({ status: data?.errcode === 88 ? 429 : 502 });
        return {
          ok: false,
          provider: this.provider,
          deliveryKey: safePayload.deliveryKey,
          providerMessageId: null,
          errorCode: redacted.errorCode,
          retryable: redacted.retryable,
          latencyMs: Date.now() - started,
        };
      }
      return {
        ok: true,
        provider: this.provider,
        deliveryKey: safePayload.deliveryKey,
        providerMessageId: data.task_id !== undefined ? String(data.task_id) : null,
        errorCode: null,
        retryable: false,
        latencyMs: Date.now() - started,
      };
    } catch (error) {
      const redacted = assertImResponseRedacted({ error });
      return {
        ok: false,
        provider: this.provider,
        deliveryKey: safePayload.deliveryKey,
        providerMessageId: null,
        errorCode: redacted.errorCode,
        retryable: redacted.retryable,
        latencyMs: Date.now() - started,
      };
    }
  }
}

/**
 * 3. 飞书适配器（Phase 2 第三优先 · 遵循 OQ-08 修订）。
 * 严格遵守 Mode A（仅非涉密摘要 + 内网受认证链接），零公网回调（signedInteractiveCallback=false），
 * 独立默认 OFF 开关（IM_FEISHU_ENABLED）与 Kill-Switch（IM_FEISHU_KILL_SWITCH），
 * 两步离线可测通道：/open-apis/auth/v3/tenant_access_token/internal -> /open-apis/im/v1/messages。
 */
export class FeishuImAdapter implements ImAdapter {
  readonly provider: ImProviderId = 'feishu';
  readonly priority = 3;
  readonly phaseStatus = 'phase2-full' as const;
  readonly capabilities: ImCapabilities = Object.freeze({
    sendSummaryCard: true,
    deepLinkAuthRedirect: true,
    signedInteractiveCallback: false,
    humanSso: false,
    orgSync: false,
    supportsPrivateEndpoint: true,
  });
  readonly transportPolicy: ImAdapterTransportPolicy;

  private readonly appId: string;
  private readonly appSecret: string;
  private readonly internalBaseUrl: string;
  private readonly gatewayPolicy?: GatewayPolicy;
  private readonly dnsLookup?: DnsLookupFn;
  private readonly fetchLike: ImFetchLike;
  private readonly env: NodeJS.ProcessEnv;
  private readonly explicitlyDisabled: boolean;

  constructor(options: FeishuAdapterOptions) {
    const env = options.env ?? process.env;
    this.env = env;
    this.explicitlyDisabled = options.enabled === false;
    this.appId = (options.appId ?? env.FEISHU_APP_ID ?? '').trim();
    this.appSecret = (options.appSecret ?? env.FEISHU_APP_SECRET ?? '').trim();
    this.internalBaseUrl = options.internalBaseUrl;
    this.gatewayPolicy = options.gatewayPolicy;
    this.dnsLookup = options.dnsLookup;
    this.fetchLike = options.fetchLike ?? (globalThis.fetch as unknown as ImFetchLike);
    const allowedApiBaseUrl = (options.apiBaseUrl ?? env.FEISHU_API_BASE_URL ?? 'https://open.feishu.cn')
      .trim()
      .replace(/\/+$/, '');
    this.transportPolicy = Object.freeze({
      timeoutMs: Math.min(Math.max(options.timeoutMs ?? 5000, 500), 10000),
      maxRetries: Math.min(Math.max(options.maxRetries ?? 5, 1), 10),
      allowedApiBaseUrl,
    });
  }

  private isKilledOrDisabled(): boolean {
    if (this.explicitlyDisabled) return true;
    if (String(this.env.IM_FEISHU_KILL_SWITCH ?? 'false').trim().toLowerCase() === 'true') return true;
    if (this.env.IM_ADAPTER_ENABLED !== undefined && String(this.env.IM_ADAPTER_ENABLED).trim().toLowerCase() === 'false') return true;
    if (this.env.IM_FEISHU_ENABLED !== undefined && String(this.env.IM_FEISHU_ENABLED).trim().toLowerCase() !== 'true') return true;
    return false;
  }

  async healthCheck(): Promise<{ configured: boolean; reachable: boolean | null; reason: string | null }> {
    if (this.isKilledOrDisabled()) {
      return { configured: false, reachable: null, reason: 'IM_PROVIDER_DISABLED' };
    }
    const configured = Boolean(this.appId && this.appSecret);
    if (!configured) {
      return { configured: false, reachable: null, reason: 'FEISHU_CREDENTIALS_INCOMPLETE' };
    }
    const egress = await validateImEgressUrl(this.transportPolicy.allowedApiBaseUrl, {
      policy: this.gatewayPolicy,
      env: this.env,
      dnsLookup: this.dnsLookup,
    });
    return { configured: true, reachable: egress.allowed ? null : false, reason: egress.allowed ? null : 'IM_EGRESS_DENIED' };
  }

  buildInteractiveCardBody(recipient: ImRecipient, safePayload: ImSafeNotificationPayload): Record<string, unknown> {
    const summaryLine = [
      `租户：${safePayload.tenantLabel}`,
      `进度：${safePayload.progressLabel}`,
      safePayload.expiresAt ? `截止：${safePayload.expiresAt}` : null,
      `单号：${safePayload.approvalId}`,
    ].filter(Boolean).join(' | ');
    return {
      receive_id: recipient.externalUserId,
      msg_type: 'interactive',
      content: JSON.stringify({
        schema: '2.0',
        header: { title: { tag: 'plain_text', content: safePayload.safeTitle } },
        body: {
          elements: [
            { tag: 'plain_text', content: summaryLine },
            {
              tag: 'button',
              text: { tag: 'plain_text', content: '内网打开确认' },
              url: safePayload.authenticatedLink,
            },
          ],
        },
      }),
    };
  }

  async sendSummary(recipient: ImRecipient, payload: ImSafeNotificationPayload): Promise<ImSendResult> {
    const started = Date.now();
    if (this.isKilledOrDisabled()) {
      const redacted = assertImResponseRedacted({ providerDisabled: true });
      return {
        ok: false,
        provider: this.provider,
        deliveryKey: String((payload as { deliveryKey?: string })?.deliveryKey ?? ''),
        providerMessageId: null,
        errorCode: redacted.errorCode,
        retryable: redacted.retryable,
        latencyMs: Date.now() - started,
      };
    }

    let safePayload: ImSafeNotificationPayload;
    try {
      safePayload = assertImPayloadSafe(payload, this.internalBaseUrl);
    } catch {
      const redacted = assertImResponseRedacted({ unsafePayload: true });
      return {
        ok: false,
        provider: this.provider,
        deliveryKey: String((payload as { deliveryKey?: string })?.deliveryKey ?? ''),
        providerMessageId: null,
        errorCode: redacted.errorCode,
        retryable: redacted.retryable,
        latencyMs: Date.now() - started,
      };
    }

    if (!this.appId || !this.appSecret) {
      const redacted = assertImResponseRedacted({ notConfigured: true });
      return {
        ok: false,
        provider: this.provider,
        deliveryKey: safePayload.deliveryKey,
        providerMessageId: null,
        errorCode: redacted.errorCode,
        retryable: false,
        latencyMs: Date.now() - started,
      };
    }

    const tokenEndpoint = `${this.transportPolicy.allowedApiBaseUrl}/open-apis/auth/v3/tenant_access_token/internal`;
    const sendEndpoint = `${this.transportPolicy.allowedApiBaseUrl}/open-apis/im/v1/messages`;
    const tokenEgress = await validateImEgressUrl(tokenEndpoint, {
      policy: this.gatewayPolicy,
      env: this.env,
      dnsLookup: this.dnsLookup,
    });
    const sendEgress = await validateImEgressUrl(sendEndpoint, {
      policy: this.gatewayPolicy,
      env: this.env,
      dnsLookup: this.dnsLookup,
    });
    if (!tokenEgress.allowed || !sendEgress.allowed) {
      const redacted = assertImResponseRedacted({ egressDenied: true });
      return {
        ok: false,
        provider: this.provider,
        deliveryKey: safePayload.deliveryKey,
        providerMessageId: null,
        errorCode: redacted.errorCode,
        retryable: redacted.retryable,
        latencyMs: Date.now() - started,
      };
    }

    try {
      const tokenRes = await fetchWithTimeout(
        this.fetchLike,
        tokenEndpoint,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ app_id: this.appId, app_secret: this.appSecret }),
        },
        this.transportPolicy.timeoutMs,
      );
      if (!tokenRes.ok) {
        const redacted = assertImResponseRedacted({ status: tokenRes.status });
        return {
          ok: false,
          provider: this.provider,
          deliveryKey: safePayload.deliveryKey,
          providerMessageId: null,
          errorCode: redacted.errorCode,
          retryable: redacted.retryable,
          latencyMs: Date.now() - started,
        };
      }
      const tokenData = (await tokenRes.json?.()) as { code?: number; tenant_access_token?: string } | undefined;
      if ((tokenData?.code !== undefined && tokenData.code !== 0) || !tokenData?.tenant_access_token) {
        const redacted = assertImResponseRedacted({ status: 401 });
        return {
          ok: false,
          provider: this.provider,
          deliveryKey: safePayload.deliveryKey,
          providerMessageId: null,
          errorCode: redacted.errorCode,
          retryable: redacted.retryable,
          latencyMs: Date.now() - started,
        };
      }

      const body = this.buildInteractiveCardBody(recipient, safePayload);
      const res = await fetchWithTimeout(
        this.fetchLike,
        `${sendEndpoint}?receive_id_type=user_id`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${tokenData.tenant_access_token}`,
          },
          body: JSON.stringify(body),
        },
        this.transportPolicy.timeoutMs,
      );
      if (!res.ok) {
        const redacted = assertImResponseRedacted({ status: res.status });
        return {
          ok: false,
          provider: this.provider,
          deliveryKey: safePayload.deliveryKey,
          providerMessageId: null,
          errorCode: redacted.errorCode,
          retryable: redacted.retryable,
          latencyMs: Date.now() - started,
        };
      }
      const data = (await res.json?.()) as { code?: number; data?: { message_id?: string } } | undefined;
      if (data?.code !== 0) {
        const redacted = assertImResponseRedacted({ status: data?.code === 99991400 ? 429 : 502 });
        return {
          ok: false,
          provider: this.provider,
          deliveryKey: safePayload.deliveryKey,
          providerMessageId: null,
          errorCode: redacted.errorCode,
          retryable: redacted.retryable,
          latencyMs: Date.now() - started,
        };
      }
      return {
        ok: true,
        provider: this.provider,
        deliveryKey: safePayload.deliveryKey,
        providerMessageId: data.data?.message_id ?? null,
        errorCode: null,
        retryable: false,
        latencyMs: Date.now() - started,
      };
    } catch (error) {
      const redacted = assertImResponseRedacted({ error });
      return {
        ok: false,
        provider: this.provider,
        deliveryKey: safePayload.deliveryKey,
        providerMessageId: null,
        errorCode: redacted.errorCode,
        retryable: redacted.retryable,
        latencyMs: Date.now() - started,
      };
    }
  }
}

/**
 * 外挂 IM 适配器注册表：严格按 IM_PROVIDERS_ENABLED 白名单装配，按 OQ-08 优先级排序（wecom -> dingtalk -> feishu）。
 */
export class ImAdapterRegistry {
  private readonly adapters = new Map<ImProviderId, ImAdapter>();

  constructor(adapters: readonly ImAdapter[] = []) {
    for (const adapter of adapters) {
      this.adapters.set(adapter.provider, adapter);
    }
  }

  get(provider: ImProviderId): ImAdapter | null {
    return this.adapters.get(provider) ?? null;
  }

  listByPriority(): ImAdapter[] {
    return IM_PROVIDER_PRIORITY
      .map((p) => this.adapters.get(p))
      .filter((a): a is ImAdapter => Boolean(a));
  }

  has(provider: ImProviderId): boolean {
    return this.adapters.has(provider);
  }
}

export function createImAdapterRegistry(options: {
  enabledProviders: readonly ImProviderId[];
  internalBaseUrl: string;
  timeoutMs?: number;
  maxRetries?: number;
  gatewayPolicy?: GatewayPolicy;
  dnsLookup?: DnsLookupFn;
  fetchByProvider?: Partial<Record<ImProviderId, ImFetchLike>>;
  env?: NodeJS.ProcessEnv;
}): ImAdapterRegistry {
  const list: ImAdapter[] = [];
  for (const provider of IM_PROVIDER_PRIORITY) {
    if (!options.enabledProviders.includes(provider)) continue;
    const base: BaseImAdapterOptions = {
      internalBaseUrl: options.internalBaseUrl,
      timeoutMs: options.timeoutMs,
      maxRetries: options.maxRetries,
      gatewayPolicy: options.gatewayPolicy,
      dnsLookup: options.dnsLookup,
      fetchLike: options.fetchByProvider?.[provider],
      env: options.env,
    };
    if (provider === 'wecom') list.push(new WeComImAdapter(base));
    else if (provider === 'dingtalk') list.push(new DingTalkImAdapter(base));
    else if (provider === 'feishu') list.push(new FeishuImAdapter(base));
  }
  return new ImAdapterRegistry(list);
}
