# EAAGP M0–M5 生产化路线图

| 项 | 内容 |
|---|---|
| 文档 ID | AC-M0-M5-ROADMAP-1.0 |
| 状态 | **M0 ACCEPTED / Design Accepted**。M1 仅进入授权实施阶段，未通过。M2–M5 未通过 |
| 日期 | 2026-12-09 起草；M0 接受日 2026-12-10 |
| 性质 | 规划。Owner 已明确接受 M0。M1 非重叠实现仅 `GAPA-R1-01` 与 `GAPA-R1-02` 为 READY，须待本规划合入后开工，当前未开始。本文件不改产品代码，不合并 PR，不构成生产变更授权 |
| 基线 | 远端 `feat/eaagp001-ontology-skill` @ `cb4c7d00b030d59f434fc5027cab2f2e0c275d5d`（PR #38 合并，2026-12-09T04:38:32Z）。正文以该 tip 的 `docs/architecture/00`–`03` 与 `docs/architecture/decisions/ADR-002-a-c-b-run-boundaries.md` 为准。Baseline ID `AC-BASELINE-2026-12-09`，Version `1.0.0`，状态 FROZEN |
| 差距输入 | GAP-A：PR #39，HEAD `b947aa549920df1376903a4cab6b6d3c5e339257`，状态 OPEN。GAP-C：PR #40，HEAD `a3296dd49ad164ec1194ca75f09e251e552400af`，状态 OPEN。两份 PR 均未合并 |
| 配套 | [task-mapping-and-task-orders.md](./task-mapping-and-task-orders.md)；[acceptance-and-evidence-baseline.md](./acceptance-and-evidence-baseline.md) |
| 测试 | 本规划 **NOT RUN**。未连接生产。未重跑 CI。B-1 结果未知。QA 的 PASS 只表示可继续审阅，不表示 M1 及以后的门已通过、PR 已合并或测试已运行 |
| 修订 | 2026-12-09，按 QA 阻断项 B-1、MB-1 至 MB-5 与建议 N-1 至 N-3、MN-1 至 MN-7 修订。2026-12-10 写入 Owner 的 M0 接受记录。M1–M5 不标通过 |
| M0 接受 | **ACCEPTED / Design Accepted**。记录 ID `AC-M0-DECISION-2026-12-10`。决策人 `Owner（Home Chat item 30 event e528）`。日期 `2026-12-10`。这是 Owner 明确接受，不是 Worker 代签。当前接受版本：本文件 `AC-M0-M5-ROADMAP-1.0`、任务映射 `AC-M0-M5-TASKMAP-1.0`、验收基线 `AC-M0-M5-ACCEPTANCE-1.0`。文档 ID 不递增 |
| 生产准入 | **NOT ADMITTED**。M0 接受不等于生产准入。M5 通过也不等于生产准入 |

本路线图把 A、C 两条独立主线放进统一的 M0–M5 阶段门。阶段门是集成检查点，不合并领域所有权。A 持有 Asset 与 Asset Release。C 持有 RolePackage 消费发布、Listing、Application、Grant 与价值复核。RUN 持有 Assignment、Manifest/Load、Session、TaskRun 与运行证据。B 持有 Principal、Action、Approval、Policy、Decision 与审计契约，不接管业务行。

原 `GAPA-*` 与 `GAPC-*` 的含义保持不变。补充工作只用 `ACX-*` 新编号，理由见任务映射。跨域契约由 Manager 协调。冻结后任何一线不得单方修改；变更必须另开 ADR 或契约变更记录，并做影响分析。

## 1. 阶段门

六扇门都检查两件事：本阶段工作包达到 DONE，以及前置阶段的交付物在验收当时仍然有效。DONE 的定义见任务映射：验收完成。代码写完、PR 创建或测试脚本存在，都不是 DONE。

验收当时必须记录所依据的契约版本与 Digest。至少包括：`asset/1.0`、`release/1.0`、`identity/1.0`、`authorization/1.0`、`approval/1.0`、`runtime/1.0`、`audit/1.0`、`idempotency/1.0`（确认日期 2026-12-09），以及该次场景实际引用的 Asset Version、Release、RolePackage Release、Grant epoch、Manifest、Decision 的 ID 与 Digest。Manifest、Approval、Principal 或上述契约的变化，触发影响分析、旧证据失效判定，以及必要的跨阶段回归。`ACX-XREG-01` 规定每扇门如何登记。`ACX-XREG-02` 从 M0 到 M5 持续触发；M5 只是全链复核点，不是它唯一的归属阶段。

例：M4 的 Manifest 契约或已签字段发生变化时，不得沿用 M3 里「装载 Digest 与 Grant 快照一致」的旧证据。M3 相关证据标为失效，按影响面重跑 M3 链上受影响的正负向用例，通过后才能把 M4 记为通过。

| 门 | 名称 | 前置门仍须有效 | 本门主要关闭的原任务 |
|---|---|---|---|
| M0 | Design Accepted | 无前置门。基线 FROZEN 文本本身保持不被本规划改写 | `GAPA-R0-01` 至 `R0-06`；ADR-C01/C02/C03；`ACX-RUN-TD-01`；`ACX-A-REL-01`；`ACX-A-TYPE-CONNECTOR`；`ACX-B-M0`；`ACX-REQ-MAP-01`；`ACX-XREG-01` |
| M1 | Security Foundation Passed | M0 | `GAPA-R1-01` 至 `R1-05`；`ACX-B-M1` 及其子任务；`GAPC-P0-05.SHAPE`。`GAPC-P0-05.IMPL` 不在本门重复实现 |
| M2 | Trusted Asset Release Passed | M0、M1 | `GAPA-R2-00`、`R2-01` 至 `R2-04`、`R3-01` 至 `R3-04`；六类 `ACX-A-TYPE-*` 的实现与验证子任务；`ACX-A-REL-03`；`GAPC-P0-01`；`ACX-B-M2` |
| M3 | Governed Consumption Passed | M0、M1、M2 | `GAPC-P0-02` 至 `P0-07`（`P0-05` 只关闭 `.IMPL`）；`P2-01`；`ACX-RUN-TD-02`；`ACX-RUN-LEASE-M3`；`ACX-B-M3` |
| M4 | Runtime Execution Passed | M0–M3 | `GAPA-R4-01`、`R4-02`；`ACX-B-M4` |
| M5 | Business & Operational Readiness Passed | M0–M4 | `GAPA-R5-01` 及其子任务、`R5-02`；`GAPC-P1-01` 至 `P1-03`、`P2-02`；`ACX-B-M5`。`ACX-XREG-02` 在此做全链复核，触发本身从 M0 持续到 M5 |

任一前置门的契约版本或 Digest 对不上当前验收记录，本门不得记通过。量化覆盖、NOT RUN 与独立 QA 的规则在验收基线的 Joint Gate 一节，这里不另设数字阈值。

当前门状态：只有 M0 记为 **ACCEPTED / Design Accepted**。M1 仅授权 `GAPA-R1-01` 与 `GAPA-R1-02` 在本规划合入后实施，这两项是 READY，实现尚未开始，M1 门本身未通过。M2–M5 未通过。生产准入保持 **NOT ADMITTED**。

