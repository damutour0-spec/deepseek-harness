// EAAGP-PHASE2-P1 / P1-3：Knowledge Asset / Version 三层模型 + v60 迁移 + 四类 digest 复算。
//
// 覆盖：
//   1) v60 expand-only 迁移：knowledge_index_build / knowledge_index_build_event、索引/约束、登记顺序、可重入；
//   2) Knowledge Asset（asset_type=knowledge，复用 POST /api/v1/assets）+ 版本创建（既有 freeze 路径领域包装）；
//   3) Version 不可变：同 label 重复 409、旧版本 schema/content_digest 不被改写、无写 API；
//   4) 四类 digest 独立复算：sourceDigest / documentManifestDigest(NDJSON bytes) / contentDigest / artifact digest；
//   5) 负向：manifest 篡改、contentDigest 声明不一致、sourceDigest 不一致、正文/切分内联 → 拒绝且无半成品行。
//
// 真实性边界：Document Manifest 与文档正文均为合成 fixture；RAGFlow 不在本文件范围。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createHash } from 'node:crypto';

import { digestContent } from '../src/compiler.ts';
import {
  KNOWLEDGE_ASSET_ID,
  SETTINGS,
  SOURCE,
  TENANT,
  applyFile,
  buildKnowledgeFixture,
  callJson,
  createKnowledgeAssetAndVersion,
  sha,
  startKnowledgeTestEnv,
} from './p1-knowledge-fixtures.mjs';

const DB = 'mfg_p1_knowledge_asset_test';
let env;
let app;
let client;
let primary; // { assetId, version, versionId, fixture }

before(async () => {
  env = await startKnowledgeTestEnv({ database: DB, pgPrefix: 'p1-knowledge-asset' });
  app = env.app;
  client = env.client;
  primary = await createKnowledgeAssetAndVersion(env);
});

after(async () => {
  await env?.shutdown();
});

async function versionRow(versionId) {
  return (await client.query('SELECT * FROM asset_version WHERE id=$1', [versionId])).rows[0];
}

async function artifactRow(versionId) {
  return (await client.query(
    `SELECT * FROM asset_artifact WHERE asset_version_id=$1 AND kind='COMPILED'`,
    [versionId],
  )).rows[0];
}

/* ==================== 1. v60 迁移 ==================== */

