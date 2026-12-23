// ACX-RUN-TD-02 回归夹具：为隔离 smoke / UI fixture 直接写入一个 ASSEMBLED 的 Task Definition Version。
// 与 session-lease-fixture.mjs 同口径：只满足 TaskRun 创建门禁，不走生产装配（也不做 P0-02 权威回读）。
// 仅用于隔离回归库（DATABASE_URL 指向一次性/测试库）；不是生产铸版路径，不用于生产验收。
// 注意：本夹具的 policy_snapshot 只保留 role-package 策略字段；生产装配路径（src/task-definition.ts）
// 还会只读冻结 B PDP 的 bPolicySnapshot 与 actionRegistry（见 docs/contracts/task-definition.md）。
import { createHash, randomUUID } from 'node:crypto';
import { Client } from 'pg';

function canonicalJson(value) {
  const normalize = (input) => {
    if (Array.isArray(input)) return input.map((item) => (item === undefined ? null : normalize(item)));
    if (input && typeof input === 'object') {
      return Object.fromEntries(
        Object.keys(input).sort().flatMap((key) => (input[key] === undefined ? [] : [[key, normalize(input[key])]])),
      );
    }
    return input;
  };
  return JSON.stringify(normalize(value)) ?? 'null';
}

function digestContent(payload) {
  return 'sha256:' + createHash('sha256').update(canonicalJson(payload)).digest('hex');
}

const ASSIGNMENT_QUERY = `
  SELECT a.*,
         ri.runtime_type AS instance_runtime_type,
         ri.runtime_version AS instance_runtime_version,
         ri.status AS instance_status,
         ri.accept_new_tasks AS instance_accept_new_tasks,
         n.id AS node_id,
         n.tenant_id AS node_tenant_id,
         pr.status AS release_status,
         pr.artifact_id,
         pr.content_digest,
         ba.role_package_id,
         ba.runtime_type AS artifact_runtime_type,
         ba.runtime_version AS artifact_runtime_version,
         ba.content_digest AS artifact_content_digest,
         rp.role_id AS role_package_role_id,
         rp.version_label AS role_package_version_label,
         rp.assets,
         rp.policies,
         rp.evaluation,
         rp.content_digest AS role_package_content_digest,
         rp.dependency_manifest
    FROM runtime_assignments a
    JOIN runtime_instance ri ON ri.id = a.runtime_instance_id
    JOIN node n ON n.id = ri.node_id
    LEFT JOIN package_release pr ON pr.id = a.desired_release_id
    LEFT JOIN build_artifact ba ON ba.id = pr.artifact_id
    LEFT JOIN role_package rp ON rp.id = ba.role_package_id
   WHERE a.id = $1`;

/**
 * 为给定 Assignment 预置 ASSEMBLED Task Definition Version，并返回版本 id（`<tdId>@v1`）。
 * 快照/摘要与 `governance/src/task-definition.ts` 的 TaskRun 创建/调度校验保持同一算法。
 */
