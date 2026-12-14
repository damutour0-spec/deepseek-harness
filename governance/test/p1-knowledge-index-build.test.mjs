// EAAGP-PHASE2-P1 / P1-3：Knowledge Index Build（Version 1:N Build）状态机 + RAGFlow mock 全链。
//
// 覆盖：
//   1) Version 未 FROZEN 建索引 → KNOWLEDGE_VERSION_NOT_FROZEN；
//   2) 同一 Version 多 Index Build（不同 embedding）→ 不同 buildSpec/engineConfig digest，Version digest 不变；
//   3) 同 spec 重复创建幂等返回同一 indexBuildId；同 Idempotency-Key 异事实 → 409；
//   4) 重建索引不产生新 Version（asset_version 行数不变）；
//   5) 合法全链 PENDING→BUILDING→BUILT→VERIFYING→VERIFIED→PUBLISHED→DEPRECATED 与非法迁移 409；
//   6) 验证探针通过/不通过（failures[] 非空且不可发布）、发布门（版本生命周期/已验证）；
//   7) mock 检索返回 source/documentId/version/digest/score + 版本/构建回显；跨租户 404、废弃后 409；
//   8) 失败构建 FAILED + status_reason，失败后同 spec 可重试新 indexBuildId。
//
// 真实性边界：RAGFlow 为进程内确定性 mock fixture，不是真实引擎验收；真实 RAGFlow NOT RUN（O-02）。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { digestContent } from '../src/compiler.ts';
import { createMockRagFlowAdapter } from '../src/integrations/ragflow-mock.ts';
import {
  createKnowledgeIndexBuild,
  isLegalKnowledgeIndexBuildTransition,
  KNOWLEDGE_BUILD_ELIGIBLE_VERSION_STATES,
  KNOWLEDGE_INDEX_BUILD_ACTIONS,
  KNOWLEDGE_INDEX_BUILD_TRANSITIONS,
  normalizeProviderRef,
} from '../src/knowledge/index-build-service.ts';
import {
  OTHER_TENANT,
  TENANT,
  buildSpecDigestOf,
  callJson,
  createKnowledgeAssetAndVersion,
  engineConfig,
  engineConfigDigest,
  sha,
  startKnowledgeTestEnv,
} from './p1-knowledge-fixtures.mjs';

const DB = 'mfg_p1_knowledge_index_build_test';
const PROVIDER_REF = 'ragflow-provider@1.0.0';
let env;
let app;
let client;
let pool;
let fixtureEnv;
let build1;
let build2;
let build3;

before(async () => {
  env = await startKnowledgeTestEnv({ database: DB, pgPrefix: 'p1-knowledge-index-build' });
  app = env.app;
  client = env.client;
  pool = env.pool;
  fixtureEnv = await createKnowledgeAssetAndVersion(env);
});

after(async () => {
  await env?.shutdown();
});

const postBuild = (versionId, body, key) => callJson(app, 'POST', `/api/v1/knowledge/versions/${encodeURIComponent(versionId)}/index-builds`, body, { 'idempotency-key': key });

function probeOf(overrides = {}) {
  return {
    schemaVersion: 'eaagp.knowledge-verify/v1',
    query: 'doc-001 doc-002',
    topK: 5,
    expectDocumentIds: ['doc-001'],
    expectMinChunks: 2,
    engineIndexVersionExpect: 'same-as-build',
    ...overrides,
  };
}

test('providerRef 允许点（P1-11 errata D1）：knowledge providerRef 正则与 manifest/context 同口径', () => {
  assert.equal(normalizeProviderRef('cp.mfg-order-context@1.2.0'), 'cp.mfg-order-context@1.2.0');
  assert.equal(normalizeProviderRef('ragflow-provider@1.0.0'), 'ragflow-provider@1.0.0');
  assert.throws(() => normalizeProviderRef('cp.mfg-order-context@1.2'), /providerRef must match/);
  assert.throws(() => normalizeProviderRef('CP.Dotted@1.2.0'), /providerRef must match/);
});

