// 2.3 故障演练脚本：租约过期 / 吊销 fail-closed / 事件幂等补传 / 漂移
// 用法：node scripts/fault-drill.mjs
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

console.log('v3.1 故障演练开始');

// 1. 短 TTL 租约过期 → fail-closed
let shortLease = null;
await check('签发短 TTL 租约（1 秒）', async () => { shortLease = await post('/leases', { runtimeInstanceId: 'dsh-drill', action: 'tool.mes.write', ttlSeconds: 1 }); });
await check('立即校验 valid=true', async () => { const r = await j(`/leases/${shortLease.id}/verify`); if (!r.valid) throw new Error('should be valid'); });
await check('等待 2 秒后校验 valid=false（过期 fail-closed）', async () => {
  await new Promise((r) => setTimeout(r, 2000));
  const r = await j(`/leases/${shortLease.id}/verify`);
  if (r.valid) throw new Error('expired lease should be invalid');
});

// 2. 吊销 → fail-closed
let lease2 = null;
await check('签发租约（1 小时）', async () => { lease2 = await post('/leases', { runtimeInstanceId: 'dsh-drill', action: 'tool.mes.read', ttlSeconds: 3600 }); });
await check('吊销租约', () => post(`/leases/${lease2.id}/revoke`, {}));
await check('吊销后校验 valid=false', async () => { const r = await j(`/leases/${lease2.id}/verify`); if (r.valid) throw new Error('revoked lease should be invalid'); });

// 3. 事件幂等补传（重复发送 duplicated）
await check('事件幂等补传', async () => {
  const eid = `evt-drill-${RUN}`;
  await post('/events', { eventId: eid, eventType: 'task.tool.completed', runtimeInstanceId: 'dsh-drill' });
  const r = await post('/events', { eventId: eid, eventType: 'task.tool.completed', runtimeInstanceId: 'dsh-drill' });
  if (!r.duplicated) throw new Error('expected duplicated:true');
});

// 4. 漂移检测
await check('漂移检测（Desired≠Observed → drift=true）', async () => {
  const inst = `dsh-drill-${RUN}`;
  const node = `node-drill-${RUN}`;
  await post('/nodes', { id: node });
  await post('/runtime-instances', { id: inst, nodeId: node });
  await j(`/runtime-instances/${inst}/desired`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ desiredReleaseId: 'rel.drill' }) });
  await post(`/runtime-instances/${inst}/heartbeat`, { status: 'ready', observedArtifactId: 'ba.old' });
  const list = await j('/runtime-instances');
  const i = list.items.find((x) => x.id === inst);
  if (!i?.drift) throw new Error('expected drift=true');
});

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
process.exit(fail > 0 ? 1 : 0);
