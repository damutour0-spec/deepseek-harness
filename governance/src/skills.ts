/**
 * 技能注册表模块（M1-5 治理面侧）：中心技能库
 * 数据契约与 bundles/skill-registry 的远程 SkillProvider 对齐：
 *   GET /skills → { skills: [{name, description, whenToUse, invocation}] }
 *   GET /skills/:name → { name, description, whenToUse, content }
 *
 * ACX-A-TYPE-SKILL.SINGLE-SOURCE：内容变化不再改写旧表 skill.content_digest。
 * 新 Digest 只出现在新的 asset_version 行上。身份、定义插入和版本插入与
 * GAPA-R2-03 的 insertCanonicalAsset 同一套列和 authoritativeVersionId。
 * 不调用该函数本身：它每次都新建 asset_definition，且 Digest 是
 * {schema,deps,acl,source} 信封，不是技能正文的 canonical contentDigest。
 */
import type { FastifyInstance } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { authoritativeVersionId } from './canonical-asset-create.js';
import { buildSkillBundle, type SkillContentPayload } from './skill-studio.js';

type SkillQuery = Pick<Pool | PoolClient, 'query'>;

// 旧注册表同样输出 canonical contentDigest（TG-12）：与 Studio 冻结链路同一 digest 语义。
function legacyBundle(b: { description?: string; whenToUse?: string; content?: string }) {
  return buildSkillBundle({ description: b.description ?? '', whenToUse: b.whenToUse ?? '', skillMarkdown: b.content ?? '', outputSchema: null });
}

function skillSchema(b: { description?: string; whenToUse?: string | null; content?: string }): SkillContentPayload {
  return {
    description: b.description ?? '',
    whenToUse: b.whenToUse ?? '',
    skillMarkdown: b.content ?? '',
    outputSchema: null,
  };
}

function jsonbText(value: unknown): string {
  return JSON.stringify(value ?? null);
}

/**
 * 沿用 insertCanonicalAsset 的定义/版本插入。Digest 与 schema 是这一版技能正文。
 * 同一版本已绑定相同 Digest 则只移动 current_version；绑定了别的 Digest 则拒绝，不 UPDATE 内容列。
 */
async function insertAuthoritativeSkillVersion(
  client: SkillQuery,
  input: { skillId: string; name: string; version: string; digest: string; schema: SkillContentPayload },
): Promise<'created' | 'same' | 'conflict'> {
  const versionId = authoritativeVersionId(input.skillId, input.version);
  const existing = await client.query('SELECT content_digest FROM asset_version WHERE id=$1', [versionId]);
  if (existing.rows[0]) {
    if (existing.rows[0].content_digest !== input.digest) return 'conflict';
    await client.query(
      'UPDATE asset_definition SET current_version=$2, updated_at=now() WHERE id=$1',
      [input.skillId, input.version],
    );
    return 'same';
  }
  const definition = await client.query('SELECT id FROM asset_definition WHERE id=$1', [input.skillId]);
  if (!definition.rows[0]) {
    await client.query(
      `INSERT INTO asset_definition
         (id, kind, name, owner, tenant_id, status, canonical_kind, tags, source, license, revision)
       VALUES ($1,$2,$3,$4,'default','active',$2,$5::jsonb,'{}'::jsonb,NULL,1)`,
      [input.skillId, 'skill', input.name, null, jsonbText([])],
    );
  }
  const deps: unknown[] = [];
  const acl = { roles: [], scopes: [], dataScopes: [] };
  const source = {};
  await client.query(
    `INSERT INTO asset_version
       (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, source)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,'unevaluated',$8,$9::jsonb)`,
    [versionId, input.skillId, input.version, input.digest, JSON.stringify(input.schema), jsonbText(deps), jsonbText(acl), null, jsonbText(source)],
  );
  await client.query(
    'UPDATE asset_definition SET current_version=$2, updated_at=now() WHERE id=$1',
    [input.skillId, input.version],
  );
  return 'created';
}

