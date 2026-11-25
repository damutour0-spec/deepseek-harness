/**
 * SEC-ADR-09 IdempotencyRecord（六段键）基座 + 001 资产前缀适配。
 *
 * 所有权（X-5 / P0-2，li 2026-11-16）：
 *   - 003 拥有统一幂等键语义：唯一键严格为
 *     (tenant_id, actor_kind, actor_id, method, route_template, idempotency_key)，
 *     requestHash 独立比较、不进入唯一键；同键同载荷返回首响应，进行中 409，异载荷 409。
 *   - 001 只适配 `/api/v1/assets*`（含扩展的 PATCH 元数据）与 S1 新增的 `/api/v1/asset-shares`，
 *     使用本文件的 canonical 记录（与旧全局键空间隔离）。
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
/**
 * S1：资产域写路由前缀。`/api/v1/asset-shares` 与 `/api/v1/assets*` 同为资产授权族，
 * 必须共用 canonical 六段键，不能落回 legacy `request_idempotency` 全局键空间。
 */
export const ASSET_IDEMPOTENCY_PREFIXES = Object.freeze([
  ASSET_IDEMPOTENCY_PREFIX,
  '/api/v1/asset-shares',
  // resolveRoleClosure 生产端：让 POST /api/v1/asset-versions/batch-consume-check 走六段键，而不是旧全局钩子。
  '/api/v1/asset-versions',
  // P1-3 Knowledge 写路由（版本/Index Build verify/publish/deprecate）：与资产族同一 canonical 六段键语义，
  // 避免落到 v1.ts 的旧全局 request_idempotency（该缓存不比较 payload，会把「同键异事实」错误回放为 200）。
  // 契约：docs/contracts/phase2-p1-knowledge-model.md §8；实现注记见 docs/contracts/phase2-p1-knowledge-implementation-notes.md。
  '/api/v1/knowledge',
] as const);
/** 资产域写方法：POST 创建 + PATCH 元数据（revision 乐观锁与幂等键并用）。 */
export const ASSET_IDEMPOTENT_METHODS = Object.freeze(['POST', 'PATCH'] as const);
export const IDEMPOTENCY_RECORD_TABLE = 'idempotency_record';
/**
 * 状态词表（EAAGP-003 S0 D-06，li 2026-11-17 拍板 expand）：
 *   目标 5 值 `IN_PROGRESS / SUCCEEDED / FAILED_RETRYABLE / FAILED_FINAL / UNKNOWN`；
 *   一期 `FAILED` 保留为只读兼容值（DB CHECK 仍接受，代码不再新写）。
 *   `FAILED_RETRYABLE`：上次在成功落库前中断，可用同键重试；
 *   `FAILED_FINAL`：确定性失败／历史键隔离，重放首响应，不重新执行。
 */
export const IDEMPOTENCY_STATES = ['IN_PROGRESS', 'SUCCEEDED', 'FAILED_RETRYABLE', 'FAILED_FINAL', 'UNKNOWN'] as const;
/** 只读兼容值（DB CHECK 同值；不新写）。 */
export const IDEMPOTENCY_STATES_READ_ONLY_LEGACY = ['FAILED'] as const;
/** DB CHECK 允许值 = 目标 5 值 + 一期兼容值（migration-v34-sec-idempotency-expand.sql 同值）。 */
export const IDEMPOTENCY_STATES_DB = [...IDEMPOTENCY_STATES, ...IDEMPOTENCY_STATES_READ_ONLY_LEGACY] as const;
export const IDEMPOTENCY_STATE_CHECK = `state IN (${IDEMPOTENCY_STATES_DB.map((state) => `'${state}'`).join(',')})`;
export const LEGACY_QUARANTINED = 'LEGACY_QUARANTINED';
/** legacy_state 的目标值：不再允许 NULL（D-06 拍板）。 */
export const NOT_LEGACY = 'NOT_LEGACY';
/** 记录保留期（D-06：expiresAt 必须有写入）；环境变量 IDEMPOTENCY_RECORD_TTL_MS 覆盖。 */
export const IDEMPOTENCY_RECORD_TTL_MS = 24 * 60 * 60 * 1000;
export const IDEMPOTENCY_REPLAY_HEADER = 'x-idempotency-replayed';
export const IDEMPOTENCY_IN_PROGRESS_CODE = 'IDEMPOTENCY_IN_PROGRESS';
export const IDEMPOTENCY_REUSED_CODE = 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD';
export const IDEMPOTENCY_UNAVAILABLE_CODE = 'IDEMPOTENCY_UNAVAILABLE';
export const IDEMPOTENCY_ROUTE_TEMPLATE_CODE = 'IDEMPOTENCY_ROUTE_TEMPLATE_UNRESOLVED';
/** FAILED_FINAL 且无首响应的确定性拒绝（重放不重新执行）。 */
export const IDEMPOTENCY_FINAL_FAILURE_CODE = 'IDEMPOTENCY_FINAL_FAILURE';

