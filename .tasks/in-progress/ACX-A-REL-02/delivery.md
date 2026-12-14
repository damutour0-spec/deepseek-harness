# ACX-A-REL-02 五类发布失败（lab）

基线：`feat/eaagp001-ontology-skill` @ `c119c4c1edc5a3ee8cc33fcfcef28b3520e8dd4d`。该提交已包含 `ACX-A-REL-03`（PR #90）和 `GAPA-R3-01` 的 TXN / DELIVER / INTERRUPT（PR #86 / #88 / #91）。
本分支：`lab/acx-a-rel-02`。只加测试和本目录证据。没有改产品代码，没有新编 REQ 编号，没有合并，不是生产准入。生产仍是 **NOT ADMITTED**。

`ACX-A-REL-01` 已接受的四段是：数据库事务原子性、Artifact 存储一致性、Release 状态机、Outbox 可靠投递。五态是 `release.CREATED`、`release.FROZEN`、`release.APPROVED`、`release.SIGNED`、`release.CONSUMABLE`。这五个名字不替换 `asset_version` 的生命周期词，也不替换 `package_release` 的审批、灰度、激活用词。

本文件的五态只统计 `artifact_release_pointer.release_state`。`asset_version.lifecycle_state` 里的 `FROZEN` / `EVALUATED` / `PUBLISHED` 不是 `release.FROZEN`，也不是 `release.CONSUMABLE`。

## 命令

环境：Windows，Node `v24.19.0`（`C:\Program Files\nodejs\node.exe`），工作目录 `governance/`。数据库是一次性 Docker `postgres:16`，只绑定 `127.0.0.1:15482`，不是端口 5432。

```text
docker run -d --name rel02-evidence-pg -e POSTGRES_USER=mfg -e POSTGRES_PASSWORD=mfg -e POSTGRES_DB=postgres -p 127.0.0.1:15482:5432 postgres:16
docker exec rel02-evidence-pg psql -U mfg -d postgres -c "SELECT version();"
```

`version()`：PostgreSQL 16.15 (Debian 16.15-1.pgdg13+2) on x86_64-pc-linux-gnu, compiled by gcc (Debian 14.2.0-19) 14.2.0, 64-bit。

```text
REL02_DATABASE_URL=postgres://mfg:mfg@127.0.0.1:15482/postgres
node --import tsx --test --test-concurrency=1 --test-reporter=spec test/acx-a-rel-02-five-failures.test.mjs
```

结果：7 pass / 0 fail / 0 skipped，`duration_ms` 7620.1019，exit 0。7 条是 1 个父测试加 6 个子测试（静态分段核对，再加五类失败）。完整输出在 `test-stdout.txt`。

测试在维护库上创建 `mfg_rel02_33392`，结束时删除。跑完后 `pg_database` 里没有 `mfg_rel02%`。容器 `rel02-evidence-pg` 在记下本文件后删除。没有使用 embedded-postgres：这个 Windows 用户名会使 embedded initdb 在 UTF8 集群上失败。没有连接生产库。

`git diff --check` 干净。没有跑全量 `npm test`。本单不要求全量回归。

## 注入方式

这些失败是测试注入，不是把治理进程杀掉，也不是操作系统崩溃复现。

1. 提交前中断：`artifact_release_pointer` 的 `AFTER INSERT` 触发器在 `COMMIT` 前调用 `pg_terminate_backend(pg_backend_pid())`。杀掉的是这条数据库后端。
2. 数据库提交失败：同一触发器 `RAISE EXCEPTION`，事务回滚。
3. Artifact 校验失败：回读字节短于声明的大小。存储失败：`putStaging` 直接抛错。两次都发生在 `BEGIN` 之前。
4. Outbox 投递失败：生命周期发布已经提交之后，`deliverOutboxOnce` 的消费者抛错。失败不写 `outbox_deliveries`。下一轮同一消费者写回执。本运行没有启动 relay。
5. 重试：同一幂等键先重放同一载荷，再提交不同字节。

指针表约束是 `CHECK (((release_state = 'release.CONSUMABLE'::text) AND (length(object_uri) > 0) AND (size_bytes >= 0)))`。因此本运行里 `release.CREATED`、`release.FROZEN`、`release.APPROVED`、`release.SIGNED` 的行数全程为 0。操作员看不见这四个态，是因为没有这样的已提交行，不是因为把它们收成了「不可见所以不可消费」这一句。

