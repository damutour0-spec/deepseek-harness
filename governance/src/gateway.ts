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
import { RUNTIME_IDENTITY_GATEWAY_AUDIENCE, RUNTIME_IDENTITY_TOOL_INVOKE_SCOPES } from './runtime-identity/claims.js';
import { declareEndpointAudience } from './runtime-identity/audience-registry.js';
import { attachRuntimeIdentityToRequest, authorizeRuntimeOperation } from './runtime-identity/pep.js';
import { recordRuntimeAuditEvent } from './runtime-identity/audit.js';

/** MCP Server/Tool 白名单检查端点（G1-B 端点受众注册表键之一）。 */
export const GATEWAY_MCP_CHECK_PATH = '/gateway/mcp/check';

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
  /** 测试注入：限流窗口时钟（毫秒）；生产使用 Date.now。 */
  now?: () => number;
  /** 限流计数键数上限；未提供时读环境变量 GATEWAY_RATELIMIT_MAX_KEYS，非法值回退默认。 */
  rateLimitMaxKeys?: number;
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
 * 权限点 `gateway.rules.write` 已登记于 SEC-03（canonical 为 `sec.gatewayrules.manage`，`gateway.rules.write` 为其 alias）；
 * 权限点映射尚未接入（TC-D3-SEC-05；认证钩子不填 auth.permissions，生产中该路径恒为 false），当前只按角色生效，
 * 权限点路径仅保留、不是唯一通路。
 * 方案 C（Manager 裁定 2026-11-13 17:37，SEC-03 §11 第 2 条，TC-D3-SEC-05；18:54 扩到权限点路径）：持有租户级管理角色
 * （tenant-gateway-admin / tenant-admin）或权限点 gateway.rules.write 的用户，一期只能属于一个租户；使用时 tenantIds 去重后
 * 数量 !== 1（含 0 个）即 fail-closed（403 TENANT_ADMIN_SINGLE_TENANT_REQUIRED，写 authz_log），不因 defaultTenantId 或
 * 规则前缀放宽。平台管理员不受此限。授予侧校验归 SEC（policy.ts）。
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
export const GATEWAY_RULES_WRITE_PERMISSION = 'gateway.rules.write'; // 已登记于 SEC-03（canonical sec.gatewayrules.manage）；映射未接入（SEC-05），当前只按角色生效
const GATEWAY_PLATFORM_ADMIN_ROLES = ['admin'];
/** 租户网关管理员：正式名 tenant-gateway-admin；tenant-admin 为旧名 alias，继续兼容。 */
const GATEWAY_TENANT_ADMIN_ROLES = ['tenant-gateway-admin', 'tenant-admin'];
const TENANT_RULE_PREFIX = 'tenant:';
const TENANT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const RESOURCE_FORBIDDEN_CHARS = /[\s\u0000-\u001f\u007f]/;
/** Unicode 格式字符（零宽空格 U+200B、零宽连接符、BOM、双向控制符等），一律拒绝。 */
const RESOURCE_FORMAT_CHARS = /\p{Cf}/u;

/**
 * 检查名称在“规范化后”是否含保留前缀 tenant:（第二轮加固）：
 * NFKC 归一化（全角 ｔｅｎａｎｔ： → tenant:）+ 百分号解码（循环 4 次、每次解一层，能拦住最多 4 层编码，5 层及以上不再识别；%74enant%3A → tenant:）+ 再 NFKC + 小写。
 * 解码失败的片段保留原样继续检查。同形异体字（如西里尔字母 е）NFKC 不处理，见部署说明已知限制。
 */
