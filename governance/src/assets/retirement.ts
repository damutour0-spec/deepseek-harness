/**
 * GAPA-R3-04：停用映射到现有 DEPRECATED。归档在 HD-1 关闭前失败关闭。
 * 不新增生命周期词，不新增状态列，不改冻结正文与 content_digest。
 */
import type { Pool } from 'pg';
import { actorOf, assetError } from './identity.js';

export const ASSET_ARCHIVE_UNDECIDED_CODE = 'ASSET_ARCHIVE_UNDECIDED';
export const RETIREMENT_LIFECYCLE_STATE = 'DEPRECATED' as const;

const ARCHIVE_TOKENS = new Set(['archive', 'archived', '归档']);

/** 归档别名。命中后必须拒绝，且不得把该词写入生命周期列。 */
export function isUndecidedArchiveRequest(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  return ARCHIVE_TOKENS.has(trimmed.toLowerCase());
}

export function rejectUndecidedAssetArchive(): never {
  throw assetError(
    409,
    ASSET_ARCHIVE_UNDECIDED_CODE,
    'asset archive is undecided; retirement uses DEPRECATED and no new lifecycle state was stored',
  );
}

/**
 * 资产级停用：定义状态仍用既有 `deprecated`，版本状态与投影都写成现有 `DEPRECATED`。
 * 不改 content_digest，不写新的生命周期词。
 */
export async function retireAssetDefinition(pool: Pool, req: any, assetId: string): Promise<Record<string, unknown>> {
  const actor = actorOf(req);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const updated = (await client.query(
      "UPDATE asset_definition SET status='deprecated' WHERE id=$1 RETURNING *",
      [assetId],
    )).rows[0];
    if (!updated) {
      await client.query('ROLLBACK');
      throw assetError(404, 'ASSET_NOT_FOUND', 'asset not found');
    }
    const retired = (await client.query(
      `UPDATE asset_version
          SET status='DEPRECATED',
              lifecycle_state='DEPRECATED',
              lifecycle_state_at=now(),
              deprecated_at=COALESCE(deprecated_at, now()),
              deprecated_by=COALESCE(deprecated_by, $2),
              lifecycle_revision=lifecycle_revision+1
        WHERE asset_id=$1 AND status IS DISTINCT FROM 'DEPRECATED'
        RETURNING id, content_digest`,
      [assetId, actor.actorId],
    )).rows;
    const aligned = (await client.query(
      `UPDATE asset_version
          SET lifecycle_state='DEPRECATED',
              lifecycle_state_at=COALESCE(lifecycle_state_at, now())
        WHERE asset_id=$1
          AND status='DEPRECATED'
          AND lifecycle_state IS DISTINCT FROM 'DEPRECATED'
        RETURNING id`,
      [assetId],
    )).rows;
    await client.query('COMMIT');
    return {
      ...updated,
      lifecycleStatus: RETIREMENT_LIFECYCLE_STATE,
      retiredVersionIds: retired.map((row) => row.id),
      alignedVersionIds: aligned.map((row) => row.id),
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
