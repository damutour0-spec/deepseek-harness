// PR-A Phase 1 MVP E1 离线治理集成测试（真实 Fastify 路由 + 真实 Ed25519 RIT + 真实 PDP/PEP/审计/WAL）：
// 覆盖 QA 矩阵：SC-01、SC-01b、SC-02、SC-03、SC-04、SC-06、SC-08、SC-11、SC-12、EX-08 (E1) + A/C Obs。
//
// 真实性边界（严格按 AGENTS.md 与 Owner item 289 要求披露）：
// - 纯离线进程内 Fastify + fake DB（含事务壳与真实 ERP/QMS/Gateway/flt-tool-events 路由及 PDP/PEP）+
//   进程内 Ed25519 测试密钥 + mock ERP/QMS adapter；
// - 零真实 PostgreSQL、零真实 Oracle/MySQL、零宿主机 10.0.6.185、零真实生产网络或凭据；
// - 不代表生产验收、M4 PASS、生产准入、D1 或真实商用 LLM 验收。
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import Fastify from 'fastify';

import { digestContent } from '../src/compiler.ts';
import { GATEWAY_MCP_CHECK_PATH, registerGateway } from '../src/gateway.ts';
import { registerFltToolEvents } from '../src/flt-tool-events.ts';
import { createDbErpAuditSink, ERP_AUDIT_GENESIS_HASH, ERP_AUDIT_HASH_VERSION } from '../src/integrations/erp-audit.ts';
import { ERP_TOOL_ACTION } from '../src/integrations/erp-decisions.ts';
import { ERP_MOCK_FIXTURE_IDS } from '../src/integrations/erp-fixtures.ts';
import {
  ERP_MCP_HTTP_PATH,
  createErpMcpRuntime,
  registerErpMcpRoutes,
} from '../src/integrations/erp-mcp-http.ts';
import {
  QMS_MCP_HTTP_PATH,
  createQmsMcpRuntime,
  registerQmsMcpRoutes,
} from '../src/integrations/qms-mcp-http.ts';
import {
  QMS_PERMISSION_REF,
  QMS_TOOL_ID,
  QMS_TOOL_NAME,
  buildQmsToolV2Content,
  createMockQmsAdapter,
} from '../src/integrations/qms-tool-adapter.ts';
import {
  RUNTIME_IDENTITY_GATEWAY_AUDIENCE,
  RUNTIME_IDENTITY_RESOLVE_AUDIENCE,
  issueRuntimeIdentity,
} from '../src/runtime-identity/index.ts';
import { DAG_ERROR_CODES, DAG_PLAN_SCHEMA_VERSION } from '../../node-agent/dag-schema.mjs';
import { executeDagTask, postGatewayMcpCheck, postMcpToolCall } from '../../node-agent/dag-runner.mjs';
import { createToolEventReporter } from '../../node-agent/tool-events.mjs';

const TENANT = 'tenant-dag-e1';
const NODE_ID = 'node-dag-e1-01';
const RESOURCE_ID = 'dsh-dag-e1-01';
const SESSION_ID = 'ses.dag.e1.001';
const TASK_ID = 'run.dag.e1.001';
const GRANT_ID = 'agr.dag.e1.001';
const DELEGATED_BY = 'u.dag.e1.owner';
const ORG_POSITION = 'pos.dag.e1.ops';
const MANIFEST_ID = 'sman.dag.e1.001';
const LEASE_ID = 'lease.dag.e1.001';
const MANIFEST_DIGEST = digestContent({ fixture: 'dag-e1-manifest', SESSION_ID });

const QMS_TOOL_CONTENT = buildQmsToolV2Content();
const QMS_TOOL_DIGEST = digestContent(QMS_TOOL_CONTENT);
const QMS_TOOL_VERSION = '1.0.1';
const QMS_TOOL_VERSION_ID = `${QMS_TOOL_ID}@${QMS_TOOL_VERSION}`;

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
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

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
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const futureIso = (s = 3600) => new Date(Date.now() + s * 1000).toISOString();
const pastIso = (s = 600) => new Date(Date.now() - s * 1000).toISOString();

