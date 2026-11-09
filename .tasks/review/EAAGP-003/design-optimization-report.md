# EAAGP-003 权限与审计设计优化报告

- 任务：EAAGP-003
- 角色：Architect Agent C
- 结论：**OPTIMIZED_FOR_CROSS_DOMAIN_REVIEW**
- 证据上限：**DESIGN-E0＋Manager 目标设计交叉检查**；不是生产实现、独立 QA、Manager 集成通过、Human 最终验收或实施授权。

## 1. Assignment、代码 HEAD、输入基线与实际读取文件

### 1.1 任务与边界

- 工作目录：`E:\work\deepseek harness`。
- 指定代码基线：`22c4d79509de3bc2268f8c74bb01fdda362d24a5`。
- 本轮实际 HEAD：`22e466e36ae3949427eefa0912fcc52f4c788905`；二者不相同。`git diff --stat 22c4d795…22e466e3…` 仅显示 EAAGP-001 设计文档新增，本报告不沿用旧版“HEAD 与指定基线一致”的表述。
- 需求：REQ-SEC-001～009 及 AST／RBR／SEC／MKT／Fleet／RUN／KCX 资源动作。
- 实际交付：完整设计返工、132 个 Action 的机读注册表、字段级 Schema、连续时序、六工作区静态图、实施切片、22 个 DESIGN-E0 场景、共享幂等向量 SEC 草案及本报告。
- 未修改生产代码、Migration、证书、密钥、令牌、Task Order 状态或 ADR 接受状态；未连接企业生产身份系统。

### 1.2 实际读取的规范、需求与评审输入

- `AGENTS.md`；`docs/collaboration/prompts/ARCHITECT-AGENT.md`、`FULLSTACK-SECURITY-AUDIT.md`。
- `.tasks/review/DESIGN-OPTIMIZATION-LAUNCH-PACKAGES.md` 第 1～4 节和会话 C 约束。
- `.tasks/review/EAAGP-003/task-order.md`、`architect-assignment.md`、本目录原全部设计与验证材料。
- `.tasks/review/manager-integration-review.md` 的 C-01～C-07 与 Human 待决策项；`.tasks/approved/FOUR-DOMAIN-DESIGN-BASELINE.json`。
- 本轮新增 [C-01～C-07 跨域联合评审报告](./cross-domain-joint-review.txt)，以及 [Human 决策签批清单](./human-decision-checklist.md) 的方向批准和空白参数。
- `docs/requirements/REQ-SEC-security-audit.md` 及 AST／RBR／FLT／RUN／KCX／MKT／UI 关联需求。
- 根 `README.md`、`docs/开发计划-v3.1.md`、`docs/项目归档-2026-11-04.md`、详细设计 v3.1 相关章节、ADR 0001～0005。

### 1.3 实际核对的实现与场景

- `governance/src/index.ts`、`v1.ts`、`asset-production.ts`、`fleet-v1.ts`、`fleet-auth.ts`、`events-v1.ts`、`auth.ts`、`policy.ts`、`approvals.ts`、`lease-v1.ts`、`audit.ts`、`context-studio.ts`、`domain-studios.ts`。
- `mcp-connectors/warehouse/server.py`、`bundles/permission-pep/index.js`。
- `.tasks/review/validation/sec_scenarios.py`、`common.py`、`run_validation.py`；场景脚本只修改允许的第一项。
- EAAGP-003 的 Manager 交叉检查脚本仅执行和读取，未修改；跨域脚本与共享结果未执行、未改写。

基线中的重要事实：全局 Hook 不是完整对象 PDP；旧 `/authz/check` 信任指定 user 且 allow-only；部分路由取客户端 tenant／principal／approver；旧幂等是全局 key；租约共享截断 HMAC；审计直查旧表；MKT 无可核对正式生产路由。测试 CA、模拟 OAuth 和模拟身份未被视为企业 E3。

## 2. 本轮问题定义和优化目标

首轮优化已有概念和局部规则，跨域联合评审仍暴露以下执行层缺口：

