# AUTO D-14 对接说明：SEC 角色契约 + FLT→AUTO tool_state 接口（2026-11-13，最终版）

- 作者：AUTO 执行者（Grok Bot）。状态：**IMPLEMENTED（工作区未提交）**，按 D-16 先过 QA 复验再单独提交。
- 依据：`../../project-plan-2026-11-13.md` §6（AUTO / FLT 行）；`decision-log-2026-11-13.md` §8 D-14 / D-16；`../qa/final-acceptance.md` §7.1 非阻断项 P2（FLT→AUTO tool_state 未接线）、P3（AUTO 变更端点未按 tenant 过滤）。
- 代码：`governance/src/automation/dispatch.ts`、`governance/test/automation-dispatch.test.mjs`、`governance/db/migration-v31-automation-dispatch-tenant-key.sql`（新增）、`governance/db/migrations.mjs`（登记 1 行）。FLT 的 `governance/src/flt-tool-events.ts` 未改动。
- SEC 答复来源：SEC 模块 2026-11-13 14:58（UTC+8）；S3 由 Manager 15:00 定（经 SEC 转述）。S6 跨模块错误码待 Manager 记入决策日志；S4 待 li 确认。

---

## 1. SEC 角色契约（结论与实现）

| # | 项 | 结论 | 状态 | AUTO 实现 |
|---|---|---|---|---|
| S1 | 角色名 | 沿用 `automation-operator`（与 RUN `SYSTEM_TERMINATION_ROLES` 同名）；SEC 在 permission-matrix 登记为租户级 | SEC 可入账 | `requireAutomation` 放行 `automation-operator`、`admin` |
| S2 | 作用域 | 只取认证上下文，不接受 body 自报；多租户成员可用 `?tenantId=`，必须属于 `auth.tenantIds`，否则 403 `TENANT_ACCESS_DENIED` | SEC 可入账 | 自写 `tenantOf` 已删除，改为 `tenantFor()` → `fleet-auth.singleTenant(req, query.tenantId)`；选择器被拒写 `authz_log` |
| S3 | 权限点 / 复核 | 一期不拆角色；replay 与人工改 tool-state 必填理由并写审计；双人复核放二期；tool-state 只进不退 | Manager 已定 | `/replay`、`/tool-state` 缺 `reason` → 400 `REASON_REQUIRED`；审计 `automation.dispatch.dead_letter_replayed`、`automation.dispatch.tool_state_set` 带 `reason`、`actor`。权限点 `auto.dispatch.replay` 仅作为审计/authz 的 action 名，**未**接入 casbin 策略（一期不拆角色） |
| S4 | `admin` 口径 | SEC 倾向租户级、一期不开跨租户运维通道 | **待 li** | 保持现状：`admin` 可调，但同样受 `singleTenant` 约束，不能跨租户 |
| S5 | 节点 / 服务身份 | 一期人工端点拒绝服务身份与节点证书；FLT 进程内同步租户取 `instance.tenant_id`；未来服务 HTTP 通道取绑定 `serviceTenantId` | SEC 可入账 | `auth.nodeId` 或 `auth.serviceId` → 403 `AUTOMATION_HUMAN_ONLY` |
| S6 | 错误码 | 路径寻址（含 dispatchKey）跨租户 → 404 `DISPATCH_NOT_FOUND`（防枚举，登记为例外）；显式选择器不匹配 → 403 `TENANT_ACCESS_DENIED` | **待 Manager 入账** | 已按此实现 |
| S7 | 唯一键 | 改为 `(tenant_id, dispatch_key)`，key 格式不变；取消 409 `DISPATCH_KEY_TENANT_CONFLICT` | SEC 可入账 | 迁移 `migration-v31-automation-dispatch-tenant-key.sql`；attempt 表加 `tenant_id`，主键 `(tenant_id, attempt_key)`，唯一 `(tenant_id, dispatch_key, attempt_no)`，复合外键；`ON CONFLICT (tenant_id, dispatch_key)` |
| S8 | 审计 | 跨租户拒绝写 `authz_log`：DENY / TENANT_MISMATCH，记 principal、请求对象、实际租户，口径同 TC-FLT-02 | SEC 可入账 | `authz_log(user_id=principal, resource='automation_dispatch:<key>'或'automation_dispatch:*', action='auto.dispatch.<op>', data_scope=JSON{decision,reason,callerTenant/requestedTenant,actualTenants/memberTenants}, allowed=false)`；走独立连接，事务回滚也保留；对象真不存在时不记 |
| S9 | RUN 终止入口 | `termination-request` 由 RUN 按同口径校验并补测试 | 已派 RUN | AUTO 不涉及 |