test('Version 未 FROZEN：建索引被拒（409 KNOWLEDGE_VERSION_NOT_FROZEN）', async () => {
  const draftVersionId = `${fixtureEnv.assetId}@0.9.0-draft`;
  const row = (await client.query('SELECT * FROM asset_version WHERE id=$1', [fixtureEnv.versionId])).rows[0];
  await client.query(
    `INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, source, asset_type_code, type_schema_version, lifecycle_state)
     VALUES ($1,$2,'0.9.0-draft',$3,$4::jsonb,'[]'::jsonb,'{}'::jsonb,'unevaluated','dev','{}'::jsonb,'knowledge','eaagp.knowledge/v2','DRAFT')`,
    [draftVersionId, fixtureEnv.assetId, row.content_digest, JSON.stringify(row.schema)],
  );
  const rejected = await postBuild(draftVersionId, { engineConfig: engineConfig() }, 'idem-draft-1');
  assert.equal(rejected.status, 409, JSON.stringify(rejected.body));
  assert.equal(rejected.body.error.code, 'KNOWLEDGE_VERSION_NOT_FROZEN');
  assert.deepEqual(rejected.body.error.details.allowed, [...KNOWLEDGE_BUILD_ELIGIBLE_VERSION_STATES]);
  // GAPA-R2-02: asset_version cleanup stays on the session owner. eaagp_app cannot DELETE.
  await client.query('RESET ROLE');
  await client.query('DELETE FROM asset_version WHERE id=$1', [draftVersionId]);
});

test('旧 P0 骨架 eaagp.knowledge/v1 版本：建索引 409 ASSET_LEGACY_SCHEMA_PROMOTION_REQUIRED', async () => {
  const legacyVersionId = `${fixtureEnv.assetId}@0.8.0-v1`;
  await client.query(
    `INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, source, asset_type_code, type_schema_version, lifecycle_state)
     VALUES ($1,$2,'0.8.0-v1',$3,$4::jsonb,'[]'::jsonb,'{}'::jsonb,'unevaluated','dev','{}'::jsonb,'knowledge','eaagp.knowledge/v1','FROZEN')`,
    [legacyVersionId, fixtureEnv.assetId, sha('legacy-v1'), JSON.stringify({ schemaVersion: 'eaagp.knowledge/v1', documentManifest: {} })],
  );
  const rejected = await postBuild(legacyVersionId, { engineConfig: engineConfig() }, 'idem-legacy-v1');
  assert.equal(rejected.status, 409, JSON.stringify(rejected.body));
  assert.equal(rejected.body.error.code, 'ASSET_LEGACY_SCHEMA_PROMOTION_REQUIRED');
  // GAPA-R2-02: asset_version cleanup stays on the session owner. eaagp_app cannot DELETE.
  await client.query('RESET ROLE');
  await client.query('DELETE FROM asset_version WHERE id=$1', [legacyVersionId]);
});

test('创建 Index Build：PENDING→BUILDING→BUILT，digest/engine/文档计数与 Version 绑定', async () => {
  const config = engineConfig();
  const configDigest = engineConfigDigest(config);
  const expectedSpec = buildSpecDigestOf({
    assetVersionId: fixtureEnv.versionId,
    contentDigest: fixtureEnv.fixture.contentDigest,
    documentManifestDigest: fixtureEnv.fixture.documentManifestDigest,
    providerRef: PROVIDER_REF,
    engineConfigDigest: configDigest,
  });
  const created = await postBuild(fixtureEnv.versionId, {
    providerRef: PROVIDER_REF,
    engineConfig: config,
    verificationProbe: probeOf(),
  }, 'idem-build-1');
  assert.equal(created.status, 201, JSON.stringify(created.body));
  build1 = created.body;
  assert.match(build1.indexBuildId, /^kib\./);
  assert.equal(build1.status, 'BUILT');
  assert.equal(build1.assetVersionId, fixtureEnv.versionId);
  assert.equal(build1.contentDigest, fixtureEnv.fixture.contentDigest);
  assert.equal(build1.documentManifestDigest, fixtureEnv.fixture.documentManifestDigest);
  assert.equal(build1.engineConfigDigest, configDigest);
  assert.equal(build1.buildSpecDigest, expectedSpec);
  assert.match(build1.engineDatasetId, /^ds-[0-9a-f]{12}$/);
  assert.match(build1.engineIndexVersion, /^idx-[0-9a-f]{12}$/);
  assert.equal(build1.documentCount, 3);
  assert.equal(build1.chunkCount, 6);
  assert.equal(build1.adapterMode, 'mock');
  assert.ok(build1.builtAt, 'built_at must be set');
  assert.equal(build1.terminal, false);

  const row = (await client.query('SELECT * FROM knowledge_index_build WHERE index_build_id=$1', [build1.indexBuildId])).rows[0];
  assert.equal(row.tenant_id, TENANT);
  assert.equal(row.asset_id, fixtureEnv.assetId);
  assert.equal(row.provider_ref, PROVIDER_REF);
  assert.equal(row.engine, 'ragflow');
  assert.equal(row.idempotency_key, 'idem-build-1');
  assert.equal(row.revision, 3, 'PENDING(1) → BUILDING(2) → BUILT(3)');
});

