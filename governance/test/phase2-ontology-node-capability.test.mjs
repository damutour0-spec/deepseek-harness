// EAAGP-PHASE2-P0 / P0-5b：节点 capability 上报 → ONTOLOGY 下发 gate。
//
// 契约：docs/contracts/phase2-ontology-artifact-delivery.md §2.2（capability gate）与 §5。
// 覆盖：
//   1) 纯函数：capabilities 规范化（非数组=未上报、过滤非法项、去重排序）与 gate 优先级；
//   2) SessionManifest：节点声明 `ontology.artifact.v1` → 下发；已上报但未声明 → 不下发（即使 env=on）；
//      未上报 → 回退 env（旧节点兼容）；显式 ontologyDelivery 覆盖最高；
//   3) 节点心跳：capabilities 规范化后写 node.capabilities；旧节点空体保持既有心跳语义；
//   4) 资源→节点映射读取：FLT 权威行存在→能力；不存在→null（未知，回退 env）。
//
// 真实性边界：心跳用假 Pool 验证路由/SQL 形状；不连接真实治理面、不部署、不连接 DSH。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import Fastify from 'fastify';

process.env.AUTH_DISABLED = 'true';

const { canonicalJson } = await import('../src/compiler.ts');
const {
  ONTOLOGY_DELIVERY_GATE_ENV,
  ONTOLOGY_NODE_CAPABILITY,
  NODE_CAPABILITIES_MAX,
  normalizeNodeCapabilities,
  nodeSupportsOntologyDelivery,
  ontologyDeliveryEnabled,
  ontologyDeliveryForNode,
} = await import('../src/delivery/capabilities.ts');
const { getNodeCapabilities, getNodeCapabilitiesForResource } = await import('../src/delivery/node-capabilities.ts');
const { registerFleetV1 } = await import('../src/fleet-v1.ts');
const { createDeliveryFixture, D } = await import('./deliv-fixture.mjs');

const fixture = createDeliveryFixture();
const COMPILED = {
  apiVersion: 'eaagp.io/v1',
  kind: 'Ontology',
  schemaVersion: 'eaagp.ontology/v1',
  metadata: { name: 'erp-kitting', version: '0.1.0' },
  domain: { id: 'manufacturing', name: '制造业务' },
  objects: [],
  relations: [],
  actions: [],
  rules: [],
  counts: { objects: 0, properties: 0, relations: 0, actions: 0, rules: 0 },
  toolRefs: [],
};
const COMPILED_JSON = canonicalJson(COMPILED);
const COMPILED_BYTES = Buffer.from(COMPILED_JSON, 'utf8');
const COMPILED_DIGEST = 'sha256:' + createHash('sha256').update(COMPILED_BYTES).digest('hex');
const SOURCE_DIGEST = D('3');

function ontologyEntry() {
  return {
    type: 'ONTOLOGY',
    ref: 'ontology.erp-kitting',
    version: '0.1.0',
    digest: COMPILED_DIGEST,
    delivery: 'ARTIFACT',
    mandatory: true,
    metadata: {
      schemaVersion: 'eaagp.ontology/v1',
      compilerVersion: 'ontology-compiler/0.1.0',
      sourceDigest: SOURCE_DIGEST,
      contentDigest: COMPILED_DIGEST,
      toolRefs: [],
      mediaType: 'application/vnd.eaagp.ontology+json',
      size: COMPILED_BYTES.length,
    },
  };
}

function releaseWithOntology() {
  const base = fixture.buildReleaseManifest();
  return fixture.buildReleaseManifest({ entries: [...base.entries, ontologyEntry()] });
}

function ontologyEntries(result) {
  return result.manifest.entries.filter((entry) => entry.type === 'ONTOLOGY');
}

function withGateEnv(value, fn) {
  const previous = process.env[ONTOLOGY_DELIVERY_GATE_ENV];
  if (value === undefined) delete process.env[ONTOLOGY_DELIVERY_GATE_ENV];
  else process.env[ONTOLOGY_DELIVERY_GATE_ENV] = value;
  try {
    return fn();
  } finally {
    if (previous === undefined) delete process.env[ONTOLOGY_DELIVERY_GATE_ENV];
    else process.env[ONTOLOGY_DELIVERY_GATE_ENV] = previous;
  }
}

