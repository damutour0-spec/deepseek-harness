# AUTO 模块评审对拍板清单（A–G）的意见

- 回应对象：`/workspace/EAAGP-004-v2/decisions/decision-list-from-user.md`（2026-11-12 13:49）
- 评审角色：AUTO 模块评审（对应报告：`/workspace/review/pd-auto-design-review-v2.md`）
- 日期：2026-11-12（UTC+8）
- 冲突时以谁为准：沿用 v2 报告 §2.2，从高到低为：
  1. Human/Lead 已批准的决策（`decision-log.md`、`OQ-closure-and-parallel-plan.md`）
  2. 带日期的勘误（技术方案 §8）
  3. ADR 和 v3.2 增量
  4. Architect 契约（proposed，包括 contract-rework）
  5. v3.1 基线（未被改写的章节）
- 文件简称：
  - 订阅契约 = `architect/automation-subscription-contract.md`
  - 调度契约 = `architect/scheduling-and-capacity.md`
  - 终止契约 = `architect/immediate-termination.md`
  - 状态机返工 = `architect/contract-rework/grant-subscription-state-machine.md`（只在用户电脑上，box 上没有这份；内容来自之前的只读导出）
  - v3.1 / v3.2 = `docs/architecture/企业Agent平台详细方案设计-v3.1.md` / `-v3.2.md`

## 汇总表

| 组/条目 | 结论 | 一句话理由 |
|---|---|---|
| A1 授权/审批页归 SEC | 订阅审批（MKT-11）**同意**；06/08/12 **无意见** | OQ-SEC-02 已定审批归 SEC；AUTO 只消费订阅的 ACTIVE 状态，不关心审批页落在哪里 |
| A2 订阅页：MKT 申请/详情 + AUTO 调度/配额子区 | **同意（附限定）** | 和 functional-spec MKT-F20、T4-MKT 一致；但调度/配额参数属于审批载荷（AS-INV-03），AUTO 子区只能只读展示参数和运行态，修改必须走 MKT 的新 revision 流程 |
| A3 P14 市场审计 | **无意见** | 与 AUTO 无关 |
| A4 AUTO 只保留调度队列 / 调度器健康 | **同意（明确页面范围）** | 与 v2 报告 H-2 一致；独立页面还应承接取消排队、死信重放、重试入口（G3），落在运行中心 |
| A5 Lease 权威 | **无意见** | 与 AUTO 无关（v3.2 §4.6 lease 归 RUN/DELIV） |
| A6 P18/P19 → RUN | **同意** | OQ-PDRUN-01 已定；v3.1 §9.1 运行中心承载 Task/TaskRun |
| B1 Session 申请入口 | **无意见** | Session 线，与 AUTO 无关 |
| B2 多岗位会话归属 | **无意见** | Session 线，与 AUTO 无关 |
| C1 审批通过 ≠ 生效（effectiveState） | **同意** | 状态机返工 §0/§3：订阅只有在回执 ACTIVE 后才进入 ACTIVE；调度器只对 `status=ACTIVE` 的订阅派发 |
| C2 结果生效前复核，不加执行前闸门 | **同意（附两项补充）** | 与 M-06/OQ-33、v3.2 §5.7、终止契约 §3.2 一致；需要同步修订调度契约 §2 和订阅契约 §6，并定下复核期间是否占槽位 |
| C3 完整终止状态链 | **同意** | 终止契约 §3/§4；AUTO 侧另需派发记录的 CANCELLED 和 TERMINATED_UNCERTAIN 映射 |
| D1 默认安全点 SP1 | **同意（附说明）** | Human 已批准的 OQ-30 A"当前工具调用完成后停止新调用"就是 SP1；工具声明的更强级别和超出宽限期升级到 SP3 仍按终止契约 §4.2 |
| D2 人工终止一期固定 SP1 | **同意** | 与 D1 一致，避免一期多一套选择逻辑；"固定"只是不让用户选，不屏蔽 §4.2 的强制升级 |
| D3 停用订阅时待复核运行"暂停待复核、不自动拒绝" | **修改** | 停用后再允许复核通过会在已撤销的授权下产生新副作用，违反 M-07/AS-INV-07 和 v3.1 §3.8.2；改为终态"终止·未生效"（不标成驳回），保留结果只读，人工可转会话处理 |
| E1 Listing 下架后 ACTIVE 订阅继续运行 | **同意（附 AUTO 规则）** | 终止契约 §2"Listing 下架：不自动终止"；functional-spec L99"已完成审批按事实继续，新申请拒绝"；编辑订阅等同新申请，应拒绝 |
| E2 编辑期间旧 revision 继续、驳回回旧 | **同意（附调度补充）** | 状态机返工 A-T12：新版本生效时旧订阅才停止调度；切换点需要防止同一调度时点重复派发 |
| F1 列表 200 空 vs 403 | **无意见** | DSH 门禁，与 AUTO 无关 |
| F2 会话启动接口 | **无意见** | Session 线，与 AUTO 无关 |
| G1 手动触发一期不开放 | **同意** | 契约里没有手动触发（v2 报告 M-4）；OQ-32 一期只有 SCHEDULE + API |
| G2 P0 一期不开放 | **同意（附实现说明）** | 调度契约 §3"P0 仅限安全/生产关键自动化，需审批"；Manager 关闭 OQ-34 时没有纳入 P0 插队；字段保留，一期校验拒绝 P0 |
| G3 重试/死信重放/取消排队归 AUTO | **同意（明确与 RUN 的分界）** | v3.2 §6.7 retry 在调度 API 分组；排队和死信是派发层对象（调度契约 §3）；新 TaskRun 的事实仍由 RUN 记录 |
| G4 AUTO 值班人员/权限 | **同意（待用户定人，附权限草案）** | D3 只定了职责分离，没有任何文档写具体人员 |
| G5 Event 适用能力裁剪；需要业务负责人字段 | **修改（细化）** | 裁剪同意（M-02/OQ-35），但订阅契约目前没有裁剪字段，需要补；负责人字段建议用"组织岗位 + 负责人用户"，不用自由文本的"部门" |
| G6 不设独立"成功"标签 | **同意** | Event 的"完成 / 已复核 / 已投递"是不同事实（v3.1 §3.8.2、§5.4），一个"成功"标签会混淆 |