test('同 spec 幂等（KC-04 冻结选择）+ 同 Idempotency-Key 异事实 409', async () => {
  const replicated = await postBuild(fixtureEnv.versionId, {
    providerRef: PROVIDER_REF,
    engineConfig: engineConfig(),
    verificationProbe: probeOf(),
  }, 'idem-build-1-replay');
  assert.equal(replicated.status, 200, JSON.stringify(replicated.body));
  assert.equal(replicated.body.indexBuildId, build1.indexBuildId);
  assert.equal(replicated.body.idempotentReplay, true);
  assert.equal((await client.query(
    "SELECT count(*)::int AS n FROM knowledge_index_build WHERE asset_version_id=$1", [fixtureEnv.versionId],
  )).rows[0].n, 1, 'same build spec must not create a second build');

  const conflict = await postBuild(fixtureEnv.versionId, {
    providerRef: PROVIDER_REF,
    engineConfig: engineConfig({ embeddingModelRef: 'other-embedding' }),
  }, 'idem-build-1');
  assert.equal(conflict.status, 409, JSON.stringify(conflict.body));
  // 同 Idempotency-Key 异载荷：canonical 六段键在 handler 前拒绝（IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD）；
  // 若请求到达服务层，则返回 KNOWLEDGE_INDEX_BUILD_CONFLICT。两者都是 409 且不落新事实。
  assert.match(conflict.body.error.code, /IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD|KNOWLEDGE_INDEX_BUILD_CONFLICT/);
  assert.equal((await client.query(
    'SELECT count(*)::int AS n FROM knowledge_index_build WHERE asset_version_id=$1', [fixtureEnv.versionId],
  )).rows[0].n, 1, 'conflicting key must not create a new build');
});

test('同一 Version 多 Build（不同 embedding）：digest 不同、Version 内容/digest 不变、不产生新版本', async () => {
  const beforeVersion = (await client.query('SELECT * FROM asset_version WHERE id=$1', [fixtureEnv.versionId])).rows[0];
  const beforeCount = (await client.query('SELECT count(*)::int AS n FROM asset_version WHERE asset_id=$1', [fixtureEnv.assetId])).rows[0].n;

  const created = await postBuild(fixtureEnv.versionId, {
    providerRef: PROVIDER_REF,
    engineConfig: engineConfig({ embeddingModelRef: 'bge-large-zh', indexParams: { chunk_token_num: 256 } }),
    verificationProbe: probeOf({ query: 'zzz-no-such-term', topK: 3, expectMinChunks: 2 }),
  }, 'idem-build-2');
  assert.equal(created.status, 201, JSON.stringify(created.body));
  build2 = created.body;
  assert.notEqual(build2.indexBuildId, build1.indexBuildId);
  assert.notEqual(build2.engineConfigDigest, build1.engineConfigDigest);
  assert.notEqual(build2.buildSpecDigest, build1.buildSpecDigest);
  assert.equal(build2.contentDigest, build1.contentDigest, 'content digest is bound to the immutable version');

  const afterVersion = (await client.query('SELECT * FROM asset_version WHERE id=$1', [fixtureEnv.versionId])).rows[0];
  assert.equal(afterVersion.content_digest, beforeVersion.content_digest);
  assert.deepEqual(afterVersion.schema, beforeVersion.schema);
  assert.equal((await client.query('SELECT count(*)::int AS n FROM asset_version WHERE asset_id=$1', [fixtureEnv.assetId])).rows[0].n, beforeCount,
    'index rebuild must not create a new knowledge version');

  const listed = await callJson(app, 'GET', `/api/v1/knowledge/versions/${encodeURIComponent(fixtureEnv.versionId)}/index-builds`);
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  assert.equal(listed.body.items.length, 2);
  assert.equal(listed.body.contentDigest, fixtureEnv.fixture.contentDigest);
});

