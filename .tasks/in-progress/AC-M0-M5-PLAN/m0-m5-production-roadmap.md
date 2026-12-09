# EAAGP M0–M5 生产化路线图

| 项 | 内容 |
|---|---|
| 文档 ID | AC-M0-M5-ROADMAP-1.0 |
| 状态 | **PROPOSED / PENDING_HUMAN** |
| 日期 | 2026-12-09 |
| 性质 | 规划。Owner 已批准修订方向。本文件不构成执行基线、开发、迁移、部署或生产变更的授权 |
| 基线 | 远端 `feat/eaagp001-ontology-skill` @ `cb4c7d00b030d59f434fc5027cab2f2e0c275d5d`（PR #38 合并，2026-12-09T04:38:32Z）。正文以该 tip 的 `docs/architecture/00`–`03` 与 `docs/architecture/decisions/ADR-002-a-c-b-run-boundaries.md` 为准。Baseline ID `AC-BASELINE-2026-12-09`，Version `1.0.0`，状态 FROZEN |
| 差距输入 | GAP-A：PR #39，HEAD `b947aa549920df1376903a4cab6b6d3c5e339257`，状态 OPEN。GAP-C：PR #40，HEAD `a3296dd49ad164ec1194ca75f09e251e552400af`，状态 OPEN。两份 PR 均未合并 |
| 配套 | [task-mapping-and-task-orders.md](./task-mapping-and-task-orders.md)；[acceptance-and-evidence-baseline.md](./acceptance-and-evidence-baseline.md) |
| 测试 | 本规划 **NOT RUN**。未连接生产。未重跑 CI。第二轮 Kimi QA PASS 只表示可提交 Human 审阅，不表示 PR 已合并、R0/ADR 已批准或测试已运行 |
| 生产准入 | **NOT ADMITTED**。M5 通过不等于生产准入 |

本路线图把 A、C 两条独立主线放进统一的 M0–M5 阶段门。阶段门是集成检查点，不合并领域所有权。A 持有 Asset 与 Asset Release。C 持有 RolePackage 消费发布、Listing、Application、Grant 与价值复核。RUN 持有 Assignment、Manifest/Load、Session、TaskRun 与运行证据。B 持有 Principal、Action、Approval、Policy、Decision 与审计契约，不接管业务行。

原 `GAPA-*` 与 `GAPC-*` 的含义保持不变。补充工作只用 `ACX-*` 新编号，理由见任务映射。跨域契约由 Manager 协调。冻结后任何一线不得单方修改；变更必须另开 ADR 或契约变更记录，并做影响分析。

## 1. 阶段门

六扇门都检查两件事：本阶段工作包达到 DONE，以及前置阶段的交付物在验收当时仍然有效。DONE 的定义见任务映射：验收完成。代码写完、PR 创建或测试脚本存在，都不是 DONE。

验收当时必须记录所依据的契约版本与 Digest。至少包括：`asset/1.0`、`release/1.0`、`identity/1.0`、`authorization/1.0`、`approval/1.0`、`runtime/1.0`、`audit/1.0`、`idempotency/1.0`（确认日期 2026-12-09），以及该次场景实际引用的 Asset Version、Release、RolePackage Release、Grant epoch、Manifest、Decision 的 ID 与 Digest。Manifest、Approval、Principal 或上述契约的变化，触发影响分析、旧证据失效判定，以及必要的跨阶段回归。记录与回归任务是 `ACX-XREG-01`、`ACX-XREG-02`。

例：M4 的 Manifest 契约或已签字段发生变化时，不得沿用 M3 里「装载 Digest 与 Grant 快照一致」的旧证据。M3 相关证据标为失效，按影响面重跑 M3 链上受影响的正负向用例，通过后才能把 M4 记为通过。

| 门 | 名称 | 前置门仍须有效 | 本门主要关闭的原任务 |
|---|---|---|---|
| M0 | Design Accepted | 无前置门。基线 FROZEN 文本本身保持不被本规划改写 | `GAPA-R0-01` 至 `R0-06`；`ACX-RUN-TD-01`；`ACX-A-REL-01`；`ACX-A-TYPE-CONNECTOR`；`ACX-B-M0` |
| M1 | Security Foundation Passed | M0 | `GAPA-R1-01` 至 `R1-05`；`ACX-B-M1`。`GAPC-P0-05` 的 PDP 基础在此排序，其 Grant epoch 场景在 M3 复验 |
| M2 | Trusted Asset Release Passed | M0、M1 | `GAPA-R2-00`、`R2-01` 至 `R2-04`、`R3-01` 至 `R3-04`；六类资产 `ACX-A-TYPE-*`；`ACX-A-REL-03`；`GAPC-P0-01`；`ACX-B-M2` |
| M3 | Governed Consumption Passed | M0、M1、M2 | `GAPC-P0-02` 至 `P0-07`、`P2-01`；`ACX-RUN-TD-02`；`ACX-RUN-LEASE-M3`；`ACX-B-M3` |
| M4 | Runtime Execution Passed | M0–M3 | `GAPA-R4-01`、`R4-02`；`ACX-B-M4` |
| M5 | Business & Operational Readiness Passed | M0–M4 | `GAPA-R5-01`、`R5-02`；`GAPC-P1-01` 至 `P1-03`、`P2-02`；`ACX-B-M5`；`ACX-XREG-02` 在每扇门都留下记录，M5 复核全链 |

