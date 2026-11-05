import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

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

export function registerGateway(app: FastifyInstance, pool: Pool) {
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
}
