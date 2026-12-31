/**
 * PR-B Phase 1（OQ-04 / OQ-05 / B-02 / B-06 / B-08）：/pad 工位扫码页后端路由。
 *
 * 路由清单：
 *   - POST /api/v1/pad/session               ：真人企微 SSO（mfg-console）降权换票为 mfg_pad_ro（Path=/api/v1/pad; SameSite=Strict）并主动清理 mfg_token
 *   - GET  /api/v1/pad/session               ：查询当前工位会话（校验 8h 硬上限 / 30m 空闲 / 登出 / 离职撤销）
 *   - POST /api/v1/pad/logout                ：撤销 pad_session 并清除 mfg_pad_ro Cookie
 *   - POST /api/v1/pad/qr-tokens             ：B 类 Signed QR 唯一受权签发口（仅 mfg-console admin/tenant-admin/line-supervisor 或登记 mTLS MES；严禁 mfg-pad-ro）
 *   - POST /api/v1/pad/station-queries/execute：纯只读确定性查询（CSRF 三重防线 + 频控 + Idempotency-Key + 进程内只读 Facade + auditTrace）
 */
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import {
  cookieSecureSuffix,
  HUMAN_TOKEN_AUDIENCES,
  HUMAN_TOKEN_COOKIES,
  issueToken,
  type CookieRequestLike,
} from '../auth-tokens.js';
import { digestContent } from '../compiler.js';
import { PAD_STATION_ROLES } from '../console-role-gate.js';
import {
  createBuiltinReadOnlyFacade,
  ReadOnlyFacadeError,
  type DeterministicStationDagPort,
  type ReadOnlyFacadeDeps,
} from '../readonly-facade.js';
import {
  routeActor,
  routeRequestId,
  writeRouteAudit,
} from '../route-security.js';
import {
  isPadEnabled,
  isPadWorkstationEnhancedEnabled,
  loadPadQrMesServices,
  loadPadQrSigningKey,
  loadPadQrTrustedPublicKeys,
  PAD_IDEMPOTENCY_TTL_SECONDS,
  PAD_RATE_LIMIT_PER_MIN,
  PAD_SESSION_IDLE_TIMEOUT_SECONDS,
  PAD_SESSION_MAX_TTL_SECONDS,
} from './config.js';
import {
  consumePadQrJtiAtomically,
  signPadQrToken,
  validateSafeProductOrBatch,
  validateSafeStationId,
  validateSafeWorkOrderNo,
  verifyPadQrToken,
} from './qr.js';
import {
  PAD_RESULT_SCHEMA_VERSION,
  type PadQueryKind,
  type PadStationQueryRequest,
  type PadStationQueryResponse,
} from './types.js';

const QR_ISSUER_ROLES = new Set(['admin', 'tenant-admin', 'line-supervisor']);
const PAD_ROLES_SET = new Set(PAD_STATION_ROLES.map((r) => r.toLowerCase()));
const ALLOWED_QUERY_KINDS = new Set<PadQueryKind>(['kitting_check', 'rework_history', 'work_order_kitting_rework']);
const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9._:-]{8,128}$/;

export interface RegisterPadRoutesOptions {
  facade?: DeterministicStationDagPort;
  facadeDeps?: Partial<ReadOnlyFacadeDeps>;
  nowMs?: () => number;
}

function normalizedRolesOf(auth: any): string[] {
  return Array.isArray(auth?.roles)
    ? auth.roles.filter((r: unknown): r is string => typeof r === 'string' && Boolean(r.trim())).map((r: string) => r.trim().toLowerCase())
    : [];
}

/** P1-1 & Phase 2：统一使用 cookieSecureSuffix（兼看 NODE_ENV/DEPLOYMENT_ENV 与 HTTPS 反代，默认 Secure）。 */
export function padCookieSecureSuffix(
  env: Record<string, string | undefined> = process.env,
  req?: CookieRequestLike,
): string {
  return cookieSecureSuffix(env, req);
}

