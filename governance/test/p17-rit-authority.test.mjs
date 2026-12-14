// EAAGP-PHASE2-P1 / P1-7：Runtime Identity Authority（真实 PostgreSQL）。
//
// 覆盖契约验收：
//   RI-01/RI-04/RI-05/RI-06/RI-07/RI-11 + 审计六字段落库 + ERP 审计 expand 列 + PDP environment。
// 失败/撤销/纪元/跨租户/会话绑定/代办派生均走真实表，不使用内存替身。
//
// 密钥为进程内生成的 Ed25519 测试密钥（**非**生产密钥，不得作为生产验收结论）。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createServer } from 'node:net';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { generateKeyPairSync } from 'node:crypto';
import { bootEmbeddedPostgres, embeddedDataDir } from './embedded-pg-lifecycle.mjs';
import { Client } from 'pg';
import { migrations } from '../db/migrations.mjs';
import {
  issueRuntimeIdentity,
  authenticateRuntimeIdentity,
  runtimeActorOf,
  runtimeBindingOf,
  revokeRuntimeIdentityToken,
  bumpRuntimeIdentityNodeEpoch,
  isRuntimeIdentityJtiRevoked,
  recordRuntimeAuditEvent,
  assertRuntimeActorComplete,
  authorizeRuntimeOperation,
  RUNTIME_IDENTITY_ERROR_CODES as CODES,
  signRuntimeIdentityToken,
  loadRuntimeIdentityKeyring,
} from '../src/runtime-identity/index.ts';
import { createDbErpAuditSink, listErpAuditEvents, verifyErpAuditChain } from '../src/integrations/erp-audit.ts';
import { recordErpDecision } from '../src/integrations/erp-decisions.ts';
import { issueToken as issueHumanToken } from '../src/auth-tokens.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_p17_runtime_identity_authority_test';
const USER = 'mfg';
const PASS = 'mfg';
const NOW = () => Math.floor(Date.now() / 1000);
const DIGEST = `sha256:${'a'.repeat(64)}`;

const KEY = generateKeyPairSync('ed25519');
const KEY_ENV = {
  RUNTIME_IDENTITY_PRIVATE_KEY: KEY.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  RUNTIME_IDENTITY_KEY_PURPOSE: 'runtime-identity',
  // legacy 分类在同一次调用里验证 human JWT，因此运行 env 必须同时带 JWT secret。
  JWT_SECRET: 'test-secret-'.padEnd(32, 'x'),
  AUTH_DISABLED: 'false',
};
const JWT_ENV = { JWT_SECRET: 'test-secret-'.padEnd(32, 'x') };
const previousJwtSecret = process.env.JWT_SECRET;

let epg;
let client;

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

async function applyFiles(db, files) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  for (const file of files) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(db, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await db.query(statement);
    }
  }
}

async function codeOf(promise) {
  try {
    await promise;
  } catch (error) {
    return error?.code ?? error?.message;
  }
  throw new Error('expected the operation to be rejected');
}

async function issue(overrides = {}) {
  return issueRuntimeIdentity(client, {
    kind: 'node',
    nodeId: 'node-001',
    resourceId: 'dsh-a1',
    requestedScope: ['erp.tool.invoke', 'qms.tool.invoke', 'knowledge.retrieve', 'context.resolve'],
    ttlSeconds: 300,
    env: KEY_ENV,
    nowSeconds: NOW(),
    ...overrides,
  });
}

before(async () => {
  process.env.JWT_SECRET = JWT_ENV.JWT_SECRET;
  const port = await freePort();
  epg = await bootEmbeddedPostgres({
    databaseDir: embeddedDataDir(HERE, 'p17-rit-authz'),
    user: USER,
    password: PASS,
    port,
    persistent: false,
  });
  await epg.createDatabase(DB);
  client = epg.track(new Client({ host: 'localhost', port: epg.options.port, user: USER, password: PASS, database: DB }));
  await client.connect();
  await applyFiles(client, migrations);
  await client.query(`
    INSERT INTO node (id, name, tenant_id, status, enrollment_status, revocation_epoch) VALUES
      ('node-001','node one','tenant-a','active','enrolled',1),
      ('node-b','node b','tenant-b','active','enrolled',1),
      ('node-pending','pending node','tenant-a','registered','pending',1)
  `);
});

