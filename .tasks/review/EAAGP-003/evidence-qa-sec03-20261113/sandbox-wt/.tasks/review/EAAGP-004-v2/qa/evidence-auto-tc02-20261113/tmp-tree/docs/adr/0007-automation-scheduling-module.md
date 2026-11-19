# 0007. 自动化与调度板块（平台 ADR-9）

- 状态：accepted
- 日期：2026-11-11
- Human 批准：2026-11-11

## 背景

架构蓝图 v2.0 §7.4「任务下发」只有事件/定时/主动三种触发，无订阅、执行池、负载调度、配额、复核、停用；技术方案 §3 无对应表；现状代码只有节点按 Assignment 轮询 TaskRun（ADR-0005），无调度器。

## 决策

把 §7.4 升格为**独立板块「自动化与调度」**：

1. `AutomationSubscription` 生命周期（DRAFT/PENDING_APPROVAL/ACTIVE/PAUSED/STOPPED/EXPIRED）与参数变更重审批；
2. `ExecutionPool`（标签/兼容矩阵/容量/租户/策略）与容量口径；
3. 触发器 → `dispatchKey` 幂等去重 → 候选过滤 → `LOAD_AWARE` 评分 → 创建 Task/TaskRun（DISPATCHING）→ 节点执行；
4. 配额（并发/周期/时长/令牌）、无容量排队+告警+TTL 拒绝（不静默丢弃）；
5. 高风险复核（PDP 判定 + PEP 阻断 + `AWAITING_REVIEW`）；
6. 停用/到期 = 新任务拒绝 + 运行中立即终止（ADR-14）。

## 备选方案

- A) 绑定固定 Assignment：违反 M-04，被否。
- B) 引入外部编排器/新建消息队列：违背最小依赖，被否。
- C) 客户端轮询建 Task：不可控/不可审计，被否。

## 后果

- 正面：可解释、可恢复、可扩容。
- 负面：新增调度组件与容量运维；需 RUN 域扩展 TaskRun 状态（`AWAITING_REVIEW`/`TERMINATION_*`）与 `task.mode` 跨域字段（单独 ADR/Task Order）；一期不自动扩缩容。

## 解释注（2026-11-13，Manager 维护；不改决策正文）

- 本 ADR 决策第 2 条将 `ExecutionPool` 列入「自动化与调度」板块，指 **AUTO 对池的调度使用**（评分/排队/配额/复核/停用）。
- 依据 **FLT-D1**（2026-11-12，Human 已批）与 `docs/architecture/技术方案.md` §8：**池的定义/配置/候选归 FLT**，AUTO 只消费、不拥有池表；`market_pool_member` 不建（成员动态派生）。
- 本注为口径澄清，**不改变本 ADR 的决策正文与 `accepted` 状态**；如需修订正文，另立 ADR。