任一前置门的契约版本或 Digest 对不上当前验收记录，本门不得记通过。量化覆盖、NOT RUN 与独立 QA 的规则在验收基线的 Joint Gate 一节，这里不另设数字阈值。

## 2. 每阶段的四列工作包与 Joint Gate

每列是独立交付物。B 与 RUN 不写成「支撑 A/C」一句话。建议实施与 Reviewer 都是职责名，没有具名签署。Reviewer 不得是同一任务的作者。操作 Worker 与独立见证/QA 分离。

### 2.1 M0 Design Accepted

| 列 | 工作包 | 交付物 | 依赖 | 退出时必须为真 |
|---|---|---|---|---|
| A | 权威模型、不可变列、生命周期与依赖语义 | `GAPA-R0-01`、`R0-02`、`R0-05` 的设计包；六类资产矩阵的类型边界（本文件 §3） | 基线 Asset / Release 契约 | 权威写入只指向 `asset_definition` / `asset_version`；内容列与投影列分开；不新增第四套生命周期词 |
| B | Principal、Action、Approval、Policy、Decision 契约，以及 SEC 消费与 PEP 资源清单 | `ACX-B-M0`；`GAPA-R0-03`、`R0-04` | A 的版本与资源清单 | 契约版本写明 `1.0`。审批通过不被写成 Release 或 Grant 已存在 |
| C | 消费链对象模型保持提议 | GAP-C 方案中的 ADR-C01/C02/C03 文本，状态仍是 PENDING_HUMAN | `GAPA-R0-06` 与 `GAPA-R0-01` 被接受之后，C 才能把这些 ADR 当作可实施决定。M0 只核对它们没有改写基线 | C 不绕开 A 的设计接受门 |
| RUN | Task Definition 归属决定；Session Lease 与现有 C2 契约的边界说明 | `ACX-RUN-TD-01`；本文件 §5 的已有/缺口清单 | 基线 Runtime 契约；`docs/contracts/lease-generation.md` 与现有代码 | 决定作出前，Task Definition 不写入 A 的资产类型，也不由 A 与 RUN 同时拥有 |

Joint Gate M0：Human 对 `GAPA-R0-06` 有接受记录，指向 R0-02、R0-03、R0-04、R0-05 的版本。没有接受记录时，后续不得以「规划已写」为由改产品代码。本路线图不是该接受记录。

失败回滚：撤回设计版本。没有数据。已合入的实现按各自任务回滚，不靠删除本文件。

### 2.2 M1 Security Foundation Passed

| 列 | 工作包 | 交付物 | 依赖 | 退出时必须为真 |
|---|---|---|---|---|
| A | 封闭子资源读写；ShareGrant 不继承写 | `GAPA-R1-01`、`R1-02`；同租户允许与跨租户拒绝证据的 A 侧 `GAPA-R1-05` | R0-04、R0-06 | 路径 ID、关联对象、批量、分页、底层资源的跨租户访问不产生新的有效草稿、评估或冻结 |
| B | 租户隔离、PEP/PDP、Action 注册、SEC 核销、Grant/epoch 的决策输入 | `ACX-B-M1`；`GAPA-R1-03`、`R1-04`；`GAPC-P0-05` 的决策记录形状 | B 线门（§7）。不得与 RS-4、RS-5 同时改重叠文件 | 未注册的受保护 Action 失败关闭。非空 `approvalId` 不能当成批准。有效 Grant 不跳过本次 Decision |
| C | 不在 M1 改 Listing 自报标志 | 无 M1 编码。C 等待 M2 的权威读模型 | `GAPA-R0-06`、`GAPA-R0-01` | C 不提前打开一条绕过 A 契约的消费写路径 |
| RUN | 提供身份与租约证据的引用点，不在 M1 改节点装载 | 运行证据字段对照基线 Identity / Audit | M0 的身份契约 | 三种身份可区分。Lease 不被写成授权 Decision |

Joint Gate M1：`GAPA-R1-05` 在 `integration` 或 `lab` 同时有同租户成功与跨租户拒绝。只有拒绝用例不算通过。mock 身份不算通过。B 线重叠文件上的任务已按 §7 串行完成，或尚未开工并保持 BLOCKED。

