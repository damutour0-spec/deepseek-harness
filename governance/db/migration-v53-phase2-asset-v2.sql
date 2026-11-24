-- EAAGP-PHASE2-P0 / P0-2 Asset Model V2（expand-only，幂等可重放）。
--
-- 依据（FROZEN 输入）：
--   docs/planning/P0-1-对象边界与契约冻结.md §2.1（Asset 生命周期）/§4（Type Definition）/
--     §5.2（加表加列、禁止第二套）/§9.1（P0-2 边界）/§13（Manager 裁定 C1/C4）
--   docs/planning/EAAGP-PHASE2-架构草案-v0.1.md §2.4（表结构）/§2.5（有界 JSONB）/§3（Registry）/§6（权限）
--
-- 约束：
--   1. 只新增表/列/索引/种子；不重命名、不删除、不改写既有冻结内容与 content_digest。
--   2. 旧 asset_definition.status（draft/active/deprecated）与 asset_version.status（ACTIVE/DEPRECATED）
--      继续保留为兼容投影；新权威是 asset_lifecycle_event + asset_version.lifecycle_state。
--   3. 不建第二套资产/Listing 表；asset_type* 挂在既有 asset_definition/asset_version 上。
--   4. 共享 migration runner 以 ';' 切分语句、先剥离 '--' 行注释，因此本文件不使用 PL/pgSQL 块、
--      DO $$、函数或触发器；JSON 字面量中不含 ';' 与 '--'。
--   5. 本批不建 ontology_spec/knowledge_version 等类型详情版本快照（P0-4）；本批只建通用产物/权限/生命周期。

-- ==================== 1. 类型注册（AssetType Registry） ====================
-- code 即 P0-1 的 asset_type_code（契约中的 “type”）；kind 保留为兼容别名。
CREATE TABLE IF NOT EXISTS asset_type (
  code                TEXT PRIMARY KEY,
  display_name        TEXT NOT NULL,
  schema_version      TEXT NOT NULL,
  content_model       TEXT NOT NULL DEFAULT 'bounded_json' CHECK (content_model IN ('typed','bounded_json','hybrid')),
  manifest_type       TEXT,
  delivery_channels   JSONB NOT NULL DEFAULT '[]',
  lifecycle_policy    JSONB NOT NULL DEFAULT '{}',
  limits              JSONB NOT NULL DEFAULT '{}',
  status              TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT asset_type_delivery_channels_bounded CHECK (octet_length(delivery_channels::text) <= 4096),
  CONSTRAINT asset_type_lifecycle_policy_bounded CHECK (octet_length(lifecycle_policy::text) <= 4096),
  CONSTRAINT asset_type_limits_bounded CHECK (octet_length(limits::text) <= 4096)
);

-- 类型 JSON Schema（版本化、只读保留；不覆盖旧版本）+ 校验器/编译器元数据。
CREATE TABLE IF NOT EXISTS asset_type_schema (
  asset_type_code     TEXT NOT NULL REFERENCES asset_type(code),
  schema_version      TEXT NOT NULL,
  json_schema         JSONB NOT NULL,
  validator_id        TEXT,
  compiler_id         TEXT,
  compiler_version    TEXT,
  status              TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (asset_type_code, schema_version),
  CONSTRAINT asset_type_schema_bounded CHECK (octet_length(json_schema::text) <= 1048576)
);

-- 每类型声明的 Evaluator（id + version + 有界 config）；P0-2 只建注册骨架，P0-3 落地实现。
CREATE TABLE IF NOT EXISTS asset_type_evaluator (
  asset_type_code     TEXT NOT NULL REFERENCES asset_type(code),
  evaluator_id        TEXT NOT NULL,
  evaluator_version   TEXT NOT NULL,
  config              JSONB NOT NULL DEFAULT '{}',
  status              TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (asset_type_code, evaluator_id, evaluator_version),
  CONSTRAINT asset_type_evaluator_config_bounded CHECK (octet_length(config::text) <= 4096)
);