---

## A. 页面归属

### A1 MKT-06/08/11/12 → SEC，MKT 只读 + 深链
- **结论：MKT-11 订阅审批同意；MKT-06/08/12 无意见。**
- 依据：`OQ-closure-and-parallel-plan.md` §6 OQ-SEC-02（审批归 SEC，MKT 只保留申请向导和"我的申请"）；订阅契约 §5（审批 kind `market-automation-subscribe` 由 SEC 处理）。
- AUTO 角度：
  - 调度器只关心订阅的 `status` / `activation_state`（见 C1），不依赖审批页面放在哪里。
  - pd-auto 里的"审批通过（演示）"按钮（v2 报告 B5）应删除，改为跳转到 SEC。

### A2 订阅页面权威：MKT 申请/详情，AUTO 调度/配额子区
- **结论：同意，附一条限定。**
- 依据：
  - functional-spec MKT-F20（P16 归 MKT）；
  - owner-fix 的 T4-MKT 范围（`market_subscription`、`/automation-subscriptions*`）；
  - v3.2 §4.6 `automation_subscription` 归属为 MKT/AUTO；
  - v2 报告 §2.3 C-2。
- 限定：子区里的"调度/配额"分两类，区别对待。
  - **审批参数**：poolSelector、dispatchPolicy、quotas、failurePolicy、reviewPolicy 都在审批载荷里（订阅契约 §5 proposal），修改即新 revision、需要重新审批（AS-INV-03）。所以 AUTO 子区**只读展示**这些参数，"修改"按钮跳到 MKT 向导生成新 revision，不能在 AUTO 子区直接编辑。
  - **运行态**：配额使用量、队列深度、最近派发和调度决策、告警，由 AUTO 提供，可以实时刷新。
  - 订阅向导只保留 MKT-10 一套，并补上输出目标和 Listing 选择（v2 报告 H-4）。

### A3 P14 市场审计
- **结论：无意见。**

### A4 AUTO 是否保留独立页面
- **结论：同意，并明确页面范围。**
- 依据：v2 报告 H-2；技术方案 §1.3（Scheduler 是独立服务）；v3.2 §3.10、§6.7；调度契约 §3（`market_trigger_dispatch`）、§5.2；D3"调度 = AUTO 值班"。
- 建议的独立页面范围，落在运行中心，与 OQ-PDRUN-01、v3.1 §9.1 一致：
  1. **调度队列**：以 `dispatchKey` 为主键，包含 QUEUED / DISPATCHING / DISPATCHED / AWAITING_REVIEW / REJECTED / SKIPPED / DUPLICATE / CANCELLED。这些是没有 Task 的派发记录，只能在这里落点（v2 报告 B3）。
  2. **调度器健康**：心跳、调度延迟 p95、错过的调度、跨订阅的配额和队列告警（调度契约 §5.2）。
  3. **操作入口**：取消排队、死信重放、重试（见 G3），都需要授权和审计。
