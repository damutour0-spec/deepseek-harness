/**
 * EAAGP-003 S7：分域旧写禁用（legacy write ports）。
 *
 * 设计依据：`implementation-slices.md` §9 S7（旧 assets／tasks／ledger／审批写口适配上文同一 PEP，
 * 或明确 410／404；内部 Connector 直接调用也纳入）；`s0-contract-route-decision.md` §2.3.
 *
 * 一期事实（S0 实测）：`/assets`、`/tasks`、`/ledger`、`/presets`、`/semantics/*`、`/connectors*`、
 * `/knowledge`、`/approvals*` 是旧单表写口，没有统一 PEP。目标态：
 *   - 迁移后的替代路由（`/api/v1/*`）承接新写；
 *   - 旧写口按域逐个处置：`410 GONE`（已迁移，明确停用）或 `404 NOT_FOUND`（不存在／防枚举）；
 *   - **默认 `warn`**：只登记与记录，不改变响应（避免灰度前误伤）；`enforce` 才真正拒绝。
 *
 * 模式（`LEGACY_WRITE_GUARD_MODE`）：
 *   - `off`：完全不参与；
 *   - `warn`（默认）：请求继续由旧 handler 处理，但 `req.legacyWrite` 登记命中项并输出一条告警日志；
 *   - `enforce`：命中即 410／404，不进入 handler。
 * 回滚：只回 UI／本开关（`enforce → warn|off`）；后端 enforce 与旧写禁用不放宽（S7 回滚口径）。
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

export const LEGACY_WRITE_GUARD_MODE_ENV = 'LEGACY_WRITE_GUARD_MODE';
export const LEGACY_WRITE_DISABLED_CODE = 'LEGACY_WRITE_DISABLED';
export const LEGACY_WRITE_NOT_FOUND_CODE = 'LEGACY_WRITE_PORT_REMOVED';

export type LegacyWriteMode = 'off' | 'warn' | 'enforce';
export type LegacyWriteFamily = 'assets' | 'tasks' | 'ledger' | 'approvals' | 'presets' | 'semantics' | 'connectors' | 'knowledge';

export interface LegacyWriteRoute {
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  family: LegacyWriteFamily;
  /** 替代路由（新写入口）；`null` 表示该能力已迁移到事件/审计读，不再提供等价写口。 */
  replacement: string | null;
  /** 目标处置：410（已迁移停用）或 404（移除／防枚举）。 */
  status: 410 | 404;
  reason: string;
}

/**
 * 旧写口清单（S0 §2.3 实测 + S7 处置）。新增旧写口必须先在此登记，
 * 未登记的路由不会被 guard 命中（启动自检见 `legacyWriteRegistryProblems`）。
 */
export const LEGACY_WRITE_ROUTES: readonly LegacyWriteRoute[] = Object.freeze([
  { method: 'POST', path: '/assets', family: 'assets', replacement: '/api/v1/assets', status: 410, reason: 'legacy single-table asset write' },
  { method: 'POST', path: '/assets/:id/deprecate', family: 'assets', replacement: '/api/v1/assets/:id/deprecate', status: 410, reason: 'legacy asset deprecate' },
  { method: 'POST', path: '/tasks', family: 'tasks', replacement: '/api/v1/task-runs', status: 410, reason: 'legacy task write' },
  { method: 'POST', path: '/tasks/:id/pause', family: 'tasks', replacement: '/api/v1/task-runs/:id/pause', status: 410, reason: 'legacy task pause' },
  { method: 'POST', path: '/tasks/:id/resume', family: 'tasks', replacement: '/api/v1/task-runs/:id/resume', status: 410, reason: 'legacy task resume' },
  { method: 'POST', path: '/tasks/:id/archive', family: 'tasks', replacement: '/api/v1/task-runs/:id/archive', status: 410, reason: 'legacy task archive' },
  { method: 'POST', path: '/ledger', family: 'ledger', replacement: null, status: 410, reason: 'legacy ledger append; use AuditEvent chain' },
  { method: 'POST', path: '/approvals', family: 'approvals', replacement: '/api/v1/approvals', status: 410, reason: 'legacy mobile approval write' },
  { method: 'POST', path: '/approvals/:id/decide', family: 'approvals', replacement: '/api/v1/approvals/:approvalId/decide', status: 410, reason: 'legacy mobile approval decision' },
  { method: 'POST', path: '/presets', family: 'presets', replacement: '/api/v1/role-packages', status: 410, reason: 'legacy preset write' },
  { method: 'POST', path: '/semantics/metrics', family: 'semantics', replacement: '/api/v1/assets', status: 410, reason: 'legacy semantic metric write' },
  { method: 'POST', path: '/semantics/ontologies', family: 'semantics', replacement: '/api/v1/assets', status: 410, reason: 'legacy ontology write' },
  { method: 'POST', path: '/connectors', family: 'connectors', replacement: '/api/v1/connectors', status: 410, reason: 'legacy connector write' },
  { method: 'POST', path: '/connectors/:name/heartbeat', family: 'connectors', replacement: '/api/v1/nodes/:id/heartbeat', status: 410, reason: 'legacy connector heartbeat' },
  { method: 'POST', path: '/knowledge', family: 'knowledge', replacement: '/api/v1/knowledge-studio/drafts/:draftId/upload-document', status: 410, reason: 'legacy knowledge write' },
]);

