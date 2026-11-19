// 正式节点动态上下文验收：唯一标记只出现在加密 realtime 事实中，不出现在用户 prompt。
import { resolve } from 'node:path';
import { writeFile } from 'node:fs/promises';

const base = process.env.CONTROL_PLANE ?? 'http://127.0.0.1:3000';
const assignmentId = process.env.ASSIGNMENT_ID ?? 'asg.1793360288420';
const providerId = process.env.CONTEXT_PROVIDER_ID ?? 'cp.qms.ui-facts-mvz4l1dx';
const suffix = Date.now().toString(36);
const marker = `DYNAMIC_CTX_${suffix}`;
const proof = marker.slice(-8);
const dynamicText = `本次受控验收的动态标记为 ${marker}，该正文不得写入治理快照。`;
const reportPath = resolve(process.argv[2] ?? '../.runtime/context-delivery-live-verification.json');
const sleep = (ms) => new Promise((resolveWait) => setTimeout(resolveWait, ms));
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
  const task = await api('/task-runs', 'POST', {
    assignmentId,
    input: { prompt: '这是动态上下文实机验收。不要调用任何工具。请在受控上下文的 realtime 数据段找到验收标记，只回复该标记的最后 8 个字符，不要回复其他内容。' },
    contextComposition: {
      principal: { roles: ['reader'], scopes: ['plant-a'] },
      tokenBudget: 2000,
      realtimeProviderId: providerId,
      realtimeFacts: [{ key: `context-live-${suffix}`, name: '动态上下文验收', text: dynamicText, sourceRef: `request://context-live/${suffix}`, version: 'v1' }],
    },
  });
  if (!task.context_delivery_required || !task.context_snapshot_id) throw new Error('TaskRun did not require encrypted context delivery');
  await api(`/task-runs/${task.id}/dispatch`, 'POST', {});
  let completed;
  for (let i = 0; i < 100 && !completed; i++) {
    const tasks = await api(`/task-runs?assignmentId=${encodeURIComponent(assignmentId)}`);
    const current = tasks.items.find((item) => item.id === task.id);
    if (['COMPLETED', 'FAILED'].includes(current?.status)) completed = current;
    else await sleep(2000);
  }
  if (!completed) throw new Error(`TaskRun ${task.id} did not finish`);
  if (completed.status !== 'COMPLETED') throw new Error(`TaskRun ${task.id} failed`);
  const serializedResult = JSON.stringify(completed.result);
  if (!serializedResult.includes(proof)) throw new Error('model did not return the dynamic marker proof');
  if (serializedResult.includes(dynamicText) || serializedResult.includes(marker)) throw new Error('dynamic context plaintext or marker leaked into TaskRun result');
  const snapshot = await api(`/context-snapshots/${task.context_snapshot_id}`);
  if (snapshot.sensitiveTextStored !== false || !snapshot.contextDelivery?.acknowledged_at || snapshot.contextDelivery.available !== false) {
    throw new Error('delivery was not consumed or snapshot sensitivity boundary failed');
  }
  if (JSON.stringify(snapshot).includes(marker) || JSON.stringify(snapshot).includes(dynamicText) || 'envelope' in snapshot) {
    throw new Error('snapshot exposed dynamic context or ciphertext envelope');
  }
  const events = await api(`/events?taskRunId=${encodeURIComponent(task.id)}`);
  if (!events.items.some((event) => event.event_type === 'task.completed')) throw new Error('task.completed evidence missing');
  if (JSON.stringify(events).includes(dynamicText) || JSON.stringify(events).includes(marker)) throw new Error('dynamic context plaintext or marker leaked into evidence events');
  const sessionLogDeliveries = (completed.result?.events ?? []).filter((event) => event.event?.type === 'session-log-deepseek/delivery-accepted');
  if (sessionLogDeliveries.length) throw new Error('DSH session log delivery was accepted during the governed TaskRun');
  report = {
    ok: true,
    assignmentId,
    taskRunId: task.id,
    contextSnapshotId: task.context_snapshot_id,
    taskStatus: completed.status,
    contextDeliveryRequired: task.context_delivery_required,
    deliveryAcknowledged: Boolean(snapshot.contextDelivery.acknowledged_at),
    envelopeConsumed: snapshot.contextDelivery.available === false,
    sensitiveTextStored: snapshot.sensitiveTextStored,
    modelProofObserved: true,
    messageId: completed.result?.messageId ?? null,
    sdkEventCount: completed.result?.events?.length ?? 0,
    sessionLogDeliveryAcceptedEvents: sessionLogDeliveries.length,
    evidenceEventCount: events.items.length,
    completedAt: new Date().toISOString(),
  };
} catch (error) {
  report = { ok: false, assignmentId, error: error instanceof Error ? error.message : String(error) };
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  throw error;
}

await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(report, null, 2));
