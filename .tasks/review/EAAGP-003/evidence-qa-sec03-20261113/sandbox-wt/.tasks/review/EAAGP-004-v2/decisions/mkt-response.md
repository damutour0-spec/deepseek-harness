# MKT 评审方对《需拍板清单》（A–G）的逐项意见

- 回应对象：`decisions/decision-list-from-user.md`（2026-11-12 13:49）
- 立场：MKT（Agent 市场，pd-mkt）模块评审方；配套评审报告见 `/workspace/eaagp/pd-mkt-design-review.md`
- 日期：2026-11-12（Asia/Shanghai，UTC+8）
- 约定：结论只取「同意 / 修改 / 无意见」三种。「同意」表示推荐本身成立，可能附带落地补充；「修改」表示推荐措辞或实质需调整。纯评审人判断标【建议】。与已关闭 OQ、decision-log 或契约存在冲突的条目标 ⚠️冲突。
- 路径说明：未加前缀的路径相对 `/workspace/EAAGP-004-v2/`。`architect/contract-rework/*` 仅存在于评审包副本 `/workspace/eaagp/src/architect/contract-rework/`。

## 汇总表

| 组 | 项 | 结论 | 一句话 |
|---|---|---|---|
| A | A1 审批/授权管理页归 SEC | **修改** | 方向同意。但 MKT 保留的是**申请向导 + 我的申请**，不只是「只读 + 深链」；另须把 MKT-05 上架决策、MKT-08 撤销一并移交 ⚠️措辞与 OQ-SEC-02 不一致 |
| A | A2 订阅：MKT 申请/详情，AUTO 调度/配额子区 | **修改** | 同意分工。但「配额子区」只能只读或运行期计数；配额属于审批参数，改动必须生成新 revision 并重审 ⚠️AS-INV-03 |
| A | A3 P14 市场审计 → SEC，MKT 深链 | 同意 | 须回写 REQ-MKT-010 / MKT-API 19/20 的归属。SEC 现有 P11 只是「安全审计关联」，需扩到市场事件与导出（OQ-SEC-10 仍 OPEN） |
| A | A4 AUTO 只留调度队列/调度器健康 | 同意 | 删除 AUTO-P01～P03 订阅页（与 MKT-09/10/11 重复） |
| A | A5 Lease 归 DELIV，RUN 只读 | 无意见 | 仅提示 architect `mkt.md` 仍把 Lease 列为 MKT 对象，需回写 |
| A | A6 P18/P19 → RUN | 同意 | 已由 OQ-PDRUN-01 关闭 |
| B | B1 Session 授权申请入口 | **修改** | 同意「业务用户在 DSH 申请、管理员可代申请」。但不能写成「MKT 只做发现」：DSH 端的申请向导与「我的申请」正是 MKT 的页面 |
| B | B2 多岗位时会话归属 | 同意 | 补充：仅候选 >1 时才要求选择；E-01 需携带 `orgPositionId`；岗位失效时中途终止 |
| C | C1 审批≠生效（激活四态） | 同意 | Listing 发布回执同样适用；前端不得自行判定 RECEIPT_LOST |
| C | C2 AWAITING_REVIEW 位置 | **修改** | ⚠️与 automation-subscription §6 L232（执行前 AWAITING_REVIEW）冲突。「不加执行前闸门」仅适用于副作用只发生在输出投递阶段的任务 |
| C | C3 终止过程态完整链 | 同意 | MKT 撤销/停用结果区改为 RUN 只读进度投影 |
| D | D1 安全点默认 SP1 | 同意 | 与 OQ-30 已关闭结论 A 一致；工具声明的更强级别优先 |
| D | D2 人工终止固定 SP1 | **修改** | ⚠️与 immediate-termination §4 L115 冲突。应改为「不让用户选，生效级别 = max(SP1, 工具声明级别)」 |
| D | D3 停用时 AWAITING_REVIEW 处置 | **修改** | ⚠️「暂停待复核」与 AS-INV-07 / M-07 存在冲突风险。按执行前与结果后两类分别处置，结果默认不生效 |
| E | E1 下架后已 ACTIVE 订阅继续 | 同意 | 与 usage-grant §10 下架规则一致；补充：下架后编辑（新 revision）也视为新申请，应拒绝；安全吊销不适用本条 |
| E | E2 编辑期间旧 revision 继续，驳回回旧 | **修改** | 同意业务意图。但 ⚠️与 AS-INV-03 / A-04「旧审批失效」字面冲突，须改契约为「待审修订 + 活动修订并存」模型；不存在「回旧」，旧修订从未停止 |
| F | F1 列表 200 空 | 同意 | 已由契约与联合校验确认；须补资源自检接口，区分「未注册」与「暂无条目」 |
| F | F2 会话启动走 E-01 | 同意 | 实际路径是 `POST /api/v1/market/sessions`（E-01）；G-09 `POST /dsh/tasks` 应退役。注意路径前缀与 DELIV 归属不一致 |
| G | G1 控制台手动触发一期不开放 | 同意 | 与 OQ-32（SCHEDULE + API）一致；pd-auto AUTO-M03 需删除 |
| G | G2 P0 优先级一期不开放 | 同意 | MKT 订阅向导与契约须禁止 P0（选项与服务端校验） |
| G | G3 重试/死信/取消排队归 AUTO | 无意见 | — |
| G | G4 AUTO 值班人员/权限 | 无意见 | — |
| G | G5 Event 裁剪 + 业务负责人字段 | **修改** | 同意适用裁剪。【建议】订阅主体用「组织岗位/部门」而非个人字段，个人仅作联系人；须改订阅契约并纳入 payloadHash |
| G | G6 「成功」标签 | 无意见 | — |

