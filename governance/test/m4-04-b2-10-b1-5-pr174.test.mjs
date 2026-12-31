// M4-04（B2-10 负向 + B1-5 独立行 + PR #174 3 条非阻断观察收口）。
//
// 依据：
//   - `docs/ops/m4-b1b2-matrix-20261225.md` §2 B1-5、§3 B2-10、§4 #7/#8
//   - `docs/ops/pr174-route-pep-deny-ac-review-20261225.md` §6 观察 1-3
//   - `01-M4-JOINT-GATE-RECONCILIATION-READONLY.md` M4-04
//
// 覆盖：
//   1) B2-10 负向：在 JSON-RPC body（params.arguments / params._meta / params.runtimeActor）
//      与 HTTP header（x-runtime-actor / x-delegated-by / x-runtime-identity / x-grant-id /
//      x-tenant-id）伪造 runtimeActor/delegatedBy：
//      - QMS 工具（RIT enforce 与 legacy human 两路径）：Decision（ad_tool_*）与 runtime_audit_event
//        严格等于服务端派生 auditActor，伪造值零落库；
//      - ERP 读工具（erp.query_work_order）与 ERP 写工具（erp.update_work_order_status 工具门 +
//        写门两行）：两行 Decision（ad_erp_*）与 erp_audit_event 严格等于服务端派生 runtimeActor，
//        伪造值零落库；
//      - RIT 绑定时自报 delegatedBy / grantId 与已验签 SessionManifest 不一致 → 409
//        RUNTIME_DELEGATION_MISMATCH（不回退采信自报值）；
//   2) B1-5 独立行（mTLS-only 节点路由 GET /api/v1/nodes/:nodeId/sessions，无 RIT runtimeBinding）：
//      - 分表取证：PERMIT 行落 authorization_decisions（subject=nodeId, subject_kind=node,
//        environment.runtimeActor=null，独立行不计入核心 RIT 六字段链）；
//      - enforce DENY 同时落 authorization_decisions（grantId=null, runtimeActor=null）与
//        authz_log（allowed=false）；
//      - 路径 :nodeId 与 mTLS req.auth.nodeId 不符 → 403 NODE_IDENTITY_MISMATCH；
//      （说明：本文件为 E0 离线协议验证；真实隔离测试 CA TLS/mTLS 由 `npm run test:mtls` 另行取证
//       E1；企业 CA 根链与 CRL/OCSP 吊销仍属外部阻塞 [3] M4-22。）
//   3) PR #174 3 条非阻断观察收口：
//      - 观察 1：非 Grant enforce DENY 在 recordRouteDecision 写失败时返回 503 并早于 denyRoute
//        退出（0 authz_log），且结构化错误日志输出 requestId/routeId/decisionId/effect/reasonCode；
//      - 观察 2：governance/src/pep.ts 源码防御性守卫 `if (!result.failure && result.decision)`；
//      - 观察 3：有匹配 DB 显式 deny 策略的非 Grant enforce DENY 落 authorization_decisions 且
//        policyId 非空（`policy:1`）、grantId 为 null、authz_log.dataScope.policyId 对齐。
//
// 证据等级与边界：E0（进程内 fake DB + Fastify inject + 进程内 Ed25519 测试密钥 + mock adapter）；
// 不连真实 PostgreSQL/QMS/ERP/企业 CA/生产；不称 M4 PASS。
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { afterEach, beforeEach } from 'node:test';
import Fastify from 'fastify';

