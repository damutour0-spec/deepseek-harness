# 验收与证据基线

| 项 | 内容 |
|---|---|
| 文档 ID | AC-M0-M5-ACCEPTANCE-1.0 |
| 状态 | **M0 ACCEPTED / Design Accepted**。M1–M5 未通过，场景与自动化仍是 NOT RUN |
| 日期 | 2026-12-09 起草；M0 接受日 2026-12-10 |
| 性质 | 规划。不改 `docs/architecture/01-acceptance-criteria.md`，不改 S 等级定义，不记任何测试通过 |
| 配套 | [m0-m5-production-roadmap.md](./m0-m5-production-roadmap.md)；[task-mapping-and-task-orders.md](./task-mapping-and-task-orders.md) |
| 冻结验收 | `docs/architecture/01-acceptance-criteria.md` Version `1.0.0`，状态 FROZEN。真实调用链、N1–N7、证据字段以该文件为准 |
| 测试 | 本文件列出的全部自动化与场景都是 **NOT RUN**。B-1 结果未知。CI **NOT RUN** |
| M0 接受 | **ACCEPTED / Design Accepted**。记录 ID `AC-M0-DECISION-2026-12-10`。决策人 `Owner（Home Chat item 30 event e528）`。日期 `2026-12-10`。这是 Owner 明确接受，不是 Worker 代签。当前接受版本：路线图 `AC-M0-M5-ROADMAP-1.0`、任务映射 `AC-M0-M5-TASKMAP-1.0`、本文件 `AC-M0-M5-ACCEPTANCE-1.0`。生产准入 **NOT ADMITTED** |

阶段门的退出条件在路线图。任务与证据的对应在任务映射。这里固定成熟度用词、证据类型，以及每扇 Joint Gate 要看到的覆盖。

## 0. M0 接受记录

记录 ID `AC-M0-DECISION-2026-12-10`。决策人 `Owner（Home Chat item 30 event e528）`。日期 `2026-12-10`。这是 Owner 明确接受，不是 Worker 代签。当前接受版本是路线图 `AC-M0-M5-ROADMAP-1.0`、任务映射 `AC-M0-M5-TASKMAP-1.0`、本文件 `AC-M0-M5-ACCEPTANCE-1.0`。文档 ID 不递增。决定正文与路线图 §8、§8.1 一致。

M0 设计门为 **ACCEPTED / Design Accepted**。已接受的 10 项是 `GAPA-R0-06`、ADR-C01、ADR-C02、ADR-C03、`ACX-RUN-TD-01`、`ACX-A-REL-01`、`ACX-A-TYPE-CONNECTOR`、`ACX-B-M0`、`ACX-REQ-MAP-01`、`ACX-XREG-01`。要点与 Owner 批准一致：C01 唯一键方案 1 为 `(runtime_instance_id, grant_id, subject_id)`，多岗位每岗位一行；C02 的传播数值在 M3 后另决；C03 为 Human 确认且默认职责分离；Task Definition 归 RUN，不是 A 的资产；Release 为四段，状态名为 `release.*` 五态；Context 纳入六类，Connector 已批准排除为独立资产并保留交付通道，没有独立实现子任务，基线名单变化另走 ADR；B 不拥有业务数据；§1.1 的 REQ 映射及例外已接受；XREG 为持续回归。`GAPC-P0-05.SHAPE` 的记录形状已接受，不使 M1 通过。

M1 至 M5 的运行与场景证据仍是 **NOT RUN**。不得把 M1、M2、M3、M4 或 M5 标成通过。M1 只授权 `GAPA-R1-01` 与 `GAPA-R1-02`，状态 READY，实现尚未开始。Task Order 的 DONE 表示决策完成或验收完成。实现任务只有 READY 才表示可以开工，并且尚未开始。生产准入仍是 **NOT ADMITTED**。B-1 结果未知。CI 未重跑。HD-1、HD-2、HD-3、HD-4、HD-5、HD-7 与 OI-1 至 OI-6 仍是 PENDING_HUMAN。

