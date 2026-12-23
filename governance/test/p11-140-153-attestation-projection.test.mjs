// P11-140/153：attestation health 投影纯函数单测（无 DB、无网络）。
//
// 覆盖：
//   - item-153 枚举映射：VALID / EXPIRING / EXPIRED / UNKNOWN / REVOKED（INVALID_SECURITY 与 registration REVOKED）；
//   - 无记录/缺 expiry → state=null、expiresAt=null、valid=false（不伪造 VALID）；
//   - 过期边界：now == expiresAt（fail-closed → EXPIRED）、±1ms、renewAhead 边界（7200s / +1ms）；
//   - expiresAt 统一 ISO-8601 UTC（Z）；
//   - 与 FLT `computeAttestationState` 的基础判定对齐（仅等号边界归一为 EXPIRED）；
//   - Session 快照投影 `projectSnapshotAttestation` 与原始行投影同口径；
//   - SUSPENDED 不映射为 REVOKED（由 registrationStatus 单独表达）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { computeAttestationState, fltPolicy } from '../src/flt-dsh-resource.ts';
import {
  ATTESTATION_HEALTH_STATES,
  buildAttestationHealth,
  projectAttestationHealth,
  projectSnapshotAttestation,
} from '../src/delivery/attestation-health.ts';

const D = (char) => `sha256:${char.repeat(64)}`;
const NOW = new Date('2026-12-23T00:00:00.000Z');
const POLICY = {
  ...fltPolicy({}),
  attestationTtlSeconds: 43200,
  renewAheadSeconds: 7200,
};
const plusMs = (ms) => new Date(NOW.getTime() + ms).toISOString();
const row = (overrides = {}) => ({
  resource_id: 'dshres.tenant-a.node-a.dsh-a',
  tenant_id: 'tenant-a',
  registration_status: 'REGISTERED',
  attestation_digest: D('a'),
  attestation_state: 'VALID',
  attestation_expires_at: plusMs(10 * 3600 * 1000),
  ...overrides,
});

test('P11-153 枚举常量与契约一致（仅 5 值；state 允许 null）', () => {
  assert.deepEqual([...ATTESTATION_HEALTH_STATES], ['VALID', 'EXPIRING', 'EXPIRED', 'UNKNOWN', 'REVOKED']);
  const keys = Object.keys(buildAttestationHealth(row(), NOW, POLICY)).sort();
  assert.deepEqual(keys, ['expiresAt', 'state', 'valid']);
});

test('VALID / EXPIRING / EXPIRED：基础判定与 computeAttestationState 对齐', () => {
  for (const [label, expiresMs, canonical, state, valid] of [
    ['VALID', 10 * 3600 * 1000, 'VALID', 'VALID', true],
    ['EXPIRING', 3600 * 1000, 'EXPIRING', 'EXPIRING', true],
    ['EXPIRED', -3600 * 1000, 'EXPIRED_TIMELINESS', 'EXPIRED', false],
  ]) {
    const input = row({ attestation_expires_at: plusMs(expiresMs) });
    assert.equal(computeAttestationState(input, NOW, POLICY), canonical, `${label} canonical`);
    const projected = buildAttestationHealth(input, NOW, POLICY);
    assert.equal(projected.state, state, `${label} projected state`);
    assert.equal(projected.valid, valid, `${label} valid`);
    assert.equal(projected.expiresAt, plusMs(expiresMs), `${label} expiresAt`);
    assert.ok(projected.expiresAt.endsWith('Z'), `${label} expiresAt 必须为 UTC ISO`);
  }
});

test('UNKNOWN：库中 attestation_state=UNKNOWN 不推断为 VALID', () => {
  const input = row({ attestation_state: 'UNKNOWN' });
  assert.equal(computeAttestationState(input, NOW, POLICY), 'UNKNOWN');
  assert.deepEqual(buildAttestationHealth(input, NOW, POLICY), {
    state: 'UNKNOWN',
    expiresAt: input.attestation_expires_at,
    valid: false,
  });
});

test('REVOKED：INVALID_SECURITY 与 registration_status=REVOKED 均映射 REVOKED', () => {
  const invalidSecurity = row({ attestation_state: 'INVALID_SECURITY' });
  assert.equal(computeAttestationState(invalidSecurity, NOW, POLICY), 'INVALID_SECURITY');
  assert.deepEqual(buildAttestationHealth(invalidSecurity, NOW, POLICY), {
    state: 'REVOKED',
    expiresAt: invalidSecurity.attestation_expires_at,
    valid: false,
  });

  const resourceRevoked = row({ registration_status: 'REVOKED' });
  assert.equal(computeAttestationState(resourceRevoked, NOW, POLICY), 'VALID', 'FLT canonical 仍按证明计算');
  assert.deepEqual(buildAttestationHealth(resourceRevoked, NOW, POLICY), {
    state: 'REVOKED',
    expiresAt: resourceRevoked.attestation_expires_at,
    valid: false,
  });
});

test('SUSPENDED 不映射为 REVOKED：attestation 状态保持独立，registrationStatus 单独表达', () => {
  const suspended = row({ registration_status: 'SUSPENDED' });
  assert.deepEqual(buildAttestationHealth(suspended, NOW, POLICY), {
    state: 'VALID',
    expiresAt: suspended.attestation_expires_at,
    valid: true,
  });
});

