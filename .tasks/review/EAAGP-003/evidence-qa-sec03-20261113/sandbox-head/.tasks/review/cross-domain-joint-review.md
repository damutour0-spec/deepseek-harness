# C-01～C-07 跨域联合评审报告

- 首轮评审：2026-11-06
- 本轮复审：2026-11-09
- 评审角色：Manager Agent
- 范围：EAAGP-001 数字资产中心、EAAGP-002 岗位和发布中心、EAAGP-003 权限与审计的最新目标设计；EAAGP-004 仅检查上游依赖是否具备
- 设计检查输入时 HEAD：`22e466e36ae3949427eefa0912fcc52f4c788905`
- 最终基线 HEAD：`37e31c4f9e3adad7e056092a8fcace26cac3e10b`（检查完成后新增 EAAGP-001 Studio 后端代码；设计输入未漂移，该实现未纳入本轮验证或验收）
- 总体结论：**CHANGES_REQUIRED**
- 门禁结果：**C-01、C-02、C-04、C-05、C-06 共 5 项开放；C-03、C-07 共 2 项设计对齐**
- 实施授权：**无。W00 不得退出，不得由本报告批准生产实施 Task Order**
- 结构化结果：[cross-domain-joint-review-results.json](./cross-domain-joint-review-results.json)
- 可重复检查：[cross-domain-joint-review-check.py](./cross-domain-joint-review-check.py)
- 共享文件顺序：[cross-domain-implementation-sequence.json](./cross-domain-implementation-sequence.json)

## 1. 评审性质与本轮变化

本次是 Manager 对最新 Architect 设计包的复审，不是独立 QA、生产集成验收或 Human 目标设计签批。Manager 未代替 Architect 修改领域设计，也未启动其他执行 Agent。

与 2026-11-06 首轮相比：

1. SEC 已交付 132 个 Action 的机读注册表及 Schema，参考模型真实加载同一来源；SEC Manager 交叉检查由 P1=4、P2=4 改善为 **P1=0、P2=0**。
2. RBR 的 Action、Principal、审批字段、六段幂等键和状态投影已大幅修订；C-03 的两阶段消费投影满足设计关闭条件。
3. AST 的统一 Action、Principal／Decision、ShareGrant、幂等和 Role Closure 契约尚未完成对应修订，因此其余五项不能关闭。
4. 三域 DESIGN-E0 由首轮 39/39 增至 **46/46 PASS**，新增 SEC-16～22 覆盖跨对象关系、机读注册表、租约聚合、UNKNOWN 对账和共享幂等草案向量。

| ID | 评审主题 | 本轮结果 | 当前状态 | 剩余主责 |
|---|---|---|---|---|
| C-01 | Action 命名与唯一注册表 | FAIL | OPEN／P1 | AST／A；RBR／B 更新注册表采用说明 |
| C-02 | Principal／Decision 统一 Schema | FAIL | OPEN／P1 | AST／A |
| C-03 | 审批聚合、状态与一次性消费 | PASS | DESIGN_ALIGNED | SEC／C、RBR／B 已完成本轮设计对接 |
| C-04 | ShareGrant 与已部署实例政策 | FAIL | OPEN／P1，等待 Human 补参 | Human、AST／A、SEC／C；MKT／D 后续确认 |
| C-05 | 幂等唯一键与 canonical 测试向量 | FAIL | OPEN／P1 | AST／A；Manager 在采用后固化共享向量 |
| C-06 | 权威依赖闭包与 Artifact digest 对接 | FAIL | OPEN／P1 | AST／A；RBR／B 配合复核 |
| C-07 | 共享文件与 Migration 串行顺序 | PASS | DESIGN_ALIGNED，仅限顺序设计 | Manager；各实施 Owner 后续遵守 |

**联合复审仍未通过。** C-03、C-07 的 PASS 不表示生产实现、独立 QA、Manager 集成验收或 Human 验收已通过。

## 2. 实际执行的检查

