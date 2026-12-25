// GAPA-R4-02 实验室装载实验（M4 前置，实验作者记录，不是验收签字）。
//
// 调用节点上与 deploy() 落盘前相同的摘要/投影门，以及 session-client 的真实验签、
// 装载和 Ready 证据路径。传输层只回放本进程签发的字节，不连接治理面，不启动 DSH，
// 不写 cordis.patch.yml，不读生产库。
//
// 运行（仓库根目录，Node 24）：
//   node .tasks/in-progress/GAPA-R4-02/lab-load-experiment.mjs
//
// 退出码 0 只表示本脚本的断言与记录完成。不表示 M4 通过，也不表示独立 QA 已签字。

import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const SCRIPT_DIR = join(import.meta.dirname, '.');
const RESULT_PATH = join(SCRIPT_DIR, 'lab-load-experiment-result.json');

if (process.env.DEPLOYMENT_ENV === 'production') {
  console.error('refusing to run: DEPLOYMENT_ENV=production');
  process.exit(2);
}

const hadDatabaseUrl = typeof process.env.DATABASE_URL === 'string' && process.env.DATABASE_URL.length > 0;
delete process.env.DATABASE_URL;
delete process.env.SESSION_RESOURCE_PRIVATE_KEY;
delete process.env.MTLS_CLIENT_CERT_FILE;
delete process.env.MTLS_CLIENT_KEY_FILE;
delete process.env.MTLS_CA_FILE;
delete process.env.RELEASE_TRUSTED_PUBLIC_KEYS;
delete process.env.RELEASE_TRUSTED_PUBLIC_KEYS_FILE;
delete process.env.SESSION_TRUSTED_PUBLIC_KEYS;
delete process.env.SESSION_TRUSTED_PUBLIC_KEYS_FILE;

const labRoot = mkdtempSync(join(tmpdir(), 'gapa-r4-02-'));
process.env.DEPLOYMENT_ENV = 'lab';
process.env.INSTANCE_ID = 'lab-r4-02';
process.env.ARTIFACT_ROOT = labRoot;
process.env.CONTROL_PLANE = 'http://127.0.0.1:9';
process.env.SESSION_PROTOCOL_ENABLED = 'false';

const {
  artifactPayload,
  assertArtifactDigest,
  assertOntologyProjectionBound,
  createLeaseRenewalManager,
  digestOf,
  dshSecurityPatch,
} = await import('../../../node-agent/node-agent.mjs');
const { READY_EVIDENCE_SCHEMA_VERSION, createNonceStore, signEnvelope } = await import('../../../node-agent/session-protocol.mjs');
const { createSessionProtocol } = await import('../../../node-agent/session-client.mjs');
const { createKey, createSessionFixture } = await import('../../../node-agent/test/session-fixtures.mjs');
const {
  ONTOLOGY_DIGEST,
  createOntologySession,
} = await import('../../../node-agent/test/ontology-fixtures.mjs');

let governance = null;
let governanceImportError = null;
try {
  governance = await import(pathToFileURL(join(SCRIPT_DIR, '../../../governance/src/compiler.ts')).href);
} catch (error) {
  governanceImportError = error?.message ?? String(error);
}

const PRESET = {
  id: 'preset-lab',
  name: '@deepseek-ai/dsh-agent-preset-registry',
  config: { default: 'role.lab' },
};
const PROVIDER = { id: 'mfg-ontology-provider', name: '@mfg/ontology-provider', config: {} };
const KNOWLEDGE = {
  assetId: 'knowledge.lab',
  assetVersionId: 'knowledge.lab@1.0.0',
  version: '1.0.0',
  digest: `sha256:${'c'.repeat(64)}`,
};
const ONTOLOGY = {
  assetId: 'ontology.erp-kitting',
  assetVersionId: 'assetv_ontology_erp_kitting_20261124',
  version: '1.0.0',
  compiledDigest: `sha256:${'a'.repeat(64)}`,
  toolRefs: ['erp.query_work_order'],
  counts: { objects: 1 },
};

const cases = [];
const notRun = [];