## 1. 成熟度用词保持原定义

PR #38 的 `docs/architecture/00`–`03` 与 ADR-002 正文没有 S0–S5 词表。GAP-A 盘点使用的短定义是：

| 等级 | 原定义 |
|---|---|
| S0 | 未实现 |
| S1 | 原型 |
| S2 | 已实现未完整验证 |
| S3 | 集成验证 |
| S4 | 场景验收 |
| S5 | 生产就绪 |

本规划保留这组短定义，作为引用 GAP-A 盘点时的成熟度用词。不在本 PR 把它写回基线。

GAP-C 盘点 §1 有另一组加长说明：S3 是仓内自动化对真实存储的上限，S4 要真实身份和负向，S5 要独立复核。那组句子服务 C 的八维盘点，不替换上表，也不替换基线 01 的闭环通过条件。

Owner 评审里若把 S1 说成单元、S2 说成跨模块、S3 说成跨域，那是另一套刻度。本规划不把这套刻度写进上表。单元、跨模块、跨域、真实场景、生产就绪放在 §2 的证据类型矩阵。若要修改成熟度定义本身，另开 **PENDING_HUMAN** ADR。本 PR 不改基线。

当前盘点等级保持原文件：GAP-A 的 UI、API、数据模型、生命周期、依赖、安全、运行时为 S2，运维为 S1。GAP-C 的八维从 S0 到 S3，没有 S4 或 S5。本规划没有新的运行证据，不升任何一级。生产准入仍是 **NOT ADMITTED**。某一维即使将来到达 S5，也不等于整条闭环通过，更不等于生产准入。

## 2. 证据类型与准入矩阵

这五列不是 S0–S5 的别名。

| 证据类型 | 允许作为证据的东西 | 禁止当成该类型通过的东西 | 环境 | 覆盖 | 独立 QA |
|---|---|---|---|---|---|
| 单元 | 单模块测试记录，包含命令、commit、通过与失败计数 | 用它宣称 S3、S4、闭环通过或生产准入 | 开发者或 CI 的隔离进程 | 该任务点名的函数或路由 | 作者可以先跑。记入阶段门时要有不是作者的复核 |
| 跨模块 | 同一仓库内多模块的记录，例如资产冻结与审计同事务 | 用 mock 掉下游之后的成功，宣称跨域 | 隔离库或测试替身必须在报告里写明 | 该任务的模块边界 | 不是该 PR 作者 |
| 跨域 | A、B、C、RUN 中至少两个域的真实服务调用，身份和策略来自这些服务 | 桩、只打开页面、只执行一条 SQL | `integration` 或 `lab` | 该链上的对象 ID 与 Digest 前后一致 | 不是写入方 |
| 真实场景 | 业务场景下的正负向，负向证明没有有效业务结果 | 固定夹具冒充业务对象；只测正向 | 同上，不要求生产 | 路线图该门点名的场景 | Human 或独立见证。Agent 报告不能代替 Human 对 BusinessOutcome 的确认 |
| 生产就绪 | 支持以后准入决定的就绪证据包：安全复核、运营监控、备份与恢复、审计、独立 QA、独立 SEC、业务签署。这些材料可以在 `integration`、`lab` 或 `staging` 收集 | 把本规划、技术 PASS 或 M5 通过写成已经准入；把「还没有生产环境」写成这列无法证明 | 上列环境。本规划不授权进入生产 | 准入决定将来要看的范围。本列收集证据，不作出准入决定 | 独立 QA 与独立 SEC。业务签署人不是实现作者。当前准入状态仍是 NOT ADMITTED |

Mock 可以辅助开发。它不能代替 S3 或 S4 所要求的真实集成证据，也不能代替上表的跨域或真实场景列。嵌入式 Postgres 或单元测试 PASS 的上限，仍按 GAP-C 盘点：最高停在它已经声明的 S3 口径，并且即使如此也不抬高本规划未重跑的等级。基线 01 同时规定：局部测试不是集成闭环通过。两句话一起用，不互相替换。

