// EAAGP-P1E305-OBSERVABILITY / OBS-3（task-22）：租户级会话可观测性只读接口测试。
//
// 真实性边界：
//   - embedded-postgres 真实实例 + `governance/db/migrations.mjs` 全量迁移（含 v51 的 4 个 runtime session 列）；
//   - Fastify 真实路由 `registerSessionObservability`；身份用 HTTP 头注入（生产为 SSO/JWT；
//     全局 onRequest 在 index.ts 完成 token 校验，本测试只覆盖路由自身的人类/租户校验口径）；
//   - `market_session*` / `market_ready_evidence` / `task_run` 夹具为直接 DB 写入；
//     Ready 证据的 `loadReport` 结构对齐 node-agent 真实产物（含节点本地 `path`，仅作证据附注）；
//   - 不跑真机 DSH、不读节点文件（真实 curl 部署验证由 Manager 执行，NOT RUN）。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import EmbeddedPostgres, { freePort } from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerSessionObservability, SESSION_OBSERVABILITY_PATHS } from '../src/delivery/session-observability.ts';
import { findRouteSecurity } from '../src/route-security.ts';
import { PEP_ENFORCE_ROUTES_ENV, PEP_MODE_ENV, PEP_SHADOW_ROUTES_ENV, registerRoutePep } from '../src/pep.ts';

const DB_USER = 'mfg';
const DB_PASS = 'mfg';
const TENANT_A = 'tenant-a';
const TENANT_B = 'tenant-b';
const NODE_A = 'node-a';
const INST_A = 'dsh-a';
const RES_A = 'dshres.tenant-a.node-a.dsh-a';

const SES_FULL = 'ses.obs.full';
const SES_LEGACY = 'ses.obs.legacy';
const SES_NOTASK = 'ses.obs.notask';
const SES_EDGE = 'ses.obs.edge';
const SES_B = 'ses.obs.b';
const LEASE_FULL = 'lease.obs.full';
const LEASE_LEGACY = 'lease.obs.legacy';
const LEASE_NOTASK = 'lease.obs.notask';
const LEASE_EDGE = 'lease.obs.edge';
const MANIFEST_ID = 'sm.obs.full';
const RELEASE_ID = 'rel.obs.1';
const ARTIFACT_ID = 'ba.obs.1';
const ROLE_ID = 'role.quality-analysis';
const ROLE_PACKAGE_ID = 'rp.quality@1.2.0';
const GRANT_ID = 'grant.obs.1';
const TR_FULL = 'run.obs.full.1';
const TR_LEGACY = 'run.obs.legacy.1';
const TR_UNBOUND = 'run.obs.unbound.1';
const RUNTIME_REF = 'dsh.runtime.ses.obs.full';
const NODE_LOCAL_PATH = 'C:\\eaagp-node\\sessions\\ses.obs.full\\skill.md';

// ---- OBS-6 / QA N-1 & N-6 夹具：节点路径脱敏 + 截断上限 ----
const TR_EDGE = 'run.obs.edge.1';
const EDGE_TASK_COUNT = 21; // > MAX_TASKS(20)，触发 tasks[] 截断
const EDGE_TOOL_CALL_COUNT = 104; // > TOOL_CALL_LIMIT(100)，触发 toolCalls 截断
const NODE_ARTIFACT_PATH =
  'C:\\eaagp\\node-agent\\artifacts\\dsh.win.1\\sessions\\ses.obs.edge\\artifacts\\SKILL.skill.e37.01@1.0.0';
const POSIX_SECRET_PATH = '/opt/eaagp/secrets/tenant.key';
const SAFE_URL = 'https://example.com/a/b';

// ---- OBS-10（task-38）夹具：生产真实泄露串（正斜杠盘符 markdown 链接）+ UNC / file:// ----
const TR_OBS10 = 'run.obs.obs10.1';
const LEAK_MARKDOWN_LINK = '[node-agent.mjs:1053](C:/eaagp/node-agent/node-agent.mjs#L1053)';
const LEAK_PLAIN_SLASH_PATH = 'C:/eaagp/node-agent/plain.mjs';
const LEAK_FILE_URL = 'file:///C:/eaagp/node-agent/x';
const LEAK_UNC_BACKSLASH = '\\\\fileserver\\share\\a'; // 实际字符：\\fileserver\share\a（JSON 存储后为 4 个前导反斜杠）
const LEAK_UNC_FORWARD = '//fileserver/share/a';
const OBS10_RELATIVE = './cache/keep.txt';

// ---- OBS-11（task-39）/ QA N-9：含空格路径必须在真正分隔符处才停止（不再空格截断）----
const TR_OBS11 = 'run.obs.obs11.1';
// QA 实测真实串（会话 ses.1795419323502.45c89a4e）。
const LEAK_PROGRAM_FILES_PATH =
  'C:\\Program Files\\DeepSeek Harness\\resources\\runtime\\cli\\bin\\dsh.cmd';
const LEAK_WORK_DIR_PATH = 'E:\\work dir\\dsh';
const SAFE_SPACED_URL = 'https://example.com/a b';

const D = (char) => `sha256:${char.repeat(64)}`;
const isoAgo = (minutes) => new Date(Date.now() - minutes * 60_000);
const isoIn = (minutes) => new Date(Date.now() + minutes * 60_000);

let epg;
let pool;
let app;
let dataDir;
let database;
let port;



const userA = { 'x-principal': 'u.admin.a', 'x-tenants': TENANT_A, 'x-roles': 'admin' };
const userB = { 'x-principal': 'u.admin.b', 'x-tenants': TENANT_B, 'x-roles': 'admin' };

const sessionsUrl = (tenantId) => `/api/v1/tenants/${tenantId}/sessions`;
const detailUrl = (tenantId, sessionId) => `/api/v1/tenants/${tenantId}/sessions/${sessionId}`;

const getJson = async (url, headers = userA) => {
  const response = await app.inject({ method: 'GET', url, headers });
  return { status: response.statusCode, body: response.json() };
};

async function migrate(client) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await client.query(statement);
    }
  }
}

async function insertSession(client, {
  sessionId, tenantId = TENANT_A, status = 'READY', grantId = GRANT_ID, releaseId = RELEASE_ID,
  resourceId = RES_A, sessionManifestId, manifestDigest, leaseId, createdAt = isoAgo(10), updatedAt = isoAgo(9),
}) {
  await client.query(
    `INSERT INTO market_session
       (session_id,tenant_id,status,principal_user_id,org_position_id,listing_id,grant_id,release_id,
        release_manifest_id,release_manifest_digest,resolved_version,runtime_requirements,resource_id,
        resource_tenant_id,attestation_digest,purpose,idempotency_key,create_request_digest,
        session_manifest_id,manifest_digest,lease_id,revocation_epoch,created_at,updated_at,expires_at)
     VALUES ($1,$2,$3,'u.owner','pos.quality.analyst','listing.obs.1',$4,$5,
        'rm.obs.1',$6,'{"releaseId":"rel.obs.1","revision":"1.2"}'::jsonb,'{}'::jsonb,$7,
        $2,$8,'observability fixture',$9,$10,$11,$12,$13,1,$14,$15,$16)`,
    [
      sessionId, tenantId, status, grantId, releaseId, D('6'), resourceId, D('f'),
      `idem.${sessionId}`, D('5'), sessionManifestId, manifestDigest, leaseId, createdAt, updatedAt, isoIn(10),
    ],
  );
}

async function insertLease(client, { leaseId, sessionId, tenantId = TENANT_A, status = 'ACTIVE', nonce, generation = 1 }) {
  await client.query(
    `INSERT INTO market_lease
       (lease_id,tenant_id,session_id,session_manifest_digest,resource_id,sequence,nonce,status,
        revocation_epoch,ttl_seconds,issued_at,expires_at,renew_after,signing_key_id,lease,lease_generation)
     VALUES ($1,$2,$3,$4,$5,1,$6,$7,1,300,$8,$9,$10,'key.session-lease.test',
        '{"schemaVersion":"eaagp.session-lease/v1","fixture":true}'::jsonb,$11)`,
    [leaseId, tenantId, sessionId, D('9'), RES_A, nonce, status, isoAgo(9), isoIn(10), isoAgo(8), generation],
  );
}

function manifestFixture(issuedAt) {
  const body = {
    schemaVersion: 'eaagp.session-manifest/v1',
    sessionManifestId: MANIFEST_ID,
    sessionId: SES_FULL,
    tenantId: TENANT_A,
    principal: { userId: 'u.owner', orgPositionIds: ['pos.quality.analyst'], subjectType: 'ORG_POSITION' },
    resource: { resourceId: RES_A, attestationDigest: D('f'), runtimeVersion: '0.2.1-rc.3' },
    roleId: ROLE_ID,
    roleRevision: '1.2',
    releaseId: RELEASE_ID,
    releaseManifestId: 'rm.obs.1',
    releaseManifestDigest: D('6'),
    resolvedVersion: { releaseId: RELEASE_ID, revision: '1.2', digest: D('d'), reason: 'GRANT_PINNED' },
    entries: [{
      type: 'SKILL', ref: 'skill.quality.analysis', version: '1.0.0', digest: D('e'),
      mandatory: true, delivery: 'ARTIFACT', metadata: { contentDigest: D('e') },
    }],
    authorization: {
      grantId: GRANT_ID,
      grantDigest: D('8'),
      allowedCapabilities: {
        skills: ['skill.quality.analysis@1.0.0'],
        tools: ['tool.mes.read_workorder@2.0.0'],
        contexts: ['ctx.workorder'],
        dataScopes: ['QMS-READ'],
      },
      policyVersion: 'pol.quality.v3',
      toolExecutionModes: ['GATEWAY', 'CONNECTOR'],
      dataFlowPolicy: { mode: 'DENY_BY_DEFAULT', rulesRef: 'dfp.quality' },
      offlinePolicy: { mode: 'ENFORCE' },
    },
    runtimeConfig: {},
    lease: {
      leaseId: LEASE_FULL, issuedAt: isoAgo(9).toISOString(), expiresAt: isoIn(10).toISOString(),
      renewAfter: isoAgo(8).toISOString(), nonce: 'nonce.obs.full', audience: RES_A, sequence: 1,
    },
    revocationEpoch: 1,
    createdAt: issuedAt.toISOString(),
    signingKeyId: 'key.session-manifest.test',
  };
  return {
    ...body,
    contentDigest: D('9'),
    signature: { algorithm: 'ed25519', keyId: 'key.session-manifest.test', value: 'test-signature' },
  };
}

function fullEvents() {
  return [
    { sessionId: TR_FULL, event: { type: 'turn/start', data: { turn: 1 } } },
    {
      sessionId: TR_FULL,
      event: {
        type: 'assistant/message',
        data: { message: { id: 'msg.1', content: [{ type: 'text', text: "I'll load the requested skill first." }] } },
      },
    },
    {
      sessionId: TR_FULL,
      event: {
        type: 'tool/call',
        data: {
          callId: 'call.1', name: 'mcp__mes__read_workorder',
          arguments: { workorderId: 'WO-001', token: 'super-secret-token-value' },
        },
      },
    },
    {
      sessionId: TR_FULL,
      event: {
        type: 'tool/result',
        data: {
          callId: 'call.1', name: 'mcp__mes__read_workorder',
          message: { content: [{ type: 'text', text: '{"workorder":"WO-001","status":"OPEN"}' }] },
        },
      },
    },
    {
      sessionId: TR_FULL,
      event: {
        type: 'assistant/message',
        data: { message: { id: 'msg.2', content: [{ type: 'text', text: '{"ok":"e3-7-pass"}' }] } },
      },
    },
    { sessionId: TR_FULL, event: { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } } },
  ];
}

