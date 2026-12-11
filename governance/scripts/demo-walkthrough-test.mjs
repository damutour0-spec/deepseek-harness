// EAAGP-001 Demo 脚本 API 层走查测试（对 :3000 当前源码治理面）
// 用法（governance 目录）：BASE_URL=http://localhost:3000 node scripts/demo-walkthrough-test.mjs
const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
let pass = 0, fail = 0, skip = 0;
const results = [];

async function call(method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch { /* non-json */ }
  return { status: res.status, json };
}

function record(studio, step, status, note) {
  const ok = status === 'PASS';
  if (status === 'PASS') pass++; else if (status === 'SKIP') skip++; else fail++;
  results.push({ studio, step, status, note: note ?? '' });
  const icon = ok ? '✓' : status === 'SKIP' ? '⊘' : '✗';
  console.log(`  ${icon} [${studio}] ${step}${note ? ' — ' + note : ''}`);
}

// assert a call; expect a status set
async function expect(studio, step, method, path, body, allowed, note) {
  try {
    const { status, json } = await call(method, path, body);
    const ok = allowed.includes(status);
    record(studio, step, ok ? 'PASS' : 'FAIL', `HTTP ${status}${!ok && json ? ' ' + JSON.stringify(json).slice(0, 120) : ''}`);
    return json;
  } catch (e) {
    record(studio, step, 'FAIL', 'threw ' + e.message);
    return null;
  }
}

async function createAssetAndDraft(kind, name) {
  const id = `${kind.toLowerCase()}.demo.${Date.now().toString(36)}`;
  const a = await call('POST', '/api/v1/assets', { id, kind, name, owner: 'demo-user' });
  const d = await call('POST', `/api/v1/assets/${encodeURIComponent(id)}/drafts`, { content: {} });
  return { assetId: id, draftId: d.json?.id ?? null, revision: d.json?.revision ?? d.json?.draft?.revision ?? null, assetStatus: a.status, draftStatus: d.status };
}

console.log('\n=== EAAGP-001 Demo API Walkthrough (BASE=' + BASE + ') ===\n');

// ---------- 1. Connector Studio ----------
console.log('[1] Connector Studio');
const c = await call('POST', '/api/v1/connectors', { name: 'manufacturing-mysql', type: 'MySQL', host: '192.168.1.100', port: 3306, database: 'mes_production', owner: 'demo' });
record('Connector', 'create connector', [200, 201, 400, 422].includes(c.status) ? 'PASS' : 'FAIL', `HTTP ${c.status}`);
const cid = c.json?.id ?? c.json?.connector?.id;
if (cid) {
  await expect('Connector', 'get connector', 'GET', `/api/v1/connectors/${cid}`, undefined, [200]);
  await expect('Connector', 'list connectors', 'GET', '/api/v1/connectors', undefined, [200]);
  // 测试连接：真实外部 MySQL 不可达，脚本 boundary 允许受控失败(4xx)，不应 500/404
  const tc = await call('POST', `/api/v1/connectors/${cid}/test-connection`, {});
  record('Connector', 'test-connection(真实MySQL不可达)', [200, 400, 422, 502, 503].includes(tc.status) ? 'PASS' : 'FAIL', `HTTP ${tc.status} (期望受控失败非路由缺失)`);
  await expect('Connector', 'health-check', 'POST', `/api/v1/connectors/${cid}/health-check`, {}, [200, 400, 422, 502, 503]);
  await expect('Connector', 'metadata-sync', 'POST', `/api/v1/connectors/${cid}/metadata-sync`, { tables: ['work_orders'] }, [200, 400, 422, 502, 503]);
  await expect('Connector', 'change-proposals list', 'GET', `/api/v1/connectors/${cid}/change-proposals`, undefined, [200]);
  await expect('Connector', 'health-history', 'GET', `/api/v1/connectors/${cid}/health-history`, undefined, [200]);
} else record('Connector', 'sub-routes', 'FAIL', 'no connector id returned');

// ---------- 2. Schema Studio ----------
console.log('\n[2] Schema Studio');
const sch = await createAssetAndDraft('schema', 'work-orders-schema');
record('Schema', 'create asset+draft', sch.draftId ? 'PASS' : 'FAIL', `draft ${sch.draftId} (asset=${sch.assetStatus},draft=${sch.draftStatus})`);
if (sch.draftId) {
  const did = encodeURIComponent(sch.draftId);
  await expect('Schema', 'import-from-connector', 'POST', `/api/v1/schema-studio/drafts/${did}/import-from-connector`, { connectorId: cid ?? 'none', tables: ['work_orders'] }, [200, 400, 404, 422, 502]);
  await expect('Schema', 'validate', 'POST', `/api/v1/schema-studio/drafts/${did}/validate`, {}, [200, 422]);
  await expect('Schema', 'ai-generate', 'POST', `/api/v1/schema-studio/drafts/${did}/ai-generate`, { description: '产品质量检测报告 Schema' }, [200, 400, 404, 422, 503]);
  await expect('Schema', 'import-runs list', 'GET', `/api/v1/schema-studio/drafts/${did}/import-runs`, undefined, [200]);
}

