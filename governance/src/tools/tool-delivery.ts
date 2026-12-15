/**
 * EAAGP-PHASE2-P1 / P1-2：Tool 的 BuildArtifact `dependency_manifest.tools` 投影。
 *
 * 依据：
 *   docs/contracts/phase2-p1-tool-model.md §2/§5/§6
 *   docs/contracts/phase2-p1-asset-unified-contract.md §1（构建/交付复用）、§7 第 4/5 项
 *
 * 复用：
 *   - RolePackage / BuildArtifact 仍是既有表与既有 DSH 编译器（`compileDshPackage`）；
 *   - 工具精确版本解析复用 P0-4 的 `loadToolBindingsForRolePackage`（不复制第二份闭包逻辑）；
 *   - 只新增一个 addtive 构建入口（`POST /api/v1/tool-build-artifacts`），不新建资产/发布体系。
 *   - 与 P0-4 `buildOntologyDependencyManifest` 的差异：本入口不要求 RolePackage 声明 ontology，
 *     只固定 `tools[]`（tools-only 岗位包），供 QMS mock 全链使用。
 *
 * 限制：
 *   - 仅接受 `eaagp.tool/v2`；`eaagp.tool/v1`（P0 骨架）走既有构建入口，行为不变
 *     （新 P1 构建不得把 v1 骨架当作 v2 契约，缺 provider/permissionRef 时不在此处伪造）。
 */
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { compileDshPackage, digestContent, loadDshToolBindings } from '../compiler.js';
import { assetError } from '../assets/identity.js';
import { assertNoHardCycleInVersionClosures } from '../asset-lifecycle.js';
import { loadToolBindingsForRolePackage } from '../ontology-delivery.js';
import { TOOL_SCHEMA_VERSION } from './tool-contract.js';
import { loadReferencedSchemaDigests } from '../schemas/schema-release-closure.js';

type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

export const TOOL_DEPENDENCY_MANIFEST_SCHEMA_VERSION = 'eaagp.tool-dependency-manifest/v1';
export const TOOL_BUILD_ARTIFACT_SCHEMA_VERSION = 'eaagp.tool-build-artifact/v1';
export const TOOL_ERROR_CODE_NOT_IN_PACKAGE = 'TOOL_NOT_IN_ROLE_PACKAGE';
export const TOOL_ERROR_CODE_LEGACY_SCHEMA = 'ASSET_LEGACY_SCHEMA_PROMOTION_REQUIRED';

export interface ToolDependency {
  assetId: string;
  assetVersionId: string;
  version: string;
  digest: string;
  executionMode: string;
  runtimeToolName: string;
  permissionRef: string;
  namespace: string;
  protocol: string;
}

