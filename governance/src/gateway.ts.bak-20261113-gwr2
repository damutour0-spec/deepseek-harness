import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import {
  evaluateEgressWithDns,
  evaluateMcpTool,
  loadGatewayPolicy,
  type DnsLookupFn,
  type GatewayPolicy,
} from './gateway-policy.js';
import {
  evaluateDshVersion,
  loadDshVersionLock,
  type DshVersionLock,
} from './dsh-version-policy.js';
import { requireUser, singleTenant, tenantScope } from './fleet-auth.js';

// 对 payload 按字段路径（点分隔）递归脱敏
function maskPath(obj: any, path: string): any {
  const parts = path.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (cur == null || typeof cur !== 'object' || cur[parts[i]] === undefined) return obj;
    cur = cur[parts[i]];
  }
  if (cur != null && typeof cur === 'object' && cur[parts[parts.length - 1]] !== undefined) {
    cur[parts[parts.length - 1]] = '***';
  }
  return obj;
}

interface GatewayOptions {
  policy?: GatewayPolicy;
  dshVersionLock?: DshVersionLock;
  /** 测试注入；生产使用 node:dns/promises.lookup。 */
  dnsLookup?: DnsLookupFn;
}

interface AuditDecision {
  actor: string;
  resource: string;
  action: string;
  dataScope: string;
  allowed: boolean;
  requestId: string;
  reason: string;
}

// 审计是强制项：审计写入失败时拒绝放行（fail-closed），不允许无证据的 allow。
async function auditDecision(pool: Pool, decision: AuditDecision): Promise<void> {
  await pool.query(
    'INSERT INTO authz_log (user_id, resource, action, data_scope, allowed) VALUES ($1,$2,$3,$4,$5)',
    [
      decision.actor,
      decision.resource,
      decision.action,
      JSON.stringify({
        requestId: decision.requestId,
        reason: decision.reason,
        dataScope: decision.dataScope,
      }),
      decision.allowed,
    ],
  );
}

function requestIdOf(req: any): string {
  return String(req?.id ?? req?.requestId ?? 'gateway');
}

/**
 * TC-GW-P1-01 / TC-GW-P1-02：网关规则（脱敏字段 / 限流）的管理权限与租户隔离。
 * 租户网关管理员角色已定名：`tenant-gateway-admin`（旧名 `tenant-admin` 作为 alias 继续兼容，两者等价）。
 * 权限点 `gateway.rules.write` 仍为占位（待 SEC-03 登记）；权限点映射尚未接入（认证钩子不填 auth.permissions，
 * 生产中该路径恒为 false），鉴权以角色为准，权限点路径仅保留、不是唯一通路。
 *
 * 【一期约定（Manager 裁定 2026-11-13）】gateway_rule 表没有 tenant_id 列，一期不改 schema：
 *   - 租户规则用资源名前缀表示：`tenant:<tenantId>:<resource>`；不带前缀的是全局规则（所有租户共用，只有平台管理员能写）。
 *   - 前缀严格解析（parseRuleResource）：前缀必须是小写 `tenant:` 且只能出现在开头；tenantId 只允许 [A-Za-z0-9._-]；
 *     资源名部分不能再含 `tenant:`（拒绝 `tenant:a:tenant:b:x` 这类嵌套 / 伪造）；全局规则名不能含 `tenant:`
 *     （含大小写变体 `Tenant:` 等）；不允许空白和控制字符。解析失败一律 400 GATEWAY_RULE_TENANT_INVALID。
 *   - 二期 OQ：gateway_rule 增加 tenant_id 列（含迁移与历史数据处理），届时替换本前缀约定。
 * 写入：
 *   - 平台管理员：角色 admin（与 auth.ts requireTenantAdmin、asset-production 的 admin 口径一致），可写全局规则和任意租户规则。
 *   - 租户网关管理员：角色 tenant-gateway-admin（alias：tenant-admin），或 auth.permissions 含占位权限点（映射未接入），只能写本租户前缀规则；租户成员资格复用
 *     fleet-auth.tenantScope（只认认证上下文，请求体 tenantId 一律忽略）。
 *   - 节点证书 / 服务身份一律拒绝（人工管理动作）。
 * 读取 / 使用（GET /gateway/rules、/gateway/mask、/gateway/check）：
 *   - 平台管理员可见全部；其他主体只可见全局规则和本租户（认证上下文中的租户）前缀规则；跨租户 403 TENANT_ACCESS_DENIED。
 * 审计：拒绝总写 authz_log（allowed=false；写失败不吞掉原始拒绝）；规则写入允许时先写 authz_log（allowed=true），写失败 fail-closed 503。
 */
