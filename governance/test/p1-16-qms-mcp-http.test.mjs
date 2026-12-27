// EAAGP-PHASE2-P1 / P1-16：QMS MCP HTTP 传输 + 适配器观测 + Tool v1.0.1 digest 证据。
//
// 覆盖（任务要求）：
//   - 无 auth → 401（不猜租户）；human JWT（legacy 兼容路径）+ RIT（P1-7，enforce）两条认证路径；
//   - PDP 工具门 DENY / PERMIT；SessionManifest Entry digest、Grant 精确版本、dataScopes 收敛；
//   - `tool_invocations`（SUCCEEDED/DENIED/FAILED）+ `runtime_audit_event`（PERMIT/DENY/ERROR，六字段）；
//   - 注入 mock adapter（不触达真实 QMS）；Adapter 失败 → ERROR 审计 + FAILED 台账；
//   - 适配器状态端点只读、不含密码/SecretRef 内容；
//   - 生产装配 `buildGovernanceApp()` 注册 POST/GET/DELETE + adapter-status；
//   - Tool v1.0.1 内容 digest 与 v1.0.0（P1-2）基线不同、且稳定可复算。
//
// 真实性边界：全部为进程内 fake DB（按 SQL 形状路由）+ mock Adapter；RIT 用进程内 Ed25519
// **测试**密钥（非生产密钥）。真实 Postgres/QMS/DSH 节点联调 NOT RUN（见 docs/ops/p1-tool-qms-runbook.md）。
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { after, before } from 'node:test';
import Fastify from 'fastify';

import { digestContent } from '../src/compiler.ts';
import {
  QMS_ADAPTER_STATUS_HTTP_PATH,
  QMS_MCP_HTTP_PATH,
  QMS_MCP_PDP_BINDING,
  QMS_MCP_TRANSPORT_ERROR_CODES,
  QMS_SESSION_ID_HEADER,
  QMS_TASK_ID_HEADER,
  createQmsMcpRuntime,
  qmsToolEntryOfManifest,
  registerQmsMcpRoutes,
  toolVersionIdOfEntry,
} from '../src/integrations/qms-mcp-http.ts';
import {
  QMS_ERROR_CODES,
  QMS_PERMISSION_REF,
  QMS_TOOL_ID,
  QMS_TOOL_NAME,
  QmsAdapterError,
  buildQmsToolV2Content,
  createMockQmsAdapter,
} from '../src/integrations/qms-tool-adapter.ts';
import { TOOL_ERROR_CODES } from '../src/tools/tool-contract.ts';
import { recordToolDecision } from '../src/tools/tool-invocation.ts';
import { issueRuntimeIdentity } from '../src/runtime-identity/index.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const GOVERNANCE_DIR = join(HERE, '..');

/* ==================== Tool 内容 / digest 基线 ==================== */

const TOOL_CONTENT = buildQmsToolV2Content();
const TOOL_CONTENT_DIGEST = digestContent(TOOL_CONTENT);
const TOOL_VERSION = '1.0.1';
const TOOL_VERSION_ID = `${QMS_TOOL_ID}@${TOOL_VERSION}`;

// P1-2（v1.0.0）基线：input schema 只有 productCode、output item 为 severity/quantity 等旧字段。
const V100_DIGESTS = Object.freeze({
  inputDigest: 'sha256:bd22dba22a6e686e3f27540f659ff3be4e254e6d4f1d365159edca484af12c15',
  outputDigest: 'sha256:051f9eb673ea3162a3ed8b2ea6d5bf356c1ff1ee7ffb7d7f389f10179ca8df8f',
  contractDigest: 'sha256:dee2c530fa5b61073301ecdd837f7179c0ba41958f25cb6d4fb4beffb6954824',
});
// P1-16 锁定的 v1.0.1 内容 digest（内容一旦变化必须同时升版本并重签 Manifest）。
const V101_DIGESTS = Object.freeze({
  inputDigest: 'sha256:f5101b103336fc0e68fb193fcd2aa48a35591dd8f20331afc2bbfa7422af216f',
  outputDigest: 'sha256:bfc740c775b4935f105184d7f93dbcdc118c3d09557d37d8a46727aac4bf6331',
  contractDigest: 'sha256:6980daa2345c71f46b95689265d5368e2df3a8b4515ef500b68d56a781940a2b',
});

/* ==================== 夹具：租户 / 节点 / 会话 ==================== */

const TENANT = 'tenant-a';
const NODE_ID = 'node-qms-01';
const RESOURCE_ID = 'dsh-qms-01';
const SESSION_ID = 'ses.qms.p116';
const SESSION_MANIFEST_ID = 'sman.qms.p116';
const TASK_RUN_ID = 'run.qms.p116';
const GRANT_ID = 'grant.qms.p116';
const MANIFEST_DIGEST = digestContent({ fixture: 'session-manifest', SESSION_ID });

const HUMAN = Object.freeze({ userId: 'u.qms', tenantIds: [TENANT], defaultTenantId: TENANT, roles: ['qms-operator'] });
const BLOCKED_HUMAN = Object.freeze({ ...HUMAN, roles: ['qms-blocked'] });

const KEY = generateKeyPairSync('ed25519');
const PRIVATE_PEM = KEY.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

function futureIso(seconds = 3600) {
  return new Date(Date.now() + seconds * 1000).toISOString();
}

/** SessionManifest 夹具（结构同 `buildSessionManifest`；签名链由 p1-tool-asset-v2/会话协议测试覆盖）。 */
function sessionManifestFixture(overrides = {}) {
  const entry = {
    type: 'TOOL',
    ref: QMS_TOOL_ID,
    version: TOOL_VERSION,
    digest: TOOL_CONTENT_DIGEST,
    delivery: 'GATEWAY',
    mandatory: true,
    metadata: { runtimeToolName: QMS_TOOL_NAME, namespace: 'qms', executionMode: 'gateway', riskClass: 'READ' },
  };
  return {
    schemaVersion: 'eaagp.session-manifest/v1',
    sessionManifestId: SESSION_MANIFEST_ID,
    sessionId: SESSION_ID,
    tenantId: TENANT,
    principal: { userId: 'u.qms', orgPositionIds: ['pos.qms'], subjectType: 'ORG_POSITION' },
    resource: { resourceId: RESOURCE_ID, attestationDigest: digestContent({ attestation: 1 }), runtimeVersion: '0.2.2-rc.1' },
    releaseId: 'rel.qms.p116',
    releaseManifestId: 'rman.qms.p116',
    resolvedVersion: { releaseId: 'rel.qms.p116', revision: 1, digest: digestContent({ release: 1 }), reason: 'GRANT_PINNED' },
    entries: [entry],
    authorization: {
      grantId: GRANT_ID,
      grantDigest: digestContent({ grant: 1 }),
      allowedCapabilities: {
        skills: [],
        tools: [`${QMS_TOOL_ID}@${TOOL_VERSION}`],
        contexts: [],
        dataScopes: ['qms.quality.read'],
        knowledge: [],
      },
      policyVersion: 'pol.qms.p116',
      toolExecutionModes: ['GATEWAY'],
      dataFlowPolicy: { mode: 'DENY_BY_DEFAULT', rulesRef: null },
      offlinePolicy: { mode: 'LEASE_REQUIRED', maxOfflineSeconds: 0 },
    },
    runtimeConfig: { digest: digestContent({ runtimeConfig: 1 }), entries: [] },
    revocationEpoch: 1,
    ...overrides,
  };
}

