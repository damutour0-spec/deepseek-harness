/**
 * SEC C3 / L4 + G1-OL（O-6 / O-1）：受众拒绝审计的输入边界与可关联标记。
 *
 * 背景（SEC 独立评审 `docs/ops/sec-g1-b-endpoint-audience-registry.md` §6 L4）：
 *   未匹配路由（404）时 Fastify 的 `routeOptions.url` 为 `null`，受众判定回落到原始 URL；
 *   而原始 `req.url` 完全由调用方控制且没有长度上限。持有「有效但受众不符」RIT 的主体
 *   可以对任意 404 路径发请求，使每条拒绝都写入一行 `resource` 最长可达 Node URL 上限的
 *   `runtime_audit_event`（审计表/存储膨胀），且 `resource` 可含任意 Unicode。
 *
 * 本模块只约束**审计输入**，不改变拒绝语义：
 *   - `resource` 只由 `METHOD + 路由模板` 构成（模板是服务端注册的代码常量）；
 *   - 未路由 / 非规范路径 → 常量 `METHOD unrouted`，**不写入**原始 URL；
 *   - `details.routeTemplate` 在未路由 / 非规范路径上为 `null`（调用方用 `resolutionReason` 区分）；
 *   - `details.requestUrl` 截断到固定上限（不拆分代理对），`resource` 同样有固定上限。
 *
 * G1-OL 补充（2026-12-01）：
 *   - O-6：`details.requestUrl` 的 **query 保留/截断策略**显式化——敏感键（token/secret/
 *     password/sig/...）的值替换为 `[REDACTED]`，其余值逐项截断到 64 字符，整体再截断到
 *     512 字符并标 `requestUrlTruncated`；重写/截断分别标 `requestUrlQueryRedacted` /
 *     `requestUrlQueryValueTruncated`。策略见契约 §11.7 与本文件常量。
 *   - O-1：`requestId` 以**确定性、非明文**的 `rid_<sha256 前 32 hex>` 落 `details.requestIdTag`
 *     （同一 requestId 恒等，可反查/可关联；明文 requestId 不落库）。见 `auditRequestIdTag`。
 *   - O-2（2026-12-02）：`details.requestUrlOriginalLength` 记录**原始 URL 长度**（整数，code unit，
 *     仅长度事实、不含原文），用于区分「600B 被截断」与「12KB 被截断」，不引入新的内容泄露面。
 *   - R-1（2026-12-02）：限速键的资源维度使用 {@link endpointAudienceAuditThrottleResource}
 *     （路由模板或常量 `unrouted`，**不含 METHOD**），避免客户端轮换方法放大键数。
 *
 * 纯函数：不做 IO、不读环境变量，便于单测与全局门/路由 PEP 复用。
 */
import { createHash } from 'node:crypto';
import type { EndpointAudienceResolution } from './audience-registry.js';

/** `details.requestUrl` 的最大长度（code unit；含省略号）。 */
export const RUNTIME_AUDIT_URL_MAX_LENGTH = 512;

/** `resource` 的最大长度（code unit；含省略号）。 */
export const RUNTIME_AUDIT_RESOURCE_MAX_LENGTH = 256;

/** query 单个键/值的最大长度（code unit；含省略号）——O-6。 */
export const RUNTIME_AUDIT_QUERY_VALUE_MAX_LENGTH = 64;

/** O-1：`details.requestIdTag` 的固定前缀与摘要长度（hex）。 */
export const RUNTIME_AUDIT_REQUEST_ID_TAG_PREFIX = 'rid_';
export const RUNTIME_AUDIT_REQUEST_ID_TAG_HEX_LENGTH = 32;

/** 未路由 / 非规范路径的 `resource` 路径段常量（不写调用方可控的原始 URL）。 */
export const ENDPOINT_AUDIENCE_UNROUTED_RESOURCE = 'unrouted';

/**
 * O-6：query 中需要脱敏的键（规范化后：小写、去除 `-`/`_`/`.` 之外的分隔符按名称匹配）。
 * 只匹配**键名**，不扫描值；宁可多脱敏，不可把凭据写进审计。
 */
const RUNTIME_AUDIT_SENSITIVE_QUERY_KEYS: readonly string[] = Object.freeze([
  'token', 'accesstoken', 'refreshtoken', 'idtoken', 'jwt', 'bearertoken',
  'secret', 'clientsecret', 'password', 'passwd', 'pwd',
  'key', 'apikey', 'accesskey', 'secretkey', 'privatekey', 'signingkey',
  'sig', 'signature', 'authorization', 'auth', 'credential', 'credentials',
  'assertion', 'samlresponse', 'code', 'ticket', 'cookie', 'session', 'sessionid',
  'nonce', 'otp', 'pin', 'securitytoken',
]);

const RUNTIME_AUDIT_SENSITIVE_QUERY_SUFFIXES: readonly string[] = Object.freeze([
  'token', 'secret', 'password', 'passwd', 'apikey', 'accesskey', 'signature', 'credential', 'credentials',
]);

