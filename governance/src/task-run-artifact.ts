/**
 * U-11：按权限读取 TaskRun 产物元数据，并把来源撤权联动到 S8 Candidate Blocked。
 *
 * 已登记动作（不新增、不调用未登记名字）：
 *   - `run.task.read`：存在性与元数据（digest / retention / classification）。不返回 ref，
 *     不返回 task_run.input / result，不把产物字节交给调用方。
 *   - `run.task.control`：来源撤权。撤权只写 task_run_source_grant，不改 task_run 状态或结果。
 *
 * 提案 `run.artifact.read` 未登记。请求产物字节或 ref 时 403，不求值该名字。
 * S8 内容证据保持 E0。
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { canonicalRequestHash } from './canonical-request.js';
import { digestContent } from './compiler.js';
import { buildPrincipal, evaluateDecision } from './pdp.js';
import {
  ROUTE_SECURITY, auditRouteAllow, authorizeRouteOrDeny, denyRoute, type RouteSecurityDenial, type RouteSecurityEntry,
} from './route-security.js';

export const RUN_TASK_READ_ACTION = 'run.task.read';
export const RUN_TASK_CONTROL_ACTION = 'run.task.control';
export const ARTIFACT_RETENTIONS = Object.freeze(['ephemeral', 'session', 'standard', 'legal-hold']);
export const ARTIFACT_CLASSIFICATIONS = Object.freeze(['public', 'internal', 'confidential', 'restricted']);

const READ_ROLES = Object.freeze(['operator', 'admin', 'run_operator']);
const CONTROL_ROLES = READ_ROLES;
const REVOKED_TASK_RUN_STATUSES = Object.freeze(['revoked', 'cancelled', 'deleted']);
const RUN_ID = /^[\w.:-]{1,200}$/;

type Queryable = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

interface TaskRunRow {
  id: string;
  status: string;
  tenant_id: string;
  owner_user_id: string | null;
}

function authDisabled(): boolean {
  return process.env.AUTH_DISABLED === 'true';
}

function rolesOf(req: FastifyRequest): string[] {
  const roles = (req as any).auth?.roles;
  return Array.isArray(roles) ? roles.map((role: unknown) => String(role).trim().toLowerCase()) : [];
}

function tenantIdsOf(req: FastifyRequest): string[] {
  const raw = (req as any).auth?.tenantIds;
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((item: unknown): item is string => typeof item === 'string' && item.trim().length > 0).map((item: string) => item.trim()))];
}

function userIdOf(req: FastifyRequest): string {
  const userId = (req as any).auth?.userId;
  return typeof userId === 'string' ? userId.trim() : '';
}

function hasRole(req: FastifyRequest, roles: readonly string[]): boolean {
  const set = new Set(rolesOf(req));
  return roles.some((role) => set.has(role));
}

function queryString(req: FastifyRequest, key: string): string | null | 'invalid' {
  const raw = ((req.query ?? {}) as Record<string, unknown>)[key];
  if (raw === undefined) return null;
  if (typeof raw !== 'string') return 'invalid';
  return raw.trim();
}

async function deny(pool: Pool, entry: RouteSecurityEntry, req: FastifyRequest, reply: FastifyReply, denial: RouteSecurityDenial): Promise<void> {
  await denyRoute(pool, entry, req, reply, denial, { resource: `task-run:${String((req.params as any)?.id ?? '')}` });
}

async function loadTaskRun(db: Queryable, id: string): Promise<TaskRunRow | null> {
  const row = (await db.query(
    `SELECT t.id, t.status, n.tenant_id,
            CASE WHEN cs.principal IS NOT NULL AND jsonb_typeof(cs.principal) = 'object'
                 THEN cs.principal->>'userId' ELSE NULL END AS owner_user_id
       FROM task_run t
       JOIN runtime_instance ri ON ri.id = t.runtime_instance_id
       JOIN node n ON n.id = ri.node_id
       LEFT JOIN context_snapshots cs ON cs.id = t.context_snapshot_id
      WHERE t.id = $1`,
    [id],
  )).rows[0];
  return row ?? null;
}

function sourceRevoked(status: string): boolean {
  return REVOKED_TASK_RUN_STATUSES.includes(String(status).toLowerCase());
}

async function grantRevoked(db: Queryable, runId: string): Promise<boolean> {
  const row = (await db.query('SELECT status FROM task_run_source_grant WHERE run_id=$1', [runId])).rows[0];
  return Boolean(row && String(row.status).toUpperCase() === 'REVOKED');
}

/** 来源失效时把尚未交接的 Candidate 收成 BLOCKED。已 BLOCKED / HANDED_OFF 不重复推进。 */
export async function blockCandidatesForRevokedSource(db: Queryable, runId: string, reasonCode: string): Promise<string[]> {
  const rows = (await db.query(
    `UPDATE asset_candidates
        SET status='BLOCKED', blocked_reason=$2,
            gates = jsonb_set(gates, '{sourceAuthorized}', 'false'::jsonb),
            candidate_revision = candidate_revision + 1, updated_at = now()
      WHERE source_task_run_id = $1 AND status <> 'HANDED_OFF' AND status <> 'BLOCKED'
      RETURNING id`,
    [runId, reasonCode],
  )).rows;
  return rows.map((row) => String(row.id));
}