- 嵌入到其他模块的组件：
  - 调度决策卡 → RUN-02 运行详情；
  - 调度运行态子区 → MKT-11 订阅详情；
  - 池使用情况只读引用 → 深链 FLT（D1/D2）。

### A5 Lease 权威
- **结论：无意见。**

### A6 P18/P19 → RUN，AUTO 改深链
- **结论：同意。**
- 依据：OQ-PDRUN-01（OQ-closure §5）；v3.1 §9.1 运行中心 = Node/Instance/Assignment/Task/TaskRun/台账；订阅契约 AS-INV-08（RUN 是执行事实权威）。

---

## B. Session 申请入口

### B1、B2
- **结论：无意见。** 都是 Session 线（UsageGrant / DELIV），不涉及 AUTO 调度。

---

## C. 状态模型

### C1 审批通过 ≠ 生效（effectiveState）
- **结论：同意。**
- 依据：状态机返工 §0（审批通过只把 `activation_state` 置为 `ACTIVATION_PENDING`，只有 MKT 回执才能置 `status=ACTIVE`）、§3 A-T4（回执 ACTIVE 时做池/版本/配额二次校验）、§7（`effectiveState` 由服务端计算）。
- AUTO 角度的落地要求：
  - 调度器**只对 `status=ACTIVE` 的订阅生成派发**；`ACTIVATION_PENDING`、`ACTIVATION_FAILED`、`PAUSED` 一律不派发。
  - A-T4 的"池可用"二次校验调用 FLT 候选接口（D1），失败码 `EVT_POOL_NOT_FOUND` 等要能在 AUTO 调度队列和订阅详情中看到。
- 注：状态机返工仍是 proposed，未经 Human/Manager 批准（该文件抬头说明）；本条同意的是方向。

### C2 AWAITING_REVIEW 位置：结果生效前复核，不加执行前闸门
- **结论：同意，附两项补充。**
- 依据：
  - Human 已批准的 OQ-33 A"人工复核后才生效"（OQ-closure §2）和 M-06；
  - v3.2 §5.7 Event 线（执行 → PDP/PEP → 人工复核 → 生效）；
  - 终止契约 §3.2（`RUNNING→AWAITING_REVIEW`）；
  - v2 报告 §2.3 C-3。
- 补充 1：**同步修订契约里的执行前闸门表述。** 调度契约 §2 关键点写的是"复核通过后由调度器触发 RUNNING"，订阅契约 §6 写的是"创建 Task/TaskRun 状态 AWAITING_REVIEW……复核通过后转 RUNNING"。两处都与本决策冲突，需要 Architect 改掉，否则 AUTO 实现会按契约做成执行前闸门。
- 补充 2：**复核期间是否占执行槽位，需要一并定下。** Human 只批准了"生效前复核"，没有批准槽位口径（调度契约 §9 的 OQ-33 写的是建议）。AUTO 建议：
  - 进入 AUTO 待复核时，执行已结束（或副作用动作被 PEP 挂起并 checkpoint），**释放资源槽位**，不再计入调度契约 §5.1 的"运行中"；
  - 待复核数量计入订阅配额或单独设上限并告警，防止复核积压无限堆积；
  - 复核通过后，按审批绑定的 payloadHash 执行被挂起的动作和投递（v3.1 §3.8.2"批准只对同一参数……有效一次"）。
  - 如果 Architect 认为副作用必须在原执行上下文中原地恢复，那么待复核会继续占槽位，需要改为"占槽位 + 复核 SLA 超时释放"。
  - 本条是 AUTO 的建议，文档里没有定论。

### C3 终止过程态：完整状态链
- **结论：同意。**
- 依据：终止契约 §3（Session/TaskRun 终止状态机）、§4.2（SP3 → `TERMINATED_UNCERTAIN`）、§5（partial）；ADR-0012；v2 报告 H-3 第 5 点。
- AUTO 角度：终止只作用于已有 TaskRun。还在派发层（QUEUED / DISPATCHING）的记录，在订阅停止或撤销时转为 **CANCELLED**（调度契约 §7 `EVT_SUBSCRIPTION_STOPPED`），不进入终止链。两类对象的状态要分开展示（v2 报告 H-3 第 4 点拆图）。