## 2. FLT→AUTO 接口规格

### 2.1 进程内接口（FLT 调用）

```ts
// governance/src/automation/dispatch.ts
export function mapFltToolState(state: string): 'NOT_INVOKED' | 'INVOKED' | 'INVOKED_RESULT_UNKNOWN' | null;
export type ToolStateSyncResult =
  | { applied: true; from: ToolState; to: ToolState; dispatchKey: string }
  | { applied: false; reason: 'NO_CHANGE'; dispatchKey: string; current: ToolState }
  | { applied: false; reason: 'TOOL_STATE_REGRESSION'; dispatchKey: string; current: ToolState; attempted: ToolState };
export async function syncToolStateForTaskRun(
  pool: Pool, taskRunId: string, fltState: string, tenantId?: string,
  options?: { eventId?: string | null },
): Promise<ToolStateSyncResult | null>;
```

- **入参**
  - `taskRunId`：事件的 `taskRunId`，匹配 `market_trigger_dispatch.run_id` 或 `task_id`（同租户内）。
  - `fltState`：`deriveToolState()` 结果。映射：`COMPLETED/FAILED/INVOKED → INVOKED`，`INVOKED_RESULT_UNKNOWN → INVOKED_RESULT_UNKNOWN`，`NOT_INVOKED → NOT_INVOKED`，其他 → 返回 `null`。
  - `tenantId`：**必须**是已认证实例的 `instance.tenant_id`（S5），不得取请求体。缺失 → `null`。
  - `options.eventId`（新增、可选）：写入审计，作为追溯键。FLT 现有调用未传，审计里 `eventId` 为 `null`；**建议 FLT 传 `{ eventId: b.eventId }`**。
- **状态迁移（单调，同一 attempt 内）**：`NOT_INVOKED → INVOKED_RESULT_UNKNOWN → INVOKED`，允许跳级（`NOT_INVOKED → INVOKED`），允许 `UNKNOWN → INVOKED`；**禁止** `INVOKED → UNKNOWN` 和任何回到 `NOT_INVOKED`。旧稿 §2.1 中"`INVOKED_RESULT_UNKNOWN ↔ INVOKED` 双向"作废。新 attempt（retry/replay 新建 TaskRun）从 `NOT_INVOKED` 重新起算，旧 run 的事件不会再命中。
  - 并发保护：`SELECT ... FOR UPDATE` + 带条件 `UPDATE ... WHERE rank(tool_state) < rank(目标)`。
  - 派发 `status` 不变；仅当派发已 `REJECTED` 且目标为 `INVOKED_RESULT_UNKNOWN` 时补死信。
  - 同步把最新 attempt 的 `tool_state` 一并推进。
- **返回**：`{applied:true,from,to,dispatchKey}`；`{applied:false,reason:'NO_CHANGE',...}`；`{applied:false,reason:'TOOL_STATE_REGRESSION',current,attempted,...}`（回退**不抛异常**）；记录不存在或 tenant 不符 → `null`。
- **审计（AUTO 写，沿用 outbox 审计 `automation.dispatch.*`）**：
  - 生效：`tool_state_synced`，`result:'APPLIED'`，含 `eventId/taskRunId/from/to/tenantId`；
  - 回退被拒：`tool_state_synced`，`result:'REJECTED_REGRESSION'`；
  - `NO_CHANGE` 不写（避免事件重放刷屏）；
  - 内部出错：回滚后写 `tool_state_sync_failed`，然后抛 `DomainError(500,'TOOL_STATE_SYNC_FAILED')`；审计也写不进 → 抛 `TOOL_STATE_SYNC_AUDIT_FAILED`。
- **幂等**：幂等键是 FLT 事件 `event_id`（FLT 入库 `ON CONFLICT (event_id) DO NOTHING`）。AUTO 侧按状态值判定，同一事件重放得到 `NO_CHANGE`，不重复推进、不重复写生效审计。
- **兼容性**：FLT 现有调用 `await syncToolStateForTaskRun(pool, b.taskRunId, state.state, b.tenantId)` 只 `await`、不读返回值，异常被 `try/catch` 记 `console.warn`。返回值类型改变与新增可选参数均不破坏现有调用（tsc 0、FLT 相关测试全绿）。

### 2.2 FLT 侧待办（FLT 自己改，AUTO 未改 `flt-tool-events.ts`）

