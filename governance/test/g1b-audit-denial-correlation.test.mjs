// G1-OL（L3 / O-1 / O-5 / O-6）：受众拒绝审计的**关联补齐**与**行数边界**。
//
// 背景（SEC 观察项，`docs/ops/sec-g1-b-remediation-review.md` §11）：
//   - L3：受众拒绝的 actor `sessionId/taskId/grantId/delegatedBy` 恒为 null；`aud` 越界时
//     `tokenAudience` 缺失。修复：只在**已验签 token + SessionManifest 复核通过**时补会话关联；
//     未验证的声明值绝不落库（只写 `correlationVerified=false` + 服务端原因码）。
//   - O-1：`details` 展开顺序可被未来调用方覆盖；`requestId` 明文不落库。修复：调用方字段先展开、
//     服务端事实最后展开；`requestId` 以确定性非明文 `requestIdTag` 落库。
//   - O-5：未路由拒绝行数随请求数增长。修复：按 `(tenant, identity, resource)` 窗口限速，
//     超限只累加计数并在下一窗口首行写聚合；**拒绝语义不变**（调用方仍 401）。
//   - O-6：`details.requestUrl` 的 query 先脱敏/逐项截断再整体截断（纯函数证据在
//     `g1b-audit-input-bounds.test.mjs`；本文件验证落库标记）。
//
// 真实性边界：RIT 用进程内 Ed25519 **测试密钥**签发；DB 为**桩**（仅实现
// `getSessionWithManifest` 的 3 条查询与 `runtime_audit_event` INSERT），不是真实 PostgreSQL。
// 真实 PG 的受众拒绝证据见 `p1-7b-bearer-rit` / `p17-rit-pep` / `p1-runtime-resolve`。
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import test, { afterEach } from 'node:test';

import {
  RUNTIME_AUDIT_DENIAL_MAX_ROWS_PER_WINDOW,
  RUNTIME_AUDIT_DENIAL_WINDOW_SECONDS,
  RUNTIME_AUDIT_REQUEST_ID_TAG_HEX_LENGTH,
  RUNTIME_AUDIT_URL_MAX_LENGTH,
  resetRuntimeAudienceDenialAuditThrottle,
} from '../src/runtime-identity/index.ts';
import { recordRuntimeAudienceDenialAudit } from '../src/runtime-identity/pep.ts';
import { resolveEndpointAudience } from '../src/runtime-identity/audience-registry.ts';
import { signRuntimeIdentityToken } from '../src/runtime-identity/token.ts';

const TENANT = 'tenant-a';
const RESOURCE_ID = 'dsh-audit';
const SESSION_ID = 'ses.audit.ok';
const GRANT_ID = 'grant.audit.ok';
const PRINCIPAL = 'u.owner';
const MANIFEST_DIGEST = `sha256:${'a'.repeat(64)}`;
const MAX_PARAM_PROBE_PATH = `/api/v1/nodes/${'x'.repeat(200)}/heartbeat`;

const KEYPAIR = generateKeyPairSync('ed25519');
const KEY = {
  kid: 'rit_audit_correlation_test_key',
  alg: 'EdDSA',
  purpose: 'runtime-identity',
  publicKey: KEYPAIR.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  privateKey: KEYPAIR.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  notBefore: null,
  retireAt: null,
};
const KEYRING = { active: KEY, verification: [KEY] };
const NOW_SECONDS = 1_800_000_000;

function claims(overrides = {}) {
  return {
    iss: 'eaagp-governance',
    sub: 'runtime:node:node-audit',
    aud: 'eaagp-gateway',
    iat: NOW_SECONDS,
    nbf: NOW_SECONDS,
    exp: NOW_SECONDS + 300,
    jti: 'rit_audit_denial_correlation_0001',
    tenantId: TENANT,
    nodeId: 'node-audit',
    resourceId: RESOURCE_ID,
    kind: 'node',
    scope: ['erp.tool.invoke'],
    revocationEpoch: 1,
    ...overrides,
  };
}

function sign(overrides = {}) {
  return signRuntimeIdentityToken(claims(overrides), { keyring: KEYRING }).token;
}

