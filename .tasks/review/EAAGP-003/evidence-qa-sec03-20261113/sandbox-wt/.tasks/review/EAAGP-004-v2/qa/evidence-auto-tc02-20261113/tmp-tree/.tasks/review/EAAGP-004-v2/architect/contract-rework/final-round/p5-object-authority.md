# P5 对象权威与 Action 命名（ReviewTask / TerminationRecord / Compensation / Pool / Resource）

- 文档状态：`proposed`（EAAGP-004-v2 契约修订轮 final-round；**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-12
- 主责：Architect Agent（方案与影响）；**SEC 会签注册表**；**Human 拍板 C-01 扩展**
- 来源：`decisions/consolidated-summary.md` §5 第 1 项、§6 P5；`decisions/adopted-decisions.md` §4（不直接改）；`decision-log.md` §H 第 3 项（C-01：新增 `mkt.*`/`dsh.*` 注册，CONFIRMED）；`joint-check-sec-flt.md` §4.2（L645–L652 命名规则与种子）
- 边界：**只写本文件**；**不改 SEC 注册表**、不改生产代码/Migration/PD/`docs/adr`；不 commit/push；**不伪造 Human 确认**。P5 涉及 Human 已批 C-01，本文件只给方案与影响。
- 效力：本文件不给"已登记"结论；下表所有新增 Action 均为 `PROPOSED_NOT_REGISTERED`。

---

## 0. 一句话结论

按"**每个对象只有一个权威模块**"给对象定权威：Pool/Resource → **FLT**；ReviewTask/TerminationRecord/Compensation → **RUN**；Session/Lease → **DELIV**；ReviewTask 的复核复用 `mkt.automation.review`；ToolRegistry/ToolGrant → **GW**（PD-GW 提案，待确认）。Action 命名**方案 A（H-3）**：已登记/已进入 C-01 种子的前缀（`mkt.*`/`dsh.*`/`sec.*`）**一期不改名**，注册表补 `owner` 元数据；新对象按对象权威模块命名（`run.*`/`sec.*`）。**全模块盘点后**：canonical 74 条 = 种子 36 + 新增 38（另 1 条件）；P5 原"只加 owner / 新增 3～4 条"的影响判断不成立，见 `third-round/c1-c5-fix.md` §5.3/§5.6。

---

## 1. 现状核对（只读证据）

| # | 事实 | 位置 |
|---|---|---|
| R1 | Human 已批准 **C-01 新增 Action：新增 `mkt.*` / `dsh.*` 注册** | `decision-log.md` L95 |
| R2 | 注册表**唯一权威在 SEC**；命名规则 `<module>.<resource>.<verb>`；命令/读/审批权限分开 | `joint-check-sec-flt.md` L645–L647 |
| R3 | 种子已含 `mkt.automation.terminate/review`、`mkt.pool.read/manage`、`mkt.resource.read/manage`、`dsh.resource.*` | 同上 L650–L651 |
| R4 | `mkt.revocation.read/manage` 是 PD 提案；建议读收敛为 `sec.revocation.read` | 同上 L650/L652 |
| R5 | ExecutionPool **归 FLT**，AUTO 只调度；池表归 FLT（修正"归 MKT"） | `OQ-closure-and-parallel-plan.md` §7 D1；`decision-log.md` FLT-D1 |
| R6 | P18 运行监控 / P19 复核队列归 **RUN** | `OQ-closure` §5 OQ-PDRUN-01；`decision-log.md` A6（采纳） |
| R7 | 终止契约已提案 `mkt.session.terminate` / `mkt.automation.terminate` / `mkt.compensation.read/manage` | `immediate-termination.md` §9 T-01/T-02/T-05 |
| R8 | 补偿归属（wave/补偿）仍 OPEN（OQ-SEC-07）；事实倾向 RUN/GW/DSH，SEC 只读投影 | `contract-rework/sec-read-models.md` §7；`contract-rework/README.md` §5 |
| R9 | S-E 已把资源侧 7 个 Action 列明（含 `mkt.resource.suspend`、`mkt.resource.revoke.request`、`sec.resource.revoke.approve` 等） | `decisions/adopted-decisions.md` §6 S-E（见本目录 `s-sec-decisions.md`） |

