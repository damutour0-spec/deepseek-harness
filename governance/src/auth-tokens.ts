import { createHmac, timingSafeEqual } from 'node:crypto';

export type HumanTokenAudience = 'mfg-console' | 'mfg-embed-ro' | 'mfg-pad-ro';

export const HUMAN_TOKEN_AUDIENCES = Object.freeze({
  console: 'mfg-console' as const,
  embed: 'mfg-embed-ro' as const,
  pad: 'mfg-pad-ro' as const,
});

export const HUMAN_TOKEN_COOKIES = Object.freeze({
  console: 'mfg_token',
  embed: 'mfg_embed_ro',
  pad: 'mfg_pad_ro',
});

type TokenEnvironment = Record<string, string | undefined>;
type TokenOptions = {
  now?: number;
  ttlSeconds?: number;
  env?: TokenEnvironment;
  /** B-08 多受众隔离：缺省为 env.AUTH_TOKEN_AUDIENCE ?? 'mfg-console'（向后兼容既有调用）。 */
  audience?: string;
  /** 仅允许受控作用域声明（如 sid/tid/stationId/hostOrigin），不得覆盖标准保留键。 */
  claims?: Record<string, string | number | boolean | null>;
};

const RESERVED_KEYS = new Set(['sub', 'iat', 'nbf', 'exp', 'iss', 'aud']);

function signature(body: string, secretValue: string): string {
  return createHmac('sha256', secretValue).update(body).digest('base64url');
}

function secret(env: TokenEnvironment): string {
  const configured = env.JWT_SECRET;
  if (!configured || configured === 'dev-secret-change-me') {
    if (env.AUTH_DISABLED !== 'true') throw new Error('JWT_SECRET must be configured');
    return 'isolated-development-secret';
  }
  return configured;
}

export function issueToken(userId: string, options: TokenOptions = {}): string {
  const env = options.env ?? process.env;
  const now = Math.floor((options.now ?? Date.now()) / 1000);
  const audience = options.audience ?? env.AUTH_TOKEN_AUDIENCE ?? HUMAN_TOKEN_AUDIENCES.console;
  const extraClaims: Record<string, unknown> = {};
  if (options.claims && typeof options.claims === 'object') {
    for (const [key, value] of Object.entries(options.claims)) {
      if (!RESERVED_KEYS.has(key) && value !== undefined) extraClaims[key] = value;
    }
  }
  const payload = {
    ...extraClaims,
    sub: userId,
    iat: now,
    nbf: now,
    exp: now + (options.ttlSeconds ?? Number(env.AUTH_TOKEN_TTL_SECONDS ?? 3600)),
    iss: env.AUTH_TOKEN_ISSUER ?? 'mfg-governance',
    aud: audience,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${signature(body, secret(env))}`;
}

export function verifyToken(token: string, options: TokenOptions = {}): Record<string, unknown> | null {
  try {
    const env = options.env ?? process.env;
    const expectedAudience = options.audience ?? env.AUTH_TOKEN_AUDIENCE ?? HUMAN_TOKEN_AUDIENCES.console;
    const parts = token.split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
    const [body, supplied] = parts;
    const expected = signature(body, secret(env));
    const a = Buffer.from(supplied);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<string, unknown>;
    const now = Math.floor((options.now ?? Date.now()) / 1000);
    if (typeof payload.sub !== 'string' || !payload.sub) return null;
    if (typeof payload.exp !== 'number' || typeof payload.nbf !== 'number' || typeof payload.iat !== 'number') return null;
    if (!Number.isFinite(payload.exp) || !Number.isFinite(payload.nbf) || payload.exp <= now || payload.nbf > now) return null;
    if (payload.iss !== (env.AUTH_TOKEN_ISSUER ?? 'mfg-governance')) return null;
    if (payload.aud !== expectedAudience) return null;
    return payload;
  } catch {
    return null;
  }
}

export interface CookieRequestLike {
  protocol?: string;
  headers?: Record<string, string | string[] | undefined>;
  raw?: { socket?: { encrypted?: boolean } };
}

/**
 * 统一生产环境 Cookie 安全判定（兼看 NODE_ENV 与 DEPLOYMENT_ENV，fail-closed）。
 */
export function isProductionCookieEnv(env: TokenEnvironment = process.env): boolean {
  const deployEnv = String(env.DEPLOYMENT_ENV ?? '').trim().toLowerCase();
  const nodeEnv = String(env.NODE_ENV ?? '').trim().toLowerCase();
  return deployEnv === 'production' || nodeEnv === 'production';
}

function isHttpsOrProxiedHttps(req?: CookieRequestLike): boolean {
  if (!req) return false;
  if (String(req.protocol ?? '').trim().toLowerCase() === 'https') return true;
  if (req.raw?.socket?.encrypted === true) return true;
  const xfp = req.headers?.['x-forwarded-proto'];
  const firstProto = (Array.isArray(xfp) ? xfp[0] : xfp ?? '').split(',')[0]?.trim().toLowerCase();
  return firstProto === 'https';
}

/**
 * 统一 Cookie Secure 后缀判定（PR-B Phase 2：收口 console/auth、embed 与 pad 三处口径）：
 *   - 生产环境（NODE_ENV=production 或 DEPLOYMENT_ENV=production）恒强制 '; Secure'；
 *   - HTTPS 直连或 HTTPS 反代（x-forwarded-proto: https）恒强制 '; Secure'；
 *   - 非生产纯 HTTP 默认 '; Secure'（fail-closed）；仅显式 AUTH_COOKIE_SECURE=false 时允许省略。
 */
export function cookieSecureSuffix(
  env: TokenEnvironment = process.env,
  req?: CookieRequestLike,
): string {
  if (isProductionCookieEnv(env) || isHttpsOrProxiedHttps(req)) {
    return '; Secure';
  }
  if (String(env.AUTH_COOKIE_SECURE ?? '').trim().toLowerCase() === 'false') {
    return '';
  }
  return '; Secure';
}

export function parseCookieValue(cookieHeader: string | undefined, cookieName: string): string {
  if (!cookieHeader) return '';
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    if (key !== cookieName) continue;
    try {
      return decodeURIComponent(part.slice(idx + 1).trim());
    } catch {
      return '';
    }
  }
  return '';
}