失败回滚：安全收紧不退回无租户查询，也不退回「非空审批号即可发布」。误拒向前修判定。拒绝审计与消费记录只追加，不删除。不得恢复没有 Decision 的放行。

### 2.3 M2 Trusted Asset Release Passed

| 列 | 工作包 | 交付物 | 依赖 | 退出时必须为真 |
|---|---|---|---|---|
| A | 单源、插入后不可变、停止旧写、生命周期事务、Hard 依赖、六类资产生产能力、Release 四段一致性 | `GAPA-R2-*`、`GAPA-R3-*`；§3 矩阵；§4 的 `ACX-A-REL-*` | R0-06；R2-02 不得早于 R2-00 | 可消费 Release 只引用不可变 Version 与 Digest。失败没有可消费半成品 |
| B | 资产生命周期事件、权限、审批和审计的事实一致性验证 | `ACX-B-M2` | A 的事务边界。B 不接管资产模型开发 | 投影、生命周期事件、业务审计、审批消费引用在同一提交里一致，或全部不存在 |
| C | A Release 的权威读模型 | `GAPC-P0-01` | G1 未批准则不开工；并依赖 `GAPA-R0-06` 与 `GAPA-R0-01` | 消费侧回读 A 铸造的 ID 与 Digest。自报 digest 不是依据 |
| RUN | 确认装载将引用的 Digest 字段 | `GAPA-R4-01` 的字段清单可以在本阶段起草，装载实验留在 M4 | R0-02、R0-05，以及 B 线门。不在 B-1 窗口改 `node-agent.mjs` | Manifest 字段清单固定。本机追加项不写回 Release |

Joint Gate M2：六类资产每一类都能指出创建、冻结、Digest、依赖、验证和 Release 的现有位置或明确缺口；`ACX-A-REL-02` 的五类失败都有记录；`GAPC-P0-01` 的负向不把未批准版本标成可消费。部分类型已有代码，不把该类记成生产完成。

失败回滚：不 DROP 新旧表，不恢复双写。`GAPA-R2-02` 一旦收回应用角色的 UPDATE 与 DELETE，默认不放宽。放宽必须另有 Human 决定。Outbox 已提交的行保留到下一次投递，不在回滚时丢弃。

### 2.4 M3 Governed Consumption Passed

| 列 | 工作包 | 交付物 | 依赖 | 退出时必须为真 |
|---|---|---|---|---|
| A | 保持 Release 不被消费侧重编号 | 无新的 A 写所有权。A 复核 `GAPC-P0-02` 钉住的 ID | M2 的可消费 Release | RolePackage 保存 A 的 Release ID 与 Digest |
| B | Grant、Assignment、撤权与 Decision 联动 | `ACX-B-M3`；`GAPC-P0-05` 在本链复验 | M1 的 PDP；§7 的串行顺序 | 每次受保护 Tool 调用有新的 Decision。撤权后的下一次调用是 DENY，并留下 Policy ID |
| C | RolePackage、Listing、Application、Grant、撤权状态发布、真实控制台 | `GAPC-P0-02`、`P0-03`、`P0-04`、`P0-07` 的 C 侧、`P2-01` | `P0-02` 起不得绕过 `P0-01` | Grant 与 Assignment 不互相替代。未对账的 Listing 不能成为新 Grant 的来源 |
| RUN | Assignment 快照、Task Definition 装配、Session Lease 同链验收 | `GAPC-P0-06`、`P0-07` 的 RUN 侧；`ACX-RUN-TD-02`；`ACX-RUN-LEASE-M3` | 本规划把 `P0-06` 的排序依赖补为 `P0-04`。这不改变 `P0-06` 的原目标：保存 Grant 快照。原卡片未写这条前置 | 链完整：Release → RolePackage → Listing → Application → Grant → Assignment → Lease → Manifest → TaskRun → Decision |

Joint Gate M3：上列链的对象 ID 能串起来。撤权证明五件事：新任务不能启动；在途任务的下一次受保护 Tool 调用 DENY；Lease 失效后不再启动新的 TaskRun；其他 Grant 不受影响；历史 TaskRun 与 Release 不被改写。`GAPC-P2-01` 提供真实控制台会话，夹具页不算验收入口。BusinessOutcome 的 CONFIRMED 留在 M5，不作为本门的通过条件。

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

Joint Gate M5：E1–E9 在同一 LAB、同一套真实身份和策略下有记录。价值分开报告效率（使用）、岗位效果（岗位）和业务改善（业务）。OI-3 的数值阈值、时间窗和样本量仍未决，批准责任人是基线中的架构决策负责人 Human。本门不填这些数字。本门通过仍然 **NOT ADMITTED**。

