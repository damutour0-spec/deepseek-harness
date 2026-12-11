-- EAAGP-PHASE2-P0 / P0-4：Ontology 冻结到交付（expand-only，幂等可重放）。
--
-- 依据（FROZEN 输入）：
--   docs/planning/P0-4-Ontology-交付设计输入.md §1（ONTOLOGY Entry / compiled JSON 字节 / loadReport / gate）、
--     §2（RolePackage/BuildArtifact/ReleaseManifest）、§7（实施清单 1/4）；
--   docs/contracts/phase2-ontology-contract.md §5/§6（compiled JSON 形状、sourceDigest/compiledDigest/contentDigest）、
--     §9（toolRefs 闭包）、§11.4（P0-4 freeze adapter 接口）；
--   docs/contracts/asset-lifecycle-events.md（P0-2 事件/审计；本文件不新增事件名，只给冻结产物与 loadReport 落库位置）；
--   docs/contracts/phase2-ontology-artifact-delivery.md（P0-4 新增契约：entry/bytes/loadReport/错误码）。
--
-- 约束：
--   1. 只新增表/索引；不重命名、不删除、不回填改写既有行；P0-2 已注册的 `asset_type_schema`（eaagp.ontology/v1 骨架）
--      **不被覆盖**。若要把 P0-3 正式 JSON Schema 写入 Registry，需新增 schemaVersion 或受控迁移（本卡不做）。
--   2. 共享 migration runner 以 ';' 切分语句、先剥离 '--' 行注释，因此本文件不使用 PL/pgSQL 块、
--      DO $$、函数或触发器；JSON 字面量中不含 ';' 与 '--'。
--   3. `ontology_spec` 是 AssetVersion 的类型详情快照（compiled JSON + 双 digest + descriptor）；
--      `asset_artifact` 仍是内容寻址字节的权威存储（见 P0-4 freeze adapter），两者同一事务写入。
--   4. `session_ontology_load` 持久化节点 loadReport 的 ONTOLOGY 条目（version/digest/schemaVersion），
--      不复制节点本地文件、不代替 `market_ready_evidence`（原始签名证据仍在该表）。

-- ==================== 1. Ontology 类型详情版本快照 ====================
-- 一个 AssetVersion 一行；compiled_json 为规范化 compiled JSON（canonical JSON 字节见 asset_artifact.size_bytes）。
CREATE TABLE IF NOT EXISTS ontology_spec (
  asset_version_id    TEXT PRIMARY KEY REFERENCES asset_version(id),
  tenant_id           TEXT NOT NULL,
  schema_version      TEXT NOT NULL,
  compiler_version    TEXT NOT NULL,
  source_digest       TEXT NOT NULL,
  compiled_digest     TEXT NOT NULL,
  content_digest      TEXT NOT NULL,
  media_type          TEXT NOT NULL DEFAULT 'application/vnd.eaagp.ontology+json',
  source_ref          TEXT,
  compiled_json       JSONB NOT NULL,
  counts              JSONB NOT NULL DEFAULT '{}',
  tool_refs           JSONB NOT NULL DEFAULT '[]',
  dependency_closure  JSONB NOT NULL DEFAULT '{}',
  descriptor          JSONB NOT NULL DEFAULT '{}',
  created_by          TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ontology_spec_compiled_bounded CHECK (octet_length(compiled_json::text) <= 1048576),
  CONSTRAINT ontology_spec_counts_bounded CHECK (octet_length(counts::text) <= 4096),
  CONSTRAINT ontology_spec_tool_refs_bounded CHECK (octet_length(tool_refs::text) <= 16384),
  CONSTRAINT ontology_spec_closure_bounded CHECK (octet_length(dependency_closure::text) <= 16384),
  CONSTRAINT ontology_spec_descriptor_bounded CHECK (octet_length(descriptor::text) <= 16384),
  CONSTRAINT ontology_spec_content_is_compiled CHECK (content_digest = compiled_digest)
);
CREATE INDEX IF NOT EXISTS idx_ontology_spec_compiled_digest ON ontology_spec(compiled_digest);
CREATE INDEX IF NOT EXISTS idx_ontology_spec_tenant ON ontology_spec(tenant_id, created_at DESC);

-- ==================== 2. loadReport 的 ONTOLOGY 条目（governance 侧持久化） ====================
-- 幂等唯一键 (session_id, session_manifest_digest, entry_ref)：同一 Manifest 下同一条目只保留最后一次
-- 通过 Ready 校验的版本/digest/schemaVersion；重新装载（新 nonce）覆盖为最新事实。
-- 不设 market_session 外键：会话按保留策略归档/清理时，装载证据仍应按审计保留期可查。
CREATE TABLE IF NOT EXISTS session_ontology_load (
  load_id                  TEXT PRIMARY KEY,
  tenant_id                TEXT NOT NULL,
  session_id               TEXT NOT NULL,
  session_manifest_id      TEXT,
  session_manifest_digest  TEXT NOT NULL,
  evidence_row_id          TEXT,
  entry_ref                TEXT NOT NULL,
  asset_version_id         TEXT,
  version                  TEXT NOT NULL,
  digest                   TEXT NOT NULL,
  schema_version           TEXT NOT NULL,
  source_digest            TEXT,
  compiler_version         TEXT,
  status                   TEXT NOT NULL,
  metadata                 JSONB NOT NULL DEFAULT '{}',
  received_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT session_ontology_load_metadata_bounded CHECK (octet_length(metadata::text) <= 16384)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_session_ontology_load_unique
  ON session_ontology_load(session_id, session_manifest_digest, entry_ref);
CREATE INDEX IF NOT EXISTS idx_session_ontology_load_tenant
  ON session_ontology_load(tenant_id, received_at DESC);
