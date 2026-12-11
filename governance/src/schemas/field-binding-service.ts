/**
 * EAAGP-001 S4 字段到精确术语版本的绑定（field binding）。
 *
 * 规则（adr-contract-drafts.md D-AST-03 决策 4）：
 *   - 绑定是 sourcePath + exact termVersionId（版本 URI），不是“最后一条术语”；
 *   - 新术语版本不会静默改变旧绑定，换绑必须显式提交并递增 binding revision；
 *   - 通用 sourcePath 解析不会自动成为 approved 绑定（只有本接口的显式写操作）；
 *   - 已废弃术语仍可保留绑定并返回 warning，不自动阻断使用。
 */
import type { Pool } from 'pg';
import { digestContent } from '../compiler.js';
import {
  ASSET_ACTIONS, AssetRouteContext, assetError, assetTenantScope, principalIdOf,
} from '../assets/identity.js';
import {
  asString, assertConsumableVersion, auditSuccess, bodyOf, iso, newId, ownedAsset, queryOf, visibleVersion, withTransaction,
} from '../slices/shared.js';
import { collectFieldPaths } from './validator.js';
import { resolveTermVersion } from '../ontologies/term-service.js';
import { ontologyVisibleTo } from '../ontologies/ontology-service.js';

export interface BindingWarning {
  code: string;
  message: string;
  replacedByTermVersionId?: string | null;
}

