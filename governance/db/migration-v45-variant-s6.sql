-- EAAGP-001 S6（Variant 创建、rebase、冲突与确定性物化）expand migration.
--
-- 设计依据：implementation-slices.md §9 S6 与 §14.1（复用既有 variant / revision 列与
-- `/api/v1/variants` 派生、`.../materialize` 物化入口；本文件补 kind/parentDigest、
-- VariantRevision、Conflict、Materialization 唯一物化键）。
--
-- 语义：
--   - Variant 与 parent 必须同 AssetDefinition（service 强制；SQL 无法跨表 CHECK）；
--   - kind 仅允许 skill / prompt（ADR D-AST-04 待批准范围）；
--   - overlay 白名单默认与既有物化 restricted-overlay-v1 一致；
--   - materializationKey 唯一：同 tenant + parentDigest + variantRevision + canonicalOverlay +
--     mergeRules + materializerVersion 只产生一个 outputVersion。
--
-- 全部语句 IF NOT EXISTS / 带默认回填，可重跑（共享 Migration runner 按 ';' 切分）。

ALTER TABLE variant ADD COLUMN IF NOT EXISTS kind TEXT CHECK (kind IS NULL OR kind IN ('skill','prompt'));
ALTER TABLE variant ADD COLUMN IF NOT EXISTS parent_digest TEXT;
ALTER TABLE variant ADD COLUMN IF NOT EXISTS base_overlay JSONB NOT NULL DEFAULT '{}';
ALTER TABLE variant ADD COLUMN IF NOT EXISTS allowed_fields JSONB NOT NULL DEFAULT '["description","instructions","prompt","rules","examples","metadata"]';
ALTER TABLE variant ADD COLUMN IF NOT EXISTS materializer_version TEXT NOT NULL DEFAULT 'materializer-v1';
ALTER TABLE variant ADD COLUMN IF NOT EXISTS conflict_status TEXT NOT NULL DEFAULT 'NONE' CHECK (conflict_status IN ('NONE','OPEN','RESOLVED'));
ALTER TABLE variant ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE variant ADD COLUMN IF NOT EXISTS updated_by TEXT;

-- 历史回填：kind 取资产 canonical kind（仅 skill/prompt 保留，其余置 NULL 并交给隔离报告）；
-- parent_digest 取精确 parent 版本 digest；base_overlay 以当前 overlay 作为基线。
UPDATE variant v SET kind = lower(COALESCE(ad.canonical_kind, ad.kind))
  FROM asset_definition ad WHERE ad.id = v.asset_id AND v.kind IS NULL
  AND lower(COALESCE(ad.canonical_kind, ad.kind)) IN ('skill','prompt');
UPDATE variant v SET parent_digest = av.content_digest
  FROM asset_version av WHERE av.id = v.parent_version_id AND v.parent_digest IS NULL;
UPDATE variant SET base_overlay = overlay WHERE base_overlay = '{}'::jsonb AND overlay IS NOT NULL AND overlay <> '{}'::jsonb;

CREATE TABLE IF NOT EXISTS variant_revisions (
  id                 TEXT PRIMARY KEY,
  variant_id         TEXT NOT NULL REFERENCES variant(id),
  revision           INTEGER NOT NULL,
  parent_version_id  TEXT NOT NULL,
  parent_digest      TEXT,
  overlay            JSONB NOT NULL DEFAULT '{}',
  merge_rules        JSONB NOT NULL DEFAULT '{}',
  base_overlay       JSONB NOT NULL DEFAULT '{}',
  note               TEXT,
  created_by         TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (variant_id, revision)
);

CREATE TABLE IF NOT EXISTS variant_conflicts (
  id              TEXT PRIMARY KEY,
  variant_id      TEXT NOT NULL REFERENCES variant(id),
  revision        INTEGER NOT NULL,
  path            TEXT NOT NULL,
  base_value      JSONB,
  ours_value      JSONB,
  theirs_value    JSONB,
  resolution      TEXT CHECK (resolution IS NULL OR resolution IN ('OURS','THEIRS','CUSTOM')),
  resolved_value  JSONB,
  status          TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','RESOLVED')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_by     TEXT,
  resolved_at     TIMESTAMPTZ,
  UNIQUE (variant_id, revision, path)
);
CREATE INDEX IF NOT EXISTS idx_variant_conflicts_variant ON variant_conflicts(variant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS variant_materializations (
  id                        TEXT PRIMARY KEY,
  tenant_id                 TEXT NOT NULL,
  variant_id                TEXT NOT NULL REFERENCES variant(id),
  variant_revision          INTEGER NOT NULL,
  parent_version_id         TEXT NOT NULL,
  parent_digest             TEXT NOT NULL,
  materialization_key       TEXT NOT NULL UNIQUE,
  materializer_version      TEXT NOT NULL,
  canonical_overlay_digest  TEXT NOT NULL,
  output_version_id         TEXT REFERENCES asset_version(id),
  output_content_digest     TEXT,
  created_by                TEXT,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_variant_materializations_variant ON variant_materializations(variant_id, variant_revision);