**矛盾点（已由 H-3 拍板）**：R1 已批 `mkt.*` 注册，R5 把池/资源归 FLT，R6 把复核归 RUN。若严格按"模块前缀=归属模块"，则池/资源/复核的 Action 应改成 `flt.*`/`run.*`，这**等于修改 C-01 已批准内容**。**H-3 = 方案 A**（`mkt.*` 保留 + 注册表 `owner`）已定（`adopted-decisions.md` §7）；方案 B 不采纳。

---

## 2. 对象权威（每对象一个权威）

| 对象 | 权威模块 | 物理归属（建议） | 写入口 | 只读消费方 | 依据 |
|---|---|---|---|---|---|
| **ReviewTask**（复核任务/决策） | **RUN** | `run_review_task` + `run_review_decision` | `POST /review-tasks/{id}/decide`（RUN） | AUTO（调度队列只读）、MKT（订阅详情深链）、SEC（审计） | A6、OQ-PDRUN-01、P19 归 RUN |
| **TerminationRecord**（终止记录：请求/安全点/partial/证据） | **RUN** | `run_termination`（PK `terminationId`，含 `taskId/runId/sessionId`） | 系统写入（终止链）+ 人工命令入口 | DELIV（会话页深链）、MKT（订阅/运行详情）、SEC（审计）、FLT（资源侧处置） | M-07、C3、`immediate-termination.md` §3 |
| **Compensation**（补偿任务/台账） | **RUN**（台账与处置）；副作用证据由 **GW** 提供 | `run_compensation_task` + 关联 `gw_tool_invocation` | 系统创建；处置决策见 §4.3 | SEC（只读投影/审计）、GW（副作用清单）、MKT（只读通知） | `immediate-termination.md` §6；OQ-SEC-07（事实归 RUN/GW） |
| **Pool**（ExecutionPool 定义/配置/容量/候选） | **FLT** | `flt_pool`（若已建 `market_pool` 则改名或声明所有权） | FLT 管理 API | AUTO（只读调度）、MKT（只引用 `poolId`）、RUN（只读运行上下文） | FLT-D1、A7、S-04 |
| **Resource**（DSHResource 注册/attestation/状态） | **FLT** | `flt_dsh_resource` + `flt_resource_attestation` | FLT 注册/管理 API | AUTO（候选）、RUN（运行上下文）、GW/DELIV（门禁）、SEC（吊销裁决） | FLT-D1、OQ-29 方案 A、B8 |
| **Session**（会话创建/Ready/心跳/终止命令） | **DELIV** | `deliv_session` | E-01～E-06（DELIV） | RUN（Task 绑定）、SEC（审计）、FLT（资源门禁） | F2、P8、`ready-evidence-schema.md` |
| **ToolRegistry / ToolGrant / ToolEvidence** | **GW**（PD-GW 提案，待 P5 扩展确认） | `market_tool*` / `tool_grant` | GW 管理 API | RUN/FLT/SEC（只读/审计） | PD-GW §3；`tool-execution-modes.md` |

**争议对象的归属理由（写清楚，避免再次被改）**

- **ReviewTask → RUN**：复核的对象是"某个 `TaskRun` 的被挂起动作"（P1）；复核决策必须与执行事实同域，否则会出现"复核通过但运行已被终止"的跨域竞态。AUTO 的调度队列只显示 `reviewState` 摘要与深链。
- **TerminationRecord → RUN**：终止是**执行事实**（安全点/partial/UNCERTAIN 都是 TaskRun 属性，C3）。DELIV 的会话页展示与 Lease 页展示都是只读投影；命令入口可留在 DELIV（会话生命周期），但**记录权威在 RUN**。
- **Compensation → RUN（台账）+ GW（副作用证据）**：补偿由"终止时已发生/未知的副作用"派生（`immediate-termination.md` §6.2），副作用的**原始事实**在工具调用侧（GW），补偿的**处置任务**归执行域（RUN）。OQ-SEC-07 仍 OPEN，本结论按"事实归 RUN/GW、SEC 只读"提出，**不关闭 OQ**。
- **Pool / Resource → FLT**：FLT-D1 已确认；AUTO 只调度，MKT 只引用。

