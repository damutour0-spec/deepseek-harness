// EAAGP-PHASE2-P1 / P1-15：Knowledge adopt 既有 RAGFlow 数据集（场景 A）+ D14 errata verify 判据。
//
// 覆盖：
//   1) adopt 成功：getDataset → 抽样 retrieve（场景问题）→ BUILDING/BUILT/VERIFYING/VERIFIED/PUBLISHED，
//      **不调用** createDataset/uploadDocument/startIndexBuild/pollStatus；
//   2) dataset 不存在 → 404 RAGFLOW_DATASET_NOT_FOUND（不落 build 行）；
//   3) 空 dataset → 409 RAGFLOW_DATASET_EMPTY（不落 build 行）；
//   4) 同 Version+dataset 幂等同一 build；同 Version 换 dataset → 409（一 Version 一 dataset）；
//      跨 Version 复用同一 dataset → 允许并在 build_evidence.datasetReuse 记录；
//   5) adopt 抽样无命中 → VERIFY_FAILED；独立 verify 不重放 build 判据；
//   6) retrieve 规范化：chunk 级 contentDigest=sha256(text) + 引擎 document/source 元数据；
//   7) adopt 探针校验（缺 query / expectDocumentIds / expectMinChunks=0 → 422）；
//   8) build 模式回归：默认 build、buildSpecDigest 公式不变、仍走 create/upload/parse；
//   9) RemoteRagFlowAdapter.getDataset / retrieve(scope=adopt) 的 HTTP 契约（fake HTTP server）。
//
// 真实性边界：RAGFlow 为进程内确定性 mock fixture / fake HTTP server，**不是**真实引擎验收；
// 真实 RAGFlow 只读由 Manager 部署后执行，真实写（createDataset/upload/parse）NOT RUN。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import http from 'node:http';
import test, { after, before } from 'node:test';

import {
  createMockRagFlowAdapter,
  defaultRagFlowAdapter,
  RemoteRagFlowAdapter,
  resetRagFlowAdapterCache,
  sha256TextDigest,
} from '../src/integrations/ragflow-adapter.ts';
import { evaluateAdoptKnowledgeVerification } from '../src/knowledge/knowledge-contract.ts';
import {
  buildSpecDigestOf,
  callJson,
  createKnowledgeAssetAndVersion,
  engineConfig,
  engineConfigDigest,
  startKnowledgeTestEnv,
  TENANT,
  OTHER_TENANT,
} from './p1-knowledge-fixtures.mjs';

const DB = 'mfg_p1_15_knowledge_adopt_test';
const PROVIDER_REF = 'ragflow-provider@1.0.0';
const DATASET_ID = 'ce2c0d988c8a11f1a831b16e504f25fa';
const DATASET_NAME = '质量异常知识库';
const SECOND_DATASET_ID = 'aa11bb22cc33dd44ee55ff6677889900';
const EMPTY_DATASET_ID = 'ffffffffffffffffffffffffffffffff';
const MISSING_DATASET_ID = '0123456789abcdef0123456789abcdef';
const SCENARIO_QUERY = '质量异常处理流程';
const CHUNKS = Object.freeze({
  rgdoc001c0: '质量异常处理流程：发现异常后由质检员在 QMS 登记异常单并通知责任工序。',
  rgdoc001c1: '异常分级：轻微 / 一般 / 严重；严重异常必须停线并由质量经理确认。',
  rgdoc002c0: '质量问题原因分析使用鱼骨图与 5Why，结论回填异常单。',
});

const sha256Of = (text) => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

let env;
let app;
let client;
let pool;

let main; // knowledge.mfg-craft-spec@1.0.0（adopt 成功 / 幂等 / 冲突 / 检索）
let vReuse; // 跨 Version 复用同一 dataset
let vMissing; // dataset 不存在
let vEmpty; // 空 dataset
let vNoHit; // 抽样无命中
let vProbe; // 探针校验
let vBuild; // build 模式回归

function adoptDataset() {
  return {
    engineDatasetId: DATASET_ID,
    name: DATASET_NAME,
    description: '现有 RAGFlow 生产知识库（合成测试夹具）',
    tenantId: TENANT,
    embeddingModel: 'bge-m3',
    documents: [
      { engineDocumentId: 'rgdoc-001', name: '质量异常处理流程.md', chunkTexts: [CHUNKS.rgdoc001c0, CHUNKS.rgdoc001c1] },
      { engineDocumentId: 'rgdoc-002', name: '质量问题原因分析.md', chunkTexts: [CHUNKS.rgdoc002c0] },
    ],
  };
}

