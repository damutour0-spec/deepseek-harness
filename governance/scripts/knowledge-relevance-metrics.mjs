#!/usr/bin/env node
/**
 * D1-3-OBS-MON：从 `runtime_audit_event` 生成拒答率 / top score / invalidConfig 指标与告警。
 *
 * 只读：固定 `SELECT`，不写库、不改 gate、不打印查询原文或 chunk 正文。
 * 运行（在 governance/ 下）：
 *   node --import tsx scripts/knowledge-relevance-metrics.mjs --format=json
 *   node --import tsx scripts/knowledge-relevance-metrics.mjs --format=prometheus --since=2026-12-01T00:00:00Z
 *
 * 退出码：0 = 无 critical；2 = 有 critical 告警（MIN_SCORE_INVALID / SCORE_UNAVAILABLE）；
 *         1 = 参数/数据库错误。cron/CI 可直接按退出码路由告警。
 */
import { Client } from 'pg';
import {
  KNOWLEDGE_RETRIEVE_AUDIT_ACTION,
  evaluateKnowledgeRelevanceAlerts,
  renderKnowledgeRelevanceMetrics,
  summarizeKnowledgeRelevanceAudit,
} from '../src/knowledge/relevance-observability.ts';

function parseArgs(argv) {
  const options = {
    since: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
    tenant: null,
    format: 'json',
    baselineP50: null,
    minSamples: null,
    limit: 5000,
  };
  for (const arg of argv) {
    const [key, rawValue] = arg.split('=', 2);
    const value = rawValue ?? '';
    if (key === '--since') options.since = value;
    else if (key === '--tenant') options.tenant = value;
    else if (key === '--format') options.format = value;
    else if (key === '--baseline-p50') options.baselineP50 = Number(value);
    else if (key === '--min-samples') options.minSamples = Number(value);
    else if (key === '--limit') options.limit = Number(value);
    else if (key === '--help' || key === '-h') {
      console.log('usage: node --import tsx scripts/knowledge-relevance-metrics.mjs [--since=ISO] [--tenant=ID] [--format=json|prometheus] [--baseline-p50=N] [--min-samples=N] [--limit=N]');
      process.exit(0);
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  if (!Number.isFinite(Date.parse(options.since))) throw new Error('--since must be an ISO timestamp');
  if (!['json', 'prometheus'].includes(options.format)) throw new Error('--format must be json or prometheus');
  if (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > 50000) throw new Error('--limit must be 1..50000');
  if (options.baselineP50 !== null && !Number.isFinite(options.baselineP50)) throw new Error('--baseline-p50 must be a number');
  if (options.minSamples !== null && (!Number.isInteger(options.minSamples) || options.minSamples < 1)) throw new Error('--min-samples must be a positive integer');
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is required (read-only audit query)');

  const values = [KNOWLEDGE_RETRIEVE_AUDIT_ACTION, options.since];
  const filters = ['action = $1', "outcome = 'PERMIT'", 'occurred_at >= $2'];
  if (options.tenant) {
    values.push(options.tenant);
    filters.push(`tenant_id = $${values.length}`);
  }
  values.push(options.limit);
  const sql = `SELECT tenant_id, asset_version_id, reason_code, data_complete, item_count, denied_count, occurred_at, details
    FROM runtime_audit_event
    WHERE ${filters.join(' AND ')}
    ORDER BY occurred_at DESC
    LIMIT $${values.length}`;

  const client = new Client({ connectionString });
  await client.connect();
  let rows;
  try {
    ({ rows } = await client.query(sql, values));
  } finally {
    await client.end();
  }

  const summary = summarizeKnowledgeRelevanceAudit(rows, {
    from: options.since,
    to: new Date().toISOString(),
  });
  const alerts = evaluateKnowledgeRelevanceAlerts(summary, {
    ...(options.minSamples === null ? {} : { minSamples: options.minSamples }),
    ...(options.baselineP50 === null ? {} : { topScoreP50Baseline: options.baselineP50 }),
  });
  const critical = alerts.filter((alert) => alert.fired && alert.severity === 'critical');

  if (options.format === 'prometheus') {
    process.stdout.write(renderKnowledgeRelevanceMetrics(summary));
    for (const alert of alerts.filter((item) => item.fired)) {
      process.stderr.write(`[knowledge-relevance-alert] ${JSON.stringify(alert)}\n`);
    }
  } else {
    process.stdout.write(`${JSON.stringify({
      schemaVersion: 'eaagp.knowledge-relevance-monitor/v1',
      source: { table: 'runtime_audit_event', action: KNOWLEDGE_RETRIEVE_AUDIT_ACTION, readOnly: true },
      summary,
      alerts,
    }, null, 2)}\n`);
  }

  process.exitCode = critical.length > 0 ? 2 : 0;
}

main().catch((error) => {
  process.stderr.write(`[knowledge-relevance-metrics] ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