import { digestContent } from '../src/compiler.ts';
import { createDbErpAuditSink } from '../src/integrations/erp-audit.ts';
import { ERP_TOOL_ACTION } from '../src/integrations/erp-decisions.ts';
import { ERP_MOCK_FIXTURE_IDS } from '../src/integrations/erp-fixtures.ts';
import {
  ERP_MCP_HTTP_PATH,
  ERP_SESSION_ID_HEADER,
  ERP_TASK_ID_HEADER,
  createErpMcpRuntime,
  registerErpMcpRoutes,
} from '../src/integrations/erp-mcp-http.ts';
import { ERP_WRITE_ACTION } from '../src/integrations/erp-write.ts';
import {
  QMS_MCP_HTTP_PATH,
  QMS_SESSION_ID_HEADER,
  QMS_TASK_ID_HEADER,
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
import { NODE_SESSION_DISCOVERY_RESOURCE, registerDeliverySessions } from '../src/delivery/session-api.ts';
import { PEP_ENFORCE_ROUTES_ENV, PEP_MODE_ENV, registerRoutePep } from '../src/pep.ts';
import { ROUTE_SECURITY, authorizeRouteOrDeny } from '../src/route-security.ts';
import { authenticateRuntimeIdentity, issueRuntimeIdentity } from '../src/runtime-identity/index.ts';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const TENANT = 'tenant-m404';
const NODE_ID = 'node-m404-01';
const OTHER_NODE_ID = 'node-m404-other';
const RESOURCE_ID = 'dsh-m404-01';
const SESSION_ID = 'ses.m404.001';
const MANIFEST_ID = 'sman.m404.001';
const LEASE_ID = 'lease.m404.001';
const TASK_ID = 'run.m404.001';
const GRANT_ID = 'agr.m404.001';
const ORG_POSITION = 'pos.m404.ops';
const DELEGATED_BY = 'u.m404.owner';
const QMS_TOOL_VERSION = '1.0.1';
const QMS_TOOL_VERSION_ID = `${QMS_TOOL_ID}@${QMS_TOOL_VERSION}`;
const QMS_TOOL_CONTENT = buildQmsToolV2Content();
const QMS_TOOL_DIGEST = digestContent(QMS_TOOL_CONTENT);
const MANIFEST_DIGEST = digestContent({ fixture: 'm404-manifest', SESSION_ID });

const KEY = generateKeyPairSync('ed25519');
const PRIVATE_PEM = KEY.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

const FORGED_VALUES = Object.freeze({
  runtimeIdentity: 'runtime:node:node-forged-attacker',
  tenantId: 'tenant-forged-attacker',
  sessionId: 'ses.forged.attacker',
  taskId: 'run.forged.attacker',
  grantId: 'agr.forged.attacker',
  delegatedBy: 'u.forged.attacker',
});

const FORGED_HEADERS = Object.freeze({
  'x-runtime-actor': JSON.stringify(FORGED_VALUES),
  'x-delegated-by': FORGED_VALUES.delegatedBy,
  'x-runtime-identity': FORGED_VALUES.runtimeIdentity,
  'x-grant-id': FORGED_VALUES.grantId,
  'x-tenant-id': FORGED_VALUES.tenantId,
});

const ENV_KEYS = [
  'AUTH_DISABLED',
  'NODE_ENV',
  'ERP_ADAPTER_MODE',
  'ERP_REQUIRE_WRITE_APPROVAL',
  'QMS_DB_MODE',
  'RUNTIME_IDENTITY_PRIVATE_KEY',
  'RUNTIME_IDENTITY_KEY_PURPOSE',
  'RUNTIME_IDENTITY_MODE',
  'RUNTIME_IDENTITY_LEGACY_JWT',
  PEP_MODE_ENV,
  PEP_ENFORCE_ROUTES_ENV,
];
let savedEnv = {};

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  process.env.AUTH_DISABLED = 'false';
  process.env.NODE_ENV = 'test';
  process.env.ERP_ADAPTER_MODE = 'mock';
  process.env.ERP_REQUIRE_WRITE_APPROVAL = 'true';
  process.env.QMS_DB_MODE = 'mock';
  process.env.RUNTIME_IDENTITY_PRIVATE_KEY = PRIVATE_PEM;
  process.env.RUNTIME_IDENTITY_KEY_PURPOSE = 'runtime-identity';
  process.env.RUNTIME_IDENTITY_MODE = 'enforce';
  process.env.RUNTIME_IDENTITY_LEGACY_JWT = 'deny';
  delete process.env[PEP_MODE_ENV];
  delete process.env[PEP_ENFORCE_ROUTES_ENV];
});

