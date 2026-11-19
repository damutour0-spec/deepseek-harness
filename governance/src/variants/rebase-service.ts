/**
 * EAAGP-001 S6 Variant 三方 rebase 与冲突解决。
 *
 * 语义（adr-contract-drafts.md D-AST-04 决策 4）：
 *   - base = 原 parent 基线 overlay，ours = Variant 当前 overlay，theirs = 新的 parent overlay；
 *   - 同一 path 三方不同 → 结构化冲突，409 返回 path/base/ours/theirs，不静默择一；
 *   - 调用方可提交 resolutions（OURS／THEIRS／CUSTOM）一次性解决；解决后 revision+1；
 *   - parent 变更只能通过本接口显式发生，不允许物化或普通编辑改 parent。
 */
import type { Pool } from 'pg';
import {
  ASSET_ACTIONS, AssetRouteContext, assetError, assetTenantScope, requireHumanActor,
} from '../assets/identity.js';
import {
  auditSuccess, bodyOf, iso, newId, withTransaction,
} from '../slices/shared.js';
import { canonicalOverlay, diffOverlay, isPlainObject, JsonObject, normalizeAllowedFields, overlayDigest } from './canonical-overlay.js';
import { loadOwnedVariant, variantView } from './variant-service.js';

interface Conflict {
  path: string;
  baseValue: unknown;
  oursValue: unknown;
  theirsValue: unknown;
  resolution: 'OURS' | 'THEIRS' | 'CUSTOM' | null;
  resolvedValue: unknown;
}

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function mergeThreeWay(base: JsonObject, ours: JsonObject, theirs: JsonObject): { merged: JsonObject; conflicts: Conflict[] } {
  const merged: JsonObject = {};
  const conflicts: Conflict[] = [];
  const walk = (baseNode: JsonObject, oursNode: JsonObject, theirsNode: JsonObject, prefix: string): void => {
    const keys = new Set([...Object.keys(oursNode), ...Object.keys(theirsNode), ...Object.keys(baseNode)]);
    for (const key of [...keys].sort()) {
      const path = prefix ? `${prefix}.${key}` : key;
      const b = baseNode[key];
      const o = oursNode[key];
      const t = theirsNode[key];
      const hasOurs = key in oursNode;
      const hasTheirs = key in theirsNode;
      if (!hasOurs && !hasTheirs) continue;
      if (isPlainObject(o) && isPlainObject(t) && (b === undefined || isPlainObject(b))) {
        const child = mergeThreeWay(isPlainObject(b) ? b : {}, o, t);
        for (const conflict of child.conflicts) conflicts.push({ ...conflict, path: `${path}.${conflict.path}` });
        if (Object.keys(child.merged).length || hasOurs || hasTheirs) merged[key] = child.merged;
        continue;
      }
      if (same(o, t)) { merged[key] = o; continue; }
      if (same(b, o)) { if (hasTheirs) merged[key] = t; continue; }
      if (same(b, t)) { if (hasOurs) merged[key] = o; continue; }
      conflicts.push({ path, baseValue: b ?? null, oursValue: o ?? null, theirsValue: t ?? null, resolution: null, resolvedValue: null });
      if (hasOurs) merged[key] = o;
    }
  };
  walk(base, ours, theirs, '');
  return { merged, conflicts };
}

function setAtPath(target: JsonObject, path: string, value: unknown): void {
  const segments = path.split('.').filter(Boolean);
  let cursor: JsonObject = target;
  for (let index = 0; index < segments.length - 1; index += 1) {
    const key = segments[index];
    if (!isPlainObject(cursor[key])) cursor[key] = {};
    cursor = cursor[key] as JsonObject;
  }
  if (segments.length) cursor[segments[segments.length - 1]] = value;
}

