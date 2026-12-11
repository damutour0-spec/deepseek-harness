/**
 * EAAGP-PHASE2-P1 / P1-14：QMS 真实后端（MySQL 只读）单测。
 *
 * 覆盖（任务要求）：
 *   - fake pool 注入：SQL 常量 + 全参数化、字段映射、空结果、连接池复用/关闭；
 *   - 注入字符串（`' OR 1=1; DROP ...`）只进 values，不改变 SQL 文本；
 *   - 查询超时（连接 destroy、≤10s 配置上限、无 unhandled rejection）；
 *   - 连接失败 / 认证失败 / SQL 错误 → 稳定域内码，原始 message 不转发；
 *   - 密码不泄漏（错误 message/details/JSON、configView、明文 env 拒绝）；
 *   - limit 边界（默认 20 / 上限 50 / 非法值）；
 *   - SecretRef（file:/env:）解析、JSON 字段校验、配置默认值；
 *   - `QMS_DB_MODE=mock|mysql` 选择 + 历史 `QMS_ADAPTER_MODE=qms` fail-closed；
 *   - 现有 MCP server 接入：工具名/schema/permissionRef 不变，`adapterMode=mysql`。
 *
 * 真实性边界：本文件全部为 fake pool/内存测试；真实 QMS 联调 NOT RUN
 * （需要 Manager 部署后由运维窗口执行，见 docs/ops/p1-tool-qms-runbook.md）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  QMS_DB_DEFAULT_CONNECT_TIMEOUT_MS,
  QMS_DB_DEFAULT_LIMIT,
  QMS_DB_DEFAULT_POOL_MAX,
  QMS_DB_DEFAULT_QUERY_TIMEOUT_MS,
  QMS_DB_MAX_LIMIT,
  QMS_DB_MAX_QUERY_TIMEOUT_MS,
  QMS_MYSQL_DEFAULT_SECRET_REF,
  QMS_MYSQL_TABLE,
  assertReadOnlySql,
  buildQmsMysqlQuery,
  createMysqlQmsAdapter,
  createQmsSecretResolver,
  loadQmsMysqlSettings,
  mapMysqlError,
  mapQmsMysqlRow,
  mysqlErrorCodeOf,
  parseQmsMysqlCredential,
  parseQmsSecretRef,
  qmsMysqlConfigView,
} from '../src/integrations/qms-mysql-adapter.ts';
import {
  QMS_ERROR_CODES,
  QMS_PERMISSION_REF,
  QMS_RESULT_SCHEMA_VERSION,
  QMS_TOOL_ID,
  QMS_TOOL_NAME,
  QmsAdapterError,
  buildQmsToolV2Content,
  createMockQmsAdapter,
  createQmsAdapterFromEnv,
  normalizeQmsQuery,
} from '../src/integrations/qms-tool-adapter.ts';
import { createQmsMcpServer } from '../src/integrations/qms-mcp-server.ts';

/* ==================== 夹具 ==================== */

const SECRET_PASSWORD = 'S3cr3t-QMS-p@ss!';
const SECRET_PAYLOAD = {
  host: '10.0.6.179',
  port: 3306,
  database: 'lcmysql',
  user: 'eaagp_ro',
  password: SECRET_PASSWORD,
};
const SECRET_JSON = JSON.stringify(SECRET_PAYLOAD);
const INJECTION = "' OR 1=1; DROP TABLE qpm_incoming_material_problem; --";

function loadSettings(overrides = {}) {
  return loadQmsMysqlSettings({
    QMS_DB_MODE: 'mysql',
    QMS_MYSQL_SECRET: 'env:QMS_MYSQL_JSON',
    ...overrides,
  });
}

/** fake mysql2 pool/driver：记录所有调用；可注入 query/连接/建池失败。 */
function makeHarness(options = {}) {
  const calls = { createPool: [], queries: [], connections: 0, released: 0, destroyed: 0, closed: 0 };
  let queryImpl = options.query ?? null;
  const connection = {
    async query(sql, values) {
      calls.queries.push({ sql, values });
      if (!queryImpl) return [[], []];
      return queryImpl(sql, values);
    },
    release() {
      calls.released += 1;
    },
    destroy() {
      calls.destroyed += 1;
    },
  };
  const pool = {
    async getConnection() {
      calls.connections += 1;
      if (options.connectionError) throw options.connectionError;
      if (options.getConnectionHangs) return new Promise(() => {});
      return connection;
    },
    async close() {
      calls.closed += 1;
    },
  };
  const driver = {
    poolError: options.poolError ?? null,
    createPool(poolOptions) {
      calls.createPool.push(poolOptions);
      if (driver.poolError) throw driver.poolError;
      return pool;
    },
  };
  return {
    driver,
    calls,
    connection,
    setQuery(fn) {
      queryImpl = fn;
    },
  };
}

