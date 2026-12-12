/**
 * Shared helpers for all studio route modules.
 * Extracts common patterns: draft loading, error wrapping, actor resolution, pagination.
 */
import type { Pool, PoolClient } from 'pg';
import { createHash } from 'node:crypto';
import {
  authorizeSubresource, isAssetAuthDisabled, routeTemplateOf, type SubresourceAuthzInput,
} from './assets/subresource-boundary.js';
import { assetTenantScope } from './assets/identity.js';
import { buildPrincipal } from './pdp.js';

export type Db = Pool | PoolClient;

export function nowId(prefix: string): string {
  return `${prefix}.${Date.now()}.${createHash('sha256').update(`${Math.random()}`).digest('hex').slice(0, 8)}`;
}

export function actor(req: any, body?: any): string | null {
  return process.env.AUTH_DISABLED === 'true'
    ? (body?.createdBy ?? body?.decidedBy ?? 'dev')
    : (req as any).auth?.userId ?? null;
}

export function fail(reply: any, status: number, code: string, message: string, decisionId?: string) {
  const error: Record<string, unknown> = { code, message };
  if (decisionId) error.decisionId = decisionId;
  return reply.code(status).send({ error });
}

export function wrap(handler: (req: any, reply: any) => Promise<any>) {
  return async (req: any, reply: any) => {
    try {
      return await handler(req, reply);
    } catch (error: any) {
      return fail(reply, error.status ?? 500, error.code ?? 'INTERNAL', error.message ?? 'error', error.decisionId);
    }
  };
}

/** 资产行投影：authorizeSubresource 的 AssetPermission 只读 id/tenant_id/owner 等字段。 */
function draftAssetRow(draft: any): Record<string, unknown> {
  return {
    id: draft.asset_id,
    tenant_id: draft.tenant_id,
    owner: draft.asset_owner,
    kind: draft.kind,
    name: draft.asset_name,
    status: draft.asset_status,
  };
}

/**
 * GAPA-R1-03：Studio 草稿读统一走已登记 `ast.draft.read`。
 *
 * 认证开启时，先按 draftId 定位草稿（含所属资产租户/owner），再用现有 `authorizeSubresource`
 * 取得真实 Decision 并写 `authorization_decisions`；允许与拒绝都写 `asset_audit_event`。
 * 跨租户与不存在的草稿使用同一 404 正文（DRAFT_NOT_FOUND），不泄露存在性。
 * `AUTH_DISABLED=true` 保持既有开发直读。
 */
async function authorizeDraftRead(db: Db, draft: any, req: any): Promise<void> {
  if (isAssetAuthDisabled()) return;
  await authorizeSubresource(db, req, {
    action: 'ast.draft.read',
    effect: 'read',
    resourceType: 'asset_draft',
    resourceId: draft.id,
    routeTemplate: routeTemplateOf(req, '/api/v1/studio/drafts/:draftId'),
    pdpResource: `asset-draft:${draft.asset_id}`,
    objectTenantId: draft.tenant_id,
    assetId: draft.asset_id,
    assetRow: draftAssetRow(draft),
    permissionLevel: 'VIEW',
    notFoundCode: 'DRAFT_NOT_FOUND',
    notFoundMessage: 'studio draft not found',
  });
}

/**
 * GAPA-R1-03：模块级 Studio 写门，复用评审路径已有的 `ast.draft.update`（EDIT）。
 *
 * 调用方必须先用 `loadDraft` 取得读门（`ast.draft.read`）；本函数只追加写门，保证
 * “读不继承写”。同租户需要 EDIT，跨租户仍投影 404，VIEW-only 在写入前 403。
 * Decision 与审计在业务写之前持久化；拒绝不会留下草稿内容/评审/版本等有效副作用。
 */
