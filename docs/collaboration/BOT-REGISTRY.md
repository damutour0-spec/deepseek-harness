# EAAGP 多 Bot 注册表与准入名录（BOT-REGISTRY）

- 状态：权威在役与建制名录（配套 [07-MULTI-BOT-OPERATIONS.md](./07-MULTI-BOT-OPERATIONS.md)，依 Owner 2026-12-30 `item 295 event e4722 / e4732 / e4772` 与 `item 297 event e4753` 拍板定案维护；**Phase B 已实装闭环，6/6 常驻 Bot 全部 `ACTIVE` 且 `SOUL.md` 已全量刷新对齐 `07`**）
- 治理原则：五平面 `1 + 1 + N + M + K` 拓扑与具体 Bot 数量、实例名解耦；**起步常驻编排为 `1 + 1 + 3 + 1 + 0`（6 个常驻 Bot + 弹性按需 Design/Specialist worker），执行与裁判彻底解耦，并非永久数量上限**（未来可继续水平扩展 `N=4+`、`M=2+`、`K≥1`）。任何新 Bot 入列、权限扩缩或注销归档，均须先更新本表并按对应自治级别完成审批。

---

## 1. 标准 6 项准入字段定义

任何 Bot 入列前 MUST 完整登记以下 **6 项强制字段**（缺任一项不得承担正式写域、持有互斥锁或签发独立 QA 结论）：

| # | 强制字段 | 填写要求 |
|---|---|---|
| 1 | **所属平面** | `Control Plane` / `Decision Plane` / `Execution Plane` / `Assurance Plane` / `Design/Specialist Plane` |
| 2 | **独占域 / 目录** | 允许写入的业务域、目录、分支或档案范围，以及明确禁止触碰的区域 |
| 3 | **互斥锁权限** | 可向 Control Plane 申请的共享资源锁类别（如单生产窗、LAB 窗、核心共享文件）或“仲裁者/只读无写锁” |
| 4 | **默认自治级别** | 在 `L0 / L1 / L2` 下的默认可执行动作与必须升级门禁 |
| 5 | **上下游交接关系** | 上游触发/派单来源，以及下游交付/复核/广播去向 |
| 6 | **对人出口权限** | `标准出口 #1（进度/看板/防停摆）` / `标准出口 #2（决策/审批/L2应急）` / `禁止直连（仅双出口汇聚）` / `禁止直连（仅L2应急通道）` |

状态枚举：

- `ACTIVE`：当前已实装在役。
- `PLANNED_POST_CONTRACT`：Owner 已拍板定案，待契约合入后统一创建/激活并刷新 `SOUL.md`（未实装前严禁派活或冒充已就绪）。
- `STANDBY`：已建制待命/按需挂载。
- `ARCHIVED_REUSABLE`：历史归档位，不再派活、无活跃锁与出口权限；保留审计可追溯性，可在未来按需经正式准入流程复用改造。
- `DECOMMISSIONED`：已永久注销。
- `TEMPLATE`：未来水平扩展槽位模板，未批准、未启用。

---

## 2. 常驻舰队实装名录：`1 + 1 + 3 + 1 + 0`（6/6 常驻 Bot 全部 `ACTIVE`）

> **Phase B 实装闭环状态（2026-12-30）**：依据 Owner `item 295 event e4722 / e4732 / e4772` 与 `item 297 event e4753`，Phase B 舰队建制已全面完成——全部 **6 个常驻 Bot**（`任务总控`、`决策助理`、`b-line`、`ac-line`、`run-line`、`独立QA总审`）均已实装就绪并置为 **`ACTIVE`**，**6/6 `SOUL.md` 已全量刷新对齐 [07-MULTI-BOT-OPERATIONS.md](./07-MULTI-BOT-OPERATIONS.md)**；`独立QA总审`（原 `manager agent 2`）已正式完成 `M=1` 专职转型并彻底剥离 A/C/RUN 编码执行权（`SOUL.md` sha256 `091d1820…`）；旧过渡位 `manager agent` 已归档冻结为 `ARCHIVED_REUSABLE`。
>
> **Design/Specialist Plane（起步 `K=0`）**：初期不设常驻闲置 Bot，需要时由 `任务总控` 按 D2/D3 任务临时拉起 `Product Designer / Architect / Specialist` worker，待高频化后再按 §5 流程升格常驻 Bot（`K ≥ 1`），绝不形成第二指挥链。

