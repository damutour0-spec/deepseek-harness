// ACX-A-TYPE-CONTEXT.REFERENCE-CLOSURE：Context 的 REFERENCE 闭包（隔离库验收）。
//
// 与 Knowledge 同一套五项字段（M2 计划 §4.5 / §7-5）：
//   1. Provider（providerRef + active 绑定）
//   2. 精确版本（assetVersionId/version，PUBLISHED）
//   3. 身份（assetId/ref + 租户一致）
//   4. 内容完整性（digest = 声明 canonical JSON 复算值）
//   5. 验证结果（精确版本 + Digest 上的 passed `context.provider-contract/1` 评估）
//
// 覆盖：
//   - 纯函数：五项字段缺任一 → CONTEXT_REFERENCE_CLOSURE_INCOMPLETE；Entry / Closure 两个层级。
//   - 正向（隔离库）：Provider 发布 → RolePackage → BuildArtifact → ReleaseManifest CONTEXT 条目带齐五项
//     → SessionManifest 签名覆盖 → 验签通过。
//   - 反向（隔离库）：Provider 未绑定 / providerRef 漂移 / 版本未发布 / 身份不一致 / 内容摘要不符 /
//     评估未通过 / 无评估结果 → 拒绝签发 ReleaseManifest（不落 release_manifest 行）。
//   - `materialized=false`：实时 resolve 返回来源引用但不产生新的 AssetVersion；外部正文不进入
//     ReleaseManifest / SessionManifest / asset_version / asset_artifact；节点侧登记只用引用字段
//     （materialized=false、registered=true、不落盘、无正文）。
//
// 真实性边界：Embedded PostgreSQL 一次性隔离库 + Fastify inject + 进程内 request-facts Provider；
// 不连接生产、不执行生产迁移、不改 node-agent。
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { after, before } from 'node:test';
import Fastify from 'fastify';
import { bootEmbeddedPostgres, freePort } from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';

import { digestContent } from '../src/compiler.ts';
import { registerV1 } from '../src/v1.ts';
import { registerAssetIdentityRoutes } from '../src/assets/routes.ts';
import { registerContextStudio } from '../src/context-studio.ts';
import {
  getActiveReleaseManifest,
  issueReleaseManifest,
  verifyReleaseManifest,
} from '../src/asset-production.ts';
import {
  buildSessionManifest,
  verifySessionManifest,
} from '../src/delivery/session-manifest.ts';
import { applyAllMigrations, callJson } from './p1-context-fixtures.mjs';
import {
  CONTEXT_REFERENCE_CLOSURE_ERROR_CODES,
  assertContextReferenceClosureComplete,
  assertContextReferenceEntry,
  contextReferenceVerificationDigest,
  resolveContextReferenceClosure,
} from '../src/context/context-reference-closure.ts';
import { loadReleaseSigningConfig, keyIdForPublicKey } from '../src/release-signing.ts';
import { loadSessionEntries } from '../../node-agent/session-loader.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_acx_a_type_context_reference_closure_test';
const USER = 'mfg';
const PASS = 'mfg';
// Windows 中文用户名/非 ASCII 路径下 initdb 的路径字节问题：允许用 ASCII 数据目录覆盖。
const PG_DIR = process.env.ACX_CONTEXT_RELEASE_PGDATA || join(HERE, `../.pgdata-test-acx-a-context-release-${process.pid}`);
const TENANT = 'tenant-a';
const OTHER_TENANT = 'tenant-b';

const ASSET_ID = 'context.acx-closure';
const VERSION_LABEL = '1.2.0';
const VERSION_ID = `${ASSET_ID}@${VERSION_LABEL}`;
const PROVIDER_ID = 'cp.acx-context-closure';
const PROVIDER_REF = 'acx-closure-context@1.2.0';
const ROLE_ID = 'role.acx.context.closure';
const ROLE_PACKAGE_ID = `${ROLE_ID}@1.0.0`;
const RELEASE_ID = 'rel.acx.context.closure.positive';
const NEGATIVE_RELEASE_ID = 'rel.acx.context.closure.negative';
const D = (char) => `sha256:${char.repeat(64)}`;
const FOREIGN_BODY = `EXTERNAL-BODY-${Date.now()} 外部实时正文不得复制进引用闭包`;

