// 按 Manifest entries 装载：delivery 语义、digest 复算、可选降级、强制失败。
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertLoadReportPassed, loadSessionEntries } from '../session-loader.mjs';
import { D, createSessionFixture } from './session-fixtures.mjs';

const fixture = createSessionFixture();

function expectCode(fn, code) {
  assert.throws(fn, (error) => {
    assert.equal(error?.code, code, error?.message);
    return true;
  });
}

test('装载：CONFIG/ARTIFACT/GATEWAY/CONNECTOR/REFERENCE 全部 LOADED，ARTIFACT 复算摘要并落盘', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-session-load-'));
  try {
    const report = await fixture.load({ artifactRoot: root });
    assert.equal(report.status, 'READY', JSON.stringify(report.failures));
    assert.equal(report.loaded.length, fixture.entries.length);
    assert.ok(report.loaded.every((record) => record.status === 'LOADED'));
    assert.deepEqual(report.degraded, []);
    assert.deepEqual(report.failures, []);

    const skill = report.loaded.find((record) => record.type === 'SKILL');
    assert.equal(skill.materialized, true);
    assert.equal(readFileSync(skill.path, 'utf8'), fixture.artifact.toString('utf8'));
    assert.equal(skill.digest, fixture.artifactDigest);
    assert.equal(report.artifacts.length, 1);

    const runtime = report.loaded.find((record) => record.type === 'RUNTIME');
    assert.equal(runtime.configDigest, fixture.runtimeConfigDigest);
    assert.equal(report.runtimeConfigApplied.applied, true);
    assert.equal(report.runtimeConfigApplied.digest, fixture.runtimeConfigDigest);

    assert.equal(report.connectors.length, 1);
    assert.equal(report.connectors[0].ref, 'connector.qms');
    assert.equal(report.connectors[0].status, 'CONNECTED');

    const model = report.loaded.find((record) => record.type === 'MODEL');
    assert.equal(model.reference, 'mp.quality.default');
    assert.equal(report.startedAt, report.completedAt);
    assert.equal(assertLoadReportPassed(report), report);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('装载：强制 ARTIFACT 摘要不符 → FAILED LOAD_DIGEST_MISMATCH，不写 degraded', async () => {
  const report = await fixture.load({ fetchArtifact: async () => Buffer.from('tampered', 'utf8') });
  assert.equal(report.status, 'FAILED');
  assert.equal(report.failures[0].code, 'LOAD_DIGEST_MISMATCH');
  assert.equal(report.failures[0].entry.type, 'SKILL');
  assert.equal(report.degraded.length, 0);
  expectCode(() => assertLoadReportPassed(report), 'LOAD_DIGEST_MISMATCH');
});

test('装载：可选 CONNECTOR 不可用 → DEGRADED，并在 degraded[] 显式记录', async () => {
  const report = await fixture.load({ probeConnector: async () => ({ status: 'DISCONNECTED' }) });
  assert.equal(report.status, 'DEGRADED');
  assert.deepEqual(report.failures, []);
  const kb = report.loaded.find((record) => record.type === 'KB');
  assert.equal(kb.status, 'FAILED');
  assert.equal(kb.errorCode, 'LOAD_CONNECTOR_UNAVAILABLE');
  assert.equal(report.degraded.length, 1);
  assert.equal(report.degraded[0].ref, 'kb.qms.sop');
  assert.equal(report.degraded[0].reason, 'optional');
  assert.deepEqual(report.connectors, []);
});

test('装载：强制 CONNECTOR 不可用 → FAILED，且不把强制项写进 degraded[]', async () => {
  const manifest = fixture.withEntries((entries) => {
    entries.find((entry) => entry.type === 'KB').mandatory = true;
  });
  const report = await loadSessionEntries({
    manifest,
    now: fixture.now,
    fetchArtifact: fixture.fetchArtifact,
    applyConfig: fixture.applyConfig,
    probeConnector: async () => ({ status: 'DISCONNECTED' }),
  });
  assert.equal(report.status, 'FAILED');
  assert.equal(report.failures[0].code, 'LOAD_CONNECTOR_UNAVAILABLE');
  assert.equal(report.degraded.length, 0);
});

test('装载：可选项失败（非强制）必须显式 degraded，不能静默', async () => {
  const manifest = fixture.withEntries((entries) => {
    entries.find((entry) => entry.type === 'SKILL').mandatory = false;
  });
  const report = await loadSessionEntries({
    manifest,
    now: fixture.now,
    fetchArtifact: async () => Buffer.from('tampered', 'utf8'),
    applyConfig: fixture.applyConfig,
    probeConnector: fixture.probeConnector,
  });
  assert.equal(report.status, 'DEGRADED');
  assert.equal(report.degraded.length, 1);
  assert.equal(report.degraded[0].type, 'SKILL');
  assert.equal(report.degraded[0].errorCode, 'LOAD_DIGEST_MISMATCH');
});

test('装载：RUNTIME 缺应用探针或摘要不符 → 强制失败（DD-25 不伪造 applied）', async () => {
  const missingProbe = await fixture.load({ applyConfig: undefined });
  assert.equal(missingProbe.status, 'FAILED');
  assert.equal(missingProbe.failures[0].code, 'LOAD_RUNTIME_CONFIG_UNAVAILABLE');
  assert.equal(missingProbe.runtimeConfigApplied.applied, false);

  const mismatched = await fixture.load({
    applyConfig: async ({ entry }) => (entry.type === 'RUNTIME'
      ? { applied: true, digest: D('0') }
      : { applied: true }),
  });
  assert.equal(mismatched.status, 'FAILED');
  assert.equal(mismatched.failures[0].code, 'LOAD_RUNTIME_CONFIG_FAILED');
});

test('装载：GATEWAY 工具注册探针为 false → 强制失败', async () => {
  const report = await fixture.load({ probeTool: async () => ({ registered: false }) });
  assert.equal(report.status, 'FAILED');
  assert.equal(report.failures[0].code, 'LOAD_TOOL_NOT_REGISTERED');
  assert.equal(report.failures[0].entry.type, 'TOOL');
});

test('装载：不提供 artifactRoot 时仍校验摘要但不落盘；超限/空内容拒绝', async () => {
  const report = await fixture.load();
  const skill = report.loaded.find((record) => record.type === 'SKILL');
  assert.equal(skill.status, 'LOADED');
  assert.equal(skill.materialized, false);
  assert.equal(skill.path, undefined);
  assert.deepEqual(report.artifacts, []);

  const tooLarge = await fixture.load({ maxArtifactBytes: 4 });
  assert.equal(tooLarge.status, 'FAILED');
  assert.equal(tooLarge.failures[0].code, 'LOAD_ARTIFACT_TOO_LARGE');
});

test('装载：Manifest nonce 与校验结果不一致时拒绝装载', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-session-load-'));
  try {
    await assert.rejects(
      () => fixture.load({ artifactRoot: root, expectedNonce: 'nonce.other' }),
      (error) => {
        assert.equal(error?.code, 'SM_NONCE_MISMATCH');
        return true;
      },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
