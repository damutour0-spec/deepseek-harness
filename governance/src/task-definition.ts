/**
 * ACX-RUN-TD-02：RUN 域 Task Definition 聚合（Task Definition Version 装配）。
 *
 * 归属 RUN，不是 A 的资产类型，不改 A 的资产表，也不写 Release/Grant/Decision/Policy 的第二份权威：
 * - A 只提供 Release ID + Digest 引用，装配时经 GAPC-P0-01 `readAuthoritativeAssetRelease`
 *   （通过 GAPC-P0-02 `rereadPinnedRolePackageAuthority`）回读核对；
 * - C 提供 RolePackage 的 Release/Digest 与 P0-02 `dependency_manifest`（Ontology 闭包）；
 * - RUN 的 Assignment 提供资源绑定与授权引用（P0-06 快照列存在时一并冻结，按现有形状）；
 * - 策略快照只读快照：复制 `role_package.policies` 现有形状，并记录 B PDP
 *   `loadPolicySnapshot` 的 Policy ID/版本/digest 与 Action Registry 快照（只读引用，
 *   不改/不重造 pdp.ts、Policy 或 Decision）。**策略/授权快照不是 Decision；每次受保护调用仍需
 *   B PDP/PEP 产生新的 Decision**。
 *
 * 顺序：Release → RolePackage → Assignment → Task Definition 装配 → TaskRun。
 * 状态枚举（本卡定稿）：PENDING / ASSEMBLED / FAILED；只有 ASSEMBLED 可创建/调度 TaskRun。
 * 未装配/缺必需字段 → create/dispatch 均失败关闭，错误码 TASK_DEFINITION_NOT_ASSEMBLED。
 * 不回填旧 task_run 行；旧行只读兼容，但 dispatch/start 失败关闭。
 */
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { digestContent } from './compiler.js';
import { rolePackageManifestIsAuthorityPinned, rereadPinnedRolePackageAuthority } from './role-package-authority.js';
import { BUILTIN_POLICY_ROWS, loadPolicySnapshot } from './pdp.js';
import { ACTION_REGISTRY_DATA } from './action-registry.data.js';
import {
  ACTION_ALIAS_VERSION,
  ACTION_REGISTRY_ID,
  ACTION_REGISTRY_SCHEMA_VERSION,
  ACTION_REGISTRY_STATUS,
} from './action-registry.js';
import { ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED } from './assignment-grant.js';

type Db = { query(text: string, values?: unknown[]): Promise<{ rows: any[] }> };

export const TASK_DEFINITION_NOT_ASSEMBLED = 'TASK_DEFINITION_NOT_ASSEMBLED';
export const TASK_DEFINITION_ASSIGNMENT_MISMATCH = 'TASK_DEFINITION_ASSIGNMENT_MISMATCH';
export const TASK_DEFINITION_MISMATCH = 'TASK_DEFINITION_MISMATCH';
export const TASK_DEFINITION_STATUSES = ['PENDING', 'ASSEMBLED', 'FAILED'] as const;

export const TASK_DEFINITION_SCHEMA_VERSION = 'eaagp.task-definition-version/v1';
export const TASK_DEFINITION_POLICY_SCHEMA = 'eaagp.task-definition.policy/v1';
export const TASK_DEFINITION_AUTHORIZATION_SCHEMA = 'eaagp.task-definition.authorization/v1';
export const TASK_DEFINITION_RESOURCE_SCHEMA = 'eaagp.task-definition.resource/v1';
export const TASK_DEFINITION_RELEASE_REFERENCE_SCHEMA = 'eaagp.task-definition.release-reference/v1';

/** 与 fleet-v1 可部署 Release 白名单一致（装配只读引用，不改 Release 生命周期）。 */
const DEPLOYABLE_RELEASE_STATUSES = ['APPROVED', 'CANARY', 'ONLINE_EVALUATING', 'ROLLOUT', 'ACTIVE'];

const TASK_DEFINITION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{1,159}$/;

