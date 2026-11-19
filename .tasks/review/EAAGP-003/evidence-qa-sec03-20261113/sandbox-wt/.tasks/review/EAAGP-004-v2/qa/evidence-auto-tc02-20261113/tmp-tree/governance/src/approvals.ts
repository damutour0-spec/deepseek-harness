import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { sendWecomText } from './auth.js';

export function registerApprovals(app: FastifyInstance, pool: Pool) {
  app.post('/approvals', async (req, reply) => {
    const b = req.body as any;
    if (!b.requester || !b.tool) return reply.code(400).send({ error: 'requester_tool_required' });
    const { rows } = await pool.query(
      'INSERT INTO approval (requester, tool, reason) VALUES ($1,$2,$3) RETURNING *',
      [b.requester, b.tool, b.reason ?? null],
    );
    // 企业微信推送（可选）：配了 WECOM_AGENT_ID 且传了 notify 时通知审批人
    if (b.notify) {
      const sent = await sendWecomText(
        b.notify,
        `【待审批】${b.requester} 请求执行「${b.tool}」${b.reason ? '：' + b.reason : ''}`,
      );
      (rows[0] as any).notified = sent;
    }
    return rows[0];
  });

  app.get('/approvals', async (req) => {
    const { status } = req.query as { status?: string };
    const args: unknown[] = [];
    let sql = 'SELECT * FROM approval WHERE 1=1';
    if (status) {
      args.push(status);
      sql += ` AND status = $${args.length}`;
    }
    sql += ' ORDER BY created_at DESC LIMIT 200';
    const { rows } = await pool.query(sql, args);
    return rows;
  });

  app.post('/approvals/:id/decide', async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = req.body as any;
    if (b.decision !== 'approved' && b.decision !== 'rejected') {
      return reply.code(400).send({ error: 'bad_decision' });
    }
    const { rows } = await pool.query(
      "UPDATE approval SET status=$2, decided_by=$3, decided_at=now() WHERE id=$1 AND status='pending' RETURNING *",
      [id, b.decision, b.decidedBy ?? null],
    );
    if (!rows[0]) return reply.code(404).send({ error: 'not_found_or_decided', id });
    return rows[0];
  });
}
