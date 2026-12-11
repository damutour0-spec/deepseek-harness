// EAAGP-PHASE2-P1 / P1-4：ContextForge 可选 Adapter 接口（fail-closed，不接生产、零网络）。
//
// ADR-0019：ContextForge 只做可选 PoC；P1 核心验收不依赖它。本测试锁定：
//   1) 默认 disabled：describe 明确 available=false/failClosed=true，resolve 503 且不发网络；
//   2) 配置不完整：仍 fail-closed（NOT_CONFIGURED），不静默降级；
//   3) 配置完整但远端未实现：503 REMOTE_NOT_IMPLEMENTED（NOT RUN），仍不发网络；
//   4) 非 context-forge providerRef 不构造 adapter（避免误接入）。
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  contextForgeAdapterFor,
  createContextForgeAdapter,
} from '../src/context/context-forge-adapter.ts';

test('默认 disabled：describe 不触达外部系统，resolve 503 CONTEXT_FORGE_ADAPTER_UNAVAILABLE 且零网络', async () => {
  const adapter = createContextForgeAdapter('context-forge@1.0.0', {});
  assert.equal(adapter.mode, 'disabled');
  const info = adapter.describe();
  assert.equal(info.kind, 'context-forge');
  assert.equal(info.available, false);
  assert.equal(info.failClosed, true);
  assert.equal(info.externalSystemCalled, false);
  assert.equal(info.reasonCode, 'CONTEXT_FORGE_ADAPTER_UNAVAILABLE');

  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (...args) => { fetchCalls += 1; return originalFetch(...args); };
  try {
    await assert.rejects(
      () => adapter.resolve(),
      (error) => error.code === 'CONTEXT_FORGE_ADAPTER_UNAVAILABLE' && error.status === 503,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(fetchCalls, 0);
});

test('配置不完整：fail-closed CONTEXT_FORGE_ADAPTER_NOT_CONFIGURED（不静默降级到 native）', async () => {
  const adapter = createContextForgeAdapter('context-forge@1.1.0', { CONTEXT_FORGE_ADAPTER_MODE: 'configured' });
  const info = adapter.describe();
  assert.equal(info.available, false);
  assert.equal(info.reasonCode, 'CONTEXT_FORGE_ADAPTER_NOT_CONFIGURED');
  await assert.rejects(
    () => adapter.resolve(),
    (error) => error.code === 'CONTEXT_FORGE_ADAPTER_NOT_CONFIGURED' && error.status === 503,
  );
});

test('配置完整但远端未实现：503 CONTEXT_FORGE_REMOTE_NOT_IMPLEMENTED，仍零网络（NOT RUN）', async () => {
  const adapter = createContextForgeAdapter('context-forge@1.2.0', {
    CONTEXT_FORGE_ADAPTER_MODE: 'configured',
    CONTEXT_FORGE_ENDPOINT: 'https://context-forge.invalid',
    CONTEXT_FORGE_SECRET_REF: 'secret.context-forge.api',
  });
  assert.equal(adapter.mode, 'configured');
  const info = adapter.describe();
  assert.equal(info.available, false);
  assert.equal(info.reasonCode, 'CONTEXT_FORGE_REMOTE_NOT_IMPLEMENTED');

  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (...args) => { fetchCalls += 1; return originalFetch(...args); };
  try {
    await assert.rejects(
      () => adapter.resolve(),
      (error) => error.code === 'CONTEXT_FORGE_REMOTE_NOT_IMPLEMENTED' && error.status === 503,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(fetchCalls, 0);
});

test('只有 context-forge@ 前缀的 providerRef 才构造 Adapter', () => {
  assert.equal(contextForgeAdapterFor('ragflow-provider@1.0.0'), null);
  assert.equal(contextForgeAdapterFor('mfg-order-context@1.2.0'), null);
  assert.equal(contextForgeAdapterFor(null), null);
  const adapter = contextForgeAdapterFor('context-forge@1.0.0');
  assert.ok(adapter instanceof Object);
  assert.equal(adapter.mode, 'disabled');
});

test('工厂从不抛错：配置缺失也返回可 describe 的 fail-closed adapter', () => {
  const adapter = createContextForgeAdapter('context-forge@2.0.0', { CONTEXT_FORGE_ADAPTER_MODE: 'poc' });
  assert.ok(adapter && typeof adapter.describe === 'function' && typeof adapter.resolve === 'function');
});