test('normalizeNodeCapabilities：非数组=未上报；过滤非法项、去重并确定性排序', () => {
  assert.equal(normalizeNodeCapabilities(undefined), null);
  assert.equal(normalizeNodeCapabilities(null), null);
  assert.equal(normalizeNodeCapabilities('ontology.artifact.v1'), null);
  assert.deepEqual(normalizeNodeCapabilities([]), []);
  assert.deepEqual(
    normalizeNodeCapabilities([' ontology.artifact.v1 ', 'ontology.artifact.v1', 'unknown.capability.v1', 42, '', 'bad capability']),
    ['ontology.artifact.v1', 'unknown.capability.v1'],
  );
  const many = Array.from({ length: NODE_CAPABILITIES_MAX + 10 }, (_, index) => `cap.${String(index).padStart(3, '0')}.v1`);
  assert.equal(normalizeNodeCapabilities(many).length, NODE_CAPABILITIES_MAX);
  assert.equal(nodeSupportsOntologyDelivery([ONTOLOGY_NODE_CAPABILITY]), true);
  assert.equal(nodeSupportsOntologyDelivery([]), false);
  assert.equal(nodeSupportsOntologyDelivery(null), false);
});

test('ontologyDeliveryForNode：已上报由能力决定；未上报回退环境变量；显式开关最高', () => {
  assert.equal(ONTOLOGY_NODE_CAPABILITY, 'ontology.artifact.v1');
  withGateEnv(undefined, () => {
    assert.equal(ontologyDeliveryEnabled(), false);
    assert.equal(ontologyDeliveryForNode(undefined), false);
    assert.equal(ontologyDeliveryForNode(null), false);
    assert.equal(ontologyDeliveryForNode([ONTOLOGY_NODE_CAPABILITY]), true);
  });
  withGateEnv('enabled', () => {
    assert.equal(ontologyDeliveryForNode(undefined), true);
    assert.equal(ontologyDeliveryForNode(null), true);
    // 节点已明确上报但未声明该能力 → 即使 env=on 也不下发（旧节点不被破坏）。
    assert.equal(ontologyDeliveryForNode([]), false);
    assert.equal(ontologyDeliveryForNode(['unknown.capability.v1']), false);
  });
});

test('SessionManifest gate：声明 ontology.artifact.v1 → 下发 ONTOLOGY Entry（不依赖 env）', () => {
  withGateEnv(undefined, () => {
    const result = fixture.buildSession({
      releaseManifest: releaseWithOntology(),
      nodeCapabilities: [ONTOLOGY_NODE_CAPABILITY],
    });
    const entries = ontologyEntries(result);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].digest, COMPILED_DIGEST);
    assert.equal(entries[0].metadata.sourceDigest, SOURCE_DIGEST);
    assert.ok(!result.limitations.some((line) => line.includes('withheld')));
  });
});

test('SessionManifest gate：已上报但无能力 → 不下发，即使 EAAGP_ONTOLOGY_DELIVERY=on', () => {
  withGateEnv('on', () => {
    const result = fixture.buildSession({
      releaseManifest: releaseWithOntology(),
      nodeCapabilities: [],
    });
    assert.deepEqual(ontologyEntries(result), []);
    assert.ok(
      result.limitations.some((line) => line.includes('capability gate is OFF') && line.includes(ONTOLOGY_NODE_CAPABILITY)),
      JSON.stringify(result.limitations),
    );
  });
});

test('SessionManifest gate：未上报 capability → 回退环境变量（旧节点兼容）', () => {
  withGateEnv('on', () => {
    const result = fixture.buildSession({ releaseManifest: releaseWithOntology() });
    assert.equal(ontologyEntries(result).length, 1);
  });
  withGateEnv(undefined, () => {
    const result = fixture.buildSession({ releaseManifest: releaseWithOntology(), nodeCapabilities: undefined });
    assert.deepEqual(ontologyEntries(result), []);
    assert.ok(result.limitations.some((line) => line.includes(ONTOLOGY_DELIVERY_GATE_ENV) && line.includes('unset')));
  });
});