---

## D. 终止/撤权语义

### D1 默认安全点 SP1 还是 SP2
- **结论：同意 SP1，附说明。**
- 依据：
  - Human 已批准的 OQ-30 A"当前工具调用完成后停止新调用；外部副作用补偿"（OQ-closure §2 第 3 项），这正是 `SP1_AFTER_CURRENT_TOOL`；
  - 终止契约 §4.2 表"SP1 = 默认（LOW/MEDIUM 风险）"。
- 说明，按终止契约 §4.2 的规则：
  - SP1 是**默认值**，不是上限。工具在 ToolRegistry 声明了更强的 `terminationPolicy`（例如可取消的长耗时工具 SP2）时，运行时不得选更弱的级别。只读或无副作用的运行可以直接 SP0。
  - 超出 `terminationGraceMs`（默认 10s）时自动升级到 SP3，结果为 `TERMINATED_PARTIAL` 或 `TERMINATED_UNCERTAIN`。

### D2 人工终止是否允许选安全点
- **结论：同意，一期不允许，固定 SP1。**
- 依据：同 D1。终止契约 §2 把人工终止列为与其他触发源同等的立即终止。
- 说明："固定"是指不给用户选择项，D1 说明里的工具声明强制级别和宽限期升级仍然生效。AUTO 侧的"取消排队"不属于终止，见 C3。

### D3 停用订阅时 AWAITING_REVIEW 运行如何处置
- **结论：修改。**
- 用户推荐："暂停待复核，不自动拒绝"。
- **替代方案：**
  1. 订阅 **STOPPED / EXPIRED** 时，该订阅下所有 `AWAITING_REVIEW` 运行转为终态"**终止·未生效**"：结果不生效、不投递，复核任务关闭，原因码为"订阅已停用"。不要标成 REJECTED，以免和"复核人驳回"混淆；也不要标 partial，因为执行本身已经完成，只是不生效。
  2. 结果和证据**只读保留**，可审计、可查看。
  3. 业务确实需要这份结果时，由复核人手动"转会话"，在有效的 Session 授权下重新处理（沿用订阅契约 §3.1 `reviewPolicy.onReject=TO_SESSION` 的路径）。不能在原订阅下补批。
  4. 订阅只是 **PAUSED**（暂停）时，待复核**照常复核**。暂停只停止新建 Task（订阅契约 §4），不撤销授权。
- 理由：
  - M-07 和 AS-INV-07：停用 = 新任务拒绝 + 运行中立即终止；停用的本意是"不再产生新的自动化结果"。
  - 如果待复核结果在停用后仍可被批准生效，就会在已撤销的使用权下产生新的外部副作用。v3.1 §3.8.2 明确"参数变化、任务取消、审批过期或策略撤销后不得执行"。
  - "暂停待复核"会让复核项无限期悬挂，pd-auto 09 OQ-A03 的备选 B 已经指出了这个问题。
  - 本替代方案与 pd-auto 09 OQ-A03 的推荐方案方向一致，只是不标 partial。
- 如果业务坚持"先完成当前复核再停用"，可以由 Human 另定"异步停用"：先进入 PAUSED，复核清空后再转 STOPPED。但这不应作为默认行为，且需要 Architect 补状态。

---

## E. 版本/升级

### E1 Listing 下架后已 ACTIVE 订阅
- **结论：同意，继续运行，只禁止新申请。附 AUTO 规则。**
- 依据：
  - 终止契约 §2 触发源表"Listing 下架：**不自动终止**已签发授权；可人工撤销"；
  - functional-spec L99"条目下架时……已完成审批/安装按事实继续；新申请拒绝 `MKT_LISTING_UNLISTED`"；
  - functional-spec PR-10（下架不删除历史运行）。
- AUTO 规则：
  - 调度器**不在派发时检查 Listing 是否可见**，只校验订阅绑定的 Release/digest 仍然有效（AS-INV-01、v3.1 §3.6.2 第 2 步"Release CANARY/ACTIVE"）。
  - 下架后**修改订阅**会产生新 revision，要重新审批，等同新申请，应以 `MKT_LISTING_UNLISTED` 拒绝。订阅只能保持原样运行、暂停、恢复或停用。
  - 从 PAUSED 恢复时，状态机返工 A-T9 要求"审批仍 APPROVED；版本未变；池可用"。下架不影响这三项，所以允许恢复。
  - 如果下架的原因是安全问题，应走显式撤销或停用（触发立即终止），不要靠下架。