function secondDataset() {
  return {
    engineDatasetId: SECOND_DATASET_ID,
    name: '另一知识库',
    tenantId: TENANT,
    documents: [{ engineDocumentId: 'other-001', name: '另一文档.md', chunkTexts: [CHUNKS.rgdoc001c0] }],
  };
}

function emptyDataset() {
  return { engineDatasetId: EMPTY_DATASET_ID, name: '空知识库', tenantId: TENANT, documents: [] };
}

function adoptProbe(overrides = {}) {
  return {
    schemaVersion: 'eaagp.knowledge-verify/v1',
    query: SCENARIO_QUERY,
    topK: 5,
    expectMinChunks: 1,
    engineIndexVersionExpect: 'same-as-build',
    ...overrides,
  };
}

function adoptBody(overrides = {}) {
  return {
    providerRef: PROVIDER_REF,
    indexBuildMode: 'adopt',
    engineDatasetId: DATASET_ID,
    verificationProbe: adoptProbe(),
    ...overrides,
  };
}

const postAdopt = (versionId, body, key) => callJson(
  app,
  'POST',
  `/api/v1/knowledge/versions/${encodeURIComponent(versionId)}/index-builds`,
  body,
  { 'idempotency-key': key },
);

async function createVersion(assetId) {
  return createKnowledgeAssetAndVersion(env, { assetId, version: '1.0.0' });
}

async function adoptRows(versionId) {
  return (await client.query(
    'SELECT * FROM knowledge_index_build WHERE asset_version_id=$1 ORDER BY created_at, index_build_id',
    [versionId],
  )).rows;
}

async function makeMock() {
  resetRagFlowAdapterCache();
  const mock = defaultRagFlowAdapter(process.env);
  mock.registerAdoptedDataset(adoptDataset());
  mock.registerAdoptedDataset(secondDataset());
  mock.registerAdoptedDataset(emptyDataset());
  return mock;
}

let mock;

before(async () => {
  env = await startKnowledgeTestEnv({ database: DB, pgPrefix: 'p1-15-knowledge-adopt' });
  app = env.app;
  client = env.client;
  pool = env.pool;
  mock = await makeMock();
  main = await createVersion('knowledge.mfg-craft-spec');
  vReuse = await createVersion('knowledge.adopt-reuse');
  vMissing = await createVersion('knowledge.adopt-missing');
  vEmpty = await createVersion('knowledge.adopt-empty');
  vNoHit = await createVersion('knowledge.adopt-nohit');
  vProbe = await createVersion('knowledge.adopt-probe');
  vBuild = await createVersion('knowledge.adopt-build');
});

after(async () => {
  resetRagFlowAdapterCache();
  await env?.shutdown();
});

// ==================== 1. adopt 成功 ====================

