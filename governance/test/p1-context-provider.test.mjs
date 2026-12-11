// EAAGP-PHASE2-P1 / P1-4：Context Provider 资产化 + 治理 API + Provider 实现（mock）测试。
//
// 覆盖：
//   1) v62 expand-only 迁移登记 / 可重入 / 历史行不回填；
//   2) Provider 资产化：asset_type=context 创建 → 版本 → 冻结 → 评估 → 发布（真实 asset_evaluation_runs 行）；
//   3) describe（能力/版本/digest/scope/binding）与外部系统不调用；
//   4) check-access：Provider ACL + Session/Task/Grant + PDP（无 policy → 403，有 policy → 200，decision 行证据）；
//   5) resolve：REFERENCE + 来源/版本/digest；越权不返回内容；
//   6) 未绑定资产的历史 Provider → Session fail-closed CONTEXT_PROVIDER_ASSET_UNBOUND（resolve 也 409）；
//   7) 跨租户 / 非活动 Session / 过期 Grant / 未发布版本 / providerRef 漂移 负向；
//   8) RAGFlow Provider（P1-3 mock adapter）真实调用链 + 引擎不可用/ACL 拒绝 fail-closed；
//   9) ContextForge 可选 Adapter：describe 标记不可用，resolve 503 且零网络请求。
//
// 真实性边界：RAGFlow 为进程内确定性 mock（真实 RAGFlow NOT RUN，待 O-02）；ContextForge 未接生产（NOT RUN）。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { digestContent } from '../src/compiler.ts';
import {
  defaultRagFlowAdapter,
  resetRagFlowAdapterCache,
} from '../src/integrations/ragflow-adapter.ts';
import {
  OTHER_TENANT,
  TENANT,
  applyFile,
  boundProviderBody,
  callJson,
  contextPrincipal,
  seedPolicy,
  seedSessionAndGrant,
  startContextTestEnv,
} from './p1-context-fixtures.mjs';

const sha = (text) => `sha256:${digestContent(text).slice('sha256:'.length)}`;

let env;

before(async () => {
  env = await startContextTestEnv({ database: 'p1_context_provider_test', pgPrefix: 'p1ctx' });
});

after(async () => {
  await env?.shutdown?.();
});

async function registerProvider(body) {
  return callJson(env.app, 'POST', '/api/v1/context-providers', body);
}

async function describeProvider(id) {
  return callJson(env.app, 'GET', `/api/v1/context-providers/${id}/describe`);
}

async function checkAccess(id, body) {
  return callJson(env.app, 'POST', `/api/v1/context-providers/${id}/check-access`, body);
}

async function resolveProvider(id, body) {
  return callJson(env.app, 'POST', `/api/v1/context-providers/${id}/resolve`, body);
}

test('v62 迁移：已登记、可重入、历史 provider 行保持未绑定', async () => {
  assert.ok(env.migrations.includes('migration-v62-p1-context-provider-assets.sql'), 'v62 must be registered in migrations.mjs');
  // 可重放：再应用两次，不产生错误。
  await applyFile(env.client, 'migration-v62-p1-context-provider-assets.sql');
  await applyFile(env.client, 'migration-v62-p1-context-provider-assets.sql');
  const columns = (await env.pool.query(
    `SELECT column_name FROM information_schema.columns WHERE table_name='context_provider_definitions'`,
  )).rows.map((row) => row.column_name);
  for (const column of ['asset_id', 'asset_version_id', 'provider_ref', 'delivery']) assert.ok(columns.includes(column), `missing column ${column}`);
  const indexes = (await env.pool.query(`SELECT indexname FROM pg_indexes WHERE tablename='context_provider_definitions'`)).rows.map((row) => row.indexname);
  for (const index of ['idx_context_provider_definitions_asset', 'uq_context_provider_definitions_asset_version', 'uq_context_provider_definitions_provider_ref']) {
    assert.ok(indexes.includes(index), `missing index ${index}`);
  }
  const sourceKinds = (await env.pool.query(
    `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid='context_provider_definitions'::regclass AND conname='context_provider_definitions_source_kind_check'`,
  )).rows[0].def;
  assert.match(sourceKinds, /ragflow-index/, 'source_kind must allow ragflow-index');
  // 历史行（迁移前）不回填：插入一条 legacy 行，四列全 NULL。
  await env.pool.query(
    `INSERT INTO context_provider_definitions (id, schema_version, source_kind, supported_scopes, freshness_seconds, auth_requirements, config)
     VALUES ('cp.legacy-migration-row','context-provider-v1','request-facts','[]'::jsonb,30,'{}'::jsonb,'{}'::jsonb)`,
  );
  const legacy = (await env.pool.query('SELECT * FROM context_provider_definitions WHERE id=$1', ['cp.legacy-migration-row'])).rows[0];
  assert.equal(legacy.asset_id, null);
  assert.equal(legacy.asset_version_id, null);
  assert.equal(legacy.provider_ref, null);
  assert.equal(legacy.delivery, null);
});

