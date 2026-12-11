// EAAGP-PHASE2-P1 / P1-3b：Knowledge 版本技术评估门回归。
//
// 背景：`POST /api/v1/asset-evaluation-runs` 用 legacy 信封 digest
// （`digestContent({schema,deps,acl,source})`），与 Knowledge v2 契约 §4.3 的
// `content_digest` 口径不同，会把合法 Knowledge 版本判为 contentDigest=failed，
// 导致 `role_package` 组包门禁永远 409 `ASSET_VERSION_NOT_PUBLISHED`。
//
// 覆盖：
//   1) 评估通过：asset_evaluation_runs(passed, 权威 digest) + eval_status=passed +
//      lifecycle FROZEN→EVALUATED + asset_audit_event(ast.version.evaluate)；
//   2) 评估通过后既有 publish API 把 definition 推进到 active/PUBLISHED；
//   3) 解除 C1 组包门禁：role.quality@1.0.0 的 assets.knowledge 绑定不再 409；
//   4) 负向：content_digest 被篡改 → failed 评估、eval_status=failed、不迁移生命周期；
//   5) 重复评估幂等：已 EVALUATED 时不重复写 EVALUATED 事件；
//   6) 未知版本 / 非法版本号返回 404/422，不产生半成品。
//
// 真实性边界：Document Manifest 为合成 fixture；不触达 RAGFlow / 外部引擎。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { digestContent } from '../src/compiler.ts';
import {
  TENANT,
  buildKnowledgeFixture,
  callJson,
  createKnowledgeAssetAndVersion,
  startKnowledgeTestEnv,
} from './p1-knowledge-fixtures.mjs';

const DB = 'mfg_p1_knowledge_evaluation_test';
let env;
let app;
let client;
let primary;

before(async () => {
  env = await startKnowledgeTestEnv({ database: DB, pgPrefix: 'p1-knowledge-evaluation' });
  app = env.app;
  client = env.client;
  primary = await createKnowledgeAssetAndVersion(env);
});

after(async () => {
  await env?.shutdown();
});

const evaluate = (versionId, body = {}) =>
  callJson(app, 'POST', `/api/v1/knowledge/versions/${encodeURIComponent(versionId)}/evaluate`, body);

async function versionRow(versionId) {
  return (await client.query('SELECT * FROM asset_version WHERE id=$1', [versionId])).rows[0];
}

/* ==================== 1. 门禁前置：未评估时组包 409 ==================== */

test('前置：未评估的 Knowledge 版本无法进入岗位包（既有组包门禁 409）', async () => {
  const role = await callJson(app, 'POST', '/api/v1/roles', {
    id: 'role.quality', name: '质量检查岗', tenantId: TENANT,
  });
  assert.equal(role.status, 200, JSON.stringify(role.body));

  const blocked = await callJson(app, 'POST', '/api/v1/roles/role.quality/packages', {
    versionLabel: '1.0.0',
    assets: { knowledge: [{ versionId: primary.versionId }] },
    policies: { policyVersion: '1.0.0' },
  });
  assert.equal(blocked.status, 409, JSON.stringify(blocked.body));
  assert.equal(blocked.body.error.code, 'ASSET_VERSION_NOT_PUBLISHED');
});

/* ==================== 2. 评估通过 ==================== */

test('评估通过：契约 digest + Document Manifest 绑定 + sourceDigest；落 runs/eval_status/EVALUATED/审计', async () => {
  const evaluated = await evaluate(primary.versionId, {
    datasetVersion: 'knowledge-selfcheck/p1-3b',
    reason: 'P1-3b knowledge technical gate regression',
  });
  assert.equal(evaluated.status, 200, JSON.stringify(evaluated.body));
  assert.equal(evaluated.body.status, 'passed');
  assert.equal(evaluated.body.contentDigest, primary.fixture.contentDigest);
  assert.equal(evaluated.body.lifecycleState, 'EVALUATED');
  const failedChecks = (evaluated.body.checks ?? []).filter((check) => !check.passed && !check.warning);
  assert.deepEqual(failedChecks, [], `no failed checks: ${JSON.stringify(failedChecks)}`);

  const run = (await client.query('SELECT * FROM asset_evaluation_runs WHERE id=$1', [evaluated.body.evaluation.id])).rows[0];
  assert.equal(run.status, 'passed');
  assert.equal(run.content_digest, primary.fixture.contentDigest);
  assert.equal(run.dataset_version, 'knowledge-selfcheck/p1-3b');
  assert.equal(run.gate_version, 'knowledge-technical-gate-v1');
  assert.equal(run.tenant_id, TENANT);
  const contentDigestCheck = run.checks.find((check) => check.key === 'contentDigest');
  assert.equal(contentDigestCheck.passed, true);

  const version = await versionRow(primary.versionId);
  assert.equal(version.eval_status, 'passed');
  assert.equal(version.lifecycle_state, 'EVALUATED');
  assert.equal(version.content_digest, primary.fixture.contentDigest);

  const events = (await client.query(
    "SELECT * FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state='EVALUATED' ORDER BY occurred_at",
    [primary.versionId],
  )).rows;
  assert.equal(events.length, 1, 'exactly one EVALUATED lifecycle event');
  assert.equal(events[0].from_state, 'FROZEN');
  assert.equal(events[0].content_digest, primary.fixture.contentDigest);

  const audit = (await client.query(
    "SELECT * FROM asset_audit_event WHERE resource_id=$1 AND action='ast.version.evaluate' ORDER BY occurred_at DESC LIMIT 1",
    [primary.versionId],
  )).rows[0];
  assert.ok(audit, 'ast.version.evaluate audit event must be written');
  assert.equal(audit.outcome, 'SUCCEEDED');
});