失败回滚：场景 Grant 撤权，Assignment 退役，实验 Release 停止被新任务引用。不删除 TaskRun，不改旧 Digest。备份演练在隔离副本上做。Studio 可以回到上一版前端，但不得重新开放无租户草稿入口。

## 3. M2 六类资产生产能力矩阵

冻结基线的六类 Studio 资产是 Ontology、Skill、Tool、Knowledge、Schema、Connector。Owner 修订方向要求盘点的六类是 Skill、Tool、Knowledge、Context、Ontology、Schema。两份名单不一致。本规划把两边都列入矩阵，不改基线正文。`ACX-A-TYPE-CONNECTOR` 是 Human 决定：Connector 是第七类生产资产、某个现有类型的别名，还是只作为交付通道。决定前，Connector 不从基线删除，Context 也不被改写成 Connector。

统一治理契约不等于六类资产使用同一物理存储。REFERENCE 类型不把外部原文复制进 BuildArtifact。它必须有 Provider、精确版本、身份、内容完整性与验证结果。Release 引用这些字段，不引用外部表结构。`docs/adr/0019` 仍是 proposed。本规划不把它改成 accepted。

下列「已有」只说明当前主线源码或迁移里能看到的位置。本规划没有重跑测试，没有重放迁移。任何「已有」都不等于生产完成。证据列一律 NOT RUN。

