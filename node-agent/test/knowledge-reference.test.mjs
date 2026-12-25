// P1-5 Manifest KNOWLEDGE / CONTEXT（REFERENCE）Entry 的节点侧回归。
//
// 背景：节点 1.0.0-p1-22 已上报 `knowledge.reference.v1`，治理面因此会下发 KNOWLEDGE Entry，
// 但节点 `ENTRY_TYPES` 白名单未含 KNOWLEDGE，`verifySessionManifest` 直接
// `MF_ENTRY_TYPE_UNSUPPORTED ... (INV-01)`。本文件锁定修复后的行为：
//   1. KNOWLEDGE（契约 §1.2 冻结形状）被接受，冻结字段逐项保留；
//   2. 未知类型仍 fail-closed（INV-01），不静默忽略；
//   3. 装载只登记引用（不下载正文、不落盘），字段传递到 loaded[] / knowledgeRefs / Ready 证据；
//   4. 结构校验 fail-closed（assetId/assetVersionId/indexBuildId/providerRef/accessScope/required/metadata）；
//   5. CONTEXT 同口径（节点声明 `context.provider.v1` 后治理面会下发；代码路径与治理面一致，避免同类事故重演）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_MANDATORY,
  DELIVERY_BY_TYPE,
  ENTRY_TYPES,
  REFERENCE_ENTRY_TYPES,
  isReferenceEntryType,
  normalizeSessionEntries,
  verifySessionManifest,
} from '../session-protocol.mjs';
import { buildReadyEvidence, validateReadyEvidenceLocal } from '../session-ready.mjs';
import { D, createSessionFixture } from './session-fixtures.mjs';

const fixture = createSessionFixture();
const KNOWLEDGE_REF = 'knowledge.mfg-quality';
const INDEX_BUILD_ID = 'kib.24a4b086-8128-45da-ab2e-fc59588d75e5';

/** 契约 §1.2 冻结示例（值取自 2026-11-30 真实 SessionManifest `sman.1796003057215.4265548a`）。 */
function knowledgeEntry(overrides = {}) {
  return {
    type: 'KNOWLEDGE',
    ref: KNOWLEDGE_REF,
    assetId: KNOWLEDGE_REF,
    version: '1.0.0',
    assetVersionId: `${KNOWLEDGE_REF}@1.0.0`,
    indexBuildId: INDEX_BUILD_ID,
    providerRef: 'ragflow-provider@1.0.0',
    delivery: 'REFERENCE',
    digest: D('f'),
    accessScope: 'tenant:tenant-a',
    required: true,
    mandatory: true,
    metadata: {
      schemaVersion: 'eaagp.knowledge/v2',
      indexBuildDigest: D('e'),
      retrievalMode: 'hybrid',
      aclRef: 'acl.knowledge.mfg-craft@v5',
    },
    ...overrides,
  };
}

function contextEntry(overrides = {}) {
  return {
    type: 'CONTEXT',
    ref: 'context.mfg-order',
    assetId: 'context.mfg-order',
    version: '1.2.0',
    assetVersionId: 'context.mfg-order@1.2.0',
    indexBuildId: null,
    providerRef: 'cp.mfg-order-context@1.2.0',
    delivery: 'REFERENCE',
    digest: D('d'),
    accessScope: 'tenant:tenant-a',
    required: true,
    mandatory: true,
    metadata: { schemaVersion: 'eaagp.context/v1', supportedSections: ['work', 'realtime'], freshnessSeconds: 30 },
    ...overrides,
  };
}

function withEntries(...extra) {
  return fixture.withEntries((entries) => entries.push(...extra));
}

function expectCode(fn, code) {
  assert.throws(fn, (error) => {
    assert.equal(error?.code, code, error?.message);
    return true;
  });
}

function verify(manifest) {
  return verifySessionManifest(manifest, {
    trustedKeys: fixture.trustedSessionKeys,
    now: fixture.now,
    expectedResourceId: fixture.resource.resourceId,
    expectedTenantId: fixture.resource.tenantId,
  });
}