### E2 编辑 ACTIVE 订阅期间旧 revision 是否继续；驳回是否回旧
- **结论：同意，旧 revision 继续，驳回后保持旧。附调度补充。**
- 依据：
  - 状态机返工 §3 A-T12 和订阅契约 §4：`ACTIVE → SUPERSEDED` 只发生在"新版本订阅生效"时，并且"旧订阅停止调度"。所以新 revision 审批期间旧的保持 ACTIVE；新版本被驳回时旧订阅没有任何流转，自然保持。
  - AS-INV-03 的"旧审批失效"应理解为"旧审批不能覆盖新参数"，不是"旧 revision 停止"。建议 Architect 在订阅契约 A-04 的说明里把这层意思写明，避免歧义。
- 调度补充：
  1. **派发和运行固定 revision**：每条派发记录和每个 TaskRun 记录生成时的 `subscription_revision_id`。切换后，已在运行的旧 revision 任务按旧参数跑完。SUPERSEDED 不是 STOPPED，不触发终止。已排队的旧 revision 记录按旧参数在 TTL 内派发，不静默换成新参数（AS-INV-01"禁止静默替换"）。
  2. **切换点防重复**：订阅契约 §3.2 的 `dispatchKey = digest({subscriptionId, triggerType, dedupKey, bucket})` 含 subscriptionId。如果新版本使用新的 subscriptionId，同一个调度时点可能在新旧两个订阅下各派发一次。建议 dispatchKey 改用订阅的**稳定谱系 ID**（跨 revision 不变），或规定切换只在 bucket 边界生效。这需要 Architect 确认，现有契约没有覆盖。

---

## F. DSH 门禁/会话入口

### F1、F2
- **结论：无意见。** 属于 DSH 门禁和 Session 启动（DELIV），不涉及 AUTO。

---

## G. 其他产品决策

### G1 控制台手动触发
- **结论：同意，一期不开放，列为 P1。**
- 依据：
  - 订阅契约 §3.2 只定义了 SCHEDULE / API / MONITOR_EVENT / DATA_ARRIVAL，没有"控制台手动触发"；
  - OQ-32（OQ-closure §1 A 类）一期只有 SCHEDULE + API；
  - v2 报告 M-4：手动触发的 bucket、配额、审计都没有定义。
- 说明：一期如有临时补跑需要，可以用 API 触发（调用方提供 `idempotencyKey`，契约 §3.2）。P1 开放前，需要 Architect 先定手动触发的 bucket、是否计入配额、权限和审计事件。

### G2 P0 优先级准入（OQ-A04）
- **结论：同意，一期不开放，列为 P1。**
- 依据：
  - 调度契约 §3"P0 仅限安全/生产关键自动化，需审批通过"、§5.1"P0 可在队列中插队"；
  - Manager 关闭 OQ-34 时（OQ-closure §1 A 类）只定了"排队 + 告警 + TTL 拒绝；一期不自动扩缩容"，**没有纳入 P0 插队**。
- 实现说明：
  - `dispatchPolicy.priority` 字段和排序 `(priority, fire_at, dispatch_key)` 保留；
  - 一期提交时 P0 校验拒绝并给出明确错误码（具体码待 Architect 定，契约里目前没有）；
  - 向导只提供 P1～P3。

### G3 重试 / 死信重放 / 取消排队的 Owner
- **结论：同意，由 AUTO（派发层）负责。明确与 RUN 的分界如下。**
- 依据：
  - v3.2 §6.7 的"调度"API 分组含 `POST /automation/tasks/{id}/retry`；
  - 调度契约 §3：排队、取消是 `market_trigger_dispatch` 的状态；
  - 订阅契约 §9：TaskRun FAILED 时重试"新 TaskRun，新幂等键"；死信"不自动重放，需人工重放动作（授权 + 审计）"；
  - v3.1 §3.6.1"failed →（人工重试）新 TaskRun"；v3.1 §11.1"死信重放必须保留原 eventId 和审计"。
- 分界：

| 动作 | 入口与 Owner | 结果 |
|---|---|---|
| 取消排队 | AUTO 调度队列 | 派发记录转为 CANCELLED，没有 TaskRun |
| 重试 | AUTO 发起，生成新派发记录并关联父 dispatchKey | RUN 建新 TaskRun；原 TaskRun 和证据不变（v3.1 AC-21） |
| 死信重放 | AUTO 死信视图 | 保留原 dispatchKey/eventId 关联，新派发带审计 |

