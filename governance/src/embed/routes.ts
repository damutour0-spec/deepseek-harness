/**
 * PR-B Phase 1（OQ-03=A / OQ-06=A / B-01 / B-02 / B-08）：嵌入式 WebSDK 后端路由。
 *
 * 路由清单（默认 EMBED_ENABLED=false 全部 fail-closed）：
 *   - GET  /embed/v1/t/:tenantId/:widgetType           ：每租户动态 CSP frame-ancestors 嵌入壳
 *   - POST /api/v1/embed/tickets                       ：E-1 B2B 一次性 30s Ticket 签发（登记 mTLS 门户服务 + 租户范围校验）
 *   - POST /api/v1/embed/session/exchange              ：一次性 Ticket 原子消费换取 aud=mfg-embed-ro Cookie
 *   - POST /api/v1/embed/session/from-sso              ：E-2 同主域 SSO 降权换取 aud=mfg-embed-ro（同样校验租户 Origin）
 *   - GET  /api/v1/embed/v1/widgets/kitting-summary    ：只读齐套摘要 Widget（进程内只读 Facade + auditTrace）
 *   - GET  /api/v1/embed/v1/widgets/quality-records    ：只读质量/返修 Widget（进程内只读 Facade + auditTrace）
 *   - GET  /api/v1/embed/v1/widgets/my-approval-badge  ：只读个人待审计数（无 payload 明细、无写口）
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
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
import { EMBED_READ_ROLES } from '../console-role-gate.js';
import { validateSafeProductOrBatch, validateSafeWorkOrderNo } from '../pad/qr.js';
import {
  createBuiltinReadOnlyFacade,
  ReadOnlyFacadeError,
  type DeterministicStationDagPort,
  type ReadOnlyFacadeDeps,
} from '../readonly-facade.js';
import { routeActor, routeRequestId, writeRouteAudit } from '../route-security.js';
import {
  assertEmbedOriginIsolation,
  buildTenantEmbedCsp,
  EMBED_SESSION_TTL_SECONDS,
  EMBED_TICKET_TTL_SECONDS,
  isConfiguredTenantEmbedOrigin,
  isEmbedEnabled,
  loadEmbedPortalServices,
  normalizeStrictHttpsOrigin,
  resolveTenantEmbedOrigins,
} from './config.js';

const ALLOWED_WIDGET_TYPES = new Set([
  'kitting-summary',
  'quality-records',
  'my-approval-badge',
  'task-result-card',
]);

const EMBED_ROLES_SET = new Set(EMBED_READ_ROLES.map((r) => r.toLowerCase()));
const sha256Hex = (value: string): string => createHash('sha256').update(value, 'utf8').digest('hex');

export interface RegisterEmbedRoutesOptions {
  facade?: DeterministicStationDagPort;
  facadeDeps?: Partial<ReadOnlyFacadeDeps>;
  nowMs?: () => number;
}

function normalizedRolesOf(auth: any): string[] {
  return Array.isArray(auth?.roles)
    ? auth.roles.filter((r: unknown): r is string => typeof r === 'string' && Boolean(r.trim())).map((r: string) => r.trim().toLowerCase())
    : [];
}

/** PR-B Phase 2：与 auth/pad 统一使用 cookieSecureSuffix（兼看 NODE_ENV/DEPLOYMENT_ENV 与 HTTPS 反代，默认 Secure）。 */
export function embedCookieSecureSuffix(
  env: Record<string, string | undefined> = process.env,
  req?: CookieRequestLike,
): string {
  return cookieSecureSuffix(env, req);
}

function embedCookieHeader(token: string, maxAge: number, req?: CookieRequestLike): string {
  const secure = embedCookieSecureSuffix(process.env, req);
  // host-only Cookie（无 Domain=），Path=/api/v1/embed，SameSite=None; Partitioned (CHIPS)
  return `${HUMAN_TOKEN_COOKIES.embed}=${token}; HttpOnly${secure}; SameSite=None; Partitioned; Path=/api/v1/embed; Max-Age=${maxAge}`;
}

function applyExactEmbedCorsHeaders(reply: FastifyReply, exactAllowedOrigin: string): void {
  // 严格按单租户校验通过后的精确 Origin 下发 CORS，严禁 '*' 通配
  reply.header('Access-Control-Allow-Origin', exactAllowedOrigin);
  reply.header('Access-Control-Allow-Credentials', 'true');
  reply.header('Vary', 'Origin');
}

