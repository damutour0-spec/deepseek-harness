# 主线 A 整改规划 v1.0

- 日期：2026-12-09
- 差距基线：`.tasks/in-progress/GAP-A/gap-assessment.md`（Owner 已接受；生产化验收不通过）
- 评审附录：同目录 `review-addendum.md`
- 架构基线：远端 `feat/eaagp001-ontology-skill` @ `cb4c7d00b030d59f434fc5027cab2f2e0c275d5d`（PR #38 合并的 `AC-BASELINE-2026-12-09` / ADR-002）。本分支不摘抄这些文件。
- 性质：规划。不修改产品代码、迁移 SQL、配置、门禁、部署或生产策略。不连接生产。不执行迁移。相关测试 NOT RUN。
- 修订：2026-12-09，按 Kimi 跨域复核的 CONDITIONAL PASS 关闭 Z2、Z4、Z5，并采纳 J1、J4。八维评级不改。G1 仍只是历史事实。C 依赖 A 的 Release，A 不依赖 C 来完成生产写链。生产准入仍是 NOT ADMITTED。
- 修订：2026-12-10，记入决策 `AC-M0-DECISION-2026-12-10`（§9）。R0-01 至 R0-05 的设计条款不改。R0 阶段标 ACCEPTED。八维评级不改。生产准入仍是 NOT ADMITTED。测试仍是 NOT RUN。
- 评级不在本文件改写：UI、API、数据模型、生命周期、依赖、安全、运行时保持 S2，运维保持 S1。没有 S4/S5。
- 角色写法：下面的「建议实施」和「独立 Reviewer」是领域分工建议。R0 设计包的接受见 §9，决策人是 Owner（Home Chat item 30 event e528），不是具名自然人，也不是 Worker 代签。各项实现仍没有指派到具体的人。Reviewer 不得是同一任务的实施作者。

G1（四份架构分册当时不在本工作树）已被 PR #38 取代，不进入下列阶段或任务。

## 1. 依赖关系分析

先看缺口之间谁挡住谁，再拆任务。分析对象是原盘点 G2、G3、G4、G5、G6、G7、G8、G9、G10、G11、G12。

### 1.1 权威对象先于一切写路径

G2 决定哪一行是资产事实：目标权威是 `asset_definition` / `asset_version`。旧表 `asset` 和 `POST/GET /assets` 可以继续被读到，但不得再产生一份独立身份、版本或 Digest。

这个决定挡住后面每一项：

- G3 的不可变列必须落在权威版本行上。先保护一套即将被废弃的 `asset` 行，解决不了 Release 引用的 Digest。
- G6 的审批消费必须钉住 A 铸造的 AssetVersion 与 Digest。权威未定，消费对象就会钉错表。
- G4/G5 的租户和 PEP 必须覆盖权威行以及仍暴露的兼容读。只给新 API 加租户、留下旧 `/assets` 可写，隔离是不完整的。
- G7 的生命周期事件引用的版本 ID 必须是 A 的版本 ID，不能是旧表里另一套 `(id, version)`。
- G8 的 BuildArtifact 和 Release 引用的也是这套版本与 Digest。
- G9 的依赖边两端都是这套版本 ID。

因此 R0 的第一份契约是权威模型与历史 ID 映射，而不是先改路由。

Knowledge 与 Context 还有一条已经由 ADR-0019 定下的边界，R0-01 必须写进权威模型，不能留到实现时再选。内部统一的是 Provider 契约：Provider 声明是资产，实时解析结果不是新的 AssetVersion。RAGFlow、ContextForge 以及其他外部实现只作为可替换 Adapter。它们的数据模型和 ACL 不得成为 Asset Model V2 的身份，也不得成为 EAAGP 的授权权威。统一 Manifest 引用 A 的版本与 Digest，不绑定外部 Provider 的表结构。替换外部实现不得要求改 Release 的必填字段。

A 与 C 的实施也不得顺便改变 Runtime Identity 模式、生产策略、Secret、`AUTHZ_PEP_MODE` 或现网 Gate。一旦任务要改 `governance/src/runtime-identity/pep.ts`、`governance/src/pdp.ts` 或 `governance/src/route-security.ts`，就落入 §1.6 的 B 线排序，不能当作 A 线的局部补丁。

G2 禁止的做法：直接 `DROP` 旧表，或用一次性脚本把历史行重写成新 ID。旧 ID 可能出现在依赖、AssetPermission、`share_grant`、`asset_audit_event`、Release 和节点已装载的 Digest 里。映射要可逆地对照，退出要有窗口。见 §6。

### 1.2 决策权威与领域权限不是一层

G5 和 G4 必须一起设计，不能分成「先补 if tenant」和「以后再接 PDP」。

- AssetPermission（`asset_permission` 的 VIEW / EDIT / MAINTAIN）是 A 的领域权限数据。它回答这个主体在这个资产上被授予过什么等级。
- SEC PDP 是跨域决策权威（基线 Authorization `authorization/1.0`，Owner 为 B）。它回答这一次、这个主体、这个租户、这个已注册 Action，现在是否允许。
- PEP 在资产写读点调用 PDP，失败关闭。本地 `asset-local-scope-guard-v1` 可以继续产生拒绝审计，但不能冒充 Decision。
- ShareGrant 今天的只读动作（`ast.version.read`、`ast.content.read`）不得继承为草稿编辑、冻结或发布。跨租户写默认拒绝，即使存在读授权。
- 只修目录 `GET /api/v1/assets` 不够。控制台 `useStudio` 读的是草稿列表。子资源、替换进来的 ID、关联 ID、分页和批量都在同一条封闭要求里。

G6 依赖 G5 的动作名：消费的是某一次 Approval，绑定的 Action 必须已经是注册过的受保护动作。G6 不依赖「ID 非空」。消费字段至少是 Approval ID、Tenant、Action、Resource、AssetVersion、Digest、Approver、Status，并处理过期、撤销、重复消费和并发发布。消费状态转换放在 SEC 一侧，A 只保存消费结果的引用。审批通过仍然不等于 Release 已经存在（基线 Approval 契约）。

G4 是 P0 阻断：草稿和评估列表没有租户谓词。这是控制缺口，不是已经证实的数据泄露。本规划没有越权调用证据。

### 1.3 不可变、生命周期和依赖门闩交在同一次冻结上

三件事在「冻结 / 构建 / 发布」相遇，所以契约要一起冻结，实现却不能互相绕开：

- G3：已冻结内容列禁止 UPDATE，正式版本禁止 DELETE。允许受控更新的是投影和治理指针，不是内容。Release Digest 必须能按冻结内容重算并比对。
- G7：生命周期投影、生命周期事件、业务审计在同一事务提交。异步通知走事务 Outbox。`onSend` 不能补写这些事实。旧的冻结、评估、发布路由要迁进这条事务。
- G9：hard 边在写入时就拒绝成环，构建和冻结再查一次。Weak / Derived 不使用 Hard 的拒绝规则。并发的两条边可能各自看起来无环、合在一起成环，所以写边事务要按版本 ID 加锁。
- G8：不增加第四套状态词。构建是 BuildArtifact（及 `asset_artifact` 的 COMPILED 等 kind），不是生命周期枚举值。Release 是 A 的发布对象，引用已冻结版本与 Digest，不是新的生命周期词。停用与归档的语义在 R0 写明，并受 §7 的 Human 未决项约束；在未决关闭前，版本枚举保持现有 `DRAFT / VALIDATED / FROZEN / EVALUATED / APPROVED / PUBLISHED / DEPRECATED`。基线把生命周期词表的替换定为破坏性变更。

G3 先于 G7 的实现：生命周期事务会更新投影列。哪些列自插入后就不可更新，哪些投影列仍可更新，必须先在 R0 列表里冻结，否则 G7 会把内容列误当成可更新列。列权限不能表达「同一列在草稿可写、冻结后不可写」。草稿编辑在 `asset_drafts`。G9 的冻结复查必须放进 G7 的同一事务，而且不能因为写入时已经查过环就省掉这次复查。写入锁盖不住所有长环并发。

### 1.4 运行时证明与运维证明分开

G10 证明的是：隔离 LAB 里 DSH 按 Runtime 契约实际装载并执行，Manifest 的 Digest 与装载观测一致，签名覆盖的内容与本机策略允许追加的内容边界清楚。节点在签名之后追加的安全关闭项（现有 `dshSecurityPatch`）不得被说成已签进 Release。

G11 证明的是：资产库与 Artifact 能按同一时点备份，恢复后 Digest 仍对得上，失败有告警。它不代替装载执行，装载执行也不代替备份。

