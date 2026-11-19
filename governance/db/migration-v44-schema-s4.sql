-- EAAGP-001 S4（Schema import、方向性兼容与字段术语绑定）expand migration.
--
-- 设计依据：implementation-slices.md §7 S4、§14.1（复用 schema_import_runs /
-- studio_validation_runs / studio_review_decisions 的草稿级链路；本文件承载 *精确版本* 的
-- schema_details / schema_imports / schema_validations / schema_field_bindings）。
--
-- 语义：
--   - validation 结果不可变：validatorVersion + 输入 digest + pathDiff 固化；重跑生成新 id；
--   - import 只到已注册精确版本，跨租户需要有效 ShareGrant；
--   - 字段绑定是 sourcePath + 精确 termVersionId（version URI），新术语版本不静默改旧绑定；
--   - 通用 sourcePath 不会自动成为 approved 绑定。
--
-- 全部语句 IF NOT EXISTS / 内联 CHECK，可重跑（共享 Migration runner 按 ';' 切分）。

CREATE TABLE IF NOT EXISTS schema_details (
  asset_id           TEXT PRIMARY KEY REFERENCES asset_definition(id),
  tenant_id          TEXT NOT NULL,
  dialect            TEXT NOT NULL DEFAULT 'json-schema',
  dialect_version    TEXT NOT NULL DEFAULT '2020-12',
  validator_version  TEXT NOT NULL DEFAULT 'jsonschema-validator-v1',
  revision           INTEGER NOT NULL DEFAULT 1,
  created_by         TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS schema_imports (
  id                    TEXT PRIMARY KEY,
  tenant_id             TEXT NOT NULL,
  schema_version_id     TEXT NOT NULL REFERENCES asset_version(id),
  imported_version_id   TEXT NOT NULL REFERENCES asset_version(id),
  imported_digest       TEXT NOT NULL,
  required              BOOLEAN NOT NULL DEFAULT true,
  created_by            TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (schema_version_id, imported_version_id),
  CHECK (schema_version_id <> imported_version_id)
);
CREATE INDEX IF NOT EXISTS idx_schema_imports_schema ON schema_imports(schema_version_id);
CREATE INDEX IF NOT EXISTS idx_schema_imports_imported ON schema_imports(imported_version_id);

CREATE TABLE IF NOT EXISTS schema_validations (
  id                     TEXT PRIMARY KEY,
  tenant_id              TEXT NOT NULL,
  subject_version_id     TEXT NOT NULL REFERENCES asset_version(id),
  candidate_version_id   TEXT NOT NULL REFERENCES asset_version(id),
  usage_direction        TEXT NOT NULL CHECK (usage_direction IN ('consumer_reads_producer','producer_reads_consumer')),
  mode                   TEXT NOT NULL CHECK (mode IN ('backward','forward','full')),
  validator_version      TEXT NOT NULL,
  requested_validator_version TEXT,
  status                 TEXT NOT NULL CHECK (status IN ('PENDING','RUNNING','COMPLETED','PARTIAL','FAILED')),
  result                 TEXT CHECK (result IN ('compatible','incompatible','unknown','error')),
  subject_digest         TEXT,
  candidate_digest       TEXT,
  import_closure_digest  TEXT,
  path_diff              JSONB NOT NULL DEFAULT '[]',
  cycles                 JSONB NOT NULL DEFAULT '[]',
  partial                BOOLEAN NOT NULL DEFAULT false,
  truncated              BOOLEAN NOT NULL DEFAULT false,
  validated_subset       JSONB NOT NULL DEFAULT '[]',
  skipped_reasons        JSONB NOT NULL DEFAULT '[]',
  error_code             TEXT,
  requested_by           TEXT,
  request_id             TEXT,
  progress               INTEGER NOT NULL DEFAULT 0,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at            TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_schema_validations_schema ON schema_validations(subject_version_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_schema_validations_status ON schema_validations(status, created_at);

CREATE TABLE IF NOT EXISTS schema_field_bindings (
  id                 TEXT PRIMARY KEY,
  tenant_id          TEXT NOT NULL,
  schema_version_id  TEXT NOT NULL REFERENCES asset_version(id),
  source_path        TEXT NOT NULL,
  term_version_id    TEXT NOT NULL,
  term_stable_uri    TEXT,
  binding_status     TEXT NOT NULL DEFAULT 'approved' CHECK (binding_status IN ('approved','proposed','revoked')),
  binding_digest     TEXT NOT NULL,
  revision           INTEGER NOT NULL DEFAULT 1,
  created_by         TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (schema_version_id, source_path)
);
CREATE INDEX IF NOT EXISTS idx_schema_field_bindings_schema ON schema_field_bindings(schema_version_id);
