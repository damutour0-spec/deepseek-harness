/**
 * 审计模块（M3-4）：审计事件导出，供安全运营中心（SOC）消费
 * /audit/events = 运行台账；/audit/authz = 授权决策日志
 *
 * EAAGP-003 S0 高危补丁：
 *   - 调用者仅平台管理员或审计角色（admin / auditor），node / service 身份拒绝；
 *   - 查询参数显式校验（since 为 ISO-8601；limit 1..5000），非法输入 400 AUDIT_QUERY_INVALID；
 *   - 仍为平台级读取，租户过滤与 raw/export 分权（sec.auditraw.read / sec.audit.export）留待 S6，
 *     本卡不改变读取范围，只收敛调用者。
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { ROUTE_SECURITY, authorizeRouteOrDeny, denyRoute, parseBoundedLimit } from './route-security.js';

type AuditQuery = { since: string | null; limit: number };

/**
 * `since` 必须是 ISO-8601 日期/时间（至少 YYYY-MM-DD 前缀且可被 Date.parse 解析）；
 * `limit` 必须是 1..5000 的整数（缺省 500，保持既有默认值）。
 */
export function parseAuditQuery(req: FastifyRequest): { ok: true; query: AuditQuery } | { ok: false; message: string } {
  const q = (req.query ?? {}) as Record<string, unknown>;
  let since: string | null = null;
  if (q.since !== undefined) {
    if (typeof q.since !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(q.since.trim()) || Number.isNaN(Date.parse(q.since.trim()))) {
      return { ok: false, message: 'since must be an ISO-8601 timestamp' };
    }
    since = q.since.trim();
  }
  const limit = parseBoundedLimit(q.limit, { defaultValue: 500, max: 5000 });
  if (limit === null) return { ok: false, message: 'limit must be an integer between 1 and 5000' };
  return { ok: true, query: { since, limit } };
}

async function readAuditEvents(req: FastifyRequest, reply: any, pool: Pool, entry: typeof ROUTE_SECURITY.auditEvents, table: 'run_ledger' | 'authz_log') {
  if (!(await authorizeRouteOrDeny(pool, entry, req, reply))) return;
  const parsed = parseAuditQuery(req);
  if (!parsed.ok) {
    return denyRoute(pool, entry, req, reply, { status: 400, code: 'AUDIT_QUERY_INVALID', message: parsed.message });
  }
  const { since, limit } = parsed.query;
  const args: unknown[] = [];
  let sql = `SELECT * FROM ${table} WHERE 1=1`;
  if (since) {
    args.push(since);
    sql += ` AND when_ts >= $${args.length}`;
  }
  args.push(limit);
  sql += ` ORDER BY when_ts ASC LIMIT $${args.length}`;
  const { rows } = await pool.query(sql, args);
  return { events: rows };
}

export function registerAudit(app: FastifyInstance, pool: Pool) {
  // 审计事件流（按时间升序，支持 since 增量拉取）
  app.get('/audit/events', async (req, reply) => readAuditEvents(req, reply, pool, ROUTE_SECURITY.auditEvents, 'run_ledger'));

  // 授权决策日志（供 SOC 消费）
  app.get('/audit/authz', async (req, reply) => readAuditEvents(req, reply, pool, ROUTE_SECURITY.auditAuthz, 'authz_log'));
}
