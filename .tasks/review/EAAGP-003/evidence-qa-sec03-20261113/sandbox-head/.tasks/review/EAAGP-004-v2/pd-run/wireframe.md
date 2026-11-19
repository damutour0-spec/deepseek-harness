# RUN 模块 Wireframe（低保真）— 运行监控 / 复核 / 终止（T4-RUN，Lease 已 SUPERSEDED）

- 文档状态：`DRAFT`（PD 交付；待 Human 评审点一，未冻结）
- 上游：[Information Architecture](./information-architecture.md)、[immediate-termination.md](../architect/immediate-termination.md)
- 说明：线框只表达**结构与信息优先级**，视觉与交互以 [高保真 UI](./high-fidelity-ui.md)、[可交互原型](./prototype/index.html) 为准。
- 全局框架复用现有控制台三层结构；本模块所有页面共用，后文不再重复绘制。

## 0. 全局应用框架（所有页面共享）

```text
┌──────────────┬────────────────────────────────────────────────────────────────────────────┐
│ A/ 企业 Agent │ 运行中心 · 任务与运行证据            v3.2      [搜索 runId/traceId]  治理API ● │ 52px 顶栏
│ 租户 QMS      ├──────────────┬─────────────────────────────────────────────────────────────┤
│ ● tenant_qms │ 运行中心      │ 面包屑：运行中心 / 运行监控                                  │
│              │ RUNTIME OPS  │ RUN OBSERVABILITY                                           │
│ 总览          │              │ 运行监控                                    [刷新]           │
│ 资产中心      │ 运行监控  ⑶  │ 描述：运行中/待复核/失败与死信/终止/派发队列投影        │
│ 知识与上下文  │ 高风险复核 ⑶ │ ┌ 指标条（5）：运行中 | 待复核 | 失败与死信 | 终止中 | 派发队列(AUTO) ┐│
│ 任务、岗位与发布│ 终止与补偿  │ └ 页面级告警（无容量/TTL/UNCERTAIN）                 ┘   │
│ Agent 市场    │ 关联入口     │ [标签页]  [筛选器]  [搜索]                                  │
│ ▶ 运行中心    │              │ ┌ 列表 / 详情主体 ─────────────────────────────────────────┐ │
│ 评估与运营    │ 关联入口     │ │                                                          │ │
│ 治理中心      │ ↗ Node 与实例│ └──────────────────────────────────────────────────────────┘ │
│              │ ↗ Assignment │                                                              │
│ 使用帮助      │              │                                                              │
│ 王工 · 运行运维│              │                                                              │
└──────────────┴──────────────┴─────────────────────────────────────────────────────────────┘
   224px 全局侧栏   184px 工作区导航         主舞台（滚动，22px 内边距）
```

**全局状态约定**

| 区域 | 加载 | 空 | 读取失败 | 无权限 | 部分降级 |
|---|---|---|---|---|---|
| 指标条 | 骨架块 | 显示 `—` + 说明，不显示 0 | 该块显示 `!` + requestId | 不渲染 | 单块失败保留其余块 |
| 列表 | 5 行骨架 | 解释"无数据 / 筛选过窄" + 清除筛选 | 保留筛选器，主体错误面板 + 重试 | 统一 403 面板 | 分页失败保留已加载行 |
| 详情 | 分区骨架 | 对象不存在 → 统一 404 | 错误面板 + requestId | 统一 403 | 单区块失败不拖垮整页 |

## 1. RUN-01 运行监控（P18）

