# EAAGP 二期业务与 UI 草案 v0.1

- 文档状态：**DRAFT / 待 Human 评审**（不是设计基线，不构成开发授权）
- 阶段：Phase 2 阶段二（业务方案与 UI/UX 草案）
- 输入来源：
  - `.tmp/phase2-docs/doc1_Asset 设计思考.txt`
  - `.tmp/phase2-docs/doc2_asset推进计思考.txt`
  - `.tmp/phase2-docs/doc3_ASSET与MKT的定位与整体思考.txt`
  - `.tmp/phase2-docs/doc4_Ontology 思考.txt`
  - `docs/planning/EAAGP-PHASE2-方向草案-v0.1.md`（重点 §0/§1/§3/§6）
- 一期现状参考：E3-7 / C2 / OBS 已交付；控制台真实页面见 `console/src/components/platform/`。
- 约束：本文件只写业务与 UI 设计；不改代码、不 commit、不声称功能已完成；不虚构数据、不虚构截图。引用现有页面时只说明可复用组件与模式。
- 验证口径：本文件中的页面验收断言是**待实现后的验收定义**，不是当前通过结论；未执行项统一标 `NOT RUN`。

## 0. 执行摘要

1. **ASSET 与 MKT 是上下游，不合并、不互替**：ASSET 管“资产本身及其生产治理”，MKT 管“资产/Agent 产品如何被发现、申请、订阅和交付”。二者通过不可变版本、固定 digest、稳定 ID 和事件交接，不共享一套状态字段。
2. **两个独立状态机**：Asset 生命周期（DRAFT→VALIDATED→FROZEN→EVALUATED→APPROVED→PUBLISHED→DEPRECATED）与 MKT Listing 生命周期（DRAFT→SUBMITTED/IN_REVIEW→REVIEWED/PUBLISHED→SUSPENDED/WITHDRAWN/UNLISTED）各自演进；Listing 不能替代 Asset 发布，Asset 发布也不会自动生成 Listing。
3. **M1 主线建议**：Asset Center V2 底座 + Ontology M1（YAML→校验→冻结→评估→发布→RolePackage/BuildArtifact→SessionManifest 注入）。MKT 先冻结对象契约与后端模型，控制台只保留内部运营所需的最小页面，**不把消费者 Marketplace 作为 M1 验收范围**。
4. **M1 页面**：Asset Overview、Asset Registry、Asset Detail 六 Tab、Ontology Editor & Validation、Evaluation Center、Publication。依赖/血缘、类型注册、MKT 产品目录与申请订阅按 P1/P2 排期。
5. **四个“不等于”必须进入页面信息架构**：Published≠Assigned≠Loaded、Grant≠数据权限、Ontology 注入≠授权、Asset 发布≠Listing 上架。UI 不得用一个绿色状态或一个“已发布”文案掩盖差异。
6. **最需要 Human 拍板的业务问题**：二期主线 A/C、M1 首批资产类型、MKT UI 的开始时间、AssetPermission 的最小模型、Asset 与 Listing 生命周期联动的自动化程度（详见 §6）。

### 0.1 现状基线与设计边界（避免把目标写成已完成）

| 能力 | 当前工作树/一期现状 | 本草案的处理 |
|---|---|---|
| Asset Catalog / Draft / Version / Dependency / Impact | `AssetPages.tsx` 已接真实 API，包含 catalog、drafts/freeze、versions/evaluation、dependencies、impact、variants；状态字段与目标生命周期并非一一对应 | 作为 Registry/Detail 六 Tab 的重排基础；明确“生命周期投影”，不声称已实现七状态 |
| Ontology 工作台 | `OntologyWorkspace.tsx` 已有对象/关系、映射评审、统计、模型校验；尚无 YAML 源编辑、compiled JSON、版本 diff 的完整组合 | M1 复用工作台壳与校验证据，补 Source/Compiled/Validation/Version Diff；不删除现有能力 |
| MKT Listing / Grant | `governance/src/market/listing.ts`、`grant.ts` 与 `/api/v1/market/listings`、`/market/agent-grants` 已存在；Listing 状态为 DRAFT/IN_REVIEW/PUBLISHED/REJECTED/UNLISTED，Grant 状态已定义；`UsageGrantPages.tsx` 已接入 | 作为后端先行基础；UI 目标状态做映射，不按 Human 目标状态假装已全部实现 |
| AgentPackage / AgentPackageRelease / Application / Subscription | 当前未看到完整产品对象与消费者流程实现（以代码为准） | 归 P0 契约/P1/P2 UI；不假设已有 API |
| 组合/构建/发布/运行 | RolePackage/Build/Release/Approval/Assignment/Session 已有页面与链路 | 复用并强调 Published/Assigned/Loaded 分离 |
| 资产类型化详情表 | 一期以 Skill/RolePackage 等为主，Ontology/Knowledge/Tool/Context 类型化模型待补 | 设计通用六 Tab + 类型化 Definition 分派；类型化字段由 Architect 冻结 |
| 截图/数据 | 本文件不提供截图、不提供虚构指标 | 只引用现有组件/API 模式；验收断言待实现后执行 |

> 对象归属表与页面标注的“拥有对象”是**目标职责**，不等于当前数据库/API 已具备；以代码和 Task Order 为准。

---

## 1. 业务定位：ASSET 与 MKT 的职责与交接

### 1.1 一句话定位

> **ASSET** 是企业数字资产的**生产、治理、版本与发布中心**：把 Skill、Tool、Knowledge、Ontology、Schema、Context 等变成可校验、可冻结、可评估、可引用、可追溯的资产版本。
>
> **MKT** 是企业 Agent 产品的**产品化、发现、申请、订阅与分发入口**：把已发布的资产/组合包装成 AgentPackage/Listing，让租户用户发现、申请、获得 Grant，并触发交付。
>
> **SEC** 决定“是否允许”，**RUN/GW** 决定“如何真正执行”，四者通过契约协作，而不是互相持有对方的写权限。

### 1.2 模块职责边界

| 模块 | 核心定位 | 拥有对象（写权威） | 明确不负责 | 主要用户 |
|---|---|---|---|---|
| ASSET / Asset Center | 资产生产与治理 | Asset、AssetVersion、AssetDependency、AssetEvaluation、AssetPublication、AssetPermission、类型化定义（Ontology/Knowledge/Tool/Context/Schema/Prompt 等） | Marketplace Listing、用户申请/订阅、Grant 业务关系、PDP 决策、Runtime 执行 | 资产生产者、领域专家、评估者、资产管理员、安全审批者 |
| Composition / Build（现有逻辑层，不新增微服务） | 把资产版本固定成可交付组合 | RoleDefinition、RolePackage、BuildArtifact | 资产内容编辑、产品 Listing、运行时执行 | 角色/组合维护者、发布管理员 |
| MKT / Marketplace | Agent 产品化与分发 | AgentPackage、AgentPackageRelease、Listing、Application、Subscription、Grant（业务对象） | 底层资产版本治理、Asset 发布审批、PDP/PEP 决策、Runtime 装载 | 产品运营、租户管理员、消费者、审计员 |
| SEC | 审批、授权和信任治理 | Approval、Policy、PolicyDecision、Revocation、审计事实 | Asset/Listing/Grant 的业务内容维护 | 安全管理员、审批人、审计员 |
| RUN | 运行时交付与执行治理 | RuntimeAssignment、Session、SessionManifest、TaskRun、Lease、loadReport | 资产编辑、产品上架、审批决策 | 平台运维、运行值班、审计员 |
| GW | 工具/外部系统受控访问 | Tool Gateway Route/Invocation、ToolGrant、PEP 执行证据 | Tool 定义内容、资产发布、业务审批 | 工具管理员、平台运维、安全/审计 |

### 1.3 交接点契约（跨模块只认这些“接口事实”）

| ID | 交接点 | 提供方 → 消费方 | 交接内容 | UI 可见证据 | 断开时的表现 |
|---|---|---|---|---|---|
| HF-01 | 资产版本发布 | ASSET → Composition/MKT（只读） | `assetId`、`assetVersionId`、`contentDigest`、`publishedAt`、`type`、`status` | Asset Detail 的 Versions / Publication | 未 PUBLISHED 的版本不能进入 RolePackage/Listing 选择器 |
| HF-02 | 依赖闭包固定 | ASSET → Composition | `AssetDependency[]`、精确 `assetVersionId`、`contentDigest` | Dependencies Tab、BuildArtifact 摘要 | 依赖未闭合时禁止 Build |
| HF-03 | 可交付组合 | Composition → MKT/RUN | `RolePackage`、`PackageRelease`、`BuildArtifact`、`contentDigest`、签名/审批状态 | Build/Release 页面、Listing 的 source 区 | 没有 Release 不能创建 AgentPackageRelease/Listing |
| HF-04 | 产品版本固定 | MKT → Listing | `AgentPackageRelease` 引用 `PackageRelease`/`BuildArtifact`，记录 digest 与 evaluation | Listing Detail 的 Source/Pin 区 | 产品版本不可解析时 Listing 不能发布 |
| HF-05 | 申请/审批/Grant | MKT/SEC → MKT | Application、Approval、Grant 三个事实分开；Grant 固定 Listing revision + capabilities + subject | Application 状态、Grant 详情 | Approval 未通过不产生 ACTIVE Grant |
| HF-06 | 使用权交付 | MKT → RUN | Grant 摘要、`grantId`、`listingId/revisionNo`、能力子集、tenant/环境约束 | Grant 详情、Session/Assignment 引用 | 无有效 Grant 不能生成合法 Assignment/Session 交付 |
| HF-07 | 生命周期影响 | ASSET/MKT → 彼此（事件/只读查询） | 资产 DEPRECATED、Listing SUSPENDED/WITHDRAWN、Grant REVOKED 的影响提示 | 双方详情页的“影响/引用”区域 | 不得静默改对方状态；要显示影响并给出处理动作 |
| HF-08 | 运行证据 | RUN/GW → SEC/ASSET/MKT（只读） | Published/Assigned/Loaded、Tool 调用决策、失败原因 | Usage Tab、Session Observability、Tool 证据 | 不能把“已发布/已授权”写成“已加载/已成功” |

