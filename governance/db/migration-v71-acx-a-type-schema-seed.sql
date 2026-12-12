-- ACX-A-TYPE-SCHEMA.SEED: seed `asset_type.code=schema` (expand-only, idempotent replay).
--
-- 依据（FROZEN 输入）：
--   .tasks/in-progress/AC-M2-PLAN/m2-task-plan-20261212.md §4.1 ACX-A-TYPE-SCHEMA.SEED
--   .tasks/in-progress/AC-M0-M5-PLAN/m0-m5-production-roadmap.md §3 Schema 列
--     （类型化配置 = dialect `json-schema` / dialectVersion `2020-12`；`schema_details`）
--   docs/planning/EAAGP-PHASE2-架构草案-v0.1.md §1.3.2（Schema 继续用 schema_details authoring）
--   governance/src/schemas/schema-service.ts、governance/src/schemas/validator.ts
--     （SCHEMA_DIALECTS=['json-schema']，SCHEMA_DIALECT_VERSIONS=['2020-12']）
--
-- 约束：
--   1. 只追加类型注册行；不修改 migration-v53 / migration-v58 已注册的类型与 schema 行，
--      不新增第二套内容存储，不触碰 schema_details 的既有语义。
--   2. 可重复应用：INSERT ... ON CONFLICT DO NOTHING；不 UPDATE/DELETE 既有行。
--   3. 共享 migration runner 先剥离 '--' 行注释、再按 ';' 切分，因此本文件不使用 PL/pgSQL、
--      DO 块、函数或触发器；JSON 字面量中不含 ';' 与 '--'。
--   4. 回滚说明见文件末尾（注释形式，不随迁移执行）。
--
-- 种子语义：
--   - Schema 不是 SessionManifest 条目（session-manifest.ts 的 EntryType 无 SCHEMA），
--     故 manifest_type=NULL、delivery_channels=[]；Schema 的冻结版本与 Digest 由 Release 闭包引用，
--     它不直接向节点下发。
--   - Schema 的类型化配置是 dialect=json-schema / dialectVersion=2020-12，历史与新增实例都存在
--     schema_details（schema-service.ts 默认值）。类型 schema 行把这两个值固定为 x-schema-dialect /
--     x-schema-dialect-version，便于读侧与验收直接指出，不改变 schema_details 的写路径。
--   - lifecycle_policy.requiresApproval 保持 false：与 v53/v58 已种子类型一致；本单不改变 M2 §8
--     的审批边界，也不把 Schema 写成已经可消费。
--   - content_model=hybrid：版本内容 asset_version.schema 是有界 JSON（≤1 MiB），dialect/validator
--     元数据在 schema_details。

-- ==================== 1. 类型注册行（asset_type.code=schema） ====================
INSERT INTO asset_type (code, display_name, schema_version, content_model, manifest_type, delivery_channels, lifecycle_policy, limits, status)
VALUES
  ('schema','Schema','eaagp.schema/v1','hybrid',NULL,'[]'::jsonb,'{"requiresApproval":false}'::jsonb,'{"sourceBytes":1048576}'::jsonb,'active')
ON CONFLICT (code) DO NOTHING;

-- ==================== 2. 类型 schema 骨架（eaagp.schema/v1） ====================
-- 只登记 Schema 版本内容的骨架约束；正式 JSON Schema 校验器/编译器不在本单（P0-3 之外另开）。
-- $schema 声明方言与版本；x-schema-dialect / x-schema-dialect-version 与 validator.ts 常量的
-- 取值逐字一致，不发明第二套方言词。
INSERT INTO asset_type_schema (asset_type_code, schema_version, json_schema, validator_id, compiler_id, compiler_version, status)
VALUES
  ('schema','eaagp.schema/v1','{"$schema":"https://json-schema.org/draft/2020-12/schema","title":"eaagp.schema/v1","type":"object","properties":{"$schema":{"type":"string"},"$id":{"type":"string"},"title":{"type":"string"},"description":{"type":"string"},"type":{},"properties":{"type":"object"},"required":{"type":"array","items":{"type":"string"}}},"additionalProperties":true,"x-schema-dialect":"json-schema","x-schema-dialect-version":"2020-12","x-p02-skeleton":true}'::jsonb,'asset-type-structural-skeleton/v1',NULL,NULL,'active')
ON CONFLICT (asset_type_code, schema_version) DO NOTHING;

-- ==================== 3. 迁移后校验（只读，供 runbook 使用） ====================
-- SELECT code, display_name, schema_version, content_model, manifest_type, delivery_channels FROM asset_type WHERE code='schema';
-- SELECT asset_type_code, schema_version, json_schema->>'x-schema-dialect', json_schema->>'x-schema-dialect-version' FROM asset_type_schema WHERE asset_type_code='schema';

-- ==================== 回滚说明（不随迁移执行） ====================
-- 默认回滚 = 停止读取新种子行；不删除已冻结的 Schema 版本内容，不改写 schema_details。
-- 仅确认无读侧依赖（且只在隔离环境/向前修复）时才允许显式删除这两行：
--   DELETE FROM asset_type_schema WHERE asset_type_code='schema' AND schema_version='eaagp.schema/v1';
--   DELETE FROM asset_type WHERE code='schema';
-- 不把删除种子当作恢复通道；历史 Schema 版本与 schema_imports/schema_validations 不随本单删除。