function filesOf(dir) {
  if (!dir) return [];
  try {
    return readdirSync(dir, { recursive: true }).map(String).sort();
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
}

function caseDir(id) {
  const dir = join(labRoot, id.replace(/[^A-Za-z0-9._-]+/g, '_'));
  mkdirSync(dir, { recursive: true });
  return dir;
}

function schemaOf(payload) {
  return payload.contentDigestSchema ?? 'eaagp.build-content-digest/v1';
}

function baseArtifact(manifest) {
  return {
    id: 'ba.lab',
    dependency_manifest: manifest,
    profile_bundle_refs: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-sdk-app'],
    compiler_version: 'dsh-compiler-0.4.0',
    runtime_version: '0.2.2-rc.1',
  };
}

function seal(artifact) {
  const payload = artifactPayload(artifact);
  return { ...artifact, content_digest: digestOf(payload) };
}

function activationGate(artifact, sink, expectedDigest) {
  const before = filesOf(sink);
  // 摘要与 release expectedDigest 比较走 deploy() 的同一函数，不再手写一份。
  // 这里仍然不调用 deploy()：deploy() 接下来会写 cordis.patch.yml 并探测 MCP，
  // activate() 还会 startRuntime。本实验没有 DSH，不能把那两步冒充成已执行。
  let checked;
  try {
    checked = assertArtifactDigest(artifact, expectedDigest);
  } catch (error) {
    error.code = String(error?.message ?? '').startsWith('release/artifact digest mismatch')
      ? 'EXPECTED_DIGEST_MISMATCH'
      : 'DIGEST_MISMATCH';
    error.filesBefore = before;
    error.filesAfter = filesOf(sink);
    throw error;
  }
  const { payload, digest } = checked;
  const bound = assertOntologyProjectionBound(artifact);
  const presetId = payload.patch.find((row) => row.name === '@deepseek-ai/dsh-agent-preset-registry')?.config?.default;
  if (typeof presetId !== 'string' || !presetId) {
    const error = new Error('artifact has no default agent preset registry entry');
    error.code = 'PRESET_MISSING';
    throw error;
  }
  const record = {
    id: artifact.id,
    digest,
    schema: schemaOf(payload),
    runtimeVersion: payload.runtimeVersion,
    presetId,
    ontologyCount: bound.length,
    ready: 'GATE_PASS',
  };
  writeFileSync(join(sink, 'lab-activation.json'), `${JSON.stringify(record)}\n`);
  return { ...record, files: filesOf(sink) };
}

function respond(status, body, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers,
    json: async () => body,
    text: async () => JSON.stringify(body ?? null),
  };
}

function manifestTransport(manifest, options = {}) {
  const calls = [];
  const request = async (path, init = {}) => {
    calls.push({ path, method: init.method ?? 'GET', body: init.body ?? null });
    const method = init.method ?? 'GET';
    if (method === 'GET' && path.endsWith('/manifest')) {
      const payload = { manifest };
      if (options.session !== undefined) payload.session = options.session;
      if (options.lease !== undefined) payload.lease = options.lease;
      return respond(200, payload, { 'x-eaagp-manifest-digest': manifest.contentDigest });
    }
    if (method === 'POST' && path.endsWith('/ready')) {
      return respond(200, {
        status: 'READY',
        lease: { leaseId: manifest.lease.leaseId, sequence: manifest.lease.sequence, status: 'ACTIVE' },
      });
    }
    return respond(404, { error: { code: 'NOT_FOUND' } });
  };
  return { request, calls };
}

function protocolFor(fixture, transport, artifactRoot) {
  return createSessionProtocol({
    request: transport.request,
    identity: fixture.resourceKey,
    trustedKeys: fixture.trustedSessionKeys,
    nonceStore: createNonceStore(),
    resourceId: fixture.resource.resourceId,
    tenantId: fixture.resource.tenantId,
    artifactRoot,
    ontologyRoot: join(artifactRoot, 'ontologies'),
    sessionBase: '/market/sessions',
    fetchArtifact: fixture.fetchArtifact,
    probeConnector: fixture.probeConnector,
    applyConfig: fixture.applyConfig,
    pep: fixture.pep,
    executorVersions: { dsh: '0.2.2-rc.1', nodeAgent: '1.0.0' },
    now: fixture.now,
  });
}

async function loadManifest(id, manifest, fixture, options = {}) {
  const sink = caseDir(id);
  const transport = manifestTransport(manifest, options);
  const result = await protocolFor(fixture, transport, sink).runSession(manifest.sessionId);
  const post = transport.calls.find((call) => call.method === 'POST');
  return {
    sink,
    transport,
    result,
    posted: post?.body ? JSON.parse(post.body) : null,
    files: filesOf(sink),
  };
}

function codeOf(error) {
  return error?.code ?? null;
}