/** 用同一份（已签名）manifest 构造 Ready 证据并跑节点侧 11 步预检。 */
function buildAndPreflight(manifest, report) {
  const evidence = buildReadyEvidence({
    manifest,
    loadReport: report,
    identity: fixture.resourceKey,
    resource: fixture.resource,
    pep: fixture.pep,
    executorVersions: { dsh: '0.2.2-rc.1', nodeAgent: '1.0.0-p1-23' },
    now: fixture.now,
  });
  const preflight = validateReadyEvidenceLocal({
    evidence,
    session: {
      sessionId: manifest.sessionId,
      tenantId: manifest.tenantId,
      status: 'MANIFEST_READY',
      sessionManifestDigest: manifest.contentDigest,
      revocationEpoch: manifest.revocationEpoch,
      lease: {
        leaseId: manifest.lease.leaseId,
        nonce: manifest.lease.nonce,
        sequence: manifest.lease.sequence,
        status: 'ISSUED',
      },
    },
    manifest,
    resource: fixture.resource,
    grant: fixture.grant,
    trustedKeys: fixture.trustedResourceKeys,
    now: fixture.now,
    usedNonces: [],
  });
  return { evidence, preflight };
}

test('INV-01 白名单：ENTRY_TYPES 含 KNOWLEDGE/CONTEXT，且只允许 REFERENCE 通道', () => {
  assert.deepEqual(ENTRY_TYPES, [
    'ROLE', 'SKILL', 'TOOL', 'KB', 'POLICY', 'MODEL', 'MEMORY', 'RUNTIME', 'ONTOLOGY', 'KNOWLEDGE', 'CONTEXT',
  ]);
  assert.deepEqual([...REFERENCE_ENTRY_TYPES], ['KNOWLEDGE', 'CONTEXT']);
  assert.equal(isReferenceEntryType('KNOWLEDGE'), true);
  assert.equal(isReferenceEntryType('CONTEXT'), true);
  assert.equal(isReferenceEntryType('ONTOLOGY'), false);
  assert.deepEqual(DELIVERY_BY_TYPE.KNOWLEDGE, ['REFERENCE']);
  assert.deepEqual(DELIVERY_BY_TYPE.CONTEXT, ['REFERENCE']);
  assert.equal(DEFAULT_MANDATORY.KNOWLEDGE, false);
  assert.equal(DEFAULT_MANDATORY.CONTEXT, true);
});

test('KNOWLEDGE accepted：契约 §1.2 冻结形状通过规范化，字段逐项保留', () => {
  const [entry] = normalizeSessionEntries([knowledgeEntry()]);
  assert.equal(entry.type, 'KNOWLEDGE');
  assert.equal(entry.ref, KNOWLEDGE_REF);
  assert.equal(entry.assetId, KNOWLEDGE_REF);
  assert.equal(entry.version, '1.0.0');
  assert.equal(entry.assetVersionId, `${KNOWLEDGE_REF}@1.0.0`);
  assert.equal(entry.indexBuildId, INDEX_BUILD_ID);
  assert.equal(entry.providerRef, 'ragflow-provider@1.0.0');
  assert.equal(entry.delivery, 'REFERENCE');
  assert.equal(entry.digest, D('f'));
  assert.equal(entry.required, true);
  assert.equal(entry.mandatory, true);
  assert.equal(entry.accessScope, 'tenant:tenant-a');
  assert.deepEqual(entry.metadata, {
    schemaVersion: 'eaagp.knowledge/v2',
    indexBuildDigest: D('e'),
    retrievalMode: 'hybrid',
    aclRef: 'acl.knowledge.mfg-craft@v5',
  });

  // 治理面签发的 Manifest（含 KNOWLEDGE）在节点侧验签 + entries 校验通过。
  const manifest = withEntries(knowledgeEntry());
  const result = verify(manifest);
  assert.equal(result.ok, true, JSON.stringify(result.failures));
  assert.equal(result.checks.entriesValid, true);
});