test('状态机表：合法/非法迁移（纯函数）+ 跳步 API 拒绝', async () => {
  assert.equal(isLegalKnowledgeIndexBuildTransition('PENDING', 'BUILDING'), true);
  assert.equal(isLegalKnowledgeIndexBuildTransition('BUILDING', 'BUILT'), true);
  assert.equal(isLegalKnowledgeIndexBuildTransition('BUILT', 'VERIFYING'), true);
  assert.equal(isLegalKnowledgeIndexBuildTransition('VERIFYING', 'VERIFIED'), true);
  assert.equal(isLegalKnowledgeIndexBuildTransition('VERIFIED', 'PUBLISHED'), true);
  assert.equal(isLegalKnowledgeIndexBuildTransition('PUBLISHED', 'DEPRECATED'), true);
  assert.equal(isLegalKnowledgeIndexBuildTransition('PENDING', 'PUBLISHED'), false);
  assert.equal(isLegalKnowledgeIndexBuildTransition('BUILT', 'PUBLISHED'), false);
  assert.equal(isLegalKnowledgeIndexBuildTransition('VERIFIED', 'VERIFIED'), false);
  assert.equal(isLegalKnowledgeIndexBuildTransition('DEPRECATED', 'PUBLISHED'), false);
  for (const terminal of ['DEPRECATED', 'FAILED', 'VERIFY_FAILED']) {
    assert.deepEqual([...KNOWLEDGE_INDEX_BUILD_TRANSITIONS[terminal]], []);
  }

  // 未验证即发布（跳步）→ 409；BUILT 不能直接发布。
  const publishSkipped = await callJson(app, 'POST', `/api/v1/knowledge/index-builds/${build2.indexBuildId}/publish`, {});
  assert.equal(publishSkipped.status, 409, JSON.stringify(publishSkipped.body));
  assert.equal(publishSkipped.body.error.code, 'KNOWLEDGE_INDEX_BUILD_NOT_VERIFIED');

  // BUILT 不能直接废弃。
  const deprecateEarly = await callJson(app, 'POST', `/api/v1/knowledge/index-builds/${build1.indexBuildId}/deprecate`, { reason: 'too early' });
  assert.equal(deprecateEarly.status, 409, JSON.stringify(deprecateEarly.body));
  assert.equal(deprecateEarly.body.error.code, 'KNOWLEDGE_INDEX_BUILD_TRANSITION_INVALID');
});