### 1.4 两类用户旅程

#### J1：资产生产者/治理者

**目标**：把一个业务能力/知识/语义模型变成“可被复用、可被审计、不会静默变化”的资产版本。

| 步骤 | 用户动作 | 系统反馈/门禁 | 页面触点 | 成功证据 |
|---|---|---|---|---|
| 1 | 从业务需求或数据字典开始，创建/导入资产 | 生成 AssetDefinition 与 Draft；未冻结前可编辑 | Asset Registry / Detail → Drafts | Asset ID、Draft revision |
| 2 | 编辑 YAML/定义/文件，或由 Agent 辅助生成草稿 | 语法、Schema、语义校验；错误定位到字段/行 | Ontology Editor / 类型编辑器 | 校验报告（不通过也有 evidence） |
| 3 | 触发校验 | 分层结果：SCHEMA/SEMANTIC/DEPENDENCY/READY_FOR_BUILD | Validation Tab / 右侧边界栏 | 每层 PASS/FAIL 与错误路径 |
| 4 | 冻结版本 | 生成不可变 AssetVersion + source/compiled digest；冻结后编辑必须新 Draft | Versions Tab / Publish 动作 | version、digest、冻结时间/人 |
| 5 | 运行类型化评估 | 技术/质量/安全/依赖评估；不同资产类型用不同 Evaluator | Evaluation Center / Versions | EvaluationRun、checks、digest 绑定 |
| 6 | 按风险提交审批（如需要） | SEC 审批；审批绑定 digest，不绑“最新” | Publication / Approval 状态 | Approval 决策与 payloadHash |
| 7 | 发布资产版本 | 只有冻结 + 评估通过 +（如需）审批通过才能 PUBLISHED | Release/Publish 页 | PUBLISHED 版本、不可变证据 |
| 8 | 被 RolePackage 引用 | 依赖选择器只允许 PUBLISHED 精确版本；禁止 latest | RolePackage / Build | 依赖与 BuildArtifact digest |
| 9 | 观察使用与影响 | 哪些 RolePackage/Release/Assignment/Session 使用；变更影响分析 | Usage / Dependencies / Impact | 引用列表与加载状态 |
| 10 | 废弃/替换 | DEPRECATED 阻止新引用；历史版本保留 | Detail / Publication | 废弃原因、历史引用保留 |

**关键体验要求**：生产者必须能清楚回答“我现在编辑的是草稿还是不可变版本”“我发布的是哪个 digest”“评估/审批是否绑定了同一 digest”“发布后谁在引用”。

#### J2：产品消费者/租户管理员

**目标**：发现企业批准的 Agent 产品，按组织和租户规则申请使用权，并在 Runtime 真正完成任务；同时理解“有使用权”不等于“有数据权限”。

| 步骤 | 用户动作 | 系统反馈/门禁 | 页面触点 | 成功证据 |
|---|---|---|---|---|
| 1 | 在 MKT 目录浏览已发布产品 | 只显示本人可见租户/范围内 PUBLISHED Listing；未上架资产不可见 | Product Catalog | Listing 卡片、发布版本、适用范围 |
| 2 | 查看产品详情 | 展示固定 AgentPackageRelease、能力范围、运行要求、Grant 约束、数据范围说明 | Product Detail | 产品版本与 pin 的 release/digest |
| 3 | 提交申请（或由租户管理员代申请） | Application 记录申请主体/组织/用途；重复申请幂等 | Application 表单 | Application ID、状态 |
| 4 | 等待 SEC 审批 | 审批中、通过、驳回、撤回均可见；审批绑定申请内容 hash | Application 状态 | Approval ID、payloadHash |
| 5 | 获得 Grant | Grant 固定 Listing revision + capability 子集 + 组织岗位（ORG_POSITION）+ 有效期 | Grant 列表/详情 | Grant ID、effectiveAt/expiresAt、capabilities |
| 6 | 使用产品（创建会话/任务） | 需通过 Runtime Assignment/Manifest；Grant 只是使用权，不是数据权限 | Session/任务启动入口 | SessionManifest、Grant 引用 |
| 7 | 实际访问数据/工具 | SEC PDP + GW/PEP 按数据范围、工具、参数再判定 | 运行证据/拒绝原因 | ALLOW/DENY 证据；不是 UI 绿标 |
| 8 | 续期/撤销/到期 | 续期生成新 revision；撤销立即影响后续使用；到期由 effectiveStatus 展示 | Grant 详情 | revocationEpoch、状态、审计 |
| 9 | 租户管理员查看使用情况 | 只可看本租户；可看已授权/未使用/被拒绝/即将到期 | Tenant/Audit 视图 | 租户隔离与统计口径 |

**关键体验要求**：消费者不得看到或修改资产内部定义；不得把 Grant ACTIVE 误读为“可读所有 MES 数据”；页面必须给出“下一步需要什么权限/审批”的明确解释。

### 1.5 RACI（设计层建议）

| 活动 | ASSET | MKT | SEC | RUN/GW | 说明 |
|---|---|---|---|---|---|
| 创建/编辑资产 | R/A | I | I | I | MKT 不维护资产版本 |
| 校验/冻结/评估 | R/A | I | C（安全策略） | I | 类型 Evaluator 由 ASSET 编排 |
| 资产发布审批 | C | I | A（如策略要求） | I | 审批事实归 SEC |
| 资产发布动作 | R/A | I | C | I | 只改变 Asset 状态 |
| AgentPackage/Release | C（只读资产） | R/A | I | I | MKT 不复制资产 |
| Listing 上架/下架 | I | R/A | C（审核） | I | Listing 生命周期独立 |
| 用户申请 | I | R/A | C | I | Application 归 MKT |
| 审批决策 | I | C | R/A | I | Approval 归 SEC |
| Grant 业务关系 | I | R/A | C（决策输入） | I | Grant 归 MKT，非 SEC 另建对象 |
| Runtime 交付/加载 | I | I | I | R/A | Published/Assigned/Loaded 分开 |
| 工具访问决策 | I | I | A（PDP） | R（PEP 执行） | Grant ≠ 数据权限 |

### 1.6 非目标（M1）

- 不做完整 Palantir 式图数据库/Ontology 推理引擎；不做可视化拖拽建模 Studio。
- 不做 MKT 计费、结算、跨企业交易；不把 Marketplace 做成资产版本库。
- 不让 UI 代替 PEP：页面隐藏按钮不是授权，深链仍需 403。
- 不用一个“已发布”字段同时表达资产发布、Listing 上架、Runtime 加载。

---

## 2. 端到端业务流程

### 2.1 Asset 流程：创建→校验→冻结→评估→审批→发布→被 RolePackage 引用

```text
[Asset Producer]  创建草稿 ──> 编辑/生成 ──> 提交校验
                                      │
                                      ▼
[ASSET 校验器]    Schema/Semantic/Dependency 校验 ──失败──> 返回 Draft（错误定位）
                                      │通过
                                      ▼
[Asset Producer]  冻结 AssetVersion（不可变 + source/compiled digest）
                                      │
                                      ▼
[ASSET Evaluator] 类型化评估（技术/质量/安全/依赖） ──失败/过期──> 不进入发布
                                      │通过
                                      ▼
[SEC Approver]    按风险审批（可选） ──驳回──> 返回 EVALUATED/拒绝记录
                                      │通过
                                      ▼
[ASSET]           PUBLISHED（可被引用，不等于已分配/已加载）
                                      │
                                      ▼
[Composition]     RolePackage 选择精确版本 ──> BuildArtifact 固定依赖与 digest
                                      │
                                      ▼
[Composition]     PackageRelease ──> Release/Assignment ──> SessionManifest
                                      │
                                      ▼
[RUN]             Session 加载 ──> loadReport 报告版本/digest ──> 真实任务使用
```