const DEFAULT_POLICY_ROWS = Object.freeze([
  { id: 1, subject: 'qms-operator', resource: 'qms-tool:*', action: QMS_PERMISSION_REF, data_scope: null, effect: 'allow' },
  { id: 2, subject: 'qms-blocked', resource: 'qms-tool:*', action: QMS_PERMISSION_REF, data_scope: null, effect: 'deny' },
  { id: 3, subject: `runtime:node:${NODE_ID}`, resource: 'qms-tool:*', action: QMS_PERMISSION_REF, data_scope: null, effect: 'allow' },
]);

/* ==================== 假 DB（按 SQL 形状路由；记录写入参数） ==================== */

function createFakeQmsDb(options = {}) {
  const state = {
    policyRows: options.policyRows ?? DEFAULT_POLICY_ROWS,
    manifest: options.manifest ?? sessionManifestFixture(),
    // GAPC-P0-05：工具门每次读取 `market_grant` 权威行（该夹具与 manifest.authorization.grantId 同源）。
    grantRow: null,
    manifestRow: null,
    sessionRow: null,
    leaseRow: null,
    taskRow: null,
    assetVersionRow: null,
    decisions: [],
    invocations: [],
    audits: [],
    statements: [],
    failAuditWrites: options.failAuditWrites ?? false,
    unknownQueries: [],
  };
  state.manifestRow = {
    session_manifest_id: SESSION_MANIFEST_ID,
    session_id: SESSION_ID,
    tenant_id: TENANT,
    status: 'ACTIVE',
    digest: MANIFEST_DIGEST,
    manifest: state.manifest,
  };
  state.sessionRow = {
    session_id: SESSION_ID,
    tenant_id: TENANT,
    status: 'READY',
    principal_user_id: 'u.qms',
    org_position_id: 'pos.qms',
    listing_id: 'lst.qms.p116',
    grant_id: GRANT_ID,
    release_id: 'rel.qms.p116',
    release_manifest_id: 'rman.qms.p116',
    release_manifest_digest: digestContent({ release: 1 }),
    resolved_version: { releaseId: 'rel.qms.p116', revision: 1, digest: digestContent({ release: 1 }), reason: 'GRANT_PINNED' },
    runtime_requirements: {},
    resource_id: RESOURCE_ID,
    resource_tenant_id: TENANT,
    attestation_digest: digestContent({ attestation: 1 }),
    purpose: 'QMS 质量记录只读查询',
    session_manifest_id: SESSION_MANIFEST_ID,
    manifest_digest: MANIFEST_DIGEST,
    lease_id: 'lease.qms.p116',
    revocation_epoch: 1,
    evidence_summary: {},
    expires_at: futureIso(),
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  state.leaseRow = {
    lease_id: 'lease.qms.p116',
    session_id: SESSION_ID,
    tenant_id: TENANT,
    status: 'ISSUED',
    session_manifest_digest: MANIFEST_DIGEST,
    sequence: 1,
    lease: { leaseId: 'lease.qms.p116', sessionManifestDigest: MANIFEST_DIGEST, status: 'ISSUED', sequence: 1 },
  };
  state.taskRow = { id: TASK_RUN_ID, session_id: SESSION_ID, tenant_id: TENANT };
  state.grantRow = {
    grant_id: GRANT_ID,
    tenant_id: TENANT,
    status: 'ACTIVE',
    subject_type: 'ORG_POSITION',
    subject_json: { orgPositionIds: ['pos.qms'] },
    subject_digest: digestContent({ subject: 'pos.qms' }),
    release_id: 'rel.qms.p116',
    release_content_digest: digestContent({ release: 1 }),
    allowed_capabilities: {
      skills: [],
      tools: [{ toolId: QMS_TOOL_ID, version: TOOL_VERSION, schemaDigest: TOOL_CONTENT_DIGEST, executionMode: 'GATEWAY' }],
      contexts: [],
      dataScopes: ['qms.quality.read'],
    },
    capability_digest: digestContent({ capability: 'qms' }),
    effective_at: new Date(Date.now() - 3600_000).toISOString(),
    expires_at: futureIso(),
    revoked_at: null,
    revoked_by: null,
    revoke_reason: null,
    revocation_epoch: 1,
    revision: 1,
    ...(options.grantRow ?? {}),
  };
  state.assetVersionRow = {
    id: TOOL_VERSION_ID,
    asset_id: QMS_TOOL_ID,
    version: TOOL_VERSION,
    content_digest: TOOL_CONTENT_DIGEST,
    schema: TOOL_CONTENT,
    lifecycle_state: 'PUBLISHED',
    type_schema_version: 'eaagp.tool/v2',
    compiled_digest: digestContent(TOOL_CONTENT),
    ad_type_code: 'tool',
    ad_canonical_kind: null,
    ad_kind: null,
    ad_tenant_id: TENANT,
    ad_id: QMS_TOOL_ID,
  };

  function matchPolicy(values) {
    const [subjects, resource, action, scope] = values;
    const allowedSubjects = Array.isArray(subjects) ? subjects : [];
    return state.policyRows.filter((row) => allowedSubjects.includes(row.subject)
      && String(resource ?? '').startsWith(String(row.resource ?? '').replace(/\*/g, ''))
      && (row.action === '*' || row.action === action)
      && (row.data_scope === null || row.data_scope === undefined || row.data_scope === '*' || row.data_scope === scope));
  }

  return {
    state,
    async query(text, values = []) {
      const sql = String(text);
      state.statements.push({ text: sql, values });
      if (/FROM policy\s+ORDER BY id/i.test(sql)) return { rows: state.policyRows.map((row) => ({ ...row })) };
      if (/SELECT id, effect, data_scope FROM policy/i.test(sql)) return { rows: matchPolicy(values).map((row) => ({ ...row })) };
      if (/FROM node WHERE id=\$1/i.test(sql)) {
        return {
          rows: [{
            id: NODE_ID, tenant_id: TENANT, enrollment_status: 'enrolled', revocation_epoch: 1, status: 'active',
          }],
        };
      }
      if (/runtime_identity_revocation/i.test(sql)) return { rows: [] };
      if (/FROM market_session WHERE session_id=\$1/i.test(sql)) return { rows: [state.sessionRow] };
      if (/FROM market_grant WHERE grant_id=\$1 AND tenant_id=\$2/i.test(sql)) return { rows: [state.grantRow] };
      if (/FROM market_session_manifest WHERE session_id=\$1/i.test(sql)) return { rows: [state.manifestRow] };
      if (/FROM market_lease WHERE session_id=\$1/i.test(sql)) return { rows: [state.leaseRow] };
      if (/FROM task_run WHERE id=\$1/i.test(sql)) return { rows: [state.taskRow] };
      if (/FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id\s+WHERE av.id=\$1/i.test(sql)) {
        return { rows: [state.assetVersionRow] };
      }
      if (/SELECT av\.id FROM asset_version av JOIN asset_definition ad/i.test(sql)) {
        return { rows: [{ id: TOOL_VERSION_ID }] };
      }
      if (/INSERT INTO authorization_decisions/i.test(sql)) {
        state.decisions.push({
          id: values[0],
          subject: values[1],
          resource: values[2],
          action: values[3],
          environment: JSON.parse(values[4]),
          policy_version: values[5],
          decision: values[6],
          reason: values[7],
          tenant_id: values[8],
          subject_kind: values[9],
          request_id: values[10],
          policy_digest: values[11],
          request_hash: values[12],
          resource_digest: values[13],
          obligations: values[14] ? JSON.parse(values[14]) : null,
        });
        return { rows: [], rowCount: 1 };
      }
      if (/INSERT INTO tool_invocations/i.test(sql)) {
        state.invocations.push({
          id: values[0],
          task_run_id: values[1],
          tool_version_id: values[2],
          idempotency_key: values[3],
          payload_hash: values[4],
          authz_decision_id: values[5],
          status: values[6],
          result_ref: values[7],
          duration_ms: values[8],
          tenant_id: values[9],
          session_id: values[10],
          session_manifest_id: values[11],
          tool_asset_id: values[12],
          runtime_tool_name: values[13],
          tool_content_digest: values[14],
          tool_contract_digest: values[15],
          request_id: values[16],
          result_status: values[17],
          result_digest: values[18],
          result_json: JSON.parse(values[19]),
        });
        return { rows: [], rowCount: 1 };
      }
      if (/INSERT INTO runtime_audit_event/i.test(sql)) {
        if (state.failAuditWrites) throw new Error('runtime audit store down');
        const details = JSON.parse(values[18]);
        state.audits.push({
          event_id: values[0],
          tenant_id: values[1],
          runtime_identity: values[2],
          session_id: values[3],
          task_id: values[4],
          grant_id: values[5],
          delegated_by: values[6],
          action: values[7],
          resource: values[8],
          asset_version_id: values[9],
          decision_id: values[12],
          outcome: values[13],
          reason_code: values[14],
          item_count: values[16],
          details,
        });
        return { rows: [], rowCount: 1 };
      }
      state.unknownQueries.push(sql);
      return { rows: [] };
    },
  };
}

/* ==================== App 装配 ==================== */

function buildApp(db, options = {}) {
  const env = { ...process.env, ...(options.env ?? {}) };
  const adapter = options.adapter ?? createMockQmsAdapter();
  const app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string' && raw) req.auth = JSON.parse(raw);
  });
  const runtime = createQmsMcpRuntime({ db, adapter, env });
  registerQmsMcpRoutes(app, db, {
    env,
    createRuntime: options.createRuntime ?? (() => runtime),
  });
  return { app, runtime, adapter };
}

