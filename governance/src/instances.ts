/**
 * 实例模块（M2-1）：注册 / 心跳 / 注销 / 列表（含存活判断）
 * 对应 schema：instance 表（蓝图 §7.1）
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

export function registerInstances(app: FastifyInstance, pool: Pool) {
  // 注册（boot 注册；幂等 upsert）
  app.post('/instances', async (req) => {
    const b = req.body as any;
    const { rows } = await pool.query(
      `INSERT INTO instance (instance_id, tenant, post, alive, asset_version, queue_depth, last_heartbeat)
       VALUES ($1,$2,$3,true,$4,$5,now())
       ON CONFLICT (instance_id) DO UPDATE
         SET alive=true, asset_version=EXCLUDED.asset_version, last_heartbeat=now()
       RETURNING *`,
      [b.instanceId, b.tenant, b.post, b.assetVersion ?? null, b.queueDepth ?? 0],
    );
    return rows[0];
  });

  // 心跳
  app.post('/instances/:id/heartbeat', async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = req.body as any;
    const { rows } = await pool.query(
      'UPDATE instance SET alive=true, queue_depth=$2, last_heartbeat=now() WHERE instance_id=$1 RETURNING *',
      [id, b.queueDepth ?? 0],
    );
    if (!rows[0]) return reply.code(404).send({ error: 'not_found', id });
    return rows[0];
  });

  // 注销
  app.post('/instances/:id/deregister', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { rows } = await pool.query(
      'UPDATE instance SET alive=false WHERE instance_id=$1 RETURNING *',
      [id],
    );
    if (!rows[0]) return reply.code(404).send({ error: 'not_found', id });
    return rows[0];
  });

  // 列表（healthy = alive 且 30s 内有心跳，BUG-05）
  app.get('/instances', async () => {
    const { rows } = await pool.query(
      "SELECT *, (alive AND last_heartbeat > now() - interval '30 seconds') AS healthy FROM instance ORDER BY instance_id",
    );
    return rows;
  });
}