G10 的证据任务要等 G3 的 Digest 稳定、G7 的发布事实原子化、G6 的审批真被消费。否则对账的是一份还不可信的 Release。G10 的边界说明可以与 R1–R3 的编码并行。G11 的恢复演练要等权威写入已经单源，否则演练会备份两套事实。

G12（Studio 收敛）不挡住安全修复。未挂载的第二套页面不是租户洞本身。但收敛应发生在草稿 API 已经封闭之后，避免留下仍调用旧路径的页面。它是 P2。

### 1.5 阶段顺序

| 阶段 | 关闭的差距 | 为什么在这个位置 |
| --- | --- | --- |
| R0 | 冻结 G2/G4/G5/G6 的契约，并写明 G3/G7/G8/G9 的共同规则 | 阶段状态 ACCEPTED（`AC-M0-DECISION-2026-12-10`，§9）。没有契约就改代码，会把局部实现再写成一套事实。接受不等于已经改代码 |
| R1 | G4、G5、G6 | P0 阻断。R0 已接受，但本 PR 不派工。规划合入后仅 R1-01、R1-02 可转 READY，二者可以并行。R1-03、R1-04 继续 BLOCKED，受 §1.6 的 B 线门约束，不与 RS-4、RS-5 同时改重叠文件。发布验收仍要把 R1 合在一起看 |
| R2 | G2、G3 | 单源与插入后不可更新。停止旧写入之前要有映射、R2-00 的 INSERT 对齐，以及其后的列保护。REVOKE 不得早于 R2-00 |
| R3 | G7、G8、G9 | 冻结事务同时收生命周期、依赖复查和状态语义。写入锁不代替冻结复查 |
| R4 | G10 | 只证明装载、执行和对账。R4-01、R4-02 与 B 线 node-agent 改动按 §1.6 排序 |
| R5 | G11、G12 | 备份恢复与 Studio 收敛。不和 R4 混成一个「环境任务」 |

R0 设计包已由 `AC-M0-DECISION-2026-12-10` 接受，R0 阶段为 ACCEPTED。本文件仍是规划，不是实现，也不是生产准入。接受之后仍不在本 PR 改产品代码。规划合入主线之后，仅 GAPA-R1-01 与 GAPA-R1-02 可以转为 READY；R1-03、R1-04 及后续 PDP、节点任务继续 BLOCKED，等待 integration、B-1 与 RS。本 PR 不派工。

### 1.6 与 B 线、integration 的排序

QA 在复核时只读核实：`integration/eaagp-20261207` 位于 `e8d5e80`，当时的主线 `feat/eaagp001-ontology-skill` 位于 `cb4c7d0`，两边 diverged（integration ahead 32、behind 143，merge-base `8bc095af`），integration 尚未合入主线。本修订没有重跑这次 compare。实施任何重叠任务之前必须重新核实分支状态。不得把 B-1 写成已经执行或已经成功。

B-1/C1 当时涉及的文件包括 `governance/src/pdp.ts`、`governance/src/route-security.ts`、`governance/src/runtime-identity/pep.ts`、`governance/src/delivery/session-api.ts`、`node-agent/node-agent.mjs`、`node-agent/session-client.mjs`。

因此：

- GAPA-R1-03、GAPA-R1-04 与 RS-4、RS-5 排序。R1-03 会碰到 PEP、PDP 和路由安全登记；R1-04 的消费转换若进入同一批 B 线文件，适用同一条门。二者都不得与 RS-4、RS-5 同时改这些文件。
- GAPA-R4-01、GAPA-R4-02 与 B 线的 `node-agent.mjs` 改动排序。R4 不在 B-1 窗口里抢节点装载代码。
- 触及上述重叠文件的任务，前置是：integration 已合入当时的当前主线，并且完成差异复核。Human 若给出一份等价的串行顺序，可以代替这次合并，但必须是明确的决定，不能由实施者自行假定。
- RS-4、RS-5、RS-6 不得提前到 B-1 窗口收口、并且 integration 合入主线之前。这条约束写给后续排期，本规划不启动这三项。

## 2. 任务总表

优先级：P0 阻断可信发布或租户边界；P1 闭环证据与恢复；P2 体验收敛。领域列是事实归属，不是已经派到的人。表中的「B 线门」指 §1.6：integration 已合入当时的当前主线并完成差异复核，或 Human 已写出等价串行顺序。它不是已完成的签署。

| Task ID | 阶段 | 领域 | 优先级 | 前置 | 后续 |
| --- | --- | --- | --- | --- | --- |
| GAPA-R0-01 | R0 | A | P0 | 无 | R0-02、R0-03、R0-04、R0-05 |
| GAPA-R0-02 | R0 | A | P0 | R0-01 | R0-06、R2-00、R4-01 |
| GAPA-R0-03 | R0 | B | P0 | R0-01 | R0-06、R1-04 |
| GAPA-R0-04 | R0 | B，A 提供资源清单 | P0 | R0-01 | R0-06、R1-01、R1-02、R1-03 |
| GAPA-R0-05 | R0 | A | P0 | R0-01 | R0-06、R3-01、R3-02、R3-04、R4-01 |
| GAPA-R0-06 | R0 | Human 接受门 | P0 | R0-02、R0-03、R0-04、R0-05 | R1-01、R1-02、R1-03、R1-04、R2-00、R2-01、R2-02、R3-01、R3-02、R3-04 |
| GAPA-R1-01 | R1 | A 调用，B 决策 | P0 | R0-04、R0-06 | R1-05、R5-02 |
| GAPA-R1-02 | R1 | A | P0 | R0-04、R0-06 | R1-05 |
| GAPA-R1-03 | R1 | B 注册，A 接线 | P0 | R0-04、R0-06、B 线门 | R1-05 |
| GAPA-R1-04 | R1 | B | P0 | R0-03、R0-06、B 线门 | R1-05、R4-02 |
| GAPA-R1-05 | R1 | A+B | P0 | R1-01 至 R1-04 | 无编码后续；R4 引用其身份证据 |
| GAPA-R2-01 | R2 | A | P0 | R0-01、R0-06 | R2-03 |
| GAPA-R2-00 | R2 | A | P0 | R0-02、R0-06 | R2-02 |
| GAPA-R2-02 | R2 | A | P0 | R2-00、R0-06 | R2-03、R3-01、R4-02、R5-01 |
| GAPA-R2-03 | R2 | A | P0 | R2-01、R2-02 | R2-04、R5-01 |
| GAPA-R2-04 | R2 | A | P1 | R2-03 | 无 |
| GAPA-R3-01 | R3 | A | P0 | R0-05、R0-06、R2-02 | R3-03、R4-02 |
| GAPA-R3-02 | R3 | A | P0 | R0-05、R0-06 | R3-03 |
| GAPA-R3-03 | R3 | A | P0 | R3-01、R3-02 | 无 |
| GAPA-R3-04 | R3 | A | P1 | R0-05、R0-06 | 无 |
| GAPA-R4-01 | R4 | RUN，A 提供 Manifest 字段 | P1 | R0-02、R0-05、B 线门 | R4-02 |
| GAPA-R4-02 | R4 | RUN | P1 | R4-01、R2-02、R3-01、R1-04、B 线门 | 无 |
| GAPA-R5-01 | R5 | A，RUN 提供装载副本位置 | P1 | R2-02、R2-03 | 无 |
| GAPA-R5-02 | R5 | A | P2 | R1-01 | 无 |

R0（GAPA-R0-01 至 R0-06）的阶段状态是 ACCEPTED，依据 §9 的 `AC-M0-DECISION-2026-12-10`。这不是实现完成，也不是派工。规划合入主线之后，仅 GAPA-R1-01 与 GAPA-R1-02 可以转为 READY。GAPA-R1-03、GAPA-R1-04 及后续 PDP、节点任务保持 BLOCKED，等待 integration、B-1 与 RS。B-1 结果未知。本 PR 不派工。

## 3. 任务说明

每项都给出现有位置、建议的迁移影响、正向与反向验收、证据、回滚、建议实施和独立 Reviewer。建议迁移只描述将要新增的可重放变更，本 PR 不添加 SQL。

### GAPA-R0-01 权威模型与历史 ID 映射方案

