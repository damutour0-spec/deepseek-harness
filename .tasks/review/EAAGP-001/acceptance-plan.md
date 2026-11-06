# EAAGP-001 数字资产中心验收计划

- 状态：Draft，待 QA／Manager／Architect 评审
- 基线：`22c4d79509de3bc2268f8c74bb01fdda362d24a5`
- 对应设计：[架构设计包](architecture-design-package.md)、[实施切片](implementation-slices.md)
- 当前执行状态：**NOT RUN**。本文件是后续实施验收计划，不是验收结果。

## 1. 验收目标与证据等级

验收必须证明 REQ-AST-001～009 的真实用户闭环、安全边界、数据不变量和回滚能力，而不是只证明某个 API 返回 200。

| 等级 | 环境／证据 | 可支持的结论 | 不可替代的结论 |
| --- | --- | --- | --- |
| E0 | 静态检查、单元测试、固定夹具、确定性 validator／materializer | 规则、状态机、错误映射和回归逻辑 | 真实 PostgreSQL 并发、真实浏览器、真实外部系统 |
| E1 | 隔离 PostgreSQL、迁移演练、API、测试身份／CA、真实浏览器、受控服务 | 数据约束、并发、授权、UI、兼容和回滚 | 真实 DSH／模型／节点、企业身份和生产政策 |
| E2 | 真实 DSH、模型、节点、Connector／TaskRun 受控测试实例 | 不可变版本被真实运行时消费、真实来源和健康证据 | 企业生产身份和长期故障表现 |
| E3 | 企业外部身份、生产或批准的长期故障演练 | 企业 SSO／IdP、生产策略和长期可靠性 | 仅在对应条件和 Human 批准下执行 |

所有结果记录任务／build commit、环境、时间、命令、数据库 Migration 版本、测试数据摘要、requestId／decisionId／analysisId、原始输出路径和未覆盖项。敏感输出先脱敏，原始秘密不得进入证据包。

## 2. 验收前置

1. 相关 ADR／跨域契约已正式批准；proposed 草案不能作为生产验收依据。
2. 开发 Task Order 明确负责目录、共享文件、Migration、Demo、命令和回滚；本设计任务不授权代码或生产操作。
3. 隔离环境具备两个租户、至少三类用户、无权限用户、可撤销共享、测试 PDP／CA 和可重置 PostgreSQL。
4. 测试数据包含六类资产、多版本、多标签、Deprecated、跨资产 Variant 异常样本、hard／weak／derived 边、大图、TaskRun 来源和敏感信息夹具。
5. 秘密夹具使用明显无效的测试值；真实凭证不写入代码、文档或测试输出。
6. 每片先跑专属测试，再串行集成共享入口；QA 独立复现，Manager 做集成验收，Human 做业务政策验收。

## 3. 正常业务闭环

| ID | 需求／切片 | 场景与步骤 | 预期结果 | 等级 |
| --- | --- | --- | --- | --- |
| AC-CAT-01 | AST-001／S1 | 创建六类资产，带 tags/source/license；按 kind、名称、标签、owner、状态组合筛选并翻页 | 元数据完整；结果来自全量服务端查询；排序稳定，无重复／漏页 | E1＋浏览器 |
| AC-CAT-02 | AST-001／S1 | 打开详情、版本、引用、评估、共享和审计页签 | 精确 versionId／digest、状态和授权内引用一致；requestId 可诊断 | E1＋浏览器 |
| AC-FREEZE-01 | AST-002／S2 | 创建 Draft，编辑，冻结，查询内容和 digest | 生成 Active AssetVersion；规范化内容 digest 稳定；Draft revision 推进 | E1 |
| AC-FREEZE-02 | AST-002／S2 | 对相同规范化内容调整无意义 JSON 键序后冻结 | 按契约得到相同 digest／幂等结果；无重复意外版本 | E0＋E1 |
| AC-LIFE-01 | AST-003／S2 | Active 版本指定替代并 deprecated，再查历史引用 | 新生产引用拒绝；旧 RolePackage／Artifact／Release／Assignment 引用和 digest 不变 | E1，跨域联调 |
| AC-TOOL-01 | AST-004／S3 | 创建 Tool 精确 runtimeBinding 和输入输出 Schema，评估后冻结 | 构建与评估使用同一绑定；证据含 environmentClass | E1 |
| AC-CONNECTOR-01 | AST-004／S3 | 保存 Connector secretRef／数据范围，运行只读发现，采纳建议 | 不存秘密原文；发现不改 frozen 版本；采纳创建新 Draft | E1 |
| AC-SCHEMA-01 | AST-005／S4 | 注册 Schema 及精确 imports，执行指定方向／模式兼容验证 | validationId 包含 pathDiff、闭包 digest、validatorVersion 和结构化结论 | E0＋E1 |
| AC-SCHEMA-02 | AST-005／S4 | 字段 sourcePath 绑定 exact termVersionId，查看历史 | 绑定可追踪；术语新版本不静默改变旧绑定 | E1＋浏览器 |
| AC-ONT-01 | AST-006／S5 | 创建术语、关系、映射并评审；废弃术语指定替代 | approved 映射可生产引用；历史版本保持；替代链有效 | E1＋浏览器 |
| AC-VARIANT-01 | AST-007／S6 | 对允许的 Skill／Prompt 创建 Variant，修改 overlay 并物化 | same-asset、kind、digest、来源 revision 和 derived 边正确 | E1 |
| AC-VARIANT-02 | AST-007／S6 | parent 升级后 rebase，无冲突再物化 | 产生新 variantRevision；旧物化历史保留；新键对应新 parentDigest | E1 |
| AC-GRAPH-01 | AST-008／S7 | 建立 hard／weak／derived 精确依赖并查询图 | 关系类型和路径正确；只返回授权节点；游标稳定 | E1 |
| AC-IMPACT-01 | AST-008／S7 | 对 Schema／本体变更创建影响分析 | analysisId 持久化；含 direct／indirect／runtime、证据、建议、snapshotAt 和依赖摘要 | E1＋跨域 |
| AC-CAND-01 | AST-009／S8 | 从 TaskRun 收集 Candidate，脱敏、通用化、评审、回归、Handoff | 全部门禁有证据；只创建普通 AssetDraft，仍需冻结／评估 | E1，真实来源为 E2 |

