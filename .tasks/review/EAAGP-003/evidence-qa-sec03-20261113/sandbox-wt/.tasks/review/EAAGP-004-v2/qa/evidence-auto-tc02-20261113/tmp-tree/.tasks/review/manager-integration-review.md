# 第一批详细设计 Manager 跨域集成审查记录

- 日期：2026-11-06
- 范围：EAAGP-001／002／003 Architect 设计包回收与跨域契约初审
- 基线：`22c4d79509de3bc2268f8c74bb01fdda362d24a5`
- 当前结论：**三项任务进入 REVIEW；跨域草案已登记，未通过独立 QA、Manager 集成验收或 Human 目标设计验收**
- 代码测试／动态复验：`NOT RUN`
- ADR 状态：全部 `proposed`，正式编号均待 Manager 在评审后分配

## 1. 回收清单

| 任务 | 标准交付 | 需求覆盖 | Manager 已读取的主要材料 | 当前状态 |
|---|---:|---:|---|---|
| EAAGP-001 数字资产中心 | 7 份 | REQ-AST 9/9 | [现状矩阵](./EAAGP-001/current-state-matrix.md)、[ADR／契约草案](./EAAGP-001/adr-contract-drafts.md)、[完成报告](./EAAGP-001/task-completion-report.md) | REVIEW |
| EAAGP-002 岗位和发布中心 | 8 份 | REQ-RBR 8/8 | [现状矩阵](./EAAGP-002/current-state-matrix.md)、[ADR／契约草案](./EAAGP-002/adr-contract-drafts.md)、[完成报告](./EAAGP-002/task-completion-report.md) | REVIEW |
| EAAGP-003 权限与审计 | 8 份 | REQ-SEC 9/9 | [现状矩阵](./EAAGP-003/current-state-matrix.md)、[权限矩阵](./EAAGP-003/permission-matrix.md)、[ADR／契约草案](./EAAGP-003/adr-contract-drafts.md)、[完成报告](./EAAGP-003/task-completion-report.md) | REVIEW |

三份完成报告均明确：本轮为静态代码／测试源码／文档复核；测试源码和历史归档不作为本轮测试通过证据。代码测试、Migration 实跑、浏览器、真实节点、企业微信、企业 CA 和生产验收均未执行。

EAAGP-003 首轮曾将两份文档写入未授权的 `docs/architecture/`。Manager 已要求原 Architect 实例修正为任务目录内八份标准交付，并确认两份越界文件已删除；主工作区未接收这两份越界文件。

### 1.1 Human 可验证性反馈与补充交付

Human 指出原交付缺少可直接走查的时序、界面预览、核心场景脚本和可机读数据结构。Manager 复核确认：原先只检查文件存在、需求编号和链接，不能证明设计可验证，该验收深度不足。

| 任务 | 统一验证入口 | 数据检查 | 核心场景实际执行 | 证据上限 |
|---|---|---:|---:|---|
| EAAGP-001 | [verification-guide](./EAAGP-001/verification-guide.md) | 4/4 PASS | 8/8 PASS | DESIGN-E0 |
| EAAGP-002 | [verification-guide](./EAAGP-002/verification-guide.md) | 4/4 PASS | 9/9 PASS | DESIGN-E0 |
| EAAGP-003 | [verification-guide](./EAAGP-003/verification-guide.md) | 4/4 PASS | 9/9 PASS | DESIGN-E0 |

每个任务现有时序图、JSON Schema、语义一致示例、静态界面预览、场景脚本和实际报告。统一执行命令为 `python .tasks/review/validation/run_validation.py --domain all`。语义检查曾实际发现 EAAGP-003 审批 payload 更新后审计 eventHash 未同步的问题，修正后重跑通过；该失败和修复过程证明脚本包含真实断言，而非固定输出。

以上结果仅证明目标契约参考模型的内部一致性。生产源码、DB／Migration、API、浏览器、真实节点、企业外部系统、独立 QA 和 Human 验收仍全部为 NOT RUN。

## 2. 已对齐的架构方向

