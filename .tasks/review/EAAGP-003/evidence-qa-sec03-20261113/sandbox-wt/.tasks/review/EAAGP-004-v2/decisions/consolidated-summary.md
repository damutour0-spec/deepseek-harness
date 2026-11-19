# 四方评审对《需拍板清单》的汇总（供 li 拍板）

- 汇总日期：2026-11-12
- 输入（均已全文阅读）：`decisions/decision-list-from-user.md`、`run-response.md`（RUN）、`auto-response.md`（AUTO）、`mkt-response.md`（MKT）、`design-review-response.md`（FLT）
- 核对方式：评审方引用的 box 内文件和行号已逐条抽查；无法核对的单独标【未核实】。
- `architect/contract-rework/*`（effectiveState、A-T12 等）不在 `/workspace/EAAGP-004-v2/`，仅 AUTO 和 MKT 引用各自的副本，本文标【未核实】。v3.1/v3.2/技术方案 原文也不在包内。

---

## 1. 总体结论

**一句话**：24 条推荐中，**13 条四方无反对、可直接拍板**（其中 D2 需要按四方一致的修正措辞拍板，li 原文"固定 SP1"与终止契约冲突）；**10 条有实质修正或分歧**，其中 **D3、C2、E2 与已确认决策或契约冲突**，需要按 §3 的调和版本拍板；G4 只差定人。另外，评审方新提出 **12 个拍板项**，以及 **2 项"可直接处理"实际上涉及 Human 已批准的决策，不宜直接改**。

**更正后的总体结论表**

| 模块 | 结论 | 问题数 | 更正说明 |
|---|---|---|---|
| MKT | 有条件不通过（P0×2：页面归属、审批≠生效） | P0 2 / P1 13 / P2 22（共 37） | 已对照 `/workspace/eaagp/pd-mkt-design-review.md` L23，计数无误 |
| AUTO | **不通过（定向返工后复审）**；另有需产品确认 11 项 | 需确认 11 项（v2 §9） | li 原文写"待产品确认"，与 AUTO v2 报告 §0.1"结论仍是**不通过**（定向返工后复审）"不一致，**建议更正**；11 项计数无误 |
| RUN | 有条件通过，需修订后提交冻结 | **阻断 5（F-I2/F-B1/F-B2/F-B3/F-B4）/ 重要 16 / 建议 10** | li 原文"6 阻断"与括号内的 5 个编号矛盾，"重要 13"也不对，以 `pd-run-design-review.md` §0/§4 为准 |
| FLT（建议补入表） | 现在不能冻结 | Blocker 8 / Major 17 / Minor 9 | li 的表里没有 FLT。数字来自 `/workspace/flt-review/FLT-design-review.md` §0 L14 |

---

## 2. 总表

图例：同 = 同意；同* = 同意但附补充；改 = 修改；无 = 无意见；不 = 不同意。

