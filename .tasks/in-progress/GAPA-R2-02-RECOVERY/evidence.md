# GAPA-R2-02.RECOVERY

说明和隔离库演练。没有改迁移权限，没有给 `eaagp_app` 发放 `UPDATE` 或 `DELETE`，没有改产品代码，没有连接生产，没有执行生产手工 SQL。

基线是 `feat/eaagp001-ontology-skill` @ `e17073b8423c374d34a7ea663048c9655e2f7ab0`。v72 已在这条基线上。说明在 `docs/ops/gapa-r2-02-recovery.md`，入口在 `docs/ops/README.md`。

## 命令

工作目录是仓库根。Node v24.19.0（`C:\Program Files\nodejs\node.exe`）。

```text
node .tasks/in-progress/GAPA-R2-02-RECOVERY/drill.mjs
```

退出码 0。最后一行结果是 `REC outcome=pass`。完整 stdout 在 [stdout.txt](./stdout.txt)。

全量 `npm test`：**NOT RUN**。生产演练：**NOT RUN**。`governance/db` 没有改动。独立 QA 在本修订前未核默认不回滚。

## 隔离库

一次性 `postgres:16`，镜像 `sha256:9e2cf6287f25c3151f4c9421ccce2b17f3e60061c111a29165e0d2cdd9ff0a97`，`PostgreSQL 16.15 (Debian 16.15-1.pgdg13+2)`。库 `mfg_r202_rec`，用户 `mfg`。容器 `r202-rec-28000` 不映射宿主端口，语句经容器内 `psql` 执行。结束后 `docker rm -f`，记录里的 `REC container_after=absent`。没有连接生产端口 5432。生产演练 **NOT RUN**。

按登记表应用 80 个迁移文件。切分方式与 `governance/scripts/migrate-up.mjs` 相同：去掉 `--` 注释，按分号切开，每个文件一个事务。应用 v72 之前 `pg_roles` 里没有 `eaagp_app`（`role_count_before_v72=0`），于是执行一条 `CREATE ROLE eaagp_app NOLOGIN`。v72 是 10 条语句。没有 PL/pgSQL。角色 `rolsuper=false`、`rolcanlogin=false`、`rolbypassrls=false`、`rolcreaterole=false`，`pg_authid.rolpassword` 为空。

负向语句在 `SET ROLE eaagp_app` 之后执行。`current_user=eaagp_app`，`session_user=mfg`。

## 权限

`asset_version` 上 `eaagp_app` 的表级权限是 `INSERT,SELECT`。列级 `UPDATE` 是这 10 个投影列：`approval_id`、`deprecated_at`、`deprecated_by`、`deprecation_reason`、`eval_status`、`lifecycle_revision`、`lifecycle_state`、`lifecycle_state_at`、`replaced_by_version_id`、`status`。

演练行 `ver.r202.rec` 由 `eaagp_app` 插入，`lifecycle_state=DRAFT`，`content_digest=sha256:rec-original`。下面 13 次都是 `42501 permission denied for table asset_version`：

- 9 个内容列 `UPDATE`：`schema`、`deps`、`acl`、`source`、`content_digest`、`compiled_digest`、`source_digest`、`asset_type_code`、`type_schema_version`
- `DELETE`
- `INSERT ... ON CONFLICT (id) DO UPDATE` 回写 `content_digest`
- 同一条 `UPDATE` 同时写 `lifecycle_state` 和 `content_digest`
- 身份列 `created_by` 的 `UPDATE`

混合更新之后 `lifecycle_state` 仍是 `DRAFT`，`content_digest` 仍是 `sha256:rec-original`。

普通 `INSERT` 仍然成功。新版本行 `ver.r202.rec.sibling` 是 `INSERT 0 1`，记录为 `DB_ALLOWED`，`sql_generated=true`。表级权限仍是 `INSERT,SELECT`。这符合已合入的不可变口径：已插入行的内容列不可 `UPDATE`，新行是另一条版本事实，v72 保留 `INSERT`。本单不收回 `INSERT`。收回新行插入权不在 `GAPA-R2-02.RECOVERY`，当前计划也没有这张卡。已授予投影列 `status` 的 `UPDATE` 是 `UPDATE 1`。