## 2. 每阶段的四列工作包与 Joint Gate

每列是独立交付物。B 与 RUN 不写成「支撑 A/C」一句话。建议实施与 Reviewer 都是职责名，没有具名签署。Reviewer 不得是同一任务的作者。操作 Worker 与独立见证/QA 分离。

### 2.1 M0 Design Accepted

| 列 | 工作包 | 交付物 | 依赖 | 退出时必须为真 |
|---|---|---|---|---|
| A | 权威模型、不可变列、生命周期与依赖语义 | `GAPA-R0-01`、`R0-02`、`R0-05` 的设计包；六类资产矩阵的类型边界（本文件 §3） | 基线 Asset / Release 契约 | 权威写入只指向 `asset_definition` / `asset_version`；内容列与投影列分开；不新增第四套生命周期词 |
| B | Principal、Action、Approval、Policy、Decision 契约，以及 SEC 消费与 PEP 资源清单 | `ACX-B-M0`；`GAPA-R0-03`、`R0-04` | A 的版本与资源清单 | 契约版本写明 `1.0`。审批通过不被写成 Release 或 Grant 已存在 |
| C | 消费链三份决定 | ADR-C01、ADR-C02、ADR-C03 的接受记录 | 这三份不能代替 `GAPA-R0-06` 与 `GAPA-R0-01` | 三份已由 `AC-M0-DECISION-2026-12-10` 接受，并指向 GAP-C 方案 v1 @ `a3296dd` §6。C 的实现任务仍是 BLOCKED |
| RUN | Task Definition 归属决定；Session Lease 与现有 C2 契约的边界说明 | `ACX-RUN-TD-01`；本文件 §5 的已有/缺口清单 | 基线 Runtime 契约；`docs/contracts/lease-generation.md` 与现有代码 | Owner 已接受归属：Task Definition 归 RUN，不是 A 的资产。A 与 RUN 不各写一份权威。A 只提供被引用的 Release 与 Digest |
| Manager | 需求映射 | `ACX-REQ-MAP-01` | `docs/requirements/` 与 `TRACEABILITY.md` 的现有条目。本 PR 不改该目录 | 原任务与新增任务的映射覆盖率 100%：每一项有直接 REQ，或有已接受的例外 |

Joint Gate M0 的 10 项强制决定已有接受记录，写明决策人、日期、关联交付版本和 Task ID。记录 ID 是 `AC-M0-DECISION-2026-12-10`。决策人是 `Owner（Home Chat item 30 event e528）`，日期是 `2026-12-10`。这是 Owner 明确接受，不是 Worker 代签。当前接受版本是 `AC-M0-M5-ROADMAP-1.0`、`AC-M0-M5-TASKMAP-1.0`、`AC-M0-M5-ACCEPTANCE-1.0`。M0 设计门记为 **ACCEPTED / Design Accepted**。这不表示 M1 或之后任何门通过，也不表示测试已运行。

- `GAPA-R0-06`，指向 R0-01 至 R0-05 的当前设计版本。
- ADR-C01、ADR-C02、ADR-C03。
- `ACX-RUN-TD-01`、`ACX-A-REL-01`、`ACX-A-TYPE-CONNECTOR`、`ACX-B-M0`、`ACX-REQ-MAP-01`、`ACX-XREG-01`。
- 决定正文在本文件 §8。HD-1、HD-2、HD-3、HD-4、HD-5、HD-7 与 OI-1 至 OI-6 不在这 10 项里，仍是 PENDING_HUMAN。

本规划 PR 仍不改产品代码。`GAPA-R1-01` 与 `GAPA-R1-02` 在本规划合入后可以开工，状态是 READY，实现尚未开始。其余实现任务保持 BLOCKED。生产准入仍是 **NOT ADMITTED**。

失败回滚：撤回设计版本。没有数据。已合入的实现按各自任务回滚，不靠删除本文件。

### 2.2 M1 Security Foundation Passed

| 列 | 工作包 | 交付物 | 依赖 | 退出时必须为真 |
|---|---|---|---|---|
| A | 封闭子资源读写；ShareGrant 不继承写 | `GAPA-R1-01`、`R1-02`；同租户允许与跨租户拒绝证据的 A 侧 `GAPA-R1-05` | R0-04、R0-06 | 路径 ID、关联对象、批量、分页、底层资源的跨租户访问不产生新的有效草稿、评估或冻结 |
| B | 租户隔离、PEP/PDP、Action 注册、SEC 核销，以及 Decision 记录形状 | `ACX-B-M1.SEQUENCE` 与 `ACX-B-M1.VERIFY`；`GAPA-R1-03`、`R1-04`；`GAPC-P0-05.SHAPE` | B 线门（§7）约束要改重叠文件的实现。`P0-05.SHAPE` 只冻结记录形状，不改 `pdp.ts` | 未注册的受保护 Action 失败关闭。非空 `approvalId` 不能当成批准。有效 Grant 不跳过本次 Decision。形状已接受。`.SEQUENCE`、`.VERIFY`、`R1-03` 或 `R1-04` 未完成时本列不退出 |
| C | 不在 M1 改 Listing 自报标志 | 无 M1 编码。C 等待 M2 的权威读模型 | `GAPA-R0-06`、`GAPA-R0-01` | C 不提前打开一条绕过 A 契约的消费写路径 |
| RUN | 提供身份与租约证据的引用点，不在 M1 改节点装载 | 运行证据字段对照基线 Identity / Audit | M0 的身份契约 | 三种身份可区分。Lease 不被写成授权 Decision |

Joint Gate M1：M0 已接受不使本门通过。本门要通过，强制任务须全部 DONE，包括 `GAPA-R1-01` 至 `R1-05`、`ACX-B-M1.SEQUENCE`、`ACX-B-M1.VERIFY` 和 `GAPC-P0-05.SHAPE`。当前只有 `GAPA-R1-01` 与 `GAPA-R1-02` 是 READY，实现尚未开始；`R1-03`、`R1-04`、`R1-05`、`ACX-B-M1.SEQUENCE` 与 `ACX-B-M1.VERIFY` 仍是 BLOCKED。`GAPC-P0-05.SHAPE` 的形状决定已接受，父任务与 `.IMPL` 未通过。本门不是 Security Foundation Passed。`GAPA-R1-05` 在 `integration` 或 `lab` 同时有同租户成功与跨租户拒绝。只有拒绝用例不算通过。mock 身份不算通过。`R1-03`、`R1-04` 或上述 B 交付仍是 BLOCKED 时，M1 也是 BLOCKED，不得标成 Security Foundation Passed。B 线门未满足时，重叠文件上的实现保持 BLOCKED，门也不通过。本 PR 不缩小这张强制清单。

失败回滚：安全收紧不退回无租户查询，也不退回「非空审批号即可发布」。误拒向前修判定。拒绝审计与消费记录只追加，不删除。不得恢复没有 Decision 的放行。

### 2.3 M2 Trusted Asset Release Passed

