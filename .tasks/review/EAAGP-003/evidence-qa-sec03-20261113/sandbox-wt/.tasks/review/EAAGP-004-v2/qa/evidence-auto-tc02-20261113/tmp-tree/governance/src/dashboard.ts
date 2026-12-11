/**
 * 运行看板模块（M2-3）：聚合观测（实例/运行统计/最近运行）
 * 前端看板（DSH UI Slot 或独立 Web）消费此聚合 JSON。
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

export function registerDashboard(app: FastifyInstance, pool: Pool) {
  app.get('/dashboard/summary', async () => {
    const [inst, runsByPost, recent, totals, users] = await Promise.all([
      pool.query(
        'SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE alive)::int AS alive FROM instance',
      ),
      pool.query(
        'SELECT post, COUNT(*)::int AS runs FROM run_ledger GROUP BY post ORDER BY runs DESC',
      ),
      pool.query('SELECT * FROM run_ledger ORDER BY when_ts DESC LIMIT 20'),
      pool.query(
        'SELECT COUNT(*)::int AS total_runs, COUNT(DISTINCT who)::int AS runners FROM run_ledger',
      ),
      pool.query('SELECT COUNT(*)::int AS registered_users FROM users'),
    ]);
    return {
      instances: inst.rows[0],
      runsByPost: runsByPost.rows,
      totals: { ...totals.rows[0], ...users.rows[0] },
      recentRuns: recent.rows,
    };
  });
}
