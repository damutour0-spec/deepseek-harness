-- T4-ASSET (REQ-AST/TG-12): Skill 内容寻址 bundle、ReleaseManifest、评估绑定到 release。
-- 纯增量，idempotent，可安全重跑；回滚只需停用新表（旧 skill 存储不受影响）。

-- 1. Skill 内容寻址 bundle（与不可变 AssetVersion 一对一）
CREATE TABLE IF NOT EXISTS skill_bundle (
  asset_version_id TEXT PRIMARY KEY REFERENCES asset_version(id),
  content_digest   TEXT NOT NULL,
  files_digest     TEXT NOT NULL,
  entry            TEXT NOT NULL DEFAULT 'SKILL.md',
  media_type       TEXT NOT NULL DEFAULT 'text/markdown',
  size             BIGINT NOT NULL,
  bundle           JSONB NOT NULL,
  object_uri       TEXT,
  created_by       TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. ReleaseManifest（签发后不可变；同一 (tenant,release) 仅一个 ACTIVE，重签产生新行并使旧行 SUPERSEDED）
CREATE TABLE IF NOT EXISTS release_manifest (
  id                     TEXT PRIMARY KEY,
  schema_version         TEXT NOT NULL DEFAULT 'eaagp.release-manifest/v1',
  tenant_id              TEXT NOT NULL DEFAULT 'default',
  release_id             TEXT NOT NULL REFERENCES package_release(id),
  role_id                TEXT NOT NULL,
  role_package_id        TEXT NOT NULL,
  role_package_digest    TEXT NOT NULL,
  release_content_digest TEXT NOT NULL,
  artifact_id            TEXT NOT NULL,
  compiler_version       TEXT,
  runtime_requirements   JSONB NOT NULL DEFAULT '{}',
  entries                JSONB NOT NULL DEFAULT '[]',
  evaluation_run_id      TEXT,
  evaluation_digest      TEXT,
  content_digest         TEXT NOT NULL,
  manifest               JSONB NOT NULL,
  signature              JSONB,
  signing_key_id         TEXT,
  status                 TEXT NOT NULL DEFAULT 'ACTIVE',
  superseded_by          TEXT,
  created_by             TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS release_manifest_active_per_release
  ON release_manifest (tenant_id, release_id) WHERE status = 'ACTIVE';

CREATE INDEX IF NOT EXISTS release_manifest_release_idx ON release_manifest (release_id, created_at DESC);

-- 3. 评估绑定 release（EvalRun 固定 release 的精确 digest；digest 变化即视为未绑定/过期）
ALTER TABLE evaluation_runs ADD COLUMN IF NOT EXISTS release_id TEXT;
ALTER TABLE evaluation_runs ADD COLUMN IF NOT EXISTS release_content_digest TEXT;
CREATE INDEX IF NOT EXISTS evaluation_runs_release_idx ON evaluation_runs (release_id, finished_at DESC NULLS LAST);

-- 4. 旧技能注册表（M1-5）补充 canonical digest；不可变约束在服务层执行
ALTER TABLE skill ADD COLUMN IF NOT EXISTS content_digest TEXT;
