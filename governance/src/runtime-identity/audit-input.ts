/**
 * SEC C3 / L4：受众拒绝审计的输入边界。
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
 * 纯函数：不做 IO、不读环境变量，便于单测与全局门/路由 PEP 复用。
 */
import type { EndpointAudienceResolution } from './audience-registry.js';

/** `details.requestUrl` 的最大长度（code unit；含省略号）。 */
export const RUNTIME_AUDIT_URL_MAX_LENGTH = 512;

/** `resource` 的最大长度（code unit；含省略号）。 */
export const RUNTIME_AUDIT_RESOURCE_MAX_LENGTH = 256;

/** 未路由 / 非规范路径的 `resource` 路径段常量（不写调用方可控的原始 URL）。 */
export const ENDPOINT_AUDIENCE_UNROUTED_RESOURCE = 'unrouted';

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

/** `details.requestUrl`：原始 URL（含 query）截断到 {@link RUNTIME_AUDIT_URL_MAX_LENGTH}。 */
export function boundAuditUrl(rawUrl: unknown, maxLength: number = RUNTIME_AUDIT_URL_MAX_LENGTH): string | null {
  return boundAuditText(rawUrl, maxLength);
}

/** `resource`：截断到 {@link RUNTIME_AUDIT_RESOURCE_MAX_LENGTH}。 */
export function boundAuditResource(resource: unknown, maxLength: number = RUNTIME_AUDIT_RESOURCE_MAX_LENGTH): string | null {
  return boundAuditText(resource, maxLength);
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
