-- EAAGP-PHASE2-P1 / P1-2：Tool 资产统一治理链路（expand-only，幂等可重放）。
--
-- 依据（FROZEN 输入）：
--   docs/contracts/phase2-p1-asset-unified-contract.md §2（类型注册）/§6（迁移与兼容）
--   docs/contracts/phase2-p1-tool-model.md §1（三对象边界）/§2（Tool v2 / MCP Server v1）/§3（digest）
--   docs/adr/0014-unified-asset-model-tool-knowledge-context.md
--   docs/planning/EAAGP-PHASE2-P1-1-P0差距与改动点清单-v1.0.md A-01、T-02、I-06
--
-- 约束：
--   1. 只追加类型/版本/评估器/适配器行与可空列；不修改 migration-v53 已注册的 P0 骨架 schema 行。
--   2. 可重复应用：INSERT ... ON CONFLICT DO NOTHING + UPDATE 只命中目标值 + ADD COLUMN IF NOT EXISTS。
--   3. 共享 migration runner 先剥离 '--' 行注释、再按 ';' 切分，因此本文件不使用 PL/pgSQL、
--      DO 块、函数或触发器；JSON 字面量中不含 ';' 与 '--'。
--   4. 回滚说明见文件末尾（注释形式，不随迁移执行）。
--
-- 回填说明：
--   - asset_type.manifest_type：knowledge 由 P0 的 'KB' 改为 'KNOWLEDGE'（只读历史 KB Entry 仍可被
--     normalizeManifestEntries 读取，新构建必须不产出 KB/MEMORY）。
--   - tool/knowledge 的 schema_version 指针保持 P0 值（eaagp.tool/v1 / eaagp.knowledge/v1），
--     新版本通过显式 schemaVersion 引用；不改写 P0 类型行，避免历史解析口径漂移。

-- ==================== 1. 追加 asset_type 行（context / mcp-server） ====================
-- context：Context Provider 声明，可进入 SessionManifest（CONTEXT + REFERENCE）。
-- mcp-server：Tool 的 MCP 提供者声明，不是可交付 Entry（manifest_type = NULL）。
INSERT INTO asset_type (code, display_name, schema_version, content_model, manifest_type, delivery_channels, lifecycle_policy, limits, status)
VALUES
  ('context','Context Provider','eaagp.context/v1','bounded_json','CONTEXT','["REFERENCE"]'::jsonb,'{"requiresApproval":false}'::jsonb,'{"sourceBytes":262144,"compiledBytes":262144}'::jsonb,'active'),
  ('mcp-server','MCP Server','eaagp.mcp-server/v1','bounded_json',NULL,'[]'::jsonb,'{"requiresApproval":false}'::jsonb,'{"sourceBytes":262144}'::jsonb,'active')
ON CONFLICT (code) DO NOTHING;

-- ==================== 2. knowledge.manifest_type：KB → KNOWLEDGE（数据更新，可回滚） ====================
UPDATE asset_type
   SET manifest_type = 'KNOWLEDGE', updated_at = now()
 WHERE code = 'knowledge' AND manifest_type = 'KB';