export async function seedAssembledTaskDefinitionVersion(options = {}) {
  const assignmentId = options.assignmentId;
  const connectionString = options.databaseUrl ?? process.env.DATABASE_URL;
  if (!assignmentId) throw new Error('seedAssembledTaskDefinitionVersion requires assignmentId');
  if (!connectionString) throw new Error('DATABASE_URL is required to seed the isolated Task Definition fixture');
  const taskSpec = options.taskSpec ?? { fixture: true };
  const client = new Client({ connectionString });
  await client.connect();
  try {
    const assignment = (await client.query(ASSIGNMENT_QUERY, [assignmentId])).rows[0];
    if (!assignment) throw new Error(`task-definition fixture: assignment ${assignmentId} not found`);
    if (!(assignment.node_tenant_id ?? assignment.tenant_id)) throw new Error(`task-definition fixture: assignment ${assignmentId} has no tenant`);
    if (!assignment.desired_release_id || !assignment.artifact_id || !assignment.role_package_id) {
      throw new Error(`task-definition fixture: assignment ${assignmentId} has no release/artifact/role package`);
    }
    let rolePackageDigest = assignment.role_package_content_digest;
    if (!rolePackageDigest) {
      rolePackageDigest = digestContent({
        assets: assignment.assets ?? {},
        policies: assignment.policies ?? {},
        evaluation: assignment.evaluation ?? {},
      });
      await client.query('UPDATE role_package SET content_digest=$2 WHERE id=$1', [assignment.role_package_id, rolePackageDigest]);
    }
    const releaseContentDigest = assignment.content_digest;
    const artifactDigest = assignment.artifact_content_digest;
    if (!releaseContentDigest || !artifactDigest) {
      throw new Error(`task-definition fixture: assignment ${assignmentId} release/artifact digest is missing`);
    }
    const tenantId = assignment.node_tenant_id ?? assignment.tenant_id;
    const taskDefinitionId = options.taskDefinitionId ?? `td.fixture.${randomUUID().slice(0, 8)}`;
    const versionLabel = options.versionLabel ?? 'v1';
    const versionId = `${taskDefinitionId}@${versionLabel}`;
    const policies = assignment.policies ?? {};
    const resourceBinding = {
      schemaVersion: 'eaagp.task-definition.resource/v1',
      assignmentId: assignment.id,
      runtimeInstanceId: assignment.runtime_instance_id,
      nodeId: assignment.node_id,
      roleId: assignment.role_id,
      runtimeType: assignment.artifact_runtime_type ?? assignment.instance_runtime_type ?? null,
      runtimeVersion: assignment.artifact_runtime_version ?? assignment.instance_runtime_version ?? null,
      quota: assignment.quota ?? {},
    };
    const policySnapshot = {
      schemaVersion: 'eaagp.task-definition.policy/v1',
      rolePackageId: assignment.role_package_id,
      roleId: assignment.role_id,
      policies,
      policyDigest: digestContent(policies),
    };
    const grantSnapshot = assignment.grant_id ? {
      grantId: assignment.grant_id,
      grantRevisionAtCreate: Number(assignment.grant_revision_at_create),
      grantEpochAtCreate: Number(assignment.grant_epoch_at_create),
      revision: Number(assignment.grant_revision_at_create),
      revocationEpoch: Number(assignment.grant_epoch_at_create),
      releaseId: assignment.release_id,
      releaseContentDigest: assignment.release_content_digest,
      tenantId: assignment.tenant_id,
      subjectType: assignment.subject_type,
      subjectId: assignment.subject_id,
      subjectDigest: assignment.subject_digest,
      scopeDigest: assignment.scope_digest,
      observedGrantStatus: assignment.observed_grant_status ?? null,
      observedGrantEpoch: assignment.observed_grant_epoch === undefined || assignment.observed_grant_epoch === null
        ? null
        : Number(assignment.observed_grant_epoch),
    } : null;
    if (!grantSnapshot) {
      throw new Error(`task-definition fixture: assignment ${assignmentId} has no Grant snapshot (P0-06 requires a complete snapshot)`);
    }
    const authorizationSnapshot = {
      schemaVersion: 'eaagp.task-definition.authorization/v1',
      assignmentId: assignment.id,
      roleId: assignment.role_id,
      tenantId,
      runtimeInstanceId: assignment.runtime_instance_id,
      rolePackageReleaseId: assignment.desired_release_id,
      releaseContentDigest,
      grantSnapshot,
    };
    const releaseReference = {
      schemaVersion: 'eaagp.task-definition.release-reference/v1',
      fixture: true,
      entries: [],
      ontologyClosure: [],
      rolePackageReleaseId: assignment.desired_release_id,
      releaseContentDigest,
      artifactDigest,
      rolePackageId: assignment.role_package_id,
      rolePackageDigest,
    };
    const policySnapshotDigest = digestContent(policySnapshot);
    const authorizationSnapshotDigest = digestContent(authorizationSnapshot);
    const assemblyDigest = digestContent({
      schemaVersion: 'eaagp.task-definition-version/v1',
      taskDefinitionId,
      versionLabel,
      tenantId,
      assignmentId: assignment.id,
      runtimeInstanceId: assignment.runtime_instance_id,
      roleId: assignment.role_id,
      rolePackageReleaseId: assignment.desired_release_id,
      rolePackageReleaseDigest: releaseContentDigest,
      rolePackageId: assignment.role_package_id,
      rolePackageDigest,
      artifactId: assignment.artifact_id,
      artifactDigest,
      resourceBinding,
      policySnapshot,
      policySnapshotDigest,
      authorizationSnapshot,
      authorizationSnapshotDigest,
      releaseReference,
      taskSpec,
    });
    await client.query(
      `INSERT INTO task_definition (id, tenant_id, name, role_id, created_by)
       VALUES ($1,$2,$3,$4,'fixture')
       ON CONFLICT (id) DO NOTHING`,
      [taskDefinitionId, tenantId, options.name ?? 'isolated Task Definition fixture', assignment.role_id],
    );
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
        assignment.id,
        assignment.runtime_instance_id,
        assignment.role_id,
        assignment.desired_release_id,
        releaseContentDigest,
        assignment.role_package_id,
        rolePackageDigest,
        assignment.artifact_id,
        artifactDigest,
        JSON.stringify(resourceBinding),
        JSON.stringify(policySnapshot),
        policySnapshotDigest,
        JSON.stringify(authorizationSnapshot),
        authorizationSnapshotDigest,
        JSON.stringify(releaseReference),
        JSON.stringify(taskSpec ?? {}),
        assemblyDigest,
      ],
    );
    return versionId;
  } finally {
    await client.end();
  }
}