---

## 3. Action 命名：两个方案

### 3.1 方案 A（推荐，最小改动）

**规则**：**Action 命名空间 ≠ 对象权威**。
- 已登记 / 已进入 C-01 种子的 Action **保持原名**（`mkt.pool.*`、`mkt.resource.*`、`mkt.automation.review/terminate`）；
- 注册表新增 **`owner` 字段**（`FLT`/`RUN`/`MKT`/`SEC`/`DELIV`/`GW`）表达权威，`module` 只表示历史命名空间；
- 新对象新增 Action 时，**按对象权威模块**命名（`run.*` / `sec.*`）。

**优点**：不动 Human 已批 C-01；**已登记种子前缀**不改名；但**未登记**的 `mkt.*`（`listing.*`/`session.*`/`tool.*`/`dispatch.*`）仍需新增登记，旧名/冲突名需收敛（C-5：实际新增 38 条、另 1 条件）。
**缺点**：命名与归属不完全一致（`mkt.pool.*` 由 FLT 持有），需要文档解释与 UI P10 的 `owner` 列。

### 3.2 方案 B（语义最干净，但需 Human 扩 C-01）

**规则**：Action 前缀 = 对象权威模块。
- `mkt.pool.*` → `flt.pool.*`；`mkt.resource.*` → `flt.resource.*`；`mkt.automation.review` → `run.review.*`；
- 保留旧名为 **`aliasOf`（DEPRECATED，只读兼容一个发布周期）**，写命令切到新名。

**优点**：一劳永逸，P10 注册表可自解释。
**缺点**：触碰 C-01（Human 已批），需要 Human 重新确认 + SEC 注册表迁移 + PD 全量按钮/截图/Action 文案返工 + 兼容映射（AC-1 要求"新 Action 全部登记且有旧名映射"）。

### 3.3 推荐

**一期采用方案 A**；把方案 B 列为二期（或 Human 要求时）一次性迁移。原因：① C-01 刚批准，立即改名会重开已关闭决策；② 方案 A 已能消除"对象权威不清"，Action 命名只是表层；③ 兼容映射成本远高于收益。

---

## 4. Action 清单（提案，全部 `PROPOSED_NOT_REGISTERED`）

### 4.1 既有（保留原名）+ 权威标注

| Action | 对象 | 权威（`owner`） | 类型 | 状态 |
|---|---|---|---|---|
| `mkt.pool.read` / `mkt.pool.manage` | Pool | **FLT** | 读 / 命令 | 种子已有（C-01） |
| `mkt.resource.read` / `mkt.resource.manage` | Resource | **FLT** | 读 / 命令 | 种子已有 |
| `mkt.automation.review` | ReviewTask | **RUN** | 读+命令（decide 走同一 Action 或拆读/命令，见 4.2） | 种子已有 |
| `mkt.automation.terminate` | Termination（Event 运行） | **RUN** | 命令 | 种子已有 |
| `mkt.session.terminate` | Termination（Session） | **DELIV**（命令）/ RUN（记录） | 命令 | 提案（termination T-01） |
| `sec.revocation.read` | 撤权读模型 | **SEC** | 读 | H-3 已定：`mkt.revocation.read` **DEPRECATED**，新代码只用 `sec.revocation.read`；PD-SEC 需改 |
| `dsh.resource.register/attest/heartbeat` | Resource（自家资源） | **FLT** | 资源身份 | 种子已有 |

### 4.2 ReviewTask 的 Action 细化（建议）

| Action | 用途 | 说明 |
|---|---|---|
| `mkt.automation.review`（唯一） | 复核队列读 + 决策（H-3：一期**不拆**） | 只登记这一条；`run.review.read`/`run.review.decide` **不新增**，PD 的旧名按 alias 处理 |

**SoD**：复核人 ≠ 运行发起人/订阅申请人（PDP 校验）；复核人角色由 `reviewPolicy.reviewerRole` 约束。

### 4.3 Compensation 的 Action（**H-3 已定 C-1**）

