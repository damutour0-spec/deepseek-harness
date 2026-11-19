# RUN 模块 UI State Matrix — 页面 × 状态（T4-RUN，2026-11-12 返工版）

- 文档状态：`DRAFT`（PD 交付；未冻结）
- 上游：[IA](./information-architecture.md)、[Wireframe](./wireframe.md)、[Interaction Spec](./interaction-spec.md)、[architect 契约](../architect/immediate-termination.md)、`decisions/adopted-decisions.md`
- 返工要点：A6（P18/P19 归属 + AUTO 内容）、C3（完整终止链 / partial 标记 / UNCERTAIN / 派发层 CANCELLED）、D2（人工不选安全点、原因限定、超 grace 自动 SP3）；F-B1～F-B6、F-I2。

## 1. 状态统一表达规则

| 规则 | 说明 |
|---|---|
| 三重编码 | 状态 = 颜色 + 文本 + 符号；去掉颜色仍可读 |
| 状态是事实 | 不用"空/错误/未知"掩盖业务状态；AWAITING_REVIEW、TERMINATED_UNCERTAIN、UNCERTAIN 不得显示为成功 |
| 请求/生效分离 | "已请求终止 ≠ 已终止"；"结果未投递"与"已投递"不同；通过复核 = 允许投递，不等于业务成功 |
| 标记 ≠ 状态 | `isPartial` 是标记，与状态 pill 分开展示；**grace/证据截止/资源吊销 → TERMINATED_UNCERTAIN**（无 PARTIAL 终态） |
| 对象不混淆 | 派发队列（dispatchKey）≠ TaskRun（runId）；Event↔Subscription、Session↔Grant |
| 不伪造 | 原型演示按钮必须标注；生产不得模拟心跳/Ready/终止回执 |
| 失败可解释 | 每个失败给业务原因、错误码、requestId、下一步 |

**状态码**：通用 `N/E/L/X/D/C/S/U`；业务状态 `B-Q`（派发队列）、`B-RT`（失败）、`B-R`（待复核）、`B-T`（终止中）、`B-PM`（部分完成标记）、`B-UNC`（UNCERTAIN）、`B-OFF`（离线/Lease 失效消费）、`B-DL`（死信只读）、`B-ESC`（复核超时升级）、`B-CANCEL`（复核取消）。**TaskRun 仅 P3 8 态**；`DISPATCHING`/`ARCHIVED` 是投影不是状态。

## 2. 总矩阵（页面 × 状态）

| 页面 | N | E | L | X | D | C | S | U | 业务状态 |
|---|---|---|---|---|---|---|---|---|---|
| RUN-01 运行监控 | 6 标签页 | 当前标签无记录 | 骨架 | 读取失败 | 403 | 终止/复核 409 | 调度延迟、数据 30s 未更新 | 执行状态未知 | B-Q/B-RT/B-R/B-T/B-DL/B-ESC |
| RUN-02 TaskRun 详情 | 完整渲染 | 对象不存在→404 | 分区骨架 | 分区失败 | 403 | 状态已变化/非法流转 | 证据 stale、Lease 即将到期 | 执行/终止回执未知 | B-R/B-T/B-PM/B-UNC/B-OFF |
| 终止确认弹窗 | 预填完成 | — | 预检加载 | 预检失败（保留输入） | 403 | 409 状态已变/幂等命中 | — | 预检结果未知 | D2 只读安全点/原因限定 |
| RUN-03 复核队列 | 待复核列表 | 无待复核 | 骨架 | 读取失败 | 403 | 已被他人复核 | SLA 超时/升级 | 复核回执未知 | B-R/B-ESC/B-CANCEL |
| RUN-04 复核详情 | 证据完整 | 任务不存在→404 | 骨架 | 分区失败 | 403（非复核人） | 409 已被决策 | 证据 stale、SLA 超时 | 决策回执未知 | B-R/B-ESC/B-CANCEL |
| RUN-05 终止与补偿 | 记录列表 | 无终止记录 | 骨架 | 读取失败 | 403 | 重复终止/已终态 | 安全点超期、证据未回传 | 补偿状态未知 | B-T/B-PM/B-UNC |
| RUN-06 终止证据 | 证据完整 | 证据未产生 | 骨架 | 证据读取失败 | 403（证据权限） | 证据失效/被替代 | 证据与状态不一致 | 终止结果未知 | B-PM/B-UNC |
| RUN-07/08 Lease | — | — | — | — | — | — | — | — | **SUPERSEDED（P4/A5）：归 DELIV DLV-C04；RUN 只在 RUN-02 只读摘要** |
| 统一 404/403 | — | — | — | — | 403/404 | — | — | — | — |

