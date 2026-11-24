// DSH PackageCompiler（阶段 1.4）：RolePackage（Runtime 中立）→ DSH BuildArtifact
// 生成 DSH preset 声明 + 权限/技能配置 + contentDigest；不含明文秘密（仅 secretRef）。
import { createHash } from 'node:crypto';

export interface DshBuildOutput {
  runtimeType: 'dsh';
  profileBundleRefs: string[];
  patch: Record<string, unknown>[]; // 生成的 cordis.patch.yml 内容
  contentDigest: string;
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

export function compileDshPackage(rolePackage: any, compilerVersion: string, runtimeVersion: string, toolBindings: Record<string, string> = {}): DshBuildOutput {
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

  const contentDigest = digestContent({ patch, profileBundleRefs, compilerVersion, runtimeVersion });

  return { runtimeType: 'dsh', profileBundleRefs, patch, contentDigest };
}
