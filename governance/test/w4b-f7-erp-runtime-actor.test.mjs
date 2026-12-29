// W4B-F7 方案A（Owner-2026-12-29T08:28CST-DA-item264-e4083-W4B-F7-OptionA）：
// ERP MCP HTTP 传输服务端派生六字段 runtimeActor（sessionId/taskId/grantId/delegatedBy 非空）+
// SessionManifest/Lease/task_run 严格交叉校验 + fail-closed + erp_audit_event 哈希链与 decision_id 关联。
//
// 真实性边界：纯离线进程内 fake DB（含 connect 事务壳以驱动真实 createDbErpAuditSink 哈希链校验）+
// 进程内 Ed25519 测试密钥 + mock ERP adapter；无真实 Postgres/Oracle/SSH/凭据/网络。
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { after, before } from 'node:test';
import Fastify from 'fastify';

import { digestContent } from '../src/compiler.ts';
import { createDbErpAuditSink, ERP_AUDIT_GENESIS_HASH, ERP_AUDIT_HASH_VERSION } from '../src/integrations/erp-audit.ts';
import { ERP_TOOL_ACTION } from '../src/integrations/erp-decisions.ts';
import { ERP_MOCK_FIXTURE_IDS } from '../src/integrations/erp-fixtures.ts';
import {
  ERP_MCP_HTTP_PATH,
  ERP_META_SESSION_ID,
  ERP_META_TASK_ID,
  ERP_SESSION_ID_HEADER,
  ERP_TASK_ID_HEADER,
  createErpMcpRuntime,
  erpRequestContextClaims,
  registerErpMcpRoutes,
} from '../src/integrations/erp-mcp-http.ts';
import { issueRuntimeIdentity } from '../src/runtime-identity/index.ts';
import {
  ERP_CLIENT_ROW_ID,
  resolveErpMcpRegistration,
} from '../../node-agent/erp-mcp.mjs';
import { removeTaskPatch } from '../../node-agent/qms-task-patch.mjs';
import { runtimePatch, writeMcpTaskPatch } from '../../node-agent/node-agent.mjs';

const BUNDLE_ROOT = fileURLToPath(new URL('../../bundles/', import.meta.url));
const TENANT = 'tenant-w4b-f7';
const OTHER_TENANT = 'tenant-w4b-other';
const NODE_ID = 'node-w4b-f7-01';
const RESOURCE_ID = 'dsh-w4b-f7-01';
const SESSION_ID = 'ses.w4b.f7.001';
const OTHER_SESSION_ID = 'ses.w4b.f7.other';
const TASK_ID = 'run.w4b.f7.001';
const GRANT_ID = 'agr.w4b.f7.001';
const DELEGATED_BY = 'u.w4b.f7.owner';
const ORG_POSITION = 'pos.w4b.f7.ops';
const MANIFEST_ID = 'sman.w4b.f7.001';
const LEASE_ID = 'lease.w4b.f7.001';
const MANIFEST_DIGEST = digestContent({ fixture: 'w4b-f7-manifest', SESSION_ID });

const KEY = generateKeyPairSync('ed25519');
const PRIVATE_PEM = KEY.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

const ENV_KEYS = [
  'AUTH_DISABLED',
  'NODE_ENV',
  'ERP_ADAPTER_MODE',
  'RUNTIME_IDENTITY_PRIVATE_KEY',
  'RUNTIME_IDENTITY_KEY_PURPOSE',
  'RUNTIME_IDENTITY_MODE',
  'RUNTIME_IDENTITY_LEGACY_JWT',
];
const savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

before(() => {
  process.env.AUTH_DISABLED = 'false';
  process.env.NODE_ENV = 'test';
  process.env.ERP_ADAPTER_MODE = 'mock';
  process.env.RUNTIME_IDENTITY_PRIVATE_KEY = PRIVATE_PEM;
  process.env.RUNTIME_IDENTITY_KEY_PURPOSE = 'runtime-identity';
  process.env.RUNTIME_IDENTITY_MODE = 'enforce';
  process.env.RUNTIME_IDENTITY_LEGACY_JWT = 'deny';
});

