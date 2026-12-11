// EAAGP-PHASE2-P1 / P1-13：RAGFlow remote adapter 契约测试（fake HTTP server，**不连接真实 RAGFlow**）。
//
// P1-17 增补：`createDataset` body 与运行版 RAGFlow v1.0 **精确对齐**
//   （`{name, parse_type:1, parser_id, permission:'me'}`；`description`/`chunk_method` 被引擎拒绝，
//   缺 `parser_id` 被拒绝），`RAGFLOW_PARSER_ID`（默认 `naive`）配置与构造期校验，
//   `run="SUCCESS"` 成功别名，以及真实 doc/chunk 响应附加字段的容错。
//
// 覆盖：
//   1) 五方法 success 映射：createDataset / uploadDocument / startIndexBuild / pollStatus / retrieve；
//   2) RAGFlow v1.0 请求细节：Bearer API Key、multipart 文件名编码、`/datasets/:id/chunks` 解析、
//      `/retrieval` 检索 body、文档解析状态（UNSTART/RUNNING/DONE/FAIL）；
//   3) 失败映射：401/403/429/500/超时（connect/整体）/非法 JSON/业务错误码；错误与 details 永不回显 API Key；
//   4) 配置：RAGFLOW_MODE / RAGFLOW_BASE_URL / RAGFLOW_API_KEY_SECRET（file: JSON {apiKey,baseUrl}、env:、直给）；
//      旧名（RAGFLOW_ADAPTER_MODE / RAGFLOW_ENDPOINT / RAGFLOW_API_KEY_SECRET_REF）兼容；缺配置 fail-closed；
//   5) mock 模式不变（默认 mock、确定性、零 HTTP）。
//
// 真实性边界：本文件只验证 adapter ↔ HTTP 契约；真实 RAGFlow 读联调由 Manager 部署后执行，
// 真实写（createDataset/upload/parse）**NOT RUN**，不得把 fake server 结果写成真实引擎验收。

import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { digestContent } from '../src/compiler.ts';
import {
  createMockRagFlowAdapter,
  createRagFlowAdapterFromEnv,
  DEFAULT_RAGFLOW_BASE_URL,
  decodeRagFlowDocumentName,
  defaultRagFlowAdapter,
  encodeRagFlowDocumentName,
  RagFlowError,
  ragFlowDatasetName,
  RemoteRagFlowAdapter,
  resetRagFlowAdapterCache,
  sha256TextDigest,
} from '../src/integrations/ragflow-adapter.ts';

const API_KEY = 'test-ragflow-key-0123456789abcdef';
const TENANT = 'tenant-a';
const sha = (value) => digestContent(value);

const engineConfig = {
  engine: 'ragflow',
  embeddingModelRef: 'bge-m3',
  indexParams: { chunk_token_num: 128 },
  similarityMetric: 'cosine',
  chunkTableSchemaVersion: 'v1',
};

function datasetInput(overrides = {}) {
  return {
    tenantId: TENANT,
    assetId: 'knowledge.mfg-craft-spec',
    assetVersionId: 'knowledge.mfg-craft-spec@1.0.0',
    contentDigest: sha('content'),
    buildSpecDigest: sha('build-spec'),
    engineConfig,
    ...overrides,
  };
}

function documentInput(overrides = {}) {
  return {
    documentId: 'doc-001',
    sourceId: 'ks.mfg-engineering',
    sourceGeneration: 'gen-1',
    mimeType: 'text/plain',
    contentDigest: sha('doc-001'),
    chunkingDigest: sha('chunks-001'),
    chunkCount: 2,
    aclRef: 'acl.ks@v1',
    ...overrides,
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ==================== fake RAGFlow HTTP server ====================

function parseMultipart(buffer, contentType) {
  const header = String(contentType ?? '');
  const boundaryMatch = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(header);
  const boundary = String(boundaryMatch?.[1] ?? boundaryMatch?.[2] ?? '').trim();
  const raw = buffer.toString('utf8');
  const filename = /filename="([^"]*)"/i.exec(raw)?.[1] ?? null;
  if (!boundary || !filename) return { filename, content: '' };
  const headersEnd = raw.indexOf('\r\n\r\n', raw.indexOf(`filename="${filename}"`));
  if (headersEnd < 0) return { filename, content: '' };
  const start = headersEnd + 4;
  const end = raw.indexOf(`\r\n--${boundary}`, start);
  return { filename, content: raw.slice(start, end < 0 ? raw.length : end) };
}

