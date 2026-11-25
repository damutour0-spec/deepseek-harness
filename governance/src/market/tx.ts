/**
 * MKT 事务工具（P1-6）：Application / Subscription 与 Grant 共用同一种事务边界。
 *
 * 与 `market/grant.ts` 内的私有 `withTransaction` 语义一致（BEGIN → work(tx) → COMMIT，
 * 失败 ROLLBACK 并原样抛出）。单独抽文件是为了让 application.ts / subscription.ts
 * 在不复制 Grant 内部实现的前提下复用同一口径。
 */
import type { Pool, PoolClient } from 'pg';

export type MarketTx = Pick<PoolClient, 'query'>;

export async function withMarketTransaction<T>(pool: Pool, work: (tx: MarketTx) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export type MarketAuditEntry = {
  actor: string;
  action: string;
  resource: string;
  requestId: string;
  reason: string;
  dataScope?: Record<string, unknown>;
};

/**
 * 放行审计与业务写入同事务（与 grant.ts `grantAudit` / SEC `auditAllow` 同一张 authz_log）。
 * MKT 只写 authz_log/outbox，不写 approvals*（sec-approvals-boundary 机读校验）。
 */
export async function marketAudit(tx: MarketTx, entry: MarketAuditEntry): Promise<void> {
  await tx.query(
    'INSERT INTO authz_log (user_id, resource, action, data_scope, allowed) VALUES ($1,$2,$3,$4,$5)',
    [entry.actor, entry.resource, entry.action, JSON.stringify({ requestId: entry.requestId, reason: entry.reason, dataScope: entry.dataScope ?? {} }), true],
  );
}

/** 小写 base36 + 随机后缀的 id 片段（满足契约 `^appl\\.[a-z0-9]+$` / `^sub\\.[a-z0-9]+$`）。 */
export function newMarketId(prefix: 'appl' | 'sub'): string {
  const random = globalThis.crypto?.randomUUID
    ? globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)
    : Math.random().toString(36).slice(2, 14);
  return `${prefix}.${Date.now().toString(36)}${random}`;
}

/** 业务失败包络（与 grantFail 同形状，HTTP 层统一渲染 {error:{code,message,requestId,details}}）。 */
export type MarketFailure = { status: number; code: string; message: string; details?: unknown };

export const isMarketFailure = (value: unknown): value is MarketFailure =>
  Boolean(value && typeof value === 'object' && 'code' in (value as object) && 'status' in (value as object));

export const marketFail = (status: number, code: string, message: string, details?: unknown): MarketFailure =>
  ({ status, code, message, details });
