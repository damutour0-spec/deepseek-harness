// EAAGP-C2-LEASE / C2-6（task-17）：节点侧 Lease 与授权正交——PEP 决策来自工具授权，不来自 Lease。
//
// 真实性边界：
//   - 使用 bundles/permission-pep 的真实 apply()（tools.restrict / tools.guard / tools/pre-execute）；
//   - agent / ctx 为最小测试替身（与 dsh-trigger-guard / mcp-gateway-guard 测试同口径），不启动 DSH 进程；
//   - market_session / market_lease 仅为本文件内的 Lease 夹具（字段形状取自 lease-generation 契约），
//     不连接治理面；生产传输（mTLS）由 node-agent.mjs → transport.mjs 承担。
//
// 覆盖（对照 docs/contracts/lease-vs-authz.md §4）：
//   * N-1：会话与 Lease 均 ACTIVE 且未过期，但工具被 toolDeny 命中 → 工具被 tools.restrict 限制、
//     写工具执行 guard 拒绝并产生 MFG_POLICY_EVENT decision；Lease 有效不得放行。
//   * N-1（执行期授权门）：MCP pre-execute 由网关/PDP 判 allowed=false → PEP deny，即使 Lease 有效。
//   * N-6：PEP 不把 Lease 当 capability —— 静态（bundle 无 lease 引用）+ 行为（ACTIVE/EXPIRED
//     Lease 会话下同一工具决策完全一致）。
//   * MFG_POLICY_EVENT：节点用 policyEventFromStderr 能解析到 deny 决策事件。
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { apply as applyPep, POLICY_EVENT_PREFIX } from '../../bundles/permission-pep/index.js';
import { policyEventFromStderr } from '../node-agent.mjs';

const NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const SESSION_ID = 'ses.authz.node.1';

/** 节点侧 Lease 夹具：形状对应 market_lease / lease-generation §2.1，不代表生产签发。 */
function leaseFixture(overrides = {}) {
  return {
    leaseId: 'lease.authz.node.1',
    sessionId: SESSION_ID,
    status: 'ACTIVE',
    leaseGeneration: 7,
    sequence: 1,
    issuedAt: iso(NOW - 240_000),
    expiresAt: iso(NOW + 600_000),
    renewAfter: iso(NOW + 120_000),
    ...overrides,
  };
}

const VALID_LEASE = leaseFixture();
const EXPIRED_LEASE = leaseFixture({
  status: 'EXPIRED',
  leaseGeneration: 8,
  expiresAt: iso(NOW - 60_000),
  renewAfter: iso(NOW - 180_000),
});

function createHarness(config = {}) {
  const restrictions = [];
  const guards = [];
  const events = [];
  const listeners = new Map();
  const agent = {
    session: {
      id: config.sessionId ?? SESSION_ID,
      // 夹具 Lease 挂在 session 上：PEP 只应读取 session.id，不得读取 lease。
      lease: config.sessionLease ?? VALID_LEASE,
    },
  };
  const ctx = {
    tools: {
      restrict: (filter) => { restrictions.push(filter); return () => {}; },
      guard: (guard) => { guards.push(guard); return () => {}; },
      schemas: () => (config.schemas ?? [{ name: 'read' }]),
    },
    on: (type, listener) => { listeners.set(type, listener); return () => {}; },
  };
  agent.ctx = ctx;
  const options = { presetId: 'role.authz', ...config.pep };
  if (config.recordWriter !== false) options.recordWriter = (event) => events.push(event);
  applyPep(ctx, options);
  listeners.get('sdk-preset/bound')(agent, 'role.authz');
  return { agent, restrictions, guards, events, listeners };
}

test('N-1：会话与 Lease 正常，但 toolDeny 命中 → 工具受限、执行 guard 拒绝并记 deny 决策', () => {
  const deniedTool = 'mcp__mes__write_workorder';
  const harness = createHarness({
    schemas: [{ name: 'read' }, { name: deniedTool }, { name: 'write' }],
    pep: { toolAllow: ['read'], toolDeny: [deniedTool, 'write'], guardWrites: true },
  });

  // toolDeny 经 tools.restrict 生效（无权工具不可见/不可用，README「工具白名单/黑名单」）。
  assert.deepEqual(harness.restrictions[0].allow, ['read']);
  assert.ok(harness.restrictions[0].deny.includes(deniedTool), 'toolDeny 工具必须进入 restrict.deny');
  assert.ok(harness.restrictions[0].deny.includes('write'));

  // 前置条件：Lease 确实有效且未过期 —— 它不得成为放行理由。
  assert.equal(VALID_LEASE.status, 'ACTIVE');
  assert.ok(Date.parse(VALID_LEASE.expiresAt) > NOW, 'fixture lease must be unexpired');

  // 执行期写门禁拒绝（与会话/Lease 状态无关）。
  assert.match(harness.guards[0]({ name: 'write', agent: harness.agent }), /blocked by policy/);
  const decision = harness.events.find((event) => event.type === 'plugin:mfg/permission-pep/decision');
  assert.ok(decision, 'PEP must emit a decision event for the denial');
  assert.equal(decision.data.decision, 'deny');
  assert.equal(decision.data.policy, 'guardWrites');
  assert.equal(decision.data.tool, 'write');
});

