# GAPA-R3-01.INTERRUPT 提交前中断（lab）

基线：`origin/feat/eaagp001-ontology-skill` @ `2fb6352`（已含 PR #86 `GAPA-R3-01.TXN`、PR #88 `.DELIVER`、PR #90）。
本分支：`lab/gapa-r3-01-interrupt`。只加测试和本证据。没有改生产进程，没有合并，不是生产准入。

DSH 复核要求补披露之后，本文件以第二次隔离库实跑为准（4 pass / 0 fail）。第一次 3 pass 的 txid 3410 / 3418 不再作为本记录的计数。

## 中断怎么注入

这两处中断都是测试注入，不是把治理进程杀掉、也不是操作系统崩溃复现。

1. 测试在隔离库的 `outbox_events` 上安装 `AFTER INSERT` 触发器。发布 Outbox 行已经写进当前事务、`COMMIT` 还没执行时，触发器调用 `pg_terminate_backend(pg_backend_pid())` 并抛错。杀掉的是这条数据库后端，不是治理进程。
2. 另一条用例在同一条连接上调用 `recordLifecycleEvent`，事务内能看见 `PUBLISHED` 行，然后销毁该连接的 socket，不发送 `COMMIT`。

## 场景

一次性 Postgres 16 隔离库。注入中断之后，投影不是 `PUBLISHED`，生命周期事件、业务审计、Outbox 都没有发布行，`package_release` 与 `release.CONSUMABLE` 指针都是 0。接着用同一生命周期幂等键再发布一次，只有一份；再试一次仍然是一份。

## 成功发布对照

`POST /api/v1/assets/:id/versions/:version/publish` 走 `publishExistingAssetVersion`。这条路由成功时的预期是：

- 投影 `PUBLISHED`，定义兼容投影 `active`
- 发布生命周期事件 1、发布审计 1、发布 Outbox 1
- `package_release` 仍是 0
- `artifact_release_pointer` 里 `release.CONSUMABLE` 仍是 0

后两项不是这条路由的产物。`package_release` 由 `POST /api/v1/package-releases` 写入，`release.CONSUMABLE` 由暂存回读后的发布指针写入。成功的生命周期发布也不该出现它们。没有中断的对照版本 `asset.r301int.ok@1.0.0` 按这个预期断言；中断后的同键重试也按同一预期断言。

## onSend 探针

动态探针把六段 scope 写全之后，才调用 `assetIdempotencyOnSend`：

| 字段 | 值 |
|---|---|
| tenantId | `tenant-a` |
| actorKind | `human` |
| actorId | `dev` |
| method | `POST` |
| routeTemplate | `/api/v1/assets/:id/versions/:version/publish` |
| idempotencyKey | `r301-interrupt-onsend-probe` |
| requestHash | `sha256:d1b64eda91850cda840536bdf1bd553ef2e5d587acaf769d46856bf099e39473` |

先 `beginIdempotency` 得到 `NEW`，钩子再 `completeIdempotency`。记录变成 `SUCCEEDED` / HTTP 200。与此同时发布投影、事件、审计、Outbox、`package_release`、`release.CONSUMABLE` 仍是中断后的空状态。旧 `request_idempotency` 仍是 0。钩子只补了这条幂等记录，没有把发布事实补上。