| 列 | 工作包 | 交付物 | 依赖 | 退出时必须为真 |
|---|---|---|---|---|
| A | 单源、插入后不可变、停止旧写、生命周期事务、Hard 依赖、六类资产生产能力、Release 四段一致性 | `GAPA-R2-*`、`GAPA-R3-*`；§3 矩阵及各类实现子任务；§4 的 `ACX-A-REL-*` | R0-06；R2-02 不得早于 R2-00 | 可消费 Release 只引用不可变 Version 与 Digest。六类强制能力的实现与验证都已 DONE。失败没有可消费半成品 |
| B | 资产生命周期事件、权限、审批和审计的事实一致性验证 | `ACX-B-M2` | A 的事务边界。B 不接管资产模型开发 | 投影、生命周期事件、业务审计、审批消费引用在同一提交里一致，或全部不存在 |
| C | A Release 的权威读模型 | `GAPC-P0-01` | G1 未批准则不开工；并依赖 `GAPA-R0-06` 与 `GAPA-R0-01` | 消费侧回读 A 铸造的 ID 与 Digest。自报 digest 不是依据 |
| RUN | 确认装载将引用的 Digest 字段 | `GAPA-R4-01` 的字段清单可以在本阶段起草，装载实验留在 M4 | R0-02、R0-05，以及 B 线门。不在 B-1 窗口改 `node-agent.mjs` | Manifest 字段清单固定。本机追加项不写回 Release |

Joint Gate M2：Skill、Tool、Knowledge、Context、Ontology、Schema 六类的强制能力都有通过证据，对应实现子任务和验证子任务都是 DONE。只在矩阵里写下缺口，不使该类通过。未关闭差距的类型不得进入新的可消费 Release，Release 闭包在这里失败关闭。Connector 已批准排除为独立资产，不纳入这六类强制矩阵，保留交付通道。Context 纳入六类。基线名单变化另走 ADR。没有 Connector 实现子任务。已有部分代码不把该类记成生产完成。`ACX-A-REL-02` 的五类失败都有记录。`GAPC-P0-01` 的负向不把未批准版本标成可消费。

失败回滚：不 DROP 新旧表，不恢复双写。`GAPA-R2-02` 一旦收回应用角色的 UPDATE 与 DELETE，默认不放宽。放宽必须另有 Human 决定。Outbox 已提交的行保留到下一次投递，不在回滚时丢弃。

### 2.4 M3 Governed Consumption Passed

| 列 | 工作包 | 交付物 | 依赖 | 退出时必须为真 |
|---|---|---|---|---|
| A | 保持 Release 不被消费侧重编号 | 无新的 A 写所有权。A 复核 `GAPC-P0-02` 钉住的 ID | M2 的可消费 Release | RolePackage 保存 A 的 Release ID 与 Digest |
| B | Grant、Assignment、撤权与 Decision 联动 | `ACX-B-M3`；`GAPC-P0-05.IMPL` | M1 已接受的 `P0-05.SHAPE`；§7 的串行顺序 | 每次受保护 Tool 调用有新的 Decision。撤权后的下一次调用是 DENY，并留下 Policy ID。本列不重做 M1 的记录形状 |
| C | RolePackage、Listing、Application、Grant、撤权状态发布、真实控制台 | `GAPC-P0-02`、`P0-03`、`P0-04`、`P0-07` 的 C 侧、`P2-01` | `P0-02` 起不得绕过 `P0-01` | Grant 与 Assignment 不互相替代。未对账的 Listing 不能成为新 Grant 的来源 |
| RUN | Assignment 快照、Task Definition 装配、Session Lease 同链验收 | `GAPC-P0-06`、`P0-07` 的 RUN 侧；`ACX-RUN-TD-02`；`ACX-RUN-LEASE-M3` | 原依赖图已有 `P0-04` 与 `P0-05` 指向 `P0-06`，卡片未列。本规划把这两条边写入卡片。`LEASE-M3` 还依赖 `TD-02` | 链完整：Release → RolePackage → Listing → Application → Grant → Assignment → Lease → Manifest → TaskRun → Decision。Task Definition 未装配则不调度 |

Joint Gate M3：上列链的对象 ID 能串起来，并且本门强制任务全部 DONE。`ACX-RUN-TD-01` 已接受，归属 RUN，不是 A 的资产。`ACX-RUN-TD-02` 与本门仍保持 BLOCKED，不得把本门记为通过。调度前必须完成 Task Definition 装配。撤权证明五件事：新任务不能启动；在途任务的下一次受保护 Tool 调用 DENY；Lease 失效后不再启动新的 TaskRun；其他 Grant 不受影响；历史 TaskRun 与 Release 不被改写。`GAPC-P2-01` 提供真实控制台会话，夹具页不算验收入口。BusinessOutcome 的 CONFIRMED 留在 M5，不作为本门的通过条件。

失败回滚：若 C 侧旧的会话和租约级联已经移除，关闭 `GAPC-P0-05` 必须与 `GAPC-P0-07` 整段一起退回。全程失败关闭。在途 TaskRun 在下一次受保护调用处停下。审计保留。PDP 不可达不得执行。不能留下「既不停会话也没有 Decision」的窗口。

### 2.5 M4 Runtime Execution Passed

| 列 | 工作包 | 交付物 | 依赖 | 退出时必须为真 |
|---|---|---|---|---|
| A | 提供被装载的 Release 与 Digest，不写入 Grant 或 Assignment | M2 的 Release 仍可重算 Digest | M2 | 装载引用的版本集合与 Release 一致 |
| B | Runtime/Node 身份与 Tool 调用授权 | `ACX-B-M4` | M1、M3 的 Decision 链；§7 中节点文件排在 PDP 任务之后 | 节点身份与 Human Actor、委托可同时读出。每次受保护 Tool 调用仍有新 Decision |
| C | 核对消费结果出现在该 Grant 与该 Digest 上 | 使用层事实的引用，不在本门确认业务价值 | M3 | C 不把装载成功写成 BusinessOutcome |
| RUN | 签名边界、DSH 装载、真实执行 | `GAPA-R4-01`、`GAPA-R4-02` | R2-02、R3-01、R1-04、B 线门 | 三层证据同时成立，见验收基线 M4。`cordis.patch.yml` 生成不等于本门通过 |

Joint Gate M4：同一 Release / Digest 上同时有 Manifest 验签、DSH 装载对账、以及 TaskRun 与 Tool Decision 的回溯。M3 证据若因 Manifest 契约变化失效，先重跑受影响的 M3 用例。环境标签是 `lab` 或 `integration`，不是生产。

失败回滚：停止使用有问题的 LAB 工件，保留上一份 Digest 仍可验证的工件。不改写已发生的运行记录。本阶段不在生产执行，因此没有生产装载可回滚。

### 2.6 M5 Business & Operational Readiness Passed

