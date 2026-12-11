-- EAAGP-001 S8（TaskRun Candidate、门禁与 Handoff）expand migration.
--
-- 设计依据：implementation-slices.md §11 S8、adr-contract-drafts.md D-AST-07 与
-- data-contracts.schema.json $defs.candidate（状态词表以数据契约为唯一权威）。
--
-- 语义：
--   - Candidate 独立于 AssetDraft：保留 sourceTaskRunId／sourceDigest／tenant／candidateKind；
--   - 脱敏、通用化、评审、回归证据全部追加记录并绑定 candidateRevision；
--   - Handoff 只创建普通 AssetDraft，不创建 AssetVersion／Release；
--   - 旧 /flywheel/promote 不等同新 Candidate（legacy_source 标记，不自动认定合规）。
--
-- 全部语句 IF NOT EXISTS / 内联 CHECK，可重跑（共享 Migration runner 按 ';' 切分）。

CREATE TABLE IF NOT EXISTS asset_candidates (
  id                    TEXT PRIMARY KEY,
  tenant_id             TEXT NOT NULL,
  source_task_run_id    TEXT NOT NULL,
  source_digest         TEXT NOT NULL,
  candidate_kind        TEXT NOT NULL DEFAULT 'skill',
  candidate_revision    INTEGER NOT NULL DEFAULT 1,
  status                TEXT NOT NULL DEFAULT 'SANITIZATION_PENDING' CHECK (status IN (
    'COLLECTED','SANITIZATION_PENDING','GENERALIZATION_PENDING','REVIEW_PENDING',
    'REGRESSION_PENDING','APPROVED','HANDED_OFF','REJECTED','BLOCKED','EXPIRED')),
  gates                 JSONB NOT NULL DEFAULT '{"sanitized":false,"generalized":false,"reviewed":false,"regressed":false,"sourceAuthorized":true}',
  source_authority      TEXT NOT NULL DEFAULT 'TASK_RUN_CHAIN' CHECK (source_authority IN ('TASK_RUN_CHAIN','CALLER_ASSERTED_E0')),
  source_verification   JSONB NOT NULL DEFAULT '{}',
  source_snapshot       JSONB NOT NULL DEFAULT '{}',
  source_content_digest TEXT,
  sanitized_content     JSONB,
  generalized_content   JSONB,
  blocked_reason        TEXT,
  legacy_source         BOOLEAN NOT NULL DEFAULT false,
  created_by            TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, source_task_run_id, source_digest, candidate_kind)
);
CREATE INDEX IF NOT EXISTS idx_asset_candidates_source ON asset_candidates(source_task_run_id);
CREATE INDEX IF NOT EXISTS idx_asset_candidates_tenant ON asset_candidates(tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS candidate_transformations (
  id                   TEXT PRIMARY KEY,
  candidate_id         TEXT NOT NULL REFERENCES asset_candidates(id),
  transformation_type  TEXT NOT NULL CHECK (transformation_type IN ('SANITIZE','GENERALIZE')),
  rules                JSONB NOT NULL DEFAULT '[]',
  input_digest         TEXT NOT NULL,
  output_digest        TEXT NOT NULL,
  output               JSONB NOT NULL DEFAULT '{}',
  redacted_paths       JSONB NOT NULL DEFAULT '[]',
  created_by           TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (candidate_id, transformation_type, input_digest)
);
CREATE INDEX IF NOT EXISTS idx_candidate_transformations_candidate ON candidate_transformations(candidate_id, created_at DESC);

CREATE TABLE IF NOT EXISTS candidate_reviews (
  id                 TEXT PRIMARY KEY,
  candidate_id       TEXT NOT NULL REFERENCES asset_candidates(id),
  candidate_revision INTEGER NOT NULL,
  decision           TEXT NOT NULL CHECK (decision IN ('APPROVE','REJECT')),
  comments           TEXT,
  reviewer_id        TEXT NOT NULL,
  input_digest       TEXT NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_candidate_reviews_candidate ON candidate_reviews(candidate_id, created_at DESC);

CREATE TABLE IF NOT EXISTS candidate_regression_evidence (
  id                     TEXT PRIMARY KEY,
  candidate_id           TEXT NOT NULL REFERENCES asset_candidates(id),
  environment_level      TEXT NOT NULL CHECK (environment_level IN ('E0','E1','E2')),
  evidence_digest        TEXT NOT NULL,
  test_results           JSONB NOT NULL DEFAULT '[]',
  external_system_called BOOLEAN NOT NULL DEFAULT false,
  model_invoked          BOOLEAN NOT NULL DEFAULT false,
  created_by             TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (candidate_id, evidence_digest)
);
CREATE INDEX IF NOT EXISTS idx_candidate_regression_candidate ON candidate_regression_evidence(candidate_id);

CREATE TABLE IF NOT EXISTS candidate_handoffs (
  id                 TEXT PRIMARY KEY,
  candidate_id       TEXT NOT NULL REFERENCES asset_candidates(id),
  candidate_revision INTEGER NOT NULL,
  asset_draft_id     TEXT NOT NULL,
  handoff_digest     TEXT NOT NULL,
  source_digest      TEXT NOT NULL,
  created_by         TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (candidate_id, candidate_revision)
);
CREATE INDEX IF NOT EXISTS idx_candidate_handoffs_candidate ON candidate_handoffs(candidate_id, created_at DESC);
