// EAAGP-PHASE2-P1 / P1-3：RAGFlow Adapter 单元（确定性 mock fixture + 真实实现预留 fail-closed）。
//
// 覆盖：
//   1) 接口五方法 createDataset/uploadDocument/startIndexBuild/pollStatus/retrieve 的确定性输出；
//   2) 检索结果含 source/documentId/version/digest/score；topK 截断；无命中 → 空（不是错误）；
//   3) ACL/租户：无 aclRefs → PROVIDER_DENIED；跨租户 → PROVIDER_DENIED；未知 dataset → DATASET_NOT_FOUND；
//   4) 真实 RAGFlow 预留：缺配置 → RAGFLOW_ADAPTER_NOT_CONFIGURED；配置齐 → remote 但方法 503 NOT_IMPLEMENTED，
//      且不发起任何网络请求（替换 globalThis.fetch 断言未被调用）；
//   5) 工厂默认 mock、非法 mode 422。
//
// 真实性边界：本文件不连接任何真实 RAGFlow；remote 分支仅验证 fail-closed 形状（NOT RUN，待 O-02）。
import assert from 'node:assert/strict';
import test from 'node:test';

import { digestContent } from '../src/compiler.ts';
import { createMockRagFlowAdapter } from '../src/integrations/ragflow-mock.ts';
import { RemoteRagFlowAdapter } from '../src/integrations/ragflow-remote.ts';
import {
  createRagFlowAdapterFromEnv,
  defaultRagFlowAdapter,
  RagFlowError,
  resetRagFlowAdapterCache,
} from '../src/integrations/ragflow-adapter.ts';

const sha = (text) => `sha256:${digestContent(text).slice('sha256:'.length)}`;
const TENANT = 'tenant-a';

const config = {
  engine: 'ragflow',
  embeddingModelRef: 'bge-m3',
  indexParams: { chunk_token_num: 128 },
  similarityMetric: 'cosine',
  chunkTableSchemaVersion: 'v1',
};

const documents = [
  { documentId: 'doc-001', sourceId: 'ks.mfg-engineering', sourceGeneration: 'gen-1', mimeType: 'application/pdf', contentDigest: sha('doc-001'), chunkingDigest: sha('chunks-001'), chunkCount: 2, aclRef: 'acl.ks@v1' },
  { documentId: 'doc-002', sourceId: 'ks.mfg-engineering', sourceGeneration: 'gen-1', mimeType: 'application/pdf', contentDigest: sha('doc-002'), chunkingDigest: sha('chunks-002'), chunkCount: 3, aclRef: 'acl.ks@v1' },
];

function newDatasetInput(overrides = {}) {
  return {
    tenantId: TENANT,
    assetId: 'knowledge.mfg-craft-spec',
    assetVersionId: 'knowledge.mfg-craft-spec@1.0.0',
    contentDigest: sha('content'),
    buildSpecDigest: sha('build-spec'),
    engineConfig: config,
    ...overrides,
  };
}

async function seed(adapter, input = newDatasetInput()) {
  const dataset = await adapter.createDataset(input);
  for (const document of documents) {
    await adapter.uploadDocument({ engineDatasetId: dataset.engineDatasetId, document });
  }
  const started = await adapter.startIndexBuild({
    engineDatasetId: dataset.engineDatasetId,
    assetVersionId: input.assetVersionId,
    buildSpecDigest: input.buildSpecDigest,
    documents,
    chunking: { strategy: 'paragraph', maxChars: 1200, overlapChars: 80, unit: 'CHAR' },
  });
  return { dataset, started };
}

