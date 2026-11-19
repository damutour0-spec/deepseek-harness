// EAAGP-003 S2 收尾（D-03／H-SEC-06）：Decision 缓存与 TTL。
// 覆盖：
//   1) 只有 R0/R1 普通只读 PERMIT 可缓存；DENY／R2/R3／列表／有义务决定 cacheKey 恒 null；
//   2) 命中时复用策略结论但重签 decisionId／evaluatedAt，cacheHit=true；缓存前提是策略快照仍可读；
//   3) TTL：默认 5s、硬上限 30s、可收紧不可放大；到期 miss；
//   4) 撤权：invalidateSubject／invalidateTenant 立即失效（epoch 进入缓存键）；
//   5) 模式：on 读写、shadow 只写不复用、off 完全不参与；
//   6) 路由 PEP 接线：第二次请求 environment.cacheHit=true，撤权后重新求值。
// 使用内存池 + Fastify inject，不连真实 PostgreSQL。
import assert from 'node:assert/strict';
import test, { afterEach, beforeEach } from 'node:test';
import Fastify from 'fastify';
import {
  DECISION_CACHE_DEFAULT_TTL_MS, DECISION_CACHE_MAX_TTL_MS, DECISION_CACHE_MODE_ENV, DECISION_CACHE_TTL_ENV,
  DecisionCache, decisionCacheKey, decisionCacheMode, decisionCacheTtlMs, isCacheableDecision,
  resetRouteDecisionCache, routeDecisionCacheForMode,
} from '../src/decision-cache.ts';
import { buildPrincipal, evaluateDecision } from '../src/pdp.ts';
import { registerRoutePep } from '../src/pep.ts';

const previous = {
  AUTH_DISABLED: process.env.AUTH_DISABLED,
  MODE: process.env[DECISION_CACHE_MODE_ENV],
  TTL: process.env[DECISION_CACHE_TTL_ENV],
};

const ALICE = { userId: 'alice', roles: ['operator'], tenantIds: ['t1'], defaultTenantId: 't1' };
const RESOURCE = 'user:alice';
const PERMIT_POLICY = [{ subject: 'operator', resource: 'user:*', action: 'sec.membership.read', data_scope: null, effect: 'allow' }];

beforeEach(() => {
  process.env.AUTH_DISABLED = 'false';
  delete process.env[DECISION_CACHE_MODE_ENV];
  delete process.env[DECISION_CACHE_TTL_ENV];
  resetRouteDecisionCache();
});
afterEach(() => {
  if (previous.AUTH_DISABLED === undefined) delete process.env.AUTH_DISABLED;
  else process.env.AUTH_DISABLED = previous.AUTH_DISABLED;
  if (previous.MODE === undefined) delete process.env[DECISION_CACHE_MODE_ENV];
  else process.env[DECISION_CACHE_MODE_ENV] = previous.MODE;
  if (previous.TTL === undefined) delete process.env[DECISION_CACHE_TTL_ENV];
  else process.env[DECISION_CACHE_TTL_ENV] = previous.TTL;
  resetRouteDecisionCache();
});

/** 内存池：policy 快照 / 匹配 + authorization_decisions / authz_log。 */
function makePool(policies = PERMIT_POLICY) {
  const calls = [];
  const query = async (sql, args = []) => {
    calls.push({ sql, args });
    if (sql.startsWith('INSERT INTO authz_log') || sql.startsWith('INSERT INTO authorization_decisions')) return { rows: [] };
    if (sql.includes('FROM policy') && sql.includes('ORDER BY id')) return { rows: policies };
    if (sql.includes('FROM policy')) {
      const [roles, resource, action, scope] = args;
      const rows = policies
        .filter((row) => {
          if (!roles.includes(row.subject)) return false;
          const pattern = String(row.resource ?? '*').replace(/\*/g, '%');
          const regex = new RegExp(`^${pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*')}$`);
          if (!regex.test(String(resource))) return false;
          if (row.action !== '*' && row.action !== action) return false;
          return row.data_scope === null || row.data_scope === undefined || row.data_scope === '*' || row.data_scope === scope;
        })
        .map((row, index) => ({ id: index + 1, effect: row.effect, data_scope: row.data_scope ?? null }));
      return { rows };
    }
    throw new Error(`unexpected query: ${sql}`);
  };
  return { calls, query, connect: async () => ({ query, release: () => {} }) };
}

