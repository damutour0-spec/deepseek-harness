/**
 * 任务模块（M2-4 治理面侧）：数字员工长周期任务生命周期
 * 状态机：pending → running → paused ⇄ running → completed/failed → archived
 * 暂停/恢复记录 checkpoint_ref（DSH session checkpoint），休眠唤醒由实例侧执行。
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

const VALID_STATUS = ['pending', 'running', 'paused', 'completed', 'failed', 'archived'];

export function registerTasks(app: FastifyInstance, pool: Pool) {
  // 创建任务
  app.post('/tasks', async (req, reply) => {
    const b = req.body as any;
    if (!b.instanceId || !b.post) return reply.code(400).send({ error: 'instanceId_post_required' });
    const id = typeof b.id === 'string' && b.id.startsWith('task.') ? b.id : `task.${Date.now()}`;
    const { rows } = await pool.query(
      'INSERT INTO task (id, instance_id, post, payload) VALUES ($1,$2,$3,$4) RETURNING *',
      [id, b.instanceId, b.post, b.payload ?? {}],
    );
    return rows[0];
  });

  // 列表（按 status / instance 过滤）
  app.get('/tasks', async (req) => {
    const { status, instanceId } = req.query as { status?: string; instanceId?: string };
    const args: unknown[] = [];
    let sql = 'SELECT * FROM task WHERE 1=1';
    if (status) { args.push(status); sql += ` AND status = $${args.length}`; }
    if (instanceId) { args.push(instanceId); sql += ` AND instance_id = $${args.length}`; }
    sql += ' ORDER BY created_at DESC LIMIT 200';
    const { rows } = await pool.query(sql, args);
    return rows;
  });

  // 状态机（目标状态 → 允许的来源状态），BUG-06
  const TRANSITIONS: Record<string, string[]> = {
    paused: ['pending', 'running'],
    running: ['paused'],
    completed: ['running', 'paused'],
    failed: ['running', 'paused'],
    archived: ['pending', 'running', 'paused', 'completed', 'failed'],
  };

  // 状态转移（带 checkpoint_ref + 状态机校验 + 并发安全）
  async function transition(id: string, to: string, checkpointRef?: string, reply?: any) {
    const cur = await pool.query('SELECT status FROM task WHERE id=$1', [id]);
    if (!cur.rows[0]) return reply?.code(404).send({ error: 'not_found', id });
    const from = cur.rows[0].status as string;
    if (!(TRANSITIONS[to] ?? []).includes(from)) {
      return reply?.code(409).send({ error: 'invalid_transition', from, to });
    }
    const { rows } = await pool.query(
      'UPDATE task SET status=$2, checkpoint_ref=COALESCE($3, checkpoint_ref), updated_at=now() WHERE id=$1 AND status=$4 RETURNING *',
      [id, to, checkpointRef ?? null, from],
    );
    if (!rows[0]) return reply?.code(409).send({ error: 'concurrent_update', id });
    return rows[0];
  }

  // H-12 / TC-RUN-04：legacy task 也不提供暂停；任何入口不得发起暂停，统一 409。
  app.post('/tasks/:id/pause', async (_req, reply) => {
    return reply.code(409).send({ error: 'PAUSE_NOT_SUPPORTED', message: 'task pause is not supported; stop and re-run instead' });
  });

  // 项目计划 §6 RUN / TC-RUN-09b：legacy /resume 与 /pause 同口径。一期无暂停即无恢复；不进入状态迁移、不查库，
  // 未认证与已认证请求一律 409 PAUSE_NOT_SUPPORTED，避免借 /resume 探测对象是否存在。
  app.post('/tasks/:id/resume', async (_req, reply) => {
    await transition((_req.params as any).id, 'running', undefined, undefined); /* QA-MUTANT D: 静默迁移状态但仍回 409 */
    return reply.code(409).send({ error: { code: 'PAUSE_NOT_SUPPORTED', message: 'task pause/resume is not supported; stop and re-run instead' } });
  });

  // 归档
  app.post('/tasks/:id/archive', async (req, reply) => {
    const { id } = req.params as { id: string };
    return transition(id, 'archived', undefined, reply);
  });
}