| 子方案 | Action | 优点 | 缺点 |
|---|---|---|---|
| **C-1（H-3 已定）** | 读：`run.compensation.read`（新）；处置：`sec.compensation.approve`（新，走 **approvals 现有链**，不新增 kind，复用 `approval_type` 语义） | 职责分离清晰（RUN 台账 / SEC 审批）；不新增第 5 类 kind | 需要 SEC 确认 `approvals` 可承载"compensation"类型而不新增 kind；OQ-SEC-07 仍 OPEN |
| C-2（不采纳） | ~~`run.compensation.manage`~~ | — | 与 H-3 冲突；不登记 |

### 4.4 TerminationRecord 的 Action

| Action | 用途 | 说明 |
|---|---|---|
| `run.termination.read`（新增） | 只读终止记录/证据摘要（RUN 页面） | 与 `mkt.session.terminate`/`mkt.automation.terminate` 分离（读/命令分离，符合 R2） |
| `sec.audit.read`（已有） | 审计员查终止证据 | 敏感原文另授权 |

### 4.5 注册表拟登记条目：增量清单 + 指向全量盘点

全量 canonical 74 条见 `third-round/c1-c5-fix.md` §5.3 表 A（A～G）；本节只列**增量与 owner 回填**，不重复 74 行。

**批次 1：36 条种子补 `owner`（不改名）**
- SEC 15 条：`sec.approval.*`、`sec.principal.*`、`sec.revocation.read/approve`、`sec.bulk-revocation.read/retry`、`sec.key.read/manage`、`sec.action.read`、`sec.audit.read/export`。
- MKT 18 条：`mkt.grant.read/request/revoke/approve/bulk-revoke.request`、`mkt.automation.subscribe/approve/manage/read/trigger/terminate/review`、`mkt.listing.review`、`mkt.catalog.read`、`mkt.pool.read/manage`、`mkt.resource.read/manage`。
- DSH 3 条：`dsh.resource.register/attest/heartbeat`。

**批次 2：38 条新增**
- SEC 4：`sec.ca.manage`、`sec.resource.revoke.approve`、`sec.resource.revoke.breakglass`、`sec.compensation.approve`。
- MKT 8：`mkt.grant.manage`、`mkt.listing.read/create/update/submit/unlist`、`mkt.resource.suspend`、`mkt.resource.revoke.request`。
- Session 5：`mkt.session.create/read/ready/heartbeat/terminate`。
- AUTO 4：`mkt.automation.dispatch.read/cancel/retry/replay`。
- GW 13：`mkt.tool.read/manage/activate/revoke/review`、`mkt.tool.grant.read/revoke/create`、`mkt.tool.execute`、`mkt.tool.executor.read`、`mkt.tool.health.manage`、`mkt.tool.evidence.read/export`（其中 `mkt.tool.review` 条件：OQ-GW-01）。
- RUN 4：`run.run.read`、`run.evidence.read`、`run.termination.read`、`run.compensation.read`。

**批次 3：条件 1 条**
- `run.lease.read`：仅当 A5 保留 RUN-07/08 只读 Lease 页面时登记；否则不登记。

> **禁止**：本文件不写注册表、不声称已登记、不改 `PROPOSED_NOT_REGISTERED` 的页面标注。

---

## 5. 影响分析

| 影响面 | 方案 A（H-3 已定） | 方案 B（不采纳） |
|---|---|---|
| Human 已批 C-01 | 命名不变；**登记量 = 36 种子补 owner + 38 新增（另 1 条件）**，不是 3～4 条 | **需 Human 重新确认** |
| SEC 注册表迁移 | 36 条补 `owner`；38 条新增；13 组收敛/废弃/别名；分 3 批 | 重命名 + `aliasOf` + 迁移脚本 + 旧名映射（AC-1） |
| PD 页面（MKT/AUTO/RUN/FLT/SEC/GW/DELIV） | **7 个包**需改 13 组 Action 名/收敛；按钮、验收、截图、深链同步 | 全量按钮/文案/截图/Action 名返工 |
| T4-CGATE | `owner` 必填 + canonical allowlist + `ACTION_NOT_REGISTERED` + alias 解析 | 需新旧名映射规则 + 兼容窗口 |
| 审计/事件 | 事件名不受影响；历史审计旧 Action 名必须 alias 可查 | 历史审计里旧 Action 名需可查（只读映射） |
| 风险 | **P5 原影响判断低估**；未登记 Action 上线即 403，阻塞 4 PD 验收；`mkt.session.*`/`mkt.tool.*` 是新增阻塞点 | 重开已关闭决策 + 兼容期长 |
| 批次 | 批次 1：36 种子+owner；批次 2：38 新增；批次 3：条件 1（`run.lease.read`） | — |