- 领域：A。优先级：P0。前置：无。后续：R0-02、R0-03、R0-04、R0-05。
- 现有代码与表：`governance/db/schema.sql` 的 `asset`；`governance/src/assets.ts` 的 `/assets`；`migration-v31.sql` 的 `asset_definition`、`asset_version`；v53 的类型、权限、生命周期事件挂在后一套上。依赖边、`asset_permission`、`share_grant`、`asset_audit_event`、Release / Manifest 引用的是版本 ID 或 Digest。
- 建议的迁移影响：本任务只产出映射规则，不改库。规则需覆盖：旧 `(asset.id, asset.version)` 如何对照到 `asset_definition.id` 与 `asset_version.id`；对不上时标记为未映射，而不是当场生成新权威 ID；依赖、权限、审计、Release 里的旧引用如何查找。禁止 DROP，禁止一次性 UPDATE 重写历史内容或 Digest。
- 正向验收：方案写明权威写入只进入 `asset_definition` / `asset_version`；`/assets` 的兼容读返回权威投影或明确的历史只读行；新的 POST 不再插入独立事实。Knowledge 与 Context 的内部 Provider 契约和外部 Adapter 边界按 ADR-0019 写明：RAGFlow、ContextForge 等外部实现可替换；外部数据模型与 ACL 不是 Asset Model V2，也不是 EAAGP 授权权威；统一 Manifest 不绑定外部 Provider 的表结构。
- 反向验收：方案中不存在 DROP、不存在「全表重写后以新 ID 为权威」的步骤。未映射行不会被静默当成已迁移。方案不把某个外部 Provider 的表或 ACL 写成发布条件。方案不授权顺带修改 Runtime Identity 模式、生产策略、Secret、`AUTHZ_PEP_MODE` 或现网 Gate。
- 证据：映射样例至少覆盖能对上的行、对不上的行、被依赖引用的行、被审计引用的行。本轮 NOT RUN。
- 回滚：文档任务，撤回该方案版本即可。不涉及数据。
- 建议实施：领域 A。独立 Reviewer：领域 B（核对租户与审计引用没有被重编号）。未指派具体的人。设计条款已纳入 `AC-M0-DECISION-2026-12-10` 接受的 R0 设计包；这不是实现签署，也不是具名自然人签署。

### GAPA-R0-02 不可变列与可重放机制

- 领域：A。优先级：P0。前置：R0-01。后续：R0-06、R2-00、R4-01。
- 现有位置：`migration-v38-asset-version-lifecycle.sql` 写明冻结内容触发器没有添加，因为共享迁移器按分号切分，不能携带 PL/pgSQL。`asset_version` 的 `schema`、`deps`、`acl`、`source` 由 `freezeAssetVersion` 在 INSERT 时写入；草稿编辑在 `asset_drafts`，不是更新这些列。`content_digest`、`compiled_digest`、`source_digest`、`asset_type_code`、`type_schema_version` 今天仍会在冻结之后被 UPDATE：`governance/src/context/context-provider-version.ts` 约第 99 行和 `governance/src/knowledge/knowledge-version.ts` 约第 130 行在同一冻结事务里更新；`governance/src/tools/tool-lifecycle.ts` 的 `stampToolAssetMetadata`（约第 83 行）由同文件约第 137 行的 `onSend` 调用，不在冻结事务内，它更新类型列、`compiled_digest` 以及生命周期投影。本轮只读到这些位置，没有重跑冻结。
- 列权限的正确语义：普通 PostgreSQL 的列级 `GRANT` / `REVOKE` 不能表达「草稿可 UPDATE 某一列、冻结后不可 UPDATE 同一列」。它要么允许该角色更新该列的所有行，要么不允许。因此推荐方案不是「冻结后才触发的列权限」。推荐方案是：AssetVersion 的内容列自 INSERT 之后不可 UPDATE。内容列包括 `schema`、`deps`、`acl`、`source`、`content_digest`、`compiled_digest`、`source_digest`、`asset_type_code`、`type_schema_version`。仍允许受控 UPDATE 的是投影和治理指针：`status`、`lifecycle_state`、`lifecycle_state_at`、`eval_status`、`approval_id`、废弃字段、`lifecycle_revision`。实施时再核对列清单。`asset_definition.asset_type_code` 不是版本内容列，不靠这次版本列 REVOKE 来禁止。
- DELETE 取舍：应用角色对 `asset_version` 的 DELETE 按全生命周期 append-only 设计，而不是「只禁止删除已冻结行」。列权限同样不能按行状态生效。本工作树的 `governance/src` 没有 `DELETE FROM asset_version`；仅测试清理有，位于 `governance/test/rs2-sharegrant-actions.test.mjs` 与 `governance/test/p1-knowledge-index-build.test.mjs`。因此收回应用角色的 DELETE 不关掉一条已知的产品删除路径。测试清理必须改用非应用角色。若将来要做保留期物理删除，那是另一个角色和另一次 Human 决定，不把 DELETE 交回请求路径。
- 机制比较：
  - 若 Human 坚持「同一列在冻结前可更新、冻结后不可更新」，只能走迁移器扩展加触发器的独立任务。不得绕过迁移器在生产手工执行。不建议 `CREATE RULE ... DO INSTEAD NOTHING`，那会静默吞掉更新。
  - 列级 `REVOKE UPDATE` 只适用于上面的插入后不可更新语义，而且必须排在 R2-00 之后。在代码扫描证明三条冻结路径不再 UPDATE 受保护列之前，不得实施 REVOKE。
  - 触发器仍要能拒绝内容 UPDATE 和版本 DELETE，但当前迁移器放不进函数体。扩展迁移器是单独任务，失败可重放，不使用分号敏感的匿名块。
- 建议：默认走「INSERT 后不可 UPDATE」加应用角色 `REVOKE`。触发器只在 Human 选择条件语义时，作为迁移器扩展之后的任务。Release 验收仍包含按冻结内容重算 Digest。
- 正向验收：每一列标成「INSERT 后不可 UPDATE」或「允许受控更新」。DELETE 标成应用角色在全生命周期不可执行。方案写明 R2-00 是 REVOKE 的前置。
- 反向验收：方案里不再出现「列权限只在冻结后生效」。内容列不出现在可更新名单里。方案不要求操作员在生产会话里执行未入库的 SQL，也不使用静默吞更新的 RULE。
- 证据：列清单、三条冻结路径的当前 UPDATE 位置、以及 `governance/src` 无版本 DELETE 的扫描范围。本轮不对数据库执行，NOT RUN。
- 回滚：文档任务。
- 建议实施：领域 A。独立 Reviewer：领域 RUN（核对 Digest 重算是否足以支撑装载拒绝）。未指派具体的人。设计条款已纳入 `AC-M0-DECISION-2026-12-10` 接受的 R0 设计包；这不是实现签署，也不是具名自然人签署。

### GAPA-R0-03 SEC 消费状态机

- 领域：B。优先级：P0。前置：R0-01。后续：R0-06、R1-04。
- 现有位置：`governance/src/asset-lifecycle.ts` 在目标为 `APPROVED` 或类型要求审批时，只检查 `approvalId` 非空并写入 `asset_version.approval_id`。`governance/src/sec-approvals.ts` 已有审批路由。二者没有消费核销。
- 契约：消费必须同时绑定 Approval ID、Tenant、Action、Resource、AssetVersion、Digest、Approver、Status。过期、已撤销、主体不符、租户不符、动作不符、资源不符、版本或 Digest 不符，都拒绝。重复消费同一版本与同一 Digest 返回第一次的消费结果。同一审批被另一个 Digest 或另一个版本并发消费时，只有一个成功。优先在 SEC 侧做显式状态转换，例如已批准且未过期、未撤销、未被消费，才可变为已消费；A 不自行把审批号标成已用。
- 建议的迁移影响：若现有审批表没有消费状态列，后续用可空列追加，不改历史审批正文。本任务不写迁移。
- 正向验收：状态图覆盖批准、消费、过期、撤销、重复消费、并发消费。
- 反向验收：不存在「非空字符串即视为批准」的分支。审批通过不被写成 Release 已存在。
- 证据：状态图和一次并发消费的预期结果表。实现测试在 R1-04，本轮 NOT RUN。
- 回滚：文档任务。
- 建议实施：领域 B。独立 Reviewer：领域 A（核对消费对象是 A 的版本与 Digest）。未指派具体的人。设计条款已纳入 `AC-M0-DECISION-2026-12-10` 接受的 R0 设计包；这不是实现签署，也不是具名自然人签署。

### GAPA-R0-04 PEP、租户与 ShareGrant 资源清单