| 编号 | li 推荐（简） | RUN | AUTO | MKT | FLT | 共识/分歧 | 建议拍板版本 |
|---|---|---|---|---|---|---|---|
| A1 | 授权/审批页全归 SEC，MKT 只读+深链 | 无 | 同（11）/无 | **改** | 无 | 分歧在措辞 | 见 §3.1 |
| A2 | MKT 申请/详情，AUTO 调度/配额子区 | 无 | 同*（子区只读） | **改**（同义） | 无（poolId 只引用） | 实质一致，li 原文缺"只读" | 见 §3.2 |
| A3 | 市场审计归 SEC，MKT 深链 | 无 | 无 | 同* | 无 | **可直接拍板** | 按推荐；附 MKT 回写：REQ-MKT-010、MKT-API 19/20 改由 SEC 承接，SEC P11 扩到市场事件 |
| A4 | AUTO 只留调度队列/调度器健康 | 同* | 同* | 同 | **改**（池页删除而非嵌入） | 实质一致 | 见 §3.3 |
| A5 | Lease 由 DELIV 建、RUN 只读 | 同*（与基线冲突） | 无 | 无（提示回写） | 同 | 方向一致，有文档冲突 | 见 §3.4 |
| A6 | P18/P19 归 RUN，AUTO 改深链 | 同* | 同 | 同 | 无 | **可直接拍板** | 按推荐（OQ-PDRUN-01 已定）；附：RUN 接收 AUTO 的调度决策卡、输出投递、复核超时 ESCALATE |
| B1 | 业务用户在 DSH 申请；MKT 只做发现 | 无 | 无 | **改** | 同* | 分歧在"MKT 只做发现" | 见 §3.5 |
| B2 | 启动时选岗位，绑定单一岗位 | 同 | 无 | 同* | 无 | **可直接拍板** | 按推荐；附：只有一个候选岗位时自动带入；E-01 增加 `orgPositionId`；岗位失效时走终止链 |
| C1 | 接入 effectiveState（激活四态） | 无 | 同 | 同* | 无 | **可直接拍板（方向）** | 按推荐；contract-rework 仍是 proposed【未核实】，前端只渲染服务端 effectiveState |
| C2 | 结果生效前复核，不加执行前闸门 | 同* | 同* | **改** | 无 | ⚠️与订阅契约 §6 L232 / 调度契约 §2 冲突 | 见 §3.6 |
| C3 | 按终止契约走完整状态链 | 同* | 同 | 同 | 同* | **可直接拍板** | 按推荐；附：partial 是标记不是状态；TERMINATED_UNCERTAIN 补进 TaskRun 状态图；派发层用 CANCELLED，不进终止链 |
| D1 | 默认安全点 SP1 | 同 | 同* | 同 | 同* | **可直接拍板** | "SP1 为平台默认**下限**；工具声明更强时以声明为准"（OQ-30=A；终止契约 §4.2 L115） |
| D2 | 人工终止不可选，固定 SP1 | 同* | 同* | **改** | **改** | ⚠️原文与终止契约 L115 冲突；**四方修正内容一致** | 见 §3.7（按修正版**可直接拍板**） |
| D3 | 停用时待复核运行"暂停待复核、不自动拒绝" | **不** | **改** | **改** | 无 | ⚠️与 M-07 / AS-INV-07 冲突 | 见 §3.8 |
| E1 | 下架后 ACTIVE 订阅继续，只禁新申请 | 同 | 同* | 同* | 无 | **可直接拍板** | 按推荐；附：下架后编辑订阅等同新申请，应拒绝；安全吊销不适用本条；订阅契约补下架规则 |
| E2 | 编辑期间旧 revision 继续；驳回回旧 | 同* | 同* | **改** | 无 | ⚠️与 AS-INV-03 / A-04 字面冲突 | 见 §3.9 |
| F1 | 列表 200 空 | 无 | 无 | 同* | 同* | **可直接拍板** | 按推荐；附：资源身份以服务端解析为准；动作返回 403 `SHR_*`；MKT DSH-01 需改（见 §4 N8） |
| F2 | 会话启动走 DELIV `POST /sessions` | 同* | 无 | 同* | 同* | 方向一致，补充多 | 见 §3.10 |
| G1 | 控制台手动触发一期不开放 | 同 | 同 | 同 | 无 | **可直接拍板** | 按推荐；删除 AUTO-M03 或标二期 |
| G2 | P0 准入一期不开放 | 无 | 同* | 同* | 无 | **可直接拍板** | 按推荐；向导不提供 P0，服务端拒绝 P0（错误码待 Architect 定）；关闭 OQ-A04 |
| G3 | 重试/死信重放/取消排队归 AUTO | 同* | 同* | 无 | 同* | **可直接拍板（合并补充）** | 见 §3.11 |
| G4 | AUTO 值班人员/权限待定 | 无 | 同*（附权限草案） | 无 | 同* | 待 li 定人 | 采用 AUTO 的权限草案；池的暂停/排空/关闭由平台运维持有，AUTO 值班只读（FLT-D3） |
| G5 | Event 适用裁剪；要业务负责人字段 | 同 | **改** | **改** | 无 | 分歧在主体的粒度 | 见 §3.12 |
| G6 | 不设"成功"标签，用状态筛选 | 同* | 同* | 无 | 无 | **可直接拍板** | 按推荐；筛选至少区分：COMPLETED（未复核）/ 已复核生效 / 投递成功 / 投递失败；系统 IA §10.2 P18 中的"成功"同步删除 |

**可直接拍板（13）**：A3、A6、B2、C1、C3、D1、D2（按修正版）、E1、F1、G1、G2、G3、G6（均附各方补充，无反对）。
**需按调和版本拍板（10）**：A1、A2、A4、A5、B1、C2、D3、E2、F2、G5。
**待 li 定人（1）**：G4。

---