| 列 | 工作包 | 交付物 | 依赖 | 退出时必须为真 |
|---|---|---|---|---|
| A | 反馈进入新 Asset Version；资产库与 Artifact 的一致恢复；Studio 单入口 | `GAPC-P1-03` 的 A 侧；`GAPA-R5-01`、`R5-02` | 新版本重新走验证与受控审批。旧 Digest 不改 | 恢复后的 Digest 与备份时一致。未挂载的第二套 Studio 不再是入口 |
| B | 审计完整性、运营监控、安全复核 | `ACX-B-M5` | M1–M4 的审计仍可读取 | 回滚和撤权追加审计，不改旧审计 |
| C | Human BusinessOutcome；三层价值；场景 C-E2E-01 | `GAPC-P1-01`、`P1-02`、`P2-02` | P0 与 P1 全部；`P2-02` 另须 `GAPA-R2-02` 与 `GAPA-R3-01` | Human 可以确认、拒绝、修订。Agent 不能写入 CONFIRMED。三层不合成一个分数 |
| RUN | 运行事实与恢复时的 Assignment、Manifest 关联 | 恢复演练中的运行侧核对；`GAPC-P2-02` 的执行段 | M4 的运行证据 | 历史 TaskRun 仍指向当时的 Release。恢复不改写它 |

Joint Gate M5：E1–E9 在同一 LAB、同一套真实身份和策略下有记录。价值分开报告效率（使用）、岗位效果（岗位）和业务改善（业务）。业务验收开始前必须留下一份二选一记录：批准 OI-3 的口径、阈值、时间窗和样本量；或由基线架构决策负责人 Human 签署「本次纯定性业务验收」。没有这份记录时 M5 不通过。本规划不代填数字，也不把未签署的定性口径当成已经通过。本门通过仍然 **NOT ADMITTED**。

失败回滚：场景 Grant 撤权，Assignment 退役，实验 Release 停止被新任务引用。不删除 TaskRun，不改旧 Digest。备份演练在隔离副本上做。Studio 可以回到上一版前端，但不得重新开放无租户草稿入口。

## 3. M2 六类资产生产能力矩阵

冻结基线的六类 Studio 资产是 Ontology、Skill、Tool、Knowledge、Schema、Connector。Owner 已接受的生产六类是 Skill、Tool、Knowledge、Context、Ontology、Schema。Context 纳入六类。Connector 已批准排除为独立资产，保留交付通道，没有独立实现子任务。本规划不改基线正文。基线名单变化另走 ADR。

统一治理契约不等于六类资产使用同一物理存储。REFERENCE 类型不把外部原文复制进 BuildArtifact。它必须有 Provider、精确版本、身份、内容完整性与验证结果。Release 引用这些字段，不引用外部表结构。`docs/adr/0019` 仍是 proposed。本规划不把它改成 accepted。

下列「已有」只说明当前主线源码或迁移里能看到的位置。本规划没有重跑测试，没有重放迁移。任何「已有」都不等于生产完成。证据列一律 NOT RUN。

| 能力 | Skill | Tool | Knowledge | Context | Ontology | Schema | Connector（已排除为独立资产，保留交付通道） |
|---|---|---|---|---|---|---|---|
| 创建 | `governance/src/skills.ts` 写入旧表 `skill`。v53 另有 `asset_type.code=skill` | v53 `asset_type.code=tool`；v58 追加 `eaagp.tool/v2` | v53 `asset_type.code=knowledge` | v58 追加 `asset_type.code=context` | v53 `asset_type.code=ontology` | `schema-service.ts` 插入 `asset_definition.kind=Schema`。v53/v58 种子中没有 `asset_type.code=schema` | 已读种子里没有 `asset_type.code=connector`。CONNECTOR 是 Tool/Knowledge 的交付通道和适配器 |
| 类型化配置 | v53 `eaagp.skill/v1` 骨架 schema | v58 `eaagp.tool/v2`，含 provider、protocol、security | v58 `eaagp.knowledge/v2`；manifest_type 由 KB 改为 KNOWLEDGE | v58 `eaagp.context/v1`，交付通道只有 REFERENCE | v53 `eaagp.ontology/v1` 骨架，hybrid / ARTIFACT | dialect `json-schema`，dialectVersion `2020-12`；`schema_details` | 未作为独立类型配置。已批准排除为独立资产，不发明一套配置 |
| 版本冻结 | 旧 `skill` 行在内容变化时更新 `content_digest`（`skills.ts`）。与 AssetVersion「INSERT 后不可 UPDATE」尚未证明为同一路径 | `tool-lifecycle.ts` 的 `stampToolAssetMetadata` 由 `onSend` 更新 `compiled_digest` 与类型列（GAP-A R0-02 所记位置） | `knowledge-version.ts` 在冻结事务内 UPDATE 摘要和类型列（GAP-A R0-02） | `context-provider-version.ts` 在冻结事务内 UPDATE（GAP-A R0-02） | 编译产物走 Ontology 装载校验。冻结列是否 INSERT 后不可 UPDATE，本规划未重跑 | `freezeAssetVersion` 被 Schema 创建调用。是否仍在 INSERT 后 UPDATE 内容列，未在本规划重跑 | 无独立冻结对象 |
| Digest | 旧表有 `content_digest`，并且会随内容变化更新 | `content_digest` / `compiled_digest` / `source_digest` 在 R0-02 的内容列清单内 | 同上，且 REFERENCE 的完整性是版本 Digest，不是把外部正文拷进产物 | Provider 声明的 Digest。实时解析结果不是新的 AssetVersion | 装载时 `sha256` 必须等于 Entry.digest | `schema_imports.imported_digest` 必须等于被导入版本的 `content_digest` | 无 |
| 依赖 | 种子评估器 `skill.dependency-closure`。是否在写入时拒绝 Hard 环，未验证 | Tool 依赖与 MCP Server（v58 `mcp-server`，`manifest_type` 为空，不是可交付 Entry） | 索引与来源 Digest 评估器已种子化。外部引擎不是依赖权威 | Provider 依赖。外部 ACL 不是 EAAGP 授权权威 | 编译结果含 `toolRefs`。`toolRefs` 不产生权限 | `schema_imports` 固定精确版本。自导入被拒绝 | 不是独立资产类型，没有独立依赖规则。基线名单变化另走 ADR |
| 验证 | 种子评估器含内容 Digest、秘密扫描、依赖闭包、回归。本规划 NOT RUN | 种子评估器含输入输出 schema、秘密扫描、风险参数 | 种子评估器含解析分块、ACL、检索冒烟、来源 Digest | 种子评估器 `context.provider-contract` | 种子评估器含 schema、语义、依赖。装载另有 canonical JSON 校验 | `SCHEMA_IMPORT_DIGEST_MISMATCH` 等写路径上的拒绝。测试 NOT RUN | 无 |
| BuildArtifact 或等价产物 | 交付通道 ARTIFACT。`session-loader.mjs` 可落盘。`bundles/artifact-skill-provider` 读取已落盘文件。没有证明每个 Skill Release 都有 BuildArtifact 行 | `tool-delivery.ts` 声明 `eaagp.tool-build-artifact/v1`。GATEWAY 条目可以没有字节产物 | REFERENCE：不复制外部正文。等价产物是 Provider、精确版本、身份、完整性与验证结果 | 同 Knowledge，REFERENCE，`materialized=false` | ARTIFACT：compiled JSON 内容寻址落盘 | 冻结版本本身是产物。未看到单独的 Schema BuildArtifact 类型行 | 无。通道不是产物 |
| Release | 未证明 Skill 只经受控审批后的 Asset Release 被引用 | 未证明 | 未证明。统一 Manifest 只记录版本、Digest、闭包 | 未证明 | 未证明。GAP-C 要求新 RolePackage 的 Manifest 含 Ontology 闭包，旧包 digest 不因补行改变 | 未证明 Schema 进入 Release 闭包 | 未证明 |
| 现有代码 / 迁移 | `skills.ts`；v53 skill 行；`bundles/skill-registry`（远程 `/skills`，artifact provider 声明不回退该路径）；`bundles/artifact-skill-provider` | `governance/src/tools/`；v53；v58 | `governance/src/knowledge/`；v53；v58 | `governance/src/context/`；v58；ADR-0019 proposed | `governance/src/ontology-*`；`node-agent/ontology-provider.mjs`；v53 | `governance/src/schemas/` | `delivery_channels` 与 adapter id `tool-connector`、`knowledge-connector` |
| 已有证据 | 仓内有装载测试文件。本规划 NOT RUN，不记 PASS | GAP-A 只读到 UPDATE 位置。NOT RUN | 同左 | 同左 | `ontology-consume` 测试文件存在。NOT RUN | 写路径上有 Digest 比对。NOT RUN | 无生产证据 |
| 差距 | 旧 `skill` 表仍可更新 Digest；与 AssetVersion 单源未闭合；SkillProvider 注册没有写回 `loadReport` | 冻结后 `onSend` 补写内容列；mcp-server 不是交付 Entry，不能冒充 Tool Release | 外部引擎表结构和 ACL 不能成为 Asset Model 或授权权威；REFERENCE 完整性未做同链验收 | Context 已纳入六类。冻结基线正文仍写 Connector，名单变化另走 ADR。类型本身已在 v58，生产闭环未验收 | 装载 LOADED 与 `ontologies.registerProvider` 是两段。宿主没有 registry 时 provider 是 no-op，不伪造已注册 | 有冻结写路径，缺 `asset_type` 种子行。不能因此当成未实现，也不能当成已完成 | 已批准排除为独立资产。基线名单仍写 Connector，名单变化另走 ADR。种子无此类型。保留交付通道 |
| Owner | A | A | A | A | A | A | A 持有交付通道。没有独立实现子任务 |
| 补齐 Task ID | `ACX-A-TYPE-SKILL.SINGLE-SOURCE`，然后 `.VERIFY` | `ACX-A-TYPE-TOOL.RELEASE-CLOSURE`，然后 `.VERIFY`。内容列 UPDATE 由既有 `GAPA-R2-00.APP-WRITE` 关闭 | `ACX-A-TYPE-KNOWLEDGE.REFERENCE-CLOSURE`，然后 `.VERIFY` | `ACX-A-TYPE-CONTEXT.REFERENCE-CLOSURE`，然后 `.VERIFY` | `ACX-A-TYPE-ONTOLOGY.RELEASE-CLOSURE`，然后 `.VERIFY` | `ACX-A-TYPE-SCHEMA.SEED`、`.RELEASE-CLOSURE`，然后 `.VERIFY` | 无。`ACX-A-TYPE-CONNECTOR` 已接受排除，不派实现子任务 |

