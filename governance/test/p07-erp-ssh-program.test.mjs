// P0-7（task-83 + task-84 + task-85）：ERP 写路径改为 SSH 程序更新（fglrun czzp003）—— fake SSH 单测。
//
// 诚实性：
//   - 本文件**不连接真实 ERP/SSH**：所有 SSH 执行走注入的 fake client；Oracle 回读走 fake 数据源；
//   - 真实只读 SSH 探测见 task-83 报告 / runbook §12；
//   - **真实程序写 NOT RUN**（Manager 2026-11-25 已在授权窗口实测 czzp003=发放：E000 / sfb04 1→2 /
//     exit=0；task-85 的 release/issue4 两阶段复验同样由 Manager 在 Human 确认 + 审批后执行）。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import {
  assertErpSshConfiguration,
  assertErpProgramTarget,
  assertProgramWorkOrderNo,
  buildCzzp003Command,
  computeHostKeyFingerprint,
  createDbErpIdempotencyStore,
  createErpAdapter,
  createErpSshProgramWriter,
  createMemoryErpIdempotencyStore,
  createSshProgramErpDataSource,
  ERP_CZZP003_PROGRAM,
  ERP_ERROR_CODES,
  ERP_PROGRAM_ACTION,
  ERP_PROGRAM_DEFAULT_TARGET,
  ERP_PROGRAM_SUCCESS_CODE,
  ERP_PROGRAM_TARGETS,
  ERP_PROGRAM_TARGET_VALUES,
  ERP_MCP_TOOL_DEFINITIONS,
  ERP_TARGET_STATUS_IGNORED_NOTICE,
  ERP_WRITE_HUMAN_CONFIRMATION_REQUIRED,
  ErpError,
  ErpSshError,
  erpSshConfigView,
  loadErpSshSettings,
  loadErpWriteBackendSettings,
  normalizeSshHostKeyFingerprint,
  parseErpWriteBackend,
  parseProgramAlreadyReleased,
  parseProgramErrorCode,
  parseProgramStatusTransition,
  parseSshCredentialPayload,
  sanitizeProgramText,
} from '../src/integrations/erp-index.ts';
import { createAllowAuthorizer } from './fixtures/erp-pdp.mjs';

const ACTOR = { subjectId: 'u-ssh-program', kind: 'human', tenantId: 'tenant-a', roles: ['kitting-operator'] };
const WORK_ORDER = 'AEMF-21120001';
const SSH_PASSWORD = 'fake-ssh-password-not-a-real-credential';
const PIN = 'SHA256:q8zx2PV21owhzxreGOI8nfWD96Hotx4GoW8/vKoROyE';
const CONNECT_STRING = '192.168.1.246:1521/topprod';
/** task-84：Manager 实测 czzp003 output（release：sfb04 1→2，rc=0）。 */
const PROGRAM_ISSUED_STDOUT = 'E000|发放成功 sfb04 1->2, sfb24=N';
/** task-85：issue4（发料）：sfb04 2→4。 */
const PROGRAM_ISSUE4_STDOUT = 'E000|标记成功 sfb04 2->4';
/** task-85：程序幂等输出（release 2/3/4；issue4 4）。 */
const alreadyReleasedStdout = (status) => `E000|already_released sfb04=${status}`;

const SSH_SETTINGS = Object.freeze({
  host: '192.168.1.246',
  port: 22,
  user: 'tiptop',
  password: { scheme: 'env', name: 'ERP_SSH_PASSWORD_VALUE' },
  hostKeySha256: PIN,
  readyTimeoutMs: 60_000,
  execTimeoutMs: 60_000,
});

const DB_SETTINGS = Object.freeze({
  connectString: CONNECT_STRING,
  user: 'LCCS',
  password: { scheme: 'env', name: 'ERP_DB_PASSWORD_VALUE' },
  clientLibDir: '/opt/oracle/instantclient_19_28',
  poolMin: 1,
  poolMax: 4,
  poolTimeoutSeconds: 60,
  queueTimeoutMs: 15_000,
  queryTimeoutMs: 15_000,
});

const SECRET_RESOLVER = Object.freeze({ resolve: async () => SSH_PASSWORD });

function sshResult(overrides = {}) {
  return {
    exitCode: 0,
    signal: null,
    stdout: '',
    stderr: '',
    truncated: false,
    ...overrides,
  };
}

/** Fake SSH client：记录命令；handler 可返回结果或抛错。 */
function createFakeSsh(handler = () => sshResult()) {
  const calls = [];
  let closed = 0;
  return {
    calls,
    get closed() { return closed; },
    async exec(command, options = {}) {
      calls.push({ command, options });
      if (handler instanceof Error) throw handler;
      return handler(command, options);
    },
    close() { closed += 1; },
  };
}

/** Fake 读数据源（selectWorkOrder 返回可改状态的 sfb_file 行）。 */
function createFakeReadSource(initialStatus = '1') {
  const state = { status: initialStatus, writes: 0, failRead: null };
  const row = () => ({
    sfb01: WORK_ORDER,
    sfb02: 1,
    sfb04: state.status,
    sfb05: 'FG-AEMF-2112',
    sfb07: 'A',
    sfb08: 100,
    sfb13: null,
    sfb22: null,
    sfb221: null,
    sfb23: 'Y',
    sfb102: 'L1',
    sfbacti: 'Y',
  });
  const source = {
    mode: 'real',
    source: 'fake:oracle-read',
    async selectWorkOrder() {
      if (state.failRead) throw state.failRead;
      return row();
    },
    async selectMaterials() { return []; },
    async selectInventory() { return []; },
    async updateWorkOrderStatus() {
      state.writes += 1;
      throw new Error('Oracle UPDATE must not be called when writeBackend=ssh-program');
    },
    async close() {},
    setStatus(status) { state.status = status; },
    failReadWith(error) { state.failRead = error; },
    get writes() { return state.writes; },
    get status() { return state.status; },
  };
  return source;
}

function createCaptureAuditSink() {
  const events = [];
  return {
    events,
    async append(event) {
      events.push(structuredClone(event));
      return { eventId: `audit_${events.length}`, sequence: events.length };
    },
    list: () => [],
    verify: () => ({ valid: true, brokenAt: null, reason: null }),
  };
}

function realSettings(overrides = {}) {
  return { mode: 'real', requireWriteApproval: false, ...overrides };
}

function createSshAdapter({ source, ssh, auditSink = createCaptureAuditSink(), writeBackend = 'ssh-program', idempotencyStore } = {}) {
  const store = idempotencyStore ?? createMemoryErpIdempotencyStore();
  const adapter = createErpAdapter({
    env: {},
    settings: realSettings(),
    backend: 'oracle-db',
    dbSettings: DB_SETTINGS,
    dataSource: source ?? createFakeReadSource('1'),
    authorizer: createAllowAuthorizer(),
    auditSink,
    idempotencyStore: store,
    sshClient: ssh ?? createFakeSsh(() => sshResult({ stdout: PROGRAM_ISSUED_STDOUT })),
    sshSettings: SSH_SETTINGS,
    writeBackend,
    secretResolver: SECRET_RESOLVER,
    nodeEnv: 'test',
  });
  return { adapter, auditSink, idempotencyStore: store };
}

function writeOnce(adapter, overrides = {}) {
  return adapter.write.updateWorkOrderStatus({
    actor: ACTOR,
    workOrderNo: WORK_ORDER,
    targetStatus: '4',
    reason: 'kitting check passed',
    idempotencyKey: `eaagp-kitting:${WORK_ORDER}:4`,
    approvalId: null,
    ...overrides,
  });
}

/** task-84：内存幂等键使用 `tenant|workOrder|targetStatus|key`（ssh-program 的 targetStatus 为 program-decided）。 */
function programStoreKey(key = `eaagp-kitting:${WORK_ORDER}:4`) {
  return `${ACTOR.tenantId}|${WORK_ORDER}|program-decided|${key}`;
}