**统计**：同意 12（A3、A4、A6、B2、C1、C3、D1、E1、F1、F2、G1、G2），修改 8（A1、A2、B1、C2、D2、D3、E2、G5），无意见 4（A5、G3、G4、G6），合计 24 项。其中 ⚠️冲突 6 项：A1、A2、C2、D2、D3、E2。

---

## A. 页面归属

### A1 MKT-06/08/11/12 是否全归 SEC，MKT 只留只读 + 深链 —— **修改**

**修改后表述**：MKT-06 授权管理、MKT-08 授权详情中的审批决策与撤销、MKT-11 订阅审批决策、MKT-12 审批聚合，以及**遗漏的 MKT-05 上架审核决策**，全部归 SEC（P01/P02/P05/P06）。MKT 保留：
- 发现（目录/详情）、上架（我的上架/编辑器）
- **申请向导**：Grant 与订阅，控制台与 DSH 两端
- **我的申请状态**
- 申请方视角的只读对象详情，审批与撤销以深链跳转 SEC

**理由**：
1. 用户推荐中的「MKT 只留只读 + 深链」比裁定原文更窄。裁定原文明确保留**申请向导**（写操作），按用户措辞会把申请向导误删。
2. 上架审核在 SEC 的审批中心里是四类 kind 之一，并配有「上架审核人」角色。MKT-05 的决策如果不移交，就仍然是重复的审批入口。
3. 单条撤销在 SEC 侧由授权管理员在 P01/P02 发起。MKT-08 的「撤销」按钮应改为深链。

**依据**：
- `OQ-closure-and-parallel-plan.md` L103、L114（OQ-SEC-02：「MKT 只保留申请向导 + 我的申请状态，审批/授权管理链接到 SEC，不重复建页」）
- `pd-baseline-summary.md` L25（P15/P05/P06/P07 → SEC）
- `pd-sec/01-page-inventory-and-ia.md` L19（SEC 不覆盖「MKT 上架/申请向导」）、L35–38（授权管理员单条撤销、上架审核人 `mkt.listing.review` 在审批中心）、L56–60（导航：授权管理 P01/P02、审批中心 P05/P06 四类 kind）
- `OQ-closure-and-parallel-plan.md` L117（OQ-SEC-05/08：授权管理员单条撤销，批量需二次审批）
- pd-mkt 评审 P0-1

⚠️**冲突**：措辞与 OQ-SEC-02 原文不一致，建议按原文表述，避免下游误删申请向导。

