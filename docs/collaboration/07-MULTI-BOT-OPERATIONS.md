# 可扩展多 Bot 运行与人机协同契约（EAAGP-HAS 2.1 / N-Bot Ops）

- 版本：EAAGP-HAS 2.1（Multi-Bot Operations 1.0）
- 状态：项目协作运行态增量契约（依 Owner 2026-12-30 任务总控 item 295 event e4722 拍板定案起草，经独立复核与 L1 批准后合入）
- 适用范围：EAAGP 项目在多 Bot（N-Bot）并行运行时的组织拓扑、对人出口、自治分级、合批节奏、互斥锁仲裁、防停摆纪律与总览板数据契约
- 上游基线：[01-COLLABORATION-STANDARD.md](./01-COLLABORATION-STANDARD.md)、[02-AGENT-ROLE-DEFINITION.md](./02-AGENT-ROLE-DEFINITION.md)、[03-TASK-ORDER-STANDARD.md](./03-TASK-ORDER-STANDARD.md)、[04-DELIVERY-AND-ACCEPTANCE.md](./04-DELIVERY-AND-ACCEPTANCE.md)、[05-CROSS-PLATFORM-EXECUTION.md](./05-CROSS-PLATFORM-EXECUTION.md)、[06-DESIGN-COLLABORATION.md](./06-DESIGN-COLLABORATION.md)
- 权威名录：[BOT-REGISTRY.md](./BOT-REGISTRY.md)

---

## 1. 定位、兼容边界与旧草案替代声明

### 1.1 定位与硬底线继承

本契约是 `docs/collaboration/01–06` 在多 Bot（N-Bot）运行场景下的**运行态与人机协同增量规范**，用于解决多 Bot 水平扩展时的指挥收敛、Human 决策带宽保护、互斥资源串行仲裁与防停摆问题。

本契约 **100% 保留** `01–06` 及根 `AGENTS.md` 的全部不可降低底线，任何运行态优化均不得削弱以下条款：

- **四层验收（A1–A4）** 与 **四级证据分级（E0–E3）**（见 `04`）；低级别证据不得升级为高级别结论。
- **证据真实与 `NOT RUN` 铁律**：未实际执行的命令或验证 MUST 标注 `NOT RUN`，严禁以 Mock、固定夹具、测试 CA 或模拟 Provider 冒充生产验收（见 `04`、`AGENTS.md`）。
- **独立 QA 不可绕过**：执行 Bot 自测不能替代独立复核；同一交付的编写与技术复核 MUST 隔离（见 `01`、`02`、`04`）。
- **D2 / D3 设计冻结门禁**：中大型设计须完成 `06` 六阶段流程并经 Human 确认冻结后，方可进入正式开发。
- **零生产越权**：未经 Owner 明确书面授权，严禁执行主干合并、生产部署/写入/迁移、开关切换或安全红线修改（见 `01`、`05`、`AGENTS.md`）。

### 1.2 与 `01–06` 的口径映射

| `01–06` 原有概念 | `07` 多 Bot 运行态映射 | 兼容原则 |
|---|---|---|
| `Manager Agent`（统筹、排期、锁、状态、集成跟踪） | **Control Plane**（指挥与防停摆面，单主控） | 保留唯一主控与单集成协调，不改业务代码、不代审批、不代复核 |
| `Manager Agent`（决策转译、Human 呈报、Decision Log） | **Decision Plane**（决策与治理参谋面，单审批出口） | 严格落实 `06 §5` 八要素业务化转译与 `06 §7` Decision Log |
| `Full-stack Developer Agent`（端到端业务交付） | **Execution Plane**（领域执行面，水平扩展 `N` 个 Bot） | 每个任务仍仅 1 个执行 Bot 主责，独占写域与独立分支/Worktree |
| `QA / Reviewer Agent`（独立质量复核） | **Assurance Plane**（独立质量与合规复核面，扩展 `M` 个独立 Bot） | 独立上下文、与执行 Bot 隔离；无需 Human 每次手动启动 Orca QA 会话 |
| `Product Designer / Architect / Specialist` | **Design/Specialist Plane**（按需设计与专家面，弹性挂载 `K` 个） | 按 `06` 产出冻结设计包或专项诊断，不形成第二指挥链 |
| 平台绑定表（早期单 Kimi Manager 过渡假设） | 平面与实例解耦，在役实例统一登记于 [BOT-REGISTRY.md](./BOT-REGISTRY.md) | 契约机制不写死 Bot 数量或具体实例名 |

