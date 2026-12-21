# Item 165 — 并发不同键发布 500/25P02（appendAssetAuditEvent 事务内重试 23505）

隔离库证据。不是生产准入，也不是 M2 放行。

## 基线与范围

- 基线：开发起点 `feat/eaagp001-ontology-skill` @ `9b9593f`（已包含 PR #138 / item 111，且晚于 `f90bddb`）；提交前 fetch 并 rebase 到最新主线 `0d5b6a2`（含 PR #137，无冲突）；PR #139 CI 假失败修复时再次 fetch 并 rebase 到 `33bf8d5`（无冲突）。
- 分支：`damutour0-spec/item-165-concurrent-publish-audit`。
- PR：https://github.com/damutour0-spec/deepseek-harness/pull/139 （未合并，等待 CI 绿与独立 QA）。
- 改动：
  - `governance/src/assets/audit-service.ts`：修复 `appendAssetAuditEvent` 并发重试路径。
  - `governance/test/item165-concurrent-publish-audit.test.mjs`：新增并发不同键/同键、触发器扩窗、审计链、原子性、Consumable 指针与自动提交用例。
  - `governance/test/skill-manifest.test.mjs`：进程内 fake DB 的 `INSERT INTO asset_audit_event` 桩对齐真实 PostgreSQL `RETURNING event_id` 语义。
  - `.tasks/in-progress/ITEM165/`：本目录证据。
- 未改：迁移/v72–v80、B 文件、node-agent、生产配置、错误码/契约语义；未弱化审计只追加、幂等或发布原子性。

## 缺陷根因

`appendAssetAuditEvent` 先读 `asset_audit_event` 同一 `chain_id` 的 `MAX(sequence)` 与链尾 `event_hash`，再插入下一序号。不同键发布在同一租户同一天的审计链上竞争同一个 `(chain_id, sequence)` 唯一键（`asset_audit_event_chain_sequence_key`）：

1. 两个发布事务各自算出相同 `sequence`。
2. 先提交者的插入占住唯一索引，另一个事务等待后收到 `23505`。
3. 旧实现捕获 `23505` 后直接在**同一个已中止事务**里 `continue`，下一条 `SELECT` 在 PostgreSQL 中必然得到 `25P02`（`current transaction is aborted`），首试返回 HTTP 500。
4. 失败事务整体回滚，没有留下半成品；之后再补发可让每个键各一份。

item 111 的 `pause-publish` 触发器只是把第一个事务停在审计插入之后、提交之前，放大这个并发窗口，不是缺陷原因。

## 修复

`governance/src/assets/audit-service.ts`：

- 把审计插入改为 `INSERT ... ON CONFLICT (chain_id, sequence) DO NOTHING RETURNING event_id`。
- 若并发冲突导致 `DO NOTHING` 返回 0 行，PostgreSQL 不抛错、不中止调用方事务；循环重新读取链尾（包含刚提交的赢家）后重算 `sequence` / `prevEventHash` / `eventId` / `eventHash` 再试。重试上限从 2 次提高到 8 次（多个键同时竞争同一天同名链时仍能全部落地）。
- 其他唯一键冲突或非冲突错误仍原样抛出，调用方事务照常回滚；审计仍与发布投影、生命周期事件、Outbox 同事务写入。
- 不新增表锁、咨询锁或迁移；唯一等待仍是唯一索引本身的正常行级等待。

## PR #139 CI 假失败修复（skill-manifest fake DB）

PR #139 首次 CI 双红中 `governance/test/skill-manifest.test.mjs:701` 失败（outsider 期望 404、实际 503）并非产品回归：该用例的进程内 fake DB 对 `INSERT INTO asset_audit_event` 返回 `{ rows: [], rowCount: 1 }`（旧契约，旧代码忽略返回行），而修复后的 `appendAssetAuditEvent` 以 `ON CONFLICT DO NOTHING RETURNING event_id` 的 `rows.length > 0` 判定成功，于是把 fake DB 的 0 行误判为并发冲突并重试 8 次后抛出 `ASSET_AUDIT_CHAIN_CONFLICT`。已将该桩改为返回 `{ rows: [{ event_id: params[0] }], rowCount: 1 }`，与真实 PostgreSQL `RETURNING` 语义一致；全库 grep 确认测试 fake 桩只有这一处（`acx-b-m2-consistency.test.mjs` 的 INSERT 使用真实 PG，无需修改）。产品逻辑与契约未改。

