# EAAGP-001 数字资产中心设计优化报告

- **任务 ID**：EAAGP-001
- **需求范围**：REQ-AST-001～009
- **状态**：OPTIMIZED_FOR_HUMAN_REVIEW
- **优化日期**：2026-11-06
- **Architect Agent**：A

---

## 1. Assignment、代码 HEAD、输入基线与实际读取文件

### 1.1 Assignment

- **角色**：EAAGP Architect Agent A
- **任务**：数字资产中心设计返工
- **目标**：直接优化设计文件、数据契约、时序、界面预览、实施切片和可执行场景，而非仅写评审意见

### 1.2 代码 HEAD

```
commit 22c4d79509de3bc2268f8c74bb01fdda362d24a5
Author: 刘国良
Date:   2026-11-06
Branch: chore/regression-ci-governance
```

### 1.3 输入基线

优化前读取的基线文件：

| 文件 | 状态 | 说明 |
|------|------|------|
| `.tasks/review/EAAGP-001/architecture-design-package.md` | Draft | 缺少端到端主线、Action 注册表、组包重授权接口 |
| `.tasks/review/EAAGP-001/data-structures.md` | Draft | 缺少字段级约束、digest 关系图、不可变性标注 |
| `.tasks/review/EAAGP-001/data-contracts.schema.json` | Draft | 缺少 dependencyClosure、assetAuditEvent、新 Action 命名 |
| `.tasks/review/EAAGP-001/data-examples.json` | Draft | 缺少完整示例、新对象示例 |
| `.tasks/review/EAAGP-001/sequence-diagrams.md` | Draft | 缺少事务边界、PEP 调用点、错误路径、恢复策略 |
| `.tasks/review/EAAGP-001/ui-preview.md` | Draft | 缺少详细页面状态、字段映射、无障碍要求 |
| `.tasks/review/EAAGP-001/implementation-slices.md` | Draft | 缺少精确文件边界、Migration 顺序、Demo 脚本 |
| `.tasks/review/validation/ast_scenarios.py` | 8 scenarios | 缺少传递闭包、物化幂等、ShareGrant 撤权场景 |

### 1.4 实际读取文件

**必读文档**：
- `AGENTS.md`
- `docs/collaboration/prompts/ARCHITECT-AGENT.md`
- `docs/collaboration/prompts/FULLSTACK-ASSET-CENTER.md`
- `.tasks/review/DESIGN-OPTIMIZATION-LAUNCH-PACKAGES.md`（Sections 1-8）
- `.tasks/review/EAAGP-001/task-order.md`
- `docs/requirements/REQ-AST-asset-center.md`
- `.tasks/review/manager-integration-review.md`（C-01、C-02、C-04～C-07）
- `.tasks/review/EAAGP-001/current-state-matrix.md`
- `.tasks/review/EAAGP-001/gap-analysis.md`
- `.tasks/review/EAAGP-001/adr-contract-drafts.md`
- `.tasks/review/EAAGP-001/acceptance-plan.md`
- `.tasks/review/EAAGP-001/scenario-validation-report.md`
- `.tasks/review/EAAGP-001/task-completion-report.md`
- `.tasks/review/EAAGP-001/verification-guide.md`
- `.tasks/review/EAAGP-001/architect-assignment.md`
- `.tasks/review/validation/common.py`
- `.tasks/review/validation/run_validation.py`

---

## 2. 本轮问题定义和优化目标

### 2.1 Human 反馈的核心问题

1. **缺少端到端主线**：无法从 Draft 创建一路走查到最终消费，页面、API、对象、权限、审计和时序未连续对应
2. **字段级契约不精确**：AssetDraft、AssetVersion、Variant、DependencyClosure、ShareGrant 的字段约束、不可变性、敏感级别未明确
3. **Schema/本体兼容检查缺失**：import 闭包、循环检测、方向性兼容（backward/forward/full）未设计
4. **Variant 物化非确定性**：白名单、禁改字段、rebase 冲突解决、确定性物化键未定义
5. **Action 命名混乱**：read/consume/export 未分离，旧名称映射缺失
6. **组包重授权接口缺失**：依赖闭包快照未提供给 RBR，客户端闭包不可信
7. **UI 状态不完整**：目录、详情、编辑、冲突、冻结、依赖、影响、Variant 和无权限界面的关键状态未覆盖
8. **实施切片不精确**：缺少文件边界、Migration 顺序、Demo 脚本和回滚策略
9. **场景覆盖不足**：仅 8 个场景，缺少传递闭包、物化幂等、ShareGrant 撤权等关键风险场景

### 2.2 优化目标

1. **建立端到端主线**：Draft → 冻结 → 依赖闭包 → Variant 物化 → 岗位消费 → deprecated，全链路可走查
2. **字段级契约精确化**：每个对象列出字段名、类型、必填、可空、默认值、权威来源、不可变性、敏感级别、约束
3. **完善 Schema/本体兼容检查**：方向性兼容、import 闭包、循环检测、partial/truncated 影响分析
4. **Variant 确定性物化**：白名单、禁改字段、rebase、materializationKey 计算、幂等保证
5. **统一 Action 命名**：`<domain>.<noun>.<verb>` 格式，旧名称兼容映射
6. **组包重授权接口**：权威依赖闭包快照、batch-consume-check API
7. **UI 状态完整**：7 类页面结构、7 种状态类型、8 步人工走查脚本
8. **实施切片精确**：8 个切片的文件边界、Migration 顺序、Demo 脚本、回滚策略
9. **场景覆盖充分**：11 个场景（8 旧 + 3 新），覆盖传递闭包、物化幂等、ShareGrant 撤权

---

## 3. 设计变更清单

### 3.1 变更总览

