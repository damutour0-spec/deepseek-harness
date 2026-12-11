// DSH PackageCompiler（阶段 1.4）：RolePackage（Runtime 中立）→ DSH BuildArtifact
// 生成 DSH preset 声明 + 权限/技能配置 + contentDigest；不含明文秘密（仅 secretRef）。
import { createHash } from 'node:crypto';

export interface DshBuildOutput {
  runtimeType: 'dsh';
  profileBundleRefs: string[];
  patch: Record<string, unknown>[]; // 生成的 cordis.patch.yml 内容
  contentDigest: string;
  /** 仅当 contentDigest 覆盖 knowledge 依赖时出现；历史/无知识构建保持 undefined（v1 语义）。 */
  contentDigestSchema?: string;
  /** 参与 contentDigest 的 knowledge 精确依赖（与 dependency_manifest.knowledge 同形状）。 */
  knowledge?: BuildKnowledgeDependency[];
}

/** BuildArtifact contentDigest 口径。v1 = 既有 `{patch,profileBundleRefs,compilerVersion,runtimeVersion}`。 */
export const BUILD_CONTENT_DIGEST_SCHEMA_V1 = 'eaagp.build-content-digest/v1';
export const BUILD_CONTENT_DIGEST_SCHEMA_V2 = 'eaagp.build-content-digest/v2';

/** dependency_manifest.knowledge 的最小固定事实；`assetVersionId` 固定 id+version，`digest` 固定内容。 */
export interface BuildKnowledgeDependency {
  assetId: string;
  assetVersionId: string;
  version: string;
  digest: string;
}

function trimmed(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * 归一化 knowledge 依赖：只保留固定四字段，按 `assetVersionId` 排序并去重。
 * 排序/去重必须发生在 digest 之前，否则 JSONB 往返或调用顺序会改变摘要。
 */
export function normalizeBuildKnowledgeDependencies(input: unknown): BuildKnowledgeDependency[] {
  if (!Array.isArray(input)) return [];
  const byVersion = new Map<string, BuildKnowledgeDependency>();
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const assetId = trimmed((item as any).assetId);
    const assetVersionId = trimmed((item as any).assetVersionId ?? (item as any).versionId);
    const version = trimmed((item as any).version);
    const digest = trimmed((item as any).digest ?? (item as any).contentDigest);
    if (!assetId || !assetVersionId || !version || !digest) continue;
    byVersion.set(assetVersionId, { assetId, assetVersionId, version, digest });
  }
  // 不能用 localeCompare：治理面（Linux）与节点（Windows）的默认 locale 可能不同，
  // 会让同一组 knowledge 依赖产生不同顺序/摘要。按 code point 比较，跨端确定。
  return [...byVersion.values()].sort((left, right) => (
    left.assetVersionId < right.assetVersionId ? -1 : left.assetVersionId > right.assetVersionId ? 1 : 0
  ));
}

/**
 * 工件 digest payload。knowledge 非空 → v2（新增 `contentDigestSchema` + `knowledge`）；
 * 否则逐字节保持 v1，保证 tools-only / skill-only 新构建与历史工件摘要不变。
 */
export interface BuildContentDigestPayload {
  patch: any[];
  profileBundleRefs: any[];
  compilerVersion: unknown;
  runtimeVersion: unknown;
  contentDigestSchema?: string;
  knowledge?: BuildKnowledgeDependency[];
}

export function buildContentDigestPayload(input: {
  patch: unknown;
  profileBundleRefs: unknown;
  compilerVersion: unknown;
  runtimeVersion: unknown;
  knowledge?: unknown;
}): BuildContentDigestPayload {
  const base: BuildContentDigestPayload = {
    patch: Array.isArray(input.patch) ? input.patch : [],
    profileBundleRefs: Array.isArray(input.profileBundleRefs) ? input.profileBundleRefs : [],
    compilerVersion: input.compilerVersion,
    runtimeVersion: input.runtimeVersion,
  };
  const knowledge = normalizeBuildKnowledgeDependencies(input.knowledge);
  if (!knowledge.length) return base;
  return { ...base, contentDigestSchema: BUILD_CONTENT_DIGEST_SCHEMA_V2, knowledge };
}