function makeAdapter(options = {}) {
  const harness = makeHarness(options);
  const adapter = createMysqlQmsAdapter({
    settings: loadSettings(options.env),
    secretResolver: options.secretResolver ?? { resolve: async () => options.secret ?? SECRET_JSON },
    driver: harness.driver,
  });
  return { adapter, ...harness };
}

function mysqlError(code, message, errno) {
  return Object.assign(new Error(message), { code, errno });
}

/* ==================== 1. SQL 计划：单条 SELECT / 参数化 / 强制 LIMIT / 字段映射 ==================== */

test('SQL 计划：单条 SELECT、字段别名、全参数化、强制 LIMIT、调用方输入不进 SQL 文本', () => {
  const plan = buildQmsMysqlQuery({
    productNo: '3000042352',
    defectType: '宽度不良/划伤',
    batch: '26092204',
    from: '2026-01-01',
    to: '2026-11-26 23:59:59',
    limit: 20,
  });

  assert.match(plan.sql, /^SELECT /);
  assert.ok(plan.sql.includes(`FROM ${QMS_MYSQL_TABLE}`));
  assert.ok(!plan.sql.includes(';'), 'single statement only');
  assert.ok(plan.sql.trim().endsWith('LIMIT ?'));
  assert.equal(plan.limit, 20);

  const expectedColumns = [
    'ID AS recordId',
    'CREATED_TIME AS createdAt',
    'PART_NO AS productNo',
    'BATCH AS batch',
    'FAILURE_MODE AS defectType',
    'COALESCE(UNQUALIFIED_DESCRIPTION, ERROR_DESCRIPTION) AS description',
    'INSPECTION_RESULT AS inspectionResult',
    'SUPPLIER_NAME AS supplier',
    'RELEVANCE_8D_FORM_NO AS eightDFormNo',
    'RELEVANCE_REDRESS_FORM_NO AS redressFormNo',
    'BAD_AMOUNT AS badAmount',
  ];
  for (const column of expectedColumns) assert.ok(plan.sql.includes(column), `missing column ${column}`);

  const expectedValues = ['3000042352', '宽度不良/划伤', '26092204', '2026-01-01', '2026-11-26 23:59:59', 20];
  assert.deepEqual(plan.values, expectedValues);
  assert.equal((plan.sql.match(/\?/g) ?? []).length, plan.values.length);
  for (const value of expectedValues.slice(0, -1)) {
    assert.ok(!plan.sql.includes(String(value)), `value ${value} must not be interpolated into SQL`);
  }
});

test('SQL 计划：注入字符串只进 values[]，SQL 文本保持不变（含分号/注释字符时不拼入）', async () => {
  const plan = buildQmsMysqlQuery({
    productNo: INJECTION,
    defectType: INJECTION,
    batch: INJECTION,
    from: '2026-01-01',
    to: '2026-12-31',
    limit: 50,
  });
  assert.ok(!plan.sql.includes('OR 1=1'));
  assert.ok(!plan.sql.includes('DROP'));
  assert.ok(!plan.sql.includes('--'));
  assert.deepEqual(plan.values.slice(0, 3), [INJECTION, INJECTION, INJECTION]);
  assert.equal(plan.values.at(-1), 50);

  const { adapter, calls } = makeAdapter({ query: async () => [[], []] });
  await adapter.searchRecords(normalizeQmsQuery({ productNo: INJECTION, defectType: INJECTION, batch: INJECTION }));
  assert.equal(calls.queries.length, 1);
  assert.equal(calls.queries[0].sql, buildQmsMysqlQuery({
    productNo: INJECTION, defectType: INJECTION, batch: INJECTION, from: undefined, to: undefined, limit: 20,
  }).sql);
  assert.ok(!calls.queries[0].sql.includes(INJECTION));
  assert.deepEqual(calls.queries[0].values.slice(0, 3), [INJECTION, INJECTION, INJECTION]);
});

