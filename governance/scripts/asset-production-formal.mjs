// 正式治理环境验收：真实资产 → 发布 → 签名 → Assignment → DSH → TaskRun → 证据。
// 不伪造心跳、执行结果或模型输出；节点失败时保留真实失败记录与报告。
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { seedAssignmentGrantFixture } from './assignment-grant-fixture.mjs';

const base = process.env.CONTROL_PLANE ?? 'http://127.0.0.1:3000';
const DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://mfg:mfg@localhost:5432/mfg_governance';
const suffix = Date.now().toString(36);
const schemaId = `schema.asset-production.${suffix}`;
const toolId = `tool.asset-production.${suffix}`;
const roleId = `role.asset-production.${suffix}`;
const nodeId = `node-asset-production-${suffix}`;
const instanceId = `dsh-asset-production-${suffix}`;
const marker = `ASSET_PRODUCTION_OK_${suffix}`;
const reportPath = resolve(process.argv[2] ?? '../.runtime/asset-production-formal-verification.json');
const sleep = (ms) => new Promise((resolveWait) => setTimeout(resolveWait, ms));
const report = {
  ok: false,
  environment: 'formal-local-governance',
  startedAt: new Date().toISOString(),
  base,
  schemaId,
  toolId,
  roleId,
  nodeId,
  instanceId,
  checks: [],
};
let child;
let nodeLog = '';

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
async function expectError(path, method, body, status, code) {
  const response = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json();
  if (response.status !== status || data.error?.code !== code) {
    throw new Error(`expected ${status}/${code}, got ${response.status} ${JSON.stringify(data)}`);
  }
  return { status: response.status, code: data.error.code };
}
async function step(name, action) {
  const value = await action();
  report.checks.push({ name, passed: true, at: new Date().toISOString() });
  console.log(`PASS ${name}`);
  return value;
}
async function saveReport() {
  await mkdir(dirname(reportPath), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}

try {
  await step('治理服务健康检查', () => api('/../healthz').catch(async () => {
    const response = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`healthz ${response.status}`);
    return response.json();
  }));

  await step('创建 Schema 与 Tool 资产定义', async () => {
    await api('/assets', 'POST', { id: schemaId, kind: 'schema', name: '资产生产验收报告 Schema', owner: 'asset-production-acceptance', tags: ['acceptance', 'v3.1'], source: { type: 'internal', reference: suffix } });
    await api('/assets', 'POST', { id: toolId, kind: 'tool', name: '资产生产验收只读 Tool', owner: 'asset-production-acceptance', tags: ['acceptance', 'v3.1'], source: { type: 'internal', reference: suffix } });
  });

  const schemaDraft = await step('创建并冻结 Schema AssetDraft', async () => {
    const draft = await api(`/assets/${schemaId}/drafts`, 'POST', {
      content: {
        schema: { type: 'object', properties: { summary: { type: 'string' }, marker: { type: 'string' } }, required: ['summary'] },
        deps: [], acl: {}, source: { type: 'internal', reference: suffix },
      },
    });
    const version = await api(`/assets/${schemaId}/drafts/${draft.id}/freeze`, 'POST', { revision: draft.revision, version: '1.0.0' });
    report.schemaDraftId = draft.id;
    report.schemaVersionId = version.id;
    report.schemaDigest = version.content_digest;
    return draft;
  });
  if (!report.schemaVersionId || !report.schemaDigest) throw new Error(`Schema freeze lineage missing: ${schemaDraft.id}`);

  await step('未评估 Schema 版本发布被门禁拒绝', () => expectError(`/assets/${schemaId}/versions/1.0.0/publish`, 'POST', {}, 409, 'ASSET_EVALUATION_REQUIRED'));
  await step('Schema 技术评估并发布', async () => {
    const evaluation = await api('/asset-evaluation-runs', 'POST', { assetVersionId: report.schemaVersionId, datasetVersion: 'asset-production-schema-v1' });
    if (evaluation.status !== 'passed') throw new Error(`Schema evaluation failed: ${JSON.stringify(evaluation)}`);
    const published = await api(`/assets/${schemaId}/versions/1.0.0/publish`, 'POST', {});
    if (published.evaluation_run_id !== evaluation.id) throw new Error('Schema publication did not bind evaluation');
    report.schemaEvaluationId = evaluation.id;
  });

  await step('创建并冻结带精确 Schema 依赖的 Tool Draft', async () => {
    const draft = await api(`/assets/${toolId}/drafts`, 'POST', {
      content: {
        schema: { inputSchema: report.schemaVersionId, access: 'read', runtimeToolName: 'read', description: '正式资产链验收，不连接外部工厂系统' },
        deps: [{ versionId: report.schemaVersionId, relationType: 'schemaInput', sourcePath: '$.inputSchema', required: true }],
        acl: {}, source: { type: 'internal', reference: suffix },
      },
    });
    const version = await api(`/assets/${toolId}/drafts/${draft.id}/freeze`, 'POST', { revision: draft.revision, version: '1.0.0' });
    report.toolDraftId = draft.id;
    report.toolVersionId = version.id;
    report.toolDigest = version.content_digest;
  });
  await step('Tool 技术评估、发布与依赖图', async () => {
    const evaluation = await api('/asset-evaluation-runs', 'POST', { assetVersionId: report.toolVersionId, datasetVersion: 'asset-production-tool-v1' });
    if (evaluation.status !== 'passed') throw new Error(`Tool evaluation failed: ${JSON.stringify(evaluation)}`);
    await api(`/assets/${toolId}/versions/1.0.0/publish`, 'POST', {});
    const graph = await api(`/asset-dependencies?versionId=${encodeURIComponent(report.toolVersionId)}&depth=1`);
    if (!graph.edges.some((edge) => edge.source_version_id === report.toolVersionId && edge.target_version_id === report.schemaVersionId)) throw new Error('real dependency edge missing');
    report.toolEvaluationId = evaluation.id;
    report.dependencyNodeCount = graph.nodes.length;
    report.dependencyEdgeCount = graph.edges.length;
  });

  await step('创建 RoleDefinition 与固定资产 RolePackage', async () => {
    await api('/roles', 'POST', { id: roleId, name: '资产生产全链验收岗位', description: '只执行无工具的协议验收任务', owner: 'asset-production-acceptance' });
    const rolePackage = await api(`/roles/${roleId}/packages`, 'POST', {
      versionLabel: '1.0.0',
      assets: { skills: [], tools: [{ assetId: toolId, versionId: report.toolVersionId }], knowledge: [], contexts: [] },
    });
    report.rolePackageId = rolePackage.id;
    report.rolePackageDigest = rolePackage.content_digest;
  });
  await step('中心构建固定 Runtime 与 Compiler', async () => {
    const artifact = await api('/build-artifacts', 'POST', { rolePackageId: report.rolePackageId, runtimeVersion: '0.2.1-rc.3', compilerVersion: 'dsh-compiler-0.2.0' });
    report.artifactId = artifact.id;
    report.artifactDigest = artifact.content_digest;
  });
  await step('创建待审批 PackageRelease', async () => {
    const release = await api('/package-releases', 'POST', { artifactId: report.artifactId });
    report.releaseId = release.id;
  });
  await step('未评估最终产物审批被门禁拒绝', () => expectError(`/package-releases/${report.releaseId}/approve`, 'POST', {}, 409, 'ARTIFACT_EVALUATION_REQUIRED'));
  await step('最终 BuildArtifact 技术评估与 Gate', async () => {
    const evaluation = await api('/evaluation-runs', 'POST', { artifactId: report.artifactId, datasetVersion: 'asset-production-artifact-v1' });
    if (evaluation.status !== 'passed' || evaluation.gateDecision !== 'passed') throw new Error(`Artifact gate failed: ${JSON.stringify(evaluation)}`);
    report.artifactEvaluationId = evaluation.id;
  });
  await step('审批并签名同一 Artifact digest', async () => {
    const release = await api(`/package-releases/${report.releaseId}/approve`, 'POST', { approvedBy: 'asset-production-acceptance' });
    if (release.status !== 'APPROVED' || !release.signature || release.content_digest !== report.artifactDigest || release.evaluation_run_id !== report.artifactEvaluationId) throw new Error(`signed release mismatch: ${JSON.stringify(release)}`);
    report.releaseStatus = release.status;
    report.signature = release.signature;
  });

  const enrollment = await step('签发真实 DSH 验收节点 enrollment token', () => api('/enrollment-tokens', 'POST', { nodeId, tenantId: 'default', ttlSeconds: 900 }));
  child = spawn(process.execPath, ['node-agent.mjs'], {
    cwd: resolve('../node-agent'),
    env: {
      ...process.env,
      NODE_ID: nodeId,
      INSTANCE_ID: instanceId,
      ENROLLMENT_TOKEN: enrollment.token,
      CONTROL_PLANE: base,
      DSH_CLI: process.env.DSH_CLI ?? resolve(process.env.USERPROFILE ?? '', 'AppData/Local/Programs/DeepSeek Harness/resources/runtime/cli/bin/dsh.cmd'),
      DSH_RUNTIME_VERSION: '0.2.1-rc.3',
      ARTIFACT_ROOT: resolve('../.runtime/formal-node-artifacts'),
      HEARTBEAT_MS: '2000',
      RECONCILE_MS: '2000',
      POLL_MS: '1000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const capture = (data) => {
    const text = data.toString();
    nodeLog = (nodeLog + text).slice(-40000);
    process.stdout.write(text);
  };
  child.stdout.on('data', capture);
  child.stderr.on('data', capture);

  await step('真实 DSH 节点与 RuntimeInstance 注册', async () => {
    for (let i = 0; i < 60; i++) {
      const instances = await api('/runtime-instances');
      if (instances.items.some((item) => item.id === instanceId)) return;
      await sleep(500);
    }
    throw new Error(`node did not register: ${nodeLog.slice(-3000)}`);
  });
  await step('Assignment 固定发布与接单意图', async () => {
    const grant = await seedAssignmentGrantFixture({ databaseUrl: DATABASE_URL, tenantId: 'default', releaseId: report.releaseId });
    report.grantId = grant.grantId;
    const assignment = await api('/runtime-assignments', 'POST', { runtimeInstanceId: instanceId, roleId, desiredReleaseId: report.releaseId, grantId: grant.grantId, acceptNewTasks: true });
    report.assignmentId = assignment.id;
    await api('/release-targets', 'POST', { packageReleaseId: report.releaseId, runtimeInstanceId: instanceId, batchNo: 1 });
  });
  await step('节点验签、下载、校验并激活同一 Artifact', async () => {
    for (let i = 0; i < 90; i++) {
      const assignments = await api(`/runtime-assignments?runtimeInstanceId=${encodeURIComponent(instanceId)}`);
      const current = assignments.items.find((item) => item.id === report.assignmentId);
      if (current?.state === 'ready' && current.observed_accept_new_tasks && !current.drift
        && current.observed_artifact_id === report.artifactId && current.observed_digest === report.artifactDigest) {
        report.assignmentState = current.state;
        report.observedArtifactId = current.observed_artifact_id;
        report.observedDigest = current.observed_digest;
        return;
      }
      await sleep(1000);
    }
    throw new Error(`Assignment did not converge: ${nodeLog.slice(-5000)}`);
  });
  await step('创建并派发 Assignment 派生的真实 TaskRun', async () => {
    const task = await api('/task-runs', 'POST', {
      assignmentId: report.assignmentId,
      input: { prompt: `这是正式资产生产全链验收。不要调用任何工具，不要访问任何外部或工厂数据，只回复：${marker}` },
    });
    if (task.package_release_id !== report.releaseId || task.artifact_id !== report.artifactId || task.role_package_id !== report.rolePackageId || !task.context_snapshot_id) throw new Error(`TaskRun facts mismatch: ${JSON.stringify(task)}`);
    report.taskRunId = task.id;
    report.contextSnapshotId = task.context_snapshot_id;
    await api(`/task-runs/${task.id}/dispatch`, 'POST', {});
  });
  await step('DSH 执行完成并回传模型与 SDK 证据', async () => {
    for (let i = 0; i < 120; i++) {
      const tasks = await api(`/task-runs?assignmentId=${encodeURIComponent(report.assignmentId)}`);
      const current = tasks.items.find((item) => item.id === report.taskRunId);
      if (['COMPLETED', 'FAILED'].includes(current?.status)) {
        if (current.status !== 'COMPLETED') throw new Error(`TaskRun failed: ${JSON.stringify(current.result)}`);
        if (!JSON.stringify(current.result).includes(marker)) throw new Error('expected model output marker not observed');
        report.taskStatus = current.status;
        report.messageId = current.result?.messageId ?? null;
        report.sdkEventCount = current.result?.events?.length ?? 0;
        report.expectedOutputObserved = true;
        return;
      }
      await sleep(2000);
    }
    throw new Error(`TaskRun did not finish: ${nodeLog.slice(-5000)}`);
  });
  await step('NormalizedRunEvent 与下游影响可追溯', async () => {
    const events = await api(`/events?taskRunId=${encodeURIComponent(report.taskRunId)}`);
    if (!events.items.some((event) => event.event_type === 'task.completed')) throw new Error('task.completed evidence missing');
    report.evidenceEventCount = events.items.length;
    const impact = await api(`/assets/${schemaId}/impact?versionId=${encodeURIComponent(report.schemaVersionId)}`);
    if (!impact.assets.some((item) => item.version_id === report.toolVersionId)
      || !impact.packages.some((item) => item.id === report.rolePackageId)
      || !impact.artifacts.some((item) => item.id === report.artifactId)
      || !impact.releases.some((item) => item.id === report.releaseId)
      || !impact.assignments.some((item) => item.id === report.assignmentId)) throw new Error(`impact lineage incomplete: ${JSON.stringify(impact)}`);
    report.impactLineageVerified = true;
  });

  report.ok = true;
  report.completedAt = new Date().toISOString();
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
  report.nodeLogTail = nodeLog.slice(-10000);
  report.completedAt = new Date().toISOString();
  await saveReport();
  console.error(`FORMAL ACCEPTANCE FAILED: ${report.error}`);
  console.error(`Report: ${reportPath}`);
  process.exitCode = 1;
} finally {
  if (child && !child.killed) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else child.kill('SIGTERM');
  }
  if (report.assignmentId) {
    try {
      const instances = await api('/runtime-instances');
      const current = instances.items.find((item) => item.id === instanceId);
      await api(`/runtime-instances/${instanceId}/heartbeat`, 'POST', { observedArtifactId: current?.observed_artifact_id ?? null, observedDigest: current?.observed_digest ?? null, status: 'offline', acceptNewTasks: false });
      await api(`/runtime-assignments/${report.assignmentId}/heartbeat`, 'POST', { observedArtifactId: current?.observed_artifact_id ?? null, observedDigest: current?.observed_digest ?? null, status: 'offline', acceptNewTasks: false });
      report.temporaryNodeOffline = true;
    } catch (error) {
      report.temporaryNodeOffline = false;
      report.offlineError = error instanceof Error ? error.message : String(error);
    }
  }
  await saveReport();
}

console.log(JSON.stringify(report, null, 2));
console.log(`Report: ${reportPath}`);
