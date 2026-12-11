// TC-SEC-01 / TC-SEC-03：DSH 自带触发器禁用 + 升级断言（无外部 DSH 时也可在 CI 运行）
// 目标：DSH 升级若重新带入 schedule / tool-schedule / webhook，CI 必须失败。
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { apply as applyPep, FORBIDDEN_TRIGGER_TOOLS } from '../../bundles/permission-pep/index.js';
import { dshSecurityPatch, dshArguments } from '../node-agent.mjs';

const lock = JSON.parse(readFileSync(new URL('../../governance/config/dsh-version.lock', import.meta.url), 'utf8'));

test('locked DSH version is exact and node-agent env files follow the GW lock', () => {
  assert.equal(lock.upgradePolicy, 'EXACT_LOCK');
  assert.match(lock.lockedVersion, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
  // config.env / resident.env are gitignored runtime files; CI must assert the tracked examples.
  for (const file of ['../config.env.example', '../resident.env.example']) {
    const text = readFileSync(new URL(file, import.meta.url), 'utf8');
    const match = /^DSH_RUNTIME_VERSION=(.+)$/m.exec(text);
    assert.ok(match, `${file} must declare DSH_RUNTIME_VERSION`);
    assert.equal(match[1].trim(), lock.lockedVersion,
      `${file} must equal governance/config/dsh-version.lock (${lock.lockedVersion})`);
  }
});

test('node security overlay disables DSH schedule and tool-schedule plugins', () => {
  const patch = dshSecurityPatch();
  const byId = new Map(patch.map((row) => [row.id, row]));
  assert.equal(byId.get('schedule')?.disabled, true, 'schedule plugin must be disabled');
  assert.equal(byId.get('tool-schedule')?.disabled, true, 'tool-schedule plugin must be disabled');
  assert.equal(byId.get('schedule')?.name, '@deepseek-ai/dsh-schedule');
  assert.equal(byId.get('tool-schedule')?.name, '@deepseek-ai/dsh-tool-schedule');
  // 升级断言：这三个能力名必须始终在禁止集合中；删除/改名都必须同时改测试与禁用逻辑。
  assert.deepEqual([...FORBIDDEN_TRIGGER_TOOLS].sort(), ['schedule', 'tool-schedule', 'webhook']);
  assert.deepEqual(dshArguments(), ['--profile', 'sdk']);
});

test('local PEP denies schedule / tool-schedule / webhook even if a DSH upgrade exposes them', () => {
  const events = [];
  const restrictions = [];
  const guards = [];
  const listeners = new Map();
  const agent = { session: { id: 'session.trigger.guard' } };
  const ctx = {
    tools: {
      restrict: (filter) => { restrictions.push(filter); return () => {}; },
      guard: (guard) => { guards.push(guard); return () => {}; },
      schemas: () => [{ name: 'read' }, { name: 'schedule' }, { name: 'tool-schedule' }, { name: 'webhook' }],
    },
    on: (type, listener) => { listeners.set(type, listener); return () => {}; },
  };
  agent.ctx = ctx;
  applyPep(ctx, { presetId: 'role.test', toolAllow: ['read'], guardWrites: false, recordWriter: (event) => events.push(event) });
  listeners.get('sdk-preset/bound')(agent, 'role.test');
  assert.deepEqual(restrictions[0].deny, ['schedule', 'tool-schedule', 'webhook']);
  const guard = guards[0];
  assert.ok(guard, 'a guard must always be installed for forbidden triggers');
  for (const name of ['schedule', 'tool-schedule', 'webhook']) {
    assert.match(guard({ name, agent }), /blocked by node security baseline/);
  }
  assert.equal(guard({ name: 'read', agent }), undefined);
  const denials = events.filter((event) => event.type === 'plugin:mfg/permission-pep/decision');
  assert.equal(denials.length, 3);
  assert.ok(denials.every((event) => event.data.policy === 'forbiddenTrigger'));
  const activation = events.find((event) => event.type === 'plugin:mfg/permission-pep/activated');
  assert.deepEqual(activation.data.visibleTools, ['read'], 'forbidden triggers must not be visible to the model');
});
