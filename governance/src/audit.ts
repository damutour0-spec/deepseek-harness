/**
 * 审计模块（M3-4）：审计事件导出，供安全运营中心（SOC）消费
 * /audit/events = 运行台账；/audit/authz = 授权决策日志
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

export function registerAudit(app: FastifyInstance, pool: Pool) {
  // 审计事件流（按时间升序，支持 since 增量拉取）
  app.get('/audit/events', async (req) => {
    const { since, limit } = req.query as { since?: string; limit?: string };
    const args: unknown[] = [];
    let sql = 'SELECT * FROM run_ledger WHERE 1=1';
    if (since) {
      args.push(since);
      sql += ` AND when_ts >= $${args.length}`;
    }
    const lim = Math.min(Number(limit ?? 500), 5000);
    args.push(lim);
    sql += ` ORDER BY when_ts ASC LIMIT $${args.length}`;
    const { rows } = await pool.query(sql, args);
    return { events: rows };
  });

  // 授权决策日志（供 SOC 消费）
  app.get('/audit/authz', async (req) => {
    const { since, limit } = req.query as { since?: string; limit?: string };
    const args: unknown[] = [];
    let sql = 'SELECT * FROM authz_log WHERE 1=1';
    if (since) {
      args.push(since);
      sql += ` AND when_ts >= $${args.length}`;
    }
    const lim = Math.min(Number(limit ?? 500), 5000);
    args.push(lim);
    sql += ` ORDER BY when_ts ASC LIMIT $${args.length}`;
    const { rows } = await pool.query(sql, args);
    return { events: rows };
  });
}