| 检查 | 本轮实际结果 | 证据上限 |
|---|---|---|
| `python .tasks/review/validation/run_validation.py --domain all` | 退出码 0；三域 Schema 各 4/4 PASS；场景 **46/46 PASS** | DESIGN-E0 目标契约参考模型 |
| `python .tasks/review/EAAGP-003/manager-design-acceptance-check.py` | 退出码 0；`overall=PASS P1=0 P2=0` | SEC 跨对象语义与反例有效性检查 |
| `python .tasks/review/cross-domain-joint-review-check.py` | 按门禁预期退出码 1；`overall=CHANGES_REQUIRED open=5 designAligned=2` | Manager 对设计文件的跨域契约检查 |
| C-07 顺序结构检查 | 19 个 wave；8 个指定共享文件均覆盖；剩余 blocker 与当前失败门禁一致 | 仅证明顺序 JSON 自洽，不证明真实构建可执行 |

DESIGN-E0 明细为 EAAGP-001 11/11、EAAGP-002 13/13、EAAGP-003 22/22。结果见 [EAAGP-001](./validation/results/EAAGP-001.json)、[EAAGP-002](./validation/results/EAAGP-002.json)、[EAAGP-003](./validation/results/EAAGP-003.json)。

本轮检查器有两项必要修正：适配 RBR 新 Action 章节及紧凑动作写法；支持 RBR 明确设计的 `CONSUME_PENDING → CONSUMED` 两阶段投影。检查器仍要求 Request／Round／Execution 双向 ID、release、round、canonical payload、payloadHash、nonceHash 和一次性消费关系全部成立，没有以文字声明代替结构检查。

## 3. 逐项复审

### 3.1 C-01：Action 命名与唯一注册表——OPEN／P1

**已经对齐**

- SEC [action-registry.json](./EAAGP-003/action-registry.json) 与 [Schema](./EAAGP-003/action-registry.schema.json) 已存在，登记 132 个 canonical Action；SEC-10／19 验证真实加载、重复 canonical、重复 alias、camelCase 和歧义目标拒绝。
- RBR §9.1 展开后共 29 个 Action，全部符合 `<domain>.<noun>.<verb>` 且已存在于 SEC 注册表；首轮的四段 Action 和未注册项已消除。
- SEC MGR-SEC-05 已为 PASS。

**剩余阻塞**

AST §4.7 仍有 38 个 `asset.*` Action，全部不符合 canonical 规则，包括 `readContent`、`readGraph`、`createTerm` 等大小写混合动词。AST 的 ShareGrant、Schema、示例和时序也仍使用这些旧值。

**关闭条件**

Architect A 将 AST 全包切换到注册表中的 `ast.*` Action，旧 `asset.*` 只保留在明确边界的别名映射；补齐对应正例、反例和审计断言。Architect B 将“等待 SEC 注册表”的历史说明更新为对当前 registryId／aliasVersion 的采用关系。C-01 机读检查转为 PASS 后方可关闭。

### 3.2 C-02：Principal／Decision 统一 Schema——OPEN／P1

**已经对齐**

- SEC 与 RBR 的 Principal.kind 均为 `human/node/service/runtime`，RBR 的 `user` 已消除。
- SEC 已明确 `actor→Principal`、`user→human`、`effectiveTenantId→selectedTenantId`、`allow→PERMIT`、`authzDecisionId→decisionId` 映射；RBR 区分授权 Decision 与 ApprovalDecision。

**剩余阻塞**

AST ADR 仍使用 `actor`、`effectiveTenantId`、`decision=allow`，闭包响应仍使用 `effect=allow`，未采用 SEC 的 Principal／Decision 结构及 `PERMIT/DENY` 枚举。

**关闭条件**

Architect A 修订 AST 请求、响应、Schema、示例、时序和审计映射；请求体身份不得成为服务端权威 Principal，资源 tenant 与 selectedTenant 不得混用。C-02 机读检查转为 PASS。

### 3.3 C-03：审批聚合、状态与一次性消费——DESIGN_ALIGNED

**本轮关闭证据**

