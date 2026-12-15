# GAPC-P0-03 证据

PR：https://github.com/damutour0-spec/deepseek-harness/pull/125 （不合并，L1 需独立 QA）

Listing 提交经 GAPC-P0-02 的 `rereadPinnedRolePackageAuthority` 重读已对账 RolePackage，再经 GAPC-P0-01 的 `readAuthoritativeAssetRelease` 取这一条 Release。写入 revision 的 Release ID 与 Digest 是这次服务器回读的返回值。请求里的 `frozen`、`dependenciesClosed`、`evaluationStatus` 和 digest 不作为依据；自报 digest 只和服务器列比对。对不上就不进入 `IN_REVIEW`，不写新的 `SUBMITTED` revision。拒绝体不放入请求里的 digest。不写 `release.CONSUMABLE`，不称准入，不碰生产，不改 v72–v78，不改 node-agent。

## 库

迁移 `governance/db/migration-v79-market-listing-authority-reconciled.sql` 只执行：

`ALTER TABLE market_listing_revision ADD COLUMN IF NOT EXISTS authority_reconciled BOOLEAN NOT NULL DEFAULT false`

列不可空，默认 false。已有行在加列时变成 false，没有 UPDATE，也不回填 true。草稿保存把该列写回 false。只有对账通过的提交插入写 true。`revisionIsAuthorityReconciledSource` 只在该字段为 true 时成立，留给 GAPC-P0-04，本卡不改 Grant。

子集：跳过 v72–v78，只应用到 `migration-v31-market-listing.sql` 之后再应用 v79，旧行仍是 false，再执行一次不改值。v79 登记在 v78 之后、v59 之后；p17 的后半段会在市场表已经存在时碰到它。

## 正向

隔离库 Postgres 16.15（容器 `gapc-p003-pg`，库 `mfg_gapc_p0_03` 与 `mfg_market_listing`）。embedded 未用。容器在取证后删除。

请求不带 `releaseContentDigest` / `packageDigest`，并自报 `frozen=false`、`dependenciesClosed=false`、`evaluationStatus=STALE`。提交后的 `lrev_002`：

| 项 | 值 |
|---|---|
| Release ID | `assetv_gapc_p003_skill`，等于 `readAuthoritativeAssetRelease` |
| Digest | `sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`，等于同一次读模型 |
| package digest | 服务器 `role_package.content_digest` |
| `authority_reconciled` | true |
| `source_frozen` / 依赖闭合 / 评估 | true / true / `PASSED`（不采用请求里的 false 与 `STALE`） |

草稿 `lrev_001` 仍是 false，评估状态仍是请求里的 `STALE`。

## 负向

自报 `frozen=true`，服务器 `lifecycle_state=DRAFT`：409 `LISTING_AUTHORITY_NOT_FROZEN`。自报 digest 与包 digest 都不在拒绝体里，也不在审计 JSON 里。listing 仍是 `DRAFT`，revision 仍只有一行草稿，`authority_reconciled=false`，没有 `SUBMITTED`。

自报 release digest 与权威行不同：409 `LISTING_AUTHORITY_DIGEST_MISMATCH`。拒绝体里的 `authoritativeDigest` 是服务器那一列，请求中的 digest 不出现。没有新的已提交 revision。同一条 listing 再把草稿改成自报 package digest 后第二次提交，同样 409，拒绝体只有服务器的 `authoritativePackageDigest`。这条 listing 的 `authz_log` 恰好两行，第二行是新 INSERT，第一行的 `data_scope` 不改。

## 审计

对账失败在提交事务回滚之后另一次 INSERT，不 UPDATE。

| 项 | 值 |
|---|---|
| 表 | `authz_log` |
| action | `mkt.listing.authority.reconcile` |
| `data_scope.event` | `listing.authority.reconcile.failed` |
| `data_scope.table` | `authz_log` |
| `allowed` | false |

v75 已收回 `eaagp_app` 对 `authz_log` 的 UPDATE / DELETE / TRUNCATE。本路径只 INSERT。

## 检查

`node --import tsx --test --test-concurrency=1 test/gapc-p0-03-listing-authority.test.mjs test/market-listing.test.mjs`：15 pass / 0 fail（含同一 listing 连续两次对账失败、审计恰好两行）。`npx tsc -p tsconfig.json --noEmit` 退出码 0。`git diff --check` 无输出。

## CI 夹具

PR 上 governance 套件有一条真实失败：`market-grant.test.mjs` 的 AC-1 仍用自报 `readySource` 提交，得到 409 `LISTING_ROLE_PACKAGE_NOT_RECONCILED`。新门禁断言没有放宽。AC-1 在提交前种入与 `readySource` 相同的已发布 Release（`rel_001`、`RELEASE_DIGEST`）和已对账 RolePackage（`rpkg_001`）。`market-grant`、`p1-mkt-application`、`p1-mkt-subscription` 里直接插入的 revision 标为历史行：`authority_reconciled` 保持默认 false，不回填 true，不当作已对账来源。

本机再跑用 Postgres 16.15 容器 `gapc-p003-pg`（`MARKET_GRANT_PG_URL` / `MARKET_LISTING_PG_URL` / `GAPC_P0_03_PG_URL`）。embedded 未用。`market-grant.test.mjs` 16 pass / 0 fail。上面 15 项再跑仍是 15 pass / 0 fail。`tsc --noEmit` 退出码 0。`git diff --check` 无输出。不合并，不碰生产。容器在取证后删除。

回滚：关闭新的提交路径。已标 true 的实验行在 LAB 作废，不在生产批量改历史。