## 3. 分歧项详解

### 3.1 A1 授权/审批页归属
- **MKT（改）**：MKT 保留的是"申请向导 + 我的申请"，不只是"只读 + 深链"；另外 MKT-05 上架审核决策、MKT-08 撤销也要移交 SEC。
- **AUTO**：只对 MKT-11 订阅审批表态同意，其余无意见。RUN、FLT 无意见。
- **核对**：`OQ-closure-and-parallel-plan.md` L103/L114 原文是"MKT 只保留申请向导 + 我的申请状态，审批/授权管理链接到 SEC，不重复建页"，**已核实**。li 的措辞比已关闭的 OQ-SEC-02 更窄，照字面执行会误删申请向导。
- **建议拍板**："按 OQ-SEC-02 原文执行：MKT-05 上架审核决策、MKT-06/08 授权管理与撤销、MKT-11 订阅审批、MKT-12 审批聚合归 SEC；MKT 保留发现、上架编辑、**申请向导（控制台 + DSH）**、我的申请，以及申请方只读详情（审批/撤销深链 SEC）。"

### 3.2 A2 订阅页面权威
- **AUTO、MKT**：同意分工，但调度/配额参数属于审批载荷，AUTO 子区只能**只读**展示参数，加上运行期计数；修改走 MKT 新 revision 并重新审批。
- **FLT**：poolSelector 只引用 poolId，深链 FLT。
- **核对**：订阅契约 AS-INV-03（L20）、`trigger.enabled` 是唯一运行期开关（L209）、A-04 修改即新 revision（L286），**已核实**。
- **建议拍板**："订阅对象和页面归 MKT（MKT-09/10/11）；AUTO 在 MKT-11 嵌入调度子区，展示排队、调度决策、配额使用量；所有审批参数（池/配额/调度/失败/复核策略）在子区**只读**，修改走 MKT 新 revision 重审；运行期只允许 `trigger.enabled` 与暂停/恢复；池只引用 poolId，深链 FLT。"

### 3.3 A4 AUTO 独立页面
- **RUN、AUTO、MKT**：同意；派发记录（dispatchKey）只能落在 AUTO 调度队列页。
- **FLT（改）**：AUTO-P04/P05 池页和 AUTO-M04 DRAINING 弹窗要**删除**，不是"嵌入"；AUTO 对池只读。
- **核对**：`OQ-closure` §5 OQ-A05（DRAINING 页归 FLT）、§7 D1/D3 **已核实**；`pd-auto/01-page-inventory-and-ia.md` L76–77 确有 `/market/pools`。
- **建议拍板**："AUTO 只保留**调度队列**（dispatchKey，含 QUEUED/DISPATCHING/DISPATCHED/REJECTED/SKIPPED/DUPLICATE/CANCELLED）、**调度器健康**和 G3 的操作入口，落在运行中心。调度决策卡嵌入 RUN-02，调度运行态子区嵌入 MKT-11。AUTO-P01～P03 订阅页**删除**（由 MKT 承接）；AUTO-P04/P05/M04 池页**删除**（由 FLT 承接），AUTO 只显示池状态徽标并深链；AUTO-P06～P09 **删除**（由 RUN 承接）。"

### 3.4 A5 Lease 权威
- **RUN（同*）**：页面归 DELIV 合理，但与现有文件冲突：
  - `pd-baseline-summary.md` L26 写的是"Lease → RUN"（已核实）；
  - T4-RUN 清单包含"Lease 表与 API"，验收 AC-3 是 Lease fail-closed（`T4-task-orders.md` L211/L225，已核实）；
  - Event TaskRun 是否有 Lease，契约中没有依据。
- **MKT（无，提示）**：`module-impact-plans/mkt.md` L19 仍把 SessionLease 列为 MKT 新增对象（已核实）；pd-sec L28 写的是 RUN/GW/DSH。
- **FLT（同）**：FLT 也只读，心跳只携带 `sessionLeases[{leaseId,sequence}]` 做交叉校验（`execution-pool-and-dsh-registration.md` L182，已核实）。
- **建议拍板**："Lease **页面**归 DELIV（DLV-C04）；RUN 在运行详情显示 Lease 只读摘要，FLT 只读校验。同时：①修改 baseline-summary §2 和 `mkt.md` L19；②在 T4-RUN 与 T4-DELIV 之间写明 Lease 数据/API 的主责，保证 AC-3 有人负责；③由 Architect 答复 Event TaskRun 是否有 Lease（见 §6）。"