function checkPadCsrf(req: FastifyRequest): { ok: boolean; reason: string | null } {
  const xrw = String(req.headers['x-requested-with'] ?? '').trim();
  if (xrw !== 'eaagp-pad') {
    return { ok: false, reason: 'CSRF_MISSING_REQUESTED_WITH' };
  }
  const secFetchSite = String(req.headers['sec-fetch-site'] ?? '').trim().toLowerCase();
  if (secFetchSite === 'cross-site') {
    return { ok: false, reason: 'CSRF_CROSS_SITE_FETCH' };
  }
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (origin) {
    const allowedOrigin = String(process.env.PAD_PUBLIC_ORIGIN ?? process.env.CONSOLE_PUBLIC_ORIGIN ?? '').trim();
    if (allowedOrigin) {
      try {
        if (new URL(origin).origin !== new URL(allowedOrigin).origin) {
          return { ok: false, reason: 'CSRF_ORIGIN_MISMATCH' };
        }
      } catch {
        return { ok: false, reason: 'CSRF_ORIGIN_INVALID' };
      }
    } else {
      const host = String(req.headers.host ?? '').trim();
      try {
        const parsedOrigin = new URL(origin);
        if (host && parsedOrigin.host !== host) {
          return { ok: false, reason: 'CSRF_ORIGIN_HOST_MISMATCH' };
        }
      } catch {
        return { ok: false, reason: 'CSRF_ORIGIN_INVALID' };
      }
    }
  }
  return { ok: true, reason: null };
}

async function loadAndValidatePadSession(
  pool: Pool,
  auth: any,
  nowMs: number,
  touchActive: boolean,
): Promise<
  | { ok: true; session: { sessionId: string; userId: string; tenantId: string; stationId: string; expiresAt: string } }
  | { ok: false; status: number; code: string; message: string }
> {
  const sessionId = typeof auth?.padSessionId === 'string' ? auth.padSessionId : '';
  const userId = typeof auth?.userId === 'string' ? auth.userId : '';
  const tenantId = typeof auth?.defaultTenantId === 'string' ? auth.defaultTenantId : '';
  const stationId = typeof auth?.stationId === 'string' ? auth.stationId : '';
  if (!sessionId || !userId || !tenantId || !stationId) {
    return { ok: false, status: 401, code: 'PAD_SESSION_INVALID', message: 'pad session context is missing' };
  }

  const { rows } = await pool.query(
    `SELECT session_id, user_id, tenant_id, station_id, issued_at, last_active_at, expires_at, revoked_at
       FROM pad_session
      WHERE session_id=$1`,
    [sessionId],
  );
  const row = rows[0] as {
    session_id: string;
    user_id: string;
    tenant_id: string;
    station_id: string;
    last_active_at: string | Date;
    expires_at: string | Date;
    revoked_at: string | Date | null;
  } | undefined;
  if (!row || row.user_id !== userId || row.tenant_id !== tenantId || row.station_id !== stationId) {
    return { ok: false, status: 401, code: 'PAD_SESSION_NOT_FOUND', message: 'pad session not found' };
  }
  if (row.revoked_at) {
    return { ok: false, status: 401, code: 'PAD_SESSION_REVOKED', message: 'pad session has been revoked' };
  }
  const expiresMs = new Date(row.expires_at).getTime();
  if (!Number.isFinite(expiresMs) || nowMs >= expiresMs) {
    return { ok: false, status: 401, code: 'PAD_SESSION_EXPIRED', message: 'pad session 8h hard limit expired' };
  }
  const lastActiveMs = new Date(row.last_active_at).getTime();
  if (!Number.isFinite(lastActiveMs) || nowMs - lastActiveMs > PAD_SESSION_IDLE_TIMEOUT_SECONDS * 1000) {
    return { ok: false, status: 401, code: 'PAD_SESSION_IDLE_EXPIRED', message: 'pad session idle timeout (30m) exceeded' };
  }

  if (touchActive) {
    await pool.query('UPDATE pad_session SET last_active_at=$2::timestamptz WHERE session_id=$1', [
      sessionId,
      new Date(nowMs).toISOString(),
    ]);
  }
  return {
    ok: true,
    session: {
      sessionId: row.session_id,
      userId: row.user_id,
      tenantId: row.tenant_id,
      stationId: row.station_id,
      expiresAt: new Date(expiresMs).toISOString(),
    },
  };
}