function edgeEvents() {
  const events = [
    {
      sessionId: TR_EDGE,
      event: {
        type: 'tool/call',
        data: {
          callId: 'call.edge.path',
          name: 'fs.read',
          // 对象参数经 JSON 序列化后路径为转义形式 `C:\\eaagp\\...`。
          arguments: { file_path: NODE_ARTIFACT_PATH, note: 'relative ./cache/keep.txt', endpoint: SAFE_URL },
        },
      },
    },
    {
      sessionId: TR_EDGE,
      event: {
        type: 'tool/result',
        data: {
          callId: 'call.edge.path',
          name: 'fs.read',
          message: {
            content: [{
              type: 'text',
              text: `<path>${NODE_ARTIFACT_PATH}</path><key>${POSIX_SECRET_PATH}</key><doc>${SAFE_URL}</doc>`,
            }],
          },
        },
      },
    },
    {
      sessionId: TR_EDGE,
      event: {
        type: 'assistant/message',
        data: {
          message: {
            id: 'msg.edge',
            content: [{
              type: 'text',
              text: `Wrote ${NODE_ARTIFACT_PATH}; fetched ${SAFE_URL}; relative ./out/result.json`,
            }],
          },
        },
      },
    },
  ];
  // 超过 100 条 tool/call，验证 toolCalls 截断时回传 truncated。
  for (let index = 0; index < EDGE_TOOL_CALL_COUNT - 1; index += 1) {
    events.push({
      sessionId: TR_EDGE,
      event: {
        type: 'tool/call',
        data: { callId: `call.edge.${index}`, name: 'noop', arguments: { index } },
      },
    });
  }
  return events;
}

function obs10Events() {
  return [
    {
      sessionId: TR_OBS10,
      event: {
        type: 'tool/call',
        data: {
          callId: 'call.obs10.link',
          name: 'fs.read',
          arguments: {
            link: LEAK_MARKDOWN_LINK,
            file: LEAK_FILE_URL,
            unc: LEAK_UNC_BACKSLASH,
            doc: SAFE_URL,
            relative: OBS10_RELATIVE,
          },
        },
      },
    },
    {
      sessionId: TR_OBS10,
      event: {
        type: 'tool/result',
        data: {
          callId: 'call.obs10.link',
          name: 'fs.read',
          message: {
            content: [{
              type: 'text',
              text: `<link>${LEAK_MARKDOWN_LINK}</link><file>${LEAK_FILE_URL}</file>`
                + `<unc>${LEAK_UNC_BACKSLASH}</unc><uncfwd>${LEAK_UNC_FORWARD}</uncfwd>`
                + `<plain>${LEAK_PLAIN_SLASH_PATH}|tail</plain><doc>${SAFE_URL}</doc><rel>${OBS10_RELATIVE}</rel>`,
            }],
          },
        },
      },
    },
    {
      sessionId: TR_OBS10,
      event: {
        type: 'assistant/message',
        data: {
          message: {
            id: 'msg.obs10',
            content: [{
              type: 'text',
              text: `Read ${LEAK_MARKDOWN_LINK}; file ${LEAK_FILE_URL}; unc ${LEAK_UNC_BACKSLASH}; `
                + `fwd ${LEAK_UNC_FORWARD}; url ${SAFE_URL}; rel ${OBS10_RELATIVE}`,
            }],
          },
        },
      },
    },
  ];
}

function obs11Events() {
  return [
    {
      sessionId: TR_OBS11,
      event: {
        type: 'tool/call',
        data: {
          callId: 'call.obs11.spaces',
          name: 'fs.read',
          arguments: {
            bin: LEAK_PROGRAM_FILES_PATH,
            workdir: LEAK_WORK_DIR_PATH,
            doc: SAFE_SPACED_URL,
            note: OBS10_RELATIVE,
          },
        },
      },
    },
    {
      sessionId: TR_OBS11,
      event: {
        type: 'tool/result',
        data: {
          callId: 'call.obs11.spaces',
          name: 'fs.read',
          message: {
            content: [{
              type: 'text',
              text: `<bin>${LEAK_PROGRAM_FILES_PATH}</bin><cwd>${LEAK_WORK_DIR_PATH}</cwd>`
                + `<doc>${SAFE_SPACED_URL}</doc><rel>${OBS10_RELATIVE}</rel>`,
            }],
          },
        },
      },
    },
    {
      sessionId: TR_OBS11,
      event: {
        type: 'assistant/message',
        data: {
          message: {
            id: 'msg.obs11',
            content: [{
              type: 'text',
              text: `Read file ${LEAK_PROGRAM_FILES_PATH}; cwd ${LEAK_WORK_DIR_PATH}; `
                + `doc ${SAFE_SPACED_URL}; rel ${OBS10_RELATIVE}`,
            }],
          },
        },
      },
    },
  ];
}

