/**
 * SEC-ADR-09 IdempotencyRecord（六段键）基座 + 001 资产前缀适配。
 *
 * 所有权（X-5 / P0-2，li 2026-11-16）：
 *   - 003 拥有统一幂等键语义：唯一键严格为
 *     (tenant_id, actor_kind, actor_id, method, route_template, idempotency_key)，
 *     requestHash 独立比较、不进入唯一键；同键同载荷返回首响应，进行中 409，异载荷 409。
 *   - 001 只适配 `/api/v1/assets` 前缀，使用本文件的 canonical 记录（与旧全局键空间隔离）。
 *   - **不替换** `v1.ts` 对全平台 POST 生效的 `request_idempotency` 钩子：非资产路由保持
 *     原行为，直到 003 的 enforce 波次。历史全局 key 不回放，标 LEGACY_QUARANTINED。
 *
 * 失败处理：业务成功才落首响应；4xx／5xx 删除 IN_PROGRESS 记录，允许修正请求后用同键重试
 * （与旧 `request_idempotency` 仅缓存 2xx 的行为一致）。
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { canonicalRequestHash } from './canonical-request.js';
import { digestContent } from './compiler.js';

export const ASSET_IDEMPOTENCY_PREFIX = '/api/v1/assets';
export const IDEMPOTENCY_RECORD_TABLE = 'idempotency_record';
export const IDEMPOTENCY_STATE_CHECK = "state IN ('IN_PROGRESS','SUCCEEDED','FAILED','UNKNOWN')";
export const LEGACY_QUARANTINED = 'LEGACY_QUARANTINED';
export const IDEMPOTENCY_REPLAY_HEADER = 'x-idempotency-replayed';
export const IDEMPOTENCY_IN_PROGRESS_CODE = 'IDEMPOTENCY_IN_PROGRESS';
export const IDEMPOTENCY_REUSED_CODE = 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD';
export const IDEMPOTENCY_UNAVAILABLE_CODE = 'IDEMPOTENCY_UNAVAILABLE';
export const IDEMPOTENCY_ROUTE_TEMPLATE_CODE = 'IDEMPOTENCY_ROUTE_TEMPLATE_UNRESOLVED';

type IdempotencyDb = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

export interface IdempotencyScope {
  tenantId: string;
  actorKind: 'human' | 'node' | 'service' | 'runtime';
  actorId: string;
  method: string;
  routeTemplate: string;
  idempotencyKey: string;
  requestHash: string;
}

export type BeginOutcome =
  | { outcome: 'NEW'; row: any }
  | { outcome: 'REPLAY'; row: any }
  | { outcome: 'IN_PROGRESS'; row: any }
  | { outcome: 'REUSED'; row: any }
  | { outcome: 'LEGACY_QUARANTINED'; row: any };

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

const SCOPE_WHERE =
  'tenant_id=$1 AND actor_kind=$2 AND actor_id=$3 AND method=$4 AND route_template=$5 AND idempotency_key=$6';

const scopeValues = (scope: IdempotencyScope): unknown[] => [
  scope.tenantId,
  scope.actorKind,
  scope.actorId,
  scope.method,
  scope.routeTemplate,
  scope.idempotencyKey,
];

export function isAssetRoute(req: { url?: string }): boolean {
  const path = String(req.url ?? '').split('?')[0];
  return path === ASSET_IDEMPOTENCY_PREFIX || path.startsWith(`${ASSET_IDEMPOTENCY_PREFIX}/`);
}

/** 只认 `Idempotency-Key` 请求头；body.idempotencyKey 留给各域自己的兼容读取。 */
export function idempotencyKeyOf(req: FastifyRequest): string | null {
  const raw = req.headers['idempotency-key'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return isNonEmptyString(value) ? value.trim() : null;
}

export function actorOf(req: FastifyRequest): { kind: IdempotencyScope['actorKind']; id: string } {
  const auth = (req as any).auth ?? {};
  if (isNonEmptyString(auth.nodeId)) return { kind: 'node', id: auth.nodeId.trim() };
  if (isNonEmptyString(auth.serviceId)) return { kind: 'service', id: auth.serviceId.trim() };
  if (isNonEmptyString(auth.userId)) return { kind: 'human', id: auth.userId.trim() };
  // 无身份时 index.ts 的 onRequest 已经拒绝；这里只服务单测/本地 AUTH_DISABLED 注入。
  if (process.env.AUTH_DISABLED === 'true') return { kind: 'human', id: 'dev' };
  return { kind: 'human', id: 'anonymous' };
}

/** tenant 只从认证上下文派生；query.tenantId 仅作选择器且必须属于权威成员集合。 */
export function tenantOf(req: FastifyRequest): string {
  const auth = (req as any).auth ?? {};
  const queryTenant = (req.query as any)?.tenantId;
  const tenantIds = Array.isArray(auth.tenantIds) ? auth.tenantIds.filter(isNonEmptyString).map((value: string) => value.trim()) : [];
  if (isNonEmptyString(queryTenant) && tenantIds.includes(queryTenant.trim())) return queryTenant.trim();
  if (isNonEmptyString(auth.defaultTenantId) && tenantIds.includes(auth.defaultTenantId.trim())) return auth.defaultTenantId.trim();
  if (tenantIds.length > 0) return tenantIds[0];
  if (isNonEmptyString(auth.tenantId)) return auth.tenantId.trim();
  if (isNonEmptyString(auth.serviceTenantId)) return auth.serviceTenantId.trim();
  return 'default';
}

export function routeTemplateOf(req: FastifyRequest): string | null {
  const template = (req as any).routeOptions?.url ?? (req as any).routerPath;
  return isNonEmptyString(template) && template.startsWith('/') ? template : null;
}

function sanitizedQuery(req: FastifyRequest): Record<string, unknown> {
  const query = { ...((req.query as Record<string, unknown>) ?? {}) };
  // 自报身份/租户不进入 requestHash；tenant 已由 scope 绑定。
  for (const key of ['tenantId', 'user', 'actor', 'principal']) delete query[key];
  return query;
}

function sanitizedBody(body: unknown): unknown {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return body ?? null;
  const copy: Record<string, unknown> = { ...(body as Record<string, unknown>) };
  // Idempotency-Key 与自报 actor 不进入 requestHash（SEC-ADR-09）。
  for (const key of ['idempotencyKey', 'idempotency_key', 'createdBy', 'actor', 'principal']) delete copy[key];
  return copy;
}

export function buildIdempotencyScope(req: FastifyRequest, key: string): { scope: IdempotencyScope } | { error: string } {
  const routeTemplate = routeTemplateOf(req);
  if (!routeTemplate) return { error: IDEMPOTENCY_ROUTE_TEMPLATE_CODE };
  const actor = actorOf(req);
  return {
    scope: {
      tenantId: tenantOf(req),
      actorKind: actor.kind,
      actorId: actor.id,
      method: String(req.method ?? 'POST').toUpperCase(),
      routeTemplate,
      idempotencyKey: key,
      requestHash: canonicalRequestHash({
        method: req.method,
        routeTemplate,
        pathParameters: (req.params as Record<string, unknown>) ?? {},
        query: sanitizedQuery(req),
        body: sanitizedBody((req as any).body),
      }),
    },
  };
}

/**
 * 历史全局 key 只做隔离判定：一旦在旧 `request_idempotency` 出现，就不回放旧响应，
 * 也不允许把该 key 当成新六段键使用；写入一条 legacy_state=LEGACY_QUARANTINED 记录。
 */
async function quarantineLegacyKey(db: IdempotencyDb, scope: IdempotencyScope): Promise<BeginOutcome> {
  const legacy = await db.query('SELECT 1 FROM request_idempotency WHERE key=$1 LIMIT 1', [scope.idempotencyKey]);
  if (!legacy.rows[0]) return { outcome: 'NEW', row: null };
  const inserted = await db.query(
    `INSERT INTO idempotency_record
       (tenant_id, actor_kind, actor_id, method, route_template, idempotency_key, request_hash, state, legacy_state)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'FAILED',$8)
     ON CONFLICT ON CONSTRAINT idempotency_record_scope_key DO UPDATE
       SET legacy_state=EXCLUDED.legacy_state, updated_at=now()
     RETURNING *`,
    [...scopeValues(scope), scope.requestHash, LEGACY_QUARANTINED],
  );
  return { outcome: 'LEGACY_QUARANTINED', row: inserted.rows[0] };
}

export async function beginIdempotency(db: IdempotencyDb, scope: IdempotencyScope): Promise<BeginOutcome> {
  const legacy = await quarantineLegacyKey(db, scope);
  if (legacy.outcome === 'LEGACY_QUARANTINED') return legacy;

  const inserted = await db.query(
    `INSERT INTO idempotency_record
       (tenant_id, actor_kind, actor_id, method, route_template, idempotency_key, request_hash, state)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'IN_PROGRESS')
     ON CONFLICT ON CONSTRAINT idempotency_record_scope_key DO NOTHING
     RETURNING *`,
    [...scopeValues(scope), scope.requestHash],
  );
  if (inserted.rows[0]) return { outcome: 'NEW', row: inserted.rows[0] };

  const existing = (await db.query(
    `SELECT * FROM idempotency_record WHERE ${SCOPE_WHERE}`,
    scopeValues(scope),
  )).rows[0];
  if (!existing) return { outcome: 'IN_PROGRESS', row: null };
  if (existing.legacy_state === LEGACY_QUARANTINED) return { outcome: 'LEGACY_QUARANTINED', row: existing };
  if (existing.request_hash !== scope.requestHash) return { outcome: 'REUSED', row: existing };
  if (existing.state === 'IN_PROGRESS') return { outcome: 'IN_PROGRESS', row: existing };
  if (existing.state === 'SUCCEEDED' || existing.state === 'UNKNOWN') return { outcome: 'REPLAY', row: existing };

  // FAILED（非 legacy）说明上次成功落库前中断；允许同键重试，刷新为进行中。
  const retried = await db.query(
    `UPDATE idempotency_record
       SET state='IN_PROGRESS', response_status=NULL, response_body=NULL, response_digest=NULL, updated_at=now()
     WHERE ${SCOPE_WHERE}
     RETURNING *`,
    scopeValues(scope),
  );
  return { outcome: 'NEW', row: retried.rows[0] ?? existing };
}

export async function completeIdempotency(
  db: IdempotencyDb,
  scope: IdempotencyScope,
  status: number,
  body: unknown,
): Promise<void> {
  await db.query(
    `UPDATE idempotency_record
       SET state='SUCCEEDED', response_status=$7, response_body=$8::jsonb, response_digest=$9, updated_at=now()
     WHERE ${SCOPE_WHERE}`,
    [...scopeValues(scope), status, JSON.stringify(body ?? null), digestContent(body ?? null)],
  );
}

/** 外部结果未知：保留 executionId 供对账，不回写成功。 */
export async function markIdempotencyUnknown(
  db: IdempotencyDb,
  scope: IdempotencyScope,
  executionId: string | null,
): Promise<void> {
  await db.query(
    `UPDATE idempotency_record
       SET state='UNKNOWN', execution_id=$7, updated_at=now()
     WHERE ${SCOPE_WHERE}`,
    [...scopeValues(scope), executionId],
  );
}

/** 4xx／5xx：删除进行中记录，允许修正后用同键重试。 */
export async function abortIdempotency(db: IdempotencyDb, scope: IdempotencyScope): Promise<void> {
  await db.query(
    `DELETE FROM idempotency_record WHERE ${SCOPE_WHERE} AND state='IN_PROGRESS'`,
    scopeValues(scope),
  );
}

function errorBody(req: FastifyRequest, code: string, message: string, extra: Record<string, unknown> = {}) {
  return { error: { code, message, requestId: String((req as any).id ?? 'idempotency'), ...extra } };
}

/**
 * 001 资产前缀 PEP 钩子（preHandler）。非资产路由直接放行，交回 v1.ts 的旧全局钩子。
 * 返回 handler 以便在 registerV1 内按 pool 绑定。
 */
export function assetIdempotencyPreHandler(db: IdempotencyDb) {
  return async (req: FastifyRequest, reply: FastifyReply): Promise<unknown> => {
    if (req.method !== 'POST' || !isAssetRoute(req)) return;
    const key = idempotencyKeyOf(req);
    if (!key) return;

    const built = buildIdempotencyScope(req, key);
    if ('error' in built) {
      return reply.code(400).send(errorBody(req, built.error, 'the matched route has no registered template; idempotency scope cannot be derived'));
    }
    const scope = built.scope;
    let begun: BeginOutcome;
    try {
      begun = await beginIdempotency(db, scope);
    } catch (error: any) {
      (req as any).log?.error?.({ err: error?.message ?? String(error), requestId: (req as any).id }, 'idempotency store unavailable; asset write failed closed');
      return reply.code(503).send(errorBody(req, IDEMPOTENCY_UNAVAILABLE_CODE, 'idempotency store unavailable; request was not executed'));
    }

    (req as any).assetIdempotency = { scope, handled: false };
    if (begun.outcome === 'NEW') return;
    (req as any).assetIdempotency.handled = true;

    if (begun.outcome === 'REPLAY') {
      reply.header(IDEMPOTENCY_REPLAY_HEADER, 'true');
      return reply.code(Number(begun.row?.response_status ?? 200)).send(begun.row?.response_body ?? null);
    }
    if (begun.outcome === 'IN_PROGRESS') {
      return reply.code(409).send(errorBody(req, IDEMPOTENCY_IN_PROGRESS_CODE, 'the same idempotency key is still in progress', { idempotencyKey: key }));
    }
    if (begun.outcome === 'REUSED') {
      return reply.code(409).send(errorBody(req, IDEMPOTENCY_REUSED_CODE, 'the idempotency key was already used with a different payload', { idempotencyKey: key }));
    }
    return reply.code(409).send(errorBody(req, IDEMPOTENCY_REUSED_CODE, 'legacy global idempotency keys are quarantined and never replayed', {
      idempotencyKey: key, legacyState: LEGACY_QUARANTINED,
    }));
  };
}

export function assetIdempotencyOnSend(db: IdempotencyDb) {
  return async (req: FastifyRequest, reply: FastifyReply, payload: unknown): Promise<unknown> => {
    const state = (req as any).assetIdempotency as { scope: IdempotencyScope; handled: boolean } | undefined;
    if (!state || state.handled || req.method !== 'POST' || !isAssetRoute(req)) return payload;
    const status = Number(reply.statusCode ?? reply.raw?.statusCode ?? 200);
    try {
      if (status >= 200 && status < 300) {
        let body = payload;
        if (typeof payload === 'string') {
          try { body = JSON.parse(payload); } catch { /* non-JSON asset payload; store verbatim */ }
        }
        await completeIdempotency(db, state.scope, status, body);
      } else {
        await abortIdempotency(db, state.scope);
      }
    } catch (error: any) {
      // 业务已提交，不能因幂等记账失败回滚响应；记录错误供对账。
      (req as any).log?.error?.({ err: error?.message ?? String(error), requestId: (req as any).id }, 'idempotency record update failed');
    }
    return payload;
  };
}
