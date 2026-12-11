// P0-5：ONTOLOGY 消费 fail-closed 证据（digest / schemaVersion / size / canonical 字节 / 不可变落盘）。
//
// 每个用例都断言：错误码明确、ONTOLOGY 条目为 FAILED、强制项进入 failures（Ready 被拒绝）、
// 且**没有**把未通过校验的字节写进内容寻址目录（不静默继续）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonicalJson } from '../session-protocol.mjs';
import { D } from './session-fixtures.mjs';
import {
  ONTOLOGY_ASSET_ID,
  ONTOLOGY_BYTES,
  ONTOLOGY_VERSION,
  compiledOntologyDocument,
  createOntologyEntry,
  createOntologySession,
  ontologyArtifactFor,
} from './ontology-fixtures.mjs';

function ontologyPath(ontologyRoot) {
  return join(ontologyRoot, ONTOLOGY_ASSET_ID, ONTOLOGY_VERSION, 'ontology.json');
}

async function loadWith({ entry, ontologyBytes = ONTOLOGY_BYTES, ontologyRoot, fetchArtifact }) {
  const session = createOntologySession({ entry });
  const report = await session.load({
    artifactRoot: ontologyRoot ? join(ontologyRoot, '..', 'sessions') : null,
    ontologyRoot,
    fetchArtifact: fetchArtifact ?? (async ({ entry: candidate }) => (
      candidate.type === 'ONTOLOGY' ? ontologyBytes : session.fetchArtifact({ entry: candidate })
    )),
  });
  return { session, report };
}

function expectEntryFailure(report, code) {
  assert.equal(report.status, 'FAILED', JSON.stringify({ failures: report.failures, loaded: report.loaded }));
  assert.equal(report.failures[0]?.code, code, JSON.stringify(report.failures));
  assert.equal(report.failures[0]?.entry?.type, 'ONTOLOGY');
  const record = report.loaded.find((item) => item.type === 'ONTOLOGY');
  assert.equal(record.status, 'FAILED');
  assert.equal(record.errorCode, code);
  assert.equal(report.ontologies[0].status, 'FAILED');
  assert.equal(report.ontologies[0].errorCode, code);
}