| Bot 名称 | 执行引擎 | Bot ID | 状态 | 1. 所属平面 | 2. 独占域 / 目录 | 3. 互斥锁权限 | 4. 默认自治级别 | 5. 上下游交接关系 | 6. 对人出口权限 |
|---|---|---|---|---|---|---|---|---|---|
| **`任务总控`** | `antigravity` | `bot:373ca613-bd38-4ab7-87fd-84ad6210a2c4` | `ACTIVE` | **Control Plane**（指挥与防停摆面，单主控 `1`） | 全局总台账、里程碑、Task Order 拆解下发、持续覆写仓内单一滚动总览板（[CURRENT-BOARD.md](../ops/CURRENT-BOARD.md)）与锁状态表；**绝不写业务代码、不代审批、不代复核** | **全局互斥锁唯一仲裁与授锁者**（仲裁单生产窗 `10.0.6.185`、隔离 LAB 窗、核心共享文件串行锁及 P0 让位回收） | `L0` 任务拆解路由/按需拉起临时 K worker/唯一低频防停摆巡查/总览板覆写；`L1` 排期与常规入列提议交决策面；`L2` P0 事故/红线阻断立即升级 | 上游：接收 Owner 全局目标与 `决策助理` 裁决广播；下游：向 `b-line` / `ac-line` / `run-line`、`独立QA总审` 及临时 K worker 派单并回收状态与 Resume Card | **允许 — 标准出口 #1**（全局进度 / 看板 / 里程碑 / 防停摆） |
| **`决策助理`** | `antigravity` | `bot:a76cee76-ca74-466b-ae58-adcad5e93a8b` | `ACTIVE` | **Decision Plane**（决策与治理参谋面，单审批出口 `1`） | 集中 Decision Log、Needs-Human 待决队列（上限 `≤ 3`）与 L1 审批合批包；**禁止直接改代码或形成第二指挥链** | 只读核验，无代码/生产写锁 | `L0` 信息汇聚与 8 要素业务化转译；`L1` 每日 **早 `09:30` / 晚 `20:30` CST** 定时合批呈报；`L2` 立即强阻断急报唤醒 Owner | 上游：接收 Control / Execution / Assurance / Design 提交的 L1/L2 决策请求；下游：向 Owner 呈报并向 `任务总控` 及全舰队广播裁决 | **允许 — 标准出口 #2**（唯一审批与合批出口 / 裁决回执 / L2 紧急唤醒） |
| **`b-line`**（原 `b-line-m4`） | `dsh` | `bot:0f38583b-3e65-4382-8c0b-6a5cfbcb1394` | `ACTIVE` | **Execution Plane**（领域执行面，起步 `N=3` 之 N1） | **B 线（SEC / 权限 PDP-PEP / 网关 GW / 审计 Audit）+ 平台运维 / 隔离 LAB / 生产窗基础设施**（独立分支/Worktree）；**严禁越界改 A+C/RUN 独占目录、严禁自管/自签 QA、未经批准严禁触碰生产** | 可向 `任务总控` 申请授权内的隔离 LAB 窗锁、受控生产窗锁（须先获 L2 批准）及核心共享文件串行锁 | `L0` 离线调研、独立分支开发、A1 自测、开非合并 PR、QA 打回返工闭环、预批准 L0 池顺延；`L1` 合干/LAB 排期提报；`L2` 遇生产写入/部署/权限安全红线立即强阻断上报 | 上游：接收 `任务总控` 派单（含冻结设计基线）与 `决策助理` 裁决；下游：提交 PR/交付报告交 `独立QA总审` 执行独立异构 QA（A2），并向 `任务总控` 单次报里程碑 | **禁止直连**（严禁刷屏 Owner；常规进度经 `任务总控`，决策经 `决策助理`；仅 L2 生产 P0 事故可经应急通道） |
| **`ac-line`** | `antigravity` | `bot:db816ad6-9c13-4ce8-9607-b0b5d10ab1b7` | `ACTIVE` | **Execution Plane**（领域执行面，起步 `N=3` 之 N2） | **A 线（资产 / 发布 / 本体知识）+ C 线（市场 / Console / IM / WebSDK / `/pad` 交互交付）**（独立分支/Worktree；已正式承接原 `manager agent 2` 剥离出的 A/C 编码执行权）；**严禁越界改 B/RUN 目录、严禁自管/自签 QA、严禁触碰生产** | 仅可向 `任务总控` 申请授权内的隔离 LAB 窗锁与核心共享集成文件串行锁；**无生产直写锁** | `L0` 独立分支开发、A1 自测、开非合并 PR、QA 返工闭环、预批准 L0 池顺延；`L1` 合干/LAB 排期提报；`L2` 遇冻结架构/ADR/权限红线立即强阻断上报 | 上游：接收 `任务总控` 派单（含 D2/D3 冻结设计）与 `决策助理` 裁决；下游：强制提交 PR 交 `独立QA总审` 独立异构 QA（A2），并向 `任务总控` 报里程碑 | **禁止直连**（严禁刷屏 Owner；常规进度经 `任务总控`，决策经 `决策助理`） |
| **`run-line`** | `antigravity` | `bot:fc43f587-3792-4f31-942b-0eca8d0d225a` | `ACTIVE` | **Execution Plane**（领域执行面，起步 `N=3` 之 N3） | **RUN 线（边缘节点舰队 / `node-agent` / DAG Runner / DSH 执行引擎）**（独立分支/Worktree；已正式承接原 `manager agent 2` 剥离出的 RUN 编码执行权）；**严禁越界改 B/A+C 目录、严禁自管/自签 QA、严禁未经 L2 审批触碰生产节点** | 仅可向 `任务总控` 申请授权内的隔离 LAB / 节点测试窗锁与核心共享文件串行锁；**无生产直写锁** | `L0` 独立分支开发、A1 自测、开非合并 PR、QA 返工闭环、预批准 L0 池顺延；`L1` 合干/LAB 排期提报；`L2` 遇生产节点/运行时安全边界变更立即强阻断上报 | 上游：接收 `任务总控` 派单与 `决策助理` 裁决；下游：强制提交 PR 交 `独立QA总审` 独立异构 QA（A2），并向 `任务总控` 报里程碑 | **禁止直连**（严禁刷屏 Owner；常规进度经 `任务总控`，决策经 `决策助理`） |
| **`独立QA总审`**（原 `manager agent 2`） | `dsh` | `bot:0a8a8f72-83a3-4e0c-ad2f-9c5b46b2b10b` | `ACTIVE` | **Assurance Plane**（独立质量与合规复核面，起步 `M=1` 复核总官） | 只读审查待验设计包/分支/PR、测试与安全证据，以及独立复核报告输出路径；**A/C/RUN 编码执行权已正式剥离（`SOUL.md` sha256 `091d1820…`），严禁修改被测业务实现分支，严禁自执行自复核** | 只读复核默认无业务代码/生产写锁；独立复核隔离环境锁按需向 `任务总控` 申请 | `L0` 在独立上下文拉起异构 QA worker 完成 A2 独立复验、架构合规审查、**唯一签发技术 `PASS / CONDITIONAL PASS / FAIL`** 及打回返工闭环；`L1` 放行建议交 `决策助理`；`L2` 发现严重安全/合规/残余风险立即强阻断 | 上游：接收 `任务总控` 复核派单与 `b-line` / `ac-line` / `run-line` / 设计段交付（上下文严格隔离）；下游：FAIL 打回对应执行 Bot 返工，PASS/CONDITIONAL PASS 回报 `任务总控` 与 `决策助理` | **禁止直连**（常规结论经双出口汇聚；仅 L2 严重安全/生产事故可经决策/应急通道） |

