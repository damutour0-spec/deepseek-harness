// EAAGP-PHASE2-P0 / P0-4：ONTOLOGY Entry 的 capability gate + ARTIFACT 内容分派（纯函数，无 DB）。
//
// 契约：docs/contracts/phase2-ontology-artifact-delivery.md §2（Entry/gate）与 §4（ARTIFACT 字节）。
// 覆盖：
//   1) gate off（默认）→ SessionManifest 不含 ONTOLOGY，且有可见 limitation；
//   2) gate on（显式 / 环境变量）→ 含 ONTOLOGY Entry，digest/version 与 ReleaseManifest 一致，签名/摘要仍自洽；
//   3) ONTOLOGY Entry 的 delivery/schemaVersion/sourceDigest 元数据 fail-closed；
//   4) `resolveArtifactEntryContent` 按 entry.type 分派：ONTOLOGY=compiled JSON 字节（sha256=digest）、
//      TOOL 明确 409 不下发字节；篡改字节/digest/version/schemaVersion 一律拒绝（不降级）。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { canonicalJson } from '../src/compiler.ts';
import {
  ONTOLOGY_DELIVERY_GATE_ENV,
  ontologyDeliveryEnabled,
  verifySessionManifest,
} from '../src/delivery/session-manifest.ts';
import {
  ONTOLOGY_ARTIFACT_MEDIA_TYPE,
  resolveArtifactEntryContent,
} from '../src/delivery/session-artifact-content.ts';
import { createDeliveryFixture, D, T0 } from './deliv-fixture.mjs';

const fixture = createDeliveryFixture();
const COMPILED = {
  apiVersion: 'eaagp.io/v1',
  kind: 'Ontology',
  schemaVersion: 'eaagp.ontology/v1',
  metadata: { name: 'erp-kitting', version: '0.1.0' },
  domain: { id: 'manufacturing', name: '制造业务' },
  objects: [{ id: 'WorkOrder', name: '生产工单', primaryKey: 'workOrderNo', properties: [{ name: 'workOrderNo', type: 'string', required: true }] }],
  relations: [],
  actions: [{ id: 'query_work_order', name: '查询工单', target: 'WorkOrder', toolRef: 'erp.query_work_order' }],
  rules: [],
  counts: { objects: 1, properties: 1, relations: 0, actions: 1, rules: 0 },
  toolRefs: ['erp.query_work_order'],
};
const COMPILED_JSON = canonicalJson(COMPILED);
const COMPILED_BYTES = Buffer.from(COMPILED_JSON, 'utf8');
const COMPILED_DIGEST = 'sha256:' + createHash('sha256').update(COMPILED_BYTES).digest('hex');
const SOURCE_DIGEST = D('3');

function ontologyEntry(overrides = {}) {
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
      domain: 'manufacturing',
      sourceDigest: SOURCE_DIGEST,
      contentDigest: COMPILED_DIGEST,
      objectCount: 1,
      propertyCount: 1,
      relationCount: 0,
      actionCount: 1,
      ruleCount: 0,
      toolRefs: ['erp.query_work_order'],
      mediaType: ONTOLOGY_ARTIFACT_MEDIA_TYPE,
      size: COMPILED_BYTES.length,
    },
    ...overrides,
  };
}

function releaseWithOntology(entryOverrides = {}) {
  const base = fixture.buildReleaseManifest();
  return fixture.buildReleaseManifest({
    entries: [...base.entries, ontologyEntry(entryOverrides)],
  });
}

function expectCode(fn, code) {
  assert.throws(fn, (error) => {
    assert.equal(error?.code, code, JSON.stringify(error?.details ?? null));
    return true;
  });
}

function sessionEntries(result) {
  return result.manifest.entries.filter((entry) => entry.type === 'ONTOLOGY');
}

test('gate off（默认）：SessionManifest 过滤 ONTOLOGY，并在 limitations 中显式记录', () => {
  const previous = process.env[ONTOLOGY_DELIVERY_GATE_ENV];
  delete process.env[ONTOLOGY_DELIVERY_GATE_ENV];
  try {
    assert.equal(ontologyDeliveryEnabled(), false, 'gate must default to OFF for legacy nodes');
    const result = fixture.buildSession({ releaseManifest: releaseWithOntology() });
    assert.deepEqual(sessionEntries(result), []);
    assert.ok(
      result.limitations.some((line) => line.includes('ontologyDelivery') && line.includes('capability gate is OFF')),
      `limitations must disclose the withheld entry: ${JSON.stringify(result.limitations)}`,
    );
    // 其余条目不受影响：仍是 ReleaseManifest 的精确子集。
    const releaseEntries = releaseWithOntology().entries.filter((entry) => entry.type !== 'ONTOLOGY');
    assert.equal(result.manifest.entries.length, releaseEntries.length);
    for (const entry of result.manifest.entries) {
      const source = releaseEntries.find((candidate) => candidate.type === entry.type && candidate.ref === entry.ref);
      assert.ok(source, `${entry.type}/${entry.ref} must still be delivered`);
      assert.equal(entry.digest, source.digest);
    }
  } finally {
    if (previous === undefined) delete process.env[ONTOLOGY_DELIVERY_GATE_ENV];
    else process.env[ONTOLOGY_DELIVERY_GATE_ENV] = previous;
  }
});