/**
 * 截断到 `maxLength`（含省略号 `…`），且不把拼接字符串切成半个代理对。
 * 超限时保留 `maxLength - 1` 个 code unit + `…`。
 */
function truncateBounded(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  if (maxLength <= 1) return value.slice(0, Math.max(0, maxLength));
  let cut = value.slice(0, maxLength - 1);
  const last = cut.charCodeAt(cut.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1); // 高代理项：不劈开代理对
  return `${cut}…`;
}

/** 通用审计文本边界：非字符串 / 空白 → `null`；超限截断。 */
export function boundAuditText(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text) return null;
  return truncateBounded(text, Math.max(1, Math.trunc(maxLength)));
}

/** O-6：query 键名是否为敏感键（大小写/百分号编码/分隔符不敏感）。 */
export function isSensitiveAuditQueryKey(rawKey: unknown): boolean {
  if (typeof rawKey !== 'string' || !rawKey) return false;
  let decoded = rawKey;
  try {
    decoded = decodeURIComponent(rawKey.replace(/\+/g, ' '));
  } catch {
    decoded = rawKey;
  }
  const normalized = decoded.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!normalized) return false;
  if (RUNTIME_AUDIT_SENSITIVE_QUERY_KEYS.includes(normalized)) return true;
  return RUNTIME_AUDIT_SENSITIVE_QUERY_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

export interface BoundedAuditUrl {
  /** 已脱敏 / 逐项截断 / 整体截断后的 URL（≤ `maxLength`）。 */
  url: string;
  /**
   * O-2：原始 URL 的长度事实（code unit）。取去除首尾空白后的输入长度，**在**去 fragment、
   * query 脱敏与整体截断**之前**计算；只写整数、不写原文。
   */
  originalLength: number;
  /** 整体是否被截断（追加 `…`）→ 调用方写 `details.requestUrlTruncated=true`。 */
  truncated: boolean;
  /** 是否命中敏感 query 键并替换为 `[REDACTED]` → `details.requestUrlQueryRedacted=true`。 */
  queryRedacted: boolean;
  /** 是否对 query 值做了逐项截断 → `details.requestUrlQueryValueTruncated=true`。 */
  queryValuesTruncated: boolean;
}

/** O-6：query 脱敏 + 逐项截断（不改变键顺序；空 segment 丢弃）。 */
function boundAuditQuery(
  rawQuery: string,
  valueMaxLength: number,
): { query: string; redacted: boolean; valuesTruncated: boolean } {
  let redacted = false;
  let valuesTruncated = false;
  const pairs: string[] = [];
  for (const pair of rawQuery.split('&')) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const rawKey = eq === -1 ? pair : pair.slice(0, eq);
    const rawValue = eq === -1 ? '' : pair.slice(eq + 1);
    const key = truncateBounded(rawKey, RUNTIME_AUDIT_QUERY_VALUE_MAX_LENGTH);
    if (isSensitiveAuditQueryKey(rawKey)) {
      redacted = true;
      pairs.push(`${key}=[REDACTED]`);
      continue;
    }
    if (rawValue.length > valueMaxLength) {
      valuesTruncated = true;
      pairs.push(`${key}=${truncateBounded(rawValue, valueMaxLength)}`);
      continue;
    }
    pairs.push(eq === -1 ? key : `${key}=${rawValue}`);
  }
  return { query: pairs.join('&'), redacted, valuesTruncated };
}

/**
 * O-6：`details.requestUrl` 的完整边界策略。
 *
 * 顺序固定（先脱敏/逐项截断，再整体截断），因此整体截断**不会**把已脱敏的凭据"截回来"，
 * 也不会因为截断丢掉脱敏标记：标记在返回值里，与 URL 是否被截断无关。
 */
export function boundAuditUrlDetails(
  rawUrl: unknown,
  options: { maxLength?: number; queryValueMaxLength?: number } = {},
): BoundedAuditUrl | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const maxLength = Math.max(1, Math.trunc(options.maxLength ?? RUNTIME_AUDIT_URL_MAX_LENGTH));
  const valueMaxLength = Math.max(1, Math.trunc(options.queryValueMaxLength ?? RUNTIME_AUDIT_QUERY_VALUE_MAX_LENGTH));
  const fragmentIndex = trimmed.indexOf('#');
  const withoutFragment = fragmentIndex === -1 ? trimmed : trimmed.slice(0, fragmentIndex);
  const queryIndex = withoutFragment.indexOf('?');
  const path = queryIndex === -1 ? withoutFragment : withoutFragment.slice(0, queryIndex);
  const rawQuery = queryIndex === -1 ? '' : withoutFragment.slice(queryIndex + 1);
  const boundedQuery = rawQuery ? boundAuditQuery(rawQuery, valueMaxLength) : { query: '', redacted: false, valuesTruncated: false };
  const rebuilt = boundedQuery.query ? `${path}?${boundedQuery.query}` : path;
  const truncated = rebuilt.length > maxLength;
  return {
    url: truncated ? truncateBounded(rebuilt, maxLength) : rebuilt,
    // O-2：长度事实基于原始（trim 后）输入，与脱敏/去 fragment/截断后的 `url` 无关。
    originalLength: trimmed.length,
    truncated,
    queryRedacted: boundedQuery.redacted,
    queryValuesTruncated: boundedQuery.valuesTruncated,
  };
}

