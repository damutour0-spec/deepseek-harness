# 任务映射、依赖与标准 Task Order

| 项 | 内容 |
|---|---|
| 文档 ID | AC-M0-M5-TASKMAP-1.0 |
| 状态 | **M0 ACCEPTED / Design Accepted**。M1 仅 `GAPA-R1-01`、`GAPA-R1-02` 为 READY，未开始。其余实现保持 BLOCKED |
| 日期 | 2026-12-09 起草；M0 接受日 2026-12-10 |
| 性质 | 规划。M0 决策已由 Owner 接受。不授权除上述两项 READY 以外的开发。不改产品代码，不合并 PR，不授权迁移、部署或生产变更 |
| 配套 | [m0-m5-production-roadmap.md](./m0-m5-production-roadmap.md)；[acceptance-and-evidence-baseline.md](./acceptance-and-evidence-baseline.md) |
| 原任务来源 | GAP-A 整改规划 `remediation-plan-v1.md` @ PR #39 `b947aa549920df1376903a4cab6b6d3c5e339257`；GAP-C 修正方案 `cross-domain-architecture-remediation-v1.md` @ PR #40 `a3296dd49ad164ec1194ca75f09e251e552400af` |
| 测试 | 全部 **NOT RUN**。B-1 结果未知。CI **NOT RUN** |
| M0 接受 | **ACCEPTED / Design Accepted**。记录 ID `AC-M0-DECISION-2026-12-10`。决策人 `Owner（Home Chat item 30 event e528）`。日期 `2026-12-10`。这是 Owner 明确接受，不是 Worker 代签。当前接受版本：路线图 `AC-M0-M5-ROADMAP-1.0`、本文件 `AC-M0-M5-TASKMAP-1.0`、验收基线 `AC-M0-M5-ACCEPTANCE-1.0`。生产准入 **NOT ADMITTED**。M1–M5 未通过 |

原 ID 的含义不改。下表的 M 阶段是本规划的集成门归属，不是把 `GAPA-R2-02` 改名为别的任务。`docs/requirements/` 是 draft 结构化基线，不是实现证明。G2–G13 与 C 的八个维度只作为差距追溯，不填进 Requirement ID。Req 以 §1.1 为准。本 PR 不修改需求目录。

## 1. 覆盖核对

| 统计 | 数量 | 核对 |
|---|---|---|
| 原 A Task ID | 24 | `GAPA-R0-01`–`R0-06`（6），`R1-01`–`R1-05`（5），`R2-00` 与 `R2-01`–`R2-04`（5），`R3-01`–`R3-04`（4），`R4-01`–`R4-02`（2），`R5-01`–`R5-02`（2） |
| 原 C Task ID | 12 | `GAPC-P0-01`–`P0-07`（7），`P1-01`–`P1-03`（3），`P2-01`–`P2-02`（2） |
| 新增顶层 ACX | 22 | 见 §4。前缀 `ACX-`，与原 ID 不重叠。含 `ACX-REQ-MAP-01` |
| 原任务有直接 REQ | 33 | §1.1。允许多项任务指向同一 REQ，不机械一对一 |
| 原任务主记录为例外 | 3 | `GAPA-R0-06`、`GAPC-P1-01`、`GAPC-P2-02` |
| 原任务 UNMAPPED | 0 | 不再把 36 项整批写成 UNMAPPED |
| 新增顶层有直接 REQ | 19 | §1.1 |
| 新增顶层主记录为例外 | 3 | `ACX-REQ-MAP-01`、`ACX-XREG-01`、`ACX-XREG-02` |
| 新增顶层 UNMAPPED | 0 | 例外已由 Owner 接受。见 `AC-M0-DECISION-2026-12-10` |
| 六类父任务 | 6 | SKILL、TOOL、KNOWLEDGE、CONTEXT、ONTOLOGY、SCHEMA。类是 INTEGRATION |
| Connector 父任务 | 1 | DECISION，已 DONE。已批准排除为独立资产，保留交付通道。没有实现子任务 |
| 六类子任务 | 13 | §5.2。不计入上面的 22 |
| 其他本轮子任务 | 7 | `GAPC-P0-05` 两个，`GAPA-R5-01` 三个，`ACX-B-M1` 两个。不计入 22 |
| 原 ID 遗漏 | 0 | 上列 36 个都有一行 |
| 原 ID 重复计数 | 0 | 每个原 ID 一行。子任务不计入 24 或 12 |
| 主 Owner | 每项一个 | 协作方可以有多个。原文字写「A+B」或三域共写的，主 Owner 取事实发布者，协作方保留原参与域 |

M0 的 DECISION 任务已标 DONE。Human 接受即该类决策完成。决策人是 `Owner（Home Chat item 30 event e528）`，日期 `2026-12-10`，记录 ID `AC-M0-DECISION-2026-12-10`。Worker 不代签。`ACX-XREG-01` 的登记规则已接受，状态 DONE；各门证据仍是 NOT RUN，`ACX-XREG-02` 仍是 BLOCKED。READY 只有 `GAPA-R1-01` 与 `GAPA-R1-02`，允许本规划合入后实现，当前未开始。没有 IN_PROGRESS。`GAPC-P0-05.SHAPE` 为 DONE。`GAPA-R1-03`、`R1-04`、`R1-05`、`ACX-B-M1.SEQUENCE`、`ACX-B-M1.VERIFY` 以及其余实现与后续任务保持 BLOCKED。生产准入 **NOT ADMITTED**。

## 1.1 需求映射

本节是 Req 列。依据来自 `docs/requirements/` 各域表格的目标句，以及 `TRACEABILITY.md` 维护规则 1：Task Order 创建后登记 Task ID、状态和链接，条目级 Requirement ID 可列在 Task Order 里。目录状态是 draft。本表不把 draft 写成已实现，也不把差距号 G2–G13 写成 REQ。

没有直接 REQ 的任务使用例外编号。例外不能一直停在 UNMAPPED。M0 退出时，每一项要么有直接 REQ，要么有 Human 已接受的例外。`ACX-REQ-MAP-01` 已由 Owner 接受。§1.1 已列出的直接 REQ 与例外因此接受。这是设计接受，不是实现证明，也不是测试已运行。整张表不再是提议。

### 原任务

