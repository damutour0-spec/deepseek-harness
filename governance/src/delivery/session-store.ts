// DELIV S3.2/S3.3：会话（E-01）、SessionManifest（E-02）、SessionLease、Ready 证据（E-03）持久化与编排。
//
// 分工：
//   - 纯函数层（S3.1）：`./session-manifest.ts` / `./session-lease.ts` / `./ready-evidence.ts` 负责签名、
//     digest、不变量与 11 步校验；本文件只做权威数据装配、事务、幂等与状态机落库。
//   - 上游权威源：MKT `grantSnapshotForSession`、FLT `getDshResourceSnapshot`/`getDshResourceTrustedKey`、
//     T4-ASSET `getActiveReleaseManifest`。请求体只作参考，不得冒充 Grant/资源（impl-review §5 P0-1/2）。
//   - 表：`market_session` / `market_session_manifest` / `market_lease` / `market_ready_evidence`
//     （`governance/db/migration-v32-deliv-session.sql`，纯增量）。
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { digestContent } from '../compiler.js';
import { getActiveReleaseManifest } from '../asset-production.js';
import {
  assertOrgPositions,
  grantSnapshotForSession,
  isGrantFailure,
  type GrantSessionSnapshot,
} from '../market/grant.js';
// P1-6 / 契约 §2.6：S2 检查点（market.subscription.required，默认 false）。
import { assertSubscriptionForSession } from '../market/subscription.js';
import {
  getDshResourceSnapshot,
  getDshResourceTrustedKey,
} from '../flt-dsh-resource.js';
import { buildSessionManifest, type UsageGrantSnapshot } from './session-manifest.js';
import { getNodeCapabilitiesForResource } from './node-capabilities.js';
import { extractOntologyLoads, persistOntologyLoads } from './ontology-load-report.js';
import { validateReadyEvidence, type ReadyEvidenceValidation } from './ready-evidence.js';
import {
  fail,
  loadDeliverySigningConfig,
  loadReleaseTrustedKeys,
  type TrustedKey,
} from './schema.js';

type Queryable = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

export const SESSION_STATUSES = Object.freeze([
  'SESSION_CREATING', 'MANIFEST_READY', 'LOADING', 'READY', 'DEGRADED_READY', 'LOAD_FAILED',
  'ACTIVE', 'TERMINATION_REQUESTED', 'TERMINATING', 'TERMINATED', 'OFFLINE_HALTED',
] as const);

/** E-02 可发现/可装载的会话状态；TERMINATED 等终态不再下发 Manifest。 */
export const PENDING_SESSION_STATUSES = Object.freeze(['MANIFEST_READY', 'LOADING', 'LOAD_FAILED'] as const);