async function requireDecision(
  pool: Pool,
  entry: RouteSecurityEntry,
  req: FastifyRequest,
  reply: FastifyReply,
  tenantId: string,
): Promise<boolean> {
  if (authDisabled()) return true;
  const action = String(entry.security.action ?? '');
  const principal = buildPrincipal((req as any).auth, { requestedTenantId: tenantId });
  if (!principal) {
    await deny(pool, entry, req, reply, { status: 401, code: 'AUTHENTICATION_REQUIRED', message: 'an authenticated principal is required' });
    return false;
  }
  const resource = `task-run:${String((req.params as any).id)}`;
  const query = { ...((req.query as Record<string, unknown>) ?? {}) };
  for (const key of ['tenantId', 'tenant', 'user', 'actor', 'principal']) delete query[key];
  const requestHash = canonicalRequestHash({
    method: req.method,
    routeTemplate: entry.path,
    pathParameters: (req.params as Record<string, unknown>) ?? {},
    query,
    body: req.method === 'GET' ? null : (req.body ?? null),
  });
  try {
    const evaluated = await evaluateDecision(pool, principal, {
      action,
      resource,
      requestHash,
      selectedTenantId: tenantId,
      scope: tenantId,
    });
    if (evaluated.decision.effect === 'PERMIT') return true;
    await deny(pool, entry, req, reply, {
      status: 403,
      code: 'ACTION_DENIED',
      message: `the policy decision point denied ${action} (${evaluated.decision.reasonCode})`,
    });
    return false;
  } catch {
    reply.code(503).send({
      error: {
        code: 'AUTHORIZATION_UNAVAILABLE',
        message: 'authorization policy storage is unavailable; decision not issued',
      },
    });
    return false;
  }
}

function wantsArtifactBytes(req: FastifyRequest): boolean {
  const include = queryString(req, 'include');
  const view = queryString(req, 'view');
  const raw = queryString(req, 'raw');
  const asked = [include, view, raw].filter((value): value is string => typeof value === 'string');
  return asked.some((value) => ['ref', 'bytes', 'content', 'result', 'raw', '1', 'true'].includes(value.toLowerCase()));
}

