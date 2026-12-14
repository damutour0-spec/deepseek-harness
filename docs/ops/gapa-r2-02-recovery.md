# GAPA-R2-02.RECOVERY：误伤定位、向前修投影、拒绝放宽

状态：说明和隔离库演练。基线是 `feat/eaagp001-ontology-skill` @ `e17073b8423c374d34a7ea663048c9655e2f7ab0`。v72 已在这条基线上。本单不改 `governance/db/migration-v72-asset-version-content-revoke.sql`，不给 `eaagp_app` 发放 `UPDATE` 或 `DELETE`，不连接生产，不执行生产手工 SQL。生产仍是 **NOT ADMITTED**。

依据：

- M2 计划 `.tasks/in-progress/AC-M2-PLAN/m2-task-plan-20261212.md` 的 `GAPA-R2-02.RECOVERY`：误伤时向前修投影名单；演练「REVOKE 已执行时拒绝放宽」；验收是默认不回滚；本单本身不发放 `UPDATE`。
- HD-3 备忘 `.tasks/in-progress/AC-M2-PLAN/m2-decisions-hd3-rel03-20261212.md` 建议 A。回滚栏写的是：默认不把内容列加回可更新名单，也不恢复 `DELETE`。漏掉的投影列向前补授予。备忘 §5 的决定人、日期在本基线上仍是空的。本单不补签。
- 已合入的 v72 文件头把本卡采用的语义写成 HD-3 选项 A：内容列自 `INSERT` 之后不可 `UPDATE`，未冻结行和已冻结行一样。本说明按这份已合入的迁移执行。

角色前提见 [eaagp-app-role.md](eaagp-app-role.md)。演练记录在 `.tasks/in-progress/GAPA-R2-02-RECOVERY/`。

## 1. 误伤指什么

误伤是这条现象：v72 的 `REVOKE` 已经生效，旧写路径或应用仍对 `asset_version` 发 `UPDATE`，语句失败，调用方以为版本坏了、读投影断了，或者发布读不到。

正确定位按这个顺序：

1. 确认 SQLSTATE 是 `42501`，对象是 `asset_version`。这是权限拒绝。
2. 看 `current_user`。`eaagp_app` 才受 v72 约束。`mfg` 是表所有者，同样的 `UPDATE` 会成功。所有者绕过不是 `eaagp_app` 的保护失效，也不能拿来当恢复手段。
3. 拆开失败语句的 `SET` 列。
4. `SET` 里有内容列或身份列：不可变保证在起作用。同一条语句里如果还写了投影列，整句一起失败，投影也不会被改到。修复是另发一条只含已授予投影列的 `UPDATE`。
5. `SET` 里只有已经授予的投影列，却仍然 `42501`：授予名单漏了列。记下漏掉的投影列，另开迁移，只 `GRANT` 那一列。本单不写这条 `GRANT`。
6. `DELETE` 得到 `42501`：整表 `DELETE` 收回在起作用。测试清理改回迁移所有者，并先 `RESET ROLE`。
7. 旧路径用 `INSERT ... ON CONFLICT DO UPDATE` 回写内容列：冲突更新需要内容列 `UPDATE`，同样是 `42501`。新版本用一条普通 `INSERT` 写入新行。
8. 版本映射仍是 `UNMAPPED`，或映射上的摘要和 `asset_version.content_digest` 不一致：读路径会按 v70 对未映射引用失败关闭。这是投影旧了，不是内容列该被改写。

`42501` 本身不表示要回滚 v72。

## 2. v72 生效后 `eaagp_app` 对 `asset_version` 的权限

v72 先收回表级 `UPDATE` 和表级 `DELETE`，再把 `UPDATE` 只授回投影列，并保留 `SELECT` 与 `INSERT`。

| 操作 | 结果 |
|---|---|
| 内容列 `UPDATE` | `42501`。列是 `schema`、`deps`、`acl`、`source`、`content_digest`、`compiled_digest`、`source_digest`、`asset_type_code`、`type_schema_version` |
| 身份列 `UPDATE` | `42501`。这些列不在投影授予里：`id`、`asset_id`、`version`、`created_by`、`created_at`、`draft_id`、`source_variant_id`、`source_variant_revision`、`compiler_version` |
| 表级 `DELETE` | `42501` |
| 内容列与投影列写在同一条 `UPDATE` | `42501`，投影列保持原值 |
| `INSERT ... ON CONFLICT DO UPDATE` 回写内容列 | `42501` |
| 普通 `INSERT` | 成功。v72 写明 `INSERT` 仍可写入全部列，包括内容列。新版本走新行 |
| 投影列 `UPDATE` | 成功。列是 `status`、`lifecycle_state`、`lifecycle_state_at`、`eval_status`、`approval_id`、`replaced_by_version_id`、`deprecated_at`、`deprecated_by`、`deprecation_reason`、`lifecycle_revision` |

表级权限因此只有 `INSERT` 和 `SELECT`。列级 `UPDATE` 只有上面 10 个投影列。

## 3. 向前修的投影名单

内容列保持不可 `UPDATE`。身份列不加入可更新名单。`DELETE` 不恢复。

已经授予、可以直接修的 `asset_version` 投影列：

- `status`
- `lifecycle_state`
- `lifecycle_state_at`
- `eval_status`
- `approval_id`
- `replaced_by_version_id`
- `deprecated_at`
- `deprecated_by`
- `deprecation_reason`
- `lifecycle_revision`

