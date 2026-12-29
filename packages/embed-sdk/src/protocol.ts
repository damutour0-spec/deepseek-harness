/**
 * PR-B Phase 1（B-01 / OQ-06=A / E1-EMB-09,10）：WebSDK postMessage 协议与安全防伪校验。
 *
 * 强制不变量：
 *   - 仅零依赖浏览器原生 API；
 *   - channelNonce 必须由 CSPRNG (crypto.getRandomValues(new Uint8Array(16))) 生成（128-bit）；
 *   - 严格单调 seq > lastSeq；
 *   - additionalProperties: false 严格 Schema 校验；
 *   - 宿主外跳 targetUrl 仅允许 configuredInternalConsoleOrigin 下的 /approve/* 或 /pad（禁 javascript:/data:/外域/..）；
 *   - iframe sandbox 必须为 "allow-scripts allow-same-origin"（明确不含 allow-forms）。
 */

export const EMBED_PROTOCOL_VERSION = 'eaagp.embed.msg/v1' as const;
export const EMBED_IFRAME_SANDBOX = 'allow-scripts allow-same-origin' as const;
export const EMBED_SDK_VERSION = '0.1.0' as const;

export type EmbedWidgetId =
  | 'kitting-summary'
  | 'quality-records'
  | 'my-approval-badge'
  | 'task-result-card';

export const EMBED_WIDGET_IDS: readonly EmbedWidgetId[] = Object.freeze([
  'kitting-summary',
  'quality-records',
  'my-approval-badge',
  'task-result-card',
]);

export interface EmbedMessageEnvelope<TType extends string, TPayload> {
  protocol: typeof EMBED_PROTOCOL_VERSION;
  channelNonce: string;
  seq: number;
  type: TType;
  payload: TPayload;
}

export type HostToEmbedMessage =
  | EmbedMessageEnvelope<'host:init', { hostOrigin: string; tenantId: string; widgetId: EmbedWidgetId; ticket?: string; theme?: 'light' | 'dark'; locale?: 'zh-CN' }>
  | EmbedMessageEnvelope<'host:context.update', { workOrderNo?: string; productNo?: string; batchNo?: string }>
  | EmbedMessageEnvelope<'host:refresh', { reason?: 'manual' | 'portal_tab_visible' }>;

export type EmbedToHostMessage =
  | EmbedMessageEnvelope<'embed:ready', { widgetId: EmbedWidgetId; sdkVersion: string }>
  | EmbedMessageEnvelope<'embed:resize', { heightPx: number }>
  | EmbedMessageEnvelope<'embed:state', { status: 'loading' | 'ready' | 'empty' | 'degraded' | 'forbidden' | 'session_expired' | 'error'; safeCode?: string }>
  | EmbedMessageEnvelope<'embed:open_internal_link', { linkType: 'approval_detail' | 'pad_station'; targetUrl: string }>;

const CHANNEL_NONCE_RE = /^[A-Za-z0-9_-]{22,64}$/;
const ENVELOPE_KEYS = new Set(['protocol', 'channelNonce', 'seq', 'type', 'payload']);

const PAYLOAD_ALLOWED_KEYS: Readonly<Record<string, ReadonlySet<string>>> = Object.freeze({
  'host:init': new Set(['hostOrigin', 'tenantId', 'widgetId', 'ticket', 'theme', 'locale']),
  'host:context.update': new Set(['workOrderNo', 'productNo', 'batchNo']),
  'host:refresh': new Set(['reason']),
  'embed:ready': new Set(['widgetId', 'sdkVersion']),
  'embed:resize': new Set(['heightPx']),
  'embed:state': new Set(['status', 'safeCode']),
  'embed:open_internal_link': new Set(['linkType', 'targetUrl']),
});

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function bytesToBase64Url(bytes: Uint8Array): string {
  if (typeof btoa === 'function') {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64_ALPHABET[a >> 2];
    out += B64_ALPHABET[((a & 3) << 4) | (b >> 4)];
    if (i + 1 < bytes.length) out += B64_ALPHABET[((b & 15) << 2) | (c >> 6)];
    if (i + 2 < bytes.length) out += B64_ALPHABET[c & 63];
  }
  return out;
}

