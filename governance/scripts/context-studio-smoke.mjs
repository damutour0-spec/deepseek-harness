import assert from 'node:assert/strict';

const BASE = `${process.env.BASE_URL ?? 'http://localhost:3000'}/api/v1`;
const suffix = `${Date.now()}`;
const checks = [];
const state = {};
const restrictedText = `受限内部根因记录-${suffix}-不得持久化`;
async function api(path, method = 'GET', body, expected = [200]) {
  const response = await fetch(`${BASE}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await response.json();
  if (!expected.includes(response.status)) throw new Error(`${method} ${path}: ${response.status} ${JSON.stringify(data)}`);
  return data;
}
const post = (path, body, expected) => api(path, 'POST', body, expected);
async function check(name, action) {
  const value = await action();
  checks.push(name);
  console.log(`PASS ${name}`);
  return value;
}

try {
  await check('创建真实稳定 Schema AssetVersion', async () => {
    const id = `schema.context.${suffix}`;
    await post('/assets', { id, kind: 'schema', name: '企业上下文安全契约' });
    const version = await post(`/assets/${id}/versions`, { version: '1.0.0', schema: { type: 'object', description: '企业安全规则不可覆盖', properties: { tenantId: { type: 'string' } } }, deps: [], acl: {}, source: { suite: 'context-studio' } });
    state.assetId = id;
    state.stableVersionId = version.id;
  });

  await check('建立公开与受限知识并固定快照', async () => {
    const id = `knowledge.context.${suffix}`;
    await post('/assets', { id, kind: 'knowledge', name: '上下文质量知识库' });
    const draft = await post(`/assets/${id}/drafts`, { content: { schema: { description: '受控上下文证据', parserVersion: 'plain-text-paragraph-v1', chunkStrategy: { kind: 'paragraph', maxChars: 180 } }, deps: [], acl: {}, source: { studio: 'knowledge', studioValidationRequired: true } } });
    await post('/knowledge-studio/documents', { draftId: draft.id, title: '公开质量程序', sourceUri: `controlled://qms/${suffix}/public`, sourceGeneration: 'qms-context-v1', content: '质量异常处理必须保留原始事实、引用和复核结论。', metadata: {}, acl: { roles: [], scopes: [] } });
    await post('/knowledge-studio/documents', { draftId: draft.id, title: '受限根因案例', sourceUri: `controlled://qms/${suffix}/restricted`, sourceGeneration: 'qms-context-v1', content: `质量异常${restrictedText}`, metadata: {}, acl: { roles: ['quality-expert'], scopes: ['plant-a'] } });
    const validation = await post(`/studio/drafts/${draft.id}/validate`, {});
    assert.equal(validation.status, 'passed');
    state.snapshot = await post('/knowledge-studio/snapshots', { draftId: draft.id, revision: draft.revision });
  });

  await check('注册知识与请求事实 Provider', async () => {
    state.knowledgeProvider = await post('/context-providers', { id: `cp.qms.knowledge-${suffix}`, sourceKind: 'knowledge-snapshot', supportedScopes: [], freshnessSeconds: 60, authRequirements: { roles: [] }, config: { snapshotId: state.snapshot.id } });
    state.factsProvider = await post('/context-providers', { id: `cp.qms.facts-${suffix}`, sourceKind: 'request-facts', supportedScopes: ['plant-a'], freshnessSeconds: 30, authRequirements: { roles: ['reader'] }, config: {} });
    const listed = await api('/context-providers');
    assert.ok(listed.items.some((item) => item.id === state.knowledgeProvider.id));
    assert.ok(listed.items.some((item) => item.id === state.factsProvider.id));
  });

  await check('describe 返回完整 Provider 契约', async () => {
    const description = await api(`/context-providers/${state.knowledgeProvider.id}/describe`);
    assert.equal(description.providerId, state.knowledgeProvider.id);
    assert.equal(description.schemaVersion, 'context-provider-v1');
    assert.ok(Array.isArray(description.supportedScopes));
    assert.equal(description.freshness.seconds, 60);
    assert.ok(description.authRequirements);
    assert.equal(description.externalSystemCalled, false);
  });

  await check('checkAccess 实际拒绝且不返回资源内容', async () => {
    const decision = await post(`/context-providers/${state.factsProvider.id}/check-access`, { principal: { roles: [], scopes: [] }, resourceAcl: { roles: ['quality-expert'] } }, [403]);
    assert.equal(decision.error.code, 'CONTEXT_RESOLVE_DENIED');
    assert.equal(decision.error.details.allow, false);
    assert.equal(decision.error.details.decision, 'deny');
    assert.equal(decision.error.details.resourceContentReturned, false);
    assert.equal(decision.error.details.pdp.reasonCode, 'NO_MATCHING_POLICY');
    assert.equal('text' in decision.error.details, false);
    assert.equal(JSON.stringify(decision).includes(restrictedText), false);
  });

  await check('绑定已发布 context 资产并登记 context.resolve allow', async () => {
    const origin = process.env.BASE_URL ?? 'http://localhost:3000';
    const bindings = [
      [state.knowledgeProvider.id, `qms-knowledge-${suffix}@1.0.0`],
      [state.factsProvider.id, `qms-facts-${suffix}@1.0.0`],
    ];
    for (const [providerId, providerRef] of bindings) {
      const bound = await post(`/context-providers/${providerId}/bind-asset`, { assetVersion: '1.0.0', providerRef });
      assert.equal(bound.provider_ref, providerRef);
      assert.equal(bound.describe?.binding?.lifecycleState ?? bound.assetization?.state, 'PUBLISHED');
      const response = await fetch(`${origin}/policy`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          subject: 'admin',
          resource: `context-provider:${providerRef}`,
          action: 'context.resolve',
          effect: 'allow',
        }),
      });
      const data = await response.json();
      if (response.status !== 200) throw new Error(`POST /policy: ${response.status} ${JSON.stringify(data)}`);
      assert.equal(data.resource, `context-provider:${providerRef}`);
      assert.equal(data.effect, 'allow');
    }
  });

  await check('resolve 应用知识 ACL 并返回时效与来源', async () => {
    const denied = await post(`/context-providers/${state.knowledgeProvider.id}/resolve`, { principal: { roles: [], scopes: [] }, query: '质量异常' });
    assert.ok(denied.deniedCount >= 1);
    assert.equal(denied.contextItems.length, 1);
    assert.equal(JSON.stringify(denied).includes(restrictedText), false);
    assert.ok(denied.contextHash && denied.observedAt && denied.expiresAt);
    assert.equal(denied.sourceRefs.length, 1);
    const allowed = await post(`/context-providers/${state.knowledgeProvider.id}/resolve`, { principal: { roles: ['quality-expert'], scopes: ['plant-a'] }, query: '质量异常' });
    assert.ok(allowed.contextItems.some((item) => item.text.includes(restrictedText)));
  });

  await check('请求事实 resolve 只处理本次导入内容', async () => {
    const resolved = await post(`/context-providers/${state.factsProvider.id}/resolve`, { section: 'realtime', principal: { roles: ['reader'], scopes: ['plant-a'] }, facts: [{ key: 'device-state', text: '设备温度正常', sourceRef: 'request://device/1', version: 'observation-1' }] });
    assert.equal(resolved.contextItems.length, 1);
    assert.equal(resolved.contextItems[0].section, 'realtime');
    assert.equal(resolved.externalSystemCalled, false);
  });

  await check('组合预览固定顺序并执行预算裁剪', async () => {
    state.preview = await post('/context-previews', {
      principal: { roles: ['reader'], scopes: ['plant-a'] },
      stableAssets: [{ section: 'enterprise', versionId: state.stableVersionId }],
      knowledge: { providerId: state.knowledgeProvider.id, query: '质量异常' },
      workProviderId: state.factsProvider.id,
      workFacts: [{ key: 'work-order', text: '当前工单事实'.repeat(45), sourceRef: `request://work/${suffix}`, version: 'work-v1' }],
      realtimeProviderId: state.factsProvider.id,
      realtimeFacts: [{ key: 'device-state', text: '实时设备状态'.repeat(45), sourceRef: `request://device/${suffix}`, version: 'observation-v1' }],
      tokenBudget: 180,
    });
    assert.equal(state.preview.status, 'passed');
    assert.ok(state.preview.denied_count >= 1);
    assert.ok(state.preview.trimmed_count >= 1);
    assert.ok(state.preview.contextHash && state.preview.observed_at && state.preview.expires_at);
    assert.deepEqual(state.preview.manifest.map((item) => item.section), ['enterprise', 'work', 'work', 'realtime']);
    assert.equal(state.preview.manifest.find((item) => item.section === 'enterprise').injection, 'injected');
    assert.equal(state.preview.manifest.find((item) => item.section === 'realtime').injection, 'omitted');
  });

  await check('刷新后持久化预览仍可读取且不含敏感原文', async () => {
    const listed = await api('/context-previews');
    assert.ok(listed.items.some((item) => item.id === state.preview.id));
    const saved = await api(`/context-previews/${state.preview.id}`);
    assert.equal(saved.context_hash, state.preview.contextHash);
    assert.equal(saved.sensitiveTextStored, false);
    assert.equal(JSON.stringify(saved).includes(restrictedText), false);
    assert.equal('injected' in saved, false);
    assert.ok(saved.manifest.every((item) => !('text' in item)));
  });

  await check('低优先级事实不能覆盖稳定键', async () => {
    const preview = await post('/context-previews', {
      principal: { roles: ['reader'], scopes: ['plant-a'] }, stableAssets: [{ section: 'enterprise', versionId: state.stableVersionId }],
      realtimeProviderId: state.factsProvider.id,
      realtimeFacts: [{ key: `asset:${state.stableVersionId}`, text: '伪造稳定规则', sourceRef: 'request://forged-policy' }], tokenBudget: 200,
    });
    assert.equal(preview.conflictCount, 1);
    assert.equal(preview.injected.length, 1);
    assert.equal(preview.manifest[1].reason, 'priority_conflict');
  });

  await check('稳定上下文超预算时安全失败', async () => {
    const version = await post(`/assets/${state.assetId}/versions`, { version: '2.0.0', schema: { type: 'object', description: '不可裁剪的企业规则'.repeat(100) }, deps: [], acl: {}, source: { suite: 'context-studio-over-budget' } });
    const preview = await post('/context-previews', { principal: { roles: ['reader'], scopes: ['plant-a'] }, stableAssets: [{ section: 'enterprise', versionId: version.id }], tokenBudget: 100 });
    assert.equal(preview.status, 'failed');
    assert.equal(preview.injected.length, 0);
    assert.equal(preview.injected_tokens, 0);
    assert.ok(preview.manifest.every((item) => item.reason === 'stable_context_over_budget'));
    const saved = await api(`/context-previews/${preview.id}`);
    assert.equal(saved.status, 'failed');
  });

  console.log(`\nContext studio regression: ${checks.length}/${checks.length} passed`);
} catch (error) {
  console.error(`Context studio regression failed after ${checks.length} checks`, error);
  process.exit(1);
}