### 1.3 未合入历史草案替代声明（Superseded）

未合入主干的历史草案 **`ADR-0013`** 与 **`ORCA-PILOT-001`** 自本契约发布起正式标记为 **`superseded`**，由本文档（`07-MULTI-BOT-OPERATIONS.md`）与 [BOT-REGISTRY.md](./BOT-REGISTRY.md) 全面替代。历史草案原文不作回写修改，仅作历史参考；多 Bot 协作的所有现行约束一律以本契约与 `BOT-REGISTRY.md` 为唯一权威口径。

---

## 2. 五平面可扩展 N-Bot 拓扑

本契约按**五个职能平面**建模，支持 `1 : 1 : N : M : K` 水平扩展。契约正文**严禁**写死“4 个 Bot”或将治理规则硬编码绑定至特定 Bot 名称；具体在役 Bot 名录、写域边界与扩缩状态统一在 [BOT-REGISTRY.md](./BOT-REGISTRY.md) 维护。

```text
                              ┌───────────────────────────┐
                              │       Owner (Human)       │
                              │ 业务目标 / L1合批 / L2强阻断 │
                              └──────┬─────────────┬──────┘
                         标准出口 #1  │             │  标准出口 #2
                       进度/看板/防停摆│             │ 决策/审批/L2应急
                                     ▼             ▼
                     ┌───────────────────┐     ┌───────────────────┐
                     │   Control Plane   │◄───►│  Decision Plane   │
                     │ 指挥与防停摆面 (1) │     │ 决策与治理参谋面 (1) │
                     └─────────┬─────────┘     └─────────┬─────────┘
                               │ 路由 / 锁仲裁 / 唯一低频巡查  │ 裁决广播 / 8要素转译
              ┌────────────────┼────────────────┬────────┴────────┐
              ▼                ▼                ▼                 ▼
   ┌──────────────────┐ ┌──────────────┐ ┌──────────────┐ ┌───────────────────┐
   │ Execution Plane  │ │AssurancePlane│ │Design / Spec │ │  (未来水平扩展)    │
   │ 领域执行面 (N)    │ │独立复核面 (M) │ │按需专家面 (K) │ │ N / M / K 弹性入列 │
   │ 独立分支/独占写域  │ │隔离上下文复核 │ │D2/D3冻结设计 │ │ 须先登记注册表     │
   └──────────────────┘ └──────────────┘ └──────────────┘ └───────────────────┘
```

### 2.1 五平面职责与刚性边界

