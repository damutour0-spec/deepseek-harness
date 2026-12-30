# EAAGP 多 Bot 注册表与准入名录（BOT-REGISTRY）

- 状态：权威在役名录（配套 [07-MULTI-BOT-OPERATIONS.md](./07-MULTI-BOT-OPERATIONS.md)）
- 治理原则：五平面 N-Bot 拓扑与具体 Bot 数量、实例名解耦；**当前在役 4 个 Bot 为现阶段实际部署快照，并非拓扑上限**。任何新 Bot 入列、权限扩缩或注销归档，均须先更新本表并按对应自治级别完成审批。

---

## 1. 标准 6 项准入字段定义

任何 Bot 入列前 MUST 完整登记以下 **6 项强制字段**（缺任一项不得承担正式写域、持有互斥锁或签发独立 QA 结论）：

| # | 强制字段 | 填写要求 |
|---|---|---|
| 1 | **所属平面** | `Control Plane` / `Decision Plane` / `Execution Plane` / `Assurance Plane` / `Design/Specialist Plane` |
| 2 | **独占域 / 目录** | 允许写入的目录、分支或档案范围，以及明确禁止触碰的区域 |
| 3 | **互斥锁权限** | 可向 Control Plane 申请的共享资源锁类别（如单生产窗、LAB 窗、核心共享文件）或“仲裁者/只读无写锁” |
| 4 | **默认自治级别** | 在 `L0 / L1 / L2` 下的默认可执行动作与必须升级门禁 |
| 5 | **上下游交接关系** | 上游触发/派单来源，以及下游交付/复核/广播去向 |
| 6 | **对人出口权限** | `标准出口 #1（进度/看板/防停摆）` / `标准出口 #2（决策/审批/L2应急）` / `禁止直连（仅双出口汇聚）` / `禁止直连（仅L2应急通道）` |

状态枚举：`ACTIVE`（在役）、`STANDBY`（待命/按需挂载）、`ARCHIVED`（历史归档，保留审计可追溯性，不再派活）、`DECOMMISSIONED`（已注销）、`TEMPLATE`（未来扩展槽位模板，未启用）。

---

## 2. 当前在役 Bot 名录（ACTIVE）

> 说明：以下为截至 2026-12-30 的当前在役快照；Execution（`N`）、Assurance（`M`）、Design/Specialist（`K`）均可按 §4 槽位模板与 §5 准入流程水平扩展。

| Bot 名称 | 状态 | 1. 所属平面 | 2. 独占域 / 目录 | 3. 互斥锁权限 | 4. 默认自治级别 | 5. 上下游交接关系 | 6. 对人出口权限 |
|---|---|---|---|---|---|---|---|
| **`任务总控`** | `ACTIVE` | **Control Plane**（指挥与防停摆面，单主控） | 全局总台账、持续覆写总览板、跨线路由与锁状态表；**禁止直接修改业务代码与生产环境** | **全局互斥锁唯一仲裁与授锁者**（仲裁生产窗、LAB 窗、核心共享文件锁及 P0 让位回收） | `L0` 路由/防停摆巡查/总览板覆写；`L1` 排期与常规入列提议交 Decision Plane；`L2` P0 事故/红线阻断立即升级 | 上游：接收 Owner 全局目标与 Decision Plane 裁决广播；下游：向 Execution / Assurance / Design 路由任务并回收状态与 Resume Card | **允许 — 标准出口 #1**（全局进度 / 看板 / 里程碑 / 防停摆） |
| **`决策助理`** | `ACTIVE` | **Decision Plane**（决策与治理参谋面，单审批出口） | 集中 Decision Log、Needs-Human 待决队列（上限 `≤3`）与 L1 审批合批包；**禁止直接修改业务代码或下达第二指挥链** | 只读核验，无代码/生产写锁 | `L0` 信息收集与 8 要素转译；`L1` 每日 `09:30 / 20:30 CST` 定时合批呈报；`L2` 立即强阻断唤醒 Owner | 上游：接收 Control / Execution / Assurance / Design 提交的 L1/L2 决策请求；下游：向 Owner 呈报并向 Control Plane 及全舰队广播裁决 | **允许 — 标准出口 #2**（决策 / 审批合批 / 裁决回执 / L2 紧急唤醒） |
| **`b-line-m4`** | `ACTIVE` | **Execution Plane**（领域执行面，可扩展 `N`） | 按已审批 Task Order / 授权分配的独立分支、Worktree 及业务域目录（代码/测试/文档）；**禁止未经锁仲裁改共享集成边界文件、禁止触碰生产与未授权目录** | 可向 Control Plane 申请任务授权内的隔离 LAB 窗锁或共享集成文件串行锁；**无生产环境直写锁** | `L0` 离线调研、独立分支开发/单测、开非合并 PR、内部 QA 返工闭环、预批准 L0 池顺延；`L1` 合入主干/LAB 排期提报；`L2` 遇生产/安全/架构变更立即停工上报 | 上游：接收 Control Plane 任务路由与 Decision Plane 裁决；下游：提交 PR/交付报告至 Assurance Plane 独立复核，并向 Control Plane 回报里程碑 | **禁止直连**（严禁刷屏 Owner；常规进度经 `任务总控`，决策经 `决策助理`） |
| **`manager agent 2`** | `ACTIVE` | **Assurance Plane**（独立质量与合规复核面，可扩展 `M`） | 只读审查待验分支/PR、测试证据与文档，以及独立 QA 复核报告输出路径；**严禁修改被测业务实现分支代码** | 只读复核默认无代码/生产写锁；独立复核隔离环境锁按需向 Control Plane 申请 | `L0` 独立测试/代码与合规复核、签发技术 `PASS / CONDITIONAL PASS / FAIL` 及打回返工闭环；`L1` 放行建议交 Decision Plane；`L2` 发现严重安全/合规/残余风险立即强阻断 | 上游：接收 Execution Plane 交付与 Control Plane 复核派单（与执行上下文严格隔离）；下游：FAIL 打回 Execution 返工，PASS/CONDITIONAL PASS 回报 Control 与 Decision Plane | **禁止直连**（常规结论经双出口汇聚；仅 L2 严重安全/生产事故可经 Decision Plane 应急通道） |

