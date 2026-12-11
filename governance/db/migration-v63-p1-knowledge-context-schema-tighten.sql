-- EAAGP-PHASE2-P1 / P1-10（D4）：knowledge/context 正式 JSON Schema 收紧（同版本一次性 UPDATE）。
--
-- 依据（FROZEN 输入）：
--   docs/contracts/phase2-p1-contract-errata-2026-11-25.md §4（D4 validate/schema 目标口径）
--   docs/contracts/phase2-p1-asset-unified-contract.md §2.1/§2.3（skeleton:false 正式 schema）
--   docs/contracts/phase2-p1-knowledge-model.md、phase2-p1-asset-unified-contract.md §5.1（Context）
--
-- 约束与边界：
--   1. 只收紧 v58 登记的 `eaagp.knowledge/v2` / `eaagp.context/v1` 两行；不新增 schema 版本、
--      不改 P0 骨架行（eaagp.knowledge/v1 仍 additionalProperties:true / x-p02-skeleton:true，只读保留）。
--   2. 不新增表/列，不改 asset_type / evaluator / adapter / 任何历史资产版本行。
--   3. 幂等可重放：同一 UPDATE 重复执行结果逐字节一致；WHERE 命中 validator_id 防止误改他人 schema。
--   4. 迁移 runner 先剥离 '--' 行注释再按 ';' 切分，因此本文件不使用 PL/pgSQL / DO 块；
--      JSON 字面量不含单引号、';' 与 '--'（正则用 [.] 表示点，避免反斜杠转义）。
--
-- 前值登记（v58 原文，供回滚）：
--   knowledge/eaagp.knowledge/v2：required = ["schemaVersion","documentManifest"]；additionalProperties=true；
--     properties.schemaVersion/documentManifest/indexBinding；x-p02-skeleton=false。
--   context/eaagp.context/v1：required = ["schemaVersion","provider"]；additionalProperties=true；
--     properties.schemaVersion/provider/providerRef/delivery；x-p02-skeleton=false。
--
-- 回滚（不随迁移执行；仅停用 P1 knowledge/context validate 与构建后允许）：
--   UPDATE asset_type_schema
--      SET json_schema='<v58 原 JSON>'::jsonb
--    WHERE asset_type_code='knowledge' AND schema_version='eaagp.knowledge/v2';
--   UPDATE asset_type_schema
--      SET json_schema='<v58 原 JSON>'::jsonb
--    WHERE asset_type_code='context' AND schema_version='eaagp.context/v1';
--   （v58 原 JSON 见 migration-v58-p1-asset-types.sql:42-43；本迁移不删除任何行。）