/**
 * task-84：最小 fake DB（只覆盖 DB 幂等 store 的 SQL）。
 * 用于验证“migration-v57 CHECK 不允许 VERIFY_FAILED”时的落库编码与读取还原。
 */
function createFakeIdempotencyDb() {
  const rows = new Map();
  return {
    rows,
    async query(rawSql, values = []) {
      const sql = String(rawSql).replace(/\s+/g, ' ').trim();
      if (sql.startsWith('DELETE FROM erp_write_idempotency WHERE expires_at')) {
        return { rows: [] };
      }
      if (sql.startsWith('INSERT INTO erp_write_idempotency')) {
        const key = String(values[0]);
        if (rows.has(key)) return { rows: [] };
        const row = {
          idempotency_key: key,
          tenant_id: String(values[1]),
          work_order_no: String(values[2]),
          target_status: String(values[3]),
          payload_hash: String(values[4]),
          state: 'IN_PROGRESS',
          result_json: null,
          error_code: null,
          created_at: values[5],
          expires_at: values[6],
        };
        rows.set(key, row);
        return { rows: [{ ...row }] };
      }
      if (sql.startsWith('SELECT idempotency_key')) {
        const row = rows.get(String(values[0]));
        return { rows: row ? [{ ...row }] : [] };
      }
      if (sql.startsWith("UPDATE erp_write_idempotency SET state = 'SUCCEEDED'")) {
        const row = rows.get(String(values[0]));
        if (row) {
          row.state = 'SUCCEEDED';
          row.result_json = values[1];
          row.error_code = null;
        }
        return { rows: [] };
      }
      if (sql.startsWith("UPDATE erp_write_idempotency SET state = 'FAILED'")) {
        const row = rows.get(String(values[0]));
        if (row) {
          row.state = 'FAILED';
          row.result_json = null;
          row.error_code = String(values[1]);
        }
        return { rows: [] };
      }
      if (sql.startsWith('DELETE FROM erp_write_idempotency WHERE idempotency_key')) {
        const row = rows.get(String(values[0]));
        if (row && row.state === 'IN_PROGRESS') rows.delete(String(values[0]));
        return { rows: [] };
      }
      throw new Error(`unexpected SQL in fake idempotency db: ${sql.slice(0, 80)}`);
    },
  };
}

/* ==================== 1) 配置 / 工单号注入防护 ==================== */

test('写后端默认 ssh-program；显式 db-update 回滚；拼写错误 fail-closed', () => {
  const value = loadErpWriteBackendSettings({});
  assert.equal(value.writeBackend, 'ssh-program');
  assert.equal(value.source, 'default');
  assert.equal(value.ssh.host, '192.168.1.246');
  assert.equal(value.ssh.user, 'tiptop');
  assert.equal(value.ssh.password.scheme, 'file');
  assert.equal(value.ssh.password.name, '/run/secrets/erp-ssh.json');
  assert.equal(value.ssh.hostKeySha256, null, '未配置 pin 时保持 null（写时 fail-closed）');

  assert.equal(parseErpWriteBackend(' SSH-PROGRAM '), 'ssh-program');
  assert.equal(parseErpWriteBackend('db-update'), 'db-update');
  assert.throws(
    () => parseErpWriteBackend('db_update'),
    (error) => error.code === ERP_ERROR_CODES.CONFIG_INVALID && /unsupported value/.test(error.message),
  );

  const explicit = loadErpWriteBackendSettings({
    ERP_WRITE_BACKEND: 'db-update',
    ERP_SSH_HOST_KEY_SHA256: PIN,
  });
  assert.equal(explicit.writeBackend, 'db-update');
  assert.equal(explicit.source, 'explicit');
});

test('SSH 配置安全：明文哨兵拒绝、SecretRef 必填、pin 规范化、配置视图无口令', () => {
  assert.throws(
    () => loadErpSshSettings({ ERP_SSH_PASSWORD: SSH_PASSWORD }),
    (error) => error.code === ERP_ERROR_CODES.CONFIG_INVALID && /plaintext ERP_SSH_PASSWORD/.test(error.message),
  );
  assert.throws(
    () => loadErpSshSettings({ ERP_SSH_PASSWORD_SECRET: 'fake-plaintext-password-not-real' }),
    (error) => error.code === ERP_ERROR_CODES.CONFIG_INVALID && /SecretRef/.test(error.message),
  );
  assert.throws(
    () => loadErpSshSettings({ ERP_SSH_HOST: 'tiptop@192.168.1.246' }),
    (error) => error.code === ERP_ERROR_CODES.CONFIG_INVALID,
  );
  assert.throws(
    () => loadErpSshSettings({ ERP_SSH_HOST_KEY_SHA256: 'not-a-fingerprint' }),
    (error) => error.code === ERP_ERROR_CODES.CONFIG_INVALID && /SHA256/.test(error.message),
  );

  assert.equal(normalizeSshHostKeyFingerprint(PIN), PIN);
  const hex = 'ab'.repeat(32);
  assert.equal(
    normalizeSshHostKeyFingerprint(hex),
    `SHA256:${Buffer.from(hex, 'hex').toString('base64').replace(/=+$/, '')}`,
  );
  assert.equal(
    computeHostKeyFingerprint(Buffer.from('host-key-blob')),
    `SHA256:${createHash('sha256').update('host-key-blob').digest('base64').replace(/=+$/, '')}`,
  );

  // 未 pin → 懒校验 fail-closed（describe 只报环境变量名）。
  assert.throws(
    () => assertErpSshConfiguration({ ...SSH_SETTINGS, hostKeySha256: null }),
    (error) => error.code === ERP_ERROR_CODES.CONFIG_INVALID && /ERP_SSH_HOST_KEY_SHA256/.test(error.message),
  );
  assert.throws(
    () => assertErpSshConfiguration({ ...SSH_SETTINGS, password: null }),
    (error) => error.code === ERP_ERROR_CODES.CONFIG_INVALID && /ERP_SSH_PASSWORD_SECRET/.test(error.message),
  );

  const view = erpSshConfigView(SSH_SETTINGS);
  assert.equal(view.passwordRef, 'env:ERP_SSH_PASSWORD_VALUE');
  assert.equal(JSON.stringify(view).includes(SSH_PASSWORD), false);
  assert.equal(view.hostKeyPinned, true);
});

test('SSH SecretRef 负载：纯密码 / JSON {user,password} / user 一致性（错误不含口令）', () => {
  assert.deepEqual(parseSshCredentialPayload('p@ss', 'tiptop'), { user: 'tiptop', password: 'p@ss' });
  assert.deepEqual(
    parseSshCredentialPayload(JSON.stringify({ user: 'tiptop', password: 'p@ss' }), 'tiptop'),
    { user: 'tiptop', password: 'p@ss' },
  );
  assert.throws(
    () => parseSshCredentialPayload(JSON.stringify({ user: 'other', password: 'p@ss' }), 'tiptop'),
    (error) => error.code === ERP_ERROR_CODES.CONFIG_INVALID && !error.message.includes('p@ss'),
  );
});