/** `POST /api/v1/variants/:id/rebase` */
export async function rebaseVariant(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = bodyOf(req);
  const variantId = String(req.params.id);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.variantRebase, resourceType: 'variant', resourceId: variantId };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  requireHumanActor(req, ctx);
  const { variant, asset } = await loadOwnedVariant(pool, variantId, scope, ctx);
  if (body.variantRevision !== undefined && Number(body.variantRevision) !== Number(variant.revision)) {
    throw assetError(409, 'VARIANT_REVISION_CONFLICT', 'the variant was modified; reload before rebasing', { currentRevision: Number(variant.revision), requestedRevision: Number(body.variantRevision) });
  }
  const allowedFields = normalizeAllowedFields(variant.allowed_fields);
  const base = canonicalOverlay(variant.base_overlay ?? {});
  const ours = canonicalOverlay(variant.overlay ?? {});
  const theirs = canonicalOverlay(body.theirsOverlay ?? body.overlay ?? {});
  const nextParentVersionId = typeof body.parentVersionId === 'string' && body.parentVersionId.trim() ? body.parentVersionId.trim() : variant.parent_version_id;
  const parent = (await pool.query('SELECT * FROM asset_version WHERE id=$1', [nextParentVersionId])).rows[0];
  if (!parent) throw assetError(422, 'ASSET_VERSION_NOT_FOUND', `parent version ${nextParentVersionId} not found`);
  if (parent.asset_id !== variant.asset_id) throw assetError(422, 'ASSET_VERSION_MISMATCH', 'parent version must belong to the same asset');
  if (parent.status === 'DEPRECATED') throw assetError(409, 'ASSET_VERSION_DEPRECATED', `parent version ${nextParentVersionId} is deprecated`);
  const mergeRules = isPlainObject(body.mergeRules) ? body.mergeRules : (variant.merge_rules ?? {});
  const { merged, conflicts } = mergeThreeWay(base, ours, theirs);
  const resolutions = Array.isArray(body.resolutions) ? body.resolutions : [];
  for (const conflict of conflicts) {
    const resolution = resolutions.find((item: any) => item && item.path === conflict.path);
    if (!resolution) continue;
    const kind = String(resolution.resolution ?? '').toUpperCase();
    if (!['OURS', 'THEIRS', 'CUSTOM'].includes(kind)) throw assetError(422, 'VARIANT_CONFLICT_RESOLUTION_INVALID', `resolution for ${conflict.path} must be OURS/THEIRS/CUSTOM`);
    if (kind === 'OURS') { conflict.resolution = 'OURS'; conflict.resolvedValue = conflict.oursValue; }
    else if (kind === 'THEIRS') { conflict.resolution = 'THEIRS'; conflict.resolvedValue = conflict.theirsValue; }
    else {
      if (!('value' in resolution)) throw assetError(422, 'VARIANT_CONFLICT_VALUE_REQUIRED', `CUSTOM resolution for ${conflict.path} requires value`);
      conflict.resolution = 'CUSTOM'; conflict.resolvedValue = resolution.value;
    }
    setAtPath(merged, conflict.path, conflict.resolvedValue);
  }
  const unresolved = conflicts.filter((conflict) => !conflict.resolution);
  const actor = req?.auth?.userId ?? 'dev';
  if (unresolved.length) {
    const currentRevision = Number(variant.revision) + 1;
    await withTransaction(pool, async (client) => {
      for (const conflict of conflicts) {
        await client.query(
          `INSERT INTO variant_conflicts (id, variant_id, revision, path, base_value, ours_value, theirs_value, resolution, resolved_value, status, resolved_by, resolved_at)
           VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8,$9::jsonb,$10,$11,$12)
           ON CONFLICT (variant_id, revision, path) DO NOTHING`,
          [newId('vcf_'), variant.id, currentRevision, conflict.path, JSON.stringify(conflict.baseValue), JSON.stringify(conflict.oursValue),
            JSON.stringify(conflict.theirsValue), conflict.resolution, conflict.resolution ? JSON.stringify(conflict.resolvedValue) : null,
            conflict.resolution ? 'RESOLVED' : 'OPEN', conflict.resolution ? actor : null, conflict.resolution ? new Date().toISOString() : null],
        );
      }
      await client.query("UPDATE variant SET conflict_status='OPEN', updated_at=now(), updated_by=$2 WHERE id=$1", [variant.id, actor]);
    });
    throw assetError(409, 'VARIANT_REBASE_CONFLICT', 'rebase produced unresolved conflicts', {
      variantId: variant.id,
      currentRevision: Number(variant.revision),
      conflicts: conflicts.map((conflict) => ({ path: conflict.path, baseValue: conflict.baseValue, oursValue: conflict.oursValue, theirsValue: conflict.theirsValue, resolution: conflict.resolution })),
    });
  }
  return withTransaction(pool, async (client) => {
    const current = (await client.query('SELECT * FROM variant WHERE id=$1 FOR UPDATE', [variant.id])).rows[0];
    if (Number(current.revision) !== Number(variant.revision)) throw assetError(409, 'VARIANT_REVISION_CONFLICT', 'the variant was modified; reload before rebasing');
    const nextRevision = Number(current.revision) + 1;
    const updated = (await client.query(
      `UPDATE variant
          SET overlay=$2::jsonb, base_overlay=$3::jsonb, merge_rules=$4::jsonb, parent_version_id=$5, parent_digest=$6,
              revision=$7, conflict_status=$8, updated_at=now(), updated_by=$9
        WHERE id=$1 AND revision=$10 RETURNING *`,
      [variant.id, JSON.stringify(merged), JSON.stringify(theirs), JSON.stringify(mergeRules), parent.id, parent.content_digest ?? null,
        nextRevision, conflicts.length ? 'RESOLVED' : 'NONE', actor, variant.revision],
    )).rows[0];
    if (!updated) throw assetError(409, 'VARIANT_REVISION_CONFLICT', 'the variant was modified; reload before rebasing');
    for (const conflict of conflicts) {
      await client.query(
        `INSERT INTO variant_conflicts (id, variant_id, revision, path, base_value, ours_value, theirs_value, resolution, resolved_value, status, resolved_by, resolved_at)
         VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8,$9::jsonb,'RESOLVED',$10,now())
         ON CONFLICT (variant_id, revision, path) DO NOTHING`,
        [newId('vcf_'), variant.id, nextRevision, conflict.path, JSON.stringify(conflict.baseValue), JSON.stringify(conflict.oursValue),
          JSON.stringify(conflict.theirsValue), conflict.resolution, JSON.stringify(conflict.resolvedValue), actor],
      );
    }
    await client.query(
      `INSERT INTO variant_revisions (id, variant_id, revision, parent_version_id, parent_digest, overlay, merge_rules, base_overlay, note, created_by)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9,$10)
       ON CONFLICT (variant_id, revision) DO NOTHING`,
      [`vrev_${variant.id}_${nextRevision}`, variant.id, nextRevision, parent.id, parent.content_digest ?? null,
        JSON.stringify(merged), JSON.stringify(mergeRules), JSON.stringify(theirs), typeof body.note === 'string' ? body.note.slice(0, 500) : null, actor],
    );
    await auditSuccess(client, req, {
      tenantId: asset.tenant_id,
      action: ASSET_ACTIONS.variantRebase,
      resourceType: 'variant',
      resourceId: variant.id,
      reasonCode: 'VARIANT_REBASED',
      payload: {
        variantId: variant.id, previousRevision: Number(current.revision), revision: nextRevision,
        previousParentVersionId: current.parent_version_id, parentVersionId: parent.id,
        conflictCount: conflicts.length, resolvedConflicts: conflicts.map((conflict) => conflict.path),
        overlayDigest: overlayDigest(merged), diff: diffOverlay(base, merged),
      },
    });
    return {
      ...variantView(updated),
      resolvedConflicts: conflicts.map((conflict) => ({ path: conflict.path, resolution: conflict.resolution, resolvedValue: conflict.resolvedValue })),
      conflicts: [],
      rebasedAt: new Date().toISOString(),
      baseDigest: overlayDigest(theirs),
    };
  });
}

export function conflictView(row: any): Record<string, unknown> {
  return {
    conflictId: row.id,
    variantId: row.variant_id,
    revision: Number(row.revision),
    path: row.path,
    baseValue: row.base_value,
    oursValue: row.ours_value,
    theirsValue: row.theirs_value,
    resolution: row.resolution ?? null,
    resolvedValue: row.resolved_value,
    status: row.status,
    createdAt: iso(row.created_at),
    resolvedBy: row.resolved_by ?? null,
    resolvedAt: iso(row.resolved_at),
  };
}