| 平面 | 基数 | 核心职责（MUST） | 刚性禁区（MUST NOT） | 当前在役映射与扩展方向（详见 `BOT-REGISTRY.md`） |
|---|---|---|---|---|
| **Control Plane**（指挥与防停摆面） | 单主控（`1`） | 维护全局总台账、里程碑与持续覆写总览板；跨线依赖路由；互斥资源锁串行仲裁；全舰队唯一低频防停摆巡查与唤醒；协调 P0 窗口让位 | 不改业务代码；不代 Owner 审批 L1/L2 决策；不替代 Assurance Plane 出具技术 QA 结论 | 见 `BOT-REGISTRY.md` 在役 Control Plane 条目（单主控不并行分叉） |
| **Decision Plane**（决策与治理参谋面） | 单审批出口（`1`） | 将技术问题转译为业务语言 8 要素；维护 Needs-Human 待决队列（上限 `≤ 3`）；按 `09:30 / 20:30 CST` 执行 L1 合批呈报；维护集中 Decision Log 并向全舰队广播裁决；处理 L2 立即唤醒 | 不直接改代码；不代替 Human 拍板业务/风险裁决；不越权向执行 Bot 下达替代指挥链 | 见 `BOT-REGISTRY.md` 在役 Decision Plane 条目（单审批出口） |
| **Execution Plane**（领域执行面） | 水平扩展（`N`） | 按已批准目标/Task Order 端到端交付业务切片（UI/API/Service/DB/测试/文档/PR）；在注册表声明独占写域与锁边界；执行 L0 内部返工闭环 | 不越界修改他域独占目录或未授锁共享核心文件；不绕过独立 QA；不直接刷屏 Owner；不擅自合并主干或触碰生产 | 见 `BOT-REGISTRY.md`（当前已有在役执行实例，未来可水平扩展 DAG/Runtime、IM/WebSDK、Market、Ops/SRE 等产线 Bot） |
| **Assurance Plane**（独立质量与合规复核面） | 水平扩展（`M`） | 在与执行 Bot 严格隔离的独立上下文中复核代码、契约、权限、测试、证据分级与文档；**唯一签发技术 `PASS / CONDITIONAL PASS / FAIL`** | 不修改被测业务实现分支；不得由同一任务的执行 Bot 自审替代；不单方面代替 Owner 豁免 `CONDITIONAL PASS` 或残余风险 | 见 `BOT-REGISTRY.md`（当前已有独立复核实例，未来可扩展安全审计、UI-E2E、压测 QA 等独立复核 Bot） |
| **Design/Specialist Plane**（按需设计与专家面） | 弹性挂载（`K`） | 按 `06-DESIGN-COLLABORATION.md` 产出 D2/D3 冻结设计包（Product Designer / Architect）或开展 DB/Security/Performance 专项诊断 | 按需挂载、任务完结即归档；**不形成第二指挥链**；未经单独授权与锁仲裁不直接写入生产代码 | 按需挂载，启用前须在 `BOT-REGISTRY.md` 登记 |

---

## 3. O(1) 对人出口收敛（双出口收敛）

无论底层扩展至多少个 Execution（`N`）、Assurance（`M`）与 Design/Specialist（`K`）Bot，面向 Owner（Human）的常规沟通复杂度 MUST 收敛为 **O(1) — 严格双出口**：

1. **标准出口 #1 — 全局进度 / 看板 / 防停摆出口（Control Plane）**：
   - 负责面向 Owner 呈现全局总览板、里程碑完成结论、跨线依赖与排期变化、P0 窗口状态以及停摆恢复汇报。
2. **标准出口 #2 — 决策 / 审批合批出口（Decision Plane）**：
   - 负责面向 Owner 呈报 L1 定时合批审批、8 要素业务决策包、L2 强阻断唤醒以及裁决回执确认。

**双出口刚性禁令**：

- 除 Control Plane 与 Decision Plane 外，其余 Execution / Assurance / Design/Specialist Bot **严禁**直接向 Owner 发送常规进度、技术细节、中间状态或审批请求，杜绝多 Bot 并发刷屏。
- **L2 紧急例外**：仅当发生 L2 级紧急 P0 生产/安全事故且常规出口不可达或存在时延风险时，相关 Bot 可经 Decision Plane 紧急通道或预置应急通道立即触达 Owner，并 MUST 同步抄送 Control Plane。

---

## 4. 风险分级自治（L0 / L1 / L2）

> 术语区分：本节 `L0 / L1 / L2` 为**多 Bot 运行自治级别**，与产品评估等级（`L0–L3`）、开发验收层级（`A1–A4`）和证据级别（`E0–E3`）彼此独立，报告中不得混用。