-- ==================== 3. 追加 schema 版本（P0 骨架 v1 只读保留，不覆盖） ====================
-- tool v2：正式内容模型（provider / protocol / schema digest / security.permissionRef）。
-- 校验器 id 与代码常量一致：eaagp.tool-validation/v2；skeleton=false。
INSERT INTO asset_type_schema (asset_type_code, schema_version, json_schema, validator_id, compiler_id, compiler_version, status)
VALUES
  ('tool','eaagp.tool/v2','{"$schema":"https://json-schema.org/draft/2020-12/schema","title":"eaagp.tool/v2","type":"object","required":["schemaVersion","id","name","runtimeToolName","provider","protocol","protocolVersion","executionMode","schema","security","namespace"],"properties":{"schemaVersion":{"type":"string","const":"eaagp.tool/v2"},"id":{"type":"string","pattern":"^tool[.][a-z0-9][a-z0-9._-]{1,120}$"},"name":{"type":"string"},"runtimeToolName":{"type":"string"},"provider":{"type":"object","required":["assetId","assetVersionId","mcpServerName"]},"protocol":{"type":"string","enum":["MCP"]},"protocolVersion":{"type":"string"},"executionMode":{"type":"string","enum":["gateway","connector","local"]},"schema":{"type":"object","required":["inputDigest","outputDigest","inputSchema","outputSchema"]},"security":{"type":"object","required":["permissionRef","riskClass","dataScopes","requiresApproval"]},"namespace":{"type":"string"},"riskLevel":{"type":"string"}},"additionalProperties":true,"x-p1-validator":"eaagp.tool-validation/v2","x-p02-skeleton":false}'::jsonb,'eaagp.tool-validation/v2',NULL,NULL,'active'),
  ('knowledge','eaagp.knowledge/v2','{"$schema":"https://json-schema.org/draft/2020-12/schema","title":"eaagp.knowledge/v2","type":"object","required":["schemaVersion","documentManifest"],"properties":{"schemaVersion":{"type":"string","const":"eaagp.knowledge/v2"},"documentManifest":{"type":"object"},"indexBinding":{"type":"object"}},"additionalProperties":true,"x-p1-validator":"eaagp.knowledge-validation/v2","x-p02-skeleton":false}'::jsonb,'eaagp.knowledge-validation/v2',NULL,NULL,'active'),
  ('context','eaagp.context/v1','{"$schema":"https://json-schema.org/draft/2020-12/schema","title":"eaagp.context/v1","type":"object","required":["schemaVersion","provider"],"properties":{"schemaVersion":{"type":"string","const":"eaagp.context/v1"},"provider":{"type":"object"},"providerRef":{"type":"string"},"delivery":{"type":"string","enum":["REFERENCE"]}},"additionalProperties":true,"x-p1-validator":"eaagp.context-validation/v1","x-p02-skeleton":false}'::jsonb,'eaagp.context-validation/v1',NULL,NULL,'active'),
  ('mcp-server','eaagp.mcp-server/v1','{"$schema":"https://json-schema.org/draft/2020-12/schema","title":"eaagp.mcp-server/v1","type":"object","required":["schemaVersion","serverName","transport","protocolVersion","toolAllowlist"],"properties":{"schemaVersion":{"type":"string","const":"eaagp.mcp-server/v1"},"serverName":{"type":"string","pattern":"^[a-z][a-z0-9-]{1,31}$"},"transport":{"type":"string","enum":["stdio","http"]},"endpointRef":{"type":"string"},"secretRef":{"type":"string"},"protocolVersion":{"type":"string"},"toolAllowlist":{"type":"array","minItems":1},"capabilities":{"type":"array"},"connectorRef":{"type":"string"}},"additionalProperties":true,"x-p1-validator":"eaagp.mcp-server-validation/v1","x-p02-skeleton":false}'::jsonb,'eaagp.mcp-server-validation/v1',NULL,NULL,'active')
ON CONFLICT (asset_type_code, schema_version) DO NOTHING;

-- ==================== 4. 追加 evaluator / adapter 行（不改 P0 行） ====================
INSERT INTO asset_type_evaluator (asset_type_code, evaluator_id, evaluator_version, config, status)
VALUES
  ('tool','tool.permission-ref','1','{}'::jsonb,'active'),
  ('knowledge','knowledge.digest','1','{}'::jsonb,'active'),
  ('knowledge','knowledge.index-binding','1','{}'::jsonb,'active'),
  ('context','context.provider-contract','1','{}'::jsonb,'active'),
  ('mcp-server','mcp-server.transport','1','{}'::jsonb,'active')
ON CONFLICT (asset_type_code, evaluator_id, evaluator_version) DO NOTHING;

INSERT INTO asset_type_adapter (asset_type_code, adapter_id, protocol, capabilities, status)
VALUES
  ('knowledge','knowledge-reference','reference','["REFERENCE"]'::jsonb,'active'),
  ('context','context-reference','reference','["REFERENCE"]'::jsonb,'active')
ON CONFLICT (asset_type_code, adapter_id) DO NOTHING;

