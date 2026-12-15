const BASE = `${process.env.BASE_URL ?? 'http://localhost:3000'}/api/v1`;
const suffix = `${Date.now()}`;
const checks = [];
const state = {};
const check = async (name, action) => {
  try { const value = await action(); checks.push({ name, passed: true }); console.log(`PASS ${name}`); return value; }
  catch (error) { checks.push({ name, passed: false, error: error.message }); console.error(`FAIL ${name}: ${error.message}`); throw error; }
};
async function api(path, method = 'GET', body, expected = [200]) {
  const response = await fetch(`${BASE}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await response.json();
  if (!expected.includes(response.status)) throw new Error(`${method} ${path}: ${response.status} ${JSON.stringify(data)}`);
  return data;
}
const post = (path, body, expected) => api(path, 'POST', body, expected);
const put = (path, body, expected) => api(path, 'PUT', body, expected);

try {
  await check('创建精确 Schema 依赖', async () => {
    const id = `schema.studio.${suffix}`;
    await post('/assets', { id, kind: 'schema', name: 'Studio 输入输出契约' });
    const version = await post(`/assets/${id}/versions`, { version: '1.0.0', schema: { type: 'object', properties: { id: { type: 'string' } } }, deps: [], acl: {}, source: { suite: 'domain-studios' } });
    state.schemaVersionId = version.id;
  });

  await check('Tool Draft 专项校验与固定夹具', async () => {
    const id = `tool.studio.${suffix}`;
    await post('/assets', { id, kind: 'tool', name: 'Studio 只读 Tool' });
    const content = { schema: { runtimeToolName: 'read', description: '读取经过治理的质量异常记录', inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } }, outputSchema: { type: 'object', required: ['items'], properties: { items: { type: 'array' } } }, timeoutMs: 10000, risk: 'read-only' }, deps: [{ versionId: state.schemaVersionId, relationType: 'schemaInput' }], acl: { roles: ['reader'] }, source: { studio: 'tool', studioValidationRequired: true } };
    const draft = await post(`/assets/${id}/drafts`, { content }); state.toolDraft = draft;
    const validation = await post(`/studio/drafts/${draft.id}/validate`, {});
    if (validation.status !== 'passed') throw new Error(JSON.stringify(validation.checks));
    const test = await post(`/studio/drafts/${draft.id}/tests`, { datasetVersion: 'tool-fixtures-v1', input: { fixtureInput: { id: 'AN-1' }, fixtureOutput: { items: [] } } });
    if (test.status !== 'passed' || test.output.externalSystemCalled !== false || test.output.modelInvoked !== false) throw new Error('Tool fixture boundary failed');
  });
  await check('Tool 专项冻结、评估与发布', async () => {
    const version = await post(`/studio/drafts/${state.toolDraft.id}/freeze`, { revision: state.toolDraft.revision, version: '1.0.0' }); state.toolVersionId = version.id;
    const evaluation = await post('/asset-evaluation-runs', { assetVersionId: version.id, datasetVersion: 'studio-technical-v1' });
    if (evaluation.status !== 'passed' || !evaluation.checks.some((item) => item.key === 'studioSpecializedValidation' && item.passed)) throw new Error('studio evaluation missing');
    await post(`/assets/${version.asset_id}/versions/1.0.0/publish`, {});
  });

  await check('Skill 固定回归前禁止专项冻结', async () => {
    const id = `skill.studio.${suffix}`;
    await post('/assets', { id, kind: 'skill', name: 'Studio 质量分析 Skill' });
    const content = { schema: { description: '基于授权证据生成可核验的质量分析', whenToUse: '需要分析已授权质量异常时使用', instructions: '# 目标\n提取业务事实并逐项列出证据。\n# 输出约束\n不得虚构缺失信息，不确定项必须单独列示。', outputSchema: { type: 'object', required: ['findings'], properties: { findings: { type: 'array' } } } }, deps: [{ versionId: state.toolVersionId, relationType: 'usesTool' }], acl: { roles: ['reader'] }, source: { studio: 'skill', studioValidationRequired: true } };
    const draft = await post(`/assets/${id}/drafts`, { content }); state.skillDraft = draft;
    await post(`/studio/drafts/${draft.id}/validate`, {});
    await post(`/studio/drafts/${draft.id}/freeze`, { revision: draft.revision, version: '1.0.0' }, [409]);
  });
  await check('Skill 固定回归、冻结与发布证据', async () => {
    const test = await post(`/studio/drafts/${state.skillDraft.id}/tests`, { datasetVersion: 'skill-fixtures-v1', input: { fixtureOutput: { findings: [] }, forbiddenStrings: ['确定根因'] } });
    if (test.status !== 'passed' || test.output.modelInvoked !== false) throw new Error('Skill fixture failed');
    const fixture = await post(`/skill-studio/drafts/${state.skillDraft.id}/regression-fixtures`, {
      name: 'studio-root-cause',
      expectedOutput: { findings: [] },
      forbiddenStrings: ['确定根因'],
    });
    const regression = await post(`/skill-studio/drafts/${state.skillDraft.id}/run-regression`, { fixtureId: fixture.id });
    if (regression.testRun?.status !== 'passed' || regression.testRun?.test_kind !== 'skill-regression-fixture' || regression.output?.modelInvoked !== false) throw new Error('Skill regression fixture failed');
    const version = await post(`/studio/drafts/${state.skillDraft.id}/freeze`, { revision: state.skillDraft.revision, version: '1.0.0' });
    const evaluation = await post('/asset-evaluation-runs', { assetVersionId: version.id, datasetVersion: 'studio-technical-v1' });
    if (evaluation.status !== 'passed' || !evaluation.checks.some((item) => item.key === 'studioFixedRegression' && item.passed)) throw new Error('Skill evaluation evidence missing');
    await post(`/assets/${version.asset_id}/versions/1.0.0/publish`, {});
  });

  await check('Ontology 映射未评审时校验阻断', async () => {
    const id = `ontology.studio.${suffix}`;
    await post('/assets', { id, kind: 'ontology', name: 'Studio 质量本体' });
    const content = { schema: { meta: { name: 'quality', domain: 'qms', compatibility: 'additive-only' }, roles: [{ name: 'reader', permissions: ['quality.read'] }], objectTypes: [{ name: 'QualityAnomaly', source: 'qms.anomaly', identity: 'id', properties: [{ name: 'id', type: 'string' }], links: [], permission: { read: 'quality.read' } }], functions: [], actions: [], mappings: [{ id: 'map-1', source: 'qms.anomaly.id', target: 'quality:QualityAnomaly.id', relation: 'exactMatch', confidence: null, evidence: ['导入映射'] }] }, deps: [], acl: {}, source: { studio: 'ontology', studioValidationRequired: true } };
    const draft = await post(`/assets/${id}/drafts`, { content }); state.ontologyDraft = draft;
    const validation = await post(`/studio/drafts/${draft.id}/validate`, {});
    if (validation.status !== 'failed' || !validation.checks.some((item) => item.key === 'mappingReview' && !item.passed)) throw new Error('unreviewed mapping was not blocked');
  });
  await check('Ontology 人工评审持久化后冻结', async () => {
    const review = await put(`/studio/drafts/${state.ontologyDraft.id}/reviews/map-1`, { decision: 'confirmed', decidedBy: 'ontology-reviewer' });
    if (review.decision !== 'confirmed') throw new Error('review not saved');
    const validation = await post(`/studio/drafts/${state.ontologyDraft.id}/validate`, {});
    if (validation.status !== 'passed') throw new Error(JSON.stringify(validation.checks));
    await post(`/studio/drafts/${state.ontologyDraft.id}/freeze`, { revision: state.ontologyDraft.revision, version: '1.0.0' });
  });

  await check('Knowledge 文档与源代次校验', async () => {
    const id = `knowledge.studio.${suffix}`;
    await post('/assets', { id, kind: 'knowledge', name: 'Studio 质量知识库' });
    const content = { schema: { description: '受控质量 SOP 证据', parserVersion: 'plain-text-paragraph-v1', chunkStrategy: { kind: 'paragraph', maxChars: 160 } }, deps: [], acl: {}, source: { studio: 'knowledge', studioValidationRequired: true } };
    const draft = await post(`/assets/${id}/drafts`, { content }); state.knowledgeDraft = draft;
    const missing = await post(`/studio/drafts/${draft.id}/validate`, {});
    if (missing.status !== 'failed') throw new Error('empty knowledge source passed');
    await post('/knowledge-studio/documents', { draftId: draft.id, title: '公开质量程序', sourceUri: 'controlled://qms/public-sop', sourceGeneration: 'qms-2026-11-02', content: '质量异常必须关联原始业务事实。\n\n分析结论应保留引用与不确定项，由质量专家复核。', metadata: { type: 'SOP' }, acl: { roles: [], scopes: [] } });
    await post('/knowledge-studio/documents', { draftId: draft.id, title: '受限根因案例', sourceUri: 'controlled://qms/restricted-case', sourceGeneration: 'qms-2026-11-02', content: '受限案例包含质量异常根因与内部处置记录，仅质量专家可以读取。', metadata: { type: 'CASE' }, acl: { roles: ['quality-expert'], scopes: ['plant-a'] } });
    const validation = await post(`/studio/drafts/${draft.id}/validate`, {});
    if (validation.status !== 'passed') throw new Error(JSON.stringify(validation.checks));
  });
  await check('Knowledge 固定快照与 ACL 检索不泄露受限内容', async () => {
    const snapshot = await post('/knowledge-studio/snapshots', { draftId: state.knowledgeDraft.id, revision: state.knowledgeDraft.revision });
    if (snapshot.documentCount !== 2 || snapshot.chunkCount < 2) throw new Error('snapshot chunks missing');
    const denied = await post('/knowledge-studio/search', { snapshotId: snapshot.id, query: '质量异常', principal: { roles: [], scopes: [] } });
    if (denied.denied_count < 1 || denied.results.some((item) => item.title.includes('受限'))) throw new Error('ACL filtering leaked restricted content');
    const allowed = await post('/knowledge-studio/search', { snapshotId: snapshot.id, query: '质量异常', principal: { roles: ['quality-expert'], scopes: ['plant-a'] } });
    if (!allowed.results.some((item) => item.title === '受限根因案例') || allowed.snapshotDigest !== snapshot.content_digest) throw new Error('authorized fixed snapshot search failed');
  });

  await check('Modeling 固定事实并生成六类独立产物', async () => {
    const session = await post('/modeling/sessions', { name: 'Studio QMS 建模', source: { connectionRef: 'controlled://qms/catalog', secretRef: 'vault://qms/reader' }, facts: { tables: [{ name: 'qms.anomaly', columns: [{ name: 'anomaly_id', type: 'varchar', nullable: false, primaryKey: true, maxLength: 32 }, { name: 'occurred_at', type: 'timestamp', nullable: false }] }] } });
    state.modeling = await post(`/modeling/sessions/${session.id}/generate`, { revision: session.revision });
    if (state.modeling.candidates.length !== 2 || !state.modeling.artifacts.jsonSchema || !state.modeling.artifacts.ontology || !state.modeling.artifacts.shacl || !state.modeling.artifacts.r2rml) throw new Error('modeling artifacts missing');
    const blocked = await post(`/modeling/sessions/${session.id}/validate`, { revision: state.modeling.revision });
    if (blocked.validation.status !== 'failed') throw new Error('pending semantic candidates passed');
  });
  await check('Modeling 人工评审后物化六个真实 AssetDraft', async () => {
    let session = state.modeling;
    for (const candidate of session.candidates) session = await put(`/modeling/sessions/${session.id}/candidates/${encodeURIComponent(candidate.id)}`, { decision: candidate.id.endsWith('anomaly_id') ? 'confirmed' : 'rejected', decidedBy: 'domain-reviewer' });
    session = await post(`/modeling/sessions/${session.id}/validate`, { revision: session.revision });
    if (session.validation.status !== 'passed') throw new Error(JSON.stringify(session.validation));
    const result = await post(`/modeling/sessions/${session.id}/materialize`, { assetPrefix: `model.studio.${suffix}` });
    if (result.items.length !== 6 || result.items.some((item) => item.status !== 'draft' || item.factSnapshotId !== session.fact_snapshot_id)) throw new Error('independent asset drafts missing');
    await post(`/modeling/sessions/${session.id}/materialize`, {}, [409]);
  });

  console.log(`\nDomain studio regression: ${checks.length}/${checks.length} passed`);
} catch (error) {
  console.error(`Domain studio regression failed after ${checks.length} checks`);
  process.exit(1);
}
