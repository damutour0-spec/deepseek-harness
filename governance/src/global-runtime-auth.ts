/**
 * G1-B：治理面全局请求身份门（从 `index.ts` 的 `onRequest` 原样抽出，供生产装配与
 * 生产级测试共用同一实现）。
 *
 * 顺序：
 *   1. 公开路径 / 节点任务报告 → 放行；
 *   2. `AUTH_DISABLED=true`（仅 dev；`production-config.ts` 禁止生产启用）→ dev 身份；
 *   3. 客户端证书（mTLS）→ 服务主体 / 节点注册 / 已登记节点；
 *   4. Bearer 形状为三段 `EAAGP-RIT/v1` → **按端点受众注册表选择唯一受众**后完整校验；
 *   5. 其余 → P0 human token（逐字不变）。
 *
 * G1-B 的关键改动只发生在第 4 步：
 *   - 受众不再固定为 `eaagp-gateway`，而是 `resolveEndpointAudience()` 的返回值；
 *   - `POST /api/v1/runtime/resolve` 用 `eaagp-runtime-resolve`，其余端点默认 `eaagp-gateway`；
 *   - 判定键是 Fastify 路由模板（post-routing），不是原始 URL —— `%72esolve` 这类编码变体
 *     会被路由器解码成 resolve 路由，若按 `req.url` 比较会漏判；
 *   - 受众不匹配时写可辨识 DENY 审计（AC4/G2），响应码与错误形状逐字不变。
 *
 * 受众隔离不变量：本模块只把**单个**受众交给 `authenticateRuntimeIdentity`；resolve 受众
 * token 打 gateway 端点仍在第一道门就 401 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH`（RI-03）。
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { verifyToken } from './auth.js';
import { HUMAN_TOKEN_AUDIENCES, HUMAN_TOKEN_COOKIES, parseCookieValue } from './auth-tokens.js';
import { isNodeTaskReportRequest } from './node-tasks/index.js';
import {
  authenticateRuntimeIdentity,
  attachRuntimeIdentityToRequest,
  looksLikeRuntimeIdentityToken,
  recordRuntimeAudienceDenialAudit,
  resolveEndpointAudience,
  runtimeActorOf,
  runtimeIdentityMode,
  toRuntimeIdentityError,
  type EndpointAudienceResolution,
} from './runtime-identity/index.js';
import { clientCertificateFingerprint } from './tls.js';

// 人员身份使用短期 Bearer token；节点身份来自已验证的 TLS peer certificate。
// PR-B Phase 2：移除历史残留的 '/admin'（与 console-role-gate 对齐，杜绝 /admin 绕过全局鉴权），
// 仅保留精确公开端点并用精确路径匹配（禁 startsWith 前缀误放行）。
export const PUBLIC_PREFIXES: readonly string[] = Object.freeze([
  '/healthz', '/auth/wecom/login', '/auth/wecom/callback',
]);

export function isPublicAuthPath(urlOrPath: string): boolean {
  const path = urlOrPath.split('?')[0];
  return PUBLIC_PREFIXES.includes(path);
}

/** 请求上挂载的受众判定结果（审计/诊断用，不进入响应）。 */
export const REQUEST_ENDPOINT_AUDIENCE_KEY = 'endpointAudience';

function isPublicEmbedRoute(method: string, urlPath: string): boolean {
  if (method === 'OPTIONS' && (urlPath === '/api/v1/embed/session/exchange' || urlPath === '/api/v1/embed/session/from-sso' || urlPath.startsWith('/api/v1/embed/v1/widgets/'))) {
    return true;
  }
  if (method === 'POST' && urlPath === '/api/v1/embed/session/exchange') return true;
  if (method === 'GET' && (urlPath.startsWith('/embed/v1/t/') || urlPath === '/embed/v1/runtime.js')) return true;
  return false;
}

function isEmbedWidgetRoute(urlPath: string): boolean {
  return urlPath.startsWith('/api/v1/embed/v1/widgets/');
}

function isPadScopedRoute(method: string, urlPath: string): boolean {
  if (urlPath.startsWith('/api/v1/pad/station-queries/')) return true;
  if (method === 'GET' && urlPath === '/api/v1/pad/session') return true;
  if (method === 'POST' && urlPath === '/api/v1/pad/logout') return true;
  return false;
}

function isExternalServiceAllowedRoute(method: string, urlPath: string): boolean {
  return (method === 'POST' && urlPath === '/api/v1/embed/tickets')
    || (method === 'POST' && urlPath === '/api/v1/pad/qr-tokens');
}