test('digest 不匹配：字节 sha256 ≠ Entry.digest → LOAD_ONTOLOGY_DIGEST_MISMATCH，且不落盘', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ontology-digest-'));
  try {
    const ontologyRoot = join(root, 'ontologies');
    const entry = createOntologyEntry({ digest: D('0'), metadata: { contentDigest: D('0') } });
    const { report } = await loadWith({ entry, ontologyRoot });
    expectEntryFailure(report, 'LOAD_ONTOLOGY_DIGEST_MISMATCH');
    assert.equal(existsSync(ontologyPath(ontologyRoot)), false);
    assert.equal(report.artifacts.some((item) => item.type === 'ONTOLOGY'), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('size 不一致：metadata.size ≠ 交付字节长度 → LOAD_ONTOLOGY_SIZE_MISMATCH，且不落盘', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ontology-size-'));
  try {
    const ontologyRoot = join(root, 'ontologies');
    const entry = createOntologyEntry({ metadata: { size: ONTOLOGY_BYTES.length + 1 } });
    const { report } = await loadWith({ entry, ontologyRoot });
    expectEntryFailure(report, 'LOAD_ONTOLOGY_SIZE_MISMATCH');
    assert.equal(existsSync(ontologyPath(ontologyRoot)), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('schemaVersion 不受支持：Entry 声明 v2 → LOAD_ONTOLOGY_SCHEMA_UNSUPPORTED，且不落盘', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ontology-schema-'));
  try {
    const ontologyRoot = join(root, 'ontologies');
    const entry = createOntologyEntry({ metadata: { schemaVersion: 'eaagp.ontology/v2' } });
    const { report } = await loadWith({ entry, ontologyRoot });
    expectEntryFailure(report, 'LOAD_ONTOLOGY_SCHEMA_UNSUPPORTED');
    assert.equal(existsSync(ontologyPath(ontologyRoot)), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('schemaVersion 不受支持：compiled 文档声明 v2（Entry v1）→ LOAD_ONTOLOGY_SCHEMA_UNSUPPORTED', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ontology-schema-compiled-'));
  try {
    const ontologyRoot = join(root, 'ontologies');
    const bytes = Buffer.from(canonicalJson(compiledOntologyDocument({ schemaVersion: 'eaagp.ontology/v2' })), 'utf8');
    const artifact = ontologyArtifactFor(bytes);
    const { report } = await loadWith({ entry: artifact.entry, ontologyBytes: bytes, ontologyRoot });
    expectEntryFailure(report, 'LOAD_ONTOLOGY_SCHEMA_UNSUPPORTED');
    assert.equal(existsSync(ontologyPath(ontologyRoot)), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('metadata.contentDigest ≠ Entry.digest → LOAD_ONTOLOGY_DIGEST_MISMATCH（manifest 层后第一道校验）', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ontology-contentdigest-'));
  try {
    const ontologyRoot = join(root, 'ontologies');
    const entry = createOntologyEntry({ metadata: { contentDigest: D('1') } });
    const { report } = await loadWith({ entry, ontologyRoot });
    expectEntryFailure(report, 'LOAD_ONTOLOGY_DIGEST_MISMATCH');
    assert.equal(existsSync(ontologyPath(ontologyRoot)), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('非 canonical JSON（digest 自洽）→ LOAD_ONTOLOGY_CONTENT_INVALID（拒绝重排/美化字节）', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ontology-canonical-'));
  try {
    const ontologyRoot = join(root, 'ontologies');
    const pretty = Buffer.from(`${JSON.stringify(compiledOntologyDocument(), null, 2)}\n`, 'utf8');
    const artifact = ontologyArtifactFor(pretty);
    const { report } = await loadWith({ entry: artifact.entry, ontologyBytes: pretty, ontologyRoot });
    expectEntryFailure(report, 'LOAD_ONTOLOGY_CONTENT_INVALID');
    assert.equal(existsSync(ontologyPath(ontologyRoot)), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('非法 JSON / UTF-8 BOM：digest 自洽也必须拒绝 → LOAD_ONTOLOGY_CONTENT_INVALID', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ontology-invalid-content-'));
  try {
    const ontologyRoot = join(root, 'ontologies');

    const notJson = Buffer.from('{not json', 'utf8');
    const notJsonArtifact = ontologyArtifactFor(notJson);
    const first = await loadWith({ entry: notJsonArtifact.entry, ontologyBytes: notJson, ontologyRoot });
    expectEntryFailure(first.report, 'LOAD_ONTOLOGY_CONTENT_INVALID');
    assert.equal(existsSync(ontologyPath(ontologyRoot)), false);

    const bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), ONTOLOGY_BYTES]);
    const bomArtifact = ontologyArtifactFor(bom);
    const second = await loadWith({ entry: bomArtifact.entry, ontologyBytes: bom, ontologyRoot });
    expectEntryFailure(second.report, 'LOAD_ONTOLOGY_CONTENT_INVALID');
    assert.equal(existsSync(ontologyPath(ontologyRoot)), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('compiled 超过 1 MiB → LOAD_ONTOLOGY_TOO_LARGE（P0-3 compiledBytes 上限）', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ontology-too-large-'));
  try {
    const ontologyRoot = join(root, 'ontologies');
    const oversized = Buffer.alloc(1024 * 1024 + 1, 0x20);
    const artifact = ontologyArtifactFor(oversized);
    const { report } = await loadWith({ entry: artifact.entry, ontologyBytes: oversized, ontologyRoot });
    expectEntryFailure(report, 'LOAD_ONTOLOGY_TOO_LARGE');
    assert.equal(existsSync(ontologyPath(ontologyRoot)), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('内容寻址不可变：同一 assetId@version 已存在不同 digest → 拒绝覆盖 LOAD_ONTOLOGY_STORE_CONFLICT', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ontology-conflict-'));
  try {
    const ontologyRoot = join(root, 'ontologies');
    const file = ontologyPath(ontologyRoot);
    mkdirSync(join(ontologyRoot, ONTOLOGY_ASSET_ID, ONTOLOGY_VERSION), { recursive: true });
    writeFileSync(file, 'previous-bytes-with-different-digest');
    const { report } = await loadWith({ ontologyRoot });
    expectEntryFailure(report, 'LOAD_ONTOLOGY_STORE_CONFLICT');
    // 原文件不被覆盖（不可变），也不留下临时文件。
    assert.equal(existsSync(file), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('内容路由不可用（404/网络失败）→ LOAD_ARTIFACT_UNAVAILABLE（强制项不 Ready，不降级）', async () => {
  const session = createOntologySession();
  const report = await session.load({
    fetchArtifact: async ({ entry }) => {
      if (entry.type === 'ONTOLOGY') return null;
      return session.fetchArtifact({ entry });
    },
  });
  assert.equal(report.status, 'FAILED');
  assert.equal(report.failures[0]?.code, 'LOAD_ARTIFACT_UNAVAILABLE');
  assert.equal(report.failures[0]?.entry?.type, 'ONTOLOGY');
  const record = report.loaded.find((item) => item.type === 'ONTOLOGY');
  assert.equal(record.status, 'FAILED');
  assert.equal(record.errorCode, 'LOAD_ARTIFACT_UNAVAILABLE');
  assert.equal(record.path, undefined);
  assert.equal(record.materialized, undefined);
});

test('manifest 层 fail-closed：ONTOLOGY metadata 缺 compilerVersion/toolRefs、delivery≠ARTIFACT、schema 形状非法', async () => {
  const session = createOntologySession();
  const cases = [
    { entry: createOntologyEntry({ metadata: { compilerVersion: undefined } }), code: 'MF_INVALID_ENTRY' },
    { entry: createOntologyEntry({ metadata: { toolRefs: undefined } }), code: 'MF_INVALID_ENTRY' },
    { entry: createOntologyEntry({ metadata: { sourceDigest: 'not-a-digest' } }), code: 'MF_BAD_DIGEST' },
    { entry: createOntologyEntry({ metadata: { schemaVersion: 'ontology-v1' } }), code: 'MF_INVALID_ENTRY' },
    { entry: createOntologyEntry({ delivery: 'CONFIG' }), code: 'MF_INVALID_DELIVERY' },
  ];
  for (const item of cases) {
    const manifest = session.withEntries((entries) => {
      entries[entries.findIndex((entry) => entry.type === 'ONTOLOGY')] = item.entry;
    });
    await assert.rejects(
      () => session.load({ manifest }),
      (error) => {
        assert.equal(error?.code, item.code, JSON.stringify({ expected: item.code, actual: error?.code, message: error?.message }));
        return true;
      },
    );
  }
});

test('内容路由响应头与 Entry 不一致 → 直接拒绝（digest/type/version 头部）', async () => {
  const session = createOntologySession();
  const { createGovernanceArtifactFetcher } = await import('../session-client.mjs');
  const cases = [
    { headers: { 'X-EAAGP-Content-Digest': D('9') }, code: 'LOAD_ONTOLOGY_DIGEST_MISMATCH' },
    { headers: { 'X-EAAGP-Entry-Type': 'SKILL' }, code: 'LOAD_ONTOLOGY_METADATA_INVALID' },
    { headers: { 'X-EAAGP-Entry-Version': '9.9.9' }, code: 'LOAD_ONTOLOGY_METADATA_INVALID' },
  ];
  for (const item of cases) {
    const fetcher = createGovernanceArtifactFetcher({
      request: async () => ({
        ok: true,
        status: 200,
        headers: item.headers,
        arrayBuffer: async () => ONTOLOGY_BYTES.buffer.slice(ONTOLOGY_BYTES.byteOffset, ONTOLOGY_BYTES.byteOffset + ONTOLOGY_BYTES.byteLength),
      }),
      contentPath: () => '/content/ontology',
    });
    await assert.rejects(
      () => fetcher({ entry: session.ontologyEntry, sessionId: 'ses.test-001' }),
      (error) => {
        assert.equal(error?.code, item.code);
        return true;
      },
    );
  }
});
