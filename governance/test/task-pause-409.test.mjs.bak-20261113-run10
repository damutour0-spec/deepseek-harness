import assert from 'node:assert/strict';
import test from 'node:test';
import { registerTasks } from '../src/tasks.ts';

test('TC-RUN-04: legacy /tasks/:id/pause also returns 409 (no pause entry)', async () => {
  const routes = new Map();
  const app = {
    post: (path, handler) => routes.set(path, handler),
    get: (path, handler) => routes.set(path, handler),
  };
  registerTasks(app, { query: async () => ({ rows: [] }) });
  const handler = routes.get('/tasks/:id/pause');
  assert.equal(typeof handler, 'function');
  const reply = {
    status: 200,
    body: null,
    code(status) { this.status = status; return this; },
    send(body) { this.body = body; return this; },
  };
  await handler({ params: { id: 'task.test' }, body: {} }, reply);
  assert.equal(reply.status, 409);
  assert.equal(reply.body.error, 'PAUSE_NOT_SUPPORTED');
});