## 3. 逐状态详细表现

### 3.1 N 正常
- 列表：指标条 + 无容量告警（有则显示）+ 标签页 + 筛选 + 表格；派发队列标签为 AUTO 只读投影。
- 详情：状态横幅 + 时间线 + 主列标签页（概览/调度决策/工具与副作用/输出与投递/证据/终止/复核）+ 右栏。
- 状态 pill 与 `isPartial` 标签分开；ID/digest 可复制。

### 3.2 E 空数据
- 说明"确实没有 / 筛选过窄"，提供[清除筛选]；指标 `—` 不显示 0。
- 派发队列空 ≠ TaskRun 空；分别说明来源。
- 死信/终止/复核空状态不掩盖 SLA/告警。

### 3.3 L 加载
- 指标与列表骨架；详情分区骨架；不显示空状态；保留标题与返回。
- 刷新中不清空已有数据。

### 3.4 X 读取失败
- 保留标题/标签/筛选；错误面板含错误码 + requestId + 重试 + "请勿据此判断运行状态"。
- 不得渲染成 0 或空；自动重试有限次后转手动。

### 3.5 D 无权限
- 统一 403，不泄露对象是否存在、不显示敏感 ID/digest。
- 区分 `run.run.read` / `mkt.automation.review` / `run.evidence.read` / `run.compensation.read + sec.compensation.approve`；附 requestId。

### 3.6 C 冲突
| 场景 | 表现 | 动作 |
|---|---|---|
| 终止时状态已变化 | 横幅 + 新状态；需重新确认 | 重新提交/取消 |
| 409 `TERMINATION_ALREADY_REQUESTED` | 幂等成功，展示既有终止记录 | 查看证据 |
| 409 `TERMINATION_CONFLICT` | "该状态不允许终止" | 查看运行/台账 |
| 复核已被他人决策 | 红线横幅 + 决策区禁用 | 刷新/返回 |
| 复核超时升级 | 升级横幅；结果不生效；不自动通过/驳回 | 人工决策/按策略 |
| 补偿重复决策 | 展示决策人/时间 | 查看 |

### 3.7 S stale
| 场景 | 表现 |
|---|---|
| 调度延迟 | 队列/派发投影标注延迟；不重复触发 |
| 复核 SLA 超时 | 行级/页面级升级标记；超时 ≠ 自动通过 |
| 证据 stale | "STALE 待对账"；不显示绿色通过 |
| 数据更新延迟 | 顶栏"数据更新于 32s 前" |

### 3.8 U UNKNOWN
| 场景 | 表现 | 禁止 |
|---|---|---|
| 执行状态未知（心跳中断） | "最后已知 RUNNING，不要当作成功或失败" + 只读对账 | 显示成功/失败结论 |
| 终止回执未知 | "终止请求已发出，未收到安全点证据"；状态仍 TERMINATING/UNCERTAIN | 显示"已终止" |
| 复核回执未知 | "决策已提交，回执未确认" + 刷新 | 重复提交 |
| Lease 状态未知 | 按离线 fail-closed 处理 | 宣称 Lease 有效 |
| 补偿状态未知 | UNKNOWN + 人工确认 | 显示 DONE |

### 3.9 RUN 业务状态矩阵（返工后）

