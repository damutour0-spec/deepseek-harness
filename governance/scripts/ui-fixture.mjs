// Hermetic browser-test fixture. All records are created through real governance APIs.
// This is test data setup, not a real DSH/model execution or production acceptance claim.
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { seedActiveSessionLease } from './session-lease-fixture.mjs';
import { seedAssembledTaskDefinitionVersion } from './task-definition-fixture.mjs';
import { seedAssignmentGrantFixture } from './assignment-grant-fixture.mjs';

const base = process.env.CONTROL_PLANE ?? 'http://127.0.0.1:3000';
const suffix = Date.now().toString(36);
const schemaId = `schema.ui-fixture.${suffix}`;
const toolId = `tool.ui-fixture.${suffix}`;
const skillId = `skill.ui-fixture.${suffix}`;
const roleId = `role.ui-fixture.${suffix}`;
const nodeId = `node-ui-fixture-${suffix}`;
const instanceId = `dsh-ui-fixture-${suffix}`;
const reportPath = resolve(process.argv[2] ?? '../.runtime/ui-asset-production-fixture.json');
const report = {
  ok: false,
  environment: 'isolated-ui-fixture',
  realModelExecution: false,
  startedAt: new Date().toISOString(),
  base,
  schemaId,
  toolId,
  roleId,
  nodeId,
  instanceId,
};

