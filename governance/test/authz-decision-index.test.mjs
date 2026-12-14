// EAAGP-PHASE1-CLOSURE / task-44：authorization_decisions 查询索引评估与 expand-only 迁移验证。
//
// 真实性边界：
//   - embedded-postgres 真实实例（PostgreSQL 18.4，动态端口、非持久，数据目录按 pid 独立）；
//   - 按 governance/db/migrations.mjs 全量真实迁移（含本卡新增 v52），不用手写建表 SQL 代替迁移；
//   - 数据为 50,000 行测试夹具（合成决策行），**不代表**生产数据分布；生产当前 8k+ 行真实审计数据；
//   - EXPLAIN (ANALYZE) 计时是本开发机观测值，只用于「有无索引」的相对对比，不是生产 SLA。
//
// 覆盖：
//   1) v52 在 migrations.mjs 登记且仅一次；三个索引存在、定义正确、非唯一；
//   2) v52 可重入（重复应用不报错、索引不重复、既有行不变）；
//   3) EXPLAIN 前后对比：测试内 DROP INDEX 还原「无索引」基线，再应用 v52；
//      断言（resource）/（environment->>'sessionId'）/（action+resource）/ 实际 OR 查询
//      从 Seq Scan 变为索引访问，且 OR 查询必须同时用上三个索引（否则会漏行）；
//   4) 索引前后同一查询返回同一 E-01 决策行（结果不变）。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_authz_decision_index_test';
const USER = 'mfg';
const PASS = 'mfg';
const PG_DIR = join(HERE, `../.pgdata-test-authz-idx-${process.pid}`);
const MIGRATION = 'migration-v52-authz-decision-indexes.sql';
const ROWS = 50_000;
const SESSION_ID = 'ses_task44_e01';
const RESOURCE = `market-session:${SESSION_ID}`;
// OR 查询的 $3 走 `subject = $3` 分支；用夹具中 250 行命中的 subject，模拟「同一主体多条决策」，
// 这是对索引最不利但仍需正确返回会话行的情形。
const GRANT_ID = 'subject_5';
const IDX_RESOURCE = 'idx_authz_decisions_resource';
const IDX_ENV_SESSION = 'idx_authz_decisions_env_session';
const IDX_SUBJECT = 'idx_authz_decisions_subject';
const ALL_INDEXES = [IDX_RESOURCE, IDX_ENV_SESSION, IDX_SUBJECT];

// 与 src/delivery/session-observability.ts 的 loadAuthorizationDecision 同形（评估对象）。
const OR_SQL = `SELECT * FROM authorization_decisions
  WHERE resource = $1
     OR resource = $2
     OR (environment->>'sessionId') = $1
     OR ($3::text IS NOT NULL AND subject = $3::text)
  ORDER BY (action = $4) DESC, decided_at DESC
  LIMIT 1`;
const OR_PARAMS = [SESSION_ID, RESOURCE, GRANT_ID, 'mkt.session.create'];
const QUERIES = [
  { label: '按 resource 查', sql: `SELECT * FROM authorization_decisions WHERE resource = $1 ORDER BY decided_at DESC LIMIT 1`, params: [RESOURCE], expectIndexes: [IDX_RESOURCE] },
  { label: "按 environment->>'sessionId' 查", sql: `SELECT * FROM authorization_decisions WHERE (environment->>'sessionId') = $1 ORDER BY decided_at DESC LIMIT 1`, params: [SESSION_ID], expectIndexes: [IDX_ENV_SESSION] },
  { label: '按 action + resource 查', sql: `SELECT * FROM authorization_decisions WHERE action = $1 AND resource = $2 ORDER BY decided_at DESC LIMIT 1`, params: ['mkt.session.create', RESOURCE], expectIndexes: [IDX_RESOURCE] },
  { label: 'OBS 实际 OR 查询（含 subject 分支）', sql: OR_SQL, params: OR_PARAMS, expectIndexes: ALL_INDEXES },
  { label: 'OBS 实际 OR 查询（grantId=null）', sql: OR_SQL, params: [SESSION_ID, RESOURCE, null, 'mkt.session.create'], expectIndexes: [IDX_RESOURCE, IDX_ENV_SESSION] },
];

let epg;
let pool;

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

/** 与 scripts/migrate-up.mjs 相同的拆句规则：去行注释后按 ';' 拆分。 */
async function applyMigrations(db, files) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  for (const file of files) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(db, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await db.query(statement);
    }
  }
}

async function indexNames() {
  const { rows } = await pool.query(
    `SELECT indexname FROM pg_indexes WHERE tablename='authorization_decisions' ORDER BY indexname`,
  );
  return rows.map((row) => row.indexname);
}

async function dropTask44Indexes() {
  for (const name of ALL_INDEXES) {
    await pool.query(`DROP INDEX IF EXISTS ${name}`);
  }
  await pool.query('ANALYZE authorization_decisions');
}

