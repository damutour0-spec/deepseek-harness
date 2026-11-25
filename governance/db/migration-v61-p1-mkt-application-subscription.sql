-- EAAGP-PHASE2-P1 / P1-6：MKT Application + Subscription（expand-only）。
--
-- 契约：docs/contracts/phase2-p1-mkt-sec-run.md §2.2（Application）/§2.5（Subscription）/§6（API）；
--       docs/adr/0017-mkt-sec-run-authority.md（四个对象、四个权威，Grant/Subscription 都不能替代 PDP）。
--
-- 边界（expand-only，不改既有列/语义）：
--   1) 新增 market_application（MKT 业务对象；不授予任何能力，持 grant/approval/subscription 外键投影）；
--   2) 新增 market_subscription（只固定 主体 ↔ ListingRevision ↔ Grant 关系，不携带能力清单）；
--   3) market_grant 加可空列 application_id / subscription_id（反向投影，历史行保持 NULL，语义不变）；
--   4) 不新增 SEC 审批 kind、不改 approvals / approval_decisions / approval_nonce；
--      Application 复用已注册的 `market-agent-grant` 审批（ADR-0017 决策 2）。
--
-- 编号协调：P1-2=v58、P1-7=v59、P1-3=v60；本迁移为 v61，不依赖 v60 的产物。
--
-- 可重入：全部为 IF NOT EXISTS / ADD COLUMN IF NOT EXISTS / CREATE INDEX IF NOT EXISTS，
--   每条语句可单独重复执行（测试 runner 按分号切分并先去掉 -- 行注释，因此不使用 DO 块）。
--   唯一约束命名固定，可直接 DROP CONSTRAINT 再重建，不会留下匿名约束。
--
-- 回滚（先关写开关，再删表；Grant 侧列可独立回滚）：
--   -- 1) 先停写：MARKET_APPLICATION_ENABLED=false / MARKET_SUBSCRIPTION_ENABLED=false，
--   --    并确认 MARKET_SUBSCRIPTION_REQUIRED 未开启（默认 false）。
--   -- 2) 反向投影列（最先，且不依赖两张新表）：
--   ALTER TABLE market_grant DROP COLUMN IF EXISTS subscription_id;
--   ALTER TABLE market_grant DROP COLUMN IF EXISTS application_id;
--   -- 3) Subscription（若有引用 market_subscription 的外部读侧，先停）：
--   DROP TABLE IF EXISTS market_subscription;
--   -- 4) Application：
--   DROP TABLE IF EXISTS market_application;
--   历史 Grant 行不回填 application_id/subscription_id，回滚后读侧按 NULL 处理（与 P0 行为一致）。

-- ============================ 1) market_application ============================
-- 状态机（契约 §2.2）：DRAFT → SUBMITTED → APPROVED → CONVERTED
--                        ↘ WITHDRAWN（终态）↘ REJECTED（终态）↘ EXPIRED（终态）
CREATE TABLE IF NOT EXISTS market_application (
  application_id            TEXT PRIMARY KEY,
  tenant_id                 TEXT NOT NULL,
  status                    TEXT NOT NULL DEFAULT 'DRAFT',
  listing_id                TEXT NOT NULL,
  revision_no               TEXT NOT NULL,
  revision_digest           TEXT NOT NULL,
  applicant_json            JSONB NOT NULL,
  applicant_digest          TEXT NOT NULL,
  requested_capabilities    JSONB NOT NULL,
  capability_digest         TEXT NOT NULL,
  environment_constraints   JSONB NOT NULL,
  purpose                   TEXT NOT NULL,
  expires_at                TIMESTAMPTZ,
  grant_id                  TEXT,
  approval_id               TEXT,
  subscription_id           TEXT,
  requested_by              JSONB NOT NULL,
  idempotency_key           TEXT NOT NULL,
  create_request_digest     TEXT NOT NULL,
  submit_idempotency_key    TEXT,
  revision                  INTEGER NOT NULL DEFAULT 1,
  submitted_at              TIMESTAMPTZ,
  decided_at                TIMESTAMPTZ,
  withdrawn_at              TIMESTAMPTZ,
  withdrawn_by              TEXT,
  withdraw_reason           TEXT,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT market_application_status_chk CHECK (status IN (
    'DRAFT', 'SUBMITTED', 'APPROVED', 'CONVERTED', 'WITHDRAWN', 'REJECTED', 'EXPIRED'
  )),
  CONSTRAINT market_application_applicant_is_object_chk CHECK (jsonb_typeof(applicant_json) = 'object'),
  CONSTRAINT market_application_capabilities_is_object_chk CHECK (jsonb_typeof(requested_capabilities) = 'object'),
  CONSTRAINT market_application_environment_is_object_chk CHECK (jsonb_typeof(environment_constraints) = 'object'),
  CONSTRAINT market_application_requested_by_is_object_chk CHECK (jsonb_typeof(requested_by) = 'object'),
  CONSTRAINT market_application_purpose_len_chk CHECK (char_length(purpose) BETWEEN 1 AND 512),
  CONSTRAINT market_application_submitted_grant_chk CHECK (status = 'DRAFT' OR grant_id IS NOT NULL),
  CONSTRAINT market_application_withdrawn_fields_chk CHECK (
    status <> 'WITHDRAWN' OR withdrawn_at IS NOT NULL
  ),
  CONSTRAINT market_application_id_format_chk CHECK (application_id LIKE 'appl.%')
);