- 领域：B 定决策语义，A 列出资产子资源。优先级：P0。前置：R0-01。后续：R0-06、R1-01、R1-02、R1-03。
- 现有位置：身份门在 `global-runtime-auth.ts`；目录过滤在 `assets/catalog-service.ts`；ShareGrant 在 `assets/access.ts`；AssetPermission 在 `asset-permission.ts`；本地守卫在 `assets/audit-service.ts`。无租户谓词的路径包括 `asset-production.ts` 的草稿 GET/POST、`GET /api/v1/asset-evaluation-runs`、`GET /api/v1/evaluation-runs`。控制台 `useStudio.ts` 调用草稿列表。旧 `/assets` 无租户列检查。
- 清单至少覆盖：草稿的读、创建、更新、冻结；评估列表与单条评估；Studio 草稿及其子资源（夹具、依赖、校验）；依赖边；变体；Manifest 读；批量与分页游标；路径中的资产 ID 被换成另一租户 ID；正文里的 `base_version_id`、目标版本 ID 等关联 ID 属于另一租户。
- 规则：PEP 失败关闭。AssetPermission 只作为 PDP 的输入数据，不是 Decision。ShareGrant 的读动作不授予编辑、冻结、发布。跨租户写默认拒绝。同租户允许与跨租户拒绝都要有验收，不能只做拒绝。
- 正向验收：清单中的每一条都有动作名、租户规则和失败时的对外形态（不泄露对象存在性的路径保持 404）。
- 反向验收：没有「先上线租户相等判断、PDP 以后再接」的临时放行。未注册的受保护动作保持失败关闭。
- 证据：资源矩阵。本轮不发请求，NOT RUN。
- 回滚：文档任务。
- 建议实施：领域 A 出矩阵，领域 B 定动作与 Decision。独立 Reviewer：不参与写矩阵的另一方。未指派具体的人。设计条款已纳入 `AC-M0-DECISION-2026-12-10` 接受的 R0 设计包；这不是实现签署，也不是具名自然人签署。

### GAPA-R0-05 生命周期、依赖边和停用/归档语义

- 领域：A。优先级：P0。前置：R0-01。后续：R0-06、R3-01、R3-02、R3-04、R4-01。
- 现有位置：`asset-lifecycle.ts` 的七个状态与 `onSend` 观察器；显式 `POST /api/v1/asset-versions/:versionId/lifecycle` 已在事务内写事件。`dependency-service.ts` 对 hard 环只给 `cycleWarning` 仍插入边。`role-closure-service.ts` 对 hard 环返回 422。Build 在 `build_artifact`、`asset_artifact` 和工具构建路由，不在生命周期枚举里。
- 语义：
  - 版本生命周期只用现有七词。不新增 BUILD、SUSPENDED、ARCHIVED 枚举。
  - 构建是 BuildArtifact。Release 是发布对象，引用已冻结版本与 Digest。`PUBLISHED` 是版本投影，不是第二个 Release 模型。
  - 停用在未决项关闭前映射为单向 `DEPRECATED`：停止新的生产引用，不改历史 TaskRun 所指向的版本。可逆停用不开新状态。
  - 归档不进入版本枚举。若将来要做目录可见性，另需 ADR，且不得替换生命周期词表。
  - 生命周期投影、生命周期事件、业务审计同一事务。通知用 Outbox。旧路由迁入该事务，观察器退休。
  - hard 边写入即拒绝成环；构建与冻结再拒绝一次。Weak 与 Derived 可以记录，但不按 Hard 规则阻断，也不把它们算进 Hard 环。
- 正向验收：一份语义说明能让实现者指出构建、发布、停用分别落在哪个现有对象上。
- 反向验收：说明里没有第四套状态词，也没有「onSend 成功后再补事件」的稳态设计。
- 证据：状态与对象对照表。本轮 NOT RUN。
- 回滚：文档任务。
- 建议实施：领域 A。独立 Reviewer：领域 C（确认 A 没有把 Grant 或 Assignment 写进生产链）。未指派具体的人。设计条款已纳入 `AC-M0-DECISION-2026-12-10` 接受的 R0 设计包；这不是实现签署，也不是具名自然人签署。

### GAPA-R0-06 设计包接受门

- 领域：Human 接受。优先级：P0。前置：R0-02、R0-03、R0-04、R0-05。后续：R1 与 R2 的实现。阶段状态：ACCEPTED。
- 接受记录：`AC-M0-DECISION-2026-12-10`（§9，并见 `review-addendum.md` §5）。决策人：Owner（Home Chat item 30 event e528）。日期：2026-12-10。该事件明确接受推荐项。这不是 Worker 代签。Owner 对 GAP-A 差距基线的接受，本身也不代替这份设计包接受；设计包接受以该决策 ID 为准。
- 指向的文档版本：本文件 `remediation-plan-v1.md` v1.0 的现行正文，即 GAPA-R0-01、R0-02、R0-03、R0-04、R0-05。这些设计条款相对提交 `b947aa549920df1376903a4cab6b6d3c5e339257` 没有改写。2026-12-10 修订只记入本接受记录。
- 正向验收：已有上述接受记录，并指向这一文档版本。
- 反向验收：在该记录撤回之前，不得再说「没有接受记录」。没有这份记录时，后续任务仍不得以「规划已写」为理由改产品代码。本接受不授权本 PR 派工，也不把 R1-03、R1-04 及后续 PDP、节点任务写成可以开工。
- 证据：`AC-M0-DECISION-2026-12-10`，见 §9 与 `review-addendum.md` §5。R0 阶段为 ACCEPTED。
- 回滚：撤回接受只阻止尚未开始的实现；已经合入的实现按各自任务回滚，不靠删除本文件。
- 建议实施：无编码。独立 Reviewer：不替代 Human。本任务不派工。

### GAPA-R1-01 封闭子资源读写

- 领域：A 在读写点调用，B 产生 Decision。优先级：P0。前置：R0-04、R0-06。后续：R1-05、R5-02。
- 现有代码：上列草稿、评估、Studio、依赖、变体、Manifest、批量与分页。身份门只证明调用者已认证。
- 建议的迁移影响：无表结构要求，除非决策审计需要新的可空列。不删除旧审计。
- 正向验收：矩阵中的每一条同租户合法调用得到该动作允许的结果；关联 ID 属于同一租户。
- 反向验收：跨租户的路径 ID、替换 ID、关联 ID、分页游标和批量成员都被拒绝或对外不可见，并且没有新的有效草稿、评估或冻结。拒绝有审计。不得把结果写成「已发生泄露」。
- 证据：LAB 或集成环境的请求记录，环境标签不是生产。本轮 NOT RUN。
- 回滚：收紧后的拒绝不回退到无租户查询。若同租户合法流量被误拒，向前修复判定条件。不通过恢复旧 SQL 来「回滚」。
- 建议实施：领域 A。独立 Reviewer：领域 B。未签署。

### GAPA-R1-02 ShareGrant 不继承写权限

- 领域：A。优先级：P0。前置：R0-04、R0-06。后续：R1-05。
- 现有代码：`access.ts` 的可共享动作目前是读。草稿创建不检查 Grant，也不检查租户。
- 建议的迁移影响：不改 `share_grant` 的历史行。若要新增写动作，必须显式登记，不能从读动作推导。
- 正向验收：只有读授权的跨租户主体可以读被授权的版本元数据，不能创建草稿、冻结或发布。
- 反向验收：跨租户写，包括带着读授权的写，默认拒绝，且不产生新草稿。
- 证据：读成功与写拒绝的成对记录。本轮 NOT RUN。
- 回滚：同 R1-01，只向前修复误拒，不重新打开跨租户写。
- 建议实施：领域 A。独立 Reviewer：领域 B。未签署。

### GAPA-R1-03 注册动作并让 PEP 失败关闭

- 领域：B 登记动作，A 在资产路径调用。优先级：P0。前置：R0-04、R0-06，以及 §1.6 的 B 线门。与 RS-4、RS-5 串行，不并行改 `pdp.ts`、`route-security.ts`、`runtime-identity/pep.ts`。后续：R1-05。
- 现有代码：资产决策 ID 来自本地守卫；`asset-permission.ts` 写明它不是 PDP。Action Registry 的未登记动作应保持 403，不得为了接上资产路径而放宽默认拒绝。本任务不改变 Runtime Identity 模式、生产策略、Secret、`AUTHZ_PEP_MODE` 或现网 Gate。实施时重新核实 integration 与主线是否仍为 §1.6 的分叉；不得假设 B-1 已成功。
- 建议的迁移影响：动作登记走既有 Registry 生成路径，不手改一份平行名单。
- 正向验收：受保护的资产动作先有注册名，再进入审批或执行；允许与拒绝都带 Decision，而不是只有本地 guard 名。
- 反向验收：未注册动作没有执行，也没有进入审批。AssetPermission 的允许不等于跳过 Decision。
- 证据：注册名与一次允许、一次拒绝的 Decision。本轮 NOT RUN。
- 回滚：新动作可以停止被调用，但不能把默认拒绝改成默认允许。
- 建议实施：领域 B 与领域 A 分头。独立 Reviewer：不编写注册条目的一方。未签署。