### A2 订阅页面：MKT 做申请/详情，AUTO 做调度/配额子区 —— **修改**

**修改后表述**：
- MKT 是订阅对象与页面的权威：MKT-09 列表、MKT-10 申请向导、MKT-11 详情。
- AUTO 在 MKT-11 中以**嵌入子区**提供调度视图：排队位次、调度决策、配额**使用量**。
- 订阅审批归 SEC（同 A1），运行与复核归 RUN（A6），池归 FLT（D1/D2）。
- AUTO 子区对配额、并发、池等**审批参数只读**；修改入口统一走 MKT「编辑（新 revision）」。运行期开关只允许 `trigger.enabled` 与暂停/恢复。

**理由**：配额、池、调度策略都是 `market-automation-subscribe` 审批 payload 的组成部分。AUTO 子区如果能直接改配额，就绕过了重新审批，payloadHash 绑定随之失效。

**依据**：
- `architect/automation-subscription-contract.md` L20（AS-INV-03：触发器/模板/池/配额/输出/复核变更 → 新 revision 必须重新审批）
- 同文件 L209（审批后只有 `trigger.enabled` 可作为运行期开关）、L214–217（proposal 含 quotas/poolSelector/dispatchPolicy）、L286（A-04 修改 = 新 revision）
- `module-parallel-launch.md` §2（AUTO UI 范围「订阅/调度/池/复核」，与 T4-MKT 重叠，需本决策消歧）
- `OQ-closure-and-parallel-plan.md` L124–126（D1 池归 FLT；D2 双入口同页；D3 配置 = 运维，调度 = AUTO 值班）
- pd-mkt 评审 P1-12

⚠️**冲突**：若「配额子区」含编辑，将与 AS-INV-03 冲突。

### A3 P14 市场审计 → SEC 实现，MKT 深链 —— **同意**

**理由**：SEC 是审计证据权威。跨域事件经 outbox 汇入 `sec_audit_event`，由 SEC 统一呈现，符合「每对象一个权威」。

**落地补充**：
1. 回写 REQ-MKT-010 / MKT-F14 的承接方，以及架构 §5.5 中 MKT-API 19/20 的归属。目前这些都指向 MKT。
2. SEC 现有 P11 定位为「**安全**审计关联」，需扩展到市场域事件类型（上架/审核/授权/订阅/调度/复核/终止）以及导出能力。导出再授权 OQ-SEC-10 仍 OPEN。
3. 【建议】MKT 详情页保留「最近治理事实」摘要，并按对象 ID 深链到 SEC 审计（预置筛选）。

**依据**：
- `pd-sec/01-page-inventory-and-ia.md` L5、L11（P11 安全审计关联）、L27（SEC 权威含审计证据）
- `architect/joint-check-sec-flt.md` L704（跨域写 outbox，SEC 消费落 `sec_audit_event`）
- `traceability-matrix.md` L21（REQ-MKT-010 → F14 / P14 / MKT-API-19/20）
- `functional-spec.md` L25（MKT-F14）
- `architect/architecture-design-package.md` L310
- `/workspace/eaagp/src/joint-check-rework-task.md` L32（OQ-SEC-10 保持 OPEN）
- pd-mkt 评审 P1-11

### A4 AUTO 是否保留独立页面 —— **同意**（从 MKT 视角）

**理由**：pd-auto 中有三组页面与其他模块重复：
- AUTO-P01/P02/P03（订阅列表/向导/详情）与 MKT-09/10/11 重复；
- AUTO-P04/P05（池）与 FLT P17 重复（D1/D2）；
- AUTO-P06～P09（运行/复核）与 RUN P18/P19 重复（OQ-PDRUN-01）。

只保留调度队列与调度器健康，其余以组件嵌入宿主页，可以消除重复。嵌入 MKT-11 的组件须遵守 A2 的只读约束。

**依据**：
- `pd-auto/01-page-inventory-and-ia.md` L73–86（AUTO-P01～P09、M01～M05）
- `OQ-closure-and-parallel-plan.md` L101（OQ-PDRUN-01）、L124–125（D1、D2）