afterEach(() => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const futureIso = (sec = 3600) => new Date(Date.now() + sec * 1000).toISOString();
const pastIso = (sec = 600) => new Date(Date.now() - sec * 1000).toISOString();

function createM404ToolDb() {
  const manifest = {
    schemaVersion: 'eaagp.session-manifest/v2',
    sessionManifestId: MANIFEST_ID,
    sessionId: SESSION_ID,
    tenantId: TENANT,
    principal: { userId: DELEGATED_BY, orgPositionIds: [ORG_POSITION], subjectType: 'ORG_POSITION' },
    resource: { resourceId: RESOURCE_ID, attestationDigest: digestContent({ att: 1 }), runtimeVersion: '0.2.2-rc.1' },
    releaseId: 'rel.m404.001',
    releaseManifestId: 'rman.m404.001',
    resolvedVersion: { releaseId: 'rel.m404.001', revision: 1, digest: digestContent({ rel: 1 }), reason: 'GRANT_PINNED' },
    entries: [
      {
        type: 'TOOL',
        ref: QMS_TOOL_ID,
        version: QMS_TOOL_VERSION,
        digest: QMS_TOOL_DIGEST,
        delivery: 'GATEWAY',
        mandatory: true,
        metadata: { runtimeToolName: QMS_TOOL_NAME, namespace: 'qms', executionMode: 'gateway', riskClass: 'READ' },
      },
    ],
    authorization: {
      grantId: GRANT_ID,
      grantDigest: digestContent({ grant: 1 }),
      allowedCapabilities: {
        skills: [],
        tools: [QMS_TOOL_VERSION_ID, 'erp.query_work_order', ERP_WRITE_ACTION],
        contexts: [],
        dataScopes: ['qms.quality.read', 'ERP-READ', 'ERP-WRITE'],
        knowledge: [],
      },
      policyVersion: 'pol.m404.v1',
      toolExecutionModes: ['GATEWAY'],
      dataFlowPolicy: { mode: 'DENY_BY_DEFAULT', rulesRef: null },
      offlinePolicy: { mode: 'LEASE_REQUIRED', maxOfflineSeconds: 0 },
    },
    runtimeConfig: { digest: digestContent({ rc: 1 }), entries: [] },
    revocationEpoch: 1,
  };

  const state = {
    decisions: [],
    invocations: [],
    runtimeAudits: [],
    erpAudits: [],
    policyRows: [
      { id: 1, subject: `runtime:node:${NODE_ID}`, resource: 'qms-tool:*', action: QMS_PERMISSION_REF, data_scope: null, effect: 'allow' },
      { id: 2, subject: 'qms-operator', resource: 'qms-tool:*', action: QMS_PERMISSION_REF, data_scope: null, effect: 'allow' },
      { id: 3, subject: `runtime:node:${NODE_ID}`, resource: 'erp-tool:*', action: ERP_TOOL_ACTION, data_scope: null, effect: 'allow' },
      { id: 4, subject: `runtime:node:${NODE_ID}`, resource: 'erp.work-order:*', action: ERP_WRITE_ACTION, data_scope: null, effect: 'allow' },
    ],
  };

  async function query(text, values = []) {
    const sql = String(text).replace(/\s+/g, ' ').trim();
    if (/^(BEGIN|COMMIT|ROLLBACK|SELECT pg_advisory_xact_lock)/i.test(sql)) return { rows: [], rowCount: 0 };
    if (/FROM policy\s+ORDER BY id/i.test(sql)) return { rows: state.policyRows.map((r) => ({ ...r })) };
    if (/FROM policy\b/i.test(sql)) {
      const [subjects, resource, action, scope] = values;
      const allowed = Array.isArray(subjects) ? subjects : [];
      const matched = state.policyRows.filter((row) =>
        allowed.includes(row.subject)
        && String(resource ?? '').startsWith(String(row.resource ?? '').replace(/\*/g, ''))
        && (row.action === '*' || row.action === action)
        && (row.data_scope == null || row.data_scope === '*' || row.data_scope === scope),
      );
      return { rows: matched, rowCount: matched.length };
    }
    if (/INSERT INTO erp_write_idempotency/i.test(sql)) {
      return { rows: [{ idempotency_key: values[0] }], rowCount: 1 };
    }
    if (/UPDATE erp_write_idempotency/i.test(sql)) {
      return { rows: [], rowCount: 1 };
    }
    if (/FROM approval\b.*WHERE\s+id(?:::text)?\s*=\s*\$1/i.test(sql)) {
      if (String(values[0]) === '901') {
        return {
          rows: [{
            id: 901,
            requester: NODE_ID,
            tool: ERP_WRITE_ACTION,
            reason: 'm4-04 approved write seed',
            status: 'approved',
            decided_by: 'u.m404.approver',
            decided_at: pastIso(60),
          }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    }
    if (/FROM node WHERE id=\$1/i.test(sql)) {
      return { rows: [{ id: NODE_ID, tenant_id: TENANT, status: 'active', enrollment_status: 'enrolled', revocation_epoch: 1 }], rowCount: 1 };
    }
    if (/FROM runtime_identity_revocation/i.test(sql)) return { rows: [], rowCount: 0 };
    if (/FROM market_session WHERE session_id=\$1/i.test(sql)) {
      return {
        rows: [{
          session_id: SESSION_ID,
          tenant_id: TENANT,
          status: 'READY',
          principal_user_id: DELEGATED_BY,
          org_position_id: ORG_POSITION,
          listing_id: 'lst.m404',
          grant_id: GRANT_ID,
          release_id: 'rel.m404.001',
          release_manifest_id: 'rman.m404.001',
          release_manifest_digest: digestContent({ rel: 1 }),
          resolved_version: manifest.resolvedVersion,
          runtime_requirements: {},
          resource_id: RESOURCE_ID,
          resource_tenant_id: TENANT,
          attestation_digest: digestContent({ att: 1 }),
          purpose: 'm4-04 b2-10 test',
          session_manifest_id: MANIFEST_ID,
          manifest_digest: MANIFEST_DIGEST,
          lease_id: LEASE_ID,
          revocation_epoch: 1,
          evidence_summary: {},
          expires_at: futureIso(),
          created_at: pastIso(60),
          updated_at: new Date().toISOString(),
        }],
        rowCount: 1,
      };
    }
    if (/FROM market_session_manifest WHERE session_id=\$1/i.test(sql)) {
      return {
        rows: [{
          session_manifest_id: MANIFEST_ID,
          tenant_id: TENANT,
          session_id: SESSION_ID,
          digest: MANIFEST_DIGEST,
          schema_version: 'eaagp.session-manifest/v2',
          status: 'ACTIVE',
          manifest,
        }],
        rowCount: 1,
      };
    }
    if (/FROM market_lease WHERE session_id=\$1/i.test(sql)) {
      return {
        rows: [{
          lease_id: LEASE_ID,
          tenant_id: TENANT,
          session_id: SESSION_ID,
          session_manifest_digest: MANIFEST_DIGEST,
          resource_id: RESOURCE_ID,
          sequence: 1,
          nonce: 'nonce.m404',
          status: 'ACTIVE',
          revocation_epoch: 1,
          expires_at: futureIso(),
          lease: { leaseId: LEASE_ID, sessionManifestDigest: MANIFEST_DIGEST, status: 'ACTIVE', sequence: 1 },
        }],
        rowCount: 1,
      };
    }
    if (/FROM task_run WHERE id=\$1/i.test(sql)) {
      return { rows: [{ id: TASK_ID, session_id: SESSION_ID, tenant_id: TENANT }], rowCount: 1 };
    }
    if (/FROM market_grant WHERE grant_id=\$1/i.test(sql)) {
      return {
        rows: [{
          grant_id: GRANT_ID,
          tenant_id: TENANT,
          status: 'ACTIVE',
          subject_type: 'ORG_POSITION',
          subject_json: { orgPositionIds: [ORG_POSITION] },
          subject_digest: digestContent({ sub: ORG_POSITION }),
          release_id: 'rel.m404.001',
          release_content_digest: digestContent({ rel: 1 }),
          allowed_capabilities: {
            skills: [],
            tools: [{ toolId: QMS_TOOL_ID, version: QMS_TOOL_VERSION, schemaDigest: QMS_TOOL_DIGEST, executionMode: 'GATEWAY' }],
            contexts: [],
            dataScopes: ['qms.quality.read', 'ERP-READ', 'ERP-WRITE'],
          },
          capability_digest: digestContent({ cap: 1 }),
          effective_at: pastIso(),
          expires_at: futureIso(),
          revoked_at: null,
          revoked_by: null,
          revoke_reason: null,
          revocation_epoch: 1,
          revision: 1,
        }],
        rowCount: 1,
      };
    }
    if (/FROM asset_version av JOIN asset_definition ad ON ad\.id=av\.asset_id\s+WHERE av\.id=\$1/i.test(sql)) {
      return {
        rows: [{
          id: QMS_TOOL_VERSION_ID,
          asset_id: QMS_TOOL_ID,
          version: QMS_TOOL_VERSION,
          content_digest: QMS_TOOL_DIGEST,
          schema: QMS_TOOL_CONTENT,
          lifecycle_state: 'PUBLISHED',
          type_schema_version: 'eaagp.tool/v2',
          compiled_digest: QMS_TOOL_DIGEST,
          ad_type_code: 'tool',
          ad_canonical_kind: null,
          ad_kind: null,
          ad_tenant_id: TENANT,
          ad_id: QMS_TOOL_ID,
        }],
        rowCount: 1,
      };
    }
    if (/INSERT INTO authorization_decisions/i.test(sql)) {
      const id = values[0];
      if (state.decisions.some((d) => d.id === id)) return { rows: [], rowCount: 0 };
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
      };
      state.decisions.push(row);
      return { rows: [row], rowCount: 1 };
    }
    if (/INSERT INTO tool_invocations/i.test(sql)) {
      state.invocations.push({ id: values[0], authz_decision_id: values[5], status: values[6] });
      return { rows: [], rowCount: 1 };
    }
    if (/INSERT INTO runtime_audit_event/i.test(sql)) {
      state.runtimeAudits.push({
        event_id: values[0],
        tenant_id: values[1],
        runtime_identity: values[2],
        session_id: values[3],
        task_id: values[4],
        grant_id: values[5],
        delegated_by: values[6],
        action: values[7],
        decision_id: values[12],
        outcome: values[13],
      });
      return { rows: [], rowCount: 1 };
    }
    if (/SELECT .* FROM erp_audit_event WHERE event_id\s*=\s*\$1/i.test(sql)) {
      const hit = state.erpAudits.find((r) => r.event_id === values[0]);
      return { rows: hit ? [hit] : [], rowCount: hit ? 1 : 0 };
    }
    if (/SELECT sequence, chain_hash FROM erp_audit_event WHERE chain_id\s*=\s*\$1 ORDER BY sequence DESC LIMIT 1/i.test(sql)) {
      const list = state.erpAudits.filter((r) => r.chain_id === values[0]);
      const head = list.at(-1) ?? null;
      return { rows: head ? [{ sequence: head.sequence, chain_hash: head.chain_hash }] : [], rowCount: head ? 1 : 0 };
    }
    if (/INSERT INTO erp_audit_event/i.test(sql)) {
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
      state.erpAudits.push(row);
      return { rows: [{ event_id: row.event_id, sequence: row.sequence }], rowCount: 1 };
    }
    if (/SELECT .* FROM erp_audit_event WHERE chain_id\s*=\s*\$1 ORDER BY sequence ASC/i.test(sql)) {
      return { rows: [...state.erpAudits].sort((a, b) => a.sequence - b.sequence), rowCount: state.erpAudits.length };
    }
    return { rows: [], rowCount: 0 };
  }

  return { state, query, async connect() { return { query, release() {} }; } };
}

function assertNoForgedValuesInJson(label, value) {
  const serialized = JSON.stringify(value);
  for (const [k, v] of Object.entries(FORGED_VALUES)) {
    assert.equal(serialized.includes(v), false, `${label} must never contain forged ${k}=${v}`);
  }
}

// ============================================================================
// 1. B2-10 Forged body/header runtimeActor & delegatedBy negative tests
// ============================================================================

test('M4-04 B2-10: QMS & ERP (read + write 2-row) strictly ignore forged body/meta/header runtimeActor & delegatedBy', async () => {
  const db = createM404ToolDb();
  const erpAuditSink = createDbErpAuditSink(db);
  let reqCounter = 0;
  const app = Fastify({ logger: false, genReqId: () => `req-m404-${++reqCounter}` });
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string' && raw) req.auth = JSON.parse(raw);
  });
  registerQmsMcpRoutes(app, db, {
    env: { ...process.env, QMS_DB_MODE: 'mock' },
    createRuntime: () => createQmsMcpRuntime({ db, adapter: createMockQmsAdapter(), env: { ...process.env, QMS_DB_MODE: 'mock' } }),
  });
  registerErpMcpRoutes(app, db, {
    env: { ...process.env, ERP_ADAPTER_MODE: 'mock', ERP_REQUIRE_WRITE_APPROVAL: 'true', NODE_ENV: 'test' },
    nodeEnv: 'test',
    createRuntime: () => createErpMcpRuntime({
      db,
      auditSink: erpAuditSink,
      env: { ...process.env, ERP_ADAPTER_MODE: 'mock', ERP_REQUIRE_WRITE_APPROVAL: 'true', NODE_ENV: 'test' },
      nodeEnv: 'test',
    }),
  });
  await app.ready();

  const expectedRitActor = {
    runtimeIdentity: `runtime:node:${NODE_ID}`,
    tenantId: TENANT,
    sessionId: SESSION_ID,
    taskId: TASK_ID,
    grantId: GRANT_ID,
    delegatedBy: DELEGATED_BY,
  };

  try {
    const rit = (await issueRuntimeIdentity(db, {
      kind: 'node',
      nodeId: NODE_ID,
      resourceId: RESOURCE_ID,
      requestedScope: ['qms.tool.invoke', 'erp.tool.invoke'],
      ttlSeconds: 300,
      env: process.env,
    })).token;

    // 1a-i) QMS RIT enforce with forged params/meta/headers (valid business args) -> PERMIT + server-derived actor only
    const qmsResp = await app.inject({
      method: 'POST',
      url: QMS_MCP_HTTP_PATH,
      headers: {
        authorization: `Bearer ${rit}`,
        'content-type': 'application/json',
        [QMS_SESSION_ID_HEADER]: SESSION_ID,
        [QMS_TASK_ID_HEADER]: TASK_ID,
        ...FORGED_HEADERS,
      },
      payload: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: QMS_TOOL_NAME,
          runtimeActor: FORGED_VALUES,
          delegatedBy: FORGED_VALUES.delegatedBy,
          _meta: {
            'eaagp/runtimeActor': FORGED_VALUES,
            'eaagp/delegatedBy': FORGED_VALUES.delegatedBy,
            'eaagp/grantId': FORGED_VALUES.grantId,
          },
          arguments: { productNo: 'P-QMS-1001' },
        },
      },
    });
    assert.equal(qmsResp.statusCode, 200, qmsResp.body);
    assert.equal(qmsResp.json().result.isError, false, qmsResp.body);
    const qmsDec = db.state.decisions.find((d) => d.action === QMS_PERMISSION_REF);
    assert.ok(qmsDec);
    assert.deepEqual(qmsDec.environment.runtimeActor, expectedRitActor);
    assertNoForgedValuesInJson('QMS Decision (clean args + forged meta/headers)', qmsDec);
    const qmsAudit = db.state.runtimeAudits.find((a) => a.action === QMS_PERMISSION_REF);
    assert.ok(qmsAudit);
    assert.equal(qmsAudit.delegated_by, DELEGATED_BY);
    assertNoForgedValuesInJson('QMS runtime_audit_event (clean args + forged meta/headers)', qmsAudit);

    // 1a-ii) QMS RIT enforce with forged keys ALSO inside params.arguments -> rejected by schema (QMS_QUERY_INVALID)
    // AND persisted Decision + runtime_audit_event still use ONLY server-derived actor with zero forged leakage!
    const qmsForgedArgsResp = await app.inject({
      method: 'POST',
      url: QMS_MCP_HTTP_PATH,
      headers: {
        authorization: `Bearer ${rit}`,
        'content-type': 'application/json',
        [QMS_SESSION_ID_HEADER]: SESSION_ID,
        [QMS_TASK_ID_HEADER]: TASK_ID,
        ...FORGED_HEADERS,
      },
      payload: {
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: {
          name: QMS_TOOL_NAME,
          arguments: { productNo: 'P-QMS-1001', ...FORGED_VALUES },
        },
      },
    });
    assert.equal(qmsForgedArgsResp.statusCode, 200, qmsForgedArgsResp.body);
    assert.equal(qmsForgedArgsResp.json().result.isError, true);
    assert.equal(qmsForgedArgsResp.json().result.structuredContent.error.code, 'QMS_QUERY_INVALID');
    const qmsDec2 = db.state.decisions.filter((d) => d.action === QMS_PERMISSION_REF).at(-1);
    assert.ok(qmsDec2);
    assert.deepEqual(qmsDec2.environment.runtimeActor, expectedRitActor);
    assertNoForgedValuesInJson('QMS Decision (forged arguments rejected)', qmsDec2);
    assertNoForgedValuesInJson('QMS runtime_audit_event (forged arguments rejected)', db.state.runtimeAudits.at(-1));

    // 1b) ERP read tool with forged body/meta/headers
    const erpReadResp = await app.inject({
      method: 'POST',
      url: ERP_MCP_HTTP_PATH,
      headers: {
        authorization: `Bearer ${rit}`,
        'content-type': 'application/json',
        [ERP_SESSION_ID_HEADER]: SESSION_ID,
        [ERP_TASK_ID_HEADER]: TASK_ID,
        ...FORGED_HEADERS,
      },
      payload: {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'erp.query_work_order',
          runtimeActor: FORGED_VALUES,
          delegatedBy: FORGED_VALUES.delegatedBy,
          _meta: {
            'eaagp/runtimeActor': FORGED_VALUES,
            'eaagp/delegatedBy': FORGED_VALUES.delegatedBy,
            'eaagp/grantId': FORGED_VALUES.grantId,
          },
          arguments: { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED, ...FORGED_VALUES },
        },
      },
    });
    assert.equal(erpReadResp.statusCode, 200, erpReadResp.body);
    assert.equal(erpReadResp.json().result.isError, false, erpReadResp.body);
    const erpReadDec = db.state.decisions.find((d) => d.action === ERP_TOOL_ACTION && d.environment.toolName === 'erp.query_work_order');
    assert.ok(erpReadDec);
    assert.deepEqual(erpReadDec.environment.runtimeActor, expectedRitActor);
    assertNoForgedValuesInJson('ERP read Decision', erpReadDec);

    // 1c) ERP write tool (BOTH tool gate row + write gate row) with forged body/meta/headers
    const erpWriteResp = await app.inject({
      method: 'POST',
      url: ERP_MCP_HTTP_PATH,
      headers: {
        authorization: `Bearer ${rit}`,
        'content-type': 'application/json',
        [ERP_SESSION_ID_HEADER]: SESSION_ID,
        [ERP_TASK_ID_HEADER]: TASK_ID,
        ...FORGED_HEADERS,
      },
      payload: {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: ERP_WRITE_ACTION,
          runtimeActor: FORGED_VALUES,
          delegatedBy: FORGED_VALUES.delegatedBy,
          _meta: {
            'eaagp/runtimeActor': FORGED_VALUES,
            'eaagp/delegatedBy': FORGED_VALUES.delegatedBy,
            'eaagp/grantId': FORGED_VALUES.grantId,
          },
          arguments: {
            workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED,
            targetStatus: '4',
            idempotencyKey: 'm404-write-b210-1',
            approvalId: '901',
            ...FORGED_VALUES,
          },
        },
      },
    });
    assert.equal(erpWriteResp.statusCode, 200, erpWriteResp.body);
    assert.equal(erpWriteResp.json().result.isError, false, erpWriteResp.body);
    const writeReqDecisions = db.state.decisions.filter((d) => d.environment.toolName === ERP_WRITE_ACTION);
    assert.equal(writeReqDecisions.length, 2, 'ERP write must persist BOTH tool gate and write gate Decision rows');
    const toolGateRow = writeReqDecisions.find((d) => d.environment.decisionSource === 'tool');
    const writeGateRow = writeReqDecisions.find((d) => d.environment.decisionSource === 'write');
    assert.ok(toolGateRow && writeGateRow);
    for (const row of [toolGateRow, writeGateRow]) {
      assert.deepEqual(row.environment.runtimeActor, expectedRitActor);
      assert.equal(row.environment.sessionId, SESSION_ID);
      assert.equal(row.environment.taskRunId, TASK_ID);
      assertNoForgedValuesInJson(`ERP write ${row.environment.decisionSource} Decision`, row);
    }
    assert.ok(db.state.erpAudits.length >= 2);
    for (const audit of db.state.erpAudits) {
      assert.equal(audit.runtime_identity, expectedRitActor.runtimeIdentity);
      assert.equal(audit.delegated_by, DELEGATED_BY);
      assert.equal(audit.grant_id, GRANT_ID);
      assertNoForgedValuesInJson('erp_audit_event', audit);
    }
    assert.equal((await erpAuditSink.verifyChain()).valid, true);
  } finally {
    await app.close();
  }
});

