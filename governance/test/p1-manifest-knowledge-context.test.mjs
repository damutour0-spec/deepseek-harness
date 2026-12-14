// EAAGP-PHASE2-P1 / P1-5：Manifest KNOWLEDGE/CONTEXT Entry（REFERENCE）契约测试。
//
// 覆盖（契约 §1/§2/§5/§8 MF-01~MF-06、MF-11~MF-15）：
//   1) Entry 字段冻结 + P0 超集等值（assetId=ref / assetVersionId=ref@version / required=mandatory）；
//   2) delivery/indexBuildId/providerRef/accessScope/metadata 的 fail-closed 结构校验（纯函数，无 DB）；
//   3) 节点能力门 + required 语义（SM_REQUIRED_ENTRY_UNAVAILABLE）与 limitations 可见性；
//   4) Grant 第 5 维 knowledge：canonical 非空才输出、历史 capabilityDigest 逐字节不变、
//      SM_KNOWLEDGE_NOT_GRANTED 与 SM_CAPABILITY_ESCALATION；
//   5) KB/MEMORY 只读别名：新构建禁止（MF_LEGACY_ENTRY_TYPE_FORBIDDEN），历史 Manifest 仍可验签；
//   6) 生产者映射（usage_type → EntryType）与 DB 采集（KNOWLEDGE/CONTEXT 分支冻结规则）；
//   7) 历史验签：P0 遗留 KB Manifest 经 buildSessionManifest → verifySessionManifest 通过。
//
// 真实性边界：Embedded Postgres + 进程内确定性签名密钥；RAGFlow/真实知识引擎 NOT RUN（O-02）。
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { after, before } from 'node:test';
import { bootEmbeddedPostgres } from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';

import { digestContent } from '../src/compiler.ts';
import { keyIdForPublicKey, loadReleaseSigningConfig } from '../src/release-signing.ts';
import {
  computeManifestContentDigest,
  signManifestBody,
  verifyReleaseManifest,
} from '../src/asset-production.ts';
import {
  assertNoLegacyEntryTypes,
  buildSessionManifest,
  normalizeManifestEntries,
  verifySessionManifest,
  MAX_REFERENCE_ENTRY_METADATA_BYTES,
} from '../src/delivery/session-manifest.ts';
import {
  attachGrantKnowledgeCapabilities,
  canonicalGrantCapabilities,
  grantCapabilityDigest,
  knowledgeCapabilityRefs,
} from '../src/delivery/grant-knowledge.ts';
import {
  collectKnowledgeContextManifestEntries,
  entryTypeForUsageType,
  withKnowledgeContextEntries,
} from '../src/delivery/knowledge-context-entry.ts';
import { canonicalCapabilities, capabilityDigestOf } from '../src/market/grant.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const TENANT = 'tenant-a';
const OTHER_TENANT = 'tenant-b';
const DB = 'mfg_p1_5_manifest_test';
const PG_DIR = join(HERE, `../.pgdata-test-p1-5-manifest-${process.pid}`);
const D = (char) => `sha256:${char.repeat(64)}`;

const SHA = (text) => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

const releaseKey = generateKeyPairSync('ed25519');
const sessionKey = generateKeyPairSync('ed25519');
const leaseKey = generateKeyPairSync('ed25519');
const releasePrivate = releaseKey.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const releasePublic = releaseKey.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const toPem = (pair, kind) => pair.privateKey.export({ type: kind, format: 'pem' }).toString();
const toSpki = (pair) => pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();

process.env.AUTH_DISABLED = 'true';
process.env.RELEASE_SIGNING_PRIVATE_KEY = releasePrivate;

const signing = { privateKey: toPem(sessionKey, 'pkcs8'), publicKey: toSpki(sessionKey), keyId: keyIdForPublicKey(toSpki(sessionKey)) };
const leaseSigning = { privateKey: toPem(leaseKey, 'pkcs8'), publicKey: toSpki(leaseKey), keyId: keyIdForPublicKey(toSpki(leaseKey)) };
const releaseTrustedKeys = [{ keyId: keyIdForPublicKey(releasePublic), publicKey: releasePublic }];

const RESOURCE = {
  resourceId: 'dsh-res.p15',
  tenantId: TENANT,
  status: 'REGISTERED',
  attestationDigest: D('a'),
  attestationExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  runtimeVersion: '0.2.1',
};

const KNOWLEDGE_REF = 'knowledge.mfg-craft-spec';
const KNOWLEDGE_VERSION = '2.1.0';
const KNOWLEDGE_VERSION_ID = `${KNOWLEDGE_REF}@${KNOWLEDGE_VERSION}`;
const KNOWLEDGE_BUILD_ID = 'kib.mfg-craft-spec.20261125.1';
const CONTEXT_REF = 'context.mfg-order';
const CONTEXT_VERSION = '1.2.0';
const CONTEXT_VERSION_ID = `${CONTEXT_REF}@${CONTEXT_VERSION}`;
const CONTEXT_PROVIDER_REF = 'mfg-order-context@1.2.0';

function knowledgeEntry(overrides = {}) {
  return {
    type: 'KNOWLEDGE',
    ref: KNOWLEDGE_REF,
    assetId: KNOWLEDGE_REF,
    version: KNOWLEDGE_VERSION,
    assetVersionId: KNOWLEDGE_VERSION_ID,
    indexBuildId: KNOWLEDGE_BUILD_ID,
    providerRef: 'ragflow-provider@1.0.0',
    delivery: 'REFERENCE',
    digest: D('b'),
    accessScope: `tenant:${TENANT}`,
    required: true,
    mandatory: true,
    metadata: {
      schemaVersion: 'eaagp.knowledge/v2',
      indexBuildDigest: D('c'),
      retrievalMode: 'hybrid',
      aclRef: 'acl.knowledge.mfg-craft-spec@v5',
    },
    ...overrides,
  };
}