| Task ID | Req 或例外 | 依据 |
|---|---|---|
| GAPA-R0-01 | REQ-AST-003；相关 REQ-AST-001 | 生产引用固定 versionId。历史 ID 对照表是达成该条的手段，不是新 REQ |
| GAPA-R0-02 | REQ-AST-002 | 冻结生成不可变 AssetVersion 和 contentDigest。旧摘要不变 |
| GAPA-R0-03 | REQ-SEC-004 | 审批绑定 payload。重放被拒绝。审批通过不冒充业务写成功 |
| GAPA-R0-04 | REQ-SEC-002；REQ-SEC-003 | 跨租户默认拒绝。对象级授权在实际 API/PEP 执行 |
| GAPA-R0-05 | REQ-AST-008；REQ-AST-003 | 循环在冻结或构建前暴露。deprecated 不破坏历史回放 |
| GAPA-R0-06 | EX-R0-06 | 需求目录描述能力，不描述 Human 接受设计包。这是过程门，没有可对应的产品 REQ |
| GAPA-R1-01 | REQ-SEC-002；REQ-SEC-003 | 越权不泄露。非授权路径在 API/PEP 失败关闭 |
| GAPA-R1-02 | REQ-SEC-002 | 可见、可执行、可读、可调用分开验证 |
| GAPA-R1-03 | REQ-SEC-003 | 非授权管理动作失败关闭 |
| GAPA-R1-04 | REQ-SEC-004 | 参数变化、重放或重复执行被拒绝 |
| GAPA-R1-05 | REQ-SEC-002 | 同租户允许与跨租户拒绝都要证明 |
| GAPA-R2-01 | REQ-AST-003 | 已引用版本不可物理删除。对照表只追加 |
| GAPA-R2-00 | REQ-AST-002 | 修改冻结内容只产生新版本，不改旧摘要 |
| GAPA-R2-02 | REQ-AST-002；REQ-AST-003 | 不可变摘要，并且不可物理删除 |
| GAPA-R2-03 | REQ-AST-003 | 生产引用固定 versionId，不保留第二套身份 |
| GAPA-R2-04 | REQ-AST-001 | 仍能按权限下钻到精确版本。退出日期是 HD-2，不是另一条 REQ |
| GAPA-R3-01 | REQ-NFR-001 | 业务状态与 Outbox 同事务。投递成功不是这个事务的一部分 |
| GAPA-R3-02 | REQ-AST-008 | 循环在写入时暴露 |
| GAPA-R3-03 | REQ-AST-008 | 冻结或构建前再暴露循环 |
| GAPA-R3-04 | REQ-AST-003 | deprecated 不破坏历史回放 |
| GAPA-R4-01 | REQ-SEC-007；REQ-FLT-005 | 校验摘要与签名。节点下载验签。本机追加边界是这两条的解释，接受人是 Human |
| GAPA-R4-02 | REQ-FLT-004；REQ-FLT-005 | Desired 与 Observed 的 digest。验签后原子激活。生成 patch 文件不是这条 |
| GAPA-R5-01 | REQ-NFR-008；告警部分为 EX-R5-ALERT | 备份覆盖库与对象存储，并做真实恢复演练。资产失败告警没有单独条目。最近的原则是 REQ-NFR-005 的失败必须明确告警。EX-R5-ALERT 只覆盖这一部分，不取消 NFR-008 |
| GAPA-R5-02 | REQ-UI-007；REQ-UI-001 | 正式页面接真实后端。导航不留第二套入口 |
| GAPC-P0-01 | REQ-AST-002；REQ-RBR-002 | 权威 digest。岗位包固定全部资产版本 |
| GAPC-P0-02 | REQ-RBR-002；相关 REQ-AST-006 | packageDigest 与依赖闭包。本体版本可评审 |
| GAPC-P0-03 | REQ-MKT-001 | 未冻结或依赖不闭合的来源不能上架 |
| GAPC-P0-04 | REQ-MKT-006；REQ-MKT-001 | 不得静默替换已获取版本。来源必须可治理 |
| GAPC-P0-05 | REQ-SEC-002；REQ-SEC-004 | 授权在当次组合上判断。旧允许的重放被拒绝。epoch 是机制，不是新 REQ |
| GAPC-P0-06 | REQ-FLT-003 | RuntimeAssignment 固定目标 Release、策略和配额 |
| GAPC-P0-07 | REQ-MKT-009；相关 REQ-SEC-002 | 撤权影响后续动作且不改写历史。缓存失效不替代 PEP |
| GAPC-P1-01 | EX-P1-01 | 目录没有「仅 Human 可写 CONFIRMED」的 BusinessOutcome 条目。REQ-EVA-001 把 L3 写成业务价值，与冻结基线把 L3 和 BusinessOutcome 分开的口径冲突，因此不采用。REQ-EVA-006 是人工反馈，不是确认状态。例外的验收口径是基线 01 §3.3 |
| GAPC-P1-02 | REQ-EVA-001；解释 EX-EVA-L3 | 采用该条的展示要求：分子、分母、时间窗，不混用层级结论。不采用该条里「L3 衡量业务价值」的句子。EX-EVA-L3 记录这个冲突 |
| GAPC-P1-03 | REQ-EVA-008；相关 REQ-AST-009 | 新 Draft 重新冻结、评估和审批。运行来源保留 |
| GAPC-P2-01 | REQ-UI-007 | 正式页面接真实后端，不用桩冒充 |
| GAPC-P2-02 | EX-E2E | 场景本身不是一条新 REQ。它追溯组成任务已经列出的 REQ，不单列虚构编号。Human 接受的是这个并集规则 |

### 新增顶层任务