---

## 6. 决策卡（C-01 扩展；**H-3 已定**）

| # | 问题 | 选项 | 推荐 | 影响 |
|---|---|---|---|---|
| **H-1** | Action 命名与对象权威不一致是否可接受（方案 A） | ☐ A 接受（`mkt.*` 保留，注册表加 `owner`）　☐ B 改名（`flt.*`/`run.*`） | **A** | A 不改 C-01；B 需重开 C-01 + 迁移 |
| **H-2** | 是否新增 `run.termination.read` / `run.compensation.read` | ☐ 新增　☐ 复用 `mkt.automation.read` | 新增（读/命令分离） | 增加 2 条注册 |
| **H-3** | 补偿处置走审批链（C-1）还是双人命令（C-2） | ☐ C-1　☐ C-2 | **C-1**（配合 OQ-SEC-07） | 决定是否新增 `sec.compensation.approve` |
| **H-4** | `mkt.revocation.read` 是否收敛为 `sec.revocation.read` | ☐ 收敛　☐ 保留 | 收敛（R4） | PD-SEC P03/P04 读权限调整 |
| **H-5** | ReviewTask 读/命令是否拆分 | ☐ 拆（`run.review.read`）　☐ 不拆 | 一期不拆 | 少一条注册 |

**决策状态（不代签）**：H-1～H-5 已由 Human 于 2026-11-12 决策（`decisions/adopted-decisions.md` §7 H-3）：
- H-1 = **A**（`mkt.*` 保留 + 注册表 `owner`）；
- H-2 = **新增** `run.termination.read` / `run.compensation.read`；
- H-3 = **C-1**（`run.compensation.read` + `sec.compensation.approve`）；
- H-4 = **收敛** `mkt.revocation.read` → `sec.revocation.read`；
- H-5 = **一期不拆**（`run.review.read` 不新增，复核统一 `mkt.automation.review`）。

> 本文件不代替 Human 签批；`design-review-decision-table.md` 签批栏仍为空。

> 在 Human 签批前，本文件所有新增 Action 保持 `PROPOSED_NOT_REGISTERED`，任何实现不得据此创建 Action 或放开命令。

---

## 7. 与其它交付的边界

| 主题 | 本文件 | 其它 |
|---|---|---|
| 资源吊销 7 Action 明细 | 只引用清单（§4.5） | `s-sec-decisions.md`（S-E 定稿） |
| 池/资源物理表与候选 | 只定权威 | `d5-pool-candidate-contract.md`、`execution-pool-owner-fix.md` |
| 复核闸门/挂起/占槽 | 只定 ReviewTask 权威 | `p1-review-gate.md` |
| 终止状态机/partial | 只定 TerminationRecord 权威 | `p3-attestation-and-state.md` |
| 补偿流程细节 | 只定台账权威与 Action | `immediate-termination.md` §6、`sec-read-models.md` §7（OQ-SEC-07） |
| 注册表实现 | **不做** | SEC（T4-CGATE） |

---

## 8. NOT RUN / 未执行

- 未修改 SEC 注册表、未登记任何 Action、未创建表/API；未改 PD/ADR/架构基线；未 commit/push。
- **不代签**：P5 决策卡 H-1～H-5 按 `decisions/adopted-decisions.md` §7 **H-3** 记录为已定（方案 A / 新增 2 读 / C-1 / 收敛 / 一期不拆）；`design-review-decision-table.md` 签批栏仍为空。C-01 的既有批准**未被扩展**（新增 38 条仍为 `PROPOSED_NOT_REGISTERED`）。
- 未跑机读校验（`cross-domain-joint-review-check.py`）与任何测试。