test('N-1：Lease 有效但工具授权门（MCP gateway check）拒绝 → pre-execute 拒绝，不执行', async () => {
  let requestBody = null;
  const harness = createHarness({
    pep: {
      guardWrites: false,
      mcpGateway: {
        url: 'http://gateway.test',
        enforce: true,
        fetchImpl: async (_url, init) => {
          requestBody = JSON.parse(init.body);
          return {
            ok: false,
            status: 403,
            json: async () => ({ allowed: false, error: { code: 'ACTION_DENIED', message: 'tool is not authorized for this role' } }),
          };
        },
      },
    },
  });
  const preExecute = harness.listeners.get('tools/pre-execute');
  assert.equal(typeof preExecute, 'function', 'PEP must install the MCP pre-execute gate');

  let nextCalled = 0;
  const outcome = await preExecute(
    { name: 'mcp__mes__write_workorder', agent: harness.agent },
    () => { nextCalled += 1; return { kind: 'allow' }; },
  );

  assert.deepEqual(outcome, { kind: 'deny', reason: 'tool is not authorized for this role' });
  assert.equal(nextCalled, 0, 'a denied tool must never reach the handler');
  assert.equal(requestBody.sessionId, SESSION_ID);
  assert.equal(requestBody.tool, 'write_workorder');
  const decision = harness.events.find((event) => event.type === 'plugin:mfg/permission-pep/decision');
  assert.ok(decision, 'gateway denial must be recorded');
  assert.equal(decision.data.policy, 'mcpGateway');
  assert.equal(decision.data.decision, 'deny');
  assert.equal(decision.data.status, 403);
  // 同一时刻 Lease 仍有效：授权拒绝不是因为 Lease 不生效，Lease 有效也不改变授权拒绝。
  assert.equal(VALID_LEASE.status, 'ACTIVE');
  assert.ok(Date.parse(VALID_LEASE.expiresAt) > NOW);
});

test('N-6：PEP 不读取 Lease —— ACTIVE 与 EXPIRED Lease 会话下工具决策完全一致', () => {
  const decisionsFor = (sessionLease) => {
    const harness = createHarness({
      sessionLease,
      pep: { toolAllow: ['read'], toolDeny: ['mcp__mes__write_workorder'], guardWrites: true },
    });
    return {
      restrict: harness.restrictions[0],
      read: harness.guards[0]({ name: 'read', agent: harness.agent }) ?? null,
      write: harness.guards[0]({ name: 'write', agent: harness.agent }) ?? null,
      decisionPolicies: harness.events
        .filter((event) => event.type === 'plugin:mfg/permission-pep/decision')
        .map((event) => event.data.policy),
    };
  };

  assert.deepEqual(
    decisionsFor(EXPIRED_LEASE),
    decisionsFor(VALID_LEASE),
    'PEP decisions must be independent of lease state (Lease is not a capability)',
  );

  // 静态回归：PEP bundle 不得读取/派生 Lease（禁止模式 §5.1）。
  for (const file of ['../../bundles/permission-pep/index.js', '../../bundles/permission-pep/mcp-gateway-guard.js']) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /\blease\b/i, `${file} must not reference lease`);
    assert.doesNotMatch(source, /market_lease|leaseGeneration|lease_id/, `${file} must not use lease fields`);
  }
});

test('MFG_POLICY_EVENT：节点可从 stderr 解析 deny 决策事件', () => {
  const lines = [];
  const original = console.error;
  console.error = (line) => { lines.push(String(line)); };
  try {
    const harness = createHarness({ recordWriter: false, pep: { toolDeny: ['pwsh'], guardWrites: true } });
    assert.match(harness.guards[0]({ name: 'pwsh', agent: harness.agent }), /blocked by policy/);
  } finally {
    console.error = original;
  }

  assert.ok(lines.length >= 2, 'activation + decision events must be written to stderr');
  assert.ok(lines.every((line) => line.startsWith(POLICY_EVENT_PREFIX)), 'policy evidence uses the out-of-band prefix');

  const parsed = lines.map(policyEventFromStderr).filter(Boolean);
  const decision = parsed.find((item) => item.event.type === 'plugin:mfg/permission-pep/decision');
  assert.ok(decision, `a deny decision must be parseable from stderr; got:\n${lines.join('\n')}`);
  assert.equal(decision.event.data.decision, 'deny');
  assert.equal(decision.sessionId, SESSION_ID);
  assert.equal(policyEventFromStderr('ordinary diagnostic'), null);
  assert.equal(policyEventFromStderr(`${POLICY_EVENT_PREFIX}{broken`), null);
});
