# T4-AUTO（pd-auto）设计评审报告 v2

- 评审对象：`E:\work\deepseek harness\.tasks\review\EAAGP-004-v2\pd-auto\`（README + 01～09 + assets/evidence/prototype）
- 版本：v2，2026-11-12（UTC+8）。v1 原文保留在 `/workspace/review/pd-auto-design-review.md`，未改动。
- v2 增量依据：分段**全文**阅读了以下三份系统级文档，并逐条复核 v1 的结论：
  - 核心方案：`docs/architecture/企业Agent平台详细方案设计-v3.1.md`（1963 行，全文）
  - 技术方案：`docs/architecture/技术方案.md`（v1.2，299 行，全文，含 §8 池归属）
  - 整体方案设计：`docs/architecture/企业Agent平台详细方案设计-v3.2.md`（v3.2 增量，149 行，全文）
- 评审方式：只读。用户电脑上没有创建或修改任何文件。下文的判断都标了出处（文件 + 章节）；找不到依据的地方会明确写出。

---

## 0. 相对 v1 的变化

### 0.1 总体结论：不变

结论仍是**不通过（定向返工后复审）**。读完三份文档后：
- v1 的 4 个"高"级问题都还在。
- 其中 **H-3 的定性改了**：它不是 pd-auto 理解错了，而是架构文档之间本身有冲突，pd-auto 的主线反而和 v3.2、Human 决策一致。
- **H-1 补充了一处归属细节。**
- 新增 5 条发现，其中 2 条是"中"级。

### 0.2 逐条复核结果

| v1 条目 | 复核结果 | 依据（三份文档 + 决策记录） |
|---|---|---|
| H-1 页面归属重复 / 路由冲突 | **确认，局部修正** | **池归 FLT**：技术方案 §8 "归属修正（2026-11-12，D1）：`execution_pool` 归 FLT……AUTO 只做调度使用"，v3.2 §4.6 表 `execution_pool` 归属 = FLT，两处都直接确认。<br>**订阅**：v3.2 §4.6 写的是 `automation_subscription` 归属 = **MKT/AUTO（共有）**，不是 v1 说的"单归 MKT"。不过 functional-spec MKT-F20（"后台 P16"）和 owner-fix T4-MKT 范围（`market_subscription`、`/automation-subscriptions*`）都把对象、API、页面交给 MKT。修正后的表述：订阅对象、页面、审批归 MKT；AUTO 共有的是调度运行侧字段（池、配额、调度策略）的消费与执行。重复设计的问题不变。<br>**P18/P19 归 RUN**：v3.1 §9.1"运行中心 = Node/Instance/Assignment/Task/TaskRun/台账"，与 OQ-PDRUN-01 一致，进一步确认 |
| H-2 缺调度器 / 派发队列视图 | **确认，加强** | 技术方案 §1.3 把 Scheduler 列为独立服务和独立链路"Event 调度：Automation API → Scheduler → Fleet（池）→ Run"；v3.2 §3.10 调度链"触发器 → dispatchKey 幂等 → 候选过滤 → LOAD_AWARE 评分 → 建 Task/TaskRun"；v3.2 §6.7"调度"分组 API。三份文档都把调度器当作 AUTO 的核心，pd-auto 在 UI 上仍然没有它的落点 |
| H-3 复核时点与状态机偏差 | **修正（改定性，严重度保持高）** | v3.2 §5.7 Event 线：建 Task → 按负载调度 → 高风险 PDP/PEP → **人工复核 → 生效**；终止契约 §3.2 `RUNNING→AWAITING_REVIEW`；M-06 / OQ-33（Human 已批准）"人工复核后才生效"。这些都支持"执行后、生效前复核"，pd-auto 主线（结果产出后复核、通过即生效）与之一致。<br>与之冲突的是调度契约 §2"复核通过后转 RUNNING"（执行前闸门）。<br>修正后：问题主要在**架构文档冲突**和 **pd-auto 内部不一致**（两条进入复核的边并存、"复核不占执行槽位"文案），不再判为 pd-auto 理解偏差。详见 §2.3 |
| H-4 向导缺输出目标 / Listing 选择 | **确认** | v3.2 §3.9：AutomationSubscription = "触发器 + 任务模板 + 执行池/标签 + 调度/配额/**输出**/失败/复核"；v3.2 §5.7 Event 线起点"Listing → 审核 → 自动化订阅"；v3.2 §4.6 字段含 `output` |
| M-1 开放问题过期 | **确认，扩大** | 除了 v1 列出的几项，v3.1 也已直接回答了两项：<br>OQ-A09（导出）：v3.1 §8.5"原文访问、批量导出……需要独立权限并再次记录审计"<br>OQ-A10（保留期）：v3.1 §11.6"具体天数由数据分类和企业制度配置，不在技术方案中统一硬编码" |
| M-2 权限 / Action 冲突 | **确认** | v3.2 §8.6 Decision v2 把 review、dispatch、terminate 列为独立决策类型；v3.1 §1.1 "业务用户"负责人工复核，"节点运维员"单列，支持按职责拆分角色 |
| M-3 缺重试 / 死信 / 取消排队 | **确认，加强** | v3.2 §6.7"调度"分组明确有 `POST /automation/tasks/{id}/retry`，说明重试 API 在调度（AUTO）侧；v3.2 §9.6 P18 包含"重试/死信"；v3.1 §3.6.1"failed →（人工重试）新 TaskRun"、§9.3"重试明确生成新 TaskRun，并让用户选择已批准的版本策略"；v3.1 §11.1"死信重放必须保留原 eventId 和审计"。v1 第 7 问（Owner）可以倾向 AUTO 承担重试、重放入口 |
| M-4 手动触发无契约 | **确认** | 三份文档都没有"控制台手动触发"。v3.2 §5.7 只有调度器创建 Task；技术方案 §5 事件触发只有 `dsh-webhook` + `dsh-schedule` |
| M-5 池容量口径 | **确认** | 三份文档都没有池容量汇总口径，以 D5（跨池不可相加）为准；v3.2 §9 声明"容量/性能指标为建议目标，未实测"；v3.1 §11.4 只给 API/队列层面的建议目标 |
| M-6 缺模块级 Brief/Flow/Spec | **确认** | — |
| M-7 原型保真度 | **确认** | v3.1 §9.5 强调原型"不代表真实领域事实"，并要求如实标注边界 |
| L-1、L-2、L-4、L-5、L-6 | **确认** | — |
| L-3 导航只有 6 项 | **确认，补依据** | v3.1 §9.1 定义七个工作区（总览/资产中心/知识与上下文/岗位与发布/运行中心/评估与运营/治理中心），不含"Agent 市场"。v3.2 §9.6 新增 P15～P22，但没有指定落在哪个工作区。"Agent 市场"工作区来自 v2 IA（本次未细读）。所以导航只有 6 项且缺"评估与运营/治理中心"的问题成立，"Agent 市场"作为第八工作区需要以 v2 IA 为准 |
| B1～B6 | B1、B3～B6 **确认**；**B2 修正**（同 H-3） | — |

### 0.3 新增发现（详见 §4）

- **N-1（中）通用页面状态少了两类。** v3.1 §9.2 和 REQ-UI-002 要求每页区分"能力不支持""部分降级""异步处理中"。pd-auto 04 §2 的 8 类通用状态（S-N/E/L/X/D/C/S/U）里没有"能力不支持"和"部分降级"，"异步处理中（已受理 ≠ 已生效）"只被 S-UNKNOWN 部分覆盖。
- **N-2（中）运行状态与 v3.1 基础 TaskRun 状态机没有映射。** v3.1 §3.6.1 的 `pending/dispatching/running/pause_requested/paused/resuming/cancel_requested/cancelled/archived` 在 pd-auto 里完全没有出现，pd-auto 自造了一套大写状态。新状态需要表述为 RUN 对基础状态机的扩展（ADR-0007 要求另走 ADR/Task Order）。
- **N-3（低）复核通过 ≠ 投递成功。** v3.1 §3.8.2"审批通过不等于工具写成功，仍须业务结果核实"。pd-auto M05 / P07 写"通过后结果生效并投递输出"，需要把"复核通过"和"投递回执"拆成两个事实。
- **N-4（低）页面路由与 API 路径一一同构。** v3.1 §6.1 / §9.1 和 REQ-UI-001 要求页面路由与 API 路由分离。pd-auto 的 `/market/automation-runs/:taskId` 等页面路由直接复用 API 资源段。
- **N-5（文档层，交 Manager/Architect）架构文档内部未同步。** 技术方案 §1.3 集成图仍写"Automation API：scheduler / pool"、服务框"Scheduler / ExecutionPool"，v3.2 §3.10 也把 ExecutionPool 列在自动化与调度板块下，都和同文件 §8 / §4.6 的 FLT 归属冲突。v3.2 §6.7 API 前缀 `/automation/*` 与契约 `/api/v1/market/*` 也不一致。这类不一致正是 pd-auto 漂移的来源之一。

---

## 1. 结论摘要（v2）

### 1.1 总体评价

**页面层面设计质量高，模块定位与系统基线不一致。**（与 v1 相同）

读完三份系统级文档后，重点有三处调整：
1. **AUTO 的系统定位更清楚了。** 技术方案 §1.3 和 v3.2 §3.10 都把 AUTO 定义为"Automation API + Scheduler"：从触发到建 Task/TaskRun 的调度链。池是 FLT 的（技术方案 §8），执行事实是 RUN 的（v3.1 §2.1 Task Control Service、§3.6），订阅对象主要归 MKT（v3.2 §4.6 "MKT/AUTO"，functional-spec MKT-F20 指向 MKT）。pd-auto 把整条 Event 线做成 AUTO 控制台，而 AUTO 独有的调度器在 UI 上缺位。这两条主结论更站得住了。
2. **复核时点问题改了定性。** 不是 pd-auto 理解错了，是 Architect 调度契约 §2 与 v3.2 §5.7、终止契约、M-06 之间有冲突。按优先级（§2.2），pd-auto 采用的"结果复核后生效"更接近权威口径。但 pd-auto 内部仍然两种模型混用，需要统一。
3. **页面完整性方面新增两条"中"级缺口**（N-1 通用状态、N-2 状态机映射）。这两条都来自核心方案 v3.1 的硬性要求，v1 没有覆盖到。

### 1.2 结论

**不通过（建议定向返工后复审）。** 返工清单在 v1 的基础上调整如下：
- 订阅页并入 MKT-09/10/11，AUTO 提供调度/配额子区和调度证据组件（v1 原样）。
- 池页删除写操作，改为只读引用 + 深链 FLT（v1 原样）。
- 运行/复核页内容交给 RUN-01～04（v1 原样）。
- 新增 AUTO 自有的"调度队列 / 调度器健康"视图，并承担重试、死信重放、取消排队入口（v1 + v3.2 §6.7 加强）。
- **复核**：以"结果复核后生效（PEP 阻断副作用）"为主线，删除 `DISPATCHING→AWAITING_REVIEW` 这条边和"复核不占执行槽位"文案，或者等 Architect 修订调度契约 §2 后再统一（v2 修正）。
- 补"能力不支持 / 部分降级 / 异步受理"三类通用状态（v2 新增）。
- 运行状态按 v3.1 §3.6.1 基础状态机 + RUN 扩展来映射（v2 新增）。
- 更新 09，把 OQ-A09/A10 标注为已有 v3.1 依据（v2 扩大）。

---

## 2. 三份文档的定位、冲突与优先级

### 2.1 三份文档各自说了什么（与 AUTO 相关）

| 文档 | 状态 / 日期 | 与 AUTO 相关的内容 |
|---|---|---|
| v3.1 核心方案 | 详细设计基线，示例时间 2026-10-27 | **没有** AUTO、市场、订阅、执行池的概念。调度在 Task Control Service 内（§2.1"Task、TaskRun、调度和控制命令"）。§3.6.2 调度过滤顺序：授权 → Release CANARY/ACTIVE → Node/Instance/Assignment 可接新任务 → 能力/版本 → 位置/配额/模型 → 幂等 dispatch 命令；无实例时返回可解释原因（`NO_ELIGIBLE_RUNTIME`，§6.6），不静默降级。§3.5.2 调度必须看 Assignment ready，不能只看实例。§3.6.1 TaskRun 基础状态机。§9.1 七工作区、§9.2 页面通用状态、§9.3 TaskRun 详情重试规则、§11.1 死信重放 |
| 技术方案 v1.2 | 2026-11-11 增补；§8 在 2026-11-12 修正 | §1.3 集成图：`Automation API（scheduler / pool）`、服务 `Scheduler / ExecutionPool`；链路"Event 调度：Automation API → Scheduler → Fleet（池）→ Run"；MKT API → SCHED（订阅由 MKT 入口进入调度）。§8"归属修正（2026-11-12，D1）：`execution_pool` 归 FLT（池定义/配置/候选），不是 MKT；AUTO 只做调度使用。`market_pool_member` 应为动态派生（不物化成员），仅调度时点物化派发决策" |
| v3.2 增量 | **DRAFT**，"待 Human/Manager 确认"；v3.2 = v3.1 + 增量，v3.1 未变章节继续有效 | §3.9 订阅定义；§3.10 自动化与调度（ExecutionPool + 调度链 + 配额/排队/TTL + 高风险复核 AWAITING_REVIEW + 停用即终止）；§4.6 表归属（subscription = MKT/AUTO，pool = FLT）；§5.7 Event 线 + 终止状态机 `ACTIVE → TERMINATING → TERMINATED(partial)`；§6.7 `/automation/*` API（含 retry）；§9.6 P15～P22；§9 声明 Event 线原型和 P15～P22 高保真"未实现"、容量指标"未实测" |

### 2.2 优先级规则

裁决冲突时按以下顺序：
1. **Human/Lead 已批准的决策记录**：`decision-log.md`（M-04～M-07 等），`OQ-closure-and-parallel-plan.md` §5～§7（OQ-PDRUN-01、OQ-FLT-01、OQ-A05 标注 2026-11-11；D1～D5 标注 2026-11-12；OQ-28/29/30/33/37/38/42 Human 已批准）。
2. **带明确日期的勘误**：技术方案 §8 的"归属修正（2026-11-12，D1）"。owner-fix 指定它为池归属唯一权威。
3. **ADR（accepted）与 v3.2 增量**。v3.2 自己声明是 DRAFT，并说"完整契约见 Architect 交付"。
4. **Architect proposed 契约**（调度、订阅、终止、D5 等），用来补细节。
5. **v3.1 基线**：在未被增量改写的范围内继续有效。v3.2 前言写明"v3.1 未变章节继续有效"，所以页面通用状态、TaskRun 基础状态机、重试、死信、导出等规则仍然约束 pd-auto。

理由：后形成、经 Human 批准的决策覆盖先前的草案；同一份文档内，带日期的修正段落覆盖未同步的图示和正文；增量文档只覆盖它明确改动的部分。

### 2.3 冲突清单与裁决

| # | 冲突 | 各方说法 | 裁决（以谁为准 / 原因） | 对 pd-auto 的含义 |
|---|---|---|---|---|
| C-1 | 执行池归属 | ADR-0007 决策 2、v3.2 §3.10、技术方案 §1.3 图：池放在自动化与调度板块下<br>技术方案 §8、v3.2 §4.6、D1：池归 FLT | **D1 / 技术方案 §8 为准**：日期最晚（11-12），Human/Lead 决策，带明确"归属修正"字样，owner-fix 指定为唯一权威。§1.3 图和 v3.2 §3.10 属于未同步 | pd-auto 09 OQ-A05 把池当作"调度容量单元（AUTO）"，与权威口径相反。池页写操作应当移除（H-1、B4 确认） |
| C-2 | 订阅归属 | v3.2 §4.6：MKT/AUTO 共有<br>v3.2 §6.7：订阅 API 前缀 `/automation/subscriptions`<br>functional-spec MKT-F20：P16 属 MKT<br>T4 owner-fix：T4-MKT 负责 `market_subscription` + `/automation-subscriptions*` | **对象、页面、审批归 MKT；AUTO 消费调度相关字段并执行。** functional-spec 和 T4 是落到任务分工层面的更细决定，v3.2 的"MKT/AUTO"可以理解为数据共用。OQ-closure §5 没有单列 P16 的归属决策，建议 Manager 补一条明确记录 | 订阅页仍应以 MKT-09/10/11 为唯一页面（H-1 维持），并把"AUTO 共有"落实为调度/配额子区 |
| C-3 | 复核时点 | 调度契约 §2：建 TaskRun(AWAITING_REVIEW)，**复核通过后转 RUNNING**（执行前闸门）；OQ-33 建议复核前不占槽位<br>v3.2 §5.7：调度执行 → PDP/PEP → 人工复核 → **生效**<br>终止契约 §3.2：`RUNNING→AWAITING_REVIEW`<br>business-flow §10.3 E5/E6、M-06 / OQ-33（Human 批准）："复核后才生效" | **以"执行后、生效前复核，PEP 阻断副作用"为主口径**：Human 批准的 M-06/OQ-33 只约束"生效"，v3.2 与终止契约都是执行后复核，只有调度契约 §2 是执行前闸门，属于少数且是 proposed。"复核是否占槽位"Human 没有批准，仍待定。建议 Architect 修订调度契约 §2，或者明确两种模式由 reviewPolicy 区分 | pd-auto 主线正确。需要删除 `DISPATCHING→AWAITING_REVIEW` 和"不占槽位"文案（或标为待定），复核通过后去"生效/投递"，而不是笼统写 COMPLETED |
| C-4 | TaskRun 状态 | v3.1 §3.6.1：小写基础状态机（含 pause、cancel、archived）<br>契约 / v3.2：AWAITING_REVIEW、TERMINATING、TERMINATED(partial)、TERMINATED_UNCERTAIN（终止契约）<br>v3.2 §5.7 只写到 TERMINATED(partial) | **v3.1 基础状态机 + ADR-0012 / 终止契约扩展**。v3.2 是摘要，细节以契约为准；ADR-0007 要求 RUN 扩展状态另走 ADR/Task Order | 见 N-2；v1 H-3 里"缺 TERMINATED_UNCERTAIN"仍然成立（以终止契约为准） |
| C-5 | API 前缀 | v3.2 §6.7：`/automation/*`、`/market/*`<br>契约 / owner-fix：`/api/v1/market/pools`、`/api/v1/market/automation-subscriptions` 等 | **以契约 / owner-fix 为准**（owner-fix 明确保留 `/api/v1/market/pools` 路径；v3.2 只写"端点示例"）。但这需要 Architect 正式同步 | pd-auto 06 §10 H-16 已提出这一点，保留 |
| C-6 | 控制台工作区 | v3.1 §9.1、REQ-UI-001：七工作区<br>v2 IA：增加"Agent 市场" | 本次没有细读 v2 IA，**不裁决**。至少"评估与运营、治理中心"不应缺失 | L-3 维持 |

---

## 3. AUTO 核心职责：以三份文档重新界定

| 职责 | 归属（依据） | pd-auto 现状 |
|---|---|---|
| 触发接入（SCHEDULE / API / Webhook） | AUTO（v3.2 §3.10；技术方案 §5 `dsh-webhook` + `dsh-schedule`） | 有触发器配置，但放在订阅向导里（应属 MKT 页面）；没有调度器侧的触发接收视图 |
| dispatchKey 幂等去重 | AUTO（v3.2 §3.10；v3.1 §3.6.2 第 6 步"幂等 dispatch 命令"） | 有 S-DUP 状态，但挂在 taskId 主键的运行对象上（B3） |
| 候选过滤 | AUTO 调用 FLT 候选（D1；v3.1 §3.6.2 过滤顺序、§3.5.2 Assignment ready） | 调度决策卡有排除原因；原因码未对齐 D5 `CAND_*`（L-4） |
| LOAD_AWARE 评分与派发 | AUTO（v3.2 §3.10） | 调度决策卡完整 ✅ |
| 配额 / 无容量排队 / TTL 拒绝 | AUTO（v3.2 §3.10；v3.1 §3.6.2"不静默降级"） | 基本满足 ✅；缺跨订阅总览（H-2） |
| 建 Task / TaskRun | AUTO 发起，RUN 权威（v3.1 §2.1 Task Control；AS-INV-08） | 运行对象放在 AUTO 页内（H-1） |
| 高风险复核 | PDP/PEP 判定 + RUN 复核队列（v3.2 §3.10/§5.7；OQ-PDRUN-01） | 复核页属越界；时点主线正确（C-3） |
| 停用 / 到期即终止 | 触发在 MKT（P16），执行在 RUN（v3.2 §5.7、§3.3） | M01 影响清单好 ✅；状态缺 TERMINATED_UNCERTAIN |
| 重试 / 死信重放 | AUTO 提供 API（v3.2 §6.7 retry），新 TaskRun 由 RUN 记录（v3.1 §3.6.1、§9.3、§11.1） | **缺失**（M-3） |
| 执行池定义 / 配置 | FLT（技术方案 §8、v3.2 §4.6、D1） | 越界写操作（B4） |

---

## 4. 新增发现（v2）

**N-1（中）通用页面状态缺"能力不支持""部分降级"，"异步处理中"覆盖不足**
- 依据：v3.1 §9.2 页面通用状态（加载中 / 空数据 / 加载失败 / 无权限 / **能力不支持** / **部分降级** / **异步处理中**）；`docs/requirements/REQ-UI-console.md` REQ-UI-002；v3.1 §9.5 末段再次要求生产实现遵守。
- 现状：pd-auto 04 §2 只有 S-N / S-E / S-L / S-X / S-D / S-C / S-S / S-U 共 8 类，"能力不支持"和"部分降级"全文 grep 0 次。
- 影响：调度决策卡依赖 FLT 候选、RUN 投影、SEC PDP 多个来源，其中一个失败时，应该保留其他区域，而不是整页报错。DSH 能力声明为 unsupported 或 unknown 时，按钮应当禁用并说明原因（v3.1 §7.1"unknown 不得按支持处理"）。
- 建议：在 04 §2 增加 S-CAP（能力不支持）、S-PART（部分降级）、S-ACC（已受理未生效）三类，并在总矩阵里逐页标注。

**N-2（中）运行状态没有映射到 v3.1 基础 TaskRun 状态机**
- 依据：v3.1 §3.6.1 `pending → dispatching → running ⇄ pause_requested → paused`、`cancel_requested → cancelled`、`failed →（人工重试）新 TaskRun`、`→ archived`；v3.1 AC-20"已归档 TaskRun 执行暂停返回 409"；ADR-0007 要求 RUN 扩展状态另走 ADR。
- 现状：pd-auto 04 §7、06 §2.1 使用 QUEUED / DISPATCHING / RUNNING / AWAITING_REVIEW / COMPLETED / FAILED / TERMINATED_PARTIAL 等大写状态。暂停、取消、归档三组状态完全没有，也没有说明与基础状态的对应关系。
- 建议：结合 H-3 的拆图（派发记录状态机属 AUTO，TaskRun 状态机属 RUN 投影），在 TaskRun 投影图上以 v3.1 基础状态为底，标出 ADR-0012 / 复核扩展。这些状态必须与 RUN 的 PD 设计一致（pd-run IA 要求"不改旧 11 状态语义"）。

**N-3（低）"复核通过"和"投递成功"没有拆开**
- 依据：v3.1 §3.8.2"审批通过不等于工具写成功，仍须业务结果核实"；§5.4"任务接受、开始、完成是不同事实"。
- 现状：M05 / 05 §7 写"通过后结果生效并投递输出"。P07 有"输出投递状态"卡，但通过后的状态直接写成 COMPLETED。
- 建议：复核通过后显示"已批准 · 投递中 / 投递成功（回执）/ 投递失败（可重试）"。

**N-4（低）页面路由与 API 路径同构**
- 依据：v3.1 §6.1"页面路由与 API 路由分离"、§9.1"API 路径不与页面路径绑定"；REQ-UI-001。
- 现状：页面路由 `/market/automation-subscriptions`、`/market/automation-runs/:taskId` 与 API 资源段相同。
- 建议：迁移归属时一并改用工作区语义的页面路由，例如运行中心 `/runtime/...`（与 pd-run 一致）。

**N-5（文档层）架构文档内部未同步，是漂移来源之一**
- 技术方案 §1.3 图（`Automation API：scheduler / pool`、`Scheduler / ExecutionPool`）和 v3.2 §3.10（ExecutionPool 列在调度板块）都没有按 §8 / §4.6 的 FLT 归属更新。
- v3.2 §6.7 API 前缀与契约不一致；v3.2 仍是 DRAFT。
- 建议 Manager/Architect 同步：技术方案 §1.3 图改为 `Fleet / ExecutionPool`；v3.2 §3.10 注明池归 FLT；v3.2 §6.7 统一前缀；补 P16 的归属决策记录。这不是 pd-auto 的问题，但不修正的话，下一轮设计还会再漂。

---

> 以下 §5～§9 是 v1 的正文，按 v2 复核结果修订。修订处标注【v2 修订】或【v2 补充】，未标注的内容与 v1 相同。

## 5. 系统集成关系理解

### 5.1 系统级依据

| 主题 | 系统级结论 | 出处 |
|---|---|---|
| 板块设立 | "自动化与调度"是独立板块：订阅生命周期、ExecutionPool、触发→dispatchKey 去重→候选→LOAD_AWARE→建 Task/TaskRun、配额/排队/TTL、高风险复核、停用即终止 | `docs/adr/0007-automation-scheduling-module.md` 决策 1～6 |
| T4-AUTO 职责 | Scheduler、ExecutionPool 调度、配额/排队/TTL、复核、停用终止；主责目录 `governance/src/automation/`；依赖 T4-MKT / T4-FLT / T4-RUN；AC-1 幂等、AC-2 无容量排队/TTL、AC-3 停用即终止 | `.tasks/approved/T4-AUTO/task-order.md` §1/§3/§4/§5 |
| 订阅对象归属 | AutomationSubscription 表与 API 归 **T4-MKT**（"Listing/ListingRevision、UsageGrant、AutomationSubscription"，AC-3 Subscription 创建/审批）。【v2 补充】v3.2 §4.6 标注 `automation_subscription` 归属为 **MKT/AUTO**；functional-spec MKT-F20 将 P16 归 MKT。裁决见 §2.3 C-2 | `EAAGP-004-v2/T4-task-orders.md` L241–273；v3.2 §4.6 |
| 【v2 补充】AUTO 系统位置 | Automation API + Scheduler；链路"Automation API → Scheduler → Fleet（池）→ Run"；池归 FLT，AUTO 只调度使用 | 技术方案 §1.3、§8；v3.2 §3.10 |
| 【v2 补充】基线约束 | TaskRun 基础状态机、调度过滤顺序、页面通用状态、重试 = 新 TaskRun、死信重放保留 eventId | v3.1 §3.6.1、§3.6.2、§9.2、§9.3、§11.1 |
| 池归属（D1） | **FLT 拥有池定义/配置**（标签/兼容/容量/候选），AUTO 只调度使用 | `OQ-closure-and-parallel-plan.md` §7 D1；`architect/contract-rework/execution-pool-owner-fix.md` §0、§1 |
| 池页落位（D2/OQ-FLT-01） | 双入口同页，运行中心为主，Agent 市场/订阅页深链 | 同上 §5、§7 D2 |
| 职责分离（D3） | 池配置 = 平台运维；调度 = **AUTO 值班** | 同上 §7 D3 |
| 池成员/容量（D5） | 成员动态派生、不物化，不提供手工成员；容量按资源全局并发扣减，池页标注"跨池不可相加" | 同上 §7.1；`d5-pool-candidate-contract.md` §8 |
| P18/P19 归属（OQ-PDRUN-01） | 运行监控/复核队列归**运行中心（RUN）**，MKT 通过链接进入，不重复建入口 | 同上 §5 |
| OQ-A05（pd-auto 自己提的问题） | 池 DRAINING 页面归 **FLT**，AUTO 只展示/引用 | 同上 §5 |
| 审批页归属（OQ-SEC-02） | 审批归 SEC（治理中心·安全与审批）；MKT 只保留申请向导和"我的申请"状态 | 同上 §6 |
| AUTO 在调度链上的位置 | "AUTO Dispatcher：触发/去重/队列/评分/派发；依赖 FLT（池/候选）、RUN；不负责池定义、执行" | `execution-pool-owner-fix.md` L135 |
| 执行事实权威 | Task/TaskRun 归 RUN；MKT/AUTO 只存绑定投影 | `automation-subscription-contract.md` AS-INV-08、§3.4 |
| Event 业务流程 | E1 业务负责人申请订阅 → E2 审批 → E3 运维确认池容量 → E4 调度器建 Task → E5 PDP/PEP → E6 复核 → E7 停用 | `EAAGP-004-v2/business-flow.md` §10.3 |

### 5.2 集成关系图（按系统决策应有的形态）

```mermaid
flowchart LR
  subgraph MKT["MKT（Agent 市场）"]
    L[Listing / Revision<br/>EVENT 模式] --> SW[订阅申请向导 MKT-10]
    SW --> SL[订阅列表/详情 MKT-09/11]
  end
  subgraph SEC["SEC（治理中心）"]
    AP[审批 market-automation-subscribe]
    PDP[PDP 风险判定 / PEP 阻断]
  end
  subgraph FLT["FLT（运行中心·舰队与资源）"]
    POOL[执行池定义/配置 FLT-P01~P04]
    RES[DSHResource / attestation]
    CAND[候选查询 FLT-EXT-03]
  end
  subgraph AUTO["AUTO（调度器）"]
    TRG[触发器 SCHEDULE/API]
    DQ[派发队列 market_trigger_dispatch<br/>QUEUED/DUPLICATE/SKIPPED/REJECTED/CANCELLED]
    SCH[评分/配额/TTL/派发<br/>dispatchDecision]
  end
  subgraph RUN["RUN（运行中心）"]
    TR[Task/TaskRun 执行事实 RUN-01/02]
    RV[高风险复核 RUN-03/04]
    TM[终止/补偿 RUN-05/06]
  end
  SW -->|提交| AP -->|ACTIVE| SL
  SL -->|ACTIVE 订阅| TRG --> DQ --> SCH
  CAND --> SCH
  POOL --> CAND
  RES --> CAND
  SCH -->|创建 Task(mode=EVENT)| TR
  TR --> PDP --> RV
  SL -->|停用| TM
  TR -->|状态驱动 activeRuns| SCH
```

### 5.3 pd-auto 实际的集成理解

pd-auto 自己的设计（01 §2～§4）：在"Agent 市场"下建 4 个二级入口，共 9 页 + 5 个模态。

| pd-auto 页面 | 系统决策下的归属 | 与之重复的设计 | 冲突程度 |
|---|---|---|---|
| AUTO-P01～P03 订阅列表/向导/详情 | MKT（T4-MKT） | pd-mkt `01-page-inventory-and-ia.md` L22–24、L59–61：MKT-09/10/11（P16 列表、6 步申请向导、详情/审批） | 高：同一对象两套向导，步骤顺序也不同（MKT：选版本→触发→模板→池/调度→配额/输出/复核→预览；AUTO：触发→模板→池+配额→失败→复核→预览） |
| AUTO-P04/P05 执行池 + M04 DRAINING | FLT（D1/D2/OQ-A05） | pd-flt `README.md` L37–40：FLT-P01/P02 用**同一路由** `/market/pools`、`/market/pools/{poolId}`，另有成员候选页和新建向导 | 高：路由冲突 + 写操作越界（新建池、DRAINING、暂停资源） |
| AUTO-P06～P09 运行监控/详情/复核 + M02 终止 + M05 复核 | RUN（OQ-PDRUN-01） | pd-run `README.md` §1：RUN-01～04（`/runtime/runs`、`/runtime/reviews`），Action 用 `run.review.decide` | 高：入口、路由、Action 三处都不同 |

pd-auto 唯一提到边界的地方是 09 OQ-A05，并把池理解为"调度容量单元（AUTO）"（09 L70–72）。这与 D1"池定义归 FLT"相反。另外，pd-auto 没有引用 `business-flow.md`、`functional-spec.md`、`product-brief.md`、`product-mode-integration.md` 中的任何一份（全文 grep 无引用），系统级上下文主要来自 4 份 Architect 契约。

---

## 6. 业务流程理解与偏差

### 6.1 理解正确、表达到位的部分

- **固定版本 / 改参数即重审批**（AS-INV-01/03）：向导和详情常驻只读版本，没有"切 latest"入口（01 §1.2、05 §3.4）。
- **幂等去重**（AS-INV-04）：dispatchKey 和 DUPLICATE 可下钻（04 §2 S-DUP）。
- **无容量排队、TTL 拒绝、不静默丢弃**（AS-INV-05 / PR-29 / OQ-34）：显示位次和 TTL，拒绝时显示错误码（04 §2、§5.4）。
- **停用即终止 + 安全点 + partial + 已完成事实不改写**（M-07 / ADR-0012）：M01 列出五类影响（02 §10 M01），M02 写明"安全点，不是硬杀"。
- **partial 不按正常输出投递**（AS-INV-09）。
- **复核超时不自动通过、职责分离**（M-06）。

### 6.2 理解偏差

| # | 偏差 | pd-auto 的表述 | 系统依据 | 影响 |
|---|---|---|---|---|
| B1 | 模块定位：把 AUTO 当成"Event 线的完整控制台" | 01 §2：订阅/池/运行/复核都作为 AUTO 页面；P02 承担订阅申请 | 订阅归 MKT（T4-task-orders L241–273）；池归 FLT（D1）；P18/P19 归 RUN（OQ-PDRUN-01）；AUTO = Dispatcher（owner-fix L135） | 三处重复设计、路由冲突、Action 命名冲突 |
| B2 【v2 修订】 | 复核模型内部不一致（原判"理解偏差"，已改定性） | 04 §7：`DISPATCHING→AWAITING_REVIEW` 和 `RUNNING→AWAITING_REVIEW` 并存，复核通过一律 `→COMPLETED`；向导步骤 5 写"复核不占执行槽位"；原型 EVT-0001 是执行产出结果后才进复核 | 权威口径为"执行后、生效前复核，PEP 阻断副作用"：v3.2 §5.7、终止契约 §3.2、M-06/OQ-33。调度契约 §2"复核通过后转 RUNNING"与之冲突（见 §2.3 C-3） | pd-auto 主线（原型数据）与权威口径一致；问题在于并存的执行前边和"不占槽位"文案，以及通过后写成 COMPLETED 而不是"生效/投递" |
| B3 | 派发记录和 TaskRun 混成一个"运行"对象 | 06 §2.1 `AutomationRun（RUN 域投影）` 以 taskId 为主键，状态里又包含 QUEUED / DUPLICATE / SKIPPED / REJECTED；P07 路由 `/automation-runs/:taskId` 却要展示排队卡和拒绝横幅（04 §4）；原型里排队项 EVT-0003 已有 taskId | 调度契约 §2："去重发生在建 Task 之前"；§3 `market_trigger_dispatch` 以 dispatch_key 为主键，QUEUED / REJECTED / DUPLICATE / SKIPPED / CANCELLED 是**派发记录**状态，task_id 可为空 | 没有 Task 的派发记录（重复、跳过、拒绝、排队）在 UI 上没有合法落点，读模型无法实现 |
| B4 | 池操作语义归到 AUTO | 05 §5：新建执行池、DRAINING、恢复、资源"暂停"；P04 统计"总槽位/占用 72·39%"（02 §4） | D1 / D3 / D5：池配置归 FLT、由平台运维操作；容量跨池不可相加；不提供手工成员操作 | 越权写操作；容量口径错误 |
| B5 | 订阅审批放在 AUTO 页内完成 | 04 §6 / 05 §4："审批人可'审批通过（演示）'"；原型 approveSub 直接把订阅设为 ACTIVE | OQ-SEC-02：审批归 SEC，MKT 只保留申请和状态 | 审批入口重复，职责分离难以落地 |
| B6 | 订阅来源（Listing）环节缺失 | P02 只读展示固定版本，没有选择步骤；P01 "新建订阅"直接进向导 | business-flow §10.1/§10.3：Listing → 审核 → 市场 → 订阅申请；pd-mkt MKT-02 → MKT-10 传 listingId / revisionNo（需含 EVENT） | 无法回答"给哪个岗位版本建订阅"，也没有校验 Listing 是否支持 EVENT |

---

## 7. 核心职责满足度

按 T4-AUTO Task Order §3 Checklist 和 Demo 步骤逐项评估：

| 核心职责 | 满足度 | 说明 |
|---|---|---|
| Scheduler（触发、去重、派发） | **部分** | 有触发器配置、手动触发和 dispatchKey，但**没有派发队列/调度器视图**：看不到 market_trigger_dispatch 的全量记录（CANCELLED 只出现在映射表）；没有 `SCHEDULER_DOWN`（调度契约 §7）、`MISSED_SCHEDULE` / catchUp 补跑（§3 规则 2）、`DISPATCHING` 租约超时重置（§6.5）这些调度器自身状态（grep 均为 0 次） |
| ExecutionPool 调度（评分、候选） | **满足（展示层）** | P07 调度决策证据卡完整：候选、排除原因、评分、容量快照、稳定排序（02 §7、原型截图）。但原因码用的是 `CAPACITY_FULL` 等旧码，D5 契约已改为 `CAND_*`（d5 §C8） |
| 配额 / 排队 / TTL | **基本满足** | 配额条、位次/TTL、`EVT_QUEUE_TTL_EXCEEDED` / `SUB_QUOTA_EXCEEDED` 都有。缺跨订阅的配额/告警总览（调度契约 §5.2 的告警阈值无对应视图） |
| 复核 | **满足；模型需统一**【v2 修订】 | 队列、详情、SLA、ESCALATE、职责分离都完整；主线与 v3.2 §5.7 一致，内部不一致见 B2。页面归属见 B1（应属 RUN） |
| 停用终止 | **基本满足** | M01/M02 影响清单好。缺 `TERMINATED_UNCERTAIN`（终止契约 §3.1/§4.2，grep 0 次）和非 partial 的 `TERMINATED` 终态（04 §7 状态图缺失）；暂停只体现 DRAIN，没有提供 `CANCEL_QUEUED` 选项（订阅契约 §4 pauseMode） |
| 失败处理（重试/死信） | **缺失** | 订阅契约 §9 要求"死信不自动重放，需人工**重放**动作（授权+审计）"；v3.2 §6.7"调度"分组列了 `POST /automation/tasks/{id}/retry`，§9.6 P18 范围包含"失败/重试/死信"；v3.1 §3.6.1/§9.3 要求重试生成新 TaskRun，§11.1 要求死信重放保留原 eventId【v2 补充】。pd-auto 没有重试、重放、死信处置的任何操作（02/05/原型 grep 无结果） |
| 越界部分 | **越界** | 订阅 CRUD/审批（MKT/SEC）、池新建/DRAINING/资源暂停（FLT）、复核决策和终止主页面（RUN） |

---

## 8. 页面设计逐项问题

严重度：**高** = 不改会导致基线冲突或无法实现；**中** = 影响完整性/正确性；**低** = 体验或文档质量。

### 8.1 高

**H-1　页面归属与 MKT/FLT/RUN 重复，路由冲突**
- 出处：01 §2/§3；对照 `OQ-closure-and-parallel-plan.md` §5（OQ-PDRUN-01、OQ-FLT-01、OQ-A05）和 §7（D1/D2）；pd-mkt `01-page-inventory-and-ia.md` L22–27、L59–61；pd-flt `README.md` L37–40；pd-run `README.md` §1、`information-architecture.md` §1.1。
- 问题：P01～P03 ≈ MKT-09～11；P04/P05 与 FLT-P01/P02 同路由；P06～P09 ≈ RUN-01～04。
- 建议：
  1. 在 README 增加"系统位置与归属"章节（可参考 pd-flt 的 `integration-context.md`），逐页标明 Owner。
  2. 订阅：以 MKT-09/10/11 为唯一页面。AUTO 提供"调度与配额"tab、运行健康摘要、调度证据组件给 MKT 内嵌，向导步骤与 MKT 对齐成一套。
  3. 池：删除 AUTO-P04/P05/M04 的写操作，改为订阅详情和运行详情中的只读引用 + 深链 FLT-P02（D2）。
  4. 运行/复核：AUTO-P06～P09 迁入 RUN-01～04（或作为 RUN 视图的调度扩展），AUTO 只保留"调度决策卡、派发时间线、订阅来源"组件。
  5. 由 Manager 组织 MKT/FLT/RUN/AUTO 四方 PD 对一次页面归属表。
- 【v2 补充】依据加强：技术方案 §8（2026-11-12，D1）和 v3.2 §4.6 直接确认池归 FLT；v3.1 §9.1 运行中心承载 Task/TaskRun，支持 P18/P19 归 RUN。订阅方面，v3.2 §4.6 标注为 MKT/AUTO 共有，但 functional-spec MKT-F20 和 T4-MKT 都把页面、API、审批放在 MKT。所以"AUTO 共有"应落实为 MKT 订阅页内的调度/配额子区，而不是独立的 AUTO 订阅页。建议 Manager 补一条 P16 归属决策（见 §2.3 C-2）。

**H-2　AUTO 自身的调度器 / 派发队列视图缺失**
- 出处：01 §3（无此页）；04 §7；06 §2.1。依据：调度契约 §3/§6/§7、owner-fix L135、D3"调度 = AUTO 值班"。
- 问题：AUTO 独有的对象 `market_trigger_dispatch`（派发记录）和"AUTO 值班"这一角色在 UI 里没有落点。
- 建议：新增 AUTO 自有页面，例如"调度队列（Dispatch Queue）"，以 dispatchKey 为主键：
  - 状态：QUEUED / DISPATCHING / DISPATCHED / AWAITING_REVIEW / REJECTED / SKIPPED / DUPLICATE / CANCELLED；
  - 字段：attempts、last_error、租约；
  - 调度器健康：SCHEDULER_DOWN 心跳、调度延迟 p95、MISSED_SCHEDULE；
  - 跨订阅的配额/告警汇总（队列深度 >0.8×上限、无容量拒绝率 >5% 等，§5.2）；
  - 详情路由用 `/automation/dispatches/:dispatchKey`，有 taskId 时深链 RUN-02。
  - 补充"AUTO 值班"角色及其权限。

**H-3　复核模型与运行状态机不一致【v2 修订：定性改为"架构冲突 + 内部不一致"，严重度保持高】**
- 出处：04 §7、§8；05 §7；原型 wizStep5、EVT-0001 数据。依据：v3.2 §5.7 Event 线（执行 → PDP/PEP → 人工复核 → 生效）；终止契约 §3.2（`RUNNING→AWAITING_REVIEW`）；M-06 / OQ-33（Human 批准，"复核后才生效"）；与之冲突的调度契约 §2（复核通过后转 RUNNING）；v3.1 §3.6.1 基础状态机。
- v1 的判断是"pd-auto 混淆了执行前闸门和结果复核"。读完 v3.2 后修正如下：架构层本身有两种说法，而 Human 批准的口径和 v3.2 都指向"执行后、生效前复核"。pd-auto 原型的主线正好是这一种，所以不是理解偏差。仍然判为"高"，因为状态机还不能交付实现。
- 建议：
  1. 以"结果复核后生效（PEP 阻断副作用）"为主线。删除 `DISPATCHING→AWAITING_REVIEW` 边，或者明确标为"若 Architect 引入执行前闸门再启用"。
  2. "复核不占执行槽位"Human 没有批准，改为待定，或者删掉。
  3. 复核通过后去"生效 → 投递中 / 投递成功 / 投递失败"，不笼统写 COMPLETED（见 N-3）。
  4. 拆成两张图：派发记录状态机（AUTO）和 TaskRun 状态机（RUN 投影，以 v3.1 §3.6.1 为底，见 N-2）。
  5. 补齐 `TERMINATION_REQUESTED`、`TERMINATED`、`TERMINATED_UNCERTAIN`、`CANCELLED`、`TIMEOUT_PARTIAL`、死信（以终止契约为准；v3.2 §5.7 只是摘要）。
  6. 请 Architect 修订调度契约 §2，或者在契约里用 reviewPolicy 区分两种模式（§2.3 C-3）。

**H-4　订阅向导缺输出目标配置和 Listing 选择**
- 出处：02 §2（6 步无输出目标）；05 §3.2；原型 wizStep2 只有"输出 schema"，wizStep6 的 proposal 里 `outputTarget` 是写死的。依据：订阅契约 §3.1 outputTarget、§5 审批载荷、§8 输出契约；PDP 依据"riskProfile + 动作 + 输出目标"（§5）；business-flow §10.3 E1。
- 问题：输出目标既是审批载荷、PDP 风险输入，也决定复核是否触发，但向导里无处配置；同时也没有选择 Listing / EVENT 版本的入口。
- 建议：
  - 增加"输出"步骤：type 单选 `SESSION_ARTIFACT | WEBHOOK | KB_WRITE | REVIEW_QUEUE`、config、requireCompleted、requireReviewed；KB_WRITE 标"需二次授权"；风险预览随输出类型联动。
  - 增加入口规则：只能从 Listing 详情（EVENT 修订）进入，或在第 1 步选择 EVENT 修订。
  - 若订阅迁入 MKT，把以上要求作为对 MKT-10 的对齐项。
  - 原型数据中的 `NOTIFICATION`、`SESSION_ARTIFACT + WEBHOOK` 组合不在契约枚举内（原型 L559/L581），需改为契约枚举，或提请 Architect 扩展为多目标。

### 8.2 中

**M-1　开放问题与评审卡已过期**
- 出处：09 决策项总览；08 §4 Q7。依据：`OQ-closure-and-parallel-plan.md` §1 A 类（OQ-32/34 已关闭）、§2（OQ-30/33 Human 已批准）、§5（OQ-A05 已决策归 FLT）；`decision-log.md` §J。
- 问题：OQ-A01（=OQ-34）、OQ-A07（=OQ-32）已关闭；OQ-A02 / OQ-A06 的主体（OQ-33 / OQ-30）已批准；OQ-A05 已决策。09 仍全部标为 PENDING，08 Q7 还在让 Human 重复决策。
- 建议：
  - 把已关闭项改为 CLOSED，注明决策编号。
  - 只保留残余细节：升级对象和 SLA 计时起点、超时后能否继续决策、补偿责任人与 SLA。
  - 08 删掉 Q7，Q1 改为"嵌入方式确认"。
  - 【v2 补充】OQ-A09（导出权限）已有 v3.1 §8.5 依据（原文访问、批量导出需要独立权限并再记审计）；OQ-A10（保留期）已有 v3.1 §11.6 依据（天数按数据分类配置，不硬编码）。可以改为"按 v3.1 执行，残余为具体配置值"。

**M-2　权限与 Action 模型冲突**
- 出处：01 §6；05 §9；06 §4；04 §5.4。依据：pd-run IA L103–104（`run.review.read/decide`）；OQ-SEC-02；D3。
- 问题：
  - 复核用 `mkt.automation.review`，RUN 用 `run.review.decide`；
  - `mkt.automation.approve` 与"在 AUTO 页审批"冲突；
  - 角色缺"AUTO 值班"，平台运维同时拥有池配置和终止权限，与 D3 的职责分离不符；
  - 订阅负责人能停用整个订阅（终止全部运行），却不能终止单条运行，逻辑不一致；
  - 运行/复核读取失败的错误码用 `MKT_RUNS_UNAVAILABLE` / `MKT_REVIEWS_UNAVAILABLE`，但数据权威在 RUN。
- 建议：与 SEC（T4-CGATE 注册表）和 RUN 统一 Action 命名；审批只做跳转；按 D3 重排角色矩阵；明确订阅负责人是否有单条终止权。

**M-3　缺少重试、死信重放、排队取消操作**
- 出处：02 §6/§7；05 §6；原型。依据：订阅契约 §9 死信段；v3.2 L94（retry API）、L115（P18 范围）；订阅契约 §4 pauseMode。
- 问题：没有"重试（生成新 TaskRun）""死信重放（授权 + 审计）""死信详情"；05 §6 允许"终止排队项"，但契约里排队记录没有 taskId，也没有对应 API；暂停只有 DRAIN。
- 建议：
  - 在派发队列页（H-2）提供"取消排队 / 重放死信 / 重试"，并写明幂等（新 dispatchKey 或新 TaskRun）和审计要求。
  - 暂停弹窗提供 DRAIN / CANCEL_QUEUED 二选一。
  - 与 RUN 确认死信、重试的 Owner（pd-run 有"死信"标签和"死信处置"弹窗）。
  - 【v2 补充】v3.2 §6.7 把 retry 放在"调度"API 分组，倾向 AUTO 提供重试和重放入口，RUN 记录新 TaskRun。v3.1 §9.3 还要求重试时"让用户选择已批准的版本策略"，这一点需要加进重试弹窗。

**M-4　手动触发（M03）缺少契约依据，幂等语义不清**
- 出处：01 §3 M03；02 §10 M03（弹窗里预先只读显示 dispatchKey）；06 §3 A-07。依据：订阅契约 §3.2 去重 bucket、§10 A-07（外部系统 API 触发）。
- 问题：
  - 契约里没有"控制台手动触发"。
  - 对 SCHEDULE 型订阅，手动触发的 bucket 未定义。如果 dispatchKey 在点击前就固定，第二次手动运行会永远返回 DUPLICATE。
  - 手动触发是否计入配额、是否要单独审计/权限，都没有说明。
- 建议：提给 Architect，定义手动触发的 bucket（如调用方幂等键 + 操作人）、配额口径、审计事件。界面上改为"输入/生成幂等键 → 提交后返回 dispatchKey"。

**M-5　池容量口径和池状态语义**
- 出处：02 §4（"总槽位/占用 72·39%""队列合计 16"）；02 §5 成员表"操作（暂停）"；06 §5.4（ACTIVE→PAUSED→DRAINING→CLOSED）。依据：D5（跨池不可相加）；`d5-pool-candidate-contract.md` §8；pd-flt `open-questions.md` OQ-FLT-03（DRAINING 语义仍 OPEN）。
- 问题：跨池汇总槽位违反 D5；PAUSED 与 DRAINING 的语义几乎相同（契约本身就有歧义，`execution-pool-and-dsh-registration.md` L67）。
- 建议：如保留任何池视图，只显示"本池成员可供并发"并标注"跨池不可相加"；去掉资源暂停操作；PAUSED/DRAINING 语义交 FLT/Architect 定义后再引用。

**M-6　缺模块级 Product Brief / Business Flow / Functional Spec / 系统定位文档**
- 出处：README §1 交付清单。依据：`docs/collaboration/06-DESIGN-COLLABORATION.md` §4 阶段二"必须输出：Product Brief、Business Flow、Functional Specification、IA、Wireframe、High-fidelity UI、Interactive Prototype、Interaction Specification、UI State Matrix、Design Handoff"；对照 pd-sec 有 `10-system-position-and-design-rationale.md` / `11-business-flows.md`，pd-flt 有 `integration-context.md` / `functional-points.md`。
- 问题：缺前三项，也没有系统位置说明。这正是 H-1 / B1 漂移的根因。
- 建议：补一份"系统位置 + 上下游 + 核心流程 + 功能点清单"，引用 `business-flow.md` §10.3 和 `product-mode-integration.md`。

**M-7　原型保真度低于文档描述**
- 出处：05 §3.1/§3.2 描述了 cron 合法性、至少 1 条 required 映射、输出 schema 必填等校验；原型 `wizNext` 只校验去重键和 maxConcurrency 两项（原型 L1550–1551）。
- 问题：步骤 6 的"6/6 通过"是静态文本；`submitWizard` 不创建新订阅，只跳到已有的待审批订阅；proposal 是写死的。
- 建议：在 README/08 中如实标注"向导校验和提交为示意"，或补齐校验逻辑，避免评审时误判交互已经完整。

### 8.3 低

| # | 问题 | 出处 | 建议 |
|---|---|---|---|
| L-1 | 字号过小：表头 8.8px、统计标签 9px、正文 10.5px | 03 §3 L330–331；06 §7 | 表头/标签 ≥12px、正文 ≥13px，按控制台规范复核（REQ-UI-006 可访问性） |
| L-2 | 截图复现参数写错：`?shot=pool-list`，原型预设是 `pools-list` | 04 §10 S-DRAIN 行 | 更正（其余引用经核对均存在于原型 SHOT_PRESETS 的 49 个预设中） |
| L-3 | 原型全局导航只有 6 项，缺"评估与运营""治理中心"，与 REQ-UI-001 的七工作区不一致【v2 补充：v3.1 §9.1 七工作区不含"Agent 市场"，v3.2 未指定 P15～P22 落位】 | 01 §2 导航树；原型侧栏 | 与全局 IA（v2 IA）对齐，或注明为原型简化 |
| L-4 | 错误码/原因码与契约不一致：`SUB_TRIGGER_DISABLED` 不在契约中（契约为 `SUB_TRIGGER_REJECTED`）；排除原因用 `CAPACITY_FULL` 等，D5 已改为 `CAND_*` | 05 §11；原型调度卡 | 对齐最新契约，或列入 06 §10 待确认 |
| L-5 | 订阅状态图缺 `PAUSED→EXPIRED`，REJECTED/SUPERSEDED 没有终止边（下方表格有） | 04 §6 | 与订阅契约 §4 状态图对齐 |
| L-6 | 统计口径"排队 1"，行内却显示"第 3 位"，易误读 | 02 §6 | 注明"位次为池内全局位次" |

### 8.4 证据抽查结果（通过）

- `evidence/screenshot-manifest.csv` 44 行，与 `assets/` 44 张图一一对应，SHA256 44/44 一致，没有清单外文件。
- `prototype/auto-console.html`、`capture-screenshots.ps1`、`screenshot-manifest.csv` 三份文件的 SHA256 与 07 §7 记录一致。
- 原型自检确有 17 个测试项；文档中引用的 `?shot=` 除 L-2 外都存在。
- 在评审方机器上抽查渲染了 `subs-list`、`run-decision`：布局与 03 描述一致，调度决策卡的候选/排除原因/评分清晰。
- 未核验：README §6 的链接检查结果（`checkedLinks=1618 broken=0`）没有重跑，因为评审为只读，不在用户电脑上执行脚本。

---

## 9. 需要用户/产品确认的问题

1. **AUTO 的 UI 定位**：AUTO 是否保留独立页面？建议只保留"调度队列/调度器健康"，其余以组件形式嵌入 MKT/RUN/FLT。还是完全不设独立入口？
2. **订阅页面权威**：以 pd-mkt 的 MKT-09/10/11 为准、AUTO 提供调度/配额子区，是否同意？两套向导的步骤顺序以哪套为准？
3. **复核时点**【v2 修订】：按 Human 已批准的 M-06/OQ-33 和 v3.2 §5.7，主口径是"结果生效前复核"。待确认的只剩两点：是否另外需要执行前闸门（调度契约 §2）；复核期间是否占槽位。这两点交 Architect 修订契约。
4. **手动触发**：控制台是否允许手动触发？谁有权限？是否计入配额？幂等键怎么定？
5. **停用时的待复核结果**（OQ-A03）：停用是否同时关闭待复核？是否需要"异步停用"？
6. **P0 优先级准入**（OQ-A04）：一期是否开放？审批人是谁？
7. **重试 / 死信重放 / 取消排队的 Owner**：AUTO（派发层）还是 RUN（执行层）？【v2 补充：v3.2 §6.7 倾向 AUTO 提供入口】
8. **"AUTO 值班"角色**（D3）：具体人员和权限范围，与平台运维的边界。
9. 以下属于系统级依据缺失，需要 Architect/Manager 补：手动触发契约；派发记录的读 API（现有 S-01/A-08 只有以 taskId 为主键的运行接口）；池 PAUSED vs DRAINING 语义（OQ-FLT-03）。
10. 【v2 新增】P16 订阅页面的归属请在 OQ-closure 补一条明确决策（v3.2 §4.6 的"MKT/AUTO"与 functional-spec、T4 的口径需要统一）。
11. 【v2 新增】请 Architect 同步技术方案 §1.3 集成图、v3.2 §3.10 / §6.7 与 D1 和契约路径的一致性（N-5）。

---

---

## 附录 A：读过的文件（v2 更新）

**v2 新增，全文分段阅读**（从用户电脑只读导出到评审方机器后分段阅读）：
| 文档 | 用户电脑上的实际路径 | 规模 | 阅读情况 |
|---|---|---|---|
| 核心方案 v3.1 | `E:\work\deepseek harness\docs\architecture\企业Agent平台详细方案设计-v3.1.md` | 1963 行 / 约 5.9 万字 | **全文**（§0～§19） |
| 技术方案 v1.2 | `E:\work\deepseek harness\docs\architecture\技术方案.md` | 299 行 | **全文**（§1～§8） |
| 整体方案设计 v3.2（增量） | `E:\work\deepseek harness\docs\architecture\企业Agent平台详细方案设计-v3.2.md` | 149 行 | **全文**（§0～§9） |

**v2 补充检索**：`functional-spec.md`（P16 / MKT-F20）、`REQ-UI-console.md`（REQ-UI-002）、`architect/module-impact-plans/ui.md`（P16）、`architect/contract-rework/execution-pool-owner-fix.md`（T4-MKT 范围）。

**v1 已读文件**：见 v1 报告附录 A（pd-auto 全部文件、ADR-0007/0008/0012、Architect 契约、决策记录、相邻 PD 包等），v2 没有重复列出。v1 附录中"v3.1、技术方案未读"这两项，v2 已经补齐。仍未细读的有：v2 `information-architecture.md`（全局 IA）、`product-brief.md`。


