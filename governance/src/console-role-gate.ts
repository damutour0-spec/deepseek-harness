/**
 * PR-B Phase 1（OQ-02 = A / B-07）：Console 角色收口与服务端强制 API 门禁。
 *
 * Owner OQ-02 = A 决议：
 *   - console 四类治理角色精确白名单：
 *       1) it:          admin, tenant-admin, tenant-gateway-admin
 *       2) asset_admin: asset-admin
 *       3) approver:    mkt-grant-approver, mkt-automation-approver, mkt-listing-reviewer, rbr-release-approver
 *       4) auditor:     auditor
 *   - Phase 1 明确排除：automation-operator、asset-owner、role-maintainer。
 *   - 默认开关 CONSOLE_ROLE_GATE_ENABLED=false（保持存量 CI 回归兼容）；
 *     目标环境/试点启用 CONSOLE_ROLE_GATE_ENABLED=true 为 Phase 1 强制退出门禁。
 *   - 门禁仅作用 human console 治理路由，绝不误伤：
 *     mTLS 服务/节点、RIT 运行身份、自动化/sweep、审批内部、/auth/me、/auth/tenants、
 *     /api/v1/pad/*、/api/v1/embed/*、/embed/*、/api/v1/im/*、公开健康/登录路径。
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { isNodeTaskReportRequest } from './node-tasks/index.js';
import { routeActor, routeRequestId, writeRouteAudit, type RouteSecurityDb } from './route-security.js';

export const CONSOLE_ROLE_GATE_ENV = 'CONSOLE_ROLE_GATE_ENABLED';
export const CONSOLE_ACCESS_DENIED_CODE = 'CONSOLE_ACCESS_DENIED';

export type ConsoleRoleGroup = 'it' | 'asset_admin' | 'approver' | 'auditor';

export const CONSOLE_ROLE_GROUPS: Readonly<Record<ConsoleRoleGroup, readonly string[]>> = Object.freeze({
  it: Object.freeze(['admin', 'tenant-admin', 'tenant-gateway-admin']),
  asset_admin: Object.freeze(['asset-admin']),
  approver: Object.freeze([
    'mkt-grant-approver',
    'mkt-automation-approver',
    'mkt-listing-reviewer',
    'rbr-release-approver',
  ]),
  auditor: Object.freeze(['auditor']),
});

/** Phase 1 显式排除的三个角色（不得获得 console 治理面访问权）。 */
export const CONSOLE_EXCLUDED_PHASE1_ROLES: readonly string[] = Object.freeze([
  'automation-operator',
  'asset-owner',
  'role-maintainer',
]);

export const CONSOLE_ALLOWED_ROLES: readonly string[] = Object.freeze([
  ...CONSOLE_ROLE_GROUPS.it,
  ...CONSOLE_ROLE_GROUPS.asset_admin,
  ...CONSOLE_ROLE_GROUPS.approver,
  ...CONSOLE_ROLE_GROUPS.auditor,
]);

export const PAD_STATION_ROLES: readonly string[] = Object.freeze([
  'pad.station.read',
  'line-supervisor',
  ...CONSOLE_ROLE_GROUPS.it,
]);

export const EMBED_READ_ROLES: readonly string[] = Object.freeze([
  'embed.widget.read',
  'pad.station.read',
  ...CONSOLE_ROLE_GROUPS.it,
  ...CONSOLE_ROLE_GROUPS.approver,
]);

export interface SurfaceAccess {
  console: boolean;
  consoleRoleGroup: ConsoleRoleGroup | null;
  pad: boolean;
  embed: boolean;
}

export function isConsoleRoleGateEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return String(env[CONSOLE_ROLE_GATE_ENV] ?? 'false').trim().toLowerCase() === 'true';
}

function normalizedRoles(roles: readonly unknown[] | undefined): Set<string> {
  const set = new Set<string>();
  for (const role of roles ?? []) {
    if (typeof role === 'string' && role.trim()) {
      set.add(role.trim().toLowerCase());
    }
  }
  return set;
}

export function resolveConsoleRoleGroup(roles: readonly unknown[] | undefined): ConsoleRoleGroup | null {
  const set = normalizedRoles(roles);
  const order: readonly ConsoleRoleGroup[] = ['it', 'asset_admin', 'approver', 'auditor'];
  for (const group of order) {
    if (CONSOLE_ROLE_GROUPS[group].some((allowed) => set.has(allowed))) {
      return group;
    }
  }
  return null;
}