test('P1-15 adopt 成功：getDataset→抽样→PUBLISHED，不调用 createDataset/upload/parse', async () => {
  const created = await postAdopt(main.versionId, adoptBody(), 'idem.adopt.main.1');
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const build = created.body;
  main.adoptBuild = build;

  assert.match(build.indexBuildId, /^kib\./);
  assert.equal(build.indexBuildMode, 'adopt');
  assert.equal(build.status, 'PUBLISHED');
  assert.equal(build.assetVersionId, main.versionId);
  assert.equal(build.contentDigest, main.fixture.contentDigest);
  assert.equal(build.engineDatasetId, DATASET_ID);
  assert.equal(build.engineDatasetName, DATASET_NAME);
  assert.match(build.engineIndexVersion, /^ds-[0-9a-f]{12}$/);
  assert.equal(build.documentCount, 2);
  assert.equal(build.chunkCount, 3);
  assert.ok(build.builtAt && build.verifiedAt && build.publishedAt);
  assert.equal(build.terminal, false);
  assert.equal(build.adapterMode, 'mock');
  assert.equal(build.verificationProbe.query, SCENARIO_QUERY);
  assert.deepEqual(build.verificationProbe.failures, []);
  assert.equal(build.verificationProbe.observed.itemCount, 1, 'scenario question hits exactly one engine chunk');
  assert.equal(build.verificationProbe.observed.digestAlgorithm, 'sha256(text)');
  assert.match(build.verificationDigest, /^sha256:[0-9a-f]{64}$/);

  // build_evidence：dataset 元数据 + 抽样 chunk（digest=sha256(text)，不落正文）
  assert.equal(build.buildEvidence.indexBuildMode, 'adopt');
  assert.equal(build.buildEvidence.adapterMode, 'mock');
  assert.equal(build.buildEvidence.dataset.name, DATASET_NAME);
  assert.equal(build.buildEvidence.dataset.documentCount, 2);
  assert.equal(build.buildEvidence.dataset.documentSample.length, 2);
  assert.equal(build.buildEvidence.dataset.engineIndexVersion, build.engineIndexVersion);
  const sample = build.buildEvidence.verificationSample;
  assert.ok(Array.isArray(sample) && sample.length >= 1);
  const knownDigests = new Set(Object.values(CHUNKS).map(sha256Of));
  for (const chunk of sample) {
    assert.match(chunk.contentDigest, /^sha256:[0-9a-f]{64}$/);
    assert.ok(knownDigests.has(chunk.contentDigest), 'sample digest must equal sha256(text) of an engine chunk');
    assert.ok(chunk.documentId && chunk.sourceId);
    assert.equal(chunk.text, undefined, 'verification sample must never persist chunk text');
  }

  // 引擎写接口零调用（adopt 不得创建/上传/解析）
  assert.equal(mock.calls.createDataset, 0);
  assert.equal(mock.calls.uploadDocument, 0);
  assert.equal(mock.calls.startIndexBuild, 0);
  assert.equal(mock.calls.pollStatus, 0);
  assert.equal(mock.calls.getDataset, 1);
  assert.equal(mock.calls.retrieve, 1);

  // DB 事实：一次 VERIFIED→PUBLISHED 全链，6 个 revision
  const row = (await adoptRows(main.versionId))[0];
  assert.equal(row.status, 'PUBLISHED');
  assert.equal(row.build_evidence.indexBuildMode, 'adopt');
  assert.equal(row.engine_dataset_id, DATASET_ID);
  assert.equal(row.verified_at !== null, true);
  assert.equal(row.published_at !== null, true);
  assert.equal(row.revision, 6, 'PENDING→BUILDING→BUILT→VERIFYING→VERIFIED→PUBLISHED = 6 revisions');

  const events = (await client.query(
    'SELECT * FROM knowledge_index_build_event WHERE index_build_id=$1 ORDER BY occurred_at, event_id',
    [build.indexBuildId],
  )).rows;
  assert.deepEqual(events.map((event) => event.to_status),
    ['PENDING', 'BUILDING', 'BUILT', 'VERIFYING', 'VERIFIED', 'PUBLISHED']);

  const audits = (await client.query(
    "SELECT action FROM asset_audit_event WHERE resource_type='knowledge_index_build' AND resource_id=$1",
    [build.indexBuildId],
  )).rows.map((audit) => audit.action).sort();
  assert.deepEqual(audits, [
    'ast.knowledge.index.build', 'ast.knowledge.index.publish', 'ast.knowledge.index.verify',
  ]);

  // 版本 lifecycle 未被 adopt 推进/绕过（仍是 FROZEN）
  const versionRow = (await client.query('SELECT lifecycle_state, content_digest FROM asset_version WHERE id=$1', [main.versionId])).rows[0];
  assert.equal(versionRow.lifecycle_state, 'FROZEN');
  assert.equal(versionRow.content_digest, main.fixture.contentDigest);
});

// ==================== 2/3. dataset 不存在 / 空数据集 ====================

test('P1-15 adopt：dataset 不存在 → 404 RAGFLOW_DATASET_NOT_FOUND，不落 build 行', async () => {
  const rejected = await postAdopt(vMissing.versionId, adoptBody({ engineDatasetId: MISSING_DATASET_ID }), 'idem.adopt.missing');
  assert.equal(rejected.status, 404, JSON.stringify(rejected.body));
  assert.equal(rejected.body.error.code, 'RAGFLOW_DATASET_NOT_FOUND');
  assert.equal(rejected.body.error.details.engineDatasetId, MISSING_DATASET_ID);
  assert.equal((await adoptRows(vMissing.versionId)).length, 0, 'a missing dataset must not create a build row');
});

