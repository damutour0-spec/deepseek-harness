// TC-P1-IMPL-DELIV-01 切片 S3.1：SessionLease 状态机 + ReadyEvidence 11 步校验。
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  activateSessionLease,
  evaluateLeaseOffline,
  renewSessionLease,
  revokeSessionLease,
  verifySessionLease,
} from '../src/delivery/session-lease.ts';
import { validateReadyEvidence } from '../src/delivery/ready-evidence.ts';
import { createDeliveryFixture } from './deliv-fixture.mjs';

const fixture = createDeliveryFixture();
const NOW = '2026-11-16T00:00:06.000Z';

function expectCode(fn, code) {
  assert.throws(fn, (error) => {
    assert.equal(error?.code, code);
    return true;
  });
}

function context(session, input = {}, sessionOverrides = {}) {
  return {
    evidence: input.evidence,
    session: {
      sessionId: session.manifest.sessionId,
      tenantId: session.manifest.tenantId,
      status: 'LOADING',
      sessionManifestDigest: session.manifest.contentDigest,
      revocationEpoch: session.manifest.revocationEpoch,
      lease: session.lease,
      ...sessionOverrides,
    },
    manifest: session.manifest,
    resource: fixture.resource(),
    grant: fixture.grant(),
    trustedKeys: fixture.trustedResourceKeys,
    now: NOW,
    runtimeRequirements: fixture.buildReleaseManifest().runtimeRequirements,
    signing: fixture.leaseConfig,
    ...input,
  };
}

function validate(session, evidenceOverrides = {}, input = {}, sessionOverrides = {}) {
  const evidence = fixture.buildReadyEvidence(session, evidenceOverrides);
  return validateReadyEvidence(context(session, { ...input, evidence }, sessionOverrides));
}

test('session lease: ISSUED -> ACTIVE requires Ready; sequence stays stable', () => {
  const session = fixture.buildSession();
  const issued = session.lease;

  const verified = verifySessionLease(issued, {
    trustedKeys: fixture.trustedLeaseKeys,
    now: '2026-11-16T00:00:01.000Z',
    expectedSessionId: issued.sessionId,
    expectedResourceId: issued.resourceId,
    expectedManifestDigest: issued.sessionManifestDigest,
  });
  assert.equal(verified.ok, true);
  assert.equal(verified.checks.signatureValid, true);

  expectCode(() => activateSessionLease(issued, { readyValidated: false, now: NOW, signing: fixture.leaseConfig }), 'LEASE_ACTIVATION_WITHOUT_READY');

  const active = activateSessionLease(issued, { readyValidated: true, now: NOW, signing: fixture.leaseConfig });
  assert.equal(active.status, 'ACTIVE');
  assert.equal(active.sequence, issued.sequence);
  assert.equal(active.leaseId, issued.leaseId);
  assert.equal(verifySessionLease(active, { trustedKeys: fixture.trustedLeaseKeys, now: NOW, requireActive: true }).ok, true);

  const activeVerify = verifySessionLease(active, { trustedKeys: fixture.trustedLeaseKeys, now: NOW, requireActive: true });
  assert.equal(activeVerify.checks.status, true);
  assert.equal(activeVerify.checks.notExpired, true);
});

test('session lease: renewal is gated by renewAfter, monotonic sequence and live authorization', () => {
  const active = activateSessionLease(fixture.buildSession().lease, {
    readyValidated: true,
    now: '2026-11-16T00:00:05.000Z',
    signing: fixture.leaseConfig,
  });

  expectCode(() => renewSessionLease(active, { now: '2026-11-16T00:00:10.000Z', signing: fixture.leaseConfig }), 'LEASE_RENEW_TOO_EARLY');
  expectCode(
    () => renewSessionLease(active, { now: '2026-11-16T00:03:30.000Z', presentedSequence: 99, signing: fixture.leaseConfig }),
    'LEASE_STALE_SEQUENCE',
  );
  expectCode(
    () => renewSessionLease(active, { now: '2026-11-16T00:03:30.000Z', grantActive: false, signing: fixture.leaseConfig }),
    'GRANT_NOT_ACTIVE',
  );
  expectCode(
    () => renewSessionLease(active, { now: '2026-11-16T00:03:30.000Z', resourceEligible: false, signing: fixture.leaseConfig }),
    'READY_RESOURCE_NOT_ELIGIBLE',
  );
  expectCode(
    () => renewSessionLease(active, { now: '2026-11-16T00:03:30.000Z', currentRevocationEpoch: 7, signing: fixture.leaseConfig }),
    'LEASE_REVOKED',
  );
  expectCode(() => renewSessionLease(active, { now: '2026-11-16T00:05:01.000Z', signing: fixture.leaseConfig }), 'LEASE_EXPIRED');

  const renewed = renewSessionLease(active, {
    now: '2026-11-16T00:03:30.000Z',
    presentedSequence: active.sequence,
    signing: fixture.leaseConfig,
  });
  assert.equal(renewed.lease.status, 'ACTIVE');
  assert.equal(renewed.lease.sequence, active.sequence + 1);
  assert.equal(renewed.superseded.sequence, active.sequence);
  assert.ok(Date.parse(renewed.lease.expiresAt) > Date.parse(active.expiresAt));
  assert.equal(verifySessionLease(renewed.lease, {
    trustedKeys: fixture.trustedLeaseKeys,
    now: '2026-11-16T00:03:31.000Z',
    requireActive: true,
    expectedManifestDigest: active.sessionManifestDigest,
  }).ok, true);
});

