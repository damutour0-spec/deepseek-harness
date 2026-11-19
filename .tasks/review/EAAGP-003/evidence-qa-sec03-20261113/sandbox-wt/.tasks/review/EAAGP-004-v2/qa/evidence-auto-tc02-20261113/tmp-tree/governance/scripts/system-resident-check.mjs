import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const base = process.env.CONTROL_PLANE ?? 'http://127.0.0.1:3000';
const instanceId = process.env.INSTANCE_ID ?? 'node-dsh-02';
const marker = process.env.VERIFY_MARKER ?? 'SYSTEM_RESIDENT_OK';
const reportPath = resolve(process.argv[2] ?? '../.runtime/system-resident-verification.json');
const startedAt = new Date().toISOString();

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

async function currentInstance() {
  const data = await api('/runtime-instances');
  const instance = data.items.find((item) => item.id === instanceId);
  if (!instance) throw new Error(`Runtime instance not found: ${instanceId}`);
  return instance;
}

let report;
try {
  const initial = await currentInstance();
  if (initial.status !== 'ready' || initial.drift || !initial.accept_new_tasks) {
    throw new Error(`Instance is not ready: ${JSON.stringify(initial)}`);
  }
  const assignmentData = await api(`/runtime-assignments?runtimeInstanceId=${encodeURIComponent(instanceId)}`);
  const assignment = assignmentData.items.find((item) => item.state === 'ready'
    && item.accept_new_tasks && item.observed_accept_new_tasks && !item.drift
    && item.desired_release_id === initial.desired_release_id);
  if (!assignment) throw new Error(`No ready Assignment for instance ${instanceId} and Release ${initial.desired_release_id}`);
  const task = await api('/task-runs', 'POST', {
    assignmentId: assignment.id,
    input: { prompt: `这是无人登录节点验收。不要调用任何工具，不要访问任何外部或工厂数据，只回复：${marker}` },
  });
  await api(`/task-runs/${task.id}/dispatch`, 'POST', {});

  const deadline = Date.now() + 180000;
  let completed;
  while (Date.now() < deadline) {
    const data = await api(`/task-runs?runtimeInstanceId=${encodeURIComponent(instanceId)}`);
    const current = data.items.find((item) => item.id === task.id);
    if (['COMPLETED', 'FAILED'].includes(current?.status)) {
      completed = current;
      break;
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 2000));
  }
  if (!completed) throw new Error(`TaskRun ${task.id} did not finish within 180 seconds`);
  if (completed.status !== 'COMPLETED') throw new Error(`TaskRun ${task.id} failed: ${JSON.stringify(completed.result)}`);
  if (!JSON.stringify(completed.result).includes(marker)) throw new Error(`Expected output ${marker} was not observed`);

  const events = await api(`/events?taskRunId=${encodeURIComponent(task.id)}`);
  if (!events.items.some((event) => event.event_type === 'task.completed')) {
    throw new Error(`TaskRun ${task.id} has no task.completed evidence`);
  }
  const sdkEvents = completed.result?.events ?? [];
  const final = await currentInstance();
  report = {
    ok: true,
    startedAt,
    completedAt: new Date().toISOString(),
    nodeId: final.node_id,
    instanceId,
    assignmentId: assignment.id,
    releaseId: initial.desired_release_id,
    artifactId: final.observed_artifact_id,
    observedDigest: final.observed_digest,
    instanceStatus: final.status,
    drift: final.drift,
    acceptNewTasks: final.accept_new_tasks,
    taskRunId: task.id,
    taskStatus: completed.status,
    messageId: completed.result?.messageId ?? null,
    expectedOutputObserved: true,
    sdkEventCount: sdkEvents.length,
    evidenceEventCount: events.items.length,
  };
} catch (error) {
  report = {
    ok: false,
    startedAt,
    completedAt: new Date().toISOString(),
    instanceId,
    error: error instanceof Error ? error.message : String(error),
  };
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  throw error;
}

await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(report, null, 2));