| # | 步骤 | 输入 | 输出/状态 | 门禁 | 异常/驳回/撤回 |
|---|---|---|---|---|---|
| A1 | 创建资产草稿 | 业务需求、类型、租户、Owner | AssetDefinition + Draft | 类型/租户/Owner 必填 | 重复 ID/跨租户 → 冲突提示 |
| A2 | 编辑 Definition | YAML/文件/配置 | Draft revision | 前端只做编辑，服务端校验为权威 | 保存冲突（revision CAS）→ 提示刷新合并 |
| A3 | 校验 | Draft | 分层 ValidationReport | Schema/Semantic/Dependency | 失败 → 停留 Draft，错误定位；不可冻结 |
| A4 | 冻结 | 校验通过 Draft | AssetVersion + digests | 冻结后不可改；新变更新 Draft | 并发冻结/重复冻结 → 409；digest 不一致 → 拒绝 |
| A5 | 类型化评估 | Frozen Version | EvaluationRun | 评估绑定 contentDigest | 失败/过期 → 不能发布；重跑生成新 run |
| A6 | 审批（如策略要求） | EvaluationRun | Approval 决策 | 审批绑定 payloadHash/digest | 驳回 → 保留评估版本，记录原因；可重新提交新审批 |
| A7 | 发布 | 冻结 + 评估通过 + 审批通过 | PUBLISHED | 只发布精确版本，不支持 latest | 发布冲突 → 刷新；发布后不可回写 |
| A8 | 被引用 | PUBLISHED Version | RolePackage/AssetDependency | 只接受精确 assetVersionId | 引用未发布/已废弃 → 阻断 |
| A9 | 构建/交付 | RolePackage | BuildArtifact/PackageRelease | 依赖闭包 + digest | 依赖缺失/跨租户 → 构建失败 |
| A10 | 运行加载 | Release/Assignment | SessionManifest/loadReport | 签名、版本、digest 校验 | 加载失败/漂移 → 显示 UNKNOWN/DRIFT，不冒充成功 |
| A11 | 废弃 | PUBLISHED Version | DEPRECATED | 禁止新引用，历史保留 | 已有引用继续按 pin 运行；需显示影响范围 |

**撤回/回滚规则（建议）**：

- 草稿/校验阶段：作者可撤回自己的 Draft；已冻结版本不可“撤回”，只能废弃或发新版本。
- 审批阶段：申请人可撤回审批请求；审批人驳回后不自动删除资产，回到可修正状态。
- 发布后：不提供“原地回滚”；回滚 = 发布一个指向旧内容的新版本，或修改引用到旧版本并重新构建。
- 废弃：只阻止**新引用**；已存在 BuildArtifact/Session 按固定版本继续，除非安全策略要求终止。

### 2.2 产品流程：AgentPackage 组合→Release→Listing→申请→审批→Grant→交付/会话

```text
[Product Ops/MKT] 选择已发布资产/组合 ──> AgentPackage（产品身份）
                                      │
                                      ▼
[Composition]     PackageRelease/BuildArtifact（固定依赖闭包）
                                      │
                                      ▼
[MKT]             AgentPackageRelease（产品可交付版本，记录 release/digest）
                                      │
                                      ▼
[MKT]             Listing Draft ──> 提交审核 ──> SEC 审核/审批
                                      │                     │驳回
                                      │                     ▼
                                      │                 REJECTED（可修改再提交）
                                      ▼通过
[MKT]             PUBLISHED Listing（只展示固定 AgentPackageRelease）
                                      │
                                      ▼
[Consumer/Tenant] 浏览目录 ──> 查看详情 ──> 提交 Application
                                      │
                                      ▼
[SEC]             审批 Application ──驳回/撤回──> 申请结束
                                      │通过
                                      ▼
[MKT]             Grant（固定 Listing revision + capabilities + org position + 有效期）
                                      │
                                      ▼
[RUN]             Assignment/SessionManifest ──> Session 加载 ──> 任务执行
                                      │
                                      ▼
[SEC/GW]          PDP/PEP 每次数据/工具访问再判定（Grant ≠ 数据权限）
```

| # | 步骤 | 输入 | 输出/状态 | 门禁 | 异常/驳回/撤回 |
|---|---|---|---|---|---|
| P1 | 组合产品 | 已发布资产/包 | AgentPackage | 资产必须 PUBLISHED 且精确版本 | 引用未发布资产 → 阻断 |
| P2 | 生成可交付版本 | AgentPackage + PackageRelease/BuildArtifact | AgentPackageRelease | 依赖闭包/digest/评估 | Build 失败/评估未通过 → 不能上架 |
| P3 | 创建 Listing Draft | AgentPackageRelease | Listing DRAFT | 产品版本已固定；来源可读 | 无权限/跨租户 → 403 |
| P4 | 提交审核 | Listing Draft | SUBMITTED/IN_REVIEW | 来源冻结、依赖闭合、评估 PASSED；审批 kind 匹配 | 评估 STALE/NOT_CURRENT → 409；来源变化 → 重新提交 |
| P5 | SEC 审核 | Listing Revision | REVIEWED/REJECTED/PUBLISHED | 审批绑定 revision digest/payloadHash | 驳回 → 保留草稿/修订；撤回 → 申请结束 |
| P6 | 上架 | 审核通过 | PUBLISHED Listing | 只对可见租户/范围 | 重复发布 → 幂等；现有约束下 UNLISTED 后不能再提交修订；重新上架需新增能力/决策 |
| P7 | 浏览/发现 | PUBLISHED Listing | Product Detail | 只展示可见范围与固定版本 | 无权限 → 403；下架 → 从目录移除但保留直达提示 |
| P8 | 申请 | Listing Revision | Application | 主体/租户/用途；防重复 | 重复申请幂等/提示已有申请；撤回 → WITHDRAWN |
| P9 | 审批申请 | Application | Approval 决策 | 审批与申请内容 hash 绑定 | 驳回/过期 → 不生成 Grant；过期需重新申请 |
| P10 | 发 Grant | 审批通过 + Listing PUBLISHED | Grant DRAFT→PENDING_APPROVAL→ACTIVE | 固定 revision/digest、能力为子集、组织岗位有效 | Listing 下架/版本不发布 → 拒绝；并发 → revision CAS |
| P11 | 交付/会话 | ACTIVE Grant + Assignment | SessionManifest/Session | 签名、版本、租户、资源约束 | 无可用资源/加载失败 → 显示失败原因，不伪造 Ready |
| P12 | 使用/撤销/到期 | Session/Task + Grant | Loaded/Used/REVOKED/EXPIRED | 每次工具/数据访问走 PDP/PEP | 撤销立即影响后续调用；到期 effectiveStatus=EXPIRED |

**关键边界（必须进入页面）**：

| 边界 | 业务含义 | UI 表现 | 禁止 |
|---|---|---|---|
| Published ≠ Assigned | 资产已发布，不代表已分发到目标环境 | Asset Detail 显示 PUBLISHED；Build/Release/Assignment 才显示分发状态 | 在资产列表用“已发布”暗示已可用于某个 Runtime |
| Assigned ≠ Loaded | 已分配，不代表 Session 实际加载成功 | Session Observability 显示 loadReport/版本/digest；失败显示 UNKNOWN/DRIFT | 把 Assignment 成功写成“已加载” |
| Grant ≠ 数据权限 | 获得产品使用权，不代表可读所有业务数据 | Grant 详情显示能力/数据范围；运行时告警“仍需 PDP/PEP” | 用 Grant ACTIVE 绿色标记代表数据授权 |
| Ontology 注入 ≠ 授权 | 语义模型已加载，不代表可访问实例数据/工具 | Ontology 详情显示“语义定义”；工具调用另显示决策 | 在 Ontology 页显示“已授权数据” |
| Approval ≠ Grant | 审批通过只是决策事实，Grant 还要激活/生效 | Application/Approval 与 Grant 分开展示 | 审批通过即显示“已授权使用” |
| Asset Publish ≠ Listing Publish | 资产可复用，不代表产品可发现/可申请 | 两个导航区、两个状态徽标、两个时间线 | 资产发布后自动出现在 MKT 目录 |

### 2.3 异常、驳回、撤回清单（页面必须可复现）

| 场景 | 触发 | 用户可见 | 页面动作 | 备注 |
|---|---|---|---|---|
| 校验失败 | YAML/Schema/Semantic 错误 | 错误列表 + 路径/行号；保留草稿 | 修正后重新校验 | 不能用“保存成功”替代校验 |
| 冻结冲突 | 并发编辑/重复冻结 | 409 冲突 + 最新 revision | 刷新/基于最新版另存 | 不静默覆盖 |
| 评估失败/过期 | 类型 Evaluator 失败或 digest 变化 | 失败 checks/证据；禁止发布 | 重跑/修版本 | 不伪造分数 |
| 审批驳回 | SEC/审批人驳回 | 驳回原因、时间、审批人 | 修改后重提 | 保留历史 |
| 发布冲突 | 版本已发布/状态变化 | 409 + 当前状态 | 刷新；不允许重复发布 | 幂等 |
| 引用阻断 | 引用未发布/已废弃/跨租户 | 选择器禁用 + 原因 | 选择合法版本 | 禁止 latest |
| Listing 驳回 | SEC 审核不通过 | 修订状态 REJECTED/原因 | 修改后重新提交 | 不应删除历史 revision |
| 申请重复 | 同主体/同 Listing/revision | 已有申请提示 | 查看已有申请 | 幂等键 |
| 审批过期 | 审批 TTL 到期 | 410/EXPIRED；申请结束 | 重新申请 | 不自动续批 |
| Grant 冲突 | Listing/版本不可用、能力超集、岗位失效 | 409/GRANT_* 错误 | 修正申请/撤销 | 能力只减不增 |
| 下架/撤回 | Listing UNLISTED/WITHDRAWN | 目录移除；直达显示下架 | 重新上架走新 revision/审批 | 不自动恢复旧申请 |
| Grant 撤销 | 安全/管理员撤销 | 状态 REVOKED、epoch+1 | 重新申请/续期 | 立即影响后续调用 |
| 加载失败 | Runtime 不可用/签名/digest 不匹配 | Session 失败/UNKNOWN | 重试/故障排查 | 不冒充 Ready |
| 工具拒绝 | PDP/PEP 拒绝 | 拒绝码/证据 | 申请权限/修正参数 | Grant 不等于数据权限 |