`publishVerifiedArtifactRelease` 不调用 `enqueueOutbox`，也不写生命周期事件或业务审计。指针提交和 Outbox 提交不是同一个事务。

## 五类记录

「对操作员可见」指其他连接能读到已提交的 `artifact_release_pointer` 行。事务还开着时，其他连接读不到。`release.CONSUMABLE` 为 1 才算可消费。`package_release` 全程是 0。

| 失败 | txid | 当时对操作员可见 | `release.CONSUMABLE` | 前四个 `release.*` | 恢复是否产生第二份事实 |
|---|---|---|---|---|---|
| 进程在提交前中断 | 1622，`txid_status=aborted` | 否 | 否 | 全是 0 | 否。同键重试提交 txid 1625，只有 `arp.a72bd0222cfc3234d191dba1160d2184`。再试 `replayed=true`，txid 仍是 1625 |
| 数据库提交失败 | 1627，`txid_status=aborted` | 否 | 否 | 全是 0 | 否。暂存文件已删除，指针引用数 0。同键重试提交 txid 1629，uri 不是那次暂存。再试仍是这一行 |
| Artifact 写入或校验失败 | 无事务 | 否，没有 Release 行 | 否 | 全是 0 | 否。校验失败与存储失败都不开指针事务。同键同版本集合重试提交 txid 1630。反序版本集合再试 `replayed=true`，id 与 uri 不变 |
| Outbox 投递失败 | 生命周期 Outbox xmin 1633；指针 xmin 1634 | 见下表 | 见下表 | 全是 0 | 否。投递失败和随后的回执都不新增 Release、生命周期事件、审计或 Outbox |
| 重试 | 1637 | 是，返回第一次的行 | 是，只有这一份 | 全是 0 | 否。同键同载荷 `replayed=true`。同键不同字节 `ARTIFACT_RELEASE_IDEMPOTENCY_CONFLICT`，digest 与 uri 仍是第一次，txid 仍是 1637 |

结束时全表五态：`release.CREATED=0`，`release.FROZEN=0`，`release.APPROVED=0`，`release.SIGNED=0`，`release.CONSUMABLE=5`。这 5 行分别是中断恢复、提交失败恢复、Artifact 恢复、Outbox 用例里另行提交的指针、重试用例的第一次成功。没有一行是失败本身留下来的。

### 提交前中断（txid 1622，backend pid 85）

幂等键 `rel02.interrupt`。Digest `sha256:473143f88223859a64f29e47cf000a030b6c5ccab819afd5f622622823006571`。

| 时点 | 可见 | 可消费 | 五态 | Release / 事件 / 审计 / Outbox / package_release |
|---|---|---|---|---|
| 事务仍开（PgSleep） | 否 | 否 | 五个都是 0 | 0 / 0 / 0 / 0 / 0 |
| 后端已终止，`txid_status=aborted` | 否 | 否 | 五个都是 0 | 0 / 0 / 0 / 0 / 0。暂存 uri 的指针引用是 0，测试清理删掉了未被引用的暂存 |
| 同键重试 | 是 | 是 | 只有 `release.CONSUMABLE=1` | 1 / 0 / 0 / 0 / 0。txid 1625 |
| 同键再试 | 是 | 是 | 仍是这一份 | 计数不变，`replayed=true` |

这次指针事务没有 Outbox 行，所以没有「尚未投递」的指针事件。

### 数据库提交失败（txid 1627，backend pid 86）

幂等键 `rel02.commit-fail`。事务开着时其他连接看不到行。回滚后 `txid_status=aborted`，暂存 `stagingRemoved=1`，`stagingFileRemains=false`，`pointerReferences=0`。指针没有指向那次暂存。

同键重试的行是 `arp.df8c7e4921da89f7ba22c31deedbf152`，txid 1629，`release.CONSUMABLE`，digest `sha256:da02c15cb2405770a5e99d351076b1c96dd0733e58fc8ba9ea5acdf20f14937b`。事件、审计、Outbox 仍是 0。再试不产生第二行。

### Artifact 写入或校验失败