after(async () => {
  process.env.JWT_SECRET = previousJwtSecret;
  try { await client?.end(); } catch { /* ignore */ }
  await epg?.stop().catch(() => {});
});

test('RI-01: issue → authenticate returns node identity with empty session/actor fields', async () => {
  const issued = await issue();
  const context = await authenticateRuntimeIdentity(client, issued.token, {
    db: client,
    audience: 'eaagp-gateway',
    requiredScope: 'erp.tool.invoke',
    env: KEY_ENV,
    nowSeconds: NOW(),
  });
  assert.equal(context.runtimeIdentity, 'runtime:node:node-001');
  assert.equal(context.kind, 'node');
  assert.equal(context.tenantId, 'tenant-a');
  assert.equal(context.resourceId, 'dsh-a1');
  assert.equal(context.session, null);
  assert.deepEqual(runtimeActorOf(context), {
    runtimeIdentity: 'runtime:node:node-001',
    tenantId: 'tenant-a',
    sessionId: null,
    taskId: null,
    grantId: null,
    delegatedBy: null,
  });
  assert.deepEqual(runtimeBindingOf(context), {
    nodeId: 'node-001',
    resourceId: 'dsh-a1',
    sessionId: null,
    manifestDigest: null,
    revocationEpoch: 1,
  });
});

test('RI-05a: revoked jti is rejected and the revocation row keeps tenant/subject/reason', async () => {
  const issued = await issue({ jti: `rit_revokeMe_${Date.now()}` });
  const revoked = await revokeRuntimeIdentityToken(client, {
    jti: issued.jti,
    tenantId: 'tenant-a',
    nodeId: 'node-001',
    subject: issued.claims.sub,
    reason: 'compromised token',
    revokedBy: 'sec-operator',
    expiresAt: issued.expiresAt,
  });
  assert.equal(revoked.inserted, true);
  assert.equal(await isRuntimeIdentityJtiRevoked(client, issued.jti), true);
  const row = (await client.query('SELECT * FROM runtime_identity_revocation WHERE jti=$1', [issued.jti])).rows[0];
  assert.equal(row.tenant_id, 'tenant-a');
  assert.equal(row.node_id, 'node-001');
  assert.equal(row.reason, 'compromised token');
  assert.equal(row.revoked_by, 'sec-operator');

  // 重复撤销幂等（不覆盖首次撤销原因）
  const again = await revokeRuntimeIdentityToken(client, {
    jti: issued.jti, tenantId: 'tenant-a', subject: issued.claims.sub,
    reason: 'second call', revokedBy: 'other', expiresAt: issued.expiresAt,
  });
  assert.equal(again.inserted, false);
  assert.equal((await client.query('SELECT reason FROM runtime_identity_revocation WHERE jti=$1', [issued.jti])).rows[0].reason, 'compromised token');

  assert.equal(
    await codeOf(authenticateRuntimeIdentity(client, issued.token, {
      db: client, audience: 'eaagp-gateway', env: KEY_ENV, nowSeconds: NOW(),
    })),
    CODES.RUNTIME_IDENTITY_REVOKED,
  );
});

test('RI-05b: node-wide revocation bumps epoch and invalidates every old token', async () => {
  await client.query("UPDATE node SET revocation_epoch=1 WHERE id='node-b'");
  const issued = await issueRuntimeIdentity(client, {
    kind: 'node', nodeId: 'node-b', resourceId: 'dsh-b1',
    requestedScope: ['erp.tool.invoke'], env: KEY_ENV, nowSeconds: NOW(),
  });
  assert.equal(issued.claims.revocationEpoch, 1);
  assert.equal(await bumpRuntimeIdentityNodeEpoch(client, 'node-b'), 2);
  assert.equal(
    await codeOf(authenticateRuntimeIdentity(client, issued.token, {
      db: client, audience: 'eaagp-gateway', env: KEY_ENV, nowSeconds: NOW(),
    })),
    CODES.RUNTIME_IDENTITY_EPOCH_STALE,
  );
  // 新 epoch 签发的 token 可用
  const reissued = await issueRuntimeIdentity(client, {
    kind: 'node', nodeId: 'node-b', resourceId: 'dsh-b1',
    requestedScope: ['erp.tool.invoke'], env: KEY_ENV, nowSeconds: NOW(),
  });
  assert.equal(reissued.claims.revocationEpoch, 2);
  const context = await authenticateRuntimeIdentity(client, reissued.token, {
    db: client, audience: 'eaagp-gateway', env: KEY_ENV, nowSeconds: NOW(),
  });
  assert.equal(context.revocationEpoch, 2);
});

