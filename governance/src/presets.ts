/**
 * 岗位档案模块（M1-3）：preset CRUD + 轻量校验
 * 权威 schema：docs/assets/preset.schema.json（此处做关键字段校验）
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

const ARRAY_FIELDS = [
  'responsibilities', 'boundaries', 'kpi', 'skills', 'tools', 'knowledge',
  'agentTemplates', 'humanCheckpoints',
];

export function registerPresets(app: FastifyInstance, pool: Pool) {
  // 列表
  app.get('/presets', async () => {
    const { rows } = await pool.query('SELECT id, post, version, status, updated_at FROM preset ORDER BY id');
    return rows;
  });

  // 读取
  app.get('/presets/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { rows } = await pool.query('SELECT * FROM preset WHERE id=$1', [id]);
    if (!rows[0]) return reply.code(404).send({ error: 'not_found', id });
    return rows[0];
  });

  // 注册（id 前缀 + post 必填 + 数组字段校验）
  app.post('/presets', async (req, reply) => {
    const b = req.body as any;
    if (typeof b.id !== 'string' || !b.id.startsWith('preset.')) {
      return reply.code(400).send({ error: 'bad_id', expectedPrefix: 'preset.' });
    }
    if (!b.post) return reply.code(400).send({ error: 'post_required' });
    for (const f of ARRAY_FIELDS) {
      if (b[f] !== undefined && !Array.isArray(b[f])) {
        return reply.code(400).send({ error: `${f}_must_be_array` });
      }
    }
    const roles = b.permissions?.roles ?? [];
    const scopes = b.permissions?.dataScopes ?? [];
    const { rows } = await pool.query(
      `INSERT INTO preset (id, post, description, responsibilities, boundaries, kpi, roles, data_scopes,
        skills, tools, knowledge, agent_templates, human_checkpoints, memory, runtime, version)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
      [
        b.id, b.post, b.description ?? null,
        JSON.stringify(b.responsibilities ?? []), JSON.stringify(b.boundaries ?? []),
        b.kpi ?? [], roles, scopes,
        b.skills ?? [], b.tools ?? [], b.knowledge ?? [],
        b.agentTemplates ?? [], b.humanCheckpoints ?? [],
        b.memory ?? null, b.runtime ?? null, b.version ?? '0.1.0',
      ],
    );
    return rows[0];
  });
}
