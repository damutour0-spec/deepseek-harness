import assert from 'node:assert/strict';
import test from 'node:test';
import { registerTasks } from '../src/tasks.ts';

test('TC-RUN-10：旧 /tasks/:id/pause 返回 410 DEPRECATED_ENDPOINT', async () => {
  const routes = new Map();
  const app = {
    post: (path, handler) => routes.set(path, handler),
    get: (path, handler) => routes.set(path, handler),
  };
  let queried = false;
  registerTasks(app, { query: async () => { queried = true; return { rows: [] }; } });
  const handler = routes.get('/tasks/:id/pause');
  assert.equal(typeof handler, 'function');
  const reply = {
    status: 200,
    body: null,
    code(status) { this.status = status; return this; },
    send(body) { this.body = body; return this; },
  };
  await handler({ id: 'req.pause', params: { id: 'task.test' }, body: { should: 'ignore' } }, reply);
  assert.equal(reply.status, 410);
  assert.equal(reply.body.error.code, 'DEPRECATED_ENDPOINT');
  assert.equal(reply.body.error.message, '旧 /tasks 接口已下线，请改用 /api/v1/task-runs');
  assert.equal(reply.body.error.requestId, 'req.pause');
  assert.equal(queried, false, '不得查库');
});
