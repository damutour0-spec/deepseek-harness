/**
 * 语义注册表（M1-2）：指标（metric./dataProduct）+ 本体（ontology.）
 * 语义权威源 = 数仓指标 + 主数据 + Neo4j 本体（蓝图 §10）
 *
 * GAPA-R2-03：创建只写 `asset_definition` / `asset_version`。列表仍只读旧表，留给 R2-04。
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { CanonicalAssetExistsError, insertCanonicalAsset } from './canonical-asset-create.js';

function semanticId(prefix: string, raw: unknown): string {
  return typeof raw === 'string' && raw.startsWith(prefix) ? raw : `${prefix}${raw}`;
}

async function createSemantic(
  pool: Pool,
  reply: { code: (status: number) => { send: (body: unknown) => unknown } },
  input: { id: string; kind: string; name: unknown; version: unknown; owner: unknown; tags: unknown; schema: unknown; deps: unknown; acl: { roles?: unknown; dataScopes?: unknown } | undefined },
) {
  try {
    return await insertCanonicalAsset(pool, {
      id: input.id,
      kind: input.kind,
      name: typeof input.name === 'string' ? input.name : null,
      version: typeof input.version === 'string' && input.version ? input.version : '1.0.0',
      owner: typeof input.owner === 'string' ? input.owner : null,
      tags: input.tags ?? [],
      schema: input.schema ?? null,
      deps: input.deps ?? [],
      aclRoles: input.acl?.roles ?? [],
      aclScopes: input.acl?.dataScopes ?? [],
    });
  } catch (error) {
    if (error instanceof CanonicalAssetExistsError) return reply.code(error.statusCode).send(error.body);
    throw error;
  }
}

export function registerSemantics(app: FastifyInstance, pool: Pool) {
  // 指标登记（kind=dataProduct，前缀 metric.）
  app.post('/semantics/metrics', async (req, reply) => {
    const b = req.body as any;
    return createSemantic(pool, reply, {
      id: semanticId('metric.', b.id),
      kind: 'dataProduct',
      name: b.name,
      version: b.version,
      owner: b.owner,
      tags: b.tags,
      schema: b.schema,
      deps: b.deps,
      acl: b.acl,
    });
  });

  // 本体/实体登记（kind=ontology，前缀 ontology.）
  app.post('/semantics/ontologies', async (req, reply) => {
    const b = req.body as any;
    return createSemantic(pool, reply, {
      id: semanticId('ontology.', b.id),
      kind: 'ontology',
      name: b.name,
      version: b.version,
      owner: b.owner,
      tags: b.tags,
      schema: b.schema,
      deps: b.deps,
      acl: b.acl,
    });
  });

  // 语义资产列表（指标 + 本体）
  app.get('/semantics', async () => {
    const { rows } = await pool.query(
      "SELECT id, kind, name, version, status FROM asset WHERE kind IN ('dataProduct','ontology') ORDER BY id",
    );
    return rows;
  });
}
