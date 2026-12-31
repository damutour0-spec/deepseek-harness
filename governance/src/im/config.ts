/**
 * PR-B Phase 1：IM 适配器配置、默认 OFF 开关、Kill-Switch 与 Fail-Closed 启动校验。
 *
 * 严格隔离：
 *   - IM_ADAPTER_ENABLED 默认 false（总 Kill-Switch）
 *   - IM_OUTBOX_NOTIFIER_ENABLED 默认 false，与 OUTBOX_DELIVERY_ENABLED 完全解耦
 *   - IM_PROVIDERS_ENABLED 默认 ""（空集 fail-closed）
 */
import { readFileSync } from 'node:fs';
import { IM_PROVIDER_PRIORITY, type ImProviderId } from './types.js';

export type ImEnv = Record<string, string | undefined>;

export interface ImKeyRingEntry {
  kid: string;
  secretHex: string;
  status: 'active' | 'verify-only' | 'revoked';
}

export interface ImResolvedConfig {
  enabled: boolean;
  outboxNotifierEnabled: boolean;
  enabledProviders: ImProviderId[];
  internalBaseUrl: string;
  linkTtlSeconds: number;
  tenantPolicyMode: 'deny-by-default';
  timeoutMs: number;
  maxRetries: number;
  linkSigningKeys: ImKeyRingEntry[];
  uidBindingKeys: ImKeyRingEntry[];
}

export const IM_DEFAULT_LINK_TTL_SECONDS = 900;
export const IM_MAX_LINK_TTL_SECONDS = 3600;
export const IM_DEFAULT_TIMEOUT_MS = 5000;
export const IM_MAX_TIMEOUT_MS = 10000;
export const IM_DEFAULT_MAX_RETRIES = 5;

export const IM_WECOM_ENABLED_ENV = 'IM_WECOM_ENABLED';
export const IM_DINGTALK_ENABLED_ENV = 'IM_DINGTALK_ENABLED';
export const IM_FEISHU_ENABLED_ENV = 'IM_FEISHU_ENABLED';
export const IM_WECOM_KILL_SWITCH_ENV = 'IM_WECOM_KILL_SWITCH';
export const IM_DINGTALK_KILL_SWITCH_ENV = 'IM_DINGTALK_KILL_SWITCH';
export const IM_FEISHU_KILL_SWITCH_ENV = 'IM_FEISHU_KILL_SWITCH';

const boolFlag = (value: string | undefined): boolean =>
  String(value ?? 'false').trim().toLowerCase() === 'true';

export function isImAdapterEnabled(env: ImEnv = process.env): boolean {
  return boolFlag(env.IM_ADAPTER_ENABLED);
}

/**
 * PR-B Phase 2.5（I-a 全层严格默认 OFF 守卫）：单平台独立默认 OFF 开关与 Kill-Switch。
 *   - wecom（第一）：必须 IM_ADAPTER_ENABLED=true && IM_WECOM_ENABLED=true && IM_WECOM_KILL_SWITCH!=true；
 *   - dingtalk（第二）：必须 IM_ADAPTER_ENABLED=true && IM_DINGTALK_ENABLED=true && IM_DINGTALK_KILL_SWITCH!=true；
 *   - feishu（第三）：必须 IM_ADAPTER_ENABLED=true && IM_FEISHU_ENABLED=true && IM_FEISHU_KILL_SWITCH!=true。
 */
export function isImProviderEnabled(provider: ImProviderId, env: ImEnv = process.env): boolean {
  if (!isImAdapterEnabled(env)) return false;
  if (provider === 'wecom') {
    return boolFlag(env[IM_WECOM_ENABLED_ENV]) && !boolFlag(env[IM_WECOM_KILL_SWITCH_ENV]);
  }
  if (provider === 'dingtalk') {
    return boolFlag(env[IM_DINGTALK_ENABLED_ENV]) && !boolFlag(env[IM_DINGTALK_KILL_SWITCH_ENV]);
  }
  if (provider === 'feishu') {
    return boolFlag(env[IM_FEISHU_ENABLED_ENV]) && !boolFlag(env[IM_FEISHU_KILL_SWITCH_ENV]);
  }
  return false;
}

/** B-05：独立于 OUTBOX_DELIVERY_ENABLED；仅当 IM_ADAPTER_ENABLED=true && IM_OUTBOX_NOTIFIER_ENABLED=true 时生效。 */
export function isImOutboxNotifierEnabled(env: ImEnv = process.env): boolean {
  return isImAdapterEnabled(env) && boolFlag(env.IM_OUTBOX_NOTIFIER_ENABLED);
}