/** 由已持久化 artifact 行复算 digest payload；读取端按工件自身口径，不重算/不改写历史工件。 */
export function buildArtifactContentDigestPayload(artifact: any): BuildContentDigestPayload {
  const manifest = artifact?.dependency_manifest ?? artifact?.dependencyManifest ?? {};
  const knowledge = manifest?.contentDigestSchema === BUILD_CONTENT_DIGEST_SCHEMA_V2
    ? manifest.knowledge
    : [];
  return buildContentDigestPayload({
    patch: manifest?.patch ?? [],
    profileBundleRefs: artifact?.profile_bundle_refs ?? artifact?.profileBundleRefs ?? [],
    compilerVersion: artifact?.compiler_version ?? artifact?.compilerVersion,
    runtimeVersion: artifact?.runtime_version ?? artifact?.runtimeVersion,
    knowledge,
  });
}

// JSONB does not preserve object key order. Hash a canonical JSON representation
// so the compiler, database round-trip and node agent verify identical content.
export function canonicalJson(value: unknown): string {
  const normalize = (input: any): any => {
    if (Array.isArray(input)) return input.map((item) => item === undefined ? null : normalize(item));
    if (input && typeof input === 'object') {
      return Object.fromEntries(
        Object.keys(input).sort().flatMap((key) => input[key] === undefined ? [] : [[key, normalize(input[key])]]),
      );
    }
    return input;
  };
  return JSON.stringify(normalize(value)) ?? 'null';
}

export function digestContent(payload: unknown): string {
  return 'sha256:' + createHash('sha256').update(canonicalJson(payload)).digest('hex');
}

type QueryDb = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

// Tool AssetVersion 是治理身份，schema.runtimeToolName 才是 DSH 执行身份。
// 绑定来自不可变版本，构建与最终产物评估必须读取同一份数据。
export async function loadDshToolBindings(db: QueryDb, rolePackageId: string): Promise<Record<string, string>> {
  const { rows } = await db.query(
    `SELECT rpa.asset_version_id, av.schema FROM role_package_assets rpa
     JOIN asset_version av ON av.id=rpa.asset_version_id
     WHERE rpa.role_package_id=$1 AND rpa.usage_type='tools'`,
    [rolePackageId],
  );
  return Object.fromEntries(rows.map((row) => [row.asset_version_id, row.schema?.runtimeToolName]));
}

/**
 * P1-BA-KD：读取 RolePackage 的 knowledge 精确依赖（只读）。
 * 版本/digest 来自不可变 `asset_version`，与 ReleaseManifest KNOWLEDGE Entry 同源。
 */
export async function loadDshKnowledgeBindings(db: QueryDb, rolePackageId: string): Promise<BuildKnowledgeDependency[]> {
  const { rows } = await db.query(
    `SELECT av.asset_id, av.id AS asset_version_id, av.version, av.content_digest
       FROM role_package_assets rpa
       JOIN asset_version av ON av.id = rpa.asset_version_id
      WHERE rpa.role_package_id=$1 AND rpa.usage_type='knowledge'
      ORDER BY av.id`,
    [rolePackageId],
  );
  return normalizeBuildKnowledgeDependencies(rows.map((row) => ({
    assetId: row.asset_id,
    assetVersionId: row.asset_version_id,
    version: row.version,
    digest: row.content_digest,
  })));
}

/**
 * 编译岗位包。第五个参数仅用于新构建：非空 knowledge 依赖使 contentDigest 进入 v2；
 * 不传/空数组时 patch 与 digest 与历史实现逐字节一致（由回归测试锁定）。
 */
