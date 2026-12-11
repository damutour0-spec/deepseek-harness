import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

export function registerUsers(app: FastifyInstance, pool: Pool) {
  app.get('/users', async () => {
    const { rows } = await pool.query('SELECT id, name, dept, status, synced_at FROM users ORDER BY name');
    return rows;
  });

  app.get('/users/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { rows } = await pool.query('SELECT * FROM users WHERE id=$1', [id]);
    if (!rows[0]) return reply.code(404).send({ error: 'not_found', id });
    return rows[0];
  });
}
