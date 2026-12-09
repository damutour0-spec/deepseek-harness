# 任务映射、依赖与标准 Task Order

| 项 | 内容 |
|---|---|
| 文档 ID | AC-M0-M5-TASKMAP-1.0 |
| 状态 | **PROPOSED / PENDING_HUMAN** |
| 日期 | 2026-12-09 |
| 性质 | 规划。不授权开发、迁移、部署或生产变更 |
| 配套 | [m0-m5-production-roadmap.md](./m0-m5-production-roadmap.md)；[acceptance-and-evidence-baseline.md](./acceptance-and-evidence-baseline.md) |
| 原任务来源 | GAP-A 整改规划 `remediation-plan-v1.md` @ PR #39 `b947aa549920df1376903a4cab6b6d3c5e339257`；GAP-C 修正方案 `cross-domain-architecture-remediation-v1.md` @ PR #40 `a3296dd49ad164ec1194ca75f09e251e552400af` |
| 测试 | 全部 **NOT RUN** |

原 ID 的含义不改。下表的 M 阶段是本规划的集成门归属，不是把 `GAPA-R2-02` 改名为别的任务。Requirement ID 在两份原规划里都没有单独的需求目录编号。G2–G13 与 C 的八个维度只作为差距追溯，不填进 Requirement ID，避免把差距编号虚构为需求编号。

## 1. 覆盖核对

| 统计 | 数量 | 核对 |
|---|---|---|
| 原 A Task ID | 24 | `GAPA-R0-01`–`R0-06`（6），`R1-01`–`R1-05`（5），`R2-00` 与 `R2-01`–`R2-04`（5），`R3-01`–`R3-04`（4），`R4-01`–`R4-02`（2），`R5-01`–`R5-02`（2） |
| 原 C Task ID | 12 | `GAPC-P0-01`–`P0-07`（7），`P1-01`–`P1-03`（3），`P2-01`–`P2-02`（2） |
| 新增 PROPOSED | 21 | 见 §4。前缀 `ACX-`，与原 ID 不重叠 |
| 原任务 Requirement ID 为 UNMAPPED | 36 | 24 + 12。差距追溯另列，不减少这个数 |
| 新增任务 Requirement ID 为 PENDING | 21 | 同样没有可继承的 Requirement ID |
| 原 ID 遗漏 | 0 | 上列 36 个都有一行 |
| 原 ID 重复计数 | 0 | 每个原 ID 一行。`GAPA-R2-00.APP-WRITE` 等是子任务，不计入 24 |
| 主 Owner | 每项一个 | 协作方可以有多个。原文字写「A+B」或三域共写的，主 Owner 取事实发布者，协作方保留原参与域 |

没有一项标 DONE、READY 或 IN_PROGRESS。DECISION 由 Human 签，不由 Worker 代签。

## 2. 标准 Task Order 模板

实施单冻结为这些字段。大任务的子任务使用同一模板。

| 字段 | 要求 |
|---|---|
| Task Identity | 原 ID 或 `原ID.子任务后缀` 或 `ACX-*`；Requirement ID。找不到则 UNMAPPED 或 PENDING |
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
| DECISION | 只有 Human 能把它从 PROPOSED 变成接受。Worker 不能代签 |
| IMPLEMENTATION | 改产品代码或迁移。在对应设计门接受前是 BLOCKED |
| VERIFICATION | 跑验收并留下证据。脚本存在不是 VERIFICATION 完成 |
| INTEGRATION | 跨域顺序、联合门或场景编排。不把某一域的写路径收归编排者 |

执行链是：阶段门 → 主线（A、B、C 或 RUN）→ 工作包 → Task Order → 子任务 → PR → 独立 QA → 阶段验收。操作 Worker 对自己打开的 PR 负责到 ready。独立 QA 不是该 PR 的作者。Reviewer 也不是作者。

A 与 C 可以定义本领域契约。跨域契约由 Manager 协调。冻结后一线不得单方修改。

