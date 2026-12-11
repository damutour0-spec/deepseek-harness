# 板块影响方案：RUN（任务与运行证据）

- 文档状态：`proposed`（T3 板块影响方案；**不构成实施授权，不修改共享契约**）
- 日期：2026-11-11
- 主责：Architect Agent；流程负责人：Manager Agent；实施 Owner：待 Manager 指定（RUN 主责 Developer）
- 依据：[架构影响分析-v2.1](../../../../../docs/architecture/架构影响分析-v2.1.md)、[adr-drafts.md](../adr-drafts.md) ADR-9/11/14、[immediate-termination.md](../immediate-termination.md)、[ready-evidence-schema.md](../ready-evidence-schema.md)、[scheduling-and-capacity.md](../scheduling-and-capacity.md)
- 基线：现状 `task`/`task_run`/`normalized_run_event`/`context_snapshots`/`tool_invocations`；TaskRun 状态机无 `AWAITING_REVIEW`/`TERMINATION_*`（`fleet-v1.ts` L455–466）

## 1. 受影响对象 / 契约 / API / 数据

| 项 | 影响 | 说明 |
|---|---|---|
| `task` | 扩展 | 需 `mode(SESSION/EVENT)`、`grant_id`/`subscription_id`/`trigger_ref`、`session_id`；建议 MKT 用 `task_binding` 投影，减少跨域改表 |
| `task_run` | **状态机扩展** | 需 `AWAITING_REVIEW/APPROVED/REJECTED`、`TERMINATION_REQUESTED/TERMINATING/TERMINATED/TERMINATED_UNCERTAIN`（partial 为标记，非状态；C3）；终止字段（requestedAt/By/reason/safePoint/partial/sideEffects） |
| 证据模型 | **扩展** | 新增 ReadyEvidence、DispatchDecision、ToolExecutionEvidence、TerminationEvidence、ReviewDecision 的关联字段/表；`normalized_run_event` 扩展事件类型 |
| 上下文交付 | 复用/小改 | 现有 `context_snapshots` + `task_context_deliveries`（x25519-HKDF-AES-GCM）可复用；Session 线需把 SessionManifest 授权/装载结果纳入证据 |
| 审批/复核 | 依赖 | `AWAITING_REVIEW` 的决策来自 MKT `review_task` + SEC 审批；RUN 只承接状态与证据 |
| API | 扩展 | TaskRun 终止/复核状态流转接口；证据查询；不得由客户端直接声明 ready/terminated 事实 |
| 事件 | 扩展 | `TASK_RUN_*` 新事件类型（termination/review/partial）经 Outbox 发布 |

**关键判断**：RUN 是"执行事实权威"，不复制 MKT 的 Grant/订阅对象；MKT 通过 `task_binding` 投影关联。**跨域改 `task`/`task_run` 表必须单独 ADR + Task Order**，本方案只提案。

## 2. 需新增/修改的契约（proposed）

| 契约 | 内容 | 状态 |
|---|---|---|
| RUN-EXT-01 TaskRun 状态机 v2 | 增加 `AWAITING_REVIEW→APPROVED/REJECTED`、`TERMINATION_REQUESTED→TERMINATING→TERMINATED*/UNCERTAIN`；非法流转拒绝；CAS 并发 | proposed |
| RUN-EXT-02 Task/TaskRun 业务绑定 | `task.mode`、`grant_id/subscription_id/trigger_ref`（或 MKT `task_binding` 投影）；创建时冻结 Release/Artifact/ContextSnapshot | proposed |
| RUN-EXT-03 终止证据契约 | `termination{requestedAt/By/reason/safePoint/deadline/partial/sideEffects/compensation/evidenceRef}`；签名与不可改写 | proposed |
| RUN-EXT-04 复核状态契约 | `reviewState/reviewTaskId/reviewDecision`；复核通过前不产生外部副作用；驳回可转会话 | proposed |
| RUN-EXT-05 证据类型注册 | Ready/ToolExecution/Termination/DispatchDecision 接入 `normalized_run_event` 或独立表；查询与保留 | proposed |
| RUN-EXT-06 事件扩展 | 经现有 Outbox/NATS 发布；消费者幂等；不改变既有事件 schema（新增 type） | proposed |

