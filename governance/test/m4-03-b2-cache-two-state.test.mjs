// M4-03（B1/B2 矩阵 — B2 缓存两态 + 路由 PEP 缓存失效专项 + 同/不同 requestId 双抽样）。
//
// 依据：
//   - `docs/ops/m4-b1b2-matrix-20261225.md` §3（B2-1..B2-4）、§5（A/C/RUN 评审口径）
//   - `01-M4-JOINT-GATE-RECONCILIATION-READONLY.md` M4-03
//
// 覆盖：
//   1) B2-1 两态（AUTHZ_DECISION_CACHE_MODE=off 与默认 on）：
//      - QMS 工具门（qms.search_quality_records）与 ERP 工具门（erp.query_work_order）：
//        均不传 cache，两态均无 cacheHit/cacheKey；
//      - 每工具 ≥2 次不同 requestId 新调用：每次触发新 PDP 求值 + 新 DB policy 匹配查询 +
//        权威 market_grant 读取，产出互异的 pdpDecisionId（dec_*）与互异的
//        authorization_decisions 行（ad_tool_* / ad_erp_*），行数各增 1；
//      - 每工具 1 次同 requestId 幂等重放：内容寻址 ON CONFLICT DO NOTHING 返回 inserted=false、
//        不新增 Decision 行、历史行不被改写（明确区别于缓存命中与新调用）；
//      - 确认 erp.tool.invoke / qms.tool.invoke 不在 canonical Action 注册表内，isCacheableDecision=false；
//   2) B2-2 / B2-3 / B2-4 路由 PEP 缓存专项（单独专项，不计入 B2 工具门主验收）：
//      - off 态：R1 读路由重复请求均 cacheHit=false、cacheKey=null、每次执行 DB policy 匹配查询；
//      - on 态：R1 读路由第 1 次 miss（cacheHit=false），第 2 次命中（cacheHit=true、同 cacheKey、
//        重签新 decisionId、跳过 DB policy 匹配查询但仍加载策略快照）；
//      - 策略版本/policyDigest 变更 → 自然 miss + 重新执行 DB policy 匹配查询；
//      - Grant 撤销 / revocationEpoch 递增 → 缓存查询前权威重读 market_grant + observeGrant，
//        旧 ALLOW 永不重放，立得新 DENY（GRANT_REVOKED / pol.grant.revoked.stop / cacheKey=null）；
//        同时验证 invalidateGrant 显式清除；
//      - TTL 过期 + invalidateSubject / invalidateTenant / invalidateAll → 立即 miss 并重新求值；
//      - B2-3 写/执行/R2/R3/DENY/列表/带义务/非 metadata 审计永不缓存（cacheKey=null）。
//
// 证据等级与边界：E0（进程内 fake DB + Fastify inject + 进程内 Ed25519 测试密钥 + mock adapter）；
// 不连真实 PostgreSQL/QMS/ERP/生产；不是 LAB 实测、不称 M4 PASS。
// 多副本进程内缓存 TTL 内跨副本滞后口径（默认 ≤5s、硬上限 30s）在证据报告中如实披露。
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import test, { afterEach, beforeEach } from 'node:test';
import Fastify from 'fastify';

import { actionEntry } from '../src/action-registry.ts';
import { digestContent } from '../src/compiler.ts';
import {
  DECISION_CACHE_MODE_ENV,
  DECISION_CACHE_TTL_ENV,
  DecisionCache,
  decisionCacheMode,
  isCacheableDecision,
  resetRouteDecisionCache,
  routeDecisionCacheForMode,
} from '../src/decision-cache.ts';
import { buildPrincipal, evaluateDecision } from '../src/pdp.ts';
import { PEP_ENFORCE_ROUTES_ENV, PEP_MODE_ENV, registerRoutePep } from '../src/pep.ts';
import { createDbErpAuditSink } from '../src/integrations/erp-audit.ts';
import { ERP_TOOL_ACTION, recordErpDecision } from '../src/integrations/erp-decisions.ts';
import { ERP_MOCK_FIXTURE_IDS } from '../src/integrations/erp-fixtures.ts';
import {
  ERP_MCP_HTTP_PATH,
  ERP_SESSION_ID_HEADER,
  ERP_TASK_ID_HEADER,
  createErpMcpRuntime,
  registerErpMcpRoutes,
} from '../src/integrations/erp-mcp-http.ts';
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
import { recordToolDecision } from '../src/tools/tool-invocation.ts';
import { issueRuntimeIdentity } from '../src/runtime-identity/index.ts';

