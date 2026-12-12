/**
 * GAPA-R3-04：停用映射到现有 DEPRECATED。归档在 HD-1 关闭前失败关闭。
 * 不新增生命周期词，不新增状态列，不改冻结正文与 content_digest。
 */
import type { Pool } from 'pg';
import {
  ASSET_LIFECYCLE_TRANSITIONS,
  LIFECYCLE_TRANSITION_INVALID_CODE,
  deriveLifecycleState,
  recordLifecycleEvent,
} from '../asset-lifecycle.js';
import { actorOf, assetError, requestIdOf } from './identity.js';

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

/** DRAFT/VALIDATED 不能进入 DEPRECATED。与显式生命周期同一 409，不写事件、不改其他版本。 */
export function rejectBlockedDeprecation(from: string, extra?: Record<string, unknown>): never {
  const allowed = (ASSET_LIFECYCLE_TRANSITIONS as Record<string, readonly string[]>)[from] ?? [];
  throw assetError(
    409,
    LIFECYCLE_TRANSITION_INVALID_CODE,
    `illegal lifecycle transition ${from} -> DEPRECATED`,
    { from, to: 'DEPRECATED', allowed: [...allowed], ...extra },
  );
}

const BLOCKED_DEPRECATION_STATES = new Set(['DRAFT', 'VALIDATED']);

/**
 * 资产级停用：定义状态仍用既有 `deprecated`。
 * 任一版本处于 DRAFT/VALIDATED 时整笔拒绝，不改定义、不改其余版本。
 * 允许迁移的版本在同一事务写 `ASSET_VERSION_DEPRECATED` 事件和 `ast.version.deprecate` 业务审计。
 * 不改 content_digest，不写新的生命周期词。授权审计不能代替这条业务配对。
 */
export async function retireAssetDefinition(
  pool: Pool,
  req: any,
  assetId: string,
  decision?: { decisionId?: string; policyVersion?: string; policyDigest?: string } | null,
): Promise<Record<string, unknown>> {
  const actor = actorOf(req);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const definition = (await client.query('SELECT * FROM asset_definition WHERE id=$1 FOR UPDATE', [assetId])).rows[0];
    if (!definition) {
      await client.query('ROLLBACK');
      throw assetError(404, 'ASSET_NOT_FOUND', 'asset not found');
    }
    const versions = (await client.query('SELECT * FROM asset_version WHERE asset_id=$1 FOR UPDATE', [assetId])).rows;
    const planned = versions.map((row) => ({ row, from: deriveLifecycleState(row, definition).state }));
    const blocked = planned.filter((item) => BLOCKED_DEPRECATION_STATES.has(item.from));
    if (blocked.length > 0) {
      rejectBlockedDeprecation(blocked[0].from, { blockedVersionIds: blocked.map((item) => item.row.id) });
    }
    const updated = (await client.query(
      "UPDATE asset_definition SET status='deprecated', updated_at=now() WHERE id=$1 RETURNING *",
      [assetId],
    )).rows[0];
    const retired: string[] = [];
    const aligned: string[] = [];
    for (const item of planned) {
      if (item.from === 'DEPRECATED') continue;
      const wasDeprecated = item.row.status === 'DEPRECATED';
      await recordLifecycleEvent(client, {
        assetId,
        versionId: item.row.id,
        toState: 'DEPRECATED',
        fromState: item.from,
        actorType: actor.actorType,
        actorId: actor.actorId,
        requestId: requestIdOf(req),
        tenantId: definition.tenant_id,
        reason: null,
        contentDigest: item.row.content_digest ?? null,
        idempotencyKey: `asset-lifecycle:${item.row.id}:${item.from}->DEPRECATED`,
        safeReasonCode: 'ASSET_VERSION_DEPRECATED',
        decisionId: decision?.decisionId ?? null,
        policyVersion: decision?.policyVersion ?? null,
        policyDigest: decision?.policyDigest ?? null,
      });
      if (wasDeprecated) aligned.push(item.row.id);
      else retired.push(item.row.id);
    }
    await client.query('COMMIT');
    return {
      ...updated,
      lifecycleStatus: RETIREMENT_LIFECYCLE_STATE,
      retiredVersionIds: retired,
      alignedVersionIds: aligned,
      idempotentReplay: retired.length === 0 && aligned.length === 0,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