test('gate on（显式）：SessionManifest 携带 ONTOLOGY Entry，digest/version/schemaVersion 正确且签名可验', () => {
  const result = fixture.buildSession({ releaseManifest: releaseWithOntology(), ontologyDelivery: true });
  const entries = sessionEntries(result);
  assert.equal(entries.length, 1);
  const entry = entries[0];
  assert.equal(entry.ref, 'ontology.erp-kitting');
  assert.equal(entry.version, '0.1.0');
  assert.equal(entry.digest, COMPILED_DIGEST);
  assert.equal(entry.delivery, 'ARTIFACT');
  assert.equal(entry.mandatory, true);
  assert.equal(entry.metadata.schemaVersion, 'eaagp.ontology/v1');
  assert.equal(entry.metadata.sourceDigest, SOURCE_DIGEST);

  const verification = verifySessionManifest(result.manifest, {
    trustedKeys: fixture.trustedSessionKeys,
    expectedResourceId: result.manifest.resource.resourceId,
    expectedTenantId: 'tenant-a',
    now: T0,
  });
  assert.equal(verification.ok, true, JSON.stringify(verification.failures));
  assert.equal(verification.checks.entriesValid, true);
  // gate on 不改变其它条目：ReleaseManifest 条目数 +1。
  const releaseEntries = releaseWithOntology().entries;
  assert.equal(result.manifest.entries.length, releaseEntries.length);
});

test('gate on（环境变量）：EAAGP_ONTOLOGY_DELIVERY 开启时默认下发 ONTOLOGY', () => {
  const previous = process.env[ONTOLOGY_DELIVERY_GATE_ENV];
  process.env[ONTOLOGY_DELIVERY_GATE_ENV] = 'enabled';
  try {
    assert.equal(ontologyDeliveryEnabled(), true);
    const result = fixture.buildSession({ releaseManifest: releaseWithOntology() });
    assert.equal(sessionEntries(result).length, 1);
    assert.ok(!result.limitations.some((line) => line.includes('withheld')));
  } finally {
    if (previous === undefined) delete process.env[ONTOLOGY_DELIVERY_GATE_ENV];
    else process.env[ONTOLOGY_DELIVERY_GATE_ENV] = previous;
  }
});

test('ONTOLOGY Entry 元数据 fail-closed：schemaVersion/sourceDigest/delivery 不合法即拒绝', () => {
  const noSchema = ontologyEntry();
  delete noSchema.metadata.schemaVersion;
  expectCode(() => fixture.buildSession({ releaseManifest: releaseWithOntology(noSchema), ontologyDelivery: true }), 'MF_INVALID_ENTRY');

  const badSchema = ontologyEntry();
  badSchema.metadata = { ...badSchema.metadata, schemaVersion: 'eaagp.ontology/latest' };
  expectCode(() => fixture.buildSession({ releaseManifest: releaseWithOntology(badSchema), ontologyDelivery: true }), 'MF_INVALID_ENTRY');

  const noSource = ontologyEntry();
  delete noSource.metadata.sourceDigest;
  expectCode(() => fixture.buildSession({ releaseManifest: releaseWithOntology(noSource), ontologyDelivery: true }), 'MF_BAD_DIGEST');

  const wrongDelivery = ontologyEntry({ delivery: 'GATEWAY' });
  expectCode(() => fixture.buildSession({ releaseManifest: releaseWithOntology(wrongDelivery), ontologyDelivery: true }), 'MF_INVALID_DELIVERY');
});