1. 同步失败标记：FLT 在 `flt_resource_tool_event` 上新增 `tool_state_sync_failed_at TIMESTAMPTZ`、`tool_state_sync_error TEXT`（字段由 FLT 加、FLT 写）。当 `syncToolStateForTaskRun` 抛异常（`TOOL_STATE_SYNC_FAILED` / `TOOL_STATE_SYNC_AUDIT_FAILED`）时写入这两个字段，供补偿/对账查询；替代现在只 `console.warn` 的做法。
2. 租户来源：`flt-tool-events.ts` 中传给 AUTO 的 `b.tenantId` 改为 `instance.tenant_id`（S5）。鉴权模式下二者等值，但 `AUTH_DISABLED=true` 时 `b.tenantId` 来自请求体。
3. 传 `eventId`：调用改为 `syncToolStateForTaskRun(pool, b.taskRunId, state.state, instance.tenant_id, { eventId: b.eventId })`。
4. 乱序推导：`deriveToolState` 在最新 toolCallId 只有 FINISHED 时返回 `NOT_INVOKED`。AUTO 已拒绝回退，但建议 FLT 推导时"任一调用有事件即视为已调用"，从源头消除。

### 2.3 人工 HTTP 接口

`POST /api/v1/automation/dispatches/{dispatchKey}/tool-state[?tenantId=]`，body `{ toolState, reason, errorCode?, resultVerification? }`：
- 角色 `automation-operator | admin`（SSO 用户；节点/服务身份 403 `AUTOMATION_HUMAN_ONLY`）；
- 跨租户 404 `DISPATCH_NOT_FOUND`（写 authz_log）；选择器非成员 403 `TENANT_ACCESS_DENIED`；
- 非法值 400 `INVALID_TOOL_STATE`；缺理由 400 `REASON_REQUIRED`；
- 回退 409 `TOOL_STATE_REGRESSION`（响应含 `current`、`attempted`）；同值返回 200 `{applied:false, reason:'NO_CHANGE'}`；
- 生效写审计 `tool_state_set`；`INVOKED_RESULT_UNKNOWN` 直接转死信。

## 3. 缺口处置（对应旧稿 G1～G8）

| # | 缺口 | 处置 |
|---|---|---|
| G1 | HTTP `/tool-state` 可回退 | 已修：409 `TOOL_STATE_REGRESSION`，带条件 UPDATE；测试覆盖 |
| G2 | 自动同步可回退（乱序事件） | 已修：单调 + 返回值契约；乱序事件、并发测试覆盖 |
| G3 | 同步失败被吞 | AUTO 侧已修（审计 + 抛异常）；FLT 侧失败标记字段见 §2.2-1，待 FLT |
| G4 | 自动同步不写审计 | 已修：`tool_state_synced` |
| G5 | `tenantOf` 重复实现 | 已修：复用 `fleet-auth.singleTenant` |
| G6 | `createDispatch` 死代码 | 已删（随 S7 一并删除跨租户撞键 409） |
| G7 | `AUTH_DISABLED` 下租户取请求体 | 待 FLT（§2.2-2） |
| G8 | `flt-tool-events.ts` 接线 hunk 归属 | 归 FLT，需 FLT owner 认领并随 FLT 卡过 QA |

## 4. 未决

- S4 `admin` 口径（待 li）；S6 错误码例外（待 Manager 入账 decision-log）。
- 双人复核（二期）；`auto.dispatch.replay` 接入策略引擎（未做，一期不拆角色）。
- FLT 侧 §2.2 四项。
- 实环境（真实 FLT 事件流、多租户 SSO）未验证：NOT RUN。

## 状态更新（2026-11-13 17:15 UTC+8）

- S4 已由 li 于 16:44 确认（见 `decision-log-2026-11-13.md` §9 第 263 行，已核对）：一期 AUTO 端点上的 admin 也只限本租户，不开跨租户运维通道。按 S6 口径：路径寻址跨租户返回 404 `DISPATCH_NOT_FOUND`，selector `?tenantId=` 不符返回 403 `TENANT_ACCESS_DENIED`，并写 `authz_log`（DENY / TENANT_MISMATCH）。
- 核查确认 `dispatch.ts` 中 admin 没有跨租户放行，生产代码未改动；在 `automation-dispatch.test.mjs` 中补 3 条 admin 跨租户测试（HTTP `listen(0)` 动态端口，嵌入式 PG 端口同改为动态），已与 G2 一并送 QA。结果：tsc 0，AUTO 27/27，全量 174/174。
- G2 已按 Manager 拆法改测试：经 FLT 事件路径不再期望 `REJECTED_REGRESSION`（FLT 源头不再下发 NOT_INVOKED，断言派发记录不被改写、仅有两条 APPLIED 审计）；直接调用 AUTO 时 HTTP 409 `TOOL_STATE_REGRESSION` 与回退被拒审计不变。
- 上文第 6、17、90 行的「S4 待 li」为历史记录，保留原文，以本节为准。