const sha = (text) => `sha256:${digestContent(text).slice('sha256:'.length)}`;

function pureContextEntry(overrides = {}) {
  return {
    type: 'CONTEXT',
    ref: 'context.pure',
    assetId: 'context.pure',
    version: '1.2.0',
    assetVersionId: 'context.pure@1.2.0',
    indexBuildId: null,
    providerRef: 'pure-context@1.2.0',
    delivery: 'REFERENCE',
    digest: D('d'),
    accessScope: `tenant:${TENANT}`,
    required: true,
    mandatory: true,
    metadata: {
      schemaVersion: 'eaagp.context/v1',
      supportedSections: ['work', 'realtime'],
      freshnessSeconds: 30,
      sourceKind: 'request-facts',
      evaluationRunId: 'aer.ctx.pure',
      verificationDigest: D('e'),
    },
    ...overrides,
  };
}

function pureClosure(overrides = {}) {
  return {
    provider: { providerId: 'cp.pure', providerRef: 'pure-context@1.2.0', delivery: 'REFERENCE' },
    exactVersion: { assetId: 'context.pure', assetVersionId: 'context.pure@1.2.0', version: '1.2.0' },
    identity: { assetId: 'context.pure', assetVersionId: 'context.pure@1.2.0', tenantId: TENANT },
    contentIntegrity: { contentDigest: D('d'), declarationDigest: D('d'), schemaVersion: 'eaagp.context/v1' },
    verification: {
      evaluationRunId: 'aer.ctx.pure',
      gateVersion: 'context.provider-contract/1',
      status: 'passed',
      verificationDigest: D('e'),
      verifiedAt: null,
    },
    ...overrides,
  };
}

let epg;
let pool;
let client;
let app;
let artifact;
let release;
let positiveManifest;
let sessionBuilt;
let contextRow;
let evalRun;

function codeOf(fn) {
  try {
    fn();
  } catch (error) {
    return { code: error.code ?? null, status: error.status ?? null, missingFields: error.details?.missingFields ?? [], message: error.message };
  }
  assert.fail('expected the call to throw');
}

async function expectReject(fn, code, extra = () => {}) {
  let caught = null;
  try {
    await fn();
  } catch (error) {
    caught = error;
  }
  assert.ok(caught, `expected rejection with ${code}`);
  assert.equal(caught.code, code, caught.message);
  assert.equal(caught.status, 409, caught.message);
  extra(caught);
}

before(async () => {
  process.env.AUTH_DISABLED = 'true';
  process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), 'acx-a-context-release-'));
  const pair = generateKeyPairSync('ed25519');
  process.env.RELEASE_SIGNING_PRIVATE_KEY = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  process.env.RELEASE_SIGNING_PUBLIC_KEY = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();

  try {
    epg = await bootEmbeddedPostgres({
      databaseDir: PG_DIR,
      user: USER,
      password: PASS,
      port: await freePort(),
      persistent: false,
      initdbFlags: ['--locale=C', '--encoding=UTF8'],
    });
  } catch (error) {
    const detail = `${error?.message ?? ''}`;
    if (!detail.includes('invalid byte sequence for encoding "UTF8"')) throw error;
    epg = await bootEmbeddedPostgres({
      databaseDir: `${PG_DIR}-sqlascii`,
      user: USER,
      password: PASS,
      port: await freePort(),
      persistent: false,
      initdbFlags: ['--locale=C', '--encoding=SQL_ASCII'],
    });
  }
  await epg.createDatabase(DB);
  const port = epg.options.port;
  client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  await client.connect();
  await applyAllMigrations(client);

  pool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 6 });
  app = Fastify({ logger: false });
  registerV1(app, pool);
  registerAssetIdentityRoutes(app, pool);
  registerContextStudio(app, pool);
  await app.ready();
});

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await client?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  for (const dir of new Set([PG_DIR, epg?.options?.databaseDir].filter(Boolean))) {
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
  }
});

/* ==================== 1. 纯函数：缺任一字段即拒绝 ==================== */

