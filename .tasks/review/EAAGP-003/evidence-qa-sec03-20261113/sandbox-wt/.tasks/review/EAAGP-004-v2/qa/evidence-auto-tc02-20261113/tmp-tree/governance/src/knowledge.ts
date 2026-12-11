import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

export function registerKnowledge(app: FastifyInstance, pool: Pool) {
  app.get('/knowledge', async () => {
    const { rows } = await pool.query(
      "SELECT id, name, title, category, version, status FROM knowledge WHERE status='active' ORDER BY name",
    );
    return rows;
  });

  app.get('/knowledge/:name', async (req, reply) => {
    const { name } = req.params as { name: string };
    const { rows } = await pool.query("SELECT * FROM knowledge WHERE name=$1 AND status='active'", [name]);
    if (!rows[0]) return reply.code(404).send({ error: 'not_found', name });
    return rows[0];
  });

  app.post('/knowledge', async (req, reply) => {
    const b = req.body as any;
    if (!b.name || !b.title || !b.content) return reply.code(400).send({ error: 'name_title_content_required' });
    const { rows } = await pool.query(
      `INSERT INTO knowledge (id, name, title, category, content, version)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [`kb.${b.name}`, b.name, b.title, b.category ?? null, b.content, b.version ?? '1.0.0'],
    );
    return rows[0];
  });
}
