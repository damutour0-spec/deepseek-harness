/**
 * 运行台账模块（M2-2）：运行事件记录 + 查询（审计地基）
 * 对应 schema：run_ledger 表（蓝图 §7.2）
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

export function registerLedger(app: FastifyInstance, pool: Pool) {
  // 记录运行事件
  app.post('/ledger', async (req) => {
    const b = req.body as any;
    const { rows } = await pool.query(
      `INSERT INTO run_ledger (who, when_ts, instance_id, post, tools, data_changed, result, cost, trace_id)
       VALUES ($1, now(), $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [
        b.who, b.instanceId ?? null, b.post ?? null,
        JSON.stringify(b.tools ?? []), JSON.stringify(b.dataChanged ?? []),
        b.result ?? null, b.cost ?? null, b.traceId ?? null,
      ],
    );
    return rows[0];
  });

  // 查询（按 who / instanceId 过滤，时间倒序，limit ≤ 1000）
  app.get('/ledger', async (req) => {
    const { who, instanceId, limit } = req.query as { who?: string; instanceId?: string; limit?: string };
    const args: unknown[] = [];
    let sql = 'SELECT * FROM run_ledger WHERE 1=1';
    if (who) { args.push(who); sql += ` AND who = $${args.length}`; }
    if (instanceId) { args.push(instanceId); sql += ` AND instance_id = $${args.length}`; }
    const lim = Math.min(Number(limit ?? 100), 1000);
    args.push(lim);
    sql += ` ORDER BY when_ts DESC LIMIT $${args.length}`;
    const { rows } = await pool.query(sql, args);
    return rows;
  });
}
