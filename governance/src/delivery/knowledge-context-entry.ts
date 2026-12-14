// P1-5：RolePackage usage_type → Manifest Entry 类型（契约 §3 生产者映射）+ KNOWLEDGE/CONTEXT Entry 采集。
//
// 契约依据：docs/contracts/phase2-p1-manifest-knowledge-context.md §3。
//   role_package_assets.usage_type → entry.type
//     'knowledge'  → 'KNOWLEDGE'（P0 是 'KB'，P1 起新构建禁止产出 KB）
//     'contexts'   → 'CONTEXT'  （P0 是 'MEMORY'）
//     'tools'      → 'TOOL'     （不变）
//     'ontologies' → 'ONTOLOGY' （不变，P0-4 走 ontology-delivery 包装）
//
// 落地边界（O-03）：`asset-production.ts` 的 `USAGE_TYPE_TO_ENTRY` / `collectManifestEntries` 属他人未提交
// 改动（禁止改写他人工作）。因此本模块：
//   1) 提供 P1 权威映射常量 `USAGE_TYPE_TO_ENTRY` 与 `entryTypeForUsageType()`；
//   2) 提供 DB 采集实现 `collectKnowledgeContextManifestEntries()`（KNOWLEDGE/CONTEXT 两个分支的冻结规则）；
//   3) 提供 `withKnowledgeContextEntries()`：在既有 ReleaseManifest body 上追加 Entry 并重签（不触 v1/index，
//      不改 asset-production）。
// 待 O-03 解除后，正确接线是把 `collectManifestEntries` 的 `entryType` 查询改为 `entryTypeForUsageType()`，
// 并调用 `collectKnowledgeContextManifestEntries`（见实施注记 §8 偏差 2）。
import { digestContent } from '../compiler.js';
import { RELEASE_MANIFEST_SCHEMA_VERSION_V2, signManifestBody } from '../asset-production.js';
import {
  assertContextReferenceEntry,
  resolveContextReferenceClosure,
} from '../context/context-reference-closure.js';
import { bindKnowledgeReleaseReference } from '../knowledge/knowledge-release-reference.js';
import type { EntryType, ManifestEntry } from './session-manifest.js';
import { parseAccessScope } from './session-manifest.js';
import { fail } from './schema.js';

type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

/** 契约 §3 冻结映射。KB/MEMORY 是历史只读别名，不出现在新构建映射中。 */
export const USAGE_TYPE_TO_ENTRY: Readonly<Record<string, EntryType>> = Object.freeze({
  tools: 'TOOL',
  skills: 'SKILL',
  ontologies: 'ONTOLOGY',
  knowledge: 'KNOWLEDGE',
  contexts: 'CONTEXT',
});

/** P0 遗留 usage_type（只允许出现在历史行；新构建命中即拒绝）。 */
export const LEGACY_USAGE_TYPES: readonly string[] = Object.freeze(['kb', 'memory']);

export const KNOWLEDGE_CONTEXT_ENTRY_ERROR_CODES = Object.freeze({
  LEGACY_FORBIDDEN: 'MF_LEGACY_ENTRY_TYPE_FORBIDDEN',
  UNSUPPORTED: 'MF_ENTRY_TYPE_UNSUPPORTED',
  KNOWLEDGE_VERSION_NOT_PUBLISHED: 'KNOWLEDGE_VERSION_NOT_PUBLISHED',
  INDEX_BUILD_NOT_FOUND: 'KNOWLEDGE_INDEX_BUILD_NOT_FOUND',
  INDEX_BUILD_AMBIGUOUS: 'KNOWLEDGE_INDEX_BUILD_AMBIGUOUS',
  INDEX_BUILD_MISMATCH: 'MF_INDEX_BUILD_MISMATCH',
  CONTEXT_PROVIDER_UNBOUND: 'CONTEXT_PROVIDER_ASSET_UNBOUND',
  CONTEXT_VERSION_NOT_PUBLISHED: 'CONTEXT_PROVIDER_VERSION_NOT_PUBLISHED',
} as const);