export const GATEWAY_RULES_WRITE_PERMISSION = 'gateway.rules.write'; // 占位权限点，待 SEC-03 登记；映射未接入，生产不生效
const GATEWAY_PLATFORM_ADMIN_ROLES = ['admin'];
/** 租户网关管理员：正式名 tenant-gateway-admin；tenant-admin 为旧名 alias，继续兼容。 */
const GATEWAY_TENANT_ADMIN_ROLES = ['tenant-gateway-admin', 'tenant-admin'];
const TENANT_RULE_PREFIX = 'tenant:';
const TENANT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const RESOURCE_FORBIDDEN_CHARS = /[\s\u0000-\u001f\u007f]/;

export type RuleResource =
  | { kind: 'global'; resource: string }
  | { kind: 'tenant'; resource: string; tenantId: string; name: string }
  | { kind: 'invalid'; resource: string; reason: string };

/** 一期前缀约定的严格解析（见上方说明）。 */
export function parseRuleResource(resource: string): RuleResource {
  const invalid = (reason: string): RuleResource => ({ kind: 'invalid', resource, reason });
  if (typeof resource !== 'string' || !resource) return invalid('resource is required');
  if (RESOURCE_FORBIDDEN_CHARS.test(resource)) return invalid('resource must not contain whitespace or control characters');
  const lower = resource.toLowerCase();
  if (!lower.startsWith(TENANT_RULE_PREFIX)) {
    if (lower.includes(TENANT_RULE_PREFIX)) return invalid('global rule names must not contain the reserved tenant: prefix');
    return { kind: 'global', resource };
  }
  if (!resource.startsWith(TENANT_RULE_PREFIX)) return invalid('tenant prefix must be lowercase tenant:');
  const rest = resource.slice(TENANT_RULE_PREFIX.length);
  const idx = rest.indexOf(':');
  if (idx <= 0) return invalid('tenant rules must use tenant:<tenantId>:<resource>');
  const tenantId = rest.slice(0, idx);
  const name = rest.slice(idx + 1);
  if (!TENANT_ID_PATTERN.test(tenantId)) return invalid('tenantId must match [A-Za-z0-9][A-Za-z0-9._-]*');
  if (!name) return invalid('tenant rules must use tenant:<tenantId>:<resource>');
  if (name.toLowerCase().includes(TENANT_RULE_PREFIX)) return invalid('nested tenant: prefix is not allowed');
  return { kind: 'tenant', resource, tenantId, name };
}

function scopeOfRule(parsed: RuleResource): string {
  if (parsed.kind === 'global') return 'global';
  if (parsed.kind === 'tenant') return `tenant:${parsed.tenantId}`;
  return 'invalid';
}

type RuleWriteDecision =
  | { allowed: true; reason: string; scope: string }
  | { allowed: false; status: number; reason: string; message: string; scope: string };

type AuthzFailure = { status: number; code: string; message: string };

function authzFailureOf(error: any, fallbackStatus = 403, fallbackCode = 'TENANT_ACCESS_DENIED'): AuthzFailure {
  return {
    status: typeof error?.status === 'number' ? error.status : fallbackStatus,
    code: typeof error?.code === 'string' ? error.code : fallbackCode,
    message: typeof error?.message === 'string' ? error.message : 'access denied',
  };
}

