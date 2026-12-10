/**
 * Shared helpers for all studio route modules.
 * Extracts common patterns: draft loading, error wrapping, actor resolution, pagination.
 */
import type { Pool, PoolClient } from 'pg';
import { createHash } from 'node:crypto';
import { assertRegisteredSubresourceAction, auditUnregisteredSubresource, isAssetAuthDisabled } from './assets/subresource-boundary.js';

export type Db = Pool | PoolClient;

export function nowId(prefix: string): string {
  return `${prefix}.${Date.now()}.${createHash('sha256').update(`${Math.random()}`).digest('hex').slice(0, 8)}`;
}

export function actor(req: any, body?: any): string | null {
  return process.env.AUTH_DISABLED === 'true'
    ? (body?.createdBy ?? body?.decidedBy ?? 'dev')
    : (req as any).auth?.userId ?? null;
}

export function fail(reply: any, status: number, code: string, message: string) {
  return reply.code(status).send({ error: { code, message } });
}

export function wrap(handler: (req: any, reply: any) => Promise<any>) {
  return async (req: any, reply: any) => {
    try {
      return await handler(req, reply);
    } catch (error: any) {
      return fail(reply, error.status ?? 500, error.code ?? 'INTERNAL', error.message ?? 'error');
    }
  };
}

async function rejectUnregisteredDraftRead(db: Db, req?: any): Promise<void> {
  let failure: unknown;
  try { assertRegisteredSubresourceAction('ast.draft.read'); }
  catch (error) { failure = error; }
  if (!failure) failure = { status: 403, code: 'ACTION_DENIED', message: 'ast.draft.read has no authorization decision binding' };
  await auditUnregisteredSubresource(db, req, 'ast.draft.read', 'asset_draft');
  throw failure;
}

export async function loadDraft(db: Db, draftId: string, req?: any) {
  // ast.draft.read 未注册。认证开启时在查询前失败关闭，缺失与存在返回同一错误。
  if (!isAssetAuthDisabled()) await rejectUnregisteredDraftRead(db, req);
  const { rows } = await db.query(
    `SELECT d.*, a.kind, a.name AS asset_name, a.tenant_id, a.status AS asset_status
     FROM asset_drafts d JOIN asset_definition a ON a.id = d.asset_id
     WHERE d.id = $1`,
    [draftId],
  );
  if (!rows[0]) throw { status: 404, code: 'DRAFT_NOT_FOUND', message: 'studio draft not found' };
  return rows[0];
}

export async function loadDraftForUpdate(client: PoolClient, draftId: string, req?: any) {
  if (!isAssetAuthDisabled()) await rejectUnregisteredDraftRead(client, req);
  const { rows } = await client.query(
    `SELECT d.*, a.kind, a.name AS asset_name, a.tenant_id, a.status AS asset_status
     FROM asset_drafts d JOIN asset_definition a ON a.id = d.asset_id
     WHERE d.id = $1 FOR UPDATE`,
    [draftId],
  );
  if (!rows[0]) throw { status: 404, code: 'DRAFT_NOT_FOUND', message: 'studio draft not found' };
  return rows[0];
}

export function paginated(rows: any[], limit: number) {
  const list = rows.slice(0, limit + 1);
  const hasMore = list.length > limit;
  const items = hasMore ? list.slice(0, limit) : list;
  return { items, nextCursor: hasMore ? items[items.length - 1]?.id ?? null : null };
}

export function requireFields(body: any, fields: string[]): void {
  const missing = fields.filter((f) => body[f] === undefined || body[f] === null || body[f] === '');
  if (missing.length) {
    throw { status: 400, code: 'FIELDS_REQUIRED', message: `missing required fields: ${missing.join(', ')}` };
  }
}

export function requireKind(draft: any, expectedKind: string): void {
  // B2/B5：比较时规范化大小写，不改写已存储的 kind，也不放宽 kind 本身的取值契约。
  const actual = String(draft.kind ?? '').toLowerCase();
  const expected = String(expectedKind ?? '').toLowerCase();
  if (actual !== expected) {
    throw {
      status: 422,
      code: 'KIND_MISMATCH',
      message: `this endpoint requires a ${expectedKind} draft, got ${draft.kind}`,
    };
  }
}

export async function updateDraftContent(
  db: Db,
  draftId: string,
  content: any,
  expectedRevision: number,
  updatedBy: string | null,
) {
  const { rows } = await db.query(
    `UPDATE asset_drafts
     SET content = $2, revision = revision + 1, updated_by = $3, updated_at = now()
     WHERE id = $1 AND revision = $4
     RETURNING *`,
    [draftId, content, updatedBy, expectedRevision],
  );
  if (!rows[0]) {
    throw { status: 409, code: 'DRAFT_REVISION_CONFLICT', message: 'draft was modified by another writer' };
  }
  return rows[0];
}