1. Action 没有单一机读来源，AST／RBR／SEC 命名漂移，consume／read／execute 可能混权。
2. Principal／Decision 的枚举、字段映射和权威来源没有跨域兼容边界。
3. ApprovalRequest 已执行却未投影 CONSUMED；RBR Round 未双向关联；UNKNOWN 与 RECONCILED 的位置不清。
4. 幂等“七段”误述与六段字段冲突，缺少共享 canonical 向量；LeaseUsage 与 usedRuns 不一致。
5. ResourceRef 未复用统一 Schema；部分反例以常量自证，未实际计算拒绝或高风险重评。
6. 设计通过数不能替代跨对象不变量，也不能替代 A／B／D 的跨域采用和 Human 具体参数。

本轮目标是把“业务场景→页面→API→对象→事务→副作用→审计→反例”串成可实施、可反证的设计包，并明确区分 **SEC 侧材料已对齐** 与 **Manager 跨域门禁已关闭**。

## 3. 设计变更清单

| 变更 ID | 问题 | 修改文件与章节 | Requirement ID | 验证场景 |
|---|---|---|---|---|
| SEC-OPT-01 | Action 跨域命名与混权 | 新增 [机读注册表](./action-registry.json)／[Schema](./action-registry.schema.json)；[权限矩阵](./permission-matrix.md) 为同步视图；旧名只在边界映射 | REQ-SEC-002／003 | SEC-10／19 |
| SEC-OPT-02 | PEP 只写“接入权限” | [权限矩阵](./permission-matrix.md) §3：AST／RBR／SEC／MKT／Fleet／RUN／KCX 的对象、守卫、错误、真实位置、目标 PEP、审计 | REQ-SEC-002／003／005～008 | SEC-01／02／05～10 |
| SEC-OPT-03 | Principal／Decision 字段与撤权缓存不统一 | [数据结构](./data-structures.md) §2；[Schema](./data-contracts.schema.json) principal／decision；补 actor／user／allow 等适配映射 | REQ-SEC-001／004 | SEC-12、SCHEMA-POSITIVE |
| SEC-OPT-04 | Request／Round／Execution 两套事实 | [数据结构](./data-structures.md) §3～4；[完整正例](./data-examples.json)；[时序](./sequence-diagrams.md) SEQ-03／04 | REQ-SEC-004 | SEC-03／04／11／16／17 |
| SEC-OPT-05 | canonical／nonce／UNKNOWN 对账不完整 | [架构设计](./architecture-design-package.md) FLOW-03；[时序](./sequence-diagrams.md) SEQ-04／10；历史 state 不改写 | REQ-SEC-004／008 | SEC-03／04／09／11／21 |
| SEC-OPT-06 | 幂等段数、并发、异载荷、历史 key | [数据结构](./data-structures.md) §5；[向量草案](./idempotency-vector-draft.json)；全包统一六段和 route_template | REQ-SEC-004／008 | SEC-08／13／22 |
| SEC-OPT-07 | 租约信任、配额与恢复对账 | [数据结构](./data-structures.md) §6；[时序](./sequence-diagrams.md) SEQ-07；LeaseUsage 唯一有效聚合 | REQ-SEC-005／008 | SEC-05／15／20 |
| SEC-OPT-08 | 秘密、原文、出口与审计分权 | [架构设计](./architecture-design-package.md) FLOW-06／07；[ADR 草案](./adr-contract-drafts.md) §7～8 | REQ-SEC-006／007／008 | SEC-06／07／09／14 |
| SEC-OPT-09 | 审计导出 READY 后旧 grant 绕过 | [数据结构](./data-structures.md) §7.3；[时序](./sequence-diagrams.md) SEQ-09 | REQ-SEC-008 | SEC-14 |
| SEC-OPT-10 | ResourceRef 约束可绕过 | [Schema](./data-contracts.schema.json) ApprovalRequest.resourceRef 复用 `#/$defs/resourceRef` | REQ-SEC-002／003／004 | SEC-18、Schema 正负例 |
| SEC-OPT-11 | 时序不连续、界面不可走查 | [时序](./sequence-diagrams.md) SEQ-01～10；[界面](./ui-preview.md) 六工作区与 UI-01～05；[静态图](./ui-preview.png) | REQ-SEC-001～009 | 全场景映射；静态图人工检查 |
| SEC-OPT-12 | Migration 与共享文件边界不精确 | [实施切片](./implementation-slices.md)：expand→backfill→shadow→分域 enforce→quarantine、单写者与回滚 | REQ-SEC-009 | 后续 M-01～07／RB-01～05，NOT RUN |
| SEC-OPT-13 | 原反例未覆盖跨对象和共享契约 | [场景脚本](../validation/sec_scenarios.py) 保留 SEC-01～15，新增 SEC-16～22；从同一 Action JSON 和向量草案加载 | REQ-SEC-001～009 | 22／22 PASS |