const EMBED_IFRAME_RUNTIME_JS = `'use strict';
(function () {
  var PROTOCOL = 'eaagp.embed.msg/v1';
  var SDK_VERSION = '0.2.0';
  var NONCE_RE = /^[A-Za-z0-9_-]{22,64}$/;
  var body = document.body;
  var root = document.getElementById('eaagp-embed-root');
  if (!body || !root) return;

  var tenantId = body.getAttribute('data-embed-tenant') || '';
  var widgetId = body.getAttribute('data-embed-widget') || '';
  var consoleOrigin = body.getAttribute('data-console-origin') || '';
  var allowedOrigins = [];
  try {
    var parsed = JSON.parse(body.getAttribute('data-embed-allowed-origins') || '[]');
    if (Array.isArray(parsed)) allowedOrigins = parsed;
  } catch (e) {
    allowedOrigins = [];
  }

  var boundHostOrigin = null;
  var boundNonce = null;
  var lastInboundSeq = 0;
  var outboundSeq = 0;

  function postToHost(type, payload) {
    if (!boundHostOrigin || !boundNonce || !window.parent) return;
    outboundSeq += 1;
    window.parent.postMessage({
      protocol: PROTOCOL,
      channelNonce: boundNonce,
      seq: outboundSeq,
      type: type,
      payload: payload
    }, boundHostOrigin);
  }

  function renderStatus(text, contextInfo) {
    root.textContent = '';
    var wrap = document.createElement('div');
    wrap.setAttribute('data-embed-runtime', 'ready');
    wrap.setAttribute('data-tenant-id', tenantId);
    wrap.setAttribute('data-widget-id', widgetId);
    var title = document.createElement('div');
    title.setAttribute('data-testid', 'embed-status-text');
    title.textContent = text;
    wrap.appendChild(title);
    if (contextInfo) {
      var ctxEl = document.createElement('div');
      ctxEl.setAttribute('data-testid', 'embed-context-text');
      ctxEl.textContent = contextInfo;
      wrap.appendChild(ctxEl);
    }
    var btnValid = document.createElement('button');
    btnValid.type = 'button';
    btnValid.setAttribute('data-testid', 'embed-open-valid-link');
    btnValid.textContent = 'Open Internal Approval';
    btnValid.addEventListener('click', function () {
      if (consoleOrigin) {
        postToHost('embed:open_internal_link', {
          linkType: 'approval_detail',
          targetUrl: consoleOrigin + '/approve/apr.ui-b-06'
        });
      }
    });
    var btnEvil = document.createElement('button');
    btnEvil.type = 'button';
    btnEvil.setAttribute('data-testid', 'embed-open-evil-link');
    btnEvil.textContent = 'Test Untrusted Link';
    btnEvil.addEventListener('click', function () {
      postToHost('embed:open_internal_link', {
        linkType: 'approval_detail',
        targetUrl: 'javascript:alert(1)'
      });
    });
    var btnExternal = document.createElement('button');
    btnExternal.type = 'button';
    btnExternal.setAttribute('data-testid', 'embed-open-external-link');
    btnExternal.textContent = 'Test External Link';
    btnExternal.addEventListener('click', function () {
      postToHost('embed:open_internal_link', {
        linkType: 'approval_detail',
        targetUrl: 'https://evil.example.test/approve/apr.ui-b-06'
      });
    });
    wrap.appendChild(btnValid);
    wrap.appendChild(btnEvil);
    wrap.appendChild(btnExternal);
    root.appendChild(wrap);
  }

  window.addEventListener('message', function (event) {
    var expectedOrigin = boundHostOrigin || (allowedOrigins.indexOf(event.origin) >= 0 ? event.origin : '');
    if (!expectedOrigin || event.origin !== expectedOrigin) return;
    if (event.source !== window.parent) return;
    var data = event.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    if (data.protocol !== PROTOCOL) return;
    if (typeof data.channelNonce !== 'string' || !NONCE_RE.test(data.channelNonce)) return;
    if (boundNonce && data.channelNonce !== boundNonce) return;
    if (typeof data.seq !== 'number' || data.seq <= lastInboundSeq) return;
    if (!data.payload || typeof data.payload !== 'object' || Array.isArray(data.payload)) return;

    if (data.type === 'host:init') {
      if (boundNonce) return;
      if (data.payload.hostOrigin !== event.origin) return;
      if (data.payload.tenantId !== tenantId) return;
      boundHostOrigin = event.origin;
      boundNonce = data.channelNonce;
      lastInboundSeq = data.seq;
      renderStatus('READY:' + tenantId + ':' + widgetId, '');
      postToHost('embed:ready', { widgetId: widgetId, sdkVersion: SDK_VERSION });
      postToHost('embed:resize', { heightPx: 240 });
      postToHost('embed:state', { status: 'ready' });
      return;
    }
    if (!boundNonce) return;
    lastInboundSeq = data.seq;
    if (data.type === 'host:context.update') {
      var info = JSON.stringify(data.payload);
      renderStatus('READY:' + tenantId + ':' + widgetId, info);
      postToHost('embed:state', { status: 'ready' });
      return;
    }
    if (data.type === 'host:refresh') {
      postToHost('embed:state', { status: 'ready' });
    }
  });
})();
`;

function extractRequestOrigin(req: FastifyRequest): string | null {
  const raw = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  return raw ? normalizeStrictHttpsOrigin(raw) : null;
}

function assertEmbedEnabledAndIsolated(reply: FastifyReply, requestId: string): { embedOrigin: string; consoleOrigin: string } | null {
  if (!isEmbedEnabled()) {
    reply.code(503).send({ error: { code: 'EMBED_DISABLED', message: 'WebSDK embed surface is disabled', requestId } });
    return null;
  }
  try {
    return assertEmbedOriginIsolation();
  } catch (error) {
    reply.code(503).send({
      error: {
        code: 'EMBED_ORIGIN_ISOLATION_INVALID',
        message: error instanceof Error ? error.message : 'independent embed origin configuration is invalid',
        requestId,
      },
    });
    return null;
  }
}

