-- EAAGP-PHASE2-P1 / P1-4：Context Provider 资产化（expand-only，幂等可重放）。
--
-- 依据（FROZEN 输入）：
--   docs/contracts/phase2-p1-manifest-knowledge-context.md §3（CONTEXT 生产者映射）/§5
--   docs/contracts/phase2-p1-asset-unified-contract.md §5.1（context_provider_definitions 扩列）/§6（迁移与兼容）
--   docs/adr/0019-context-provider-vs-context-forge.md（决策 2：Provider 声明资产化，定义降级为运行时注册投影）
--   docs/contracts/phase2-p1-context-implementation-notes.md（本卡实施注记）
--
-- 约束：
--   1. 只追加可空列与索引，不改既有列类型/默认值/语义；既有 provider 行保持 asset_id IS NULL。
--   2. 可重复应用：ADD COLUMN IF NOT EXISTS / CREATE INDEX IF NOT EXISTS / DROP CONSTRAINT IF EXISTS 后重建。
--   3. 共享 migration runner 先剥离 '--' 行注释、再按 ';' 切分，因此本文件不使用 PL/pgSQL、DO 块、
--      函数或触发器；JSON/字符串字面量中不含 ';' 与 '--'。
--   4. 回滚说明见文件末尾（注释形式，不随迁移执行）。
--
-- 历史回填策略（显式、不自动）：
--   - 本次迁移**不做**自动回填。理由：历史 provider 只有运行时注册行，没有对应的 context 资产/版本声明；
--     自动编造 asset_id/asset_version_id/provider_ref 会把「未声明」伪装成「已声明」，违反 fail-closed。
--   - 历史行 asset_id IS NULL → 新 Session 禁止引用（CONTEXT_PROVIDER_ASSET_UNBOUND，409），
--     Studio describe/check-access 仍可读，便于受控回填。
--   - 回填入口是治理 API（不是 SQL）：POST /api/v1/context-providers/:id/bind-asset
--     为历史 provider 建立 context 资产 + eaagp.context/v1 版本（冻结+评估+发布）后回填本表四列。
--   - 回填前后都可重放本迁移；回填不修改 content_digest 计算口径。

-- ==================== 1. 追加可空列（历史行保持 NULL） ====================
-- asset_id：指向 asset_definition(id)，资产类型必须是 context（代码校验，避免迁移期硬失败）。
ALTER TABLE context_provider_definitions ADD COLUMN IF NOT EXISTS asset_id TEXT;

-- asset_version_id：指向 asset_version(id)，其 type_schema_version 必须是 eaagp.context/v1。
ALTER TABLE context_provider_definitions ADD COLUMN IF NOT EXISTS asset_version_id TEXT;

-- provider_ref：与 SessionManifest Entry.providerRef 逐字一致。
-- 形如 ragflow-provider@1.0.0（契约 §1.1 / §5.1 冻结正则；格式在服务层 fail-closed 校验）。
ALTER TABLE context_provider_definitions ADD COLUMN IF NOT EXISTS provider_ref TEXT;

-- delivery：P1 唯一允许值 REFERENCE（代码与契约测试锁定；迁移期允许 NULL 兼容历史行）。
ALTER TABLE context_provider_definitions ADD COLUMN IF NOT EXISTS delivery TEXT;

-- ==================== 2. source_kind 允许值扩展（P1-4 Provider 实现） ====================
-- 新增 ragflow-index：以 P1-3 RAGFlow Adapter（默认确定性 mock）为后端的 Provider。
-- 这是**增量允许值**，既有两个值语义不变；历史行不受影响。
ALTER TABLE context_provider_definitions DROP CONSTRAINT IF EXISTS context_provider_definitions_source_kind_check;
ALTER TABLE context_provider_definitions ADD CONSTRAINT context_provider_definitions_source_kind_check
  CHECK (source_kind IN ('request-facts', 'knowledge-snapshot', 'ragflow-index'));

-- ==================== 3. 索引 ====================
-- 按资产查注册投影（回填/审计常用）。
CREATE INDEX IF NOT EXISTS idx_context_provider_definitions_asset
  ON context_provider_definitions(asset_id);

-- 一个 asset_version 只能被一个 Provider 定义绑定（(asset_version_id, 自然键) 唯一的自然键即 id 主键）。
CREATE UNIQUE INDEX IF NOT EXISTS uq_context_provider_definitions_asset_version
  ON context_provider_definitions(asset_version_id)
  WHERE asset_version_id IS NOT NULL;

-- provider_ref 必须唯一：Manifest Entry / PDP resource 都按它定位 Provider。
CREATE UNIQUE INDEX IF NOT EXISTS uq_context_provider_definitions_provider_ref
  ON context_provider_definitions(provider_ref)
  WHERE provider_ref IS NOT NULL;

-- ==================== 4. 迁移后校验（只读，供 runbook 使用） ====================
-- SELECT column_name, data_type, is_nullable
--   FROM information_schema.columns WHERE table_name='context_provider_definitions' ORDER BY ordinal_position;
-- SELECT id, asset_id, asset_version_id, provider_ref, delivery, status FROM context_provider_definitions ORDER BY id;
-- SELECT count(*) AS unbound FROM context_provider_definitions WHERE asset_id IS NULL;
-- SELECT indexname FROM pg_indexes WHERE tablename='context_provider_definitions' ORDER BY indexname;
-- SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='context_provider_definitions'::regclass;

-- ==================== 回滚说明（不随迁移执行） ====================
-- 只在停用 P1-4 治理路由/Provider 解析之后执行，且不得删除审计事实：
--   DROP INDEX IF EXISTS uq_context_provider_definitions_provider_ref;
--   DROP INDEX IF EXISTS uq_context_provider_definitions_asset_version;
--   DROP INDEX IF EXISTS idx_context_provider_definitions_asset;
--   ALTER TABLE context_provider_definitions DROP CONSTRAINT IF EXISTS context_provider_definitions_source_kind_check;
--   ALTER TABLE context_provider_definitions ADD CONSTRAINT context_provider_definitions_source_kind_check
--     CHECK (source_kind IN ('request-facts', 'knowledge-snapshot'));
--   ALTER TABLE context_provider_definitions DROP COLUMN IF EXISTS delivery;
--   ALTER TABLE context_provider_definitions DROP COLUMN IF EXISTS provider_ref;
--   ALTER TABLE context_provider_definitions DROP COLUMN IF EXISTS asset_version_id;
--   ALTER TABLE context_provider_definitions DROP COLUMN IF EXISTS asset_id;
-- 已发布 Manifest 保持历史可验签（不删历史）；已产生的 authorization_decisions / asset_lifecycle_event
-- / asset_evaluation_runs 行必须保留（审计与生命周期事实不随功能回滚删除）。
