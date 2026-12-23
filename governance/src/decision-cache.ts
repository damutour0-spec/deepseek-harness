/**
 * EAAGP-003 S2 收尾项：Decision 缓存与 TTL（D-03 `cacheKey`／`cacheExpiresAt`；H-SEC-06）。
 *
 * 拍板依据（li 2026-11-17，`s0-contract-route-decision.md` §3.2）：
 *   - H6-1 普通只读最大 TTL：设计目标 ≤30s；未另拍板前按 30s 上限实现；
 *   - H6-2 必须每次重检的 Action／风险：R2／R3 与所有写／导出／执行动作**永不缓存**，
 *     只有普通只读（Action 注册表 risk ∈ {R0,R1}）允许短 TTL 缓存；
 *   - H6-3 撤权传播：在线目标 ≤5s —— 默认 TTL 5s，并提供按主体／租户的显式失效
 *     （`invalidateSubject`／`invalidateTenant`），撤权流程可立即踢掉缓存。
 *
 * 安全口径：
 *   - **只缓存 PERMIT**；DENY 永不缓存（避免「先拒绝后放开」的陈旧拒绝，也避免掩盖撤权）；
 *   - 只缓存 obligations 全为 false 且 `auditProfile=metadata` 的普通只读决定；
 *   - 列表／通配资源不缓存（filterScope 必须每次按当前身份下推，`pdp.ts` 的 pushdownFilterScope）；
 *   - 缓存键绑定 policyDigest、主体三版本（status／membership／role）、撤销 epoch 与 requestHash：
 *     任一变化都自然 miss，不需要跨模块协调；
 *   - 命中时**重新签发 decisionId／evaluatedAt**（Decision 证据逐请求唯一，`authorization_decisions.id`
 *     主键不会冲突），`cacheKey`／`cacheExpiresAt` 保留缓存来源，PEP 在 `environment.cacheHit` 记录命中。
 *
 * 模式（`AUTHZ_DECISION_CACHE_MODE`）：
 *   - `on`（默认）：命中即复用（受上述约束）；
 *   - `shadow`：只写入／统计，不复用（灰度期观察命中率与差异）；
 *   - `off`：完全不参与，Decision.cacheKey 恒为 null（一期口径）。
 * TTL（`AUTHZ_DECISION_CACHE_TTL_MS`）：默认 5s，硬上限 30s；非法值回退默认值。
 */
import { createHash } from 'node:crypto';
import { actionEntry } from './action-registry.js';
import { canonicalJson } from './compiler.js';
import type { AuthzDecision, AuthzPrincipal, DecisionCacheGrantKey, EvaluateInput } from './pdp.js';

export type { DecisionCacheGrantKey };

export const DECISION_CACHE_MODE_ENV = 'AUTHZ_DECISION_CACHE_MODE';
export const DECISION_CACHE_TTL_ENV = 'AUTHZ_DECISION_CACHE_TTL_MS';
export const DECISION_CACHE_DEFAULT_TTL_MS = 5_000;
/** H6-1：普通只读缓存上限 30s，配置不得突破。 */
export const DECISION_CACHE_MAX_TTL_MS = 30_000;
export const DECISION_CACHE_DEFAULT_MAX_ENTRIES = 5_000;

export type DecisionCacheMode = 'off' | 'shadow' | 'on';

export function decisionCacheMode(): DecisionCacheMode {
  const raw = String(process.env[DECISION_CACHE_MODE_ENV] ?? 'on').trim().toLowerCase();
  return raw === 'off' || raw === 'shadow' || raw === 'on' ? raw : 'on';
}

/** TTL 只允许收紧：参数 > 环境变量 > 默认；始终 clamp 到 (0, 30s]。 */
export function decisionCacheTtlMs(override?: number): number {
  const raw = typeof override === 'number' && Number.isFinite(override) && override > 0
    ? override
    : Number(process.env[DECISION_CACHE_TTL_ENV]);
  const value = Number.isFinite(raw) && raw > 0 ? raw : DECISION_CACHE_DEFAULT_TTL_MS;
  return Math.min(Math.floor(value), DECISION_CACHE_MAX_TTL_MS);
}

/** 缓存键版本：修改缓存输入集合时递增，避免旧进程／旧键混用。 */
export const DECISION_CACHE_KEY_VERSION = 'decision-cache-v2';