| 业务状态 | 对象 | 页面横幅 | 主操作 | 结果区 | 禁止表现 |
|---|---|---|---|---|---|
| B-Q 派发队列 | dispatchKey（AUTO） | "来源 AUTO；RUN 只读投影" | 在 AUTO 查看 | 无 | 当 TaskRun 展示；提供终止/取消 |
| B-RT 失败 / 死信 | TaskRun | "失败 · 错误码 · 重试 n/3（AUTO）" | AUTO 重试/死信 ↗ | 失败摘要 | RUN 内重试；丢失死信来源 |
| B-R 待复核（一期结果投递闸门） | TaskRun | "结果投递前闸门 · 执行已完成 · 结果未投递 · ReviewHold · SLA" | 复核（有权限） | 已完成的执行结果 + 待投递输出 | 写成“工具未执行/无外部副作用”；显示“已成功” |
| B-T 终止中 | TaskRun + Termination | "已请求终止 ≠ 已终止 · 实际安全点（人工不选）· deadline · SP2 shutdown 回执/退出实测 15–194ms / 98–233ms" | 查看证据 | 已执行事实保留 | "已终止"；继续新工具调用；提供暂停 |
| B-PM 部分完成（标记） | Termination | "TERMINATED + isPartial=true · 部分完成 n/m" | 查看终止证据/补偿 | partial 产物单独标注 | 把 isPartial 当状态；当作完整结果 |
| B-UNC UNCERTAIN | Termination | "grace 超时/证据截止/资源吊销 → 自动 SP3 · 终止结果不确定" | 人工补证/补偿 | 未知副作用高亮 | 显示"终止成功/已生效"；再引入 PARTIAL 终态 |
| B-OFF 离线 | Session Lease（DELIV 事实） | "OFFLINE_HALTED · 高风险工具禁止 · RUN 消费后进入终止链" | 查看终止证据 | 已停止新调用 | 显示 Lease 有效；RUN 手动续租/判定 |
| B-DL 死信（只读） | 独立对象 | "死信来源 RUN/OUTPUT/COMPENSATION（AUTO/SEC）" | AUTO/SEC 深链 | 死信原因 | RUN 处置/自动无限重试 |
| B-ESC 复核超时升级 | ReviewTask | "SLA 超时 → ESCALATE → 过期不投递" | 人工决策 | 结果不投递 | 自动通过/驳回 |
| B-CANCEL 复核取消 | ReviewTask（CANCELLED） | "来源停用 → 复核取消（不记复核人驳回）· 终止·未生效" | 查看只读结果 | 结果未投递 | 记为驳回；继续投递 |

## 4. 状态与业务规则映射（返工后）

| 规则 | UI 约束 | 页面 |
|---|---|---|
| M-07 立即终止、安全点、partial、已完成事实不改写 | 终止弹窗、终止中/partial/uncertain 横幅、REVOKED 后证据 | RUN-02/05/06 |
| OQ-30 = A（SP1）；D1 SP1 为平台下限 | 实际安全点只读 = max(SP1, 工具声明)；SP0/SP2/SP3 不是人工选项 | 终止弹窗 |
| D2 人工不选安全点、原因限定、超 grace 自动 SP3 | 无 radio/无勾选；原因仅 MANUAL/SAFETY_POLICY；超 grace 提示 | 终止弹窗、RUN-06 |
| C3 + P3 完整终止链 / partial 标记 / UNCERTAIN / 派发层 CANCELLED | 终止链 4 段；状态与 isPartial 分开；grace/证据截止/资源吊销 → TERMINATED_UNCERTAIN；派发队列 CANCELLED 不进终止链 | RUN-05/06、RUN-01 |
| C2/F-B2/H-13 一期结果投递闸门 | 执行已完成、结果未投递；ReviewHold/释放槽位；通过后投递；一期不做工具调用前复核 | RUN-02/03/04 |
| H-1 复核期间释放槽位/Lease | 显示“已释放执行槽位 · ReviewHold”；释放后可重新调度 | RUN-03/04 |
| H-12 不暂停 / 停止文案实测 | 无暂停；`/pause` 409；SP2 shutdown 15–194ms 回执、98–233ms 退出；SP1 5.4–7.6s；grace 10s | RUN-02/03/04 |
| H-13 一期范围 | 复核页不出现“拟执行（待批）/副作用未发生”；工具调用闸门=二期 | RUN-04 |
| A6/F-I2 P18/P19 归 RUN；AUTO 深链 | RUN 唯一页面；AUTO 只深链 | RUN-01/03、IA §1 |
| A4/G3 派发队列/重试/死信重放归 AUTO | RUN-01 只读投影；失败行深链 AUTO | RUN-01 |
| A5/P4 Lease 页面归 DELIV、Event 无 SessionLease | RUN-07/08 SUPERSEDED；RUN-02 只读 Session 摘要；Event 显示无 SessionLease | RUN-02、IA §5 |
| **RUN-R1** 删除 PARTIAL 状态；grace → SP3 → UNCERTAIN | 状态矩阵无 PARTIAL 终态；TERMINATED 可带 isPartial | RUN-02/05/06 |
| **RUN-R2** TaskRun 8 态；REJECTED → TERMINATED(REVIEW_REJECTED) | 状态 pill 仅 8 态；DISPATCHING/ARCHIVED 标投影 | RUN-01/02、状态矩阵 §2 |
| **RUN-R3** Event 无 SessionLease；Lease 页面 SUPERSEDED | 仅 RUN-02 摘要 | RUN-02 |
| **RUN-R4** ReviewTask CANCELLED；TO_SESSION 非状态 | 复核队列"已取消"；TO_SESSION 为 decision | RUN-03/04 |
| **RUN-R5** Action P5 收敛 + bind | 按钮权限/深链按 P5 | 全模块 |
| F-B4 重试不换版本 | 固定事实显示来源版本；重试由 AUTO 且无 PIN | RUN-02 |
| F-B6 Event↔Subscription / Session↔Grant | 来源列/弹窗按 mode 显示；人工原因限定 | 全部 |
| PR-29 无容量不静默丢弃 | 队列/TTL/告警 | RUN-01 |
| AC-1/2/3 | 复核进出、安全点/partial、Lease fail-closed 可走查 | 全模块 |