S5 的「生产就绪」指上表这一包证据，用来支持以后的准入决定。它不要求先有生产准入记录，也不要求先进入生产环境。S5 之后，独立 Owner 的准入仍是另一道决定。当前状态保持 **NOT ADMITTED**。本文件不申请准入。

## 3. 分阶段必须覆盖的场景

每条在执行前都是 NOT RUN。任务映射里的验收句保持有效。这里补上 Owner 修订要求的覆盖面。

### 3.1 M1 组合绕过

`GAPA-R1-01` 与 `R1-05` 的证据要包含同一租户允许，以及下列跨租户或未授权路径都不产生新的有效对象：

- 路径或查询中的对象 ID 换成另一租户的 ID。
- 正文里的关联对象 ID，例如 `base_version_id` 或目标版本 ID，属于另一租户。
- 批量成员里混入另一租户的 ID。
- 分页游标指向另一租户的位置。
- 绕过 API、直接读底层表或旧 `/assets` 时，新的写入仍然不产生第二套事实。底层读的拒绝形态保持不泄露对象是否存在。

这些记录的环境是 `integration` 或 `lab`。拒绝有审计。不得把缺口写成已经发生的数据泄露。

### 3.2 M2 六类资产与 Release 失败

六类按路线图 §3 的矩阵逐类留下：创建、类型化配置、冻结、Digest、依赖、验证、BuildArtifact 或等价产物、Release。缺任何一格，该格是 BLOCKED，并指向该类的实现子任务或验证子任务。写下缺口不使该格通过，也不使该类进入新的可消费 Release。邻接类型已经有表，不把本类标完成。Connector 已批准排除为独立资产，不进入这张强制矩阵，保留交付通道。Context 纳入六类。基线名单变化另走 ADR。没有 Connector 实现子任务。

REFERENCE 的 Knowledge 与 Context 要留下 Provider、精确版本、身份、内容完整性与验证结果。Release 引用这些字段。证据里不要求出现被复制进 BuildArtifact 的外部原文。外部 ACL 出现在「当作 PDP 跳过」的尝试里时，结果必须是拒绝。

Release 失败恢复按路线图 §4 的五类：进程中断、数据库提交失败、Artifact 写入失败、Outbox 投递失败、重试。每类写明当时 Release 是否对操作员可见、是否处于 `release.CONSUMABLE`、恢复动作是否产生第二份事实。证据和审计使用 `release.CREATED`、`release.FROZEN`、`release.APPROVED`、`release.SIGNED`、`release.CONSUMABLE`，不把这些词写到 `asset_version` 上。Outbox 与业务行一起提交的记录，必须同时写明事件尚未投递，直到投递回执出现。

### 3.3 M3 Lease、Task Definition、撤权

`ACX-RUN-LEASE-M3` 在同一条链上证明路线图 §5 的约束。已有代码不算这条链已验收。至少包括：TaskRun 行可以是 `PENDING` 而不是 `RUNNING`；进入 `RUNNING` 前 Lease 无效则状态不变；续租失败后的宽限以及宽限结束后的停止；Lease 失效后新的 TaskRun 不能启动；有 Lease 但没有新的 PDP Decision 时受保护 Tool 不执行。

`ACX-RUN-TD-01` 已接受：Task Definition 归 RUN，不是 A 的资产。`ACX-RUN-TD-02` 还没有实现验收，M3 的 Governed Consumption Gate 保持 BLOCKED，不得记为通过。接受之后的验收标准不变：`ACX-RUN-TD-02` 要证明调度前已经固定 Task Definition Version、RolePackage Release 与 Digest、资源绑定和授权策略快照。缺任何一项则没有进入可调度状态。`ACX-RUN-LEASE-M3` 排在这次装配之后，不能先于它把 M3 记为通过。