test('未知类型 fail-closed：不在白名单的类型仍 MF_ENTRY_TYPE_UNSUPPORTED（不静默忽略）', () => {
  for (const type of ['PLUGIN', 'knowledge', 'KNOWLEDGE_SEARCH', 'ONTOLOGIES']) {
    expectCode(() => normalizeSessionEntries([knowledgeEntry({ type })]), 'MF_ENTRY_TYPE_UNSUPPORTED');
  }
  // 未知类型同样让整份 Manifest 校验失败，而不是跳过该 Entry。
  const manifest = withEntries(knowledgeEntry({ type: 'PLUGIN' }));
  const result = verify(manifest);
  assert.equal(result.ok, false);
  assert.ok(result.failures.some((failure) => failure.code === 'MF_ENTRY_TYPE_UNSUPPORTED'));
});

test('KNOWLEDGE 结构校验 fail-closed：等值约束/构建/Provider/范围/metadata 逐项拒绝', () => {
  const cases = [
    ['assetId ≠ ref', { assetId: 'knowledge.other' }, 'MF_ASSET_ID_REF_MISMATCH'],
    ['assetVersionId 标签不符', { assetVersionId: `${KNOWLEDGE_REF}@9.9.9` }, 'MF_ENTRY_VERSION_LABEL_MISMATCH'],
    ['indexBuildId 缺失（键必须存在）', { indexBuildId: undefined }, 'MF_INVALID_KNOWLEDGE_ENTRY'],
    ['indexBuildId=null', { indexBuildId: null }, 'MF_INVALID_KNOWLEDGE_ENTRY'],
    ['indexBuildId=空串', { indexBuildId: '  ' }, 'MF_INVALID_KNOWLEDGE_ENTRY'],
    ['providerRef 缺失', { providerRef: undefined }, 'MF_INVALID_KNOWLEDGE_ENTRY'],
    ['providerRef 非法（大写/无补丁版本）', { providerRef: 'RAGFlow@1.0' }, 'MF_PROVIDER_REF_INVALID'],
    ['accessScope 缺失', { accessScope: undefined }, 'MF_INVALID_KNOWLEDGE_ENTRY'],
    ['accessScope 非法', { accessScope: 'tenant:' }, 'MF_ACCESS_SCOPE_INVALID'],
    ['required ≠ mandatory', { required: false }, 'MF_REQUIRED_ENTRY_MISMATCH'],
    ['delivery 非 REFERENCE', { delivery: 'ARTIFACT' }, 'MF_INVALID_DELIVERY'],
    ['metadata 含正文键', { metadata: { schemaVersion: 'eaagp.knowledge/v2', content: '正文' } }, 'MF_INVALID_KNOWLEDGE_ENTRY'],
    ['metadata 非对象', { metadata: ['eaagp.knowledge/v2'] }, 'MF_INVALID_KNOWLEDGE_ENTRY'],
  ];
  for (const [label, overrides, code] of cases) {
    const entry = { ...knowledgeEntry(), ...overrides };
    // `undefined` 覆盖 = 显式删除该键（验证「键必须存在」类约束）。
    for (const key of ['indexBuildId', 'providerRef', 'accessScope']) {
      if (Object.prototype.hasOwnProperty.call(overrides, key) && overrides[key] === undefined) delete entry[key];
    }
    assert.throws(() => normalizeSessionEntries([entry]), (error) => error?.code === code, `${label} 应以 ${code} 拒绝`);
  }

  // metadata 白名单：未知键被丢弃（不参与 digest 语义），而不是原样透传。
  const [filtered] = normalizeSessionEntries([knowledgeEntry({ metadata: { schemaVersion: 'eaagp.knowledge/v2', unknownKey: 'x' } })]);
  assert.deepEqual(filtered.metadata, { schemaVersion: 'eaagp.knowledge/v2' });

  // metadata 体量上限 8 KiB。
  const huge = { schemaVersion: 'eaagp.knowledge/v2', note: 'x'.repeat(9 * 1024) };
  expectCode(() => normalizeSessionEntries([knowledgeEntry({ metadata: huge })]), 'MF_INVALID_ENTRY');
});

