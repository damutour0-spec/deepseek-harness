// 使用独立短生命周期真实节点验证 Assignment D1；不连接或替代正式 SYSTEM 实例。
import { spawn, spawnSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { seedAssignmentGrantFixture } from './assignment-grant-fixture.mjs';

const base = process.env.CONTROL_PLANE ?? 'http://127.0.0.1:3000';
const DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://mfg:mfg@localhost:5432/mfg_governance';
const releaseId = process.env.RELEASE_ID ?? 'rel.1793360288402';
const roleId = process.env.ASSIGNMENT_ROLE_ID ?? 'role.signed-release-mvuweulj';
const suffix = Date.now().toString(36);
const instanceId = `dsh-assignment-${suffix}`;
const nodeId = `node-assignment-${suffix}`;
const marker = `ASSIGNMENT_D1_${suffix}`;
const reportPath = resolve(process.argv[2] ?? '../.runtime/assignment-d1-live-verification.json');
const sleep = (ms) => new Promise((resolveWait) => setTimeout(resolveWait, ms));
let child;
let assignmentId;
let report;

async function api(path, method = 'GET', body) {
  const response = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${JSON.stringify(data)}`);
  return data;
}

try {
  const enrollment = await api('/enrollment-tokens', 'POST', { nodeId, tenantId: 'default', ttlSeconds: 900 });
  child = spawn(process.execPath, ['node-agent.mjs'], {
    cwd: resolve('../node-agent'),
    env: {
      ...process.env,
      NODE_ID: nodeId,
      INSTANCE_ID: instanceId,
      ENROLLMENT_TOKEN: enrollment.token,
      CONTROL_PLANE: base,
      HEARTBEAT_MS: '2000',
      RECONCILE_MS: '2000',
      POLL_MS: '1000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stdout.on('data', (data) => process.stdout.write(data));
  child.stderr.on('data', (data) => process.stderr.write(data));

  // 节点注册后再创建 Assignment，避免绕过真实注册与激活过程。
  let registered = false;
  for (let i = 0; i < 40 && !registered; i++) {
    const instances = await api('/runtime-instances');
    registered = instances.items.some((item) => item.id === instanceId);
    if (!registered) await sleep(500);
  }
  if (!registered) throw new Error('temporary node did not register');
  const grant = await seedAssignmentGrantFixture({ databaseUrl: DATABASE_URL, tenantId: 'default', releaseId });
  const assignment = await api('/runtime-assignments', 'POST', {
    runtimeInstanceId: instanceId, roleId, desiredReleaseId: releaseId, grantId: grant.grantId, acceptNewTasks: true,
  });
  assignmentId = assignment.id;

  let ready;
  for (let i = 0; i < 60 && !ready; i++) {
    const assignments = await api(`/runtime-assignments?runtimeInstanceId=${encodeURIComponent(instanceId)}`);
    ready = assignments.items.find((item) => item.id === assignmentId
      && item.state === 'ready' && item.observed_accept_new_tasks && !item.drift);
    if (!ready) await sleep(1000);
  }
  if (!ready) throw new Error('temporary Assignment did not converge');

  const task = await api('/task-runs', 'POST', {
    assignmentId,
    input: { prompt: `这是 Assignment 权威协议验收。不要调用任何工具，不要访问任何外部或工厂数据，只回复：${marker}` },
  });
  if (task.assignment_id !== assignmentId || task.package_release_id !== releaseId
    || !task.artifact_id || !task.runtime_version || !task.context_snapshot_id) {
    throw new Error(`TaskRun fixed facts are incomplete: ${JSON.stringify(task)}`);
  }
  await api(`/task-runs/${task.id}/dispatch`, 'POST', {});
  let completed;
  for (let i = 0; i < 90 && !completed; i++) {
    const tasks = await api(`/task-runs?assignmentId=${encodeURIComponent(assignmentId)}`);
    const current = tasks.items.find((item) => item.id === task.id);
    if (['COMPLETED', 'FAILED'].includes(current?.status)) completed = current;
    else await sleep(2000);
  }
  if (!completed) throw new Error(`TaskRun ${task.id} did not finish`);
  if (completed.status !== 'COMPLETED') throw new Error(`TaskRun failed: ${JSON.stringify(completed.result)}`);
  if (!JSON.stringify(completed.result).includes(marker)) throw new Error('expected model output marker not observed');
  const events = await api(`/events?taskRunId=${encodeURIComponent(task.id)}`);
  if (!events.items.some((event) => event.event_type === 'task.completed')) throw new Error('task.completed evidence missing');
  report = {
    ok: true, nodeId, instanceId, assignmentId, releaseId,
    artifactId: task.artifact_id, contextSnapshotId: task.context_snapshot_id,
    taskRunId: task.id, taskStatus: completed.status,
    messageId: completed.result?.messageId ?? null,
    sdkEventCount: completed.result?.events?.length ?? 0,
    evidenceEventCount: events.items.length,
    completedAt: new Date().toISOString(),
  };
} catch (error) {
  report = { ok: false, nodeId, instanceId, assignmentId, error: error instanceof Error ? error.message : String(error) };
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  throw error;
} finally {
  if (child && !child.killed) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else child.kill('SIGTERM');
  }
  if (assignmentId) {
    try {
      const instances = await api('/runtime-instances');
      const current = instances.items.find((item) => item.id === instanceId);
      await api(`/runtime-instances/${instanceId}/heartbeat`, 'POST', {
        observedArtifactId: current?.observed_artifact_id ?? null,
        observedDigest: current?.observed_digest ?? null,
        status: 'offline', acceptNewTasks: false,
      });
      await api(`/runtime-assignments/${assignmentId}/heartbeat`, 'POST', {
        observedArtifactId: current?.observed_artifact_id ?? null,
        observedDigest: current?.observed_digest ?? null,
        status: 'offline', acceptNewTasks: false,
      });
    } catch (error) {
      console.error(`temporary node offline report failed: ${error.message}`);
    }
  }
}

await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(report, null, 2));
