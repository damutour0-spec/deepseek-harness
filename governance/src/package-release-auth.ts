/**
 * PackageRelease 状态端点的认证、租户边界与 PDP。
 *
 * 已注册动作（不改 Action Registry）：
 *   approve / reject → rbr.release.approve（拒绝是同一审批动作的负向结果，不另做四眼）
 *   canary           → rbr.release.start
 *   rollout          → rbr.release.execute
 *   pause            → rbr.release.pause
 *   resume           → rbr.release.resume
 * online-evaluate、activate、supersede 没有对应的 PackageRelease 动作，失败关闭。
 * AUTH_DISABLED 只留给隔离开发；生产配置禁止该模式。本模块的守卫在该模式下不被调用。
 */
import type { FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { resolveAction } from './action-registry.js';
import { canonicalRequestHash } from './canonical-request.js';
import { assertArtifactApprovedEvaluation } from './asset-production.js';
import { enqueueOutbox } from './outbox.js';
import { buildPrincipal, evaluateDecision, type AuthzDecision, type AuthzPrincipal } from './pdp.js';
import { recordRouteDecision, type RoutePepResult } from './pep.js';
import { signPackageRelease } from './release-signing.js';
import { APPROVAL_KINDS, consumeApprovalForPackageRelease } from './sec-approvals.js';

type Db = { query(text: string, values?: unknown[]): Promise<{ rows: any[] }> };

export const PACKAGE_RELEASE_TRANSITION_ACTION = Object.freeze({
  approve: 'rbr.release.approve',
  reject: 'rbr.release.approve',
  canary: 'rbr.release.start',
  rollout: 'rbr.release.execute',
  pause: 'rbr.release.pause',
  resume: 'rbr.release.resume',
});

/** 注册表里没有合适的 PackageRelease 动作，调用一律失败关闭。 */
export const PACKAGE_RELEASE_FAIL_CLOSED = Object.freeze(['online-evaluate', 'activate', 'supersede']);

export function packageReleaseResource(releaseId: string): string {
  return `package-release:${releaseId}`;
}

export function isPackageReleaseAuthDisabled(): boolean {
  return process.env.AUTH_DISABLED === 'true';
}

export interface PackageReleasePermit {
  tenantId: string;
  decisionId: string;
  actorId: string;
  action: string;
}

export type ReleaseTransition = (id: string, to: string, db?: any) => Promise<any>;

const AUTHZ_LOG_INSERT = 'INSERT INTO authz_log (user_id, resource, action, data_scope, allowed) VALUES ($1,$2,$3,$4,$5)';

function releaseError(status: number, code: string, message: string, decisionId?: string): never {
  const error: { status: number; code: string; message: string; decisionId?: string } = { status, code, message };
  if (decisionId) error.decisionId = decisionId;
  throw error;
}

function requestIdOf(req: any): string {
  const id = req?.id;
  return typeof id === 'string' && id ? id : 'package-release';
}

function callerTenants(req: any): string[] {
  const raw = req?.auth?.tenantIds;
  if (!Array.isArray(raw)) return [];
  return raw.filter((item: unknown): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim());
}

async function auditRelease(
  db: Db,
  allowed: boolean,
  input: { actorId: string; action: string; releaseId: string; reason: string; decisionId?: string | null; requestId: string; tenantId?: string | null },
): Promise<void> {
  const write = db.query(AUTHZ_LOG_INSERT, [
    input.actorId,
    packageReleaseResource(input.releaseId),
    input.action,
    JSON.stringify({
      requestId: input.requestId,
      reason: input.reason,
      dataScope: {
        decisionId: input.decisionId ?? null,
        releaseId: input.releaseId,
        tenantId: input.tenantId ?? null,
      },
    }),
    allowed,
  ]);
  if (allowed) {
    try {
      await write;
    } catch {
      releaseError(503, 'AUTHZ_AUDIT_UNAVAILABLE', 'authorization audit could not be recorded');
    }
    return;
  }
  await write.catch(() => {});
}

export async function auditPackageReleaseAllow(
  tx: Db,
  input: { actorId: string; action: string; releaseId: string; decisionId: string; reason: string; requestId?: string; tenantId: string },
): Promise<void> {
  await auditRelease(tx, true, { ...input, requestId: input.requestId ?? 'package-release' });
}

async function loadRelease(db: Db, releaseId: string): Promise<any | null> {
  const { rows } = await db.query(
    `SELECT pr.id, pr.status, pr.content_digest, pr.artifact_id, rd.tenant_id AS owner_tenant_id
       FROM package_release pr
       LEFT JOIN build_artifact ba ON ba.id = pr.artifact_id
       LEFT JOIN role_package rp ON rp.id = ba.role_package_id
       LEFT JOIN role_definition rd ON rd.id = rp.role_id
      WHERE pr.id=$1`,
    [releaseId],
  );
  return rows[0] ?? null;
}

function canonicalOrNull(action: string | null): string | null {
  if (!action) return null;
  const resolved = resolveAction(action);
  if (resolved.kind !== 'canonical' && resolved.kind !== 'alias') return null;
  if (resolved.entry.status === 'deprecated') return null;
  return resolved.action;
}

async function persistDecision(
  db: Db,
  req: any,
  principal: AuthzPrincipal,
  decision: AuthzDecision,
  action: string,
  resource: string,
): Promise<void> {
  const result: RoutePepResult = {
    routeId: `package-release.${action}`,
    action,
    mode: 'enforce',
    enforced: true,
    resource,
    principal,
    decision,
    legacy: { allowed: true, code: null, status: null },
    diff: decision.effect === 'PERMIT' ? 'MATCH' : 'PDP_STRICTER',
    cacheHit: false,
    failure: null,
  };
  try {
    await recordRouteDecision(db, req as FastifyRequest, result);
  } catch {
    releaseError(503, 'AUTHORIZATION_UNAVAILABLE', 'authorization decision could not be recorded');
  }
}

/**
 * 真实认证、租户隐藏与已注册动作的 PDP。
 * 不存在与跨租户都是 RELEASE_NOT_FOUND，响应里不带 decisionId。
 * 同租户拒绝带上已落库的 decisionId。未注册动作不调用 PDP。
 */
export async function authorizePackageRelease(
  db: Db,
  req: any,
  input: { releaseId: string; action: string | null; routeTemplate: string },
): Promise<PackageReleasePermit> {
  const principal = buildPrincipal(req?.auth ?? {});
  if (!principal) releaseError(401, 'AUTHENTICATED_APPROVER_REQUIRED', 'server-side authenticated identity is required');
  if (principal.kind !== 'human') releaseError(403, 'AUTHZ_DENIED', 'package release transitions require a human principal');
  const release = await loadRelease(db, input.releaseId);
  if (!release?.owner_tenant_id) releaseError(404, 'RELEASE_NOT_FOUND', 'release not found');
  const ownerTenantId = String(release.owner_tenant_id);
  // 成员资格仍看 tenantIds。Decision 的 selectedTenantId 与 scope 用属主租户，
  // 避免 defaultTenantId 是另一个成员租户时，把允许证据记到错误租户。
  const sameTenant = principal.tenantIds.includes(ownerTenantId);
  const scopedPrincipal: AuthzPrincipal = { ...principal, selectedTenantId: ownerTenantId };
  const action = canonicalOrNull(input.action);
  const requestId = requestIdOf(req);
  if (!action) {
    if (!sameTenant) releaseError(404, 'RELEASE_NOT_FOUND', 'release not found');
    await auditRelease(db, false, {
      actorId: principal.subjectId,
      action: 'unregistered',
      releaseId: release.id,
      reason: 'ACTION_NOT_REGISTERED',
      requestId,
      tenantId: ownerTenantId,
    });
    releaseError(403, 'ACTION_NOT_REGISTERED', 'no registered action authorizes this package release transition');
  }
  const resource = packageReleaseResource(release.id);
  const requestHash = canonicalRequestHash({
    method: String(req?.method ?? 'POST'),
    routeTemplate: input.routeTemplate,
    pathParameters: (req?.params as Record<string, unknown>) ?? {},
    query: (req?.query as Record<string, unknown>) ?? {},
    body: req?.body ?? null,
  });
  let decision: AuthzDecision;
  try {
    const evaluated = await evaluateDecision(db, scopedPrincipal, {
      action,
      resource,
      requestHash,
      selectedTenantId: ownerTenantId,
      scope: ownerTenantId,
    });
    decision = evaluated.decision;
  } catch {
    releaseError(503, 'AUTHORIZATION_UNAVAILABLE', 'authorization policy storage is unavailable');
  }
  await persistDecision(db, req, scopedPrincipal, decision, action, resource);
  if (!sameTenant) {
    await auditRelease(db, false, {
      actorId: principal.subjectId,
      action,
      releaseId: release.id,
      reason: decision.effect === 'PERMIT' ? 'CROSS_TENANT_WRITE_DENIED' : decision.reasonCode,
      decisionId: decision.decisionId,
      requestId,
      tenantId: ownerTenantId,
    });
    releaseError(404, 'RELEASE_NOT_FOUND', 'release not found');
  }
  if (decision.effect !== 'PERMIT') {
    await auditRelease(db, false, {
      actorId: principal.subjectId,
      action,
      releaseId: release.id,
      reason: decision.reasonCode,
      decisionId: decision.decisionId,
      requestId,
      tenantId: ownerTenantId,
    });
    releaseError(403, 'ACTION_DENIED', 'the authorization decision denied this action', decision.decisionId);
  }
  return { tenantId: release.owner_tenant_id, decisionId: decision.decisionId, actorId: principal.subjectId, action };
}

function attachDecision(error: unknown, decisionId: string): void {
  if (error && typeof error === 'object' && !(error as { decisionId?: string }).decisionId) {
    (error as { decisionId?: string }).decisionId = decisionId;
  }
}

/**
 * 消费 SEC 审批、签名、状态与 Outbox 在同一事务。
 * 同一 Release + Digest + 同一张已消费审批再次调用只回放第一次结果。
 */
export async function approveGuardedPackageRelease(pool: Pool, req: any, transition: ReleaseTransition): Promise<any> {
  const releaseId = String(req?.params?.id ?? '');
  const authz = await authorizePackageRelease(pool, req, {
    releaseId,
    action: PACKAGE_RELEASE_TRANSITION_ACTION.approve,
    routeTemplate: '/api/v1/package-releases/:id/approve',
  });
  const body = (req?.body ?? {}) as Record<string, unknown>;
  const approvalId = typeof body.approvalId === 'string' ? body.approvalId.trim() : '';
  if (!approvalId) releaseError(400, 'APPROVAL_ID_REQUIRED', 'approvalId is required', authz.decisionId);
  const approverId = typeof body.approverId === 'string' && body.approverId.trim() ? body.approverId.trim() : null;
  const resource = packageReleaseResource(releaseId);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const current = await client.query(
      'SELECT id, artifact_id, content_digest, status FROM package_release WHERE id=$1 FOR UPDATE',
      [releaseId],
    );
    const row = current.rows[0];
    if (!row) releaseError(404, 'RELEASE_NOT_FOUND', 'release not found');
    if (row.status === 'APPROVED') {
      const consumedRows = (await client.query(
        `SELECT id, tenant_id, approval_type, consumed_digest, consumed_action, consumed_resource
           FROM approvals
          WHERE consumed_package_release_id=$1 AND status='CONSUMED' AND consumed_asset_version_id IS NULL`,
        [releaseId],
      )).rows;
      const hit = consumedRows.find((item) => item.id === approvalId);
      if (hit && hit.approval_type !== APPROVAL_KINDS['package-release-approve'].kind) {
        releaseError(409, 'APPROVAL_KIND_MISMATCH', 'replayed approval is not a package-release approval', authz.decisionId);
      }
      const same = hit
        && hit.tenant_id === authz.tenantId
        && hit.consumed_digest === row.content_digest
        && hit.consumed_action === authz.action
        && hit.consumed_resource === resource;
      if (!same) releaseError(409, 'PACKAGE_RELEASE_REPLAY_MISMATCH', 'this release is already approved under a different approval', authz.decisionId);
      await client.query('COMMIT');
      const fresh = (await client.query('SELECT * FROM package_release WHERE id=$1', [releaseId])).rows[0];
      return { ...fresh, idempotentReplay: true };
    }
    if (row.status !== 'PENDING_APPROVAL') {
      releaseError(409, 'RELEASE_INVALID_TRANSITION', `cannot approve from ${row.status}`, authz.decisionId);
    }
    const evaluationRunId = await assertArtifactApprovedEvaluation(client, row.artifact_id, row.content_digest);
    await consumeApprovalForPackageRelease(client, {
      principalId: authz.actorId,
      tenantIds: callerTenants(req),
      requestId: requestIdOf(req),
      auditPool: pool,
    }, {
      approvalId,
      tenantId: authz.tenantId,
      action: authz.action,
      resource,
      packageReleaseId: releaseId,
      digest: row.content_digest,
      approverId,
      decisionId: authz.decisionId,
      denyDecisionId: () => authz.decisionId,
    });
    const signed = signPackageRelease(row);
    const rel = await transition(releaseId, 'APPROVED', client);
    const updated = await client.query(
      `UPDATE package_release SET approved_by=$2, approved_at=now(), signed_at=now(), evaluation_run_id=$6,
         signature=$3, signature_algorithm=$4, signature_key_id=$5 WHERE id=$1 RETURNING *`,
      [rel.id, authz.actorId, signed.signature, signed.algorithm, signed.keyId, evaluationRunId],
    );
    await auditPackageReleaseAllow(client, {
      actorId: authz.actorId,
      action: authz.action,
      releaseId: rel.id,
      decisionId: authz.decisionId,
      reason: 'PACKAGE_RELEASE_APPROVED',
      requestId: requestIdOf(req),
      tenantId: authz.tenantId,
    });
    await enqueueOutbox(client, 'release', updated.rows[0].id, 'releases.approved', updated.rows[0]);
    await client.query('COMMIT');
    return { ...updated.rows[0], idempotentReplay: false };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    attachDecision(error, authz.decisionId);
    throw error;
  } finally {
    client.release();
  }
}

