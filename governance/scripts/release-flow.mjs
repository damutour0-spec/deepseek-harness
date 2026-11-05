// 发布链路演示：资产 → 岗位包 → 构建 → 发布 → 审批 → NATS 通知验证
// 用法：node scripts/release-flow.mjs
import { connect, StringCodec } from 'nats';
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
const NATS_URL = process.env.NATS_URL ?? 'nats://localhost:4222';
const RUN = Date.now().toString(36);
const ASSET = `tool.qms.read_record_${RUN}`;
const ROLE = `role.quality-anomaly_${RUN}`;

async function post(url, body) {
  const res = await fetch(`${BASE}${url}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

console.log('发布链路演示开始（含 NATS 通知验证）');

// 先订阅 NATS releases.approved（在审批前订阅，确保能收到通知）
let notified = null;
let nc = null;
try {
  nc = await connect({ servers: NATS_URL, maxReconnectAttempts: 2, reconnectTimeWait: 1000 });
  const sc = StringCodec();
  const sub = nc.subscribe('releases.approved');
  (async () => {
    for await (const m of sub) {
      notified = JSON.parse(sc.decode(m.data));
      console.log('  ✓ 收到 NATS 通知 releases.approved:', JSON.stringify(notified).slice(0, 200));
      break;
    }
  })();
  console.log('  ✓ 已订阅 NATS releases.approved');
} catch (e) {
  console.log('  ✗ NATS 不可用:', e.message);
}

// 1. 资产定义 + 版本 + 发布
await post('/assets', { id: ASSET, kind: 'tool', name: 'QMS记录读取' });
await post(`/assets/${ASSET}/versions`, { version: '1.0.0', schema: { runtimeToolName: 'read' }, source: { type: 'release-flow', reference: RUN } });
await post('/asset-evaluation-runs', { assetVersionId: `${ASSET}@1.0.0`, datasetVersion: 'release-flow-asset-v1' });
await post(`/assets/${ASSET}/versions/1.0.0/publish`, {});
console.log('  ✓ 资产 1.0.0 已发布');

// 2. 岗位 + 岗位包
await post('/roles', { id: ROLE, name: '质量异常分析' });
await post(`/roles/${ROLE}/packages`, { versionLabel: '1.0.0', assets: { tools: [{ assetId: ASSET, versionId: `${ASSET}@1.0.0` }] } });
console.log('  ✓ 岗位包已组装');

// 3. 构建产物
const art = await post('/build-artifacts', { rolePackageId: `${ROLE}@1.0.0` });
console.log('  ✓ 构建产物:', art.id, 'digest=', art.content_digest);

// 4. 发布 + 审批（会触发 NATS releases.approved）
const rel = await post('/package-releases', { artifactId: art.id });
console.log('  ✓ 发布已创建:', rel.id);
await post('/evaluation-runs', { artifactId: art.id, datasetVersion: 'release-flow-artifact-v1' });
const approved = await post(`/package-releases/${rel.id}/approve`, { approvedBy: 'smoke' });
console.log('  ✓ 审批通过，签名:', approved.signature);

// 5. 等待 NATS 通知（最多 3 秒）
await new Promise((r) => setTimeout(r, 3000));
console.log('\n结果:', notified ? '✓ NATS 通知验证通过（全链打通）' : '✗ 未收到 NATS 通知（检查 NATS_URL 或治理面 NATS 连接）');

if (nc) await nc.close();
process.exit(notified ? 0 : 1);
