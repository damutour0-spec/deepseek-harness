// GAPC-P0-05 可复用测试夹具（供 P0-06 / P0-07 / ACX-B-M3 复用；**仅测试**，不是生产装配）。
//
// 夹具只构造：
//   - 权威 `market_grant` 行（含 ACTIVE/EXPIRED/DRAFT/跨租户变体）；
//   - 模拟 C 撤权事务结果的 SQL 写入 helper（`status=REVOKED`、`revocation_epoch+1`、`revision+1`）；
//   - 进程内 `runtimeActor` 投影（服务端 RIT/会话字段形状，非真实 RIT 签名）。
//
// 边界：B 代码自身不写 `market_grant`；`revokeGrantFixture` 只在测试 DB 上模拟 C 的写结果，
// 不代表 C 的实现已改。样本不是生产验收，不冒充真实签名/真实发布。
import { randomUUID } from 'node:crypto';

export const P005_FIXTURE_SCHEMA = 'eaagp.p0-05-fixture/v1';
export const P005_TENANT = 'tenant-p005';
export const P005_GRANT_ID = 'agr.p005.active';
export const P005_EXPIRED_GRANT_ID = 'agr.p005.expired';
export const P005_DRAFT_GRANT_ID = 'agr.p005.draft';
export const P005_OTHER_TENANT_GRANT_ID = 'agr.p005.other-tenant';

const D = (c) => `sha256:${c.repeat(64)}`;

/** 默认能力清单（与 QMS/ERP 工具门测试通用的五维对象形态；可覆盖）。 */
export const P005_DEFAULT_CAPABILITIES = Object.freeze({
  skills: [],
  tools: [{ toolId: 'tool.erp', version: '1.0.0', schemaDigest: null, executionMode: 'GATEWAY' }],
  contexts: [],
  dataScopes: ['ERP-READ'],
});

/**
 * 构造一条权威 `market_grant` 行（与 `migration-v31-market-grant.sql` 列同形）。
 * 默认：`grant_id=agr.p005.active` / `tenant_id=tenant-p005` / ACTIVE / epoch=1 / revision=1 / 有效期 ±1h。
 */
export function grantAuthorityRow(overrides = {}) {
  const now = Date.now();
  const grantId = overrides.grant_id ?? P005_GRANT_ID;
  return {
    grant_id: grantId,
    tenant_id: P005_TENANT,
    status: 'ACTIVE',
    subject_type: 'ORG_POSITION',
    subject_json: { orgPositionIds: ['pos.p005'] },
    subject_digest: D('1'),
    listing_id: 'lst.p005',
    revision_no: '1',
    revision_digest: D('2'),
    role_package_id: 'rpkg.p005',
    package_digest: D('3'),
    release_id: 'rel.p005',
    release_content_digest: D('4'),
    allowed_capabilities: P005_DEFAULT_CAPABILITIES,
    capability_digest: D('5'),
    environment_constraints: {},
    requested_by: { userId: 'u.requester' },
    purpose: 'P0-05 fixture',
    idempotency_key: `${grantId}-idem-${randomUUID().slice(0, 8)}`,
    create_request_digest: D('6'),
    approval_id: `${grantId}-approval`,
    approval_payload_hash: D('7'),
    effective_at: new Date(now - 3600_000).toISOString(),
    expires_at: new Date(now + 3600_000).toISOString(),
    revoked_at: null,
    revoked_by: null,
    revoke_reason: null,
    revocation_epoch: 1,
    revision: 1,
    ...overrides,
  };
}

/** 在测试 DB 上插入一条 Grant 夹具行（真实 `market_grant` 表；调用方先跑全量迁移）。 */
export async function insertGrantRow(client, overrides = {}) {
  const r = grantAuthorityRow(overrides);
  await client.query(
    `INSERT INTO market_grant
       (grant_id, tenant_id, status, subject_type, subject_json, subject_digest, listing_id, revision_no, revision_digest,
        role_package_id, package_digest, release_id, release_content_digest, allowed_capabilities, capability_digest,
        environment_constraints, requested_by, purpose, idempotency_key, create_request_digest, approval_id, approval_payload_hash,
        effective_at, expires_at, revoked_at, revoked_by, revoke_reason, revocation_epoch, revision)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16::jsonb,$17::jsonb,$18,$19,$20,$21,$22,
             $23,$24,$25,$26,$27,$28,$29)`,
    [
      r.grant_id, r.tenant_id, r.status, r.subject_type, JSON.stringify(r.subject_json), r.subject_digest,
      r.listing_id, r.revision_no, r.revision_digest, r.role_package_id, r.package_digest,
      r.release_id, r.release_content_digest, JSON.stringify(r.allowed_capabilities), r.capability_digest,
      JSON.stringify(r.environment_constraints), JSON.stringify(r.requested_by), r.purpose,
      r.idempotency_key, r.create_request_digest, r.approval_id, r.approval_payload_hash,
      r.effective_at, r.expires_at, r.revoked_at, r.revoked_by, r.revoke_reason, r.revocation_epoch, r.revision,
    ],
  );
  return r;
}

/**
 * 仅测试夹具：模拟 C 撤权事务写入 `market_grant` 的结果（不写 session/lease/task_run）。
 * 返回 `{status:'REVOKED', revocation_epoch, revision}`；Grant 非 ACTIVE 时返回 null。
 * B 代码不调用本函数；真实撤权由 C `market/grant.ts` 负责（本卡不改 C 写路径）。
 */
export async function revokeGrantFixture(client, {
  tenantId = P005_TENANT,
  grantId = P005_GRANT_ID,
  reason = 'p005 fixture revoke',
  actor = 'c.fixture',
} = {}) {
  const { rows } = await client.query(
    `UPDATE market_grant SET status='REVOKED', revoked_at=now(), revoked_by=$3, revoke_reason=$4,
            revocation_epoch=revocation_epoch+1, revision=revision+1, updated_at=now()
      WHERE grant_id=$1 AND tenant_id=$2 AND status='ACTIVE'
     RETURNING status, revocation_epoch, revision`,
    [grantId, tenantId, actor, reason],
  );
  return rows[0] ?? null;
}

/**
 * 进程内 `runtimeActor` 投影（服务端 RIT/会话字段形状：`runtimeIdentity/tenantId/sessionId/taskId/grantId/delegatedBy`）。
 * 仅用于工具门/Grant 上下文夹具；**不是**真实 RIT 签名，也不替代 RIT 认证。
 */
export function runtimeActorForGrant(grantId = P005_GRANT_ID, {
  tenantId = P005_TENANT,
  sessionId = 'ses.p005.1',
  taskId = 'run.p005.1',
  runtimeIdentity = 'runtime:node:node-p005',
  delegatedBy = null,
} = {}) {
  return { runtimeIdentity, tenantId, sessionId, taskId, grantId, delegatedBy };
}

/** 工具门 PDP 的最小 DB policy 行（P0-05 测试/复用；与真实 policy 表列同形）。 */
export const P005_ERP_TOOL_POLICY = Object.freeze({
  subject: 'p005-operator',
  resource: 'erp-tool:*',
  action: 'erp.tool.invoke',
  data_scope: null,
  effect: 'allow',
});