export function registerGlobalRuntimeIdentityGate(app: FastifyInstance, pool: Pool): void {
  app.addHook('onRequest', async (req, reply) => {
    const urlPath = req.url.split('?')[0];
    // P1-12：仅放行 `POST /api/v1/node-tasks/<taskId>/report`（节点共享 token 自校验；GET 查询仍走人类认证）。
    // PR-B：放行 WebSDK 一次性 ticket 交换入口（自校验 ticket+Origin）与 /embed/v1/t/:tenantId/:widgetType（动态 CSP 壳）。
    if (
      isPublicAuthPath(urlPath)
      || isNodeTaskReportRequest(req.method, req.url)
      || isPublicEmbedRoute(req.method, urlPath)
    ) return;
    if (process.env.AUTH_DISABLED === 'true') { (req as any).auth = { userId: 'dev', roles: ['admin'] }; return; }

    // PR-B B-08：三受众物理互斥 — Embed Widget 路由仅接受 aud='mfg-embed-ro'（拒绝 mfg-console / mfg-pad-ro）
    if (isEmbedWidgetRoute(urlPath)) {
      const bearer = (req.headers.authorization ?? '').startsWith('Bearer ')
        ? (req.headers.authorization ?? '').slice('Bearer '.length).trim()
        : '';
      const cookieToken = parseCookieValue(req.headers.cookie, HUMAN_TOKEN_COOKIES.embed);
      const rawToken = bearer || cookieToken;
      const payload = rawToken ? verifyToken(rawToken, { audience: HUMAN_TOKEN_AUDIENCES.embed }) : null;
      if (!payload) return reply.code(401).send({ error: { code: 'EMBED_TOKEN_REQUIRED', message: 'valid mfg-embed-ro token is required' } });
      const boundTenant = typeof payload.tid === 'string' && payload.tid.trim() ? payload.tid.trim() : null;
      const sessionId = typeof payload.sid === 'string' && payload.sid.trim() ? payload.sid.trim() : null;
      const hostOrigin = typeof payload.hostOrigin === 'string' && payload.hostOrigin.trim() ? payload.hostOrigin.trim() : null;
      if (!boundTenant || !sessionId || !hostOrigin) {
        return reply.code(401).send({ error: { code: 'EMBED_TOKEN_INVALID', message: 'embed token missing bound tenant/session/origin claims' } });
      }
      const user = await pool.query('SELECT status FROM users WHERE id=$1', [payload.sub]);
      if (user.rows[0]?.status !== 'active') return reply.code(403).send({ error: 'user_not_active' });
      const memberships = await pool.query(
        `SELECT ut.tenant_id FROM user_tenants ut JOIN tenants t ON t.id=ut.tenant_id
          WHERE ut.user_id=$1 AND ut.tenant_id=$2 AND t.status='active'`,
        [payload.sub, boundTenant],
      );
      if (!memberships.rows[0]) return reply.code(403).send({ error: 'tenant_membership_required' });
      const roles = await pool.query('SELECT role FROM role_assignment WHERE user_id=$1 AND tenant_id=$2', [payload.sub, boundTenant]);
      (req as any).auth = {
        userId: payload.sub,
        roles: roles.rows.map((row) => row.role),
        tenantIds: [boundTenant],
        defaultTenantId: boundTenant,
        tokenAudience: HUMAN_TOKEN_AUDIENCES.embed,
        embedSessionId: sessionId,
        hostOrigin,
      };
      return;
    }

    // PR-B B-08：三受众物理互斥 — /pad 业务路由仅接受 aud='mfg-pad-ro'（拒绝 mfg-console / mfg-embed-ro）
    if (isPadScopedRoute(req.method, urlPath)) {
      const bearer = (req.headers.authorization ?? '').startsWith('Bearer ')
        ? (req.headers.authorization ?? '').slice('Bearer '.length).trim()
        : '';
      const cookieToken = parseCookieValue(req.headers.cookie, HUMAN_TOKEN_COOKIES.pad);
      const rawToken = bearer || cookieToken;
      const payload = rawToken ? verifyToken(rawToken, { audience: HUMAN_TOKEN_AUDIENCES.pad }) : null;
      if (!payload) return reply.code(401).send({ error: { code: 'PAD_TOKEN_REQUIRED', message: 'valid mfg-pad-ro token is required' } });
      const boundTenant = typeof payload.tid === 'string' && payload.tid.trim() ? payload.tid.trim() : null;
      const sessionId = typeof payload.sid === 'string' && payload.sid.trim() ? payload.sid.trim() : null;
      const stationId = typeof payload.stationId === 'string' && payload.stationId.trim() ? payload.stationId.trim() : null;
      if (!boundTenant || !sessionId || !stationId) {
        return reply.code(401).send({ error: { code: 'PAD_TOKEN_INVALID', message: 'pad token missing bound tenant/session/station claims' } });
      }
      const user = await pool.query('SELECT status FROM users WHERE id=$1', [payload.sub]);
      if (user.rows[0]?.status !== 'active') return reply.code(403).send({ error: 'user_not_active' });
      const memberships = await pool.query(
        `SELECT ut.tenant_id FROM user_tenants ut JOIN tenants t ON t.id=ut.tenant_id
          WHERE ut.user_id=$1 AND ut.tenant_id=$2 AND t.status='active'`,
        [payload.sub, boundTenant],
      );
      if (!memberships.rows[0]) return reply.code(403).send({ error: 'tenant_membership_required' });
      const roles = await pool.query('SELECT role FROM role_assignment WHERE user_id=$1 AND tenant_id=$2', [payload.sub, boundTenant]);
      (req as any).auth = {
        userId: payload.sub,
        roles: roles.rows.map((row) => row.role),
        tenantIds: [boundTenant],
        defaultTenantId: boundTenant,
        tokenAudience: HUMAN_TOKEN_AUDIENCES.pad,
        padSessionId: sessionId,
        stationId,
      };
      return;
    }

    const fingerprint = clientCertificateFingerprint(req as unknown as { raw?: { socket?: unknown }; headers?: Record<string, string | string[] | undefined> });
    if (fingerprint) {
      // TC-FLT-02：服务间 mTLS 身份。SERVICE_PRINCIPALS = {"<cert-sha256>":"sec|flt"}；
      // 仅由已验证的 peer certificate 指纹映射，绝不接受请求体/请求头自报。
      let servicePrincipals: Record<string, string> = {};
      try { servicePrincipals = JSON.parse(process.env.SERVICE_PRINCIPALS ?? '{}'); } catch { servicePrincipals = {}; }
      const serviceId = servicePrincipals[fingerprint];
      if (serviceId === 'sec' || serviceId === 'flt') {
        (req as any).auth = { serviceId, serviceTenantId: process.env.SERVICE_TENANT_ID ?? 'default', fingerprint };
        return;
      }
      if (typeof serviceId === 'string' && serviceId.trim() && isExternalServiceAllowedRoute(req.method, urlPath)) {
        (req as any).auth = {
          serviceId: serviceId.trim(),
          serviceTenantId: process.env.SERVICE_TENANT_ID ?? 'default',
          fingerprint,
          externalService: true,
        };
        return;
      }
      if (req.method === 'POST' && req.url === '/api/v1/nodes') { (req as any).auth = { nodeEnrollment: true, fingerprint }; return; }
      const enrolled = await pool.query('SELECT id,tenant_id FROM node WHERE certificate_fingerprint=$1 AND enrollment_status=$2', [fingerprint, 'enrolled']);
      if (!enrolled.rows[0]) return reply.code(401).send({ error: 'node_certificate_not_enrolled' });
      (req as any).auth = { nodeId: enrolled.rows[0].id, tenantId: enrolled.rows[0].tenant_id, fingerprint };
      return;
    }
    const authHeader = (req.headers.authorization ?? '').replace(/^Bearer /, '');
    // P1-7b：纯 Bearer RIT（无 mTLS）。三段 `EAAGP-RIT/v1` 与两段 HMAC human token 物理区分：
    // 这里只做形状判定，**不据形状放行**，随后交给 runtime-identity 完整校验
    //（验签 → claims → 节点登记/纪元 → jti 撤销 → scope）；通过后把已验签的运行身份注入
    // `req.auth`/`req.runtimeIdentity` 供 route-PEP / PDP / 租户解析使用。
    // 失败 fail-closed（401/403/409/503），不降级到 human token 路径；下方 human 路径逐字不变。
    if (looksLikeRuntimeIdentityToken(authHeader)) {
      // G1-B：按注册表选择本次请求的**唯一**受众（未登记 → gateway）。
      const routeTemplate = (req as any).routeOptions?.url ?? (req as any).routerPath ?? null;
      const resolution: EndpointAudienceResolution = resolveEndpointAudience({
        method: req.method,
        routeTemplate: typeof routeTemplate === 'string' ? routeTemplate : null,
        url: req.url,
      });
      (req as any)[REQUEST_ENDPOINT_AUDIENCE_KEY] = resolution;
      try {
        const identity = await authenticateRuntimeIdentity(pool, authHeader, {
          db: pool,
          audience: resolution.audience,
        });
        // 防御纵深：node 的权威租户以服务端 `node` 行为准，claims 不得覆盖（跨租户 → 403）。
        if (identity.kind === 'node' && identity.nodeId) {
          const node = await pool.query('SELECT tenant_id FROM node WHERE id=$1', [identity.nodeId]);
          if (!node.rows[0] || String(node.rows[0].tenant_id) !== identity.tenantId) {
            return reply.code(403).send({
              error: {
                code: 'RUNTIME_IDENTITY_TENANT_MISMATCH',
                message: 'runtime identity tenant does not match the enrolled node tenant',
              },
            });
          }
        }
        attachRuntimeIdentityToRequest(req as any, {
          allowed: true,
          mode: runtimeIdentityMode(),
          identity,
          runtimeActor: runtimeActorOf(identity),
          legacyIdentity: false,
          error: null,
          shadowDeny: null,
        });
        return;
      } catch (error) {
        const failure = toRuntimeIdentityError(error, 'AUTHORIZATION_UNAVAILABLE');
        // AC4/G2：受众拒绝写可辨识 DENY 审计；会计入 details.audienceGate='endpoint-registry'。
        // 审计失败不改变拒绝语义（本来就是拒绝）；actor 来自已验签 token。
        if (failure.code === 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH') {
          await recordRuntimeAudienceDenialAudit(pool, authHeader, req as any, {
            audience: resolution.audience,
            errorCode: failure.code,
            action: 'runtime.endpoint.audience',
            // SEC C3/L4：未路由/非规范路径不把原始 URL 写进 resource（只存模板或常量 `unrouted`）。
            // G1-OL：resource / routeTemplate / endpointId / 行数限速由审计入口按 resolution 自建（O-1/O-5）。
            resolution,
            requestId: typeof (req as any).id === 'string' ? (req as any).id : null,
            // 全局门在 onRequest 执行、不解析请求体：没有可信的会话声明可关联（L3 仅覆盖路由 PEP）。
            declared: null,
            details: { audienceGate: 'endpoint-registry' },
          });
        }
        return reply.code(failure.status).send({ error: failure.toJSON() });
      }
    }
    const cookieMatch = /(?:^|;\s*)mfg_token=([^;]+)/.exec(req.headers.cookie ?? '');
    const cookieToken = cookieMatch ? decodeURIComponent(cookieMatch[1]) : '';
    const payload = verifyToken(authHeader || cookieToken);
    if (!payload) return reply.code(401).send({ error: 'unauthorized' });
    const user = await pool.query('SELECT status FROM users WHERE id=$1', [payload.sub]);
    if (user.rows[0]?.status !== 'active') return reply.code(403).send({ error: 'user_not_active' });
    // 003 S1：角色读取按选定租户过滤（默认租户）；未选定租户 fail-closed 为空。
    // global 为回填 quarantine 桶，不作为可读租户（与 GET /roles/:user 口径一致）。
    const memberships = await pool.query(`SELECT ut.tenant_id,ut.is_default FROM user_tenants ut
      JOIN tenants t ON t.id=ut.tenant_id WHERE ut.user_id=$1 AND t.status='active'`, [payload.sub]);
    const defaultTenantId: string | null = memberships.rows.find((row) => row.is_default)?.tenant_id ?? null;
    const roles = defaultTenantId
      ? await pool.query('SELECT role FROM role_assignment WHERE user_id=$1 AND tenant_id=$2', [payload.sub, defaultTenantId])
      : { rows: [] as Array<{ role: string }> };
    (req as any).auth = {
      userId: payload.sub,
      roles: roles.rows.map((row) => row.role),
      tenantIds: memberships.rows.map((row) => row.tenant_id),
      defaultTenantId,
      tokenAudience: typeof payload.aud === 'string' ? payload.aud : HUMAN_TOKEN_AUDIENCES.console,
      tokenIssuer: typeof payload.iss === 'string' ? payload.iss : null,
      authMethod: typeof payload.authMethod === 'string' ? payload.authMethod : null,
    };
  });
}
