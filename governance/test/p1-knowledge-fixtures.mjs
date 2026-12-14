// P1-3 Knowledge 测试夹具（fixture）：确定性 manifest / 四类 digest 复算 / 独立 Embedded Postgres 环境。
// 真实性边界：Document Manifest 与检索内容均为合成数据；RAGFlow 为进程内 mock，真实引擎 NOT RUN（O-02）。
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import Fastify from 'fastify';

import { registerV1 } from '../src/v1.ts';
import { registerAssetIdentityRoutes } from '../src/assets/routes.ts';
import { digestContent } from '../src/compiler.ts';

export const HERE = dirname(fileURLToPath(import.meta.url));
export const TENANT = 'tenant-a';
export const OTHER_TENANT = 'tenant-b';
export const KNOWLEDGE_ASSET_ID = 'knowledge.mfg-craft-spec';
export const SETTINGS = Object.freeze({
  parser: { parserId: 'parser.pdf-text', parserVersion: '2.4.1' },
  chunking: { strategy: 'paragraph', maxChars: 1200, overlapChars: 80, unit: 'CHAR' },
  acl: { aclRef: 'acl.knowledge.mfg-craft@v5', aclVersion: 'v5', policyRef: 'policy.knowledge.mfg-craft@v2' },
  retrieval: { mode: 'hybrid', topK: 8, scoreThreshold: 0.35 },
});
export const SOURCE = Object.freeze({
  sourceId: 'ks.mfg-engineering',
  sourceKind: 'SHARED_FOLDER',
  generation: 'gen-2026-11-20',
  uriRef: 'file:///knowledge/mfg/craft-2026-11-20',
  aclRef: 'acl.knowledge.mfg-engineering@v3',
});

export const sha = (text) => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

/** 3 个合成文档：chunkCount 2/3/1（合计 6）。 */
export function syntheticLines() {
  return [
    { documentId: 'doc-001', chunkCount: 2, contentDigest: sha('body:doc-001'), chunkingDigest: sha('chunks:doc-001') },
    { documentId: 'doc-002', chunkCount: 3, contentDigest: sha('body:doc-002'), chunkingDigest: sha('chunks:doc-002') },
    { documentId: 'doc-014', chunkCount: 1, contentDigest: sha('body:doc-014'), chunkingDigest: sha('chunks:doc-014') },
  ];
}

function orderLine(line) {
  return {
    documentId: line.documentId,
    sourceId: line.sourceId ?? SOURCE.sourceId,
    sourceGeneration: line.sourceGeneration ?? SOURCE.generation,
    mimeType: line.mimeType ?? 'application/pdf',
    contentDigest: line.contentDigest,
    chunkCount: line.chunkCount,
    chunkingDigest: line.chunkingDigest,
    aclRef: line.aclRef ?? SETTINGS.acl.aclRef,
  };
}

/**
 * 独立复算（不经产品代码）：manifest NDJSON 字节 digest、sourceDigest、contentDigest。
 * 返回可直接作为 `POST .../versions` body 的内容。
 */
export function buildKnowledgeFixture(options = {}) {
  const description = options.description ?? '制造工艺规范与替代料规则（合成数据）';
  const rawLines = options.lines ?? syntheticLines();
  const lines = rawLines
    .map(orderLine)
    .sort((a, b) => (a.sourceId === b.sourceId
      ? (a.documentId < b.documentId ? -1 : a.documentId > b.documentId ? 1 : 0)
      : (a.sourceId < b.sourceId ? -1 : 1)));
  const ndjson = `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`;
  const documentManifestDigest = sha(ndjson);
  const documentCount = lines.length;
  const chunkCount = lines.reduce((sum, line) => sum + line.chunkCount, 0);
  const documents = [...lines]
    .sort((a, b) => (a.documentId < b.documentId ? -1 : a.documentId > b.documentId ? 1 : 0))
    .map((line) => ({ documentId: line.documentId, contentDigest: line.contentDigest }));
  const sourceDigest = digestContent({
    sourceId: options.source?.sourceId ?? SOURCE.sourceId,
    sourceKind: options.source?.sourceKind ?? SOURCE.sourceKind,
    generation: options.source?.generation ?? SOURCE.generation,
    uriRef: options.source?.uriRef ?? SOURCE.uriRef,
    aclRef: options.source?.aclRef ?? SOURCE.aclRef,
    documents,
  });
  const sourceSnapshot = {
    sourceId: options.source?.sourceId ?? SOURCE.sourceId,
    sourceKind: options.source?.sourceKind ?? SOURCE.sourceKind,
    generation: options.source?.generation ?? SOURCE.generation,
    uriRef: options.source?.uriRef ?? SOURCE.uriRef,
    sourceDigest,
    aclRef: options.source?.aclRef ?? SOURCE.aclRef,
  };
  const parser = options.parser ?? SETTINGS.parser;
  const chunking = options.chunking ?? SETTINGS.chunking;
  const acl = options.acl ?? SETTINGS.acl;
  const retrieval = options.retrieval ?? SETTINGS.retrieval;
  const required = options.required ?? true;
  const artifactId = options.artifactId ?? `art.${KNOWLEDGE_ASSET_ID}.${Math.random().toString(16).slice(2, 10)}`;
  const documentManifest = {
    artifactId,
    artifactDigest: documentManifestDigest,
    mediaType: 'application/vnd.eaagp.knowledge-document-manifest+json',
    documentCount,
    chunkCount,
  };
  const content = {
    schemaVersion: 'eaagp.knowledge/v2',
    description,
    sourceSnapshot,
    documentManifest,
    parser,
    chunking,
    acl,
    retrieval,
    required,
  };
  const contentDigest = digestContent({
    schemaVersion: content.schemaVersion,
    description: content.description,
    sourceSnapshot: {
      sourceId: sourceSnapshot.sourceId,
      sourceKind: sourceSnapshot.sourceKind,
      generation: sourceSnapshot.generation,
      uriRef: sourceSnapshot.uriRef,
      sourceDigest: sourceSnapshot.sourceDigest,
      aclRef: sourceSnapshot.aclRef,
    },
    documentManifest: {
      artifactDigest: documentManifest.artifactDigest,
      documentCount: documentManifest.documentCount,
      chunkCount: documentManifest.chunkCount,
    },
    parser,
    chunking,
    acl,
    retrieval,
    required,
  });
  return {
    content,
    lines,
    ndjson,
    documentManifestDigest,
    sourceDigest,
    contentDigest,
    documentCount,
    chunkCount,
    artifactId,
  };
}