### A5 Lease 权威 → DELIV 建、RUN 只读 —— **无意见**

非 MKT 职责。仅提示一致性回写：
- `architect/module-impact-plans/mkt.md` L19、L34 仍把 SessionLease / ToolGrant 列为 MKT 新增对象；
- `pd-sec/01-page-inventory-and-ia.md` L28 把「Lease/ToolGrant 失效」权威写为 RUN/GW/DSH。

决策后需统一回写。

### A6 P18/P19 → RUN，AUTO 改深链 —— **同意**

**依据**：`OQ-closure-and-parallel-plan.md` L101（OQ-PDRUN-01 已裁定）。MKT 侧同样只做深链（MKT-11「最近运行」→ 运行中心），与 pd-mkt 现状一致。

---

## B. Session 申请入口

### B1 Session 授权由谁在哪申请 —— **修改**

**修改后表述**：业务用户在 **DSH** 按「本人岗位」申请会话授权。授权管理员可在控制台代申请（△，按对象授权），代申请人不得审批同一申请（SoD）。审批在 SEC。**DSH 端的申请向导与「我的申请」由 MKT 设计与实现**（属于 MKT 的 DSH 页面）。不应写成「MKT 只做发现」。

**理由**：
1. 推荐的主体部分与基线完全一致，并推翻了 pd-mkt 的 PD-MKT-01/02 推荐（仅管理员在控制台申请、DSH 只给指引）。PD-MKT-01/02 尚未关闭，不构成冲突。
2. 「MKT 只做发现」会让 DSH 申请向导无人承接。SEC 明确不覆盖 DSH 市场与申请向导；pd-mkt 的 DSH-01～04 本就归 MKT。
3. 申请人是个人，**授权主体仍是组织岗位**（M-02）。向导第 2 步只列本人岗位。

**依据**：
- `product-mode-integration.md` L13（DSH 负责发现、申请）、L105（§6.1 第 3 步申请 UsageGrant）
- `functional-spec.md` L201（MKT-F18：DSH D01/D02 + 后台 P15）、L251（§12：会话授权申请 = 业务用户 ○ 本人岗位 / 授权管理员 △）
- `interaction-spec.md` L215（DM-04）
- `architect/architecture-design-package.md` L364（`mkt.grant.request` → 业务用户/岗位成员）
- `decision-log.md` L24（M-02 授权主体 = 组织岗位）
- `pd-sec/01-page-inventory-and-ia.md` L19–20（SEC 不覆盖 MKT 申请向导与 DSH 市场）
- `pd-mkt/08-open-questions-and-not-run.md` L26–27（PD-MKT-01/02，需随本决策改为已裁定 B）
- pd-mkt 评审 P1-1、P1-10

**落地影响（MKT）**：
- 新增 DSH 申请向导（对应 DM-04），并补 DSH 条目详情页（DM-03）；
- DSH-04 增补 Grant 申请全状态（含激活四态，见 C1）；
- 控制台 MKT-07 定位为「管理员代申请」。

### B2 多岗位时会话归属 —— **同意**

**补充**：
1. 候选岗位 = 用户当前有效岗位 ∩ 该 Listing 下 ACTIVE Grant 覆盖的岗位。仅一个候选时自动带入；多个候选时启动前选择，选定后整个会话绑定单一岗位，能力按该 Grant 的裁剪集合与该岗位的交集计算。
2. E-01 请求目前只有 `grantId`，需增加 `orgPositionId` 并写入 SessionManifest 与审计，否则「绑定单一岗位」无法落证。
3. 会话中岗位失效或被移除时，按 usage-grant §10 处理：交集变小时必要时提前终止，走 C3 的终止链。

**依据**：
- `architect/usage-grant-contract.md` L105（主体为岗位集合；运行期以当前有效岗位重算交集，只减不增）、L311（岗位集合变化）
- `architect/architecture-design-package.md` L325（`POST /sessions (grantId, resourceId, attestation, purpose)`）
- `architect/ready-evidence-schema.md` L124（E-01）
- pd-mkt 评审开放问题 Q4

