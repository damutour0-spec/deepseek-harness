# RUN 模块 High-fidelity UI — 运行监控 / 高风险复核 / 终止 / Lease（T4-RUN）

- 文档状态：`DRAFT`（PD 交付；**设计基线未经 Human 冻结，不构成实施授权**）
- 上游：[Information Architecture](./information-architecture.md)、[Wireframe](./wireframe.md)、[Interaction Spec](./interaction-spec.md)
- 高保真来源：可交互原型 [prototype/index.html](./prototype/index.html) 的实机截图（Edge Headless，1440×960，DevTools 关闭、无页面缩放）
- 截图目录：[assets/](./assets)（35 张，全部为原型实际渲染，不是手绘概念图）
- 数据性质：**PROTOTYPE DATA**。截图中的运行、复核、终止、Lease、证据均为浏览器内演示数据，不代表后端事实，也不构成 E1～E3 环境证据或验收结论。

## 1. 设计语言与视觉规范

复用 EAAGP 控制台既有视觉体系（[console/src/App.css](../../../../console/src/App.css) 的 CSS 变量与信息密度），RUN 页面是控制台的一部分，不引入新的视觉品牌。

| Token | 值 | 用途 |
|---|---|---|
| `--navy` | `#12141f` | 全局侧栏、主按钮、标题强调 |
| `--canvas` | `#f7f8f7` | 页面底色 |
| `--paper` | `#ffffff` | 卡片、表格、表单容器 |
| `--line` / `--line2` | `#dfe2e5` / `#c9cdd2` | 1px 分隔线 / 输入框边框 |
| `--ink` / `--muted` / `--subtle` | `#181818` / `#68707c` / `#8a919b` | 主文本 / 次要文本 / 辅助信息 |
| `--accent` | `#0f766e` | 链接、选中态、进行中强调、主按钮外的交互强调 |
| 语义色 | 蓝 `#1d4ed8` / 绿 `#047857` / 琥珀 `#b45309` / 红 `#b91c1c` | 运行中 / 成功安全点 / 待处理与 partial / 失败与 uncertain |
| 字体 | Inter / PingFang SC / Microsoft YaHei，13px 基准 | 控制台一致 |
| 等宽 | JetBrains Mono / Consolas | ID、digest、argsHash、时间、错误码 |
| 圆角/阴影 | 3px / 仅悬浮卡与弹窗使用轻阴影 | 信息密度优先，不用大圆角卡片流 |

**视觉层次原则**

1. **状态先于装饰**：状态 = 颜色 + 文字 + 符号（● ▲ ✕ ✓），去掉颜色仍可读（REQ-UI-006 类推）。
2. **执行事实只读但显眼**：Release/Artifact/digest/Lease 永远与对象 ID 成对出现，等宽小字 + 浅底。
3. **请求 ≠ 生效**：`终止已请求` 用琥珀、`已终止` 用中性灰、`PARTIAL` 用琥珀、`UNCERTAIN` 用红；成功安全点才用绿。
4. **危险操作弱化但明确**：终止为描边红按钮，确认弹窗才是实心红；列表不提供"一键 kill"。
5. **UNKNOWN 不用绿色**：执行状态未知用红/琥珀横幅 + "不要当作成功或失败"，与运行中的蓝明确区分。

## 2. 截图清单（35 张，二轮返工后）

> **H-13 一期范围（2026-11-13 已重拍）**：复核截图（11、19、20、22、23、24、25）已按「结果投递闸门」重拍：`AWAITING_REVIEW` 为**结果投递前**（执行已完成、结果未投递、ReviewHold 已释放槽位），不再表示“副作用前”。截图 SHA-256 见 [assets/SHA256SUMS.txt](./assets/SHA256SUMS.txt)。

