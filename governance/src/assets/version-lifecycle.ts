/**
 * EAAGP-001 S2 版本生命周期（Version lifecycle）：deprecate + 引用保护。
 *
 * 设计依据：`.tasks/review/EAAGP-001/implementation-slices.md` §5 S2（deprecated／replacedBy、
 * 「版本可废弃但历史引用可复现」「新组包拒绝历史包可复现」）与 `architecture-design-package.md` §6.1。
 *
 * 语义（本卡实现的范围）：
 *   - `asset_version.status` 只有 `ACTIVE → DEPRECATED` 单向迁移，不删除、不改写冻结正文／contentDigest；
 *   - `replacedBy` 必须是同一资产下存在的版本，不能指向自己、不能指向已废弃版本、不能成环；
 *   - 已废弃版本：历史读取（版本详情／引用／RolePackage 历史）仍返回原 digest；**新的消费**
 *     （RolePackage 组包、Variant 派生／物化、新冻结依赖）一律拒绝；
 *   - 重复 deprecate 同 `replacedBy` 幂等返回（不重复写审计），换 `replacedBy` → 409。
 *
 * 幂等：路由在 `/api/v1/assets` 前缀内，POST 写请求由 `idempotency.ts` 的 canonical 六段键覆盖
 * （`route_template = /api/v1/assets/:id/versions/:version/deprecate`），不写旧全局键表。
 *
 * 边界：不可变 UPDATE/DELETE 触发器属设计 S2 的 DB 项；共享 Migration runner 不能承载 PL/pgSQL
 * 分号块，本卡在 service 层做引用保护，并在实施报告标 `NOT RUN`（见 S2 报告）。
 */
import type { Pool } from 'pg';
import { deriveLifecycleState, recordLifecycleEvent } from '../asset-lifecycle.js';
import { isOwnerTenant, loadAssetRow } from './access.js';
import {
  actorOf, ASSET_ACTIONS, AssetRouteContext, assetDenialError, assetError, assetTenantScope,
  requestIdOf, requireHumanActor,
} from './identity.js';
import { rejectBlockedDeprecation } from './retirement.js';

type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

export const VERSION_LIFECYCLE_STATUSES = Object.freeze(['ACTIVE', 'DEPRECATED'] as const);
export type VersionLifecycleStatus = (typeof VERSION_LIFECYCLE_STATUSES)[number];

export const VERSION_DEPRECATED_CODE = 'ASSET_VERSION_DEPRECATED';
export const VERSION_DEPRECATION_CONFLICT_CODE = 'ASSET_VERSION_DEPRECATION_CONFLICT';
export const REPLACED_BY_INVALID_CODE = 'ASSET_REPLACED_BY_INVALID';
export const REPLACED_BY_NOT_FOUND_CODE = 'ASSET_REPLACED_BY_NOT_FOUND';
export const REPLACED_BY_SELF_CODE = 'ASSET_REPLACED_BY_SELF';
export const REPLACED_BY_DEPRECATED_CODE = 'ASSET_REPLACED_BY_DEPRECATED';
export const REPLACEMENT_CYCLE_CODE = 'ASSET_VERSION_REPLACEMENT_CYCLE';

const iso = (value: unknown): string | null =>
  value instanceof Date ? value.toISOString() : typeof value === 'string' && value ? value : null;

/** `?lifecycleStatus=` 过滤：只接受目标词表；空值不启用。 */
export function normalizeVersionLifecycleFilter(value: unknown): VersionLifecycleStatus | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw assetError(400, 'ASSET_LIFECYCLE_STATUS_INVALID', 'lifecycleStatus must be ACTIVE or DEPRECATED');
  const normalized = value.trim().toUpperCase();
  if (!(VERSION_LIFECYCLE_STATUSES as readonly string[]).includes(normalized)) {
    throw assetError(400, 'ASSET_LIFECYCLE_STATUS_INVALID', 'lifecycleStatus must be ACTIVE or DEPRECATED');
  }
  return normalized as VersionLifecycleStatus;
}

function lifecycleStatusOf(row: any): VersionLifecycleStatus {
  return row?.status === 'DEPRECATED' ? 'DEPRECATED' : 'ACTIVE';
}