test('ONTOLOGY ARTIFACT 内容分派：canonical JSON 字节 sha256 = Entry digest', () => {
  const entry = ontologyEntry();
  const resolved = resolveArtifactEntryContent({
    sessionStatus: 'READY',
    closedStatuses: ['TERMINATED'],
    manifest: { entries: [entry] },
    entryRef: 'ontology.erp-kitting',
    assetVersion: null,
    ontologyArtifact: {
      assetVersionId: 'ontology.erp-kitting@0.1.0',
      assetId: 'ontology.erp-kitting',
      version: '0.1.0',
      compiledDigest: COMPILED_DIGEST,
      compiledJson: COMPILED,
      schemaVersion: 'eaagp.ontology/v1',
      sourceDigest: SOURCE_DIGEST,
      compilerVersion: 'ontology-compiler/0.1.0',
      mediaType: ONTOLOGY_ARTIFACT_MEDIA_TYPE,
    },
  });
  assert.equal(resolved.entryType, 'ONTOLOGY');
  assert.equal(resolved.mediaType, ONTOLOGY_ARTIFACT_MEDIA_TYPE);
  assert.equal(resolved.version, '0.1.0');
  assert.equal(resolved.digest, COMPILED_DIGEST);
  assert.equal(resolved.bytes.toString('utf8'), COMPILED_JSON);
  assert.equal('sha256:' + createHash('sha256').update(resolved.bytes).digest('hex'), entry.digest);
});

test('ONTOLOGY ARTIFACT 负向：Entry digest/version/schemaVersion 与冻结内容不一致即 422', () => {
  const artifact = {
    assetVersionId: 'ontology.erp-kitting@0.1.0',
    assetId: 'ontology.erp-kitting',
    version: '0.1.0',
    compiledDigest: COMPILED_DIGEST,
    compiledJson: COMPILED,
    schemaVersion: 'eaagp.ontology/v1',
    sourceDigest: SOURCE_DIGEST,
    compilerVersion: 'ontology-compiler/0.1.0',
    mediaType: ONTOLOGY_ARTIFACT_MEDIA_TYPE,
  };
  const base = ontologyEntry();

  expectCode(() => resolveArtifactEntryContent({
    sessionStatus: 'READY', closedStatuses: ['TERMINATED'], manifest: { entries: [{ ...base, digest: D('9') }] },
    entryRef: 'ontology.erp-kitting', assetVersion: null, ontologyArtifact: artifact,
  }), 'ENTRY_CONTENT_UNRESOLVED');

  expectCode(() => resolveArtifactEntryContent({
    sessionStatus: 'READY', closedStatuses: ['TERMINATED'], manifest: { entries: [{ ...base, version: '9.9.9' }] },
    entryRef: 'ontology.erp-kitting', assetVersion: null, ontologyArtifact: artifact,
  }), 'ENTRY_CONTENT_UNRESOLVED');

  expectCode(() => resolveArtifactEntryContent({
    sessionStatus: 'READY', closedStatuses: ['TERMINATED'],
    manifest: { entries: [{ ...base, metadata: { ...base.metadata, schemaVersion: 'eaagp.ontology/v2' } }] },
    entryRef: 'ontology.erp-kitting', assetVersion: null, ontologyArtifact: artifact,
  }), 'ENTRY_CONTENT_UNRESOLVED');

  expectCode(() => resolveArtifactEntryContent({
    sessionStatus: 'READY', closedStatuses: ['TERMINATED'], manifest: { entries: [base] },
    entryRef: 'ontology.erp-kitting', assetVersion: null, ontologyArtifact: null,
  }), 'ENTRY_CONTENT_UNRESOLVED');
});

test('TOOL 最小支持：不把工具定义当可下载字节（明确 409），ONTOLOGY 无内容时 422 而非 404', () => {
  const toolEntry = {
    type: 'TOOL', ref: 'tool.erp.query_work_order', version: '1.0.0', digest: D('c'), delivery: 'GATEWAY', mandatory: true,
    metadata: { executionMode: 'GATEWAY', runtimeToolName: 'erp.query_work_order' },
  };
  expectCode(() => resolveArtifactEntryContent({
    sessionStatus: 'READY', closedStatuses: ['TERMINATED'], manifest: { entries: [toolEntry] },
    entryRef: 'tool.erp.query_work_order', assetVersion: null,
  }), 'ENTRY_NOT_DELIVERABLE');

  expectCode(() => resolveArtifactEntryContent({
    sessionStatus: 'READY', closedStatuses: ['TERMINATED'], manifest: { entries: [] },
    entryRef: 'ontology.erp-kitting', assetVersion: null,
  }), 'ENTRY_NOT_FOUND');

  expectCode(() => resolveArtifactEntryContent({
    sessionStatus: 'TERMINATED', closedStatuses: ['TERMINATED'], manifest: { entries: [ontologyEntry()] },
    entryRef: 'ontology.erp-kitting', assetVersion: null,
  }), 'SESSION_TERMINATED');
});
