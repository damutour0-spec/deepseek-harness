import assert from 'node:assert/strict';
import test from 'node:test';
import { canonicalJson, compileDshPackage, digestContent } from '../src/compiler.ts';
import { artifactPayload, digestOf as nodeDigestOf } from '../../node-agent/node-agent.mjs';

test('DSH compiler emits a deterministic full SHA-256 digest', () => {
  const rolePackage = {
    role_id: 'role.quality-anomaly',
    assets: {
      tools: [{ assetId: 'tool.qms.read', versionId: 'tool.qms.read@1.0.0' }],
      skills: [{ assetId: 'skill.quality.anomaly@1.0.0' }],
    },
    policies: { toolDeny: ['mcp__qms__write_anomaly'] },
  };
  const bindings = { 'tool.qms.read@1.0.0': 'mcp__qms__read_anomaly' };

  const first = compileDshPackage(rolePackage, 'dsh-compiler-1.0.0', '0.2.1-rc.2', bindings);
  const second = compileDshPackage(rolePackage, 'dsh-compiler-1.0.0', '0.2.1-rc.2', bindings);
  const expected = digestContent({
    patch: first.patch,
    profileBundleRefs: first.profileBundleRefs,
    compilerVersion: 'dsh-compiler-1.0.0',
    runtimeVersion: '0.2.1-rc.2',
  });

  assert.equal(first.contentDigest, expected);
  assert.equal(second.contentDigest, expected);
  assert.match(first.contentDigest, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(first.patch[0], {
    id: 'agent-preset-registry',
    name: '@deepseek-ai/dsh-agent-preset-registry',
    config: { default: 'role.quality-anomaly' },
  });
  const preset = first.patch[1];
  assert.equal(preset.config.id, 'role.quality-anomaly');
  assert.equal(preset.config.plugins[0].config.presetId, 'role.quality-anomaly');
  assert.deepEqual(preset.config.plugins[0].config.toolAllow, ['mcp__qms__read_anomaly']);
  assert.deepEqual(first.patch[2], {
    id: 'sdk-preset-binding',
    name: '@mfg/sdk-preset-binding',
    config: { presetId: 'role.quality-anomaly' },
  });
  assert.deepEqual(first.profileBundleRefs, ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-sdk-app']);
});

test('compiler and node agree after JSONB reorders nested object keys', () => {
  const compiled = compileDshPackage({
    role_id: 'role.connectivity-check',
    assets: { tools: [{ assetId: 'tool.qms.read' }], skills: [] },
    policies: { toolDeny: ['tool.qms.write'] },
  }, 'dsh-compiler-0.1.0', '0.2.1-rc.3');
  const reverseKeys = (value) => {
    if (Array.isArray(value)) return value.map(reverseKeys);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.keys(value).reverse().map((key) => [key, reverseKeys(value[key])]));
    }
    return value;
  };
  const persistedArtifact = reverseKeys({
    dependency_manifest: { patch: compiled.patch },
    profile_bundle_refs: compiled.profileBundleRefs,
    compiler_version: 'dsh-compiler-0.1.0',
    runtime_version: '0.2.1-rc.3',
  });

  assert.notEqual(JSON.stringify(persistedArtifact.dependency_manifest.patch), JSON.stringify(compiled.patch));
  assert.equal(nodeDigestOf(artifactPayload(persistedArtifact)), compiled.contentDigest);
  assert.equal(canonicalJson({ b: 1, a: { d: 2, c: 3 } }), '{"a":{"c":3,"d":2},"b":1}');
});

test('new compiler rejects a Tool AssetVersion without a runtime binding', () => {
  assert.throws(() => compileDshPackage({
    role_id: 'role.missing-binding',
    assets: { tools: [{ assetId: 'tool.qms.read', versionId: 'tool.qms.read@1.0.0' }] },
  }, 'dsh-compiler-0.2.0', '0.2.1-rc.3'), (error) => {
    assert.equal(error.code, 'TOOL_RUNTIME_BINDING_REQUIRED');
    assert.equal(error.status, 422);
    return true;
  });
});
