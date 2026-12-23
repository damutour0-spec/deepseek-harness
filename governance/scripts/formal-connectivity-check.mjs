// Real DSH connectivity check against an isolated governance port.
// Uses the existing database, but never stops or replaces the port-3000 service.
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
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

let governance;
let agent;
let client;
try {
  console.log('[1/6] Applying additive TaskRun migration...');
  client = new Client({ connectionString: DATABASE_URL });
  await client.connect();
  await client.query(readFileSync(new URL('../db/migration-v31-runtime-hardening.sql', import.meta.url), 'utf8'));

  console.log(`[2/6] Starting updated governance on isolated port ${GOV_PORT}...`);
  governance = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'src/index.ts'], {
    cwd: GOV_ROOT,
    env: {
      ...process.env,
      DATABASE_URL,
      PORT: String(GOV_PORT),
      AUTH_DISABLED: 'true',
      NATS_URL: 'nats://localhost:54222',
    },
    stdio: 'inherit',
  });
  await waitFor('governance readiness', async () => (await api('/../../healthz')).status === 'ok');

  console.log('[3/6] Building and approving a full-digest connectivity Release...');
  const suffix = Date.now().toString(36);
  const roleId = `role.connectivity-check-${suffix}`;
  await api('/roles', 'POST', { id: roleId, name: '正式节点只读连通性检查', description: 'No tools; connectivity verification only' });
  const pkg = await api(`/roles/${roleId}/packages`, 'POST', {
    versionLabel: '1.0.0',
    runtimeRequirements: { runtimeType: 'dsh', runtimeVersion: RUNTIME_VERSION },
  });
  const artifact = await api('/build-artifacts', 'POST', { rolePackageId: pkg.id, runtimeVersion: RUNTIME_VERSION });
  if (!/^sha256:[0-9a-f]{64}$/.test(artifact.content_digest)) throw new Error('full SHA-256 digest was not generated');
  const createdRelease = await api('/package-releases', 'POST', { artifactId: artifact.id });
  const release = await api(`/package-releases/${createdRelease.id}/approve`, 'POST', { approvedBy: 'formal-connectivity-check' });
  const enrollment = await api('/enrollment-tokens', 'POST', { nodeId: NODE_ID, tenantId: 'default', ttlSeconds: 600 });
  await api(`/runtime-instances/${INSTANCE_ID}/desired`, 'PUT', { desiredReleaseId: release.id, acceptNewTasks: true });
  await api('/release-targets', 'POST', { packageReleaseId: release.id, runtimeInstanceId: INSTANCE_ID, batchNo: 1 });
  const grant = await seedAssignmentGrantFixture({ databaseUrl: DATABASE_URL, tenantId: 'default', releaseId: release.id });
  await api('/runtime-assignments', 'POST', { runtimeInstanceId: INSTANCE_ID, roleId, desiredReleaseId: release.id, grantId: grant.grantId, acceptNewTasks: true });

  console.log('[4/6] Starting the real node agent and waiting for convergence...');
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
  const converged = await waitFor('artifact convergence', async () => {
    const data = await api('/runtime-instances');
    const instance = data.items.find((item) => item.id === INSTANCE_ID);
    if (instance?.status === 'drift') throw new Error(`agent entered drift; observed=${instance.observed_artifact_id}`);
    return instance?.observed_artifact_id === artifact.id && instance?.observed_digest === artifact.content_digest && instance?.drift === false
      ? instance
      : null;
  });
  console.log(`  ✓ ${converged.id} activated ${converged.observed_artifact_id}`);

  console.log('[5/6] Running a real read-only DSH task...');
  const task = await api('/task-runs', 'POST', {
    runtimeInstanceId: INSTANCE_ID,
    packageReleaseId: release.id,
    rolePackageId: pkg.id,
    input: { prompt: '这是平台接入连通性检查。不要调用任何工具，不要访问任何外部或工厂数据，只回复：NODE_CONNECTION_OK' },
  });
  await api(`/task-runs/${task.id}/dispatch`, 'POST', {});
  const completed = await waitFor('DSH task completion', async () => {
    const data = await api(`/task-runs?runtimeInstanceId=${encodeURIComponent(INSTANCE_ID)}`);
    const current = data.items.find((item) => item.id === task.id);
    return ['COMPLETED', 'FAILED'].includes(current?.status) ? current : null;
  }, 180000);
  if (completed.status === 'FAILED') throw new Error(`TaskRun ${task.id} failed: ${JSON.stringify(completed.result)}`);
  if (!completed.result) throw new Error('TaskRun completed without a persisted DSH result');
  const sdkEvents = completed.result.events ?? [];
  if (!JSON.stringify(completed.result).includes('NODE_CONNECTION_OK')) throw new Error('expected DSH output was not observed');
  const toolEvents = sdkEvents.filter((item) => /^tool[./]/.test(item.event?.type ?? ''));
  if (toolEvents.length) throw new Error(`read-only check unexpectedly invoked ${toolEvents.length} tool events`);
  const events = await api(`/events?taskRunId=${encodeURIComponent(task.id)}`);
  if (!events.items.some((event) => event.event_type === 'task.completed')) throw new Error('completion evidence was not reported');

  console.log('[6/6] Real connectivity check passed.');
  console.log(JSON.stringify({
    nodeId: NODE_ID,
    instanceId: INSTANCE_ID,
    runtimeVersion: RUNTIME_VERSION,
    releaseId: release.id,
    artifactId: artifact.id,
    contentDigest: artifact.content_digest,
    taskRunId: task.id,
    taskStatus: completed.status,
    result: {
      messageId: completed.result.messageId,
      eventCount: sdkEvents.length,
      eventTypes: [...new Set(sdkEvents.map((item) => item.event?.type))],
      toolEventCount: toolEvents.length,
      expectedOutputObserved: true,
    },
    evidenceEvents: events.items.length,
  }, null, 2));
} catch (error) {
  console.error('\nFormal connectivity check failed:', error instanceof Error ? error.stack : error);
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
}