test('SessionManifest gate：显式 ontologyDelivery 覆盖节点 capability（测试/运维显式开关）', () => {
  const forcedOff = fixture.buildSession({
    releaseManifest: releaseWithOntology(),
    nodeCapabilities: [ONTOLOGY_NODE_CAPABILITY],
    ontologyDelivery: false,
  });
  assert.deepEqual(ontologyEntries(forcedOff), []);

  const forcedOn = fixture.buildSession({
    releaseManifest: releaseWithOntology(),
    nodeCapabilities: [],
    ontologyDelivery: true,
  });
  assert.equal(ontologyEntries(forcedOn).length, 1);
});

test('节点心跳：capabilities 规范化后写 node.capabilities；空体/非法类型保持既有心跳语义', async () => {
  const queries = [];
  const pool = {
    query: async (text, values = []) => {
      queries.push({ text, values });
      if (values[0] === 'missing') return { rows: [] };
      return {
        rows: [{
          id: values[0],
          capabilities: typeof values[1] === 'string' ? JSON.parse(values[1]) : [],
        }],
      };
    },
  };
  const app = Fastify();
  registerFleetV1(app, pool);
  await app.ready();
  try {
    const reported = await app.inject({
      method: 'POST',
      url: '/api/v1/nodes/node-a/heartbeat',
      payload: { capabilities: [' ontology.artifact.v1 ', 'ontology.artifact.v1', 'unknown.capability.v1', 7] },
    });
    assert.equal(reported.statusCode, 200, reported.body);
    const write = queries.at(-1);
    assert.match(write.text, /capabilities=\$2::jsonb/);
    assert.deepEqual(JSON.parse(write.values[1]), [ONTOLOGY_NODE_CAPABILITY, 'unknown.capability.v1']);

    const legacy = await app.inject({ method: 'POST', url: '/api/v1/nodes/node-a/heartbeat', payload: {} });
    assert.equal(legacy.statusCode, 200, legacy.body);
    assert.doesNotMatch(queries.at(-1).text, /capabilities/);

    const invalid = await app.inject({
      method: 'POST',
      url: '/api/v1/nodes/node-a/heartbeat',
      payload: { capabilities: 'ontology.artifact.v1' },
    });
    assert.equal(invalid.statusCode, 200, invalid.body);
    assert.doesNotMatch(queries.at(-1).text, /capabilities/);

    const missing = await app.inject({ method: 'POST', url: '/api/v1/nodes/missing/heartbeat', payload: {} });
    assert.equal(missing.statusCode, 404, missing.body);
  } finally {
    await app.close();
  }
});

test('资源→节点能力读取：FLT 权威行存在→能力；不存在/非数组→null 或空数组（fail-closed）', async () => {
  const seen = [];
  const db = {
    query: async (text, values) => {
      seen.push({ text, values });
      return { rows: [{ capabilities: ['ontology.artifact.v1'] }] };
    },
  };
  assert.deepEqual(await getNodeCapabilitiesForResource(db, { tenantId: 'tenant-a', resourceId: 'dshres.1' }), [ONTOLOGY_NODE_CAPABILITY]);
  assert.match(seen[0].text, /flt_dsh_resource/);
  assert.match(seen[0].text, /JOIN node/);
  assert.deepEqual(seen[0].values, ['dshres.1', 'tenant-a']);

  assert.equal(await getNodeCapabilitiesForResource({ query: async () => ({ rows: [] }) }, { tenantId: 't', resourceId: 'r' }), null);
  assert.deepEqual(
    await getNodeCapabilitiesForResource({ query: async () => ({ rows: [{ capabilities: { not: 'array' } }] }) }, { tenantId: 't', resourceId: 'r' }),
    [],
  );

  assert.equal(await getNodeCapabilities({ query: async () => ({ rows: [] }) }, 'node-x'), null);
  assert.deepEqual(
    await getNodeCapabilities({ query: async () => ({ rows: [{ capabilities: ['ontology.artifact.v1'] }] }) }, 'node-x'),
    [ONTOLOGY_NODE_CAPABILITY],
  );
});