## 3. 原 Task ID 全量

读表：Req 列全是 UNMAPPED。Test / Evidence 在实现完成前都是 NOT RUN。Developer 与 Reviewer 是职责名。Status 见每行。差距追溯不替代 Req。

### 3.1 GAPA

| Task ID | M | 主线 | 类 | 差距追溯 | 主 Owner | 协作 | 前置 | 后续 | Status |
|---|---|---|---|---|---|---|---|---|---|
| GAPA-R0-01 | M0 | A | DECISION | G2 | A | B 核对引用不被重编号 | 无 | R0-02、R0-03、R0-04、R0-05 | PROPOSED |
| GAPA-R0-02 | M0 | A | DECISION | G3 | A | RUN 核对 Digest 重算 | R0-01 | R0-06、R2-00、R4-01 | PROPOSED |
| GAPA-R0-03 | M0 | B | DECISION | G6 | B | A 核对消费对象是版本与 Digest | R0-01 | R0-06、R1-04 | PROPOSED |
| GAPA-R0-04 | M0 | B | DECISION | G4、G5 | B | A 提供资源清单 | R0-01 | R0-06、R1-01、R1-02、R1-03 | PROPOSED |
| GAPA-R0-05 | M0 | A | DECISION | G7、G8、G9 | A | C 确认生产链不含 Grant 或 Assignment | R0-01 | R0-06、R3-01、R3-02、R3-04、R4-01 | PROPOSED |
| GAPA-R0-06 | M0 | A | DECISION | 设计接受门 | Human | 无。Reviewer 不替代 Human | R0-02、R0-03、R0-04、R0-05 | R1-01、R1-02、R1-03、R1-04、R2-00、R2-01、R2-02、R3-01、R3-02、R3-04 | PROPOSED |
| GAPA-R1-01 | M1 | A | IMPLEMENTATION | G4 | A | B 产生 Decision | R0-04、R0-06 | R1-05、R5-02 | BLOCKED |
| GAPA-R1-02 | M1 | A | IMPLEMENTATION | G5 | A | B | R0-04、R0-06 | R1-05 | BLOCKED |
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
| GAPA-R4-01 | M4 | RUN | DECISION | G10 | RUN | A 确认 Manifest 字段 | R0-02、R0-05、B 线门 | R4-02 | BLOCKED |
| GAPA-R4-02 | M4 | RUN | VERIFICATION | G10 | RUN | A | R4-01、R2-02、R3-01、R1-04、B 线门 | 无 | BLOCKED |
| GAPA-R5-01 | M5 | A | VERIFICATION | G11 | A | RUN 提供装载副本位置 | R2-02、R2-03 | 无 | BLOCKED |
| GAPA-R5-02 | M5 | A | IMPLEMENTATION | G12 | A | 未改这些页面的 Reviewer | R1-01 | 无 | BLOCKED |

每项的 Objective、Scope、Contract、Acceptance、Scenario、Evidence、Rollback 保持 GAP-A 整改规划 §3 的原文要求。本文件不改那些句子的含义。共同 Contract 是基线 `asset/1.0`、`release/1.0`、`authorization/1.0`、`approval/1.0`、`audit/1.0` 中与该任务有关的部分。共同 Evidence 环境不是生产。共同 Rollback 见路线图对应阶段。建议 Developer 是主 Owner 域的工程师。建议 Reviewer 是上表协作列中不编写该任务的一方；R0-06 的 Reviewer 不替代 Human。

G1 与 G13 没有 Task ID。G1 已被 PR #38 取代。G13 是生产准入，保持 NOT ADMITTED，不设实现任务。

### 3.2 GAPC

