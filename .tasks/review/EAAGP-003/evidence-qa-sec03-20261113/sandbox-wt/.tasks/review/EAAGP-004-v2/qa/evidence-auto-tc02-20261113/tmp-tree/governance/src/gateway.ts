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

export function registerGateway(app: FastifyInstance, pool: Pool, options: GatewayOptions = {}) {
  const policy = options.policy ?? loadGatewayPolicy();
  const dshVersionLock = options.dshVersionLock ?? loadDshVersionLock();

  // 规则列表
  app.get('/gateway/rules', async () => {
    const { rows } = await pool.query('SELECT * FROM gateway_rule ORDER BY resource');
    return rows;
  });

  // 创建/更新规则
  app.post('/gateway/rules', async (req, reply) => {
    const b = req.body as any;
    if (!b.resource) return reply.code(400).send({ error: 'resource_required' });
    const { rows } = await pool.query(
      `INSERT INTO gateway_rule (id, resource, mask_fields, rate_limit) VALUES ($1,$2,$3,$4)
       ON CONFLICT (resource) DO UPDATE SET mask_fields=EXCLUDED.mask_fields, rate_limit=EXCLUDED.rate_limit, updated_at=now()
       RETURNING *`,
      [`gateway.${b.resource}`, b.resource, b.maskFields ?? [], b.rateLimit ?? 60],
    );
    return rows[0];
  });

  // 脱敏：对 payload 按该资源的 mask_fields 打码
  app.post('/gateway/mask', async (req, reply) => {
    const b = req.body as any;
    if (!b.resource || b.payload === undefined) return reply.code(400).send({ error: 'resource_payload_required' });
    const { rows } = await pool.query('SELECT mask_fields FROM gateway_rule WHERE resource=$1', [b.resource]);
    const fields = (rows[0]?.mask_fields ?? []) as string[];
    const masked = JSON.parse(JSON.stringify(b.payload));
    for (const f of fields) maskPath(masked, f);
    return { resource: b.resource, payload: masked };
  });

  // 限流检查（进程内计数，简单版；生产换 Redis 计数）
  const counters = new Map<string, { window: number; count: number }>();
  app.post('/gateway/check', async (req, reply) => {
    const b = req.body as any;
    if (!b.resource) return reply.code(400).send({ error: 'resource_required' });
    const { rows } = await pool.query('SELECT rate_limit FROM gateway_rule WHERE resource=$1', [b.resource]);
    const limit = rows[0]?.rate_limit ?? 60;
    const now = Math.floor(Date.now() / 60000);
    const c = counters.get(b.resource) ?? { window: now, count: 0 };
    if (c.window !== now) {
      c.window = now;
      c.count = 0;
    }
    c.count += 1;
    counters.set(b.resource, c);
    return { resource: b.resource, allowed: c.count <= limit, count: c.count, limit };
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
    const decision = await evaluateEgressWithDns(
      policy,
      String(b.url ?? b.host),
      options.dnsLookup,
    );
    try {
      await auditDecision(pool, {
        actor: (req as any).auth?.userId ?? 'gateway',
        resource: `egress:${decision.host ?? String(b.url ?? b.host)}`,
        action: 'gateway.egress',
        dataScope: JSON.stringify({
          sessionId: b.sessionId ?? null,
          tenantId: b.tenantId ?? null,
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
    const decision = evaluateMcpTool(policy, {
      server: b.server,
      tool: b.tool,
      runtimeToolName: b.runtimeToolName,
    });
    try {
      await auditDecision(pool, {
        actor: (req as any).auth?.userId ?? 'gateway',
        resource: `mcp:${decision.server ?? 'unknown'}:${decision.tool ?? 'unknown'}`,
        action: 'gateway.mcp',
        dataScope: String(b.sessionId ?? b.tenantId ?? ''),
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
    const decision = evaluateDshVersion(dshVersionLock, actual);
    try {
      await auditDecision(pool, {
        actor: (req as any).auth?.userId ?? 'gateway',
        resource: `dsh-version:${actual ?? 'unknown'}`,
        action: 'gateway.dsh-version',
        dataScope: String(b?.resourceId ?? b?.tenantId ?? ''),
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