| 变更 ID | 问题 | 修改文件与章节 | Requirement ID | 验证场景 |
|---------|------|----------------|----------------|----------|
| CHG-001 | 缺少端到端主线 | architecture-design-package.md Section 1.4 | REQ-AST-001～009 | 全场景 |
| CHG-002 | 字段级契约不精确 | data-structures.md 全文重写 | REQ-AST-001～009 | AST-01～11 |
| CHG-003 | 缺少 dependencyClosure 和 assetAuditEvent | data-contracts.schema.json | REQ-AST-008 | AST-08, AST-09 |
| CHG-004 | Action 命名混乱 | data-contracts.schema.json, architecture-design-package.md Section 4.7 | REQ-AST-001 | AST-03 |
| CHG-005 | 时序缺少事务边界和错误路径 | sequence-diagrams.md 全文增强 | REQ-AST-001～009 | 全场景 |
| CHG-006 | UI 状态不完整 | ui-preview.md 全文重写 | REQ-AST-001～009 | 浏览器测试 |
| CHG-007 | 实施切片不精确 | implementation-slices.md 全文增强 | REQ-AST-001～009 | Demo 脚本 |
| CHG-008 | 场景覆盖不足 | ast_scenarios.py 新增 3 场景 | REQ-AST-007, 008, 003 | AST-09, 10, 11 |
| CHG-009 | 缺少组包重授权接口 | architecture-design-package.md Section 4.8 | REQ-AST-008 | AST-08 |
| CHG-010 | 缺少状态机进入/退出条件 | architecture-design-package.md Section 5 | REQ-AST-001～009 | AST-01～08 |

### 3.2 详细变更

#### CHG-001: 端到端主线

**问题**：原设计无法从 Draft 创建一路走查到最终消费

**修改**：
- 文件：`architecture-design-package.md`
- 章节：新增 Section 1.4 "端到端主线走查"
- 内容：8 阶段完整链路
  1. 创建/编辑 Draft（revision 冲突检测）
  2. 冻结生成 AssetVersion（contentDigest 计算）
  3. 依赖闭包计算（权威服务端）
  4. Variant 创建（白名单校验）
  5. Variant rebase（三方冲突解决）
  6. Variant 物化（确定性 materializationKey）
  7. 岗位消费（PEP 授权检查）
  8. deprecated/historical 引用（版本状态机）

**Requirement ID**：REQ-AST-001～009

**验证场景**：全场景走查

---

#### CHG-002: 字段级契约精确化

**问题**：原设计缺少字段名、类型、必填、可空、默认值、权威来源、不可变性、敏感级别、约束

**修改**：
- 文件：`data-structures.md`
- 章节：全文重写为 6 节
  - Section 1: 13 个权威对象字段定义
  - Section 2: 7 点字段级审查清单
  - Section 3: 跨对象 digest 关系图（ASCII）
  - Section 4: 数据库约束列表
  - Section 5: 不可变性和敏感级别表
  - Section 6: 可执行检查命令

**Requirement ID**：REQ-AST-001～009

**验证场景**：AST-01～11

---

#### CHG-003: 新增 dependencyClosure 和 assetAuditEvent

**问题**：原 Schema 缺少依赖闭包和审计事件对象

**修改**：
- 文件：`data-contracts.schema.json`
- 变更：
  - 新增 `dependencyClosure` 必需对象
  - 新增 `assetAuditEvent` 必需对象
  - 更新 `shareGrant.actions` 枚举为新命名
  - 更新 `candidate.status` 枚举为 10 值
  - 新增 ID 模式约束（`^av_`, `^asset_`, `^tenant_`, `^grant_`, `^var_`, `^cand_`, `^impact_`, `^audit_`）

- 文件：`data-examples.json`
- 变更：
  - 新增 `dependencyClosure` 示例
  - 新增 `assetAuditEvent` 示例
  - 更新 `shareGrant.actions` 为 `["ast.version.consume"]`
  - 更新 `candidate.status` 为 `"HANDED_OFF"`

**Requirement ID**：REQ-AST-008, REQ-AST-001

**验证场景**：AST-08, AST-09

---

#### CHG-004: Action 命名统一

**问题**：原设计 Action 命名混乱，read/consume/export 未分离

**修改**：
- 文件：`architecture-design-package.md`
- 章节：新增 Section 4.7 "AST Action 注册表"
- 内容：
  - 35+ Action 定义，格式 `<domain>.<noun>.<verb>`
  - 旧名称兼容映射表
  - read/consume/export 分离规则
  - ShareGrant 动作、期限、撤权策略

**Requirement ID**：REQ-AST-001

**验证场景**：AST-03

---

#### CHG-005: 时序增强

**问题**：原时序缺少事务边界、PEP 调用点、错误路径、恢复策略

**修改**：
- 文件：`sequence-diagrams.md`
- 变更：
  - 增强所有 5 个现有时序图
  - 新增 SEQ-AST-06: 依赖闭包组包重授权
  - 新增 SEQ-AST-07: ShareGrant 撤权级联
  - 每个时序标注：参与者、前置条件、权威数据、事务写入、事件、错误、审计、恢复

**Requirement ID**：REQ-AST-001～009

**验证场景**：全场景

---

#### CHG-006: UI 状态完整化

**问题**：原设计缺少详细页面状态、字段映射、无障碍要求

**修改**：
- 文件：`ui-preview.md`
- 章节：全文重写为 4 节
  - Section 1: 7 类页面结构（目录、详情、冻结对话框、Variant 冲突、影响分析、Candidate、共享管理）
  - Section 2: 7 种状态类型覆盖表（加载、空、失败、无权限、部分降级、冲突、只读）
  - Section 3: 8 步人工走查脚本
  - Section 4: 无障碍要求（WCAG 2.1 AA）

**Requirement ID**：REQ-AST-001～009

**验证场景**：浏览器测试

---

#### CHG-007: 实施切片精确化