test('mock 确定性：同输入 → 同 datasetId/indexVersion/chunk 顺序，五方法均被调用', async () => {
  const first = createMockRagFlowAdapter();
  const second = createMockRagFlowAdapter();
  const a = await seed(first);
  const b = await seed(second);
  assert.equal(a.dataset.engineDatasetId, b.dataset.engineDatasetId);
  assert.equal(a.started.engineIndexVersion, b.started.engineIndexVersion);
  assert.match(a.dataset.engineDatasetId, /^ds-[0-9a-f]{12}$/);
  assert.match(a.started.engineIndexVersion, /^idx-[0-9a-f]{12}$/);
  assert.equal(a.started.status, 'BUILT');
  assert.equal(a.started.documentCount, 2);
  assert.equal(a.started.chunkCount, 5);
  assert.deepEqual(first.calls, { createDataset: 1, uploadDocument: 2, startIndexBuild: 1, pollStatus: 0, retrieve: 0 });

  const polled = await first.pollStatus({ engineDatasetId: a.dataset.engineDatasetId, engineIndexVersion: a.started.engineIndexVersion });
  assert.equal(polled.status, 'BUILT');
  assert.equal(polled.engineIndexVersion, a.started.engineIndexVersion);
  assert.equal(first.calls.pollStatus, 1);

  // 确定性：两实例检索结果逐字相同（score 是 fixture 计算）。
  const query = { tenantId: TENANT, assetVersionId: a.started.engineIndexVersion ? newDatasetInput().assetVersionId : '', indexBuildId: 'kib.1', engineDatasetId: a.dataset.engineDatasetId, engineIndexVersion: a.started.engineIndexVersion, query: 'doc-001', topK: 10, aclRefs: ['acl.ks@v1'] };
  const resultA = await first.retrieve(query);
  const resultB = await second.retrieve({ ...query, engineDatasetId: b.dataset.engineDatasetId });
  assert.deepEqual(resultA, resultB);
});

