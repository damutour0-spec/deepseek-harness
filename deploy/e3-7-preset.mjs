// E3-7 P0 #3：ARTIFACT 装载专用 DSH preset（单一来源，E3 配置）。
//
// 背景（docs/contracts/session-artifact-content.md §8 / docs/E3-7-验收单与实施计划 §5.3）：
//   - E3-7 的 SKILL 内容唯一权威来源是 SessionManifest ARTIFACT 条目 + 内容下载路由；
//   - `@mfg/skill-registry` 是另一条来源（远程 `GET /skills`），会绕过 Manifest/digest 校验，
//     因此 E3-7 专用 preset **只保留 `@mfg/permission-pep`**，不启用 skill-registry。
//   - ARTIFACT 装载本身由节点 session-loader 完成（下载 → 复算 sha256 → 落盘），不是 DSH 插件；
//     preset 侧只要不引入远程 provider 即满足单一来源。
//
// 该模块是纯函数，供 deploy/seed-e3-artifact.mjs 在真实编译产物上应用；不连接数据库、
// 不读取治理面代码，可被 Node 直接单测。
export const E3_7_PRESET_ID = 'preset.e3-7.artifact-only';
export const E3_7_ALLOWED_PLUGIN = '@mfg/permission-pep';
export const E3_7_FORBIDDEN_PLUGIN = '@mfg/skill-registry';
// task-8：ARTIFACT 交付技能的唯一 provider（只读节点会话产物，不联远程）
export const E3_7_ARTIFACT_PROVIDER = '@mfg/artifact-skill-provider';

const PRESET_REGISTRY = '@deepseek-ai/dsh-agent-preset-registry';
const AGENT_PRESET = '@deepseek-ai/dsh-agent-preset';
const SDK_PRESET_BINDING = '@mfg/sdk-preset-binding';

const clone = (value) => JSON.parse(JSON.stringify(value));
const pluginNamesOf = (row) => (Array.isArray(row?.config?.plugins)
  ? row.config.plugins.map((plugin) => plugin?.name).filter((name) => typeof name === 'string')
  : []);

function assertNoForbiddenPlugin(patch) {
  for (const row of patch) {
    if (row?.name === E3_7_FORBIDDEN_PLUGIN) {
      throw new Error(`E3-7 preset must not install ${E3_7_FORBIDDEN_PLUGIN} as a top-level plugin`);
    }
    if (pluginNamesOf(row).includes(E3_7_FORBIDDEN_PLUGIN)) {
      throw new Error(`E3-7 preset ${row?.config?.id ?? row?.id ?? 'unknown'} must not enable ${E3_7_FORBIDDEN_PLUGIN}`);
    }
  }
}

/**
 * 把治理面 compileDshPackage() 的 patch 收紧为 E3-7 专用 preset。
 *
 * - 只保留 permission-pep（删除 skill-registry 及其它 preset 插件）；
 * - registry.default / preset.config.id / permission-pep.config.presetId /
 *   sdk-preset-binding.config.presetId 四处必须一致，否则节点 findActivation()
 *   收不到 `plugin:mfg/permission-pep/activated` 证据；
 * - 纯函数：返回深拷贝，不修改入参。
 *
 * 注意：修改 patch 后 contentDigest 必须由调用方用治理面同一 canonical 算法复算，
 * 不能沿用修改前 compileDshPackage() 返回的 digest。
 */