```text
运行中心 / 运行监控
RUN OBSERVABILITY · P18
运行监控                                        [刷新] [AUTO 调度队列 ↗]
运行中的 TaskRun、待复核、失败与死信（只读）、终止与派发队列投影。

┌ 运行中 6 ┐┌ 待复核 4 ┐┌ 失败与死信 5 ┐┌ 终止中 2 ┐┌ 派发队列(AUTO) 3 ┐
│ 含调度中  ││ 结果未投递││ 死信 3（AUTO）││ 等待安全点││ 未派发 4 · 只读   │
└───────────┘└───────────┘└───────────────┘└───────────┘└───────────────────┘
[!] Event 线无容量（来源 AUTO 派发投影）：pool.quality-desk 剩余槽位 0，排队 3 条，
    TTL 15 分钟到期将拒绝（不会静默丢弃）。            [打开 AUTO 调度队列 ↗]
[ 运行中 6 ][ 待复核 4 ][ 失败与死信 5 ][ 终止中 2 ][ 已终止 8 ][ 派发队列(AUTO) 3 ]
[模式▾] [来源▾] [池▾] [实例▾] [风险▾] [输出状态▾] [搜索 runId/traceId]
已选：状态=运行中 · 租户=tenant_qms
┌──────────────────────────────────────────────────────────────────────────────────┐
│ TaskRun / 标题          │ 模式·来源       │ 状态    │风险│ 池·实例     │关键信息  │
│ Lease                  │ 操作                                                      │
├──────────────────────────────────────────────────────────────────────────────────┤
│ run.evt.0092 质量异常分析│ EVENT 订阅.sub…│ ● 运行中│高  │ quality-desk│ 外部写执行中│
│ —（Event 无 SessionLease）           │ [查看] [终止]                                             │
│ run.evt.0096 设备点检…  │ SESSION grant… │ ● 运行中│中  │ quality-desk│ 2/4 · 4m51s│
│ lease.001 ● 即将到期    │ [查看] [终止]                                             │
│ run.evt.0091 质量异常分析│ EVENT 订阅.sub…│ ● 待复核│高  │ SLA 12m     │ 外部写已阻断│
│ —（复核期**释放槽位** H-1） │ [复核] [查看] [终止]                                      │
│ run.evt.0090 报文校验    │ EVENT 订阅.sub…│ ● 失败  │低  │ 重试 1/3    │ MES_API_TIMEOUT│
│ —                       │ [查看] [AUTO 重试/死信 ↗]                                 │
│ run.evt.0088 日报生成    │ EVENT 订阅.sub…│ ● 失败  │中  │ 重试 3/3    │ 死信 dl.out.0003│
│ —                       │ [查看] [AUTO 重试/死信 ↗]                                 │
│ run.evt.0095 客户投诉…   │ EVENT 订阅.sub…│ ● 终止中│中  │ SP1 · deadline│ 等待安全点│
│ —                       │ [查看] [终止证据]                                          │
└──────────────────────────────────────────────────────────────────────────────────┘
第 1–6 条 / 共 6 条 · 游标分页
```

**标签页内容差异（返工后）**

| 标签 | 行内必含 | 行内动作 | 空状态 |
|---|---|---|---|
| 运行中 | 当前步骤/进度、时长、Lease（仅 Session） | 查看 / 终止 | "当前没有运行中的 TaskRun" |
| 待复核 | 风险原因、SLA、"外部写已阻断（未发生）" | 复核 / 查看 / 终止 | "没有待复核任务" |
| 失败与死信 | 错误码、重试 n/3、死信来源（RUN/OUTPUT/COMPENSATION） | 查看 / AUTO 深链 | "没有失败/死信运行" |
| 终止中 | 实际安全点、deadline、在途调用 | 查看 / 终止证据 | "没有终止中的运行" |
| 已终止 | 状态（TERMINATED/UNCERTAIN）、isPartial 标记、REVIEW_REJECTED | 查看 / 终止证据 | "没有已终止运行" |
| 派发队列（AUTO） | dispatchKey、订阅、触发、优先级、派发状态、位次/TTL、attempts、lastError、taskId | 仅「在 AUTO 查看」 | "派发队列为空（AUTO）" |

**派发队列（AUTO 只读投影）**

```text
[!] 派发队列是 AUTO 权威对象（dispatchKey），不是 TaskRun。任务尚未创建（无 runId）；
    排队项的取消、重试、死信重放由 AUTO 处理，RUN 只读投影 + 深链，不提供终止/取消。
┌ 订阅 / dispatchKey          │ 触发        │优先级│ 派发状态    │ 位次/TTL    │ attempts│
│ 最后结果                   │ taskId（若已创建）│ 操作                              │
├──────────────────────────────────────────────────────────────────────────────────────┤
│ sub.workorder-digest       │ SCHEDULE·09:06│ P2  │ ● QUEUED    │ #2 · TTL12m │ 0       │
│ —                          │ —            │ [在 AUTO 查看 ↗]                          │
│ sub.inspection             │ API·09:15    │ P2  │ ● DISPATCHING│ —          │ 0       │
│ —                          │ run.evt.0099 │ [在 AUTO 查看 ↗]                          │
│ sub.old-daily              │ SCHEDULE·08:40│ P3  │ ● REJECTED  │ —          │ 0       │
│ EVT_QUEUE_TTL_EXCEEDED     │ —            │ [在 AUTO 查看 ↗]                          │
│ sub.input-missing          │ API·08:41    │ P2  │ ● SKIPPED   │ —          │ 0       │
│ EVT_INPUT_MISSING          │ —            │ [在 AUTO 查看 ↗]                          │
│ sub.quality-daily          │ SCHEDULE·09:00│ P1  │ ● DUPLICATE │ —          │ 0       │
│ 同 dispatchKey 已处理       │ run.evt.0092 │ [在 AUTO 查看 ↗]                          │
│ sub.complaint              │ API·09:18    │ P2  │ ⏹ CANCELLED │ —          │ 0       │
│ SUBSCRIPTION_STOPPED       │ —            │ [在 AUTO 查看 ↗]                          │
└──────────────────────────────────────────────────────────────────────────────────────┘
```