test('只读守卫：非 SELECT / 多语句 / 注释语义在触达驱动前拒绝', () => {
  for (const sql of ['DELETE FROM x', 'UPDATE x SET y=1', 'INSERT INTO x VALUES (1)', 'SELECT 1; DROP TABLE x', 'SELECT 1 -- x', 'SELECT 1 /* x */']) {
    assert.throws(() => assertReadOnlySql(sql), (error) => error instanceof QmsAdapterError
      && error.code === QMS_ERROR_CODES.WRITE_NOT_SUPPORTED);
  }
  assert.doesNotThrow(() => assertReadOnlySql('SELECT * FROM x WHERE a = ? LIMIT ?'));
});

/* ==================== 2. limit 边界 ==================== */

test('limit 边界：normalize 拒绝非法值；Adapter 对直接调用兜底为默认 20 / 上限 50', async () => {
  for (const limit of [0, -1, 51, 1.5, '20']) {
    assert.throws(() => normalizeQmsQuery({ productNo: 'P', limit }), (error) => error.code === QMS_ERROR_CODES.QUERY_INVALID);
  }
  assert.equal(normalizeQmsQuery({ productNo: 'P' }).limit, QMS_DB_DEFAULT_LIMIT);
  assert.equal(normalizeQmsQuery({ productNo: 'P', limit: 50 }).limit, QMS_DB_MAX_LIMIT);

  const cases = [[999, QMS_DB_MAX_LIMIT], [100, QMS_DB_MAX_LIMIT], [1, 1], [0, QMS_DB_DEFAULT_LIMIT], [-5, QMS_DB_DEFAULT_LIMIT], [Number.NaN, QMS_DB_DEFAULT_LIMIT], ['7', QMS_DB_DEFAULT_LIMIT]];
  for (const [requested, expected] of cases) {
    const { adapter, calls } = makeAdapter({ query: async () => [[], []] });
    await adapter.searchRecords({ productNo: 'P', limit: requested });
    assert.equal(calls.queries[0].values.at(-1), expected, `limit ${String(requested)} → ${expected}`);
    await adapter.close();
  }
});

/* ==================== 3. normalizeQmsQuery（P1-14 输入契约） ==================== */

test('normalize：productNo 规范名 + productCode 兼容别名 + batch + 时间边界归一化 + 未知字段拒绝', () => {
  const normalized = normalizeQmsQuery({
    productNo: ' 3000042352 ',
    defectType: ' 宽度不良/划伤 ',
    batch: ' 26092204 ',
    from: '2026-01-01T08:00:00Z',
    to: '2026-11-26 23:59',
    limit: 5,
  });
  assert.equal(normalized.productNo, '3000042352');
  assert.equal(normalized.defectType, '宽度不良/划伤');
  assert.equal(normalized.batch, '26092204');
  assert.equal(normalized.from, '2026-01-01 08:00:00');
  assert.equal(normalized.to, '2026-11-26 23:59:00');
  assert.equal(normalized.limit, 5);

  assert.equal(normalizeQmsQuery({ productCode: 'P-QMS-1001' }).productNo, 'P-QMS-1001');
  assert.equal(normalizeQmsQuery({ productNo: 'P', productCode: 'P' }).productNo, 'P');
  assert.throws(() => normalizeQmsQuery({ productNo: 'P', productCode: 'Q' }), (error) => error.code === QMS_ERROR_CODES.QUERY_INVALID);
  assert.throws(() => normalizeQmsQuery({}), (error) => error.code === QMS_ERROR_CODES.QUERY_INVALID);
  assert.throws(() => normalizeQmsQuery({ productNo: 'P', sql: 'DROP TABLE x' }), (error) => error.code === QMS_ERROR_CODES.QUERY_INVALID);
  assert.throws(() => normalizeQmsQuery({ productNo: 'P', from: 'not-a-date' }), (error) => error.code === QMS_ERROR_CODES.QUERY_INVALID);
  assert.throws(() => normalizeQmsQuery({ productNo: 'P', from: '2026-02-01', to: '2026-01-01' }), (error) => error.code === QMS_ERROR_CODES.QUERY_INVALID);
  assert.throws(() => normalizeQmsQuery({ productNo: `P${String.fromCharCode(0)}` }), (error) => error.code === QMS_ERROR_CODES.QUERY_INVALID);
});