---

## 3. 两套状态机的界面含义与操作

### 3.1 Asset 生命周期（ASSET 写权威）

> 目标状态机来自 Human 文档；现有实现并非每个状态都有独立字段（`asset_definition.status` 现有 draft/active/deprecated，冻结/评估在 `asset_version`）。M1 UI 建议先做“生命周期投影”，不要把不存在的状态写成已完成。

| 状态 | UI 标签/含义 | 进入条件 | 可执行操作 | 角色 | 证据/可见信息 | 下一步 |
|---|---|---|---|---|---|---|
| DRAFT | 草稿（可编辑） | 创建 Draft / 修改已冻结资产 | 编辑、保存、校验、放弃 | 资产编辑者 | Draft revision、更新时间 | 校验通过 → VALIDATED |
| VALIDATED | 校验通过（仍可编辑） | 分层校验通过 | 修改（会回到未校验）、冻结 | 资产编辑者 | 校验报告、schema/semantic/dependency | 冻结 |
| FROZEN | 已冻结（不可变） | 冻结 Draft | 查看 digest、发起评估；新变更开新 Draft | 资产编辑者 | version、source/compiled digest、冻结人/时间 | 评估 |
| EVALUATED | 评估通过 | 类型化评估 PASSED 且绑定 digest | 提交审批（如需）、发布（如无需审批） | 评估者/资产管理员 | EvaluationRun、checks、digest | 审批或发布 |
| APPROVED | 审批通过（如策略要求） | SEC 审批通过并绑定 payloadHash | 发布 | 审批人/发布者 | Approval ID、payloadHash、决策时间 | 发布 |
| PUBLISHED | 已发布（可引用） | 冻结+评估+（如需）审批通过 | 查看引用、被 RolePackage 选择；废弃 | 发布者/消费者（只读） | 发布时间、版本、digest、引用数量 | DEPRECATED |
| DEPRECATED | 已废弃（停止新引用） | 发布者/管理员废弃 | 查看历史、处理引用影响；不可恢复为 PUBLISHED | 资产管理员 | 废弃原因/时间、历史引用 | 新版本替代 |

**状态机约束（界面应阻止/解释）**：

- DRAFT 不能直接被引用；UI 的 RolePackage 版本选择器不出现。
- FROZEN 版本不可编辑；点击“编辑”必须创建新 Draft，而不是覆盖。
- EVALUATED 必须绑定同一个 `contentDigest`；digest 变化后评估失效。
- APPROVED 是**按策略可选**；无审批策略时可 EVALUATED→PUBLISHED，但 UI 必须显示“未要求审批”而不是伪造 APPROVED。
- PUBLISHED 不可回退；DEPRECATED 只阻止新引用；历史 Build/Assignment/Session 保留。
- `ASSIGNED/OBSERVED` **不是 Asset 状态机状态**；见 §3.5 的交付投影。

### 3.2 MKT Listing 生命周期（MKT 写权威）

> Human 目标状态：DRAFT→SUBMITTED→REVIEWED→PUBLISHED→SUSPENDED/WITHDRAWN。
> 现有代码 `governance/src/market/listing.ts` 实际状态为 `DRAFT | IN_REVIEW | PUBLISHED | REJECTED | UNLISTED`；Revision 为 `DRAFT | SUBMITTED | SUPERSEDED`。**M1 以现有 API 能表达的状态为准，UI 标签做语义映射；目标状态合并/重命名需 Architect 契约后再改。**

| 目标状态 | M1 UI 映射（现有） | 界面含义 | 可执行操作 | 角色 | 证据 |
|---|---|---|---|---|---|
| DRAFT | Listing DRAFT + Revision DRAFT | 产品草稿，未提交审核 | 编辑、保存、查看来源 pin、提交 | 产品运营 | revision、source refs、digest |
| SUBMITTED | Revision SUBMITTED / Listing IN_REVIEW | 已提交，等待 SEC 审核 | 查看审批进度、撤回（如允许） | 产品运营 | 审批 ID、payloadHash |
| REVIEWED | 审批已决策（通过/驳回）；现有无独立 REVIEWED | 审核结论已产生 | 通过后发布；驳回后修改 | 审批人/产品运营 | Approval 状态、决策时间 |
| PUBLISHED | Listing PUBLISHED | 可被发现/申请 | 查看、下架、发起新 revision | 产品运营 | 发布版本、可见范围、pin 的 release |
| SUSPENDED | 目标新增；M1 暂用 UNLISTED + 原因 | 暂停展示/申请，保留历史 | 恢复需新 revision/审批 | 产品运营/管理员 | 暂停原因、影响 Grant 列表 |
| WITHDRAWN | 目标新增；M1 暂用 UNLISTED/结束申请 | 主动撤回产品，不再接受新申请 | 重新上架走新流程 | 产品运营 | 撤回原因、历史 |
| REJECTED | Listing REJECTED | 审核未通过 | 修改后重新提交 | 产品运营 | 驳回原因 |
| UNLISTED | Listing UNLISTED | 已下架 | 查看历史；不可编辑新申请（现有约束） | 产品运营 | 下架时间/原因 |

**Listing 与 Revision 不要混为一个状态**：

- Listing 是产品身份；Revision 是某次可审核内容；Approval 是审核事实。
- 提交审核产生新 Revision；旧 Revision `SUPERSEDED`。
- 发布只能针对“当前已批准 Revision”；不能用“listing.status=IN_REVIEW”推断某个 revision 的具体审批结果。
- UI 用两个徽标：`Listing` + `Revision`；详情时间线显示 Approval 节点。

### 3.3 支撑对象状态（不替代两个主状态机）

| 对象 | 状态（现有/建议） | UI 位置 | 说明 |
|---|---|---|---|
| Approval | PENDING/APPROVED/REJECTED/EXPIRED/REQUESTED 等 | Application/Listing/Publication 时间线 | 审批事实；TTL 到期必须显示 EXPIRED，不得回落 PENDING |
| Application | DRAFT/SUBMITTED/APPROVED/REJECTED/WITHDRAWN/EXPIRED（建议） | MKT Application 队列 | 用户申请；重复申请幂等 |
| Subscription | 建议 PENDING/ACTIVE/SUSPENDED/CANCELLED（P2） | MKT Subscription | 二期建议仅关系，不做计费 |
| UsageGrant | DRAFT/PENDING_APPROVAL/ACTIVE/REJECTED/REVOKED/EXPIRED/SUPERSEDED | MKT Grant | 现有 `grant.ts` 已定义；必须固定 revision/capabilities |
| Runtime Delivery | 由 RUN 的 Assignment/SessionManifest/loadReport 表达 | RUN/Session Observability | 不是 MKT/ASSET 状态 |
| Tool 调用决策 | ALLOW/DENY/TIMEOUT/TERMINATED | 证据页 | GW/SEC 事实，不是 Grant 状态 |

### 3.4 两套状态机“互不替代”的界面规则

1. **导航分区**：Asset Center 与 MKT 分属不同一级工作区；Listing 不在 Asset Registry 里混排。
2. **对象 ID 分区**：`asset.*` / `assetVersion.*` 与 `listing.*` / `agentPackage.*` / `grant.*` 不共用详情路由。
3. **状态徽标分区**：Asset 详情只显示 Asset 生命周期；Listing 详情只显示 Listing/Revision；不得用同一个 `PUBLISHED` 徽标表达两者。
4. **操作权限分区**：资产编辑者不能发布 Listing；产品运营不能修改 AssetVersion。
5. **只读交叉链接**：Asset 详情可跳“引用它的 Listing”（只读）；Listing 详情可跳“pin 的 Release/资产版本”（只读）。
6. **影响提示而非自动改状态**：资产 DEPRECATED 时，已有 Listing 不在后台静默下架；Listing 详情显示“来源资产已废弃/影响范围”，由产品运营处置。
7. **时间线分开**：Asset Publication 事件、Listing 审核/上下架事件、Grant 生效/撤销事件分属不同时间线；可以并列，不合并成“产品已发布”。

### 3.5 交付投影：Published / Assigned / Loaded