export function fieldBindingView(row: any, warning: BindingWarning | null = null): Record<string, unknown> {
  return {
    bindingId: row.id,
    tenantId: row.tenant_id,
    schemaVersionId: row.schema_version_id,
    sourcePath: row.source_path,
    termVersionId: row.term_version_id,
    termStableUri: row.term_stable_uri ?? null,
    bindingStatus: row.binding_status,
    bindingRevision: Number(row.revision ?? 1),
    bindingDigest: row.binding_digest,
    warning,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

async function resolveSchemaVersion(
  pool: Pool,
  req: any,
  schemaAssetId: string,
  requestedVersionId: unknown,
  scope: string[] | null,
  ctx: AssetRouteContext,
): Promise<any> {
  const asset = await ownedAsset(pool, schemaAssetId, scope, ctx, ['schema']);
  const versionId = typeof requestedVersionId === 'string' && requestedVersionId.trim()
    ? requestedVersionId.trim()
    : (asset.current_version ? `${asset.id}@${asset.current_version}` : null);
  if (!versionId) throw assetError(422, 'SCHEMA_VERSION_REQUIRED', 'schemaVersionId is required when the schema has no current version');
  const version = await visibleVersion(pool, { versionId, scope, principalId: principalIdOf(req), ctx });
  if (version.row.asset_id !== asset.id) throw assetError(422, 'SCHEMA_VERSION_MISMATCH', 'schemaVersionId does not belong to this schema');
  return version.row;
}

function warningFor(term: any): BindingWarning | null {
  if (!term) return null;
  if (term.status === 'DEPRECATED') {
    return { code: 'BOUND_TERM_DEPRECATED', message: 'the bound ontology term is deprecated; keep or explicitly rebind', replacedByTermVersionId: term.replaced_by_term_id };
  }
  return null;
}

/** `POST /api/v1/schemas/:id/field-bindings` */
export async function createFieldBinding(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const schemaAssetId = String(req.params.id);
  const body = bodyOf(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.schemaBindTerm, resourceType: 'schema_field_binding', resourceId: schemaAssetId };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  const version = await resolveSchemaVersion(pool, req, schemaAssetId, body.schemaVersionId, scope, ctx);
  assertConsumableVersion(version);
  const sourcePath = asString(body.sourcePath ?? body.fieldPath, 'SCHEMA_FIELD_PATH_REQUIRED', 'sourcePath', { max: 1000 });
  const fieldPaths = collectFieldPaths(version.schema ?? {});
  const field = fieldPaths.get(sourcePath);
  if (!field) throw assetError(422, 'SCHEMA_FIELD_PATH_INVALID', `sourcePath ${sourcePath} is not a field of schema ${version.id}`, { schemaVersionId: version.id });
  if (sourcePath === '$') throw assetError(422, 'SCHEMA_FIELD_PATH_INVALID', 'the schema root is not a bindable field');
  const termVersionId = asString(body.termVersionId, 'SCHEMA_TERM_VERSION_REQUIRED', 'termVersionId', { max: 500 });
  const term = await resolveTermVersion(pool, termVersionId);
  if (!term) throw assetError(422, 'SCHEMA_TERM_VERSION_NOT_FOUND', `ontology term version ${termVersionId} not found`);
  const ontologyAsset = (await pool.query('SELECT tenant_id FROM asset_definition WHERE id=$1', [term.ontology_id])).rows[0];
  if (!ontologyAsset) throw assetError(422, 'SCHEMA_TERM_ONTOLOGY_NOT_FOUND', 'the term ontology asset was not found');
  const tenantId = (await pool.query('SELECT tenant_id FROM asset_definition WHERE id=$1', [version.asset_id])).rows[0]?.tenant_id;
  if (ontologyAsset.tenant_id !== tenantId) {
    const visible = await ontologyVisibleTo(pool, { ontologyId: term.ontology_id, scope, principalId: principalIdOf(req) });
    if (!visible) throw assetError(403, 'SCHEMA_TERM_NOT_VISIBLE', 'cross-tenant term binding requires a valid ShareGrant');
  }
  const bindingStatus = typeof body.bindingStatus === 'string' && body.bindingStatus.trim() ? body.bindingStatus.trim() : 'approved';
  if (!['approved', 'proposed'].includes(bindingStatus)) throw assetError(422, 'SCHEMA_BINDING_STATUS_INVALID', 'bindingStatus must be approved or proposed');
  const inputDigest = digestContent({ schemaVersionId: version.id, sourcePath, termVersionId, bindingStatus });
  return withTransaction(pool, async (client) => {
    const existing = (await client.query(
      'SELECT * FROM schema_field_bindings WHERE schema_version_id=$1 AND source_path=$2',
      [version.id, sourcePath],
    )).rows[0];
    if (existing) {
      if (existing.term_version_id === termVersionId && existing.binding_status === bindingStatus) {
        return { ...fieldBindingView(existing, warningFor(term)), idempotentReplay: true };
      }
      const requestedRevision = Number(body.revision);
      if (!Number.isInteger(requestedRevision) || requestedRevision < 1) {
        throw assetError(409, 'SCHEMA_BINDING_REVISION_REQUIRED', 'changing an existing binding requires the current binding revision', { currentRevision: Number(existing.revision) });
      }
      if (requestedRevision !== Number(existing.revision)) throw assetError(409, 'SCHEMA_BINDING_REVISION_CONFLICT', 'the binding changed; reload before rebinding', { currentRevision: Number(existing.revision), requestedRevision });
      const updated = (await client.query(
        `UPDATE schema_field_bindings
            SET term_version_id=$3, term_stable_uri=$4, binding_status=$5, binding_digest=$6, revision=revision+1, updated_at=now()
          WHERE id=$1 AND revision=$2 RETURNING *`,
        [existing.id, requestedRevision, termVersionId, term.stable_uri, bindingStatus, inputDigest],
      )).rows[0];
      if (!updated) throw assetError(409, 'SCHEMA_BINDING_REVISION_CONFLICT', 'the binding changed; reload before rebinding');
      await auditSuccess(client, req, {
        tenantId: tenantId ?? 'default', action: ASSET_ACTIONS.schemaBindTerm, resourceType: 'schema_field_binding', resourceId: updated.id,
        reasonCode: 'SCHEMA_FIELD_REBOUND',
        payload: { schemaVersionId: version.id, sourcePath, previousTermVersionId: existing.term_version_id, termVersionId, inputDigest },
      });
      return fieldBindingView(updated, warningFor(term));
    }
    const inserted = (await client.query(
      `INSERT INTO schema_field_bindings
         (id, tenant_id, schema_version_id, source_path, term_version_id, term_stable_uri, binding_status, binding_digest, revision, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,1,$9) RETURNING *`,
      [newId('sfb_'), tenantId ?? 'default', version.id, sourcePath, termVersionId, term.stable_uri, bindingStatus, inputDigest, req?.auth?.userId ?? 'dev'],
    )).rows[0];
    await auditSuccess(client, req, {
      tenantId: tenantId ?? 'default', action: ASSET_ACTIONS.schemaBindTerm, resourceType: 'schema_field_binding', resourceId: inserted.id,
      reasonCode: 'SCHEMA_FIELD_BOUND',
      payload: { schemaVersionId: version.id, sourcePath, termVersionId, bindingStatus, inputDigest },
    });
    return fieldBindingView(inserted, warningFor(term));
  });
}

/** `GET /api/v1/schemas/:id/field-bindings` */
export async function listFieldBindings(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const schemaAssetId = String(req.params.id);
  const query = queryOf(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.assetRead, resourceType: 'schema_field_binding', resourceId: schemaAssetId };
  const scope = assetTenantScope(req, query.tenantId, ctx);
  const version = await resolveSchemaVersion(pool, req, schemaAssetId, query.schemaVersionId, scope, ctx);
  const rows = (await pool.query('SELECT * FROM schema_field_bindings WHERE schema_version_id=$1 ORDER BY source_path', [version.id])).rows;
  const items = [];
  for (const row of rows) {
    const term = await resolveTermVersion(pool, row.term_version_id);
    items.push(fieldBindingView(row, warningFor(term)));
  }
  return {
    schemaId: schemaAssetId,
    schemaVersionId: version.id,
    items,
    total: items.length,
    warnings: items.filter((item) => item.warning).map((item) => ({ bindingId: item.bindingId, ...(item.warning as BindingWarning) })),
  };
}
