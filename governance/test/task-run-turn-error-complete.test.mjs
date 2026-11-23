import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import { registerFleetV1 } from '../src/fleet-v1.ts';
import { registerTaskRunReview } from '../src/task-run-review.ts';
import { turnErrorOf } from '../src/task-run-turn-error.ts';

const previousAuthDisabled = process.env.AUTH_DISABLED;

function turnEnd(kind, error) {
  return {
    sessionId: 'run.a',
    event: {
      type: 'turn/end',
      data: { turn: 1, reason: error !== undefined ? { kind, error } : { kind } },
    },
  };
}

function runRow(run) {
  return {
    id: run.id,
    runtime_instance_id: run.runtime_instance_id ?? 'dsh-a',
    node_id: 'node-a',
    tenant_id: 'plant-a',
    status: run.status,
    output_target: run.output_target ?? null,
    payload_hash: run.payload_hash ?? null,
    output_status: run.output_status ?? null,
    instance_id: 'dsh-a',
  };
}

function statusFromUpdate(sql, args) {
  if (sql.includes("status='COMPLETED'")) return 'COMPLETED';
  if (sql.includes("status='AWAITING_REVIEW'")) return 'AWAITING_REVIEW';
  return args[1];
}

function mockPool(run = { id: 'run.a', status: 'RUNNING', output_target: null, runtime_instance_id: 'dsh-a' }) {
  const updates = [];
  const query = async (sql, args = []) => {
    if (sql.includes('FROM task_run t') && sql.includes('JOIN runtime_instance')) {
      return { rows: [runRow(run)] };
    }
    if (sql.includes('SELECT output_target FROM task_run')) {
      return { rows: [{ output_target: run.output_target }] };
    }
    if (sql.startsWith('SELECT * FROM task_run WHERE id=')) {
      return { rows: [runRow(run)] };
    }
    if (sql.startsWith('UPDATE task_run SET status=')) {
      const to = statusFromUpdate(sql, args);
      updates.push({ id: args[0], to });
      run.status = to;
      return { rows: [{ ...runRow(run), status: to }] };
    }
    if (sql.includes('INSERT INTO task_run_output_delivery')) {
      return { rows: [{ id: 'dlv.1', effect_key: args[6] ?? 'effect', status: 'DELIVERED' }] };
    }
    return { rows: [] };
  };
  const client = {
    query,
    release() {},
  };
  const pool = {
    query,
    connect: async () => client,
  };
  return { pool, updates, run };
}

async function routeApp(pool) {
  process.env.AUTH_DISABLED = 'false';
  const app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    req.auth = { nodeId: 'node-a', tenantId: 'plant-a' };
  });
  registerFleetV1(app, pool);
  registerTaskRunReview(app, pool);
  await app.ready();
  return app;
}

function restoreAuth() {
  if (previousAuthDisabled === undefined) delete process.env.AUTH_DISABLED;
  else process.env.AUTH_DISABLED = previousAuthDisabled;
}

test('turnErrorOf：识别 MISSING_CREDENTIAL 并忽略后续成功回合', () => {
  const failed = turnErrorOf([turnEnd('error', { code: 'MISSING_CREDENTIAL', message: 'missing' })]);
  assert.equal(failed.code, 'MISSING_CREDENTIAL');
  assert.equal(turnErrorOf([
    turnEnd('error', { code: 'MISSING_CREDENTIAL', message: 'missing' }),
    { event: { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } } },
  ]), null);
});

test('P1-E3-02：complete 在事件流含 turn/end 错误时返回 422，不标 COMPLETED', async () => {
  const { pool, updates, run } = mockPool();
  const app = await routeApp(pool);
  try {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/task-runs/run.a/complete',
      payload: {
        result: {
          messageId: 'msg.a',
          events: [turnEnd('error', { code: 'MISSING_CREDENTIAL', message: 'provider credential is missing' })],
        },
      },
    });
    assert.equal(res.statusCode, 422, res.body);
    assert.equal(res.json().error.code, 'TURN_ENDED_WITH_ERROR');
    assert.equal(updates.length, 0, '不得把状态写成 COMPLETED');
    assert.equal(run.status, 'RUNNING');
  } finally {
    await app.close();
    if (previousAuthDisabled === undefined) delete process.env.AUTH_DISABLED;
    else process.env.AUTH_DISABLED = previousAuthDisabled;
  }
});

test('P1-E3-02：正常 complete 事件流不受影响', async () => {
  const { pool, updates, run } = mockPool();
  const app = await routeApp(pool);
  try {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/task-runs/run.a/complete',
      payload: {
        result: {
          messageId: 'msg.ok',
          events: [{ event: { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } } }],
        },
      },
    });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(updates.length, 1);
    assert.equal(updates[0].to, 'COMPLETED');
    assert.equal(run.status, 'COMPLETED');
  } finally {
    await app.close();
    if (previousAuthDisabled === undefined) delete process.env.AUTH_DISABLED;
    else process.env.AUTH_DISABLED = previousAuthDisabled;
  }
});

test('P1-E3-02：result 在事件流含 turn/end 错误时返回 422，不标成功', async () => {
  const { pool, updates, run } = mockPool({
    id: 'run.a', status: 'RUNNING', output_target: { type: 'INTERNAL' }, runtime_instance_id: 'dsh-a',
  });
  const app = await routeApp(pool);
  try {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/task-runs/run.a/result',
      payload: {
        payload: {
          messageId: 'msg.a',
          events: [turnEnd('error', { code: 'MISSING_CREDENTIAL', message: 'provider credential is missing' })],
        },
      },
    });
    assert.equal(res.statusCode, 422, res.body);
    assert.equal(res.json().error.code, 'TURN_ENDED_WITH_ERROR');
    assert.equal(updates.length, 0, '不得把状态写成 COMPLETED 或 AWAITING_REVIEW');
    assert.equal(run.status, 'RUNNING');
  } finally {
    await app.close();
    restoreAuth();
  }
});

test('P1-E3-02：正常 result 事件流不受影响', async () => {
  const { pool, updates, run } = mockPool({
    id: 'run.a', status: 'RUNNING', output_target: { type: 'INTERNAL' }, runtime_instance_id: 'dsh-a',
  });
  const app = await routeApp(pool);
  try {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/task-runs/run.a/result',
      payload: {
        payload: {
          messageId: 'msg.ok',
          events: [{ event: { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } } }],
        },
      },
    });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().status, 'COMPLETED');
    assert.equal(updates.length, 1);
    assert.equal(updates[0].to, 'COMPLETED');
    assert.equal(run.status, 'COMPLETED');
  } finally {
    await app.close();
    restoreAuth();
  }
});