> 死信是独立对象（按 RUN/OUTPUT/COMPENSATION 分类）；RUN 只读，处置归 AUTO（运行/输出）或 SEC（补偿，OQ-SEC-07）。

## 2. RUN-02 TaskRun 详情

```text
运行中心 / 运行监控 / run.evt.0092
TASKRUN · EVENT
质量异常分析  run.evt.0092 ● 运行中               [刷新] [查看证据] [终止…]
来源 自动化订阅 · 质量日报 · 池 pool.quality-desk · 实例 dsh-east-01

┌ 状态横幅（随状态变化）────────────────────────────────────────────────────────┐
│ 运行中：Event 无 SessionLease（P4）；当前工具 tool.mes.write…                │
└───────────────────────────────────────────────────────────────────────────────┘

┌ 主列 ─────────────────────────────────────────┐┌ 右栏 318px ────────────────┐
│ 状态时间线                                    ││ 固定执行事实（不可变）      │
│ ✓调度 → ◉运行 → ○复核 → ○终止请求 → ○安全点  ││ Release rel_… / sha256:…   │
│                                               ││ Artifact art_… / sha256:…  │
│ [概览][调度决策][工具与副作用][输出与投递][证据]││ RolePackage rp_…           │
│ [终止][复核]                                  ││ ContextSnapshot cs_…       │
│ ┌ 概览 ──────────────────────────────────────┐ ││ Runtime dsh 0.2.1-rc.3     │
│ │ 当前执行 3/5 · tool.mes.write_workorder     │ ││ Assignment asg_…           │
│ │ 最近事件 / 工具与副作用摘要                │ ││ 来源版本 sub.quality-daily@r7│
│ │ 输出：执行中（外部写结果未返回）            │ │└────────────────────────────┘
│ └────────────────────────────────────────────┘ │┌ Lease ─────────────────────┐
│                                               ││ Event 无 SessionLease（P4）    │
│                                               ││ 本页不展示 Event 租约       │
│                                               │└────────────────────────────┘
│                                               │┌ 复核（有任务时）───────────┐
│                                               ││ review.004 · 待复核         │
│                                               ││ 结果投递前复核（ReviewHold） │
│                                               ││ 结果未投递 · SLA 12m        │
│                                               ││ [查看复核]                  │
│                                               │└────────────────────────────┘
│                                               │┌ 审计与关联 ─────────────────┐
│                                               ││ traceId / requestId         │
│                                               ││ AUTO 调度 ↗ · 来源 ↗        │
│                                               ││ 运行台账 ↗ · 审计串链 ↗     │
│                                               │└────────────────────────────┘
└───────────────────────────────────────────────┘└─────────────────────────────┘
```

**按状态变化的头部与横幅（返工后）**

| STATUS | 头部动作 | 横幅 |
|---|---|---|
| RUNNING | 刷新 / 证据 / 终止… | 运行中；Session 显示 Lease 只读摘要，Event 显示无 SessionLease |
| AWAITING_REVIEW | 刷新 / 证据 / **复核…** / 终止… | amber：**结果投递前闸门**；执行已完成、结果未投递；`ReviewHold`（槽位/Lease 已释放）+ SLA；不声称“无外部副作用” |
| TERMINATING | 刷新 / 证据（终止禁用） | 蓝：已请求终止 ≠ 已终止；实际安全点（人工不选）+ grace deadline |
| TERMINATED | 刷新 / 证据 / 终止证据 | 绿：安全点到达；若 isPartial 则 amber：已终止 + 部分完成 n/m（标记）；REVIEW_REJECTED 则红：复核驳回 |
| TERMINATED_UNCERTAIN | 刷新 / 证据 / 终止证据 / 发起补偿 | 红：grace 超时/证据截止/资源吊销，自动 SP3；未知副作用；不显示成功 |
| COMPLETED | 刷新 / 输出与投递 | 绿/amber：已完成；输出已投递 / 投递失败（AUTO） |
| FAILED | 刷新 / AUTO 重试/死信 ↗ | 红：失败原因 + 重试 n/3；死信来源；RUN 不提供重试 |

