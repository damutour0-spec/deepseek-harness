// 生产治理全链路 smoke：岗位包 → 构建 → 发布 → 审批 → 部署 → Assignment → 节点 → TaskRun → 台账
// 用法：node scripts/chain-smoke.mjs（幂等，RUN 后缀，可重复跑）
import http from 'node:http';
import https from 'node:https';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { decryptContextDelivery } from '../../node-agent/context-delivery.mjs';
import { seedActiveSessionLease } from './session-lease-fixture.mjs';
import { seedAssembledTaskDefinitionVersion } from './task-definition-fixture.mjs';
import { seedAssignmentGrantFixture } from './assignment-grant-fixture.mjs';

if (typeof globalThis.fetch !== 'function') {
  globalThis.fetch = (url, opts = {}) => {
    const u = new URL(url);
    const mod = u.protocol === 'https:' ? https : http;
    const { method = 'GET', headers = {}, body } = opts;
    return new Promise((resolve, reject) => {
      const req = mod.request(u, { method, headers }, (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, text: async () => data, json: async () => JSON.parse(data || 'null') }));
      });
      req.on('error', reject);
      if (body) req.write(body);
      req.end();
    });
  };
}

const BASE = (process.env.BASE_URL ?? 'http://localhost:3000') + '/api/v1';
const RUN = Date.now().toString(36);
const ROLE = `role.quality-anomaly_${RUN}`;
const NODE = `node-${RUN}`;
const INST = `dsh-${RUN}`;