## 5. 原型状态复现清单

原型 `prototype/index.html` 支持 `?shot=`、`?tab=`、`?scenario=`、`?role=`：

| 状态/页面 | 原型入口 |
|---|---|
| RUN-01 运行中/待复核/失败与死信/终止中/已终止/派发队列 | `?shot=run-monitor`、`run-monitor-review`、`run-monitor-failed`、`run-monitor-terminating`、`run-monitor-terminated`、`run-monitor-dispatch` |
| RUN-02 运行中/调度决策/输出投递/待复核/终止中/部分完成/grace→UNCERTAIN/资源吊销 UNCERTAIN/REVIEW_REJECTED/已完成 | `run-detail`、`run-detail-session-lease`、`run-detail-dispatch`、`run-detail-output`、`run-detail-review`、`run-detail-terminating`、`run-detail-partial`、`run-detail-grace-uncertain`、`run-detail-uncertain`、`run-detail-rejected`、`run-detail-completed` |
| 终止确认（无安全点选择） | `?shot=terminate-confirm` |
| RUN-03 / RUN-04（含超时升级、取消、冲突） | `review-queue`、`review-queue-escalated`、`review-queue-cancelled`、`review-detail`、`review-detail-escalated`、`review-detail-cancelled`、`state-conflict` |
| RUN-05 / RUN-06（TERMINATED+isPartial / grace UNCERTAIN / 资源吊销 UNCERTAIN / REVIEW_REJECTED） | `terminations`、`termination-detail`、`termination-grace-uncertain`、`termination-uncertain` |
| Lease（SUPERSEDED） | 仅 `run-detail-session-lease`（RUN-02 摘要）；旧 `leases`/`lease-detail` 视图标 SUPERSEDED，不作为交付页面 |
| 空/加载/错误/无权限/UNKNOWN | 场景面板，或 `?scenario=empty\|loading\|error\|denied\|unknown` |
| 原型自检 | `?selftest=1`（24 项） |

> 原型自检只验证原型内状态逻辑，不是后端/验收证据。

## 6. 走查判定标准（返工后）

1. 派发队列项主键为 dispatchKey，无 runId；排队项无终止/取消；未派发结果可见。
2. 终止弹窗无安全点单选/无 SP3 勾选；原因仅 MANUAL/SAFETY_POLICY；实际安全点只读 = max(SP1, 工具声明)。
3. 超 grace 自动 SP3 + TERMINATED_UNCERTAIN 文案可见；人工不能选 SP3。
4. 待复核：执行已完成、结果未投递；ReviewHold/槽位已释放；通过后投递，驳回/停止不投递。
5. `TERMINATED` 可带 isPartial 标记；grace/证据截止/资源吊销 → `TERMINATED_UNCERTAIN`；不显示成功。
6. Event 运行来源为 Subscription；Session 来源为 Grant；人工终止不出现系统原因。
7. RUN 不提供重试/死信处置；失败行有 AUTO 深链。
8. Lease 只在 RUN-02 显示 Session 只读摘要；Event 无 SessionLease（P4）；页面 SUPERSEDED；无手动续租。
9. 复核超时显示 ESCALATE 且不自动通过/驳回；订阅停用 → ReviewTask CANCELLED、TaskRun TERMINATED。
10. TaskRun 仅 8 态；REJECTED/DISPATCHING/ARCHIVED 不作为 TaskRun 状态。
11. 8 类通用状态可切换；空与错误不混淆；状态 pill 去掉颜色仍可读。