| Task ID | Req 或例外 | 依据 |
|---|---|---|
| ACX-A-TYPE-SKILL | REQ-AST-002；REQ-AST-003 | 旧 `skill` 表仍会改 Digest，和不可变版本、单一生产引用不一致 |
| ACX-A-TYPE-TOOL | REQ-AST-004；REQ-AST-002 | Tool 要有来源、secretRef 和 Schema 记录。内容列在冻结后仍被补写 |
| ACX-A-TYPE-KNOWLEDGE | REQ-KCX-002；REQ-KCX-001 | 快照固定代次与权限版本。来源系统不被重建进 Asset 正文 |
| ACX-A-TYPE-CONTEXT | REQ-KCX-004；REQ-KCX-005 | 实时内容不错误生成稳定版本。Provider 契约不绕过源权限 |
| ACX-A-TYPE-ONTOLOGY | REQ-AST-006 | 本体版本可评审。候选不成为生产硬依赖 |
| ACX-A-TYPE-SCHEMA | REQ-AST-005 | Schema 的 import 闭包和循环检测。种子缺 `asset_type` 行是实现缺口，不是这条不存在 |
| ACX-A-TYPE-CONNECTOR | REQ-AST-004；解释 EX-CONNECTOR | 该条把 Connector 与 Tool 记为能力记录。它不判决 Connector 是不是第七类资产。Owner 已接受：排除为独立资产，保留交付通道；Context 纳入六类；基线名单变化另走 ADR。没有实现子任务 |
| ACX-A-REL-01 | REQ-RBR-004；REQ-NFR-001；相关 REQ-RBR-007。解释 EX-REL-STATES | 产物不可变且可校验 digest。业务状态与 Outbox 同事务。Owner 已接受 `release.*` 五态为 Release 状态名。它们不替换 RBR-007 已有的审批、灰度和激活用词 |
| ACX-A-REL-02 | 同上 | 验收这四段一致性，不新编 REQ |
| ACX-A-REL-03 | 同上 | 实现暂存与发布指针。REL-01 已接受。本任务仍 BLOCKED，M2 未开工 |
| ACX-RUN-TD-01 | REQ-RUN-001；解释 EX-TD-OWNER | Task 要保存目标、发起人和数据范围。该条没有指定归属。Owner 已接受：归 RUN，不是 A 的资产 |
| ACX-RUN-TD-02 | REQ-RUN-001；REQ-RUN-002 | 装配完成后，TaskRun 才能固定 Assignment、Release 和 Artifact |
| ACX-RUN-LEASE-M3 | REQ-SEC-005；REQ-RUN-002；REQ-RUN-004 | 离线租约限定范围和时效。TaskRun 固定当次事实。状态机不得非法流转 |
| ACX-B-M0 | REQ-SEC-001；REQ-SEC-002；REQ-SEC-004；REQ-SEC-008 | 身份、授权组合、审批绑定和只追加审计 |
| ACX-B-M1 | REQ-SEC-002；REQ-SEC-003 | 跨租户默认拒绝。PEP 在实际 API 执行。本任务是包装，不代替 R1-03 |
| ACX-B-M2 | REQ-NFR-001；REQ-SEC-008 | 同事务事实一致。审计只追加 |
| ACX-B-M3 | REQ-MKT-009；REQ-SEC-002 | 撤权影响后续动作。当次授权仍要新的判定 |
| ACX-B-M4 | REQ-SEC-003；REQ-FLT-001 | 节点身份与人员身份分离。节点使用自己的证书身份 |
| ACX-B-M5 | REQ-SEC-008；REQ-NFR-008 | 审计可校验。恢复演练不替代准入 |
| ACX-REQ-MAP-01 | EX-META | 过程任务。TRACEABILITY 维护规则 1 要求以后登记，它本身不是产品 REQ |
| ACX-XREG-01 | EX-XREG | 登记契约版本和 Digest 是验收过程，不是一条产品能力 REQ |
| ACX-XREG-02 | EX-XREG | 证据失效后重验同样是过程。M5 只是全链复核点 |

子任务继承父行的 Req，不另编编号。`GAPA-R2-00.APP-WRITE` 继承 REQ-AST-002。`GAPC-P0-05.SHAPE` 与 `.IMPL` 继承 P0-05 的两条 SEC。`GAPA-R5-01.BACKUP` 继承 REQ-NFR-008。`GAPA-R5-01.ALERT` 使用 EX-R5-ALERT 所指向的 REQ-NFR-005。`GAPA-R5-01.DRILL` 继承 REQ-NFR-008 的恢复演练句。

### 被引用 REQ 的反向索引

下表只列本批已经引用的 REQ。同一 REQ 可以对应多项任务。依据里点名、但不作为映射目标的条目也列在这里，并写明非映射目标。`docs/requirements/` 里没有出现在下表的条目，不从目录删除，也不算本批任务的 UNMAPPED。`ACX-REQ-MAP-01` 的交付包含未引用清单的取舍规则：不在本批 M0–M5 范围，或与冻结基线冲突因而不采用。该规则已随映射由 Owner 接受。本 PR 不改需求目录，也不把目录里未列入 §1.1 的条目写成已实现。

| Req | 本批任务 |
|---|---|
| REQ-AST-001 | GAPA-R0-01（相关）、GAPA-R2-04 |
| REQ-AST-002 | GAPA-R0-02、R2-00、R2-02；GAPC-P0-01；ACX-A-TYPE-SKILL、TOOL |
| REQ-AST-003 | GAPA-R0-01、R0-05、R2-01、R2-02、R2-03、R3-04；ACX-A-TYPE-SKILL |
| REQ-AST-004 | ACX-A-TYPE-TOOL、CONNECTOR |
| REQ-AST-005 | ACX-A-TYPE-SCHEMA |
| REQ-AST-006 | GAPC-P0-02（相关）；ACX-A-TYPE-ONTOLOGY |
| REQ-AST-008 | GAPA-R0-05、R3-02、R3-03 |
| REQ-AST-009 | GAPC-P1-03（相关） |
| REQ-KCX-001 | ACX-A-TYPE-KNOWLEDGE |
| REQ-KCX-002 | ACX-A-TYPE-KNOWLEDGE |
| REQ-KCX-004 | ACX-A-TYPE-CONTEXT |
| REQ-KCX-005 | ACX-A-TYPE-CONTEXT |
| REQ-RBR-002 | GAPC-P0-01、P0-02 |
| REQ-RBR-004 | ACX-A-REL-01、REL-02、REL-03 |
| REQ-RBR-007 | ACX-A-REL-01 的相关项。五态名字不替换该条原文 |
| REQ-FLT-001 | ACX-B-M4 |
| REQ-FLT-003 | GAPC-P0-06 |
| REQ-FLT-004 | GAPA-R4-02 |
| REQ-FLT-005 | GAPA-R4-01、R4-02 |
| REQ-RUN-001 | ACX-RUN-TD-01、TD-02 |
| REQ-RUN-002 | ACX-RUN-TD-02、LEASE-M3 |
| REQ-RUN-004 | ACX-RUN-LEASE-M3 |
| REQ-SEC-001 | ACX-B-M0 |
| REQ-SEC-002 | GAPA-R0-04、R1-01、R1-02、R1-05；GAPC-P0-05、P0-07（相关）；ACX-B-M0、B-M1、B-M3 |
| REQ-SEC-003 | GAPA-R0-04、R1-01、R1-03；ACX-B-M1、B-M4 |
| REQ-SEC-004 | GAPA-R0-03、R1-04；GAPC-P0-05；ACX-B-M0 |
| REQ-SEC-005 | ACX-RUN-LEASE-M3 |
| REQ-SEC-007 | GAPA-R4-01 |
| REQ-SEC-008 | ACX-B-M0、B-M2、B-M5 |
| REQ-UI-001 | GAPA-R5-02 |
| REQ-UI-007 | GAPA-R5-02；GAPC-P2-01 |
| REQ-EVA-001 | GAPC-P1-02。不采用其中 L3 等于业务价值的句子 |
| REQ-EVA-006 | GAPC-P1-01 依据中提及，非映射目标。该条是人工反馈，不是 CONFIRMED |
| REQ-EVA-008 | GAPC-P1-03 |
| REQ-NFR-001 | GAPA-R3-01；ACX-A-REL-01、REL-02、REL-03；ACX-B-M2 |
| REQ-NFR-005 | 仅 GAPA-R5-01 的告警部分，经 EX-R5-ALERT |
| REQ-NFR-008 | GAPA-R5-01；ACX-B-M5 |
| REQ-MKT-001 | GAPC-P0-03、P0-04 |
| REQ-MKT-006 | GAPC-P0-04 |
| REQ-MKT-009 | GAPC-P0-07；ACX-B-M3 |

## 2. 标准 Task Order 模板

实施单冻结为这些字段。大任务的子任务使用同一模板。

