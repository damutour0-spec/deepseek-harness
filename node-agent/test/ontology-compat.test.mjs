// P0-5 兼容矩阵：无 ONTOLOGY 的 manifest 行为与基线一致；未知 ENTRY_TYPE 仍 fail-closed；
// capability gate 的节点侧语义（新节点两种 manifest 都能处理）；Ontology 注入 ≠ 授权。
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_MANDATORY,
  DELIVERY_BY_TYPE,
  ENTRY_TYPES,
  normalizeSessionEntries,
} from '../session-protocol.mjs';
import { ONTOLOGY_LOAD_ERRORS } from '../ontology-artifact.mjs';
import { validateReadyEvidenceLocal } from '../session-ready.mjs';
import { createSessionFixture } from './session-fixtures.mjs';
import { createOntologySession } from './ontology-fixtures.mjs';

test('ENTRY_TYPES 兼容矩阵：保留全部基线类型，追加 ONTOLOGY 与 P1-5 KNOWLEDGE/CONTEXT（未知类型仍 fail-closed）', () => {
  assert.deepEqual(
    ENTRY_TYPES,
    ['ROLE', 'SKILL', 'TOOL', 'KB', 'POLICY', 'MODEL', 'MEMORY', 'RUNTIME', 'ONTOLOGY', 'KNOWLEDGE', 'CONTEXT'],
  );
  assert.deepEqual(DELIVERY_BY_TYPE.ONTOLOGY, ['ARTIFACT']);
  assert.equal(DEFAULT_MANDATORY.ONTOLOGY, true);

  // 旧节点语义：未知类型在 manifest 规范化阶段直接拒绝，不会"忽略后继续"。
  const fixture = createSessionFixture();
  const unknown = fixture.entries.map((entry) => ({ ...entry }));
  unknown[0] = { ...unknown[0], type: 'PLUGIN' };
  assert.throws(
    () => normalizeSessionEntries(unknown),
    (error) => {
      assert.equal(error?.code, 'MF_ENTRY_TYPE_UNSUPPORTED');
      return true;
    },
  );
});

test('无 ONTOLOGY 的 manifest：装载结果与基线一致（无 ontologies、无额外 artifacts、仍 READY）', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ontology-baseline-'));
  try {
    const fixture = createSessionFixture();
    const report = await fixture.load({ artifactRoot: join(root, 'sessions') });
    assert.equal(report.status, 'READY', JSON.stringify(report.failures));
    assert.equal(report.loaded.length, fixture.entries.length);
    assert.deepEqual(report.ontologies, []);
    assert.equal(report.artifacts.length, 1);
    assert.equal(report.artifacts[0].type, 'SKILL');
    assert.equal(report.loaded.some((record) => record.type === 'ONTOLOGY'), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('capability gate：gate off 的旧 manifest（无 ONTOLOGY）与 gate on 的新 manifest 都能被新节点处理', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ontology-gate-'));
  try {
    // gate off（治理面默认）：manifest 不含 ONTOLOGY → 基线行为。
    const withoutOntology = createOntologySession({ omitOntology: true });
    const baseline = await withoutOntology.load({ artifactRoot: join(root, 'sessions'), ontologyRoot: join(root, 'ontologies') });
    assert.equal(baseline.status, 'READY');
    assert.deepEqual(baseline.ontologies, []);

    // gate on：manifest 含 ONTOLOGY → 新节点消费；两者互不影响。
    const withOntology = createOntologySession();
    const consumed = await withOntology.load({ artifactRoot: join(root, 'sessions'), ontologyRoot: join(root, 'ontologies') });
    assert.equal(consumed.status, 'READY');
    assert.equal(consumed.ontologies.length, 1);
    assert.equal(consumed.ontologies[0].status, 'LOADED');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('可选 ONTOLOGY 失败：显式 degraded（不静默丢弃），不阻塞 Ready', async () => {
  const session = createOntologySession();
  const manifest = session.withEntries((entries) => {
    entries.find((entry) => entry.type === 'ONTOLOGY').mandatory = false;
  });
  const report = await session.load({
    manifest,
    fetchArtifact: async ({ entry }) => {
      // 合法的 canonical JSON，但 digest 与 Entry 不一致 → 可选项按 LOAD_DIGEST 类错误降级。
      if (entry.type === 'ONTOLOGY') return Buffer.from('{"tampered":true}', 'utf8');
      return session.fetchArtifact({ entry });
    },
  });
  assert.equal(report.status, 'DEGRADED');
  assert.deepEqual(report.failures, []);
  assert.equal(report.degraded.length, 1);
  assert.equal(report.degraded[0].type, 'ONTOLOGY');
  assert.equal(report.degraded[0].errorCode, ONTOLOGY_LOAD_ERRORS.DIGEST_MISMATCH);
  assert.equal(report.ontologies[0].status, 'FAILED');
});

test('注入 ≠ 授权：ONTOLOGY 已 LOADED，但缺少 GATEWAY_PEP 时 Ready 预检仍失败；toolRefs 不产生权限', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ontology-authz-'));
  try {
    const session = createOntologySession();
    const report = await session.load({ artifactRoot: join(root, 'sessions'), ontologyRoot: join(root, 'ontologies') });
    assert.equal(report.status, 'READY');

    // 装载后 PEP 事实未变：ONTOLOGY 不会把 toolRefs 注册成工具/权限。
    assert.deepEqual(session.pep.enforcementPoints.includes('GATEWAY_PEP'), true);
    assert.deepEqual(session.manifest.authorization.allowedCapabilities.tools, ['tool.mes.read_workorder@2.1.0']);

    // 故意去掉 GATEWAY_PEP：即使 ONTOLOGY 已 LOADED，工具链的 PEP 要求仍然生效。
    const evidence = session.buildEvidence(report, {
      pep: { ...session.pep, enforcementPoints: ['LOCAL_PEP'] },
    });
    const preflight = validateReadyEvidenceLocal({
      evidence,
      session: {
        sessionId: session.manifest.sessionId,
        tenantId: session.manifest.tenantId,
        status: 'MANIFEST_READY',
        sessionManifestDigest: session.manifest.contentDigest,
        revocationEpoch: session.manifest.revocationEpoch,
        lease: { leaseId: session.manifest.lease.leaseId, nonce: session.manifest.lease.nonce, sequence: session.manifest.lease.sequence, status: 'ISSUED' },
      },
      manifest: session.manifest,
      resource: session.resource,
      grant: session.grant,
      trustedKeys: session.trustedResourceKeys,
      now: session.now,
      usedNonces: [],
    });
    assert.equal(preflight.ok, false);
    assert.equal(preflight.errorCode, 'READY_PEP_NOT_INSTALLED');
    const pepStep = preflight.steps.find((step) => step.step === 7);
    assert.equal(pepStep.passed, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('ONTOLOGY 条目不参与 capabilityIndex：不把 ontology ref 当作 skill/tool/context 能力', async () => {
  const session = createOntologySession();
  const report = await session.load();
  assert.equal(report.status, 'READY');
  // 授权能力清单来自签名 manifest（P0-4 不把 ONTOLOGY 放进 capabilityIndex）。
  assert.deepEqual(session.manifest.authorization.allowedCapabilities.skills, ['skill.quality.anomaly-analysis@1.4.0']);
  assert.deepEqual(session.manifest.authorization.allowedCapabilities.tools, ['tool.mes.read_workorder@2.1.0']);
  assert.equal(
    session.manifest.authorization.allowedCapabilities.contexts.some((item) => item.includes('ontology')),
    false,
  );
});