| 能力 | Skill | Tool | Knowledge | Context | Ontology | Schema | Connector（基线第六类，待决定） |
|---|---|---|---|---|---|---|---|
| 创建 | `governance/src/skills.ts` 写入旧表 `skill`。v53 另有 `asset_type.code=skill` | v53 `asset_type.code=tool`；v58 追加 `eaagp.tool/v2` | v53 `asset_type.code=knowledge` | v58 追加 `asset_type.code=context` | v53 `asset_type.code=ontology` | `schema-service.ts` 插入 `asset_definition.kind=Schema`。v53/v58 种子中没有 `asset_type.code=schema` | 已读种子里没有 `asset_type.code=connector`。CONNECTOR 是 Tool/Knowledge 的交付通道和适配器 |
| 类型化配置 | v53 `eaagp.skill/v1` 骨架 schema | v58 `eaagp.tool/v2`，含 provider、protocol、security | v58 `eaagp.knowledge/v2`；manifest_type 由 KB 改为 KNOWLEDGE | v58 `eaagp.context/v1`，交付通道只有 REFERENCE | v53 `eaagp.ontology/v1` 骨架，hybrid / ARTIFACT | dialect `json-schema`，dialectVersion `2020-12`；`schema_details` | 未作为独立类型配置。决定前不发明一套配置 |
| 版本冻结 | 旧 `skill` 行在内容变化时更新 `content_digest`（`skills.ts`）。与 AssetVersion「INSERT 后不可 UPDATE」尚未证明为同一路径 | `tool-lifecycle.ts` 的 `stampToolAssetMetadata` 由 `onSend` 更新 `compiled_digest` 与类型列（GAP-A R0-02 所记位置） | `knowledge-version.ts` 在冻结事务内 UPDATE 摘要和类型列（GAP-A R0-02） | `context-provider-version.ts` 在冻结事务内 UPDATE（GAP-A R0-02） | 编译产物走 Ontology 装载校验。冻结列是否 INSERT 后不可 UPDATE，本规划未重跑 | `freezeAssetVersion` 被 Schema 创建调用。是否仍在 INSERT 后 UPDATE 内容列，未在本规划重跑 | 无独立冻结对象 |
| Digest | 旧表有 `content_digest`，并且会随内容变化更新 | `content_digest` / `compiled_digest` / `source_digest` 在 R0-02 的内容列清单内 | 同上，且 REFERENCE 的完整性是版本 Digest，不是把外部正文拷进产物 | Provider 声明的 Digest。实时解析结果不是新的 AssetVersion | 装载时 `sha256` 必须等于 Entry.digest | `schema_imports.imported_digest` 必须等于被导入版本的 `content_digest` | 无 |
| 依赖 | 种子评估器 `skill.dependency-closure`。是否在写入时拒绝 Hard 环，未验证 | Tool 依赖与 MCP Server（v58 `mcp-server`，`manifest_type` 为空，不是可交付 Entry） | 索引与来源 Digest 评估器已种子化。外部引擎不是依赖权威 | Provider 依赖。外部 ACL 不是 EAAGP 授权权威 | 编译结果含 `toolRefs`。`toolRefs` 不产生权限 | `schema_imports` 固定精确版本。自导入被拒绝 | 若将来成为类型，依赖规则待决定 |
| 验证 | 种子评估器含内容 Digest、秘密扫描、依赖闭包、回归。本规划 NOT RUN | 种子评估器含输入输出 schema、秘密扫描、风险参数 | 种子评估器含解析分块、ACL、检索冒烟、来源 Digest | 种子评估器 `context.provider-contract` | 种子评估器含 schema、语义、依赖。装载另有 canonical JSON 校验 | `SCHEMA_IMPORT_DIGEST_MISMATCH` 等写路径上的拒绝。测试 NOT RUN | 无 |
| BuildArtifact 或等价产物 | 交付通道 ARTIFACT。`session-loader.mjs` 可落盘。`bundles/artifact-skill-provider` 读取已落盘文件。没有证明每个 Skill Release 都有 BuildArtifact 行 | `tool-delivery.ts` 声明 `eaagp.tool-build-artifact/v1`。GATEWAY 条目可以没有字节产物 | REFERENCE：不复制外部正文。等价产物是 Provider、精确版本、身份、完整性与验证结果 | 同 Knowledge，REFERENCE，`materialized=false` | ARTIFACT：compiled JSON 内容寻址落盘 | 冻结版本本身是产物。未看到单独的 Schema BuildArtifact 类型行 | 无。通道不是产物 |
| Release | 未证明 Skill 只经受控审批后的 Asset Release 被引用 | 未证明 | 未证明。统一 Manifest 只记录版本、Digest、闭包 | 未证明 | 未证明。GAP-C 要求新 RolePackage 的 Manifest 含 Ontology 闭包，旧包 digest 不因补行改变 | 未证明 Schema 进入 Release 闭包 | 未证明 |
| 现有代码 / 迁移 | `skills.ts`；v53 skill 行；`bundles/skill-registry`（远程 `/skills`，artifact provider 声明不回退该路径）；`bundles/artifact-skill-provider` | `governance/src/tools/`；v53；v58 | `governance/src/knowledge/`；v53；v58 | `governance/src/context/`；v58；ADR-0019 proposed | `governance/src/ontology-*`；`node-agent/ontology-provider.mjs`；v53 | `governance/src/schemas/` | `delivery_channels` 与 adapter id `tool-connector`、`knowledge-connector` |
| 已有证据 | 仓内有装载测试文件。本规划 NOT RUN，不记 PASS | GAP-A 只读到 UPDATE 位置。NOT RUN | 同左 | 同左 | `ontology-consume` 测试文件存在。NOT RUN | 写路径上有 Digest 比对。NOT RUN | 无生产证据 |
| 差距 | 旧 `skill` 表仍可更新 Digest；与 AssetVersion 单源未闭合；SkillProvider 注册没有写回 `loadReport` | 冻结后 `onSend` 补写内容列；mcp-server 不是交付 Entry，不能冒充 Tool Release | 外部引擎表结构和 ACL 不能成为 Asset Model 或授权权威；REFERENCE 完整性未做同链验收 | 基线六类名单写的是 Connector 而不是 Context。类型本身已在 v58，生产闭环未验收 | 装载 LOADED 与 `ontologies.registerProvider` 是两段。宿主没有 registry 时 provider 是 no-op，不伪造已注册 | 有冻结写路径，缺 `asset_type` 种子行。不能因此当成未实现，也不能当成已完成 | 基线有名，种子无此类型。身份未决 |
| Owner | A | A | A | A | A | A | Human 决定；决定前不派实现 |
| 补齐 Task ID | `ACX-A-TYPE-SKILL` | `ACX-A-TYPE-TOOL` | `ACX-A-TYPE-KNOWLEDGE` | `ACX-A-TYPE-CONTEXT` | `ACX-A-TYPE-ONTOLOGY` | `ACX-A-TYPE-SCHEMA` | `ACX-A-TYPE-CONNECTOR` |

`mcp-server` 是相邻类型，不是上表七行之一。它给 Tool 提供 MCP 声明，`manifest_type` 为空。补齐 Tool 时不得把它登记成可消费 Release 条目。

## 4. M2 Release 原子发布与失败恢复

`GAPA-R3-01` 的原意是生命周期投影、事件、业务审计和 Outbox 行在同一数据库事务中提交，并让 `onSend` 退出稳态。那个任务不自动包含外部 Artifact 存储的一致性。本规划用新编号把四件事分开。具体机制是 **PROPOSED**，不是已选实现，也不是本 PR 中的迁移。