1. **不可变与精确版本**：AST 的 AssetVersion／DependencyClosure、RBR 的 RolePackage／ArtifactManifest 均要求内容不可变、精确版本和可重放 digest。
2. **默认拒绝与实际 PEP**：AST 和 RBR 均要求在真实读写位置调用 SEC 的 PDP／PEP；登录、前端按钮、目录可见或查询 tenantId 不能替代对象授权。
3. **完整评估与审批绑定**：RBR 的 evaluationBindingDigest／payloadHash 与 SEC 的 canonical payload／审批／签名 v2 方向一致，参数、范围、Artifact 或策略变化不得静默复用旧审批。
4. **Assignment 权威**：发布受理、审批通过、Desired 下发、Observed 回执和实际 ready 分离；安装或发布命令不能直接写成节点 ready。
5. **回滚边界**：回滚创建新 Release，不原地复活历史对象；旧 RUNNING TaskRun 保持原版本，外部业务补偿独立处理。
6. **渐进 Migration**：采用 expand／backfill／shadow／分域 enforce，异常归属进入 quarantine，不以 default tenant 或静默清理换取迁移成功。
7. **共享文件串行**：`v1.ts`、`asset-production.ts`、`approvals.ts`、`fleet-v1.ts`、共享类型、Console 导航和 Migration 入口由 Manager 统一排序。

以上仅为草案方向一致，不表示对应契约已批准或已实现。

## 3. 必须收口的跨域问题

| ID | 已观察到的差异／依赖 | 评审要求 | 当前处理 |
|---|---|---|---|
| C-01 Action 命名 | AST 草案使用 `asset.consume` 等动作；SEC 草案要求 `<domain>.<noun>.<verb>`，并列出 `asset.content.read`、`role.execute` | 建立唯一 Action 注册表和兼容映射，明确 consume／read／execute 的权限差异；禁止各域自行改义 | OPEN，实施前必须关闭 |
| C-02 Principal／Decision 字段 | AST 请求示例使用 `actor`、`effectiveTenantId`、`decision=allow`；SEC 使用 Principal.kind／tenantIds／selectedTenantId 与 Decision.effect | 以统一 Schema 定义服务端 Principal、资源租户、有效租户、Decision.effect／reasonCode／policyDigest；适配层不得信任请求体身份 | OPEN，SEC 牵头 |
| C-03 审批聚合与状态 | RBR 定义 ApprovalRound／STALE／SUPERSEDED；SEC 定义 ApprovalRequest／Decision／ActionExecution 及 pending→approved→consumed | 明确 Release 审批轮次与通用审批聚合的映射、nonce 消费、撤权、过期和业务回执；不能形成两套互不兼容审批事实 | OPEN，RBR＋SEC 联合评审 |
| C-04 ShareGrant | AST 与 SEC 均提出显式、可撤销、可到期共享，但动作集合、最长时限、已部署实例撤权政策未定 | Human 批准共享动作、期限、敏感原文和已部署实例政策；可见不隐含安装或执行 | OPEN，Human 决策 |
| C-05 幂等作用域 | 两域均要求 tenant／actor／method／route／key 与 requestHash，但字段顺序和 canonical 规则尚需统一 | 固定唯一键、requestHash、in_progress 并发、同键异载荷 409 和历史 key 隔离测试向量 | OPEN，SEC 契约牵头 |
| C-06 依赖与 Artifact digest | RBR 依赖 AST 的传递闭包、dependencyDigest、知识快照和组包时重新授权 | AST 输出权威闭包快照；RBR 冻结完整 packageDigest／ArtifactManifest；禁止客户端自报闭包直接成为权威 | OPEN，AST＋RBR 联合评审 |
| C-07 实施顺序 | SEC 的 S0～S8、AST 的 S1～S8、RBR 的 S0～S5 均涉及共享 Hook、路由和 Migration | 后续实施 Task Order 必须重新拆分并串行共享文件，不得把三个设计切片表直接当成并行编码计划 | OPEN，Manager 收口 |

## 4. 主要 Human 待决策项

1. 跨租户 ShareGrant 的动作、期限、敏感原文、撤权和已部署实例行为。
2. 高风险 Tool、秘密泄露、Candidate 发布门禁及 URI／Variant 白名单。
3. 发布双人审批、职责分离、紧急回滚审批和旧 PENDING TaskRun 策略。
4. 灰度阈值、最小样本、观察窗、失败容忍及生产 E3 准入。
5. 离线 R2 白名单、TTL、配额和高风险 R3 禁止离线策略。
6. 审计保留、raw／export 分权、WORM／SOC 和企业责任方。
7. 签名密钥轮换、撤销、企业 CA 与真实企业微信验收责任。

## 5. 评审门禁与下一步

