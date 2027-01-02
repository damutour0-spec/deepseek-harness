// M5 预热（3a，E0 纯离线单测）：EVA L3 BusinessOutcome 脱敏经验回流契约、白名单投影与敏感信息红扫门禁。
// 覆盖：
// - EVA_L3_FEEDBACK_ENABLED 默认 OFF 与非法值一律 fail-closed（EVA_L3_FEEDBACK_DISABLED，零输出零副作用）；
// - DAG Kill-Switch（文件哨兵 / 内存锁存 / FS 异常）联动 fail-closed（EVA_L3_KILL_SWITCH_ACTIVE）；
// - 治理前置校验：frozen_task_spec_verified=false、缺失/非法 digest、跨租户不匹配、未知模板 → fail-closed 且零跨租户泄漏；
// - 正常脱敏回流（显式启用 EVA_L3_FEEDBACK_ENABLED='true'|'1'）→ 精确白名单投影 + 稳定摘要 + 结构化/纯哈希 WAL 审计；
// - 敏感信息红扫全覆盖（Bearer / API Key / GitHub PAT / JWT / 密码 / PEM 私钥 / 本地私钥路径 / DB 连接串 / 手机号 /
//   身份证 / 邮箱）+ 未声明原始字段（raw_response / order_notes / prompt / stdout / operator_name）→ 全部 fail-closed，
//   且返回值与审计对象中绝不回显敏感原文。
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  DAILY_PRODUCTION_REPORT_RO_TEMPLATE,
  WORKSTATION_KITTING_LOOKUP_RO_TEMPLATE,
  buildPilotFrozenTaskForFixture,
} from '../dag-pilot-templates.mjs';
import { executeDagTask } from '../dag-runner.mjs';
import {
  EVA_L3_BUSINESS_OUTCOME_FIELDS,
  EVA_L3_BUSINESS_OUTCOME_SCHEMA_VERSION,
  EVA_L3_REASON_CODES,
  buildBusinessOutcomePayloadFromDagResult,
  emitEvaL3BusinessOutcome,
  isEvaL3FeedbackEnabled,
  scanForSensitiveData,
  validateAndProjectBusinessOutcome,
} from '../eva-l3-feedback.mjs';
import { createToolEventReporter } from '../tool-events.mjs';

const FIXED_NOW = '2027-01-02T03:00:00.000Z';

function makeValidPayload(overrides = {}) {
  return {
    schema_version: EVA_L3_BUSINESS_OUTCOME_SCHEMA_VERSION,
    outcome_id: 'bo.pilot.20270102.001',
    tenant_id: 'tenant-a',
    template_id: 'workstation-kitting-lookup-ro',
    task_definition_id: 'td.pilot.workstation-kitting-lookup-ro',
    frozen_spec_digest: WORKSTATION_KITTING_LOOKUP_RO_TEMPLATE.dagSpecDigest,
    execution_mode: 'DAG_DETERMINISTIC',
    outcome_status: 'SUCCEEDED',
    duration_ms: 142,
    step_count: 7,
    tool_call_count: 3,
    error_code: null,
    metrics_summary: {
      total_items: 10,
      shortage_count: 1,
      rework_count: 2,
      kitting_rate_pct: 90,
    },
    desensitized_tags: ['m5-pilot', 'ro-kitting'],
    correlation_id: 'corr.pilot.001',
    lease_id: 'lease.pilot.001',
    recorded_at: FIXED_NOW,
    ...overrides,
  };
}

function makeVerifiedContext(overrides = {}) {
  return {
    frozen_task_spec_verified: true,
    tenant_id: 'tenant-a',
    task_run_id: 'run.pilot.eva.1',
    session_id: 'ses.pilot.eva.1',
    ...overrides,
  };
}

test('EVA-L3-01: EVA_L3_FEEDBACK_ENABLED 默认 OFF 及非精确 true/1（含空白）一律 fail-closed 且零副作用', () => {
  assert.equal(isEvaL3FeedbackEnabled({}), false);
  for (const val of [undefined, null, '', 'false', '0', 'TRUE', 'yes', 'on', '2', 'enabled', ' true ', ' 1 ', 'true\n', '\t1', true, 1]) {
    assert.equal(isEvaL3FeedbackEnabled({ EVA_L3_FEEDBACK_ENABLED: val }), false, `val=${String(val)}`);
    let emitCalled = 0;
    let auditCalled = 0;
    const res = emitEvaL3BusinessOutcome({
      env: { EVA_L3_FEEDBACK_ENABLED: val },
      context: makeVerifiedContext(),
      payload: makeValidPayload(),
      onEmit: () => { emitCalled += 1; },
      onAudit: () => { auditCalled += 1; },
      now: () => FIXED_NOW,
    });
    assert.equal(res.emitted, false);
    assert.equal(res.reasonCode, EVA_L3_REASON_CODES.EVA_L3_FEEDBACK_DISABLED);
    assert.equal(res.outcome, null);
    assert.equal(res.outcomeDigest, null);
    assert.equal(emitCalled, 0);
    assert.equal(auditCalled, 0);
  }
  assert.equal(isEvaL3FeedbackEnabled({ EVA_L3_FEEDBACK_ENABLED: 'true' }), true);
  assert.equal(isEvaL3FeedbackEnabled({ EVA_L3_FEEDBACK_ENABLED: '1' }), true);
});