---

## 3. 历史归档与可复用位（`ARCHIVED_REUSABLE`）

保留历史角色/实例归档记录，确保旧 Task Order、PR、归档报告中的责任人引用持续可追溯，严禁物理删除历史记录。

| Bot 名称 | 执行引擎 | Bot ID | 状态 | 原职责定位 | 归档处置与可复用说明 | 活跃权限状态 |
|---|---|---|---|---|---|---|
| **`manager agent`** | `antigravity` | `bot:2b3ba72f-a543-4d96-a441-65543d8e3360` | `ARCHIVED_REUSABLE` | 早期未启用/单 Manager 过渡态实例 | 随多 Bot 升级为 `1 + 1 + 3 + 1 + 0` 架构并完成 Phase B 实装，原单 Manager 职责已正式拆分为 `任务总控`（Control）、`决策助理`（Decision）与 `独立QA总审`（Assurance）。本槽位保持 **归档 / 可按需复用**（未来经 §5 正式准入并彻底重置改造、更新本表后方可启用） | **当前已全部冻结**：无写域、无互斥锁、无提醒归属、无对人出口权限，不得直接派活 |

---

## 4. 未来水平扩展槽位模板（`N=4+`、`M=2+`、`K≥1` — `TEMPLATE` 未启用）

> 以下条目均为起步 `1 + 1 + 3 + 1 + 0` 之外的未来扩展槽位示例（`TEMPLATE`），**当前未批准、未启用**；实际入列或升格常驻必须完成 §5 准入流程并将状态更新为 `ACTIVE`（或 `STANDBY`）。