/** 版本生命周期视图（历史读取始终保留原 contentDigest）。 */
export function versionLifecycleView(row: any): Record<string, unknown> {
  const status = lifecycleStatusOf(row);
  return {
    versionId: row.id ?? row.version_id,
    assetId: row.asset_id,
    version: row.version,
    contentDigest: row.content_digest ?? null,
    lifecycleStatus: status,
    consumable: status === 'ACTIVE',
    replacedBy: row.replaced_by_version_id ?? null,
    deprecatedAt: iso(row.deprecated_at),
    deprecatedBy: row.deprecated_by ?? null,
    deprecationReason: row.deprecation_reason ?? null,
    lifecycleRevision: Number(row.lifecycle_revision ?? 1),
  };
}

/** 解析 replacedBy：接受精确 versionId（`asset@version`）或同资产内的 version 标签。 */
function normalizeReplacedBy(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !value.trim()) {
    throw assetError(422, REPLACED_BY_INVALID_CODE, 'replacedBy must be a non-empty exact AssetVersion ID');
  }
  return value.trim();
}

/**
 * 校验替换目标：存在、同资产、非自身、未废弃、无环。
 * 返回目标版本行（供审计 payload）；无 replacedBy 时返回 null。
 */
async function resolveReplacement(db: Db, input: { assetId: string; versionId: string; replacedBy: string | null }): Promise<any | null> {
  const { assetId, versionId, replacedBy } = input;
  if (!replacedBy) return null;
  const found = (await db.query('SELECT * FROM asset_version WHERE id=$1', [replacedBy])).rows[0];
  if (!found) throw assetError(422, REPLACED_BY_NOT_FOUND_CODE, `replacement version ${replacedBy} not found`, { replacedBy });
  if (found.asset_id !== assetId) throw assetError(422, REPLACED_BY_INVALID_CODE, 'replacement version must belong to the same asset', { replacedBy, assetId });
  if (found.id === versionId) throw assetError(422, REPLACED_BY_SELF_CODE, 'a version cannot replace itself', { replacedBy });
  if (lifecycleStatusOf(found) === 'DEPRECATED') throw assetError(422, REPLACED_BY_DEPRECATED_CODE, `replacement version ${replacedBy} is already deprecated`, { replacedBy });

  // 环检测：沿 replacedBy 链前进；命中自身即拒绝（限制步数防止脏数据无限循环）。
  let cursor: string | null = found.id;
  const seen = new Set<string>();
  for (let step = 0; cursor && step < 64; step += 1) {
    if (cursor === versionId) throw assetError(409, REPLACEMENT_CYCLE_CODE, 'the replacement chain would form a cycle', { replacedBy, versionId });
    if (seen.has(cursor)) break; // 既有脏环：不阻断本次非成环写入，交给历史数据修复。
    seen.add(cursor);
    const next: any = (await db.query('SELECT replaced_by_version_id FROM asset_version WHERE id=$1', [cursor])).rows[0];
    cursor = typeof next?.replaced_by_version_id === 'string' ? next.replaced_by_version_id : null;
  }
  return found;
}

/**
 * 新消费守卫：历史读取不再调用；组包／派生／物化前调用。
 * 已废弃版本返回 409 `ASSET_VERSION_DEPRECATED`（带 replacedBy），不存在返回 422。
 */
export async function assertVersionConsumable(db: Db, versionId: string): Promise<any> {
  const row = (await db.query('SELECT id, asset_id, status, replaced_by_version_id, content_digest FROM asset_version WHERE id=$1', [versionId])).rows[0];
  if (!row) throw assetError(422, 'ASSET_VERSION_NOT_FOUND', `AssetVersion ${versionId} not found`, { versionId });
  if (lifecycleStatusOf(row) === 'DEPRECATED') {
    throw assetError(409, VERSION_DEPRECATED_CODE, `AssetVersion ${versionId} is deprecated${row.replaced_by_version_id ? `; use ${row.replaced_by_version_id}` : ''}`, {
      versionId,
      replacedBy: row.replaced_by_version_id ?? null,
    });
  }
  return row;
}

/** 重复 deprecate 的幂等／冲突判定（已废弃分支）。 */
function deprecateReplay(row: any, requestedReplacedBy: string | null): Record<string, unknown> {
  const current = typeof row.replaced_by_version_id === 'string' && row.replaced_by_version_id ? row.replaced_by_version_id : null;
  if (current !== requestedReplacedBy) {
    throw assetError(409, VERSION_DEPRECATION_CONFLICT_CODE, 'the version is already deprecated with a different replacement', {
      versionId: row.id,
      currentReplacedBy: current,
      requestedReplacedBy,
    });
  }
  return { ...versionLifecycleView(row), idempotentReplay: true };
}

