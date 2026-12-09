/**
 * EAAGP-001 S6 Variant 创建、编辑与 revision 管理。
 *
 * 约束（adr-contract-drafts.md D-AST-04 决策 1/2/4）：
 *   - Variant 与 parent 必须同 AssetDefinition；kind 仅允许 skill / prompt；
 *   - overlay 白名单在创建时固定，编辑只能保持或缩小；
 *   - 编辑使用 revision 乐观锁，冲突 409 并返回当前 revision；
 *   - 共享 parent 不授予修改原资产：Variant 只写自己的 overlay，不触碰 parent 版本。
 */
import type { Pool } from 'pg';
import {
  ASSET_ACTIONS, AssetRouteContext, assetDenialError, assetError, assetTenantScope, canonicalizeKind, requireHumanActor,
} from '../assets/identity.js';
import {
  auditSuccess, bodyOf, iso, parseLimit, queryOf, withTransaction,
} from '../slices/shared.js';
import { asObject } from '../slices/shared.js';
import {
  assertOverlayAllowed, canonicalOverlay, diffOverlay, disallowedOverlayFields, normalizeAllowedFields, overlayDigest,
} from './canonical-overlay.js';

/** 一期只允许 skill / prompt。Tool 派生标为二期，不扩大此枚举。 */
export const VARIANT_KINDS = Object.freeze(['skill', 'prompt'] as const);

export function variantView(row: any, extras: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    variantId: row.id,
    assetId: row.asset_id,
    parentVersionId: row.parent_version_id,
    parentDigest: row.parent_digest ?? null,
    kind: row.kind ?? null,
    revision: Number(row.revision ?? 1),
    overlay: row.overlay ?? {},
    mergeRules: row.merge_rules ?? {},
    baseOverlay: row.base_overlay ?? {},
    allowedFields: Array.isArray(row.allowed_fields) ? row.allowed_fields : [],
    materializerVersion: row.materializer_version ?? 'materializer-v1',
    status: row.status,
    conflictStatus: row.conflict_status ?? 'NONE',
    owner: row.owner ?? null,
    updatedBy: row.updated_by ?? null,
    updatedAt: iso(row.updated_at),
    createdAt: iso(row.created_at),
    ...extras,
  };
}

export async function loadOwnedVariant(
  pool: Pool,
  variantId: string,
  scope: string[] | null,
  ctx: AssetRouteContext,
): Promise<{ variant: any; asset: any }> {
  const row = (await pool.query(
    `SELECT v.*, ad.tenant_id, ad.kind AS asset_kind, COALESCE(ad.canonical_kind, lower(ad.kind)) AS canonical_kind, ad.current_version
       FROM variant v JOIN asset_definition ad ON ad.id=v.asset_id WHERE v.id=$1`,
    [variantId],
  )).rows[0];
  if (!row) throw assetDenialError(404, 'VARIANT_NOT_FOUND', 'variant not found', ctx, scope?.[0] ?? 'unknown');
  if (scope !== null && !scope.includes(row.tenant_id)) throw assetDenialError(404, 'VARIANT_NOT_FOUND', 'variant not found', ctx, row.tenant_id);
  return { variant: row, asset: { id: row.asset_id, tenant_id: row.tenant_id, kind: row.asset_kind, canonical_kind: row.canonical_kind, current_version: row.current_version } };
}