| # | 截图 | 页面/状态 | 说明 |
|---|---|---|---|
| 01 | ![运行监控·运行中](assets/01-run-monitor-running.png) | RUN-01 运行中 | 5 指标 + 无容量告警 + 运行行；Event Lease 显示"—（Event 无 SessionLease）" |
| 02 | ![运行监控·待复核](assets/02-run-monitor-review.png) | RUN-01 待复核 | 风险/SLA + "执行已完成 · 结果未投递" |
| 03 | ![运行监控·失败](assets/03-run-monitor-failed.png) | RUN-01 失败与死信 | 错误码 + 重试 n/3 + 死信来源 + AUTO 深链 |
| 04 | ![运行监控·终止中](assets/04-run-monitor-terminating.png) | RUN-01 终止中 | 实际安全点 + grace deadline |
| 05 | ![运行监控·已终止](assets/05-run-monitor-terminated.png) | RUN-01 已终止 | 状态与 isPartial 标记分开；含 REVIEW_REJECTED |
| 06 | ![派发队列（AUTO）](assets/06-run-monitor-dispatch.png) | RUN-01 派发队列 | dispatchKey/位次/TTL/REJECTED/SKIPPED/DUPLICATE/CANCELLED；无终止动作 |
| 07 | ![详情·运行中（Event）](assets/07-run-detail-running.png) | RUN-02 Event 运行中 | 时间线 + 固定事实 + "Event 无 SessionLease（P4）"；SHA-256 已更新 |
| 08 | ![详情·Session Lease 摘要](assets/08-run-detail-session-lease.png) | RUN-02 Session 运行中 | Lease 只读摘要（TTL/sequence/epoch）+ "在 DELIV 查看" 深链 |
| 09 | ![详情·调度决策](assets/09-run-detail-dispatch.png) | RUN-02 调度决策 | 候选/过滤原因/评分/容量快照（AUTO 只读） |
| 10 | ![详情·输出投递](assets/10-run-detail-output.png) | RUN-02 输出与投递 | outputState/回执/失败/死信（AUTO） |
| 11 | ![详情·待复核](assets/11-run-detail-review.png) | RUN-02 待复核（结果投递前） | 执行已完成、结果未投递；ReviewHold；通过后投递 |
| 12 | ![详情·终止中](assets/12-run-detail-terminating.png) | RUN-02 终止中 | 已请求终止 ≠ 已终止 + 实际安全点 |
| 13 | ![详情·部分完成标记](assets/13-run-detail-partial.png) | RUN-02 TERMINATED+isPartial | 状态与标记分开 |
| 14 | ![详情·grace→UNCERTAIN](assets/14-run-detail-grace-uncertain.png) | RUN-02 TERMINATED_UNCERTAIN | grace 超时 → 自动 SP3；无 PARTIAL 终态 |
| 15 | ![详情·UNCERTAIN](assets/15-run-detail-uncertain.png) | RUN-02 TERMINATED_UNCERTAIN | 资源吊销 + 自动 SP3 + 未知副作用 |
| 16 | ![详情·REVIEW_REJECTED](assets/16-run-detail-rejected.png) | RUN-02 TERMINATED(REVIEW_REJECTED) | 复核驳回不是 REJECTED 状态；结果未投递 |
| 17 | ![详情·已完成](assets/17-run-detail-completed.png) | RUN-02 COMPLETED | 输出投递状态 |
| 18 | ![终止确认](assets/18-terminate-confirm.png) | 终止确认弹窗 | 原因仅 MANUAL/SAFETY_POLICY；实际安全点只读；无 SP 选择 |
| 19 | ![复核队列](assets/19-review-queue.png) | RUN-03 结果投递闸门 | 待复核/未复核(COMPLETED)筛选/ReviewHold；按 SLA 升序 |
| 20 | ![复核队列·超时升级](assets/20-review-queue-escalated.png) | RUN-03 | ESCALATE，结果不投递，不自动通过/驳回 |
| 21 | ![复核队列·已取消](assets/21-review-queue-cancelled.png) | RUN-03 | ReviewTask CANCELLED（订阅停用 D3） |
| 22 | ![复核详情](assets/22-review-detail.png) | RUN-04 结果投递闸门 | 已完成执行结果 + 待投递输出（未投递）+ ReviewHold |
| 23 | ![复核详情·超时升级](assets/23-review-detail-escalated.png) | RUN-04 | 升级横幅，结果不投递 |
| 24 | ![复核详情·已取消](assets/24-review-detail-cancelled.png) | RUN-04 CANCELLED | 终止·未生效；不记复核人驳回；TO_SESSION 是决策结果 |
| 25 | ![复核冲突](assets/25-review-detail-conflict.png) | RUN-04 409 | 已被他人决策，决策禁用；结果已投递 |
| 26 | ![终止与补偿](assets/26-terminations.png) | RUN-05 | 状态与 isPartial 分开；6 标签（无 PARTIAL 标签） |
| 27 | ![终止证据](assets/27-termination-detail.png) | RUN-06 TERMINATED+isPartial | 安全点到达 + 标记 + 副作用 + 签名 |
| 28 | ![终止证据·grace→UNCERTAIN](assets/28-termination-grace-uncertain.png) | RUN-06 TERMINATED_UNCERTAIN | grace 超时自动 SP3，不显示成功 |
| 29 | ![终止证据·UNCERTAIN](assets/29-termination-uncertain.png) | RUN-06 UNCERTAIN | 资源吊销自动 SP3，未知副作用 |
| 30 | ![空状态](assets/30-state-empty.png) | S-E | 指标 `—`，不显示误导性 0 |
| 31 | ![加载](assets/31-state-loading.png) | S-L | 骨架，不显示空状态 |
| 32 | ![读取失败](assets/32-state-error.png) | S-X | 错误码 + requestId + 重试 |
| 33 | ![无权限](assets/33-state-denied.png) | S-D | 403，不泄露存在性 |
| 34 | ![UNKNOWN](assets/34-state-unknown.png) | S-U | 心跳中断，不当作成功/失败 |
| 35 | ![原型自检](assets/35-selftest.png) | 原型自检 | 24/24 PASS（仅原型逻辑） |