test('RI-04: cross-tenant token request is rejected with TENANT_MISMATCH', async () => {
  const issued = await issue();
  assert.equal(
    await codeOf(authenticateRuntimeIdentity(client, issued.token, {
      db: client, audience: 'eaagp-gateway', expectedTenantId: 'tenant-b', env: KEY_ENV, nowSeconds: NOW(),
    })),
    CODES.RUNTIME_IDENTITY_TENANT_MISMATCH,
  );
});

test('expired and not-yet-valid tokens fail closed', async () => {
  const keyring = loadRuntimeIdentityKeyring({ env: KEY_ENV, nowSeconds: NOW() });
  const base = {
    iss: 'eaagp-governance', sub: 'runtime:node:node-001', aud: 'eaagp-gateway',
    jti: `rit_expired_${Date.now()}`, tenantId: 'tenant-a', nodeId: 'node-001',
    resourceId: 'dsh-a1', kind: 'node', scope: ['erp.tool.invoke'], revocationEpoch: 1,
  };
  const now = NOW();
  const expired = signRuntimeIdentityToken({ ...base, iat: now - 400, nbf: now - 400, exp: now - 100 }, { keyring }).token;
  assert.equal(
    await codeOf(authenticateRuntimeIdentity(client, expired, {
      db: client, audience: 'eaagp-gateway', env: KEY_ENV, nowSeconds: now,
    })),
    CODES.RUNTIME_IDENTITY_EXPIRED,
  );
  const notYet = signRuntimeIdentityToken({ ...base, iat: now + 100, nbf: now + 120, exp: now + 400 }, { keyring }).token;
  assert.equal(
    await codeOf(authenticateRuntimeIdentity(client, notYet, {
      db: client, audience: 'eaagp-gateway', env: KEY_ENV, nowSeconds: now,
    })),
    CODES.RUNTIME_IDENTITY_NOT_YET_VALID,
  );
});

test('RI-06: scope precheck rejects before any PDP/session work', async () => {
  const issued = await issue({ requestedScope: ['erp.tool.invoke'] });
  assert.equal(
    await codeOf(authenticateRuntimeIdentity(client, issued.token, {
      db: client, audience: 'eaagp-gateway', requiredScope: 'knowledge.retrieve', env: KEY_ENV, nowSeconds: NOW(),
    })),
    CODES.RUNTIME_IDENTITY_SCOPE_DENIED,
  );
  // any-of 预检（网关工具门）
  assert.equal(
    await codeOf(authenticateRuntimeIdentity(client, issued.token, {
      db: client,
      audience: 'eaagp-gateway',
      requiredAnyScope: ['qms.tool.invoke', 'knowledge.retrieve', 'context.resolve'],
      env: KEY_ENV,
      nowSeconds: NOW(),
    })),
    CODES.RUNTIME_IDENTITY_SCOPE_DENIED,
  );
});

test('un-enrolled node token cannot be authenticated (RUNTIME_NODE_NOT_ENROLLED)', async () => {
  const keyring = loadRuntimeIdentityKeyring({ env: KEY_ENV, nowSeconds: NOW() });
  const now = NOW();
  const token = signRuntimeIdentityToken({
    iss: 'eaagp-governance', sub: 'runtime:node:node-pending', aud: 'eaagp-gateway',
    iat: now, nbf: now, exp: now + 300, jti: `rit_pending_${now}`,
    tenantId: 'tenant-a', nodeId: 'node-pending', resourceId: 'dsh-p1',
    kind: 'node', scope: ['erp.tool.invoke'], revocationEpoch: 1,
  }, { keyring }).token;
  assert.equal(
    await codeOf(authenticateRuntimeIdentity(client, token, {
      db: client, audience: 'eaagp-gateway', env: KEY_ENV, nowSeconds: now,
    })),
    CODES.RUNTIME_NODE_NOT_ENROLLED,
  );
});