const TENANT = 'tenant-m403';
const NODE_ID = 'node-m403-01';
const RESOURCE_ID = 'dsh-m403-01';
const SESSION_ID = 'ses.m403.001';
const MANIFEST_ID = 'sman.m403.001';
const LEASE_ID = 'lease.m403.001';
const TASK_ID = 'run.m403.001';
const GRANT_ID = 'agr.m403.001';
const ORG_POSITION = 'pos.m403.ops';
const DELEGATED_BY = 'u.m403.owner';
const QMS_TOOL_VERSION = '1.0.1';
const QMS_TOOL_VERSION_ID = `${QMS_TOOL_ID}@${QMS_TOOL_VERSION}`;
const QMS_TOOL_CONTENT = buildQmsToolV2Content();
const QMS_TOOL_DIGEST = digestContent(QMS_TOOL_CONTENT);
const MANIFEST_DIGEST = digestContent({ fixture: 'm403-manifest', SESSION_ID });

const KEY = generateKeyPairSync('ed25519');
const PRIVATE_PEM = KEY.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

const ALICE = Object.freeze({ userId: 'alice', roles: ['operator'], tenantIds: [TENANT], defaultTenantId: TENANT });
const READ_POLICY = Object.freeze([
  { id: 1, subject: 'operator', resource: 'user:*', action: 'sec.membership.read', data_scope: null, effect: 'allow' },
]);

const ENV_KEYS = [
  'AUTH_DISABLED',
  'NODE_ENV',
  'ERP_ADAPTER_MODE',
  'QMS_DB_MODE',
  'RUNTIME_IDENTITY_PRIVATE_KEY',
  'RUNTIME_IDENTITY_KEY_PURPOSE',
  'RUNTIME_IDENTITY_MODE',
  'RUNTIME_IDENTITY_LEGACY_JWT',
  DECISION_CACHE_MODE_ENV,
  DECISION_CACHE_TTL_ENV,
  PEP_MODE_ENV,
  PEP_ENFORCE_ROUTES_ENV,
];
let savedEnv = {};

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  process.env.AUTH_DISABLED = 'false';
  process.env.NODE_ENV = 'test';
  process.env.ERP_ADAPTER_MODE = 'mock';
  process.env.QMS_DB_MODE = 'mock';
  process.env.RUNTIME_IDENTITY_PRIVATE_KEY = PRIVATE_PEM;
  process.env.RUNTIME_IDENTITY_KEY_PURPOSE = 'runtime-identity';
  process.env.RUNTIME_IDENTITY_MODE = 'enforce';
  process.env.RUNTIME_IDENTITY_LEGACY_JWT = 'deny';
  delete process.env[DECISION_CACHE_MODE_ENV];
  delete process.env[DECISION_CACHE_TTL_ENV];
  delete process.env[PEP_MODE_ENV];
  delete process.env[PEP_ENFORCE_ROUTES_ENV];
  resetRouteDecisionCache();
});

afterEach(() => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetRouteDecisionCache();
});

const futureIso = (sec = 3600) => new Date(Date.now() + sec * 1000).toISOString();
const pastIso = (sec = 600) => new Date(Date.now() - sec * 1000).toISOString();