同时更新 [验收计划](./acceptance-plan.md)、[验证入口](./verification-guide.md)、[差距分析](./gap-analysis.md) 和 [Manager 返工响应](./manager-rework-response.md)。所有 ADR 保持 proposed。

## 4. 关键前后对比

| 原设计缺口 | 优化后规则 | 可执行证据 |
|---|---|---|
| Markdown 与 Python 各自维护 Action 子集 | 132 个 canonical Action 由 `action-registry.json` 启动加载；重复 canonical／alias、非法 camelCase、歧义目标拒绝 | SEC-10／19；权限矩阵同步视图 |
| `asset.consume` 可能扩为 raw，RBR 合法动作未注册 | consume≠content.read，tool.invoke≠approval.consume；`rbr.release.execute／rollout.*／target.*` 已注册；旧名仅适配 | SEC-10；注册表 aliases |
| Principal 用旧 `id`，Decision 只写 allow／reason | `subjectId／tenantIds／selectedTenantId／effect／reasonCode／policyDigest` 字段级契约；旧 actor／user／allow 仅边界映射 | Schema；SEC-12 |
| ApprovalRequest=APPROVED 但 Execution 已接收 | 同事务投影 CONSUMED，回填 actionExecutionId／consumedAt；UNKNOWN 不等于未消费 | 完整正例；SEC-16；MGR-SEC-01 |
| Round 单向或无统一 ID | `approval_001 ↔ rbr_round_001 ↔ execution_001`；release／round／digest／payloadHash／nonce 全对账 | SEC-11／17；MGR-SEC-02 |
| UNKNOWN 被迁移成 RECONCILED_* | state 历史不改写；只更新 reconciliationState 并追加事件；冲突回执 quarantine | SEC-21；MGR-SEC-06 |
| 幂等“七段”且 requestHash 混入唯一键 | 六段唯一键＋独立 requestHash＋IN_PROGRESS＋异载荷 409＋legacy quarantine | SEC-08／13／22；MGR-SEC-04 |
| usedRuns 与 LeaseUsage 不一致 | 唯一有效 usage 聚合计数；重复去重，乱序／缺口先隔离，超配额拒绝 | SEC-15／20；MGR-SEC-03 |
| ApprovalRequest.resourceRef 是弱约束 | 强制复用统一 ResourceRef；tenant／parent／digest／跨租户引用可机读反证 | SEC-18；MGR-SEC-07 |
| SEC-07／12 常量自证 | 出口按目的地／digest／Action 实际判定；高风险按身份版本和执行上下文实际重评 | SEC-07／12；MGR-SEC-09 |
| 导出只写“需要权限” | 申请／生成／下载／投递逐次 PDP；READY 后撤权仍拒绝；允许／拒绝再审计 | SEC-14 |
| 概念卡片预览 | 六工作区、字段级状态、五个交互案例，UNKNOWN 与 SUCCEEDED 分离 | UI-01～05；后续浏览器测试 NOT RUN |
| 切片共享文件冲突 | S0～S8 依赖，共享路由／入口／UI／Migration 单写者，回滚不删证据 | 仅实施顺序设计；生产验证 NOT RUN |

