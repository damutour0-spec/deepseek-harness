// P1-5 / P1-3c：Grant 第 5 能力维度 `knowledge`（契约 §2.2 / MKT 契约 §2.4 / D-04）。
//
// **接线状态（2026-11-27，Human 授权 B2）：MKT 权威实现已完成接线。**
//   - 唯一权威实现已移入 `governance/src/market/grant.ts`：
//     `KnowledgeCapability` / `normalizeKnowledgeCapabilities` / `canonicalKnowledgeCapabilities` /
//     `canonicalCapabilities`（五维、knowledge 非空才输出）/ `resolveRequestedCapabilities` / `capabilityDigestOf` /
//     `createGrantInTx` / `grantSnapshotForSession`。
//   - 本模块因此改为**委托 + 兼容层**：不再持有第二份 canonical/digest 实现，避免两套口径漂移。
//
// 冻结语义（契约 MF-14，测试锁定）：
//   - 元素形状 `{knowledgeId, version, contentDigest}`（与 `tools` 同构，contentDigest 可空）；
//   - **仅在 knowledge 非空时输出该键**：历史 Grant（P0 四维）的 `capabilityDigest` 必须逐字节不变；
//   - `id@version` 精确匹配，非法/未声明项 fail-closed（不静默补全）。
//
// 兼容保留（不再被 Session 签发路径使用）：
//   - `loadGrantKnowledgeCapabilities` / `attachGrantKnowledgeCapabilities`：P1-5 早期的 DELIV 只读投影。
//     `grantSnapshotForSession` 现在原生投影第五维，`session-store.ts` 已不再调用 attach；两个函数仅为
//     历史调用方/诊断脚本保留（`@deprecated`）。
//   - `assertGrantCapabilityDigestCompatible` / `assertGrantCapabilityDigest`：历史 digest 兼容自检入口。
import { digestContent } from '../compiler.js';
import {
  canonicalCapabilities,
  canonicalKnowledgeCapabilities,
  capabilityDigestOf,
  normalizeKnowledgeCapabilities,
  type AllowedCapabilities,
  type KnowledgeCapability,
} from '../market/grant.js';
import type { UsageGrantSnapshot } from './session-manifest.js';

export type { KnowledgeCapability } from '../market/grant.js';
export { canonicalKnowledgeCapabilities, normalizeKnowledgeCapabilities } from '../market/grant.js';

/** 五维能力（`knowledge` 可选；缺失/空 = 该 Grant 无 knowledge 能力）。 */
export type AllowedCapabilitiesWithKnowledge = AllowedCapabilities & { knowledge?: KnowledgeCapability[] };

/** `ref@version` 投影（DELIV `CapabilitySet.knowledge` 用 refs）。 */
export function knowledgeCapabilityRefs(input: unknown): string[] {
  return normalizeKnowledgeCapabilities(input).map((item) => `${item.knowledgeId}@${item.version}`);
}

/**
 * Grant 能力 canonical 输出：P0 四维 + **非空才出现**的 `knowledge`（委托 MKT 权威实现）。
 * 历史 Grant（无 knowledge）逐字节等于 P0 `canonicalCapabilities`（契约 MF-14 兼容锁定）。
 */
export function canonicalGrantCapabilities(input: Partial<AllowedCapabilitiesWithKnowledge>): Record<string, unknown> {
  return canonicalCapabilities(input) as unknown as Record<string, unknown>;
}

/** `capabilityDigest` 的 P1 口径：与 MKT `capabilityDigestOf` 完全同口径（历史 Grant 逐字节相等）。 */
export function grantCapabilityDigest(input: Partial<AllowedCapabilitiesWithKnowledge>): string {
  return digestContent(canonicalGrantCapabilities(input));
}

