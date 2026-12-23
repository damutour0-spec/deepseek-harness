// P11-139 local lab helpers. Lab only. Does not change product behavior.
import { createHmac, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const repoRoot = resolve(here, '../../../..');
export const labTmp = resolve(repoRoot, '.tmp/p11-139-lab');
export const evidenceRoot = resolve(repoRoot, '.tasks/in-progress/P11-UI-SMOKE');

export const LAB_NONCE = 'LAB_NONCE_SENTINEL';
export const PG_PORT = 55473;
export const GOV_PORT = 34445;
export const PROXY_PORT = 34446;
export const VITE_PORT = 5173;

export function digest(char) {
  return `sha256:${String(char).repeat(64)}`;
}

export function issueHumanToken(userId, secret, ttlSeconds = 6 * 3600) {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    sub: userId,
    iat: now,
    nbf: now,
    exp: now + ttlSeconds,
    iss: 'mfg-governance',
    aud: 'mfg-console',
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function randomSecret() {
  return randomBytes(48).toString('base64url');
}

export function findOpenssl() {
  const candidates = [
    'openssl',
    'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
    'C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe',
  ];
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ['version'], { encoding: 'utf8' });
    if (probe.status === 0) return candidate;
  }
  throw new Error('openssl was not found; the lab CA cannot be created');
}

export function openssl(bin, args, cwd) {
  const result = spawnSync(bin, args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`openssl ${args[0]} failed: ${(result.stderr || result.stdout || '').slice(-800)}`);
  }
  return result.stdout || '';
}

export function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (key === 'nonce' || /Nonce$/.test(key) || key.toLowerCase() === 'nonce') out[key] = '[REDACTED_NONCE]';
      else out[key] = redact(item);
    }
    return out;
  }
  if (typeof value === 'string') return value.split(LAB_NONCE).join('[REDACTED_NONCE]');
  return value;
}

export function assertLocalDatabaseUrl(databaseUrl) {
  const url = new URL(databaseUrl);
  const host = url.hostname.toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost') {
    throw new Error(`refusing non-local database host ${host}; this lab does not touch remote or production databases`);
  }
  if (url.port === '5432') {
    throw new Error('refusing database port 5432 so this lab cannot attach to a default local Postgres');
  }
}

export function chromePath() {
  const fromEnv = process.env.CHROME_PATH;
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error('Chrome was not found; set CHROME_PATH');
}