function createToolGateFakeDb() {
  const manifest = {
    schemaVersion: 'eaagp.session-manifest/v2',
    sessionManifestId: MANIFEST_ID,
    sessionId: SESSION_ID,
    tenantId: TENANT,
    principal: { userId: DELEGATED_BY, orgPositionIds: [ORG_POSITION], subjectType: 'ORG_POSITION' },
    resource: { resourceId: RESOURCE_ID, attestationDigest: digestContent({ att: 1 }), runtimeVersion: '0.2.2-rc.1' },
    releaseId: 'rel.m403.001',
    releaseManifestId: 'rman.m403.001',
    resolvedVersion: { releaseId: 'rel.m403.001', revision: 1, digest: digestContent({ rel: 1 }), reason: 'GRANT_PINNED' },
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
        tools: [QMS_TOOL_VERSION_ID, 'erp.query_work_order'],
        contexts: [],
        dataScopes: ['qms.quality.read', 'ERP-READ'],
        knowledge: [],
      },
      policyVersion: 'pol.m403.v1',
      toolExecutionModes: ['GATEWAY'],
      dataFlowPolicy: { mode: 'DENY_BY_DEFAULT', rulesRef: null },
      offlinePolicy: { mode: 'LEASE_REQUIRED', maxOfflineSeconds: 0 },
    },
    runtimeConfig: { digest: digestContent({ rc: 1 }), entries: [] },
    revocationEpoch: 1,
  };

  const state = {
    policyMatchReads: 0,
    policySnapshotReads: 0,
    grantReads: 0,
    decisions: [],
    invocations: [],
    runtimeAudits: [],
    erpAudits: [],
    policyRows: [
      { id: 1, subject: `runtime:node:${NODE_ID}`, resource: 'qms-tool:*', action: QMS_PERMISSION_REF, data_scope: null, effect: 'allow' },
      { id: 2, subject: `runtime:node:${NODE_ID}`, resource: 'erp-tool:*', action: ERP_TOOL_ACTION, data_scope: null, effect: 'allow' },
    ],
    grantRow: {
      grant_id: GRANT_ID,
      tenant_id: TENANT,
      status: 'ACTIVE',
      subject_type: 'ORG_POSITION',
      subject_json: { orgPositionIds: [ORG_POSITION] },
      subject_digest: digestContent({ sub: ORG_POSITION }),
      release_id: 'rel.m403.001',
      release_content_digest: digestContent({ rel: 1 }),
      allowed_capabilities: {
        skills: [],
        tools: [{ toolId: QMS_TOOL_ID, version: QMS_TOOL_VERSION, schemaDigest: QMS_TOOL_DIGEST, executionMode: 'GATEWAY' }],
        contexts: [],
        dataScopes: ['qms.quality.read', 'ERP-READ'],
      },
      capability_digest: digestContent({ cap: 1 }),
      effective_at: pastIso(),
      expires_at: futureIso(),
      revoked_at: null,
      revoked_by: null,
      revoke_reason: null,
      revocation_epoch: 1,
      revision: 1,
    },
  };

  async function query(text, values = []) {
    const sql = String(text).replace(/\s+/g, ' ').trim();
    if (/^(BEGIN|COMMIT|ROLLBACK|SELECT pg_advisory_xact_lock)/i.test(sql)) return { rows: [], rowCount: 0 };
    if (/FROM policy\s+ORDER BY id/i.test(sql)) {
      state.policySnapshotReads += 1;
      return { rows: state.policyRows.map((r) => ({ ...r })) };
    }
    if (/FROM policy\b/i.test(sql)) {
      state.policyMatchReads += 1;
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
          listing_id: 'lst.m403',
          grant_id: GRANT_ID,
          release_id: 'rel.m403.001',
          release_manifest_id: 'rman.m403.001',
          release_manifest_digest: digestContent({ rel: 1 }),
          resolved_version: manifest.resolvedVersion,
          runtime_requirements: {},
          resource_id: RESOURCE_ID,
          resource_tenant_id: TENANT,
          attestation_digest: digestContent({ att: 1 }),
          purpose: 'm4-03 offline test',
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
          nonce: 'nonce.m403',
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
      state.grantReads += 1;
      return { rows: [{ ...state.grantRow }], rowCount: 1 };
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
        policy_digest: values[11],
        request_hash: values[12],
        resource_digest: values[13],
        obligations: values[14] ? JSON.parse(values[14]) : null,
      };
      state.decisions.push(row);
      return { rows: [row], rowCount: 1 };
    }
    if (/INSERT INTO tool_invocations/i.test(sql)) {
      const id = values[0];
      if (state.invocations.some((i) => i.id === id)) return { rows: [], rowCount: 0 };
      state.invocations.push({
        id,
        task_run_id: values[1],
        tool_version_id: values[2],
        authz_decision_id: values[5],
        status: values[6],
        request_id: values[16],
        result_status: values[17],
      });
      return { rows: [], rowCount: 1 };
    }
    if (/INSERT INTO runtime_audit_event/i.test(sql)) {
      const eventId = values[0];
      if (state.runtimeAudits.some((a) => a.event_id === eventId)) return { rows: [], rowCount: 0 };
      state.runtimeAudits.push({
        event_id: eventId,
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
      const eventId = values[0];
      if (state.erpAudits.some((r) => r.event_id === eventId)) return { rows: [], rowCount: 0 };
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
      const rows = state.erpAudits.filter((r) => r.chain_id === values[0]).sort((a, b) => a.sequence - b.sequence);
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

// ============================================================================
// 1. B2-1 Tool Gate Two-State (AUTHZ_DECISION_CACHE_MODE=off AND default on)
//    + >=2 distinct requestId new calls + 1 same requestId idempotent replay
// ============================================================================

test('M4-03 B2-1: tool actions (erp.tool.invoke / qms.tool.invoke) are NOT canonical cacheable actions', () => {
  assert.equal(actionEntry(ERP_TOOL_ACTION), null, 'erp.tool.invoke must not be in canonical Action registry');
  assert.equal(actionEntry(QMS_PERMISSION_REF), null, 'qms.tool.invoke must not be in canonical Action registry');
  const syntheticPermit = {
    effect: 'PERMIT',
    obligations: {
      approvalRequired: false,
      onlineRequired: false,
      leaseRequired: false,
      mfaRequired: false,
      auditProfile: 'metadata',
      redactionProfile: 'none',
    },
  };
  assert.equal(isCacheableDecision(syntheticPermit, { action: ERP_TOOL_ACTION, resource: 'erp-tool:erp.query_work_order', requestHash: 'sha256:' + 'a'.repeat(64) }), false);
  assert.equal(isCacheableDecision(syntheticPermit, { action: QMS_PERMISSION_REF, resource: `qms-tool:${QMS_TOOL_NAME}`, requestHash: 'sha256:' + 'a'.repeat(64) }), false);
});

for (const modeLabel of ['off', 'on']) {
  test(`M4-03 B2-1 [${modeLabel}]: QMS & ERP tool gates emit fresh Decision per requestId (no cache) and deduplicate same requestId via ON CONFLICT`, async () => {
    if (modeLabel === 'off') {
      process.env[DECISION_CACHE_MODE_ENV] = 'off';
      assert.equal(decisionCacheMode(), 'off');
      assert.equal(routeDecisionCacheForMode(), null);
    } else {
      // Default mode when unset is 'on'
      delete process.env[DECISION_CACHE_MODE_ENV];
      assert.equal(decisionCacheMode(), 'on');
      assert.ok(routeDecisionCacheForMode());
    }

    const db = createToolGateFakeDb();
    const erpAuditSink = createDbErpAuditSink(db);
    let nextReqId = 'req-init';
    const app = Fastify({ logger: false, genReqId: () => nextReqId });
    registerQmsMcpRoutes(app, db, {
      env: { ...process.env, QMS_DB_MODE: 'mock' },
      createRuntime: () => createQmsMcpRuntime({ db, adapter: createMockQmsAdapter(), env: { ...process.env, QMS_DB_MODE: 'mock' } }),
    });
    registerErpMcpRoutes(app, db, {
      env: { ...process.env, ERP_ADAPTER_MODE: 'mock', NODE_ENV: 'test' },
      nodeEnv: 'test',
      createRuntime: () => createErpMcpRuntime({ db, auditSink: erpAuditSink, env: { ...process.env, ERP_ADAPTER_MODE: 'mock', NODE_ENV: 'test' }, nodeEnv: 'test' }),
    });
    await app.ready();

    try {
      const rit = (await issueRuntimeIdentity(db, {
        kind: 'node',
        nodeId: NODE_ID,
        resourceId: RESOURCE_ID,
        requestedScope: ['qms.tool.invoke', 'erp.tool.invoke'],
        ttlSeconds: 300,
        env: process.env,
      })).token;

      const commonHeaders = {
        authorization: `Bearer ${rit}`,
        'content-type': 'application/json',
        [QMS_SESSION_ID_HEADER]: SESSION_ID,
        [QMS_TASK_ID_HEADER]: TASK_ID,
      };

      // --- QMS: 2 distinct requestId fresh invocations ---
      const qmsCalls = [`req-qms-${modeLabel}-1`, `req-qms-${modeLabel}-2`];
      const qmsPdpIds = [];
      const qmsRowIds = [];
      for (const rid of qmsCalls) {
        const beforeMatch = db.state.policyMatchReads;
        const beforeGrant = db.state.grantReads;
        const beforeDecs = db.state.decisions.length;
        nextReqId = rid;
        const resp = await app.inject({
          method: 'POST',
          url: QMS_MCP_HTTP_PATH,
          headers: commonHeaders,
          payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: QMS_TOOL_NAME, arguments: { productNo: 'P-QMS-1001' } } },
        });
        assert.equal(resp.statusCode, 200, resp.body);
        assert.equal(resp.json().result.isError, false, resp.body);
        assert.equal(db.state.decisions.length, beforeDecs + 1, `QMS new call ${rid} must append 1 Decision row`);
        assert.equal(db.state.policyMatchReads, beforeMatch + 1, `QMS new call ${rid} must execute fresh DB policy match`);
        assert.ok(db.state.grantReads > beforeGrant, `QMS new call ${rid} must read authoritative market_grant`);
        const row = db.state.decisions.at(-1);
        assert.match(row.id, /^ad_tool_[0-9a-f]{32}$/);
        assert.match(row.environment.pdpDecisionId, /^dec_/);
        assert.equal(row.environment.cacheHit, undefined, 'tool gate Decision must not use DecisionCache');
        assert.equal(row.environment.cacheKey, undefined, 'tool gate Decision must not carry cacheKey');
        qmsRowIds.push(row.id);
        qmsPdpIds.push(row.environment.pdpDecisionId);
      }
      assert.notEqual(qmsRowIds[0], qmsRowIds[1], 'distinct requestIds must produce distinct ad_tool_* rows');
      assert.notEqual(qmsPdpIds[0], qmsPdpIds[1], 'distinct requestIds must produce distinct PDP dec_* IDs');

      // --- QMS: 1 same-requestId idempotent replay ---
      const qmsReplayBeforeCount = db.state.decisions.length;
      const qmsFirstDecision = db.state.decisions[0];
      const qmsReplayResult = await recordToolDecision(db, {
        actor: { subjectId: NODE_ID, tenantId: TENANT, kind: 'node', roles: [] },
        toolName: QMS_TOOL_NAME,
        toolKind: 'read',
        action: QMS_PERMISSION_REF,
        resource: `qms-tool:${QMS_TOOL_NAME}`,
        effect: 'PERMIT',
        reasonCode: qmsFirstDecision.reason,
        requestId: qmsCalls[0],
        grantId: GRANT_ID,
        revocationEpoch: 1,
        pdpDecisionId: 'dec_replay_should_not_overwrite',
      });
      assert.equal(qmsReplayResult.inserted, false, 'QMS same-requestId replay must hit ON CONFLICT DO NOTHING (inserted=false)');
      assert.equal(qmsReplayResult.id, qmsRowIds[0]);
      assert.equal(db.state.decisions.length, qmsReplayBeforeCount, 'replay must not add a new Decision row');
      assert.equal(db.state.decisions[0].environment.pdpDecisionId, qmsPdpIds[0], 'historical Decision row must remain immutable');

      // --- ERP: 2 distinct requestId fresh invocations ---
      const erpCalls = [`req-erp-${modeLabel}-1`, `req-erp-${modeLabel}-2`];
      const erpPdpIds = [];
      const erpRowIds = [];
      for (const rid of erpCalls) {
        const beforeMatch = db.state.policyMatchReads;
        const beforeGrant = db.state.grantReads;
        const beforeDecs = db.state.decisions.length;
        nextReqId = rid;
        const resp = await app.inject({
          method: 'POST',
          url: ERP_MCP_HTTP_PATH,
          headers: {
            authorization: `Bearer ${rit}`,
            'content-type': 'application/json',
            [ERP_SESSION_ID_HEADER]: SESSION_ID,
            [ERP_TASK_ID_HEADER]: TASK_ID,
          },
          payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'erp.query_work_order', arguments: { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED } } },
        });
        assert.equal(resp.statusCode, 200, resp.body);
        assert.equal(resp.json().result.isError, false, resp.body);
        assert.equal(db.state.decisions.length, beforeDecs + 1, `ERP new call ${rid} must append 1 Decision row`);
        assert.equal(db.state.policyMatchReads, beforeMatch + 1, `ERP new call ${rid} must execute fresh DB policy match`);
        assert.ok(db.state.grantReads > beforeGrant, `ERP new call ${rid} must read authoritative market_grant`);
        const row = db.state.decisions.at(-1);
        assert.match(row.id, /^ad_erp_[0-9a-f]{32}$/);
        assert.match(row.environment.pdpDecisionId, /^dec_/);
        assert.equal(row.environment.cacheHit, undefined, 'ERP tool gate Decision must not use DecisionCache');
        assert.equal(row.environment.cacheKey, undefined, 'ERP tool gate Decision must not carry cacheKey');
        erpRowIds.push(row.id);
        erpPdpIds.push(row.environment.pdpDecisionId);
      }
      assert.notEqual(erpRowIds[0], erpRowIds[1], 'distinct requestIds must produce distinct ad_erp_* rows');
      assert.notEqual(erpPdpIds[0], erpPdpIds[1], 'distinct requestIds must produce distinct PDP dec_* IDs');
      assert.equal((await erpAuditSink.verifyChain()).valid, true);
      assert.deepEqual(db.state.erpAudits.map((r) => r.decision_id), erpPdpIds);

      // --- ERP: 1 same-requestId idempotent replay ---
      const erpReplayBeforeCount = db.state.decisions.length;
      const erpFirstDecision = db.state.decisions.find((d) => d.id === erpRowIds[0]);
      const erpReplayResult = await recordErpDecision(db, {
        actor: { subjectId: NODE_ID, tenantId: TENANT, kind: 'node', roles: [] },
        toolName: 'erp.query_work_order',
        toolKind: 'read',
        effect: 'PERMIT',
        reasonCode: erpFirstDecision.reason,
        requestId: erpCalls[0],
        grantId: GRANT_ID,
        revocationEpoch: 1,
        decisionId: 'dec_erp_replay_should_not_overwrite',
      });
      assert.equal(erpReplayResult.inserted, false, 'ERP same-requestId replay must hit ON CONFLICT DO NOTHING (inserted=false)');
      assert.equal(erpReplayResult.id, erpRowIds[0]);
      assert.equal(db.state.decisions.length, erpReplayBeforeCount, 'ERP replay must not add a new Decision row');
      assert.equal(erpFirstDecision.environment.pdpDecisionId, erpPdpIds[0], 'historical ERP Decision row must remain immutable');
    } finally {
      await app.close();
    }
  });
}