| 投影 | 权威来源 | UI 位置 | 典型文案 | 反例 |
|---|---|---|---|---|
| Published | ASSET Publication | Asset Detail / Publication | “版本已发布，可被 RolePackage 引用” | 不能写“已部署/可使用” |
| Assigned | Composition/RUN Assignment | Build/Release/Deployment | “已分配到目标 Runtime” | 不能写“已加载成功” |
| Loaded | RUN loadReport/SessionManifest | Session Observability | “Session 已加载；版本/digest = …” | 不能仅凭 Assignment 显示绿色 |
| Used | RUN/TaskRun/GW 证据 | Usage Tab / Session | “最近使用时间/任务/调用结果” | 不能把加载写成任务成功 |
| Authorized | SEC PDP/GW PEP | 证据/决策详情 | “本次访问 ALLOW/DENY + 原因” | 不能用 Grant 状态冒充 |

### 3.6 状态与操作门禁（UI 建议）

- 只有满足前置状态才显示主动作；不满足时**显示禁用 + 原因**，不能只隐藏。
- 危险动作（废弃资产、撤销 Grant、下架 Listing）必须二次确认 + 影响范围。
- 所有状态变更显示操作者/时间/证据 ID/digest 前缀；不显示无法验证的“成功”。
- 长操作（评估/构建/发布）显示进行中与可取消边界，不把“已提交”显示为“已完成”。

---

## 4. 信息架构与页面清单

### 4.1 IA 树（建议）

```text
EAAGP 控制台
├─ 平台总览（现有）
├─ 资产中心 ASSET
│  ├─ 资产总览 Overview
│  ├─ 资产注册表 Registry
│  ├─ 资产详情 Asset Detail（六 Tab）
│  ├─ Ontology 编辑与校验（M1）
│  ├─ 评估中心 Evaluation Center（M1）
│  ├─ 发布与审批 Publication（M1）
│  └─ 依赖与影响 / 类型注册（P1）
├─ 产品市场 MKT
│  ├─ 产品目录 Catalog（P1/P2）
│  ├─ 产品详情 Product Detail（P1/P2）
│  ├─ Listing 工作台（P1 内部）
│  ├─ 申请与审批 Application（P2）
│  ├─ Grant 管理（P1/P2）
│  └─ 订阅 Subscription（P2）
├─ 知识与上下文（现有，P1 扩展）
├─ 组合与发布（现有 RolePackage/Build/Release/Approval）
└─ 运行中心（现有 Fleet/Tasks/Session/Observability）
```

### 4.2 页面清单（M1 必须有 / 后续）

| ID | 页面 | 目标用户 | 优先级 | 目的 | 依赖/现状 | 复用组件与模式 |
|---|---|---|---|---|---|---|
| A-OV-01 | Asset Overview | 资产管理员/治理者 | **M1** | 资产总量/类型/状态/待评估/待审批/异常/租户范围 | 现有 `OverviewPage` 指标/关注列表模式 | `PageHeading`、`Metrics`、`StatusTag`、attention list、`platform-notice` |
| A-RG-01 | Asset Registry | 生产者/管理员/审计 | **M1** | 搜索/筛选/浏览/进入详情；类型、状态、Owner、租户、版本 | 现有 `AssetPages` catalog/table/filter | `data-table`、`asset-workspace-tabs`、`StatusTag`、空/错/加载态 |
| A-DT-01 | Asset Detail（六 Tab） | 所有资产相关角色 | **M1**（Shell） | Overview/Definition/Versions/Dependencies/Evaluation/Usage 统一详情 | 现有 `AssetPages` 的 catalog/inspector/versions/deps/impact 可拆分 | `asset-context-bar`、tabs、`inspector`、`package-digest`、`ValidationEvidence` |
| A-ON-01 | Ontology Editor & Validation | 语义建模者/评估者 | **M1** | YAML 源 + compiled JSON + 分层校验 + 版本 diff + 依赖 | 现有 `OntologyWorkspace` 有 mapping/statistics/validation；需补 YAML/compiled/version diff | `studio-tabs`、`StudioAssetBrowser`、`StudioBoundary`、`ValidationEvidence`、`useStudio` |
| A-EV-01 | Evaluation Center | 评估者/发布者/审计 | **M1** | 跨资产类型评估运行、证据、重跑、stale/fail | 现有 `/api/v1/asset-evaluation-runs`；类型化 Evaluator 待补 | `Metrics`、`data-table`、`ValidationEvidence`、`StatusTag` |
| A-PB-01 | Publication | 发布者/审批人/审计 | **M1** | 资产冻结/评估/审批/发布历史与证据；与 Listing 发布明确区分 | 现有 publish/deprecate 动作；审批路径待接 | `asset-production-grid`、`package-stage-actions`、`platform-notice` |
| A-DP-01 | Dependency & Impact | 架构/发布者/管理员 | P1（只读可提前） | 依赖图、上下游影响、引用对象 | 现有 `AssetPages` dependencies/impact 已存在 | SVG graph、`data-table`、impact metrics |
| A-TY-01 | Asset Type Registry / Settings | 平台管理员 | P1 | 类型定义、Schema、Editor/Evaluator 注册 | Asset Model V2 依赖 | 表单/JSON 编辑器、`StudioBoundary` |
| M-CT-01 | Product Catalog | 租户用户/租户管理员 | P1/P2 | 发现已发布产品（内部/外部可见范围） | 现有 Listing API 有 PUBLISHED 查询；产品对象待补 | 卡片/列表、`StatusTag`、可见范围标签 |
| M-PD-01 | Product Detail | 租户用户/管理员 | P1/P2 | 固定 AgentPackageRelease、能力、运行要求、Grant 说明 | Listing detail API 可用；产品版本对象待补 | Detail 六段式、pin/digest 区、Grant 状态区 |
| M-LW-01 | Listing Workbench | 产品运营 | P1（内部） | 创建/编辑/提交 Listing；显示来源冻结/评估状态 | 现有 `listing-api` 可用（feature flag）；需 UI | `asset-production-grid`、`package-digest`、`ValidationEvidence` |
| M-AP-01 | Application Queue | 租户管理员/审批人 | P2 | 申请列表、详情、撤回、审批状态 | 后端对象待建 | 队列/详情、时间线、`StatusTag` |
| M-GR-01 | Grant Management | 租户管理员/安全/审计 | P1/P2 | Grant 列表/详情/激活/撤销/到期；组织岗位 | 现有 `UsageGrantPages` + `/market/agent-grants` 可复用 | `PageHeading`、`Metrics`、`FieldGrid`、Grant 状态、危险确认 |
| M-SB-01 | Subscription | 租户管理员 | P2 | 订阅关系/续期/取消（不含计费） | 后端对象待建 | 列表/详情、时间线 |
| A-PM-01 | Asset Permission / Tenant Scope | 资产管理员 | P1（M1 需只读/门禁；管理页 P1） | 资产可见性/编辑维护权限；租户隔离 | AssetPermission 待建 | 权限矩阵表、租户切换、403 说明 |

> **M1 页面边界**：A-OV-01、A-RG-01、A-DT-01（六 Tab Shell）、A-ON-01、A-EV-01、A-PB-01。A-DP-01 现有能力可作为只读 Tab/页面提前复用；A-TY-01/MKT 页面明确不是 M1。

### 4.3 关键页面规格

#### A-OV-01 Asset Overview（M1）

- 顶部：`PageHeading`（“资产中心 / 资产总览”）；租户/范围选择；刷新。
- 指标：资产总数、已发布版本、待评估、待审批、已废弃、按类型分布；**只显示真实 API 返回，不能臆造聚合**。
- 关注列表：校验失败、评估失败/过期、待审批、被 Listing 引用但已废弃、跨租户异常；点击下钻。
- 最近变更：发布/冻结/废弃（带 digest 前缀、操作者）。
- 空/错/无权限：沿用 `EmptyBlock/ErrorBlock/LoadingBlock`；未授权不显示统计。
- 边界提示：`Published` 计数只代表资产发布，不代表 MKT Listing 或 Runtime 加载。

#### A-RG-01 Asset Registry（M1）

- 搜索：名称/ID/Owner/tag；筛选：类型、状态、租户/可见范围、Owner；排序。
- 表格列：名称/ID、类型、当前版本、生命周期状态、Owner、租户、更新时间；行内状态只用一个生命周期状态。
- 行展开/点击：进入六 Tab 详情；不在此页显示 Listing 状态，避免混淆。
- 批量操作：M1 不做批量发布/废弃；避免误操作。
- 空态：无资产 vs 无匹配筛选 vs 401/403 区分。
- 错误态：显示 API 错误 + requestId + 重试，不显示 0 行。
- 权限：无 read → 403；无 edit → 隐藏/禁用创建与编辑，显示原因。

#### A-DT-01 Asset Detail 六 Tab（M1）