test('session lease: revocation advances the epoch irreversibly and offline policy is fail-closed', () => {
  const active = activateSessionLease(fixture.buildSession().lease, {
    readyValidated: true,
    now: '2026-11-16T00:00:05.000Z',
    signing: fixture.leaseConfig,
  });
  const revoked = revokeSessionLease(active, {
    now: '2026-11-16T00:01:00.000Z',
    reason: 'GRANT_REVOKED',
    signing: fixture.leaseConfig,
  });
  assert.equal(revoked.status, 'REVOKED');
  assert.equal(revoked.revocationEpoch, active.revocationEpoch + 1);
  assert.equal(revokeSessionLease(revoked, { now: '2026-11-16T00:01:01.000Z', reason: 'x', signing: fixture.leaseConfig }).revocationEpoch, revoked.revocationEpoch);

  const withinTtl = evaluateLeaseOffline(active, { now: '2026-11-16T00:04:59.000Z', clockSkewMs: 0 });
  assert.equal(withinTtl.state, 'TTL_VALID');
  assert.equal(withinTtl.stopNewToolCalls, false);

  const highRisk = evaluateLeaseOffline(active, {
    now: '2026-11-16T00:04:59.000Z',
    clockSkewMs: 0,
    highRiskTool: true,
    offlinePolicy: { mode: 'TTL_ONLY', maxOfflineSeconds: 900, highRiskToolsAllowed: false },
  });
  assert.equal(highRisk.stopHighRiskToolCalls, true);
  assert.equal(highRisk.stopNewToolCalls, false);

  const halted = evaluateLeaseOffline(active, { now: '2026-11-16T00:06:01.000Z', clockSkewMs: 0 });
  assert.equal(halted.state, 'OFFLINE_HALTED');
  assert.equal(halted.stopNewToolCalls, true);
});

test('ready evidence: valid evidence activates the lease and yields READY', () => {
  const session = fixture.buildSession();
  const evidence = fixture.buildReadyEvidence(session);
  const result = validateReadyEvidence(context(session, { evidence }));

  assert.equal(result.ok, true);
  assert.equal(result.status, 'READY');
  assert.equal(result.computedResult, 'READY');
  assert.equal(result.declaredResult, 'READY');
  assert.equal(result.errorCode, null);
  assert.equal(result.steps.length, 11);
  assert.equal(result.steps.every((step) => step.passed), true);
  assert.ok(result.lease);
  assert.equal(result.lease.status, 'ACTIVE');
  assert.equal(result.lease.sessionManifestDigest, session.manifest.contentDigest);
  assert.equal(verifySessionLease(result.lease, {
    trustedKeys: fixture.trustedLeaseKeys,
    now: NOW,
    requireActive: true,
  }).ok, true);
});

test('ready evidence: optional failure must be explicit and yields DEGRADED_READY', () => {
  const session = fixture.buildSession();
  const base = fixture.buildReadyEvidence(session);
  const loaded = base.loaded.map((entry) => entry.ref === 'kb.qms.sop'
    ? { ...entry, status: 'FAILED', errorCode: 'KB_CONNECTOR_UNAVAILABLE' }
    : entry);
  const result = validate(session, {
    loaded,
    degraded: [{ type: 'KB', ref: 'kb.qms.sop', reason: 'optional', impact: '检索不可用，降级为无 KB' }],
    connectors: [],
    result: 'DEGRADED',
  });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'DEGRADED_READY');
  assert.equal(result.computedResult, 'DEGRADED');
  assert.equal(result.lease.status, 'ACTIVE');

  const undeclared = validate(session, { loaded, degraded: [], connectors: [] });
  assert.equal(undeclared.ok, false);
  assert.equal(undeclared.errorCode, 'READY_OPTIONAL_UNDECLARED');

  // DD-31 未决：策略不允许降级时，显式 DEGRADED 也不能进入 ACTIVE。
  const forbidden = validate(session, {
    loaded,
    degraded: [{ type: 'KB', ref: 'kb.qms.sop', reason: 'optional', impact: '无 KB' }],
    connectors: [],
    result: 'DEGRADED',
  }, { allowDegradedReady: false });
  assert.equal(forbidden.ok, false);
  assert.equal(forbidden.errorCode, 'READY_DEGRADED_FORBIDDEN');
  assert.equal(forbidden.lease, undefined);
});