---

## 3. 历史归档位（ARCHIVED）

保留历史角色/实例归档记录，确保旧 Task Order、PR、归档报告中的责任人引用持续可追溯，严禁物理删除历史记录。

| Bot 名称 | 状态 | 原职责定位 | 归档原因与职责承接 | 活跃权限状态 |
|---|---|---|---|---|
| **`manager agent`** | `ARCHIVED` | 早期单 Manager 过渡态实例（曾同时承担任务统筹、部分审查与协调） | 随多 Bot 协作升级为 `07-MULTI-BOT-OPERATIONS.md` 五平面架构，其职责已正式拆分为 Control Plane（`任务总控`）、Decision Plane（`决策助理`）与 Assurance Plane（`manager agent 2`） | **已全部冻结/回收**：无写域、无互斥锁、无提醒归属、无对人出口权限，不再接收新任务 |

---

## 4. 未来扩展槽位模板（TEMPLATE — 未启用）

> 以下条目均为预规划扩展槽位示例（`TEMPLATE`），**当前未入列、未启用**，仅用于展示水平扩展 `N / M / K` 时的标准填报口径；实际启用必须完成 §5 准入流程并将状态更新为 `ACTIVE`（或 `STANDBY`）。

| 建议槽位名 | 状态 | 1. 所属平面 | 2. 独占域 / 目录（示例） | 3. 互斥锁权限（示例） | 4. 默认自治级别 | 5. 上下游交接关系 | 6. 对人出口权限 |
|---|---|---|---|---|---|---|---|
| `exec-dag-runtime` | `TEMPLATE` | Execution Plane | DAG Runner / Runtime 域独立分支与测试目录 | 按需向 Control Plane 申请核心集成文件/LAB 锁；无生产锁 | L0 独立分支开发/PR/返工；L1 合干；L2 强阻断 | 上游 Control Plane；下游 Assurance Plane | 禁止直连 |
| `exec-im-websdk` | `TEMPLATE` | Execution Plane | IM / WebSDK / 控制台交互域独立分支 | 同上，禁止越界改他域目录 | L0 / L1 / L2 标准执行边界 | 上游 Control Plane；下游 Assurance Plane | 禁止直连 |
| `exec-market` | `TEMPLATE` | Execution Plane | Enterprise Agent Marketplace 独立域分支 | 同上，跨 AST/RBR/SEC 契约须先 ADR | L0 / L1 / L2 标准执行边界 | 上游 Control Plane；下游 Assurance Plane | 禁止直连 |
| `exec-ops-sre` | `TEMPLATE` | Execution Plane | `deploy/`、运维剧本、隔离 LAB 与只读排障脚本（独立分支） | 仅可按批准窗口向 Control Plane 申请 LAB/受控生产窗锁 | L0 离线脚本/只读诊断；L1 LAB 排期；**L2 一切生产写入/部署/开关切换强制审批** | 上游 Control Plane 与 Decision Plane 裁决；下游 Assurance Plane 复核 | 禁止直连（仅 L2 生产 P0 经应急通道） |
| `qa-security-audit` | `TEMPLATE` | Assurance Plane | 只读安全/权限/密钥/mTLS 审计与独立安全复核报告 | 只读，无实现写锁 | L0 独立安全审计与打回；L2 安全红线强阻断 | 上游 Control Plane / Execution；下游 Control 与 Decision Plane | 禁止直连（仅 L2 严重安全事故经应急通道） |
| `qa-ui-e2e` | `TEMPLATE` | Assurance Plane | 只读审查与独立浏览器 UI-E2E 验证报告 | 按需向 Control Plane 申请独立 UI 测试环境锁 | L0 独立 UI 复验与打回；L1 放行建议 | 上游 Control Plane / Execution；下游 Control 与 Decision Plane | 禁止直连 |
| `qa-perf-load` | `TEMPLATE` | Assurance Plane | 只读审查与隔离压测/性能验证报告 | 按需申请隔离压测 LAB 窗锁；禁止压测生产 | L0 隔离压测与报告；L1 放行建议 | 上游 Control Plane / Execution；下游 Control 与 Decision Plane | 禁止直连 |
| `design-specialist-*` | `TEMPLATE` | Design/Specialist Plane | 按 `06` 规范产出 D2/D3 设计包、原型、ADR 草案或专项诊断（只读代码+设计目录） | 无生产/实现写锁（专项参考实现须单独授权） | L0 设计调研与草稿；L1/L2 设计基线冻结须经 Decision Plane 呈报 Owner | 上游 Control Plane 挂载；下游移交冻结基线至 Control / Execution / Assurance | 禁止直连 |

