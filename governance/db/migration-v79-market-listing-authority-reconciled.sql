-- GAPC-P0-03：market_listing_revision.authority_reconciled
-- 编号是 v79，紧跟 v78。本文件不改 v72–v78。
--
-- 空值与默认：
--   列是 boolean NOT NULL DEFAULT false。
--   已有行在加列时由默认值变成 false。这不是把它们回填成 true。
--   本文件没有 UPDATE，也不会把任何行写成 true。
--   新插入的草稿不写这一列时仍是 false。只有对账通过的提交路径显式写 true。
--
-- 幂等：ADD COLUMN IF NOT EXISTS。再执行一次不报错，也不改已经写成 false 或 true 的值。
--
-- 子集顺序：
--   只依赖 migration-v31-market-listing.sql 里的 market_listing_revision。
--   不读 role_package，不依赖 v72–v78。跳过 v78 再应用本文件也可以。
--   p17 先跑 v59 之前（其中已经包含 v31 市场表），再跑 v59 之后。
--   本文件登记在 v59 之后，所以 p17 的后半段会在表已经存在时执行本文件。
--
-- 回滚：停用新的提交路径。已写成 true 的实验行在 LAB 作废，不在生产批量改历史。

ALTER TABLE market_listing_revision
  ADD COLUMN IF NOT EXISTS authority_reconciled BOOLEAN NOT NULL DEFAULT false;