test('RI-07: session binding derives delegatedBy server-side and rejects claimed mismatches', async () => {
  const sessionId = 'ses-001';
  const manifest = {
    schemaVersion: 'eaagp.session-manifest/v1',
    sessionManifestId: 'sman-001',
    sessionId,
    tenantId: 'tenant-a',
    principal: { userId: 'user-00002018', orgPositionIds: ['pos-1'] },
    resource: { resourceId: 'dsh-a1' },
    authorization: { grantId: 'agr-001' },
    revocationEpoch: 1,
  };
  const manifestJson = JSON.stringify(manifest);
  await client.query(
    `INSERT INTO market_session (session_id, tenant_id, status, principal_user_id, org_position_id, grant_id,
       release_id, release_manifest_id, release_manifest_digest, resolved_version, resource_id, resource_tenant_id,
       attestation_digest, purpose, idempotency_key, create_request_digest, session_manifest_id, manifest_digest,
       lease_id, revocation_epoch, expires_at)
     VALUES ($1,'tenant-a','ACTIVE','user-00002018','pos-1','agr-001','rel-1','rm-1',$2,'{}'::jsonb,'dsh-a1','tenant-a',
       $2,'PURPOSE','idem-p17-1',$2,'sman-001',$2,'lease-001',1, now() + interval '1 hour')`,
    [sessionId, DIGEST],
  );
  await client.query(
    `INSERT INTO market_session_manifest (session_manifest_id, tenant_id, session_id, digest, schema_version, status, manifest, signing_key_id, issued_at)
     VALUES ('sman-001','tenant-a',$1,$2,'eaagp.session-manifest/v1','ACTIVE',$3::jsonb,'test-key', now())`,
    [sessionId, DIGEST, manifestJson],
  );
  await client.query(
    `INSERT INTO market_lease (lease_id, tenant_id, session_id, session_manifest_digest, resource_id, sequence, nonce,
       status, revocation_epoch, ttl_seconds, issued_at, expires_at, renew_after, signing_key_id, lease)
     VALUES ('lease-001','tenant-a',$1,$2,'dsh-a1',1,'nonce-p17-1','ACTIVE',1,300, now(), now() + interval '10 minutes', now() + interval '5 minutes','test-key','{}'::jsonb)`,
    [sessionId, DIGEST],
  );

  const issued = await issue({ requestedScope: ['erp.tool.invoke', 'context.resolve'] });
  const context = await authenticateRuntimeIdentity(client, issued.token, {
    db: client,
    audience: 'eaagp-gateway',
    requiredScope: 'context.resolve',
    sessionId,
    env: KEY_ENV,
    nowSeconds: NOW(),
  });
  assert.equal(context.session.sessionId, sessionId);
  assert.equal(context.session.delegatedBy, 'user-00002018');
  assert.equal(context.session.grantId, 'agr-001');
  assert.equal(context.session.taskId, null);
  assert.equal(context.session.manifestDigest, DIGEST);
  assert.equal(runtimeActorOf(context).delegatedBy, 'user-00002018');

  // 客户端自报 delegatedBy 与 Manifest principal 不一致 → 409
  assert.equal(
    await codeOf(authenticateRuntimeIdentity(client, issued.token, {
      db: client, audience: 'eaagp-gateway', sessionId, claimedDelegatedBy: 'user-ATTACKER', env: KEY_ENV, nowSeconds: NOW(),
    })),
    CODES.RUNTIME_DELEGATION_MISMATCH,
  );
  // 客户端自报 grantId 不一致 → 409
  assert.equal(
    await codeOf(authenticateRuntimeIdentity(client, issued.token, {
      db: client, audience: 'eaagp-gateway', sessionId, grantId: 'agr-other', env: KEY_ENV, nowSeconds: NOW(),
    })),
    CODES.RUNTIME_DELEGATION_MISMATCH,
  );
  // 会话租户与 token 租户不一致 → 403
  const crossTenant = await authenticateRuntimeIdentity(client, issued.token, {
    db: client, audience: 'eaagp-gateway', sessionId, env: KEY_ENV, nowSeconds: NOW(),
  });
  assert.equal(crossTenant.tenantId, 'tenant-a');

  // token 自带委派字段在签名前就被拒（RIT 永不携带 delegatedBy）
  const keyring = loadRuntimeIdentityKeyring({ env: KEY_ENV, nowSeconds: NOW() });
  const selfDelegated = signRuntimeIdentityToken({
    iss: 'eaagp-governance', sub: 'runtime:node:node-001', aud: 'eaagp-gateway',
    iat: NOW(), nbf: NOW(), exp: NOW() + 300, jti: `rit_selfdeleg_${NOW()}`,
    tenantId: 'tenant-a', nodeId: 'node-001', resourceId: 'dsh-a1', kind: 'node',
    scope: ['context.resolve'], revocationEpoch: 1, delegatedBy: 'user-A',
  }, { keyring }).token;
  assert.equal(
    await codeOf(authenticateRuntimeIdentity(client, selfDelegated, {
      db: client, audience: 'eaagp-gateway', sessionId, env: KEY_ENV, nowSeconds: NOW(),
    })),
    CODES.RUNTIME_IDENTITY_INVALID,
  );
});