test('工单号注入防护：固定模板 + 独立 argv + 非法字符一律拒绝（不触达 SSH）', () => {
  assert.equal(
    buildCzzp003Command(WORK_ORDER),
    `. /u1/usr/profile/profile.topprod >/dev/null 2>&1; cd /u1/topprod/topcust/czz/42r && fglrun ./${ERP_CZZP003_PROGRAM} '${WORK_ORDER}' 'release'`,
  );
  // task-85：target 映射为程序第二个 argv；缺省 release。
  assert.equal(ERP_PROGRAM_DEFAULT_TARGET, 'release');
  assert.deepEqual([...ERP_PROGRAM_TARGET_VALUES], ['release', 'issue4']);
  assert.equal(ERP_PROGRAM_TARGETS.release.expectedStatus, '2');
  assert.deepEqual([...ERP_PROGRAM_TARGETS.release.allowedFromStatuses], ['1', '2', '3', '4']);
  assert.deepEqual([...ERP_PROGRAM_TARGETS.release.alreadyReleasedStatuses], ['2', '3', '4']);
  assert.equal(ERP_PROGRAM_TARGETS.issue4.expectedStatus, '4');
  assert.deepEqual([...ERP_PROGRAM_TARGETS.issue4.allowedFromStatuses], ['2', '3', '4']);
  assert.deepEqual([...ERP_PROGRAM_TARGETS.issue4.alreadyReleasedStatuses], ['4']);
  assert.equal(
    buildCzzp003Command(WORK_ORDER, 'issue4'),
    `. /u1/usr/profile/profile.topprod >/dev/null 2>&1; cd /u1/topprod/topcust/czz/42r && fglrun ./${ERP_CZZP003_PROGRAM} '${WORK_ORDER}' 'issue4'`,
  );
  assert.equal(assertErpProgramTarget(undefined), 'release');
  assert.equal(assertErpProgramTarget(' ISSUE4 '), 'issue4');
  for (const badTarget of ['release2', 'issue-4', 'issue5', '4']) {
    assert.throws(
      () => assertErpProgramTarget(badTarget),
      (error) => error.code === ERP_ERROR_CODES.TARGET_STATUS_INVALID,
      `must reject target ${JSON.stringify(badTarget)}`,
    );
  }
  for (const bad of [
    '',
    ' ',
    `${WORK_ORDER} '`,
    `${WORK_ORDER}; rm -rf /`,
    `${WORK_ORDER} && id`,
    `${WORK_ORDER}$(id)`,
    `${WORK_ORDER}\`id\``,
    `${WORK_ORDER} | id`,
    `${WORK_ORDER}/x`,
    'A'.repeat(33),
  ]) {
    assert.throws(
      () => assertProgramWorkOrderNo(bad),
      (error) => error.code === ERP_ERROR_CODES.INVALID_ARGUMENT,
      `must reject ${JSON.stringify(bad)}`,
    );
  }

  const ssh = createFakeSsh();
  const writer = createErpSshProgramWriter({ settings: SSH_SETTINGS, secretResolver: SECRET_RESOLVER, sshClient: ssh });
  return assert.rejects(
    writer.execute(`${WORK_ORDER}; id`),
    (error) => error.code === ERP_ERROR_CODES.INVALID_ARGUMENT,
  ).then(() => assert.equal(ssh.calls.length, 0));
});

test('task-85 target 非法：不触达 SSH（ERP_TARGET_STATUS_INVALID）', async () => {
  const ssh = createFakeSsh();
  const writer = createErpSshProgramWriter({ settings: SSH_SETTINGS, secretResolver: SECRET_RESOLVER, sshClient: ssh });
  await assert.rejects(
    writer.execute(WORK_ORDER, 'issue5'),
    (error) => error.code === ERP_ERROR_CODES.TARGET_STATUS_INVALID
      && error.details.target === 'issue5',
  );
  assert.equal(ssh.calls.length, 0, '非法 target 不得执行程序');
});

/* ==================== 2) 程序输出映射（fake SSH） ==================== */

test('程序输出映射（task-84 + task-85）：release E000 / issue4 E000 / already_released；E001/E002/E003/E004/E009/未知码/无成功码/非零退出/超时/连接失败', async () => {
  const run = (stdout, exitCode = 0) => createFakeSsh(() => sshResult({ stdout, exitCode }));
  const execute = (ssh, target) => createErpSshProgramWriter({
    settings: SSH_SETTINGS,
    secretResolver: SECRET_RESOLVER,
    sshClient: ssh,
  }).execute(WORK_ORDER, target);

  // release（缺省）：E000 = 发放成功（Manager 实测输出）；解析 sfb04 1→2。
  const ok = await execute(run(PROGRAM_ISSUED_STDOUT));
  assert.equal(ok.run.exitCode, 0);
  assert.equal(ok.run.code, ERP_PROGRAM_SUCCESS_CODE);
  assert.equal(ok.run.statusFrom, '1');
  assert.equal(ok.run.statusTo, '2');
  assert.equal(ok.run.target, 'release');
  assert.equal(ok.run.expectedTo, '2');
  assert.equal(ok.run.alreadyReleased, false);
  assert.equal(ok.summary.target, 'release');
  assert.equal(ok.summary.expectedTo, '2');
  assert.equal(ok.summary.statusFrom, '1');
  assert.equal(ok.summary.statusTo, '2');
  assert.match(ok.run.stdout, /发放成功/);
  assert.equal(ERP_PROGRAM_ACTION, '发放');

  // issue4：E000 = 标记/发料成功；解析 sfb04 2→4，且命令第二 argv 为 issue4。
  const issue4Ssh = run(PROGRAM_ISSUE4_STDOUT);
  const issue4 = await execute(issue4Ssh, 'issue4');
  assert.equal(issue4.run.code, 'E000');
  assert.equal(issue4.run.target, 'issue4');
  assert.equal(issue4.run.expectedTo, '4');
  assert.equal(issue4.run.statusFrom, '2');
  assert.equal(issue4.run.statusTo, '4');
  assert.match(issue4Ssh.calls[0].command, /'issue4'$/);

  // already_released（release 2/3/4；issue4 4）：解析当前状态，标记 alreadyReleased。
  for (const [status, target] of [['2', 'release'], ['3', 'release'], ['4', 'release'], ['4', 'issue4']]) {
    const already = await execute(run(alreadyReleasedStdout(status)), target);
    assert.equal(already.run.code, 'E000', `already ${status}`);
    assert.equal(already.run.alreadyReleased, true, `already ${status}`);
    assert.equal(already.run.statusFrom, status);
    assert.equal(already.run.statusTo, status);
    assert.equal(already.summary.alreadyReleased, true);
  }

  // E000 与 rc≠0 同时出现（异常）：仍以程序输出返回候选成功（rc 记入摘要，回读决定成败）。
  const rcAnomaly = await execute(run(PROGRAM_ISSUED_STDOUT, 2));
  assert.equal(rcAnomaly.run.code, 'E000');
  assert.equal(rcAnomaly.run.exitCode, 2);
  assert.equal(rcAnomaly.run.statusTo, '2');

  // E000 但输出缺少目标状态 → 候选成功但 statusTo=null（上层必须 VERIFY_FAILED，不猜目标）。
  const noTransition = await execute(run('E000|发放成功', 0));
  assert.equal(noTransition.run.code, 'E000');
  assert.equal(noTransition.run.statusFrom, null);
  assert.equal(noTransition.run.statusTo, null);

  await assert.rejects(
    execute(run(`E001|工单 ${WORK_ORDER} 不存在`, 1)),
    (error) => error.code === ERP_ERROR_CODES.NOT_FOUND
      && error.details.reasonCode === 'PROGRAM_E001_NOT_FOUND'
      && error.details.program.code === 'E001',
  );
  await assert.rejects(
    execute(run('E002|工单已作废, 不能变更状态', 1)),
    (error) => error.code === ERP_ERROR_CODES.STATUS_TRANSITION_DENIED
      && error.details.program.code === 'E002',
  );
  // task-85 E003：状态不允许/target 非法；message 保留程序中文。
  await assert.rejects(
    execute(run('E003|工单状态不允许发放', 1), 'issue4'),
    (error) => error.code === ERP_ERROR_CODES.STATUS_TRANSITION_DENIED
      && error.details.reasonCode === 'PROGRAM_E003_STATUS_TRANSITION_DENIED'
      && error.details.program.code === 'E003'
      && error.details.target === 'issue4'
      && /工单状态不允许发放/.test(error.message),
  );
  // task-85 E004：无备料（仅 release）。
  await assert.rejects(
    execute(run('E004|工单无备料, 无法发放', 1), 'release'),
    (error) => error.code === ERP_ERROR_CODES.MATERIAL_LIST_NOT_GENERATED
      && error.details.reasonCode === 'PROGRAM_E004_MATERIAL_LIST_NOT_GENERATED'
      && error.details.program.code === 'E004'
      && /工单无备料/.test(error.message),
  );
  // task-85 E009：SQL 错误 → PROGRAM_FAILED（reasonCode=SQL_ERROR）。
  await assert.rejects(
    execute(run('E009|SQL 执行错误', 1), 'release'),
    (error) => error.code === ERP_ERROR_CODES.PROGRAM_FAILED
      && error.details.reasonCode === 'SQL_ERROR'
      && error.details.program.code === 'E009',
  );
  // rc=0 但输出已知错误码：fail-closed（不信任 rc）。
  await assert.rejects(
    execute(run('E001|工单不存在', 0)),
    (error) => error.code === ERP_ERROR_CODES.NOT_FOUND,
  );
  // 未知输出码（无论 rc；含非 3 位畸形码）→ PROGRAM_FAILED。
  for (const rc of [0, 1]) {
    for (const malformed of ['E999|未知错误', 'E01|畸形码', 'E0001|畸形码']) {
      await assert.rejects(
        execute(run(malformed, rc)),
        (error) => error.code === ERP_ERROR_CODES.PROGRAM_FAILED
          && error.details.reasonCode === 'UNKNOWN_PROGRAM_CODE',
        malformed,
      );
    }
  }
  // rc=0 但没有成功码 E000（旧实现会当候选成功）→ fail-closed，不猜程序是否已写。
  await assert.rejects(
    execute(run('I000|状态变更成功', 0)),
    (error) => error.code === ERP_ERROR_CODES.PROGRAM_FAILED
      && error.details.reasonCode === 'MISSING_SUCCESS_CODE',
  );
  // 非零退出无输出码 → PROGRAM_FAILED。
  await assert.rejects(
    execute(run('', 7)),
    (error) => error.code === ERP_ERROR_CODES.PROGRAM_FAILED
      && error.details.reasonCode === 'NONZERO_EXIT'
      && error.details.exitCode === 7,
  );
  // 超时 / 连接失败 → PROGRAM_FAILED（稳定 reasonCode）。
  await assert.rejects(
    execute(createFakeSsh(new ErpSshError('TIMEOUT', { observedHostKeySha256: PIN }))),
    (error) => error.code === ERP_ERROR_CODES.PROGRAM_FAILED
      && error.details.reasonCode === 'TIMEOUT',
  );
  await assert.rejects(
    execute(createFakeSsh(new ErpSshError('AUTH_FAILED'))),
    (error) => error.code === ERP_ERROR_CODES.PROGRAM_FAILED
      && error.details.reasonCode === 'AUTH_FAILED',
  );
  await assert.rejects(
    execute(createFakeSsh(new Error('socket hang up'))),
    (error) => error.code === ERP_ERROR_CODES.PROGRAM_FAILED
      && error.details.reasonCode === 'EXEC_FAILED'
      && !JSON.stringify(error).includes('socket hang up'),
  );
});