function contextEntry(overrides = {}) {
  return {
    type: 'CONTEXT',
    ref: CONTEXT_REF,
    assetId: CONTEXT_REF,
    version: CONTEXT_VERSION,
    assetVersionId: CONTEXT_VERSION_ID,
    indexBuildId: null,
    providerRef: CONTEXT_PROVIDER_REF,
    delivery: 'REFERENCE',
    digest: D('d'),
    accessScope: `tenant:${TENANT}`,
    required: true,
    mandatory: true,
    metadata: { schemaVersion: 'eaagp.context/v1', supportedSections: ['work', 'realtime'], freshnessSeconds: 30, sourceKind: 'request-facts' },
    ...overrides,
  };
}

function releaseManifest(entries, overrides = {}) {
  const body = {
    schemaVersion: 'eaagp.release-manifest/v1',
    releaseManifestId: `rmf.p15.${Math.random().toString(16).slice(2, 10)}`,
    tenantId: TENANT,
    roleId: 'role.qa.analyst',
    roleRevision: '1.0.0',
    rolePackageId: 'rp.p15',
    rolePackageDigest: D('e'),
    releaseId: 'rel.p15.001',
    releaseContentDigest: D('f'),
    artifactId: 'art.p15',
    artifactDigest: D('1'),
    compilerVersion: 'p0.2.0',
    runtimeRequirements: {},
    entries,
    policyRef: { policyVersion: 'pol.p15', digest: D('2') },
    evaluationRunId: 'aer.p15',
    evaluationDigest: D('3'),
    createdAt: '2026-11-25T00:00:00.000Z',
    createdBy: 'tester',
    ...overrides,
    // 与 signManifestBody 使用同一把发布密钥。夹具以前漏写 body signingKeyId，信封仍带 keyId。
    signingKeyId: loadReleaseSigningConfig(process.env).keyId,
  };
  const contentDigest = computeManifestContentDigest(body);
  return { ...body, contentDigest, signature: signManifestBody(contentDigest, process.env) };
}

function grantSnapshot(overrides = {}, capabilityOverrides = {}) {
  return {
    grantId: 'grant.p15',
    tenantId: TENANT,
    status: 'ACTIVE',
    subject: { userId: 'u.owner', orgPositionIds: ['pos.qa'] },
    releaseId: 'rel.p15.001',
    releaseContentDigest: D('f'),
    allowedCapabilities: {
      skills: [], tools: [], contexts: [], dataScopes: [],
      ...capabilityOverrides,
    },
    expiresAt: null,
    revision: 1,
    ...overrides,
  };
}

let sessionSeq = 0;
function buildSession({ entries, grant = grantSnapshot({}, { knowledge: [`${KNOWLEDGE_REF}@${KNOWLEDGE_VERSION}`] }), nodeCapabilities = ['knowledge.reference.v1', 'context.provider.v1'], lessonOverrides = {}, extra = {} } = {}) {
  sessionSeq += 1;
  return buildSessionManifest({
    principal: { userId: 'u.owner', orgPositionIds: ['pos.qa'] },
    grant,
    resource: RESOURCE,
    releaseManifest: releaseManifest(entries, lessonOverrides),
    releaseTrustedKeys,
    policyVersion: 'pol.p15',
    sessionId: `ses.p15.${sessionSeq}`,
    sessionManifestId: `sman.p15.${sessionSeq}`,
    nodeCapabilities,
    revocationEpoch: 1,
    now: new Date(),
    signing,
    leaseSigning,
    ...extra,
  });
}

function codeOf(fn) {
  try {
    fn();
  } catch (error) {
    return { code: error.code ?? null, status: error.status ?? null, message: error.message };
  }
  assert.fail('expected the call to throw');
}

// ============================== 1. Entry 字段冻结 + 等值 ==============================

test('MF-01：KNOWLEDGE/CONTEXT Entry 全字段合法 → 签发成功、验签通过、字段被签名覆盖', () => {
  const built = buildSession({ entries: [knowledgeEntry(), contextEntry()] });
  const manifest = built.manifest;
  const knowledge = manifest.entries.find((entry) => entry.type === 'KNOWLEDGE');
  assert.deepEqual(knowledge, {
    type: 'KNOWLEDGE',
    ref: KNOWLEDGE_REF,
    version: KNOWLEDGE_VERSION,
    digest: D('b'),
    delivery: 'REFERENCE',
    mandatory: true,
    assetId: KNOWLEDGE_REF,
    assetVersionId: KNOWLEDGE_VERSION_ID,
    indexBuildId: KNOWLEDGE_BUILD_ID,
    providerRef: 'ragflow-provider@1.0.0',
    accessScope: `tenant:${TENANT}`,
    required: true,
    metadata: {
      schemaVersion: 'eaagp.knowledge/v2',
      indexBuildDigest: D('c'),
      retrievalMode: 'hybrid',
      aclRef: 'acl.knowledge.mfg-craft-spec@v5',
    },
  });
  const context = manifest.entries.find((entry) => entry.type === 'CONTEXT');
  assert.equal(context.indexBuildId, null);
  assert.equal(context.required, true);
  // Grant 声明了 knowledge → 第五维输出；能力集合 ⊆ Release。
  assert.deepEqual(manifest.authorization.allowedCapabilities.knowledge, [`${KNOWLEDGE_REF}@${KNOWLEDGE_VERSION}`]);
  const verified = verifySessionManifest(manifest, { trustedKeys: [signing] });
  assert.equal(verified.ok, true, JSON.stringify(verified.failures));
  // 签名字节覆盖 Entry：篡改 accessScope 后 digest 必须不匹配。
  const tampered = JSON.parse(JSON.stringify(manifest));
  tampered.entries.find((entry) => entry.type === 'KNOWLEDGE').accessScope = `tenant:${OTHER_TENANT}`;
  const tamperedVerification = verifySessionManifest(tampered, { trustedKeys: [signing] });
  assert.equal(tamperedVerification.ok, false);
  assert.ok(tamperedVerification.failures.some((failure) => failure.code === 'MF_DIGEST_MISMATCH'));
});

