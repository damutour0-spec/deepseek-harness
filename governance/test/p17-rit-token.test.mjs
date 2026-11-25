// EAAGP-PHASE2-P1 / P1-7：RIT 签发 / 验签 / claims 契约 / kid 轮换（纯函数，无 DB）。
//
// 覆盖契约验收：
//   RI-01 签发后 claims 与 §2.1 逐项一致（exp-iat=300；无 delegatedBy/sessionId/taskId）
//   RI-02 TTL 超限 422 RUNTIME_IDENTITY_TTL_INVALID；错误密钥重签 → 401 INVALID
//   RI-03 受众不匹配 → 401 RUNTIME_IDENTITY_AUDIENCE_MISMATCH
//   RI-10 kid 轮换：过渡窗内旧 token 仍通过；窗后 401 RUNTIME_KEY_UNKNOWN
//   禁止字段（delegatedBy/sessionId/taskId/roles/isAdmin）出现即 401 INVALID
//   跨用途密钥复用（release/session 签名密钥）→ RUNTIME_IDENTITY_KEY_REUSED
//
// 测试密钥为进程内生成的 Ed25519 测试密钥（**非**生产 CA/密钥，不得作为生产验收结论）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import {
  RUNTIME_IDENTITY_AUDIENCES,
  RUNTIME_IDENTITY_DEFAULT_TTL_SECONDS,
  RUNTIME_IDENTITY_MAX_TTL_SECONDS,
  RUNTIME_IDENTITY_SCOPES,
  validateRuntimeIdentityClaims,
  looksLikeRuntimeIdentityToken,
  runtimeIdentityKeyId,
  runtimeIdentityJwks,
  loadRuntimeIdentityKeyring,
  signRuntimeIdentityToken,
  verifyRuntimeIdentityToken,
  decodeRuntimeIdentityToken,
  issueRuntimeIdentity,
  RUNTIME_IDENTITY_ERROR_CODES as CODES,
  runtimeIdentityScopeForAction,
} from '../src/runtime-identity/index.ts';
import { issueToken as issueHumanToken } from '../src/auth-tokens.ts';

const NOW = 1_795_000_000;