let pass = 0, fail = 0;
async function check(name, fn) { try { await fn(); console.log(`  ✓ ${name}`); pass++; } catch (e) { console.log(`  ✗ ${name}: ${e.message}`); fail++; } }
async function j(url, opts = {}) {
  const res = await fetch(`${BASE}${url}`, opts);
  if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json();
}
const post = (url, body) => j(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const put = (url, body) => j(url, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

console.log('v3.1 生产治理全链路 smoke 开始');
let pkgId, artId, artDigest, relId, assignmentId, assignmentScopeDigest, runId, enrollmentToken, contextVersionId, contextProviderId, contextSnapshotId;
let taskDefinitionVersionId;
let contextIdentity, contextDelivery;
const dynamicMarker = `动态下发标记-${RUN}`;
const contextLeaseId = `lease.context.${RUN}`;
const sessionLeaseId = `lease.session.${RUN}`;
const marketSessionId = `ses.chain.${RUN}`;
const taskRunBody = (extra) => ({
  assignmentId, leaseId: sessionLeaseId, marketSessionId,
  ...(taskDefinitionVersionId ? { taskDefinitionVersionId } : {}),
  ...extra,
});

// 1. 岗位包
await check('创建岗位', async () => { await post('/roles', { id: ROLE, name: '质量异常分析' }); });
await check('发布精确企业上下文 AssetVersion', async () => {
  const id = `schema.context.chain.${RUN}`;
  await post('/assets', { id, kind: 'schema', name: 'TaskRun 企业上下文契约' });
  const version = await post(`/assets/${id}/versions`, { version: '1.0.0', schema: { type: 'object', description: '企业安全规则不可覆盖'.repeat(10), properties: { tenantId: { type: 'string' } } }, deps: [], acl: {}, source: { suite: 'chain-task-context' } });
  contextVersionId = version.id;
  await post('/asset-evaluation-runs', { assetVersionId: version.id, datasetVersion: 'chain-context-v1' });
  await post(`/assets/${id}/versions/1.0.0/publish`, {});
});
await check('组装岗位包并固定企业上下文版本', async () => { const r = await post(`/roles/${ROLE}/packages`, { versionLabel: '1.0.0', assets: { contexts: [{ versionId: contextVersionId, section: 'enterprise' }] } }); pkgId = r.id; });

// 2. 构建
await check('构建产物（生成完整 SHA-256 digest）', async () => {
  const r = await post('/build-artifacts', { rolePackageId: pkgId });
  artId = r.id; artDigest = r.content_digest;
  if (!/^sha256:[0-9a-f]{64}$/.test(artDigest ?? '')) throw new Error('invalid content_digest');
});

// 3. 发布
await check('创建发布（PENDING_APPROVAL）', async () => { const r = await post('/package-releases', { artifactId: artId }); relId = r.id; if (r.status !== 'PENDING_APPROVAL') throw new Error('status=' + r.status); });

// 4. 最终产物技术评估与发布审批（必须绑定同一 digest）
await check('未评估发布不能审批', async () => {
  const res = await fetch(`${BASE}/package-releases/${relId}/approve`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  const body = await res.json();
  if (res.status !== 409 || body.error?.code !== 'ARTIFACT_EVALUATION_REQUIRED') throw new Error(`expected ARTIFACT_EVALUATION_REQUIRED, got ${res.status}`);
});
await check('最终 BuildArtifact 技术评估通过', async () => { const r = await post('/evaluation-runs', { artifactId: artId, datasetVersion: 'chain-technical-v1' }); if (r.status !== 'passed' || r.gateDecision !== 'passed') throw new Error('evaluation gate failed'); });
await check('审批通过（APPROVED + 签名 + evaluationRunId）', async () => { const r = await post(`/package-releases/${relId}/approve`, { approvedBy: 'smoke' }); if (r.status !== 'APPROVED' || !r.signature || !r.evaluation_run_id) throw new Error('status=' + r.status); });

// 5. 统一部署（节点 + 实例 + 发布目标）
await check('无 token 注册节点被拒绝', async () => {
  const res = await fetch(`${BASE}/nodes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: `${NODE}-unauthorized` }) });
  if (res.status !== 401) throw new Error(`expected 401, got ${res.status}`);
});
await check('签发 enrollment token', async () => { const r = await post('/enrollment-tokens', { nodeId: NODE, tenantId: 'default' }); enrollmentToken = r.token; });
await check('使用 token 注册节点', () => post('/nodes', { id: NODE, enrollmentToken }));
await check('注册实例', () => post('/runtime-instances', { id: INST, nodeId: NODE }));
await check('下发部署目标（灰度批次）', async () => { await post('/release-targets', { packageReleaseId: relId, runtimeInstanceId: INST, batchNo: 1 }); });

// 6. Assignment 是发布与调度权威；实例 Desired 仅验证旧版兼容字段。
await check('配置 Assignment（实例×岗位→发布）', async () => {
  const grant = await seedAssignmentGrantFixture({ tenantId: 'default', releaseId: relId });
  const r = await post('/runtime-assignments', { runtimeInstanceId: INST, roleId: ROLE, desiredReleaseId: relId, grantId: grant.grantId, acceptNewTasks: true });
  assignmentId = r.id;
  assignmentScopeDigest = r.scope_digest;
});
await check('设置实例兼容 DesiredState', () => put(`/runtime-instances/${INST}/desired`, { desiredReleaseId: relId, acceptNewTasks: true }));
await check('准备可绑定的 SessionLease', () => seedActiveSessionLease({ tenantId: 'default', sessionId: marketSessionId, leaseId: sessionLeaseId }));
await check('Assignment 未收敛时不能创建 TaskRun', async () => {
  const res = await fetch(`${BASE}/task-runs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(taskRunBody({ input: { prompt: 'must fail closed' } })) });
  const body = await res.json();
  if (res.status !== 409 || body.error?.code !== 'ASSIGNMENT_NOT_READY') throw new Error(`expected ASSIGNMENT_NOT_READY, got ${res.status} ${JSON.stringify(body)}`);
});

// 7. 节点 Desired/Observed：Assignment 心跳由真实状态派生 ready，不能直接伪造。
await check('Release ID 误作 Artifact ID → drift=true', async () => {
  await post(`/runtime-instances/${INST}/heartbeat`, { observedArtifactId: relId, observedDigest: artDigest, status: 'ready', acceptNewTasks: true });
  await post(`/runtime-assignments/${assignmentId}/heartbeat`, { observedArtifactId: relId, observedDigest: artDigest, scopeDigest: assignmentScopeDigest, status: 'ready', acceptNewTasks: true });
  const l = await j('/runtime-assignments'); const a = l.items.find((x) => x.id === assignmentId);
  if (!a.drift || a.state !== 'drift' || a.observed_accept_new_tasks) throw new Error('expected assignment drift=true');
});
await check('Artifact 正确但 digest 错误 → drift=true', async () => {
  await post(`/runtime-instances/${INST}/heartbeat`, { observedArtifactId: artId, observedDigest: 'sha256:wrong', status: 'ready', acceptNewTasks: true });
  await post(`/runtime-assignments/${assignmentId}/heartbeat`, { observedArtifactId: artId, observedDigest: 'sha256:wrong', scopeDigest: assignmentScopeDigest, status: 'ready', acceptNewTasks: true });
  const l = await j('/runtime-assignments'); const a = l.items.find((x) => x.id === assignmentId);
  if (!a.drift || a.state !== 'drift') throw new Error('expected assignment drift=true');
});
await check('Artifact ID + digest 正确 → Assignment 可接单', async () => {
  await post(`/runtime-instances/${INST}/heartbeat`, { observedArtifactId: artId, observedDigest: artDigest, status: 'ready', acceptNewTasks: true });
  const r = await post(`/runtime-assignments/${assignmentId}/heartbeat`, { observedArtifactId: artId, observedDigest: artDigest, scopeDigest: assignmentScopeDigest, status: 'ready', acceptNewTasks: true });
  if (r.drift || r.state !== 'ready' || !r.observed_accept_new_tasks) throw new Error('expected assignment ready');
});
await check('准备已装配 Task Definition Version 夹具（隔离库直写，非生产铸版）', async () => {
  taskDefinitionVersionId = await seedAssembledTaskDefinitionVersion({ assignmentId });
  if (!taskDefinitionVersionId || !taskDefinitionVersionId.endsWith('@v1')) throw new Error('task definition fixture was not assembled');
});

// 8. TaskRun 从 Assignment 派生并冻结执行事实。
await check('客户端不能替换 Assignment Release', async () => {
  const res = await fetch(`${BASE}/task-runs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(taskRunBody({ packageReleaseId: 'rel.other', input: { prompt: 'must fail' } })) });
  const body = await res.json();
  if (res.status !== 409 || body.error?.code !== 'TASK_RELEASE_MISMATCH') throw new Error(`expected TASK_RELEASE_MISMATCH, got ${res.status}`);
});
await check('注册 TaskRun request-facts ContextProvider', async () => {
  const r = await post('/context-providers', { id: `cp.chain.facts-${RUN}`, sourceKind: 'request-facts', supportedScopes: ['plant-a'], freshnessSeconds: 30, authRequirements: { roles: ['reader'] }, config: {} });
  contextProviderId = r.id;
});
await check('Provider 级权限拒绝时不创建正式 TaskRun', async () => {
  const res = await fetch(`${BASE}/task-runs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(taskRunBody({ input: { prompt: 'must fail' }, contextComposition: { principal: { roles: [], scopes: [] }, realtimeProviderId: contextProviderId, realtimeFacts: [{ text: '无权读取', sourceRef: 'request://denied' }] } })) });
  const body = await res.json();
  if (res.status !== 403 || body.error?.code !== 'CONTEXT_PROVIDER_ACCESS_DENIED') throw new Error(`expected provider deny, got ${res.status} ${JSON.stringify(body)}`);
});
await check('稳定上下文超预算时 TaskRun 安全失败', async () => {
  const res = await fetch(`${BASE}/task-runs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(taskRunBody({ input: { prompt: 'must fail' }, contextComposition: { tokenBudget: 100 } })) });
  const body = await res.json();
  if (res.status !== 409 || body.error?.code !== 'TASK_CONTEXT_OVER_BUDGET') throw new Error(`expected stable over budget, got ${res.status} ${JSON.stringify(body)}`);
});
await check('目标实例缺少上下文公钥时安全失败', async () => {
  const res = await fetch(`${BASE}/task-runs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(taskRunBody({ input: { prompt: 'must fail closed' } })) });
  const body = await res.json();
  if (res.status !== 409 || body.error?.code !== 'CONTEXT_DELIVERY_KEY_REQUIRED') throw new Error(`expected delivery key requirement, got ${res.status} ${JSON.stringify(body)}`);
});
await check('节点注册 X25519 上下文公钥与指纹', async () => {
  const pair = generateKeyPairSync('x25519');
  const publicKey = pair.publicKey.export({ format: 'der', type: 'spki' });
  contextIdentity = {
    privateKey: pair.privateKey,
    publicKey: publicKey.toString('base64url'),
    keyId: 'sha256:' + createHash('sha256').update(publicKey).digest('hex'),
  };
  const registered = await post('/runtime-instances', { id: INST, nodeId: NODE, contextPublicKey: contextIdentity.publicKey, contextKeyId: contextIdentity.keyId });
  if (registered.context_key_id !== contextIdentity.keyId) throw new Error('context key was not registered');
});
await check('创建 TaskRun（固定 Assignment/Artifact/Runtime/ContextSnapshot）', async () => {
  const r = await post('/task-runs', taskRunBody({ input: { prompt: '分析异常单 AN-2026-1842' }, contextComposition: {
    principal: { roles: ['reader'], scopes: ['plant-a'] }, tokenBudget: 650,
    workProviderId: contextProviderId,
    workFacts: [{ key: 'work-order', text: '当前工单事实'.repeat(45), sourceRef: `request://work/${RUN}`, version: 'work-v1' }, { key: 'restricted', text: `受限TaskRun正文-${RUN}`, sourceRef: 'request://restricted', acl: { roles: ['quality-expert'] } }],
    realtimeProviderId: contextProviderId,
    realtimeFacts: [{ key: 'device-state', text: `${dynamicMarker}；` + '实时设备状态'.repeat(45), sourceRef: `request://device/${RUN}`, version: 'observation-v1' }],
  } }));
  runId = r.id; contextSnapshotId = r.context_snapshot_id;
  if (r.input?.prompt !== '分析异常单 AN-2026-1842') throw new Error('task input not persisted');
  if (r.assignment_id !== assignmentId || r.package_release_id !== relId || r.role_package_id !== pkgId || r.artifact_id !== artId) throw new Error('assignment-derived facts not persisted');
  if (r.runtime_type !== 'dsh' || !r.runtime_version || !r.context_snapshot_id || r.context_delivery_required !== true) throw new Error('runtime, context snapshot or delivery requirement not fixed');
});
await check('正式 ContextSnapshot 保留组合证据且不保存敏感正文', async () => {
  const snapshot = await j(`/context-snapshots/${contextSnapshotId}`);
  if (snapshot.status !== 'passed' || snapshot.stable_asset_versions[0]?.versionId !== contextVersionId) throw new Error('stable context not derived from RolePackage');
  if (!snapshot.provider_ids.includes(contextProviderId) || snapshot.denied_count !== 1 || snapshot.trimmed_count < 1) throw new Error('provider ACL or trimming evidence missing');
  if (!snapshot.runtime_context_hash || !snapshot.observed_at || !snapshot.expires_at || snapshot.manifest[0]?.section !== 'enterprise') throw new Error('snapshot hash/freshness/order missing');
  if (JSON.stringify(snapshot).includes(`受限TaskRun正文-${RUN}`) || JSON.stringify(snapshot).includes(dynamicMarker) || 'injected' in snapshot || 'envelope' in snapshot || snapshot.sensitiveTextStored !== false) throw new Error('sensitive dynamic text or envelope was persisted in the snapshot API');
  if (snapshot.contextDelivery?.available !== true) throw new Error('short-lived encrypted delivery is missing');
});
await check('派发 TaskRun（PENDING→DISPATCHING）', () => post(`/task-runs/${runId}/dispatch`, {}));
await check('错误实例不能领取上下文密文', async () => {
  const res = await fetch(`${BASE}/task-runs/${runId}/context-delivery`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ runtimeInstanceId: `${INST}-other`, leaseId: contextLeaseId }) });
  if (res.status !== 403) throw new Error(`expected instance denial, got ${res.status}`);
});
await check('目标实例领取短期密文且响应不包含明文', async () => {
  contextDelivery = await post(`/task-runs/${runId}/context-delivery`, { runtimeInstanceId: INST, leaseId: contextLeaseId });
  if (!contextDelivery.envelope?.ciphertext || JSON.stringify(contextDelivery).includes(dynamicMarker)) throw new Error('delivery envelope or plaintext boundary is invalid');
});
await check('节点真实解密并验证稳定段、动态段与任务绑定', async () => {
  const binding = {
    taskId: contextDelivery.taskRunId, assignmentId: contextDelivery.assignmentId,
    snapshotId: contextDelivery.snapshotId, runtimeContextHash: contextDelivery.runtimeContextHash,
    expiresAt: new Date(contextDelivery.expiresAt).toISOString(),
  };
  const payload = decryptContextDelivery(contextDelivery, contextIdentity, binding);
  const sections = payload.contexts.map((item) => item.section);
  if (!sections.includes('enterprise') || !sections.includes('work') || !sections.includes('realtime')) throw new Error(`missing context sections: ${sections}`);
  if (!payload.contexts.some((item) => item.text.includes(dynamicMarker))) throw new Error('dynamic marker was not delivered');
});
await check('同一租约可重试，不同租约被拒绝', async () => {
  const retry = await post(`/task-runs/${runId}/context-delivery`, { runtimeInstanceId: INST, leaseId: contextLeaseId });
  if (retry.envelope.ciphertext !== contextDelivery.envelope.ciphertext) throw new Error('lease retry changed ciphertext');
  const res = await fetch(`${BASE}/task-runs/${runId}/context-delivery`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ runtimeInstanceId: INST, leaseId: `lease.other.${RUN}` }) });
  if (res.status !== 409) throw new Error(`expected lease conflict, got ${res.status}`);
});
await check('确认后一次性消费密文，仅保留审计元数据', async () => {
  const ack = await post(`/task-runs/${runId}/context-delivery/ack`, { runtimeInstanceId: INST, leaseId: contextLeaseId });
  if (ack.acknowledged !== true) throw new Error('delivery was not acknowledged');
  const res = await fetch(`${BASE}/task-runs/${runId}/context-delivery`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ runtimeInstanceId: INST, leaseId: contextLeaseId }) });
  if (res.status !== 410) throw new Error(`expected consumed delivery, got ${res.status}`);
  const snapshot = await j(`/context-snapshots/${contextSnapshotId}`);
  if (!snapshot.contextDelivery?.acknowledged_at || snapshot.contextDelivery.available !== false || 'envelope' in snapshot.contextDelivery) throw new Error('consumed envelope or audit metadata is invalid');
  const runs = await j(`/task-runs?assignmentId=${assignmentId}`);
  if (JSON.stringify(runs).includes(dynamicMarker) || JSON.stringify(runs).includes('ephemeralPublicKey')) throw new Error('TaskRun list leaked context or envelope');
});
await check('启动 TaskRun（DISPATCHING→RUNNING）', () => post(`/task-runs/${runId}/start`, {}));
await check('完成 TaskRun（保存执行结果）', async () => {
  const r = await post(`/task-runs/${runId}/complete`, { result: { output: '异常分析完成' } });
  if (r.status !== 'COMPLETED' || r.result?.output !== '异常分析完成') throw new Error('task result not persisted');
});

// 9. 台账（证据）
await check('上报证据事件', async () => { await post('/events', { eventId: `evt.${runId}.completed`, eventType: 'task.completed', runtimeInstanceId: INST, taskRunId: runId }); });
await check('查询证据时间线', async () => { const r = await j(`/events?taskRunId=${runId}`); if (!r.items.length) throw new Error('no events for taskRun'); });

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
process.exit(fail > 0 ? 1 : 0);