const matchQueries = (pool) => pool.calls.filter((call) => call.sql.includes('FROM policy') && call.sql.includes('action = $3')).length;

const inputOf = (overrides = {}) => ({
  action: 'sec.membership.read',
  resource: RESOURCE,
  requestHash: 'sha256:' + 'a'.repeat(64),
  selectedTenantId: 't1',
  ...overrides,
});

const principalOf = () => buildPrincipal(ALICE);

// ============================== 可缓存判定 / TTL ==============================

test('可缓存判定：R0/R1 普通只读 PERMIT 可缓存；DENY／R3／列表不缓存', async () => {
  const cache = new DecisionCache();
  const pool = makePool();
  const principal = principalOf();
  const input = inputOf();

  const first = await evaluateDecision(pool, principal, input, { cache });
  assert.equal(first.decision.effect, 'PERMIT');
  assert.equal(first.cache.hit, false);
  assert.ok(first.decision.cacheKey, 'R1 PERMIT 决定必须写入 cacheKey');
  assert.ok(first.decision.cacheExpiresAt);
  assert.equal(isCacheableDecision(first.decision, input), true);

  // R3 动作（知识原文读取）即使允许也不缓存。
  const r3Pool = makePool([{ subject: 'operator', resource: 'knowledge:*', action: 'kcx.knowledgeraw.read', data_scope: null, effect: 'allow' }]);
  const r3 = await evaluateDecision(r3Pool, principal, inputOf({ action: 'kcx.knowledgeraw.read', resource: 'knowledge:doc-1' }), { cache });
  assert.equal(r3.decision.effect, 'PERMIT');
  assert.equal(r3.decision.cacheKey, null, 'R3 必须每次重检');
  assert.equal(r3.cache.hit, false);

  // DENY 不缓存。
  const denyPool = makePool([]);
  const denied = await evaluateDecision(denyPool, principal, input, { cache });
  assert.equal(denied.decision.effect, 'DENY');
  assert.equal(denied.decision.cacheKey, null);
  assert.equal(cache.size, 1, '只有第一条 PERMIT 进入缓存');

  // 列表决定不缓存（filterScope 需要每次按身份下推）。
  const listCache = new DecisionCache();
  const list = await evaluateDecision(pool, principal, inputOf({ resource: 'user:*' }), { cache: listCache });
  assert.equal(list.decision.effect, 'PERMIT');
  assert.ok(list.filterScope);
  assert.equal(list.decision.cacheKey, null);
  assert.equal(listCache.size, 0);
});

test('可缓存判定：带审批／在线／租约义务的决定不缓存', async () => {
  const cache = new DecisionCache();
  const pool = makePool();
  const principal = principalOf();
  const first = await evaluateDecision(pool, principal, inputOf(), { cache });
  for (const key of ['approvalRequired', 'onlineRequired', 'leaseRequired', 'mfaRequired']) {
    const decision = { ...first.decision, obligations: { ...first.decision.obligations, [key]: true } };
    assert.equal(isCacheableDecision(decision, inputOf()), false, `${key} 必须阻止缓存`);
  }
  const masked = { ...first.decision, obligations: { ...first.decision.obligations, auditProfile: 'export' } };
  assert.equal(isCacheableDecision(masked, inputOf()), false, '非 metadata 审计档不缓存');
});

test('TTL：默认 5s、上限 30s、可收紧不可放大、非法值回退', () => {
  assert.equal(decisionCacheTtlMs(), DECISION_CACHE_DEFAULT_TTL_MS);
  assert.equal(decisionCacheTtlMs(2_500), 2_500);
  assert.equal(decisionCacheTtlMs(60_000), DECISION_CACHE_MAX_TTL_MS, '参数不得突破 30s');
  process.env[DECISION_CACHE_TTL_ENV] = '60000';
  assert.equal(decisionCacheTtlMs(), DECISION_CACHE_MAX_TTL_MS, '环境变量不得突破 30s');
  process.env[DECISION_CACHE_TTL_ENV] = '1200';
  assert.equal(decisionCacheTtlMs(), 1200);
  process.env[DECISION_CACHE_TTL_ENV] = 'not-a-number';
  assert.equal(decisionCacheTtlMs(), DECISION_CACHE_DEFAULT_TTL_MS);
  assert.equal(decisionCacheTtlMs(0), DECISION_CACHE_DEFAULT_TTL_MS);
});