async function seed(client) {
  // ---- 租户 A：节点 / 实例 / 资源 ----
  await client.query(`INSERT INTO node (id, name, tenant_id, status, last_seen) VALUES ($1,$1,$2,'registered',now())`, [NODE_A, TENANT_A]);
  await client.query(
    `INSERT INTO runtime_instance
       (id,node_id,runtime_type,runtime_version,desired_release_id,observed_artifact_id,observed_digest,
        status,accept_new_tasks,last_heartbeat)
     VALUES ($1,$2,'dsh','0.2.1-rc.3',$3,$4,$5,'ready',true,now())`,
    [INST_A, NODE_A, RELEASE_ID, ARTIFACT_ID, D('c')],
  );
  await client.query(
    `INSERT INTO flt_dsh_resource
       (resource_id,tenant_id,node_id,runtime_instance_id,display_name,registration_status,tenant_binding,
        node_public_key,attestation_digest,attestation_state,attested_at,attestation_expires_at,
        last_seen,last_heartbeat_at)
     VALUES ($1,$2,$3,$4,'OBS node','REGISTERED',$2,'test-public-key',$5,'VALID',
        now() - interval '1 hour', now() + interval '10 hours', now(), now())`,
    [RES_A, TENANT_A, NODE_A, INST_A, D('f')],
  );

  // ---- 租户 A：Role → RolePackage → BuildArtifact → PackageRelease ----
  await client.query(
    `INSERT INTO role_definition (id,name,tenant_id,status) VALUES ($1,'质量异常分析岗',$2,'active')`,
    [ROLE_ID, TENANT_A],
  );
  await client.query(
    `INSERT INTO role_package (id,role_id,version_label,assets,policies,content_digest)
     VALUES ($1,$2,'1.2','{}'::jsonb,'{}'::jsonb,$3)`,
    [ROLE_PACKAGE_ID, ROLE_ID, D('b')],
  );
  await client.query(
    `INSERT INTO build_artifact
       (id,role_package_id,runtime_type,runtime_version,compiler_version,content_digest)
     VALUES ($1,$2,'dsh','0.2.1-rc.3','eaagp-compiler/0.4.0',$3)`,
    [ARTIFACT_ID, ROLE_PACKAGE_ID, D('c')],
  );
  await client.query(
    `INSERT INTO package_release (id,artifact_id,content_digest,status) VALUES ($1,$2,$3,'ACTIVE')`,
    [RELEASE_ID, ARTIFACT_ID, D('d')],
  );
  await client.query(
    `INSERT INTO runtime_assignments
       (id,runtime_instance_id,role_id,desired_release_id,observed_artifact_id,observed_digest,
        state,accept_new_tasks,observed_accept_new_tasks,last_heartbeat,
        grant_id,grant_revision_at_create,grant_epoch_at_create,release_id,release_content_digest,tenant_id,
        subject_type,subject_id,subject_digest,scope_digest,observed_grant_status,observed_grant_epoch)
     VALUES ('asg.obs.1',$1,$2,$3,$4,$5,'ready',true,true,now(),
        'grant.fx.asg.obs.1',1,1,$3,$6,$7,
        'ORG_POSITION','pos.fx.a','sha256:${'9'.repeat(64)}','sha256:${'8'.repeat(64)}','ACTIVE',1)`,
    [INST_A, ROLE_ID, RELEASE_ID, ARTIFACT_ID, D('c'), D('d'), TENANT_A],
  );

  // ---- 租户 A：AssetVersion + Capability Plugin 依赖 ----
  for (const [assetId, kind, name, version, digest, evalStatus] of [
    ['skill.quality.analysis', 'SKILL', '质量异常分析 Skill', '1.0.0', D('e'), 'passed'],
    ['tool.mes.read_workorder', 'TOOL', 'MES 工单读取工具', '2.0.0', D('g'), 'passed'],
  ]) {
    await client.query(
      `INSERT INTO asset_definition (id,kind,name,tenant_id,status) VALUES ($1,$2,$3,$4,'active')`,
      [assetId, kind, name, TENANT_A],
    );
    await client.query(
      `INSERT INTO asset_version (id,asset_id,version,content_digest,eval_status)
       VALUES ($1,$2,$3,$4,$5)`,
      [`${assetId}@${version}`, assetId, version, digest, evalStatus],
    );
  }
  await client.query(
    `INSERT INTO role_package_assets (role_package_id,asset_version_id,usage_type) VALUES
       ($1,'skill.quality.analysis@1.0.0','skills'),($1,'tool.mes.read_workorder@2.0.0','tools')`,
    [ROLE_PACKAGE_ID],
  );
  await client.query(
    `INSERT INTO asset_dependencies
       (dependency_id,tenant_id,source_version_id,target_version_id,relation_type,required)
     VALUES ('dep.obs.1',$1,'skill.quality.analysis@1.0.0','tool.mes.read_workorder@2.0.0','REQUIRES',true)`,
    [TENANT_A],
  );

  // ---- 租户 A：UsageGrant（授权快照来源）----
  await client.query(
    `INSERT INTO market_grant
       (grant_id,tenant_id,status,subject_json,subject_digest,listing_id,revision_no,revision_digest,
        role_package_id,package_digest,release_id,release_content_digest,allowed_capabilities,
        capability_digest,environment_constraints,approval_id,approval_payload_hash,requested_by,
        purpose,idempotency_key,create_request_digest)
     VALUES ($1,$2,'ACTIVE','{"positionId":"pos.quality.analyst"}'::jsonb,$3,'listing.obs.1','1',$4,
        $5,$6,$7,$8,
        '{"skills":["skill.quality.analysis@1.0.0"],"tools":["tool.mes.read_workorder@2.0.0"],"contexts":["ctx.workorder"],"dataScopes":["QMS-READ"]}'::jsonb,
        $9,'{"network":"intranet"}'::jsonb,'apr.obs.1',$10,'{"userId":"u.owner"}'::jsonb,
        'observability fixture','idem.grant.obs',$11)`,
    [GRANT_ID, TENANT_A, D('1'), D('2'), ROLE_PACKAGE_ID, D('b'), RELEASE_ID, D('d'), D('3'), D('4'), D('5')],
  );

  // ---- 会话 + Lease（FULL / LEGACY / NOTASK / tenant-b）----
  await insertSession(client, {
    sessionId: SES_FULL, sessionManifestId: MANIFEST_ID, manifestDigest: D('9'), leaseId: LEASE_FULL,
    createdAt: isoAgo(10), updatedAt: isoAgo(9),
  });
  await insertSession(client, {
    sessionId: SES_LEGACY, grantId: 'grant.obs.missing',
    sessionManifestId: 'sm.obs.legacy', manifestDigest: D('l'), leaseId: LEASE_LEGACY,
    createdAt: isoAgo(20), updatedAt: isoAgo(19),
  });
  await insertSession(client, {
    sessionId: SES_NOTASK, sessionManifestId: 'sm.obs.notask', manifestDigest: D('n'), leaseId: LEASE_NOTASK,
    createdAt: isoAgo(30), updatedAt: isoAgo(29),
  });
  // OBS-6 夹具：21 个任务（触发 tasks 截断）+ 含节点路径/超 100 toolCalls 的执行证据 + 已落库 PDP 决策。
  await insertSession(client, {
    sessionId: SES_EDGE, sessionManifestId: 'sm.obs.edge', manifestDigest: D('0'), leaseId: LEASE_EDGE,
    createdAt: isoAgo(2), updatedAt: isoAgo(1),
  });
  await insertSession(client, {
    sessionId: SES_B, tenantId: TENANT_B, grantId: 'grant.obs.b', releaseId: 'rel.obs.b',
    resourceId: 'dshres.tenant-b.node-b.dsh-b', sessionManifestId: 'sm.obs.b', manifestDigest: D('b'),
    leaseId: 'lease.obs.b', createdAt: isoAgo(5), updatedAt: isoAgo(5),
  });
  await insertLease(client, { leaseId: LEASE_FULL, sessionId: SES_FULL, nonce: 'nonce.obs.full' });
  await insertLease(client, { leaseId: LEASE_LEGACY, sessionId: SES_LEGACY, nonce: 'nonce.obs.legacy' });
  await insertLease(client, { leaseId: LEASE_NOTASK, sessionId: SES_NOTASK, nonce: 'nonce.obs.notask' });
  await insertLease(client, { leaseId: LEASE_EDGE, sessionId: SES_EDGE, nonce: 'nonce.obs.edge' });

  // ---- SessionManifest（仅 FULL）：完整内容 + digest 与库一致 ----
  const issuedAt = isoAgo(9);
  const manifest = manifestFixture(issuedAt);
  await client.query(
    `INSERT INTO market_session_manifest
       (session_manifest_id,tenant_id,session_id,digest,schema_version,status,manifest,signing_key_id,issued_at)
     VALUES ($1,$2,$3,$4,'eaagp.session-manifest/v1','ACTIVE',$5,'key.session-manifest.test',$6)`,
    [MANIFEST_ID, TENANT_A, SES_FULL, D('9'), JSON.stringify(manifest), issuedAt],
  );

  // ---- Ready 证据（仅 FULL）：生产 shape = evidence.loadReport + evidence.loaded ----
  const loadReport = {
    status: 'READY',
    loaded: [
      {
        type: 'SKILL', ref: 'skill.quality.analysis', version: '1.0.0', status: 'LOADED',
        materialized: true, contentDigest: D('e'), digest: D('e'), path: NODE_LOCAL_PATH,
      },
      {
        type: 'TOOL', ref: 'tool.mes.read_workorder', version: '2.0.0', status: 'LOADED',
        materialized: false, contentDigest: D('g'), digest: D('g'),
      },
    ],
    degraded: [],
    failures: [],
    startedAt: isoAgo(8).toISOString(),
    completedAt: isoAgo(8).toISOString(),
  };
  const evidence = {
    schemaVersion: 'eaagp.ready-evidence/v1',
    readyEvidenceId: 'rev.obs.1',
    sessionId: SES_FULL,
    sessionManifestId: MANIFEST_ID,
    sessionManifestDigest: D('9'),
    lease: { leaseId: LEASE_FULL, nonce: 'nonce.obs.full', sequence: 1 },
    tenantId: TENANT_A,
    loaded: loadReport.loaded,
    degraded: [],
    result: 'READY',
    startedAt: loadReport.startedAt,
    completedAt: loadReport.completedAt,
    runtimeConfigApplied: { applied: true },
    loadReport,
  };
  await client.query(
    `INSERT INTO market_ready_evidence
       (evidence_row_id,tenant_id,session_id,session_manifest_id,session_manifest_digest,lease_id,nonce,
        idempotency_key,request_digest,evidence_digest,status,declared_result,computed_result,error_code,
        steps,evidence,received_at)
     VALUES ('mrev.obs.1',$1,$2,$3,$4,$5,'nonce.obs.full','idem.ready.obs',$6,$7,'READY','READY','READY',NULL,
        '[]'::jsonb,$8,$9)`,
    [TENANT_A, SES_FULL, MANIFEST_ID, D('9'), LEASE_FULL, D('r1'), D('r2'), JSON.stringify(evidence), isoAgo(8)],
  );

  // ---- TaskRun（FULL 有显式 runtime session；LEGACY 无；UNBOUND 历史无 session 绑定）----
  await client.query(
    `INSERT INTO task_run
       (id,runtime_instance_id,package_release_id,role_package_id,status,checkpoint_ref,session_id,
        assignment_id,artifact_id,runtime_type,runtime_version,created_at,updated_at,input,result,
        runtime_session_ref,runtime_session_status,runtime_started_at,runtime_ended_at)
     VALUES ($1,$2,$3,$4,'COMPLETED',NULL,$5,'asg.obs.1',$6,'dsh','0.2.1-rc.3',$7,$8,
        '{"prompt":"obs full"}'::jsonb,$9,$10,'COMPLETED',$7,$8)`,
    [TR_FULL, INST_A, RELEASE_ID, ROLE_PACKAGE_ID, SES_FULL, ARTIFACT_ID, isoAgo(6), isoAgo(4),
      JSON.stringify({ messageId: 'msg.2', output: '{"ok":"e3-7-pass"}', events: fullEvents() }), RUNTIME_REF],
  );
  await client.query(
    `INSERT INTO task_run
       (id,runtime_instance_id,package_release_id,role_package_id,status,session_id,assignment_id,artifact_id,
        runtime_type,runtime_version,created_at,updated_at,input,result)
     VALUES ($1,$2,$3,$4,'COMPLETED',$5,'asg.obs.1',$6,'dsh','0.2.1-rc.3',$7,$8,
        '{"prompt":"obs legacy"}'::jsonb,'{"messageId":"msg.legacy"}'::jsonb)`,
    [TR_LEGACY, INST_A, RELEASE_ID, ROLE_PACKAGE_ID, SES_LEGACY, ARTIFACT_ID, isoAgo(16), isoAgo(14)],
  );
  await client.query(
    `INSERT INTO task_run
       (id,runtime_instance_id,package_release_id,role_package_id,status,session_id,assignment_id,artifact_id,
        runtime_type,runtime_version,created_at,updated_at,input,result)
     VALUES ($1,$2,$3,$4,'COMPLETED',NULL,'asg.obs.1',$5,'dsh','0.2.1-rc.3',$6,$7,
        '{"prompt":"legacy unbound"}'::jsonb,'{"messageId":"msg.unbound","events":[]}'::jsonb)`,
    [TR_UNBOUND, INST_A, RELEASE_ID, ROLE_PACKAGE_ID, ARTIFACT_ID, isoAgo(40), isoAgo(39)],
  );
  for (const [bindingId, taskRunId, sessionId, leaseId, releasedAt] of [
    ['bind.obs.full', TR_FULL, SES_FULL, LEASE_FULL, isoAgo(4)],
    ['bind.obs.legacy', TR_LEGACY, SES_LEGACY, LEASE_LEGACY, isoAgo(14)],
  ]) {
    await client.query(
      `INSERT INTO task_run_lease_binding
         (binding_id,task_run_id,lease_id,tenant_id,session_id,lease_generation,bound_at,released_at,status)
       VALUES ($1,$2,$3,$4,$5,1,$6,$7,'RELEASED')`,
      [bindingId, taskRunId, leaseId, TENANT_A, sessionId, isoAgo(6), releasedAt],
    );
  }

  // ---- OBS-6 夹具：SES_EDGE 的 21 个 TaskRun（最新一条带路径 / 104 toolCalls）----
  for (let index = 0; index < EDGE_TASK_COUNT - 1; index += 1) {
    await client.query(
      `INSERT INTO task_run
         (id,runtime_instance_id,package_release_id,role_package_id,status,session_id,assignment_id,artifact_id,
          runtime_type,runtime_version,created_at,updated_at,input,result)
       VALUES ($1,$2,$3,$4,'COMPLETED',$5,'asg.obs.1',$6,'dsh','0.2.1-rc.3',$7,$8,
          '{"prompt":"obs edge filler"}'::jsonb,$9)`,
      [
        `run.obs.edge.filler.${index}`, INST_A, RELEASE_ID, ROLE_PACKAGE_ID, SES_EDGE, ARTIFACT_ID,
        isoAgo(10 + index), isoAgo(9 + index),
        JSON.stringify({ messageId: `msg.edge.filler.${index}` }),
      ],
    );
  }
  await client.query(
    `INSERT INTO task_run
       (id,runtime_instance_id,package_release_id,role_package_id,status,session_id,assignment_id,artifact_id,
        runtime_type,runtime_version,created_at,updated_at,input,result)
     VALUES ($1,$2,$3,$4,'COMPLETED',$5,'asg.obs.1',$6,'dsh','0.2.1-rc.3',$7,$8,
        '{"prompt":"obs edge path"}'::jsonb,$9)`,
    [
      TR_EDGE, INST_A, RELEASE_ID, ROLE_PACKAGE_ID, SES_EDGE, ARTIFACT_ID, isoAgo(1), isoAgo(1),
      JSON.stringify({ messageId: 'msg.edge', events: edgeEvents() }),
    ],
  );

  // ---- OBS-10 夹具：SES_EDGE 最新任务，执行证据含生产真实泄露串（正斜杠盘符链接/UNC/file://）----
  await client.query(
    `INSERT INTO task_run
       (id,runtime_instance_id,package_release_id,role_package_id,status,session_id,assignment_id,artifact_id,
        runtime_type,runtime_version,created_at,updated_at,input,result)
     VALUES ($1,$2,$3,$4,'COMPLETED',$5,'asg.obs.1',$6,'dsh','0.2.1-rc.3',$7,$8,
        '{"prompt":"obs10 slash unc file-url"}'::jsonb,$9)`,
    [
      TR_OBS10, INST_A, RELEASE_ID, ROLE_PACKAGE_ID, SES_EDGE, ARTIFACT_ID, isoAgo(0.5), isoAgo(0.5),
      JSON.stringify({ messageId: 'msg.obs10', events: obs10Events() }),
    ],
  );

  // ---- OBS-11（task-39）夹具：SES_EDGE 最新任务，含空格路径（QA N-9 两条真实串）----
  await client.query(
    `INSERT INTO task_run
       (id,runtime_instance_id,package_release_id,role_package_id,status,session_id,assignment_id,artifact_id,
        runtime_type,runtime_version,created_at,updated_at,input,result)
     VALUES ($1,$2,$3,$4,'COMPLETED',$5,'asg.obs.1',$6,'dsh','0.2.1-rc.3',$7,$8,
        '{"prompt":"obs11 space path"}'::jsonb,$9)`,
    [
      TR_OBS11, INST_A, RELEASE_ID, ROLE_PACKAGE_ID, SES_EDGE, ARTIFACT_ID, isoAgo(0.25), isoAgo(0.25),
      JSON.stringify({ messageId: 'msg.obs11', events: obs11Events() }),
    ],
  );

  // 已落库的 PDP 决策行（仅 SES_EDGE）：验证有决策时不得再标 PDP_DECISION_NOT_RECORDED。
  await client.query(
    `INSERT INTO authorization_decisions
       (id,subject,resource,action,environment,policy_version,decision,reason,decided_at)
     VALUES ('ad.obs.edge.1',NULL,$1,'mkt.session.read','{}'::jsonb,'pol.quality.v3','ALLOW','POLICY_MATCH',now())`,
    [SES_EDGE],
  );
}

