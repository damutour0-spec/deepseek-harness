# GAPA-R2-02.DB-IMMUTABLE

实验室迁移。没有改应用代码，没有连接生产，没有执行生产迁移。

基线是 `feat/eaagp001-ontology-skill` @ `3606bfdaf0044a1089ab4c1cdc3a503c6899c73a`。`GAPA-R2-00.APP-WRITE` 已由 PR #66 合入该基线（merge `3ae002deb85ea69768fa6ace3e131b8af9a43465`）。本单不再跑那次扫描，也不改三条冻结路径。

## 角色

| 角色 | 来源 | 属性 | 本迁移的效果 |
|---|---|---|---|
| `mfg` | `deploy/docker-compose.yml` 的 `POSTGRES_USER`，迁移连接用户 | 超级用户，表所有者，`rolcanlogin=true` | 绕过 `GRANT` / `REVOKE`。内容列仍可被 `mfg` 改写 |
| `eaagp_app` | `governance/db/migrations.mjs` 的 `ensureEaagpAppRole`：应用 v72 前查 `pg_roles`，没有则单条 `CREATE ROLE eaagp_app NOLOGIN` | 非超级用户，`NOLOGIN`，无口令 | 不能 `UPDATE` 内容列，不能 `DELETE asset_version`，可以 `UPDATE` 投影列 |

角色由迁移器确保，不写在 `migration-v72-asset-version-content-revoke.sql` 里。该文件只保留 `GRANT` / `REVOKE`。没有 PL/pgSQL。文件里没有口令。`eaagp_app` 不能登录。运行时改为以 `eaagp_app` 连接（`LOGIN` 和口令放在部署配置，不进迁移）是后续部署事项，不属于本卡，本次没有做，也没有碰生产。

## 列

`asset_version` 在 v71 之后实表 28 列。名单来自已接受的 `GAPA-R0-02`，并用 `migration-v31.sql`、`migration-v31-asset-production.sql`、`migration-v38-asset-version-lifecycle.sql`、`migration-v53-phase2-asset-v2.sql` 对过实表。

内容列，收回 `UPDATE`：`schema`、`deps`、`acl`、`source`、`content_digest`、`compiled_digest`、`source_digest`、`asset_type_code`、`type_schema_version`。

投影列，保留 `UPDATE`：`status`、`lifecycle_state`、`lifecycle_state_at`、`eval_status`、`approval_id`、`replaced_by_version_id`、`deprecated_at`、`deprecated_by`、`deprecation_reason`、`lifecycle_revision`。

不在可更新名单里的身份列：`id`、`asset_id`、`version`、`created_by`、`created_at`、`draft_id`、`source_variant_id`、`source_variant_revision`、`compiler_version`。`INSERT` 仍可写入全部列，包括内容列。

`asset_definition.asset_type_code` 不是版本内容列，本迁移不收回它。

表级 `UPDATE` 会盖过列级 `REVOKE`，所以迁移先 `REVOKE UPDATE` / `REVOKE DELETE` 整表，再只 `GRANT UPDATE` 投影列，并写出内容列的列级 `REVOKE`。其余表仍 `GRANT SELECT, INSERT, UPDATE, DELETE`。由迁移角色以后新建的表，经 `ALTER DEFAULT PRIVILEGES` 得到同样的四项权限。这不把 `asset_version` 的内容列加回可更新名单。

## 命令

隔离库复核针对 `1dbde16`（v72 文件里没有 `CREATE ROLE`）。一次性 `postgres:16`（PostgreSQL 16.15），镜像 `sha256:9e2cf6287f25c3151f4c9421ccce2b17f3e60061c111a29165e0d2cdd9ff0a97`，容器 `r202-qa-probe`，`127.0.0.1:15473`，库 `mfg_r202`，用户 `mfg`。用完已 `docker rm -f`。没有连接生产。