> **TaskRun 仅 P3 的 8 态**：RUNNING / AWAITING_REVIEW / TERMINATION_REQUESTED / TERMINATING / TERMINATED / TERMINATED_UNCERTAIN / COMPLETED / FAILED。`DISPATCHING` 是派发层投影、`ARCHIVED` 是归档投影，均不是 TaskRun 状态；`REJECTED` 不是 TaskRun 状态 → 复核驳回记 `TERMINATED(REVIEW_REJECTED)`；`TO_SESSION` 是 ReviewTask 决策结果，不是状态。

**标签页**

```text
概览        ：当前执行 / 最近事件 / 工具与副作用摘要 / 数据范围 / 输出状态
调度决策    ：dispatchDecision（candidates/过滤原因/score/utilization/queueDepth/
              容量快照/policy/decidedAt）— 只读自 AUTO
工具与副作用：toolId | 模式 | 风险 | 开始 | 耗时 | 结果 | 副作用(未发生/已发生/未知) |
              补偿模式/状态 | argsHash
输出与投递  ：outputState | target | receipt | at | retries | deadLetter |
              requireCompleted / requireReviewed
证据        ：DispatchDecision / ToolExecution / OutputDelivery / Termination /
              ReviewDecision / Lease；每行 = 类型 + 引用 + digest + keyId + 时间
终止        ：termination 字段 + isPartial 标记 + sideEffects + 补偿状态
复核        ：reviewTaskId / 风险原因 / 已完成的执行步骤与结果 / 待投递输出（未投递）/
              reviewer / SLA / escalation / decision
```

## 3. 终止确认弹窗（D2：人工不选安全点）

```text
[遮罩 + 页面暗化]
┌ 终止 TaskRun（不可撤销）────────────────────────────────────────── [×] ┐
│ run.evt.0092 · 质量异常分析 · 当前 RUNNING · 高风险 · EVENT 订阅.质量日报 │
│                                                                        │
│ [!] 先阻断后收尾：终止先让 Lease/ToolGrant 失效并推送 epoch，再按安全点  │
│     结束当前调用；已完成事实不改写；不可逆副作用不自动回滚 → 补偿队列。  │
│                                                                        │
│ 终止原因 *  [MANUAL（人工终止）                                  ▾]     │
│             （人工只允许 MANUAL / SAFETY_POLICY）                       │
│ 关联引用    [sub.quality-daily（可选）                              ]   │
│                                                                        │
│ 实际安全点（只读，人工不选）                                            │
│ · SP2_ABORT_TOOL = max(平台下限 SP1_AFTER_CURRENT_TOOL,                │
│   工具声明 SP2_ABORT_TOOL)                                             │
│ · 工具声明来自 ToolRegistry terminationPolicy；不得低于声明级别         │
│ · SP0/SP2/SP3 为 Architect proposed 分级，非人工选项                    │
│ · 超过 grace（默认 10s）未达安全点 → 系统自动升级 SP3，                │
│   结果标记 TERMINATED_UNCERTAIN                                         │
│ · 实测（2026-11-13）：SP2 shutdown 回执 15–194ms、进程 98–233ms 退出；   │
│   SP1 停止标志延迟 5.4–7.6s（含在途工具 + 下一轮模型决策）              │
│                                                                        │
│ 系统触发原因（只读，来源写入，人工不可选）                              │
│ · SUBSCRIPTION_STOPPED / RESOURCE_INVALID / TIMEOUT / QUOTA_EXCEEDED    │
│   （Event）；GRANT_REVOKED / RESOURCE_INVALID / LEASE_EXPIRED（Session）│
│ · 人工选系统原因会造成"Grant 仍 ACTIVE 但记录称已撤销"的假事实          │
│                                                                        │
│ 影响范围（服务端预检，只读）                                            │
│ · 在途工具：tool.mes.write_workorder（外部写，执行中）                  │
│ · 当前外部副作用：按实际结果记录（AWAITING_REVIEW 时执行已完成，      │
│   不声称“未发生”；结果投递另由复核闸门控制）                          │
│ · 下游输出契约 requireCompleted=true → 终止后不投递                     │
│ · partial：当前 3/5；终止后以 isPartial 标记记录，不伪造完整结果        │
│ · 审计：TERMINATION_REQUESTED / SAFE_POINT_REACHED / TERMINATED*        │
│                                                                        │
│ 幂等：同一 runId 只有一条活跃终止记录；重复提交返回既有 terminationId    │
│ （200），不因原因不同新建/判冲突；提交前校验 expectedStatus（CAS）。     │
│                                              [取消] [确认终止（红）]     │
└────────────────────────────────────────────────────────────────────────┘
```