after(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const futureIso = (seconds = 3600) => new Date(Date.now() + seconds * 1000).toISOString();
const pastIso = (seconds = 300) => new Date(Date.now() - seconds * 1000).toISOString();

function createFakeErpDb(overrides = {}) {
  const manifest = {
    schemaVersion: 'eaagp.session-manifest/v1',
    sessionManifestId: MANIFEST_ID,
    sessionId: SESSION_ID,
    tenantId: TENANT,
    principal: { userId: DELEGATED_BY, orgPositionIds: [ORG_POSITION], subjectType: 'ORG_POSITION' },
    resource: { resourceId: RESOURCE_ID },
    authorization: {
      grantId: GRANT_ID,
      allowedCapabilities: { skills: [], tools: ['erp.query_work_order'], contexts: [], dataScopes: ['ERP-READ'] },
    },
    revocationEpoch: 1,
    ...(overrides.manifest ?? {}),
  };

  const state = {
    nodes: new Map([
      [NODE_ID, { id: NODE_ID, tenant_id: TENANT, status: 'active', enrollment_status: 'enrolled', revocation_epoch: 1 }],
      ...(overrides.extraNodes ?? []),
    ]),
    revokedJtis: new Set(overrides.revokedJtis ?? []),
    sessions: new Map([
      [SESSION_ID, {
        session_id: SESSION_ID,
        tenant_id: TENANT,
        status: 'READY',
        principal_user_id: DELEGATED_BY,
        org_position_id: ORG_POSITION,
        listing_id: 'lst.w4b.f7',
        grant_id: GRANT_ID,
        release_id: 'rel.w4b.f7',
        release_manifest_id: 'rman.w4b.f7',
        release_manifest_digest: digestContent({ release: 1 }),
        resolved_version: {},
        runtime_requirements: {},
        resource_id: RESOURCE_ID,
        resource_tenant_id: TENANT,
        attestation_digest: digestContent({ att: 1 }),
        purpose: 'w4b f7 erp unit test',
        session_manifest_id: MANIFEST_ID,
        manifest_digest: MANIFEST_DIGEST,
        lease_id: LEASE_ID,
        revocation_epoch: 1,
        evidence_summary: {},
        expires_at: futureIso(3600),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        ...(overrides.session ?? {}),
      }],
    ]),
    manifests: new Map([
      [SESSION_ID, {
        session_manifest_id: MANIFEST_ID,
        tenant_id: TENANT,
        session_id: SESSION_ID,
        digest: MANIFEST_DIGEST,
        schema_version: 'eaagp.session-manifest/v1',
        status: 'ACTIVE',
        manifest,
        ...(overrides.manifestRow ?? {}),
      }],
    ]),
    leases: new Map([
      [SESSION_ID, {
        lease_id: LEASE_ID,
        tenant_id: TENANT,
        session_id: SESSION_ID,
        session_manifest_digest: MANIFEST_DIGEST,
        resource_id: RESOURCE_ID,
        sequence: 1,
        nonce: 'nonce.w4b.f7',
        status: 'ACTIVE',
        revocation_epoch: 1,
        expires_at: futureIso(3600),
        lease: { leaseId: LEASE_ID, sessionManifestDigest: MANIFEST_DIGEST, status: 'ACTIVE', sequence: 1 },
        ...(overrides.leaseRow ?? {}),
      }],
    ]),
    tasks: new Map([
      [TASK_ID, { id: TASK_ID, session_id: SESSION_ID, ...(overrides.taskRow ?? {}) }],
      ...(overrides.extraTasks ?? []),
    ]),
    grants: new Map([
      [GRANT_ID, {
        grant_id: GRANT_ID,
        tenant_id: TENANT,
        status: 'ACTIVE',
        subject_type: 'ORG_POSITION',
        subject_json: { orgPositionIds: [ORG_POSITION] },
        subject_digest: digestContent({ sub: ORG_POSITION }),
        release_id: 'rel.w4b.f7',
        release_content_digest: digestContent({ rel: 1 }),
        allowed_capabilities: { skills: [], tools: [], contexts: [], dataScopes: ['ERP-READ'] },
        capability_digest: digestContent({ cap: 1 }),
        effective_at: pastIso(600),
        expires_at: futureIso(3600),
        revoked_at: null,
        revoked_by: null,
        revoke_reason: null,
        revocation_epoch: 1,
        revision: 1,
        ...(overrides.grantRow ?? {}),
      }],
    ]),
    policyRows: overrides.policyRows ?? [
      { id: 1, subject: `runtime:node:${NODE_ID}`, resource: 'erp-tool:*', action: ERP_TOOL_ACTION, data_scope: null, effect: 'allow' },
    ],
    decisions: [],
    erpAuditEvents: [],
    runtimeAuditEvents: [],
  };

  if (overrides.noManifest) state.manifests.delete(SESSION_ID);
  if (overrides.noLease) state.leases.delete(SESSION_ID);
  if (overrides.noSession) state.sessions.delete(SESSION_ID);
  if (overrides.noTask) state.tasks.delete(TASK_ID);

  async function query(text, values = []) {
    const sql = String(text).replace(/\s+/g, ' ').trim();
    if (/^(BEGIN|COMMIT|ROLLBACK|SELECT pg_advisory_xact_lock)/i.test(sql)) {
      return { rows: [], rowCount: 0 };
    }
    if (/^SELECT .* FROM node WHERE id=\$1/i.test(sql)) {
      const node = state.nodes.get(values[0]);
      return { rows: node ? [node] : [], rowCount: node ? 1 : 0 };
    }
    if (/^SELECT .* FROM runtime_identity_revocation WHERE jti=\$1/i.test(sql)) {
      const revoked = state.revokedJtis.has(values[0]);
      return { rows: revoked ? [{ jti: values[0] }] : [], rowCount: revoked ? 1 : 0 };
    }
    if (/^SELECT \* FROM market_session WHERE session_id=\$1/i.test(sql)) {
      const row = state.sessions.get(values[0]);
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    }
    if (/^SELECT \* FROM market_session_manifest WHERE session_id=\$1 AND status='ACTIVE'/i.test(sql)) {
      const row = state.manifests.get(values[0]);
      return { rows: row && row.status === 'ACTIVE' ? [row] : [], rowCount: row && row.status === 'ACTIVE' ? 1 : 0 };
    }
    if (/^SELECT \* FROM market_lease WHERE session_id=\$1 AND session_manifest_digest=\$2/i.test(sql)) {
      const row = state.leases.get(values[0]);
      const match = row && row.session_manifest_digest === values[1];
      return { rows: match ? [row] : [], rowCount: match ? 1 : 0 };
    }
    if (/^SELECT id, session_id FROM task_run WHERE id=\$1/i.test(sql)) {
      const row = state.tasks.get(values[0]);
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    }
    if (/FROM market_grant WHERE grant_id=\$1/i.test(sql)) {
      const row = state.grants.get(values[0]);
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    }
    if (/FROM policy\b/i.test(sql)) {
      const [subjects, resource, action, scope] = values;
      const allowedSubjects = Array.isArray(subjects) ? subjects : [];
      const matched = state.policyRows.filter((row) => allowedSubjects.includes(row.subject)
        && String(resource ?? '').startsWith(String(row.resource ?? '').replace(/\*/g, ''))
        && (row.action === '*' || row.action === action)
        && (row.data_scope == null || row.data_scope === '*' || row.data_scope === scope));
      return { rows: matched, rowCount: matched.length };
    }
    if (/^INSERT INTO authorization_decisions/i.test(sql)) {
      const id = values[0];
      if (state.decisions.some((row) => row.id === id)) return { rows: [], rowCount: 0 };
      const row = {
        id,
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
      };
      state.decisions.push(row);
      return { rows: [row], rowCount: 1 };
    }
    if (/^INSERT INTO runtime_audit_event/i.test(sql)) {
      const eventId = values[0];
      if (state.runtimeAuditEvents.some((row) => row.event_id === eventId)) return { rows: [], rowCount: 0 };
      const row = {
        event_id: eventId,
        tenant_id: values[1],
        runtime_identity: values[2],
        session_id: values[3],
        task_id: values[4],
        grant_id: values[5],
        delegated_by: values[6],
        action: values[7],
        resource: values[8],
        decision_id: values[12],
        outcome: values[13],
        reason_code: values[14],
        details: JSON.parse(values[18]),
      };
      state.runtimeAuditEvents.push(row);
      return { rows: [row], rowCount: 1 };
    }
    if (/SELECT .* FROM erp_audit_event WHERE event_id\s*=\s*\$1/i.test(sql)) {
      const existing = state.erpAuditEvents.find((row) => row.event_id === values[0]);
      return { rows: existing ? [existing] : [], rowCount: existing ? 1 : 0 };
    }
    if (/SELECT sequence, chain_hash FROM erp_audit_event WHERE chain_id\s*=\s*\$1 ORDER BY sequence DESC LIMIT 1/i.test(sql)) {
      const list = state.erpAuditEvents.filter((row) => row.chain_id === values[0]);
      const head = list.length > 0 ? list[list.length - 1] : null;
      return { rows: head ? [{ sequence: head.sequence, chain_hash: head.chain_hash }] : [], rowCount: head ? 1 : 0 };
    }
    if (/^INSERT INTO erp_audit_event/i.test(sql)) {
      const eventId = values[0];
      if (state.erpAuditEvents.some((row) => row.event_id === eventId)) return { rows: [], rowCount: 0 };
      const row = {
        event_id: values[0],
        chain_id: values[1],
        sequence: values[2],
        tenant_id: values[3],
        occurred_at: values[4],
        actor_type: values[5],
        actor_id: values[6],
        event_type: values[7],
        outcome: values[8],
        reason_code: values[9],
        adapter_mode: values[10],
        work_order_no: values[11],
        idempotency_key: values[12],
        request_id: values[13],
        decision_id: values[14],
        policy_version: values[15],
        policy_digest: values[16],
        payload_hash: values[17],
        prev_chain_hash: values[18],
        chain_hash: values[19],
        detail: typeof values[20] === 'string' ? JSON.parse(values[20]) : values[20],
        runtime_identity: values[21],
        session_id: values[22],
        task_id: values[23],
        grant_id: values[24],
        delegated_by: values[25],
        hash_version: values[26],
      };
      state.erpAuditEvents.push(row);
      return { rows: [{ event_id: row.event_id, sequence: row.sequence }], rowCount: 1 };
    }
    if (/SELECT .* FROM erp_audit_event WHERE chain_id\s*=\s*\$1 ORDER BY sequence ASC/i.test(sql)) {
      const rows = state.erpAuditEvents
        .filter((row) => row.chain_id === values[0])
        .sort((a, b) => a.sequence - b.sequence);
      return { rows, rowCount: rows.length };
    }
    return { rows: [], rowCount: 0 };
  }

  return {
    state,
    query,
    async connect() {
      return { query, release() {} };
    },
  };
}

async function buildAppWithDb(db) {
  const auditSink = createDbErpAuditSink(db);
  const app = Fastify({ logger: false, genReqId: () => randomUUID() });
  registerErpMcpRoutes(app, db, {
    env: { ...process.env, ERP_ADAPTER_MODE: 'mock', NODE_ENV: 'test' },
    nodeEnv: 'test',
    createRuntime: () => createErpMcpRuntime({
      db,
      auditSink,
      env: { ...process.env, ERP_ADAPTER_MODE: 'mock', NODE_ENV: 'test' },
      nodeEnv: 'test',
    }),
  });
  await app.ready();
  return { app, auditSink };
}

async function issueTestRit(db, overrides = {}) {
  return issueRuntimeIdentity(db, {
    kind: 'node',
    nodeId: NODE_ID,
    resourceId: RESOURCE_ID,
    requestedScope: ['erp.tool.invoke'],
    ttlSeconds: 300,
    env: process.env,
    ...overrides,
  });
}

function queryWorkOrderCall(extraArgs = {}, meta = undefined) {
  return {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: {
      name: 'erp.query_work_order',
      arguments: { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED, ...extraArgs },
      ...(meta ? { _meta: meta } : {}),
    },
  };
}

test('W4B-F7：erpRequestContextClaims 遵循 HTTP 头优先、其次 _meta，绝不读取 params.arguments，批次冲突判 conflict', () => {
  assert.deepEqual(
    erpRequestContextClaims(
      queryWorkOrderCall(
        { sessionId: 'arg-ses', taskId: 'arg-task', grantId: 'arg-grant', delegatedBy: 'arg-user' },
        { [ERP_META_SESSION_ID]: 'meta-ses', [ERP_META_TASK_ID]: 'meta-task' },
      ),
      { [ERP_SESSION_ID_HEADER]: 'hdr-ses', [ERP_TASK_ID_HEADER]: 'hdr-task' },
    ),
    { sessionId: 'hdr-ses', taskId: 'hdr-task', conflict: false },
  );
  assert.deepEqual(
    erpRequestContextClaims(
      queryWorkOrderCall(
        { sessionId: 'arg-ses', taskId: 'arg-task' },
        { [ERP_META_SESSION_ID]: 'meta-ses', [ERP_META_TASK_ID]: 'meta-task' },
      ),
      {},
    ),
    { sessionId: 'meta-ses', taskId: 'meta-task', conflict: false },
  );
  // 只有 params.arguments → 空声明（绝不采信工具参数）。
  assert.deepEqual(
    erpRequestContextClaims(queryWorkOrderCall({ sessionId: 'arg-ses', taskId: 'arg-task' }), {}),
    { sessionId: '', taskId: '', conflict: false },
  );
  // 批次中两个 tools/call 的 _meta 冲突 → conflict=true。
  const batchConflict = erpRequestContextClaims(
    [
      queryWorkOrderCall({}, { [ERP_META_SESSION_ID]: 'ses-1', [ERP_META_TASK_ID]: 'run-1' }),
      queryWorkOrderCall({}, { [ERP_META_SESSION_ID]: 'ses-2', [ERP_META_TASK_ID]: 'run-1' }),
    ],
    {},
  );
  assert.equal(batchConflict.conflict, true);
});

test('W4B-F7：HTTP header 派生六字段非空 runtimeActor，落 authorization_decisions 与 erp_audit_event 哈希链及 decision_id 关联', async () => {
  const db = createFakeErpDb();
  const { app, auditSink } = await buildAppWithDb(db);
  try {
    const rit = (await issueTestRit(db)).token;
    const response = await app.inject({
      method: 'POST',
      url: ERP_MCP_HTTP_PATH,
      headers: {
        authorization: `Bearer ${rit}`,
        [ERP_SESSION_ID_HEADER]: SESSION_ID,
        [ERP_TASK_ID_HEADER]: TASK_ID,
      },
      // 刻意在 arguments 与 _meta 中夹带伪造 grantId / delegatedBy / sessionId：服务端不得采信。
      payload: queryWorkOrderCall(
        { sessionId: 'ses.forged', taskId: 'run.forged', grantId: 'agr.forged', delegatedBy: 'u.forged' },
        {
          [ERP_META_SESSION_ID]: 'ses.meta.ignored',
          [ERP_META_TASK_ID]: 'run.meta.ignored',
          'eaagp/grantId': 'agr.meta.forged',
          'eaagp/delegatedBy': 'u.meta.forged',
        },
      ),
    });
    assert.equal(response.statusCode, 200, response.body);
    const body = response.json();
    assert.equal(body.result.isError, false, response.body);
    assert.equal(body.result.structuredContent.workOrder.workOrderNo, ERP_MOCK_FIXTURE_IDS.KITTED);

    assert.equal(db.state.decisions.length, 1);
    const decision = db.state.decisions[0];
    assert.equal(decision.decision, 'PERMIT');
    assert.equal(decision.action, ERP_TOOL_ACTION);
    const expectedActor = {
      runtimeIdentity: `runtime:node:${NODE_ID}`,
      tenantId: TENANT,
      sessionId: SESSION_ID,
      taskId: TASK_ID,
      grantId: GRANT_ID,
      delegatedBy: DELEGATED_BY,
    };
    assert.deepEqual(decision.environment.runtimeActor, expectedActor);
    for (const [k, v] of Object.entries(decision.environment.runtimeActor)) {
      assert.equal(typeof v, 'string', `runtimeActor.${k} must be non-empty string`);
      assert.ok(v.trim().length > 0, `runtimeActor.${k} must not be blank`);
    }
    assert.equal(decision.environment.sessionId, SESSION_ID);
    assert.equal(decision.environment.taskRunId, TASK_ID);
    assert.equal(decision.environment.grantId, GRANT_ID);

    assert.equal(db.state.erpAuditEvents.length, 1);
    const audit = db.state.erpAuditEvents[0];
    assert.equal(audit.hash_version, ERP_AUDIT_HASH_VERSION);
    assert.equal(audit.prev_chain_hash, ERP_AUDIT_GENESIS_HASH);
    assert.equal(audit.decision_id, decision.environment.pdpDecisionId);
    assert.equal(audit.runtime_identity, expectedActor.runtimeIdentity);
    assert.equal(audit.tenant_id, expectedActor.tenantId);
    assert.equal(audit.session_id, expectedActor.sessionId);
    assert.equal(audit.task_id, expectedActor.taskId);
    assert.equal(audit.grant_id, expectedActor.grantId);
    assert.equal(audit.delegated_by, expectedActor.delegatedBy);

    const verification = await auditSink.verifyChain();
    assert.equal(verification.valid, true, JSON.stringify(verification));
    assert.equal(verification.checked, 1);
    assert.equal(response.body.includes(rit), false);
  } finally {
    await app.close();
  }
});

test('W4B-F7：无 HTTP header 时接受 params._meta 声明并完成服务端绑定派生六字段', async () => {
  const db = createFakeErpDb();
  const { app, auditSink } = await buildAppWithDb(db);
  try {
    const rit = (await issueTestRit(db)).token;
    const response = await app.inject({
      method: 'POST',
      url: ERP_MCP_HTTP_PATH,
      headers: { authorization: `Bearer ${rit}` },
      payload: queryWorkOrderCall(
        { grantId: 'agr.forged', delegatedBy: 'u.forged' },
        { [ERP_META_SESSION_ID]: SESSION_ID, [ERP_META_TASK_ID]: TASK_ID },
      ),
    });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.json().result.isError, false);
    assert.equal(db.state.decisions.length, 1);
    assert.deepEqual(db.state.decisions[0].environment.runtimeActor, {
      runtimeIdentity: `runtime:node:${NODE_ID}`,
      tenantId: TENANT,
      sessionId: SESSION_ID,
      taskId: TASK_ID,
      grantId: GRANT_ID,
      delegatedBy: DELEGATED_BY,
    });
    assert.equal((await auditSink.verifyChain()).valid, true);
  } finally {
    await app.close();
  }
});

