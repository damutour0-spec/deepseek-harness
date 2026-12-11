// Ready 证据构造 + 节点侧 11 步预检（与治理面 validateReadyEvidence 对应）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { bodyDigest, verifyEnvelope } from '../session-protocol.mjs';
import {
  assertReadyEvidencePassed,
  buildPepEvidence,
  buildReadyEvidence,
  validateReadyEvidenceLocal,
} from '../session-ready.mjs';
import { createSessionFixture, createKey } from './session-fixtures.mjs';

const fixture = createSessionFixture();

function sessionOf(overrides = {}) {
  return {
    sessionId: fixture.manifest.sessionId,
    tenantId: fixture.manifest.tenantId,
    status: 'LOADING',
    sessionManifestDigest: fixture.manifest.contentDigest,
    revocationEpoch: fixture.manifest.revocationEpoch,
    lease: {
      leaseId: fixture.manifest.lease.leaseId,
      nonce: fixture.manifest.lease.nonce,
      sequence: fixture.manifest.lease.sequence,
      status: 'ISSUED',
    },
    manifestStatus: 'ACTIVE',
    grant: fixture.grant,
    resource: fixture.resource,
    ...overrides,
  };
}

async function prepared(loadOptions = {}, evidenceOptions = {}) {
  const loadReport = await fixture.load(loadOptions);
  const evidence = fixture.buildEvidence(loadReport, evidenceOptions);
  return { loadReport, evidence, session: sessionOf() };
}

function preflight(evidence, session, overrides = {}) {
  return validateReadyEvidenceLocal({
    evidence,
    session,
    manifest: fixture.manifest,
    resource: fixture.resource,
    grant: fixture.grant,
    manifestStatus: session?.manifestStatus ?? 'ACTIVE',
    trustedKeys: fixture.trustedResourceKeys,
    now: fixture.now,
    usedNonces: [],
    readyTimeoutSeconds: 120,
    ...overrides,
  });
}

function step(result, number) {
  return result.steps.find((entry) => entry.step === number);
}

test('Ready 证据：绑定 manifest/lease/resource，签名可用资源身份公钥验证', async () => {
  const { loadReport, evidence } = await prepared();
  assert.equal(evidence.schemaVersion, 'eaagp.ready-evidence/v1');
  assert.equal(evidence.sessionId, fixture.manifest.sessionId);
  assert.equal(evidence.sessionManifestId, fixture.manifest.sessionManifestId);
  assert.equal(evidence.sessionManifestDigest, fixture.manifest.contentDigest);
  assert.deepEqual(evidence.lease, {
    leaseId: fixture.manifest.lease.leaseId,
    nonce: fixture.manifest.lease.nonce,
    sequence: fixture.manifest.lease.sequence,
  });
  assert.equal(evidence.tenantId, fixture.manifest.tenantId);
  assert.equal(evidence.resource.attestationDigest, fixture.manifest.resource.attestationDigest);
  assert.equal(evidence.resource.nodeKeyId, fixture.resourceKey.keyId);
  assert.equal(evidence.result, 'READY');
  assert.equal(evidence.loaded.length, loadReport.loaded.length);
  assert.equal(evidence.runtimeConfigApplied.applied, true);
  assert.equal(evidence.signature.purpose, 'ready-evidence');
  assert.equal(verifyEnvelope(
    evidence.signature,
    'ready-evidence',
    'eaagp.ready-evidence/v1',
    bodyDigest(evidence),
    fixture.trustedResourceKeys,
  ), true);
});

