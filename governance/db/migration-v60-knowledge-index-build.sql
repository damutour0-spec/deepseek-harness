-- EAAGP-PHASE2-P1 / P1-3：Knowledge Index Build 派生投影（expand-only，幂等可重放）。
-- 依据（FROZEN 输入）：
--   docs/contracts/phase2-p1-knowledge-model.md §5（表结构/唯一约束/字段语义）、§6（生命周期与事件）
--   docs/adr/0015-knowledge-version-index-build-separation.md
--   docs/contracts/phase2-p1-asset-unified-contract.md §3 扩展点 5（授权派生表）
--
-- 约束：
--   1. 只新增派生表/索引，不修改 asset_definition / asset_version / asset_artifact / v53..v59 既有语义。
--   2. 可重复应用：CREATE TABLE IF NOT EXISTS + CREATE INDEX IF NOT EXISTS，无数据种子、无 UPDATE。
--   3. 共享 migration runner 先剥离 '--' 行注释、再按 ';' 切分，因此本文件不使用 PL/pgSQL。
--   4. 回滚说明见文件末尾（注释形式，不随迁移执行）。
--
-- 语义要点：
--   - 一行 = 外部引擎对某个不可变 Knowledge Version 的**一次**构建事实（1 Version → N Build）。
--   - content_digest / document_manifest_digest 是构建时快照，必须等于 Version 内容值；
--     权威仍为 asset_version.content_digest（本表副本只用于构建校验，不回流改写版本）。
--   - 重建索引不改写 asset_version；失败构建不删除、不覆盖，重试生成新的 index_build_id。
--   - 状态机：PENDING → BUILDING → BUILT → VERIFYING → VERIFIED → PUBLISHED → DEPRECATED，
--     另有终态 FAILED / VERIFY_FAILED；非法迁移由服务层拒绝（409），DB 只约束词表。

CREATE TABLE IF NOT EXISTS knowledge_index_build (
  index_build_id        TEXT PRIMARY KEY,
  tenant_id             TEXT NOT NULL,
  asset_id              TEXT NOT NULL REFERENCES asset_definition(id),
  asset_version_id      TEXT NOT NULL REFERENCES asset_version(id),
  content_digest        TEXT NOT NULL,
  document_manifest_digest TEXT NOT NULL,
  build_spec_digest     TEXT NOT NULL,
  provider_ref          TEXT NOT NULL,
  engine                TEXT NOT NULL,
  engine_version        TEXT,
  engine_dataset_id     TEXT,
  engine_index_version  TEXT,
  engine_config_digest  TEXT NOT NULL,
  status                TEXT NOT NULL DEFAULT 'PENDING'
                          CHECK (status IN ('PENDING','BUILDING','BUILT','VERIFYING','VERIFIED','PUBLISHED','DEPRECATED','FAILED','VERIFY_FAILED')),
  status_reason         TEXT,
  document_count        INTEGER NOT NULL DEFAULT 0 CHECK (document_count >= 0),
  chunk_count           INTEGER NOT NULL DEFAULT 0 CHECK (chunk_count >= 0),
  verification_digest   TEXT,
  verification_probe    JSONB NOT NULL DEFAULT '{}'::jsonb,
  build_evidence        JSONB NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key       TEXT NOT NULL,
  requested_by          TEXT,
  requested_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  built_at              TIMESTAMPTZ,
  verified_at           TIMESTAMPTZ,
  published_at          TIMESTAMPTZ,
  deprecated_at         TIMESTAMPTZ,
  deprecated_by         TEXT,
  deprecate_reason      TEXT,
  revision              INTEGER NOT NULL DEFAULT 1,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT kib_engine_config_digest_chk CHECK (engine_config_digest LIKE 'sha256:%'),
  CONSTRAINT kib_content_digest_chk CHECK (content_digest LIKE 'sha256:%'),
  CONSTRAINT kib_manifest_digest_chk CHECK (document_manifest_digest LIKE 'sha256:%'),
  CONSTRAINT kib_published_fields_chk CHECK (status <> 'PUBLISHED' OR (engine_index_version IS NOT NULL AND verified_at IS NOT NULL)),
  CONSTRAINT kib_deprecated_fields_chk CHECK (status <> 'DEPRECATED' OR deprecated_at IS NOT NULL)
);