test('程序输出摘要：单行/去控制符/截断 + 口令赋值脱敏；解析首个 Exxx 行与 sfb04 from->to', () => {
  assert.equal(sanitizeProgramText('a\r\nb\tc\u0000d'), 'a b c d');
  assert.equal(sanitizeProgramText('password=super-secret'), 'password=***');
  assert.equal(sanitizeProgramText('x'.repeat(600), 10), `${'x'.repeat(10)}...[truncated]`);
  assert.deepEqual(parseProgramErrorCode('noise\nE002|已作废\nE001|后一个'), { code: 'E002', message: '已作废' });
  assert.deepEqual(parseProgramErrorCode('I000|OK'), { code: null, message: null });
  // task-84：状态迁移解析（实测格式 + 容错格式）；解析不到返回 null。
  assert.deepEqual(parseProgramStatusTransition(PROGRAM_ISSUED_STDOUT), { from: '1', to: '2' });
  assert.deepEqual(parseProgramStatusTransition('  sfb04: 2 => 3  '), { from: '2', to: '3' });
  assert.deepEqual(parseProgramStatusTransition('sfb04 3→4'), { from: '3', to: '4' });
  assert.equal(parseProgramStatusTransition('E000|发放成功'), null);
  assert.equal(parseProgramStatusTransition('sfb24=N'), null);
  // task-85：already_released 输出解析（release 2/3/4；issue4 4）。
  assert.deepEqual(parseProgramAlreadyReleased(alreadyReleasedStdout('3')), { status: '3' });
  assert.deepEqual(parseProgramAlreadyReleased('E000|already_released sfb04:4'), { status: '4' });
  assert.equal(parseProgramAlreadyReleased(PROGRAM_ISSUED_STDOUT), null);
  assert.equal(parseProgramAlreadyReleased('E000|发放成功'), null);
});

/* ==================== 3) 数据源 wrapper：回读 Oracle 校验 ==================== */

test('wrapper 成功（task-84/85）：release E000 解析 1->2 + 回读 = 2 → changed=true/toStatus=2；issue4 2->4', async () => {
  const source = createFakeReadSource('1');
  const ssh = createFakeSsh(() => {
    source.setStatus('2');
    return sshResult({ stdout: PROGRAM_ISSUED_STDOUT });
  });
  const writer = createErpSshProgramWriter({ settings: SSH_SETTINGS, secretResolver: SECRET_RESOLVER, sshClient: ssh });
  const dataSource = createSshProgramErpDataSource({ base: source, writer });
  const written = await dataSource.updateWorkOrderStatus({
    workOrderNo: WORK_ORDER,
    fromStatus: '1',
    // 旧调用方仍传 '4'：wrapper 忽略（不校验、不报错）。
    targetStatus: '4',
    reason: 'kitting',
    idempotencyKey: 'k',
  });
  assert.equal(written.changed, true);
  assert.equal(written.writeMode, 'ssh-program');
  assert.equal(String(written.row.sfb04), '2');
  assert.equal(written.toStatus, '2');
  assert.equal(written.target, 'release');
  assert.equal(written.alreadyReleased, false);
  assert.equal(written.program.exitCode, 0);
  assert.equal(written.program.statusFrom, '1');
  assert.equal(written.program.statusTo, '2');
  assert.equal(source.writes, 0, '不得调用 Oracle UPDATE');
  assert.equal(ssh.calls.length, 1);
  assert.match(ssh.calls[0].command, /'release'$/);

  // issue4：2→4。
  const issueSource = createFakeReadSource('2');
  const issueSsh = createFakeSsh(() => {
    issueSource.setStatus('4');
    return sshResult({ stdout: PROGRAM_ISSUE4_STDOUT });
  });
  const issueWritten = await createSshProgramErpDataSource({
    base: issueSource,
    writer: createErpSshProgramWriter({ settings: SSH_SETTINGS, secretResolver: SECRET_RESOLVER, sshClient: issueSsh }),
  }).updateWorkOrderStatus({
    workOrderNo: WORK_ORDER,
    fromStatus: '2',
    targetStatus: '4',
    target: 'issue4',
    reason: 'issue',
    idempotencyKey: 'k2',
  });
  assert.equal(issueWritten.changed, true);
  assert.equal(issueWritten.toStatus, '4');
  assert.equal(issueWritten.target, 'issue4');
  assert.equal(issueWritten.program.statusFrom, '2');
  assert.equal(issueWritten.program.statusTo, '4');
  assert.match(issueSsh.calls[0].command, /'issue4'$/);
});