| Task ID | M | 主线 | 类 | 差距追溯 | 主 Owner | 协作 | 前置 | 后续 | Status |
|---|---|---|---|---|---|---|---|---|---|
| GAPC-P0-01 | M2 | A | IMPLEMENTATION | RolePackage 对账的读模型 | A | C 确认不能用自报 digest | G1，`GAPA-R0-06`，`GAPA-R0-01` | P0-02 | BLOCKED |
| GAPC-P0-02 | M3 | C | IMPLEMENTATION | 维度 3 RolePackage | C | A | P0-01，因而继承 R0-06 与 R0-01 | P0-03 | BLOCKED |
| GAPC-P0-03 | M3 | C | IMPLEMENTATION | 维度 1、3 | C | B 核对失败有审计 | P0-02 | P0-04 | BLOCKED |
| GAPC-P0-04 | M3 | C | IMPLEMENTATION | 维度 2 | C | B | P0-03 | P0-06（本规划补上的排序边） | BLOCKED |
| GAPC-P0-05 | M3 | B | IMPLEMENTATION | 维度 5、8 | B | RUN 确认没有 Decision 就不能选收尾 | G1；integration 合入当时主线并完成差异复核；与 RS-4 排序 | P0-07 | BLOCKED |
| GAPC-P0-06 | M3 | RUN | IMPLEMENTATION | 维度 4 | RUN | C | 原卡片未列前置。本规划增加排序依赖 P0-04，使 Assignment 不能绕开已对账的 Grant。不改变「保存 Grant 快照」这一目标 | P0-07 | BLOCKED |
| GAPC-P0-07 | M3 | C | INTEGRATION | 维度 2、5 | C | B、RUN。三份写路径分开 PR | P0-06；继承 P0-05 的 integration 与 RS-4 前置 | P1 的实现写、P2-02 | BLOCKED |
| GAPC-P1-01 | M5 | C | IMPLEMENTATION | 维度 6 | C | B 核对确认人是 Human | 写入实现不得早于 P0-06。接口评审可与 P0 后期并行 | P2-02 | BLOCKED |
| GAPC-P1-02 | M5 | C | IMPLEMENTATION | 维度 7 | C | RUN 提供使用事实；A 复核 | 不把 L0/L2/L3 改名为价值 | P2-02 | BLOCKED |
| GAPC-P1-03 | M5 | A | IMPLEMENTATION | 维度 7 | A | RUN 提供反馈；C 提供消费侧引用 | 新 Version 仍走 A 的验证与发布 | P2-02 | BLOCKED |
| GAPC-P2-01 | M3 | C | VERIFICATION | 维度 1 | C | 未改该页面的 Reviewer | 已对账的 Listing 与 Grant。不并行加固信任调用方标志的旧页面 | 不阻塞 P0 负向 | BLOCKED |
| GAPC-P2-02 | M5 | C | INTEGRATION | C-E2E-01 | Manager | A、B、RUN。场景负责人不代替各域写入 | P0 全部、P1 全部、`GAPA-R2-02`、`GAPA-R3-01` | 无 | BLOCKED |

GAP-C 的 G0–G4 是门禁，不是 Task ID。ADR-C01/C02/C03 是 PENDING_HUMAN 决定，不是已开工任务。C 的任一实现都不得绕开 `GAPA-R0-06` 与 `GAPA-R0-01`：消费链从 `GAPC-P0-01` 进入，其后的 P0-02、P0-03、P0-04、以及本规划补上的 P0-06 边，都从这条链继承这两道门。

## 4. 新增任务

这些 ID 是新的，因为原规划没有六类资产的逐类型生产能力任务、没有把 Artifact 存储与数据库事务分开的 Release 专项、没有 Task Definition、没有把已有 Lease 放进 M3 同链的验收、没有 B 线自己的 M0–M5 交付、也没有跨阶段证据失效任务。它们不替换任何一个原 ID。

