/**
 * 策略模块（M3-2）：RBAC + ABAC 授权检查（轻量实现，起步版）
 * 后续强合规升级 OPA/OpenFGA；当前用 SQL 直查 policy + role_assignment。
 * 语义（蓝图 §9.2）：subject=角色，resource=资产 id 或前缀（* 通配），
 *   action=read|write|execute|*，data_scope=ABAC 数据范围（空/* = 不限）。
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { ACTION_ALIAS_VERSION, resolveAction } from './action-registry.js';
import { buildAuthorizationRequest, parseAuthorizationEnvironment, parseResourceSelector } from './authorization-request.js';
import { canonicalRequestHash } from './canonical-request.js';
import { boundaryErrorCode } from './error-codes.js';
import { buildPrincipal, evaluateDecision } from './pdp.js';
import { ROUTE_SECURITY, authorizeRouteOrDeny, denyRoute } from './route-security.js';

/**
 * TC-D3-SEC-05 方案 C 授予侧校验（Manager 2026-11-13 17:37 裁定、18:54 指派；SEC-03 对账 §11 第 2 条）。
 * 授予租户级网关管理角色（正式名 tenant-gateway-admin，旧名 alias tenant-admin）时，被授予用户必须恰好属于一个租户：
 *   - 成员资格口径同 index.ts 认证钩子：user_tenants JOIN tenants，只计 status='active' 的租户，按 tenant_id 去重；
 *   - 0 个、多个、userId 缺失或查询失败（无法判定）一律 fail-closed，403 TENANT_ADMIN_SINGLE_TENANT_REQUIRED
 *     （与 gateway.ts 使用侧同一错误码），不写 role_assignment；
 *   - 拒绝写 authz_log（action 为注册表 canonical sec.role.grant，data_scope 为 {requestId, reason, dataScope} JSON，
 *     写法同 gateway.ts auditDecision）；审计写失败不吞掉原始拒绝。
 * 权限点 gateway.rules.write（canonical sec.gatewayrules.manage）目前没有授予入口：认证钩子不填 auth.permissions，
 * role_assignment 只产生 auth.roles，所以本处只校验角色授予。成员资格在授予后变化：auth.ts PUT 成员加入侧拦截（TC-SEC-06），gateway.ts 使用侧兜底。
 * AUTH_DISABLED 口径（Manager 2026-11-13 19:26；SEC-05 §14）：
 *   - 本段单租户校验不读取 AUTH_DISABLED，授予路径没有按该开关绕过检查的分支，因此 AUTH_DISABLED=true 时同样生效（本文件已实现）。
 *   - 调用者身份检查跟随 auth.ts:102 requireTenantAdmin：AUTH_DISABLED 下跳过。该模式没有真实身份，生产环境禁止启用。
 *   - 禁止自授（包括 AUTH_DISABLED 注入的 dev 身份，见 index.ts:72）、目标用户有效性、审计与事务在 AUTH_DISABLED 下仍然生效。这三项已由 TC-SEC-06 落地（见下方注释与 POST /roles/assign）。
 */
export const SINGLE_TENANT_GRANT_ROLES = ['tenant-gateway-admin', 'tenant-admin'];
export const SINGLE_TENANT_GRANT_CODE = 'TENANT_ADMIN_SINGLE_TENANT_REQUIRED';
/**
 * EAAGP-003 S1：`role_assignment` 租户化后的 quarantine 桶。
 * 回填/授予找不到 active `user_tenants` 成员资格时写入（global admin 等全局角色走同一清单，待 Human 复核）；
 * 租户化读取按 fail-closed 忽略该桶，只有运维证据查询会列出它。
 */
export const GLOBAL_TENANT_ID = 'global';
const ROLE_GRANT_AUDIT_ACTION = 'sec.role.grant';

export const isSingleTenantGrantRole = (role: unknown): boolean =>
  typeof role === 'string' && SINGLE_TENANT_GRANT_ROLES.includes(role.trim().toLowerCase());