function sessionRows(overrides = {}) {
  const manifest = {
    revocationEpoch: 1,
    principal: { userId: overrides.principal ?? PRINCIPAL },
    authorization: { grantId: GRANT_ID },
    lease: { expiresAt: new Date((NOW_SECONDS + 120) * 1000).toISOString() },
    entries: [],
  };
  const session = {
    session_id: SESSION_ID,
    tenant_id: TENANT,
    status: 'ACTIVE',
    grant_id: GRANT_ID,
    resource_id: RESOURCE_ID,
    revocation_epoch: 1,
    manifest_digest: MANIFEST_DIGEST,
    expires_at: new Date((NOW_SECONDS + 120) * 1000).toISOString(),
    created_at: new Date((NOW_SECONDS - 60) * 1000).toISOString(),
    updated_at: new Date((NOW_SECONDS - 60) * 1000).toISOString(),
  };
  const manifestRow = {
    session_id: SESSION_ID,
    status: 'ACTIVE',
    digest: MANIFEST_DIGEST,
    manifest,
    created_at: new Date((NOW_SECONDS - 60) * 1000).toISOString(),
  };
  const leaseRow = {
    session_id: SESSION_ID,
    session_manifest_digest: MANIFEST_DIGEST,
    sequence: 1,
    status: 'ACTIVE',
    lease: { leaseId: 'lease.audit.ok' },
  };
  return { session: overrides.session ?? session, manifest: manifestRow, lease: leaseRow };
}

/** 桩 DB：只实现 getSessionWithManifest 的 3 条查询 + runtime_audit_event INSERT。 */
function makeAuditDb(options = {}) {
  const rows = options.rows ?? sessionRows();
  const audits = [];
  const queries = [];
  return {
    audits,
    queries,
    async query(text, values = []) {
      const sql = String(text).replace(/\s+/g, ' ').trim();
      queries.push({ sql, values });
      if (sql.startsWith('SELECT * FROM market_session WHERE session_id=')) {
        return { rows: options.sessionMissing ? [] : [rows.session] };
      }
      if (sql.startsWith("SELECT * FROM market_session_manifest WHERE session_id=")) {
        return { rows: [rows.manifest] };
      }
      if (sql.startsWith('SELECT * FROM market_lease WHERE session_id=')) {
        return { rows: [rows.lease] };
      }
      if (sql.startsWith('SELECT id, session_id FROM task_run')) {
        return { rows: [{ id: values[0], session_id: SESSION_ID }] };
      }
      if (sql.startsWith('INSERT INTO runtime_audit_event')) {
        // 列序固定（见 audit.ts RUNTIME_AUDIT_INSERT）。
        audits.push({
          eventId: values[0],
          tenantId: values[1],
          runtimeIdentity: values[2],
          sessionId: values[3],
          taskId: values[4],
          grantId: values[5],
          delegatedBy: values[6],
          action: values[7],
          resource: values[8],
          outcome: values[13],
          reasonCode: values[14],
          details: JSON.parse(String(values[18])),
        });
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`unexpected query in audit stub: ${sql.slice(0, 120)}`);
    },
  };
}

const unrouted = (method = 'GET') => resolveEndpointAudience({ method, url: '/__g1ol/nope?q=1' });

afterEach(() => {
  resetRuntimeAudienceDenialAuditThrottle();
});