| Task ID | M | 主线 | 类 | Req | 主 Owner | 协作 | 前置 | 后续 | 理由 | Status |
|---|---|---|---|---|---|---|---|---|---|---|
| ACX-A-TYPE-SKILL | M2 | A | VERIFICATION | PENDING | A | RUN 核对装载 | R0-01、R2-00、R2-02 | R4-02 引用其 Digest | 原 R2-00 只点名 Context、Knowledge、Tool 三条冻结路径 | BLOCKED |
| ACX-A-TYPE-TOOL | M2 | A | VERIFICATION | PENDING | A | B 核对 permissionRef 不是 Decision | R2-00、R2-02 | 同上 | Tool 仍有 `onSend` 补写 | BLOCKED |
| ACX-A-TYPE-KNOWLEDGE | M2 | A | VERIFICATION | PENDING | A | C 消费 REFERENCE | R0-01、R2-02 | P0-02 的 Manifest | REFERENCE 不得复制外部正文，也不得因此算生产完成 | BLOCKED |
| ACX-A-TYPE-CONTEXT | M2 | A | VERIFICATION | PENDING | A | C | R0-01、R2-02 | 同上 | Owner 点名的类型。基线六类名词是 Connector | BLOCKED |
| ACX-A-TYPE-ONTOLOGY | M2 | A | VERIFICATION | PENDING | A | RUN | R2-02、R3-03 | P0-02 | 原盘点没有单独的 Ontology 生产能力行 | BLOCKED |
| ACX-A-TYPE-SCHEMA | M2 | A | VERIFICATION | PENDING | A | C | R0-01、R2-02 | Release 闭包 | 有 `freezeAssetVersion` 写路径，v53/v58 种子没有 `schema` 类型行 | BLOCKED |
| ACX-A-TYPE-CONNECTOR | M0 | A | DECISION | PENDING | Human | A | 无 | 六类矩阵是否增加实现任务 | 基线写 Connector，代码种子没有该类型，Owner 名单写 Context | PROPOSED |
| ACX-A-REL-01 | M0 | A | DECISION | PENDING | Human | A、RUN | R0-02、R0-05 的设计 | REL-03、REL-02 | 把数据库事务、Artifact 存储、状态机、Outbox 分成四段 | PROPOSED |
| ACX-A-REL-02 | M2 | A | VERIFICATION | PENDING | A | RUN | REL-01、REL-03、R3-01 | M2 Joint Gate | 五类失败的可见性与可消费性。本规划 NOT RUN | BLOCKED |
| ACX-A-REL-03 | M2 | A | IMPLEMENTATION | PENDING | A | B 核对审计与 Outbox 同事务 | R0-06、REL-01、R2-02。不并进 R3-01 的原意 | REL-02 | R3-01 不包含外部对象存储的发布指针 | BLOCKED |
| ACX-RUN-TD-01 | M0 | RUN | DECISION | PENDING | Human | A、C | 基线 Runtime 契约 | TD-02 | 历史计划写明没有独立聚合。冻结基线未把它列成 A 或 RUN 的已冻结对象 | PROPOSED |
| ACX-RUN-TD-02 | M3 | RUN | IMPLEMENTATION | PENDING | RUN | A 只提供 Release 引用；B 提供策略快照 | TD-01 接受；P0-02 的 RolePackage Digest | LEASE-M3 的调度前检查 | 装配完成才允许调度。决定前不开工 | BLOCKED |
| ACX-RUN-LEASE-M3 | M3 | RUN | VERIFICATION | PENDING | RUN | B 证明 Lease 不是 Decision | 现有 C2 门禁保持；P0-06、P0-07、P0-05 | M3 Joint Gate | 只补 M3 同链验收，不重做 C2-13 | BLOCKED |
| ACX-B-M0 | M0 | B | DECISION | PENDING | B | A、C、RUN 消费契约 | 基线 B 契约 | R0-06、B-M1 | B 需要自己的契约交付，而不是一句支撑 | PROPOSED |
| ACX-B-M1 | M1 | B | IMPLEMENTATION | PENDING | B | A | B-M0、R1-03、R1-04、P0-05 的形状、B 线门 | B-M2 | 租户、PEP/PDP、SEC 核销、Grant epoch | BLOCKED |
| ACX-B-M2 | M2 | B | VERIFICATION | PENDING | B | A | R3-01、R1-04 | M2 Joint Gate | 验证事实一致性。不开发 A 的资产模型 | BLOCKED |
| ACX-B-M3 | M3 | B | VERIFICATION | PENDING | B | C、RUN | P0-05、P0-07 | M3 Joint Gate | Grant、Assignment、撤权、Decision 联动 | BLOCKED |
| ACX-B-M4 | M4 | B | VERIFICATION | PENDING | B | RUN | B-M3、R4-02、§7 节点文件顺序 | M4 Joint Gate | Runtime/Node 身份与 Tool 授权 | BLOCKED |
| ACX-B-M5 | M5 | B | VERIFICATION | PENDING | B | Human 复核者不是实现作者 | M1–M4 审计样本 | M5 Joint Gate | 审计完整性、运营监控、安全复核 | BLOCKED |
| ACX-XREG-01 | M0 | Manager | INTEGRATION | PENDING | Manager | A、B、C、RUN | 基线八份契约 `1.0` | 每扇阶段门 | 验收时记录契约版本与 Digest | PROPOSED |
| ACX-XREG-02 | M5 | Manager | VERIFICATION | PENDING | Manager | 受影响域 | XREG-01；任一 Manifest、Approval、Principal 或契约变化 | 受影响阶段门重开 | 旧证据失效与跨阶段回归。例：M4 Manifest 变化使 M3 相关证据失效 | BLOCKED |