/**
 * TC-SEC-06（P0，Manager 2026-11-13 19:18 / 19:23 / 19:26）：POST /roles/assign 校验调用者。
 *   - 一期只允许平台管理员授予角色（角色 admin）。tenant-admin 是 tenant-gateway-admin 的旧名，不具备授予权；
 *     租户级授予人与可授予角色白名单（operator / sec-responder / automation-operator）是二期草案。
 *   - 任何角色都不能自授（平台管理员与 AUTH_DISABLED 下的 dev 也不例外）：403 ROLE_SELF_GRANT_FORBIDDEN；
 *     主体比较只对 userId 去空白、转小写（同一自然人多账号无法识别，已知限制，二期与身份源打通）。
 *   - 判定顺序：调用者身份（AUTH_DISABLED 下跳过，跟随 auth.ts:102 requireTenantAdmin）→ 参数（缺 userId / role
 *     一律 400 ROLE_GRANT_INVALID，方案 C 角色也一样；返回码变更，原缺 userId 为 403 TENANT_ADMIN_SINGLE_TENANT_REQUIRED）
 *     → 自授 → 锁内目标用户（不存在或非 active 也是 400 ROLE_GRANT_INVALID）。
 *   - 读取目标用户 / 成员资格失败：fail-closed 403 AUTHZ_DENIED，服务端 error 日志写明原因并带 requestId，
 *     审计可写时同样写拒绝审计。停用用户等收缩路径一期不加 advisory lock（已知项）。
 *   - 拒绝：401/403/400 均写 authz_log（action sec.role.grant，allowed=false；写失败不吞掉拒绝）。
 *   - 允许：授予与 allow 审计在同一事务内（R3）；审计写失败整体回滚，503 AUTHZ_AUDIT_UNAVAILABLE（fail-closed）。
 *     INSERT 使用去掉首尾空白后的角色名，不转小写（下游角色匹配区分大小写）。
 *   - 授予与成员加入（auth.ts PUT /auth/users/:userId/tenants/:tenantId）对同一 userId 取 pg_advisory_xact_lock。
 *   - AUTH_DISABLED 口径见上方第 20–23 行（19:26）：身份检查跳过；单租户、禁止自授、目标有效性、审计与事务仍生效。
 */
export const PLATFORM_ADMIN_ROLES = ['admin'];
/** advisory lock 命名空间（两参数形式第一键），与 auth.ts 成员加入共用。 */
export const ROLE_TENANT_LOCK_NAMESPACE = 61306;

const normalizeId = (value: unknown) => (typeof value === 'string' ? value.trim().toLowerCase() : '');

export async function lockRoleTenantSubject(db: { query: Pool['query'] }, userId: string): Promise<void> {
  await db.query('SELECT pg_advisory_xact_lock($1, hashtext($2))', [ROLE_TENANT_LOCK_NAMESPACE, userId]);
}

export async function activeTenantsOf(db: { query: Pool['query'] }, userId: string): Promise<string[]> {
  // EAAGP-003 S1：按 is_default DESC 排序，使返回顺序同时可作为「授予/回填优先写默认租户」的确定性依据。
  const { rows } = await db.query(`SELECT ut.tenant_id FROM user_tenants ut
    JOIN tenants t ON t.id=ut.tenant_id WHERE ut.user_id=$1 AND t.status='active'
    ORDER BY ut.is_default DESC, ut.tenant_id`, [userId]);
  return [...new Set(rows.map((row: any) => row?.tenant_id).filter((id: unknown): id is string => typeof id === 'string' && Boolean(id)))];
}

type GrantAudit = { actor: string; userId: unknown; role: string; requestId: string };

const AUTHZ_LOG_INSERT = 'INSERT INTO authz_log (user_id, resource, action, data_scope, allowed) VALUES ($1,$2,$3,$4,$5)';

function grantAuditRow(audit: GrantAudit, reason: string, allowed: boolean, extra: Record<string, unknown>) {
  return [
    audit.actor,
    `role_assignment:${typeof audit.userId === 'string' && audit.userId ? audit.userId : 'unknown'}`,
    ROLE_GRANT_AUDIT_ACTION,
    JSON.stringify({ requestId: audit.requestId, reason, dataScope: { targetUserId: typeof audit.userId === 'string' ? audit.userId : null, role: audit.role, ...extra } }),
    allowed,
  ];
}

async function denyGrant(pool: Pool, reply: any, audit: GrantAudit, status: number, code: string, message: string, extra: Record<string, unknown> = {}) {
  await pool.query(AUTHZ_LOG_INSERT, grantAuditRow(audit, code, false, extra)).catch(() => {});
  return reply.code(status).send({ error: { code, message, requestId: audit.requestId } });
}

const POLICY_WRITE_AUDIT_ACTION = 'sec.policy.write';

type PolicyWriteAudit = { actor: string; requestId: string; subject: unknown; resource: unknown; action: unknown; effect: unknown };

function policyWriteAuditRow(audit: PolicyWriteAudit, reason: string, allowed: boolean, extra: Record<string, unknown> = {}) {
  const policyId = extra.policyId;
  return [
    audit.actor,
    typeof policyId === 'number' || (typeof policyId === 'string' && policyId) ? `policy:${policyId}` : 'policy',
    POLICY_WRITE_AUDIT_ACTION,
    JSON.stringify({
      requestId: audit.requestId,
      reason,
      dataScope: {
        subject: typeof audit.subject === 'string' ? audit.subject : null,
        resource: typeof audit.resource === 'string' ? audit.resource : null,
        action: typeof audit.action === 'string' ? audit.action : null,
        effect: typeof audit.effect === 'string' ? audit.effect : null,
        ...extra,
      },
    }),
    allowed,
  ];
}

async function denyPolicyWrite(pool: Pool, reply: any, audit: PolicyWriteAudit, status: number, code: string, message: string, extra: Record<string, unknown> = {}) {
  await pool.query(AUTHZ_LOG_INSERT, policyWriteAuditRow(audit, code, false, extra)).catch(() => {});
  return reply.code(status).send({ error: { code, message, requestId: audit.requestId } });
}