### 3.5 B1 Session 申请入口
- **MKT（改）**："MKT 只做发现"会让 DSH 申请向导无人负责，因为 DSH-01～04 本来就归 MKT，SEC 明确不覆盖申请向导（`pd-sec/01-page-inventory-and-ia.md` L19，已核实）。代申请人不得审批同一申请。
- **FLT（同*）**：DSH 申请接口同样过资源门禁；Grant 绑定岗位而不是设备，换机不用重新申请。
- **建议拍板**："业务用户在 DSH 以本人岗位申请；授权管理员可在控制台代申请，但不得审批同一申请；审批归 SEC；**DSH 申请向导和'我的申请'由 MKT 设计实现**；DSH 端申请接口执行资源门禁；Grant 绑定岗位，不绑定设备。"

### 3.6 C2 AWAITING_REVIEW 的位置 ⚠️
- **RUN（同*）**：必须同时满足 PR-31（复核前不得产生外部副作用），因此闸门应是"PEP 在第一个外部副作用调用或输出投递处阻断 → AWAITING_REVIEW → 通过后再执行被挂起的动作/投递"，与终止契约 §3.2 `RUNNING→AWAITING_REVIEW`、`run.md` RUN-5 一致。复核期间是否占槽位/Lease 需要定。
- **AUTO（同*）**：需修订调度契约 §2 与订阅契约 §6。建议复核期间**释放槽位**，副作用挂起并做 checkpoint，通过后按 payloadHash 执行；待复核数量设上限并告警。若 Architect 认为必须原地恢复，则改为"占槽位 + SLA 超时释放"。（AUTO 自注：本条为其建议，文件中没有定论。）
- **MKT（改）**："不加执行前闸门"只适用于副作用只发生在投递阶段的任务；执行中就会产生副作用的工具，要么执行前复核，要么逐次审批。
- **核对**：
  - 订阅契约 §6 L232"需要复核 → 创建 Task/TaskRun 状态 AWAITING_REVIEW…复核通过后转 RUNNING"、调度契约（`architect/scheduling-and-capacity.md`）§2 L46/L59，**已核实，与推荐冲突**；
  - 终止契约（`architect/immediate-termination.md`）L63 `RUNNING --> AWAITING_REVIEW`，**已核实**；
  - PR-41"高风险逐次审批"（functional-spec L287）**已核实**，可作为 MKT 兜底方案的依据。
- **冲突性质**：与 Human 已批准的 M-06/OQ-33 **不冲突**；与 proposed 契约（订阅 §6、调度 §2）冲突，需要 Architect 修订。
- **建议拍板**："复核闸门 = **副作用/生效前闸门**：PDP 判定高风险后，PEP 在第一个外部副作用工具调用或输出投递处阻断，运行转 AWAITING_REVIEW；复核通过后按审批绑定的 payloadHash 执行被挂起的调用或投递。复核前任何外部副作用都不得发生（PR-31、AS-INV-06）。不设通用的'创建即待复核'闸门，由 Architect 修订订阅契约 §6 L232 和调度契约 §2。若某类工具无法挂起后恢复，该类工具按 PR-41 逐次审批作为例外。复核期间是否占槽位/Lease，由 Architect 给方案后再定（AUTO 建议：释放槽位并设待复核上限）。"

### 3.7 D2 人工终止是否可选安全点 ⚠️（四方修正一致）
- RUN、AUTO、MKT、FLT 的修正内容相同：一期**不给选择 UI**；实际级别 = **max(SP1, 工具声明的 terminationPolicy)**；超过 grace 后由系统自动升级到 SP3，结果为 `TERMINATED_UNCERTAIN`。
- **RUN 另补**：人工终止原因只允许 `MANUAL` / `SAFETY_POLICY`，不得由人选择 `GRANT_REVOKED` 这类系统原因。
- **核对**：终止契约 §4.2 L115"运行时不得选择低于声明的强制级别"、L117 grace 10s，**已核实**。li 原文"固定 SP1"遇到声明 SP2 的工具时会违反 L115。
- **建议拍板**："一期人工终止不提供安全点选择；实际安全点 = max(SP1, 工具声明级别)，UI 只读显示；超过 grace 由系统升级到 SP3 并标记 TERMINATED_UNCERTAIN；人工终止原因只允许 MANUAL / SAFETY_POLICY。"