## 保存点（SAVEPOINT）方案与事务语义说明

评估过两种事务内重试方案：

1. **SAVEPOINT 包住插入 + `ROLLBACK TO SAVEPOINT` 后重试**
   能修复 25P02：`ROLLBACK TO SAVEPOINT` 可让已中止事务恢复可用。但它把审计插入放进子事务，PostgreSQL 会给子事务分配独立 xid，导致审计行的 `xmin` 与同一发布事务里的 `asset_lifecycle_event` / `outbox_events` / `asset_version` 行不同。现有 item 111 同键用例与 ACX-B-M2 M2-1 都用 `xmin` 证明四类事实同一事务，保存点会破坏这一既有证据；此外自动提交连接（如池上的拒绝审计）需要额外探测 `SAVEPOINT` 的 `25P01`。因此未采用。
2. **本次采用：`ON CONFLICT (chain_id, sequence) DO NOTHING` + 重读重试**
   冲突时不抛错、不中止事务、不产生子事务；审计行仍使用顶层事务 xid，与同事务其它事实的 `xmin` 一致。仍在业务事务内插入，因此：
   - 发布投影、生命周期事件、审计、Outbox 仍是同一事务，提交前不可见、回滚一起消失；
   - 非 23505 的审计失败（本测试用触发器注入）仍让整笔发布回滚，不留半成品；
   - 并发同键仍在版本行锁上串行，第二个请求重放，只保留一份事件/审计/Outbox；
   - 并发不同键各自成功，审计链 `sequence` 连续、无重复、`prevEventHash` 首尾相连；
   - 自动提交连接（`writeDenialAudit` 等走 Pool）同样工作，无需 SAVEPOINT 探测。

## 失败复现（修复前）

命令（在 `governance/`，隔离 embedded-postgres）：

```text
node --import tsx --test --test-concurrency=1 --test-reporter=spec test/item165-concurrent-publish-audit.test.mjs
```

结果：`tests 1 / pass 0 / fail 1`。三个不同键并行发布首试响应：

```json
[
  { "status": 200, "code": null, "message": null },
  { "status": 500, "code": "25P02", "message": "current transaction is aborted, commands ignored until end of transaction block" },
  { "status": 500, "code": "25P02", "message": "current transaction is aborted, commands ignored until end of transaction block" }
]
```

同时并发同键场景仍为 `[200, 200]` 且只一份事实。原始输出在 `before-fix-repro.txt`，结构化断言在 `before-fix-evidence.json`。

## 修复后结果

同一命令：`tests 1 / pass 1 / fail 0`。场景结果（`run-evidence.json`、`after-fix-evidence.json`、`after-fix-test.txt`）：

- **并发不同键（3 键，审计插入触发器扩窗）**：3 个后端同时在审计插入处等待后释放；首试响应 `[200, 200, 200]`；每键恰好 1 份生命周期事件、1 条 `ast.version.publish` 审计、1 条 `asset.version.published.v1` Outbox，投影 `PUBLISHED`；每键四类事实 `xmin` 一致；审计链 13 行 `sequence` 1..13 连续、无重复、`prevEventHash` 首尾相连。
- **并发同键**：两个后端重叠（一个停在发布事务 Outbox 触发器，一个等 `transactionid` 锁）；首试 `[200, 200]`，再次重放 200；事件/审计/Outbox/投影各 1；四类事实 `xmin` 全部相同（`1704`）。
- **非 23505 审计失败原子性**：触发器注入审计插入失败 → HTTP 500；发布事实四类全部不存在，版本仍是 `EVALUATED`，无孤儿审计/Outbox/事件。
- **Consumable 指针**：并发同键 `publishVerifiedArtifactRelease` 一创建一重放、库中 1 行 `release.CONSUMABLE`；不同键两笔各 1 行 `release.CONSUMABLE`。
- **自动提交 Pool 追加**：`appendAssetAuditEvent(pool, ...)` 连续两条为 `sequence` 1、2，链哈希相连。