## 3. 关键界面说明（二轮返工后）

### 3.1 运行监控（01～06）

- 指标条 5 块：运行中、待复核、失败与死信、终止中、派发队列（AUTO）；`失败与死信`/`待复核` 使用红/琥珀数值。
- 无容量时页面级琥珀告警注明**来源 AUTO 派发投影**，并提供"AUTO 调度队列"深链；**不静默丢弃**（PR-29）。
- 标签页：运行中 / 待复核 / 失败与死信 / 终止中 / 已终止 / **派发队列（AUTO）**；不设"成功"主标签（G6），状态筛选可检索 `COMPLETED` 与输出投递状态。
- 表格列"对象 → 来源 → 状态 → 风险 → 池/实例 → 关键信息 → Lease → 操作"；Lease 列对 Event 显示"—（Event 无 SessionLease）"。
- 派发队列标签：主键 `dispatchKey`（非 runId），只读展示 QUEUED/DISPATCHING/DISPATCHED/REJECTED/SKIPPED/DUPLICATE/CANCELLED、位次/TTL、attempts、lastError、taskId；动作仅「在 AUTO 查看」，**没有终止/取消/重试**。
- 失败与死信：只读错误码、重试 n/3、死信来源（RUN/OUTPUT/COMPENSATION），动作是「AUTO 重试/死信 ↗」。
- 行内"终止"只对 `RUNNING`/`AWAITING_REVIEW` 的 TaskRun 出现；`DISPATCHING` 是派发层投影，不是 TaskRun 状态。

### 3.2 TaskRun 详情（07～17）

- 标题行带状态 pill；若有 `isPartial` 标记，再并排显示"部分完成 n/m"标签；被驳回时 pill 为 `TERMINATED`，复选区显示 `REVIEW_REJECTED`。
- 横幅按 P3/C3/D2/C2 语义：
  - 待复核：**结果投递前闸门**；执行已完成、结果未投递；ReviewHold 释放槽位/Lease；通过后按 payloadHash 投递；
  - 终止中：已请求终止 ≠ 已终止；**实际安全点（人工不选）** + grace deadline；
  - TERMINATED：安全点到达；若 isPartial 则同时显示部分完成标记；若 REVIEW_REJECTED 则红横幅"复核驳回，结果未投递"；
  - TERMINATED_UNCERTAIN：grace 超时/证据截止/资源吊销，系统自动 SP3、未知副作用、不显示成功；
  - COMPLETED：输出已投递/投递失败（AUTO）。
- 时间线从「调度」开始（TaskRun 无排队状态），到 运行 →（复核）→ 终止请求 → 安全点/宽限 → 终态；UNCERTAIN 的安全点/终态为红色。
- 标签页：概览 / **调度决策** / 工具与副作用 / **输出与投递** / 证据 / 终止 / 复核。
  - 调度决策：候选、过滤原因（CAPACITY_FULL/TENANT_MISMATCH）、score/utilization/queueDepth、容量快照、policy、decidedAt（只读自 AUTO）。
  - 输出与投递：outputState、target、receipt、at、retries、deadLetter、requireCompleted/requireReviewed。