/** 模式：默认 warn（登记不拦截）；非法值回退 warn（不能因拼写错误静默开启 410）。 */
export function legacyWriteMode(): LegacyWriteMode {
  const raw = String(process.env[LEGACY_WRITE_GUARD_MODE_ENV] ?? 'warn').trim().toLowerCase();
  return raw === 'off' || raw === 'enforce' ? raw : 'warn';
}

export interface LegacyWriteMatch {
  route: LegacyWriteRoute;
  reason: string;
}

const TEMPLATE_SEGMENT = /^:[A-Za-z0-9_]+$/;

function normalizePath(path: string): string {
  return String(path ?? '').split('?')[0].replace(/\/{2,}/g, '/').replace(/\/$/, '') || '/';
}

/** 模板匹配：只把 `:param` 段视为通配，其余按字面比较。 */
export function matchLegacyWriteRoute(method: string, path: string): LegacyWriteMatch | null {
  const normalizedMethod = String(method ?? '').toUpperCase();
  const normalizedPath = normalizePath(path);
  for (const route of LEGACY_WRITE_ROUTES) {
    if (route.method !== normalizedMethod) continue;
    const routeSegments = route.path.split('/');
    const pathSegments = normalizedPath.split('/');
    if (routeSegments.length !== pathSegments.length) continue;
    const matched = routeSegments.every((segment, index) => TEMPLATE_SEGMENT.test(segment) ? pathSegments[index].length > 0 : segment === pathSegments[index]);
    if (matched) return { route, reason: route.reason };
  }
  return null;
}

/** 启动自检：同一 method+path 不得登记多次；replacement 必须与 path 不同（防止自我指向）。 */
export function legacyWriteRegistryProblems(routes: readonly LegacyWriteRoute[] = LEGACY_WRITE_ROUTES): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const route of routes) {
    const key = `${route.method} ${route.path}`;
    if (seen.has(key)) problems.push(`duplicate legacy write route ${key}`);
    seen.add(key);
    if (route.replacement === route.path) problems.push(`${key} replacement points to itself`);
    if (route.status !== 410 && route.status !== 404) problems.push(`${key} status must be 410 or 404`);
  }
  return problems;
}

export function legacyWriteDenial(match: LegacyWriteMatch, req: FastifyRequest): { status: 410 | 404; body: Record<string, unknown> } {
  const requestId = String((req as any).id ?? 'legacy-write-guard');
  return {
    status: match.route.status,
    body: {
      error: {
        code: match.route.status === 404 ? LEGACY_WRITE_NOT_FOUND_CODE : LEGACY_WRITE_DISABLED_CODE,
        message: match.route.status === 404
          ? 'this legacy write endpoint no longer exists; use the documented replacement'
          : 'this legacy write endpoint is disabled; use the documented replacement',
        requestId,
        family: match.route.family,
        replacement: match.route.replacement,
        reason: match.route.reason,
      },
    },
  };
}

/**
 * 注册全局 preHandler。必须在模块挂载前调用（Fastify hook 只对之后注册的路由生效）。
 * enforce 只拒绝已登记旧写口，不影响 `/api/v1/*` 新路由。
 */
export function registerLegacyWriteGuard(
  app: FastifyInstance,
  options: { mode?: () => LegacyWriteMode } = {},
): void {
  const modeOf = options.mode ?? legacyWriteMode;
  const problems = legacyWriteRegistryProblems();
  if (problems.length) throw new Error(`legacy write registry is invalid: ${problems.join('; ')}`);

  app.addHook('preHandler', async (req: FastifyRequest, reply: FastifyReply) => {
    if (modeOf() === 'off') return;
    const match = matchLegacyWriteRoute(req.method, req.url);
    if (!match) return;
    (req as any).legacyWrite = { family: match.route.family, path: match.route.path, replacement: match.route.replacement, reason: match.reason };
    (req as any).log?.warn?.({
      event: 'legacy_write_hit',
      mode: modeOf(),
      family: match.route.family,
      method: req.method,
      route: match.route.path,
      replacement: match.route.replacement,
      requestId: String((req as any).id ?? ''),
    }, 'legacy write port was called');
    if (modeOf() !== 'enforce') return;
    const denial = legacyWriteDenial(match, req);
    return reply.code(denial.status).send(denial.body);
  });
}

/** 内部 Connector 直接调用（不走 HTTP）也必须过同一登记：返回替代入口或拒绝原因。 */
export function legacyInternalCallDecision(input: { family: LegacyWriteFamily; operation: string }): { allowed: boolean; reasonCode: string; replacement: string | null } {
  const route = LEGACY_WRITE_ROUTES.find((item) => item.family === input.family);
  if (!route) return { allowed: false, reasonCode: 'LEGACY_WRITE_UNREGISTERED', replacement: null };
  return { allowed: false, reasonCode: LEGACY_WRITE_DISABLED_CODE, replacement: route.replacement };
}