before(async () => {
  delete process.env.AUTH_DISABLED;
  port = await freePort();
  dataDir = `.pgdata-test-session-obs-${process.pid}-${randomUUID().slice(0, 8)}`;
  database = `mfg_session_obs_${randomUUID().slice(0, 8)}`;
  epg = new EmbeddedPostgres({ databaseDir: dataDir, user: DB_USER, password: DB_PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  port = epg.options.port;
  await epg.createDatabase(database);
  const client = new Client({ host: 'localhost', port, user: DB_USER, password: DB_PASS, database });
  await client.connect();
  try {
    await migrate(client);
    await seed(client);
  } finally {
    await client.end();
  }
  pool = new Pool({ host: 'localhost', port, user: DB_USER, password: DB_PASS, database, max: 8 });
  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const principal = req.headers['x-principal'];
    if (typeof principal !== 'string' || !principal) return;
    const tenantIds = String(req.headers['x-tenants'] ?? TENANT_A).split(',').filter(Boolean);
    req.auth = {
      userId: principal,
      roles: String(req.headers['x-roles'] ?? 'admin').split(',').filter(Boolean),
      tenantIds,
      defaultTenantId: tenantIds[0] ?? null,
    };
  });
  registerSessionObservability(app, pool);
  await app.ready();
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  if (dataDir) {
    try {
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    } catch (error) {
      console.warn(`[session-obs] could not remove ${dataDir}: ${error?.code ?? error}`);
    }
  }
});

// ---------------------------------------------------------------------------------------------
// AC-1 / AC-7：列表（本租户、字段齐全、隔离、分页）
// ---------------------------------------------------------------------------------------------
test('AC-1 列表：返回本租户会话且 status/createdAt/role/release/node/taskCount 齐全，不含他租户', async (t) => {
  const { status, body } = await getJson(sessionsUrl(TENANT_A));
  assert.equal(status, 200, JSON.stringify(body));
  assert.ok(Array.isArray(body.items));
  const ids = body.items.map((item) => item.sessionId);
  assert.deepEqual(ids.sort(), [SES_FULL, SES_LEGACY, SES_NOTASK, SES_EDGE].sort(), '只返回 tenant-a 的会话');
  assert.equal(ids.includes(SES_B), false, '不得泄露 tenant-b 会话');

  const full = body.items.find((item) => item.sessionId === SES_FULL);
  assert.equal(full.tenantId, TENANT_A);
  assert.equal(full.status, 'READY');
  assert.equal(typeof full.createdAt, 'string');
  assert.equal(typeof full.updatedAt, 'string');
  assert.equal(full.role.roleId, ROLE_ID);
  assert.equal(full.role.roleName, '质量异常分析岗');
  assert.equal(full.role.versionLabel, '1.2');
  assert.equal(full.release.releaseId, RELEASE_ID);
  assert.equal(full.release.contentDigest, D('d'));
  assert.equal(full.release.status, 'ACTIVE');
  assert.equal(full.node.resourceId, RES_A);
  assert.equal(full.node.nodeId, NODE_A);
  assert.equal(full.node.runtimeInstanceId, INST_A);
  // P11-140/153：列表摘要新增嵌套 attestation；既有 node 三字段保留。
  assert.equal(full.node.attestation.state, 'VALID');
  assert.equal(full.node.attestation.valid, true);
  assert.equal(typeof full.node.attestation.expiresAt, 'string');
  assert.equal(full.taskCount, 1);
  assert.equal(full.lease.leaseId, LEASE_FULL);
  assert.equal(full.lease.status, 'ACTIVE');
  assert.deepEqual(full.missing, []);
  t.diagnostic(`list items=${ids.join(',')} taskCount=${full.taskCount}`);

  const notask = body.items.find((item) => item.sessionId === SES_NOTASK);
  assert.equal(notask.taskCount, 0);
  assert.ok(notask.missing.some((item) => item.reason === 'LEGACY_TASK_WITHOUT_SESSION_BINDING'));
});

test('AC-1 列表：limit/nextCursor 分页可用，跨租户隔离', async (t) => {
  const first = await getJson(`${sessionsUrl(TENANT_A)}?limit=1`);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.items.length, 1);
  assert.ok(first.body.nextCursor, '仍有下一页时必须返回 nextCursor');
  const second = await getJson(`${sessionsUrl(TENANT_A)}?limit=1&cursor=${encodeURIComponent(first.body.nextCursor)}`);
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.equal(second.body.items.length, 1);
  assert.notEqual(second.body.items[0].sessionId, first.body.items[0].sessionId);

  const b = await getJson(sessionsUrl(TENANT_B), userB);
  assert.equal(b.status, 200, JSON.stringify(b.body));
  assert.deepEqual(b.body.items.map((item) => item.sessionId), [SES_B]);
  t.diagnostic(`page1=${first.body.items[0].sessionId} page2=${second.body.items[0].sessionId}`);
});

// ---------------------------------------------------------------------------------------------
// AC-2 / AC-3 / AC-4 / AC-5 / AC-6：详情（9 类信息 + 执行证据 + 追溯）
// ---------------------------------------------------------------------------------------------
test('AC-2 详情：9 类信息结构齐全且无 500', async (t) => {
  const { status, body } = await getJson(detailUrl(TENANT_A, SES_FULL));
  assert.equal(status, 200, JSON.stringify(body));
  for (const key of [
    'sessionId', 'tenantId', 'status', 'createdAt', 'updatedAt',
    'role', 'release', 'assets', 'manifest', 'authorization', 'node',
    'skillLoad', 'runtimeSession', 'tasks', 'lifecycle', 'traceability', 'missing',
  ]) {
    assert.ok(key in body, `详情缺少 ${key}`);
  }
  // 1) RoleDefinition / RolePackage / Release
  assert.equal(body.role.roleId, ROLE_ID);
  assert.equal(body.role.rolePackageId, ROLE_PACKAGE_ID);
  assert.equal(body.role.packageDigest, D('b'));
  assert.equal(body.release.artifactId, ARTIFACT_ID);
  assert.equal(body.release.compilerVersion, 'eaagp-compiler/0.4.0');
  assert.equal(body.release.runtimeVersion, '0.2.1-rc.3');
  // 2) AssetVersion 与依赖
  assert.equal(body.assets.assets.length, 2);
  assert.ok(body.assets.assets.some((asset) => asset.assetVersionId === 'skill.quality.analysis@1.0.0' && asset.evaluationStatus === 'passed'));
  assert.ok(body.assets.dependencies.some((dep) => dep.sourceVersionId === 'skill.quality.analysis@1.0.0'
    && dep.targetVersionId === 'tool.mes.read_workorder@2.0.0' && dep.relationType === 'REQUIRES'));
  // 4) PDP 授权快照（决策未落表 → decision:null + reason）
  assert.equal(body.authorization.grantId, GRANT_ID);
  assert.equal(body.authorization.grantStatus, 'ACTIVE');
  assert.equal(body.authorization.policyVersion, 'pol.quality.v3');
  assert.deepEqual(body.authorization.toolExecutionModes, ['GATEWAY', 'CONNECTOR']);
  assert.deepEqual(body.authorization.allowedCapabilities.dataScopes, ['QMS-READ']);
  assert.equal(body.authorization.decision, null);
  assert.equal(body.authorization.decisionMissingReason, 'PDP_DECISION_NOT_RECORDED');
  assert.ok(body.missing.some((item) => item.field === 'authorization.decision' && item.reason === 'PDP_DECISION_NOT_RECORDED'));
  // 5) 节点部署与激活
  assert.equal(body.node.registrationStatus, 'REGISTERED');
  assert.equal(body.node.attestationDigest, D('f'), '既有 attestationDigest 保留');
  // P11-140/153：attestation health 只含 state/expiresAt/valid（无敏感字段），VALID 时 valid=true。
  assert.deepEqual(Object.keys(body.node.attestation).sort(), ['expiresAt', 'state', 'valid']);
  assert.equal(body.node.attestation.state, 'VALID');
  assert.equal(body.node.attestation.valid, true);
  assert.ok(Date.parse(body.node.attestation.expiresAt) > Date.now());
  assert.equal(body.node.runtime.status, 'ready');
  assert.equal(body.node.runtime.acceptNewTasks, true);
  assert.equal(body.node.assignment.assignmentId, 'asg.obs.1');
  assert.equal(body.node.assignment.state, 'ready');
  assert.equal(body.node.assignment.desiredReleaseId, RELEASE_ID);
  // 7) DSH Runtime Session（显式列，非事件推断）
  assert.equal(body.runtimeSession.runtimeSessionRef, RUNTIME_REF);
  assert.equal(body.runtimeSession.taskRunId, TR_FULL);
  assert.equal(body.runtimeSession.status, 'COMPLETED');
  assert.equal(body.runtimeSession.missingReason, null);
  // 9) 生命周期
  const events = body.lifecycle.map((item) => item.event);
  for (const expected of ['SESSION_CREATED', 'MANIFEST_ISSUED', 'LEASE_ISSUED', 'READY', 'TASK_RUN_LEASE_BOUND', 'TASK_RUN_COMPLETED']) {
    assert.ok(events.includes(expected), `lifecycle 缺少 ${expected}: ${events.join(',')}`);
  }
  t.diagnostic(`detail sections ok; missing=${body.missing.map((item) => item.reason).join(',')}`);
});

test('AC-3 Manifest：返回完整内容与 digest，与 market_session_manifest 行一致', async (t) => {
  const { status, body } = await getJson(detailUrl(TENANT_A, SES_FULL));
  assert.equal(status, 200, JSON.stringify(body));
  const { rows } = await pool.query(
    'SELECT * FROM market_session_manifest WHERE session_id=$1 AND status=$2', [SES_FULL, 'ACTIVE'],
  );
  assert.equal(rows.length, 1);
  const row = rows[0];
  assert.equal(body.manifest.sessionManifestId, row.session_manifest_id);
  assert.equal(body.manifest.digest, row.digest);
  assert.equal(body.manifest.schemaVersion, row.schema_version);
  assert.equal(body.manifest.status, row.status);
  assert.equal(body.manifest.signingKeyId, row.signing_key_id);
  assert.equal(body.manifest.issuedAt, new Date(row.issued_at).toISOString());
  assert.deepEqual(body.manifest.manifest, row.manifest, 'Manifest 完整内容必须与库逐字段一致');
  assert.equal(body.manifest.manifest.contentDigest, row.digest);
  assert.equal(body.traceability.manifestDigest, row.digest);
  t.diagnostic(`manifest digest=${row.digest} schema=${row.schema_version}`);
});

test('AC-4 装载：loadReport 作为证据返回；path 只在 localPathNote，不出现原路径', async (t) => {
  const { status, body } = await getJson(detailUrl(TENANT_A, SES_FULL));
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.skillLoad.status, 'READY');
  assert.equal(body.skillLoad.missingReason, null);
  assert.equal(body.skillLoad.loaded.length, 2);
  const skill = body.skillLoad.loaded.find((item) => item.ref === 'skill.quality.analysis');
  assert.equal(skill.status, 'LOADED');
  assert.equal(skill.materialized, true);
  assert.equal(skill.contentDigest, D('e'));
  assert.ok(skill.localPathNote, '节点本地路径只能作为 localPathNote 证据附注');
  assert.equal(Object.prototype.hasOwnProperty.call(skill, 'path'), false, 'loaded[] 不得返回 path 主字段');
  const serialized = JSON.stringify(body);
  assert.equal(serialized.includes(NODE_LOCAL_PATH), false, '不得把节点本地路径返回给调用方');
  assert.equal(serialized.includes('eaagp-node'), false);
  assert.ok(body.missing.some((item) => item.reason === 'NODE_LOCAL_PATH_NOT_SERVED'));
  assert.deepEqual(body.skillLoad.degraded, []);
  assert.deepEqual(body.skillLoad.failures, []);
  t.diagnostic(`loaded=${body.skillLoad.loaded.map((item) => `${item.type}:${item.status}`).join(',')}`);
});