整体架构建议：先补权威对象关系与实际 PEP，再考虑 OPA／OpenFGA；不要把策略引擎引入当成对象授权完成。R3 离线收紧仍是 proposed 设计变更，不能静默改写历史 ADR。

## 5. Requirement—场景—时序—数据—UI—脚本—验收追踪矩阵

| Requirement | 设计场景／时序 | 数据对象 | UI | 脚本 | 后续验收 |
|---|---|---|---|---|---|
| REQ-SEC-001 | FLOW-01；SEQ-01／06 | Principal、Membership、RoleAssignment、版本／Outbox | A／E | SEC-02／12 | I-01～05；真实 SSO／组织撤权 E3，NOT RUN |
| REQ-SEC-002 | FLOW-01／02／06；Action 注册表 | Decision、PolicyVersion、ShareGrant、dataScope | A／E | SEC-01／02／10／19 | A-01～05、R-01～08，NOT RUN |
| REQ-SEC-003 | FLOW-02／05／06；SEQ-01／02 | ResourceRef、parentRefs、resourceDigest | E | SEC-02／10／18／19 | R-01～08、M-04、直接 API 反例，NOT RUN |
| REQ-SEC-004 | FLOW-02／03／04；SEQ-03～06／10 | ApprovalRequest／Decision、RBR Round、Execution、Idempotency | B／F | SEC-03／04／08／11～13／16／17／21／22 | P-01～07、PG 并发、撤权、业务回执，NOT RUN |
| REQ-SEC-005 | FLOW-05；SEQ-07 | OfflineLease、LeaseUsage、quota／epoch／sequence | C | SEC-05／15／20 | L-01～07；真实断网／重启／恢复 E2，NOT RUN |
| REQ-SEC-006 | FLOW-06；SEQ-08 | secretRef、Resolver 资格、Egress Decision | C／F | SEC-07／09 | S-01～06；Resolver／代理／Provider E2／E3，NOT RUN |
| REQ-SEC-007 | FLOW-06；SEQ-02／08 | KCX Snapshot／Context、classification、raw ref | D | SEC-07／09 | R-05、S-01～06、raw／SDK 阻断，NOT RUN |
| REQ-SEC-008 | FLOW-03／04／05／07；SEQ-04／05／07／09／10 | AuditEvent／Checkpoint、ExportJob、Execution／Usage | B／C／D／F | SEC-06～09／13～15／20／21 | AU-01～07、P-04～06、L-06、WORM／SOC，NOT RUN |
| REQ-SEC-009 | 全 FLOW；S0～S8 | Migration／quarantine、版本化 API／Event／Artifact | A～F | 全部只证明设计规则 | M-01～07、RB-01～05、浏览器、真实 CA／SSO E3，NOT RUN |

每个 Requirement 都有界面；无“无 UI”项。UI 仅静态设计，不能替代 API、DB、节点或外部验收。

## 6. C-01～C-07 本领域对齐与 Human 决策卡

### 6.1 跨域对齐

| ID | 本领域对齐结果 | 状态／剩余动作 |
|---|---|---|
| C-01 Action 命名 | 132 个 Action、机读 Schema、显式旧名映射和 consume／read／execute 差异；参考模型同源加载 | **SEC 材料已对齐**；A／B 采用和 Manager C-01 复核未完成 |
| C-02 Principal／Decision | 统一字段级 Schema；actor→Principal、user→human、effectiveTenantId→selectedTenantId、allow→PERMIT、authzDecisionId→decisionId | **SEC 材料已对齐**；A／B 适配与 Manager 复核未完成 |
| C-03 审批聚合与状态 | SEC 前置 MGR-SEC-01／02 已 PASS；Round／Request／Execution 双向关系、同事务投影、nonce／UNKNOWN 对账 | **SEC 前置已闭合**；B 统一必填字段、状态与示例后由 Manager 复核 |
| C-04 ShareGrant | 精确版本／Action／目标／env／时效；可见不隐含 raw／安装／执行 | **保持 OPEN**；Human 四项具体参数、A／C 修订和 MKT／D 契约未完成 |
| C-05 幂等作用域 | 六段唯一键、route_template、requestHash、IN_PROGRESS、409、legacy 隔离和 8 个 SEC 草案向量 | **SEC 材料已对齐**；共享权威文件未擅自创建，A／B 采用和 Manager 复核未完成 |
| C-06 依赖与 Artifact digest | SEC 消费侧沿权威 ResourceRef／Decision／digest；compose 逐依赖重新 PDP | **非 SEC 主责**；AST 权威闭包和 RBR Manifest 由对应 Owner 交付 |
| C-07 实施顺序 | 分域 enforce、共享文件单写者、Migration 顺序与回滚明确 | **仅顺序设计对齐**；C-01～C-06 未全部通过前不得退出 W00 |