静态扫描：`asset-lifecycle.ts` / `asset-production.ts` 没有 `onSend` 钩子。`v1.ts` 的旧 `onSend` 对资产路由直接返回。测试进程没有启动 Outbox relay 或投递进程。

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
npx tsc -p tsconfig.json --noEmit
```

结果：4 pass / 0 fail，`duration_ms` 5194.1029，exit 0。库名 `mfg_r301_interrupt_30100`（测试结束时删除）。`tsc --noEmit` exit 0。容器 `r301-interrupt-pg` 在记录本文件后删除。连接只允许 `127.0.0.1` 且拒绝端口 5432。未连接生产库。

## 计数

发布幂等键形如 `asset-lifecycle:publish:<versionId>:<contentDigest>`。

### 注入终止后端（txid 1614，backend pid 83）

版本 `asset.r301int.kill@1.0.0`，digest `sha256:02fb90ef513bfb9ac81006924fb11c9c463897cb6f4522752360ac3681eb89be`。

| 时点 | 投影 | 定义 status | 发布事件 | 发布审计 | 发布 Outbox | package_release | release.CONSUMABLE | HTTP |
|---|---|---|---|---|---|---|---|---|
| 中断前 | EVALUATED | draft | 0 | 0 | 0 | 0 | 0 | |
| 事务仍开（PgSleep） | EVALUATED | draft | 0 | 0 | 0 | 0 | 0 | |
| 后端已终止 | EVALUATED | draft | 0 | 0 | 0 | 0 | 0 | 500 |
| 写全 scope 的 onSend | EVALUATED | draft | 0 | 0 | 0 | 0 | 0 | 探针 200，幂等记录 SUCCEEDED |
| 同键重试 | PUBLISHED | active | 1 | 1 | 1 | 0 | 0 | 200 |
| 同键再试 | PUBLISHED | active | 1 | 1 | 1 | 0 | 0 | 200 |

`request_idempotency` 各时点都是 0。`idempotency_record` 在 onSend 探针之前是 0，探针之后是 1，并且没有带来第二份发布事实。提交后的键是 `asset-lifecycle:publish:asset.r301int.kill@1.0.0:sha256:02fb90ef513bfb9ac81006924fb11c9c463897cb6f4522752360ac3681eb89be`。

### 注入断开连接（txid 1624）

版本 `asset.r301int.drop@1.0.0`，digest `sha256:b87e758785537cdd7ddf39b8207bfeab49061bd6cf65e749120f5c06de8a962f`。

事务内 `PUBLISHED` 事件计数是 1。与此同时，库外观察者看到的发布事件、审计、Outbox 都是 0，投影仍是 `EVALUATED`，定义仍是 `draft`。断开之后这些对外计数仍是 0。同键重试后事件、审计、Outbox 各为 1，投影 `PUBLISHED`，定义 `active`；再试一次仍是各 1。`package_release` 与 `release.CONSUMABLE` 保持 0。

键：`asset-lifecycle:publish:asset.r301int.drop@1.0.0:sha256:b87e758785537cdd7ddf39b8207bfeab49061bd6cf65e749120f5c06de8a962f`。

### 无中断的成功对照

版本 `asset.r301int.ok@1.0.0`，digest `sha256:276672e7d6bf71977f86ade55e36b60a96225db260ff02917e14cc94331f80f2`。

| 时点 | 投影 | 定义 status | 发布事件 | 发布审计 | 发布 Outbox | package_release | release.CONSUMABLE |
|---|---|---|---|---|---|---|---|
| 第一次发布 | PUBLISHED | active | 1 | 1 | 1 | 0 | 0 |
| 同键再试 | PUBLISHED | active | 1 | 1 | 1 | 0 | 0 |

键：`asset-lifecycle:publish:asset.r301int.ok@1.0.0:sha256:276672e7d6bf71977f86ade55e36b60a96225db260ff02917e14cc94331f80f2`。

## 未覆盖

- 提交已经成功之后的进程中断。已提交事实应留下，投递失败不回滚，那是 `GAPA-R3-01.DELIVER` 的范围，本单不重跑。
- 投递进行中被打断。本测试没有启动 relay 或投递进程。
- 并发或多进程同时用同一幂等键发布。本文件 `--test-concurrency=1`，没有做多后端竞态。
- 没有对治理进程本身发 SIGKILL，也没有拔掉运行中的生产库连接。上面两处都是隔离库里的测试注入。

## 未改动

未改 `governance/src` 生产代码，未改迁移，未改 workflow、生产 env、Secret、Gate。未把本记录写成生产准入。

## 回滚

证据单。删掉本分支的测试与本文件即可。已提交的实验室行只存在于已删除的一次性库里。