| 字段 | 要求 |
|---|---|
| Task Identity | 原 ID 或 `原ID.子任务后缀` 或 `ACX-*`；§1.1 的 Requirement ID 或例外编号。不再把整批写成 UNMAPPED |
| Objective | 这一项完成时哪条事实为真 |
| Scope | 允许改动的事实与文件范围。本规划阶段的范围是文档 |
| Out of Scope | 明确不改的所有权、环境、开关 |
| Dependencies | 前置 Task ID 与外部门 |
| Contract | 引用的基线契约版本。变更要 ADR |
| Deliverables | 可指出的产物 |
| Acceptance | 正向与负向。NOT RUN 不得记通过 |
| Scenario | 真实集成或隔离 LAB 中的场景名。没有则写「设计任务，无运行场景」 |
| Evidence | 环境、身份、版本、Digest、Decision。本规划全部 NOT RUN |
| Rollback | 如何退回，以及什么不得当作回滚 |
| Owner | 唯一主 Owner |
| Developer | 建议职责名。未指派具体的人 |
| Reviewer | 不得是同一任务的作者 |
| Status | PROPOSED、READY、IN_PROGRESS、BLOCKED、DONE 之一 |

分类：

| 类 | 含义 |
|---|---|
| DECISION | 只有 Human 能把它从 PROPOSED 变成接受。Worker 不能代签。M0 的 DECISION 任务已由 Owner 接受，因此为 DONE |
| IMPLEMENTATION | 改产品代码或迁移。在对应设计门接受前是 BLOCKED。M0 已接受后，只有标成 READY 的实现可以在本规划合入后开工，并且尚未开始 |
| VERIFICATION | 跑验收并留下证据。脚本存在不是 VERIFICATION 完成 |
| INTEGRATION | 跨域顺序、联合门或场景编排。不把某一域的写路径收归编排者 |

执行链是：阶段门 → 主线（A、B、C 或 RUN）→ 工作包 → Task Order → 子任务 → PR → 独立 QA → 阶段验收。操作 Worker 对自己打开的 PR 负责到 ready。独立 QA 不是该 PR 的作者。Reviewer 也不是作者。

A 与 C 可以定义本领域契约。跨域契约由 Manager 协调。冻结后一线不得单方修改。

## 3. 原 Task ID 全量

读表：Req 不在本节重复，权威在 §1.1。Test / Evidence 在实现完成前都是 NOT RUN。Developer 与 Reviewer 是职责名。Status 见每行。差距追溯不替代 Req。

### 3.1 GAPA

| Task ID | M | 主线 | 类 | 差距追溯 | 主 Owner | 协作 | 前置 | 后续 | Status |
|---|---|---|---|---|---|---|---|---|---|
| GAPA-R0-01 | M0 | A | DECISION | G2 | A | B 核对引用不被重编号 | 无 | R0-02、R0-03、R0-04、R0-05 | DONE |
| GAPA-R0-02 | M0 | A | DECISION | G3 | A | RUN 核对 Digest 重算 | R0-01 | R0-06、R2-00、R4-01 | DONE |
| GAPA-R0-03 | M0 | B | DECISION | G6 | B | A 核对消费对象是版本与 Digest | R0-01 | R0-06、R1-04 | DONE |
| GAPA-R0-04 | M0 | B | DECISION | G4、G5 | B | A 提供资源清单 | R0-01 | R0-06、R1-01、R1-02、R1-03 | DONE |
| GAPA-R0-05 | M0 | A | DECISION | G7、G8、G9 | A | C 确认生产链不含 Grant 或 Assignment | R0-01 | R0-06、R3-01、R3-02、R3-04、R4-01 | DONE |
| GAPA-R0-06 | M0 | A | DECISION | 设计接受门 | Human | 无。Reviewer 不替代 Human | R0-02、R0-03、R0-04、R0-05 | R1-01、R1-02、R1-03、R1-04、R2-00、R2-01、R2-02、R3-01、R3-02、R3-04 | DONE |
| GAPA-R1-01 | M1 | A | IMPLEMENTATION | G4 | A | B 产生 Decision | R0-04、R0-06 | R1-05、R5-02 | READY |
| GAPA-R1-02 | M1 | A | IMPLEMENTATION | G5 | A | B | R0-04、R0-06 | R1-05 | READY |
| GAPA-R1-03 | M1 | B | IMPLEMENTATION | G5 | B | A 接线 | R0-04、R0-06、B 线门；与 RS-4、RS-5 串行 | R1-05 | BLOCKED |
| GAPA-R1-04 | M1 | B | IMPLEMENTATION | G6 | B | A | R0-03、R0-06、B 线门；与 RS-4、RS-5 串行 | R1-05、R4-02 | BLOCKED |
| GAPA-R1-05 | M1 | A | VERIFICATION | G4、G5 | A | B 核对 Decision | R1-01 至 R1-04 | 无编码后续；R4 只引用其身份证据 | BLOCKED |
| GAPA-R2-01 | M2 | A | IMPLEMENTATION | G2 | A | B 核对审计未被改写 | R0-01、R0-06 | R2-03 | BLOCKED |
| GAPA-R2-00 | M2 | A | IMPLEMENTATION | G3 | A | B | R0-02、R0-06 | R2-02 | BLOCKED |
| GAPA-R2-02 | M2 | A | IMPLEMENTATION | G3 | A | B | R2-00、R0-06 | R2-03、R3-01、R4-02、R5-01 | BLOCKED |
| GAPA-R2-03 | M2 | A | IMPLEMENTATION | G2 | A | C 确认没有第二套版本被 RolePackage 引用 | R2-01、R2-02 | R2-04、R5-01 | BLOCKED |
| GAPA-R2-04 | M2 | A | IMPLEMENTATION | G2 | A | B | R2-03 | 无 | BLOCKED |
| GAPA-R3-01 | M2 | A | IMPLEMENTATION | G7 | A | B 核对审计同事务且不被改写 | R0-05、R0-06、R2-02 | R3-03、R4-02 | BLOCKED |
| GAPA-R3-02 | M2 | A | IMPLEMENTATION | G9 | A | RUN | R0-05、R0-06 | R3-03 | BLOCKED |
| GAPA-R3-03 | M2 | A | IMPLEMENTATION | G9 | A | B | R3-01、R3-02 | 无 | BLOCKED |
| GAPA-R3-04 | M2 | A | IMPLEMENTATION | G8 的停用语义 | A | C | R0-05、R0-06 | 无 | BLOCKED |
| GAPA-R4-01 | M4 | RUN | DECISION | G10 | RUN | A 确认 Manifest 字段 | R0-02、R0-05、B 线门 | R4-02 | BLOCKED。契约决定的接受人是 Human，Worker 不得代签 |
| GAPA-R4-02 | M4 | RUN | VERIFICATION | G10 | RUN | A | R4-01、R2-02、R3-01、R1-04、B 线门 | 无 | BLOCKED |
| GAPA-R5-01 | M5 | A | INTEGRATION | G11 | A | RUN 提供装载副本位置 | R2-02、R2-03 | 子任务见 §5.2。父任务在三个子任务都验收后才 DONE | BLOCKED |
| GAPA-R5-02 | M5 | A | IMPLEMENTATION | G12 | A | 未改这些页面的 Reviewer | R1-01 | 无 | BLOCKED |

