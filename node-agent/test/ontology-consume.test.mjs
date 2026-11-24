// P0-5：ONTOLOGY 正常消费链路（Manifest → session-artifact-content 下载 → 校验 → 落盘 → loadReport → provider）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createNonceStore, digestOfBytes } from '../session-protocol.mjs';
import { DEFAULT_SESSION_PATHS, createGovernanceArtifactFetcher } from '../session-client.mjs';
import { createNodeSessionProtocol } from '../node-agent.mjs';
import { createOntologyProvider } from '../ontology-provider.mjs';
import {
  ONTOLOGY_ASSET_ID,
  ONTOLOGY_BYTES,
  ONTOLOGY_COMPILED,
  ONTOLOGY_DIGEST,
  ONTOLOGY_VERSION,
  createOntologySession,
} from './ontology-fixtures.mjs';

const SESSION_ID = 'ses.test-001';

function respond(status, body, headers = {}, raw = null) {
  const payload = raw ?? (body == null ? Buffer.alloc(0) : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers,
    arrayBuffer: async () => payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength),
    json: async () => body,
    text: async () => payload.toString('utf8'),
  };
}

function contentPath(sessionId, entryRef) {
  return DEFAULT_SESSION_PATHS.content(sessionId, entryRef, DEFAULT_SESSION_PATHS.base);
}

function ontologyContentResponse() {
  return respond(200, null, {
    'X-EAAGP-Content-Digest': ONTOLOGY_DIGEST,
    'X-EAAGP-Entry-Version': ONTOLOGY_VERSION,
    'X-EAAGP-Entry-Type': 'ONTOLOGY',
    'Cache-Control': 'no-store',
  }, ONTOLOGY_BYTES);
}