父 ID `ACX-A-TYPE-SKILL` 至 `ACX-A-TYPE-SCHEMA` 保留，类别是 INTEGRATION 包。有实现缺口的类型先做 IMPLEMENTATION 子任务，VERIFICATION 子任务排在其后。父任务在全部子任务 DONE 之前不是 DONE，也不能只靠 VERIFICATION 声称实现缺口已关。缺格是 BLOCKED，并指向上表子任务。Connector 列只保留交付通道对照，不是第七类强制资产，没有实现子任务。`mcp-server` 是相邻类型，不是上表六类资产之一。它给 Tool 提供 MCP 声明，`manifest_type` 为空。补齐 Tool 时不得把它登记成可消费 Release 条目。

## 4. M2 Release 原子发布与失败恢复

`GAPA-R3-01` 的原意是生命周期投影、事件、业务审计和 Outbox 行在同一数据库事务中提交，并让 `onSend` 退出稳态。那个任务不自动包含外部 Artifact 存储的一致性。本规划用新编号把四件事分开。四段划分与 `release.*` 五态已由 Owner 接受。暂存、校验、发布指针的具体实现仍未选定，也不是本 PR 中的迁移。`ACX-A-REL-03` 仍是 BLOCKED。

| 一致性域 | 它保证什么 | 它不保证什么 |
|---|---|---|
| 数据库事务原子性 | AssetVersion 引用、Release 行、审计行、Outbox 行要么一起提交，要么一起不在 | 不保证对象存储里的字节已经可读 |
| Artifact 存储一致性 | 外部对象先写到暂存位置，校验 Digest 与大小，再移动发布指针 | 不能假装与 Postgres 同一事务。存储失败时发布指针不得指向缺字节或错 Digest |
| Release 状态机 | `release.CREATED`、`release.FROZEN`、`release.APPROVED`、`release.SIGNED`、`release.CONSUMABLE` 是不同状态。旧 Release 不原地改。新内容是新 Release。这些名字限定在 release 上，不拿来改写 `asset_version` 的生命周期词 | 操作员可见不等于下游可消费 |
| Outbox 可靠投递 | 业务提交时写入 Outbox，使投递意图可恢复、可重试、消费幂等 | Outbox 行与业务行一起提交，不等于事件已经投递给外部系统 |

提议的发布顺序：

1. AssetVersion 已经存在，且内容列不可变。
2. Hard 依赖与版本约束闭合。未映射端点失败关闭。
3. BuildArtifact 或该类型的等价产物、Digest、评估闭包已经完成。REFERENCE 类型在这里记录 Provider、精确版本、身份、完整性与验证结果，不复制外部正文。
4. ReleaseManifest 只绑定这些精确版本。
5. Release 行、审计行、Outbox 行写入。此时状态还不是 `release.CONSUMABLE`，直到本事务提交并且发布指针指向已校验的 Artifact。
6. 提交成功之后，外部消费（C 的 Listing、RUN 的装载）才允许读到 `release.CONSUMABLE`。

状态差别写在证据和审计里时使用带前缀的名字，以免和 `asset_version` 的生命周期词混用。`release.CREATED` 只表示发布对象已建。`release.FROZEN` 表示版本集合与 Digest 已固定。`release.APPROVED` 表示 B 的四眼消费已核销，仍不是 Release 已存在的同义词，审批通过后才允许进入签名。`release.SIGNED` 表示 Manifest 签名覆盖的字段已固定。`release.CONSUMABLE` 表示提交已完成、发布指针与 Digest 一致，下游可以引用。操作员可以看见前四个状态。只有 `release.CONSUMABLE` 可以被 C 或 RUN 当成权威输入。这五个名字已由 Owner 接受为 Release 状态名。它们仍不替换需求目录里 PackageRelease 已有的审批、灰度和激活用词。本 PR 不改需求目录。

失败与恢复（验收任务 `ACX-A-REL-02`，本规划 NOT RUN）：