async function visibleRun(
  pool: Pool,
  entry: RouteSecurityEntry,
  req: FastifyRequest,
  reply: FastifyReply,
  roles: readonly string[],
  allowOwner: boolean,
  scopeDenial: RouteSecurityDenial,
): Promise<TaskRunRow | null> {
  const id = String((req.params as any)?.id ?? '');
  if (!RUN_ID.test(id)) {
    await deny(pool, entry, req, reply, { status: 400, code: 'TASK_RUN_ID_INVALID', message: 'task run id is invalid' });
    return null;
  }
  const task = await loadTaskRun(pool, id);
  if (!task) {
    await deny(pool, entry, req, reply, { status: 404, code: 'RUN_NOT_FOUND', message: 'task run not found' });
    return null;
  }
  if (!authDisabled()) {
    const tenants = tenantIdsOf(req);
    if (!tenants.includes(task.tenant_id)) {
      await deny(pool, entry, req, reply, { status: 404, code: 'RUN_NOT_FOUND', message: 'task run not found' });
      return null;
    }
    const owner = allowOwner && task.owner_user_id && task.owner_user_id === userIdOf(req);
    if (!owner && !hasRole(req, roles)) {
      await deny(pool, entry, req, reply, scopeDenial);
      return null;
    }
  }
  return task;
}

/** `GET /api/v1/task-runs/:id/artifacts` — `run.task.read` 元数据。 */
export async function readTaskRunArtifacts(pool: Pool, req: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  const entry = ROUTE_SECURITY.taskRunArtifactRead;
  if (!(await authorizeRouteOrDeny(pool, entry, req, reply))) return;
  for (const key of ['include', 'view', 'raw', 'classification']) {
    if (queryString(req, key) === 'invalid') {
      await deny(pool, entry, req, reply, { status: 400, code: 'TASK_RUN_QUERY_INVALID', message: `${key} must be a string` });
      return;
    }
  }
  const classification = queryString(req, 'classification');
  if (classification && !ARTIFACT_CLASSIFICATIONS.includes(classification)) {
    await deny(pool, entry, req, reply, { status: 400, code: 'ARTIFACT_CLASSIFICATION_INVALID', message: 'classification is not a known value' });
    return;
  }
  const task = await visibleRun(pool, entry, req, reply, READ_ROLES, true, {
    status: 403,
    code: 'RUN_TASK_READ_DENIED',
    message: 'task run metadata is limited to the owner or an operator in this tenant',
  });
  if (!task) return;
  if (!(await requireDecision(pool, entry, req, reply, task.tenant_id))) return;
  if (wantsArtifactBytes(req)) {
    await deny(pool, entry, req, reply, {
      status: 403,
      code: 'RUN_ARTIFACT_BYTES_FORBIDDEN',
      message: 'run.task.read does not authorize artifact bytes or ref; run.artifact.read is not registered',
    });
    return;
  }
  if (sourceRevoked(task.status) || await grantRevoked(pool, task.id)) {
    await blockCandidatesForRevokedSource(pool, task.id, 'TASK_RUN_SOURCE_REVOKED');
    await deny(pool, entry, req, reply, {
      status: 409,
      code: 'TASK_RUN_SOURCE_REVOKED',
      message: 'task run source access is revoked',
    });
    return;
  }
  const args: unknown[] = [task.id];
  let sql = `SELECT run_id, digest, retention, classification
               FROM task_run_artifact WHERE run_id=$1`;
  if (classification) {
    args.push(classification);
    sql += ` AND classification=$${args.length}`;
  }
  sql += ' ORDER BY created_at ASC, digest ASC';
  const artifacts = (await pool.query(sql, args)).rows.map((row) => ({
    runId: row.run_id,
    digest: row.digest,
    retention: row.retention,
    classification: row.classification,
  }));
  const filterDigest = digestContent({
    action: RUN_TASK_READ_ACTION,
    taskRunId: task.id,
    tenantId: task.tenant_id,
    classification: classification ?? null,
    digests: artifacts.map((item) => item.digest),
  });
  const audited = await auditRouteAllow(pool, entry, req, {
    reason: 'TASK_RUN_ARTIFACT_METADATA_READ',
    resource: `task-run:${task.id}`,
    dataScope: { filterDigest, tenantId: task.tenant_id, artifactCount: artifacts.length },
  });
  if (!audited) {
    return reply.code(503).send({
      error: { code: 'AUDIT_UNAVAILABLE', message: 'authorization audit storage is unavailable; metadata was not returned' },
    });
  }
  return {
    taskRunId: task.id,
    tenantId: task.tenant_id,
    action: RUN_TASK_READ_ACTION,
    sourceAuthorized: true,
    rawContentReturned: false,
    refReturned: false,
    resultRead: false,
    artifactBytesAuthorized: false,
    contentEvidenceLevel: 'E0',
    filterDigest,
    artifacts,
  };
}