async function validateActiveEmbedSessionAndOrigin(
  pool: Pool,
  req: FastifyRequest,
  reply: FastifyReply,
  requestId: string,
  nowMs: number,
): Promise<{
  userId: string;
  tenantId: string;
  roles: string[];
  hostOrigin: string;
  sessionId: string;
} | null> {
  const auth = (req as any).auth ?? {};
  const userId = typeof auth.userId === 'string' ? auth.userId : '';
  const tenantId = typeof auth.defaultTenantId === 'string' ? auth.defaultTenantId : '';
  const sessionId = typeof auth.embedSessionId === 'string' ? auth.embedSessionId : '';
  const boundOrigin = typeof auth.hostOrigin === 'string' ? auth.hostOrigin : '';
  if (!userId || !tenantId || !sessionId || !boundOrigin) {
    reply.code(401).send({ error: { code: 'EMBED_SESSION_INVALID', message: 'embed session context missing', requestId } });
    return null;
  }

  // 防租户穿越：若 query 携带 tenantHint 必须与绑定租户精确一致（E1-EMB-08）
  const tenantHint = typeof (req.query as { tenantHint?: unknown } | undefined)?.tenantHint === 'string'
    ? String((req.query as { tenantHint: string }).tenantHint).trim()
    : '';
  if (tenantHint && tenantHint !== tenantId) {
    await writeRouteAudit(pool, {
      actor: routeActor(auth),
      resource: `embed-widget:${tenantId}`,
      action: 'run.tool.invoke',
      requestId,
      reason: 'EMBED_TENANT_MISMATCH',
      allowed: false,
      dataScope: { sessionTenantId: tenantId, tenantHint },
    });
    reply.code(403).send({ error: { code: 'EMBED_TENANT_MISMATCH', message: 'tenantHint does not match embed session tenant', requestId } });
    return null;
  }

  // B-01 / Phase 2 Widget GET Origin 收紧：
  // 强制要求有效 HTTPS Origin 请求头（缺失、Origin: null、HTTP 或非白名单一律 fail-closed 403，绝不回退 boundOrigin）
  const allowedOrigins = resolveTenantEmbedOrigins(tenantId);
  const rawOriginHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const reqOrigin = extractRequestOrigin(req);
  if (!reqOrigin) {
    await writeRouteAudit(pool, {
      actor: routeActor(auth),
      resource: `embed-widget:${tenantId}`,
      action: 'run.tool.invoke',
      requestId,
      reason: 'EMBED_ORIGIN_REQUIRED',
      allowed: false,
      dataScope: { tenantId, boundOrigin, rawOrigin: rawOriginHeader ? rawOriginHeader.slice(0, 128) : null },
    });
    reply.code(403).send({
      error: { code: 'EMBED_ORIGIN_REQUIRED', message: 'valid HTTPS Origin header is required for widget requests', requestId },
    });
    return null;
  }
  if (!allowedOrigins.includes(boundOrigin) || !allowedOrigins.includes(reqOrigin) || reqOrigin !== boundOrigin) {
    await writeRouteAudit(pool, {
      actor: routeActor(auth),
      resource: `embed-widget:${tenantId}`,
      action: 'run.tool.invoke',
      requestId,
      reason: 'EMBED_ORIGIN_NOT_ALLOWED',
      allowed: false,
      dataScope: { tenantId, boundOrigin, reqOrigin },
    });
    reply.code(403).send({ error: { code: 'EMBED_ORIGIN_NOT_ALLOWED', message: 'request origin is not allowed for tenant', requestId } });
    return null;
  }
  applyExactEmbedCorsHeaders(reply, reqOrigin);

  const { rows } = await pool.query(
    'SELECT session_id, user_id, tenant_id, host_origin, expires_at, revoked_at FROM embed_session WHERE session_id=$1',
    [sessionId],
  );
  const row = rows[0] as {
    session_id: string;
    user_id: string;
    tenant_id: string;
    host_origin: string;
    expires_at: string | Date;
    revoked_at: string | Date | null;
  } | undefined;
  if (!row || row.user_id !== userId || row.tenant_id !== tenantId || row.host_origin !== boundOrigin || row.revoked_at) {
    reply.code(401).send({ error: { code: 'EMBED_SESSION_REVOKED', message: 'embed session is invalid or revoked', requestId } });
    return null;
  }
  const expiresMs = new Date(row.expires_at).getTime();
  if (!Number.isFinite(expiresMs) || nowMs >= expiresMs) {
    reply.code(401).send({ error: { code: 'EMBED_SESSION_EXPIRED', message: 'embed session expired', requestId } });
    return null;
  }

  return {
    userId,
    tenantId,
    roles: normalizedRolesOf(auth),
    hostOrigin: boundOrigin,
    sessionId,
  };
}