const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

/** usage_type → EntryType；历史 KB/MEMORY 与未知值 fail-closed（不静默回退）。 */
export function entryTypeForUsageType(usageType: unknown): EntryType {
  const key = typeof usageType === 'string' ? usageType.trim().toLowerCase() : '';
  if (!key) fail(422, KNOWLEDGE_CONTEXT_ENTRY_ERROR_CODES.UNSUPPORTED, 'usage_type is required for a Manifest entry mapping (INV-01)');
  if (LEGACY_USAGE_TYPES.includes(key)) {
    fail(422, KNOWLEDGE_CONTEXT_ENTRY_ERROR_CODES.LEGACY_FORBIDDEN,
      `usage_type ${key} is a legacy-only alias (KB/MEMORY); new builds must emit KNOWLEDGE/CONTEXT`);
  }
  const mapped = USAGE_TYPE_TO_ENTRY[key];
  if (!mapped) {
    fail(422, KNOWLEDGE_CONTEXT_ENTRY_ERROR_CODES.UNSUPPORTED,
      `usage_type ${key} has no typed delivery mapping (INV-01)`, { usageType: usageType ?? null });
  }
  return mapped;
}

/** `resolved_config.accessScope` 只允许收窄；缺省 `tenant:<release tenant>`。 */
export function accessScopeForEntry(resolvedConfig: any, tenantId: string): string {
  const base = `tenant:${tenantId}`;
  const raw = nonEmpty(resolvedConfig?.accessScope) ? resolvedConfig.accessScope.trim() : null;
  if (!raw) return base;
  const parsed = parseAccessScope(raw);
  if (!parsed) fail(422, 'MF_ACCESS_SCOPE_INVALID', `resolved_config.accessScope ${raw} is not a valid accessScope`);
  if (parsed.kind === 'tenant' && parsed.value !== tenantId) {
    fail(409, 'MF_ACCESS_SCOPE_MISMATCH',
      `resolved_config.accessScope ${raw} cannot widen the entry to another tenant (release tenant is ${tenantId})`);
  }
  return raw;
}

function requiredForEntry(type: 'KNOWLEDGE' | 'CONTEXT', resolvedConfig: any, content: any): boolean {
  const fromConfig = resolvedConfig?.required;
  if (fromConfig !== undefined) {
    if (typeof fromConfig !== 'boolean') {
      fail(422, type === 'KNOWLEDGE' ? 'MF_INVALID_KNOWLEDGE_ENTRY' : 'MF_INVALID_CONTEXT_ENTRY',
        `resolved_config.required must be boolean when present (${type})`);
    }
    return fromConfig;
  }
  if (typeof content?.required === 'boolean') return content.required;
  if (type === 'CONTEXT') return true; // 契约 §3 CONTEXT 分支：P1 默认 required=true
  fail(422, 'MF_INVALID_KNOWLEDGE_ENTRY',
    'KNOWLEDGE required must be declared by resolved_config.required or the version content required flag');
}

function metadataOf(entries: Array<[string, unknown]>): Record<string, any> | undefined {
  const metadata: Record<string, any> = {};
  for (const [key, value] of entries) {
    if (value === undefined || value === null || value === '') continue;
    metadata[key] = value;
  }
  return Object.keys(metadata).length ? metadata : undefined;
}