/** 后续状态：认证、租户、PDP 与既有前置状态。不在这里发明新的四眼消费。 */
export async function transitionGuardedPackageRelease(
  pool: Pool,
  req: any,
  input: {
    to: string;
    action: string | null;
    routeTemplate: string;
    transition: ReleaseTransition;
    mutate?: (client: Db, row: any, authz: PackageReleasePermit) => Promise<any>;
  },
): Promise<any> {
  const releaseId = String(req?.params?.id ?? '');
  if (isPackageReleaseAuthDisabled()) return input.transition(releaseId, input.to);
  const authz = await authorizePackageRelease(pool, req, {
    releaseId,
    action: input.action,
    routeTemplate: input.routeTemplate,
  });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const row = await input.transition(releaseId, input.to, client);
    const updated = input.mutate ? await input.mutate(client, row, authz) : row;
    await auditPackageReleaseAllow(client, {
      actorId: authz.actorId,
      action: authz.action,
      releaseId: row.id,
      decisionId: authz.decisionId,
      reason: 'PACKAGE_RELEASE_TRANSITION',
      requestId: requestIdOf(req),
      tenantId: authz.tenantId,
    });
    await client.query('COMMIT');
    return updated;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    attachDecision(error, authz.decisionId);
    throw error;
  } finally {
    client.release();
  }
}