export function engineConfig(overrides = {}) {
  return {
    engine: 'ragflow',
    embeddingModelRef: 'bge-m3',
    indexParams: { chunk_token_num: 128, delimiter: '\n' },
    similarityMetric: 'cosine',
    chunkTableSchemaVersion: 'v1',
    ...overrides,
  };
}

export function engineConfigDigest(config, overrides = {}) {
  // 与产品 normalizeEngineConfig 的输出形状一致（不写 undefined 键）。
  const normalized = {
    engine: config.engine,
    ...(config.engineVersion ? { engineVersion: config.engineVersion } : {}),
    embeddingModelRef: config.embeddingModelRef,
    indexParams: config.indexParams,
    similarityMetric: config.similarityMetric,
    chunkTableSchemaVersion: config.chunkTableSchemaVersion,
    ...overrides,
  };
  return digestContent(normalized);
}

export function buildSpecDigestOf({ assetVersionId, contentDigest, documentManifestDigest, providerRef, engineConfigDigest: configDigest }) {
  return digestContent({ assetVersionId, contentDigest, documentManifestDigest, providerRef, engineConfigDigest: configDigest });
}

export async function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

export async function applyFile(client, file) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
  const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
  for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await client.query(statement);
}

export async function applyAllMigrations(client) {
  const { migrations } = await import('../db/migrations.mjs');
  for (const file of migrations) await applyFile(client, file);
  return migrations;
}

/** 独立临时库 + 已装配 v1 + Asset V2/P1-2/P1-3 路由的 app。 */
export async function startKnowledgeTestEnv({ database, pgPrefix }) {
  process.env.AUTH_DISABLED = 'true';
  process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), 'p1-knowledge-test-'));
  const port = await freePort();
  const pgDir = join(HERE, `../.pgdata-test-${pgPrefix}-${process.pid}`);
  const epg = new EmbeddedPostgres({ databaseDir: pgDir, user: 'mfg', password: 'mfg', port, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(database);
  const client = new Client({ host: 'localhost', port, user: 'mfg', password: 'mfg', database });
  await client.connect();
  const migrations = await applyAllMigrations(client);
  const pool = new Pool({ host: 'localhost', port, user: 'mfg', password: 'mfg', database, max: 6 });
  const app = Fastify({ logger: false });
  registerV1(app, pool);
  registerAssetIdentityRoutes(app, pool);
  await app.ready();
  const shutdown = async () => {
    await app.close().catch(() => {});
    await pool.end().catch(() => {});
    await client.end().catch(() => {});
    await epg.stop().catch(() => {});
  };
  return { epg, pool, client, app, port, pgDir, migrations, shutdown };
}

export function callJson(app, method, url, payload, headers = {}) {
  return app.inject({
    method,
    url,
    ...(payload === undefined ? {} : { payload, headers: { 'content-type': 'application/json', ...headers } }),
    ...(payload === undefined && Object.keys(headers).length ? { headers } : {}),
  }).then((response) => {
    let body = null;
    try { body = response.body ? JSON.parse(response.body) : null; } catch { body = response.body; }
    return { status: response.statusCode, body, headers: response.headers };
  });
}

/** 创建 Knowledge 资产 + 一个 FROZEN 版本；返回 fixture 与环境内 id。 */
export async function createKnowledgeAssetAndVersion(env, options = {}) {
  const { app } = env;
  const assetId = options.assetId ?? KNOWLEDGE_ASSET_ID;
  const version = options.version ?? '1.0.0';
  const created = await callJson(app, 'POST', '/api/v1/assets', {
    id: assetId,
    kind: 'knowledge',
    name: 'Manufacturing craft spec knowledge',
    tenantId: options.tenantId ?? TENANT,
  }, options.headers ?? {});
  if (created.status !== 200) throw new Error(`asset create failed: ${JSON.stringify(created.body)}`);
  const fixture = buildKnowledgeFixture(options.fixture ?? {});
  if (options.mutateContent) options.mutateContent(fixture);
  const frozen = await callJson(app, 'POST', `/api/v1/assets/${assetId}/versions`, {
    version,
    schema: fixture.content,
    documentManifestLines: options.manifestLines ?? fixture.lines,
    ...(options.declaredContentDigest ? { contentDigest: options.declaredContentDigest } : {}),
  }, options.headers ?? {});
  return { assetId, version, versionId: `${assetId}@${version}`, fixture, created, frozen };
}