test('W4B-F7：控制面 initialize / tools/list / ping 不要求会话头，部署探测不回归', async () => {
  const db = createFakeErpDb();
  const { app } = await buildAppWithDb(db);
  try {
    const rit = (await issueTestRit(db)).token;
    for (const payload of [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      { jsonrpc: '2.0', id: 3, method: 'ping' },
    ]) {
      const response = await app.inject({
        method: 'POST',
        url: ERP_MCP_HTTP_PATH,
        headers: { authorization: `Bearer ${rit}` },
        payload,
      });
      assert.equal(response.statusCode, 200, `${payload.method}: ${response.body}`);
    }
    assert.equal(db.state.decisions.length, 0);
  } finally {
    await app.close();
  }
});

test('W4B-F7 fail-closed 矩阵：缺失/自报参数/跨租户/错 task_run/未绑定 task_run(G4)/失效 Manifest 或 Lease 全部拒绝且零执行', async () => {
  const cases = [
    {
      name: '缺 sessionId 与 taskId（即使 arguments 自报也不采信）',
      dbOverrides: {},
      headers: {},
      payload: queryWorkOrderCall({ sessionId: SESSION_ID, taskId: TASK_ID, grantId: GRANT_ID, delegatedBy: DELEGATED_BY }),
      expectedStatus: 401,
      expectedCode: 'RUNTIME_IDENTITY_INVALID',
      expectedReason: 'RUNTIME_SESSION_REQUIRED',
    },
    {
      name: '仅带 sessionId、缺 taskId',
      dbOverrides: {},
      headers: { [ERP_SESSION_ID_HEADER]: SESSION_ID },
      payload: queryWorkOrderCall(),
      expectedStatus: 401,
      expectedCode: 'RUNTIME_IDENTITY_INVALID',
      expectedReason: 'RUNTIME_TASK_REQUIRED',
    },
    {
      name: '仅带 taskId、缺 sessionId',
      dbOverrides: {},
      headers: { [ERP_TASK_ID_HEADER]: TASK_ID },
      payload: queryWorkOrderCall(),
      expectedStatus: 401,
      expectedCode: 'RUNTIME_IDENTITY_INVALID',
      expectedReason: 'RUNTIME_SESSION_REQUIRED',
    },
    {
      name: 'JSON-RPC 批次 _meta 冲突',
      dbOverrides: {},
      headers: {},
      payload: [
        queryWorkOrderCall({}, { [ERP_META_SESSION_ID]: SESSION_ID, [ERP_META_TASK_ID]: TASK_ID }),
        queryWorkOrderCall({}, { [ERP_META_SESSION_ID]: OTHER_SESSION_ID, [ERP_META_TASK_ID]: TASK_ID }),
      ],
      expectedStatus: 400,
      expectedCode: 'RUNTIME_IDENTITY_INVALID',
      expectedReason: 'RUNTIME_CONTEXT_CONFLICT',
    },
    {
      name: '跨租户 session（session.tenant_id != rit.tenantId）',
      dbOverrides: { session: { tenant_id: OTHER_TENANT, resource_tenant_id: OTHER_TENANT } },
      headers: { [ERP_SESSION_ID_HEADER]: SESSION_ID, [ERP_TASK_ID_HEADER]: TASK_ID },
      payload: queryWorkOrderCall(),
      expectedStatus: 403,
      expectedCode: 'RUNTIME_IDENTITY_TENANT_MISMATCH',
    },
    {
      name: '跨租户 manifest（manifest.tenantId != rit.tenantId）',
      dbOverrides: { manifest: { tenantId: OTHER_TENANT } },
      headers: { [ERP_SESSION_ID_HEADER]: SESSION_ID, [ERP_TASK_ID_HEADER]: TASK_ID },
      payload: queryWorkOrderCall(),
      expectedStatus: 403,
      expectedCode: 'RUNTIME_IDENTITY_TENANT_MISMATCH',
    },
    {
      name: '不存在的 task_run',
      dbOverrides: { noTask: true },
      headers: { [ERP_SESSION_ID_HEADER]: SESSION_ID, [ERP_TASK_ID_HEADER]: TASK_ID },
      payload: queryWorkOrderCall(),
      expectedStatus: 401,
      expectedCode: 'RUNTIME_IDENTITY_INVALID',
      expectedReason: 'RUNTIME_TASK_NOT_FOUND',
    },
    {
      name: '错 task_run 绑定（task_run.session_id 指向其它会话）',
      dbOverrides: { taskRow: { session_id: OTHER_SESSION_ID } },
      headers: { [ERP_SESSION_ID_HEADER]: SESSION_ID, [ERP_TASK_ID_HEADER]: TASK_ID },
      payload: queryWorkOrderCall(),
      expectedStatus: 409,
      expectedCode: 'RUNTIME_DELEGATION_MISMATCH',
    },
    {
      name: 'G4 回归：未绑定会话的 task_run（task_run.session_id IS NULL）禁止被借用',
      dbOverrides: { taskRow: { session_id: null } },
      headers: { [ERP_SESSION_ID_HEADER]: SESSION_ID, [ERP_TASK_ID_HEADER]: TASK_ID },
      payload: queryWorkOrderCall(),
      expectedStatus: 409,
      expectedCode: 'RUNTIME_DELEGATION_MISMATCH',
      expectedReason: 'RUNTIME_TASK_SESSION_UNBOUND',
    },
    {
      name: '失效/SUPERSEDED SessionManifest（无 ACTIVE Manifest）',
      dbOverrides: { manifestRow: { status: 'SUPERSEDED' } },
      headers: { [ERP_SESSION_ID_HEADER]: SESSION_ID, [ERP_TASK_ID_HEADER]: TASK_ID },
      payload: queryWorkOrderCall(),
      expectedStatus: 401,
      expectedCode: 'RUNTIME_IDENTITY_INVALID',
      expectedReason: 'RUNTIME_SESSION_NOT_FOUND',
    },
    {
      name: '已终止会话（market_session.status=TERMINATED）',
      dbOverrides: { session: { status: 'TERMINATED' } },
      headers: { [ERP_SESSION_ID_HEADER]: SESSION_ID, [ERP_TASK_ID_HEADER]: TASK_ID },
      payload: queryWorkOrderCall(),
      expectedStatus: 401,
      expectedCode: 'RUNTIME_IDENTITY_INVALID',
      expectedReason: 'RUNTIME_SESSION_TERMINATED',
    },
    {
      name: '已撤销 Lease（market_lease.status=REVOKED）',
      dbOverrides: { leaseRow: { status: 'REVOKED' } },
      headers: { [ERP_SESSION_ID_HEADER]: SESSION_ID, [ERP_TASK_ID_HEADER]: TASK_ID },
      payload: queryWorkOrderCall(),
      expectedStatus: 401,
      expectedCode: 'RUNTIME_IDENTITY_INVALID',
      expectedReason: 'RUNTIME_LEASE_INACTIVE',
    },
    {
      name: 'Lease 已过期（lease.expires_at 过期，即使 session.expires_at 未过期）',
      dbOverrides: { leaseRow: { expires_at: pastIso(60) } },
      headers: { [ERP_SESSION_ID_HEADER]: SESSION_ID, [ERP_TASK_ID_HEADER]: TASK_ID },
      payload: queryWorkOrderCall(),
      expectedStatus: 401,
      expectedCode: 'RUNTIME_IDENTITY_INVALID',
      expectedReason: 'RUNTIME_LEASE_EXPIRED',
    },
    {
      name: 'Manifest revocationEpoch 漂移',
      dbOverrides: { manifest: { revocationEpoch: 2 }, session: { revocation_epoch: 2 } },
      headers: { [ERP_SESSION_ID_HEADER]: SESSION_ID, [ERP_TASK_ID_HEADER]: TASK_ID },
      payload: queryWorkOrderCall(),
      expectedStatus: 401,
      expectedCode: 'RUNTIME_IDENTITY_EPOCH_STALE',
    },
    {
      name: '资源不匹配（session.resource_id != rit.resourceId）',
      dbOverrides: { session: { resource_id: 'dsh-other-resource' } },
      headers: { [ERP_SESSION_ID_HEADER]: SESSION_ID, [ERP_TASK_ID_HEADER]: TASK_ID },
      payload: queryWorkOrderCall(),
      expectedStatus: 401,
      expectedCode: 'RUNTIME_IDENTITY_INVALID',
      expectedReason: 'RUNTIME_RESOURCE_MISMATCH',
    },
    {
      name: 'Manifest 缺少 principal.userId（不能派生 delegatedBy）',
      dbOverrides: { manifest: { principal: { userId: '', orgPositionIds: [ORG_POSITION] } } },
      headers: { [ERP_SESSION_ID_HEADER]: SESSION_ID, [ERP_TASK_ID_HEADER]: TASK_ID },
      payload: queryWorkOrderCall(),
      expectedStatus: 401,
      expectedCode: 'RUNTIME_IDENTITY_INVALID',
      expectedReason: 'RUNTIME_MANIFEST_PRINCIPAL_MISSING',
    },
    {
      name: 'Manifest 与 session 均缺少 grantId',
      dbOverrides: { manifest: { authorization: { grantId: '' } }, session: { grant_id: '' } },
      headers: { [ERP_SESSION_ID_HEADER]: SESSION_ID, [ERP_TASK_ID_HEADER]: TASK_ID },
      payload: queryWorkOrderCall(),
      expectedStatus: 401,
      expectedCode: 'RUNTIME_IDENTITY_INVALID',
      expectedReason: 'RUNTIME_MANIFEST_GRANT_MISSING',
    },
  ];

  for (const tc of cases) {
    const db = createFakeErpDb(tc.dbOverrides);
    const { app } = await buildAppWithDb(db);
    try {
      const rit = (await issueTestRit(db)).token;
      const response = await app.inject({
        method: 'POST',
        url: ERP_MCP_HTTP_PATH,
        headers: { authorization: `Bearer ${rit}`, ...tc.headers },
        payload: tc.payload,
      });
      assert.equal(response.statusCode, tc.expectedStatus, `${tc.name}: got ${response.statusCode} ${response.body}`);
      const body = response.json();
      assert.equal(body.error.data.code, tc.expectedCode, `${tc.name}: ${response.body}`);
      if (tc.expectedReason) {
        assert.equal(body.error.data.details.reasonCode, tc.expectedReason, `${tc.name}: ${response.body}`);
      }
      assert.equal(db.state.decisions.length, 0, `${tc.name}: must not reach PDP/authorization_decisions`);
      assert.equal(db.state.erpAuditEvents.length, 0, `${tc.name}: must not execute ERP adapter`);
      assert.ok(db.state.runtimeAuditEvents.some((row) => row.outcome === 'DENY'), `${tc.name}: must record DENY runtime audit`);
      assert.equal(response.body.includes(rit), false, `${tc.name}: must not leak RIT token`);
    } finally {
      await app.close();
    }
  }
});