| 自治级别 | 定位 | 适用事项范围 | 运行行为与门禁要求 | 对 Owner 触达规则 |
|---|---|---|---|---|
| **L0 静默自治** | 授权边界内全自动闭环 | 已批准目标/Task Order/预批准 Backlog 内的纯离线调研；独立分支编码与单测/文档起草；开启非合并 PR；Assurance Plane 独立 QA 复核与 Execution Plane 返工闭环；Needs-Human 队列满额时自动转入预批准 Backlog 顺延推进 | 在 Bot 间按契约静默流转与闭环；遵守独占写域、互斥锁与独立 QA 隔离规则；仍须保留仓内证据与可追溯记录 | **不打扰 Owner**（仅在里程碑达成时由 Control Plane 在总览板收敛体现） |
| **L1 异步合批** | 中低风险审批、按窗批量裁决 | 常规 PR 合入主干（经 CI 与独立 QA 复核后）；隔离 LAB 验证窗口排期；非核心范围/优先级微调；常规新 Bot 入列登记（不涉对人出口及生产锁） | 由提出方提交事实与建议 → Decision Plane 转译为 8 要素并进入 Needs-Human 队列（硬上限 `≤ 3 项`）→ 定时窗口统一呈报 | 仅在 **早 `09:30 CST`** 与 **晚 `20:30 CST`** 两窗合批呈报；窗外不零散打断 |
| **L2 立即强阻断（Hard Gate）** | 高风险不可逆或红线事项 | 生产环境部署、写入、数据迁移、配置/开关切换；权限模型与安全红线修改；已冻结架构基线或 ADR 变更；业务残余风险豁免（含 `CONDITIONAL PASS` 放行与 P0 例外）；新增对人出口或生产锁权限 | **立即强阻断**相关执行，严禁先行后报或“先改再问”；Decision Plane 立即完成 8 要素转译并触发强阻断审批，未经 Owner 明确书面批准不得放行 | **随时立即唤醒 Owner**，不受 `09:30 / 20:30` 窗口与队列 `≤ 3` 上限限制 |

**8 要素业务化转译强制要求（对齐 `06 §5`）**：Decision Plane 呈报任何 L1 或 L2 事项时，MUST 在后台完成完整 8 要素整理（当前问题、业务背景、Agent 的理解、推荐方案、备选方案、方案差异、推荐理由、Human 决策项），并按 §7 两层表达规则向 Owner 呈现精炼决策视图，严禁直接甩出技术术语、原始日志或架构图要求 Owner 审批。

---

## 5. L1 合批节奏与 Human 决策带宽保护

为避免 Bot 数量增长导致 Owner 陷入碎片化审批，全舰队强制执行以下节流与背压规则：

1. **每日双窗 L1 合批**：
   - **早窗**：`09:30 CST`
   - **晚窗**：`20:30 CST`
   - 窗前由 Decision Plane 完成待决项去重、合并同类项与 8 要素核验；窗内无待决 L1 项时保持静默，不发“今日无审批”空报。
2. **Needs-Human 待决队列硬上限 `≤ 3 项`**：
   - 全局处于等待 Owner 裁决状态的 L1 事项同时不得超过 **3 项**。
3. **满额背压与 L0 自治池自动切换**：
   - 当 Needs-Human 队列达到上限（3 项）时，Control Plane 标记队列为 `SATURATED`；
   - 各 Execution Bot **严禁**继续无限生产新的 L1 待决项向 Owner 施压，MUST 自动转入**预批准 L0 自治池**（例如预批准 Backlog 开发、离线文档/测试补强、QA 返工闭环、只读调研），待现有待决项消化后再按优先级补入队列。
4. **P0 窗口绝对让位红线**：
   - 当存在已排定的 P0 生产/复查/关键验证窗口时，所有 P1/P2 任务 MUST 提前预留收口缓冲（按窗口约定提前让位，如窗口前 10 分钟未收口须立即保存 Resume Card 并交还控制权），严禁因 P1/P2 长时运行或等待 CI 占用/干扰 P0 窗口。

