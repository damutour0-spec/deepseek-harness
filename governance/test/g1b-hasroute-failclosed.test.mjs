// SEC C5 / I1：`assertEndpointAudienceRegistry` 在 `hasRoute` 不可用时必须 fail-closed。
//
// 背景：修复前第 5 类检查写成 `if (typeof hasRoute === 'function' && !hasRoute(...))`，
// 当 Fastify 主版本移除该 API（或测试替身没有它）时，「注册表条目是否有真实路由」会被
// 静默跳过 —— 断言层 fail-open。C5 改为：`hasRoute` 不是函数 → 记问题并抛错（启动失败）。
//
// 本文件不需要 Postgres；生产装配回归（真实 Fastify 有 hasRoute）由 p1-7b / p1-runtime-resolve 覆盖。
import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import {
  RUNTIME_AUDIENCE_REGISTRY,
  assertEndpointAudienceRegistry,
  declareEndpointAudience,
} from '../src/runtime-identity/audience-registry.ts';

function declareAll(app) {
  for (const entry of RUNTIME_AUDIENCE_REGISTRY) declareEndpointAudience(app, entry);
}

test('C5：app 不暴露 hasRoute() → 启动断言 fail-closed（不再静默跳过路由校验）', () => {
  // 声明与注册表完全一致：修复前这里会「通过」（因为校验被跳过），C5 后必须启动失败。
  const app = {};
  declareAll(app);
  assert.throws(
    () => assertEndpointAudienceRegistry(app),
    /does not expose hasRoute\(\).*fail-closed/,
  );
});

test('C5：hasRoute 存在但不是函数 → 同样启动失败', () => {
  const app = { hasRoute: true };
  declareAll(app);
  assert.throws(
    () => assertEndpointAudienceRegistry(app),
    /does not expose hasRoute\(\).*fail-closed/,
  );
});

test('C5：hasRoute() 抛异常 → 异常穿透，启动失败（不得降级运行）', async () => {
  // 全路由已注册且声明与注册表一致（本应通过）：若实现把 hasRoute 的异常吞掉/忽略并继续运行，
  // 本用例的 assert.throws 就会失败。C5 要求异常必须穿透 assertEndpointAudienceRegistry，
  // 令 buildGovernanceApp 启动失败，而不是带着未校验的注册表继续运行。
  const app = Fastify({ logger: false });
  declareAll(app);
  for (const entry of RUNTIME_AUDIENCE_REGISTRY) {
    if (entry.method === 'POST') app.post(entry.path, async () => ({ ok: true }));
  }
  await app.ready();
  app.hasRoute = () => {
    throw new Error('hasRoute probe exploded');
  };
  try {
    assert.throws(
      () => assertEndpointAudienceRegistry(app),
      /hasRoute probe exploded/,
    );
  } finally {
    await app.close();
  }
});

test('C5：真实 Fastify 实例（hasRoute 可用）不受影响——全路由装配仍通过', async () => {
  const app = Fastify({ logger: false });
  declareAll(app);
  for (const entry of RUNTIME_AUDIENCE_REGISTRY) {
    if (entry.method === 'POST') app.post(entry.path, async () => ({ ok: true }));
  }
  await app.ready();
  try {
    assertEndpointAudienceRegistry(app);
  } finally {
    await app.close();
  }
});