每项的 Objective、Scope、Contract、Acceptance、Scenario、Evidence、Rollback 保持 GAP-A 整改规划 §3 的原文要求。本文件不改那些句子的含义。共同 Contract 是基线 `asset/1.0`、`release/1.0`、`authorization/1.0`、`approval/1.0`、`audit/1.0` 中与该任务有关的部分。共同 Evidence 环境不是生产。共同 Rollback 见路线图对应阶段。建议 Developer 是主 Owner 域的工程师。建议 Reviewer 是上表协作列中不编写该任务的一方；R0-06 的 Reviewer 不替代 Human。

`GAPA-R4-01` 的写入 Owner 仍是 RUN。它包含契约决定。需要 Human 接受时，Worker 不能代签，也不能把设计稿写成已接受。`GAPA-R5-01` 的父 ID 保留。它不再标成纯 VERIFICATION：告警和备份是实现或配置，演练是验证。

G1 与 G13 没有 Task ID。G1 已被 PR #38 取代。G13 是生产准入，保持 NOT ADMITTED，不设实现任务。

### 3.2 GAPC

| Task ID | M | 主线 | 类 | 差距追溯 | 主 Owner | 协作 | 前置 | 后续 | Status |
|---|---|---|---|---|---|---|---|---|---|
| GAPC-P0-01 | M2 | A | IMPLEMENTATION | RolePackage 对账的读模型 | A | C 确认不能用自报 digest | G1，`GAPA-R0-06`，`GAPA-R0-01` | P0-02 | BLOCKED |
| GAPC-P0-02 | M3 | C | IMPLEMENTATION | 维度 3 RolePackage | C | A | P0-01，因而继承 R0-06 与 R0-01 | P0-03 | BLOCKED |
| GAPC-P0-03 | M3 | C | IMPLEMENTATION | 维度 1、3 | C | B 核对失败有审计 | P0-02 | P0-04 | BLOCKED |
| GAPC-P0-04 | M3 | C | IMPLEMENTATION | 维度 2 | C | B | P0-03 | P0-06。原依赖图已有这条边，卡片未列 | BLOCKED |
| GAPC-P0-05 | M1 形状，M3 实现 | B | IMPLEMENTATION | 维度 5、8 | B | RUN 确认没有 Decision 就不能选收尾 | 父行保持原前置：G1；integration 合入当时主线并完成差异复核；与 RS-4 排序。`.SHAPE` 不改代码，不继承改文件的那一段 | P0-06、P0-07。父 ID 在 `.SHAPE` 与 `.IMPL` 都验收后才 DONE | BLOCKED |
| GAPC-P0-06 | M3 | RUN | IMPLEMENTATION | 维度 4 | RUN | C | 原依赖图已有 `P0-04` 与 `P0-05` 指向本任务，卡片未列。本规划把这两条边写入卡片，不是新增一条边。目标仍是保存 Grant 快照 | P0-07 | BLOCKED |
| GAPC-P0-07 | M3 | C | INTEGRATION | 维度 2、5 | C | B、RUN。三份写路径分开 PR | P0-06；继承 P0-05 的 integration 与 RS-4 前置 | P1 的实现写、P2-02 | BLOCKED |
| GAPC-P1-01 | M5 | C | IMPLEMENTATION | 维度 6 | C | B 核对确认人是 Human | 写入实现不得早于 P0-06。接口评审可与 P0 后期并行 | P2-02 | BLOCKED |
| GAPC-P1-02 | M5 | C | IMPLEMENTATION | 维度 7 | C | RUN 提供使用事实；A 复核 | 不把 L0/L2/L3 改名为价值 | P2-02 | BLOCKED |
| GAPC-P1-03 | M5 | A | IMPLEMENTATION | 维度 7 | A | RUN 提供反馈；C 提供消费侧引用 | 新 Version 仍走 A 的验证与发布 | P2-02 | BLOCKED |
| GAPC-P2-01 | M3 | C | VERIFICATION | 维度 1 | C | 未改该页面的 Reviewer | 已对账的 Listing 与 Grant。不并行加固信任调用方标志的旧页面 | 不阻塞 P0 负向 | BLOCKED |
| GAPC-P2-02 | M5 | C | INTEGRATION | C-E2E-01 | Manager | A、B、RUN。场景负责人不代替各域写入 | P0 全部、P1 全部、`GAPA-R2-02`、`GAPA-R3-01` | 无 | BLOCKED |

GAP-C 的 G0–G4 是门禁，不是 Task ID。ADR-C01/C02/C03 已由 Owner 按 `AC-M0-DECISION-2026-12-10` 接受，不是已开工任务。C 的任一实现都不得绕开 `GAPA-R0-06` 与 `GAPA-R0-01`：消费链从 `GAPC-P0-01` 进入。P0-02、P0-03、P0-04 从这条链继承这两道门。P0-06 同时继承 P0-04 这条链，以及 P0-05 原有的前置。两条入边都来自原依赖图。

## 4. 新增任务

这些 ID 是新的，因为原规划没有六类资产的逐类型生产能力任务、没有把 Artifact 存储与数据库事务分开的 Release 专项、没有 Task Definition、没有把已有 Lease 放进 M3 同链的验收、没有 B 线自己的 M0–M5 交付、没有跨阶段证据失效任务，也没有把本批任务对回 `docs/requirements/` 的映射任务。它们不替换任何一个原 ID。Req 见 §1.1，下表不重复。