export interface ToolDependencyManifest {
  schemaVersion: string;
  rolePackageId: string;
  tools: ToolDependency[];
  closureDigest: string;
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * 解析 RolePackage 的 tools 精确闭包为 `dependency_manifest.tools`（不写库）。
 * 每个引用必须：精确 AssetVersion、tool 类型、内容为 `eaagp.tool/v2`、含 runtimeToolName/permissionRef。
 */
export async function buildToolDependencyManifest(db: Db, rolePackageId: string): Promise<ToolDependencyManifest> {
  const rolePackage = (await db.query('SELECT * FROM role_package WHERE id=$1', [rolePackageId])).rows[0];
  if (!rolePackage) throw assetError(404, 'ROLE_PACKAGE_NOT_FOUND', `role package ${rolePackageId} not found`, { rolePackageId });
  const assets = rolePackage.assets && typeof rolePackage.assets === 'object' ? rolePackage.assets as Record<string, any> : {};
  const declared = Array.isArray(assets.tools) ? assets.tools : [];
  if (!declared.length) {
    throw assetError(422, TOOL_ERROR_CODE_NOT_IN_PACKAGE, `role package ${rolePackageId} declares no tools`, { rolePackageId });
  }
  const bindings = await loadToolBindingsForRolePackage(db, assets);
  const tools: ToolDependency[] = [];
  for (const binding of bindings.tools) {
    const row = (await db.query('SELECT schema FROM asset_version WHERE id=$1', [binding.versionId])).rows[0];
    const content = row?.schema;
    if (!content || content.schemaVersion !== TOOL_SCHEMA_VERSION) {
      throw assetError(409, TOOL_ERROR_CODE_LEGACY_SCHEMA,
        `tool version ${binding.versionId} must be upgraded to ${TOOL_SCHEMA_VERSION} before entering a P1 tool build`,
        { versionId: binding.versionId, schemaVersion: content?.schemaVersion ?? null });
    }
    const permissionRef = content.security?.permissionRef;
    const namespace = content.namespace;
    tools.push({
      assetId: binding.assetId,
      assetVersionId: binding.versionId,
      version: binding.version,
      digest: binding.digest,
      executionMode: binding.executionMode,
      runtimeToolName: String(binding.runtimeToolName ?? content.runtimeToolName ?? ''),
      permissionRef: nonEmpty(permissionRef) ? permissionRef : '',
      namespace: nonEmpty(namespace) ? namespace : '',
      protocol: String(content.protocol ?? 'MCP'),
    });
  }
  tools.sort((left, right) => left.assetId.localeCompare(right.assetId));
  return {
    schemaVersion: TOOL_DEPENDENCY_MANIFEST_SCHEMA_VERSION,
    rolePackageId,
    tools,
    closureDigest: digestContent({ tools }),
  };
}

/** 供 `POST /api/v1/tool-build-artifacts` 使用（additive 构建入口，不替代既有 `/api/v1/build-artifacts`）。 */
export async function createToolBuildArtifact(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = (req?.body ?? {}) as Record<string, unknown>;
  const rolePackageId = typeof body.rolePackageId === 'string' ? body.rolePackageId.trim() : '';
  if (!rolePackageId) throw assetError(400, 'ROLE_PACKAGE_REQUIRED', 'rolePackageId is required');
  const rolePackage = (await pool.query('SELECT * FROM role_package WHERE id=$1', [rolePackageId])).rows[0];
  if (!rolePackage) throw assetError(404, 'ROLE_PACKAGE_NOT_FOUND', `role package ${rolePackageId} not found`, { rolePackageId });
  const manifest = await buildToolDependencyManifest(pool, rolePackageId);
  const roleAssets = rolePackage.assets && typeof rolePackage.assets === 'object' ? rolePackage.assets as Record<string, any> : {};
  if (Array.isArray(roleAssets.ontologies) && roleAssets.ontologies.length) {
    // ADR-0024：tool-only manifest 不携带 ontology 投影；带 ontology 的岗位包必须走
    // /api/v1/build-artifacts（v3 摘要），否则会产出 Provider 行与投影不一致、节点主动拒绝的工件。
    throw assetError(422, 'TOOL_BUILD_ONTOLOGY_UNSUPPORTED',
      `role package ${rolePackageId} declares ontologies; use /api/v1/build-artifacts for a v3 ontology-bound artifact`,
      { rolePackageId });
  }
  const compilerVersion = typeof body.compilerVersion === 'string' && body.compilerVersion.trim()
    ? body.compilerVersion.trim() : 'dsh-compiler-0.3.0';
  const runtimeVersion = typeof body.runtimeVersion === 'string' && body.runtimeVersion.trim()
    ? body.runtimeVersion.trim() : '0.2.2-rc.1';
  // GAPA-R3-03：与 `POST /api/v1/build-artifacts` 一致，在 INSERT build_artifact 前对目标版本
  // （dependency_manifest.tools + role_package_assets 绑定）逐个复查 hard 环闭包；命中 422，不写产物。
  const targetVersionIds = new Set<string>(manifest.tools.map((tool) => tool.assetVersionId));
  for (const row of (await pool.query(
    'SELECT DISTINCT asset_version_id FROM role_package_assets WHERE role_package_id=$1',
    [rolePackageId],
  )).rows) targetVersionIds.add(String(row.asset_version_id));
  // 被引用 Schema 的 content_digest 只进 dependency_manifest.schemas。
  // content_digest 仍是 eaagp.tool-build-artifact/v1（ADR-0020），无引用时不加 schemas 键。
  const schemaDigests = await loadReferencedSchemaDigests(pool, rolePackageId);
  for (const item of schemaDigests) targetVersionIds.add(item.assetVersionId);
  await assertNoHardCycleInVersionClosures(pool, targetVersionIds);
  const toolBindings = await loadDshToolBindings(pool, rolePackageId);
  const compiled = compileDshPackage(rolePackage, compilerVersion, runtimeVersion, toolBindings);
  const dependencyManifest = {
    patch: compiled.patch,
    ...manifest,
    ...(schemaDigests.length ? { schemas: schemaDigests } : {}),
  };
  const contentDigest = digestContent({
    schemaVersion: TOOL_BUILD_ARTIFACT_SCHEMA_VERSION,
    patch: compiled.patch,
    tools: manifest.tools,
    closureDigest: manifest.closureDigest,
  });
  const artifactId = typeof body.id === 'string' && body.id.trim() ? body.id.trim() : `ba.tool.${randomUUID()}`;
  const inserted = (await pool.query(
    `INSERT INTO build_artifact
       (id, role_package_id, runtime_type, runtime_version, compiler_version, profile_bundle_refs, dependency_manifest, content_digest)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8) RETURNING *`,
    [
      artifactId, rolePackageId, compiled.runtimeType, runtimeVersion, compilerVersion,
      JSON.stringify(compiled.profileBundleRefs), JSON.stringify(dependencyManifest), contentDigest,
    ],
  )).rows[0];
  return {
    artifact: inserted,
    dependencyManifest: manifest,
    contentDigest,
    compilerVersion,
    runtimeVersion,
    toolCount: manifest.tools.length,
  };
}