test('TTL：到期 miss，并重签 decisionId／evaluatedAt', async () => {
  let now = 1_000_000;
  const cache = new DecisionCache({ ttlMs: 5_000, now: () => now });
  const pool = makePool();
  const principal = principalOf();
  const input = inputOf();

  const first = await evaluateDecision(pool, principal, input, { cache });
  assert.equal(first.cache.hit, false);
  now += 1_000;
  const hit = await evaluateDecision(pool, principal, input, { cache });
  assert.equal(hit.cache.hit, true);
  assert.notEqual(hit.decision.decisionId, first.decision.decisionId, '每个请求都有自己的 Decision 证据 id');
  assert.equal(hit.decision.cacheKey, first.decision.cacheKey);
  assert.equal(matchQueries(pool), 1, '命中时不得重复执行策略匹配查询');

  now += 5_000;
  const missed = await evaluateDecision(pool, principal, input, { cache });
  assert.equal(missed.cache.hit, false);
  assert.equal(matchQueries(pool), 2, 'TTL 到期后必须重新求值');
});

test('策略快照：policyDigest 变化自然 miss，且快照读取失败仍 fail-closed', async () => {
  const cache = new DecisionCache();
  const pool = makePool();
  const principal = principalOf();
  await evaluateDecision(pool, principal, inputOf(), { cache });
  assert.equal((await evaluateDecision(pool, principal, inputOf(), { cache })).cache.hit, true);

  pool.calls.length = 0;
  // 其它策略行变化 → 全表 policyDigest 变化 → 新缓存键（匹配本请求的 allow 行不变）。
  const changed = makePool([
    ...PERMIT_POLICY,
    { subject: 'nobody', resource: 'other:*', action: '*', data_scope: null, effect: 'deny' },
  ]);
  const reevaluated = await evaluateDecision(changed, principal, inputOf(), { cache });
  assert.equal(reevaluated.cache.hit, false, '策略版本变化必须重新求值');
  assert.equal(reevaluated.decision.effect, 'PERMIT');
  assert.notEqual(reevaluated.decision.cacheKey, null);

  const broken = { query: async () => { throw new Error('policy store down'); } };
  await assert.rejects(() => evaluateDecision(broken, principal, inputOf(), { cache }), /policy store down/);
});

// ============================== 撤权失效 ==============================

test('撤权：invalidateSubject 立即失效并 bump epoch；invalidateTenant 清租户条目', async () => {
  const cache = new DecisionCache();
  const pool = makePool();
  const principal = principalOf();
  await evaluateDecision(pool, principal, inputOf(), { cache });
  const keyBefore = decisionCacheKey({ principal, input: inputOf(), policyDigest: 'sha256:' + 'b'.repeat(64) });
  assert.equal(cache.lookup({ principal, input: inputOf(), policyDigest: 'sha256:' + 'b'.repeat(64) }) === null, true, 'digest 不同即 miss');
  assert.ok(keyBefore.startsWith('dc_'));

  const digest = (await evaluateDecision(makePool(), principal, inputOf(), { cache: null })).decision.policyDigest;
  assert.equal(cache.lookup({ principal, input: inputOf(), policyDigest: digest }) !== null, true);

  assert.equal(cache.invalidateSubject('alice'), 1);
  assert.equal(cache.lookup({ principal, input: inputOf(), policyDigest: digest }), null, '撤权后同主体缓存必须 miss');
  assert.equal(cache.invalidateSubject('alice'), 0);

  await evaluateDecision(pool, principal, inputOf(), { cache });
  assert.equal(cache.invalidateTenant('t1'), 1);
  assert.equal(cache.lookup({ principal, input: inputOf(), policyDigest: digest }), null);

  cache.invalidateAll();
  assert.equal(cache.size, 0);
});