/**
 * SEC PDP 路由（EAAGP-003 SEC-ADR-01／03；Dev 评审 P1-16／§7）：
 *   - GET  `/authz/check?action=&resource=&scope=&tenantId=&environment=&list=`
 *   - POST `/authz/check` `{ action, selector|resource, scope?, tenant?, tenantId?, environment?, context?, list?, requestId? }`
 * 身份一律取 `req.auth`（index.ts onRequest 已认证），query/body 中的 user／principal／actor
 * 一律 400 PRINCIPAL_OVERRIDE_FORBIDDEN，不参与授权；旧的 `allowed`/`user`/`roles` 字段保留为响应投影。
 * 一次求值同时写 authz_log 与 authorization_decisions（PERMIT／DENY 都写）；无法落库即 503 fail-closed。
 *
 * EAAGP-003 S0 D-01（li 2026-11-17）：请求按 `$defs.authorizationRequest` 投影为
 *   `{ schemaVersion, action, selector, environment, scope, context, tenant }`，身份与 tenant 由 Principal 派生；
 *   响应新增 `authorizationRequest`，旧 `resource`／`tenantId` 输入继续接受（边界归一，不破坏调用方）。
 * EAAGP-003 S0 D-05：Action 必须已注册。**S2 起默认强制**：未注册 403 `ACTION_NOT_REGISTERED`、
 *   歧义别名 403 `ACTION_ALIAS_AMBIGUOUS`；需要灰度回退时显式设置
 *   `AUTHZ_ACTION_REGISTRY_ENFORCE=false` 或 `AUTHZ_ACTION_REGISTRY_SHADOW=true`（只把解析结果写进
 *   响应与审计 `actionRegistry`，求值口径不变）。
 * EAAGP-003 S0 D-07：解析出唯一 canonical（含别名归一）后，审计与 `authorization_decisions.action`
 *   只写 canonical；无法解析的 Action 才原样记录（并标 `actionRegistry.state=UNREGISTERED`）。
 */
const AUTHZ_CANONICAL_ROUTE = '/authz/check';
/** D-05：Action 注册强制的开关（S2 起默认 enforce；显式 shadow 用于灰度回退）。 */
export const AUTHZ_ACTION_REGISTRY_ENFORCE_ENV = 'AUTHZ_ACTION_REGISTRY_ENFORCE';
export const AUTHZ_ACTION_REGISTRY_SHADOW_ENV = 'AUTHZ_ACTION_REGISTRY_SHADOW';
export type AuthzActionRegistryMode = 'shadow' | 'enforce';
/**
 * D-05 模式解析（S2 起默认 enforce）：
 *   - `AUTHZ_ACTION_REGISTRY_SHADOW=true` 或 `AUTHZ_ACTION_REGISTRY_ENFORCE=false` → shadow；
 *   - 其他（含未设置、true、非法值）→ enforce。非法值不能静默放宽为 shadow（fail-closed）。
 */
export function authzActionRegistryMode(): AuthzActionRegistryMode {
  if (String(process.env[AUTHZ_ACTION_REGISTRY_SHADOW_ENV] ?? '').trim().toLowerCase() === 'true') return 'shadow';
  if (String(process.env[AUTHZ_ACTION_REGISTRY_ENFORCE_ENV] ?? '').trim().toLowerCase() === 'false') return 'shadow';
  return 'enforce';
}
export const authzActionRegistryEnforced = (): boolean => authzActionRegistryMode() === 'enforce';
const AUTHORIZATION_DECISION_INSERT = `INSERT INTO authorization_decisions
  (id, subject, resource, action, environment, policy_version, decision, reason, decided_at,
   tenant_id, subject_kind, request_id, policy_digest, request_hash, resource_digest, filter_scope, obligations)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now(),$9,$10,$11,$12,$13,$14,$15,$16)`;

type AuthzEvaluationAudit = {
  requestId: string;
  decisionId?: string;
  reasonCode?: string;
  policyVersion?: string;
  policyDigest?: string;
  requestHash?: string;
  resourceDigest?: string;
  selectedTenantId?: string | null;
  filterScope?: unknown;
  /** D-05 shadow／enforce 的解析结果（canonical／alias／ambiguous／unregistered）。 */
  actionRegistry?: unknown;
  canonicalAction?: string | null;
};

async function denyAuthzCheck(pool: Pool, reply: any, audit: AuthzEvaluationAudit, status: number, code: string, message: string, extra: Record<string, unknown> = {}) {
  await pool.query(AUTHZ_LOG_INSERT, [
    String(extra.subjectId ?? 'anonymous'),
    String(extra.resource ?? ''),
    String(extra.action ?? ''),
    JSON.stringify({ ...audit, ...extra }),
    false,
  ]).catch(() => {});
  // D-04：对外错误码在 HTTP 边界统一投影（默认 legacy；target 模式追加 legacyCode）。
  const boundary = boundaryErrorCode(code);
  const { subjectId, resource, action, ...rest } = extra;
  return reply.code(status).send({
    error: {
      code: boundary.code,
      message,
      requestId: audit.requestId,
      ...(boundary.legacyCode !== undefined ? { legacyCode: boundary.legacyCode } : {}),
      ...(boundary.targetCode !== undefined ? { targetCode: boundary.targetCode } : {}),
      ...rest,
    },
  });
}

