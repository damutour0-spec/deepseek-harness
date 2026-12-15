-- item 127：冻结版本记下当时的 asset_drafts.revision。
-- expand-only。不回填历史行，不改 content_digest，不把 source_variant_revision 当作草稿修订。
-- studio_test_runs 没有 content_digest，评估只能用本列对齐夹具的 draft_revision。
-- 本列只在 INSERT 时写入。v72 已撤销表级 UPDATE，投影列授权名单不含本列，eaagp_app 不能事后改它。
ALTER TABLE asset_version ADD COLUMN IF NOT EXISTS draft_revision INTEGER;