test('Provider 资产化：context 资产 + eaagp.context/v1 版本 + 冻结/评估/发布 + describe 能力/版本/digest/scope', async () => {
  const created = await registerProvider(boundProviderBody());
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.assetization.state, 'PUBLISHED');
  assert.equal(created.body.assetization.assetVersionId, 'context.mfg-order@1.2.0');
  assert.match(created.body.assetization.contentDigest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(created.body.assetization.delivery, 'REFERENCE');

  const version = (await env.pool.query('SELECT * FROM asset_version WHERE id=$1', ['context.mfg-order@1.2.0'])).rows[0];
  assert.equal(version.type_schema_version, 'eaagp.context/v1');
  assert.equal(version.asset_type_code, 'context');
  assert.equal(version.lifecycle_state, 'PUBLISHED');
  assert.equal(version.content_digest, digestContent(version.schema), 'content_digest must be the recomputed declaration digest');
  assert.equal(version.schema.provider.providerRef, 'mfg-order-context@1.2.0');
  assert.equal(version.schema.delivery, 'REFERENCE');

  const events = (await env.pool.query('SELECT to_state FROM asset_lifecycle_event WHERE asset_version_id=$1 ORDER BY occurred_at', ['context.mfg-order@1.2.0'])).rows.map((row) => row.to_state);
  assert.deepEqual(events, ['FROZEN', 'EVALUATED', 'PUBLISHED']);
  const evaluation = (await env.pool.query('SELECT * FROM asset_evaluation_runs WHERE asset_version_id=$1', ['context.mfg-order@1.2.0'])).rows[0];
  assert.equal(evaluation.status, 'passed');
  assert.equal(evaluation.content_digest, version.content_digest);
  assert.ok(Array.isArray(evaluation.checks) && evaluation.checks.length > 0);

  const described = await describeProvider('cp.mfg-order-context');
  assert.equal(described.status, 200, JSON.stringify(described.body));
  assert.equal(described.body.providerId, 'cp.mfg-order-context');
  assert.equal(described.body.externalSystemCalled, false);
  assert.equal(described.body.capabilities.reference, true);
  assert.deepEqual(described.body.capabilities.sections, ['work', 'realtime']);
  assert.equal(described.body.version.assetVersionId, 'context.mfg-order@1.2.0');
  assert.equal(described.body.version.lifecycleState, 'PUBLISHED');
  assert.equal(described.body.digest.assetContentDigest, version.content_digest);
  assert.equal(described.body.accessScope, `tenant:${TENANT}`);
  assert.equal(described.body.delivery, 'REFERENCE');
  assert.equal(described.body.binding.bound, true);
  assert.equal(described.body.adapter.kind, 'native');
});

test('providerRef 允许点（P1-11 errata D1）：cp.<provider>@x.y.z 可绑定、回显且评估通过', async () => {
  const dottedRef = 'cp.dotted-context@1.2.0';
  const created = await registerProvider(boundProviderBody({
    id: 'cp.dotted-context',
    assetId: 'context.dotted',
    providerRef: dottedRef,
  }));
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.assetization.state, 'PUBLISHED');

  const described = await describeProvider('cp.dotted-context');
  assert.equal(described.status, 200, JSON.stringify(described.body));
  assert.equal(described.body.binding.bound, true);
  assert.equal(described.body.binding.providerRef, dottedRef);
  assert.equal(described.body.binding.assetVersionId, 'context.dotted@1.2.0');

  const version = (await env.pool.query('SELECT * FROM asset_version WHERE id=$1', ['context.dotted@1.2.0'])).rows[0];
  assert.equal(version.schema.providerRef, dottedRef);
  const provider = (await env.pool.query('SELECT * FROM context_provider_definitions WHERE id=$1', ['cp.dotted-context'])).rows[0];
  assert.equal(provider.provider_ref, dottedRef);
});