test('MF-02：P0 超集等值约束 fail-closed（assetId/ref、assetVersionId 标签、required/mandatory）', () => {
  let violation = codeOf(() => normalizeManifestEntries([knowledgeEntry({ assetId: 'knowledge.other' })]));
  assert.equal(violation.code, 'MF_ASSET_ID_REF_MISMATCH');
  assert.equal(violation.status, 422);

  violation = codeOf(() => normalizeManifestEntries([knowledgeEntry({ assetVersionId: `${KNOWLEDGE_REF}@9.9.9` })]));
  assert.equal(violation.code, 'MF_ENTRY_VERSION_LABEL_MISMATCH');

  violation = codeOf(() => normalizeManifestEntries([knowledgeEntry({ required: false, mandatory: true })]));
  assert.equal(violation.code, 'MF_REQUIRED_ENTRY_MISMATCH');

  violation = codeOf(() => normalizeManifestEntries([contextEntry({ required: false, mandatory: true })]));
  assert.equal(violation.code, 'MF_REQUIRED_ENTRY_MISMATCH');

  // 等值通过：required 与 mandatory 一致（即使显式重复声明）。
  const normalized = normalizeManifestEntries([knowledgeEntry({ required: true, mandatory: true })]);
  assert.equal(normalized[0].required, true);
  assert.equal(normalized[0].mandatory, true);
});

test('MF-03：KNOWLEDGE/CONTEXT 只允许 delivery=REFERENCE', () => {
  assert.equal(codeOf(() => normalizeManifestEntries([knowledgeEntry({ delivery: 'CONNECTOR' })])).code, 'MF_INVALID_DELIVERY');
  assert.equal(codeOf(() => normalizeManifestEntries([contextEntry({ delivery: 'ARTIFACT' })])).code, 'MF_INVALID_DELIVERY');
});

test('MF-04：indexBuildId 键必须存在（KNOWLEDGE 非空；CONTEXT 显式 null）', () => {
  const noKey = knowledgeEntry();
  delete noKey.indexBuildId;
  assert.equal(codeOf(() => normalizeManifestEntries([noKey])).code, 'MF_INVALID_KNOWLEDGE_ENTRY');
  assert.equal(codeOf(() => normalizeManifestEntries([knowledgeEntry({ indexBuildId: null })])).code, 'MF_INVALID_KNOWLEDGE_ENTRY');
  assert.equal(codeOf(() => normalizeManifestEntries([knowledgeEntry({ indexBuildId: '   ' })])).code, 'MF_INVALID_KNOWLEDGE_ENTRY');

  const contextNoKey = contextEntry();
  delete contextNoKey.indexBuildId;
  assert.equal(codeOf(() => normalizeManifestEntries([contextNoKey])).code, 'MF_INVALID_CONTEXT_ENTRY');
  assert.equal(codeOf(() => normalizeManifestEntries([contextEntry({ indexBuildId: KNOWLEDGE_BUILD_ID })])).code, 'MF_INVALID_CONTEXT_ENTRY');
});

test('MF-05：providerRef / accessScope / metadata 结构校验（422）', () => {
  assert.equal(codeOf(() => normalizeManifestEntries([knowledgeEntry({ providerRef: 'RagFlow.Provider@1.0.0' })])).code, 'MF_PROVIDER_REF_INVALID');
  assert.equal(codeOf(() => normalizeManifestEntries([knowledgeEntry({ providerRef: 'ragflow-provider@1.0' })])).code, 'MF_PROVIDER_REF_INVALID');
  // P1-11 errata D1：providerRef 的 name 允许点（与契约 §1.2 示例 `cp.mfg-order-context@1.2.0` 一致），版本仍须三段式。
  const dottedProviderRef = 'cp.mfg-order-context@1.2.0';
  const normalizedDotted = normalizeManifestEntries([knowledgeEntry({ providerRef: dottedProviderRef })]);
  assert.equal(normalizedDotted[0].providerRef, dottedProviderRef);
  assert.equal(codeOf(() => normalizeManifestEntries([knowledgeEntry({ providerRef: 'cp.mfg-order-context@1.2' })])).code, 'MF_PROVIDER_REF_INVALID');
  assert.equal(codeOf(() => normalizeManifestEntries([knowledgeEntry({ accessScope: 'tenant:' })])).code, 'MF_ACCESS_SCOPE_INVALID');
  assert.equal(codeOf(() => normalizeManifestEntries([knowledgeEntry({ accessScope: 'world:tenant-a' })])).code, 'MF_ACCESS_SCOPE_INVALID');
  assert.equal(codeOf(() => normalizeManifestEntries([knowledgeEntry({ metadata: { text: 'chunk body must not be referenced' } })])).code,
    'MF_INVALID_KNOWLEDGE_ENTRY');
  const oversized = { note: 'x'.repeat(MAX_REFERENCE_ENTRY_METADATA_BYTES + 8) };
  assert.equal(codeOf(() => normalizeManifestEntries([knowledgeEntry({ metadata: oversized })])).code, 'MF_INVALID_ENTRY');
  // 未知 metadata 键被丢弃（白名单），不进入签名 body。
  const normalized = normalizeManifestEntries([knowledgeEntry({ metadata: { ...knowledgeEntry().metadata, unknownKey: 'ignored' } })]);
  assert.equal(normalized[0].metadata.unknownKey, undefined);
});