test('P1-15 adopt：空数据集 → 409 RAGFLOW_DATASET_EMPTY，不落 build 行', async () => {
  const rejected = await postAdopt(vEmpty.versionId, adoptBody({ engineDatasetId: EMPTY_DATASET_ID }), 'idem.adopt.empty');
  assert.equal(rejected.status, 409, JSON.stringify(rejected.body));
  assert.equal(rejected.body.error.code, 'RAGFLOW_DATASET_EMPTY');
  assert.equal((await adoptRows(vEmpty.versionId)).length, 0, 'an empty dataset must not create a build row');
});

// ==================== 4. 幂等 / 一 Version 一 dataset / 跨 Version 复用 ====================

test('P1-15 adopt：同 Version+dataset 幂等返回同一 build（不再读引擎）', async () => {
  const engineCallsBefore = { getDataset: mock.calls.getDataset, retrieve: mock.calls.retrieve };
  const replay = await postAdopt(main.versionId, adoptBody(), 'idem.adopt.main.replay');
  assert.equal(replay.status, 200, JSON.stringify(replay.body));
  assert.equal(replay.body.indexBuildId, main.adoptBuild.indexBuildId);
  assert.equal(replay.body.idempotentReplay, true);
  assert.equal(replay.body.status, 'PUBLISHED');
  assert.equal((await adoptRows(main.versionId)).length, 1, 'same Version+dataset must not create a second build');
  assert.equal(mock.calls.getDataset, engineCallsBefore.getDataset, 'idempotent replay must not re-read the engine');
  assert.equal(mock.calls.retrieve, engineCallsBefore.retrieve);
});

test('P1-15 adopt：同 Version 换 dataset → 409（一 Version 一 dataset）', async () => {
  const conflict = await postAdopt(main.versionId, adoptBody({ engineDatasetId: SECOND_DATASET_ID }), 'idem.adopt.main.other-dataset');
  assert.equal(conflict.status, 409, JSON.stringify(conflict.body));
  assert.equal(conflict.body.error.code, 'KNOWLEDGE_INDEX_BUILD_DUPLICATE');
  assert.equal(conflict.body.error.details.existingEngineDatasetId, DATASET_ID);
  assert.equal(conflict.body.error.details.requestedEngineDatasetId, SECOND_DATASET_ID);
  assert.equal((await adoptRows(main.versionId)).length, 1);
});

test('P1-15 adopt：跨 Version 复用同一 dataset 允许，并在 build_evidence 记录共享版本', async () => {
  const created = await postAdopt(vReuse.versionId, adoptBody(), 'idem.adopt.reuse');
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.status, 'PUBLISHED');
  assert.equal(created.body.engineDatasetId, DATASET_ID);
  assert.equal(created.body.buildEvidence.datasetReuse.shared, true);
  assert.deepEqual(created.body.buildEvidence.datasetReuse.sharedWithVersionIds, [main.versionId]);
});

// ==================== 5. 抽样无命中 → VERIFY_FAILED ====================

test('P1-15 adopt：抽样无命中 → VERIFY_FAILED + failures[]；verify/publish 不可重放 build 判据', async () => {
  const created = await postAdopt(vNoHit.versionId, adoptBody({
    verificationProbe: adoptProbe({ query: 'zzz-no-such-token' }),
  }), 'idem.adopt.nohit');
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const build = created.body;
  assert.equal(build.indexBuildMode, 'adopt');
  assert.equal(build.status, 'VERIFY_FAILED');
  assert.equal(build.terminal, true);
  assert.equal(build.verifiedAt, null);
  assert.ok(build.statusReason);
  assert.deepEqual(build.verificationProbe.failures.map((failure) => failure.code), ['CHUNK_COUNT_BELOW_MIN']);
  assert.equal(build.verificationProbe.observed.itemCount, 0);
  assert.deepEqual(build.buildEvidence.verificationSample, []);
  assert.match(build.verificationDigest, /^sha256:[0-9a-f]{64}$/);

  const reverify = await callJson(app, 'POST', `/api/v1/knowledge/index-builds/${build.indexBuildId}/verify`, {});
  assert.equal(reverify.status, 409, JSON.stringify(reverify.body));
  assert.equal(reverify.body.error.code, 'KNOWLEDGE_INDEX_BUILD_TRANSITION_INVALID');
  assert.match(reverify.body.error.message, /verified at adoption time/);

  const publish = await callJson(app, 'POST', `/api/v1/knowledge/index-builds/${build.indexBuildId}/publish`, {});
  assert.equal(publish.status, 409, JSON.stringify(publish.body));

  // 失败行不占用 spec 唯一约束：同 Version+dataset 可用新 idempotency key 重试（新 build）。
  const retried = await postAdopt(vNoHit.versionId, adoptBody(), 'idem.adopt.nohit.retry');
  assert.equal(retried.status, 201, JSON.stringify(retried.body));
  assert.equal(retried.body.status, 'PUBLISHED');
  assert.notEqual(retried.body.indexBuildId, build.indexBuildId);
});

