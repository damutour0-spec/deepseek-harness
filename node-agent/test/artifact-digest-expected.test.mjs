// R4-02 残留：activationGate 原先手写了 deploy() 落盘前的摘要比较，且没有 expectedDigest。
// deploy() 本身还会下载工件、写 cordis.patch.yml 并探测 MCP；activate() 再启动 DSH。
// 本文件覆盖 deploy() 实际调用的比较函数：不一致拒绝，一致通过，且 deploy() 不再保留第二份比较。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

process.env.DEPLOYMENT_ENV = 'lab';
process.env.INSTANCE_ID = 'test-r4-02-digest';
process.env.ARTIFACT_ROOT = 'artifacts-test';
process.env.CONTROL_PLANE = 'http://127.0.0.1:9';
delete process.env.DATABASE_URL;

const { artifactPayload, assertArtifactDigest, digestOf } = await import('../node-agent.mjs');

const PRESET = {
  id: 'preset-lab',
  name: '@deepseek-ai/dsh-agent-preset-registry',
  config: { default: 'role.lab' },
};

function sealedArtifact() {
  const artifact = {
    id: 'ba.lab',
    dependency_manifest: { patch: [PRESET] },
    profile_bundle_refs: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-sdk-app'],
    compiler_version: 'dsh-compiler-0.4.0',
    runtime_version: '0.2.2-rc.1',
  };
  const payload = artifactPayload(artifact);
  return { ...artifact, content_digest: digestOf(payload) };
}

test('expectedDigest 与复算摘要一致时通过', () => {
  const artifact = sealedArtifact();
  const checked = assertArtifactDigest(artifact, artifact.content_digest);
  assert.equal(checked.digest, artifact.content_digest);
  assert.equal(checked.payload.runtimeVersion, '0.2.2-rc.1');
  assert.equal(checked.payload.patch[0].config.default, 'role.lab');
});

test('expectedDigest 与复算摘要不一致时拒绝', () => {
  const artifact = sealedArtifact();
  const wrong = `sha256:${'f'.repeat(64)}`;
  assert.notEqual(wrong, artifact.content_digest);
  assert.throws(
    () => assertArtifactDigest(artifact, wrong),
    (error) => {
      assert.match(error?.message ?? '', /^release\/artifact digest mismatch:/);
      assert.match(error?.message ?? '', new RegExp(wrong));
      assert.match(error?.message ?? '', new RegExp(artifact.content_digest));
      return true;
    },
  );
});

test('content_digest 被篡改时在 expectedDigest 比较之前拒绝', () => {
  const artifact = sealedArtifact();
  const tampered = { ...artifact, content_digest: `sha256:${'0'.repeat(64)}` };
  assert.throws(
    () => assertArtifactDigest(tampered, artifact.content_digest),
    (error) => {
      assert.match(error?.message ?? '', /^digest mismatch:/);
      return true;
    },
  );
});

test('deploy() 与实验室 activationGate 都调用 assertArtifactDigest', () => {
  const agent = readFileSync(new URL('../node-agent.mjs', import.meta.url), 'utf8');
  const deploy = agent.slice(agent.indexOf('async function deploy('), agent.indexOf('async function activate('));
  assert.match(deploy, /assertArtifactDigest\(full, expectedDigest\)/);
  assert.equal(deploy.includes('release/artifact digest mismatch'), false);

  const lab = readFileSync(new URL('../../.tasks/in-progress/GAPA-R4-02/lab-load-experiment.mjs', import.meta.url), 'utf8');
  assert.match(lab, /assertArtifactDigest\(artifact, expectedDigest\)/);
  assert.equal(lab.includes('digest !== artifact.content_digest'), false);
});