test('W4B-F7：Grant 已撤销 → 工具门 PDP DENY（落六字段非空 runtimeActor）且不触达 ERP Adapter', async () => {
  const db = createFakeErpDb({ grantRow: { status: 'REVOKED' } });
  const { app } = await buildAppWithDb(db);
  try {
    const rit = (await issueTestRit(db)).token;
    const response = await app.inject({
      method: 'POST',
      url: ERP_MCP_HTTP_PATH,
      headers: {
        authorization: `Bearer ${rit}`,
        [ERP_SESSION_ID_HEADER]: SESSION_ID,
        [ERP_TASK_ID_HEADER]: TASK_ID,
      },
      payload: queryWorkOrderCall(),
    });
    assert.equal(response.statusCode, 200, response.body);
    const body = response.json();
    assert.equal(body.result.isError, true);
    assert.equal(body.result.structuredContent.error.code, 'ERP_TOOL_DENIED');
    assert.equal(db.state.decisions.length, 1);
    assert.equal(db.state.decisions[0].decision, 'DENY');
    assert.deepEqual(db.state.decisions[0].environment.runtimeActor, {
      runtimeIdentity: `runtime:node:${NODE_ID}`,
      tenantId: TENANT,
      sessionId: SESSION_ID,
      taskId: TASK_ID,
      grantId: GRANT_ID,
      delegatedBy: DELEGATED_BY,
    });
    assert.equal(db.state.erpAuditEvents.length, 0);
  } finally {
    await app.close();
  }
});