| 一致性域 | 它保证什么 | 它不保证什么 |
|---|---|---|
| 数据库事务原子性 | AssetVersion 引用、Release 行、审计行、Outbox 行要么一起提交，要么一起不在 | 不保证对象存储里的字节已经可读 |
| Artifact 存储一致性 | 外部对象先写到暂存位置，校验 Digest 与大小，再移动发布指针 | 不能假装与 Postgres 同一事务。存储失败时发布指针不得指向缺字节或错 Digest |
| Release 状态机 | 创建、冻结、审批、签名、可消费是不同状态。旧 Release 不原地改。新内容是新 Release | 操作员可见不等于下游可消费 |
| Outbox 可靠投递 | 业务提交时写入 Outbox，使投递意图可恢复、可重试、消费幂等 | Outbox 行与业务行一起提交，不等于事件已经投递给外部系统 |

提议的发布顺序：

1. AssetVersion 已经存在，且内容列不可变。
2. Hard 依赖与版本约束闭合。未映射端点失败关闭。
3. BuildArtifact 或该类型的等价产物、Digest、评估闭包已经完成。REFERENCE 类型在这里记录 Provider、精确版本、身份、完整性与验证结果，不复制外部正文。
4. ReleaseManifest 只绑定这些精确版本。
5. Release 行、审计行、Outbox 行写入。此时状态还不是可消费，直到本事务提交并且发布指针指向已校验的 Artifact。
6. 提交成功之后，外部消费（C 的 Listing、RUN 的装载）才允许读到可消费状态。

状态差别：`CREATED` 只表示发布对象已建；`FROZEN` 表示版本集合与 Digest 已固定；`APPROVED` 表示 B 的四眼消费已核销，仍不是 Release 已存在的同义词，审批通过后才允许进入签名；`SIGNED` 表示 Manifest 签名覆盖的字段已固定；`CONSUMABLE` 表示提交已完成、发布指针与 Digest 一致，下游可以引用。操作员可以看见前四个状态。只有 `CONSUMABLE` 可以被 C 或 RUN 当成权威输入。

失败与恢复（验收任务 `ACX-A-REL-02`，本规划 NOT RUN）：

| 失败 | Release 对操作员可见吗 | 可消费吗 | 恢复 |
|---|---|---|---|
| 进程在提交前中断 | 否，没有提交的 Release 行 | 否 | 同一幂等键重试。不产生第二份 Release |
| 数据库提交失败 | 否 | 否 | 暂存 Artifact 视为孤儿。放弃或删除暂存。不把指针指向它 |
| Artifact 写入或校验失败 | 可以停留在不可消费状态，或没有 Release 行 | 否 | 不提交可消费指针。同一幂等键重试同一版本集合 |
| Outbox 投递失败 | 若业务事务已提交且状态已是 `CONSUMABLE`，则可见 | 是，若状态机已进入 `CONSUMABLE` | 重试 Outbox。不新建 Release，不改旧 Digest。下游消费幂等 |
| 重试 | 返回第一次的有效结果 | 不产生矛盾的第二份可消费事实 | 同键不同载荷冲突拒绝，不覆盖第一次 |

可恢复状态机使用暂存、校验、发布指针。这是提议，不是批准的实现。`ACX-A-REL-03` 在 `GAPA-R0-06` 与 `ACX-A-REL-01` 被接受之前保持 BLOCKED，并且不得把外部存储写进 `GAPA-R3-01` 的数据库事务里假装原子。

## 5. M3 RUN 专项：Task Definition 与 Session Lease

本专项是独立工作包，不是字段注释。

### 5.1 已有、未验证、缺口

当前主线 `governance/src/fleet-v1.ts` 已有这些行为。本规划读了源码，没有重跑测试。