/* ==================== 3. 既有发布 API + C1 组包解除 ==================== */

test('发布：既有 publish API 通过同 digest 门禁，definition=active、lifecycle=PUBLISHED', async () => {
  const published = await callJson(app, 'POST', `/api/v1/assets/${primary.assetId}/versions/${primary.version}/publish`, {});
  assert.equal(published.status, 200, JSON.stringify(published.body));
  assert.equal(published.body.evaluation_run_id !== undefined, true);

  const definition = (await client.query('SELECT * FROM asset_definition WHERE id=$1', [primary.assetId])).rows[0];
  assert.equal(definition.status, 'active');
  assert.equal(definition.current_version, primary.version);

  const version = await versionRow(primary.versionId);
  assert.equal(version.lifecycle_state, 'PUBLISHED');
  assert.equal(version.eval_status, 'passed');
  assert.equal(version.content_digest, primary.fixture.contentDigest);

  const audit = (await client.query(
    "SELECT * FROM asset_audit_event WHERE resource_id=$1 AND action='ast.version.publish' ORDER BY occurred_at DESC LIMIT 1",
    [primary.versionId],
  )).rows[0];
  assert.ok(audit, 'ast.version.publish audit event must be written');
});

test('C1 解除：role.quality@1.0.0 的 assets.knowledge 绑定不再 409', async () => {
  const created = await callJson(app, 'POST', '/api/v1/roles/role.quality/packages', {
    versionLabel: '1.0.0',
    assets: { knowledge: [{ versionId: primary.versionId }] },
    policies: { policyVersion: '1.0.0' },
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.id, 'role.quality@1.0.0');
  assert.match(created.body.content_digest, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(created.body.assets.knowledge, [{ versionId: primary.versionId }]);

  const rows = (await client.query(
    'SELECT * FROM role_package_assets WHERE role_package_id=$1',
    ['role.quality@1.0.0'],
  )).rows;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].asset_version_id, primary.versionId);
  assert.equal(rows[0].usage_type, 'knowledge');
});

/* ==================== 4. 负向：篡改 digest 必须 failed ==================== */

test('负向：content_digest 不匹配 → failed 评估、eval_status=failed、不迁移 EVALUATED', async () => {
  const other = await createKnowledgeAssetAndVersion(env, {
    assetId: 'knowledge.tampered-eval',
    version: '1.0.0',
    fixture: { description: 'tampered digest fixture' },
  });
  assert.equal(other.frozen.status, 200, JSON.stringify(other.frozen.body));
  const tampered = digestContent({ tampered: true });
  await client.query('UPDATE asset_version SET content_digest=$2 WHERE id=$1', [other.versionId, tampered]);

  const evaluated = await evaluate(other.versionId);
  assert.equal(evaluated.status, 200, JSON.stringify(evaluated.body));
  assert.equal(evaluated.body.status, 'failed');
  const digestCheck = evaluated.body.checks.find((check) => check.key === 'contentDigest');
  assert.equal(digestCheck.passed, false);
  assert.equal(digestCheck.evidence.stored, tampered);

  const row = await versionRow(other.versionId);
  assert.equal(row.eval_status, 'failed');
  assert.equal(row.lifecycle_state, 'FROZEN');
  const events = (await client.query(
    "SELECT count(*)::int AS n FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state='EVALUATED'",
    [other.versionId],
  )).rows[0].n;
  assert.equal(events, 0);
  const audit = (await client.query(
    "SELECT * FROM asset_audit_event WHERE resource_id=$1 AND action='ast.version.evaluate' ORDER BY occurred_at DESC LIMIT 1",
    [other.versionId],
  )).rows[0];
  assert.equal(audit.safe_reason_code, 'ASSET_EVALUATION_FAILED');
});

/* ==================== 5. 重复评估幂等 ==================== */

test('重复评估：已 PUBLISHED 版本再次评估仍 passed，且不重复写 EVALUATED 事件', async () => {
  const before = (await client.query(
    "SELECT count(*)::int AS n FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state='EVALUATED'",
    [primary.versionId],
  )).rows[0].n;
  const evaluated = await evaluate(primary.versionId);
  assert.equal(evaluated.status, 200, JSON.stringify(evaluated.body));
  assert.equal(evaluated.body.status, 'passed');
  assert.equal(evaluated.body.lifecycleState, 'PUBLISHED');
  const after = (await client.query(
    "SELECT count(*)::int AS n FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state='EVALUATED'",
    [primary.versionId],
  )).rows[0].n;
  assert.equal(after, before, 'repeat evaluation must not duplicate lifecycle events');
});

/* ==================== 6. 输入边界 ==================== */

test('未知版本 404；非 Knowledge 资产 422', async () => {
  const missing = await evaluate('knowledge.no-such-asset@9.9.9');
  assert.equal(missing.status, 404, JSON.stringify(missing.body));

  const other = await createKnowledgeAssetAndVersion(env, {
    assetId: 'knowledge.type-mismatch',
    version: '1.0.0',
    fixture: { description: 'type mismatch fixture' },
  });
  assert.equal(other.frozen.status, 200, JSON.stringify(other.frozen.body));
  await client.query("UPDATE asset_definition SET asset_type_code='ontology' WHERE id=$1", [other.assetId]);
  await client.query("UPDATE asset_version SET asset_type_code='ontology' WHERE id=$1", [other.versionId]);
  const rejected = await evaluate(other.versionId);
  assert.equal(rejected.status, 422, JSON.stringify(rejected.body));
  assert.equal(rejected.body.error.code, 'ASSET_TYPE_CONTENT_INVALID');
});