> 与返工前的区别：删除 SP0～SP3 单选、删除 SP3 二次确认勾选、删除人工系统原因；安全点只读；原因仅 2 项。
> **不提供暂停**：任何入口的 `/pause` 返回 409；「稍后继续」= 停止后重新运行（H-12）。


## 4. RUN-03 高风险复核队列（P19，一期结果投递闸门）

```text
运行中心 / 高风险复核
REVIEW QUEUE · P19
高风险复核队列                                                   [刷新]
P18/P19 归 RUN（OQ-PDRUN-01 已决）；AUTO 只提供复核策略（reviewPolicy）。
一期只做「结果投递闸门」：执行已完成，结果在投递前待复核；不做工具调用前复核。

┌ 待复核 4 ┐┌ SLA 超时升级 1 ┐┌ 已通过 1 ┐┌ 已驳回 1 ┐┌ 已取消 1 ┐
│ 结果未投递││ ESCALATE·不自动 ││ 已投递/待投递││ 未投递·终止链││ 订阅停止 │
└──────────┘└─────────────────┘└──────────┘└──────────┘└──────────┘
[!] 复核期间已释放执行槽位/Lease（ReviewHold）；通过后按 payloadHash 投递。
    SLA 超时 REVIEW_SLA_EXCEEDED → ESCALATE → 过期不生效（不自动通过/驳回）。
筛选：[ 未复核(COMPLETED) ][ 已复核生效 ][ 投递成功 ][ 投递失败 ]（不设“成功”标签）
┌──────────────────────────────────────────────────────────────────────────────────┐
│ 复核任务 / 运行              │ 来源        │ 风险原因            │ 待投递输出 │ SLA │
│ 复核人 │ 操作                                                                    │
├──────────────────────────────────────────────────────────────────────────────────┤
│ review.005 / run.evt.0100   │ 订阅 sub.…  │ 发送企业微信消息    │ 1 条·未投递│3m │
│ 李工   │ [打开]                                                                   │
│ review.004 / run.evt.0091   │ 订阅 sub.…  │ 投递 MES 工单结果   │ 1 条·未投递│12m│
│ 待认领 │ [打开]                                                                   │
│ review.008 / run.evt.0111   │ 订阅 sub.…  │ 投递 MES 工单结果   │ 超时升级·不投递│超时12m│
│ 值班组长(已升级) │ [打开]                                                         │
│ review.009 / run.evt.0116   │ 订阅 sub.…  │ 订阅停止（D3）      │ 已取消·未投递│— │
│ —      │ [打开]（只读）                                                           │
└──────────────────────────────────────────────────────────────────────────────────┘
```

## 5. RUN-04 复核详情（一期结果投递闸门）