/* ==================== 4. 行映射 / 空结果 / 池复用 ==================== */

test('行映射：DB 字段 → 契约字段（DECIMAL 数值、DATETIME ISO、NULL 保留）', () => {
  const item = mapQmsMysqlRow({
    recordId: 10845,
    createdAt: new Date('2026-11-10T08:00:00.000Z'),
    productNo: '3000042352',
    batch: '26092204',
    defectType: '宽度不良/划伤',
    description: '实际不良描述',
    inspectionResult: '不合格',
    supplier: '某供应商',
    eightDFormNo: '8D-2026-0001',
    redressFormNo: null,
    badAmount: '12.50',
  });
  assert.deepEqual(item, {
    recordId: '10845',
    defectType: '宽度不良/划伤',
    description: '实际不良描述',
    productNo: '3000042352',
    batch: '26092204',
    inspectionResult: '不合格',
    supplier: '某供应商',
    eightDFormNo: '8D-2026-0001',
    redressFormNo: null,
    badAmount: 12.5,
    createdAt: '2026-11-10T08:00:00.000Z',
  });
  assert.equal(mapQmsMysqlRow({ recordId: 1, description: null }).description, '');
  assert.throws(() => mapQmsMysqlRow({ productNo: 'P' }), (error) => error.code === QMS_ERROR_CODES.RESPONSE_INVALID);
  assert.throws(() => mapQmsMysqlRow(null), (error) => error.code === QMS_ERROR_CODES.RESPONSE_INVALID);
});

test('空结果不是错误；池只建一次；关闭幂等', async () => {
  const { adapter, calls } = makeAdapter({ query: async () => [[], []] });
  const first = await adapter.searchRecords({ productNo: '3000042352' });
  assert.equal(first.schemaVersion, QMS_RESULT_SCHEMA_VERSION);
  assert.deepEqual(first.items, []);
  assert.equal(first.total, 0);
  assert.equal(adapter.mode, 'mysql');
  assert.equal(adapter.state(), 'ready');
  assert.equal(calls.createPool.length, 1);
  assert.equal(calls.connections, 1);
  assert.equal(calls.released, 1);

  await adapter.searchRecords({ productNo: '3000042352', batch: '26092204' });
  assert.equal(calls.createPool.length, 1, 'second query reuses the pool');

  const second = await adapter.searchRecords({ productNo: '3000042352' });
  assert.deepEqual(second.items, []);

  await adapter.close();
  await adapter.close();
  assert.equal(calls.closed, 1);
  assert.equal(adapter.state(), 'closed');
});

test('结果形状兼容：mysql2 的 [rows, fields] 元组与 { rows } 包装都接受', async () => {
  const row = { recordId: 1, productNo: 'P', description: 'd' };
  const tuple = makeAdapter({ query: async () => [[row], []] });
  assert.equal((await tuple.adapter.searchRecords({ productNo: 'P' })).items.length, 1);

  const wrapped = makeAdapter({ query: async () => ({ rows: [row] }) });
  assert.equal((await wrapped.adapter.searchRecords({ productNo: 'P' })).items.length, 1);

  const bad = makeAdapter({ query: async () => ({ nope: true }) });
  await assert.rejects(bad.adapter.searchRecords({ productNo: 'P' }), (error) => error.code === QMS_ERROR_CODES.RESPONSE_INVALID);
});

/* ==================== 5. 查询超时 ==================== */

test('查询超时：≤10s 配置上限；超时 destroy 连接、不归还、返回 QMS_DB_QUERY_TIMEOUT', async () => {
  assert.equal(QMS_DB_MAX_QUERY_TIMEOUT_MS, 10_000);
  assert.equal(QMS_DB_DEFAULT_QUERY_TIMEOUT_MS, 8_000);
  assert.equal(loadSettings({ QMS_DB_QUERY_TIMEOUT_MS: '10000' }).queryTimeoutMs, 10_000);
  for (const bad of ['10001', '0', '-1', 'abc']) {
    assert.throws(() => loadSettings({ QMS_DB_QUERY_TIMEOUT_MS: bad }), (error) => error.code === QMS_ERROR_CODES.DB_CONFIG_INVALID);
  }

  let lateResolve;
  const { adapter, calls } = makeAdapter({
    env: { QMS_DB_QUERY_TIMEOUT_MS: '120' },
    query: () => new Promise((resolve) => {
      lateResolve = resolve;
    }),
  });
  const startedAt = Date.now();
  await assert.rejects(adapter.searchRecords({ productNo: 'P' }), (error) => {
    assert.ok(error instanceof QmsAdapterError);
    assert.equal(error.code, QMS_ERROR_CODES.DB_QUERY_TIMEOUT);
    assert.equal(error.details.timeoutMs, 120);
    return true;
  });
  assert.ok(Date.now() - startedAt < 3_000);
  assert.equal(calls.destroyed, 1, 'timed-out connection is destroyed');
  assert.equal(calls.released, 0);
  // 迟到的查询完成被吞掉（无 unhandledRejection / 不产生第二次结果）。
  lateResolve([[], []]);
  await new Promise((resolve) => setTimeout(resolve, 20));
});