function authzInput(req: any): {
  action: string;
  resource: string;
  scope: string | null;
  requestedTenantId: string | null;
  environment: unknown;
  context: unknown;
  list: boolean;
  overrideFields: string[];
  requestId: string;
} {
  const isGet = req.method === 'GET';
  const query = (req.query ?? {}) as any;
  const body = (req.body ?? {}) as any;
  const overrideFields = isGet
    ? (query.user !== undefined && query.user !== null && String(query.user).trim() !== '' ? ['user'] : [])
    : ['principal', 'actor', 'user', 'subject'].filter((key) => body[key] !== undefined && body[key] !== null);
  const rawAction = isGet ? query.action : body.action;
  const action = typeof rawAction === 'string' ? rawAction.trim() : '';
  // D-01：selector 是新契约名，resource 是一期兼容名；两者都归一到 selector 的字符串投影。
  const rawResource = isGet ? (query.selector ?? query.resource) : (body.selector ?? body.resource);
  let resource = '';
  if (typeof rawResource === 'string') {
    resource = rawResource.trim();
  } else if (rawResource && typeof rawResource === 'object') {
    const type = typeof (rawResource as any).resourceType === 'string' ? (rawResource as any).resourceType.trim()
      : typeof (rawResource as any).type === 'string' ? (rawResource as any).type.trim() : '';
    const id = typeof (rawResource as any).resourceId === 'string' ? (rawResource as any).resourceId.trim()
      : typeof (rawResource as any).id === 'string' ? (rawResource as any).id.trim() : '';
    if (type || id) resource = `${type || 'resource'}:${id || '*'}`;
  }
  const rawScope = isGet ? query.scope : body.scope;
  const scope = typeof rawScope === 'string' && rawScope.trim() ? rawScope.trim() : null;
  // D-01：tenant 是选择器（tenantId 为兼容名）；只作选择，最终 tenant 由 Principal 派生。
  const rawTenant = isGet ? (query.tenant ?? query.tenantId) : (body.tenant ?? body.tenantId);
  const requestedTenantId = typeof rawTenant === 'string' && rawTenant.trim() ? rawTenant.trim() : null;
  return {
    action,
    resource,
    scope,
    requestedTenantId,
    environment: isGet ? query.environment : body.environment,
    context: isGet ? null : (body.context ?? null),
    list: isGet ? String(query.list ?? '') === 'true' : body.list === true,
    overrideFields,
    requestId: String((req as any).id ?? 'authz'),
  };
}