### 3.8 D3 停用订阅时待复核运行的处置 ⚠️
- **RUN（不同意）**：M-07（CONFIRMED）、AS-INV-07、终止契约 §2 都规定停用后运行中任务立即终止；"暂停待复核"意味着停用后一经通过副作用就会生效。同意"不自动驳回"。PAUSED 与 STOPPED 要分开。
- **AUTO（改）**：STOPPED/EXPIRED 时转为终态"**终止·未生效**"，复核任务关闭，原因"订阅已停用"，不标 REJECTED、不标 partial；结果只读保留；需要时由持有有效 Session 授权的人"转会话"；PAUSED 时复核照常。可选方案"异步停用"（先 PAUSED，复核清空后再 STOPPED）需 Human 另定，并要 Architect 补状态。
- **MKT（改）**：分两类处置：执行前待复核 → 取消；结果后待复核 → 冻结、默认不投递，并【建议】允许订阅负责人显式确认后投递。"暂停"一词易与 PAUSED 混淆。
- **核对**：
  - M-07（`decision-log.md` L29）、AS-INV-07（订阅契约 L24）、L208"STOPPED/EXPIRED：新任务拒绝 + 运行中立即终止"、AS-INV-09（L26，待复核结果不得作为正常输出投递），**均已核实**；
  - `pd-auto/09-open-questions.md` OQ-A03 推荐"立即终止并标记 partial，关闭复核"，状态 PENDING，**已核实**。
- **冲突性质**：li 的推荐与 **M-07（Human CONFIRMED）/ AS-INV-07** 冲突。MKT 的"负责人确认后投递"也会在停用后产生副作用，同样与 M-07/AS-INV-09 冲突，不建议采纳。
- **建议拍板**："订阅 **STOPPED/EXPIRED/撤销**时，该订阅下的 AWAITING_REVIEW 运行进入终止链，终态显示为'终止·未生效'（原因 `SUBSCRIPTION_STOPPED`），被挂起的副作用不执行，partial 按实际步骤如实标注，不强制标记；复核任务关闭（EXPIRED/CANCELLED），**不记为复核人驳回**；结果和证据只读保留；确需使用结果的，由持有有效 Grant 的业务用户在 DSH 转会话处理，不在原订阅下补批。订阅只是 **PAUSED** 时，复核照常进行。按 C2 不再存在执行前待复核；如有遗留，停用时一律取消。'异步停用'不作为一期默认。"

### 3.9 E2 编辑 ACTIVE 订阅时旧 revision 是否继续 ⚠️
- **RUN（同*）**：TaskRun 冻结派发当时已生效的 revision；运行详情显示 `subscriptionRevision`；重试不得改版本。
- **AUTO（同*）**：把"旧审批失效"理解为"旧审批不能覆盖新参数"；派发记录和 TaskRun 记录 revision；切换点防重复派发，dispatchKey 改用跨 revision 不变的谱系 ID（需 Architect 确认）。
- **MKT（改）**：契约字面上的"旧审批失效"会让旧 revision 必须停跑，与推荐冲突，需改为"活动修订 + 待审修订并存"；不存在"回旧"，因为旧的从未停止；同一时刻最多一个待审修订；升级 Listing 版本走 SUPERSEDE 路径。
- **核对**：AS-INV-03 L20、L193"参数变更（旧审批失效）"、A-04 L286，**已核实，字面冲突成立**；A-T12【未核实，contract-rework】。
- **建议拍板**："采用'**活动修订 + 待审修订并存**'：编辑生成待审修订，活动修订照常运行；待审修订通过并激活（effectiveState=ACTIVE）后原子切换，已在运行的任务不热切换；待审修订被驳回、过期或激活失败时直接丢弃，活动修订不受影响；同一时刻最多一个待审修订。派发记录和 TaskRun 记录 `subscriptionRevision`。由 Architect 把 AS-INV-03 / L193 / A-04 中的'旧审批失效'改为'待审修订的审批失效'，并定 dispatchKey 的谱系口径；Listing 升级走 SUPERSEDE，单独描述。"