export function registerEmbedRoutes(
  app: FastifyInstance,
  pool: Pool,
  options: RegisterEmbedRoutesOptions = {},
): void {
  const nowMsFn = options.nowMs ?? (() => Date.now());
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

  // 0) CORS 预检（仅对已配置 HTTPS 租户 Origin 精确回显，严禁 '*'）
  const handleEmbedPreflight = async (req: FastifyRequest, reply: FastifyReply) => {
    const requestId = routeRequestId(req);
    if (!assertEmbedEnabledAndIsolated(reply, requestId)) return;
    const reqOrigin = extractRequestOrigin(req);
    if (!reqOrigin || !isConfiguredTenantEmbedOrigin(reqOrigin)) {
      return reply.code(403).send({
        error: { code: reqOrigin ? 'EMBED_ORIGIN_NOT_ALLOWED' : 'EMBED_ORIGIN_REQUIRED', message: 'preflight origin is not allowed', requestId },
      });
    }
    applyExactEmbedCorsHeaders(reply, reqOrigin);
    reply.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    reply.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    reply.header('Access-Control-Max-Age', '300');
    return reply.code(204).send();
  };
  app.options('/api/v1/embed/session/exchange', handleEmbedPreflight);
  app.options('/api/v1/embed/session/from-sso', handleEmbedPreflight);
  app.options('/api/v1/embed/v1/widgets/:widgetType', handleEmbedPreflight);

  // 0.5) GET /embed/v1/runtime.js：严格同源（script-src 'self'）iframe 协议运行时，无 unsafe-inline
  app.get('/embed/v1/runtime.js', async (_req: FastifyRequest, reply: FastifyReply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Cache-Control', 'no-store');
    if (!isEmbedEnabled()) {
      return reply.code(503).type('text/plain; charset=utf-8').send('EMBED_DISABLED');
    }
    try {
      assertEmbedOriginIsolation();
    } catch {
      return reply.code(503).type('text/plain; charset=utf-8').send('EMBED_ORIGIN_ISOLATION_INVALID');
    }
    return reply.code(200).type('application/javascript; charset=utf-8').send(EMBED_IFRAME_RUNTIME_JS);
  });

  // 1) GET /embed/v1/t/:tenantId/:widgetType：每租户动态下发 CSP frame-ancestors（B-01）
  app.get('/embed/v1/t/:tenantId/:widgetType', async (req: FastifyRequest, reply: FastifyReply) => {
    const params = req.params as { tenantId?: string; widgetType?: string };
    const tenantId = String(params.tenantId ?? '').trim();
    const widgetType = String(params.widgetType ?? '').trim();
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

    if (!isEmbedEnabled()) {
      reply.header('Content-Security-Policy', buildTenantEmbedCsp([]));
      return reply.code(503).type('text/plain; charset=utf-8').send('EMBED_DISABLED');
    }

    let origins: { embedOrigin: string; consoleOrigin: string };
    try {
      origins = assertEmbedOriginIsolation();
    } catch {
      reply.header('Content-Security-Policy', buildTenantEmbedCsp([]));
      return reply.code(503).type('text/plain; charset=utf-8').send('EMBED_ORIGIN_ISOLATION_INVALID');
    }

    if (!ALLOWED_WIDGET_TYPES.has(widgetType)) {
      reply.header('Content-Security-Policy', buildTenantEmbedCsp([]));
      return reply.code(404).type('text/plain; charset=utf-8').send('WIDGET_NOT_FOUND');
    }

    const allowedOrigins = resolveTenantEmbedOrigins(tenantId);
    const csp = buildTenantEmbedCsp(allowedOrigins);
    reply.header('Content-Security-Policy', csp);
    if (allowedOrigins.length === 0) {
      return reply.code(403).type('text/plain; charset=utf-8').send('EMBED_TENANT_ORIGINS_NOT_CONFIGURED');
    }

    // 若调用方显式携带 Origin 请求头，同样严格校对该租户白名单（fail-closed）
    if (typeof req.headers.origin === 'string' && req.headers.origin.trim() !== '') {
      const reqOrigin = extractRequestOrigin(req);
      if (!reqOrigin || !allowedOrigins.includes(reqOrigin)) {
        reply.header('Content-Security-Policy', buildTenantEmbedCsp([]));
        return reply.code(403).type('text/plain; charset=utf-8').send('EMBED_ORIGIN_NOT_ALLOWED');
      }
    }

    const safeTenant = tenantId.replace(/[^A-Za-z0-9._-]/g, '');
    const encodedAllowedOrigins = JSON.stringify(allowedOrigins).replace(/"/g, '&quot;');
    const safeConsoleOrigin = origins.consoleOrigin.replace(/"/g, '&quot;');
    const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>EAAGP Embed</title><script src="/embed/v1/runtime.js" defer></script></head><body data-embed-tenant="${safeTenant}" data-embed-widget="${widgetType}" data-embed-allowed-origins="${encodedAllowedOrigins}" data-console-origin="${safeConsoleOrigin}"><div id="eaagp-embed-root"></div></body></html>`;
    return reply.code(200).type('text/html; charset=utf-8').send(html);
  });

  // 2) POST /api/v1/embed/tickets：E-1 B2B 一次性 30s Ticket 签发（mTLS 登记门户服务 + 租户范围）
  app.post('/api/v1/embed/tickets', async (req: FastifyRequest, reply: FastifyReply) => {
    const requestId = routeRequestId(req);
    if (!assertEmbedEnabledAndIsolated(reply, requestId)) return;

    const auth = (req as any).auth ?? {};
    if (!auth.serviceId) {
      return reply.code(403).send({ error: { code: 'EMBED_MTLS_SERVICE_REQUIRED', message: 'registered portal mTLS service is required', requestId } });
    }

    const body = (req.body ?? {}) as { tenantId?: unknown; userId?: unknown; hostOrigin?: unknown };
    const tenantId = typeof body.tenantId === 'string' ? body.tenantId.trim() : '';
    const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
    const hostOrigin = normalizeStrictHttpsOrigin(body.hostOrigin);
    if (!tenantId || !userId || !hostOrigin) {
      return reply.code(400).send({ error: { code: 'EMBED_TICKET_PARAMS_INVALID', message: 'tenantId, userId and HTTPS hostOrigin are required', requestId } });
    }

    // 校验 mTLS 服务允许签票的租户白名单（E1-EMB-04）
    const portalServices = loadEmbedPortalServices();
    const allowedTenants = portalServices[String(auth.serviceId)] ?? [];
    if (!allowedTenants.includes(tenantId)) {
      await writeRouteAudit(pool, {
        actor: routeActor(auth),
        resource: `embed-ticket:${tenantId}`,
        action: 'sec.lease.issue',
        requestId,
        reason: 'EMBED_SERVICE_TENANT_DENIED',
        allowed: false,
        dataScope: { serviceId: auth.serviceId, tenantId, hostOrigin },
      });
      return reply.code(403).send({ error: { code: 'EMBED_SERVICE_TENANT_DENIED', message: 'portal service is not authorized for target tenant', requestId } });
    }

    // 校验 hostOrigin 属于该租户白名单（B-01 / E1-EMB-03）
    const allowedOrigins = resolveTenantEmbedOrigins(tenantId);
    if (!allowedOrigins.includes(hostOrigin)) {
      await writeRouteAudit(pool, {
        actor: routeActor(auth),
        resource: `embed-ticket:${tenantId}`,
        action: 'sec.lease.issue',
        requestId,
        reason: 'EMBED_ORIGIN_NOT_ALLOWED',
        allowed: false,
        dataScope: { serviceId: auth.serviceId, tenantId, hostOrigin },
      });
      return reply.code(403).send({ error: { code: 'EMBED_ORIGIN_NOT_ALLOWED', message: 'hostOrigin is not in tenant allowlist', requestId } });
    }

    // 校验目标用户 active 且归属 target tenant
    const userCheck = await pool.query(
      `SELECT u.status FROM users u
         JOIN user_tenants ut ON ut.user_id=u.id AND ut.tenant_id=$2
         JOIN tenants t ON t.id=ut.tenant_id AND t.status='active'
        WHERE u.id=$1`,
      [userId, tenantId],
    );
    if (!userCheck.rows[0] || userCheck.rows[0].status !== 'active') {
      return reply.code(403).send({ error: { code: 'EMBED_USER_NOT_ACTIVE_IN_TENANT', message: 'target user is not active in tenant', requestId } });
    }

    const now = nowMsFn();
    const ticket = randomBytes(32).toString('base64url');
    const ticketHash = sha256Hex(ticket);
    const expiresAt = new Date(now + EMBED_TICKET_TTL_SECONDS * 1000).toISOString();

    await pool.query(
      `INSERT INTO embed_exchange_ticket (ticket_hash, tenant_id, user_id, host_origin, issued_by_service, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6::timestamptz)`,
      [ticketHash, tenantId, userId, hostOrigin, String(auth.serviceId), expiresAt],
    );

    const decisionId = `ad_embtkt_${digestContent({ ticketHash, requestId }).slice('sha256:'.length, 'sha256:'.length + 32)}`;
    await pool.query(
      `INSERT INTO authorization_decisions
         (id, subject, resource, action, environment, policy_version, decision, reason, decided_at,
          tenant_id, subject_kind, request_id, policy_digest, request_hash, resource_digest, filter_scope, obligations)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now(),$9,'service',$10,NULL,$11,$12,NULL,$13)
       ON CONFLICT (id) DO NOTHING`,
      [
        decisionId,
        routeActor(auth),
        `embed-ticket:${tenantId}`,
        'sec.lease.issue',
        JSON.stringify({ source: 'embed.ticket.issue', hostOrigin, targetUserId: userId, requestId, runtimeActor: null }),
        'embed-ticket-v1',
        'PERMIT',
        'EMBED_TICKET_ISSUED',
        tenantId,
        requestId,
        digestContent({ tenantId, userId, hostOrigin }),
        digestContent({ tenantId }),
        JSON.stringify({ approvalRequired: false }),
      ],
    );
    await writeRouteAudit(pool, {
      actor: routeActor(auth),
      resource: `embed-ticket:${tenantId}`,
      action: 'sec.lease.issue',
      requestId,
      reason: 'EMBED_TICKET_ISSUED',
      allowed: true,
      dataScope: { tenantId, targetUserId: userId, hostOrigin, expiresAt },
    });

    return { ticket, tenantId, hostOrigin, expiresAt, ttlSeconds: EMBED_TICKET_TTL_SECONDS };
  });

  // 3) POST /api/v1/embed/session/exchange：一次性 Ticket 原子消费换取 aud=mfg-embed-ro
  // P1-3：强制有效 HTTPS Origin 请求头（绝不回退 body.hostOrigin），且先校 Origin/租户白名单再消费 Ticket（防错 Origin 烧票）
  app.post('/api/v1/embed/session/exchange', async (req: FastifyRequest, reply: FastifyReply) => {
    const requestId = routeRequestId(req);
    if (!assertEmbedEnabledAndIsolated(reply, requestId)) return;

    const body = (req.body ?? {}) as { ticket?: unknown; hostOrigin?: unknown };
    const ticket = typeof body.ticket === 'string' ? body.ticket.trim() : '';
    const reqOrigin = extractRequestOrigin(req);
    if (!reqOrigin) {
      await writeRouteAudit(pool, {
        actor: 'anonymous',
        resource: 'embed-session:exchange',
        action: 'sec.membership.read',
        requestId,
        reason: 'EMBED_ORIGIN_REQUIRED',
        allowed: false,
        dataScope: { rawOrigin: typeof req.headers.origin === 'string' ? req.headers.origin.slice(0, 128) : null },
      });
      return reply.code(403).send({
        error: { code: 'EMBED_ORIGIN_REQUIRED', message: 'valid HTTPS Origin header is required', requestId },
      });
    }
    if (body.hostOrigin !== undefined && body.hostOrigin !== null && String(body.hostOrigin).trim() !== '') {
      const bodyOrigin = normalizeStrictHttpsOrigin(body.hostOrigin);
      if (!bodyOrigin || bodyOrigin !== reqOrigin) {
        await writeRouteAudit(pool, {
          actor: 'anonymous',
          resource: 'embed-session:exchange',
          action: 'sec.membership.read',
          requestId,
          reason: 'EMBED_ORIGIN_MISMATCH',
          allowed: false,
          dataScope: { reqOrigin, bodyOrigin },
        });
        return reply.code(403).send({
          error: { code: 'EMBED_ORIGIN_NOT_ALLOWED', message: 'Origin header does not match hostOrigin', requestId },
        });
      }
    }
    if (!ticket) {
      return reply.code(400).send({ error: { code: 'EMBED_EXCHANGE_INVALID', message: 'ticket is required', requestId } });
    }

    const now = nowMsFn();
    const nowIso = new Date(now).toISOString();
    const ticketHash = sha256Hex(ticket);

    // P1-3：先只读校验 Ticket 对应的 host_origin 与租户白名单，不匹配则 403 且绝不烧毁有效 Ticket
    const peek = await pool.query(
      'SELECT tenant_id, user_id, host_origin, consumed_at, expires_at FROM embed_exchange_ticket WHERE ticket_hash = $1',
      [ticketHash],
    );
    const peekRow = peek.rows[0] as {
      tenant_id: string;
      user_id: string;
      host_origin: string;
      consumed_at: string | Date | null;
      expires_at: string | Date;
    } | undefined;
    if (!peekRow || peekRow.consumed_at || new Date(peekRow.expires_at).getTime() <= now) {
      return reply.code(401).send({ error: { code: 'EMBED_TICKET_INVALID_OR_REPLAYED', message: 'ticket is invalid, expired, or already consumed', requestId } });
    }
    const allowedOrigins = resolveTenantEmbedOrigins(peekRow.tenant_id);
    if (peekRow.host_origin !== reqOrigin || !allowedOrigins.includes(reqOrigin)) {
      await writeRouteAudit(pool, {
        actor: peekRow.user_id,
        resource: `embed-session:${peekRow.tenant_id}`,
        action: 'sec.membership.read',
        requestId,
        reason: 'EMBED_ORIGIN_NOT_ALLOWED',
        allowed: false,
        dataScope: { tenantId: peekRow.tenant_id, expectedOrigin: peekRow.host_origin, suppliedOrigin: reqOrigin },
      });
      return reply.code(403).send({ error: { code: 'EMBED_ORIGIN_NOT_ALLOWED', message: 'Origin mismatch for embed ticket', requestId } });
    }

    // 校验通过后再原子条件消费 Ticket（并发安全）
    const consumed = await pool.query(
      `UPDATE embed_exchange_ticket
          SET consumed_at = $2::timestamptz
        WHERE ticket_hash = $1
          AND consumed_at IS NULL
          AND expires_at > $2::timestamptz
          AND host_origin = $3
        RETURNING tenant_id, user_id, host_origin`,
      [ticketHash, nowIso, reqOrigin],
    );
    const row = consumed.rows[0] as { tenant_id: string; user_id: string; host_origin: string } | undefined;
    if (!row) {
      return reply.code(401).send({ error: { code: 'EMBED_TICKET_INVALID_OR_REPLAYED', message: 'ticket is invalid, expired, or already consumed', requestId } });
    }

    const sessionId = `embs_${randomUUID()}`;
    const issuedIso = nowIso;
    const expiresIso = new Date(now + EMBED_SESSION_TTL_SECONDS * 1000).toISOString();
    await pool.query(
      `INSERT INTO embed_session (session_id, user_id, tenant_id, host_origin, issued_at, expires_at)
       VALUES ($1,$2,$3,$4,$5::timestamptz,$6::timestamptz)`,
      [sessionId, row.user_id, row.tenant_id, reqOrigin, issuedIso, expiresIso],
    );

    const token = issueToken(row.user_id, {
      now,
      ttlSeconds: EMBED_SESSION_TTL_SECONDS,
      audience: HUMAN_TOKEN_AUDIENCES.embed,
      claims: { sid: sessionId, tid: row.tenant_id, hostOrigin: reqOrigin },
    });
    reply.header('set-cookie', embedCookieHeader(token, EMBED_SESSION_TTL_SECONDS, req as any));
    applyExactEmbedCorsHeaders(reply, reqOrigin);

    await writeRouteAudit(pool, {
      actor: row.user_id,
      resource: `embed-session:${sessionId}`,
      action: 'sec.membership.read',
      requestId,
      reason: 'EMBED_SESSION_EXCHANGED',
      allowed: true,
      dataScope: { tenantId: row.tenant_id, hostOrigin: reqOrigin, sessionId },
    });

    return { sessionId, tenantId: row.tenant_id, hostOrigin: reqOrigin, expiresAt: expiresIso, audience: HUMAN_TOKEN_AUDIENCES.embed };
  });

  // 4) POST /api/v1/embed/session/from-sso：E-2 同主域 SSO 降权
  // P1-3：强制有效 HTTPS Origin 请求头（绝不回退 body.hostOrigin），且若传 body.hostOrigin 必须与 Origin 一致
  app.post('/api/v1/embed/session/from-sso', async (req: FastifyRequest, reply: FastifyReply) => {
    const requestId = routeRequestId(req);
    if (!assertEmbedEnabledAndIsolated(reply, requestId)) return;

    const auth = (req as any).auth ?? {};
    if (!auth.userId) {
      return reply.code(401).send({ error: { code: 'AUTHENTICATION_REQUIRED', message: 'human SSO session is required', requestId } });
    }
    const roles = normalizedRolesOf(auth);
    if (!roles.some((r) => EMBED_ROLES_SET.has(r))) {
      return reply.code(403).send({ error: { code: 'EMBED_ROLE_REQUIRED', message: 'caller lacks read-only embed role', requestId } });
    }

    const body = (req.body ?? {}) as { tenantId?: unknown; hostOrigin?: unknown };
    const tenantIds: string[] = Array.isArray(auth.tenantIds) ? auth.tenantIds : [];
    const tenantId = typeof body.tenantId === 'string' && body.tenantId.trim()
      ? body.tenantId.trim()
      : String(auth.defaultTenantId ?? tenantIds[0] ?? '');
    if (!tenantId || (process.env.AUTH_DISABLED !== 'true' && !tenantIds.includes(tenantId))) {
      return reply.code(403).send({ error: { code: 'TENANT_MEMBERSHIP_REQUIRED', message: 'caller is not a member of tenant', requestId } });
    }

    const reqOrigin = extractRequestOrigin(req);
    const hasBodyOrigin = body.hostOrigin !== undefined && body.hostOrigin !== null && String(body.hostOrigin).trim() !== '';
    const bodyOrigin = hasBodyOrigin ? normalizeStrictHttpsOrigin(body.hostOrigin) : null;
    const allowedOrigins = resolveTenantEmbedOrigins(tenantId);
    if (!reqOrigin || (hasBodyOrigin && (!bodyOrigin || bodyOrigin !== reqOrigin)) || !allowedOrigins.includes(reqOrigin)) {
      await writeRouteAudit(pool, {
        actor: routeActor(auth),
        resource: `embed-session:${tenantId}`,
        action: 'sec.membership.read',
        requestId,
        reason: reqOrigin ? 'EMBED_ORIGIN_NOT_ALLOWED' : 'EMBED_ORIGIN_REQUIRED',
        allowed: false,
        dataScope: { tenantId, reqOrigin, bodyOrigin },
      });
      return reply.code(403).send({
        error: {
          code: reqOrigin ? 'EMBED_ORIGIN_NOT_ALLOWED' : 'EMBED_ORIGIN_REQUIRED',
          message: reqOrigin ? 'Origin header is not in tenant allowlist or does not match hostOrigin' : 'valid HTTPS Origin header is required',
          requestId,
        },
      });
    }
    const hostOrigin = reqOrigin;

    const now = nowMsFn();
    const sessionId = `embs_${randomUUID()}`;
    const issuedIso = new Date(now).toISOString();
    const expiresIso = new Date(now + EMBED_SESSION_TTL_SECONDS * 1000).toISOString();
    await pool.query(
      `INSERT INTO embed_session (session_id, user_id, tenant_id, host_origin, issued_at, expires_at)
       VALUES ($1,$2,$3,$4,$5::timestamptz,$6::timestamptz)`,
      [sessionId, auth.userId, tenantId, hostOrigin, issuedIso, expiresIso],
    );

    const token = issueToken(auth.userId, {
      now,
      ttlSeconds: EMBED_SESSION_TTL_SECONDS,
      audience: HUMAN_TOKEN_AUDIENCES.embed,
      claims: { sid: sessionId, tid: tenantId, hostOrigin },
    });
    reply.header('set-cookie', embedCookieHeader(token, EMBED_SESSION_TTL_SECONDS, req as any));
    applyExactEmbedCorsHeaders(reply, hostOrigin);

    await writeRouteAudit(pool, {
      actor: routeActor(auth),
      resource: `embed-session:${sessionId}`,
      action: 'sec.membership.read',
      requestId,
      reason: 'EMBED_SESSION_FROM_SSO',
      allowed: true,
      dataScope: { tenantId, hostOrigin, sessionId },
    });

    return { sessionId, tenantId, hostOrigin, expiresAt: expiresIso, audience: HUMAN_TOKEN_AUDIENCES.embed };
  });

  // 5) GET /api/v1/embed/v1/widgets/kitting-summary（只读最小权限 + 进程内只读 Facade + B-02 auditTrace）
  app.get('/api/v1/embed/v1/widgets/kitting-summary', async (req: FastifyRequest, reply: FastifyReply) => {
    const requestId = routeRequestId(req);
    if (!assertEmbedEnabledAndIsolated(reply, requestId)) return;
    const session = await validateActiveEmbedSessionAndOrigin(pool, req, reply, requestId, nowMsFn());
    if (!session) return;

    const query = (req.query ?? {}) as { workOrderNo?: unknown };
    const workOrderNo = validateSafeWorkOrderNo(query.workOrderNo);
    if (!workOrderNo) {
      return reply.code(400).send({ error: { code: 'EMBED_QUERY_INVALID', message: 'valid workOrderNo is required', requestId } });
    }

    const routeDecisionId = (req as any).routePep?.decision?.decisionId ?? null;
    try {
      const result = await getFacade().execute({
        queryKind: 'kitting_check',
        principal: { userId: session.userId, tenantId: session.tenantId, roles: session.roles },
        requestId,
        stationId: null,
        workOrderNo,
      });
      return {
        widgetId: 'kitting-summary',
        tenantId: session.tenantId,
        status: result.status,
        degradedReasons: result.degradedReasons,
        sources: result.sources,
        kitting: result.kitting,
        auditTrace: {
          requestId,
          routeDecisionId,
          runtimeActor: null,
          toolDecisions: result.toolDecisions,
        },
      };
    } catch (error) {
      if (error instanceof ReadOnlyFacadeError) {
        return reply.code(error.status).send({ error: { code: error.code, message: error.message, requestId } });
      }
      throw error;
    }
  });

  // 6) GET /api/v1/embed/v1/widgets/quality-records（只读最小权限 + 进程内只读 Facade + B-02 auditTrace）
  app.get('/api/v1/embed/v1/widgets/quality-records', async (req: FastifyRequest, reply: FastifyReply) => {
    const requestId = routeRequestId(req);
    if (!assertEmbedEnabledAndIsolated(reply, requestId)) return;
    const session = await validateActiveEmbedSessionAndOrigin(pool, req, reply, requestId, nowMsFn());
    if (!session) return;

    const query = (req.query ?? {}) as { productNo?: unknown; batch?: unknown };
    const productNo = validateSafeProductOrBatch(query.productNo);
    if (!productNo) {
      return reply.code(400).send({ error: { code: 'EMBED_QUERY_INVALID', message: 'valid productNo is required', requestId } });
    }
    const batch = query.batch !== undefined && String(query.batch).trim() !== ''
      ? validateSafeProductOrBatch(query.batch)
      : undefined;
    if (query.batch !== undefined && String(query.batch).trim() !== '' && !batch) {
      return reply.code(400).send({ error: { code: 'EMBED_QUERY_INVALID', message: 'invalid batch format', requestId } });
    }

    const routeDecisionId = (req as any).routePep?.decision?.decisionId ?? null;
    try {
      const result = await getFacade().execute({
        queryKind: 'rework_history',
        principal: { userId: session.userId, tenantId: session.tenantId, roles: session.roles },
        requestId,
        stationId: null,
        productNo,
        batch: batch ?? undefined,
      });
      return {
        widgetId: 'quality-records',
        tenantId: session.tenantId,
        status: result.status,
        degradedReasons: result.degradedReasons,
        sources: result.sources,
        rework: result.rework,
        auditTrace: {
          requestId,
          routeDecisionId,
          runtimeActor: null,
          toolDecisions: result.toolDecisions,
        },
      };
    } catch (error) {
      if (error instanceof ReadOnlyFacadeError) {
        return reply.code(error.status).send({ error: { code: error.code, message: error.message, requestId } });
      }
      throw error;
    }
  });

  // 7) GET /api/v1/embed/v1/widgets/my-approval-badge（仅返回本人在当前租户的待审计数，无 payload 明细、无写口）
  app.get('/api/v1/embed/v1/widgets/my-approval-badge', async (req: FastifyRequest, reply: FastifyReply) => {
    const requestId = routeRequestId(req);
    const origins = assertEmbedEnabledAndIsolated(reply, requestId);
    if (!origins) return;
    const session = await validateActiveEmbedSessionAndOrigin(pool, req, reply, requestId, nowMsFn());
    if (!session) return;

    const { rows } = await pool.query(
      "SELECT COUNT(*)::int AS cnt FROM approvals WHERE tenant_id=$1 AND status='PENDING'",
      [session.tenantId],
    );
    const pendingCount = Number((rows[0] as { cnt?: number } | undefined)?.cnt ?? 0);
    return {
      widgetId: 'my-approval-badge',
      tenantId: session.tenantId,
      pendingCount,
      internalConsoleUrl: `${origins.consoleOrigin}/`,
    };
  });

  // 8) GET /api/v1/embed/v1/widgets/task-result-card（Phase 2：只读任务结果摘要卡，严禁写路径与原始敏感上下文）
  app.get('/api/v1/embed/v1/widgets/task-result-card', async (req: FastifyRequest, reply: FastifyReply) => {
    const requestId = routeRequestId(req);
    const origins = assertEmbedEnabledAndIsolated(reply, requestId);
    if (!origins) return;
    const session = await validateActiveEmbedSessionAndOrigin(pool, req, reply, requestId, nowMsFn());
    if (!session) return;

    const query = (req.query ?? {}) as { taskRunId?: unknown };
    const taskRunId = typeof query.taskRunId === 'string' ? query.taskRunId.trim() : '';
    if (!taskRunId || !/^[A-Za-z0-9._:-]{2,128}$/.test(taskRunId)) {
      return reply.code(400).send({ error: { code: 'EMBED_QUERY_INVALID', message: 'valid taskRunId is required', requestId } });
    }

    const { rows } = await pool.query(
      `SELECT tr.id, tr.status, tr.created_at, tr.updated_at
         FROM task_run tr
         JOIN runtime_instance ri ON ri.id = tr.runtime_instance_id
         JOIN node n ON n.id = ri.node_id
        WHERE tr.id = $1 AND n.tenant_id = $2`,
      [taskRunId, session.tenantId],
    );
    const row = rows[0] as { id: string; status: string; created_at?: string | Date | null; updated_at?: string | Date | null } | undefined;
    if (!row) {
      return {
        widgetId: 'task-result-card',
        tenantId: session.tenantId,
        status: 'NOT_FOUND',
        taskRun: null,
        internalConsoleUrl: `${origins.consoleOrigin}/`,
      };
    }
    return {
      widgetId: 'task-result-card',
      tenantId: session.tenantId,
      status: 'OK',
      taskRun: {
        taskRunId: row.id,
        status: row.status,
        createdAt: row.created_at ? new Date(row.created_at).toISOString() : null,
        updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
      },
      internalConsoleUrl: `${origins.consoleOrigin}/`,
    };
  });
}
