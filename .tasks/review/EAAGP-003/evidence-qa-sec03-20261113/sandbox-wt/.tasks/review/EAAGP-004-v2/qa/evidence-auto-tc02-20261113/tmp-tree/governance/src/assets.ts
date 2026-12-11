/**
 * 资产模块（M1-1）：CRUD + 版本 + 命名空间校验
 * 命名空间约定见 docs/assets/asset.schema.json
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

const KIND_PREFIX: Record<string, string> = {
  tool: 'tool.',
  skill: 'skill.',
  ontology: 'ontology.',
  knowledge: 'kb.',
  preset: 'preset.',
  agent: 'agent.',
  dataProduct: 'metric.',
};
const KINDS = Object.keys(KIND_PREFIX);
const SEMVER = /^\d+\.\d+\.\d+$/;

export function registerAssets(app: FastifyInstance, pool: Pool) {
  // 列表（可按 kind 过滤）
  app.get('/assets', async (req) => {
    const { kind } = req.query as { kind?: string };
    let sql = 'SELECT id, kind, name, version, status, updated_at FROM asset WHERE 1=1';
    const args: unknown[] = [];
    if (kind) {
      args.push(kind);
      sql += ` AND kind = $${args.length}`;
    }
    sql += ' ORDER BY id, version';
    const { rows } = await pool.query(sql, args);
    return rows;
  });

  // 读取（默认最新版本；?version= 指定）
  app.get('/assets/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { version } = req.query as { version?: string };
    const { rows } = version
      ? await pool.query('SELECT * FROM asset WHERE id=$1 AND version=$2', [id, version])
      : await pool.query(
          "SELECT * FROM asset WHERE id=$1 ORDER BY string_to_array(version, '.')::int[] DESC LIMIT 1",
          [id],
        );
    if (!rows[0]) return reply.code(404).send({ error: 'not_found', id });
    return rows[0];
  });

  // 注册（kind 合法 + 命名空间前缀 + 语义化版本校验）
  app.post('/assets', async (req, reply) => {
    const b = req.body as any;
    if (!KINDS.includes(b.kind)) {
      return reply.code(400).send({ error: 'bad_kind', allowed: KINDS });
    }
    const prefix = KIND_PREFIX[b.kind];
    if (typeof b.id !== 'string' || !b.id.startsWith(prefix)) {
      return reply.code(400).send({ error: 'bad_namespace', expectedPrefix: prefix, id: b.id });
    }
    if (!SEMVER.test(b.version ?? '')) {
      return reply.code(400).send({ error: 'bad_version', version: b.version });
    }
    const { rows } = await pool.query(
      `INSERT INTO asset (id, kind, name, version, owner, tags, schema, deps, acl_roles, acl_scopes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [
        b.id, b.kind, b.name, b.version, b.owner,
        b.tags ?? [], b.schema ?? null, b.deps ?? [],
        b.acl?.roles ?? [], b.acl?.dataScopes ?? [],
      ],
    );
    return rows[0];
  });

  // 废弃（不物理删除，保留审计）
  app.post('/assets/:id/deprecate', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { rows } = await pool.query(
      "UPDATE asset SET status='deprecated', updated_at=now() WHERE id=$1 RETURNING *",
      [id],
    );
    if (!rows[0]) return reply.code(404).send({ error: 'not_found', id });
    return rows[0];
  });
}