test('EVA-L3-02: Kill-Switch（内存锁存 / 哨兵文件 / FS 异常）激活时确定性 fail-closed', () => {
  const envOn = { EVA_L3_FEEDBACK_ENABLED: 'true' };

  // 1) 内存锁存
  let emittedCount = 0;
  const rLatched = emitEvaL3BusinessOutcome({
    env: envOn,
    context: makeVerifiedContext(),
    payload: makeValidPayload(),
    runtimeKillSwitch: true,
    onEmit: () => { emittedCount += 1; },
    now: () => FIXED_NOW,
  });
  assert.equal(rLatched.emitted, false);
  assert.equal(rLatched.reasonCode, EVA_L3_REASON_CODES.EVA_L3_KILL_SWITCH_ACTIVE);
  assert.equal(rLatched.killSwitchState, 'LATCHED');
  assert.equal(emittedCount, 0);

  // 2) 文件哨兵 + 3) FS 异常
  const dir = mkdtempSync(join(tmpdir(), 'eva-l3-ks-'));
  const ksFile = join(dir, 'dag-runner.kill');
  try {
    writeFileSync(ksFile, 'stop');
    const rFile = emitEvaL3BusinessOutcome({
      env: { ...envOn, DAG_RUNNER_KILL_SWITCH_FILE: ksFile },
      context: makeVerifiedContext(),
      payload: makeValidPayload(),
      onEmit: () => { emittedCount += 1; },
      now: () => FIXED_NOW,
    });
    assert.equal(rFile.emitted, false);
    assert.equal(rFile.reasonCode, EVA_L3_REASON_CODES.EVA_L3_KILL_SWITCH_ACTIVE);
    assert.equal(rFile.killSwitchState, 'FILE_SENTINEL');

    const audits = [];
    const rFsErr = emitEvaL3BusinessOutcome({
      env: { ...envOn, DAG_RUNNER_KILL_SWITCH_FILE: ksFile },
      context: makeVerifiedContext(),
      payload: makeValidPayload(),
      statFn: () => {
        const err = new Error('simulated fs error');
        err.code = 'EACCES';
        throw err;
      },
      warn: () => {},
      onEmit: () => { emittedCount += 1; },
      onAudit: (evt) => audits.push(evt),
      now: () => FIXED_NOW,
    });
    assert.equal(rFsErr.emitted, false);
    assert.equal(rFsErr.reasonCode, EVA_L3_REASON_CODES.EVA_L3_KILL_SWITCH_ACTIVE);
    assert.equal(rFsErr.killSwitchState, 'FS_ERROR_FAIL_CLOSED');
    assert.equal(emittedCount, 0);
    assert.ok(audits.some((e) => e.eventType === 'eva.l3.feedback.blocked'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('EVA-L3-03: 治理前置校验 — 未验签 frozen_task_spec / 缺失 digest / 跨租户不匹配 / 未知模板全部 fail-closed 且不泄漏 task_definition_id', () => {
  const envOn = { EVA_L3_FEEDBACK_ENABLED: 'true' };

  // 1) frozen_task_spec_verified=false
  const auditsUnv = [];
  const rUnv = emitEvaL3BusinessOutcome({
    env: envOn,
    context: makeVerifiedContext({ frozen_task_spec_verified: false }),
    payload: makeValidPayload({ task_definition_id: 'td.secret.cross.tenant' }),
    onAudit: (e) => auditsUnv.push(e),
    now: () => FIXED_NOW,
  });
  assert.equal(rUnv.emitted, false);
  assert.equal(rUnv.reasonCode, EVA_L3_REASON_CODES.EVA_L3_FROZEN_SPEC_UNVERIFIED);
  assert.equal(rUnv.auditEvent.task_definition_id, null);
  assert.equal(JSON.stringify(auditsUnv).includes('td.secret.cross.tenant'), false);

  // 2) 缺失 / 非法 frozen_spec_digest
  const rBadDigest = emitEvaL3BusinessOutcome({
    env: envOn,
    context: makeVerifiedContext(),
    payload: makeValidPayload({ frozen_spec_digest: 'md5:not-allowed' }),
    now: () => FIXED_NOW,
  });
  assert.equal(rBadDigest.emitted, false);
  assert.equal(rBadDigest.reasonCode, EVA_L3_REASON_CODES.EVA_L3_FROZEN_DIGEST_INVALID);

  // 3) 跨租户不匹配（绝不泄漏 task_definition_id）
  const auditsTenant = [];
  const rCrossTenant = emitEvaL3BusinessOutcome({
    env: envOn,
    context: makeVerifiedContext({ expected_tenant_id: 'tenant-a' }),
    payload: makeValidPayload({ tenant_id: 'tenant-b', task_definition_id: 'td.tenant-b.private' }),
    onAudit: (e) => auditsTenant.push(e),
    now: () => FIXED_NOW,
  });
  assert.equal(rCrossTenant.emitted, false);
  assert.equal(rCrossTenant.reasonCode, EVA_L3_REASON_CODES.EVA_L3_TENANT_MISMATCH);
  assert.equal(rCrossTenant.auditEvent.task_definition_id, null);
  assert.equal(rCrossTenant.auditEvent.tenant_id, null);
  assert.equal(JSON.stringify(auditsTenant).includes('td.tenant-b.private'), false);

  // 4) 未知模板
  const rUnknownTpl = emitEvaL3BusinessOutcome({
    env: envOn,
    context: makeVerifiedContext(),
    payload: makeValidPayload({ template_id: 'arbitrary-unregistered-template' }),
    now: () => FIXED_NOW,
  });
  assert.equal(rUnknownTpl.emitted, false);
  assert.equal(rUnknownTpl.reasonCode, EVA_L3_REASON_CODES.EVA_L3_TEMPLATE_NOT_ALLOWED);
  assert.equal(rUnknownTpl.auditEvent.task_definition_id, null);
});

test('EVA-L3-04: 正常脱敏 BusinessOutcome 回流 + 从试点 DAG 结果安全投影 + 纯哈希 WAL 审计兼容', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'eva-l3-emit-'));
  try {
    const walSent = [];
    const toolEvents = createToolEventReporter({
      directory: dir,
      send: async (evt) => walSent.push(evt),
      instanceId: 'dsh-eva-01',
      nodeId: 'node-eva-01',
    });

    // 先离线跑通 daily-production-report-ro，再安全投影为 EVA L3 BusinessOutcome
    const task = buildPilotFrozenTaskForFixture('daily-production-report-ro', {
      taskRunId: 'run.eva.e2e.1',
      tenantId: 'tenant-a',
      input: {
        lineCode: 'LINE-B02',
        shiftDate: '2027-01-02',
        shiftCode: 'NIGHT',
        workOrderNo: 'WO-RAW-SECRET-999',
        productNo: 'PART-RAW-777',
      },
      correlationId: 'corr.eva.e2e.1',
    });

    const dagRes = await executeDagTask({
      task,
      plan: DAILY_PRODUCTION_REPORT_RO_TEMPLATE.plan,
      expectedDagSpecDigest: DAILY_PRODUCTION_REPORT_RO_TEMPLATE.dagSpecDigest,
      sessionContext: { sessionId: 'ses.eva.1', leaseId: 'lease.eva.1', leaseGeneration: 1 },
      deps: {
        getGatewayRit: async () => ({ ok: true, token: 'offline-rit.h.p.s', remainingSeconds: 300 }),
        postGatewayMcpCheck: async () => ({ allowed: true, requestId: 'gw-eva-1' }),
        postMcpToolCall: async ({ tool }) => {
          if (tool === 'erp.query_work_order') {
            return { ok: true, data: { workOrderNo: 'WO-RAW-SECRET-999', status: 'RELEASED', customerNote: 'DO_NOT_LEAK_NOTE' }, decisionId: 'dec-1' };
          }
          if (tool === 'erp.query_work_order_materials') {
            return { ok: true, data: { lines: [{ materialCode: 'MAT-1', requiredQty: 60 }, { materialCode: 'MAT-2', requiredQty: 40 }] }, decisionId: 'dec-2' };
          }
          return { ok: true, data: { items: [{ recordId: 'Q-1', description: 'RAW_DEFECT_DESC', badAmount: 2 }] }, decisionId: 'dec-3' };
        },
      },
    });
    assert.equal(dagRes.ok, true);

    const payload = buildBusinessOutcomePayloadFromDagResult({
      templateId: 'daily-production-report-ro',
      tenantId: 'tenant-a',
      task,
      dagResult: dagRes,
      desensitizedTags: ['shift:night', 'pilot-ro', 'shift:night'],
      now: () => FIXED_NOW,
    });

    const emittedRecords = [];
    const audits = [];
    const res = emitEvaL3BusinessOutcome({
      env: { EVA_L3_FEEDBACK_ENABLED: 'true' },
      context: makeVerifiedContext({
        task_run_id: task.id,
        session_id: 'ses.eva.1',
        expected_frozen_spec_digest: DAILY_PRODUCTION_REPORT_RO_TEMPLATE.dagSpecDigest,
      }),
      payload,
      onEmit: (outcome, meta) => emittedRecords.push({ outcome, meta }),
      onAudit: (evt) => audits.push(evt),
      toolEvents,
      now: () => FIXED_NOW,
    });
    await toolEvents.flush();

    assert.equal(res.emitted, true);
    assert.equal(res.reasonCode, EVA_L3_REASON_CODES.EVA_L3_EMITTED);
    assert.match(res.outcomeDigest, /^sha256:[0-9a-f]{64}$/);
    assert.equal(Object.isFrozen(res.outcome), true);
    assert.deepEqual(Object.keys(res.outcome).sort(), [...EVA_L3_BUSINESS_OUTCOME_FIELDS].sort());
    assert.equal(res.outcome.schema_version, EVA_L3_BUSINESS_OUTCOME_SCHEMA_VERSION);
    assert.equal(res.outcome.tenant_id, 'tenant-a');
    assert.equal(res.outcome.template_id, 'daily-production-report-ro');
    assert.equal(res.outcome.outcome_status, 'SUCCEEDED');
    assert.equal(res.outcome.step_count, 7);
    assert.equal(res.outcome.tool_call_count, 3);
    assert.equal(res.outcome.error_code, null);
    assert.deepEqual(res.outcome.metrics_summary, {
      material_line_count: 2,
      total_required_qty: 100,
      defect_record_count: 1,
      total_bad_amount: 2,
    });
    assert.deepEqual(res.outcome.desensitized_tags, ['pilot-ro', 'shift:night']);

    // 确认原始工单号、客户备注、缺陷正文均未进入脱敏 BusinessOutcome 与审计日志
    const serializedAll = JSON.stringify({ res, emittedRecords, audits, walSent });
    assert.equal(serializedAll.includes('WO-RAW-SECRET-999'), false);
    assert.equal(serializedAll.includes('DO_NOT_LEAK_NOTE'), false);
    assert.equal(serializedAll.includes('RAW_DEFECT_DESC'), false);

    assert.equal(emittedRecords.length, 1);
    assert.equal(emittedRecords[0].meta.outcomeDigest, res.outcomeDigest);
    assert.equal(audits.length, 1);
    assert.equal(audits[0].eventType, 'eva.l3.feedback.emitted');
    assert.equal(walSent.length, 1);
    assert.equal(walSent[0].toolId, 'eva.l3.business_outcome');
    assert.equal(walSent[0].resultCode, 'SUCCESS');
    assert.match(walSent[0].resultHash, /^sha256:[0-9a-f]{64}$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('EVA-L3-05: 敏感信息红扫门禁全覆盖且报错/审计绝不回显敏感原文', () => {
  const envOn = { EVA_L3_FEEDBACK_ENABLED: '1' };

  // 动态拼接合成测试样本，确保仓库内不含真实凭据字面量同时完整覆盖红扫规则
  const syntheticCases = [
    { name: 'bearer_token', field: 'correlation_id', value: 'Bearer ' + 'tok_' + 'AbCdEf123456', expectRule: 'bearer_token' },
    { name: 'sk_api_key', field: 'correlation_id', value: 'sk-' + 'syntheticKey9876543210', expectRule: 'sk_api_key' },
    { name: 'github_pat', field: 'correlation_id', value: 'ghp_' + 'a1b2c3d4e5f6g7h8i9j0', expectRule: 'github_token' },
    { name: 'jwt_compact', field: 'correlation_id', value: 'eyJ' + 'hbGciOiJIUzI1NiJ9.' + 'eyJzdWIiOiJ0ZXN0In0.' + 'SflKxwRJSMeKKF2QT4fwp', expectRule: 'jwt_compact' },
    { name: 'password_assignment', field: 'correlation_id', value: 'pass' + 'word=SyntheticPass99', expectRule: 'secret_keyword_assignment' },
    { name: 'api_key_assignment', field: 'correlation_id', value: 'api_' + 'key:synthetic_val_88', expectRule: 'secret_keyword_assignment' },
    { name: 'pem_private_key', field: 'correlation_id', value: ['-----BEGIN', 'RSA PRIVATE KEY-----'].join(' '), expectRule: 'pem_private_key' },
    { name: 'windows_key_path', field: 'correlation_id', value: 'E:' + '\\' + 'key' + '\\' + 'node-cert.pem', expectRule: 'windows_secret_path' },
    { name: 'unix_run_secrets', field: 'correlation_id', value: '/run/' + 'secrets/db_creds', expectRule: 'unix_secret_path' },
    { name: 'eaagp_runtime_security', field: 'correlation_id', value: '/opt/eaagp/' + '.runtime/security/ca.key', expectRule: 'unix_secret_path' },
    { name: 'postgres_uri', field: 'correlation_id', value: 'postgres://' + 'demo_user:demo_pw@127.0.0.1:5432/eaagp', expectRule: 'db_connection_uri' },
    { name: 'mysql_uri', field: 'correlation_id', value: 'mysql://' + 'ro_user:ro_pw@127.0.0.1:3306/qms', expectRule: 'db_connection_uri' },
    { name: 'oracle_uri', field: 'correlation_id', value: 'oracle://' + 'erp_ro:erp_pw@127.0.0.1:1521/orcl', expectRule: 'db_connection_uri' },
    { name: 'pii_cn_mobile', field: 'desensitized_tags', value: ['tel:13800138000'], expectRule: 'pii_cn_mobile', rawNeedle: '13800138000' },
    { name: 'pii_cn_id_card', field: 'desensitized_tags', value: ['id:11010519900101123X'], expectRule: 'pii_cn_id_card', rawNeedle: '11010519900101123X' },
    { name: 'pii_email', field: 'desensitized_tags', value: ['operator@factory-demo.invalid'], expectRule: 'pii_email', rawNeedle: 'operator@factory-demo.invalid' },
  ];

  for (const tc of syntheticCases) {
    let emitted = 0;
    const audits = [];
    const payload = makeValidPayload({ [tc.field]: tc.value });
    const res = emitEvaL3BusinessOutcome({
      env: envOn,
      context: makeVerifiedContext(),
      payload,
      onEmit: () => { emitted += 1; },
      onAudit: (evt) => audits.push(evt),
      now: () => FIXED_NOW,
    });

    assert.equal(res.emitted, false, tc.name);
    assert.equal(res.reasonCode, EVA_L3_REASON_CODES.EVA_L3_SENSITIVE_DATA_BLOCKED, tc.name);
    assert.equal(emitted, 0, tc.name);
    assert.ok(res.matchedRules.includes(tc.expectRule), `${tc.name}: expected ${tc.expectRule}, got ${res.matchedRules}`);
    assert.equal(audits.length, 1, tc.name);
    assert.equal(audits[0].reason_code, EVA_L3_REASON_CODES.EVA_L3_SENSITIVE_DATA_BLOCKED);

    // 红线验证：返回值和审计对象中绝不能回显任何敏感原文
    const needle = tc.rawNeedle ?? String(tc.value);
    const dumped = JSON.stringify({ res, audits });
    assert.equal(dumped.includes(needle), false, `${tc.name}: must NEVER echo sensitive value in result/audit`);
  }

  // 直接测试 scanForSensitiveData：合法 SHA-256 摘要不会误报 PII
  const trickyDigest = 'sha256:a13812345678f' + '0'.repeat(51);
  assert.equal(scanForSensitiveData({ frozen_spec_digest: trickyDigest }).clean, true);
});

test('EVA-L3-06: 未声明原始字段与非法 error_code / metrics_summary 额外字段一律 fail-closed 拒绝且不回显原文', () => {
  const envOn = { EVA_L3_FEEDBACK_ENABLED: 'true' };

  const undeclaredCases = [
    { key: 'raw_response', value: { workOrderBody: 'SECRET_ERP_ROW' } },
    { key: 'prompt', value: 'system prompt text DO_NOT_ECHO' },
    { key: 'stdout', value: 'raw cli output DO_NOT_ECHO' },
    { key: 'order_notes', value: 'customer urgent note DO_NOT_ECHO' },
    { key: 'operator_name', value: 'Zhang San DO_NOT_ECHO' },
  ];

  for (const uc of undeclaredCases) {
    let emitted = 0;
    const audits = [];
    const res = emitEvaL3BusinessOutcome({
      env: envOn,
      context: makeVerifiedContext(),
      payload: makeValidPayload({ [uc.key]: uc.value }),
      onEmit: () => { emitted += 1; },
      onAudit: (evt) => audits.push(evt),
      now: () => FIXED_NOW,
    });
    assert.equal(res.emitted, false, uc.key);
    assert.equal(res.reasonCode, EVA_L3_REASON_CODES.EVA_L3_UNKNOWN_FIELD_FORBIDDEN, uc.key);
    assert.equal(res.blockedField, uc.key);
    assert.equal(emitted, 0);
    assert.equal(JSON.stringify({ res, audits }).includes('DO_NOT_ECHO'), false);
    assert.equal(JSON.stringify({ res, audits }).includes('SECRET_ERP_ROW'), false);
  }

  // metrics_summary 未声明指标键拒绝
  const rBadMetric = emitEvaL3BusinessOutcome({
    env: envOn,
    context: makeVerifiedContext(),
    payload: makeValidPayload({ metrics_summary: { total_items: 5, raw_unit_price: 999 } }),
    now: () => FIXED_NOW,
  });
  assert.equal(rBadMetric.emitted, false);
  assert.equal(rBadMetric.reasonCode, EVA_L3_REASON_CODES.EVA_L3_UNKNOWN_FIELD_FORBIDDEN);
  assert.equal(rBadMetric.blockedField, 'metrics_summary.raw_unit_price');

  // 任意非枚举错误原文/堆栈拒绝（error_code 仅允许安全枚举码）
  const rRawError = emitEvaL3BusinessOutcome({
    env: envOn,
    context: makeVerifiedContext(),
    payload: makeValidPayload({
      outcome_status: 'FAILED',
      error_code: 'ORA-00942: table or view does not exist at SELECT * FROM sfb_file',
    }),
    now: () => FIXED_NOW,
  });
  assert.equal(rRawError.emitted, false);
  assert.equal(rRawError.reasonCode, EVA_L3_REASON_CODES.EVA_L3_SCHEMA_INVALID);
  assert.equal(rRawError.blockedField, 'error_code');
});

test('EVA-L3-07: L0 防回显 — 顶层与嵌套对象密钥形态字段名先红扫阻断，blockedField 置空留哈希、blockedPaths 不带原始键且零原文泄漏', () => {
  const envOn = { EVA_L3_FEEDBACK_ENABLED: 'true' };

  const secretKeyCases = [
    { name: 'top_bearer', key: 'Bearer ' + 'tok_KeyLeakCheck9988', expectRule: 'bearer_token' },
    { name: 'top_sk_key', key: 'sk-' + 'syntheticKeyName88776655', expectRule: 'sk_api_key' },
    { name: 'top_ghp_key', key: 'ghp_' + 'z9y8x7w6v5u4t3s2r1q0', expectRule: 'github_token' },
    { name: 'top_postgres_uri', key: 'postgres://' + 'kuser:kpw@127.0.0.1:5432/eaagp', expectRule: 'db_connection_uri' },
    { name: 'top_pem_header', key: ['-----BEGIN', 'RSA PRIVATE KEY-----'].join(' '), expectRule: 'pem_private_key' },
    { name: 'top_win_key_path', key: 'E:' + '\\' + 'key' + '\\' + 'secret-node.pem', expectRule: 'windows_secret_path' },
    { name: 'top_unix_secret_path', key: '/run/' + 'secrets/jwt_signing_key', expectRule: 'unix_secret_path' },
    { name: 'top_cn_mobile', key: '13800138000', expectRule: 'pii_cn_mobile' },
    { name: 'top_email', key: 'secret-op@factory-demo.invalid', expectRule: 'pii_email' },
    { name: 'top_password_assign', key: 'pass' + 'word=TopSecretKey42', expectRule: 'secret_keyword_assignment' },
  ];

  // 1) 顶层密钥形态未声明字段名
  for (const tc of secretKeyCases) {
    let emitCalled = 0;
    const audits = [];
    const payload = makeValidPayload({ [tc.key]: 'dummy' });

    const direct = validateAndProjectBusinessOutcome({
      context: makeVerifiedContext(),
      payload,
      now: () => FIXED_NOW,
    });
    assert.equal(direct.ok, false, tc.name);
    assert.equal(direct.reasonCode, EVA_L3_REASON_CODES.EVA_L3_SENSITIVE_DATA_BLOCKED, tc.name);
    assert.equal(direct.details.blockedField, null, tc.name);
    assert.match(direct.details.blockedFieldHash, /^sha256:[0-9a-f]{64}$/, tc.name);
    assert.ok(direct.details.matchedRules.includes(tc.expectRule), tc.name);
    assert.equal(direct.message.includes(tc.key), false, `${tc.name}: message must not echo key`);

    const res = emitEvaL3BusinessOutcome({
      env: envOn,
      context: makeVerifiedContext(),
      payload,
      onEmit: () => { emitCalled += 1; },
      onAudit: (evt) => audits.push(evt),
      now: () => FIXED_NOW,
    });
    assert.equal(res.emitted, false, tc.name);
    assert.equal(res.reasonCode, EVA_L3_REASON_CODES.EVA_L3_SENSITIVE_DATA_BLOCKED, tc.name);
    assert.equal(res.blockedField, null, tc.name);
    assert.match(res.blockedFieldHash, /^sha256:[0-9a-f]{64}$/, tc.name);
    assert.equal(res.auditEvent.blocked_field, null, tc.name);
    assert.equal(res.auditEvent.blocked_field_hash, res.blockedFieldHash, tc.name);
    assert.equal(emitCalled, 0, tc.name);
    assert.ok(res.blockedPaths.every((p) => !p.includes(tc.key) && p.includes('.[key#')), `${tc.name}: blockedPaths must redact dynamic keys`);

    const serialized = JSON.stringify({ direct, res, audits });
    assert.equal(serialized.includes(tc.key), false, `${tc.name}: result/audit must NEVER echo secret-shaped key`);
  }

  // 2) 嵌套对象（metrics_summary 内）密钥形态字段名
  const nestedSecretKey = 'sk-' + 'nestedMetricSecret123456';
  const nestedAudits = [];
  const nestedRes = emitEvaL3BusinessOutcome({
    env: envOn,
    context: makeVerifiedContext(),
    payload: makeValidPayload({
      metrics_summary: {
        total_items: 10,
        [nestedSecretKey]: 99,
      },
    }),
    onAudit: (evt) => nestedAudits.push(evt),
    now: () => FIXED_NOW,
  });
  assert.equal(nestedRes.emitted, false);
  assert.equal(nestedRes.reasonCode, EVA_L3_REASON_CODES.EVA_L3_SENSITIVE_DATA_BLOCKED);
  assert.equal(nestedRes.blockedField, null);
  assert.equal(nestedRes.auditEvent.blocked_field, null);
  assert.match(nestedRes.blockedFieldHash, /^sha256:[0-9a-f]{64}$/);
  assert.ok(nestedRes.blockedPaths.some((p) => p.startsWith('outcome.metrics_summary.[key#') && p.endsWith('].$key')));
  assert.equal(JSON.stringify({ nestedRes, nestedAudits }).includes(nestedSecretKey), false);

  // 3) 非敏感但含非法字符/超长的未声明键名同样置空 blockedField 并保留哈希，绝不回显原始键名
  const unsafeLongKey = 'unsafe key with spaces & !@# ' + 'x'.repeat(30);
  const longAudits = [];
  const longRes = emitEvaL3BusinessOutcome({
    env: envOn,
    context: makeVerifiedContext(),
    payload: makeValidPayload({ [unsafeLongKey]: 'v' }),
    onAudit: (evt) => longAudits.push(evt),
    now: () => FIXED_NOW,
  });
  assert.equal(longRes.emitted, false);
  assert.equal(longRes.reasonCode, EVA_L3_REASON_CODES.EVA_L3_UNKNOWN_FIELD_FORBIDDEN);
  assert.equal(longRes.blockedField, null);
  assert.equal(longRes.auditEvent.blocked_field, null);
  assert.match(longRes.blockedFieldHash, /^sha256:[0-9a-f]{64}$/);
  assert.equal(JSON.stringify({ longRes, longAudits }).includes(unsafeLongKey), false);

  // 4) 直接调用 scanForSensitiveData：动态键名与值命中红扫时 blockedPaths 均不带原始动态键
  const directDynamicKey = 'dyn_secret_bucket';
  const scanOut = scanForSensitiveData({
    [directDynamicKey]: 'Bearer ' + 'tok_DirectScanCheck77',
    ['sk-' + 'directKeyCheck998877']: 'ok',
  }, 'root');
  assert.equal(scanOut.clean, false);
  assert.ok(scanOut.matchedRules.includes('bearer_token'));
  assert.ok(scanOut.matchedRules.includes('sk_api_key'));
  assert.equal(JSON.stringify(scanOut).includes(directDynamicKey), false);
  assert.equal(JSON.stringify(scanOut).includes('directKeyCheck998877'), false);
});

test('EVA-L3-08: onEmit 抛错安全捕获与脱敏审计 + 其余拒绝分支全覆盖', async () => {
  const envOn = { EVA_L3_FEEDBACK_ENABLED: 'true' };

  // 1) onEmit 抛错不冒泡、不回显原始异常堆栈/凭据，返回确定性 EVA_L3_EMIT_FAILED 并写脱敏审计 + 纯哈希 WAL
  const dir = mkdtempSync(join(tmpdir(), 'eva-l3-emitfail-'));
  try {
    const walSent = [];
    const toolEvents = createToolEventReporter({
      directory: dir,
      send: async (evt) => walSent.push(evt),
      instanceId: 'dsh-eva-fail',
      nodeId: 'node-eva-fail',
    });
    const audits = [];
    const sinkSecret = 'postgres://' + 'sink_u:sink_pw@127.0.0.1:5432/eval_sink';
    const res = emitEvaL3BusinessOutcome({
      env: envOn,
      context: makeVerifiedContext(),
      payload: makeValidPayload(),
      onEmit: () => {
        throw new Error(`sink write failed: ${sinkSecret}`);
      },
      onAudit: (evt) => audits.push(evt),
      toolEvents,
      now: () => FIXED_NOW,
    });
    await toolEvents.flush();

    assert.equal(res.emitted, false);
    assert.equal(res.reasonCode, EVA_L3_REASON_CODES.EVA_L3_EMIT_FAILED);
    assert.equal(res.outcome, null);
    assert.match(res.outcomeDigest, /^sha256:[0-9a-f]{64}$/);
    assert.equal(audits.length, 1);
    assert.equal(audits[0].eventType, 'eva.l3.feedback.emit_failed');
    assert.equal(audits[0].reason_code, EVA_L3_REASON_CODES.EVA_L3_EMIT_FAILED);
    assert.equal(walSent.length, 1);
    assert.equal(walSent[0].resultCode, 'DENIED');
    assert.equal(JSON.stringify({ res, audits, walSent }).includes(sinkSecret), false);
    assert.equal(JSON.stringify({ res, audits, walSent }).includes('sink write failed'), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // 2) 非对象 payload
  assert.equal(
    emitEvaL3BusinessOutcome({ env: envOn, context: makeVerifiedContext(), payload: null, now: () => FIXED_NOW }).reasonCode,
    EVA_L3_REASON_CODES.EVA_L3_SCHEMA_INVALID,
  );

  // 3) 非法 tenant_id
  for (const badTenant of [undefined, '', 'TENANT-UPPER', 'tenant a', '../etc']) {
    const r = emitEvaL3BusinessOutcome({
      env: envOn,
      context: makeVerifiedContext(),
      payload: makeValidPayload({ tenant_id: badTenant }),
      now: () => FIXED_NOW,
    });
    assert.equal(r.emitted, false);
    assert.equal(r.reasonCode, EVA_L3_REASON_CODES.EVA_L3_TENANT_INVALID, `tenant=${String(badTenant)}`);
  }

  // 4) frozen_spec_digest 缺失或与 expected_frozen_spec_digest 不匹配
  assert.equal(
    emitEvaL3BusinessOutcome({
      env: envOn,
      context: makeVerifiedContext(),
      payload: makeValidPayload({ frozen_spec_digest: undefined }),
      now: () => FIXED_NOW,
    }).reasonCode,
    EVA_L3_REASON_CODES.EVA_L3_FROZEN_DIGEST_INVALID,
  );
  assert.equal(
    emitEvaL3BusinessOutcome({
      env: envOn,
      context: makeVerifiedContext({ expected_frozen_spec_digest: 'sha256:' + '1'.repeat(64) }),
      payload: makeValidPayload(),
      now: () => FIXED_NOW,
    }).reasonCode,
    EVA_L3_REASON_CODES.EVA_L3_FROZEN_DIGEST_INVALID,
  );

  // 5) 非法 outcome_status / 非法 execution_mode / 非法 schema_version
  for (const [label, patch] of [
    ['bad_status', { outcome_status: 'PARTIAL_OK' }],
    ['bad_mode', { execution_mode: 'DSH_REASONING' }],
    ['bad_schema', { schema_version: 'eaagp.eva-l3-business-outcome/v99' }],
    ['neg_duration', { duration_ms: -1 }],
    ['float_duration', { duration_ms: 12.5 }],
    ['over_duration', { duration_ms: 3_600_001 }],
    ['over_steps', { step_count: 33 }],
    ['over_tools', { tool_call_count: 21 }],
    ['nan_metric', { metrics_summary: { total_items: Number.NaN } }],
    ['inf_metric', { metrics_summary: { shortage_count: Number.POSITIVE_INFINITY } }],
    ['neg_metric', { metrics_summary: { rework_count: -1 } }],
    ['pct_over_100', { metrics_summary: { kitting_rate_pct: 100.1 } }],
    ['too_many_tags', { desensitized_tags: ['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9'] }],
    ['bad_tag', { desensitized_tags: ['UPPER_BAD_TAG'] }],
    ['bad_recorded_at', { recorded_at: '2027/01/02 10:00:00' }],
  ]) {
    const r = emitEvaL3BusinessOutcome({
      env: envOn,
      context: makeVerifiedContext(),
      payload: makeValidPayload(patch),
      now: () => FIXED_NOW,
    });
    assert.equal(r.emitted, false, label);
    assert.equal(r.reasonCode, EVA_L3_REASON_CODES.EVA_L3_SCHEMA_INVALID, label);
  }
});
