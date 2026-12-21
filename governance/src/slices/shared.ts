/**
 * EAAGP-001 S3～S8 公共支撑（不改变 S1／S2 契约方向）。
 *
 * 复用 S1 已交付的资产身份／租户 scope／授权 scope／审计能力：
 *   - 租户只从认证上下文派生（`assetTenantScope`），跨租户对象统一 404 投影并写拒绝审计；
 *   - 精确版本可见性 = 同租户 OWNER，或存在未撤销／未过期／动作匹配的 ShareGrant（`access.ts`）；
 *   - 写操作要求 human 主体；成功路径在业务事务内写 `asset_audit_event`，失败整体回滚。
 *
 * 本文件只提供切片共享的输入校验、事务和视图工具，不定义新的审计或授权语义。
 */
import type { Pool, PoolClient } from 'pg';
import { digestContent } from '../compiler.js';
import { activeGrantActions, isOwnerTenant, loadAssetRow, loadVersionRow, ResolvedVersionAccess } from '../assets/access.js';
import { auditAssetAllow } from '../assets/audit-service.js';
import {
  actorOf, AssetRouteContext, assetDenialError, assetError, canonicalizeKind, requestIdOf,
} from '../assets/identity.js';

export type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

export const HASH_PATTERN = /^sha256:[0-9a-f]{64}$/;

export function iso(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  return typeof value === 'string' && value ? value : null;
}

export function bodyOf(req: any): Record<string, any> {
  const body = req?.body;
  return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, any>) : {};
}

export function queryOf(req: any): Record<string, any> {
  const query = req?.query;
  return query && typeof query === 'object' ? (query as Record<string, any>) : {};
}

export function asObject(value: unknown, code: string, field: string): Record<string, unknown> {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw assetError(422, code, `${field} must be an object`, { field });
  return value as Record<string, unknown>;
}

export function asString(value: unknown, code: string, field: string, options: { max?: number } = {}): string {
  if (typeof value !== 'string' || !value.trim()) throw assetError(422, code, `${field} is required`, { field });
  const trimmed = value.trim();
  if (options.max && trimmed.length > options.max) throw assetError(422, code, `${field} must be at most ${options.max} characters`, { field });
  return trimmed;
}

export function optionalString(value: unknown, code: string, field: string, options: { max?: number } = {}): string | null {
  if (value === undefined || value === null || value === '') return null;
  return asString(value, code, field, options);
}

export function asHash(value: unknown, code: string, field: string): string {
  const hash = asString(value, code, field);
  if (!HASH_PATTERN.test(hash)) throw assetError(422, code, `${field} must be a sha256 digest`, { field });
  return hash;
}

export function parseLimit(raw: unknown, fallback = 50, max = 200): number {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const value = String(raw).trim();
  if (!/^\d+$/.test(value)) throw assetError(400, 'LIMIT_INVALID', `limit must be an integer between 1 and ${max}`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > max) throw assetError(400, 'LIMIT_INVALID', `limit must be an integer between 1 and ${max}`);
  return parsed;
}

export function newId(prefix: string, seed?: unknown): string {
  const digest = digestContent(seed ?? `${prefix}:${Date.now()}:${Math.random()}`).slice('sha256:'.length);
  return `${prefix}${digest.slice(0, 24)}`;
}

/** 读取并校验资产归属；跨租户统一 404 + 拒绝审计素材（不泄露存在性）。 */
export async function ownedAsset(
  db: Db,
  assetId: string,
  scope: string[] | null,
  ctx: AssetRouteContext,
  allowedKinds?: readonly string[],
): Promise<any> {
  const row = await loadAssetRow(db, assetId);
  if (!row) throw assetDenialError(404, 'ASSET_NOT_FOUND', 'asset not found', ctx, scope?.[0] ?? 'unknown');
  if (!isOwnerTenant(scope, row.tenant_id)) throw assetDenialError(404, 'ASSET_NOT_FOUND', 'asset not found', ctx, row.tenant_id);
  if (allowedKinds && allowedKinds.length) {
    const kind = canonicalizeKind(row.canonical_kind ?? row.kind);
    if (!allowedKinds.includes(kind)) {
      throw assetError(422, 'ASSET_KIND_MISMATCH', `asset ${assetId} is ${kind}, expected ${allowedKinds.join('|')}`, { assetId, kind });
    }
  }
  return row;
}

