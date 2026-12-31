/**
 * PR-B Phase 1（I-01 / B-05 / E1-IM-03,04,10）：
 * IM 出站零涉密断言（assertImPayloadSafe）、响应脱敏收敛（assertImResponseRedacted）与出口 SSRF/Egress 白名单校验。
 */
import {
  evaluateEgress,
  evaluateEgressWithDns,
  loadGatewayPolicy,
  type DnsLookupFn,
  type GatewayPolicy,
} from '../gateway-policy.js';
import { IM_NOTIFICATION_SCHEMA_VERSION, type ImSafeNotificationPayload } from './types.js';

export class ImSafetyError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'ImSafetyError';
    this.code = code;
  }
}

const ALLOWED_PAYLOAD_KEYS = new Set([
  'schemaVersion',
  'deliveryKey',
  'tenantId',
  'tenantLabel',
  'category',
  'approvalId',
  'approvalKind',
  'safeTitle',
  'progressLabel',
  'expiresAt',
  'authenticatedLink',
  'correlationId',
]);

const ALLOWED_CATEGORIES = new Set([
  'APPROVAL_PENDING',
  'APPROVAL_DECIDED',
  'APPROVAL_EXPIRED',
  'APPROVAL_STALE',
  'APPROVAL_REVOKED',
]);