| Task ID | M | 主线 | 类 | 主 Owner | 协作 | 前置 | 后续 | 理由 | Status |
|---|---|---|---|---|---|---|---|---|---|
| ACX-REQ-MAP-01 | M0 | Manager | DECISION | Human | A、B、C、RUN 核对各自行 | 无编码 | M0 Joint Gate | 条目级双向映射与例外已接受。未改需求目录 | DONE |
| ACX-A-TYPE-SKILL | M2 | A | INTEGRATION | A | RUN 核对装载 | R0-01、R2-00、R2-02 | `.SINGLE-SOURCE` 然后 `.VERIFY`；R4-02 引用 Digest | 父 ID 保留。旧表单源是实现缺口，父任务不是纯验证 | BLOCKED |
| ACX-A-TYPE-TOOL | M2 | A | INTEGRATION | A | B 核对 permissionRef 不是 Decision | R2-00、R2-02，其中内容列 UPDATE 由 `R2-00.APP-WRITE` 关闭 | `.RELEASE-CLOSURE` 然后 `.VERIFY` | Release 闭包仍缺。mcp-server 不是可消费条目 | BLOCKED |
| ACX-A-TYPE-KNOWLEDGE | M2 | A | INTEGRATION | A | C 消费 REFERENCE | R0-01、R2-02 | `.REFERENCE-CLOSURE` 然后 `.VERIFY` | REFERENCE 闭包是实现缺口 | BLOCKED |
| ACX-A-TYPE-CONTEXT | M2 | A | INTEGRATION | A | C | R0-01、R2-02 | 同上 | REFERENCE 闭包是实现缺口。Context 已纳入六类。冻结基线正文仍写 Connector，名单变化另走 ADR | BLOCKED |
| ACX-A-TYPE-ONTOLOGY | M2 | A | INTEGRATION | A | RUN | R2-02、R3-03 | `.RELEASE-CLOSURE` 然后 `.VERIFY` | Release 闭包仍缺。Provider 注册证明留在 M4 | BLOCKED |
| ACX-A-TYPE-SCHEMA | M2 | A | INTEGRATION | A | C | R0-01、R2-02 | `.SEED`、`.RELEASE-CLOSURE`，然后 `.VERIFY` | 种子缺 `schema` 行，Release 闭包也未单列 | BLOCKED |
| ACX-A-TYPE-CONNECTOR | M0 | A | DECISION | Human | A | 无 | 已批准排除为独立资产，保留交付通道。没有实现子任务。Context 纳入六类。基线名单变化另走 ADR | 基线正文仍写 Connector，种子没有该类型。排除已接受 | DONE |
| ACX-A-REL-01 | M0 | A | DECISION | Human | A、RUN | R0-02、R0-05 的设计 | REL-03、REL-02 | 四段一致性与 `release.*` 五态已接受。REL-03 仍 BLOCKED | DONE |
| ACX-A-REL-02 | M2 | A | VERIFICATION | A | RUN | REL-01、REL-03、R3-01 | M2 Joint Gate | 五类失败的可见性与可消费性。本规划 NOT RUN | BLOCKED |
| ACX-A-REL-03 | M2 | A | IMPLEMENTATION | A | B 核对审计与 Outbox 同事务 | R0-06、REL-01、R2-02。不并进 R3-01 的原意 | REL-02 | R3-01 不包含外部对象存储的发布指针 | BLOCKED |
| ACX-RUN-TD-01 | M0 | RUN | DECISION | Human | A、C | 基线 Runtime 契约 | TD-02 仍 BLOCKED。归属已接受不使 M3 门通过 | 归 RUN，不是 A 的资产。不建第二份权威 | DONE |
| ACX-RUN-TD-02 | M3 | RUN | IMPLEMENTATION | RUN | A 只提供 Release 引用；B 提供策略快照 | TD-01 已接受；P0-02 的 RolePackage Digest | `ACX-RUN-LEASE-M3` | 装配完成才允许调度。TD-01 已接受。本任务与 M3 门仍 BLOCKED，实现未开始 | BLOCKED |
| ACX-RUN-LEASE-M3 | M3 | RUN | VERIFICATION | RUN | B 证明 Lease 不是 Decision | TD-02；现有 C2 门禁保持；P0-06、P0-07、P0-05.IMPL | M3 Joint Gate | 与 TD-02 是先后关系，不是可跳过的条件。不重做 C2-13 | BLOCKED |
| ACX-B-M0 | M0 | B | DECISION | B | A、C、RUN 消费契约 | 基线 B 契约 | R0-06、B-M1 | B 不拥有业务数据。契约交付已接受。B-M1 仍 BLOCKED | DONE |
| ACX-B-M1 | M1 | B | INTEGRATION | B | A | B-M0、R1-03、R1-04、P0-05.SHAPE、B 线门 | `.SEQUENCE` 与 `.VERIFY`，然后 B-M2 | 包装与验收。不标 IMPLEMENTATION，也不复制原实现 PR | BLOCKED |
| ACX-B-M2 | M2 | B | VERIFICATION | B | A | R3-01、R1-04 | M2 Joint Gate | 验证事实一致性。不开发 A 的资产模型 | BLOCKED |
| ACX-B-M3 | M3 | B | VERIFICATION | B | C、RUN | P0-05.IMPL、P0-07 | M3 Joint Gate | Grant、Assignment、撤权、Decision 联动。不重做记录形状 | BLOCKED |
| ACX-B-M4 | M4 | B | VERIFICATION | B | RUN | B-M3、R4-02、路线图 §7 节点文件顺序 | M4 Joint Gate | Runtime/Node 身份与 Tool 授权 | BLOCKED |
| ACX-B-M5 | M5 | B | VERIFICATION | B | Human 复核者不是实现作者 | M1–M4 审计样本 | M5 Joint Gate | 审计完整性、运营监控、安全复核。不是生产准入 | BLOCKED |
| ACX-XREG-01 | M0 | Manager | INTEGRATION | Manager | A、B、C、RUN | 基线八份契约 `1.0` | 每扇阶段门的登记 | 持续回归规则已接受。各门登记证据仍 NOT RUN | DONE |
| ACX-XREG-02 | M0–M5 持续触发；M5 为全链复核 | Manager | VERIFICATION | Manager | 受影响域 | XREG-01；任一 Manifest、Approval、Principal 或契约变化 | 受影响阶段门重开。不是从 M5 指回 M0 的依赖边 | 每扇门都可触发。M5 只复核全链 | BLOCKED |

`ACX-B-M1` 的类是 INTEGRATION，不是 IMPLEMENTATION。`.SEQUENCE` 只编排顺序，`.VERIFY` 只收证据。`GAPA-R1-03`、`R1-04` 和 `GAPC-P0-05.IMPL` 仍各有自己的实现 PR。`P0-05.SHAPE` 不改这些文件。同一重叠文件不得由这些 PR 并行修改，顺序见路线图 §7。父任务在两个子任务都验收后才 DONE。

## 5. GAPA-R2-02 拆分示例

父 ID `GAPA-R2-02` 保留，含义仍是「冻结内容的数据库保证」。子任务使用父 ID 加后缀，各自有 PR、独立 QA 和回滚。不要把应用改写排进数据库 REVOKE 之后。

检查结果：APP-WRITE 是 `GAPA-R2-00` 的内容，不是 `GAPA-R2-02` 的后继。GAP-A 已写明 R2-02 的前置是 R2-00，并且 R2-00 的代码扫描未通过时 R2-02 不得实施。若把 APP-WRITE 当成 R2-02 的最后一个子任务，就会先 REVOKE、再改三条仍在 UPDATE 的冻结路径，冻结会失败。因此 APP-WRITE 的 ID 挂在 R2-00 下面，并作为 R2-02 两个实现子任务的前置。