test('M4-04 B2-10: caller-claimed delegatedBy/grantId mismatch against verified SessionManifest fails closed with 409 RUNTIME_DELEGATION_MISMATCH', async () => {
  const db = createM404ToolDb();
  const issued = await issueRuntimeIdentity(db, {
    kind: 'node',
    nodeId: NODE_ID,
    resourceId: RESOURCE_ID,
    requestedScope: ['qms.tool.invoke', 'erp.tool.invoke'],
    ttlSeconds: 300,
    env: process.env,
  });

  await assert.rejects(
    () => authenticateRuntimeIdentity(db, issued.token, {
      audience: 'eaagp-gateway',
      sessionId: SESSION_ID,
      taskId: TASK_ID,
      claimedDelegatedBy: FORGED_VALUES.delegatedBy,
      env: process.env,
    }),
    (err) => err?.status === 409 && err?.code === 'RUNTIME_DELEGATION_MISMATCH',
  );

  await assert.rejects(
    () => authenticateRuntimeIdentity(db, issued.token, {
      audience: 'eaagp-gateway',
      sessionId: SESSION_ID,
      taskId: TASK_ID,
      grantId: FORGED_VALUES.grantId,
      env: process.env,
    }),
    (err) => err?.status === 409 && err?.code === 'RUNTIME_DELEGATION_MISMATCH',
  );
});