test('Ready 预检：11 步全部通过，Lease 激活标记为服务端权威', async () => {
  const { evidence, session } = await prepared();
  const result = preflight(evidence, session);
  assert.equal(result.ok, true, JSON.stringify(result.steps));
  assert.equal(result.status, 'READY');
  assert.equal(result.computedResult, 'READY');
  assert.equal(result.declaredResult, 'READY');
  assert.equal(result.errorCode, null);
  assert.deepEqual(result.steps.map((entry) => entry.step), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.ok(result.steps.every((entry) => entry.passed === true));
  assert.deepEqual(result.delegatedSteps, [11]);
  assert.equal(step(result, 11).delegated, true);
  assert.equal(assertReadyEvidencePassed(result), result);
});

test('Ready 预检：缺 attestation/Grant 权威快照时第 4/10 步委托 E-03，其余仍本地校验', async () => {
  const { evidence, session } = await prepared();
  const result = preflight(evidence, session, { resource: null, grant: null });
  assert.equal(result.ok, true);
  assert.deepEqual(result.delegatedSteps, [4, 10, 11]);
  assert.equal(step(result, 4).delegated, true);
  assert.equal(step(result, 10).delegated, true);
});

test('Ready 预检：强制项未 LOADED → READY_MANDATORY_MISSING', async () => {
  const { evidence, session } = await prepared();
  const broken = structuredClone(evidence);
  broken.loaded.find((record) => record.type === 'SKILL').status = 'FAILED';
  broken.signature = fixture.reSignEvidence(broken).signature;
  const result = preflight(broken, session);
  assert.equal(result.ok, false);
  assert.equal(result.errorCode, 'READY_MANDATORY_MISSING');
  assert.equal(step(result, 5).passed, false);
  assert.ok(result.steps.slice(5).every((entry) => entry.skipped === true));
});

test('Ready 预检：loaded[] 出现 Manifest 之外的条目 → READY_LOADED_UNKNOWN_ENTRY', async () => {
  const { evidence, session } = await prepared();
  const broken = structuredClone(evidence);
  broken.loaded.push({ type: 'TOOL', ref: 'tool.extra', version: '1', digest: 'sha256:' + '0'.repeat(64), status: 'LOADED' });
  broken.signature = fixture.reSignEvidence(broken).signature;
  assert.equal(preflight(broken, session).errorCode, 'READY_LOADED_UNKNOWN_ENTRY');
});

test('Ready 预检：可选失败未显式 degraded → READY_OPTIONAL_UNDECLARED（禁止隐瞒）', async () => {
  const { evidence, session } = await prepared({ probeConnector: async () => ({ status: 'DISCONNECTED' }) });
  assert.equal(evidence.result, 'DEGRADED');
  const broken = structuredClone(evidence);
  broken.degraded = [];
  broken.signature = fixture.reSignEvidence(broken).signature;
  const result = preflight(broken, session);
  assert.equal(result.ok, false);
  assert.equal(result.errorCode, 'READY_OPTIONAL_UNDECLARED');
});

test('Ready 预检：PEP 执行点未覆盖工具模式 → READY_PEP_NOT_INSTALLED', async () => {
  const { loadReport } = await prepared();
  const evidence = fixture.buildEvidence(loadReport, {
    pep: { ...fixture.pep, enforcementPoints: ['LOCAL_PEP'] },
  });
  const result = preflight(evidence, sessionOf());
  assert.equal(result.ok, false);
  assert.equal(result.errorCode, 'READY_PEP_NOT_INSTALLED');

  const noGuard = fixture.buildEvidence(loadReport, { pep: buildPepEvidence(null) });
  assert.equal(preflight(noGuard, sessionOf()).errorCode, 'READY_PEP_NOT_INSTALLED');
});

test('Ready 预检：runtimeConfig 未应用 / executor 版本不符 → READY_RUNTIME_CONFIG_FAILED / READY_EXECUTOR_UNSUPPORTED', async () => {
  const { loadReport } = await prepared();
  const notApplied = fixture.buildEvidence(loadReport, { runtimeConfigApplied: { applied: false } });
  assert.equal(preflight(notApplied, sessionOf()).errorCode, 'READY_RUNTIME_CONFIG_FAILED');

  const unsupported = fixture.buildEvidence(loadReport, { executorVersions: { dsh: '0.1.0' } });
  const result = preflight(unsupported, sessionOf(), {
    runtimeRequirements: { minRuntimeVersion: '0.2.1', maxRuntimeVersion: '0.3.0' },
  });
  assert.equal(result.errorCode, 'READY_EXECUTOR_UNSUPPORTED');

  assert.throws(
    () => buildReadyEvidence({ manifest: fixture.manifest, loadReport, identity: fixture.resourceKey, executorVersions: {} }),
    (error) => error?.code === 'READY_EXECUTOR_UNSUPPORTED',
  );
});

test('Ready 预检：装载超时与时钟偏差 → READY_TIMEOUT / READY_CLOCK_SKEW', async () => {
  const slow = await fixture.load({ durationMs: 130_000 });
  const slowEvidence = fixture.buildEvidence(slow);
  assert.equal(preflight(slowEvidence, sessionOf()).errorCode, 'READY_TIMEOUT');

  const { loadReport } = await prepared();
  const skewed = fixture.buildEvidence(loadReport, { clockSkewMs: 61_000 });
  assert.equal(preflight(skewed, sessionOf()).errorCode, 'READY_CLOCK_SKEW');
});

test('Ready 预检：FAILED 结果与声明不一致分别拒绝', async () => {
  const { loadReport } = await prepared();
  const failedReport = { ...loadReport, status: 'FAILED', failures: [{ code: 'LOAD_FAKE' }] };
  const failedEvidence = fixture.buildEvidence(failedReport);
  assert.equal(failedEvidence.result, 'FAILED');
  assert.equal(preflight(failedEvidence, sessionOf()).errorCode, 'READY_EVIDENCE_FAILED');

  const mismatch = structuredClone(fixture.buildEvidence(loadReport));
  mismatch.result = 'DEGRADED';
  mismatch.signature = fixture.reSignEvidence(mismatch).signature;
  assert.equal(preflight(mismatch, sessionOf()).errorCode, 'READY_RESULT_MISMATCH');

  const invalid = structuredClone(mismatch);
  invalid.result = 'ALMOST';
  invalid.signature = fixture.reSignEvidence(invalid).signature;
  assert.equal(preflight(invalid, sessionOf()).errorCode, 'READY_RESULT_INVALID');
});

test('Ready 预检：DD-31 策略可禁止 DEGRADED 进入 ACTIVE', async () => {
  const { evidence, session } = await prepared({ probeConnector: async () => ({ status: 'DISCONNECTED' }) });
  assert.equal(evidence.result, 'DEGRADED');
  assert.equal(preflight(evidence, session).ok, true);
  assert.equal(preflight(evidence, session, { allowDegradedReady: false }).errorCode, 'READY_DEGRADED_FORBIDDEN');
});

test('Ready 预检：nonce 重放、会话绑定/撤销 → READY_REPLAY / READY_MANIFEST_MISMATCH / READY_SESSION_REVOKED', async () => {
  const { evidence, session } = await prepared();
  assert.equal(preflight(evidence, session, { usedNonces: [fixture.manifest.lease.nonce] }).errorCode, 'READY_REPLAY');

  const wrongDigest = sessionOf({ sessionManifestDigest: 'sha256:' + '0'.repeat(64) });
  assert.equal(preflight(evidence, wrongDigest).errorCode, 'READY_MANIFEST_MISMATCH');

  const revoked = sessionOf({ revocationEpoch: fixture.manifest.revocationEpoch + 1 });
  assert.equal(preflight(evidence, revoked).errorCode, 'READY_SESSION_REVOKED');

  const superseded = sessionOf({ manifestStatus: 'SUPERSEDED' });
  assert.equal(preflight(evidence, superseded).errorCode, 'SM_SUPERSEDED');
});

test('Ready 预检：签名密钥不是本资源身份 → READY_SIGNATURE_INVALID', async () => {
  const { evidence, session } = await prepared();
  const foreignKey = createKey();
  const forged = fixture.reSignWithKey(evidence, foreignKey);
  const result = preflight(forged, session);
  assert.equal(result.ok, false);
  assert.equal(result.errorCode, 'READY_SIGNATURE_INVALID');
});

test('Ready 证据：lease 绑定不一致时拒绝构造', async () => {
  const { loadReport } = await prepared();
  assert.throws(
    () => fixture.buildEvidence(loadReport, { lease: { leaseId: 'lease.other', nonce: 'n', sequence: 2 } }),
    (error) => error?.code === 'READY_LEASE_SEQUENCE_MISMATCH',
  );
});

test('PEP 证据：只声明真实安装/启用的执行点，evidenceRef 绑定激活证据', () => {
  const absent = buildPepEvidence(null, { policyVersion: 'pol_a' });
  assert.equal(absent.guardInstalled, false);
  assert.deepEqual(absent.enforcementPoints, []);
  assert.equal(absent.evidenceRef, null);

  const localOnly = buildPepEvidence({ ...fixture.activation, mcpGatewayEnforcement: false });
  assert.deepEqual(localOnly.enforcementPoints, ['LOCAL_PEP']);
  assert.equal(localOnly.guardInstalled, true);

  const full = buildPepEvidence(fixture.activation, { policyVersion: 'pol_20261101' });
  assert.deepEqual(full.enforcementPoints, ['LOCAL_PEP', 'GATEWAY_PEP']);
  assert.equal(full.policyVersion, 'pol_20261101');
  assert.match(full.evidenceRef, /^sha256:[0-9a-f]{64}$/);
});