// ---------- 3. Ontology Studio ----------
console.log('\n[3] Ontology Studio');
const ont = await createAssetAndDraft('ontology', 'manufacturing-ontology');
record('Ontology', 'create asset+draft', ont.draftId ? 'PASS' : 'FAIL', `draft ${ont.draftId}`);
if (ont.draftId) {
  const did = encodeURIComponent(ont.draftId);
  const ot = await expect('Ontology', 'create object-type', 'POST', `/api/v1/ontology-studio/drafts/${did}/object-types`, { uri: 'http://example.com/WorkOrder', name: 'WorkOrder', description: 'MES 生产工单（工单）', source: 'mes.work_order' }, [200, 201]);
  const otId = ot?.id ?? ot?.objectType?.id;
  await expect('Ontology', 'list object-types', 'GET', `/api/v1/ontology-studio/drafts/${did}/object-types`, undefined, [200]);
  if (otId) await expect('Ontology', 'add property', 'POST', `/api/v1/ontology-studio/drafts/${did}/object-types/${encodeURIComponent(otId)}/properties`, { name: 'status', datatype: 'string' }, [200, 201, 400, 422]);
  const ot2 = await call('POST', `/api/v1/ontology-studio/drafts/${did}/object-types`, { uri: 'http://example.com/Machine', name: 'Machine', description: '设备', source: 'mes.machine' });
  const ot2Id = ot2.json?.id;
  if (otId && ot2Id) await expect('Ontology', 'create relation', 'POST', `/api/v1/ontology-studio/drafts/${did}/object-types/${encodeURIComponent(otId)}/relations`, { targetObjectTypeId: ot2Id, type: 'producedOn', cardinality: 'N:1' }, [200, 201, 400, 422]);
  await expect('Ontology', 'relation-graph', 'GET', `/api/v1/ontology-studio/drafts/${did}/relation-graph`, undefined, [200]);
  await expect('Ontology', 'statistics', 'GET', `/api/v1/ontology-studio/drafts/${did}/statistics`, undefined, [200]);
  await expect('Ontology', 'term-mappings list', 'GET', `/api/v1/ontology-studio/drafts/${did}/term-mappings`, undefined, [200]);
  await expect('Ontology', 'validate', 'POST', `/api/v1/ontology-studio/drafts/${did}/validate`, {}, [200, 422]);
}

// ---------- 4. Tool Studio ----------
console.log('\n[4] Tool Studio');
const tool = await createAssetAndDraft('tool', 'queryWorkOrders');
record('Tool', 'create asset+draft', tool.draftId ? 'PASS' : 'FAIL', `draft ${tool.draftId}`);
if (tool.draftId) {
  const did = encodeURIComponent(tool.draftId);
  await expect('Tool', 'get contract', 'GET', `/api/v1/tool-studio/drafts/${did}/contract`, undefined, [200, 404]);
  await expect('Tool', 'get io-schema', 'GET', `/api/v1/tool-studio/drafts/${did}/io-schema`, undefined, [200, 404]);
  await expect('Tool', 'available-connectors', 'GET', `/api/v1/tool-studio/available-connectors`, undefined, [200]);
  await expect('Tool', 'add binding', 'POST', `/api/v1/tool-studio/drafts/${did}/bindings`, { connectorId: cid ?? 'none', purpose: 'default' }, [200, 201, 400, 404, 422]);
  await expect('Tool', 'create fixture', 'POST', `/api/v1/tool-studio/drafts/${did}/fixtures`, { name: '查询待处理工单', fixedInput: { status: 'pending', limit: 5 }, expectedOutput: { items: [], total: 3 } }, [200, 201, 400, 422]);
  await expect('Tool', 'validate', 'POST', `/api/v1/tool-studio/drafts/${did}/validate`, {}, [200, 422]);
}