---

## 6. 跨 Bot 运行纪律

### 6.1 Bot 注册表准入机制

任何新 Bot 在承担正式写任务、持有互斥锁或签发技术复核结论前，MUST 先在 [BOT-REGISTRY.md](./BOT-REGISTRY.md) 完成准入登记，完整声明 **6 项强制字段**：

1. **所属平面**（Control / Decision / Execution / Assurance / Design/Specialist）
2. **独占域 / 目录**（允许写入的目录/分支边界与禁止修改区）
3. **互斥锁权限**（允许申请的共享资源锁类别及上限）
4. **默认自治级别**（L0 / L1 / L2 行为边界）
5. **上下游交接关系**（上游派单/触发方、下游复核/接收方）
6. **对人出口权限**（标准出口 #1 / 标准出口 #2 / 禁止直连 / 仅 L2 应急）

未完成注册表登记的临时会话或测试实例，不得视为正式在役 Bot，不具备合并建议权或独立 QA 签发权。

### 6.2 显式等待态声明

任何 Bot 进入等待态（等待 CI、复核、依赖任务、窗口排期或 Owner 裁决）前，MUST 显式声明三要素并同步至 Control Plane：

- **等待对象**：具体责任方或外部系统（如 `Assurance Plane 复核 Bot`、`GitHub Actions regression`、`Decision Plane L1 20:30 CST`）；
- **唤醒事件**：明确的恢复触发条件（如 `QA 输出 PASS/FAIL 结论`、`Owner 裁决广播`、`窗口到达 19:09:35 CST`）；
- **超时 SLA**：最长可接受等待时长及超时升级路径（例如 `2h 未响应 → Control Plane 唤醒`）。

严禁隐式空等或无超时 SLA 的永久挂起。

### 6.3 互斥资源锁与串行仲裁

以下共享互斥资源统一由 **Control Plane 串行仲裁与授锁**，实行“先申请、后授锁、定时限、用毕即释”：

- **单生产窗口与生产宿主机**（如 `10.0.6.185` 单生产窗、关键节点窗口）；
- **共享隔离 LAB 环境与特定测试端口/实例**；
- **跨模块核心共享文件**（与 `05 §3` 一致：`governance/src/index.ts`、`governance/src/v1.ts`、`console/src/App.tsx`、全局路由/认证、数据库 Migration 入口、共享测试与根配置等）。

未获 Control Plane 授锁，严禁任何 Bot 并发写入或抢占上述资源；遇到 P0 级窗口抢占，低优先级持锁方 MUST 立即安全收口、留存 Resume Card 并释放锁。

### 6.4 唯一低频防停摆巡查

全舰队**仅允许 Control Plane 运行 1 个低频防停摆巡查与唤醒机制**，用于检测超时 SLA、僵死等待态与失联任务。

- 严禁 Execution / Assurance / Decision / Design Bot 自建轮询循环互相 ping、反复 `check` 或互刷状态；
- 等待异步事件时应交出执行权并依赖事件唤醒（Reactive Wakeup）或唯一主控巡查。

### 6.5 每事项提醒单归属与过渡提醒注销

- 每个待办事项、窗口或超时 SLA 在同一时刻仅允许存在 **1 个唯一提醒归属方**（单一 cron/schedule 所有者），严禁多个 Bot 对同一事项各自设立重复定时提醒；
- 当事项完成、取消、降级或发生跨 Bot 交接时，交出方 **MUST 在交接完成的同一动作中同步注销所有过渡 cron/schedule**，并在交接回执或 Resume Card 中明确写明“过渡提醒已注销”。

### 6.6 标准唤醒快照（Resume Card，硬上限 ≤ 15 行）

Bot 在进入等待态、主动让位（如 P0 窗口前收口）、挂起或任务交接前，MUST 输出并落盘/回报一份 **≤ 15 行**的标准唤醒快照（Resume Card），确保自身冷启动或接任 Bot 无需翻阅冗长聊天历史即可无损接续：