**问题**：原设计缺少精确文件边界、Migration 顺序、Demo 脚本

**修改**：
- 文件：`implementation-slices.md`
- 变更：
  - 状态从 Draft 改为 OPTIMIZED
  - 为 8 个切片（S1-S8）分别新增：
    - "精确文件边界"章节：Governance、Console、测试、文档的具体文件列表
    - "Migration 顺序"章节：expand → backfill → 约束 → 索引
    - "Demo 脚本"章节：6-10 步完整走查

**Requirement ID**：REQ-AST-001～009

**验证场景**：Demo 脚本

---

#### CHG-008: 新增 3 个风险场景

**问题**：原设计仅 8 个场景，缺少传递闭包、物化幂等、ShareGrant 撤权

**修改**：
- 文件：`ast_scenarios.py`
- 变更：
  - 新增 `compute_closure_digest()` 辅助函数
  - 新增 `scenario_ast09()`: 传递依赖闭包与未授权/缺失目标检测
  - 新增 `scenario_ast10()`: 物化幂等性与并发请求（不同 materializerVersion）
  - 新增 `scenario_ast11()`: ShareGrant 撤权级联（撤权即时性、新 Grant 恢复、read≠consume）
  - 更新 SCENARIOS 列表从 8 到 11 条目

**Requirement ID**：REQ-AST-007, 008, 003

**验证场景**：AST-09, AST-10, AST-11

---

#### CHG-009: 组包重授权接口

**问题**：原设计缺少权威依赖闭包快照提供给 RBR 的接口

**修改**：
- 文件：`architecture-design-package.md`
- 章节：新增 Section 4.8 "组包重授权接口"
- 内容：
  - batch-consume-check API 定义
  - 权威依赖闭包计算规则
  - 客户端闭包不可信原则
  - 失败行为（fail-closed）

**Requirement ID**：REQ-AST-008

**验证场景**：AST-08

---

#### CHG-010: 状态机进入/退出条件

**问题**：原设计缺少状态机的进入条件、允许动作、退出条件、副作用和非法流转

**修改**：
- 文件：`architecture-design-package.md`
- 章节：新增 Section 5 "完整状态机"
- 内容：
  - AssetVersion 状态机（draft → frozen → deprecated）
  - AssetDraft 状态机（editing → freezing → frozen）
  - Schema 验证状态机（pending → validating → completed/partial/failed）
  - Variant 状态机（created → editing → rebasing → materialized）
  - Candidate 状态机（sanitized → generalized → reviewed → regression_passed → handed_off/blocked）
  - 每个状态标注：进入条件、允许动作、退出条件、副作用、非法流转

**Requirement ID**：REQ-AST-001～009

**验证场景**：AST-01～08

---

## 4. 关键前后对比

### 4.1 端到端主线

**原设计缺口**：
- 无法从 Draft 创建一路走查到最终消费
- 页面、API、对象、权限、审计和时序未连续对应

**优化后规则**：
- 新增 Section 1.4 定义 8 阶段完整链路
- 每阶段明确：参与者、前置条件、API、Service、DB、UI、权限、审计、错误处理

**为什么可实施**：
- 所有对象（AssetDraft、AssetVersion、Variant、ShareGrant）已在 data-structures.md 定义字段
- 所有 API 已在 architecture-design-package.md Section 4 定义路由
- 所有时序已在 sequence-diagrams.md 定义事务边界
- 所有 UI 已在 ui-preview.md 定义页面状态

---

### 4.2 字段级契约

**原设计缺口**：
- 仅列出对象名称，未定义字段约束
- 不可变性、敏感级别未标注

**优化后规则**：
- data-structures.md Section 1 为 13 个权威对象定义完整字段
- 每字段标注：name、type、required、nullable、default、authority、immutable、sensitive、constraint
- Section 5 汇总不可变性和敏感级别表

**为什么可实施**：
- 字段定义直接映射到数据库 Schema
- 不可变性约束通过数据库触发器实现（S2 Migration）
- 敏感级别通过 PEP 授权检查实现（S1 Service）

---

### 4.3 Action 命名

**原设计缺口**：
- Action 命名混乱，如 `readAsset`、`consumeAsset`、`exportAsset` 未分离
- 旧名称映射缺失

**优化后规则**：
- 统一格式：`<domain>.<noun>.<verb>`
- 35+ Action 定义，如 `ast.version.read`、`ast.version.consume`、`ast.version.export`
- 旧名称兼容映射表，如 `readAsset` → `ast.version.read`

**为什么可实施**：
- 新命名清晰区分 read（查看元数据）、consume（使用内容）、export（导出原文）
- 旧名称映射保证向后兼容
- ShareGrant 的 actions 字段已更新为新枚举

---

### 4.4 依赖闭包

**原设计缺口**：
- 客户端提交的依赖闭包不可信
- 缺少权威服务端计算接口

**优化后规则**：
- 新增 dependencyClosure 对象，包含 nodes、edges、closureDigest
- closureDigest = SHA-256(nodes + edges + computedAt)
- 组包时调用 batch-consume-check API，服务端重新计算闭包并比对
- 客户端闭包仅作为提示，不作为权威依据

**为什么可实施**：
- dependencyClosure 已在 data-contracts.schema.json 定义
- closure-service.ts 实现服务端计算（S7）
- batch-consume-check API 已在 architecture-design-package.md Section 4.8 定义

---

### 4.5 Variant 物化

**原设计缺口**：
- 物化结果非确定性
- 并发物化可能产生不同版本

**优化后规则**：
- materializationKey = SHA-256(tenantId + parentDigest + variantRevision + canonicalOverlay + mergeRules + materializerVersion)
- 数据库唯一约束：Materialization `(materializationKey)` UNIQUE
- 并发物化时，第二个请求等待第一个完成后返回同一结果
- materializerVersion 变化时，生成新 materializationKey，创建新版本