function principalOf(req: any): string {
  const auth = req?.auth ?? {};
  return String(auth.userId ?? auth.serviceId ?? auth.nodeId ?? 'anonymous');
}

/** check 类接口沿用原有 actor 回退值 'gateway'（未注入身份的进程内调用）；有身份时记真实主体。 */
function checkActorOf(req: any): string {
  const auth = req?.auth ?? {};
  return String(auth.userId ?? auth.serviceId ?? auth.nodeId ?? 'gateway');
}

const authDisabled = () => process.env.AUTH_DISABLED === 'true';

function isPlatformAdmin(req: any): boolean {
  const auth = req?.auth ?? {};
  const roles: string[] = Array.isArray(auth.roles) ? auth.roles : [];
  return Boolean(auth.userId) && roles.some((role) => GATEWAY_PLATFORM_ADMIN_ROLES.includes(role));
}

function decideRuleWrite(req: any, resource: string): RuleWriteDecision {
  const parsed = parseRuleResource(resource);
  const scope = scopeOfRule(parsed);
  if (authDisabled()) return { allowed: true, reason: 'AUTH_DISABLED', scope };
  const auth = (req as any).auth ?? {};
  if (auth.nodeId || auth.serviceId || auth.nodeEnrollment) {
    return { allowed: false, status: 403, reason: 'GATEWAY_RULES_HUMAN_ONLY', message: 'node or service principals cannot write gateway rules', scope };
  }
  try {
    requireUser(req);
  } catch (error: any) {
    const failure = authzFailureOf(error, 401, 'HUMAN_IDENTITY_REQUIRED');
    return { allowed: false, status: failure.status, reason: failure.code, message: failure.message, scope };
  }
  const roles: string[] = Array.isArray(auth.roles) ? auth.roles : [];
  const permissions: string[] = Array.isArray(auth.permissions) ? auth.permissions : [];
  if (isPlatformAdmin(req)) {
    return { allowed: true, reason: 'PLATFORM_ADMIN', scope };
  }
  const tenantAdmin = roles.some((role) => GATEWAY_TENANT_ADMIN_ROLES.includes(role))
    || permissions.includes(GATEWAY_RULES_WRITE_PERMISSION);
  if (!tenantAdmin) {
    return { allowed: false, status: 403, reason: 'AUTHZ_DENIED', message: `${GATEWAY_RULES_WRITE_PERMISSION} is required`, scope };
  }
  if (parsed.kind === 'invalid') {
    return { allowed: false, status: 400, reason: 'GATEWAY_RULE_TENANT_INVALID', message: parsed.reason, scope };
  }
  if (parsed.kind === 'global') {
    return { allowed: false, status: 403, reason: 'GATEWAY_RULES_PLATFORM_SCOPE', message: 'global gateway rules require a platform admin; tenant admins may only write tenant:<tenantId>:<resource>', scope };
  }
  try {
    tenantScope(req, parsed.tenantId);
  } catch (error: any) {
    const failure = authzFailureOf(error);
    return { allowed: false, status: failure.status, reason: failure.code, message: failure.message, scope };
  }
  return { allowed: true, reason: 'TENANT_ADMIN', scope };
}

/** 读取 / 使用规则时的可见范围：平台管理员（及 AUTH_DISABLED 开发模式）可见全部；其他主体按认证上下文的租户。 */
type RuleVisibility = { all: boolean; tenants: string[] };

function ruleVisibilityOf(req: any): RuleVisibility {
  if (authDisabled()) return { all: true, tenants: [] };
  const auth = req?.auth ?? {};
  if (isPlatformAdmin(req)) {
    return { all: true, tenants: Array.isArray(auth.tenantIds) ? auth.tenantIds : [] };
  }
  try {
    return { all: false, tenants: tenantScope(req) };
  } catch (error: any) {
    // 无租户成员资格的用户仍可见全局规则，但看不到任何租户规则。
    if (error?.code === 'TENANT_MEMBERSHIP_REQUIRED') return { all: false, tenants: [] };
    throw error;
  }
}