| 失败 | Release 对操作员可见吗 | 可消费吗 | 恢复 |
|---|---|---|---|
| 进程在提交前中断 | 否，没有提交的 Release 行 | 否 | 同一幂等键重试。不产生第二份 Release |
| 数据库提交失败 | 否 | 否 | 暂存 Artifact 视为孤儿。放弃或删除暂存。不把指针指向它 |
| Artifact 写入或校验失败 | 可以停留在不可消费状态，或没有 Release 行 | 否 | 不提交可消费指针。同一幂等键重试同一版本集合 |
| Outbox 投递失败 | 若业务事务已提交且状态已是 `release.CONSUMABLE`，则可见 | 是，若状态机已进入 `release.CONSUMABLE` | 重试 Outbox。不新建 Release，不改旧 Digest。下游消费幂等 |
| 重试 | 返回第一次的有效结果 | 不产生矛盾的第二份可消费事实 | 同键不同载荷冲突拒绝，不覆盖第一次 |

可恢复状态机使用暂存、校验、发布指针。四段与五态已接受，这一实现机制仍未开工。`GAPA-R0-06` 与 `ACX-A-REL-01` 已接受。`ACX-A-REL-03` 仍是 BLOCKED：它还依赖 `GAPA-R2-02`，并且 M2 未授权开工。不得把外部存储写进 `GAPA-R3-01` 的数据库事务里假装原子。

## 5. M3 RUN 专项：Task Definition 与 Session Lease

本专项是独立工作包，不是字段注释。

### 5.1 已有、未验证、缺口

当前主线 `governance/src/fleet-v1.ts` 已有这些行为。本规划读了源码，没有重跑测试。

| 约束 | 当前代码 | 证据 | 本专项怎么处理 |
|---|---|---|---|
| TaskRun 必须绑定有效 Session Lease 才能创建（enforce） | `POST /api/v1/task-runs` 在 `LEASE_ENFORCEMENT` 不是 `shadow` 时要求 `leaseId` 与 `marketSessionId`，并在同一事务写入 `task_run_lease_binding`。默认不是 shadow | 代码在。创建测试本规划 NOT RUN | 不重做创建绑定。M3 同链验收必须覆盖它 |
| 创建不等于 RUNNING | INSERT 的 status 是 `PENDING` | 代码在。NOT RUN | 验收要证明新建行不是 RUNNING |
| RUNNING 前验证有效 Lease | `assertRunningLeaseGate`：无 `session_id` 或无 ACTIVE binding 则 `TASK_LEASE_BINDING_REQUIRED`；过期、非 ACTIVE、generation 陈旧分别拒绝。失败不进入 RUNNING | 代码注释指向 `docs/contracts/lease-generation.md`。本规划 NOT RUN | 同链验收，不新写第二套门禁 |
| 执行期间续租，且续租幂等原子 | `governance/src/delivery/lease-renewal.ts` 在事务内 `pg_advisory_xact_lock`。文件 blob `d5875c344e1853d98363d46348f0158a225c3b4e` 与 `a78f77aac0e8becba36c7257814f9fe92d8c5aa2` 相同。该提交是主线第一父 `0b62172` 的祖先 | 对 `cb4c7d0` 做祖先检查时退出码为 1，对第一父 `0b62172` 为 0。独立 QA 将这个差异记为浅克隆边界：从合并提交起的祖先检查不可靠，经第一父的传递关系成立。blob 相同只说明文件字节相同，不等于本次 M3 验收 PASS。实施引用引入提交时在完整历史上重新做祖先检查。既有文档把 task-33 / C2-13 记为 ACCEPTED，lease-renew 记为 15/15。本规划未重跑 | 不把 C2-13 重开为新实现。生产并发按既有记录仍是 NOT RUN |
| 续租失败进入宽限期，之后暂停或失败 | 默认可重试失败写 `renewal_grace_until`，`LEASE_RENEW_GRACE_SECONDS` 默认 300。`lease-sweep.ts` 在宽限到期后把 Lease 收到 EXPIRED、generation+1，并走终止链，原因 `LEASE_RENEW_FAILED`。它不伪造 `DISPATCHING → FAILED` | 代码在。2026-11-24 维护窗口的 AC-7 生产宽限触发按既有队列复核仍是 NOT RUN。本规划不把它改成已验证 | M3 验收使用 LAB 证明宽限与随后的停止。不把生产 AC-7 写成通过 |
| Lease 失效禁止新 TaskRun 启动 | 创建与派发都要求有效绑定 | 代码在。与 Grant 撤权的同链证明 NOT RUN | `ACX-RUN-LEASE-M3` |
| Lease 不代替 PDP Decision | 基线要求每次受保护 Tool 调用有新 Decision。GAP-C 盘点写明撤权仍可能在 C 的事务里停会话，而不产生新的 Tool Decision | 差距仍在 | 专项验收包含「有 Lease、无新 Decision 则不执行」 |

节点侧自动续租有 2026-11-24 Phase C 记录（`docs/节点维护窗口-记录-2026-11-24.md`）。那是维护窗口记录，不是 M3 同链验收，也不是生产准入。

### 5.2 Task Definition

当前树没有独立的 `task_definition` 聚合。`docs/planning/EAAGP-PHASE2-架构草案-v0.1.md` 写明 TaskDefinition 当时是计划，M1 用 RolePackage 加 `task_run` 承载。`docs/adr/` 下没有名为 Task Definition 的决定。冻结基线的 RUN 事实是 Assignment、Manifest/Load、TaskRun，没有把 Task Definition 列成 A 的资产类型。

Owner 修订方向要求把它作为 RUN 的独立治理对象：固定 Task Definition Version、RolePackage Release 与 Digest、资源绑定、授权与策略快照；装配完成后才允许调度。

`ACX-RUN-TD-01` 已由 Owner 接受：Task Definition 归 RUN，不是 A 的资产。禁止把它做成 A 的资产类型，也禁止 A 与 RUN 各写一份权威。A 只提供被引用的 Release 与 Digest。`ACX-RUN-TD-02` 仍是 BLOCKED。归属已接受不使 M3 Governed Consumption Gate 通过，该门保持 BLOCKED。M3 调度前必须完成 Task Definition 装配。`ACX-RUN-LEASE-M3` 依赖 `ACX-RUN-TD-02`，二者不是互相可跳过的条件。不得用「Lease 先验收、Task Definition 以后再补」绕过这道前置。

### 5.3 M3 链与撤权

必须一次可追溯地出现：A Release → C RolePackage Release → Listing → Application → Grant → RUN Assignment → Session Lease → Manifest → TaskRun → B Decision。

Grant 回答「这个主体在这个范围内被授予过什么」。Assignment 回答「这一次执行绑定哪一个 Grant 快照」。二者不能互相替代。Decision 回答「这一次调用现在是否允许」。Lease 回答「这个会话现在能否占用运行」。四者同时存在才算链完整。

撤权验收同时证明：依赖该 Grant 的新 TaskRun 不能启动；在途 TaskRun 的下一次受保护 Tool 调用得到 DENY；Lease 失效后不能再启动；其他 Grant 的 Assignment 仍可接新任务；历史 TaskRun 与已发布 Release 的 ID 和 Digest 不被改写。

## 6. B 线 M0–M5 独立交付

B 线任务不接当前正在跑的 B 线实现。下表是交付矩阵，编号是 `ACX-B-M0` 至 `ACX-B-M5`。它们协调已有 `GAPA`/`GAPC` 中 Owner 为 B 的任务，不把那些原 ID 再实现一遍。Owner 已接受 `ACX-B-M0`：B 持有 Principal、Action、Approval、Policy、Decision 与审计契约，不拥有业务数据，不接管 A、C、RUN 的业务行。`ACX-B-M1` 至 `ACX-B-M5` 仍是 BLOCKED，M1 及以后的门未通过。