幂等键 `rel02.artifact`。`ARTIFACT_VERIFY_FAILED` 与 `ARTIFACT_STORAGE_FAILED` 都发生在 `BEGIN` 之前，txid 为空。该键的五态全是 0。校验失败的暂存被删除。全表可消费行数仍是失败前的 2，没有新的可消费半成品。

同键、同一版本集合（`schema.rel02.artifact@1.0.0` 与 `skill.rel02.artifact@1.0.0`）重试提交 txid 1630，行 `arp.7da4f82d3574a4a1ee4da7000b7ddd46`，digest `sha256:1d1134ee615a2d30546ee2b98d8236e5a3dd1f322696bcd41f5acb5d9eda1711`。版本集合反序再试命中同一 id 和同一 uri。

### Outbox 投递失败

版本 `asset.rel02.outbox@1.0.0`。生命周期发布事务的 Outbox 行是 `evt.1797247000459.z70x6b5rtw`，xmin **1633**，`event_type=asset.version.published.v1`，`status=pending`。同一事务写入了投影 `PUBLISHED`、发布生命周期事件 1、发布审计 1、这条 Outbox。它没有写入 `artifact_release_pointer`。

此时：

| 问题 | 记录 |
|---|---|
| Release 对操作员可见吗 | 否。没有 `release.*` 行 |
| 可消费吗 | 否。`release.CONSUMABLE=0` |
| 事件投递了吗 | 否。`outbox_deliveries` 对这条事件是 0。回执出现前，事件尚未投递 |
| 生命周期词 | `asset_version.lifecycle_state=PUBLISHED`。这不是 `release.CONSUMABLE` |
| Digest | `sha256:5d323f045f152981c0e6def495973aeffc8c6aa580fcb01fa2593d9cb083edd3` |

随后另一次提交写入可消费指针 `rel02.outbox-pointer`，xmin **1634**，与 1633 不是同一事务。这次指针提交没有新增 Outbox 行。指针 digest `sha256:3472606a69282d81f7e2a63bd613a018d5ea8f0ecc776df7deab0045ddff8b29`。指针提交本身没有待投递事件。1633 那条事件这时仍然没有回执。

消费者 `rel02-outbox-consumer` 第一次抛错：`delivered=0`，`failed=1`，回执仍是 0，`eventDelivered=false`，Outbox `status` 仍是 `pending`，`retry_count` 仍是 0。指针仍是 txid 1634，digest 不变，`release.CONSUMABLE` 仍是这一份。发布事件、发布审计、发布 Outbox 都仍是 1。Release / 事件 / 审计 / Outbox / `package_release` 的计数没有增加。

下一轮同一消费者写入 1 条 `outbox_deliveries` 和 1 条下游通知。`eventDelivered=true` 从这一条回执开始。再投递一次是 `delivered=0`，通知仍是 1。指针 digest 与 txid 不变。

本运行没有启动 relay。回执出现后 `outbox_events.status` 仍是 `pending`。投递与否看 `outbox_deliveries` 回执，不看 relay 的 `sent`。

冻结和评估也各提交了自己的 Outbox 行（全表 Outbox 最终是 3）。本消费者只订阅 `asset.version.published.v1`，没有为那两行写回执。它们随各自业务行提交，并且尚未投递。本文件不把它们记成已送达。

### 重试（txid 1637）

幂等键 `rel02.retry`。第一次提交 `arp.23dc619d152e6d3a09c29f2b01ace796`，digest `sha256:f42897c99e6ab75177938efaca9769f42599892d8acb144db7a376f097a8d991`，`release.CONSUMABLE=1`，前四个态是 0。

同键同字节再试：`replayed=true`，id、digest、uri、txid 都不变。

同键改字节：`ARTIFACT_RELEASE_IDEMPOTENCY_CONFLICT`。行仍是第一次的 id、digest、uri、txid 1637。没有第二份可消费事实。

## 本文件不声称的事

- 不把这五次实验室记录写成生产准入，也不改写 M2 联合门。
- 不把 `release.CREATED` 到 `release.SIGNED` 记成已经有持久化行。当前指针约束只允许 `release.CONSUMABLE`。
- 不把生命周期 `PUBLISHED` 写成 `release.CONSUMABLE`。
- 不把没有回执的 Outbox 行写成已经投递。
- 不把指针事务和生命周期 Outbox 事务写成同一次提交。