// ============================================================================
// 2. B2-2 / B2-3 / B2-4 Route PEP Cache Two-State & Invalidation Specialty
// ============================================================================

function makeRouteCachePool(initialPolicies = [...READ_POLICY], initialGrant = null) {
  const state = {
    policies: [...initialPolicies],
    grant: initialGrant ? { ...initialGrant } : null,
    policySnapshotQueries: 0,
    policyMatchQueries: 0,
    grantQueries: 0,
    decisions: [],
  };
  const query = async (sql, args = []) => {
    const s = String(sql).replace(/\s+/g, ' ').trim();
    if (s.startsWith('INSERT INTO authz_log')) return { rows: [] };
    if (s.startsWith('INSERT INTO authorization_decisions')) {
      state.decisions.push({
        id: args[0],
        decision: args[6],
        reason: args[7],
        environment: JSON.parse(args[4]),
      });
      return { rows: [] };
    }
    if (/FROM market_grant WHERE grant_id=\$1/i.test(s)) {
      state.grantQueries += 1;
      return { rows: state.grant && state.grant.grant_id === args[0] ? [{ ...state.grant }] : [] };
    }
    if (/FROM policy\s+ORDER BY id/i.test(s)) {
      state.policySnapshotQueries += 1;
      return { rows: state.policies.map((r) => ({ ...r })) };
    }
    if (/FROM policy\b/i.test(s)) {
      state.policyMatchQueries += 1;
      const [subjects, resource, action, scope] = args;
      const matched = state.policies
        .filter((row) => {
          if (!subjects.includes(row.subject)) return false;
          const pattern = String(row.resource ?? '*').replace(/\*/g, '%');
          const regex = new RegExp(`^${pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*')}$`);
          if (!regex.test(String(resource))) return false;
          if (row.action !== '*' && row.action !== action) return false;
          return row.data_scope == null || row.data_scope === '*' || row.data_scope === scope;
        })
        .map((row, idx) => ({ id: row.id ?? idx + 1, effect: row.effect, data_scope: row.data_scope ?? null }));
      return { rows: matched };
    }
    throw new Error(`unexpected query: ${s}`);
  };
  return { state, query, connect: async () => ({ query, release: () => {} }) };
}

