-- EAAGP-001 S3（Tool／Connector 来源、秘密引用、发现建议与重评）expand migration.
--
-- 设计依据：implementation-slices.md §8 S3 与 §14.1（S3 复用已有 connector /
-- connector_metadata_snapshots / connector_health_snapshots / connector_change_proposals /
-- tool_connector_bindings，不重建 tool_details／connector_details 第二套事实源）。
--
-- 本文件的增量语义：
--   1. connector 补 secretRef 策略所需的元数据列（secret_ref 已由 studio-backends 建列）；
--   2. tool_runtime_bindings：*版本固定* 的 Tool 运行时绑定（Tool 元数据仍在
--      asset_definition/asset_version；这不是 tool_connector_bindings 草稿级绑定的复制）；
--   3. connector_discovery_runs：发现运行与快照（只生成建议，不直接改资产）；
--   4. connector_change_proposals 扩列：风险 delta、suggestedAction、采纳 Draft、重评证据；
--   5. asset_health_snapshots：分层健康（config/connectivity/auth/capability/runtime），
--      与 connector_health_snapshots 的连接器单层健康并存，不复用其语义；
--   6. 索引。
--
-- 全部语句 IF NOT EXISTS / 默认值，可重跑（共享 Migration runner 按 ';' 切分，不用 PL/pgSQL）。

-- ==================== Connector 元数据／秘密引用 ====================
ALTER TABLE connector ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'default';
ALTER TABLE connector ADD COLUMN IF NOT EXISTS secret_ref TEXT;
ALTER TABLE connector ADD COLUMN IF NOT EXISTS endpoint_ref TEXT;
ALTER TABLE connector ADD COLUMN IF NOT EXISTS data_scope JSONB NOT NULL DEFAULT '{}';
ALTER TABLE connector ADD COLUMN IF NOT EXISTS risk_level TEXT NOT NULL DEFAULT 'LOW';
ALTER TABLE connector ADD COLUMN IF NOT EXISTS migration_source TEXT NOT NULL DEFAULT 'native';
ALTER TABLE connector ADD COLUMN IF NOT EXISTS revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE connector ADD COLUMN IF NOT EXISTS created_by TEXT;
ALTER TABLE connector ADD COLUMN IF NOT EXISTS updated_by TEXT;
ALTER TABLE connector ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