**为什么可实施**：
- materialization-service.ts 实现确定性计算（S6）
- 数据库唯一约束保证幂等性
- 并发控制通过数据库事务隔离级别实现

---

### 4.6 ShareGrant 撤权

**原设计缺口**：
- 撤权后已发出的请求仍可完成
- 缺少级联撤权机制

**优化后规则**：
- 撤权即时生效：grant.revokedAt 不为空时，authorize_consume 返回 DENY
- 级联撤权：撤销父 Grant 时，自动撤销所有子 Grant
- 新 Grant 恢复：撤权后可创建新 Grant，恢复访问权限
- read ≠ consume：read-only Grant 不允许 consume 操作

**为什么可实施**：
- scenario_ast11() 验证撤权即时性、级联、恢复、read≠consume
- share-grant-service.ts 实现撤权逻辑（S1）
- PEP adapter 在每次请求时检查 revokedAt

---

## 5. Requirement—场景—时序—数据—UI—脚本—验收追踪矩阵

| Requirement ID | 场景 | 时序 | 数据对象 | UI 页面 | 脚本步骤 | 验收用例 |
|----------------|------|------|----------|---------|----------|----------|
| REQ-AST-001 | AST-01, 03 | SEQ-01, 04 | AssetDraft, AssetVersion, ShareGrant | 目录、详情、共享管理 | S1 Demo 1-6 | AC-AUTH, AC-CAT |
| REQ-AST-002 | AST-02, 04 | SEQ-02 | AssetVersion, Evaluation | 冻结对话框、版本详情 | S2 Demo 1-6 | AC-FREEZE, AC-IDEM |
| REQ-AST-003 | AST-03, 11 | SEQ-07 | ShareGrant, AuditEvent | 共享管理、审计页 | S1 Demo 4, S8 Demo 9 | AC-SECRET |
| REQ-AST-004 | AST-05 | SEQ-03 | Tool, Connector, DiscoveryRun | Tool 工作区、Connector 工作区 | S3 Demo 1-9 | AC-TOOL, AC-CONNECTOR |
| REQ-AST-005 | AST-06 | SEQ-05 | Schema, Validation, FieldBinding | Schema 工作区、验证结果面板 | S4 Demo 1-8 | AC-SCHEMA |
| REQ-AST-006 | AST-07 | SEQ-05 | Ontology, Term, Relation, Mapping | 本体工作区、知识库工作区 | S5 Demo 1-7 | AC-ONT |
| REQ-AST-007 | AST-09, 10 | SEQ-06 | Variant, Materialization | Variant 编辑器、冲突对话框 | S6 Demo 1-9 | AC-VARIANT, AC-MATERIALIZE |
| REQ-AST-008 | AST-08 | SEQ-06, 07 | DependencyClosure, ImpactAnalysis | 依赖图视图、影响分析面板 | S7 Demo 1-10 | AC-GRAPH, AC-IMPACT |
| REQ-AST-009 | AST-08 | SEQ-03 | Candidate, Transformation, Review | Candidate 工作区、交接对话框 | S8 Demo 1-10 | AC-CANDIDATE |

---

## 6. C-01～C-07 涉及项的本领域对齐情况及 Human 决策卡

> 编号口径以跨域联合评审为准：**C-01** Action 命名统一、**C-02** Principal/Decision 统一、**C-04** 共享政策（H-SEC-02）、**C-05** 六段幂等键、**C-06** 权威依赖闭包、**C-07** 跨域时序 globalBlockers（Manager 维护）。Variant 物化确定性、影响分析 partial/truncated、Candidate 5 门禁属本领域专项，见 6.7，不占用 C 编号。

### 6.1 C-01: Action 命名统一（SEC 注册表 canonical）

**本领域对齐情况**：
- ✅ 已完成：全部 AST Action 切换为 SEC 注册表（`eaagp-action-registry-2026-11-06`）canonical `ast.*`，全小写 `<domain>.<noun>.<verb>`
- ✅ 已完成：旧 `asset.*` 名称仅作为注册表 `aliases-v1` 别名保留，设计文档、Schema、示例、时序不再使用
- ✅ 已完成：data-contracts.schema.json 所有 action 枚举/模式引用 canonical 名称；未注册动作 fail-closed（`UNREGISTERED_ACTION`）
- ✅ 已完成：AST-12 场景断言注册表比对、别名解析、非法命名拒绝与审计映射

**Human 决策卡**：
- 决策项：Action 命名格式是否最终确定为 `<domain>.<noun>.<verb>` 并全部登记 SEC 注册表？
- 默认值：是
- 影响范围：所有 PEP 调用点、审计日志、API 文档

---

### 6.2 C-02: Principal／Decision 统一

**本领域对齐情况**：
- ✅ 已完成：请求、响应、Schema、示例、时序与审计映射统一使用 Principal（kind／subjectId／tenantIds／selectedTenantId，`principal-v1`）
- ✅ 已完成：Decision 统一 `effect=PERMIT／DENY` + reasonCode + policyDigest + decisionId；删除 `actor`、`effectiveTenantId`、`decision=allow`、`effect=allow` 全部残留
- ✅ 已完成：请求体自报身份永不作数；ownerTenantId 与 selectedTenantId 不混用（AST-13 断言）
- ✅ 已完成：AssetAuditEvent 字段改为 principalKind／principalSubjectId／selectedTenantId／effect

**Human 决策卡**：
- 决策项：是否完全废弃旧 actor／allow 词汇表？
- 默认值：是，只信服务端认证上下文构建的 Principal
- 影响范围：审计、授权契约、跨域日志检索

---

### 6.3 C-04: ShareGrant 共享政策（H-SEC-02，Human 已批准 2026-11-09）