### GAPA-R1-04 实现 SEC 消费转换

- 领域：B。优先级：P0。前置：R0-03、R0-06，以及 §1.6 的 B 线门。与 RS-4、RS-5 串行。若实现只改审批表、不改 §1.6 列出的重叠文件，仍要在开工时重新核实并在差异复核里写明未重叠；不得自行把 RS-4 或 RS-5 提前。后续：R1-05、R4-02。
- 现有代码：见 R0-03。A 的发布路径在消费成功之后才写 Release；消费失败不得留下可被下游引用的有效 Release。
- 建议的迁移影响：追加消费状态与消费目标（版本 ID、Digest），可空，可重放。用条件更新保证并发下只有一个消费成功。不改已存在审批的正文。
- 正向验收：匹配 Tenant、Action、Resource、AssetVersion、Digest 且未过期、未撤销的审批可以消费一次；同一键重复消费返回第一次结果。
- 反向验收：过期、撤销、Digest 不符、另一版本并发消费，都不产生第二个有效消费，也不产生 Release。只提交非空 `approvalId` 被拒绝。
- 证据：六种情形的 LAB 记录（成功、重复、冲突载荷、过期、撤销、并发）。本轮 NOT RUN。
- 回滚：停止新的消费转换并暂停受控发布。不把已消费记录改回未消费来「释放」审批；纠正用追加的反向记录。
- 建议实施：领域 B。独立 Reviewer：领域 A。未签署。

### GAPA-R1-05 同租户允许与跨租户拒绝的证据

- 领域：A+B。优先级：P0。前置：R1-01 至 R1-04。后续：无独立编码；R4 只能引用这里的真实身份与策略，不能用本任务代替装载证明。
- 正向验收：同一租户的授权主体完成草稿读、合法编辑和被拒绝的越权动作；跨租户主体在读（无 Grant）、写、冻结、发布上均无新的有效对象。
- 反向验收：只有拒绝用例、没有同租户成功用例，不算通过。mock 身份不算通过。
- 证据：环境标签为 `integration` 或 `lab`。含 Tenant、主体、Decision、以及「没有新的有效对象」的核对。不是生产。本轮 NOT RUN。
- 回滚：证据任务没有数据迁移。发现证据无效则判定不通过，不改生产。
- 建议实施：领域 A 准备资产，领域 B 核对 Decision。独立 Reviewer：领域 RUN 或 C 中未参加准备的一方。未签署。

### GAPA-R2-01 历史 ID 映射落地

- 领域：A。优先级：P0。前置：R0-01、R0-06。后续：R2-03。
- 现有表：`asset` 与 `asset_definition` / `asset_version`。依赖、权限、审计、Release 中的引用。
- 建议的迁移影响：新增一张只追加的对照表（旧 ID、旧版本、权威资产 ID、权威版本 ID、Digest、对照状态）。不 UPDATE 旧内容列，不 DELETE 旧行，不重写审计。对不上的行状态为未映射。
- 正向验收：已对照的样本能从旧 ID 找到权威版本，且 Digest 与对照时的记录一致。
- 反向验收：未映射行不会被新的 Release 引用。没有全表重写作业。
- 证据：对照计数、未映射清单、抽样的依赖和审计引用。在隔离库执行，本轮 NOT RUN。
- 回滚：对照表可停止被读取。不删除它来伪装「从未对照」。权威内容不变。
- 建议实施：领域 A。独立 Reviewer：领域 B（审计链未被改写）。未签署。

### GAPA-R2-00 冻结对齐改为随 INSERT 写入

- 领域：A。优先级：P0。前置：R0-02、R0-06。后续：R2-02。可与 R2-01 并行，不可与 R2-02 并行。
- 现有代码：见 R0-02。Context 与 Knowledge 在 `freezeAssetVersion` 的 INSERT 之后、同一事务内 UPDATE 摘要和类型列。Tool 在 `onSend` 里再次 UPDATE `compiled_digest` 与类型列。
- 改造：`content_digest`、`compiled_digest`、`source_digest`、`asset_type_code`、`type_schema_version` 在 INSERT 之前算好，并随 `asset_version` 的 INSERT 写入，且与冻结在同一事务。Tool 不再在响应发出后用 `stampToolAssetMetadata` 补写这些列。`lifecycle_state` 仍是投影列，它的写入归 R3-01 的生命周期事务，不作为保留内容列 UPDATE 的理由。
- 建议的迁移影响：无新的权限语句。不在本任务 REVOKE。
- 正向验收：三条冻结路径（Context、Knowledge、Tool）成功后，受保护列的值与 INSERT 行一致；事务回滚时没有留下半截版本。
- 反向验收：任一路径在 INSERT 之后仍 UPDATE 受保护列，则本任务不通过，R2-02 不得开始。
- 证据：三条路径的隔离库成功记录，加上对 `governance/src` 冻结事务的代码扫描。本轮 NOT RUN。
- 回滚：恢复旧的 UPDATE 对齐会重新挡住 R2-02。回滚本任务时必须同时确认 R2-02 的 REVOKE 尚未执行。已冻结版本的内容不改写。
- 建议实施：领域 A。独立 Reviewer：领域 B。未签署。

### GAPA-R2-02 冻结内容的数据库保证

- 领域：A。优先级：P0。前置：R2-00、R0-06。后续：R2-03、R3-01、R4-02、R5-01。R2-00 的代码扫描未通过时，本任务不得实施。
- 现有机制缺口：v38 无触发器。服务层约定不能挡住直接 SQL。列权限不能按冻结状态生效。
- 建议的迁移影响：在 R2-00 完成之后，用现有迁移器执行可重放的权限变更：应用角色不能 UPDATE R0-02 列出的内容列（对所有版本行，而不是只对已冻结行），不能 DELETE `asset_version`。投影列仍可 UPDATE。不在本阶段塞入 PL/pgSQL，不创建静默吞更新的 RULE。条件语义若被 HD-3 选中，本任务改为等待迁移器扩展和触发器任务，而不是提前 REVOKE。
- 正向验收：R2-00 的代码扫描证明冻结事务不再 UPDATE 受保护列；Context、Knowledge、Tool 三条冻结路径在 REVOKE 之后仍能成功，且摘要在 INSERT 时已经正确。应用角色对内容列的 UPDATE 失败，对版本行的 DELETE 失败，对投影列的 UPDATE 仍成功。重算 Digest 与原 Digest 一致。内容列保护没有生效时，不得留下可被下游引用的有效 Release。
- 反向验收：用应用角色仍能改 `schema` 或删版本行，则不通过。只证明「已冻结行不能改」、却仍能改刚插入的行，也不通过，因为 REVOKE 做不到这种区分。用超级用户在演练之外改内容，不算产品通过。
- 证据：代码扫描结果、三条冻结路径的成功记录、应用角色失败语句、Digest 比较。隔离库。本轮 NOT RUN，也不对生产执行。
- 回滚：恢复应用角色的 UPDATE 或 DELETE 会重新打开全部版本行，不只是草稿。这是高风险迁移，必须另有 Human 决定。默认不回滚。误伤的投影更新向前修名单，不把内容列加回可更新名单。若 R2-00 尚未完成，禁止用本任务的 REVOKE 充当临时保护。
- 建议实施：领域 A。独立 Reviewer：领域 B。未签署。

### GAPA-R2-03 停止旧路径产生新事实

- 领域：A。优先级：P0。前置：R2-01、R2-02。后续：R2-04、R5-01。
- 现有代码：`registerAssets` 仍 `INSERT INTO asset`。
- 建议的迁移影响：无破坏性迁移。写路径改为拒绝或转为向权威表写入，并在响应中带权威 ID。旧表不再接受新的 INSERT/UPDATE。读路径在 R2-04 收口之前可以仍读旧行，但必须标明历史来源，且不能把新写入的结果只放在旧表。
- 正向验收：新的创建只在 `asset_definition` / `asset_version` 出现；旧表行数不因这次创建增加。
- 反向验收：兼容开关不得同时向两表插入两套 ID。
- 证据：一次创建的两侧行数。隔离环境。本轮 NOT RUN。
- 回滚：若权威写失败，停止创建。不把旧 INSERT 重新打开作为稳态。事故期间的只读旧路径可以保留。
- 建议实施：领域 A。独立 Reviewer：领域 C（确认没有新的第二套版本被 RolePackage 引用）。未签署。

### GAPA-R2-04 兼容读投影

