/**
 * 语义注册表（M1-2）：指标（metric./dataProduct）+ 本体（ontology.）
 * 复用 asset 表；语义权威源 = 数仓指标 + 主数据 + Neo4j 本体（蓝图 §10）
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

export function registerSemantics(app: FastifyInstance, pool: Pool) {
  // 指标登记（kind=dataProduct，前缀 metric.）
  app.post('/semantics/metrics', async (req, reply) => {
    const b = req.body as any;
    const id = typeof b.id === 'string' && b.id.startsWith('metric.') ? b.id : `metric.${b.id}`;
    const { rows } = await pool.query(
      `INSERT INTO asset (id, kind, name, version, owner, tags, schema, deps, acl_roles, acl_scopes)
       VALUES ($1,'dataProduct',$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [id, b.name, b.version || '1.0.0', b.owner, b.tags ?? [], b.schema ?? null, b.deps ?? [], b.acl?.roles ?? [], b.acl?.dataScopes ?? []],
    );
    return rows[0];
  });

  // 本体/实体登记（kind=ontology，前缀 ontology.）
  app.post('/semantics/ontologies', async (req, reply) => {
    const b = req.body as any;
    const id = typeof b.id === 'string' && b.id.startsWith('ontology.') ? b.id : `ontology.${b.id}`;
    const { rows } = await pool.query(
      `INSERT INTO asset (id, kind, name, version, owner, tags, schema, deps, acl_roles, acl_scopes)
       VALUES ($1,'ontology',$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [id, b.name, b.version || '1.0.0', b.owner, b.tags ?? [], b.schema ?? null, b.deps ?? [], b.acl?.roles ?? [], b.acl?.dataScopes ?? []],
    );
    return rows[0];
  });

  // 语义资产列表（指标 + 本体）
  app.get('/semantics', async () => {
    const { rows } = await pool.query(
      "SELECT id, kind, name, version, status FROM asset WHERE kind IN ('dataProduct','ontology') ORDER BY id",
    );
    return rows;
  });
}