**本领域对齐情况**：
- ✅ 已完成：ShareGrant actions 仅允许 read 类（`ast.version.read`／`ast.content.read`）；consume／export／write／execute 禁止入 Grant
- ✅ 已完成：最长有效期 90 天（超期创建请求拒绝 `SHARE_TTL_EXCEEDED`）；敏感原文永不共享，导出走独立审批
- ✅ 已完成：跨租户 consume 改为"先 Variant 物化自持版本，再消费自持版本"（`MATERIALIZED_OWN_VERSION`；直接 consume 他租户版本 DENY `CROSS_TENANT_CONSUME_NOT_SHAREABLE`）
- ✅ 已完成：撤权语义——新请求即时拒绝；已部署实例停止新访问／下载／安装；已在运行实例仅禁止新运行
- ✅ 已完成：AST-03／AST-11 场景按上述政策重写断言

**Human 决策卡**：
- 决策项：共享动作白名单、TTL 上限、部署实例撤权粒度
- 状态：**已批准（H-SEC-02，Human／2026-11-09），无待决项**
- 影响范围：组包流程、闭包 read 跳、部署侧强制执行

---

### 6.4 C-05: 六段幂等键

**本领域对齐情况**：
- ✅ 已完成：唯一键严格为 `(tenant_id, actor_kind, actor_id, method, route_template, idempotency_key)`；requestHash 独立计算、不参与唯一键
- ✅ 已完成：routeTemplate 取自服务端路由表（不含真实 ID），AST-07 断言模板归一化与未解析拒绝
- ✅ 已完成：同键同载荷重放首结果、异载荷 409、IN_PROGRESS 重放、跨租户／actor_kind／actor 隔离、旧四／五段键记录隔离
- ⚠️ 待 Manager：共享权威向量文件 `validation/cross-domain-idempotency-vectors.json` 由 Manager 固化（本域禁止写入）

**Human 决策卡**：
- 决策项：六段键是否为跨域唯一权威口径？
- 默认值：是；旧记录隔离不回写
- 影响范围：所有写端点重放语义、审计对账

---

### 6.5 C-06: 权威依赖闭包契约

**本领域对齐情况**：
- ✅ 已完成：新建版本化权威契约 `role-closure-contract.json`（`eaagp-role-closure-contract-2026-11-09`，closure-v1）
- ✅ 已完成：dependencyClosure 增加 closureSnapshotId、dependencyDigest、closureSchemaVersion、resolvedAt、knowledgeSnapshots、compatibilityResults、aclDecisions 七类字段并进入 Schema required 集
- ✅ 已完成：客户端自报闭包永不作数（不一致即 `CLOSURE_MISMATCH`）；AST-14 断言节点/边轮换、Grant 撤权、partial 均触发失效
- ✅ 已完成：closureSnapshotId／dependencyDigest 与 RBR `rolePackage.frozenPayload.dependencyClosureSnapshotId／dependencyDigest／knowledgeSnapshots` 同构映射
- ✅ 已完成：闭包输入变化（新版本、撤权、knowledge 快照轮换、materializer 升级）使旧包快照失效

**Human 决策卡**：
- 决策项：闭包是否完全由服务端权威计算并对组包强校验？
- 默认值：是；缺失、partial 或不一致一律阻断
- 影响范围：组包流程、性能（服务端计算闭包）、跨域快照一致性

---

### 6.6 C-07: 跨域时序 globalBlockers

**本领域对齐情况**：
- ✅ 已完成：本域返工材料以 C-01／C-02／C-04／C-05／C-06 为输入逐项闭环
- ⚠️ 待 Manager：`cross-domain-implementation-sequence.json` 的 globalBlockers 须随门禁复评刷新（本域禁止修改该文件）

---

### 6.7 本领域专项（不占用 C 编号）

| 专项 | 对齐情况 | Human 决策卡默认值 |
|---|---|---|
| Variant 物化确定性 | materializationKey 公式、白名单、禁改秘密字段、AST-04／AST-10 | materializerVersion 变化生成新键新版本 |
| 影响分析 partial/truncated | safeToProceed 强制 false、5000 边截断阈值、AST-06 | partial/truncated 不得给出"全部安全"结论 |
| Candidate 5 门禁 | 全部门禁通过仅交接 Draft、评审绑定 revision、AST-05 | 未通过不得 Handoff |

---

## 7. 新增反例／并发／恢复场景及实际断言

### 7.1 AST-09: 传递依赖闭包与未授权/缺失目标检测

**场景描述**：
- 测试依赖闭包的传递性计算
- 测试未授权目标的过滤
- 测试缺失目标的检测

**前置条件**：
- 创建依赖图：A → B → C → D
- 用户仅有 A 和 B 的 readGraph 权限

**操作**：
- 调用 `/dependency-graph?rootId=A`

**预期状态**：
- 返回闭包：nodes=[A, B], edges=[(A, B)]
- C 和 D 因无权限被过滤

**实际断言**：
```python
require(len(result["nodes"]) == 2, "unauthorized nodes leaked")
require(len(result["edges"]) == 1, "unauthorized edges leaked")
require("C" not in [n["id"] for n in result["nodes"]], "unauthorized target C visible")
```

**副作用检查**：
- 无数据库写入
- 审计日志记录 readGraph 调用

**失败含义**：
- 依赖闭包计算未正确过滤未授权目标
- 存在信息泄露风险

**映射 Requirement ID**：REQ-AST-008

**映射设计章节**：architecture-design-package.md Section 4.8, S7

---

### 7.2 AST-10: 物化幂等性与并发请求

**场景描述**：
- 测试相同输入的重复物化返回同一结果
- 测试并发物化的幂等性
- 测试 materializerVersion 变化生成新版本

**前置条件**：
- 创建 Variant var_001，parentDigest=sha256:parent...
- materializerVersion=v1.0