- 领域：A。优先级：P1。前置：R2-03。后续：无。
- 现有代码：`GET /assets` 直接读 `asset`。
- 建议的迁移影响：不删除旧表。读模型改为权威投影，未映射历史行仍按只读返回并带未映射标记。退出窗口见 §7，未签署前不规定删除日期。
- 正向验收：已映射对象的 `GET /assets` 与权威 GET 的 ID、版本、Digest、租户一致。
- 反向验收：投影路径不能 POST 出新事实；未映射行不能被发布。
- 证据：成对读取记录。本轮 NOT RUN。
- 回滚：读路径可以暂时回到「只读旧行」，条件是写路径仍关闭。不得恢复双写。
- 建议实施：领域 A。独立 Reviewer：领域 B。未签署。

### GAPA-R3-01 生命周期事实原子化并迁离 onSend

- 领域：A。优先级：P0。前置：R0-05、R0-06、R2-02。后续：R3-03、R4-02。
- 现有代码：显式生命周期 API 已有事务；冻结、评估、发布的既有路由靠 `onSend` 补 `asset_lifecycle_event` 和审计。
- 建议的迁移影响：增加 Outbox 表（可重放、只追加）。业务事务写入投影、生命周期事件、业务审计和 Outbox 行。通知进程只读 Outbox。不把内容列加入可更新名单。
- 正向验收：冻结或发布成功时，投影、事件、审计要么都在，要么都不在。进程在响应发出前崩溃不会留下「已冻结但无事件」。
- 反向验收：关闭 Outbox 消费者不会丢失已提交事实；事实不靠下一次 `onSend` 补齐。
- 证据：提交成功、中途回滚、通知进程停止三种记录。隔离库。本轮 NOT RUN。
- 回滚：新的写路径可停止服务并暂停发布。不把 `onSend` 补写恢复成稳态。已写出的事件不删除。
- 建议实施：领域 A。独立 Reviewer：领域 B（审计与业务事实同事务，且审计不被改写）。未签署。

### GAPA-R3-02 Hard 边写入阻断与锁

- 领域：A。优先级：P0。前置：R0-05、R0-06。后续：R3-03。
- 现有代码：`dependency-service.ts` 插入 hard 边后只返回 `cycleWarning`。闭包服务另有 `CLOSURE_CYCLE`。
- 建议的迁移影响：不改历史边的类型。新的写入在同一事务内按版本 ID 排序锁定相关版本行，计算环，hard 环则回滚插入。Weak 与 Derived 不走这个拒绝。按两端点排序的锁可以挡住 A→B 与 B→A 这种两条边，但不能保证所有长环并发都只靠这对锁闭合。例如三条边同时写入并围成一环时，只锁本条边的两个端点，锁集合互不包含，仍可能都提交。因此本任务还要有多边并发用例；写得再严也不能代替 R3-03。
- 正向验收：无环的 hard 边可以写入；有环的 hard 边没有留下行。两端点对向并发和至少一组多边并发都按上面的结果结束。
- 反向验收：响应里的警告加一条仍然存在的 hard 环，不算通过。Weak 边不因 Hard 规则被拒。只做了 A→B 与 B→A、没有多边并发用例，不算本任务通过。
- 证据：顺序成环、两端点并发、多边并发的隔离库记录。本轮 NOT RUN。
- 回滚：拒绝逻辑只向前收紧。不恢复「先插入再警告」。误拒的无环边向前修判定。
- 建议实施：领域 A。独立 Reviewer：领域 RUN。未签署。

### GAPA-R3-03 构建与冻结再次阻断 Hard 环

- 领域：A。优先级：P0。前置：R3-01、R3-02。后续：无。
- 目的：写入阻断之后，冻结或构建事务内再查一次。这是最终兜底，不能因为 R3-02 已经做了写入检查就省略。它挡住锁范围之外的历史边、写入任务尚未上线时留下的环，以及写入锁没有覆盖的长环并发。
- 建议的迁移影响：无新表。检查放在 R3-01 的冻结事务里，失败则整个事务回滚，不写生命周期事件。
- 正向验收：含 hard 环的版本不能冻结、不能构建成功。
- 反向验收：只在闭包 API 返回 422、冻结路由仍成功，不算通过。R3-02 已拒绝写入环，也不能据此跳过冻结复查。Weak / Derived 环不按 Hard 阻断，除非 R0-05 已把某条边定为 hard。
- 证据：冻结失败且无新事件的记录。本轮 NOT RUN。
- 回滚：同 R3-01，不单独关掉复查而保留冻结。
- 建议实施：领域 A。独立 Reviewer：领域 B。未签署。

### GAPA-R3-04 停用与归档语义落地

- 领域：A。优先级：P1。前置：R0-05、R0-06。后续：无。可与 R3-01、R3-02 并行，但不得改版本枚举。
- 现有代码：`DEPRECATED` 无出边。没有资产归档状态。`role_definition` 的 `ARCHIVED` 不是资产版本状态。
- 建议的迁移影响：无新枚举、无新状态列，直到 §7 的 Human 决定关闭。实现限于把「停用」显示和 API 指到 `DEPRECATED`，并保证废弃版本不能被新的 Release 引用。历史引用保留。
- 正向验收：废弃版本拒绝新的生产引用；已有历史引用的 Digest 不变。
- 反向验收：响应或数据库中不出现新的生命周期词。归档请求在未决关闭前失败关闭，而不是写入一个新状态。
- 证据：废弃前后的引用尝试。本轮 NOT RUN。
- 回滚：不删除已有 `DEPRECATED` 事件。错误映射向前改正文案或拒绝条件。
- 建议实施：领域 A。独立 Reviewer：领域 C。未签署。

### GAPA-R4-01 签名内容与本机追加边界

- 领域：RUN 写装载边界，A 确认 Manifest 字段。优先级：P1。前置：R0-02、R0-05，以及 §1.6 的 B 线门。不与 B 线同时改 `node-agent.mjs`。可与不重叠的 R1–R3 编码并行，不可与 RS-4、RS-5、RS-6 抢在 B-1 窗口收口和 integration 合主线之前。后续：R4-02。
- 现有代码：`asset-production.ts` 签发 `release_manifest` 并验签；`node-agent.mjs` 的 `artifactPayload` 取 `dependency_manifest`，`dshSecurityPatch` 在签名之后追加本机关闭项。
- 边界：签名覆盖的 Manifest 字段清单固定；本机策略可以追加的只有明确列出的安全关闭项，且追加不得改变已签 Digest 所覆盖的资产版本集合。追加项不写回 A 的 Release，也不被说成已签名。
- 正向验收：验签失败或 Digest 不符时，装载契约要求拒绝。
- 反向验收：本机 patch 不能增删已签的资产条目。不得把「节点本地多关了一个插件」写成 Manifest 已包含该决定。
- 证据：字段清单。装载实验在 R4-02。本轮 NOT RUN。
- 回滚：文档与节点配置收紧。不改已签发 Manifest 的正文。
- 建议实施：领域 RUN。独立 Reviewer：领域 A。未签署。

### GAPA-R4-02 LAB 中的真实装载与执行

- 领域：RUN。优先级：P1。前置：R4-01、R2-02、R3-01、R1-04，以及 §1.6 的 B 线门。不依赖 R5。开工时重新核实 `node-agent.mjs` 与 `session-client.mjs` 上的 B 线差异。后续：无。
- 目的：只证明 DSH 实际装载并执行，且观测到的版本与 Digest 和 Manifest 一致。这不是备份演练，也不是生产准入，也不是完整的 C 闭环。A 只验证消费结果出现，不在本任务写入 Grant 或 Assignment。
- 正向验收：一次 LAB 装载的工具或资产条目与 Manifest 一致；执行回执指向该 Digest；Digest 被篡改的对照装载被拒绝且没有有效执行。
- 反向验收：只生成 `cordis.patch.yml`、只跑单元测试、或只在 mock 中返回成功，都不通过。本机追加的安全项不算 Manifest 对账失败，只要它们没有改变已签条目。
- 证据：环境标签 `lab` 或 `integration`，含 Runtime 身份、Release 引用、Digest 比较、执行回执。本轮 NOT RUN。不在生产执行。
- 回滚：停止使用该 LAB 工件，保留上一份 Digest 仍可验证的工件。不改写已发生的运行记录。
- 建议实施：领域 RUN。独立 Reviewer：领域 A。未签署。

### GAPA-R5-01 资产库与 Artifact 的一致备份和告警