function containsReservedTenantMarker(name: string): boolean {
  const variants = new Set<string>();
  let cur = name;
  for (let i = 0; i < 4; i++) {
    const norm = cur.normalize('NFKC');
    variants.add(cur.toLowerCase());
    variants.add(norm.toLowerCase());
    let decoded = norm;
    try {
      decoded = decodeURIComponent(norm);
    } catch {
      decoded = norm.replace(/%([0-9a-fA-F]{2})/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
    }
    if (decoded === cur) break;
    cur = decoded;
  }
  variants.add(cur.normalize('NFKC').toLowerCase());
  for (const v of variants) {
    if (v.replace(/\p{Cf}/gu, '').includes(TENANT_RULE_PREFIX)) return true;
  }
  return false;
}

export type RuleResource =
  | { kind: 'global'; resource: string }
  | { kind: 'tenant'; resource: string; tenantId: string; name: string }
  | { kind: 'invalid'; resource: string; reason: string };

/** 一期前缀约定的严格解析（见上方说明）。 */
export function parseRuleResource(resource: string): RuleResource {
  const invalid = (reason: string): RuleResource => ({ kind: 'invalid', resource, reason });
  if (typeof resource !== 'string' || !resource) return invalid('resource is required');
  if (RESOURCE_FORBIDDEN_CHARS.test(resource)) return invalid('resource must not contain whitespace or control characters');
  if (RESOURCE_FORMAT_CHARS.test(resource)) return invalid('resource must not contain Unicode format characters (e.g. zero-width space)');
  const lower = resource.toLowerCase();
  if (!lower.startsWith(TENANT_RULE_PREFIX)) {
    if (containsReservedTenantMarker(resource)) {
      return invalid('global rule names must not contain the reserved tenant: prefix (checked after NFKC normalization and percent-decoding)');
    }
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
  if (containsReservedTenantMarker(name)) return invalid('nested tenant: prefix is not allowed');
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
  // P1-7：RIT 认证后 auth.runtimeIdentity 是权威运行身份（审计可按 runtime identity 聚合）。
  return String(auth.runtimeIdentity ?? auth.userId ?? auth.serviceId ?? auth.nodeId ?? 'gateway');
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
  // 方案 C 使用侧拒绝：租户级管理角色或权限点 gateway.rules.write 的持有者（到这里 tenantAdmin 必为 true），
  // 必须恰好属于一个租户（去重后），否则 fail-closed（Manager 2026-11-13 18:54 扩到权限点路径）。
  {
    const memberTenants = Array.isArray(auth.tenantIds)
      ? [...new Set(auth.tenantIds.filter((item: unknown) => typeof item === 'string' && item))]
      : [];
    if (memberTenants.length !== 1) {
      return {
        allowed: false, status: 403, reason: 'TENANT_ADMIN_SINGLE_TENANT_REQUIRED',
        message: `tenant-level gateway rule admins (role or ${GATEWAY_RULES_WRITE_PERMISSION}) require exactly one tenant membership (found ${memberTenants.length}); phase-1 rule (SEC-05 option C)`,
        scope,
      };
    }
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

/** 限流计数键数上限默认值；可用环境变量 GATEWAY_RATELIMIT_MAX_KEYS 覆盖（正整数），非法值回退默认并告警。 */
export const GATEWAY_RATELIMIT_DEFAULT_MAX_KEYS = 10000;

export function resolveRateLimitMaxKeys(option: unknown, envValue: string | undefined, warn?: (message: string) => void): number {
  const valid = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
  if (valid(option)) return option;
  if (envValue === undefined || envValue === '') return GATEWAY_RATELIMIT_DEFAULT_MAX_KEYS;
  const parsed = /^\d+$/.test(envValue.trim()) ? Number(envValue.trim()) : NaN;
  if (valid(parsed)) return parsed;
  warn?.(`GATEWAY_RATELIMIT_MAX_KEYS=${JSON.stringify(envValue)} is invalid; falling back to ${GATEWAY_RATELIMIT_DEFAULT_MAX_KEYS}`);
  return GATEWAY_RATELIMIT_DEFAULT_MAX_KEYS;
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
  // G1-B：声明本端点的 RIT 受众（启动期与 RUNTIME_AUDIENCE_REGISTRY 比对；不一致即启动失败）。
  declareEndpointAudience(app, {
    id: 'gateway.mcp.check',
    method: 'POST',
    path: GATEWAY_MCP_CHECK_PATH,
    audience: RUNTIME_IDENTITY_GATEWAY_AUDIENCE,
    module: 'gateway.ts',
    registrar: 'registerGateway',
  });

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
    if (visibility.all) {
      const { rows } = await pool.query('SELECT * FROM gateway_rule ORDER BY resource');
      return rows;
    }
    // 第二轮：在 SQL 层按租户前缀过滤（参数化）。只取两类行：
    //   1. 不含 tenant:（大小写不敏感）的行——全局规则候选；
    //   2. 前缀与 `tenant:<本租户>:` 逐字等值（left(resource, 前缀长度) = 前缀）的行——精确到冒号，不用 LIKE，
    //      因此 tenant:1: 不会匹配 tenant:10:，租户 ID 中的 % / _ 也不需要转义。
    // SQL 结果再经 parseRuleResource 复核：不合规的旧规则名（大写前缀、全角/百分号编码的 tenant: 等）继续对非管理员隐藏。
    const prefixes = visibility.tenants
      .filter((tenantId) => TENANT_ID_PATTERN.test(tenantId))
      .map((tenantId) => `${TENANT_RULE_PREFIX}${tenantId}:`);
    const { rows } = await pool.query(
      `SELECT * FROM gateway_rule
        WHERE strpos(lower(resource), 'tenant:') = 0
           OR EXISTS (SELECT 1 FROM unnest($1::text[]) AS p(prefix) WHERE left(resource, char_length(p.prefix)) = p.prefix)
        ORDER BY resource`,
      [prefixes],
    );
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
    if (!b.resource) {
      // 第二轮：已通过鉴权（如平台管理员）但参数非法时，同样写 deny 审计。
      await auditDecision(pool, { ...audit, allowed: false, reason: 'resource_required' }).catch(() => {});
      return reply.code(400).send({ error: 'resource_required' });
    }
    const parsed = parseRuleResource(resource);
    if (parsed.kind === 'invalid') {
      await auditDecision(pool, { ...audit, allowed: false, reason: 'GATEWAY_RULE_TENANT_INVALID', dataScope: 'invalid' }).catch(() => {});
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

  // 限流检查（进程内计数，简单版；生产换 Redis 计数——二期 OQ，一期单实例部署）
  // TC-GW-P1-02：租户前缀资源只允许本租户（或平台管理员）计数；全局资源按租户分桶计数，防止跨租户耗尽配额。
  // 第二轮：计数键数上限 + 按窗口过期清理；新键超过上限时 fail-closed（503 GATEWAY_RATELIMIT_CAPACITY，写审计）。
  const counters = new Map<string, { window: number; count: number }>();
  const clock = options.now ?? Date.now;
  const rateLimitMaxKeys = resolveRateLimitMaxKeys(options.rateLimitMaxKeys, process.env.GATEWAY_RATELIMIT_MAX_KEYS, (message) => app.log?.warn?.(message));
  let lastSweepWindow = -1;
  const sweepExpired = (window: number) => {
    if (lastSweepWindow === window) return;
    for (const [key, entry] of counters) if (entry.window < window) counters.delete(key);
    lastSweepWindow = window;
  };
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
    const now = Math.floor(clock() / 60000);
    const key = `${counterTenant}\u0000${resource}`;
    sweepExpired(now);
    if (!counters.has(key) && counters.size >= rateLimitMaxKeys) {
      return denyWithAudit(pool, req, reply, {
        resource: auditResource, action: 'gateway.ratelimit',
        dataScope: JSON.stringify({ scope: scopeOfRule(parsed), tenantId: counterTenant, keys: counters.size, maxKeys: rateLimitMaxKeys }),
        failure: { status: 503, code: 'GATEWAY_RATELIMIT_CAPACITY', message: 'rate-limit counter capacity exhausted; request denied (fail-closed)' },
      });
    }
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
        tenantId: scope.tenantId,
        tenantSource: scope.tenantSource,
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
        tenantId: scope.tenantId,
        tenantSource: scope.tenantSource,
      });
    }
    // TC-GW-02-LOG：返回按身份判定的租户，供出站代理写日志（与 authz_log 用 requestId 关联）；新增字段，不改原有字段。
    return {
      allowed: true,
      host: decision.host,
      matchedRule: decision.matchedRule,
      resolvedIps: decision.resolvedIps,
      pinnedIp: decision.pinnedIp,
      requestId,
      tenantId: scope.tenantId,
      tenantSource: scope.tenantSource,
    };
  });

  // MCP Server/Tool 白名单检查（TC-GW-01）
  // 支持 server+tool 或 runtimeToolName（mcp__<server>__<tool>）。
  app.post(GATEWAY_MCP_CHECK_PATH, async (req, reply) => {
    const b = req.body as any;
    const requestId = requestIdOf(req);
    if (!b || (!b.server && !b.runtimeToolName)) {
      return reply.code(400).send({
        error: { code: 'MCP_TOOL_REQUIRED', message: 'server/tool or runtimeToolName is required', requestId },
      });
    }
    // TC-GW-P1-02：同 egress，tenantId 以认证上下文为准；PEP 现有调用只带 sessionId，不受影响。
    //
    // P1-7（契约 §4/§6）：MCP 工具门是运行侧操作，RIT 优先；admin JWT 默认被拒
    // （`RUNTIME_IDENTITY_LEGACY_JWT=deny`，human JWT 只用于控制台）。无 RIT 时按
    // `RUNTIME_IDENTITY_MODE` 处理（shadow 兼容 P0，enforce 一律 401 RUNTIME_IDENTITY_REQUIRED）。
    const claimedTenantId = typeof b.tenantId === 'string' && b.tenantId.trim() ? b.tenantId.trim() : null;
    const claimedSessionId = typeof b.sessionId === 'string' && b.sessionId.trim() ? b.sessionId.trim() : null;
    const runtimeAuthorization = await authorizeRuntimeOperation(req as any, {
      db: pool,
      audience: RUNTIME_IDENTITY_GATEWAY_AUDIENCE,
      action: 'gateway.mcp',
      resource: `mcp:${String(b.server ?? b.runtimeToolName)}:${String(b.tool ?? 'unknown')}`,
      requiredAnyScope: RUNTIME_IDENTITY_TOOL_INVOKE_SCOPES,
      expectedTenantId: claimedTenantId,
      sessionId: claimedSessionId,
      // 既有语义：网关的 sessionId 只是声明值（sessionVerified=false），不强制 SessionManifest。
      sessionBinding: 'optional',
      requestId,
    });
    attachRuntimeIdentityToRequest(req as any, runtimeAuthorization);
    if (!runtimeAuthorization.allowed) {
      const failure = runtimeAuthorization.error!;
      return reply.code(failure.status).send({
        error: {
          code: failure.code,
          message: failure.message,
          requestId,
          ...(failure.details ? { details: failure.details } : {}),
        },
      });
    }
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
    if (runtimeAuthorization.identity) {
      // P1-7：RIT 路径运行侧审计（六字段）。写入失败 → 不返回 allow（契约 RI-12 fail-closed）。
      try {
        await recordRuntimeAuditEvent(pool, {
          runtimeActor: runtimeAuthorization.runtimeActor!,
          action: 'gateway.mcp',
          resource: `mcp:${decision.server ?? 'unknown'}:${decision.tool ?? 'unknown'}`,
          outcome: decision.allowed ? 'PERMIT' : 'DENY',
          reasonCode: decision.reason,
          requestId,
          details: {
            claimedSessionId: scope.claimedSessionId ?? null,
            claimedTenantId: scope.claimedTenantId ?? null,
            tenantId: scope.tenantId ?? null,
            tenantSource: scope.tenantSource ?? null,
            matchedRule: decision.matchedRule ?? null,
          },
        });
      } catch {
        return reply.code(503).send({
          error: { code: 'RUNTIME_AUDIT_UNAVAILABLE', message: 'runtime audit persistence failed; request denied', requestId },
        });
      }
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