-- 创建幂等：同租户同 Idempotency-Key 只落一条。
CREATE UNIQUE INDEX IF NOT EXISTS market_application_create_idem_uq
  ON market_application (tenant_id, idempotency_key);
-- 提交幂等（K2：每次提交换新 key；同 key 重放返回首次结果）。
CREATE UNIQUE INDEX IF NOT EXISTS market_application_submit_idem_uq
  ON market_application (tenant_id, submit_idempotency_key)
  WHERE submit_idempotency_key IS NOT NULL;
-- 一个 Grant 只能由一条 Application 派生（提交时同事务建 Grant）。
CREATE UNIQUE INDEX IF NOT EXISTS market_application_grant_uq
  ON market_application (tenant_id, grant_id)
  WHERE grant_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_market_application_tenant_status
  ON market_application (tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_market_application_tenant_listing
  ON market_application (tenant_id, listing_id, revision_no);
CREATE INDEX IF NOT EXISTS idx_market_application_approval
  ON market_application (tenant_id, approval_id)
  WHERE approval_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_market_application_subscription
  ON market_application (tenant_id, subscription_id)
  WHERE subscription_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_market_application_applicant
  ON market_application USING GIN (applicant_json);

-- ============================ 2) market_subscription ============================
-- 状态机（契约 §2.5）：PENDING → ACTIVE ⇄ SUSPENDED；ACTIVE/SUSPENDED → EXPIRED；
--                        PENDING/ACTIVE/SUSPENDED → CANCELLED；ACTIVE → REVOKED（源 Grant 撤销）。
-- 不变量：不携带能力清单（能力以 Grant 为准）；grant_id 不可变；auto_renew 在 P1 固定 false（无计费/续费）。
CREATE TABLE IF NOT EXISTS market_subscription (
  subscription_id           TEXT PRIMARY KEY,
  tenant_id                 TEXT NOT NULL,
  status                    TEXT NOT NULL DEFAULT 'PENDING',
  listing_id                TEXT NOT NULL,
  revision_no               TEXT NOT NULL,
  revision_digest           TEXT NOT NULL,
  subject_json              JSONB NOT NULL,
  subject_digest            TEXT NOT NULL,
  grant_id                  TEXT NOT NULL,
  application_id            TEXT,
  effective_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at                TIMESTAMPTZ,
  auto_renew                BOOLEAN NOT NULL DEFAULT false,
  suspended_at              TIMESTAMPTZ,
  suspended_by              TEXT,
  suspend_reason            TEXT,
  cancelled_at              TIMESTAMPTZ,
  cancelled_by              TEXT,
  cancel_reason             TEXT,
  revoked_at                TIMESTAMPTZ,
  revoked_by                TEXT,
  revoke_reason             TEXT,
  requested_by              JSONB NOT NULL,
  idempotency_key           TEXT NOT NULL,
  create_request_digest     TEXT NOT NULL,
  revision                  INTEGER NOT NULL DEFAULT 1,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT market_subscription_status_chk CHECK (status IN (
    'PENDING', 'ACTIVE', 'SUSPENDED', 'EXPIRED', 'CANCELLED', 'REVOKED'
  )),
  CONSTRAINT market_subscription_subject_is_object_chk CHECK (jsonb_typeof(subject_json) = 'object'),
  CONSTRAINT market_subscription_requested_by_is_object_chk CHECK (jsonb_typeof(requested_by) = 'object'),
  CONSTRAINT market_subscription_window_chk CHECK (expires_at IS NULL OR expires_at > effective_at),
  CONSTRAINT market_subscription_no_auto_renew_chk CHECK (auto_renew = false),
  CONSTRAINT market_subscription_revoked_fields_chk CHECK (status <> 'REVOKED' OR revoked_at IS NOT NULL),
  CONSTRAINT market_subscription_cancelled_fields_chk CHECK (status <> 'CANCELLED' OR cancelled_at IS NOT NULL),
  CONSTRAINT market_subscription_id_format_chk CHECK (subscription_id LIKE 'sub.%')
);

CREATE UNIQUE INDEX IF NOT EXISTS market_subscription_create_idem_uq
  ON market_subscription (tenant_id, idempotency_key);
-- 同一 Grant + 同一主体同时最多一个 ACTIVE 订阅（换授权 = 新 Subscription，不是复用）。
CREATE UNIQUE INDEX IF NOT EXISTS market_subscription_active_uq
  ON market_subscription (tenant_id, grant_id, subject_digest)
  WHERE status = 'ACTIVE';
CREATE INDEX IF NOT EXISTS idx_market_subscription_tenant_status
  ON market_subscription (tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_market_subscription_grant
  ON market_subscription (tenant_id, grant_id);
CREATE INDEX IF NOT EXISTS idx_market_subscription_expiry
  ON market_subscription (status, expires_at)
  WHERE status = 'ACTIVE' AND expires_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_market_subscription_listing
  ON market_subscription (tenant_id, listing_id, revision_no);

-- ============================ 3) market_grant 反向投影（additive, nullable） ============================
-- 历史 Grant 保持 NULL；写入方只有 market/application.ts 与 market/subscription.ts。
ALTER TABLE market_grant ADD COLUMN IF NOT EXISTS application_id TEXT;
ALTER TABLE market_grant ADD COLUMN IF NOT EXISTS subscription_id TEXT;

CREATE INDEX IF NOT EXISTS idx_market_grant_application
  ON market_grant (tenant_id, application_id)
  WHERE application_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_market_grant_subscription
  ON market_grant (tenant_id, subscription_id)
  WHERE subscription_id IS NOT NULL;