按登记表顺序把全部 78 个文件连跑两遍。切分方式与 `governance/scripts/migrate-up.mjs` 相同：去掉 `--` 注释，按分号切开，每个文件一个事务。应用 v72 之前先 `SELECT count(*) FROM pg_roles WHERE rolname = 'eaagp_app'`。计数为 0 才执行单条 `CREATE ROLE eaagp_app NOLOGIN`。没有 PL/pgSQL。第二遍不走 `schema_migrations` 跳过，语句会再执行一遍。

探针以超级用户 `SET ROLE eaagp_app` 执行，因为该角色是 `NOLOGIN` 且没有口令。完整输出在 [probe.txt](./probe.txt)。

## 结果

`eaagp_app` 在 `asset_version` 上的表级权限只有 `INSERT` 和 `SELECT`。`UPDATE` 列权限正好是上面 10 个投影列，没有内容列。全库计数是 `SELECT`/`INSERT` 172 个对象，`UPDATE`/`DELETE` 171 个对象，少掉的那一个是 `asset_version`。

`eaagp_app` 插入了未冻结行 `ver.r202.draft`（`lifecycle_state=DRAFT`）和已冻结行 `ver.r202.frozen`。

- 未冻结行的 9 个内容列 `UPDATE` 全部失败：`42501 permission denied for table asset_version`。
- 已冻结行的同样 9 个内容列 `UPDATE` 全部失败，同样是 `42501`。
- 两行 `DELETE` 都失败，同样是 `42501`。一共 20 次 `42501`。
- 未冻结行的 10 个投影列 `UPDATE` 都是 `UPDATE 1`。已冻结行的 `eval_status` 更新也是 `UPDATE 1`。两行内容列保持插入时的值（`schema={"k": 1}`，摘要仍是 `sha256:draft` / `sha256:frozen`，类型码仍是 `skill`，`type_schema_version` 仍是 `eaagp.skill/v1`）。

`RESET ROLE` 回到 `mfg` 后，`UPDATE` 内容列成功（`ver.r202.owner` 的 `schema` 变成 `{"k": 9}`）。这是所有者绕过，不是 `eaagp_app` 的保护失效。超级用户在演练之外改内容，不能算产品通过。

## 重放

第一遍开始时 `pg_roles` 里没有 `eaagp_app`（`role_count=0`），随后 `CREATE ROLE eaagp_app NOLOGIN` 成功。v72 是 10 条语句，事务 `COMMIT`，标签是 `GRANT`、`GRANT`、`GRANT`、`ALTER DEFAULT PRIVILEGES`、`ALTER DEFAULT PRIVILEGES`、`REVOKE`、`REVOKE`、`REVOKE`、`GRANT`、`GRANT`。

第二遍同一套 78 个文件再次执行。`role_count=1`，因此不再执行 `CREATE ROLE`。v72 的 10 条 `GRANT` / `REVOKE` 再次 `COMMIT`，没有 `42710`。

更早一次实验室曾在 v72 里执行 `CREATE ROLE`，第二遍报 `42710 role "eaagp_app" already exists`。那次日志已经不用。当前 [probe.txt](./probe.txt) 记录的是去掉 `CREATE ROLE` 之后的两遍运行。

`mfg` 仍是表所有者并绕过这些权限。运行时改用 `eaagp_app` 连接仍是部署事项，说明见 `docs/ops/eaagp-app-role.md`。不在本迁移，不碰生产。

## 没有做的事

- 没有把运行时连接改成 `eaagp_app`。这是后续部署事项。
- 没有恢复内容列 `UPDATE`，也没有恢复 `DELETE`。放宽要另一次 Human 决定。
- 没有跑三条冻结路径在 `REVOKE` 之后的成功用例。那是 `GAPA-R2-02.NEGATIVE-TEST`。
- 没有收紧 `eaagp_app` 对审计表和追加表的 `DELETE` / `UPDATE`。本卡只覆盖 `asset_version`。其余表仍是 `SELECT`、`INSERT`、`UPDATE`、`DELETE`（全库 `UPDATE`/`DELETE` 171，少掉的是 `asset_version`）。这条收紧记为后续项，本次不改授权。
- 没有跑全量 `npm test`，没有碰生产。