test('MF-05b：accessScope 签发期校验（租户/数据范围/岗位/用户）', () => {
  assert.equal(codeOf(() => buildSession({ entries: [knowledgeEntry({ accessScope: `tenant:${OTHER_TENANT}` })] })).code, 'MF_ACCESS_SCOPE_MISMATCH');
  assert.equal(codeOf(() => buildSession({ entries: [knowledgeEntry({ accessScope: 'data-scope:QMS-DELETE' })] })).code, 'MF_ACCESS_SCOPE_NOT_GRANTED');
  assert.equal(codeOf(() => buildSession({ entries: [knowledgeEntry({ accessScope: 'org-position:pos.other' })] })).code, 'MF_ACCESS_SCOPE_MISMATCH');
  assert.equal(codeOf(() => buildSession({ entries: [knowledgeEntry({ accessScope: 'user:u.other' })] })).code, 'MF_ACCESS_SCOPE_MISMATCH');
  // 在允许集合内：data-scope 需被 Grant 声明；user/org-position 需匹配 principal。
  const okData = buildSession({
    entries: [knowledgeEntry({ accessScope: 'data-scope:QMS-READ', required: false, mandatory: false })],
    grant: grantSnapshot({}, { dataScopes: ['QMS-READ'], knowledge: [`${KNOWLEDGE_REF}@${KNOWLEDGE_VERSION}`] }),
  });
  assert.equal(okData.manifest.entries.find((entry) => entry.type === 'KNOWLEDGE').accessScope, 'data-scope:QMS-READ');
  const okUser = buildSession({ entries: [contextEntry({ accessScope: 'user:u.owner' })], grant: grantSnapshot() });
  assert.equal(okUser.manifest.entries.find((entry) => entry.type === 'CONTEXT').accessScope, 'user:u.owner');
});

// ============================== 2. 能力门 + required ==============================

test('MF-06：节点未上报 knowledge.reference.v1 → 可选裁掉 + limitation；required 签发失败', () => {
  const optional = knowledgeEntry({ required: false, mandatory: false });
  const built = buildSession({
    entries: [optional],
    nodeCapabilities: ['context.provider.v1'],
    grant: grantSnapshot({}, { knowledge: [`${KNOWLEDGE_REF}@${KNOWLEDGE_VERSION}`] }),
  });
  assert.equal(built.manifest.entries.some((entry) => entry.type === 'KNOWLEDGE'), false);
  assert.ok(built.limitations.some((line) => line.includes('knowledgeDelivery') && line.includes(KNOWLEDGE_REF)), JSON.stringify(built.limitations));

  const failure = codeOf(() => buildSession({ entries: [knowledgeEntry()], nodeCapabilities: ['context.provider.v1'] }));
  assert.equal(failure.code, 'SM_REQUIRED_ENTRY_UNAVAILABLE');
  assert.equal(failure.status, 409);

  // 显式覆盖优先于节点能力（运维/测试显式开启）。
  const explicit = buildSession({ entries: [optional], nodeCapabilities: [], extra: { knowledgeDelivery: true } });
  assert.equal(explicit.manifest.entries.some((entry) => entry.type === 'KNOWLEDGE'), true);
});

test('MF-06b：节点未上报 context.provider.v1 → 可选裁掉；required 签发失败（CONTEXT 默认 required=true）', () => {
  const optional = contextEntry({ required: false, mandatory: false });
  const built = buildSession({ entries: [optional], nodeCapabilities: ['knowledge.reference.v1'], grant: grantSnapshot() });
  assert.equal(built.manifest.entries.some((entry) => entry.type === 'CONTEXT'), false);
  assert.ok(built.limitations.some((line) => line.includes('contextDelivery') && line.includes(CONTEXT_REF)));
  assert.equal(codeOf(() => buildSession({ entries: [contextEntry()], nodeCapabilities: ['knowledge.reference.v1'], grant: grantSnapshot() })).code, 'SM_REQUIRED_ENTRY_UNAVAILABLE');
});

test('MF-13：Grant 未声明 knowledge 能力 → required 失败 / 可选裁掉并记 limitation；越界 → SM_CAPABILITY_ESCALATION', () => {
  const failure = codeOf(() => buildSession({ entries: [knowledgeEntry()], grant: grantSnapshot() }));
  assert.equal(failure.code, 'SM_KNOWLEDGE_NOT_GRANTED');
  assert.equal(failure.status, 409);

  const optional = buildSession({ entries: [knowledgeEntry({ required: false, mandatory: false })], grant: grantSnapshot() });
  assert.equal(optional.manifest.entries.some((entry) => entry.type === 'KNOWLEDGE'), false);
  assert.ok(optional.limitations.some((line) => line.includes('SM_KNOWLEDGE_NOT_GRANTED') && line.includes(KNOWLEDGE_REF)));

  const escalation = codeOf(() => buildSession({
    entries: [],
    grant: grantSnapshot({}, { knowledge: [`${KNOWLEDGE_REF}@${KNOWLEDGE_VERSION}`] }),
  }));
  assert.equal(escalation.code, 'SM_CAPABILITY_ESCALATION');
  assert.equal(escalation.status, 409);
});

test('MF-12：ONTOLOGY + KNOWLEDGE + CONTEXT 三类 Entry 共存，各自能力门独立生效', () => {
  const ontology = {
    type: 'ONTOLOGY',
    ref: 'ontology.erp-kitting',
    version: '0.1.0',
    assetVersionId: 'ontology.erp-kitting@0.1.0',
    digest: D('4'),
    delivery: 'ARTIFACT',
    mandatory: true,
    metadata: { schemaVersion: 'eaagp.ontology/v1', sourceDigest: D('5'), compilerVersion: 'p0.4', toolRefs: [] },
  };
  const built = buildSession({
    entries: [ontology, knowledgeEntry(), contextEntry({ required: false, mandatory: false })],
    nodeCapabilities: ['ontology.artifact.v1', 'knowledge.reference.v1'],
    grant: grantSnapshot({}, { knowledge: [`${KNOWLEDGE_REF}@${KNOWLEDGE_VERSION}`] }),
  });
  const types = built.manifest.entries.map((entry) => entry.type);
  assert.ok(types.includes('ONTOLOGY'));
  assert.ok(types.includes('KNOWLEDGE'));
  assert.equal(types.includes('CONTEXT'), false);
  assert.ok(built.limitations.some((line) => line.includes('contextDelivery')));
});