async function collectKnowledgeEntry(db: Db, versionRow: any, resolvedConfig: any, tenantId: string): Promise<ManifestEntry> {
  if (versionRow.lifecycle_state !== 'PUBLISHED') {
    fail(409, KNOWLEDGE_CONTEXT_ENTRY_ERROR_CODES.KNOWLEDGE_VERSION_NOT_PUBLISHED,
      `knowledge version ${versionRow.id} is ${versionRow.lifecycle_state ?? 'unknown'}; only PUBLISHED versions may be referenced`, {
        assetVersionId: versionRow.id, lifecycleState: versionRow.lifecycle_state ?? null,
      });
  }
  const published = (await db.query(
    `SELECT index_build_id, asset_id, asset_version_id, tenant_id, provider_ref, status, verification_digest, build_spec_digest
       FROM knowledge_index_build
      WHERE asset_version_id=$1 AND status='PUBLISHED'
      ORDER BY published_at DESC NULLS LAST, index_build_id`,
    [versionRow.id],
  )).rows;
  const explicitBuildId = nonEmpty(resolvedConfig?.indexBuildId) ? resolvedConfig.indexBuildId.trim() : null;
  let build: any;
  if (explicitBuildId) {
    build = published.find((row: any) => row.index_build_id === explicitBuildId);
    if (!build) {
      fail(409, KNOWLEDGE_CONTEXT_ENTRY_ERROR_CODES.INDEX_BUILD_MISMATCH,
        `resolved_config.indexBuildId ${explicitBuildId} is not a PUBLISHED build of ${versionRow.id}`, {
          assetVersionId: versionRow.id, indexBuildId: explicitBuildId,
          publishedBuildIds: published.map((row: any) => row.index_build_id),
        });
    }
  } else if (published.length === 1) {
    build = published[0];
  } else if (published.length === 0) {
    fail(409, KNOWLEDGE_CONTEXT_ENTRY_ERROR_CODES.INDEX_BUILD_NOT_FOUND,
      `knowledge version ${versionRow.id} has no PUBLISHED knowledge_index_build; publish a build before referencing it`, {
        assetVersionId: versionRow.id,
      });
  } else {
    fail(409, KNOWLEDGE_CONTEXT_ENTRY_ERROR_CODES.INDEX_BUILD_AMBIGUOUS,
      `knowledge version ${versionRow.id} has ${published.length} PUBLISHED builds; specify resolved_config.indexBuildId explicitly`, {
        assetVersionId: versionRow.id, publishedBuildIds: published.map((row: any) => row.index_build_id),
      });
  }
  if (build.asset_id !== versionRow.asset_id || build.asset_version_id !== versionRow.id) {
    fail(409, KNOWLEDGE_CONTEXT_ENTRY_ERROR_CODES.INDEX_BUILD_MISMATCH,
      `knowledge_index_build ${build.index_build_id} does not belong to ${versionRow.id}`, {
        indexBuildId: build.index_build_id, assetVersionId: versionRow.id,
      });
  }
  if (build.tenant_id !== tenantId) {
    fail(409, KNOWLEDGE_CONTEXT_ENTRY_ERROR_CODES.INDEX_BUILD_MISMATCH,
      `knowledge_index_build ${build.index_build_id} belongs to tenant ${build.tenant_id}, not ${tenantId}`);
  }
  const content = versionRow.schema && typeof versionRow.schema === 'object' ? versionRow.schema : {};
  const required = requiredForEntry('KNOWLEDGE', resolvedConfig, content);
  // 五项齐全才允许进入可消费 Release。验证结果只用 verification_digest，不用 build_spec 顶替。
  // 外部正文、引擎表结构和外部 ACL 都不进入这条引用。
  const reference = bindKnowledgeReleaseReference({
    assetId: versionRow.asset_id,
    version: versionRow.version,
    assetVersionId: versionRow.id,
    providerRef: build.provider_ref,
    contentDigest: versionRow.content_digest,
    verificationDigest: build.verification_digest,
    resolvedConfig,
    acl: content.acl,
  });
  return {
    type: 'KNOWLEDGE',
    ref: versionRow.asset_id,
    assetId: versionRow.asset_id,
    version: reference.exactVersion,
    assetVersionId: reference.identity,
    indexBuildId: build.index_build_id,
    providerRef: reference.provider,
    delivery: 'REFERENCE',
    digest: reference.contentIntegrity,
    accessScope: accessScopeForEntry(resolvedConfig, tenantId),
    required,
    mandatory: required,
    metadata: metadataOf([
      ['schemaVersion', content.schemaVersion],
      ['indexBuildDigest', reference.verificationResult],
      ['retrievalMode', content.retrieval?.mode],
      ['aclRef', content.acl?.aclRef],
    ]),
  };
}

