// v3.1 Fleet 冒烟：Node → RuntimeInstance → Desired → Heartbeat(Observed) → Drift → Event(幂等) → TaskRun
// 运行：node scripts/fleet-smoke.mjs
import http from 'node:http';
import https from 'node:https';

if (typeof globalThis.fetch !== 'function') {
  globalThis.fetch = (url, opts = {}) => {
    const u = new URL(url);
    const mod = u.protocol === 'https:' ? https : http;
    const { method = 'GET', headers = {}, body } = opts;
    return new Promise((resolve, reject) => {
      const req = mod.request(u, { method, headers }, (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, text: async () => data, json: async () => JSON.parse(data) }));
      });
      req.on('error', reject);
      if (body) req.write(body);
      req.end();
    });
  };
}

const BASE = (process.env.BASE_URL ?? 'http://localhost:3000') + '/api/v1';
const RUN = Date.now().toString(36);
const NODE = `node-${RUN}`;
const INST = `dsh-${RUN}`;

let pass = 0, fail = 0;
async function check(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); pass++; }
  catch (e) { console.log(`  ✗ ${name}: ${e.message}`); fail++; }
}
async function j(url, opts = {}) {
  const res = await fetch(`${BASE}${url}`, opts);
  if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json();
}
const post = (url, body) => j(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const put = (url, body) => j(url, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

console.log('v3.1 Fleet 冒烟测试开始');

let enrollmentToken;
await check('签发 enrollment token', async () => { const r = await post('/enrollment-tokens', { nodeId: NODE, tenantId: 'plantA' }); enrollmentToken = r.token; });
await check('注册节点', () => post('/nodes', { id: NODE, enrollmentToken }));
await check('注册实例', () => post('/runtime-instances', { id: INST, nodeId: NODE, runtimeType: 'dsh', runtimeVersion: '0.2.1-rc.2' }));
await check('准备可部署发布', async () => {
  const roleId = `role.fleet_${RUN}`;
  await post('/roles', { id: roleId, name: 'Fleet 冒烟岗位' });
  const pkg = await post(`/roles/${roleId}/packages`, { versionLabel: '1.0.0', assets: {} });
  const artifact = await post('/build-artifacts', { rolePackageId: pkg.id });
  const release = await post('/package-releases', { artifactId: artifact.id });
  const evaluation = await post('/evaluation-runs', { artifactId: artifact.id, datasetVersion: 'fleet-technical-v1' });
  if (evaluation.status !== 'passed') throw new Error('evaluation gate failed');
  const approved = await post(`/package-releases/${release.id}/approve`, { approvedBy: 'fleet-smoke' });
  if (approved.status !== 'APPROVED') throw new Error('status=' + approved.status);
  await put(`/runtime-instances/${INST}/desired`, { desiredReleaseId: release.id, acceptNewTasks: true });
});
await check('心跳上报 Observed（与 Desired 不一致→drift）', () => post(`/runtime-instances/${INST}/heartbeat`, { status: 'ready', observedArtifactId: 'ba.old', observedDigest: 'sha256:old', acceptNewTasks: true }));
await check('实例列表含 drift=true', async () => {
  const r = await j('/runtime-instances');
  const inst = r.items.find((x) => x.id === INST);
  if (!inst) throw new Error('instance not in list');
  if (!inst.drift) throw new Error('drift should be true');
});
await check('事件摄入', () => post('/events', { eventId: `evt-${RUN}`, eventType: 'task.tool.completed', runtimeInstanceId: INST, taskRunId: 'run-1' }));
await check('事件幂等（重复发送 duplicated）', async () => {
  const r = await post('/events', { eventId: `evt-${RUN}`, eventType: 'task.tool.completed', runtimeInstanceId: INST, taskRunId: 'run-1' });
  if (!r.duplicated) throw new Error('expected duplicated:true');
});
await check('无 Assignment 创建 TaskRun 被拒绝', async () => {
  const res = await fetch(`${BASE}/task-runs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ runtimeInstanceId: INST, packageReleaseId: 'rel.test', leaseId: `lease.fleet.${RUN}`, marketSessionId: `ses.fleet.${RUN}`, input: { prompt: 'fleet smoke task' } }) });
  const body = await res.json();
  if (res.status !== 409 || body.error?.code !== 'ASSIGNMENT_REQUIRED') throw new Error(`expected 409 ASSIGNMENT_REQUIRED, got ${res.status}`);
});
await check('节点列表', () => j('/nodes'));
await check('事件列表', () => j(`/events?runtimeInstanceId=${INST}`));

// 阶段 2：授权租约（签发 → 校验 → 吊销 → 失效）
let leaseId = null;
await check('签发租约', async () => {
  const lease = await post('/leases', { runtimeInstanceId: INST, action: 'tool.mes.read', ttlSeconds: 3600 });
  leaseId = lease.id;
});
await check('校验租约（valid=true）', async () => {
  const r = await j(`/leases/${leaseId}/verify`);
  if (!r.valid) throw new Error('lease should be valid');
});
await check('吊销租约', () => post(`/leases/${leaseId}/revoke`, {}));
await check('吊销后校验（valid=false）', async () => {
  const r = await j(`/leases/${leaseId}/verify`);
  if (r.valid) throw new Error('lease should be revoked');
});

// 阶段 2：回归样本（失败事件 → 候选 → 提升评测集）
await check('生成失败样本', async () => {
  await post('/events', { eventId: `evt-fail-${RUN}`, eventType: 'task.tool.failed', runtimeInstanceId: INST, taskRunId: 'run-1' });
  await post('/eval/samples/generate', {});
});
await check('提升样本为评测用例', () => post(`/eval/samples/sample.evt-fail-${RUN}/promote`, { scenario: 'tool-failure-regression', goldenExpect: { ok: true } }));

// 阶段 2：L0/L2 评估聚合
await check('L0 运行可靠性聚合', () => j('/eval/l0'));
await check('L2 治理安全聚合', () => j('/eval/l2'));

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
process.exit(fail > 0 ? 1 : 0);