test('取连接超时同样纳入查询超时预算', async () => {
  const { adapter } = makeAdapter({ env: { QMS_DB_QUERY_TIMEOUT_MS: '100' }, getConnectionHangs: true });
  await assert.rejects(adapter.searchRecords({ productNo: 'P' }), (error) => error.code === QMS_ERROR_CODES.DB_QUERY_TIMEOUT);
});

/* ==================== 6. 连接 / 认证 / SQL 失败（原始 message 不转发） ==================== */

test('建池连接失败 → QMS_DB_CONNECT_FAILED，且可重试（不缓存失败态为成功）', async () => {
  const { adapter, calls, driver } = makeAdapter({
    poolError: mysqlError('ECONNREFUSED', `connect ECONNREFUSED ${SECRET_PAYLOAD.host}:3306 (password ${SECRET_PASSWORD})`),
  });
  await assert.rejects(adapter.searchRecords({ productNo: 'P' }), (error) => {
    assert.equal(error.code, QMS_ERROR_CODES.DB_CONNECT_FAILED);
    assert.equal(error.details.mysqlCode, 'ECONNREFUSED');
    assert.ok(!error.message.includes(SECRET_PASSWORD));
    assert.ok(!JSON.stringify(error.details).includes(SECRET_PASSWORD));
    return true;
  });
  assert.equal(adapter.state(), 'failed');

  // 驱动恢复后重试成功（失败不降级 mock、不伪造结果）。
  driver.poolError = null;
  const result = await adapter.searchRecords({ productNo: 'P' });
  assert.deepEqual(result.items, []);
  assert.equal(adapter.state(), 'ready');
  assert.equal(calls.createPool.length, 2);
});

test('认证失败（MySQL 1045）→ QMS_SOURCE_AUTH_FAILED，不降级 mock、不回显密码', async () => {
  const { adapter } = makeAdapter({
    poolError: mysqlError('ER_ACCESS_DENIED_ERROR', `Access denied for user 'eaagp_ro' using password: YES (${SECRET_PASSWORD})`, 1045),
  });
  await assert.rejects(adapter.searchRecords({ productNo: 'P' }), (error) => {
    assert.equal(error.code, QMS_ERROR_CODES.SOURCE_AUTH_FAILED);
    assert.equal(error.details.stage, 'connect');
    assert.equal(error.details.mysqlCode, 'ER_ACCESS_DENIED_ERROR');
    assert.ok(!error.message.includes('Access denied'));
    assert.ok(!error.message.includes(SECRET_PASSWORD));
    return true;
  });
});

