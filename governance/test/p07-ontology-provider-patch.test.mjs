// P0-7（task-64）交付 2：BuildArtifact patch 注入 `@mfg/ontology-provider`。
// 证据目标：
//   1) assets.ontologies 非空 → patch 追加 provider 行（与 task-8 SKILL provider 同模式）；
//   2) 该行参与 content_digest，且与节点侧 canonical digest 算法一致（JSONB 乱序后仍相等）；
//   3) 无 ontologies（含空数组/缺省）→ patch 与摘要逐字节不变（不破坏既有构建）；
//   4) 节点 runtimePatch 能把该 bundle 解析为本地 file URL（可挂载，缺失即抛错）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { BUILD_CONTENT_DIGEST_SCHEMA_V3, compileDshPackage, digestContent } from '../src/compiler.ts';
import { artifactPayload, digestOf as nodeDigestOf, runtimePatch } from '../../node-agent/node-agent.mjs';

const ROLE_ID = 'role.kitting-checker';
const COMPILER_VERSION = 'dsh-compiler-0.3.0';
const RUNTIME_VERSION = '0.2.2-rc.1';
const TOOL = { assetId: 'tool.erp.query_work_order', versionId: 'assetv_tool_erp_query_work_order_20261124' };
const BINDINGS = { [TOOL.versionId]: 'erp.query_work_order' };
const SKILL = { assetId: 'skill.erp-kitting@1.0.0' };
const ONTOLOGY = {
  assetId: 'ontology.erp-kitting',
  versionId: 'assetv_ontology_erp_kitting_20261124',
  version: '1.0.0',
  compiledDigest: 'sha256:' + 'a'.repeat(64),
  schemaVersion: 'eaagp.ontology/v1',
  required: true,
};

const rolePackage = (overrides = {}) => ({
  role_id: ROLE_ID,
  assets: {
    tools: [TOOL],
    skills: [SKILL],
    ...(overrides.assets ?? {}),
  },
  policies: { toolDeny: ['erp.update_work_order_status'] },
});

/** 与 compiler.ts 逐行对齐的基线期望（用于证明“无 ontologies 时字节不变”）。 */
const expectedPatch = ({ roleId = ROLE_ID, toolAllow = ['erp.query_work_order'], toolDeny = ['erp.update_work_order_status'], skills = [SKILL.assetId] } = {}) => [
  { id: 'agent-preset-registry', name: '@deepseek-ai/dsh-agent-preset-registry', config: { default: roleId } },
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
  { id: 'sdk-preset-binding', name: '@mfg/sdk-preset-binding', config: { presetId: roleId } },
  ...(skills.length > 0 ? [{ id: 'artifact-skill-provider', name: '@mfg/artifact-skill-provider', config: {} }] : []),
];

const PROVIDER_ROW = { id: 'mfg-ontology-provider', name: '@mfg/ontology-provider', config: {} };

test('assets.ontologies 非空 → patch 追加 @mfg/ontology-provider，且 content_digest 以 v3 覆盖投影', () => {
  const compiled = compileDshPackage(rolePackage({ assets: { ontologies: [ONTOLOGY] } }), COMPILER_VERSION, RUNTIME_VERSION, BINDINGS, [], [ONTOLOGY]);
  // 确定性：同输入两次编译逐字节相同。
  const again = compileDshPackage(rolePackage({ assets: { ontologies: [ONTOLOGY] } }), COMPILER_VERSION, RUNTIME_VERSION, BINDINGS, [], [ONTOLOGY]);
  assert.equal(JSON.stringify(again), JSON.stringify(compiled));

  // provider 行在既有 SKILL provider 之后追加，既有行（含 SKILL provider）顺序/内容不变。
  assert.equal(compiled.patch.length, expectedPatch().length + 1);
  assert.deepEqual(compiled.patch.slice(0, -1), expectedPatch());
  assert.deepEqual(compiled.patch.at(-1), PROVIDER_ROW);
  assert.deepEqual(compiled.patch.at(-1).config, {}, 'provider 根目录来自节点 MFG_ONTOLOGY_DIR，不写绝对路径');
  assert.deepEqual(compiled.profileBundleRefs, ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-sdk-app']);

  // patch 与 ontology 投影共同参与 v3 content_digest。
  const ontologyProjection = [{
    assetId: ONTOLOGY.assetId,
    assetVersionId: ONTOLOGY.versionId,
    version: ONTOLOGY.version,
    compiledDigest: ONTOLOGY.compiledDigest,
  }];
  assert.deepEqual(compiled.ontologies, ontologyProjection);
  assert.equal(compiled.contentDigestSchema, BUILD_CONTENT_DIGEST_SCHEMA_V3);
  const withProvider = digestContent({
    patch: compiled.patch,
    profileBundleRefs: compiled.profileBundleRefs,
    compilerVersion: COMPILER_VERSION,
    runtimeVersion: RUNTIME_VERSION,
    contentDigestSchema: BUILD_CONTENT_DIGEST_SCHEMA_V3,
    ontologies: ontologyProjection,
  });
  assert.equal(compiled.contentDigest, withProvider);
  assert.match(compiled.contentDigest, /^sha256:[0-9a-f]{64}$/);

  // 同一岗位包去掉 ontologies：摘要必须随之改变（证明该行确实参与摘要，而不是旁路事实）。
  const withoutOntology = compileDshPackage(rolePackage({ assets: { ontologies: [] } }), COMPILER_VERSION, RUNTIME_VERSION, BINDINGS);
  assert.notEqual(compiled.contentDigest, withoutOntology.contentDigest);
  assert.deepEqual(withoutOntology.patch, expectedPatch());

  // 节点侧算法一致：JSONB 乱序（键逆序）后 node digest 仍等于治理面 content_digest。
  const reverseKeys = (value) => {
    if (Array.isArray(value)) return value.map(reverseKeys);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.keys(value).reverse().map((key) => [key, reverseKeys(value[key])]));
    }
    return value;
  };
  const persisted = reverseKeys({
    dependency_manifest: {
      patch: compiled.patch,
      contentDigestSchema: compiled.contentDigestSchema,
      ontologies: compiled.ontologies,
    },
    profile_bundle_refs: compiled.profileBundleRefs,
    compiler_version: COMPILER_VERSION,
    runtime_version: RUNTIME_VERSION,
  });
  assert.equal(nodeDigestOf(artifactPayload(persisted)), compiled.contentDigest);

  console.log('P0-7-PATCH-EVIDENCE', JSON.stringify({
    providerRow: compiled.patch.at(-1),
    patchRows: compiled.patch.length,
    contentDigestWithOntologies: compiled.contentDigest,
    contentDigestWithoutOntologies: withoutOntology.contentDigest,
    nodeDigestAgrees: nodeDigestOf(artifactPayload(persisted)) === compiled.contentDigest,
    patchParticipatesInDigest: compiled.contentDigest !== withoutOntology.contentDigest,
  }, null, 2));
});