-- ==================== Tool runtimeBinding（版本固定） ====================
CREATE TABLE IF NOT EXISTS tool_runtime_bindings (
  id                          TEXT PRIMARY KEY,
  tenant_id                   TEXT NOT NULL,
  tool_asset_id               TEXT NOT NULL REFERENCES asset_definition(id),
  tool_version_id             TEXT REFERENCES asset_version(id),
  connector_id                TEXT NOT NULL REFERENCES connector(id),
  schema_version_id           TEXT,
  runtime_binding             JSONB NOT NULL DEFAULT '{}',
  input_digest                TEXT NOT NULL,
  risk_level                  TEXT NOT NULL DEFAULT 'LOW' CHECK (risk_level IN ('LOW','MEDIUM','HIGH')),
  risk_revision               INTEGER NOT NULL DEFAULT 1,
  evaluation_status           TEXT NOT NULL DEFAULT 'PENDING' CHECK (evaluation_status IN ('PENDING','CURRENT','INVALIDATED','STALE')),
  last_evaluation_id          TEXT,
  evaluation_invalidated_at   TIMESTAMPTZ,
  evaluation_invalidated_reason TEXT,
  revision                    INTEGER NOT NULL DEFAULT 1,
  created_by                  TEXT,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tool_runtime_bindings_tool ON tool_runtime_bindings(tool_asset_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tool_runtime_bindings_connector ON tool_runtime_bindings(connector_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tool_runtime_bindings_unique_version
  ON tool_runtime_bindings(tool_version_id, connector_id, input_digest);

-- ==================== Discovery runs ====================
CREATE TABLE IF NOT EXISTS connector_discovery_runs (
  id                      TEXT PRIMARY KEY,
  tenant_id               TEXT NOT NULL,
  connector_id            TEXT NOT NULL REFERENCES connector(id),
  status                  TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','RUNNING','COMPLETED','FAILED')),
  previous_snapshot_id    TEXT REFERENCES connector_metadata_snapshots(id),
  snapshot_id             TEXT REFERENCES connector_metadata_snapshots(id),
  diff                    JSONB NOT NULL DEFAULT '{}',
  external_system_called  BOOLEAN NOT NULL DEFAULT false,
  environment_class       TEXT NOT NULL DEFAULT 'E0' CHECK (environment_class IN ('E0','E1','E2')),
  error                   TEXT,
  created_by              TEXT,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at             TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_connector_discovery_runs_connector
  ON connector_discovery_runs(connector_id, created_at DESC);

-- ==================== Change proposals（扩现有表） ====================
ALTER TABLE connector_change_proposals ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'default';
ALTER TABLE connector_change_proposals ADD COLUMN IF NOT EXISTS discovery_run_id TEXT;
ALTER TABLE connector_change_proposals ADD COLUMN IF NOT EXISTS risk_level TEXT NOT NULL DEFAULT 'LOW';
ALTER TABLE connector_change_proposals ADD COLUMN IF NOT EXISTS previous_risk_level TEXT NOT NULL DEFAULT 'LOW';
ALTER TABLE connector_change_proposals ADD COLUMN IF NOT EXISTS risk_delta TEXT NOT NULL DEFAULT 'UNCHANGED';
ALTER TABLE connector_change_proposals ADD COLUMN IF NOT EXISTS suggested_action TEXT NOT NULL DEFAULT 'CREATE_NEW_DRAFT';
ALTER TABLE connector_change_proposals ADD COLUMN IF NOT EXISTS base_asset_id TEXT;
ALTER TABLE connector_change_proposals ADD COLUMN IF NOT EXISTS base_version_id TEXT;
ALTER TABLE connector_change_proposals ADD COLUMN IF NOT EXISTS accepted_draft_id TEXT;
ALTER TABLE connector_change_proposals ADD COLUMN IF NOT EXISTS accepted_by TEXT;
ALTER TABLE connector_change_proposals ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ;
ALTER TABLE connector_change_proposals ADD COLUMN IF NOT EXISTS validation_id TEXT;
ALTER TABLE connector_change_proposals ADD COLUMN IF NOT EXISTS reevaluation_event_id TEXT;
ALTER TABLE connector_change_proposals ADD COLUMN IF NOT EXISTS revision INTEGER NOT NULL DEFAULT 1;
CREATE INDEX IF NOT EXISTS idx_connector_change_proposals_run
  ON connector_change_proposals(discovery_run_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_connector_change_proposals_accepted_draft
  ON connector_change_proposals(accepted_draft_id) WHERE accepted_draft_id IS NOT NULL;

-- ==================== 分层健康快照 ====================
CREATE TABLE IF NOT EXISTS asset_health_snapshots (
  id                      TEXT PRIMARY KEY,
  tenant_id               TEXT NOT NULL,
  subject_type            TEXT NOT NULL CHECK (subject_type IN ('tool','connector','runtime')),
  subject_id              TEXT NOT NULL,
  layer                   TEXT NOT NULL CHECK (layer IN ('config','connectivity','auth','capability','runtime')),
  status                  TEXT NOT NULL CHECK (status IN ('HEALTHY','DEGRADED','UNHEALTHY','UNKNOWN')),
  reason                  TEXT,
  environment_class       TEXT NOT NULL DEFAULT 'E0' CHECK (environment_class IN ('E0','E1','E2')),
  external_system_called  BOOLEAN NOT NULL DEFAULT false,
  details                 JSONB NOT NULL DEFAULT '{}',
  checked_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by              TEXT
);
CREATE INDEX IF NOT EXISTS idx_asset_health_snapshots_subject
  ON asset_health_snapshots(subject_type, subject_id, layer, checked_at DESC);