-- 每类型声明的 Adapter（类型 → 交付/装载/外部引擎的唯一出口；不得绕过 PDP/PEP）。
CREATE TABLE IF NOT EXISTS asset_type_adapter (
  asset_type_code     TEXT NOT NULL REFERENCES asset_type(code),
  adapter_id          TEXT NOT NULL,
  protocol            TEXT NOT NULL,
  capabilities        JSONB NOT NULL DEFAULT '[]',
  status              TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (asset_type_code, adapter_id),
  CONSTRAINT asset_type_adapter_capabilities_bounded CHECK (octet_length(capabilities::text) <= 4096)
);

-- ==================== 2. 通用产物（编译/打包大对象） ====================
-- 大对象按内容寻址；meta 有界（<=16 KiB），inline_json 仅限有界产物（<=1 MiB）。
-- 文档正文/chunk/图谱/索引二进制禁止进入 asset_version.schema 或单个 JSONB（架构 §2.5）。
CREATE TABLE IF NOT EXISTS asset_artifact (
  artifact_id         TEXT PRIMARY KEY,
  asset_version_id    TEXT NOT NULL REFERENCES asset_version(id),
  tenant_id           TEXT NOT NULL,
  kind                TEXT NOT NULL CHECK (kind IN ('SOURCE','COMPILED','INDEX_SNAPSHOT','EVAL_REPORT','PACKAGE')),
  media_type          TEXT NOT NULL DEFAULT 'application/octet-stream',
  digest              TEXT NOT NULL,
  size_bytes          BIGINT NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  uri                 TEXT,
  inline_json         JSONB,
  meta                JSONB NOT NULL DEFAULT '{}',
  created_by          TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT asset_artifact_meta_bounded CHECK (octet_length(meta::text) <= 16384),
  CONSTRAINT asset_artifact_inline_bounded CHECK (inline_json IS NULL OR octet_length(inline_json::text) <= 1048576),
  CONSTRAINT asset_artifact_location_present CHECK (uri IS NOT NULL OR inline_json IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_asset_artifact_version_kind_digest ON asset_artifact(asset_version_id, kind, digest);
CREATE INDEX IF NOT EXISTS idx_asset_artifact_tenant ON asset_artifact(tenant_id, created_at DESC);

-- ==================== 3. 最小资产权限（AssetPermission ≠ Grant） ====================
-- 最小权限：VIEW（查看）/ EDIT（编辑内容）/ MAINTAIN（维护：发布、生命周期、授权）。
-- 层级：MAINTAIN ⊃ EDIT ⊃ VIEW；显式 DENY 优先（同层及更高层被阻断）。
-- version_id 为空表示资产级授权；非空表示精确版本级授权。
CREATE TABLE IF NOT EXISTS asset_permission (
  id                  TEXT PRIMARY KEY,
  asset_id            TEXT NOT NULL REFERENCES asset_definition(id),
  version_id          TEXT REFERENCES asset_version(id),
  tenant_id           TEXT NOT NULL,
  subject_kind        TEXT NOT NULL CHECK (subject_kind IN ('user','team','role','tenant')),
  subject             TEXT NOT NULL,
  permission          TEXT NOT NULL CHECK (permission IN ('VIEW','EDIT','MAINTAIN')),
  effect              TEXT NOT NULL DEFAULT 'ALLOW' CHECK (effect IN ('ALLOW','DENY')),
  granted_by          TEXT,
  granted_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at          TIMESTAMPTZ,
  revoked_by          TEXT,
  revocation_reason   TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_asset_permission_asset_level
  ON asset_permission(asset_id, subject_kind, subject, permission)
  WHERE revoked_at IS NULL AND version_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_asset_permission_version_level
  ON asset_permission(asset_id, version_id, subject_kind, subject, permission)
  WHERE revoked_at IS NULL AND version_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_asset_permission_lookup
  ON asset_permission(asset_id, subject_kind, subject)
  WHERE revoked_at IS NULL;

-- ==================== 4. 版本生命周期事件（追加写，权威历史） ====================
-- lifecycle_state 是投影；事件是权威。idempotency_key 唯一，保证同事实重复上报不重复记账。
CREATE TABLE IF NOT EXISTS asset_lifecycle_event (
  event_id            TEXT PRIMARY KEY,
  idempotency_key     TEXT NOT NULL UNIQUE,
  tenant_id           TEXT NOT NULL,
  asset_id            TEXT NOT NULL REFERENCES asset_definition(id),
  asset_version_id    TEXT REFERENCES asset_version(id),
  event_type          TEXT NOT NULL,
  from_state          TEXT CHECK (from_state IS NULL OR from_state IN ('DRAFT','VALIDATED','FROZEN','EVALUATED','APPROVED','PUBLISHED','DEPRECATED')),
  to_state            TEXT NOT NULL CHECK (to_state IN ('DRAFT','VALIDATED','FROZEN','EVALUATED','APPROVED','PUBLISHED','DEPRECATED')),
  actor_type          TEXT NOT NULL DEFAULT 'service',
  actor               TEXT,
  reason              TEXT,
  approval_id         TEXT,
  content_digest      TEXT,
  occurred_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_asset_lifecycle_event_version ON asset_lifecycle_event(asset_version_id, occurred_at, event_id);
CREATE INDEX IF NOT EXISTS idx_asset_lifecycle_event_asset ON asset_lifecycle_event(asset_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_asset_lifecycle_event_state ON asset_lifecycle_event(to_state, occurred_at DESC);

-- ==================== 5. 既有表加列（全部可空 / 有默认，旧代码可忽略） ====================
-- asset_version：类型化元数据 + 生命周期投影（旧 status 不重命名、不删除）。
ALTER TABLE asset_version ADD COLUMN IF NOT EXISTS asset_type_code TEXT;
ALTER TABLE asset_version ADD COLUMN IF NOT EXISTS type_schema_version TEXT;
ALTER TABLE asset_version ADD COLUMN IF NOT EXISTS source_digest TEXT;
ALTER TABLE asset_version ADD COLUMN IF NOT EXISTS compiled_digest TEXT;
ALTER TABLE asset_version ADD COLUMN IF NOT EXISTS compiler_version TEXT;
ALTER TABLE asset_version ADD COLUMN IF NOT EXISTS lifecycle_state TEXT CHECK (lifecycle_state IN ('DRAFT','VALIDATED','FROZEN','EVALUATED','APPROVED','PUBLISHED','DEPRECATED'));
ALTER TABLE asset_version ADD COLUMN IF NOT EXISTS lifecycle_state_at TIMESTAMPTZ;
ALTER TABLE asset_version ADD COLUMN IF NOT EXISTS approval_id TEXT;

-- asset_definition：类型标识（kind 降为兼容别名，新查询用 asset_type_code）。
ALTER TABLE asset_definition ADD COLUMN IF NOT EXISTS asset_type_code TEXT;

-- asset_drafts：authoring 侧类型/校验上下文（Studio 草稿仍按 draft 存当前态）。
ALTER TABLE asset_drafts ADD COLUMN IF NOT EXISTS asset_type_code TEXT;
ALTER TABLE asset_drafts ADD COLUMN IF NOT EXISTS schema_version TEXT;

-- asset_dependencies：类型感知关系（版本图权威仍是 asset_dependencies）。
ALTER TABLE asset_dependencies ADD COLUMN IF NOT EXISTS target_type_code TEXT;
ALTER TABLE asset_dependencies ADD COLUMN IF NOT EXISTS declared_digest TEXT;
ALTER TABLE asset_dependencies ADD COLUMN IF NOT EXISTS relation_class TEXT;

CREATE INDEX IF NOT EXISTS idx_asset_version_type ON asset_version(asset_type_code, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_asset_version_lifecycle_state ON asset_version(lifecycle_state);
CREATE INDEX IF NOT EXISTS idx_asset_version_compiled_digest ON asset_version(compiled_digest);
CREATE INDEX IF NOT EXISTS idx_asset_definition_asset_type ON asset_definition(asset_type_code);
CREATE INDEX IF NOT EXISTS idx_asset_dependencies_target_type ON asset_dependencies(target_type_code);

-- ==================== 6. 首批类型种子（Ontology/Tool/Knowledge/Skill） ====================
-- Schema 只建骨架（P0-3 细化 JSON Schema / Compiler）；旧版本 schema 只读，不覆盖。
INSERT INTO asset_type (code, display_name, schema_version, content_model, manifest_type, delivery_channels, lifecycle_policy, limits, status)
VALUES
  ('ontology','Ontology','eaagp.ontology/v1','hybrid','ONTOLOGY','["ARTIFACT"]'::jsonb,'{"requiresApproval":false}'::jsonb,'{"sourceBytes":524288,"compiledBytes":1048576,"maxObjects":500,"maxRules":200}'::jsonb,'active'),
  ('tool','Tool','eaagp.tool/v1','typed','TOOL','["GATEWAY","CONNECTOR"]'::jsonb,'{"requiresApproval":false}'::jsonb,'{"sourceBytes":1048576,"compiledBytes":1048576}'::jsonb,'active'),
  ('knowledge','Knowledge','eaagp.knowledge/v1','hybrid','KB','["CONNECTOR","REFERENCE"]'::jsonb,'{"requiresApproval":false}'::jsonb,'{"sourceBytes":1048576,"compiledBytes":1048576}'::jsonb,'active'),
  ('skill','Skill','eaagp.skill/v1','bounded_json','SKILL','["ARTIFACT"]'::jsonb,'{"requiresApproval":false}'::jsonb,'{"sourceBytes":524288,"compiledBytes":524288}'::jsonb,'active')
ON CONFLICT (code) DO NOTHING;

INSERT INTO asset_type_schema (asset_type_code, schema_version, json_schema, validator_id, compiler_id, compiler_version, status)
VALUES
  ('ontology','eaagp.ontology/v1','{"$schema":"https://json-schema.org/draft/2020-12/schema","title":"eaagp.ontology/v1","type":"object","required":["apiVersion","kind","metadata"],"properties":{"apiVersion":{"type":"string","const":"eaagp.io/v1"},"kind":{"type":"string","const":"Ontology"},"metadata":{"type":"object","required":["name","version"]},"domain":{"type":"object"},"objects":{"type":"array","minItems":1}},"additionalProperties":true,"x-p02-skeleton":true}'::jsonb,'asset-type-structural-skeleton/v1',NULL,NULL,'active'),
  ('tool','eaagp.tool/v1','{"$schema":"https://json-schema.org/draft/2020-12/schema","title":"eaagp.tool/v1","type":"object","required":["runtimeToolName","namespace","description","executionMode","inputSchema","outputSchema","riskClass"],"properties":{"runtimeToolName":{"type":"string"},"namespace":{"type":"string"},"description":{"type":"string"},"executionMode":{"type":"string","enum":["gateway","connector","local"]},"riskClass":{"type":"string"}},"additionalProperties":true,"x-p02-skeleton":true}'::jsonb,'asset-type-structural-skeleton/v1',NULL,NULL,'active'),
  ('knowledge','eaagp.knowledge/v1','{"$schema":"https://json-schema.org/draft/2020-12/schema","title":"eaagp.knowledge/v1","type":"object","required":["description","parserVersion","chunkStrategy","retrievalConfig","sourceRefs"],"properties":{"description":{"type":"string"},"parserVersion":{"type":"string"},"chunkStrategy":{"type":"object"},"retrievalConfig":{"type":"object"},"sourceRefs":{"type":"array","minItems":1}},"additionalProperties":true,"x-p02-skeleton":true}'::jsonb,'asset-type-structural-skeleton/v1',NULL,NULL,'active'),
  ('skill','eaagp.skill/v1','{"$schema":"https://json-schema.org/draft/2020-12/schema","title":"eaagp.skill/v1","type":"object","required":["description","whenToUse","skillMarkdown"],"properties":{"description":{"type":"string"},"whenToUse":{"type":"string"},"skillMarkdown":{"type":"string"},"outputSchema":{"type":"object"}},"additionalProperties":true,"x-p02-skeleton":true}'::jsonb,'asset-type-structural-skeleton/v1',NULL,NULL,'active')
ON CONFLICT (asset_type_code, schema_version) DO NOTHING;

INSERT INTO asset_type_evaluator (asset_type_code, evaluator_id, evaluator_version, config, status)
VALUES
  ('ontology','ontology.schema','1','{}'::jsonb,'active'),
  ('ontology','ontology.semantic','1','{}'::jsonb,'active'),
  ('ontology','ontology.dependency','1','{}'::jsonb,'active'),
  ('tool','tool.input-output-schema','1','{}'::jsonb,'active'),
  ('tool','tool.secret-scan','1','{}'::jsonb,'active'),
  ('tool','tool.risk-param-constraints','1','{}'::jsonb,'active'),
  ('knowledge','knowledge.parser-chunk','1','{}'::jsonb,'active'),
  ('knowledge','knowledge.acl','1','{}'::jsonb,'active'),
  ('knowledge','knowledge.retrieval-smoke','1','{}'::jsonb,'active'),
  ('knowledge','knowledge.source-digest','1','{}'::jsonb,'active'),
  ('skill','skill.content-digest','1','{}'::jsonb,'active'),
  ('skill','skill.secret-scan','1','{}'::jsonb,'active'),
  ('skill','skill.dependency-closure','1','{}'::jsonb,'active'),
  ('skill','skill.regression','1','{}'::jsonb,'active')
ON CONFLICT (asset_type_code, evaluator_id, evaluator_version) DO NOTHING;

INSERT INTO asset_type_adapter (asset_type_code, adapter_id, protocol, capabilities, status)
VALUES
  ('ontology','ontology-artifact','artifact','["ARTIFACT"]'::jsonb,'active'),
  ('tool','tool-gateway','gateway','["GATEWAY"]'::jsonb,'active'),
  ('tool','tool-connector','connector','["CONNECTOR"]'::jsonb,'active'),
  ('knowledge','knowledge-connector','connector','["CONNECTOR"]'::jsonb,'active'),
  ('knowledge','knowledge-reference','reference','["REFERENCE"]'::jsonb,'active'),
  ('skill','skill-artifact','artifact','["ARTIFACT"]'::jsonb,'active')
ON CONFLICT (asset_type_code, adapter_id) DO NOTHING;

-- ==================== 7. 旧数据兼容回填（幂等、只填 NULL、不改写内容/digest） ====================
-- 7.1 asset_definition.asset_type_code：由 canonical_kind（二期 S1 归一）或 kind 派生，仅填 NULL。
UPDATE asset_definition
   SET asset_type_code = regexp_replace(lower(trim(COALESCE(NULLIF(canonical_kind, ''), kind))), '[^a-z0-9_-]+', '-', 'g')
 WHERE asset_type_code IS NULL;

-- 7.2 asset_version.asset_type_code：继承资产类型；type_schema_version 对旧资产保持 NULL（按 legacy 处理）。
UPDATE asset_version av
   SET asset_type_code = ad.asset_type_code
  FROM asset_definition ad
 WHERE ad.id = av.asset_id AND av.asset_type_code IS NULL;

-- 7.3 asset_version.lifecycle_state 回填（P0-1 §2.1.2 冻结规则）：
--     version.status=DEPRECATED → DEPRECATED；
--     definition active + current_version + eval passed → PUBLISHED；
--     eval passed（非当前）→ EVALUATED；其余 → FROZEN。
UPDATE asset_version av
   SET lifecycle_state = CASE
         WHEN av.status = 'DEPRECATED' THEN 'DEPRECATED'
         WHEN ad.status = 'active' AND ad.current_version = av.version AND av.eval_status = 'passed' THEN 'PUBLISHED'
         WHEN av.eval_status = 'passed' THEN 'EVALUATED'
         ELSE 'FROZEN'
       END,
       lifecycle_state_at = COALESCE(av.lifecycle_state_at, av.created_at)
  FROM asset_definition ad
 WHERE ad.id = av.asset_id AND av.lifecycle_state IS NULL;
