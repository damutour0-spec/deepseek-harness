// P0-7（task-83）：ERP 写路径改为 SSH 程序更新（fglrun czzp003）—— fake SSH 单测。
//
// 诚实性：
//   - 本文件**不连接真实 ERP/SSH**：所有 SSH 执行走注入的 fake client；Oracle 回读走 fake 数据源；
//   - 真实只读 SSH 探测见 task-83 报告 / runbook §11；
//   - **真实程序写 NOT RUN**（等 Human 授权测试工单）；PDP/审批/幂等/审计写链复用既有实现。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import {
  assertErpSshConfiguration,
  assertProgramWorkOrderNo,
  buildCzzp003Command,
  computeHostKeyFingerprint,
  createErpAdapter,
  createErpSshProgramWriter,
  createMemoryErpIdempotencyStore,
  createSshProgramErpDataSource,
  ERP_CZZP003_PROGRAM,
  ERP_ERROR_CODES,
  ErpError,
  ErpSshError,
  erpSshConfigView,
  loadErpSshSettings,
  loadErpWriteBackendSettings,
  normalizeSshHostKeyFingerprint,
  parseErpWriteBackend,
  parseProgramErrorCode,
  parseSshCredentialPayload,
  sanitizeProgramText,
} from '../src/integrations/erp-index.ts';
import { createAllowAuthorizer } from './fixtures/erp-pdp.mjs';

const ACTOR = { subjectId: 'u-ssh-program', kind: 'human', tenantId: 'tenant-a', roles: ['kitting-operator'] };
const WORK_ORDER = 'AEMF-21120001';
const SSH_PASSWORD = 'fake-ssh-password-not-a-real-credential';
const PIN = 'SHA256:q8zx2PV21owhzxreGOI8nfWD96Hotx4GoW8/vKoROyE';
const CONNECT_STRING = '192.168.1.246:1521/topprod';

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

function createSshAdapter({ source, ssh, auditSink = createCaptureAuditSink(), writeBackend = 'ssh-program' } = {}) {
  const adapter = createErpAdapter({
    env: {},
    settings: realSettings(),
    backend: 'oracle-db',
    dbSettings: DB_SETTINGS,
    dataSource: source ?? createFakeReadSource('2'),
    authorizer: createAllowAuthorizer(),
    auditSink,
    idempotencyStore: createMemoryErpIdempotencyStore(),
    sshClient: ssh ?? createFakeSsh(() => sshResult({ stdout: 'OK' })),
    sshSettings: SSH_SETTINGS,
    writeBackend,
    secretResolver: SECRET_RESOLVER,
    nodeEnv: 'test',
  });
  return { adapter, auditSink };
}

async function writeOnce(adapter, overrides = {}) {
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
    `. /u1/usr/profile/profile.topprod >/dev/null 2>&1; cd /u1/topprod/topcust/czz/42r && fglrun ./${ERP_CZZP003_PROGRAM} '${WORK_ORDER}'`,
  );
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

/* ==================== 2) 程序输出映射（fake SSH） ==================== */

