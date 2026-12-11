-- EAAGP-001 S5（本体术语、关系、import 闭包、映射评审与候选建议）expand migration.
--
-- 设计依据：implementation-slices.md §6 S5 与 §14.1（复用既有 ontology-studio 路由与
-- ontology_term_mappings 草稿级字段映射；本文件承载 *精确版本* 的术语／关系／import／
-- term-to-term 映射与追加评审，不与草稿级表混用语义）。
--
-- 语义：
--   - stable URI 与版本 URI 分离：term.stable_uri 稳定，version_uri = stable_uri + ':' + version；
--   - 术语 deprecated 必须有 replaced_by（同一本体、无环），历史映射不删除；
--   - mapping 评审状态机 PENDING → REVIEWED / REJECTED，评审事件追加不覆盖；
--   - 自动候选只落 ontology_candidate_suggestions（弱引用），绝不自动创建 REVIEWED mapping。
--
-- 全部语句 IF NOT EXISTS / 内联 CHECK，可重跑（共享 Migration runner 按 ';' 切分，不用 PL/pgSQL）。

CREATE TABLE IF NOT EXISTS ontology_details (
  asset_id      TEXT PRIMARY KEY REFERENCES asset_definition(id),
  tenant_id     TEXT NOT NULL,
  name          TEXT NOT NULL,
  namespace     TEXT NOT NULL,
  version       TEXT NOT NULL DEFAULT 'v1.0',
  status        TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','DEPRECATED')),
  revision      INTEGER NOT NULL DEFAULT 1,
  created_by    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ontology_terms (
  id                  TEXT PRIMARY KEY,
  tenant_id           TEXT NOT NULL,
  ontology_id         TEXT NOT NULL REFERENCES asset_definition(id),
  stable_uri          TEXT NOT NULL,
  version             TEXT NOT NULL,
  version_uri         TEXT NOT NULL,
  label               TEXT NOT NULL,
  description         TEXT,
  data_type           TEXT,
  status              TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','DEPRECATED')),
  replaced_by_term_id TEXT REFERENCES ontology_terms(id),
  revision            INTEGER NOT NULL DEFAULT 1,
  created_by          TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (ontology_id, stable_uri, version),
  UNIQUE (version_uri),
  CHECK (replaced_by_term_id IS NULL OR replaced_by_term_id <> id)
);
CREATE INDEX IF NOT EXISTS idx_ontology_terms_uri ON ontology_terms(ontology_id, stable_uri);

CREATE TABLE IF NOT EXISTS ontology_relations (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL,
  ontology_id     TEXT NOT NULL REFERENCES asset_definition(id),
  source_term_id  TEXT NOT NULL REFERENCES ontology_terms(id),
  target_term_id  TEXT NOT NULL REFERENCES ontology_terms(id),
  relation_type   TEXT NOT NULL,
  domain          TEXT,
  range           TEXT,
  cardinality     TEXT NOT NULL DEFAULT 'many-to-many' CHECK (cardinality IN ('one-to-one','one-to-many','many-to-one','many-to-many')),
  status          TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','DEPRECATED')),
  revision        INTEGER NOT NULL DEFAULT 1,
  created_by      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source_term_id, target_term_id, relation_type),
  CHECK (source_term_id <> target_term_id)
);
CREATE INDEX IF NOT EXISTS idx_ontology_relations_source ON ontology_relations(source_term_id);

CREATE TABLE IF NOT EXISTS ontology_imports (
  id                    TEXT PRIMARY KEY,
  tenant_id             TEXT NOT NULL,
  ontology_id           TEXT NOT NULL REFERENCES asset_definition(id),
  imported_ontology_id  TEXT NOT NULL REFERENCES asset_definition(id),
  imported_version      TEXT NOT NULL,
  required              BOOLEAN NOT NULL DEFAULT true,
  created_by            TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (ontology_id, imported_ontology_id),
  CHECK (ontology_id <> imported_ontology_id)
);
CREATE INDEX IF NOT EXISTS idx_ontology_imports_target ON ontology_imports(imported_ontology_id);

CREATE TABLE IF NOT EXISTS ontology_mappings (
  id                  TEXT PRIMARY KEY,
  tenant_id           TEXT NOT NULL,
  ontology_id         TEXT NOT NULL REFERENCES asset_definition(id),
  source_term_id      TEXT NOT NULL REFERENCES ontology_terms(id),
  target_term_id      TEXT NOT NULL REFERENCES ontology_terms(id),
  relation_type       TEXT NOT NULL DEFAULT 'exactMatch',
  review_status       TEXT NOT NULL DEFAULT 'PENDING' CHECK (review_status IN ('PENDING','REVIEWED','REJECTED')),
  mapping_revision    INTEGER NOT NULL DEFAULT 1,
  input_digest        TEXT NOT NULL,
  evidence            JSONB NOT NULL DEFAULT '[]',
  required            BOOLEAN NOT NULL DEFAULT false,
  candidate           BOOLEAN NOT NULL DEFAULT false,
  created_by          TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_by         TEXT,
  reviewed_at         TIMESTAMPTZ,
  UNIQUE (source_term_id, target_term_id, relation_type),
  CHECK (source_term_id <> target_term_id)
);
CREATE INDEX IF NOT EXISTS idx_ontology_mappings_source ON ontology_mappings(source_term_id, target_term_id);

CREATE TABLE IF NOT EXISTS ontology_mapping_reviews (
  id                TEXT PRIMARY KEY,
  mapping_id        TEXT NOT NULL REFERENCES ontology_mappings(id),
  mapping_revision  INTEGER NOT NULL,
  decision          TEXT NOT NULL CHECK (decision IN ('REVIEWED','REJECTED')),
  reviewer_id       TEXT NOT NULL,
  reason_code       TEXT,
  input_digest      TEXT NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ontology_mapping_reviews_mapping ON ontology_mapping_reviews(mapping_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ontology_candidate_suggestions (
  id            TEXT PRIMARY KEY,
  tenant_id     TEXT NOT NULL,
  ontology_id   TEXT NOT NULL REFERENCES asset_definition(id),
  term_id       TEXT NOT NULL REFERENCES ontology_terms(id),
  source_ref    TEXT NOT NULL,
  confidence    NUMERIC(4,3),
  evidence      JSONB NOT NULL DEFAULT '[]',
  status        TEXT NOT NULL DEFAULT 'SUGGESTED' CHECK (status IN ('SUGGESTED','ACCEPTED','DISMISSED')),
  created_by    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_by   TEXT,
  reviewed_at   TIMESTAMPTZ,
  UNIQUE (ontology_id, term_id, source_ref)
);
CREATE INDEX IF NOT EXISTS idx_ontology_candidate_suggestions_ontology ON ontology_candidate_suggestions(ontology_id, created_at DESC);
