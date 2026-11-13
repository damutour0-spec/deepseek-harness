# TC-AUTO-01 完成报告（2026-11-13）

- 状态：**代码级实现完成**；未 commit/push；未声称全链路验收。
- 范围：只实现派发表硬规则；不新建 outbox/第二套调度器，不改表名，不碰执行池。
- 契约：`architect/scheduling-and-capacity.md` §3.8、`automation-subscription-contract.md` §9.1、`p9-subscription-fields.md` §6.1（均 `proposed`）。

## 1. 改动文件

| 文件 | 内容 |
|---|---|
| `governance/db/migration-v31-automation-dispatch.sql` | 新建 `market_trigger_dispatch`（dispatch_key PK、TTL 冻结字段、tool_state/result_verification、死信字段）与 `market_dispatch_attempt`（attempt_key PK、lineage_id、attempt_no、run_kind、revision、task/run） |
| `governance/src/automation/dispatch.ts` | 去重创建、首次派发、TTL 扫描、PAUSED 冻结、池状态投影、重试分类、重试/重放、工具状态、死信拒绝关闭 |
| `governance/src/index.ts` | 注册 `registerAutomationDispatch` |
| `governance/db/migrations.mjs` | 追加新迁移 |
| `governance/test/automation-dispatch.test.mjs` | 8 个真实 PostgreSQL 测试 |

## 2. 行为

- **去重**：`INSERT ... ON CONFLICT (dispatch_key) DO NOTHING`；重复创建返回 `duplicate=true`，不新增 dispatch、不建 Task；重复 `/dispatch` 不重复建 TaskRun。
- **TTL**：`sweepQueueTtl` 对 QUEUED 计算有效年龄；超 `queueTtlMs` → `REJECTED(EVT_QUEUE_TTL_EXCEEDED)`；PAUSED 冻结（`ttl_paused_at/paused_total_ms`），恢复 ACTIVE 后按有效时长计算；超 `maxPauseHoldMs` → `EVT_POOL_PAUSED_TIMEOUT`。
- **池状态**：`applyPoolState` 只同步派发侧副本；DRAINING/CLOSED 使 QUEUED 立即 REJECTED；不写 FLT 执行池表。
- **重试分类**：`classifyRetry` 仅 `NOT_INVOKED` 可重试；`INVOKED`、`INVOKED_RESULT_UNKNOWN`、池/TTL/配额/输入、`attempt_no>=4` 拒绝；结果待核实永不重试/重放；拒绝时进死信。
- **重试/重放**：同 dispatchKey、attempt_no+1、新 `market_dispatch_attempt` + 新 TaskRun；使用传入的当前 ACTIVE revision；重放保留 event_id。
- **死信**：`dead_letter_id` 内嵌在派发记录；`/dead-letter/close` 返回 409 `DEAD_LETTER_NOT_CLOSABLE`；仅非结果待核实可重放。

## 3. 验证

```powershell
cd governance
C:\Program Files\nodejs\node.exe --import tsx --test test/automation-dispatch.test.mjs
# 8/8 PASS

C:\Program Files\nodejs\node.exe .\node_modules\typescript\bin\tsc -p tsconfig.json --noEmit
# exit 0
```

测试覆盖：去重/DUPLICATE、TTL 拒绝、PAUSED 冻结与恢复、工具未执行重试（新 TaskRun）、INVOKED/结果待核实/上限拒绝、结果待核实不重放、死信不可关闭+可重放、纯函数分类。

## 4. NOT RUN

- 未接真实触发器/订阅审批链、真实 FLT 工具事件流、自动重试 worker 的定时驱动、E2 全链路、压测。
- 全量 `governance` 测试中 FLT 用例当前因 `task_run.assignment_id/result` schema 缺失失败（与本改动无关；本模块测试独立通过）。
- 未 commit/push；契约和设计仍为 `proposed`。