test('验证探针不命中 → VERIFY_FAILED + failures[] 非空，且不可发布', async () => {
  const verified = await callJson(app, 'POST', `/api/v1/knowledge/index-builds/${build2.indexBuildId}/verify`, {});
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  assert.equal(verified.body.status, 'VERIFY_FAILED');
  assert.ok(Array.isArray(verified.body.verificationProbe.failures));
  assert.ok(verified.body.verificationProbe.failures.length >= 2);
  const codes = verified.body.verificationProbe.failures.map((failure) => failure.code);
  assert.ok(codes.includes('CHUNK_COUNT_BELOW_MIN'));
  assert.ok(codes.includes('EXPECTED_DOCUMENT_MISSING'));
  assert.match(verified.body.verificationDigest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(verified.body.verifiedAt, null);
  assert.ok(verified.body.statusReason);

  const publishFailed = await callJson(app, 'POST', `/api/v1/knowledge/index-builds/${build2.indexBuildId}/publish`, {});
  assert.equal(publishFailed.status, 409);
  assert.equal(publishFailed.body.error.code, 'KNOWLEDGE_INDEX_BUILD_NOT_VERIFIED');

  // 终态：再次 verify 不合法（必须新建 build）。
  const reverify = await callJson(app, 'POST', `/api/v1/knowledge/index-builds/${build2.indexBuildId}/verify`, {});
  assert.equal(reverify.status, 409);
  assert.equal(reverify.body.error.code, 'KNOWLEDGE_INDEX_BUILD_TRANSITION_INVALID');
});

test('验证通过：VERIFIED + verificationDigest 可复算 + 重复 verify 幂等', async () => {
  const verified = await callJson(app, 'POST', `/api/v1/knowledge/index-builds/${build1.indexBuildId}/verify`, {});
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  assert.equal(verified.body.status, 'VERIFIED');
  assert.deepEqual(verified.body.verificationProbe.failures, []);
  const observed = verified.body.verificationProbe.observed;
  assert.equal(observed.itemCount, 5);
  assert.deepEqual(observed.documentIds, ['doc-001', 'doc-002']);
  assert.equal(observed.chunkCount, 5);
  assert.equal(observed.engineIndexVersion, build1.engineIndexVersion);
  assert.equal(observed.deniedCount, 0);
  assert.equal(verified.body.verificationDigest,
    digestContent({ probe: verified.body.verificationProbe.schemaVersion ? {
      schemaVersion: verified.body.verificationProbe.schemaVersion,
      query: verified.body.verificationProbe.query,
      topK: verified.body.verificationProbe.topK,
      expectDocumentIds: verified.body.verificationProbe.expectDocumentIds,
      expectMinChunks: verified.body.verificationProbe.expectMinChunks,
      engineIndexVersionExpect: verified.body.verificationProbe.engineIndexVersionExpect,
    } : null, observed }));
  assert.ok(verified.body.verifiedAt, 'verified_at must be set');

  const replay = await callJson(app, 'POST', `/api/v1/knowledge/index-builds/${build1.indexBuildId}/verify`, {});
  assert.equal(replay.status, 200);
  assert.equal(replay.body.status, 'VERIFIED');
  assert.equal(replay.body.idempotentReplay, true);
  assert.equal(replay.body.revision, verified.body.revision, 'idempotent verify must not bump revision');
});

test('发布门：版本 FROZEN 不可发布；EVALUATED 后可发布；发布不改 Version 生命周期', async () => {
  const rejected = await callJson(app, 'POST', `/api/v1/knowledge/index-builds/${build1.indexBuildId}/publish`, {});
  assert.equal(rejected.status, 409, JSON.stringify(rejected.body));
  assert.equal(rejected.body.error.code, 'KNOWLEDGE_INDEX_BUILD_TRANSITION_INVALID');
  assert.equal(rejected.body.error.details.lifecycleState, 'FROZEN');

  // 夹具：同 digest 的技术评估 + 既有生命周期 API 推进到 EVALUATED（typed knowledge evaluator 属 P1-9，NOT RUN）。
  await client.query(
    `INSERT INTO asset_evaluation_runs (id, tenant_id, asset_version_id, content_digest, dataset_version, gate_version, status, created_by, finished_at)
     VALUES ('aer.p13.1',$1,$2,$3,'ds.p13','asset-technical-gate-v1','passed','dev',now())`,
    [TENANT, fixtureEnv.versionId, fixtureEnv.fixture.contentDigest],
  );
  await client.query("UPDATE asset_version SET eval_status='passed' WHERE id=$1", [fixtureEnv.versionId]);
  const lifecycle = await callJson(app, 'POST', `/api/v1/asset-versions/${encodeURIComponent(fixtureEnv.versionId)}/lifecycle`, { to: 'EVALUATED' });
  assert.equal(lifecycle.status, 200, JSON.stringify(lifecycle.body));
  assert.equal(lifecycle.body.state, 'EVALUATED');

  const published = await callJson(app, 'POST', `/api/v1/knowledge/index-builds/${build1.indexBuildId}/publish`, {});
  assert.equal(published.status, 200, JSON.stringify(published.body));
  assert.equal(published.body.status, 'PUBLISHED');
  assert.ok(published.body.publishedAt);
  assert.equal(published.body.terminal, false);

  const versionRow = (await client.query('SELECT lifecycle_state, content_digest FROM asset_version WHERE id=$1', [fixtureEnv.versionId])).rows[0];
  assert.equal(versionRow.lifecycle_state, 'EVALUATED', 'publishing an index build must not change the version lifecycle');
  assert.equal(versionRow.content_digest, fixtureEnv.fixture.contentDigest);

  const replay = await callJson(app, 'POST', `/api/v1/knowledge/index-builds/${build1.indexBuildId}/publish`, {});
  assert.equal(replay.status, 200);
  assert.equal(replay.body.idempotentReplay, true);
});

test('mock 检索：source/documentId/version/digest/score + 回显 indexBuild/assetVersion/provider', async () => {
  const result = await callJson(app, 'POST', `/api/v1/knowledge/index-builds/${build1.indexBuildId}/retrieve`, {
    query: 'doc-001 doc-002',
    topK: 3,
  });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.schemaVersion, 'eaagp.knowledge-retrieve/v1');
  assert.equal(result.body.delivery, 'REFERENCE');
  assert.equal(result.body.dataComplete, true);
  assert.equal(result.body.adapterMode, 'mock');
  assert.equal(result.body.indexBuildId, build1.indexBuildId);
  assert.equal(result.body.assetVersionId, fixtureEnv.versionId);
  assert.equal(result.body.providerRef, PROVIDER_REF);
  assert.equal(result.body.engineIndexVersion, build1.engineIndexVersion);
  assert.ok(result.body.items.length > 0 && result.body.items.length <= 3);
  const line = fixtureEnv.fixture.lines.find((item) => item.documentId === 'doc-001');
  const item = result.body.items.find((entry) => entry.documentId === 'doc-001');
  assert.ok(item, 'doc-001 must be retrievable');
  assert.equal(item.source, 'ks.mfg-engineering');
  assert.equal(item.version, 'gen-2026-11-20');
  assert.equal(item.sourceVersion, 'gen-2026-11-20');
  assert.equal(item.digest, line.chunkingDigest);
  assert.equal(item.contentDigest, undefined);
  assert.ok(item.score > 0 && item.score <= 1);
  assert.equal(item.assetVersionId, fixtureEnv.versionId);
  assert.equal(item.indexBuildId, build1.indexBuildId);
  assert.equal(item.textKind, 'FIXTURE');
  assert.match(item.text, /\[mock-fixture\] doc-001/);
  console.log('[evidence] mock retrieve item =', JSON.stringify({
    source: item.source, documentId: item.documentId, version: item.version,
    digest: item.digest, score: item.score, indexBuildId: item.indexBuildId,
  }));
});

