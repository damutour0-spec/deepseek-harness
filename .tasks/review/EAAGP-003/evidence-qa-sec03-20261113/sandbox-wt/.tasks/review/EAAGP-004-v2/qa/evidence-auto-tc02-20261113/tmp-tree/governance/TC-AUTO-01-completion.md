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
| `governance/test/automation-dispatch.test.mjs` | 14 个真实 PostgreSQL 测试 |

## 2. 行为

- **租户级角色（D-14）**：`automation-operator` 为租户级；`/dispatch`、`/retry`、`/replay`、`/tool-state`、`/ttl-sweep` 从认证上下文取唯一/default tenant，不接受 body/query 自报；跨租户对象 404；`ttl-sweep` 只扫本租户。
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
# 14/14 PASS

C:\Program Files\nodejs\node.exe .\node_modules\typescript\bin\tsc -p tsconfig.json --noEmit
# exit 0
```

测试覆盖：去重/DUPLICATE、TTL 拒绝、PAUSED 冻结与恢复、工具未执行重试（新 TaskRun）、INVOKED/结果待核实/上限拒绝、结果待核实不重放、死信不可关闭+可重放、纯函数分类。

## 4. NOT RUN

- 未接真实触发器/订阅审批链、真实 FLT 工具事件流、自动重试 worker 的定时驱动、E2 全链路、压测。
- 全量 `governance` 测试中 FLT 用例当前因 `task_run.assignment_id/result` schema 缺失失败（与本改动无关；本模块测试独立通过）。
- 未 commit/push；契约和设计仍为 `proposed`。

## 5. D-14 追加（2026-11-13 15:30 UTC+8，AUTO）

> 本节为追加；以上原文未改。备份：`TC-AUTO-01-completion.md.bak-20261113-auto`。

- **范围**：D-14 租户级 `automation-operator` 收口 + SEC 答复 S2/S3/S5～S8 + 自查缺口 G1～G6。对接说明：`.tasks/review/EAAGP-004-v2/decisions/auto-d14-sec-flt-handoff-2026-11-13.md`。
- **改动**：`src/automation/dispatch.ts`；`test/automation-dispatch.test.mjs`（14 → 24 个测试）；新增迁移 `db/migration-v31-automation-dispatch-tenant-key.sql` 并在 `db/migrations.mjs` 末尾登记 1 行；`README.md` AUTO 节追加。
- **行为**：
  - 作用租户复用 `fleet-auth.singleTenant`：`?tenantId=` 选择器必须属于 `auth.tenantIds`，否则 403 `TENANT_ACCESS_DENIED`；路径寻址跨租户 404 `DISPATCH_NOT_FOUND`；两类拒绝都写 `authz_log`（DENY / TENANT_MISMATCH）。
  - 唯一键 `(tenant_id, dispatch_key)`：不同租户同 key 共存，取消跨租户撞键 409；删除 `createDispatch` 死代码。
  - 节点证书与服务身份调人工端点 403 `AUTOMATION_HUMAN_ONLY`。
  - `/replay`、`/tool-state` 必填 `reason`（400 `REASON_REQUIRED`），写审计。
  - `tool_state` 单调 `NOT_INVOKED → INVOKED_RESULT_UNKNOWN → INVOKED`（可跳级，禁止回退，带条件 UPDATE 防并发回退）：HTTP 回退 409 `TOOL_STATE_REGRESSION`；`syncToolStateForTaskRun` 返回 `{applied,from,to}` / `NO_CHANGE` / `TOOL_STATE_REGRESSION`，未命中或 tenant 不符返回 `null`；审计 `tool_state_synced` / `tool_state_sync_failed`，审计写不进抛 `TOOL_STATE_SYNC_AUDIT_FAILED`。
- **验证（项目 node v24.19.0）**：

```powershell
cd governance
& 'C:\Program Files\nodejs\node.exe' .\node_modules\typescript\bin\tsc -p tsconfig.json --noEmit
# 改前 exit 0 / 改后 exit 0（无输出）
& 'C:\Program Files\nodejs\node.exe' --import tsx --test test/automation-dispatch.test.mjs
# 24/24 PASS
& 'C:\Program Files\nodejs\node.exe' --import tsx --test test/*.test.mjs
# 改前 124/124；改后 140 tests / 134 pass / 6 fail
# 6 个失败全部在 RUN 并行新增的 test/run-tenant-termination.test.mjs（15:24 新建，before hook 失败）；
# 改前 124 项全部仍通过，AUTO 新增 10 项全部通过；单独跑迁移+该文件种子数据成功，失败不在迁移
```

- **NOT RUN**：FLT 侧失败标记字段与 `eventId` 透传（FLT 待办）；S4 `admin` 口径、S6 入账；双人复核（二期）；真实 FLT 事件流 / 多租户 SSO 实环境。未 commit/push。