// ============================== 3. Grant 第五维 ==============================

test('MF-14：历史 Grant（无 knowledge）canonical 与 digest 逐字节不变（P0 兼容锁定）', () => {
  const historical = {
    skills: [{ skillId: 'skill.quality.anomaly-analysis', version: '1.4.0', contentDigest: D('6') }],
    tools: [{ toolId: 'tool.mes.read_workorder', version: '2.1.0', schemaDigest: D('7'), executionMode: 'GATEWAY' }],
    contexts: [{ contextRef: 'context.mfg-order', version: '1.2.0' }],
    dataScopes: ['QMS-READ'],
  };
  const p0Canonical = canonicalCapabilities(historical);
  const p0Digest = capabilityDigestOf(historical);
  assert.deepEqual(canonicalGrantCapabilities(historical), p0Canonical);
  assert.equal(grantCapabilityDigest(historical), p0Digest);
  assert.equal(Object.prototype.hasOwnProperty.call(canonicalGrantCapabilities(historical), 'knowledge'), false);
  // knowledge 为空数组也不输出该键（历史行可能带 `knowledge: []`）。
  assert.deepEqual(canonicalGrantCapabilities({ ...historical, knowledge: [] }), p0Canonical);
  assert.equal(grantCapabilityDigest({ ...historical, knowledge: [] }), p0Digest);

  // 非空 knowledge：键出现，digest 随之变化（新能力不可复用旧 digest）。
  const withKnowledge = { ...historical, knowledge: [{ knowledgeId: KNOWLEDGE_REF, version: KNOWLEDGE_VERSION, contentDigest: D('8') }] };
  assert.notEqual(grantCapabilityDigest(withKnowledge), p0Digest);
  assert.deepEqual(canonicalGrantCapabilities(withKnowledge).knowledge, [
    { knowledgeId: KNOWLEDGE_REF, version: KNOWLEDGE_VERSION, contentDigest: D('8') },
  ]);
  // 引用形态规范化 + 去重 + 确定性排序。
  assert.deepEqual(knowledgeCapabilityRefs([
    `${KNOWLEDGE_REF}@${KNOWLEDGE_VERSION}`,
    { knowledgeId: 'knowledge.b', version: '1.0.0' },
    `${KNOWLEDGE_REF}@${KNOWLEDGE_VERSION}`,
    { knowledgeId: '', version: '1.0.0' },
  ]), ['knowledge.b@1.0.0', `${KNOWLEDGE_REF}@${KNOWLEDGE_VERSION}`]);
});

test('Grant knowledge：historical capabilityDigest 兼容性断言（P0 存储行仍可复算）', async () => {
  const { assertGrantCapabilityDigestCompatible } = await import('../src/delivery/grant-knowledge.ts');
  const historical = { skills: [], tools: [], contexts: [], dataScopes: ['QMS-READ'] };
  const compatible = assertGrantCapabilityDigestCompatible({
    allowed_capabilities: historical,
    capability_digest: capabilityDigestOf(historical),
  });
  assert.equal(compatible.compatible, true);
  assert.deepEqual(compatible.knowledge, []);
  const tampered = assertGrantCapabilityDigestCompatible({
    allowed_capabilities: { ...historical, dataScopes: ['QMS-DELETE'] },
    capability_digest: capabilityDigestOf(historical),
  });
  assert.equal(tampered.compatible, false);
});

// ============================== 4. KB/MEMORY 只读兼容 ==============================

test('MF-11：新产物禁止 KB/MEMORY；历史 KB Manifest 仍可验签', () => {
  assert.equal(codeOf(() => assertNoLegacyEntryTypes([{ type: 'KB', ref: 'kb.legacy' }])).code, 'MF_LEGACY_ENTRY_TYPE_FORBIDDEN');
  assert.equal(codeOf(() => assertNoLegacyEntryTypes([{ type: 'MEMORY', ref: 'memory.legacy' }])).code, 'MF_LEGACY_ENTRY_TYPE_FORBIDDEN');
  assert.doesNotThrow(() => assertNoLegacyEntryTypes([knowledgeEntry(), contextEntry()]));

  // 历史 ReleaseManifest（P0 形态）仍可签发/验签：KB/MEMORY Entry 不需要 P1 新字段。
  const built = buildSession({
    entries: [
      { type: 'KB', ref: 'kb.mfg-handbook', version: '1.0.0', digest: D('9'), delivery: 'CONNECTOR', mandatory: false, metadata: { kbId: 'kb.mfg-handbook' } },
      { type: 'MEMORY', ref: 'memory.qa-notes', version: '1.0.0', digest: D('0'), delivery: 'REFERENCE', mandatory: false },
    ],
    grant: grantSnapshot(),
  });
  assert.deepEqual(built.manifest.entries.map((entry) => entry.type), ['KB', 'MEMORY']);
  assert.equal(built.manifest.kbRefs.length, 1);
  assert.equal(built.manifest.memoryRefs.length, 1);
  const verified = verifySessionManifest(built.manifest, { trustedKeys: [signing] });
  assert.equal(verified.ok, true, JSON.stringify(verified.failures));
});