export interface DecisionCacheLookup {
  principal: AuthzPrincipal;
  input: EvaluateInput;
  policyDigest: string;
  /**
   * GAPC-P0-05：策略版本。`loadPolicySnapshot` 的 `policyVersion` 由 `policyDigest` 确定性派生
   * （`pol_<digest16>`），缺省时按同一规则回算，因此直接以 digest 调用的旧用例仍命中同一键。
   */
  policyVersion?: string | null;
  /** GAPC-P0-05：Grant 维度（tenant_id / grant_id / 当前 revocation_epoch / 状态 / revision / 期限）。 */
  grant?: DecisionCacheGrantKey | null;
}

export interface DecisionCacheStoredKeys {
  cacheKey: string;
  cacheExpiresAt: string;
}

type Entry = {
  key: string;
  subjectId: string;
  tenantId: string | null;
  policyDigest: string;
  grantId: string | null;
  grantTenantId: string | null;
  grantEpoch: number | null;
  decision: AuthzDecision;
  expiresAtMs: number;
};

const OBLIGATION_KEYS = ['approvalRequired', 'onlineRequired', 'leaseRequired', 'mfaRequired'] as const;

/**
 * 是否允许缓存该 Decision。任何一项不满足即不缓存（fail-closed）：
 *   PERMIT + R0/R1 已注册 Action + 无审批／在线／租约／MFA 义务 + metadata 审计档 + 非列表。
 */
export function isCacheableDecision(decision: AuthzDecision, input: EvaluateInput): boolean {
  if (!decision || decision.effect !== 'PERMIT') return false;
  const obligations = decision.obligations;
  if (!obligations || OBLIGATION_KEYS.some((key) => obligations[key] !== false)) return false;
  if (obligations.auditProfile !== 'metadata') return false;
  const entry = actionEntry(input.action);
  if (!entry || (entry.risk !== 'R0' && entry.risk !== 'R1')) return false;
  const resource = String(input.resource ?? '');
  if (input.list === true || resource.endsWith('*') || /\.list$/i.test(String(input.action))) return false;
  return true;
}

const revocationEpochs = new Map<string, number>();

/** 当前撤销 epoch（主体级）。撤权流程 bump 后，旧缓存键自然失效。 */
export function revocationEpochOf(subjectId: string): number {
  return revocationEpochs.get(subjectId) ?? 0;
}

function shortHash(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex').slice(0, 40);
}

/** 由 policyDigest 派生策略版本（与 `loadPolicySnapshot` 的 `pol_<digest16>` 同规则）。 */
function policyVersionOfDigest(policyDigest: string): string | null {
  if (typeof policyDigest !== 'string' || !policyDigest.startsWith('sha256:')) return null;
  const hex = policyDigest.slice('sha256:'.length);
  return hex.length >= 16 ? `pol_${hex.slice(0, 16)}` : null;
}

/**
 * 缓存键：身份三版本 + 主体撤销 epoch + 策略摘要/策略版本 + 动作／资源／范围 + 请求摘要
 * + GAPC-P0-05 Grant 维度（tenant_id / grant_id / revocation_epoch / 状态 / revision / 期限）。
 */
export function decisionCacheKey(lookup: DecisionCacheLookup): string {
  const { principal, input, policyDigest } = lookup;
  const tenantIds = Array.isArray(principal.tenantIds) ? [...principal.tenantIds].sort() : [];
  const grant = lookup.grant ?? null;
  return `dc_${shortHash({
    version: DECISION_CACHE_KEY_VERSION,
    kind: principal.kind,
    subjectId: principal.subjectId,
    tenantIds,
    selectedTenantId: input.selectedTenantId ?? principal.selectedTenantId ?? null,
    statusVersion: principal.statusVersion,
    membershipVersion: principal.membershipVersion,
    roleVersion: principal.roleVersion,
    revocationEpoch: revocationEpochOf(principal.subjectId),
    action: input.action,
    resource: input.resource,
    scope: input.scope ?? null,
    list: input.list === true,
    context: input.context ?? null,
    requestHash: input.requestHash,
    policyDigest,
    policyVersion: lookup.policyVersion ?? policyVersionOfDigest(policyDigest),
    grant: grant ? {
      tenantId: grant.tenantId,
      grantId: grant.grantId,
      revocationEpoch: grant.revocationEpoch,
      status: grant.status ?? null,
      revision: grant.revision ?? null,
      expiresAt: grant.expiresAt ?? null,
    } : null,
  })}`;
}