/** B-01：强制使用 CSPRNG 生成 128-bit channelNonce（严禁 Math.random）。 */
export function generateChannelNonce(cryptoImpl: { getRandomValues(arr: Uint8Array): Uint8Array } = globalThis.crypto): string {
  if (!cryptoImpl || typeof cryptoImpl.getRandomValues !== 'function') {
    throw new Error('CSPRNG crypto.getRandomValues is required to generate channelNonce');
  }
  const bytes = new Uint8Array(16);
  cryptoImpl.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export function isValidChannelNonce(value: unknown): value is string {
  return typeof value === 'string' && CHANNEL_NONCE_RE.test(value);
}

export interface ValidateMessageOptions {
  direction: 'host-to-embed' | 'embed-to-host';
  expectedOrigin: string;
  eventOrigin: string;
  eventSource: unknown;
  expectedSource: unknown;
  expectedNonce?: string;
  lastSeq: number;
}

export function validateIncomingEmbedMessage(
  raw: unknown,
  options: ValidateMessageOptions,
): { valid: true; message: HostToEmbedMessage | EmbedToHostMessage } | { valid: false; reason: string } {
  // 1) 精确 Origin 与 Source 校验（禁止前缀匹配防 https://oa.corp.com.evil.com 绕过）
  if (typeof options.eventOrigin !== 'string' || options.eventOrigin !== options.expectedOrigin) {
    return { valid: false, reason: 'ORIGIN_MISMATCH' };
  }
  if (!options.expectedSource || options.eventSource !== options.expectedSource) {
    return { valid: false, reason: 'SOURCE_MISMATCH' };
  }

  // 2) 外层 Envelope 严格校验（additionalProperties: false）
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, reason: 'ENVELOPE_NOT_OBJECT' };
  }
  const rec = raw as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    if (!ENVELOPE_KEYS.has(key)) {
      return { valid: false, reason: `EXTRA_ENVELOPE_KEY:${key}` };
    }
  }
  if (rec.protocol !== EMBED_PROTOCOL_VERSION) {
    return { valid: false, reason: 'PROTOCOL_MISMATCH' };
  }
  if (!isValidChannelNonce(rec.channelNonce)) {
    return { valid: false, reason: 'INVALID_CHANNEL_NONCE' };
  }
  if (options.expectedNonce && rec.channelNonce !== options.expectedNonce) {
    return { valid: false, reason: 'CHANNEL_NONCE_MISMATCH' };
  }
  if (typeof rec.seq !== 'number' || !Number.isSafeInteger(rec.seq) || rec.seq <= options.lastSeq) {
    return { valid: false, reason: 'SEQ_NOT_MONOTONIC' };
  }

  const msgType = typeof rec.type === 'string' ? rec.type : '';
  const isHostMsg = msgType.startsWith('host:');
  const isEmbedMsg = msgType.startsWith('embed:');
  if (options.direction === 'host-to-embed' && !isHostMsg) {
    return { valid: false, reason: 'UNEXPECTED_DIRECTION_TYPE' };
  }
  if (options.direction === 'embed-to-host' && !isEmbedMsg) {
    return { valid: false, reason: 'UNEXPECTED_DIRECTION_TYPE' };
  }

  const allowedPayloadKeys = PAYLOAD_ALLOWED_KEYS[msgType];
  if (!allowedPayloadKeys) {
    return { valid: false, reason: 'UNKNOWN_MESSAGE_TYPE' };
  }
  if (!rec.payload || typeof rec.payload !== 'object' || Array.isArray(rec.payload)) {
    return { valid: false, reason: 'PAYLOAD_NOT_OBJECT' };
  }
  const payload = rec.payload as Record<string, unknown>;
  for (const key of Object.keys(payload)) {
    if (!allowedPayloadKeys.has(key)) {
      return { valid: false, reason: `EXTRA_PAYLOAD_KEY:${key}` };
    }
  }

  // 3) B-01：host:init 必须校验 payload.hostOrigin === event.origin
  if (msgType === 'host:init') {
    if (payload.hostOrigin !== options.eventOrigin) {
      return { valid: false, reason: 'HOST_ORIGIN_MISMATCH' };
    }
    if (typeof payload.tenantId !== 'string' || !payload.tenantId.trim()) {
      return { valid: false, reason: 'TENANT_ID_REQUIRED' };
    }
    if (typeof payload.widgetId !== 'string' || !(EMBED_WIDGET_IDS as readonly string[]).includes(payload.widgetId)) {
      return { valid: false, reason: 'WIDGET_ID_INVALID' };
    }
  }

  if (msgType === 'embed:resize') {
    if (typeof payload.heightPx !== 'number' || !Number.isFinite(payload.heightPx) || payload.heightPx < 40 || payload.heightPx > 4000) {
      return { valid: false, reason: 'RESIZE_HEIGHT_INVALID' };
    }
  }

  if (msgType === 'embed:open_internal_link') {
    if (payload.linkType !== 'approval_detail' && payload.linkType !== 'pad_station') {
      return { valid: false, reason: 'LINK_TYPE_INVALID' };
    }
    if (typeof payload.targetUrl !== 'string' || !payload.targetUrl.trim()) {
      return { valid: false, reason: 'TARGET_URL_REQUIRED' };
    }
  }

  return { valid: true, message: rec as unknown as HostToEmbedMessage | EmbedToHostMessage };
}

