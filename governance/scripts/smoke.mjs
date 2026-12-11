// 治理面冒烟测试（覆盖全部 14 模块）——幂等版：每次运行用唯一 id 后缀，可反复跑
// 前提：治理面已启动、schema 已初始化
// 运行：node scripts/smoke.mjs   （可用 BASE_URL 覆盖，默认 http://localhost:3000）
import http from 'node:http';
import https from 'node:https';

// Node 16 无全局 fetch，这里做最小 polyfill（Node 18+ 跳过）
if (typeof globalThis.fetch !== 'function') {
  globalThis.fetch = (url, opts = {}) => {
    const u = new URL(url);
    const mod = u.protocol === 'https:' ? https : http;
    const { method = 'GET', headers = {}, body } = opts;
    return new Promise((resolve, reject) => {
      const req = mod.request(u, { method, headers }, (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () =>
          resolve({
            ok: res.statusCode >= 200 && res.statusCode < 300,
            status: res.statusCode,
            text: async () => data,
            json: async () => JSON.parse(data),
          }),
        );
      });
      req.on('error', reject);
      if (body) req.write(body);
      req.end();
    });
  };
}

const BASE = process.env.BASE_URL ?? 'http://localhost:3000';

// 唯一后缀：每次运行生成新的 id，避免「重复跑撞主键」
const RUN = Date.now().toString(36);
const ASSET = `tool.mes.read_workorder_${RUN}`;
const METRIC = `metric.production.oee_${RUN}`;
const PRESET = `preset.pmc-planning_${RUN}`;
const INSTANCE = `smoke-1-${RUN}`;
const SKILL = `sop-inspection-${RUN}`;
const SKILL2 = `smoke-skill-${RUN}`;
const SPACE = `smoke-space-${RUN}`;
const USER = `smoke-${RUN}`;

let pass = 0;
let fail = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
    pass += 1;
  } catch (e) {
    console.log(`  ✗ ${name}: ${e.message}`);
    fail += 1;
  }
}

async function j(url, opts = {}) {
  const res = await fetch(`${BASE}${url}`, opts);
  if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

function post(url, body) {
  return j(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

console.log('治理面冒烟测试开始');

// M0 健康检查
await check('healthz', () => j('/healthz'));

// M1-1 资产
await check('创建资产', () =>
  post('/assets', { id: ASSET, kind: 'tool', name: 'MES 工单读取', version: '1.0.0', owner: 'smoke' }));
await check('读取资产', () => j(`/assets/${ASSET}`));

// M1-2 语义
await check('登记指标', () => post('/semantics/metrics', { id: METRIC, name: 'OEE', owner: 'smoke' }));
await check('语义列表', () => j('/semantics'));

// M1-3 岗位档案
await check('注册岗位', () => post('/presets', { id: PRESET, post: '生产计划员(PMC)' }));
await check('岗位列表', () => j('/presets'));

// M2-1 实例
await check('实例注册', () => post('/instances', { instanceId: INSTANCE, tenant: 'plantA', post: 'PMC' }));
await check('实例心跳', () => post(`/instances/${INSTANCE}/heartbeat`, {}));
await check('实例列表', () => j('/instances'));

// M2-2 台账
await check('记录运行', () => post('/ledger', { who: USER, instanceId: INSTANCE, post: 'PMC', tools: [ASSET] }));
await check('台账查询', () => j(`/ledger?who=${USER}`));

// M3-2 授权
await check('角色分配', () => post('/roles/assign', { userId: USER, role: 'pmc' }));
await check('授权策略', () => post('/policy', { subject: 'pmc', resource: 'tool.mes.*', action: 'read' }));
await check('授权检查', async () => {
  // 身份只取认证上下文；不再传 ?user=。断言 Principal + Decision 已返回。
  const decision = await j(`/authz/check?resource=${ASSET}&action=read&list=true`);
  if (!decision.principal || !decision.decision || !decision.decision.policyDigest) {
    throw new Error('缺少 principal/decision/policyDigest');
  }
});

// M1-5 技能
await check('注册技能', () => post('/skills', { name: SKILL, description: '质检 SOP', content: '# 质检 SOP' }));
await check('技能列表', () => j('/skills'));

// M4 评估
await check('创建评测用例', () => post('/eval/cases', { scenario: `smoke-${RUN}`, goldenInput: { q: 'x' } }));
await check('门禁检查', () => j(`/eval/gate?assetId=${ASSET}&version=1.0.0`));

// M5-1 沉淀流水线
await check('产物候选', () => j('/flywheel/artifacts'));
await check('沉淀技能', () => post('/flywheel/promote', { name: SKILL2, description: '冒烟测试用沉淀技能（占位）', whenToUse: '仅在治理面冒烟测试场景使用', content: '# 沉淀' }));

// M2-5 团队空间
await check('创建空间', () => post('/spaces', { name: SPACE, owner: USER }));

// M2-3 看板 / M3-4 审计
await check('看板聚合', () => j('/dashboard/summary'));
await check('审计导出', () => j('/audit/events'));
await check('审计授权日志', () => j('/audit/authz'));

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
process.exit(fail > 0 ? 1 : 0);
