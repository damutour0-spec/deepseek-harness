-- GAPA-R1-04：SEC 审批消费目标（expand-only，可重放）。
-- 只追加可空列与约束，不 UPDATE 历史审批正文（payload / subject / status / 决策行）。
-- 消费状态仍用既有 status=CONSUMED 与 consumed_at。本文件记录消费目标：
-- 版本、Digest、动作、资源、审批人。ActionExecution 的 action_execution_id 语义不变。
-- 回滚：停止新的消费转换。不要把已消费行改回 APPROVED。纠正用追加反向记录。
-- 共享 runner 按分号切分并去掉注释，因此不用 DO 块。

ALTER TABLE approvals ADD COLUMN IF NOT EXISTS consumed_asset_version_id TEXT;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS consumed_digest TEXT;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS consumed_action TEXT;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS consumed_resource TEXT;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS consumed_approver_id TEXT;

ALTER TABLE approvals DROP CONSTRAINT IF EXISTS approvals_consumption_target_chk;
ALTER TABLE approvals ADD CONSTRAINT approvals_consumption_target_chk CHECK (
  (consumed_asset_version_id IS NULL AND consumed_digest IS NULL AND consumed_action IS NULL AND consumed_resource IS NULL)
  OR (consumed_asset_version_id IS NOT NULL AND consumed_digest IS NOT NULL AND consumed_action IS NOT NULL AND consumed_resource IS NOT NULL)
) NOT VALID;
ALTER TABLE approvals VALIDATE CONSTRAINT approvals_consumption_target_chk;

CREATE INDEX IF NOT EXISTS approvals_consumed_version_digest_idx
  ON approvals (consumed_asset_version_id, consumed_digest)
  WHERE consumed_asset_version_id IS NOT NULL;