test('wrapper already_released（task-85）：release 2/3/4 与 issue4 4 → changed=false + 回读当前状态', async () => {
  for (const [status, target] of [['2', 'release'], ['3', 'release'], ['4', 'release'], ['4', 'issue4']]) {
    const source = createFakeReadSource(status);
    const ssh = createFakeSsh(() => sshResult({ stdout: alreadyReleasedStdout(status) }));
    const written = await createSshProgramErpDataSource({
      base: source,
      writer: createErpSshProgramWriter({ settings: SSH_SETTINGS, secretResolver: SECRET_RESOLVER, sshClient: ssh }),
    }).updateWorkOrderStatus({
      workOrderNo: WORK_ORDER,
      fromStatus: status,
      targetStatus: '4',
      target,
      reason: 'idempotent',
      idempotencyKey: `k-already-${status}-${target}`,
    });
    assert.equal(written.changed, false, `${target}/${status}`);
    assert.equal(written.alreadyReleased, true, `${target}/${status}`);
    assert.equal(written.toStatus, status, `${target}/${status}`);
    assert.equal(written.program.alreadyReleased, true);
  }
});

test('wrapper 回读失败（task-84）：回读值与程序输出 to 不一致 / 迁移不可解析 / 行缺失 / 读失败 → ERP_PROGRAM_VERIFY_FAILED（不报成功）', async () => {
  const writerFor = (ssh) => createErpSshProgramWriter({
    settings: SSH_SETTINGS,
    secretResolver: SECRET_RESOLVER,
    sshClient: ssh,
  });
  const call = (dataSource) => dataSource.updateWorkOrderStatus({
    workOrderNo: WORK_ORDER,
    fromStatus: '1',
    targetStatus: '4',
    reason: 'kitting',
    idempotencyKey: 'k',
  });

  // 程序报告 1→2，但 Oracle 仍为 1（回读不一致）→ 记录 expected/actual，不报成功。
  const notChanged = createFakeReadSource('1');
  await assert.rejects(
    call(createSshProgramErpDataSource({ base: notChanged, writer: writerFor(createFakeSsh(() => sshResult({ stdout: PROGRAM_ISSUED_STDOUT }))) })),
    (error) => error.code === ERP_ERROR_CODES.PROGRAM_VERIFY_FAILED
      && error.details.reasonCode === 'STATUS_MISMATCH'
      && error.details.expected === '2'
      && error.details.actual === '1'
      && error.details.programFrom === '1'
      && error.details.program.statusTo === '2'
      && error.details.program.stdout.includes('发放成功'),
  );

  // task-85：程序报告的目标状态与 target 契约不符 → TARGET_MISMATCH（不猜成功）。
  await assert.rejects(
    createSshProgramErpDataSource({
      base: createFakeReadSource('1'),
      writer: writerFor(createFakeSsh(() => sshResult({ stdout: PROGRAM_ISSUED_STDOUT }))),
    }).updateWorkOrderStatus({
      workOrderNo: WORK_ORDER,
      fromStatus: '1',
      targetStatus: '4',
      target: 'issue4',
      reason: 'issue',
      idempotencyKey: 'k-mismatch',
    }),
    (error) => error.code === ERP_ERROR_CODES.PROGRAM_VERIFY_FAILED
      && error.details.reasonCode === 'TARGET_MISMATCH'
      && error.details.target === 'issue4'
      && error.details.expected === '4'
      && error.details.actual === '2',
  );
  // release 的 already_released 报告 1（不在 2/3/4）→ 矛盾输出，fail-closed。
  await assert.rejects(
    call(createSshProgramErpDataSource({
      base: createFakeReadSource('1'),
      writer: writerFor(createFakeSsh(() => sshResult({ stdout: alreadyReleasedStdout('1') }))),
    })),
    (error) => error.code === ERP_ERROR_CODES.PROGRAM_VERIFY_FAILED
      && error.details.reasonCode === 'TARGET_MISMATCH'
      && error.details.alreadyReleased === true,
  );

  // 程序报告成功但输出没有 sfb04 迁移 → 不猜目标，fail-closed。
  await assert.rejects(
    call(createSshProgramErpDataSource({ base: createFakeReadSource('1'), writer: writerFor(createFakeSsh(() => sshResult({ stdout: 'E000|发放成功' }))) })),
    (error) => error.code === ERP_ERROR_CODES.PROGRAM_VERIFY_FAILED
      && error.details.reasonCode === 'TRANSITION_UNPARSEABLE',
  );

  const missing = createFakeReadSource('1');
  missing.selectWorkOrder = async () => null;
  await assert.rejects(
    call(createSshProgramErpDataSource({ base: missing, writer: writerFor(createFakeSsh(() => sshResult({ stdout: PROGRAM_ISSUED_STDOUT }))) })),
    (error) => error.code === ERP_ERROR_CODES.PROGRAM_VERIFY_FAILED
      && error.details.reasonCode === 'READBACK_MISSING',
  );

  const broken = createFakeReadSource('1');
  broken.failReadWith(new ErpError(ERP_ERROR_CODES.DB_CONNECT_FAILED, 'db down'));
  await assert.rejects(
    call(createSshProgramErpDataSource({ base: broken, writer: writerFor(createFakeSsh(() => sshResult({ stdout: PROGRAM_ISSUED_STDOUT }))) })),
    (error) => error.code === ERP_ERROR_CODES.PROGRAM_VERIFY_FAILED
      && error.details.reasonCode === 'READBACK_FAILED'
      && error.details.causeCode === ERP_ERROR_CODES.DB_CONNECT_FAILED,
  );
});

/* ==================== 4) 全链：PDP + 审批 + 幂等 + 审计 ==================== */

test('全链成功（task-84）：targetStatus=4 被忽略；程序 E000 + 回读 1→2；审计/幂等记录实际值', async () => {
  const source = createFakeReadSource('1');
  const ssh = createFakeSsh(() => {
    source.setStatus('2');
    return sshResult({ stdout: `${PROGRAM_ISSUED_STDOUT}\n` });
  });
  const { adapter, auditSink, idempotencyStore } = createSshAdapter({ source, ssh });

  const result = await writeOnce(adapter);
  assert.equal(result.changed, true);
  assert.equal(result.fromStatus, '1');
  assert.equal(result.toStatus, '2');
  assert.equal(result.writeMode, 'ssh-program');
  assert.equal(result.reasonCode, 'STATUS_CHANGED');
  assert.equal(result.requestedTargetStatus, '4');
  assert.equal(result.notice, ERP_TARGET_STATUS_IGNORED_NOTICE);
  assert.equal(result.program.code, 'E000');
  assert.equal(result.program.exitCode, 0);
  assert.equal(result.program.statusFrom, '1');
  assert.equal(result.program.statusTo, '2');
  assert.match(result.program.stdout, /发放成功/);
  assert.equal(result.auditEventIds.length >= 2, true);
  assert.equal(result.target, 'release');
  assert.equal(ssh.calls.length, 1);
  assert.equal(
    ssh.calls[0].command,
    `. /u1/usr/profile/profile.topprod >/dev/null 2>&1; cd /u1/topprod/topcust/czz/42r && fglrun ./${ERP_CZZP003_PROGRAM} '${WORK_ORDER}' 'release'`,
  );

  const writes = auditSink.events.filter((event) => event.type === 'erp.work_order.status_change');
  assert.deepEqual(writes.map((event) => event.outcome), ['ATTEMPTED', 'SUCCEEDED']);
  for (const event of writes) {
    assert.equal(event.detail.writeMode, 'ssh-program');
    assert.equal(event.detail.target, 'release');
  }
  // ATTEMPTED：程序运行前目标未知 → toStatus=null（旧实现写死 4，与 Oracle 实际 2 不一致）。
  assert.equal(writes[0].detail.fromStatus, '1');
  assert.equal(writes[0].detail.toStatus, null);
  assert.equal(writes[0].detail.targetStatus, 'program-decided');
  assert.equal(writes[0].detail.requestedTargetStatus, '4');
  // SUCCEEDED：实际 1→2（不是 4），并带程序摘要 + 程序 code。
  assert.equal(writes[1].detail.fromStatus, '1');
  assert.equal(writes[1].detail.toStatus, '2');
  assert.equal(writes[1].detail.statusTransition, '1->2');
  assert.equal(writes[1].detail.programCode, 'E000');
  assert.equal(writes[1].detail.program.exitCode, 0);
  assert.equal(writes[1].detail.program.statusTo, '2');
  assert.match(writes[1].detail.program.stdout, /发放成功/);
  assert.equal(JSON.stringify(auditSink.events).includes(SSH_PASSWORD), false);
  assert.equal(JSON.stringify(result).includes(SSH_PASSWORD), false);

  // 幂等 SUCCEEDED：目标记为 program-decided，结果记录实际 from/to + 程序摘要。
  const record = idempotencyStore.get(programStoreKey());
  assert.equal(record.state, 'SUCCEEDED');
  assert.equal(record.targetStatus, 'program-decided');
  assert.equal(record.result.fromStatus, '1');
  assert.equal(record.result.toStatus, '2');
  assert.equal(record.result.target, 'release');
  assert.equal(record.result.program.statusFrom, '1');
  assert.equal(record.result.program.statusTo, '2');

  // 同键重放：不再次执行 SSH，返回首次结果。
  const replay = await writeOnce(adapter);
  assert.equal(replay.replayed, true);
  assert.equal(replay.toStatus, '2');
  assert.equal(replay.target, 'release');
  assert.equal(ssh.calls.length, 1);
});

