/**
 * EAAGP-001 S6 确定性物化（materialization）。
 *
 * 物化键（adr-contract-drafts.md D-AST-04 决策 5）：
 *   SHA-256( tenantId, parentDigest, variantRevision, canonicalOverlay, mergeRules, materializerVersion )
 * 同输入并发/重复物化只产生一个 outputVersion；materializerVersion 变化会产生不同 key 与新版本。
 *
 * 本模块不 import asset-production，冻结函数由调用方注入（避免循环依赖），
 * 但仍复用同一条 freeze 链路（秘密扫描、精确依赖、跨租户拒绝、digest）。
 */
import type { Pool } from 'pg';
import { digestContent } from '../compiler.js';
import { skillContentPayloadFromSchema, stageVerifiedSkillBundle } from '../skill-studio.js';
import {
  ASSET_ACTIONS, AssetRouteContext, assetError, assetTenantScope, requireHumanActor,
} from '../assets/identity.js';
import { bodyOf, iso, newId, withTransaction } from '../slices/shared.js';
import {
  assertOverlayAllowed, canonicalizeJson, canonicalOverlay, deepMerge, isPlainObject, JsonObject, normalizeAllowedFields, overlayDigest,
} from './canonical-overlay.js';
import { loadOwnedVariant } from './variant-service.js';

export const MATERIALIZER_VERSION = 'materializer-v1';

export interface MaterializeDependencies {
  freezeVersion: (db: any, input: any) => Promise<any>;
}

export function materializationKeyFor(input: {
  tenantId: string;
  parentDigest: string;
  variantRevision: number;
  canonicalOverlay: JsonObject;
  mergeRules: JsonObject;
  materializerVersion: string;
}): string {
  return digestContent({
    tenantId: input.tenantId,
    parentDigest: input.parentDigest,
    variantRevision: input.variantRevision,
    canonicalOverlay: canonicalizeJson(input.canonicalOverlay),
    mergeRules: canonicalizeJson(input.mergeRules),
    materializerVersion: input.materializerVersion,
  });
}

function materializationResult(row: any, reused: boolean): Record<string, unknown> {
  return {
    materializationId: row.id,
    materializationKey: row.materialization_key,
    outputVersionId: row.output_version_id,
    outputContentDigest: row.output_content_digest,
    reusedExistingResult: reused,
    materializerVersion: row.materializer_version,
    variantRevision: Number(row.variant_revision),
    parentVersionId: row.parent_version_id,
    parentDigest: row.parent_digest,
    canonicalOverlayDigest: row.canonical_overlay_digest,
    createdAt: iso(row.created_at),
    materializationReport: {
      parentVersionId: row.parent_version_id,
      parentDigest: row.parent_digest,
      materializerVersion: row.materializer_version,
      materializationKey: row.materialization_key,
      deterministic: true,
    },
  };
}

/**
 * `POST /api/v1/variants/:id/materialize`
 * body：`{version?, materializerVersion?, mergeRules?, revision?}`
 */
