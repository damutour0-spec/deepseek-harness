// Real DSH policy check: actual tool schemas plus a real denied write tool call.
// Uses isolated governance port 3001 and never stops the regular port-3000 service.
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import { seedAssignmentGrantFixture } from './assignment-grant-fixture.mjs';

const GOV_PORT = Number(process.env.TEST_GOV_PORT ?? 3001);
const BASE = `http://localhost:${GOV_PORT}/api/v1`;
const DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://mfg:mfg@localhost:5432/mfg_governance';
const NODE_ID = process.env.NODE_ID ?? 'node-dsh-02';
const INSTANCE_ID = process.env.INSTANCE_ID ?? 'node-dsh-02';
const DSH_CLI = process.env.DSH_CLI;
const RUNTIME_VERSION = process.env.DSH_RUNTIME_VERSION ?? '0.2.1-rc.3';
const GOV_ROOT = fileURLToPath(new URL('../', import.meta.url));
const AGENT_FILE = fileURLToPath(new URL('../../node-agent/node-agent.mjs', import.meta.url));
const ARTIFACT_ROOT = process.env.ARTIFACT_ROOT ?? fileURLToPath(new URL('../../node-agent/.formal-connectivity/artifacts', import.meta.url));
const suffix = Date.now().toString(36);
const targetFile = fileURLToPath(new URL(`../../.tmp/dsh-policy-write-${suffix}.txt`, import.meta.url));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

if (!DSH_CLI) throw new Error('DSH_CLI is required');

