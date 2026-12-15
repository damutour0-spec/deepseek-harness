# GAPC-P0-04 证据

PR：https://github.com/damutour0-spec/deepseek-harness/pull/128 （不合并，L1 需独立 QA）

新 Grant 在创建、提交和激活前再次回读 A（`readAuthoritativeAssetRelease`）与 C（`rereadPinnedRolePackageAuthority`）。写入 `market_grant.release_id` 与 `release_content_digest` 的是这次回读的值，并且必须与已对账 revision 上的列相同。请求体里的 `releaseId` / `releaseContentDigest` 不读取。`authority_reconciled` 不是 true 时拒绝，不进入 `PENDING_APPROVAL` 或 `ACTIVE`。激活还要求两名不同批准人，申请人不在其中。不改历史 Grant 的 digest，不把已撤销的实验 Grant 改回 `ACTIVE`。不写 `release.CONSUMABLE`，不称准入，不碰生产，不改 B 域文件，不改 node-agent。

没有新迁移。v79 的 `authority_reconciled` 已够用。未登记 v81。v80 仍留给在途 TD-02。v72–v79 未改。

回滚：把 `MARKET_GRANT_ENABLED` 保持关闭（现有 fail-closed）。已写成 `ACTIVE` 的实验 Grant 不改回 `ACTIVE`；已撤销的行保持 `REVOKED`。

## 库

隔离库 Postgres 16.15（容器 `gapc-p004-pg`，库 `mfg_gapc_p0_04`、`mfg_market_grant`、`mfg_p1_appl`）。embedded 未用。容器在取证后删除。

## 正向

Grant `agr.mxoxfqpdc3a849fd03d0`，审批 `apr.mxoxfqpt.baede94aea804a5b`。

| 项 | 值 |
|---|---|
| 状态 | `ACTIVE` |
| Release ID | `rel_gapc_p004`，等于 `readAuthoritativeAssetRelease` 与 RolePackage manifest 条目 |
| Digest | `sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`，等于同一次 A 读和 C 条目 |
| 请求自报 digest | `sha256:ccc…`（64 个 c）。Grant 行不是这个值 |
| 批准人 | `u.approver`、`u.approver2`，两人都不是申请人 `u.requester` |
| 同一 listing 的 ACTIVE Grant | 1。再次激活返回同一 Grant ID，不插入第二行 |

## 负向

| 情况 | 结果 |
|---|---|
| `lst_p004_open`，`authority_reconciled=false` | 409 `GRANT_REVISION_NOT_RECONCILED`。该 listing 的 Grant 行数是 0 |
| revision digest 被改成 `sha256:bbb…`，A 仍是 `sha256:aaa…` | 409 `GRANT_AUTHORITY_DIGEST_MISMATCH`。拒绝体里的 `authoritativeDigest` 是服务器列，`storedDigest` 是 revision 列，`claimedDigestAccepted=false`。请求里的 `sha256:ccc…` 不出现。没有 Grant 行 |
| 创建后把 `authority_reconciled` 改回 false 再提交 | 409 `GRANT_REVISION_NOT_RECONCILED`。Grant 留在 `DRAFT`，digest 仍是 `sha256:aaa…` |
| 只有 `u.approver` 一票；再把审批行改成 `APPROVED` | 409 `GRANT_FOUR_EYES_INCOMPLETE`。Grant 留在 `PENDING_APPROVAL` |
| 申请人 `u.requester` 取决策 nonce | 403 `APPROVAL_SOD_VIOLATION`。随后把一张批准人写成申请人的决策插进去再激活：403 `GRANT_SELF_APPROVAL`。该 Grant 仍是 `PENDING_APPROVAL` |
| 两票之后把 `asset_version.content_digest` 改成 `sha256:bbb…` | 409 `GRANT_AUTHORITY_DIGEST_MISMATCH`。Grant 行 digest 仍是 `sha256:aaa…`，状态仍是 `PENDING_APPROVAL` |

`lst_p004_good` 上另有 3 条 `PENDING_APPROVAL`，没有第二条 `ACTIVE`。

## 历史

直接插入、不走新写路径：

| Grant | 状态 | Digest |
|---|---|---|
| `agr.hist.f53015ca` | 再调激活仍是 `ACTIVE`（幂等），digest 未改 | `sha256:fff…`（64 个 f） |
| `agr.rev.3c3c095c` | 403 `GRANT_REVOKED`，仍是 `REVOKED` | 同上，未改 |

## 检查

`node --import tsx --test --test-concurrency=1 test/gapc-p0-04-grant-authority.test.mjs`：9 pass / 0 fail。

同一 Postgres 16.15 上 `test/market-grant.test.mjs`：16 pass / 0 fail。`test/p1-mkt-application.test.mjs`：12 pass / 0 fail。这两处当前已发布 revision 在夹具插入时写成 `authority_reconciled=true`，因为新 Grant 会回读；被取代的旧 revision 和订阅夹具里的历史插入仍是 false，没有迁移 UPDATE。

`tsc -p governance/tsconfig.json --noEmit` 退出码 0。`git diff --check` 无输出。

不合并。L1 需独立 QA。