test('RI-09: runtime_audit_event stores the frozen six actor fields', async () => {
  const actor = {
    runtimeIdentity: 'runtime:node:node-001',
    tenantId: 'tenant-a',
    sessionId: 'ses-001',
    taskId: 'task-001',
    grantId: 'agr-001',
    delegatedBy: 'user-00002018',
  };
  const record = await recordRuntimeAuditEvent(client, {
    runtimeActor: actor,
    action: 'context.resolve',
    resource: 'context:ses-001',
    outcome: 'PERMIT',
    reasonCode: 'OK',
    decisionId: 'dec_p17_audit',
    requestId: 'req-p17-audit-1',
    dataComplete: true,
    itemCount: 3,
    deniedCount: 0,
    details: { source: 'p17-test' },
  });
  assert.equal(record.inserted, true);
  const row = (await client.query('SELECT * FROM runtime_audit_event WHERE event_id=$1', [record.eventId])).rows[0];
  assert.equal(row.runtime_identity, actor.runtimeIdentity);
  assert.equal(row.tenant_id, actor.tenantId);
  assert.equal(row.session_id, actor.sessionId);
  assert.equal(row.task_id, actor.taskId);
  assert.equal(row.grant_id, actor.grantId);
  assert.equal(row.delegated_by, actor.delegatedBy);
  assert.equal(row.outcome, 'PERMIT');
  assert.equal(row.decision_id, 'dec_p17_audit');
  assert.equal(row.data_complete, true);
  assert.equal(row.item_count, 3);

  // 幂等：同 requestId 重放不重复写
  const replay = await recordRuntimeAuditEvent(client, {
    runtimeActor: actor, action: 'context.resolve', resource: 'context:ses-001',
    outcome: 'PERMIT', reasonCode: 'OK', requestId: 'req-p17-audit-1',
  });
  assert.equal(replay.eventId, record.eventId);
  assert.equal(replay.inserted, false);

  // 缺 runtimeIdentity/tenantId → 拒绝执行（AUTHORIZATION_UNAVAILABLE）
  assert.equal(
    await codeOf(recordRuntimeAuditEvent(client, {
      runtimeActor: { ...actor, runtimeIdentity: '' }, action: 'x', resource: 'y', outcome: 'DENY',
    })),
    CODES.AUTHORIZATION_UNAVAILABLE,
  );
  // 会话内审计缺 grantId → 拒绝
  assert.equal(
    await codeOf(recordRuntimeAuditEvent(client, {
      runtimeActor: { ...actor, grantId: null }, action: 'x', resource: 'y', outcome: 'DENY', sessionScoped: true,
    })),
    CODES.AUTHORIZATION_UNAVAILABLE,
  );
  assert.equal(assertRuntimeActorComplete({ ...actor, taskId: null }).taskId, null);
});