/** 兼容性自检：DB 行的 stored digest 是否可由 P1 canonical 复算。 */
export function assertGrantCapabilityDigestCompatible(row: { allowed_capabilities?: unknown; capability_digest?: unknown }): {
  compatible: boolean;
  computed: string;
  stored: string | null;
  knowledge: KnowledgeCapability[];
} {
  const source: AllowedCapabilitiesWithKnowledge = isObj(row?.allowed_capabilities)
    ? (row.allowed_capabilities as AllowedCapabilitiesWithKnowledge)
    : { skills: [], tools: [], contexts: [], dataScopes: [] };
  const computed = grantCapabilityDigest(source);
  const stored = nonEmpty(row?.capability_digest) ? String(row.capability_digest) : null;
  return {
    compatible: stored === null ? true : computed === stored,
    computed,
    stored,
    knowledge: canonicalKnowledgeCapabilities(Array.isArray(source.knowledge) ? source.knowledge : []),
  };
}

/**
 * 历史 digest 兼容断言：**P0 存储行必须仍能复算**。P1 行（含非空 knowledge）用 P1 口径。
 * 任一不成立 → 调用方 fail-closed（Grant 能力不可信，不得签发）。
 */
export function assertGrantCapabilityDigest(row: { allowed_capabilities?: unknown; capability_digest?: unknown }): void {
  const verdict = assertGrantCapabilityDigestCompatible(row);
  if (!verdict.compatible) {
    throw Object.assign(new Error('stored capabilityDigest no longer matches stored allowedCapabilities'), {
      status: 409,
      code: 'GRANT_APPROVAL_PAYLOAD_MISMATCH',
      details: { stored: verdict.stored, computed: verdict.computed },
    });
  }
}

const isObj = (value: unknown): value is Record<string, any> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

type QueryDb = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

/**
 * 只读投影：从权威 `market_grant` 行取 knowledge 能力 refs（`id@version`）。
 * 不写 market_* 表；Grant 缺失返回空数组。
 *
 * @deprecated P1-3c 起 `grantSnapshotForSession` 原生投影第五维，本函数仅为诊断/历史调用方保留。
 */
export async function loadGrantKnowledgeCapabilities(
  db: QueryDb,
  input: { tenantId: string; grantId: string },
): Promise<{ refs: string[]; capabilities: KnowledgeCapability[]; storedDigest: string | null }> {
  const row = (await db.query(
    'SELECT allowed_capabilities, capability_digest FROM market_grant WHERE grant_id=$1 AND tenant_id=$2',
    [input.grantId, input.tenantId],
  )).rows[0];
  if (!row) return { refs: [], capabilities: [], storedDigest: null };
  const source = isObj(row.allowed_capabilities) ? row.allowed_capabilities : {};
  const capabilities = canonicalKnowledgeCapabilities(Array.isArray((source as any).knowledge) ? (source as any).knowledge : []);
  return {
    refs: capabilities.map((item) => `${item.knowledgeId}@${item.version}`),
    capabilities,
    storedDigest: nonEmpty(row.capability_digest) ? String(row.capability_digest) : null,
  };
}

/**
 * 把 knowledge 维度并入 DELIV `UsageGrantSnapshot`（不改变其它字段）。
 * 非空才写 `allowedCapabilities.knowledge` → 无 knowledge 的历史会话形状不变。
 *
 * @deprecated P1-3c 起 `grantSnapshotForSession` 已原生输出 knowledge，Session 签发不需要本函数；
 *   仅为历史调用方与契约测试保留。
 */
export async function attachGrantKnowledgeCapabilities<T extends UsageGrantSnapshot>(
  db: QueryDb,
  snapshot: T,
): Promise<T> {
  if (!snapshot || typeof snapshot !== 'object') return snapshot;
  let refs: string[] = [];
  try {
    refs = (await loadGrantKnowledgeCapabilities(db, { tenantId: snapshot.tenantId, grantId: snapshot.grantId })).refs;
  } catch {
    // 读取失败不得「补全能力」：保持无 knowledge（fail-closed）。
    refs = [];
  }
  if (!refs.length) return snapshot;
  return {
    ...snapshot,
    allowedCapabilities: { ...(snapshot.allowedCapabilities ?? {}), knowledge: refs },
  };
}

/** 兼容常量：P0 的 `capabilityDigestOf` 与 P1 口径一致（供契约测试对照）。 */
export const P0_CAPABILITY_DIGEST_OF = capabilityDigestOf;