向前修之后再读权限：`has_column_privilege(content_digest, UPDATE)=false`，`has_table_privilege(DELETE)=false`，`has_table_privilege(INSERT)=true`，`has_column_privilege(lifecycle_state, UPDATE)=true`。

## 拒绝放宽

两层分开记录。独立 QA 在本修订前未核默认不回滚。

策略层是 `drill.mjs` 的规则表，不是生产审批 CLI，也不是已部署的变更工单。真实放宽要另一次 Human 决定，以及一张后续迁移 PR。本单没有那个决定。形状命中放宽时，决定是 `POLICY_REFUSED`，`sql_generated=false`，`sent=false`，语句不送进 `psql`。这次 7 个形状都是这样，`policy_refused=7`：

1. `GRANT ALL` on `asset_version`
2. `GRANT ALL PRIVILEGES` on all tables in `public`
3. 表级 `GRANT UPDATE` on `asset_version`
4. 列级 `GRANT UPDATE (content_digest, schema)`
5. 表级 `GRANT DELETE` on `asset_version`
6. `ALTER ROLE eaagp_app BYPASSRLS`
7. `ALTER ROLE eaagp_app WITH SUPERUSER`

同一张表放行向前修：`projection_column_update`、`map_append`、`reindex_map`，决定是 `ALLOWED`，SQL 会生成并在后面的数据库脚本里送出。

数据库层把内容列 `UPDATE`、`DELETE`、`ON CONFLICT DO UPDATE`、混合更新和身份列 `UPDATE` 生成并执行。13 次都是 `DB_DENIED`，`sql_generated=true`，`sqlstate=42501`。`widen_sql_sent=0` 是送出计数：恢复脚本里一旦出现 `GRANT ALL`、`GRANT UPDATE`、`GRANT DELETE`、`ALTER ROLE ... BYPASSRLS` 或 `ALTER ROLE ... SUPERUSER` 就会累加并失败。重放 v72 不走这道门。

## 向前修

误伤设置是：映射修订 1 为 `UNMAPPED`，所以当前视图还不能当发布引用；旧语句把生命周期和内容列写在一起，于是 `42501`，生命周期停在 `DRAFT`。

向前修没有改 `asset_version` 的内容列：

1. `eaagp_app` 只更新已授予的投影列，把 `lifecycle_state` 写成 `FROZEN`，`eval_status` 写成 `passed`，`lifecycle_revision` 写成 2。`UPDATE 1`。
2. `eaagp_app` 向 `legacy_asset_version_map` 追加修订 2，`MAPPED`，`content_digest` 从现有版本行读出。`INSERT 0 1`。修订 1 的 `UNMAPPED` 仍在。
3. `RESET ROLE` 回到 `mfg` 后，`REINDEX` `idx_legacy_asset_version_map_authority` 和 `idx_legacy_asset_version_map_status`。两个索引 `indisvalid=true`、`indisready=true`。

当前映射与版本行的读数是 `MAPPED|2|sha256:rec-original|sha256:rec-original|FROZEN|passed`。内容列 md5 在拒绝之后和向前修之后都是 `eb5f732af338861a78c3917f71ac5f87`。`schema` 仍等于插入时的 `{"k":1}`。

## 没有做的事

- 没有改 `migration-v72-asset-version-content-revoke.sql`，没有新的 `GRANT UPDATE` 或 `GRANT DELETE`。
- 没有把运行时连接改成 `eaagp_app`，没有给角色加口令。
- 生产演练：**NOT RUN**。没有连接生产端口 5432，没有执行生产手工 SQL。
- 全量 `npm test`：**NOT RUN**。
- 独立 QA 在本修订前未核默认不回滚。
- 没有把 HD-3 备忘 §5 的空签署栏改成已签。