test('生产者映射：usage_type → EntryType（knowledge→KNOWLEDGE / contexts→CONTEXT），legacy/未知 fail-closed', () => {
  assert.equal(entryTypeForUsageType('knowledge'), 'KNOWLEDGE');
  assert.equal(entryTypeForUsageType('contexts'), 'CONTEXT');
  assert.equal(entryTypeForUsageType('tools'), 'TOOL');
  assert.equal(entryTypeForUsageType('skills'), 'SKILL');
  assert.equal(entryTypeForUsageType('ontologies'), 'ONTOLOGY');
  assert.equal(codeOf(() => entryTypeForUsageType('KB')).code, 'MF_LEGACY_ENTRY_TYPE_FORBIDDEN');
  assert.equal(codeOf(() => entryTypeForUsageType('memory')).code, 'MF_LEGACY_ENTRY_TYPE_FORBIDDEN');
  assert.equal(codeOf(() => entryTypeForUsageType('unknown-usage')).code, 'MF_ENTRY_TYPE_UNSUPPORTED');
  assert.equal(codeOf(() => entryTypeForUsageType('')).code, 'MF_ENTRY_TYPE_UNSUPPORTED');
});

// ============================== 5. 生产者 DB 采集（Embedded Postgres） ==============================

let epg;
let client;
let pool;

async function applyAllMigrations(db) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(db, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await db.query(statement);
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

async function seedProducerRows() {
  await client.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code, current_version)
     VALUES ($1,'Knowledge','Knowledge',$2,$3,'active','knowledge','knowledge','2.1.0')`,
    [KNOWLEDGE_REF, 'u.owner', TENANT],
  );
  await client.query(
    `INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, status, asset_type_code, type_schema_version, lifecycle_state)
     VALUES ($1,$2,'2.1.0',$3,$4::jsonb,'[]'::jsonb,'{}'::jsonb,'passed','u.owner','ACTIVE','knowledge','eaagp.knowledge/v2','PUBLISHED')`,
    [KNOWLEDGE_VERSION_ID, KNOWLEDGE_REF, D('b'), JSON.stringify({
      schemaVersion: 'eaagp.knowledge/v2',
      retrieval: { mode: 'hybrid', topK: 8 },
      acl: { aclRef: 'acl.knowledge.mfg-craft-spec@v5' },
      required: true,
    })],
  );
  await client.query(
    `INSERT INTO knowledge_index_build
       (index_build_id, tenant_id, asset_id, asset_version_id, content_digest, document_manifest_digest,
        build_spec_digest, provider_ref, engine, engine_dataset_id, engine_index_version, engine_config_digest,
        status, document_count, chunk_count, verification_digest, idempotency_key, published_at, verified_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'ragflow-provider@1.0.0','ragflow','ds.p15','idx.p15',$8,'PUBLISHED',1,2,$9,'idem.kib.p15',now(),now())`,
    [KNOWLEDGE_BUILD_ID, TENANT, KNOWLEDGE_REF, KNOWLEDGE_VERSION_ID, D('b'), D('c'), D('d'), D('e'), D('f')],
  );

  // CONTEXT：context 资产版本 + 已绑定 provider（P1-4 形态）。
  // ACX-A-TYPE-CONTEXT.REFERENCE-CLOSURE：content_digest 必须是声明 canonical JSON 复算值，
  // 且精确版本 + Digest 上必须有 passed `context.provider-contract/1` 评估结果。
  await client.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code, current_version)
     VALUES ($1,'Context','Context',$2,$3,'active','context','context','1.2.0')`,
    [CONTEXT_REF, 'u.owner', TENANT],
  );
  const contextSchema = {
    schemaVersion: 'eaagp.context/v1',
    providerRef: CONTEXT_PROVIDER_REF,
    delivery: 'REFERENCE',
    required: true,
    provider: { providerId: 'cp.mfg-order-context', providerRef: CONTEXT_PROVIDER_REF, sourceKind: 'request-facts', freshnessSeconds: 30, sections: ['work', 'realtime'] },
    capabilities: { reference: true, sourceKind: 'request-facts', sections: ['work', 'realtime'] },
  };
  const contextDigest = digestContent(contextSchema);
  await client.query(
    `INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, status, asset_type_code, type_schema_version, lifecycle_state)
     VALUES ($1,$2,'1.2.0',$3,$4::jsonb,'[]'::jsonb,'{}'::jsonb,'passed','u.owner','ACTIVE','context','eaagp.context/v1','PUBLISHED')`,
    [CONTEXT_VERSION_ID, CONTEXT_REF, contextDigest, JSON.stringify(contextSchema)],
  );
  await client.query(
    `INSERT INTO asset_evaluation_runs
       (id, tenant_id, asset_version_id, content_digest, dataset_version, gate_version, status, checks, created_by, finished_at)
     VALUES ('aer.ctx.p15',$1,$2,$3,'context-provider-contract/v1','context.provider-contract/1','passed',$4::jsonb,'u.owner',now())`,
    [TENANT, CONTEXT_VERSION_ID, contextDigest, JSON.stringify([
      { id: 'schema-version', status: 'passed' },
      { id: 'digest-recompute', status: 'passed' },
    ])],
  );
  await client.query(
    `INSERT INTO context_provider_definitions
       (id, schema_version, source_kind, supported_scopes, freshness_seconds, auth_requirements, config, status,
        asset_id, asset_version_id, provider_ref, delivery)
     VALUES ('cp.mfg-order-context','eaagp.context/v1','request-facts','[]'::jsonb,30,'{"roles":[]}'::jsonb,'{}'::jsonb,'active',$1,$2,$3,'REFERENCE')`,
    [CONTEXT_REF, CONTEXT_VERSION_ID, CONTEXT_PROVIDER_REF],
  );

  await client.query(
    `INSERT INTO role_definition (id, name, tenant_id, status) VALUES ('role.qa.analyst','QA analyst',$1,'active')`,
    [TENANT],
  );
  await client.query(
    `INSERT INTO role_package (id, role_id, version_label, runtime_requirements, assets, policies, evaluation, content_digest)
     VALUES ('rp.p15','role.qa.analyst','1.0.0','{}'::jsonb,'{}'::jsonb,'{}'::jsonb,'{}'::jsonb,$1)`,
    [D('1')],
  );
  await client.query(
    `INSERT INTO role_package_assets (role_package_id, asset_version_id, usage_type, resolved_config) VALUES
       ('rp.p15',$1,'knowledge','{"indexBuildId":"kib.mfg-craft-spec.20261125.1","required":true}'::jsonb),
       ('rp.p15',$2,'contexts','{"required":true}'::jsonb)`,
    [KNOWLEDGE_VERSION_ID, CONTEXT_VERSION_ID],
  );
}