// ==================== 6. retrieve 规范化 ====================

test('P1-15 retrieve：adopt chunk 级 contentDigest=sha256(text) + document/source 元数据', async () => {
  const result = await callJson(app, 'POST', `/api/v1/knowledge/index-builds/${main.adoptBuild.indexBuildId}/retrieve`, {
    query: SCENARIO_QUERY,
    topK: 5,
  });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.schemaVersion, 'eaagp.knowledge-retrieve/v1');
  assert.equal(result.body.indexBuildMode, 'adopt');
  assert.equal(result.body.providerRef, PROVIDER_REF);
  assert.equal(result.body.engineDatasetId, DATASET_ID);
  assert.equal(result.body.engineIndexVersion, main.adoptBuild.engineIndexVersion);
  assert.ok(result.body.items.length >= 1 && result.body.items.length <= 5);

  const item = result.body.items[0];
  assert.equal(item.documentId, 'rgdoc-001');
  assert.equal(item.documentName, '质量异常处理流程.md');
  assert.equal(item.source, '质量异常处理流程.md');
  assert.equal(item.sourceVersion, main.adoptBuild.engineIndexVersion);
  assert.equal(item.managed, false);
  assert.equal(item.digestAlgorithm, 'sha256(text)');
  assert.equal(item.digest, sha256Of(item.text));
  assert.ok(item.score > 0 && item.score <= 1);
  assert.equal(item.assetVersionId, main.versionId);
  assert.equal(item.indexBuildId, main.adoptBuild.indexBuildId);
  assert.equal(item.textKind, 'FIXTURE');
  console.log('[evidence] adopt retrieve item =', JSON.stringify({
    documentId: item.documentId, documentName: item.documentName, source: item.source,
    digest: item.digest, digestAlgorithm: item.digestAlgorithm, score: item.score,
  }));
});

// ==================== 7. 探针校验 ====================

test('P1-15 adopt 探针校验：缺 query / expectDocumentIds / expectMinChunks=0 → 422', async () => {
  const missing = await postAdopt(vProbe.versionId, {
    providerRef: PROVIDER_REF, indexBuildMode: 'adopt', engineDatasetId: DATASET_ID,
  }, 'idem.adopt.probe.missing');
  assert.equal(missing.status, 422, JSON.stringify(missing.body));
  assert.equal(missing.body.error.code, 'KNOWLEDGE_VERIFY_PROBE_INVALID');
  assert.equal(missing.body.error.details.fieldReason, 'ADOPT_PROBE_QUERY_REQUIRED');

  const expectedDocs = await postAdopt(vProbe.versionId, adoptBody({
    verificationProbe: adoptProbe({ expectDocumentIds: ['doc-001'] }),
  }), 'idem.adopt.probe.expect-docs');
  assert.equal(expectedDocs.status, 422, JSON.stringify(expectedDocs.body));
  assert.equal(expectedDocs.body.error.details.fieldReason, 'ADOPT_PROBE_EXPECT_DOCUMENTS_UNSUPPORTED');

  const zeroChunks = await postAdopt(vProbe.versionId, adoptBody({
    verificationProbe: adoptProbe({ expectMinChunks: 0 }),
  }), 'idem.adopt.probe.zero-chunks');
  assert.equal(zeroChunks.status, 422, JSON.stringify(zeroChunks.body));
  assert.equal(zeroChunks.body.error.details.fieldReason, 'ADOPT_PROBE_MIN_CHUNKS_INVALID');

  assert.equal((await adoptRows(vProbe.versionId)).length, 0, 'invalid adopt probes must not create a build row');
});

// ==================== 8. build 模式回归 ====================