function applyParse(document, behavior, keyLeakInMessage) {
  if (behavior === 'running') {
    document.run = 'RUNNING';
    document.chunk_count = 0;
    document.chunks = [];
    document.progress_msg = '';
    return;
  }
  if (behavior === 'fail') {
    document.run = 'FAIL';
    document.chunk_count = 0;
    document.chunks = [];
    document.progress_msg = `parse failed${keyLeakInMessage ? ` ${API_KEY}` : ''}`;
    return;
  }
  const pieces = String(document.uploadedContent ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  document.run = 'DONE';
  document.chunks = pieces.map((content, index) => ({
    id: `${document.id}-c${index}`,
    content,
    similarity: Number((0.95 - index * 0.05).toFixed(4)),
  }));
  document.chunk_count = document.chunks.length;
  document.progress_msg = '';
}

function stripDocument(document) {
  // 真实运行版 `GET .../documents` 的 doc 对象包含这些附加字段（Manager 真机样例）；
  // adapter 只依赖 id/name/run/chunk_count/progress_msg，其余字段必须被安全忽略。
  return {
    id: document.id,
    name: document.name,
    run: document.run,
    chunk_count: document.chunk_count,
    progress_msg: document.progress_msg,
    size: document.size ?? 1024,
    type: 'pdf',
    progress: document.run === 'DONE' ? 1 : 0,
    process_begin_at: '2026-11-26T12:00:00',
    parser_config: { chunk_token_num: 512, delimiter: '\n' },
  };
}

async function startFakeRagflow(options = {}) {
  const settings = {
    mode: 'ok', // ok | auth401 | deny403 | rate429 | error500 | invalidJson | business102
    parseBehavior: 'done', // done | running | fail
    delayMs: 0,
    keyLeakInMessage: false,
    ...options,
  };
  const state = {
    settings,
    datasets: [],
    docs: new Map(),
    requests: [],
    nextId: 1,
  };

  const json = (res, status, payload, headers = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(JSON.stringify(payload));
  };

  const handle = async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    state.requests.push({
      method: req.method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      body,
      contentType: String(req.headers['content-type'] ?? ''),
      authorization: String(req.headers.authorization ?? ''),
    });
    if (settings.delayMs) await sleep(settings.delayMs);

    if (settings.mode === 'rate429') {
      return json(res, 429, { code: 429, message: 'rate limited' }, { 'retry-after': '2' });
    }
    if (settings.mode === 'error500') {
      res.writeHead(500, { 'content-type': 'text/plain' });
      return res.end('upstream boom');
    }
    if (settings.mode === 'invalidJson') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end('this-is-not-json');
    }
    if (settings.mode === 'business102') {
      return json(res, 200, {
        code: 102,
        message: settings.keyLeakInMessage ? `bad request ${API_KEY}` : 'bad request',
      });
    }
    if (settings.mode === 'deny403') {
      return json(res, 403, { code: 403, message: 'forbidden' });
    }
    if (settings.mode === 'auth401' || String(req.headers.authorization ?? '') !== `Bearer ${API_KEY}`) {
      return json(res, 401, {
        code: 401,
        message: settings.keyLeakInMessage ? `unauthorized ${API_KEY}` : 'unauthorized',
      });
    }

    if (req.method === 'GET' && url.pathname === '/api/v1/datasets') {
      const name = url.searchParams.get('name');
      return json(res, 200, {
        code: 0,
        data: state.datasets.filter((dataset) => !name || dataset.name === name),
      });
    }
    if (req.method === 'POST' && url.pathname === '/api/v1/datasets') {
      const payload = JSON.parse(body.toString('utf8') || '{}');
      // 运行版 RAGFlow v1.0 的 dataset 创建校验（Manager 真机实测）：
      //   未知字段 → code 101 `extra inputs are not permitted: <field>`；
      //   parse_type=1（BuiltIn）缺 parser_id → code 102 `parser_id is required ...`。
      // fake 对齐这两条，防止 adapter 再回退到 description/chunk_method。
      const ALLOWED = new Set(['name', 'parse_type', 'parser_id', 'permission']);
      const extra = Object.keys(payload).filter((key) => !ALLOWED.has(key));
      if (extra.length) {
        return json(res, 200, { code: 101, message: `extra inputs are not permitted: ${extra.join(', ')}` });
      }
      if (payload.parse_type === 1 && !payload.parser_id) {
        return json(res, 200, { code: 102, message: 'parser_id is required when parse_type is BuiltIn' });
      }
      const dataset = {
        id: `ds-${state.nextId++}`,
        name: payload.name,
        parse_type: payload.parse_type,
        parser_id: payload.parser_id,
        permission: payload.permission,
        document_count: 0,
        chunk_count: 0,
        chunk_method: payload.parser_id,
        create_time: 1764144000000,
      };
      state.datasets.push(dataset);
      state.docs.set(dataset.id, []);
      return json(res, 200, { code: 0, data: dataset });
    }

    const documentsMatch = /^\/api\/v1\/datasets\/([^/]+)\/documents$/.exec(url.pathname);
    if (documentsMatch) {
      const datasetId = decodeURIComponent(documentsMatch[1]);
      const documents = state.docs.get(datasetId);
      if (!documents) return json(res, 404, { code: 404, message: 'dataset not found' });
      if (req.method === 'GET') {
        const name = url.searchParams.get('name');
        const filtered = documents.filter((document) => !name || document.name === name);
        return json(res, 200, { code: 0, data: { docs: filtered.map(stripDocument), total: filtered.length } });
      }
      if (req.method === 'POST') {
        const parsed = parseMultipart(body, req.headers['content-type']);
        const document = {
          id: `doc_${state.nextId++}`,
          name: parsed.filename,
          run: 'UNSTART',
          chunk_count: 0,
          progress_msg: '',
          chunks: [],
          uploadedContent: parsed.content,
        };
        documents.push(document);
        return json(res, 200, { code: 0, data: [stripDocument(document)] });
      }
    }

    const parseMatch = /^\/api\/v1\/datasets\/([^/]+)\/chunks$/.exec(url.pathname);
    if (req.method === 'POST' && parseMatch) {
      const datasetId = decodeURIComponent(parseMatch[1]);
      const documents = state.docs.get(datasetId);
      if (!documents) return json(res, 404, { code: 404, message: 'dataset not found' });
      const payload = JSON.parse(body.toString('utf8') || '{}');
      const ids = Array.isArray(payload.document_ids) ? payload.document_ids : [];
      for (const document of documents) {
        if (!ids.includes(document.id)) continue;
        applyParse(document, settings.parseBehavior, settings.keyLeakInMessage);
      }
      return json(res, 200, { code: 0 });
    }

    if (req.method === 'POST' && url.pathname === '/api/v1/retrieval') {
      const payload = JSON.parse(body.toString('utf8') || '{}');
      const datasetIds = Array.isArray(payload.dataset_ids) ? payload.dataset_ids : [];
      const documentIds = Array.isArray(payload.document_ids) && payload.document_ids.length
        ? new Set(payload.document_ids)
        : null;
      const resultChunks = [];
      for (const datasetId of datasetIds) {
        for (const document of state.docs.get(datasetId) ?? []) {
          if (documentIds && !documentIds.has(document.id)) continue;
          if (document.run !== 'DONE') continue;
          for (const chunk of document.chunks) {
            resultChunks.push({
              id: chunk.id,
              content: chunk.content,
              document_id: document.id,
              document_keyword: document.name,
              similarity: chunk.similarity,
              // 真实运行版 retrieval chunk 的附加字段（Manager 真机样例）：adapter 必须忽略。
              docnm_kwd: document.name,
              dataset_id: datasetId,
              content_ltks: chunk.content.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' '),
              term_similarity: chunk.similarity,
              vector_similarity: chunk.similarity,
              positions: [],
              highlight: chunk.content,
            });
          }
        }
      }
      return json(res, 200, { code: 0, data: { chunks: resultChunks, doc_aggs: [], total: resultChunks.length } });
    }

    return json(res, 404, { code: 404, message: `no route for ${req.method} ${url.pathname}` });
  };

  const server = http.createServer((req, res) => {
    handle(req, res).catch((error) => {
      res.writeHead(500, { 'content-type': 'text/plain' });
      res.end(String(error?.stack ?? error));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    state,
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve) => {
      server.closeAllConnections?.();
      server.close(resolve);
    }),
    completeParse(datasetId) {
      for (const document of state.docs.get(datasetId) ?? []) applyParse(document, 'done', false);
    },
    setMode(mode) {
      settings.mode = mode;
    },
  };
}

