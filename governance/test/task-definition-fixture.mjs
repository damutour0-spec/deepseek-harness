// ACX-RUN-TD-02 测试夹具：为既有 C2/C3 TaskRun 测试提供一个已装配的 Task Definition Version。
// 仅用于既有测试（隔离库）：不经过 P0-02 权威对账（那些场景由 TD-02 专项测试覆盖），
// 但使用与生产同一套快照/摘要计算，保证 TaskRun 创建门禁的摘要与一致性校验真实生效。
import { digestContent } from '../src/compiler.ts';
import { buildTaskDefinitionVersionFacts, loadAssignmentForAssembly } from '../src/task-definition.ts';

export const LEGACY_TASK_DEFINITION_ID = 'td.fixture.lease';
export const LEGACY_TASK_DEFINITION_VERSION_ID = `${LEGACY_TASK_DEFINITION_ID}@v1`;

export async function seedAssembledTaskDefinitionFixture(client, options = {}) {
  const taskDefinitionId = options.taskDefinitionId ?? LEGACY_TASK_DEFINITION_ID;
  const versionLabel = options.versionLabel ?? 'v1';
  const assignmentId = options.assignmentId ?? 'asg.a';
  const taskSpec = options.taskSpec ?? { fixture: true };

  const assignment = await loadAssignmentForAssembly(client, assignmentId);
  if (!assignment) throw new Error(`task-definition fixture: assignment ${assignmentId} not found`);
  const tenantId = options.tenantId ?? (assignment.node_tenant_id ?? assignment.tenant_id);
  if (!assignment.role_package_content_digest) {
    const digest = digestContent({
      assets: assignment.assets ?? {},
      policies: assignment.policies ?? {},
      evaluation: assignment.evaluation ?? {},
    });
    await client.query('UPDATE role_package SET content_digest=$2 WHERE id=$1', [assignment.role_package_id, digest]);
    assignment.role_package_content_digest = digest;
  }

  const releaseReference = {
    schemaVersion: 'eaagp.task-definition.release-reference/v1',
    fixture: true,
    entries: [],
    ontologyClosure: [],
    rolePackageReleaseId: assignment.desired_release_id,
    releaseContentDigest: assignment.content_digest,
    artifactDigest: assignment.artifact_content_digest,
    rolePackageId: assignment.role_package_id,
    rolePackageDigest: assignment.role_package_content_digest,
  };
  const facts = await buildTaskDefinitionVersionFacts({
    db: client,
    taskDefinitionId,
    versionLabel,
    tenantId,
    taskSpec,
    assignment,
    releaseReference,
  });

  await client.query(
    `INSERT INTO task_definition (id, tenant_id, name, role_id, created_by)
     VALUES ($1,$2,$3,$4,'fixture')
     ON CONFLICT (id) DO NOTHING`,
    [taskDefinitionId, tenantId, options.name ?? 'legacy Task Definition fixture', assignment.role_id],
  );
  const versionId = `${taskDefinitionId}@${versionLabel}`;
  await client.query(
    `INSERT INTO task_definition_version
       (id, task_definition_id, version_label, tenant_id, status, assignment_id, runtime_instance_id, role_id,
        role_package_release_id, role_package_release_digest, role_package_id, role_package_digest,
        artifact_id, artifact_digest, resource_binding, policy_snapshot, policy_snapshot_digest,
        authorization_snapshot, authorization_snapshot_digest, release_reference, task_spec,
        assembly_digest, created_by, assembled_at)
     VALUES ($1,$2,$3,$4,'ASSEMBLED',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::jsonb,$16,
             $17::jsonb,$18,$19::jsonb,$20::jsonb,$21,'fixture',now())
     ON CONFLICT (id) DO NOTHING`,
    [
      versionId,
      taskDefinitionId,
      versionLabel,
      tenantId,
      assignmentId,
      assignment.runtime_instance_id,
      assignment.role_id,
      facts.rolePackageReleaseId,
      facts.rolePackageReleaseDigest,
      facts.rolePackageId,
      facts.rolePackageDigest,
      facts.artifactId,
      facts.artifactDigest,
      JSON.stringify(facts.resourceBinding),
      JSON.stringify(facts.policySnapshot),
      facts.policySnapshotDigest,
      JSON.stringify(facts.authorizationSnapshot),
      facts.authorizationSnapshotDigest,
      JSON.stringify(facts.releaseReference),
      JSON.stringify(taskSpec ?? {}),
      facts.assemblyDigest,
    ],
  );
  return versionId;
}