## 4. 异常、边界与专业规则

### 4.1 版本与依赖

| ID | 场景 | 预期结果 |
| --- | --- | --- |
| AC-ERR-01 | 使用 latest／stable 创建 RolePackage、Variant parent 或依赖 target | 422 FLOATING_VERSION_FORBIDDEN，无引用落库 |
| AC-ERR-02 | 非法／大小写混合 kind、Tool Variant、缺失 replacedBy | canonical 规范化按契约处理；非法操作 422，不绕过专业校验 |
| AC-ERR-03 | 依赖形成硬环 | 422 DEPENDENCY_CYCLE，返回授权范围内完整路径和关系类型 |
| AC-ERR-04 | 弱／派生关系跨越不同策略边界 | 按批准矩阵处理，不用通用硬环规则误判；结果可复验 |
| AC-ERR-05 | 删除已被引用版本或直接 UPDATE frozen content | 数据库拒绝；原 digest、历史引用和审计不变 |

### 4.2 Schema 兼容矩阵

至少执行以下变更，并分别记录 producer／consumer 使用方向和 backward／forward／full：

| ID | 变更 | 必须验证的结论 |
| --- | --- | --- |
| AC-SCHEMA-ERR-01 | 新增可选字段 | 按方向给出预期兼容，不因“新增”一律判安全 |
| AC-SCHEMA-ERR-02 | 新增必填字段 | 对受影响方向判不兼容，path 精确到字段 |
| AC-SCHEMA-ERR-03 | 删除字段／必填变可选 | 按方向分别计算，不共用单一布尔值 |
| AC-SCHEMA-ERR-04 | 类型变化、enum 收窄、additionalProperties 收紧 | 结构化 changeType 和原因正确 |
| AC-SCHEMA-ERR-05 | import 缺失、版本漂浮、循环、digest 不符 | 阻断或明确 partial；循环给完整路径，不无限递归 |
| AC-SCHEMA-ERR-06 | 同输入不同 validatorVersion | 证据分开保存；不得覆盖旧结论或声称结果可直接比较 |

### 4.3 本体与 Variant

| ID | 场景 | 预期结果 |
| --- | --- | --- |
| AC-ONT-ERR-01 | stableUri 冲突、replacedBy 环、domain／range 不匹配、基数破坏 | 422 和精确路径；破坏影响可在 S7 复现 |
| AC-ONT-ERR-02 | 未评审 mapping／自动 Modeling 候选作为 hard dependency | 生产准入拒绝；只允许建议／弱关系 |
| AC-VARIANT-ERR-01 | parent 属于另一 asset／租户或无权限 | 创建拒绝，数据库约束与服务错误一致，不泄露 parent 内容 |
| AC-VARIANT-ERR-02 | overlay 覆盖 runtimeBinding、权限、秘密或其他禁改字段 | 422，字段路径安全返回，无版本物化 |
| AC-VARIANT-ERR-03 | base／parent／overlay 三方同路径冲突 | 409 VARIANT_REBASE_CONFLICT，结构化冲突可逐项解决 |
| AC-VARIANT-ERR-04 | mergeRules 或 materializerVersion 改变 | 物化键改变；不错误复用旧输出 |