export function registerPolicy(app: FastifyInstance, pool: Pool) {
  // 添加权限策略（subject=角色）
  // TC-SEC-07（P0，Manager 2026-11-13 19:18）：POST /policy 一期只允许平台 admin 写入；允许和拒绝都写
  // authz_log（action=sec.policy.write）；允许审计与 INSERT 同一事务，审计写失败整体回滚，503 AUTHZ_AUDIT_UNAVAILABLE。
  // AUTH_DISABLED 下调用者身份检查跳过（跟随 auth.ts requireTenantAdmin / TC-SEC-06）；审计与 fail-closed 仍然生效。
  // 策略行不以某个 userId 为对象，不使用授予路径的 pg_advisory_xact_lock。
  app.post('/policy', async (req, reply) => {
    const b = req.body as any;
    const auth = (req as any).auth ?? {};
    // TC-SEC-08：effect 只允许 allow / deny（trim 后，区分大小写）；缺省 / null / 空白仍默认 'allow'（TC-SEC-07 口径），其他值 400 POLICY_WRITE_INVALID。
    const rawEffect = b?.effect;
    const effectBlank = rawEffect === undefined || rawEffect === null || (typeof rawEffect === 'string' && !rawEffect.trim());
    const effect = effectBlank ? 'allow' : typeof rawEffect === 'string' ? rawEffect.trim() : rawEffect;
    const audit: PolicyWriteAudit = {
      actor: String(auth.userId ?? auth.serviceId ?? auth.nodeId ?? 'anonymous'),
      requestId: String((req as any).id ?? 'policy'),
      subject: b?.subject, resource: b?.resource, action: b?.action, effect,
    };
    const authDisabled = process.env.AUTH_DISABLED === 'true';
    if (!authDisabled) {
      if (auth.nodeId || auth.serviceId || auth.nodeEnrollment) {
        return denyPolicyWrite(pool, reply, audit, 403, 'POLICY_WRITE_HUMAN_ONLY', 'node or service principals cannot write policy');
      }
      if (!auth.userId) {
        return denyPolicyWrite(pool, reply, audit, 401, 'HUMAN_IDENTITY_REQUIRED', 'policy write requires an authenticated user');
      }
      const callerRoles: string[] = Array.isArray(auth.roles) ? auth.roles : [];
      if (!callerRoles.some((r) => PLATFORM_ADMIN_ROLES.includes(String(r).trim().toLowerCase()))) {
        return denyPolicyWrite(pool, reply, audit, 403, 'AUTHZ_DENIED', 'sec.policy.write requires a platform admin (phase 1)');
      }
    }
    const subject = typeof b?.subject === 'string' ? b.subject.trim() : '';
    const resource = typeof b?.resource === 'string' ? b.resource.trim() : '';
    const action = typeof b?.action === 'string' ? b.action.trim() : '';
    if (!subject || !resource || !action || (effect !== 'allow' && effect !== 'deny')) {
      return denyPolicyWrite(pool, reply, audit, 400, 'POLICY_WRITE_INVALID', 'subject, resource and action are required; effect must be allow or deny');
    }
    let client: any;
    try {
      client = await pool.connect();
    } catch {
      // TC-SEC-08：拿不到事务连接即无法保证审计落库，按审计不可用 fail-closed：503 AUTHZ_AUDIT_UNAVAILABLE，不写策略。
      return reply.code(503).send({ error: { code: 'AUTHZ_AUDIT_UNAVAILABLE', message: 'audit persistence unavailable; policy not written', requestId: audit.requestId } });
    }
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `INSERT INTO policy (subject, resource, action, data_scope, effect)
         VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [subject, resource, action, b.dataScope ?? null, effect],
      );
      try {
        await client.query(AUTHZ_LOG_INSERT, policyWriteAuditRow(audit, 'PLATFORM_ADMIN', true, { policyId: rows[0]?.id }));
      } catch {
        await client.query('ROLLBACK').catch(() => {});
        return reply.code(503).send({ error: { code: 'AUTHZ_AUDIT_UNAVAILABLE', message: 'audit persistence failed; policy write rolled back', requestId: audit.requestId } });
      }
      await client.query('COMMIT');
      return rows[0];
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  });

  // 用户 → 角色 分配
  app.post('/roles/assign', async (req, reply) => {
    const b = req.body as any;
    const auth = (req as any).auth ?? {};
    const role = typeof b?.role === 'string' ? b.role.trim() : '';
    const targetUserId: unknown = b?.userId;
    const audit: GrantAudit = {
      actor: String(auth.userId ?? auth.serviceId ?? auth.nodeId ?? 'anonymous'),
      userId: targetUserId, role, requestId: String((req as any).id ?? 'policy'),
    };
    // TC-SEC-06 调用者校验：人员身份 → 平台管理员。AUTH_DISABLED 下跳过（跟随 auth.ts:102 requireTenantAdmin）。
    const authDisabled = process.env.AUTH_DISABLED === 'true';
    if (!authDisabled) {
      if (auth.nodeId || auth.serviceId || auth.nodeEnrollment) {
        return denyGrant(pool, reply, audit, 403, 'ROLE_GRANT_HUMAN_ONLY', 'node or service principals cannot grant roles');
      }
      if (!auth.userId) {
        return denyGrant(pool, reply, audit, 401, 'HUMAN_IDENTITY_REQUIRED', 'role grant requires an authenticated user');
      }
      const callerRoles: string[] = Array.isArray(auth.roles) ? auth.roles : [];
      if (!callerRoles.some((r) => PLATFORM_ADMIN_ROLES.includes(String(r).trim().toLowerCase()))) {
        return denyGrant(pool, reply, audit, 403, 'AUTHZ_DENIED', 'sec.role.grant requires a platform admin (phase 1)');
      }
    }
    // 参数校验在调用者校验之后（Manager 19:23）：缺 userId / role 一律 400，方案 C 角色也一样。
    if (typeof targetUserId !== 'string' || !targetUserId.trim() || !role) {
      return denyGrant(pool, reply, audit, 400, 'ROLE_GRANT_INVALID', 'userId and role are required');
    }
    if (normalizeId(targetUserId) === normalizeId(auth.userId)) {
      return denyGrant(pool, reply, audit, 403, 'ROLE_SELF_GRANT_FORBIDDEN', 'principals cannot grant roles to themselves');
    }
    const lookupFailure = (stage: string, error: unknown) => {
      req.log.error({ requestId: audit.requestId, reason: 'ROLE_GRANT_LOOKUP_FAILED', stage, targetUserId, role, err: error instanceof Error ? error.message : String(error) },
        'sec.role.grant denied (fail-closed): target user / tenant membership lookup failed');
      return denyGrant(pool, reply, audit, 403, 'AUTHZ_DENIED', 'target user / tenant membership lookup failed; grant denied (fail-closed)', { lookupFailed: stage, memberTenantCount: null });
    };
    let client: any;
    try {
      client = await pool.connect();
    } catch (error) {
      return lookupFailure('connect', error);
    }
    try {
      await client.query('BEGIN');
      let userStatus: unknown;
      let memberTenants: string[];
      try {
        await lockRoleTenantSubject(client, targetUserId);
        userStatus = (await client.query('SELECT status FROM users WHERE id=$1', [targetUserId])).rows[0]?.status;
        memberTenants = await activeTenantsOf(client, targetUserId);
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        return lookupFailure('lookup', error);
      }
      if (userStatus !== 'active') {
        await client.query('ROLLBACK').catch(() => {});
        return denyGrant(pool, reply, audit, 400, 'ROLE_GRANT_INVALID', userStatus === undefined ? 'target user does not exist' : 'target user is not active', { userStatus: userStatus ?? null });
      }
      if (isSingleTenantGrantRole(role) && memberTenants.length !== 1) {
        await client.query('ROLLBACK').catch(() => {});
        return denyGrant(pool, reply, audit, 403, SINGLE_TENANT_GRANT_CODE, `role ${role} requires the target user to belong to exactly one tenant (found ${memberTenants.length}); phase-1 rule (SEC-05 option C)`, { memberTenantCount: memberTenants.length });
      }
      // EAAGP-003 S1：role_assignment 租户化（expand，旧主键 (user_id, role) 保留）。
      //   - 目标用户有 active 成员资格：写默认租户（activeTenantsOf 已按 is_default DESC 排序，取首个）；
      //     租户级管理角色由上方单租户校验保证 memberTenants 恰好 1 个。
      //   - 无 active 成员资格：写 global quarantine，读取侧 fail-closed 忽略，等待 Human 清单复核。
      //   - 多租户展开为多行需要新唯一键 (tenant_id, user_id, role)，留到 swap 二期（本卡不做主键切换）。
      const grantTenantId = memberTenants[0] ?? GLOBAL_TENANT_ID;
      const { rows } = await client.query(
        'INSERT INTO role_assignment (user_id, role, tenant_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING *',
        [targetUserId, role, grantTenantId],
      );
      try {
        await client.query(AUTHZ_LOG_INSERT, grantAuditRow(audit, 'PLATFORM_ADMIN', true, {
          memberTenantCount: memberTenants.length,
          alreadyAssigned: !rows[0],
          tenantId: grantTenantId,
          tenantSource: memberTenants.length === 0 ? 'global-quarantine' : memberTenants.length === 1 ? 'single-membership' : 'default-membership',
        }));
      } catch {
        await client.query('ROLLBACK').catch(() => {});
        return reply.code(503).send({ error: { code: 'AUTHZ_AUDIT_UNAVAILABLE', message: 'audit persistence failed; grant rolled back', requestId: audit.requestId } });
      }
      await client.query('COMMIT');
      return rows[0] ?? { note: 'already-assigned' };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  });

  // 查询用户角色
  // EAAGP-003 S0 高危补丁：本人或平台管理员（fail-closed）。非管理员无法枚举他人角色；
  // 授权通过后才查询目标用户，未授权主体拿不到「用户是否存在」的差异（403 先于 404）。
  // EAAGP-003 S1（role_assignment 租户化）：读取必须绑定一个租户——
  //   选择顺序 ?tenantId= > 身份 defaultTenantId > 唯一 active 成员租户；无法确定 → 403 TENANT_MEMBERSHIP_REQUIRED（fail-closed）。
  //   非平台管理员只能选择自己 active 成员资格内的租户；global quarantine 桶不是可授权租户，拒绝读取。
  //   响应仍是一期兼容的 role 数组（只含该租户的行）。
  app.get('/roles/:user', async (req, reply) => {
    const { user } = req.params as { user: string };
    const resource = `role_assignment:${user}`;
    if (!(await authorizeRouteOrDeny(pool, ROUTE_SECURITY.rolesRead, req, reply, { targetUserId: user, resource }))) return;
    const auth = (req as any).auth ?? {};
    const rawTenant = (req.query as any)?.tenantId;
    if (rawTenant !== undefined && rawTenant !== null && (typeof rawTenant !== 'string' || !rawTenant.trim())) {
      return denyRoute(pool, ROUTE_SECURITY.rolesRead, req, reply,
        { status: 400, code: 'TENANT_ID_INVALID', message: 'tenantId must be a non-empty string' },
        { targetUserId: user, resource, dataScope: { targetUserId: user, tenantId: null } });
    }
    const requestedTenantId = typeof rawTenant === 'string' ? rawTenant.trim() : null;
    const tenantIds: string[] = Array.isArray(auth.tenantIds)
      ? auth.tenantIds.filter((id: unknown): id is string => typeof id === 'string' && Boolean(id.trim()))
      : [];
    const callerRoles: string[] = Array.isArray(auth.roles) ? auth.roles : [];
    const platformAdmin = callerRoles.some((role) => PLATFORM_ADMIN_ROLES.includes(String(role).trim().toLowerCase()));
    if (requestedTenantId === GLOBAL_TENANT_ID) {
      return denyRoute(pool, ROUTE_SECURITY.rolesRead, req, reply,
        { status: 403, code: 'TENANT_MEMBERSHIP_REQUIRED', message: 'the quarantine tenant bucket is not readable through the roles API' },
        { targetUserId: user, resource, dataScope: { targetUserId: user, tenantId: requestedTenantId } });
    }
    if (requestedTenantId && !platformAdmin && !tenantIds.includes(requestedTenantId)) {
      return denyRoute(pool, ROUTE_SECURITY.rolesRead, req, reply,
        { status: 403, code: 'TENANT_MEMBERSHIP_REQUIRED', message: 'the caller is not an active member of the requested tenant' },
        { targetUserId: user, resource, dataScope: { targetUserId: user, tenantId: requestedTenantId } });
    }
    const defaultTenantId = typeof auth.defaultTenantId === 'string' && auth.defaultTenantId.trim() ? auth.defaultTenantId.trim() : null;
    const selectedTenantId = requestedTenantId
      ?? (defaultTenantId && tenantIds.includes(defaultTenantId) ? defaultTenantId : null)
      ?? (tenantIds.length === 1 ? tenantIds[0] : null);
    if (!selectedTenantId) {
      return denyRoute(pool, ROUTE_SECURITY.rolesRead, req, reply,
        { status: 403, code: 'TENANT_MEMBERSHIP_REQUIRED', message: 'no active tenant is selected for the roles read; pass tenantId or configure a default tenant' },
        { targetUserId: user, resource, dataScope: { targetUserId: user, tenantId: null } });
    }
    const target = await pool.query('SELECT status FROM users WHERE id=$1', [user]);
    if (target.rows[0]?.status !== 'active') {
      return denyRoute(pool, ROUTE_SECURITY.rolesRead, req, reply,
        { status: 404, code: 'RESOURCE_NOT_FOUND', message: 'user not found' },
        { targetUserId: user, resource });
    }
    const { rows } = await pool.query('SELECT role FROM role_assignment WHERE user_id=$1 AND tenant_id=$2', [user, selectedTenantId]);
    return rows.map((r: any) => r.role);
  });

  // 授权检查（PDP）。身份只取 req.auth；返回 Principal + Decision（PERMIT／DENY）+ filterScope。
  const authzCheck = async (req: any, reply: any) => {
    const input = authzInput(req);
    const principal = buildPrincipal(req.auth, { requestedTenantId: input.requestedTenantId });
    if (!principal) {
      return reply.code(401).send({ error: { code: 'AUTHENTICATION_REQUIRED', message: 'an authenticated principal is required', requestId: input.requestId } });
    }
    const audit: AuthzEvaluationAudit = {
      requestId: input.requestId,
      selectedTenantId: principal.selectedTenantId,
    };
    const denyContext = { subjectId: principal.subjectId, resource: input.resource, action: input.action };

    if (input.overrideFields.length > 0) {
      return denyAuthzCheck(pool, reply, { ...audit, reasonCode: 'PRINCIPAL_OVERRIDE_FORBIDDEN' }, 400, 'PRINCIPAL_OVERRIDE_FORBIDDEN',
        'identity is derived from the authenticated context; caller-supplied identity fields are rejected', { ...denyContext, ignoredFields: input.overrideFields });
    }
    if (!input.action || !input.resource) {
      return denyAuthzCheck(pool, reply, { ...audit, reasonCode: 'AUTHORIZATION_INPUT_INVALID' }, 400, 'AUTHORIZATION_INPUT_INVALID',
        'action and resource are required', denyContext);
    }
    if (input.requestedTenantId && !principal.tenantIds.includes(input.requestedTenantId)) {
      return denyAuthzCheck(pool, reply, { ...audit, reasonCode: 'TENANT_ACCESS_DENIED' }, 403, 'TENANT_ACCESS_DENIED',
        'the selected tenant is not an authoritative membership of the principal', denyContext);
    }

    // ---------------- D-01：authorizationRequest 投影 ----------------
    const selector = parseResourceSelector(input.resource);
    const environment = parseAuthorizationEnvironment(input.environment);
    if (!selector || !environment) {
      return denyAuthzCheck(pool, reply, { ...audit, reasonCode: 'AUTHORIZATION_INPUT_INVALID' }, 400, 'AUTHORIZATION_INPUT_INVALID',
        selector ? 'environment must be dev, test or prod' : 'resource selector is invalid', denyContext);
    }

    // ---------------- D-05／D-07：Action 注册校验与 canonical 化 ----------------
    const resolution = resolveAction(input.action);
    const actionRegistry = Object.freeze({
      state: resolution.kind,
      aliasVersion: ACTION_ALIAS_VERSION,
      canonical: resolution.kind === 'canonical' || resolution.kind === 'alias' ? resolution.action : null,
      ...(resolution.kind === 'alias' ? { alias: resolution.alias } : {}),
      ...(resolution.kind === 'ambiguous' ? { candidates: resolution.candidates } : {}),
    });
    const enforced = authzActionRegistryEnforced();
    if (resolution.kind === 'unregistered' || resolution.kind === 'ambiguous') {
      const code = resolution.kind === 'ambiguous' ? 'ACTION_ALIAS_AMBIGUOUS' : 'ACTION_NOT_REGISTERED';
      const message = resolution.kind === 'ambiguous'
        ? `action alias is ambiguous; use a canonical action (candidates: ${resolution.candidates.join(', ')})`
        : 'action is not registered in the canonical action registry';
      // shadow（默认）：只记录差异，不改变一期求值口径；enforce（S2 起）：直接 403。
      if (enforced) {
        return denyAuthzCheck(pool, reply, { ...audit, reasonCode: code, actionRegistry, canonicalAction: null }, 403, code, message,
          { ...denyContext, actionRegistry, ...(resolution.kind === 'ambiguous' ? { candidates: resolution.candidates } : {}) });
      }
      audit.actionRegistry = actionRegistry;
      audit.canonicalAction = null;
    } else {
      audit.actionRegistry = actionRegistry;
      audit.canonicalAction = resolution.action;
    }
    /** 求值／审计用的 Action：可解析时只写 canonical（D-07），否则保持调用方原值供 shadow 记录。 */
    const effectiveAction = audit.canonicalAction ?? input.action;

    const authorizationRequest = (() => {
      if (!audit.canonicalAction) return null;
      try {
        return buildAuthorizationRequest({
          action: audit.canonicalAction,
          selector,
          environment,
          scope: input.scope,
          context: input.context,
          tenant: principal.selectedTenantId,
        });
      } catch {
        return null;
      }
    })();

    const routeTemplate = (req as any).routeOptions?.url ?? AUTHZ_CANONICAL_ROUTE;
    const requestHash = canonicalRequestHash({
      method: req.method,
      routeTemplate,
      pathParameters: (req.params as Record<string, unknown>) ?? {},
      query: req.method === 'GET'
        ? { action: effectiveAction, resource: input.resource, scope: input.scope, tenantId: principal.selectedTenantId, environment }
        : {},
      body: req.method === 'GET'
        ? null
        : { action: effectiveAction, resource: input.resource, scope: input.scope, context: input.context, list: input.list, environment },
    });

    let evaluated;
    try {
      evaluated = await evaluateDecision(pool, principal, {
        action: effectiveAction,
        resource: input.resource,
        scope: input.scope,
        requestHash,
        selectedTenantId: principal.selectedTenantId,
        context: input.context,
        list: input.list,
      });
    } catch (error: any) {
      req.log?.error?.({ err: error?.message ?? String(error), requestId: input.requestId }, 'PDP evaluation failed; authorization unavailable');
      return reply.code(503).send({ error: { code: 'AUTHORIZATION_UNAVAILABLE', message: 'authorization policy storage is unavailable; decision not issued', requestId: input.requestId } });
    }

    const { decision, filterScope } = evaluated;
    const decisionAudit: AuthzEvaluationAudit = {
      requestId: input.requestId,
      decisionId: decision.decisionId,
      reasonCode: decision.reasonCode,
      policyVersion: decision.policyVersion,
      policyDigest: decision.policyDigest,
      requestHash: decision.requestHash,
      resourceDigest: decision.resourceDigest,
      selectedTenantId: principal.selectedTenantId,
      filterScope,
      actionRegistry,
      canonicalAction: audit.canonicalAction ?? null,
    };
    try {
      await pool.query(AUTHZ_LOG_INSERT, [
        principal.subjectId,
        input.resource,
        effectiveAction,
        JSON.stringify(decisionAudit),
        decision.effect === 'PERMIT',
      ]);
      await pool.query(AUTHORIZATION_DECISION_INSERT, [
        decision.decisionId,
        principal.subjectId,
        input.resource,
        effectiveAction,
        JSON.stringify({
          requestId: input.requestId, scope: input.scope, context: input.context, selectedTenantId: principal.selectedTenantId,
          environment, authorizationRequest,
        }),
        decision.policyVersion,
        decision.effect,
        decision.reasonCode,
        principal.selectedTenantId,
        principal.kind,
        input.requestId,
        decision.policyDigest,
        decision.requestHash,
        decision.resourceDigest,
        filterScope ? JSON.stringify(filterScope) : null,
        JSON.stringify(decision.obligations),
      ]);
    } catch (error: any) {
      req.log?.error?.({ err: error?.message ?? String(error), requestId: input.requestId }, 'authorization audit persistence failed; decision withheld');
      return reply.code(503).send({ error: { code: 'AUTHORIZATION_UNAVAILABLE', message: 'authorization audit storage is unavailable; decision not issued', requestId: input.requestId } });
    }

    return {
      // 旧响应投影（兼容既有调用方；allowed 由 Decision.effect 派生，不再来自 query.user）
      allowed: decision.effect === 'PERMIT',
      user: principal.subjectId,
      roles: principal.roles,
      resource: input.resource,
      action: input.action,
      scope: input.scope,
      // 新契约字段
      requestId: input.requestId,
      principal,
      decision,
      decisionId: decision.decisionId,
      effect: decision.effect,
      policyVersion: decision.policyVersion,
      policyDigest: decision.policyDigest,
      filterScope,
      // D-01：请求投影（身份从 Principal 派生）；D-05：Action 注册解析结果（shadow 也返回）。
      authorizationRequest,
      canonicalAction: audit.canonicalAction ?? null,
      actionRegistry,
    };
  };
  app.get('/authz/check', authzCheck);
  app.post('/authz/check', authzCheck);
}