function toolCallBody(args = { productNo: 'P-QMS-1001' }, name = QMS_TOOL_NAME) {
  return { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } };
}

function contextHeaders(overrides = {}) {
  return {
    'content-type': 'application/json',
    'x-test-auth': JSON.stringify(HUMAN),
    [QMS_SESSION_ID_HEADER]: SESSION_ID,
    [QMS_TASK_ID_HEADER]: TASK_RUN_ID,
    ...overrides,
  };
}

/** M4-B2：runtime_audit_event 六字段 → 与 Decision environment.runtimeActor 同形的对象。 */
function runtimeActorOfAudit(audit) {
  return {
    runtimeIdentity: audit.runtime_identity,
    tenantId: audit.tenant_id,
    sessionId: audit.session_id,
    taskId: audit.task_id,
    grantId: audit.grant_id,
    delegatedBy: audit.delegated_by,
  };
}

async function inject(app, body, headers = contextHeaders()) {
  const response = await app.inject({ method: 'POST', url: QMS_MCP_HTTP_PATH, payload: body, headers });
  return { statusCode: response.statusCode, body: response.body, json: () => JSON.parse(response.body) };
}

function setRuntimeIdentityEnv(mode) {
  process.env.RUNTIME_IDENTITY_PRIVATE_KEY = PRIVATE_PEM;
  process.env.RUNTIME_IDENTITY_KEY_PURPOSE = 'runtime-identity';
  process.env.RUNTIME_IDENTITY_MODE = mode;
  process.env.RUNTIME_IDENTITY_LEGACY_JWT = mode === 'enforce' ? 'deny' : 'allow';
  delete process.env.RUNTIME_IDENTITY_VERIFICATION_KEYS;
  delete process.env.AUTH_DISABLED;
  process.env.NODE_ENV = 'test';
}

const savedEnv = {};
const RUNTIME_ENV_KEYS = [
  'RUNTIME_IDENTITY_PRIVATE_KEY', 'RUNTIME_IDENTITY_KEY_PURPOSE', 'RUNTIME_IDENTITY_MODE',
  'RUNTIME_IDENTITY_LEGACY_JWT', 'RUNTIME_IDENTITY_VERIFICATION_KEYS', 'AUTH_DISABLED', 'NODE_ENV',
  'QMS_TOOL_VERSION_ID', 'QMS_TOOL_ASSET_ID', 'QMS_DB_MODE',
];

before(() => {
  for (const key of RUNTIME_ENV_KEYS) savedEnv[key] = process.env[key];
  delete process.env.QMS_TOOL_VERSION_ID;
  delete process.env.QMS_TOOL_ASSET_ID;
  process.env.QMS_DB_MODE = 'mock';
  setRuntimeIdentityEnv('shadow');
});