test('ACL/租户边界：跨租户读取/创建/检索 404；mock 无 ACL 引用 → PROVIDER_DENIED', async () => {
  const crossRead = await callJson(app, 'GET', `/api/v1/knowledge/index-builds/${build1.indexBuildId}?tenantId=${OTHER_TENANT}`);
  assert.equal(crossRead.status, 404, JSON.stringify(crossRead.body));

  const crossCreate = await postBuild(fixtureEnv.versionId, { engineConfig: engineConfig(), tenantId: OTHER_TENANT }, 'idem-cross-tenant');
  assert.equal(crossCreate.status, 404, JSON.stringify(crossCreate.body));

  const crossRetrieve = await callJson(app, 'POST', `/api/v1/knowledge/index-builds/${build1.indexBuildId}/retrieve`, {
    query: 'doc-001', tenantId: OTHER_TENANT,
  });
  assert.equal(crossRetrieve.status, 404, JSON.stringify(crossRetrieve.body));

  // Adapter 层 ACL：调用方没有任何 aclRef → 整批拒绝（PROVIDER_DENIED，不返回 chunk）。
  const adapter = createMockRagFlowAdapter();
  const dataset = await adapter.createDataset({
    tenantId: TENANT,
    assetId: fixtureEnv.assetId,
    assetVersionId: fixtureEnv.versionId,
    contentDigest: fixtureEnv.fixture.contentDigest,
    buildSpecDigest: sha('acl-fixture'),
    engineConfig: engineConfig(),
  });
  for (const line of fixtureEnv.fixture.lines) {
    await adapter.uploadDocument({
      engineDatasetId: dataset.engineDatasetId,
      document: {
        documentId: line.documentId,
        sourceId: line.sourceId,
        sourceGeneration: line.sourceGeneration,
        mimeType: line.mimeType,
        contentDigest: line.contentDigest,
        chunkingDigest: line.chunkingDigest,
        chunkCount: line.chunkCount,
        aclRef: line.aclRef,
      },
    });
  }
  await adapter.startIndexBuild({
    engineDatasetId: dataset.engineDatasetId,
    assetVersionId: fixtureEnv.versionId,
    buildSpecDigest: sha('acl-fixture'),
    documents: fixtureEnv.fixture.lines,
    chunking: fixtureEnv.fixture.content.chunking,
  });
  await assert.rejects(
    adapter.retrieve({
      tenantId: TENANT, assetVersionId: fixtureEnv.versionId, indexBuildId: 'kib.acl',
      engineDatasetId: dataset.engineDatasetId, engineIndexVersion: null,
      query: 'doc-001', aclRefs: [],
    }),
    (error) => error.code === 'RAGFLOW_PROVIDER_DENIED' && error.status === 403,
  );
});

