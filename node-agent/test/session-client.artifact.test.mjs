// E3-7 P0 #3：注入真实内容下载 fetcher 后 SKILL 为 LOADED；篡改字节 → LOAD_DIGEST_MISMATCH；
// HTTP 404/网络失败 → LOAD_ARTIFACT_UNAVAILABLE（强制项 → 不 Ready，不回退 /skills）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createNonceStore, digestOfBytes } from '../session-protocol.mjs';
import { createGovernanceArtifactFetcher, createSessionProtocol, DEFAULT_SESSION_PATHS } from '../session-client.mjs';
import { createNodeSessionProtocol } from '../node-agent.mjs';
import { createSessionFixture } from './session-fixtures.mjs';

const fixture = createSessionFixture();
const SESSION_ID = fixture.manifest.sessionId;
const skillEntry = fixture.manifest.entries.find((entry) => entry.type === 'SKILL' && entry.delivery === 'ARTIFACT');
assert.ok(skillEntry, 'fixture must include an ARTIFACT SKILL entry');
const SKILL_BYTES = Buffer.from('# SKILL.md\nartifact fetcher source\n', 'utf8');
const SKILL_DIGEST = digestOfBytes(SKILL_BYTES);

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

test('注入真实 fetcher 后 SKILL 条目为 LOADED', async () => {
  const manifest = {
    ...fixture.manifest,
    entries: fixture.manifest.entries.map((entry) => (
      entry.ref === skillEntry.ref
        ? { ...entry, digest: SKILL_DIGEST, metadata: { ...entry.metadata, contentDigest: SKILL_DIGEST, size: SKILL_BYTES.length } }
        : entry
    )),
  };
  const calls = [];
  const request = async (path, init = {}) => {
    calls.push({ path, init });
    if (path === contentPath(SESSION_ID, skillEntry.ref)) {
      return respond(200, null, { 'x-eaagp-content-digest': SKILL_DIGEST, 'x-eaagp-entry-version': skillEntry.version }, SKILL_BYTES);
    }
    return respond(404, { error: { code: 'NOT_FOUND', message: 'no' } });
  };
  const fetchArtifact = createGovernanceArtifactFetcher({ request, contentPath });
  const report = await fixture.load({ manifest, fetchArtifact, artifactRoot: mkdtempSync(join(tmpdir(), 'artifact-fetch-')) });
  const skill = report.loaded.find((item) => item.ref === skillEntry.ref) ?? report.failures.find((item) => item.ref === skillEntry.ref);
  assert.equal(skill.status, 'LOADED', JSON.stringify(report.failures));
  assert.equal(skill.digest, SKILL_DIGEST);
  assert.equal(calls.some((call) => call.path === contentPath(SESSION_ID, skillEntry.ref)), true);
});

test('fetcher 返回篡改字节 → LOAD_DIGEST_MISMATCH', async () => {
  const manifest = {
    ...fixture.manifest,
    entries: fixture.manifest.entries.map((entry) => (
      entry.ref === skillEntry.ref
        ? { ...entry, digest: SKILL_DIGEST, metadata: { ...entry.metadata, contentDigest: SKILL_DIGEST } }
        : entry
    )),
  };
  const request = async (path) => {
    if (path === contentPath(SESSION_ID, skillEntry.ref)) {
      return respond(200, null, {}, Buffer.from('tampered', 'utf8'));
    }
    return respond(404, { error: { code: 'NOT_FOUND' } });
  };
  const report = await fixture.load({
    manifest,
    fetchArtifact: createGovernanceArtifactFetcher({ request, contentPath }),
  });
  assert.ok(report.failures.length, JSON.stringify(report));
  assert.equal(report.failures[0]?.code, 'LOAD_DIGEST_MISMATCH');
});