after(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

/* ==================== 1. Tool 内容 digest（v1.0.1 vs v1.0.0） ==================== */

test('P1-16：buildQmsToolV2Content() 生成的 v1.0.1 digest 与 v1.0.0 基线不同且可复算', () => {
  assert.equal(TOOL_CONTENT.schemaVersion, 'eaagp.tool/v2');
  assert.equal(TOOL_CONTENT.id, QMS_TOOL_ID);
  assert.equal(TOOL_CONTENT.security.permissionRef, QMS_PERMISSION_REF);
  assert.deepEqual(TOOL_CONTENT.security.dataScopes, ['qms.quality.read']);

  assert.equal(TOOL_CONTENT.schema.inputDigest, digestContent(TOOL_CONTENT.schema.inputSchema));
  assert.equal(TOOL_CONTENT.schema.outputDigest, digestContent(TOOL_CONTENT.schema.outputSchema));
  assert.equal(TOOL_CONTENT.schema.inputDigest, V101_DIGESTS.inputDigest);
  assert.equal(TOOL_CONTENT.schema.outputDigest, V101_DIGESTS.outputDigest);
  assert.equal(digestContent(TOOL_CONTENT), V101_DIGESTS.contractDigest);

  // P1-14 schema 增量（productNo/batch/真实 QMS 字段）使三类 digest 全部变化 → 必须新版本 + 重签。
  for (const key of ['inputDigest', 'outputDigest', 'contractDigest']) {
    assert.notEqual(V101_DIGESTS[key], V100_DIGESTS[key], `${key} must change between v1.0.0 and v1.0.1`);
  }
  assert.notEqual(TOOL_CONTENT_DIGEST, V100_DIGESTS.contractDigest);
  console.log('[evidence] tool v1.0.1 digests =', JSON.stringify({
    version: `${QMS_TOOL_ID}@${TOOL_VERSION}`,
    inputDigest: TOOL_CONTENT.schema.inputDigest,
    outputDigest: TOOL_CONTENT.schema.outputDigest,
    contractDigest: digestContent(TOOL_CONTENT),
    v1_0_0: V100_DIGESTS,
  }));
});

/* ==================== 2. 认证 ==================== */

test('无认证 → 401（不猜租户、不执行工具）', async () => {
  const db = createFakeQmsDb();
  const { app } = buildApp(db);
  try {
    const denied = await inject(app, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, { 'content-type': 'application/json' });
    assert.equal(denied.statusCode, 401);
    assert.equal(denied.json().jsonrpc, '2.0');
    assert.equal(db.state.decisions.length, 0);
  } finally {
    await app.close();
  }
});

test('human 认证 + tools/list：只暴露 1 个工具、permissionRef/namespace/digest 与冻结版本一致', async () => {
  setRuntimeIdentityEnv('shadow');
  const db = createFakeQmsDb();
  const { app } = buildApp(db);
  try {
    const listed = await inject(app, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
    assert.equal(listed.statusCode, 200, listed.body);
    const tools = listed.json().result.tools;
    assert.equal(tools.length, 1);
    const [tool] = tools;
    assert.equal(tool.name, QMS_TOOL_NAME);
    assert.equal(tool._meta.permissionRef, QMS_PERMISSION_REF);
    assert.equal(tool._meta.namespace, 'qms');
    assert.equal(tool._meta.toolAssetId, QMS_TOOL_ID);
    assert.equal(tool._meta.toolAssetVersionId, TOOL_VERSION_ID);
    assert.equal(tool._meta.contentDigest, TOOL_CONTENT_DIGEST);
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.ok(tool.inputSchema.properties.productNo);
    assert.ok(tool.inputSchema.properties.batch);
    assert.deepEqual(QMS_MCP_PDP_BINDING, {
      action: QMS_PERMISSION_REF,
      resource: `qms-tool:${QMS_TOOL_NAME}`,
      namespace: 'qms',
      runtimeToolName: QMS_TOOL_NAME,
    });

    // initialize 走发现口径（无会话）：不需要 SessionManifest，但不含任何授权结论。
    const init = await inject(app, {
      jsonrpc: '2.0', id: 3, method: 'initialize', params: { protocolVersion: '2025-06-18' },
    });
    assert.equal(init.statusCode, 200);
    assert.equal(init.json().result.serverInfo.name, 'qms');
    assert.match(init.json().result.instructions, /只读|readOnly/i);
  } finally {
    await app.close();
  }
});

/* ==================== 3. PERMIT：工具门 + tool_invocations + 审计 ==================== */

test('PERMIT：manifest Entry/Grant/dataScope + PDP allow → mock 结果 + tool_invocations + runtime_audit_event', async () => {
  setRuntimeIdentityEnv('shadow');
  const db = createFakeQmsDb();
  const { app, adapter } = buildApp(db);
  try {
    const response = await inject(app, toolCallBody({ productNo: 'P-QMS-1001', batch: '26092204' }));
    assert.equal(response.statusCode, 200, response.body);
    const result = response.json().result;
    assert.equal(result.isError, false, JSON.stringify(result.structuredContent));
    assert.equal(result.structuredContent.adapterMode, 'mock');
    assert.equal(result.structuredContent.fixture, 'qms-quality-records');
    assert.equal(result.structuredContent.items.length, 1);
    assert.equal(result.structuredContent.toolAssetVersionId, TOOL_VERSION_ID);
    assert.equal(adapter.calls, 1);

    // PDP 工具门：qms.tool.invoke + qms-tool:<name>
    assert.equal(db.state.decisions.length, 1);
    const decision = db.state.decisions[0];
    assert.equal(decision.action, QMS_PERMISSION_REF);
    assert.equal(decision.resource, `qms-tool:${QMS_TOOL_NAME}`);
    assert.equal(decision.decision, 'PERMIT');
    assert.equal(decision.tenant_id, TENANT);
    assert.equal(decision.subject, 'u.qms');
    assert.equal(decision.subject_kind, 'human');
    assert.equal(decision.environment.toolName, QMS_TOOL_NAME);
    assert.equal(decision.environment.adapterMode, 'mock');
    assert.equal(decision.environment.sessionId, SESSION_ID);
    assert.equal(decision.environment.taskRunId, TASK_RUN_ID);

    // tool_invocations：完整归属 + 内容寻址 id + result digest 可复算
    assert.equal(db.state.invocations.length, 1);
    const invocation = db.state.invocations[0];
    assert.equal(invocation.tenant_id, TENANT);
    assert.equal(invocation.session_id, SESSION_ID);
    assert.equal(invocation.session_manifest_id, SESSION_MANIFEST_ID);
    assert.equal(invocation.task_run_id, TASK_RUN_ID);
    assert.equal(invocation.tool_asset_id, QMS_TOOL_ID);
    assert.equal(invocation.tool_version_id, TOOL_VERSION_ID);
    assert.equal(invocation.runtime_tool_name, QMS_TOOL_NAME);
    assert.equal(invocation.tool_content_digest, TOOL_CONTENT_DIGEST);
    assert.equal(invocation.authz_decision_id, decision.id);
    assert.equal(invocation.status, 'SUCCEEDED');
    assert.equal(invocation.result_status, 'SUCCEEDED');
    assert.match(invocation.id, /^tinv_[0-9a-f]{32}$/);
    assert.equal(invocation.result_digest, digestContent(invocation.result_json));

    // runtime_audit_event：PERMIT + 六字段 + 不写查询正文
    assert.equal(db.state.audits.length, 1);
    const audit = db.state.audits[0];
    assert.equal(audit.action, QMS_PERMISSION_REF);
    assert.equal(audit.resource, `qms-tool:${QMS_TOOL_NAME}`);
    assert.equal(audit.outcome, 'PERMIT');
    assert.equal(audit.tenant_id, TENANT);
    assert.equal(audit.runtime_identity, 'qms-mcp-human:human:u.qms');
    assert.equal(audit.session_id, SESSION_ID);
    assert.equal(audit.task_id, TASK_RUN_ID);
    assert.equal(audit.grant_id, GRANT_ID);
    assert.equal(audit.delegated_by, 'u.qms');
    assert.equal(audit.asset_version_id, TOOL_VERSION_ID);
    assert.equal(audit.item_count, 1);
    assert.equal(audit.details.adapterMode, 'mock');
    assert.equal(JSON.stringify(audit.details).includes('P-QMS-1001'), false, 'audit must not store query body');

    // M4-B2：QMS 工具门 Decision 行 `environment.runtimeActor` 六字段与 runtime_audit_event 同源一致。
    assert.equal(audit.decision_id, decision.id, 'runtime_audit_event.decision_id = authorization_decisions.id join preserved');
    assert.deepEqual(decision.environment.runtimeActor, runtimeActorOfAudit(audit));
    assert.deepEqual(Object.keys(decision.environment.runtimeActor).sort(), [
      'delegatedBy', 'grantId', 'runtimeIdentity', 'sessionId', 'taskId', 'tenantId',
    ]);
    assert.equal(decision.environment.runtimeActor.runtimeIdentity, 'qms-mcp-human:human:u.qms');
    assert.equal(decision.environment.runtimeActor.tenantId, TENANT);
    assert.equal(decision.environment.runtimeActor.sessionId, SESSION_ID);
    assert.equal(decision.environment.runtimeActor.taskId, TASK_RUN_ID);
    assert.equal(decision.environment.runtimeActor.grantId, GRANT_ID);
    assert.equal(decision.environment.runtimeActor.delegatedBy, 'u.qms');

    console.log('[evidence] tool_invocations row =', JSON.stringify({
      id: invocation.id, tenant_id: invocation.tenant_id, session_id: invocation.session_id,
      task_run_id: invocation.task_run_id, tool_version_id: invocation.tool_version_id,
      authz_decision_id: invocation.authz_decision_id, status: invocation.status,
      tool_content_digest: invocation.tool_content_digest, result_digest: invocation.result_digest,
    }));
    console.log('[evidence] runtime_audit_event row =', JSON.stringify({
      event_id: audit.event_id, outcome: audit.outcome, runtime_identity: audit.runtime_identity,
      session_id: audit.session_id, task_id: audit.task_id, grant_id: audit.grant_id,
      asset_version_id: audit.asset_version_id, item_count: audit.item_count,
    }));
  } finally {
    await app.close();
  }
});

/* ==================== 4. DENY 矩阵 ==================== */

test('DENY：PDP 显式 deny / 无 Grant / dataScope 缺失 / Entry digest 不匹配 → 均不触达 Adapter', async () => {
  setRuntimeIdentityEnv('shadow');
  const cases = [
    {
      name: 'explicit-deny',
      auth: BLOCKED_HUMAN,
      expect: TOOL_ERROR_CODES.TOOL_DENIED,
      reason: 'EXPLICIT_DENY',
    },
    {
      name: 'no-grant',
      auth: HUMAN,
      manifest: (() => {
        const manifest = sessionManifestFixture();
        manifest.authorization.allowedCapabilities.tools = [];
        return manifest;
      })(),
      expect: TOOL_ERROR_CODES.TOOL_NOT_IN_ROLE_PACKAGE,
      reason: 'GRANT_CAPABILITY_MISSING',
    },
    {
      name: 'no-datascope',
      auth: HUMAN,
      manifest: (() => {
        const manifest = sessionManifestFixture();
        manifest.authorization.allowedCapabilities.dataScopes = [];
        return manifest;
      })(),
      expect: TOOL_ERROR_CODES.TOOL_NOT_IN_ROLE_PACKAGE,
      reason: 'DATA_SCOPE_MISSING',
    },
    {
      name: 'digest-mismatch',
      auth: HUMAN,
      manifest: (() => {
        const manifest = sessionManifestFixture();
        manifest.entries[0].digest = `sha256:${'0'.repeat(64)}`;
        return manifest;
      })(),
      expect: TOOL_ERROR_CODES.TOOL_NOT_IN_ROLE_PACKAGE,
      reason: 'MANIFEST_DIGEST_MISMATCH',
    },
    {
      name: 'entry-missing',
      auth: HUMAN,
      manifest: sessionManifestFixture({ entries: [] }),
      expect: TOOL_ERROR_CODES.TOOL_NOT_IN_ROLE_PACKAGE,
      reason: 'MANIFEST_ENTRY_MISSING',
    },
  ];

  for (const item of cases) {
    const db = createFakeQmsDb({ manifest: item.manifest });
    const { app, adapter } = buildApp(db);
    try {
      const response = await inject(app, toolCallBody(), contextHeaders({
        'x-test-auth': JSON.stringify(item.auth),
      }));
      assert.equal(response.statusCode, 200, `${item.name}: ${response.body}`);
      const result = response.json().result;
      assert.equal(result.isError, true, `${item.name} must be denied`);
      assert.equal(result.structuredContent.error.code, item.expect, item.name);
      assert.equal(result.structuredContent.error.details.reasonCode, item.reason, item.name);
      assert.equal(adapter.calls, 0, `${item.name}: denied calls must not reach the adapter`);
      assert.equal(db.state.decisions.length, 1, `${item.name}: deny must be recorded`);
      assert.equal(db.state.decisions[0].decision, 'DENY');
      assert.equal(db.state.invocations.filter((row) => row.status === 'SUCCEEDED').length, 0);
      const audit = db.state.audits.at(-1);
      assert.equal(audit.outcome, 'DENY', item.name);
      assert.equal(audit.reason_code, item.reason, item.name);
      // M4-B2：DENY Decision 行同样带六字段 runtimeActor，与同次 runtime_audit_event 一致。
      // （DENY 响应的 authorizationDecisionId 位于 error.details 下，runtime_audit_event.decision_id
      //  的既有行为不变；此处只断言 actor 六字段同源。）
      assert.deepEqual(db.state.decisions[0].environment.runtimeActor, runtimeActorOfAudit(audit), item.name);
    } finally {
      await app.close();
    }
  }
});

test('DENY：无会话/无 TaskRun 声明 → 前置门禁拒绝（不触达 Adapter，写 DENY 审计）', async () => {
  setRuntimeIdentityEnv('shadow');
  const db = createFakeQmsDb();
  const { app, adapter } = buildApp(db);
  try {
    const noSession = await inject(app, toolCallBody(), contextHeaders({ [QMS_SESSION_ID_HEADER]: '' }));
    const noSessionResult = noSession.json().result;
    assert.equal(noSessionResult.isError, true);
    assert.equal(noSessionResult.structuredContent.error.details.reasonCode, 'SESSION_REQUIRED');
    assert.equal(adapter.calls, 0);
    assert.equal(db.state.decisions.length, 0, 'no session identity → no authorization_decisions row');
    assert.equal(db.state.audits.at(-1).outcome, 'DENY');
    assert.equal(db.state.audits.at(-1).reason_code, 'SESSION_REQUIRED');
    // 无会话绑定：审计 actor 的会话/委托字段保持 null（不把未校验声明写进字段）。
    assert.equal(db.state.audits.at(-1).session_id, null);
    assert.equal(db.state.audits.at(-1).task_id, null);
    assert.equal(db.state.audits.at(-1).grant_id, null);
    assert.equal(db.state.audits.at(-1).delegated_by, null);

    const noTask = await inject(app, toolCallBody(), contextHeaders({ [QMS_TASK_ID_HEADER]: '' }));
    const noTaskResult = noTask.json().result;
    assert.equal(noTaskResult.isError, true);
    assert.equal(noTaskResult.structuredContent.error.code, TOOL_ERROR_CODES.TOOL_INVOCATION_NOT_RECORDED);
    assert.equal(noTaskResult.structuredContent.error.details.reasonCode, 'TASK_REQUIRED');
    assert.equal(adapter.calls, 0);
    assert.equal(db.state.audits.at(-1).reason_code, 'TASK_REQUIRED');
  } finally {
    await app.close();
  }
});

test('DENY：会话声明指向他人租户 → 不能借用（SessionManifest 租户不匹配 → SESSION_REQUIRED）', async () => {
  setRuntimeIdentityEnv('shadow');
  const db = createFakeQmsDb();
  const otherSession = {
    ...db.state.sessionRow,
    tenant_id: 'tenant-b',
    resource_tenant_id: 'tenant-b',
  };
  db.state.sessionRow = otherSession;
  const { app, adapter } = buildApp(db);
  try {
    const response = await inject(app, toolCallBody());
    const result = response.json().result;
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.error.details.reasonCode, 'SESSION_REQUIRED');
    assert.equal(adapter.calls, 0);
  } finally {
    await app.close();
  }
});

/* ==================== 5. RIT ==================== */

test('RIT（enforce）：scope qms.tool.invoke + runtime 身份策略 → PERMIT；无 scope → 403 且留拒绝审计', async () => {
  setRuntimeIdentityEnv('enforce');
  const db = createFakeQmsDb();
  const { app, adapter } = buildApp(db);
  try {
    const issued = await issueRuntimeIdentity(db, {
      kind: 'node',
      nodeId: NODE_ID,
      resourceId: RESOURCE_ID,
      requestedScope: ['qms.tool.invoke'],
      ttlSeconds: 300,
      env: process.env,
    });
    const response = await inject(app, toolCallBody(), {
      'content-type': 'application/json',
      authorization: `Bearer ${issued.token}`,
      [QMS_SESSION_ID_HEADER]: SESSION_ID,
      [QMS_TASK_ID_HEADER]: TASK_RUN_ID,
    });
    assert.equal(response.statusCode, 200, response.body);
    const result = response.json().result;
    assert.equal(result.isError, false, JSON.stringify(result.structuredContent));
    assert.equal(adapter.calls, 1);
    // RIT 不自带 roles：PDP 靠 runtime identity subject 命中策略。
    const decision = db.state.decisions[0];
    assert.equal(decision.decision, 'PERMIT');
    assert.equal(decision.subject, NODE_ID);
    assert.equal(decision.subject_kind, 'node');
    // M4-B2：QMS 工具门 Decision 行 `environment.runtimeActor` 含冻结六字段（服务端派生）。
    assert.deepEqual(decision.environment.runtimeActor, {
      runtimeIdentity: `runtime:node:${NODE_ID}`,
      tenantId: TENANT,
      sessionId: SESSION_ID,
      taskId: TASK_RUN_ID,
      grantId: GRANT_ID,
      delegatedBy: 'u.qms',
    });
    const audit = db.state.audits.at(-1);
    assert.equal(audit.outcome, 'PERMIT');
    assert.equal(audit.runtime_identity, `runtime:node:${NODE_ID}`);
    assert.equal(audit.session_id, SESSION_ID);
    assert.equal(audit.task_id, TASK_RUN_ID);
    assert.equal(audit.grant_id, GRANT_ID);
    assert.equal(audit.delegated_by, 'u.qms');
    assert.equal(audit.decision_id, decision.id);
    assert.deepEqual(decision.environment.runtimeActor, runtimeActorOfAudit(audit));

    // scope 不足：RIT 只带 knowledge.retrieve → 403 scope 预检（先于 PDP，不写工具决策）。
    const narrow = await issueRuntimeIdentity(db, {
      kind: 'node',
      nodeId: NODE_ID,
      resourceId: RESOURCE_ID,
      requestedScope: ['knowledge.retrieve'],
      ttlSeconds: 300,
      env: process.env,
    });
    const denied = await inject(app, toolCallBody(), {
      'content-type': 'application/json',
      authorization: `Bearer ${narrow.token}`,
      [QMS_SESSION_ID_HEADER]: SESSION_ID,
      [QMS_TASK_ID_HEADER]: TASK_RUN_ID,
    });
    assert.equal(denied.statusCode, 403, denied.body);
    assert.equal(denied.json().error.data.code, 'RUNTIME_IDENTITY_SCOPE_DENIED');
    assert.equal(db.state.decisions.length, 1, 'scope denial must not reach the tool gate');
    const denialAudit = db.state.audits.find((row) => row.outcome === 'DENY');
    assert.ok(denialAudit, 'transport denial must be audited');
    assert.equal(denialAudit.action, QMS_PERMISSION_REF);
    assert.equal(denialAudit.reason_code, 'RUNTIME_IDENTITY_SCOPE_DENIED');
  } finally {
    await app.close();
  }
});

test('RIT（enforce）Manifest 缺 principal.userId → 拒绝且不伪造 delegatedBy（不触达工具门 Decision）', async () => {
  setRuntimeIdentityEnv('enforce');
  const manifest = sessionManifestFixture();
  delete manifest.principal.userId;
  const db = createFakeQmsDb({ manifest });
  const { app, adapter } = buildApp(db);
  try {
    const issued = await issueRuntimeIdentity(db, {
      kind: 'node',
      nodeId: NODE_ID,
      resourceId: RESOURCE_ID,
      requestedScope: ['qms.tool.invoke'],
      ttlSeconds: 300,
      env: process.env,
    });
    const response = await inject(app, toolCallBody(), {
      'content-type': 'application/json',
      authorization: `Bearer ${issued.token}`,
      [QMS_SESSION_ID_HEADER]: SESSION_ID,
      [QMS_TASK_ID_HEADER]: TASK_RUN_ID,
    });
    assert.equal(response.statusCode, 401, response.body);
    const failure = response.json().error.data;
    assert.equal(failure.code, 'RUNTIME_IDENTITY_INVALID');
    assert.equal(failure.details.reasonCode, 'RUNTIME_MANIFEST_PRINCIPAL_MISSING');
    assert.equal(adapter.calls, 0);
    assert.equal(db.state.decisions.length, 0, 'delegation binding failure must not reach the tool gate');
    const audit = db.state.audits.at(-1);
    assert.equal(audit.outcome, 'DENY');
    assert.equal(audit.reason_code, 'RUNTIME_IDENTITY_INVALID');
    assert.equal(audit.runtime_identity, `runtime:node:${NODE_ID}`);
    assert.equal(audit.session_id, null);
    assert.equal(audit.task_id, null);
    assert.equal(audit.grant_id, null);
    assert.equal(audit.delegated_by, null, 'missing manifest principal must not fake delegatedBy');
  } finally {
    await app.close();
  }
});

test('M4-B2：human legacy 路径 Manifest 缺 principal.userId → Decision/audit 六字段保留但 delegatedBy=null', async () => {
  setRuntimeIdentityEnv('shadow');
  const manifest = sessionManifestFixture();
  delete manifest.principal.userId;
  const db = createFakeQmsDb({ manifest });
  const { app } = buildApp(db);
  try {
    const response = await inject(app, toolCallBody());
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.json().result.isError, false, response.body);
    const decision = db.state.decisions[0];
    const audit = db.state.audits.at(-1);
    assert.ok(decision && audit, 'legacy path must still record decision + audit');
    assert.deepEqual(decision.environment.runtimeActor, runtimeActorOfAudit(audit));
    assert.equal(decision.environment.runtimeActor.runtimeIdentity, 'qms-mcp-human:human:u.qms');
    assert.equal(decision.environment.runtimeActor.tenantId, TENANT);
    assert.equal(decision.environment.runtimeActor.sessionId, SESSION_ID);
    assert.equal(decision.environment.runtimeActor.taskId, TASK_RUN_ID);
    assert.equal(decision.environment.runtimeActor.grantId, GRANT_ID);
    assert.equal(decision.environment.runtimeActor.delegatedBy, null, 'no manifest principal → no faked delegation');
    assert.equal(audit.delegated_by, null);
  } finally {
    await app.close();
  }
});