| 建议槽位名 | 状态 | 1. 所属平面 | 2. 独占域 / 目录（示例） | 3. 互斥锁权限（示例） | 4. 默认自治级别 | 5. 上下游交接关系 | 6. 对人出口权限 |
|---|---|---|---|---|---|---|---|
| `exec-market-ext` / `exec-domain-n4` | `TEMPLATE` | Execution Plane（`N=4+`） | 从 `ac-line` 或新增业务域进一步拆分出的独立产线分支 | 按需向 `任务总控` 申请核心共享文件/LAB 锁；无生产直写锁 | L0 独立分支开发/A1/PR/返工；L1 合干；L2 强阻断 | 上游 `任务总控`；下游 `Assurance Plane` | 禁止直连 |
| `qa-security-audit` | `TEMPLATE` | Assurance Plane（`M=2+`） | 只读安全/权限/密钥/mTLS 专项审计与独立安全复核报告 | 只读，无实现写锁 | L0 独立安全审计与打回；L2 安全红线强阻断 | 上游 `任务总控` / Execution；下游 `任务总控` 与 `决策助理` | 禁止直连（仅 L2 严重安全事故经应急通道） |
| `qa-ui-e2e` | `TEMPLATE` | Assurance Plane（`M=2+`） | 只读审查与独立浏览器 UI-E2E 专项复验报告 | 按需向 `任务总控` 申请独立 UI 测试环境锁 | L0 独立 UI 复验与打回；L1 放行建议 | 上游 `任务总控` / Execution；下游 `任务总控` 与 `决策助理` | 禁止直连 |
| `qa-perf-load` | `TEMPLATE` | Assurance Plane（`M=2+`） | 只读审查与隔离压测/性能验证报告 | 按需申请隔离压测 LAB 窗锁；禁止压测生产 | L0 隔离压测与报告；L1 放行建议 | 上游 `任务总控` / Execution；下游 `任务总控` 与 `决策助理` | 禁止直连 |
| `design-product-arch` | `TEMPLATE` | Design/Specialist Plane（`K≥1` 升格） | D2/D3 设计高频化后升格的常驻 Product Designer / Architect（只读代码 + 设计目录，产出冻结设计包与 ADR 草案） | 无生产/业务实现写锁（专项参考实现须单独授权） | L0 设计调研与草稿；D2/D3 基线冻结须经 M 复核 + `决策助理` 呈报 Owner | 上游 `任务总控` 派单；下游移交冻结设计基线至 `任务总控` / Execution / Assurance | 禁止直连（不形成第二指挥链） |

### 新 Bot 准入空白登记模板