---

## C. 状态模型

### C1 审批通过 ≠ 生效（激活四态） —— **同意**

**补充**：
1. 同样适用于 Listing 上架审核（发布回执），pd-mkt 的「通过并上架」也要改。
2. 页面只渲染服务端 `effectiveState`。RECEIPT_LOST 由 SEC sweeper 判定，前端不得自行计时。
3. ACTIVATION_FAILED / RECEIPT_LOST 提供「重试激活」，不新建审批。
4. pd-sec 已按回执建模（P06 → P02 activationReceipt），MKT 的「我的申请」与只读详情需同口径。

**依据**：
- `architect/contract-rework/grant-subscription-state-machine.md` L19–20、L42、L45（GS-INV-03/06）、L97（G-T6 RECEIPT_LOST 由 sweeper 判定）、L103 与 §5 L185–188（重试激活）、§7 L215–228（effectiveState，前端不得自行组合）
- `architect/joint-check-sec-flt.md` L231–232（listing-review 与 agent-grant 的回执）
- `pd-sec/01-page-inventory-and-ia.md` L162
- pd-mkt 评审 P0-2

### C2 AWAITING_REVIEW 位置：结果生效前复核，不加执行前闸门 —— **修改**

**修改后表述**：默认采用「结果生效前复核」，即执行完成后结果进入 AWAITING_REVIEW，复核通过才投递输出。但对**执行过程中就会产生外部副作用的工具调用**（外部写、批量通知、凭证类），PEP 必须在调用时阻断。做法二选一：该类任务启用执行前复核，或工具级逐次审批。「不加执行前闸门」只适用于副作用仅发生在输出投递阶段的任务。

**理由**：
1. M-06 / OQ-33 的要求是「PDP 判定 + **PEP 阻断** + 复核后才生效」。如果副作用发生在执行中途，只在结果阶段复核就挡不住，违背 M-06。
2. 现行订阅契约 §6 写的是**执行前** AWAITING_REVIEW（「复核通过后转 RUNNING」），同时 L236 又有结果级 AWAITING_REVIEW。契约自身两义，采纳本推荐须同步修订契约 §6。
3. 订阅契约由 MKT 主责，`reviewPolicy` 是订阅审批参数，因此与 MKT 相关。

**依据**：
- `decision-log.md` L28（M-06）
- `OQ-closure-and-parallel-plan.md` L30、L47（OQ-33 结论 A）
- `architect/automation-subscription-contract.md` L23（AS-INV-06：PEP 阻断下游副作用）、L232（执行前 AWAITING_REVIEW → RUNNING）、L236、L255–260（输出须已复核；partial/待复核不投递）、L222（高风险 reviewPolicy 至少 POLICY_DRIVEN）

⚠️**冲突**：与 `automation-subscription-contract.md` §6 L232 冲突，需 Architect 修订契约。

### C3 终止过程态按完整状态链 —— **同意**

**补充（MKT 落地）**：MKT-08 撤销与 MKT-11 停用后的结果区改为 RUN 只读进度投影：
- TERMINATION_REQUESTED → TERMINATING → TERMINATED / TERMINATED_PARTIAL / TERMINATED_UNCERTAIN；
- OFFLINE_HALTED 与补偿状态。

不再即时展示终态计数。

**依据**：
- `architect/immediate-termination.md` §3（状态机，L46 附近）、§7（离线）
- `ui-state-matrix.md` L184（S-TERM）、L207（§7.3 第 4 条）
- `decision-log.md` L29（M-07）
- pd-mkt 评审 P1-8

---

## D. 终止 / 撤权语义

### D1 安全点默认 SP1 —— **同意**

**理由**：与已关闭的 OQ-30 结论 A「当前工具调用完成后停止新调用；外部副作用补偿」一致，SP1 即 `SP1_AFTER_CURRENT_TOOL`。

**补充**：工具在 ToolRegistry 声明的 `terminationPolicy` 若高于 SP1（如长耗时或可取消工具声明 SP2），以声明为准。

**依据**：
- `OQ-closure-and-parallel-plan.md` L29、L46
- `architect/immediate-termination.md` L111–116