| 阶段 | Task ID | 交付物 | 依赖 | 验收 |
|---|---|---|---|---|
| M0 | `ACX-B-M0` | Principal、Action、Approval、Policy、Decision 五份契约与基线 `identity/1.0`、`authorization/1.0`、`approval/1.0`、`audit/1.0` 的对照 | 无编码。与 `GAPA-R0-03`、`R0-04` 一起进入 R0-06 | 字段对照表。未登记 Action 失败关闭写在契约里 |
| M1 | `ACX-B-M1` | 排序与验收包装：`.SEQUENCE` 是 INTEGRATION，`.VERIFY` 是 VERIFICATION。不复制 `GAPA`/`GAPC` 的实现 PR | `ACX-B-M0`；`GAPA-R1-03`、`R1-04`；`GAPC-P0-05.SHAPE`；§7 | 两个子任务都 DONE。允许与拒绝都有 Decision。PDP 不可达没有执行。父任务不是 IMPLEMENTATION |
| M2 | `ACX-B-M2` | 生命周期事件、权限、审批、审计在同一次发布提交中的一致性验证 | A 的 `GAPA-R3-01` 与 `R1-04`。B 不改资产表模型 | 提交成功则四类事实都在；回滚则都没有。审计不被改写 |
| M3 | `ACX-B-M3` | Grant 状态、Assignment 投影、撤权与 Decision 的联动验证 | `GAPC-P0-05`、`P0-07` | 撤权后的新 Decision 引用新 epoch。旧 ALLOW 不重放 |
| M4 | `ACX-B-M4` | Runtime/Node 身份和 Tool 调用授权 | M3；节点文件排在 §7 的后段 | 三种身份与委托出现在同一次 Tool Decision 的审计里 |
| M5 | `ACX-B-M5` | 审计完整性、运营监控、安全复核，并汇入 S5 就绪证据包 | M1–M4 的审计样本；`GAPA-R5-01` 的子任务 | 恢复和撤权后旧审计仍在。复核结论由独立 Reviewer 签署，不由实现作者签署。本行不是生产准入 |

## 7. B-1、integration 与重叠文件

B-1 的执行结果保持 **未知**。GAP-A 与 GAP-C 记录的只读快照是：复核当时 `integration/eaagp-20261207` 在 `e8d5e80`，主线在 `cb4c7d0`，merge-base `8bc095af`，当时 diverged，未合入主线。那两份文档写明没有重跑 compare。本规划也没有重新比较这两条分支，不把 B-1 写成已经执行或已经成功。实施时重新核实当时的主线、integration 与 B-1 窗口。

重叠文件按这个顺序，一次只由一个 Worker 修改：

1. integration 合入当时的当前主线，并完成差异复核；或者 Human 写出等价的串行顺序（GAP-A HD-7）。
2. `GAPC-P0-05.IMPL` 与 `ACX-B-M1.SEQUENCE` 中触及 `governance/src/pdp.ts`、`governance/src/route-security.ts` 的部分。`GAPC-P0-05.SHAPE` 只记录形状，不改这些文件。
3. `GAPA-R1-03`。它也触及 PEP、PDP 和路由安全登记，因此排在上一步之后，不并行。
4. `GAPA-R1-04`。即使只改审批表，开工时也要重新核实并写明未重叠。
5. `GAPC-P0-07` 若把会话终止挪到 `governance/src/delivery/session-api.ts` 或运行路径，排在 Decision 任务之后。
6. `GAPA-R4-01`、`GAPA-R4-02` 若改 `node-agent/node-agent.mjs` 或 `node-agent/session-client.mjs`，排在最后，不在 B-1 窗口内抢这些文件。`GAPA-R4-01` 的契约决定由 Human 接受。需要 Human 接受时，Worker 不得代签。写入 Owner 仍是 RUN。

RS-4、RS-5、RS-6 不得早于 B-1 窗口收口并且 integration 已合入当时的主线。本路线图不启动这三项，也不把它们派给并行 Worker。

A 或 C 的实施不得顺便改变 Runtime Identity 模式、生产策略、Secret、`AUTHZ_PEP_MODE` 或现网 Gate。

## 8. 决策台账

原 GAP-A 的 HD-1、HD-2、HD-3、HD-4、HD-5、HD-7，以及基线 OI-1 至 OI-6，仍然没有签署。这些行的决策人和日期继续留空，状态保持 PENDING_HUMAN。空着表示尚未决定，不是遗漏。Worker 不代签，也不把这些非 M0 项写成已关闭。

列入 M0 的 10 项已由 Owner 接受。记录 ID `AC-M0-DECISION-2026-12-10`。决策人 `Owner（Home Chat item 30 event e528）`。日期 `2026-12-10`。这是 Owner 明确接受，不是 Worker 代签。当前接受版本是 `AC-M0-M5-ROADMAP-1.0`、`AC-M0-M5-TASKMAP-1.0`、`AC-M0-M5-ACCEPTANCE-1.0`。这 10 项不再是 PROPOSED 或 PENDING_HUMAN。OI-3 归 M5，不提前当成已关闭。生产准入不归任何阶段门，仍是 **NOT ADMITTED**。