test('废弃：仅 PUBLISHED、必须 reason；废弃后检索 409 DEPRECATED；同 spec 终态不可静默复用', async () => {
  const missingReason = await callJson(app, 'POST', `/api/v1/knowledge/index-builds/${build1.indexBuildId}/deprecate`, {});
  assert.equal(missingReason.status, 422, JSON.stringify(missingReason.body));
  assert.equal(missingReason.body.error.code, 'KNOWLEDGE_INDEX_BUILD_REASON_REQUIRED');

  const deprecated = await callJson(app, 'POST', `/api/v1/knowledge/index-builds/${build1.indexBuildId}/deprecate`, {
    reason: 'engine dataset corrupted; superseded by rebuild',
  });
  assert.equal(deprecated.status, 200, JSON.stringify(deprecated.body));
  assert.equal(deprecated.body.status, 'DEPRECATED');
  assert.equal(deprecated.body.terminal, true);
  assert.ok(deprecated.body.deprecatedAt);
  assert.equal(deprecated.body.deprecateReason, 'engine dataset corrupted; superseded by rebuild');

  const afterDeprecate = await callJson(app, 'POST', `/api/v1/knowledge/index-builds/${build1.indexBuildId}/retrieve`, { query: 'doc-001' });
  assert.equal(afterDeprecate.status, 409, JSON.stringify(afterDeprecate.body));
  assert.equal(afterDeprecate.body.error.code, 'KNOWLEDGE_INDEX_BUILD_DEPRECATED');

  const duplicateTerminal = await postBuild(fixtureEnv.versionId, {
    providerRef: PROVIDER_REF,
    engineConfig: engineConfig(),
  }, 'idem-build-1-after-deprecate');
  assert.equal(duplicateTerminal.status, 409, JSON.stringify(duplicateTerminal.body));
  assert.equal(duplicateTerminal.body.error.code, 'KNOWLEDGE_INDEX_BUILD_DUPLICATE');
});

test('重建（新 engineConfig）产生新 Build，Version 数量/digest 仍不变', async () => {
  const before = (await client.query('SELECT count(*)::int AS n FROM asset_version WHERE asset_id=$1', [fixtureEnv.assetId])).rows[0].n;
  const rebuilt = await postBuild(fixtureEnv.versionId, {
    providerRef: PROVIDER_REF,
    engineConfig: engineConfig({ embeddingModelRef: 'bge-m3-v2', indexParams: { chunk_token_num: 512 } }),
  }, 'idem-build-rebuild');
  assert.equal(rebuilt.status, 201, JSON.stringify(rebuilt.body));
  build3 = rebuilt.body;
  assert.notEqual(build3.indexBuildId, build1.indexBuildId);
  assert.equal(build3.contentDigest, fixtureEnv.fixture.contentDigest);
  assert.equal((await client.query('SELECT count(*)::int AS n FROM asset_version WHERE asset_id=$1', [fixtureEnv.assetId])).rows[0].n, before);
  const list = await callJson(app, 'GET', `/api/v1/knowledge/versions/${encodeURIComponent(fixtureEnv.versionId)}/index-builds`);
  assert.equal(list.body.items.length, 3);
});

