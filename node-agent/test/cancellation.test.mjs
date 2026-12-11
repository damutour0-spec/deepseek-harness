import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import {
  cancellation,
  clearTaskStopFlag,
  createTaskScheduler,
  stopFlagPath,
  taskExecution,
} from '../node-agent.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('TC-RUN-09: CANCEL_REQUESTED → SP1 flag → 超时 close（取消链入口）', async () => {
  const taskId = `test.cancel.${process.pid}`;
  let closed = 0;
  const controller = {
    taskId,
    client: { close: async () => { closed++; } },
    cancelRequested: false,
    sp1Timer: null,
  };
  cancellation.controllers.set(taskId, controller);
  try {
    assert.equal(await cancellation.request(taskId, 20), true);
    assert.equal(existsSync(stopFlagPath(taskId)), true, 'SP1 停止标志必须写入');
    assert.equal(controller.cancelRequested, true);
    await sleep(60);
    assert.equal(closed, 1, 'SP1 宽限后必须进入 SP2 close');
    assert.equal(controller.sp1Timer, null);
  } finally {
    cancellation.controllers.delete(taskId);
    clearTaskStopFlag(taskId);
  }
});

test('TC-RUN-09: 无本任务进程时取消直接确认 cancelled（不等待 10s）', async () => {
  const taskId = `test.cancel.noproc.${process.pid}`;
  const posts = [];
  const result = await cancellation.handle({ id: taskId }, async (path, method, body) => {
    posts.push({ path, method, body });
    return {};
  });
  assert.equal(result, 'acknowledged');
  assert.equal(posts.length, 1);
  assert.match(posts[0].path, new RegExp(`/task-runs/${taskId.replace(/\./g, '\\.')}/cancelled$`));
  assert.equal(posts[0].method, 'POST');
  assert.equal(existsSync(stopFlagPath(taskId)), false, '确认后清理 SP1 标志');
});

test('TC-RUN-09: pollCancellations 读取 CANCEL_REQUESTED 并确认取消', async () => {
  const posts = [];
  await cancellation.poll({
    get: async () => ({ items: [{ id: 'test.poll.noproc' }] }),
    post: async (path, method, body) => { posts.push({ path, method, body }); return {}; },
  });
  assert.equal(posts.length, 1);
  assert.match(posts[0].path, /\/task-runs\/test\.poll\.noproc\/cancelled$/);
  assert.equal(existsSync(stopFlagPath('test.poll.noproc')), false);
});

test('TC-RUN-09: /start 失败时 activeControllers 与停止标志被 finally 清理', async () => {
  const taskId = `test.startfail.${process.pid}`;
  await taskExecution.run({ id: taskId }, {
    api: async () => { throw new Error('start failed 409'); },
  });
  assert.equal(cancellation.controllers.has(taskId), false, 'controller 不得泄漏');
  assert.equal(existsSync(stopFlagPath(taskId)), false, '停止标志不得泄漏');
});

test('TC-RUN-09: 并行调度不超过 limit 且去重', async () => {
  const releases = [];
  const started = [];
  const scheduler = createTaskScheduler({
    limit: () => 2,
    execute: (task) => new Promise((resolve) => { started.push(task.id); releases.push(resolve); }),
  });
  assert.equal(scheduler.start({ id: 'a' }), true);
  assert.equal(scheduler.start({ id: 'b' }), true);
  assert.equal(scheduler.start({ id: 'c' }), false, '达到 limit 不得启动');
  assert.equal(scheduler.start({ id: 'a' }), false, '同任务不得重复启动');
  assert.equal(scheduler.size(), 2);
  await sleep(0);
  releases[0]();
  await sleep(10);
  assert.equal(scheduler.start({ id: 'c' }), true, '槽位释放后应启动下一个');
  await sleep(0);
  releases[1](); releases[2]();
  await scheduler.wait();
  assert.equal(scheduler.size(), 0);
  assert.deepEqual(started.sort(), ['a', 'b', 'c']);
});