-- ==================== 1. eaagp.knowledge/v2：additionalProperties:false + 必填完整 ====================
UPDATE asset_type_schema
   SET json_schema = '{"$schema":"https://json-schema.org/draft/2020-12/schema","title":"eaagp.knowledge/v2","type":"object","additionalProperties":false,"required":["schemaVersion","description","sourceSnapshot","documentManifest","parser","chunking","acl","retrieval","required"],"properties":{"schemaVersion":{"type":"string","const":"eaagp.knowledge/v2"},"description":{"type":"string","minLength":1,"maxLength":2000},"sourceSnapshot":{"type":"object","additionalProperties":false,"required":["sourceId","sourceKind","generation","uriRef","aclRef"],"properties":{"sourceId":{"type":"string"},"sourceKind":{"type":"string"},"generation":{"type":"string"},"uriRef":{"type":"string"},"sourceDigest":{"type":"string","pattern":"^sha256:[0-9a-f]{64}$"},"aclRef":{"type":"string"}}},"documentManifest":{"type":"object","additionalProperties":false,"required":["artifactId","artifactDigest"],"properties":{"artifactId":{"type":"string"},"artifactDigest":{"type":"string","pattern":"^sha256:[0-9a-f]{64}$"},"mediaType":{"type":"string"},"documentCount":{"type":"integer","minimum":0},"chunkCount":{"type":"integer","minimum":0}}},"parser":{"type":"object","additionalProperties":false,"required":["parserId","parserVersion"],"properties":{"parserId":{"type":"string"},"parserVersion":{"type":"string"}}},"chunking":{"type":"object","additionalProperties":false,"required":["strategy","maxChars","overlapChars"],"properties":{"strategy":{"type":"string"},"maxChars":{"type":"integer","minimum":1},"overlapChars":{"type":"integer","minimum":0},"unit":{"type":"string","enum":["CHAR","TOKEN"]}}},"acl":{"type":"object","additionalProperties":false,"required":["aclRef","aclVersion"],"properties":{"aclRef":{"type":"string"},"aclVersion":{"type":"string"},"policyRef":{"type":"string"}}},"retrieval":{"type":"object","additionalProperties":false,"properties":{"mode":{"type":"string","enum":["hybrid","vector","keyword"]},"topK":{"type":"integer","minimum":1,"maximum":100},"scoreThreshold":{"type":"number","minimum":0,"maximum":1},"filtersDigest":{"type":"string","pattern":"^sha256:[0-9a-f]{64}$"}}},"required":{"type":"boolean"}},"x-p1-validator":"eaagp.knowledge-validation/v2","x-p02-skeleton":false}'::jsonb
 WHERE asset_type_code = 'knowledge'
   AND schema_version = 'eaagp.knowledge/v2'
   AND validator_id = 'eaagp.knowledge-validation/v2';

-- ==================== 2. eaagp.context/v1：additionalProperties:false + 必填完整 ====================
UPDATE asset_type_schema
   SET json_schema = '{"$schema":"https://json-schema.org/draft/2020-12/schema","title":"eaagp.context/v1","type":"object","additionalProperties":false,"required":["schemaVersion","provider","providerRef","delivery","required","accessScope"],"properties":{"schemaVersion":{"type":"string","const":"eaagp.context/v1"},"label":{"type":["string","null"]},"provider":{"type":"object","additionalProperties":false,"required":["providerId","providerRef","sourceKind","supportedScopes","freshnessSeconds","authRequirements","config","sections"],"properties":{"providerId":{"type":"string"},"providerRef":{"type":"string","pattern":"^[a-z0-9][a-z0-9._-]{0,127}@[0-9]+[.][0-9]+[.][0-9]+$"},"sourceKind":{"type":"string","enum":["request-facts","knowledge-snapshot","ragflow-index"]},"supportedScopes":{"type":"array","items":{"type":"string"}},"freshnessSeconds":{"type":"integer","minimum":1,"maximum":86400},"authRequirements":{"type":"object","required":["roles"],"properties":{"roles":{"type":"array","items":{"type":"string"}}}},"config":{"type":"object"},"required":{"type":"boolean"},"sections":{"type":"array","minItems":1,"items":{"type":"string"}}}},"providerRef":{"type":"string","pattern":"^[a-z0-9][a-z0-9._-]{0,127}@[0-9]+[.][0-9]+[.][0-9]+$"},"delivery":{"type":"string","const":"REFERENCE"},"required":{"type":"boolean"},"accessScope":{"type":"string","pattern":"^(tenant|data-scope|org-position|user):[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$"},"capabilities":{"type":"object"}},"x-p1-validator":"eaagp.context-validation/v1","x-p02-skeleton":false}'::jsonb
 WHERE asset_type_code = 'context'
   AND schema_version = 'eaagp.context/v1'
   AND validator_id = 'eaagp.context-validation/v1';

-- ==================== 3. 迁移后校验（只读，供 runbook 使用） ====================
-- SELECT asset_type_code, schema_version, validator_id, json_schema->>'x-p02-skeleton' AS skeleton,
--        json_schema->>'additionalProperties' AS additional_properties,
--        jsonb_array_length(json_schema->'required') AS required_count
--   FROM asset_type_schema
--  WHERE (asset_type_code, schema_version) IN (('knowledge','eaagp.knowledge/v2'), ('context','eaagp.context/v1'))
--  ORDER BY 1;
