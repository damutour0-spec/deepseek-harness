// R4-02 残留：真实 deploy() 路径上的 expectedDigest 与 cordis.patch.yml 落盘对账。
//
// 之前只有 assertArtifactDigest 的纯函数测试与源码锁定，没有真正走 deploy()。
// 本文件起本地回环控制面（无数据库、无生产、无 DSH 进程），调用导出的 deploy()：
//   - expectedDigest 与签名工件一致 → 返回 digest，并写出 package.json / cordis.patch.yml；
//   - expectedDigest 不一致 → 在创建工件目录/写盘之前拒绝；
//   - content_digest 被篡改 → 先拒绝，不写盘；
//   - 落盘的 cordis.patch.yml 与 runtimePatch(签名 payload) + 节点安全覆盖逐字节一致。
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { after } from 'node:test';

const LAB_ROOT = mkdtempSync(join(tmpdir(), 'r4-02-deploy-'));
for (const key of [
  'DATABASE_URL',
  'ERP_MCP_ENABLED', 'ERP_MCP_URL', 'ERP_MCP_TOKEN',
  'QMS_MCP_ENABLED', 'QMS_MCP_URL', 'QMS_MCP_TOKEN',
  'RIT_ENABLED', 'RIT_LEGACY_FALLBACK', 'RUNTIME_IDENTITY_URL',
  'MTLS_CLIENT_CERT_FILE', 'MTLS_CLIENT_KEY_FILE', 'MTLS_CA_FILE',
]) delete process.env[key];

let servedArtifact = null;
const requests = [];
const server = createServer((req, res) => {
  requests.push(`${req.method} ${new URL(req.url, 'http://127.0.0.1').pathname}`);
  if (req.method === 'GET' && req.url?.includes('/build-artifacts/')) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(servedArtifact));
    return;
  }
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ error: { code: 'NOT_FOUND' } }));
});
await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
const port = server.address().port;

process.env.DEPLOYMENT_ENV = 'lab';
process.env.NODE_ID = 'lab-node-r4-02';
process.env.INSTANCE_ID = 'lab-r4-02-deploy';
process.env.ARTIFACT_ROOT = LAB_ROOT;
process.env.CONTROL_PLANE = `http://127.0.0.1:${port}`;
process.env.SESSION_PROTOCOL_ENABLED = 'false';

const {
  artifactDirectory,
  artifactPayload,
  deploy,
  digestOf,
  runtimePatch,
} = await import('../node-agent.mjs');

const PRESET_ID = 'role.r4-02-lab';
const PRESET = {
  id: 'preset-r4-02-lab',
  name: '@deepseek-ai/dsh-agent-preset',
  config: {
    id: PRESET_ID,
    name: PRESET_ID,
    order: 100,
    plugins: [{
      id: 'permission-pep',
      name: '@mfg/permission-pep',
      config: {
        presetId: PRESET_ID,
        toolAllow: ['read'],
        toolDeny: [],
        guardWrites: true,
        mcpGateway: { enforce: false },
      },
    }],
  },
};

function sealedArtifact(id) {
  const artifact = {
    id,
    dependency_manifest: {
      patch: [
        {
          id: 'agent-preset-registry',
          name: '@deepseek-ai/dsh-agent-preset-registry',
          config: { default: PRESET_ID },
        },
        PRESET,
        { id: 'sdk-preset-binding', name: '@mfg/sdk-preset-binding', config: { presetId: PRESET_ID } },
      ],
    },
    profile_bundle_refs: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-sdk-app'],
    compiler_version: 'dsh-compiler-0.4.0',
    runtime_version: '0.2.2-rc.1',
  };
  return { ...artifact, content_digest: digestOf(artifactPayload(artifact)) };
}

after(async () => {
  await new Promise((resolveClose) => {
    server.closeAllConnections?.();
    server.close(resolveClose);
  });
  rmSync(LAB_ROOT, { recursive: true, force: true });
});

test('真实 deploy()：expectedDigest 一致时落盘，package.json 与 cordis.patch.yml 对齐签名工件', async () => {
  const artifact = sealedArtifact('ba.r4-deploy-ok');
  servedArtifact = artifact;
  const result = await deploy(artifact.id, artifact.content_digest);
  assert.deepEqual(result, {
    id: artifact.id,
    digest: artifact.content_digest,
    presetId: PRESET_ID,
    ontologyDependencies: [],
  });
  assert.ok(requests.some((line) => line === `GET /api/v1/build-artifacts/${artifact.id}`));

  const dir = artifactDirectory(artifact.id);
  const packageJson = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const payload = artifactPayload(artifact);
  assert.equal(packageJson.contentDigest, artifact.content_digest);
  assert.deepEqual(packageJson.patch, payload.patch);
  assert.equal(packageJson.runtimeVersion, '0.2.2-rc.1');

  const patchText = readFileSync(join(dir, 'cordis.patch.yml'), 'utf8');
  const expectedPatch = runtimePatch(payload);
  assert.equal(patchText, JSON.stringify(expectedPatch, null, 2));
  const rows = JSON.parse(patchText)[0].insert;
  assert.equal(rows[0].name, '@deepseek-ai/dsh-agent-preset-registry');
  assert.equal(rows[0].config.default, PRESET_ID);
  const presetRow = rows.find((row) => row.id === 'preset-r4-02-lab');
  const pepRow = presetRow.config.plugins.find((plugin) => plugin.id === 'permission-pep');
  assert.equal(pepRow.name.startsWith('file://'), true);
  assert.equal(existsSync(fileURLToPath(pepRow.name)), true);
  const bindingRow = rows.find((row) => row.id === 'sdk-preset-binding');
  assert.equal(bindingRow.name.startsWith('file://'), true);
  assert.equal(existsSync(fileURLToPath(bindingRow.name)), true);
  // 节点安全覆盖在签名行之后；未配置 ERP/QMS 时不追加 MCP 行。
  const ids = rows.map((row) => row.id);
  for (const id of ['session-log-deepseek', 'session-persistence-jsonl', 'session-telemetry-otel', 'schedule', 'tool-schedule']) {
    assert.ok(ids.includes(id), `missing security overlay row ${id}`);
  }
  assert.equal(rows.some((row) => String(row.id).startsWith('erp-mcp') || String(row.id).startsWith('qms-mcp')), false);
});

test('真实 deploy()：expectedDigest 不一致时在写盘前拒绝', async () => {
  const artifact = sealedArtifact('ba.r4-deploy-mismatch');
  servedArtifact = artifact;
  const wrong = `sha256:${'f'.repeat(64)}`;
  assert.notEqual(wrong, artifact.content_digest);
  await assert.rejects(
    () => deploy(artifact.id, wrong),
    (error) => {
      assert.match(error?.message ?? '', /^release\/artifact digest mismatch:/);
      assert.match(error?.message ?? '', new RegExp(wrong));
      assert.match(error?.message ?? '', new RegExp(artifact.content_digest));
      return true;
    },
  );
  assert.equal(existsSync(artifactDirectory(artifact.id)), false);
});

test('真实 deploy()：content_digest 被篡改时先拒绝，expectedDigest 正确也不写盘', async () => {
  const artifact = sealedArtifact('ba.r4-deploy-tampered');
  const tampered = { ...artifact, content_digest: `sha256:${'0'.repeat(64)}` };
  servedArtifact = tampered;
  await assert.rejects(
    () => deploy(artifact.id, artifact.content_digest),
    (error) => {
      assert.match(error?.message ?? '', /^digest mismatch:/);
      return true;
    },
  );
  assert.equal(existsSync(artifactDirectory(artifact.id)), false);
});
