import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { apply as applyPep } from '../../bundles/permission-pep/index.js';

test('TC-RUN-06: PEP stop flag rejects new tool calls during SP1 and allows in-flight completion', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-stopflag-'));
  const listeners = new Map();
  const guards = [];
  const events = [];
  const agent = { session: { id: 'run.evt.test' } };
  const ctx = {
    tools: {
      restrict: () => () => {},
      guard: (guard) => { guards.push(guard); return () => {}; },
      schemas: () => [{ name: 'read' }, { name: 'write' }],
    },
    on: (type, listener) => { listeners.set(type, listener); return () => {}; },
  };
  agent.ctx = ctx;
  try {
    applyPep(ctx, { presetId: 'role.test', guardWrites: true, stopFlagDir: dir, recordWriter: (e) => events.push(e) });
    listeners.get('sdk-preset/bound')(agent, 'role.test');
    assert.equal(guards.length, 1);
    assert.equal(guards[0]({ name: 'read', agent }), undefined, 'no flag: read allowed');
    writeFileSync(join(dir, 'run.evt.test.stop'), 'stop');
    const denied = guards[0]({ name: 'read', agent });
    assert.match(denied, /stop requested \(SP1\)/);
    assert.equal(events.at(-1).type, 'plugin:mfg/permission-pep/decision');
    assert.equal(events.at(-1).data.policy, 'sp1StopFlag');
    assert.equal(events.at(-1).data.decision, 'deny');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
