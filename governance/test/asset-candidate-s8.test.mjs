// EAAGP-001 S8（TaskRun Candidate、脱敏/通用化、评审、回归证据与 Handoff）E0 测试。
//   - Candidate 只从 TaskRun 头字段派生 sourceDigest，来源幂等；
//   - 未脱敏/未评审/缺回归不能 Handoff；
//   - 脱敏移除密钥、屏蔽 PII；通用化替换租户/用户/TaskRun 标识；
//   - 评审绑定 candidateRevision，旧 revision 409；评审历史追加；
//   - E0/E2 证据标签冲突拒绝；Handoff 只创建普通 Draft，不创建 Version/Release；
//   - 来源撤权立即 BLOCKED 且拒绝 Handoff；跨租户 403/404。
// 真实 PostgreSQL（embedded-postgres）+ 全量迁移；E0 固定夹具，TaskRun 内容证据 E2 未覆盖。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerCandidateGovernanceRoutes } from '../src/candidates/routes.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_asset_s8_candidate_test';
const USER = 'mfg';
const PASS = 'mfg';
const previousAuthDisabled = process.env.AUTH_DISABLED;

let epg;
let rawPool;
let app;
let baseUrl;
const ownerA = {
  userId: 'u.owner-a', roles: ['operator'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a',
  permissions: ['run.task.read', 'ast.candidate.attachevidence'],
};
const memberB = { userId: 'u.member-b', roles: ['operator'], tenantIds: ['tenant-b'], defaultTenantId: 'tenant-b', permissions: ['run.task.read'] };
const encode = (value) => encodeURIComponent(value);
const DIGEST = `sha256:${'c'.repeat(64)}`;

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

async function runMigrations(client) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await client.query(statement);
  }
}

function authHeaders(auth) {
  return { 'x-test-auth': JSON.stringify(auth) };
}