async function expectReject(fn, code) {
  try {
    await fn();
  } catch (error) {
    if (code !== undefined) assert.equal(error?.code ?? null, code, error?.message ?? String(error));
    return {
      code: error?.code ?? null,
      message: error?.message ?? String(error),
      filesAfter: error?.filesAfter ?? null,
    };
  }
  throw new Error(`expected ${code ?? 'a rejection'}, but the call returned`);
}

async function runCase(id, fn) {
  try {
    const detail = await fn();
    cases.push({ id, ok: true, ...detail });
  } catch (error) {
    cases.push({
      id,
      ok: false,
      code: codeOf(error),
      message: error?.message ?? String(error),
    });
  }
}

function governanceDigest(artifact) {
  return governance.digestContent(governance.buildArtifactContentDigestPayload(artifact));
}

const v1 = seal(baseArtifact({ patch: [PRESET] }));
const v2 = seal(baseArtifact({
  patch: [PRESET],
  contentDigestSchema: 'eaagp.build-content-digest/v2',
  knowledge: [KNOWLEDGE],
}));
const v3 = seal(baseArtifact({
  patch: [PRESET, PROVIDER],
  contentDigestSchema: 'eaagp.build-content-digest/v3',
  ontologies: [ONTOLOGY],
}));

await runCase('artifact-v1-gate', async () => {
  const sink = caseDir('artifact-v1-gate');
  const gate = activationGate(v1, sink);
  assert.equal(gate.schema, 'eaagp.build-content-digest/v1');
  assert.equal(gate.digest, v1.content_digest);
  assert.equal(gate.runtimeVersion, '0.2.2-rc.1');
  assert.equal(gate.ontologyCount, 0);
  assert.equal(gate.ready, 'GATE_PASS');
  assert.deepEqual(gate.files, ['lab-activation.json']);
  return {
    expect: 'pass',
    summary: 'v1 payload digest matches the sealed artifact and the gate wrote one activation record',
    digest: gate.digest,
    schema: gate.schema,
    runtimeVersion: gate.runtimeVersion,
    ready: gate.ready,
    files: gate.files,
  };
});

await runCase('artifact-v2-gate', async () => {
  const sink = caseDir('artifact-v2-gate');
  const gate = activationGate(v2, sink);
  assert.equal(gate.schema, 'eaagp.build-content-digest/v2');
  assert.equal(gate.digest, v2.content_digest);
  assert.equal(gate.ontologyCount, 0);
  assert.deepEqual(artifactPayload(v2).knowledge, [KNOWLEDGE]);
  assert.notEqual(gate.digest, v1.content_digest);
  return {
    expect: 'pass',
    summary: 'v2 payload includes the knowledge dependency and its digest differs from v1',
    digest: gate.digest,
    schema: gate.schema,
    runtimeVersion: gate.runtimeVersion,
    ready: gate.ready,
    files: gate.files,
  };
});

await runCase('artifact-v3-gate', async () => {
  const sink = caseDir('artifact-v3-gate');
  const gate = activationGate(v3, sink);
  assert.equal(gate.schema, 'eaagp.build-content-digest/v3');
  assert.equal(gate.digest, v3.content_digest);
  assert.equal(gate.ontologyCount, 1);
  assert.deepEqual(artifactPayload(v3).ontologies, [{
    assetId: ONTOLOGY.assetId,
    assetVersionId: ONTOLOGY.assetVersionId,
    version: ONTOLOGY.version,
    compiledDigest: ONTOLOGY.compiledDigest,
  }]);
  assert.notEqual(gate.digest, v2.content_digest);
  return {
    expect: 'pass',
    summary: 'v3 payload binds the ontology projection and matches the single provider row',
    digest: gate.digest,
    schema: gate.schema,
    runtimeVersion: gate.runtimeVersion,
    ready: gate.ready,
    ontologyCount: gate.ontologyCount,
    files: gate.files,
  };
});

await runCase('artifact-v3-gate-expected-digest-match', async () => {
  const sink = caseDir('artifact-v3-gate-expected-digest');
  const gate = activationGate(v3, sink, v3.content_digest);
  assert.equal(gate.digest, v3.content_digest);
  assert.equal(gate.ready, 'GATE_PASS');
  assert.deepEqual(gate.files, ['lab-activation.json']);
  return {
    expect: 'pass',
    summary: 'activationGate accepts a matching expectedDigest via the same assertArtifactDigest used by deploy()',
    digest: gate.digest,
    expectedDigest: v3.content_digest,
    schema: gate.schema,
    ready: gate.ready,
    files: gate.files,
  };
});

