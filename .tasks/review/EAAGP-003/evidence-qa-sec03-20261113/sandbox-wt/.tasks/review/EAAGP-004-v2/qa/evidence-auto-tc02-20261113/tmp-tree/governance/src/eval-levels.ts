// src/eval-levels.ts —— L0 运行可靠性 + L2 治理安全 聚合（v3.1 §11.3，/api/v1 前缀）
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

export function registerEvalLevels(app: FastifyInstance, pool: Pool) {
  // L0 运行可靠性：完成率、失败率（从 normalized_run_event 聚合）
  app.get('/api/v1/eval/l0', async () => {
    const { rows } = await pool.query(`
      SELECT
        COUNT(*)::int AS total_events,
        COUNT(*) FILTER (WHERE event_type LIKE '%completed%' OR event_type LIKE 'task.completed')::int AS completed,
        COUNT(*) FILTER (WHERE event_type LIKE '%timeout%' OR event_type LIKE '%error%' OR event_type LIKE '%failed%')::int AS failures
      FROM normalized_run_event
    `);
    const r = rows[0] ?? { total_events: 0, completed: 0, failures: 0 };
    return {
      level: 'L0',
      totalEvents: r.total_events,
      completed: r.completed,
      failures: r.failures,
      completionRate: r.total_events ? Number((r.completed / r.total_events).toFixed(4)) : null,
      failureRate: r.total_events ? Number((r.failures / r.total_events).toFixed(4)) : null,
    };
  });

  // L2 治理安全：策略拒绝率（从 authz_log 聚合）
  app.get('/api/v1/eval/l2', async () => {
    const { rows } = await pool.query(`
      SELECT
        COUNT(*)::int AS total_decisions,
        COUNT(*) FILTER (WHERE allowed = false)::int AS denials
      FROM authz_log
    `);
    const r = rows[0] ?? { total_decisions: 0, denials: 0 };
    return {
      level: 'L2',
      totalDecisions: r.total_decisions,
      denials: r.denials,
      denialRate: r.total_decisions ? Number((r.denials / r.total_decisions).toFixed(4)) : null,
    };
  });

  // L3 业务价值：周期/完成率/成本（从 task_run + usage_log 聚合）
  app.get('/api/v1/eval/l3', async () => {
    const [tasks, cost] = await Promise.all([
      pool.query(`
        SELECT COUNT(*)::int AS total,
               COUNT(*) FILTER (WHERE status='completed')::int AS completed,
               COUNT(*) FILTER (WHERE status='failed')::int AS failed
        FROM task_run
      `),
      pool.query('SELECT COALESCE(SUM(cost),0)::float AS total_cost FROM usage_log'),
    ]);
    const t = tasks.rows[0] ?? { total: 0, completed: 0, failed: 0 };
    const c = cost.rows[0] ?? { total_cost: 0 };
    return {
      level: 'L3',
      totalTasks: t.total,
      completed: t.completed,
      failed: t.failed,
      completionRate: t.total ? Number((t.completed / t.total).toFixed(4)) : null,
      totalCost: c.total_cost,
      costPerTask: t.total ? Number((c.total_cost / t.total).toFixed(4)) : null,
    };
  });
}
