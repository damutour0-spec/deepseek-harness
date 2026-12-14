# eaagp_app 角色与部署前提

状态：迁移已在 PR #83 准备。运行时还没有改连这个角色。本文不授权生产变更。

## 角色

`eaagp_app` 是非所有者应用角色。属性是 `NOLOGIN`，没有口令，不是超级用户，不能建库、不能建角色、不能绕过 RLS。

`mfg` 仍是 `deploy/docker-compose.yml` 里的 `POSTGRES_USER`，也是表所有者。所有者和超级用户绕过 `GRANT` / `REVOKE`。因此这些权限只约束 `eaagp_app`，不约束 `mfg`。

## 谁创建角色

角色不写在 `governance/db/migration-v72-asset-version-content-revoke.sql` 里。`governance/db/migrations.mjs` 的 `ensureEaagpAppRole` 在应用该文件之前查 `pg_roles`。没有 `eaagp_app` 才执行这一条：

```sql
CREATE ROLE eaagp_app NOLOGIN
```

没有 PL/pgSQL。角色已经存在就跳过，所以 v72 可以再执行。v72 只保留 `GRANT` / `REVOKE`。

`governance/scripts/migrate-up.mjs` 和会整文件执行迁移的测试运行器都在读到 v72 时调用这个函数。

## 这个迁移实际收紧的范围

只针对 `asset_version`：

- `eaagp_app` 不能 `UPDATE` 内容列：`schema`、`deps`、`acl`、`source`、`content_digest`、`compiled_digest`、`source_digest`、`asset_type_code`、`type_schema_version`。未冻结行和已冻结行一样。
- `eaagp_app` 不能 `DELETE asset_version`。
- 投影列仍可 `UPDATE`：`status`、`lifecycle_state`、`lifecycle_state_at`、`eval_status`、`approval_id`、`replaced_by_version_id`、`deprecated_at`、`deprecated_by`、`deprecation_reason`、`lifecycle_revision`。
- `INSERT` 仍可写入全部列，包括内容列。

其余表现有的 `SELECT`、`INSERT`、`UPDATE`、`DELETE` 没有收紧。

## 部署前提

把运行时连接从 `mfg` 改成 `eaagp_app` 是部署事项，不是这条迁移。

部署时才做这些事，而且不在迁移文件里写口令：

1. 给 `eaagp_app` 打开 `LOGIN`，口令放在部署配置，不进 git。
2. 把治理面的 `DATABASE_URL` 改成这个角色。在此之前，应用仍以 `mfg` 连接，所有者绕过仍然存在，内容列保护还没有落到运行中的连接上。
3. 不要在生产上为了验证这条迁移而手工 `CREATE ROLE` 或重放 v72。迁移器会确保角色。

本次没有改 `deploy/docker-compose.yml`，没有改生产 `DATABASE_URL`，没有给角色加口令。

## 后续项

QA 建议再收紧 `eaagp_app` 对审计表和追加表的 `DELETE` / `UPDATE`。那超出本卡。本卡只到 `asset_version`。审计表和追加表的收紧要另开一卡，本次不改那些 `GRANT`。

## 误伤

`REVOKE` 已经生效、旧 `UPDATE` 得到 `42501` 时，按 [gapa-r2-02-recovery.md](gapa-r2-02-recovery.md) 向前修投影。默认不回滚，不把内容列加回可更新名单，不恢复 `DELETE`。那份说明不发放 `UPDATE`。