test('取连接失败 / SQL 执行失败 → 稳定域内码，原始 message 与 SQL 不外泄', async () => {
  const connectFailure = makeAdapter({ connectionError: mysqlError('PROTOCOL_CONNECTION_LOST', 'Connection lost while querying (secret)') });
  await assert.rejects(connectFailure.adapter.searchRecords({ productNo: 'P' }), (error) => {
    assert.equal(error.code, QMS_ERROR_CODES.DB_CONNECT_FAILED);
    assert.ok(!error.message.includes('Connection lost'));
    return true;
  });

  const queryFailure = makeAdapter({
    query: async () => {
      throw mysqlError('ER_NO_SUCH_TABLE', `Table '${QMS_MYSQL_TABLE}' doesn't exist (${SECRET_PASSWORD})`, 1146);
    },
  });
  await assert.rejects(queryFailure.adapter.searchRecords({ productNo: 'P' }), (error) => {
    assert.equal(error.code, QMS_ERROR_CODES.DB_QUERY_FAILED);
    assert.equal(error.details.stage, 'read');
    assert.equal(error.details.mysqlCode, 'ER_NO_SUCH_TABLE');
    assert.ok(!error.message.includes('Table'));
    assert.ok(!error.message.includes(SECRET_PASSWORD));
    assert.ok(!JSON.stringify(error).includes(SECRET_PASSWORD));
    return true;
  });
  assert.equal(mysqlErrorCodeOf(mysqlError('ER_NO_SUCH_TABLE', 'x', 1146)), 'ER_NO_SUCH_TABLE');
  assert.equal(mysqlErrorCodeOf({ errno: 1146 }), 'ERRNO_1146');
  assert.equal(mysqlErrorCodeOf(new Error('plain')), null);
  assert.equal(mapMysqlError(mysqlError('ER_BAD_DB_ERROR', 'x'), 'connect').code, QMS_ERROR_CODES.DB_CONFIG_INVALID);
});

/* ==================== 7. 密码不泄漏 ==================== */

test('密码不泄漏：错误/配置视图/日志视图不含密码；明文 env 拒绝', async () => {
  const { adapter, calls } = makeAdapter({ query: async () => [[], []] });
  await adapter.searchRecords({ productNo: 'P' });

  // 驱动必须收到口令（连接所需），但 Adapter 自身暴露面不得包含它。
  assert.equal(calls.createPool[0].password, SECRET_PASSWORD);
  const configView = adapter.configView();
  assert.equal(configView.secretRef, 'env:QMS_MYSQL_JSON');
  assert.equal(configView.driver, 'mysql2');
  assert.equal(configView.readOnly, true);
  assert.ok(!JSON.stringify(configView).includes(SECRET_PASSWORD));
  assert.ok(!JSON.stringify(adapter.settings).includes(SECRET_PASSWORD), 'settings only holds the SecretRef');
  assert.ok(!JSON.stringify(qmsMysqlConfigView(adapter.settings)).includes(SECRET_PASSWORD));

  assert.throws(
    () => createQmsAdapterFromEnv({ QMS_DB_MODE: 'mysql', QMS_MYSQL_PASSWORD: SECRET_PASSWORD }),
    (error) => error.code === QMS_ERROR_CODES.DB_CONFIG_INVALID && !error.message.includes(SECRET_PASSWORD),
  );
  assert.throws(
    () => createQmsAdapterFromEnv({ QMS_DB_MODE: 'mysql', QMS_MYSQL_SECRET: `eaagp_ro:${SECRET_PASSWORD}@10.0.6.179/lcmysql` }),
    (error) => error.code === QMS_ERROR_CODES.DB_CONFIG_INVALID && !error.message.includes(SECRET_PASSWORD),
  );
  assert.throws(
    () => parseQmsMysqlCredential(JSON.stringify({ ...SECRET_PAYLOAD, password: '' })),
    (error) => error.code === QMS_ERROR_CODES.DB_CONFIG_INVALID && !error.message.includes(SECRET_PASSWORD),
  );
  assert.throws(() => parseQmsSecretRef('plaintext'), (error) => error.code === QMS_ERROR_CODES.DB_CONFIG_INVALID);
});

/* ==================== 8. SecretRef 与配置默认值 ==================== */

