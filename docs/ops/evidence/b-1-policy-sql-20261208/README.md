# B-1 policy SQL 本地自测证据（2026-12-08）

- 状态：**LAB / EXECUTED（13/13 PASS）；非生产、非验收**
- 被测文件：[`deploy/b-1-apply-policy.sql`](../../../../deploy/b-1-apply-policy.sql)
- SQL sha256：`ba4b2dd82f1d32539e4da554acaac34bdbb2a3555ac459528366bb2dd497dd29`
- 自测脚本：[`deploy/b-1-policy-selftest.mjs`](../../../../deploy/b-1-policy-selftest.mjs)（可复跑）
- 执行命令：`node deploy/b-1-policy-selftest.mjs`（仓库根目录）

## 1. 环境与真实性边界

| 项 | 值 |
|---|---|
| 日期 / 时区 | 2026-12-08 / Asia/Shanghai |
| 运行时 | Windows；Node `v24.19.0`；`embedded-postgres` 18.4.0-beta.17（`governance/node_modules`） |
| 数据库 | 本地临时集群（随机端口、临时目录、`persistent:false`），**未连接** `10.0.6.185`、未连生产 `mfg_governance` |
| schema | 最小夹具：`policy(id,subject,resource,action,data_scope,effect)` + `node(id,tenant_id,status)` + `node.win.1/tenant-a`；**不是**全量迁移 schema |
| 执行方式 | 读取 SQL 文件，去掉 psql 元命令（`\set` / `\echo`）后按多语句执行；生产仍须以 `psql` 输出为准（部署包 §6.3） |
| 写入 | 仅本地临时库；无生产写、无生产请求、无 env/compose 变更 |

## 2. 输出（13/13）

```text
B-1 policy SQL selftest
  sql   = deploy/b-1-apply-policy.sql
  sha256= ba4b2dd82f1d32539e4da554acaac34bdbb2a3555ac459528366bb2dd497dd29
  pg    = embedded-postgres (isolated temp cluster)

PASS  apply inserts exactly one exact allow row — {"id":"1","subject":"node.win.1","resource":"market-session:*","action":"mkt.session.read","data_scope":null,"effect":"allow"}
PASS  re-apply is a no-op (still 1 row) — rows=1
PASS  rollback DELETE removes the row
PASS  rollback DELETE is idempotent on an empty set
PASS  re-apply after rollback restores 1 row
PASS  broad market:* allow is rejected without write — B1-PRECONDITION: node.win.1 already has 1 other allow row(s) for mkt.session.read; review and remove broader/differently-scoped grants first (market:* is forbidden)
PASS  explicit deny is rejected — B1-PRECONDITION: node.win.1 has 1 deny row(s) for mkt.session.read; an explicit deny wins over allow (SEC review required)
PASS  explicit deny leaves no allow row
PASS  non-NULL data_scope on target row is rejected — B1-PRECONDITION: node.win.1 already has 1 other allow row(s) for mkt.session.read; review and remove broader/differently-scoped grants first (market:* is forbidden)
PASS  duplicate exact rows are rejected — B1-PRECONDITION: duplicate exact allow rows (2) for node.win.1 / market-session:*; remove duplicates before retrying
PASS  wrong node tenant is rejected — B1-PRECONDITION: node.win.1 tenant_id=tenant-b (expected tenant-a)
PASS  missing node is rejected — B1-PRECONDITION: node.win.1 is not registered
PASS  final clean apply yields exactly 1 row
SUMMARY: 13/13 PASS, 0 FAIL
```

> 该输出为稳定摘要（`initdb`/PG 启动日志已略去；PG 初始化会在 `embedded-postgres` 中打印 locale 警告，不影响结果）。复跑时 `id` 可能从 1 重新开始，断言只看行数与字段。

## 3. 覆盖矩阵

| # | 场景 | 期望 | 结果 |
|---|---|---|---|
| 1 | 首次 apply | 恰好 1 行：`node.win.1 / market-session:* / mkt.session.read / NULL / allow` | PASS |
| 2 | 重复 apply | 不新增（仍 1 行） | PASS |
| 3 | 回滚 DELETE | 行删除（`DELETE 1`） | PASS |
| 4 | 回滚再执行 | `DELETE 0`，不报错 | PASS |
| 5 | 回滚后重新 apply | 恢复 1 行 | PASS |
| 6 | 既有 `market:*` allow | `B1-PRECONDITION` 拒绝，不写入 | PASS |
| 7 | 既有 deny | `B1-PRECONDITION` 拒绝（deny 优先） | PASS |
| 8 | 目标行 `data_scope='tenant-a'` | 拒绝（scope 不符） | PASS |
| 9 | 重复精确行（2 行） | 拒绝（duplicate） | PASS |
| 10 | 节点 tenant ≠ tenant-a | 拒绝 | PASS |
| 11 | 节点未登记 | 拒绝 | PASS |
| 12 | 清理后最终 apply | 1 行 | PASS |

## 4. 同日前置的代码复跑（本次准备时）

| 套件 | 结果 | 命令 |
|---|---|---|
| `governance/test/b-1-node-session-discovery.test.mjs` | **9/9 PASS**（`c96a532`，F1–F3 合入后复跑） | `node --import tsx --test test/b-1-node-session-discovery.test.mjs`（`governance/`） |
| `node-agent/test/session-client.test.mjs` | **12/12 PASS**（`9cdcdf0` 基线；F1–F3 未改 node-agent） | `node --test test/session-client.test.mjs`（`node-agent/`） |
| AC7 负向矩阵（F1–F3） | **14/14 PASS / 0 KNOWN_GAP**（`c96a532`） | 见 [`evidence/c1-ac7-negative-fix-20261208/`](../c1-ac7-negative-fix-20261208/README.md)；生产 AC7-08/09 仍 `NOT RUN` |

## 5. 未覆盖 / 限制

- 未验证生产 `policy` 表上的触发器、权限、锁等待与实际数据分布；生产执行须按部署包 §6.3 记录 psql 输出与前后行快照。
- 未验证 `psql` 对 `\set`/`\echo` 的具体输出格式；SQL 事务/断言已覆盖。
- 未做 24h、未发生产请求、未部署、未改 env。
- 本证据不构成生产验收，也不替代 SEC 对“直写 policy 无 API 审计”的书面口径。