1. SEC MGR-SEC-01／02 已 PASS，且全部 SEC Manager 检查达到 P1=0、P2=0。
2. RBR `secApprovalRequest` 已具备 SEC 全部必填字段，缺失集合为空；Request 与 Execution 使用大写状态。
3. Round ↔ Request 双向 ID、round、kind=release、resourceRef／releaseId、canonicalPayload、payloadHash、nonceHash 均一致；Request.actionExecutionId ↔ Execution.id、Execution.approvalId ↔ Request.id 一致。
4. 当前正例采用 **CONSUME_PENDING**：SEC Request=CONSUMED、Execution=RUNNING，RBR 尚未核实业务 receipt，因此 Round.secActionExecutionId=null，禁止重消费。只有 Execution=SUCCEEDED、receipt digest 非空且 Release CAS 核实后，Round 才投影 CONSUMED。
5. RBR-10、SEC-04／11／16／17／21 覆盖 nonce 原子消费、跨 Round 竞争、双向关联、重复对账和冲突回执。

该两阶段模型明确 SEC 是审批、nonce 与 Execution 的唯一权威，RBR 只保存业务投影；不再要求 SEC 已消费与 RBR 业务核实必须伪装成同一跨库原子事务。

**证据边界**：本项仅为设计契约关闭。真实 SEC／RBR 数据库、跨服务 receipt、并发和故障恢复仍为 NOT RUN。

### 3.4 C-04：ShareGrant 与已部署实例政策——OPEN／P1

[Human 决策清单](./EAAGP-003/human-decision-checklist.md) 仍登记 H-SEC-01～08 为选项 A／APPROVED，但 H-SEC-02 的四项具体参数仍为空白：

1. 允许共享的 Action／资源范围；
2. 最长共享期限；
3. 敏感原文是否允许及范围；
4. 已部署实例撤权政策。

AST ShareGrant 仍使用 `asset.version.read/readContent/consume/export`，未 canonical 化。首轮复审时 EAAGP-004 数据契约仍未交付；后续 Architect D 已提交，但 Manager 评审为 CHANGES_REQUIRED（P1=11、P2=1），不能视为 MKT 契约复核通过。推荐值不能冒充 Human 已填写参数。

**关闭条件**

Human 填写四项参数及决策人／日期；AST／SEC 按参数修订 ShareGrant 和撤权行为；Action 全部注册；可见、raw、安装与执行分离；MKT 完成获取、固定安装快照和撤权契约复核；C-04 检查转为 PASS。

### 3.5 C-05：幂等唯一键与 canonical 测试向量——OPEN／P1

**已经对齐**

- SEC 实际唯一键为 `(tenant_id, actor_kind, actor_id, method, route_template, idempotency_key)` 六段，requestHash 独立；没有仍在主张“七段”的当前设计声明。优化报告中的“七段”仅用于描述历史错误和修正，不视为误述。
- RBR 已补齐 `actor_kind`，并采用同一六段键和 route_template 口径。
- SEC 提供 [8 个幂等草案向量](./EAAGP-003/idempotency-vector-draft.json)，SEC-22 已实际验证 hash、冲突、主体／路由隔离、模板规范化和 legacy quarantine。

**剩余阻塞**

AST ADR 仍未在幂等唯一范围中定义 `actor_kind`。共享权威文件 `.tasks/review/validation/cross-domain-idempotency-vectors.json` 仍不存在；SEC 草案自身明确 `PROPOSED_SEC_DRAFT_NOT_SHARED_AUTHORITY`，不能冒充三域共同采用。

**关闭条件**

Architect A 补齐六段键及 canonical 规则；A／B／C 对共享向量达成一致后，由 Manager 固化到共享路径并让相关参考模型共同执行。覆盖同键同载荷、异载荷 409、IN_PROGRESS、跨 tenant／actor_kind／actor_id、路由规范化和历史 key 隔离；C-05 检查转为 PASS。

### 3.6 C-06：权威依赖闭包与 Artifact digest 对接——OPEN／P1

AST `dependencyClosure` 仍只有 `ownerVersionId`、`closureDigest`、`nodes`、`edges`、`algorithmVersion`、`partial`、`truncated`。以下 RBR 必需字段或显式别名仍未提供：

- `closureSnapshotId`
- `dependencyDigest`
- `closureSchemaVersion`
- `resolvedAt`
- `knowledgeSnapshots`
- `compatibilityResults`
- `aclDecisions`

