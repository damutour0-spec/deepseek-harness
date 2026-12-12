// GAPA-R4-01 / ADR-0024：BuildArtifact contentDigest v3 绑定 dependency_manifest.ontologies[]。
//
// 锁定：
//   1) 有 ontology 的构建进入 v3，替换/篡改投影（assetId/version/compiledDigest/assetVersionId）必须改变摘要；
//   2) 合法 v3 工件通过治理面复算与节点复算；
//   3) 历史 v1/v2 工件携带非空投影时 fail-closed（不得静默放行），无投影的历史工件仍按旧口径可复算；
//   4) Ontology 投影必须与已签 patch 中唯一的 Provider 行严格一致；无 ontology 的构建逐字节保持 v1。
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BUILD_CONTENT_DIGEST_SCHEMA_V3,
  assertArtifactOntologyProjection,
  buildArtifactContentDigestPayload,
  compileDshPackage,
  digestContent,
} from '../src/compiler.ts';
import {
  artifactPayload as nodeArtifactPayload,
  assertOntologyProjectionBound,
  digestOf as nodeDigestOf,
} from '../../node-agent/node-agent.mjs';

const COMPILER = 'dsh-compiler-0.4.0';
const RUNTIME = '0.2.2-rc.1';
const BINDINGS = { 'assetv_tool_read': 'qms.search_quality_records' };
const TOOL = { assetId: 'tool.qms.search', versionId: 'assetv_tool_read' };
const PROVIDER_ROW = { id: 'mfg-ontology-provider', name: '@mfg/ontology-provider', config: {} };
const ONTOLOGY = {
  assetId: 'ontology.erp-kitting',
  versionId: 'assetv_ontology_erp_kitting_20261124',
  version: '1.0.0',
  compiledDigest: `sha256:${'a'.repeat(64)}`,
  schemaVersion: 'eaagp.ontology/v1',
};
const dependency = (overrides = {}) => ({
  assetId: ONTOLOGY.assetId,
  assetVersionId: ONTOLOGY.versionId,
  version: ONTOLOGY.version,
  compiledDigest: ONTOLOGY.compiledDigest,
  ...overrides,
});

// 治理面抛出的是 {status, code, message} 普通对象，不能按 Error.message 匹配。
function throwsCode(fn, code) {
  assert.throws(fn, (error) => {
    assert.equal(error.code, code);
    return true;
  });
}

function build(ontologies = [ONTOLOGY], dependencies = [dependency()]) {
  return compileDshPackage({
    role_id: 'role.kitting-checker',
    assets: { tools: [TOOL], skills: [], ontologies },
    policies: {},
  }, COMPILER, RUNTIME, BINDINGS, [], dependencies);
}

function artifactOf(compiled, overrides = {}) {
  return {
    dependency_manifest: {
      patch: compiled.patch,
      contentDigestSchema: compiled.contentDigestSchema,
      ontologies: compiled.ontologies,
    },
    profile_bundle_refs: compiled.profileBundleRefs,
    compiler_version: COMPILER,
    runtime_version: RUNTIME,
    content_digest: compiled.contentDigest,
    ...overrides,
  };
}

test('v3 digest covers the exact ontology projection and detects replacement', () => {
  const compiled = build();
  assert.equal(compiled.contentDigestSchema, BUILD_CONTENT_DIGEST_SCHEMA_V3);
  assert.deepEqual(compiled.ontologies, [dependency()]);
  assert.equal(compiled.contentDigest, digestContent({
    patch: compiled.patch,
    profileBundleRefs: compiled.profileBundleRefs,
    compilerVersion: COMPILER,
    runtimeVersion: RUNTIME,
    contentDigestSchema: BUILD_CONTENT_DIGEST_SCHEMA_V3,
    ontologies: [dependency()],
  }));

  // 任一固定事实变化都必须改变摘要。
  for (const changed of [
    dependency({ assetId: 'ontology.other' }),
    dependency({ version: '9.9.9' }),
    dependency({ compiledDigest: `sha256:${'b'.repeat(64)}` }),
    dependency({ assetVersionId: 'assetv_other' }),
  ]) {
    const altered = build([{ ...ONTOLOGY, assetId: changed.assetId, versionId: changed.assetVersionId, version: changed.version, compiledDigest: changed.compiledDigest }], [changed]);
    assert.notEqual(altered.contentDigest, compiled.contentDigest);
  }

  // 治理面与节点按同一 canonical payload 复算（JSONB 键逆序也一致）。
  const reverseKeys = (value) => {
    if (Array.isArray(value)) return value.map(reverseKeys);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.keys(value).reverse().map((key) => [key, reverseKeys(value[key])]));
    }
    return value;
  };
  const artifact = reverseKeys(artifactOf(compiled));
  assert.equal(digestContent(buildArtifactContentDigestPayload(artifact)), compiled.contentDigest);
  assert.equal(nodeDigestOf(nodeArtifactPayload(artifact)), compiled.contentDigest);
  assert.deepEqual(assertArtifactOntologyProjection(artifact), [dependency()]);
  assert.deepEqual(assertOntologyProjectionBound(artifact), [dependency()]);
});

