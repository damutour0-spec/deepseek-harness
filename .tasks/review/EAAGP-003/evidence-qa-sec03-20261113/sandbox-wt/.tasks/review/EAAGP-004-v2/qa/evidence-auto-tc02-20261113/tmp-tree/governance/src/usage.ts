import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

export function registerUsage(app: FastifyInstance, pool: Pool) {
  app.post('/usage', async (req) => {
    const b = req.body as any;
    const { rows } = await pool.query(
      `INSERT INTO usage_log (who, post, model, input_tokens, output_tokens, cost)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [b.who, b.post ?? null, b.model ?? null, b.inputTokens ?? 0, b.outputTokens ?? 0, b.cost ?? 0],
    );
    return rows[0];
  });

  app.get('/usage', async () => {
    const { rows } = await pool.query('SELECT * FROM usage_log ORDER BY when_ts DESC LIMIT 200');
    return rows;
  });

  app.get('/usage/summary', async () => {
    const { rows } = await pool.query(
      `SELECT COALESCE(model,'未标注') AS model, COUNT(*)::int AS calls,
         SUM(input_tokens)::int AS input_tokens, SUM(output_tokens)::int AS output_tokens,
         SUM(cost)::float AS cost
       FROM usage_log GROUP BY model ORDER BY cost DESC`,
    );
    return rows;
  });
}
