// P1-BA-KD：BuildArtifact contentDigest 绑定 knowledge 依赖（ADR-0020）。
//
// 锁定四类回归：
//   1) tools-only 新构建仍逐字节使用 v1 摘要（历史/既有部署脚本不受影响）；
//   2) knowledge+tool 的摘要必须不同于同一 tools-only 摘要；
//   3) knowledge-only 与不同 knowledge digest 必须产生不同摘要；
//   4) 历史工件（dependency_manifest.knowledge 存在但无 v2 marker）读取/复算仍按 v1，不因新口径改变。
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BUILD_CONTENT_DIGEST_SCHEMA_V2,
  buildArtifactContentDigestPayload,
  compileDshPackage,
  digestContent,
  normalizeBuildKnowledgeDependencies,
} from '../src/compiler.ts';
import { artifactPayload as nodeArtifactPayload, digestOf as nodeDigestOf } from '../../node-agent/node-agent.mjs';

const COMPILER = 'dsh-compiler-0.4.0';
const RUNTIME = '0.2.2-rc.1';
const PROFILE_BUNDLES = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-sdk-app'];
const TOOL_BINDINGS = { 'tool.qms.search@1.0.1': 'qms.search_quality_records' };
const TOOL = { assetId: 'tool.qms.search', versionId: 'tool.qms.search@1.0.1' };
const KNOWLEDGE = {
  assetId: 'knowledge.mfg-quality',
  assetVersionId: 'knowledge.mfg-quality@1.0.0',
  version: '1.0.0',
  digest: `sha256:${'c9f343cb'.repeat(8)}`,
};
const KNOWLEDGE_CHANGED = { ...KNOWLEDGE, digest: `sha256:${'11111111'.repeat(8)}` };

function rolePackage(assets) {
  return { role_id: 'role.qms-e2e', assets, policies: { toolDeny: [] } };
}

test('tools-only BuildArtifact keeps the historical v1 contentDigest byte-for-byte', () => {
  const compiled = compileDshPackage(
    rolePackage({ tools: [TOOL], skills: [] }), COMPILER, RUNTIME, TOOL_BINDINGS,
  );
  const legacy = digestContent({
    patch: compiled.patch,
    profileBundleRefs: PROFILE_BUNDLES,
    compilerVersion: COMPILER,
    runtimeVersion: RUNTIME,
  });
  assert.equal(compiled.contentDigest, legacy);
  assert.equal(compiled.contentDigestSchema, undefined);
  assert.equal(compiled.knowledge, undefined);
});

test('knowledge+tool BuildArtifact digest covers exact knowledge id@version+digest and differs from tools-only', () => {
  const toolsOnly = compileDshPackage(
    rolePackage({ tools: [TOOL], skills: [] }), COMPILER, RUNTIME, TOOL_BINDINGS,
  );
  const withKnowledge = compileDshPackage(
    rolePackage({ tools: [TOOL], knowledge: [{ versionId: KNOWLEDGE.assetVersionId }], skills: [] }),
    COMPILER, RUNTIME, TOOL_BINDINGS, [KNOWLEDGE],
  );
  assert.notEqual(withKnowledge.contentDigest, toolsOnly.contentDigest, 'knowledge+tool must not share the tools-only digest');
  assert.equal(withKnowledge.contentDigestSchema, BUILD_CONTENT_DIGEST_SCHEMA_V2);
  assert.deepEqual(withKnowledge.knowledge, [KNOWLEDGE]);
  assert.equal(withKnowledge.contentDigest, digestContent({
    patch: withKnowledge.patch,
    profileBundleRefs: PROFILE_BUNDLES,
    compilerVersion: COMPILER,
    runtimeVersion: RUNTIME,
    contentDigestSchema: BUILD_CONTENT_DIGEST_SCHEMA_V2,
    knowledge: [KNOWLEDGE],
  }));
});