-- ==================== 5. tool_invocations 接线（P0 表 0 写入方缺口） ====================
-- P0 表已存在（migration-v31-detailed.sql），此处只追加可空列；不修改既有列/约束/语义。
-- 本次接线写入：tenant / session / task / tool / decision / result / digest。
ALTER TABLE tool_invocations ADD COLUMN IF NOT EXISTS tenant_id TEXT;
ALTER TABLE tool_invocations ADD COLUMN IF NOT EXISTS session_id TEXT;
ALTER TABLE tool_invocations ADD COLUMN IF NOT EXISTS session_manifest_id TEXT;
ALTER TABLE tool_invocations ADD COLUMN IF NOT EXISTS tool_asset_id TEXT;
ALTER TABLE tool_invocations ADD COLUMN IF NOT EXISTS runtime_tool_name TEXT;
ALTER TABLE tool_invocations ADD COLUMN IF NOT EXISTS tool_content_digest TEXT;
ALTER TABLE tool_invocations ADD COLUMN IF NOT EXISTS tool_contract_digest TEXT;
ALTER TABLE tool_invocations ADD COLUMN IF NOT EXISTS request_id TEXT;
ALTER TABLE tool_invocations ADD COLUMN IF NOT EXISTS result_status TEXT;
ALTER TABLE tool_invocations ADD COLUMN IF NOT EXISTS result_digest TEXT;
ALTER TABLE tool_invocations ADD COLUMN IF NOT EXISTS result_json JSONB;
ALTER TABLE tool_invocations ADD COLUMN IF NOT EXISTS occurred_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_tool_invocations_tenant_time ON tool_invocations(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tool_invocations_tool_version ON tool_invocations(tool_version_id);
CREATE INDEX IF NOT EXISTS idx_tool_invocations_session ON tool_invocations(session_id);
CREATE INDEX IF NOT EXISTS idx_tool_invocations_decision ON tool_invocations(authz_decision_id);
CREATE INDEX IF NOT EXISTS idx_tool_invocations_request ON tool_invocations(request_id);

-- ==================== 6. 迁移后校验（只读，供 runbook 使用） ====================
-- SELECT code, schema_version, manifest_type, delivery_channels FROM asset_type ORDER BY code;
-- SELECT asset_type_code, schema_version, validator_id FROM asset_type_schema ORDER BY 1, 2;
-- SELECT column_name FROM information_schema.columns WHERE table_name = 'tool_invocations' ORDER BY ordinal_position;

-- ==================== 回滚说明（不随迁移执行） ====================
-- P1-2 的 expand-only 回滚只允许在停用 P1 工具路由/运行时之后执行，且不得删除历史审计/调用行：
--   UPDATE asset_type SET manifest_type = 'KB', updated_at = now() WHERE code = 'knowledge' AND manifest_type = 'KNOWLEDGE';
--   DELETE FROM asset_type_adapter WHERE (asset_type_code, adapter_id) IN (('knowledge','knowledge-reference'), ('context','context-reference'));
--   DELETE FROM asset_type_evaluator WHERE (asset_type_code, evaluator_id, evaluator_version) IN
--     (('tool','tool.permission-ref','1'), ('knowledge','knowledge.digest','1'), ('knowledge','knowledge.index-binding','1'),
--      ('context','context.provider-contract','1'), ('mcp-server','mcp-server.transport','1'));
--   DELETE FROM asset_type_schema WHERE (asset_type_code, schema_version) IN
--     (('tool','eaagp.tool/v2'), ('knowledge','eaagp.knowledge/v2'), ('context','eaagp.context/v1'), ('mcp-server','eaagp.mcp-server/v1'));
--   DELETE FROM asset_type WHERE code IN ('context','mcp-server');
--   ALTER TABLE tool_invocations DROP COLUMN IF EXISTS tenant_id, DROP COLUMN IF EXISTS session_id,
--     DROP COLUMN IF EXISTS session_manifest_id, DROP COLUMN IF EXISTS tool_asset_id,
--     DROP COLUMN IF EXISTS runtime_tool_name, DROP COLUMN IF EXISTS tool_content_digest,
--     DROP COLUMN IF EXISTS tool_contract_digest, DROP COLUMN IF EXISTS request_id,
--     DROP COLUMN IF EXISTS result_status, DROP COLUMN IF EXISTS result_digest,
--     DROP COLUMN IF EXISTS result_json, DROP COLUMN IF EXISTS occurred_at;
--   DROP INDEX IF EXISTS idx_tool_invocations_tenant_time, idx_tool_invocations_tool_version,
--     idx_tool_invocations_session, idx_tool_invocations_decision, idx_tool_invocations_request;
-- 已产生的 tool_invocations/authorization_decisions 行必须保留（审计事实不随功能回滚删除）。