1. Full-stack Developer A／B／C 分别进行可实施性评审，Security Specialist 审查 EAAGP-003 及高风险跨域契约。
2. 独立 QA 反查 REQ 9/9、8/8、9/9、验收场景、证据等级和文档链接，并创建独立 `qa-review-report.md`。
3. Manager 组织 C-01～C-07 联合评审，关闭 P0／P1 冲突后再分配正式 ADR 编号；不得由 Architect 自行标记 accepted。
4. Human 批准目标设计和关键决策后，任务方可进入后续集成与 ACCEPTED 流程。
5. 后续编码必须另建实施 Task Order，本轮不创建编码任务，不执行生产变更。

## 6. 回滚与证据边界

本次回收仅新增任务内设计文档和本审查记录，未修改生产代码、数据库或运行配置。若草案被驳回，保留审查事实并撤回相应未批准设计文档；不得删除历史证据或改写既有 ADR。

本记录是 Manager 的跨域初审，不是独立 QA 报告、集成通过结论或 Human 验收记录。

## 7. C-01～C-07 联合评审结果（2026-11-06 后续）

Manager 已按本节第 3 项完成跨域联合评审，详细证据、返工包和关闭条件见 [C-01～C-07 跨域联合评审报告](./cross-domain-joint-review.md)。本 section 是后续评审记录，不改写上述初审事实。

| ID | 最新状态 | 结论摘要 |
|---|---|---|
| C-01 | OPEN／P1 | AST／RBR Action 命名与注册仍不一致，SEC 唯一机读注册表缺失 |
| C-02 | OPEN／P1 | Principal 枚举、Decision 枚举和 Decision ID 映射未统一 |
| C-03 | BLOCKED／P1 | RBR 请求缺 SEC 必填字段且状态不一致；SEC MGR-SEC-01／02 仍失败 |
| C-04 | OPEN／P1 | H-SEC-01～08 已登记批准推荐方向，但 ShareGrant 四项具体参数仍为空白 |
| C-05 | OPEN／P1 | 六段键被误写为七段，AST／RBR 缺 actor_kind，共享向量缺失 |
| C-06 | OPEN／P1 | AST 权威闭包与 RBR 组包字段、快照 ID 和 digest 未对接 |
| C-07 | DESIGN_ALIGNED | 仅 19-wave 共享文件顺序设计对齐，不授权实施 |

总体结论为 **CHANGES_REQUIRED**：6 项开放、1 项仅顺序设计对齐。结构化结果见 [cross-domain-joint-review-results.json](./cross-domain-joint-review-results.json)，共享文件关键链见 [cross-domain-implementation-sequence.json](./cross-domain-implementation-sequence.json)。

三域 DESIGN-E0 复跑为 Schema 各 4/4、场景合计 39/39 PASS；EAAGP-003 Manager 交叉检查仍为 P1=4、P2=4。前者只证明参考模型通过现有断言，不能抵消跨域缺陷。生产源码／API／DB／Migration、浏览器、多节点、独立 QA、E1～E3、Human 目标设计验收和实施 Task Order 批准均未执行。

C-01～C-06 未全部关闭前，W00 不得退出，不得批准生产实施 Task Order。AST 优化报告 §6 的 C 编号错配必须按联合评审报告 §4 修正，不能据此宣称跨域项已对齐。

## 8. C-01～C-07 联合复审结果（2026-11-09）

本轮设计检查以 HEAD `22e466e36ae3949427eefa0912fcc52f4c788905` 和当时最新工作区设计文件执行；最终基线 HEAD 为 `37e31c4f9e3adad7e056092a8fcace26cac3e10b`。后者在检查完成后新增 EAAGP-001 Studio 后端代码，三域设计输入未漂移，该实现未纳入本轮验证或验收。§7 为首轮历史结论，本节为当前状态；详细证据仍以 [跨域联合评审报告](./cross-domain-joint-review.md) 和 [结构化结果](./cross-domain-joint-review-results.json) 为准。

| ID | 当前状态 | 复审摘要 |
|---|---|---|
| C-01 | OPEN／P1 | SEC 132 个 Action 注册表和 RBR 29 个 Action 已对齐；AST 仍有 38 个旧 `asset.*` Action |
| C-02 | OPEN／P1 | SEC／RBR Principal 与 Decision 映射已对齐；AST 仍保留 actor／allow 旧契约 |
| C-03 | DESIGN_ALIGNED | SEC P1 已关闭；RBR 必填字段、双向关联和 CONSUME_PENDING 两阶段投影检查通过 |
| C-04 | OPEN／P1 | H-SEC-02 四项具体参数仍空白，AST ShareGrant 未 canonical 化，MKT 契约未交付 |
| C-05 | OPEN／P1 | SEC／RBR 六段键已对齐；AST 缺 actor_kind，共享权威向量尚未固化 |
| C-06 | OPEN／P1 | AST 权威闭包扩展和 role-closure-contract 仍缺失 |
| C-07 | DESIGN_ALIGNED | 19-wave 顺序保持有效，全局 blocker 已更新为当前五项 |