/** `POST /api/v1/variants`（由 v1.ts 的既有入口调用，错误码保持 S2 兼容）。 */
export async function createVariant(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = bodyOf(req);
  const variantId = typeof body.id === 'string' && body.id.trim() ? body.id.trim() : null;
  const assetId = typeof body.assetId === 'string' && body.assetId.trim() ? body.assetId.trim() : null;
  const parentVersionId = typeof body.parentVersionId === 'string' && body.parentVersionId.trim() ? body.parentVersionId.trim() : null;
  if (!variantId || !assetId || !parentVersionId) throw assetError(400, 'VARIANT_FIELDS_REQUIRED', 'id/assetId/parentVersionId are required');
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.variantCreate, resourceType: 'variant', resourceId: variantId };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  requireHumanActor(req, ctx);
  const asset = (await pool.query('SELECT * FROM asset_definition WHERE id=$1', [assetId])).rows[0];
  if (!asset) throw assetDenialError(404, 'ASSET_NOT_FOUND', 'asset not found', ctx, scope?.[0] ?? 'unknown');
  if (scope !== null && !scope.includes(asset.tenant_id)) throw assetDenialError(404, 'ASSET_NOT_FOUND', 'asset not found', ctx, asset.tenant_id);
  const kind = canonicalizeKind(asset.canonical_kind ?? asset.kind);
  if (!(VARIANT_KINDS as readonly string[]).includes(kind)) throw assetError(422, 'VARIANT_KIND_NOT_ALLOWED', `variants are allowed only for ${VARIANT_KINDS.join('/')}`, { kind });
  const parent = (await pool.query('SELECT * FROM asset_version WHERE id=$1', [parentVersionId])).rows[0];
  if (!parent) throw assetError(422, 'ASSET_VERSION_NOT_FOUND', `parent version ${parentVersionId} not found`);
  if (parent.asset_id !== assetId) throw assetError(422, 'ASSET_VERSION_MISMATCH', `parent version ${parentVersionId} does not belong to ${assetId}`);
  if (parent.status === 'DEPRECATED') throw assetError(409, 'ASSET_VERSION_DEPRECATED', `parent version ${parentVersionId} is deprecated${parent.replaced_by_version_id ? `; use ${parent.replaced_by_version_id}` : ''}`);
  const allowedFields = normalizeAllowedFields(body.allowedFields);
  const overlay = canonicalOverlay(body.overlay ?? {});
  assertOverlayAllowed(overlay, allowedFields);
  const baseOverlay = canonicalOverlay(body.baseOverlay ?? {});
  assertOverlayAllowed(baseOverlay, allowedFields);
  const mergeRules = asObject(body.mergeRules ?? {}, 'VARIANT_MERGE_RULES_INVALID', 'mergeRules');
  const materializerVersion = typeof body.materializerVersion === 'string' && body.materializerVersion.trim() ? body.materializerVersion.trim() : 'materializer-v1';
  const actor = req?.auth?.userId ?? 'dev';
  return withTransaction(pool, async (client) => {
    const existing = (await client.query('SELECT id FROM variant WHERE id=$1', [variantId])).rows[0];
    if (existing) throw assetError(409, 'VARIANT_ALREADY_EXISTS', `variant ${variantId} already exists`);
    const inserted = (await client.query(
      `INSERT INTO variant
         (id, asset_id, parent_version_id, parent_digest, kind, overlay, merge_rules, base_overlay, allowed_fields,
          materializer_version, applicable_scope, owner, status, revision, conflict_status, updated_by)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9::jsonb,$10,$11::jsonb,$12,'draft',1,'NONE',$12)
       RETURNING *`,
      [variantId, assetId, parentVersionId, parent.content_digest ?? null, kind, JSON.stringify(overlay), JSON.stringify(mergeRules),
        JSON.stringify(baseOverlay), JSON.stringify(allowedFields), materializerVersion, JSON.stringify(body.applicableScope ?? {}), actor],
    )).rows[0];
    await client.query(
      `INSERT INTO variant_revisions (id, variant_id, revision, parent_version_id, parent_digest, overlay, merge_rules, base_overlay, note, created_by)
       VALUES ($1,$2,1,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,'initial',$8)`,
      [`vrev_${variantId}_1`, variantId, parentVersionId, parent.content_digest ?? null, JSON.stringify(overlay), JSON.stringify(mergeRules), JSON.stringify(baseOverlay), actor],
    );
    await auditSuccess(client, req, {
      tenantId: asset.tenant_id,
      action: ASSET_ACTIONS.variantCreate,
      resourceType: 'variant',
      resourceId: variantId,
      reasonCode: 'VARIANT_CREATED',
      payload: { variantId, assetId, parentVersionId, parentDigest: parent.content_digest, kind, allowedFields, overlayDigest: overlayDigest(overlay) },
    });
    return { ...inserted, ...variantView(inserted) };
  });
}

/** `GET /api/v1/variants/:id` */
export async function getVariantDetail(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.assetRead, resourceType: 'variant', resourceId: String(req.params.id) };
  const scope = assetTenantScope(req, queryOf(req).tenantId, ctx);
  const { variant } = await loadOwnedVariant(pool, String(req.params.id), scope, ctx);
  const revisions = (await pool.query('SELECT * FROM variant_revisions WHERE variant_id=$1 ORDER BY revision', [variant.id])).rows;
  const conflicts = (await pool.query('SELECT * FROM variant_conflicts WHERE variant_id=$1 ORDER BY created_at DESC', [variant.id])).rows;
  const materializations = (await pool.query('SELECT * FROM variant_materializations WHERE variant_id=$1 ORDER BY created_at DESC LIMIT $2', [variant.id, parseLimit(queryOf(req).limit, 20, 100)])).rows;
  return {
    ...variantView(variant),
    revisions: revisions.map((row) => ({
      revision: Number(row.revision),
      parentVersionId: row.parent_version_id,
      parentDigest: row.parent_digest,
      overlay: row.overlay,
      mergeRules: row.merge_rules,
      baseOverlay: row.base_overlay,
      createdBy: row.created_by,
      createdAt: iso(row.created_at),
    })),
    conflicts: conflicts.map((row) => ({
      conflictId: row.id,
      revision: Number(row.revision),
      path: row.path,
      status: row.status,
      resolution: row.resolution ?? null,
      baseValue: row.base_value,
      oursValue: row.ours_value,
      theirsValue: row.theirs_value,
      resolvedValue: row.resolved_value,
      createdAt: iso(row.created_at),
    })),
    materializations: materializations.map((row) => ({
      materializationId: row.id,
      variantRevision: Number(row.variant_revision),
      materializationKey: row.materialization_key,
      materializerVersion: row.materializer_version,
      outputVersionId: row.output_version_id,
      outputContentDigest: row.output_content_digest,
      createdAt: iso(row.created_at),
    })),
  };
}

