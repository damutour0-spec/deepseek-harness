// src/samples-v1.ts —— 回归样本沉淀（v3.1 §11.4，/api/v1 前缀）
// 失败/异常事件 → 候选样本 → 人工评审 → 提升为 eval_case（回归集）
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

function fail(reply: any, code: number, ecode: string, message: string) {
  return reply.code(code).send({ error: { code: ecode, message } });
}

export function registerSamplesV1(app: FastifyInstance, pool: Pool) {
  // 从失败/超时/错误事件生成候选样本（幂等：按 event_id 去重）
  app.post('/api/v1/eval/samples/generate', async (req) => {
    const b = req.body as any;
    const limit = Math.min(Number(b.limit ?? 50), 100);
    const { rows } = await pool.query(
      `SELECT * FROM normalized_run_event
       WHERE event_type ILIKE '%failed%' OR event_type ILIKE '%error%' OR event_type ILIKE '%timeout%'
       ORDER BY occurred_at DESC LIMIT $1`,
      [limit],
    );
    const created = [];
    for (const ev of rows) {
      const { rows: ins } = await pool.query(
        `INSERT INTO eval_sample (id, source_event_id, task_run_id, runtime_instance_id, scenario, level)
         VALUES ($1,$2,$3,$4,$5,'L0')
         ON CONFLICT (id) DO NOTHING RETURNING *`,
        [`sample.${ev.event_id}`, ev.event_id, ev.task_run_id, ev.runtime_instance_id, `失败事件 ${ev.event_type}`],
      );
      if (ins[0]) created.push(ins[0]);
    }
    return { generated: created.length, items: created };
  });

  // 候选样本列表（按状态过滤）
  app.get('/api/v1/eval/samples', async (req) => {
    const { status } = req.query as any;
    const args: unknown[] = [];
    let sql = 'SELECT * FROM eval_sample WHERE 1=1';
    if (status) { args.push(status); sql += ` AND status = $${args.length}`; }
    sql += ' ORDER BY created_at DESC LIMIT 200';
    const { rows } = await pool.query(sql, args);
    return { items: rows, nextCursor: null };
  });

  // 提升候选 → 评测集（生成 eval_case，标记 promoted）
  app.post('/api/v1/eval/samples/:id/promote', async (req, reply) => {
    const { id } = req.params as any;
    const b = req.body as any;
    const { rows } = await pool.query('SELECT * FROM eval_sample WHERE id=$1', [id]);
    if (!rows[0]) return fail(reply, 404, 'SAMPLE_NOT_FOUND', 'sample not found');
    const s = rows[0];
    const { rows: c } = await pool.query(
      `INSERT INTO eval_case (scenario, golden_input, golden_expect, judge)
       VALUES ($1,$2,$3,$4) RETURNING *`,
      [b.scenario ?? s.scenario, b.goldenInput ?? s.golden_input ?? {}, b.goldenExpect ?? s.golden_expect ?? {}, b.judge ?? 'rule'],
    );
    await pool.query("UPDATE eval_sample SET status='promoted' WHERE id=$1", [id]);
    return c[0];
  });
}
