/**
 * 评估模块（M4-1/M4-2/M4-3）：评测用例 + 结果 + 门禁检查
 * 对应 schema：eval_case / eval_result 表（蓝图 §11）
 * 门禁语义：改 prompt/model/tool/skill 后跑评测集，最近一次评测通过才可发布。
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

export function registerEval(app: FastifyInstance, pool: Pool) {
  // 创建评测用例（黄金评测集）
  app.post('/eval/cases', async (req, reply) => {
    const b = req.body as any;
    if (!b.scenario || !b.goldenInput) {
      return reply.code(400).send({ error: 'scenario_goldenInput_required' });
    }
    const { rows } = await pool.query(
      `INSERT INTO eval_case (scenario, golden_input, golden_expect, judge)
       VALUES ($1,$2,$3,$4) RETURNING *`,
      [b.scenario, b.goldenInput, b.goldenExpect ?? null, b.judge ?? 'rule'],
    );
    return rows[0];
  });

  // 评测用例列表
  app.get('/eval/cases', async () => {
    const { rows } = await pool.query('SELECT * FROM eval_case ORDER BY id');
    return rows;
  });

  // 记录评测结果（caseId + 被测资产版本 + 通过与否 + 指标）
  app.post('/eval/runs', async (req, reply) => {
    const b = req.body as any;
    if (typeof b.passed !== 'boolean') return reply.code(400).send({ error: 'passed_required' });
    const { rows } = await pool.query(
      `INSERT INTO eval_result (case_id, asset_id, asset_version, passed, metrics)
       VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [b.caseId, b.assetId ?? null, b.assetVersion ?? null, b.passed, b.metrics ?? null],
    );
    return rows[0];
  });

  // 门禁检查：某资产版本的最近一次评测是否通过（决定可否发布）
  app.get('/eval/gate', async (req, reply) => {
    const { assetId, version } = req.query as { assetId?: string; version?: string };
    if (!assetId || !version) return reply.code(400).send({ error: 'assetId_version_required' });
    const { rows } = await pool.query(
      'SELECT * FROM eval_result WHERE asset_id=$1 AND asset_version=$2 ORDER BY id DESC LIMIT 1',
      [assetId, version],
    );
    if (!rows[0]) return { assetId, version, gate: 'unevaluated', released: false };
    const latest = rows[0];
    return {
      assetId,
      version,
      gate: latest.passed ? 'pass' : 'fail',
      released: latest.passed === true,
      resultId: latest.id,
    };
  });
}