test('全链 issue4（task-85）：target=issue4、程序 2→4、回读 4；审计 target/statusTransition/程序 code', async () => {
  const source = createFakeReadSource('2');
  const ssh = createFakeSsh(() => {
    source.setStatus('4');
    return sshResult({ stdout: PROGRAM_ISSUE4_STDOUT });
  });
  const { adapter, auditSink } = createSshAdapter({ source, ssh });

  const result = await writeOnce(adapter, { target: 'issue4', idempotencyKey: 'eaagp-issue4:1' });
  assert.equal(result.changed, true);
  assert.equal(result.fromStatus, '2');
  assert.equal(result.toStatus, '4');
  assert.equal(result.target, 'issue4');
  assert.equal(result.reasonCode, 'STATUS_CHANGED');
  assert.equal(result.program.code, 'E000');
  assert.equal(result.program.statusFrom, '2');
  assert.equal(result.program.statusTo, '4');
  assert.equal(ssh.calls.length, 1);
  assert.match(ssh.calls[0].command, /'issue4'$/);

  const writes = auditSink.events.filter((event) => event.type === 'erp.work_order.status_change');
  assert.deepEqual(writes.map((event) => event.outcome), ['ATTEMPTED', 'SUCCEEDED']);
  assert.equal(writes[0].detail.target, 'issue4');
  assert.equal(writes[0].detail.targetStatus, 'program-decided');
  assert.equal(writes[0].detail.toStatus, null, 'ATTEMPTED 不伪造目标状态');
  assert.equal(writes[1].detail.target, 'issue4');
  assert.equal(writes[1].detail.fromStatus, '2');
  assert.equal(writes[1].detail.toStatus, '4');
  assert.equal(writes[1].detail.statusTransition, '2->4');
  assert.equal(writes[1].detail.programCode, 'E000');
});

test('全链 already_released（task-85）：release sfb04=3 / issue4 sfb04=4 → changed=false + ALREADY_AT_TARGET_STATUS；审计 UNCHANGED', async () => {
  for (const [status, target] of [['3', 'release'], ['4', 'issue4']]) {
    const source = createFakeReadSource(status);
    const ssh = createFakeSsh(() => sshResult({ stdout: alreadyReleasedStdout(status) }));
    const { adapter, auditSink, idempotencyStore } = createSshAdapter({ source, ssh });
    const key = `eaagp-already-${status}-${target}`;
    const result = await writeOnce(adapter, { target, idempotencyKey: key });
    assert.equal(result.changed, false, `${target}/${status}`);
    assert.equal(result.fromStatus, status);
    assert.equal(result.toStatus, status);
    assert.equal(result.target, target);
    assert.equal(result.reasonCode, 'ALREADY_AT_TARGET_STATUS');
    assert.equal(result.program.alreadyReleased, true);
    assert.equal(ssh.calls.length, 1);

    const writes = auditSink.events.filter((event) => event.type === 'erp.work_order.status_change');
    assert.deepEqual(writes.map((event) => event.outcome), ['ATTEMPTED', 'UNCHANGED'], `${target}/${status}`);
    const unchanged = writes.at(-1);
    assert.equal(unchanged.detail.target, target);
    assert.equal(unchanged.detail.toStatus, status);
    assert.equal(unchanged.detail.statusTransition, `${status}->${status}`);
    assert.equal(unchanged.detail.programCode, 'E000');
    assert.equal(unchanged.detail.alreadyReleased, true);
    assert.equal(idempotencyStore.get(programStoreKey(key)).result.changed, false);
  }
});

test('幂等 hash 区分 target（task-85）：同键同 target 重放；同键跨 target 视为异载荷（409，不执行第二次程序）', async () => {
  const source = createFakeReadSource('1');
  const ssh = createFakeSsh(() => {
    source.setStatus(source.status === '1' ? '2' : '4');
    return sshResult({ stdout: source.status === '2' ? PROGRAM_ISSUED_STDOUT : PROGRAM_ISSUE4_STDOUT });
  });
  const { adapter } = createSshAdapter({ source, ssh });
  const key = 'eaagp-cross-target:1';

  const release = await writeOnce(adapter, { target: 'release', idempotencyKey: key });
  assert.equal(release.toStatus, '2');
  assert.equal(release.target, 'release');
  assert.equal(ssh.calls.length, 1);

  // 同键同 target → 重放首结果，不再执行程序。
  const replay = await writeOnce(adapter, { target: 'release', idempotencyKey: key });
  assert.equal(replay.replayed, true);
  assert.equal(replay.toStatus, '2');
  assert.equal(ssh.calls.length, 1);

  // 同键跨 target → release 与 issue4 是不同操作（载荷哈希含 target）→ 409。
  await assert.rejects(
    writeOnce(adapter, { target: 'issue4', idempotencyKey: key }),
    (error) => error.code === ERP_ERROR_CODES.IDEMPOTENCY_KEY_REUSED,
  );
  assert.equal(ssh.calls.length, 1, '异载荷冲突不得执行程序');
  assert.equal(source.status, '2');

  // 换新键执行 issue4：2→4。
  const issue = await writeOnce(adapter, { target: 'issue4', idempotencyKey: 'eaagp-cross-target:2' });
  assert.equal(issue.toStatus, '4');
  assert.equal(issue.target, 'issue4');
  assert.equal(ssh.calls.length, 2);
});

test('target 非法（task-85）：ERP_TARGET_STATUS_INVALID + DENIED 审计 + 不执行程序；修正后可同键重试', async () => {
  const source = createFakeReadSource('1');
  const ssh = createFakeSsh(() => {
    source.setStatus('2');
    return sshResult({ stdout: PROGRAM_ISSUED_STDOUT });
  });
  const { adapter, auditSink } = createSshAdapter({ source, ssh });

  await assert.rejects(
    writeOnce(adapter, { target: 'issue5', idempotencyKey: 'eaagp-bad-target' }),
    (error) => error.code === ERP_ERROR_CODES.TARGET_STATUS_INVALID,
  );
  assert.equal(ssh.calls.length, 0, '非法 target 不得执行程序');
  const denied = auditSink.events.filter((event) => event.type === 'erp.work_order.status_change').at(-1);
  assert.equal(denied.outcome, 'DENIED');
  assert.equal(denied.reasonCode, ERP_ERROR_CODES.TARGET_STATUS_INVALID);
  assert.equal(denied.detail.validation, 'target');
  assert.equal(denied.detail.target, 'issue5');

  // 未进入幂等 begin → 同键修正 target 后可正常执行。
  const fixed = await writeOnce(adapter, { target: 'release', idempotencyKey: 'eaagp-bad-target' });
  assert.equal(fixed.changed, true);
  assert.equal(fixed.toStatus, '2');
  assert.equal(ssh.calls.length, 1);
});