function keyPair() {
  const pair = generateKeyPairSync('ed25519');
  return {
    privateKey: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKey: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
}

const KEY_A = keyPair();
const KEY_B = keyPair();

function envFor(pair, extra = {}) {
  return {
    RUNTIME_IDENTITY_PRIVATE_KEY: pair.privateKey,
    RUNTIME_IDENTITY_KEY_PURPOSE: 'runtime-identity',
    ...extra,
  };
}

function claimsFixture(overrides = {}) {
  return {
    iss: 'eaagp-governance',
    sub: 'runtime:node:node-001',
    aud: 'eaagp-gateway',
    iat: NOW,
    nbf: NOW,
    exp: NOW + RUNTIME_IDENTITY_DEFAULT_TTL_SECONDS,
    jti: 'rit_7Qm2x9Kd4Vb1Nc8R',
    tenantId: 'tenant-a',
    nodeId: 'node-001',
    resourceId: 'dsh-a1b2',
    kind: 'node',
    scope: ['erp.tool.invoke', 'qms.tool.invoke', 'knowledge.retrieve', 'context.resolve'],
    revocationEpoch: 3,
    ...overrides,
  };
}

function errorCodeOf(fn) {
  try {
    fn();
  } catch (error) {
    return error?.code;
  }
  throw new Error('expected the call to throw');
}

async function errorCodeOfAsync(fn) {
  try {
    await fn();
  } catch (error) {
    return error?.code;
  }
  throw new Error('expected the call to throw');
}

/** 假 DB：只服务 `loadRuntimeIdentityNode` 的 SELECT（签发路径）。 */
function nodeDb(row = { id: 'node-001', tenant_id: 'tenant-a', enrollment_status: 'enrolled', revocation_epoch: 3, status: 'active' }) {
  return {
    query: async (sql) => (/FROM node WHERE id/.test(String(sql)) ? { rows: row ? [row] : [] } : { rows: [] }),
  };
}

test('RI-01: issued RIT carries exactly the frozen claims and a 300s TTL', async () => {
  const env = envFor(KEY_A);
  const keyring = loadRuntimeIdentityKeyring({ env, nowSeconds: NOW });
  const issued = await issueRuntimeIdentity(nodeDb(), {
    kind: 'node',
    nodeId: 'node-001',
    resourceId: 'dsh-a1b2',
    requestedScope: ['erp.tool.invoke', 'qms.tool.invoke', 'knowledge.retrieve', 'context.resolve'],
    ttlSeconds: 300,
    env,
    nowSeconds: NOW,
    keyring,
  });

  const decoded = decodeRuntimeIdentityToken(issued.token);
  assert.equal(decoded.header.alg, 'EdDSA');
  assert.equal(decoded.header.typ, 'EAAGP-RIT/v1');
  assert.equal(decoded.payload.iss, 'eaagp-governance');
  assert.equal(decoded.payload.sub, 'runtime:node:node-001');
  assert.equal(decoded.payload.aud, 'eaagp-gateway');
  assert.equal(decoded.payload.tenantId, 'tenant-a');
  assert.equal(decoded.payload.nodeId, 'node-001');
  assert.equal(decoded.payload.resourceId, 'dsh-a1b2');
  assert.equal(decoded.payload.kind, 'node');
  assert.equal(decoded.payload.revocationEpoch, 3);
  assert.equal(decoded.payload.exp - decoded.payload.iat, RUNTIME_IDENTITY_DEFAULT_TTL_SECONDS);
  assert.deepEqual([...decoded.payload.scope].sort(), ['context.resolve', 'erp.tool.invoke', 'knowledge.retrieve', 'qms.tool.invoke'].sort());
  // 禁止字段不得出现
  for (const forbidden of ['delegatedBy', 'sessionId', 'taskId', 'roles', 'isAdmin', 'admin']) {
    assert.equal(Object.hasOwn(decoded.payload, forbidden), false, `${forbidden} must not be present`);
  }
  // 验签 + claims 复验
  const verified = verifyRuntimeIdentityToken(issued.token, { keyring });
  const claims = validateRuntimeIdentityClaims(verified.payload, { nowSeconds: NOW, audience: 'eaagp-gateway' });
  assert.equal(claims.jti, issued.jti);
  assert.ok(Number.isInteger(claims.revocationEpoch) && claims.revocationEpoch >= 1);
  // 实际返回值
  assert.equal(issued.kid, keyring.active.kid);
  assert.equal(issued.expiresAt, new Date((NOW + 300) * 1000).toISOString());
  assert.equal(issued.scope.length, 4);
});

test('RI-02: TTL over the 3600s hard limit is 422 RUNTIME_IDENTITY_TTL_INVALID', async () => {
  const env = envFor(KEY_A);
  const code = await errorCodeOfAsync(() => issueRuntimeIdentity(nodeDb(), {
    kind: 'node', nodeId: 'node-001', resourceId: 'dsh-a1b2',
    requestedScope: ['erp.tool.invoke'], ttlSeconds: 4000, env, nowSeconds: NOW,
  }));
  assert.equal(code, CODES.RUNTIME_IDENTITY_TTL_INVALID);
  assert.equal(RUNTIME_IDENTITY_MAX_TTL_SECONDS, 3600);

  for (const bad of [0, -5, 1.5, Number.NaN]) {
    const badCode = await errorCodeOfAsync(() => issueRuntimeIdentity(nodeDb(), {
      kind: 'node', nodeId: 'node-001', resourceId: 'dsh-a1b2',
      requestedScope: ['erp.tool.invoke'], ttlSeconds: bad, env, nowSeconds: NOW,
    }));
    assert.equal(badCode, CODES.RUNTIME_IDENTITY_TTL_INVALID, `ttl=${bad}`);
  }
});

test('RI-02: a token re-signed with the wrong key fails signature verification (401 INVALID)', () => {
  const trusted = loadRuntimeIdentityKeyring({ env: envFor(KEY_A), nowSeconds: NOW });
  // 用 B 的 keyring 生产 token；攻击者把 header.kid 伪装成 A 的 kid。
  const attackerKeyring = loadRuntimeIdentityKeyring({ env: envFor(KEY_B), nowSeconds: NOW });
  const forged = signRuntimeIdentityToken(claimsFixture(), {
    keyring: attackerKeyring,
    key: { ...attackerKeyring.active, kid: trusted.active.kid },
  });
  assert.equal(errorCodeOf(() => verifyRuntimeIdentityToken(forged.token, { keyring: trusted })), CODES.RUNTIME_IDENTITY_INVALID);
});

test('RI-03: audience mismatch and unknown audience are rejected', () => {
  const keyring = loadRuntimeIdentityKeyring({ env: envFor(KEY_A), nowSeconds: NOW });
  const token = signRuntimeIdentityToken(claimsFixture({ aud: 'eaagp-runtime-resolve' }), { keyring }).token;
  const verified = verifyRuntimeIdentityToken(token, { keyring });
  assert.equal(
    errorCodeOf(() => validateRuntimeIdentityClaims(verified.payload, { nowSeconds: NOW, audience: 'eaagp-gateway' })),
    CODES.RUNTIME_IDENTITY_AUDIENCE_MISMATCH,
  );
  // 同 token 在正确受众端点通过
  assert.equal(validateRuntimeIdentityClaims(verified.payload, { nowSeconds: NOW, audience: 'eaagp-runtime-resolve' }).aud, 'eaagp-runtime-resolve');

  const other = signRuntimeIdentityToken(claimsFixture({ aud: 'other-service' }), { keyring }).token;
  assert.equal(
    errorCodeOf(() => validateRuntimeIdentityClaims(verifyRuntimeIdentityToken(other, { keyring }).payload, { nowSeconds: NOW })),
    CODES.RUNTIME_IDENTITY_AUDIENCE_MISMATCH,
  );
});

test('expiry / nbf semantics honour the 60s clock skew', () => {
  const keyring = loadRuntimeIdentityKeyring({ env: envFor(KEY_A), nowSeconds: NOW });
  const expired = signRuntimeIdentityToken(claimsFixture({ iat: NOW - 400, nbf: NOW - 400, exp: NOW - 100 }), { keyring }).token;
  assert.equal(
    errorCodeOf(() => validateRuntimeIdentityClaims(verifyRuntimeIdentityToken(expired, { keyring }).payload, { nowSeconds: NOW })),
    CODES.RUNTIME_IDENTITY_EXPIRED,
  );
  // 60s 偏移内仍接受
  const almost = signRuntimeIdentityToken(claimsFixture({ iat: NOW - 300, nbf: NOW - 300, exp: NOW - 30 }), { keyring }).token;
  assert.ok(validateRuntimeIdentityClaims(verifyRuntimeIdentityToken(almost, { keyring }).payload, { nowSeconds: NOW }));

  const future = signRuntimeIdentityToken(claimsFixture({ iat: NOW + 100, nbf: NOW + 120, exp: NOW + 420 }), { keyring }).token;
  assert.equal(
    errorCodeOf(() => validateRuntimeIdentityClaims(verifyRuntimeIdentityToken(future, { keyring }).payload, { nowSeconds: NOW })),
    CODES.RUNTIME_IDENTITY_NOT_YET_VALID,
  );

  const notYet = signRuntimeIdentityToken(claimsFixture({ iat: NOW + 10, nbf: NOW + 20, exp: NOW + 320 }), { keyring }).token;
  assert.ok(validateRuntimeIdentityClaims(verifyRuntimeIdentityToken(notYet, { keyring }).payload, { nowSeconds: NOW }));
});

test('forbidden delegation/authorization claims are rejected outright', () => {
  for (const forbidden of ['delegatedBy', 'sessionId', 'taskId', 'roles', 'isAdmin', 'admin', 'permissions', 'userId']) {
    const code = errorCodeOf(() => validateRuntimeIdentityClaims(claimsFixture({ [forbidden]: 'x' }), { nowSeconds: NOW }));
    assert.equal(code, CODES.RUNTIME_IDENTITY_INVALID, `forbidden claim ${forbidden} must be rejected`);
  }
});

test('claim invariants: kind/sub/nodeId/tenant/scope/jti/epoch', () => {
  const cases = [
    [{ kind: 'service' }, CODES.RUNTIME_IDENTITY_INVALID], // service 必须 nodeId=null 且 sub 一致
    [{ kind: 'human' }, CODES.RUNTIME_IDENTITY_NOT_NODE],
    [{ nodeId: null }, CODES.RUNTIME_IDENTITY_INVALID],
    [{ sub: 'runtime:node:other' }, CODES.RUNTIME_IDENTITY_INVALID],
    [{ tenantId: '*' }, CODES.RUNTIME_IDENTITY_INVALID],
    [{ tenantId: '' }, CODES.RUNTIME_IDENTITY_INVALID],
    [{ scope: [] }, CODES.RUNTIME_IDENTITY_INVALID],
    [{ scope: ['unknown.scope'] }, CODES.RUNTIME_IDENTITY_INVALID],
    [{ jti: 'short' }, CODES.RUNTIME_IDENTITY_INVALID],
    [{ revocationEpoch: 0 }, CODES.RUNTIME_IDENTITY_INVALID],
    [{ revocationEpoch: '3' }, CODES.RUNTIME_IDENTITY_INVALID],
    [{ iat: NOW, nbf: NOW - 1, exp: NOW + 60 }, CODES.RUNTIME_IDENTITY_INVALID], // nbf < iat
    [{ iat: NOW, nbf: NOW, exp: NOW + 4000 }, CODES.RUNTIME_IDENTITY_INVALID], // TTL 超限
    [{ iat: NOW, nbf: NOW + 60, exp: NOW + 300 }, CODES.RUNTIME_IDENTITY_INVALID], // nbf-iat > 30
  ];
  for (const [override, expected] of cases) {
    const code = errorCodeOf(() => validateRuntimeIdentityClaims(claimsFixture(override), { nowSeconds: NOW }));
    assert.equal(code, expected, JSON.stringify(override));
  }

  // service 身份合法形状（nodeId=null，resourceId 非空）
  const serviceClaims = validateRuntimeIdentityClaims(claimsFixture({
    kind: 'service',
    sub: 'runtime:service:sec-01',
    nodeId: null,
  }), { nowSeconds: NOW });
  assert.equal(serviceClaims.kind, 'service');
  assert.equal(serviceClaims.nodeId, null);
});

test('RI-10: kid rotation keeps old tokens valid inside the transition window, rejects them after retireAt', () => {
  const oldSigningKeyring = loadRuntimeIdentityKeyring({ env: envFor(KEY_A), nowSeconds: NOW });
  const oldToken = signRuntimeIdentityToken(claimsFixture(), { keyring: oldSigningKeyring }).token;
  const oldKid = oldSigningKeyring.active.kid;

  const retireAt = NOW + 600;
  const rotatingEnv = envFor(KEY_B, {
    RUNTIME_IDENTITY_VERIFICATION_KEYS: JSON.stringify([{ kid: oldKid, publicKey: KEY_A.publicKey, purpose: 'runtime-identity', retireAt: retireAt }]),
  });
  const insideWindow = loadRuntimeIdentityKeyring({ env: rotatingEnv, nowSeconds: NOW + 300 });
  assert.equal(verifyRuntimeIdentityToken(oldToken, { keyring: insideWindow }).kid, oldKid);
  // JWKS 在过渡窗内仍分发旧 kid（节点可预取）
  assert.ok(runtimeIdentityJwks(insideWindow).keys.some((key) => key.kid === oldKid));

  const afterWindow = loadRuntimeIdentityKeyring({ env: rotatingEnv, nowSeconds: retireAt + 1 });
  assert.equal(errorCodeOf(() => verifyRuntimeIdentityToken(oldToken, { keyring: afterWindow })), CODES.RUNTIME_KEY_UNKNOWN);
  assert.equal(runtimeIdentityJwks(afterWindow).keys.some((key) => key.kid === oldKid), false);

  // 新 key 签发的 token 在窗后仍有效
  const newToken = signRuntimeIdentityToken(claimsFixture({ jti: 'rit_newKidToken0001' }), { keyring: afterWindow }).token;
  assert.equal(verifyRuntimeIdentityToken(newToken, { keyring: afterWindow }).kid, afterWindow.active.kid);
});

test('kid is stable across PEM and base64url SPKI encodings', () => {
  const fromPem = runtimeIdentityKeyId(KEY_A.publicKey);
  const der = createPublicKey(KEY_A.publicKey).export({ type: 'spki', format: 'der' });
  const fromBase64Url = runtimeIdentityKeyId(Buffer.from(der).toString('base64url'));
  assert.equal(fromPem, fromBase64Url);

  const keyringPem = loadRuntimeIdentityKeyring({ env: { RUNTIME_IDENTITY_PUBLIC_KEY: KEY_A.publicKey }, nowSeconds: NOW });
  const keyringB64 = loadRuntimeIdentityKeyring({ env: { RUNTIME_IDENTITY_PUBLIC_KEY: Buffer.from(der).toString('base64url') }, nowSeconds: NOW });
  assert.equal(keyringPem.active, null); // verify-only
  assert.equal(keyringPem.verification[0].kid, keyringB64.verification[0].kid);
});

test('cross-purpose key reuse is rejected (release/session keys must not sign RIT)', () => {
  const code = errorCodeOf(() => loadRuntimeIdentityKeyring({
    env: {
      RUNTIME_IDENTITY_PRIVATE_KEY: KEY_A.privateKey,
      // 与 RIT 相同公钥被登记为发布签名用途 → 复用即拒
      RELEASE_SIGNING_PUBLIC_KEY: KEY_A.publicKey,
    },
    nowSeconds: NOW,
  }));
  assert.equal(code, CODES.RUNTIME_IDENTITY_KEY_REUSED);

  const badPurpose = errorCodeOf(() => loadRuntimeIdentityKeyring({
    env: { RUNTIME_IDENTITY_PRIVATE_KEY: KEY_A.privateKey, RUNTIME_IDENTITY_KEY_PURPOSE: 'release-manifest' },
    nowSeconds: NOW,
  }));
  assert.equal(badPurpose, CODES.RUNTIME_IDENTITY_KEY_REQUIRED);
});

test('shape detection distinguishes RIT from the P0 human JWT', () => {
  const keyring = loadRuntimeIdentityKeyring({ env: envFor(KEY_A), nowSeconds: NOW });
  const rit = signRuntimeIdentityToken(claimsFixture(), { keyring }).token;
  const human = issueHumanToken('00002018', { env: { JWT_SECRET: 'x'.repeat(32) }, now: NOW * 1000 });
  assert.equal(looksLikeRuntimeIdentityToken(rit), true);
  assert.equal(looksLikeRuntimeIdentityToken(human), false);
  assert.equal(looksLikeRuntimeIdentityToken('a.b.c'), false);
  assert.equal(looksLikeRuntimeIdentityToken(''), false);
  // 人类 token 两段，不能当 RIT 验签
  assert.equal(errorCodeOf(() => decodeRuntimeIdentityToken(human)), CODES.RUNTIME_IDENTITY_INVALID);
});

test('scope precheck mapping covers contract §2.2 actions', () => {
  assert.equal(runtimeIdentityScopeForAction('erp.tool.invoke'), 'erp.tool.invoke');
  assert.equal(runtimeIdentityScopeForAction('erp.update_work_order_status'), 'erp.tool.invoke');
  assert.equal(runtimeIdentityScopeForAction('knowledge.retrieve'), 'knowledge.retrieve');
  assert.equal(runtimeIdentityScopeForAction('context.resolve'), 'context.resolve');
  assert.equal(runtimeIdentityScopeForAction('mkt.session.read'), 'mkt.session.read');
  assert.equal(runtimeIdentityScopeForAction('session.manifest.read'), 'session.manifest.read');
  assert.equal(runtimeIdentityScopeForAction('sec.policy.write'), null);
  assert.equal(RUNTIME_IDENTITY_AUDIENCES.length, 2);
  assert.deepEqual([...RUNTIME_IDENTITY_SCOPES].length, 6);
});

test('issuance refuses non-enrolled nodes and cross-tenant requests', async () => {
  const env = envFor(KEY_A);
  const pending = await errorCodeOfAsync(() => issueRuntimeIdentity(
    nodeDb({ id: 'node-001', tenant_id: 'tenant-a', enrollment_status: 'pending', revocation_epoch: 1, status: 'registered' }),
    { kind: 'node', nodeId: 'node-001', resourceId: 'dsh-a1b2', requestedScope: ['erp.tool.invoke'], env, nowSeconds: NOW },
  ));
  assert.equal(pending, CODES.RUNTIME_NODE_NOT_ENROLLED);

  const crossTenant = await errorCodeOfAsync(() => issueRuntimeIdentity(nodeDb(), {
    kind: 'node', nodeId: 'node-001', resourceId: 'dsh-a1b2', tenantId: 'tenant-b',
    requestedScope: ['erp.tool.invoke'], env, nowSeconds: NOW,
  }));
  assert.equal(crossTenant, CODES.RUNTIME_IDENTITY_TENANT_MISMATCH);

  const missingResource = await errorCodeOfAsync(() => issueRuntimeIdentity(nodeDb(), {
    kind: 'node', nodeId: 'node-001', resourceId: '',
    requestedScope: ['erp.tool.invoke'], env, nowSeconds: NOW,
  }));
  assert.equal(missingResource, CODES.RUNTIME_IDENTITY_INVALID);

  // 已登记 scope 收窄时，越界请求被拒（RUNTIME_IDENTITY_SCOPE_DENIED）
  const narrowed = await errorCodeOfAsync(() => issueRuntimeIdentity(nodeDb(), {
    kind: 'node', nodeId: 'node-001', resourceId: 'dsh-a1b2',
    requestedScope: ['erp.tool.invoke', 'knowledge.retrieve'],
    env: { ...env, RUNTIME_IDENTITY_REGISTERED_SCOPES: JSON.stringify({ 'node:node-001': ['erp.tool.invoke'] }) },
    nowSeconds: NOW,
  }));
  assert.equal(narrowed, CODES.RUNTIME_IDENTITY_SCOPE_DENIED);
});

test('service identity: nodeId=null, resourceId required, revocationEpoch=1', async () => {
  const env = { ...envFor(KEY_A), SERVICE_TENANT_ID: 'tenant-svc' };
  const issued = await issueRuntimeIdentity(nodeDb(), {
    kind: 'service',
    serviceId: 'sec-01',
    resourceId: 'svc-resource-01',
    requestedScope: ['qms.tool.invoke'],
    env,
    nowSeconds: NOW,
  });
  assert.equal(issued.claims.sub, 'runtime:service:sec-01');
  assert.equal(issued.claims.nodeId, null);
  assert.equal(issued.claims.tenantId, 'tenant-svc');
  assert.equal(issued.claims.revocationEpoch, 1);
});
