/**
 * 技能注册表模块（M1-5 治理面侧）：中心技能库
 * 数据契约与 bundles/skill-registry 的远程 SkillProvider 对齐：
 *   GET /skills → { skills: [{name, description, whenToUse, invocation}] }
 *   GET /skills/:name → { name, description, whenToUse, content }
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

export function registerSkills(app: FastifyInstance, pool: Pool) {
  // 列表（供 SkillProvider.list）
  app.get('/skills', async () => {
    const { rows } = await pool.query(
      "SELECT name, description, when_to_use, version FROM skill WHERE status='active' ORDER BY name",
    );
    return {
      skills: rows.map((r: any) => {
        const s: any = {
          name: r.name,
          description: r.description,
          invocation: { modelInvocable: true, userInvocable: true },
        };
        if (r.when_to_use) s.whenToUse = r.when_to_use;
        return s;
      }),
    };
  });

  // 读取单个技能（供 SkillProvider.get）
  app.get('/skills/:name', async (req, reply) => {
    const { name } = req.params as { name: string };
    const { rows } = await pool.query(
      "SELECT * FROM skill WHERE name=$1 AND status='active'",
      [name],
    );
    if (!rows[0]) return reply.code(404).send({ error: 'not_found', name });
    const out: any = {
      name: rows[0].name,
      description: rows[0].description,
      content: rows[0].content,
    };
    if (rows[0].when_to_use) out.whenToUse = rows[0].when_to_use;
    return out;
  });

  // 注册技能（写入 skill body）
  app.post('/skills', async (req, reply) => {
    const b = req.body as any;
    if (!b.name || !b.content) return reply.code(400).send({ error: 'name_content_required' });
    // DSH skill loader 强制要求 description 非空；早失败早修复，避免污染下游 provider。
    if (typeof b.description !== 'string' || b.description.trim().length === 0) {
      return reply.code(400).send({ error: 'description_required', hint: 'description must be a non-empty string' });
    }
    const { rows } = await pool.query(
      `INSERT INTO skill (id, name, description, when_to_use, content, version)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [`skill.${b.name}`, b.name, b.description, b.whenToUse ?? null, b.content, b.version ?? '1.0.0'],
    );
    return rows[0];
  });

  // 就地更新技能（修复历史脏数据 / 版本演进）
  app.patch('/skills/:name', async (req, reply) => {
    const { name } = req.params as { name: string };
    const b = req.body as any;
    const fields: string[] = [];
    const values: any[] = [];
    let i = 1;
    if (b.description !== undefined) {
      if (typeof b.description !== 'string' || b.description.trim().length === 0) {
        return reply.code(400).send({ error: 'description_must_be_non_empty' });
      }
      fields.push(`description=$${i++}`); values.push(b.description);
    }
    if (b.whenToUse !== undefined) { fields.push(`when_to_use=$${i++}`); values.push(b.whenToUse); }
    if (b.content !== undefined) { fields.push(`content=$${i++}`); values.push(b.content); }
    if (b.version !== undefined) { fields.push(`version=$${i++}`); values.push(b.version); }
    if (b.status !== undefined) { fields.push(`status=$${i++}`); values.push(b.status); }
    if (fields.length === 0) return reply.code(400).send({ error: 'no_fields_to_update' });
    values.push(name);
    const { rows } = await pool.query(
      `UPDATE skill SET ${fields.join(', ')} WHERE name=$${i} RETURNING *`,
      values,
    );
    if (!rows[0]) return reply.code(404).send({ error: 'not_found', name });
    return rows[0];
  });
}