- 右栏：固定执行事实（含来源版本 subscriptionRevision/Grant+岗位）、Lease（Session 只读摘要 + DELIV 深链；Event 显示无 SessionLease；待复核标注 H-1）、复核、审计与关联（AUTO 调度 ↗）。

### 3.3 终止确认弹窗（18）

- 结构：风险提示 → 原因（**仅 MANUAL / SAFETY_POLICY**）→ reasonRef → **只读实际安全点**（= max(SP1, 工具声明)；公式/来源）→ 系统触发原因只读 → 影响范围 → 幂等/CAS。
- **没有 SP0～SP3 单选、没有 SP3 勾选**；SP3 只在 grace 超时后由系统自动升级并标记 `TERMINATED_UNCERTAIN`。
- 原因未选时「确认终止」禁用；系统原因（GRANT_REVOKED/SUBSCRIPTION_STOPPED/RESOURCE_INVALID/LEASE_EXPIRED/TIMEOUT/QUOTA_EXCEEDED）只读展示，避免"Grant 仍 ACTIVE 但记录称已撤销"。
- 影响范围具体到在途工具、当前副作用（待复核="未发生"）、下游 `requireCompleted`、partial 步数、审计事件。
- 幂等：同一 runId 只有一条活跃终止记录；重复提交返回既有 terminationId（200）。

### 3.4 复核队列与详情（19～25；一期结果投递闸门）

> 说明见 §2 H-13：截图已按结果投递闸门重拍；以下为最新交互语义。

- 队列指标 5 块：待复核 / SLA 超时升级 / 已通过 / 已驳回 / 已取消；筛选区分 未复核(COMPLETED)/已复核生效/投递成功/投递失败，不设“成功”标签。
- 超时升级行显示 `REVIEW_SLA_EXCEEDED → ESCALATE → 过期不投递`、升级对象；**不自动通过/驳回**。
- 订阅停用 → ReviewTask `CANCELLED`（不记复核人驳回）、TaskRun `TERMINATED(SUBSCRIPTION_STOPPED)`、显示“终止·未生效”。
- 详情左证据右决策：PDP 规则、**已完成的执行步骤与结果**、**待投递输出（未投递）**、投递目标/契约、`ReviewHold`（已释放槽位/Lease）、时间线。
- 决策区：通过并投递（主）、驳回、转会话；仅 `reviewPolicy.reviewerRole` 复核人可决策；`TO_SESSION` 是决策结果不是状态。
- 通过后按 payloadHash/effectKey exactly-once 投递；投递失败显示投递失败/死信，不显示成功。
- **一期不显示“拟执行（待批）/副作用未发生”**；该部分为二期工具调用闸门。

### 3.5 终止与补偿（26～29）

- 指标 5 块：终止中、已终止、部分完成（isPartial 标记）、UNCERTAIN、补偿待处置；**无 PARTIAL 标签/计数**。
- 表格：状态 pill 与 `isPartial` 标签分列；`TERMINATED` 可带"部分完成 3/5"；`TERMINATED_UNCERTAIN` 由 grace/证据截止/资源吊销触发。
- 终止证据：完整 4 段链、终止字段（含 evidenceDeadline/autoEscalated/reviewDecision）、isPartial 卡、副作用补偿、证据签名、关联。
- UNCERTAIN 页红横幅"终止结果不确定"，**不出现"终止已生效/成功"**；grace 超时页明确"自动升级 SP3"。

### 3.6 Lease（SUPERSEDED；08 为 RUN-02 摘要）

- 按 P4/A5：Lease 数据/API/页面权威归 DELIV DLV-C04；RUN-07/08 **SUPERSEDED**，仅保留 RUN-02 的 Session Lease 只读摘要 + "在 DELIV 查看"深链。
- Event TaskRun **无 SessionLease（P4）**，显示"—（Event 无 SessionLease）"；RUN 不签发/续租/吊销/判定有效性，不提供手动续租。

### 3.7 状态页（30～34）

- 空：指标 `—` + 解释"确实没有 / 筛选过窄" + 清除筛选；空数据不显示为读取失败。
- 加载：骨架，不显示空状态；错误：保留标题/筛选 + 错误码 + requestId + 重试。
- 无权限：统一 403，不泄露对象是否存在、不显示敏感 ID。
- UNKNOWN：红色横幅 + "最后已知 RUNNING" + 只读对账 + "不要当作成功或失败"。

