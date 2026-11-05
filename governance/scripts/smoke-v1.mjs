// v3.1 五层资产模型冒烟测试（/api/v1）——幂等：每次运行唯一后缀
// 覆盖：Asset→AssetVersion→publish、Variant、RoleDefinition→RolePackage、
//       BuildArtifact、PackageRelease→approve
// 运行：node scripts/smoke-v1.mjs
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
const ASSET = `tool.qms.read_record_${RUN}`;
const ROLE = `role.quality-anomaly_${RUN}`;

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

console.log('v3.1 五层资产模型冒烟测试开始');

// 1. Asset → AssetVersion → publish
await check('创建资产定义', () => post('/assets', { id: ASSET, kind: 'tool', name: 'QMS记录读取' }));
await check('创建资产版本', () => post(`/assets/${ASSET}/versions`, { version: '1.0.0', schema: { runtimeToolName: 'read' }, source: { type: 'smoke', reference: RUN } }));
await check('资产技术评估', async () => { const r = await post('/asset-evaluation-runs', { assetVersionId: `${ASSET}@1.0.0`, datasetVersion: 'asset-smoke-v1' }); if (r.status !== 'passed') throw new Error(JSON.stringify(r.checks)); });
await check('发布资产版本', () => post(`/assets/${ASSET}/versions/1.0.0/publish`, {}));
await check('读取资产（含版本）', () => j(`/assets/${ASSET}`));

// 2. Variant
await check('创建 Variant', () => post('/variants', { id: `var.${RUN}`, assetId: ASSET, parentVersionId: `${ASSET}@1.0.0`, overlay: { threshold: 0.8 } }));

// 3. RoleDefinition → RolePackage
await check('创建岗位定义', () => post('/roles', { id: ROLE, name: '质量异常分析' }));
await check('组装岗位包', () => post(`/roles/${ROLE}/packages`, { versionLabel: '1.0.0', assets: { tools: [{ assetId: ASSET, versionId: `${ASSET}@1.0.0` }] } }));

// 4. BuildArtifact
let artifactId = null;
await check('构建产物', async () => {
  const art = await post('/build-artifacts', { rolePackageId: `${ROLE}@1.0.0` });
  artifactId = art.id;
});

// 5. PackageRelease → approve
let releaseId = null;
await check('创建发布', async () => {
  const rel = await post('/package-releases', { artifactId });
  releaseId = rel.id;
});
await check('最终产物技术评估', async () => { const r = await post('/evaluation-runs', { artifactId, datasetVersion: 'artifact-smoke-v1' }); if (r.status !== 'passed') throw new Error(JSON.stringify(r.checks)); });
await check('审批发布（绑定 digest 与评估）', () => post(`/package-releases/${releaseId}/approve`, { approvedBy: 'smoke' }));

// 6. 列表（游标分页）
await check('资产列表（分页）', () => j('/assets?limit=10'));
await check('岗位包列表', () => j('/role-packages'));
await check('发布列表', () => j('/package-releases'));

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
process.exit(fail > 0 ? 1 : 0);