/**
 * `POST /api/v1/assets/:id/versions/:version/deprecate`
 * body：`{ replacedBy?, replacedByVersionId?, reason?, tenantId? }`
 * 成功返回生命周期视图；重复同 replacedBy 返回 `idempotentReplay: true`。
 */
export async function deprecateAssetVersion(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const assetId = String(req.params.id);
  const versionLabel = String(req.params.version);
  const body = (req.body ?? {}) as Record<string, unknown>;
  const ctx: AssetRouteContext = {
    action: ASSET_ACTIONS.versionDeprecate,
    resourceType: 'asset_version',
    resourceId: `${assetId}@${versionLabel}`,
  };
  requireHumanActor(req, ctx);
  const scope = assetTenantScope(req, body.tenantId, ctx);
  const asset = await loadAssetRow(pool, assetId);
  if (!asset) throw assetError(404, 'ASSET_NOT_FOUND', 'asset not found');
  if (!isOwnerTenant(scope, asset.tenant_id)) throw assetDenialError(404, 'ASSET_NOT_FOUND', 'asset not found', ctx, asset.tenant_id);

  const row = (await pool.query('SELECT * FROM asset_version WHERE asset_id=$1 AND version=$2', [assetId, versionLabel])).rows[0];
  if (!row) throw assetDenialError(404, 'ASSET_VERSION_NOT_FOUND', 'asset version not found', ctx, asset.tenant_id);
  if (body.reason !== undefined && body.reason !== null && typeof body.reason !== 'string') {
    throw assetError(422, 'ASSET_DEPRECATION_REASON_INVALID', 'reason must be a string');
  }
  const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim().slice(0, 500) : null;
  const requestedReplacedBy = normalizeReplacedBy(body.replacedBy ?? body.replacedByVersionId);

  if (lifecycleStatusOf(row) === 'DEPRECATED') return deprecateReplay(row, requestedReplacedBy);
  const preview = deriveLifecycleState(row, asset);
  if (preview.state === 'DRAFT' || preview.state === 'VALIDATED') rejectBlockedDeprecation(preview.state, { versionId: row.id });

  await resolveReplacement(pool, { assetId, versionId: row.id, replacedBy: requestedReplacedBy });
  const actor = actorOf(req);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const locked = (await client.query(
      'SELECT * FROM asset_version WHERE asset_id=$1 AND version=$2 FOR UPDATE',
      [assetId, versionLabel],
    )).rows[0];
    if (!locked) {
      await client.query('ROLLBACK');
      throw assetError(404, 'ASSET_VERSION_NOT_FOUND', 'asset version not found');
    }
    if (lifecycleStatusOf(locked) === 'DEPRECATED') {
      await client.query('ROLLBACK');
      return deprecateReplay(locked, requestedReplacedBy);
    }
    const current = deriveLifecycleState(locked, asset);
    if (current.state === 'DRAFT' || current.state === 'VALIDATED') {
      rejectBlockedDeprecation(current.state, { versionId: locked.id });
    }
    const fromState = current.state === 'DEPRECATED' ? null : current.state;
    await recordLifecycleEvent(client, {
      assetId,
      versionId: locked.id,
      toState: 'DEPRECATED',
      fromState,
      actorType: actor.actorType,
      actorId: actor.actorId,
      requestId: requestIdOf(req),
      tenantId: asset.tenant_id,
      reason,
      contentDigest: locked.content_digest ?? null,
      idempotencyKey: fromState
        ? `asset-lifecycle:${locked.id}:${fromState}->DEPRECATED`
        : `asset-lifecycle:${locked.id}:adopt:DEPRECATED`,
      safeReasonCode: 'ASSET_VERSION_DEPRECATED',
    });
    const updated = (await client.query(
      'UPDATE asset_version SET replaced_by_version_id=$2 WHERE id=$1 RETURNING *',
      [locked.id, requestedReplacedBy],
    )).rows[0];
    await client.query('COMMIT');
    return versionLifecycleView(updated);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
