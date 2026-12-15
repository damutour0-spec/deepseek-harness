-- item 125：eaagp_app 不能 UPDATE skill.content_digest。
-- 编号是 v77，紧跟 v76（migration-v76-asset-version-draft-revision.sql）。
-- 不改 v72 / v75 / v76 的文本。skill 表和 content_digest 列自 schema.sql 与
-- migration-v31-skill-manifest.sql 起就存在，本文件不建表、不加列。
--
-- 列级 REVOKE 撤不掉表级 UPDATE。v72 曾 GRANT UPDATE ON ALL TABLES，所以这里先
-- REVOKE 表级 UPDATE，再把 UPDATE 只授回 content_digest 以外的列，并显式 REVOKE
-- 该列，避免留下列级授权。SELECT / INSERT 保持。DELETE 不在本卡范围，不收回。
-- 应用仍要改 description、when_to_use、content、version、status 等列。
--
-- mfg 是表所有者。所有者和超级用户绕过 GRANT / REVOKE。本文件不动所有者，
-- 不创建角色，不写口令。角色由 migrations.mjs ensureEaagpAppRole 在应用本文件前
-- 确保（NOLOGIN，已存在则跳过）。运行时改连 eaagp_app 是后续部署，不在这里，不碰生产。
--
-- GRANT / REVOKE 可重入。不要在 v77 之后单独重放 v72：v72 的全库 GRANT UPDATE
-- 会把 skill 的表级 UPDATE 授回去，content_digest 又能改。重放时按顺序先 v72，
-- 再 v75，再 v77。
--
-- 没有数据变更，没有 DROP，没有触发器，没有 RULE，没有 PL/pgSQL，没有 DO 块。
-- 回滚说明（只写在注释里，不执行）：不要把 content_digest 的 UPDATE 授回 eaagp_app。

REVOKE UPDATE ON TABLE skill FROM eaagp_app;

REVOKE UPDATE (content_digest) ON TABLE skill FROM eaagp_app;

GRANT SELECT, INSERT ON TABLE skill TO eaagp_app;

GRANT UPDATE (
  id,
  name,
  description,
  when_to_use,
  content,
  version,
  source_run_id,
  status,
  updated_at
) ON TABLE skill TO eaagp_app;