export function compileDshPackage(
  rolePackage: any,
  compilerVersion: string,
  runtimeVersion: string,
  toolBindings: Record<string, string> = {},
  knowledgeDependencies: readonly BuildKnowledgeDependency[] = [],
): DshBuildOutput {
  const roleId: string = rolePackage.role_id;
  const assets = rolePackage.assets ?? {};
  const policies = rolePackage.policies ?? {};

  // 0.1.0 仅用于历史 Artifact 的确定性回放；新构建必须解析运行时工具绑定。
  const legacyToolIdentity = compilerVersion === 'dsh-compiler-0.1.0';
  const toolAllow = (assets.tools ?? []).map((reference: any) => {
    if (legacyToolIdentity) return reference.assetId;
    const versionId = typeof reference === 'string' ? reference : reference.versionId;
    const runtimeToolName = toolBindings[versionId];
    if (typeof runtimeToolName !== 'string' || !runtimeToolName.trim()) {
      throw { status: 422, code: 'TOOL_RUNTIME_BINDING_REQUIRED', message: `${versionId ?? 'unknown AssetVersion'} requires schema.runtimeToolName for DSH compilation` };
    }
    return runtimeToolName.trim();
  });
  const toolDeny = Array.isArray(policies.toolDeny) ? policies.toolDeny : [];

  // 2. 技能引用：来自 assets.skills
  const skills = (assets.skills ?? []).map((s: any) => s.assetId);

  // P0-7：岗位包声明的 Ontology 依赖（P0-4b 固定形状 {assetId, versionId, compiledDigest, schemaVersion}）。
  // 空数组/缺省必须与基线字节级一致（下面不追加任何行）。
  const ontologies = Array.isArray(assets.ontologies) ? assets.ontologies : [];

  // 3. 生成 DSH 岗位档案。SDK 没有 Web 的自动选择流程，必须由绑定插件在创建钩子中显式 select。
  // registry.default 仍保留给会主动选择 preset 的宿主，SDK 则以 sdk-preset-binding 为准。
  const patch: Record<string, unknown>[] = [
    {
      id: 'agent-preset-registry',
      name: '@deepseek-ai/dsh-agent-preset-registry',
      config: { default: roleId },
    },
    {
      id: `preset-${roleId.replace(/\./g, '-')}`,
      name: '@deepseek-ai/dsh-agent-preset',
      config: {
        id: roleId,
        name: roleId,
        description: `岗位 ${roleId}（v3.1 编译产物）`,
        order: 100,
        plugins: [
          { id: 'permission-pep', name: '@mfg/permission-pep', config: { presetId: roleId, toolAllow, toolDeny, guardWrites: true } },
          { id: 'skill-registry', name: '@mfg/skill-registry', config: { skills } },
        ],
      },
    },
    {
      id: 'sdk-preset-binding',
      name: '@mfg/sdk-preset-binding',
      config: { presetId: roleId },
    },
  ];

  // task-8：ARTIFACT 交付的技能需要 provider 才能被 DSH 发现（E3-7 单一来源）。
  // 仅在岗位包声明了 skills 时注入；读取目录由节点通过 MFG_ARTIFACT_SKILLS_DIR 提供
  // （会话产物根 <ARTIFACT_ROOT>/<instanceId>/sessions），因此 config 不需要绝对路径。
  if (skills.length > 0) {
    patch.push({
      id: 'artifact-skill-provider',
      name: '@mfg/artifact-skill-provider',
      config: {},
    });
  }

  // P0-7（task-64）：ONTOLOGY 交付的岗位包必须挂载只读 ontology provider（与 task-8 SKILL provider 同模式）。
  // 根目录由节点注入 DSH 子进程的 MFG_ONTOLOGY_DIR（P0-5）提供，config 留空：
  //   - 不把节点绝对路径写进 patch，避免同一角色在不同节点上产生不同 content_digest；
  //   - patch 参与 content_digest（见下），因此“有 ontologies”的新构建摘要会随本行变化，
  //     而“无 ontologies”的既有构建 patch/digest 逐字节不变。
  if (ontologies.length > 0) {
    patch.push({
      id: 'mfg-ontology-provider',
      name: '@mfg/ontology-provider',
      config: {},
    });
  }

  const profileBundleRefs = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-sdk-app'];

  const knowledge = normalizeBuildKnowledgeDependencies(knowledgeDependencies);
  const contentDigest = digestContent(buildContentDigestPayload({
    patch, profileBundleRefs, compilerVersion, runtimeVersion, knowledge,
  }));

  return {
    runtimeType: 'dsh',
    profileBundleRefs,
    patch,
    contentDigest,
    ...(knowledge.length
      ? { contentDigestSchema: BUILD_CONTENT_DIGEST_SCHEMA_V2, knowledge }
      : {}),
  };
}