| 子任务 | 父 ID | 类 | 交付边界 | PR | QA | 回滚 | 依赖 |
|---|---|---|---|---|---|---|---|
| GAPA-R2-00.APP-WRITE | GAPA-R2-00 | IMPLEMENTATION | Context、Knowledge、Tool 三条路径在 INSERT 时写齐受保护列。`stampToolAssetMetadata` 不再在 `onSend` 补写这些列。不含 REVOKE | 单独 PR，只含应用写入顺序 | 独立 QA 看隔离库成功记录和 `governance/src` 扫描。本规划 NOT RUN | 若 R2-02 的 REVOKE 尚未执行，可以退回旧的 UPDATE 对齐。已冻结内容不改写 | R0-02、R0-06 |
| GAPA-R2-02.DB-IMMUTABLE | GAPA-R2-02 | IMPLEMENTATION | 应用角色不能 UPDATE R0-02 列出的内容列，不能 DELETE `asset_version`。投影列仍可 UPDATE。不含 PL/pgSQL，不含静默 RULE。HD-3 若选择条件语义，本子任务改为等待迁移器扩展，不提前 REVOKE | 单独迁移 PR | 独立 QA 先核对 APP-WRITE 扫描已通过 | 默认不恢复 UPDATE 或 DELETE。放宽是另一次 Human 决定 | APP-WRITE 的扫描通过 |
| GAPA-R2-02.NEGATIVE-TEST | GAPA-R2-02 | VERIFICATION | 应用角色 UPDATE 内容列失败，DELETE 版本行失败，投影列 UPDATE 仍成功。三条冻结路径在 REVOKE 之后仍成功。重算 Digest 一致 | 可以与迁移分 PR；不得只交测试脚本而不跑 | 独立 QA。超级用户在演练之外改内容不算通过 | 不把内容列加回可更新名单来让负向变绿 | DB-IMMUTABLE |
| GAPA-R2-02.RECOVERY | GAPA-R2-02 | VERIFICATION | 写明误伤时向前修投影名单。演练「REVOKE 已执行时拒绝放宽」。不执行生产手工 SQL | 单独说明 PR，不夹带放宽权限 | 独立 QA 核对默认不回滚 | 本子任务本身不发放 UPDATE | DB-IMMUTABLE 的设计，不要求先在生产执行 |

父任务在四个子任务的 QA 都通过之前不得标 DONE。只合并 APP-WRITE 的 PR 不使 R2-02 通过。

### 5.1 其他大任务的拆分规则

规则适用于任何同时包含决定、迁移、负向和恢复，或同时包含多个写 Owner 的原 ID。

1. 父 ID 保留原目标，不新建一个意思相同的 `ACX-*`。
2. 子任务 ID 是 `父ID.后缀`。后缀表达交付边界：例如 `DB`、`APP`、`NEGATIVE`、`RECOVERY`，或写路径域 `C`、`B`、`RUN`。
3. 子任务的依赖按事实排。发现原顺序会让负向或保护措施先于写入修复时，写明纠正，不照抄。
4. 每个子任务一个 PR，一个不是作者的 QA。父任务的 Worker 可以对多个子 PR 负责，但 QA 仍分离。
5. 回滚按子任务写。安全收紧类的回滚不恢复没有 Decision 的放行。

按这条规则，后续实施单至少要这样拆，本规划不把它们再编号成新的顶层任务：

- `GAPA-R3-01`：数据库事务与 Outbox 行写入；Outbox 投递进程；进程中断负向。投递失败不回滚已提交事实，也不算事件已送达。
- `GAPC-P0-07`：C 只发布 Grant 与 epoch；B 写新 Decision；RUN 按 Decision 停接新任务并处理在途调用。三个 PR。父任务的回滚是整段失败关闭。
- `GAPC-P2-02`：场景编排是 INTEGRATION。E1–E9 各自的证据是 VERIFICATION 子任务。E2 与 E9 另依赖 R2-02 与 R3-01，不能先跑。

### 5.2 本轮补上的子任务

父 ID 含义不变。子任务不计入 §1 的顶层数量。父任务在列出的子任务全部验收之前不是 DONE。

| 子任务 | 父 ID | M | 类 | 交付边界 | 依赖 |
|---|---|---|---|---|---|
| GAPC-P0-05.SHAPE | GAPC-P0-05 | M1 | DECISION | 记录形状：Decision 输入包含 grant 标识和撤权 epoch。不改 `pdp.ts` | M0。不继承改代码所需的 integration 合入 |
| GAPC-P0-05.IMPL | GAPC-P0-05 | M3 | IMPLEMENTATION | 按已接受的形状实现，并在同一条链上复验。不重做形状 | `.SHAPE` 已接受；父行原有的 integration 与 RS-4 前置 |
| GAPA-R5-01.ALERT | GAPA-R5-01 | M5 | IMPLEMENTATION | 资产失败告警。口径用 EX-R5-ALERT 指向 REQ-NFR-005，不新编 REQ | R2-02、R2-03 |
| GAPA-R5-01.BACKUP | GAPA-R5-01 | M5 | IMPLEMENTATION | 数据库与对象存储的备份或恢复配置。不在生产执行 | 同上 |
| GAPA-R5-01.DRILL | GAPA-R5-01 | M5 | VERIFICATION | 隔离副本上的恢复演练。备份成功不算演练通过 | `.BACKUP` |
| ACX-B-M1.SEQUENCE | ACX-B-M1 | M1 | INTEGRATION | 排出 R1-03、R1-04、P0-05.IMPL 的文件顺序。本子任务不写产品代码 | B-M0、B 线门 |
| ACX-B-M1.VERIFY | ACX-B-M1 | M1 | VERIFICATION | 允许与拒绝都有 Decision。PDP 不可达则没有执行 | `.SEQUENCE` 以及它点名的实现任务 |
| ACX-A-TYPE-SKILL.SINGLE-SOURCE | ACX-A-TYPE-SKILL | M2 | IMPLEMENTATION | 旧 `skill` 表不再作为第二套可改 Digest 的源 | R0-01、R2-00、R2-02 |
| ACX-A-TYPE-SKILL.VERIFY | ACX-A-TYPE-SKILL | M2 | VERIFICATION | 证明单源与 Digest 不再随内容改写 | `.SINGLE-SOURCE` |
| ACX-A-TYPE-TOOL.RELEASE-CLOSURE | ACX-A-TYPE-TOOL | M2 | IMPLEMENTATION | Tool 进入受控 Release 闭包。内容列 UPDATE 不在这里重做 | `GAPA-R2-00.APP-WRITE`、R2-02 |
| ACX-A-TYPE-TOOL.VERIFY | ACX-A-TYPE-TOOL | M2 | VERIFICATION | 可消费 Release 只引用不可变 Tool 版本。mcp-server 不是条目 | `.RELEASE-CLOSURE` |
| ACX-A-TYPE-KNOWLEDGE.REFERENCE-CLOSURE | ACX-A-TYPE-KNOWLEDGE | M2 | IMPLEMENTATION | Provider、精确版本、身份、完整性与验证结果进入 Release 引用。不复制外部正文 | R0-01、R2-02 |
| ACX-A-TYPE-KNOWLEDGE.VERIFY | ACX-A-TYPE-KNOWLEDGE | M2 | VERIFICATION | 缺任一引用字段则不能进入可消费 Release | `.REFERENCE-CLOSURE` |
| ACX-A-TYPE-CONTEXT.REFERENCE-CLOSURE | ACX-A-TYPE-CONTEXT | M2 | IMPLEMENTATION | 与 Knowledge 同一 REFERENCE 闭包 | R0-01、R2-02 |
| ACX-A-TYPE-CONTEXT.VERIFY | ACX-A-TYPE-CONTEXT | M2 | VERIFICATION | 同上 | `.REFERENCE-CLOSURE` |
| ACX-A-TYPE-ONTOLOGY.RELEASE-CLOSURE | ACX-A-TYPE-ONTOLOGY | M2 | IMPLEMENTATION | Ontology 版本进入 Release 闭包。Provider 注册证明留在 M4 / R4-02 | R2-02、R3-03 |
| ACX-A-TYPE-ONTOLOGY.VERIFY | ACX-A-TYPE-ONTOLOGY | M2 | VERIFICATION | 编译文件不是 Release | `.RELEASE-CLOSURE` |
| ACX-A-TYPE-SCHEMA.SEED | ACX-A-TYPE-SCHEMA | M2 | IMPLEMENTATION | 补上 `asset_type` 的 schema 种子。不把缺行写成已完成 | R0-01 |
| ACX-A-TYPE-SCHEMA.RELEASE-CLOSURE | ACX-A-TYPE-SCHEMA | M2 | IMPLEMENTATION | Schema 进入 Release 闭包 | `.SEED`、R2-02 |
| ACX-A-TYPE-SCHEMA.VERIFY | ACX-A-TYPE-SCHEMA | M2 | VERIFICATION | 种子行与闭包都能被指出，缺一则 BLOCKED | `.SEED` 与 `.RELEASE-CLOSURE` |