撤权证明路线图 §5.3 的五件事。Grant 与 Assignment 都出现，并且不能只出现其中一个。

### 3.4 M4 三层 Runtime 证据

三层都要有，缺一层则 M4 不通过。

| 层 | 要证明的事 | 不够的东西 |
|---|---|---|
| Manifest | 签发与验签覆盖固定字段。Digest 不符或验签失败则拒绝装载 | 只生成节点本地 patch |
| DSH 装载 | 实际装载 Skill、Tool、Knowledge，并与 Manifest 条目对账。强制条目的 `loadReport.loaded[].status` 为 `LOADED` | `cordis.patch.yml` 或 `cordis.patch.<task>.yml` 的文件生成 |
| 真实执行 | L3 执行发生。该 TaskRun 与该次 Tool Decision 回溯同一个 Release 与同一个 Digest | 只让模型或页面返回成功 |

代码位置，供实施时核对，不作为已通过的证据：

- `node-agent/session-loader.mjs` 在 ARTIFACT 路径比对字节 Digest，成功时把该条目的 `status` 写成 `LOADED`，并可落到 `artifactRoot`。KNOWLEDGE 与 CONTEXT 的 REFERENCE 路径也写成 `LOADED`，同时 `materialized` 为 false，不下载正文。
- `bundles/artifact-skill-provider/index.js` 的 `apply` 调用 `ctx.skills.registerProvider`，读取已经落盘的 `SKILL.<ref>@<version>` 文件。它不重算 Digest，也不写 `loadReport`。
- `node-agent/ontology-provider.mjs` 只在宿主提供 `ctx.ontologies.registerProvider` 时注册。没有 registry 时返回 no-op，不把未注册写成已注册。
- 仓内测试文件包括 `node-agent/test/session-loader.test.mjs` 与 `node-agent/test/session-client.artifact.test.mjs`。本规划没有运行它们。

差距：装载器写出的 `LOADED` 与 SkillProvider 注册是相邻的两段，当前阅读没有看到 provider 把注册结果写回 `loadReport`。M4 的第二层必须同时有 `loadReport` 中该条目的 `LOADED`，以及 DSH 从 artifact provider 列出同一 Digest 的 skill。只有前一段时，写成缺口，不写成 Runtime 通过。Tool 与 Knowledge 同样要有各自的装载对账，不能用 Skill 的 `LOADED` 代替。

### 3.5 M5 Human 价值与联合恢复

BusinessOutcome 允许 Human 确认、拒绝和修订。三次都留下审计。修订产生新行或把旧行标为被取代，旧的确认人与数值仍可读。Agent、Runtime Principal 和企业服务账号不能写入 `CONFIRMED`。服务账号不得填进 Human Actor。

反馈若产生新的 Asset Version 或 Release，该版本重新走验证和受控审批。旧 Digest 不变。旧 Assignment 仍指向创建时的 Digest。

恢复演练核对五处关联仍然一致：数据库中的版本行、Artifact 字节、Release 指针、Assignment 快照、Manifest。Digest 对不上则该次恢复不通过。演练使用隔离副本。

价值分三列报告，不合成一个分数：

| 列 | 问题 | 不能代替 |
|---|---|---|
| 效率 | 被授权主体是否实际消费了该 Release | 岗位效果或业务改善 |
| 岗位效果 | TaskRun 是否达到 RolePackage 事先声明的标准 | 业务负责人尚未确认的改善 |
| 业务改善 | Human 是否按既定口径确认 BusinessOutcome | HTTP 成功、模型输出、L3 计数 |

没有业务改善证据时，任务成功只停留在效率或岗位效果。没有效率证据时，不从业务叙述反推平台已经消费该 Release。

业务验收开始前必须已有一份记录：OI-3 的口径、阈值、时间窗和样本量已被批准；或者架构决策负责人 Human 已签署「本次纯定性业务验收」。两份都没有时，M5 的业务验收不通过。未填数字本身不是通过。

## 4. Joint Gate 的覆盖要求