### 3.10 F2 会话启动入口
- **MKT（同*）**：实际路径是 `POST /api/v1/market/sessions`，Action 为 `mkt.session.create`；G-09 退役。
- **FLT（同*）**：E-01 不在 `/market/dsh/*` 门禁范围内，必须写明 E-01/E-03/E-04 同样执行资源门禁（REGISTERED ∧ attestation 未过期 ∧ tenant 匹配）；resourceId 以服务端解析为准；G-09 和 design-handoff L230 标为 SUPERSEDED。
- **RUN（同*）**：`Task(mode=SESSION)` 是 RUN 的对象，需要写明 `/sessions` 由谁、何时创建或绑定 Task/TaskRun。
- **核对**：
  - ready-evidence-schema L124（E-01 `/api/v1/market/sessions`，`mkt.session.create`）、usage-grant L224（G-09）、门禁范围 `execution-pool` §4.4 L150"所有 `/api/v1/market/dsh/*`"，**已核实**；
  - `pd-deliv/open-questions.md` OQ-PD-DLV-16 的路径前缀问题，**已核实**。
- **建议拍板**："会话启动唯一入口为 E-01 `POST /sessions`（路径前缀和模块归属按 OQ-PD-DLV-16 收口），G-09 `POST /dsh/tasks` 标为 SUPERSEDED；E-01/E-03/E-04 执行与 `/dsh/*` 相同的资源门禁；E-01 增加 `orgPositionId`（B2）；在同一幂等键下由 RUN 创建或绑定 Task(mode=SESSION)/TaskRun（契约补充）。"

### 3.11 G3 重试/死信重放/取消排队（无反对，合并补充）
- **AUTO**：给出分工表（取消排队 → CANCELLED，无 TaskRun；重试 → 新派发 + 新 TaskRun；重放 → 保留原 dispatchKey/eventId）；一律使用订阅**当前 ACTIVE revision**。
- **RUN**：只适用于 Event 线；**补偿死信不在范围内**，归属看 OQ-SEC-07；不得提供 PIN（换版本）；"关闭死信"契约中没有。RUN 只展示已有 TaskRun 的执行事实，排队、重试、死信改为只读加深链。
- **FLT**：每次重试都要重新做 FLT 候选判定（`CAND_*`）；池 PAUSED/DRAINING/CLOSED 对排队项的影响由 FLT 定义语义、AUTO 执行。
- **MKT**：重放 Action 需要在 SEC 注册。
- **核对**：调度契约 §3 派发状态、§7"订阅停止 → CANCELLED（排队）"、订阅契约 §9 死信"需人工重放（授权 + 审计）"，**已核实**。
- **建议拍板**："Event 线的取消排队、重试、死信重放归 AUTO（派发层），一律使用订阅当前 ACTIVE revision，不得换版本；每次重试重新做候选判定；Action 在 SEC 注册并审计；RUN 只读展示并深链。补偿死信不在本条范围内（随 OQ-SEC-07）；Session 线没有重试。"

### 3.12 G5 Event 能力裁剪与订阅主体
- **共识**：适用裁剪（M-02、OQ-35）。订阅契约目前没有 `allowedCapabilities` / `capabilityDigest`，需要补并纳入 payloadHash（AUTO、MKT 一致）。
- **分歧**：
  - AUTO 建议 `owner {orgPositionId, userId}`，不使用自由文本"部门"；
  - MKT 建议主体用组织岗位/组织单元，个人只作联系人；
  - RUN 关注负责人作为复核职责分离的比较对象。
- **核对**：`product-mode-integration.md` L39"订阅主体（业务负责人/部门）"、订阅契约 L95 只有 `requestedBy`，**已核实**。
- **建议拍板**："Event 适用能力裁剪：订阅 proposal 增加 `allowedCapabilities ⊆ capabilityManifest` 和 `capabilityDigest`，纳入 payloadHash，运行期 PEP 校验。订阅**主体**为 SEC 同步的组织岗位或组织单元（OQ-28），另设**负责人用户**字段，用于联系、告警和复核职责分离比较，负责人不作为授权主体。主体岗位失效时订阅如何处理（MKT 建议自动暂停并通知），**待 Human 另定**（终止契约 §2 只对 Grant 有定义）。"

---

## 4. 评审方新提出的拍板项