test('配置默认值：SecretRef 默认 /run/secrets/qms-mysql.json；池/超时默认值；只读视图', () => {
  const settings = loadQmsMysqlSettings({});
  assert.deepEqual(settings.secretRef, { scheme: 'file', name: '/run/secrets/qms-mysql.json' });
  assert.equal(QMS_MYSQL_DEFAULT_SECRET_REF, 'file:/run/secrets/qms-mysql.json');
  assert.equal(settings.poolMax, QMS_DB_DEFAULT_POOL_MAX);
  assert.equal(settings.connectTimeoutMs, QMS_DB_DEFAULT_CONNECT_TIMEOUT_MS);
  assert.equal(settings.queryTimeoutMs, QMS_DB_DEFAULT_QUERY_TIMEOUT_MS);
  assert.equal(settings.defaultLimit, QMS_DB_DEFAULT_LIMIT);
  assert.equal(settings.maxLimit, QMS_DB_MAX_LIMIT);
  assert.equal(settings.hostOverride, null);

  const overridden = loadSettings({ QMS_MYSQL_HOST: '10.0.6.180', QMS_MYSQL_PORT: '3307', QMS_MYSQL_DATABASE: 'lcmysql_ro', QMS_DB_POOL_MAX: '2' });
  assert.equal(overridden.hostOverride, '10.0.6.180');
  assert.equal(overridden.portOverride, 3307);
  assert.equal(overridden.databaseOverride, 'lcmysql_ro');
  assert.equal(overridden.poolMax, 2);
  assert.throws(() => loadSettings({ QMS_MYSQL_HOST: 'user:pass@host' }), (error) => error.code === QMS_ERROR_CODES.DB_CONFIG_INVALID);
  assert.throws(() => loadSettings({ QMS_MYSQL_PORT: '70000' }), (error) => error.code === QMS_ERROR_CODES.DB_CONFIG_INVALID);
  assert.throws(() => loadSettings({ QMS_DB_POOL_MAX: '0' }), (error) => error.code === QMS_ERROR_CODES.DB_CONFIG_INVALID);
});