function reject(status: number, code: string, message: string, details?: Record<string, unknown>): never {
  throw { status, code, message, ...(details ? { details } : {}) };
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function textOf(value: unknown): string | null {
  return nonEmpty(value) ? value.trim() : null;
}

function bodyObject(raw: unknown): Record<string, any> {
  if (!isPlainObject(raw)) reject(400, 'TASK_DEFINITION_BODY_INVALID', 'request body must be an object');
  return raw as Record<string, any>;
}

function rejectUnknownFields(body: Record<string, any>, allowed: readonly string[]): void {
  const unknown = Object.keys(body).filter((key) => !allowed.includes(key));
  if (unknown.length) {
    reject(400, 'TASK_DEFINITION_FIELD_NOT_ALLOWED', `field(s) not allowed (server derives authority fields): ${unknown.join(', ')}`);
  }
}

/** 装配时回读 Assignment/Release/Artifact/RolePackage；与 fleet-v1.loadAssignment 的列别名保持一致。 */
export const ASSIGNMENT_ASSEMBLY_SELECT = `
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

export async function loadAssignmentForAssembly(db: Db, assignmentId: string): Promise<any | null> {
  return (await db.query(ASSIGNMENT_ASSEMBLY_SELECT, [assignmentId])).rows[0] ?? null;
}

function rolePackageDigestOf(row: any): string {
  return digestContent({
    assets: row.assets ?? {},
    policies: row.policies ?? {},
    evaluation: row.evaluation ?? {},
  });
}

/**
 * 授权快照里的 Grant 引用（P0-06 起）：Assignment 必须有完整 Grant 创建时快照。
 * - 旧无 `grant_id` 行拒绝：`ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED`（不猜回填、不静默 null）；
 * - 有 `grant_id` 但缺字段：`TASK_DEFINITION_AUTHORIZATION_SNAPSHOT_INCOMPLETE`；
 * - 租户/Release/digest 与 Assignment 不一致：`TASK_DEFINITION_AUTHORIZATION_SNAPSHOT_MISMATCH`。
 * 字段名对齐 P0-05 契约 §5（`P06_GRANT_SNAPSHOT_FIELD_MAP`）：同时保留既有 camel 名称与
 * `revision`/`revocationEpoch` 映射别名；不虚构 Grant 权威快照（allowedCapabilities 等仍以 Grant 行为准）。
 */
function grantSnapshotOf(assignment: any, tenantId: string, releaseId: string, releaseContentDigest: string): Record<string, unknown> {
  const grantId = textOf(assignment.grant_id);
  if (!grantId) {
    reject(409, ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED, 'assignment has no Grant snapshot (legacy row without grant_id is not authorized)', {
      assignmentId: assignment.id ?? null,
    });
  }
  const missing: string[] = [];
  const revision = assignment.grant_revision_at_create;
  const epoch = assignment.grant_epoch_at_create;
  const releaseSnapshotId = textOf(assignment.release_id);
  const releaseSnapshotDigest = textOf(assignment.release_content_digest);
  const tenantSnapshotId = textOf(assignment.tenant_id);
  const subjectType = textOf(assignment.subject_type);
  const subjectId = textOf(assignment.subject_id);
  const subjectDigest = textOf(assignment.subject_digest);
  const scopeDigest = textOf(assignment.scope_digest);
  if (revision === undefined || revision === null || !Number.isInteger(Number(revision))) missing.push('grant_revision_at_create');
  if (epoch === undefined || epoch === null || !Number.isInteger(Number(epoch))) missing.push('grant_epoch_at_create');
  if (!releaseSnapshotId) missing.push('release_id');
  if (!releaseSnapshotDigest) missing.push('release_content_digest');
  if (!tenantSnapshotId) missing.push('tenant_id');
  if (!subjectType) missing.push('subject_type');
  if (!subjectId) missing.push('subject_id');
  if (!subjectDigest) missing.push('subject_digest');
  if (!scopeDigest) missing.push('scope_digest');
  if (missing.length) {
    reject(409, 'TASK_DEFINITION_AUTHORIZATION_SNAPSHOT_INCOMPLETE', 'assignment grant snapshot is incomplete for Task Definition assembly', { missing });
  }
  const mismatches: string[] = [];
  if (tenantSnapshotId !== tenantId) mismatches.push('tenant_id');
  if (releaseSnapshotId !== releaseId) mismatches.push('release_id');
  if (releaseSnapshotDigest !== releaseContentDigest) mismatches.push('release_content_digest');
  if (subjectType !== 'ORG_POSITION') mismatches.push('subject_type');
  if (mismatches.length) {
    reject(409, 'TASK_DEFINITION_AUTHORIZATION_SNAPSHOT_MISMATCH', 'assignment grant snapshot does not match the Assignment Release/tenant', { mismatches });
  }
  const observedEpoch = assignment.observed_grant_epoch === undefined || assignment.observed_grant_epoch === null
    ? null
    : Number(assignment.observed_grant_epoch);
  return {
    grantId,
    grantRevisionAtCreate: Number(revision),
    grantEpochAtCreate: Number(epoch),
    revision: Number(revision),
    revocationEpoch: Number(epoch),
    releaseId: releaseSnapshotId,
    releaseContentDigest: releaseSnapshotDigest,
    tenantId: tenantSnapshotId,
    subjectType,
    subjectId,
    subjectDigest,
    scopeDigest,
    observedGrantStatus: textOf(assignment.observed_grant_status),
    observedGrantEpoch: observedEpoch !== null && Number.isInteger(observedEpoch) ? observedEpoch : null,
  };
}

/**
 * 只读策略快照（不是 Decision）：
 * - `policies`/`policyDigest`：复制 role_package.policies 现有形状（C 侧组包策略）；
 * - `bPolicySnapshot`：B PDP `loadPolicySnapshot` 的 Policy ID/版本/digest 只读引用；
 * - `actionRegistry`：B Action Registry 的只读快照（canonical 动作名、registry id/schema/status/aliasVersion/digest）；
 * - `snapshotRole`：显式声明这是只读策略快照，不是 PDP Decision；每次受保护调用仍需新的 Decision。
 * 不写 Policy/Decision 表，不改 `pdp.ts`，不重造 B 的任何权威。
 */
export async function buildPolicySnapshot(db: Db, assignment: any): Promise<Record<string, unknown>> {
  const policies = assignment.policies ?? {};
  if (!isPlainObject(policies)) {
    reject(409, 'TASK_DEFINITION_POLICY_SNAPSHOT_INVALID', 'role package policies must be an object to freeze a policy snapshot');
  }
  const pdpPolicy = await loadPolicySnapshot(db);
  const builtinPolicyIds = BUILTIN_POLICY_ROWS.map((row) => `builtin:${row.subject}:${row.action}:${row.resource}`);
  const databasePolicyIds = pdpPolicy.rows.map((row: any) => `policy:${String(row.id)}`);
  const actionRegistryActions = ACTION_REGISTRY_DATA.actions.map((entry) => entry.action).sort();
  return {
    schemaVersion: TASK_DEFINITION_POLICY_SCHEMA,
    rolePackageId: assignment.role_package_id,
    roleId: assignment.role_id,
    policies,
    policyDigest: digestContent(policies),
    bPolicySnapshot: {
      source: 'pdp.loadPolicySnapshot',
      policyVersion: pdpPolicy.version,
      policyDigest: pdpPolicy.digest,
      policyIds: [...builtinPolicyIds, ...databasePolicyIds],
      builtinPolicyCount: BUILTIN_POLICY_ROWS.length,
      databasePolicyCount: pdpPolicy.rows.length,
    },
    actionRegistry: {
      source: 'action-registry',
      registryId: ACTION_REGISTRY_ID,
      schemaVersion: ACTION_REGISTRY_SCHEMA_VERSION,
      status: ACTION_REGISTRY_STATUS,
      aliasVersion: ACTION_ALIAS_VERSION,
      digest: digestContent(ACTION_REGISTRY_DATA),
      actions: actionRegistryActions,
    },
    snapshotRole: 'READ_ONLY_POLICY_SNAPSHOT_NOT_A_DECISION',
  };
}

export function buildAuthorizationSnapshot(assignment: any): Record<string, unknown> {
  // server/node tenant 与 Assignment 保存的 Grant 快照 tenant_id 是两个来源；二者在 grantSnapshotOf 中核验一致。
  const tenantId = textOf(assignment.node_tenant_id) ?? textOf(assignment.tenant_id);
  const releaseId = textOf(assignment.desired_release_id);
  const releaseContentDigest = textOf(assignment.content_digest);
  if (!tenantId || !releaseId || !releaseContentDigest) {
    reject(409, 'TASK_DEFINITION_AUTHORIZATION_SNAPSHOT_INCOMPLETE', 'assignment tenant/release/digest is required for the authorization snapshot');
  }
  return {
    schemaVersion: TASK_DEFINITION_AUTHORIZATION_SCHEMA,
    assignmentId: assignment.id,
    roleId: assignment.role_id,
    tenantId,
    runtimeInstanceId: assignment.runtime_instance_id,
    rolePackageReleaseId: releaseId,
    releaseContentDigest,
    grantSnapshot: grantSnapshotOf(assignment, tenantId, releaseId, releaseContentDigest),
  };
}

function buildResourceBinding(assignment: any): Record<string, unknown> {
  return {
    schemaVersion: TASK_DEFINITION_RESOURCE_SCHEMA,
    assignmentId: assignment.id,
    runtimeInstanceId: assignment.runtime_instance_id,
    nodeId: assignment.node_id,
    roleId: assignment.role_id,
    runtimeType: assignment.artifact_runtime_type ?? assignment.instance_runtime_type ?? null,
    runtimeVersion: assignment.artifact_runtime_version ?? assignment.instance_runtime_version ?? null,
    quota: assignment.quota ?? {},
  };
}

export interface TaskDefinitionVersionFacts {
  rolePackageReleaseId: string;
  rolePackageReleaseDigest: string;
  rolePackageId: string;
  rolePackageDigest: string;
  artifactId: string;
  artifactDigest: string;
  resourceBinding: Record<string, unknown>;
  policySnapshot: Record<string, unknown>;
  policySnapshotDigest: string;
  authorizationSnapshot: Record<string, unknown>;
  authorizationSnapshotDigest: string;
  releaseReference: Record<string, unknown>;
  assemblyDigest: string;
}

/**
 * 由已核验的 Assignment/Release/Artifact/RolePackage 与 P0-01 回读结果派生装配事实。
 * 不接收调用方自报 digest；所有摘要由服务端 canonical JSON 计算。
 */
export async function buildTaskDefinitionVersionFacts(input: {
  db: Db;
  taskDefinitionId: string;
  versionLabel: string;
  tenantId: string;
  taskSpec: unknown;
  assignment: any;
  releaseReference: Record<string, unknown>;
}): Promise<TaskDefinitionVersionFacts> {
  const { assignment } = input;
  const rolePackageReleaseId = textOf(assignment.desired_release_id);
  const rolePackageReleaseDigest = textOf(assignment.content_digest);
  const rolePackageId = textOf(assignment.role_package_id);
  const rolePackageDigest = textOf(assignment.role_package_content_digest);
  const artifactId = textOf(assignment.artifact_id);
  const artifactDigest = textOf(assignment.artifact_content_digest);
  const missing: string[] = [];
  if (!rolePackageReleaseId) missing.push('role_package_release_id');
  if (!rolePackageReleaseDigest) missing.push('role_package_release_digest');
  if (!rolePackageId) missing.push('role_package_id');
  if (!rolePackageDigest) missing.push('role_package_digest');
  if (!artifactId) missing.push('artifact_id');
  if (!artifactDigest) missing.push('artifact_digest');
  if ((assignment.node_tenant_id ?? assignment.tenant_id) !== input.tenantId) missing.push('tenant_id');
  if (missing.length) {
    reject(409, 'TASK_DEFINITION_RELEASE_DIGEST_MISSING', 'release/artifact/role package reference or digest is missing', { missing });
  }
  const resourceBinding = buildResourceBinding(assignment);
  const policySnapshot = await buildPolicySnapshot(input.db, assignment);
  const authorizationSnapshot = buildAuthorizationSnapshot(assignment);
  const policySnapshotDigest = digestContent(policySnapshot);
  const authorizationSnapshotDigest = digestContent(authorizationSnapshot);
  const taskSpec = isPlainObject(input.taskSpec) ? input.taskSpec : {};
  const assemblyPayload = {
    schemaVersion: TASK_DEFINITION_SCHEMA_VERSION,
    taskDefinitionId: input.taskDefinitionId,
    versionLabel: input.versionLabel,
    tenantId: input.tenantId,
    assignmentId: assignment.id,
    runtimeInstanceId: assignment.runtime_instance_id,
    roleId: assignment.role_id,
    rolePackageReleaseId: rolePackageReleaseId!,
    rolePackageReleaseDigest: rolePackageReleaseDigest!,
    rolePackageId: rolePackageId!,
    rolePackageDigest: rolePackageDigest!,
    artifactId: artifactId!,
    artifactDigest: artifactDigest!,
    resourceBinding,
    policySnapshot,
    policySnapshotDigest,
    authorizationSnapshot,
    authorizationSnapshotDigest,
    releaseReference: input.releaseReference,
    taskSpec,
  };
  return {
    rolePackageReleaseId: rolePackageReleaseId!,
    rolePackageReleaseDigest: rolePackageReleaseDigest!,
    rolePackageId: rolePackageId!,
    rolePackageDigest: rolePackageDigest!,
    artifactId: artifactId!,
    artifactDigest: artifactDigest!,
    resourceBinding,
    policySnapshot,
    policySnapshotDigest,
    authorizationSnapshot,
    authorizationSnapshotDigest,
    releaseReference: input.releaseReference,
    assemblyDigest: digestContent(assemblyPayload),
  };
}

/** 从冻结列复算 assembly_digest（用于创建/调度前完整性复核）。 */
export function computeTaskDefinitionAssemblyDigest(row: any): string {
  return digestContent({
    schemaVersion: TASK_DEFINITION_SCHEMA_VERSION,
    taskDefinitionId: row.task_definition_id,
    versionLabel: row.version_label,
    tenantId: row.tenant_id,
    assignmentId: row.assignment_id,
    runtimeInstanceId: row.runtime_instance_id,
    roleId: row.role_id,
    rolePackageReleaseId: row.role_package_release_id,
    rolePackageReleaseDigest: row.role_package_release_digest,
    rolePackageId: row.role_package_id,
    rolePackageDigest: row.role_package_digest,
    artifactId: row.artifact_id,
    artifactDigest: row.artifact_digest,
    resourceBinding: row.resource_binding,
    policySnapshot: row.policy_snapshot,
    policySnapshotDigest: row.policy_snapshot_digest,
    authorizationSnapshot: row.authorization_snapshot,
    authorizationSnapshotDigest: row.authorization_snapshot_digest,
    releaseReference: row.release_reference,
    taskSpec: row.task_spec ?? {},
  });
}

/** 只有 ASSEMBLED 且必需字段完整、assembly_digest 可复算一致的版本才可用。 */
export function assertAssembledTaskDefinitionIntegrity(row: any): void {
  if (!row) {
    reject(409, TASK_DEFINITION_NOT_ASSEMBLED, 'Task Definition Version not found');
  }
  if (row.status !== 'ASSEMBLED') {
    reject(409, TASK_DEFINITION_NOT_ASSEMBLED, `Task Definition Version is ${String(row.status ?? 'UNKNOWN')}, not ASSEMBLED`, {
      taskDefinitionVersionId: row.id ?? null,
      status: row.status ?? null,
    });
  }
  const missing: string[] = [];
  for (const field of [
    'role_package_release_id', 'role_package_release_digest', 'role_package_id', 'role_package_digest',
    'artifact_id', 'artifact_digest', 'policy_snapshot_digest', 'authorization_snapshot_digest',
    'assembly_digest',
  ]) {
    if (!nonEmpty(row[field])) missing.push(field);
  }
  if (!isPlainObject(row.resource_binding)) missing.push('resource_binding');
  if (!isPlainObject(row.policy_snapshot)) missing.push('policy_snapshot');
  if (!isPlainObject(row.authorization_snapshot)) missing.push('authorization_snapshot');
  if (!isPlainObject(row.release_reference)) missing.push('release_reference');
  if (!nonEmpty(row.assembly_digest) || !/^sha256:[0-9a-f]{64}$/.test(row.assembly_digest.trim())) missing.push('assembly_digest_format');
  if (missing.length) {
    reject(409, TASK_DEFINITION_NOT_ASSEMBLED, 'Task Definition Version is missing required assembled fields', {
      taskDefinitionVersionId: row.id ?? null,
      missing,
    });
  }
  if (digestContent(row.policy_snapshot) !== row.policy_snapshot_digest) {
    reject(409, TASK_DEFINITION_NOT_ASSEMBLED, 'Task Definition Version policy_snapshot_digest does not match its frozen policy snapshot', {
      taskDefinitionVersionId: row.id ?? null,
      reason: 'POLICY_SNAPSHOT_DIGEST_MISMATCH',
    });
  }
  if (digestContent(row.authorization_snapshot) !== row.authorization_snapshot_digest) {
    reject(409, TASK_DEFINITION_NOT_ASSEMBLED, 'Task Definition Version authorization_snapshot_digest does not match its frozen authorization snapshot', {
      taskDefinitionVersionId: row.id ?? null,
      reason: 'AUTHORIZATION_SNAPSHOT_DIGEST_MISMATCH',
    });
  }
  if (computeTaskDefinitionAssemblyDigest(row) !== row.assembly_digest) {
    reject(409, TASK_DEFINITION_NOT_ASSEMBLED, 'Task Definition Version assembly_digest does not match its frozen facts', {
      taskDefinitionVersionId: row.id ?? null,
      reason: 'ASSEMBLY_DIGEST_MISMATCH',
    });
  }
}

/**
 * TaskRun 创建门禁：必须引用同租户 ASSEMBLED 的 Task Definition Version，且与 Assignment、
 * 当前 Release/Artifact/RolePackage digest 与策略快照一致；任一不符失败关闭。
 */
export async function requireAssembledTaskDefinitionForTaskRun(
  db: Db,
  input: { taskDefinitionVersionId: unknown; assignmentId: string; assignment: any },
): Promise<any> {
  const versionId = textOf(input.taskDefinitionVersionId);
  if (!versionId) {
    reject(409, TASK_DEFINITION_NOT_ASSEMBLED, 'taskDefinitionVersionId of an ASSEMBLED Task Definition Version is required to create a TaskRun', {
      assignmentId: input.assignmentId,
    });
  }
  const tenantId = textOf(input.assignment?.node_tenant_id) ?? textOf(input.assignment?.tenant_id);
  const td = (await db.query(
    'SELECT * FROM task_definition_version WHERE id=$1 AND tenant_id=$2',
    [versionId, tenantId],
  )).rows[0];
  if (!td) {
    reject(409, TASK_DEFINITION_NOT_ASSEMBLED, 'Task Definition Version not found for this tenant', {
      taskDefinitionVersionId: versionId,
    });
  }
  assertAssembledTaskDefinitionIntegrity(td);
  const a = input.assignment;
  const mismatches: string[] = [];
  if (td.assignment_id !== input.assignmentId) mismatches.push('assignment_id');
  if (td.runtime_instance_id !== a.runtime_instance_id) mismatches.push('runtime_instance_id');
  if (td.role_id !== a.role_id) mismatches.push('role_id');
  if (td.role_package_release_id !== a.desired_release_id) mismatches.push('role_package_release_id');
  if (td.role_package_release_digest !== a.content_digest) mismatches.push('role_package_release_digest');
  if (td.role_package_id !== a.role_package_id) mismatches.push('role_package_id');
  if (td.role_package_digest !== a.role_package_content_digest) mismatches.push('role_package_digest');
  if (td.artifact_id !== a.artifact_id) mismatches.push('artifact_id');
  if (td.artifact_digest !== a.artifact_content_digest) mismatches.push('artifact_digest');
  try {
    const currentPolicies = a.policies ?? {};
    const currentPolicyDigest = digestContent(currentPolicies);
    if (!isPlainObject(td.policy_snapshot)
      || td.policy_snapshot.rolePackageId !== a.role_package_id
      || td.policy_snapshot.roleId !== a.role_id
      || td.policy_snapshot.policyDigest !== currentPolicyDigest
      || digestContent(td.policy_snapshot.policies ?? {}) !== currentPolicyDigest
      || digestContent(td.policy_snapshot) !== td.policy_snapshot_digest) {
      mismatches.push('policy_snapshot');
    }
    const expectedAuthorization = buildAuthorizationSnapshot(a);
    if (digestContent(expectedAuthorization) !== td.authorization_snapshot_digest) mismatches.push('authorization_snapshot');
  } catch {
    mismatches.push('snapshot_inputs');
  }
  if (mismatches.length) {
    reject(409, TASK_DEFINITION_ASSIGNMENT_MISMATCH, 'Task Definition Version does not match the Assignment/Release/Artifact', {
      taskDefinitionVersionId: versionId,
      assignmentId: input.assignmentId,
      mismatches,
    });
  }
  return td;
}

/**
 * TaskRun 调度门禁（dispatch/start）：task_run 必须已固定一个 ASSEMBLED Task Definition Version，
 * 且其冻结事实与 Task Definition Version 一致；历史无 Task Definition 行失败关闭。
 */
export async function assertTaskDefinitionAssembledForTask(db: Db, task: any): Promise<void> {
  const versionId = textOf(task?.task_definition_version_id);
  if (!versionId) {
    reject(409, TASK_DEFINITION_NOT_ASSEMBLED, 'this TaskRun has no assembled Task Definition Version and cannot be dispatched', {
      taskRunId: task?.id ?? null,
    });
  }
  const td = (await db.query('SELECT * FROM task_definition_version WHERE id=$1', [versionId])).rows[0];
  if (!td) {
    reject(409, TASK_DEFINITION_NOT_ASSEMBLED, 'TaskRun references a missing Task Definition Version', {
      taskRunId: task?.id ?? null,
      taskDefinitionVersionId: versionId,
    });
  }
  assertAssembledTaskDefinitionIntegrity(td);
  const tenantRow = (await db.query(
    `SELECT n.tenant_id FROM task_run t
       JOIN runtime_instance ri ON ri.id = t.runtime_instance_id
       JOIN node n ON n.id = ri.node_id
      WHERE t.id = $1`,
    [task.id],
  )).rows[0];
  const taskTenantId = textOf(tenantRow?.tenant_id);
  if (!taskTenantId || td.tenant_id !== taskTenantId) {
    reject(409, TASK_DEFINITION_MISMATCH, 'Task Definition Version belongs to another tenant than the TaskRun', {
      taskRunId: task.id,
      taskDefinitionVersionId: versionId,
    });
  }
  const mismatches: string[] = [];
  if (td.assignment_id !== task.assignment_id) mismatches.push('assignment_id');
  if (td.runtime_instance_id !== task.runtime_instance_id) mismatches.push('runtime_instance_id');
  if (td.role_package_release_id !== task.package_release_id) mismatches.push('package_release_id');
  if (td.role_package_id !== task.role_package_id) mismatches.push('role_package_id');
  if (td.artifact_id !== task.artifact_id) mismatches.push('artifact_id');
  if (td.role_package_release_digest !== task.role_package_release_digest) mismatches.push('role_package_release_digest');
  if (td.role_package_digest !== task.role_package_digest) mismatches.push('role_package_digest');
  if (td.artifact_digest !== task.artifact_digest) mismatches.push('artifact_digest');
  if (td.policy_snapshot_digest !== task.policy_snapshot_digest) mismatches.push('policy_snapshot_digest');
  if (td.authorization_snapshot_digest !== task.authorization_snapshot_digest) mismatches.push('authorization_snapshot_digest');
  if (td.assembly_digest !== task.assembly_digest) mismatches.push('assembly_digest');
  if (mismatches.length) {
    reject(409, TASK_DEFINITION_MISMATCH, 'TaskRun frozen facts do not match its Task Definition Version', {
      taskRunId: task.id,
      taskDefinitionVersionId: versionId,
      mismatches,
    });
  }
}

/** PR-A Phase 1（OD-01 A / OD-06 A）：只读投递的冻结 task_spec 可信信封 schema。 */
export const FROZEN_TASK_SPEC_ENVELOPE_SCHEMA = 'eaagp.frozen-task-spec-envelope/v1';

/**
 * PR-A Phase 1（OD-01 A）：从只读 LEFT JOIN 的 `task_definition_version` 行为 TaskRun 投影
 * 可信冻结 `task_spec` + `task_definition_id` + 服务端复算的 `frozen_task_spec_envelope`。
 * - 零 DB 写入、零 DB Migration（OD-06 A）；
 * - 历史无 `task_definition_version_id` 的行返回空对象（保持旧契约逐字节不变）；
 * - 仅当版本为 `ASSEMBLED`、同租户、`assertAssembledTaskDefinitionIntegrity`（含 `computeTaskDefinitionAssemblyDigest`）
 *   通过且与 `task_run` 冻结列一致时才投递 `task_spec` 与 `verified: true`；
 * - 任一校验失败时不投递 `task_spec`，明确返回 `frozen_task_spec_verified: false` 供节点 fail-closed。
 */
export function projectFrozenTaskSpecForTaskRun(
  taskRow: any,
  tdRow: any,
  expectedTenantId: string | null | undefined,
): Record<string, unknown> {
  const versionId = textOf(taskRow?.task_definition_version_id);
  if (!versionId) return {};

  // PR-A Phase 2（Obs 3）：unverified / 租户不匹配时严禁泄漏跨租户或未验签的 task_definition_id 与关联资产元数据。
  const unverified = (error: string) => ({
    task_definition_id: null,
    frozen_task_spec_verified: false,
    frozen_task_spec_error: error,
    frozen_task_spec_envelope: {
      schemaVersion: FROZEN_TASK_SPEC_ENVELOPE_SCHEMA,
      verified: false,
      error,
      taskRunId: textOf(taskRow?.id) ?? null,
      taskDefinitionId: null,
      taskDefinitionVersionId: versionId,
      assemblyDigest: textOf(taskRow?.assembly_digest) ?? null,
      taskSpecDigest: null,
      dagSpecDigest: null,
      executionMode: null,
    },
  });

  if (!tdRow || textOf(tdRow.id) !== versionId) {
    return unverified('TASK_DEFINITION_NOT_FOUND');
  }
  const tenantId = textOf(expectedTenantId);
  if (!tenantId || textOf(tdRow.tenant_id) !== tenantId) {
    return unverified('TASK_DEFINITION_TENANT_MISMATCH');
  }
  try {
    assertAssembledTaskDefinitionIntegrity(tdRow);
  } catch (err: any) {
    return unverified(textOf(err?.details?.reason) ?? textOf(err?.code) ?? 'TASK_DEFINITION_INTEGRITY_FAILED');
  }
  if (
    tdRow.assembly_digest !== taskRow.assembly_digest
    || tdRow.assignment_id !== taskRow.assignment_id
    || tdRow.runtime_instance_id !== taskRow.runtime_instance_id
    || tdRow.role_package_release_id !== taskRow.package_release_id
    || tdRow.artifact_id !== taskRow.artifact_id
  ) {
    return unverified('TASK_RUN_FROZEN_FACT_MISMATCH');
  }

  const taskSpec = isPlainObject(tdRow.task_spec) ? tdRow.task_spec : {};
  const rawDag = isPlainObject(taskSpec.dag)
    ? taskSpec.dag
    : (isPlainObject(taskSpec.dagPlan) ? taskSpec.dagPlan : null);
  const executionMode = textOf(taskSpec.executionMode) ?? textOf(rawDag?.executionMode) ?? null;
  const taskSpecDigest = digestContent(taskSpec);
  const dagSpecDigest = rawDag ? digestContent(rawDag) : null;

  return {
    task_definition_id: tdRow.task_definition_id,
    task_spec: taskSpec,
    frozen_task_spec_verified: true,
    frozen_task_spec_envelope: {
      schemaVersion: FROZEN_TASK_SPEC_ENVELOPE_SCHEMA,
      verified: true,
      taskRunId: taskRow.id,
      taskDefinitionId: tdRow.task_definition_id,
      taskDefinitionVersionId: tdRow.id,
      assemblyDigest: tdRow.assembly_digest,
      taskSpecDigest,
      dagSpecDigest,
      executionMode,
    },
  };
}

function assertAssemblyAssignmentReady(assignment: any): void {
  // GAPC-P0-06 / R11：旧无 grant_id 行不得装配为可调度 Task Definition。
  if (!nonEmpty(assignment.grant_id)) {
    reject(409, ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED, 'Assignment has no Grant snapshot (legacy row without grant_id is not authorized to be assembled)', {
      assignmentId: assignment.id ?? null,
    });
  }
  if (!nonEmpty(assignment.desired_release_id) || !assignment.release_status) {
    reject(409, 'TASK_DEFINITION_RELEASE_REQUIRED', 'assignment has no desired PackageRelease to assemble');
  }
  if (!DEPLOYABLE_RELEASE_STATUSES.includes(assignment.release_status)) {
    reject(409, 'TASK_DEFINITION_RELEASE_NOT_DEPLOYABLE', `release ${assignment.desired_release_id} is not deployable`, {
      releaseId: assignment.desired_release_id,
      releaseStatus: assignment.release_status,
    });
  }
  if (!nonEmpty(assignment.artifact_id) || !nonEmpty(assignment.role_package_id) || !assignment.role_package_role_id) {
    reject(409, 'TASK_DEFINITION_ARTIFACT_REQUIRED', 'release has no BuildArtifact or RolePackage to assemble');
  }
  const missingDigests: string[] = [];
  if (!nonEmpty(assignment.content_digest)) missingDigests.push('release_content_digest');
  if (!nonEmpty(assignment.artifact_content_digest)) missingDigests.push('artifact_digest');
  if (!nonEmpty(assignment.role_package_content_digest)) missingDigests.push('role_package_digest');
  if (missingDigests.length) {
    reject(409, 'TASK_DEFINITION_RELEASE_DIGEST_MISSING', 'release/artifact/role package digest is missing for assembly', { missing: missingDigests });
  }
  if (assignment.content_digest !== assignment.artifact_content_digest) {
    reject(409, 'TASK_DEFINITION_DIGEST_MISMATCH', 'package release digest does not match its build artifact digest', {
      releaseDigest: assignment.content_digest,
      artifactDigest: assignment.artifact_content_digest,
    });
  }
  if (rolePackageDigestOf(assignment) !== assignment.role_package_content_digest) {
    reject(409, 'TASK_DEFINITION_DIGEST_MISMATCH', 'role package content_digest does not match its frozen composition', {
      rolePackageId: assignment.role_package_id,
      storedDigest: assignment.role_package_content_digest,
      computedDigest: rolePackageDigestOf(assignment),
    });
  }
  if (assignment.role_package_role_id !== assignment.role_id) {
    reject(409, TASK_DEFINITION_ASSIGNMENT_MISMATCH, 'RolePackage belongs to another role than the Assignment', {
      roleId: assignment.role_id,
      rolePackageRoleId: assignment.role_package_role_id,
    });
  }
  const observedMatches = assignment.observed_artifact_id === assignment.artifact_id
    && assignment.observed_digest === assignment.content_digest;
  if (assignment.state !== 'ready' || !observedMatches || !assignment.accept_new_tasks || !assignment.observed_accept_new_tasks) {
    reject(409, 'TASK_DEFINITION_ASSIGNMENT_NOT_READY', `assignment ${assignment.id} is not ready to assemble a schedulable Task Definition`);
  }
  if (assignment.instance_status !== 'ready' || !assignment.instance_accept_new_tasks) {
    reject(409, 'TASK_DEFINITION_INSTANCE_NOT_READY', `runtime instance ${assignment.runtime_instance_id} is not ready to assemble a schedulable Task Definition`);
  }
}

async function nextVersionLabel(db: Db, taskDefinitionId: string): Promise<string> {
  const { rows } = await db.query(
    `SELECT COALESCE(MAX(substring(version_label FROM '^v([0-9]+)$')::int), 0) AS n
       FROM task_definition_version WHERE task_definition_id=$1`,
    [taskDefinitionId],
  );
  return `v${Number(rows[0]?.n ?? 0) + 1}`;
}

function fail(reply: any, status: number, code: string, message: string, details?: Record<string, unknown>) {
  return reply.code(status).send({ error: { code, message, ...(details ? { details } : {}) } });
}

function actorOf(req: any): string | null {
  const auth = req?.auth ?? {};
  return textOf(auth.userId) ?? textOf(auth.serviceId) ?? null;
}

/**
 * 注册 Task Definition 装配路由（RUN 域；挂在 registerFleetV1 的 preHandler 之后）。
 *
 * 表：task_definition / task_definition_version（v80）
 * 状态：PENDING → ASSEMBLED（不可变）；PENDING → FAILED（不可调度）
 * API（响应为 snake_case 行）：
 *   POST /api/v1/task-definitions
 *   POST /api/v1/task-definitions/:id/versions
 *   POST /api/v1/task-definitions/:id/versions/:versionLabel/assemble
 *   GET  /api/v1/task-definitions
 *   GET  /api/v1/task-definitions/:id
 *   GET  /api/v1/task-definitions/:id/versions/:versionLabel
 */
export function registerTaskDefinitionRoutes(app: FastifyInstance, pool: Pool): void {
  const CREATE_DEFINITION_FIELDS = ['id', 'name', 'description', 'assignmentId', 'taskSpec'] as const;
  const CREATE_VERSION_FIELDS = ['assignmentId', 'taskSpec'] as const;

  async function createPendingVersion(
    client: any,
    def: any,
    assignment: any,
    taskSpec: unknown,
    actor: string | null,
  ): Promise<{ taskDefinition: any; version: any }> {
    const versionLabel = await nextVersionLabel(client, def.id);
    const versionId = `${def.id}@${versionLabel}`;
    const safeTaskSpec = isPlainObject(taskSpec) ? taskSpec : {};
    const { rows } = await client.query(
      `INSERT INTO task_definition_version
         (id, task_definition_id, version_label, tenant_id, status, assignment_id, runtime_instance_id, role_id, task_spec, created_by)
       VALUES ($1,$2,$3,$4,'PENDING',$5,$6,$7,$8::jsonb,$9)
       RETURNING *`,
      [versionId, def.id, versionLabel, def.tenant_id, assignment.id, assignment.runtime_instance_id, assignment.role_id, JSON.stringify(safeTaskSpec), actor],
    );
    return { taskDefinition: def, version: rows[0] };
  }

  app.post('/api/v1/task-definitions', async (req: any, reply: any) => {
    const client = await pool.connect();
    let inTx = false;
    const rollback = async () => {
      if (!inTx) return;
      inTx = false;
      await client.query('ROLLBACK').catch(() => {});
    };
    try {
      const body = bodyObject(req.body ?? {});
      rejectUnknownFields(body, CREATE_DEFINITION_FIELDS);
      if (!nonEmpty(body.assignmentId)) return fail(reply, 400, 'ASSIGNMENT_REQUIRED', 'assignmentId is required');
      if (!nonEmpty(body.name)) return fail(reply, 400, 'TASK_DEFINITION_NAME_REQUIRED', 'name is required');
      if (body.taskSpec !== undefined && !isPlainObject(body.taskSpec)) {
        return fail(reply, 400, 'TASK_DEFINITION_TASK_SPEC_INVALID', 'taskSpec must be an object');
      }
      let taskDefinitionId: string;
      if (body.id === undefined || body.id === null || body.id === '') {
        taskDefinitionId = `td.${randomUUID()}`;
      } else if (typeof body.id === 'string' && TASK_DEFINITION_ID_PATTERN.test(body.id.trim())) {
        taskDefinitionId = body.id.trim();
      } else {
        return fail(reply, 400, 'TASK_DEFINITION_ID_INVALID', 'taskDefinition id may only contain letters, digits, ".", "_", ":" and "-"');
      }
      await client.query('BEGIN');
      inTx = true;
      const assignment = await loadAssignmentForAssembly(client, body.assignmentId.trim());
      if (!assignment) {
        await rollback();
        return fail(reply, 404, 'ASSIGNMENT_NOT_FOUND', 'runtime assignment not found');
      }
      const tenantId = textOf(assignment.node_tenant_id) ?? textOf(assignment.tenant_id);
      if (!tenantId) {
        await rollback();
        return fail(reply, 409, 'TASK_DEFINITION_TENANT_UNRESOLVED', 'assignment has no tenant for Task Definition assembly');
      }
      const actor = actorOf(req);
      let def;
      try {
        def = (await client.query(
          `INSERT INTO task_definition (id, tenant_id, name, description, role_id, created_by)
           VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
          [taskDefinitionId, tenantId, body.name.trim(), body.description ?? null, assignment.role_id, actor],
        )).rows[0];
      } catch (error: any) {
        if (error?.code === '23505') {
          await rollback();
          return fail(reply, 409, 'TASK_DEFINITION_ALREADY_EXISTS', 'a Task Definition with this id already exists');
        }
        throw error;
      }
      const result = await createPendingVersion(client, def, assignment, body.taskSpec, actor);
      await client.query('COMMIT');
      inTx = false;
      return result;
    } catch (e: any) {
      await rollback();
      return fail(reply, e.status ?? 500, e.code ?? 'INTERNAL', e.message ?? 'error', e.details);
    } finally {
      client.release();
    }
  });

  app.post('/api/v1/task-definitions/:id/versions', async (req: any, reply: any) => {
    const client = await pool.connect();
    let inTx = false;
    const rollback = async () => {
      if (!inTx) return;
      inTx = false;
      await client.query('ROLLBACK').catch(() => {});
    };
    try {
      const taskDefinitionId = String(req.params?.id ?? '');
      const body = bodyObject(req.body ?? {});
      rejectUnknownFields(body, CREATE_VERSION_FIELDS);
      if (!nonEmpty(body.assignmentId)) return fail(reply, 400, 'ASSIGNMENT_REQUIRED', 'assignmentId is required');
      if (body.taskSpec !== undefined && !isPlainObject(body.taskSpec)) {
        return fail(reply, 400, 'TASK_DEFINITION_TASK_SPEC_INVALID', 'taskSpec must be an object');
      }
      await client.query('BEGIN');
      inTx = true;
      const def = (await client.query('SELECT * FROM task_definition WHERE id=$1 FOR UPDATE', [taskDefinitionId])).rows[0];
      if (!def) {
        await rollback();
        return fail(reply, 404, 'TASK_DEFINITION_NOT_FOUND', 'Task Definition not found');
      }
      const assignment = await loadAssignmentForAssembly(client, body.assignmentId.trim());
      if (!assignment) {
        await rollback();
        return fail(reply, 404, 'ASSIGNMENT_NOT_FOUND', 'runtime assignment not found');
      }
      if ((textOf(assignment.node_tenant_id) ?? textOf(assignment.tenant_id)) !== def.tenant_id) {
        await rollback();
        return fail(reply, 409, 'TASK_DEFINITION_TENANT_MISMATCH', 'assignment tenant does not match the Task Definition tenant');
      }
      if (assignment.role_id !== def.role_id) {
        await rollback();
        return fail(reply, 409, TASK_DEFINITION_ASSIGNMENT_MISMATCH, 'assignment role does not match the Task Definition role');
      }
      const result = await createPendingVersion(client, def, assignment, body.taskSpec, actorOf(req));
      await client.query('COMMIT');
      inTx = false;
      return result;
    } catch (e: any) {
      await rollback();
      return fail(reply, e.status ?? 500, e.code ?? 'INTERNAL', e.message ?? 'error', e.details);
    } finally {
      client.release();
    }
  });

  app.post('/api/v1/task-definitions/:id/versions/:versionLabel/assemble', async (req: any, reply: any) => {
    const client = await pool.connect();
    let inTx = false;
    const rollback = async () => {
      if (!inTx) return;
      inTx = false;
      await client.query('ROLLBACK').catch(() => {});
    };
    try {
      const taskDefinitionId = String(req.params?.id ?? '');
      const versionLabel = String(req.params?.versionLabel ?? '');
      const body = bodyObject(req.body ?? {});
      rejectUnknownFields(body, []);
      await client.query('BEGIN');
      inTx = true;
      const row = (await client.query(
        `SELECT * FROM task_definition_version
          WHERE task_definition_id=$1 AND version_label=$2 FOR UPDATE`,
        [taskDefinitionId, versionLabel],
      )).rows[0];
      if (!row) {
        await rollback();
        return fail(reply, 404, 'TASK_DEFINITION_VERSION_NOT_FOUND', 'Task Definition Version not found');
      }
      if (row.status === 'ASSEMBLED') {
        await client.query('COMMIT');
        inTx = false;
        return row;
      }
      if (row.status === 'FAILED') {
        await rollback();
        return fail(reply, 409, 'TASK_DEFINITION_ASSEMBLY_FAILED', 'Task Definition Version previously failed assembly; create a new version to retry', {
          taskDefinitionVersionId: row.id,
          failureCode: row.failure_code ?? null,
        });
      }
      try {
        const assignment = await loadAssignmentForAssembly(client, row.assignment_id);
        if (!assignment) reject(404, 'ASSIGNMENT_NOT_FOUND', 'runtime assignment not found');
        if ((textOf(assignment.node_tenant_id) ?? textOf(assignment.tenant_id)) !== row.tenant_id) {
          reject(409, 'TASK_DEFINITION_TENANT_MISMATCH', 'assignment tenant does not match the Task Definition Version tenant');
        }
        if (assignment.role_id !== row.role_id) {
          reject(409, TASK_DEFINITION_ASSIGNMENT_MISMATCH, 'assignment role does not match the Task Definition Version role');
        }
        assertAssemblyAssignmentReady(assignment);
        if (!rolePackageManifestIsAuthorityPinned(assignment.dependency_manifest)) {
          reject(409, 'TASK_DEFINITION_ROLE_PACKAGE_NOT_AUTHORITY_PINNED', 'role package dependency_manifest is not authority-pinned to A releases (GAPC-P0-02)');
        }
        let pinned;
        try {
          pinned = await rereadPinnedRolePackageAuthority(client, {
            role_id: assignment.role_package_role_id,
            dependency_manifest: assignment.dependency_manifest,
          });
        } catch (error: any) {
          reject(409, 'TASK_DEFINITION_RELEASE_AUTHORITY_MISMATCH', 'role package releases failed authoritative P0-01 reread', {
            causeCode: error?.code ?? null,
            ...(isPlainObject(error?.details) ? error.details : {}),
          });
        }
        if (!pinned) {
          reject(409, 'TASK_DEFINITION_ROLE_PACKAGE_NOT_AUTHORITY_PINNED', 'role package has no authority-pinned dependency_manifest');
        }
        const releaseReference = {
          schemaVersion: TASK_DEFINITION_RELEASE_REFERENCE_SCHEMA,
          authoritySchemaVersion: pinned.dependencyManifest.schemaVersion,
          entries: pinned.dependencyManifest.entries,
          ontologyClosure: pinned.dependencyManifest.ontologyClosure,
          rolePackageReleaseId: assignment.desired_release_id,
          releaseContentDigest: assignment.content_digest,
          artifactDigest: assignment.artifact_content_digest,
          rolePackageId: assignment.role_package_id,
          rolePackageDigest: assignment.role_package_content_digest,
        };
        const facts = await buildTaskDefinitionVersionFacts({
          db: client,
          taskDefinitionId: row.task_definition_id,
          versionLabel: row.version_label,
          tenantId: row.tenant_id,
          taskSpec: row.task_spec,
          assignment,
          releaseReference,
        });
        const updated = (await client.query(
          `UPDATE task_definition_version
              SET status='ASSEMBLED',
                  role_package_release_id=$2,
                  role_package_release_digest=$3,
                  role_package_id=$4,
                  role_package_digest=$5,
                  artifact_id=$6,
                  artifact_digest=$7,
                  resource_binding=$8::jsonb,
                  policy_snapshot=$9::jsonb,
                  policy_snapshot_digest=$10,
                  authorization_snapshot=$11::jsonb,
                  authorization_snapshot_digest=$12,
                  release_reference=$13::jsonb,
                  assembly_digest=$14,
                  assembled_at=now(),
                  failure_code=NULL,
                  failure_reason=NULL,
                  failed_at=NULL
            WHERE id=$1 AND status='PENDING'
            RETURNING *`,
          [
            row.id,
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
            facts.assemblyDigest,
          ],
        )).rows[0];
        if (!updated) reject(409, 'TASK_DEFINITION_ASSEMBLY_CONFLICT', 'concurrent assembly update', { taskDefinitionVersionId: row.id });
        await client.query('COMMIT');
        inTx = false;
        return updated;
      } catch (error: any) {
        await client.query(
          `UPDATE task_definition_version
              SET status='FAILED', failure_code=$2, failure_reason=$3, failed_at=now()
            WHERE id=$1 AND status='PENDING'`,
          [row.id, error?.code ?? 'TASK_DEFINITION_ASSEMBLY_FAILED', String(error?.message ?? 'assembly failed').slice(0, 500)],
        );
        await client.query('COMMIT');
        inTx = false;
        throw error;
      }
    } catch (e: any) {
      await rollback();
      return fail(reply, e.status ?? 500, e.code ?? 'INTERNAL', e.message ?? 'error', e.details);
    } finally {
      client.release();
    }
  });

  app.get('/api/v1/task-definitions', async (req: any) => {
    const scope = Array.isArray((req as any).tenantScope) ? (req as any).tenantScope as string[] : [];
    const args: unknown[] = [];
    let sql = 'SELECT * FROM task_definition WHERE 1=1';
    if (scope.length) { args.push(scope); sql += ` AND tenant_id = ANY($${args.length}::text[])`; }
    sql += ' ORDER BY created_at DESC, id LIMIT 200';
    const { rows } = await pool.query(sql, args);
    return { items: rows };
  });

  app.get('/api/v1/task-definitions/:id', async (req: any, reply: any) => {
    const scope = Array.isArray((req as any).tenantScope) ? (req as any).tenantScope as string[] : [];
    const def = (await pool.query('SELECT * FROM task_definition WHERE id=$1', [String(req.params?.id ?? '')])).rows[0];
    if (!def || (scope.length && !scope.includes(def.tenant_id))) {
      return fail(reply, 404, 'TASK_DEFINITION_NOT_FOUND', 'Task Definition not found');
    }
    const versions = (await pool.query(
      'SELECT * FROM task_definition_version WHERE task_definition_id=$1 ORDER BY created_at ASC, version_label ASC',
      [def.id],
    )).rows;
    return { taskDefinition: def, versions };
  });

  app.get('/api/v1/task-definitions/:id/versions/:versionLabel', async (req: any, reply: any) => {
    const scope = Array.isArray((req as any).tenantScope) ? (req as any).tenantScope as string[] : [];
    const row = (await pool.query(
      'SELECT * FROM task_definition_version WHERE task_definition_id=$1 AND version_label=$2',
      [String(req.params?.id ?? ''), String(req.params?.versionLabel ?? '')],
    )).rows[0];
    if (!row || (scope.length && !scope.includes(row.tenant_id))) {
      return fail(reply, 404, 'TASK_DEFINITION_VERSION_NOT_FOUND', 'Task Definition Version not found');
    }
    return row;
  });
}