export async function authorizeDraftWrite(db: Db, req: any, draft: any, routeTemplate?: string): Promise<void> {
  if (isAssetAuthDisabled()) return;
  await authorizeSubresource(db, req, {
    action: 'ast.draft.update',
    effect: 'write',
    resourceType: 'asset_draft',
    resourceId: draft.id,
    routeTemplate: routeTemplate ?? routeTemplateOf(req, '/api/v1/studio/drafts/:draftId'),
    pdpResource: `asset-draft:${draft.asset_id}`,
    objectTenantId: draft.tenant_id,
    assetId: draft.asset_id,
    assetRow: draftAssetRow(draft),
    permissionLevel: 'EDIT',
    notFoundCode: 'DRAFT_NOT_FOUND',
    notFoundMessage: 'studio draft not found',
  });
}

export async function loadDraft(db: Db, draftId: string, req?: any) {
  const { rows } = await db.query(
    `SELECT d.*, a.kind, a.name AS asset_name, a.tenant_id, a.status AS asset_status, a.owner AS asset_owner
     FROM asset_drafts d JOIN asset_definition a ON a.id = d.asset_id
     WHERE d.id = $1`,
    [draftId],
  );
  if (!rows[0]) throw { status: 404, code: 'DRAFT_NOT_FOUND', message: 'studio draft not found' };
  await authorizeDraftRead(db, rows[0], req);
  return rows[0];
}

export async function loadDraftForUpdate(client: PoolClient, draftId: string, req?: any) {
  const { rows } = await client.query(
    `SELECT d.*, a.kind, a.name AS asset_name, a.tenant_id, a.status AS asset_status, a.owner AS asset_owner
     FROM asset_drafts d JOIN asset_definition a ON a.id = d.asset_id
     WHERE d.id = $1 FOR UPDATE`,
    [draftId],
  );
  if (!rows[0]) throw { status: 404, code: 'DRAFT_NOT_FOUND', message: 'studio draft not found' };
  await authorizeDraftRead(client, rows[0], req);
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

/**
 * GAPA-M1-6.2：没有对象租户的写入口，租户只来自已验证 Principal。
 *
 * `requested`（body.tenantId）只是成员集合内的选择器：不属于 `auth.tenantIds` 时 403
 * `TENANT_ACCESS_DENIED`，与资产写入口一致。`AUTH_DISABLED=true` 保持既有本地开发语义
 * （请求体或 `default`），生产配置禁止该模式。空租户成员 fail-closed 403。
 */
export function resolvePrincipalWriteTenant(req: any, requested?: unknown): string {
  if (isAssetAuthDisabled()) {
    return typeof requested === 'string' && requested.trim() ? requested.trim() : 'default';
  }
  const scope = assetTenantScope(req, requested);
  if (scope === null) return 'default';
  if (!scope.length) {
    throw { status: 403, code: 'TENANT_MEMBERSHIP_REQUIRED', message: 'SSO user has no tenant membership' };
  }
  const requestedTenant = typeof requested === 'string' && requested.trim() ? requested.trim() : undefined;
  if (requestedTenant) return requestedTenant;
  const principal = buildPrincipal(req?.auth ?? {});
  if (!principal) {
    throw { status: 401, code: 'HUMAN_IDENTITY_REQUIRED', message: 'an authenticated principal is required' };
  }
  return principal.selectedTenantId ?? scope[0];
}

/**
 * GAPA-M1-6.2：租户级（非资产）保护动作。
 *
 * 复用 `authorizeSubresource`：注册表校验 → PDP 求值 → Decision 落库 → 允许/拒绝审计配对。
 * 不传 `assetId`，因为 legacy connector 与建模会话不是资产，不适用 AssetPermission；
 * 租户隔离由 `objectTenantId` + Principal 成员集合保证，跨租户投影为调用方给的同一 404。
 */
export async function authorizeTenantScoped(
  db: Db,
  req: any,
  input: Omit<SubresourceAuthzInput, 'assetId' | 'assetRow'>,
): Promise<void> {
  if (isAssetAuthDisabled()) return;
  await authorizeSubresource(db, req, input);
}