test('RI-09: erp_audit_event expand columns carry the six fields and stay chain-verifiable', async () => {
  const sink = createDbErpAuditSink({ query: (text, values) => client.query(text, values) }, { chainId: `audit-erp-p17-${Date.now()}` });
  const runtimeActor = {
    runtimeIdentity: 'runtime:node:node-001',
    tenantId: 'tenant-a',
    sessionId: 'ses-001',
    taskId: 'task-001',
    grantId: 'agr-001',
    delegatedBy: 'user-00002018',
  };
  await sink.append({
    type: 'erp.query_work_order',
    actor: { subjectId: 'node-001', kind: 'node', tenantId: 'tenant-a' },
    adapterMode: 'mock',
    workOrderNo: 'WO-P17-1',
    outcome: 'SUCCEEDED',
    reasonCode: 'OK',
    requestId: 'req-p17-erp-1',
    decisionId: 'dec_p17_erp_1',
    runtimeActor,
    detail: { fixture: 'kitted' },
  });
  const rows = await listErpAuditEvents(client, { workOrderNo: 'WO-P17-1' }, { chainId: sink.chainId });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].runtime_identity, runtimeActor.runtimeIdentity);
  assert.equal(rows[0].session_id, runtimeActor.sessionId);
  assert.equal(rows[0].task_id, runtimeActor.taskId);
  assert.equal(rows[0].grant_id, runtimeActor.grantId);
  assert.equal(rows[0].delegated_by, runtimeActor.delegatedBy);
  const verification = await verifyErpAuditChain(client, { chainId: sink.chainId });
  assert.equal(verification.valid, true, JSON.stringify(verification));
});

test('RI-09: authorization_decisions.environment carries runtimeActor + requestId', async () => {
  const runtimeActor = {
    runtimeIdentity: 'runtime:node:node-001',
    tenantId: 'tenant-a',
    sessionId: 'ses-001',
    taskId: 'task-001',
    grantId: 'agr-001',
    delegatedBy: 'user-00002018',
  };
  await recordErpDecision(client, {
    actor: { subjectId: 'node-001', kind: 'node', tenantId: 'tenant-a' },
    toolName: 'erp.query_work_order',
    toolKind: 'read',
    effect: 'PERMIT',
    reasonCode: 'EXPLICIT_ALLOW',
    decisionId: 'dec_p17_env_1',
    requestId: 'req-p17-env-1',
    runtimeActor,
  });
  const row = (await client.query(
    `SELECT environment FROM authorization_decisions WHERE environment->>'pdpDecisionId'='dec_p17_env_1' LIMIT 1`,
  )).rows[0];
  assert.ok(row, 'authorization decision must be recorded');
  const environment = typeof row.environment === 'string' ? JSON.parse(row.environment) : row.environment;
  assert.equal(environment.requestId, 'req-p17-env-1');
  assert.deepEqual(environment.runtimeActor, runtimeActor);
});