test('P1-15 build 模式回归：默认 build、buildSpecDigest 公式不变、仍走 create/upload/parse+verify', async () => {
  const created = await postAdopt(vBuild.versionId, {
    providerRef: PROVIDER_REF,
    engineConfig: engineConfig(),
    verificationProbe: {
      schemaVersion: 'eaagp.knowledge-verify/v1',
      query: 'doc-001',
      topK: 5,
      expectDocumentIds: ['doc-001'],
      expectMinChunks: 1,
      engineIndexVersionExpect: 'same-as-build',
    },
  }, 'idem.build.regression');
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const build = created.body;
  assert.equal(build.indexBuildMode, 'build');
  assert.equal(build.status, 'BUILT');
  assert.equal(build.engineDatasetName, null);
  assert.match(build.engineDatasetId, /^ds-[0-9a-f]{12}$/);
  assert.match(build.engineIndexVersion, /^idx-[0-9a-f]{12}$/);
  assert.equal(build.buildSpecDigest, buildSpecDigestOf({
    assetVersionId: vBuild.versionId,
    contentDigest: vBuild.fixture.contentDigest,
    documentManifestDigest: vBuild.fixture.documentManifestDigest,
    providerRef: PROVIDER_REF,
    engineConfigDigest: engineConfigDigest(engineConfig()),
  }), 'build spec digest formula must stay unchanged (P1-3 contract §4.4)');

  const verify = await callJson(app, 'POST', `/api/v1/knowledge/index-builds/${build.indexBuildId}/verify`, {});
  assert.equal(verify.status, 200, JSON.stringify(verify.body));
  assert.equal(verify.body.status, 'VERIFIED');
  assert.deepEqual(verify.body.verificationProbe.failures, []);
});

// ==================== 9. 纯函数判据 ====================

test('P1-15 adopt 判据纯函数：sha256(text) 不一致 / 无来源 / dataset 版本漂移均失败', () => {
  const probe = {
    schemaVersion: 'eaagp.knowledge-verify/v1',
    query: SCENARIO_QUERY,
    topK: 5,
    expectDocumentIds: [],
    expectMinChunks: 1,
    engineIndexVersionExpect: 'same-as-build',
  };
  const goodItem = {
    chunkId: 'c1', documentId: 'rgdoc-001', documentName: 'a.md', sourceId: 'a.md',
    sourceGeneration: 'ds-1', contentDigest: sha256Of(CHUNKS.rgdoc001c0), score: 0.9,
    text: CHUNKS.rgdoc001c0, managed: false,
  };
  const pass = evaluateAdoptKnowledgeVerification({
    probe, items: [goodItem], engineIndexVersion: 'ds-1', buildEngineIndexVersion: 'ds-1',
  });
  assert.equal(pass.passed, true);
  assert.equal(pass.chunks.length, 1);
  assert.equal(pass.chunks[0].contentDigest, goodItem.contentDigest);
  assert.equal(pass.chunks[0].text, undefined, 'evidence must not include chunk text');

  const tampered = evaluateAdoptKnowledgeVerification({
    probe, items: [{ ...goodItem, text: `${goodItem.text}篡改` }],
    engineIndexVersion: 'ds-1', buildEngineIndexVersion: 'ds-1',
  });
  assert.equal(tampered.passed, false);
  assert.ok(tampered.failures.some((failure) => failure.code === 'CHUNK_DIGEST_MISMATCH'));

  const noSource = evaluateAdoptKnowledgeVerification({
    probe, items: [{ ...goodItem, sourceId: '' }],
    engineIndexVersion: 'ds-1', buildEngineIndexVersion: 'ds-1',
  });
  assert.ok(noSource.failures.some((failure) => failure.code === 'SOURCE_MISSING'));

  const drifted = evaluateAdoptKnowledgeVerification({
    probe, items: [goodItem], engineIndexVersion: 'ds-changed', buildEngineIndexVersion: 'ds-1',
  });
  assert.ok(drifted.failures.some((failure) => failure.code === 'ENGINE_INDEX_VERSION_MISMATCH'));

  const empty = evaluateAdoptKnowledgeVerification({
    probe, items: [], engineIndexVersion: 'ds-1', buildEngineIndexVersion: 'ds-1',
  });
  assert.deepEqual(empty.failures.map((failure) => failure.code), ['CHUNK_COUNT_BELOW_MIN']);
});

// ==================== 10. Remote adapter HTTP 契约（fake server） ====================