test('M4-03 B2-2 Route PEP [off vs on]: off never caches; on hits R1 read, re-signs decisionId, invalidates on policyDigest, Grant revocation/epoch, TTL, and explicit invalidation', async () => {
  // --- Part A: AUTHZ_DECISION_CACHE_MODE=off ---
  process.env[DECISION_CACHE_MODE_ENV] = 'off';
  resetRouteDecisionCache();
  {
    const pool = makeRouteCachePool();
    const app = Fastify({ logger: false });
    app.addHook('onRequest', async (req) => { req.auth = ALICE; });
    registerRoutePep(app, pool);
    app.get('/roles/:user', async (req) => ({ ok: true, user: req.params.user }));
    await app.ready();
    try {
      const r1 = await app.inject({ method: 'GET', url: '/roles/alice' });
      const r2 = await app.inject({ method: 'GET', url: '/roles/alice' });
      assert.equal(r1.statusCode, 200);
      assert.equal(r2.statusCode, 200);
      assert.equal(pool.state.decisions.length, 2);
      assert.equal(pool.state.policyMatchQueries, 2, 'off mode must hit DB policy match every time');
      for (const row of pool.state.decisions) {
        assert.equal(row.environment.cacheHit, false);
        assert.equal(row.environment.cacheKey, null);
      }
      assert.notEqual(pool.state.decisions[0].id, pool.state.decisions[1].id);
    } finally {
      await app.close();
    }
  }

  // --- Part B: AUTHZ_DECISION_CACHE_MODE=on (default) + policyVersion/policyDigest + Grant revocation/epoch invalidation ---
  delete process.env[DECISION_CACHE_MODE_ENV];
  resetRouteDecisionCache();
  {
    const grantRow = {
      grant_id: GRANT_ID,
      tenant_id: TENANT,
      status: 'ACTIVE',
      subject_type: 'ORG_POSITION',
      subject_json: { orgPositionIds: [ORG_POSITION] },
      release_id: 'rel.m403.001',
      release_content_digest: digestContent({ rel: 1 }),
      effective_at: pastIso(),
      expires_at: futureIso(),
      revocation_epoch: 1,
      revision: 1,
    };
    const pool = makeRouteCachePool([...READ_POLICY], grantRow);
    process.env[PEP_ENFORCE_ROUTES_ENV] = 'roles.read';
    const app = Fastify({ logger: false });
    app.addHook('onRequest', async (req) => { req.auth = ALICE; });
    registerRoutePep(app, pool, { grantIdOf: () => GRANT_ID });
    app.get('/roles/:user', async (req) => ({ ok: true, user: req.params.user }));
    await app.ready();
    try {
      // 1) First request -> miss + store
      const first = await app.inject({ method: 'GET', url: '/roles/alice' });
      assert.equal(first.statusCode, 200);
      assert.equal(pool.state.decisions[0].environment.cacheHit, false);
      assert.match(pool.state.decisions[0].environment.cacheKey, /^dc_/);
      assert.equal(pool.state.policyMatchQueries, 1);

      // 2) Second request -> cache hit with fresh re-signed decisionId; policy match skipped; grant still read authoritatively
      const second = await app.inject({ method: 'GET', url: '/roles/alice' });
      assert.equal(second.statusCode, 200);
      assert.equal(pool.state.decisions[1].environment.cacheHit, true);
      assert.equal(pool.state.decisions[1].environment.cacheKey, pool.state.decisions[0].environment.cacheKey);
      assert.notEqual(pool.state.decisions[1].id, pool.state.decisions[0].id, 'cache hit must re-sign decisionId');
      assert.equal(pool.state.policyMatchQueries, 1, 'cache hit skips DB policy match');
      assert.equal(pool.state.policySnapshotQueries, 2, 'cache hit still loads policy snapshot');
      assert.equal(pool.state.grantQueries, 2, 'authoritative market_grant must be read before cache lookup');

      // 3) policyVersion/policyDigest change -> immediate miss + fresh DB policy match
      pool.state.policies.push({ id: 2, subject: 'other-role', resource: 'other:*', action: '*', data_scope: null, effect: 'deny' });
      const afterPolicyChange = await app.inject({ method: 'GET', url: '/roles/alice' });
      assert.equal(afterPolicyChange.statusCode, 200);
      assert.equal(pool.state.decisions[2].environment.cacheHit, false, 'policyDigest/policyVersion change must miss cache');
      assert.notEqual(pool.state.decisions[2].environment.cacheKey, pool.state.decisions[0].environment.cacheKey);
      assert.equal(pool.state.policyMatchQueries, 2);

      // 4) Explicit invalidateGrant clears ALL Grant entries (both old & new policyDigest keys) immediately
      const cache = routeDecisionCacheForMode();
      assert.equal(cache.invalidateGrant(GRANT_ID, TENANT), 2, 'invalidates both pre- and post-policyDigest entries for this grant');
      const afterInvalidateGrant = await app.inject({ method: 'GET', url: '/roles/alice' });
      assert.equal(afterInvalidateGrant.statusCode, 200);
      assert.equal(pool.state.decisions[3].environment.cacheHit, false, 'invalidateGrant must force re-evaluation');
      assert.equal(pool.state.policyMatchQueries, 3);

      // 5) Grant revocation + epoch bump (1 -> 2): old ALLOW NEVER replayed; fresh DENY/STOP issued
      pool.state.grant.status = 'REVOKED';
      pool.state.grant.revocation_epoch = 2;
      pool.state.grant.revision = 2;
      const afterRevoke = await app.inject({ method: 'GET', url: '/roles/alice' });
      assert.equal(afterRevoke.statusCode, 403, afterRevoke.body);
      const revokeDec = pool.state.decisions[4];
      assert.equal(revokeDec.decision, 'DENY');
      assert.equal(revokeDec.reason, 'GRANT_REVOKED');
      assert.equal(revokeDec.environment.policyId, 'pol.grant.revoked.stop');
      assert.equal(revokeDec.environment.revocationEpoch, 2);
      assert.equal(revokeDec.environment.cacheHit, false);
      assert.equal(revokeDec.environment.cacheKey, null, 'DENY must never be cached');
    } finally {
      await app.close();
    }
  }

  // --- Part C: TTL expiry + invalidateSubject / invalidateTenant / invalidateAll + B2-3 never-cache ---
  {
    let clock = 2_000_000;
    const cache = new DecisionCache({ ttlMs: 5_000, now: () => clock });
    const pool = makeRouteCachePool([
      ...READ_POLICY,
      { id: 3, subject: 'operator', resource: 'knowledge:*', action: 'kcx.knowledgeraw.read', data_scope: null, effect: 'allow' },
    ]);
    const principal = buildPrincipal(ALICE);
    const readInput = { action: 'sec.membership.read', resource: 'user:alice', requestHash: 'sha256:' + 'c'.repeat(64), selectedTenantId: TENANT };

    const d1 = await evaluateDecision(pool, principal, readInput, { cache });
    assert.equal(d1.cache.hit, false);
    clock += 4_999;
    const d2 = await evaluateDecision(pool, principal, readInput, { cache });
    assert.equal(d2.cache.hit, true);
    clock += 2; // > 5000ms TTL
    const d3 = await evaluateDecision(pool, principal, readInput, { cache });
    assert.equal(d3.cache.hit, false, 'TTL expiry must miss cache');
    assert.equal(pool.state.policyMatchQueries, 2);

    // invalidateSubject & invalidateTenant & invalidateAll
    assert.equal(cache.invalidateSubject('alice'), 1);
    const d4 = await evaluateDecision(pool, principal, readInput, { cache });
    assert.equal(d4.cache.hit, false);
    assert.equal(cache.invalidateTenant(TENANT), 1);
    const d5 = await evaluateDecision(pool, principal, readInput, { cache });
    assert.equal(d5.cache.hit, false);
    cache.invalidateAll();
    const d6 = await evaluateDecision(pool, principal, readInput, { cache });
    assert.equal(d6.cache.hit, false);

    // B2-3: R3 / DENY / wildcard list never cached
    const r3 = await evaluateDecision(pool, principal, { action: 'kcx.knowledgeraw.read', resource: 'knowledge:doc-1', requestHash: 'sha256:' + 'd'.repeat(64), selectedTenantId: TENANT }, { cache });
    assert.equal(r3.decision.effect, 'PERMIT');
    assert.equal(r3.decision.cacheKey, null, 'R3 must never cache');
    const wildcardList = await evaluateDecision(pool, principal, { action: 'sec.membership.read', resource: 'user:*', requestHash: 'sha256:' + 'e'.repeat(64), selectedTenantId: TENANT }, { cache });
    assert.equal(wildcardList.decision.cacheKey, null, 'wildcard/list must never cache');
  }
});