M0 至 M5 每一扇门都使用同一套覆盖规则。路线图写该门特有的场景，本节写所有门共同的计数规则。

1. 该门 Task Order 里标成强制的正向用例和负向用例，执行比例是 100%，并且全部通过。未列入强制清单的探索性用例不凑这个比例。
2. 状态是 NOT RUN 的用例不得记 PASS，也不得用「代码里看得到」记 PASS。
3. 每个强制用例指向任务映射 §1.1 的 Requirement ID，或指向已列入 `ACX-REQ-MAP-01` 的例外编号。证据如果仍引用 Task ID，必须同时引用 `ACX-REQ-MAP-01` 和该映射或例外的接受状态。`ACX-REQ-MAP-01` 与 §1.1 已列例外的状态是 ACCEPTED。HD 与 OI 中仍未接受的项继续写明未决，不把用例记成那些项已覆盖。状态仍是 PENDING_HUMAN 时，写明未决，不把用例记成需求已覆盖。不临时编需求编号。M0 的映射覆盖按已接受的直接 REQ 或例外满足设计门。后续创建 Task Order 时，按 `docs/requirements/TRACEABILITY.md` 维护规则 1 登记 Task ID、状态和链接。本 PR 不修改该目录。未运行的用例不得记 PASS。
4. 同一扇门的通过记录使用同一个 commit、同一套环境、同一组身份和同一份策略。混用不同 commit 的片段不算该门通过。
5. 负向用例核对数据库没有新的有效业务行。拒绝审计可以存在。有效 Release、Grant、Assignment 或 TaskRun 的新增计数是 0。
6. 独立 QA 写出结论。QA 不是该门实现 PR 的作者，也不是把用例标成通过的同一个人。

本规划不代填 OI-3 的数字。业务验收使用的口径只有两种已签署记录：批准的阈值、时间窗和样本量，或「本次纯定性业务验收」。没有记录时不写入通过条件，门也不通过。

M0 的「用例」是设计包审查项，不是运行时测试。路线图 §8 列入 M0 的 10 项已有接受记录，M0 设计门为 **ACCEPTED / Design Accepted**。这不表示运行测试已执行。HD-1、HD-2、HD-3、HD-4、HD-5、HD-7 与 OI 各项不因此关闭。M1 及以后的门仍是 **NOT RUN**。

## 5. 证据字段

除设计任务外，每份运行证据至少含有基线 01 §5 的字段：环境标签、身份、委托、租户、版本、Digest、Decision、审批、幂等键、负向核对。M4 另加 `loadReport` 条目状态与 SkillProvider 列出的名称和 Digest。M5 的业务确认另加 `confirmed_by` 的主体类型必须是 Human，或者拒绝记录写明调用者不是 Human。

契约版本与 Digest 的登记方式由 `ACX-XREG-01` 规定。`ACX-XREG-02` 从 M0 到 M5 持续触发：Manifest、Approval、Principal 或契约变化后，受影响的旧证据失效。M5 只复核全链，不是这个任务唯一的阶段。失效的证据保留可读，不删除，只是不能再被下一扇门引用为有效。重开是新一次验收，不是依赖图上的回边。

## 6. 本文件不声称的事

- 不声称 S0–S5 的短定义已经写进 PR #38 的五份冻结正文。短定义来自 GAP-A 盘点，本规划只保留、不替换。
- 不声称任一强制用例已经执行。
- 不声称 `loadReport=LOADED` 已经证明 DSH SkillProvider 注册成功。
- 不声称嵌入式 Postgres 的历史 PASS 可以升到 S4 或 S5。
- 不声称 OI-3 已有数字。HD-1、HD-2、HD-3、HD-4、HD-5、HD-7 与 OI-1 至 OI-6 仍未签署。
- 不声称 M1、M2、M3、M4 或 M5 已通过。M0 的 10 项接受记录已经写入。
- 不声称 B-1 已成功，或 CI 已运行。
- 不声称生产准入。