MKT 侧撤销/停用确认文案应写明「当前工具调用完成后停止」，不承诺秒级停止。

### D2 人工终止是否允许选安全点：一期不允许，固定 SP1 —— **修改**

**修改后表述**：一期**不向操作者提供选择**，生效级别 = max(SP1, 工具声明的 terminationPolicy 下限)。

**理由**：「固定 SP1」会让声明了更强终止级别（SP2）的工具被降级。契约规定运行时不得选择低于声明的强制级别；高风险工具默认 SP1 或 SP2。

**依据**：`architect/immediate-termination.md` L115（「运行时不得选择低于声明的强制级别」）、L116。

⚠️**冲突**：与 immediate-termination §4 L115 冲突。

### D3 停用订阅时 AWAITING_REVIEW 运行如何处置 —— **修改**

**修改后表述**：按 AWAITING_REVIEW 的两种位置分别处置。

| 类型 | 处置 |
|---|---|
| **执行前**待复核（契约 §6 L232，尚未执行） | 停用时取消，不执行，原因码 `SUBSCRIPTION_STOPPED`，保留证据 |
| **结果后**待复核（已执行，结果未生效） | 不自动驳回，复核记录保留并标记「订阅已停用」。**默认结果不生效、不投递**（fail-closed）。复核人可给出结论以留审计，但要投递须由订阅负责人显式确认（【建议】）。若停用源于撤权、安全吊销或 Release 吊销，一律不投递 |

用户推荐中的「暂停」一词与订阅状态 PAUSED 易混，建议改用「冻结」。

**理由**：
1. 停用的语义是「新任务拒绝 + 运行中立即终止」。执行前待复核的任务在停用后再执行，就违背了这一语义。
2. 结果后待复核如果复核通过即投递，会在停用后产生外部副作用。pd-auto 的推荐（OQ-A03：立即终止并关闭复核）与用户推荐不同，需在本决策中统一。

**依据**：
- `decision-log.md` L29（M-07）
- `architect/automation-subscription-contract.md` L24（AS-INV-07）、L26（AS-INV-09：待复核结果不得作为正常输出投递）、L208、L232、L273、L288（A-06）
- `pd-auto/09-open-questions.md` L14、L47–56（OQ-A03，PENDING）
- pd-mkt 评审 P1-8 与开放问题 Q8

⚠️**冲突**：「暂停待复核」若包含执行前任务的后续执行或结果的自动投递，将与 AS-INV-07 / M-07 冲突。

---

## E. 版本 / 升级

### E1 Listing 下架后已 ACTIVE 订阅继续运行，只禁止新申请 —— **同意**

**理由**：与 Grant 的下架规则一致（不自动撤销、新申请拒绝、可人工撤销），版本固定保证继续运行的确定性。

**补充**：
1. 订阅契约目前没有下架规则，须在 `automation-subscription-contract.md` 边界条件中补写，与 usage-grant §10 对齐。
2. 下架后对该订阅的「编辑（新 revision）」属于新申请，应拒绝。暂停后**恢复**允许（版本固定），但须按契约重新校验审批与版本。
3. 【建议】区分「业务下架」与「安全吊销」（Release 吊销、签名密钥吊销）。后者不适用本条，应 fail-closed 停用。
4. 下架确认弹窗须展示影响面（活跃 Grant / 订阅数），对应 pd-mkt 评审 P2-5。

**依据**：
- `architect/usage-grant-contract.md` L289（Listing 下架：不自动撤销已签发 Grant；新申请拒绝；可人工撤销）
- `architect/automation-subscription-contract.md` L195（恢复需重新校验审批与版本）
- `pd-mkt/04-interaction-spec.md` L88
- `pd-mkt/08-open-questions-and-not-run.md`（PD-MKT-08 推荐 A）
- `business-flow.md` L84、L154（下架展示影响范围）

### E2 编辑 ACTIVE 订阅期间旧 revision 继续；驳回回旧 —— **修改**

