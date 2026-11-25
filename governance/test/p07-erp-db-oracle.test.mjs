// P0-7（task-76）：Oracle 直连后端（ERP_BACKEND=oracle-db）—— fake oracledb 单测。
//
// 说明（诚实性）：
//   - 本文件**不连接真实 Oracle**：所有查询都走注入的 fake oracledb 驱动；
//   - 真实 SQL 只读验证见 `docs/ops/p0-7-deploy-runbook.md` 与 task-76 报告（服务器 sqlplus）；
//   - 真实 UPDATE 未执行（NOT RUN；生产写由 Manager 在窗口内协调）。
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  buildInventorySql,
  checkKittingByWorkOrder,
  createErpAdapter,
  createOracleErpDataSource,
  ERP_DB_KITTING_SQL,
  ERP_DB_MATERIALS_SQL,
  ERP_DB_SQL_CATALOG,
  ERP_DB_UPDATE_STATUS_SQL,
  ERP_DB_WORK_ORDER_SQL,
  ERP_ERROR_CODES,
  ErpError,
  loadErpBackendSettings,
  loadErpDbSettings,
  parseErpBackend,
  parseOracleCredentialPayload,
} from '../src/integrations/erp-index.ts';
import { createAllowAuthorizer } from './fixtures/erp-pdp.mjs';

const ACTOR = { subjectId: 'u-kitting-db', kind: 'human', tenantId: 'tenant-a', roles: ['kitting-operator'] };
const DB_PASSWORD = 'fake-oracle-password-not-a-real-credential';
const CONNECT_STRING = '192.168.1.246:1521/topprod';
const LIB_DIR = '/opt/oracle/instantclient_19_28';

const DB_SETTINGS = Object.freeze({
  connectString: CONNECT_STRING,
  user: 'LCCS',
  password: { scheme: 'env', name: 'ERP_DB_PASSWORD_VALUE' },
  clientLibDir: LIB_DIR,
  poolMin: 1,
  poolMax: 4,
  poolTimeoutSeconds: 60,
  queueTimeoutMs: 15_000,
  queryTimeoutMs: 15_000,
});

const SECRET_RESOLVER = Object.freeze({ resolve: async () => DB_PASSWORD });

/** 最小 fake oracledb（记录 init/createPool/execute/close 调用）。 */
function createFakeOracle(options = {}) {
  const calls = { init: [], createPool: [], execute: [], connectionClose: 0, poolClose: 0 };
  const connection = {
    callTimeout: 0,
    async execute(sql, binds, execOptions) {
      calls.execute.push({ sql, binds, execOptions });
      if (options.executeError) throw options.executeError;
      return options.execute ? await options.execute({ sql, binds, execOptions }) : { rows: [] };
    },
    async close() {
      calls.connectionClose += 1;
    },
  };
  const pool = {
    async getConnection() {
      if (options.connectionError) throw options.connectionError;
      return connection;
    },
    async close(drainTime) {
      calls.poolClose += 1;
      calls.drainTime = drainTime;
    },
  };
  const driver = {
    OUT_FORMAT_OBJECT: 4002,
    initOracleClient(initOptions) {
      calls.init.push(initOptions);
      if (options.initError) throw options.initError;
    },
    async createPool(poolOptions) {
      calls.createPool.push(poolOptions);
      if (options.poolError) throw options.poolError;
      return pool;
    },
  };
  return { driver, calls };
}

const WORK_ORDER_ROW = {
  SFB01: 'AEMF-21120001',
  SFB02: 1,
  SFB04: '2',
  SFB05: 'FG-AEMF-2112',
  SFB07: 'A',
  SFB08: 100,
  SFB13: new Date('2026-12-01T00:00:00.000Z'),
  SFB22: 'SO-2112-01',
  SFB221: 1,
  SFB23: 'Y',
  SFB102: 'L1',
  SFBACTI: 'Y',
};

function realSettings(overrides = {}) {
  return {
    mode: 'real',
    tenantId: 'tenant-a',
    timeoutMs: 5_000,
    retry: { maxRetries: 0, baseDelayMs: 1 },
    rateLimit: { maxRequests: 100, windowMs: 1_000 },
    requireWriteApproval: false,
    ...overrides,
  };
}