test('CONTEXT 同口径：indexBuildId 必须显式为 null，非 null 拒绝', () => {
  const [entry] = normalizeSessionEntries([contextEntry()]);
  assert.equal(entry.type, 'CONTEXT');
  assert.equal(entry.indexBuildId, null);
  assert.equal(entry.assetVersionId, 'context.mfg-order@1.2.0');
  assert.equal(entry.required, true);

  expectCode(
    () => normalizeSessionEntries([contextEntry({ indexBuildId: INDEX_BUILD_ID })]),
    'MF_INVALID_CONTEXT_ENTRY',
  );
  const missing = contextEntry();
  delete missing.indexBuildId;
  expectCode(() => normalizeSessionEntries([missing]), 'MF_INVALID_CONTEXT_ENTRY');
});

test('item 117：CONTEXT metadata 回显 verificationDigest/evaluationRunId；未知键丢弃；坏 digest 拒绝', () => {
  const [entry] = normalizeSessionEntries([contextEntry({
    metadata: {
      schemaVersion: 'eaagp.context/v1',
      supportedSections: ['work', 'realtime'],
      freshnessSeconds: 30,
      verificationDigest: D('a'),
      evaluationRunId: 'aer.ctx.item117',
      unknownKey: 'drop-me',
    },
  })]);
  assert.equal(entry.type, 'CONTEXT');
  assert.equal(entry.metadata.verificationDigest, D('a'));
  assert.equal(entry.metadata.evaluationRunId, 'aer.ctx.item117');
  assert.equal(entry.metadata.unknownKey, undefined);
  expectCode(
    () => normalizeSessionEntries([contextEntry({
      metadata: { schemaVersion: 'eaagp.context/v1', verificationDigest: 'sha256:not-a-digest' },
    })]),
    'MF_BAD_DIGEST',
  );
  expectCode(
    () => normalizeSessionEntries([contextEntry({
      metadata: { schemaVersion: 'eaagp.context/v1', evaluationRunId: '   ' },
    })]),
    'MF_INVALID_CONTEXT_ENTRY',
  );
});