export interface DecisionCacheOptions {
  ttlMs?: number;
  maxEntries?: number;
  now?: () => number;
}

/**
 * 进程内 Decision 缓存。多副本部署时每副本独立失效；撤权必须走 `invalidateSubject`
 * （或依赖 TTL ≤5s）——与 H6-3 的在线窗口口径一致。
 */
export class DecisionCache {
  private readonly entries = new Map<string, Entry>();
  /** GAPC-P0-05：已观察到的 Grant 当前 epoch（`tenantId\u0000grantId` → epoch）。 */
  private readonly grantEpochs = new Map<string, number>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;
  private hits = 0;
  private misses = 0;
  private stores = 0;
  private evictions = 0;

  constructor(options: DecisionCacheOptions = {}) {
    this.ttlMs = decisionCacheTtlMs(options.ttlMs);
    this.maxEntries = Number.isInteger(options.maxEntries) && (options.maxEntries as number) > 0
      ? (options.maxEntries as number)
      : DECISION_CACHE_DEFAULT_MAX_ENTRIES;
    this.now = options.now ?? (() => Date.now());
  }

  get size(): number {
    return this.entries.size;
  }

  get stats(): { hits: number; misses: number; stores: number; evictions: number; size: number; ttlMs: number } {
    return { hits: this.hits, misses: this.misses, stores: this.stores, evictions: this.evictions, size: this.entries.size, ttlMs: this.ttlMs };
  }

  /** 命中返回缓存 Decision 的副本（decisionId／evaluatedAt 由调用方重签）；过期即视为 miss。 */
  lookup(lookup: DecisionCacheLookup): AuthzDecision | null {
    const key = decisionCacheKey(lookup);
    const entry = this.entries.get(key);
    if (!entry) {
      this.misses += 1;
      return null;
    }
    if (entry.expiresAtMs <= this.now()) {
      this.entries.delete(key);
      this.misses += 1;
      return null;
    }
    this.hits += 1;
    return { ...entry.decision };
  }

  /** 写入缓存；不可缓存时返回 null（Decision.cacheKey 保持 null）。 */
  store(lookup: DecisionCacheLookup & { decision: AuthzDecision }): DecisionCacheStoredKeys | null {
    if (!isCacheableDecision(lookup.decision, lookup.input)) return null;
    const key = decisionCacheKey(lookup);
    const expiresAtMs = this.now() + this.ttlMs;
    const cacheExpiresAt = new Date(expiresAtMs).toISOString();
    // 缓存副本带上来源键，命中方据此重签 decisionId 但保留 cacheKey／cacheExpiresAt（D-03）。
    const stamped: AuthzDecision = { ...lookup.decision, cacheKey: key, cacheExpiresAt };
    this.entries.set(key, {
      key,
      subjectId: lookup.principal.subjectId,
      tenantId: lookup.input.selectedTenantId ?? lookup.principal.selectedTenantId ?? null,
      policyDigest: lookup.policyDigest,
      grantId: lookup.grant?.grantId ?? null,
      grantTenantId: lookup.grant?.tenantId ?? null,
      grantEpoch: lookup.grant?.revocationEpoch ?? null,
      decision: stamped,
      expiresAtMs,
    });
    this.stores += 1;
    this.purgeExpired();
    this.enforceMaxEntries();
    return { cacheKey: key, cacheExpiresAt };
  }