export type SessionView = {
  sessionId: string;
  tenantId: string;
  status: string;
  principalUserId: string;
  orgPositionId: string;
  listingId: string | null;
  grantId: string;
  releaseId: string;
  releaseManifestId: string;
  releaseManifestDigest: string;
  resolvedVersion: Record<string, any>;
  runtimeRequirements: Record<string, any>;
  resourceId: string;
  resourceTenantId: string;
  attestationDigest: string;
  purpose: string;
  sessionManifestId: string;
  manifestDigest: string;
  leaseId: string;
  revocationEpoch: number;
  evidenceSummary: Record<string, any> | null;
  expiresAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

export type SessionWithManifest = {
  session: SessionView;
  manifest: Record<string, any>;
  manifestRow: Record<string, any>;
  lease: Record<string, any>;
  leaseRow: Record<string, any>;
};

export type CreateSessionInput = {
  tenantId: string;
  principalUserId: string;
  orgPositionId: string;
  listingId: string | null;
  grantId: string;
  purpose: string;
  requestedReleaseId: string | null;
  dataScopeRequests: string[];
  resourceId: string;
  idempotencyKey: string;
  requestDigest: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
};

export type CreateSessionResult = { session: SessionView; replay: boolean };

export type SubmitReadyInput = {
  sessionId: string;
  evidence: Record<string, any>;
  idempotencyKey: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
  readyTimeoutSeconds?: number;
  allowDegradedReady?: boolean;
};

export type SubmitReadyResult = {
  ok: boolean;
  replay: boolean;
  status: string | null;
  lease: Record<string, any> | null;
  sessionStatus: string;
  validation: ReadyEvidenceValidation | null;
};

export type ListSessionsInput = {
  tenantId: string;
  resourceId: string;
  statuses?: string[];
  limit?: number;
  now?: Date;
};

function isoOf(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function asObject(value: unknown): Record<string, any> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : null;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function mapSessionRow(row: Record<string, any>): SessionView {
  return {
    sessionId: row.session_id,
    tenantId: row.tenant_id,
    status: row.status,
    principalUserId: row.principal_user_id,
    orgPositionId: row.org_position_id,
    listingId: row.listing_id ?? null,
    grantId: row.grant_id,
    releaseId: row.release_id,
    releaseManifestId: row.release_manifest_id,
    releaseManifestDigest: row.release_manifest_digest,
    resolvedVersion: asObject(row.resolved_version) ?? {},
    runtimeRequirements: asObject(row.runtime_requirements) ?? {},
    resourceId: row.resource_id,
    resourceTenantId: row.resource_tenant_id,
    attestationDigest: row.attestation_digest,
    purpose: row.purpose,
    sessionManifestId: row.session_manifest_id,
    manifestDigest: row.manifest_digest,
    leaseId: row.lease_id,
    revocationEpoch: Number(row.revocation_epoch ?? 1),
    evidenceSummary: asObject(row.evidence_summary),
    expiresAt: isoOf(row.expires_at),
    createdAt: isoOf(row.created_at),
    updatedAt: isoOf(row.updated_at),
  };
}

export async function loadSession(db: Queryable, sessionId: string): Promise<SessionView | null> {
  const { rows } = await db.query('SELECT * FROM market_session WHERE session_id=$1', [sessionId]);
  return rows[0] ? mapSessionRow(rows[0]) : null;
}

async function loadSessionByKey(db: Queryable, tenantId: string, idempotencyKey: string): Promise<Record<string, any> | null> {
  const { rows } = await db.query(
    'SELECT * FROM market_session WHERE tenant_id=$1 AND idempotency_key=$2',
    [tenantId, idempotencyKey],
  );
  return rows[0] ?? null;
}

function replayOrConflict(row: Record<string, any>, requestDigest: string): CreateSessionResult {
  if (String(row.create_request_digest) !== requestDigest) {
    fail(409, 'IDEMPOTENT_CONFLICT', 'Idempotency-Key was already used with a different E-01 payload');
  }
  return { session: mapSessionRow(row), replay: true };
}

function effectiveGrant(grant: GrantSessionSnapshot, dataScopeRequests: string[]): UsageGrantSnapshot {
  const requested = [...new Set(dataScopeRequests.map((scope) => String(scope).trim()).filter(Boolean))];
  if (!requested.length) return grant as UsageGrantSnapshot;
  const allowed = new Set((grant.allowedCapabilities?.dataScopes ?? []).map(String));
  const escalation = requested.filter((scope) => !allowed.has(scope));
  if (escalation.length) {
    fail(409, 'SES_DATASCOPE_ESCALATION', 'dataScopeRequests must only narrow the Grant; escalation is forbidden', { escalation });
  }
  return {
    ...(grant as UsageGrantSnapshot),
    allowedCapabilities: { ...(grant.allowedCapabilities ?? {}), dataScopes: requested },
  };
}

/**
 * E-01 授权绑定校验（T2，li 2026-11-19 决策）。
 *
 * DSH 以「用户身份」申请会话；服务端必须证明该用户有权使用该资源，
 * 不能依赖前端固定 resourceId。响应全部 fail-closed。
 *
 * 已知边界：一期没有「用户 ↔ 岗位」关系模型，用户对岗位的使用权仍只由
 * grant 的岗位集与组织投影判定（见 createSession 既有校验）；本函数只补
 * 「用户 ∈ 租户」与「资源归属该用户」两项。
 */
export async function assertPrincipalMayUseResource(
  db: Queryable,
  input: {
    tenantId: string;
    principalUserId: string;
    resource: { resourceId: string; tenantId: string; ownerUserId: string | null };
  },
): Promise<void> {
  const { tenantId, principalUserId, resource } = input;
  if (!principalUserId) {
    fail(403, 'SES_PRINCIPAL_REQUIRED', 'a human principal is required to create a session');
  }
  if (resource.tenantId !== tenantId) {
    fail(403, 'SES_TENANT_BINDING_MISMATCH', 'DSHResource tenant binding does not match the session tenant');
  }
  const membership = await db.query(
    `SELECT u.status FROM user_tenants ut JOIN users u ON u.id = ut.user_id
      WHERE ut.user_id = $1 AND ut.tenant_id = $2`,
    [principalUserId, tenantId],
  );
  if (!membership.rows[0] || String(membership.rows[0].status) !== 'active') {
    fail(403, 'SES_PRINCIPAL_TENANT_DENIED', 'the requesting user is not an active member of this tenant');
  }
  if (!resource.ownerUserId) {
    fail(403, 'SES_RESOURCE_OWNER_REQUIRED', 'DSHResource has no owner; shared resources are not supported yet (fail-closed)');
  }
  if (resource.ownerUserId !== principalUserId) {
    fail(403, 'SES_RESOURCE_NOT_BOUND_TO_PRINCIPAL', 'the requesting user does not own this DSHResource');
  }
}

/**
 * E-01 创建会话（唯一入口 `POST /api/v1/market/sessions`，OQ-PD-DLV-16）。
 *
 * 同步完成：Grant/岗位/Release/资源校验 → SessionManifest+Lease 签发 → 会话/Manifest/Lease 落库。
 * 幂等：同键同载荷返回首个 sessionId；同键异载荷 409 `IDEMPOTENT_CONFLICT`。
 * RUN Task 绑定（F2 第 3 步）不在本切片，响应 `taskId=null`（见交付报告 NOT RUN）。
 */
export async function createSession(pool: Pool, input: CreateSessionInput): Promise<CreateSessionResult> {
  const env = input.env ?? process.env;
  const now = input.now ?? new Date();
  const existing = await loadSessionByKey(pool, input.tenantId, input.idempotencyKey);
  if (existing) return replayOrConflict(existing, input.requestDigest);

  let grant: GrantSessionSnapshot;
  try {
    grant = await grantSnapshotForSession(pool, { tenantId: input.tenantId, grantId: input.grantId, now });
  } catch (error) {
    if (isGrantFailure(error)) throw error;
    throw error;
  }
  // P1-3c：Grant 第五维 knowledge 由 MKT `grantSnapshotForSession` 原生投影（`allowedCapabilities.knowledge`），
  // DELIV 不再二次只读补齐（原 `attachGrantKnowledgeCapabilities` 调用已移除，见 delivery/grant-knowledge.ts 头注释）。
  // 无 knowledge 的历史 Grant 快照形状不变。

  const grantPositions = grant.subject?.orgPositionIds ?? [];
  if (!grantPositions.includes(input.orgPositionId)) {
    fail(403, 'SES_POSITION_NOT_IN_GRANT', 'orgPositionId is not in the Grant subject position set');
  }
  try {
    await assertOrgPositions(pool, input.tenantId, [input.orgPositionId]);
  } catch (error) {
    if (isGrantFailure(error)) {
      fail(403, 'SES_ORG_POSITION_INVALID', 'orgPositionId must be ACTIVE in the tenant org-position projection', error.details);
    }
    throw error;
  }

  if (input.requestedReleaseId && input.requestedReleaseId !== grant.releaseId) {
    fail(409, 'GRANT_VERSION_MISMATCH', `requestedReleaseId ${input.requestedReleaseId} is not the Grant-pinned release ${grant.releaseId} (DD-24)`);
  }

  // P1-6 S2 检查点（契约 §2.6 / ADR-0017 决策 5；顺序：身份 → Grant → **Subscription** → Release → PDP）：
  //   生效开关 = 租户覆盖（tenant_config，D3/ADR-0022）> 全局 env `MARKET_SUBSCRIPTION_REQUIRED` > 默认 false；
  //   false（且无租户覆盖 true）→ 只做一次 tenant_config 主键查询，不查订阅表，P0 语义不变；
  //   true → 该 Grant 必须存在 ACTIVE 且在窗口内的 Subscription，否则 403
  //   SESSION_SUBSCRIPTION_REQUIRED / SESSION_SUBSCRIPTION_INACTIVE（fail-closed）。
  // Subscription 不授予能力：通过本检查点后仍要过 Release/Manifest/PDP 与 Grant 能力集合。
  await assertSubscriptionForSession(pool, { tenantId: input.tenantId, grantId: input.grantId, now, env });

  const releaseEnvelope = await getActiveReleaseManifest(pool, grant.releaseId);
  if (!releaseEnvelope?.manifest) {
    fail(409, 'SES_RELEASE_NOT_AVAILABLE', `release ${grant.releaseId} has no ACTIVE ReleaseManifest`);
  }
  const releaseManifest = releaseEnvelope.manifest as Record<string, any>;
  if (releaseManifest.tenantId !== input.tenantId) {
    fail(403, 'SES_RELEASE_TENANT_MISMATCH', 'ReleaseManifest tenant does not match the session tenant');
  }

  const trustedKeys: TrustedKey[] = loadReleaseTrustedKeys(env);
  if (!trustedKeys.length) {
    fail(503, 'DELIV_RELEASE_TRUST_MISSING', 'ReleaseManifest trust store is not configured (INV-06 fail-closed)');
  }

  const resource = await getDshResourceSnapshot(pool, {
    tenantId: input.tenantId,
    resourceId: input.resourceId,
    now,
  });
  if (!resource) {
    fail(403, 'SHR_RESOURCE_NOT_REGISTERED', 'DSHResource is not registered for this tenant (or belongs to another tenant)');
  }

  // C-A epoch hotfix：RIT 的 revocationEpoch 来自节点当前 revocation_epoch；
  // SessionManifest/Lease/Session 必须使用同一节点 epoch，否则 QMS/工具门会以
  // RUNTIME_IDENTITY_EPOCH_STALE 拒绝（B-1 轮换 epoch=2 后 manifest 仍默认 1）。
  const epochRows = await pool.query(
    `SELECT n.revocation_epoch FROM flt_dsh_resource r
       JOIN node n ON n.id = r.node_id
      WHERE r.resource_id=$1 AND r.tenant_id=$2`,
    [input.resourceId, input.tenantId],
  );
  const revocationEpoch = Number(epochRows.rows[0]?.revocation_epoch ?? 1);

  // T2：用户身份只能「申请」，必须经服务端授权绑定后才签发 Manifest。
  await assertPrincipalMayUseResource(pool, {
    tenantId: input.tenantId,
    principalUserId: input.principalUserId,
    resource,
  });

  const signing = loadDeliverySigningConfig('session-manifest', env);
  const leaseSigning = loadDeliverySigningConfig('session-lease', env);
  // P0-5b：ONTOLOGY 下发按节点 capability 判定（资源→FLT 权威 node 映射）。
  // 资源/节点未知 → null（回退 EAAGP_ONTOLOGY_DELIVERY 既有开关）；已上报但未声明 → 不下发。
  const nodeCapabilities = await getNodeCapabilitiesForResource(pool, {
    tenantId: input.tenantId,
    resourceId: input.resourceId,
  });
  const built = buildSessionManifest({
    principal: { userId: input.principalUserId, orgPositionIds: [input.orgPositionId] },
    grant: effectiveGrant(grant, input.dataScopeRequests),
    resource,
    releaseManifest,
    releaseTrustedKeys: trustedKeys,
    policyVersion: releaseManifest.policyRef?.policyVersion ?? undefined,
    nodeCapabilities,
    now,
    signing,
    leaseSigning,
    revocationEpoch,
  });

  const manifest = built.manifest;
  const sessionId = String(manifest.sessionId);
  const sessionManifestId = String(manifest.sessionManifestId);
  const lease = built.lease;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const raced = await client.query(
      'SELECT * FROM market_session WHERE tenant_id=$1 AND idempotency_key=$2 FOR UPDATE',
      [input.tenantId, input.idempotencyKey],
    );
    if (raced.rows[0]) {
      const replay = replayOrConflict(raced.rows[0], input.requestDigest);
      await client.query('COMMIT');
      return replay;
    }

    await client.query(
      `INSERT INTO market_session
         (session_id,tenant_id,status,principal_user_id,org_position_id,listing_id,grant_id,release_id,
          release_manifest_id,release_manifest_digest,resolved_version,runtime_requirements,resource_id,
          resource_tenant_id,attestation_digest,purpose,idempotency_key,create_request_digest,
          session_manifest_id,manifest_digest,lease_id,revocation_epoch,expires_at,created_at,updated_at)
       VALUES ($1,$2,'MANIFEST_READY',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$2,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$22)`,
      [
        sessionId, input.tenantId, input.principalUserId, input.orgPositionId, input.listingId, input.grantId,
        grant.releaseId, String(manifest.releaseManifestId ?? ''), String(manifest.releaseManifestDigest ?? ''),
        JSON.stringify(built.resolvedVersion), JSON.stringify(manifest.runtimeRequirements ?? releaseManifest.runtimeRequirements ?? {}),
        input.resourceId, String(manifest.resource?.attestationDigest ?? ''), input.purpose, input.idempotencyKey,
        input.requestDigest, sessionManifestId, built.contentDigest, lease.leaseId,
        Number(manifest.revocationEpoch ?? 1), built.lease.expiresAt, now,
      ],
    );

    await client.query(
      `INSERT INTO market_session_manifest
         (session_manifest_id,tenant_id,session_id,digest,schema_version,status,manifest,signing_key_id,issued_at,created_at)
       VALUES ($1,$2,$3,$4,$5,'ACTIVE',$6,$7,$8,$8)`,
      [
        sessionManifestId, input.tenantId, sessionId, built.contentDigest, String(manifest.schemaVersion),
        JSON.stringify(manifest), signing.keyId, String(manifest.createdAt),
      ],
    );

    await client.query(
      `INSERT INTO market_lease
         (lease_id,tenant_id,session_id,session_manifest_digest,resource_id,sequence,nonce,status,revocation_epoch,
          ttl_seconds,issued_at,expires_at,renew_after,signing_key_id,lease,created_at,updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'ISSUED',$8,$9,$10,$11,$12,$13,$14,$10,$10)`,
      [
        lease.leaseId, input.tenantId, sessionId, built.contentDigest, input.resourceId, lease.sequence, lease.nonce,
        lease.revocationEpoch, lease.ttlSeconds, lease.issuedAt, lease.expiresAt, lease.renewAfter, leaseSigning.keyId,
        JSON.stringify(lease),
      ],
    );

    await client.query('COMMIT');
  } catch (error: any) {
    await client.query('ROLLBACK').catch(() => {});
    if (error?.code === '23505') {
      const raced = await loadSessionByKey(pool, input.tenantId, input.idempotencyKey);
      if (raced) return replayOrConflict(raced, input.requestDigest);
    }
    throw error;
  } finally {
    client.release();
  }

  const created = await loadSessionByKey(pool, input.tenantId, input.idempotencyKey);
  if (!created) fail(500, 'SESSION_CREATE_LOST', 'session row disappeared after commit');
  return { session: mapSessionRow(created), replay: false };
}

export async function getSessionWithManifest(db: Queryable, sessionId: string): Promise<SessionWithManifest | null> {
  const sessionRow = (await db.query('SELECT * FROM market_session WHERE session_id=$1', [sessionId])).rows[0];
  if (!sessionRow) return null;
  const manifestRow = (await db.query(
    "SELECT * FROM market_session_manifest WHERE session_id=$1 AND status='ACTIVE' ORDER BY created_at DESC LIMIT 1",
    [sessionId],
  )).rows[0];
  if (!manifestRow) return null;
  const leaseRow = (await db.query(
    'SELECT * FROM market_lease WHERE session_id=$1 AND session_manifest_digest=$2 ORDER BY sequence DESC LIMIT 1',
    [sessionId, manifestRow.digest],
  )).rows[0];
  if (!leaseRow) return null;
  return {
    session: mapSessionRow(sessionRow),
    manifest: asObject(manifestRow.manifest) ?? {},
    manifestRow,
    lease: asObject(leaseRow.lease) ?? {},
    leaseRow,
  };
}

/** E-02：资源首次取 Manifest → MANIFEST_READY→LOADING（契约 §3 状态机）。返回是否发生迁移。 */
export async function markSessionLoading(db: Queryable, sessionId: string): Promise<boolean> {
  const result = await db.query(
    "UPDATE market_session SET status='LOADING', updated_at=now() WHERE session_id=$1 AND status='MANIFEST_READY'",
    [sessionId],
  );
  return Boolean((result as any).rowCount);
}

export async function listSessionsForResource(db: Queryable, input: ListSessionsInput): Promise<SessionView[]> {
  const statuses = input.statuses?.length ? input.statuses : [...PENDING_SESSION_STATUSES];
  const invalid = statuses.filter((status) => !(SESSION_STATUSES as readonly string[]).includes(status));
  if (invalid.length) fail(400, 'SESSION_STATUS_INVALID', `unknown session status filter: ${invalid.join(',')}`);
  const limit = Math.min(Math.max(Number(input.limit ?? 50), 1), 200);
  const now = input.now ?? new Date();
  const { rows } = await db.query(
    `SELECT * FROM market_session
      WHERE tenant_id=$1 AND resource_id=$2 AND status = ANY($3::text[])
        AND (expires_at IS NULL OR expires_at > $4)
      ORDER BY created_at ASC LIMIT $5`,
    [input.tenantId, input.resourceId, statuses, now, limit],
  );
  return rows.map(mapSessionRow);
}

async function loadGrantForReady(
  db: Queryable,
  tenantId: string,
  grantId: string,
  now: Date,
): Promise<UsageGrantSnapshot | null> {
  try {
    return await grantSnapshotForSession(db, { tenantId, grantId, now });
  } catch (error) {
    if (!isGrantFailure(error)) throw error;
    const status = error.code === 'GRANT_REVOKED' ? 'REVOKED'
      : error.code === 'GRANT_EXPIRED' ? 'EXPIRED'
        : 'UNKNOWN';
    return {
      grantId,
      tenantId,
      status,
      subject: { orgPositionIds: [] },
      releaseId: '',
      releaseContentDigest: '',
      allowedCapabilities: {},
      expiresAt: null,
      revision: 0,
    };
  }
}

function replayReady(
  row: Record<string, any>,
  sessionRow: Record<string, any>,
  lease: Record<string, any> | null,
): SubmitReadyResult {
  const failed = String(row.status) === 'FAILED';
  const validation: ReadyEvidenceValidation = {
    ok: !failed,
    status: (row.status as ReadyEvidenceValidation['status']) ?? (failed ? 'FAILED' : 'READY'),
    computedResult: row.computed_result ?? 'FAILED',
    declaredResult: row.declared_result ?? null,
    errorCode: row.error_code ?? null,
    steps: Array.isArray(row.steps) ? row.steps : [],
    ...(lease ? { lease: lease as any } : {}),
  };
  return {
    ok: !failed,
    replay: true,
    status: failed ? null : String(row.status),
    lease: failed ? null : lease,
    sessionStatus: String(sessionRow.status),
    validation,
  };
}

/**
 * E-03 接收签名 Ready 证据。
 *
 * 事务内串行化同一 session（`FOR UPDATE`），保证撤销/并发 Ready 收敛；Ready 校验通过后
 * Lease ISSUED→ACTIVE 与证据写入同事务提交。幂等键为客户端 `Idempotency-Key`
 * （节点侧按 `(sessionId, manifestDigest, nonce)` 派生）；同键返回首次结果。
 */
export async function submitReady(pool: Pool, input: SubmitReadyInput): Promise<SubmitReadyResult> {
  const env = input.env ?? process.env;
  const evidence = asObject(input.evidence);
  if (!evidence) fail(422, 'READY_INVALID', 'Ready evidence body must be a JSON object');
  const client: PoolClient = await pool.connect();
  try {
    await client.query('BEGIN');
    const sessionRow = (await client.query(
      'SELECT * FROM market_session WHERE session_id=$1 FOR UPDATE',
      [input.sessionId],
    )).rows[0];
    if (!sessionRow) fail(404, 'SESSION_NOT_FOUND', 'session not found');
    const manifestRow = (await client.query(
      "SELECT * FROM market_session_manifest WHERE session_id=$1 AND status='ACTIVE' ORDER BY created_at DESC LIMIT 1",
      [input.sessionId],
    )).rows[0];
    if (!manifestRow) fail(409, 'SESSION_MANIFEST_MISSING', 'session has no ACTIVE SessionManifest');
    const leaseRow = (await client.query(
      `SELECT * FROM market_lease
        WHERE session_id=$1 AND session_manifest_digest=$2
        ORDER BY sequence DESC LIMIT 1 FOR UPDATE`,
      [input.sessionId, manifestRow.digest],
    )).rows[0];
    if (!leaseRow) fail(409, 'SESSION_LEASE_MISSING', 'session has no issued SessionLease');

    const nonce = String(asObject(evidence.lease)?.nonce ?? '');
    const evidenceManifestDigest = String(evidence.sessionManifestDigest ?? '');
    const existing = (await client.query(
      'SELECT * FROM market_ready_evidence WHERE tenant_id=$1 AND session_id=$2 AND idempotency_key=$3',
      [sessionRow.tenant_id, input.sessionId, input.idempotencyKey],
    )).rows[0];
    if (existing) {
      // 幂等键已经绑定一次 Ready 尝试；只有同一 nonce/manifest 才允许返回首次结果。
      if (String(existing.nonce) !== nonce || String(existing.session_manifest_digest) !== evidenceManifestDigest) {
        fail(409, 'IDEMPOTENT_CONFLICT', 'Idempotency-Key was reused for a different Ready evidence (nonce/manifest)');
      }
      const replayLease = existing.status === 'FAILED'
        ? null
        : asObject((await client.query('SELECT lease FROM market_lease WHERE lease_id=$1', [existing.lease_id])).rows[0]?.lease);
      const replay = replayReady(existing, sessionRow, replayLease);
      await client.query('COMMIT');
      return replay;
    }

    const now = input.now ?? new Date();
    const usedNonces = (await client.query(
      "SELECT nonce FROM market_ready_evidence WHERE session_id=$1 AND status IN ('READY','DEGRADED_READY')",
      [input.sessionId],
    )).rows.map((row: any) => String(row.nonce)).filter(Boolean);

    const resource = await getDshResourceSnapshot(client, {
      tenantId: sessionRow.tenant_id,
      resourceId: sessionRow.resource_id,
      now,
    });
    const trustedKey = await getDshResourceTrustedKey(client, {
      tenantId: sessionRow.tenant_id,
      resourceId: sessionRow.resource_id,
    });
    const grant = await loadGrantForReady(client, sessionRow.tenant_id, sessionRow.grant_id, now);
    const leaseSigning = loadDeliverySigningConfig('session-lease', env);

    const validation = validateReadyEvidence({
      evidence,
      session: {
        sessionId: sessionRow.session_id,
        tenantId: sessionRow.tenant_id,
        status: sessionRow.status,
        sessionManifestDigest: sessionRow.manifest_digest,
        revocationEpoch: Number(sessionRow.revocation_epoch ?? 1),
        lease: leaseRow.lease as any,
      },
      manifest: asObject(manifestRow.manifest) ?? {},
      resource: resource ?? null,
      grant,
      trustedKeys: trustedKey ? [trustedKey] : [],
      manifestStatus: manifestRow.status === 'SUPERSEDED' ? 'SUPERSEDED' : 'ACTIVE',
      now,
      usedNonces,
      readyTimeoutSeconds: input.readyTimeoutSeconds,
      runtimeRequirements: asObject(sessionRow.runtime_requirements),
      allowDegradedReady: input.allowDegradedReady,
      signing: leaseSigning,
    });

    const evidenceDigest = digestContent(evidence);
    const evidenceRowId = `mrev.${Date.now()}.${randomUUID().slice(0, 8)}`;
    const clientEvidenceId = nonEmptyString(evidence.readyEvidenceId);
    // 失败只把"装载中"的会话置 LOAD_FAILED；已 READY/终态的会话不得因重放被降级或覆盖证据摘要。
    const openSession = ['MANIFEST_READY', 'LOADING', 'LOAD_FAILED'].includes(String(sessionRow.status));
    const sessionStatus = validation.ok
      ? (validation.status === 'DEGRADED_READY' ? 'DEGRADED_READY' : 'READY')
      : (openSession ? 'LOAD_FAILED' : String(sessionRow.status));
    const activeLease = validation.ok && validation.lease ? validation.lease : null;

    if (activeLease) {
      await client.query(
        "UPDATE market_lease SET status='ACTIVE', lease=$2, signing_key_id=$3, updated_at=now() WHERE lease_id=$1 AND status='ISSUED'",
        [leaseRow.lease_id, JSON.stringify(activeLease), activeLease.signingKeyId],
      );
    }

    await client.query(
      `INSERT INTO market_ready_evidence
         (evidence_row_id,client_evidence_id,tenant_id,session_id,session_manifest_id,session_manifest_digest,lease_id,nonce,
          idempotency_key,request_digest,evidence_digest,status,declared_result,computed_result,error_code,
          steps,evidence,received_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
      [
        evidenceRowId, clientEvidenceId, sessionRow.tenant_id, input.sessionId, manifestRow.session_manifest_id, manifestRow.digest,
        leaseRow.lease_id, nonce, input.idempotencyKey, evidenceDigest, evidenceDigest, validation.status,
        validation.declaredResult, validation.computedResult, validation.errorCode,
        JSON.stringify(validation.steps), JSON.stringify(evidence), now,
      ],
    );

    if (validation.ok || openSession) {
      await client.query(
        'UPDATE market_session SET status=$2, evidence_summary=$3, updated_at=now() WHERE session_id=$1',
        [
          input.sessionId, sessionStatus,
          JSON.stringify({
            evidenceRowId,
            clientEvidenceId,
            status: validation.status,
            errorCode: validation.errorCode,
            declaredResult: validation.declaredResult,
            computedResult: validation.computedResult,
            nonce,
            receivedAt: now.toISOString(),
          }),
        ],
      );
    }

    // P0-4：Ready 通过后在同一事务内持久化 loadReport 的 ONTOLOGY 装载事实
    // （version/digest/schemaVersion）。失败 → 整笔 Ready 回滚（不产生“已 ACTIVE 但无装载证据”）。
    if (validation.ok) {
      const ontologyLoads = extractOntologyLoads({
        manifest: asObject(manifestRow.manifest) ?? {},
        evidence,
      });
      if (ontologyLoads.length) {
        await persistOntologyLoads(client, {
          tenantId: sessionRow.tenant_id,
          sessionId: input.sessionId,
          sessionManifestId: manifestRow.session_manifest_id,
          sessionManifestDigest: String(manifestRow.digest),
          evidenceRowId,
          loads: ontologyLoads,
          now,
        });
      }
    }

    await client.query('COMMIT');
    return {
      ok: validation.ok,
      replay: false,
      status: validation.ok ? validation.status : null,
      lease: activeLease as unknown as Record<string, any> | null,
      sessionStatus,
      validation,
    };
  } catch (error: any) {
    await client.query('ROLLBACK').catch(() => {});
    if (error?.code === '23505') {
      fail(409, 'READY_NONCE_REPLAYED', 'ready evidence nonce was already used for this session');
    }
    throw error;
  } finally {
    client.release();
  }
}