test('SecretRef file: 读取 JSON（host/port/database/user/password）；缺字段/缺文件 → QMS_DB_CONFIG_INVALID', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'eaagp-qms-mysql-'));
  try {
    const secretPath = join(dir, 'qms-mysql.json');
    await writeFile(secretPath, JSON.stringify(SECRET_PAYLOAD), 'utf8');
    const env = { QMS_DB_MODE: 'mysql', QMS_MYSQL_SECRET: `file:${secretPath}` };
    const settings = loadQmsMysqlSettings(env);
    assert.equal(settings.secretRef.scheme, 'file');
    assert.equal(settings.secretRef.name, secretPath);

    const raw = await createQmsSecretResolver({ env, baseDir: dir }).resolve(settings.secretRef);
    const credential = parseQmsMysqlCredential(raw, settings);
    assert.equal(credential.host, SECRET_PAYLOAD.host);
    assert.equal(credential.port, 3306);
    assert.equal(credential.database, 'lcmysql');
    assert.equal(credential.user, 'eaagp_ro');
    assert.equal(credential.password, SECRET_PASSWORD);

    // 非敏感覆盖优先于 SecretRef payload。
    const overridden = parseQmsMysqlCredential(raw, { hostOverride: '127.0.0.1', portOverride: 3307, databaseOverride: 'lcmysql_ro' });
    assert.deepEqual([overridden.host, overridden.port, overridden.database], ['127.0.0.1', 3307, 'lcmysql_ro']);

    // 缺字段（port 为字符串数字可接受；password 缺失/null 拒绝）。
    assert.throws(
      () => parseQmsMysqlCredential(JSON.stringify({ host: 'h', port: 3306, database: 'd', user: 'u' })),
      (error) => error.code === QMS_ERROR_CODES.DB_CONFIG_INVALID
        && error.message.includes('"password"')
        && !error.message.includes(SECRET_PASSWORD),
    );
    assert.equal(parseQmsMysqlCredential(JSON.stringify({ ...SECRET_PAYLOAD, port: '3306' })).port, 3306);
    assert.throws(() => parseQmsMysqlCredential('not json'), (error) => error.code === QMS_ERROR_CODES.DB_CONFIG_INVALID);

    const missing = createQmsSecretResolver({ env, baseDir: dir });
    await assert.rejects(
      missing.resolve({ scheme: 'file', name: join(dir, 'absent.json') }),
      (error) => error.code === QMS_ERROR_CODES.DB_CONFIG_INVALID,
    );
    await assert.rejects(
      createQmsSecretResolver({ env: {}, baseDir: dir }).resolve({ scheme: 'env', name: 'QMS_MYSQL_JSON_NOT_SET' }),
      (error) => error.code === QMS_ERROR_CODES.DB_CONFIG_INVALID,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/* ==================== 9. 模式选择 / 历史模式 ==================== */

test('QMS_DB_MODE：默认 mock；mysql 懒建池（构造不联网/不读盘）；未知值 fail-closed；历史 qms 退役', async () => {
  assert.equal(createQmsAdapterFromEnv({}).mode, 'mock');
  assert.equal(createQmsAdapterFromEnv({ QMS_DB_MODE: 'mock' }).mode, 'mock');
  assert.equal(createQmsAdapterFromEnv({ QMS_ADAPTER_MODE: 'mock' }).mode, 'mock');

  const mysqlAdapter = createQmsAdapterFromEnv({ QMS_DB_MODE: 'mysql', QMS_MYSQL_SECRET: 'env:QMS_MYSQL_JSON' });
  assert.equal(mysqlAdapter.mode, 'mysql');
  assert.equal(mysqlAdapter.state(), 'uninitialized', 'construction must not connect or read the secret');
  assert.equal(mysqlAdapter.configView().mode, 'mysql');
  await mysqlAdapter.close();
  assert.equal(mysqlAdapter.state(), 'closed');

  assert.throws(() => createQmsAdapterFromEnv({ QMS_DB_MODE: 'oracle-db' }), (error) => error.code === QMS_ERROR_CODES.ADAPTER_NOT_CONFIGURED);
  assert.throws(() => createQmsAdapterFromEnv({ QMS_ADAPTER_MODE: 'qms' }), (error) => error.code === QMS_ERROR_CODES.ADAPTER_NOT_CONFIGURED);
  assert.throws(() => createQmsAdapterFromEnv({ QMS_ADAPTER_MODE: 'real' }), (error) => error.code === QMS_ERROR_CODES.ADAPTER_NOT_CONFIGURED);
});

/* ==================== 10. 现有 MCP server 接入（名称/schema/permissionRef 不变） ==================== */

test('MCP server 接入：工具名/permissionRef 不变；schema 暴露 productNo/batch；adapterMode=mysql 由 Adapter 决定', async () => {
  const content = buildQmsToolV2Content();
  const binding = {
    assetId: QMS_TOOL_ID,
    assetVersionId: `${QMS_TOOL_ID}@1.0.0`,
    version: '1.0.0',
    tenantId: 'tenant-a',
    contentDigest: `sha256:${'a'.repeat(64)}`,
    contractDigest: `sha256:${'b'.repeat(64)}`,
    lifecycleState: 'PUBLISHED',
    content,
  };
  const { adapter, calls } = makeAdapter({ query: async () => [[], []] });
  const server = createQmsMcpServer({ db: { query: async () => ({ rows: [] }) }, binding, adapter });
  const listing = server.listTools()[0];
  assert.equal(listing.name, QMS_TOOL_NAME);
  assert.equal(listing.name, content.runtimeToolName);
  assert.equal(listing._meta.permissionRef, QMS_PERMISSION_REF);
  assert.equal(listing._meta.namespace, 'qms');
  assert.equal(listing._meta.toolAssetId, QMS_TOOL_ID);
  assert.equal(listing._meta.contentDigest, binding.contentDigest);
  assert.deepEqual(listing.inputSchema.anyOf, [{ required: ['productNo'] }, { required: ['productCode'] }]);
  assert.ok(listing.inputSchema.properties.productNo);
  assert.ok(listing.inputSchema.properties.batch);
  assert.equal(listing.inputSchema.properties.limit.default, 20);
  assert.equal(listing.inputSchema.properties.limit.maximum, 50);
  assert.equal(listing.inputSchema.properties.productCode.deprecated, true);
  assert.equal(listing.annotations.readOnlyHint, true);

  // server.close() 必须关闭真实 Adapter（不泄漏池）。
  await server.close();
  assert.equal(adapter.state(), 'closed');
  assert.equal(calls.closed, 0, 'pool was never created (no query executed)');
});

test('mock Adapter 仍满足 P1-2 回归契约（productCode 旧名、v1 schemaVersion、fixture 过滤）', async () => {
  const mock = createMockQmsAdapter();
  assert.equal(mock.mode, 'mock');
  const legacy = await mock.searchRecords({ productCode: 'P-QMS-1001', limit: 1 });
  assert.equal(legacy.schemaVersion, 'eaagp.qms-quality-records/v1');
  assert.equal(legacy.items.length, 1);
  assert.equal(legacy.items[0].productNo, 'P-QMS-1001');

  const byBatch = await mock.searchRecords({ productNo: 'P-QMS-1001', batch: '26092204' });
  assert.equal(byBatch.items.length, 1);
  assert.equal(byBatch.items[0].batch, '26092204');

  const empty = await mock.searchRecords({ productNo: 'NOPE' });
  assert.equal(empty.total, 0);
  assert.deepEqual(empty.items, []);
  assert.equal(mock.calls, 3);
});