await runCase('reject-expected-digest-mismatch', async () => {
  const sink = caseDir('reject-expected-digest-mismatch');
  const wrong = `sha256:${'f'.repeat(64)}`;
  assert.notEqual(wrong, v3.content_digest);
  const rejected = await expectReject(
    () => activationGate(v3, sink, wrong),
    'EXPECTED_DIGEST_MISMATCH',
  );
  assert.match(rejected.message, /^release\/artifact digest mismatch:/);
  assert.match(rejected.message, new RegExp(wrong));
  assert.match(rejected.message, new RegExp(v3.content_digest));
  assert.deepEqual(filesOf(sink), []);
  assert.deepEqual(rejected.filesAfter, []);
  return {
    expect: 'reject',
    summary: 'a mismatched expectedDigest is rejected before any activation record is written',
    ...rejected,
    files: filesOf(sink),
  };
});

await runCase('reject-content-digest-tamper-before-expected-digest', async () => {
  const sink = caseDir('reject-content-digest-tamper-before-expected');
  const tampered = structuredClone(v3);
  tampered.content_digest = `sha256:${'0'.repeat(64)}`;
  const rejected = await expectReject(
    () => activationGate(tampered, sink, tampered.content_digest),
    'DIGEST_MISMATCH',
  );
  assert.match(rejected.message, /^digest mismatch:/);
  assert.deepEqual(filesOf(sink), []);
  return {
    expect: 'reject',
    summary: 'a tampered content_digest is rejected before expectedDigest comparison and writes nothing',
    ...rejected,
    files: filesOf(sink),
  };
});

await runCase('security-patch-does-not-change-signed-digest', async () => {
  const signed = artifactPayload(v3);
  const security = dshSecurityPatch();
  assert.equal(security.length, 7);
  const signedIds = new Set((signed.patch ?? []).map((row) => row.id));
  assert.equal([...signedIds].some((id) => security.some((row) => row.id === id)), false);
  assert.equal(digestOf(signed), v3.content_digest);
  return {
    expect: 'observe',
    summary: 'the seven local security rows are outside artifactPayload, so they do not change the signed digest',
    digest: v3.content_digest,
    securityRows: security.map((row) => row.id),
    cordisPatch: 'NOT RUN in this gate-only script; deploy() cordis.patch.yml evidence is in .tasks/in-progress/AC-M4-R4-02/',
  };
});

if (!governance) {
  notRun.push({
    id: 'governance-compiler-parity',
    reason: 'governance/src/compiler.ts could not be imported in this process',
    error: governanceImportError,
    ci: 'On WSL c1test, ext4, Node 24, UTF-8: cd governance && node --import tsx --test test/r4-01-ontology-digest.test.mjs',
  });
} else {
  await runCase('governance-compiler-parity', async () => {
    const digests = {
      v1: governanceDigest(v1),
      v2: governanceDigest(v2),
      v3: governanceDigest(v3),
    };
    assert.equal(digests.v1, v1.content_digest);
    assert.equal(digests.v2, v2.content_digest);
    assert.equal(digests.v3, v3.content_digest);
    const tampered = structuredClone(v3);
    tampered.dependency_manifest.ontologies[0].compiledDigest = `sha256:${'d'.repeat(64)}`;
    assert.notEqual(governanceDigest(tampered), v3.content_digest);
    let unbound = null;
    try {
      governance.assertArtifactOntologyProjection({
        ...v1,
        dependency_manifest: { ...v1.dependency_manifest, ontologies: [ONTOLOGY] },
      });
    } catch (error) {
      unbound = error?.code ?? null;
    }
    assert.equal(unbound, 'ARTIFACT_ONTOLOGY_PROJECTION_UNBOUND');
    return {
      expect: 'pass',
      summary: 'governance compiler digest matches the node payload for v1, v2 and v3',
      digests,
      unbound,
    };
  });
}

notRun.push({
  id: 'governance-release-manifest-verify',
  reason: 'This gate-only script does not import the governance package graph. verifyReleaseManifest lives in governance/src/asset-production.ts and is exercised by the dedicated Node 24 governance test evidence in .tasks/in-progress/AC-M4-R4-02/.',
  ci: 'Node 24 CI job / local: cd governance && node --import tsx --test test/skill-manifest.test.mjs',
});
notRun.push({
  id: 'dsh-process-and-cordis-patch',
  reason: 'This gate-only script stops at activationGate and does not call deploy()/startRuntime(), so it writes neither cordis.patch.yml nor active.json and starts no DSH process. Real deploy()/cordis.patch.yml and isolated real-DSH receipt reconciliation are covered by .tasks/in-progress/AC-M4-R4-02/.',
  ci: 'node .tasks/in-progress/AC-M4-R4-02/lab-deploy-dsh-receipt.mjs (isolated DSH_HOME inside the workspace; real .dsh untouched)',
});
notRun.push({
  id: 'governance-http-mtls-e03',
  reason: 'No governance server was started by this script. The Ready POST is answered by the in-process lab transport, which is not E-03. Governance HTTP/mTLS E-03 evidence is collected separately in .tasks/in-progress/AC-M4-R4-02/.',
  ci: 'Node 24 CI job + local: governance deliv-* tests and npm run test:mtls',
});