`role-closure-contract.json` 仍不存在。RBR 已将缺失扩展时的行为设计为 `C06_CONTRACT_INCOMPLETE` 并阻断冻结，这是正确的 fail-closed 措施，但不是跨域契约已对齐。

**关闭条件**

Architect A 提供版本化权威 Role Closure 契约和示例；Architect B 复核 RolePackage／ArtifactManifest 可按快照 ID 与 digest 对账。依赖、权限、知识或版本变化必须使旧包失效；客户端自报闭包不得成为权威；C-06 检查转为 PASS。

### 3.7 C-07：共享文件与 Migration 串行顺序——DESIGN_ALIGNED

[顺序文件](./cross-domain-implementation-sequence.json) 保持 19 个 wave，覆盖 `approvals.ts`、`asset-production.ts`、`fleet-v1.ts`、`v1.ts`、`index.ts`、`migrations.mjs`、`console/api.ts` 和 `App.tsx`。独立 additive SQL 分域并行，共享路由、入口和 Console 串行，Migration runner 最后由唯一合并人登记。

本轮已将全局 blocker 更新为实际剩余的 **C-01、C-02、C-04、C-05、C-06**；C-03 不再作为未决项保留。任一 blocker 未关闭时 W00 均不得退出。

工作区中已存在其他会话产生的生产代码／Migration 变化，本轮未修改也未验证这些实现；它们不因 C-07 设计对齐而获得追溯授权或验收结论。

## 4. 文档治理与历史状态

1. [AST 优化报告](./EAAGP-001/design-optimization-report.md) §6 的 C 编号错配仍未修正：依赖闭包应对应 Manager C-06，ShareGrant 应对应 C-04；Variant、影响分析和 Candidate 应使用 AST 本领域编号，不得占用 Manager C-04／06／07。
2. RBR 优化报告中“等待 SEC registry”“SEC MGR-SEC-01／02 未解决”“C-03 BLOCKED”等文字属于其修订时状态。本轮结构化结果已 supersede 这些历史状态；Architect B 后续应增加复审注记，避免读者继续按旧 blocker 返工。
3. SEC Manager 检查中 MGR-SEC-05 的旧固定文案“注册表不存在”已改为真实结构化字段，当前输出与 PASS 判定一致。
4. 本轮所有 ADR 继续保持 `proposed`；设计门禁通过项不自动转为 accepted。

## 5. 剩余返工包

| 返工包 | 执行者 | 必交结果 | 当前优先级 |
|---|---|---|---|
| A | Architect Agent A | C-01／02 的 AST 全包 canonical 化；C-05 六段键；C-06 Role Closure 契约；C-04 AST 侧适配；修正 C 编号错配 | 最高，五项开放的共同主阻塞 |
| B-refresh | Architect Agent B | 更新 registry 采用注记和 C-03 历史 blocker；配合共享向量及 Role Closure 复核 | 小范围收尾，不重做已通过的 C-03 |
| C-complete | Architect Agent C | SEC 本轮 P1／P2 已关闭；支持 A 的契约采用、共享向量和 C-04 政策落地 | 无需重复 SEC 返工 |
| Human 补参 | 项目所有者 | H-SEC-02 的 Action／资源范围、最长期限、敏感原文、已部署实例撤权政策 | C-04 必需 |
| D／后续确认 | Architect Agent D | 上游明确后交付并复核 MKT 数据契约、安装快照与撤权衔接 | C-04 必需，暂不提前验收 |

各 Architect 只修改自己负责领域的文件。共享向量由 Manager 在各方采用后固化，避免多个会话同时写权威文件。

## 6. 后续复审门禁

1. 完成剩余返工后，重跑三域 DESIGN-E0、SEC Manager 检查和跨域脚本。
2. C-01～C-06 全部 PASS，且 C-07 的 blocker 列表与当前失败项一致，才可退出 W00 的设计评审阶段。
3. 新增契约必须有正例、有效反例和结构化结果；不能只改文字或沿用旧场景通过数。
4. 重新检查所有相对链接、输入 SHA-256 和文档基线。
5. Human 目标设计验收和需要的独立 QA 分别执行；本报告不冒充其结论。
6. 即使全部设计门禁通过，后续编码仍须另建并批准实施 Task Order。

