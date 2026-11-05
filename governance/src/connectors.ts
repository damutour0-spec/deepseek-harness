import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

export function registerConnectors(app: FastifyInstance, pool: Pool) {
  app.get('/connectors', async () => {
    const { rows } = await pool.query('SELECT * FROM connector ORDER BY name');
    return rows;
  });

  app.post('/connectors', async (req, reply) => {
    const b = req.body as any;
    if (!b.name) return reply.code(400).send({ error: 'name_required' });
    const { rows } = await pool.query(
      `INSERT INTO connector (id, name, type, endpoint, status) VALUES ($1,$2,$3,$4,'unknown')
       ON CONFLICT (name) DO UPDATE SET type=EXCLUDED.type, endpoint=EXCLUDED.endpoint RETURNING *`,
      [`connector.${b.name}`, b.name, b.type ?? 'mcp', b.endpoint ?? null],
    );
    return rows[0];
  });

  app.post('/connectors/:name/heartbeat', async (req, reply) => {
    const { name } = req.params as { name: string };
    const { rows } = await pool.query(
      "UPDATE connector SET status='up', last_seen=now() WHERE name=$1 RETURNING *",
      [name],
    );
    if (!rows[0]) return reply.code(404).send({ error: 'not_found', name });
    return rows[0];
  });
}
