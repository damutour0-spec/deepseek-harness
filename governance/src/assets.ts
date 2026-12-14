/**
 * 资产模块（M1-1）：CRUD + 版本 + 命名空间校验
 * 命名空间约定见 docs/assets/asset.schema.json
 *
 * GAPA-R2-03：`POST /assets` 只写 `asset_definition` / `asset_version`。
 * 废弃先更新已有旧行；没有旧行时只更新权威定义的 status，不产生新身份，
 * 也不改版本内容。
 * GAPA-R2-04：`GET /assets` 改为权威投影。未映射历史行仍只读返回并带未映射标记。
 * 不删除旧表，不写退出日期。
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { writeDenialAudit } from './assets/audit-service.js';
import { ASSET_ACTIONS, assetTenantScope, principalIdOf } from './assets/identity.js';
import { CanonicalAssetExistsError, insertCanonicalAsset } from './canonical-asset-create.js';
import { getLegacyAssetProjection, listLegacyAssetProjection, type LegacyAssetReadScope } from './legacy-asset-read.js';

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

function readScope(req: any, action: string): LegacyAssetReadScope {
  const query = (req.query ?? {}) as { tenantId?: unknown };
  return {
    tenants: assetTenantScope(req, query.tenantId, { action, resourceType: 'asset_definition' }),
    principalId: principalIdOf(req),
  };
}

async function settleReadError(pool: Pool, req: any, reply: any, error: any, id?: string): Promise<boolean> {
  const status = Number(error?.status);
  if (!status || typeof error?.code !== 'string') return false;
  let decisionId: string | null = null;
  if (error.auditDenial) decisionId = await writeDenialAudit(pool, req, error.auditDenial);
  if (status === 404) {
    reply.code(404).send({ error: 'not_found', id });
    return true;
  }
  const body: Record<string, unknown> = { error: error.code, message: error.message };
  if (decisionId) body.decisionId = decisionId;
  reply.code(status).send(body);
  return true;
}

export function registerAssets(app: FastifyInstance, pool: Pool) {
  // 列表：调用方租户内的权威当前版本。不受限时才附上无租户的历史行。只读。
  app.get('/assets', async (req, reply) => {
    const { kind } = req.query as { kind?: string };
    try {
      return await listLegacyAssetProjection(
        pool,
        readScope(req, ASSET_ACTIONS.assetList),
        typeof kind === 'string' ? kind : undefined,
      );
    } catch (error) {
      if (await settleReadError(pool, req, reply, error)) return;
      throw error;
    }
  });

  // 读取：本租户读当前版本。跨租户只返回 Grant 指向的版本。看不见则 404，并按权威 GET 写审计。
  app.get('/assets/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { version } = req.query as { version?: string };
    try {
      const row = await getLegacyAssetProjection(
        pool,
        id,
        readScope(req, ASSET_ACTIONS.assetRead),
        typeof version === 'string' ? version : undefined,
      );
      if (!row) return reply.code(404).send({ error: 'not_found', id });
      return row;
    } catch (error) {
      if (await settleReadError(pool, req, reply, error, id)) return;
      throw error;
    }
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
    try {
      return await insertCanonicalAsset(pool, {
        id: b.id,
        kind: b.kind,
        name: b.name,
        version: b.version,
        owner: typeof b.owner === 'string' ? b.owner : null,
        tags: b.tags ?? [],
        schema: b.schema ?? null,
        deps: b.deps ?? [],
        aclRoles: b.acl?.roles ?? [],
        aclScopes: b.acl?.dataScopes ?? [],
      });
    } catch (error) {
      if (error instanceof CanonicalAssetExistsError) return reply.code(error.statusCode).send(error.body);
      throw error;
    }
  });

  // 废弃（不物理删除，保留审计）。旧行仍走旧表。R2-03 的新资产不在旧表，
  // 404 之前只把权威定义 status 改为 deprecated，不改 asset_version 内容列。
  app.post('/assets/:id/deprecate', async (req, reply) => {
    const { id } = req.params as { id: string };
    const legacy = await pool.query(
      "UPDATE asset SET status='deprecated', updated_at=now() WHERE id=$1 RETURNING *",
      [id],
    );
    if (legacy.rows[0]) return legacy.rows[0];
    const definition = await pool.query(
      `UPDATE asset_definition
          SET status='deprecated', updated_at=now()
        WHERE id=$1
        RETURNING id, kind, name, owner, tags, status, current_version, created_at, updated_at`,
      [id],
    );
    const row = definition.rows[0];
    if (!row) return reply.code(404).send({ error: 'not_found', id });
    const version = row.current_version
      ? (await pool.query(
          'SELECT id, version, schema, deps, acl FROM asset_version WHERE asset_id=$1 AND version=$2',
          [id, row.current_version],
        )).rows[0]
      : null;
    const acl = version?.acl ?? {};
    return {
      id: row.id,
      kind: row.kind,
      name: row.name,
      version: version?.version ?? row.current_version,
      owner: row.owner,
      tags: row.tags ?? [],
      schema: version?.schema ?? null,
      deps: version?.deps ?? [],
      acl_roles: acl.roles ?? [],
      acl_scopes: acl.dataScopes ?? acl.scopes ?? [],
      status: row.status,
      created_at: row.created_at,
      updated_at: row.updated_at,
      authoritativeAssetId: row.id,
      authoritativeVersionId: version?.id ?? null,
    };
  });
}
