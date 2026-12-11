/**
 * P1-7 RIT 撤销（契约 §3.3）：两级撤销 + fail-closed。
 *
 *   1. 单 token：`jti` 写入 `runtime_identity_revocation`（含原因、撤销人、到期），PEP 每次校验；
 *   2. 整节点：`node.revocation_epoch + 1`，所有旧 epoch token 立即失效。
 *
 * 存储不可用 → 调用方必须 fail-closed（`AUTHORIZATION_UNAVAILABLE` 503），**不得**把查询异常
 * 当成「未撤销」放行。本模块只暴露查询/写入，不决定放行。
 *
 * 迁移：`migration-v59-phase2-runtime-identity.sql`（expand-only）。代码先于迁移部署时查询会报错，
 * 这是有意的 fail-closed；runbook 要求先迁移后切流量。
 */
import { RUNTIME_IDENTITY_ERROR_CODES as CODES, ritError } from './errors.js';

export interface RuntimeIdentityDb {
  query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }>;
}

export const RUNTIME_IDENTITY_REVOCATION_TABLE = 'runtime_identity_revocation';

/** 节点行（撤销/登记相关列；`revocation_epoch` 由 v59 增列，默认 1）。 */
export interface RuntimeIdentityNodeRow {
  id: string;
  tenant_id: string;
  enrollment_status: string | null;
  revocation_epoch: number | null;
  status: string | null;
}

const TERMINAL_NODE_STATUSES = Object.freeze(['revoked', 'retired', 'deleted', 'disabled', 'left']);

export async function loadRuntimeIdentityNode(db: RuntimeIdentityDb, nodeId: string): Promise<RuntimeIdentityNodeRow | null> {
  const { rows } = await db.query(
    'SELECT id, tenant_id, enrollment_status, revocation_epoch, status FROM node WHERE id=$1',
    [nodeId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: String(row.id),
    tenant_id: String(row.tenant_id),
    enrollment_status: row.enrollment_status === null || row.enrollment_status === undefined ? null : String(row.enrollment_status),
    revocation_epoch: row.revocation_epoch === null || row.revocation_epoch === undefined ? null : Number(row.revocation_epoch),
    status: row.status === null || row.status === undefined ? null : String(row.status),
  };
}

/**
 * 节点可用性（登记 + 未吊销）：`enrollment_status='enrolled'` 且 `status` 不在终态。
 * 未登记/已吊销 → `RUNTIME_NODE_NOT_ENROLLED`（403）；节点不存在同码（不泄漏存在性差异）。
 */
export function assertRuntimeIdentityNodeEnrolled(node: RuntimeIdentityNodeRow | null, nodeId: string): void {
  if (!node) {
    throw ritError(CODES.RUNTIME_NODE_NOT_ENROLLED, 'runtime node is not enrolled', { details: { nodeId } });
  }
  const enrollment = String(node.enrollment_status ?? '').trim().toLowerCase();
  if (enrollment !== 'enrolled') {
    throw ritError(CODES.RUNTIME_NODE_NOT_ENROLLED, 'runtime node is not enrolled', {
      details: { nodeId, enrollmentStatus: node.enrollment_status },
    });
  }
  const status = String(node.status ?? '').trim().toLowerCase();
  if (status && TERMINAL_NODE_STATUSES.includes(status)) {
    throw ritError(CODES.RUNTIME_NODE_NOT_ENROLLED, 'runtime node is revoked or retired', {
      details: { nodeId, status: node.status },
    });
  }
}

/** 节点当前撤销纪元（未设置历史行按契约默认 1）。 */
export function runtimeIdentityNodeEpoch(node: RuntimeIdentityNodeRow): number {
  const epoch = Number(node.revocation_epoch ?? 1);
  return Number.isInteger(epoch) && epoch >= 1 ? epoch : 1;
}

/** `jti` 是否在撤销黑名单（过期行也算已撤销；清理只影响存储体积，不改变结论）。 */
export async function isRuntimeIdentityJtiRevoked(db: RuntimeIdentityDb, jti: string): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT 1 FROM ${RUNTIME_IDENTITY_REVOCATION_TABLE} WHERE jti=$1 LIMIT 1`,
    [jti],
  );
  return rows.length > 0;
}

export interface RevokeRuntimeIdentityTokenInput {
  jti: string;
  tenantId: string;
  nodeId?: string | null;
  subject: string;
  reason: string;
  revokedBy: string;
  /** 原 token 的 exp（ISO 或 epoch 秒）；过期后可清理，但清理不改变已撤销事实。 */
  expiresAt: string | number;
}

export interface RevokeRuntimeIdentityTokenResult {
  jti: string;
  inserted: boolean;
  expiresAt: string;
}

/** 单 token 撤销：`ON CONFLICT (jti) DO NOTHING`（重复撤销幂等，不覆盖首次撤销人与原因）。 */
export async function revokeRuntimeIdentityToken(
  db: RuntimeIdentityDb,
  input: RevokeRuntimeIdentityTokenInput,
): Promise<RevokeRuntimeIdentityTokenResult> {
  const jti = String(input.jti ?? '').trim();
  if (!jti) throw ritError(CODES.RUNTIME_IDENTITY_INVALID, 'runtime identity revocation requires a jti');
  const expiresAt = typeof input.expiresAt === 'number'
    ? new Date(input.expiresAt * 1000).toISOString()
    : String(input.expiresAt ?? '');
  if (!expiresAt || Number.isNaN(Date.parse(expiresAt))) {
    throw ritError(CODES.RUNTIME_IDENTITY_INVALID, 'runtime identity revocation requires a valid expiresAt (original token exp)');
  }
  const result = await db.query(
    `INSERT INTO ${RUNTIME_IDENTITY_REVOCATION_TABLE}
       (jti, tenant_id, node_id, subject, reason, revoked_by, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (jti) DO NOTHING`,
    [jti, input.tenantId, input.nodeId ?? null, input.subject, input.reason, input.revokedBy, expiresAt],
  );
  const rawRowCount = (result as { rowCount?: number | null }).rowCount;
  const rowCount = typeof rawRowCount === 'number' ? rawRowCount : null;
  return { jti, inserted: rowCount === null ? true : rowCount > 0, expiresAt };
}

/** 整节点撤销：`revocation_epoch + 1`，返回新纪元；节点不存在返回 null。 */
export async function bumpRuntimeIdentityNodeEpoch(
  db: RuntimeIdentityDb,
  nodeId: string,
): Promise<number | null> {
  const { rows } = await db.query(
    'UPDATE node SET revocation_epoch=COALESCE(revocation_epoch,1)+1 WHERE id=$1 RETURNING revocation_epoch',
    [nodeId],
  );
  if (!rows[0]) return null;
  return Number(rows[0].revocation_epoch);
}

/** 清理已过期撤销记录（只删 `expires_at < now`；不改变未过期 token 的撤销结论）。 */
export async function pruneExpiredRuntimeIdentityRevocations(
  db: RuntimeIdentityDb,
  now: Date = new Date(),
): Promise<number> {
  const result = await db.query(
    `DELETE FROM ${RUNTIME_IDENTITY_REVOCATION_TABLE} WHERE expires_at < $1`,
    [now.toISOString()],
  );
  const rowCount = (result as { rowCount?: number | null }).rowCount;
  return typeof rowCount === 'number' ? rowCount : 0;
}
