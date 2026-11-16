-- SEC PEP/PDP + SEC-ADR-09 idempotency base (expand only; no legacy data rewrite).
--
-- 1) authorization_decisions: 补齐 Dev 评审指出的 tenant / requestId / policyDigest /
--    requestHash / filterScope 等列。旧列 (subject/resource/action/environment/
--    policy_version/decision/reason/decided_at) 保持不变，新代码只做追加写入。
-- 2) idempotency_record: 六段唯一键
--    (tenant_id, actor_kind, actor_id, method, route_template, idempotency_key)。
--    requestHash 独立比较、不进入唯一键；legacy_state=LEGACY_QUARANTINED 标记
--    旧全局 request_idempotency 键隔离，不回放旧响应。
--    旧表 request_idempotency 不改结构、不改读取路径（P0-2：不替换全平台钩子）。

ALTER TABLE authorization_decisions ADD COLUMN IF NOT EXISTS tenant_id TEXT;
ALTER TABLE authorization_decisions ADD COLUMN IF NOT EXISTS subject_kind TEXT;
ALTER TABLE authorization_decisions ADD COLUMN IF NOT EXISTS request_id TEXT;
ALTER TABLE authorization_decisions ADD COLUMN IF NOT EXISTS policy_digest TEXT;
ALTER TABLE authorization_decisions ADD COLUMN IF NOT EXISTS request_hash TEXT;
ALTER TABLE authorization_decisions ADD COLUMN IF NOT EXISTS resource_digest TEXT;
ALTER TABLE authorization_decisions ADD COLUMN IF NOT EXISTS filter_scope JSONB;
ALTER TABLE authorization_decisions ADD COLUMN IF NOT EXISTS obligations JSONB;
CREATE INDEX IF NOT EXISTS idx_authorization_decisions_tenant ON authorization_decisions(tenant_id, decided_at);

CREATE TABLE IF NOT EXISTS idempotency_record (
  id              BIGSERIAL PRIMARY KEY,
  tenant_id       TEXT NOT NULL,
  actor_kind      TEXT NOT NULL,
  actor_id        TEXT NOT NULL,
  method          TEXT NOT NULL,
  route_template  TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash    TEXT NOT NULL,
  state           TEXT NOT NULL DEFAULT 'IN_PROGRESS',
  response_status INTEGER,
  response_body   JSONB,
  response_digest TEXT,
  execution_id    TEXT,
  legacy_state    TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at      TIMESTAMPTZ,
  CONSTRAINT idempotency_record_scope_key UNIQUE (tenant_id, actor_kind, actor_id, method, route_template, idempotency_key),
  CONSTRAINT idempotency_record_state_check CHECK (state IN ('IN_PROGRESS','SUCCEEDED','FAILED','UNKNOWN')),
  CONSTRAINT idempotency_record_legacy_check CHECK (legacy_state IS NULL OR legacy_state = 'LEGACY_QUARANTINED')
);
CREATE INDEX IF NOT EXISTS idx_idempotency_record_state ON idempotency_record(state, updated_at);
CREATE INDEX IF NOT EXISTS idx_idempotency_record_legacy ON idempotency_record(legacy_state) WHERE legacy_state IS NOT NULL;
