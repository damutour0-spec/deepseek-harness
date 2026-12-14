# GAPA-R3-01.INTERRUPT 提交前中断（lab）

基线：`origin/feat/eaagp001-ontology-skill` @ `2fb6352`（已含 PR #86 `GAPA-R3-01.TXN`、PR #88 `.DELIVER`、PR #90）。
本分支：`lab/gapa-r3-01-interrupt`。只加测试和本证据。没有改生产进程，没有合并，不是生产准入。

## 场景

一次性 Postgres 16 隔离库。发布事务在 `COMMIT` 之前被打断：

1. 真实 `POST .../publish` 已把发布 Outbox 行写进未提交事务后，`pg_terminate_backend` 杀掉该后端。
2. 同一条 `recordLifecycleEvent` 在未提交事务里已经可见，随后断开连接、不 `COMMIT`。

两种中断之后，投影都不是 `PUBLISHED`，生命周期事件、业务审计、Outbox 都没有发布行，`package_release` 与 `release.CONSUMABLE` 指针都是 0。接着用同一生命周期幂等键再发布一次，只有一份；再试一次仍然是一份。

中断之后直接调用 `assetIdempotencyOnSend`，四类事实仍是 0。`asset-lifecycle.ts` / `asset-production.ts` 没有 `onSend` 钩子。`v1.ts` 的旧 `onSend` 对资产路由直接返回。测试进程没有启动 Outbox relay 或投递进程。

## 命令

环境：Windows，Node `v24.19.0`（`C:\Program Files\nodejs\node.exe`），工作目录 `governance/`。

```text
docker run -d --name r301-interrupt-pg -e POSTGRES_USER=mfg -e POSTGRES_PASSWORD=mfg -e POSTGRES_DB=postgres -p 15478:5432 postgres:16
docker exec r301-interrupt-pg psql -U mfg -d postgres -c "SELECT version();"
```

`version()`：PostgreSQL 16.15 (Debian 16.15-1.pgdg13+2) on x86_64-pc-linux-gnu, compiled by gcc (Debian 14.2.0-19) 14.2.0, 64-bit.

```text
R301_INTERRUPT_DATABASE_URL=postgres://mfg:mfg@127.0.0.1:15478/postgres
node --import tsx --test --test-concurrency=1 --test-reporter=spec test/gapa-r3-01-interrupt.test.mjs
```

结果：3 pass / 0 fail，`duration_ms` 7115.6028，exit 0。库名 `mfg_r301_interrupt_28444`（测试结束时删除）。容器 `r301-interrupt-pg` 在记录本文件前已删除。连接只允许 `127.0.0.1` 且拒绝端口 5432。未连接生产库。

## 计数

发布幂等键形如 `asset-lifecycle:publish:<versionId>:<contentDigest>`。

### 终止后端（txid 3410，backend pid 101）

版本 `asset.r301int.kill@1.0.0`，digest `sha256:02fb90ef513bfb9ac81006924fb11c9c463897cb6f4522752360ac3681eb89be`。

| 时点 | 投影 | 定义 status | 发布事件 | 发布审计 | 发布 Outbox | package_release | release.CONSUMABLE | HTTP |
|---|---|---|---|---|---|---|---|---|
| 中断前 | EVALUATED | draft | 0 | 0 | 0 | 0 | 0 | |
| 事务仍开（PgSleep） | EVALUATED | draft | 0 | 0 | 0 | 0 | 0 | |
| 后端已终止 | EVALUATED | draft | 0 | 0 | 0 | 0 | 0 | 500 |
| 再调用 onSend | EVALUATED | draft | 0 | 0 | 0 | 0 | 0 | |
| 同键重试 | PUBLISHED | active | 1 | 1 | 1 | 0 | 0 | 200 |
| 同键再试 | PUBLISHED | active | 1 | 1 | 1 | 0 | 0 | 200 |

`idempotency_record` 与 `request_idempotency` 在上表各时点都是 0。提交后的键是 `asset-lifecycle:publish:asset.r301int.kill@1.0.0:sha256:02fb90ef513bfb9ac81006924fb11c9c463897cb6f4522752360ac3681eb89be`。

### 断开连接（txid 3418）

版本 `asset.r301int.drop@1.0.0`，digest `sha256:b87e758785537cdd7ddf39b8207bfeab49061bd6cf65e749120f5c06de8a962f`。

事务内 `PUBLISHED` 事件计数是 1。与此同时，库外观察者看到的发布事件、审计、Outbox 都是 0，投影仍是 `EVALUATED`，定义仍是 `draft`。断开之后这些对外计数仍是 0。同键重试后各为 1，再试一次仍是 1。`package_release` 与 `release.CONSUMABLE` 保持 0。

键：`asset-lifecycle:publish:asset.r301int.drop@1.0.0:sha256:b87e758785537cdd7ddf39b8207bfeab49061bd6cf65e749120f5c06de8a962f`。

## 未改动

未改 `governance/src` 生产代码，未改迁移，未改 workflow、生产 env、Secret、Gate。未把本记录写成生产准入。判定不通过时也不改生产；本次隔离库负向记录是通过的。

## 回滚

证据单。删掉本分支的测试与本文件即可。已提交的实验室行只存在于已删除的一次性库里。
