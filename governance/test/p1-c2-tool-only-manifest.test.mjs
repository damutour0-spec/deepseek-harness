// P1-C2 回归：无 ontology 岗位包的 `dependency_manifest.tools` 闭包（不依赖 assets.ontologies）。
import assert from 'node:assert/strict';
import test from 'node:test';

import { buildToolOnlyDependencyManifest } from '../src/ontology-delivery.ts';

const TOOL_VERSION = 'tool.qms.search_quality_records@1.0.1';

function fakePool(assets) {
  return {
    async query(text) {
      if (/FROM role_package WHERE id=\$1/.test(text)) {
        return { rows: [{ id: 'role.test@1.0.0', assets }] };
      }
      if (/FROM asset_version av JOIN asset_definition ad/.test(text)) {
        return {
          rows: [{
            id: TOOL_VERSION,
            asset_id: 'tool.qms.search_quality_records',
            version: '1.0.1',
            content_digest: `sha256:${'a'.repeat(64)}`,
            schedule: undefined,
            schema: {
              schemaVersion: 'eaagp.tool/v2',
              runtimeToolName: 'qms.search_quality_records',
              executionMode: 'gateway',
              namespace: 'qms',
            },
            version_status: 'PUBLISHED',
            definition_status: 'ACTIVE',
            tenant_id: 'tenant-a',
            asset_type_code: 'tool',
            canonical_kind: null,
            kind: null,
          }],
        };
      }
      return { rows: [] };
    },
  };
}

test('P1-C2：无 ontology + assets.tools → dependency_manifest.tools 生成', async () => {
  const manifest = await buildToolOnlyDependencyManifest(fakePool({ tools: [TOOL_VERSION] }), 'role.test@1.0.0');
  assert.ok(manifest, 'manifest should be produced');
  assert.equal(manifest.schemaVersion, 'eaagp.build-dependency-manifest/v1');
  assert.deepEqual(manifest.ontologies, []);
  assert.equal(manifest.tools.length, 1);
  assert.equal(manifest.tools[0].assetId, 'tool.qms.search_quality_records');
  assert.equal(manifest.tools[0].assetVersionId, TOOL_VERSION);
  assert.equal(manifest.tools[0].version, '1.0.1');
  assert.equal(manifest.tools[0].executionMode, 'gateway');
  assert.equal(manifest.tools[0].runtimeToolName, 'qms.search_quality_records');
  assert.match(manifest.closureDigest, /^sha256:[0-9a-f]{64}$/);
});

test('P1-C2：无 tools 岗位包 → 返回 null（保持既有 {patch} 行为）', async () => {
  const manifest = await buildToolOnlyDependencyManifest(fakePool({}), 'role.test@1.0.0');
  assert.equal(manifest, null);
});