### 新 Bot 准入空白登记模板

```markdown
| `<bot-id>` | `ACTIVE` / `STANDBY` | `<Control / Decision / Execution / Assurance / Design/Specialist>` | `<允许写入目录与分支边界；明确禁止区域>` | `<允许申请的锁类别；明确禁止锁>` | `<L0/L1/L2 行为边界>` | `<上游触发方 → 下游交付/复核方>` | `<禁止直连 / 标准出口 #1 / 标准出口 #2 / 仅L2应急>` |
```

---

## 5. 准入、变更与注销流程

### 5.1 新 Bot 准入（Onboarding）

1. **填报 6 项字段**：由 Control Plane（或发起方）按 §4 空白模板起草新 Bot 的 6 项声明。
2. **冲突与边界核查**：Control Plane 核对独占域是否与现有在役 Bot 重叠、互斥锁权限是否最小化、对人出口是否严格遵守双出口收敛。
3. **分级审批**：
   - 常规 Execution / Assurance / Design/Specialist Bot 入列（无对人直连、无生产写锁）：走 **L1 合批审批**（Decision Plane 呈报）。
   - 涉及 Control / Decision 平面变更、新增对人出口权限或授予受控生产窗锁资格：走 **L2 立即审批**。
4. **文档合入与生效**：通过独立文档 PR 更新本表、经 Assurance Plane 复核并在获得批准后合入主干，方可正式派活。

### 5.2 权限变更（Amendment）

任何在役 Bot 的写域扩大、互斥锁升级、自治级别放宽或对人出口调整，均 MUST 先完成对应级别审批并更新本表，严禁以临时聊天口头扩权。

### 5.3 注销与归档（Offboarding / Archival）

1. **任务交接**：停派前对所有在途任务输出 **≤ 15 行 Resume Card** 并完成主责移交。
2. **资源与提醒清理**：释放该 Bot 持有的全部互斥锁，并**同步注销其名下全部过渡 cron/schedule 提醒**，由 Control Plane 核验无残留。
3. **状态归档**：将本表对应条目迁入 §3（标记 `ARCHIVED` 或 `DECOMMISSIONED`），注明归档日期、原因与职责承接方，保留历史记录以供审计追溯。
