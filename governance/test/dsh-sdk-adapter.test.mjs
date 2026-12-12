import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileDshPackage, digestContent } from '../src/compiler.ts';
import { createDshSdkAdapter, runtimePatch } from '../src/dsh-sdk-adapter.ts';
import { createDshAdapter } from '../src/dsh-adapter.ts';

const workspace = fileURLToPath(new URL('../../', import.meta.url));
const makeArtifact = (roleId) => {
  const compiled = compileDshPackage({ role_id: roleId, assets: { tools: [], skills: [] } }, 'test-compiler', '0.2.1-rc.3');
  return {
    id: `ba.${roleId}`,
    dependency_manifest: { patch: compiled.patch },
    profile_bundle_refs: compiled.profileBundleRefs,
    compiler_version: 'test-compiler',
    runtime_version: '0.2.1-rc.3',
    content_digest: compiled.contentDigest,
  };
};
const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address())));
const closeServer = (server) => new Promise((resolve) => server.close(resolve));
const makeCli = (dir) => {
  const script = fileURLToPath(new URL('./fixtures/fake-dsh.mjs', import.meta.url));
  const nodeBinary = process.env.NODE_BINARY ?? 'node';
  if (process.platform === 'win32') {
    const cli = join(dir, 'fake-dsh.cmd');
    writeFileSync(cli, `@echo off\r\n"${nodeBinary}" "${script}" %*\r\n`);
    return cli;
  }
  const cli = join(dir, 'fake-dsh.sh');
  writeFileSync(cli, `#!/bin/sh\nexec "${nodeBinary}" "${script}" "$@"\n`);
  chmodSync(cli, 0o755);
  return cli;
};