- 补充：
  - 重试和重放使用订阅**当前 ACTIVE revision**。订阅不在 ACTIVE 时拒绝。
  - 是否允许按旧 revision 重放，需要明确告知操作者（对应 v3.1 §9.3"重试……让用户选择已批准的版本策略"）。建议一期只允许当前 ACTIVE revision。
  - RUN 页上的"死信"标签和处置弹窗（pd-run）改为只读加深链到 AUTO。

### G4 AUTO 值班角色的人员和权限
- **结论：同意，人员待用户定。附权限草案供参考。**
- 依据：D3"配置 = 平台运维，调度 = AUTO 值班"（OQ-closure §7）。已读文档里**没有**任何关于具体人员的依据。
- 权限草案（AUTO 建议，未经任何文档确认）：

| 允许 | 不允许 |
|---|---|
| 查看调度队列和调度器健康 | 池的新建、配置、DRAINING（归平台运维 / FLT） |
| 取消排队、重试、死信重放 | 订阅审批（归 SEC） |
| 临时关闭单个订阅的触发器 `trigger.enabled`（订阅契约 §4：运行期开关，需审计） | 复核决策（归复核人 / RUN） |
|  | 修改订阅参数（归 MKT revision 流程） |

### G5 Event 是否适用能力裁剪；订阅主体需要"业务负责人/部门"
- **结论：修改（细化）。**
- **能力裁剪：同意适用，但需要补契约。**
  - M-02"能力可在 RolePackage 声明范围内裁剪（只减不增）"和 OQ-35 是平台级规则。
  - 订阅契约 §3.1 目前只有 `taskTemplate.dataScopes`、`contextPolicy` 和 `poolSelector.requiredCapabilities`，**没有** UsageGrant 那样的 `allowedCapabilities ⊆ ListingRevision.capabilityManifest` 和 `capabilityDigest`（对照 `usage-grant-contract.md` GR-INV-02、§3.2 第 2 条）。
  - 建议在订阅 proposal 中补 `allowedCapabilities` 和 `capabilityDigest`，纳入 payloadHash。调度派发时，把裁剪后的能力集带入 Task，供 PEP 和 ToolGrant 校验。
- **负责人字段：同意需要，但不用自由文本"部门"。**
  - 订阅契约现在只有 `requestedBy {userId, orgPositionIds}`，即申请人，不等于长期负责人。
  - 建议新增 `owner {orgPositionId, userId}`：
    - 组织岗位来自 SEC 的企业身份同步（Human 已批准的 OQ-28 A），与 M-02 以组织岗位为主体的口径一致；
    - 用于告警路由（订阅契约 §3.1 `failurePolicy.alert`）和复核升级对象。
  - **负责人岗位失效后订阅如何处理**（暂停还是停用），终止契约 §2 只对 Grant 定义了"组织岗位停用 → 立即终止"，**对订阅没有定义**，需要 Human 另定。

### G6 "成功"标签是否设
- **结论：同意，不设独立标签，用状态筛选。**
- 依据：v3.1 §5.4"任务接受、开始、完成是不同事实"；v3.1 §3.8.2"审批通过不等于工具写成功"；订阅契约 AS-INV-09（只有已完成、已复核的结果才能投递）。
- 说明：Event 运行的"完成 / 已复核生效 / 已投递"是三个事实（v2 报告 N-3）。建议筛选项至少区分：
  - COMPLETED（未复核）
  - 已复核生效
  - 投递成功
  - 投递失败
- 不要用一个"成功"标签把它们合在一起。

---

## 附：依据来源说明
- box 上 `/workspace/EAAGP-004-v2/` 已查：
  - `decision-log.md`
  - `OQ-closure-and-parallel-plan.md`
  - `functional-spec.md`
  - `architect/automation-subscription-contract.md`
  - `architect/scheduling-and-capacity.md`
  - `architect/immediate-termination.md`
  - `architect/usage-grant-contract.md`
  - `pd-auto/09-open-questions.md`
- `architect/contract-rework/grant-subscription-state-machine.md` 不在 box 上，引用自之前从用户电脑只读导出的副本（`/workspace/review/raw/split/`）。本次没有再访问用户电脑。
- v3.1 / v3.2 / 技术方案的引用来自 v2 评审时的全文阅读。
- 找不到依据、属于 AUTO 建议的内容已在正文注明：C2 补充 2、E2 补充 2、G2 错误码、G4 权限草案、G5 负责人失效处理。