test('无记录/记录不完整：state=null、expiresAt=null、valid=false（不得伪造 VALID）', () => {
  const noDigest = row({ attestation_digest: null });
  assert.equal(computeAttestationState(noDigest, NOW, POLICY), 'MISSING');
  assert.deepEqual(buildAttestationHealth(noDigest, NOW, POLICY), { state: null, expiresAt: null, valid: false });

  const noExpiry = row({ attestation_expires_at: null });
  assert.equal(computeAttestationState(noExpiry, NOW, POLICY), 'MISSING');
  assert.deepEqual(buildAttestationHealth(noExpiry, NOW, POLICY), { state: null, expiresAt: null, valid: false });

  const noRecord = {
    resource_id: 'dshres.tenant-a.node-a.dsh-a',
    tenant_id: 'tenant-a',
    registration_status: 'PENDING',
    attestation_digest: null,
    attestation_state: 'MISSING',
    attestation_expires_at: null,
  };
  assert.deepEqual(buildAttestationHealth(noRecord, NOW, POLICY), { state: null, expiresAt: null, valid: false });
});

test('过期边界：now == expiresAt fail-closed 为 EXPIRED；±1ms 与 renewAhead 边界', () => {
  // 与 FLT computeAttestationState 对齐：严格 now > expires 才是 EXPIRED_TIMELINESS；
  // DTO 投影在等号处按 session-manifest/ready-evidence 的 expires <= now 口径归一为 EXPIRED。
  const atBoundary = row({ attestation_expires_at: plusMs(0) });
  assert.equal(computeAttestationState(atBoundary, NOW, POLICY), 'EXPIRING', 'FLT 等号仍为 EXPIRING');
  assert.deepEqual(buildAttestationHealth(atBoundary, NOW, POLICY), {
    state: 'EXPIRED',
    expiresAt: plusMs(0),
    valid: false,
  });

  const oneMsBefore = row({ attestation_expires_at: plusMs(1) });
  assert.equal(computeAttestationState(oneMsBefore, NOW, POLICY), 'EXPIRING');
  assert.deepEqual(buildAttestationHealth(oneMsBefore, NOW, POLICY), {
    state: 'EXPIRING',
    expiresAt: plusMs(1),
    valid: true,
  });

  const oneMsAfter = row({ attestation_expires_at: plusMs(-1) });
  assert.equal(computeAttestationState(oneMsAfter, NOW, POLICY), 'EXPIRED_TIMELINESS');
  assert.deepEqual(buildAttestationHealth(oneMsAfter, NOW, POLICY), {
    state: 'EXPIRED',
    expiresAt: plusMs(-1),
    valid: false,
  });

  // renewAhead=7200s：恰好 7200s 仍在 EXPIRING；7200s+1ms 进入 VALID。
  const atRenewBoundary = row({ attestation_expires_at: plusMs(7_200_000) });
  assert.equal(computeAttestationState(atRenewBoundary, NOW, POLICY), 'EXPIRING');
  assert.equal(buildAttestationHealth(atRenewBoundary, NOW, POLICY).state, 'EXPIRING');

  const pastRenewBoundary = row({ attestation_expires_at: plusMs(7_200_001) });
  assert.equal(computeAttestationState(pastRenewBoundary, NOW, POLICY), 'VALID');
  assert.equal(buildAttestationHealth(pastRenewBoundary, NOW, POLICY).state, 'VALID');
  assert.equal(buildAttestationHealth(pastRenewBoundary, NOW, POLICY).valid, true);
});

test('projectAttestationHealth：缺失/非法 expiry 时 fail-closed，不产生 VALID', () => {
  const validNoExpiry = projectAttestationHealth({ canonicalState: 'VALID', expiresAt: null, now: NOW });
  assert.deepEqual(validNoExpiry, { state: 'UNKNOWN', expiresAt: null, valid: false });

  const expiringNoExpiry = projectAttestationHealth({ canonicalState: 'EXPIRING', expiresAt: 'not-a-date', now: NOW });
  assert.deepEqual(expiringNoExpiry, { state: 'UNKNOWN', expiresAt: null, valid: false });

  const unknownCanonical = projectAttestationHealth({ canonicalState: 'BOGUS', expiresAt: null, now: NOW });
  assert.deepEqual(unknownCanonical, { state: 'UNKNOWN', expiresAt: null, valid: false });
});

test('projectSnapshotAttestation：Session/DshResourceSnapshot 投影与原始行同口径', () => {
  assert.deepEqual(projectSnapshotAttestation(null, NOW), { state: null, expiresAt: null, valid: false });
  const valid = {
    status: 'REGISTERED',
    attestationState: 'VALID',
    attestationExpiresAt: plusMs(10 * 3600 * 1000),
  };
  assert.deepEqual(projectSnapshotAttestation(valid, NOW), {
    state: 'VALID',
    expiresAt: valid.attestationExpiresAt,
    valid: true,
  });
  for (const [canonical, expectedState] of [
    ['EXPIRING', 'EXPIRING'],
    ['EXPIRED_TIMELINESS', 'EXPIRED'],
    ['INVALID_SECURITY', 'REVOKED'],
    ['UNKNOWN', 'UNKNOWN'],
  ]) {
    const snapshot = {
      status: 'REGISTERED',
      attestationState: canonical,
      attestationExpiresAt: plusMs(canonical === 'EXPIRING' ? 3600 * 1000 : 10 * 3600 * 1000),
    };
    const projected = projectSnapshotAttestation(snapshot, NOW);
    assert.equal(projected.state, expectedState, canonical);
    assert.equal(projected.valid, expectedState === 'EXPIRING');
  }
  // registration_status=REVOKED 优先；MISSING/空 expiry → null。
  assert.equal(projectSnapshotAttestation({
    status: 'REVOKED',
    attestationState: 'VALID',
    attestationExpiresAt: plusMs(10 * 3600 * 1000),
  }, NOW).state, 'REVOKED');
  assert.deepEqual(projectSnapshotAttestation({
    status: 'REGISTERED',
    attestationState: 'MISSING',
    attestationExpiresAt: '',
  }, NOW), { state: null, expiresAt: null, valid: false });
});