| 约束 | 当前代码 | 证据 | 本专项怎么处理 |
|---|---|---|---|
| TaskRun 必须绑定有效 Session Lease 才能创建（enforce） | `POST /api/v1/task-runs` 在 `LEASE_ENFORCEMENT` 不是 `shadow` 时要求 `leaseId` 与 `marketSessionId`，并在同一事务写入 `task_run_lease_binding`。默认不是 shadow | 代码在。创建测试本规划 NOT RUN | 不重做创建绑定。M3 同链验收必须覆盖它 |
| 创建不等于 RUNNING | INSERT 的 status 是 `PENDING` | 代码在。NOT RUN | 验收要证明新建行不是 RUNNING |
| RUNNING 前验证有效 Lease | `assertRunningLeaseGate`：无 `session_id` 或无 ACTIVE binding 则 `TASK_LEASE_BINDING_REQUIRED`；过期、非 ACTIVE、generation 陈旧分别拒绝。失败不进入 RUNNING | 代码注释指向 `docs/contracts/lease-generation.md`。本规划 NOT RUN | 同链验收，不新写第二套门禁 |
| 执行期间续租，且续租幂等原子 | `governance/src/delivery/lease-renewal.ts` 在事务内 `pg_advisory_xact_lock`。文件 blob `d5875c344e1853d98363d46348f0158a225c3b4e` 与 `a78f77aac0e8becba36c7257814f9fe92d8c5aa2` 相同。该提交是主线第一父 `0b62172` 的祖先 | `docs/一期闭环-2026-11-24.md` 将 task-33 / C2-13 记为 ACCEPTED；`docs/PHASE1-CLOSURE-QA-验收记录-2026-11-24.md` 记 lease-renew 15/15。本规划未重跑。对 `cb4c7d0` 本身做祖先检查时退出码为 1，与第一父提交的结果不一致。实施引用引入提交时重新做祖先检查 | 不把 C2-13 重开为新实现。生产并发按既有记录仍是 NOT RUN |
| 续租失败进入宽限期，之后暂停或失败 | 默认可重试失败写 `renewal_grace_until`，`LEASE_RENEW_GRACE_SECONDS` 默认 300。`lease-sweep.ts` 在宽限到期后把 Lease 收到 EXPIRED、generation+1，并走终止链，原因 `LEASE_RENEW_FAILED`。它不伪造 `DISPATCHING → FAILED` | 代码在。2026-11-24 维护窗口的 AC-7 生产宽限触发按既有队列复核仍是 NOT RUN。本规划不把它改成已验证 | M3 验收使用 LAB 证明宽限与随后的停止。不把生产 AC-7 写成通过 |
| Lease 失效禁止新 TaskRun 启动 | 创建与派发都要求有效绑定 | 代码在。与 Grant 撤权的同链证明 NOT RUN | `ACX-RUN-LEASE-M3` |
| Lease 不代替 PDP Decision | 基线要求每次受保护 Tool 调用有新 Decision。GAP-C 盘点写明撤权仍可能在 C 的事务里停会话，而不产生新的 Tool Decision | 差距仍在 | 专项验收包含「有 Lease、无新 Decision 则不执行」 |

节点侧自动续租有 2026-11-24 Phase C 记录（`docs/节点维护窗口-记录-2026-11-24.md`）。那是维护窗口记录，不是 M3 同链验收，也不是生产准入。

### 5.2 Task Definition

当前树没有独立的 `task_definition` 聚合。`docs/planning/EAAGP-PHASE2-架构草案-v0.1.md` 写明 TaskDefinition 当时是计划，M1 用 RolePackage 加 `task_run` 承载。`docs/adr/` 下没有名为 Task Definition 的决定。冻结基线的 RUN 事实是 Assignment、Manifest/Load、TaskRun，没有把 Task Definition 列成 A 的资产类型。

Owner 修订方向要求把它作为 RUN 的独立治理对象：固定 Task Definition Version、RolePackage Release 与 Digest、资源绑定、授权与策略快照；装配完成后才允许调度。

`ACX-RUN-TD-01` 是 Human 决定，Worker 不能代签。决定前禁止两件事：把它做成 A 的第七或第八类资产，或让 A 与 RUN 各写一份权威。决定若选择 RUN 拥有，A 只提供被引用的 Release 与 Digest。`ACX-RUN-TD-02` 在该决定和 M0 接受之前保持 BLOCKED。

### 5.3 M3 链与撤权

必须一次可追溯地出现：A Release → C RolePackage Release → Listing → Application → Grant → RUN Assignment → Session Lease → Manifest → TaskRun → B Decision。

Grant 回答「这个主体在这个范围内被授予过什么」。Assignment 回答「这一次执行绑定哪一个 Grant 快照」。二者不能互相替代。Decision 回答「这一次调用现在是否允许」。Lease 回答「这个会话现在能否占用运行」。四者同时存在才算链完整。

撤权验收同时证明：依赖该 Grant 的新 TaskRun 不能启动；在途 TaskRun 的下一次受保护 Tool 调用得到 DENY；Lease 失效后不能再启动；其他 Grant 的 Assignment 仍可接新任务；历史 TaskRun 与已发布 Release 的 ID 和 Digest 不被改写。

## 6. B 线 M0–M5 独立交付

B 线任务不接当前正在跑的 B 线实现。下表是提议的交付矩阵，编号是 `ACX-B-M0` 至 `ACX-B-M5`。它们协调已有 `GAPA`/`GAPC` 中 Owner 为 B 的任务，不把那些原 ID 再实现一遍。