test('纯函数：CONTEXT Entry 五项字段缺任一 → CONTEXT_REFERENCE_CLOSURE_INCOMPLETE', () => {
  assert.doesNotThrow(() => assertContextReferenceEntry(pureContextEntry()));

  const cases = [
    ['provider', pureContextEntry({ providerRef: undefined })],
    ['provider', pureContextEntry({ delivery: 'ARTIFACT' })],
    ['exactVersion', pureContextEntry({ indexBuildId: 'kib.not-null' })],
    ['exactVersion', pureContextEntry({ version: 'latest' })],
    ['exactVersion', pureContextEntry({ assetVersionId: 'context.pure@9.9.9' })],
    ['identity', pureContextEntry({ assetId: 'context.other' })],
    ['identity', pureContextEntry({ ref: 'context.other' })],
    ['contentIntegrity', pureContextEntry({ digest: 'not-a-digest' })],
    ['verification', pureContextEntry({ metadata: { ...pureContextEntry().metadata, verificationDigest: undefined } })],
    ['verification', pureContextEntry({ metadata: { ...pureContextEntry().metadata, evaluationRunId: undefined } })],
  ];
  for (const [field, entry] of cases) {
    const failure = codeOf(() => assertContextReferenceEntry(entry));
    assert.equal(failure.code, CONTEXT_REFERENCE_CLOSURE_ERROR_CODES.CLOSURE_INCOMPLETE, JSON.stringify(failure));
    assert.equal(failure.status, 409);
    assert.ok(failure.missingFields.includes(field), `expected missingFields to include ${field}: ${JSON.stringify(failure.missingFields)}`);
  }
});

test('纯函数：Closure 五项字段缺任一 → CONTEXT_REFERENCE_CLOSURE_INCOMPLETE', () => {
  assert.doesNotThrow(() => assertContextReferenceClosureComplete(pureClosure()));
  for (const field of ['provider', 'exactVersion', 'identity', 'contentIntegrity', 'verification']) {
    const closure = { ...pureClosure(), [field]: null };
    const failure = codeOf(() => assertContextReferenceClosureComplete(closure));
    assert.equal(failure.code, CONTEXT_REFERENCE_CLOSURE_ERROR_CODES.CLOSURE_INCOMPLETE);
    assert.ok(failure.missingFields.includes(field), `expected missingFields to include ${field}: ${JSON.stringify(failure.missingFields)}`);
  }
});

/* ==================== 2. 夹具：Context Provider 资产化 + 发布 ==================== */