### 4.4 Candidate 与发现

| ID | 场景 | 预期结果 |
| --- | --- | --- |
| AC-CAND-ERR-01 | 未脱敏、未通用化、未评审、缺回归任一情况 Handoff | 409 CANDIDATE_GATE_BLOCKED，列安全阻断原因，无 Draft |
| AC-CAND-ERR-02 | sourceTaskRunId 相同但 sourceDigest 改变 | 不复用旧候选；按契约创建新候选或报冲突并审计 |
| AC-CAND-ERR-03 | 模拟回归冒充真实运行 | environmentClass 阻止升级；E2 门禁仍未满足 |
| AC-CONN-ERR-01 | 发现结果与当前 Draft revision 不一致 | 采纳冲突，不覆盖他人修改 |
| AC-CONN-ERR-02 | 风险提升或 Schema 不兼容 | 旧评估失效，新生产消费阻断，需重评／审批 |

## 5. 越权、安全与撤权

### 5.1 跨租户与对象权限矩阵

每个用例至少覆盖同租户有权限、同租户无对象权限、跨租户无共享、跨租户有 read、有 consume、已过期、已撤销七种主体。

| ID | 入口 | 步骤与预期 |
| --- | --- | --- |
| AC-AUTH-01 | 目录／筛选／分页 | 只返回 filter 可见资产；不能通过标签、owner、总数或游标推断无权对象 |
| AC-AUTH-02 | 详情／版本／原文／导出 | metadata、content、export 分权；未授权响应不泄露存在性和敏感差异 |
| AC-AUTH-03 | Variant 列表／diff／rebase／物化 | parent 和 Variant 双重授权；read 不等于 materialize，跨租户共享不可编辑 |
| AC-AUTH-04 | 依赖图／影响分析 | 每一跳和 RolePackage 等末端引用过滤；不通过节点数、环路径或分析项泄露 |
| AC-AUTH-05 | RolePackage 创建 | 每个精确版本重新执行 consume PEP；目录曾可见或 read grant 不能代替 consume |
| AC-AUTH-06 | Knowledge 文档／快照／检索 | principal 来自服务端；请求体伪造他人 principal 无效；原文 GET 有对象 PEP |
| AC-AUTH-07 | ShareGrant | 仅所有者可授权且不超自身权限；不可再共享；过期和撤销下一请求生效 |
| AC-AUTH-08 | Candidate／TaskRun | 无来源权限不可收集、读取或 Handoff；来源撤权后 Candidate Blocked |
| AC-AUTH-09 | PDP 超时／不可用 | 写操作 fail-closed；读操作按批准策略拒绝或安全降级，不使用旧全量缓存放大权限 |

### 5.2 秘密与敏感信息

| ID | 场景 | 预期 |
| --- | --- | --- |
| AC-SEC-01 | Draft、Tool、Connector、Variant、TaskRun 中放入无效测试私钥／token | 按规则阻断；错误只含规则 ID／安全 path，不反射秘密 |
| AC-SEC-02 | 查询 API、审计、指标、浏览器网络面板和导出 | 无秘密原文；secretRef 也只对授权主体显示 |
| AC-SEC-03 | 已冻结版本发现秘密 | 立即阻止新消费、撤销授权并进入凭证作废流程；不改写历史、不删除审计 |
| AC-SEC-04 | 审计拒绝事件 | 含 actor／action／object／decisionId／policyVersion／requestId，无敏感 payload |

## 6. 并发、幂等与一致性