逐项变更证据见 [Manager 返工响应](./manager-rework-response.md)。本轮没有把原跨域结论改写成 PASS，也没有执行会改写共享结果的跨域脚本。

### 6.2 Human 决策状态

[Human 决策签批清单](./human-decision-checklist.md) 记录 H-SEC-01～08 均按推荐方向 A 批准；该批准不是实施授权、技术验收或无限范围授权。当前关键边界如下：

| 决策 | 已批准方向 | 仍须遵守／补齐 |
|---|---|---|
| H-SEC-01 全局 admin／角色委派 | 清单迁移、租户化、限制委派 | 人员／角色清单、目标 tenant／env／scope；禁止自提权 |
| H-SEC-02 ShareGrant／MKT | 精确授权、固定安装快照 | **允许 Action／资源范围、最长期限、敏感原文范围、已部署实例撤权政策仍空白**；未补齐默认拒绝 |
| H-SEC-03 发布职责分离 | 统一审批、Round 一对一、禁止自审 | quorum／职责组、紧急回滚条件；孤立 Round 禁止 |
| H-SEC-04 R2／R3 离线 | R2 默认在线、动作级例外；R3 永不离线 | R1 白名单、R2 例外、TTL／quota；离线不能即时撤权 |
| H-SEC-05 审计／raw／export | 分权、逐阶段再授权、外部锚定 | 保留制度、raw 范围、目的地、WORM／SOC 材料 |
| H-SEC-06 缓存与撤权 | 普通只读≤30 秒，高风险每次重检 | 30 秒是设计上限，不是已测 SLA；版本不明失败关闭 |
| H-SEC-07 UNKNOWN 与补偿 | 只对账；补偿是新审批／新业务动作 | 外部查询／回执／补偿能力；禁止盲重试和 nonce 复用 |
| H-SEC-08 企业身份／CA／外部责任 | 材料齐备后执行 E3 | 当前 E3 NOT RUN；测试 CA／模拟身份不冒充企业验收 |

## 7. 新增反例／并发／恢复场景及实际断言

首轮保留并强化 SEC-01～15；本轮新增 SEC-16～22。所有场景均运行于 Python 目标契约参考模型，不是 PostgreSQL／Fastify 并发证明。