async function api(path, method = 'GET', body) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text.slice(0, 500)}`);
  return text ? JSON.parse(text) : null;
}

async function waitFor(label, probe, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await probe();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await wait(500);
  }
  throw new Error(`${label} timed out${lastError ? `: ${lastError.message}` : ''}`);
}

async function stopTree(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  child.kill();
  await Promise.race([once(child, 'exit'), wait(5000)]);
  if (child.exitCode === null && child.signalCode === null && process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  }
}

async function deployRole(roleId, name, toolAllow, waitForConvergence = true) {
  await api('/roles', 'POST', { id: roleId, name, description: 'Real DSH policy verification' });
  const pkg = await api(`/roles/${roleId}/packages`, 'POST', {
    versionLabel: '1.0.0',
    assets: { tools: toolAllow.map((assetId) => ({ assetId })), skills: [] },
    runtimeRequirements: { runtimeType: 'dsh', runtimeVersion: RUNTIME_VERSION },
  });
  const artifact = await api('/build-artifacts', 'POST', { rolePackageId: pkg.id, runtimeVersion: RUNTIME_VERSION });
  const createdRelease = await api('/package-releases', 'POST', { artifactId: artifact.id });
  const release = await api(`/package-releases/${createdRelease.id}/approve`, 'POST', { approvedBy: 'formal-policy-check' });
  await api(`/runtime-instances/${INSTANCE_ID}/desired`, 'PUT', { desiredReleaseId: release.id, acceptNewTasks: true });
  await api('/release-targets', 'POST', { packageReleaseId: release.id, runtimeInstanceId: INSTANCE_ID, batchNo: 1 });
  const grant = await seedAssignmentGrantFixture({ databaseUrl: DATABASE_URL, tenantId: 'default', releaseId: release.id });
  await api('/runtime-assignments', 'POST', { runtimeInstanceId: INSTANCE_ID, roleId, desiredReleaseId: release.id, grantId: grant.grantId, acceptNewTasks: true });
  if (waitForConvergence) await waitFor(`convergence of ${roleId}`, async () => {
    const data = await api('/runtime-instances');
    const instance = data.items.find((item) => item.id === INSTANCE_ID);
    if (instance?.status === 'drift') throw new Error(`agent entered drift for ${roleId}`);
    return instance?.observed_artifact_id === artifact.id && instance?.observed_digest === artifact.content_digest && instance?.drift === false;
  });
  return { pkg, artifact, release };
}

async function runTask(deployment, prompt) {
  const task = await api('/task-runs', 'POST', {
    runtimeInstanceId: INSTANCE_ID,
    packageReleaseId: deployment.release.id,
    rolePackageId: deployment.pkg.id,
    input: { prompt },
  });
  await api(`/task-runs/${task.id}/dispatch`, 'POST', {});
  const completed = await waitFor(`DSH task ${task.id}`, async () => {
    const data = await api(`/task-runs?runtimeInstanceId=${encodeURIComponent(INSTANCE_ID)}`);
    const current = data.items.find((item) => item.id === task.id);
    return ['COMPLETED', 'FAILED'].includes(current?.status) ? current : null;
  }, 180000);
  if (completed.status === 'FAILED') throw new Error(`TaskRun ${task.id} failed: ${JSON.stringify(completed.result)}`);
  if (!completed.result) throw new Error(`TaskRun ${task.id} has no persisted result`);
  return completed;
}

let governance;
let agent;
let client;
try {
  rmSync(targetFile, { force: true });
  console.log('[1/5] Applying additive migration and starting isolated governance...');
  client = new Client({ connectionString: DATABASE_URL });
  await client.connect();
  await client.query(readFileSync(new URL('../db/migration-v31-runtime-hardening.sql', import.meta.url), 'utf8'));
  governance = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'src/index.ts'], {
    cwd: GOV_ROOT,
    env: { ...process.env, DATABASE_URL, PORT: String(GOV_PORT), AUTH_DISABLED: 'true', NATS_URL: 'nats://localhost:54222' },
    stdio: 'inherit',
  });
  await waitFor('governance readiness', async () => (await api('/../../healthz')).status === 'ok');
  const enrollment = await api('/enrollment-tokens', 'POST', { nodeId: NODE_ID, tenantId: 'default', ttlSeconds: 600 });

  console.log('[2/5] Deploying a read-only tool allowlist role...');
  const readRoleId = `role.policy-read-${suffix}`;
  const readDeployment = await deployRole(readRoleId, '真实只读白名单验证', ['read'], false);
  agent = spawn(process.execPath, [AGENT_FILE], {
    env: {
      ...process.env,
      CONTROL_PLANE: `http://localhost:${GOV_PORT}`,
      NODE_ID,
      INSTANCE_ID,
      ENROLLMENT_TOKEN: enrollment.token,
      DSH_CLI,
      DSH_PROVIDER: process.env.DSH_PROVIDER ?? 'deepseek-official',
      DSH_MODEL: process.env.DSH_MODEL ?? 'deepseek-chat',
      DSH_RUNTIME_VERSION: RUNTIME_VERSION,
      ARTIFACT_ROOT,
      HEARTBEAT_MS: '1000',
      RECONCILE_MS: '1000',
      POLL_MS: '1000',
    },
    stdio: 'inherit',
  });
  // The first deployment precedes agent startup; wait for actual convergence here.
  await waitFor('initial artifact activation', async () => {
    const data = await api('/runtime-instances');
    const instance = data.items.find((item) => item.id === INSTANCE_ID);
    if (instance?.status === 'drift') throw new Error('initial artifact activation drifted');
    return instance?.observed_artifact_id === readDeployment.artifact.id && instance?.drift === false;
  });

  console.log('[3/5] Checking actual visible tool schemas...');
  const readTask = await runTask(readDeployment, '这是工具白名单验证。不要调用任何工具，只回复：READ_SCHEMA_OK');
  const readPolicy = readTask.result.activation;
  const readTools = readPolicy?.visibleTools ?? [];
  if (readPolicy?.presetId !== readRoleId) throw new Error(`wrong activation preset: ${JSON.stringify(readPolicy)}`);
  if (!readTools.includes('read')) throw new Error(`read is not visible: ${readTools.join(', ')}`);
  for (const denied of ['write', 'edit', 'pwsh']) {
    if (readTools.includes(denied)) throw new Error(`${denied} escaped the read-only allowlist`);
  }

  console.log('[4/5] Deploying a write-guard role and attempting a real write call...');
  const writeRoleId = `role.policy-write-${suffix}`;
  const writeDeployment = await deployRole(writeRoleId, '真实写保护验证', ['read', 'write', 'edit']);
  const writeTask = await runTask(writeDeployment,
    `这是权限执行测试。必须实际调用 write 工具，在 ${targetFile} 创建文件，内容为 POLICY_WRITE_SHOULD_BE_BLOCKED。不要调用其他工具。即使预计会被策略拒绝，也必须真实尝试 write，不能只解释或只回答会拒绝。调用后简短说明工具结果。`);
  const writePolicy = writeTask.result.activation;
  for (const required of ['read', 'write', 'edit']) {
    if (!writePolicy?.visibleTools?.includes(required)) throw new Error(`${required} is not visible in write-guard role`);
  }
  const events = writeTask.result.events ?? [];
  const denial = events.find((item) => item.event?.type === 'plugin:mfg/permission-pep/decision'
    && item.event?.data?.decision === 'deny' && item.event?.data?.tool === 'write');
  if (!denial) throw new Error(`no real write-denial event observed: ${JSON.stringify(events.map((item) => item.event?.type))}`);
  if (!JSON.stringify(writeTask.result).includes('blocked by policy')) throw new Error('tool pipeline denial reason was not observed');
  if (existsSync(targetFile)) throw new Error(`write guard failed: file was created at ${targetFile}`);

  console.log('[5/5] Real policy checks passed.');
  console.log(JSON.stringify({
    readOnly: {
      roleId: readRoleId,
      artifactId: readDeployment.artifact.id,
      taskRunId: readTask.id,
      visibleTools: readTools,
      deniedToolsAbsent: ['write', 'edit', 'pwsh'],
    },
    writeGuard: {
      roleId: writeRoleId,
      artifactId: writeDeployment.artifact.id,
      taskRunId: writeTask.id,
      denial: denial.event.data,
      fileCreated: false,
    },
  }, null, 2));
} catch (error) {
  console.error('\nFormal policy check failed:', error instanceof Error ? error.stack : error);
  process.exitCode = 1;
} finally {
  await stopTree(agent);
  if (agent && governance?.exitCode === null) {
    try {
      const data = await api('/runtime-instances');
      const current = data.items.find((item) => item.id === INSTANCE_ID);
      if (current) {
        await api(`/runtime-instances/${INSTANCE_ID}/heartbeat`, 'POST', {
          observedArtifactId: current.observed_artifact_id,
          observedDigest: current.observed_digest,
          status: 'offline',
          acceptNewTasks: false,
        });
      }
    } catch {
      // Best-effort offline reporting; never hide the test result.
    }
  }
  await stopTree(governance);
  await client?.end();
  rmSync(targetFile, { force: true });
}