```text
运行中心 / 高风险复核 / review.004
REVIEW TASK
复核：投递 MES 工单结果（高风险）  review.004        [SLA 超时升级]（如适用）  [刷新]
● 待复核 · 运行 run.evt.0091 · 来源 sub.quality-daily · SLA 剩余 12m
● ReviewHold：执行槽位已释放 · Lease 已释放 · 结果未投递

┌ [!] 结果未投递：执行已完成，输出在投递前等待复核；复核只决定“是否投递” ┐
│     不代表工具未执行；通过 ≠ 业务成功。                                   │
└────────────────────────────────────────────────────────────────────────────┘
┌ 证据与风险（主列）────────────────────────────┐┌ 决策区 318px ──────────────┐
│ PDP 命中规则                                  ││ 待投递结果（未投递）        │
│ · policy.pol_20261101 / HIGH_RISK_DELIVERY    ││ 写入 MES 工单结果 1 条      │
│ · 数据范围 QMS-READ + MES-WRITE               ││ 目标：MES / 回执待生成      │
│ · 风险等级 HIGH → 结果投递前人工复核          ││                            │
│                                               ││ 决策 *                      │
│ 已完成的执行步骤与结果                        ││ (通过并投递)（主）          │
│ ✓ 读取工单 WO-20261111-0087                   ││ (驳回)  (转会话处理)        │
│ ✓ 检索 QMS 知识库 · 异常判定规则              ││                            │
│ ✓ 写入 MES 工单（已发生，按实际结果只读展示） ││ 驳回原因码 * [选择…   ▾]    │
│                                               ││ 复核备注 [____________]     │
│ 待投递输出                                    ││                            │
│ outputRef artifact.result.0091                ││ 职责分离：订阅负责人/申请人 │
│ outputHash sha256:… / 投递契约 requireReviewed││ /审批人 ≠ 当前复核人        │
│                                               ││ decisionNonce dn_…（只读）  │
│ ReviewHold                                    ││                            │
│ · 执行槽位：已释放（可重新调度）              ││ 通过 ≠ 业务成功             │
│ · Lease：已释放（不 bump epoch）              ││ 转会话：投递 DSH D05 待办   │
│ · 投递：未发生（payloadHash 绑定）            ││ [通过并投递]（主按钮）      │
│                                               ││                            │
│ 时间线                                        ││ 订阅停止：ReviewTask CANCELLED│
│ 执行完成 → 结果投递闸门 → 待复核              ││ 不记复核人驳回；显示终止·未生效│
└───────────────────────────────────────────────┘└────────────────────────────┘
```

**超时升级版**：顶部红色横幅「SLA 超时：REVIEW_SLA_EXCEEDED → ESCALATE → 升级至 值班组长；结果不投递；超时不自动通过/驳回」。
**冲突（409）版**：决策区整体禁用 + 红色横幅「已被 李工 于 09:18 处理（APPROVED）」+ requestId + 返回队列/刷新。
**订阅停止版**：ReviewTask `CANCELLED`（不记复核人驳回）；TaskRun `TERMINATED(SUBSCRIPTION_STOPPED)`；结果未投递；显示「终止·未生效」。

> 一期**不画**“拟执行（待批）”“副作用未发生”等工具调用前复核；该部分为二期独立立项。

## 6. RUN-05 终止与补偿列表

```text
运行中心 / 终止与补偿
TERMINATION & COMPENSATION · ADR-14 / P3
终止与补偿                                                       [刷新]
终止链：TERMINATION_REQUESTED → TERMINATING → TERMINATED /
TERMINATED_UNCERTAIN（grace 超时/证据截止自动 SP3）。"部分完成"是 isPartial 标记。

┌ 终止中 2 ┐┌ 已终止 6 ┐┌ 部分完成(标记) 1 ┐┌ UNCERTAIN 2 ┐┌ 补偿待处置 4 ┐
[ 全部 ][ 终止中 ][ 已终止 ][ 部分完成 ][ UNCERTAIN ][ 补偿待处置 ]
[!] 已完成事实不改写；partial 是标记不是状态；grace 超时不会产生 PARTIAL 终态。
┌──────────────────────────────────────────────────────────────────────────────────┐
│ 终止记录 / TaskRun     │ 触发源 / 原因        │ 安全点(实际) │ 发起→安全点→终止 │
│ 状态          │ isPartial │ 副作用补偿                                                │
├──────────────────────────────────────────────────────────────────────────────────┤
│ term.0007 run.evt.0095 │ system:subscription…│ SP1          │ 09:20→—→—        │
│ ● 终止中      │ —         │ —                                                         │
│ term.0006 run.evt.0089 │ system:subscription…│ SP2          │ 09:01→09:01:03→09:01:04│
│ ● 已终止      │ 部分完成3/5│ 2 待人工                                                  │
│ term.0008 run.evt.0108 │ system:timeout      │ SP3(自动)    │ 09:05→—→09:05:12  │
│ ● 终止结果不确定│ 部分完成3/5│ 1 待人工                                                │
│ term.0005 run.evt.0085 │ system:resource-revoked│ SP3(自动) │ 08:55→—→08:55:12  │
│ ● 终止结果不确定│ 部分完成1/4│ 1 待人工                                                │
│ term.0012 run.evt.0081 │ review:REJECTED     │ SP1          │ 08:52→08:52:32→08:52:32│
│ ● 已终止      │ 部分完成3/4│ —（REVIEW_REJECTED）                                      │
└──────────────────────────────────────────────────────────────────────────────────┘
```