| Tab | 内容 | 主要动作 | 关键边界 |
|---|---|---|---|
| Overview | 名称/ID/类型/Owner/租户/生命周期、当前发布版本、引用数量、最近事件 | 编辑草稿、进入版本/发布 | 不显示“产品已上架” |
| Definition | 类型化内容：Ontology→YAML/compiled；Skill→指令/文件；Tool→schema/connector；Knowledge→源/配置；Schema→JSON Schema；Context→声明式配置 | 编辑 Draft、保存、校验 | 已冻结版本只读；类型编辑器按 AssetType 分派 |
| Versions | 版本列表、冻结/评估/发布状态、source/compiled digest、版本 diff、变更历史 | 新 Draft、冻结、评估、发布 | `latest` 不可选；digest 不一致禁止发布 |
| Dependencies | 上游/下游依赖、精确 versionId、required/optional、review 状态、依赖图 | 查看、影响分析（只读） | 依赖未闭合禁止 Build；不自动升级 |
| Evaluation | 评估运行、checks、证据、stale、重跑 | 运行/重跑（权限） | 不伪造通过；评估必须绑定 digest |
| Usage | 被哪些 RolePackage/Release/Assignment/Session 使用、Loaded 状态、错误 | 下钻运行证据（只读） | Published≠Assigned≠Loaded 分开显示 |

- 页面顶部固定 `assetId`、版本选择、生命周期 stepper、租户/可见性；危险操作（废弃）放在页面次级区。
- 对已 PUBLISHED/DEPRECATED 版本，Definition/Versions 显示“不可修改，需新版本”。

#### A-ON-01 Ontology Editor & Validation（M1）

- 左：`StudioAssetBrowser`（资产/草稿选择，复用现有）。
- 中：`studio-tabs`：
  - **Source YAML**：编辑源（M1 可以是 Monaco/文本编辑；不要求拖拽画布）。
  - **Compiled JSON**：只读预览（编译产物）。
  - **Validation**：SCHEMA/SEMANTIC/DEPENDENCY/READY_FOR_BUILD 分层报告，错误定位到路径/行；复用 `ValidationEvidence`。
  - **Version Diff**：与上一版本对比（建议 M1；至少显示字段级 diff）。
  - **Dependencies**：Ontology 被 RolePackage 引用情况、ToolRef 有效性。
- 右：`StudioBoundary` 说明“语义定义不等于数据授权；ToolRef 不直接执行工具；M1 不引入图数据库/Studio”。
- 动作：保存草稿、校验、冻结、发起评估；冻结后只读。
- 现有 `OntologyWorkspace` 的映射评审/统计可作为 P1 高级 Tab 保留，不删除；M1 首屏不强制加载图/映射。
- 验收重点：YAML 语法错误/语义错误/依赖错误可复现；校验失败不得冻结。

#### A-EV-01 Evaluation Center（M1）

- 列表：EvaluationRun（资产/版本/类型/状态/时间/评估器/数据集版本），筛选类型/状态/结果。
- 详情：checks、证据、digest 绑定、stale 标记、重跑；类型化 Evaluator 未实现时显示“该类型暂无专项评估器”，不伪造分数。
- 只允许从已冻结版本发起；评估失败/过期明确阻断发布。
- 空/加载/错误/无权限：复用 `PlatformStates`；错误不显示为“0 次通过”。

#### A-PB-01 Publication（M1）

- 发布清单：冻结版本、评估 run、审批状态、签名/发布状态、发布时间/人。
- 动作：发起发布、撤回审批（如未完成）、废弃；发布后只读。
- 与 MKT 区分：页面标题“资产发布（Asset Publication）”，明确“发布资产≠上架产品”；提供只读“引用该资产的 Listing”链接，不提供“上架”按钮。
- 历史：每次发布/废弃/回滚事件，带 digest 与证据。
- 异常：评估未通过/过期、审批未通过、发布冲突、无权限。

#### MKT 页面（P0/P1/P2）

| 阶段 | 页面/能力 | 说明 |
|---|---|---|
| **P0（无 UI 交付）** | 只冻结对象契约：AgentPackage/AgentPackageRelease/Listing/Application/Subscription/Grant 与交接字段；现有 Listing/Grant API 作为后端先行基础 | 不新增消费者入口；不把“后端已有”写成“产品已完成” |
| **P1（内部运营）** | Listing Workbench（内部可见）、产品版本/来源只读、Grant 只读/管理（沿用现有 `UsageGrantPages`）；产品目录默认隐藏或内部预览 | 不做公开申请/订阅；只服务内部运营与安全验证 |
| **P2（消费者）** | 产品目录、产品详情、Application、Subscription、租户管理员 Grant 自助/审批联动 | 依赖 AgentPackage/Application 后端对象与 SEC 审批契约 |

- **M-LW-01**：来源区只读显示 `RolePackage/Release/BuildArtifact/digest/evaluationStatus`；编辑 title/summary/domain/tags/scenarios/visibility；提交前显示 `sourceFrozen/dependenciesClosed/evaluationStatus` 三项门禁；状态使用 Listing + Revision 双徽标；提交/发布/下架/撤回动作带确认与影响。
- **M-GR-01**：沿用现有 `UsageGrantPages` 的 Grant 状态/详情/撤销模式；增加“Grant 只是使用权”提示与数据权限指向；不要把它混入 Asset Detail。
- **M-CT-01/M-PD-01**：只展示 PUBLISHED Listing；卡片显示固定 `AgentPackageRelease`、更新时间、可见范围；不显示 Asset 内部版本列表（只显示 pin 摘要）；空态区分“暂无产品”和“无可见权限”。

### 4.4 权限与租户视角

| 角色 | 资产可见性 | 可编辑 | 可发布 | MKT 可见性 | Grant 权限 |
|---|---|---|---|---|---|
| 资产生产者 | 本租户 + 被共享资产 | 自己 Draft/资产 | 否（除非兼发布者） | 不要求 | 无 |
| 资产管理员/治理者 | 本租户全部 | 是（按 AssetPermission） | 是（按策略） | 只读引用 | 无 |
| 评估者 | 被指派资产 | 只读/可发起评估 | 否 | 无 | 无 |
| 审批人（SEC） | 被审批对象 | 只读 | 审批决策 | Listing/Application 审批 | 无业务 Grant 写权 |
| 产品运营 | 只读引用资产 | 否 | 否 | 本租户 Listing/产品 | 可查看 |
| 租户管理员 | 本租户可见资产 | 按授权 | 否 | 本租户 PUBLISHED Listing | 本租户 Grant/申请 |
| 消费者 | 仅产品详情 pin 摘要 | 否 | 否 | 本租户可见产品 | 仅本人/组织授权 |
| 审计员 | 本租户只读 | 否 | 否 | 只读 | 只读 |

- **资产可见性**与**产品可见性**分开：资产可见不代表产品可见，产品可见不代表有 Grant，Grant 有效不代表有数据权限。
- M1 建议最小 AssetPermission：`VIEW` / `EDIT` / `MAINTAIN`（或 owner/editor/viewer 三档），按租户 + 资产授权；深度 ABAC/属性级后置。
- UI：顶部固定“当前租户/可见范围”标签；切换租户后所有查询带 tenant 参数；跨租户深链返回 403，不泄露标题/计数。
- 所有操作按权限显示/禁用；禁用附原因（无 `asset.edit` / 无 `listing.publish` / 无 `grant.revoke`）。

### 4.5 现有组件复用映射（不新造风格）

| 设计需要 | 现有文件/组件 | 复用方式 |
|---|---|---|
| 页头/指标/状态徽标 | `console/src/components/platform/PlatformCommon.tsx`：`PageHeading`、`Metrics`、`StatusTag` | 直接复用；新增状态需扩展 tone 映射，不另造颜色体系 |
| 加载/错误/空态/证据字段 | `PlatformStates.tsx`：`LoadingBlock`、`ErrorBlock`、`EmptyBlock`、`Field`、`FieldGrid` | 所有新页面统一使用 |
| 资产目录/草稿/版本/依赖/影响 | `AssetPages.tsx`：catalog table、inspector、drafts、versions、dependency graph、impact | 拆分/重排为 Overview/Registry/Detail 六 Tab；保留真实 API 数据模式 |
| Ontology 工作台 | `OntologyWorkspace.tsx`：`studio-tabs`、`StudioAssetBrowser`、`StudioBoundary`、`ValidationEvidence`、`useStudio` | M1 复用壳与校验证据；补 YAML/Compiled/Version Diff Tab；不删除现有映射/统计（P1 保留） |
| 评估证据 | `ValidationEvidence` / `asset-evaluation-runs` 页面模式 | 统一 checks/evidence 展示；禁止虚构分数 |
| 发布/构建 | `RoleReleasePages.tsx`：Build/Release/Approval 模式 | Asset Publication 复用“digest + 审批 + 发布历史”布局，但文案区分 Asset/Listing |
| MKT Grant | `UsageGrantPages.tsx`：Grant 状态、列表/详情、撤销、激活、能力子集 | 直接作为 M1 内部 Grant 管理基础；Grant 业务归属 MKT 不变。现有入口在“岗位与发布”导航下，建议设计评审后迁入“产品市场”/更名“MKT Grant”，不在本阶段改代码。 |
| 运行加载证据 | `SessionObservabilityPage.tsx` | Usage Tab 下钻 Loaded/失败证据；不在 Asset 页伪造加载状态 |
| 导航 | `console/src/App.tsx`：`navGroups`/`workspace-nav` | 新增“资产中心”/“产品市场”分组；不把 Listing 放进资产分组 |
| MKT API | `governance/src/market/listing.ts`、`grant.ts`、`listing-api.ts`、`grant-api.ts` | 设计引用现有状态/约束（PUBLISHED、revision pin、Grant 固定版本）；不假设未实现对象 |