test('check-access：无 PDP policy → 403 CONTEXT_RESOLVE_DENIED 且落 DENY decision 行', async () => {
  const seeded = await seedSessionAndGrant(env);
  const denied = await checkAccess('cp.mfg-order-context', {
    principal: contextPrincipal(),
    sessionId: seeded.sessionId,
    taskId: 'task.ctx.1',
    grantId: seeded.grantId,
  });
  assert.equal(denied.status, 403, JSON.stringify(denied.body));
  assert.equal(denied.body.error.code, 'CONTEXT_RESOLVE_DENIED');
  assert.ok(denied.body.error.details?.decisionId, 'denial must expose a Decision id');
  assert.equal(denied.body.error.details?.resourceContentReturned, false);

  const decisions = (await env.pool.query(
    `SELECT * FROM authorization_decisions WHERE subject=$1 AND resource=$2 ORDER BY decided_at DESC`,
    ['svc.ctx-runner', 'context-provider:mfg-order-context@1.2.0'],
  )).rows;
  assert.ok(decisions.length >= 1);
  assert.equal(decisions[0].decision, 'DENY');
  assert.equal(decisions[0].action, 'context.resolve');
  assert.equal(decisions[0].tenant_id, TENANT);
});

test('check-access：显式 Policy allow → 200 allow（Session/Task/Grant/PDP 全部命中）', async () => {
  await seedPolicy(env, { resource: 'context-provider:mfg-order-context@1.2.0', dataScope: TENANT });
  const allowed = await checkAccess('cp.mfg-order-context', {
    principal: contextPrincipal(),
    sessionId: 'ses.ctx.1',
    taskId: 'task.ctx.1',
    grantId: 'grant.ctx.1',
  });
  assert.equal(allowed.status, 200, JSON.stringify(allowed.body));
  assert.equal(allowed.body.allow, true);
  assert.equal(allowed.body.decision, 'allow');
  assert.equal(allowed.body.resourceContentReturned, false);
  assert.equal(allowed.body.pdp.effect, 'PERMIT');
  assert.ok(allowed.body.pdp.decisionId);
  assert.equal(allowed.body.binding.assetVersionId, 'context.mfg-order@1.2.0');
  assert.equal(allowed.body.session.sessionId, 'ses.ctx.1');
  assert.equal(allowed.body.grant.grantId, 'grant.ctx.1');
  assert.equal(allowed.body.checks.pdp, 'permit');
  assert.equal(allowed.body.checks.session, 'active');
  assert.equal(allowed.body.checks.grant, 'active');
  const decision = (await env.pool.query('SELECT * FROM authorization_decisions WHERE id=$1', [allowed.body.pdp.decisionId])).rows[0];
  assert.equal(decision.decision, 'PERMIT');
  assert.equal(decision.environment.sessionId, 'ses.ctx.1');
});