test('程序输出映射：rc=0 候选成功；E001/E002 映射；未知码/非零退出/超时/连接失败 → PROGRAM_FAILED', async () => {
  const run = (stdout, exitCode = 0) => createFakeSsh(() => sshResult({ stdout, exitCode }));
  const execute = (ssh) => createErpSshProgramWriter({
    settings: SSH_SETTINGS,
    secretResolver: SECRET_RESOLVER,
    sshClient: ssh,
  }).execute(WORK_ORDER);

  const ok = await execute(run('I000|状态变更成功'));
  assert.equal(ok.run.exitCode, 0);
  assert.equal(ok.run.code, null, '未知成功输出码不猜测为错误码');
  assert.match(ok.run.stdout, /I000/);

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

test('程序输出摘要：单行/去控制符/截断 + 口令赋值脱敏；解析只取首个 Exxx 行', () => {
  assert.equal(sanitizeProgramText('a\r\nb\tc\u0000d'), 'a b c d');
  assert.equal(sanitizeProgramText('password=super-secret'), 'password=***');
  assert.equal(sanitizeProgramText('x'.repeat(600), 10), `${'x'.repeat(10)}...[truncated]`);
  assert.deepEqual(parseProgramErrorCode('noise\nE002|已作废\nE001|后一个'), { code: 'E002', message: '已作废' });
  assert.deepEqual(parseProgramErrorCode('I000|OK'), { code: null, message: null });
});

/* ==================== 3) 数据源 wrapper：回读 Oracle 校验 ==================== */

test('wrapper 成功：程序 rc=0 + 回读 sfb04=4 → changed=true、writeMode=ssh-program', async () => {
  const source = createFakeReadSource('1');
  const ssh = createFakeSsh(() => {
    source.setStatus('4');
    return sshResult({ stdout: 'I000|ok' });
  });
  const writer = createErpSshProgramWriter({ settings: SSH_SETTINGS, secretResolver: SECRET_RESOLVER, sshClient: ssh });
  const dataSource = createSshProgramErpDataSource({ base: source, writer });
  const written = await dataSource.updateWorkOrderStatus({
    workOrderNo: WORK_ORDER,
    fromStatus: '1',
    targetStatus: '4',
    reason: 'kitting',
    idempotencyKey: 'k',
  });
  assert.equal(written.changed, true);
  assert.equal(written.writeMode, 'ssh-program');
  assert.equal(String(written.row.sfb04), '4');
  assert.equal(written.program.exitCode, 0);
  assert.equal(source.writes, 0, '不得调用 Oracle UPDATE');
  assert.equal(ssh.calls.length, 1);
});

test('wrapper 回读失败：rc=0 但 sfb04 仍为 1 / 行缺失 / 读失败 → ERP_PROGRAM_VERIFY_FAILED（不报成功）', async () => {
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

  const notChanged = createFakeReadSource('1');
  await assert.rejects(
    call(createSshProgramErpDataSource({ base: notChanged, writer: writerFor(createFakeSsh(() => sshResult({ stdout: 'I000|ok' }))) })),
    (error) => error.code === ERP_ERROR_CODES.PROGRAM_VERIFY_FAILED
      && error.details.reasonCode === 'STATUS_NOT_TARGET'
      && error.details.actual === '1'
      && error.details.program.stdout.includes('I000'),
  );

  const missing = createFakeReadSource('1');
  missing.selectWorkOrder = async () => null;
  await assert.rejects(
    call(createSshProgramErpDataSource({ base: missing, writer: writerFor(createFakeSsh(() => sshResult())) })),
    (error) => error.code === ERP_ERROR_CODES.PROGRAM_VERIFY_FAILED
      && error.details.reasonCode === 'READBACK_MISSING',
  );

  const broken = createFakeReadSource('1');
  broken.failReadWith(new ErpError(ERP_ERROR_CODES.DB_CONNECT_FAILED, 'db down'));
  await assert.rejects(
    call(createSshProgramErpDataSource({ base: broken, writer: writerFor(createFakeSsh(() => sshResult())) })),
    (error) => error.code === ERP_ERROR_CODES.PROGRAM_VERIFY_FAILED
      && error.details.reasonCode === 'READBACK_FAILED'
      && error.details.causeCode === ERP_ERROR_CODES.DB_CONNECT_FAILED,
  );
});

/* ==================== 4) 全链：PDP + 审批 + 幂等 + 审计 ==================== */

test('全链成功：SSH 程序写 + 回读；审计 detail.writeMode=ssh-program 与程序输出摘要（无口令）', async () => {
  const source = createFakeReadSource('2');
  const ssh = createFakeSsh(() => {
    source.setStatus('4');
    return sshResult({ stdout: 'I000|状态更新完成\n' });
  });
  const { adapter, auditSink } = createSshAdapter({ source, ssh });

  const result = await writeOnce(adapter);
  assert.equal(result.changed, true);
  assert.equal(result.fromStatus, '2');
  assert.equal(result.toStatus, '4');
  assert.equal(result.writeMode, 'ssh-program');
  assert.equal(result.program.exitCode, 0);
  assert.match(result.program.stdout, /I000/);
  assert.equal(result.auditEventIds.length >= 2, true);
  assert.equal(ssh.calls.length, 1);
  assert.equal(
    ssh.calls[0].command,
    `. /u1/usr/profile/profile.topprod >/dev/null 2>&1; cd /u1/topprod/topcust/czz/42r && fglrun ./${ERP_CZZP003_PROGRAM} '${WORK_ORDER}'`,
  );

  const writes = auditSink.events.filter((event) => event.type === 'erp.work_order.status_change');
  assert.deepEqual(writes.map((event) => event.outcome), ['ATTEMPTED', 'SUCCEEDED']);
  for (const event of writes) {
    assert.equal(event.detail.writeMode, 'ssh-program');
  }
  assert.equal(writes[1].detail.program.exitCode, 0);
  assert.match(writes[1].detail.program.stdout, /I000/);
  assert.equal(JSON.stringify(auditSink.events).includes(SSH_PASSWORD), false);
  assert.equal(JSON.stringify(result).includes(SSH_PASSWORD), false);
});

test('全链失败：E001/E002/未知码/超时 → 错误码映射、审计 FAILED、无成功结果、幂等键 FAILED', async () => {
  for (const item of [
    { stdout: 'E001|工单不存在', exitCode: 1, expected: ERP_ERROR_CODES.NOT_FOUND, outcome: 'FAILED' },
    { stdout: 'E002|工单已作废', exitCode: 1, expected: ERP_ERROR_CODES.STATUS_TRANSITION_DENIED, outcome: 'DENIED' },
    { stdout: 'E999|未知', exitCode: 0, expected: ERP_ERROR_CODES.PROGRAM_FAILED, outcome: 'FAILED' },
    { stdout: '', exitCode: 9, expected: ERP_ERROR_CODES.PROGRAM_FAILED, outcome: 'FAILED' },
  ]) {
    const source = createFakeReadSource('2');
    const ssh = createFakeSsh(() => sshResult({ stdout: item.stdout, exitCode: item.exitCode }));
    const { adapter, auditSink } = createSshAdapter({ source, ssh });
    await assert.rejects(
      writeOnce(adapter),
      (error) => error.code === item.expected && Boolean(error.details.program),
      `stdout=${item.stdout}`,
    );
    assert.equal(source.status, '2', '失败不得改状态（fake 回读仍为 2）');
    const writes = auditSink.events.filter((event) => event.type === 'erp.work_order.status_change');
    assert.equal(writes.at(-1).outcome, item.outcome);
    assert.equal(writes.at(-1).detail.writeMode, 'ssh-program');
    assert.equal(Boolean(writes.at(-1).detail.program), true, '失败审计必须带程序输出摘要');
    // 已尝试写 → 同键重放 IDEMPOTENCY_FAILED（人工对账后换新键）；不再次执行 SSH。
    await assert.rejects(
      writeOnce(adapter),
      (error) => error.code === ERP_ERROR_CODES.IDEMPOTENCY_FAILED,
    );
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
  assert.equal(JSON.stringify(auditSink.events).includes(SSH_PASSWORD), false);
});

test('写链前置不触达 SSH：PDP 拒绝 / 已是 4 unchanged', async () => {
  const source = createFakeReadSource('4');
  const ssh = createFakeSsh();
  const { adapter } = createSshAdapter({ source, ssh });
  const unchanged = await writeOnce(adapter);
  assert.equal(unchanged.changed, false);
  assert.equal(unchanged.reasonCode, 'ALREADY_AT_TARGET_STATUS');
  assert.equal(unchanged.writeMode, 'ssh-program');
  assert.equal(ssh.calls.length, 0, 'unchanged 不得执行程序');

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
  assert.equal(updates, 1);
  assert.equal(ssh.calls.length, 0);
});