async function api(path, method = 'GET', body) {
  const response = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${JSON.stringify(data)}`);
  return data;
}

async function saveReport() {
  await mkdir(dirname(reportPath), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}

try {
  await api('/assets', 'POST', { id: schemaId, kind: 'schema', name: '浏览器验收报告 Schema', owner: 'ui-regression', source: { type: 'internal', reference: suffix } });
  await api('/assets', 'POST', { id: toolId, kind: 'tool', name: '浏览器验收只读 Tool', owner: 'ui-regression', source: { type: 'internal', reference: suffix } });

  const schemaDraft = await api(`/assets/${schemaId}/drafts`, 'POST', {
    content: {
      schema: { type: 'object', description: '企业安全规则不可覆盖', properties: { summary: { type: 'string' }, tenantId: { type: 'string' } }, required: ['summary'] },
      deps: [], acl: {}, source: { type: 'internal', reference: suffix },
    },
  });
  const schemaVersion = await api(`/assets/${schemaId}/drafts/${schemaDraft.id}/freeze`, 'POST', { revision: schemaDraft.revision, version: '1.0.0' });
  Object.assign(report, { schemaDraftId: schemaDraft.id, schemaVersionId: schemaVersion.id, schemaDigest: schemaVersion.content_digest });
  const schemaEvaluation = await api('/asset-evaluation-runs', 'POST', { assetVersionId: schemaVersion.id, datasetVersion: 'ui-fixture-schema-v1' });
  await api(`/assets/${schemaId}/versions/1.0.0/publish`, 'POST', {});
  report.schemaEvaluationId = schemaEvaluation.id;

  const toolDraft = await api(`/assets/${toolId}/drafts`, 'POST', {
    content: {
      schema: { inputSchema: schemaVersion.id, access: 'read', runtimeToolName: 'read', description: '隔离浏览器验收，不连接外部系统' },
      deps: [{ versionId: schemaVersion.id, relationType: 'schemaInput', sourcePath: '$.inputSchema', required: true }],
      acl: {}, source: { type: 'internal', reference: suffix },
    },
  });
  const toolVersion = await api(`/assets/${toolId}/drafts/${toolDraft.id}/freeze`, 'POST', { revision: toolDraft.revision, version: '1.0.0' });
  const toolEvaluation = await api('/asset-evaluation-runs', 'POST', { assetVersionId: toolVersion.id, datasetVersion: 'ui-fixture-tool-v1' });
  await api(`/assets/${toolId}/versions/1.0.0/publish`, 'POST', {});
  Object.assign(report, { toolDraftId: toolDraft.id, toolVersionId: toolVersion.id, toolDigest: toolVersion.content_digest, toolEvaluationId: toolEvaluation.id });

  await api('/assets', 'POST', { id: skillId, kind: 'skill', name: '浏览器验收技能', owner: 'ui-regression', source: { type: 'internal', reference: suffix } });
  const skillDraft = await api(`/assets/${skillId}/drafts`, 'POST', {
    content: {
      schema: { description: '只读说明', whenToUse: '验收', skillMarkdown: '# 只读\n' },
      deps: [], acl: {}, source: { type: 'internal', reference: suffix },
    },
  });
  const skillVersion = await api(`/assets/${skillId}/drafts/${skillDraft.id}/freeze`, 'POST', { revision: skillDraft.revision, version: '1.0.0' });
  await api('/asset-evaluation-runs', 'POST', { assetVersionId: skillVersion.id, datasetVersion: 'ui-fixture-skill-v1' });
  await api(`/assets/${skillId}/versions/1.0.0/publish`, 'POST', {});
  Object.assign(report, { skillId, skillVersionId: skillVersion.id });

  await api('/roles', 'POST', { id: roleId, name: '浏览器全链验收岗位', owner: 'ui-regression' });
  const rolePackage = await api(`/roles/${roleId}/packages`, 'POST', {
    versionLabel: '1.0.0',
    assets: {
      skills: [], tools: [{ assetId: toolId, versionId: toolVersion.id }], knowledge: [],
      contexts: [{ versionId: schemaVersion.id, section: 'enterprise' }],
    },
  });
  Object.assign(report, { rolePackageId: rolePackage.id, rolePackageDigest: rolePackage.content_digest });

  const artifact = await api('/build-artifacts', 'POST', { rolePackageId: rolePackage.id, runtimeVersion: '0.2.1-rc.3', compilerVersion: 'dsh-compiler-0.2.0' });
  const release = await api('/package-releases', 'POST', { artifactId: artifact.id });
  const artifactEvaluation = await api('/evaluation-runs', 'POST', { artifactId: artifact.id, datasetVersion: 'ui-fixture-artifact-v1' });
  const approved = await api(`/package-releases/${release.id}/approve`, 'POST', { approvedBy: 'ui-regression' });
  Object.assign(report, {
    artifactId: artifact.id, artifactDigest: artifact.content_digest, releaseId: release.id,
    artifactEvaluationId: artifactEvaluation.id, releaseStatus: approved.status,
  });

  const enrollment = await api('/enrollment-tokens', 'POST', { nodeId, tenantId: 'default', ttlSeconds: 300 });
  await api('/nodes', 'POST', { id: nodeId, name: 'Isolated UI fixture node', enrollmentToken: enrollment.token });
  const pair = generateKeyPairSync('x25519');
  const publicKey = pair.publicKey.export({ format: 'der', type: 'spki' });
  const contextKeyId = `sha256:${createHash('sha256').update(publicKey).digest('hex')}`;
  await api('/runtime-instances', 'POST', { id: instanceId, nodeId, runtimeType: 'dsh', runtimeVersion: 'ui-fixture', contextPublicKey: publicKey.toString('base64url'), contextKeyId });
  const grant = await seedAssignmentGrantFixture({ tenantId: 'default', releaseId: release.id });
  const assignment = await api('/runtime-assignments', 'POST', { runtimeInstanceId: instanceId, roleId, desiredReleaseId: release.id, grantId: grant.grantId, acceptNewTasks: true });
  report.assignmentId = assignment.id;
  await api('/release-targets', 'POST', { packageReleaseId: release.id, runtimeInstanceId: instanceId, batchNo: 1 });
  await api(`/runtime-instances/${instanceId}/heartbeat`, 'POST', { observedArtifactId: artifact.id, observedDigest: artifact.content_digest, status: 'ready', acceptNewTasks: true });
  await api(`/runtime-assignments/${assignment.id}/heartbeat`, 'POST', { observedArtifactId: artifact.id, observedDigest: artifact.content_digest, scopeDigest: assignment.scope_digest, status: 'ready', acceptNewTasks: true });
  const taskDefinitionVersionId = await seedAssembledTaskDefinitionVersion({ assignmentId: assignment.id });
  report.taskDefinitionVersionId = taskDefinitionVersionId;

  const providerId = `cp.ui-fixture.${suffix}`;
  await api('/context-providers', 'POST', { id: providerId, sourceKind: 'request-facts', supportedScopes: ['plant-a'], freshnessSeconds: 30, authRequirements: { roles: ['reader'] }, config: {} });
  const sessionLeaseId = `lease.session.${suffix}`;
  const marketSessionId = `ses.ui.${suffix}`;
  await seedActiveSessionLease({ tenantId: 'default', sessionId: marketSessionId, leaseId: sessionLeaseId });
  const task = await api('/task-runs', 'POST', {
    assignmentId: assignment.id,
    taskDefinitionVersionId,
    leaseId: sessionLeaseId,
    marketSessionId,
    input: { prompt: '隔离浏览器快照展示夹具' },
    contextComposition: {
      principal: { roles: ['reader'], scopes: ['plant-a'] }, tokenBudget: 2000,
      workProviderId: providerId,
      workFacts: [{ key: 'work-order', text: '浏览器验收工作事实', sourceRef: `request://work/${suffix}`, version: 'work-v1' }],
      realtimeProviderId: providerId,
      realtimeFacts: [{ key: 'device-state', text: `动态标记-${suffix}；实时设备状态`, sourceRef: `request://device/${suffix}`, version: 'observation-v1' }],
    },
  });
  Object.assign(report, { taskRunId: task.id, contextSnapshotId: task.context_snapshot_id });
  await api(`/task-runs/${task.id}/dispatch`, 'POST', {});
  const leaseId = `lease.context.${suffix}`;
  await api(`/task-runs/${task.id}/context-delivery`, 'POST', { runtimeInstanceId: instanceId, leaseId });
  await api(`/task-runs/${task.id}/context-delivery/ack`, 'POST', { runtimeInstanceId: instanceId, leaseId });
  await api(`/task-runs/${task.id}/start`, 'POST', {});
  const completed = await api(`/task-runs/${task.id}/complete`, 'POST', { result: { output: 'UI fixture completed without model execution' } });
  report.taskStatus = completed.status;
  report.ok = true;
  report.completedAt = new Date().toISOString();
  await saveReport();
  console.log(`UI fixture ready: taskRun=${task.id}, report=${reportPath}`);
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
  report.completedAt = new Date().toISOString();
  await saveReport();
  throw error;
}