test('resolve：REFERENCE 语义 + 来源/版本/digest + 不返回越权内容', async () => {
  const resolved = await resolveProvider('cp.mfg-order-context', {
    principal: contextPrincipal(),
    sessionId: 'ses.ctx.1',
    taskId: 'task.ctx.1',
    grantId: 'grant.ctx.1',
    facts: [
      { text: '工单 WO-2026-001 当前工序为焊接，允许替代料 304L。', sourceRef: 'mes.work-order.WO-2026-001', version: 'v7', section: 'work' },
    ],
  });
  assert.equal(resolved.status, 200, JSON.stringify(resolved.body));
  assert.equal(resolved.body.delivery, 'REFERENCE');
  assert.equal(resolved.body.reference.assetVersionId, 'context.mfg-order@1.2.0');
  assert.equal(resolved.body.reference.providerRef, 'mfg-order-context@1.2.0');
  assert.equal(resolved.body.reference.delivery, 'REFERENCE');
  assert.match(resolved.body.reference.assetContentDigest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(resolved.body.contextItems.length, 1);
  assert.equal(resolved.body.dataComplete, true);
  assert.match(resolved.body.contextHash, /^sha256:/);
  assert.equal(resolved.body.sourceRefs[0].sourceRef, 'mes.work-order.WO-2026-001');
  assert.equal(resolved.body.sourceRefs[0].sourceVersion, 'v7');
  assert.equal(resolved.body.sourceRefs[0].contentDigest, digestContent(resolved.body.contextItems[0].text));
  assert.equal(resolved.body.decision.effect, 'PERMIT');

  // Provider ACL 拒绝：PDP permit 但 provider scope 不匹配 → 403 且响应不包含 contextItems。
  const aclDenied = await resolveProvider('cp.mfg-order-context', {
    principal: contextPrincipal({ scopes: [] }),
    sessionId: 'ses.ctx.1',
    taskId: 'task.ctx.1',
    grantId: 'grant.ctx.1',
    facts: [{ text: '越权内容不应返回', sourceRef: 'mes.secret' }],
  });
  assert.equal(aclDenied.status, 403, JSON.stringify(aclDenied.body));
  assert.equal(aclDenied.body.error.code, 'CONTEXT_PROVIDER_ACCESS_DENIED');
  assert.equal(aclDenied.body.contextItems, undefined);
  assert.equal(aclDenied.body.error.details?.deniedCount, 1);
});

test('check-access 负向：跨租户 / 非活动 Session / 过期 Grant / 未发布版本', async () => {
  // 跨租户：policy 只对 tenant-b 生效，而 Provider 资产属于 tenant-a。
  await seedPolicy(env, { subject: 'tenant-b-runner', resource: 'context-provider:mfg-order-context@1.2.0', dataScope: OTHER_TENANT });
  const crossTenant = await checkAccess('cp.mfg-order-context', {
    principal: contextPrincipal({ tenantId: OTHER_TENANT, roles: ['tenant-b-runner'] }),
    sessionId: 'ses.ctx.1',
    taskId: 'task.ctx.1',
    grantId: 'grant.ctx.1',
  });
  assert.equal(crossTenant.status, 403, JSON.stringify(crossTenant.body));
  assert.equal(crossTenant.body.error.code, 'CONTEXT_RESOLVE_DENIED');

  // 非活动 Session：TERMINATED → 409 RT_SESSION_NOT_ACTIVE（在 PDP 之前 fail-closed）。
  await seedSessionAndGrant(env, { sessionId: 'ses.ctx.terminated', grantId: 'grant.ctx.terminated', sessionStatus: 'TERMINATED' });
  const inactive = await checkAccess('cp.mfg-order-context', {
    principal: contextPrincipal(), sessionId: 'ses.ctx.terminated', taskId: 'task.ctx.1', grantId: 'grant.ctx.terminated',
  });
  assert.equal(inactive.status, 409, JSON.stringify(inactive.body));
  assert.equal(inactive.body.error.code, 'RT_SESSION_NOT_ACTIVE');

  // 过期 Grant → 403 GRANT_EXPIRED。
  const past = new Date(Date.now() - 60_000).toISOString();
  await seedSessionAndGrant(env, { sessionId: 'ses.ctx.expired-grant', grantId: 'grant.ctx.expired', grantExpiresAt: past });
  const expired = await checkAccess('cp.mfg-order-context', {
    principal: contextPrincipal(), sessionId: 'ses.ctx.expired-grant', taskId: 'task.ctx.1', grantId: 'grant.ctx.expired',
  });
  assert.equal(expired.status, 403, JSON.stringify(expired.body));
  assert.equal(expired.body.error.code, 'GRANT_EXPIRED');

  // 已绑定但未发布（publish=false）→ Session 语义 409 CONTEXT_PROVIDER_VERSION_NOT_PUBLISHED。
  const unpublished = await registerProvider(boundProviderBody({
    id: 'cp.unpublished-context', assetId: 'context.unpublished', assetVersion: '0.9.0',
    providerRef: 'unpublished-context@0.9.0', publish: false,
  }));
  assert.equal(unpublished.status, 200, JSON.stringify(unpublished.body));
  assert.equal(unpublished.body.assetization.state, 'FROZEN');
  const unpublishedCheck = await checkAccess('cp.unpublished-context', {
    principal: contextPrincipal(), sessionId: 'ses.ctx.1', taskId: 'task.ctx.1', grantId: 'grant.ctx.1',
  });
  assert.equal(unpublishedCheck.status, 409, JSON.stringify(unpublishedCheck.body));
  assert.equal(unpublishedCheck.body.error.code, 'CONTEXT_PROVIDER_VERSION_NOT_PUBLISHED');
});

test('未绑定资产的历史 Provider：describe 可读，Session/resolve fail-closed CONTEXT_PROVIDER_ASSET_UNBOUND', async () => {
  const legacy = await registerProvider({
    id: 'cp.legacy-facts',
    sourceKind: 'request-facts',
    supportedScopes: [],
    freshnessSeconds: 30,
    authRequirements: { roles: [] },
    tenantId: TENANT,
  });
  assert.equal(legacy.status, 200, JSON.stringify(legacy.body));
  assert.equal(legacy.body.asset_id, null);
  assert.equal(legacy.body.assetUnbound.code, 'CONTEXT_PROVIDER_ASSET_UNBOUND');

  const described = await describeProvider('cp.legacy-facts');
  assert.equal(described.status, 200, JSON.stringify(described.body));
  assert.equal(described.body.binding.bound, false);
  assert.equal(described.body.version.assetVersionId, null);
  assert.equal(described.body.digest.assetContentDigest, null);

  const sessionDenied = await checkAccess('cp.legacy-facts', {
    principal: contextPrincipal(), sessionId: 'ses.ctx.1', taskId: 'task.ctx.1', grantId: 'grant.ctx.1',
  });
  assert.equal(sessionDenied.status, 409, JSON.stringify(sessionDenied.body));
  assert.equal(sessionDenied.body.error.code, 'CONTEXT_PROVIDER_ASSET_UNBOUND');
  assert.ok(sessionDenied.body.error.details?.decisionId, 'unbound denial must still persist a decision');

  const resolveDenied = await resolveProvider('cp.legacy-facts', { principal: contextPrincipal() });
  assert.equal(resolveDenied.status, 409, JSON.stringify(resolveDenied.body));
  assert.equal(resolveDenied.body.error.code, 'CONTEXT_PROVIDER_ASSET_UNBOUND');

  // 受控回填：bind-asset 为历史 provider 建立 context 资产/版本并发布。
  const bound = await callJson(env.app, 'POST', '/api/v1/context-providers/cp.legacy-facts/bind-asset', {
    assetId: 'context.legacy-facts',
    assetVersion: '1.0.0',
    providerRef: 'legacy-facts@1.0.0',
    tenantId: TENANT,
  });
  assert.equal(bound.status, 200, JSON.stringify(bound.body));
  assert.equal(bound.body.asset_version_id, 'context.legacy-facts@1.0.0');
  assert.equal(bound.body.provider_ref, 'legacy-facts@1.0.0');
  assert.equal(bound.body.assetization.state, 'PUBLISHED');
  const rebound = await describeProvider('cp.legacy-facts');
  assert.equal(rebound.body.binding.bound, true);
  assert.equal(rebound.body.binding.lifecycleState, 'PUBLISHED');

  await seedPolicy(env, { resource: 'context-provider:legacy-facts@1.0.0', dataScope: TENANT });
  const allowed = await checkAccess('cp.legacy-facts', {
    principal: contextPrincipal(), sessionId: 'ses.ctx.1', taskId: 'task.ctx.1', grantId: 'grant.ctx.1',
  });
  assert.equal(allowed.status, 200, JSON.stringify(allowed.body));
  assert.equal(allowed.body.allow, true);
});

test('providerRef 漂移：与绑定版本声明不一致 → 409 CONTEXT_PROVIDER_REF_MISMATCH', async () => {
  await env.pool.query(`UPDATE context_provider_definitions SET provider_ref='drifted-ref@9.9.9' WHERE id='cp.mfg-order-context'`);
  const drifted = await describeProvider('cp.mfg-order-context');
  assert.equal(drifted.status, 409, JSON.stringify(drifted.body));
  assert.equal(drifted.body.error.code, 'CONTEXT_PROVIDER_REF_MISMATCH');
  await env.pool.query(`UPDATE context_provider_definitions SET provider_ref='mfg-order-context@1.2.0' WHERE id='cp.mfg-order-context'`);
});

test('Provider 新版本：POST /:id/versions 冻结+评估+发布并重绑 provider_ref', async () => {
  const created = await registerProvider(boundProviderBody({
    id: 'cp.versioned-context', assetId: 'context.versioned', assetVersion: '1.0.0', providerRef: 'versioned-context@1.0.0',
  }));
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const next = await callJson(env.app, 'POST', '/api/v1/context-providers/cp.versioned-context/versions', {
    version: '1.1.0',
    providerRef: 'versioned-context@1.1.0',
    supportedScopes: ['ctx.work'],
    freshnessSeconds: 45,
    authRequirements: { roles: ['context-runner'] },
  });
  assert.equal(next.status, 200, JSON.stringify(next.body));
  assert.equal(next.body.asset_version_id, 'context.versioned@1.1.0');
  assert.equal(next.body.provider_ref, 'versioned-context@1.1.0');
  assert.equal(next.body.assetization.state, 'PUBLISHED');
  assert.equal(next.body.supported_scopes[0], 'ctx.work');
  assert.equal(next.body.freshness_seconds, 45);
  const versions = (await env.pool.query(`SELECT id, lifecycle_state FROM asset_version WHERE asset_id='context.versioned' ORDER BY version`)).rows;
  assert.deepEqual(versions.map((row) => row.id), ['context.versioned@1.0.0', 'context.versioned@1.1.0']);
  assert.ok(versions.every((row) => row.lifecycle_state === 'PUBLISHED'));
  // providerRef 版本必须与绑定资产版本一致。
  const mismatch = await callJson(env.app, 'POST', '/api/v1/context-providers/cp.versioned-context/versions', {
    version: '1.2.0', providerRef: 'versioned-context@1.1.0',
  });
  assert.equal(mismatch.status, 409, JSON.stringify(mismatch.body));
  assert.equal(mismatch.body.error.code, 'CONTEXT_PROVIDER_REF_MISMATCH');
});

test('RAGFlow Provider（P1-3 mock adapter）：真实 retrieve 链 + 来源/版本/digest + 引擎不可用/ACL 拒绝 fail-closed', async () => {
  resetRagFlowAdapterCache();
  const adapter = defaultRagFlowAdapter({ RAGFLOW_ADAPTER_MODE: 'mock' });
  const documents = [{
    documentId: 'doc-014', sourceId: 'ks.mfg-engineering', sourceGeneration: 'gen-1', mimeType: 'application/pdf',
    contentDigest: sha('doc-014'), chunkingDigest: sha('chunks-014'), chunkCount: 2, aclRef: 'acl.ks@v1',
  }];
  const dataset = await adapter.createDataset({
    tenantId: TENANT,
    assetId: 'knowledge.mfg-craft-spec',
    assetVersionId: 'knowledge.mfg-craft-spec@1.0.0',
    contentDigest: sha('content'),
    buildSpecDigest: sha('build-spec'),
    engineConfig: { engine: 'ragflow', embeddingModelRef: 'bge-m3', indexParams: { chunk_token_num: 128 }, similarityMetric: 'cosine', chunkTableSchemaVersion: 'v1' },
  });
  for (const document of documents) await adapter.uploadDocument({ engineDatasetId: dataset.engineDatasetId, document });
  const started = await adapter.startIndexBuild({
    engineDatasetId: dataset.engineDatasetId,
    assetVersionId: 'knowledge.mfg-craft-spec@1.0.0',
    buildSpecDigest: sha('build-spec'),
    documents,
    chunking: { strategy: 'paragraph', maxChars: 1200, overlapChars: 80, unit: 'CHAR' },
  });

  const registered = await registerProvider({
    id: 'cp.ragflow-context',
    sourceKind: 'ragflow-index',
    supportedScopes: ['ctx.work'],
    freshnessSeconds: 15,
    authRequirements: { roles: [] },
    config: {
      engineDatasetId: dataset.engineDatasetId,
      indexBuildId: 'kib.ctx.1',
      engineIndexVersion: started.engineIndexVersion,
      aclRefs: ['acl.ks@v1'],
      topK: 5,
    },
    assetId: 'context.ragflow-context',
    assetVersion: '1.0.0',
    providerRef: 'ragflow-provider@1.0.0',
    tenantId: TENANT,
    publish: true,
  });
  assert.equal(registered.status, 200, JSON.stringify(registered.body));
  assert.equal(registered.body.describe.capabilities.sourceKind, 'ragflow-index');
  assert.deepEqual(registered.body.describe.capabilities.sections, ['work']);
  await seedPolicy(env, { resource: 'context-provider:ragflow-provider@1.0.0', dataScope: TENANT });
  await seedSessionAndGrant(env, { sessionId: 'ses.ctx.ragflow', grantId: 'grant.ctx.ragflow' });

  const resolved = await resolveProvider('cp.ragflow-context', {
    principal: contextPrincipal(),
    sessionId: 'ses.ctx.ragflow',
    taskId: 'task.ctx.ragflow',
    grantId: 'grant.ctx.ragflow',
    query: 'doc-014',
    topK: 5,
  });
  assert.equal(resolved.status, 200, JSON.stringify(resolved.body));
  assert.ok(resolved.body.contextItems.length > 0);
  assert.equal(resolved.body.contextItems[0].sourceRef, 'ks.mfg-engineering');
  assert.equal(resolved.body.contextItems[0].sourceVersion, 'gen-1');
  assert.equal(resolved.body.contextItems[0].contentDigest, digestContent(resolved.body.contextItems[0].text));
  assert.equal(resolved.body.contextItems[0].locator.indexBuildId, 'kib.ctx.1');
  assert.equal(resolved.body.contextItems[0].locator.assetVersionId, 'context.ragflow-context@1.0.0');
  assert.equal(resolved.body.reference.providerRef, 'ragflow-provider@1.0.0');

  // ACL 拒绝：Provider 声明的 aclRefs 与文档 aclRef 不匹配 → 403 CONTEXT_PROVIDER_ACCESS_DENIED。
  const aclDeniedProvider = await registerProvider({
    id: 'cp.ragflow-denied',
    sourceKind: 'ragflow-index',
    supportedScopes: ['ctx.work'],
    freshnessSeconds: 15,
    authRequirements: { roles: [] },
    config: { engineDatasetId: dataset.engineDatasetId, indexBuildId: 'kib.ctx.denied', aclRefs: ['acl.other@v1'] },
    assetId: 'context.ragflow-denied',
    assetVersion: '1.0.0',
    providerRef: 'ragflow-denied@1.0.0',
    tenantId: TENANT,
    publish: true,
  });
  assert.equal(aclDeniedProvider.status, 200, JSON.stringify(aclDeniedProvider.body));
  await seedPolicy(env, { resource: 'context-provider:ragflow-denied@1.0.0', dataScope: TENANT });
  const aclDenied = await resolveProvider('cp.ragflow-denied', {
    principal: contextPrincipal(), query: 'doc-014',
  });
  assert.equal(aclDenied.status, 403, JSON.stringify(aclDenied.body));
  assert.equal(aclDenied.body.error.code, 'CONTEXT_PROVIDER_ACCESS_DENIED');

  // 引擎不可用：新的 adapter 实例不认识该 dataset → 503 CONTEXT_PROVIDER_UNAVAILABLE（fail-closed）。
  resetRagFlowAdapterCache();
  const unavailable = await resolveProvider('cp.ragflow-context', {
    principal: contextPrincipal(), query: 'doc-014',
  });
  assert.equal(unavailable.status, 503, JSON.stringify(unavailable.body));
  assert.equal(unavailable.body.error.code, 'CONTEXT_PROVIDER_UNAVAILABLE');
});

test('ContextForge 可选 Adapter：describe 标记不可用，resolve 503 fail-closed 且零网络请求', async () => {
  const registered = await registerProvider({
    id: 'cp.forge-context',
    sourceKind: 'request-facts',
    supportedScopes: ['ctx.work'],
    freshnessSeconds: 30,
    authRequirements: { roles: [] },
    assetId: 'context.forge-context',
    assetVersion: '1.0.0',
    providerRef: 'context-forge@1.0.0',
    tenantId: TENANT,
    publish: true,
  });
  assert.equal(registered.status, 200, JSON.stringify(registered.body));
  await seedPolicy(env, { resource: 'context-provider:context-forge@1.0.0', dataScope: TENANT });

  const described = await describeProvider('cp.forge-context');
  assert.equal(described.status, 200, JSON.stringify(described.body));
  assert.equal(described.body.adapter.kind, 'context-forge');
  assert.equal(described.body.adapter.available, false);
  assert.equal(described.body.adapter.failClosed, true);
  assert.equal(described.body.adapter.externalSystemCalled, false);

  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (...args) => {
    fetchCalls += 1;
    return originalFetch(...args);
  };
  try {
    const denied = await resolveProvider('cp.forge-context', {
      principal: contextPrincipal(), facts: [{ text: 'should never be returned' }],
    });
    assert.equal(denied.status, 503, JSON.stringify(denied.body));
    assert.equal(denied.body.error.code, 'CONTEXT_FORGE_ADAPTER_UNAVAILABLE');
    assert.equal(denied.body.contextItems, undefined);
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(fetchCalls, 0, 'ContextForge adapter must not make network calls in P1');
});