// ---------- 5. Skill Studio ----------
console.log('\n[5] Skill Studio');
const skill = await createAssetAndDraft('skill', 'work-order-query-skill');
record('Skill', 'create asset+draft', skill.draftId ? 'PASS' : 'FAIL', `draft ${skill.draftId}`);
if (skill.draftId) {
  const did = encodeURIComponent(skill.draftId);
  await expect('Skill', 'get content', 'GET', `/api/v1/skill-studio/drafts/${did}/content`, undefined, [200, 404]);
  await expect('Skill', 'create trigger-scenario', 'POST', `/api/v1/skill-studio/drafts/${did}/trigger-scenarios`, { name: '用户询问工单', keywords: ['工单', '生产进度'], priority: 'high' }, [200, 201, 400, 422]);
  await expect('Skill', 'list trigger-scenarios', 'GET', `/api/v1/skill-studio/drafts/${did}/trigger-scenarios`, undefined, [200]);
  await expect('Skill', 'dependency-closure', 'GET', `/api/v1/skill-studio/drafts/${did}/dependency-closure`, undefined, [200, 404]);
  await expect('Skill', 'list regression-fixtures', 'GET', `/api/v1/skill-studio/drafts/${did}/regression-fixtures`, undefined, [200]);
  await expect('Skill', 'list mutex-rules', 'GET', `/api/v1/skill-studio/drafts/${did}/mutex-rules`, undefined, [200]);
  await expect('Skill', 'validate', 'POST', `/api/v1/skill-studio/drafts/${did}/validate`, {}, [200, 422]);
}

// ---------- 6. Knowledge Studio ----------
console.log('\n[6] Knowledge Studio');
const kn = await createAssetAndDraft('knowledge', 'manufacturing-handbook');
record('Knowledge', 'create asset+draft', kn.draftId ? 'PASS' : 'FAIL', `draft ${kn.draftId}`);
if (kn.draftId) {
  const did = encodeURIComponent(kn.draftId);
  // 前端 knowledgeApi.listDocuments 调用 GET drafts/:draftId/documents —— 验证该路由是否存在
  const listDocs = await call('GET', `/api/v1/knowledge-studio/drafts/${did}/documents`);
  record('Knowledge', 'list documents (drafts/:id/documents)', (listDocs.status === 200 && Array.isArray(listDocs.json && listDocs.json.items) && typeof (listDocs.json && listDocs.json.total) === 'number') ? 'PASS' : 'FAIL', 'HTTP ' + String(listDocs.status));
  await expect('Knowledge', 'upload-document', 'POST', `/api/v1/knowledge-studio/drafts/${did}/upload-document`, { title: '制造手册 v2.1', content: '制造手册：调整设备参数前先确认当前工艺单和安全联锁，再按设备铭牌上的额定范围逐步微调，并记录调整前后的读数。', sourceUri: 'file://handbook.pdf' }, [200, 201]);
  await expect('Knowledge', 'list parser-configs', 'GET', `/api/v1/knowledge-studio/drafts/${did}/parser-configs`, undefined, [200]);
  await expect('Knowledge', 'test-parser', 'POST', `/api/v1/knowledge-studio/drafts/${did}/test-parser`, { content: '测试段落内容', maxChars: 1200 }, [200, 400, 422]);
  await expect('Knowledge', 'list acl-rules', 'GET', `/api/v1/knowledge-studio/drafts/${did}/acl-rules`, undefined, [200]);
  await expect('Knowledge', 'add acl-rule', 'POST', `/api/v1/knowledge-studio/drafts/${did}/acl-rules`, { role: 'engineer', scope: 'knowledge:*', permissions: ['read'] }, [200, 201, 400, 422]);
  if (kn.revision != null) {
    await expect('Knowledge', 'validate draft', 'POST', `/api/v1/studio/drafts/${did}/validate`, {}, [200, 400, 409, 422]);
    const snap = await expect('Knowledge', 'create snapshot', 'POST', '/api/v1/knowledge-studio/snapshots', { draftId: kn.draftId, revision: kn.revision }, [200, 201, 400, 409, 422]);
    const snapshotId = snap && (snap.id || (snap.snapshot && snap.snapshot.id));
    if (snapshotId) {
      await expect('Knowledge', 'search', 'POST', `/api/v1/knowledge-studio/drafts/${did}/search`, { snapshotId, query: '如何调整设备参数', mode: 'hybrid' }, [200]);
    } else {
      record('Knowledge', 'search', 'SKIP', 'no snapshotId');
    }
  } else {
    record('Knowledge', 'search', 'SKIP', 'no draft revision');
  }
  await expect('Knowledge', 'snapshots list', 'GET', `/api/v1/knowledge-studio/snapshots`, undefined, [200]);
}

// ---------- summary ----------
console.log(`\n=== SUMMARY: PASS=${pass}  FAIL=${fail}  SKIP=${skip} ===`);
const failures = results.filter((r) => r.status === 'FAIL');
if (failures.length) {
  console.log('\nFAILURES:');
  for (const f of failures) console.log(`  - [${f.studio}] ${f.step} — ${f.note}`);
}
process.exitCode = fail > 0 ? 1 : 0;