test('内容路由 HTTP 404 → LOAD_ARTIFACT_UNAVAILABLE（保留服务端错误码，不回退 /skills）', async () => {
  const request = async () => respond(404, { error: { code: 'SESSION_ENTRY_NOT_FOUND', message: 'no such entry' } });
  const fetcher = createGovernanceArtifactFetcher({ request, contentPath });
  await assert.rejects(
    () => fetcher({ entry: skillEntry, sessionId: SESSION_ID }),
    (error) => {
      assert.equal(error?.code, 'LOAD_ARTIFACT_UNAVAILABLE');
      assert.match(error.message, /HTTP 404 SESSION_ENTRY_NOT_FOUND/);
      return true;
    },
  );

  const report = await fixture.load({ fetchArtifact: fetcher });
  assert.equal(report.status, 'FAILED');
  assert.equal(report.failures[0]?.code, 'LOAD_ARTIFACT_UNAVAILABLE');
  assert.equal(report.failures[0]?.entry?.type, 'SKILL');
});

test('内容路由网络/mTLS 失败 → LOAD_ARTIFACT_UNAVAILABLE（辅助失败不向主循环抛裸错误）', async () => {
  const fetcher = createGovernanceArtifactFetcher({
    request: async () => { throw new Error('control plane request timeout'); },
    contentPath,
  });
  await assert.rejects(
    () => fetcher({ entry: skillEntry, sessionId: SESSION_ID }),
    (error) => error?.code === 'LOAD_ARTIFACT_UNAVAILABLE' && /timeout/.test(error.message),
  );
});

function sessionTransport(calls, contentResponse) {
  return async (path) => {
    calls.push(path);
    if (path.endsWith('/manifest')) {
      return respond(200, { manifest: fixture.manifest }, { 'x-eaagp-manifest-digest': fixture.manifest.contentDigest });
    }
    if (path === contentPath(SESSION_ID, skillEntry.ref)) return contentResponse();
    if (path.endsWith('/ready')) {
      return respond(200, { status: 'READY', lease: { leaseId: fixture.manifest.lease.leaseId, sequence: 1, status: 'ACTIVE' } });
    }
    return respond(404, { error: { code: 'NOT_FOUND' } });
  };
}

function createNodeProtocol(request, root) {
  return createNodeSessionProtocol({
    instanceId: 'instance.e3-7',
    artifactRoot: root,
    identity: fixture.resourceKey,
    trustedKeys: fixture.trustedSessionKeys,
    nonceStore: createNonceStore(),
    resourceId: fixture.resource.resourceId,
    tenantId: fixture.resource.tenantId,
    request,
    probeConnector: fixture.probeConnector,
    applyConfig: fixture.applyConfig,
    pep: fixture.pep,
    executorVersions: { dsh: '0.2.2-rc.1', nodeAgent: '1.0.0' },
    now: fixture.now,
  });
}

test('生产接线：createNodeSessionProtocol 未显式注入时默认走内容路由，SKILL LOADED', async () => {
  const root = mkdtempSync(join(tmpdir(), 'artifact-wiring-'));
  try {
    const calls = [];
    const protocol = createNodeProtocol(sessionTransport(calls, () => respond(
      200,
      null,
      { 'x-eaagp-content-digest': fixture.artifactDigest, 'x-eaagp-entry-version': skillEntry.version },
      fixture.artifact,
    )), root);
    const result = await protocol.runSession(SESSION_ID);
    assert.equal(result.ok, true, JSON.stringify(result.preflight?.steps ?? result.loadReport?.failures ?? result));
    const skill = result.loadReport.loaded.find((item) => item.ref === skillEntry.ref);
    assert.equal(skill.status, 'LOADED');
    assert.equal(skill.digest, fixture.artifactDigest);
    assert.equal(calls.includes(contentPath(SESSION_ID, skillEntry.ref)), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('生产接线：内容路由 404 时强制 SKILL 失败 → Ready FAILED，且从未请求 /skills', async () => {
  const root = mkdtempSync(join(tmpdir(), 'artifact-wiring-'));
  try {
    const calls = [];
    const protocol = createNodeProtocol(sessionTransport(calls, () => respond(
      404,
      { error: { code: 'SESSION_ENTRY_NOT_FOUND', message: 'no such entry' } },
    )), root);
    const result = await protocol.runSession(SESSION_ID);
    assert.equal(result.ok, false);
    assert.equal(result.phase, 'load');
    assert.equal(result.errorCode, 'LOAD_ARTIFACT_UNAVAILABLE');
    assert.equal(result.evidence.result, 'FAILED');
    assert.equal(calls.includes(contentPath(SESSION_ID, skillEntry.ref)), true);
    assert.equal(calls.some((path) => path.includes('/skills')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