test('M4-B2：无运行身份上下文（未提供 runtimeActor）→ Decision environment.runtimeActor=null（不伪造）', async () => {
  const db = createFakeQmsDb();
  const recorded = await recordToolDecision(db, {
    actor: { subjectId: 'u.qms', tenantId: TENANT, kind: 'human', roles: ['qms-operator'] },
    toolName: QMS_TOOL_NAME,
    toolKind: 'read',
    action: QMS_PERMISSION_REF,
    resource: `qms-tool:${QMS_TOOL_NAME}`,
    effect: 'DENY',
    reasonCode: 'SESSION_REQUIRED',
    requestId: 'req-no-runtime-actor',
  });
  assert.ok(recorded?.id.startsWith('ad_tool_'));
  assert.equal(db.state.decisions.length, 1);
  const decision = db.state.decisions[0];
  assert.equal(decision.environment.runtimeActor, null);
  assert.equal(decision.environment.sessionId, null);
  assert.equal(decision.environment.taskRunId, null);
  assert.equal(decision.environment.grantId, null);
});

test('RIT（enforce）无 token 的工具调用 → 401 RUNTIME_IDENTITY_REQUIRED', async () => {
  setRuntimeIdentityEnv('enforce');
  const db = createFakeQmsDb();
  const { app } = buildApp(db);
  try {
    const response = await inject(app, toolCallBody());
    assert.equal(response.statusCode, 401, response.body);
    assert.equal(response.json().error.data.code, 'RUNTIME_IDENTITY_REQUIRED');
  } finally {
    await app.close();
  }
});