test('AC-5 执行摘要：从 task_run.result.events 计数/最终输出/工具调用，且参数去敏', async (t) => {
  const { status, body } = await getJson(detailUrl(TENANT_A, SES_FULL));
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.tasks.length, 1);
  const task = body.tasks[0];
  assert.equal(task.taskRunId, TR_FULL);
  assert.equal(task.status, 'COMPLETED');
  assert.equal(task.leaseBinding.leaseId, LEASE_FULL);
  assert.equal(task.leaseBinding.status, 'RELEASED');
  assert.equal(task.leaseBinding.leaseGeneration, 1);
  const evidence = task.executionEvidence;
  assert.equal(evidence.source, 'task_run.result.events');
  assert.equal(evidence.available, true);
  assert.equal(evidence.eventCount, 6);
  assert.deepEqual(evidence.counts, { assistantMessage: 2, toolCall: 1, toolResult: 1, other: 2 });
  assert.equal(evidence.finalOutput.messageId, 'msg.2');
  assert.equal(evidence.finalOutput.text, '{"ok":"e3-7-pass"}');
  assert.equal(evidence.toolCalls.length, 1);
  assert.equal(evidence.toolCalls[0].name, 'mcp__mes__read_workorder');
  assert.equal(evidence.toolCalls[0].success, true);
  assert.match(evidence.toolCalls[0].argsSummary, /WO-001/);
  assert.equal(evidence.toolCalls[0].argsSummary.includes('super-secret-token-value'), false, '参数摘要必须去敏');
  assert.match(evidence.toolCalls[0].resultSummary, /WO-001/);
  assert.deepEqual(evidence.errors, []);
  assert.equal(evidence.truncated, false);
  t.diagnostic(`events=${evidence.eventCount} counts=${JSON.stringify(evidence.counts)}`);
});

// ---------------------------------------------------------------------------------------------
// OBS-6 / QA N-1：执行证据路径脱敏（契约 §2.1 #3 “响应不得含节点本地路径”）
// ---------------------------------------------------------------------------------------------
test('OBS-6 N-1 脱敏：执行摘要不含节点本地路径，只出现 [REDACTED_PATH]；URL/相对路径不被误伤', async (t) => {
  // DB 侧夹具必须真的含节点路径，测试结论才有意义（响应侧再断言“不出现”）。
  const stored = (await pool.query('SELECT result FROM task_run WHERE id=$1', [TR_EDGE])).rows[0].result;
  assert.ok(JSON.stringify(stored).includes('eaagp'), '夹具必须含节点本地路径');

  const { status, body } = await getJson(detailUrl(TENANT_A, SES_EDGE));
  assert.equal(status, 200, JSON.stringify(body));
  const edgeTask = body.tasks.find((task) => task.taskRunId === TR_EDGE);
  assert.ok(edgeTask, '边缘任务必须出现在 tasks[]');
  const evidence = edgeTask.executionEvidence;
  assert.equal(evidence.available, true);

  const serialized = JSON.stringify(body);
  for (const leaked of [NODE_ARTIFACT_PATH, NODE_ARTIFACT_PATH.replace(/\\/g, '\\\\'), POSIX_SECRET_PATH]) {
    assert.equal(serialized.includes(leaked), false, `响应不得出现节点本地路径: ${leaked}`);
  }
  // 任意转义层级的路径片段都不得出现（`eaagp-compiler` 属正常版本号，不在检查范围）。
  assert.equal(serialized.includes('node-agent'), false, '响应任何字段都不得出现节点路径片段');
  assert.equal(serialized.includes('/opt/eaagp'), false, '响应任何字段都不得出现 POSIX 节点路径');
  assert.ok(serialized.includes('[REDACTED_PATH]'), '被脱敏路径必须替换为 [REDACTED_PATH]');

  // 三条路径都覆盖：工具参数（JSON 转义形式 X:\\...）、工具结果（X:\... 与 POSIX）、最终输出。
  const pathCall = evidence.toolCalls.find((call) => call.name === 'fs.read');
  assert.ok(pathCall, 'toolCalls 必须包含路径夹具调用');
  assert.match(pathCall.argsSummary, /\[REDACTED_PATH\]/);
  assert.match(pathCall.resultSummary, /\[REDACTED_PATH\]/);
  assert.match(evidence.finalOutput.text, /\[REDACTED_PATH\]/);

  // 不得误伤 URL / 相对路径 / 普通文本。
  assert.ok(pathCall.argsSummary.includes(SAFE_URL), 'tool 参数中的 https URL 必须保持原样');
  assert.match(pathCall.resultSummary, /<doc>https:\/\/example\.com\/a\/b<\/doc>/);
  assert.ok(evidence.finalOutput.text.includes(SAFE_URL), '最终输出中的 https URL 必须保持原样');
  assert.ok(pathCall.argsSummary.includes('./cache/keep.txt'), '相对路径不得被替换');
  assert.ok(evidence.finalOutput.text.includes('./out/result.json'), '相对路径不得被替换');
  assert.ok(evidence.finalOutput.text.includes('relative'), '普通非路径文本保持不变');
  t.diagnostic(`redacted toolCalls=${evidence.toolCalls.length} finalOutput=${evidence.finalOutput.text.length}chars`);
});

// ---------------------------------------------------------------------------------------------
// OBS-10（task-38）/ Manager 真机复验残留：正斜杠盘符 / UNC / file:// 脱敏补漏
//   真实泄露串（ses.1795419323502.45c89a4e）：`[node-agent.mjs:1053](C:/eaagp/node-agent/node-agent.mjs#L1053)`
// ---------------------------------------------------------------------------------------------
test('OBS-10 脱敏：正斜杠盘符 markdown 链接 / file:// / UNC 均脱敏；URL 与相对路径不误伤', async (t) => {
  const { status, body } = await getJson(detailUrl(TENANT_A, SES_EDGE));
  assert.equal(status, 200, JSON.stringify(body));
  const task = body.tasks.find((item) => item.taskRunId === TR_OBS10);
  assert.ok(task, 'OBS-10 任务必须出现在 tasks[]');
  const evidence = task.executionEvidence;
  assert.equal(evidence.available, true);
  assert.equal(evidence.toolCalls.length, 1);

  const serialized = JSON.stringify(body);
  for (const leaked of [
    'C:/eaagp',
    'C:\\eaagp',
    'node-agent',
    'file://',
    'fileserver',
    '//fileserver/share',
    '/opt/eaagp',
  ]) {
    assert.equal(serialized.includes(leaked), false, `响应不得出现节点本地路径片段: ${leaked}`);
  }
  assert.ok(serialized.includes('[REDACTED_PATH]'), '被脱敏路径必须替换为 [REDACTED_PATH]');

  // 真实泄露串：markdown 展示文本（`node-agent.mjs:1053`）与目标路径都不得回显；行号锚点保留。
  const finalText = evidence.finalOutput.text;
  assert.equal(finalText.includes('node-agent'), false, 'markdown 展示文本同样不得回显节点文件名');
  assert.equal(finalText.includes('C:/eaagp'), false);
  assert.ok(finalText.includes('[REDACTED_PATH]'));
  assert.ok(finalText.includes('#L1053'), 'markdown 链接的 #L1053 分隔符必须保留');

  // 工具参数（对象经 JSON 序列化）与工具结果（原始文本）同样脱敏。
  const call = evidence.toolCalls[0];
  for (const summary of [call.argsSummary, call.resultSummary]) {
    assert.ok(summary.includes('[REDACTED_PATH]'));
    assert.equal(summary.includes('C:/eaagp'), false);
    assert.equal(summary.includes('node-agent'), false);
    assert.equal(summary.includes('file://'), false);
    assert.equal(summary.includes('fileserver'), false);
  }
  // 普通正斜杠盘符路径：只替换路径段，`|` 分隔符保留。
  assert.match(call.resultSummary, /\[REDACTED_PATH\]\|tail/);

  // 未误伤：https URL 与相对路径原样保留（参数 / 结果 / 最终输出三处）。
  assert.ok(call.argsSummary.includes(SAFE_URL), '参数中的 https URL 必须原样');
  for (const text of [call.resultSummary, finalText]) {
    assert.ok(text.includes(SAFE_URL), 'https URL 必须原样');
    assert.ok(text.includes(OBS10_RELATIVE), '相对路径不得被替换');
  }
  assert.match(call.resultSummary, /<doc>https:\/\/example\.com\/a\/b<\/doc>/);
  assert.match(call.resultSummary, /<rel>\.\/cache\/keep\.txt<\/rel>/);
  assert.ok(finalText.includes('Read '), '普通非路径文本保持不变');
  t.diagnostic(`obs10-before=${JSON.stringify(LEAK_MARKDOWN_LINK)}`);
  t.diagnostic(`obs10-after=${JSON.stringify(finalText)}`);
  t.diagnostic(`obs10-result-after=${JSON.stringify(call.resultSummary)}`);
  t.diagnostic(`obs10 final=${finalText.length}chars args=${call.argsSummary.length}chars result=${call.resultSummary.length}chars`);
});

// ---------------------------------------------------------------------------------------------
// OBS-11（task-39）/ QA N-9：含空格路径在空格处截断，只删了前半段，泄露节点目录布局
//   真实泄露串（ses.1795419323502.45c89a4e）：
//     C:\Program Files\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd
//       → [REDACTED_PATH] Files\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd
//     E:\work dir\dsh → [REDACTED_PATH] dir\dsh
// ---------------------------------------------------------------------------------------------
test('OBS-11 N-9 脱敏：含空格路径整段替换 [REDACTED_PATH]，不在空格处截断；URL/相对路径/普通文本不误伤', async (t) => {
  const { status, body } = await getJson(detailUrl(TENANT_A, SES_EDGE));
  assert.equal(status, 200, JSON.stringify(body));
  const task = body.tasks.find((item) => item.taskRunId === TR_OBS11);
  assert.ok(task, 'OBS-11 任务必须出现在 tasks[]');
  const evidence = task.executionEvidence;
  assert.equal(evidence.available, true);
  assert.equal(evidence.toolCalls.length, 1);
  const call = evidence.toolCalls[0];

  // 先记录实际输出，便于对照脱敏前后（旧实现会在这里看到空格截断残留）。
  t.diagnostic(`obs11-input-bin=${JSON.stringify(LEAK_PROGRAM_FILES_PATH)}`);
  t.diagnostic(`obs11-input-cwd=${JSON.stringify(LEAK_WORK_DIR_PATH)}`);
  t.diagnostic(`obs11-after-final=${JSON.stringify(evidence.finalOutput.text)}`);
  t.diagnostic(`obs11-after-result=${JSON.stringify(call.resultSummary)}`);
  t.diagnostic(`obs11-after-args=${JSON.stringify(call.argsSummary)}`);

  const serialized = JSON.stringify(body);
  // 两条真实串的任意片段（空格之后的部分同样）都不得回显。
  for (const leaked of ['Program Files', 'DeepSeek Harness', 'dsh.cmd', 'work dir']) {
    assert.equal(serialized.includes(leaked), false, `响应不得出现含空格路径片段: ${leaked}`);
  }
  // 明确禁止旧实现的空格截断残留。
  for (const truncated of ['[REDACTED_PATH] Files', '[REDACTED_PATH] dir']) {
    assert.equal(serialized.includes(truncated), false, `不得在空格处截断路径: ${truncated}`);
  }

  // 整段路径替换，分隔符保留：参数（JSON 值）、工具结果（标签边界）、最终输出（`;` 边界）。
  assert.match(call.argsSummary, /"bin":"\[REDACTED_PATH\]"/);
  assert.match(call.argsSummary, /"workdir":"\[REDACTED_PATH\]"/);
  assert.match(call.resultSummary, /<bin>\[REDACTED_PATH\]<\/bin>/);
  assert.match(call.resultSummary, /<cwd>\[REDACTED_PATH\]<\/cwd>/);
  assert.match(evidence.finalOutput.text, /^Read file \[REDACTED_PATH\]; cwd \[REDACTED_PATH\]; /);
  for (const text of [call.argsSummary, call.resultSummary, evidence.finalOutput.text]) {
    assert.ok(text.includes('[REDACTED_PATH]'));
    assert.equal(text.includes('Program Files'), false);
    assert.equal(text.includes('DeepSeek Harness'), false);
    assert.equal(text.includes('dsh.cmd'), false);
    assert.equal(text.includes('work dir'), false);
  }

  // 未误伤：含空格的 https URL（URL 不处理）、相对路径、普通文本原样保留。
  for (const text of [call.argsSummary, call.resultSummary, evidence.finalOutput.text]) {
    assert.ok(text.includes(SAFE_SPACED_URL), `含空格 https URL 必须原样: ${text}`);
    assert.ok(text.includes(OBS10_RELATIVE), '相对路径不得被替换');
  }
  assert.ok(evidence.finalOutput.text.includes('Read file'), '普通非路径文本保持不变');
  t.diagnostic(`obs11 checks: leaks=0 truncated=0 url=kept relative=kept`);
});