test('v60 迁移：knowledge_index_build / event 表、状态词表、唯一/查询索引、登记在 v58 之后', async () => {
  assert.ok(env.migrations.includes('migration-v60-knowledge-index-build.sql'), 'v60 must be registered');
  assert.equal(env.migrations.indexOf('migration-v60-knowledge-index-build.sql'),
    env.migrations.lastIndexOf('migration-v60-knowledge-index-build.sql'));
  const v58 = env.migrations.indexOf('migration-v58-p1-asset-types.sql');
  const v60 = env.migrations.indexOf('migration-v60-knowledge-index-build.sql');
  assert.ok(v58 >= 0 && v60 > v58, 'v60 must be applied after v58');

  const columns = (await client.query(
    "SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name='knowledge_index_build' ORDER BY ordinal_position",
  )).rows;
  const byName = Object.fromEntries(columns.map((row) => [row.column_name, row]));
  for (const column of ['index_build_id', 'tenant_id', 'asset_id', 'asset_version_id', 'content_digest',
    'document_manifest_digest', 'build_spec_digest', 'provider_ref', 'engine', 'engine_version',
    'engine_dataset_id', 'engine_index_version', 'engine_config_digest', 'status', 'status_reason',
    'document_count', 'chunk_count', 'verification_digest', 'verification_probe', 'build_evidence',
    'idempotency_key', 'requested_by', 'requested_at', 'built_at', 'verified_at', 'published_at',
    'deprecated_at', 'deprecated_by', 'deprecate_reason', 'revision', 'created_at', 'updated_at']) {
    assert.ok(byName[column], `knowledge_index_build.${column} must exist`);
  }
  assert.equal(byName.asset_version_id.is_nullable, 'NO');

  const eventColumns = (await client.query(
    "SELECT column_name FROM information_schema.columns WHERE table_name='knowledge_index_build_event'",
  )).rows.map((row) => row.column_name);
  for (const column of ['event_id', 'idempotency_key', 'tenant_id', 'index_build_id', 'from_status', 'to_status', 'actor_type', 'actor', 'reason', 'occurred_at']) {
    assert.ok(eventColumns.includes(column), `knowledge_index_build_event.${column} must exist`);
  }

  const indexes = (await client.query(
    "SELECT indexname, indexdef FROM pg_indexes WHERE tablename='knowledge_index_build' ORDER BY indexname",
  )).rows;
  const names = indexes.map((row) => row.indexname);
  for (const name of ['kib_idem_uq', 'kib_spec_uq', 'kib_version_idx', 'kib_tenant_status_idx', 'kib_asset_idx']) {
    assert.ok(names.includes(name), `index ${name} must exist`);
  }
  assert.match(indexes.find((row) => row.indexname === 'kib_spec_uq').indexdef, /WHERE \(status <> ALL/);
  const eventIndexes = (await client.query(
    "SELECT indexname FROM pg_indexes WHERE tablename='knowledge_index_build_event'",
  )).rows.map((row) => row.indexname);
  assert.ok(eventIndexes.includes('kib_event_build_idx'));

  // 状态词表 CHECK：非法状态被 DB 拒绝。
  await assert.rejects(
    client.query(`INSERT INTO knowledge_index_build
      (index_build_id, tenant_id, asset_id, asset_version_id, content_digest, document_manifest_digest,
       build_spec_digest, provider_ref, engine, engine_config_digest, status, idempotency_key)
      VALUES ('kib.negative','${TENANT}','${KNOWLEDGE_ASSET_ID}','${primary.versionId}',
        '${sha('x')}','${sha('y')}','${sha('z')}','ragflow-provider@1.0.0','ragflow','${sha('w')}','INDEXED','idem-negative')`),
    /knowledge_index_build_status_check/,
  );
});

test('v60 迁移可重入：重复应用两次不重复建表/索引、不改既有行', async () => {
  const before = (await client.query('SELECT count(*)::int AS n FROM knowledge_index_build')).rows[0].n;
  await applyFile(client, 'migration-v60-knowledge-index-build.sql');
  await applyFile(client, 'migration-v60-knowledge-index-build.sql');
  const after = (await client.query('SELECT count(*)::int AS n FROM knowledge_index_build')).rows[0].n;
  assert.equal(after, before);
  assert.equal((await client.query(
    "SELECT count(*)::int AS n FROM pg_indexes WHERE tablename='knowledge_index_build' AND indexname='kib_spec_uq'",
  )).rows[0].n, 1);
});

/* ==================== 2. Knowledge Asset / Version ==================== */

test('Knowledge 资产：id 规则（422）+ asset_type_code 在首个版本冻结后投影', async () => {
  const invalid = await callJson(app, 'POST', '/api/v1/assets', {
    id: 'kb-not-prefixed', kind: 'knowledge', name: 'invalid knowledge id', tenantId: TENANT,
  });
  assert.equal(invalid.status, 422);
  assert.equal(invalid.body.error.code, 'ASSET_TYPE_CONTENT_INVALID');
  assert.equal(invalid.body.error.details.domainCode, 'KNOWLEDGE_ASSET_ID_INVALID');

  const definition = (await client.query('SELECT * FROM asset_definition WHERE id=$1', [KNOWLEDGE_ASSET_ID])).rows[0];
  assert.equal(definition.kind, 'knowledge');
  assert.equal(definition.asset_type_code, 'knowledge');
  assert.equal(definition.tenant_id, TENANT);
});

test('Knowledge Version：eaagp.knowledge/v2 + Document Manifest artifact + FROZEN 生命周期（同事务）', async () => {
  assert.equal(primary.frozen.status, 200, JSON.stringify(primary.frozen.body));
  const row = await versionRow(primary.versionId);
  assert.equal(row.asset_id, KNOWLEDGE_ASSET_ID);
  assert.equal(row.version, '1.0.0');
  assert.equal(row.type_schema_version, 'eaagp.knowledge/v2');
  assert.equal(row.asset_type_code, 'knowledge');
  assert.equal(row.lifecycle_state, 'FROZEN');
  assert.equal(row.status, 'ACTIVE');
  assert.equal(row.content_digest, primary.fixture.contentDigest, 'content_digest must equal contract contentDigest');
  assert.equal(row.compiled_digest, primary.fixture.contentDigest);
  assert.equal(row.source_digest, primary.fixture.sourceDigest);

  const artifact = await artifactRow(primary.versionId);
  assert.ok(artifact, 'COMPILED document manifest artifact must exist');
  assert.equal(artifact.kind, 'COMPILED');
  assert.equal(artifact.media_type, 'application/vnd.eaagp.knowledge-document-manifest+json');
  assert.equal(artifact.digest, primary.fixture.documentManifestDigest);
  assert.equal(artifact.asset_version_id, primary.versionId);
  assert.equal(artifact.tenant_id, TENANT);
  // 正文/chunk/向量不入库：artifact 里只有 manifest NDJSON 元数据。
  assert.equal(artifact.inline_json.content, primary.fixture.ndjson);
  assert.match(artifact.inline_json.content, /"documentId":"doc-001"/);
  assert.doesNotMatch(JSON.stringify(artifact.inline_json), /body:doc-001|不锈钢|chunk text/);

  // 版本 schema 不含禁止字段。
  const schemaText = JSON.stringify(row.schema);
  for (const forbidden of ['"documents"', '"chunks"', '"vectors"', '"embedding"']) {
    assert.ok(!schemaText.includes(forbidden), `schema must not inline ${forbidden}`);
  }

  // FROZEN 生命周期事件 + 审计（P0-2 复用）。
  const event = (await client.query(
    "SELECT * FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state='FROZEN'",
    [primary.versionId],
  )).rows[0];
  assert.ok(event, 'FROZEN lifecycle event must be written');
  assert.equal(event.content_digest, primary.fixture.contentDigest);
  const audit = (await client.query(
    "SELECT * FROM asset_audit_event WHERE action='ast.version.freeze' AND resource_id=$1",
    [primary.versionId],
  )).rows[0];
  assert.ok(audit, 'freeze audit must be written');
  assert.equal(audit.outcome, 'SUCCEEDED');

  // 只读视图独立复算。
  const view = await callJson(app, 'GET', `/api/v1/knowledge/versions/${encodeURIComponent(primary.versionId)}`);
  assert.equal(view.status, 200, JSON.stringify(view.body));
  assert.equal(view.body.digestMatches, true);
  assert.equal(view.body.contentDigestRecomputed, primary.fixture.contentDigest);
  assert.equal(view.body.documentManifestDigest, primary.fixture.documentManifestDigest);
  assert.equal(view.body.documentManifestArtifact.present, true);
  assert.equal(view.body.documentManifestArtifact.digestMatches, true);
  assert.equal(view.body.immutable, true);
});

test('四类 digest 可独立复算：NDJSON bytes / sourceDigest / contentDigest / artifact digest 逐字一致', async () => {
  const row = await versionRow(primary.versionId);
  const artifact = await artifactRow(primary.versionId);

  // 1) documentManifestDigest = sha256(NDJSON bytes)
  assert.equal(createHash('sha256').update(primary.fixture.ndjson, 'utf8').digest('hex'),
    primary.fixture.documentManifestDigest.slice('sha256:'.length));
  assert.equal(artifact.digest, primary.fixture.documentManifestDigest);
  // artifact 存储字节的 digest 仍可复算（节点/QA 独立复核）。
  assert.equal(sha(artifact.inline_json.content), artifact.digest);

  // 2) sourceDigest：来源身份 + 逐文档内容摘要（documentId 字典序）。
  const sourceDigest = digestContent({
    sourceId: SOURCE.sourceId,
    sourceKind: SOURCE.sourceKind,
    generation: SOURCE.generation,
    uriRef: SOURCE.uriRef,
    aclRef: SOURCE.aclRef,
    documents: primary.fixture.lines
      .slice()
      .sort((a, b) => (a.documentId < b.documentId ? -1 : 1))
      .map((line) => ({ documentId: line.documentId, contentDigest: line.contentDigest })),
  });
  assert.equal(row.source_digest, sourceDigest);
  assert.equal(row.schema.sourceSnapshot.sourceDigest, sourceDigest);

  // 3) contentDigest：契约 §4.3 公式（artifactId 不入 digest，artifactDigest 入 digest）。
  const recomputed = digestContent({
    schemaVersion: 'eaagp.knowledge/v2',
    description: row.schema.description,
    sourceSnapshot: {
      sourceId: row.schema.sourceSnapshot.sourceId,
      sourceKind: row.schema.sourceSnapshot.sourceKind,
      generation: row.schema.sourceSnapshot.generation,
      uriRef: row.schema.sourceSnapshot.uriRef,
      sourceDigest: row.schema.sourceSnapshot.sourceDigest,
      aclRef: row.schema.sourceSnapshot.aclRef,
    },
    documentManifest: {
      artifactDigest: row.schema.documentManifest.artifactDigest,
      documentCount: row.schema.documentManifest.documentCount,
      chunkCount: row.schema.documentManifest.chunkCount,
    },
    parser: row.schema.parser,
    chunking: row.schema.chunking,
    acl: row.schema.acl,
    retrieval: row.schema.retrieval,
    required: row.schema.required,
  });
  assert.equal(recomputed, row.content_digest);
  assert.equal(recomputed, primary.fixture.contentDigest);

  // 4) DB 往返（JSONB 键序变化）后仍可复算。
  const roundTrip = (await client.query('SELECT schema FROM asset_version WHERE id=$1', [primary.versionId])).rows[0].schema;
  assert.notEqual(JSON.stringify(roundTrip), JSON.stringify(primary.fixture.content), 'JSONB key order is not guaranteed');
  assert.equal(digestContent(roundTrip), digestContent(primary.fixture.content),
    'digestContent must be key-order independent across the JSONB round-trip');
});

test('Knowledge Version 不可变：同版本重复 409、旧版本内容/ digest 不被新版本改写', async () => {
  const duplicate = await callJson(app, 'POST', `/api/v1/assets/${KNOWLEDGE_ASSET_ID}/versions`, {
    version: '1.0.0',
    schema: primary.fixture.content,
    documentManifestLines: primary.fixture.lines,
  });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error.code, 'ASSET_VERSION_ALREADY_EXISTS');

  const beforeRow = await versionRow(primary.versionId);
  const next = buildKnowledgeFixture({ description: '制造工艺规范 v1.1（description 变更触发新版本）' });
  const created = await callJson(app, 'POST', `/api/v1/knowledge/assets/${KNOWLEDGE_ASSET_ID}/versions`, {
    version: '1.1.0',
    schema: next.content,
    documentManifestLines: next.lines,
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.notEqual(created.body.contentDigest, primary.fixture.contentDigest, 'new description must change contentDigest');
  assert.equal(created.body.contentDigestRecomputed, next.contentDigest);

  const afterRow = await versionRow(primary.versionId);
  assert.equal(afterRow.content_digest, beforeRow.content_digest);
  assert.deepEqual(afterRow.schema, beforeRow.schema);
  assert.equal(afterRow.version, '1.0.0');
  assert.equal((await client.query(
    "SELECT count(*)::int AS n FROM asset_version WHERE asset_id=$1", [KNOWLEDGE_ASSET_ID],
  )).rows[0].n, 2);

  const list = await callJson(app, 'GET', `/api/v1/knowledge/assets/${KNOWLEDGE_ASSET_ID}/versions`);
  assert.equal(list.status, 200);
  assert.equal(list.body.items.length, 2);
  const listed = list.body.items.find((item) => item.version === '1.1.0');
  assert.equal(listed.digestMatches, true);
  assert.equal(listed.contentDigest, next.contentDigest);
});

/* ==================== 3. 负向：拒绝且无半成品 ==================== */

test('Document Manifest 篡改：artifactDigest 与实际字节不一致 → 422，且不落版本/artifact', async () => {
  const tampered = buildKnowledgeFixture({ description: 'tampered manifest fixture' });
  tampered.lines[0].chunkCount += 99;
  const attemptedVersion = '1.0.0-tampered';
  const result = await callJson(app, 'POST', `/api/v1/assets/${KNOWLEDGE_ASSET_ID}/versions`, {
    version: attemptedVersion,
    schema: tampered.content,
    documentManifestLines: tampered.lines,
  });
  assert.equal(result.status, 422, JSON.stringify(result.body));
  assert.equal(result.body.error.code, 'KNOWLEDGE_DOCUMENT_MANIFEST_MISSING');
  assert.equal((await client.query(
    'SELECT count(*)::int AS n FROM asset_version WHERE id=$1', [`${KNOWLEDGE_ASSET_ID}@${attemptedVersion}`],
  )).rows[0].n, 0);
  assert.equal((await client.query(
    'SELECT count(*)::int AS n FROM asset_artifact WHERE artifact_id=$1', [tampered.artifactId],
  )).rows[0].n, 0);
});

test('客户端声明的 contentDigest / sourceDigest 不一致 → 409 KNOWLEDGE_DIGEST_MISMATCH，且不落版本', async () => {
  const fixture = buildKnowledgeFixture({ description: 'mismatch fixture' });

  const badContent = await callJson(app, 'POST', `/api/v1/assets/${KNOWLEDGE_ASSET_ID}/versions`, {
    version: '1.0.0-bad-content',
    schema: fixture.content,
    documentManifestLines: fixture.lines,
    contentDigest: sha('not-the-content-digest'),
  });
  assert.equal(badContent.status, 409, JSON.stringify(badContent.body));
  assert.equal(badContent.body.error.code, 'KNOWLEDGE_DIGEST_MISMATCH');

  const badSource = JSON.parse(JSON.stringify(fixture.content));
  badSource.sourceSnapshot.sourceDigest = sha('not-the-source-digest');
  const badSourceResult = await callJson(app, 'POST', `/api/v1/assets/${KNOWLEDGE_ASSET_ID}/versions`, {
    version: '1.0.0-bad-source',
    schema: badSource,
    documentManifestLines: fixture.lines,
  });
  assert.equal(badSourceResult.status, 409, JSON.stringify(badSourceResult.body));
  assert.equal(badSourceResult.body.error.code, 'KNOWLEDGE_DIGEST_MISMATCH');

  for (const version of ['1.0.0-bad-content', '1.0.0-bad-source']) {
    assert.equal((await client.query(
      'SELECT count(*)::int AS n FROM asset_version WHERE id=$1', [`${KNOWLEDGE_ASSET_ID}@${version}`],
    )).rows[0].n, 0);
  }
});

test('正文/切分/向量内联 → 422 ASSET_TYPE_CONTENT_INVALID（accepted 字段外拒绝）', async () => {
  const fixture = buildKnowledgeFixture({ description: 'inline body fixture' });
  const withDocuments = JSON.parse(JSON.stringify(fixture.content));
  withDocuments.documents = [{ documentId: 'doc-001', text: '304 不锈钢替代料限制正文' }];
  const result = await callJson(app, 'POST', `/api/v1/assets/${KNOWLEDGE_ASSET_ID}/versions`, {
    version: '1.0.0-inline',
    schema: withDocuments,
    documentManifestLines: fixture.lines,
  });
  assert.equal(result.status, 422, JSON.stringify(result.body));
  assert.equal(result.body.error.code, 'ASSET_TYPE_CONTENT_INVALID');
  assert.equal(result.body.error.details.domainCode, 'KNOWLEDGE_CONTENT_INVALID');
  assert.equal((await client.query(
    'SELECT count(*)::int AS n FROM asset_version WHERE id=$1', [`${KNOWLEDGE_ASSET_ID}@1.0.0-inline`],
  )).rows[0].n, 0);
});

test('ACL 只存引用：内联用户清单 → 422；aclRef 进入版本内容', async () => {
  const fixture = buildKnowledgeFixture({ description: 'acl inline fixture' });
  const withUsers = JSON.parse(JSON.stringify(fixture.content));
  withUsers.acl.users = ['u.alice', 'u.bob'];
  const rejected = await callJson(app, 'POST', `/api/v1/assets/${KNOWLEDGE_ASSET_ID}/versions`, {
    version: '1.0.0-acl-inline',
    schema: withUsers,
    documentManifestLines: fixture.lines,
  });
  assert.equal(rejected.status, 422, JSON.stringify(rejected.body));
  assert.equal(rejected.body.error.code, 'ASSET_TYPE_CONTENT_INVALID');

  const row = await versionRow(primary.versionId);
  assert.equal(row.schema.acl.aclRef, SETTINGS.acl.aclRef);
  assert.equal(row.schema.acl.aclVersion, SETTINGS.acl.aclVersion);
  assert.equal(row.schema.acl.users, undefined);
});
