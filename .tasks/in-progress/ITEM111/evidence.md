# Item 111 — SIGKILL / 投递中断 / 并发同键

隔离库证据。不是生产准入，也不是 M2 放行。

基线是 `feat/eaagp001-ontology-skill` 的 `96bed86`（PR #134）。分支 `damutour0-spec/item-111-outbox-interrupt`。没有改迁移、产品语义、契约、B 文件、node-agent 或生产配置。

## 环境

- OS: Windows 10.0.26300，x64
- Node: v24.19.0（`C:\Program Files\nodejs\node.exe`）
- 实际数据库: embedded-postgres，PostgreSQL 18.4 on x86_64-windows，库 `mfg_item111`，用完即删
- postgres:16.16: **NOT RUN**。Docker Desktop 的引擎管道不存在，`docker info` 连不上 `npipe:////./pipe/dockerDesktopLinuxEngine`。没有把这次 18.4 结果写成 PG16。

## 命令

在 `governance/`：

```text
node --import tsx --test --test-concurrency=1 --test-reporter=spec test/item111-outbox-interrupt.test.mjs
```

结果: 2 pass / 0 fail。原始输出在 `test-output.txt`，结构化断言在 `run-evidence.json`。

`npx tsc --noEmit -p tsconfig.json` 退出码 0。`git diff --check` 干净。

相邻回归（同一 Node，各自的 embedded PostgreSQL 18.4）：

```text
node --import tsx --test --test-concurrency=1 --test-reporter=spec test/gapa-r3-01-txn.test.mjs test/gapa-r3-01-interrupt.test.mjs test/gapa-r3-01-deliver.test.mjs test/acx-a-rel-03-artifact-release.test.mjs
```

结果: 21 pass / 0 fail。日志在 `related-regression.txt`。全量 `npm test` 与 GitHub CI 这次没有跑。

## 场景

### 治理进程 SIGKILL — PASS

子进程加载发布路由（`registerAssets` / `registerV1` / `registerAssetProduction` / `registerAssetIdentityRoutes`）。发布事务插到 `asset.version.published.v1` 的 Outbox 行后停在 `pg_sleep`。父进程对子进程调用 `child.kill('SIGKILL')`。这次证据里 `signalCode` 是 `SIGKILL`，子进程 pid 33992，数据库后端 pid 27840、xid 1690。测试没有调用 `pg_terminate_backend`。

持有事务期间，生命周期事件、发布审计、Outbox 对外都是 0，投影仍是 EVALUATED。进程死后仍是 0。重启子进程后再发布：三类事实各 1，xmin 都是 1693，幂等键 `asset-lifecycle:publish:asset.item111.kill@1.0.0:sha256:4693f3a998322bdb2a91423011c83931609cee8eb9cf9de3d36c4feef4afbe16`。再发布一次仍然各 1。`package_release` 与 `release.CONSUMABLE` 没有增加。

### 投递中被打断 — PASS，原始通知次数不声称只调用一次

同事务副作用：回执已经插入、尚未 COMMIT 时 SIGKILL 子进程（pid 43360，后端 pid 50240，xid 1696）。通知子进程另一次 SIGKILL 的 pid 是 35560。当时 `item111_effect` 与 `outbox_deliveries` 都是 0。已提交的发布事实仍是各 1，Outbox 仍是 `pending` / `retry_count` 0。重启投递后副作用 1、回执 1；再投一次仍是 1。

超时未确认：`deliverOutboxEvent` 在 `deliver()` 里抛出 `delivery timeout before ack`。回执 0。重试后回执 1、副作用 1，再次调用结果是 `duplicate`。

通知窗口：`createAssetReleaseNotificationDelivery` 在 COMMIT 前用另一条连接写下外部尝试。SIGKILL 之后回执仍是 0（没有已投递假象），外部尝试 1，按 `delivery_key` 去重的效果行 1。重试后再调用一次通知，原始尝试变成 2，去重效果仍是 1，回执是 1。原始通知“只调用一次”标 **NOT CLAIMED**。

### 并发同键 — 同键发布与指针 PASS；不同键第一次请求 NOT PASS

同键生命周期发布观察到两个后端重叠（一个 `PgSleep`，一个等 `transactionid`）。两次 HTTP 都是 200。事件、审计、Outbox 各 1，xmin 都是 1717。

不同键同时发布观察到两个 xid（1726 与 1727）。第一次响应是 200 和 500。500 的码是 `25P02`：`appendAssetAuditEvent` 在同一事务里重试 `(chain_id, sequence)` 冲突，事务已经被 PostgreSQL 中止。产品代码没有改。失败的那次没有留下半成品；补一次发布后两个键各自事件、审计、Outbox 都是 1。这一条的第一次并发标 **NOT PASS**，重试后的份数标 PASS。

同一 `item111.same.1` 的两个 `publishVerifiedArtifactRelease` 连接重叠。结果一行 `release.CONSUMABLE`，id `arp.8f95a68284a2479fc4aad67377c8a1e9`，一次 `replayed=false`、一次 `replayed=true`。库日志里失败的插入撞上主键，现有 23505 路径返回了已提交的那一行。不同键 `item111.other.a` 与 `item111.other.b` 各一行。

## 没有覆盖成 PASS 的项

- Docker `postgres:16.16`: NOT RUN（Docker 引擎没启动）
- 不同生命周期键的第一次并发都成功: NOT PASS（见上，500 / 25P02）
- 通知函数在回执提交前被杀掉之后只调用一次: NOT CLAIMED（这次实际是 2 次尝试，去重后 1 条效果）
