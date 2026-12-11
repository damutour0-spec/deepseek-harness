-- EAAGP-PHASE2-P1 / D3（P1-C4a）：租户级配置覆盖（tenant_config，expand-only）。
--
-- 依据：
--   docs/ops/d3-acceptance-tenant-config-plan.md（验收租户 tenant-a required=true；全局保持 false）
--   docs/adr/0022-tenant-config-override.md（优先级：租户 > 全局 > 内置默认；回滚/兼容/fail-safe）
--   docs/ops/d3-tenant-config-implementation.md（实现与验证记录）
--
-- 语义：
--   1. 一行 = 某租户对某个已登记配置键的**显式覆盖**；无行 = 回落全局层（env / 内置默认）。
--   2. 优先级：tenant_config 行 > 全局层 > 内置默认。全局 false 不得覆盖租户 true。
--   3. 覆盖值非法（无法严格解释为该键类型）→ 读侧忽略并回落全局层（fail-safe），
--      不会因为一条坏行把安全门打开或把会话创建打挂。
--   4. 本迁移**只建表**：不写入任何租户行、不修改 env、不改变任何既有开关默认值。
--      tenant-a 的 required=true 属生产配置变更，须另行授权（本卡不执行）。
--
-- 回滚：
--   DROP TABLE IF EXISTS tenant_config;
--   （删除的是覆盖事实本身；回滚后所有租户回到全局层，行为与引入覆盖前一致。
--    若只想回滚单个租户：DELETE FROM tenant_config WHERE tenant_id=... AND config_key=...）
--
-- 约束：
--   - 迁移 runner 先剥离 '--' 行注释再按 ';' 切分，本文件不使用 PL/pgSQL / DO 块；
--   - 仅 expand：不触碰现有表、列、索引与数据。

CREATE TABLE IF NOT EXISTS tenant_config (
  tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  config_key  TEXT NOT NULL,
  value       JSONB NOT NULL,
  revision    INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by  TEXT,
  note        TEXT,
  PRIMARY KEY (tenant_id, config_key)
);

-- 按配置键跨租户查询（运维排查「哪些租户覆盖了某键」）；判定路径只用主键。
CREATE INDEX IF NOT EXISTS tenant_config_key_idx ON tenant_config (config_key);