async function sessionPass(id, manifest, fixture) {
  const loaded = await loadManifest(id, manifest, fixture);
  assert.equal(loaded.result.ok, true, JSON.stringify({
    phase: loaded.result.phase,
    errorCode: loaded.result.errorCode,
    preflight: loaded.result.preflight?.errorCode ?? null,
    load: loaded.result.loadReport?.status ?? null,
  }));
  assert.equal(loaded.result.phase, 'submitted');
  assert.equal(loaded.result.loadReport.status, 'READY');
  assert.equal(loaded.result.evidence.sessionManifestDigest, manifest.contentDigest);
  assert.equal(loaded.result.evidence.schemaVersion, READY_EVIDENCE_SCHEMA_VERSION);
  assert.equal(loaded.result.evidence.result, 'READY');
  assert.deepEqual(
    loaded.transport.calls.map((call) => call.method),
    ['GET', 'POST'],
  );
  assert.equal(loaded.posted.sessionManifestDigest, manifest.contentDigest);
  assert.equal(loaded.posted.result, 'READY');
  return loaded;
}

await runCase('session-manifest-v1-load', async () => {
  const fixture = createSessionFixture();
  const loaded = await sessionPass('session-manifest-v1-load', fixture.manifest, fixture);
  assert.equal(fixture.manifest.schemaVersion, 'eaagp.session-manifest/v1');
  assert.equal(fixture.manifest.signingKeyId, fixture.manifest.signature.keyId);
  return {
    expect: 'pass',
    summary: 'v1 SessionManifest verified, loaded, and submitted local Ready evidence',
    schema: fixture.manifest.schemaVersion,
    digest: fixture.manifest.contentDigest,
    loadStatus: loaded.result.loadReport.status,
    readyResult: loaded.result.evidence.result,
    phase: loaded.result.phase,
    calls: loaded.transport.calls.map((call) => call.method),
    files: loaded.files,
  };
});

