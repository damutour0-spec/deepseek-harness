/**
 * EAAGP-001 S8 TaskRun 来源校验与幂等。
 *
 * 边界（U-11 / REBASE-001-003）：`sourceDigest` 仍只从 task_run 头字段派生。
 * `task_run_artifact` 存放产物元数据；`run.task.read` 不授权读取 ref 或产物字节，
 * 也不把 `task_run.result` 当成授权产物。内容证据保持 E0，不得声明 E2。
 * 来源撤权（task_run 状态 revoked/cancelled/deleted，或 task_run_source_grant 为 REVOKED）
 * → 拒绝或 BLOCKED。
 */
import { digestContent } from '../compiler.js';
import { assetError } from '../assets/identity.js';

export const SOURCE_ALGORITHM_VERSION = 'taskrun-source-verification-v1';
const REVOKED_TASK_RUN_STATUSES = Object.freeze(['revoked', 'cancelled', 'deleted']);

export interface TaskRunSource {
  taskRunId: string;
  tenantId: string;
  sourceDigest: string;
  status: string;
  runtimeInstanceId: string | null;
  packageReleaseId: string | null;
  rolePackageId: string | null;
  resolvedVia: 'TASK_RUN_ROLE_PACKAGE' | 'TASK_RUN_PACKAGE_RELEASE';
  checkpointRef: string | null;
}

export async function resolveTaskRunSource(
  db: { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> },
  taskRunId: string,
): Promise<TaskRunSource> {
  const row = (await db.query(
    `SELECT tr.id, tr.runtime_instance_id, tr.package_release_id, tr.role_package_id, tr.status, tr.checkpoint_ref,
            COALESCE(rd.tenant_id, rd2.tenant_id) AS tenant_id,
            COALESCE(rp.id, rp2.id) AS resolved_role_package_id
       FROM task_run tr
       LEFT JOIN role_package rp ON rp.id = tr.role_package_id
       LEFT JOIN role_definition rd ON rd.id = rp.role_id
       LEFT JOIN package_release pr ON pr.id = tr.package_release_id
       LEFT JOIN build_artifact ba ON ba.id = pr.artifact_id
       LEFT JOIN role_package rp2 ON rp2.id = ba.role_package_id
       LEFT JOIN role_definition rd2 ON rd2.id = rp2.role_id
      WHERE tr.id = $1`,
    [taskRunId],
  )).rows[0];
  if (!row) throw assetError(404, 'TASK_RUN_NOT_FOUND', `TaskRun ${taskRunId} not found`);
  if (REVOKED_TASK_RUN_STATUSES.includes(String(row.status).toLowerCase())) {
    throw assetError(409, 'TASK_RUN_SOURCE_REVOKED', `TaskRun ${taskRunId} is ${row.status}; source access is revoked`);
  }
  const grant = (await db.query(
    'SELECT status FROM task_run_source_grant WHERE run_id=$1',
    [taskRunId],
  )).rows[0];
  if (grant && String(grant.status).toUpperCase() === 'REVOKED') {
    throw assetError(409, 'TASK_RUN_SOURCE_REVOKED', `TaskRun ${taskRunId} source access is revoked`);
  }
  if (typeof row.tenant_id !== 'string' || !row.tenant_id) {
    throw assetError(422, 'TASK_RUN_TENANT_UNRESOLVED', 'TaskRun has no resolvable tenant through RolePackage/Release chain', { taskRunId });
  }
  const rolePackageId = row.resolved_role_package_id ?? null;
  const sourceDigest = digestContent({
    algorithmVersion: SOURCE_ALGORITHM_VERSION,
    taskRunId: row.id,
    runtimeInstanceId: row.runtime_instance_id,
    packageReleaseId: row.package_release_id,
    rolePackageId,
    status: row.status,
    checkpointRef: row.checkpoint_ref,
    tenantId: row.tenant_id,
  });
  return {
    taskRunId: row.id,
    tenantId: row.tenant_id,
    sourceDigest,
    status: row.status,
    runtimeInstanceId: row.runtime_instance_id ?? null,
    packageReleaseId: row.package_release_id ?? null,
    rolePackageId,
    resolvedVia: row.role_package_id ? 'TASK_RUN_ROLE_PACKAGE' : 'TASK_RUN_PACKAGE_RELEASE',
    checkpointRef: row.checkpoint_ref ?? null,
  };
}

export function sourceVerificationView(source: TaskRunSource): Record<string, unknown> {
  return {
    taskRunId: source.taskRunId,
    tenantId: source.tenantId,
    sourceDigest: source.sourceDigest,
    status: source.status,
    resolvedVia: source.resolvedVia,
    runtimeInstanceId: source.runtimeInstanceId,
    packageReleaseId: source.packageReleaseId,
    rolePackageId: source.rolePackageId,
    algorithmVersion: SOURCE_ALGORITHM_VERSION,
    externalSystemCalled: false,
    contentEvidenceLevel: 'E0',
    verifiedAt: new Date().toISOString(),
  };
}

export function sourceTenantVisible(scope: string[] | null, tenantId: string): boolean {
  return scope === null || scope.includes(tenantId);
}

export interface SourceReverification {
  authorized: boolean;
  reasonCode: string | null;
  source: TaskRunSource | null;
  verification: Record<string, unknown> | null;
}

/** 每次 handoff / 读取都重新验证来源；不允许缓存授权。 */
export async function reverifyCandidateSource(
  db: { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> },
  candidate: { tenant_id: string; source_task_run_id: string; source_digest: string },
  scope: string[] | null,
): Promise<SourceReverification> {
  try {
    const source = await resolveTaskRunSource(db, candidate.source_task_run_id);
    if (!sourceTenantVisible(scope, candidate.tenant_id) || source.tenantId !== candidate.tenant_id) {
      return { authorized: false, reasonCode: 'TASK_RUN_ACCESS_DENIED', source: null, verification: null };
    }
    if (source.sourceDigest !== candidate.source_digest) {
      return { authorized: false, reasonCode: 'SOURCE_DIGEST_CHANGED', source, verification: sourceVerificationView(source) };
    }
    return { authorized: true, reasonCode: null, source, verification: sourceVerificationView(source) };
  } catch (error: any) {
    return { authorized: false, reasonCode: error?.code ?? 'TASK_RUN_NOT_FOUND', source: null, verification: null };
  }
}