**修改后表述**：采用「**活动修订 + 待审修订并存**」模型。
1. 编辑生成待审修订，活动修订**继续运行**。
2. 待审修订审批通过并收到激活回执（ACTIVE）后，原子切换：活动修订归档，后续触发使用新修订，已在运行的任务不热切换。
3. 待审修订被驳回、过期或激活失败时，直接丢弃。活动修订不受影响，**不存在「回旧」动作**，因为它从未停止。
4. 同一时刻最多一个待审修订。

**理由**：业务意图（不中断生产自动化）合理。但现行契约字面写的是「新 revision 必须重新审批；**旧审批失效**」，若照字面理解，编辑一提交旧修订就失去审批依据、必须停跑，与推荐冲突。另外，升级到新 Listing 版本属于新订阅取代旧订阅（ACTIVE → SUPERSEDED），走 SUPERSEDE 路径，不走 A-04 编辑，两者要在契约中分开表述。

**依据**：
- `architect/automation-subscription-contract.md` L20（AS-INV-03「旧审批失效」）、L193（PENDING_APPROVAL → DRAFT：参数变更，旧审批失效）、L200（ACTIVE → SUPERSEDED）、L286（A-04「生成新 revision，旧审批失效」）
- `architect/contract-rework/grant-subscription-state-machine.md` L158（A-T12：新订阅 ACTIVE，旧订阅停止调度）、L224（PARAM_CHANGED「参数变化·旧审批失效」）
- pd-mkt 评审 P2-11 与开放问题 Q7

⚠️**冲突**：与 AS-INV-03 / A-04「旧审批失效」字面冲突。需 Architect 把「旧审批失效」限定为「待审修订的审批失效」，并明确 PARAM_CHANGED 只作用于待审修订、不翻转活动修订。

---

## F. DSH 门禁 / 会话入口

### F1 列表 200 空 vs 403 —— **同意**（已定）

**补充（MKT 落地）**：
1. 列表返回 200 + 空时，DSH 页面无法区分「资源未注册/暂停/吊销」与「确实暂无条目」，须调用 FLT 资源自检状态（R-09～R-21 读取 API 返工中）来渲染 S-REG / 暂停 / 吊销 / 证明过期门禁页。
2. 动作类请求返回 403 `SHR_*` 时渲染对应门禁。
3. 删除 pd-mkt 的「证明 UNKNOWN → 目录只读」态。

**依据**：
- `architect/execution-pool-and-dsh-registration.md` L157–158、L204–209
- `/workspace/eaagp/src/joint-check-rework-task.md` §2（「未注册资源空列表/403 门禁语义」已确认一致）、P0 第 10 项（FLT R-09～R-21）
- pd-mkt 评审 P1-5

### F2 会话启动：DELIV `POST /sessions` vs G-09 `POST /dsh/tasks` —— **同意**

**理由**：架构时序与 E-01～E-06 都以 `POST /sessions` 为会话入口（创建 Session → Manifest → Ready → Lease），G-09 是早期「以 Grant 创建会话 Task」的并行入口，保留会造成双入口。

**补充**：
1. E-01 的实际路径是 `POST /api/v1/market/sessions`，Action 为 `mkt.session.create`，架构时序的处理方也写作 MKT。而 pd-baseline 把会话装载/Ready 划给 DELIV，路径前缀与模块归属需同步澄清（pd-baseline 已记录「路径前缀不一致」）。
2. G-09 从 usage-grant 契约中退役或标注废弃；pd-mkt DSH-03 改为调用 E-01，并带上 B2 的 `orgPositionId`。

**依据**：
- `architect/architecture-design-package.md` L306、L325
- `architect/ready-evidence-schema.md` L124
- `architect/usage-grant-contract.md` L224（G-09）
- `pd-baseline-summary.md` L28、L53
- pd-mkt 评审 P2-16

---

## G. 其他产品决策

### G1 控制台手动触发一期不开放 —— **同意**

**理由**：OQ-32 已关闭，一期触发类型为 SCHEDULE + API。A-07 是外部系统 API 触发，并非控制台手动触发；手动触发需要新增触发类型、Action 和去重口径，超出一期范围。pd-mkt 无手动触发入口，符合要求。