async function authoritativeDigest(db: SkillQuery, skillId: string, version: string): Promise<string | undefined> {
  const stored = await db.query('SELECT content_digest FROM asset_version WHERE id=$1', [authoritativeVersionId(skillId, version)]);
  return stored.rows[0]?.content_digest ?? undefined;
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

  // 读取单个技能（供 SkillProvider.get）。当前版本若已有权威行，Digest 以该行为准。
  app.get('/skills/:name', async (req, reply) => {
    const { name } = req.params as { name: string };
    const { rows } = await pool.query(
      "SELECT * FROM skill WHERE name=$1 AND status='active'",
      [name],
    );
    if (!rows[0]) return reply.code(404).send({ error: 'not_found', name });
    const row = rows[0];
    const versionDigest = await authoritativeDigest(pool, row.id, row.version);
    const liveDigest = legacyBundle({ description: row.description, whenToUse: row.when_to_use, content: row.content }).contentDigest;
    // 没有权威行时，只有与当前正文一致的旧列才能当 Digest。冻结的旧 Digest 不能配上新正文。
    const out: any = {
      name: row.name,
      description: row.description,
      content: row.content,
      contentDigest: versionDigest ?? (row.content_digest === liveDigest ? row.content_digest : liveDigest),
    };
    if (row.when_to_use) out.whenToUse = row.when_to_use;
    return out;
  });

  // 注册技能（写入 skill body）。初次 Digest 记在旧表；之后的内容变化不改这一列。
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

  // 更新技能：内容变化必须显式提升 version（AC-1）。新 Digest 写入新的权威版本，不改旧表 Digest。
  app.patch('/skills/:name', async (req, reply) => {
    const { name } = req.params as { name: string };
    const b = req.body as any;
    const current = (await pool.query('SELECT * FROM skill WHERE name=$1', [name])).rows[0];
    if (!current) return reply.code(404).send({ error: 'not_found', name });
    const legacyDigestOf = (row: any) => legacyBundle({ description: row.description, whenToUse: row.when_to_use ?? row.whenToUse, content: row.content }).contentDigest;
    const schema = skillSchema({
      description: b.description ?? current.description,
      whenToUse: b.whenToUse !== undefined ? b.whenToUse : current.when_to_use,
      content: b.content ?? current.content,
    });
    const newDigest = buildSkillBundle(schema).contentDigest;
    const currentDigest = await authoritativeDigest(pool, current.id, current.version)
      ?? current.content_digest
      ?? legacyDigestOf(current);
    const contentChanged = newDigest !== currentDigest;
    if (contentChanged && (b.version === undefined || b.version === current.version)) {
      return reply.code(409).send({ error: 'IMMUTABLE_SKILL_VERSION', message: 'content changes require an explicit new version; frozen versions stay addressable by their digest', currentVersion: current.version });
    }
    // 只改 version、正文 Digest 不变时，不能把指针拨到没有权威行、或 Digest 对不上的版本。
    // 否则 GET 会退回冻结的旧 skill.content_digest，正文和新 Digest 不再是一对。
    const versionMoving = b.version !== undefined && b.version !== current.version;
    if (!contentChanged && versionMoving) {
      const targetDigest = await authoritativeDigest(pool, current.id, b.version);
      if (targetDigest !== newDigest) {
        return reply.code(409).send({
          error: 'IMMUTABLE_SKILL_VERSION',
          message: 'version changes must point at an authoritative row whose digest matches the current content',
          currentVersion: current.version,
        });
      }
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
    if (fields.length === 0) return reply.code(400).send({ error: 'no_fields_to_update' });
    values.push(name);
    const skillId = current.id as string;
    const nextVersion = (b.version ?? current.version) as string;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (!contentChanged && versionMoving) {
        await client.query(
          'UPDATE asset_definition SET current_version=$2, updated_at=now() WHERE id=$1',
          [skillId, nextVersion],
        );
      }
      if (contentChanged) {
        const outcome = await insertAuthoritativeSkillVersion(client, {
          skillId,
          name: current.name,
          version: nextVersion,
          digest: newDigest,
          schema,
        });
        if (outcome === 'conflict') {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'IMMUTABLE_SKILL_VERSION',
            message: 'that skill version already binds a different digest',
            currentVersion: current.version,
          });
        }
      }
      const { rows } = await client.query(
        `UPDATE skill SET ${fields.join(', ')} WHERE name=$${i} RETURNING *`,
        values,
      );
      if (!rows[0]) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'not_found', name });
      }
      await client.query('COMMIT');
      if (!contentChanged) return rows[0];
      return {
        ...rows[0],
        authoritativeAssetId: skillId,
        authoritativeVersionId: authoritativeVersionId(skillId, nextVersion),
        authoritativeContentDigest: newDigest,
      };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  });
}
