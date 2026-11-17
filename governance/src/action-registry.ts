/**
 * Canonical Action 解析（EAAGP-003 S0 D-05 / D-07；依据 `.tasks/review/EAAGP-003/s0-contract-route-decision.md` §3.3）。
 *
 * D-05：`/authz/check` 自 S2 起强制 Action 注册校验 —— 未注册 403 `ACTION_NOT_REGISTERED`，
 *   歧义别名 403 `ACTION_ALIAS_AMBIGUOUS`。本文件提供解析器；`policy.ts` 负责 HTTP 口径与
 *   shadow／enforce 开关（`AUTHZ_ACTION_REGISTRY_ENFORCE`，默认 shadow，见 policy.ts 注释）。
 * D-07：审计只写 canonical Action；别名只在边界转换（`canonicalActionOf`），
 *   权限点匹配也在这里做别名归一，避免调用方持有别名时被判越权。
 *
 * 数据来源：`action-registry.data.ts` 是 `.tasks/review/EAAGP-003/action-registry.json` 的自动快照
 *   （运行时不读 `.tasks/`；`test/action-registry.test.mjs` 校验两者一致）。
 * 注册表 `status` 仍是 `proposed`：本模块只做「是否登记／是否歧义／是否退役」判定，
 *   不因注册表整体状态放行或拒绝任何动作。
 */
import { ACTION_REGISTRY_DATA, type ActionRegistryEntryData } from './action-registry.data.js';

export type ActionDomain = 'ast' | 'rbr' | 'sec' | 'mkt' | 'fleet' | 'run' | 'kcx' | 'dsh';
export type ActionRisk = 'R0' | 'R1' | 'R2' | 'R3';
export type ActionStatus = 'active' | 'deprecated';

export interface CanonicalAction extends Omit<ActionRegistryEntryData, 'domain' | 'risk' | 'status'> {
  domain: ActionDomain;
  risk: ActionRisk;
  status: ActionStatus;
}

export const ACTION_REGISTRY_SCHEMA_VERSION = ACTION_REGISTRY_DATA.schemaVersion;
export const ACTION_REGISTRY_ID = ACTION_REGISTRY_DATA.registryId;
export const ACTION_REGISTRY_STATUS = ACTION_REGISTRY_DATA.status;
export const ACTION_ALIAS_VERSION = ACTION_REGISTRY_DATA.aliasVersion;

/** 目标 canonical Action 形状（与 `data-contracts.schema.json` 的 decision.action 同正则）。 */
export const ACTION_NAME_PATTERN = /^(ast|rbr|sec|mkt|fleet|run|kcx|dsh)\.[a-z0-9]+\.[a-z0-9]+$/;

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

export const CANONICAL_ACTIONS: ReadonlyMap<string, CanonicalAction> = new Map(
  ACTION_REGISTRY_DATA.actions.map((item) => [item.action, item as CanonicalAction]),
);

/** alias → canonical 候选（同一 alias 出现在多个 Action 时为多候选；canonical 名本身不进入索引）。 */
export const ACTION_ALIAS_INDEX: ReadonlyMap<string, readonly string[]> = (() => {
  const index = new Map<string, string[]>();
  for (const item of ACTION_REGISTRY_DATA.actions) {
    for (const alias of item.aliases ?? []) {
      const list = index.get(alias) ?? [];
      if (!list.includes(item.action)) list.push(item.action);
      index.set(alias, list);
    }
  }
  return index;
})();

/** 设计包显式登记的歧义别名（`ambiguousAliases`）；优先级高于 alias 索引。 */
export const AMBIGUOUS_ALIASES: Readonly<Record<string, readonly string[]>> = Object.freeze(
  Object.fromEntries(Object.entries(ACTION_REGISTRY_DATA.ambiguousAliases ?? {}).map(([alias, list]) => [alias, Object.freeze([...list])])),
);

export type ActionResolution =
  | { kind: 'canonical'; action: string; entry: CanonicalAction }
  | { kind: 'alias'; action: string; alias: string; entry: CanonicalAction }
  | { kind: 'ambiguous'; action: string; alias: string; candidates: readonly string[] }
  | { kind: 'unregistered'; action: string };

/**
 * 解析调用方自报的 Action：
 *   - 精确命中 canonical → `canonical`（不因它同时被登记为别名而降级）；
 *   - 命中唯一别名 → `alias`，`action` 为 canonical（审计/求值只用这个值）；
 *   - 命中歧义别名（显式 `ambiguousAliases` 或多候选）→ `ambiguous`；
 *   - 未登记 → `unregistered`（调用方必须按未注册处理，不得静默求值）。
 */
export function resolveAction(raw: unknown): ActionResolution {
  const action = typeof raw === 'string' ? raw.trim() : '';
  if (!action) return { kind: 'unregistered', action: '' };
  const canonical = CANONICAL_ACTIONS.get(action);
  if (canonical) return { kind: 'canonical', action, entry: canonical };
  const declared = AMBIGUOUS_ALIASES[action];
  if (declared && declared.length > 0) return { kind: 'ambiguous', action, alias: action, candidates: declared };
  const candidates = ACTION_ALIAS_INDEX.get(action);
  if (candidates && candidates.length === 1) {
    const entry = CANONICAL_ACTIONS.get(candidates[0])!;
    return { kind: 'alias', action: entry.action, alias: action, entry };
  }
  if (candidates && candidates.length > 1) return { kind: 'ambiguous', action, alias: action, candidates };
  return { kind: 'unregistered', action };
}

/** canonical 或唯一别名 → canonical 字符串；歧义／未注册 → null（边界转换用，D-07）。 */
export function canonicalActionOf(raw: unknown): string | null {
  const resolved = resolveAction(raw);
  return resolved.kind === 'canonical' || resolved.kind === 'alias' ? resolved.action : null;
}

export function isRegisteredAction(raw: unknown): boolean {
  const resolved = resolveAction(raw);
  return resolved.kind === 'canonical' || resolved.kind === 'alias';
}

/** 退役 Action（`status=deprecated`）：解析成功但不得用于新写入口；策略见 implementation-slices.md。 */
export function isDeprecatedAction(raw: unknown): boolean {
  const resolved = resolveAction(raw);
  return (resolved.kind === 'canonical' || resolved.kind === 'alias') && resolved.entry.status === 'deprecated';
}

export function actionEntry(raw: unknown): CanonicalAction | null {
  const resolved = resolveAction(raw);
  return resolved.kind === 'canonical' || resolved.kind === 'alias' ? resolved.entry : null;
}

/**
 * 权限点匹配（D-07 边界别名归一）：调用方 `permissions` 里既可能是 canonical，也可能是旧别名
 * （如 `mkt.resource.revoke.request` / `sec.resource.revoke.approve`）。匹配前先归一到 canonical，
 * 再与目标 canonical 比较；歧义或不认识的串不参与匹配（fail-closed）。
 */
export function permissionGrantsAction(permissions: readonly unknown[] | undefined, canonical: string): boolean {
  if (!isNonEmptyString(canonical)) return false;
  const target = canonicalActionOf(canonical) ?? canonical.trim();
  for (const raw of permissions ?? []) {
    if (!isNonEmptyString(raw)) continue;
    if (raw.trim() === target) return true;
    if (canonicalActionOf(raw) === target) return true;
  }
  return false;
}

/** 列出注册表中引用某 canonical Action 的全部别名（审计 / 文档用）。 */
export function aliasesOfAction(canonical: string): readonly string[] {
  return ACTION_REGISTRY_DATA.actions.find((item) => item.action === canonical)?.aliases ?? [];
}