| # | 事项 | 提出方 | 核对 | 建议 |
|---|---|---|---|---|
| N1 | **A7 池归属**写入 Decision Log：`execution_pool` 的定义和配置归 FLT，AUTO 只调度使用 | FLT | OQ-closure §7 D1 L124 已核实；`tech-solution-v1.2-changes.md` L78 仍写 owner=MKT（已核实，未同步） | 写入，并回写所有仍写"归 MKT"的文件 |
| N2 | OQ-closure §7 的 D1–D5 重编号为 **FLT-D1～FLT-D5** 并补入 Decision Log | FLT | 与 `decision-log.md` §A L12–16 的 D1–D5 确实撞号（已核实） | 采纳；D5 对应删除 `market_pool_member` |
| N3 | **证书/证明过期的语义冲突** | FLT | 终止契约 §2 L31 把"attestation 过期"列为**立即终止**；`execution-pool-and-dsh-registration.md` §8 L229 写"证书过期/吊销：运行中会话**按 TTL fail-closed**"（均已核实，冲突成立） | 采纳 FLT 的三分法：池关闭只停派发；资源吊销/验签失败按 M-07 立即终止；证明**到期**不再派新任务，运行中按 Lease TTL fail-closed，高风险工具立即拒绝。交 Architect 修订 L31 后由 Human 确认 |
| N4 | **节点信任根归 SEC**（节点 mTLS CA、节点身份密钥），FLT 消费 | FLT | 现有 5 类 purpose 不含节点身份（resource-manifest-contract L46，已核实）；OQ-29/42 Human 已批 A | 采纳，作为 OQ-42 的扩展；资源批量吊销参照 OQ-SEC-05/08 走二次审批 |
| N5 | **终止宽限 10s / 证据截止 30s** 新开 OQ | RUN | 这两个值只出现在终止契约 §11 的 "OQ-43"（L235），而权威 OQ-43 是装载超时（open-questions §5.5），**目前没有有效编号和决策** | 新开 OQ 交 Human；它决定 PARTIAL 与 UNCERTAIN 的判定 |
| N6 | **复核期间是否占槽位/Lease** | RUN、AUTO | `run.md` §6 待决；调度契约 §10 只是建议 | Architect 给方案（AUTO 建议释放槽位并设待复核上限），Human 拍板 |
| N7 | **Event TaskRun 是否有 Lease** | RUN | SessionLease 是会话级（resource-manifest-contract §5）；未找到 Event 运行的 Lease 定义 | 交 Architect；影响 A5 落地和 RUN-01 的 Lease 列 |
| N8 | **DSH"本机资源状态/门禁原因"页面归属与自查接口**；MKT DSH-01 用客户端请求头 `X-DSH-Resource-Id`，与"不以客户端自报为权威"相反 | FLT、MKT | `pd-mkt/06-design-handoff.md` L28 与 execution-pool §4.4 L152 已核实 | 语义归 FLT，在 DSH 客户端渲染；补自查接口或复用心跳响应；MKT 改 DSH-01 |
| N9 | **池状态对排队项的影响**（PAUSED/DRAINING/CLOSED） | FLT | OQ-FLT-03 仍 OPEN | FLT 定义语义，AUTO 执行；超过 TTL 返回 REJECTED，不静默丢弃 |
| N10 | **订阅主体岗位失效的处理** | AUTO、MKT | 终止契约 §2 只定义了 Grant | Human 另定（MKT 建议自动暂停并通知） |
| N11 | **E2 切换点 dispatchKey 谱系口径** | AUTO | 订阅契约 §3.2 的 dispatchKey 含 subscriptionId（AUTO 原文；本次未逐行复核） | 交 Architect |
| N12 | **订阅契约补下架规则、能力裁剪字段**；**"关闭死信"是否允许**；**补偿队列归属 OQ-SEC-07** | MKT、AUTO、RUN | 订阅契约确实没有这些字段；OQ-SEC-07 仍 OPEN | 列入 Architect/SEC 待办 |

---

## 5. 关于 li"可直接处理"三项的风险