test('RIT（enforce）受众隔离（G1-B）：aud=eaagp-runtime-resolve 的 token 打 QMS 工具门 → 401 AUDIENCE_MISMATCH + DENY 审计', async () => {
  setRuntimeIdentityEnv('enforce');
  const db = createFakeQmsDb();
  const { app, adapter } = buildApp(db);
  try {
    const issued = await issueRuntimeIdentity(db, {
      kind: 'node',
      nodeId: NODE_ID,
      resourceId: RESOURCE_ID,
      requestedScope: ['qms.tool.invoke'],
      ttlSeconds: 300,
      audience: 'eaagp-runtime-resolve',
      env: process.env,
    });
    const response = await inject(app, toolCallBody(), {
      'content-type': 'application/json',
      authorization: `Bearer ${issued.token}`,
      [QMS_SESSION_ID_HEADER]: SESSION_ID,
      [QMS_TASK_ID_HEADER]: TASK_RUN_ID,
    });
    assert.equal(response.statusCode, 401, response.body);
    assert.equal(response.json().error.data.code, 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH');
    assert.equal(adapter.calls, 0, 'an audience mismatch must not reach the QMS adapter');
    const denial = db.state.audits.find((row) => row.reason_code === 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH');
    assert.ok(denial, 'QMS audience denial must be audited');
    assert.equal(denial.outcome, 'DENY');
    assert.equal(denial.runtime_identity, `runtime:node:${NODE_ID}`);
  } finally {
    await app.close();
  }
});

/* ==================== 6. 失败语义 ==================== */

test('Adapter 失败 → ERROR 审计 + tool_invocations FAILED（无伪造结果）', async () => {
  setRuntimeIdentityEnv('shadow');
  const db = createFakeQmsDb();
  const failingAdapter = {
    mode: 'mysql',
    async searchRecords() {
      throw new QmsAdapterError(QMS_ERROR_CODES.DB_CONNECT_FAILED, 'QMS MySQL read failed (ECONNREFUSED)', 503);
    },
  };
  const { app } = buildApp(db, { adapter: failingAdapter });
  try {
    const response = await inject(app, toolCallBody());
    const result = response.json().result;
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.error.code, QMS_ERROR_CODES.DB_CONNECT_FAILED);
    const invocation = db.state.invocations.at(-1);
    assert.equal(invocation.status, 'FAILED');
    assert.equal(invocation.result_status, 'FAILED');
    const audit = db.state.audits.at(-1);
    assert.equal(audit.outcome, 'ERROR');
    assert.equal(audit.reason_code, QMS_ERROR_CODES.DB_CONNECT_FAILED);
    // 不泄露连接串/密码/主机
    assert.equal(JSON.stringify(invocation.result_json).includes('password'), false);
    assert.equal(JSON.stringify(audit.details).includes('10.0.6.179'), false);
  } finally {
    await app.close();
  }
});

test('审计写失败 → 503 RUNTIME_AUDIT_UNAVAILABLE，工具结果被扣留（fail-closed）', async () => {
  setRuntimeIdentityEnv('shadow');
  const db = createFakeQmsDb({ failAuditWrites: true });
  const { app } = buildApp(db);
  try {
    const response = await inject(app, toolCallBody());
    assert.equal(response.statusCode, 503, response.body);
    assert.equal(response.json().error.data.code, 'RUNTIME_AUDIT_UNAVAILABLE');
    assert.equal(response.json().result, undefined, 'tool result must be withheld');
  } finally {
    await app.close();
  }
});

test('运行时不可用（无可用 Tool 版本）→ 503 + 域内码 QMS_TOOL_VERSION_UNAVAILABLE', async () => {
  setRuntimeIdentityEnv('shadow');
  const db = createFakeQmsDb();
  const { app } = buildApp(db, {
    createRuntime: () => {
      throw new QmsAdapterError(QMS_ERROR_CODES.ADAPTER_NOT_CONFIGURED, 'QMS_DB_MODE=oracle-db is not supported', 503);
    },
  });
  try {
    const response = await inject(app, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    assert.equal(response.statusCode, 503, response.body);
    assert.equal(response.json().error.data.code, QMS_ERROR_CODES.ADAPTER_NOT_CONFIGURED);
    assert.equal(QMS_MCP_TRANSPORT_ERROR_CODES.TOOL_VERSION_UNAVAILABLE, QMS_ERROR_CODES.TOOL_VERSION_UNAVAILABLE);
  } finally {
    await app.close();
  }
});

test('无任何可消费 Tool 版本 → 503 QMS_TOOL_VERSION_UNAVAILABLE（不猜 latest）', async () => {
  setRuntimeIdentityEnv('shadow');
  const db = createFakeQmsDb();
  db.query = (async (text, values = []) => {
    const sql = String(text);
    if (/SELECT av\.id FROM asset_version av JOIN asset_definition ad/i.test(sql)) return { rows: [] };
    if (/FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id\s+WHERE av.id=\$1/i.test(sql)) return { rows: [] };
    if (/FROM policy/i.test(sql)) return { rows: [] };
    return { rows: [] };
  });
  const { app } = buildApp(db);
  try {
    const response = await inject(app, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    assert.equal(response.statusCode, 503, response.body);
    assert.equal(response.json().error.data.code, QMS_ERROR_CODES.TOOL_VERSION_UNAVAILABLE);
  } finally {
    await app.close();
  }
});

/* ==================== 7. 适配器状态端点 ==================== */

test('GET adapter-status：无认证 401；已认证只暴露模式/池状态，不含密码或 SecretRef 内容', async () => {
  setRuntimeIdentityEnv('shadow');
  const db = createFakeQmsDb();
  const { app } = buildApp(db);
  try {
    const anonymous = await app.inject({ method: 'GET', url: QMS_ADAPTER_STATUS_HTTP_PATH });
    assert.equal(anonymous.statusCode, 401);

    const response = await app.inject({
      method: 'GET',
      url: QMS_ADAPTER_STATUS_HTTP_PATH,
      headers: { 'x-test-auth': JSON.stringify(HUMAN) },
    });
    assert.equal(response.statusCode, 200, response.body);
    const body = response.json();
    assert.equal(body.adapterMode, 'mock');
    assert.equal(body.toolName, QMS_TOOL_NAME);
    assert.equal(body.permissionRef, QMS_PERMISSION_REF);
    assert.equal(body.runtime, 'initialized');
    assert.equal(body.fixture, 'qms-quality-records');
    assert.equal(body.configError, null);
    assert.equal(response.headers['cache-control'], 'no-store');
    const serialized = JSON.stringify(body);
    for (const forbidden of ['password', 'secret', '10.0.6.179', 'eaagp_ro']) {
      assert.equal(serialized.toLowerCase().includes(forbidden.toLowerCase()), false, `status must not expose ${forbidden}`);
    }
  } finally {
    await app.close();
  }
});

/* ==================== 8. 生产装配 ==================== */

test('生产装配：buildGovernanceApp 注册 QMS POST/GET/DELETE + adapter-status；懒构造不阻断启动', async () => {
  const { buildGovernanceApp } = await import('../src/index.ts');
  const stubPool = {
    query: async () => ({ rows: [] }),
    connect: async () => { throw new Error('stub pool: 装配期不应取连接'); },
  };
  const app = buildGovernanceApp(stubPool, Fastify({ logger: false }));
  await app.ready();
  try {
    assert.equal(app.hasRoute({ method: 'POST', url: QMS_MCP_HTTP_PATH }), true);
    assert.equal(app.hasRoute({ method: 'GET', url: QMS_MCP_HTTP_PATH }), true);
    assert.equal(app.hasRoute({ method: 'DELETE', url: QMS_MCP_HTTP_PATH }), true);
    assert.equal(app.hasRoute({ method: 'GET', url: QMS_ADAPTER_STATUS_HTTP_PATH }), true);
    // 无身份 → 401（不因「已装配」放行工具）；GET 也不是 SSE 长连接。
    const post = await app.inject({
      method: 'POST',
      url: QMS_MCP_HTTP_PATH,
      payload: { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
    });
    assert.equal(post.statusCode, 401);
  } finally {
    await app.close();
  }
});

/* ==================== 9. 纯函数 ==================== */

test('qmsToolEntryOfManifest / toolVersionIdOfEntry：只认 TOOL Entry，版本 id 为 <assetId>@<version>', () => {
  const manifest = sessionManifestFixture();
  const entry = qmsToolEntryOfManifest(manifest);
  assert.equal(entry.ref, QMS_TOOL_ID);
  assert.equal(toolVersionIdOfEntry(entry), TOOL_VERSION_ID);
  assert.equal(toolVersionIdOfEntry(null), null);

  // namespace 退化匹配（ref 被回填为版本 id 时的兼容路径）
  const byNamespace = qmsToolEntryOfManifest({
    entries: [{ type: 'TOOL', ref: 'tool.other', version: '9.9.9', metadata: { namespace: 'qms' } }],
  });
  assert.equal(byNamespace.ref, 'tool.other');
  assert.equal(qmsToolEntryOfManifest({ entries: [{ type: 'SKILL', ref: QMS_TOOL_ID, version: '1.0.0' }] }, QMS_TOOL_ID), null);
  assert.equal(qmsToolEntryOfManifest(null), null);
});

test('QMS 域内错误码不进入 TARGET_ERROR_CODES（冻结的错误码表不被本卡扩写）', async () => {
  const { TARGET_ERROR_CODES } = await import('../src/error-codes.ts');
  assert.ok(Array.isArray(TARGET_ERROR_CODES) && TARGET_ERROR_CODES.length > 0);
  for (const code of Object.values(QMS_ERROR_CODES)) {
    assert.equal(TARGET_ERROR_CODES.includes(code), false, `${code} must stay domain-local`);
  }
  assert.equal(QMS_ERROR_CODES.TOOL_VERSION_UNAVAILABLE, 'QMS_TOOL_VERSION_UNAVAILABLE');
});

test('DENY（G4 回归）：TaskRun session_id 为 NULL → SESSION_REQUIRED（禁止借用任意合法会话）', async () => {
  setRuntimeIdentityEnv('shadow');
  const db = createFakeQmsDb();
  db.state.taskRow = { ...db.state.taskRow, session_id: null };
  const { app, adapter } = buildApp(db);
  try {
    const response = await inject(app, toolCallBody());
    const result = response.json().result;
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.error.details.reasonCode, 'SESSION_REQUIRED');
    assert.equal(adapter.calls, 0);
    assert.equal(db.state.audits.at(-1).reason_code, 'SESSION_REQUIRED');
  } finally {
    await app.close();
  }
});