test('装载：KNOWLEDGE 只登记引用（不下载正文/不落盘），字段传递到 loaded[]/knowledgeRefs/Ready 证据', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-knowledge-ref-'));
  try {
    const manifest = withEntries(knowledgeEntry(), contextEntry());
    const fetched = [];
    const report = await fixture.load({
      manifest,
      artifactRoot: join(root, 'sessions'),
      fetchArtifact: async ({ entry }) => {
        fetched.push(entry.type);
        return entry.type === 'SKILL' ? fixture.artifact : null;
      },
    });

    assert.equal(report.status, 'READY', JSON.stringify(report.failures));
    assert.deepEqual(report.degraded, []);
    // 只有 SKILL 走 ARTIFACT；KNOWLEDGE/CONTEXT 不触发任何正文下载。
    assert.deepEqual(fetched, ['SKILL']);
    assert.deepEqual(report.artifacts.map((item) => item.type), ['SKILL']);

    const record = report.loaded.find((item) => item.type === 'KNOWLEDGE');
    assert.equal(record.status, 'LOADED');
    assert.equal(record.delivery, 'REFERENCE');
    assert.equal(record.materialized, false);
    assert.equal(record.registered, true);
    assert.equal(record.path, undefined);
    assert.equal(record.digest, D('f'));
    assert.equal(record.assetVersionId, `${KNOWLEDGE_REF}@1.0.0`);
    assert.equal(record.indexBuildId, INDEX_BUILD_ID);
    assert.equal(record.providerRef, 'ragflow-provider@1.0.0');
    assert.equal(record.required, true);
    assert.equal(record.accessScope, 'tenant:tenant-a');
    assert.deepEqual(record.reference, {
      assetId: KNOWLEDGE_REF,
      assetVersionId: `${KNOWLEDGE_REF}@1.0.0`,
      indexBuildId: INDEX_BUILD_ID,
      providerRef: 'ragflow-provider@1.0.0',
      required: true,
      accessScope: 'tenant:tenant-a',
      digest: D('f'),
      metadata: knowledgeEntry().metadata,
    });

    assert.deepEqual(report.knowledgeRefs, [{
      type: 'KNOWLEDGE',
      ref: KNOWLEDGE_REF,
      assetId: KNOWLEDGE_REF,
      version: '1.0.0',
      assetVersionId: `${KNOWLEDGE_REF}@1.0.0`,
      indexBuildId: INDEX_BUILD_ID,
      providerRef: 'ragflow-provider@1.0.0',
      digest: D('f'),
      required: true,
      accessScope: 'tenant:tenant-a',
      status: 'LOADED',
    }]);
    assert.equal(report.contextRefs.length, 1);
    assert.equal(report.contextRefs[0].indexBuildId, null);

    // 会话产物目录里只有 SKILL 一个文件：引用登记不落盘（无正文副本）。
    const sessionDir = join(root, 'sessions', manifest.sessionId, 'artifacts');
    assert.deepEqual(readdirSync(sessionDir), [`SKILL.${fixture.entries[1].ref}@${fixture.entries[1].version}`]);

    // Ready 证据的 loaded[] 带出登记字段；11 步预检通过。
    const { evidence, preflight } = buildAndPreflight(manifest, report);
    const evidenceRecord = evidence.loaded.find((item) => item.type === 'KNOWLEDGE');
    assert.equal(evidenceRecord.assetVersionId, `${KNOWLEDGE_REF}@1.0.0`);
    assert.equal(evidenceRecord.indexBuildId, INDEX_BUILD_ID);
    assert.equal(evidenceRecord.providerRef, 'ragflow-provider@1.0.0');
    assert.equal(evidenceRecord.accessScope, 'tenant:tenant-a');
    assert.equal(preflight.ok, true, JSON.stringify({ errorCode: preflight.errorCode, steps: preflight.steps }));
    assert.equal(preflight.status, 'READY');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('装载：可选 KNOWLEDGE 的解析探针失败 → 显式 degraded（不静默）', async () => {
  const optional = knowledgeEntry({ required: false, mandatory: false });
  const manifest = withEntries(optional);
  const report = await fixture.load({
    manifest,
    probeReference: async ({ entry }) => ({ resolved: entry.type !== 'KNOWLEDGE' }),
  });
  assert.equal(report.status, 'DEGRADED');
  assert.deepEqual(report.failures, []);
  assert.equal(report.degraded.length, 1);
  assert.equal(report.degraded[0].type, 'KNOWLEDGE');
  assert.equal(report.degraded[0].errorCode, 'LOAD_REFERENCE_UNRESOLVED');
  assert.equal(report.knowledgeRefs[0].status, 'FAILED');
  assert.equal(report.knowledgeRefs[0].errorCode, 'LOAD_REFERENCE_UNRESOLVED');
});

test('兼容：历史 KB / MEMORY Entry 仍可装载（不改 P0 只读语义）', () => {
  const entries = normalizeSessionEntries([
    ...fixture.entries,
    {
      type: 'MEMORY', ref: 'memory.quality.history', version: '1.0.0', digest: D('c'), delivery: 'REFERENCE', mandatory: false,
      metadata: { memoryScope: 'tenant' },
    },
  ]);
  const memory = entries.find((entry) => entry.type === 'MEMORY');
  assert.equal(memory.metadata.memoryScope, 'tenant');
  assert.equal(memory.mandatory, false);
  assert.equal(entries.some((entry) => entry.type === 'KB'), true);
});