```markdown
## Resume Card（≤15 行）
- Item / Task: <item-id / task-id> | Priority: <P0/P1/P2> | Plane/Bot: <plane / bot-id>
- State: <WAITING / HANDOFF / YIELDED_FOR_P0> | Autonomy: <L0/L1/L2>
- Repo / Branch / HEAD: <repo> | <branch> | <short-sha> | PR: <#num or N/A>
- Done: <1-line summary of completed deliverables & checks>
- Waiting On: <target> | Wakeup Event: <event> | Timeout SLA: <deadline CST>
- Locks: <held locks or NONE (released)> | Reminder Owner: <bot-id (transitional cron cancelled: YES/N/A)>
- Next Action: <exact 1-line next step upon wakeup>
- Hard Boundaries: <must-not-touch scope / no-merge / P0 yield note>
- Evidence Path: <repo path or PR URL>
```

---

## 7. 两层表达与静默默认（Silence-by-Default）

### 7.1 两层表达规范

| 层级 | 受众与通道 | 表达硬约束 | 禁止内容 |
|---|---|---|---|
| **Layer 1：对人决策/进展层** | Owner（经 Control Plane 或 Decision Plane 双出口） | **硬限 3–5 行人话结论** + 明确 **A / B 决策选项**（标明默认推荐项、业务影响与风险）；如需查阅细节，仅附 1 个仓内/PR 锚点链接 | 禁止粘贴长串 Commit SHA、终端日志、文件 diff 清单、冗长免责声明或技术堆栈细节 |
| **Layer 2：仓内/技术证据层** | Bot 间交接、Assurance Plane 复核、审计归档（PR 描述、`.tasks/`、`docs/`） | 完整基线与 HEAD SHA、改动文件与增减行清单、测试命令与实际输出、`NOT RUN` 项、证据级别（E0–E3）、回滚方案与未覆盖边界 | 禁止省略证据、禁止以口头结论替代实测记录 |

### 7.2 静默默认（Silence-by-Default）

1. **禁发无信息增量消息**：Bot 间严禁发送“收到”“谢谢”“明白”“好的”“正在处理中（无新进展）”等无信息增量回执；回答问题只答所问。
2. **里程碑单次汇报**：同一里程碑（如 PR 就绪、QA 签发、窗口复查完成）仅由**唯一主责方**汇报 **1 次**结论；关联协作方不重复复述同一结论。
3. **无变更即静默**：无状态迁移、无新增阻塞/风险、无新待决事项时，默认保持静默，不以周期性刷屏证明“在线”。

---

## 8. 单一持续覆写总览板规范（Overview Board Data Contract）

为避免 Owner 在多条历史消息中拼凑全局现状，全舰队采用**单一持续覆写总览板**作为面向 Owner 的实时状态视图。总览板每次更新直接**覆写最新快照**（不以追加流水刷屏）；正式永久档案与审计证据仍以仓内 `.tasks/`、`docs/` 与 Git 历史为准（与 `01 §7` 一致，冲突时以仓内为准）。

### 8.1 分区权威写入责任（Single Writer）

| 看板区块 | 权威字段组 | 唯一写入/维护责任 | 刷新触发条件 |
|---|---|---|---|
| 全局元信息与健康态 | `board_meta` | Control Plane | 任意关键状态迁移、P0 窗口切换或 L1 窗前 |
| 在途产线与里程碑台账 | `workstreams[]` | Control Plane（汇总各平面汇报） | 里程碑变化、阻塞/解除、PR/QA 状态变化 |
| Needs-Human 待决队列（`≤3`） | `needs_human[]` | Decision Plane 维护内容，Control Plane 汇总呈现 | L1 入队/合批/裁决闭环、L2 强阻断触发 |
| 活跃互斥锁清单 | `mutex_locks[]` | Control Plane | 锁授予、续期、让位或释放 |
| 显式等待态与提醒归属 | `active_waits[]` | Control Plane | 进入/退出等待态、SLA 变更、提醒交接/注销 |
| 预批准 L0 自治池 | `l0_pool[]` | Control Plane（按 Owner 预批准清单维护） | 队列满额切入/切出或预批准项完成 |
| 最近裁决广播摘要 | `recent_decisions[]` | Decision Plane | Owner 裁决落盘 Decision Log 后 |