export function buildE3_7ArtifactOnlyPatch(patch, { presetId = E3_7_PRESET_ID } = {}) {
  if (!Array.isArray(patch) || patch.length === 0) {
    throw new Error('compiled DSH patch must be a non-empty array');
  }
  if (typeof presetId !== 'string' || !presetId.trim()) {
    throw new Error('E3-7 presetId must be a non-empty string');
  }
  const next = clone(patch);
  const registry = next.find((row) => row?.name === PRESET_REGISTRY);
  const preset = next.find((row) => row?.name === AGENT_PRESET);
  const binding = next.find((row) => row?.name === SDK_PRESET_BINDING);
  if (!registry || !preset || !binding) {
    throw new Error('compiled DSH patch is missing preset-registry, agent-preset or sdk-preset-binding');
  }
  const plugins = Array.isArray(preset.config?.plugins) ? preset.config.plugins : [];
  const pep = plugins.find((plugin) => plugin?.name === E3_7_ALLOWED_PLUGIN);
  if (!pep) {
    throw new Error(`compiled DSH patch preset does not contain ${E3_7_ALLOWED_PLUGIN}`);
  }

  // 单一来源：preset 只装本地权限门禁；ARTIFACT 装载由节点 loader 负责。
  preset.config = {
    ...(preset.config ?? {}),
    id: presetId,
    name: presetId,
    description: 'E3-7 ARTIFACT-only：permission-pep 本地门禁；SKILL 只从 SessionManifest ARTIFACT 装载',
    plugins: [{ ...pep }],
  };
  registry.config = { ...(registry.config ?? {}), default: presetId };
  preset.config.plugins[0].config = { ...(pep.config ?? {}), presetId };
  binding.config = { ...(binding.config ?? {}), presetId };

  assertNoForbiddenPlugin(next);
  // task-8：允许且仅允许一个 ARTIFACT provider 顶层插入；它必须保持“只读本地会话产物”，
  // 不得配置任何远程地址（否则又变成第二来源）。
  const artifactProviders = next.filter((row) => row?.name === E3_7_ARTIFACT_PROVIDER);
  if (artifactProviders.length > 1) {
    throw new Error(`E3-7 patch must contain at most one ${E3_7_ARTIFACT_PROVIDER}, got ${artifactProviders.length}`);
  }
  for (const row of artifactProviders) {
    const config = row.config ?? {};
    for (const remoteKey of ['registryUrl', 'url', 'endpoint']) {
      if (typeof config[remoteKey] === 'string' && config[remoteKey].trim()) {
        throw new Error(`E3-7 ${E3_7_ARTIFACT_PROVIDER} must not configure remote ${remoteKey} (single source of truth)`);
      }
    }
  }
  return next;
}

/** 校验 patch 已满足 E3-7 单一来源约束；返回可打印的摘要。 */
export function assertE3_7ArtifactOnlyPatch(patch, { presetId = E3_7_PRESET_ID } = {}) {
  if (!Array.isArray(patch) || patch.length === 0) {
    throw new Error('E3-7 patch must be a non-empty array');
  }
  assertNoForbiddenPlugin(patch);
  const registry = patch.find((row) => row?.name === PRESET_REGISTRY);
  const preset = patch.find((row) => row?.name === AGENT_PRESET);
  const binding = patch.find((row) => row?.name === SDK_PRESET_BINDING);
  if (!registry || !preset || !binding) {
    throw new Error('E3-7 patch is missing preset-registry, agent-preset or sdk-preset-binding');
  }
  if (registry.config?.default !== presetId) {
    throw new Error(`E3-7 preset registry default is ${String(registry.config?.default)}, expected ${presetId}`);
  }
  if (preset.config?.id !== presetId) {
    throw new Error(`E3-7 agent preset id is ${String(preset.config?.id)}, expected ${presetId}`);
  }
  const plugins = pluginNamesOf(preset);
  if (plugins.length !== 1 || plugins[0] !== E3_7_ALLOWED_PLUGIN) {
    throw new Error(`E3-7 preset plugins must be exactly [${E3_7_ALLOWED_PLUGIN}], got ${JSON.stringify(plugins)}`);
  }
  const pep = preset.config.plugins[0];
  if (pep?.config?.presetId !== presetId) {
    throw new Error(`E3-7 permission-pep presetId is ${String(pep?.config?.presetId)}, expected ${presetId}`);
  }
  if (binding.config?.presetId !== presetId) {
    throw new Error(`E3-7 sdk-preset-binding presetId is ${String(binding.config?.presetId)}, expected ${presetId}`);
  }
  return { presetId, plugins, registryDefault: registry.config.default };
}