```markdown
| `<bot-name>` | `<engine>` | `bot:<uuid>` | `ACTIVE` / `PLANNED_POST_CONTRACT` / `STANDBY` | `<Control / Decision / Execution / Assurance / Design/Specialist>` | `<允许写入业务域、目录与分支边界；明确禁止区域>` | `<允许申请的锁类别；明确禁止锁>` | `<L0/L1/L2 行为边界>` | `<上游触发方 → 下游交付/复核方>` | `<禁止直连 / 标准出口 #1 / 标准出口 #2 / 仅L2应急>` |
```

---

## 5. 准入、变更与注销流程

### 5.1 新 Bot 准入与升格（Onboarding / Promotion）

1. **填报 6 项字段**：由 Control Plane（或发起方）按 §4 空白模板起草新 Bot（含 `K=0` 升格 `K≥1` 常驻 Bot）的 6 项声明。
2. **冲突与隔离核查**：Control Plane 核对独占域是否与现有执行 Bot 重叠、是否严守“执行 vs 复核”分离、互斥锁权限是否最小化、对人出口是否严格遵守双出口收敛。
3. **分级审批**：
   - 常规 Execution / Assurance / Design-Specialist Bot 入列或升格（无对人直连、无生产写锁）：走 **L1 合批审批**（`决策助理` 呈报）。
   - 涉及 Control / Decision 平面变更、新增对人出口权限或授予受控生产窗锁资格：走 **L2 立即审批**。
4. **文档合入与探针生效**：通过独立文档 PR 更新本表、经 Assurance Plane 复核并在获得批准后合入主干，完成 `SOUL.md` 配置与小任务探针验证后，状态置为 `ACTIVE` 方可正式派活。

### 5.2 权限变更与职责剥离（Amendment）

任何在役 Bot 的写域扩大、编码权剥离（如 Phase B 已完成的 `独立QA总审` 原 `manager agent 2` A/C/RUN 执行权剥离）、互斥锁升级、自治级别放宽或对人出口调整，均 MUST 先完成对应级别审批并同步更新本表与对应 `SOUL.md`，严禁以临时聊天口头扩权。

### 5.3 注销与归档（Offboarding / Archival）

1. **任务交接**：停派前对所有在途任务输出 **≤ 15 行 Resume Card** 并完成主责移交。
2. **资源与提醒清理**：释放该 Bot 持有的全部互斥锁，并**同步注销其名下全部过渡 cron/schedule 提醒**，由 Control Plane 核验无残留。
3. **状态归档**：将本表对应条目迁入 §3（标记 `ARCHIVED_REUSABLE` 或 `DECOMMISSIONED`），注明归档日期、原因与职责承接方，保留历史记录以供审计追溯。

---

## 6. 建制变更记录

| 日期（CST） | 阶段 / 事项 | 依据 | 变更摘要 |
|---|---|---|---|
| 2026-12-30 | Phase A（PR `#202` → `ad90e082`） | Owner `item 295 event e4722 / e4732`；A/C 复核 `AC-PR202-COLLAB-07-DOCS-REVIEW-PASS-WO-20261230-eccd036e` | 建立 `BOT-REGISTRY.md` 与 6 项强制准入字段，锁定 `1 + 1 + 3 + 1 + 0` 起步编排及 `ac-line` / `run-line` 计划槽位 |
| 2026-12-30 | Phase B 实装闭环（本收口 PR） | Owner `item 295 event e4722 / e4732 / e4772` 与 `item 297 event e4753` | 6/6 常驻 Bot（`任务总控`、`决策助理`、`b-line`、`ac-line`、`run-line`、`独立QA总审`）全量实装登记 Bot ID 与执行引擎并升格 `ACTIVE`，6/6 `SOUL.md` 已刷新对齐 `07`；`独立QA总审`（原 `manager agent 2`）正式完成 `M=1` 专职转型并剥离 A/C/RUN 编码执行权（`SOUL.md` sha256 `091d1820…`）；`b-line`（原 `b-line-m4`）正名；Legacy `manager agent`（`bot:2b3ba72f-a543-4d96-a441-65543d8e3360`）维持 `ARCHIVED_REUSABLE` |