### 8.2 权威字段定义

#### (1) `board_meta`（看板元信息）

| 字段 | 类型 / 枚举 | 说明 |
|---|---|---|
| `updated_at_cst` | ISO-8601 (`+08:00`) | 最近一次覆写时间戳 |
| `board_owner` | `bot_id` | 唯一总览板维护方（Control Plane 在役 Bot） |
| `fleet_health` | `GREEN \| AMBER \| RED` | 全局运行健康态（无阻塞 / 存在超时或队列满额 / 存在 L2 强阻断或 P0 异常） |
| `active_p0_window` | `string \| NONE` | 当前或即将进入的 P0 绝对让位窗口及起止时间（CST） |
| `needs_human_count` | `integer (0..3)` | 当前在途 L1 待决项计数（硬上限 3） |
| `next_l1_batch_cst` | `string` | 下一个 L1 合批窗口（`09:30 CST` 或 `20:30 CST`） |

#### (2) `workstreams[]`（在途任务与里程碑）

| 字段 | 类型 / 枚举 | 说明 |
|---|---|---|
| `item_id` | `string` | 唯一事项/任务 ID（对应任务总控 Item 或 `.tasks/` Task ID） |
| `title` | `string` | 一句话业务标题（人话可读） |
| `priority` | `P0 \| P1 \| P2` | 优先级（`P0` 拥有绝对让位权） |
| `plane_owner` | `bot_id` | 当前阶段唯一主责 Bot（须存在于 `BOT-REGISTRY.md`） |
| `status` | `BACKLOG \| READY \| IN_PROGRESS \| WAITING \| QA_REVIEW \| L1_QUEUED \| L2_BLOCKED \| DONE` | 当前运行状态 |
| `autonomy_level` | `L0 \| L1 \| L2` | 当前步骤适用的自治级别 |
| `artifact_ref` | `string` | PR URL、分支/SHA 或仓内文档路径（Layer 2 锚点） |
| `next_milestone` | `string` | 下一可验证里程碑 |
| `blocker_or_wait` | `string \| NONE` | 阻塞原因或等待三要素摘要 |

#### (3) `needs_human[]`（Needs-Human 待决队列，硬限 `≤ 3` 项 L1；L2 紧急项单独置顶标注）

| 字段 | 类型 / 枚举 | 说明 |
|---|---|---|
| `decision_id` | `string` | 唯一决策 ID（与 Decision Log 双向关联） |
| `item_id` | `string` | 关联任务/事项 ID |
| `tier` | `L1 \| L2` | 审批级别（`L2` 立即唤醒，不占 L1 常规窗等待） |
| `batch_window` | `09:30 CST \| 20:30 CST \| IMMEDIATE` | 计划呈报窗口 |
| `owner_summary` | `string (3–5 lines)` | 符合 Layer 1 硬限的人话结论 |
| `options_ab` | `string` | 清晰 A / B（或有限互斥）选项及业务影响 |
| `recommended_option` | `string` | Decision Plane 推荐项及一句理由 |
| `deadline_or_sla` | `string` | 逾期影响或窗口截止时间（CST） |
| `decision_log_ref` | `string` | 完整 8 要素记录与证据路径 |

#### (4) `mutex_locks[]`（活跃互斥锁）