async function collectContextEntry(db: Db, versionRow: any, resolvedConfig: any, tenantId: string): Promise<ManifestEntry> {
  // ACX-A-TYPE-CONTEXT.REFERENCE-CLOSURE：Context 与 Knowledge 同一套 REFERENCE 闭包。
  // 五项字段（Provider、精确版本、身份、内容完整性、验证结果）缺任一即拒绝进入可消费 Release，
  // 由 `governance/src/context/context-reference-closure.ts` 统一解析与报错（明确错误码）。
  const closure = await resolveContextReferenceClosure(db, { versionRow, tenantId });
  const declaration = versionRow.schema && typeof versionRow.schema === 'object' ? versionRow.schema : {};
  const required = requiredForEntry('CONTEXT', resolvedConfig, declaration);
  const entry: ManifestEntry = {
    type: 'CONTEXT',
    ref: closure.identity.assetId,
    assetId: closure.identity.assetId,
    version: closure.exactVersion.version,
    assetVersionId: closure.exactVersion.assetVersionId,
    indexBuildId: null,
    providerRef: closure.provider.providerRef,
    delivery: 'REFERENCE',
    digest: closure.contentIntegrity.contentDigest,
    accessScope: accessScopeForEntry(resolvedConfig, tenantId),
    required,
    mandatory: required,
    metadata: metadataOf([
      ['schemaVersion', declaration.schemaVersion],
      ['supportedSections', Array.isArray(declaration.capabilities?.sections) ? declaration.capabilities.sections : declaration.provider?.sections],
      ['freshnessSeconds', declaration.provider?.freshnessSeconds],
      ['sourceKind', declaration.provider?.sourceKind ?? declaration.capabilities?.sourceKind],
      // 验证结果（第五项）：精确版本 + Digest 上的 passed 评估证据。
      ['evaluationRunId', closure.verification.evaluationRunId],
      ['verificationDigest', closure.verification.verificationDigest],
    ]),
  };
  // 防御：Entry 形状本身也必须带齐五项引用字段（缺任一 → CONTEXT_REFERENCE_CLOSURE_INCOMPLETE）。
  return assertContextReferenceEntry(entry);
}

/**
 * 采集 RolePackage 中 `usage_type ∈ {knowledge, contexts}` 的 Entry（契约 §3 的 DB 校验部分）。
 * 只读；不写 RolePackage/资产/构建。返回的 Entry 已满足 `normalizeManifestEntries` 的形状与等值约束。
 */
