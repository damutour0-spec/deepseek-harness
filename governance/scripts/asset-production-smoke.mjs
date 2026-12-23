// Production asset governance regression. Runs against an isolated governance instance.
import { seedAssignmentGrantFixture } from './assignment-grant-fixture.mjs';
const BASE = (process.env.BASE_URL ?? 'http://localhost:3000') + '/api/v1';
const RUN = Date.now().toString(36);
const SCHEMA = `schema.quality.report_${RUN}`;
const TOOL = `tool.qms.read_${RUN}`;
const SKILL = `skill.qms.read_${RUN}`;
let pass = 0;
let fail = 0;
async function request(path, method = 'GET', body) {
  const response = await fetch(`${BASE}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await response.json();
  return { status: response.status, data };
}
async function ok(path, method, body) {
  const result = await request(path, method, body);
  if (result.status >= 300) throw new Error(`${result.status} ${JSON.stringify(result.data)}`);
  return result.data;
}
async function check(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); pass++; }
  catch (error) { console.log(`  ✗ ${name}: ${error.message}`); fail++; }
}
function assert(value, message) { if (!value) throw new Error(message); }

console.log('v3.1 资产生产契约回归开始');
let draft;
let productionPackage;
await check('创建 Schema 资产', async () => { await ok('/assets', 'POST', { id: SCHEMA, kind: 'schema', name: '质量异常报告 Schema', source: { type: 'internal' } }); });
await check('创建可变 AssetDraft', async () => { draft = await ok(`/assets/${SCHEMA}/drafts`, 'POST', { content: { schema: { type: 'object', properties: { summary: { type: 'string' } } }, deps: [], acl: {}, source: { type: 'internal', reference: RUN } } }); assert(draft.revision === 1, 'revision'); });
await check('Draft 乐观锁更新', async () => { const updated = await ok(`/assets/${SCHEMA}/drafts/${draft.id}`, 'PUT', { revision: 1, content: draft.content }); assert(updated.revision === 2, 'revision not incremented'); draft = updated; });
await check('过期 Draft revision 被拒绝', async () => { const result = await request(`/assets/${SCHEMA}/drafts/${draft.id}`, 'PUT', { revision: 1, content: {} }); assert(result.status === 409 && result.data.error.code === 'DRAFT_REVISION_CONFLICT', JSON.stringify(result)); });
await check('冻结 Draft 生成不可变版本', async () => { const version = await ok(`/assets/${SCHEMA}/drafts/${draft.id}/freeze`, 'POST', { revision: 2, version: '1.0.0' }); assert(version.id === `${SCHEMA}@1.0.0` && version.draft_id === draft.id, 'freeze lineage'); });
await check('未评估资产版本不能发布', async () => { const result = await request(`/assets/${SCHEMA}/versions/1.0.0/publish`, 'POST', {}); assert(result.status === 409 && result.data.error.code === 'ASSET_EVALUATION_REQUIRED', JSON.stringify(result)); });
await check('资产技术评估保存检查证据', async () => { const evaluation = await ok('/asset-evaluation-runs', 'POST', { assetVersionId: `${SCHEMA}@1.0.0`, datasetVersion: 'quality-schema-v1' }); assert(evaluation.status === 'passed' && evaluation.checks.length >= 4, 'evaluation evidence'); });
await check('评估后发布资产版本', async () => { const version = await ok(`/assets/${SCHEMA}/versions/1.0.0/publish`, 'POST', {}); assert(version.evaluation_run_id, 'evaluation not bound'); });
await check('创建 Tool 资产', async () => { await ok('/assets', 'POST', { id: TOOL, kind: 'tool', name: 'QMS 只读查询' }); });
await check('明文秘密在冻结时被拒绝', async () => { const result = await request(`/assets/${TOOL}/versions`, 'POST', { version: '0.0.1', schema: { apiKey: 'plaintext-secret' } }); assert(result.status === 422 && result.data.error.code === 'SECRET_CONTENT_DETECTED', JSON.stringify(result)); });
await check('latest 依赖被拒绝', async () => { const result = await request(`/assets/${TOOL}/versions`, 'POST', { version: '0.0.1', deps: [`${SCHEMA}@latest`] }); assert(result.status === 422 && result.data.error.code === 'EXACT_DEPENDENCY_VERSION_REQUIRED', JSON.stringify(result)); });
await check('精确版本依赖冻结并写入图', async () => { const version = await ok(`/assets/${TOOL}/versions`, 'POST', { version: '1.0.0', schema: { inputSchema: `${SCHEMA}@1.0.0`, access: 'read', runtimeToolName: 'read' }, deps: [{ versionId: `${SCHEMA}@1.0.0`, relationType: 'schemaInput', sourcePath: '$.input' }], source: { type: 'internal', reference: RUN } }); assert(version.content_digest.startsWith('sha256:'), 'digest'); });
await check('依赖图返回真实节点与边', async () => { const graph = await ok(`/asset-dependencies?versionId=${encodeURIComponent(`${TOOL}@1.0.0`)}&depth=1`); assert(graph.nodes.length === 2 && graph.edges[0].relation_type === 'schemaInput', JSON.stringify(graph)); });
await check('跨版本依赖不误判为同版本循环', async () => { const result = await request(`/assets/${SCHEMA}/versions`, 'POST', { version: '2.0.0', schema: { type: 'object' }, deps: [`${TOOL}@1.0.0`] }); assert(result.status === 200 && result.data.id === `${SCHEMA}@2.0.0`, JSON.stringify(result)); });
await check('评估并发布 Tool', async () => { await ok('/asset-evaluation-runs', 'POST', { assetVersionId: `${TOOL}@1.0.0`, datasetVersion: 'qms-tool-technical-v1' }); await ok(`/assets/${TOOL}/versions/1.0.0/publish`, 'POST', {}); });
await check('创建并发布 Skill 父版本', async () => { await ok('/assets', 'POST', { id: SKILL, kind: 'skill', name: 'QMS 只读技能' }); await ok(`/assets/${SKILL}/versions`, 'POST', { version: '1.0.0', schema: { description: '只读说明', whenToUse: '验收', skillMarkdown: '# 只读\n' }, source: { type: 'internal', reference: RUN } }); await ok('/asset-evaluation-runs', 'POST', { assetVersionId: `${SKILL}@1.0.0`, datasetVersion: 'skill-variant-v1' }); await ok(`/assets/${SKILL}/versions/1.0.0/publish`, 'POST', {}); });
await check('Variant 禁止安全策略覆盖', async () => { const result = await request('/variants', 'POST', { id: `var.forbidden.${RUN}`, assetId: SKILL, parentVersionId: `${SKILL}@1.0.0`, overlay: { acl: {} } }); assert(result.status === 422 && result.data.error.code === 'VARIANT_OVERLAY_FORBIDDEN', JSON.stringify(result)); });
await check('受限 Variant 物化为新 AssetVersion', async () => { await ok('/variants', 'POST', { id: `var.safe.${RUN}`, assetId: SKILL, parentVersionId: `${SKILL}@1.0.0`, overlay: { description: '工厂只读说明' } }); const version = await ok(`/variants/var.safe.${RUN}/materialize`, 'POST', { version: '1.0.1' }); assert(version.outputVersionId === `${SKILL}@1.0.1` && version.materializationReport.parentVersionId === `${SKILL}@1.0.0`, 'materialization lineage'); });
await check('岗位包拒绝未发布 Variant 版本', async () => { await ok('/roles', 'POST', { id: `role.reject.${RUN}`, name: '拒绝未评估资产' }); const result = await request(`/roles/role.reject.${RUN}/packages`, 'POST', { versionLabel: '1.0.0', assets: { skills: [`${SKILL}@1.0.1`] } }); assert(result.status === 409 && result.data.error.code === 'ASSET_VERSION_NOT_PUBLISHED', JSON.stringify(result)); });
await check('岗位包固定已发布精确版本', async () => { await ok('/roles', 'POST', { id: `role.asset.${RUN}`, name: '资产生产验收岗位' }); productionPackage = await ok(`/roles/role.asset.${RUN}/packages`, 'POST', { versionLabel: '1.0.0', assets: { tools: [{ assetId: TOOL, versionId: `${TOOL}@1.0.0` }] } }); assert(productionPackage.content_digest, 'package digest'); });
await check('构建使用运行时工具绑定而非治理资产 ID', async () => { const artifact = await ok('/build-artifacts', 'POST', { rolePackageId: productionPackage.id, compilerVersion: 'dsh-compiler-0.2.0' }); const full = await ok(`/build-artifacts/${artifact.id}`); const pep = full.dependency_manifest.patch[1].config.plugins.find((plugin) => plugin.id === 'permission-pep'); assert(pep.config.toolAllow[0] === 'read' && !pep.config.toolAllow.includes(TOOL), JSON.stringify(pep.config)); });
await check('影响分析覆盖发布与 Assignment 计算漂移', async () => { const artifact = await ok('/build-artifacts', 'POST', { rolePackageId: productionPackage.id, compilerVersion: 'dsh-compiler-0.2.0' }); await ok('/evaluation-runs', 'POST', { artifactId: artifact.id, datasetVersion: 'asset-impact-v1' }); const release = await ok('/package-releases', 'POST', { artifactId: artifact.id }); await ok(`/package-releases/${release.id}/approve`, 'POST', {}); const nodeId = `node.impact.${RUN}`; const instanceId = `dsh.impact.${RUN}`; const enrollment = await ok('/enrollment-tokens', 'POST', { nodeId, tenantId: 'default' }); await ok('/nodes', 'POST', { id: nodeId, enrollmentToken: enrollment.token }); await ok('/runtime-instances', 'POST', { id: instanceId, nodeId }); const grant = await seedAssignmentGrantFixture({ tenantId: 'default', releaseId: release.id }); const assignment = await ok('/runtime-assignments', 'POST', { runtimeInstanceId: instanceId, roleId: `role.asset.${RUN}`, desiredReleaseId: release.id, grantId: grant.grantId, acceptNewTasks: true }); const impact = await ok(`/assets/${TOOL}/impact?versionId=${encodeURIComponent(`${TOOL}@1.0.0`)}`); assert(impact.artifacts.some((item) => item.id === artifact.id) && impact.releases.some((item) => item.id === release.id) && impact.assignments.some((item) => item.id === assignment.id && item.drift === true), JSON.stringify(impact)); });
await check('影响分析覆盖岗位包', async () => { const impact = await ok(`/assets/${TOOL}/impact?versionId=${encodeURIComponent(`${TOOL}@1.0.0`)}`); assert(impact.packages.some((pkg) => pkg.id === `role.asset.${RUN}@1.0.0`), JSON.stringify(impact)); });
await check('Schema 下游影响可追溯', async () => { const impact = await ok(`/assets/${SCHEMA}/impact?versionId=${encodeURIComponent(`${SCHEMA}@1.0.0`)}`); assert(impact.assets.some((asset) => asset.version_id === `${TOOL}@1.0.0`), JSON.stringify(impact)); });
console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
process.exit(fail ? 1 : 0);