| 编号 | 列入 M0 | 决策人 | 决策日期 | 接受状态 | 关联交付版本 | Task ID |
|---|---|---|---|---|---|---|
| HD-1 | 否。R0 设计引用它，但不单列为本门关闭项 |  |  | PENDING_HUMAN | GAP-A 整改规划 §7 | 无单独 Task ID |
| HD-2 | 否 |  |  | PENDING_HUMAN | 同上 | 无单独 Task ID |
| HD-3 | 否。若改变不可变机制，R2-02 等待，不提前 REVOKE |  |  | PENDING_HUMAN | 同上 | `GAPA-R2-02` |
| HD-4 | 否 |  |  | PENDING_HUMAN | 同上 | 无单独 Task ID |
| HD-5 | 否。生产准入，不属于阶段门 |  |  | PENDING_HUMAN | 同上 | 无。G13 不设实现任务 |
| HD-6 | 是 | Owner（Home Chat item 30 event e528） | 2026-12-10 | ACCEPTED | `AC-M0-M5-ROADMAP-1.0` §2.1、§8；`AC-M0-M5-TASKMAP-1.0`；GAP-A remediation-plan-v1 @ `b947aa5` | `GAPA-R0-06` |
| HD-7 | 否。它约束 M1 重叠文件的开工顺序，不是 M0 的接受记录 |  |  | PENDING_HUMAN | 路线图 §7 | 无单独 Task ID |
| ADR-C01 | 是 | Owner（Home Chat item 30 event e528） | 2026-12-10 | ACCEPTED | GAP-C 方案 v1 @ `a3296dd` §6.1 方案 1。记录 `AC-M0-DECISION-2026-12-10` | 决定本身，不是实现任务 |
| ADR-C02 | 是 | Owner（Home Chat item 30 event e528） | 2026-12-10 | ACCEPTED | GAP-C 方案 v1 @ `a3296dd` §6.2。传播数值 M3 后另决 | 同上 |
| ADR-C03 | 是 | Owner（Home Chat item 30 event e528） | 2026-12-10 | ACCEPTED | GAP-C 方案 v1 @ `a3296dd` §6.3。默认职责分离 | 同上 |
| OI-1 | 否。基线已写明它不阻断已冻结的四眼 |  |  | PENDING_HUMAN | 基线 01 | 无 |
| OI-2 | 否 |  |  | PENDING_HUMAN | 基线 01 | 无 |
| OI-3 | 否。M5 业务验收前二选一 |  |  | PENDING_HUMAN | 基线 01 | `GAPC-P1-02` 的口径，不由该任务代签 |
| OI-4 | 否 |  |  | PENDING_HUMAN | 基线 01 | 无 |
| OI-5 | 否 |  |  | PENDING_HUMAN | 基线 01 | 无 |
| OI-6 | 否 |  |  | PENDING_HUMAN | 基线 01 | 无 |
| `ACX-A-TYPE-CONNECTOR` | 是 | Owner（Home Chat item 30 event e528） | 2026-12-10 | ACCEPTED | `AC-M0-M5-ROADMAP-1.0` §3 | `ACX-A-TYPE-CONNECTOR` |
| `ACX-A-REL-01` | 是 | Owner（Home Chat item 30 event e528） | 2026-12-10 | ACCEPTED | `AC-M0-M5-ROADMAP-1.0` §4 | `ACX-A-REL-01` |
| `ACX-RUN-TD-01` | 是 | Owner（Home Chat item 30 event e528） | 2026-12-10 | ACCEPTED | `AC-M0-M5-ROADMAP-1.0` §5.2 | `ACX-RUN-TD-01` |
| `ACX-B-M0` | 是 | Owner（Home Chat item 30 event e528） | 2026-12-10 | ACCEPTED | `AC-M0-M5-ROADMAP-1.0` §6 | `ACX-B-M0` |
| `ACX-REQ-MAP-01` | 是 | Owner（Home Chat item 30 event e528） | 2026-12-10 | ACCEPTED | `AC-M0-M5-TASKMAP-1.0` §1.1 | `ACX-REQ-MAP-01` |
| `ACX-XREG-01` | 是 | Owner（Home Chat item 30 event e528） | 2026-12-10 | ACCEPTED | `AC-M0-M5-TASKMAP-1.0` §4；本路线图 §1 | `ACX-XREG-01` |
| 生产准入 | 否 |  |  | NOT ADMITTED | 无 | 无 |

### 8.1 已接受的决定内容

下列文字与 Owner 批准的推荐决定一致。决策人、日期和记录 ID 见上表。文档 ID 不递增。

- `GAPA-R0-06`：接受当前设计包，指向 `GAPA-R0-01` 至 `R0-05` 的现有设计。关联版本是任务映射 `AC-M0-M5-TASKMAP-1.0`，以及 GAP-A `remediation-plan-v1` @ PR #39 `b947aa549920df1376903a4cab6b6d3c5e339257`。这是设计接受，不是实现完成。
- ADR-C01：接受 GAP-C 方案 §6.1 的方案 1。唯一键是 `(runtime_instance_id, grant_id, subject_id)`，替换旧的 `(runtime_instance_id, role_id)`，不假装旧约束继续成立。多岗位时每个岗位一行，各自保存该岗位 ID。不采用 `subject_digest` 单行，也不采用方案 2。版本是 GAP-C `cross-domain-architecture-remediation-v1` @ PR #40 `a3296dd49ad164ec1194ca75f09e251e552400af`。`GAPC-P0-06` 仍是 BLOCKED，本接受不授权写迁移。
- ADR-C02：接受 §6.2 与 §2.4。C 发布撤权状态，B 做 Decision，RUN 执行。传播时限的数值不在本次冻结，M3 之后另决。不把任何毫秒数写成已验收。
- ADR-C03：接受 Human 业务负责人确认，并接受默认职责分离。确认人与申请人、批准 Grant 的人、执行该 TaskRun 的 Runtime 分开。没有另行批准可以兼任的例外。OI-3 的数字仍未冻结。
- `ACX-RUN-TD-01`：Task Definition 归 RUN，不是 A 的资产。A 与 RUN 不各写一份权威。A 只提供被引用的 Release 与 Digest。版本是本路线图 §5.2。
- `ACX-A-REL-01`：接受 Release 四段，即数据库事务原子性、Artifact 存储一致性、Release 状态机、Outbox 可靠投递，以及 `release.CREATED`、`release.FROZEN`、`release.APPROVED`、`release.SIGNED`、`release.CONSUMABLE`。这五个名字不替换需求目录里 PackageRelease 已有的状态名。具体暂存实现仍由 `ACX-A-REL-03` 承担，该任务仍是 BLOCKED。版本是本路线图 §4。
- `ACX-A-TYPE-CONNECTOR`：已批准排除为独立资产，保留交付通道。Context 纳入六类。基线名单变化另走 ADR。没有 Connector 实现子任务。版本是本路线图 §3。
- `ACX-B-M0`：B 不拥有业务数据。B 持有身份、授权、审批、策略、Decision 与审计契约，不接管 A、C、RUN 的业务行。版本是本路线图 §6。
- `ACX-REQ-MAP-01`：接受任务映射 §1.1 已列出的直接 REQ 与例外，包括 `EX-R0-06`、`EX-CONNECTOR`、`EX-REL-STATES`、`EX-TD-OWNER`、`EX-META`、`EX-XREG`、`EX-P1-01`、`EX-EVA-L3`、`EX-E2E`、`EX-R5-ALERT`。未引用清单的取舍规则一并接受：不在本批 M0–M5 范围，或与冻结基线冲突因而不采用。本 PR 不改 `docs/requirements/`。这不是实现证明。
- `ACX-XREG-01`：接受持续回归。每扇门登记契约版本与 Digest。Manifest、Approval、Principal 或契约变化使受影响的旧证据失效。`ACX-XREG-02` 从 M0 到 M5 持续触发，M5 只是全链复核点。本次没有运行证据，各门登记仍是 NOT RUN。

同一记录同时接受 `GAPC-P0-05.SHAPE` 的记录形状：Decision 输入包含 grant 标识和撤权 epoch。这不是上表 10 项的增项。父任务 `GAPC-P0-05` 与 `.IMPL` 仍是 BLOCKED。不改 `pdp.ts`。

## 9. 本路线图明确不声称的事

- 不声称 HD-1、HD-2、HD-3、HD-4、HD-5、HD-7 或 OI-1 至 OI-6 已被签署。M0 的 10 项已由 Owner 按 `AC-M0-DECISION-2026-12-10` 接受。
- 不声称 M1、M2、M3、M4 或 M5 已通过。
- 不声称 PR #39 或 PR #40 已合并。
- 不声称任一 S 等级高于 GAP-A 或 GAP-C 原盘点。成熟度定义的处理见验收基线。
- 不声称测试已运行，或 CI 已通过。
- 不声称 B-1 已成功。
- 不声称 M5 或任何一扇门等于生产准入。