test('knowledge-only digest is distinct and a changed knowledge digest changes the artifact digest', () => {
  const knowledgeOnly = compileDshPackage(
    rolePackage({ knowledge: [{ versionId: KNOWLEDGE.assetVersionId }], skills: [] }),
    COMPILER, RUNTIME, {}, [KNOWLEDGE],
  );
  const toolsOnly = compileDshPackage(
    rolePackage({ tools: [TOOL], skills: [] }), COMPILER, RUNTIME, TOOL_BINDINGS,
  );
  assert.notEqual(knowledgeOnly.contentDigest, toolsOnly.contentDigest);

  const changed = compileDshPackage(
    rolePackage({ knowledge: [{ versionId: KNOWLEDGE.assetVersionId }], skills: [] }),
    COMPILER, RUNTIME, {}, [KNOWLEDGE_CHANGED],
  );
  assert.notEqual(changed.contentDigest, knowledgeOnly.contentDigest);
});

test('normalization sorts and de-duplicates knowledge before hashing', () => {
  const reversed = normalizeBuildKnowledgeDependencies([
    { ...KNOWLEDGE, digest: KNOWLEDGE.digest },
    { assetId: 'knowledge.a', assetVersionId: 'knowledge.a@1.0.0', version: '1.0.0', digest: `sha256:${'a'.repeat(64)}` },
    { ...KNOWLEDGE, digest: KNOWLEDGE.digest },
  ]);
  assert.deepEqual(reversed.map((item) => item.assetVersionId), ['knowledge.a@1.0.0', KNOWLEDGE.assetVersionId]);
});

test('historical artifact with dependency_manifest.knowledge but no v2 marker is still verified with v1 (not rewritten)', () => {
  // 复刻 P1-C1 的 ba.1796015493177：manifest 已含 knowledge，但 content_digest 仍是 tools-only 口径。
  const legacy = compileDshPackage(
    rolePackage({ tools: [TOOL], knowledge: [{ versionId: KNOWLEDGE.assetVersionId }], skills: [] }),
    COMPILER, RUNTIME, TOOL_BINDINGS,
  );
  const historical = {
    dependency_manifest: { patch: legacy.patch, knowledge: [KNOWLEDGE] },
    profile_bundle_refs: PROFILE_BUNDLES,
    compiler_version: COMPILER,
    runtime_version: RUNTIME,
    content_digest: legacy.contentDigest,
  };
  assert.equal(digestContent(buildArtifactContentDigestPayload(historical)), historical.content_digest);
  assert.equal(nodeDigestOf(nodeArtifactPayload(historical)), historical.content_digest);

  // 同一组 patch/profile/runtime 一旦声明 v2，摘要必须不同（新构建才生效）。
  const v2 = { ...historical, dependency_manifest: { ...historical.dependency_manifest, contentDigestSchema: BUILD_CONTENT_DIGEST_SCHEMA_V2 } };
  assert.notEqual(digestContent(buildArtifactContentDigestPayload(v2)), historical.content_digest);
});

test('governance compiler and node-agent agree on the v2 knowledge payload after JSONB key reordering', () => {
  const compiled = compileDshPackage(
    rolePackage({ tools: [TOOL], knowledge: [{ versionId: KNOWLEDGE.assetVersionId }], skills: [] }),
    COMPILER, RUNTIME, TOOL_BINDINGS, [KNOWLEDGE],
  );
  const reverseKeys = (value) => {
    if (Array.isArray(value)) return value.map(reverseKeys);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.keys(value).reverse().map((key) => [key, reverseKeys(value[key])]));
    }
    return value;
  };
  const full = reverseKeys({
    dependency_manifest: {
      patch: compiled.patch,
      contentDigestSchema: BUILD_CONTENT_DIGEST_SCHEMA_V2,
      knowledge: [KNOWLEDGE],
    },
    profile_bundle_refs: PROFILE_BUNDLES,
    compiler_version: COMPILER,
    runtime_version: RUNTIME,
    content_digest: compiled.contentDigest,
  });
  assert.equal(nodeDigestOf(nodeArtifactPayload(full)), compiled.contentDigest);
  assert.equal(digestContent(buildArtifactContentDigestPayload(full)), compiled.contentDigest);
});
