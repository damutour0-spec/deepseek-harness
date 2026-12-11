-- EAAGP-001 S7（授权依赖图、闭包与只读影响分析）expand migration.
--
-- 设计依据：implementation-slices.md §10 S7 与 §14.1（复用既有 asset_dependencies 与
-- impact() 语义；本文件补 edge 元数据、持久化 Closure、ImpactAnalysis/Item）。
--
-- 语义：
--   - relationType 至少 hard / weak / derived；既有 'uses' 读取时按 required 归一（不重写历史）；
--   - Closure／ImpactAnalysis 是只读快照，不修改任何资产；
--   - 结果项保存 direct／indirect／runtime、兼容证据与建议动作，读取时再次按授权过滤。
--
-- 全部语句 IF NOT EXISTS，可重跑（共享 Migration runner 按 ';' 切分）。

ALTER TABLE asset_dependencies ADD COLUMN IF NOT EXISTS edge_revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE asset_dependencies ADD COLUMN IF NOT EXISTS edge_source TEXT NOT NULL DEFAULT 'asset';
ALTER TABLE asset_dependencies ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS dependency_closures (
  id                        TEXT PRIMARY KEY,
  tenant_id                 TEXT NOT NULL,
  owner_version_id          TEXT NOT NULL REFERENCES asset_version(id),
  closure_schema_version    TEXT NOT NULL DEFAULT 'closure-v1' CHECK (closure_schema_version = 'closure-v1'),
  resolved_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  dependency_digest         TEXT NOT NULL,
  closure_digest            TEXT NOT NULL,
  knowledge_snapshots       JSONB NOT NULL DEFAULT '[]',
  compatibility_results     JSONB NOT NULL DEFAULT '[]',
  acl_decisions             JSONB NOT NULL DEFAULT '[]',
  nodes                     JSONB NOT NULL DEFAULT '[]',
  edges                     JSONB NOT NULL DEFAULT '[]',
  algorithm_version         TEXT NOT NULL,
  partial                   BOOLEAN NOT NULL DEFAULT false,
  truncated                 BOOLEAN NOT NULL DEFAULT false,
  created_by                TEXT
);
CREATE INDEX IF NOT EXISTS idx_dependency_closures_owner ON dependency_closures(owner_version_id, resolved_at DESC);

CREATE TABLE IF NOT EXISTS impact_analyses (
  id                          TEXT PRIMARY KEY,
  tenant_id                   TEXT NOT NULL,
  root_version_id             TEXT NOT NULL REFERENCES asset_version(id),
  requester_id                TEXT,
  request_id                  TEXT,
  status                      TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','RUNNING','COMPLETED','FAILED')),
  snapshot_at                 TIMESTAMPTZ,
  dependency_snapshot_digest  TEXT,
  algorithm_version           TEXT NOT NULL,
  progress                    INTEGER NOT NULL DEFAULT 0,
  partial                     BOOLEAN NOT NULL DEFAULT false,
  truncated                   BOOLEAN NOT NULL DEFAULT false,
  truncation_reason           TEXT,
  safe_to_proceed             BOOLEAN NOT NULL DEFAULT false,
  edge_limit                  INTEGER NOT NULL DEFAULT 5000,
  node_limit                  INTEGER NOT NULL DEFAULT 500,
  depth_limit                 INTEGER NOT NULL DEFAULT 6,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at                 TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_impact_analyses_created ON impact_analyses(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_impact_analyses_root ON impact_analyses(root_version_id, created_at DESC);

CREATE TABLE IF NOT EXISTS impact_analysis_items (
  id                    TEXT PRIMARY KEY,
  analysis_id           TEXT NOT NULL REFERENCES impact_analyses(id),
  tenant_id             TEXT NOT NULL,
  affected_type         TEXT NOT NULL CHECK (affected_type IN ('asset_version','role_package','artifact','release','assignment')),
  affected_id           TEXT NOT NULL,
  affected_version_id   TEXT,
  directness            TEXT NOT NULL CHECK (directness IN ('direct','indirect','runtime')),
  path                  JSONB NOT NULL DEFAULT '[]',
  compatibility         TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK (compatibility IN ('COMPATIBLE','INCOMPATIBLE','UNKNOWN')),
  validation_id         TEXT,
  suggested_action      TEXT NOT NULL DEFAULT 'none',
  reason                TEXT,
  pinned_digest         TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_impact_analysis_items_analysis ON impact_analysis_items(analysis_id, affected_id);