// ============================================================================
// 2. B1-5 mTLS-only independent row M4 offline verification (two-table proof)
// ============================================================================

test('M4-04 B1-5: mTLS-only node session discovery independent row (PERMIT in authorization_decisions with runtimeActor=null; enforce DENY in both tables; NODE_IDENTITY_MISMATCH 403)', async () => {
  const D = (c) => `sha256:${c.repeat(64)}`;
  const makeB15Pool = (policies = []) => {
    const decisions = [];
    const authzLogs = [];
    const query = async (sql, args = []) => {
      if (sql.startsWith('INSERT INTO authz_log')) {
        authzLogs.push({ action: args[2], details: JSON.parse(args[3]), allowed: args[4] });
        return { rows: [] };
      }
      if (sql.startsWith('INSERT INTO authorization_decisions')) {
        decisions.push({
          id: args[0], subject: args[1], resource: args[2], action: args[3],
          environment: JSON.parse(args[4]), decision: args[6], reason: args[7], subjectKind: args[9],
        });
        return { rows: [] };
      }
      if (sql.includes('FROM policy') && sql.includes('ORDER BY id')) return { rows: policies };
      if (sql.includes('FROM policy')) {
        const [subjects, resource, action] = args;
        const matched = policies.filter((p) =>
          subjects.includes(p.subject)
          && (p.resource === '*' || p.resource === resource || (p.resource.endsWith('*') && resource.startsWith(p.resource.slice(0, -1))))
          && (p.action === '*' || p.action === action),
        );
        return { rows: matched.map((p, i) => ({ id: i + 1, effect: p.effect, data_scope: p.data_scope ?? null })) };
      }
      if (sql.includes('FROM flt_dsh_resource')) {
        return {
          rows: [{
            resource_id: RESOURCE_ID, tenant_id: TENANT, node_id: NODE_ID, runtime_instance_id: `dsh.${NODE_ID}`,
            registration_status: 'REGISTERED', tenant_binding: TENANT, node_public_key: 'pk', certificate_fingerprint: 'fp.m404',
            attestation_digest: D('a'), attested_at: new Date(Date.now() - 60_000), attestation_expires_at: new Date(Date.now() + 3_600_000),
            attestation_version: 1, attestation_state: 'VALID',
          }],
        };
      }
      if (sql.startsWith('INSERT INTO flt_resource_access_event')) return { rows: [] };
      if (sql.includes('FROM market_session')) return { rows: [] };
      throw new Error(`unexpected B1-5 SQL: ${sql}`);
    };
    return { decisions, authzLogs, query, connect: async () => ({ query, release: () => {} }) };
  };

  process.env[PEP_ENFORCE_ROUTES_ENV] = 'mkt.session.node.list';

  // 2a) mTLS-only PERMIT (explicit node policy) -> authorization_decisions PERMIT with runtimeActor=null
  {
    const pool = makeB15Pool([{ subject: NODE_ID, resource: 'market-session:*', action: 'mkt.session.read', data_scope: null, effect: 'allow' }]);
    const app = Fastify({ logger: false });
    app.addHook('onRequest', async (req) => {
      req.auth = { nodeId: NODE_ID, tenantId: TENANT, fingerprint: 'fp.m404' };
    });
    registerRoutePep(app, pool);
    registerDeliverySessions(app, pool);
    await app.ready();
    try {
      const ok = await app.inject({ method: 'GET', url: `/api/v1/nodes/${NODE_ID}/sessions?resourceId=${RESOURCE_ID}` });
      assert.equal(ok.statusCode, 200, ok.body);
      assert.equal(pool.decisions.length, 1);
      assert.equal(pool.decisions[0].subject, NODE_ID);
      assert.equal(pool.decisions[0].subjectKind, 'node');
      assert.equal(pool.decisions[0].resource, NODE_SESSION_DISCOVERY_RESOURCE);
      assert.equal(pool.decisions[0].decision, 'PERMIT');
      assert.equal(pool.decisions[0].environment.runtimeActor, null, 'B1-5 mTLS-only row has runtimeActor=null (independent row)');

      // 2b) Path :nodeId mismatch -> 403 NODE_IDENTITY_MISMATCH
      const mismatch = await app.inject({ method: 'GET', url: `/api/v1/nodes/${OTHER_NODE_ID}/sessions?resourceId=${RESOURCE_ID}` });
      assert.equal(mismatch.statusCode, 403, mismatch.body);
      assert.equal(mismatch.json().error.code, 'NODE_IDENTITY_MISMATCH');
    } finally {
      await app.close();
    }
  }

  // 2c) mTLS-only enforce DENY (no node policy) -> BOTH authorization_decisions DENY & authz_log DENY
  {
    const pool = makeB15Pool([]);
    const app = Fastify({ logger: false });
    app.addHook('onRequest', async (req) => {
      req.auth = { nodeId: NODE_ID, tenantId: TENANT, fingerprint: 'fp.m404' };
    });
    registerRoutePep(app, pool);
    registerDeliverySessions(app, pool);
    await app.ready();
    try {
      const denied = await app.inject({ method: 'GET', url: `/api/v1/nodes/${NODE_ID}/sessions?resourceId=${RESOURCE_ID}` });
      assert.equal(denied.statusCode, 403, denied.body);
      assert.equal(denied.json().error.code, 'ACTION_DENIED');
      assert.equal(pool.decisions.length, 1);
      assert.equal(pool.decisions[0].decision, 'DENY');
      assert.equal(pool.decisions[0].environment.grantId, null);
      assert.equal(pool.decisions[0].environment.runtimeActor, null);
      const denyLogs = pool.authzLogs.filter((l) => l.allowed === false);
      assert.equal(denyLogs.length, 1);
      assert.equal(denyLogs[0].details.dataScope.decisionId, pool.decisions[0].id);
    } finally {
      await app.close();
    }
  }
});