test('W4B-F7 离线端到端桥接：node-agent 任务级 patch 注入头 → Fastify ERP MCP → 六字段决策与哈希链全闭环', async () => {
  const db = createFakeErpDb();
  const { app, auditSink } = await buildAppWithDb(db);
  const artifactDir = mkdtempSync(join(tmpdir(), 'w4b-f7-bridge-'));
  let taskPatchPath = null;
  try {
    const rit = (await issueTestRit(db)).token;
    const erpMcp = resolveErpMcpRegistration({
      ERP_MCP_ENABLED: 'true',
      ERP_MCP_URL: `http://127.0.0.1:3000${ERP_MCP_HTTP_PATH}`,
      ERP_MCP_TOKEN: rit,
      DEPLOYMENT_ENV: 'development',
    });
    assert.equal(erpMcp.state, 'registered');
    const baseDoc = runtimePatch({ patch: [{ id: 'sdk-preset-binding', name: '@mfg/sdk-preset-binding', config: {} }] }, BUNDLE_ROOT, { erpMcp });
    writeFileSync(join(artifactDir, 'cordis.patch.yml'), JSON.stringify(baseDoc));

    const written = writeMcpTaskPatch({
      artifactDir,
      taskKey: TASK_ID,
      erp: { registered: true, sessionId: SESSION_ID, taskId: TASK_ID },
    });
    assert.ok(written);
    taskPatchPath = written.path;
    assert.equal(written.erpMode, 'literal');
    const savedRaw = readFileSync(written.path, 'utf8');
    assert.equal(savedRaw.includes(rit), false, 'task patch file must never contain RIT token');

    const saved = JSON.parse(savedRaw);
    const clientRow = saved[0].insert.find((row) => row.id === ERP_CLIENT_ROW_ID);
    assert.ok(clientRow);
    const response = await app.inject({
      method: 'POST',
      url: ERP_MCP_HTTP_PATH,
      headers: {
        authorization: `Bearer ${rit}`,
        [ERP_SESSION_ID_HEADER]: clientRow.config.headers[ERP_SESSION_ID_HEADER],
        [ERP_TASK_ID_HEADER]: clientRow.config.headers[ERP_TASK_ID_HEADER],
      },
      payload: queryWorkOrderCall(),
    });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.json().result.isError, false);
    assert.equal(db.state.decisions.length, 1);
    assert.deepEqual(db.state.decisions[0].environment.runtimeActor, {
      runtimeIdentity: `runtime:node:${NODE_ID}`,
      tenantId: TENANT,
      sessionId: SESSION_ID,
      taskId: TASK_ID,
      grantId: GRANT_ID,
      delegatedBy: DELEGATED_BY,
    });
    assert.equal(db.state.erpAuditEvents.length, 1);
    assert.equal(db.state.erpAuditEvents[0].decision_id, db.state.decisions[0].environment.pdpDecisionId);
    assert.equal((await auditSink.verifyChain()).valid, true);
  } finally {
    removeTaskPatch(taskPatchPath);
    rmSync(artifactDir, { recursive: true, force: true });
    await app.close();
  }
});