export async function collectKnowledgeContextManifestEntries(
  db: Db,
  rolePackage: { id: string },
  tenantId: string,
): Promise<ManifestEntry[]> {
  if (!rolePackage?.id) fail(422, 'MF_ROLE_PACKAGE_UNRESOLVED', 'rolePackage.id is required to collect manifest entries');
  if (!nonEmpty(tenantId)) fail(422, 'MF_TENANT_MISSING', 'tenantId is required to collect manifest entries');
  const refs = (await db.query(
    'SELECT asset_version_id, usage_type, resolved_config FROM role_package_assets WHERE role_package_id=$1 ORDER BY asset_version_id',
    [rolePackage.id],
  )).rows;
  const entries: ManifestEntry[] = [];
  const seen = new Set<string>();
  for (const ref of refs) {
    // ACX-A-TYPE-SCHEMA.RELEASE-CLOSURE：Schema 绑定由 schema-release-closure 采集为治理面
    // SCHEMA 条目，不属于 KNOWLEDGE/CONTEXT 的 SessionManifest 引用。
    if (typeof ref.usage_type === 'string' && ref.usage_type.trim().toLowerCase() === 'schemas') continue;
    const type = entryTypeForUsageType(ref.usage_type);
    if (type !== 'KNOWLEDGE' && type !== 'CONTEXT') continue;
    if (seen.has(ref.asset_version_id)) continue;
    seen.add(ref.asset_version_id);
    const versionRow = (await db.query(
      `SELECT av.id, av.asset_id, av.version, av.content_digest, av.schema, av.lifecycle_state,
              av.type_schema_version, ad.tenant_id AS definition_tenant_id
         FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id
        WHERE av.id=$1`,
      [ref.asset_version_id],
    )).rows[0];
    if (!versionRow) {
      fail(422, type === 'KNOWLEDGE' ? 'MF_INVALID_KNOWLEDGE_ENTRY' : 'MF_INVALID_CONTEXT_ENTRY',
        `${ref.asset_version_id} cannot be resolved for a ${type} entry`);
    }
    if (versionRow.definition_tenant_id !== tenantId) {
      fail(409, type === 'KNOWLEDGE' ? KNOWLEDGE_CONTEXT_ENTRY_ERROR_CODES.INDEX_BUILD_MISMATCH : 'MF_ACCESS_SCOPE_MISMATCH',
        `asset version ${versionRow.id} belongs to tenant ${versionRow.definition_tenant_id}, not ${tenantId}`, {
          assetVersionId: versionRow.id, assetTenantId: versionRow.definition_tenant_id,
        });
    }
    entries.push(type === 'KNOWLEDGE'
      ? await collectKnowledgeEntry(db, versionRow, ref.resolved_config ?? {}, tenantId)
      : await collectContextEntry(db, versionRow, ref.resolved_config ?? {}, tenantId));
  }
  return entries;
}

/**
 * 在既有 ReleaseManifest body 上追加 KNOWLEDGE/CONTEXT Entry 并重签（additive，不改 asset-production）。
 * 纯函数：不落库；调用方负责同一事务内 SUPERSEDED/INSERT（与 P0-4 ontology 包装同口径）。
 */
export function withKnowledgeContextEntries(
  baseManifest: Record<string, any>,
  entries: ManifestEntry[],
  env: NodeJS.ProcessEnv = process.env,
): { manifest: Record<string, any>; contentDigest: string; appended: ManifestEntry[] } {
  if (!Array.isArray(entries)) fail(422, 'MF_INVALID_ENTRIES', 'entries must be an array');
  const applied = entries.filter((entry) => entry.type === 'KNOWLEDGE' || entry.type === 'CONTEXT');
  // ACX-A-TYPE-CONTEXT.REFERENCE-CLOSURE：追加进 ReleaseManifest 的 CONTEXT 条目也必须带齐五项引用字段。
  for (const entry of applied) {
    if (entry.type === 'CONTEXT') assertContextReferenceEntry(entry);
  }
  const { contentDigest: _omitDigest, signature: _omitSignature, ...baseBody } = baseManifest ?? {};
  const existing = Array.isArray(baseBody.entries) ? baseBody.entries : [];
  const keys = new Set(existing.map((entry: any) => `${entry?.type}|${entry?.ref}`));
  const appended = applied.filter((entry) => !keys.has(`${entry.type}|${entry.ref}`));
  const nextEntries = appended.length ? [...existing, ...appended] : existing;
  const contentDigest = digestContent({ ...baseBody, entries: nextEntries });
  const signedAt = new Date().toISOString();
  const signature = baseBody.schemaVersion === RELEASE_MANIFEST_SCHEMA_VERSION_V2
    ? signManifestBody(contentDigest, env, { schemaVersion: RELEASE_MANIFEST_SCHEMA_VERSION_V2, signedAt })
    : signManifestBody(contentDigest, env);
  const manifest = { ...baseBody, entries: nextEntries, contentDigest, signature };
  if (Buffer.byteLength(JSON.stringify(manifest), 'utf8') > 256 * 1024) {
    fail(422, 'MF_TOO_LARGE', 'serialized ReleaseManifest exceeds 256 KiB');
  }
  return { manifest, contentDigest, appended };
}
