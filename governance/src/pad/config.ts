/**
 * PR-B Phase 1（B-06 / Kill-Switch）：/pad 配置、默认 OFF 开关与 Ed25519 密钥环加载。
 */
import { readFileSync } from 'node:fs';
import type { PadQrSigningKeyConfig, PadQrTrustedPublicKey } from './types.js';

export type PadEnv = Record<string, string | undefined>;

export const PAD_ENABLED_ENV = 'PAD_ENABLED';
export const PAD_WORKSTATION_ENHANCED_ENV = 'PAD_WORKSTATION_ENHANCED_ENABLED';
export const PAD_SESSION_MAX_TTL_SECONDS = 8 * 3600; // 8h 硬上限
export const PAD_SESSION_IDLE_TIMEOUT_SECONDS = 30 * 60; // 30m 空闲超时
export const PAD_QR_DEFAULT_TTL_SECONDS = 300;
export const PAD_QR_MAX_TTL_SECONDS = 900;
export const PAD_QR_MAX_BYTES = 1024;
export const PAD_QR_CLOCK_SKEW_SECONDS = 30;
export const PAD_RATE_LIMIT_PER_MIN = 30;
export const PAD_IDEMPOTENCY_TTL_SECONDS = 30;

export function isPadEnabled(env: PadEnv = process.env): boolean {
  return String(env[PAD_ENABLED_ENV] ?? 'false').trim().toLowerCase() === 'true';
}

/** PR-B Phase 2：/pad 工位交互增强独立开关（默认 OFF；关闭立即回落 Phase 1 基础工位态）。 */
export function isPadWorkstationEnhancedEnabled(env: PadEnv = process.env): boolean {
  return isPadEnabled(env) && String(env[PAD_WORKSTATION_ENHANCED_ENV] ?? 'false').trim().toLowerCase() === 'true';
}

export function padDagEngine(env: PadEnv = process.env): 'builtin' | 'pr-a' {
  const raw = String(env.PAD_DAG_ENGINE ?? 'builtin').trim().toLowerCase();
  return raw === 'pr-a' ? 'pr-a' : 'builtin';
}

export function loadPadQrSigningKey(env: PadEnv = process.env): PadQrSigningKeyConfig {
  const kid = String(env.PAD_QR_SIGNING_KID ?? 'pad-qr-k1').trim();
  if (env.PAD_QR_SIGNING_PRIVATE_KEY_FILE && env.PAD_QR_SIGNING_PRIVATE_KEY_FILE.trim()) {
    const privateKeyPem = readFileSync(env.PAD_QR_SIGNING_PRIVATE_KEY_FILE.trim(), 'utf8').trim();
    if (!privateKeyPem) throw new Error('PAD_QR_SIGNING_PRIVATE_KEY_FILE is empty');
    return { kid, privateKeyPem };
  }
  if (env.PAD_QR_SIGNING_PRIVATE_KEY_PEM && env.PAD_QR_SIGNING_PRIVATE_KEY_PEM.trim()) {
    return { kid, privateKeyPem: env.PAD_QR_SIGNING_PRIVATE_KEY_PEM.trim() };
  }
  throw new Error('PAD_QR_SIGNING_PRIVATE_KEY_FILE is not configured');
}

export function loadPadQrTrustedPublicKeys(env: PadEnv = process.env): PadQrTrustedPublicKey[] {
  let rawJson = '';
  if (env.PAD_QR_TRUSTED_PUBLIC_KEYS_FILE && env.PAD_QR_TRUSTED_PUBLIC_KEYS_FILE.trim()) {
    rawJson = readFileSync(env.PAD_QR_TRUSTED_PUBLIC_KEYS_FILE.trim(), 'utf8').trim();
  } else if (env.PAD_QR_TRUSTED_PUBLIC_KEYS_JSON && env.PAD_QR_TRUSTED_PUBLIC_KEYS_JSON.trim()) {
    rawJson = env.PAD_QR_TRUSTED_PUBLIC_KEYS_JSON.trim();
  } else {
    throw new Error('PAD_QR_TRUSTED_PUBLIC_KEYS_FILE is not configured');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('PAD_QR_TRUSTED_PUBLIC_KEYS is not valid JSON');
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error('PAD_QR_TRUSTED_PUBLIC_KEYS must be a non-empty array');
  }
  const out: PadQrTrustedPublicKey[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') throw new Error('invalid public key entry');
    const rec = item as Record<string, unknown>;
    const kid = typeof rec.kid === 'string' ? rec.kid.trim() : '';
    const publicKeyPem = typeof rec.publicKeyPem === 'string' ? rec.publicKeyPem.trim() : '';
    const status = rec.status;
    if (!kid || !publicKeyPem || (status !== 'active' && status !== 'verify-only' && status !== 'revoked')) {
      throw new Error('invalid PAD_QR_TRUSTED_PUBLIC_KEYS entry');
    }
    out.push({ kid, publicKeyPem, status });
  }
  return out;
}

/** 解析允许签发 QR 的已登记 mTLS MES 服务 → 允许租户集合映射。 */
export function loadPadQrMesServices(env: PadEnv = process.env): Record<string, string[]> {
  const raw = String(env.PAD_QR_MES_SERVICES_JSON ?? '').trim();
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