test('L3：已验签 token + 声明会话经 Manifest 复核 → actor 补齐 session/task/grant/delegatedBy', async () => {
  const db = makeAuditDb();
  const token = sign();
  await recordRuntimeAudienceDenialAudit(db, token, { id: 'req-l3-positive', url: '/gateway/mcp/check?q=1' }, {
    audience: 'eaagp-gateway',
    action: 'runtime.endpoint.audience',
    resolution: resolveEndpointAudience({ method: 'GET', routeTemplate: '/gateway/mcp/check' }),
    requestId: 'req-l3-positive',
    declared: { sessionId: SESSION_ID, taskId: 'task.audit.ok', grantId: GRANT_ID, delegatedBy: PRINCIPAL },
    keyring: KEYRING,
    nowSeconds: NOW_SECONDS,
  });
  assert.equal(db.audits.length, 1);
  const audit = db.audits[0];
  assert.equal(audit.runtimeIdentity, 'runtime:node:node-audit');
  assert.equal(audit.tenantId, TENANT);
  assert.equal(audit.sessionId, SESSION_ID, 'sessionId must come from the verified SessionManifest, not the request');
  assert.equal(audit.taskId, 'task.audit.ok');
  assert.equal(audit.grantId, GRANT_ID);
  assert.equal(audit.delegatedBy, PRINCIPAL);
  assert.equal(audit.details.correlationRequested, true);
  assert.equal(audit.details.correlationVerified, true);
  assert.equal(audit.details.correlationReason, null);
  assert.equal(audit.details.tokenAudience, 'eaagp-gateway');
  assert.equal(audit.details.tokenAudienceRegistered, true);
  assert.equal(audit.details.tokenJti, 'rit_audit_denial_correlation_0001');
  assert.equal(audit.details.tokenResourceId, RESOURCE_ID);
  assert.match(audit.details.requestIdTag, /^rid_[0-9a-f]{32}$/);
});

test('L3：声明会话不存在 → actor 保持 null，声明值不落库（不信任未验证输入）', async () => {
  const db = makeAuditDb({ sessionMissing: true });
  const token = sign();
  await recordRuntimeAudienceDenialAudit(db, token, { id: 'req-l3-missing', url: '/gateway/mcp/check' }, {
    audience: 'eaagp-gateway',
    action: 'runtime.endpoint.audience',
    resolution: resolveEndpointAudience({ method: 'GET', routeTemplate: '/gateway/mcp/check' }),
    requestId: 'req-l3-missing',
    declared: { sessionId: SESSION_ID, taskId: 'task.unverified', grantId: GRANT_ID, delegatedBy: PRINCIPAL },
    keyring: KEYRING,
    nowSeconds: NOW_SECONDS,
  });
  const audit = db.audits[0];
  assert.equal(audit.sessionId, null);
  assert.equal(audit.taskId, null);
  assert.equal(audit.grantId, null);
  assert.equal(audit.delegatedBy, null);
  assert.equal(audit.details.correlationRequested, true);
  assert.equal(audit.details.correlationVerified, false);
  assert.equal(audit.details.correlationReason, 'RUNTIME_SESSION_NOT_FOUND');
  const serialized = JSON.stringify(audit);
  assert.equal(serialized.includes(SESSION_ID), false, 'declared sessionId must never be persisted unverified');
  assert.equal(serialized.includes('task.unverified'), false);
});

test('L3：声明 delegatedBy 与 Manifest principal 不一致 → 关联失败且不写声明值', async () => {
  const db = makeAuditDb();
  const token = sign();
  await recordRuntimeAudienceDenialAudit(db, token, { id: 'req-l3-delegation', url: '/gateway/mcp/check' }, {
    audience: 'eaagp-gateway',
    action: 'runtime.endpoint.audience',
    resolution: resolveEndpointAudience({ method: 'GET', routeTemplate: '/gateway/mcp/check' }),
    requestId: 'req-l3-delegation',
    declared: { sessionId: SESSION_ID, delegatedBy: 'u.attacker' },
    keyring: KEYRING,
    nowSeconds: NOW_SECONDS,
  });
  const audit = db.audits[0];
  assert.equal(audit.delegatedBy, null);
  assert.equal(audit.sessionId, null);
  assert.equal(audit.details.correlationVerified, false);
  assert.equal(audit.details.correlationReason, 'RUNTIME_DELEGATION_MISMATCH');
  assert.equal(JSON.stringify(audit).includes('u.attacker'), false);
});

