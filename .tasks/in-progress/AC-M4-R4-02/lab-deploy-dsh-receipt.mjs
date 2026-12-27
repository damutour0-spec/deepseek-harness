// R4-02 残留可复跑 lab 证据：deploy()/cordis.patch.yml + expectedDigest 共用门 +
// 隔离 lab 内真实启动 DSH 并核对激活回执 digest。
//
// 范围与边界：
//   - 不连接生产控制面、不写生产库、不启用 MARKET、不调用外部 LLM/ERP/QMS；
//   - 真实 DSH 的 DSH_HOME / DSH_AGENTS_HOME / HOME / USERPROFILE 全部指向
//     本工作区内的临时目录（脚本结束删除），不读取也不修改用户真实 ~/.dsh；
//   - 控制面是 127.0.0.1 上的内存 stub；Release 使用本次运行本地生成的 Ed25519 测试密钥签名；
//   - 本脚本不声称 M4 PASS、不声称独立 QA 已签字。
//
// 运行（仓库根目录，Node 24）：
//   node .tasks/in-progress/AC-M4-R4-02/lab-deploy-dsh-receipt.mjs
//
// 退出码：0 表示本脚本列出的检查全部通过（若缺 DSH CLI，则真实 DSH 项记 NOT RUN）；
// 任一检查 FAIL 时退出 1。

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign as edSign } from 'node:crypto';
import { createServer } from 'node:http';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = resolve(HERE, '../../..');
const NODE_AGENT_PATH = join(WORKSPACE_ROOT, 'node-agent', 'node-agent.mjs');
const OLD_LAB_PATH = join(WORKSPACE_ROOT, '.tasks', 'in-progress', 'GAPA-R4-02', 'lab-load-experiment.mjs');
const DSH_VERSION_LOCK_PATH = join(WORKSPACE_ROOT, 'governance', 'config', 'dsh-version.lock');
const EVIDENCE_DIR = join(HERE, 'evidence');
const RESULT_PATH = join(HERE, 'lab-deploy-dsh-receipt-result.json');
const CORDIS_COPY_PATH = join(EVIDENCE_DIR, 'cordis.patch.yml');

const sleep = (ms) => new Promise((resolveWait) => setTimeout(resolveWait, ms));
const isInside = (parent, child) => {
  const rel = relative(resolve(parent), resolve(child));
  return rel === '' || (!rel.startsWith('..') && !rel.startsWith(sep) && !/^[A-Za-z]:/.test(rel));
};

function findDshCli() {
  const candidates = [
    process.env.DSH_CLI,
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd'),
    process.env.ProgramFiles && join(process.env.ProgramFiles, 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd'),
  ].filter(Boolean);
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

function jsonResponse(res, status, payload) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(payload));
}

function parseJsonBody(req) {
  return new Promise((resolveBody) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      if (!chunks.length) return resolveBody(null);
      try { resolveBody(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { resolveBody(null); }
    });
  });
}

function sanitizeForEvidence(value) {
  const text = JSON.stringify(value);
  const escapedRoot = JSON.stringify(WORKSPACE_ROOT).slice(1, -1);
  const forwardRoot = WORKSPACE_ROOT.replaceAll('\\', '/');
  const userHome = process.env.USERPROFILE ?? process.env.HOME ?? '';
  const escapedUserHome = userHome ? JSON.stringify(userHome).slice(1, -1) : null;
  const forwardUserHome = userHome ? userHome.replaceAll('\\', '/') : null;
  let sanitized = text
    .replaceAll(escapedRoot, '<WORKSPACE>')
    .replaceAll(forwardRoot, '<WORKSPACE>')
    .replaceAll(WORKSPACE_ROOT, '<WORKSPACE>');
  if (escapedUserHome) {
    sanitized = sanitized
      .replaceAll(escapedUserHome, '<USER_HOME>')
      .replaceAll(forwardUserHome, '<USER_HOME>')
      .replaceAll(userHome, '<USER_HOME>');
  }
  return JSON.parse(
    sanitized,
  );
}