test('回读不一致（task-84）：幂等状态 VERIFY_FAILED（不是 FAILED）、审计 FAILED 记录 expected/actual、同键不重试程序', async () => {
  // 程序报告 1→2，但 Oracle 回读仍为 1（回读不一致；写可能已部分发生）。
  const source = createFakeReadSource('1');
  const ssh = createFakeSsh(() => sshResult({ stdout: PROGRAM_ISSUED_STDOUT }));
  const { adapter, auditSink, idempotencyStore } = createSshAdapter({ source, ssh });

  await assert.rejects(
    writeOnce(adapter),
    (error) => error.code === ERP_ERROR_CODES.PROGRAM_VERIFY_FAILED
      && error.details.reasonCode === 'STATUS_MISMATCH'
      && error.details.expected === '2'
      && error.details.actual === '1',
  );
  const record = idempotencyStore.get(programStoreKey());
  assert.equal(record.state, 'VERIFY_FAILED', '不得标成普通 FAILED（实际可能已写入）');
  assert.equal(record.errorCode, ERP_ERROR_CODES.PROGRAM_VERIFY_FAILED);
  assert.equal(record.result, null);

  const failed = auditSink.events.filter((event) => event.type === 'erp.work_order.status_change').at(-1);
  assert.equal(failed.outcome, 'FAILED');
  assert.equal(failed.detail.fromStatus, '1');
  assert.equal(failed.detail.toStatus, '1');
  assert.equal(failed.detail.expected, '2');
  assert.equal(failed.detail.actual, '1');
  assert.equal(failed.detail.verifyReason, 'STATUS_MISMATCH');
  assert.equal(Boolean(failed.detail.program), true);

  // 同键重试：明确“程序写未核实，需人工对账”，不当普通 FAILED；也不再执行程序。
  await assert.rejects(
    writeOnce(adapter),
    (error) => error.code === ERP_ERROR_CODES.PROGRAM_VERIFY_FAILED
      && error.details.previousErrorCode === ERP_ERROR_CODES.PROGRAM_VERIFY_FAILED,
  );
  assert.equal(ssh.calls.length, 1);
});

test('DB 幂等（task-84）：VERIFY_FAILED 以 FAILED+error_code 落库（migration-v57 CHECK），读取还原为 VERIFY_FAILED 并阻止重试', async () => {
  const db = createFakeIdempotencyDb();
  const store = createDbErpIdempotencyStore(db);
  const input = {
    tenantId: ACTOR.tenantId,
    workOrderNo: WORK_ORDER,
    targetStatus: 'program-decided',
    idempotencyKey: 'db-verify-1',
    requestHash: `sha256:${'a'.repeat(64)}`,
  };
  const first = await store.begin(input);
  assert.equal(first.outcome, 'NEW');
  await store.fail(first.record.storeKey, ERP_ERROR_CODES.PROGRAM_VERIFY_FAILED, 'VERIFY_FAILED');
  const raw = db.rows.get(input.idempotencyKey);
  assert.equal(raw.state, 'FAILED', 'DB CHECK 只允许 IN_PROGRESS/SUCCEEDED/FAILED');
  assert.equal(raw.error_code, ERP_ERROR_CODES.PROGRAM_VERIFY_FAILED);
  const replay = await store.begin(input);
  assert.equal(replay.outcome, 'VERIFY_FAILED');
  assert.equal(replay.record.state, 'VERIFY_FAILED');
  assert.equal(replay.record.errorCode, ERP_ERROR_CODES.PROGRAM_VERIFY_FAILED);
});

test("targetStatus 语义（task-84）：ssh-program 下省略 / '4' / '2' 均由程序决定，不报 422", async () => {
  for (const [label, overrides, expectRequested, expectNotice] of [
    ['omitted', { targetStatus: undefined }, undefined, undefined],
    ["'4'", { targetStatus: '4' }, '4', ERP_TARGET_STATUS_IGNORED_NOTICE],
    ["'2'", { targetStatus: '2' }, '2', ERP_TARGET_STATUS_IGNORED_NOTICE],
  ]) {
    const source = createFakeReadSource('1');
    const ssh = createFakeSsh(() => {
      source.setStatus('2');
      return sshResult({ stdout: PROGRAM_ISSUED_STDOUT });
    });
    const { adapter } = createSshAdapter({ source, ssh });
    const result = await writeOnce(adapter, { idempotencyKey: `target-semantics-${label.replace(/'/g, '')}`, ...overrides });
    assert.equal(result.toStatus, '2', `${label}: program decides target`);
    assert.equal(result.target, 'release', `${label}: two-phase target default release`);
    assert.equal(result.requestedTargetStatus, expectRequested, `${label}: requestedTargetStatus`);
    assert.equal(result.notice, expectNotice, `${label}: notice`);
    assert.equal(ssh.calls.length, 1, `${label}: program executed once`);
  }
});

test('MCP 工具契约（task-85）：写工具暴露 target enum/default + 强制 Human 确认门文案', () => {
  const write = ERP_MCP_TOOL_DEFINITIONS.find((tool) => tool.name === 'erp.update_work_order_status');
  assert.ok(write);
  assert.equal(write.write, true);
  assert.equal(write.title, 'ERP 工单发放/发料（写）');
  const target = write.inputSchema.properties.target;
  assert.equal(target.type, 'string');
  assert.deepEqual([...target.enum], ['release', 'issue4']);
  assert.equal(target.default, 'release');
  assert.deepEqual([...write.inputSchema.required], ['workOrderNo', 'idempotencyKey']);
  // 强制确认门：齐套结论不构成授权；必须 Human 明确回复“发放/确认发放”。
  assert.match(write.description, /发放\/确认发放/);
  assert.match(write.description, /齐套结论.*不构成授权/);
  assert.match(write.description, /高风险写/);
  assert.match(write.description, /非自审审批/);
  assert.match(ERP_WRITE_HUMAN_CONFIRMATION_REQUIRED, /发放\/确认发放/);
  // 旧字段仍标注为忽略（不新增绕过路径）。
  assert.match(write.inputSchema.properties.targetStatus.description, /忽略/);
});