function canAccessRule(visibility: RuleVisibility, parsed: RuleResource): boolean {
  if (parsed.kind === 'global') return true;
  if (parsed.kind === 'tenant') return visibility.all || visibility.tenants.includes(parsed.tenantId);
  return false;
}

/**
 * 全局规则的限流计数按租户分桶，防止一个租户把共享资源的配额耗尽。
 * 请求体 tenantId 只作选择器，必须属于认证上下文（fleet-auth.singleTenant）；平台管理员可指定任意租户。
 */
function rateLimitTenantOf(req: any, visibility: RuleVisibility, requested: unknown): string {
  if (authDisabled()) return typeof requested === 'string' && requested ? requested : 'default';
  if (visibility.all) {
    if (requested !== undefined && requested !== null && (typeof requested !== 'string' || !requested)) {
      throw { status: 400, code: 'TENANT_ID_INVALID', message: 'tenantId must be a non-empty string' };
    }
    if (typeof requested === 'string') return requested;
    const auth = req?.auth ?? {};
    if (typeof auth.defaultTenantId === 'string' && auth.defaultTenantId) return auth.defaultTenantId;
    return visibility.tenants.length === 1 ? visibility.tenants[0]! : 'platform';
  }
  return singleTenant(req, requested === null ? undefined : requested);
}

/**
 * egress / mcp / version 三个 check 接口的租户与会话口径（TC-GW-P1-02）：
 * - tenantId 以认证上下文为准：请求体 tenantId 只作选择器，不属于调用方（用户成员资格 / 节点证书租户 / 服务身份租户）
 *   即拒绝（403 TENANT_ACCESS_DENIED，写 authz_log）；未带 tenantId 时由身份推导，不拒绝（兼容现有 PEP 调用方）。
 * - sessionId：治理面目前无法校验会话归属，只以 claimedSessionId 记录，并标 sessionVerified=false，不作为权威字段。
 * - 未注入身份（仅进程内嵌入 / 测试；生产 onRequest 钩子已对 /gateway/* 强制认证）：tenantSource 标为 unverified。
 */
type CheckScope = {
  tenantId: string | null;
  tenantIds?: string[];
  tenantSource: string;
  claimedTenantId: unknown;
  claimedSessionId: string | null;
  sessionVerified: false;
};

function resolveCheckScope(req: any, body: any): CheckScope {
  const rawTenant = body?.tenantId;
  const claimed = rawTenant === undefined || rawTenant === null ? null : rawTenant;
  if (claimed !== null && (typeof claimed !== 'string' || !claimed)) {
    throw { status: 400, code: 'TENANT_ID_INVALID', message: 'tenantId must be a non-empty string' };
  }
  const rawSession = body?.sessionId;
  const base = {
    claimedTenantId: claimed,
    claimedSessionId: rawSession === undefined || rawSession === null ? null : String(rawSession),
    sessionVerified: false as const,
  };
  if (authDisabled()) return { ...base, tenantId: claimed, tenantSource: 'auth-disabled-unverified' };
  const auth = req?.auth ?? {};
  if (!auth.userId && !auth.nodeId && !auth.serviceId) {
    return { ...base, tenantId: null, tenantSource: 'unauthenticated-unverified' };
  }
  if (isPlatformAdmin(req)) {
    if (claimed !== null) return { ...base, tenantId: claimed, tenantSource: 'platform-admin-selector' };
    return { ...base, tenantId: auth.defaultTenantId ?? null, tenantSource: 'identity' };
  }
  let tenants: string[];
  try {
    tenants = tenantScope(req, claimed ?? undefined);
  } catch (error) {
    if (claimed !== null) throw error;
    return { ...base, tenantId: null, tenantSource: 'identity-none' };
  }
  if (claimed !== null) return { ...base, tenantId: claimed, tenantSource: 'identity-verified' };
  if (tenants.length === 1) return { ...base, tenantId: tenants[0]!, tenantSource: 'identity' };
  return { ...base, tenantId: null, tenantIds: tenants, tenantSource: 'identity-multi' };
}