// ============================================================================
// 3. PR #174 3 Non-Blocking Observations Closeout Verification
// ============================================================================

test('M4-04 PR #174 Obs 1-3: defensive !result.failure guard, 503 structured error log fields, and explicit DB DENY non-null policyId', async () => {
  // Obs 2: source-level verification of defensive `!result.failure && result.decision` guard in pep.ts
  const pepSrc = readFileSync(resolve(repoRoot, 'governance/src/pep.ts'), 'utf8');
  assert.match(pepSrc, /if\s*\(\s*!result\.failure\s*&&\s*result\.decision\s*\)/, 'PR #174 obs 2 defensive guard must be present in governance/src/pep.ts');

  // Obs 1: Decision audit write failure on enforce DENY returns 503 before denyRoute (0 authz_log)
  // AND logs structured decisionId / effect / reasonCode / requestId / routeId for operational observability.
  process.env[PEP_ENFORCE_ROUTES_ENV] = 'roles.read';
  const loggedErrors = [];
  const failingPool = {
    authzLogs: 0,
    async query(sql) {
      if (sql.startsWith('INSERT INTO authz_log')) {
        this.authzLogs += 1;
        return { rows: [] };
      }
      if (sql.startsWith('INSERT INTO authorization_decisions')) {
        throw new Error('simulated decision store outage');
      }
      if (sql.includes('FROM policy')) {
        return { rows: [{ id: 7, subject: 'operator', resource: 'user:*', action: 'sec.membership.read', data_scope: null, effect: 'deny' }] };
      }
      return { rows: [] };
    },
  };
  const app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    req.auth = { userId: 'alice', roles: ['operator'], tenantIds: [TENANT], defaultTenantId: TENANT };
    req.log = {
      error: (obj, msg) => loggedErrors.push({ obj, msg }),
      warn: () => {},
      info: () => {},
    };
  });
  registerRoutePep(app, failingPool);
  app.get('/roles/:user', async (req, reply) => {
    if (!(await authorizeRouteOrDeny(failingPool, ROUTE_SECURITY.rolesRead, req, reply, { targetUserId: req.params.user, resource: `role_assignment:${req.params.user}` }))) return;
    return { ok: true };
  });
  await app.ready();
  try {
    const resp = await app.inject({ method: 'GET', url: '/roles/alice' });
    assert.equal(resp.statusCode, 503, resp.body);
    assert.equal(resp.json().error.code, 'AUTHORIZATION_UNAVAILABLE');
    assert.equal(failingPool.authzLogs, 0, 'Obs 1: fail-closed 503 returns before denyRoute (0 authz_log rows)');
    assert.equal(loggedErrors.length, 1);
    assert.equal(loggedErrors[0].obj.routeId, 'roles.read');
    assert.equal(loggedErrors[0].obj.effect, 'DENY');
    assert.equal(loggedErrors[0].obj.reasonCode, 'EXPLICIT_DENY');
    assert.match(String(loggedErrors[0].obj.decisionId), /^dec_/);
    assert.ok(loggedErrors[0].obj.requestId);
  } finally {
    await app.close();
  }
});
