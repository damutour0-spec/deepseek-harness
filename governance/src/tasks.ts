/**
 * 任务模块（M2-4 治理面侧）：旧 /tasks 已于 2026-11-13 由 TC-RUN-10 下线。
 * 全部旧路由统一返回 410 DEPRECATED_ENDPOINT，请改用 /api/v1/task-runs。
 * 本模块不再查库、不改状态、不读 body；已不可达的暂停/恢复状态机已移除。
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';

function gone(req: FastifyRequest, reply: FastifyReply) {
  const requestId = String(req.id ?? '');
  return reply.code(410).send({
    error: {
      code: 'DEPRECATED_ENDPOINT',
      message: '旧 /tasks 接口已下线，请改用 /api/v1/task-runs',
      requestId,
    },
  });
}

export function registerTasks(app: FastifyInstance, _pool: Pool) {
  // 创建、列表、归档、暂停、恢复：一律 410，不查库、不读 body、不改状态。
  app.post('/tasks', async (req, reply) => gone(req, reply));
  app.get('/tasks', async (req, reply) => gone(req, reply));
  app.post('/tasks/:id/pause', async (req, reply) => gone(req, reply));
  app.post('/tasks/:id/resume', async (req, reply) => gone(req, reply));
  app.post('/tasks/:id/archive', async (req, reply) => gone(req, reply));
}