`ACX-B-M1` 不复制 `GAPA-R1-03` 的代码改动。它是 B 列的验收与排序包装：R1-03、R1-04、P0-05 仍各有自己的 PR。同一重叠文件不得由这些 PR 并行修改，顺序见路线图 §7。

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
  p006 --> p007
  p005 --> p007
  r202 --> p202
  r301 --> p202
  p007 --> p202
```

循环检查：从每个原 ID 与每个 `ACX-*` 沿前置反向走，没有节点回到自己。新增的 `P0-06 → P0-04` 停在 `P0-01`，再进入 `R0-06` 与 `R0-01`，没有回到 `P0-06`。`P0-05` 不依赖 `P0-07`。`P2-02` 依赖前面的 P0/P1 与 R2-02、R3-01，这些节点不依赖 `P2-02`。`ACX-A-REL-03` 依赖 R3-01 的列边界，R3-01 不依赖 REL-03。`ACX-XREG-02` 可以要求重开较早的阶段门，那是证据失效后的新一次验收，不是把 M5 写成 M2 的前置。检查结论：当前前置关系是有向无环。

禁止出现、并且当前图中没有的边：

- 从 `GAPC-P0-02`、`P0-03`、`P0-04` 或 `P0-06` 直接开工，而不经过 `P0-01` 及其上的 `GAPA-R0-06` 与 `GAPA-R0-01`。
- `GAPC-P2-02` 不依赖 `GAPA-R2-02` 与 `GAPA-R3-01` 就比较 E2 或 E9 的 Digest。
- RS-4、RS-5、RS-6 排在 B-1 窗口收口并且 integration 合入当时主线之前。
- 安全回滚把系统放回没有 Decision 的执行。`P0-05` 与 `P0-07` 在旧级联已删除时必须一起退回。

B 线门不是 R0 节点。它是 R1-03、R1-04、R4-01、R4-02、P0-05、P0-07 的外部前置。B-1 结果未知，实施时重新核实，不把图中的门画成已通过。

## 7. 状态含义

| Status | 在本规划中的用法 |
|---|---|
| PROPOSED | 决定或记录任务已经写明，Human 尚未接受 |
| READY | 本规划不使用。没有任何一项已具备开工授权 |
| IN_PROGRESS | 本规划不使用。没有派开发 |
| BLOCKED | 实现或验收还缺设计接受、B 线门、ADR 或上游任务 |
| DONE | 本规划不使用。DONE 只在独立 QA 与阶段门要求的证据齐全时使用 |

第二轮 Kimi QA PASS 不改变上表。PR #39 与 PR #40 仍是 OPEN。