- 领域：A 负责库与 Artifact 的一致点，RUN 只提供装载副本的位置说明。优先级：P1。前置：R2-02、R2-03。不依赖 R4-02。后续：无。
- 现有材料：`deploy/deploy-p1.sh` 与 `deploy/rollback-p1.sh` 是平台发布窗口的文件备份，不是资产目录恢复。知识检索的 Prometheus 文本不是资产冻结失败告警。
- 范围：同一时点的数据库与 Artifact；恢复后重算或比对 Digest；冻结失败、评估失败、租户拒绝可被查询或告警。不包含 DSH 是否真的执行。
- 建议的迁移影响：无业务表重写。告警可以使用现有指标出口追加资产计数，不改冻结语义。
- 正向验收：演练恢复出的版本 Digest 与备份时的记录一致；人为制造的 Digest 不符被演练检查拒绝。
- 反向验收：只备份了应用目录、没有 Artifact，或只备份了 Artifact、没有版本行，都不通过。
- 证据：演练记录，环境不是生产，除非另有准入。本轮 NOT RUN。
- 回滚：演练使用隔离副本。生产备份策略的启用是另一次决定。演练失败不通过删除备份来掩盖。
- 建议实施：领域 A。独立 Reviewer：领域 RUN。未签署。

### GAPA-R5-02 Studio 收敛到一套页面

- 领域：A。优先级：P2。前置：R1-01。后续：无。
- 现有代码：`PlatformPage.tsx` 挂载 `SkillWorkspace` 与 `OntologyWorkspace`。`components/studios/skill/SkillStudio.tsx` 与 `components/studios/ontology/OntologyStudio.tsx` 未被该页引用。其余 Studio 已由平台页转到 `components/studios` 或对应 Page。
- 建议的迁移影响：无数据库变更。收敛方式是保留已挂载、调用已封闭 API 的那一套，未挂载的一套删除引用或明确不再作为入口。不在本任务改租户逻辑。
- 正向验收：每一类 Studio 只有一个导航入口，并且该入口调用 R1 已封闭的 API。
- 反向验收：不把未走查的页面标成 S3 或 S4。固定夹具仍不得称为生产连接成功。
- 证据：路由与网络调用对照。浏览器走查在该任务执行时进行，本轮 NOT RUN。
- 回滚：控制台可以回到上一版前端。不恢复一个仍调用无租户草稿 API 的入口。
- 建议实施：领域 A。独立 Reviewer：领域 C 或未改这些页面的 Reviewer。未签署。

## 4. 依赖图与并行

```mermaid
flowchart TD
  R001[R0-01 权威与映射]
  R002[R0-02 不可变列]
  R003[R0-03 SEC 消费]
  R004[R0-04 PEP 与租户]
  R005[R0-05 生命周期与依赖语义]
  R006[R0-06 Human 接受门]
  R101[R1-01 子资源]
  R102[R1-02 ShareGrant]
  R103[R1-03 PEP]
  R104[R1-04 消费实现]
  R105[R1-05 证据]
  R201[R2-01 映射表]
  R200[R2-00 INSERT 对齐]
  R202[R2-02 列保护]
  R203[R2-03 停止旧写]
  R204[R2-04 兼容读]
  R301[R3-01 事务与 Outbox]
  R302[R3-02 Hard 写入锁]
  R303[R3-03 冻结再阻断]
  R304[R3-04 停用语义]
  R401[R4-01 签名边界]
  R402[R4-02 装载执行]
  R501[R5-01 备份恢复]
  R502[R5-02 Studio]
  R001 --> R002
  R001 --> R003
  R001 --> R004
  R001 --> R005
  R002 --> R006
  R003 --> R006
  R004 --> R006
  R005 --> R006
  R006 --> R101
  R006 --> R102
  R006 --> R103
  R006 --> R104
  R006 --> R201
  R006 --> R200
  R002 --> R200
  R200 --> R202
  R006 --> R202
  R006 --> R301
  R006 --> R302
  R006 --> R304
  R004 --> R101
  R004 --> R102
  R004 --> R103
  R003 --> R104
  R101 --> R105
  R102 --> R105
  R103 --> R105
  R104 --> R105
  R201 --> R203
  R202 --> R203
  R203 --> R204
  R202 --> R301
  R005 --> R301
  R005 --> R302
  R301 --> R303
  R302 --> R303
  R005 --> R304
  R002 --> R401
  R005 --> R401
  R401 --> R402
  R202 --> R402
  R301 --> R402
  R104 --> R402
  R202 --> R501
  R203 --> R501
  R101 --> R502
```

上图画出任务表中的直接前置，包括 R0-06 的全部前置边（R0-02、R0-03、R0-04、R0-05）和全部直接后续边（R1-01、R1-02、R1-03、R1-04、R2-00、R2-01、R2-02、R3-01、R3-02、R3-04）。没有为了简图省掉这些边。B 线门是 R1-03、R1-04、R4-01、R4-02 的前置，但不画成 R0 节点，避免把它误写成已经接受的设计门。R2-03、R2-04、R3-03、R4-02、R5 只经它们表中的直接前置到达，不再另画一条来自 R0-06 的边。

R0-01 完成之后，R0-02、R0-03、R0-04、R0-05 可以并行。它们都只产出契约，不改同一段产品代码。

R0-06 之后可以并行的实现：

- R1-01 与 R1-02 可以彼此并行。R1-03 与 R1-04 在各自的 B 线门满足后可以彼此并行，并与 R1-01、R1-02 并行，但不得与 RS-4、RS-5 同时改 §1.6 的重叠文件。四项仍共用 R0-04 的动作名。
- R2-01 与 R2-00 可以并行。R2-02 必须等 R2-00 的代码扫描通过，不能与 R2-00 并行。
- R3-02 可与 R1、R2-00、R2-01 并行。R3-04 可与 R3-01、R3-02 并行。
- R4-01 在 R0-02、R0-05 和 B 线门之后即可进行，不必等 R1 的非重叠编码结束。它不与 B 线的 `node-agent.mjs` 改动并行。
- R5-01 的演练设计可以先写，执行必须等 R2-02 与 R2-03。

不可并行：

- R0-06 不能和它的前置设计并行完成。接受记录是 `AC-M0-DECISION-2026-12-10`。没有该记录时，后续任务不得以「规划已写」为理由改产品代码。该记录不在本 PR 启动产品改动。规划合入后只有 R1-01 与 R1-02 可转 READY。R1-03、R1-04 以及要改 PDP 或节点的任务仍被 §1.6 的 B 线门挡住。
- R2-02 不能早于 R2-00。先 REVOKE、后改冻结事务，会把今天仍要 UPDATE 的摘要列写坏，三条冻结路径无法成功。
- R2-03 不能早于 R2-01 和 R2-02。先停旧写、后补映射，未映射引用会无处可查；先停旧写、后做列保护，新的版本行仍可被直接改写。
- R1-03、R1-04、R4-01、R4-02 不能早于 §1.6 的 B 线门，也不能把 RS-4、RS-5、RS-6 排到 B-1 窗口收口且 integration 合入主线之前。实施时重新核实分支，不沿用复核当时的 ahead/behind 数字当作现状。
- R3-01 不能早于 R2-02。否则事务会更新一份尚未划定的列集合。
- R3-03 不能早于 R3-01 和 R3-02。复查必须在冻结事务内，写入阻断也必须已经存在。
- R1-05 不能早于 R1 的四项实现。
- R4-02 不能早于可信 Release（列保护、原子发布、真实消费）和 R4-01。它不与 R5 串成一条链。
- R5-02 不能早于 R1-01。不把仍调用无租户草稿 API 的页面留成正式入口。
- 任一实现任务都不得与「直接 DROP 旧表」或「生产上手工执行迁移」并行，因为这两件事不在计划内。

## 5. 分阶段回滚

| 阶段 | 回滚口径 |
| --- | --- |
| R0 | 只回滚设计文档版本。没有数据。撤回 `AC-M0-DECISION-2026-12-10` 之后，未再接受的设计包不授权编码。 |
| R1 | 安全收紧不回退到无租户查询或「非空审批号即可发布」。误拒向前修。已写的拒绝审计和消费记录只追加纠正，不删除。 |
| R2 | 不 DROP 新表，不 DROP 旧表，不恢复双写。对照表可以停止被读。R2-00 可以在 R2-02 尚未执行时回退到旧的 UPDATE 对齐。R2-02 一旦收回应用角色的 UPDATE 和 DELETE，放宽会重新打开全部版本行，不只是未冻结行；默认不放宽，放宽必须另有 Human 决定。 |
| R3 | 不恢复 `onSend` 补写作为稳态。不恢复「hard 环先插入再警告」。已提交的生命周期事件不删除。Outbox 未发送的行保留到另一次投递，不作为回滚时丢弃的理由。 |
| R4 | 停止装载有问题的工件，保留上一份 Digest 仍可验证的工件。不改写已发生的运行证据。本阶段不在生产执行，因此没有生产装载可回滚。 |
| R5 | 备份演练在隔离副本上做。Studio 可以回到上一版前端，但不得重新开放无租户草稿入口。 |