**补偿待处置标签**：行显示 `toolId / 补偿模式 / 状态 / SLA`，动作 `[补偿处置]`（读 `run.compensation.read`；审批 `sec.compensation.approve`，P5 C-1）；不允许自动回滚业务写；补偿死信归属随 OQ-SEC-07。

## 7. RUN-06 终止证据详情

```text
运行中心 / 终止与补偿 / term.0006
TERMINATION EVIDENCE
终止证据：run.evt.0089  ● 已终止  部分完成 3/5            [刷新] [查看运行]
触发 system:subscription-stopped · 原因 SUBSCRIPTION_STOPPED ·
实际安全点 SP2_ABORT_TOOL（人工不选）· epoch 43

[✓] 已终止（安全点到达）：状态 TERMINATED + 标记 isPartial=true（3/5）；
    partial 是标记不是状态；已完成事实未改写。
┌ 完整终止链（主列）──────────────────────────────────────────────────────────────┐
│ ✓ TERMINATION_REQUESTED 09:01:00 system:subscription-stopped                    │
│ ✓ TERMINATING           09:01:00 epoch 43，本地 PEP 拒绝新调用                  │
│ ✓ SAFE_POINT_REACHED    09:01:03 SP2_ABORT_TOOL                                 │
│ ✓ TERMINATED            09:01:04 安全点结束                                     │
└──────────────────────────────────────────────────────────────────────────────────┘
┌ 终止字段 ────────────────────────────────┐┌ 证据与签名（318）─────────────────┐
│ requestedAt/By/reason/reasonRef           ││ terminationEvidence sha256:…        │
│ safePoint（实际）/ deadlineAt(grace)      ││ signature ed25519 · key.…           │
│ evidenceDeadline / safePointReachedAt     ││ purpose=termination-evidence        │
│ terminatedAt / status / revocationEpoch   ││ （待 OQ-42 扩展）                    │
│ autoEscalated（仅 UNCERTAIN）               ││ signedAt 09:01:04                    │
│                                           ││ 不可改写：已落库证据不随重试变化     │
│ partial 标记（isPartial）                 ││ [下载证据（需授权+审计）]           │
│ isPartial=true · completedSteps 3/5       ││                                     │
│ outputRef artifact.partial.0006           ││ 关联                                 │
│ outputHash sha256:…                        ││ run.evt.0089 / 来源订阅 ↗           │
│ 未完成步骤：4 工单写入、5 结果汇总         ││ 审计串链 ↗ · Lease —（Event 无 SessionLease）    │
└───────────────────────────────────────────┘└─────────────────────────────────────┘
┌ 副作用清单与补偿 ───────────────────────────────────────────────────────────────┐
│ toolId                       │ 模式     │ 发生/未知 │ 补偿模式           │ 状态    │
│ tool.mes.write_workorder     │ GATEWAY  │ 已发生    │ REQUIRES_MANUAL    │ PENDING │
│ tool.wecom.send_message      │ CONNECTOR│ 未知      │ REQUIRES_MANUAL    │ PENDING │
│ 补偿动作：[补偿决策]（需 run.compensation.read + sec.compensation.approve）· 禁止自动回滚业务写入         │
└──────────────────────────────────────────────────────────────────────────────────┘
```

**grace 超时版（term.0008）**：`autoEscalated=true`，SAFE_POINT_REACHED 标红"未达（grace 超时→SP3）"，终态 `TERMINATED_UNCERTAIN`；不显示"终止已生效/成功"。
**复核驳回版（term.0012）**：`reason=REVIEW_REJECTED`，`reviewDecision=REVIEW_REJECTED`；被阻断动作未执行、结果未投递。

## 8. RUN-07 Lease 状态（SUPERSEDED）

> **SUPERSEDED（P4/A5）**：SessionLease 数据/API/页面权威归 **DELIV DLV-C04**；RUN-07/08 不再是 RUN 页面。RUN 只在 **RUN-02** 右栏展示 Session Lease 只读摘要（leaseId/TTL/sequence/revocationEpoch）并在失效时进入终止链；Event TaskRun 无 SessionLease（P4），显示"—（Event 无 SessionLease）"。RUN 不签发/续租/吊销/判定有效性，不提供手动续租。