before(async () => {
  // 种子直接写入 asset_definition / asset_version（权威 ID 为 ref@version）。
  // 不经过 POST /assets，也不读旧 asset 表。CI 上 before 失败是 freePort 与
  // 并行 embedded-postgres 抢到同一端口；绑定失败时换端口再起，不回退旧 INSERT。
  const externalUrl = process.env.P1_MANIFEST_PG_URL;
  let listenPort = null;
  if (externalUrl) {
    client = new Client({ connectionString: externalUrl });
    pool = new Pool({ connectionString: externalUrl, max: 4 });
  } else {
    epg = await bootEmbeddedPostgres({
      databaseDir: PG_DIR,
      user: 'mfg',
      password: 'mfg',
      port: await freePort(),
      persistent: false,
    });
    await epg.createDatabase(DB);
    listenPort = epg.options.port;
    client = new Client({ host: 'localhost', port: listenPort, user: 'mfg', password: 'mfg', database: DB });
    pool = new Pool({ host: 'localhost', port: listenPort, user: 'mfg', password: 'mfg', database: DB, max: 4 });
  }
  await client.connect();
  await applyAllMigrations(client);
  await seedProducerRows();
});

after(async () => {
  await pool?.end().catch(() => {});
  try { await client?.end(); } catch { /* ignore */ }
  const dataDir = epg?.options?.databaseDir;
  await epg?.stop().catch(() => {});
  if (dataDir) {
    try { rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
  }
});

test('生产者 DB 采集：KNOWLEDGE/CONTEXT Entry 的 indexBuild/provider/required/accessScope/digest 冻结', async () => {
  const entries = await collectKnowledgeContextManifestEntries(pool, { id: 'rp.p15' }, TENANT);
  const knowledge = entries.find((entry) => entry.type === 'KNOWLEDGE');
  assert.equal(knowledge.ref, KNOWLEDGE_REF);
  assert.equal(knowledge.assetVersionId, KNOWLEDGE_VERSION_ID);
  assert.equal(knowledge.indexBuildId, KNOWLEDGE_BUILD_ID);
  assert.equal(knowledge.providerRef, 'ragflow-provider@1.0.0');
  assert.equal(knowledge.digest, D('b'), 'digest must be asset_version.content_digest');
  assert.equal(knowledge.accessScope, `tenant:${TENANT}`);
  assert.equal(knowledge.required, true);
  assert.equal(knowledge.mandatory, true);
  assert.equal(knowledge.metadata.indexBuildDigest, D('f'), 'indexBuildDigest is the verification result, not the build spec');
  assert.equal(knowledge.metadata.retrievalMode, 'hybrid');

  const context = entries.find((entry) => entry.type === 'CONTEXT');
  assert.equal(context.indexBuildId, null);
  assert.equal(context.providerRef, CONTEXT_PROVIDER_REF);
  assert.equal(context.required, true);
  assert.equal(context.metadata.sourceKind, 'request-facts');
  assert.equal(context.metadata.evaluationRunId, 'aer.ctx.p15');
  assert.match(context.metadata.verificationDigest, /^sha256:[0-9a-f]{64}$/);

  // 采集结果必须能通过 normalizeManifestEntries 的结构校验。
  assert.doesNotThrow(() => normalizeManifestEntries(entries));
});

test('生产者 DB 采集：多 PUBLISHED build 且未显式指定 → KNOWLEDGE_INDEX_BUILD_AMBIGUOUS；版本未发布 → 拒绝', async () => {
  await client.query(
    `INSERT INTO knowledge_index_build
       (index_build_id, tenant_id, asset_id, asset_version_id, content_digest, document_manifest_digest,
        build_spec_digest, provider_ref, engine, engine_config_digest, status, verification_digest,
        idempotency_key, published_at, engine_index_version, verified_at)
     VALUES ('kib.second',$1,$2,$3,$4,$5,$6,'ragflow-provider@2.0.0','ragflow',$7,'PUBLISHED',$8,'idem.kib.second',now(),'idx.second',now())`,
    [TENANT, KNOWLEDGE_REF, KNOWLEDGE_VERSION_ID, D('b'), D('c'), D('d'), D('e'), D('a')],
  );
  try {
    // 未显式指定 + 多个 PUBLISHED build → 歧义（生产端必须显式选择，不允许静默挑一个）。
    await client.query(
      `UPDATE role_package_assets SET resolved_config='{"required":true}'::jsonb
        WHERE role_package_id='rp.p15' AND asset_version_id=$1`,
      [KNOWLEDGE_VERSION_ID],
    );
    await assert.rejects(
      collectKnowledgeContextManifestEntries(pool, { id: 'rp.p15' }, TENANT),
      (error) => error.code === 'KNOWLEDGE_INDEX_BUILD_AMBIGUOUS' && error.status === 409,
    );
    // 显式指定 build 后可继续（P1 冻结：resolved_config.indexBuildId）。
    await client.query(
      `UPDATE role_package_assets SET resolved_config='{"indexBuildId":"kib.second","required":false}'::jsonb
        WHERE role_package_id='rp.p15' AND asset_version_id=$1`,
      [KNOWLEDGE_VERSION_ID],
    );
    const entries = await collectKnowledgeContextManifestEntries(pool, { id: 'rp.p15' }, TENANT);
    const knowledge = entries.find((entry) => entry.type === 'KNOWLEDGE');
    assert.equal(knowledge.indexBuildId, 'kib.second');
    assert.equal(knowledge.required, false);
    assert.equal(knowledge.mandatory, false);
    assert.equal(knowledge.accessScope, `tenant:${TENANT}`);
  } finally {
    await client.query(
      `UPDATE role_package_assets SET resolved_config='{"indexBuildId":"kib.mfg-craft-spec.20261125.1","required":true}'::jsonb
        WHERE role_package_id='rp.p15' AND asset_version_id=$1`,
      [KNOWLEDGE_VERSION_ID],
    );
    await client.query('DELETE FROM knowledge_index_build WHERE index_build_id=$1', ['kib.second']);
  }

  // usage_type 遗留别名 → MF_LEGACY_ENTRY_TYPE_FORBIDDEN（新构建不得产出 KB）。
  await client.query(
    `INSERT INTO role_package_assets (role_package_id, asset_version_id, usage_type, resolved_config)
     VALUES ('rp.legacy', $1, 'KB', '{}'::jsonb)`,
    [KNOWLEDGE_VERSION_ID],
  ).catch(() => {});
  // role_package 外键存在性：直接调用 entryTypeForUsageType 已覆盖；DB 分支用同表插入更真实。
  await client.query(
    `INSERT INTO role_package (id, role_id, version_label, runtime_requirements, assets, policies, evaluation, content_digest)
     VALUES ('rp.legacy','role.qa.analyst','1.0.0','{}'::jsonb,'{}'::jsonb,'{}'::jsonb,'{}'::jsonb,$1)
     ON CONFLICT (id) DO NOTHING`,
    [D('9')],
  );
  await client.query(
    `DELETE FROM role_package_assets WHERE role_package_id='rp.legacy'`,
  );
  await client.query(
    `INSERT INTO role_package_assets (role_package_id, asset_version_id, usage_type, resolved_config)
     VALUES ('rp.legacy', $1, 'KB', '{}'::jsonb)`,
    [KNOWLEDGE_VERSION_ID],
  );
  await assert.rejects(
    collectKnowledgeContextManifestEntries(pool, { id: 'rp.legacy' }, TENANT),
    (error) => error.code === 'MF_LEGACY_ENTRY_TYPE_FORBIDDEN' && error.status === 422,
  );
});

test('生产者重签：withKnowledgeContextEntries 追加 Entry 后 ReleaseManifest 验签仍通过', async () => {
  const entries = await collectKnowledgeContextManifestEntries(pool, { id: 'rp.p15' }, TENANT);
  const base = releaseManifest([]);
  const augmented = withKnowledgeContextEntries(base, entries, process.env);
  assert.equal(augmented.appended.length, 2);
  assert.equal(augmented.manifest.entries.length, 2);
  assert.notEqual(augmented.manifest.contentDigest, base.contentDigest);
  const verified = verifyReleaseManifest(augmented.manifest, releaseTrustedKeys);
  assert.equal(verified.digestBound, true);
  assert.equal(verified.signatureValid, true);
  // 幂等：重复追加不产生重复 Entry。
  const twice = withKnowledgeContextEntries(augmented.manifest, entries, process.env);
  assert.equal(twice.appended.length, 0);
  assert.equal(twice.manifest.entries.length, 2);
});

test('Grant 第五维投影：attachGrantKnowledgeCapabilities 只从 market_grant 只读补齐 knowledge', async () => {
  const capabilityDigest = grantCapabilityDigest({
    skills: [], tools: [], contexts: [], dataScopes: [],
    knowledge: [{ knowledgeId: KNOWLEDGE_REF, version: KNOWLEDGE_VERSION, contentDigest: D('b') }],
  });
  await client.query(
    `INSERT INTO market_grant
       (grant_id, tenant_id, status, subject_type, subject_json, subject_digest, listing_id, revision_no, revision_digest,
        role_package_id, package_digest, release_id, release_content_digest, allowed_capabilities, capability_digest,
        environment_constraints, requested_by, purpose, idempotency_key, create_request_digest, approval_id, approval_payload_hash)
     VALUES ('grant.p15',$1,'ACTIVE','ORG_POSITION','{"orgPositionIds":["pos.qa"]}'::jsonb,'sha256:subject','listing.p15','1','sha256:revision',
        'rp.p15','sha256:package','rel.p15.001',$2,$3::jsonb,$4,'{}'::jsonb,'{"userId":"u.owner"}'::jsonb,'p1-5 test','grant.p15-idem','sha256:request','apr.p15','sha256:approval')`,
    [TENANT, D('f'), JSON.stringify({
      skills: [], tools: [], contexts: [], dataScopes: [],
      knowledge: [{ knowledgeId: KNOWLEDGE_REF, version: KNOWLEDGE_VERSION, contentDigest: D('b') }],
    }), capabilityDigest],
  );
  const snapshot = {
    grantId: 'grant.p15', tenantId: TENANT, status: 'ACTIVE',
    subject: { orgPositionIds: ['pos.qa'] }, releaseId: 'rel.p15.001', releaseContentDigest: D('f'),
    allowedCapabilities: { skills: [], tools: [], contexts: [], dataScopes: [] },
  };
  const attached = await attachGrantKnowledgeCapabilities(pool, snapshot);
  assert.deepEqual(attached.allowedCapabilities.knowledge, [`${KNOWLEDGE_REF}@${KNOWLEDGE_VERSION}`]);
  assert.deepEqual(attached.allowedCapabilities.skills, []);
  // 无 knowledge 的 Grant 行：快照形状不变（不新增 knowledge 键）。
  await client.query(`UPDATE market_grant SET allowed_capabilities='{"skills":[],"tools":[],"contexts":[],"dataScopes":[]}'::jsonb WHERE grant_id='grant.p15'`);
  const unchanged = await attachGrantKnowledgeCapabilities(pool, snapshot);
  assert.equal(Object.prototype.hasOwnProperty.call(unchanged.allowedCapabilities, 'knowledge'), false);
});