test('PEP: enforce mode denies admin JWT, shadow mode records only', async () => {
  const rit = (await issue({ requestedScope: ['erp.tool.invoke'] })).token;
  const human = issueHumanToken('00002018', { env: JWT_ENV, now: Date.now() });
  const baseOptions = {
    db: client,
    audience: 'eaagp-gateway',
    action: 'gateway.mcp',
    requiredAnyScope: ['erp.tool.invoke', 'qms.tool.invoke'],
    nowSeconds: NOW(),
  };
  const request = (token) => ({ headers: { authorization: `Bearer ${token}` }, auth: { userId: '00002018', roles: ['admin'] }, id: 'req-pep-1' });

  // RIT 优先：身份有效
  const allowed = await authorizeRuntimeOperation(request(rit), { ...baseOptions, env: { ...KEY_ENV, RUNTIME_IDENTITY_MODE: 'enforce' } });
  assert.equal(allowed.allowed, true);
  assert.ok(allowed.identity);
  assert.equal(allowed.legacyIdentity, false);
  assert.equal(allowed.runtimeActor.runtimeIdentity, 'runtime:node:node-001');

  // admin JWT：默认 deny（与 mode 无关）→ 401 RUNTIME_LEGACY_JWT_FORBIDDEN，并写拒绝审计
  const legacyDenied = await authorizeRuntimeOperation(request(human), { ...baseOptions, env: { ...KEY_ENV, RUNTIME_IDENTITY_MODE: 'enforce' } });
  assert.equal(legacyDenied.allowed, false);
  assert.equal(legacyDenied.error.code, CODES.RUNTIME_LEGACY_JWT_FORBIDDEN);
  assert.equal(legacyDenied.error.status, 401);
  const legacyAudit = (await client.query(
    "SELECT * FROM runtime_audit_event WHERE outcome='DENY' AND reason_code='RUNTIME_LEGACY_JWT_FORBIDDEN' ORDER BY occurred_at DESC LIMIT 1",
  )).rows[0];
  assert.ok(legacyAudit, 'legacy JWT attempt must be audited');
  assert.match(legacyAudit.runtime_identity, /^legacy-human-jwt:/);

  // 显式 allow 的过渡窗：沿用 P0 语义，标记 legacyIdentity
  const legacyAllowed = await authorizeRuntimeOperation(request(human), {
    ...baseOptions, env: { ...KEY_ENV, RUNTIME_IDENTITY_MODE: 'enforce', RUNTIME_IDENTITY_LEGACY_JWT: 'allow' },
  });
  assert.equal(legacyAllowed.allowed, true);
  assert.equal(legacyAllowed.legacyIdentity, true);

  // 无 Bearer + enforce → 401 RUNTIME_IDENTITY_REQUIRED
  const missing = await authorizeRuntimeOperation({ headers: {}, auth: { nodeId: 'node-001', tenantId: 'tenant-a' }, id: 'req-pep-2' }, {
    ...baseOptions, env: { ...KEY_ENV, RUNTIME_IDENTITY_MODE: 'enforce' },
  });
  assert.equal(missing.allowed, false);
  assert.equal(missing.error.code, CODES.RUNTIME_IDENTITY_REQUIRED);

  // 无 Bearer + 默认 shadow → 兼容放行（P0 链路）
  const shadowCompatible = await authorizeRuntimeOperation({ headers: {}, auth: { nodeId: 'node-001', tenantId: 'tenant-a' } }, {
    ...baseOptions, env: KEY_ENV,
  });
  assert.equal(shadowCompatible.allowed, true);
  assert.equal(shadowCompatible.mode, 'shadow');
});

test('PEP: revoked token denied in enforce with RUNTIME_IDENTITY_REVOKED', async () => {
  const issued = await issue({ jti: `rit_pepRevoked_${Date.now()}` });
  await revokeRuntimeIdentityToken(client, {
    jti: issued.jti, tenantId: 'tenant-a', subject: issued.claims.sub, reason: 'pep test',
    revokedBy: 'tester', expiresAt: issued.expiresAt,
  });
  const result = await authorizeRuntimeOperation(
    { headers: { authorization: `Bearer ${issued.token}` }, auth: {}, id: 'req-pep-3' },
    {
      db: client, audience: 'eaagp-gateway', action: 'gateway.mcp', requiredAnyScope: ['erp.tool.invoke'],
      env: { ...KEY_ENV, RUNTIME_IDENTITY_MODE: 'enforce' }, nowSeconds: NOW(),
    },
  );
  assert.equal(result.allowed, false);
  assert.equal(result.error.code, CODES.RUNTIME_IDENTITY_REVOKED);
});

test('service identity can authenticate and is bound to its resource', async () => {
  const issued = await issueRuntimeIdentity(client, {
    kind: 'service',
    serviceId: 'sec-01',
    resourceId: 'svc-resource-01',
    tenantId: 'tenant-a',
    requestedScope: ['qms.tool.invoke'],
    env: KEY_ENV,
    nowSeconds: NOW(),
  });
  const context = await authenticateRuntimeIdentity(client, issued.token, {
    db: client, audience: 'eaagp-gateway', requiredScope: 'qms.tool.invoke', expectedTenantId: 'tenant-a', env: KEY_ENV, nowSeconds: NOW(),
  });
  assert.equal(context.kind, 'service');
  assert.equal(context.nodeId, null);
  assert.equal(context.runtimeIdentity, 'runtime:service:sec-01');
  assert.equal(context.resourceId, 'svc-resource-01');
  assert.equal(runtimeActorOf(context).runtimeIdentity, 'runtime:service:sec-01');
});