test('ONTOLOGY 正常消费：下载 compiled JSON、digest/size/schema 校验通过、内容寻址落盘、loadReport 上报', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ontology-consume-'));
  try {
    const sessionRoot = join(root, 'instance.e3', 'sessions');
    const ontologyRoot = join(root, 'instance.e3', 'ontologies');
    const session = createOntologySession();
    const calls = [];
    const request = async (path, init = {}) => {
      calls.push({ path, init });
      if (path === contentPath(SESSION_ID, ONTOLOGY_ASSET_ID)) return ontologyContentResponse();
      return respond(404, { error: { code: 'ENTRY_NOT_FOUND' } });
    };
    const baseFetch = session.fetchArtifact;
    const artifactFetcher = createGovernanceArtifactFetcher({ request, contentPath });
    const fetchArtifact = async (context) => (
      context.entry.type === 'ONTOLOGY' ? artifactFetcher(context) : baseFetch(context)
    );

    const report = await session.load({ artifactRoot: sessionRoot, ontologyRoot, fetchArtifact });
    assert.equal(report.status, 'READY', JSON.stringify(report.failures));
    assert.deepEqual(report.failures, []);

    const record = report.loaded.find((item) => item.type === 'ONTOLOGY');
    assert.equal(record.status, 'LOADED');
    assert.equal(record.digest, ONTOLOGY_DIGEST);
    assert.equal(record.size, ONTOLOGY_BYTES.length);
    assert.equal(record.materialized, true);
    assert.equal(record.schemaVersion, 'eaagp.ontology/v1');
    assert.equal(record.metadata.schemaVersion, 'eaagp.ontology/v1');
    assert.equal(record.metadata.compilerVersion, 'ontology-compiler/0.1.0');
    assert.match(record.metadata.sourceDigest, /^sha256:[0-9a-f]{64}$/);
    assert.deepEqual(record.metadata.toolRefs, ['erp.query_work_order']);

    // 内容寻址路径：<root>/<INSTANCE_ID>/ontologies/<assetId>/<version>/ontology.json
    const expected = join(ontologyRoot, ONTOLOGY_ASSET_ID, ONTOLOGY_VERSION, 'ontology.json');
    assert.equal(record.path, expected);
    assert.equal(existsSync(expected), true);
    assert.deepEqual(readFileSync(expected), ONTOLOGY_BYTES);
    assert.equal(digestOfBytes(readFileSync(expected)), ONTOLOGY_DIGEST);

    const sidecar = JSON.parse(readFileSync(join(ontologyRoot, ONTOLOGY_ASSET_ID, ONTOLOGY_VERSION, 'entry.json'), 'utf8'));
    assert.equal(sidecar.digest, ONTOLOGY_DIGEST);
    assert.equal(sidecar.schemaVersion, 'eaagp.ontology/v1');
    assert.equal(sidecar.sourceDigest, record.metadata.sourceDigest);
    assert.equal(sidecar.compilerVersion, 'ontology-compiler/0.1.0');
    assert.equal(sidecar.size, ONTOLOGY_BYTES.length);

    // loadReport.ontologies：assetId/version/digest/schemaVersion/status（governance 持久化输入在 loaded[].metadata）。
    assert.equal(report.ontologies.length, 1);
    assert.deepEqual(
      { ...report.ontologies[0], path: undefined },
      {
        type: 'ONTOLOGY',
        ref: ONTOLOGY_ASSET_ID,
        assetId: ONTOLOGY_ASSET_ID,
        version: ONTOLOGY_VERSION,
        digest: ONTOLOGY_DIGEST,
        schemaVersion: 'eaagp.ontology/v1',
        sourceDigest: record.metadata.sourceDigest,
        compilerVersion: 'ontology-compiler/0.1.0',
        status: 'LOADED',
        path: undefined,
      },
    );

    // 下载走 session-artifact-content，且 ONTOLOGY 请求声明 compiled JSON 媒体类型。
    const ontologyCall = calls.find((call) => call.path === contentPath(SESSION_ID, ONTOLOGY_ASSET_ID));
    assert.ok(ontologyCall, 'ontology content route must be requested');
    assert.match(ontologyCall.init.headers.accept, /application\/vnd\.eaagp\.ontology\+json/);

    // 落盘后可被 DSH provider 读取（只暴露语义，不授予任何工具权限）。
    const provider = createOntologyProvider({ ontologiesRoot: ontologyRoot });
    const listed = await provider.list();
    assert.equal(listed.complete, true);
    assert.equal(listed.candidates.length, 1);
    assert.equal(listed.candidates[0].assetId, ONTOLOGY_ASSET_ID);
    assert.equal(listed.candidates[0].version, ONTOLOGY_VERSION);
    assert.equal(listed.candidates[0].digest, ONTOLOGY_DIGEST);
    const read = await provider.get(listed.candidates[0]);
    assert.equal(read.digest, ONTOLOGY_DIGEST);
    assert.equal(read.schemaVersion, 'eaagp.ontology/v1');
    assert.deepEqual(read.ontology, ONTOLOGY_COMPILED);
    assert.equal(read.metadata.authorization, 'none: ontology injection is not a grant');
    assert.equal(provider.lastError, null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('生产接线：createNodeSessionProtocol 默认走内容路由消费 ONTOLOGY，Ready 证据携带 ONTOLOGY 装载事实', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ontology-protocol-'));
  try {
    const session = createOntologySession();
    const skillEntry = session.manifest.entries.find((entry) => entry.type === 'SKILL');
    const calls = [];
    const request = async (path, init = {}) => {
      calls.push({ path, init });
      if (path.endsWith('/manifest')) {
        return respond(200, { manifest: session.manifest }, { 'X-EAAGP-Manifest-Digest': session.manifest.contentDigest });
      }
      if (path === contentPath(SESSION_ID, ONTOLOGY_ASSET_ID)) return ontologyContentResponse();
      if (path === contentPath(SESSION_ID, skillEntry.ref)) {
        return respond(200, null, { 'X-EAAGP-Content-Digest': session.artifactDigest, 'X-EAAGP-Entry-Version': skillEntry.version }, session.artifact);
      }
      if (path.endsWith('/ready')) {
        return respond(200, { status: 'READY', lease: { leaseId: session.manifest.lease.leaseId, sequence: 1, status: 'ACTIVE' } });
      }
      return respond(404, { error: { code: 'NOT_FOUND' } });
    };
    const protocol = createNodeSessionProtocol({
      instanceId: 'instance.p0-5',
      artifactRoot: root,
      identity: session.resourceKey,
      trustedKeys: session.trustedSessionKeys,
      nonceStore: createNonceStore(),
      resourceId: session.resource.resourceId,
      tenantId: session.resource.tenantId,
      request,
      probeConnector: session.probeConnector,
      applyConfig: session.applyConfig,
      pep: session.pep,
      executorVersions: { dsh: '0.2.2-rc.1', nodeAgent: '1.0.0' },
      now: session.now,
    });

    const result = await protocol.runSession(SESSION_ID);
    assert.equal(result.ok, true, JSON.stringify(result.preflight?.steps ?? result.loadReport?.failures ?? result));
    assert.equal(result.loadReport.status, 'READY');
    assert.equal(result.evidence.result, 'READY');

    // 实例级 ontologies 根：<artifactRoot>/<instanceId>/ontologies/...
    const expected = join(root, 'instance.p0-5', 'ontologies', ONTOLOGY_ASSET_ID, ONTOLOGY_VERSION, 'ontology.json');
    assert.equal(existsSync(expected), true);
    assert.deepEqual(readFileSync(expected), ONTOLOGY_BYTES);

    // Ready 证据的 loaded[] 携带 governance 持久化所需字段（P0-4 delivery/ontology-load-report.ts）。
    const evidenceEntry = result.evidence.loaded.find((item) => item.type === 'ONTOLOGY');
    assert.ok(evidenceEntry, 'Ready evidence must carry the ONTOLOGY load fact');
    assert.equal(evidenceEntry.status, 'LOADED');
    assert.equal(evidenceEntry.version, ONTOLOGY_VERSION);
    assert.equal(evidenceEntry.digest, ONTOLOGY_DIGEST);
    assert.equal(evidenceEntry.metadata.schemaVersion, 'eaagp.ontology/v1');
    assert.match(evidenceEntry.metadata.sourceDigest, /^sha256:[0-9a-f]{64}$/);
    assert.equal(evidenceEntry.metadata.compilerVersion, 'ontology-compiler/0.1.0');

    // 注入 ≠ 授权：Ready 证据的 PEP 事实与装载前完全一致，ONTOLOGY 没有引入任何工具注册字段。
    assert.deepEqual(result.evidence.pep, session.pep);
    assert.equal(evidenceEntry.runtimeToolName, undefined);
    assert.equal(evidenceEntry.registration, undefined);

    const provider = createOntologyProvider({ ontologiesRoot: join(root, 'instance.p0-5', 'ontologies') });
    const listed = await provider.list();
    const read = listed.candidates.length ? await provider.get(listed.candidates[0]) : undefined;
    assert.deepEqual(read?.ontology, ONTOLOGY_COMPILED);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('同一 ONTOLOGY 重复装载是幂等的：相同字节不覆盖、loadReport 一致', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ontology-idempotent-'));
  try {
    const ontologyRoot = join(root, 'ontologies');
    const session = createOntologySession();
    const first = await session.load({ artifactRoot: join(root, 'sessions'), ontologyRoot });
    const file = join(ontologyRoot, ONTOLOGY_ASSET_ID, ONTOLOGY_VERSION, 'ontology.json');
    const before = readFileSync(file);
    const second = await session.load({ artifactRoot: join(root, 'sessions'), ontologyRoot });
    assert.equal(first.status, 'READY');
    assert.equal(second.status, 'READY');
    assert.deepEqual(readFileSync(file), before);
    assert.equal(second.ontologies[0].digest, ONTOLOGY_DIGEST);
    assert.equal(second.ontologies[0].status, 'LOADED');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