test('失败构建：FAILED + status_reason（≤500，不泄密），失败后同 spec 可重试新 build', async () => {
  const failingAdapter = createMockRagFlowAdapter({ failCreateDataset: true });
  const failConfig = engineConfig({ embeddingModelRef: 'bge-fail-model' });
  const fakeReq = {
    params: { versionId: fixtureEnv.versionId },
    body: { providerRef: PROVIDER_REF, engineConfig: failConfig, idempotencyKey: 'idem-build-fail-1' },
    headers: {},
    query: {},
    auth: {},
    id: 'p13-fail-1',
  };
  const result = await createKnowledgeIndexBuild(pool, fakeReq, { adapter: failingAdapter, providerRef: PROVIDER_REF });
  assert.equal(result.build.status, 'FAILED');
  assert.ok(result.build.statusReason);
  assert.ok(result.build.statusReason.length <= 500);
  assert.equal(result.build.terminal, true);
  assert.equal(result.build.adapterMode, 'mock');
  assert.equal(result.build.buildEvidence.errorCode, 'RAGFLOW_INDEX_BUILD_FAILED');
  const failedRow = (await client.query('SELECT * FROM knowledge_index_build WHERE index_build_id=$1', [result.build.indexBuildId])).rows[0];
  assert.equal(failedRow.status, 'FAILED');

  // 失败行不占用 spec 唯一约束：同 spec 用新 idempotency key 重试 → 新 build。
  const retried = await postBuild(fixtureEnv.versionId, {
    providerRef: PROVIDER_REF,
    engineConfig: failConfig,
  }, 'idem-build-fail-retry');
  assert.equal(retried.status, 201, JSON.stringify(retried.body));
  assert.equal(retried.body.status, 'BUILT');
  assert.notEqual(retried.body.indexBuildId, result.build.indexBuildId);
});

test('生命周期事件与审计：事件齐全、审计动作 ast.knowledge.index.* 落 asset_audit_event', async () => {
  const events = (await client.query(
    'SELECT * FROM knowledge_index_build_event WHERE index_build_id=$1 ORDER BY occurred_at, event_id',
    [build1.indexBuildId],
  )).rows;
  const statuses = events.map((event) => event.to_status);
  assert.deepEqual(new Set(statuses), new Set(['PENDING', 'BUILDING', 'BUILT', 'VERIFYING', 'VERIFIED', 'PUBLISHED', 'DEPRECATED']));
  assert.equal(statuses.filter((status) => status === 'VERIFIED').length, 1, 'idempotent verify must not duplicate events');
  assert.equal(new Set(events.map((event) => event.idempotency_key)).size, events.length, 'event idempotency keys must be unique');
  assert.equal(events[0].from_status, null);
  assert.equal(events[0].to_status, 'PENDING');

  for (const action of [
    KNOWLEDGE_INDEX_BUILD_ACTIONS.build,
    KNOWLEDGE_INDEX_BUILD_ACTIONS.verify,
    KNOWLEDGE_INDEX_BUILD_ACTIONS.publish,
    KNOWLEDGE_INDEX_BUILD_ACTIONS.deprecate,
  ]) {
    const audit = (await client.query(
      "SELECT * FROM asset_audit_event WHERE action=$1 AND resource_type='knowledge_index_build' ORDER BY occurred_at DESC LIMIT 1",
      [action],
    )).rows[0];
    assert.ok(audit, `audit action ${action} must be written`);
    assert.equal(audit.outcome, 'SUCCEEDED');
  }

  const buildRow = (await client.query('SELECT revision, published_at, deprecated_at, deprecated_by, deprecate_reason FROM knowledge_index_build WHERE index_build_id=$1', [build1.indexBuildId])).rows[0];
  assert.equal(buildRow.revision, 7, 'PENDING→BUILDING→BUILT→VERIFYING→VERIFIED→PUBLISHED→DEPRECATED = 7 revisions');
  assert.ok(buildRow.published_at && buildRow.deprecated_at);
  assert.equal(buildRow.deprecated_by, 'dev');
});