总体结论仍为 **CHANGES_REQUIRED**，但由首轮 6 项开放、1 项对齐改善为 **5 项开放、2 项设计对齐**。三域 DESIGN-E0 最新为 Schema 各 4/4、场景 46/46 PASS；SEC Manager 交叉检查为 P1=0、P2=0。

C-03 的通过只覆盖目标契约：SEC 原子消费 nonce 并写 Execution，RBR 在 receipt 未核实前保持 CONSUME_PENDING 且禁止重消费；真实数据库、跨服务 receipt 和故障恢复未执行。工作区中其他会话的生产代码变化不属于本轮验证证据。

剩余返工以 Architect A 为主，Architect B 只做注册表采用及历史状态注记收尾，Architect C 无需重复已通过返工。C-04 仍须 Human 补参和 MKT 契约；所有剩余 blocker 未关闭前 W00 不得退出。

## 9. EAAGP-004 设计回收与 Manager 评审（2026-11-09）

Architect D 已提交 23 份标准交付文件。Manager 独立复跑原 DESIGN-E0 为 Schema 4/4、场景 18/18 PASS，文档链接检查为 572/572 有效；这些结果只证明脚本可执行和文件链接有效，不代表设计通过。

Manager 进一步核对数据、时序、状态机、界面、实施切片和跨域契约，结论为 **CHANGES_REQUIRED，P1=11、P2=1**。主要缺陷包括：场景存在常量／字段存在性断言且全部只输出 `ok`；SEC ApprovalRequest 缺 14 个必填字段、ResourceRef 缺 5 个字段且 kind 错用 release；20 个 digest／hash 字段格式无效；AcquisitionRequest=APPROVED 与 InstallSnapshot=RELEASED 跨对象状态矛盾；14 个 UI 绑定字段缺少机读契约；时序、状态机和实施切片只有摘要；`mkt.package.*` 被单方改义；静态预览存在文字重叠和裁切。

详细证据见 [MKT Manager 设计评审](./EAAGP-004/manager-design-acceptance.md)、[结构化结果](./EAAGP-004/manager-design-acceptance-results.json)和[可重复检查脚本](./EAAGP-004/manager-design-acceptance-check.py)。Manager 未代替 Architect 修改目标设计。

跨域 C-04 已增加 MKT Manager 评审状态，复跑后整体仍为 **5 项开放、2 项设计对齐**。EAAGP-004 保持 REVIEW／CHANGES_REQUIRED，全部 P1／P2 关闭并复审前，不启动 Developer 可实施性终审、独立 QA、Human 最终验收或生产实施。

## 10. EAAGP-004 返工复审结果（2026-11-09 后续）

Architect D 已按 Manager 返工包完成 EAAGP-004 全设计包返工。Manager 复跑 `manager-design-acceptance-check.py`，结论由首轮 **P1=11、P2=1** 改善为 **P1=0、P2=1**（`overall=CHANGES_REQUIRED`）；唯一失败项为 `MGR-MKT-02 交付基线与当前 HEAD 一致`（P2，因 EAAGP-101 提交使 HEAD 前移，MKT 设计输入未漂移，基线已由 Manager 重登记）。

返工真实性已核实：`data-examples.json` 的 `secApprovalRequest` 补齐 SEC `approval-v1` 全部必填字段并 `kind=market-install`，`resourceRef` 采用完整 `resource-v1`；digest 全部为有效 `sha256:`+64 位十六进制；`acquisitionRequest.status=RELEASED` 与 `installSnapshot.state=RELEASED` 一致；18 场景 `actual` 由常量 `ok` 改为具体断言（防枚举、同键异载荷 409、fail-closed 撤权、下架历史保留、唯一副作用等）。

§9 为首轮历史结论，本节为当前状态。剩余门禁：独立 QA、Human 目标设计验收、W00 跨域 C-01/C-02/C-04/C-05/C-06、H-SEC-02 四项参数及生产实施授权均未关闭；本节不授权实施。