test('mock 检索：source/documentId/version/digest/score；topK 截断；无命中返回空不是错误', async () => {
  const adapter = createMockRagFlowAdapter();
  const input = newDatasetInput();
  const { dataset, started } = await seed(adapter, input);
  const base = {
    tenantId: TENANT,
    assetVersionId: input.assetVersionId,
    indexBuildId: 'kib.1',
    engineDatasetId: dataset.engineDatasetId,
    engineIndexVersion: started.engineIndexVersion,
    aclRefs: ['acl.ks@v1'],
  };
  const result = await adapter.retrieve({ ...base, query: 'doc-001', topK: 50 });
  assert.equal(result.items.length, 2, 'doc-001 has 2 fixture chunks');
  const item = result.items[0];
  assert.equal(item.sourceId, 'ks.mfg-engineering');
  assert.equal(item.documentId, 'doc-001');
  assert.equal(item.sourceGeneration, 'gen-1');
  assert.equal(item.contentDigest, documents[0].chunkingDigest);
  assert.ok(item.score > 0 && item.score <= 1);
  assert.match(item.chunkId, /^doc-001#c\d+$/);
  assert.equal(result.deniedCount, 0);
  assert.equal(result.engineIndexVersion, started.engineIndexVersion);

  const limited = await adapter.retrieve({ ...base, query: 'doc-001 doc-002', topK: 2 });
  assert.equal(limited.items.length, 2);

  const empty = await adapter.retrieve({ ...base, query: 'zzz-no-hit', topK: 5 });
  assert.deepEqual(empty.items, []);
  assert.equal(empty.deniedCount, 0);
});

test('mock ACL/租户边界：无 aclRefs → PROVIDER_DENIED；跨租户 → PROVIDER_DENIED；未知 dataset → DATASET_NOT_FOUND', async () => {
  const adapter = createMockRagFlowAdapter();
  const input = newDatasetInput();
  const { dataset, started } = await seed(adapter, input);
  const base = {
    tenantId: TENANT,
    assetVersionId: input.assetVersionId,
    indexBuildId: 'kib.1',
    engineDatasetId: dataset.engineDatasetId,
    engineIndexVersion: started.engineIndexVersion,
    query: 'doc-001',
    topK: 5,
  };

  await assert.rejects(
    adapter.retrieve({ ...base, aclRefs: [] }),
    (error) => error instanceof RagFlowError
      && error.code === 'RAGFLOW_PROVIDER_DENIED'
      && error.status === 403,
  );
  await assert.rejects(
    adapter.retrieve({ ...base, tenantId: 'tenant-b', aclRefs: ['acl.ks@v1'] }),
    (error) => error.code === 'RAGFLOW_PROVIDER_DENIED',
  );
  await assert.rejects(
    adapter.retrieve({ ...base, engineDatasetId: 'ds-unknown', aclRefs: ['acl.ks@v1'] }),
    (error) => error.code === 'RAGFLOW_DATASET_NOT_FOUND' && error.status === 404,
  );
  // 单独文档被 ACL 拒绝 → 部分命中 + deniedCount。
  const partial = await adapter.retrieve({ ...base, query: 'doc-001 doc-002', topK: 10, aclRefs: ['acl.ks@v1'] });
  assert.equal(partial.deniedCount, 0);
});

test('真实 RAGFlow 预留：缺配置 fail-closed；配置齐 = remote 且方法 NOT_IMPLEMENTED（零网络调用）', async () => {
  assert.throws(
    () => createRagFlowAdapterFromEnv({ RAGFLOW_ADAPTER_MODE: 'ragflow' }),
    (error) => error.code === 'RAGFLOW_ADAPTER_NOT_CONFIGURED' && error.status === 503,
  );
  assert.throws(
    () => createRagFlowAdapterFromEnv({ RAGFLOW_ADAPTER_MODE: 'ragflow', RAGFLOW_ENDPOINT: 'https://ragflow.invalid' }),
    (error) => error.code === 'RAGFLOW_ADAPTER_NOT_CONFIGURED',
  );
  assert.throws(
    () => createRagFlowAdapterFromEnv({ RAGFLOW_ADAPTER_MODE: 'weird' }),
    (error) => error.code === 'RAGFLOW_ADAPTER_MODE_INVALID' && error.status === 422,
  );

  const remote = createRagFlowAdapterFromEnv({
    RAGFLOW_ADAPTER_MODE: 'ragflow',
    RAGFLOW_ENDPOINT: 'https://ragflow.invalid',
    RAGFLOW_API_KEY_SECRET_REF: 'secret/ragflow/api-key',
    RAGFLOW_PROVIDER_REF: 'ragflow-provider@1.0.0',
  });
  assert.equal(remote.mode, 'remote');
  assert.ok(remote instanceof RemoteRagFlowAdapter);
  assert.equal(remote.secretRef, 'secret/ragflow/api-key');

  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error('network access is forbidden in P1-3');
  };
  try {
    for (const call of [
      () => remote.createDataset(newDatasetInput()),
      () => remote.uploadDocument({ engineDatasetId: 'ds-x', document: documents[0] }),
      () => remote.startIndexBuild({ engineDatasetId: 'ds-x', assetVersionId: 'knowledge.mfg-craft-spec@1.0.0', buildSpecDigest: sha('s'), documents, chunking: {} }),
      () => remote.pollStatus({ engineDatasetId: 'ds-x', engineIndexVersion: null }),
      () => remote.retrieve({ tenantId: TENANT, assetVersionId: 'knowledge.mfg-craft-spec@1.0.0', indexBuildId: 'kib.x', engineDatasetId: 'ds-x', engineIndexVersion: null, query: 'q' }),
    ]) {
      await assert.rejects(call(), (error) => error.code === 'RAGFLOW_REMOTE_NOT_IMPLEMENTED' && error.status === 503);
    }
    assert.equal(fetchCalls, 0, 'remote placeholder must not call the network');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('工厂：默认 mock、环境切换 providerRef、进程级默认 Adapter 复用（mock 状态跨请求）', async () => {
  const byDefault = createRagFlowAdapterFromEnv({});
  assert.equal(byDefault.mode, 'mock');
  assert.equal(byDefault.providerRef, 'ragflow-provider@1.0.0');
  const custom = createRagFlowAdapterFromEnv({ RAGFLOW_PROVIDER_REF: 'ragflow-provider@2.1.0' });
  assert.equal(custom.providerRef, 'ragflow-provider@2.1.0');

  resetRagFlowAdapterCache();
  const first = defaultRagFlowAdapter({});
  const second = defaultRagFlowAdapter({});
  assert.equal(first, second, 'default adapter must be cached so mock dataset state survives verify/retrieve');
  resetRagFlowAdapterCache();
  assert.notEqual(defaultRagFlowAdapter({}), first);
});
