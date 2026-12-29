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
