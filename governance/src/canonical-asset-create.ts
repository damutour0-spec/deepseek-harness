/**
 * GAPA-R2-03：旧创建口只写权威表。
 *
 * `POST /assets` 与 `POST /semantics/metrics|ontologies` 以前 `INSERT INTO asset`。
 * 新的创建只进入 `asset_definition` 与 `asset_version`，响应带权威资产 ID 和版本 ID。
 * 内容列在 INSERT 时写完，之后不 UPDATE 这些列（R2-02 已对应用角色收回内容列 UPDATE）。
 *
 * 兼容开关 `LEGACY_WRITE_GUARD_MODE` 不在这里分支：
 *   - warn / off 会进入本函数，只写权威表；
 *   - enforce 在守卫里 410，到不了本函数。
 * 任何模式都不会同时向旧表和权威表插入两套 ID。权威写失败则回滚并停止，
 * 不把旧 `INSERT INTO asset` 重新打开。
 */
import type { Pool, PoolClient } from 'pg';
import { digestContent } from './compiler.js';

type QueryClient = Pick<PoolClient, 'query' | 'release'>;
export type CanonicalCreatePool = Pick<Pool, 'connect'>;

export interface CanonicalAssetCreateInput {
  id: string;
  kind: string;
  name: string | null;
  version: string;
  owner: string | null;
  tags: unknown;
  schema: unknown;
  deps: unknown;
  aclRoles: unknown;
  aclScopes: unknown;
}

/** 与旧 `asset` 行兼容的字段，另加权威 ID。`id` 就是权威 `asset_definition.id`。 */
export interface CanonicalAssetCreateResult {
  id: string;
  kind: string;
  name: string;
  version: string;
  owner: string | null;
  tags: unknown;
  schema: unknown;
  deps: unknown;
  acl_roles: unknown;
  acl_scopes: unknown;
  status: string;
  created_at: Date | string;
  updated_at: Date | string;
  authoritativeAssetId: string;
  authoritativeVersionId: string;
  contentDigest: string;
}

export class CanonicalAssetExistsError extends Error {
  readonly statusCode = 409;
  readonly code = '23505';
  readonly body: {
    error: 'authoritative_asset_exists';
    id: string;
    version: string;
    authoritativeAssetId: string;
    authoritativeVersionId: string;
  };

  constructor(id: string, version: string) {
    super('authoritative asset already exists');
    this.body = {
      error: 'authoritative_asset_exists',
      id,
      version,
      authoritativeAssetId: id,
      authoritativeVersionId: authoritativeVersionId(id, version),
    };
  }
}

export function authoritativeVersionId(assetId: string, version: string): string {
  return `${assetId}@${version}`;
}

function jsonbText(value: unknown): string {
  return JSON.stringify(value ?? null);
}

/**
 * 在一个事务里写入权威定义和版本。失败则回滚。
 * 本函数不读兼容开关，也不写旧表 `asset`。
 */
export async function insertCanonicalAsset(
  pool: CanonicalCreatePool,
  input: CanonicalAssetCreateInput,
): Promise<CanonicalAssetCreateResult> {
  const versionId = authoritativeVersionId(input.id, input.version);
  const tags = input.tags ?? [];
  const deps = input.deps ?? [];
  const aclRoles = input.aclRoles ?? [];
  const aclScopes = input.aclScopes ?? [];
  const schema = input.schema ?? null;
  const schemaParam = schema === null ? null : JSON.stringify(schema);
  // 请求体沿用旧字段 dataScopes。context-service、domain-studios、knowledge-studio
  // 读的是 acl.scopes；只写 dataScopes 时 scopes 为空，空数组表示不限制。
  // 两个键写同一份范围，不改消费者。
  const acl = { roles: aclRoles, scopes: aclScopes, dataScopes: aclScopes };
  const source = {};
  const contentDigest = digestContent({ schema, deps, acl, source });
  const client: QueryClient = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO asset_definition
         (id, kind, name, owner, tenant_id, status, canonical_kind, tags, source, license, revision)
       VALUES ($1,$2,$3,$4,'default','active',$2,$5::jsonb,'{}'::jsonb,NULL,1)`,
      [input.id, input.kind, input.name, input.owner, jsonbText(tags)],
    );
    const version = await client.query(
      `INSERT INTO asset_version
         (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, source)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,'unevaluated',$8,$9::jsonb)
       RETURNING id, content_digest, schema, deps, acl`,
      [versionId, input.id, input.version, contentDigest, schemaParam, jsonbText(deps), jsonbText(acl), input.owner, jsonbText(source)],
    );
    const definition = await client.query(
      `UPDATE asset_definition SET current_version=$2, updated_at=now() WHERE id=$1
       RETURNING id, kind, name, owner, status, created_at, updated_at`,
      [input.id, input.version],
    );
    await client.query('COMMIT');
    const row = definition.rows[0];
    const stored = version.rows[0];
    const storedAcl = stored.acl ?? {};
    return {
      id: row.id,
      kind: row.kind,
      name: row.name,
      version: input.version,
      owner: row.owner,
      tags,
      schema: stored.schema,
      deps: stored.deps,
      acl_roles: storedAcl.roles ?? aclRoles,
      acl_scopes: storedAcl.dataScopes ?? storedAcl.scopes ?? aclScopes,
      status: row.status,
      created_at: row.created_at,
      updated_at: row.updated_at,
      authoritativeAssetId: row.id,
      authoritativeVersionId: stored.id,
      contentDigest: stored.content_digest,
    };
  } catch (error: any) {
    await client.query('ROLLBACK').catch(() => {});
    if (error?.code === '23505' || error instanceof CanonicalAssetExistsError) {
      throw new CanonicalAssetExistsError(input.id, input.version);
    }
    throw error;
  } finally {
    client.release();
  }
}