  /** 主体级失效：bump 撤销 epoch 并清除该主体全部条目；返回清除条数。 */
  invalidateSubject(subjectId: string): number {
    const normalized = String(subjectId ?? '').trim();
    if (!normalized) return 0;
    revocationEpochs.set(normalized, revocationEpochOf(normalized) + 1);
    let removed = 0;
    for (const [key, entry] of this.entries) {
      if (entry.subjectId === normalized) {
        this.entries.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  /**
   * GAPC-P0-05：观察到权威 Grant 的当前 `revocation_epoch`。
   * 更大的 epoch 到达后丢弃该 `(tenant, grant)` 的更小 epoch 缓存条目（旧 ALLOW 不再可命中）；
   * 返回被清除的条目数。同一/更小 epoch 不降级、不清除。
   */
  observeGrant(grant: { tenantId?: string | null; grantId: string; revocationEpoch: number }): number {
    const grantId = typeof grant?.grantId === 'string' ? grant.grantId.trim() : '';
    const epoch = Number(grant?.revocationEpoch);
    if (!grantId || !Number.isInteger(epoch)) return 0;
    const tenantId = typeof grant?.tenantId === 'string' && grant.tenantId.trim() ? grant.tenantId.trim() : null;
    const registryKey = `${tenantId ?? ''}\u0000${grantId}`;
    const seen = this.grantEpochs.get(registryKey);
    if (seen !== undefined && epoch <= seen) return 0;
    this.grantEpochs.set(registryKey, epoch);
    let removed = 0;
    for (const [key, entry] of this.entries) {
      if (entry.grantId !== grantId) continue;
      if (tenantId !== null && entry.grantTenantId !== tenantId) continue;
      if ((entry.grantEpoch ?? -1) < epoch) {
        this.entries.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  /** GAPC-P0-05：显式撤权/事件驱动失效（按 grant_id，可选 tenant 收窄）；返回清除条数。 */
  invalidateGrant(grantId: string, tenantId?: string | null): number {
    const normalizedGrant = typeof grantId === 'string' ? grantId.trim() : '';
    if (!normalizedGrant) return 0;
    const normalizedTenant = typeof tenantId === 'string' && tenantId.trim() ? tenantId.trim() : null;
    let removed = 0;
    for (const [key, entry] of this.entries) {
      if (entry.grantId !== normalizedGrant) continue;
      if (normalizedTenant !== null && entry.grantTenantId !== normalizedTenant) continue;
      this.entries.delete(key);
      removed += 1;
    }
    return removed;
  }

  /** 已观察到的 Grant epoch（测试/诊断用；未观察过返回 null）。 */
  grantEpochObserved(grantId: string, tenantId?: string | null): number | null {
    const normalizedGrant = typeof grantId === 'string' ? grantId.trim() : '';
    if (!normalizedGrant) return null;
    const normalizedTenant = typeof tenantId === 'string' && tenantId.trim() ? tenantId.trim() : null;
    return this.grantEpochs.get(`${normalizedTenant ?? ''}\u0000${normalizedGrant}`) ?? null;
  }

  /** 租户级失效：清除该租户（selectedTenantId）的全部条目。 */
  invalidateTenant(tenantId: string): number {
    const normalized = String(tenantId ?? '').trim();
    if (!normalized) return 0;
    let removed = 0;
    for (const [key, entry] of this.entries) {
      if (entry.tenantId === normalized) {
        this.entries.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  /** 策略版本变更／全量撤权：清空所有条目（缓存键也绑定 policyDigest，双保险）。 */
  invalidateAll(): void {
    this.entries.clear();
  }

  private purgeExpired(): void {
    const current = this.now();
    for (const [key, entry] of this.entries) {
      if (entry.expiresAtMs <= current) this.entries.delete(key);
    }
  }

  private enforceMaxEntries(): void {
    while (this.entries.size > this.maxEntries) {
      // Map 保留插入顺序：淘汰最早写入的条目（近似 FIFO；被频繁命中的条目通常还在 TTL 内）。
      const oldest = this.entries.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
      this.evictions += 1;
    }
  }
}

/** 路由 PEP 的进程级缓存实例（`pep.ts` 单例）；`AUTHZ_DECISION_CACHE_MODE=off` 时不创建。 */
let routeCache: DecisionCache | null = null;

export function routeDecisionCache(): DecisionCache | null {
  if (decisionCacheMode() === 'off') return null;
  routeCache ??= new DecisionCache();
  return routeCache;
}

/** 测试／撤权流程用：重置进程级实例（不改变 epoch 记录）。 */
export function resetRouteDecisionCache(): void {
  routeCache = null;
}

/** shadow 模式下只写不复用；on 模式复用。 */
export function decisionCacheServeEnabled(mode: DecisionCacheMode = decisionCacheMode()): boolean {
  return mode === 'on';
}

/** shadow 模式包装：store 照常写入（用于观察命中率与证据），lookup 恒 miss，绝不影响准入。 */
const shadowCache: import('./pdp.js').DecisionCacheLike = {
  lookup: () => null,
  store: (input) => routeDecisionCache()?.store(input) ?? null,
  observeGrant: (grant) => { routeDecisionCache()?.observeGrant(grant); },
};

/** 路由 PEP 按模式取缓存：off → null；shadow → 只写；on → 读写。 */
export function routeDecisionCacheForMode(): import('./pdp.js').DecisionCacheLike | null {
  const mode = decisionCacheMode();
  if (mode === 'off') return null;
  if (mode === 'shadow') return shadowCache;
  return routeDecisionCache();
}