| ID | 场景 | 并发方式 | 预期结果 | 等级 |
| --- | --- | --- | --- | --- |
| AC-CON-01 | 两客户端同 revision 更新 Draft | 同时 PUT／PATCH | 仅一个成功；另一个 409；无丢失更新 | E1 |
| AC-CON-02 | 同 Draft 并发 freeze | 同事务竞争 | 一个规范结果；重试按幂等契约返回同 versionId | E1 |
| AC-CON-03 | 同 key 同载荷重试 | 顺序＋并发 | 返回首结果，副作用只一次 | E1 |
| AC-CON-04 | 同 key 不同载荷／不同 actor／tenant／route | 组合请求 | 同作用域异载荷 409；不同作用域不错误串用响应 | E1 |
| AC-CON-05 | 同 Variant 并发 rebase／编辑 | 同 revision | 一个成功，另一个冲突；追加历史完整 | E1 |
| AC-CON-06 | 同 materializationKey 并发物化 | 多进程请求 | 唯一 outputVersionId／Materialization；无重复副作用 | E1 |
| AC-CON-07 | Modeling Candidate 同 revision PUT | 两浏览器请求 | SQL revision 条件生效，不覆盖；旧评审不能覆盖新 revision | E1 |
| AC-CON-08 | 共享撤销与消费并发 | 撤权后立即新请求 | 新请求拒绝；已有事务按批准线性化策略，审计可解释 | E1 |
| AC-CON-09 | 影响分析期间资产变化 | 分析同时创建新版本／边 | 分析对应 snapshotAt／摘要；不阻塞正常业务，不修改资产 | E1 |

## 7. Migration、兼容与回滚演练

### 7.1 Expand／Backfill／兼容

| ID | 场景 | 预期 |
| --- | --- | --- |
| AC-MIG-01 | 在含现有资产、版本、依赖、Variant、Studio 数据的副本执行 expand | Migration 可重复、顺序正确；旧服务仍可按兼容设计读写 |
| AC-MIG-02 | kind 大小写、tags/source/license、digest 和专业详情 backfill | 规范化可复验；重复／异常进报告，不静默删除或改写历史 |
| AC-MIG-03 | AssetVersionContent backfill 后双读 | 新旧服务读取同 digest；异常版本隔离且不可新消费 |
| AC-MIG-04 | 添加 FK／UNIQUE／CHECK／触发器 | 先发现非法历史；约束上线后非法写入被数据库拒绝 |
| AC-MIG-05 | 旧服务＋新服务并行兼容窗口 | 旧接口不绕过新权限和不可变约束；必要时旧写入口关闭 |
| AC-MIG-06 | 大数据量索引和图查询 | 无长时间不可接受锁表；具体阈值经容量评审，执行计划和耗时留证 |

### 7.2 回滚

| ID | 故障 | 回滚／roll-forward 预期 |
| --- | --- | --- |
| AC-RB-01 | 新目录／专业 UI 异常 | 关闭 feature flag；API 和权限边界不回退为未授权旧读取 |
| AC-RB-02 | 冻结／物化服务异常 | 停止相关写，目录只读；已创建 frozen content、引用和审计保留 |
| AC-RB-03 | 授权规则错误 | 立即撤权／禁用共享，roll-forward 修复；不删除拒绝／允许审计 |
| AC-RB-04 | 专业 validator 异常 | 阻断需要该证据的冻结／消费；不默认判兼容 |
| AC-RB-05 | 分析任务异常 | 取消新任务，历史快照只读；新分析使用新 analysisId，不自动改资产 |
| AC-RB-06 | 破坏性 contract 后发现问题 | 按预先批准 roll-forward 恢复兼容，不承诺 down SQL 能恢复已删数据 |

每次演练记录恢复点、恢复时间、未恢复项和业务可见影响。代码回滚与数据保留分开验收。

## 8. 浏览器与可访问性验收

### 8.1 七类状态

对目录、版本、Schema、本体、Variant、影响分析、Candidate 至少各执行：

1. 加载：有明确骨架／进度，不重复提交。
2. 空：区分无数据与筛选无结果，提供安全下一步。
3. 失败：显示可理解错误和 requestId，重试不造成重复副作用。
4. 无权限：不显示敏感数据，不与空态混淆，不通过页签计数泄露。
5. 部分降级：partial／truncated 明示，禁止全绿“全部安全”。
6. 异步：queued／running／succeeded／failed、analysisId／validationId 可恢复查询。
7. 冲突：revision／rebase／幂等冲突提供重取和解决路径，不覆盖他人修改。

### 8.2 交互与可访问性

| ID | 场景 | 预期 |
| --- | --- | --- |
| AC-UI-01 | 服务端组合筛选、翻页、刷新、浏览器前进后退 | 查询状态一致，无本地前 100 条假筛选 |
| AC-UI-02 | 全键盘完成创建、冻结、映射评审、冲突解决、Candidate Handoff | 焦点可见、顺序正确、模态焦点受控、错误可定位 |
| AC-UI-03 | 大图／长 path diff | 提供列表／表格降级、分页和文本标签，不只靠颜色或图形 |
| AC-UI-04 | 重复点击冻结／物化／Handoff、断网重试 | 幂等，无重复版本／Draft；用户能看到最终结果 |
| AC-UI-05 | 无权限／撤权后已在页面上的下一次操作 | API 拒绝并更新 UI，旧页面缓存不能继续读敏感内容 |