test('L3：未验签 token → 占位 actor，声明会话不关联（TOKEN_UNVERIFIED）', async () => {
  const db = makeAuditDb();
  await recordRuntimeAudienceDenialAudit(db, 'not-a-valid-rit', { id: 'req-l3-unverified', url: '/gateway/mcp/check' }, {
    audience: 'eaagp-gateway',
    action: 'runtime.endpoint.audience',
    resolution: resolveEndpointAudience({ method: 'GET', routeTemplate: '/gateway/mcp/check' }),
    requestId: 'req-l3-unverified',
    declared: { sessionId: SESSION_ID },
    keyring: KEYRING,
    nowSeconds: NOW_SECONDS,
  });
  const audit = db.audits[0];
  assert.equal(audit.runtimeIdentity, 'runtime-audience-denied:anonymous');
  assert.equal(audit.tenantId, '(unattributed)');
  assert.equal(audit.details.actorFromVerifiedToken, false);
  assert.equal(audit.details.correlationVerified, false);
  assert.equal(audit.details.correlationReason, 'TOKEN_UNVERIFIED');
  assert.equal(audit.sessionId, null);
});

test('L3：aud 越界（不在允许集）→ tokenAudience 仍取自已验签 payload 且标记 registered=false', async () => {
  const db = makeAuditDb();
  const token = sign({ aud: 'eaagp-other-audience' });
  await recordRuntimeAudienceDenialAudit(db, token, { id: 'req-l3-aud-oob', url: '/gateway/mcp/check' }, {
    audience: 'eaagp-gateway',
    action: 'runtime.endpoint.audience',
    resolution: resolveEndpointAudience({ method: 'GET', routeTemplate: '/gateway/mcp/check' }),
    requestId: 'req-l3-aud-oob',
    declared: { sessionId: SESSION_ID },
    keyring: KEYRING,
    nowSeconds: NOW_SECONDS,
  });
  const audit = db.audits[0];
  assert.equal(audit.details.tokenAudience, 'eaagp-other-audience');
  assert.equal(audit.details.tokenAudienceRegistered, false);
  assert.equal(audit.sessionId, null, 'claims 非法时不得用未通过校验的会话声明');
  assert.equal(audit.details.correlationVerified, false);
  assert.equal(audit.details.correlationReason, 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH');
});

test('O-1：调用方 details 不能覆盖服务端事实（requestUrl / requestIdTag / tokenAudience 最后展开）', async () => {
  const db = makeAuditDb();
  const token = sign();
  const rawUrl = '/__g1ol/secret?token=super-secret-value&q=visible';
  await recordRuntimeAudienceDenialAudit(db, token, {
    id: 'req-o1-precedence',
    url: rawUrl,
  }, {
    audience: 'eaagp-gateway',
    action: 'runtime.endpoint.audience',
    resolution: unrouted('POST'),
    requestId: 'req-o1-precedence',
    keyring: KEYRING,
    nowSeconds: NOW_SECONDS,
    details: {
      audienceGate: 'endpoint-registry',
      requestUrl: '/forged',
      requestUrlOriginalLength: -1,
      requestIdTag: 'rid_forged',
      tokenAudience: 'eaagp-forged',
      routeTemplate: '/forged-template',
    },
  });
  const audit = db.audits[0];
  assert.notEqual(audit.details.requestUrl, '/forged');
  assert.notEqual(audit.details.requestIdTag, 'rid_forged');
  assert.equal(audit.details.requestUrlOriginalLength, rawUrl.length, 'O-2 length fact must win over caller details');
  assert.equal(audit.details.tokenAudience, 'eaagp-gateway');
  assert.equal(audit.details.routeTemplate, null, 'unrouted paths must not inherit a forged template');
  assert.equal(audit.details.resolutionReason, 'UNROUTED');
  assert.equal(audit.resource, 'POST unrouted');
  // O-6：query 中的凭据必须脱敏，且整体仍受限长。
  assert.equal(audit.details.requestUrl.includes('super-secret-value'), false);
  assert.equal(audit.details.requestUrl.includes('token=[REDACTED]'), true);
  assert.equal(audit.details.requestUrlQueryRedacted, true);
  assert.ok(audit.details.requestUrl.length <= RUNTIME_AUDIT_URL_MAX_LENGTH);
  assert.match(audit.details.requestIdTag, /^rid_[0-9a-f]{32}$/);
});

test('O-1：requestIdTag 确定性、非明文、与明文长度无关', async () => {
  const { auditRequestIdTag } = await import('../src/runtime-identity/audit-input.ts');
  const tag = auditRequestIdTag('00000000-1111-2222-3333-444444444444');
  assert.equal(tag, auditRequestIdTag('00000000-1111-2222-3333-444444444444'));
  assert.notEqual(tag, auditRequestIdTag('00000000-1111-2222-3333-444444444445'));
  assert.equal(tag.length, 'rid_'.length + RUNTIME_AUDIT_REQUEST_ID_TAG_HEX_LENGTH);
  assert.equal(tag.includes('00000000-1111'), false, 'the tag must not embed the plaintext requestId');
  assert.equal(auditRequestIdTag(''), null);
  assert.equal(auditRequestIdTag(null), null);
  assert.equal(auditRequestIdTag(42), null);
});

test('O-5：未路由拒绝按窗口限速（默认 20 行/60s），拒绝返回值不变且聚合行补记被抑制行数', async () => {
  const db = makeAuditDb();
  const token = sign();
  const base = {
    audience: 'eaagp-gateway',
    action: 'runtime.endpoint.audience',
    resolution: unrouted('GET'),
    keyring: KEYRING,
    nowSeconds: NOW_SECONDS,
  };
  const results = [];
  for (let index = 0; index < RUNTIME_AUDIT_DENIAL_MAX_ROWS_PER_WINDOW + 5; index += 1) {
    results.push(await recordRuntimeAudienceDenialAudit(db, token, {
      id: `req-o5-${index}`,
      url: `/__g1ol/burst/${index}?q=1`,
    }, { ...base, requestId: `req-o5-${index}` }));
  }
  assert.equal(results.every((value) => value === true), true, 'rejections must stay unchanged (helper returns true)');
  assert.equal(db.audits.length, RUNTIME_AUDIT_DENIAL_MAX_ROWS_PER_WINDOW);
  assert.equal(db.audits[0].details.denialAggregation, undefined);

  // 下一窗口：第一条被允许写入的行兼作上一窗口聚合行。
  const suppressed = 5;
  await recordRuntimeAudienceDenialAudit(db, token, { id: 'req-o5-next-window', url: '/__g1ol/burst/next?q=1' }, {
    ...base,
    requestId: 'req-o5-next-window',
    nowSeconds: NOW_SECONDS + RUNTIME_AUDIT_DENIAL_WINDOW_SECONDS + 1,
  });
  assert.equal(db.audits.length, RUNTIME_AUDIT_DENIAL_MAX_ROWS_PER_WINDOW + 1);
  const summary = db.audits[db.audits.length - 1].details.denialAggregation;
  assert.ok(summary, 'the first row of the next window must carry the aggregation of the previous window');
  assert.equal(summary.suppressedCount, suppressed);
  assert.equal(summary.windowSeconds, RUNTIME_AUDIT_DENIAL_WINDOW_SECONDS);
  assert.equal(summary.maxRowsPerWindow, RUNTIME_AUDIT_DENIAL_MAX_ROWS_PER_WINDOW);
});

test('R-1：限速键不含 METHOD——方法轮换不能放大每窗口 20 行的上限', async () => {
  const db = makeAuditDb();
  const token = sign();
  const attempts = RUNTIME_AUDIT_DENIAL_MAX_ROWS_PER_WINDOW + 5;
  for (let index = 0; index < attempts; index += 1) {
    // 每种请求用不同方法：若限速键仍含 METHOD，会得到 attempts 个独立键、写 attempts 行。
    const method = `M${String(index).padStart(2, '0')}`;
    await recordRuntimeAudienceDenialAudit(db, token, {
      id: `req-r1-${index}`,
      url: `/__g1ol/r1/${index}?q=1`,
    }, {
      audience: 'eaagp-gateway',
      action: 'runtime.endpoint.audience',
      resolution: resolveEndpointAudience({ method, url: `/__g1ol/r1/${index}?q=1` }),
      keyring: KEYRING,
      nowSeconds: NOW_SECONDS,
      requestId: `req-r1-${index}`,
    });
  }
  assert.equal(db.audits.length, RUNTIME_AUDIT_DENIAL_MAX_ROWS_PER_WINDOW);
  // 方法仍保留在审计 resource 中用于取证（每个资源互不相同），只是不参与限速键。
  assert.equal(new Set(db.audits.map((audit) => audit.resource)).size, RUNTIME_AUDIT_DENIAL_MAX_ROWS_PER_WINDOW);
  assert.equal(db.audits.every((audit) => String(audit.resource).endsWith(' unrouted')), true);
});

test('R-2：被窗口抑制的未路由拒绝不再触发 L3 会话关联 DB 查询', async () => {
  const db = makeAuditDb();
  const token = sign();
  const base = {
    audience: 'eaagp-gateway',
    action: 'runtime.endpoint.audience',
    resolution: unrouted('GET'),
    keyring: KEYRING,
    nowSeconds: NOW_SECONDS,
    declared: { sessionId: SESSION_ID },
  };
  for (let index = 0; index < RUNTIME_AUDIT_DENIAL_MAX_ROWS_PER_WINDOW; index += 1) {
    await recordRuntimeAudienceDenialAudit(db, token, {
      id: `req-r2-${index}`,
      url: `/__g1ol/r2/${index}?q=1`,
    }, { ...base, requestId: `req-r2-${index}` });
  }
  assert.equal(db.audits.length, RUNTIME_AUDIT_DENIAL_MAX_ROWS_PER_WINDOW);
  assert.equal(db.audits.every((audit) => audit.details.correlationVerified === true), true);
  const queriesAtLimit = db.queries.length;

  for (let index = 0; index < 5; index += 1) {
    await recordRuntimeAudienceDenialAudit(db, token, {
      id: `req-r2-suppressed-${index}`,
      url: `/__g1ol/r2/suppressed/${index}?q=1`,
    }, { ...base, requestId: `req-r2-suppressed-${index}` });
  }
  // 被抑制的 5 条：不写审计行，也不再执行 getSessionWithManifest 的 DB 读。
  assert.equal(db.audits.length, RUNTIME_AUDIT_DENIAL_MAX_ROWS_PER_WINDOW);
  assert.equal(db.queries.length, queriesAtLimit);
});

test('O-5：限速只作用于未路由/非规范路径；已登记端点的拒绝仍逐条写', async () => {
  const db = makeAuditDb();
  const token = sign();
  const registered = resolveEndpointAudience({ method: 'POST', routeTemplate: '/gateway/mcp/check' });
  for (let index = 0; index < 3; index += 1) {
    await recordRuntimeAudienceDenialAudit(db, token, { id: `req-o5-routed-${index}` }, {
      audience: 'eaagp-gateway',
      action: 'runtime.endpoint.audience',
      resolution: registered,
      keyring: KEYRING,
      nowSeconds: NOW_SECONDS,
      requestId: `req-o5-routed-${index}`,
    });
  }
  assert.equal(db.audits.length, 3);
  assert.equal(db.audits.every((audit) => audit.resource === 'POST /gateway/mcp/check'), true);
});

test('O-6：超长 query 值逐项截断并标记 requestUrlQueryValueTruncated', async () => {
  const db = makeAuditDb();
  const token = sign();
  await recordRuntimeAudienceDenialAudit(db, token, {
    id: 'req-o6-long-query',
    url: `/__g1ol/q?q=${'y'.repeat(300)}`,
  }, {
    audience: 'eaagp-gateway',
    action: 'runtime.endpoint.audience',
    resolution: unrouted('GET'),
    keyring: KEYRING,
    nowSeconds: NOW_SECONDS,
    requestId: 'req-o6-long-query',
  });
  const details = db.audits[0].details;
  assert.equal(details.requestUrlQueryValueTruncated, true);
  assert.equal(details.requestUrl.includes('y'.repeat(65)), false);
  assert.ok(details.requestUrl.length <= RUNTIME_AUDIT_URL_MAX_LENGTH);
});