test('撤权后同主体重新求值得到的 cacheKey 与撤权前不同（epoch 进入键）', async () => {
  const cache = new DecisionCache();
  const pool = makePool();
  const principal = principalOf();
  const before = await evaluateDecision(pool, principal, inputOf(), { cache });
  cache.invalidateSubject('alice');
  const after = await evaluateDecision(pool, principal, inputOf(), { cache });
  assert.equal(after.cache.hit, false);
  assert.notEqual(after.decision.cacheKey, before.decision.cacheKey);
});

// ============================== 模式 ==============================

test('模式：on 读写、shadow 只写不复用、off 完全不参与、非法值回退 on', async () => {
  assert.equal(decisionCacheMode(), 'on');
  assert.ok(routeDecisionCacheForMode());

  process.env[DECISION_CACHE_MODE_ENV] = 'shadow';
  const shadow = routeDecisionCacheForMode();
  assert.ok(shadow);
  const pool = makePool();
  const principal = principalOf();
  const shadowDecision = await evaluateDecision(pool, principal, inputOf(), { cache: shadow });
  assert.equal(shadowDecision.cache.hit, false, 'shadow 绝不复用缓存');
  assert.ok(shadowDecision.decision.cacheKey, 'shadow 仍写入缓存键以观察命中率');

  process.env[DECISION_CACHE_MODE_ENV] = 'off';
  assert.equal(routeDecisionCacheForMode(), null);
  const off = await evaluateDecision(pool, principal, inputOf(), { cache: routeDecisionCacheForMode() });
  assert.equal(off.decision.cacheKey, null);
  assert.equal(off.cache.hit, false);

  process.env[DECISION_CACHE_MODE_ENV] = 'ENABLE-typo';
  assert.equal(decisionCacheMode(), 'on');
});

// ============================== 路由 PEP 接线 ==============================

async function newApp(pool) {
  const app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  registerRoutePep(app, pool);
  app.get('/roles/:user', async (req) => ({ ok: true, user: req.params.user }));
  await app.ready();
  return app;
}

const decisionRows = (pool) => pool.calls.filter((call) => call.sql.startsWith('INSERT INTO authorization_decisions'));

test('路由 PEP：第二次请求命中缓存（environment.cacheHit=true），撤权后重新求值', async () => {
  const pool = makePool();
  const app = await newApp(pool);
  try {
    const headers = { 'x-test-auth': JSON.stringify(ALICE) };
    const first = await app.inject({ method: 'GET', url: '/roles/alice', headers });
    assert.equal(first.statusCode, 200, first.body);
    const second = await app.inject({ method: 'GET', url: '/roles/alice', headers });
    assert.equal(second.statusCode, 200, second.body);

    const rows = decisionRows(pool);
    assert.equal(rows.length, 2);
    assert.equal(JSON.parse(rows[0].args[4]).cacheHit, false);
    assert.equal(JSON.parse(rows[1].args[4]).cacheHit, true, '第二次请求应命中 Decision 缓存');
    assert.ok(JSON.parse(rows[1].args[4]).cacheKey);

    const cache = routeDecisionCacheForMode();
    cache.invalidateSubject('alice');
    await app.inject({ method: 'GET', url: '/roles/alice', headers });
    const after = decisionRows(pool);
    assert.equal(JSON.parse(after[2].args[4]).cacheHit, false, '撤权后必须重新求值');
  } finally {
    await app.close();
  }
});

test('路由 PEP：R3 决定不会被缓存（每次请求都重新求值）', async () => {
  process.env[DECISION_CACHE_MODE_ENV] = 'on';
  const policy = [{ subject: 'operator', resource: 'knowledge:*', action: 'kcx.knowledgeraw.read', data_scope: null, effect: 'allow' }];
  const pool = makePool(policy);
  const cache = routeDecisionCacheForMode();
  const principal = principalOf();
  const input = inputOf({ action: 'kcx.knowledgeraw.read', resource: 'knowledge:doc-1' });
  await evaluateDecision(pool, principal, input, { cache });
  const second = await evaluateDecision(pool, principal, input, { cache });
  assert.equal(second.cache.hit, false);
  assert.equal(second.decision.cacheKey, null);
});