function startFakeAdoptRagflow() {
  const state = {
    datasets: [
      { id: DATASET_ID, name: DATASET_NAME, description: '质量异常知识库', embedding_model: 'bge-m3' },
      { id: EMPTY_DATASET_ID, name: '空知识库', description: '', embedding_model: 'bge-m3' },
    ],
    documents: {
      [DATASET_ID]: [
        { id: 'rgdoc-001', name: '质量异常处理流程.md', run: 'DONE', chunk_count: 2, chunks: [
          { id: 'rgdoc-001-c0', content: CHUNKS.rgdoc001c0, similarity: 0.93 },
          { id: 'rgdoc-001-c1', content: CHUNKS.rgdoc001c1, similarity: 0.61 },
        ] },
        { id: 'rgdoc-002', name: '质量问题原因分析.md', run: 'DONE', chunk_count: 1, chunks: [
          { id: 'rgdoc-002-c0', content: CHUNKS.rgdoc002c0, similarity: 0.42 },
        ] },
      ],
      [EMPTY_DATASET_ID]: [],
    },
    requests: [],
  };
  const json = (res, status, payload, headers = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(JSON.stringify(payload));
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    state.requests.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body });
    if (req.method === 'GET' && url.pathname === '/api/v1/datasets') {
      const id = url.searchParams.get('id');
      const name = url.searchParams.get('name');
      const page = Number(url.searchParams.get('page') ?? '1');
      const pageSize = Number(url.searchParams.get('page_size') ?? '100');
      const filtered = state.datasets.filter((dataset) => (!id || dataset.id === id) && (!name || dataset.name === name));
      return json(res, 200, { code: 0, data: filtered.slice((page - 1) * pageSize, page * pageSize) });
    }
    const documentsMatch = /^\/api\/v1\/datasets\/([^/]+)\/documents$/.exec(url.pathname);
    if (req.method === 'GET' && documentsMatch) {
      const datasetId = decodeURIComponent(documentsMatch[1]);
      const documents = state.documents[datasetId];
      if (!documents) return json(res, 404, { code: 404, message: 'dataset not found' });
      const name = url.searchParams.get('name');
      const filtered = documents.filter((document) => !name || document.name === name);
      return json(res, 200, {
        code: 0,
        data: {
          docs: filtered.map((document) => ({
            id: document.id, name: document.name, run: document.run, chunk_count: document.chunk_count, progress_msg: '',
          })),
          total: filtered.length,
        },
      });
    }
    if (req.method === 'POST' && url.pathname === '/api/v1/retrieval') {
      const payload = JSON.parse(body.toString('utf8') || '{}');
      const datasetId = Array.isArray(payload.dataset_ids) ? String(payload.dataset_ids[0] ?? '') : '';
      const documentIds = Array.isArray(payload.document_ids) ? new Set(payload.document_ids) : null;
      const chunks = [];
      for (const document of state.documents[datasetId] ?? []) {
        if (documentIds && !documentIds.has(document.id)) continue;
        if (document.run !== 'DONE') continue;
        for (const chunk of document.chunks) {
          chunks.push({
            id: chunk.id, content: chunk.content, document_id: document.id,
            document_keyword: document.name, similarity: chunk.similarity,
          });
        }
      }
      return json(res, 200, { code: 0, data: { chunks, doc_aggs: [], total: chunks.length } });
    }
    if (req.method === 'POST') return json(res, 422, { code: 102, message: 'adopt must not write to the engine' });
    return json(res, 404, { code: 404, message: `no route for ${req.method} ${url.pathname}` });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    state,
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((done) => { server.closeAllConnections?.(); server.close(done); }),
  })));
}

