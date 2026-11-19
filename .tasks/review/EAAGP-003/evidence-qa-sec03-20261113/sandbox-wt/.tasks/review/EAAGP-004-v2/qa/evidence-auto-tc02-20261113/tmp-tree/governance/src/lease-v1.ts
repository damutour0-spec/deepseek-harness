// src/lease-v1.ts —— 离线授权租约（v3.1 §10.2，/api/v1 前缀）
// 租约含租户/节点/实例/岗位/动作/数据范围/到期时间 + HMAC 签名；高风险操作 fail-closed。
import { createHmac } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

const LEASE_SECRET = process.env.JWT_SECRET ?? 'dev-secret-change-me';

function signLease(payload: Record<string, unknown>): string {
  return 'lease:' + createHmac('sha256', LEASE_SECRET).update(JSON.stringify(payload)).digest('hex').slice(0, 32);
}

function fail(reply: any, code: number, ecode: string, message: string) {
  return reply.code(code).send({ error: { code: ecode, message } });
}

export function registerLeaseV1(app: FastifyInstance, pool: Pool) {
  // 签发租约
  app.post('/api/v1/leases', async (req, reply) => {
    const b = req.body as any;
    if (!b.runtimeInstanceId || !b.action) return fail(reply, 400, 'LEASE_FIELDS_REQUIRED', 'runtimeInstanceId/action are required');
    const id = b.id ?? `lease.${Date.now()}`;
    const ttlSeconds = b.ttlSeconds ?? 3600;
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
    const payload = {
      id,
      tenantId: b.tenantId ?? 'default',
      nodeId: b.nodeId ?? null,
      runtimeInstanceId: b.runtimeInstanceId,
      taskRunId: b.taskRunId ?? null,
      role: b.role ?? null,
      action: b.action,
      dataScope: b.dataScope ?? {},
      expiresAt: expiresAt.toISOString(),
    };
    const signature = signLease(payload);
    const { rows } = await pool.query(
      'INSERT INTO policy_lease (id, tenant_id, node_id, runtime_instance_id, task_run_id, role, action, data_scope, expires_at, signature) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *',
      [id, payload.tenantId, payload.nodeId, payload.runtimeInstanceId, payload.taskRunId, payload.role, payload.action, payload.dataScope, expiresAt, signature],
    );
    return rows[0];
  });

  // 校验租约（未过期 + 未吊销）
  app.get('/api/v1/leases/:id/verify', async (req, reply) => {
    const { id } = req.params as any;
    const { rows } = await pool.query('SELECT * FROM policy_lease WHERE id=$1', [id]);
    if (!rows[0]) return fail(reply, 404, 'LEASE_NOT_FOUND', 'lease not found');
    const l = rows[0];
    const expired = new Date(l.expires_at).getTime() < Date.now();
    const valid = !expired && !l.revoked;
    return { id, valid, expired, revoked: l.revoked, expiresAt: l.expires_at };
  });

  // 吊销租约
  app.post('/api/v1/leases/:id/revoke', async (req, reply) => {
    const { id } = req.params as any;
    const { rows } = await pool.query('UPDATE policy_lease SET revoked=true WHERE id=$1 RETURNING *', [id]);
    if (!rows[0]) return fail(reply, 404, 'LEASE_NOT_FOUND', 'lease not found');
    return rows[0];
  });
}
