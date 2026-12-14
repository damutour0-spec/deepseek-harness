# GAPA-R2-04 QA CONDITIONAL PASS 补丁证据

- PR：https://github.com/damutour0-spec/deepseek-harness/pull/87
- 分支：`damutour0-spec/gapa-r2-04`
- 生产：未连接，未合并

## 测试环境

DSH QA 判 CONDITIONAL PASS 时跑的是 **embedded PostgreSQL 18.4**，不是本卡写的 postgres:16。

本次复跑是一次性 Docker 镜像 `postgres:16`，不使用 5432 上的库。`SELECT version()`：

```
PostgreSQL 16.15 (Debian 16.15-1.pgdg13+2) on x86_64-pc-linux-gnu, compiled by gcc (Debian 14.2.0-19) 14.2.0, 64-bit
```

库：空的 `mfg_gapa_r2_04`（投影套件）与 `mfg_gapa_r2_03`（创建套件）。Node v24.19.0。容器在记下版本后删除。

## 结果

- `governance/test/gapa-r2-04-asset-read-projection.test.mjs`：2 pass / 0 fail
- `governance/test/gapa-r2-03-canonical-create.test.mjs`：2 pass / 0 fail
- `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit`（governance）：退出码 0

## 补丁决定

1. 租户：`GET /assets` 使用现有 `assetTenantScope`。权威行只返回成员租户，或仍有效且动作为 `ast.version.read` 的 ShareGrant。看不见的详情是 404 `{ "error": "not_found", "id" }`，正文不带对方名称或 Digest。选择自己不属于的 `tenantId` 是 403 `TENANT_ACCESS_DENIED`。没有成员资格是 403 `TENANT_MEMBERSHIP_REQUIRED`。
2. 默认版本：旧 ID 未指定 `version` 时，已映射的 `legacy_version` 和未映射的 `a.version` 都按 `string_to_array(version, '.')::int[] DESC` 取 semver 最大，与旧 GET 一致。`?version=` 仍精确匹配。
3. 同 id：列表里权威当前版本优先。已经出现在权威结果中的历史行不再另列。
4. 对照目标缺失：不从列表里悄悄去掉，也不改选更旧的已映射版本，也不把旧正文当成权威投影。该行以 `mappingStatus=MAPPED_TARGET_MISSING`、`readOnly=true` 返回，Digest 与权威 ID 为 null。认证开启时这种无租户历史行不返回。发布口仍按权威版本查找，找不到是 404。