## 4. 关键组件规范

| 组件 | 规格 | 使用位置 |
|---|---|---|
| 状态 Pill | 19px 高、圆点 + 文本、语义色背景；文本必须独立可读 | 全部页面 |
| 风险 Tag | 高/中/低三档；高风险红、中风险琥珀、低风险灰 | 列表/详情 |
| 模式 Tag | `EVENT` / `SESSION`，等宽小字蓝底 | 列表/详情 |
| TTL 进度条 | 5px 高；ACTIVE 青、EXPIRING 琥珀、OFFLINE/REVOKED 红/灰；下方 mono 剩余 | 列表、Lease 卡 |
| 状态时间线 | 横线 + 圆点 + 标题 + mono 时间；done/now/err 三态 | RUN-02/06 |
| 竖向事件流 | 圆点 + 标题 + mono 时间 + 一行解释 | 详情概览、终止证据、Lease 详情 |
| 双栏详情 | 主列 minmax(0,1fr) + 右栏 318px；主列滚动，右栏独立 | RUN-02/04/06 |
| 危险确认弹窗 | 标题 + 对象与状态 + 风险提示 + 表单 + 影响范围 + 二次确认 + 取消/确认（红） | 终止/补偿 |
| 状态面板 | 图形 + 标题 + 解释 + 恢复动作；错误附 requestId | 全部页面 |

## 5. 可访问性与可读性

- 状态不只用颜色：pill 文本 + 符号；角色/状态可被屏幕阅读器读取（`role="status"`）。
- 交互控件最小高度 26–32px；按钮、标签页、表格行保留原生语义，可键盘聚焦；弹窗打开后焦点进入，Esc 关闭。
- 关键 ID 与 digest 使用等宽字体，长哈希省略但保留 `title` 全文，避免无法核对。
- 表格允许横向滚动，不隐藏状态/风险/操作列；窄屏优先保留状态列。
- 禁用按钮附原因文本或 `title`，不是仅降低透明度。
- 危险按钮文案具体化："确认终止""通过并生效""确认重试"，不用通用"确定"。

## 6. 响应式

| 宽度 | 行为 |
|---|---|
| ≥ 1440px | 全局 224 + 工作区 184 + 内容；详情两栏（主列 + 318 右栏） |
| 1180–1439px | 详情右栏下移为双列；指标 5→3 列 |
| 1024–1179px | 工作区导航收起（原型按桌面优先，未完整实现） |
| < 1024px | 桌面优先，不做完整移动适配；真实实施按控制台响应式规范另验 |

> 截图仅 1440×960；窄屏细节未做全量视觉复核（见 README NOT RUN）。

## 7. 与旧设计包的区别（避免重复问题）

| 旧包问题 | 本设计回应 |
|---|---|
| 单张多面板图冒充页面预览、文字重叠/裁切 | 35 张独立实机截图，每页/每状态一张，文字无重叠 |
| 字段缺数据模型、按钮与 API/状态不一致 | 全部页面字段进入 [design-handoff](./design-handoff.md) 读模型与动作映射 |
| 覆盖状态不足 | 8 类通用状态 + 10 类 RUN 业务状态见 [ui-state-matrix](./ui-state-matrix.md) |
| 静态卡片无交互 | 原型可切换标签/状态/身份，可提交终止（进入 TERMINATING）、复核（冲突/通过/升级/取消）、AUTO 深链，并带 24 项自检 |

## 8. 评审提示（对应 Human 评审点二，二轮返工后）

1. 运行监控 6 个标签（运行中/待复核/失败与死信/终止中/已终止/派发队列）是否覆盖判断路径？"派发队列（AUTO）"只读投影是否清楚？
2. 终止确认不再让人选安全点、原因仅 MANUAL/SAFETY_POLICY、超 grace 自动 SP3——是否比"四段式选择"更易理解？代价是否可接受？
3. 待复核把“已完成的执行结果”与“待投递输出（未投递）”分开是否足够醒目？`TERMINATED_UNCERTAIN` 是否仍会被误读为成功？
4. Lease 按 P4/A5 归 DELIV 后，RUN 只在详情保留只读摘要、Event 无 SessionLease 是否清楚？
5. "终止与补偿"是否保留独立入口（补偿有独立 SLA/责任人）？