function oracleAdapter(options = {}) {
  const fake = options.fake ?? createFakeOracle(options.oracleOptions);
  const adapter = createErpAdapter({
    env: options.env ?? {},
    settings: realSettings(options.settings),
    backend: 'oracle-db',
    dbSettings: options.dbSettings ?? DB_SETTINGS,
    oracleDriver: fake.driver,
    secretResolver: options.secretResolver ?? SECRET_RESOLVER,
    authorizer: options.authorizer ?? createAllowAuthorizer(),
    nodeEnv: 'test',
    // task-83：本文件保留 task-76 的 Oracle UPDATE 路径覆盖；SSH 程序写见 p07-erp-ssh-program.test.mjs。
    writeBackend: 'db-update',
  });
  return { adapter, fake };
}

function toolError(result) {
  return result.structuredContent.error;
}

/* ==================== 1) 配置 / 后端选择 ==================== */

test('后端配置：默认兼容、显式 oracle-db、拼写错误 fail-closed、模式必须自洽', () => {
  assert.deepEqual(
    { backend: loadErpBackendSettings({}).backend, source: loadErpBackendSettings({}).source },
    { backend: 'mock', source: 'default' },
  );
  const explicit = loadErpBackendSettings({
    ERP_BACKEND: 'oracle-db',
    ERP_DB_CONNECT_STRING: CONNECT_STRING,
    ERP_DB_USER: 'LCCS',
    ERP_DB_PASSWORD_SECRET: 'file:/run/secrets/erp-oracle.json',
  });
  assert.equal(explicit.backend, 'oracle-db');
  assert.equal(explicit.source, 'explicit');
  assert.equal(explicit.db.connectString, CONNECT_STRING);
  assert.equal(explicit.db.password.scheme, 'file');
  // Instant Client 未显式给出时使用服务器默认安装路径（thick 必需）。
  assert.equal(explicit.db.clientLibDir, '/opt/oracle/instantclient_19_28');

  assert.equal(parseErpBackend('Oracle-DB'), 'oracle-db');
  assert.equal(parseErpBackend('  mock '), 'mock');
  assert.throws(() => parseErpBackend('orcale-db'), (error) => error.code === ERP_ERROR_CODES.CONFIG_INVALID);

  // mock 模式绝不能连真后端。
  assert.throws(
    () => createErpAdapter({ env: { ERP_BACKEND: 'oracle-db' }, nodeEnv: 'test' }),
    (error) => error.code === ERP_ERROR_CODES.CONFIG_INVALID && /requires ERP_ADAPTER_MODE=real/.test(error.message),
  );
  // real 模式不能冒充 mock。
  assert.throws(
    () => createErpAdapter({ env: { ERP_ADAPTER_MODE: 'real', ERP_BACKEND: 'mock' }, nodeEnv: 'test' }),
    (error) => error.code === ERP_ERROR_CODES.CONFIG_INVALID && /cannot run in real mode/.test(error.message),
  );
  // real + 未显式后端保持 legacy HTTP 语义（仍要求 baseUrl）。
  assert.throws(
    () => createErpAdapter({ env: { ERP_ADAPTER_MODE: 'real' }, nodeEnv: 'test' }),
    (error) => error.code === ERP_ERROR_CODES.CONFIG_INVALID && /ERP_BASE_URL/.test(error.message),
  );
  // real + oracle-db 不要求 HTTP baseUrl/auth。
  const { adapter } = oracleAdapter();
  assert.equal(adapter.mode, 'real');
  assert.equal(adapter.backend, 'oracle-db');
});