async function createTask44Indexes() {
  await applyMigrations(pool, [MIGRATION]);
  await pool.query('ANALYZE authorization_decisions');
}

function flattenPlan(plan) {
  const nodes = [];
  const walk = (node) => {
    if (!node) return;
    nodes.push({ type: node['Node Type'], index: node['Index Name'] ?? null, rows: node['Actual Rows'] });
    for (const child of node.Plans ?? []) walk(child);
  };
  walk(plan);
  return nodes;
}

async function explain(sql, params) {
  const { rows } = await pool.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`, params);
  const plan = rows[0]['QUERY PLAN'][0];
  return {
    execMs: Number(plan['Execution Time'].toFixed(3)),
    nodes: flattenPlan(plan.Plan),
  };
}

/** 预热一次后跑 3 次取中位数，降低首访冷缓存抖动。 */
async function measure(sql, params) {
  await explain(sql, params);
  const runs = [];
  let nodes = [];
  for (let i = 0; i < 3; i += 1) {
    const result = await explain(sql, params);
    runs.push(result.execMs);
    nodes = result.nodes;
  }
  runs.sort((a, b) => a - b);
  return { medianMs: runs[1], nodes };
}

function describePlan(measurement) {
  return measurement.nodes
    .map((node) => (node.index ? `${node.type}[${node.index}]` : node.type))
    .join(' -> ');
}

function indexedNames(measurement) {
  return measurement.nodes.map((node) => node.index).filter(Boolean);
}

before(async () => {
  try {
    const port = await freePort();
    epg = new EmbeddedPostgres({ databaseDir: PG_DIR, user: USER, password: PASS, port, persistent: false });
    await epg.initialise();
    await epg.start();
    await epg.createDatabase(DB);
    const client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
    await client.connect();
    const { migrations } = await import('../db/migrations.mjs');
    assert.ok(migrations.includes(MIGRATION), `${MIGRATION} 必须登记在 db/migrations.mjs`);
    assert.equal(migrations.indexOf(MIGRATION), migrations.lastIndexOf(MIGRATION), `${MIGRATION} 只能登记一次`);
    await applyMigrations(client, migrations);

    // 50k 行：1/20 为会话级行（resource + environment.sessionId），其余为列表/路由级行；
    // subject 循环 200 个取值，单个 subject 命中约 250 行。
    await client.query(
      `INSERT INTO authorization_decisions
         (id, subject, resource, action, environment, policy_version, decision, reason, decided_at, tenant_id, subject_kind)
       SELECT
         'ad_bulk_' || g,
         'subject_' || (g % 200),
         CASE WHEN g % 20 = 0 THEN 'market-session:ses_' || g ELSE 'market:res_' || (g % 500) END,
         CASE WHEN g % 20 = 0 THEN 'mkt.session.read' ELSE 'mkt.listing.read' END,
         CASE WHEN g % 20 = 0
           THEN jsonb_build_object('routeId', 'mkt.session.read', 'sessionId', 'ses_' || g)
           ELSE jsonb_build_object('routeId', 'mkt.listing.read', 'sessionId', NULL) END,
         'policy.20261124.1', 'PERMIT', 'EXPLICIT_ALLOW',
         now() - (g || ' seconds')::interval, 'tenant-a', 'human'
       FROM generate_series(1, $1) AS g`,
      [ROWS],
    );
    // 目标会话：E-01 ALLOW 行 + 同资源的 route-PEP 读取行（详情页真实存在的并存情形）。
    await client.query(
      `INSERT INTO authorization_decisions
         (id, subject, resource, action, environment, policy_version, decision, reason, decided_at, tenant_id, subject_kind)
       VALUES
         ('ad_ses_task44_e01', 'zhangsan', $1, 'mkt.session.create',
          jsonb_build_object('routeId', 'mkt.session.create', 'sessionId', $2::text),
          'policy.20261124.1', 'ALLOW', 'SESSION_CREATE_ALLOWED', now(), 'tenant-a', 'human'),
         ('ad_route_task44_e01', 'zhangsan', $1, 'mkt.session.read',
          '{"routeId":"mkt.session.read"}'::jsonb,
          'policy.20261124.1', 'PERMIT', 'EXPLICIT_ALLOW', now() - interval '1 second', 'tenant-a', 'human')`,
      [RESOURCE, SESSION_ID],
    );
    await client.query('ANALYZE authorization_decisions');
    await client.end();
    pool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 4 });
  } catch (error) {
    process.exitCode = 1;
    throw error;
  }
});

after(async () => {
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
});

test('v52：迁移已登记，三个查询索引存在且定义正确（expand-only，无唯一约束）', async () => {
  const { migrations } = await import('../db/migrations.mjs');
  assert.equal(migrations.filter((file) => file === MIGRATION).length, 1);
  const names = await indexNames();
  for (const name of ALL_INDEXES) assert.ok(names.includes(name), `${name} 不存在：${names.join(',')}`);

  const { rows } = await pool.query(
    `SELECT indexname, indexdef FROM pg_indexes WHERE tablename='authorization_decisions' AND indexname = ANY($1::text[]) ORDER BY indexname`,
    [ALL_INDEXES],
  );
  assert.equal(rows.length, 3);
  const defs = new Map(rows.map((row) => [row.indexname, row.indexdef]));
  assert.match(defs.get(IDX_RESOURCE), /\(resource\)$/);
  assert.match(defs.get(IDX_ENV_SESSION), /\(environment ->> 'sessionId'::text\)/);
  assert.match(defs.get(IDX_SUBJECT), /\(subject\)$/);
  for (const def of defs.values()) assert.doesNotMatch(def, /UNIQUE/);

  // 表结构未被 v52 改动：列集合与 v31/v33 一致（只加索引，不加列）。
  const columns = await pool.query(
    `SELECT column_name FROM information_schema.columns WHERE table_name='authorization_decisions' ORDER BY column_name`,
  );
  const columnNames = columns.rows.map((row) => row.column_name);
  for (const expected of ['id', 'subject', 'resource', 'action', 'environment', 'decision', 'decided_at', 'tenant_id', 'request_id']) {
    assert.ok(columnNames.includes(expected), `缺列 ${expected}`);
  }
});

test('v52：迁移可重入（重复应用不报错、索引不重复、既有行不变）', async () => {
  const beforeCount = await pool.query(`SELECT count(*)::int AS n FROM authorization_decisions`);
  await applyMigrations(pool, [MIGRATION]);
  await applyMigrations(pool, [MIGRATION]);
  const names = await indexNames();
  for (const name of ALL_INDEXES) assert.equal(names.filter((item) => item === name).length, 1, `${name} 重复`);
  const afterCount = await pool.query(`SELECT count(*)::int AS n FROM authorization_decisions`);
  assert.equal(afterCount.rows[0].n, beforeCount.rows[0].n, '重跑迁移不得增删既有行');
});

test('EXPLAIN 前后对比：无索引为 Seq Scan，应用 v52 后走索引且 OR 查询用上全部三个索引', async () => {
  const baseline = new Map();
  const indexed = new Map();

  // 1) 还原「无索引」基线（测试内 DROP，生产不做）：验证 v52 确实是 plan 改变的原因。
  await dropTask44Indexes();
  for (const query of QUERIES) {
    const measurement = await measure(query.sql, query.params);
    baseline.set(query.label, measurement);
    assert.ok(
      measurement.nodes.some((node) => node.type === 'Seq Scan'),
      `基线应为 Seq Scan：${query.label} -> ${describePlan(measurement)}`,
    );
  }

  // 2) 应用 v52 后重测。
  await createTask44Indexes();
  for (const query of QUERIES) {
    const measurement = await measure(query.sql, query.params);
    indexed.set(query.label, measurement);
    const plan = describePlan(measurement);
    assert.ok(
      !measurement.nodes.some((node) => node.type === 'Seq Scan'),
      `索引后不应再 Seq Scan：${query.label} -> ${plan}`,
    );
    const used = indexedNames(measurement);
    for (const expected of query.expectIndexes) {
      assert.ok(used.includes(expected), `${query.label} 未使用 ${expected}：${plan}`);
    }
    assert.ok(measurement.medianMs < 50, `${query.label} 索引后中位耗时 ${measurement.medianMs}ms 应 < 50ms`);
    assert.ok(
      measurement.medianMs < baseline.get(query.label).medianMs,
      `${query.label} 索引后（${measurement.medianMs}ms）应快于基线（${baseline.get(query.label).medianMs}ms）`,
    );
  }

  console.log('\n[task-44] EXPLAIN (ANALYZE) 中位耗时对比（50,000 行，无索引 vs v52 索引）：');
  for (const query of QUERIES) {
    const b = baseline.get(query.label);
    const a = indexed.get(query.label);
    console.log(`- ${query.label}：${b.medianMs}ms [${describePlan(b)}] -> ${a.medianMs}ms [${describePlan(a)}]`);
  }
});

test('结果不变：索引前后 OBS OR 查询返回同一 E-01 决策行', async () => {
  const query = async () => (await pool.query(OR_SQL, OR_PARAMS)).rows[0];
  const withIndex = await query();
  assert.equal(withIndex.id, 'ad_ses_task44_e01');
  assert.equal(withIndex.action, 'mkt.session.create');
  assert.equal(withIndex.decision, 'ALLOW');

  await dropTask44Indexes();
  try {
    const withoutIndex = await query();
    assert.equal(withoutIndex.id, withIndex.id, '索引不得改变查询结果');
    assert.equal(withoutIndex.decided_at.getTime(), withIndex.decided_at.getTime());
  } finally {
    await createTask44Indexes();
  }
  const names = await indexNames();
  for (const name of ALL_INDEXES) assert.ok(names.includes(name), `${name} 应已恢复`);
});