await runCase('session-manifest-v2-load', async () => {
  const fixture = createSessionFixture();
  const manifest = fixture.signManifest({
    ...fixture.manifest,
    schemaVersion: 'eaagp.session-manifest/v2',
  });
  const loaded = await sessionPass('session-manifest-v2-load', manifest, fixture);
  assert.equal(manifest.schemaVersion, 'eaagp.session-manifest/v2');
  assert.match(manifest.signature.signedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.equal(manifest.signingKeyId, manifest.signature.keyId);
  return {
    expect: 'pass',
    summary: 'v2 SessionManifest binds signedAt, then loads and submits local Ready evidence',
    schema: manifest.schemaVersion,
    digest: manifest.contentDigest,
    signedAt: manifest.signature.signedAt,
    loadStatus: loaded.result.loadReport.status,
    readyResult: loaded.result.evidence.result,
    phase: loaded.result.phase,
    calls: loaded.transport.calls.map((call) => call.method),
  };
});

await runCase('ontology-entry-load', async () => {
  const session = createOntologySession();
  const loaded = await sessionPass('ontology-entry-load', session.manifest, session);
  const ontology = loaded.result.loadReport.ontologies.find((item) => item.ref === 'ontology.erp-kitting');
  assert.ok(ontology, 'ontology entry was not loaded');
  assert.equal(ontology.status, 'LOADED');
  assert.equal(ontology.digest, ONTOLOGY_DIGEST);
  assert.equal(ontology.schemaVersion, 'eaagp.ontology/v1');
  assert.equal(ontology.version, '0.1.0');
  assert.ok(loaded.files.some((file) => file.includes('ontology.erp-kitting')));
  return {
    expect: 'pass',
    summary: 'compiled ontology bytes loaded at the signed digest and schema',
    digest: ontology.digest,
    schema: ontology.schemaVersion,
    version: ontology.version,
    status: ontology.status,
    readyResult: loaded.result.evidence.result,
    files: loaded.files,
  };
});

await runCase('reject-signing-key-mismatch', async () => {
  const fixture = createSessionFixture();
  const other = createKey();
  const mismatched = {
    ...fixture.manifest,
    signature: signEnvelope(
      'session-manifest',
      fixture.manifest.schemaVersion,
      fixture.manifest.contentDigest,
      other,
    ),
  };
  const sink = caseDir('reject-signing-key-mismatch');
  const before = filesOf(sink);
  const transport = manifestTransport(mismatched);
  const protocol = createSessionProtocol({
    request: transport.request,
    identity: fixture.resourceKey,
    trustedKeys: [
      ...fixture.trustedSessionKeys,
      { keyId: other.keyId, publicKey: other.publicKey },
    ],
    nonceStore: createNonceStore(),
    resourceId: fixture.resource.resourceId,
    tenantId: fixture.resource.tenantId,
    artifactRoot: sink,
    fetchArtifact: fixture.fetchArtifact,
    probeConnector: fixture.probeConnector,
    applyConfig: fixture.applyConfig,
    pep: fixture.pep,
    executorVersions: { dsh: '0.2.2-rc.1', nodeAgent: '1.0.0' },
    now: fixture.now,
  });
  const rejected = await expectReject(() => protocol.runSession(mismatched.sessionId), 'SM_SIGNING_KEY_MISMATCH');
  assert.deepEqual(transport.calls.map((call) => call.method), ['GET']);
  assert.deepEqual(filesOf(sink), before);
  return {
    expect: 'reject',
    summary: 'body signingKeyId disagrees with signature.keyId; load did not start and no Ready was posted',
    ...rejected,
    calls: transport.calls.map((call) => call.method),
    files: filesOf(sink),
  };
});

await runCase('reject-ontology-projection-tamper', async () => {
  const sink = caseDir('reject-ontology-projection-tamper');
  const tampered = structuredClone(v3);
  tampered.dependency_manifest.ontologies[0].compiledDigest = `sha256:${'d'.repeat(64)}`;
  const rejected = await expectReject(() => activationGate(tampered, sink), 'DIGEST_MISMATCH');
  assert.deepEqual(filesOf(sink), []);
  assert.deepEqual(rejected.filesAfter, []);
  return {
    expect: 'reject',
    summary: 'replacing compiledDigest changes the payload digest and the gate writes nothing',
    ...rejected,
    files: filesOf(sink),
  };
});

await runCase('reject-legacy-ontology-projection', async () => {
  const sink = caseDir('reject-legacy-ontology-projection');
  const legacy = structuredClone(v1);
  legacy.dependency_manifest = { ...legacy.dependency_manifest, ontologies: [ONTOLOGY] };
  legacy.content_digest = digestOf(artifactPayload(legacy));
  const rejected = await expectReject(() => activationGate(legacy, sink), undefined);
  assert.match(rejected.message, /rebuild as eaagp\.build-content-digest\/v3/);
  assert.deepEqual(filesOf(sink), []);
  return {
    expect: 'reject',
    summary: 'a v1 artifact with a non-empty ontology projection is fail-closed before any write',
    message: rejected.message,
    files: filesOf(sink),
  };
});

await runCase('reject-provider-row-mismatch', async () => {
  const missing = seal(baseArtifact({
    patch: [PRESET],
    contentDigestSchema: 'eaagp.build-content-digest/v3',
    ontologies: [ONTOLOGY],
  }));
  const duplicated = seal(baseArtifact({
    patch: [PRESET, PROVIDER, PROVIDER],
    contentDigestSchema: 'eaagp.build-content-digest/v3',
    ontologies: [ONTOLOGY],
  }));
  const missingDir = caseDir('reject-provider-missing');
  const duplicatedDir = caseDir('reject-provider-duplicated');
  const missingError = await expectReject(() => activationGate(missing, missingDir), undefined);
  const duplicatedError = await expectReject(() => activationGate(duplicated, duplicatedDir), undefined);
  assert.match(missingError.message, /exactly one signed/);
  assert.match(duplicatedError.message, /exactly one signed/);
  assert.deepEqual(filesOf(missingDir), []);
  assert.deepEqual(filesOf(duplicatedDir), []);
  return {
    expect: 'reject',
    summary: 'zero or two ontology-provider rows are rejected and no activation record is written',
    missing: missingError.message,
    duplicated: duplicatedError.message,
  };
});

await runCase('reject-v2-signedAt-tamper', async () => {
  const fixture = createSessionFixture();
  const manifest = fixture.signManifest({
    ...fixture.manifest,
    schemaVersion: 'eaagp.session-manifest/v2',
  });
  const tampered = {
    ...manifest,
    signature: { ...manifest.signature, signedAt: '2020-01-01T00:00:00.000Z' },
  };
  const sink = caseDir('reject-v2-signedAt-tamper');
  const transport = manifestTransport(tampered);
  const rejected = await expectReject(
    () => protocolFor(fixture, transport, sink).runSession(tampered.sessionId),
    'SM_SIGNATURE_INVALID',
  );
  assert.deepEqual(transport.calls.map((call) => call.method), ['GET']);
  assert.deepEqual(filesOf(sink), []);
  return {
    expect: 'reject',
    summary: 'replacing v2 signedAt invalidates the signature before load or Ready',
    ...rejected,
    calls: transport.calls.map((call) => call.method),
    files: filesOf(sink),
  };
});

await runCase('observe-v1-signedAt-unbound', async () => {
  const fixture = createSessionFixture();
  const tampered = {
    ...fixture.manifest,
    signature: { ...fixture.manifest.signature, signedAt: '2020-01-01T00:00:00.000Z' },
  };
  const loaded = await sessionPass('observe-v1-signedAt-unbound', tampered, fixture);
  return {
    expect: 'observe',
    summary: 'ADR-0025 leaves stored v1 signedAt outside the signature. Replacing it still verifies. This is not a v2 pass.',
    schema: tampered.schemaVersion,
    signedAt: tampered.signature.signedAt,
    loadStatus: loaded.result.loadReport.status,
    phase: loaded.result.phase,
  };
});

function outerSession(manifest, leaseOverrides = {}, sessionOverrides = {}) {
  return {
    sessionId: manifest.sessionId,
    tenantId: manifest.tenantId,
    status: 'MANIFEST_READY',
    sessionManifestDigest: manifest.contentDigest,
    revocationEpoch: manifest.revocationEpoch,
    manifestStatus: 'ACTIVE',
    lease: {
      leaseId: manifest.lease.leaseId,
      nonce: manifest.lease.nonce,
      sequence: manifest.lease.sequence,
      status: 'ISSUED',
      ...leaseOverrides,
    },
    ...sessionOverrides,
  };
}

await runCase('reject-outer-lease-copy', async () => {
  const fixture = createSessionFixture();
  const outcomes = [];
  for (const [name, session] of [
    ['leaseId', outerSession(fixture.manifest, { leaseId: 'lease.attacker' })],
    ['nonce', outerSession(fixture.manifest, { nonce: 'nonce.attacker' })],
    ['tenantId', outerSession(fixture.manifest, {}, { tenantId: 'tenant-attacker' })],
    ['digest', outerSession(fixture.manifest, {}, { sessionManifestDigest: `sha256:${'e'.repeat(64)}` })],
  ]) {
    const sink = caseDir(`reject-outer-${name}`);
    const transport = manifestTransport(fixture.manifest, { session });
    const rejected = await expectReject(
      () => protocolFor(fixture, transport, sink).runSession(fixture.manifest.sessionId),
      'SES_OUTER_COPY_MISMATCH',
    );
    assert.deepEqual(transport.calls.map((call) => call.method), ['GET']);
    assert.deepEqual(filesOf(sink), []);
    outcomes.push({ name, code: rejected.code, calls: ['GET'], files: [] });
  }
  return {
    expect: 'reject',
    summary: 'tampered outer session or lease fields fail closed before load and Ready',
    outcomes,
  };
});

function discoveryManager(fixture, payload) {
  const calls = [];
  const request = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method ?? 'GET' });
    return respond(200, payload);
  };
  const manager = createLeaseRenewalManager({
    request,
    control: 'http://127.0.0.1:9/api/v1',
    instanceId: 'lab-r4-02',
    now: () => Date.parse(fixture.now),
    logger: { log() {}, warn() {}, error() {} },
    trustedKeys: fixture.trustedSessionKeys,
    resourceId: fixture.resource.resourceId,
    tenantId: fixture.resource.tenantId,
  });
  return { manager, calls };
}