| 场景 | 原缺口／Requirement | 实际断言 | 结果 |
|---|---|---|---|
| SEC-10 Action 映射混淆 | REQ-SEC-002／003 | consume 不扩为 raw；tool.invoke≠approval.consume；未知／歧义拒绝；Decision 只存 canonical | PASS |
| SEC-11 Round／nonce 跨对象竞争 | REQ-SEC-004 | 两独立 Approval 同 nonce 仅 1 成功；旧 Round 执行新 payload 零副作用 | PASS |
| SEC-12 撤权与上下文变化 | REQ-SEC-001／004 | roleVersion／environment／resourceDigest／runtimeBinding 变化实际重评；旧 PERMIT 缓存不能绕过 | PASS |
| SEC-13 幂等 IN_PROGRESS 并发 | REQ-SEC-004／008 | 双线程只 1 次业务；异载荷 409；首响应重放；他主体与 legacy key 隔离 | PASS |
| SEC-14 导出二次授权 | REQ-SEC-008 | READY 后撤权使下载 DENY／REVOKED；downloads=0；拒绝再审计；raw 独立授权 | PASS |
| SEC-15 租约恢复对账 | REQ-SEC-005／008 | 缺 sequence／超配额 quarantine；重复去重；冲突拒绝；对账业务调用为 0 | PASS |
| SEC-16 Request／Execution 投影 | REQ-SEC-004 | UNKNOWN 执行对应 Request=CONSUMED；错状态／错回指／消费时间倒置均拒绝 | PASS |
| SEC-17 RBR 双向关系与 digest | REQ-SEC-003／004 | 双向 ID、release、round、五类 digest、payloadHash、nonce 全对账；跨 Round 拒绝 | PASS |
| SEC-18 ResourceRef 负例 | REQ-SEC-002／003／004 | 缺 tenant、错 parent、digest 变化、跨租户引用拒绝；统一 `$ref` 生效 | PASS |
| SEC-19 注册表重复／冲突 | REQ-SEC-002／003 | 132 个 Action 同源加载；重复 canonical／alias、camelCase、歧义目标启动拒绝 | PASS |
| SEC-20 LeaseUsage 聚合与恢复 | REQ-SEC-005／008 | 正例 usedRuns=1；连续用量聚合；重复不计数；sequence 缺口隔离；三条超配额拒绝 | PASS |
| SEC-21 UNKNOWN 对账幂等 | REQ-SEC-004／008 | 首次只改 reconciliationState 并追加事件；同回执幂等；冲突回执 quarantine，历史事实不覆盖 | PASS |
| SEC-22 共享向量与路由规范化 | REQ-SEC-004／008／009 | 8 个 SEC 草案向量可执行；六段隔离；模板归一；legacy quarantine | PASS |

SEC-20 在修正测试预期后已重跑：连续两条不再误判为 sequence gap，独立缺口向量验证 `LEASE_SEQUENCE_GAP`，连续三条验证超配额。最终结果为 22／22，不沿用此前 21／22 失败报告。

## 8. 实际执行命令、结果、生成证据和 NOT RUN

### 8.1 实际执行

| 命令／检查 | 实际结果 | 证据 |
|---|---|---|
| `python .tasks/review/validation/run_validation.py --domain EAAGP-003` | 退出码 0；Schema 4／4；场景 22／22；overall=PASS；2026-11-06T18:00:50+08:00 | [场景报告](./scenario-validation-report.md)、[结构化结果](../validation/results/EAAGP-003.json) |
| `python .tasks/review/EAAGP-003/manager-design-acceptance-check.py` | 退出码 0；overall=PASS；P1=0；P2=0；2026-11-06T18:01:13+08:00 | [Manager 结果](./manager-design-acceptance-results.json)、[逐项响应](./manager-rework-response.md) |
| Action 注册表独立只读检查 | invalid=[]；domainMismatch=[]；duplicateCanonical=[]；duplicateAliases=[]；aliasCanonicalCollision=[] | [注册表](./action-registry.json)；SEC-19 可重复反证 |
| `git rev-parse HEAD`／`git diff --stat <指定基线>..HEAD` | 实际 HEAD=`22e466e36ae3949427eefa0912fcc52f4c788905`；与指定基线差异仅为 EAAGP-001 设计文档新增 | 本轮命令记录 |
| 相对链接检查 | Manager 首轮检查 170 个、0 无效；加入返工响应和更新报告后的最终数量见 §8.2 | [Manager 结果](./manager-design-acceptance-results.json) |
| `git diff --check -- .tasks/review/EAAGP-003 .tasks/review/validation/sec_scenarios.py` | 退出码 0，无输出 | 本轮最终命令记录；任务材料在基线中为 untracked，不将其描述为 tracked diff 全覆盖 |
| `python .tasks/review/EAAGP-003/render-ui-preview.py` | 已生成并实际打开检查 2200×1560 PNG；本轮未改生产页面 | [静态图](./ui-preview.png)、[渲染脚本](./render-ui-preview.py) |