**提示**：`pd-auto/01-page-inventory-and-ia.md` L84 的 AUTO-M03 手动触发与 OQ-32 不一致，需删除或标注二期。

**依据**：
- `OQ-closure-and-parallel-plan.md` L14
- `architect/automation-subscription-contract.md` L112、L289

### G2 P0 优先级准入一期不开放 —— **同意**

**补充（MKT 落地）**：`dispatchPolicy.priority` 是订阅审批参数。MKT 订阅向导的优先级选项须排除 P0，原型当前仅有 P2 选项。服务端（A-01/A-04）须拒绝 P0，并新增明确错误码，防止绕过 UI。本决策同时关闭 pd-auto 的 OQ-A04。

**依据**：
- `architect/automation-subscription-contract.md` L67
- `pd-auto/09-open-questions.md` L15、L58–64
- `pd-mkt/prototype-mkt.html` L1184

### G3 重试 / 死信重放 / 取消排队归 AUTO —— **无意见**

仅提示：死信重放需「授权 + 审计」，Action 需经 SEC 注册（`architect/automation-subscription-contract.md` L277）。

### G4 AUTO 值班角色人员/权限 —— **无意见**

### G5 Event 是否适用能力裁剪；订阅主体是否需要「业务负责人/部门」 —— **修改**

**修改后表述**：
1. **适用裁剪**（同意）。订阅能力集合同样是 RolePackage 声明范围的子集，只减不增，默认最小集；纳入订阅 proposal 与 payloadHash，运行期 PEP 逐调用校验。
2. **订阅主体**【建议】采用「组织岗位或组织单元（部门）」作为权威主体，「业务负责人（个人）」只作为联系人/审批责任人展示，不作为授权主体。主体岗位失效时，订阅按与 Grant 一致的规则处理（建议自动暂停并通知，待 Human 确认）。

**理由**：
1. product-mode-integration 把能力裁剪列为两条线共享，并写明订阅授权对象是「业务负责人/部门」。
2. 订阅契约目前只有 `requestedBy`，没有主体字段，也没有能力子集字段（仅模板 dataScopes），采纳本推荐需要改契约。
3. 用个人字段作主体，人员离岗后订阅会成为孤儿，不符合 M-02「离岗/撤销失效」的组织化原则。

**依据**：
- `product-mode-integration.md` L39（授权对象：订阅主体 = 业务负责人/部门，执行由系统身份完成）、L53（§4.1 能力裁剪为共享能力）、L114（业务负责人在控制台申请订阅）、L125（PR-26 子集）
- `decision-log.md` L24（M-02）
- `OQ-closure-and-parallel-plan.md` L16（OQ-35 默认最小集）
- `architect/automation-subscription-contract.md` L95（仅 `requestedBy`）、L214–217（proposal 字段）
- `functional-spec.md` §12（自动化订阅申请 = 业务用户 △ 业务负责人）
- pd-mkt 评审 P2-12 与开放问题 Q10

### G6 「成功」标签是否设 —— **无意见**

---

## 附：对「用户可直接处理」三项的 MKT 侧备注（供参考，不改变结论）

1. **Action 命名空间**：按「每对象一个权威」原则：
   - Grant / Listing / Subscription 的命令保留 `mkt.*`（如 `mkt.grant.revoke`、`mkt.listing.review`）；
   - 撤权联动的**读模型**建议收敛为 `sec.revocation.read`；
   - Task/TaskRun 执行事实归 RUN（AS-INV-08），人工终止与复核的 Action 是否改为 `run.*` 由 RUN/SEC 定。

   依据：`architect/joint-check-sec-flt.md` L645–652；`architect/automation-subscription-contract.md` L25、L291–292。
2. **错误码对齐**：MKT 侧待对齐项见 pd-mkt 评审 P2-14，例如 `MKT_DSH_RESOURCE_UNREGISTERED`（functional-spec §11）对应契约 `SHR_RESOURCE_NOT_REGISTERED`。
3. **截图数据矛盾**：MKT 侧见 pd-mkt 评审截图 16/23/25/30/34 的条目。