-- 幂等键：同租户同一 Idempotency-Key 只对应一条构建事实（异事实由服务层 409）。
CREATE UNIQUE INDEX IF NOT EXISTS kib_idem_uq
  ON knowledge_index_build (tenant_id, idempotency_key);

-- 同一 Version + provider + buildSpec 只允许一个**非失败**构建（失败后可重试新 id）。
CREATE UNIQUE INDEX IF NOT EXISTS kib_spec_uq
  ON knowledge_index_build (asset_version_id, provider_ref, build_spec_digest)
  WHERE status NOT IN ('FAILED','VERIFY_FAILED');

CREATE INDEX IF NOT EXISTS kib_version_idx
  ON knowledge_index_build (asset_version_id, status);
CREATE INDEX IF NOT EXISTS kib_tenant_status_idx
  ON knowledge_index_build (tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS kib_asset_idx
  ON knowledge_index_build (asset_id, created_at DESC);

-- Index Build 生命周期事件（append-only；投影与事件同事务写，idempotency_key 唯一）。
CREATE TABLE IF NOT EXISTS knowledge_index_build_event (
  event_id            TEXT PRIMARY KEY,
  idempotency_key     TEXT NOT NULL UNIQUE,
  tenant_id           TEXT NOT NULL,
  index_build_id      TEXT NOT NULL REFERENCES knowledge_index_build(index_build_id),
  from_status         TEXT CHECK (from_status IS NULL OR from_status IN ('PENDING','BUILDING','BUILT','VERIFYING','VERIFIED','PUBLISHED','DEPRECATED','FAILED','VERIFY_FAILED')),
  to_status           TEXT NOT NULL CHECK (to_status IN ('PENDING','BUILDING','BUILT','VERIFYING','VERIFIED','PUBLISHED','DEPRECATED','FAILED','VERIFY_FAILED')),
  actor_type          TEXT NOT NULL DEFAULT 'service',
  actor               TEXT,
  reason              TEXT,
  occurred_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS kib_event_build_idx
  ON knowledge_index_build_event (index_build_id, occurred_at);
CREATE INDEX IF NOT EXISTS kib_event_tenant_time_idx
  ON knowledge_index_build_event (tenant_id, occurred_at DESC);

-- ==================== 迁移后校验（只读，供 runbook 使用） ====================
-- SELECT table_name FROM information_schema.tables WHERE table_name IN ('knowledge_index_build','knowledge_index_build_event');
-- SELECT indexname FROM pg_indexes WHERE tablename = 'knowledge_index_build' ORDER BY indexname;
-- SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name='knowledge_index_build' ORDER BY ordinal_position;
-- SELECT status, count(*) FROM knowledge_index_build GROUP BY status;

-- ==================== 回滚说明（不随迁移执行） ====================
-- P1-3 为 expand-only 派生表迁移。回滚前提：已停用 /api/v1/knowledge* 写路由，且确认没有 Manifest / RolePackage
-- 引用 knowledge_index_build（P1-5 前默认无引用）。
--   DROP TABLE IF EXISTS knowledge_index_build_event;
--   DROP TABLE IF EXISTS knowledge_index_build;
-- 回滚不删除 asset_version / asset_artifact / asset_audit_event / asset_lifecycle_event：
-- 已冻结的 Knowledge Version 与 Document Manifest 是历史事实，删表后仍可读；重新升级时 build 事实不可恢复
-- （需按 version + engineConfig 重建，重建产生新 index_build_id，符合 ADR-0015「重建不产生新版本」）。