Manager MGR-SEC-05 的 `actual` 是脚本固定旧说明，不表示注册表缺失；其通过条件为文件实际存在，SEC-10／19 另证参考模型加载。MGR-SEC-06 的 `documentedStateTransition=false` 是预期通过状态。

### 8.2 相对链接最终检查

检查方法：提取 Markdown 普通链接与图片链接，排除 http／纯锚点，按源文件父目录解析 `#` 前路径并检查存在性。Manager 自动检查排除 `manager-*` 验收文档；另用只读命令检查本目录全部 Markdown。

- 本轮文档更新前，Manager 口径：170 个，170 有效，0 无效。
- 最终 Manager 口径：189 个，189 有效，0 无效。
- 最终全目录口径（含 `manager-*`）：218 个，218 有效，0 无效。

### 8.3 NOT RUN

- 生产源码测试、根 `npm test`、`npm run test:core`、`npm run test:ui`：**NOT RUN**。
- PostgreSQL／Migration／真实行锁／隔离级别／唯一约束：**NOT RUN**。
- Fastify／API 集成、真实浏览器交互和可访问性自动测试：**NOT RUN**。
- 真实 DSH／多节点／Connector／Provider／遥测／出口代理：**NOT RUN**。
- 企业微信、企业 CA、真实业务系统、SOC／WORM、E1／E2／E3：**NOT RUN**。
- 跨域联合检查脚本及 A／B／D 采用后的共享复核：**NOT RUN**。
- Security／Developer 可实施性评审、独立 QA、Manager INTEGRATION、Human 对本轮返工的最终 ACCEPTED：**NOT RUN**。

现有页面地址未作为本轮验证证据；本轮没有改生产页面，也没有把静态 PNG 描述为 localhost 功能已交付。

## 9. 未覆盖项、残余风险和后续实施约束

1. **跨域门禁**：C-01／02／03／05 仅 SEC 侧材料对齐；C-04 受 Human 四项补参与 MKT 契约阻塞；C-06 由 AST／RBR 主责；C-07 仅顺序设计对齐。不得宣称 C-01～C-06 全部关闭。
2. **共享向量**：`idempotency-vector-draft.json` 是 SEC 草案，不是已建立的共享权威文件；共享路径超出本任务写入授权，须由 Manager 组织落地。
3. **真实数据与 DB**：历史 tenant／owner／digest／admin／幂等 key 质量未盘点；回填、约束、锁顺序、死锁与性能必须 E1 实测。
4. **离线残余**：撤权窗口只能缩短不能为 0；R2 白名单、TTL／quota 未补齐；真实断网、时钟回拨、重启与恢复未测。
5. **外部结果**：不同业务系统的查询／幂等／回执能力未知；UNKNOWN 不能自动重试，补偿不能伪装为原写撤销。
6. **审计完整性**：本地 hash 链不能防有权限者整链重写；独立签名 checkpoint 和外部 WORM 必须实际验证。
7. **秘密与出口**：静态设计不能保证 DSH／Provider 全行为；必须真实网络观测、重定向与敏感恢复任务阻断。
8. **UI**：静态图未证明前端实现、浏览器状态或直接 API 一致；后续共享组件和反例不可省略。
9. **实施纪律**：先批准 ADR／契约，再另建 Task Order；共享路由／入口／UI／Migration 单写者；expand→backfill→shadow→分域 enforce→quarantine，回滚不删历史、不放宽认证。

## 10. 结论

**OPTIMIZED_FOR_CROSS_DOMAIN_REVIEW**。

本轮已实际重构设计包、机读注册表、跨对象字段契约、时序、静态界面、实施切片和可执行场景。DESIGN-E0 最终结果为 Schema 4／4、场景 22／22 PASS；EAAGP-003 Manager 目标设计交叉检查为 P1=0、P2=0。

该结论只表示 Architect C 完成 SEC 侧返工并提交跨域复核；不表示 C-01～C-06 已全部关闭，不表示代码已实现、QA 已通过、Manager 集成通过、Human 已接受本轮返工或生产已就绪。C-04 的具体参数与 C-01／02／03／05／06 的跨域采用仍是后续门禁。
