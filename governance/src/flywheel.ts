/**
 * Skill 沉淀流水线模块（M5-1）：资产飞轮（蓝图 §8.3）
 * 闭环：产物归档(run_ledger) → 评审 → 挑可复用套路 → 打包 skill → 入库(带溯源) → 分发复用
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

export function registerFlywheel(app: FastifyInstance, pool: Pool) {
  // 候选产物：有 result 的运行记录（可评审为 skill）
  app.get('/flywheel/artifacts', async () => {
    const { rows } = await pool.query(
      'SELECT id, who, post, when_ts, result FROM run_ledger WHERE result IS NOT NULL ORDER BY when_ts DESC LIMIT 100',
    );
    return { artifacts: rows };
  });

  // 评审 + 沉淀为 skill（记录 source_run_id 溯源）
  app.post('/flywheel/promote', async (req, reply) => {
    const b = req.body as any;
    if (!b.name || !b.content) return reply.code(400).send({ error: 'name_content_required' });
    // DSH skill loader 强制要求 description 非空，此处拒绝空描述避免脏数据入库。
    if (typeof b.description !== 'string' || b.description.trim().length === 0) {
      return reply.code(400).send({ error: 'description_required', hint: 'promoted skill must carry a non-empty description' });
    }
    const { rows } = await pool.query(
      `INSERT INTO skill (id, name, description, when_to_use, content, version, source_run_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [
        `skill.${b.name}`, b.name, b.description,
        b.whenToUse ?? null, b.content, b.version ?? '1.0.0', b.ledgerId ?? null,
      ],
    );
    return rows[0];
  });
}