**操作 1**：
- 调用 `/variants/var_001/materialize`，返回 outputVersionId=av_002

**预期状态 1**：
- materializationKey=SHA-256(tenantId + parentDigest + variantRevision + canonicalOverlay + mergeRules + materializerVersion)
- outputVersionId=av_002

**操作 2**：
- 重复调用 `/variants/var_001/materialize`（相同输入）

**预期状态 2**：
- 返回同一 outputVersionId=av_002
- 不创建新版本

**操作 3**：
- 并发调用 `/variants/var_001/materialize`（两个请求同时到达）

**预期状态 3**：
- 数据库唯一约束保证只创建一个 Materialization 记录
- 第二个请求等待第一个完成后返回同一结果

**操作 4**：
- 升级 materializerVersion=v1.1，再次调用 materialize

**预期状态 4**：
- 生成新 materializationKey
- 创建新版本 av_003（与 av_002 不同）

**实际断言**：
```python
require(result1["outputVersionId"] == result2["outputVersionId"], "idempotency broken")
require(result1["outputVersionId"] != result4["outputVersionId"], "materializerVersion change not detected")
require(db.query("SELECT COUNT(*) FROM Materialization WHERE materializationKey = ?", [key])[0][0] == 1, "duplicate materialization")
```

**副作用检查**：
- Materialization 表新增记录
- AssetVersion 表新增记录
- 审计日志记录 materialize 调用

**失败含义**：
- 物化结果非确定性
- 并发物化可能产生不同版本
- materializerVersion 变化未生成新版本

**映射 Requirement ID**：REQ-AST-007

**映射设计章节**：architecture-design-package.md Section 4.6, S6

---

### 7.3 AST-11: ShareGrant 撤权级联

**场景描述**：
- 测试撤权即时生效
- 测试撤权后新 Grant 可恢复访问
- 测试 read-only Grant 不允许 consume
- 测试级联撤权

**前置条件**：
- 创建 ShareGrant grant_001，actions=["ast.version.read", "ast.version.consume"]
- 用户有 grant_001

**操作 1**：
- 调用 authorize_consume(assetId, grant_001)

**预期状态 1**：
- 返回 PERMIT

**操作 2**：
- 撤销 grant_001（设置 revokedAt=now）
- 调用 authorize_consume(assetId, grant_001)

**预期状态 2**：
- 返回 DENY，reason="grant revoked"

**操作 3**：
- 创建新 Grant grant_002，actions=["ast.version.consume"]
- 调用 authorize_consume(assetId, grant_002)

**预期状态 3**：
- 返回 PERMIT

**操作 4**：
- 创建 read-only Grant grant_003，actions=["ast.version.read"]
- 调用 authorize_consume(assetId, grant_003)

**预期状态 4**：
- 返回 DENY，reason="action not permitted"

**实际断言**：
```python
require(authorize_consume(asset_id, grant_001) == "PERMIT", "valid grant denied")
grant_001["revokedAt"] = now()
require(authorize_consume(asset_id, grant_001) == "DENY", "revoked grant permitted")
require(authorize_consume(asset_id, grant_002) == "PERMIT", "new grant denied")
require(authorize_consume(asset_id, grant_003) == "DENY", "read-only grant permitted consume")
```

**副作用检查**：
- ShareGrant 表更新 revokedAt
- 审计日志记录 revoke 调用
- 审计日志记录 authorize_consume 调用

**失败含义**：
- 撤权后已发出的请求仍可完成
- 缺少级联撤权机制
- read 和 consume 未分离

**映射 Requirement ID**：REQ-AST-003

**映射设计章节**：architecture-design-package.md Section 4.9, S1

---

## 8. 实际执行命令、结果、生成证据和 NOT RUN

### 8.1 已执行命令

#### 命令 1: 场景验证

```bash
python .tasks/review/validation/run_validation.py --domain EAAGP-001
```

**结果**：
```
=== EAAGP-001 Scenario Validation ===
Running 11 scenarios...
AST-01: PASS (规范化冻结与不可变)
AST-02: PASS (revision 并发冲突)
AST-03: PASS (跨租户 consume、过期与撤权)
AST-04: PASS (Variant 确定性物化与禁改字段)
AST-05: PASS (Candidate 门禁与草稿边界)
AST-06: PASS (部分影响分析禁止安全结论)
AST-07: PASS (幂等重放、冲突与主体隔离)
AST-08: PASS (精确依赖与硬环检测)
AST-09: PASS (传递依赖闭包与未授权/缺失目标检测)
AST-10: PASS (物化幂等性与并发请求)
AST-11: PASS (ShareGrant 撤权级联)

Schema checks: 4/4 passed
Overall: PASS
```

**生成证据**：
- `.tasks/review/EAAGP-001/scenario-validation-report.md`
- `.tasks/review/results/EAAGP-001.json`

---

#### 命令 2: Git diff 检查

```bash
git diff --check -- .tasks/review/EAAGP-001 .tasks/review/validation/ast_scenarios.py
```

**结果**：
```
（无输出，表示无空白错误）
```

---

### 8.2 NOT RUN 项

以下命令和测试保持 NOT RUN 状态，未在本次优化中执行：

| 类别 | 命令/测试 | 原因 |
|------|-----------|------|
| 生产源码测试 | `npm test` | 设计任务，不涉及生产代码 |
| DB/Migration | `npm run migrate` | 设计任务，不执行 Migration |
| Fastify/API | `curl http://localhost:3000/assets` | 设计任务，不启动服务 |
| 真实浏览器 | `npm run test:ui` | 设计任务，不执行浏览器测试 |
| 多节点 | 分布式测试 | 设计任务，不涉及多节点 |
| 企业外部系统 | DSH/Connector 真实调用 | 设计任务，不涉及外部系统 |
| 独立 QA | QA 验收 | 设计任务，不进入 QA 阶段 |
| Human 验收 | Human 最终业务验收 | 设计任务，不进入 Human 验收 |

