// P1-5：Grant 第 5 能力维度 `knowledge`（契约 §2.2 / MKT 契约 §2.4 / D-04）。
//
// 冻结语义：
//   - 元素形状 `{knowledgeId, version, contentDigest}`（与 `tools` 同构，contentDigest 可空）；
//   - **仅在 knowledge 非空时输出该键**：历史 Grant（P0 四维）的 `capabilityDigest` 必须逐字节不变；
//   - `canonicalCapabilities` 的既有四维规范化/排序/去重语义完全复用 `market/grant.ts`，本模块只做「追加 + 门」，
//     不复制、不改写 P0 实现。
//
// 为什么落在这里（而不是 `market/grant.ts`）：P1-5 的可改目录限定在 `governance/src/delivery/**`，
// `market/**` 属 MKT 所有权。本模块因此：
//   1) 提供 canonical/digest 兼容实现（历史 digest 锁定可被契约测试直接验证）；
//   2) 以**只读** SQL 把 `market_grant.allowed_capabilities.knowledge` 投影进 DELIV 的 `UsageGrantSnapshot`
//      （`grantSnapshotForSession` 当前只投影四维，文件受所有权限制不能改）；
//   3) 待 MKT 所有者把 knowledge 维度接入 `canonicalCapabilities` / `resolveRequestedCapabilities` / Grant 创建入口后，
//      本模块的 attach 可删（见实施注记 §8 偏差 1）。
import { digestContent } from '../compiler.js';
import {
  canonicalCapabilities,
  capabilityDigestOf,
  type AllowedCapabilities,
} from '../market/grant.js';
import type { UsageGrantSnapshot } from './session-manifest.js';

export type KnowledgeCapability = {
  knowledgeId: string;
  version: string;
  contentDigest: string | null;
};

export type AllowedCapabilitiesWithKnowledge = AllowedCapabilities & { knowledge?: KnowledgeCapability[] };

const DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
const isObj = (value: unknown): value is Record<string, any> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

function digestOrNull(value: unknown): string | null {
  return typeof value === 'string' && DIGEST_RE.test(value) ? value : null;
}

function parseRef(value: string): { ref: string; version: string } | null {
  const at = value.lastIndexOf('@');
  if (at <= 0 || at === value.length - 1) return null;
  return { ref: value.slice(0, at).trim(), version: value.slice(at + 1).trim() };
}

/**
 * 规范化 knowledge 能力：接受对象（`{knowledgeId|assetId, version, contentDigest}`）或 `id@version` 字符串。
 * 非法项丢弃（fail-closed：坏数据不能让会话获得未声明的能力，也不能因一行脏数据阻断历史 Grant）。
 */
export function normalizeKnowledgeCapabilities(raw: unknown): KnowledgeCapability[] {
  if (!Array.isArray(raw)) return [];
  const out: KnowledgeCapability[] = [];
  for (const item of raw) {
    if (isObj(item)) {
      const knowledgeId = nonEmpty(item.knowledgeId) ? item.knowledgeId.trim()
        : nonEmpty(item.assetId) ? item.assetId.trim()
          : nonEmpty(item.ref) ? item.ref.trim() : '';
      const version = nonEmpty(item.version) ? item.version.trim() : '';
      if (!knowledgeId || !version) continue;
      out.push({
        knowledgeId,
        version,
        contentDigest: digestOrNull(item.contentDigest ?? item.digest),
      });
      continue;
    }
    if (typeof item === 'string') {
      const parsed = parseRef(item);
      if (!parsed) continue;
      out.push({ knowledgeId: parsed.ref, version: parsed.version, contentDigest: null });
    }
  }
  return canonicalKnowledgeCapabilities(out);
}

/** 集合语义：按 `knowledgeId@version` 去重 + 确定性排序（与 `canonicalCapabilities` 同口径）。 */
export function canonicalKnowledgeCapabilities(input: readonly KnowledgeCapability[]): KnowledgeCapability[] {
  const byRef = new Map<string, KnowledgeCapability>();
  for (const item of input) {
    if (!item || !nonEmpty(item.knowledgeId) || !nonEmpty(item.version)) continue;
    byRef.set(`${item.knowledgeId}@${item.version}`, {
      knowledgeId: item.knowledgeId.trim(),
      version: item.version.trim(),
      contentDigest: digestOrNull(item.contentDigest),
    });
  }
  return [...byRef.entries()]
    .sort((a, b) => a[0].localeCompare(b[0], 'en'))
    .map(([, value]) => value);
}

/** `ref@version` 投影（DELIV SessionManifest 的能力维度用 refs）。 */
export function knowledgeCapabilityRefs(input: unknown): string[] {
  return normalizeKnowledgeCapabilities(input).map((item) => `${item.knowledgeId}@${item.version}`);
}

/**
 * Grant 能力 canonical 输出：P0 四维 + **非空才出现**的 `knowledge`。
 * 历史 Grant（无 knowledge）逐字节等于 `canonicalCapabilities`（契约 MF-14 兼容锁定）。
 */
export function canonicalGrantCapabilities(input: Partial<AllowedCapabilitiesWithKnowledge>): Record<string, unknown> {
  const base = canonicalCapabilities(input);
  const knowledge = canonicalKnowledgeCapabilities(Array.isArray(input.knowledge) ? input.knowledge : []);
  if (!knowledge.length) return { ...base };
  return {
    skills: base.skills,
    tools: base.tools,
    knowledge,
    contexts: base.contexts,
    dataScopes: base.dataScopes,
  };
}

/** `capabilityDigest` 的 P1 口径：历史 Grant（knowledge 缺失/为空）与 P0 `capabilityDigestOf` 逐字节相等。 */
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

type QueryDb = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

/**
 * 只读投影：从权威 `market_grant` 行取 knowledge 能力 refs（`id@version`）。
 * 不写 market_* 表；Grant 缺失返回空数组（调用方由 `grantSnapshotForSession` 负责 404/403）。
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
 * 非空才写 `allowedCapabilities.knowledge` → 无 knowledge 的历史会话 `authorization.allowedCapabilities` 形状不变。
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
    // 读取失败不得「补全能力」：保持无 knowledge（fail-closed，后续签发对 required KNOWLEDGE 会明确失败）。
    refs = [];
  }
  if (!refs.length) return snapshot;
  return {
    ...snapshot,
    allowedCapabilities: { ...(snapshot.allowedCapabilities ?? {}), knowledge: refs },
  };
}

/** 兼容常量：P0 的 `capabilityDigestOf` 仍是四维权威口径（供契约测试对照）。 */
export const P0_CAPABILITY_DIGEST_OF = capabilityDigestOf;