await runCase('lease-discovery-binds-signed-manifest', async () => {
  const fixture = createSessionFixture();
  const { manager, calls } = discoveryManager(fixture, {
    manifest: fixture.manifest,
    session: { lease: outerSession(fixture.manifest).lease },
  });
  const tracked = await manager.resolveLeaseForSession(fixture.manifest.sessionId);
  assert.equal(tracked.leaseId, fixture.manifest.lease.leaseId);
  assert.equal(manager.leases.size, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls.some((call) => call.method === 'POST'), false);
  return {
    expect: 'pass',
    summary: 'lease discovery tracks the outer lease only after it matches the signed leaseId and nonce',
    leaseId: tracked.leaseId,
    tracked: manager.leases.size,
    calls: calls.map((call) => call.method),
  };
});

await runCase('reject-missing-nonce-and-leaseId', async () => {
  const fixture = createSessionFixture();
  const missingNonce = discoveryManager(fixture, {
    manifest: fixture.manifest,
    lease: { ...outerSession(fixture.manifest).lease, nonce: undefined },
  });
  const nonceRejected = await expectReject(
    () => missingNonce.manager.resolveLeaseForSession(fixture.manifest.sessionId),
    'LEASE_MANIFEST_MISMATCH',
  );
  assert.equal(missingNonce.manager.leases.size, 0);

  const missingLeaseId = discoveryManager(fixture, {
    manifest: fixture.manifest,
    lease: { nonce: fixture.manifest.lease.nonce, sequence: 1, status: 'ACTIVE' },
  });
  const leaseRejected = await expectReject(
    () => missingLeaseId.manager.resolveLeaseForSession(fixture.manifest.sessionId),
    'LEASE_NOT_FOUND',
  );
  assert.equal(missingLeaseId.manager.leases.size, 0);

  const signed = createSessionFixture();
  const stripped = signed.signManifest({
    ...signed.manifest,
    lease: { ...signed.manifest.lease, nonce: '' },
  });
  const sink = caseDir('reject-signed-nonce-missing');
  const transport = manifestTransport(stripped);
  const loadRejected = await expectReject(
    () => protocolFor(signed, transport, sink).runSession(stripped.sessionId),
    'SM_NONCE_REPLAYED',
  );
  assert.deepEqual(transport.calls.map((call) => call.method), ['GET']);
  assert.deepEqual(filesOf(sink), []);

  const mismatch = createSessionFixture();
  const mismatchSink = caseDir('reject-load-nonce-mismatch');
  let mismatchCode = null;
  try {
    await mismatch.load({ artifactRoot: mismatchSink, expectedNonce: 'nonce.not-the-signed-one' });
  } catch (error) {
    mismatchCode = error?.code ?? null;
    assert.equal(mismatchCode, 'SM_NONCE_MISMATCH');
  }
  assert.equal(mismatchCode, 'SM_NONCE_MISMATCH');
  assert.deepEqual(filesOf(mismatchSink), []);

  return {
    expect: 'reject',
    summary: 'missing outer nonce, missing leaseId, empty signed nonce, and a load nonce mismatch leave no lease and no files',
    outerNonce: nonceRejected.code,
    outerLeaseId: leaseRejected.code,
    signedNonce: loadRejected.code,
    loadNonce: mismatchCode,
    trackedAfterReject: missingNonce.manager.leases.size + missingLeaseId.manager.leases.size,
  };
});

