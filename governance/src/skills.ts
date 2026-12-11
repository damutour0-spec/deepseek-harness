/**
 * 技能注册表模块（M1-5 治理面侧）：中心技能库
 * 数据契约与 bundles/skill-registry 的远程 SkillProvider 对齐：
 *   GET /skills → { skills: [{name, description, whenToUse, invocation}] }
 *   GET /skills/:name → { name, description, whenToUse, content }
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { buildSkillBundle } from './skill-studio.js';

// 旧注册表同样输出 canonical contentDigest（TG-12）：与 Studio 冻结链路同一 digest 语义。
function legacyBundle(b: { description?: string; whenToUse?: string; content?: string }) {
  return buildSkillBundle({ description: b.description ?? '', whenToUse: b.whenToUse ?? '', skillMarkdown: b.content ?? '', outputSchema: null });
}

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
      contentDigest: rows[0].content_digest ?? legacyBundle({ description: rows[0].description, whenToUse: rows[0].when_to_use, content: rows[0].content }).contentDigest,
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
      `INSERT INTO skill (id, name, description, when_to_use, content, version, content_digest)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [`skill.${b.name}`, b.name, b.description, b.whenToUse ?? null, b.content, b.version ?? '1.0.0', legacyBundle(b).contentDigest],
    );
    return rows[0];
  });

  // 更新技能：内容变化必须显式提升 version（AC-1 不可变 skillVersion）；digest 随内容重算。
  app.patch('/skills/:name', async (req, reply) => {
    const { name } = req.params as { name: string };
    const b = req.body as any;
    const current = (await pool.query('SELECT * FROM skill WHERE name=$1', [name])).rows[0];
    if (!current) return reply.code(404).send({ error: 'not_found', name });
    const legacyDigestOf = (row: any) => legacyBundle({ description: row.description, whenToUse: row.when_to_use ?? row.whenToUse, content: row.content }).contentDigest;
    const newDigest = legacyBundle({
      description: b.description ?? current.description,
      whenToUse: b.whenToUse !== undefined ? b.whenToUse : current.when_to_use,
      content: b.content ?? current.content,
    }).contentDigest;
    const contentChanged = newDigest !== (current.content_digest ?? legacyDigestOf(current));
    if (contentChanged && (b.version === undefined || b.version === current.version)) {
      return reply.code(409).send({ error: 'IMMUTABLE_SKILL_VERSION', message: 'content changes require an explicit new version; frozen versions stay addressable by their digest', currentVersion: current.version });
    }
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
    if (contentChanged) { fields.push(`content_digest=$${i++}`); values.push(newDigest); }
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