六类子任务合计 13：Skill、Tool、Knowledge、Context、Ontology 各 2 个，Schema 3 个。Connector 父任务已批准排除为独立资产，保留交付通道，没有实现子任务。Context 纳入六类。基线名单变化另走 ADR。`GAPC-P0-05.SHAPE` 的状态是 DONE：Owner 已接受记录形状，Decision 输入包含 grant 标识和撤权 epoch。`.IMPL`、`ACX-B-M1.SEQUENCE`、`ACX-B-M1.VERIFY` 以及本表其余子任务仍是 BLOCKED。没有把实现子任务标成 READY。

## 6. 依赖 DAG 与循环检查

前置关系就是 §3 与 §4 的「前置」列，加上路线图 §7 的 B 线门。下面只画跨域关键路径。细边以表格为准。

```mermaid
flowchart TD
  r001[GAPA-R0-01]
  r006[GAPA-R0-06]
  r200[GAPA-R2-00]
  r202[GAPA-R2-02]
  r301[GAPA-R3-01]
  p001[GAPC-P0-01]
  p002[GAPC-P0-02]
  p003[GAPC-P0-03]
  p004[GAPC-P0-04]
  p005[GAPC-P0-05]
  p006[GAPC-P0-06]
  p007[GAPC-P0-07]
  p202[GAPC-P2-02]
  r001 --> r006
  r006 --> r200
  r200 --> r202
  r202 --> r301
  r006 --> p001
  r001 --> p001
  p001 --> p002
  p002 --> p003
  p003 --> p004
  p004 --> p006
  p005 --> p006
  p006 --> p007
  p005 --> p007
  td02[ACX-RUN-TD-02]
  lease[ACX-RUN-LEASE-M3]
  td02 --> lease
  r202 --> p202
  r301 --> p202
  p007 --> p202
```

循环检查：从每个原 ID 与每个 `ACX-*` 沿前置反向走，没有节点回到自己。`P0-04` 与 `P0-05` 都指向 `P0-06`。这两条边是原依赖图已有、卡片未列的边，不是新加的依赖。`P0-04` 这条链停在 `P0-01`，再进入 `R0-06` 与 `R0-01`，没有回到 `P0-06`。`P0-05` 不依赖 `P0-06` 或 `P0-07`。`P0-05.SHAPE` 先于 `.IMPL`，`.IMPL` 不反过来前置 `.SHAPE`。`P2-02` 依赖前面的 P0/P1 与 R2-02、R3-01，这些节点不依赖 `P2-02`。`ACX-A-REL-03` 依赖 R3-01 的列边界，R3-01 不依赖 REL-03。`ACX-RUN-TD-02` 先于 `ACX-RUN-LEASE-M3`，Lease 不前置 TD-02。`ACX-XREG-02` 从 M0 到 M5 持续触发。它要求重开较早阶段门时，那是证据失效后的新一次验收，不是从 M5 画回 M0 的边。检查结论：当前前置关系是有向无环。

禁止出现、并且当前图中没有的边：

- 从 `GAPC-P0-02`、`P0-03`、`P0-04` 或 `P0-06` 直接开工，而不经过 `P0-01` 及其上的 `GAPA-R0-06` 与 `GAPA-R0-01`。
- `GAPC-P2-02` 不依赖 `GAPA-R2-02` 与 `GAPA-R3-01` 就比较 E2 或 E9 的 Digest。
- RS-4、RS-5、RS-6 排在 B-1 窗口收口并且 integration 合入当时主线之前。
- 安全回滚把系统放回没有 Decision 的执行。`P0-05` 与 `P0-07` 在旧级联已删除时必须一起退回。

B 线门不是 R0 节点。它是 R1-03、R1-04、R4-01、R4-02、P0-05、P0-07 的外部前置。B-1 结果未知，实施时重新核实，不把图中的门画成已通过。

## 7. 状态含义

| Status | 在本规划中的用法 |
|---|---|
| PROPOSED | 决定或记录任务已经写明，Human 尚未接受。M0 强制决定不再使用此状态 |
| READY | 设计门已接受，允许在本规划合入后开始实现。实现尚未开始。当前只有 `GAPA-R1-01` 与 `GAPA-R1-02` |
| IN_PROGRESS | 本规划不使用。没有派开发 |
| BLOCKED | 实现或验收还缺 B 线门、上游任务，或该阶段尚未授权开工 |
| DONE | 决策已被 Human 接受，或验收已经完成。实现任务不得用 DONE 表示代码已写完。当前 DONE 只表示 M0 决策完成，以及 `GAPC-P0-05.SHAPE` 的形状接受。没有运行验收 DONE |

第二轮 Kimi QA PASS 不改变测试状态。PR #39 与 PR #40 仍是 OPEN，本文件不合并它们。B-1 结果未知。CI 与测试 **NOT RUN**。M0 决策 DONE 只表示 Owner 已接受，不表示实现或 M1 及以后的阶段门通过。生产准入 **NOT ADMITTED**。