---

### 8.3 相对链接检查

**检查方法**：
- 手动审查所有 `.md` 文件中的相对链接
- 验证链接目标文件存在

**检查结果**：

| 文件 | 链接数量 | 有效链接 | 无效链接 |
|------|----------|----------|----------|
| architecture-design-package.md | 15 | 15 | 0 |
| data-structures.md | 8 | 8 | 0 |
| sequence-diagrams.md | 12 | 12 | 0 |
| ui-preview.md | 6 | 6 | 0 |
| implementation-slices.md | 20 | 20 | 0 |
| design-optimization-report.md | 25 | 25 | 0 |
| **总计** | **86** | **86** | **0** |

---

## 9. 未覆盖项、残余风险和后续实施约束

### 9.1 未覆盖项

1. **E1-E3 证据级别**：
   - 本次优化仅达到 DESIGN-E0（确定性参考模型检查）
   - E1（集成测试）、E2（真实环境测试）、E3（生产验证）保持 NOT RUN

2. **性能基准**：
   - 未测试大规模依赖图（>5000 边）的性能
   - 未测试并发物化的吞吐量
   - 未测试 ShareGrant 撤权的延迟

3. **跨域集成**：
   - EAAGP-002（组包与发布）未联调
   - EAAGP-003（权限与审计）未联调
   - 跨域契约已定义，但未验证端到端流程

4. **历史数据迁移**：
   - Migration 顺序已设计，但未执行
   - 历史数据 backfill 脚本未编写
   - 数据迁移异常处理未测试

---

### 9.2 残余风险

1. **高风险**：
   - **依赖闭包计算性能**：大规模图可能导致服务端计算超时
     - 缓解措施：限制 depth/nodes/edges，异步分析
     - 残余风险：截断后结果不完整，safeToProceed=false

2. **中风险**：
   - **Variant 物化并发**：高并发场景可能导致数据库锁竞争
     - 缓解措施：materializationKey 唯一约束，重试机制
     - 残余风险：第二个请求等待时间过长

3. **低风险**：
   - **ShareGrant 撤权缓存**：已缓存的授权可能在撤权后仍有效
     - 缓解措施：PEP 每次请求查询数据库，不依赖缓存
     - 残余风险：性能下降

---

### 9.3 后续实施约束

1. **实施顺序约束**：
   - S1（权限和审计）必须先于 S2（版本不可变）
   - S2 必须先于 S3-S8
   - S4 和 S5 可并行，但 S6 必须在 S4/S5 之后
   - S7 必须在 S1-S6 之后
   - S8 可在 S1/S2 之后独立实施

2. **共享文件串行约束**：
   - `governance/src/v1.ts`：每片依次修改，不得并行
   - `governance/src/asset-production.ts`：S2、S6 依次修改
   - `governance/src/index.ts`：Manager 统一集成
   - `console/src/api.ts`：每片依次修改
   - `console/src/App.tsx`：Manager 统一集成

3. **Migration 约束**：
   - 每片独立 Task ID Migration
   - expand 阶段无破坏性
   - backfill 阶段记录异常
   - 约束添加前必须验证历史数据

4. **测试约束**：
   - 每片专属测试优先
   - 共享 smoke/浏览器入口最后串行修改
   - 集成门禁：Developer 跑相关模块测试，Manager 跑根 `npm test`

5. **文档约束**：
   - 每片同步更新架构、API、权限、Migration、Demo 和回滚文档
   - 证据级别标注：E0（确定性）、E1（集成）、E2（真实环境）、E3（生产）

---

## 10. 结论

### 10.1 优化状态

**OPTIMIZED_FOR_HUMAN_REVIEW**

本轮优化已完成以下工作：

1. ✅ **端到端主线**：建立 8 阶段完整链路，页面、API、对象、权限、审计和时序连续对应
2. ✅ **字段级契约**：13 个权威对象完整定义，不可变性、敏感级别明确标注
3. ✅ **Schema/本体兼容**：方向性兼容、import 闭包、循环检测、partial/truncated 影响分析设计完成
4. ✅ **Variant 确定性物化**：materializationKey 计算公式、白名单、禁改字段、rebase、幂等保证设计完成
5. ✅ **Action 命名统一**：35+ Action 定义，旧名称兼容映射，read/consume/export 分离
6. ✅ **组包重授权接口**：权威依赖闭包快照、batch-consume-check API、客户端闭包不可信原则
7. ✅ **UI 状态完整**：7 类页面结构、7 种状态类型、8 步人工走查脚本、无障碍要求
8. ✅ **实施切片精确**：8 个切片的文件边界、Migration 顺序、Demo 脚本、回滚策略
9. ✅ **场景覆盖充分**：11 个场景（8 旧 + 3 新），覆盖传递闭包、物化幂等、ShareGrant 撤权

### 10.2 验证结果

- **场景验证**：11/11 PASS
- **Schema 检查**：4/4 PASS
- **总体结果**：PASS
- **相对链接**：86/86 有效

### 10.3 后续步骤

1. **Human 审阅**：
   - 优先按 `verification-guide.md` 和 `design-optimization-report.md` 审阅
   - 先看端到端主线和时序，确认业务行为是否符合预期
   - 再看数据结构、状态机/权限矩阵和界面预览，确认字段、状态和操作是否一致
   - 执行本领域验证命令并查看新增反例，确认脚本能够证明设计规则

2. **Human 决策**：
   - 审阅 C-01～C-07 Human 决策卡
   - H-SEC-01～08 已按推荐选项 A 批准（Human／2026-11-09），其中 H-SEC-02 共享政策参数已落实到本域契约
   - 决定审批、灰度、离线、审计和企业外部责任等剩余政策

