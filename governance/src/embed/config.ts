/**
 * PR-B Phase 1（OQ-03=A / OQ-06=A / B-01）：WebSDK 独立 Origin 配置、每租户 CSP 与白名单校验。
 *
 * 硬安全不变量（B-01 / OQ-06=A）：
 *   - 生产强制独立嵌入子域（如 https://embed.eaagp.<corp>），与控制台主域物理跨源；
 *   - EMBED_PUBLIC_ORIGIN === CONSOLE_PUBLIC_ORIGIN（单域名同源部署 B）一律 fail-closed 拒绝；
 *   - 每租户独立下发 HTTPS CSP frame-ancestors，严禁全局租户并集静态头；
 *   - 白名单为空、含 '*' 或含 'http://' 时一律 fail-closed 为 "frame-ancestors 'none'"。
 */

export type EmbedEnv = Record<string, string | undefined>;

export const EMBED_ENABLED_ENV = 'EMBED_ENABLED';
export const EMBED_KILL_SWITCH_ENV = 'EMBED_KILL_SWITCH';
export const EMBED_PORTAL_HOST_ENABLED_ENV = 'EMBED_PORTAL_HOST_ENABLED';
export const EMBED_TICKET_TTL_SECONDS = 30;
export const EMBED_SESSION_TTL_SECONDS = 900;
export const EMBED_SESSION_MAX_TTL_SECONDS = 3600;

export function isEmbedEnabled(env: EmbedEnv = process.env): boolean {
  if (String(env[EMBED_KILL_SWITCH_ENV] ?? 'false').trim().toLowerCase() === 'true') {
    return false;
  }
  return String(env[EMBED_ENABLED_ENV] ?? 'false').trim().toLowerCase() === 'true';
}

/** PR-B Phase 2：OA/MES/BI 门户宿主集成增强开关（默认 OFF；关闭立即回落基础态）。 */
export function isEmbedPortalHostEnabled(env: EmbedEnv = process.env): boolean {
  return isEmbedEnabled(env) && String(env[EMBED_PORTAL_HOST_ENABLED_ENV] ?? 'false').trim().toLowerCase() === 'true';
}

export function normalizeStrictHttpsOrigin(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('*') || /\s/.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
  if (parsed.pathname !== '/' && parsed.pathname !== '') return null;
  return parsed.origin;
}

/**
 * B-01 / OQ-06 = A 强制独立 Origin 校验：
 * 单域名同源（EMBED_PUBLIC_ORIGIN === CONSOLE_PUBLIC_ORIGIN）或非 HTTPS 一律 fail-closed 抛出错误。
 */
export function assertEmbedOriginIsolation(env: EmbedEnv = process.env): {
  embedOrigin: string;
  consoleOrigin: string;
} {
  const embedOrigin = normalizeStrictHttpsOrigin(env.EMBED_PUBLIC_ORIGIN);
  if (!embedOrigin) {
    throw new Error('EMBED_ORIGIN_INVALID: EMBED_PUBLIC_ORIGIN must be a valid HTTPS origin');
  }
  const consoleOrigin = normalizeStrictHttpsOrigin(env.CONSOLE_PUBLIC_ORIGIN);
  if (!consoleOrigin) {
    throw new Error('CONSOLE_ORIGIN_INVALID: CONSOLE_PUBLIC_ORIGIN must be a valid HTTPS origin when EMBED_ENABLED=true');
  }
  if (embedOrigin === consoleOrigin) {
    throw new Error('EMBED_SAME_ORIGIN_FORBIDDEN: EMBED_PUBLIC_ORIGIN must be an independent subdomain distinct from CONSOLE_PUBLIC_ORIGIN (OQ-06 Option A)');
  }
  return { embedOrigin, consoleOrigin };
}

/**
 * 加载某单一租户的合法 HTTPS 宿主门户白名单（绝不合并其他租户白名单）。
 * 任一非法项（* / http:// / 格式错误）均导致整租户白名单 fail-closed 返回空数组。
 */
export function resolveTenantEmbedOrigins(tenantId: string, env: EmbedEnv = process.env): string[] {
  const tid = tenantId.trim();
  if (!tid) return [];
  const raw = String(env.EMBED_TENANT_ORIGINS_JSON ?? '').trim();
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
  const entries = (parsed as Record<string, unknown>)[tid];
  if (!Array.isArray(entries) || entries.length === 0) return [];

  const normalized: string[] = [];
  for (const entry of entries) {
    const origin = normalizeStrictHttpsOrigin(entry);
    // 只要出现任一 '*' 或 'http://' 等非法项，立即整租户 fail-closed
    if (!origin) return [];
    if (!normalized.includes(origin)) normalized.push(origin);
  }
  return normalized;
}

/**
 * 仅用于 CORS OPTIONS 预检判定请求 Origin 是否命中任一合法租户配置；
 * 正式 GET/POST 请求严禁使用并集，必须按当前 ticket/session 单一租户精确校验。
 */
export function isConfiguredTenantEmbedOrigin(origin: string, env: EmbedEnv = process.env): boolean {
  const normalized = normalizeStrictHttpsOrigin(origin);
  if (!normalized) return false;
  const raw = String(env.EMBED_TENANT_ORIGINS_JSON ?? '').trim();
  if (!raw) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
  for (const tenantId of Object.keys(parsed as Record<string, unknown>)) {
    const origins = resolveTenantEmbedOrigins(tenantId, env);
    if (origins.includes(normalized)) return true;
  }
  return false;
}

/**
 * 按单租户生成严格 CSP 响应头（B-01）：白名单为空或未启用时恒为 frame-ancestors 'none'。
 */
export function buildTenantEmbedCsp(allowedOrigins: readonly string[]): string {
  const valid = allowedOrigins.filter((o) => normalizeStrictHttpsOrigin(o) === o);
  const frameAncestors = valid.length > 0 ? valid.join(' ') : "'none'";
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "connect-src 'self'",
    `frame-ancestors ${frameAncestors}`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

/** 登记的 B2B 门户 mTLS 服务 → 允许签发 Ticket 的租户白名单映射。 */
export function loadEmbedPortalServices(env: EmbedEnv = process.env): Record<string, string[]> {
  const raw = String(env.EMBED_PORTAL_SERVICES_JSON ?? '').trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string[]> = {};
    for (const [serviceId, tenants] of Object.entries(parsed)) {
      if (Array.isArray(tenants)) {
        out[serviceId] = tenants.filter((t): t is string => typeof t === 'string' && Boolean(t.trim())).map((t) => t.trim());
      }
    }
    return out;
  } catch {
    return {};
  }
}