test('全链失败：E001/E002/E003/E004/E009/未知码/无成功码/超时 → 错误码映射、审计 FAILED/DENIED、无成功结果、幂等键 FAILED', async () => {
  for (const item of [
    { stdout: 'E001|工单不存在', exitCode: 1, expected: ERP_ERROR_CODES.NOT_FOUND, outcome: 'FAILED' },
    { stdout: 'E002|工单已作废', exitCode: 1, expected: ERP_ERROR_CODES.STATUS_TRANSITION_DENIED, outcome: 'DENIED' },
    { stdout: 'E003|状态不允许', exitCode: 1, expected: ERP_ERROR_CODES.STATUS_TRANSITION_DENIED, outcome: 'DENIED' },
    { stdout: 'E004|无备料', exitCode: 1, expected: ERP_ERROR_CODES.MATERIAL_LIST_NOT_GENERATED, outcome: 'DENIED' },
    { stdout: 'E009|SQL 错误', exitCode: 1, expected: ERP_ERROR_CODES.PROGRAM_FAILED, outcome: 'FAILED' },
    { stdout: 'E999|未知', exitCode: 0, expected: ERP_ERROR_CODES.PROGRAM_FAILED, outcome: 'FAILED' },
    { stdout: 'I000|ok', exitCode: 0, expected: ERP_ERROR_CODES.PROGRAM_FAILED, outcome: 'FAILED' },
    { stdout: '', exitCode: 9, expected: ERP_ERROR_CODES.PROGRAM_FAILED, outcome: 'FAILED' },
  ]) {
    const source = createFakeReadSource('2');
    const ssh = createFakeSsh(() => sshResult({ stdout: item.stdout, exitCode: item.exitCode }));
    const { adapter, auditSink, idempotencyStore } = createSshAdapter({ source, ssh });
    await assert.rejects(
      writeOnce(adapter),
      (error) => error.code === item.expected && Boolean(error.details.program),
      `stdout=${item.stdout}`,
    );
    assert.equal(source.status, '2', '失败不得改状态（fake 回读仍为 2）');
    const writes = auditSink.events.filter((event) => event.type === 'erp.work_order.status_change');
    assert.equal(writes.at(-1).outcome, item.outcome);
    assert.equal(writes.at(-1).detail.writeMode, 'ssh-program');
    assert.equal(writes.at(-1).detail.target, 'release', '审计必须带 target');
    const expectedProgramCode = /^E\d{1,4}\|/.test(item.stdout) ? item.stdout.slice(0, 4) : null;
    assert.equal(writes.at(-1).detail.programCode, expectedProgramCode, '审计必须带程序 code');
    assert.equal(writes.at(-1).detail.fromStatus, '2', '失败审计记录实际 fromStatus');
    assert.equal(Boolean(writes.at(-1).detail.program), true, '失败审计必须带程序输出摘要');
    // 已尝试写 → 同键重放 IDEMPOTENCY_FAILED（人工对账后换新键）；不再次执行 SSH。
    await assert.rejects(
      writeOnce(adapter),
      (error) => error.code === ERP_ERROR_CODES.IDEMPOTENCY_FAILED,
    );
    assert.equal(idempotencyStore.get(programStoreKey()).state, 'FAILED');
    assert.equal(ssh.calls.length, 1);
  }
});

test('超时/SSH 故障：ERP_PROGRAM_FAILED + 脱敏；无程序输出时审计仍带 writeMode', async () => {
  const source = createFakeReadSource('2');
  const ssh = createFakeSsh(new ErpSshError('TIMEOUT', { observedHostKeySha256: PIN }));
  const { adapter, auditSink } = createSshAdapter({ source, ssh });
  await assert.rejects(
    writeOnce(adapter),
    (error) => error.code === ERP_ERROR_CODES.PROGRAM_FAILED
      && error.details.reasonCode === 'TIMEOUT'
      && error.details.observedHostKeySha256 === PIN
      && !JSON.stringify(error).includes(SSH_PASSWORD),
  );
  const failed = auditSink.events.filter((event) => event.type === 'erp.work_order.status_change').at(-1);
  assert.equal(failed.outcome, 'FAILED');
  assert.equal(failed.detail.writeMode, 'ssh-program');
  assert.equal(failed.detail.fromStatus, '2');
  assert.equal(JSON.stringify(auditSink.events).includes(SSH_PASSWORD), false);
});

test('写链前置不触达 SSH：PDP 拒绝 / 5+ 不在 target 前置 / issue4 不可从 1 / 程序幂等 2->2 返回 unchanged', async () => {
  // task-85：release 的写前状态允许 1/2/3/4（2/3/4 由程序返回 already_released）；5+ 才前置拒绝。
  const blockedSource = createFakeReadSource('5');
  const blockedSsh = createFakeSsh();
  const { adapter: blockedAdapter } = createSshAdapter({ source: blockedSource, ssh: blockedSsh });
  await assert.rejects(
    writeOnce(blockedAdapter),
    (error) => error.code === ERP_ERROR_CODES.STATUS_TRANSITION_DENIED,
  );
  assert.equal(blockedSsh.calls.length, 0, '前置拒绝不得执行程序');

  // task-85：issue4 只允许 2/3/4；sfb04=1 前置拒绝，不执行程序。
  const issueSource = createFakeReadSource('1');
  const issueSsh = createFakeSsh();
  const { adapter: issueAdapter } = createSshAdapter({ source: issueSource, ssh: issueSsh });
  await assert.rejects(
    writeOnce(issueAdapter, { target: 'issue4', idempotencyKey: 'issue-from-1' }),
    (error) => error.code === ERP_ERROR_CODES.STATUS_TRANSITION_DENIED
      && error.details.target === 'issue4',
  );
  assert.equal(issueSsh.calls.length, 0);

  const deniedSource = createFakeReadSource('2');
  const deniedSsh = createFakeSsh();
  const denied = createErpAdapter({
    env: {},
    settings: realSettings(),
    backend: 'oracle-db',
    dbSettings: DB_SETTINGS,
    dataSource: deniedSource,
    // 无匹配策略 → DENY
    authorizer: createAllowAuthorizer({ rows: [] }),
    auditSink: createCaptureAuditSink(),
    sshClient: deniedSsh,
    sshSettings: SSH_SETTINGS,
    writeBackend: 'ssh-program',
    secretResolver: SECRET_RESOLVER,
    nodeEnv: 'test',
  });
  await assert.rejects(
    writeOnce(denied),
    (error) => error.code === ERP_ERROR_CODES.WRITE_DENIED,
  );
  assert.equal(deniedSsh.calls.length, 0);

  // 程序对当前状态幂等（输出 2->2、回读 2）→ changed=false + ALREADY_AT_TARGET_STATUS（实际未变）。
  const idemSource = createFakeReadSource('2');
  const idemSsh = createFakeSsh(() => {
    idemSource.setStatus('2');
    return sshResult({ stdout: 'E000|发放成功 sfb04 2->2, sfb24=N' });
  });
  const { adapter: idemAdapter, auditSink: idemAudit } = createSshAdapter({ source: idemSource, ssh: idemSsh });
  const unchanged = await writeOnce(idemAdapter);
  assert.equal(unchanged.changed, false);
  assert.equal(unchanged.fromStatus, '2');
  assert.equal(unchanged.toStatus, '2');
  assert.equal(unchanged.reasonCode, 'ALREADY_AT_TARGET_STATUS');
  assert.equal(unchanged.writeMode, 'ssh-program');
  assert.equal(idemSsh.calls.length, 1);
  const idemOutcomes = idemAudit.events
    .filter((event) => event.type === 'erp.work_order.status_change')
    .map((event) => event.outcome);
  assert.deepEqual(idemOutcomes, ['ATTEMPTED', 'UNCHANGED']);
});

/* ==================== 5) 回滚开关：db-update 不装饰 ==================== */

test('ERP_WRITE_BACKEND=db-update：不使用 SSH；保留旧数据源 UPDATE 路径', async () => {
  const source = createFakeReadSource('2');
  let updates = 0;
  source.updateWorkOrderStatus = async () => {
    updates += 1;
    source.setStatus('4');
    return {
      row: {
        sfb01: WORK_ORDER,
        sfb02: 1,
        sfb04: '4',
        sfb05: 'FG-AEMF-2112',
        sfb07: 'A',
        sfb08: 100,
        sfb13: null,
        sfb22: null,
        sfb221: null,
        sfb23: 'Y',
        sfb102: 'L1',
        sfbacti: 'Y',
      },
      changed: true,
      writeMode: 'db-update',
    };
  };
  const ssh = createFakeSsh();
  const { adapter } = createSshAdapter({ source, ssh, writeBackend: 'db-update' });
  const result = await writeOnce(adapter);
  assert.equal(result.writeMode, 'db-update');
  assert.equal(result.target, undefined, '旧后端忽略两阶段 target');
  assert.equal(updates, 1);
  assert.equal(ssh.calls.length, 0);
});