// ---------- 公共夹具：与 deploy-expected-digest.test.mjs 相同的最小 v1 工件 ----------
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
        // 与既有真实 DSH e2e（node-agent/test/erp-mcp.e2e.test.mjs）相同的授权形状：
        // 空 allow 列表不触发工具映射/收窄分支，本实验只验证真实 DSH 启动与激活回执 digest。
        toolAllow: [],
        toolDeny: [],
        guardWrites: true,
        mcpGateway: { enforce: false },
      },
    }],
  },
};
const ARTIFACT_TEMPLATE = {
  id: 'ba.r4-02-daemon-lab',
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

// 临时目录只放在工作区内的独立目录，避免使用真实 ~/.dsh。
const tempRoot = join(HERE, '.tmp', `lab-${process.pid}`);
assert.ok(isInside(WORKSPACE_ROOT, tempRoot), 'lab temp root must stay inside the workspace');
const realDshHome = join(process.env.USERPROFILE ?? process.env.HOME ?? '', '.dsh');
assert.ok(
  !isInside(realDshHome, tempRoot) && resolve(tempRoot) !== resolve(realDshHome),
  'lab temp root must not be the real ~/.dsh or inside it',
);
mkdirSync(tempRoot, { recursive: true });
mkdirSync(EVIDENCE_DIR, { recursive: true });

const cases = [];
const notRun = [];
function record(id, ok, detail, error = null) {
  const entry = { id, ok: Boolean(ok), ...detail };
  if (error) entry.error = error?.message ?? String(error);
  cases.push(entry);
  if (ok) console.log(`PASS ${id}`);
  else console.log(`FAIL ${id} ${entry.error ?? ''}`.trim());
}

async function runCase(id, fn) {
  try {
    const detail = await fn();
    record(id, true, detail ?? {});
    return true;
  } catch (error) {
    record(id, false, { error: error?.message ?? String(error) }, error);
    return false;
  }
}

let directServer = null;
let daemonServer = null;
let agentChild = null;
let agentRoot = null;
let result = null;

try {
  // ==================== A. 直接 deploy()：expectedDigest + cordis.patch.yml ====================
  let servedArtifact = null;
  const directRequests = [];
  directServer = createServer((req, res) => {
    directRequests.push(`${req.method} ${new URL(req.url, 'http://127.0.0.1').pathname}`);
    if (req.method === 'GET' && req.url?.includes('/build-artifacts/')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(servedArtifact));
      return;
    }
    jsonResponse(res, 404, { error: { code: 'NOT_FOUND' } });
  });
  await new Promise((resolveListen) => directServer.listen(0, '127.0.0.1', resolveListen));
  const directPort = directServer.address().port;

  // 先设置进程环境再导入 node-agent，避免读取到真实环境变量。
  for (const key of [
    'DATABASE_URL', 'ENROLLMENT_TOKEN', 'SESSION_RESOURCE_PRIVATE_KEY', 'SESSION_TRUSTED_PUBLIC_KEYS',
    'SESSION_TRUSTED_PUBLIC_KEYS_FILE', 'RELEASE_TRUSTED_PUBLIC_KEYS', 'RELEASE_TRUSTED_PUBLIC_KEYS_FILE',
    'ERP_MCP_ENABLED', 'ERP_MCP_URL', 'ERP_MCP_TOKEN', 'QMS_MCP_ENABLED', 'QMS_MCP_URL', 'QMS_MCP_TOKEN',
    'RIT_ENABLED', 'RIT_LEGACY_FALLBACK', 'RUNTIME_IDENTITY_ENABLED', 'RUNTIME_IDENTITY_URL',
    'SESSION_RESOURCE_ID', 'SESSION_TENANT_ID', 'MTLS_CLIENT_CERT_FILE', 'MTLS_CLIENT_KEY_FILE', 'MTLS_CA_FILE',
  ]) delete process.env[key];
  const directRoot = join(tempRoot, 'direct');
  process.env.DEPLOYMENT_ENV = 'lab';
  process.env.NODE_ID = 'lab-node-r4-02';
  process.env.INSTANCE_ID = 'lab-r4-02-direct';
  process.env.ARTIFACT_ROOT = directRoot;
  process.env.CONTROL_PLANE = `http://127.0.0.1:${directPort}`;
  process.env.SESSION_PROTOCOL_ENABLED = 'false';

  const nodeAgent = await import(pathToFileURL(NODE_AGENT_PATH).href);
  const {
    artifactDirectory,
    artifactPayload,
    deploy,
    digestOf,
    dshSecurityPatch,
    releaseSigningPayload,
    runtimePatch,
  } = nodeAgent;

  const sealedArtifact = (id, overrides = {}) => {
    const artifact = { ...structuredClone(ARTIFACT_TEMPLATE), id, ...overrides };
    return { ...artifact, content_digest: digestOf(artifactPayload(artifact)) };
  };

  const deployOk = await runCase('deploy-expected-digest-match-writes-cordis-patch', async () => {
    const artifact = sealedArtifact('ba.r4-02-deploy-ok');
    servedArtifact = artifact;
    const resultDeploy = await deploy(artifact.id, artifact.content_digest);
    assert.deepEqual(resultDeploy, {
      id: artifact.id,
      digest: artifact.content_digest,
      presetId: PRESET_ID,
      ontologyDependencies: [],
    });
    assert.ok(directRequests.includes(`GET /api/v1/build-artifacts/${artifact.id}`));

    const dir = artifactDirectory(artifact.id);
    const packageJson = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    const payload = artifactPayload(artifact);
    assert.equal(packageJson.contentDigest, artifact.content_digest);
    assert.deepEqual(packageJson.patch, payload.patch);
    assert.equal(packageJson.runtimeVersion, '0.2.2-rc.1');

    const patchText = readFileSync(join(dir, 'cordis.patch.yml'), 'utf8');
    const expectedPatchText = JSON.stringify(runtimePatch(payload), null, 2);
    assert.equal(patchText, expectedPatchText, 'cordis.patch.yml must equal runtimePatch(signed payload) byte for byte');
    const document = JSON.parse(patchText);
    assert.equal(document.length, 1);
    const rows = document[0].insert;
    const signedIds = payload.patch.map((row) => row.id);
    assert.deepEqual(rows.slice(0, signedIds.length).map((row) => row.id), signedIds, 'signed rows must stay in order as prefix');
    const securityIds = dshSecurityPatch().map((row) => row.id);
    assert.deepEqual(rows.slice(signedIds.length).map((row) => row.id), securityIds, 'seven security overlay rows follow signed rows');
    assert.equal(rows.some((row) => String(row.id).startsWith('erp-mcp') || String(row.id).startsWith('qms-mcp')), false);
    const pepRow = rows.find((row) => row.id === 'preset-r4-02-lab').config.plugins.find((plugin) => plugin.id === 'permission-pep');
    assert.equal(pepRow.name.startsWith('file://'), true);
    assert.equal(existsSync(fileURLToPath(pepRow.name)), true);
    const bindingRow = rows.find((row) => row.id === 'sdk-preset-binding');
    assert.equal(bindingRow.name.startsWith('file://'), true);
    assert.equal(existsSync(fileURLToPath(bindingRow.name)), true);

    // 仅当验证通过后才把生成的 cordis.patch.yml 复制进证据目录。
    mkdirSync(EVIDENCE_DIR, { recursive: true });
    writeFileSync(CORDIS_COPY_PATH, patchText);
    return sanitizeForEvidence({
      artifactId: artifact.id,
      signedContentDigest: artifact.content_digest,
      digestReturned: resultDeploy.digest,
      presetId: resultDeploy.presetId,
      patchSha256: createHash('sha256').update(patchText).digest('hex'),
      rowIds: rows.map((row) => row.id),
      signedRowIds: signedIds,
      securityRowIds: securityIds,
      cordisPatchEqualsRuntimePatch: true,
      localPluginRowsExist: true,
      erpQmsMcpRowsAbsent: true,
      cordisPatchEvidenceFile: relative(WORKSPACE_ROOT, CORDIS_COPY_PATH).replaceAll('\\', '/'),
    });
  });

  const deployMismatch = await runCase('deploy-rejects-expected-digest-mismatch-before-write', async () => {
    const artifact = sealedArtifact('ba.r4-02-deploy-mismatch');
    servedArtifact = artifact;
    const wrong = `sha256:${'f'.repeat(64)}`;
    assert.notEqual(wrong, artifact.content_digest);
    let error = null;
    try { await deploy(artifact.id, wrong); } catch (caught) { error = caught; }
    assert.ok(error, 'deploy must reject a mismatched expectedDigest');
    assert.match(error.message, /^release\/artifact digest mismatch:/);
    assert.match(error.message, new RegExp(wrong));
    assert.match(error.message, new RegExp(artifact.content_digest));
    assert.equal(existsSync(artifactDirectory(artifact.id)), false, 'no artifact directory may be written on mismatch');
    return {
      errorMessagePrefix: 'release/artifact digest mismatch:',
      directoryWritten: false,
      consoleErrorCode: 'EXPECTED_DIGEST_MISMATCH (activationGate mapping)',
    };
  });

  const deployTampered = await runCase('deploy-rejects-tampered-content-digest-before-expected', async () => {
    const artifact = sealedArtifact('ba.r4-02-deploy-tampered');
    const tampered = { ...artifact, content_digest: `sha256:${'0'.repeat(64)}` };
    servedArtifact = tampered;
    let error = null;
    try { await deploy(artifact.id, artifact.content_digest); } catch (caught) { error = caught; }
    assert.ok(error, 'deploy must reject a tampered content_digest');
    assert.match(error.message, /^digest mismatch:/);
    assert.equal(existsSync(artifactDirectory(artifact.id)), false, 'content_digest tamper must not write files');
    return { errorMessagePrefix: 'digest mismatch:', directoryWritten: false };
  });

  const sharedSource = await runCase('expected-digest-shared-gate-source-lock', async () => {
    const agentSource = readFileSync(NODE_AGENT_PATH, 'utf8');
    const oldLabSource = readFileSync(OLD_LAB_PATH, 'utf8');
    const deployCalls = agentSource.includes('assertArtifactDigest(full, expectedDigest)');
    const gateCalls = oldLabSource.includes('assertArtifactDigest(artifact, expectedDigest)');
    assert.equal(deployCalls, true, 'deploy() must call assertArtifactDigest(full, expectedDigest)');
    assert.equal(gateCalls, true, 'lab activationGate must call the same assertArtifactDigest(artifact, expectedDigest)');
    // 函数体里不再保留第二份手写 digest 比较。
    const deployBody = agentSource.slice(
      agentSource.indexOf('export async function deploy('),
      agentSource.indexOf('async function activate('),
    );
    assert.equal(/digest\s*!==\s*full\.content_digest/.test(deployBody), false, 'deploy() body must not duplicate content_digest comparison');
    assert.equal(/digest\s*!==\s*expectedDigest/.test(deployBody), false, 'deploy() body must not duplicate expectedDigest comparison');
    return {
      deployCalls: 'assertArtifactDigest(full, expectedDigest)',
      activationGateCalls: 'assertArtifactDigest(artifact, expectedDigest)',
      duplicateComparisonsInDeployBody: 0,
    };
  });

  if (!deployOk || !deployMismatch || !deployTampered || !sharedSource) {
    // 直接 deploy 契约若失败，仍继续收集真实 DSH 结果便于定位；总体以 cases 判定。
  }

  // ==================== B. 隔离 lab 内真实启动 DSH 并核对激活回执 digest ====================
  const dshCli = findDshCli();
  const dshCliSource = !dshCli
    ? null
    : (process.env.DSH_CLI && resolve(process.env.DSH_CLI) === resolve(dshCli))
      ? 'DSH_CLI env override (explicit path; may be an isolated workspace install)'
      : 'installed DeepSeek Harness runtime CLI (LOCALAPPDATA/ProgramFiles .../resources/runtime/cli/bin/dsh.cmd)';
  const dshVersionLock = JSON.parse(readFileSync(DSH_VERSION_LOCK_PATH, 'utf8'));
  const lockedDshVersion = String(dshVersionLock.lockedVersion ?? '');
  let observedDshVersion = null;
  let dshVersionMatchesLock = null;
  let versionProbeExitCode = null;
  let versionProbeStderrTail = null;
  let realDshAttempt = null;
  if (!dshCli) {
    notRun.push({
      id: 'real-dsh-activation-receipt',
      reason: 'DSH CLI not found (set DSH_CLI or install DeepSeek Harness). The deploy()/cordis.patch.yml checks still ran.',
    });
  } else {
    const daemonRoot = join(tempRoot, 'daemon');
    const daemonArtifactRoot = join(daemonRoot, 'artifacts');
    const daemonWorkDir = join(daemonRoot, 'work');
    const daemonHome = join(daemonRoot, 'home');
    const dshHome = join(daemonRoot, 'dsh-home');
    const agentsHome = join(daemonRoot, 'agents-home');
    for (const dir of [daemonArtifactRoot, daemonWorkDir, daemonHome, dshHome, agentsHome]) mkdirSync(dir, { recursive: true });
    assert.ok(isInside(WORKSPACE_ROOT, dshHome), 'isolated DSH_HOME must stay inside the workspace');
    assert.ok(!isInside(realDshHome, dshHome), 'isolated DSH_HOME must not be under the real ~/.dsh');

    const NODE_ID = 'node-r4-02-lab';
    const INSTANCE_ID = 'inst-r4-02-lab';
    const RELEASE_ID = 'rel-r4-02-lab';
    const ARTIFACT_ID = 'ba.r4-02-daemon-lab';
    const ASSIGNMENT_ID = 'asg-r4-02-lab';
    const artifact = sealedArtifact(ARTIFACT_ID);
    const releaseBase = {
      id: RELEASE_ID,
      artifact_id: ARTIFACT_ID,
      content_digest: artifact.content_digest,
      status: 'ACTIVE',
    };
    const releaseKey = generateKeyPairSync('ed25519');
    const releaseKeyId = 'lab-r4-02-release-key';
    const releasePublicPem = releaseKey.publicKey.export({ type: 'spki', format: 'pem' });
    const releaseTrustedKeysFile = join(daemonRoot, 'release-trusted-public-keys.json');
    writeFileSync(releaseTrustedKeysFile, `${JSON.stringify({ items: [{ keyId: releaseKeyId, publicKey: releasePublicPem, algorithm: 'ed25519' }] }, null, 2)}\n`);
    const release = {
      ...releaseBase,
      signature: `ed25519:${releaseKeyId}:${edSign(null, Buffer.from(releaseSigningPayload(releaseBase)), releaseKey.privateKey).toString('base64url')}`,
    };
    const assignment = {
      id: ASSIGNMENT_ID,
      state: 'ready',
      accept_new_tasks: true,
      observed_accept_new_tasks: false,
      desired_release_id: RELEASE_ID,
      desired_artifact_id: ARTIFACT_ID,
      desired_content_digest: artifact.content_digest,
    };
    const node = { id: NODE_ID, enrollment_status: 'enrolled', certificate_fingerprint: 'sha256:R402LAB' };

    const requests = [];
    const assignmentHeartbeats = [];
    const runtimeHeartbeats = [];
    daemonServer = createServer((req, res) => {
      void (async () => {
        const url = new URL(req.url, 'http://control.local');
        const body = await parseJsonBody(req);
        requests.push({ method: req.method, path: url.pathname, search: url.search, body });
        if (req.method === 'GET' && url.pathname === '/api/v1/nodes') return jsonResponse(res, 200, { items: [node], nextCursor: null });
        if (req.method === 'POST' && url.pathname === '/api/v1/nodes') return jsonResponse(res, 401, { error: { code: 'TOKEN_EXPIRED' } });
        if (req.method === 'POST' && url.pathname === '/api/v1/runtime-instances') return jsonResponse(res, 200, { id: INSTANCE_ID });
        if (req.method === 'POST' && url.pathname === `/api/v1/nodes/${NODE_ID}/heartbeat`) return jsonResponse(res, 200, { id: NODE_ID });
        if (req.method === 'POST' && url.pathname === `/api/v1/runtime-instances/${INSTANCE_ID}/heartbeat`) {
          runtimeHeartbeats.push(body);
          return jsonResponse(res, 200, { id: INSTANCE_ID });
        }
        if (req.method === 'GET' && url.pathname === '/api/v1/runtime-assignments') return jsonResponse(res, 200, { items: [assignment] });
        if (req.method === 'POST' && url.pathname === `/api/v1/runtime-assignments/${ASSIGNMENT_ID}/heartbeat`) {
          assignmentHeartbeats.push(body);
          return jsonResponse(res, 200, { id: ASSIGNMENT_ID });
        }
        if (req.method === 'GET' && url.pathname === '/api/v1/runtime-instances') return jsonResponse(res, 200, { items: [] });
        if (req.method === 'GET' && url.pathname === '/api/v1/task-runs') return jsonResponse(res, 200, { items: [] });
        if (req.method === 'GET' && url.pathname === `/api/v1/package-releases/${RELEASE_ID}`) return jsonResponse(res, 200, release);
        if (req.method === 'GET' && url.pathname === `/api/v1/build-artifacts/${ARTIFACT_ID}`) return jsonResponse(res, 200, artifact);
        return jsonResponse(res, 404, { error: { code: 'NOT_FOUND', message: `${req.method} ${url.pathname}` } });
      })().catch((error) => {
        if (!res.headersSent) jsonResponse(res, 500, { error: { code: 'LAB_SERVER_ERROR', message: error?.message ?? String(error) } });
      });
    });
    daemonServer.on('clientError', (_error, socket) => { try { socket.destroy(); } catch {} });
    await new Promise((resolveListen, rejectListen) => {
      daemonServer.once('error', rejectListen);
      daemonServer.listen(0, '127.0.0.1', resolveListen);
    });
    const daemonPort = daemonServer.address().port;

    // 子进程只继承启动所需系统变量，避免把外部环境变量/凭据带进 lab。
    const CHILD_ENV_ALLOW = [
      'PATH', 'Path', 'PATHEXT', 'SystemRoot', 'SystemDrive', 'ComSpec', 'COMSPEC',
      'windir', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'HOMEDRIVE', 'HOMEPATH',
      'LANG', 'LC_ALL', 'LC_CTYPE', 'ProgramData', 'PROGRAMDATA', 'APPDATA', 'LOCALAPPDATA',
    ];
    const childEnv = {};
    for (const key of CHILD_ENV_ALLOW) {
      if (process.env[key] !== undefined) childEnv[key] = process.env[key];
    }
    // 先在隔离 HOME 下探测已安装 DSH 版本，不触碰真实 ~/.dsh。
    const versionProbe = spawnSync(
      process.platform === 'win32' ? `"${dshCli}"` : dshCli,
      ['--version'],
      {
        shell: process.platform === 'win32',
        env: {
          ...childEnv,
          DSH_HOME: dshHome,
          DSH_AGENTS_HOME: agentsHome,
          HOME: daemonHome,
          USERPROFILE: daemonHome,
          DSH_TELEMETRY_MODE: 'DISABLED',
        },
        encoding: 'utf8',
        timeout: 30000,
        windowsHide: true,
      },
    );
    observedDshVersion = String(versionProbe.stdout ?? '').trim().split(/\r?\n/).at(-1)?.trim() || null;
    versionProbeExitCode = versionProbe.status ?? null;
    versionProbeStderrTail = String(versionProbe.stderr ?? '').trim().split(/\r?\n/).filter(Boolean).slice(-3).join('\n') || null;
    dshVersionMatchesLock = observedDshVersion === lockedDshVersion;
    Object.assign(childEnv, {
      CONTROL_PLANE: `http://127.0.0.1:${daemonPort}`,
      NODE_ID,
      INSTANCE_ID,
      DEPLOYMENT_ENV: 'test',
      ARTIFACT_ROOT: daemonArtifactRoot,
      ENROLLMENT_TOKEN: 'enr.invalid-r4-02-lab',
      HEARTBEAT_MS: '200',
      RECONCILE_MS: '3000',
      POLL_MS: '60000',
      REQUIRE_RELEASE_SIGNATURE: 'true',
      RELEASE_TRUSTED_PUBLIC_KEYS_FILE: releaseTrustedKeysFile,
      DSH_CLI: dshCli,
      DSH_CWD: daemonWorkDir,
      DSH_PROVIDER: 'deepseek-official',
      DSH_MODEL: 'deepseek-flash',
      DSH_HOME: dshHome,
      DSH_AGENTS_HOME: agentsHome,
      HOME: daemonHome,
      USERPROFILE: daemonHome,
      DSH_TELEMETRY_MODE: 'DISABLED',
      DSH_TERMINATION_GRACE_MS: '2000',
      ATTEST_RENEW_MS: '600000',
      LEASE_RENEW_CHECK_MS: '600000',
      ENROLLMENT_RETRY_MS: '60000',
      ENROLLMENT_RETRY_MAX_MS: '60000',
      NODE_AGENT_DEBUG: '1',
    });

    agentRoot = daemonRoot;
    agentChild = spawn(process.execPath, [NODE_AGENT_PATH], {
      cwd: join(WORKSPACE_ROOT, 'node-agent'),
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const output = { stdout: '', stderr: '' };
    agentChild.stdout.on('data', (chunk) => { output.stdout += chunk.toString(); });
    agentChild.stderr.on('data', (chunk) => { output.stderr += chunk.toString(); });

    const waitFor = async (predicate, { timeoutMs = 60000, intervalMs = 100 } = {}) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (predicate()) return true;
        if (agentChild.exitCode !== null || agentChild.signalCode !== null) {
          if (predicate()) return true;
          return false;
        }
        await sleep(intervalMs);
      }
      return Boolean(predicate());
    };

    const activatedHeartbeat = () => assignmentHeartbeats.find((body) =>
      body?.status === 'ready' && body?.acceptNewTasks === true && body?.observedDigest === artifact.content_digest);

    const timeoutMs = Number(process.env.LAB_DSH_TIMEOUT_MS ?? (dshVersionMatchesLock ? 90000 : 25000));
    const dshReady = await waitFor(
      () => {
        if (Boolean(activatedHeartbeat()) && Boolean(runtimeHeartbeats.find((body) =>
          body?.status === 'ready' && body?.acceptNewTasks === true && body?.observedDigest === artifact.content_digest))) return true;
        // 版本不匹配时，一旦观察到首次激活失败就停止重试，保留可解释的失败证据。
        return !dshVersionMatchesLock && output.stderr.includes('DSH 初始化/激活失败');
      },
      { timeoutMs, intervalMs: 200 },
    );

    const daemonDir = join(daemonArtifactRoot, INSTANCE_ID, ARTIFACT_ID);
    const activeFile = join(daemonArtifactRoot, INSTANCE_ID, 'active.json');
    const patchFile = join(daemonDir, 'cordis.patch.yml');
    const packageFile = join(daemonDir, 'package.json');

    const attempt = {
      dshCliFound: true,
      dshCliSource,
      versionProbeExitCode,
      versionProbeStderrTail,
      dshVersionObserved: observedDshVersion,
      dshVersionLocked: lockedDshVersion,
      dshVersionMatchesLock,
      dshProcessSpawned: output.stderr.includes('[node-agent][debug] DSH 子进程已创建 key=__activation__'),
      spawnArgsIncludedProfileSdkAndPatch: /spawn DSH key=__activation__/.test(output.stderr)
        && /--profile/.test(output.stderr) && /--patch/.test(output.stderr) && /cordis\.patch\.yml/.test(output.stderr),
      activationErrorObserved: output.stderr.split(/\r?\n/).find((line) => line.includes('DSH 初始化/激活失败')) ?? null,
      failureLineObserved: output.stderr.split(/\r?\n/).find((line) => line.includes('one or more listeners of event')) ?? null,
      patchedActiveJsonWritten: existsSync(activeFile),
      patchFileWritten: existsSync(patchFile),
    };
    realDshAttempt = attempt;
    let realDshCase = false;
    if (!dshVersionMatchesLock) {
      // 锁定版本 0.2.2-rc.1 不可用；用 0.3.0-rc.5 跑的失败不能当作 R4-02 的真实启动对账证据。
      notRun.push({
        id: 'real-dsh-activation-receipt',
        reason: `installed DSH CLI version ${observedDshVersion ?? 'unknown'} != governance/config/dsh-version.lock ${lockedDshVersion} (EXACT_LOCK). Real DSH was started with an isolated DSH_HOME inside the workspace, but preset activation failed: ${attempt.activationErrorObserved ?? attempt.failureLineObserved ?? 'no activation evidence'}. Existing node-agent/test/erp-mcp.e2e.test.mjs reproduces the same sdk-preset/bound listener failure on this installed version.`,
        attempted: true,
        observed: attempt,
      });
    } else {
      realDshCase = await runCase('real-dsh-activation-receipt', async () => {
      assert.ok(existsSync(patchFile), `deploy() must write cordis.patch.yml (stderr: ${output.stderr.slice(-12000)})`);
      assert.ok(existsSync(packageFile), 'deploy() must write package.json');
      assert.ok(dshReady, `node-agent must activate the signed artifact with a real DSH process and report ready assignment heartbeat (exit=${agentChild.exitCode}; stderr=\n${output.stderr.slice(-12000)})`);

      const active = JSON.parse(readFileSync(activeFile, 'utf8'));
      assert.equal(active.id, ARTIFACT_ID);
      assert.equal(active.digest, artifact.content_digest);
      assert.equal(active.presetId, PRESET_ID);

      const packageJson = JSON.parse(readFileSync(packageFile, 'utf8'));
      assert.equal(packageJson.contentDigest, artifact.content_digest);
      const patchText = readFileSync(patchFile, 'utf8');
      assert.equal(
        patchText,
        JSON.stringify(runtimePatch(artifactPayload(artifact)), null, 2),
        'daemon-deployed cordis.patch.yml must match runtimePatch(signed payload)',
      );

      const assignmentBody = activatedHeartbeat();
      assert.equal(assignmentBody.status, 'ready');
      assert.equal(assignmentBody.acceptNewTasks, true, 'acceptNewTasks=true requires runtimeEvidence.digest === signed content_digest');
      assert.equal(assignmentBody.observedArtifactId, ARTIFACT_ID);
      assert.equal(assignmentBody.observedDigest, artifact.content_digest);

      const runtimeBody = runtimeHeartbeats.find((body) =>
        body?.status === 'ready' && body?.acceptNewTasks === true && body?.observedDigest === artifact.content_digest);
      assert.ok(runtimeBody, 'runtime-instance heartbeat must report observedDigest == signed contentDigest and acceptNewTasks=true');
      assert.equal(runtimeBody.observedArtifactId, ARTIFACT_ID);

      assert.match(output.stdout, /\[node-agent\] activate ba\.r4-02-daemon-lab/);
      // 证明实际 spawn 的是真实 DSH CLI + 已落盘 cordis.patch.yml（诊断行只含白名单字段）。
      const spawnLine = output.stderr.split(/\r?\n/).find((line) => line.includes('[node-agent][debug] spawn DSH key=__activation__'));
      assert.ok(spawnLine, 'NODE_AGENT_DEBUG=1 must log the activation DSH spawn line');
      assert.match(spawnLine, /command=.*dsh\.cmd/);
      assert.match(spawnLine, /--profile/);
      assert.match(spawnLine, /--patch/);
      assert.match(spawnLine, /cordis\.patch\.yml/);
      // debug 行的 args 是 JSON.stringify 后的字符串（Windows 路径含转义反斜杠），
      // 解析出实际 spawn 参数再与已落盘的 cordis.patch.yml 绝对路径比较。
      const spawnArgsMatch = spawnLine.match(/args=(\[.*?\]) env=/);
      assert.ok(spawnArgsMatch, `spawn line must include JSON args: ${spawnLine.slice(0, 400)}`);
      const spawnArgs = JSON.parse(spawnArgsMatch[1]);
      assert.ok(spawnArgs.includes('--profile') && spawnArgs.includes('sdk'), 'spawn args must include --profile sdk');
      assert.ok(spawnArgs.includes('--patch'), 'spawn args must include --patch');
      const patchArg = String(spawnArgs[spawnArgs.indexOf('--patch') + 1] ?? '').replace(/^"|"$/g, '');
      assert.equal(resolve(patchArg), resolve(patchFile), 'spawn line must point at the deployed cordis.patch.yml');

      const isolatedHomeFiles = readdirSync(dshHome, { recursive: true }).map(String).map((name) => name.replaceAll('\\', '/')).sort();
      const isolatedAgentsFiles = readdirSync(agentsHome, { recursive: true }).map(String).map((name) => name.replaceAll('\\', '/')).sort();
      const isolatedHomeRelative = relative(WORKSPACE_ROOT, dshHome).replaceAll('\\', '/');
      assert.ok(isInside(WORKSPACE_ROOT, dshHome));
      assert.equal(isInside(realDshHome, dshHome), false);

      return sanitizeForEvidence({
        artifactId: ARTIFACT_ID,
        signedContentDigest: artifact.content_digest,
        activeJsonDigest: active.digest,
        runtimeEvidenceDigestMatchesSignedArtifact: true,
        assignmentHeartbeat: {
          status: assignmentBody.status,
          acceptNewTasks: assignmentBody.acceptNewTasks,
          observedArtifactId: assignmentBody.observedArtifactId,
          observedDigest: assignmentBody.observedDigest,
        },
        runtimeInstanceHeartbeat: {
          status: runtimeBody.status,
          acceptNewTasks: runtimeBody.acceptNewTasks,
          observedArtifactId: runtimeBody.observedArtifactId,
          observedDigest: runtimeBody.observedDigest,
        },
        cordisPatchMatchesRuntimePatch: true,
        spawnObservedRealDshCli: true,
        spawnArgsIncludedProfileSdkAndPatch: true,
        spawnPatchArgMatchedDeployedCordisPatch: true,
        dshHome: {
          isolatedHomeRelative,
          insideWorkspace: true,
          distinctFromRealDshHome: true,
          realDshHomeTouchedByLab: false,
          fileCount: isolatedHomeFiles.length,
          files: isolatedHomeFiles.slice(0, 40),
        },
        agentsHome: { insideWorkspace: true, fileCount: isolatedAgentsFiles.length, files: isolatedAgentsFiles.slice(0, 40) },
        releaseSignatureVerifiedByNodeAgent: true,
        llmPromptAndToolExecution: 'NOT RUN',
      });
      });
    }

    // 清理真实 DSH 进程树；只杀本脚本启动的 node-agent 子树，不触碰其他进程。
    if (agentChild && agentChild.exitCode === null && agentChild.signalCode === null) {
      if (process.platform === 'win32') {
        spawnSync('taskkill.exe', ['/PID', String(agentChild.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      } else {
        try { agentChild.kill('SIGKILL'); } catch {}
      }
      await new Promise((resolveExit) => {
        if (agentChild.exitCode !== null || agentChild.signalCode !== null) return resolveExit();
        const timer = setTimeout(resolveExit, 5000);
        agentChild.once('exit', () => { clearTimeout(timer); resolveExit(); });
      });
    }
    agentChild = null;

    // 等待 DSH 子进程退出（Windows taskkill /T 已覆盖树；给句柄释放留一点时间）。
    await sleep(500);
    if (!realDshCase && dshVersionMatchesLock) {
      notRun.push({
        id: 'real-dsh-activation-receipt-detail',
        reason: 'real DSH activation case failed; see FAIL case and stderr tail in this result JSON',
      });
    }
    void realDshAttempt;
  }

  notRun.push(
    {
      id: 'real-llm-turn-and-tool-execution',
      reason: 'The lab intentionally stops after DSH initialize + session creation + permission-pep activation evidence. No model turn, no prompt, no tool call, and no external network/LLM/ERP/QMS call.',
    },
    {
      id: 'production-node-and-real-mtls-ca',
      reason: 'No production node, no production network/DB, no enterprise CA, no real RIT.',
    },
    {
      id: 'market-admission-m4',
      reason: 'Does not claim M4 PASS, does not claim admission, does not open MARKET.',
    },
  );

  const failed = cases.filter((item) => item.ok !== true);
  result = sanitizeForEvidence({
    experimentId: 'AC-M4-R4-02-RESIDUAL-LAB-20261225',
    role: 'A/C implementation worker (experiment author, not independent QA)',
    m4Pass: false,
    qaSignoff: false,
    productionTouched: false,
    realDshHomeTouched: false,
    baseline: 'feat/eaagp001-ontology-skill',
    environment: {
      node: process.version,
      platform: process.platform,
      dshCliFound: Boolean(dshCli),
      dshCliSource,
      dshCliPathRelative: dshCli && isInside(WORKSPACE_ROOT, dshCli)
        ? relative(WORKSPACE_ROOT, dshCli).replaceAll('\\', '/')
        : (dshCli ? '<EXTERNAL_DSH_CLI>' : null),
      versionProbeExitCode,
      versionProbeStderrTail,
      dshVersionObserved: observedDshVersion,
      dshVersionLocked: lockedDshVersion,
      dshVersionMatchesLock,
      realDshAttempt: realDshAttempt ? sanitizeForEvidence(realDshAttempt) : null,
      isolatedTempRootRelative: relative(WORKSPACE_ROOT, tempRoot).replaceAll('\\', '/'),
      deployedControlPlane: '127.0.0.1 in-memory stub',
      releaseKey: 'ephemeral Ed25519 lab key generated at runtime (not persisted)',
      databaseUrlUsed: false,
    },
    notRun,
    cases,
    summary: {
      total: cases.length,
      passed: cases.filter((item) => item.ok).length,
      failed: failed.length,
    },
  });
  writeFileSync(RESULT_PATH, `${JSON.stringify(result, null, 2)}\n`);
  console.log(`result ${RESULT_PATH}`);
  console.log(`summary ${result.summary.passed}/${result.summary.total} failed ${result.summary.failed}`);
  if (catalogOfNotRun(result.notRun)) {
    for (const item of result.notRun) console.log(`NOT RUN ${item.id}`);
  }
  process.exitCode = failed.length ? 1 : 0;
} catch (error) {
  console.error('lab failed unexpectedly:', error);
  result = sanitizeForEvidence({
    experimentId: 'AC-M4-R4-02-RESIDUAL-LAB-20261225',
    m4Pass: false,
    error: error?.message ?? String(error),
    cases,
    notRun,
  });
  try { writeFileSync(RESULT_PATH, `${JSON.stringify(result, null, 2)}\n`); } catch {}
  process.exitCode = 1;
} finally {
  // 清理本脚本启动的进程树（若尚未清理）。
  if (agentChild && agentChild.exitCode === null && agentChild.signalCode === null) {
    if (process.platform === 'win32') {
      try { spawnSync('taskkill.exe', ['/PID', String(agentChild.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch {}
    } else {
      try { agentChild.kill('SIGKILL'); } catch {}
    }
  }
  for (const server of [directServer, daemonServer]) {
    if (!server) continue;
    await new Promise((resolveClose) => {
      let settled = false;
      const finish = () => { if (!settled) { settled = true; resolveClose(); } };
      const timer = setTimeout(finish, 1500);
      try { server.closeAllConnections?.(); } catch {}
      try { server.close(() => { clearTimeout(timer); finish(); }); } catch { clearTimeout(timer); finish(); }
    });
  }
  // 只删除本脚本在工作区内创建的临时目录；先确认绝对路径前缀。
  if (isInside(WORKSPACE_ROOT, tempRoot) && tempRoot.startsWith(join(HERE, '.tmp'))) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try { rmSync(tempRoot, { recursive: true, force: true }); break; } catch {
        await sleep(100);
      }
    }
    try {
      const tmpParent = join(HERE, '.tmp');
      if (existsSync(tmpParent) && readdirSync(tmpParent).length === 0) rmSync(tmpParent, { recursive: true, force: true });
    } catch {}
  }
}

function catalogOfNotRun(items) {
  return Array.isArray(items) && items.length > 0;
}