## 回归测试

全部使用隔离 embedded-postgres（PostgreSQL 18.4 on x86_64-windows），`--test-concurrency=1`。以下结果均在 rebase 到 `33bf8d5` 后重跑确认（0 fail）。

| 命令测试文件 | 结果 | 日志 |
|---|---|---|
| `test/skill-manifest.test.mjs`（含 P2-2 fake DB 修复） | 32 pass / 0 fail | `skill-manifest-after-fix.txt`、`skill-m2-item165-after-rebase.txt` |
| `test/acx-b-m2-consistency.test.mjs` | 7 pass / 0 fail（M2-1 四类事实 txid 全部 `1689`） | `skill-m2-item165-after-rebase.txt`、`related-regression-2-after-rebase.txt` |
| `test/item165-concurrent-publish-audit.test.mjs` | 1 pass / 0 fail（含不同键/同键四类事实 xmin 一致） | `skill-m2-item165-after-rebase.txt`、`item165-final-after-rebase.txt`、`run-evidence.json` |
| `test/item111-outbox-interrupt.test.mjs`（SIGKILL、投递中断、并发同键/不同键） | 2 pass / 0 fail | `item111-regression-after-rebase.txt`；更新后的证据归档在 `item111-run-evidence-after-fix.json`（`concurrentSameKey.firstAttempt` 与 `differentLifecycleKeys.firstAttempt` 均为 `PASS`）；tracked 的 `.tasks/in-progress/ITEM111/run-evidence.json` 已恢复原样，未改 item 111 交付物 |
| `test/gapa-r3-01-txn.test.mjs` `test/gapa-r3-01-interrupt.test.mjs` `test/gapa-r3-01-deliver.test.mjs` `test/acx-a-rel-03-artifact-release.test.mjs` | 21 pass / 0 fail | `related-regression-after-rebase.txt`（首轮 `related-regression.txt`） |
| `test/acx-a-rel-02-five-failures.test.mjs` `test/gapa-r2-02-audit-revoke.test.mjs` `test/acx-b-m2-consistency.test.mjs` | 15 pass / 0 fail | `related-regression-2-after-rebase.txt`（首轮 `related-regression-2.txt`） |
| `test/asset-v2-lifecycle.test.mjs` `test/asset-routes-s1.test.mjs` `test/asset-v2-permission.test.mjs` `test/gapa-r3-04-retirement.test.mjs` | 26 pass / 0 fail | `related-regression-3-after-rebase.txt`（首轮 `related-regression-3.txt`） |

静态检查（rebase 后）：

```text
governance> .\node_modules\.bin\tsc.cmd --noEmit -p tsconfig.json   # 退出码 0
repository> git diff --check origin/feat/eaagp001-ontology-skill HEAD  # 无输出，退出码 0
```

## 未覆盖 / 边界

- Docker `postgres:16.16`：**NOT RUN**。本机 Docker 引擎管道不存在（`npipe:////./pipe/dockerDesktopLinuxEngine`），全部结果为一次性 embedded PostgreSQL 18.4，不写成 PG16 结论。
- 全量 `npm test`：**NOT RUN**（仅运行上述相关测试与 item 165 新测试）。
- 独立 QA / 合并 / 准入：未进行；本 PR 只修该并发缺陷并附测试/证据，不称准入。

## 回滚

回退本次提交即可（仅 `audit-service.ts`、新测试和 ITEM165 证据；无迁移变更、无数据回填）。

## 证据文件

- `before-fix-repro.txt`、`before-fix-evidence.json`：修复前 500/25P02 复现。
- `after-fix-test.txt`、`after-fix-evidence.json`、`run-evidence.json`、`skill-m2-item165-after-rebase.txt`、`item165-final-after-rebase.txt`：修复后测试输出与结构化结果。
- `skill-manifest-after-fix.txt`：PR #139 CI 假失败修复后的 skill-manifest 测试输出。
- `item111-regression.txt`、`item111-regression-after-rebase.txt`、`item111-run-evidence-after-fix.json`：item 111 回归。
- `related-regression*.txt`、`related-regression*-after-rebase.txt`：REL-02/REL-03、M2 一致性、审计吊销及资产写路径回归。
