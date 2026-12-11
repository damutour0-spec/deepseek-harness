-- GAPA-R1-04 package release：SEC 审批的 PackageRelease 消费目标（expand-only，可重放）。
-- 只追加可空列 consumed_package_release_id，并放宽 v66 的目标约束。
-- 资产目标与发布目标互斥：不得把 package id 写入 consumed_asset_version_id。
-- 不 UPDATE 历史审批正文（payload / subject / status / 决策行）。
-- 回滚：停止新的发布消费。不要把已消费行改回 APPROVED。
-- 共享 runner 按分号切分并去掉注释，因此不用 DO 块。

ALTER TABLE approvals ADD COLUMN IF NOT EXISTS consumed_package_release_id TEXT;

ALTER TABLE approvals DROP CONSTRAINT IF EXISTS approvals_consumption_target_chk;
ALTER TABLE approvals ADD CONSTRAINT approvals_consumption_target_chk CHECK (
  (
    consumed_asset_version_id IS NULL
    AND consumed_package_release_id IS NULL
    AND consumed_digest IS NULL
    AND consumed_action IS NULL
    AND consumed_resource IS NULL
  )
  OR (
    consumed_asset_version_id IS NOT NULL
    AND consumed_package_release_id IS NULL
    AND consumed_digest IS NOT NULL
    AND consumed_action IS NOT NULL
    AND consumed_resource IS NOT NULL
  )
  OR (
    consumed_package_release_id IS NOT NULL
    AND consumed_asset_version_id IS NULL
    AND consumed_digest IS NOT NULL
    AND consumed_action IS NOT NULL
    AND consumed_resource IS NOT NULL
  )
) NOT VALID;
ALTER TABLE approvals VALIDATE CONSTRAINT approvals_consumption_target_chk;

CREATE INDEX IF NOT EXISTS approvals_consumed_package_release_idx
  ON approvals (consumed_package_release_id, consumed_digest)
  WHERE consumed_package_release_id IS NOT NULL;
