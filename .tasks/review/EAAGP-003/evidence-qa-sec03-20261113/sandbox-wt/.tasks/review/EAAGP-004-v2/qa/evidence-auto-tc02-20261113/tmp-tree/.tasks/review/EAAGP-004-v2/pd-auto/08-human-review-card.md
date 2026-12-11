# AUTO 模块 Human 评审卡（返工版 v3）

- 文档状态：`draft-for-human-review`
- 模块：T4-AUTO（调度队列 / 调度器健康 / G3 操作入口 / 嵌入组件）
- 返工依据：[adopted-decisions.md](../decisions/adopted-decisions.md) A2/A4/A6/G1/G2/G3/G6
- 材料：[README.md](./README.md)、[高保真 UI](./03-high-fidelity-ui.md)、[可交互原型](./prototype/auto-console.html)、[IA](./01-page-inventory-and-ia.md)、[状态矩阵](./04-ui-state-matrix.md)
- 建议用时：20–30 分钟（原型 6 步走查）

## 1. 本次请 Human 决策的三件事

| # | 评审点 | 请确认 |
|---|---|---|
| 1 | **页面结构** | AUTO 只保留“调度队列 + 调度器健康 + 派发详情抽屉 + G3 操作”是否足够；调度决策卡嵌入 RUN-02、运行态子区嵌入 MKT-10 是否比 AUTO 自建页更合理；池只读徽标是否满足值班判断 |
| 2 | **高保真界面** | 队列信息密度/列顺序是否适合值班；G3 确认弹窗是否把“当前 ACTIVE revision、重新候选、新 TaskRun、审计”说清楚；健康页指标/告警是否可读 |
| 3 | **交互流程** | 取消/重试/死信重放的允许状态、revision 规则、失败/降级/STALE/UNKNOWN 状态是否符合真实值班流程；是否遗漏“排队项在池 PAUSED/DRAINING 时如何处理”的可见性 |

## 2. 6 步走查（原型内可点击）

| 步 | 页面/操作 | 预期看到 | 截图 |
|---|---|---|---|
| 1 | 调度队列总览 | dispatchKey 主键、派发状态、池只读徽标、RUN 深链；无“成功”标签 | `01-dispatch-queue.png` |
| 2 | 排队中 → 取消 | 第 3 位 / TTL → 确认 → CANCELLED，无 TaskRun | `02`、`07` |
| 3 | 拒绝 → 重试 | 原 r2 → 当前 ACTIVE r3；**同 dispatchKey / attemptNo+1 / 新 attempt(RETRY)**；重新候选；新 TaskRun | `03`、`08` |
| 4 | 死信 → 重放 | 原 eventId/保留期；**同 dispatchKey / attemptNo+1 / attempt(REPLAY)**；死信不可关闭 | `04`、`09` |
| 5 | 派发详情/决策卡 | `dispatchDecision`、`CAND_*`、容量快照；同一组件在 RUN-02 | `05`、`13` |
| 6 | 调度器健康 | 心跳/延迟/错过调度/租约/拒绝率/触发拒绝；DEGRADED 不伪装正常 | `10`、`11` |

补充：切换到“部分降级 / STALE / UNKNOWN / 能力不支持 / 无权限”状态，检查操作是否禁用并给原因；点击“自检”查看 15 项前端逻辑结果。

## 3. 重点看 6 张图

| 图 | 看什么 |
|---|---|
| [调度队列](assets/01-dispatch-queue.png) | 列顺序/密度；池只读、RUN 深链是否清楚 |
| [派发详情决策](assets/05-dispatch-detail-decision.png) | `CAND_*`/评分/容量快照是否足以解释一次派发 |
| [重试弹窗](assets/08-modal-retry.png) | 原 revision → 当前 ACTIVE、同 dispatchKey / attemptNo+1 / 新 attempt、重新候选、新 TaskRun 是否说清 |
| [死信重放](assets/09-modal-replay.png) | 原 eventId、同 dispatchKey / attempt(REPLAY)、不可关闭、重放≠原执行完成 |
| [调度器健康](assets/10-scheduler-health.png) | 指标与告警是否覆盖值班；是否缺关键指标 |
| [订阅子区](assets/14-component-subscription-subarea.png) | 只读边界；修改走 MKT revision 是否明确 |

## 4. 需要 Human 明确回答

| # | 问题 | 结论（请填写） |
|---|---|---|
| Q1 | AUTO 只保留“调度队列 + 健康 + G3 + 嵌入组件”是否接受？ | ☐ 接受 ☐ 调整：____ |
| Q2 | 派发详情用右侧抽屉（720px）是否可接受？是否需要独立页面？ | ☐ 接受 ☐ 独立页：____ |
| Q3 | G3 重试/重放“同 dispatchKey + attemptNo+1 + 新 attempt，且一律使用订阅当前 ACTIVE revision”是否符合业务？ | ☐ 接受 ☐ 调整：____ |
| Q4 | 取消仅限 QUEUED，且不产生 TaskRun；是否需要允许取消 DISPATCHING（租约中）？ | ☐ 仅 QUEUED ☐ 也允许 DISPATCHING：____ |
| Q5 | 重试是否应计入订阅配额？重试上限建议？ | ☐ 计入 ☐ 不计入；上限：____ |
| Q6 | 死信重放是否沿用原输入/payload？死信“不可关闭、仅重放”是否接受？ | ☐ 沿用 ☐ 重新输入；☐ 接受不可关闭 ☐ 调整：____ |
| Q7 | 池 PAUSED 冻结 TTL / DRAINING、CLOSED 立即拒绝 / 超 `maxPauseHoldMs` 拒绝，是否符合运维预期？ | ☐ 接受 ☐ 调整：____ |
| Q8 | 重试分类（仅工具未执行可重试/最多 3 次/结果待核实永不重试）是否符合业务？ | ☐ 接受 ☐ 调整：____ |
| Q9 | 调度器健康还需要哪些指标/告警（候选接口延迟、调度器排队等）？ | ____ |
| Q10 | 嵌入组件在 RUN-02/MKT-10 的位置与只读边界是否接受？ | ☐ 接受 ☐ 调整：____ |
| Q11 | 其他必须修改项 | ____ |

## 5. 评审结论

- [ ] **通过**：页面结构、高保真界面、交互流程三项确认，可进入联合校验与基线冻结。
- [ ] **有条件通过**：除下列修改项外确认；修改后更新原型/截图/状态矩阵/Handoff 再确认。
- [ ] **不通过**：需重新设计（请说明原因）。

修改项清单：

| # | 页面/流程 | 修改要求 | 优先级 |
|---|---|---|---|
| 1 | | | |
| 2 | | | |
| 3 | | | |

- Human 签字/日期：________________（由 Human 在评审记录中确认，Agent 不代签）
- Manager 记录：________________

## 6. 边界声明

- 本卡不代表 Human 已确认；Human 明确回复前，设计保持 `draft-for-human-review`。
- 原型数据为演示数据；截图不是后端联调/压测/验收证据。
- 技术契约仍为 Architect `proposed`；本设计只给建议映射，不替代 Architect/SEC 决策。
- 未执行项见 [07-screenshot-evidence.md](./07-screenshot-evidence.md) §6 `NOT RUN`。

## 7. 评审后的下一步

1. Manager 汇总结论，更新 Decision Log/设计文档状态。
2. 与 Architect、RUN、MKT、FLT PD 联合校验 H-25～H-37（[06-design-handoff.md](./06-design-handoff.md) §9）。
3. Human 签批后冻结设计基线；Manager 再拆解开发任务。


