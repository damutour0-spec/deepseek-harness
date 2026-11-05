/**
 * 团队空间模块（M2-5）：项目/工单维度的协作空间，人与数字员工共享上下文（蓝图 §7.6）
 * 上下文飞轮：任务/进度/产物/结论随项目累积，不每次从零开始；产物对接 8.3 资产飞轮。
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

export function registerSpaces(app: FastifyInstance, pool: Pool) {
  // 创建空间
  app.post('/spaces', async (req, reply) => {
    const b = req.body as any;
    if (!b.name || !b.owner) return reply.code(400).send({ error: 'name_owner_required' });
    const slug = b.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
    const id = typeof b.id === 'string' && b.id.startsWith('space.') ? b.id : `space.${slug}`;
    const { rows } = await pool.query(
      'INSERT INTO space (id, name, description, owner) VALUES ($1,$2,$3,$4) RETURNING *',
      [id, b.name, b.description ?? null, b.owner],
    );
    return rows[0];
  });

  // 空间列表
  app.get('/spaces', async () => {
    const { rows } = await pool.query(
      "SELECT * FROM space WHERE status='active' ORDER BY created_at DESC",
    );
    return rows;
  });

  // 空间详情 + 成员 + 上下文
  app.get('/spaces/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const [space, members, notes] = await Promise.all([
      pool.query('SELECT * FROM space WHERE id=$1', [id]),
      pool.query('SELECT * FROM space_member WHERE space_id=$1', [id]),
      pool.query('SELECT * FROM space_note WHERE space_id=$1 ORDER BY created_at ASC LIMIT 500', [id]),
    ]);
    if (!space.rows[0]) return reply.code(404).send({ error: 'not_found', id });
    return { ...space.rows[0], members: members.rows, context: notes.rows };
  });

  // 添加成员（human 或 employee）
  app.post('/spaces/:id/members', async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = req.body as any;
    const { rows } = await pool.query(
      'INSERT INTO space_member (space_id, member_id, member_type, role) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING *',
      [id, b.memberId, b.memberType ?? 'human', b.role ?? 'member'],
    );
    return rows[0] ?? { note: 'already-member' };
  });

  // 添加上下文条目（task/progress/artifact/conclusion）
  app.post('/spaces/:id/notes', async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = req.body as any;
    if (!b.author || !b.kind || b.content === undefined) {
      return reply.code(400).send({ error: 'author_kind_content_required' });
    }
    const { rows } = await pool.query(
      'INSERT INTO space_note (space_id, author, kind, content) VALUES ($1,$2,$3,$4) RETURNING *',
      [id, b.author, b.kind, b.content],
    );
    return rows[0];
  });
}