async function call(method, path, options = {}) {
  const { auth = ownerA, body, headers = {} } = options;
  const requestHeaders = { ...authHeaders(auth), ...headers };
  if (body !== undefined) requestHeaders['content-type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, { method, headers: requestHeaders, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
}

const sourceSnapshot = {
  apiKey: 'sk-live-should-not-leak-0123456789',
  password: 'hunter2',
  ownerEmail: 'alice@example.com',
  phone: '13800138000',
  tenantId: 'tenant-a',
  owner: 'u.owner-a',
  taskRunId: 'run.s8.a',
  instructions: 'Summarize the order for tenant-a and notify u.owner-a',
};

async function createCandidate(taskRunId, snapshot = sourceSnapshot, auth = ownerA) {
  const res = await call('POST', '/api/v1/candidates', { auth, body: { sourceTaskRunId: taskRunId, candidateKind: 'skill', sourceSnapshot: snapshot } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
}

async function advanceToApproved(candidateId, expectedRevision) {
  const sanitized = await call('POST', `/api/v1/candidates/${encode(candidateId)}/transform`, { body: { type: 'SANITIZE', rules: ['remove-api-keys', 'mask-pii'] } });
  assert.equal(sanitized.status, 200, JSON.stringify(sanitized.body));
  const generalized = await call('POST', `/api/v1/candidates/${encode(candidateId)}/transform`, { body: { type: 'GENERALIZE', rules: ['extract-common-patterns'] } });
  assert.equal(generalized.status, 200, JSON.stringify(generalized.body));
  const review = await call('POST', `/api/v1/candidates/${encode(candidateId)}/review`, { body: { decision: 'APPROVE', candidateRevision: generalized.body.candidate.candidateRevision } });
  assert.equal(review.status, 200, JSON.stringify(review.body));
  const evidence = await call('POST', `/api/v1/candidates/${encode(candidateId)}/regression-evidence`, {
    body: { environmentLevel: 'E0', evidenceDigest: DIGEST, testResults: [{ name: 'fixed-fixture', passed: true }], externalSystemCalled: false, modelInvoked: false },
  });
  assert.equal(evidence.status, 200, JSON.stringify(evidence.body));
  assert.equal(evidence.body.candidateRevision, expectedRevision);
  return evidence.body;
}

before(async () => {
  process.env.AUTH_DISABLED = 'false';
  const port = await freePort();
  epg = new EmbeddedPostgres({ databaseDir: join(HERE, `../.pgdata-test-asset-s8-${process.pid}`), user: USER, password: PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);
  const client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  await client.connect();
  await runMigrations(client);
  await client.query(`INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind)
    VALUES ('asset.s8.skill','Skill','S8 Skill','u.owner-a','tenant-a','active','skill')`);
  await client.query("INSERT INTO role_definition (id, name, tenant_id, status) VALUES ('role.s8','S8 Role','tenant-a','active')");
  await client.query("INSERT INTO role_package (id, role_id, version_label, assets, policies, evaluation, content_digest) VALUES ('rp.s8','role.s8','1.0.0','{}','{}','{}','sha256:" + '1'.repeat(64) + "')");
  await client.query("INSERT INTO node (id, name, tenant_id) VALUES ('node.s8','S8 node','tenant-a')");
  await client.query("INSERT INTO runtime_instance (id, node_id, status) VALUES ('ri.s8','node.s8','active')");
  await client.query("INSERT INTO task_run (id, runtime_instance_id, role_package_id, status) VALUES ('run.s8.a','ri.s8','rp.s8','completed')");
  await client.query("INSERT INTO task_run (id, runtime_instance_id, role_package_id, status) VALUES ('run.s8.b','ri.s8','rp.s8','completed')");
  await client.query("INSERT INTO task_run (id, runtime_instance_id, role_package_id, status) VALUES ('run.s8.c','ri.s8','rp.s8','completed')");
  await client.query("INSERT INTO task_run (id, runtime_instance_id, role_package_id, status) VALUES ('run.s8.d','ri.s8','rp.s8','completed')");
  await client.query("INSERT INTO role_definition (id, name, tenant_id, status) VALUES ('role.s8b','S8 Role B','tenant-b','active')");
  await client.query("INSERT INTO role_package (id, role_id, version_label) VALUES ('rp.s8b','role.s8b','1.0.0')");
  await client.query("INSERT INTO task_run (id, runtime_instance_id, role_package_id, status) VALUES ('run.s8.bt','ri.s8','rp.s8b','completed')");
  await client.end();

  rawPool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 6 });
  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  registerCandidateGovernanceRoutes(app, rawPool);
  await app.listen({ port: 0, host: '127.0.0.1' });
  baseUrl = `http://127.0.0.1:${app.server.address().port}`;
});

after(async () => {
  await app?.close().catch(() => {});
  await rawPool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
  try { rmSync(join(HERE, `../.pgdata-test-asset-s8-${process.pid}`), { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
});

test('S8：没有 run.task.read 时不能读取 TaskRun 来源', async () => {
  const denied = await call('POST', '/api/v1/candidates', {
    auth: { ...ownerA, permissions: [] },
    body: { sourceTaskRunId: 'run.s8.a', candidateKind: 'skill', sourceSnapshot },
  });
  assert.equal(denied.status, 403, JSON.stringify(denied.body));
  assert.equal(denied.body.error.code, 'ACTION_DENIED');
  assert.equal(denied.body.error.details.action, 'run.task.read');
});

test('S8 Candidate：TaskRun 来源校验、sourceDigest、创建幂等且不返回原文', async () => {
  const created = await createCandidate('run.s8.a');
  assert.equal(created.status, 'SANITIZATION_PENDING');
  assert.equal(created.candidateRevision, 1);
  assert.equal(created.sourceTaskRunId, 'run.s8.a');
  assert.ok(created.sourceDigest.startsWith('sha256:'));
  assert.equal(created.sourceAuthority, 'TASK_RUN_CHAIN');
  assert.equal(created.sourceVerification.externalSystemCalled, false);
  assert.equal(created.sourceVerification.contentEvidenceLevel, 'E0');
  assert.deepEqual(created.gates, { sanitized: false, generalized: false, reviewed: false, regressed: false, sourceAuthorized: true });
  assert.equal(created.gatesComplete, false);
  assert.ok(!JSON.stringify(created).includes('sk-live'), 'raw source must never be returned');
  assert.equal(created.rawSourceReturned, undefined);

  const replay = await createCandidate('run.s8.a');
  assert.equal(replay.candidateId, created.candidateId);
  assert.equal(replay.idempotentReplay, true);

  const detail = await call('GET', `/api/v1/candidates/${encode(created.candidateId)}`);
  assert.equal(detail.status, 200, JSON.stringify(detail.body));
  assert.equal(detail.body.rawSourceReturned, false);
  assert.ok(!JSON.stringify(detail.body).includes('sk-live'));
  assert.equal(detail.body.productionReleased, false);
});

test('S8 门禁：未脱敏/未评审/缺回归均不能 Handoff', async () => {
  const created = await createCandidate('run.s8.b');
  const early = await call('POST', `/api/v1/candidates/${encode(created.candidateId)}/handoff`, { body: { assetId: 'asset.s8.skill' } });
  assert.equal(early.status, 400, JSON.stringify(early.body));
  assert.equal(early.body.error.code, 'CANDIDATE_GATE_INCOMPLETE');
  assert.ok(early.body.error.details.requiredGates.includes('sanitized'));

  const generalizeFirst = await call('POST', `/api/v1/candidates/${encode(created.candidateId)}/transform`, { body: { type: 'GENERALIZE' } });
  assert.equal(generalizeFirst.status, 409);
  assert.equal(generalizeFirst.body.error.code, 'CANDIDATE_SANITIZATION_REQUIRED');
});

test('S8 脱敏与通用化：密钥移除、PII 屏蔽、标识替换，输出可复验', async () => {
  const created = await createCandidate('run.s8.a');
  const sanitized = await call('POST', `/api/v1/candidates/${encode(created.candidateId)}/transform`, {
    body: { type: 'SANITIZE', rules: ['remove-api-keys', 'mask-pii'], candidateRevision: 1 },
  });
  assert.equal(sanitized.status, 200, JSON.stringify(sanitized.body));
  assert.equal(sanitized.body.transformationType, 'SANITIZE');
  assert.equal(sanitized.body.output.apiKey, '[REDACTED_SECRET]');
  assert.equal(sanitized.body.output.password, '[REDACTED_SECRET]');
  assert.equal(sanitized.body.output.ownerEmail, '[MASKED_PII]');
  assert.equal(sanitized.body.output.phone, '[MASKED_PII]');
  assert.ok(!JSON.stringify(sanitized.body.output).includes('sk-live'));
  assert.ok(sanitized.body.redactedPaths.includes('apiKey'));
  assert.equal(sanitized.body.candidate.gates.sanitized, true);
  assert.equal(sanitized.body.candidate.status, 'GENERALIZATION_PENDING');
  assert.equal(sanitized.body.candidate.candidateRevision, 2);

  const generalized = await call('POST', `/api/v1/candidates/${encode(created.candidateId)}/transform`, {
    body: { type: 'GENERALIZE', rules: ['extract-common-patterns'] },
  });
  assert.equal(generalized.status, 200, JSON.stringify(generalized.body));
  assert.equal(generalized.body.output.tenantId, '<TENANT>');
  assert.equal(generalized.body.output.owner, '<USER>');
  assert.ok(generalized.body.output.taskRunId.startsWith('<TASK_RUN>'));
  assert.ok(generalized.body.output.instructions.includes('<TENANT>') && generalized.body.output.instructions.includes('<USER>'));
  assert.equal(generalized.body.candidate.gates.generalized, true);
  assert.equal(generalized.body.candidate.status, 'REVIEW_PENDING');
  assert.equal(generalized.body.candidate.candidateRevision, 3);

  const replay = await call('POST', `/api/v1/candidates/${encode(created.candidateId)}/transform`, {
    body: { type: 'SANITIZE', rules: ['remove-api-keys', 'mask-pii'], candidateRevision: 1 },
  });
  assert.equal(replay.status, 200);
  assert.equal(replay.body.idempotentReplay, true);
  assert.equal(replay.body.transformationId, sanitized.body.transformationId);
});

test('S8 评审：旧 revision 409、历史追加；E0/E2 证据标签冲突拒绝', async () => {
  const created = await createCandidate('run.s8.b');
  const sanitized = await call('POST', `/api/v1/candidates/${encode(created.candidateId)}/transform`, { body: { type: 'SANITIZE' } });
  const generalized = await call('POST', `/api/v1/candidates/${encode(created.candidateId)}/transform`, { body: { type: 'GENERALIZE' } });
  assert.equal(sanitized.status, 200);
  assert.equal(generalized.status, 200);

  const stale = await call('POST', `/api/v1/candidates/${encode(created.candidateId)}/review`, {
    body: { decision: 'APPROVE', candidateRevision: sanitized.body.candidate.candidateRevision },
  });
  assert.equal(stale.status, 409, JSON.stringify(stale.body));
  assert.equal(stale.body.error.code, 'CANDIDATE_REVISION_CONFLICT');

  const approved = await call('POST', `/api/v1/candidates/${encode(created.candidateId)}/review`, {
    body: { decision: 'APPROVE', candidateRevision: generalized.body.candidate.candidateRevision, comments: 'looks good' },
  });
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  assert.equal(approved.body.status, 'REGRESSION_PENDING');
  assert.equal(approved.body.gates.reviewed, true);
  assert.equal(approved.body.candidateRevision, 4);
  assert.equal(approved.body.review.decision, 'APPROVE');
  assert.equal(approved.body.review.reviewerId, 'u.owner-a');

  const reviews = await call('GET', `/api/v1/candidates/${encode(created.candidateId)}/reviews`);
  assert.equal(reviews.status, 200);
  assert.equal(reviews.body.total, 1);

  const earlyHandoff = await call('POST', `/api/v1/candidates/${encode(created.candidateId)}/handoff`, { body: { assetId: 'asset.s8.skill' } });
  assert.equal(earlyHandoff.status, 400);
  assert.equal(earlyHandoff.body.error.code, 'CANDIDATE_GATE_INCOMPLETE');
  assert.ok(earlyHandoff.body.error.details.missingGates.includes('regressed'));

  const missingEvidenceAction = await call('POST', `/api/v1/candidates/${encode(created.candidateId)}/regression-evidence`, {
    auth: { ...ownerA, permissions: ['run.task.read'] },
    body: { environmentLevel: 'E0', evidenceDigest: DIGEST, testResults: [], externalSystemCalled: false, modelInvoked: false },
  });
  assert.equal(missingEvidenceAction.status, 403, JSON.stringify(missingEvidenceAction.body));
  assert.equal(missingEvidenceAction.body.error.code, 'ACTION_DENIED');

  const e2WithoutCall = await call('POST', `/api/v1/candidates/${encode(created.candidateId)}/regression-evidence`, {
    body: { environmentLevel: 'E2', evidenceDigest: DIGEST, testResults: [], externalSystemCalled: false, modelInvoked: false },
  });
  assert.equal(e2WithoutCall.status, 422);
  assert.equal(e2WithoutCall.body.error.code, 'EVIDENCE_LABEL_CONFLICT');

  const e0WithCall = await call('POST', `/api/v1/candidates/${encode(created.candidateId)}/regression-evidence`, {
    body: { environmentLevel: 'E0', evidenceDigest: DIGEST, testResults: [], externalSystemCalled: true, modelInvoked: false },
  });
  assert.equal(e0WithCall.status, 422);
  assert.equal(e0WithCall.body.error.code, 'EVIDENCE_LABEL_CONFLICT');

  const evidence = await call('POST', `/api/v1/candidates/${encode(created.candidateId)}/regression-evidence`, {
    body: { environmentLevel: 'E0', evidenceDigest: DIGEST, testResults: [{ name: 'fixture', passed: true }], externalSystemCalled: false, modelInvoked: false },
  });
  assert.equal(evidence.status, 200, JSON.stringify(evidence.body));
  assert.equal(evidence.body.status, 'APPROVED');
  assert.equal(evidence.body.gates.regressed, true);
  assert.equal(evidence.body.candidateRevision, 5);
  assert.equal(evidence.body.evidence.evidenceLabel, 'E0_FIXED_FIXTURE');
});

test('S8 Handoff：只创建普通 Draft，不创建 Version；重复 Handoff 幂等', async () => {
  const created = await createCandidate('run.s8.c');
  await advanceToApproved(created.candidateId, 5);
  const versionsBefore = (await rawPool.query("SELECT count(*)::int AS n FROM asset_version WHERE asset_id='asset.s8.skill'")).rows[0].n;

  const handoff = await call('POST', `/api/v1/candidates/${encode(created.candidateId)}/handoff`, {
    body: { assetId: 'asset.s8.skill', candidateRevision: 5 },
  });
  assert.equal(handoff.status, 200, JSON.stringify(handoff.body));
  assert.equal(handoff.body.status, 'HANDED_OFF');
  assert.equal(handoff.body.productionReleased, false);
  assert.equal(handoff.body.frozenVersionCreated, false);
  assert.ok(handoff.body.assetDraftId);
  assert.ok(handoff.body.handoffDigest.startsWith('sha256:'));
  const draft = (await rawPool.query('SELECT * FROM asset_drafts WHERE id=$1', [handoff.body.assetDraftId])).rows[0];
  assert.equal(draft.asset_id, 'asset.s8.skill');
  assert.equal(draft.content.source.candidateId, created.candidateId);
  assert.equal(draft.content.source.candidateRevision, 5);
  assert.equal((await rawPool.query("SELECT count(*)::int AS n FROM asset_version WHERE asset_id='asset.s8.skill'")).rows[0].n, versionsBefore, 'handoff must not create a frozen version');
  assert.equal((await rawPool.query('SELECT count(*)::int AS n FROM candidate_handoffs WHERE candidate_id=$1', [created.candidateId])).rows[0].n, 1);

  const replay = await call('POST', `/api/v1/candidates/${encode(created.candidateId)}/handoff`, { body: { assetId: 'asset.s8.skill' } });
  assert.equal(replay.status, 200, JSON.stringify(replay.body));
  assert.equal(replay.body.reusedExistingResult, true);
  assert.equal(replay.body.assetDraftId, handoff.body.assetDraftId);

  const workspace = await call('GET', `/api/v1/candidates/${encode(created.candidateId)}/workspace`);
  assert.equal(workspace.status, 200, JSON.stringify(workspace.body));
  assert.equal(workspace.body.legacyFlywheelEquivalent, false);
  assert.ok(workspace.body.timeline.some((item) => item.type === 'HANDOFF'));
  assert.deepEqual(workspace.body.environmentLevels, ['E0']);
});

test('S8 来源撤权：TaskRun revoked 后 BLOCKED 且拒绝 Handoff；跨租户创建/读取拒绝', async () => {
  const created = await createCandidate('run.s8.d');
  await advanceToApproved(created.candidateId, 5);
  await rawPool.query("UPDATE task_run SET status='revoked' WHERE id='run.s8.d'");

  const blocked = await call('POST', `/api/v1/candidates/${encode(created.candidateId)}/handoff`, { body: { assetId: 'asset.s8.skill' } });
  assert.equal(blocked.status, 409, JSON.stringify(blocked.body));
  assert.equal(blocked.body.error.code, 'CANDIDATE_SOURCE_REVOKED');
  assert.equal((await rawPool.query('SELECT status FROM asset_candidates WHERE id=$1', [created.candidateId])).rows[0].status, 'BLOCKED');

  const detail = await call('GET', `/api/v1/candidates/${encode(created.candidateId)}`);
  assert.equal(detail.status, 200, JSON.stringify(detail.body));
  assert.equal(detail.body.status, 'BLOCKED');
  assert.equal(detail.body.gates.sourceAuthorized, false);

  const crossTenant = await call('POST', '/api/v1/candidates', {
    auth: memberB,
    body: { sourceTaskRunId: 'run.s8.a', candidateKind: 'skill', sourceSnapshot: {} },
  });
  assert.equal(crossTenant.status, 403, JSON.stringify(crossTenant.body));
  assert.equal(crossTenant.body.error.code, 'CANDIDATE_SOURCE_FORBIDDEN');

  const ownTRun = await call('POST', '/api/v1/candidates', {
    auth: memberB,
    body: { sourceTaskRunId: 'run.s8.bt', candidateKind: 'skill', sourceSnapshot: { note: 'b tenant' } },
  });
  assert.equal(ownTRun.status, 200, JSON.stringify(ownTRun.body));
  const deniedRead = await call('GET', `/api/v1/candidates/${encode(ownTRun.body.candidateId)}`, { auth: ownerA });
  assert.equal(deniedRead.status, 404, JSON.stringify(deniedRead.body));
  assert.equal(deniedRead.body.error.decisionId, undefined, 'hidden 404 must not project a decision id');
});