## 7. 未执行项与证据边界

以下均为 **NOT RUN**：

- 生产源码、API、数据库、Migration 和真实构建测试；
- 浏览器、多节点、真实 Runtime／Fleet、跨服务 receipt 集成；
- 企业微信、企业 CA、SOC／WORM 和真实业务系统联调；
- 独立 QA、E1～E3、生产集成验收；
- Human 对本轮跨域目标设计的最终验收；
- 实施 Task Order 批准。

本报告固定 2026-11-09 本轮输入的审查事实。任何输入变化都必须重新评估结论和哈希，不得静默沿用本轮结果。

## 8. EAAGP-004 回收后的补充复核（2026-11-09）

Architect D 后续提交 MKT 数据契约和完整文件集。Manager 独立评审为 **CHANGES_REQUIRED（P1=11、P2=1）**，详见 [MKT Manager 设计评审](./EAAGP-004/manager-design-acceptance.md)及[结构化结果](./EAAGP-004/manager-design-acceptance-results.json)。

跨域检查器已将 C-04 的 MKT 条件由“Schema 文件存在”收紧为“Schema 存在且 Manager 设计评审 PASS”。本轮复跑仍为 **open=5、designAligned=2**：C-01、C-02、C-04、C-05、C-06 开放，C-03、C-07 设计对齐。MKT 文件交付不再被误写为“未交付”，但也不被误判为 C-04 契约复核通过。

MKT 的原 DESIGN-E0 脚本独立复跑为 4/4、18/18 PASS，但 18 项结果均只输出 `ok`，且存在常量断言和字段存在性断言，不能证明其声明的权限、并发、撤权、历史和恢复风险。真实数据库、API、浏览器、Assignment、独立 QA、Human 验收和实施授权仍全部为 NOT RUN。

## 9. H-SEC-02 参数补填（2026-11-09）

Human 已补填 H-SEC-02 四项参数（见 [human-decision-checklist](./EAAGP-003/human-decision-checklist.md) §3）：

1. 允许共享的 Action／资源范围：仅只读元数据与正文（read 类）；禁止 export／consume／write／execute。
2. 最长共享期限：90 天，到期自动失效，可显式续期。
3. 敏感原文：否，raw 默认不共享，单独走 export 审批。
4. 已部署实例撤权：撤权停止新访问／下载／安装；已部署实例仅禁止新运行，不自动暂停／降级，人工评估是否下线。

至此 C-04 的 Human 阻塞解除；C-04 剩余工作为 Architect A 的 AST ShareGrant 侧适配（canonical 化、撤权行为）与 MKT 契约复核，仍须联合复审后关闭。

## 10. Architect A 五项跨域返工复审（2026-11-10）

Architect A 已完成 R1–R5 五项返工。Manager 复跑四类门禁：

| 门禁 | 结果 |
|---|---|
| `run_validation.py --domain EAAGP-001` | Schema 4/4、场景 14/14 PASS（AST-12 Action 注册表、AST-13 Principal／Decision、AST-14 闭包快照与自报不信任等真断言） |
| `cross-domain-joint-review-check.py` | **C-01～C-07 全部 PASS；overall=DESIGN_ALIGNED，open=0，designAligned=7** |
| `EAAGP-003/manager-design-acceptance-check.py` | P1=0、P2=0 |
| `check-design-document-links.py` | 596 链接、0 失效 |

Manager 同时完成两项跨域收口：

1. 将 SEC 幂等草案固化为共享权威 `.tasks/review/validation/cross-domain-idempotency-vectors.json`（8 个向量，同键重放、异载荷 409、跨租户／主体／路由隔离、模板归一化、历史键隔离；A/B/C 采用后由 Manager 冻结），关闭 C-05。
2. 将 `cross-domain-implementation-sequence.json` 的 `globalBlockers` 与实际失败门禁对齐（当前为空），修正 C-07 排序一致性。

W00 设计门禁的跨域契约已全部对齐（DESIGN_ALIGNED），但**不等于实施授权**：独立 QA、Human 目标设计验收、企业 E1–E3、实施 Task Order 批准与生产实施仍为 NOT RUN，须另行完成。