function adapterFor(fake, overrides = {}) {
  return new RemoteRagFlowAdapter({
    baseUrl: fake.baseUrl,
    apiKeySecret: API_KEY,
    timeoutMs: 2000,
    connectTimeoutMs: 2000,
    indexPollTimeoutMs: 100,
    indexPollIntervalMs: 5,
    ...overrides,
  });
}

function assertNoSecretLeak(error) {
  const serialized = `${error?.message ?? ''} ${JSON.stringify(error?.details ?? {})}`;
  assert.ok(!serialized.includes(API_KEY), 'API key must never appear in errors/details');
  assert.ok(!serialized.includes('Bearer'), 'authorization header must never appear in errors/details');
}

// ==================== 1. createDataset ====================

test('P1-13 createDataset：幂等按名查询、确定性可追溯命名、Bearer 认证、不泄漏密钥', async (t) => {
  const fake = await startFakeRagflow();
  t.after(() => fake.close());
  const adapter = adapterFor(fake);
  const input = datasetInput();

  const first = await adapter.createDataset(input);
  assert.match(first.engineDatasetId, /^ds-\d+$/);
  assert.equal(first.engineIndexVersion, null);

  const gets = fake.state.requests.filter((request) => request.method === 'GET' && request.path === '/api/v1/datasets');
  assert.equal(gets.length, 1);
  assert.equal(gets[0].query.name, ragFlowDatasetName(input));
  assert.equal(gets[0].authorization, `Bearer ${API_KEY}`);

  const posts = fake.state.requests.filter((request) => request.method === 'POST' && request.path === '/api/v1/datasets');
  assert.equal(posts.length, 1);
  const body = JSON.parse(posts[0].body.toString('utf8'));
  // P1-17：运行版 RAGFlow v1.0 createDataset body 精确匹配（多/少字段都会被引擎拒绝）。
  assert.deepEqual(body, {
    name: ragFlowDatasetName(input),
    parse_type: 1,
    parser_id: 'naive',
    permission: 'me',
  });
  assert.ok(!('description' in body), 'running build rejects description (code 101)');
  assert.ok(!('chunk_method' in body), 'running build rejects chunk_method (code 101)');
  assert.ok(!posts[0].body.toString('utf8').includes(API_KEY), 'request body must not contain the API key');

  const second = await adapter.createDataset(input);
  assert.equal(second.engineDatasetId, first.engineDatasetId);
  assert.equal(
    fake.state.requests.filter((request) => request.method === 'POST' && request.path === '/api/v1/datasets').length,
    1,
    'same spec must not create a duplicate dataset',
  );
  assert.match(ragFlowDatasetName(input), /^eaagp-tenant-a-knowledge-mfg-craft-spec-[a-z0-9-]+-[0-9a-f]{8}$/);
  assert.ok(ragFlowDatasetName(input).length <= 128);
});