export function registerPadRoutes(
  app: FastifyInstance,
  pool: Pool,
  options: RegisterPadRoutesOptions = {},
): void {
  const nowMsFn = options.nowMs ?? (() => Date.now());
  const rateBuckets = new Map<string, { windowStart: number; count: number }>();

  let lazyFacade: DeterministicStationDagPort | null = options.facade ?? null;
  function getFacade(): DeterministicStationDagPort {
    if (!lazyFacade) {
      lazyFacade = createBuiltinReadOnlyFacade({
        db: pool,
        ...(options.facadeDeps ?? {}),
      });
    }
    return lazyFacade;
  }

  // 1) POST /api/v1/pad/session：真人 SSO（aud=mfg-console）降权换取 mfg_pad_ro + 主动清理 mfg_token（B-08）
  app.post('/api/v1/pad/session', async (req: FastifyRequest, reply: FastifyReply) => {
    const requestId = routeRequestId(req);
    if (!isPadEnabled()) {
      return reply.code(503).send({ error: { code: 'PAD_DISABLED', message: 'pad surface is disabled', requestId } });
    }
    const auth = (req as any).auth;
    if (!auth?.userId) {
      return reply.code(401).send({ error: { code: 'AUTHENTICATION_REQUIRED', message: 'human SSO session is required', requestId } });
    }
    // Obs #9 (OQ-04)：仅允许主受众 mfg-console 真人登录态换票；生产或启用 PAD_REQUIRE_WECOM_SSO 时
    // 强制校验 token 来自企业微信 SSO（authMethod === 'wecom-sso'）且签发者与治理面一致。
    const expectedIssuer = process.env.AUTH_TOKEN_ISSUER ?? 'mfg-governance';
    if (process.env.AUTH_DISABLED !== 'true') {
      if (auth.tokenIssuer && auth.tokenIssuer !== expectedIssuer) {
        return reply.code(401).send({ error: { code: 'PAD_ISSUER_INVALID', message: 'token issuer mismatch', requestId } });
      }
      const requireWecom = process.env.DEPLOYMENT_ENV === 'production' || process.env.PAD_REQUIRE_WECOM_SSO === 'true';
      if (requireWecom && auth.authMethod !== 'wecom-sso') {
        await writeRouteAudit(pool, {
          actor: routeActor(auth),
          resource: 'pad-session:new',
          action: 'sec.membership.read',
          requestId,
          reason: 'PAD_WECOM_SSO_REQUIRED',
          allowed: false,
          dataScope: { authMethod: auth.authMethod ?? null },
        });
        return reply.code(403).send({
          error: { code: 'PAD_WECOM_SSO_REQUIRED', message: 'Phase 1 /pad requires a WeCom SSO human session', requestId },
        });
      }
    }
    const roles = normalizedRolesOf(auth);
    if (!roles.some((r) => PAD_ROLES_SET.has(r))) {
      await writeRouteAudit(pool, {
        actor: routeActor(auth),
        resource: 'pad-session:new',
        action: 'sec.membership.read',
        requestId,
        reason: 'PAD_ROLE_REQUIRED',
        allowed: false,
        dataScope: { roles },
      });
      return reply.code(403).send({ error: { code: 'PAD_ROLE_REQUIRED', message: 'pad.station.read role is required', requestId } });
    }

    const body = (req.body ?? {}) as { stationId?: unknown; tenantId?: unknown };
    const stationId = validateSafeStationId(body.stationId);
    if (!stationId) {
      return reply.code(400).send({ error: { code: 'PAD_STATION_INVALID', message: 'valid registered stationId is required', requestId } });
    }

    const tenantIds: string[] = Array.isArray(auth.tenantIds) ? auth.tenantIds : [];
    const requestedTenant = typeof body.tenantId === 'string' && body.tenantId.trim()
      ? body.tenantId.trim()
      : (typeof auth.defaultTenantId === 'string' ? auth.defaultTenantId : (tenantIds[0] ?? ''));
    if (!requestedTenant || (process.env.AUTH_DISABLED !== 'true' && !tenantIds.includes(requestedTenant))) {
      return reply.code(403).send({ error: { code: 'TENANT_MEMBERSHIP_REQUIRED', message: 'caller is not a member of target tenant', requestId } });
    }

    // OQ-05：校验 stationId 已登记且状态 active
    const station = await pool.query(
      "SELECT station_id, name, status FROM pad_station WHERE tenant_id=$1 AND station_id=$2",
      [requestedTenant, stationId],
    );
    if (!station.rows[0] || station.rows[0].status !== 'active') {
      await writeRouteAudit(pool, {
        actor: routeActor(auth),
        resource: `pad-station:${requestedTenant}:${stationId}`,
        action: 'sec.membership.read',
        requestId,
        reason: 'PAD_STATION_NOT_REGISTERED',
        allowed: false,
        dataScope: { tenantId: requestedTenant, stationId },
      });
      return reply.code(403).send({
        error: { code: 'PAD_STATION_NOT_REGISTERED', message: 'stationId is not registered or inactive in tenant', requestId },
      });
    }

    const now = nowMsFn();
    const sessionId = `pads_${randomUUID()}`;
    const issuedIso = new Date(now).toISOString();
    const expiresIso = new Date(now + PAD_SESSION_MAX_TTL_SECONDS * 1000).toISOString();

    await pool.query(
      `INSERT INTO pad_session (session_id, user_id, tenant_id, station_id, issued_at, last_active_at, expires_at)
       VALUES ($1,$2,$3,$4,$5::timestamptz,$5::timestamptz,$6::timestamptz)`,
      [sessionId, auth.userId, requestedTenant, stationId, issuedIso, expiresIso],
    );

    const padToken = issueToken(auth.userId, {
      now,
      ttlSeconds: PAD_SESSION_MAX_TTL_SECONDS,
      audience: HUMAN_TOKEN_AUDIENCES.pad,
      claims: { sid: sessionId, tid: requestedTenant, stationId },
    });

    const secure = padCookieSecureSuffix(process.env, req as any);
    // B-08 / P1-1：下发 mfg_pad_ro（默认 Secure，Path=/api/v1/pad; SameSite=Strict）并同步主动清理 Path=/ 的 mfg_token
    reply.header('set-cookie', [
      `${HUMAN_TOKEN_COOKIES.pad}=${padToken}; HttpOnly; SameSite=Strict; Path=/api/v1/pad; Max-Age=${PAD_SESSION_MAX_TTL_SECONDS}${secure}`,
      `${HUMAN_TOKEN_COOKIES.console}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`,
    ]);

    await writeRouteAudit(pool, {
      actor: routeActor(auth),
      resource: `pad-session:${sessionId}`,
      action: 'sec.membership.read',
      requestId,
      reason: 'PAD_SESSION_CREATED',
      allowed: true,
      dataScope: { tenantId: requestedTenant, stationId, sessionId },
    });

    return {
      sessionId,
      tenantId: requestedTenant,
      stationId,
      stationName: station.rows[0].name,
      userId: auth.userId,
      expiresAt: expiresIso,
      idleTimeoutSeconds: PAD_SESSION_IDLE_TIMEOUT_SECONDS,
      enhancedUxEnabled: isPadWorkstationEnhancedEnabled(),
    };
  });

  // 2) GET /api/v1/pad/session
  app.get('/api/v1/pad/session', async (req: FastifyRequest, reply: FastifyReply) => {
    const requestId = routeRequestId(req);
    if (!isPadEnabled()) {
      return reply.code(503).send({ error: { code: 'PAD_DISABLED', message: 'pad surface is disabled', requestId } });
    }
    const check = await loadAndValidatePadSession(pool, (req as any).auth, nowMsFn(), false);
    if (!check.ok) {
      return reply.code(check.status).send({ error: { code: check.code, message: check.message, requestId } });
    }
    return {
      ...check.session,
      idleTimeoutSeconds: PAD_SESSION_IDLE_TIMEOUT_SECONDS,
      enhancedUxEnabled: isPadWorkstationEnhancedEnabled(),
    };
  });

  // 3) POST /api/v1/pad/logout
  app.post('/api/v1/pad/logout', async (req: FastifyRequest, reply: FastifyReply) => {
    const requestId = routeRequestId(req);
    if (!isPadEnabled()) {
      return reply.code(503).send({ error: { code: 'PAD_DISABLED', message: 'pad surface is disabled', requestId } });
    }
    const csrf = checkPadCsrf(req);
    if (!csrf.ok) {
      return reply.code(403).send({ error: { code: 'CSRF_REJECTED', message: csrf.reason ?? 'CSRF rejected', requestId } });
    }
    const auth = (req as any).auth;
    const sessionId = typeof auth?.padSessionId === 'string' ? auth.padSessionId : '';
    if (!sessionId) {
      return reply.code(401).send({ error: { code: 'PAD_SESSION_INVALID', message: 'pad session is required', requestId } });
    }
    await pool.query('UPDATE pad_session SET revoked_at=$2::timestamptz WHERE session_id=$1 AND revoked_at IS NULL', [
      sessionId,
      new Date(nowMsFn()).toISOString(),
    ]);
    const secure = padCookieSecureSuffix(process.env, req as any);
    reply.header('set-cookie', `${HUMAN_TOKEN_COOKIES.pad}=; HttpOnly; SameSite=Strict; Path=/api/v1/pad; Max-Age=0${secure}`);
    await writeRouteAudit(pool, {
      actor: routeActor(auth),
      resource: `pad-session:${sessionId}`,
      action: 'sec.membership.read',
      requestId,
      reason: 'PAD_SESSION_LOGGED_OUT',
      allowed: true,
      dataScope: { sessionId, stationId: auth.stationId ?? null },
    });
    return { loggedOut: true, sessionId };
  });

  // 4) POST /api/v1/pad/qr-tokens：B 类 Signed QR 唯一签发口（B-06）
  app.post('/api/v1/pad/qr-tokens', async (req: FastifyRequest, reply: FastifyReply) => {
    const requestId = routeRequestId(req);
    if (!isPadEnabled()) {
      return reply.code(503).send({ error: { code: 'PAD_DISABLED', message: 'pad surface is disabled', requestId } });
    }
    const auth = (req as any).auth ?? {};
    const body = (req.body ?? {}) as {
      tenantId?: unknown;
      stationId?: unknown;
      queryKind?: unknown;
      workOrderNo?: unknown;
      productNo?: unknown;
      batch?: unknown;
      ttlSeconds?: unknown;
    };

    const stationId = validateSafeStationId(body.stationId);
    const queryKind = typeof body.queryKind === 'string' ? (body.queryKind.trim() as PadQueryKind) : ('' as PadQueryKind);
    if (!stationId || !ALLOWED_QUERY_KINDS.has(queryKind)) {
      return reply.code(400).send({ error: { code: 'PAD_QR_ISSUE_INVALID', message: 'valid stationId and queryKind are required', requestId } });
    }

    let targetTenant = typeof body.tenantId === 'string' ? body.tenantId.trim() : '';
    let issuerKind: 'human' | 'service' = 'human';

    if (auth.serviceId) {
      issuerKind = 'service';
      const mesServices = loadPadQrMesServices();
      const allowedTenants = mesServices[String(auth.serviceId)] ?? [];
      if (!targetTenant || !allowedTenants.includes(targetTenant)) {
        await writeRouteAudit(pool, {
          actor: routeActor(auth),
          resource: `pad-qr:${targetTenant || 'unknown'}:${stationId}`,
          action: 'sec.lease.issue',
          requestId,
          reason: 'PAD_QR_SERVICE_TENANT_DENIED',
          allowed: false,
          dataScope: { serviceId: auth.serviceId, targetTenant, stationId },
        });
        return reply.code(403).send({ error: { code: 'PAD_QR_ISSUER_FORBIDDEN', message: 'service not authorized for target tenant', requestId } });
      }
    } else if (auth.userId) {
      // 严禁把普通 pad token 用于签发（B-06/B-08）
      if (auth.tokenAudience === HUMAN_TOKEN_AUDIENCES.pad || auth.tokenAudience === HUMAN_TOKEN_AUDIENCES.embed) {
        return reply.code(403).send({ error: { code: 'PAD_QR_ISSUER_FORBIDDEN', message: 'pad/embed audience token cannot issue QR tokens', requestId } });
      }
      const roles = normalizedRolesOf(auth);
      const isAuthorizedIssuer = roles.some((r) => QR_ISSUER_ROLES.has(r));
      const callerTenants: string[] = Array.isArray(auth.tenantIds) ? auth.tenantIds : [];
      if (!targetTenant) targetTenant = String(auth.defaultTenantId ?? callerTenants[0] ?? '');
      const isPlatformAdmin = roles.includes('admin');
      if (!isAuthorizedIssuer || !targetTenant || (!isPlatformAdmin && !callerTenants.includes(targetTenant))) {
        await writeRouteAudit(pool, {
          actor: routeActor(auth),
          resource: `pad-qr:${targetTenant || 'unknown'}:${stationId}`,
          action: 'sec.lease.issue',
          requestId,
          reason: 'PAD_QR_ISSUER_FORBIDDEN',
          allowed: false,
          dataScope: { roles, targetTenant, stationId },
        });
        return reply.code(403).send({ error: { code: 'PAD_QR_ISSUER_FORBIDDEN', message: 'admin, tenant-admin, or line-supervisor role in target tenant is required', requestId } });
      }
    } else {
      return reply.code(401).send({ error: { code: 'AUTHENTICATION_REQUIRED', message: 'authentication required', requestId } });
    }

    // 强制校验工位在目标租户已登记且 active
    const station = await pool.query(
      'SELECT station_id, status FROM pad_station WHERE tenant_id=$1 AND station_id=$2',
      [targetTenant, stationId],
    );
    if (!station.rows[0] || station.rows[0].status !== 'active') {
      return reply.code(404).send({ error: { code: 'PAD_STATION_NOT_FOUND', message: 'active station not found in tenant', requestId } });
    }

    let signingKey;
    try {
      signingKey = loadPadQrSigningKey();
    } catch {
      return reply.code(503).send({ error: { code: 'PAD_QR_KEY_UNAVAILABLE', message: 'QR signing key not configured', requestId } });
    }

    let signed;
    try {
      signed = signPadQrToken({
        tenantId: targetTenant,
        stationId,
        queryKind,
        workOrderNo: typeof body.workOrderNo === 'string' ? body.workOrderNo : undefined,
        productNo: typeof body.productNo === 'string' ? body.productNo : undefined,
        batch: typeof body.batch === 'string' ? body.batch : undefined,
        ttlSeconds: typeof body.ttlSeconds === 'number' ? body.ttlSeconds : undefined,
        signingKey,
        nowMs: nowMsFn(),
      });
    } catch (error) {
      const code = error instanceof Error ? error.message : 'PAD_QR_ISSUE_INVALID';
      return reply.code(400).send({ error: { code, message: 'invalid QR token parameters', requestId } });
    }

    // 写 authorization_decisions + authz_log（不落明文 QR token，闭环 B-06 / E1-PAD-05）
    const decisionId = `ad_padqr_${digestContent({ jti: signed.payload.jti, requestId }).slice('sha256:'.length, 'sha256:'.length + 32)}`;
    try {
      await pool.query(
        `INSERT INTO authorization_decisions
           (id, subject, resource, action, environment, policy_version, decision, reason, decided_at,
            tenant_id, subject_kind, request_id, policy_digest, request_hash, resource_digest, filter_scope, obligations)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now(),$9,$10,$11,$12,$13,$14,NULL,$15)
         ON CONFLICT (id) DO NOTHING`,
        [
          decisionId,
          routeActor(auth),
          `pad-station:${targetTenant}:${stationId}`,
          'sec.lease.issue',
          JSON.stringify({
            source: 'pad.qr.issue',
            jti: signed.payload.jti,
            kid: signed.payload.kid,
            stationId,
            requestId,
            runtimeActor: null,
          }),
          'pad-qr-v1',
          'PERMIT',
          'PAD_QR_ISSUED',
          targetTenant,
          issuerKind,
          requestId,
          null,
          digestContent({ targetTenant, stationId, queryKind, jti: signed.payload.jti }),
          digestContent({ targetTenant, stationId }),
          JSON.stringify({ approvalRequired: false }),
        ],
      );
      const audited = await writeRouteAudit(pool, {
        actor: routeActor(auth),
        resource: `pad-station:${targetTenant}:${stationId}`,
        action: 'sec.lease.issue',
        requestId,
        reason: 'PAD_QR_ISSUED',
        allowed: true,
        dataScope: {
          jti: signed.payload.jti,
          kid: signed.payload.kid,
          tenantId: targetTenant,
          stationId,
          queryKind,
          oneTime: true,
        },
      });
      if (!audited) {
        return reply.code(503).send({ error: { code: 'AUTHORIZATION_UNAVAILABLE', message: 'audit persistence unavailable', requestId } });
      }
    } catch {
      return reply.code(503).send({ error: { code: 'AUTHORIZATION_UNAVAILABLE', message: 'decision/audit persistence unavailable', requestId } });
    }

    return {
      qrToken: signed.qrToken,
      jti: signed.payload.jti,
      kid: signed.payload.kid,
      stationId,
      tenantId: targetTenant,
      oneTime: true,
      expiresAt: new Date(signed.payload.exp * 1000).toISOString(),
      decisionId,
    };
  });

  // 5) POST /api/v1/pad/station-queries/execute：纯只读确定性工位直跑（B-02 / B-06）
  app.post('/api/v1/pad/station-queries/execute', async (req: FastifyRequest, reply: FastifyReply) => {
    const started = Date.now();
    const requestId = routeRequestId(req);
    if (!isPadEnabled()) {
      return reply.code(503).send({ error: { code: 'PAD_DISABLED', message: 'pad surface is disabled', requestId } });
    }

    // CSRF 三重防线（SameSite=Strict + Origin/Sec-Fetch-Site + X-Requested-With: eaagp-pad）
    const csrf = checkPadCsrf(req);
    if (!csrf.ok) {
      return reply.code(403).send({ error: { code: 'CSRF_REJECTED', message: csrf.reason ?? 'CSRF check failed', requestId } });
    }

    const now = nowMsFn();
    const auth = (req as any).auth;
    const sessionCheck = await loadAndValidatePadSession(pool, auth, now, true);
    if (!sessionCheck.ok) {
      return reply.code(sessionCheck.status).send({ error: { code: sessionCheck.code, message: sessionCheck.message, requestId } });
    }
    const session = sessionCheck.session;

    // 频控：30 req/min per (tenantId, userId, stationId)
    const rateKey = `${session.tenantId}:${session.userId}:${session.stationId}`;
    const bucket = rateBuckets.get(rateKey);
    if (!bucket || now - bucket.windowStart >= 60_000) {
      rateBuckets.set(rateKey, { windowStart: now, count: 1 });
    } else {
      bucket.count += 1;
      if (bucket.count > PAD_RATE_LIMIT_PER_MIN) {
        return reply.code(429).send({ error: { code: 'PAD_RATE_LIMITED', message: 'station query rate limit exceeded', requestId } });
      }
    }

    const body = (req.body ?? {}) as Partial<PadStationQueryRequest>;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return reply.code(400).send({ error: { code: 'PAD_INPUT_INVALID', message: 'request body must be an object', requestId } });
    }

    // stationId 若传入必须与 pad_session.stationId 精确一致（B-06 / E1-PAD-04）
    if (body.stationId !== undefined && body.stationId !== null && String(body.stationId).trim() !== '') {
      if (String(body.stationId).trim() !== session.stationId) {
        await writeRouteAudit(pool, {
          actor: routeActor(auth),
          resource: `pad-station:${session.tenantId}:${session.stationId}`,
          action: 'run.tool.invoke',
          requestId,
          reason: 'PAD_STATION_MISMATCH',
          allowed: false,
          dataScope: { sessionStationId: session.stationId, requestedStationId: String(body.stationId).slice(0, 64) },
        });
        return reply.code(403).send({
          error: { code: 'PAD_STATION_MISMATCH', message: 'stationId does not match bound pad session', requestId },
        });
      }
    }

    const scanSource = body.scanSource;
    if (scanSource !== 'physical_barcode' && scanSource !== 'signed_qr' && scanSource !== 'manual_input') {
      return reply.code(400).send({ error: { code: 'PAD_INPUT_INVALID', message: 'invalid scanSource', requestId } });
    }

    // Idempotency-Key 检查（同 key + 同参数 30s 内返回缓存；同 key + 异参数返回 409 IDEMPOTENT_CONFLICT）
    const rawIdemKey = req.headers['idempotency-key'];
    const idempotencyKey = typeof rawIdemKey === 'string' && rawIdemKey.trim() ? rawIdemKey.trim() : null;
    if (idempotencyKey && !IDEMPOTENCY_KEY_RE.test(idempotencyKey)) {
      return reply.code(400).send({ error: { code: 'IDEMPOTENCY_KEY_INVALID', message: 'invalid Idempotency-Key format', requestId } });
    }
    const requestHash = digestContent({
      queryKind: body.queryKind ?? null,
      scanSource,
      signedQrToken: body.signedQrToken ?? null,
      workOrderNo: body.workOrderNo ?? null,
      productNo: body.productNo ?? null,
      batch: body.batch ?? null,
      stationId: session.stationId,
    });

    if (idempotencyKey) {
      const cached = await pool.query(
        `SELECT request_hash, response_json
           FROM pad_query_replay_cache
          WHERE tenant_id=$1 AND user_id=$2 AND station_id=$3 AND idempotency_key=$4 AND expires_at > $5::timestamptz`,
        [session.tenantId, session.userId, session.stationId, idempotencyKey, new Date(now).toISOString()],
      );
      if (cached.rows[0]) {
        if (String(cached.rows[0].request_hash) !== String(requestHash)) {
          return reply.code(409).send({
            error: { code: 'IDEMPOTENT_CONFLICT', message: 'Idempotency-Key reused with different parameters', requestId },
          });
        }
        return cached.rows[0].response_json;
      }
    }

    let queryKind: PadQueryKind;
    let workOrderNo: string | undefined;
    let productNo: string | undefined;
    let batch: string | undefined;

    if (scanSource === 'signed_qr') {
      let trustedKeys;
      try {
        trustedKeys = loadPadQrTrustedPublicKeys();
      } catch {
        return reply.code(503).send({ error: { code: 'PAD_QR_KEY_UNAVAILABLE', message: 'trusted QR public keys not configured', requestId } });
      }
      const verified = verifyPadQrToken(String(body.signedQrToken ?? ''), {
        trustedKeys,
        expectedTenantId: session.tenantId,
        expectedStationId: session.stationId,
        nowMs: now,
      });
      if (!verified.valid || !verified.payload) {
        await writeRouteAudit(pool, {
          actor: routeActor(auth),
          resource: `pad-station:${session.tenantId}:${session.stationId}`,
          action: 'run.tool.invoke',
          requestId,
          reason: verified.code ?? 'PAD_QR_INVALID',
          allowed: false,
          dataScope: { stationId: session.stationId, jti: verified.payload?.jti ?? null },
        });
        return reply.code(verified.status).send({
          error: { code: verified.code ?? 'PAD_QR_INVALID', message: verified.message ?? 'invalid signed QR', requestId },
        });
      }

      // 在调用下游 ERP/QMS 之前原子消费 jti（并发重放 -> 409 PAD_QR_REPLAYED；下游失败不回退 jti）
      const consumption = await consumePadQrJtiAtomically(pool, {
        jti: verified.payload.jti,
        tenantId: session.tenantId,
        stationId: session.stationId,
        consumedBy: session.userId,
        expSec: verified.payload.exp,
      });
      if (!consumption.consumed) {
        await writeRouteAudit(pool, {
          actor: routeActor(auth),
          resource: `pad-station:${session.tenantId}:${session.stationId}`,
          action: 'run.tool.invoke',
          requestId,
          reason: 'PAD_QR_REPLAYED',
          allowed: false,
          dataScope: { stationId: session.stationId, jti: verified.payload.jti },
        });
        return reply.code(409).send({
          error: { code: 'PAD_QR_REPLAYED', message: 'signed QR token has already been consumed', requestId },
        });
      }

      queryKind = verified.payload.queryKind;
      workOrderNo = verified.payload.workOrderNo;
      productNo = verified.payload.productNo;
      batch = verified.payload.batch;
    } else {
      if (typeof body.queryKind !== 'string' || !ALLOWED_QUERY_KINDS.has(body.queryKind as PadQueryKind)) {
        return reply.code(400).send({ error: { code: 'PAD_INPUT_INVALID', message: 'invalid queryKind', requestId } });
      }
      queryKind = body.queryKind as PadQueryKind;
      if (body.workOrderNo !== undefined && body.workOrderNo !== '') {
        const validWo = validateSafeWorkOrderNo(body.workOrderNo);
        if (!validWo) {
          return reply.code(400).send({ error: { code: 'PAD_INPUT_INVALID', message: 'workOrderNo failed conservative barcode validation', requestId } });
        }
        workOrderNo = validWo;
      }
      if (body.productNo !== undefined && body.productNo !== '') {
        const validProd = validateSafeProductOrBatch(body.productNo);
        if (!validProd) {
          return reply.code(400).send({ error: { code: 'PAD_INPUT_INVALID', message: 'productNo failed conservative barcode validation', requestId } });
        }
        productNo = validProd;
      }
      if (body.batch !== undefined && body.batch !== '') {
        const validBatch = validateSafeProductOrBatch(body.batch);
        if (!validBatch) {
          return reply.code(400).send({ error: { code: 'PAD_INPUT_INVALID', message: 'batch failed conservative barcode validation', requestId } });
        }
        batch = validBatch;
      }
      if ((queryKind === 'kitting_check' || queryKind === 'work_order_kitting_rework') && !workOrderNo) {
        return reply.code(400).send({ error: { code: 'PAD_INPUT_INVALID', message: 'workOrderNo is required', requestId } });
      }
      if (queryKind === 'rework_history' && !productNo) {
        return reply.code(400).send({ error: { code: 'PAD_INPUT_INVALID', message: 'productNo is required', requestId } });
      }
    }

    const facade = getFacade();
    const routeDecisionId = (req as any).routePep?.decision?.decisionId ?? null;
    try {
      const result = await facade.execute({
        queryKind,
        principal: {
          userId: session.userId,
          tenantId: session.tenantId,
          roles: normalizedRolesOf(auth),
        },
        requestId,
        stationId: session.stationId,
        workOrderNo,
        productNo,
        batch,
      });

      const response: PadStationQueryResponse = {
        schemaVersion: PAD_RESULT_SCHEMA_VERSION,
        requestId,
        stationId: session.stationId,
        executionEngine: facade.engine,
        durationMs: Date.now() - started,
        sources: result.sources,
        status: result.status,
        degradedReasons: result.degradedReasons,
        kitting: result.kitting,
        rework: result.rework,
        auditTrace: {
          requestId,
          routeDecisionId,
          runtimeActor: null,
          toolDecisions: result.toolDecisions,
        },
      };

      if (idempotencyKey) {
        const expiresAt = new Date(now + PAD_IDEMPOTENCY_TTL_SECONDS * 1000).toISOString();
        await pool.query(
          `INSERT INTO pad_query_replay_cache
             (tenant_id, user_id, station_id, idempotency_key, request_hash, response_json, expires_at)
           VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::timestamptz)
           ON CONFLICT (tenant_id, user_id, station_id, idempotency_key) DO UPDATE
             SET request_hash=EXCLUDED.request_hash, response_json=EXCLUDED.response_json, expires_at=EXCLUDED.expires_at`,
          [session.tenantId, session.userId, session.stationId, idempotencyKey, requestHash, JSON.stringify(response), expiresAt],
        ).catch(() => {});
      }

      return response;
    } catch (error) {
      if (error instanceof ReadOnlyFacadeError) {
        return reply.code(error.status).send({
          error: {
            code: error.code,
            message: error.message,
            requestId,
            auditTrace: { requestId, routeDecisionId, runtimeActor: null, toolDecisions: error.toolDecisions },
          },
        });
      }
      throw error;
    }
  });
}