/** 出站载荷文本严禁匹配的敏感/凭据/路径/内部字段模式（与 w4b-redaction-scan 同口径）。 */
const FORBIDDEN_TEXT_PATTERNS: readonly { code: string; pattern: RegExp }[] = Object.freeze([
  { code: 'IM_UNSAFE_BEARER', pattern: /\bBearer\s+[A-Za-z0-9._~+/-]{8,}/i },
  { code: 'IM_UNSAFE_JWT', pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/ },
  { code: 'IM_UNSAFE_RIT', pattern: /EAAGP-RIT\/v1/i },
  { code: 'IM_UNSAFE_PEM', pattern: /-----BEGIN\s+[A-Z0-9 ]*PRIVATE KEY-----/ },
  { code: 'IM_UNSAFE_API_KEY', pattern: /\bsk-[A-Za-z0-9_-]{16,}\b/ },
  { code: 'IM_UNSAFE_SECRET_ASSIGN', pattern: /\b(?:password|passwd|secret|access_token|api_key|corpsecret|appsecret|jwt_secret)\s*[:=]\s*[^\s,;]{4,}/i },
  { code: 'IM_UNSAFE_DB_CONN', pattern: /\b(?:postgres(?:ql)?|mysql|oracle|mongodb|redis):\/\/[^\s]+/i },
  { code: 'IM_UNSAFE_WIN_PATH', pattern: /(?:^|[\s"'(=])[A-Za-z]:\\[^\s"']+/ },
  { code: 'IM_UNSAFE_UNC_PATH', pattern: /\\\\[A-Za-z0-9._-]+\\[^\s"']+/ },
  { code: 'IM_UNSAFE_FILE_URI', pattern: /\bfile:\/\/[^\s"']+/i },
  { code: 'IM_UNSAFE_POSIX_PATH', pattern: /(?:^|[\s"'(=])\/(?:etc|var|opt|root|home|Users|proc|tmp)\/[^\s"']+/ },
  { code: 'IM_UNSAFE_SQL', pattern: /\b(?:SELECT\s+.+\s+FROM|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|DROP\s+TABLE)\b/i },
  { code: 'IM_UNSAFE_CONTROL_CHAR', pattern: /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/ },
]);

const FORBIDDEN_LINK_QUERY_KEYS = new Set([
  'token',
  'jwt',
  'secret',
  'password',
  'access_token',
  'mfg_token',
  'api_key',
]);

export function assertImPayloadSafe(
  payload: unknown,
  internalBaseUrl: string,
): ImSafeNotificationPayload {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ImSafetyError('IM_PAYLOAD_INVALID', 'IM payload must be a plain object');
  }
  const rec = payload as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    if (!ALLOWED_PAYLOAD_KEYS.has(key)) {
      throw new ImSafetyError('IM_PAYLOAD_FORBIDDEN_FIELD', `IM payload contains non-whitelisted field: ${key}`);
    }
  }
  if (rec.schemaVersion !== IM_NOTIFICATION_SCHEMA_VERSION) {
    throw new ImSafetyError('IM_PAYLOAD_SCHEMA_INVALID', 'IM payload schemaVersion mismatch');
  }
  if (typeof rec.category !== 'string' || !ALLOWED_CATEGORIES.has(rec.category)) {
    throw new ImSafetyError('IM_PAYLOAD_CATEGORY_INVALID', 'IM payload category is not allowed');
  }
  const requiredStrings = [
    'deliveryKey',
    'tenantId',
    'tenantLabel',
    'approvalId',
    'approvalKind',
    'safeTitle',
    'progressLabel',
    'authenticatedLink',
    'correlationId',
  ] as const;
  for (const field of requiredStrings) {
    if (typeof rec[field] !== 'string' || !String(rec[field]).trim()) {
      throw new ImSafetyError('IM_PAYLOAD_FIELD_MISSING', `IM payload field ${field} is required`);
    }
  }
  if (rec.expiresAt !== null && typeof rec.expiresAt !== 'string') {
    throw new ImSafetyError('IM_PAYLOAD_EXPIRES_INVALID', 'IM payload expiresAt must be string or null');
  }

  const tenantLabel = String(rec.tenantLabel);
  const safeTitle = String(rec.safeTitle);
  const link = String(rec.authenticatedLink);

  if (tenantLabel.length > 40) {
    throw new ImSafetyError('IM_PAYLOAD_TENANT_LABEL_TOO_LONG', 'tenantLabel exceeds 40 characters');
  }
  if (safeTitle.length > 80) {
    throw new ImSafetyError('IM_PAYLOAD_TITLE_TOO_LONG', 'safeTitle exceeds 80 characters');
  }
  if (link.length > 512) {
    throw new ImSafetyError('IM_PAYLOAD_LINK_TOO_LONG', 'authenticatedLink exceeds 512 characters');
  }

  const normalizedBase = internalBaseUrl.trim().replace(/\/+$/, '');
  if (!normalizedBase.startsWith('https://')) {
    throw new ImSafetyError('IM_INTERNAL_BASE_INVALID', 'IM internal base URL must be HTTPS');
  }
  let parsedLink: URL;
  try {
    parsedLink = new URL(link);
  } catch {
    throw new ImSafetyError('IM_PAYLOAD_LINK_INVALID', 'authenticatedLink must be a valid URL');
  }
  const baseUrl = new URL(normalizedBase);
  if (parsedLink.protocol !== 'https:' || parsedLink.origin !== baseUrl.origin) {
    throw new ImSafetyError('IM_PAYLOAD_LINK_ORIGIN_MISMATCH', 'authenticatedLink must match IM_INTERNAL_BASE_URL origin');
  }
  if (!parsedLink.pathname.startsWith('/approve/')) {
    throw new ImSafetyError('IM_PAYLOAD_LINK_PATH_INVALID', 'authenticatedLink must point to /approve/<id>');
  }
  for (const key of parsedLink.searchParams.keys()) {
    if (FORBIDDEN_LINK_QUERY_KEYS.has(key.toLowerCase())) {
      throw new ImSafetyError('IM_PAYLOAD_LINK_CREDENTIAL_LEAK', `authenticatedLink must not carry ${key}`);
    }
  }

  const fieldsToScan: string[] = [
    String(rec.deliveryKey),
    String(rec.tenantId),
    tenantLabel,
    String(rec.approvalId),
    String(rec.approvalKind),
    safeTitle,
    String(rec.progressLabel),
    rec.expiresAt ? String(rec.expiresAt) : '',
    link,
    String(rec.correlationId),
  ];

  for (const text of fieldsToScan) {
    for (const rule of FORBIDDEN_TEXT_PATTERNS) {
      if (rule.pattern.test(text)) {
        throw new ImSafetyError(rule.code, `IM payload rejected by safety assertion (${rule.code})`);
      }
    }
  }

  return rec as unknown as ImSafeNotificationPayload;
}

export type ImRedactedErrorCode =
  | 'IM_HTTP_401'
  | 'IM_HTTP_403'
  | 'IM_HTTP_429'
  | 'IM_HTTP_4XX'
  | 'IM_HTTP_5XX'
  | 'IM_TIMEOUT'
  | 'IM_EGRESS_DENIED'
  | 'IM_UNSAFE_PAYLOAD'
  | 'IM_PROVIDER_DISABLED'
  | 'IM_PROVIDER_NOT_CONFIGURED'
  | 'IM_PROVIDER_NOT_IMPLEMENTED'
  | 'IM_PROVIDER_ERROR';

/**
 * 响应后脱敏断言（I-01）：绝不把远端原始 body、令牌、堆栈或连接信息透传到日志/数据库。
 */
export function assertImResponseRedacted(input: {
  status?: number | null;
  error?: unknown;
  egressDenied?: boolean;
  unsafePayload?: boolean;
  providerDisabled?: boolean;
  notConfigured?: boolean;
  notImplemented?: boolean;
}): { errorCode: ImRedactedErrorCode; retryable: boolean } {
  if (input.unsafePayload) return { errorCode: 'IM_UNSAFE_PAYLOAD', retryable: false };
  if (input.providerDisabled) return { errorCode: 'IM_PROVIDER_DISABLED', retryable: false };
  if (input.egressDenied) return { errorCode: 'IM_EGRESS_DENIED', retryable: false };
  if (input.notConfigured) return { errorCode: 'IM_PROVIDER_NOT_CONFIGURED', retryable: false };
  if (input.notImplemented) return { errorCode: 'IM_PROVIDER_NOT_IMPLEMENTED', retryable: false };

  if (typeof input.status === 'number') {
    if (input.status === 429) return { errorCode: 'IM_HTTP_429', retryable: true };
    if (input.status === 401) return { errorCode: 'IM_HTTP_401', retryable: false };
    if (input.status === 403) return { errorCode: 'IM_HTTP_403', retryable: false };
    if (input.status >= 400 && input.status < 500) return { errorCode: 'IM_HTTP_4XX', retryable: false };
    if (input.status >= 500) return { errorCode: 'IM_HTTP_5XX', retryable: true };
  }

  const errName = (input.error as { name?: string } | null)?.name ?? '';
  const errCode = (input.error as { code?: string } | null)?.code ?? '';
  if (errName === 'AbortError' || errName === 'TimeoutError' || errCode === 'ETIMEDOUT' || errCode === 'ABORT_ERR') {
    return { errorCode: 'IM_TIMEOUT', retryable: true };
  }
  return { errorCode: 'IM_PROVIDER_ERROR', retryable: true };
}

/**
 * 出口域名白名单 + SSRF（含私网、回环、IPv4-mapped IPv6）校验（E1-IM-10）。
 * 复用既有 gateway-policy.ts，不自造第二套校验逻辑。
 */
export async function validateImEgressUrl(
  rawUrl: string,
  options: {
    policy?: GatewayPolicy;
    env?: NodeJS.ProcessEnv;
    dnsLookup?: DnsLookupFn;
  } = {},
): Promise<{ allowed: boolean; reason: string; pinnedIp: string | null }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { allowed: false, reason: 'IM_URL_INVALID', pinnedIp: null };
  }
  if (parsed.protocol !== 'https:') {
    return { allowed: false, reason: 'IM_HTTPS_REQUIRED', pinnedIp: null };
  }
  if (parsed.username || parsed.password) {
    return { allowed: false, reason: 'IM_URL_CREDENTIALS_FORBIDDEN', pinnedIp: null };
  }
  const policy = options.policy ?? loadGatewayPolicy(options.env ?? process.env);
  if (options.dnsLookup) {
    const decision = await evaluateEgressWithDns(policy, rawUrl, options.dnsLookup);
    return { allowed: decision.allowed, reason: decision.reason, pinnedIp: decision.pinnedIp };
  }
  const decision = evaluateEgress(policy, rawUrl);
  return { allowed: decision.allowed, reason: decision.reason, pinnedIp: null };
}