/** `PUT /api/v1/variants/:id`：overlay／mergeRules 编辑（revision 乐观锁）。 */
export async function editVariant(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = bodyOf(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.variantUpdate, resourceType: 'variant', resourceId: String(req.params.id) };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  requireHumanActor(req, ctx);
  const { variant, asset } = await loadOwnedVariant(pool, String(req.params.id), scope, ctx);
  if (!Number.isInteger(body.revision) || body.revision < 1) throw assetError(400, 'VARIANT_REVISION_REQUIRED', 'revision is required');
  const allowedFields = normalizeAllowedFields(variant.allowed_fields);
  const nextAllowed = body.allowedFields === undefined ? allowedFields : normalizeAllowedFields(body.allowedFields);
  const expanded = nextAllowed.filter((field) => !allowedFields.includes(field));
  if (expanded.length) throw assetError(422, 'VARIANT_ALLOWED_FIELDS_EXPAND_FORBIDDEN', `allowedFields cannot be expanded: ${expanded.join(',')}`, { allowedFields });
  const overlay = body.overlay === undefined ? canonicalOverlay(variant.overlay) : canonicalOverlay(body.overlay);
  assertOverlayAllowed(overlay, nextAllowed);
  const mergeRules = body.mergeRules === undefined ? asObject(variant.merge_rules ?? {}, 'VARIANT_MERGE_RULES_INVALID', 'mergeRules') : asObject(body.mergeRules, 'VARIANT_MERGE_RULES_INVALID', 'mergeRules');
  const actor = req?.auth?.userId ?? 'dev';
  return withTransaction(pool, async (client) => {
    const current = (await client.query('SELECT * FROM variant WHERE id=$1 FOR UPDATE', [variant.id])).rows[0];
    if (Number(current.revision) !== Number(body.revision)) {
      throw assetError(409, 'VARIANT_REVISION_CONFLICT', 'the variant was modified by another writer', { currentRevision: Number(current.revision), requestedRevision: body.revision });
    }
    const nextRevision = Number(current.revision) + 1;
    const updated = (await client.query(
      `UPDATE variant SET overlay=$2::jsonb, merge_rules=$3::jsonb, allowed_fields=$4::jsonb, revision=$5, updated_at=now(), updated_by=$6
        WHERE id=$1 AND revision=$7 RETURNING *`,
      [variant.id, JSON.stringify(overlay), JSON.stringify(mergeRules), JSON.stringify(nextAllowed), nextRevision, actor, body.revision],
    )).rows[0];
    if (!updated) throw assetError(409, 'VARIANT_REVISION_CONFLICT', 'the variant was modified by another writer');
    await client.query(
      `INSERT INTO variant_revisions (id, variant_id, revision, parent_version_id, parent_digest, overlay, merge_rules, base_overlay, note, created_by)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9,$10)
       ON CONFLICT (variant_id, revision) DO NOTHING`,
      [`vrev_${variant.id}_${nextRevision}`, variant.id, nextRevision, current.parent_version_id, current.parent_digest,
        JSON.stringify(overlay), JSON.stringify(mergeRules), JSON.stringify(current.base_overlay ?? {}), typeof body.note === 'string' ? body.note.slice(0, 500) : null, actor],
    );
    await auditSuccess(client, req, {
      tenantId: asset.tenant_id,
      action: ASSET_ACTIONS.variantUpdate,
      resourceType: 'variant',
      resourceId: variant.id,
      reasonCode: 'VARIANT_UPDATED',
      payload: { variantId: variant.id, previousRevision: Number(current.revision), revision: nextRevision, overlayDigest: overlayDigest(overlay) },
    });
    return variantView(updated);
  });
}

/** `GET /api/v1/variants/:id/diff`：baseOverlay → 当前 overlay 的结构化差异。 */
export async function getVariantDiff(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.variantReadDiff, resourceType: 'variant', resourceId: String(req.params.id) };
  const scope = assetTenantScope(req, queryOf(req).tenantId, ctx);
  const { variant } = await loadOwnedVariant(pool, String(req.params.id), scope, ctx);
  const base = canonicalOverlay(variant.base_overlay ?? {});
  const current = canonicalOverlay(variant.overlay ?? {});
  return {
    variantId: variant.id,
    revision: Number(variant.revision),
    parentVersionId: variant.parent_version_id,
    parentDigest: variant.parent_digest,
    allowedFields: variant.allowed_fields ?? [],
    changes: diffOverlay(base, current),
    baseDigest: overlayDigest(base),
    currentDigest: overlayDigest(current),
    disallowedFields: disallowedOverlayFields(current, Array.isArray(variant.allowed_fields) ? variant.allowed_fields : []),
  };
}
