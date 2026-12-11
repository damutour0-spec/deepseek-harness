-- P0-5b：节点 capability 上报（expand-only、幂等）。
--
-- 事实：node-agent 在每个节点心跳 `POST /api/v1/nodes/:id/heartbeat`
-- 上报 `{ capabilities: ['ontology.artifact.v1', ...] }`；治理面规范化后落库。
-- DELIV 会话签发按该能力决定是否下发 ONTOLOGY Entry（旧节点无该字段 → 默认不下发）。
--
-- 回滚：停用按节点的 gate（回退 EAAGP_ONTOLOGY_DELIVERY 环境变量）后可删除本列；
-- 不影响既有资产/Manifest。历史节点默认 `[]`（“未声明能力”），不推断、不回填。
ALTER TABLE node ADD COLUMN IF NOT EXISTS capabilities JSONB NOT NULL DEFAULT '[]'::jsonb;