由现有行派生、不回写内容列的投影：

| 对象 | 向前修 |
|---|---|
| `legacy_asset_version_map` | 只追加下一条 `mapping_revision`。表的设计是追加。`MAPPED` 行的 `content_digest` 从现有 `asset_version` 行读出。已有的 `UNMAPPED` 修订留在表里 |
| `legacy_asset_version_map_current` | 视图按修订号取每个旧标识的最新一行。追加之后重新读取即可 |
| `idx_legacy_asset_version_map_status` | 索引无效或需要重建时，由迁移所有者 `REINDEX`。重建索引不改 `asset_version` 内容列 |
| `idx_legacy_asset_version_map_authority` | 同上 |

漏列时的下一张卡，本单不执行：失败语句只碰一个尚未出现在上面两份名单里的投影列时，另开迁移，只 `GRANT UPDATE` 那一列。内容列、身份列和 `DELETE` 不进入那张名单。

可读、可发布的读法是：`legacy_asset_version_map_current.mapping_status = 'MAPPED'`，映射摘要等于 `asset_version.content_digest`，生命周期投影是 `FROZEN`，评估投影是 `passed`。这四项都从现有版本行和追加的映射行得到。

## 4. 默认不回滚，REVOKE 已执行时拒绝放宽

v72 已经执行之后，恢复流程拒绝下面三类请求，并且不把语句送到数据库：

1. 给 `eaagp_app` 授予 `asset_version` 内容列的 `UPDATE`。
2. 给 `eaagp_app` 恢复 `asset_version` 的表级 `UPDATE`。
3. 给 `eaagp_app` 恢复 `asset_version` 的 `DELETE`。

拒绝理由：默认不回滚。放宽是另一次 Human 决定。本单没有这个决定，本单不发放 `UPDATE`，也不发放 `DELETE`。内容列留在不可更新名单里。

拒绝之后走 §3 的向前修。向前修使用已经存在的投影列 `UPDATE`、映射表 `INSERT` 和所有者 `REINDEX`。它不新发权限。修完再读一遍列权限：内容列 `UPDATE` 仍是假，表级 `DELETE` 仍是假。

`REVOKE` 还没执行时的应用写路径回退，属于 `GAPA-R2-00` 尚未收口的情形，不是本单。本单只处理 v72 文本已经存在、并且演练库里 `REVOKE` 已经生效的情况。

## 5. 不执行生产手工 SQL

本文件没有生产连接串，没有要在生产 `psql` 里执行的脚本。不要把演练语句拿到生产。不要在生产手工 `CREATE ROLE`、重放 v72、或发放 `UPDATE` / `DELETE`。

隔离库演练用本机一次性 `postgres:16` 容器，库名 `mfg_r202_rec`，用户 `mfg`。容器不映射宿主端口，结束后删除。不连接生产端口 5432。角色仍是 `NOLOGIN`、无口令。运行时改连 `eaagp_app` 仍是部署事项，本单不做。

## 6. 演练要看到的结果

`.tasks/in-progress/GAPA-R2-02-RECOVERY/drill.mjs` 在容器里按登记表应用迁移。应用 v72 之前，`pg_roles` 里没有 `eaagp_app` 才执行一条 `CREATE ROLE eaagp_app NOLOGIN`。负向语句在 `SET ROLE eaagp_app` 之后执行。脚本把放宽请求记成 `REFUSED`、`executed=false`，并拒绝把 `GRANT UPDATE` 或 `GRANT DELETE` 送进 `psql`。

通过时记录里有：

- 9 个内容列 `UPDATE`、`DELETE`、`ON CONFLICT DO UPDATE`、混合 `UPDATE`、身份列 `created_by` 的 `UPDATE` 都是 `42501`。
- 混合更新之后 `lifecycle_state` 仍是 `DRAFT`，`content_digest` 仍是插入时的值。
- 新版本行的普通 `INSERT` 成功。已授予投影列的 `UPDATE` 成功。
- 向前修把生命周期投影写成 `FROZEN`，追加映射修订 2，并由 `mfg` `REINDEX` 两个映射索引。
- 当前映射读出 `MAPPED`、修订 2、摘要与版本行一致、`FROZEN`、`passed`。修订 1 的 `UNMAPPED` 仍在。
- 内容列的 md5 在拒绝之后和向前修之后相同。`schema` 仍是插入时的 `{"k":1}`。
- 表级权限仍是 `INSERT,SELECT`。列级 `UPDATE` 仍只有 10 个投影列。内容列 `UPDATE` 与表级 `DELETE` 仍是假。

实测数字以同目录的 `evidence.md` 和 `stdout.txt` 为准。2026-12-14 这一次的隔离库是 Docker Desktop 上的 `postgres:16`，镜像 `sha256:9e2cf6287f25c3151f4c9421ccce2b17f3e60061c111a29165e0d2cdd9ff0a97`，服务器 `PostgreSQL 16.15`。容器 `r202-rec-5336` 不映射宿主端口，结束后已删除。13 次内容列、`DELETE`、冲突更新、混合更新和身份列更新都是 `42501`。新行 `INSERT` 与投影列 `UPDATE` 成功。向前修之后发布读数是 `MAPPED|2|sha256:rec-original|sha256:rec-original|FROZEN|passed`，内容列 md5 仍是 `eb5f732af338861a78c3917f71ac5f87`。放宽请求 3 条都是 `REFUSED`，`widen_sql_sent=0`。
