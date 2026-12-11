import { createHmac, timingSafeEqual } from 'node:crypto';

type TokenEnvironment = Record<string, string | undefined>;
type TokenOptions = { now?: number; ttlSeconds?: number; env?: TokenEnvironment };

function signature(body: string, secret: string): string {
  return createHmac('sha256', secret).update(body).digest('base64url');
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
  const payload = {
    sub: userId,
    iat: now,
    nbf: now,
    exp: now + (options.ttlSeconds ?? Number(env.AUTH_TOKEN_TTL_SECONDS ?? 3600)),
    iss: env.AUTH_TOKEN_ISSUER ?? 'mfg-governance',
    aud: env.AUTH_TOKEN_AUDIENCE ?? 'mfg-console',
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${signature(body, secret(env))}`;
}

export function verifyToken(token: string, options: TokenOptions = {}): Record<string, unknown> | null {
  try {
    const env = options.env ?? process.env;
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
    if (payload.aud !== (env.AUTH_TOKEN_AUDIENCE ?? 'mfg-console')) return null;
    return payload;
  } catch {
    return null;
  }
}
