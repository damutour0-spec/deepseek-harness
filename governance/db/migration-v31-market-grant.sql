-- T4-MKT S2（TC-P1-IMPL-MKT-01）：UsageGrant 权威存储 + 组织岗位只读投影。
-- 依据：.tasks/review/EAAGP-004-v2/architect/usage-grant-contract.md §3.3 / §4 / §5 / §6；
--       contract-rework/sec-approval-api-contract.md §5.3、§10 及勘误 E-1/E-3/E-5/E-6/E-12-3。
-- 全部为增量、可重跑的单条语句（测试 runner 按分号切分并去掉注释，不能用 DO 块）。
-- 边界：MKT 只写 market_* 表；SEC 的 approvals / approval_decisions / approval_nonce 只读，
--       写路径仍只允许 sec-approvals.ts / sec-approval-kinds.ts（contract-rework E-8）。
-- 偏差登记（相对契约 §3.3）：
--   1) revision_no 用 TEXT，与 MKT 权威列 market_listing_revision.revision_no 一致（勘误 E-12-3）；
--   2) approval_payload_hash 允许 NULL：DRAFT 尚未提交审批；提交时写入，之后再不可变；
--   3) 新增 create_request_digest / submit_idempotency_key / revocation_epoch（K2 与撤权立即终止需要）；
--   4) 新增 market_org_position_projection（OQ-28 方案 A 的 MKT 只读投影；同步作业不在本切片）。
-- 回滚：DROP TABLE market_grant / market_org_position_projection（先停 MARKET_GRANT_ENABLED）。

CREATE TABLE IF NOT EXISTS market_grant (
  grant_id                  TEXT PRIMARY KEY,
  tenant_id                 TEXT NOT NULL,
  status                    TEXT NOT NULL DEFAULT 'DRAFT',
  subject_type              TEXT NOT NULL DEFAULT 'ORG_POSITION',
  subject_json              JSONB NOT NULL,
  subject_digest            TEXT NOT NULL,
  listing_id                TEXT NOT NULL,
  listing_status_at_grant   TEXT NOT NULL DEFAULT 'PUBLISHED',
  revision_no               TEXT NOT NULL,
  revision_digest           TEXT NOT NULL,
  role_package_id           TEXT NOT NULL,
  package_digest            TEXT NOT NULL,
  release_id                TEXT NOT NULL,
  release_content_digest    TEXT NOT NULL,
  evaluation_run_id         TEXT,
  evaluation_digest         TEXT,
  allowed_capabilities      JSONB NOT NULL,
  capability_digest         TEXT NOT NULL,
  environment_constraints   JSONB NOT NULL,
  effective_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at                TIMESTAMPTZ,
  revoked_at                TIMESTAMPTZ,
  revoked_by                TEXT,
  revoke_reason             TEXT,
  revocation_epoch          INTEGER NOT NULL DEFAULT 0,
  superseded_by             TEXT,
  approval_id               TEXT,
  approval_kind             TEXT NOT NULL DEFAULT 'market-agent-grant',
  approval_payload_hash     TEXT,
  requested_by              JSONB NOT NULL,
  purpose                   TEXT NOT NULL,
  idempotency_key           TEXT NOT NULL,
  create_request_digest     TEXT NOT NULL,
  submit_idempotency_key    TEXT,
  revision                  INTEGER NOT NULL DEFAULT 1,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT market_grant_status_chk CHECK (status IN (
    'DRAFT', 'PENDING_APPROVAL', 'ACTIVE', 'REJECTED', 'REVOKED', 'EXPIRED', 'SUPERSEDED'
  )),
  CONSTRAINT market_grant_subject_type_chk CHECK (subject_type = 'ORG_POSITION'),
  CONSTRAINT market_grant_subject_is_object_chk CHECK (jsonb_typeof(subject_json) = 'object'),
  CONSTRAINT market_grant_capabilities_is_object_chk CHECK (jsonb_typeof(allowed_capabilities) = 'object'),
  CONSTRAINT market_grant_environment_is_object_chk CHECK (jsonb_typeof(environment_constraints) = 'object'),
  CONSTRAINT market_grant_requested_by_is_object_chk CHECK (jsonb_typeof(requested_by) = 'object'),
  CONSTRAINT market_grant_approval_kind_chk CHECK (approval_kind = 'market-agent-grant'),
  CONSTRAINT market_grant_submit_approval_chk CHECK (
    status = 'DRAFT' OR (approval_id IS NOT NULL AND approval_payload_hash IS NOT NULL)
  ),
  CONSTRAINT market_grant_revoked_fields_chk CHECK (
    status <> 'REVOKED' OR revoked_at IS NOT NULL
  )
);

-- 创建幂等：同一租户同一 Idempotency-Key 只落一条。
CREATE UNIQUE INDEX IF NOT EXISTS market_grant_create_idem_uq
  ON market_grant (tenant_id, idempotency_key);
-- 提交幂等（K2：每次提交换新 key；同一 key 重放返回首次结果）。
CREATE UNIQUE INDEX IF NOT EXISTS market_grant_submit_idem_uq
  ON market_grant (tenant_id, submit_idempotency_key)
  WHERE submit_idempotency_key IS NOT NULL;
-- 一条审批只能对应一条 Grant（grant-submit 与审批创建同事务）。
CREATE UNIQUE INDEX IF NOT EXISTS market_grant_approval_uq
  ON market_grant (tenant_id, approval_id)
  WHERE approval_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_market_grant_tenant_status
  ON market_grant (tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_market_grant_tenant_listing
  ON market_grant (tenant_id, listing_id, revision_no);
CREATE INDEX IF NOT EXISTS idx_market_grant_expiry
  ON market_grant (status, expires_at)
  WHERE status = 'ACTIVE' AND expires_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_market_grant_subject
  ON market_grant USING GIN (subject_json);

-- OQ-28 方案 A：组织岗位只读投影（SEC / 企业身份同步写入，MKT 只读校验；同步作业 NOT RUN）。
-- 没有投影行时按 fail-closed 处理：不能创建/激活引用未投影岗位的 Grant。
CREATE TABLE IF NOT EXISTS market_org_position_projection (
  position_id               TEXT PRIMARY KEY,
  tenant_id                 TEXT NOT NULL,
  status                    TEXT NOT NULL DEFAULT 'ACTIVE',
  display_name              TEXT,
  position_version          TEXT,
  position_digest           TEXT,
  source                    TEXT NOT NULL DEFAULT 'SEC',
  synced_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT market_org_position_status_chk CHECK (status IN ('ACTIVE', 'INACTIVE')),
  CONSTRAINT market_org_position_source_chk CHECK (source IN ('SEC', 'MKT_PROJECTION'))
);

CREATE INDEX IF NOT EXISTS idx_market_org_position_tenant_status
  ON market_org_position_projection (tenant_id, status);