/** `details.requestUrl`：原始 URL（含 query，按 O-6 脱敏/截断）→ 只返回字符串形式。 */
export function boundAuditUrl(rawUrl: unknown, maxLength: number = RUNTIME_AUDIT_URL_MAX_LENGTH): string | null {
  return boundAuditUrlDetails(rawUrl, { maxLength })?.url ?? null;
}

/** `resource`：截断到 {@link RUNTIME_AUDIT_RESOURCE_MAX_LENGTH}。 */
export function boundAuditResource(resource: unknown, maxLength: number = RUNTIME_AUDIT_RESOURCE_MAX_LENGTH): string | null {
  return boundAuditText(resource, maxLength);
}

/**
 * O-1：`requestId` 的**确定性、非明文**审计标记。
 *
 *   - 同一 requestId 恒得同一 tag → 跨行/跨 gate 可关联（至少 correlation 可查）；
 *   - 明文 requestId 不落库（`runtime_audit_event` 无 request_id 列，`event_id` 也只是内容寻址）；
 *   - 反查方式（requestId → tag）见契约 §11.7 的单行命令，不需要服务端密钥。
 *
 * 域分隔前缀避免与其它 sha256 用途混淆；输入为服务端 `genReqId()` 产出的 UUID。
 */
export function auditRequestIdTag(requestId: unknown): string | null {
  if (typeof requestId !== 'string') return null;
  const value = requestId.trim();
  if (!value) return null;
  const digest = createHash('sha256')
    .update(`eaagp/audit/request-id/v1\n${value}`, 'utf8')
    .digest('hex');
  return `${RUNTIME_AUDIT_REQUEST_ID_TAG_PREFIX}${digest.slice(0, RUNTIME_AUDIT_REQUEST_ID_TAG_HEX_LENGTH)}`;
}

type AudienceResolutionLike = Pick<EndpointAudienceResolution, 'method' | 'matched' | 'reason' | 'path'>;

/**
 * 审计用路由模板：只有「命中注册表」或「路由存在但未登记」时才有服务端模板；
 * 未路由（404）/ 非规范路径的 `path` 是攻击者可控的原始路径 → 返回 `null`。
 */
export function endpointAudienceAuditRouteTemplate(
  resolution: AudienceResolutionLike | null | undefined,
): string | null {
  if (!resolution) return null;
  if (resolution.matched !== true && resolution.reason !== 'ROUTE_NOT_REGISTERED') return null;
  return typeof resolution.path === 'string' && resolution.path ? resolution.path : null;
}

/**
 * 审计用 `resource`：`METHOD + 路由模板`（服务端常量）；未路由/非规范 → `METHOD unrouted`。
 * 该值不再包含 query、原始路径段或攻击者提供的任意文本。
 */
export function endpointAudienceAuditResource(
  resolution: AudienceResolutionLike | null | undefined,
): string {
  const rawMethod = typeof resolution?.method === 'string' ? resolution.method.trim().toUpperCase() : '';
  const method = rawMethod || 'UNKNOWN';
  const template = endpointAudienceAuditRouteTemplate(resolution);
  return `${method} ${template ?? ENDPOINT_AUDIENCE_UNROUTED_RESOURCE}`;
}

/**
 * R-1（2026-12-02）：审计**限速键**的资源维度，**不含 METHOD**。
 *
 * 方法与资源模板共同决定审计 `resource`（取证需要方法），但 HTTP 方法由客户端选择且 Node
 * 接受任意 token，若把方法计入限速键，同一主体可通过轮换方法把每窗口 20 行的上限放大到
 * `20 × 方法数`。限速只关心「哪一类无界资源」，因此键里用路由模板或常量 `unrouted`。
 *
 * 未路由 / 非规范路径 → `unrouted`；已路由（含未登记）→ 服务端路由模板。
 */
export function endpointAudienceAuditThrottleResource(
  resolution: AudienceResolutionLike | null | undefined,
): string {
  return endpointAudienceAuditRouteTemplate(resolution) ?? ENDPOINT_AUDIENCE_UNROUTED_RESOURCE;
}

/**
 * O-5：该受众解析结果是否属于「路径空间无界」的拒绝（未路由 / 非规范路径）。
 * 只有这类拒绝的**行数**随请求数无界增长（路由模板集合是有限的），因此限速只作用于它们。
 */
export function isUnboundedAudienceDenialResolution(
  resolution: AudienceResolutionLike | null | undefined,
): boolean {
  if (!resolution || resolution.matched === true) return false;
  return resolution.reason === 'UNROUTED' || resolution.reason === 'NON_CANONICAL_PATH';
}