test('Oracle 配置安全：明文凭证拒绝、SecretRef 必填、connect string 不含内嵌凭证', () => {
  assert.throws(
    () => loadErpDbSettings({ ERP_DB_PASSWORD: DB_PASSWORD }),
    (error) => error.code === ERP_ERROR_CODES.DB_CONFIG_INVALID && /plaintext ERP_DB_PASSWORD/.test(error.message),
  );
  assert.throws(
    () => loadErpDbSettings({ ERP_DB_PASSWORD_SECRET: DB_PASSWORD }),
    (error) => error.code === ERP_ERROR_CODES.DB_CONFIG_INVALID && /SecretRef/.test(error.message),
  );
  assert.throws(
    () => loadErpDbSettings({ ERP_DB_CONNECT_STRING: 'LCCS/lccs@192.168.1.246:1521/topprod' }),
    (error) => error.code === ERP_ERROR_CODES.DB_CONFIG_INVALID && !error.message.includes('lccs'),
  );
  // oracle-db 缺 connectString/user/secret → fail-closed。
  const empty = loadErpDbSettings({ ERP_BACKEND: 'oracle-db' });
  assert.throws(
    () => createErpAdapter({
      env: { ERP_BACKEND: 'oracle-db' },
      settings: { mode: 'real' },
      backend: 'oracle-db',
      dbSettings: empty,
      nodeEnv: 'test',
    }),
    (error) => error.code === ERP_ERROR_CODES.DB_CONFIG_INVALID && /ERP_DB_CONNECT_STRING/.test(error.message),
  );
  // 配置视图只有引用名，不含口令。
  const { adapter, fake } = oracleAdapter();
  const view = JSON.stringify(adapter.configView);
  assert.equal(view.includes(DB_PASSWORD), false);
  assert.equal(adapter.configView.backend, 'oracle-db');
  assert.equal(adapter.configView.db.passwordRef, 'env:ERP_DB_PASSWORD_VALUE');
  assert.equal(adapter.configView.db.thick, true);
  assert.equal(adapter.source, `oracle-db:${CONNECT_STRING}`);
  assert.equal(fake.calls.init.length, 0, 'adapter construction must not connect (lazy pool)');
});

test('SecretRef 负载：纯密码 / JSON {user,password} / user 一致性（错误不含口令）', () => {
  assert.deepEqual(parseOracleCredentialPayload(DB_PASSWORD, 'LCCS'), { user: 'LCCS', password: DB_PASSWORD });
  assert.deepEqual(
    parseOracleCredentialPayload(JSON.stringify({ user: 'LCCS', password: DB_PASSWORD }), 'LCCS'),
    { user: 'LCCS', password: DB_PASSWORD },
  );
  // user 只来自 secret（ERP_DB_USER 未设置）。
  assert.equal(parseOracleCredentialPayload(JSON.stringify({ user: 'LCCS', password: 'p' }), null).user, 'LCCS');
  assert.throws(
    () => parseOracleCredentialPayload(JSON.stringify({ user: 'OTHER', password: DB_PASSWORD }), 'LCCS'),
    (error) => error.code === ERP_ERROR_CODES.DB_CONFIG_INVALID && !error.message.includes(DB_PASSWORD),
  );
  assert.throws(
    () => parseOracleCredentialPayload(JSON.stringify({ user: 'LCCS' }), 'LCCS'),
    (error) => error.code === ERP_ERROR_CODES.DB_CONFIG_INVALID && /password/.test(error.message),
  );
  assert.throws(
    () => parseOracleCredentialPayload('{not-json', 'LCCS'),
    (error) => error.code === ERP_ERROR_CODES.DB_CONFIG_INVALID,
  );
});

/* ==================== 2) SQL 中央映射 ==================== */