| 阶段 | Task ID | 交付物 | 依赖 | 验收 |
|---|---|---|---|---|
| M0 | `ACX-B-M0` | Principal、Action、Approval、Policy、Decision 五份契约与基线 `identity/1.0`、`authorization/1.0`、`approval/1.0`、`audit/1.0` 的对照 | 无编码。与 `GAPA-R0-03`、`R0-04` 一起进入 R0-06 | 字段对照表。未登记 Action 失败关闭写在契约里 |
| M1 | `ACX-B-M1` | 租户隔离、PEP/PDP、SEC 核销、Grant epoch 作为 Decision 输入 | `ACX-B-M0`；`GAPA-R1-03`、`R1-04`；`GAPC-P0-05` 的形状；§7 | 允许与拒绝都有 Decision。PDP 不可达没有执行 |
| M2 | `ACX-B-M2` | 生命周期事件、权限、审批、审计在同一次发布提交中的一致性验证 | A 的 `GAPA-R3-01` 与 `R1-04`。B 不改资产表模型 | 提交成功则四类事实都在；回滚则都没有。审计不被改写 |
| M3 | `ACX-B-M3` | Grant 状态、Assignment 投影、撤权与 Decision 的联动验证 | `GAPC-P0-05`、`P0-07` | 撤权后的新 Decision 引用新 epoch。旧 ALLOW 不重放 |
| M4 | `ACX-B-M4` | Runtime/Node 身份和 Tool 调用授权 | M3；节点文件排在 §7 的后段 | 三种身份与委托出现在同一次 Tool Decision 的审计里 |
| M5 | `ACX-B-M5` | 审计完整性、运营监控、安全复核 | M1–M4 的审计样本 | 恢复和撤权后旧审计仍在。复核结论由独立 Reviewer 签署，不由实现作者签署 |

## 7. B-1、integration 与重叠文件

B-1 的执行结果保持 **未知**。GAP-A 与 GAP-C 记录的只读快照是：复核当时 `integration/eaagp-20261207` 在 `e8d5e80`，主线在 `cb4c7d0`，merge-base `8bc095af`，当时 diverged，未合入主线。那两份文档写明没有重跑 compare。本规划也没有重新比较这两条分支，不把 B-1 写成已经执行或已经成功。实施时重新核实当时的主线、integration 与 B-1 窗口。

重叠文件按这个顺序，一次只由一个 Worker 修改：

1. integration 合入当时的当前主线，并完成差异复核；或者 Human 写出等价的串行顺序（GAP-A HD-7）。
2. `GAPC-P0-05` 与 `ACX-B-M1` 中触及 `governance/src/pdp.ts`、`governance/src/route-security.ts` 的部分。
3. `GAPA-R1-03`。它也触及 PEP、PDP 和路由安全登记，因此排在上一步之后，不并行。
4. `GAPA-R1-04`。即使只改审批表，开工时也要重新核实并写明未重叠。
5. `GAPC-P0-07` 若把会话终止挪到 `governance/src/delivery/session-api.ts` 或运行路径，排在 Decision 任务之后。
6. `GAPA-R4-01`、`GAPA-R4-02` 若改 `node-agent/node-agent.mjs` 或 `node-agent/session-client.mjs`，排在最后，不在 B-1 窗口内抢这些文件。

RS-4、RS-5、RS-6 不得早于 B-1 窗口收口并且 integration 已合入当时的主线。本路线图不启动这三项，也不把它们派给并行 Worker。

A 或 C 的实施不得顺便改变 Runtime Identity 模式、生产策略、Secret、`AUTHZ_PEP_MODE` 或现网 Gate。

## 8. 风险与未决 Human 项

原 GAP-A HD-1 至 HD-7、GAP-C 的 ADR-C01/C02/C03、基线 OI-1 至 OI-6 保持未决。本路线图新增这些决定，都不由 Worker 代签：

| ID | 决定 | 决定前的做法 |
|---|---|---|
| HD-1 至 HD-7 | 见 GAP-A 整改规划 §7 | 保持原约束 |
| ADR-C01/C02/C03 | 见 GAP-C 方案 §6 | PENDING_HUMAN。不能代替 `GAPA-R0-06` 与 `GAPA-R0-01` |
| `ACX-A-TYPE-CONNECTOR` | Connector 与 Context 的名单差异 | 矩阵两行都保留。不改基线六类名词 |
| `ACX-A-REL-01` | 四段一致性里的暂存与发布指针方案 | 只保持本文件 §4 的提议 |
| `ACX-RUN-TD-01` | Task Definition 归 RUN，且不是 A 的资产类型 | 不建第二份权威 |
| OI-3 | 指标数值阈值、时间窗、样本量 | 不填数字。批准责任人是架构决策负责人 Human |
| 生产准入 | 是否准入 | 保持 NOT ADMITTED |

## 9. 本路线图明确不声称的事

- 不声称 R0-06、ADR-C01/C02/C03 或本文件已被签署。
- 不声称 PR #39 或 PR #40 已合并。
- 不声称任一 S 等级高于 GAP-A 或 GAP-C 原盘点。成熟度定义的处理见验收基线。
- 不声称测试已运行，或 CI 已通过。
- 不声称 B-1 已成功。
- 不声称 M5 或任何一扇门等于生产准入。