/** `POST /api/v1/task-runs/:id/source-revocation` — `run.task.control`。 */
export async function revokeTaskRunSource(pool: Pool, req: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  const entry = ROUTE_SECURITY.taskRunSourceRevoke;
  if (!(await authorizeRouteOrDeny(pool, entry, req, reply))) return;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (!reason || reason.length > 500) {
    await deny(pool, entry, req, reply, { status: 400, code: 'SOURCE_REVOCATION_REASON_INVALID', message: 'reason must be 1 to 500 characters' });
    return;
  }
  const task = await visibleRun(pool, entry, req, reply, CONTROL_ROLES, false, {
    status: 403,
    code: 'RUN_TASK_CONTROL_DENIED',
    message: 'source revocation is limited to an operator in this tenant',
  });
  if (!task) return;
  if (!(await requireDecision(pool, entry, req, reply, task.tenant_id))) return;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const locked = (await client.query('SELECT id, status FROM task_run WHERE id=$1 FOR UPDATE', [task.id])).rows[0];
    if (!locked) {
      await client.query('ROLLBACK');
      await deny(pool, entry, req, reply, { status: 404, code: 'RUN_NOT_FOUND', message: 'task run not found' });
      return;
    }
    const inserted = (await client.query(
      `INSERT INTO task_run_source_grant (run_id, status, revoked_at, revoked_reason)
       VALUES ($1, 'REVOKED', now(), $2)
       ON CONFLICT (run_id) DO NOTHING
       RETURNING run_id`,
      [task.id, reason],
    )).rows[0];
    const blockedCandidateIds = inserted
      ? await blockCandidatesForRevokedSource(client, task.id, 'TASK_RUN_SOURCE_REVOKED')
      : [];
    const statusAfter = (await client.query('SELECT status FROM task_run WHERE id=$1', [task.id])).rows[0]?.status;
    const audited = await auditRouteAllow(client, entry, req, {
      reason: 'TASK_RUN_SOURCE_REVOKED',
      resource: `task-run:${task.id}`,
      dataScope: { blockedCandidateIds, taskRunStatus: statusAfter, alreadyRevoked: !inserted },
    });
    if (!audited) {
      await client.query('ROLLBACK');
      return reply.code(503).send({
        error: { code: 'AUDIT_UNAVAILABLE', message: 'authorization audit storage is unavailable; revocation was not stored' },
      });
    }
    await client.query('COMMIT');
    return {
      taskRunId: task.id,
      action: RUN_TASK_CONTROL_ACTION,
      sourceStatus: 'REVOKED',
      taskRunStatus: statusAfter,
      taskRunStatusUnchanged: statusAfter === locked.status,
      blockedCandidateIds,
      alreadyRevoked: !inserted,
    };
  } catch {
    await client.query('ROLLBACK').catch(() => {});
    if (!reply.sent) {
      return reply.code(500).send({ error: { code: 'INTERNAL', message: 'source revocation failed' } });
    }
  } finally {
    client.release();
  }
}

export function registerTaskRunArtifactRoutes(app: FastifyInstance, pool: Pool): void {
  app.get('/api/v1/task-runs/:id/artifacts', (req, reply) => readTaskRunArtifacts(pool, req, reply));
  app.post('/api/v1/task-runs/:id/source-revocation', (req, reply) => revokeTaskRunSource(pool, req, reply));
}