test('OBS-6 N-6.2 截断：tasks>20 与 toolCalls>100 时回传 truncated', async (t) => {
  const { status, body } = await getJson(detailUrl(TENANT_A, SES_EDGE));
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.tasks.length, 20, 'tasks[] 最多返回最近 20 条');
  assert.equal(body.truncated, true, 'tasks 超过 20 条必须置 truncated:true');
  const edgeTask = body.tasks.find((task) => task.taskRunId === TR_EDGE);
  assert.ok(edgeTask);
  assert.equal(edgeTask.executionEvidence.toolCalls.length, 100, 'toolCalls 最多返回 100 条');
  assert.equal(edgeTask.executionEvidence.truncated, true, 'toolCalls 超过 100 条必须置 truncated:true');

  const full = await getJson(detailUrl(TENANT_A, SES_FULL));
  assert.equal(full.status, 200, JSON.stringify(full.body));
  assert.equal(full.body.truncated, false, '未超过 20 条时 truncated=false');
  assert.equal(full.body.tasks[0].executionEvidence.truncated, false);
  t.diagnostic(`edge tasks=${body.tasks.length} toolCalls=${edgeTask.executionEvidence.toolCalls.length} truncated=${body.truncated}`);
});

test('OBS-6 N-6.1 缺失：有 PDP 决策行时不再追加 PDP_DECISION_NOT_RECORDED', async (t) => {
  const { status, body } = await getJson(detailUrl(TENANT_A, SES_EDGE));
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.authorization.decision.decision, 'ALLOW');
  assert.equal(body.authorization.decision.decisionId, 'ad.obs.edge.1');
  assert.equal(body.authorization.decisionMissingReason, null);
  assert.equal(
    body.missing.some((item) => item.field === 'authorization.decision' && item.reason === 'PDP_DECISION_NOT_RECORDED'),
    false,
    '有决策行时不得再标 PDP_DECISION_NOT_RECORDED',
  );

  // 回归：无决策行的会话仍保持 null + reason。
  const full = await getJson(detailUrl(TENANT_A, SES_FULL));
  assert.equal(full.body.authorization.decision, null);
  assert.equal(full.body.authorization.decisionMissingReason, 'PDP_DECISION_NOT_RECORDED');
  assert.ok(full.body.missing.some(
    (item) => item.field === 'authorization.decision' && item.reason === 'PDP_DECISION_NOT_RECORDED',
  ));
  t.diagnostic(`edge decision=${body.authorization.decision.decision} missingReason=${body.authorization.decisionMissingReason}`);
});

test('AC-6 追溯：task→session→manifest→release→artifact→assetVersion 链路 id+digest 可查', async (t) => {
  const { status, body } = await getJson(detailUrl(TENANT_A, SES_FULL));
  assert.equal(status, 200, JSON.stringify(body));
  const trace = body.traceability;
  assert.equal(trace.taskRunId, TR_FULL);
  assert.equal(trace.sessionId, SES_FULL);
  assert.equal(trace.sessionManifestId, MANIFEST_ID);
  assert.equal(trace.manifestDigest, D('9'));
  assert.equal(trace.releaseId, RELEASE_ID);
  assert.equal(trace.releaseContentDigest, D('d'));
  assert.equal(trace.artifactId, ARTIFACT_ID);
  assert.equal(trace.artifactDigest, D('c'));
  assert.equal(trace.rolePackageId, ROLE_PACKAGE_ID);
  assert.equal(trace.rolePackageDigest, D('b'));
  assert.ok(trace.assetVersionIds.includes('skill.quality.analysis@1.0.0'));
  assert.ok(trace.assetVersionIds.includes('tool.mes.read_workorder@2.0.0'));

  // 与 DB 逐跳核对（读侧直接 SQL 作为测试 oracle）。
  const manifestRow = (await pool.query('SELECT digest FROM market_session_manifest WHERE session_id=$1', [SES_FULL])).rows[0];
  const releaseRow = (await pool.query('SELECT content_digest, artifact_id FROM package_release WHERE id=$1', [RELEASE_ID])).rows[0];
  const artifactRow = (await pool.query('SELECT content_digest FROM build_artifact WHERE id=$1', [ARTIFACT_ID])).rows[0];
  assert.equal(trace.manifestDigest, manifestRow.digest);
  assert.equal(trace.releaseContentDigest, releaseRow.content_digest);
  assert.equal(trace.artifactId, releaseRow.artifact_id);
  assert.equal(trace.artifactDigest, artifactRow.content_digest);
  t.diagnostic(`trace ${TR_FULL}→${SES_FULL}→${MANIFEST_ID}→${RELEASE_ID}→${ARTIFACT_ID}→${trace.assetVersionIds.length} assets`);
});

// ---------------------------------------------------------------------------------------------
// AC-7：权限与隔离
// ---------------------------------------------------------------------------------------------
test('AC-7 隔离：tenant-b 访问 tenant-a → 403；无 token → 401；未知/他租户会话 → 404', async (t) => {
  const crossTenant = await getJson(sessionsUrl(TENANT_A), userB);
  assert.equal(crossTenant.status, 403, JSON.stringify(crossTenant.body));
  assert.equal(crossTenant.body.error.code, 'AUTHZ_DENIED');
  assert.ok(crossTenant.body.error.requestId);

  const crossDetail = await getJson(detailUrl(TENANT_A, SES_FULL), userB);
  assert.equal(crossDetail.status, 403, JSON.stringify(crossDetail.body));

  const noToken = await getJson(sessionsUrl(TENANT_A), {});
  assert.equal(noToken.status, 401, JSON.stringify(noToken.body));
  assert.equal(noToken.body.error.code, 'AUTHENTICATION_REQUIRED');

  const noTokenDetail = await getJson(detailUrl(TENANT_A, SES_FULL), {});
  assert.equal(noTokenDetail.status, 401, JSON.stringify(noTokenDetail.body));

  const missing = await getJson(detailUrl(TENANT_A, 'ses.obs.does-not-exist'));
  assert.equal(missing.status, 404, JSON.stringify(missing.body));
  assert.equal(missing.body.error.code, 'RESOURCE_NOT_FOUND');

  // 用 tenant-a 的 URL 打开 tenant-b 的会话：403 优先（租户不在成员范围），不泄露存在性。
  const otherTenantSession = await getJson(detailUrl(TENANT_A, SES_B));
  assert.equal(otherTenantSession.status, 404, JSON.stringify(otherTenantSession.body));
  assert.equal(otherTenantSession.body.error.code, 'RESOURCE_NOT_FOUND');
  t.diagnostic(`cross=${crossTenant.status} noToken=${noToken.status} notFound=${missing.status}`);
});

test('AC-7 权限：缺 mkt.session.read → 403；node/service 身份 → 403（人类只读）', async (t) => {
  const noAction = await app.inject({
    method: 'GET', url: sessionsUrl(TENANT_A),
    headers: { 'x-principal': 'u.reader', 'x-tenants': TENANT_A, 'x-roles': 'operator' },
  });
  assert.equal(noAction.statusCode, 403, noAction.body);
  assert.equal(noAction.json().error.code, 'AUTHZ_DENIED');

  // 通过 auth 钩子内联注入 node 身份（测试专用；生产由全局 onRequest 从 mTLS 证书构造）。
  const nodeApp = Fastify({ logger: false });
  nodeApp.addHook('onRequest', async (req) => { req.auth = { nodeId: 'node-a', tenantId: TENANT_A }; });
  registerSessionObservability(nodeApp, pool);
  await nodeApp.ready();
  try {
    const asNode = await nodeApp.inject({ method: 'GET', url: sessionsUrl(TENANT_A) });
    assert.equal(asNode.statusCode, 403, asNode.body);
    assert.equal(asNode.json().error.code, 'HUMAN_ONLY');
  } finally {
    await nodeApp.close();
  }
});

// ---------------------------------------------------------------------------------------------
// 缺失语义（契约 §6）：null + reason，不得 500
// ---------------------------------------------------------------------------------------------
test('缺失语义：无 runtime session / 无 Manifest / 无 Ready 证据 → null + reason，不 500', async (t) => {
  const { status, body } = await getJson(detailUrl(TENANT_A, SES_LEGACY));
  assert.equal(status, 200, JSON.stringify(body));

  assert.equal(body.runtimeSession.runtimeSessionRef, null);
  assert.equal(body.runtimeSession.status, null);
  assert.equal(body.runtimeSession.startedAt, null);
  assert.equal(body.runtimeSession.endedAt, null);
  assert.equal(body.runtimeSession.missingReason, 'RUNTIME_SESSION_NOT_RECORDED');
  assert.ok(body.missing.some((item) => item.field === 'runtimeSession' && item.reason === 'RUNTIME_SESSION_NOT_RECORDED'));

  assert.equal(body.manifest, null);
  assert.ok(body.missing.some((item) => item.field === 'manifest' && item.reason === 'MANIFEST_NOT_RECORDED'));

  assert.equal(body.skillLoad.status, null);
  assert.equal(body.skillLoad.missingReason, 'READY_EVIDENCE_NOT_RECORDED');
  assert.ok(body.missing.some((item) => item.reason === 'READY_EVIDENCE_NOT_RECORDED'));

  assert.equal(body.assets, null);
  assert.ok(body.missing.some((item) => item.reason === 'ASSET_DEPENDENCIES_NOT_RECORDED'));

  // 任务存在但无 result.events → available:false + reason（任务本身仍返回）。
  assert.equal(body.tasks.length, 1);
  assert.equal(body.tasks[0].taskRunId, TR_LEGACY);
  assert.equal(body.tasks[0].executionEvidence.available, false);
  assert.equal(body.tasks[0].executionEvidence.reason, 'EXECUTION_EVENTS_NOT_RECORDED');

  assert.ok(body.missing.some((item) => item.reason === 'TIMELINE_PARTIAL'));
  t.diagnostic(`legacy missing=${body.missing.map((item) => item.reason).join(',')}`);
});

test('缺失语义：无绑定任务的会话 → tasks:[] + TASK_NOT_RECORDED / LEGACY_TASK_WITHOUT_SESSION_BINDING', async (t) => {
  const { status, body } = await getJson(detailUrl(TENANT_A, SES_NOTASK));
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(body.tasks, []);
  const reasons = body.missing.filter((item) => item.field === 'tasks').map((item) => item.reason);
  assert.ok(reasons.includes('TASK_NOT_RECORDED'));
  assert.ok(reasons.includes('LEGACY_TASK_WITHOUT_SESSION_BINDING'));
  t.diagnostic(`notask reasons=${reasons.join(',')}`);
});