export function parseEnabledImProviders(raw: string | undefined, env?: ImEnv): ImProviderId[] {
  const valid = new Set<string>(IM_PROVIDER_PRIORITY);
  const requested = new Set(
    String(raw ?? '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter((s) => valid.has(s)),
  );
  // 保持 Owner OQ-08 修订后的确定性优先级顺序：wecom -> dingtalk -> feishu
  // 若传入 env，额外执行各平台独立默认 OFF 开关与 Kill-Switch 门禁
  return IM_PROVIDER_PRIORITY.filter((p) => requested.has(p) && (!env || isImProviderEnabled(p, env)));
}

function parseKeyRingJson(rawJson: string, label: string): ImKeyRingEntry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error(`${label} is not valid JSON`);
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error(`${label} must be a non-empty JSON array of key entries`);
  }
  const seen = new Set<string>();
  const out: ImKeyRingEntry[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') throw new Error(`${label} contains an invalid entry`);
    const rec = item as Record<string, unknown>;
    const kid = typeof rec.kid === 'string' ? rec.kid.trim() : '';
    const secretHex = typeof rec.secretHex === 'string' ? rec.secretHex.trim() : '';
    const status = rec.status;
    if (!kid || seen.has(kid)) throw new Error(`${label} has missing or duplicate kid`);
    if (!/^[0-9a-fA-F]{64,}$/.test(secretHex)) {
      throw new Error(`${label}[${kid}] secretHex must be >= 32 bytes (64+ hex chars)`);
    }
    if (status !== 'active' && status !== 'verify-only' && status !== 'revoked') {
      throw new Error(`${label}[${kid}] has invalid status`);
    }
    seen.add(kid);
    out.push({ kid, secretHex, status });
  }
  return out;
}

export function loadImKeyRing(
  filePath: string | undefined,
  inlineJson: string | undefined,
  label: string,
): ImKeyRingEntry[] {
  if (filePath && filePath.trim()) {
    const content = readFileSync(filePath.trim(), 'utf8');
    return parseKeyRingJson(content, label);
  }
  if (inlineJson && inlineJson.trim()) {
    return parseKeyRingJson(inlineJson.trim(), label);
  }
  throw new Error(`${label} is required when IM_ADAPTER_ENABLED=true`);
}

function validateHttpsInternalBaseUrl(raw: string | undefined): string {
  const value = String(raw ?? '').trim().replace(/\/+$/, '');
  if (!value) throw new Error('IM_INTERNAL_BASE_URL is required when IM_ADAPTER_ENABLED=true');
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('IM_INTERNAL_BASE_URL must be a valid HTTPS URL');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('IM_INTERNAL_BASE_URL must use HTTPS');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('IM_INTERNAL_BASE_URL must not contain credentials, query, or fragment');
  }
  return value;
}

function boundedInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw.trim());
  if (!Number.isInteger(n) || n < min || n > max) return fallback;
  return n;
}

/**
 * 启用 IM 时的 fail-closed 配置校验（E1-IM-02）。
 * 关闭态直接返回安全停用视图，不读取任何密钥文件。
 */
export function resolveAndAssertImConfig(env: ImEnv = process.env): ImResolvedConfig {
  const enabled = isImAdapterEnabled(env);
  if (!enabled) {
    return {
      enabled: false,
      outboxNotifierEnabled: false,
      enabledProviders: [],
      internalBaseUrl: '',
      linkTtlSeconds: IM_DEFAULT_LINK_TTL_SECONDS,
      tenantPolicyMode: 'deny-by-default',
      timeoutMs: IM_DEFAULT_TIMEOUT_MS,
      maxRetries: IM_DEFAULT_MAX_RETRIES,
      linkSigningKeys: [],
      uidBindingKeys: [],
    };
  }

  const internalBaseUrl = validateHttpsInternalBaseUrl(env.IM_INTERNAL_BASE_URL);
  const linkSigningKeys = loadImKeyRing(
    env.IM_LINK_SIGNING_KEYS_FILE,
    env.IM_LINK_SIGNING_KEYS_JSON,
    'IM_LINK_SIGNING_KEYS_FILE',
  );
  if (!linkSigningKeys.some((k) => k.status === 'active')) {
    throw new Error('IM_LINK_SIGNING_KEYS_FILE must have at least one active key');
  }
  const uidBindingKeys = loadImKeyRing(
    env.IM_UID_BINDING_KEYS_FILE,
    env.IM_UID_BINDING_KEYS_JSON,
    'IM_UID_BINDING_KEYS_FILE',
  );
  if (!uidBindingKeys.some((k) => k.status === 'active')) {
    throw new Error('IM_UID_BINDING_KEYS_FILE must have at least one active key');
  }

  return {
    enabled: true,
    outboxNotifierEnabled: isImOutboxNotifierEnabled(env),
    enabledProviders: parseEnabledImProviders(env.IM_PROVIDERS_ENABLED, env),
    internalBaseUrl,
    linkTtlSeconds: boundedInt(env.IM_LINK_TTL_SECONDS, IM_DEFAULT_LINK_TTL_SECONDS, 60, IM_MAX_LINK_TTL_SECONDS),
    tenantPolicyMode: 'deny-by-default',
    timeoutMs: boundedInt(env.IM_HTTP_TIMEOUT_MS, IM_DEFAULT_TIMEOUT_MS, 500, IM_MAX_TIMEOUT_MS),
    maxRetries: boundedInt(env.IM_HTTP_MAX_RETRIES, IM_DEFAULT_MAX_RETRIES, 1, 10),
    linkSigningKeys,
    uidBindingKeys,
  };
}