test('SDK adapter performs real deploy/activate/rollback and honest session controls', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-sdk-adapter-'));
  const artifacts = [makeArtifact('role.adapter-a'), makeArtifact('role.adapter-b')];
  const server = createServer((req, res) => {
    const artifact = artifacts.find((item) => req.url === `/api/v1/build-artifacts/${item.id}`);
    res.writeHead(artifact ? 200 : 404, { 'content-type': 'application/json' });
    res.end(JSON.stringify(artifact ?? { error: 'not found' }));
  });
  const address = await listen(server);
  process.env.FAKE_DSH_LOG = join(dir, 'operations.jsonl');
  const adapter = createDshSdkAdapter({
    dshCli: makeCli(dir), controlPlane: `http://127.0.0.1:${address.port}`,
    artifactRoot: join(dir, 'artifacts'), bundleRoot: join(workspace, 'bundles'),
    cwd: dir, activationTimeoutMs: 2000,
  });
  try {
    await adapter.activate(artifacts[0], 'instance.test');
    const activeA = JSON.parse(readFileSync(join(dir, 'artifacts/instance.test/active.json'), 'utf8'));
    assert.equal(activeA.presetId, 'role.adapter-a');
    assert.equal(activeA.digest, artifacts[0].content_digest);
    assert.equal(existsSync(join(dir, `artifacts/instance.test/${artifacts[0].id}/cordis.patch.yml`)), true);

    await adapter.startTask('run.fake', { prompt: 'hello' });
    const checkpoint = await adapter.getCheckpoint('run.fake');
    assert.deepEqual(checkpoint, {
      schemaVersion: 1, sessionId: 'run.fake', runtimeVersion: '0.2.1-rc.3',
      artifactId: artifacts[0].id, contentDigest: artifacts[0].content_digest,
    });
    await adapter.close();
    await adapter.reconcile('instance.test');
    await adapter.restoreCheckpoint('run.fake', checkpoint);
    await assert.rejects(adapter.restoreCheckpoint('run.fake', { ...checkpoint, contentDigest: 'sha256:bad' }), /does not match/);
    await adapter.resumeTask('run.fake', JSON.stringify(checkpoint));
    await assert.rejects(adapter.pauseTask('run.fake'), /task pause is not supported/);
    await assert.rejects(adapter.cancelTask('run.fake'), /does not support cancelling/);

    await adapter.activate(artifacts[1], 'instance.test');
    assert.equal(JSON.parse(readFileSync(join(dir, 'artifacts/instance.test/previous.json'), 'utf8')).id, artifacts[0].id);
    await adapter.rollback('instance.test', null);
    const observed = await adapter.reconcile('instance.test');
    assert.equal(observed.status, 'ready');
    assert.equal(observed.acceptNewTasks, true);
    assert.equal(observed.artifactId, artifacts[0].id);
    assert.equal(observed.contentDigest, artifacts[0].content_digest);

    const operations = readFileSync(process.env.FAKE_DSH_LOG, 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(operations.filter((item) => item.method === 'launch').length, 4);
    assert.equal(operations.filter((item) => item.method === 'launch').at(-1).presetId, 'role.adapter-a');
    assert(operations.some((item) => item.method === 'session/prompt' && item.params.sessionId === 'run.fake'));
    assert(operations.some((item) => item.method === 'session/wait' && item.params.sessionId === 'run.fake'));
    assert(operations.some((item) => item.method === 'session/resume' && item.params.sessionId === 'run.fake'));

    process.env.FAKE_DSH_FAIL_PRESET = 'role.adapter-b';
    await assert.rejects(adapter.activate(artifacts[1], 'instance.test'), /activation evidence missing/);
    assert.equal(JSON.parse(readFileSync(join(dir, 'artifacts/instance.test/active.json'), 'utf8')).id, artifacts[0].id);
    const recovered = await adapter.reconcile('instance.test');
    assert.equal(recovered.status, 'ready');
    assert.equal(recovered.artifactId, artifacts[0].id);
    const afterFailure = readFileSync(process.env.FAKE_DSH_LOG, 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(afterFailure.filter((item) => item.method === 'launch').at(-1).presetId, 'role.adapter-a');
  } finally {
    await adapter.close();
    await closeServer(server);
    rmSync(dir, { recursive: true, force: true });
    delete process.env.FAKE_DSH_LOG;
    delete process.env.FAKE_DSH_FAIL_PRESET;
  }
});

test('SDK adapter security overlay closes secondary exports but retains local resume persistence', () => {
  const document = runtimePatch({ patch: [
    { id: 'session-log-deepseek', name: '@deepseek-ai/dsh-session-log-deepseek', disabled: false },
    { id: 'plugin-package-inventory-deepseek', name: '@deepseek-ai/dsh-plugin-package-inventory-deepseek', disabled: false },
    { id: 'session-telemetry-otel', name: '@deepseek-ai/dsh-session-telemetry-otel', config: { mode: 'FEEDBACK_ONLY' } },
    { id: 'session-persistence-jsonl', name: '@deepseek-ai/dsh-session-persistence-jsonl', config: { root: 'sessions' } },
  ] }, join(workspace, 'bundles'));
  const rows = document[0].insert;
  const last = (id) => rows.filter((row) => row.id === id).at(-1);
  assert.equal(last('session-log-deepseek').disabled, true);
  assert.equal(last('plugin-package-inventory-deepseek').disabled, true);
  assert.equal(last('session-telemetry-otel').config.mode, 'DISABLED');
  assert.equal(last('session-telemetry-otel').disabled, undefined);
  assert.equal(last('session-persistence-jsonl').disabled, undefined);
  assert.equal(rows.some((row) => row.id === 'session-projection-cache'), false);
  assert.equal(rows[0].disabled, false, 'signed artifact rows precede non-overridable local security rows');
});

test('SDK adapter rejects digest mismatches before persisting artifacts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-sdk-digest-'));
  const artifact = makeArtifact('role.bad-digest');
  artifact.content_digest = `sha256:${'0'.repeat(64)}`;
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(artifact));
  });
  const address = await listen(server);
  const adapter = createDshSdkAdapter({
    controlPlane: `http://127.0.0.1:${address.port}`,
    artifactRoot: join(dir, 'artifacts'), bundleRoot: join(workspace, 'bundles'),
  });
  try {
    await assert.rejects(adapter.deploy({ id: artifact.id }, 'instance.test'), /digest mismatch/);
    assert.equal(existsSync(join(dir, `artifacts/instance.test/${artifact.id}/package.json`)), false);
  } finally {
    await adapter.close();
    await closeServer(server);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('SDK adapter rejects unbound or tampered ontology projections before persisting artifacts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-sdk-ontology-digest-'));
  const ontology = {
    assetId: 'ontology.erp-kitting',
    assetVersionId: 'assetv_ontology_erp_kitting_20261124',
    version: '1.0.0',
    compiledDigest: `sha256:${'a'.repeat(64)}`,
  };
  const compiled = compileDshPackage({
    role_id: 'role.ontology-digest',
    assets: {
      tools: [],
      skills: [],
      ontologies: [{
        assetId: ontology.assetId,
        versionId: ontology.assetVersionId,
        version: ontology.version,
        compiledDigest: ontology.compiledDigest,
        schemaVersion: 'eaagp.ontology/v1',
      }],
    },
  }, 'test-compiler', '0.2.1-rc.3', {}, [], [ontology]);
  const v3 = {
    id: 'ba.ontology-digest',
    dependency_manifest: {
      patch: compiled.patch,
      contentDigestSchema: compiled.contentDigestSchema,
      ontologies: compiled.ontologies,
    },
    profile_bundle_refs: compiled.profileBundleRefs,
    compiler_version: 'test-compiler',
    runtime_version: '0.2.1-rc.3',
    content_digest: compiled.contentDigest,
  };
  let served = v3;
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(served));
  });
  const address = await listen(server);
  const adapter = createDshSdkAdapter({
    dshCli: 'unused', controlPlane: `http://127.0.0.1:${address.port}`,
    artifactRoot: join(dir, 'artifacts'), bundleRoot: join(workspace, 'bundles'),
  });
  try {
    // 替换 compiledDigest（实际加载字节）但保留旧 content_digest → 摘要失败。
    served = structuredClone(v3);
    served.dependency_manifest.ontologies[0].compiledDigest = `sha256:${'b'.repeat(64)}`;
    await assert.rejects(adapter.deploy({ id: v3.id }, 'instance.test'), /digest mismatch/);
    assert.equal(existsSync(join(dir, `artifacts/instance.test/${v3.id}/package.json`)), false);

    // 历史 v1 工件携带非空投影：即使旧摘要可复算，也必须 fail-closed 要求按 v3 重建。
    served = {
      ...v3,
      dependency_manifest: { patch: compiled.patch, ontologies: compiled.ontologies },
      content_digest: digestContent({
        patch: compiled.patch,
        profileBundleRefs: compiled.profileBundleRefs,
        compilerVersion: 'test-compiler',
        runtimeVersion: '0.2.1-rc.3',
      }),
    };
    await assert.rejects(adapter.deploy({ id: v3.id }, 'instance.test'), (error) => {
      assert.equal(error.code, 'ARTIFACT_ONTOLOGY_PROJECTION_UNBOUND');
      return true;
    });
    assert.equal(existsSync(join(dir, `artifacts/instance.test/${v3.id}/package.json`)), false);

    // 合法 v3 工件仍可部署与物化。
    served = v3;
    await adapter.deploy({ id: v3.id }, 'instance.test');
    assert.equal(existsSync(join(dir, `artifacts/instance.test/${v3.id}/cordis.patch.yml`)), true);
  } finally {
    await adapter.close();
    await closeServer(server);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('legacy headless entry uses the same real SDK contract', async () => {
  const adapter = createDshAdapter({ dshCli: 'unused' });
  assert.deepEqual(await adapter.validateArtifact({ id: 'ba.1', contentDigest: 'sha256:abc' }), { ok: true });
  await assert.rejects(adapter.pauseTask('run.1'), /task pause is not supported/);
  await assert.rejects(adapter.cancelTask('run.1'), /does not support cancelling/);
});