function createUnifiedFakeDb(overrides = {}) {
  const qmsEntry = {
    type: 'TOOL',
    ref: QMS_TOOL_ID,
    version: QMS_TOOL_VERSION,
    digest: QMS_TOOL_DIGEST,
    delivery: 'GATEWAY',
    mandatory: true,
    metadata: { runtimeToolName: QMS_TOOL_NAME, namespace: 'qms', executionMode: 'gateway', riskClass: 'READ' },
  };
  const manifest = {
    schemaVersion: 'eaagp.session-manifest/v1',
    sessionManifestId: MANIFEST_ID,
    sessionId: SESSION_ID,
    tenantId: TENANT,
    principal: { userId: DELEGATED_BY, orgPositionIds: [ORG_POSITION], subjectType: 'ORG_POSITION' },
    resource: { resourceId: RESOURCE_ID },
    entries: [qmsEntry],
    authorization: {
      grantId: GRANT_ID,
      allowedCapabilities: {
        skills: [],
        tools: ['erp.query_work_order', 'erp.query_inventory_availability', QMS_TOOL_VERSION_ID],
        contexts: [],
        dataScopes: ['ERP-READ', 'qms.quality.read'],
      },
    },
    revocationEpoch: 1,
    ...(overrides.manifest ?? {}),
  };

  const state = {
    failRuntimeAudit: Boolean(overrides.failRuntimeAudit),
    nodes: new Map([
      [NODE_ID, { id: NODE_ID, tenant_id: TENANT, status: 'active', enrollment_status: 'enrolled', revocation_epoch: 1 }],
    ]),
    runtimeInstances: new Map([
      [RESOURCE_ID, { id: RESOURCE_ID, node_id: NODE_ID, tenant_id: TENANT, status: 'ready' }],
    ]),
    revokedJtis: new Set(overrides.revokedJtis ?? []),
    sessions: new Map([
      [SESSION_ID, {
        session_id: SESSION_ID,
        tenant_id: TENANT,
        status: 'READY',
        principal_user_id: DELEGATED_BY,
        org_position_id: ORG_POSITION,
        listing_id: 'lst.dag.e1',
        grant_id: GRANT_ID,
        release_id: 'rel.dag.e1',
        release_manifest_id: 'rman.dag.e1',
        release_manifest_digest: digestContent({ rel: 1 }),
        resolved_version: {},
        runtime_requirements: {},
        resource_id: RESOURCE_ID,
        resource_tenant_id: TENANT,
        attestation_digest: digestContent({ att: 1 }),
        purpose: 'dag e1 test',
        session_manifest_id: MANIFEST_ID,
        manifest_digest: MANIFEST_DIGEST,
        lease_id: LEASE_ID,
        revocation_epoch: 1,
        evidence_summary: {},
        expires_at: futureIso(3600),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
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
        nonce: 'nonce.dag.e1',
        status: 'ACTIVE',
        revocation_epoch: 1,
        expires_at: futureIso(3600),
        lease: { leaseId: LEASE_ID, sessionManifestDigest: MANIFEST_DIGEST, status: 'ACTIVE', sequence: 1 },
      }],
    ]),
    tasks: new Map([
      [TASK_ID, { id: TASK_ID, session_id: SESSION_ID, runtime_instance_id: RESOURCE_ID, tenant_id: TENANT }],
    ]),
    grants: new Map([
      [GRANT_ID, {
        grant_id: GRANT_ID,
        tenant_id: TENANT,
        status: 'ACTIVE',
        subject_type: 'ORG_POSITION',
        subject_json: { orgPositionIds: [ORG_POSITION] },
        subject_digest: digestContent({ sub: ORG_POSITION }),
        release_id: 'rel.dag.e1',
        release_content_digest: digestContent({ rel: 1 }),
        allowed_capabilities: { skills: [], tools: [QMS_TOOL_VERSION_ID], contexts: [], dataScopes: ['ERP-READ', 'qms.quality.read'] },
        capability_digest: digestContent({ cap: 1 }),
        effective_at: pastIso(600),
        expires_at: futureIso(3600),
        revoked_at: null,
        revoked_by: null,
        revoke_reason: null,
        revocation_epoch: 1,
        revision: 1,
      }],
    ]),
    assetVersions: new Map([
      [QMS_TOOL_VERSION_ID, {
        id: QMS_TOOL_VERSION_ID,
        asset_id: QMS_TOOL_ID,
        version: QMS_TOOL_VERSION,
        lifecycle_state: 'PUBLISHED',
        content_digest: QMS_TOOL_DIGEST,
        compiled_digest: QMS_TOOL_DIGEST,
        schema: QMS_TOOL_CONTENT,
        type_schema_version: 'eaagp.tool/v2',
        ad_type_code: 'tool',
        ad_canonical_kind: null,
        ad_kind: null,
        ad_tenant_id: TENANT,
        ad_id: QMS_TOOL_ID,
        tenant_id: TENANT,
      }],
    ]),
    policyRows: overrides.policyRows ?? [
      { id: 1, subject: `runtime:node:${NODE_ID}`, resource: 'erp-tool:*', action: ERP_TOOL_ACTION, data_scope: null, effect: 'allow' },
      { id: 2, subject: `runtime:node:${NODE_ID}`, resource: 'qms-tool:*', action: QMS_PERMISSION_REF, data_scope: null, effect: 'allow' },
    ],
    authzLogs: [],
    decisions: [],
    erpAuditEvents: [],
    runtimeAuditEvents: [],
    toolInvocations: [],
    toolEvents: [],
  };

  async function query(text, values = []) {
    const sql = String(text).replace(/\s+/g, ' ').trim();
    if (/^(BEGIN|COMMIT|ROLLBACK|SELECT pg_advisory_xact_lock)/i.test(sql)) {
      return { rows: [], rowCount: 0 };
    }
    if (/^SELECT .* FROM node WHERE id=\$1/i.test(sql)) {
      const node = state.nodes.get(values[0]);
      return { rows: node ? [node] : [], rowCount: node ? 1 : 0 };
    }
    if (/FROM runtime_instance/i.test(sql) && /WHERE id=\$1/i.test(sql)) {
      const ri = state.runtimeInstances.get(values[0]);
      return { rows: ri ? [ri] : [], rowCount: ri ? 1 : 0 };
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
    if (/FROM task_run/i.test(sql) && /WHERE id=\$1/i.test(sql)) {
      const row = state.tasks.get(values[0]);
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    }
    if (/FROM market_grant WHERE grant_id=\$1/i.test(sql)) {
      const row = state.grants.get(values[0]);
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    }
    if (/FROM asset_version/i.test(sql)) {
      const row = state.assetVersions.get(values[0]) ?? [...state.assetVersions.values()].find((r) => r.asset_id === values[0]);
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    }
    if (/FROM policy\s+ORDER BY id/i.test(sql)) {
      return { rows: state.policyRows.map((row) => ({ ...row })), rowCount: state.policyRows.length };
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
    if (/^INSERT INTO authz_log/i.test(sql)) {
      state.authzLogs.push({
        user_id: values[0], resource: values[1], action: values[2], data_scope: values[3], allowed: values[4],
      });
      return { rows: [], rowCount: 1 };
    }
    if (/^INSERT INTO authorization_decisions/i.test(sql)) {
      const id = values[0];
      if (state.decisions.some((d) => d.id === id)) return { rows: [], rowCount: 0 };
      const envObj = typeof values[4] === 'string' ? JSON.parse(values[4]) : values[4];
      const rec = {
        id,
        subject: values[1],
        resource: values[2],
        action: values[3],
        environment: envObj,
        policy_version: values[5],
        effect: values[6],
        reason_code: values[7],
        tenant_id: values[8],
      };
      state.decisions.push(rec);
      return { rows: [rec], rowCount: 1 };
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
        actor_id: values[6],
        event_type: values[7],
        decision_id: values[14],
        prev_chain_hash: values[18] ?? ERP_AUDIT_GENESIS_HASH,
        chain_hash: values[19],
        runtime_identity: values[21] ?? null,
        session_id: values[22] ?? null,
        task_id: values[23] ?? null,
        grant_id: values[24] ?? null,
        delegated_by: values[25] ?? null,
        hash_version: values[26] ?? ERP_AUDIT_HASH_VERSION,
      };
      state.erpAuditEvents.push(row);
      return { rows: [{ event_id: row.event_id, sequence: row.sequence }], rowCount: 1 };
    }
    if (/^INSERT INTO runtime_audit_event/i.test(sql)) {
      if (state.failRuntimeAudit) throw new Error('simulated runtime_audit_event write failure');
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
        details: typeof values[18] === 'string' ? JSON.parse(values[18]) : values[18],
      };
      state.runtimeAuditEvents.push(row);
      return { rows: [row], rowCount: 1 };
    }
    if (/^INSERT INTO tool_invocations/i.test(sql)) {
      const row = {
        id: values[0],
        tenant_id: values[1],
        task_run_id: values[2],
        session_id: values[3],
        runtime_tool_name: values[7],
        authz_decision_id: values[11],
        result_status: values[13],
      };
      state.toolInvocations.push(row);
      return { rows: [{ id: row.id }], rowCount: 1 };
    }
    if (/SELECT max\(sequence\) AS last FROM flt_resource_tool_event/i.test(sql)) {
      const matching = state.toolEvents.filter(
        (e) => e.runtime_instance_id === values[0] && (e.task_run_id ?? null) === (values[1] ?? null) && e.sequence < Number(values[2]),
      );
      const last = matching.length ? Math.max(...matching.map((e) => e.sequence)) : null;
      return { rows: [{ last }], rowCount: 1 };
    }
    if (/^INSERT INTO flt_resource_tool_event/i.test(sql)) {
      const eventId = values[0];
      if (state.toolEvents.some((e) => e.event_id === eventId)) {
        return { rows: [], rowCount: 0 };
      }
      const row = {
        event_id: values[0],
        schema_version: values[1],
        tenant_id: values[2],
        node_id: values[3],
        runtime_instance_id: values[4],
        task_run_id: values[5],
        session_id: values[6],
        tool_call_id: values[7],
        tool_id: values[8],
        runtime_tool_name: values[9],
        execution_mode: values[10],
        phase: values[11],
        result_code: values[12],
        sequence: Number(values[13]),
        prev_event_hash: values[14],
        args_hash: values[15],
        result_hash: values[16],
        reported_via: values[17],
        occurred_at: values[18],
        raw: values[19],
      };
      state.toolEvents.push(row);
      return { rows: [{ event_id: eventId }], rowCount: 1 };
    }
    if (/SELECT \* FROM flt_resource_tool_event WHERE task_run_id=\$1 AND runtime_instance_id=\$2/i.test(sql)) {
      const rows = state.toolEvents.filter((e) => e.task_run_id === values[0] && e.runtime_instance_id === values[1]);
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

/** 将 Fastify app.inject 适配为 dag-runner 的 transportRequest 签名（100% 纯离线进程内，无真实端口）。 */
function injectRequestFor(app) {
  return async (url, opts = {}) => {
    if (opts.signal?.aborted) {
      const err = new Error(String(opts.signal.reason ?? 'ABORT_ERR'));
      err.name = 'AbortError';
      err.code = String(opts.signal.reason ?? 'ABORT_ERR');
      throw err;
    }
    const parsed = new URL(url);
    const res = await app.inject({
      method: opts.method ?? 'GET',
      url: parsed.pathname + parsed.search,
      headers: opts.headers ?? {},
      payload: opts.body,
    });
    const text = res.body;
    return {
      ok: res.statusCode >= 200 && res.statusCode < 300,
      status: res.statusCode,
      headers: res.headers,
      text: async () => text,
      json: async () => JSON.parse(text || 'null'),
    };
  };
}

async function buildE1App(db, options = {}) {
  const app = Fastify();
  const syncCalls = [];
  const gatewayPolicy = {
    egress: { default: 'deny', allow: [], deny: [], allowPrivateNetwork: false },
    mcp: {
      default: 'deny',
      allow: [
        'erp:erp.query_work_order',
        'erp:erp.query_work_order_materials',
        'erp:erp.query_inventory_availability',
        'erp:eaagp.check_kitting',
        'qms:qms.search_quality_records',
      ],
      deny: [],
    },
  };
  registerGateway(app, db, { policy: gatewayPolicy });
  registerErpMcpRoutes(app, db, {
    env: { ...process.env, ERP_ADAPTER_MODE: 'mock', NODE_ENV: 'test' },
    nodeEnv: 'test',
    createRuntime: () => createErpMcpRuntime({
      db,
      env: { ...process.env, ERP_ADAPTER_MODE: 'mock', NODE_ENV: 'test' },
      nodeEnv: 'test',
      auditSink: createDbErpAuditSink(db),
    }),
  });
  registerQmsMcpRoutes(app, db, {
    createRuntime: () => createQmsMcpRuntime({
      db,
      env: { ...process.env, QMS_DB_MODE: 'mock' },
      adapter: createMockQmsAdapter(),
    }),
  });
  registerFltToolEvents(app, db, {
    syncToolStateForTaskRun: async (...args) => {
      syncCalls.push(args);
      return { applied: true, from: 'NOT_INVOKED', to: 'INVOKED', dispatchKey: 'dk_test' };
    },
  });
  await app.ready();
  return { app, syncCalls, request: injectRequestFor(app) };
}

async function issueTestRit(db, {
  audience = RUNTIME_IDENTITY_GATEWAY_AUDIENCE,
  requestedScope = ['erp.tool.invoke', 'qms.tool.invoke'],
} = {}) {
  const issued = await issueRuntimeIdentity(db, {
    kind: 'node',
    nodeId: NODE_ID,
    resourceId: RESOURCE_ID,
    requestedScope,
    audience,
    ttlSeconds: 300,
    env: process.env,
  });
  return issued.token;
}

function assertSixFieldRuntimeActor(actor) {
  assert.ok(actor, 'runtimeActor must exist');
  assert.equal(actor.runtimeIdentity, `runtime:node:${NODE_ID}`);
  assert.equal(actor.tenantId, TENANT);
  assert.equal(actor.sessionId, SESSION_ID);
  assert.equal(actor.taskId, TASK_ID);
  assert.equal(actor.grantId, GRANT_ID);
  assert.equal(actor.delegatedBy, DELEGATED_BY);
}

test('SC-01 & SC-12: ERP 2 步只读 DAG 产生 2 条独立 authorization_decisions + 非空六字段 + Gateway vs MCP 审计分层', async () => {
  const db = createUnifiedFakeDb();
  const { app, request } = await buildE1App(db);
  try {
    const rit = await issueTestRit(db);
    const plan = {
      schemaVersion: DAG_PLAN_SCHEMA_VERSION,
      dagId: 'mfg.e1.erp-two-step',
      dagVersion: '1.0.0',
      executionMode: 'DAG_DETERMINISTIC',
      fallbackPolicy: 'FAIL_CLOSED',
      budgets: { timeoutMs: 15000, maxStepConcurrency: 1, maxRemoteCalls: 4 },
      steps: [
        {
          stepId: 'wo_step_1', nodeType: 'MCP_TOOL_CALL', dependsOn: [], timeoutMs: 5000,
          mcpTool: { server: 'erp', tool: 'erp.query_work_order', accessMode: 'READ_ONLY', arguments: { workOrderNo: { $ref: 'input.workOrderNo' } } },
        },
        {
          stepId: 'wo_step_2', nodeType: 'MCP_TOOL_CALL', dependsOn: ['wo_step_1'], timeoutMs: 5000,
          mcpTool: { server: 'erp', tool: 'erp.query_work_order', accessMode: 'READ_ONLY', arguments: { workOrderNo: { $ref: 'input.workOrderNo' } } },
        },
      ],
      outputBinding: { sourceStepId: 'wo_step_2' },
    };

    const res = await executeDagTask({
      task: { id: TASK_ID, input: { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED } },
      plan,
      sessionContext: { sessionId: SESSION_ID, leaseId: LEASE_ID, leaseGeneration: 1 },
      deps: {
        gatewayBaseUrl: 'http://dag-e1.local',
        erpEndpoint: `http://dag-e1.local${ERP_MCP_HTTP_PATH}`,
        qmsEndpoint: `http://dag-e1.local${QMS_MCP_HTTP_PATH}`,
        getGatewayRit: async () => ({ ok: true, token: rit, remainingSeconds: 300 }),
        request,
      },
    });

    assert.equal(res.ok, true, `unexpected failure: ${res.errorCode} ${res.errorMessage}`);
    assert.equal(res.dagSummary.dshSpawned, false);
    assert.equal(res.dagSummary.usage.totalTokens, 0);

    // SC-01：2 条不同 authorization_decisions.id（禁缓存 ALLOW）且完整非空六字段
    assert.equal(db.state.decisions.length, 2);
    assert.notEqual(db.state.decisions[0].id, db.state.decisions[1].id);
    assertSixFieldRuntimeActor(db.state.decisions[0].environment.runtimeActor);
    assertSixFieldRuntimeActor(db.state.decisions[1].environment.runtimeActor);
    assert.equal(db.state.erpAuditEvents.length, 2);
    assert.equal(db.state.erpAuditEvents[0].delegated_by, DELEGATED_BY);
    assert.equal(db.state.erpAuditEvents[1].delegated_by, DELEGATED_BY);

    // SC-12：Gateway vs MCP 审计分层核对（/gateway/mcp/check 为 claimedSessionId / sessionVerified=false）
    assert.equal(db.state.authzLogs.length, 2);
    const gwScope = JSON.parse(JSON.parse(db.state.authzLogs[0].data_scope).dataScope);
    assert.equal(gwScope.claimedSessionId, SESSION_ID);
    assert.equal(gwScope.sessionVerified, false);
    const gwAudits = db.state.runtimeAuditEvents.filter((e) => e.action === 'gateway.mcp');
    assert.equal(gwAudits.length, 2);
    assert.equal(gwAudits[0].details.claimedSessionId, SESSION_ID);
  } finally {
    await app.close();
  }
});

test('SC-01b: QMS 2 步只读 DAG 产生 2 条独立 authorization_decisions + 非空六字段 + runtime_audit_event + tool_invocations', async () => {
  const db = createUnifiedFakeDb();
  const { app, request } = await buildE1App(db);
  try {
    const rit = await issueTestRit(db);
    const plan = {
      schemaVersion: DAG_PLAN_SCHEMA_VERSION,
      dagId: 'mfg.e1.qms-two-step',
      dagVersion: '1.0.0',
      executionMode: 'DAG_DETERMINISTIC',
      fallbackPolicy: 'FAIL_CLOSED',
      budgets: { timeoutMs: 15000, maxStepConcurrency: 1, maxRemoteCalls: 4 },
      steps: [
        {
          stepId: 'qms_1', nodeType: 'MCP_TOOL_CALL', dependsOn: [], timeoutMs: 5000,
          mcpTool: { server: 'qms', tool: 'qms.search_quality_records', accessMode: 'READ_ONLY', arguments: { productNo: { $ref: 'input.productNo' } } },
        },
        {
          stepId: 'qms_2', nodeType: 'MCP_TOOL_CALL', dependsOn: ['qms_1'], timeoutMs: 5000,
          mcpTool: { server: 'qms', tool: 'qms.search_quality_records', accessMode: 'READ_ONLY', arguments: { productNo: { $ref: 'input.productNo' } } },
        },
      ],
      outputBinding: { sourceStepId: 'qms_2' },
    };

    const res = await executeDagTask({
      task: { id: TASK_ID, input: { productNo: 'P-1001' } },
      plan,
      sessionContext: { sessionId: SESSION_ID, leaseId: LEASE_ID, leaseGeneration: 1 },
      deps: {
        gatewayBaseUrl: 'http://dag-e1.local',
        qmsEndpoint: `http://dag-e1.local${QMS_MCP_HTTP_PATH}`,
        getGatewayRit: async () => ({ ok: true, token: rit, remainingSeconds: 300 }),
        request,
      },
    });

    assert.equal(res.ok, true, `unexpected failure: ${res.errorCode} ${res.errorMessage}`);
    assert.equal(db.state.decisions.length, 2);
    assert.notEqual(db.state.decisions[0].id, db.state.decisions[1].id);
    assertSixFieldRuntimeActor(db.state.decisions[0].environment.runtimeActor);
    assertSixFieldRuntimeActor(db.state.decisions[1].environment.runtimeActor);
    assert.equal(db.state.toolInvocations.length, 2);
    const qmsAudits = db.state.runtimeAuditEvents.filter((e) => e.action === QMS_PERMISSION_REF && e.outcome === 'PERMIT');
    assert.equal(qmsAudits.length, 2);
    assert.equal(qmsAudits[0].delegated_by, DELEGATED_BY);
    assert.equal(qmsAudits[1].delegated_by, DELEGATED_BY);
  } finally {
    await app.close();
  }
});

test('SC-02: 跨步动态撤权（禁缓存 ALLOW）：步 1 PERMIT 后撤销 Grant → 步 2 实时 DENY 且 fail-fast 中止步 3', async () => {
  const db = createUnifiedFakeDb();
  const { app, request } = await buildE1App(db);
  try {
    const rit = await issueTestRit(db);
    let stepCalls = 0;
    const wrappedRequest = async (url, opts) => {
      if (url.endsWith(ERP_MCP_HTTP_PATH)) {
        stepCalls += 1;
        if (stepCalls === 2) {
          // 步 1 完成后、步 2 前撤销权威 Grant
          db.state.grants.get(GRANT_ID).status = 'REVOKED';
          db.state.grants.get(GRANT_ID).revoked_at = new Date().toISOString();
        }
      }
      return request(url, opts);
    };

    const plan = {
      schemaVersion: DAG_PLAN_SCHEMA_VERSION,
      dagId: 'mfg.e1.revoke-midway',
      dagVersion: '1.0.0',
      executionMode: 'DAG_DETERMINISTIC',
      fallbackPolicy: 'FAIL_CLOSED',
      budgets: { timeoutMs: 15000, maxStepConcurrency: 1, maxRemoteCalls: 6 },
      steps: [
        {
          stepId: 's1', nodeType: 'MCP_TOOL_CALL', dependsOn: [], timeoutMs: 5000,
          mcpTool: { server: 'erp', tool: 'erp.query_work_order', accessMode: 'READ_ONLY', arguments: { workOrderNo: { $ref: 'input.workOrderNo' } } },
        },
        {
          stepId: 's2', nodeType: 'MCP_TOOL_CALL', dependsOn: ['s1'], timeoutMs: 5000,
          mcpTool: { server: 'erp', tool: 'erp.query_work_order', accessMode: 'READ_ONLY', arguments: { workOrderNo: { $ref: 'input.workOrderNo' } } },
        },
        {
          stepId: 's3', nodeType: 'MCP_TOOL_CALL', dependsOn: ['s2'], timeoutMs: 5000,
          mcpTool: { server: 'erp', tool: 'erp.query_work_order', accessMode: 'READ_ONLY', arguments: { workOrderNo: { $ref: 'input.workOrderNo' } } },
        },
      ],
      outputBinding: { sourceStepId: 's3' },
    };

    const res = await executeDagTask({
      task: { id: TASK_ID, input: { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED } },
      plan,
      sessionContext: { sessionId: SESSION_ID, leaseId: LEASE_ID, leaseGeneration: 1 },
      deps: {
        gatewayBaseUrl: 'http://dag-e1.local',
        erpEndpoint: `http://dag-e1.local${ERP_MCP_HTTP_PATH}`,
        getGatewayRit: async () => ({ ok: true, token: rit, remainingSeconds: 300 }),
        request: wrappedRequest,
      },
    });

    assert.equal(res.ok, false);
    assert.equal(res.errorCode, DAG_ERROR_CODES.DAG_REVOCATION_ABORTED);
    assert.equal(db.state.decisions.length, 2);
    assert.equal(db.state.decisions[0].effect, 'PERMIT');
    assert.equal(db.state.decisions[1].effect, 'DENY');
    assert.notEqual(db.state.decisions[0].id, db.state.decisions[1].id);
    assert.equal(stepCalls, 2, 'step 3 must NOT be invoked after step 2 revocation STOP');
    assert.equal(res.dagSummary.steps.find((s) => s.stepId === 's3').status, 'SKIPPED');
  } finally {
    await app.close();
  }
});

test('SC-03 / SC-04 / SC-06 / SC-08 / SC-11: Epoch 推进、Lease 正交、错误受众、缺会话上下文与审计不可用 503 全部 fail-closed', async () => {
  const db = createUnifiedFakeDb();
  const { app, request } = await buildE1App(db);
  try {
    const singlePlan = {
      schemaVersion: DAG_PLAN_SCHEMA_VERSION,
      dagId: 'mfg.e1.sec-single',
      dagVersion: '1.0.0',
      executionMode: 'DAG_DETERMINISTIC',
      fallbackPolicy: 'FAIL_CLOSED',
      budgets: { timeoutMs: 10000, maxStepConcurrency: 1, maxRemoteCalls: 2 },
      steps: [
        {
          stepId: 's1', nodeType: 'MCP_TOOL_CALL', dependsOn: [], timeoutMs: 5000,
          mcpTool: { server: 'erp', tool: 'erp.query_work_order', accessMode: 'READ_ONLY', arguments: { workOrderNo: { $ref: 'input.workOrderNo' } } },
        },
      ],
      outputBinding: { sourceStepId: 's1' },
    };

    // SC-06：错误受众 aud=eaagp-runtime-resolve → 401 RUNTIME_IDENTITY_AUDIENCE_MISMATCH
    const wrongAudRit = await issueTestRit(db, { audience: RUNTIME_IDENTITY_RESOLVE_AUDIENCE, requestedScope: ['knowledge.retrieve'] });
    const resAud = await executeDagTask({
      task: { id: TASK_ID, input: { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED } },
      plan: singlePlan,
      sessionContext: { sessionId: SESSION_ID },
      deps: {
        gatewayBaseUrl: 'http://dag-e1.local',
        erpEndpoint: `http://dag-e1.local${ERP_MCP_HTTP_PATH}`,
        getGatewayRit: async () => ({ ok: true, token: wrongAudRit, remainingSeconds: 300 }),
        request,
      },
    });
    assert.equal(resAud.ok, false);
    assert.equal(resAud.errorCode, DAG_ERROR_CODES.DAG_REVOCATION_ABORTED);
    assert.equal(db.state.erpAuditEvents.length, 0);

    // SC-08：缺 sessionId → DAG_SESSION_CONTEXT_REQUIRED（0 远程调用）
    const goodRit = await issueTestRit(db);
    const resNoSession = await executeDagTask({
      task: { id: TASK_ID, input: { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED } },
      plan: singlePlan,
      sessionContext: { sessionId: null },
      deps: {
        gatewayBaseUrl: 'http://dag-e1.local',
        erpEndpoint: `http://dag-e1.local${ERP_MCP_HTTP_PATH}`,
        getGatewayRit: async () => ({ ok: true, token: goodRit, remainingSeconds: 300 }),
        request,
      },
    });
    assert.equal(resNoSession.ok, false);
    assert.equal(resNoSession.errorCode, DAG_ERROR_CODES.DAG_SESSION_CONTEXT_REQUIRED);

    // SC-04：Lease 已终止安全点中止（正交门禁）
    const resLeaseStopped = await executeDagTask({
      task: { id: TASK_ID, input: { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED } },
      plan: singlePlan,
      sessionContext: { sessionId: SESSION_ID, leaseId: LEASE_ID },
      deps: {
        gatewayBaseUrl: 'http://dag-e1.local',
        erpEndpoint: `http://dag-e1.local${ERP_MCP_HTTP_PATH}`,
        getGatewayRit: async () => ({ ok: true, token: goodRit, remainingSeconds: 300 }),
        isLeaseStopped: (id) => id === LEASE_ID,
        request,
      },
    });
    assert.equal(resLeaseStopped.ok, false);
    assert.equal(resLeaseStopped.errorCode, DAG_ERROR_CODES.DAG_REVOCATION_ABORTED);

    // SC-03：节点 revocation_epoch 推进 → 401 RUNTIME_IDENTITY_EPOCH_STALE → fail-fast
    db.state.nodes.get(NODE_ID).revocation_epoch = 2;
    const resEpoch = await executeDagTask({
      task: { id: TASK_ID, input: { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED } },
      plan: singlePlan,
      sessionContext: { sessionId: SESSION_ID },
      deps: {
        gatewayBaseUrl: 'http://dag-e1.local',
        erpEndpoint: `http://dag-e1.local${ERP_MCP_HTTP_PATH}`,
        getGatewayRit: async () => ({ ok: true, token: goodRit, remainingSeconds: 300 }),
        request,
      },
    });
    assert.equal(resEpoch.ok, false);
    assert.equal(resEpoch.errorCode, DAG_ERROR_CODES.DAG_REVOCATION_ABORTED);
    assert.equal(db.state.erpAuditEvents.length, 0);
    db.state.nodes.get(NODE_ID).revocation_epoch = 1;

    // SC-11：审计落库 503 RUNTIME_AUDIT_UNAVAILABLE → 立即 fail-closed，0 工具执行
    db.state.failRuntimeAudit = true;
    const resAudit503 = await executeDagTask({
      task: { id: TASK_ID, input: { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED } },
      plan: singlePlan,
      sessionContext: { sessionId: SESSION_ID },
      deps: {
        gatewayBaseUrl: 'http://dag-e1.local',
        erpEndpoint: `http://dag-e1.local${ERP_MCP_HTTP_PATH}`,
        getGatewayRit: async () => ({ ok: true, token: goodRit, remainingSeconds: 300 }),
        request,
      },
    });
    assert.equal(resAudit503.ok, false);
    assert.equal(resAudit503.errorCode, DAG_ERROR_CODES.DAG_GATEWAY_DENIED);
    assert.equal(db.state.erpAuditEvents.length, 0);
  } finally {
    await app.close();
  }
});

test('EX-08 (E1) + A/C Obs: /api/v1/market/dsh/tool-events 接受 DAG_DETERMINISTIC 纯哈希事件、重放幂等且不触发意外 tool_state 同步', async () => {
  const db = createUnifiedFakeDb();
  const prevAuthDisabled = process.env.AUTH_DISABLED;
  process.env.AUTH_DISABLED = 'true';
  const { app, syncCalls, request } = await buildE1App(db);
  const walDir = mkdtempSync(join(tmpdir(), 'dag-e1-wal-'));
  try {
    const sendToGov = async (event) => {
      const res = await request('http://dag-e1.local/api/v1/market/dsh/tool-events', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(event),
      });
      assert.equal(res.ok, true, `tool-events rejected with HTTP ${res.status}`);
      return res.json();
    };
    const reporter = createToolEventReporter({
      directory: walDir,
      send: sendToGov,
      instanceId: RESOURCE_ID,
      nodeId: NODE_ID,
    });

    const argsHash = digestContent({ workOrderNo: 'WO-SECRET-E1' });
    const resultHash = digestContent({ status: 'RELEASED' });
    const e1 = reporter.recordDirectToolEvent({
      taskRunId: TASK_ID,
      sessionId: SESSION_ID,
      toolCallId: 'wo_step_1.a1',
      toolId: 'erp.query_work_order',
      runtimeToolName: 'mcp__erp__erp_query_work_order',
      phase: 'STARTED',
      argsHash,
    });
    const e2 = reporter.recordDirectToolEvent({
      taskRunId: TASK_ID,
      sessionId: SESSION_ID,
      toolCallId: 'wo_step_1.a1',
      toolId: 'erp.query_work_order',
      runtimeToolName: 'mcp__erp__erp_query_work_order',
      phase: 'FINISHED',
      resultCode: 'SUCCESS',
      resultHash,
    });
    await e1.flushed;
    await e2.flushed;

    assert.equal(db.state.toolEvents.length, 2);
    assert.equal(db.state.toolEvents[0].execution_mode, 'DAG_DETERMINISTIC');
    assert.equal(db.state.toolEvents[0].args_hash, argsHash);
    assert.equal(db.state.toolEvents[1].result_hash, resultHash);
    assert.equal(JSON.stringify(db.state.toolEvents).includes('WO-SECRET-E1'), false);

    // 幂等重放同一 eventId → duplicate: true
    const replay = await sendToGov(e1.event);
    assert.equal(replay.accepted, true);
    assert.equal(replay.duplicate, true);
    assert.equal(db.state.toolEvents.length, 2);

    // A/C Obs：DAG_DETERMINISTIC 直跑不触发 AUTO syncToolStateForTaskRun
    assert.equal(syncCalls.length, 0, 'DAG_DETERMINISTIC must NOT trigger syncToolStateForTaskRun');

    // 对照验证：既有 DSH capture() 事件（非 DAG_DETERMINISTIC）仍正常触发 syncToolStateForTaskRun
    const dshCap = reporter.capture(
      { event: { type: 'tool/call', data: { callId: 'dsh-c1', name: 'read', arguments: { path: 'a.txt' } } } },
      TASK_ID,
    );
    await dshCap.flushed;
    assert.equal(syncCalls.length, 1, 'existing DSH tool events must preserve syncToolStateForTaskRun behavior');
  } finally {
    process.env.AUTH_DISABLED = prevAuthDisabled;
    rmSync(walDir, { recursive: true, force: true });
    await app.close();
  }
});

// 静态导入检查，防止未使用告警
void postGatewayMcpCheck;
void postMcpToolCall;