test('ready evidence: mandatory/digest/PEP/runtime/time failures are fail-closed', () => {
  const session = fixture.buildSession();
  const base = fixture.buildReadyEvidence(session);

  const missingMandatory = validate(session, {
    loaded: base.loaded.filter((entry) => entry.type !== 'ROLE'),
  });
  assert.equal(missingMandatory.ok, false);
  assert.equal(missingMandatory.errorCode, 'READY_MANDATORY_MISSING');

  const badDigest = validate(session, {
    loaded: base.loaded.map((entry) => entry.type === 'SKILL' ? { ...entry, digest: 'sha256:' + '0'.repeat(64) } : entry),
  });
  assert.equal(badDigest.errorCode, 'READY_DIGEST_MISMATCH');

  const noPep = validate(session, { pep: { ...base.pep, guardInstalled: false } });
  assert.equal(noPep.errorCode, 'READY_PEP_NOT_INSTALLED');

  const noGatewayPep = validate(session, { pep: { ...base.pep, enforcementPoints: ['LOCAL_PEP'] } });
  assert.equal(noGatewayPep.errorCode, 'READY_PEP_NOT_INSTALLED');

  const runtimeFailed = validate(session, { runtimeConfigApplied: { ...base.runtimeConfigApplied, applied: false } });
  assert.equal(runtimeFailed.errorCode, 'READY_RUNTIME_CONFIG_FAILED');

  const clockSkew = validate(session, { clockSkewMs: 120_000 });
  assert.equal(clockSkew.errorCode, 'READY_CLOCK_SKEW');

  const timeout = validate(session, {
    startedAt: '2026-11-16T00:00:00.000Z',
    completedAt: '2026-11-16T00:03:00.000Z',
  });
  assert.equal(timeout.errorCode, 'READY_TIMEOUT');

  const unsupportedExecutor = validate(session, { executorVersions: { ...base.executorVersions, dsh: '0.1.0' } });
  assert.equal(unsupportedExecutor.errorCode, 'READY_EXECUTOR_UNSUPPORTED');
});

test('ready evidence: binding, replay, revocation, resource and signature checks reject', () => {
  const session = fixture.buildSession();
  const base = fixture.buildReadyEvidence(session);

  const manifestMismatch = validate(session, { sessionManifestDigest: 'sha256:' + '1'.repeat(64) });
  assert.equal(manifestMismatch.errorCode, 'READY_MANIFEST_MISMATCH');

  const replay = validate(session, {}, { usedNonces: [session.lease.nonce] });
  assert.equal(replay.errorCode, 'READY_REPLAY');

  const revokedGrant = validate(session, {}, { grant: fixture.grant({ status: 'REVOKED' }) });
  assert.equal(revokedGrant.errorCode, 'GRANT_NOT_ACTIVE');

  const expiredAttestation = validate(session, {}, {
    resource: fixture.resource({ attestationExpiresAt: '2026-11-15T00:00:00.000Z' }),
  });
  assert.equal(expiredAttestation.errorCode, 'READY_RESOURCE_NOT_ELIGIBLE');

  const superseded = validate(session, {}, { manifestStatus: 'SUPERSEDED' });
  assert.equal(superseded.errorCode, 'SM_SUPERSEDED');

  const activeReplay = validate(session, {}, { session: { ...context(session).session, status: 'ACTIVE' } });
  assert.equal(activeReplay.errorCode, 'READY_REPLAY');

  const failedResult = validate(session, { result: 'FAILED' });
  assert.equal(failedResult.errorCode, 'READY_EVIDENCE_FAILED');

  // 只改签名字段之外的内容 → 证据签名失效（step 3），而不是绑定失败。
  const tampered = { ...base, executorVersions: { ...base.executorVersions, nodeAgent: '9.9.9' } };
  const badSignature = validateReadyEvidence(context(session, { evidence: tampered }));
  assert.equal(badSignature.errorCode, 'READY_SIGNATURE_INVALID');
  assert.equal(badSignature.lease, undefined);
});

test('ready evidence: a valid READY evidence for another session cannot activate this lease', () => {
  const session = fixture.buildSession();
  const other = fixture.buildSession();
  const evidence = fixture.buildReadyEvidence(other);
  const result = validateReadyEvidence(context(session, { evidence }));
  assert.equal(result.ok, false);
  assert.equal(result.errorCode, 'READY_MANIFEST_MISMATCH');
  assert.equal(session.lease.status, 'ISSUED');
});