各阶段的技术通过都不等于生产准入。生产仍是 NOT ADMITTED。

## 6. 迁移风险与验证

下列各项涉及历史数据、标识、权限、Release 或生产兼容。它们即使得出技术 PASS，也不能当成准入。

| 风险 | 为什么不能一次性处理 | 验证 |
| --- | --- | --- |
| 历史 ID | 旧 `asset` 与权威版本不是同一主键。依赖、权限、审计、Release 可能只保存其中一种 | 对照表抽样；未映射清单不为空时禁止把这些行放进新 Release |
| 依赖边 | 边的两端若一个是旧 ID、一个是新 ID，环检测会漏 | 映射完成前，冻结复查对未映射端点失败关闭 |
| 权限与 ShareGrant | 读授权若被实现当成写授权，收紧后合法读者仍应能读，写应开始失败 | 成对用例：同一 Grant 的读允许与写拒绝。本轮 NOT RUN |
| 审计 | 审计已写入的不得改写。映射和回滚只能追加 | 回滚演练后原事件哈希仍在 |
| Release 与 Digest | 列权限或内容修复若改写了已冻结内容，已发布 Digest 会失真 | 重算 Digest。不符则该版本不能继续被新任务引用；历史 TaskRun 仍指向当时的版本 |
| 审批消费 | 并发发布可能把一次批准用在两个 Digest 上 | 条件更新只有一个成功。重复同一 Digest 不产生第二个 Release |
| 生产兼容 | 旧客户端仍会调用 `/assets` 与草稿 API | 读兼容保持到退出窗口；写要么转入权威 ID，要么明确失败。不双写 |
| 迁移器 | 触发器和匿名 PL/pgSQL 块不能靠现有按分号切分的迁移器安全落地。列级 REVOKE 也不能按行的冻结状态生效 | 默认先完成 R2-00，再 REVOKE「INSERT 后不可 UPDATE」。条件语义只走迁移器扩展加触发器。不在生产会话里补执行，不用静默吞更新的 RULE |

验证环境沿用基线：真实集成环境或隔离 LAB，真实身份和真实策略。不要求、也不授予在生产执行。生产窗口、备份启用和生产准入仍是独立决定。

## 7. 未决的 Human 决定

HD-6 已由 §9 的 `AC-M0-DECISION-2026-12-10` 接受。其余各行尚未单独关闭。本规划不把 HD-1、HD-2、HD-3、HD-4、HD-5、HD-7 写成已批准。R0 默认设计被接受，不等于这些独立事项全部批准，也不等于生产准入。

| ID | 问题 | 在决定之前怎么做 |
| --- | --- | --- |
| HD-1 | 停用是否就等于单向 `DEPRECATED`；本阶段是否明确不做资产归档状态 | R3-04 不新增状态词。归档请求失败关闭 |
| HD-2 | 旧 `/assets` 兼容读保留到何时 | R2-04 保持只读投影，不规定删除日期，不 DROP |
| HD-3 | 不可变用「内容列自 INSERT 后不可 UPDATE」的列级 REVOKE，还是坚持冻结后才禁止并为此扩展迁移器、使用触发器 | 默认是前者，且 REVOKE 不得早于 R2-00。R0 已接受这一默认，但本行不标成单独关闭。不在生产手工创建触发器，不用静默吞更新的 RULE。应用角色对 `asset_version` 的 DELETE 按全生命周期收回；本工作树产品源码没有这条 DELETE，测试清理改用非应用角色 |
| HD-4 | OI-1 其余受保护操作的全量清单 | 不阻塞已经冻结的受控发布四眼和本阶段 Grant 四眼。未登记的普通内部操作不自动升级为四眼 |
| HD-5 | 生产准入 | 保持 NOT ADMITTED。本规划的任何 PASS 都不改变它 |
| HD-6 | R0-06 设计包是否接受 | 已接受。记录为 `AC-M0-DECISION-2026-12-10`（Owner，Home Chat item 30 event e528，2026-12-10，§9），指向本文件 v1.0 的 R0-01 至 R0-05。R0 标 ACCEPTED。这不单独关闭 HD-1、HD-2、HD-3、HD-4、HD-5、HD-7，不构成生产准入，也不在本 PR 派工。规划合入后仅 R1-01、R1-02 可转 READY；R1-03、R1-04 及后续 PDP、节点任务继续 BLOCKED |
| HD-7 | 重叠文件是等 integration 合入当前主线并完成差异复核，还是由 Human 另给等价串行顺序 | 未决定前，R1-03、R1-04、R4-01、R4-02 不改 §1.6 的重叠文件。不假定 B-1 已执行或成功。RS-4、RS-5、RS-6 不提前 |

## 8. 本轮没有做的事

- 没有修改 `governance/`、`console/`、`node-agent/`、`deploy/` 或任何迁移 SQL、配置、门禁和部署文件。
- 没有连接生产，没有执行迁移，没有 DROP，没有 force-push，没有 amend。
- 没有重跑资产测试、依赖测试、节点 DSH 测试，也没有发越权请求。这些都是 NOT RUN。
- 没有新的浏览器走查或装载回执。
- 没有声称租户缺口已经造成数据泄露。
- R0 设计包的接受记录是 §9 的 `AC-M0-DECISION-2026-12-10`，决策人是 Owner（Home Chat item 30 event e528）。这不是具名自然人签署，也不是 Worker 代签。R1 及以后的实现任务仍没有具名 Human 签署。本 PR 不派工。
- 没有把 HD-1、HD-2、HD-3、HD-4、HD-5、HD-7 标成单独关闭。没有把 B-1 写成已知结果。没有修改 PR #38 的冻结基线。
- 没有重跑 integration 与主线的 ahead/behind。§1.6 记录的是 QA 复核当时的只读结果，实施时必须重新核实。
- 没有重跑 Context、Knowledge、Tool 的冻结路径。这三条路径的成功证据留给 R2-00 与 R2-02，本轮 NOT RUN。

## 9. 决策记录 AC-M0-DECISION-2026-12-10

- ID：`AC-M0-DECISION-2026-12-10`
- 决策人：Owner（Home Chat item 30 event e528）
- 日期：2026-12-10
- 性质：该事件明确接受下列推荐项。本记录只是写入。这不是 Worker 代签，也不编造自然人姓名。
- 指向的文档版本：本文件 `remediation-plan-v1.md` v1.0 的现行 R0 设计条款（GAPA-R0-01 至 R0-05）。这些条款相对提交 `b947aa549920df1376903a4cab6b6d3c5e339257` 没有改写。2026-12-10 修订只追加本接受记录。同一 ID 同时写在 `.tasks/in-progress/GAP-A/review-addendum.md` §5。两处是同一份记录。

Owner 接受的 A 设计包是 GAPA-R0-06，以及 R0-01 至 R0-05：

- `asset_definition` / `asset_version` 是唯一权威。
- 旧 `asset` 走映射和兼容退出。不 DROP，不双写。
- AssetPermission 不代替 PDP。
- ShareGrant 的读不继承写。
- SEC 核销绑定 Tenant、Action、Resource、Version、Digest。
- 内容列默认自 INSERT 后不可 UPDATE，且 R2-00 先于 REVOKE。
- BuildArtifact 不是新的生命周期状态。Release 是独立对象。
- Hard 环在写入时阻断，并在构建与冻结时再阻断一次。
- Provider 的外部模型与 ACL 不作权威。

同一决定同时接受：

- Context 纳入六类。
- Connector 保留为交付通道。
- 基线名单若要变更，另走 ADR。本 PR 不修改 PR #38 已冻结的基线正文。

阶段：

- R0 阶段标 ACCEPTED。
- 本 PR 不派工，不改产品代码。
- 规划合入之后，仅 GAPA-R1-01 与 GAPA-R1-02 可以转为 READY。
- GAPA-R1-03、GAPA-R1-04 以及后续 PDP、节点任务继续 BLOCKED，等待 integration、B-1 与 RS。B-1 结果未知。

本决定不改变的边界：

- GAP-A 八维评级不改。没有 S4，没有 S5。
- HD-1、HD-2、HD-3、HD-4、HD-5、HD-7 不写成已经单独关闭。R0 默认设计被接受，不等于这些独立事项全部批准。
- 生产仍是 NOT ADMITTED。
- 相关测试仍是 NOT RUN。