1. **Action 命名空间统一（`run.*` 与 `mkt.*`）：不宜直接处理。**
   - `decision-log.md` §H L95：Human 已批准"C-01 新增 Action：**新增 `mkt.*` / `dsh.*` 注册**"（已核实）。改成 `run.*` / `sec.*` 等于修改 Human 已批准的决策。
   - 注册表唯一权威在 SEC，命名规则为 `<module>.<resource>.<verb>`（`joint-check-sec-flt.md` L645–652，已核实）；种子清单里已有 `mkt.automation.terminate/review`、`mkt.pool.*`、`mkt.resource.*`。
   - 这背后是对象归属问题：复核决策对象归 RUN 还是 MKT `review_task`（`run.md` §1）；补偿归属（OQ-SEC-07）。
   - 各方建议：MKT 主张 Grant/Listing/Subscription 保留 `mkt.*`、撤权读模型用 `sec.revocation.read`、终止和复核由 RUN/SEC 定；FLT 主张 `mkt.pool.*` / `mkt.resource.*` 一并按"每对象一个权威"统一，并与 C-01 一致。
   - **建议**：先由 Architect + SEC 定 ReviewTask / TerminationRecord / Compensation / Pool / Resource 的权威，再统一命名，需要 Human 确认。
2. **OQ 编号冲突：不宜直接处理。**
   - 终止契约 §11 的 OQ-37/38/43 三个编号都与权威口径不符（已核实 L233–235）；OQ-43 在 open-questions 中同时有 RESOLVED（§5.3）和 OPEN（§6.2）两种状态。
   - Human 在 OQ-closure §2 是按**旧编号**批准的（OQ-37 Session 执行位置、OQ-38 离线），重编号必须同时改批准记录，否则已批准的决定会挂到错误的主题上。
   - FLT 回复中仍按旧号引用"OQ-38 批准项"，说明混乱还在扩散。
   - 新增撞号：FLT-D1～D5 与 decision-log D1–D5（N2）。
   - 终止宽限/证据截止需要**新开 OQ**（N5），不是改号就能解决。
3. **追溯 ID、错误码、截图矛盾退回 PD：同意，但其中几项属于语义问题，需先定规则：**
   - RUN 的 F-B5（partial 语义）、F-B6（Event 运行挂到 Grant、人工可选系统原因），要等 C3/D2 定了再改；
   - MKT 的错误码对齐（`MKT_DSH_RESOURCE_UNREGISTERED` 与契约 `SHR_RESOURCE_NOT_REGISTERED`）需要先定以哪份为准；
   - FLT 指出的 DSH-01 客户端请求头和整页 403 属于设计缺陷（N8），不是数据错误；
   - 追溯修正应在 §5 第 2 项的编号定稿之后进行，避免改两次。

---

## 6. 需要 Architect / SEC / Manager 先行确认的事项

| # | 事项 | 负责方 | 阻塞哪项拍板 |
|---|---|---|---|
| P1 | 修订订阅契约 §6 L232 和调度契约 §2，去掉"创建即 AWAITING_REVIEW"，改为副作用前闸门；给出挂起/恢复和占槽方案 | Architect | C2、D3、N6 |
| P2 | 修订 AS-INV-03 / L193 / A-04 的"旧审批失效"表述；定 dispatchKey 谱系口径 | Architect | E2、N11 |
| P3 | 终止契约 §2 L31 与 execution-pool §8 L229 的证明过期语义统一；§3.2 状态图补 TERMINATED_UNCERTAIN | Architect | C3、N3 |
| P4 | Lease 的数据/API 主责（T4-RUN 还是 T4-DELIV）；Event TaskRun 是否有 Lease；回写 baseline-summary §2、`mkt.md` L19 | Architect + Manager | A5、N7 |
| P5 | ReviewTask / TerminationRecord / Compensation / Pool / Resource 的对象权威与 Action 命名（涉及 C-01 已批准事项） | Architect + SEC（需 Human 确认） | §5 第 1 项、A6 落地、OQ-SEC-07 |
| P6 | 新开 OQ：终止宽限 / 证据截止；OQ 重编号同步修改 OQ-closure §2 的 Human 批准记录 | Manager（Human 决策） | N5、§5 第 2 项 |
| P7 | 节点信任根和节点身份 purpose 归 SEC（OQ-42 扩展） | SEC | N4 |
| P8 | E-01 会话入口的路径前缀与模块归属（OQ-PD-DLV-16）；E-01/E-03/E-04 资源门禁；Session 创建与 RUN Task 的绑定 | Architect | F2 |
| P9 | 订阅契约补：能力裁剪字段、主体/负责人字段、下架规则；P0 拒绝错误码 | Architect（MKT 主责） | G5、E1、G2 |
| P10 | A7 / FLT-D1～D5 写入 Decision Log，回写"池归 MKT"的旧表述 | Manager | N1、N2、A4 |
| P11 | 池状态对排队项的语义（OQ-FLT-03） | FLT + Architect | G3、N9 |