/** 记录保留期：参数 > 环境变量 > 24h。 */
export function idempotencyRecordTtlMs(override?: number): number {
  if (typeof override === 'number' && Number.isFinite(override) && override > 0) return override;
  const raw = Number(process.env.IDEMPOTENCY_RECORD_TTL_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : IDEMPOTENCY_RECORD_TTL_MS;
}

/** `responseBodyRef`：一期正文内联在 `response_body`，引用按主键稳定生成（D-06 的 expand 列）。 */
export const responseBodyRefSql = (idExpression: string) => `'idempotency_record:' || ${idExpression}::text`;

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
  | { outcome: 'LEGACY_QUARANTINED'; row: any }
  | { outcome: 'FAILED_FINAL'; row: any };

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
  return ASSET_IDEMPOTENCY_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

function isAssetWriteMethod(method: string | undefined): boolean {
  return ASSET_IDEMPOTENT_METHODS.includes(String(method ?? '').toUpperCase() as (typeof ASSET_IDEMPOTENT_METHODS)[number]);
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
  // D-06：历史键隔离是终态失败（FAILED_FINAL），永不用同键重试或回放旧响应。
  const inserted = await db.query(
    `INSERT INTO idempotency_record
       (tenant_id, actor_kind, actor_id, method, route_template, idempotency_key, request_hash, state, legacy_state, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'FAILED_FINAL',$8,$9)
     ON CONFLICT ON CONSTRAINT idempotency_record_scope_key DO UPDATE
       SET legacy_state=EXCLUDED.legacy_state, updated_at=now()
     RETURNING *`,
    [...scopeValues(scope), scope.requestHash, LEGACY_QUARANTINED, new Date(Date.now() + idempotencyRecordTtlMs()).toISOString()],
  );
  return { outcome: 'LEGACY_QUARANTINED', row: inserted.rows[0] };
}

export async function beginIdempotency(db: IdempotencyDb, scope: IdempotencyScope): Promise<BeginOutcome> {
  const legacy = await quarantineLegacyKey(db, scope);
  if (legacy.outcome === 'LEGACY_QUARANTINED') return legacy;

  const expiresAt = new Date(Date.now() + idempotencyRecordTtlMs()).toISOString();
  const inserted = await db.query(
    `INSERT INTO idempotency_record
       (tenant_id, actor_kind, actor_id, method, route_template, idempotency_key, request_hash, state, legacy_state, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'IN_PROGRESS',$8,$9)
     ON CONFLICT ON CONSTRAINT idempotency_record_scope_key DO NOTHING
     RETURNING *`,
    [...scopeValues(scope), scope.requestHash, NOT_LEGACY, expiresAt],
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
  // FAILED_FINAL：确定性失败。有首响应就回放（不重新执行）；没有就 409 终态失败。
  if (existing.state === 'FAILED_FINAL') {
    return existing.response_status === null || existing.response_status === undefined
      ? { outcome: 'FAILED_FINAL', row: existing }
      : { outcome: 'REPLAY', row: existing };
  }

  // FAILED（一期兼容值）／FAILED_RETRYABLE：上次成功落库前中断；允许同键重试，刷新为进行中。
  const retried = await db.query(
    `UPDATE idempotency_record
       SET state='IN_PROGRESS', response_status=NULL, response_body=NULL, response_body_ref=NULL, response_digest=NULL,
           expires_at=$7, updated_at=now()
     WHERE ${SCOPE_WHERE}
     RETURNING *`,
    [...scopeValues(scope), expiresAt],
  );
  return { outcome: 'NEW', row: retried.rows[0] ?? existing };
}

export async function completeIdempotency(
  db: IdempotencyDb,
  scope: IdempotencyScope,
  status: number,
  body: unknown,
): Promise<void> {
  // D-06：response_body_ref 与 response_body 同步写；expiresAt 建立时已写入（重试刷新）。
  await db.query(
    `UPDATE idempotency_record
       SET state='SUCCEEDED', response_status=$7, response_body=$8::jsonb, response_body_ref=${responseBodyRefSql('id')}, response_digest=$9, updated_at=now()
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
    if (!isAssetWriteMethod(req.method) || !isAssetRoute(req)) return;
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
    if (begun.outcome === 'FAILED_FINAL') {
      // D-06：确定性失败不重新执行；没有首响应时返回终态失败（仍用 409，不伪装可重试）。
      return reply.code(409).send(errorBody(req, IDEMPOTENCY_FINAL_FAILURE_CODE, 'the idempotency key is bound to a final failure; the request will not be re-executed', {
        idempotencyKey: key,
      }));
    }
    return reply.code(409).send(errorBody(req, IDEMPOTENCY_REUSED_CODE, 'legacy global idempotency keys are quarantined and never replayed', {
      idempotencyKey: key, legacyState: LEGACY_QUARANTINED,
    }));
  };
}

export function assetIdempotencyOnSend(db: IdempotencyDb) {
  return async (req: FastifyRequest, reply: FastifyReply, payload: unknown): Promise<unknown> => {
    const state = (req as any).assetIdempotency as { scope: IdempotencyScope; handled: boolean } | undefined;
    if (!state || state.handled || !isAssetWriteMethod(req.method) || !isAssetRoute(req)) return payload;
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
