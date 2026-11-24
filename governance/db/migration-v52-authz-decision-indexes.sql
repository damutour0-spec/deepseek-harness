-- EAAGP-PHASE1-CLOSURE / task-44：authorization_decisions 查询索引（expand-only）。
-- 依据：docs/contracts/session-observability.md §4.3.5（task-43 登记的「另卡评估」）。
--
-- 评估结论（embedded-postgres PostgreSQL 18.4 + 全量真实迁移，本地实测，非生产库）：
--   · 50,000 行：OBS 详情 loadAuthorizationDecision 的 OR 查询为 Seq Scan + Sort ≈ 6.0ms；
--     只加 (resource) / ((environment->>'sessionId')) 时仍为 Seq Scan ≈ 6.0ms ——
--     OR 中 subject=$3 分支无索引，PostgreSQL 无法构造 BitmapOr，索引不会被使用；
--     再补 subject 索引后走 BitmapOr ≈ 0.36ms（约 16 倍）。
--   · 200,000 行：基线 ≈ 80ms（已超 50ms 判定线），三索引齐备后 ≈ 1.4ms。
--   结论：三索引一并落地；只加契约示例中的前两个对实际 OR 查询无收益。
--
-- 只新增索引，不改列/约束/读写语义；IF NOT EXISTS 保证可重复应用。
-- 运维提示：仓库迁移器逐语句在事务内执行，因此这里用普通 CREATE INDEX（非 CONCURRENTLY）。
-- 生产 8k+ 行预计亚秒级 ACCESS EXCLUSIVE 锁，建议低峰窗口执行；回滚直接 DROP INDEX。
CREATE INDEX IF NOT EXISTS idx_authz_decisions_resource
  ON authorization_decisions (resource);
CREATE INDEX IF NOT EXISTS idx_authz_decisions_env_session
  ON authorization_decisions ((environment->>'sessionId'));
CREATE INDEX IF NOT EXISTS idx_authz_decisions_subject
  ON authorization_decisions (subject);