浏览器证据保留测试版本、浏览器版本、关键截图／ trace（脱敏）、控制台与网络错误摘要。截图本身不替代断言结果。

## 9. E2 真实运行时验收

E2 需单独 Task Order、受控测试实例和 Human 批准，不在本设计任务执行。

| ID | 场景 | 真实系统步骤 | 通过证据 |
| --- | --- | --- | --- |
| AC-E2-01 | Tool runtimeBinding 消费 | DSH／节点按 RolePackage 中精确 Tool versionId／digest 加载并执行受控只读 Tool | 实际加载 digest 与资产一致；结果、日志和 requestId 关联 |
| AC-E2-02 | Schema／评估失效 | 真实运行前替换为不兼容或 deprecated 版本 | 新消费被阻止；旧评估不能被误用 |
| AC-E2-03 | Connector 分层健康与发现 | 对受控真实 Connector 做配置、认证、能力和只读发现 | 分层状态真实；发现仍只生成 proposal，不直接改资产 |
| AC-E2-04 | TaskRun Candidate | 从真实受控 TaskRun 收集、脱敏、回归、Handoff 并冻结 | sourceTaskRunId／digest 可验证；证据等级正确；无一键生产发布 |
| AC-E2-05 | 跨租户消费与撤权 | 真实节点先经共享 consume，再撤销并重试 | 撤权后下一真实请求拒绝；decisionId 和运行日志一致 |
| AC-E2-06 | 影响到 Assignment | 变更资产并分析与真实 RolePackage／Release／Assignment 对照 | direct／indirect／runtime 路径无漏报；不完整时明确标记 |

真实模型、外部系统、测试 CA 或模拟 Provider 必须分别标注，不得相互替代。

## 10. E3 有条件验收计划

E3 不是当前承诺，也不默认执行。仅当 Human 批准企业环境和演练范围后进行：

- 企业 IdP／SSO 组映射、角色变更和令牌撤销后的资产权限。
- 生产共享、撤权、deprecated 和高风险 Tool 审批政策。
- 长周期审计保留、证据查询和大规模图分析表现。
- PDP 不可用、数据库故障、节点断连等长期或生产故障策略；不能为了测试破坏未批准的生产数据。
- 秘密泄露应急、凭证作废、历史版本保留和业务通知流程。

E3 前必须另列环境、窗口、监控、停止条件、数据保护和回滚负责人；未执行项持续标 NOT RUN。

## 11. 性能与规模验证

以下为建议验证起点，正式阈值待容量评审：

1. 在隔离数据集构造单租户 100,000 definitions，验证常用目录筛选和游标，记录执行计划、p95 和资源使用。
2. 构造超过同步预算的图，验证节点／边／深度限制、异步转换和 partial／truncated；不能把超时后的空图当成功。
3. 构造深层 Schema imports 和大 path diff，验证字节、文件数、深度和耗时预算。
4. 对 PEP 逐对象与 scope 下推两种实现做容量比较，选择不泄露且可扩展的方案。
5. 压测数据不含真实秘密；报告不将建议目标写成既已达标。

## 12. 验收证据模板与退出条件

### 12.1 单用例记录

```text
Case ID：
Requirement / Slice：
Build commit / Migration version：
Evidence level：E0 / E1 / E2 / E3
Environment / fixtures：
Executed command / browser flow：
Actual result：
Evidence path：
requestId / decisionId / validationId / analysisId：
Sensitive-data redaction：
Uncovered items：
QA / Manager / Human decision：
```

### 12.2 切片退出条件

- 本片所有正常、异常、越权、并发和 Migration 用例有实际结果；失败项修复或有 Manager／Human 明确阻断决定。
- 浏览器七类状态和键盘路径通过，固定夹具与真实证据分级准确。
- 回滚演练完成，未恢复项明确；无可利用的跨租户或秘密泄露。
- 文档、Demo、API／DB 契约和实际行为一致；QA 独立验收、Manager 集成验收、Human 业务验收分别记录。

### 12.3 REQ-AST 整体退出条件

九条需求都有对应闭环证据，EAAGP-002／003 跨域联调完成，E2 真实运行消费通过或有明确未验收保留。任何 E3 未执行项不得被文字省略为“全部验收”。

## 13. 当前状态声明

本计划编制过程中未执行测试、Migration、浏览器、真实 DSH／模型／节点、企业身份或生产验证。当前唯一可交付结论是验收路径已定义，待实施与独立验收；不是 QA 通过、Manager 集成通过或 Human 业务验收通过。
