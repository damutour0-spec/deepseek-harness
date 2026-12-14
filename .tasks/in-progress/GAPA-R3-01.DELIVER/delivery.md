# GAPA-R3-01.DELIVER Outbox 投递（lab）

基线：`origin/feat/eaagp001-ontology-skill` @ `4672b9e`（已含 PR #83 v72、#86 `GAPA-R3-01.TXN`、#85）。
本分支：`lab/gapa-r3-01-deliver`。与 `.TXN` 分 PR；没有合并，不碰生产。

CI 修复：`legacy-asset-version-map.test.mjs` 的「登记表末尾」断言随 v73 更新为
`migration-v73-outbox-delivery.sql`，避免本 PR 新增迁移后仍断言 v72。交付测试新增 v73 重复应用用例。

## 交付

- `governance/src/outbox-delivery.ts`：通知/投递进程。只 `SELECT outbox_events`，不 UPDATE 投影、生命周期事件或业务审计。
  - `deliverOutboxOnce(pool, deliveries)`：按消费者扫描未回执事实；单条失败不阻塞其它行。
  - `deliverOutboxEvent(pool, delivery, event)`：回执 `outbox_deliveries` 与消费者副作用同一事务提交；回执冲突返回 `duplicate`，不执行副作用。
  - `startOutboxDelivery(...)`：轮询进程。`createAssetReleaseNotificationDelivery(...)`：资产/Release 通知投递。
- `governance/db/migration-v73-outbox-delivery.sql`：`outbox_deliveries`（消费回执/inbox），
  主键 `(consumer, outbox_event_id)`、唯一索引 `(consumer, delivery_key)`。不是第二套 Outbox 表：
  业务事务不写它，只有投递成功才写；失败不写，保留待重试。
- `governance/src/nats.ts`：`OUTBOX_STREAM_SUBJECTS` 增加 `asset.>`。资产事件在 Outbox 里但此前不在
  JetStream stream subjects 内，relay 会因 `no stream matches subject` 一直失败、事件停在 pending。
  `publish` 的 `msgID` 优先取幂等键，重试发布不产生第二条消息。
- `governance/src/index.ts`：`OUTBOX_DELIVERY_ENABLED=true` 时启动通知投递进程；默认关闭，避免与现有 relay
  重复通知。停止进程不丢已提交事实，也不丢弃 Outbox 行。
- `docs/contracts/asset-lifecycle-events.md` §3.2：登记投递语义、回执表、幂等键和 relay 主题覆盖。

消费幂等键：`payload.idempotencyKey` > `payload.eventId` > Outbox 行 ID；不取 `payload.id`，避免同一
PackageRelease 的后续事件被合并成同一事实。

## 未改动

未改资产内容列和 `asset_version`/`asset_definition` 写路径；未改 `.TXN` 的事务写入函数；
未新建第二套 Outbox 表；未改 `node-agent/**`、workflow、生产 env/Secret/Gate；未合并。

## 测试（实际执行）

环境：Windows，Node `v24.19.0`，`governance/` 下运行。一次性隔离库使用仓库自带的
`embedded-postgres` 18.4。本机中文用户名/安装路径会让 embedded `initdb` 报 UTF8 错误，证据运行把该包的
`native/` 复制到 ASCII 路径并只在本地 `node_modules` 覆盖二进制路径（未提交），随后仍用 embedded 一次性库；
CI/Linux 默认路径无需该处理。
**未使用 `postgres:16` 镜像**（本机 Docker daemon 未运行）。

| 命令 | 结果 |
|---|---|
| `node --import tsx test/gapa-r3-01-deliver.test.mjs` | 8 PASS / 0 FAIL |
| `node --import tsx test/legacy-asset-version-map.test.mjs` | 9 PASS / 0 FAIL（末尾断言为 V73） |
| `node --import tsx test/sec-approvals-migration.test.mjs` | 9 PASS / 0 FAIL（含整套 migrations 再执行） |
| `node --import tsx test/s3-s6-migrations.test.mjs` | 7 PASS / 0 FAIL（含迁移可重跑） |
| `node --import tsx test/outbox.test.mjs` | 2 PASS / 0 FAIL |
| `npx tsc -p tsconfig.json --noEmit` | 0 errors |
| `git diff --check` | clean |

覆盖：

1. 消费者关闭：冻结/评估/发布提交后投影、生命周期事件、业务审计、Outbox 行都在，且没有投递回执。
2. relay 接入资产事件：失败保留 `pending` + `retry_count` + `last_error`；恢复且 ack 后才 `sent`。
3. 投递幂等：同一事实第二次 `deliverOutboxOnce` 0 次投递；直接重复投递返回 `duplicate`，下游 Release
   投影仍只有一份；Outbox 行、生命周期事件、审计不被投递改写。
4. 投递失败：不写回执、不改 `status`/`retry_count`/`last_error`、不回滚四类已提交事实；同一消费者下一轮重试成功且只产生一份。
5. 同一幂等键的两条 Outbox 行：一条投递、一条 `duplicate`，只产生一份下游 Release。
6. v73 迁移重复应用：回执表/索引不变，已有回执不被清空。

## 未覆盖 / 限制

- 没有真实 NATS/JetStream 端到端记录；relay 只以注入的 publish 函数验证 ack/失败语义。
- 未跑 `npm test` 全量；本卡要求相关测试 + tsc。
- 未做多投递进程并发压测；幂等由数据库主键/唯一索引保证，竞态由 `ON CONFLICT DO NOTHING` 兜底。
- 通知投递进程默认关闭，外部通道的去重键 `deliveryKey` 需要消费方遵守。

## 回滚

停止投递进程（不设置 `OUTBOX_DELIVERY_ENABLED` 或停 worker）即可暂停投递；已提交的 Outbox 行和
`outbox_deliveries` 回执保留，不删除。迁移是 expand-only，回滚不回拨已提交事实，也不 DROP 表。
relay 的 `asset.>` 主题只做并集，回滚时可保留（不删除已有 stream subjects）。
