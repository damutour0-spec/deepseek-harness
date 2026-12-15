-- item 127：冻结版本记下当时的 asset_drafts.revision。
-- 编号是 v76。v75 是 item 110 的审计 REVOKE（migration-v75-audit-append-only-revoke.sql），
-- 本文件不读取、不修改那些审计表，也不依赖该文件是否已经应用。
-- 只要 asset_version 已存在（v31 起）即可：
--   先 v75 后 v76，或迁移子集里没有 v75、只应用本文件，结果都是同一可空列。
-- expand-only，可重入。不回填历史行，不改 content_digest，不把 source_variant_revision 当作草稿修订。
-- studio_test_runs 没有 content_digest，评估只能用本列对齐夹具的 draft_revision。
-- 本列只在 INSERT 时写入。v72 已撤销表级 UPDATE，投影列授权名单不含本列，eaagp_app 不能事后改它。
-- 本文件不 GRANT，因此不会把 v75 撤销过的审计表权限授回去。
ALTER TABLE asset_version ADD COLUMN IF NOT EXISTS draft_revision INTEGER;