/** 精确版本行（join definition），不做授权判定。 */
export async function exactVersion(db: Db, versionId: string, ctx?: AssetRouteContext): Promise<any> {
  const row = await loadVersionRow(db, versionId);
  if (!row) throw assetDenialError(404, 'ASSET_VERSION_NOT_FOUND', `AssetVersion ${versionId} not found`, ctx ?? { action: 'ast.version.read', resourceType: 'asset_version' }, 'unknown');
  return row;
}

/** 可见性判定：OWNER 或有效 ShareGrant。不可见按 404 投影（拒绝写审计由 assetRouteHandler 完成）。 */
export async function visibleVersion(
  db: Db,
  input: { versionId: string; scope: string[] | null; principalId: string; ctx: AssetRouteContext },
): Promise<ResolvedVersionAccess> {
  const row = await loadVersionRow(db, input.versionId);
  if (!row) throw assetDenialError(404, 'ASSET_VERSION_NOT_FOUND', `AssetVersion ${input.versionId} not found`, input.ctx, input.scope?.[0] ?? 'unknown');
  if (isOwnerTenant(input.scope, row.tenant_id)) return { row, accessSource: 'OWNER', actions: ['*'] };
  const actions = await activeGrantActions(db, { versionId: input.versionId, scope: input.scope, principalId: input.principalId });
  if (!actions.length) throw assetDenialError(404, 'ASSET_VERSION_NOT_FOUND', `AssetVersion ${input.versionId} not found`, input.ctx, row.tenant_id);
  return { row, accessSource: 'SHARE', actions };
}

export function assertConsumableVersion(row: any): void {
  if (row?.status === 'DEPRECATED') {
    throw assetError(409, 'ASSET_VERSION_DEPRECATED', `AssetVersion ${row.id} is deprecated${row.replaced_by_version_id ? `; use ${row.replaced_by_version_id}` : ''}`, {
      versionId: row.id,
      replacedBy: row.replaced_by_version_id ?? null,
    });
  }
}

export async function withTransaction<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export interface SliceAuditInput {
  tenantId: string;
  action: string;
  resourceType: string;
  resourceId: string;
  reasonCode: string;
  payload?: unknown;
  classification?: 'public' | 'internal' | 'confidential' | 'restricted';
  executionId?: string | null;
  /** RS-4：可选的已落库 PDP Decision 证据，与 authorization_decisions 行一一对应。 */
  decisionId?: string;
  policyVersion?: string;
  policyDigest?: string;
}

/** 成功动作审计（同一事务内调用；失败回滚业务写入）。 */
export async function auditSuccess(db: Db, req: any, input: SliceAuditInput): Promise<void> {
  const actor = actorOf(req);
  await auditAssetAllow(db, {
    tenantId: input.tenantId,
    action: input.action,
    resourceType: input.resourceType,
    resourceId: input.resourceId,
    safeReasonCode: input.reasonCode,
    actorType: actor.actorType,
    actorId: actor.actorId,
    requestId: requestIdOf(req),
    ...(input.decisionId !== undefined ? { decisionId: input.decisionId } : {}),
    ...(input.policyVersion !== undefined ? { policyVersion: input.policyVersion } : {}),
    ...(input.policyDigest !== undefined ? { policyDigest: input.policyDigest } : {}),
    payload: input.payload ?? {},
    payloadHash: digestContent(input.payload ?? {}),
    classification: input.classification ?? 'internal',
    executionId: input.executionId ?? null,
  });
}

/** 校验 body.tenantId 选择器：与 S1 一致，非成员抛 403。 */
export function requireBodyTenant(body: Record<string, any>, scope: string[] | null): string | null {
  if (body.tenantId === undefined || body.tenantId === null) return null;
  if (typeof body.tenantId !== 'string' || !body.tenantId.trim()) throw assetError(400, 'TENANT_ID_INVALID', 'tenantId must be a non-empty string');
  const tenantId = body.tenantId.trim();
  if (scope !== null && !scope.includes(tenantId)) throw assetError(403, 'TENANT_ACCESS_DENIED', 'the caller is not a member of the requested tenant');
  return tenantId;
}