## 3. 是否触发已冻结设计（C-01～C-07）返工

| 门禁 | 影响 | 结论 |
|---|---|---|
| C-01 Action | 新增 `mkt.automation.*`/`mkt.session.*` 等；RUN 既有动作不变 | 不返工（SEC 注册） |
| C-02 Principal/Decision | 复核/终止决策纳入统一 Decision schema；TaskRun 主体为系统/任务 | **需对齐**（SEC 主导 C-02 扩展） |
| C-03 审批聚合/一次性消费 | 复核决策可复用审批/决策框架；`AWAITING_REVIEW` 与审批 nonce 消费需明确 | 复用，不返工；需映射 |
| C-04 撤权 | 运行中任务终止（M-07）与 H-SEC-02"已部署实例撤权"需一致 | 需对齐（不返工） |
| C-05 幂等/canonical | TaskRun 创建/证据上报幂等；canonical 证据 digest | 不返工，扩展向量 |
| C-06 闭包/digest | TaskRun 冻结的 Release/Artifact digest 必须来自权威源（ADR-0005 已定义） | 不返工（消费方） |
| C-07 Migration 顺序 | `task_run` 状态/字段扩展属跨域 Migration，必须排入共享顺序并与 MKT 迁移协调 | 不返工，Manager 更新顺序 |

**结论**：RUN **不触发结构性返工**；但 `task`/`task_run` 扩展是**跨域共享表变更**，需单独 ADR/Task Order（与 MKT `task_binding` 投影二选一或并行）。

## 4. 实施顺序与依赖

1. **RUN-1**：TaskRun 状态机 v2 + 终止/复核字段（additive，先于 MKT 终止/复核）。
2. **RUN-2**：Task/TaskRun 绑定字段或 `task_binding` 投影（与 MKT 协同，二选一需 Manager 定）。
3. **RUN-3**：终止证据/复核证据/partial 产物引用。
4. **RUN-4**：证据查询与事件扩展（供 P18/P19/P22、审计）。
5. **RUN-5**：与调度器/节点的 DISPATCHING→RUNNING→COMPLETED/FAILED 流程对齐（复核通过后转 RUNNING）。

**依赖**：SEC（Decision/审批/审计）、FLT（Assignment 校验）、MKT（绑定/复核/终止）、DSH Runtime（终止执行/证据签名）。

## 5. 风险与回滚

| 风险 | 缓解 | 回滚 |
|---|---|---|
| 状态机扩展破坏既有节点/客户端 | 旧状态保留；新状态由 feature flag 启用；非法流转拒绝 | 关闭新状态，回退旧 11 状态 |
| 跨域改表与 MKT 迁移冲突 | Manager 串行排序；优先 `task_binding` 投影减少改表 | 回退投影，不改共享表 |
| 复核通过前副作用未阻断 | PEP + ToolGrant 不签发/不激活；复核状态在 RUN/MKT 双校验 | 保守降级"全部需人工" |
| 终止证据缺失导致 partial 不明 | 服务端 deadline + TERMINATED_UNCERTAIN + 告警 | 人工补证/审计 |
| 历史 TaskRun 迁移 | 新字段可空 + 默认值；历史记录标记 legacy | 保留旧记录只读 |

## 6. 待 Human/SEC 决策项

| ID | 事项 | 决策人 |
|---|---|---|
| OQ-30 | 安全点/partial/补偿（BLOCKER） | Human + SEC |
| OQ-33 | 复核策略、SLA、超时/驳回影响 | Human + SEC |
| — | `task.mode` 跨域改表 vs MKT `task_binding` 投影 | Manager + RUN/MKT |
| — | 复核状态是否占用执行槽位 | Human + Architect（建议不占） |
| — | partial 产物保留期与可见性 | SEC + Human |

## 7. NOT RUN

- 未修改 RUN 代码/Migration/契约；未实现状态机 v2/证据/复核/终止。
- 未执行任何 TaskRun 测试；未验证节点轮询协议对新状态的兼容性。