export function evaluateSurfaceAccess(roles: readonly unknown[] | undefined): SurfaceAccess {
  const set = normalizedRoles(roles);
  const consoleRoleGroup = resolveConsoleRoleGroup(roles);
  return {
    console: consoleRoleGroup !== null,
    consoleRoleGroup,
    pad: PAD_STATION_ROLES.some((r) => set.has(r)),
    embed: EMBED_READ_ROLES.some((r) => set.has(r)),
  };
}

/**
 * P1-2 / Obs #6 精确豁免清单：
 *   - 非人类主体（mTLS service/node/enrollment 与 RIT 运行身份）在下方 hook 中无条件放行；
 *   - 人类请求仅豁免认证自助（/auth/me、/auth/tenants）、公开健康/企微回调（/healthz、/auth/wecom/*）、
 *     非 console 业务面（/api/v1/pad/*、/api/v1/embed/*、/embed/*、/api/v1/im/*）及精确内部 sweep 路由；
 *   - 严禁整前缀豁免 /api/v1/automation/ 或 /admin：/api/v1/automation/dispatches 及其写/控制子路由
 *     在 CONSOLE_ROLE_GATE_ENABLED=true 时由本门禁拦截非白名单/被排除人类角色（403 CONSOLE_ACCESS_DENIED）。
 */
export const CONSOLE_ROLE_GATE_EXEMPT_EXACT_PATHS: ReadonlySet<string> = Object.freeze(new Set([
  '/healthz',
  '/auth/me',
  '/auth/tenants',
  '/auth/wecom/login',
  '/auth/wecom/callback',
  '/api/v1/approvals/expiry/sweep',
  '/api/v1/leases/sweep',
  '/api/v1/task-runs/offline-sweep',
  '/api/v1/automation/dispatches/ttl-sweep',
]));

export const CONSOLE_ROLE_GATE_EXEMPT_PREFIXES: readonly string[] = Object.freeze([
  '/api/v1/pad/',
  '/api/v1/embed/',
  '/embed/',
  '/api/v1/im/',
]);

export function isConsoleRoleGateExemptRoute(method: string, urlOrTemplate: string): boolean {
  const path = urlOrTemplate.split('?')[0];
  if (CONSOLE_ROLE_GATE_EXEMPT_EXACT_PATHS.has(path)) return true;
  if (CONSOLE_ROLE_GATE_EXEMPT_PREFIXES.some((prefix) => path.startsWith(prefix))) return true;
  if (isNodeTaskReportRequest(method, urlOrTemplate)) return true;
  return false;
}

export function registerConsoleRoleGate(app: FastifyInstance, pool: RouteSecurityDb): void {
  app.addHook('preHandler', async (req: FastifyRequest, reply: FastifyReply) => {
    if (!isConsoleRoleGateEnabled()) return;
    if (process.env.AUTH_DISABLED === 'true') return;

    const template = String((req as any).routeOptions?.url ?? (req as any).routerPath ?? req.url ?? '');
    if (isConsoleRoleGateExemptRoute(req.method, template)) return;

    // 仅作用 human console 治理路由：绝不误伤 mTLS（node/service/enrollment）与 RIT 运行身份。
    const auth = (req as any).auth;
    if (!auth) return;
    if ((req as any).runtimeIdentity) return;
    if (auth.nodeId || auth.serviceId || auth.nodeEnrollment) return;
    if (!auth.userId) return;

    const access = evaluateSurfaceAccess(auth.roles);
    if (access.console) return;

    const requestId = routeRequestId(req);
    await writeRouteAudit(pool, {
      actor: routeActor(auth),
      resource: `console-route:${template.split('?')[0]}`,
      action: 'sec.membership.read',
      requestId,
      reason: CONSOLE_ACCESS_DENIED_CODE,
      allowed: false,
      dataScope: {
        method: req.method,
        routeTemplate: template.split('?')[0],
        callerRoles: Array.isArray(auth.roles) ? auth.roles : [],
        consoleRoleGateEnabled: true,
      },
    });
    return reply.code(403).send({
      error: {
        code: CONSOLE_ACCESS_DENIED_CODE,
        message: 'console governance access requires an IT, asset-admin, approver, or auditor role',
        requestId,
      },
    });
  });
}