## 9. RUN-08 Lease 详情（SUPERSEDED）

> 同 §8：页面归 DELIV DLV-C04。RUN-02 的 Session Lease 摘要仅包含 `leaseId / expiresAt / sequence / revocationEpoch / status`，并提供"在 DELIV 查看 Lease ↗"深链；离线/到期事实由 DELIV 写入，RUN 消费后进入 `TERMINATION_REQUESTED` 终止链（`reason=LEASE_EXPIRED`/`OFFLINE_HALTED`）。

## 10. 页面状态线框（横向状态展示，供 UI State Matrix 对照）

| 状态 | 线框表现 |
|---|---|
| S-N 正常 | 列表/详情按上述结构完整渲染 |
| S-E 空数据 | "当前没有 X" + 解释（无数据 or 筛选过窄）+ [清除筛选]，**不显示 "0 条失败" 式误导**；派发队列空与 TaskRun 空分开说明 |
| S-L 加载 | 指标条与列表 5 行骨架；详情分区骨架；不展示空状态 |
| S-X 错误 | 保留标题/筛选；错误面板："读取失败 · RUN_API_UNAVAILABLE · requestId req_…" + [重试] + "不把失败显示为零" |
| S-D 无权限 | 403 面板，不泄露对象是否存在；不显示敏感 ID |
| S-C 冲突 | 终止：409 状态已变/幂等命中 → 刷新后按新状态；复核：已被他人决策 → 决策禁用 + 红线横幅；SLA 超时 → 升级横幅 |
| S-S stale | 待复核 SLA 超时/调度延迟：amber 标记 + "数据更新于 30s 前"；不把 stale 当正常 |
| S-U UNKNOWN | "最后已知 RUNNING，心跳中断 2m；不要当作成功或失败" + 只读对账；终止回执未知同理 |
| B-QUEUE | **派发队列**行显示 dispatchKey/位次/TTL，来源 AUTO；RUN 无终止/取消；不显示成功 |
| B-AWAIT | 详情黄色横幅 + “结果未投递”；执行已完成；`ReviewHold`/槽位已释放；复核入口仅复核人 |
| B-TERM | "已请求终止 ≠ 已终止"横幅；终止按钮禁用；显示实际安全点与 grace deadline |
| B-PARTIAL-MARK | `TERMINATED` + `isPartial=true`：amber 标记"部分完成 n/m"，与状态 pill 分开 |
| B-UNCERTAIN | `TERMINATED_UNCERTAIN`：红色横幅 + 自动 SP3（grace 超时/证据截止/资源吊销）+ 人工补证/补偿；不显示"终止成功" |
| B-OFFLINE | Session Lease 摘要显示离线/失效 → RUN 消费后进入终止链；Event 无 SessionLease |
| B-ESCALATE | 复核 SLA 超时：升级横幅 `ESCALATE → 过期不生效`；不自动通过/驳回 |
| B-CANCELLED | 订阅停用 → ReviewTask `CANCELLED`（不记复核人驳回）；TaskRun `TERMINATED`（SUBSCRIPTION_STOPPED） |

## 11. 线框评审要点（供 Human 评审点一，二轮返工后）

1. 运行监控的 6 个标签（运行中/待复核/失败与死信/终止中/已终止/派发队列）是否覆盖判断路径？"派发队列（AUTO）"只读投影是否清楚区分了它不是 TaskRun？
2. 终止确认删除安全点选择、只读显示 `max(SP1, 工具声明)`、原因仅 MANUAL/SAFETY_POLICY，是否可接受？超 grace 自动 SP3 的说明是否足够？
3. 复核详情把“已完成的执行结果”与“待投递输出（未投递）”分开是否清楚？ReviewHold/槽位释放是否可见？超时升级与取消视图是否合适？
4. 终止列表/证据把状态与 isPartial 标记分开是否清楚？grace 超时统一为 `TERMINATED_UNCERTAIN` 是否比原 PARTIAL 终态更易理解？
5. Lease 页面按 P4/A5 归 DELIV 后，RUN 仅保留 RUN-02 只读摘要是否满足运维判断？Event 无 SessionLease 是否清楚？
6. 「终止与补偿」是否仍保留独立入口（补偿有独立 SLA/责任人）？