/**
 * B-01 / E1-EMB-10：宿主外跳 targetUrl 白名单校验。
 * 仅允许 configuredInternalConsoleOrigin（HTTPS）下的 /approve/<id> 或 /pad（及其子路径）；
 * 严禁 javascript:、data:、外部域名、.. 穿越、/api/*。
 */
export function validateInternalTargetUrl(
  targetUrl: unknown,
  configuredInternalConsoleOrigin: string,
): { valid: true; href: string } | { valid: false; reason: string } {
  if (typeof targetUrl !== 'string' || !targetUrl.trim()) {
    return { valid: false, reason: 'TARGET_URL_EMPTY' };
  }
  const raw = targetUrl.trim();
  if (/[\u0000-\u001f\u007f\\]/.test(raw) || /%(?:2f|5c|0d|0a|00|25)/i.test(raw)) {
    return { valid: false, reason: 'TARGET_URL_FORBIDDEN_CHARS' };
  }
  let expectedOriginUrl: URL;
  try {
    expectedOriginUrl = new URL(configuredInternalConsoleOrigin);
  } catch {
    return { valid: false, reason: 'CONFIGURED_ORIGIN_INVALID' };
  }
  if (expectedOriginUrl.protocol !== 'https:') {
    return { valid: false, reason: 'CONFIGURED_ORIGIN_NOT_HTTPS' };
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { valid: false, reason: 'TARGET_URL_INVALID' };
  }
  if (parsed.protocol !== 'https:') {
    return { valid: false, reason: 'TARGET_URL_PROTOCOL_FORBIDDEN' };
  }
  if (parsed.origin !== expectedOriginUrl.origin) {
    return { valid: false, reason: 'TARGET_URL_ORIGIN_MISMATCH' };
  }
  if (parsed.pathname.includes('..') || parsed.pathname.includes('//')) {
    return { valid: false, reason: 'TARGET_URL_PATH_TRAVERSAL' };
  }
  const allowedPath =
    parsed.pathname === '/pad'
    || parsed.pathname.startsWith('/pad/')
    || (parsed.pathname.startsWith('/approve/') && parsed.pathname.length > '/approve/'.length);
  if (!allowedPath) {
    return { valid: false, reason: 'TARGET_URL_PATH_NOT_ALLOWED' };
  }
  return { valid: true, href: parsed.href };
}