test('SQL 契约：唯一 UPDATE、只读 SELECT、绑定参数、无值拼接', () => {
  const writes = ERP_DB_SQL_CATALOG.filter((entry) => entry.kind === 'write');
  assert.equal(writes.length, 1);
  assert.equal(writes[0].sql, ERP_DB_UPDATE_STATUS_SQL);
  assert.match(ERP_DB_UPDATE_STATUS_SQL, /^UPDATE sfb_file SET sfb04 = '4' WHERE sfb01 = :workOrderNo AND sfb04 IN \('1', '2', '3'\)$/);
  assert.equal(/\$\{|\+/.test(ERP_DB_UPDATE_STATUS_SQL), false, 'UPDATE must not interpolate values');
  for (const entry of ERP_DB_SQL_CATALOG) {
    if (entry.kind === 'read') assert.match(entry.sql, /^SELECT /, `${entry.id} must be read-only SELECT`);
  }
  // 只读 SQL 绑定参数名固定。
  assert.match(ERP_DB_WORK_ORDER_SQL, /WHERE sfb01 = :workOrderNo$/);
  assert.match(ERP_DB_MATERIALS_SQL, /WHERE sfa01 = :workOrderNo/);
  assert.match(ERP_DB_KITTING_SQL, /s\.sfa01 = :workOrderNo/);
  assert.match(ERP_DB_KITTING_SQL, /i\.img23 = 'Y'/);
  assert.match(ERP_DB_KITTING_SQL, /s\.sfa30 IS NULL OR i\.img02 = s\.sfa30/);

  const inventory = buildInventorySql(['M-1', 'M-2'], 'W1');
  assert.equal(inventory.binds.material0, 'M-1');
  assert.equal(inventory.binds.material1, 'M-2');
  assert.equal(inventory.binds.warehouse, 'W1');
  assert.equal(inventory.sql.includes('M-1'), false, 'material codes must only travel as binds');
  assert.match(inventory.sql, /img01 IN \(:material0, :material1\)/);
  assert.match(inventory.sql, /img23 = 'Y'/);
  assert.equal(buildInventorySql(['M-1']).binds.warehouse, undefined);

  // 禁止第二处 UPDATE 语句（源码级）：erp-db-*.ts 中只有 SQL 模块含 `UPDATE sfb_file`。
  const dir = fileURLToPath(new URL('../src/integrations/', import.meta.url));
  const dbFiles = readdirSync(dir).filter((name) => name.startsWith('erp-db-') && name.endsWith('.ts'));
  const updateStatements = dbFiles.flatMap((name) => {
    const text = readFileSync(new URL(`../src/integrations/${name}`, import.meta.url), 'utf8');
    return [...text.matchAll(/UPDATE sfb_file/g)].map(() => name);
  });
  assert.deepEqual(updateStatements, ['erp-db-sql.ts']);
});

/* ==================== 3) 读工具 + 规范化 ==================== */

test('读工具（fake oracledb）：thick init/连接池一次、绑定参数、NUMBER/DATE 规范化', async () => {
  const fake = createFakeOracle({
    execute: ({ sql }) => {
      if (sql === ERP_DB_WORK_ORDER_SQL) return { rows: [WORK_ORDER_ROW] };
      if (sql === ERP_DB_MATERIALS_SQL) {
        return {
          rows: [
            { SFA01: 'AEMF-21120001', SFA03: 'M-1', SFA04: 10, SFA05: 10, SFA06: 0, SFA07: 2, SFA25: 10, SFA30: 'W1', SFAACTI: 'Y' },
            { SFA01: 'AEMF-21120001', SFA03: 'M-2', SFA04: 5, SFA05: 5, SFA06: 0, SFA07: null, SFA25: 5, SFA30: null, SFAACTI: 'Y' },
          ],
        };
      }
      return { rows: [] };
    },
  });
  const { adapter } = oracleAdapter({ fake });

  const workOrder = await adapter.callTool('erp.query_work_order', { workOrderNo: 'AEMF-21120001' }, { actor: ACTOR });
  assert.equal(workOrder.isError, false, JSON.stringify(workOrder.structuredContent));
  assert.equal(workOrder.structuredContent.adapterMode, 'real');
  assert.equal(workOrder.structuredContent.fixture, null);
  assert.deepEqual(workOrder.structuredContent.workOrder, {
    workOrderNo: 'AEMF-21120001',
    type: '1',
    status: '2',
    productCode: 'FG-AEMF-2112',
    version: 'A',
    qty: 100,
    plannedStart: '2026-12-01T00:00:00.000Z',
    sourceOrderNo: 'SO-2112-01',
    sourceOrderLine: '1',
    materialListGenerated: true,
    line: 'L1',
  });

  const materials = await adapter.callTool('erp.query_work_order_materials', { workOrderNo: 'AEMF-21120001' }, { actor: ACTOR });
  assert.equal(materials.isError, false, JSON.stringify(materials.structuredContent));
  assert.deepEqual(materials.structuredContent.lines[0], {
    workOrderNo: 'AEMF-21120001',
    materialCode: 'M-1',
    originalQty: 10,
    requiredQty: 10,
    issuedQty: 0,
    owedQty: 2,
    unpreparedQty: 10,
    warehouse: 'W1',
  });
  assert.equal(materials.structuredContent.lines[1].owedQty, null);

  // thick init + pool 只发生一次（两次工具调用复用）。
  assert.deepEqual(fake.calls.init, [{ libDir: LIB_DIR }]);
  assert.equal(fake.calls.createPool.length, 1);
  assert.equal(fake.calls.createPool[0].user, 'LCCS');
  assert.equal(fake.calls.createPool[0].password, DB_PASSWORD);
  assert.equal(fake.calls.createPool[0].connectString, CONNECT_STRING);
  assert.equal(fake.calls.createPool[0].poolMin, 1);
  assert.equal(fake.calls.createPool[0].poolMax, 4);

  // 绑定参数 + 只读（autoCommit=false）+ OUT_FORMAT_OBJECT。
  const workOrderExec = fake.calls.execute.find((call) => call.sql === ERP_DB_WORK_ORDER_SQL);
  assert.deepEqual(workOrderExec.binds, { workOrderNo: 'AEMF-21120001' });
  assert.equal(workOrderExec.execOptions.autoCommit, false);
  assert.equal(workOrderExec.execOptions.outFormat, 4002);
  // 输出/审计/错误不泄漏口令。
  assert.equal(JSON.stringify(workOrder.structuredContent).includes(DB_PASSWORD), false);
  await adapter.close();
  assert.equal(fake.calls.poolClose, 1);
});

test('库存工具（fake oracledb）：绑定多个料件 + 仓库；仅 img23=Y 参与可用量', async () => {
  const fake = createFakeOracle({
    execute: ({ sql, binds }) => {
      assert.match(sql, /FROM img_file/);
      assert.match(sql, /img23 = 'Y'/);
      return {
        rows: [
          { IMG01: 'M-1', IMG02: 'W1', IMG03: '01', IMG04: 'LOT-A', IMG10: 60, IMG23: 'Y' },
          { IMG01: 'M-1', IMG02: 'W1', IMG03: '02', IMG04: 'LOT-B', IMG10: 40, IMG23: 'Y' },
          { IMG01: 'M-2', IMG02: 'W1', IMG03: '01', IMG04: 'LOT-C', IMG10: 7, IMG23: 'N' },
          { IMG01: 'M-2', IMG02: 'W2', IMG03: '01', IMG04: 'LOT-D', IMG10: 30, IMG23: 'Y' },
        ].filter((row) => binds.warehouse === undefined || row.IMG02 === binds.warehouse),
      };
    },
  });
  const { adapter } = oracleAdapter({ fake });

  const all = await adapter.callTool('erp.query_inventory_availability', { materialCodes: ['M-1', 'M-2'] }, { actor: ACTOR });
  assert.equal(all.isError, false, JSON.stringify(all.structuredContent));
  assert.deepEqual(all.structuredContent.items, [
    { materialCode: 'M-1', availableQty: 100, warehouse: null, rowCount: 2, warehouses: ['W1'] },
    { materialCode: 'M-2', availableQty: 30, warehouse: null, rowCount: 1, warehouses: ['W2'] },
  ]);
  const inventoryExec = fake.calls.execute.find((call) => /FROM img_file/.test(call.sql));
  assert.deepEqual(inventoryExec.binds, { material0: 'M-1', material1: 'M-2' });

  const w1 = await adapter.callTool('erp.query_inventory_availability', { materialCodes: ['M-1', 'M-2'], warehouse: 'W1' }, { actor: ACTOR });
  assert.deepEqual(w1.structuredContent.items, [
    { materialCode: 'M-1', availableQty: 100, warehouse: 'W1', rowCount: 2, warehouses: ['W1'] },
  ]);
  const whExec = fake.calls.execute.filter((call) => /FROM img_file/.test(call.sql)).at(-1);
  assert.deepEqual(whExec.binds, { material0: 'M-1', material1: 'M-2', warehouse: 'W1' });
  await adapter.close();
});

/* ==================== 4) 齐套 SQL（按工单号） ==================== */

function kittingRows(spec) {
  return spec.map(([materialCode, requiredQty, availableQty, warehouse = null, acti = 'Y']) => ({
    SFA03: materialCode,
    SFA05: requiredQty,
    SFA30: warehouse,
    SFAACTI: acti,
    AVAILABLE_QTY: availableQty,
  }));
}

function kittingSource(rows) {
  const fake = createFakeOracle({ execute: () => ({ rows }) });
  return createOracleErpDataSource({ settings: DB_SETTINGS, secretResolver: SECRET_RESOLVER, driver: fake.driver });
}

test('eaagp.check_kitting(workOrderNo)：全齐 / 4 条缺料（fake 数据，仅结构证据）', async () => {
  // 形状仿真实样例（AEMF-21120001 = 10 行全齐；AEMF-21120022 = 6 行缺 4）——真实值由服务器 sqlplus 验证。
  const kitted = await checkKittingByWorkOrder(kittingSource(kittingRows([
    ['1108-124410050', 10, 100, 'W1'],
    ['1201-101000011', 20, 20, null],
  ])), 'AEMF-21120001');
  assert.equal(kitted.kitted, true);
  assert.deepEqual(kitted.shortages, []);
  assert.equal(kitted.lines.length, 2);

  const shortSource = kittingSource(kittingRows([
    ['1108-124410050', 10, 4, null],
    ['1201-101000011', 5, 0, 'W1'],
    ['01-5-006-0802031', 3, 1, null],
    ['01-5-013-0000001', 8, 6, null],
    ['M-FULL-1', 1, 1, null],
    ['M-FULL-2', 2, 5, null],
  ]));
  const short = await checkKittingByWorkOrder(shortSource, 'AEMF-21120022');
  assert.equal(short.kitted, false);
  assert.equal(short.shortages.length, 4);
  assert.deepEqual(short.shortages.map((item) => item.materialCode).sort(), [
    '01-5-006-0802031', '01-5-013-0000001', '1108-124410050', '1201-101000011',
  ].sort());
  // 逐条断言缺料计算（含 sfa30 按仓）。
  const byCode = Object.fromEntries(short.shortages.map((item) => [item.materialCode, item]));
  assert.deepEqual(byCode['1108-124410050'], { materialCode: '1108-124410050', requiredQty: 10, availableQty: 4, shortQty: 6 });
  assert.deepEqual(byCode['1201-101000011'], { materialCode: '1201-101000011', requiredQty: 5, availableQty: 0, shortQty: 5 });
  assert.deepEqual(byCode['01-5-006-0802031'], { materialCode: '01-5-006-0802031', requiredQty: 3, availableQty: 1, shortQty: 2 });
  assert.deepEqual(byCode['01-5-013-0000001'], { materialCode: '01-5-013-0000001', requiredQty: 8, availableQty: 6, shortQty: 2 });
  assert.equal(short.lines.find((line) => line.materialCode === '1201-101000011').warehouse, 'W1');
  assert.equal(short.lines.find((line) => line.materialCode === 'M-FULL-2').shortQty, 0);

  // 无备料行 / 无效行 → 明确错误（不静默按 0 处理）。
  await assert.rejects(
    () => checkKittingByWorkOrder(kittingSource([]), 'AEMF-00000000'),
    (error) => error.code === ERP_ERROR_CODES.MATERIAL_LIST_NOT_GENERATED,
  );
  await assert.rejects(
    () => checkKittingByWorkOrder(kittingSource(kittingRows([['M-1', 1, 1, null, 'N']])), 'AEMF-21120022'),
    (error) => error.code === ERP_ERROR_CODES.VALIDITY_INVALID,
  );
});

/* ==================== 5) 写工具 rowcount 分支 ==================== */

function sourceWith({ rowsAffected, currentStatus, targetStatusExpected }) {
  let updated = false;
  const fake = createFakeOracle({
    execute: ({ sql }) => {
      if (sql === ERP_DB_UPDATE_STATUS_SQL) {
        updated = true;
        if (targetStatusExpected !== undefined && !targetStatusExpected) throw new Error('unexpected update');
        return { rowsAffected };
      }
      if (sql === ERP_DB_WORK_ORDER_SQL) {
        const status = updated && rowsAffected === 1 ? '4' : currentStatus;
        return { rows: status === null ? [] : [{ ...WORK_ORDER_ROW, SFB04: status }] };
      }
      return { rows: [] };
    },
  });
  const source = createOracleErpDataSource({ settings: DB_SETTINGS, secretResolver: SECRET_RESOLVER, driver: fake.driver });
  return { source, fake };
}

const UPDATE_INPUT = {
  workOrderNo: 'AEMF-21120001',
  fromStatus: '2',
  targetStatus: '4',
  reason: 'kitting passed',
  idempotencyKey: 'test-idem-1',
};

test('写工具 rowcount=1 → changed；SQL 为唯一 UPDATE 且绑定参数、autoCommit', async () => {
  const { source, fake } = sourceWith({ rowsAffected: 1, currentStatus: '2' });
  const result = await source.updateWorkOrderStatus(UPDATE_INPUT);
  assert.equal(result.changed, true);
  assert.equal(String(result.row.sfb04), '4');
  const updateExec = fake.calls.execute.find((call) => call.sql === ERP_DB_UPDATE_STATUS_SQL);
  assert.deepEqual(updateExec.binds, { workOrderNo: 'AEMF-21120001' });
  assert.equal(updateExec.execOptions.autoCommit, true);
  assert.equal(updateExec.sql.includes('4'), true); // literal target, not a bind
  assert.equal(Object.keys(updateExec.binds).includes('targetStatus'), false);
  await source.close();
});

test('写工具 rowcount=0：NOT_FOUND / ALREADY_AT_TARGET / STATUS_TRANSITION_DENIED 可区分', async () => {
  await assert.rejects(
    () => sourceWith({ rowsAffected: 0, currentStatus: null }).source.updateWorkOrderStatus(UPDATE_INPUT),
    (error) => error.code === ERP_ERROR_CODES.NOT_FOUND && error.details.reasonCode === 'NOT_FOUND',
  );
  await assert.rejects(
    () => sourceWith({ rowsAffected: 0, currentStatus: '4' }).source.updateWorkOrderStatus(UPDATE_INPUT),
    (error) => error.code === ERP_ERROR_CODES.WRITE_CONFLICT
      && error.details.reasonCode === 'ALREADY_AT_TARGET'
      && error.details.currentStatus === '4',
  );
  await assert.rejects(
    () => sourceWith({ rowsAffected: 0, currentStatus: '5' }).source.updateWorkOrderStatus(UPDATE_INPUT),
    (error) => error.code === ERP_ERROR_CODES.STATUS_TRANSITION_DENIED
      && error.details.reasonCode === 'STATUS_TRANSITION_DENIED'
      && error.details.currentStatus === '5',
  );
  await assert.rejects(
    () => sourceWith({ rowsAffected: 0, currentStatus: '2' }).source.updateWorkOrderStatus(UPDATE_INPUT),
    (error) => error.code === ERP_ERROR_CODES.WRITE_CONFLICT && error.details.reasonCode === 'STATUS_NOT_CHANGED',
  );
  // 目标白名单：非 '4' 直接被拒（不执行 UPDATE）。
  const { source, fake } = sourceWith({ rowsAffected: 1, currentStatus: '2', targetStatusExpected: false });
  await assert.rejects(
    () => source.updateWorkOrderStatus({ ...UPDATE_INPUT, targetStatus: '5' }),
    (error) => error.code === ERP_ERROR_CODES.TARGET_STATUS_INVALID,
  );
  assert.equal(fake.calls.execute.length, 0);
  // 异常 rowcount（>1）→ 不报成功。
  await assert.rejects(
    () => sourceWith({ rowsAffected: 2, currentStatus: '2' }).source.updateWorkOrderStatus(UPDATE_INPUT),
    (error) => error.code === ERP_ERROR_CODES.DB_WRITE_ROWCOUNT_ANOMALY,
  );
});

test('写工具全链（fake oracledb + 既有写链）：2→4 成功，adapterMode=real、fixture=null', async () => {
  const { adapter, fake } = oracleAdapter({
    oracleOptions: {
      execute: ({ sql }) => {
        if (sql === ERP_DB_UPDATE_STATUS_SQL) return { rowsAffected: 1 };
        if (sql === ERP_DB_WORK_ORDER_SQL) {
          const updated = fake.calls.execute.some((call) => call.sql === ERP_DB_UPDATE_STATUS_SQL);
          return { rows: [{ ...WORK_ORDER_ROW, SFB04: updated ? '4' : '2' }] };
        }
        return { rows: [] };
      },
    },
  });
  const result = await adapter.callTool('erp.update_work_order_status', {
    workOrderNo: 'AEMF-21120001',
    targetStatus: '4',
    reason: 'kitting check passed',
    idempotencyKey: 'eaagp-kitting:AEMF-21120001:4',
  }, { actor: ACTOR, approvalId: null });
  assert.equal(result.isError, false, JSON.stringify(result.structuredContent));
  assert.equal(result.structuredContent.adapterMode, 'real');
  assert.equal(result.structuredContent.fixture, null);
  assert.equal(result.structuredContent.changed, true);
  assert.equal(result.structuredContent.fromStatus, '2');
  assert.equal(result.structuredContent.toStatus, '4');
  assert.ok(result.structuredContent.auditEventIds.length >= 2);
  assert.equal(JSON.stringify(result.structuredContent).includes(DB_PASSWORD), false);
  await adapter.close();
});

/* ==================== 6) 连接失败/驱动失败 fail-closed ==================== */

test('连接失败 fail-closed：不降级 mock、不报成功、错误不含凭证', async () => {
  // Instant Client thick init 失败 → ERP_DB_CLIENT_UNAVAILABLE（不尝试连接）。
  const initFailure = createFakeOracle({ initError: Object.assign(new Error('cannot load libclntsh'), { code: 'NJS-123' }) });
  const initAdapter = oracleAdapter({ fake: initFailure }).adapter;
  const initResult = await initAdapter.callTool('erp.query_work_order', { workOrderNo: 'AEMF-21120001' }, { actor: ACTOR });
  assert.equal(initResult.isError, true);
  assert.equal(toolError(initResult).code, ERP_ERROR_CODES.DB_CLIENT_UNAVAILABLE);
  assert.equal(toolError(initResult).details.oracleCode, 'NJS-123');
  assert.equal(initFailure.calls.createPool.length, 0);
  assert.equal(JSON.stringify(initResult.structuredContent).includes(DB_PASSWORD), false);
  await initAdapter.close();

  // 建池失败（ORA-01017）→ ERP_DB_CONNECT_FAILED；不返回空数据/成功。
  const poolFailure = createFakeOracle({ poolError: Object.assign(new Error('invalid credential'), { code: 'ORA-01017' }) });
  const poolAdapter = oracleAdapter({ fake: poolFailure }).adapter;
  const poolResult = await poolAdapter.callTool('erp.query_work_order_materials', { workOrderNo: 'AEMF-21120001' }, { actor: ACTOR });
  assert.equal(poolResult.isError, true);
  assert.equal(toolError(poolResult).code, ERP_ERROR_CODES.DB_CONNECT_FAILED);
  assert.equal(toolError(poolResult).details.oracleCode, 'ORA-01017');
  assert.equal(JSON.stringify(poolResult.structuredContent).includes(DB_PASSWORD), false);
  await poolAdapter.close();

  // 查询失败（ORA-00942）→ ERP_DB_QUERY_FAILED（只保留稳定码，不外泄原始 message）。
  const queryFailure = createFakeOracle({ executeError: Object.assign(new Error('table or view does not exist: sfa_file'), { code: 'ORA-00942' }) });
  const queryAdapter = oracleAdapter({ fake: queryFailure }).adapter;
  const queryResult = await queryAdapter.callTool('erp.query_work_order', { workOrderNo: 'AEMF-21120001' }, { actor: ACTOR });
  assert.equal(queryResult.isError, true);
  assert.equal(toolError(queryResult).code, ERP_ERROR_CODES.DB_QUERY_FAILED);
  assert.equal(toolError(queryResult).message.includes('table or view'), false);
  await queryAdapter.close();

  // SecretRef 解析失败 → ERP_SECRET_UNRESOLVED（不建池）。
  const secretFailure = createFakeOracle();
  const secretAdapter = oracleAdapter({
    fake: secretFailure,
    secretResolver: { resolve: async () => { throw new ErpError(ERP_ERROR_CODES.SECRET_UNRESOLVED, 'secret env:ERP_DB_PASSWORD_VALUE is not set'); } },
  }).adapter;
  const secretResult = await secretAdapter.callTool('erp.query_work_order', { workOrderNo: 'AEMF-21120001' }, { actor: ACTOR });
  assert.equal(secretResult.isError, true);
  assert.equal(toolError(secretResult).code, ERP_ERROR_CODES.SECRET_UNRESOLVED);
  assert.equal(secretFailure.calls.createPool.length, 0);
  await secretAdapter.close();
});