// ---------------------------------------------------------------------------------------------
// AC-8：只读副作用（状态与 updated_at 前后不变、未触发 LOADING、无新增数据）
// ---------------------------------------------------------------------------------------------
test('AC-8 只读：调用列表/详情前后 session/lease/task_run 状态与 updated_at 不变，且未触发 LOADING', async (t) => {
  const snapshot = async () => ({
    sessions: (await pool.query('SELECT session_id,status,created_at,updated_at FROM market_session ORDER BY session_id'))
      .rows.map((row) => ({ ...row, created_at: new Date(row.created_at).toISOString(), updated_at: new Date(row.updated_at).toISOString() })),
    leases: (await pool.query('SELECT lease_id,status,updated_at FROM market_lease ORDER BY lease_id'))
      .rows.map((row) => ({ ...row, updated_at: new Date(row.updated_at).toISOString() })),
    runs: (await pool.query('SELECT id,status,updated_at FROM task_run ORDER BY id'))
      .rows.map((row) => ({ ...row, updated_at: new Date(row.updated_at).toISOString() })),
    readyCount: Number((await pool.query('SELECT count(*)::int AS count FROM market_ready_evidence')).rows[0].count),
    manifestCount: Number((await pool.query('SELECT count(*)::int AS count FROM market_session_manifest')).rows[0].count),
  });

  const before = await snapshot();
  for (let round = 0; round < 2; round += 1) {
    assert.equal((await getJson(sessionsUrl(TENANT_A))).status, 200);
    assert.equal((await getJson(detailUrl(TENANT_A, SES_FULL))).status, 200);
    assert.equal((await getJson(detailUrl(TENANT_A, SES_LEGACY))).status, 200);
    assert.equal((await getJson(detailUrl(TENANT_A, SES_NOTASK))).status, 200);
  }
  const after = await snapshot();
  assert.deepEqual(after, before, '只读查询不得改变任何状态/updated_at，也不得新增证据行');
  assert.equal(after.sessions.some((row) => row.status === 'LOADING'), false, '不得触发 LOADING');
  const full = after.sessions.find((row) => row.session_id === SES_FULL);
  assert.equal(full.status, 'READY');
  t.diagnostic(`sessions=${after.sessions.length} leases=${after.leases.length} runs=${after.runs.length} unchanged`);
});

// ---------------------------------------------------------------------------------------------
// 路由安全登记（契约 §7：人类 principal、tenantScope resource、只读）
// ---------------------------------------------------------------------------------------------
test('route-security：两个只读端点已登记（human / mkt.session.read / resource / route-guard）', async (t) => {
  for (const [method, path, id] of [
    ['GET', '/api/v1/tenants/:tenantId/sessions', 'mkt.tenant.session.list'],
    ['GET', '/api/v1/tenants/:tenantId/sessions/:sessionId', 'mkt.tenant.session.detail'],
  ]) {
    const entry = findRouteSecurity(method, path);
    assert.ok(entry, `missing route-security ${method} ${path}`);
    assert.equal(entry.id, id);
    assert.equal(entry.security.principal, 'human');
    assert.equal(entry.security.action, 'mkt.session.read');
    assert.equal(entry.security.tenantScope, 'resource');
    assert.equal(entry.security.audit, 'metadata');
    assert.equal(entry.security.enforcement, 'route-guard');
    assert.ok(entry.security.pep, `${id} should name its PEP`);
  }
  assert.equal(SESSION_OBSERVABILITY_PATHS.list('tenant-a'), '/api/v1/tenants/tenant-a/sessions');
  assert.equal(SESSION_OBSERVABILITY_PATHS.detail('tenant-a', 'ses.x'), '/api/v1/tenants/tenant-a/sessions/ses.x');
  t.diagnostic('route-security entries registered for both tenant session endpoints');
});

// =============================================================================================
// OBS-9（task-37）：handler 授权对齐 PDP
//   背景（OBS-7 新发现）：handler 曾用 `roles.includes('admin')` 捷径放行，且 `held.includes(action)`
//   依赖 `auth.actions`（`index.ts` 从不填充）→ tenant-gateway-admin / tenant-admin 虽被 PDP
//   EXPLICIT_ALLOW 仍 403。本组用例证明：
//     1) 授权只认 PDP（真实全局 route-PEP + 真实 handler），admin 捷径已移除；
//     2) shadow 与 enforce（AUTHZ_PEP_ENFORCE_ROUTES）对同一主体矩阵行为一致；
//     3) PDP PERMIT 之外仍保留 JWT 租户成员校验（跨租户 403 不放宽）。
// 真实性边界：真实 embedded-postgres 数据 + 真实 PEP/PDP（`registerRoutePep`）与真实 handler；
// 身份仅用 HTTP 头注入（生产为 SSO/JWT 的全局 onRequest 投影）。
// =============================================================================================

const PEP_ROUTE_IDS = 'mkt.tenant.session.list,mkt.tenant.session.detail';

/** 主体矩阵：管理员 / 两类租户管理员 / 普通成员 / 跨租户管理员 / 无租户 / node / service。 */
const OBS9_AUTH = {
  admin: { userId: 'u.obs9.admin', roles: ['admin'], tenantIds: [TENANT_A], defaultTenantId: TENANT_A },
  gatewayAdmin: { userId: 'u.obs9.gateway-admin', roles: ['tenant-gateway-admin'], tenantIds: [TENANT_A], defaultTenantId: TENANT_A },
  tenantAdmin: { userId: 'u.obs9.tenant-admin', roles: ['tenant-admin'], tenantIds: [TENANT_A], defaultTenantId: TENANT_A },
  operator: { userId: 'u.obs9.operator', roles: ['operator'], tenantIds: [TENANT_A], defaultTenantId: TENANT_A },
  crossTenantAdmin: { userId: 'u.obs9.admin-b', roles: ['admin'], tenantIds: [TENANT_B], defaultTenantId: TENANT_B },
  adminNoTenant: { userId: 'u.obs9.admin-none', roles: ['admin'], tenantIds: [] },
  node: { nodeId: NODE_A, tenantId: TENANT_A },
  service: { serviceId: 'flt', serviceTenantId: TENANT_A },
};

/**
 * 挂真实 route-PEP + 真实 handler 的临时 Fastify 实例。
 * mode: 'shadow' | 'enforce' | 'off'；enforce 走 AUTHZ_PEP_ENFORCE_ROUTES 逐路由白名单。
 */
async function withPepApp(mode, fn) {
  const saved = {
    AUTH_DISABLED: process.env.AUTH_DISABLED,
    PEP_MODE: process.env[PEP_MODE_ENV],
    PEP_ENFORCE_ROUTES: process.env[PEP_ENFORCE_ROUTES_ENV],
    PEP_SHADOW_ROUTES: process.env[PEP_SHADOW_ROUTES_ENV],
  };
  process.env.AUTH_DISABLED = 'false';
  delete process.env[PEP_SHADOW_ROUTES_ENV];
  process.env[PEP_MODE_ENV] = mode === 'enforce' ? 'shadow' : mode;
  if (mode === 'enforce') process.env[PEP_ENFORCE_ROUTES_ENV] = PEP_ROUTE_IDS;
  else delete process.env[PEP_ENFORCE_ROUTES_ENV];

  const pepApp = Fastify({ logger: false });
  pepApp.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  // 与 index.ts 的挂载顺序一致：PEP 必须在路由注册之前（Fastify hook 只对之后注册的路由生效）。
  registerRoutePep(pepApp, pool);
  registerSessionObservability(pepApp, pool);
  await pepApp.ready();
  try {
    return await fn(pepApp);
  } finally {
    await pepApp.close();
    if (saved.AUTH_DISABLED === undefined) delete process.env.AUTH_DISABLED;
    else process.env.AUTH_DISABLED = saved.AUTH_DISABLED;
    if (saved.PEP_MODE === undefined) delete process.env[PEP_MODE_ENV];
    else process.env[PEP_MODE_ENV] = saved.PEP_MODE;
    if (saved.PEP_ENFORCE_ROUTES === undefined) delete process.env[PEP_ENFORCE_ROUTES_ENV];
    else process.env[PEP_ENFORCE_ROUTES_ENV] = saved.PEP_ENFORCE_ROUTES;
    if (saved.PEP_SHADOW_ROUTES === undefined) delete process.env[PEP_SHADOW_ROUTES_ENV];
    else process.env[PEP_SHADOW_ROUTES_ENV] = saved.PEP_SHADOW_ROUTES;
  }
}

async function getAs(pepApp, url, auth) {
  const response = await pepApp.inject({
    method: 'GET',
    url,
    headers: auth === undefined ? {} : { 'x-test-auth': JSON.stringify(auth) },
  });
  return { status: response.statusCode, body: response.body ? response.json() : null };
}

/** 读 route-PEP 落库的 PDP 决策证据（`authorization_decisions`，OBS QA N-8 允许的审计写入）。 */
async function latestPepDecision(subject, routeId, mode) {
  const { rows } = await pool.query(
    `SELECT resource, action, decision, reason, environment
       FROM authorization_decisions
      WHERE subject=$1 AND environment->>'routeId'=$2 AND environment->>'pepMode'=$3
      ORDER BY decided_at DESC
      LIMIT 1`,
    [subject, routeId, mode],
  );
  return rows[0] ?? null;
}

test('OBS-9 shadow：admin/tenant-gateway-admin/tenant-admin 本租户列表与详情 200（PDP EXPLICIT_ALLOW，非 admin 捷径）', async (t) => {
  await withPepApp('shadow', async (pepApp) => {
    for (const [label, auth] of [
      ['admin', OBS9_AUTH.admin],
      ['tenant-gateway-admin', OBS9_AUTH.gatewayAdmin],
      ['tenant-admin', OBS9_AUTH.tenantAdmin],
    ]) {
      const list = await getAs(pepApp, sessionsUrl(TENANT_A), auth);
      assert.equal(list.status, 200, `${label} list: ${JSON.stringify(list.body)}`);
      assert.ok(list.body.items.some((item) => item.sessionId === SES_FULL), `${label} 应能查到本租户会话`);
      assert.equal(list.body.items.some((item) => item.sessionId === SES_B), false);
      const detail = await getAs(pepApp, detailUrl(TENANT_A, SES_FULL), auth);
      assert.equal(detail.status, 200, `${label} detail: ${JSON.stringify(detail.body)}`);
      assert.equal(detail.body.sessionId, SES_FULL);

      // 决策证据：放行来自 PDP EXPLICIT_ALLOW（基线 allow 行），不是 handler 的角色捷径。
      const listDecision = await latestPepDecision(auth.userId, 'mkt.tenant.session.list', 'shadow');
      assert.ok(listDecision, `${label} 必须有 route-PEP 落库的 PDP 决策`);
      assert.equal(listDecision.decision, 'PERMIT');
      assert.equal(listDecision.reason, 'EXPLICIT_ALLOW');
      assert.equal(listDecision.action, 'mkt.session.read');
      const detailDecision = await latestPepDecision(auth.userId, 'mkt.tenant.session.detail', 'shadow');
      assert.equal(detailDecision.decision, 'PERMIT');
      assert.equal(detailDecision.reason, 'EXPLICIT_ALLOW');
      t.diagnostic(`${label} list=${list.status} detail=${detail.status} pdp=${listDecision.decision}/${listDecision.reason}`);
    }
  });
});