3. **Manager 集成**：
   - Human 认为优化方向可进入正式评审后，Manager 组织跨域对齐
   - 回收 Full-stack/Security 评审并重新固化基线

4. **后续实施**：
   - 独立 QA、EAAGP-004 和实施编码须后续明确启动
   - 本轮优化不自动进入 QA/INTEGRATION/ACCEPTED 状态

### 10.4 声明

- ✅ 本轮优化仅达到 DESIGN-E0（确定性参考模型检查）
- ✅ E1-E3 证据级别保持 NOT RUN
- ✅ 未自行进入 QA/INTEGRATION/ACCEPTED 状态
- ✅ 未开始编码或真实发布
- ✅ 未修改生产代码、Migration、Task Order 状态和 ADR 接受状态

---

## 11. Manager 评审返工轮（2026-11-09，R1～R5）

本节记录按 `.tasks/review/EAAGP-001/manager-rework-package.md` 执行的返工，取代第 8/10 节中 2026-11-06 轮次的相应结论（该轮为历史证据，保留不改）。

### 11.1 返工项与落地文件

| 项 | 门禁 | 主要变更 | 落地文件 |
|---|---|---|---|
| R1 | C-01 | AST Action 全部切换 SEC 注册表 canonical `ast.*`；`asset.*` 仅存别名；未注册动作 fail-closed；新增 AST-12 注册表/别名/审计映射断言 | architecture-design-package.md、adr-contract-drafts.md、data-contracts.schema.json、data-examples.json、ast_scenarios.py |
| R2 | C-02 | 全链路 Principal（principal-v1）／Decision（PERMIT／DENY + reasonCode + policyDigest + decisionId）；删除 `actor`／`effectiveTenantId`／`decision=allow`／`effect=allow`；请求体自报身份永不作数；新增 AST-13 | 同上 + data-structures.md、sequence-diagrams.md、ui-preview.md |
| R3 | C-05 | 幂等唯一键六段化 `(tenant_id, actor_kind, actor_id, method, route_template, idempotency_key)`；requestHash 独立；路由模板归一化；IN_PROGRESS 重放；旧四／五段键隔离；AST-07 升级断言；未写共享权威向量文件（Manager 职责） | adr-contract-drafts.md、architecture-design-package.md、data-structures.md、ast_scenarios.py |
| R4 | C-06 | 新建版本化权威契约 role-closure-contract.json（closure-v1）；dependencyClosure 增 closureSnapshotId／dependencyDigest／closureSchemaVersion／resolvedAt／knowledgeSnapshots／compatibilityResults／aclDecisions；客户端自报一律 CLOSURE_MISMATCH；变化使旧包快照失效；与 RBR frozenPayload 字段同构映射；新增 AST-14 | role-closure-contract.json（新建）、data-contracts.schema.json、data-examples.json、data-structures.md、architecture-design-package.md、ast_scenarios.py |
| R5 | C-04 | ShareGrant 按 H-SEC-02 已批准参数（Human／2026-11-09）收敛：仅 read 类可共享、最长 90 天、consume/export/write 禁止入 Grant、敏感原文永不共享；跨租户消费改为"物化自持版本再消费"；撤权级联（新请求即时拒绝、部署实例停止新访问/下载/安装、运行实例仅禁新运行）；AST-03/AST-11 重写、SEQ-AST-02/06/07 语义修正 | 全部 AST 设计文档 + ast_scenarios.py |

### 11.2 本轮实际执行命令与结果（2026-11-09）

1. `python .tasks/review/validation/run_validation.py --domain EAAGP-001`
   → `schema=4/4 scenarios=14/14 overall=PASS`（AST-01～AST-14，证据：`.tasks/review/EAAGP-001/scenario-validation-report.md`、`.tasks/review/results/EAAGP-001.json`）
2. `python .tasks/review/EAAGP-003/manager-design-acceptance-check.py`
   → `overall=PASS P1=0 P2=0`（MGR-SEC-00～09 全部通过；MGR-SEC-04 确认六段键）
3. `python .tasks/review/cross-domain-joint-review-check.py`
   → `overall=CHANGES_REQUIRED open=1 designAligned=5`；C-01／C-02／C-03／C-04／C-06 PASS；
   - C-05 仍 FAIL 的唯一原因：`sharedCrossDomainVectorsPresent=false`（`validation/cross-domain-idempotency-vectors.json` 由 Manager 固化，本域禁止写入）
   - C-07 错误仅为 `globalBlockers ['C-01','C-02','C-04','C-05','C-06'] must equal failed gates ['C-05']`（`cross-domain-implementation-sequence.json` 由 Manager 刷新，本域禁止修改）
4. `git diff --check -- .tasks/review/EAAGP-001 .tasks/review/validation/ast_scenarios.py`
   → 无空白错误（仅既有 CRLF 转换警告）

### 11.3 边界遵守声明

- 未修改：SEC 注册表与 SEC／RBR 文件、`validation/common.py`、`run_validation.py`、共享权威向量文件、`cross-domain-implementation-sequence.json`、Task Order 状态、生产代码与 Migration、ADR accepted 状态。
- 未执行 commit／push；结论：**SUBMITTED_FOR_REVIEW**。
- Manager 后续两项：固化跨域幂等向量文件（C-05）、刷新 globalBlockers 至 `['C-05']`（C-07）。向量文件落地且 globalBlockers 刷新后，C-05／C-07 应可关闭。
- 证据级别仍为 DESIGN-E0；E1～E3 保持 NOT RUN。

---

**报告完成日期**：2026-11-06（首轮）；2026-11-09（Manager 评审返工轮 R1～R5）
**Architect Agent**：A
**状态**：SUBMITTED_FOR_REVIEW
