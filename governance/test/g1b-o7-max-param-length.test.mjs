// G1-OL / O-7：Fastify `maxParamLength`（默认 100）超长参数在**路由器层**直接 414，
// `onRequest` / `onError` / `setErrorHandler` / `onSend` 全部不执行 → **应用层无法审计**。
//
// 本文件是**行为边界回归**（不是功能测试）：它把 Fastify 5 的这条边界钉住，如果未来升级到
// 会在 414 前执行钩子的版本，本测试会失败，从而提醒重新评估「414 审计」是否可做。
//
// 结论（写入 `docs/ops/g1-b-endpoint-audience-registry.md` §12.4 与契约 §11.7）：
//   - 应用层 hook 审计：**NOT POSSIBLE**（本测试实测 0 个钩子触发）；
//   - Fastify 唯一框架层入口是 server 工厂选项 `frameworkErrors`（见第二个用例）：它会在
//     路由前接管 `FST_ERR_MAX_PARAM_LENGTH` / `FST_ERR_BAD_URL` / `FST_ERR_ASYNC_CONSTRAINT`
//     **全部**框架错误。采用它需要：① 自己构造 Fastify 实例（与仓库「生产装配 = 测试装配」
//     约定冲突——测试都传 `providedApp`）；② 逐字复制三类默认响应；③ 在鉴权之前写审计库
//     （未认证主体可触发写库，与 O-5 的放大面控制相悖）。因此本卡**不采用**，记录为已知边界：
//     超长参数请求仍按 414 拒绝（方向是拒绝，不构成绕过），但不产生 `runtime_audit_event`。
import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';

const PARAM_ROUTE = '/api/v1/nodes/:id/heartbeat';
const LONG_PARAM = 'a'.repeat(300);

function buildProbeApp(options = {}) {
  const events = [];
  const app = Fastify({ logger: false, ...options });
  app.addHook('onRequest', async () => { events.push('onRequest'); });
  app.addHook('preValidation', async () => { events.push('preValidation'); });
  app.addHook('onError', async () => { events.push('onError'); });
  app.addHook('onSend', async (_req, _reply, payload) => { events.push('onSend'); return payload; });
  app.addHook('onResponse', async () => { events.push('onResponse'); });
  app.setErrorHandler(async (error, _req, reply) => {
    events.push('errorHandler');
    return reply.code(error.statusCode ?? 500).send({ handled: error.code ?? 'unknown' });
  });
  app.setNotFoundHandler(async (_req, reply) => {
    events.push('notFoundHandler');
    return reply.code(404).send({ error: 'not_found' });
  });
  app.post(PARAM_ROUTE, async () => ({ ok: true }));
  return { app, events };
}

test('O-7：maxParamLength 超长参数 → 414，且应用层钩子/错误处理器全部不执行（无法审计）', async () => {
  const { app, events } = buildProbeApp();
  try {
    const response = await app.inject({ method: 'POST', url: `/api/v1/nodes/${LONG_PARAM}/heartbeat` });
    assert.equal(response.statusCode, 414, 'the router must reject the oversized param before hooks');
    const body = response.json();
    assert.equal(body.code, 'FST_ERR_MAX_PARAM_LENGTH');
    assert.deepEqual(events, [], 'no app-layer hook may run for router-level 414 → app-layer audit is NOT POSSIBLE');
  } finally {
    await app.close();
  }
});

test('O-7：frameworkErrors 是唯一框架层入口（本卡未采用；记录其会接管全部框架错误）', async () => {
  const seen = [];
  const app = Fastify({
    logger: false,
    frameworkErrors: async (error, _req, reply) => {
      seen.push(error.code);
      return reply.code(error.statusCode ?? 500).send({ code: error.code });
    },
  });
  try {
    app.post(PARAM_ROUTE, async () => ({ ok: true }));
    const oversized = await app.inject({ method: 'POST', url: `/api/v1/nodes/${LONG_PARAM}/heartbeat` });
    assert.equal(oversized.statusCode, 414);
    // 同一条入口也接管坏 URL：证明它会改变所有框架错误的响应路径（不是只加 414 审计）。
    const badUrl = await app.inject({ method: 'POST', url: '/api/v1/nodes/%zz/heartbeat' });
    assert.equal(badUrl.statusCode, 400);
    assert.deepEqual(seen, ['FST_ERR_MAX_PARAM_LENGTH', 'FST_ERR_BAD_URL']);
  } finally {
    await app.close();
  }
});