| 字段 | 类型 / 枚举 | 说明 |
|---|---|---|
| `resource_id` | `string` | 互斥资源标识（如 `prod:10.0.6.185`、`lab:pg16-a`、`file:governance/src/v1.ts`） |
| `holder_bot` | `bot_id` | 当前持锁 Bot |
| `lock_scope` | `string` | 授权写/操作范围 |
| `granted_at_cst` | ISO-8601 (`+08:00`) | 授锁时间 |
| `expires_or_yield_cst` | ISO-8601 (`+08:00`) | 锁到期或 P0 强制让位时刻 |
| `arbitrator` | `bot_id` | 仲裁与授锁方（Control Plane） |

#### (5) `active_waits[]`（显式等待态与单归属提醒）

| 字段 | 类型 / 枚举 | 说明 |
|---|---|---|
| `item_id` | `string` | 关联任务 ID |
| `bot_id` | `bot_id` | 进入等待态的 Bot |
| `waiting_on` | `string` | 等待对象 |
| `wakeup_event` | `string` | 唤醒事件 |
| `sla_deadline_cst` | ISO-8601 (`+08:00`) | 超时 SLA 截止时刻 |
| `reminder_owner` | `bot_id` | 唯一提醒归属方（单一 cron/schedule 所有者） |
| `resume_card_ref` | `string` | ≤15 行 Resume Card 存储路径或消息锚点 |

#### (6) `l0_pool[]` 与 `recent_decisions[]`

- `l0_pool[]`：`item_id`、`title`、`assigned_bot`、`preapproval_ref`、`fallback_ready`（`true | false`）。
- `recent_decisions[]`：`decision_id`、`decided_at_cst`、`outcome`（`APPROVED | REJECTED | DEFERRED`）、`broadcast_status`（`PENDING | DONE`）、`decision_log_ref`。

---

## 9. 典型运行态流程

### 9.1 L0 静默交付与独立 QA 闭环

```text
Control Plane 按已批目标路由任务（含独占写域/分支/锁）
→ Execution Plane Bot 独立分支开发、自测、开非合并 PR（全程 L0，不打扰 Owner）
→ Control Plane 或交接事件触发 Assurance Plane 独立复核 Bot（隔离上下文）
→ 若 FAIL：Assurance 直接打回 Execution 返工并复验（全程 L0 静默闭环）
→ 若 PASS 且需合入主干：进入 Decision Plane L1 待决队列，等待 09:30 / 20:30 CST 合批
→ 若无需合入（如纯调研/文档草稿留档）：Control Plane 覆写总览板，主责方单次回报结论
```

### 9.2 Needs-Human 队列满额背压切换

```text
Decision Plane 确认 needs_human_count == 3（队列满额）
→ Control Plane 广播背压信号，暂停接收非紧急 L1 新增项
→ Execution Plane Bot 留存当前项 Resume Card，自动切换至 l0_pool[] 预批准任务
→ 下一 09:30 / 20:30 CST 合批消化待决项后，Control Plane 按优先级唤醒排队项
```

### 9.3 P0 窗口让位与 L2 强阻断

```text
临近 P0 窗口（如 12:20 CST 让位 12:30 窗口）或触发 L2 红线：
→ 非 P0 执行 Bot 立即停止长时操作、释放互斥锁、注销过渡提醒、输出 ≤15 行 Resume Card
→ Control Plane 回收锁并切入 P0 窗口保障；L2 事项由 Decision Plane 按 8 要素转译后立即唤醒 Owner
→ Owner 书面裁决后，Decision Plane 更新 Decision Log 并广播生效
```

---

## 10. 契约生效与变更

- 本契约及 [BOT-REGISTRY.md](./BOT-REGISTRY.md) 遵循“文档即代码”原则，变更须通过独立文档 PR、CI 检查与 Assurance Plane 独立复核。
- **常规条款微调或非敏感 Bot 入列**（不涉及对人出口、生产锁或放宽红线）：走 **L1 合批审批**。
- **放宽双出口收敛、放宽 L2 强阻断范围、削弱独立 QA 或 E0–E3/A1–A4 底线**：强制走 **L2 审批**，未经 Owner 明确书面批准严禁合入。