test('P1-17 fake 对齐运行版：dataset 创建拒绝 description/chunk_method（101）与缺失 parser_id（102）', async (t) => {
  const fake = await startFakeRagflow();
  t.after(() => fake.close());
  const post = (body) => fetch(`${fake.baseUrl}/api/v1/datasets`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${API_KEY}` },
    body: JSON.stringify(body),
  }).then((response) => response.json());

  for (const legacy of [{ description: 'EAAGP knowledge dataset' }, { chunk_method: 'naive' }]) {
    const rejected = await post({ name: 'eaagp-legacy-probe', parse_type: 1, parser_id: 'naive', permission: 'me', ...legacy });
    assert.equal(rejected.code, 101);
    assert.match(String(rejected.message), /extra inputs are not permitted/);
    assert.ok(String(rejected.message).includes(Object.keys(legacy)[0]));
  }
  const missingParser = await post({ name: 'eaagp-missing-parser', parse_type: 1, permission: 'me' });
  assert.equal(missingParser.code, 102);
  assert.match(String(missingParser.message), /parser_id is required/);
  assert.equal(fake.state.datasets.length, 0, 'rejected requests must not create datasets');
});

test('P1-17 RAGFLOW_PARSER_ID：默认 naive、可覆盖、非法值构造期 fail-closed', async (t) => {
  const fake = await startFakeRagflow();
  t.after(() => fake.close());

  const defaulted = createRagFlowAdapterFromEnv({
    RAGFLOW_MODE: 'remote',
    RAGFLOW_BASE_URL: fake.baseUrl,
    RAGFLOW_API_KEY_SECRET: 'env:TEST_RAGFLOW_API_KEY',
    TEST_RAGFLOW_API_KEY: API_KEY,
  });
  assert.equal(defaulted.parserId, 'naive');

  const custom = createRagFlowAdapterFromEnv({
    RAGFLOW_MODE: 'remote',
    RAGFLOW_BASE_URL: fake.baseUrl,
    RAGFLOW_API_KEY_SECRET: 'env:TEST_RAGFLOW_API_KEY',
    TEST_RAGFLOW_API_KEY: API_KEY,
    RAGFLOW_PARSER_ID: 'qa',
  });
  assert.equal(custom.parserId, 'qa');
  await custom.createDataset(datasetInput({ assetVersionId: 'knowledge.mfg-craft-spec@1.0.1' }));
  const post = fake.state.requests.find((request) => request.method === 'POST' && request.path === '/api/v1/datasets');
  assert.equal(JSON.parse(post.body.toString('utf8')).parser_id, 'qa', 'RAGFLOW_PARSER_ID must reach the engine body');

  for (const bad of ['bad parser', 'a'.repeat(65), 'naive;drop']) {
    assert.throws(
      () => new RemoteRagFlowAdapter({ baseUrl: fake.baseUrl, apiKeySecret: API_KEY, parserId: bad }),
      (error) => error.code === 'RAGFLOW_ADAPTER_NOT_CONFIGURED' && error.status === 503,
      `invalid parser id ${JSON.stringify(bad)} must be rejected at construction`,
    );
  }
  assert.throws(
    () => createRagFlowAdapterFromEnv({
      RAGFLOW_MODE: 'remote',
      RAGFLOW_API_KEY_SECRET: 'env:TEST_RAGFLOW_API_KEY',
      TEST_RAGFLOW_API_KEY: API_KEY,
      RAGFLOW_PARSER_ID: 'bad parser',
    }),
    (error) => error.code === 'RAGFLOW_ADAPTER_NOT_CONFIGURED',
  );
});

// ==================== 2. uploadDocument ====================

test('P1-13 uploadDocument：multipart 文件名编码元数据、content 上传、按名幂等', async (t) => {
  const fake = await startFakeRagflow();
  t.after(() => fake.close());
  const adapter = adapterFor(fake);
  const dataset = await adapter.createDataset(datasetInput());
  const document = documentInput({ content: 'alpha line\nbeta line' });

  const uploaded = await adapter.uploadDocument({ engineDatasetId: dataset.engineDatasetId, document });
  assert.equal(uploaded.documentId, document.documentId);
  assert.equal(uploaded.contentDigest, document.contentDigest);
  assert.equal(uploaded.chunkCount, document.chunkCount);

  const post = fake.state.requests.find((request) => request.method === 'POST' && /\/documents$/.test(request.path));
  assert.ok(post, 'upload must POST to /datasets/:id/documents');
  assert.match(post.contentType, /^multipart\/form-data; boundary=/);
  const parsed = parseMultipart(post.body, post.contentType);
  assert.equal(parsed.filename, encodeRagFlowDocumentName(document));
  assert.equal(parsed.content, document.content);
  assert.deepEqual(decodeRagFlowDocumentName(parsed.filename), {
    documentId: 'doc-001',
    sourceId: 'ks.mfg-engineering',
    sourceGeneration: 'gen-1',
    aclRef: 'acl.ks@v1',
  });
  assert.match(parsed.filename, /^eaagp\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.txt$/);

  // 同名重复上传 → 幂等返回，不再 POST。
  const again = await adapter.uploadDocument({ engineDatasetId: dataset.engineDatasetId, document });
  assert.equal(again.documentId, document.documentId);
  assert.equal(
    fake.state.requests.filter((request) => request.method === 'POST' && /\/documents$/.test(request.path)).length,
    1,
  );
});

test('P1-13 uploadDocument：缺正文 fail-closed（P1-3 manifest 只带 digest，绝不上传占位内容）', async (t) => {
  const fake = await startFakeRagflow();
  t.after(() => fake.close());
  const adapter = adapterFor(fake);
  const dataset = await adapter.createDataset(datasetInput());

  await assert.rejects(
    adapter.uploadDocument({ engineDatasetId: dataset.engineDatasetId, document: documentInput() }),
    (error) => error instanceof RagFlowError
      && error.code === 'RAGFLOW_DOCUMENT_CONTENT_MISSING'
      && error.status === 422,
  );
  assert.equal(
    fake.state.requests.filter((request) => request.method === 'POST' && /\/documents$/.test(request.path)).length,
    0,
    'missing content must not reach the engine',
  );
});

// ==================== 3. startIndexBuild / pollStatus ====================

test('P1-13 startIndexBuild + pollStatus：触发解析、BUILT 映射、idx-* 引擎版本、文档/chunk 计数', async (t) => {
  const fake = await startFakeRagflow();
  t.after(() => fake.close());
  const adapter = adapterFor(fake);
  const dataset = await adapter.createDataset(datasetInput());
  const first = documentInput({ content: 'alpha one\nalpha two' });
  const second = documentInput({
    documentId: 'doc-002',
    contentDigest: sha('doc-002'),
    chunkingDigest: sha('chunks-002'),
    content: 'beta one\nbeta two',
  });
  await adapter.uploadDocument({ engineDatasetId: dataset.engineDatasetId, document: first });
  await adapter.uploadDocument({ engineDatasetId: dataset.engineDatasetId, document: second });

  const started = await adapter.startIndexBuild({
    engineDatasetId: dataset.engineDatasetId,
    assetVersionId: 'knowledge.mfg-craft-spec@1.0.0',
    buildSpecDigest: sha('build-spec'),
    documents: [first, second],
    chunking: { strategy: 'paragraph', maxChars: 1200, overlapChars: 80, unit: 'CHAR' },
  });
  assert.equal(started.status, 'BUILT');
  assert.equal(started.documentCount, 2);
  assert.equal(started.chunkCount, 4);
  assert.match(started.engineIndexVersion, /^idx-[0-9a-f]{12}$/);
  assert.match(String(started.builtAt), /^\d{4}-\d{2}-\d{2}T/);

  const parse = fake.state.requests.find((request) => request.method === 'POST' && /\/chunks$/.test(request.path));
  assert.ok(parse, 'startIndexBuild must trigger POST /datasets/:id/chunks');
  const parseBody = JSON.parse(parse.body.toString('utf8'));
  assert.equal(parseBody.document_ids.length, 2);

  const polled = await adapter.pollStatus({
    engineDatasetId: dataset.engineDatasetId,
    engineIndexVersion: started.engineIndexVersion,
  });
  assert.equal(polled.status, 'BUILT');
  assert.equal(polled.reason, null);
  assert.equal(polled.engineIndexVersion, started.engineIndexVersion, 'engine index version must be deterministic');
});

test('P1-13 startIndexBuild：解析未完成时返回 BUILDING；完成后的 pollStatus 收敛到 BUILT', async (t) => {
  const fake = await startFakeRagflow({ parseBehavior: 'running' });
  t.after(() => fake.close());
  const adapter = adapterFor(fake);
  const dataset = await adapter.createDataset(datasetInput());
  const document = documentInput({ content: 'slow one\nslow two' });
  await adapter.uploadDocument({ engineDatasetId: dataset.engineDatasetId, document });

  const started = await adapter.startIndexBuild({
    engineDatasetId: dataset.engineDatasetId,
    assetVersionId: 'knowledge.mfg-craft-spec@1.0.0',
    buildSpecDigest: sha('build-spec'),
    documents: [document],
    chunking: {},
  });
  assert.equal(started.status, 'BUILDING');
  assert.match(started.engineIndexVersion, /^idx-[0-9a-f]{12}$/);
  assert.equal(started.builtAt, null);

  const building = await adapter.pollStatus({
    engineDatasetId: dataset.engineDatasetId,
    engineIndexVersion: started.engineIndexVersion,
  });
  assert.equal(building.status, 'BUILDING');

  fake.completeParse(dataset.engineDatasetId);
  const built = await adapter.pollStatus({
    engineDatasetId: dataset.engineDatasetId,
    engineIndexVersion: started.engineIndexVersion,
  });
  assert.equal(built.status, 'BUILT');
  assert.match(String(built.engineIndexVersion), /^idx-[0-9a-f]{12}$/);
});

test('P1-13 pollStatus：FAIL → FAILED，reason 脱敏（上游泄漏的 API Key 被替换）', async (t) => {
  const fake = await startFakeRagflow({ parseBehavior: 'fail', keyLeakInMessage: true });
  t.after(() => fake.close());
  const adapter = adapterFor(fake);
  const dataset = await adapter.createDataset(datasetInput());
  const document = documentInput({ content: 'will fail' });
  await adapter.uploadDocument({ engineDatasetId: dataset.engineDatasetId, document });
  await adapter.startIndexBuild({
    engineDatasetId: dataset.engineDatasetId,
    assetVersionId: 'knowledge.mfg-craft-spec@1.0.0',
    buildSpecDigest: sha('build-spec'),
    documents: [document],
    chunking: {},
  }).catch(() => null);

  // 直接构造 FAIL 文档（startIndexBuild 在失败时抛错；这里验证 pollStatus 的失败映射）。
  for (const record of fake.state.docs.get(dataset.engineDatasetId)) {
    record.run = 'FAIL';
    record.progress_msg = `parse failed ${API_KEY}`;
  }
  const polled = await adapter.pollStatus({
    engineDatasetId: dataset.engineDatasetId,
    engineIndexVersion: null,
  });
  assert.equal(polled.status, 'FAILED');
  assert.equal(polled.engineIndexVersion, null);
  assert.ok(String(polled.reason).includes('[REDACTED]'), 'upstream message must be redacted');
  assert.ok(!String(polled.reason).includes(API_KEY));
});

test('P1-17 pollStatus：运行版 run="SUCCESS" 视为 DONE（成功别名），未知值仍不当作完成', async (t) => {
  const fake = await startFakeRagflow();
  t.after(() => fake.close());
  const adapter = adapterFor(fake);
  const dataset = await adapter.createDataset(datasetInput());
  await adapter.uploadDocument({ engineDatasetId: dataset.engineDatasetId, document: documentInput({ content: 'alpha one' }) });

  const records = fake.state.docs.get(dataset.engineDatasetId);
  records[0].run = 'SUCCESS';
  records[0].chunk_count = 1;
  const success = await adapter.pollStatus({ engineDatasetId: dataset.engineDatasetId, engineIndexVersion: null });
  assert.equal(success.status, 'BUILT', 'run=SUCCESS must converge to BUILT');
  assert.match(String(success.engineIndexVersion), /^idx-[0-9a-f]{12}$/);

  records[0].run = 'PARSE_MYSTERY';
  const unknown = await adapter.pollStatus({ engineDatasetId: dataset.engineDatasetId, engineIndexVersion: null });
  assert.equal(unknown.status, 'BUILDING', 'unknown run values must never be treated as DONE');
});

test('P1-13 startIndexBuild：manifest 文档未上传 → INDEX_BUILD_FAILED 且不触发解析', async (t) => {
  const fake = await startFakeRagflow();
  t.after(() => fake.close());
  const adapter = adapterFor(fake);
  const dataset = await adapter.createDataset(datasetInput());

  await assert.rejects(
    adapter.startIndexBuild({
      engineDatasetId: dataset.engineDatasetId,
      assetVersionId: 'knowledge.mfg-craft-spec@1.0.0',
      buildSpecDigest: sha('build-spec'),
      documents: [documentInput({ content: 'never uploaded' })],
      chunking: {},
    }),
    (error) => error.code === 'RAGFLOW_INDEX_BUILD_FAILED' && error.status === 409,
  );
  assert.equal(
    fake.state.requests.filter((request) => request.method === 'POST' && /\/chunks$/.test(request.path)).length,
    0,
  );
});

// ==================== 4. retrieve ====================

async function seedTwoDocuments(adapter, fake) {
  const dataset = await adapter.createDataset(datasetInput());
  const first = documentInput({ content: 'alpha one\nalpha two' });
  const second = documentInput({
    documentId: 'doc-002',
    sourceId: 'ks.mfg-quality',
    sourceGeneration: 'gen-2',
    aclRef: 'acl.quality@v1',
    contentDigest: sha('doc-002'),
    chunkingDigest: sha('chunks-002'),
    content: 'beta one\nbeta two',
  });
  await adapter.uploadDocument({ engineDatasetId: dataset.engineDatasetId, document: first });
  await adapter.uploadDocument({ engineDatasetId: dataset.engineDatasetId, document: second });
  const started = await adapter.startIndexBuild({
    engineDatasetId: dataset.engineDatasetId,
    assetVersionId: 'knowledge.mfg-craft-spec@1.0.0',
    buildSpecDigest: sha('build-spec'),
    documents: [first, second],
    chunking: {},
  });
  return { dataset, first, second, started };
}

test('P1-13 retrieve：规范化 source/documentId/sourceGeneration/contentDigest(sha256(text))/score/content/version，ACL 过滤 + deniedCount', async (t) => {
  const fake = await startFakeRagflow();
  t.after(() => fake.close());
  const adapter = adapterFor(fake);
  const { dataset, started } = await seedTwoDocuments(adapter, fake);

  const result = await adapter.retrieve({
    tenantId: TENANT,
    assetVersionId: 'knowledge.mfg-craft-spec@1.0.0',
    indexBuildId: 'kib.1',
    engineDatasetId: dataset.engineDatasetId,
    engineIndexVersion: started.engineIndexVersion,
    query: 'alpha',
    topK: 5,
    aclRefs: ['acl.ks@v1'],
  });
  assert.equal(result.items.length, 2, 'only the authorized document has chunks');
  assert.equal(result.deniedCount, 2, 'deniedCount counts engine chunk_count of denied documents');
  assert.equal(result.engineIndexVersion, started.engineIndexVersion);

  const item = result.items[0];
  assert.equal(item.documentId, 'doc-001');
  assert.equal(item.sourceId, 'ks.mfg-engineering');
  assert.equal(item.sourceGeneration, 'gen-1');
  assert.equal(item.contentDigest, sha256TextDigest(item.text));
  assert.match(item.contentDigest, /^sha256:[0-9a-f]{64}$/);
  assert.ok(item.score > 0 && item.score <= 1);
  assert.ok(['alpha one', 'alpha two'].includes(item.text));
  assert.ok(result.items.every((entry) => entry.documentId === 'doc-001'));

  const retrieval = fake.state.requests.find((request) => request.method === 'POST' && request.path === '/api/v1/retrieval');
  const body = JSON.parse(retrieval.body.toString('utf8'));
  assert.equal(body.question, 'alpha');
  assert.deepEqual(body.dataset_ids, [dataset.engineDatasetId]);
  assert.equal(body.page, 1);
  assert.equal(body.page_size, 5);
  assert.equal(body.document_ids.length, 1, 'ACL-authorized document ids are passed server-side');
  assert.equal(body.similarity_threshold, 0.2);

  const limited = await adapter.retrieve({
    tenantId: TENANT,
    assetVersionId: 'knowledge.mfg-craft-spec@1.0.0',
    indexBuildId: 'kib.1',
    engineDatasetId: dataset.engineDatasetId,
    engineIndexVersion: started.engineIndexVersion,
    query: 'alpha',
    topK: 1,
    aclRefs: ['acl.ks@v1'],
  });
  assert.equal(limited.items.length, 1);

  const filtered = await adapter.retrieve({
    tenantId: TENANT,
    assetVersionId: 'knowledge.mfg-craft-spec@1.0.0',
    indexBuildId: 'kib.1',
    engineDatasetId: dataset.engineDatasetId,
    engineIndexVersion: started.engineIndexVersion,
    query: 'anything',
    topK: 5,
    aclRefs: ['acl.ks@v1'],
    filterDocumentIds: ['doc-001'],
  });
  assert.equal(filtered.deniedCount, 0, 'documents outside filterDocumentIds are not counted as denied');
  assert.ok(filtered.items.every((entry) => entry.documentId === 'doc-001'));
});

test('P1-13 retrieve：空 aclRefs / 全部 ACL 拒绝 → 403 PROVIDER_DENIED，且不发起检索请求', async (t) => {
  const fake = await startFakeRagflow();
  t.after(() => fake.close());
  const adapter = adapterFor(fake);
  const { dataset, started } = await seedTwoDocuments(adapter, fake);

  const base = {
    tenantId: TENANT,
    assetVersionId: 'knowledge.mfg-craft-spec@1.0.0',
    indexBuildId: 'kib.1',
    engineDatasetId: dataset.engineDatasetId,
    engineIndexVersion: started.engineIndexVersion,
    query: 'alpha',
    topK: 5,
  };
  await assert.rejects(
    adapter.retrieve({ ...base, aclRefs: [] }),
    (error) => error instanceof RagFlowError
      && error.code === 'RAGFLOW_PROVIDER_DENIED'
      && error.status === 403,
  );
  await assert.rejects(
    adapter.retrieve({ ...base, aclRefs: ['acl.other@v1'] }),
    (error) => error.code === 'RAGFLOW_PROVIDER_DENIED',
  );
  assert.equal(
    fake.state.requests.filter((request) => request.method === 'POST' && request.path === '/api/v1/retrieval').length,
    0,
    'all-denied ACL must not fetch chunks from the engine',
  );

  const filteredOut = await adapter.retrieve({ ...base, aclRefs: ['acl.ks@v1'], filterDocumentIds: ['doc-missing'] });
  assert.deepEqual(filteredOut.items, []);
  assert.equal(filteredOut.deniedCount, 0);
});

// ==================== 5. 错误映射 / 超时 / 非法 JSON / 密钥不泄漏 ====================

test('P1-13 错误映射：401/403/429/500/非法 JSON/业务错误码，错误与 details 不含 API Key', async (t) => {
  const cases = [
    ['auth401', 'RAGFLOW_AUTHENTICATION_FAILED', 503],
    ['deny403', 'RAGFLOW_PROVIDER_DENIED', 403],
    ['rate429', 'RAGFLOW_PROVIDER_RATE_LIMITED', 429],
    ['error500', 'RAGFLOW_PROVIDER_UNAVAILABLE', 503],
    ['invalidJson', 'RAGFLOW_RESPONSE_INVALID', 502],
    ['business102', 'RAGFLOW_ARGUMENT_INVALID', 422],
  ];
  for (const [mode, code, status] of cases) {
    const fake = await startFakeRagflow({ mode, keyLeakInMessage: true });
    t.after(() => fake.close());
    const adapter = adapterFor(fake);
    await assert.rejects(
      adapter.createDataset(datasetInput()),
      (error) => {
        assert.equal(error.code, code, `${mode} must map to ${code}`);
        assert.equal(error.status, status, `${mode} must map to HTTP ${status}`);
        assertNoSecretLeak(error);
        return true;
      },
    );
  }
});

test('P1-13 429：保留 Retry-After（毫秒），供调用方退避', async (t) => {
  const fake = await startFakeRagflow({ mode: 'rate429' });
  t.after(() => fake.close());
  const adapter = adapterFor(fake);
  await assert.rejects(
    adapter.retrieve({
      tenantId: TENANT,
      assetVersionId: 'v1',
      indexBuildId: 'kib.1',
      engineDatasetId: 'ds-1',
      engineIndexVersion: null,
      query: 'q',
      aclRefs: ['a'],
    }),
    (error) => error.code === 'RAGFLOW_PROVIDER_RATE_LIMITED'
      && error.details.retryAfterMs === 2000,
  );
});

test('P1-13 超时：整体超时与 connect 超时均映射 RAGFLOW_PROVIDER_TIMEOUT（504）', async (t) => {
  const slow = await startFakeRagflow({ delayMs: 300 });
  t.after(() => slow.close());
  const overall = adapterFor(slow, { timeoutMs: 60, connectTimeoutMs: 5000 });
  await assert.rejects(
    overall.createDataset(datasetInput()),
    (error) => error.code === 'RAGFLOW_PROVIDER_TIMEOUT'
      && error.status === 504
      && error.details.phase === 'request',
  );

  const connect = adapterFor(slow, { timeoutMs: 5000, connectTimeoutMs: 60 });
  await assert.rejects(
    connect.createDataset(datasetInput()),
    (error) => error.code === 'RAGFLOW_PROVIDER_TIMEOUT'
      && error.status === 504
      && error.details.phase === 'connect',
  );
});

test('P1-13 网络不可达：RAGFLOW_PROVIDER_UNAVAILABLE（503），不泄漏连接细节/密钥', async () => {
  const adapter = new RemoteRagFlowAdapter({
    baseUrl: 'http://127.0.0.1:1',
    apiKeySecret: API_KEY,
    timeoutMs: 500,
    connectTimeoutMs: 500,
  });
  await assert.rejects(
    adapter.createDataset(datasetInput()),
    (error) => {
      assert.equal(error.code, 'RAGFLOW_PROVIDER_UNAVAILABLE');
      assert.equal(error.status, 503);
      assertNoSecretLeak(error);
      return true;
    },
  );
});

// ==================== 6. 配置 / SecretRef ====================

test('P1-13 配置：RAGFLOW_MODE=remote + env: SecretRef；默认 base URL 常量；旧名兼容', async (t) => {
  const fake = await startFakeRagflow();
  t.after(() => fake.close());

  const adapter = createRagFlowAdapterFromEnv({
    RAGFLOW_MODE: 'remote',
    RAGFLOW_BASE_URL: fake.baseUrl,
    RAGFLOW_API_KEY_SECRET: 'env:TEST_RAGFLOW_API_KEY',
    TEST_RAGFLOW_API_KEY: API_KEY,
  });
  assert.ok(adapter instanceof RemoteRagFlowAdapter);
  assert.equal(adapter.mode, 'remote');
  assert.equal(adapter.baseUrl, fake.baseUrl);
  assert.equal(adapter.providerRef, 'ragflow-provider@1.0.0');
  const created = await adapter.createDataset(datasetInput());
  assert.match(created.engineDatasetId, /^ds-\d+$/);
  const post = fake.state.requests.find((request) => request.method === 'POST' && request.path === '/api/v1/datasets');
  assert.equal(post.authorization, `Bearer ${API_KEY}`);

  // 旧名兼容（P1-3 时代配置）。
  const legacy = createRagFlowAdapterFromEnv({
    RAGFLOW_ADAPTER_MODE: 'ragflow',
    RAGFLOW_ENDPOINT: fake.baseUrl,
    RAGFLOW_API_KEY_SECRET_REF: 'env:TEST_RAGFLOW_API_KEY',
    TEST_RAGFLOW_API_KEY: API_KEY,
  });
  assert.equal(legacy.mode, 'remote');
  assert.equal(legacy.baseUrl, fake.baseUrl);

  assert.equal(DEFAULT_RAGFLOW_BASE_URL, 'http://10.0.3.82:9380');
  // 未显式给 baseUrl 时使用生产默认值（不发起请求，仅校验配置解析）。
  const defaulted = new RemoteRagFlowAdapter({ apiKeySecret: API_KEY });
  assert.equal(defaulted.baseUrl, DEFAULT_RAGFLOW_BASE_URL);
  assert.ok(!JSON.stringify(defaulted).includes(API_KEY), 'API key must not be an enumerable property');
  assert.ok(!String(defaulted).includes(API_KEY));
});

test('P1-13 配置：file:/run/secrets/ragflow.json（{apiKey, baseUrl}）解析；缺 key/坏 JSON/凭证 URL fail-closed', async (t) => {
  const fake = await startFakeRagflow();
  t.after(() => fake.close());
  const dir = mkdtempSync(join(tmpdir(), 'eaagp-ragflow-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const goodFile = join(dir, 'ragflow.json');
  writeFileSync(goodFile, JSON.stringify({ baseUrl: fake.baseUrl, apiKey: API_KEY }), 'utf8');
  const adapter = createRagFlowAdapterFromEnv({
    RAGFLOW_MODE: 'remote',
    RAGFLOW_API_KEY_SECRET: `file:${goodFile}`,
  });
  assert.ok(adapter instanceof RemoteRagFlowAdapter);
  assert.equal(adapter.baseUrl, fake.baseUrl, 'baseUrl from ragflow.json is used when env is absent');
  const created = await adapter.createDataset(datasetInput());
  assert.match(created.engineDatasetId, /^ds-\d+$/);

  const missingKeyFile = join(dir, 'missing-key.json');
  writeFileSync(missingKeyFile, JSON.stringify({ baseUrl: fake.baseUrl }), 'utf8');
  assert.throws(
    () => createRagFlowAdapterFromEnv({ RAGFLOW_MODE: 'remote', RAGFLOW_API_KEY_SECRET: `file:${missingKeyFile}` }),
    (error) => error.code === 'RAGFLOW_ADAPTER_NOT_CONFIGURED' && error.status === 503,
  );

  const brokenJsonFile = join(dir, 'broken.json');
  writeFileSync(brokenJsonFile, '{not-json', 'utf8');
  assert.throws(
    () => createRagFlowAdapterFromEnv({ RAGFLOW_MODE: 'remote', RAGFLOW_API_KEY_SECRET: `file:${brokenJsonFile}` }),
    (error) => error.code === 'RAGFLOW_ADAPTER_NOT_CONFIGURED',
  );

  assert.throws(
    () => createRagFlowAdapterFromEnv({ RAGFLOW_MODE: 'remote', RAGFLOW_API_KEY_SECRET: `file:${join(dir, 'nope.json')}` }),
    (error) => error.code === 'RAGFLOW_ADAPTER_NOT_CONFIGURED',
  );

  assert.throws(
    () => new RemoteRagFlowAdapter({ baseUrl: 'http://user:pass@127.0.0.1:9380', apiKeySecret: API_KEY }),
    (error) => error.code === 'RAGFLOW_ADAPTER_NOT_CONFIGURED',
  );

  // 缺 SecretRef / 非法 mode → 构造期 fail-closed（不静默退回 mock）。
  assert.throws(
    () => createRagFlowAdapterFromEnv({ RAGFLOW_MODE: 'remote' }),
    (error) => error.code === 'RAGFLOW_ADAPTER_NOT_CONFIGURED' && error.status === 503,
  );
  assert.throws(
    () => createRagFlowAdapterFromEnv({ RAGFLOW_MODE: 'weird' }),
    (error) => error.code === 'RAGFLOW_ADAPTER_MODE_INVALID' && error.status === 422,
  );
});

// ==================== 7. mock 模式不变 ====================

test('P1-13 mock 模式不变：默认 mock、确定性五方法、进程级缓存', async () => {
  resetRagFlowAdapterCache();
  const byDefault = createRagFlowAdapterFromEnv({});
  assert.equal(byDefault.mode, 'mock');
  assert.equal(byDefault.providerRef, 'ragflow-provider@1.0.0');

  const first = defaultRagFlowAdapter({});
  const second = defaultRagFlowAdapter({});
  assert.equal(first, second, 'default adapter must be cached so mock dataset state survives build/verify/retrieve');
  resetRagFlowAdapterCache();
  assert.notEqual(defaultRagFlowAdapter({}), first);

  const adapter = createMockRagFlowAdapter();
  const input = datasetInput();
  const dataset = await adapter.createDataset(input);
  assert.match(dataset.engineDatasetId, /^ds-[0-9a-f]{12}$/);
  const document = documentInput();
  await adapter.uploadDocument({ engineDatasetId: dataset.engineDatasetId, document });
  const started = await adapter.startIndexBuild({
    engineDatasetId: dataset.engineDatasetId,
    assetVersionId: input.assetVersionId,
    buildSpecDigest: input.buildSpecDigest,
    documents: [document],
    chunking: {},
  });
  assert.equal(started.status, 'BUILT');
  assert.match(started.engineIndexVersion, /^idx-[0-9a-f]{12}$/);
  const polled = await adapter.pollStatus({
    engineDatasetId: dataset.engineDatasetId,
    engineIndexVersion: started.engineIndexVersion,
  });
  assert.equal(polled.status, 'BUILT');
  const retrieved = await adapter.retrieve({
    tenantId: TENANT,
    assetVersionId: input.assetVersionId,
    indexBuildId: 'kib.1',
    engineDatasetId: dataset.engineDatasetId,
    engineIndexVersion: started.engineIndexVersion,
    query: 'doc-001',
    topK: 5,
    aclRefs: ['acl.ks@v1'],
  });
  assert.ok(retrieved.items.length > 0);
  assert.equal(retrieved.items[0].contentDigest, document.chunkingDigest);
  assert.deepEqual(adapter.calls, {
    getDataset: 0, createDataset: 1, uploadDocument: 1, startIndexBuild: 1, pollStatus: 1, retrieve: 1,
  });
});

test('P1-13 纯函数：文档名编解码与 sha256(text) 摘要', () => {
  const document = documentInput({ documentId: 'doc.with.dots', sourceId: 'src', sourceGeneration: 'g1', aclRef: 'acl@v1' });
  const name = encodeRagFlowDocumentName(document);
  assert.deepEqual(decodeRagFlowDocumentName(name), {
    documentId: 'doc.with.dots',
    sourceId: 'src',
    sourceGeneration: 'g1',
    aclRef: 'acl@v1',
  });
  assert.equal(decodeRagFlowDocumentName('plain-name.txt'), null);
  assert.equal(decodeRagFlowDocumentName('eaagp.not-base64-@.x.y.z.txt'), null);
  assert.equal(sha256TextDigest('hello'), `sha256:${'2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824'}`);
});