export async function materializeVariant(pool: Pool, req: any, deps: MaterializeDependencies): Promise<Record<string, unknown>> {
  const body = bodyOf(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.variantMaterialize, resourceType: 'variant', resourceId: String(req.params.id) };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  requireHumanActor(req, ctx);
  const { variant, asset } = await loadOwnedVariant(pool, String(req.params.id), scope, ctx);
  const parent = (await pool.query('SELECT * FROM asset_version WHERE id=$1', [variant.parent_version_id])).rows[0];
  if (!parent) throw assetError(422, 'ASSET_VERSION_NOT_FOUND', `parent version ${variant.parent_version_id} not found`);
  if (parent.status === 'DEPRECATED') {
    throw assetError(409, 'ASSET_VERSION_DEPRECATED', `parent version ${parent.id} is deprecated${parent.replaced_by_version_id ? `; use ${parent.replaced_by_version_id}` : ''}`);
  }
  const allowedFields = normalizeAllowedFields(variant.allowed_fields);
  const overlay = canonicalOverlay(variant.overlay ?? {});
  assertOverlayAllowed(overlay, allowedFields);
  const mergeRules = isPlainObject(body.mergeRules) ? (canonicalizeJson(body.mergeRules) as JsonObject) : (canonicalizeJson(variant.merge_rules ?? {}) as JsonObject);
  const materializerVersion = typeof body.materializerVersion === 'string' && body.materializerVersion.trim()
    ? body.materializerVersion.trim()
    : (variant.materializer_version ?? MATERIALIZER_VERSION);
  const parentDigest = String(parent.content_digest ?? '');
  if (!parentDigest) throw assetError(422, 'VARIANT_PARENT_DIGEST_MISSING', 'parent version has no content digest; freeze it first');
  const variantRevision = body.revision === undefined ? Number(variant.revision) : Number(body.revision);
  if (!Number.isInteger(variantRevision) || variantRevision !== Number(variant.revision)) {
    throw assetError(409, 'VARIANT_REVISION_CONFLICT', 'materialization must use the current variant revision', { currentRevision: Number(variant.revision), requestedRevision: variantRevision });
  }
  const key = materializationKeyFor({
    tenantId: asset.tenant_id,
    parentDigest,
    variantRevision,
    canonicalOverlay: overlay,
    mergeRules,
    materializerVersion,
  });
  const existing = (await pool.query('SELECT * FROM variant_materializations WHERE materialization_key=$1', [key])).rows[0];
  if (existing?.output_version_id) return materializationResult(existing, true);

  const parentSchema = isPlainObject(parent.schema) ? parent.schema : {};
  const mergedSchema = deepMerge(parentSchema, overlay);
  const actor = req?.auth?.userId ?? 'dev';
  const requestedVersion = typeof body.version === 'string' ? body.version.trim() : '';
  if (!requestedVersion || /^(latest|stable)$/i.test(requestedVersion)) throw assetError(400, 'IMMUTABLE_VERSION_REQUIRED', 'an explicit immutable version is required');
  if (!/^\d+\.\d+\.\d+$/.test(requestedVersion)) throw assetError(400, 'VERSION_NOT_SEMVER', 'new versions must match ^\\d+\\.\\d+\\.\\d+$');
  const versionLabel = requestedVersion;

  const verifiedSkillBundle = asset.kind === 'skill'
    ? stageVerifiedSkillBundle(skillContentPayloadFromSchema(mergedSchema))
    : undefined;
  let lastError: any = null;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 30));
    const existingNow = (await pool.query('SELECT * FROM variant_materializations WHERE materialization_key=$1', [key])).rows[0];
    if (existingNow?.output_version_id) return materializationResult(existingNow, true);
    try {
      return await withTransaction(pool, async (client) => {
        const inserted = (await client.query(
          `INSERT INTO variant_materializations
             (id, tenant_id, variant_id, variant_revision, parent_version_id, parent_digest, materialization_key,
              materializer_version, canonical_overlay_digest, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
           ON CONFLICT (materialization_key) DO NOTHING
           RETURNING *`,
          [newId('mat_'), asset.tenant_id, variant.id, variantRevision, parent.id, parentDigest, key,
            materializerVersion, overlayDigest(overlay), actor],
        )).rows[0];
        if (!inserted) {
          const winner = (await client.query('SELECT * FROM variant_materializations WHERE materialization_key=$1', [key])).rows[0];
          if (winner?.output_version_id) return materializationResult(winner, true);
          throw assetError(409, 'VARIANT_MATERIALIZATION_IN_PROGRESS', 'another materialization of the same input is in progress; retry');
        }
        const frozen = await deps.freezeVersion(client, {
          assetId: variant.asset_id,
          version: versionLabel,
          content: {
            schema: mergedSchema,
            deps: Array.isArray(parent.deps) ? parent.deps : [],
            acl: isPlainObject(parent.acl) ? parent.acl : {},
            source: {
              ...(isPlainObject(parent.source) ? parent.source : {}),
              materializedFrom: variant.id,
              parentVersionId: parent.id,
              parentDigest,
              variantRevision,
              materializerVersion,
              materializationKey: key,
            },
          },
          createdBy: actor,
          variantId: variant.id,
          variantRevision,
          verifiedSkillBundle,
        });
        const updated = (await client.query(
          `UPDATE variant_materializations
              SET output_version_id=$2, output_content_digest=$3
            WHERE id=$1 RETURNING *`,
          [inserted.id, frozen.id, frozen.content_digest],
        )).rows[0];
        return materializationResult(updated, false);
      });
    } catch (error: any) {
      lastError = error;
      if (error?.code === '23505') continue;
      throw error;
    }
  }
  throw lastError ?? assetError(409, 'VARIANT_MATERIALIZATION_CONFLICT', 'materialization could not be completed');
}