test('无 ontologies（缺省/空数组）→ patch 与 content_digest 逐字节不变', () => {
  for (const assets of [{ ontologies: [] }, {}]) {
    const compiled = compileDshPackage(rolePackage({ assets }), 'dsh-compiler-0.2.0', '0.2.1-rc.2', BINDINGS);
    const expected = expectedPatch();
    // 字节级比较（不是仅 deepEqual）：顺序、键序、空 config 都必须一致。
    assert.equal(JSON.stringify(compiled.patch), JSON.stringify(expected));
    assert.equal(compiled.contentDigest, digestContent({
      patch: expected,
      profileBundleRefs: compiled.profileBundleRefs,
      compilerVersion: 'dsh-compiler-0.2.0',
      runtimeVersion: '0.2.1-rc.2',
    }));
    assert.equal(compiled.patch.some((row) => row.name === '@mfg/ontology-provider'), false);
  }

  // 既有 SKILL provider 语义不变：声明 skills 时仍只有 artifact-skill-provider。
  const skillOnly = compileDshPackage({
    role_id: 'role.anomaly',
    assets: { tools: [], skills: [{ assetId: 'skill.quality.anomaly@1.0.0' }] },
    policies: {},
  }, 'dsh-compiler-0.2.0', '0.2.1-rc.2');
  assert.deepEqual(skillOnly.patch.at(-1), { id: 'artifact-skill-provider', name: '@mfg/artifact-skill-provider', config: {} });
  assert.equal(skillOnly.patch.some((row) => row.name === '@mfg/ontology-provider'), false);
});

test('节点 runtimePatch 能解析 @mfg/ontology-provider（bundle 存在即挂载，缺失即 fail-closed）', () => {
  const bundlesRoot = fileURLToPath(new URL('../../bundles/', import.meta.url));
  const compiled = compileDshPackage(rolePackage({ assets: { ontologies: [ONTOLOGY] } }), COMPILER_VERSION, RUNTIME_VERSION, BINDINGS, [], [ONTOLOGY]);
  const overlay = runtimePatch({ patch: compiled.patch }, bundlesRoot);
  const inserted = overlay[0].insert;
  const providerRow = inserted.find((row) => typeof row.name === 'string' && row.name.endsWith('/ontology-provider/index.js'));
  assert.ok(providerRow, 'runtimePatch must localize @mfg/ontology-provider to the bundle entry');
  assert.equal(existsSync(fileURLToPath(providerRow.name)), true);
  assert.equal(providerRow.id, 'mfg-ontology-provider');
  assert.deepEqual(providerRow.config, {});
  // 既有 SKILL provider 仍按原样本地化（不改语义）。
  assert.ok(inserted.some((row) => typeof row.name === 'string' && row.name.endsWith('/artifact-skill-provider/index.js')));
  // 节点安全覆盖仍追加在后（不因新增行改变）。
  assert.ok(inserted.some((row) => row.id === 'session-persistence-jsonl' && row.disabled === true));
});

test('不同 Ontology 内容改变 content_digest（投影不再能绕过工件完整性）但 patch 行不变', () => {
  const first = compileDshPackage(rolePackage({ assets: { ontologies: [ONTOLOGY] } }), COMPILER_VERSION, RUNTIME_VERSION, BINDINGS, [], [ONTOLOGY]);
  const changedOntology = { ...ONTOLOGY, assetId: 'ontology.erp-other', versionId: 'assetv_other', compiledDigest: 'sha256:' + 'b'.repeat(64) };
  const second = compileDshPackage(rolePackage({
    assets: { ontologies: [changedOntology] },
  }), COMPILER_VERSION, RUNTIME_VERSION, BINDINGS, [], [changedOntology]);
  // provider 行只 mount 读取桥；具体 ontology 版本/digest 由 v3 摘要与 ReleaseManifest 固定。
  assert.deepEqual(second.patch, first.patch);
  // ADR-0024：替换投影必须改变工件摘要，否则节点无法发现“投影与已签内容不一致”。
  assert.notEqual(second.contentDigest, first.contentDigest);
  assert.notDeepEqual(second.ontologies, first.ontologies);
});