test('legacy v1/v2 artifacts carrying an ontology projection fail closed', () => {
  const compiled = build();
  // 旧口径（v1）摘要：manifest 已含 ontologies，但 content_digest 未覆盖它。
  const legacy = artifactOf(compiled, {
    dependency_manifest: { patch: compiled.patch, ontologies: compiled.ontologies },
  });
  legacy.content_digest = digestContent({
    patch: compiled.patch,
    profileBundleRefs: compiled.profileBundleRefs,
    compilerVersion: COMPILER,
    runtimeVersion: RUNTIME,
  });
  assert.equal(nodeDigestOf(nodeArtifactPayload(legacy)), legacy.content_digest, 'legacy digest computation itself is unchanged');

  // 不得静默放行：历史工艺必须显式按 v3 重建。
  assert.throws(() => assertArtifactOntologyProjection(legacy), (error) => {
    assert.equal(error.code, 'ARTIFACT_ONTOLOGY_PROJECTION_UNBOUND');
    return true;
  });
  assert.throws(() => assertOntologyProjectionBound(legacy), /rebuild as eaagp\.build-content-digest\/v3/);

  // v2（knowledge）同样不能携带未绑定投影。
  const v2 = structuredClone(legacy);
  v2.dependency_manifest.contentDigestSchema = 'eaagp.build-content-digest/v2';
  assert.throws(() => assertArtifactOntologyProjection(v2), (error) => {
    assert.equal(error.code, 'ARTIFACT_ONTOLOGY_PROJECTION_UNBOUND');
    return true;
  });

  // 无投影的历史工件仍按旧口径复算（兼容，不重写）。
  const plain = compileDshPackage({
    role_id: 'role.tools-only',
    assets: { tools: [TOOL], skills: [] },
    policies: {},
  }, COMPILER, RUNTIME, BINDINGS);
  const noProjection = {
    dependency_manifest: { patch: plain.patch },
    profile_bundle_refs: plain.profileBundleRefs,
    compiler_version: COMPILER,
    runtime_version: RUNTIME,
  };
  assert.deepEqual(assertArtifactOntologyProjection(noProjection), []);
  assert.equal(digestContent(buildArtifactContentDigestPayload(noProjection)), digestContent({
    patch: plain.patch,
    profileBundleRefs: plain.profileBundleRefs,
    compilerVersion: COMPILER,
    runtimeVersion: RUNTIME,
  }));
});

test('ontology projection must match the unique signed Provider row', () => {
  const compiled = build();
  throwsCode(() => assertArtifactOntologyProjection(artifactOf(compiled, {
    dependency_manifest: { patch: compiled.patch.filter((row) => row.name !== '@mfg/ontology-provider'), contentDigestSchema: compiled.contentDigestSchema, ontologies: compiled.ontologies },
  })), 'ARTIFACT_ONTOLOGY_PROVIDER_MISMATCH');
  throwsCode(() => assertArtifactOntologyProjection(artifactOf(compiled, {
    dependency_manifest: { patch: [...compiled.patch, PROVIDER_ROW], contentDigestSchema: compiled.contentDigestSchema, ontologies: compiled.ontologies },
  })), 'ARTIFACT_ONTOLOGY_PROVIDER_MISMATCH');
  throwsCode(() => assertArtifactOntologyProjection({
    dependency_manifest: { patch: [PROVIDER_ROW] },
    profile_bundle_refs: compiled.profileBundleRefs,
    compiler_version: COMPILER,
    runtime_version: RUNTIME,
  }), 'ARTIFACT_ONTOLOGY_PROVIDER_MISMATCH');

  // 空投影不能标记 v3（否则摘要 Shape 与语义分叉）。
  throwsCode(() => assertArtifactOntologyProjection({
    dependency_manifest: { patch: compiled.patch, contentDigestSchema: BUILD_CONTENT_DIGEST_SCHEMA_V3, ontologies: [] },
    profile_bundle_refs: compiled.profileBundleRefs,
    compiler_version: COMPILER,
    runtime_version: RUNTIME,
  }), 'ARTIFACT_ONTOLOGY_PROJECTION_EMPTY');
});

test('no-ontology builds stay byte-for-byte v1 and do not add a Provider row', () => {
  const compiled = compileDshPackage({
    role_id: 'role.tools-only',
    assets: { tools: [TOOL], skills: [] },
    policies: {},
  }, COMPILER, RUNTIME, BINDINGS);
  assert.equal(compiled.contentDigestSchema, undefined);
  assert.equal(compiled.ontologies, undefined);
  assert.equal(compiled.patch.some((row) => row.name === '@mfg/ontology-provider'), false);
  assert.equal(compiled.contentDigest, digestContent({
    patch: compiled.patch,
    profileBundleRefs: compiled.profileBundleRefs,
    compilerVersion: COMPILER,
    runtimeVersion: RUNTIME,
  }));
  assert.deepEqual(assertArtifactOntologyProjection({
    dependency_manifest: { patch: compiled.patch },
    profile_bundle_refs: compiled.profileBundleRefs,
    compiler_version: COMPILER,
    runtime_version: RUNTIME,
  }), []);
});

test('compiler rejects ontology digest dependencies that do not match the declared closure', () => {
  throwsCode(() => build([ONTOLOGY], [dependency()].concat([dependency({ assetVersionId: 'assetv_extra' })])),
    'ONTOLOGY_DEPENDENCY_MISMATCH');
});