> 现有 `AssetPages` 不是六 Tab；实施时是**信息架构重排**，不是复制一份新页面。设计评审通过后再由 Developer 决定拆分/组合方式。

### 4.6 新增/调整的 UI 组件（建议，不写代码）

- `AssetLifecycleStepper`：七状态步进器，显示当前/已完成/阻断；只读版本用锁标识。
- `AssetTypeBadge`：类型 + 专属图标/颜色，避免每种资产各造一套页面壳。
- `LifecycleBadge` 与 `ListingBadge`：两个独立组件；禁止一个通用 `PublishedBadge` 跨域复用。
- `ValidationReport`：分层（Schema/Semantic/Dependency/Ready）与错误路径；复用现有 `ValidationEvidence` 样式。
- `PinnedSourcePanel`：Listing/Release/AssetVersion 的只读 pin 摘要（ID+digest+版本），用于所有“引用”场景。
- `BoundaryNotice`：四个“不等于”的固定提示组件，可按页面配置文案。
- `GrantCapabilitySummary`：能力子集、数据范围、组织岗位、有效期；明确“非数据权限”。

### 4.7 响应式与可访问性（M1）

- 桌面优先（控制台现有 1280+ 布局）；窄屏表格横向滚动，不隐藏状态/类型列。
- 状态不只靠颜色：文字 + 形状/图标；危险动作有确认和影响列表。
- 键盘可达：筛选、Tab、操作按钮；空/错/403 页面可被屏幕阅读器读出。
- 长 digest 省略显示 + 悬浮/复制；不截断资产 ID/版本号。

---

## 5. 页面级验收标准（可测）

> 断言以“真实 API 响应/数据库状态/权限中间件”作为判定，不以截图或演示数据为准。下列断言是二期实现后的验收定义；当前均 **NOT RUN**。

### 5.1 通用状态规则

1. **加载**：请求未完成时显示 `LoadingBlock`，不显示 0/旧数据；完成后替换。
2. **空**：合法空集显示 `EmptyBlock` + 下一步动作；不能把空显示成错误。
3. **错误**：显示错误信息 + `requestId` + 重试；不能把错误显示为空/0。
4. **无权限**：403 独立页面或区块，不泄露对象标题、计数、digest；菜单隐藏不作为授权。
5. **校验失败**：显示字段/行/路径与失败层；不生成可发布版本。
6. **冲突**：409 显示“当前状态/revision/最新 digest”，要求刷新或基于最新版本重试，不静默覆盖。
7. **不可变**：已冻结/已发布详情禁止编辑；所有编辑动作创建新 Draft/新版本。
8. **租户隔离**：所有列表/详情/统计按 tenant scope；跨租户深链 403。

### 5.2 页面验收断言

| 页面 | 覆盖状态 | 可验收断言（1-3 条） |
|---|---|---|
| A-OV-01 Asset Overview | 正常/空/加载/错误/无权限 | **OV-1** 正常：指标与 `/assets`、`/asset-evaluation-runs`、审批列表返回一致，每个数字可下钻到对应列表且带筛选。**OV-2** 空/错误：无资产时显示空态引导创建；API 失败显示错误 + requestId + 重试，且不显示 0 指标。**OV-3** 无权限：无 `asset.read` 时 403，不返回计数/最近变更。 |
| A-RG-01 Asset Registry | 正常/空/加载/错误/无权限/冲突 | **RG-1** 正常：类型/状态/Owner/租户筛选与 URL 同步；表格行只显示 Asset 生命周期状态，不显示 Listing 状态。**RG-2** 空/错：无匹配显示清空筛选；无记录与 API 失败文案不同；失败不显示 0 行。**RG-3** 越权/租户：跨租户或无权资产不出现在结果/计数；深链 403；并发编辑冲突 409 提示刷新。 |
| A-DT-01 Asset Detail 六 Tab | 正常/空/加载/错误/无权限/校验失败/冲突 | **DT-1** 六 Tab 均绑定当前 selected version；切换版本后 Definition/Versions/Evaluation/Usage 数据一致，无跨版本串数据。**DT-2** 已 FROZEN/PUBLISHED 版本 Definition 只读；编辑动作必须产生新 Draft；版本 digest 改变后旧评估显示 STALE。**DT-3** 404/403/409 分别有独立状态；无权用户看不到版本内容/digest；发布冲突显示当前状态。 |
| A-ON-01 Ontology Editor & Validation | 正常/空/加载/错误/无权限/校验失败/冲突 | **ON-1** YAML 语法错误在编辑器中定位到行/列，保存草稿不产生可冻结版本；compiled JSON 只在编译成功后更新。**ON-2** 语义错误（未知 Object/Relation/ToolRef/Rule）在 Validation 分类中显示 FAIL 与路径；失败时“冻结”禁用。**ON-3** 冻结后源不可改；并发冻结/版本冲突 409；版本 diff 只读且显示 digest。 |
| A-EV-01 Evaluation Center | 正常/空/加载/错误/无权限 | **EV-1** 列表按资产/类型/状态筛选；每条 run 显示绑定 `contentDigest`，digest 不一致显示 STALE。**EV-2** 失败/过期 run 不能用于发布；页面不显示“通过”或伪造分数；无专项 Evaluator 时显示“暂无评估器”。**EV-3** 空/错误/403 三态区分；错误不显示为“0 次通过”。 |
| A-PB-01 Publication | 正常/空/加载/错误/无权限/冲突 | **PB-1** 只有冻结 + 评估 PASSED +（如需要）审批通过时“发布”可用；否则禁用并说明缺失项。**PB-2** 发布/废弃后显示不可变历史与 digest；发布冲突 409；不能原地回滚。**PB-3** 页面明确“资产发布≠Listing 上架”，不显示 MKT 的发布按钮；无 `asset.publish` 时 403/禁用。 |
| A-DP-01 Dependency & Impact（P1/可提前只读） | 正常/空/加载/错误/无权限 | **DP-1** 依赖图/列表只显示精确版本与关系；不把未发布/已废弃依赖显示为可用。**DP-2** 空依赖显示空态；图/API 失败显示错误，不显示“无依赖”。**DP-3** 只读影响分析不自动升级/发布；无权 403。 |
| A-TY-01 Asset Type Registry（P1） | 正常/空/加载/错误/无权限/校验失败 | **TY-1** 类型定义/Schema 的注册与校验有明确版本/状态；无类型时显示空态，不伪造默认类型。**TY-2** 移除/变更类型被现有资产引用时阻断并列出引用；无权限 403。 |
| A-PM-01 Asset Permission / Tenant Scope（P1） | 正常/空/加载/错误/无权限 | **PM-1** 资产可见/可编辑/可维护按 AssetPermission + tenant 判定；跨租户深链 403，列表/计数不泄露。**PM-2** 无编辑权限时按钮禁用并说明缺失权限；无 `asset.read` 时 403 页面。 |
| M-CT-01 Product Catalog（P1/P2） | 正常/空/加载/错误/无权限/租户 | **CT-1** 只返回 PUBLISHED Listing 且按租户/可见范围过滤；未上架资产不出现在目录。**CT-2** 空/错误/无权限区分；失败不显示 0 个产品；下架产品从目录移除。**CT-3** 卡片展示固定 AgentPackageRelease 摘要，不展示 Asset 内部版本列表。 |
| M-PD-01 Product Detail（P1/P2） | 正常/空/加载/错误/无权限/状态 | **PD-1** 详情只展示固定 AgentPackageRelease 与 pin 的 release/digest；不提供资产编辑入口。**PD-2** 下架/无权限显示独立状态，不泄露内部资产版本/能力细节；不把 Grant 状态显示为数据权限。 |
| M-AP-01 Application Queue（P2） | 正常/空/加载/错误/无权限/重复/撤回 | **AP-1** 申请列表/详情状态与 SEC Approval 一致；重复申请幂等并显示已有申请。**AP-2** 撤回后状态 WITHDRAWN；驳回/过期可重新申请；跨租户/无权 403。 |
| M-SB-01 Subscription（P2） | 正常/空/加载/错误/无权限 | **SB-1** 订阅关系与 Grant/Listing 分开显示；订阅 ACTIVE 不等于 Grant ACTIVE 或数据权限。**SB-2** 空/错误/无权限区分；不做计费/金额字段。 |
| M-LW-01 Listing Workbench（P1） | 正常/空/加载/错误/无权限/校验失败/冲突 | **LW-1** 来源区只读显示 release/digest/evaluationStatus；source 未冻结/依赖未闭合/评估非 PASSED 时提交按钮禁用并列出原因。**LW-2** Listing 与 Revision 双徽标/时间线；提交产生新 revision、旧 revision SUPERSEDED；驳回可修改重提。**LW-3** 跨租户/无权 403；并发提交冲突 409；UNLISTED 后重提被拒并解释。 |
| M-GR-01 Grant Management（P1/P2） | 正常/空/加载/错误/无权限/到期/撤销/冲突 | **GR-1** Grant 详情固定 Listing revision/digest、组织岗位、能力子集、有效期；过期显示 EXPIRED，撤销/续期显示 epoch。**GR-2** 页面固定提示“Grant 只是使用权，不等于数据权限”，并链接到 PDP/PEP 证据；不得以 Grant ACTIVE 表示数据可读。**GR-3** 撤销/续期需二次确认和影响范围；并发冲突 409；无权限 403。 |