test('夹具：Provider 发布产生不可变版本、内容摘要与 passed 评估证据', async () => {
  const created = await callJson(app, 'POST', '/api/v1/context-providers', {
    id: PROVIDER_ID,
    name: 'ACX reference closure context',
    sourceKind: 'request-facts',
    supportedScopes: [],
    freshnessSeconds: 30,
    authRequirements: { roles: [] },
    assetId: ASSET_ID,
    assetVersion: VERSION_LABEL,
    providerRef: PROVIDER_REF,
    tenantId: TENANT,
    publish: true,
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.assetization.state, 'PUBLISHED');
  assert.equal(created.body.assetization.assetVersionId, VERSION_ID);
  assert.equal(created.body.assetization.delivery, 'REFERENCE');

  contextRow = (await client.query(
    `SELECT av.*, ad.tenant_id AS definition_tenant_id
       FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id
      WHERE av.id=$1`,
    [VERSION_ID],
  )).rows[0];
  assert.ok(contextRow, 'context asset version must exist');
  assert.equal(contextRow.lifecycle_state, 'PUBLISHED');
  assert.equal(contextRow.eval_status, 'passed', 'publish must project the passed evaluation into eval_status');
  assert.equal(contextRow.type_schema_version, 'eaagp.context/v1');
  assert.equal(contextRow.content_digest, digestContent(contextRow.schema), 'content_digest must equal canonical declaration digest');
  assert.equal(contextRow.definition_tenant_id, TENANT);

  evalRun = (await client.query(
    `SELECT * FROM asset_evaluation_runs
      WHERE asset_version_id=$1 AND content_digest=$2 AND gate_version='context.provider-contract/1' AND status='passed'
      ORDER BY finished_at DESC NULLS LAST, created_at DESC LIMIT 1`,
    [VERSION_ID, contextRow.content_digest],
  )).rows[0];
  assert.ok(evalRun, 'a passed context.provider-contract/1 evaluation run must exist');
  assert.ok(Array.isArray(evalRun.checks) && evalRun.checks.length > 0);
  assert.ok(evalRun.checks.every((check) => check.status === 'passed'));

  const closure = await resolveContextReferenceClosure(pool, { versionRow: contextRow, tenantId: TENANT });
  assert.equal(closure.provider.providerRef, PROVIDER_REF);
  assert.equal(closure.exactVersion.assetVersionId, VERSION_ID);
  assert.equal(closure.identity.assetId, ASSET_ID);
  assert.equal(closure.contentIntegrity.contentDigest, contextRow.content_digest);
  assert.equal(closure.contentIntegrity.declarationDigest, contextRow.content_digest);
  assert.equal(closure.verification.evaluationRunId, evalRun.id);
  assert.equal(closure.verification.verificationDigest, contextReferenceVerificationDigest(evalRun));
  assert.equal(closure.verification.status, 'passed');
});

/* ==================== 3. 正向：ReleaseManifest / SessionManifest 带齐五项 ==================== */

test('正向：ReleaseManifest CONTEXT 条目带齐五项引用字段并进入 SessionManifest', async () => {
  const role = await callJson(app, 'POST', '/api/v1/roles', {
    id: ROLE_ID, name: 'ACX Context Closure Role', tenantId: TENANT,
  });
  assert.equal(role.status, 200, JSON.stringify(role.body));
  const rp = await callJson(app, 'POST', `/api/v1/roles/${ROLE_ID}/packages`, {
    versionLabel: '1.0.0',
    runtimeRequirements: { timeoutMs: 30000 },
    policies: { policyVersion: 'pol.acx.context', toolDeny: [] },
    assets: { contexts: [{ versionId: VERSION_ID }] },
  });
  assert.equal(rp.status, 200, JSON.stringify(rp.body));

  const build = await callJson(app, 'POST', '/api/v1/build-artifacts', { rolePackageId: ROLE_PACKAGE_ID });
  assert.equal(build.status, 200, JSON.stringify(build.body));
  artifact = build.body;
  assert.ok(artifact.id);
  assert.ok(artifact.content_digest);
  assert.equal(artifact.dependency_manifest.contexts.length, 1);
  assert.equal(artifact.dependency_manifest.contexts[0].assetVersionId, VERSION_ID);
  assert.equal(artifact.dependency_manifest.contexts[0].digest, contextRow.content_digest);

  const createdRelease = await callJson(app, 'POST', '/api/v1/package-releases', { id: RELEASE_ID, artifactId: artifact.id });
  assert.equal(createdRelease.status, 200, JSON.stringify(createdRelease.body));
  release = createdRelease.body;

  async function activateRelease(id) {
    await client.query(`UPDATE package_release SET status='ACTIVE' WHERE id=$1`, [id]);
    await client.query(
      `INSERT INTO evaluation_runs (id, tenant_id, artifact_id, content_digest, dataset_version, gate_version, status, finished_at, release_id, release_content_digest)
       VALUES ($1,$2,$3,$4,'ds.acx.context','artifact-technical-gate-v1','passed',now(),$5,$4)`,
      [`evr.${id}`, TENANT, artifact.id, artifact.content_digest, id],
    );
    await client.query(`UPDATE package_release SET evaluation_run_id=$2 WHERE id=$1`, [id, `evr.${id}`]);
  }
  await activateRelease(RELEASE_ID);

  const issued = await issueReleaseManifest(pool, { releaseId: RELEASE_ID, createdBy: 'dev' });
  positiveManifest = issued.manifest;
  const contextEntry = positiveManifest.entries.find((entry) => entry.type === 'CONTEXT');
  assert.ok(contextEntry, 'ReleaseManifest must carry a CONTEXT entry');

  // 五项字段：Provider、精确版本、身份、内容完整性、验证结果。
  assert.equal(contextEntry.providerRef, PROVIDER_REF, 'provider');
  assert.equal(contextEntry.delivery, 'REFERENCE');
  assert.equal(contextEntry.assetVersionId, VERSION_ID, 'exact version');
  assert.equal(contextEntry.version, VERSION_LABEL);
  assert.equal(contextEntry.indexBuildId, null);
  assert.equal(contextEntry.assetId, ASSET_ID, 'identity');
  assert.equal(contextEntry.ref, ASSET_ID);
  assert.equal(contextEntry.accessScope, `tenant:${TENANT}`);
  assert.equal(contextEntry.digest, contextRow.content_digest, 'content integrity');
  assert.equal(contextEntry.digest, digestContent(contextRow.schema));
  assert.equal(contextEntry.metadata.evaluationRunId, evalRun.id, 'verification result');
  assert.equal(contextEntry.metadata.verificationDigest, contextReferenceVerificationDigest(evalRun));
  assert.doesNotThrow(() => assertContextReferenceEntry(contextEntry));

  const releaseConfig = loadReleaseSigningConfig(process.env);
  assert.deepEqual(
    verifyReleaseManifest(positiveManifest, [{ keyId: releaseConfig.keyId, publicKey: releaseConfig.publicKey }]),
    { digestBound: true, signatureValid: true },
  );
  const active = await getActiveReleaseManifest(pool, RELEASE_ID);
  assert.equal(active.manifest.entries.find((entry) => entry.type === 'CONTEXT').metadata.verificationDigest, contextEntry.metadata.verificationDigest);

  // 签发后 AssetVersion 内容摘要不改写。
  const after = (await client.query('SELECT content_digest FROM asset_version WHERE id=$1', [VERSION_ID])).rows[0];
  assert.equal(after.content_digest, contextRow.content_digest);

  // SessionManifest：签名覆盖五项字段，验签通过。
  const sessionKey = generateKeyPairSync('ed25519');
  const leaseKey = generateKeyPairSync('ed25519');
  const signing = {
    privateKey: sessionKey.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKey: sessionKey.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
  signing.keyId = keyIdForPublicKey(signing.publicKey);
  const leaseSigning = {
    privateKey: leaseKey.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKey: leaseKey.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
  leaseSigning.keyId = keyIdForPublicKey(leaseSigning.publicKey);
  sessionBuilt = buildSessionManifest({
    principal: { userId: 'u.acx.context', orgPositionIds: ['pos.acx.context'] },
    grant: {
      grantId: 'grant.acx.context', tenantId: TENANT, status: 'ACTIVE', subject: { userId: 'u.acx.context' },
      releaseId: RELEASE_ID, releaseContentDigest: artifact.content_digest,
      allowedCapabilities: { skills: [], tools: [], contexts: [`${ASSET_ID}@${VERSION_LABEL}`], dataScopes: [] },
      revision: 1,
    },
    resource: {
      resourceId: 'dshres.acx.context', tenantId: TENANT, status: 'REGISTERED',
      attestationDigest: sha('attestation.acx.context'), attestationExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      runtimeVersion: '0.2.1',
    },
    releaseManifest: positiveManifest,
    releaseTrustedKeys: [{ keyId: releaseConfig.keyId, publicKey: releaseConfig.publicKey }],
    policyVersion: 'pol.acx.context',
    sessionId: 'ses.acx.context', sessionManifestId: 'sman.acx.context',
    nodeCapabilities: ['context.provider.v1'],
    signing,
    leaseSigning,
  });
  const sessionContext = sessionBuilt.manifest.entries.find((entry) => entry.type === 'CONTEXT');
  assert.ok(sessionContext);
  assert.equal(sessionContext.providerRef, PROVIDER_REF);
  assert.equal(sessionContext.assetVersionId, VERSION_ID);
  assert.equal(sessionContext.assetId, ASSET_ID);
  assert.equal(sessionContext.digest, contextRow.content_digest);
  assert.equal(sessionContext.metadata.evaluationRunId, evalRun.id);
  assert.equal(sessionContext.metadata.verificationDigest, contextReferenceVerificationDigest(evalRun));
  const verified = verifySessionManifest(sessionBuilt.manifest, {
    trustedKeys: [{ keyId: signing.keyId, publicKey: signing.publicKey }],
    expectedResourceId: 'dshres.acx.context',
    expectedTenantId: TENANT,
  });
  assert.equal(verified.ok, true, JSON.stringify(verified.failures));
  assert.deepEqual(sessionBuilt.manifest.authorization.allowedCapabilities.contexts, [`${ASSET_ID}@${VERSION_LABEL}`]);

  // 为反向用例准备一个尚未签发 Manifest 的 Release。
  const negativeRelease = await callJson(app, 'POST', '/api/v1/package-releases', { id: NEGATIVE_RELEASE_ID, artifactId: artifact.id });
  assert.equal(negativeRelease.status, 200, JSON.stringify(negativeRelease.body));
  await activateRelease(NEGATIVE_RELEASE_ID);
});

/* ==================== 4. 反向：缺任一字段拒绝进入可消费 Release ==================== */

test('反向：缺 Provider / 精确版本 / 身份 / 内容完整性 / 验证结果均拒绝签发 ReleaseManifest', async () => {
  const manifestCount = async () => Number((await client.query(
    'SELECT count(*)::int AS n FROM release_manifest WHERE release_id=$1',
    [NEGATIVE_RELEASE_ID],
  )).rows[0].n);
  const rejectNegative = async (code, extra) => {
    await expectReject(
      () => issueReleaseManifest(pool, { releaseId: NEGATIVE_RELEASE_ID, createdBy: 'dev' }),
      code,
      extra,
    );
    assert.equal(await manifestCount(), 0, 'rejected issuance must not leave a ReleaseManifest row');
  };

  // (a) 缺 Provider：绑定被停用 → CONTEXT_PROVIDER_ASSET_UNBOUND。
  await client.query(`UPDATE context_provider_definitions SET status='disabled' WHERE id=$1`, [PROVIDER_ID]);
  try {
    await rejectNegative('CONTEXT_PROVIDER_ASSET_UNBOUND', (error) => {
      assert.equal(error.details?.missingFields, undefined);
      assert.equal(error.details?.assetVersionId, VERSION_ID);
    });
  } finally {
    await client.query(`UPDATE context_provider_definitions SET status='active' WHERE id=$1`, [PROVIDER_ID]);
  }

  // (b) Provider 漂移：provider_ref 与声明不一致 → CONTEXT_PROVIDER_REF_MISMATCH。
  await client.query(`UPDATE context_provider_definitions SET provider_ref=$2 WHERE id=$1`, [PROVIDER_ID, 'acx-closure-drift@1.2.0']);
  try {
    await rejectNegative('CONTEXT_PROVIDER_REF_MISMATCH');
  } finally {
    await client.query(`UPDATE context_provider_definitions SET provider_ref=$2 WHERE id=$1`, [PROVIDER_ID, PROVIDER_REF]);
  }

  // (c) 缺精确版本：版本未 PUBLISHED → CONTEXT_PROVIDER_VERSION_NOT_PUBLISHED。
  await client.query(`UPDATE asset_version SET lifecycle_state='FROZEN' WHERE id=$1`, [VERSION_ID]);
  try {
    await rejectNegative('CONTEXT_PROVIDER_VERSION_NOT_PUBLISHED');
  } finally {
    await client.query(`UPDATE asset_version SET lifecycle_state='PUBLISHED' WHERE id=$1`, [VERSION_ID]);
  }

  // (d) 缺身份：绑定资产 id 与版本资产不一致 → CONTEXT_REFERENCE_CLOSURE_INCOMPLETE(missing identity)。
  await client.query(`UPDATE context_provider_definitions SET asset_id=$2 WHERE id=$1`, [PROVIDER_ID, 'context.acx-closure-other']);
  try {
    await rejectNegative(CONTEXT_REFERENCE_CLOSURE_ERROR_CODES.CLOSURE_INCOMPLETE, (error) => {
      assert.ok(error.details?.missingFields?.includes('identity'), JSON.stringify(error.details));
    });
  } finally {
    await client.query(`UPDATE context_provider_definitions SET asset_id=$2 WHERE id=$1`, [PROVIDER_ID, ASSET_ID]);
  }

  // (e) 缺内容完整性：content_digest 与声明复算不一致 → CONTEXT_REFERENCE_CONTENT_INTEGRITY_INVALID。
  await client.query(`UPDATE asset_version SET content_digest=$2 WHERE id=$1`, [VERSION_ID, D('0')]);
  try {
    await rejectNegative(CONTEXT_REFERENCE_CLOSURE_ERROR_CODES.CONTENT_INTEGRITY_INVALID, (error) => {
      assert.equal(error.details?.assetVersionId, VERSION_ID);
      assert.equal(error.details?.stored, D('0'));
    });
  } finally {
    await client.query(`UPDATE asset_version SET content_digest=$2 WHERE id=$1`, [VERSION_ID, contextRow.content_digest]);
  }

  // (f) 验证结果未通过 → CONTEXT_PROVIDER_EVALUATION_FAILED。
  await client.query(`UPDATE asset_evaluation_runs SET status='failed' WHERE id=$1`, [evalRun.id]);
  try {
    await rejectNegative('CONTEXT_PROVIDER_EVALUATION_FAILED');
  } finally {
    await client.query(`UPDATE asset_evaluation_runs SET status='passed' WHERE id=$1`, [evalRun.id]);
  }

  // (g) 缺验证结果：评估行被删 → CONTEXT_REFERENCE_VERIFICATION_MISSING。
  await client.query('DELETE FROM asset_evaluation_runs WHERE id=$1', [evalRun.id]);
  try {
    await rejectNegative(CONTEXT_REFERENCE_CLOSURE_ERROR_CODES.VERIFICATION_MISSING, (error) => {
      assert.equal(error.details?.assetVersionId, VERSION_ID);
      assert.equal(error.details?.gateVersion, 'context.provider-contract/1');
    });
  } finally {
    await client.query(
      `INSERT INTO asset_evaluation_runs
         (id, tenant_id, asset_version_id, content_digest, dataset_version, gate_version, status, checks, created_by, finished_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10)`,
      [evalRun.id, evalRun.tenant_id, evalRun.asset_version_id, evalRun.content_digest, evalRun.dataset_version,
        evalRun.gate_version, evalRun.status, JSON.stringify(evalRun.checks), evalRun.created_by, evalRun.finished_at],
    );
  }

  // 恢复后仍可成功签发（证明每次拒绝都由单点缺字段触发，不是状态被破坏）。
  const issued = await issueReleaseManifest(pool, { releaseId: NEGATIVE_RELEASE_ID, createdBy: 'dev' });
  assert.equal(issued.manifest.entries.find((entry) => entry.type === 'CONTEXT').metadata.evaluationRunId, evalRun.id);
  assert.equal(await manifestCount(), 1);
});

/* ==================== 5. materialized=false：等价产物是引用字段，不是外部正文 ==================== */

test('materialized=false：实时 resolve 不产生新 AssetVersion；外部正文不进入 Release/Manifest/DB', async () => {
  // 显式 PDP allow（action=context.resolve / resource=context-provider:<providerRef> / tenant）。
  await client.query(
    `INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES ($1,$2,'context.resolve',$3,'allow')`,
    ['context-runner', `context-provider:${PROVIDER_REF}`, TENANT],
  );
  const versionCountBefore = Number((await client.query('SELECT count(*)::int AS n FROM asset_version')).rows[0].n);
  const artifactCountBefore = Number((await client.query('SELECT count(*)::int AS n FROM asset_artifact')).rows[0].n);

  const resolved = await callJson(app, 'POST', `/api/v1/context-providers/${PROVIDER_ID}/resolve`, {
    principal: {
      kind: 'service', subjectId: 'svc.ctx-runner', userId: 'svc.ctx-runner',
      roles: ['context-runner'], scopes: [], tenantId: TENANT,
    },
    facts: [{ text: FOREIGN_BODY, sourceRef: 'mes.acx.external', version: 'v3', section: 'work' }],
  });
  assert.equal(resolved.status, 200, JSON.stringify(resolved.body));
  assert.equal(resolved.body.delivery, 'REFERENCE');
  assert.equal(resolved.body.reference.assetId, ASSET_ID);
  assert.equal(resolved.body.reference.assetVersionId, VERSION_ID);
  assert.equal(resolved.body.reference.providerRef, PROVIDER_REF);
  assert.equal(resolved.body.reference.assetContentDigest, contextRow.content_digest);
  assert.equal(resolved.body.reference.delivery, 'REFERENCE');
  // 实时解析结果只在响应中返回来源与片段；它不是新的 AssetVersion。
  assert.equal(resolved.body.contextItems.length, 1);
  assert.equal(resolved.body.contextItems[0].text, FOREIGN_BODY);

  const versionCountAfter = Number((await client.query('SELECT count(*)::int AS n FROM asset_version')).rows[0].n);
  const artifactCountAfter = Number((await client.query('SELECT count(*)::int AS n FROM asset_artifact')).rows[0].n);
  assert.equal(versionCountAfter, versionCountBefore, 'runtime resolve must not create a new AssetVersion');
  assert.equal(artifactCountAfter, artifactCountBefore, 'runtime resolve must not create an artifact copy');

  // 外部正文未被复制进 ReleaseManifest / SessionManifest / 数据库行。
  assert.equal(JSON.stringify(positiveManifest).includes(FOREIGN_BODY), false);
  assert.equal(JSON.stringify(sessionBuilt.manifest).includes(FOREIGN_BODY), false);
  const manifestRows = (await client.query('SELECT manifest::text AS body FROM release_manifest WHERE release_id=$1', [RELEASE_ID])).rows;
  assert.equal(manifestRows.some((row) => row.body.includes(FOREIGN_BODY)), false);
  const sessionRows = (await client.query('SELECT manifest::text AS body FROM market_session_manifest WHERE session_id=$1', ['ses.acx.context'])).rows;
  assert.equal(sessionRows.some((row) => row.body.includes(FOREIGN_BODY)), false);
  const versionSchemas = (await client.query('SELECT schema::text AS body FROM asset_version')).rows;
  assert.equal(versionSchemas.some((row) => row.body.includes(FOREIGN_BODY)), false);

  // SessionManifest CONTEXT 条目：五项齐全且不复制正文。
  const sessionEntry = sessionBuilt.manifest.entries.find((entry) => entry.type === 'CONTEXT');
  assert.equal(JSON.stringify(sessionEntry).includes(FOREIGN_BODY), false);
  assert.equal(sessionEntry.providerRef, PROVIDER_REF);
  assert.equal(sessionEntry.assetVersionId, VERSION_ID);
  assert.equal(sessionEntry.assetId, ASSET_ID);
  assert.equal(sessionEntry.digest, contextRow.content_digest);
  assert.equal(sessionEntry.metadata.verificationDigest, contextReferenceVerificationDigest(evalRun));

  // 节点侧（不改 node-agent）按 REFERENCE 只登记引用：materialized=false、不写正文、不落盘。
  const artifactRoot = mkdtempSync(join(tmpdir(), 'acx-a-context-node-'));
  try {
    const report = await loadSessionEntries({
      manifest: sessionBuilt.manifest,
      artifactRoot,
      applyConfig: async ({ entry, manifest }) => ({
        applied: true,
        digest: manifest?.runtimeConfig?.digest ?? entry.metadata?.runtimeConfigDigest ?? null,
        source: 'test-hook',
      }),
    });
    assert.equal(report.status, 'READY', JSON.stringify(report.failures));
    const record = report.loaded.find((item) => item.type === 'CONTEXT');
    assert.ok(record, 'node must register the CONTEXT reference');
    assert.equal(record.status, 'LOADED');
    assert.equal(record.delivery, 'REFERENCE');
    assert.equal(record.materialized, false);
    assert.equal(record.registered, true);
    assert.equal(record.path, undefined);
    assert.equal(record.providerRef, PROVIDER_REF);
    assert.equal(record.assetVersionId, VERSION_ID);
    assert.equal(record.assetId, ASSET_ID);
    assert.equal(record.digest, contextRow.content_digest);
    assert.equal(report.artifacts.some((item) => item.type === 'CONTEXT'), false);
    assert.equal(JSON.stringify(report).includes(FOREIGN_BODY), false);
    const refs = report.contextRefs;
    assert.equal(refs.length, 1);
    assert.equal(refs[0].assetVersionId, VERSION_ID);
    assert.equal(refs[0].providerRef, PROVIDER_REF);
    assert.equal(refs[0].digest, contextRow.content_digest);
    assert.equal(refs[0].materialized, undefined);
    assert.equal(JSON.stringify(refs).includes(FOREIGN_BODY), false);
  } finally {
    rmSync(artifactRoot, { recursive: true, force: true });
  }
});