async function denyWithAudit(
  pool: Pool,
  req: any,
  reply: any,
  input: { actor?: string; resource: string; action: string; dataScope: string; failure: AuthzFailure },
) {
  const requestId = requestIdOf(req);
  await auditDecision(pool, {
    actor: input.actor ?? principalOf(req),
    resource: input.resource,
    action: input.action,
    dataScope: input.dataScope,
    allowed: false,
    requestId,
    reason: input.failure.code,
  }).catch(() => {});
  return reply.code(input.failure.status).send({
    error: { code: input.failure.code, message: input.failure.message, requestId },
  });
}

export function registerGateway(app: FastifyInstance, pool: Pool, options: GatewayOptions = {}) {
  const policy = options.policy ?? loadGatewayPolicy();
  const dshVersionLock = options.dshVersionLock ?? loadDshVersionLock();

  // 规则列表（TC-GW-P1-02：非平台管理员只可见全局规则和本租户前缀规则）
  app.get('/gateway/rules', async (req, reply) => {
    let visibility: RuleVisibility;
    try {
      visibility = ruleVisibilityOf(req);
    } catch (error) {
      return denyWithAudit(pool, req, reply, {
        resource: 'gateway_rule:*', action: 'gateway.rules.read', dataScope: 'list', failure: authzFailureOf(error, 401),
      });
    }
    const { rows } = await pool.query('SELECT * FROM gateway_rule ORDER BY resource');
    if (visibility.all) return rows;
    return rows.filter((row: any) => canAccessRule(visibility, parseRuleResource(String(row?.resource ?? ''))));
  });

  // 创建/更新规则
  app.post('/gateway/rules', async (req, reply) => {
    // TC-GW-P1-01：先鉴权（管理权限 + 租户限定），拒绝写 authz_log，再校验参数和落库。
    const b = (req.body ?? {}) as any;
    const requestId = requestIdOf(req);
    const resource = typeof b.resource === 'string' ? b.resource : String(b.resource ?? '');
    const decision = decideRuleWrite(req, resource);
    const audit: AuditDecision = {
      actor: principalOf(req),
      resource: `gateway_rule:${resource || 'unknown'}`,
      action: GATEWAY_RULES_WRITE_PERMISSION,
      dataScope: decision.scope,
      allowed: decision.allowed,
      requestId,
      reason: decision.reason,
    };
    if (!decision.allowed) {
      await auditDecision(pool, audit).catch(() => {});
      return reply.code(decision.status).send({
        error: { code: decision.reason, message: decision.message, requestId },
      });
    }
    if (!b.resource) return reply.code(400).send({ error: 'resource_required' });
    const parsed = parseRuleResource(resource);
    if (parsed.kind === 'invalid') {
      return reply.code(400).send({
        error: { code: 'GATEWAY_RULE_TENANT_INVALID', message: parsed.reason, requestId },
      });
    }
    try {
      await auditDecision(pool, audit);
    } catch {
      return reply.code(503).send({
        error: { code: 'GATEWAY_AUDIT_UNAVAILABLE', message: 'audit persistence failed; request denied', requestId },
      });
    }
    const { rows } = await pool.query(
      `INSERT INTO gateway_rule (id, resource, mask_fields, rate_limit) VALUES ($1,$2,$3,$4)
       ON CONFLICT (resource) DO UPDATE SET mask_fields=EXCLUDED.mask_fields, rate_limit=EXCLUDED.rate_limit, updated_at=now()
       RETURNING *`,
      [`gateway.${resource}`, resource, b.maskFields ?? [], b.rateLimit ?? 60],
    );
    return rows[0];
  });

  // 脱敏：对 payload 按该资源的 mask_fields 打码
  // TC-GW-P1-02：跨租户前缀资源在查库前即拒绝（不暴露别租户的脱敏字段，也不暴露规则是否存在）。
  app.post('/gateway/mask', async (req, reply) => {
    const b = (req.body ?? {}) as any;
    const requestId = requestIdOf(req);
    const auditResource = `gateway_rule:${b.resource ? String(b.resource) : 'unknown'}`;
    let visibility: RuleVisibility;
    try {
      visibility = ruleVisibilityOf(req);
    } catch (error) {
      return denyWithAudit(pool, req, reply, {
        resource: auditResource, action: 'gateway.mask', dataScope: 'unknown', failure: authzFailureOf(error, 401),
      });
    }
    if (!b.resource || b.payload === undefined) return reply.code(400).send({ error: 'resource_payload_required' });
    const resource = String(b.resource);
    const parsed = parseRuleResource(resource);
    if (parsed.kind === 'invalid') {
      return reply.code(400).send({ error: { code: 'GATEWAY_RULE_TENANT_INVALID', message: parsed.reason, requestId } });
    }
    if (!canAccessRule(visibility, parsed)) {
      return denyWithAudit(pool, req, reply, {
        resource: auditResource, action: 'gateway.mask', dataScope: scopeOfRule(parsed),
        failure: { status: 403, code: 'TENANT_ACCESS_DENIED', message: 'principal is not a member of the rule tenant' },
      });
    }
    const { rows } = await pool.query('SELECT mask_fields FROM gateway_rule WHERE resource=$1', [resource]);
    const fields = (rows[0]?.mask_fields ?? []) as string[];
    const masked = JSON.parse(JSON.stringify(b.payload));
    for (const f of fields) maskPath(masked, f);
    return { resource, payload: masked };
  });

  // 限流检查（进程内计数，简单版；生产换 Redis 计数）
  // TC-GW-P1-02：租户前缀资源只允许本租户（或平台管理员）计数；全局资源按租户分桶计数，防止跨租户耗尽配额。
  const counters = new Map<string, { window: number; count: number }>();
  app.post('/gateway/check', async (req, reply) => {
    const b = (req.body ?? {}) as any;
    const requestId = requestIdOf(req);
    const auditResource = `gateway_rule:${b.resource ? String(b.resource) : 'unknown'}`;
    let visibility: RuleVisibility;
    try {
      visibility = ruleVisibilityOf(req);
    } catch (error) {
      return denyWithAudit(pool, req, reply, {
        resource: auditResource, action: 'gateway.ratelimit', dataScope: 'unknown', failure: authzFailureOf(error, 401),
      });
    }
    if (!b.resource) return reply.code(400).send({ error: 'resource_required' });
    const resource = String(b.resource);
    const parsed = parseRuleResource(resource);
    if (parsed.kind === 'invalid') {
      return reply.code(400).send({ error: { code: 'GATEWAY_RULE_TENANT_INVALID', message: parsed.reason, requestId } });
    }
    if (!canAccessRule(visibility, parsed)) {
      return denyWithAudit(pool, req, reply, {
        resource: auditResource, action: 'gateway.ratelimit', dataScope: scopeOfRule(parsed),
        failure: { status: 403, code: 'TENANT_ACCESS_DENIED', message: 'principal is not a member of the rule tenant' },
      });
    }
    let counterTenant: string;
    if (parsed.kind === 'tenant') {
      counterTenant = parsed.tenantId;
    } else {
      try {
        counterTenant = rateLimitTenantOf(req, visibility, b.tenantId);
      } catch (error) {
        return denyWithAudit(pool, req, reply, {
          resource: auditResource, action: 'gateway.ratelimit',
          dataScope: JSON.stringify({ scope: 'global', claimedTenantId: b.tenantId ?? null }),
          failure: authzFailureOf(error),
        });
      }
    }
    const { rows } = await pool.query('SELECT rate_limit FROM gateway_rule WHERE resource=$1', [resource]);
    const limit = rows[0]?.rate_limit ?? 60;
    const now = Math.floor(Date.now() / 60000);
    const key = `${counterTenant}\u0000${resource}`;
    const c = counters.get(key) ?? { window: now, count: 0 };
    if (c.window !== now) {
      c.window = now;
      c.count = 0;
    }
    c.count += 1;
    counters.set(key, c);
    return { resource, tenantId: counterTenant, allowed: c.count <= limit, count: c.count, limit };
  });

  // 出站域名白名单检查（TC-GW-01）+ DNS 解析后二次校验（GW-02）
  // 调用方：网关出站代理/HTTP 客户端在发起请求前必须调用本接口；
  // 部署层还必须用 egress proxy/防火墙拦截所有直连流量，防止绕过。
  app.post('/gateway/egress/check', async (req, reply) => {
    const b = req.body as any;
    const requestId = requestIdOf(req);
    if (!b || (!b.url && !b.host)) {
      return reply.code(400).send({
        error: { code: 'EGRESS_TARGET_REQUIRED', message: 'url or host is required', requestId },
      });
    }
    // TC-GW-P1-02：tenantId 以认证上下文为准，不一致即拒绝（在 DNS 解析前），sessionId 只作 claimed 记录。
    let scope: CheckScope;
    try {
      scope = resolveCheckScope(req, b);
    } catch (error) {
      return denyWithAudit(pool, req, reply, {
        actor: checkActorOf(req), resource: `egress:${String(b.url ?? b.host)}`, action: 'gateway.egress',
        dataScope: JSON.stringify({ claimedTenantId: b.tenantId ?? null, claimedSessionId: b.sessionId ?? null, sessionVerified: false }),
        failure: authzFailureOf(error),
      });
    }
    const decision = await evaluateEgressWithDns(
      policy,
      String(b.url ?? b.host),
      options.dnsLookup,
    );
    try {
      await auditDecision(pool, {
        actor: checkActorOf(req),
        resource: `egress:${decision.host ?? String(b.url ?? b.host)}`,
        action: 'gateway.egress',
        dataScope: JSON.stringify({
          ...scope,
          resolvedIps: decision.resolvedIps,
          pinnedIp: decision.pinnedIp,
          blockedIp: decision.blockedIp,
        }),
        allowed: decision.allowed,
        requestId,
        reason: decision.reason,
      });
    } catch {
      return reply.code(503).send({
        error: { code: 'GATEWAY_AUDIT_UNAVAILABLE', message: 'audit persistence failed; request denied', requestId },
      });
    }
    if (!decision.allowed) {
      return reply.code(403).send({
        error: {
          code: decision.reason,
          message: `egress to ${decision.host ?? 'unknown host'} denied by gateway policy`,
          requestId,
        },
        host: decision.host,
        resolvedIps: decision.resolvedIps,
        blockedIp: decision.blockedIp,
      });
    }
    return {
      allowed: true,
      host: decision.host,
      matchedRule: decision.matchedRule,
      resolvedIps: decision.resolvedIps,
      pinnedIp: decision.pinnedIp,
      requestId,
    };
  });

  // MCP Server/Tool 白名单检查（TC-GW-01）
  // 支持 server+tool 或 runtimeToolName（mcp__<server>__<tool>）。
  app.post('/gateway/mcp/check', async (req, reply) => {
    const b = req.body as any;
    const requestId = requestIdOf(req);
    if (!b || (!b.server && !b.runtimeToolName)) {
      return reply.code(400).send({
        error: { code: 'MCP_TOOL_REQUIRED', message: 'server/tool or runtimeToolName is required', requestId },
      });
    }
    // TC-GW-P1-02：同 egress，tenantId 以认证上下文为准；PEP 现有调用只带 sessionId，不受影响。
    let scope: CheckScope;
    try {
      scope = resolveCheckScope(req, b);
    } catch (error) {
      return denyWithAudit(pool, req, reply, {
        actor: checkActorOf(req), resource: `mcp:${String(b.server ?? b.runtimeToolName)}:${String(b.tool ?? 'unknown')}`, action: 'gateway.mcp',
        dataScope: JSON.stringify({ claimedTenantId: b.tenantId ?? null, claimedSessionId: b.sessionId ?? null, sessionVerified: false }),
        failure: authzFailureOf(error),
      });
    }
    const decision = evaluateMcpTool(policy, {
      server: b.server,
      tool: b.tool,
      runtimeToolName: b.runtimeToolName,
    });
    try {
      await auditDecision(pool, {
        actor: checkActorOf(req),
        resource: `mcp:${decision.server ?? 'unknown'}:${decision.tool ?? 'unknown'}`,
        action: 'gateway.mcp',
        dataScope: JSON.stringify(scope),
        allowed: decision.allowed,
        requestId,
        reason: decision.reason,
      });
    } catch {
      return reply.code(503).send({
        error: { code: 'GATEWAY_AUDIT_UNAVAILABLE', message: 'audit persistence failed; request denied', requestId },
      });
    }
    if (!decision.allowed) {
      return reply.code(403).send({
        error: {
          code: decision.reason,
          message: `MCP tool ${decision.server ?? '?'}:${decision.tool ?? '?'} denied by gateway policy`,
          requestId,
        },
        server: decision.server,
        tool: decision.tool,
      });
    }
    return {
      allowed: true,
      server: decision.server,
      tool: decision.tool,
      matchedRule: decision.matchedRule,
      requestId,
    };
  });

  // DSH 版本锁定检查（TC-SEC-03 联动）
  // 锁定版本唯一来源：governance/config/dsh-version.lock；未匹配则拒绝，不静默放行。
  app.get('/gateway/version-policy', async () => ({
    lockedVersion: dshVersionLock.lockedVersion,
    upgradePolicy: dshVersionLock.upgradePolicy,
    regressionRequired: dshVersionLock.regressionRequired,
    updatedAt: dshVersionLock.updatedAt ?? null,
    note: dshVersionLock.note ?? null,
  }));

  app.post('/gateway/version/check', async (req, reply) => {
    const b = req.body as any;
    const requestId = requestIdOf(req);
    const actual = typeof b?.version === 'string' ? b.version : null;
    // TC-GW-P1-02：同 egress，tenantId 以认证上下文为准；resourceId 未校验，只作 claimedResourceId 记录。
    let scope: CheckScope;
    try {
      scope = resolveCheckScope(req, b);
    } catch (error) {
      return denyWithAudit(pool, req, reply, {
        actor: checkActorOf(req), resource: `dsh-version:${actual ?? 'unknown'}`, action: 'gateway.dsh-version',
        dataScope: JSON.stringify({ claimedTenantId: b?.tenantId ?? null, claimedResourceId: b?.resourceId ?? null, sessionVerified: false }),
        failure: authzFailureOf(error),
      });
    }
    const decision = evaluateDshVersion(dshVersionLock, actual);
    try {
      await auditDecision(pool, {
        actor: checkActorOf(req),
        resource: `dsh-version:${actual ?? 'unknown'}`,
        action: 'gateway.dsh-version',
        dataScope: JSON.stringify({ claimedResourceId: b?.resourceId ?? null, ...scope }),
        allowed: decision.allowed,
        requestId,
        reason: decision.reason,
      });
    } catch {
      return reply.code(503).send({
        error: { code: 'GATEWAY_AUDIT_UNAVAILABLE', message: 'audit persistence failed; request denied', requestId },
      });
    }
    if (!decision.allowed) {
      const status = decision.reason === 'DSH_VERSION_UNKNOWN' ? 400 : 409;
      return reply.code(status).send({
        error: {
          code: decision.reason,
          message:
            decision.reason === 'DSH_VERSION_UNKNOWN'
              ? 'DSH runtime version is required'
              : `DSH runtime ${actual} is not the locked version ${dshVersionLock.lockedVersion}`,
          requestId,
        },
        lockedVersion: dshVersionLock.lockedVersion,
        actualVersion: actual,
        upgradePolicy: dshVersionLock.upgradePolicy,
      });
    }
    return {
      allowed: true,
      lockedVersion: dshVersionLock.lockedVersion,
      actualVersion: actual,
      requestId,
    };
  });
}