### 5.3 验收证据与 NOT RUN

- 每页验收需同时保存：真实 API 请求/响应（脱敏）、页面状态截图、权限用例结果、审计/事件 ID。
- 不能用原型/演示数据代替验收；不能用 UI 截图证明授权生效。
- 当前状态：**全部页面的二期实现与验收 NOT RUN**；本文件仅提供可测定义。

---

## 6. 对 Manager 草案 §6 决策问题的业务侧建议

### 6.1 逐条回答

| # | 决策问题 | 业务侧建议 | 理由/影响 |
|---|---|---|---|
| 1 | 二期主线 A（Asset Center/V2+Ontology M1）优先 / B（MKT 产品层优先）/ C（并行） | **选 A；MKT 只做对象契约与后端先行，消费者 UI 后置** | 一期闭环证明“资产→交付→执行”；当前最大价值缺口是资产类型与语义深度。MKT 产品层依赖 Asset 底座与对象边界，先做 UI 会产生两套 Catalog/Registry；B 会把风险前置到未冻结的对象上。 |
| 2 | 首批资产类型：Ontology+Tool+Knowledge 还是只做 Ontology？Schema/Context/Prompt 是否同步 | **建议 M1：Ontology 为主 + Schema（低成本）+ 复用现有 Skill/Tool 注册；Knowledge 先做资产身份/依赖，不接 RAGFlow；Context/Prompt 后置到 P1** | Ontology 是二期差异点；Schema 已有基础且能验证通用模型；Skill/Tool 已有链路可复用。Knowledge 的真正价值依赖 RAGFlow 与权限过滤，M1 同时做会拉长闭环；Context/Prompt 的业务收益/契约尚未冻结。 |
| 3 | Ontology M1 仅 ARTIFACT + PostgreSQL，不做图数据库/Studio？ | **同意；但 M1 必须有 YAML 源、编译产物、分层校验、版本 diff、依赖/引用；这是“编辑器”，不是完整 Studio** | Human 文档已明确 M1 不引入图数据库/复杂查询；但只有 YAML 保存不算闭环，必须能证明同一 digest 进入 RolePackage/Build/Session。 |
| 4 | P1 就引入 RAGFlow/ContextForge PoC，还是全部 P2？ | **业务侧建议：P0 不引入；RAGFlow/ContextForge 放到 P1 末尾或 P2，先以 Adapter 契约 + 空实现/适配层验证** | 集成需要环境、运维和安全评审；在 Asset Model/权限契约未冻结前引入会把外部系统字段带进核心模型。若环境允许，P1 可做只读 PoC，不进入 M1 验收。 |
| 5 | MKT 归属：AgentPackage/Release/Listing/Grant 是否确认归 MKT，并与现有 PackageRelease 区分命名？ | **确认归 MKT；强制命名区分 `PackageRelease`（构建交付） vs `AgentPackageRelease`（产品版本）；Grant 归 MKT，SEC 只产 Approval/PolicyDecision** | 避免 MKT 再做一套 Asset/Release Registry；命名不清会导致 UI/接口/报表歧义。现有 `market_listing`/`agent-grants` 可作为后端先行基础。 |
| 6 | 交易化范围：订阅/计费/租户间分发是否属于二期？ | **二期只做申请/审批/订阅关系；不做计费/结算/跨企业分发；订阅 UI 放 P2** | 计费涉及财务、合同、发票与对账，不是当前资产治理闭环的必要条件；先把 Grant 与交付打通。 |
| 7 | 是否实现 AssetPermission（查看/编辑/维护）+ Grant 联动？ | **实现最小 AssetPermission（VIEW/EDIT/MAINTAIN 或 owner/editor/viewer + tenant）；Grant 与 AssetPermission 不合并；深度 ABAC 后置** | 没有资产级权限会导致租户越权；但深度属性级 ABAC 成本高、契约未定。最小模型可先满足 M1 的可见性与编辑门禁。 |
| 8 | 是否以“制造 Ontology 端到端 + 新资产类型进入 Session 并被真实任务使用”为 P0 验收底线？ | **同意，作为业务验收底线；另加 UI 验收：生命周期/六 Tab/校验失败/无权限/状态边界可复现** | 只证明 YAML 能保存不够；必须证明 Published→RolePackage→Build→Release→Session→loadReport→真实任务使用，且能追溯 version/digest。UI 需证明这些事实可见、不可混淆。 |

### 6.2 需要 Human 拍板的业务问题（建议在方向稿 v1.0 中明确）

1. **主线选择**：A（Asset Center + Ontology M1）是否确认；MKT 是否只做契约、UI 后置。
2. **M1 资产类型范围**：Ontology+Schema+Skill/Tool 复用，还是必须同时交付 Knowledge/Tool 的完整治理。
3. **MKT 消费者 UI 时间**：P1 内部运营优先，还是二期必须包含外部产品目录/申请。
4. **生命周期联动规则**：
   - 资产 DEPRECATED 时，已 PUBLISHED Listing 是否自动 SUSPEND/下架？（建议 M1 只告警、由产品运营处置）
   - Listing 下架/撤回时，已 ACTIVE Grant 是否自动撤销？（建议不自动撤销，显示影响并要求人工处置；安全事件除外）
5. **AssetPermission 最小模型**：viewer/editor/maintainer 三档 + tenant 是否足够；是否需要资产共享/跨租户。
6. **订阅/计费**：是否确认二期不做计费；Subscription 是否进入 M1。
7. **Asset Publication 归属与形态**：作为独立页面还是 Detail 的 Publication Tab；是否与 MKT Listing 工作台共用审核队列。
8. **MKT 对象落地顺序**：AgentPackage/AgentPackageRelease 是否先于 Listing UI 建表；是否允许 Listing 直接引用现有 PackageRelease（过渡）。

### 6.3 建议的 M1 交付切片（业务视角）

| 切片 | 业务结果 | 页面/能力 | 不在本切片 |
|---|---|---|---|
| M1-A | 资产底座与生命周期可见 | Registry、Detail 六 Tab Shell、Overview、Publication | 类型化全部编辑器、MKT UI |
| M1-B | Ontology 端到端 | Ontology Editor/Validation、Evaluation、RolePackage 引用、Session 注入 | 图数据库、Studio、语义查询引擎 |
| M1-C | 权限与租户最小闭环 | AssetPermission 最小契约、租户可见性、403/审计；管理页可 P1 | 深度 ABAC、跨租户共享 |
| M1-D | 证据与可追溯 | Usage Tab、Published/Assigned/Loaded 分开展示、digest/loadReport | 产品目录/申请/订阅 |

### 6.4 主要风险

| 风险 | 表现 | 业务侧缓解 |
|---|---|---|
| 状态混用 | 把 Asset PUBLISHED 当 Listing/已加载 | 两套徽标/时间线/导航分区；验收断言强制区分 |
| 范围过大 | M1 同时做 Knowledge/Tool/Studio/MKT | 按切片；Knowledge/Context/Studio 后置 |
| 类型化模型变成巨型 JSONB | 所有资产塞一个字段，UI 无法专业编辑 | 统一身份/版本/依赖，类型化详情/编辑器分离 |
| 权限假绿 | UI 隐藏按钮但深链可操作 | 所有断言以 API 403/审计为准，不以页面隐藏为准 |
| 外部引擎绑定 | RAGFlow/ContextForge 字段进入核心模型 | Adapter/SecretRef/外部 ID 隔离；PoC 不进入 M1 验收 |
| 生命周期联动过度自动化 | 资产废弃自动下架/撤销 Grant 造成运行中断 | M1 只告警/影响提示，人工处置；安全事件除外 |

---

## 7. 追溯与后续

### 7.1 来源追溯

| 来源观点 | 本文件落点 |
|---|---|
| ASSET 与 MKT 不合并、上下游 | §1.1–1.3、§3.4 |
| 两个独立状态机 | §3.1–3.3 |
| Asset/版本/依赖/评估/发布 | §2.1、§3.1、§4 |
| Ontology 轻量、YAML/JSON/PG、M1 不引入图数据库/Studio | §2.1、§4.3、§6.3 |
| 六 Tab Asset 详情、Asset Center IA | §4.2–4.3、§4.5 |
| Published≠Assigned≠Loaded、Grant≠数据权限、Ontology 注入≠授权 | §2.2、§3.5、§4.4 |
| MKT 后端对象先于 UI | §4.2、§6.1 第 1/5 条 |
| 不虚构截图/数据 | 全文只引用现有组件与真实 API 模式，不提供截图 |

### 7.2 后续（不属于本文件交付）

1. Manager 合并为《二期方向决策稿 v1.0》，交 Human 确认。
2. Architect 冻结 Asset Model V2/类型化表/依赖/Manifest/权限契约；MKT AgentPackage/Release 对象契约。
3. Human 冻结设计基线后，再拆 Task Order；本文件不作为开发授权。
4. Developer 实现时按页面验收断言补真实 API、权限、审计与状态测试；未执行项标 `NOT RUN`。