const failed = cases.filter((item) => item.ok !== true);
const report = {
  experimentId: 'GAPA-R4-02-LOAD-20261212',
  role: 'experiment-author',
  m4Pass: false,
  qaSignoff: false,
  productionTouched: false,
  baseline: 'feat/eaagp001-ontology-skill',
  environment: {
    deploymentEnv: process.env.DEPLOYMENT_ENV,
    node: process.version,
    platform: process.platform,
    instanceId: process.env.INSTANCE_ID,
    controlPlane: process.env.CONTROL_PLANE,
    labRoot,
    hadDatabaseUrl,
    databaseUrlUsed: false,
    governanceCompilerImported: Boolean(governance),
  },
  notRun,
  cases,
  summary: {
    total: cases.length,
    passed: cases.filter((item) => item.ok).length,
    failed: failed.length,
  },
};

writeFileSync(RESULT_PATH, `${JSON.stringify(report, null, 2)}\n`);
rmSync(labRoot, { recursive: true, force: true });

for (const item of cases) {
  const mark = item.ok ? 'PASS' : 'FAIL';
  console.log(`${mark} ${item.id} ${item.summary ?? item.message ?? ''}`);
}
for (const item of notRun) {
  console.log(`NOT RUN ${item.id}`);
}
console.log(`result ${RESULT_PATH}`);
console.log(`summary ${report.summary.passed}/${report.summary.total} failed ${report.summary.failed}`);

if (failed.length) process.exit(1);