test('OBS-9 shadow：operator 普通成员 → 403 AUTHZ_DENIED（PDP DENY NO_MATCHING_POLICY，handler 不再看 roles/actions）', async (t) => {
  await withPepApp('shadow', async (pepApp) => {
    const list = await getAs(pepApp, sessionsUrl(TENANT_A), OBS9_AUTH.operator);
    assert.equal(list.status, 403, JSON.stringify(list.body));
    assert.equal(list.body.error.code, 'AUTHZ_DENIED');
    assert.match(list.body.error.message, /NO_MATCHING_POLICY/, '拒绝理由必须来自 PDP');
    assert.ok(list.body.error.requestId);

    const detail = await getAs(pepApp, detailUrl(TENANT_A, SES_FULL), OBS9_AUTH.operator);
    assert.equal(detail.status, 403, JSON.stringify(detail.body));
    assert.equal(detail.body.error.code, 'AUTHZ_DENIED');

    const decision = await latestPepDecision(OBS9_AUTH.operator.userId, 'mkt.tenant.session.list', 'shadow');
    assert.ok(decision);
    assert.equal(decision.decision, 'DENY');
    assert.equal(decision.reason, 'NO_MATCHING_POLICY');
    t.diagnostic(`operator list=${list.status} detail=${detail.status} pdp=${decision.decision}/${decision.reason}`);
  });
});

test('OBS-9 shadow：PDP PERMIT 但跨租户（admin-b 访问 tenant-a）→ 403 AUTHZ_DENIED（租户成员校验不放宽）', async (t) => {
  await withPepApp('shadow', async (pepApp) => {
    const list = await getAs(pepApp, sessionsUrl(TENANT_A), OBS9_AUTH.crossTenantAdmin);
    assert.equal(list.status, 403, JSON.stringify(list.body));
    assert.equal(list.body.error.code, 'AUTHZ_DENIED');
    assert.match(list.body.error.message, /tenant/, '跨租户必须由 handler 的 JWT 租户成员校验拒绝');

    const detail = await getAs(pepApp, detailUrl(TENANT_A, SES_FULL), OBS9_AUTH.crossTenantAdmin);
    assert.equal(detail.status, 403, JSON.stringify(detail.body));
    assert.equal(detail.body.error.code, 'AUTHZ_DENIED');

    // 证据：PDP 侧确实是 PERMIT（资源投影不含路径 tenantId），403 只能来自租户成员校验。
    const decision = await latestPepDecision(OBS9_AUTH.crossTenantAdmin.userId, 'mkt.tenant.session.list', 'shadow');
    assert.ok(decision);
    assert.equal(decision.decision, 'PERMIT', 'PDP 允许后仍必须由 handler 拦住跨租户');
    t.diagnostic(`cross-tenant list=${list.status} detail=${detail.status} pdp=${decision.decision}`);
  });
});

test('OBS-9 shadow：admin 但无 JWT 租户成员 → 403（PDP NO_ROLE_ASSIGNMENT / 租户成员校验）', async (t) => {
  await withPepApp('shadow', async (pepApp) => {
    const list = await getAs(pepApp, sessionsUrl(TENANT_A), OBS9_AUTH.adminNoTenant);
    assert.equal(list.status, 403, JSON.stringify(list.body));
    assert.equal(list.body.error.code, 'AUTHZ_DENIED');
    t.diagnostic(`no-tenant list=${list.status} code=${list.body.error.code}`);
  });
});

test('OBS-9 shadow：node/service 身份 → 403 HUMAN_ONLY（身份前置先于 PEP）', async (t) => {
  await withPepApp('shadow', async (pepApp) => {
    for (const [label, auth] of [['node', OBS9_AUTH.node], ['service', OBS9_AUTH.service]]) {
      const list = await getAs(pepApp, sessionsUrl(TENANT_A), auth);
      assert.equal(list.status, 403, `${label}: ${JSON.stringify(list.body)}`);
      assert.equal(list.body.error.code, 'HUMAN_ONLY', `${label} 必须是 HUMAN_ONLY（人类只读）`);
      const detail = await getAs(pepApp, detailUrl(TENANT_A, SES_FULL), auth);
      assert.equal(detail.status, 403, `${label} detail`);
      assert.equal(detail.body.error.code, 'HUMAN_ONLY');
    }
  });
});

test('OBS-9 enforce：同一主体矩阵与 shadow 行为一致（PDP PERMIT 200 / DENY 403 / 跨租户 403 / node HUMAN_ONLY）', async (t) => {
  await withPepApp('enforce', async (pepApp) => {
    for (const [label, auth] of [
      ['admin', OBS9_AUTH.admin],
      ['tenant-gateway-admin', OBS9_AUTH.gatewayAdmin],
      ['tenant-admin', OBS9_AUTH.tenantAdmin],
    ]) {
      const list = await getAs(pepApp, sessionsUrl(TENANT_A), auth);
      assert.equal(list.status, 200, `${label} list: ${JSON.stringify(list.body)}`);
      const detail = await getAs(pepApp, detailUrl(TENANT_A, SES_FULL), auth);
      assert.equal(detail.status, 200, `${label} detail: ${JSON.stringify(detail.body)}`);
      const decision = await latestPepDecision(auth.userId, 'mkt.tenant.session.list', 'enforce');
      assert.ok(decision, `${label} 必须有 enforced Decision 证据`);
      assert.equal(decision.decision, 'PERMIT');
      assert.equal(decision.reason, 'EXPLICIT_ALLOW');
      assert.equal(JSON.parse(JSON.stringify(decision.environment)).enforced, true);
      t.diagnostic(`${label} enforce list=${list.status} detail=${detail.status} pdp=${decision.decision}/${decision.reason}`);
    }

    // 普通成员：PEP 先于 handler 拒绝（ACTION_DENIED），状态与 shadow 一致（403）。
    const operator = await getAs(pepApp, sessionsUrl(TENANT_A), OBS9_AUTH.operator);
    assert.equal(operator.status, 403, JSON.stringify(operator.body));
    assert.equal(operator.body.error.code, 'ACTION_DENIED');

    // 跨租户：PDP PERMIT，handler 仍 403 AUTHZ_DENIED（与 shadow 完全一致）。
    const cross = await getAs(pepApp, sessionsUrl(TENANT_A), OBS9_AUTH.crossTenantAdmin);
    assert.equal(cross.status, 403, JSON.stringify(cross.body));
    assert.equal(cross.body.error.code, 'AUTHZ_DENIED');

    // node/service：身份前置（路由级 onRequest）先于 PEP，仍为 HUMAN_ONLY（与 shadow 一致）。
    for (const [label, auth] of [['node', OBS9_AUTH.node], ['service', OBS9_AUTH.service]]) {
      const res = await getAs(pepApp, sessionsUrl(TENANT_A), auth);
      assert.equal(res.status, 403, `${label} enforce`);
      assert.equal(res.body.error.code, 'HUMAN_ONLY', `${label} enforce 必须仍是 HUMAN_ONLY`);
    }
  });
});

test('OBS-9 shadow/enforce 一致性矩阵：全部主体（含无 token）HTTP 状态一致', async (t) => {
  const matrix = [
    ['admin', OBS9_AUTH.admin], ['gatewayAdmin', OBS9_AUTH.gatewayAdmin], ['tenantAdmin', OBS9_AUTH.tenantAdmin],
    ['operator', OBS9_AUTH.operator], ['crossTenantAdmin', OBS9_AUTH.crossTenantAdmin],
    ['adminNoTenant', OBS9_AUTH.adminNoTenant], ['node', OBS9_AUTH.node], ['service', OBS9_AUTH.service],
    ['anonymous', undefined],
  ];
  const runMode = async (mode) => {
    const rows = [];
    await withPepApp(mode, async (pepApp) => {
      for (const [label, auth] of matrix) {
        const list = await getAs(pepApp, sessionsUrl(TENANT_A), auth);
        const detail = await getAs(pepApp, detailUrl(TENANT_A, SES_FULL), auth);
        rows.push({ label, list: list.status, detail: detail.status, listCode: list.body?.error?.code ?? null });
      }
    });
    return rows;
  };
  const shadow = await runMode('shadow');
  const enforce = await runMode('enforce');
  assert.deepEqual(enforce.map((row) => [row.label, row.list, row.detail]), shadow.map((row) => [row.label, row.list, row.detail]),
    'shadow 与 enforce 的准入结果必须一致（仅错误码来源可不同）');
  // 状态语义固化：管理员/租户管理员 200；operator/跨租户/无租户 403；node/service 403；无 token 401。
  const statusOf = (rows, label) => rows.find((row) => row.label === label);
  for (const label of ['admin', 'gatewayAdmin', 'tenantAdmin']) {
    assert.equal(statusOf(shadow, label).list, 200, label);
    assert.equal(statusOf(shadow, label).detail, 200, label);
  }
  for (const label of ['operator', 'crossTenantAdmin', 'adminNoTenant', 'node', 'service']) {
    assert.equal(statusOf(shadow, label).list, 403, label);
    assert.equal(statusOf(shadow, label).detail, 403, label);
  }
  assert.equal(statusOf(shadow, 'anonymous').list, 401);
  assert.equal(statusOf(shadow, 'anonymous').detail, 401);
  t.diagnostic(`matrix=${shadow.map((row) => `${row.label}:${row.list}/${row.detail}`).join(',')}`);
});

test('OBS-9 fallback（AUTHZ_PEP_MODE=off，无 req.routePep）：仍按同一 PDP 判定，不回退角色捷径', async (t) => {
  const before = Number((await pool.query('SELECT count(*)::int AS count FROM authorization_decisions')).rows[0].count);
  await withPepApp('off', async (pepApp) => {
    // 租户管理员：PDP 基线 allow → 200（旧实现因 auth.actions 恒空会 403）。
    const tenantAdmin = await getAs(pepApp, sessionsUrl(TENANT_A), OBS9_AUTH.tenantAdmin);
    assert.equal(tenantAdmin.status, 200, JSON.stringify(tenantAdmin.body));
    // 普通成员：PDP DENY → 403，理由仍是 PDP 的 NO_MATCHING_POLICY。
    const operator = await getAs(pepApp, sessionsUrl(TENANT_A), OBS9_AUTH.operator);
    assert.equal(operator.status, 403, JSON.stringify(operator.body));
    assert.equal(operator.body.error.code, 'AUTHZ_DENIED');
    assert.match(operator.body.error.message, /NO_MATCHING_POLICY/);
    // node：身份前置仍生效。
    const node = await getAs(pepApp, sessionsUrl(TENANT_A), OBS9_AUTH.node);
    assert.equal(node.status, 403);
    assert.equal(node.body.error.code, 'HUMAN_ONLY');
    t.diagnostic(`fallback tenantAdmin=${tenantAdmin.status} operator=${operator.status} node=${node.status}`);
  });
  const after = Number((await pool.query('SELECT count(*)::int AS count FROM authorization_decisions')).rows[0].count);
  assert.equal(after, before, 'PEP off 时的 handler 补算不得写 Decision 审计（证据仍由全局 PEP 负责）');
});

test('OBS-9 admin 捷径移除：DB 显式 deny 下 admin 角色不再放行 → 403 EXPLICIT_DENY', async (t) => {
  // 旧实现 `roles.includes('admin')` 会直接 true；现实现必须由 PDP 拒绝。
  await pool.query(
    `INSERT INTO policy (subject,resource,action,data_scope,effect) VALUES ('admin','market:*','mkt.session.read',NULL,'deny')`,
  );
  try {
    const res = await getJson(sessionsUrl(TENANT_A), {
      'x-principal': 'u.obs9.admin', 'x-tenants': TENANT_A, 'x-roles': 'admin',
    });
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'AUTHZ_DENIED');
    assert.match(res.body.error.message, /EXPLICIT_DENY/, '管理员的放行必须来自 PDP，而不是角色捷径');
    t.diagnostic(`admin-with-db-deny=${res.status} reason=EXPLICIT_DENY`);
  } finally {
    await pool.query(
      `DELETE FROM policy WHERE subject='admin' AND resource='market:*' AND action='mkt.session.read' AND effect='deny'`,
    );
  }
});