test('P1-15 remote getDataset/retrieve(adopt)：只读 HTTP、非 EAAGP 文档可检索、sha256(text) 规范化', async (t) => {
  const fake = await startFakeAdoptRagflow();
  t.after(() => fake.close());
  const adapter = new RemoteRagFlowAdapter({
    baseUrl: fake.baseUrl,
    apiKeySecret: 'test-adopt-key-0123456789',
    timeoutMs: 2000,
    connectTimeoutMs: 2000,
  });

  const metadata = await adapter.getDataset({ engineDatasetId: DATASET_ID });
  assert.equal(metadata.engineDatasetId, DATASET_ID);
  assert.equal(metadata.name, DATASET_NAME);
  assert.equal(metadata.description, '质量异常知识库');
  assert.equal(metadata.embeddingModel, 'bge-m3');
  assert.equal(metadata.documentCount, 2);
  assert.equal(metadata.chunkCount, 3);
  assert.match(metadata.engineIndexVersion, /^ds-[0-9a-f]{12}$/);
  assert.equal(metadata.documents.length, 2);
  assert.equal(metadata.documents[0].name, '质量异常处理流程.md');
  assert.equal(metadata.documents[0].managed, false);
  assert.equal(metadata.documents[0].runStatus, 'DONE');

  // 带 id 过滤的首个请求
  const firstDatasetGet = fake.state.requests.find((request) => request.path === '/api/v1/datasets');
  assert.equal(firstDatasetGet.query.id, DATASET_ID);

  const retrieved = await adapter.retrieve({
    tenantId: TENANT,
    assetVersionId: 'knowledge.adopt@1.0.0',
    indexBuildId: 'kib.adopt.remote',
    engineDatasetId: DATASET_ID,
    engineIndexVersion: metadata.engineIndexVersion,
    query: SCENARIO_QUERY,
    topK: 5,
    scope: 'adopt',
  });
  assert.equal(retrieved.engineIndexVersion, metadata.engineIndexVersion);
  assert.ok(retrieved.items.length >= 1);
  const item = retrieved.items[0];
  assert.equal(item.documentId, 'rgdoc-001');
  assert.equal(item.documentName, '质量异常处理流程.md');
  assert.equal(item.sourceId, '质量异常处理流程.md');
  assert.equal(item.managed, false);
  assert.equal(item.contentDigest, sha256Of(item.text));
  assert.equal(sha256TextDigest(item.text), item.contentDigest);
  // adopt 不做逐文档 ACL 过滤（Version 级 PDP 才是授权权威）
  assert.equal(retrieved.deniedCount, 0);

  // 不存在 / 空 dataset 的错误映射
  await assert.rejects(
    adapter.getDataset({ engineDatasetId: MISSING_DATASET_ID }),
    (error) => error.code === 'RAGFLOW_DATASET_NOT_FOUND' && error.status === 404,
  );
  await assert.rejects(
    adapter.getDataset({ engineDatasetId: EMPTY_DATASET_ID }),
    (error) => error.code === 'RAGFLOW_DATASET_EMPTY' && error.status === 409,
  );

  // adopt 全链只读：没有 createDataset / upload / parse 请求
  assert.equal(fake.state.requests.filter((request) => request.method === 'POST' && request.path === '/api/v1/datasets').length, 0);
  assert.equal(fake.state.requests.filter((request) => /\/documents$/.test(request.path) && request.method === 'POST').length, 0);
  assert.equal(fake.state.requests.filter((request) => /\/chunks$/.test(request.path)).length, 0);
});

test('P1-15 mock adopt fixture：registerAdoptedDataset 幂等覆盖、跨租户拒绝、空数据集报错', async () => {
  const adapter = createMockRagFlowAdapter();
  adapter.registerAdoptedDataset(adoptDataset());
  adapter.registerAdoptedDataset(emptyDataset());
  const metadata = await adapter.getDataset({ engineDatasetId: DATASET_ID });
  assert.equal(metadata.documentCount, 2);
  assert.equal(metadata.name, DATASET_NAME);

  const retrieved = await adapter.retrieve({
    tenantId: TENANT, assetVersionId: 'knowledge.mcp@1.0.0', indexBuildId: 'kib.mock',
    engineDatasetId: DATASET_ID, engineIndexVersion: null, query: SCENARIO_QUERY, topK: 3, scope: 'adopt',
  });
  assert.equal(retrieved.items[0].contentDigest, sha256TextDigest(retrieved.items[0].text));

  await assert.rejects(
    adapter.retrieve({
      tenantId: OTHER_TENANT, assetVersionId: 'knowledge.mcp@1.0.0', indexBuildId: 'kib.mock',
      engineDatasetId: DATASET_ID, engineIndexVersion: null, query: SCENARIO_QUERY, topK: 3, scope: 'adopt',
    }),
    (error) => error.code === 'RAGFLOW_PROVIDER_DENIED' && error.status === 403,
  );

  await assert.rejects(
    adapter.getDataset({ engineDatasetId: EMPTY_DATASET_ID }),
    (error) => error.code === 'RAGFLOW_DATASET_EMPTY',
  );
});
